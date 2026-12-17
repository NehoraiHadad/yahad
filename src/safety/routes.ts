import { z } from 'zod';
import { AppError, deny } from '../service.js';
import { RateWindows, type RouteContext } from '../route-context.js';
import { parseWord } from './lexicon.js';
import { SAFETY_LIMITS, type FindingKind } from './types.js';

export const wordsSchema = z.array(z.string().max(400)).max(SAFETY_LIMITS.words).transform((words, ctx) => {
  const kept: string[] = [], seen = new Set<string>();
  for (const value of words) {
    const parsed = parseWord(value);
    if (!parsed) { ctx.addIssue({ code: 'custom', message: 'Invalid word' }); return z.NEVER; }
    if (!seen.has(parsed.key)) { seen.add(parsed.key); kept.push(parsed.word); }
  }
  return kept;
});
const cursorOf = (item: { time: number; id: string }) => Buffer.from(JSON.stringify({ time: item.time, id: item.id })).toString('base64url');
const PAGE = 30;

/** Parent: settings, inbox and read state. Child: "show my parent" only. A child's routes
 * never return words or findings; `/api/me` tells a child only whether alerts are on. */
export function registerSafetyRoutes(ctx: RouteContext) {
  const { app, store, service } = ctx;
  const shows = new RateWindows([[30, 60_000]], 'SEND_RATE_LIMIT');
  const child = (f: string, c: string) => {
    if (!store.one("SELECT 1 FROM users WHERE family_id=? AND id=? AND role='child'", f, c)) throw deny();
  };
  const entry = (f: string, c: string) => {
    const { childId, enabled, words } = store.safety.settings(f, c);
    return { childId, enabled, words };
  };

  app.get('/api/parent/safety', async req => {
    ctx.parent(req.session);
    const f = req.session.user.familyId;
    return {
      children: store.safety.family(f).map(({ childId, enabled, words }) => ({ childId, enabled, words })),
      unread: store.safety.unread(f),
    };
  });

  app.put<{ Params: { c: string } }>('/api/parent/safety/:c', async req => {
    ctx.parent(req.session);
    const f = req.session.user.familyId, c = z.uuid().parse(req.params.c);
    const data = z.object({ enabled: z.boolean(), words: wordsSchema }).strict().parse(req.body);
    child(f, c);
    store.safety.save(f, c, data.enabled, data.words);
    // The child's `/api/me` shows whether alerts are on; access itself is unchanged.
    service.notify(f, undefined, 'identity');
    return entry(f, c);
  });

  app.get<{ Querystring: { cursor?: string; kind?: string } }>('/api/parent/alerts', async req => {
    ctx.parent(req.session);
    const f = req.session.user.familyId;
    const query = z.object({ cursor: z.string().max(400).optional(), kind: z.enum(['word', 'shown']).optional() }).strict().parse(req.query);
    let before: { time: number; id: string } | undefined;
    if (query.cursor) {
      try {
        before = z.object({ time: z.number().int(), id: z.uuid() }).strict()
          .parse(JSON.parse(Buffer.from(query.cursor, 'base64url').toString()));
      } catch { throw new AppError(400, 'BAD_CURSOR'); }
    }
    const rows = store.safety.list(f, { kind: query.kind as FindingKind | undefined, before, limit: PAGE + 1 });
    const more = rows.length > PAGE;
    if (more) rows.pop();
    const titles = rows.length ? store.groupTitles(f) : new Map<string, string>();
    return {
      items: rows.map(row => {
        const m = store.getMessage(f, row.groupId, row.messageId);
        return { ...row, groupTitle: titles.get(row.groupId) ?? '',
          message: m && !m.deleted ? service.public(f, m) : null };
      }),
      cursor: more ? cursorOf(rows[rows.length - 1]) : null,
    };
  });

  app.post('/api/parent/alerts/read', async req => {
    ctx.parent(req.session);
    const f = req.session.user.familyId;
    const { ids } = z.object({ ids: z.array(z.uuid()).max(200) }).strict().parse(req.body);
    if (store.safety.markRead(f, ids)) service.notify(f, undefined, 'alerts');
    return { unread: store.safety.unread(f) };
  });

  app.post<{ Params: { g: string; id: string } }>('/api/groups/:g/messages/:id/show-parent', async req => {
    const s = req.session, f = s.user.familyId, g = req.params.g;
    if (s.user.role !== 'child') throw new AppError(403, 'CHILD_ONLY');
    z.object({}).strict().parse(req.body ?? {});
    ctx.group(s, g);
    const m = store.getMessage(f, g, z.string().min(1).max(180).parse(req.params.id));
    if (!m || m.deleted) throw deny();
    shows.take(`${f}:${s.user.id}`);
    if (store.safety.putShown(f, s.user.id, g, m.id, Date.now())) service.notify(f, undefined, 'alerts');
    return { ok: true };
  });
}
