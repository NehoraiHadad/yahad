import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { fixture, message, allowed, hidden } from './helpers/waha.js';
import { WahaConnector } from '../src/connectors/waha.js';
import { chatPresence } from '../src/connectors/waha-message.js';
import type { ConnectorHooks, StoredMessage } from '../src/connectors/types.js';

async function until(predicate: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 100; i++) {
    if (await predicate()) return;
    await delay(50);
  }
  assert.fail('condition did not become true');
}
const now = Math.floor(Date.now() / 1000);
const phone = '972500000001@s.whatsapp.net', lid = '555@lid';
/** A private chat's row as GOWS lists it: `from` and the ID in c.us form, no participant. */
function direct(id: string, chat: string, time = now) {
  const from = chat.replace(/@s\.whatsapp\.net$/, '@c.us');
  return { id: 'false_' + from + '_' + id, from, fromMe: false, timestamp: time, body: 'x',
    _data: { Info: { ID: id, Chat: chat, PushName: 'Synthetic', Sender: chat, IsFromMe: false }, Message: { conversation: 'x' } } };
}
function stored(id: string, groupId: string, extra: Partial<StoredMessage> = {}): StoredMessage {
  return { id, groupId, sender: 'Synthetic', fromMe: false, time: now * 1000, kind: 'text', text: 'x', status: 'sent', reactions: {}, ...extra };
}

/** A connector of its own against the synthetic WAHA, with the chats `known` to the family. */
async function connector(f: Awaited<ReturnType<typeof fixture>>, known: string[], granted = known) {
  f.data.session = { status: 'WORKING', config: { metadata: { yahad: 'binding' } }, me: { id: '11@c.us', lid: '900@lid' } };
  const auth = new Map([['waha:binding', 'binding'], ['waha:account', '11@c.us']]);
  const typing: [string, boolean][] = [];
  let state = '';
  const hooks: ConnectorHooks = {
    allowed: (g) => known.includes(g), granted: () => granted, incoming: async () => {}, state: (s) => { state = s; },
    update: () => {}, typing: (g, active) => typing.push([g, active]), authGet: (k) => auth.get(k),
    authSet: (k, v) => { if (v === null) auth.delete(k); else auth.set(k, v); }, authBatch: () => {},
    getMessage: () => undefined, maxMedia: 1 << 20,
  };
  // No webhook: the local socket path, so the session config is left as it is.
  const c = new WahaConnector(hooks, { url: f.config.waha!.url, apiKey: f.config.waha!.apiKey }, () => known.filter((g) => g.endsWith('@g.us')));
  await c.start();
  await until(() => state === 'connected');
  return { c, typing, directory: (c as unknown as { directory: { link(a: string, b: string): void } }).directory };
}
const calls = (f: Awaited<ReturnType<typeof fixture>>, method: string) => f.data.actions.filter((a) => a.method === method);

test('read receipts from the parent and child routes send full group IDs and never a bare sendSeen', async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const request = (who: typeof f.parent, path: string, method: 'GET' | 'POST' | 'PUT' = 'GET', payload?: object) =>
    f.app.inject({ url: '/api/' + path, method, payload,
      headers: { cookie: 'sid=' + who.sid, origin: f.config.origin, 'x-csrf-token': who.csrf } });
  assert.equal((await request(f.parent, 'parent/connect', 'POST')).statusCode, 200);
  await until(() => f.data.pulls > 0);
  assert.equal((await request(f.parent, 'parent/grant', 'PUT', { childId: f.family.childId, groupId: allowed, allowed: true })).statusCode, 200);
  await until(async () => (await request(f.child, 'groups/' + allowed + '/messages')).json().messages.length === 4);
  // Granting asks WhatsApp for typing in that chat, and only in that chat.
  await until(() => calls(f, 'SUBSCRIBE').length > 0);
  assert.deepEqual(calls(f, 'SUBSCRIBE').map((a) => a.target), [allowed]);
  assert.equal((await request(f.child, 'me')).json().capabilities.read, true);

  f.data.chatRows[allowed] = [message('one', 'First'), message('restricted', 'Never display', allowed, now, { viewOnceMessage: {} }),
    // The same ID without a sender, as a malformed row, is never used.
    { ...message('poll', ''), id: 'false_' + allowed + '_poll' }];
  const read = (ids: string[]) => request(f.child, 'groups/' + allowed + '/read', 'POST', { ids });
  assert.equal((await read(['one', 'restricted', 'poll'])).statusCode, 200);
  const seen = calls(f, 'sendSeen');
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0].body, { session: 'default', chatId: allowed, messageIds: ['false_' + allowed + '_one_123@lid'], type: 'read' });
  // One page, limited to the visible messages' own time span.
  const page = calls(f, 'PAGE')[0].body as Record<string, string>;
  assert.equal(page['filter.timestamp.gte'], String(now));
  assert.equal(page['filter.timestamp.lte'], String(now));

  // Nothing readable (a restricted message only, or one not found): no call at all.
  assert.equal((await read(['restricted'])).statusCode, 200);
  f.data.chatRows[allowed] = [];
  assert.equal((await read(['one'])).statusCode, 200);
  assert.equal(calls(f, 'sendSeen').length, 1);

  // Our own message is never "read" by us.
  const sent = await request(f.child, 'groups/' + allowed + '/messages', 'POST', { text: 'Hi', clientId: crypto.randomUUID() });
  assert.equal(sent.statusCode, 200);
  f.data.chatRows[allowed] = [message('one', 'First')];
  const mine = (await request(f.child, 'groups/' + allowed + '/messages')).json().messages.find((m: { fromMe: boolean }) => m.fromMe);
  assert.ok(mine);
  assert.equal((await read([mine.id])).statusCode, 200);
  assert.equal(calls(f, 'sendSeen').length, 1);

  // Switched off for this child: refused before WAHA hears anything.
  await request(f.parent, 'parent/sharing/' + f.family.childId, 'PUT', { read: false, typing: true, polls: true });
  const off = await read(['one']);
  assert.equal(off.statusCode, 403);
  assert.equal(off.json().error, 'SHARING_OFF');
  assert.equal(calls(f, 'sendSeen').length, 1);
  // An ungranted chat stays unknown to the child.
  assert.equal((await request(f.child, 'groups/' + hidden + '/read', 'POST', { ids: ['private'] })).statusCode, 404);
});

test('a private chat is read under whichever identity holds the message', async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { c, directory } = await connector(f, [allowed, phone]);
  directory.link(phone, lid);
  f.data.chatRows['972500000001@c.us'] = [direct('BYPHONE', phone)];
  f.data.chatRows[lid] = [direct('BYLID', lid)];
  await c.read(phone, [stored('BYPHONE', phone), stored('BYLID', phone), stored('MINE', phone, { fromMe: true }),
    stored('GONE', phone, { deleted: true })]);
  assert.deepEqual(calls(f, 'sendSeen').map((a) => a.body), [
    { session: 'default', chatId: '972500000001@c.us', messageIds: ['false_972500000001@c.us_BYPHONE'], type: 'read' },
    { session: 'default', chatId: lid, messageIds: ['false_' + lid + '_BYLID'], type: 'read' },
  ]);
  // Only the identity still missing a message is paged.
  assert.deepEqual(calls(f, 'PAGE').map((a) => a.target), ['972500000001@c.us', lid]);
  // Found under the first identity: the other is not asked.
  f.data.actions.length = 0;
  await c.read(phone, [stored('BYPHONE', phone)]);
  assert.deepEqual(calls(f, 'PAGE').map((a) => a.target), ['972500000001@c.us']);
  // Nothing of others' to read: no request at all, so never a sendSeen without messageIds.
  f.data.actions.length = 0;
  await c.read(phone, [stored('MINE', phone, { fromMe: true }), stored('LOCKED', phone, { restricted: true })]);
  await c.read(phone, []);
  assert.deepEqual(f.data.actions, []);
  await c.stop();
});

test('typing starts and stops in the chat without going online', async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { c } = await connector(f, [allowed, phone]);
  await c.presence(allowed, true);
  await c.presence(phone, false);
  assert.deepEqual(f.data.actions.filter((a) => a.method.endsWith('Typing')).map((a) => [a.method, a.body]), [
    ['startTyping', { session: 'default', chatId: allowed }],
    ['stopTyping', { session: 'default', chatId: '972500000001@c.us' }],
  ]);
  await c.stop();
  await assert.rejects(c.presence(allowed, true));
});

test('presence.update: others typing in a known chat, never our own account or an unknown chat', async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const { c, typing, directory } = await connector(f, [allowed, phone], [allowed]);
  // Subscribed once per connection, only to granted chats.
  assert.deepEqual(calls(f, 'SUBSCRIBE').map((a) => a.target), [allowed]);
  const event = (id: string, participant: string, lastKnownPresence: string) =>
    ({ event: 'presence.update', session: 'default', payload: { id, presences: [{ participant, lastKnownPresence, lastSeen: null }] } });
  const pulls = f.data.pulls;
  c.wake(event(allowed, '123@lid', 'typing'));
  c.wake(event(allowed, '77@c.us', 'recording'));
  c.wake(event(allowed, '123@lid', 'paused'));
  assert.deepEqual(typing.splice(0), [[allowed, true], [allowed, true], [allowed, true]]);
  c.wake(event(allowed, '77@c.us', 'paused'));
  assert.deepEqual(typing.splice(0), [[allowed, false]]);
  // Our own account under either identity, an unknown chat, and "online" say nothing.
  c.wake(event(allowed, '900@lid', 'typing'));
  c.wake(event(allowed, '11@c.us', 'typing'));
  c.wake(event(hidden, '123@lid', 'typing'));
  c.wake(event(allowed, '123@lid', 'online'));
  c.wake({ event: 'presence.update', payload: { id: 'status@broadcast', presences: [] } });
  assert.deepEqual(typing, []);
  // A private chat announced under the person's LID is the family's phone-number chat.
  directory.link(phone, lid);
  c.wake(event(lid, lid, 'typing'));
  assert.deepEqual(typing.splice(0), [[phone, true]]);
  // A typist who never paused stops counting after WhatsApp's own expiry.
  const realNow = Date.now;
  t.after(() => { Date.now = realNow; });
  c.wake(event(allowed, '123@lid', 'typing'));
  Date.now = () => realNow() + 11_000;
  c.wake(event(allowed, '77@c.us', 'paused'));
  assert.deepEqual(typing.splice(0), [[allowed, true], [allowed, false]]);
  Date.now = realNow;
  // Presence needs no pull of messages.
  await delay(300);
  assert.equal(f.data.pulls, pulls);
  await c.stop();
});

test('chatPresence parses GOWS presence.update payloads', () => {
  assert.deepEqual(chatPresence({ event: 'presence.update', payload: { id: '972500000001@c.us',
    presences: [{ participant: '972500000001@c.us', lastKnownPresence: 'typing', lastSeen: null }] } }),
  { chat: phone, updates: [{ participant: phone, active: true }] });
  assert.deepEqual(chatPresence({ event: 'presence.update', payload: { id: allowed,
    presences: [{ participant: '123:4@lid', lastKnownPresence: 'paused' }, { participant: '5@lid', lastKnownPresence: 'online' },
      { participant: '6@lid', lastKnownPresence: 'offline' }] } }),
  { chat: allowed, updates: [{ participant: '123@lid', active: false }, { participant: '6@lid', active: false }] });
  for (const value of [{ event: 'message.any', payload: { id: allowed } }, { event: 'presence.update', payload: { id: 'status@broadcast' } },
    { event: 'presence.update' }, null])
    assert.equal(chatPresence(value), undefined);
});

test('a session from an older release gets presence.update once, keeping its link', async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const headers = { cookie: 'sid=' + f.parent.sid, origin: f.config.origin, 'x-csrf-token': f.parent.csrf };
  assert.equal((await f.app.inject({ method: 'POST', url: '/api/parent/connect', headers })).statusCode, 200);
  await until(() => f.data.pulls > 0);
  const config = (f.data.session as { config: { metadata: { yahad: string }; webhooks: { events: string[] }[] } }).config;
  assert.ok(config.webhooks[0].events.includes('presence.update'));
  assert.equal(f.data.updates.length, 0);
  config.webhooks[0].events = config.webhooks[0].events.filter((e) => e !== 'presence.update');
  const binding = config.metadata.yahad;
  await f.restart();
  await until(() => f.data.updates.length === 1);
  const updated = (f.data.updates[0] as { config: typeof config }).config;
  assert.equal(updated.metadata.yahad, binding);
  assert.ok(updated.webhooks[0].events.includes('presence.update'));
  await until(async () => (await f.app.inject({ url: '/api/parent/overview', headers })).json().state === 'connected');
  await f.restart();
  await until(async () => (await f.app.inject({ url: '/api/parent/overview', headers })).json().state === 'connected');
  assert.equal(f.data.updates.length, 1);
});
