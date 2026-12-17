import { statSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { conversationKind } from './conversation-id.js';
import { AppError, deny } from './service.js';
import type { Session } from './store.js';
import type { DirectLookup } from './connectors/types.js';
import { RateWindows, type RouteContext } from './route-context.js';

/** 6–15 digits, an optional leading +, spaces or dashes between digits. */
export const phoneSchema = z.string().max(32).refine(value => {
  if (!/^\+?[0-9][0-9 -]*[0-9]$/.test(value.trim())) return false;
  const digits = value.replace(/\D/g, '');
  return digits.length >= 6 && digits.length <= 15;
}, 'Invalid phone').transform(value => value.trim());

/** Parent routes for the family: add a private chat by number, delete one child, storage. */
export function registerFamilyRoutes(ctx: RouteContext) {
  const { app, store, service, config } = ctx;
  // A lookup asks WhatsApp about a number; keep it rare per family. Codes are ones the
  // web error catalogue already has (see docs/handoff/family-api.md).
  const lookups = new RateWindows([[10, 60_000], [60, 3_600_000]], 'SEND_RATE_LIMIT');

  /** Resolves a number on the server. Sends nothing, grants nothing, adds nothing. */
  async function lookup(s: Session, phone: string) {
    const f = s.user.familyId;
    const connector = service.connectors.get(f);
    if (!connector || service.states.get(f)?.state !== 'connected') throw new AppError(409, 'NOT_CONNECTED');
    if (!connector.lookupDirect) throw new AppError(409, 'UNSUPPORTED');
    lookups.take(f);
    let found: DirectLookup;
    try { found = await connector.lookupDirect(phone); }
    catch (cause) { throw new AppError(502, 'GROUP_SYNC_FAILED', { cause }); }
    if (service.connectors.get(f) !== connector) throw new AppError(409, 'NOT_CONNECTED');
    if (!found?.exists) return { exists: false as const };
    if (typeof found.id !== 'string' || found.id.length > 180 || conversationKind(found.id) !== 'direct' || typeof found.title !== 'string')
      throw new AppError(502, 'GROUP_SYNC_FAILED');
    const known = store.groupTitles(f).get(found.id);
    return { exists: true as const, id: found.id, title: known ?? (found.title.trim().slice(0, 200) || phone), known: known !== undefined };
  }

  app.post('/api/parent/direct-lookup', async req => {
    ctx.parent(req.session);
    const { phone } = z.object({ phone: phoneSchema }).strict().parse(req.body);
    return lookup(req.session, phone);
  });

  app.post('/api/parent/direct-grant', async req => {
    const s = req.session;
    ctx.parent(s);
    const f = s.user.familyId;
    const data = z.object({ childId: z.uuid(), phone: phoneSchema }).strict().parse(req.body);
    const child = () => !!store.one("SELECT 1 FROM users WHERE family_id=? AND id=? AND role='child'", f, data.childId);
    if (!child()) throw deny();
    // The chat id always comes from this lookup, never from the client.
    const found = await lookup(s, data.phone);
    if (!found.exists) throw new AppError(404, 'NOT_FOUND');
    if (!store.session(s.sid) || !child()) throw deny();
    if (!found.known && store.syncGroups(f, [{ id: found.id, title: found.title, kind: 'direct' }]))
      service.notify(f, undefined, 'groups');
    try { await service.grant(f, data.childId, found.id, true); }
    catch (error) {
      if (error instanceof AppError) throw error;
      throw deny();
    }
    return { id: found.id, title: found.title };
  });

  app.delete<{ Params: { c: string } }>('/api/parent/children/:c', async req => {
    const s = req.session;
    ctx.parent(s);
    const f = s.user.familyId;
    const c = z.uuid().parse(req.params.c);
    const { password } = z.object({ password: z.string().max(256) }).strict().parse(req.body);
    const isChild = () => !!store.one("SELECT 1 FROM users WHERE family_id=? AND id=? AND role='child'", f, c);
    if (!isChild()) throw deny();
    await ctx.confirmPassword(req, password);
    store.tx(() => {
      if (!isChild()) throw deny();
      store.usage.revokeUserInTransaction(f, c);
      // Grants, sessions, usage, unread state, access, label and safety rows cascade.
      // Messages belong to the family and stay, as do the other children.
      store.run("DELETE FROM users WHERE family_id=? AND id=? AND role='child'", f, c);
    });
    ctx.forgetCredentials(f, c);
    store.safety.forget(f);
    service.notify(f, undefined, 'session');
    return { ok: true };
  });

  app.get('/api/parent/storage', async req => {
    ctx.parent(req.session);
    const f = req.session.user.familyId;
    const media = store.one('SELECT coalesce(sum(size),0) AS bytes,count(*) AS n FROM media WHERE family_id=?', f);
    const used = Number(media?.bytes || 0), limit = config.maxStorage;
    const size = (name: string) => { try { return statSync(join(config.dataDir, name)).size; } catch { return 0; } };
    const waiting = store.one(`SELECT 1 FROM media_attempts WHERE family_id=? AND outcome='full' AND ?+coalesce(size,0)>? LIMIT 1`,
      f, used, limit);
    return {
      used, limit,
      media: { bytes: used, count: Number(media?.n || 0) },
      database: { bytes: size('app.sqlite') + size('app.sqlite-wal') },
      full: used >= limit || !!waiting,
    };
  });
}
