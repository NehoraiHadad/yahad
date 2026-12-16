import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { fixture, message, allowed, hidden } from './helpers/waha.js';
import { incoming } from '../src/connectors/waha-message.js';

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
  assert.equal(socket.url.searchParams.get('events'), 'message.any,session.status');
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
