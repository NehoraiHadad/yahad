import { z } from 'zod';
import { AppError, deny } from '../service.js';
import { RateWindows, type RouteContext } from '../route-context.js';
import { parseWord } from './lexicon.js';
import type { StoredMessage } from '../connectors/types.js';
import type { ModelStatus } from './model/manager.js';
import type { ModelWorker } from './model/worker.js';
import { LABELS, type Label } from './model/input.js';
import { report, sendReport } from './report.js';
import { REPORT_BYTES } from './report-format.js';
import { FINDING_KINDS, SAFETY_LIMITS, type FindingKind } from './types.js';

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
export function registerSafetyRoutes(ctx: RouteContext, model: { status: () => ModelStatus; sync: () => void; score: (f: string, m: StoredMessage) => Promise<number | null>; example: ModelWorker['example']; send?: typeof fetch }) {
  const reports = new RateWindows([[5, 3600_000]], 'REPORT_WAIT'), tries = new RateWindows([[10, 60_000]], 'CHECK_WAIT');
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

  // The local model: on or off per child, one state for the whole server.
  const checkState = (f: string) => ({ children: store.safety.modelChildren(f).map(({ childId }) => childId), model: model.status(), seen: store.safety.seen(f) });
  app.get('/api/parent/message-check', async req => {
    ctx.parent(req.session);
    return checkState(req.session.user.familyId);
  });
  app.put<{ Params: { c: string } }>('/api/parent/message-check/:c', async req => {
    ctx.parent(req.session);
    const f = req.session.user.familyId, c = z.uuid().parse(req.params.c);
    const { enabled } = z.object({ enabled: z.boolean() }).strict().parse(req.body);
    child(f, c);
    store.safety.saveModel(f, c, enabled);
    model.sync(); // Also tries again after a fault.
    service.notify(f, undefined, 'identity');
    return checkState(f);
  });
  // "Check now": the model reads our sentence or the parent's. No chat, no alert, nothing kept.
  app.post('/api/parent/message-check/try', async req => {
    ctx.parent(req.session);
    const f = req.session.user.familyId;
    const { text } = z.object({ text: z.string().trim().min(1).max(500).optional() }).strict().parse(req.body);
    if (!store.safety.modelChildren(f).length || model.status().state !== 'ready') throw new AppError(409, 'CHECK_NOT_READY');
    tries.take(f);
    try { return await model.example(text); } catch { throw new AppError(503, 'CHECK_FAILED'); }
  });
  app.post<{ Params: { id: string } }>('/api/parent/alerts/:id/feedback', async req => {
    ctx.parent(req.session);
    const { answer } = z.object({ answer: z.enum(LABELS) }).strict().parse(req.body);
    if (!store.safety.judge(req.session.user.familyId, z.uuid().parse(req.params.id), answer)) throw deny();
    return { ok: true };
  });
  // "You should have told me about this one": `none` takes it back.
  app.post<{ Params: { g: string; id: string } }>('/api/groups/:g/messages/:id/missed', async req => {
    ctx.parent(req.session);
    const s = req.session, f = s.user.familyId, g = req.params.g;
    const { answer } = z.object({ answer: z.enum(LABELS) }).strict().parse(req.body);
    ctx.group(s, g);
    const m = store.getMessage(f, g, z.string().min(1).max(180).parse(req.params.id));
    if (!m || m.deleted) throw deny();
    if (answer === 'none') { store.safety.removeMissed(f, g, m.id); return { ok: true }; }
    const score = await model.score(f, m);
    const also = store.safety.modelChildren(f).some(({ childId }) => store.safety.modelLabels(f, childId, g, m.time - 12 * 3600_000).length);
    if (!store.getMessage(f, g, m.id)) throw deny(); // Gone while the model was reading.
    store.safety.putMissed(f, g, m.id, m.time, { answer: answer as Label, score, also });
    return { ok: true };
  });
  // Shown to the parent word for word. It leaves the home only when the parent presses send,
  // and only if it is still exactly the text they saw.
  app.get('/api/parent/message-check/report', async req => {
    ctx.parent(req.session);
    return report(store, req.session.user.familyId, model.status().pack);
  });
  app.post('/api/parent/message-check/report', async req => {
    ctx.parent(req.session);
    const f = req.session.user.familyId, at = Date.now();
    const { text } = z.object({ text: z.string().max(REPORT_BYTES) }).strict().parse(req.body);
    if (report(store, f, model.status().pack, at).text !== text) throw new AppError(409, 'REPORT_CHANGED');
    reports.take(f);
    if (!await sendReport(text, model.send)) throw new AppError(502, 'REPORT_NOT_SENT');
    store.safety.reported(f, at);
    return { ok: true };
  });

  app.get<{ Querystring: { cursor?: string; kind?: string } }>('/api/parent/alerts', async req => {
    ctx.parent(req.session);
    const f = req.session.user.familyId;
    const query = z.object({ cursor: z.string().max(400).optional(), kind: z.enum(FINDING_KINDS).optional() }).strict().parse(req.query);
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
