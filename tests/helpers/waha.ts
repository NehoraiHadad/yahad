import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify from 'fastify';
import type { Config } from '../../src/config.js';
import { createApp } from '../../src/server.js';
import { Store } from '../../src/store.js';

export const allowed = '120363001@g.us',
  hidden = '120363002@g.us';
const now = Math.floor(Date.now() / 1000);
export function message(
  id: string,
  text: string,
  chat = allowed,
  time = now,
  content: Record<string, unknown> = { conversation: text },
) {
  return {
    id: 'false_' + chat + '_' + id + '_123@lid',
    from: chat,
    fromMe: false,
    timestamp: time,
    body: text,
    _data: { Info: { ID: id, Chat: chat, PushName: 'Synthetic', Sender: '123@lid', IsFromMe: false }, Message: content },
  };
}
export async function fixture(upgrade = false) {
  const dir = mkdtempSync(join(tmpdir(), 'yahad-waha-'));
  const provider = Fastify();
  const key = () => randomBytes(24).toString('hex');
  const apiKey = key(),
    hookKey = key();
  const photo = message('photo', 'Garden', allowed, now, { imageMessage: { mimetype: 'image/jpeg' } });
  const data = {
    offline: false,
    emptyCatalog: false,
    initialStatus: 'WORKING',
    starts: 0,
    restarts: 0,
    refreshes: 0,
    qr: 0,
    created: 0,
    pulls: 0,
    sends: 0,
    photos: 0,
    picture: null as string | null,
    actions: [] as { method: string; target: string; body?: unknown }[],
    /** Bodies of sendPoll, sendPollVote and session updates, in order. */
    polls: [] as Record<string, any>[],
    votes: [] as Record<string, any>[],
    updates: [] as Record<string, any>[],
    texts: [] as Record<string, any>[],
    voteFails: false,
    /** Every send and forward the provider accepted, in order, with its request body. */
    outbox: [] as { endpoint: string; body: Record<string, unknown> }[],
    /** The status /api/forwardMessage answers with when it refuses (GOWS uses 422). */
    forwardStatus: 0,
    /** While set, the provider's single-message lookup waits for it. */
    hold: null as Promise<void> | null,
    /** While set, a chat's own message page (read receipts) waits for it after being logged. */
    pageHold: null as Promise<void> | null,
    /** How many coming session updates (PUT) fail with 500. */
    updateFails: 0,
    /** Every group's members, as GOWS lists them. */
    participants: [
      { id: '900@lid', pn: '11@c.us', role: 'admin' },
      { id: '123@lid', pn: '972500000000@c.us', role: 'participant' },
      { id: '55@lid', pn: '', role: 'participant' },
    ],
    session: undefined as unknown,
    /** Synthetic private chats, contacts and LID pairs for the provider's lists. */
    chats: [] as { id: string; name?: string | null; conversationTimestamp?: number }[],
    contacts: [] as { id: string; name?: string | null; pushname?: string | null }[],
    lids: {} as Record<string, string>,
    listed: [] as string[],
    /** A chat's own message pages (read receipts look up full IDs here). */
    chatRows: {} as Record<string, ReturnType<typeof message>[]>,
    rows: [
      message('one', 'First'),
      message('one', 'First'),
      message('private', 'Private text', hidden),
      photo,
      message('restricted', 'Never display', allowed, now, { viewOnceMessage: {} }),
      message('poll', '', allowed, now, {
        pollCreationMessageV3: {
          name: 'Which day?',
          options: [{ optionName: 'Sun' }, { optionName: 'Mon' }],
        },
      }),
    ],
  };
  provider.addHook('onRequest', async (req, reply) => {
    if (req.headers['x-api-key'] !== apiKey) return reply.code(401).send();
    if (data.offline) return reply.code(503).send();
  });
  provider.get('/api/server/version', async () => ({ engine: 'GOWS', version: '2026.11.1' }));
  provider.get('/api/sessions/default', async (_, reply) => data.session ?? reply.code(404).send());
  provider.delete('/api/sessions/default', async () => { data.session = undefined; return {}; });
  provider.post('/api/sessions', async (req) => {
    data.created++;
    data.session = {
      config: (req.body as { config: unknown }).config,
      status: data.initialStatus,
      me: { id: '11@c.us', lid: '900@lid' },
    };
    return data.session;
  });
  provider.get('/api/default/auth/qr', async () => {
    data.qr++;
    return { value: 'synthetic' };
  });
  provider.post('/api/sessions/default/restart', async () => {
    data.restarts++;
    Object.assign(data.session as object, { status: 'SCAN_QR_CODE' });
    return data.session;
  });
  provider.post('/api/sessions/default/start', async () => {
    data.starts++;
    Object.assign(data.session as object, { status: 'WORKING' });
    return data.session;
  });
  provider.post('/api/default/groups/refresh', async () => {
    data.refreshes++;
    return { success: true };
  });
  provider.get('/api/default/groups', async () =>
    data.emptyCatalog
      ? []
      : [
          { JID: allowed, Name: 'Shared room' },
          { JID: hidden, Name: 'Private room' },
        ],
  );
  provider.get<{ Params: { chat: string }; Querystring: Record<string, string> }>(
    '/api/default/chats/:chat/messages',
    async (req) => {
      if (req.params.chat !== 'all') {
        const own = data.chatRows[req.params.chat];
        if (!own) return [message('old', 'Older message', allowed, now - 500)];
        data.actions.push({ method: 'PAGE', target: req.params.chat, body: req.query });
        if (data.pageHold) await data.pageHold;
        const gte = Number(req.query['filter.timestamp.gte'] ?? 0), lte = Number(req.query['filter.timestamp.lte'] ?? Infinity);
        const offset = Number(req.query.offset ?? 0);
        return own.filter((row) => row.timestamp >= gte && row.timestamp <= lte)
          .sort((a, b) => a.timestamp - b.timestamp).slice(offset, offset + Number(req.query.limit));
      }
      data.pulls++;
      const offset = Number(req.query.offset);
      return data.rows.slice(offset, offset + Number(req.query.limit));
    },
  );
  provider.get<{ Querystring: Record<string, string> }>('/api/default/chats', async (req) => {
    data.listed.push('chats');
    const offset = Number(req.query.offset), limit = Number(req.query.limit);
    return [{ id: allowed, name: 'Shared room' }, ...data.chats].slice(offset, offset + limit);
  });
  provider.get<{ Params: { lid: string } }>('/api/default/lids/:lid', async (req) =>
    ({ lid: req.params.lid, pn: data.lids[req.params.lid] ?? null }));
  provider.get<{ Querystring: Record<string, string> }>('/api/contacts/all', async (req) => {
    data.listed.push('contacts');
    const offset = Number(req.query.offset), limit = Number(req.query.limit);
    return data.contacts.slice(offset, offset + limit);
  });
  provider.get('/api/default/groups/:id/participants/v2', async () => data.participants);
  provider.get<{ Params: { chat: string } }>('/api/default/chats/:chat/picture', async (req) => {
    data.actions.push({ method: 'PICTURE', target: req.params.chat });
    return { url: data.picture };
  });
  provider.get<{ Params: { id: string } }>('/api/default/chats/:chat/messages/:id', async (req, reply) => {
    if (data.hold) await data.hold;
    const row = data.rows.find((x) => x._data.Info.ID === req.params.id.split('_')[2]);
    if (!row) return reply.code(404).send();
    return row === photo ? { ...row, media: { url: 'http://localhost:3000/api/files/default/photo.jpg' } } : row;
  });
  for (const method of ['DELETE', 'PUT'] as const)
    provider.route<{ Params: { id: string } }>({
      method, url: '/api/default/chats/:chat/messages/:id', handler: async (req) => {
        data.actions.push({ method, target: req.params.id, body: req.body ?? undefined });
        return {};
      },
    });
  for (const route of ['sendSeen', 'startTyping', 'stopTyping'])
    provider.post('/api/' + route, async (req, reply) => {
      data.actions.push({ method: route, target: (req.body as { chatId: string }).chatId, body: req.body });
      return route === 'sendSeen' ? reply.code(200).send() : { result: true };
    });
  provider.post<{ Params: { chat: string } }>('/api/default/presence/:chat/subscribe', async (req) => {
    data.actions.push({ method: 'SUBSCRIBE', target: req.params.chat });
    return {};
  });
  provider.put('/api/reaction', async (req) => {
    data.actions.push({ method: 'REACT', target: (req.body as { messageId: string }).messageId, body: req.body });
    return {};
  });
  provider.get('/api/files/default/photo.jpg', async (_, reply) =>
    reply.type('image/jpeg').send(readFileSync('fixtures/garden.jpg')),
  );
  provider.post('/api/sendImage', async (req) => {
    const { id, chatId, file } = req.body as {
      id: string;
      chatId: string;
      file: { data: string; mimetype: string };
    };
    if (
      file.mimetype !== 'image/jpeg' ||
      !Buffer.from(file.data, 'base64').equals(readFileSync('fixtures/garden.jpg'))
    )
      throw new Error('Unexpected media');
    data.photos++;
    data.outbox.push({ endpoint: 'sendImage', body: { ...(req.body as object), file: undefined } });
    return { id: 'true_' + chatId + '_' + id + '_11@c.us' };
  });
  provider.put('/api/sessions/default', async (req, reply) => {
    if (data.updateFails > 0) { data.updateFails--; return reply.code(500).send(); }
    data.updates.push(req.body as Record<string, any>);
    Object.assign(data.session as object, { config: (req.body as { config: unknown }).config });
    return data.session;
  });
  provider.post('/api/sendPoll', async (req) => {
    const { id, chatId } = req.body as { id: string; chatId: string };
    data.polls.push(req.body as Record<string, any>);
    return { id: 'true_' + chatId + '_' + id + '_11@c.us' };
  });
  provider.post('/api/sendPollVote', async (req, reply) => {
    if (data.voteFails) return reply.code(500).send();
    const { chatId } = req.body as { chatId: string };
    data.votes.push(req.body as Record<string, any>);
    return { id: 'true_' + chatId + '_VOTE' + data.votes.length + '_11@c.us' };
  });
  provider.post('/api/sendText', async (req) => {
    const { id, chatId } = req.body as { id: string; chatId: string };
    data.texts.push(req.body as Record<string, any>);
    data.sends++;
    data.outbox.push({ endpoint: 'sendText', body: req.body as Record<string, unknown> });
    return { id: 'true_' + chatId + '_' + id + '_11@c.us' };
  });
  provider.post('/api/forwardMessage', async (req, reply) => {
    const { id, chatId } = req.body as { id: string; chatId: string };
    if (data.forwardStatus) return reply.code(data.forwardStatus).send({ message: 'refused' });
    data.outbox.push({ endpoint: 'forwardMessage', body: req.body as Record<string, unknown> });
    return { id: 'true_' + chatId + '_' + id + '_11@c.us', _data: {} };
  });
  const url = await provider.listen({ host: '127.0.0.1', port: 0 });
  const config: Config = {
    dataDir: dir,
    masterKey: randomBytes(32),
    connector: 'waha',
    realAllowed: true,
    waha: { url, apiKey, hookKey, callback: 'http://127.0.0.1/hooks/waha' },
    host: '127.0.0.1',
    port: 0,
    origin: 'http://127.0.0.1',
    secureCookie: false,
    maxMedia: 16777216,
    maxStorage: 67108864,
    childIdleMs: 900000,
    sessionMs: 3600000,
    diagnosticsEnabled: false,
  };
  if (upgrade) config.wahaUpgrade = true;
  const store = new Store(upgrade ? { ...config, connector: 'baileys' } : config);
  const family = await store.createFamily(
    'Test',
    { name: 'Parent', password: key() },
    { name: 'Child', password: key() },
  );
  const login = (id: string) =>
    store.createSession(store.user(store.one('SELECT * FROM users WHERE id=?', id)));
  const parent = login(family.parentId),
    child = login(family.childId);
  store.close();
  let instance = await createApp(config);
  return {
    family,
    parent,
    child,
    data,
    config,
    get store() { return instance.store; },
    get app() {
      return instance.app;
    },
    hook: (payload: object = { event: 'message.any' }) =>
      instance.app.inject({
        method: 'POST',
        url: '/hooks/waha',
        headers: { 'x-yahad-hook': hookKey },
        payload,
      }),
    async restart() {
      await instance.app.close();
      if (upgrade) config.connector = 'waha';
      instance = await createApp(config);
    },
    async close() {
      await instance.app.close();
      await provider.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
