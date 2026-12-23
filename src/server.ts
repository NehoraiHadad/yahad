import type { WindowsUpdateTransport } from './windows-update-transport.js';
import type { FirstOwnerIdentity } from './bootstrap.js';
import {readOnlyKind} from './rich-content.js';
import Fastify, { type FastifyRequest } from 'fastify';
import { CredentialThrottle } from './credential-throttle.js';
import { performance } from 'node:perf_hooks';
import cookie from '@fastify/cookie';
import multipart from '@fastify/multipart';
import serveStatic from '@fastify/static';
import { resolve } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';
import { z } from 'zod';
import { DATABASE_SCHEMA } from './db.js';
import { normalizeAccountName, accountNameKey } from './account-name.js';
import QRCode from 'qrcode';
import { hash, verifyPassword, passwordHash } from './crypto.js';
import { timingSafeEqual, randomUUID, randomBytes, createHmac } from 'node:crypto';
import { refreshManagedWaha, type Config } from './config.js';
import { parseAdditionalOrigins } from './allowed-origins.js';
import { Store, type Session } from './store.js';
import { UsageError } from './usage.js';
import { ChildAccessError } from './child-access.js';
import { SendNotSubmittedError, ProviderRefusedError, confirmedSend, acknowledgedSend, sendState, sendRequestHash, forwardRequestHash, type SendState } from './send-outcome.js';
import { conversationKind } from './conversation-id.js';
import { mentionToken, carriesMentions, neutralMentions } from './mentions.js';
import { markedId, markersOf, standing } from './name-marker.js';
import { unreadCount, markLocallyViewed } from './chat-read-state.js';
import { ChatService, AppError, deny, failureCause } from './service.js';
import { appVersion, errorClassName } from './diagnostics.js';
import { logServerFailure } from './logging.js';
import { VoiceRejection, validateVoiceOgg } from './ogg-opus.js';
import { attachmentKind, needsPreview } from './media-kind.js';
import { validJpegPreview } from './jpeg-preview.js';
import { validReaction } from './message-actions.js';
import { newPollState } from './polls/receive.js';
import { pollLimits } from './poll-display.js';
import { validChoice } from './polls/provider.js';
import { updateStatus, requestUpdate, updateTargetSchema } from './updates.js';
import type { RouteContext } from './route-context.js';
import { registerFamilyRoutes } from './family-api.js';
import { registerSafetyRoutes } from './safety/routes.js';
import { registerSharingRoutes, requireSharing } from './sharing/routes.js';
import { sharingAllows } from './sharing/settings.js';
import { AiConnections, type AiOptions } from './ai/service.js';
import { registerNewsRoutes } from './news.js';
import { registerAiRoutes } from './ai/routes.js';
import { SafetyWorker } from './safety/worker.js';
import { WordListDetector } from './safety/lexicon.js';
import { ModelManager } from './safety/model/manager.js';
import { ModelWorker } from './safety/model/worker.js';
import type { ConnectorHooks, Connector, StoredMessage, SendKind, Incoming, Kind, Mention } from './connectors/types.js';
const textSchema = z.string().trim().max(12000);
/** Notification types that cannot change what an account may see, and the SSE reason
 * each is sent with. Any other type is an access change (see docs/handoff/server-core.md). */
export const REFRESH_REASONS: Readonly<Record<string, 'content' | 'history' | 'catalog' | 'connection' | 'identity'>> =
  Object.freeze({ refresh: 'content', history: 'history', groups: 'catalog', connection: 'connection', identity: 'identity' });
const accountNameSchema = z.string().max(240).transform((value, ctx) => {
  try { return normalizeAccountName(value); }
  catch { ctx.addIssue({ code: 'custom', message: 'Invalid account name' }); return z.NEVER; }
});
/** One mention in the text a client sends: an opaque member token and the range of `@name`. */
const mentionSchema = z.object({
  token: z.string().regex(mentionToken),
  start: z.number().int().min(0).max(12000),
  length: z.number().int().min(2).max(81),
}).strict();
const sendSchema = z.object({
  clientId: z.uuid(),
  text: textSchema.default(''),
  replyId: z.string().max(180).optional(),
  mentions: z.array(mentionSchema).max(32).optional(),
});
const pollSchema = z.object({
  clientId: z.uuid(),
  name: z.string().trim().min(1).max(pollLimits.question),
  options: z.array(z.string().trim().min(1).max(pollLimits.option)).min(pollLimits.minOptions).max(pollLimits.maxOptions)
    .refine((options) => new Set(options).size === options.length),
  multiple: z.boolean(),
}).strict();
const voteSchema = z.object({ options: z.array(z.number().int().nonnegative().max(31)).max(32) }).strict();
/** Kinds whose text WhatsApp shows with mentions: a text, or the caption of a photo, video or file. */
const mentionKinds: readonly SendKind[] = ['text', 'image', 'video', 'document'];
/** What a pending row and its provider call are made of (see deliver()). */
type Delivery = {
  kind: SendKind; text: string; mentions?: Mention[]; forwarded?: boolean;
  /** A new poll: its options, stored with a vote count that starts at its creation. */
  poll?: { options: string[]; multiple: boolean };
  mime?: string; filename?: string; bytes?: Buffer;
  /** The quoted message: rechecked right before submission. */
  reply?: StoredMessage;
  /** The child's name goes first as its own message: this kind cannot carry the name prefix. */
  marker?: string;
  /** Further checks right before submission (the source of a forward). */
  gate?: () => void;
  call: (reply: StoredMessage | undefined, beforeSend: () => void) => Promise<Incoming>;
};
/** Every response error carries one deliberate code. A thrown value that is not one of
 * ours becomes a typed AppError here, so no route can answer with an uncatalogued code. */
function responseError(error: unknown): { status: number; code: string } {
  if (error instanceof AppError || error instanceof UsageError || error instanceof ChildAccessError) return error;
  if (error instanceof z.ZodError) return new AppError(400, 'INVALID_INPUT');
  const e = error as { statusCode?: unknown; code?: unknown } | undefined;
  if (e?.statusCode === 413 || e?.code === 'FST_REQ_FILE_TOO_LARGE') return new AppError(413, 'FILE_TOO_LARGE');
  // Fastify's own request rejections (malformed JSON, wrong content type, multipart limits).
  if (typeof e?.code === 'string' && e.code.startsWith('FST_') && typeof e.statusCode === 'number' &&
    e.statusCode >= 400 && e.statusCode < 500) return new AppError(e.statusCode, 'INVALID_INPUT');
  return new AppError(500, 'REQUEST_FAILED');
}
declare module 'fastify' {
  interface FastifyRequest {
    session: Session;
  }
}
export async function createApp(
  config: Config,
  options: { windowsUpdates?: WindowsUpdateTransport; model?: ModelManager; reports?: typeof fetch; store?: Store; factory?: (h: ConnectorHooks) => Connector; boot?: boolean; staticRoot?: string; ai?: AiOptions;
    firstOwner?: FirstOwnerIdentity; bootstrap?: { token: string; expiresAt: number; firstOwner?: FirstOwnerIdentity } } = {},
) {
  const acceptedOrigins = new Set([config.origin,
    ...parseAdditionalOrigins((config.additionalOrigins ?? []).join(','), config.secureCookie)]);
  const acceptedOrigin = (origin: string | undefined) => origin !== undefined && acceptedOrigins.has(origin);
  const app = Fastify({
    // Fastify's request logger would write URLs (conversation IDs) and provider errors.
    // Failures are recorded deliberately below: closed fields only, never payloads.
    logger: false,
    // A server-made reference per request (never taken from the client): it is returned
    // as X-Request-Id and as `ref` in error bodies, and recorded with the error code.
    genReqId: () => randomBytes(5).toString('hex'),
    requestIdHeader: false,
    bodyLimit: 100_000,
    ...(config.tls ? { https: config.tls } : {}),
  });
  const store = options.store || new Store(config);
  const staticRoot = options.staticRoot ?? 'dist';
  const initialOwner = options.firstOwner ?? options.bootstrap?.firstOwner;
  const service = new ChatService(store, options.factory);
  // A second opinion from an AI the parent connected (src/ai). Nothing asks it yet.
  const ai = new AiConnections(store, options.ai);
  store.diagnostics.start(store.all('SELECT id FROM families').map(x => x.id));
  const timings = new WeakMap<object, number>();
  app.addHook('onRequest', async (req, reply) => {
    timings.set(req, performance.now());
    reply.header('X-Request-Id', req.id);
  });
  app.addHook('onResponse', async (req, reply) => {
    if (!req.session || req.url.startsWith('/api/parent/diagnostics') || req.url.startsWith('/api/parent/updates') || req.url.startsWith('/api/events')) return;
    store.diagnostics.record(req.session.user.familyId, 'api', performance.now() - (timings.get(req) ?? performance.now()),
      reply.statusCode >= 500 ? { code: 'API_FAILURE' } : undefined);
  });
  await app.register(cookie);
  await app.register(multipart, {
    limits: { fileSize: config.maxMedia, files: 2, fields: 6, fieldSize: 15000, parts: 8 },
  });
  const credentialThrottle = new CredentialThrottle(store);
  let activeLogins = 0;
  const limitedVerify = async (password: string, stored: string) => {
    if (activeLogins >= 3) throw new AppError(429, 'LOGIN_BUSY');
    activeLogins++;
    try { return await verifyPassword(password, stored); }
    finally { activeLogins--; }
  };
  const sends = new Map<string, number[]>();
  const pending = new Map<string, string>();
  const preparing = new Map<string, { token: symbol; owner: string; fingerprint: string }>();
  // A failure hint is emitted only after resolving this ID's durable state.
  const sendOutcomes = new WeakMap<object, { state: SendState; current: () => SendState }>();
  const reportSend = (req: FastifyRequest, g: string, clientId: string) => (state: SendState) => {
    sendOutcomes.set(req, { state, current: () => {
      const f = req.session.user.familyId, id = outgoingId(clientId), m = store.getMessage(f, g, id);
      if (m && m.authorUserId !== req.session.user.id) return 'unknown';
      const key = outgoingKey(f, g, id), inFlight = pending.has(key) || preparing.has(key);
      if (pending.has(key) && pending.get(key) !== req.session.user.id ||
        preparing.has(key) && preparing.get(key)!.owner !== req.session.user.id) return 'unknown';
      return m || inFlight ? sendState(m, inFlight) : state;
    } });
  };
  const activeUploads = new Set<string>();
  app.decorateRequest('session', null as unknown as Session);
  app.setErrorHandler((error, req, reply) => {
    const e = responseError(error);
    // The original failure (an unexpected throw, or an AppError's cause) as class and kind only.
    const cause = e === error ? (e instanceof AppError ? e.cause : undefined) : error;
    const route = req.routeOptions?.url ?? 'unmatched';
    if (req.session) store.diagnostics.recordError(req.session.user.familyId, { code: e.code, status: e.status,
      method: req.method, route, ref: req.id, error: cause, cause: cause === undefined ? undefined : failureCause(cause) });
    if (e.status >= 500) logServerFailure({ status: e.status, code: e.code, method: req.method, route, ref: req.id,
      class: cause === undefined ? null : errorClassName(cause), kind: cause === undefined ? null : failureCause(cause) });
    const outcome = sendOutcomes.get(req);
    reply.code(e.status).send({
      ...(outcome?.state === 'failed' && outcome.current() === 'failed' ? { sendOutcome: 'not_submitted' } : {}),
      error: e.code,
      ref: req.id,
    });
  });
  app.addHook('onRequest', async (req, reply) => {
    reply
      .header('Cache-Control', 'no-store, max-age=0')
      .header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'no-referrer')
      .header('Cross-Origin-Resource-Policy', 'same-origin')
      .header('Permissions-Policy', 'microphone=(self), camera=(), geolocation=()')
      .header(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'; object-src 'none'",
      );
    if (!req.url.startsWith('/api/')) return;
    const origin = req.headers.origin;
    if (origin && !acceptedOrigin(origin)) throw new AppError(403, 'ORIGIN_DENIED');
    if (!['GET', 'HEAD'].includes(req.method) && !acceptedOrigin(origin)) throw new AppError(403, 'ORIGIN_DENIED');
    if (req.url === '/api/login' || req.url === '/api/setup' || req.url === '/api/setup/status') return;
    const s = store.session(req.cookies.sid || '');
    if (!s) throw new AppError(401, 'SIGN_IN_REQUIRED');
    const account = req.headers['x-yahad-account'] ?? (req.query as Record<string, unknown>).account;
    if (account !== undefined && account !== s.user.id) throw new AppError(409, 'ACCOUNT_CHANGED');
    req.session = s;
    if (!['GET', 'HEAD'].includes(req.method)) {
      // The origin is already accepted here; a token mismatch means this page holds the
      // token of another session (a newer sign-in in another window replaced the cookie).
      if (req.headers['x-csrf-token'] !== s.csrf) throw new AppError(403, 'CSRF_DENIED');
      if (req.url !== '/api/logout') store.session(s.sid, true);
    }
  });
  const parent = (s: Session) => {
    if (s.user.role !== 'parent') throw new AppError(403, 'PARENT_ONLY');
  };
  app.addHook('preHandler', async req => {
    if (req.url.split('?')[0].startsWith('/api/groups')) store.usage.require(req.session);
  });
  app.addHook('onSend', async (req, reply, payload) => {
    if (reply.statusCode < 400 && req.url.split('?')[0].startsWith('/api/groups') && req.session) {
      if (!store.session(req.session.sid)) throw new AppError(401, 'SIGN_IN_REQUIRED');
      store.usage.require(req.session);
    }
    return payload;
  });
  const group = (s: Session, g: string) => { store.usage.require(s); return service.requireGroup(s.user, g); };
  const current = (s: Session, g: string) => {
    if (!store.session(s.sid)) throw new AppError(401, 'SIGN_IN_REQUIRED');
    group(s, g);
  };
  const capable = (s: Session, key: string) => {
    if (!(service.connector(s.user.familyId).capabilities as any)[key])
      throw new AppError(409, 'UNSUPPORTED');
  };
  const rateSend = (s: Session) => {
    const k = `${s.user.familyId}:${s.user.id}`,
      times = (sends.get(k) || []).filter((t) => t > Date.now() - 60_000);
    if (times.length >= 30) throw new AppError(429, 'SEND_RATE_LIMIT');
    times.push(Date.now());
    sends.set(k, times);
  };
  const getMessage = (s: Session, g: string, id: string) => {
    group(s, g);
    const m = store.getMessage(s.user.familyId, g, id);
    if (!m || m.deleted) throw deny();
    return m;
  };
  const own = (s: Session, g: string, id: string) => {
    const m = getMessage(s, g, id);
    if (
      !m.fromMe ||
      (s.user.role === 'child' && m.authorUserId !== s.user.id) ||
      m.status === 'pending' ||
      m.status === 'failed' || !!m.clientId && m.status === 'unknown' && !acknowledgedSend(m)
    )
      throw new AppError(403, 'OWN_MESSAGE_ONLY');
    return m;
  };
  const requireOriginal = (s: Session,m: StoredMessage) => {
    const c=service.connector(s.user.familyId);
    if (m.restricted || m.kind==='unsupported' || readOnlyKind(m.kind) || c.originalAvailable && !c.originalAvailable(m))
      throw new AppError(409,'ORIGINAL_UNAVAILABLE');
  };
  let settingUp = false;
  app.get('/api/setup/status', async () => ({
    state: store.one('SELECT 1 FROM families LIMIT 1') ? 'complete' :
      options.bootstrap && Date.now() <= options.bootstrap.expiresAt ? 'ready' : 'closed',
  }));
  app.post('/api/setup', async (req, reply) => {
    const capability = req.headers['x-setup-token'];
    const bootstrap = options.bootstrap;
    if (!acceptedOrigin(req.headers.origin)) throw new AppError(403, 'ORIGIN_DENIED');
    if (!bootstrap || Date.now() > bootstrap.expiresAt || typeof capability !== 'string' ||
        !timingSafeEqual(Buffer.from(hash(capability)), Buffer.from(hash(bootstrap.token))) ||
        store.one('SELECT 1 FROM families LIMIT 1')) throw new AppError(403, 'SETUP_CLOSED');
    if (settingUp) throw new AppError(409, 'SETUP_BUSY');
    const data = z.object({ familyName: z.string().trim().min(1).max(80),
      name: accountNameSchema,
      password: z.string().min(4).max(256), confirmation: z.string().max(256) }).strict().parse(req.body);
    if (data.password !== data.confirmation) throw new AppError(400, 'PASSWORD_MISMATCH');
    settingUp = true;
    try {
      const family = await store.createFamily(data.familyName, data, undefined, true, initialOwner);
      // Consume the capability only after durable creation; restarting never reopens setup.
      options.bootstrap = undefined;
      // The capability authorizes this first parent; continue directly into the
      // authenticated UI without asking them to type the new passphrase again.
      const session = store.createSession(store.user(store.one('SELECT * FROM users WHERE id=?', family.parentId)));
      reply.setCookie('sid', session.sid, { httpOnly: true, sameSite: 'strict', secure: config.secureCookie,
        path: '/', maxAge: Math.floor(config.sessionMs / 1000) });
      return { ok: true };
    } finally { settingUp = false; }
  });
  app.post('/api/login', async (req, reply) => {
    if (!acceptedOrigin(req.headers.origin)) throw new AppError(403, 'ORIGIN_DENIED');
    const input = z
      .object({ name: accountNameSchema, password: z.string().max(256) }).strict()
      .parse(req.body);
    const row = store.one('SELECT * FROM users WHERE name_key=?', accountNameKey(input.name));
    const accessRevision = row?.role === 'child' ? store.childAccess(row.family_id, row.id).revision : 0;
    if (activeLogins >= 3) throw new AppError(429, 'LOGIN_BUSY');
    const credentialKey = row ? `account:${row.family_id}:${row.id}` : `unknown:${accountNameKey(input.name)}`;
    if (!credentialThrottle.reserve(credentialKey, req.ip)) {
      reply.header('Retry-After', '900');
      throw new AppError(429, 'LOGIN_WAIT');
    }
    const valid = await limitedVerify(input.password,
      row?.password || '00000000000000000000000000000000:' + '00'.repeat(64));
    if (!row || !valid) throw new AppError(401, 'INVALID_CREDENTIALS');
    // Password verification yields. Do not finish a stale-name login after a
    // concurrent rename (or accept a password replaced while verification ran).
    const authenticated = store.one('SELECT * FROM users WHERE family_id=? AND id=? AND name_key=? AND password=?',
      row.family_id, row.id, accountNameKey(input.name), row.password);
    if (!authenticated) throw new AppError(401, 'INVALID_CREDENTIALS');
    if (authenticated.role === 'child') {
      const access = store.childAccess(authenticated.family_id, authenticated.id);
      if (access.paused) throw new AppError(403, 'CHILD_ACCESS_PAUSED');
      if (access.revision !== accessRevision) throw new AppError(401, 'SIGN_IN_REQUIRED');
    }
    if (req.cookies.sid) {
      store.usage.pauseSession(req.cookies.sid);
      store.run('DELETE FROM sessions WHERE id=?', hash(req.cookies.sid));
    }
    const session = store.createSession(store.user(authenticated));
    credentialThrottle.clear(credentialKey);
    reply.setCookie('sid', session.sid, {
      httpOnly: true,
      secure: config.secureCookie,
      sameSite: 'strict',
      path: '/',
      maxAge: config.sessionMs / 1000,
    });
    return { ok: true };
  });
  app.get('/api/me', async (req) => {
    const s = req.session;
    return {
      user: s.user,
      csrf: s.csrf,
      connector: config.connector,
      capabilities: service.connectors.get(s.user.familyId)?.capabilities || {},
      connection: service.states.get(s.user.familyId)?.state || 'idle',
      idleMs: s.user.role === 'child' ? config.childIdleMs : null,
      maxMedia: config.maxMedia,
      senderLabel: store.identityLabel(s.user.familyId, s.user.id),
      // The address other devices open. A parent may be on another accepted entry
      // point, such as the loopback address Windows Setup opens.
      siteOrigin: s.user.role === 'parent' ? config.origin : undefined,
      homeNetwork: s.user.role === 'parent' ? config.homeNetwork : undefined,
      // A child sees that word alerts are on, never the words or what they found.
      safetyActive: s.user.role === 'child' ? store.safety.active(s.user.familyId, s.user.id) : undefined,
      // A parent may point out a message the local check should have told them about.
      messageCheck: s.user.role === 'parent' && !!store.safety.modelChildren(s.user.familyId).length || undefined,
      // What this child's use shows other people (the parent's switches); a parent shows all.
      sharing: s.user.role === 'child' ? store.sharing.get(s.user.familyId, s.user.id) : undefined,
    };
  });
  app.post('/api/activity', async () => ({ ok: true }));
  // The web app reports its own crash (the screen fell to the error page) with the
  // reference it showed. Closed fields only: no stack, message, component or URL.
  app.post('/api/client-error', async req => {
    const data = z.object({ kind: z.literal('render'), errorClass: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/),
      ref: z.string().regex(/^[a-z0-9]{6,16}$/) }).strict().parse(req.body);
    store.diagnostics.recordError(req.session.user.familyId, { code: 'CLIENT_RENDER_FAILED', route: 'client:render',
      ref: data.ref, errorClass: data.errorClass });
    return { ok: true };
  });
  app.get('/api/usage', async req => {
    if (req.session.user.role !== 'child') throw new AppError(403, 'CHILD_ONLY');
    return store.usage.status(req.session.user.familyId, req.session.user.id, req.session.sid);
  });
  app.post('/api/usage/open', async req => {
    if (req.session.user.role !== 'child') throw new AppError(403, 'CHILD_ONLY');
    z.object({}).strict().parse(req.body);
    return store.usage.open(req.session);
  });
  app.post('/api/usage/heartbeat', async req => {
    if (req.session.user.role !== 'child') throw new AppError(403, 'CHILD_ONLY');
    const data = z.object({ tab: z.uuid(), seq: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER), active: z.boolean() }).strict().parse(req.body);
    return store.usage.heartbeat(req.session, data.tab, data.seq, data.active);
  });
  app.get<{ Params: { c: string } }>('/api/parent/usage/:c', async req => {
    parent(req.session);
    return store.usage.status(req.session.user.familyId, req.params.c);
  });
  app.put<{ Params: { c: string } }>('/api/parent/usage/:c', async req => {
    parent(req.session);
    const { minutes } = z.object({ minutes: z.number().int().min(0).max(1000000).nullable() }).strict().parse(req.body);
    const status = store.usage.setPolicy(req.session.user.familyId, req.params.c, minutes);
    service.notify(req.session.user.familyId, undefined, 'usage');
    return status;
  });
  app.post<{ Params: { c: string } }>('/api/parent/usage/:c/bonus', async req => {
    parent(req.session);
    const data = z.object({ requestId: z.uuid(), day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), dayKey: z.string().max(100).optional(), minutes: z.number().int().min(1).max(1000000) }).strict().parse(req.body);
    const status = store.usage.bonus(req.session.user.familyId, req.params.c, data.requestId, data.day, data.minutes, data.dayKey);
    service.notify(req.session.user.familyId, undefined, 'usage');
    return status;
  });
  app.put('/api/parent/usage-timezone', async req => {
    parent(req.session);
    const { timezone } = z.object({ timezone: z.string().min(1).max(100) }).strict().parse(req.body);
    store.usage.setTimezone(req.session.user.familyId, timezone);
    service.notify(req.session.user.familyId, undefined, 'usage');
    return { ok: true };
  });
  app.post('/api/logout', async (req, reply) => {
    store.usage.pauseSession(req.session.sid);
    store.run('DELETE FROM sessions WHERE id=?', hash(req.session.sid));
    service.notify(req.session.user.familyId, undefined, 'session');
    reply.clearCookie('sid', { path: '/' });
    return { ok: true };
  });
  app.post('/api/password', async (req) => {
    const data = z
      .object({ current: z.string().max(256), next: z.string().min(4).max(256), confirmation: z.string().max(256) })
      .parse(req.body);
    if (data.next !== data.confirmation) throw new AppError(400, 'PASSWORD_MISMATCH');
    const s = req.session,
      row = store.one(
        'SELECT password FROM users WHERE family_id=? AND id=?',
        s.user.familyId,
        s.user.id,
      );
    if (!credentialThrottle.reserve(`account:${s.user.familyId}:${s.user.id}`, req.ip))
      throw new AppError(429, 'LOGIN_WAIT');
    if (!(await limitedVerify(data.current, row.password)))
      throw new AppError(403, 'WRONG_PASSWORD');
    const next = await passwordHash(data.next);
    store.usage.revokeUser(s.user.familyId, s.user.id);
    credentialThrottle.clear(`account:${s.user.familyId}:${s.user.id}`);
    store.run(
      'UPDATE users SET password=? WHERE family_id=? AND id=?',
      next,
      s.user.familyId,
      s.user.id,
    );
    store.run('DELETE FROM sessions WHERE family_id=? AND user_id=?', s.user.familyId, s.user.id);
    service.notify(s.user.familyId, undefined, 'session');
    return { ok: true };
  });
  app.get<{ Params: { g: string } }>('/api/groups/:g/photo', async (req, reply) => {
    const s = req.session;
    const photo = await service.groupPhoto(s.user, req.params.g);
    if (!store.session(s.sid)) throw new AppError(401, 'SIGN_IN_REQUIRED');
    service.requirePhotoGroup(s.user, req.params.g);
    store.usage.require(s);
    if (!photo) throw deny();
    return reply.type(photo.mime).send(photo.bytes);
  });
  app.get('/api/groups', async (req) => {
    const s = req.session,
      f = s.user.familyId;
    // A single authorization policy governs lists and every content route; the list
    // applies it once, in the same query that reads each chat's latest message.
    return store.chatList(s.user).map(({ unreadCount: unread, last, ...g }) => ({
      ...g,
      canRead: true,
      unreadCount: unread,
      last: last ? service.public(f, last) : undefined,
    }));
  });
  app.get<{ Params: { g: string }; Querystring: { cursor?: string; q?: string } }>(
    '/api/groups/:g/messages',
    async (req) => {
      const s = req.session,
        g = req.params.g;
      group(s, g);
      let cursor;
      if (req.query.cursor) {
        try {
          cursor = z
            .object({ time: z.number(), id: z.string().max(180) })
            .parse(JSON.parse(Buffer.from(req.query.cursor, 'base64url').toString()));
        } catch {
          throw new AppError(400, 'BAD_CURSOR');
        }
      }
      const items = store.messages(s.user.familyId, g, cursor, 41);
      const more = items.length > 40;
      if (more) items.shift();
      return {
        messages: items.map((m) => service.public(s.user.familyId, m)),
        cursor: more
          ? Buffer.from(JSON.stringify({ time: items[0].time, id: items[0].id })).toString(
              'base64url',
            )
          : null,
        history: 'partial',
      };
    },
  );
  app.get<{ Params: { g: string }; Querystring: { q: string } }>(
    '/api/groups/:g/search',
    async (req) => {
      const s = req.session,
        g = req.params.g;
      group(s, g);
      const q = z.string().min(1).max(120).parse(req.query.q).toLocaleLowerCase();
      const result: StoredMessage[] = [];
      let cursor;
      let scanned = 0;
      while (scanned < 2000 && result.length < 40) {
        const page = store.messages(s.user.familyId, g, cursor, 100);
        if (!page.length) break;
        for (const m of page)
          // Matched as shown, so a search cannot find the number behind a mention.
          if (!m.deleted && neutralMentions(m.text).text.toLocaleLowerCase().includes(q)) result.push(m);
        cursor = { time: page[0].time, id: page[0].id };
        scanned += page.length;
        if (page.length < 100) break;
      }
      return {
        messages: result.slice(-40).map((m) => service.public(s.user.familyId, m)),
        limited: scanned >= 2000,
      };
    },
  );
  const outgoingId = (clientId: string) => 'FC' + clientId.replaceAll('-', '').toUpperCase();
  const outgoingKey = (f: string, g: string, id: string) => `${f}:${g}:${id}`;
  const markUnconfirmed = (f: string, g: string, id: string, safe: boolean) => {
    const m = store.getMessage(f, g, id);
    if (!m || m.deleted || m.restricted || acknowledgedSend(m)) return;
    store.putMessage(f, { ...m, status: safe ? 'failed' : 'unknown', retrySafe: safe });
    service.notify(f, g);
  };
  const existingSend = (s: Session, g: string, data: { clientId: string }, fingerprint: string, report: (state: SendState) => void = () => {}, reservation?: symbol) => {
    const f = s.user.familyId, id = outgoingId(data.clientId), m = store.getMessage(f, g, id);
    const key = outgoingKey(f, g, id), preparation = preparing.get(key);
    if (preparation && preparation.token !== reservation) {
      if (preparation.owner !== s.user.id) throw deny();
      report('pending');
      throw new AppError(409, preparation.fingerprint === fingerprint ? 'SEND_PENDING' : 'SEND_ID_CONFLICT');
    }
    if (!m) { if (pending.has(key)) { if (pending.get(key) !== s.user.id) throw deny(); report('pending'); throw new AppError(409, 'SEND_PENDING'); } return; }
    if (!m.fromMe || m.authorUserId !== s.user.id || m.clientId !== data.clientId) throw deny();
    const state = sendState(m, pending.has(outgoingKey(f, g, id)));
    report(state);
    if (m.sendRequestHash && m.sendRequestHash !== fingerprint) throw new AppError(409, 'SEND_ID_CONFLICT');
    if (state === 'confirmed') return { outcome: 'confirmed' as const, message: service.public(f, m) };
    if (state === 'pending') throw new AppError(409, 'SEND_PENDING');
    if (state === 'unknown') { markUnconfirmed(f, g, id, false); throw new AppError(502, 'SEND_UNCERTAIN'); }
    // Only a proven non-submission permits an explicit retry with the same ID.
  };
  app.get<{ Params: { g: string; clientId: string } }>('/api/groups/:g/outgoing/:clientId', async req => {
    const s = req.session, g = req.params.g, clientId = z.uuid().parse(req.params.clientId);
    current(s, g);
    const f = s.user.familyId, id = outgoingId(clientId), m = store.getMessage(f, g, id);
    const preparation = preparing.get(outgoingKey(f, g, id));
    if (pending.has(outgoingKey(f, g, id)) && pending.get(outgoingKey(f, g, id)) !== s.user.id ||
      preparation && preparation.owner !== s.user.id || m && (!m.fromMe || m.authorUserId !== s.user.id || m.clientId !== clientId)) throw deny();
    const state = sendState(m, pending.has(outgoingKey(f, g, id)) || !!preparation);
    if (m && state === 'unknown') markUnconfirmed(f, g, id, false);
    return { state };
  });
  /** An opaque, per-chat reference to a member: it names no number and works only in this chat. */
  const memberToken = (f: string, g: string, id: string) =>
    createHmac('sha256', store.groupKey(f, g)).update('mention\n' + id).digest('base64url').slice(0, 22);
  /** Who may be mentioned in a group the account may use, by token. A send asks `fresh`:
   * its mentions are checked against the membership as the provider reports it now. */
  const mentionMembers = async (s: Session, g: string, fresh = false) => {
    group(s, g);
    capable(s, 'mentions');
    const c = service.connector(s.user.familyId);
    if (conversationKind(g) !== 'group' || !c.members) throw new AppError(400, 'INVALID_MENTION');
    if (service.states.get(s.user.familyId)?.state !== 'connected') throw new AppError(409, 'NOT_CONNECTED');
    let members;
    try { members = await c.members(g, fresh); }
    catch (error) { throw new AppError(502, 'MEMBERS_UNAVAILABLE', { cause: error }); }
    current(s, g);
    const f = s.user.familyId, byToken = new Map<string, { id: string; name: string; token: string }>();
    for (const m of members) { const token = memberToken(f, g, m.id); byToken.set(token, { ...m, token }); }
    return byToken;
  };
  app.get<{ Params: { g: string } }>('/api/groups/:g/members', async req => {
    const members = await mentionMembers(req.session, req.params.g);
    return { members: [...members.values()].map(({ token, name }) => ({ token, name }))
      .sort((a, b) => a.name.localeCompare(b.name)) };
  });
  /** Each range must read `@name` of a current member of this chat; ranges are kept in order. */
  const outgoingMentions = (text: string, mentions: z.infer<typeof mentionSchema>[] | undefined, members?: Map<string, { id: string; name: string; token: string }>) => {
    if (!mentions?.length) return undefined;
    const out: { start: number; length: number; name: string; id: string; token: string }[] = [];
    let end = 0;
    for (const m of [...mentions].sort((a, b) => a.start - b.start)) {
      const member = members?.get(m.token);
      if (!member || m.start < end || m.start + m.length > text.length || m.length !== member.name.length + 1 ||
        text.slice(m.start, m.start + m.length) !== '@' + member.name) throw new AppError(400, 'INVALID_MENTION');
      out.push({ start: m.start, length: m.length, name: member.name, id: member.id, token: member.token });
      end = m.start + m.length;
    }
    return out;
  };
  async function send(
    s: Session, g: string, data: z.infer<typeof sendSchema>,
    attachment?: { bytes: Buffer; mime: string; filename: string; kind: SendKind; jpegThumbnail?: Buffer },
    fingerprint = sendRequestHash(data, attachment),
    report: (state: SendState) => void = () => {},
    reservation?: symbol,
    members?: Map<string, { id: string; name: string; token: string }>,
    poll?: { options: string[]; multiple: boolean },
  ) {
    return deliver(s, g, data.clientId, fingerprint, report, reservation, () => {
      const f = s.user.familyId, c = service.connector(f);
      if (attachment) capable(s, attachment.kind);
      if (poll && !c.capabilities.polls?.create) throw new AppError(409, 'UNSUPPORTED');
      if (!attachment && !data.text) throw new AppError(400, 'EMPTY_MESSAGE');
      const kind: SendKind = attachment?.kind || (poll ? 'poll' : 'text');
      if (data.mentions?.length && !mentionKinds.includes(kind)) throw new AppError(400, 'INVALID_MENTION');
      const mentions = outgoingMentions(data.text, data.mentions, members);
      rateSend(s);
      const reply = data.replyId ? getMessage(s, g, data.replyId) : undefined;
      if (reply) { capable(s, 'reply'); requireOriginal(s, reply); }
      const label = s.user.role === 'child' ? store.identityLabel(f, s.user.id) : '';
      // A poll carries its creator's name in the question, where everyone who votes sees it.
      // A question too long for WAHA's limit with the name goes after a name marker instead.
      const needsMarker = !!label && (kind === 'audio' || kind === 'sticker' ||
        kind === 'poll' && `${label}: ${data.text}`.length > pollLimits.question);
      const prefix = label && !needsMarker ? `${label}: ` : '';
      const text = prefix + data.text;
      // The name prefix moves every range by its length; the pending row shows the mentions too.
      const shifted = mentions?.map((m) => ({ ...m, start: m.start + prefix.length }));
      return {
        kind, text, reply, bytes: attachment?.bytes, mime: attachment?.mime, filename: attachment?.filename,
        mentions: shifted?.map(({ start, length, name, token }) => ({ start, length, name, token })),
        marker: needsMarker ? `${label} · ${kind === 'audio' ? 'הודעה קולית' : kind === 'poll' ? 'סקר' : 'מדבקה'}` : undefined,
        poll,
        call: (wireReply, beforeSend) => c.send({ id: outgoingId(data.clientId), groupId: g, text, kind, bytes: attachment?.bytes,
          mime: attachment?.mime, filename: attachment?.filename, jpegThumbnail: attachment?.jpegThumbnail, reply: wireReply,
          mentions: shifted?.map(({ start, length, name, id }) => ({ start, length, name, id })), poll, beforeSend }),
      };
    });
  }
  /** One outgoing message, from its pending row to the provider's acknowledgement: a repeated
   * client ID is answered from its stored outcome, access is checked again right before each
   * submission, and only a proven non-submission is ever offered for retry. */
  async function deliver(
    s: Session, g: string, clientId: string, fingerprint: string, report: (state: SendState) => void,
    reservation: symbol | undefined, prepare: () => Delivery,
  ) {
    current(s, g);
    const f = s.user.familyId, prior = existingSend(s, g, { clientId }, fingerprint, report, reservation);
    if (prior) return prior;
    report('failed');
    const c = service.connector(f), retentionToken = store.groupKey(f, g).toString('hex');
    const sameRetention = () => store.retained(f, g) && store.groupKey(f, g).toString('hex') === retentionToken;
    const currentSend = () => { current(s, g); if (!sameRetention()) throw deny(); };
    const currentQuote = (quoted?: StoredMessage) => {
      currentSend(); if (!quoted) return;
      const latest = store.getMessage(f, g, quoted.id);
      if (!latest || latest.deleted || latest.restricted || latest.raw !== quoted.raw || latest.text !== quoted.text)
        throw new AppError(409, 'ORIGINAL_UNAVAILABLE');
      requireOriginal(s, latest);
    };
    if (service.states.get(f)?.state !== 'connected') throw new AppError(409, 'NOT_CONNECTED');
    const plan = prepare();
    const id = outgoingId(clientId), requestKey = outgoingKey(f, g, id);
    const label = s.user.role === 'child' ? store.identityLabel(f, s.user.id) : '';
    store.putMessage(f, { id, groupId: g, sender: 'אני', fromMe: true, time: Date.now(), kind: plan.kind,
      text: plan.text, mentions: plan.mentions, mentioned: plan.mentions?.length ? true : undefined, forwarded: plan.forwarded, mime: plan.forwarded ? plan.mime : undefined,
      filename: plan.forwarded ? plan.filename : undefined, status: 'pending', reactions: {}, clientId, sendRequestHash: fingerprint,
      retrySafe: false, replyId: plan.reply?.id, authorUserId: s.user.id, authorLabel: label || undefined,
      // The provider counts the poll's votes from the start; the options are word-checked with the question.
      ...(plan.poll ? { poll: { options: plan.poll.options }, pollState: newPollState({ source: 'provider', creators: [],
        selectable: plan.poll.multiple ? plan.poll.options.length : 1 }, plan.text, plan.poll.options) } : {}) });
    pending.set(requestKey, s.user.id); service.notify(f, g);
    let mainStarted = false, mainConfirmed = false, markerUncertain = false;
    const submit = async (target: string, quoted: StoredMessage | undefined, call: (beforeSend: () => void) => Promise<Incoming>,
      content: { bytes?: Buffer; mime?: string; filename?: string; mentions?: Mention[] }, gate?: () => void) => {
      let started = false, gateRejected = false;
      try {
        report('unknown');
        const sent = await call(() => {
          try { currentQuote(quoted); gate?.(); } catch (error) { gateRejected = true; throw error; }
          started = true;
        });
        if (!sent || sent.id !== target || sent.groupId !== g || !sent.fromMe) throw new Error('No matching provider acknowledgement');
        const status = sent.status || 'unknown';
        // Retain a known acknowledgement for the parent even if the originating
        // child expires/pauses meanwhile. Returning content still rechecks current().
        if (sameRetention()) {
          const row = store.getMessage(f, g, target);
          if (row && !row.deleted && !row.restricted) {
            store.putMessage(f, { ...row, sendAcknowledged: true, retrySafe: false,
              status: confirmedSend(row.status) ? row.status : status });
            await service.ingest(f, { ...sent, id: target, status, bytes: content.bytes,
              mime: content.mime || sent.mime, filename: content.filename || sent.filename,
              mentions: content.mentions, replyId: quoted?.id }, sameRetention);
          }
        }
        if (target === id) { mainConfirmed = true; report('confirmed'); }
        return sent;
      } catch (error) {
        // Not sent: stopped before submission (the gate, or the connector's own proof), or a
        // refusal the provider gives only before sending anything.
        const safe = !started && (gateRejected || error instanceof SendNotSubmittedError) || error instanceof ProviderRefusedError;
        if (sameRetention()) markUnconfirmed(f, g, target, safe);
        if (target === id && !safe) mainStarted = true;
        if (target !== id && !safe) markerUncertain = true;
        throw error;
      }
    };
    try {
      currentSend(); let wireReply = plan.reply;
      if (plan.marker) {
        // The latest marker is reused only while it stands; a deleted one is replaced by the next.
        const markers = markersOf((markerId) => store.getMessage(f, g, markerId), id);
        let marker = markers.rows.at(-1);
        if (marker && !marker.deleted && !acknowledgedSend(marker) && !(marker.status === 'failed' && marker.retrySafe === true)) {
          markerUncertain = true; throw new AppError(502, 'SEND_UNCERTAIN');
        }
        if (!marker || marker.deleted || !acknowledgedSend(marker)) {
          const markerId = !marker || marker.deleted ? markers.next : marker.id;
          marker = { id: markerId, groupId: g, sender: 'אני', fromMe: true, time: Date.now() - 1, kind: 'text',
            text: plan.marker, status: 'pending', reactions: {}, authorUserId: s.user.id, authorLabel: label, retrySafe: false };
          store.putMessage(f, marker);
          const text = marker.text;
          await submit(markerId, plan.reply, beforeSend => c.send({ id: markerId, groupId: g, text, kind: 'text', reply: plan.reply, beforeSend }), {}, plan.gate);
          currentSend(); marker = store.getMessage(f, g, markerId);
        }
        // A forward cannot quote; the other kinds answer the marker, which ties them to the name.
        if (!wireReply && !plan.forwarded) wireReply = marker;
      }
      currentSend();
      await submit(id, wireReply, beforeSend => plan.call(wireReply, beforeSend),
        { bytes: plan.bytes, mime: plan.mime, filename: plan.filename, mentions: plan.mentions }, plan.gate);
      currentSend();
      return { outcome: 'confirmed' as const, message: service.public(f, store.getMessage(f, g, id)!) };
    } catch (error) {
      if (sameRetention() && !mainConfirmed) markUnconfirmed(f, g, id, !mainStarted && !markerUncertain);
      report(mainConfirmed ? 'confirmed' : store.getMessage(f, g, id)?.retrySafe === true ? 'failed' : 'unknown');
      if (error instanceof UsageError || error instanceof AppError) throw error;
      const safe = (error instanceof SendNotSubmittedError || error instanceof ProviderRefusedError) && store.getMessage(f, g, id)?.retrySafe === true;
      throw new AppError(safe ? 409 : 502, safe ? 'SEND_NOT_SUBMITTED' : 'SEND_UNCERTAIN');
    } finally { pending.delete(requestKey); }
  }
  /** Forwarding sends the stored original again, to another chat the account may use. Both chats
   * are checked now and again right before submission; a child's name goes first, as a marker. */
  app.post<{ Params: { g: string; id: string } }>('/api/groups/:g/messages/:id/forward', async req => {
    const s = req.session, from = req.params.g;
    const data = z.object({ to: z.string().min(1).max(180), clientId: z.uuid() }).strict().parse(req.body);
    capable(s, 'forward');
    group(s, from);
    group(s, data.to);
    const report = reportSend(req, data.to, data.clientId);
    // A repeat of a recorded forward is answered from its record, even if the source changed since.
    return deliver(s, data.to, data.clientId, forwardRequestHash(from, req.params.id), report, undefined, () => {
      const f = s.user.familyId, c = service.connector(f);
      if (!c.forward) throw new AppError(409, 'UNSUPPORTED');
      const source = forwardable(s, from, req.params.id);
      rateSend(s);
      const media = source.mediaId ? store.getMedia(f, from, source.mediaId) : undefined;
      const label = s.user.role === 'child' ? store.identityLabel(f, s.user.id) : '';
      return {
        kind: source.kind as SendKind, text: source.text, forwarded: true,
        mime: source.mime, filename: source.filename, bytes: media?.bytes,
        marker: label ? `${label} · הודעה מועברת` : undefined,
        // The source chat is checked again with the target, right before submission.
        gate: () => { current(s, from); const latest = forwardable(s, from, source.id); if (latest.text !== source.text) throw new AppError(409, 'ORIGINAL_UNAVAILABLE'); },
        call: (_reply, beforeSend) => c.forward!(from, source, data.to, outgoingId(data.clientId), beforeSend),
      };
    });
  });
  /** A message that may be forwarded: readable here, an original the provider still holds, of a
   * kind it forwards, settled if it is ours, and without mentions (the copy would show numbers). */
  function forwardable(s: Session, g: string, id: string) {
    const m = getMessage(s, g, id);
    requireOriginal(s, m);
    if (!(['text', 'image', 'video', 'document', 'audio', 'sticker'] as Kind[]).includes(m.kind) ||
      carriesMentions(m) || m.fromMe && m.clientId && !acknowledgedSend(m) || m.status === 'pending' || m.status === 'failed')
      throw new AppError(409, 'FORWARD_UNAVAILABLE');
    return m;
  }
  app.post<{ Params: { g: string } }>('/api/groups/:g/messages', async req => {
    const data = sendSchema.parse(req.body);
    // Members are read before the send starts: nothing awaits between its duplicate check and its pending row.
    const members = data.mentions?.length ? await mentionMembers(req.session, req.params.g, true) : undefined;
    return send(req.session, req.params.g, data, undefined, undefined, reportSend(req, req.params.g, data.clientId), undefined, members);
  });
  app.post<{ Params: { g: string } }>('/api/groups/:g/polls', async req => {
    const { clientId, name, options, multiple } = pollSchema.parse(req.body), poll = { options, multiple };
    const data = { clientId, text: name };
    return send(req.session, req.params.g, data, undefined, sendRequestHash(data, undefined, poll),
      reportSend(req, req.params.g, clientId), undefined, undefined, poll);
  });
  app.post<{ Params: { g: string } }>('/api/groups/:g/media', async (req) => {
    const s = req.session,
      g = req.params.g;
    group(s, g);
    if (activeUploads.size >= 2) throw new AppError(429, 'UPLOAD_BUSY');
    activeUploads.add(req.id);
    let preparationKey: string | undefined, reservation: symbol | undefined;
    try {
      const fields: Record<string, string> = {};
      let bytes: Buffer | undefined,
        preview: Buffer | undefined,
        filename = '',
        mime = '';
      for await (const part of req.parts()) {
        if (part.type === 'file') {
          if (part.fieldname === 'preview' && !preview) preview = await part.toBuffer();
          else if (part.fieldname === 'file' && !bytes) {
            filename = part.filename.replace(/[\r\n\\/]/g, '_').slice(0, 160);
            mime = part.mimetype;
            bytes = await part.toBuffer();
          } else throw new AppError(400, 'UNEXPECTED_FILE');
        } else fields[part.fieldname] = String(part.value);
      }
      if (!bytes?.length) throw new AppError(400, 'NO_FILE');
      let mentions: unknown;
      try { mentions = fields.mentions ? JSON.parse(fields.mentions) : undefined; }
      catch { throw new AppError(400, 'INVALID_INPUT'); }
      const data = sendSchema.parse({
        clientId: fields.clientId,
        text: fields.text || '',
        replyId: fields.replyId || undefined,
        mentions,
      });
      const fingerprint = sendRequestHash(data, { bytes, mime, filename, voice: fields.voice === 'true', sticker: fields.sticker === 'true' });
      const report = reportSend(req, g, data.clientId), prior = existingSend(s, g, data, fingerprint, report);
      if (prior) return prior;
      preparationKey = outgoingKey(s.user.familyId, g, outgoingId(data.clientId)); reservation = Symbol();
      preparing.set(preparationKey, { token: reservation, owner: s.user.id, fingerprint });
      report('failed');
      const upload = bytes;
      // Validation only: the browser made the Ogg Opus voice message and the JPEG preview.
      const prepared = await store.diagnostics.measureAsync(s.user.familyId, 'media_prepare', async () => {
        if (fields.voice === 'true') {
          capable(s, 'audio');
          try { validateVoiceOgg(upload); }
          catch (error) {
            if (error instanceof VoiceRejection) throw new AppError(error.code === 'AUDIO_TOO_LARGE' ? 413 : 400, error.code);
            throw error;
          }
          return { kind: 'audio' as SendKind, mime: 'audio/ogg; codecs=opus' };
        }
        const { fileTypeFromBuffer } = await import('file-type');
        const detected = (await fileTypeFromBuffer(upload))?.mime.split(';')[0];
        if (fields.sticker === 'true') {
          if (detected !== 'image/webp') throw new AppError(400, 'WEBP_REQUIRED');
          return { kind: 'sticker' as SendKind, mime: detected };
        }
        return { kind: attachmentKind(detected) as SendKind, mime: detected || 'application/octet-stream' };
      });
      const { kind } = prepared;
      mime = prepared.mime;
      if (kind === 'audio') filename = 'voice.ogg';
      // Without our preview Baileys would make its own: FFmpeg for video, sharp/jimp
      // plus a plaintext temporary copy for images. A send never relies on that.
      if (needsPreview(kind) && !service.connector(s.user.familyId).capabilities.providerPreviews) {
        if (!preview) throw new AppError(400, 'PREVIEW_REQUIRED');
        if (!validJpegPreview(preview)) throw new AppError(400, 'INVALID_PREVIEW');
      } else if (preview) throw new AppError(400, 'PREVIEW_UNEXPECTED');
      const members = data.mentions?.length ? await mentionMembers(s, g, true) : undefined;
      current(s, g);
      return await send(s, g, data, { bytes, mime, filename, kind, jpegThumbnail: preview }, fingerprint, report, reservation, members);
    } finally {
      if (preparationKey && preparing.get(preparationKey)?.token === reservation) preparing.delete(preparationKey);
      activeUploads.delete(req.id);
    }
  });
  app.get<{ Params: { g: string; id: string } }>('/api/groups/:g/media/:id', async (req, reply) => {
    const s = req.session,
      g = req.params.g;
    group(s, g);
    const media = store.getMedia(s.user.familyId, g, req.params.id);
    if (!media) throw deny();
    const m = media.message;
    const inline =
      m.kind !== 'document' &&
      [
        'image/png',
        'image/jpeg',
        'image/webp',
        'image/gif',
        'video/mp4',
        'audio/ogg',
        'audio/mpeg',
        'audio/mp4',
        'audio/webm',
        'video/webm',
      ].includes(m.mime || '');
    reply
      .type(inline ? m.mime! : 'application/octet-stream')
      .header(
        'Content-Disposition',
        `${inline ? 'inline' : 'attachment'}; filename="attachment"; filename*=UTF-8''${encodeURIComponent(m.filename || 'attachment').replaceAll("'", '%27')}`,
      );
    reply.header('Accept-Ranges', 'bytes');
    const range = req.headers.range;
    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      let start = 0,
        end = media.bytes.length - 1;
      if (!match || (!match[1] && !match[2]))
        return reply.code(416).header('Content-Range', `bytes */${media.bytes.length}`).send();
      if (!match[1]) start = Math.max(0, media.bytes.length - Number(match[2]));
      else {
        start = Number(match[1]);
        if (match[2]) end = Math.min(end, Number(match[2]));
      }
      if (
        start > end ||
        start >= media.bytes.length ||
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end)
      )
        return reply.code(416).header('Content-Range', `bytes */${media.bytes.length}`).send();
      reply.code(206).header('Content-Range', `bytes ${start}-${end}/${media.bytes.length}`);
      return reply.send(media.bytes.subarray(start, end + 1));
    }
    return reply.send(media.bytes);
  });
  app.post<{ Params: { g: string; id: string } }>(
    '/api/groups/:g/messages/:id/reaction',
    async (req) => {
      const s = req.session,
        g = req.params.g;
      capable(s, 'reactions');
      const m = getMessage(s, g, req.params.id);
      requireOriginal(s,m);
      const { emoji } = z
        .object({ emoji: z.string().max(64).refine(validReaction) })
        .parse(req.body);
      rateSend(s);
      // The connector may wait before it submits; access is checked again at that moment.
      await service.connector(s.user.familyId).react(g, m, emoji, () => {
        current(s, g);
        requireOriginal(s, getMessage(s, g, m.id));
      });
      return { ok: true };
    },
  );
  /** The one place that decides whether this account may vote for the family. A vote is
   * the family account's single vote, visible to the whole chat as the parent's. */
  // A child votes only while the parent allows it; the vote is the family account's.
  const allowsPollVote = (s: Session) => sharingAllows(store, s.user.familyId, s.user.id, 'polls');
  app.post<{ Params: { g: string; id: string } }>('/api/groups/:g/messages/:id/vote', async (req) => {
    const s = req.session, g = req.params.g, f = s.user.familyId;
    const { options } = voteSchema.parse(req.body);
    const m = getMessage(s, g, req.params.id), c = service.connector(f);
    if (!c.capabilities.polls?.vote || !c.vote) throw new AppError(409, 'UNSUPPORTED');
    if (m.kind !== 'poll' || m.restricted || !validChoice(m, [])) throw new AppError(409, 'ORIGINAL_UNAVAILABLE');
    if (!validChoice(m, options)) throw new AppError(400, 'POLL_CHOICE_INVALID');
    if (!allowsPollVote(s)) throw new AppError(403, 'POLL_VOTE_NOT_ALLOWED');
    if (service.states.get(f)?.state !== 'connected') throw new AppError(409, 'NOT_CONNECTED');
    rateSend(s);
    const names = [...options].sort((a, b) => a - b).map((i) => m.poll!.options[i]);
    let started = false;
    try {
      await c.vote(g, m, names, () => {
        // Access, the switch and the poll itself are checked again at submission.
        current(s, g);
        if (!allowsPollVote(s)) throw new AppError(403, 'POLL_VOTE_NOT_ALLOWED');
        const latest = getMessage(s, g, m.id);
        if (latest.kind !== 'poll' || latest.restricted || latest.text !== m.text ||
          JSON.stringify(latest.poll?.options) !== JSON.stringify(m.poll?.options) || !validChoice(latest, options))
          throw new AppError(409, 'ORIGINAL_UNAVAILABLE');
        started = true;
      });
    } catch (error) {
      if (error instanceof AppError || error instanceof UsageError) throw error;
      // A failure after submission may follow a vote that WhatsApp accepted: never retried here.
      throw new AppError(started ? 502 : 409, started ? 'VOTE_UNCERTAIN' : 'VOTE_NOT_SUBMITTED');
    }
    const latest = store.getMessage(f, g, m.id);
    return { ok: true, message: latest ? service.public(f, latest) : undefined };
  });
  app.patch<{ Params: { g: string; id: string } }>('/api/groups/:g/messages/:id', async (req) => {
    const s = req.session,
      g = req.params.g;
    capable(s, 'edit');
    const m = own(s, g, req.params.id),
      c = service.connector(s.user.familyId);
      requireOriginal(s,m);
    // A name marker says who sent the message after it; a child never rewrites it.
    if (s.user.role === 'child' && markedId(m)) throw new AppError(409, 'NAME_MARKER_LOCKED');
    if (m.kind !== 'text' || Date.now() - m.time > c.capabilities.editWindowMs)
      throw new AppError(409, 'EDIT_WINDOW_CLOSED');
    const { text } = z.object({ text: textSchema.min(1) }).parse(req.body);
    rateSend(s);
    const wireText = m.authorLabel
      ? `${m.authorLabel}: ${text.startsWith(m.authorLabel + ': ') ? text.slice(m.authorLabel.length + 2) : text}`
      : text;
    await c.edit(g, m, wireText);
    return { ok: true };
  });
  app.delete<{ Params: { g: string; id: string } }>('/api/groups/:g/messages/:id', async (req) => {
    const s = req.session,
      g = req.params.g;
    capable(s, 'delete');
    const m = own(s, g, req.params.id), f = s.user.familyId, c = service.connector(f);
      requireOriginal(s,m);
    // A child's name marker stays while the message it names stands; it goes with that message.
    const marked = markedId(m);
    if (s.user.role === 'child' && marked && standing(store.getMessage(f, g, marked))) throw new AppError(409, 'NAME_MARKER_LOCKED');
    rateSend(s);
    await c.delete(g, m);
    // The message first: if a marker's deletion then fails, a name is left without its message,
    // never a message without its name. A marker left over may then be deleted on its own.
    let markerRemaining = false;
    if (!marked && m.clientId)
      for (const marker of markersOf((id) => store.getMessage(f, g, id), m.id).rows) {
        if (marker.deleted || !acknowledgedSend(marker)) continue;
        try { current(s, g); await c.delete(g, marker); }
        catch (error) { if (error instanceof AppError || error instanceof UsageError) throw error; markerRemaining = true; }
      }
    return markerRemaining ? { ok: true, markerRemaining: true } : { ok: true };
  });
  app.post<{ Params: { g: string } }>('/api/groups/:g/typing', async (req) => {
    const s = req.session,
      g = req.params.g;
    group(s, g);
    capable(s, 'typing');
    requireSharing({ store }, s, 'typing');
    const { active } = z.object({ active: z.boolean() }).strict().parse(req.body);
    await service.connector(s.user.familyId).presence(g, active);
    return { ok: true };
  });
  // This endpoint changes only this authenticated account's local unread state.
  // It never sends a WhatsApp read receipt or marks unseen messages in bulk.
  app.post<{ Params: { g: string } }>('/api/groups/:g/viewed', async (req) => {
    const s = req.session, g = req.params.g;
    group(s, g);
    const { ids } = z.object({ ids: z.array(z.string().min(1).max(180)).max(80) }).parse(req.body);
    for (const id of ids) getMessage(s, g, id);
    if (markLocallyViewed(store, s.user, g, ids)) service.notify(s.user.familyId, g);
    return { ok: true, unreadCount: unreadCount(store, s.user, g) };
  });
  app.post<{ Params: { g: string } }>('/api/groups/:g/read', async (req) => {
    const s = req.session,
      g = req.params.g;
    group(s, g);
    capable(s, 'read');
    requireSharing({ store }, s, 'read');
    const { ids } = z.object({ ids: z.array(z.string().min(1).max(180)).max(80) }).strict().parse(req.body);
    const messages = ids.map((id) => getMessage(s, g, id));
    // The connector may wait on the provider before it sends; the chat, the session and the
    // parent's switch are checked again right before each receipt, as sends are.
    await service.connector(s.user.familyId).read(g, messages, () => { current(s, g); requireSharing({ store }, s, 'read'); });
    return { ok: true };
  });
  app.get<{ Params: { g: string } }>('/api/groups/:g/history', async req => {
    group(req.session,req.params.g);
    return service.historyStatus(req.session.user.familyId,req.params.g);
  });
  app.post<{ Params: { g: string } }>('/api/groups/:g/history', async (req) => {
    const s = req.session,
      g = req.params.g;
    group(s, g);
    z.object({}).strict().parse(req.body || {});
    const status=await service.requestHistory(s.user.familyId,g);
    current(s,g);
    return status;
  });
  app.get('/health/ready', async (_req, reply) => {
    try {
      store.one('SELECT 1');
      const version = appVersion();
      if (version === 'unknown') throw new Error('Version unavailable');
      return { ok: true, version, databaseSchema: DATABASE_SCHEMA };
    } catch { return reply.code(503).send({ ok: false }); }
  });
  app.get('/api/parent/overview', async (req) => {
    const s = req.session;
    parent(s);
    const f = s.user.familyId;
    refreshManagedWaha(config);
    return {
      children: store
        .all('SELECT id,name FROM users WHERE family_id=? AND role=?', f, 'child')
        .map(u => {
          const access = store.childAccess(f, u.id);
          return { ...u, senderLabel: store.identityLabel(f, u.id), paused: access.paused, accessRevision: access.revision };
        }),
      groups: store.groups(f),
      grants: store.all('SELECT user_id,group_id FROM grants WHERE family_id=?', f),
      state: service.states.get(f)?.state || 'idle',
      connector: config.connector,
      wahaPreparing: config.managedWaha && !config.waha,
      wahaUpgrade: config.wahaUpgrade && config.connector === 'baileys',
      linked: !!store.one('SELECT linked FROM families WHERE id=?', f)?.linked,
      disconnect: store.one('SELECT value FROM instance_metadata WHERE key=?', 'disconnect:' + f)?.value || null,
      disconnectHistory: store.one('SELECT value FROM instance_metadata WHERE key=?', 'disconnect-history:' + f)?.value || null,
    };
  });
  app.get('/api/parent/updates', async req => {
    parent(req.session);
    return updateStatus(config, req.session.user, options.windowsUpdates);
  });
  app.post('/api/parent/updates', async req => {
    parent(req.session);
    const request = z.discriminatedUnion('action',[
      z.object({action:z.literal('check')}).strict(),
      z.object({action:z.literal('install'),target:updateTargetSchema.optional()}).strict(),
      z.object({action:z.literal('set_mode'),mode:z.enum(['notify','auto'])}).strict(),
    ]).parse(req.body);
    const state = await requestUpdate(config, req.session.user, request.action, 'mode' in request?request.mode:undefined,
      'target' in request?request.target:undefined, options.windowsUpdates);
    if (state === 'unavailable') throw new AppError(409, 'UPDATES_UNAVAILABLE');
    if (state === 'target_changed') throw new AppError(409, 'UPDATES_TARGET_CHANGED');
    if (state === 'mode_locked') throw new AppError(409, 'UPDATES_MODE_LOCKED');
    return { state };
  });
  app.get('/api/parent/diagnostics', async (req, reply) => {
    parent(req.session);
    if ((req.query as any)?.download === '1')
      reply.header('Content-Disposition', 'attachment; filename="yachad-diagnostics.json"');
    return store.diagnostics.report(req.session.user.familyId);
  });
  app.delete('/api/parent/diagnostics', async req => {
    parent(req.session);
    await store.diagnostics.clear(req.session.user.familyId);
    return { ok: true };
  });
  app.get('/api/parent/qr', async (req) => {
    parent(req.session);
    const state = service.states.get(req.session.user.familyId);
    return {
      state: state?.state || 'idle',
      qr: state?.qr ? await QRCode.toDataURL(state.qr, { margin: 2, width: 280 }) : null,
    };
  });
  if ((config.connector === 'waha' || config.wahaUpgrade) && config.waha?.callback && config.waha.hookKey) {
    const key = Buffer.from(config.waha.hookKey);
    // No browser session here. Notifications only wake an authenticated REST pull.
    app.post('/hooks/waha', { bodyLimit: 2 ** 20 }, async req => {
      const supplied = Buffer.from(String(req.headers['x-yahad-hook'] ?? ''));
      if (req.headers.origin || supplied.length !== key.length || !timingSafeEqual(supplied, key))
        throw deny();
      for (const connector of service.connectors.values()) connector.wake?.(req.body);
      return { ok: true };
    });
  }
  app.post('/api/parent/migrate-waha', async req => {
    parent(req.session);
    const body = z.union([
      z.object({ resetChildAccess: z.literal(true) }).strict(),
      z.object({ cancel: z.literal(true) }).strict(),
    ]).parse(req.body);
    const result = await service.migrateWaha(req.session.user.familyId, req.session.sid, 'cancel' in body);
    if (result.qr) return { pending: true, qr: await QRCode.toDataURL(result.qr, { margin: 2, width: 280 }) };
    return result;
  });
  app.post('/api/parent/connect', async (req) => {
    parent(req.session);
    await service.connect(req.session.user.familyId);
    return { ok: true };
  });
  app.post('/api/parent/sync-groups', async (req) => {
    parent(req.session);
    await service.syncGroups(req.session.user.familyId);
    return { ok: true };
  });
  app.put('/api/parent/grant', async (req) => {
    parent(req.session);
    const data = z
      .object({ childId: z.uuid(), groupId: z.string().max(180), allowed: z.boolean() })
      .parse(req.body);
    try {
      await service.grant(req.session.user.familyId, data.childId, data.groupId, data.allowed);
    } catch (e) {
      if (e instanceof AppError) throw e;
      throw new AppError(400, 'INVALID_GRANT');
    }
    return { ok: true };
  });
  app.put('/api/parent/identity', async (req) => {
    const s = req.session;
    parent(s);
    const data = z
      .object({
        childId: z.uuid(),
        label: z
          .string()
          .trim()
          .max(40)
          .refine((x) => !/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(x)),
      })
      .parse(req.body);
    if (
      !store.one(
        'SELECT 1 FROM users WHERE family_id=? AND id=? AND role=?',
        s.user.familyId,
        data.childId,
        'child',
      )
    )
      throw deny();
    store.setIdentityLabel(s.user.familyId, data.childId, data.label);
    service.notify(s.user.familyId, undefined, 'identity');
    return { ok: true };
  });
  app.put('/api/parent/child-access', async req => {
    parent(req.session);
    const data = z.object({ childId: z.uuid(), paused: z.boolean(), revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 1) }).strict().parse(req.body);
    const access = store.setChildAccess(req.session.user.familyId, data.childId, data.paused, data.revision);
    service.notify(req.session.user.familyId, undefined, 'session');
    return { ok: true, childId: data.childId, ...access };
  });
  app.put('/api/parent/child-profile', async (req) => {
    const s = req.session;
    parent(s);
    const data = z.object({ childId: z.uuid(), name: accountNameSchema }).strict().parse(req.body);
    const child = store.one('SELECT id FROM users WHERE family_id=? AND id=? AND role=?',
      s.user.familyId, data.childId, 'child');
    if (!child) throw deny();
    const key = accountNameKey(data.name);
    store.tx(() => {
      if (store.one('SELECT 1 FROM users WHERE name_key=? AND id!=?', key, child.id))
        throw new AppError(409, 'NAME_UNAVAILABLE');
      // Only the name changes. Durable IDs, credentials, sessions and grants stay intact.
      store.run('UPDATE users SET name=?,name_key=? WHERE family_id=? AND id=? AND role=?',
        data.name, key, s.user.familyId, child.id, 'child');
    });
    service.notify(s.user.familyId, undefined, 'identity');
    return { ok: true, child: { id: child.id, name: data.name } };
  });
  app.post('/api/parent/child-password', async (req) => {
    parent(req.session);
    const data = z
      .object({ childId: z.uuid(), password: z.string().min(4).max(256), confirmation: z.string().max(256) })
      .parse(req.body);
    if (data.password !== data.confirmation) throw new AppError(400, 'PASSWORD_MISMATCH');
    const f = req.session.user.familyId;
    if (
      !store.one(
        'SELECT 1 FROM users WHERE family_id=? AND id=? AND role=?',
        f,
        data.childId,
        'child',
      )
    )
      throw deny();
    const pw = await passwordHash(data.password);
    store.usage.revokeUser(f, data.childId);
    store.run('UPDATE users SET password=? WHERE family_id=? AND id=?', pw, f, data.childId);
    credentialThrottle.clear(`account:${f}:${data.childId}`);
    store.run('DELETE FROM sessions WHERE family_id=? AND user_id=?', f, data.childId);
    service.notify(f, undefined, 'session');
    return { ok: true };
  });
  let addingChild = false;
  app.post('/api/parent/children', async (req) => {
    parent(req.session);
    const data = z.object({ name: accountNameSchema,
      password: z.string().min(4).max(256), confirmation: z.string().max(256) }).strict().parse(req.body);
    if (data.password !== data.confirmation) throw new AppError(400, 'PASSWORD_MISMATCH');
    // Rejected before anything is written: a conflict, not an uncertain outcome.
    if (addingChild) throw new AppError(409, 'CHILD_CREATE_BUSY');
    addingChild = true;
    try {
      const pw = await passwordHash(data.password), f = req.session.user.familyId, id = randomUUID();
      store.tx(() => {
        if (store.one('SELECT 1 FROM users WHERE name_key=?', accountNameKey(data.name))) throw new AppError(409, 'NAME_UNAVAILABLE');
        if (store.one("SELECT count(*) AS n FROM users WHERE family_id=? AND role='child'", f).n >= 20)
          throw new AppError(409, 'CHILD_LIMIT');
        store.run('INSERT INTO users(id,family_id,name,name_key,role,password) VALUES(?,?,?,?,?,?)',
          id, f, data.name, accountNameKey(data.name), 'child', pw);
      });
      service.notify(f, undefined, 'identity');
      return { ok: true, id };
    } finally { addingChild = false; }
  });
  app.post('/api/parent/disconnect', async (req) => {
    parent(req.session);
    const { erase } = z.object({ erase: z.boolean() }).parse(req.body);
    return { ok: true, ...await service.disconnect(req.session.user.familyId, erase) };
  });
  app.delete('/api/parent/family', async (req) => {
    const s = req.session;
    parent(s);
    const { password } = z.object({ password: z.string().max(256) }).parse(req.body);
    const row = store.one(
      'SELECT password FROM users WHERE family_id=? AND id=?',
      s.user.familyId,
      s.user.id,
    );
    if (!credentialThrottle.reserve(`account:${s.user.familyId}:${s.user.id}`, req.ip))
      throw new AppError(429, 'LOGIN_WAIT');
    if (!(await limitedVerify(password, row.password))) throw new AppError(403, 'WRONG_PASSWORD');
    await service.disconnect(s.user.familyId, true);
    await store.diagnostics.forget(s.user.familyId);
    await ai.disconnect(s.user.familyId);
    store.run('DELETE FROM families WHERE id=?', s.user.familyId);
    service.notify(s.user.familyId, undefined, 'session');
    return { ok: true };
  });
  const routeContext: RouteContext = {
    app, config, store, service, parent, group,
    async confirmPassword(req, password) {
      const s = req.session;
      const row = store.one('SELECT password FROM users WHERE family_id=? AND id=?', s.user.familyId, s.user.id);
      if (!credentialThrottle.reserve(`account:${s.user.familyId}:${s.user.id}`, req.ip))
        throw new AppError(429, 'LOGIN_WAIT');
      if (!row || !(await limitedVerify(password, row.password))) throw new AppError(403, 'WRONG_PASSWORD');
    },
    forgetCredentials: (f, u) => credentialThrottle.clear(`account:${f}:${u}`),
  };
  registerFamilyRoutes(routeContext);
  const model = options.model ?? new ModelManager(resolve(config.dataDir, 'models'));
  const modelWorker = new ModelWorker(store, store.safety, store.safetyModelQueue, model, f => service.notify(f, undefined, 'alerts'));
  registerSafetyRoutes(routeContext, { status: () => model.status, sync: () => modelWorker.sync(), score: (f, m) => modelWorker.score(f, m), example: text => modelWorker.example(text), send: options.reports });
  registerSharingRoutes(routeContext);
  registerNewsRoutes(routeContext);
  registerAiRoutes(routeContext, ai);
  // Word alerts run beside delivery, never in front of it (src/safety).
  const safetyWorker = new SafetyWorker(store, store.safety, store.safetyQueue, [new WordListDetector()],
    f => service.notify(f, undefined, 'alerts'));
  safetyWorker.start();
  modelWorker.start();
  // SSE carries invalidations only, never chat text or IDs from other families/groups.
  const streams = new Set<(force?: boolean) => void>();
  let shuttingDown = false;
  app.get('/api/events', async (req, reply) => {
    if (shuttingDown) throw new AppError(503, 'SERVER_SHUTTING_DOWN');
    const s = req.session;
    const same = [...streams].length;
    if (same >= 64) throw new AppError(429, 'TOO_MANY_STREAMS');
    reply.hijack();
    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
      'X-Content-Type-Options': 'nosniff',
    });
    let closed = false;
    const end = (force = false) => {
      if (!closed) {
        closed = true;
        clearInterval(heartbeat);
        service.listeners.delete(listener);
        if (!reply.raw.destroyed) reply.raw.end();
      }
      // SSE contains disposable invalidations, not message deliveries. Do not
      // let even an already-ended response's buffered flush block shutdown.
      if (force) reply.raw.destroy();
    };
    const emit = (event: string, data: unknown) => {
      if (closed || shuttingDown) return;
      if (!store.session(s.sid)) {
        reply.raw.write(`event: expired\ndata: {}\n\n`);
        end();
        return;
      }
      if (reply.raw.writableLength > 65536) {
        end();
        return;
      }
      if (s.user.role === 'child' && !['ready', 'heartbeat', 'usage'].includes(event)) {
        try { store.usage.require(s); }
        catch { return; }
      }
      reply.raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    // Every refresh carries a reason. Only the reasons in REFRESH_REASONS say that
    // access is unchanged; anything else (revoked, reset, session, or a type this
    // code does not know) is sent as 'access', which a client must treat as "hide
    // and re-verify". Old clients ignore the field and keep their previous rules.
    const listener = (f: string, g: string | undefined, type: string) => {
      if (f !== s.user.familyId) return;
      if (type === 'usage') { emit('usage', {}); return; }
      // Alerts are for parents only and carry no content: the inbox is fetched.
      if (type === 'alerts') { if (s.user.role === 'parent') emit('alerts', {}); return; }
      if (type === 'typing' || type === 'paused') {
        if (g && store.allowed(s.user, g)) emit(type, { group: g });
        return;
      }
      const reason = Object.hasOwn(REFRESH_REASONS, type) ? REFRESH_REASONS[type] : undefined;
      if (!reason) { emit('refresh', { reason: 'access' }); return; }
      if (g && !store.allowed(s.user, g)) return;
      emit('refresh', g ? { group: g, reason } : { reason });
    };
    service.listeners.add(listener);
    streams.add(end);
    const heartbeat = setInterval(() => emit('heartbeat', {}), 10000);
    req.raw.on('close', end);
    // Logical end is not transport close: retain shutdown reachability until
    // buffered writes finish or the socket is destroyed.
    reply.raw.once('close', () => {
      streams.delete(end);
      req.raw.off('close', end);
      end();
    });
    emit('ready', {});
  });
  const cleanup = setInterval(() => {
    store.run('DELETE FROM sessions WHERE expires<?', Date.now());
    try { store.usage.cleanExpiredSessions(); } catch { /* Retry on the next sweep after a server clock/storage fault. */ }
    store.run('DELETE FROM credential_attempts WHERE until<=?', Date.now());
    for (const [k, v] of sends) if (!v.some((t) => t > Date.now() - 60000)) sends.delete(k);
  }, 60000);
  cleanup.unref();
  if (existsSync(resolve(staticRoot, 'index.html'))) {
    // Hashed build assets are immutable and sent precompressed (Brotli/gzip made at
    // build time) when the browser accepts it. HTML and the API stay no-store.
    await app.register(serveStatic, { root: resolve(staticRoot), prefix: '/', cacheControl: false, preCompressed: true });
    app.addHook('onSend', async (req, reply, payload) => {
      if (req.url.startsWith('/assets/') && (reply.statusCode === 200 || reply.statusCode === 304 || reply.statusCode === 206))
        reply.header('Cache-Control', 'public, max-age=31536000, immutable');
      return payload;
    });
    app.setNotFoundHandler((req, reply) =>
      req.url.startsWith('/api/') || req.url.startsWith('/assets/')
        ? reply.code(404).send({ error: 'NOT_FOUND', ref: req.id })
        : reply.type('text/html').send(readFileSync(resolve(staticRoot, 'index.html'))),
    );
  }
  app.addHook('preClose', async () => {
    shuttingDown = true;
    clearInterval(cleanup);
    // Settle a graceful stop immediately; abrupt interruption retains only the
    // bounded lease tail. A clock fault must not prevent transport shutdown.
    try { store.usage.restart(); } catch { /* Fail closed at the persisted lease expiry. */ }
    // onClose runs only AFTER HTTP connections drain. Closing long-lived SSE
    // there deadlocks shutdown and can leave a fresh data lock after SIGKILL.
    for (const end of streams) end(true);
  });
  app.addHook('onClose', async () => {
    await safetyWorker.stop();
    await modelWorker.stop();
    await ai.close();
    await service.close();
    await store.diagnostics.stop();
    if (!options.store) store.close();
  });
  if (options.boot !== false) await service.boot();
  return { app, store, service, safetyWorker, modelWorker, ai };
}
