import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { hash } from '../src/crypto.js';
import type { Config } from '../src/config.js';
import { Store } from '../src/store.js';
import { createApp } from '../src/server.js';
import { MockConnector, mockGroups } from '../src/connectors/mock.js';

// Synthetic family and chats only. Never contacts WhatsApp.
let catalogue = mockGroups.map(g => ({ ...g }));
class CatalogueMock extends MockConnector {
  override async approved() {}
  override async groups() { return catalogue.map(g => ({ ...g })); }
}
const granted = mockGroups[0].id, other = mockGroups[1].id;
async function fixture() {
  catalogue = mockGroups.map(g => ({ ...g }));
  const dir = mkdtempSync(join(tmpdir(), 'yahad-sse-reasons-'));
  const config: Config = { dataDir: dir, masterKey: randomBytes(32), connector: 'mock', realAllowed: false,
    host: '127.0.0.1', port: 3000, origin: 'http://localhost:3000', secureCookie: false,
    maxMedia: 1024 ** 2, maxStorage: 64 * 1024 ** 2, childIdleMs: 900000, sessionMs: 3600000, diagnosticsEnabled: false };
  const store = new Store(config);
  const family = await store.createFamily('Synthetic', { name: 'sse-parent', password: 'synthetic parent' },
    { name: 'sse-child', password: 'synthetic child' });
  const { app, service } = await createApp(config, { store, boot: false, factory: h => new CatalogueMock(h) });
  await service.connect(family.familyId);
  store.grant(family.familyId, family.childId, granted, true);
  const session = (id: string) => store.createSession(store.user(store.one('SELECT * FROM users WHERE id=?', id)));
  const parent = session(family.parentId), child = session(family.childId);
  const req = (s: typeof parent, url: string, method: any = 'GET', payload?: any) => app.inject({
    url, method, payload, headers: { cookie: 'sid=' + s.sid, 'x-csrf-token': s.csrf, origin: config.origin } });
  const events: { family: string; group?: string; type: string }[] = [];
  service.listeners.add((family, group, type) => { events.push({ family, group, type }); });
  /** Opens SSE streams, runs `act`, ends them and returns each stream's parsed events. */
  const streams = async (sessions: (typeof parent)[], act: () => Promise<void>) => {
    await app.ready();
    const base = service.listeners.size;
    const pending = sessions.map(s => app.inject({ url: '/api/events', headers: { cookie: 'sid=' + s.sid } }));
    for (let i = 0; i < 200 && service.listeners.size < base + sessions.length; i++) await new Promise(r => setImmediate(r));
    await act();
    // End every stream at once, without a session notification of its own.
    for (const s of sessions) store.run('DELETE FROM sessions WHERE id=?', hash(s.sid));
    service.notify(family.familyId, undefined, 'usage');
    return (await Promise.all(pending)).map(r => [...r.body.matchAll(/event: (\w+)\ndata: (.*)\n/g)]
      .map(m => ({ event: m[1], data: JSON.parse(m[2]) })).filter(e => e.event !== 'ready' && e.event !== 'heartbeat' && e.event !== 'expired'));
  };
  return { config, store, app, service, family, parent, child, req, events, streams, session,
    close: async () => { await app.close(); store.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('an unchanged catalogue reload writes nothing and notifies nobody', async () => {
  const f = await fixture();
  try {
    await f.service.syncGroups(f.family.familyId);
    f.events.length = 0;
    const changes = Number(f.store.one('SELECT total_changes() AS n').n);
    for (let i = 0; i < 5; i++) await f.service.syncGroups(f.family.familyId);
    assert.equal(Number(f.store.one('SELECT total_changes() AS n').n), changes);
    assert.deepEqual(f.events, []);
  } finally { await f.close(); }
});

test('a real title change is one catalog refresh; the open chat stays readable', async () => {
  const f = await fixture();
  try {
    const [parent, child] = await f.streams([f.parent, f.child], async () => {
      catalogue[0].title = 'Renamed synthetic chat';
      await f.service.syncGroups(f.family.familyId);
      await f.service.syncGroups(f.family.familyId);
    });
    for (const events of [parent, child]) assert.deepEqual(events, [{ event: 'refresh', data: { reason: 'catalog' } }]);
    const list = (await f.req(f.session(f.family.childId), '/api/groups')).json();
    assert.deepEqual(list.map((g: any) => [g.id, g.title]), [[granted, 'Renamed synthetic chat']]);
  } finally { await f.close(); }
});

test('revocation, membership loss and unknown notification types are access refreshes that hide at once', async () => {
  const f = await fixture();
  try {
    await f.service.ingest(f.family.familyId, { id: 'g1', groupId: granted, sender: 'Synthetic', fromMe: false,
      time: Date.now(), kind: 'text', text: 'Synthetic granted text' });
    const [child] = await f.streams([f.child], async () => {
      f.service.notify(f.family.familyId, granted);
      f.service.notify(f.family.familyId, granted, 'history');
      f.service.notify(f.family.familyId, other);
      f.service.notify(f.family.familyId, other, 'history');
      await f.service.grant(f.family.familyId, f.family.childId, granted, false);
      // Immediately after the event, the content is gone for the child.
      assert.deepEqual((await f.req(f.child, '/api/groups')).json(), []);
      assert.equal((await f.req(f.child, `/api/groups/${granted}/messages`)).statusCode, 404);
      f.service.notify(f.family.familyId, undefined, 'some-future-type');
      f.service.notify(f.family.familyId, granted, 'constructor');
    });
    assert.deepEqual(child, [
      { event: 'refresh', data: { group: granted, reason: 'content' } },
      { event: 'refresh', data: { group: granted, reason: 'history' } },
      { event: 'refresh', data: { reason: 'access' } },
      { event: 'refresh', data: { reason: 'access' } },
      { event: 'refresh', data: { reason: 'access' } },
    ]);
    const [parent] = await f.streams([f.parent], async () => {
      catalogue = catalogue.filter(g => g.id !== other);
      await f.service.syncGroups(f.family.familyId);
    });
    assert.deepEqual(parent, [{ event: 'refresh', data: { reason: 'access' } }, { event: 'refresh', data: { reason: 'catalog' } }]);
    assert.ok(!(await f.req(f.session(f.family.parentId), '/api/groups')).json().some((g: any) => g.id === other));
  } finally { await f.close(); }
});
