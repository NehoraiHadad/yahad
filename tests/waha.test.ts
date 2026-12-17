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

test('restore-waha converts a separate disconnected copy, retaining history and resetting grants', async (t) => {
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
    'message.any,session.status,message.revoked,message.edited,message.reaction,message.ack,message.ack.group');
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

  // A deletion announced during an outage is applied once the provider answers again.
  f.data.offline = true;
  await f.hook({ event: 'message.revoked', payload: { revokedMessageId: 'one', _data: base() } });
  await delay(400);
  assert.notEqual(get('one')?.deleted, true);
  f.data.offline = false;
  await until(() => get('one')?.deleted === true);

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
