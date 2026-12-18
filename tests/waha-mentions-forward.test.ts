/** Mentions (@name) and forwarding through WAHA: the connector's wire format, checked against
 * GOWS's own code (docs/WAHA.md), and the routes' access, privacy and send-outcome rules. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { fixture, message, allowed, hidden } from './helpers/waha.js';
import { WahaConnector } from '../src/connectors/waha.js';
import { WahaHttpError, type WahaApi } from '../src/connectors/waha-api.js';
import { WahaDirectory } from '../src/connectors/waha-directory.js';
import { incoming, envelope, resolveMentions, wireMentions } from '../src/connectors/waha-message.js';
import { ProviderRefusedError, SendNotSubmittedError } from '../src/send-outcome.js';
import { fitMentions } from '../src/mentions.js';
import type { ConnectorHooks, Incoming, StoredMessage } from '../src/connectors/types.js';

async function until(predicate: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 100; i++) {
    if (await predicate()) return;
    await delay(50);
  }
  assert.fail('condition did not become true');
}
const now = () => Math.floor(Date.now() / 1000);

// ---- Connector level, synthetic provider answers only ----

function fakeApi(answer: (path: string, method: string, body?: unknown) => unknown) {
  const calls: { path: string; method: string; body?: unknown }[] = [];
  return {
    calls,
    messages: (g: string) => 'default/chats/' + g + '/messages',
    async json(path: string, method = 'GET', body?: unknown) {
      calls.push({ path, method, body });
      const value = await answer(path, method, body);
      if (value instanceof Error) throw value;
      return value;
    },
  };
}
function connector(api: object, participants: { id: string; phoneNumber?: string }[], known = new Set([allowed])) {
  const log: Incoming[] = [];
  const hooks: ConnectorHooks = {
    allowed: (g) => known.has(g), incoming: async (m) => { log.push(m); }, state: () => {}, update: () => {}, typing: () => {},
    authGet: () => undefined, authSet: () => {}, authBatch: () => {}, getMessage: () => undefined, maxMedia: 1000,
  };
  const c = new WahaConnector(hooks, { url: 'http://127.0.0.1:9', apiKey: 'k' }, () => []);
  const inner = c as unknown as { api: object; state: string; self: string[]; directory: WahaDirectory };
  inner.api = Object.assign(api, { participants: async () => participants });
  inner.directory = new WahaDirectory(inner.api as WahaApi, (id) => hooks.allowed(id));
  inner.state = 'connected';
  inner.self = ['11@c.us', '900@lid'];
  return { c, admit: (row: unknown) => (c as unknown as { admit(row: unknown): Promise<void> }).admit(row), log };
}
const contactsAll = (rows: object[]) => (path: string) => path.startsWith('contacts/all') ? rows : { id: 'x', name: null };

test('members are named from the directory, LID or phone, never by number, and never the account itself', async () => {
  const api = fakeApi(contactsAll([
    { id: '972500000000@c.us', name: 'Aunt Dana' },
    { id: '972500000001@c.us', name: 'Uncle Avi' },
    { id: '972500000002@c.us', name: '+972 50 000 0002' },
  ]));
  const { c } = connector(api, [
    { id: '900@lid', phoneNumber: '11@c.us' }, // the account itself
    { id: '123@lid', phoneNumber: '972500000000@c.us' }, // a LID member whose number has a contact name
    { id: '972500000001@c.us' }, // a phone-number member
    { id: '972500000002@c.us' }, // a contact "name" that is only a number
    { id: '55@lid' }, // nothing known
  ]);
  const members = await c.members(allowed);
  assert.deepEqual(members, [{ id: '123@lid', name: 'Aunt Dana' }, { id: '972500000001@s.whatsapp.net', name: 'Uncle Avi' }]);
  // The address book is read once for a burst of requests.
  const reads = api.calls.filter((x) => x.path.startsWith('contacts/all')).length;
  await c.members(allowed);
  assert.equal(api.calls.filter((x) => x.path.startsWith('contacts/all')).length, reads);
  await assert.rejects(c.members('972500000001@s.whatsapp.net'), /Not a group/);
  await c.stop();
});

test('outgoing mentions use `@<user>` in the text and WAHA ids: <lid>@lid as is, numbers as @c.us', async () => {
  assert.deepEqual(wireMentions('Noa: hi @Aunt Dana and @Avi!', [
    { start: 23, length: 4, id: '972500000001@s.whatsapp.net' }, { start: 8, length: 10, id: '123@lid' },
  ]), { text: 'Noa: hi @123 and @972500000001!', ids: ['123@lid', '972500000001@c.us'] });
  assert.throws(() => wireMentions('@x', [{ start: 0, length: 2, id: 'abc@lid' }]), /Invalid mention/);
  const api = fakeApi((path, _method, body) => {
    const { id, chatId } = body as { id: string; chatId: string };
    return { id: 'true_' + chatId + '_' + id + '_11@c.us' };
  });
  const { c } = connector(api, []);
  const text = 'Noa: hi @Aunt Dana', mentions = [{ start: 8, length: 10, name: 'Aunt Dana', id: '123@lid' }];
  const sent = await c.send({ groupId: allowed, id: 'M1', kind: 'text', text, mentions });
  assert.deepEqual(api.calls[0].body, { session: 'default', chatId: allowed, id: 'M1', reply_to: undefined, linkPreview: false,
    mentions: ['123@lid'], text: 'Noa: hi @123' });
  // The account's own copy keeps the names: no number reaches storage or the client.
  assert.equal(sent.text, text);
  assert.deepEqual(sent.mentions, [{ start: 8, length: 10, name: 'Aunt Dana' }]);
  await c.send({ groupId: allowed, id: 'M2', kind: 'image', text, mentions, bytes: Buffer.from('x'), mime: 'image/jpeg' });
  const caption = api.calls[1];
  assert.equal(caption.path, 'sendImage');
  assert.equal((caption.body as { caption: string }).caption, 'Noa: hi @123');
  assert.deepEqual((caption.body as { mentions: string[] }).mentions, ['123@lid']);
  await c.send({ groupId: allowed, id: 'M3', kind: 'text', text: 'plain' });
  assert.equal('mentions' in (api.calls[2].body as object), false);
  await c.stop();
});

test('a mention of the account reads "@אני" under either identity, so its number never shows', async () => {
  assert.deepEqual(resolveMentions('a @11 b', ['11@s.whatsapp.net'], () => undefined, (id) => id === '11@s.whatsapp.net'),
    { text: 'a @אני b', mentions: [{ start: 2, length: 4, name: 'אני', self: true }] });
  const { c, admit, log } = connector(fakeApi(() => ({ id: 'x', name: null })), []);
  const text = 'hey @11 and @900';
  await admit(message('S1', text, allowed, now(), { extendedTextMessage: { text,
    contextInfo: { mentionedJID: ['11@s.whatsapp.net', '900@lid'] } } }));
  assert.equal(log[0].text, 'hey @אני and @אני');
  assert.ok(log[0].mentions?.every((m) => m.self === true));
  // Kept through storage, which drops anything that does not still read @name.
  assert.deepEqual(fitMentions(log[0].text, log[0].mentions), log[0].mentions);
  await c.stop();
});

test('a forwarded message is marked from whatsmeow\'s contextInfo.isForwarded', () => {
  const row = (content: Record<string, unknown>) => incoming(envelope.parse(message('F1', 'Passed on', allowed, now(), content)))!;
  assert.equal(row({ extendedTextMessage: { text: 'Passed on', contextInfo: { isForwarded: true, forwardingScore: 1 } } }).forwarded, true);
  assert.equal(row({ imageMessage: { mimetype: 'image/jpeg', contextInfo: { isForwarded: true } } }).forwarded, true);
  assert.equal(row({ conversation: 'Passed on' }).forwarded, undefined);
  assert.equal(row({ extendedTextMessage: { text: 'x', contextInfo: { isForwarded: false } } }).forwarded, undefined);
});

test('forward names the original by its full WAHA id; a 422 is a proven refusal, anything else is not', async () => {
  const original = message('one', 'First');
  let status = 0;
  const api = fakeApi((path, _method, body) => {
    if (path.includes('/messages/')) return original;
    if (status) return new WahaHttpError(status);
    const { id, chatId } = body as { id: string; chatId: string };
    return { id: 'true_' + chatId + '_' + id + '_11@c.us' };
  });
  const { c } = connector(Object.assign(api, { message: async () => original }), []);
  const source = { id: 'one', groupId: allowed, kind: 'text', text: 'First', fromMe: false } as StoredMessage;
  let gate = 0;
  const sent = await c.forward(allowed, source, hidden, 'FW1', () => { gate++; });
  assert.equal(gate, 1);
  assert.deepEqual(api.calls.at(-1), { path: 'forwardMessage', method: 'POST',
    body: { session: 'default', chatId: hidden, messageId: original.id, id: 'FW1' } });
  assert.equal(sent.forwarded, true);
  assert.equal(sent.groupId, hidden);
  status = 422;
  await assert.rejects(c.forward(allowed, source, hidden, 'FW2'), ProviderRefusedError);
  status = 500;
  const other = await c.forward(allowed, source, hidden, 'FW3').then(() => undefined, (e: unknown) => e);
  assert.ok(other instanceof Error && !(other instanceof ProviderRefusedError) && !(other instanceof SendNotSubmittedError));
  // The gate stops it before anything is submitted.
  const before = api.calls.length;
  await assert.rejects(c.forward(allowed, source, hidden, 'FW4', () => { throw new Error('access ended'); }), /access ended/);
  assert.equal(api.calls.filter((x) => x.path === 'forwardMessage').length,
    api.calls.slice(0, before).filter((x) => x.path === 'forwardMessage').length);
  await c.stop();
});

// ---- Routes, through the synthetic WAHA server ----

async function family() {
  const f = await fixture();
  const call = (who: typeof f.parent, method: 'GET' | 'POST' | 'PUT', path: string, payload?: object | Buffer, headers: Record<string, string> = {}) =>
    f.app.inject({ url: '/api/' + path, method, payload,
      headers: { cookie: 'sid=' + who.sid, origin: f.config.origin, 'x-csrf-token': who.csrf, ...headers } });
  const grant = (groupId: string, on = true) => call(f.parent, 'PUT', 'parent/grant', { childId: f.family.childId, groupId, allowed: on });
  type Row = { id: string; text: string; mediaId?: string; forwarded?: boolean; groupId: string; mentions?: { start: number; length: number; name: string; self?: boolean; token?: string }[] };
  const list = async (g = allowed) => (await call(f.child, 'GET', 'groups/' + g + '/messages')).json().messages as Row[];
  f.data.contacts.push({ id: '972500000000@c.us', name: 'Aunt Dana' });
  await call(f.parent, 'POST', 'parent/connect');
  await until(() => f.data.pulls > 0);
  await grant(allowed);
  await until(async () => (await list()).length === 4);
  f.store.setIdentityLabel(f.family.familyId, f.family.childId, 'Noa');
  return { f, call, grant, list };
}
// The synthetic members' numbers and identities (a bare "972" could appear in a random id or a time).
const number = /97250000000[0-9]|@lid|@c\.us|whatsapp\.net|@123\b|@55\b|@11\b|@900\b/;

test('members are tokens and names only; a mention round-trips to the wire and back as a name', async (t) => {
  const { f, call, list } = await family();
  t.after(() => f.close());
  const response = await call(f.child, 'GET', 'groups/' + allowed + '/members');
  assert.equal(response.statusCode, 200);
  const { members } = response.json() as { members: { token: string; name: string }[] };
  // The one other member, under the name the directory knows (never a number).
  assert.equal(members.length, 1);
  const name = members[0].name, at = '@' + name;
  assert.match(members[0].token, /^[A-Za-z0-9_-]{22}$/);
  assert.doesNotMatch(response.body, number);
  // The same member has another token in another chat: a token is no identity outside its chat.
  await call(f.parent, 'PUT', 'parent/grant', { childId: f.family.childId, groupId: hidden, allowed: true });
  const there = (await call(f.child, 'GET', 'groups/' + hidden + '/members')).json().members as { token: string }[];
  assert.notEqual(there[0].token, members[0].token);
  await call(f.parent, 'PUT', 'parent/grant', { childId: f.family.childId, groupId: hidden, allowed: false });
  assert.equal((await call(f.child, 'GET', 'groups/' + hidden + '/members')).statusCode, 404);

  const token = members[0].token, clientId = randomUUID();
  const sent = await call(f.child, 'POST', 'groups/' + allowed + '/messages',
    { clientId, text: `hi ${at}!`, mentions: [{ token, start: 3, length: at.length }] });
  assert.equal(sent.statusCode, 200);
  assert.doesNotMatch(sent.body, number);
  const wire = f.data.outbox.at(-1)!;
  assert.equal(wire.endpoint, 'sendText');
  assert.equal(wire.body.text, 'Noa: hi @123!');
  assert.deepEqual(wire.body.mentions, ['123@lid']);
  // The child's own bubble shows the mention by name, moved past the name prefix.
  const own = (await list()).find((m) => m.id === sent.json().message.id)!;
  assert.equal(own.text, `Noa: hi ${at}!`);
  assert.deepEqual(own.mentions, [{ start: 8, length: at.length, name, token }]);
  // The same request again is the same message: answered, not sent twice.
  const sends = f.data.sends;
  assert.equal((await call(f.child, 'POST', 'groups/' + allowed + '/messages',
    { clientId, text: `hi ${at}!`, mentions: [{ token, start: 3, length: at.length }] })).statusCode, 200);
  assert.equal(f.data.sends, sends);
});

test('a forged token or a range that does not read @name is refused before anything is stored or sent', async (t) => {
  const { f, call, list } = await family();
  t.after(() => f.close());
  const { members } = (await call(f.child, 'GET', 'groups/' + allowed + '/members')).json() as { members: { token: string; name: string }[] };
  const token = members[0].token, at = '@' + members[0].name, n = at.length;
  const before = (await list()).length, sends = f.data.sends;
  for (const [text, mentions] of [
    [`hi ${at}`, [{ token: 'A'.repeat(22), start: 3, length: n }]], // no such member
    [`hi ${at}`, [{ token, start: 2, length: n }]], // shifted range
    [`hi @${members[0].name}x`, [{ token, start: 3, length: n + 1 }]], // another name
    [`hi ${at}`, [{ token, start: 3, length: n }, { token, start: 4, length: n - 1 }]], // overlap
  ] as const) {
    const r = await call(f.child, 'POST', 'groups/' + allowed + '/messages', { clientId: randomUUID(), text, mentions });
    assert.equal(r.statusCode, 400, text);
    assert.equal(r.json().error, 'INVALID_MENTION');
  }
  assert.equal((await call(f.child, 'POST', 'groups/' + allowed + '/messages',
    { clientId: randomUUID(), text: 'x', mentions: [{ token: '../../etc', start: 0, length: 2 }] })).json().error, 'INVALID_INPUT');
  assert.equal((await list()).length, before);
  assert.equal(f.data.sends, sends);
  // A chat this child may not use answers as if it did not exist, mentions or not.
  assert.equal((await call(f.child, 'POST', 'groups/' + hidden + '/messages',
    { clientId: randomUUID(), text: `hi ${at}`, mentions: [{ token, start: 3, length: n }] })).statusCode, 404);
});

test('a caption carries mentions like a text', async (t) => {
  const { f, call } = await family();
  t.after(() => f.close());
  const { members } = (await call(f.child, 'GET', 'groups/' + allowed + '/members')).json() as { members: { token: string; name: string }[] };
  const at = '@' + members[0].name;
  const boundary = '----synthetic-mentions';
  const fields = { clientId: randomUUID(), text: at + ' look', mentions: JSON.stringify([{ token: members[0].token, start: 0, length: at.length }]) };
  const body = Buffer.concat([
    ...Object.entries(fields).map(([name, value]) => Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`)),
    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="garden.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`),
    readFileSync('fixtures/garden.jpg'), Buffer.from(`\r\n--${boundary}--\r\n`),
  ]);
  const r = await call(f.child, 'POST', 'groups/' + allowed + '/media', body, { 'content-type': `multipart/form-data; boundary=${boundary}` });
  assert.equal(r.statusCode, 200, r.body);
  assert.doesNotMatch(r.body, number);
  const wire = f.data.outbox.at(-1)!;
  assert.equal(wire.endpoint, 'sendImage');
  assert.equal(wire.body.caption, 'Noa: @123 look');
  assert.deepEqual(wire.body.mentions, ['123@lid']);
  assert.deepEqual(r.json().message.mentions, [{ start: 5, length: at.length, name: members[0].name, token: members[0].token }]);
});

test('a received mention of the account shows "@אני" and no number; such a message is not forwarded', async (t) => {
  const { f, call, grant, list } = await family();
  t.after(() => f.close());
  const text = 'hey @11 and @900';
  f.data.rows.push(message('me1', text, allowed, now(), { extendedTextMessage: { text,
    contextInfo: { mentionedJID: ['11@s.whatsapp.net', '900@lid'] } } }));
  await f.hook();
  await until(async () => (await list()).some((m) => m.id === 'me1'));
  const row = (await list()).find((m) => m.id === 'me1')!;
  assert.equal(row.text, 'hey @אני and @אני');
  assert.deepEqual(row.mentions?.map((m) => m.self), [true, true]);
  assert.doesNotMatch(JSON.stringify(row), number);
  await grant(hidden);
  const r = await call(f.child, 'POST', 'groups/' + allowed + '/messages/me1/forward', { to: hidden, clientId: randomUUID() });
  assert.equal(r.statusCode, 409);
  assert.equal(r.json().error, 'FORWARD_UNAVAILABLE');
});

test('forwarding needs both chats; restricted messages and polls are refused; the name goes first', async (t) => {
  const { f, call, grant, list } = await family();
  t.after(() => f.close());
  const forward = (from: string, id: string, to: string, clientId = randomUUID()) =>
    call(f.child, 'POST', `groups/${from}/messages/${id}/forward`, { to, clientId });
  const forwards = () => f.data.outbox.filter((x) => x.endpoint === 'forwardMessage').length;
  // The target is not this child's chat, and neither is a hidden source.
  assert.equal((await forward(allowed, 'one', hidden)).statusCode, 404);
  assert.equal((await forward(hidden, 'private', allowed)).statusCode, 404);
  await grant(hidden);
  for (const id of ['restricted', 'poll']) {
    const r = await forward(allowed, id, hidden);
    assert.equal(r.statusCode, 409, id);
    assert.equal(r.json().error, 'ORIGINAL_UNAVAILABLE', id);
  }
  assert.equal(forwards(), 0);

  const clientId = randomUUID(), start = f.data.outbox.length;
  const r = await forward(allowed, 'one', hidden, clientId);
  assert.equal(r.statusCode, 200, r.body);
  const [marker, copy] = f.data.outbox.slice(start);
  assert.equal(marker.endpoint, 'sendText');
  assert.equal(marker.body.chatId, hidden);
  assert.equal(marker.body.text, 'Noa · הודעה מועברת');
  assert.equal(copy.endpoint, 'forwardMessage');
  assert.deepEqual(copy.body, { session: 'default', chatId: hidden, messageId: 'false_' + allowed + '_one_123@lid',
    id: 'FC' + clientId.replaceAll('-', '').toUpperCase() });
  assert.deepEqual([r.json().message.forwarded, r.json().message.text, r.json().message.groupId], [true, 'First', hidden]);
  assert.ok((await list(hidden)).some((m) => m.forwarded && m.text === 'First'));
  // The same request again is answered from its record; the client ID cannot name another forward.
  assert.equal((await forward(allowed, 'one', hidden, clientId)).statusCode, 200);
  assert.equal(f.data.outbox.length, start + 2);
  const conflict = await forward(allowed, 'photo', hidden, clientId);
  assert.equal(conflict.json().error, 'SEND_ID_CONFLICT');
  assert.equal(f.data.outbox.length, start + 2);
  // A photo goes with its stored file, so the target chat shows it too.
  const photo = await forward(allowed, 'photo', hidden);
  assert.equal(photo.statusCode, 200);
  assert.ok(photo.json().message.mediaId);
});

test('a provider refusal is not-submitted and retryable; a pause between pick and submit stops it', async (t) => {
  const { f, call, grant } = await family();
  t.after(() => f.close());
  await grant(hidden);
  const forward = (clientId: string) => call(f.child, 'POST', `groups/${allowed}/messages/one/forward`, { to: hidden, clientId });
  f.data.forwardStatus = 422;
  const clientId = randomUUID();
  const refused = await forward(clientId);
  assert.equal(refused.statusCode, 409);
  assert.deepEqual([refused.json().error, refused.json().sendOutcome], ['SEND_NOT_SUBMITTED', 'not_submitted']);
  f.data.forwardStatus = 0;
  const markers = f.data.outbox.filter((x) => x.endpoint === 'sendText').length;
  assert.equal((await forward(clientId)).statusCode, 200);
  // The acknowledged name marker is not sent again on the retry.
  assert.equal(f.data.outbox.filter((x) => x.endpoint === 'sendText').length, markers);

  let release!: () => void;
  f.data.hold = new Promise((r) => { release = r; });
  const paused = randomUUID(), before = f.data.outbox.length;
  const pending = forward(paused);
  await until(() => f.data.outbox.length > before); // the marker went; the forward now looks up its original
  await delay(100);
  const { children } = (await call(f.parent, 'GET', 'parent/overview')).json() as { children: { id: string; accessRevision: number }[] };
  const revision = children.find((c) => c.id === f.family.childId)!.accessRevision;
  assert.equal((await call(f.parent, 'PUT', 'parent/child-access', { childId: f.family.childId, paused: true, revision })).statusCode, 200);
  f.data.hold = null;
  release();
  assert.ok((await pending).statusCode >= 400);
  assert.ok(!f.data.outbox.some((x) => x.endpoint === 'forwardMessage' && String(x.body.id).endsWith(paused.replaceAll('-', '').toUpperCase().slice(-8))));
});

test('forwarded text is checked by word alerts like any send, and received forwards are marked', async (t) => {
  const { f, call, grant, list } = await family();
  t.after(() => f.close());
  await grant(hidden);
  assert.equal((await call(f.parent, 'PUT', `parent/safety/${f.family.childId}`, { enabled: true, words: ['Zorblax'] })).statusCode, 200);
  f.data.rows.push(message('fw1', 'Zorblax passed on', allowed, now(), { extendedTextMessage: { text: 'Zorblax passed on',
    contextInfo: { isForwarded: true, forwardingScore: 2 } } }));
  await f.hook();
  await until(async () => (await list()).some((m) => m.id === 'fw1'));
  assert.equal((await list()).find((m) => m.id === 'fw1')!.forwarded, true);
  const r = await call(f.child, 'POST', `groups/${allowed}/messages/fw1/forward`, { to: hidden, clientId: randomUUID() });
  assert.equal(r.statusCode, 200);
  const id = r.json().message.id as string;
  await until(() => !!f.store.one(
    'SELECT 1 FROM safety_findings WHERE family_id=? AND group_id=? AND message_id=? UNION SELECT 1 FROM safety_queue WHERE family_id=? AND group_id=? AND message_id=?',
    f.family.familyId, hidden, id, f.family.familyId, hidden, id));
});
