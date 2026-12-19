import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { fixture, message, allowed, hidden } from './helpers/waha.js';
import { envelope, incoming } from '../src/connectors/waha-message.js';

async function until(predicate: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 100; i++) {
    if (await predicate()) return;
    await delay(50);
  }
  assert.fail('condition did not become true');
}
test('WAHA through parent and child routes, replay, outage, cold boot and revocation', async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  function request(
    who: typeof f.parent,
    path: string,
    method: 'GET' | 'POST' | 'PUT' = 'GET',
    payload?: object,
  ) {
    return f.app.inject({
      url: '/api/' + path,
      method,
      payload,
      headers: { cookie: 'sid=' + who.sid, origin: f.config.origin, 'x-csrf-token': who.csrf },
    });
  }
  const grant = (on: boolean) =>
    request(f.parent, 'parent/grant', 'PUT', { childId: f.family.childId, groupId: allowed, allowed: on });
  const messages = async () =>
    (await request(f.child, 'groups/' + allowed + '/messages')).json().messages as {
      id: string;
      mediaId?: string;
      kind: string;
    }[];
  assert.equal((await request(f.child, 'parent/connect', 'POST')).statusCode, 403);
  assert.equal((await request(f.parent, 'parent/connect', 'POST')).statusCode, 200);
  await until(() => f.data.pulls > 0);
  assert.deepEqual((await request(f.child, 'groups')).json(), []);
  assert.equal((await grant(true)).statusCode, 200);
  assert.equal((await request(f.child, 'parent/qr')).statusCode, 403);
  await until(async () => (await messages()).length === 4);
  const rows = await messages();
  assert.equal(rows.filter((m) => m.id === 'one').length, 1);
  assert.equal(rows.find((m) => m.id === 'poll')?.kind, 'poll');
  assert.doesNotMatch(JSON.stringify(rows), /Never display|Private text|_data/);
  const media = rows.find((m) => m.id === 'photo')?.mediaId;
  assert.ok(media);
  const photo = await request(f.child, 'groups/' + allowed + '/media/' + media);
  assert.equal(photo.statusCode, 200);
  assert.equal(photo.headers['content-type'], 'image/jpeg');
  const history = await request(f.child, 'groups/' + allowed + '/history', 'POST', {});
  assert.equal(history.json().requestStored, 1);
  const send = { text: 'Hello', clientId: randomUUID() };
  for (let round = 0; round < 2; round++)
    assert.equal((await request(f.child, 'groups/' + allowed + '/messages', 'POST', send)).statusCode, 200);
  assert.equal(f.data.sends, 1);
  assert.equal((await f.app.inject({ url: '/hooks/waha', method: 'POST', payload: {} })).statusCode, 404);
  f.data.offline = true;
  await f.hook();
  await until(async () => (await request(f.parent, 'parent/overview')).json().state === 'reconnecting');
  f.data.rows.push(...Array.from({ length: 120 }, (_, n) => message('gap' + n, 'Gap ' + n)));
  f.data.offline = false;
  await Promise.all([f.hook(), f.hook()]);
  await until(
    async () => (await request(f.child, 'groups/' + allowed + '/history')).json().totalStored === 126,
  );
  await f.restart();
  assert.equal(f.data.qr, 0);
  assert.equal(f.data.created, 1);
  assert.equal((await request(f.parent, 'parent/sync-groups', 'POST')).statusCode, 200);
  assert.equal((await request(f.child, 'groups/' + allowed + '/history')).json().totalStored, 126);
  assert.doesNotMatch((await request(f.child, 'groups')).body, /Private|120363002/);
  for (const path of ['messages', 'history', 'search?q=Private', 'media/' + media, 'photo'])
    assert.equal((await request(f.child, 'groups/' + hidden + '/' + path)).statusCode, 404);
  f.data.emptyCatalog = true;
  assert.equal((await request(f.parent, 'parent/sync-groups', 'POST')).statusCode, 502);
  assert.equal(f.data.refreshes, 1);
  assert.equal((await request(f.child, 'groups/' + allowed + '/history')).json().totalStored, 126);
  f.data.emptyCatalog = false;
  assert.equal((await grant(false)).statusCode, 200);
  assert.equal((await request(f.parent, 'parent/sync-groups', 'POST')).statusCode, 200);
  assert.equal((await request(f.child, 'groups/' + allowed + '/media/' + media)).statusCode, 404);
  assert.deepEqual((await request(f.child, 'groups')).json(), []);
});
test('a foreign session cannot be adopted or disclosed', async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  f.data.session = { status: 'WORKING', config: { metadata: { yahad: 'foreign' } }, me: { id: '123@c.us' } };
  const headers = { cookie: 'sid=' + f.parent.sid, origin: f.config.origin, 'x-csrf-token': f.parent.csrf };
  await f.app.inject({ method: 'POST', url: '/api/parent/connect', headers });
  assert.equal((await f.app.inject({ url: '/api/parent/overview', headers })).json().state, 'conflict');
  assert.equal(f.data.pulls, 0);
});
test('GOWS identity and temporary message flags', () => {
  const row = message('m', 'secret');
  assert.equal(incoming({ ...row, from: hidden }), undefined);
  assert.equal(incoming({ ...row, _data: { ...row._data, IsEphemeral: true } })?.restricted, true);
  assert.equal(
    incoming({ ...row, _data: { ...row._data, RawMessage: { viewOnceMessageV2: {} } } })?.restricted,
    true,
  );
});

test('restore-waha converts a separate disconnected copy, retaining history and resetting grants', { skip: process.platform === 'win32' ? 'Requires the Linux backup adapter; native Windows backup acceptance remains blocked' : false }, async (t) => {
  const { createBackup, restoreBackup } = await import('../scripts/backup-lib.js');
  const { Store } = await import('../src/store.js');
  const { join } = await import('node:path');
  const { writeFileSync } = await import('node:fs');
  const f = await fixture();
  t.after(() => f.close());
  const dir = f.config.dataDir;
  const cfg = { ...f.config, dataDir: join(dir, 'old'), connector: 'baileys' as const };
  const source = new Store(cfg);
  const pass = randomUUID(),
    keyPath = join(dir, 'key');
  writeFileSync(keyPath, cfg.masterKey.toString('base64'), { mode: 0o600 });
  const a = await source.createFamily(
    'Synthetic',
    { name: 'Parent', password: pass },
    { name: 'Child', password: randomUUID() },
  );
  source.syncGroups(a.familyId, [{ id: allowed, title: 'Room' }]);
  source.grant(a.familyId, a.childId, allowed, true);
  source.putMessage(a.familyId, {
    id: 'old',
    groupId: allowed,
    fromMe: false,
    sender: 'Test',
    time: Date.now(),
    text: 'Retained',
    kind: 'text',
    status: 'sent',
    reactions: {},
  });
  source.authSet(a.familyId, 'creds', 'synthetic');
  source.close();
  const backup = () => createBackup(cfg.dataDir, keyPath, join(dir, 'archives'), pass);
  const target = join(dir, 'copy');
  await assert.rejects(restoreBackup(await backup(), target, pass, 'restore-waha'), /disconnected/);
  const clean = new Store(cfg);
  clean.authSet(a.familyId, 'creds', null);
  clean.close();
  await restoreBackup(await backup(), target, pass, 'restore-waha');
  const copy = new Store({ ...f.config, dataDir: target });
  assert.equal(copy.getMessage(a.familyId, allowed, 'old')?.text, 'Retained');
  assert.equal(copy.all('SELECT * FROM grants').length, 0);
  copy.close();
  const original = new Store(cfg);
  assert.equal(original.all('SELECT * FROM grants').length, 1);
  original.close();
});

test('WAHA can load history in a chat with no local anchor', async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  f.data.rows = [];
  const headers = { cookie: 'sid=' + f.parent.sid, origin: f.config.origin, 'x-csrf-token': f.parent.csrf };
  await f.app.inject({ method: 'POST', url: '/api/parent/connect', headers });
  await f.hook();
  await until(() => f.data.pulls > 0);
  const url = '/api/groups/' + allowed + '/history';
  const before = (await f.app.inject({ url, headers })).json();
  assert.equal(before.totalStored, 0);
  assert.equal(before.requestable, true);
  const after = (await f.app.inject({ url, headers, method: 'POST', payload: {} })).json();
  assert.equal(after.requestStored, 1);
  assert.equal(after.phase, 'partial');
});

test('expired WAHA pairing restarts only on a parent request, never on boot or a webhook', async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const headers = { cookie: 'sid=' + f.parent.sid, origin: f.config.origin, 'x-csrf-token': f.parent.csrf };
  const connect = () => f.app.inject({ method: 'POST', url: '/api/parent/connect', headers });
  const state = async () => (await f.app.inject({ url: '/api/parent/overview', headers })).json().state;
  await connect();
  Object.assign(f.data.session as object, { status: 'FAILED', me: null });
  await f.restart();
  await f.hook();
  await until(async () => (await state()) === 'conflict');
  assert.equal(f.data.restarts, 0);
  await connect();
  await f.hook();
  await until(async () => (await state()) === 'qr');
  assert.equal(f.data.restarts, 1);
  assert.equal(f.data.created, 1);
});

test('default local socket wakes an authenticated pull and closes with the app', async (t) => {
  const f = await fixture();
  const original = globalThis.WebSocket;
  const sockets: LocalSocket[] = [];
  class LocalSocket {
    onmessage?: () => void;
    onclose?: () => void;
    closed = false;
    constructor(readonly url: URL) {
      sockets.push(this);
    }
    close() {
      this.closed = true;
      this.onclose?.();
    }
  }
  globalThis.WebSocket = LocalSocket as unknown as typeof WebSocket;
  t.after(async () => {
    try {
      await f.close();
    } finally {
      globalThis.WebSocket = original;
    }
  });
  delete f.config.waha!.callback;
  delete f.config.waha!.hookKey;
  await f.restart();
  const headers = { cookie: 'sid=' + f.parent.sid, origin: f.config.origin, 'x-csrf-token': f.parent.csrf };
  await f.app.inject({ method: 'POST', url: '/api/parent/connect', headers });
  await until(() => sockets.length === 1 && f.data.pulls > 0);
  const [socket] = sockets;
  assert.equal(socket.url.origin, f.config.waha!.url.replace('http:', 'ws:'));
  assert.equal(socket.url.pathname, '/ws');
  assert.equal(socket.url.searchParams.get('session'), 'default');
  assert.equal(socket.url.searchParams.get('events'),
    'message.any,session.status,message.revoked,message.edited,message.reaction,message.ack,message.ack.group,presence.update,poll.vote,poll.vote.failed');
  assert.equal(socket.url.searchParams.get('x-api-key'), f.config.waha!.apiKey);
  const pulls = f.data.pulls;
  f.data.rows.push(message('socket', 'Socket delivery'));
  socket.onmessage?.();
  await until(() => f.data.pulls > pulls);
  await until(async () =>
    (await f.app.inject({ url: '/api/groups/' + allowed + '/messages', headers })).body.includes(
      'Socket delivery',
    ),
  );
  await f.restart();
  assert.equal(socket.closed, true);
  assert.equal(sockets.length, 2);
});

test('managed Baileys upgrade requires a disconnected account, empty WAHA and explicit parent approval', async t => {
  const f = await fixture(true);
  t.after(() => f.close());
  const id = f.family.familyId;
  const child = f.store.session(f.child.sid)!.user;
  const migrate = (user = f.parent, resetChildAccess = true) => f.app.inject({
    method: 'POST', url: '/api/parent/migrate-waha', payload: { resetChildAccess },
    headers: { origin: f.config.origin, cookie: 'sid=' + user.sid, 'x-csrf-token': user.csrf },
  });
  f.store.syncGroups(id, [{ id: allowed, title: 'Room' }]);
  f.store.grant(id, f.family.childId, allowed, true);
  f.store.putMessage(id, { id:'old', groupId:allowed, fromMe:false, sender:'Test', time:Date.now(),
    text:'Retained', kind:'text', status:'sent', reactions:{} });
  await f.restart();
  assert.equal(f.config.connector, 'baileys');
  assert.equal((await migrate(f.child)).statusCode, 403);
  assert.equal((await migrate(f.parent, false)).statusCode, 400);
  f.data.offline = true;
  assert.equal((await migrate()).statusCode, 502);
  f.data.offline = false;
  f.data.session = { status: 'WORKING' };
  assert.equal((await migrate()).statusCode, 502);
  f.data.session = undefined;
  f.store.authSet(id, 'creds', 'synthetic');
  assert.equal((await migrate()).statusCode, 409);
  f.store.authSet(id, 'creds', null);
  f.store.run('UPDATE families SET linked=1');
  assert.equal((await migrate()).statusCode, 409);
  assert.equal(f.store.allowed(child, allowed), true);
  f.store.run('UPDATE families SET linked=0');
  assert.equal((await migrate()).statusCode, 200);
  assert.equal((await migrate()).statusCode, 404);
  await f.restart();
  assert.equal(f.config.connector, 'waha');
  assert.equal(f.store.session(f.child.sid), undefined);
  assert.equal(f.store.allowed(child, allowed), false);
  assert.equal(f.store.getMessage(id, allowed, 'old')?.text, 'Retained');
  assert.equal(f.data.created, 0);
});

test('linked migration stages only the same phone and keeps the old family usable through failure', async t => {
  const f = await fixture(true);
  t.after(() => f.close());
  const id = f.family.familyId;
  const creds = JSON.stringify({ me: { id: '11:3@s.whatsapp.net' } });
  f.store.authSet(id, 'creds', creds);
  f.store.run('UPDATE families SET linked=1');
  f.store.syncGroups(id, [{ id: allowed, title: 'Room' }]);
  f.store.grant(id, f.family.childId, allowed, true);
  const step = (cancel = false, user = f.parent) => f.app.inject({
    method: 'POST', url: '/api/parent/migrate-waha',
    payload: cancel ? { cancel: true } : { resetChildAccess: true },
    headers: { origin: f.config.origin, cookie: 'sid=' + user.sid, 'x-csrf-token': user.csrf },
  });
  f.data.initialStatus = 'SCAN_QR_CODE';
  assert.equal((await step()).json().pending, true);
  assert.match((await step()).json().qr, /^data:image\/png/);
  assert.equal((await step(false, f.child)).statusCode, 403);
  f.data.offline = true;
  assert.equal((await step()).statusCode, 502);
  f.data.offline = false;
  Object.assign(f.data.session as object, { status: 'WORKING', me: { id: '12@c.us' } });
  assert.equal((await step()).json().mismatch, true);
  assert.equal(f.data.pulls, 0);
  assert.equal(f.config.connector, 'baileys');
  assert.equal(f.store.authGet(id, 'creds'), creds);
  assert.ok(f.store.allowed(f.store.session(f.child.sid)!.user, allowed));
  assert.equal((await step(true)).json().cancelled, true);
  assert.equal(f.data.session, undefined);
  f.data.initialStatus = 'WORKING';
  assert.equal((await step()).json().pending, true);
  f.data.emptyCatalog = true;
  assert.equal((await step()).statusCode, 502);
  assert.equal(f.store.authGet(id, 'creds'), creds);
  f.data.emptyCatalog = false;
  assert.equal((await step()).json().ok, true);
  assert.equal(f.store.authGet(id, 'creds'), undefined);
  assert.equal(f.store.authGet(id, 'waha:account'), '11@c.us');
  assert.equal(f.store.session(f.child.sid), undefined);
  await f.restart();
  assert.equal(f.config.connector, 'waha');
  assert.equal(f.data.created, 2);
});

test('a child deletes, edits and reacts through WAHA, limited to her own messages and granted chats', async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const call = (who: typeof f.parent, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, payload?: object) =>
    f.app.inject({ url: '/api/' + path, method, payload,
      headers: { cookie: 'sid=' + who.sid, origin: f.config.origin, 'x-csrf-token': who.csrf } });
  type Row = { id: string; text: string; deleted?: boolean; edited?: boolean; reactions: { emoji: string; count: number }[] };
  const room = 'groups/' + allowed + '/messages';
  const list = async () => (await call(f.child, 'GET', room)).json().messages as Row[];
  const row = async (id: string) => (await list()).find((m) => m.id === id);
  await call(f.parent, 'POST', 'parent/connect');
  await until(() => f.data.pulls > 0);
  await call(f.parent, 'PUT', 'parent/grant', { childId: f.family.childId, groupId: allowed, allowed: true });
  await until(async () => (await list()).length === 4);

  const send = async (who: typeof f.parent, text: string) => {
    const before = new Set((await list()).map((m) => m.id));
    assert.equal((await call(who, 'POST', room, { text, clientId: randomUUID() })).statusCode, 200);
    return (await list()).find((m) => !before.has(m.id))!.id;
  };
  const mine = await send(f.child, 'Typo'), parents = await send(f.parent, 'From parent');
  const own = 'true_' + allowed + '_' + mine;

  assert.equal((await call(f.child, 'PATCH', room + '/' + mine, { text: 'Fixed' })).statusCode, 200);
  assert.equal(f.data.actions.at(-1)?.target, own);
  assert.match((f.data.actions.at(-1)?.body as { text: string }).text, /Fixed$/);
  assert.equal((await row(mine))?.edited, true);

  // Another sender's message needs the participant inside the provider ID.
  assert.equal((await call(f.child, 'POST', room + '/one/reaction', { emoji: '👍' })).statusCode, 200);
  assert.deepEqual(f.data.actions.at(-1)?.body,
    { session: 'default', messageId: 'false_' + allowed + '_one_123@lid', reaction: '👍' });
  assert.equal((await row('one'))?.reactions[0]?.emoji, '👍');

  const before = f.data.actions.length;
  for (const id of ['one', parents]) assert.equal((await call(f.child, 'DELETE', room + '/' + id)).statusCode, 403);
  assert.equal((await call(f.child, 'PATCH', room + '/' + parents, { text: 'x' })).statusCode, 403);
  for (const [method, path] of [['DELETE', '/private'], ['POST', '/private/reaction']] as const)
    assert.equal((await call(f.child, method, 'groups/' + hidden + '/messages' + path, method === 'POST' ? { emoji: '👍' } : undefined)).statusCode, 404);
  assert.equal(f.data.actions.length, before);

  f.data.offline = true;
  assert.ok((await call(f.child, 'DELETE', room + '/' + mine)).statusCode >= 500);
  assert.notEqual((await row(mine))?.deleted, true);
  f.data.offline = false;
  await f.hook();
  await until(async () => (await call(f.parent, 'GET', 'parent/overview')).json().state === 'connected');
  assert.equal((await call(f.child, 'DELETE', room + '/' + mine)).statusCode, 200);
  assert.deepEqual(f.data.actions.at(-1), { method: 'DELETE', target: own, body: undefined });
  assert.equal((await row(mine))?.deleted, true);
  assert.equal((await row(mine))?.text, '');
});

test('changes made by others arrive from events; forged edits and hidden chats do not', async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const headers = { cookie: 'sid=' + f.parent.sid, origin: f.config.origin, 'x-csrf-token': f.parent.csrf };
  await f.app.inject({ method: 'POST', url: '/api/parent/connect', headers });
  await until(() => f.data.pulls > 0);
  const id = f.family.familyId, get = (m: string, g = allowed) => f.store.getMessage(id, g, m);
  f.data.rows.push(message('two', 'Second'), message('late', 'Before edit'));
  const stamp = Math.floor(Date.now() / 1000) + 1;
  const base = (Sender = '123:7@lid', Chat = allowed) =>
    ({ Info: { ID: randomUUID(), Chat, PushName: 'Synthetic', Sender, IsFromMe: false }, Message: {} as Record<string, unknown> });
  const edited = (target: string, body: string, data = base()) =>
    f.hook({ event: 'message.edited', payload: { editedMessageId: target, body, timestamp: stamp, _data: data } });
  const react = (target: string, text: string, data = base(), time = stamp) => {
    data.Message = { reactionMessage: { key: { ID: target }, text } };
    return f.hook({ event: 'message.reaction', payload: { timestamp: time, _data: data } });
  };

  // The edit overtakes the page holding its original, and the original never replaces it.
  await edited('late', 'After edit');
  await until(() => get('late')?.text === 'After edit');
  await f.hook();
  await until(() => !!get('two'));
  assert.equal(get('late')?.text, 'After edit');

  await edited('two', 'Forged', base('999@lid'));
  await react('two', '❤️', base('55:2@lid'));
  await until(() => !!get('two')?.reactions['55@lid']);
  assert.equal(get('two')?.text, 'Second');
  await react('two', '', base('55@lid'), stamp + 1);
  await until(() => !get('two')?.reactions['55@lid']);

  await f.hook({ event: 'message.revoked', payload: { revokedMessageId: 'two', _data: base() } });
  await until(() => get('two')?.deleted === true);
  await edited('two', 'Back again');
  await f.hook({ event: 'message.revoked', payload: { revokedMessageId: 'private', _data: base('123@lid', 'status@broadcast') } });
  await react('one', '👍');
  await until(() => !!get('one')?.reactions['123@lid']);
  // The same person, now announced by phone number first.
  const phone = base('972500000000@s.whatsapp.net');
  Object.assign(phone.Info, { SenderAlt: '123:4@lid' });
  await react('one', '', phone, stamp + 1);
  await until(() => !get('one')?.reactions['123@lid']);

  // A deletion announced during an outage is applied at once: it needs nothing from the provider.
  f.data.offline = true;
  await f.hook({ event: 'message.revoked', payload: { revokedMessageId: 'one', _data: base() } });
  await until(() => get('one')?.deleted === true);
  f.data.offline = false;

  // An edit can precede both the original and the page listing it.
  await edited('slow', 'Edited slow');
  await delay(400);
  f.data.rows.push(message('slow', 'Original slow'));
  await until(() => get('slow')?.text === 'Edited slow');
  assert.equal(get('two')?.deleted, true);
  assert.equal(get('two')?.text, '');
});

test('albums, shared contacts and locations are readable; containers never hide temporary content', () => {
  const read = (body: string | null, content: Record<string, unknown>) =>
    incoming(envelope.parse({ ...message('x', '', allowed, 1000, content), body }));
  const image = { mimetype: 'image/jpeg', caption: 'Beach' };
  const album = read(null, { associatedChildMessage: { message: { imageMessage: image } }, messageContextInfo: {} });
  assert.deepEqual([album?.kind, album?.text, album?.mime], ['image', 'Beach', 'image/jpeg']);
  assert.equal(read(null, { albumMessage: { expectedImageCount: 2 } }), undefined);
  assert.equal(read(null, { associatedChildMessage: { message: { viewOnceMessage: { message: { imageMessage: image } } } } })?.restricted, true);
  assert.equal(read(null, { ptvMessage: { mimetype: 'video/mp4' } })?.kind, 'video');
  const contact = read(null, { contactMessage: { displayName: 'Dana', vcard: 'BEGIN:VCARD\nVERSION:3.0\nFN:Dana\nTEL;type=CELL:+972 50-000-0000\nNOTE:secret\nEND:VCARD' } });
  assert.equal(contact?.kind, 'contact');
  assert.match(contact!.text, /Dana\n\+972 50-000-0000$/);
  assert.equal(read(null, { locationMessage: { degreesLatitude: 32.1, degreesLongitude: 34.8 } })?.kind, 'location');
  assert.equal(read(null, { liveLocationMessage: { degreesLatitude: 32.1, degreesLongitude: 34.8 } })?.unsupportedReason, 'live-location');
});

test('ticks follow every group member, private receipts follow either identity, others are ignored', async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const headers = { cookie: 'sid=' + f.parent.sid, origin: f.config.origin, 'x-csrf-token': f.parent.csrf };
  await f.app.inject({ method: 'POST', url: '/api/parent/connect', headers });
  await until(() => f.data.pulls > 0);
  const direct = '972500000000@s.whatsapp.net', row = (id: string, chat: string, ack: number) => {
    const m = message(id, id, chat);
    return { ...m, id: 'true_' + chat.replace('s.whatsapp.net', 'c.us') + '_' + id, from: chat.replace('s.whatsapp.net', 'c.us'), fromMe: true, ack,
      _data: { ...m._data, Info: { ...m._data.Info, IsFromMe: true } } };
  };
  // A group row may say "read" after a single reader, so it proves only that the message was sent.
  f.data.rows.push(row('mine', allowed, 3), row('dm', direct, 1));
  await f.hook();
  const get = (id: string, g = allowed) => f.store.getMessage(f.family.familyId, g, id);
  await until(() => !!get('mine'));
  assert.equal(get('mine')?.status, 'sent');
  const receipt = (id: string, Chat: string, Sender: string, ack: number, fromMe = true) =>
    f.hook({ event: Chat.endsWith('@g.us') ? 'message.ack.group' : 'message.ack', payload: {
      id: fromMe + '_' + Chat + '_' + id + '_x', fromMe, ack, _data: { Chat, Sender, SenderAlt: Chat.endsWith('@lid') ? direct : '' } } });
  await receipt('mine', allowed, '123:4@lid', 3);
  await until(() => get('mine')?.groupReceipts?.['123@lid'] === 'read');
  assert.equal(get('mine')?.status, 'sent');
  assert.deepEqual(Object.keys(get('mine')!.groupReceipts!).sort(), ['123@lid', '55@lid']);
  await receipt('mine', allowed, '55@lid', 2);
  await until(() => get('mine')?.status === 'delivered');
  await receipt('mine', allowed, '55@lid', 3);
  await until(() => get('mine')?.status === 'read');
  // The private chat is granted under a phone number; its receipt arrives under a LID.
  assert.equal((await f.app.inject({ method: 'PUT', url: '/api/parent/grant', headers,
    payload: { childId: f.family.childId, groupId: direct, allowed: true } })).statusCode, 200);
  await f.hook();
  await until(() => !!get('dm', direct));
  assert.equal(get('dm', direct)?.status, 'sent');
  await receipt('dm', '777@lid', '777@lid', 3);
  await until(() => get('dm', direct)?.status === 'read');
  // Our own reading and foreign chats do not even cause a pull.
  await delay(300);
  const pulls = f.data.pulls;
  await receipt('one', allowed, '900@lid', 3, false);
  await receipt('private', '120363999@g.us', '123@lid', 3);
  await delay(500);
  assert.equal(f.data.pulls, pulls);
  // A picture URL outside WhatsApp's own CDN is never fetched.
  f.data.picture = 'http://127.0.0.1/secret';
  const photo = await f.app.inject({ url: '/api/groups/' + allowed + '/photo', headers });
  assert.equal(photo.statusCode, 404);
  assert.deepEqual(f.data.actions.at(-1), { method: 'PICTURE', target: allowed });
});

// ---- Private chats, names, mentions and media (unit level, synthetic provider only) ----
import Fastify from 'fastify';
import { WahaConnector } from '../src/connectors/waha.js';
import { WahaApi, controlTimeout, mediaDownloadTimeout, sendTimeout } from '../src/connectors/waha-api.js';
import { WahaDirectory, directoryLimits } from '../src/connectors/waha-directory.js';
import { displayName, resolveMentions } from '../src/connectors/waha-message.js';
import { MediaUnavailable } from '../src/connectors/media-failure.js';
import { SendNotSubmittedError } from '../src/send-outcome.js';
import type { ConnectorHooks, Incoming, StoredMessage } from '../src/connectors/types.js';

type Call = { path: string; method: string; body?: unknown; timeout?: number };
function fakeApi(answer: (path: string, method: string, body?: unknown) => unknown) {
  const calls: Call[] = [];
  const api = {
    calls,
    messages: (g: string) => 'default/chats/' + g + '/messages',
    async json(path: string, method = 'GET', body?: unknown, timeout?: number) {
      calls.push({ path, method, body, timeout });
      const value = await answer(path, method, body);
      if (value instanceof Error) throw value;
      return value;
    },
  };
  return api;
}
const chatList = (rows: object[]) => (path: string) => {
  const offset = Number(/offset=(\d+)/.exec(path)?.[1] ?? 0), limit = Number(/limit=(\d+)/.exec(path)?.[1] ?? 0);
  return rows.slice(offset, offset + limit);
};
function fakeHooks(known: Set<string> = new Set()) {
  const auth = new Map<string, string>();
  const stored = new Map<string, StoredMessage>();
  const log = { incoming: [] as Incoming[], updates: [] as { g: string; id: string; patch: Partial<StoredMessage> }[],
    direct: [] as { id: string; title: string }[][], authSets: [] as [string, string | null][] };
  const hooks: ConnectorHooks = {
    allowed: (g) => known.has(g),
    incoming: async (m) => { log.incoming.push(m); },
    state: () => {},
    update: (g, id, patch) => {
      log.updates.push({ g, id, patch });
      const m = stored.get(g + '/' + id);
      if (m) stored.set(g + '/' + id, { ...m, ...patch });
    },
    typing: () => {},
    authGet: (k) => auth.get(k),
    authSet: (k, v) => { log.authSets.push([k, v]); if (v === null) auth.delete(k); else auth.set(k, v); },
    authBatch: () => {},
    getMessage: (g, id) => stored.get(g + '/' + id),
    discoverDirect: (chats) => { log.direct.push(chats); for (const c of chats) known.add(c.id); },
    maxMedia: 1000,
  };
  return { hooks, auth, stored, log, known };
}
function connectorWith(api: object, h: ReturnType<typeof fakeHooks>) {
  const c = new WahaConnector(h.hooks, { url: 'http://127.0.0.1:9', apiKey: 'k' }, () => []);
  const inner = c as unknown as { api: object; state: string; self: string[]; directory: WahaDirectory };
  inner.api = api;
  inner.directory = new WahaDirectory(api as WahaApi, (id) => h.hooks.allowed(id));
  inner.state = 'connected';
  inner.self = ['11@c.us', '900@lid'];
  return c as unknown as Pick<WahaConnector, 'send' | 'stop' | 'wake' | 'lookupDirect'> & {
    admit(row: unknown, history?: boolean): Promise<void>; catchUp(): Promise<void>; applyChanges(): Promise<void>;
  };
}

test('private chats come from the provider list, named address book, push name, then number, without duplicates', async () => {
  const known = new Set(['555@lid']);
  const rows = [
    { id: '120363001@g.us', name: 'A group' },
    { id: '972500000001@c.us', name: '972500000001', conversationTimestamp: 1700000000 },
    { id: '201@lid', name: 'Chat name only' },
    { id: '972500000002@c.us', name: null },
    { id: '555@lid', name: null },
    { id: '777@lid', name: null },
    { id: '972500000077@c.us', name: null },
    { id: 'status@broadcast', name: 'Status' },
  ];
  const api = fakeApi((path) => {
    if (path.startsWith('default/chats?')) return chatList(rows)(path);
    if (path === 'default/lids/' + encodeURIComponent('201@lid')) return { lid: '201@lid', pn: null };
    if (path === 'default/lids/' + encodeURIComponent('555@lid')) return { lid: '555@lid', pn: '972500000005@c.us' };
    if (path === 'default/lids/' + encodeURIComponent('777@lid')) return { lid: '777@lid', pn: '972500000077@c.us' };
    if (path.startsWith('contacts/all?')) return [
      { id: '972500000001@c.us', name: 'Grandma', pushname: 'Savta' },
      { id: '972500000002@c.us', name: null, pushname: 'Push only' },
      { id: '972500000009@c.us', name: 'No chat with me', pushname: null },
    ];
    return new Error('unexpected ' + path);
  });
  const dir = new WahaDirectory(api as unknown as WahaApi, (id) => known.has(id));
  const found = await dir.discover();
  for (const c of found) known.add(c.id);
  assert.deepEqual(found.map((c) => [c.id, c.title]), [
    ['972500000001@s.whatsapp.net', 'Grandma'],
    ['201@lid', 'Chat name only'],
    ['972500000002@s.whatsapp.net', 'Push only'],
    // Granted under its LID: the id never changes even though its number is now known.
    ['555@lid', '+972500000005'],
    // The same person listed under both identities is offered once, by number.
    ['972500000077@s.whatsapp.net', '+972500000077'],
  ]);
  assert.equal(found[0].lastMessageTime, 1700000000_000);
  assert.ok(!JSON.stringify(found).includes('No chat with me'));
  assert.ok(api.calls.every((c) => c.method === 'GET' && !/overview|picture/.test(c.path)));
  // The next minute reads one page only, offers nothing unchanged, and does not reload contacts.
  api.calls.length = 0;
  assert.deepEqual(await dir.discover(), []);
  assert.deepEqual(api.calls.map((c) => c.path.split('?')[0]), ['default/chats']);
});

test('a catalog pass is bounded however many chats and LIDs the account has', async () => {
  const rows = Array.from({ length: 5000 }, (_, n) => ({ id: (1000 + n) + '@lid', name: 'Person ' + n }));
  const api = fakeApi((path) => path.startsWith('default/chats?') ? chatList(rows)(path)
    : path.startsWith('default/lids/') ? { lid: null, pn: null } : []);
  const dir = new WahaDirectory(api as unknown as WahaApi, () => false);
  const found = await dir.discover();
  assert.equal(found.length, directoryLimits.fullPages * directoryLimits.page);
  assert.equal(api.calls.filter((c) => c.path.startsWith('default/chats?')).length, directoryLimits.fullPages);
  assert.equal(api.calls.filter((c) => c.path.startsWith('default/lids/')).length, directoryLimits.lidLookups);
  assert.ok(api.calls.filter((c) => c.path.startsWith('contacts/all')).length <= directoryLimits.contactPages);
});

test('messages under the other identity of a known private chat stay in that chat', async () => {
  const h = fakeHooks(new Set(['972500000003@s.whatsapp.net']));
  const c = connectorWith(fakeApi(() => []), h);
  const row = message('dm1', 'Hello', '333@lid');
  Object.assign(row._data.Info, { Sender: '333@lid', SenderAlt: '972500000003@s.whatsapp.net', PushName: 'Friend' });
  await c.admit(row);
  assert.equal(h.log.direct.length, 0);
  assert.equal(h.log.incoming[0]?.groupId, '972500000003@s.whatsapp.net');
  // An unknown person is offered once, by push name, under the identity the message used.
  const other = message('dm2', 'Hi', '444@lid');
  Object.assign(other._data.Info, { Sender: '444@lid', PushName: 'New friend' });
  await c.admit(other);
  assert.deepEqual(h.log.direct[0], [{ id: '444@lid', title: 'New friend', kind: 'direct' }]);
});

test('a phone number lookup returns the canonical chat and sends nothing', async () => {
  const known = new Set<string>();
  const api = fakeApi((path) => {
    const phone = /phone=(\d+)/.exec(path)?.[1];
    if (phone === '972500000004') return { numberExists: true, chatId: '972500000004@c.us', pn: '972500000004@c.us' };
    if (phone === '972500000006') return { numberExists: true, chatId: '606@lid', pn: '972500000006@c.us' };
    if (phone === '972500000008') return { numberExists: false, chatId: null };
    return new Error('WAHA HTTP 503');
  });
  const h = fakeHooks(known);
  const c = connectorWith(api, h);
  assert.deepEqual(await c.lookupDirect('+972 50-000-0004'),
    { exists: true, id: '972500000004@s.whatsapp.net', title: '+972500000004' });
  assert.deepEqual(await c.lookupDirect('972500000008'), { exists: false });
  // A chat the family already holds under the LID keeps that id.
  known.add('606@lid');
  assert.equal((await c.lookupDirect('972500000006')).exists && (await c.lookupDirect('972500000006') as { id: string }).id, '606@lid');
  await assert.rejects(c.lookupDirect('12'), /Invalid phone/);
  await assert.rejects(c.lookupDirect('972500000004; DROP'), /Invalid phone/);
  await assert.rejects(c.lookupDirect('972500000010'), /503/);
  assert.ok(api.calls.every((x) => x.method === 'GET' && x.path.startsWith('contacts/check-exists?session=default&phone=')));
  // The lookup alone adds nothing to the catalog.
  assert.equal(h.log.direct.length, 0);
  (c as unknown as { state: string }).state = 'reconnecting';
  await assert.rejects(c.lookupDirect('972500000004'), /not connected/);
});

test('mentions show names from contacts and push names; one without a name reads as a neutral word, never a number', async () => {
  assert.deepEqual(resolveMentions('hi @123 and @1234', ['123@lid'], () => 'Dana'),
    { text: 'hi @Dana and @1234', mentions: [{ start: 3, length: 5, name: 'Dana' }] });
  assert.deepEqual(resolveMentions('hi @123', ['123@lid'], () => '+972 50 000'),
    { text: 'hi @משתתף/ת', mentions: [{ start: 3, length: 8, name: 'משתתף/ת' }] });
  assert.equal(displayName('\u202eEvil\u202c'), 'Evil');
  assert.equal(displayName('a@b'), undefined);
  const contacts: Record<string, object> = {
    '972500000000@s.whatsapp.net': { id: '972500000000@c.us', name: 'Aunt', pushname: 'A' },
    '55@lid': new Error('WAHA HTTP 404'),
  };
  const api = Object.assign(fakeApi((path) => {
    const id = decodeURIComponent(/contactId=([^&]+)/.exec(path)?.[1] ?? '');
    return contacts[id] ?? { id, name: null, pushname: null };
  }), { participants: async () => [{ id: '123@lid', phoneNumber: '972500000000@c.us' }, { id: '55@lid' }] });
  const h = fakeHooks(new Set([allowed]));
  const c = connectorWith(api, h);
  const text = 'Ask @123 and @55 and @900, not @777';
  const row = message('m1', text, allowed, now(), { extendedTextMessage: { text,
    contextInfo: { mentionedJID: ['123@lid', '55@lid', '900@lid', '777@lid', '88@lid'] } } });
  await c.admit(row);
  const got = h.log.incoming[0];
  // 123@lid is the participant whose number has an address-book name; the account itself reads
  // "@אני" (never its number) and is flagged; one with no usable name reads "@משתתף/ת".
  assert.equal(got.text, 'Ask @Aunt and @משתתף/ת and @אני, not @משתתף/ת');
  assert.deepEqual(got.mentions, [{ start: 4, length: 5, name: 'Aunt' }, { start: 14, length: 8, name: 'משתתף/ת' },
    { start: 27, length: 4, name: 'אני', self: true }, { start: 37, length: 8, name: 'משתתף/ת' }]);
  assert.equal(got.mentioned, true);
  assert.doesNotMatch(got.text, /972/);
  // Unknown names are remembered: a second message makes no new lookup.
  const lookups = api.calls.length;
  await c.admit(message('m2', text, allowed, now(), { extendedTextMessage: { text, contextInfo: { mentionedJID: ['55@lid'] } } }));
  assert.equal(api.calls.length, lookups);
  // A mention resolved from a push name seen on an earlier message.
  const seen = message('m3', 'Yo', allowed);
  Object.assign(seen._data.Info, { Sender: '88@lid', PushName: 'Noa' });
  await c.admit(seen);
  await c.admit(message('m4', 'cc @88', allowed, now(), { extendedTextMessage: { text: 'cc @88', contextInfo: { mentionedJID: ['88@lid'] } } }));
  assert.equal(h.log.incoming.at(-1)?.text, 'cc @Noa');
});

test('the cursor is written only when it advances; receipts for one message are written once per pass', async () => {
  const rows = [message('c1', 'One', allowed, 1700000000)];
  const api = Object.assign(fakeApi((path) => path.startsWith('default/chats/all/messages') ? rows : []),
    { participants: async () => Array.from({ length: 300 }, (_, n) => ({ id: (5000 + n) + '@lid' })) });
  const h = fakeHooks(new Set([allowed]));
  const c = connectorWith(api, h);
  h.auth.set('waha:cursor', '1700000000');
  await c.catchUp();
  await c.catchUp();
  assert.equal(h.log.authSets.filter(([k]) => k === 'waha:cursor').length, 0);
  rows.push(message('c2', 'Two', allowed, 1700000100));
  await c.catchUp();
  assert.deepEqual(h.log.authSets.filter(([k]) => k === 'waha:cursor'), [['waha:cursor', '1700000100']]);

  h.stored.set(allowed + '/mine', { id: 'mine', groupId: allowed, fromMe: true, sender: 'אני', time: 1, kind: 'text',
    text: 'x', status: 'sent', reactions: {} });
  for (let n = 0; n < 300; n++)
    c.wake({ event: 'message.ack.group', payload: { id: 'true_' + allowed + '_mine_x', fromMe: true, ack: 3,
      _data: { Chat: allowed, Sender: (5000 + n) + '@lid' } } });
  await c.applyChanges();
  await c.stop();
  assert.equal(h.log.updates.length, 1);
  assert.equal(h.log.updates[0].patch.status, 'read');
  assert.equal(Object.keys(h.log.updates[0].patch.groupReceipts!).length, 300);
});

test('a timed-out send stays unknown and is not retried; media sends get a size-based limit', async () => {
  assert.equal(controlTimeout, 8000);
  assert.ok(mediaDownloadTimeout > controlTimeout);
  assert.ok(sendTimeout(16 << 20) > sendTimeout(10_000) && sendTimeout(10_000) > controlTimeout);
  assert.equal(sendTimeout(1 << 30), 600_000);
  const timeout = Object.assign(new Error('The operation was aborted due to timeout'), { name: 'TimeoutError' });
  const api = fakeApi(() => timeout);
  const h = fakeHooks(new Set([allowed]));
  const c = connectorWith(api, h);
  const error = await c.send({ groupId: allowed, id: 'S1', text: 'hi', kind: 'image', bytes: Buffer.alloc(200_000), mime: 'image/jpeg' })
    .then(() => undefined, (e: unknown) => e);
  assert.ok(error instanceof Error && !(error instanceof SendNotSubmittedError));
  assert.equal(api.calls.length, 1);
  assert.equal(api.calls[0].timeout, sendTimeout(200_000));
  await c.send({ groupId: allowed, id: 'S2', text: 'hi', kind: 'text' }).catch(() => undefined);
  assert.equal(api.calls[1].timeout, undefined);
  await c.stop();
  // The real client gives up at its limit rather than waiting on a provider that never answers.
  const silent = Fastify();
  silent.post('/api/sendText', () => new Promise(() => {}));
  const url = await silent.listen({ host: '127.0.0.1', port: 0 });
  try {
    await assert.rejects(new WahaApi({ url, apiKey: 'k' }).json('sendText', 'POST', {}, 200), /timeout|abort/i);
  } finally {
    silent.server.closeAllConnections();
    await silent.close();
  }
});

test('media too large or proven gone is permanent; any other failure stays transient', async () => {
  const provider = Fastify();
  let media: Record<string, unknown> = {};
  let file = Buffer.alloc(10);
  const big = message('big', '', allowed, now(), { imageMessage: { mimetype: 'image/jpeg', fileLength: 5_000_000 } });
  const small = message('small', '', allowed, now(), { imageMessage: { mimetype: 'image/jpeg', fileLength: '10' } });
  let downloads = 0;
  provider.get('/api/default/chats/:chat/messages/:id', async () => { downloads++; return { ...small, media }; });
  provider.get('/api/files/default/small.jpg', async () => file);
  const url = await provider.listen({ host: '127.0.0.1', port: 0 });
  try {
    const api = new WahaApi({ url, apiKey: 'k' });
    const reason = (e: unknown) => e instanceof MediaUnavailable ? e.reason : 'transient';
    const fetchOf = (row: typeof small, max = 1000) => api.media(envelope.parse(row), max).then(() => 'ok', reason);
    assert.equal(await fetchOf(big), 'too-large');
    assert.equal(downloads, 0);
    media = { url: null, error: { code: 5, nonRetriable: true, details: 'x' } };
    assert.equal(await fetchOf(small), 'gone');
    for (const error of [{ code: 14 }, { code: 5 }, { code: 7, nonRetriable: true }, undefined]) {
      media = { url: null, error };
      assert.equal(await fetchOf(small), 'transient');
    }
    media = { url: url + '/api/files/default/small.jpg' };
    assert.equal(await fetchOf(small), 'ok');
    // A file larger than its declaration is cut off as it arrives.
    file = Buffer.alloc(2000);
    assert.equal(await fetchOf(small), 'too-large');
  } finally {
    await provider.close();
  }
});
function now() { return Math.floor(Date.now() / 1000); }

test('a quiet private chat appears for the parent by name, and for a child only once granted', async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  f.data.chats.push({ id: '972500000011@c.us', name: null, conversationTimestamp: 1700000000 }, { id: '311@lid', name: null });
  f.data.contacts.push({ id: '972500000011@c.us', name: 'Grandpa', pushname: 'G' }, { id: '972500000012@c.us', name: 'Only a contact' });
  f.data.lids['311@lid'] = '972500000013@c.us';
  const call = (who: typeof f.parent, method: 'GET' | 'PUT' | 'POST', path: string, payload?: object) =>
    f.app.inject({ url: '/api/' + path, method, payload,
      headers: { cookie: 'sid=' + who.sid, origin: f.config.origin, 'x-csrf-token': who.csrf } });
  await call(f.parent, 'POST', 'parent/connect');
  const catalog = async () => (await call(f.parent, 'GET', 'parent/overview')).json().groups as { id: string; title: string; kind: string }[];
  await until(async () => (await catalog()).some((c) => c.kind === 'direct'));
  const direct = (await catalog()).filter((c) => c.kind === 'direct').map((c) => [c.id, c.title]).sort();
  // A new chat listed under a LID whose number is known is offered under the number.
  assert.deepEqual(direct, [['972500000011@s.whatsapp.net', 'Grandpa'], ['972500000013@s.whatsapp.net', '+972500000013']]);
  // A later message under that LID joins the same chat instead of creating a second one.
  const lidRow = message('viaLid', 'Via LID', '311@lid');
  Object.assign(lidRow._data.Info, { Sender: '311@lid' });
  f.data.rows.push(lidRow);
  await f.hook();
  await until(() => !!f.store.getMessage(f.family.familyId, '972500000013@s.whatsapp.net', 'viaLid'));
  assert.ok(!(await catalog()).some((c) => c.id === '311@lid'));
  assert.deepEqual((await call(f.child, 'GET', 'groups')).json(), []);
  assert.equal((await call(f.parent, 'PUT', 'parent/grant', { childId: f.family.childId, groupId: '972500000011@s.whatsapp.net', allowed: true })).statusCode, 200);
  const visible = (await call(f.child, 'GET', 'groups')).json() as { id: string; title: string }[];
  assert.deepEqual(visible.map((c) => [c.id, c.title]), [['972500000011@s.whatsapp.net', 'Grandpa']]);
  assert.ok(f.data.listed.filter((x) => x === 'contacts').length <= 10);
  assert.ok(!f.data.actions.some((a) => a.method === 'PICTURE'));
});

test('a deletion never waits in the change queue, and the queue stays bounded', async () => {
  const h = fakeHooks(new Set([allowed]));
  const c = connectorWith(fakeApi(() => []), h);
  const revoke = (id: string) => c.wake({ event: 'message.revoked', payload: { ...message('r' + id, '', allowed), revokedMessageId: id } });
  for (let n = 0; n < 1500; n++) {
    h.stored.set(allowed + '/gone' + n, { id: 'gone' + n, groupId: allowed, fromMe: false, sender: 'x', time: 1, kind: 'text', text: 'x', status: 'sent', reactions: {} });
    revoke('gone' + n);
  }
  await delay(0);
  assert.equal(h.log.incoming.filter((m: any) => m.deleted).length, 1500, 'applied without a pass, before any account check');
  assert.equal((c as any).changes.length, 0);
  // One for a message that has not arrived writes nothing before the account is checked, and
  // is given up last. Under another account's session it is not even kept.
  (c as any).state = 'conflict'; revoke('foreign');
  assert.equal((c as any).changes.length, 0);
  (c as any).state = 'reconnecting'; revoke('unseen');
  assert.equal(h.log.incoming.length, 1500);
  for (let n = 0; n < 1500; n++)
    c.wake({ event: 'message.ack.group', payload: { id: 'true_' + allowed + '_mine_x', fromMe: true, ack: 3, _data: { Chat: allowed, Sender: n + '@lid' } } });
  assert.equal((c as any).changes.length, 1000);
  assert.equal((c as any).changes[0].kind, 'deletion');
  await c.stop();
});

test('a reaction is stopped when access ends while the original is looked up', async () => {
  const api = fakeApi(() => ({}));
  (api as any).message = async () => ({ id: 'false_' + allowed + '_m1' });
  const c = connectorWith(api, fakeHooks(new Set([allowed])));
  (c as any).state = 'connected';
  await assert.rejects((c as any).react(allowed, { id: 'm1' } as any, '💚', () => { throw new Error('revoked'); }), /revoked/);
  assert.equal(api.calls.filter((x: any) => x.path === 'reaction').length, 0);
  await c.stop();
});

test('an unlinked session stuck starting is restarted; a linked one is left to reconnect', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  const run = async (account?: string) => {
    const h = fakeHooks();
    if (account) h.auth.set('waha:account', account);
    const api = Object.assign(fakeApi((path) => path === 'sessions/default'
      ? { status: 'STARTING', me: account ? { id: account } : null, config: { metadata: { yahad: 'b' } } } : {}), { verifyVersion: async () => {} });
    const c = connectorWith(api, h) as any;
    Object.assign(c, { binding: 'b', state: 'connecting', subscribe() {} });
    const restarts = () => api.calls.filter((x) => x.path === 'sessions/default/restart').length;
    const seen: number[] = [];
    for (const wait of [0, 30_000, 15_000, 30_000, 15_000, 15_000]) { t.mock.timers.tick(wait); await c.refresh(false); seen.push(restarts()); }
    await c.stop();
    return seen;
  };
  assert.deepEqual(await run(), [0, 0, 1, 1, 1, 1], 'once per full wait, counted anew after a restart');
  assert.deepEqual(await run('11@c.us'), [0, 0, 0, 0, 0, 0]);
});
