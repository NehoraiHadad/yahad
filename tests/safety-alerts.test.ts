import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { familyFixture, granted, shared, ungranted } from './helpers/family-fixture.js';
import { DATABASE_SCHEMA } from '../src/db.js';
import { SafetyWorker } from '../src/safety/worker.js';
import { SafetyQueue } from '../src/safety/queue.js';
import type { SafetyDetector } from '../src/safety/types.js';

// Synthetic words that appear nowhere else in the code base.
const WORD = 'zorblax', PHRASE = 'quindle mope', TEXT = 'synthetic note about zorblax today';
const enc = encodeURIComponent;

async function armed(words = [WORD, PHRASE]) {
  const f = await familyFixture();
  const parent = f.session(f.a.parentId);
  const r = await f.req(parent, `/api/parent/safety/${f.a.childId}`, 'PUT', { enabled: true, words });
  assert.equal(r.statusCode, 200, r.body);
  const settle = async () => { for (let i = 0; i < 3; i++) await f.safetyWorker.drain(); };
  const alerts = async (query = '') => (await f.req(parent, '/api/parent/alerts' + query)).json();
  return { ...f, parent, settle, alerts };
}

test('alerts are off by default; a child sees only that they are on, never the words', async () => {
  const f = await familyFixture();
  try {
    const parent = f.session(f.a.parentId), child = f.session(f.a.childId);
    assert.deepEqual((await f.req(parent, '/api/parent/safety')).json(), { unread: 0, children: [
      ...[f.a.childId, f.siblingId].sort().map(childId => ({ childId, enabled: false, words: [] }))] });
    assert.equal((await f.req(child, '/api/me')).json().safetyActive, false);
    assert.equal((await f.req(parent, '/api/me')).json().safetyActive, undefined);
    const put = await f.req(parent, `/api/parent/safety/${f.a.childId}`, 'PUT', { enabled: true, words: [WORD, ' Zorblax ', PHRASE] });
    assert.deepEqual(put.json(), { childId: f.a.childId, enabled: true, words: [WORD, PHRASE] });
    const me = await f.req(child, '/api/me');
    assert.equal(me.json().safetyActive, true);
    assert.doesNotMatch(me.body, new RegExp(WORD, 'i'));
    assert.equal((await f.req(f.session(f.siblingId), '/api/me')).json().safetyActive, false);
    for (const [words, why] of [[Array(201).fill(0).map((_, i) => 'w' + i + 'x'), 'too many'], [['a'], 'too short'],
      [['x'.repeat(61)], 'too long'], [['!!'], 'nothing to match'], [['ok\u0007'], 'control']] as const)
      assert.equal((await f.req(parent, `/api/parent/safety/${f.a.childId}`, 'PUT', { enabled: true, words })).statusCode, 400, why);
    assert.equal((await f.req(parent, `/api/parent/safety/${f.a.childId}`, 'PUT', { enabled: true, words: [], extra: 1 })).statusCode, 400);
    assert.equal((await f.req(parent, `/api/parent/safety/${f.a.parentId}`, 'PUT', { enabled: true, words: [] })).statusCode, 404);
  } finally { await f.close(); }
});

test('a live message in a chat the child may read raises one word alert; others do not', async () => {
  const f = await armed();
  try {
    await f.incoming(granted, TEXT, { id: 'HIT' });
    await f.incoming(ungranted, TEXT, { id: 'NOTGRANTED' });
    await f.incoming(granted, 'nothing to see here', { id: 'MISS' });
    await f.incoming(granted, 'the zorblaxes are not whole words', { id: 'PARTIAL' });
    await f.incoming(granted, 'Quindle   MOPE as a phrase', { id: 'PHRASE' });
    await f.incoming(granted, 'zorblax in a history import', { id: 'HISTORY', history: { requestId: 'r' } });
    await f.incoming(granted, 'an old zorblax from before', { id: 'OLD', time: Date.now() - 3600_000 });
    await f.incoming(granted, '', { id: 'POLL', kind: 'poll', poll: { options: ['yes', 'zorblax', 'no'] }, text: 'Synthetic poll?' });
    await f.incoming(granted, 'caption with zorblax', { id: 'CAPTION', kind: 'image', bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]), mime: 'image/jpeg' });
    await f.settle();
    const { items, cursor } = await f.alerts();
    assert.equal(cursor, null);
    assert.deepEqual(items.map((i: any) => [i.messageId, i.kind, i.words]).sort(),
      [['CAPTION', 'word', [WORD]], ['HIT', 'word', [WORD]], ['PHRASE', 'word', [PHRASE]], ['POLL', 'word', [WORD]]]);
    const hit = items.find((i: any) => i.messageId === 'HIT');
    assert.equal(hit.childId, f.a.childId); assert.equal(hit.groupId, granted); assert.equal(hit.read, false);
    assert.equal(hit.groupTitle, 'המשפחה שלנו'); assert.equal(hit.message.text, TEXT);
    assert.equal((await f.req(f.parent, '/api/parent/safety')).json().unread, 4);
    assert.deepEqual((await f.req(f.parent, '/api/parent/alerts/read', 'POST', { ids: [hit.id, hit.id] })).json(), { unread: 3 });
    assert.equal((await f.alerts('?kind=shown')).items.length, 0);
    // The sibling shares a chat but has alerts off: nothing for the sibling.
    await f.incoming(shared, TEXT, { id: 'SHARED' });
    await f.settle();
    assert.deepEqual((await f.alerts()).items.filter((i: any) => i.messageId === 'SHARED').map((i: any) => i.childId), [f.a.childId]);
  } finally { await f.close(); }
});

test('the child\'s own outgoing message is checked as well', async () => {
  const f = await armed();
  try {
    const child = f.session(f.a.childId);
    const sent = await f.req(child, `/api/groups/${enc(granted)}/messages`, 'POST', { clientId: randomUUID(), text: 'I said zorblax' });
    assert.equal(sent.statusCode, 200, sent.body);
    await f.settle();
    const items = (await f.alerts()).items;
    assert.equal(items.length, 1); assert.equal(items[0].message.fromMe, true);
  } finally { await f.close(); }
});

test('an edit checks again and a deletion removes the findings', async () => {
  const f = await armed();
  try {
    await f.incoming(granted, 'clean text', { id: 'E1' });
    await f.settle();
    assert.equal((await f.alerts()).items.length, 0);
    f.service.update(f.a.familyId, granted, 'E1', { text: 'now with zorblax', edited: true });
    await f.settle();
    let items = (await f.alerts()).items;
    assert.deepEqual(items.map((i: any) => [i.messageId, i.message.text]), [['E1', 'now with zorblax']]);
    // The live message is read from the store: a later edit shows at once, and removes the alert.
    f.service.update(f.a.familyId, granted, 'E1', { text: 'clean again', edited: true });
    await f.settle();
    assert.equal((await f.alerts()).items.length, 0);
    await f.incoming(granted, TEXT, { id: 'D1' });
    await f.req(f.session(f.a.childId), `/api/groups/${enc(granted)}/messages/D1/show-parent`, 'POST', {});
    await f.settle();
    assert.equal((await f.alerts()).items.length, 2);
    f.service.update(f.a.familyId, granted, 'D1', { deleted: true });
    items = (await f.alerts()).items;
    assert.equal(items.length, 0);
    assert.equal(f.store.all('SELECT 1 FROM safety_findings').length, 0);
  } finally { await f.close(); }
});

test('access is checked again when the finding is written: a revoked chat raises nothing', async () => {
  const f = await armed();
  try {
    await f.incoming(granted, TEXT, { id: 'R1' });
    assert.equal(f.store.safetyQueue.refresh(), 1);
    await f.service.grant(f.a.familyId, f.a.childId, granted, false);
    await f.settle();
    assert.equal((await f.alerts()).items.length, 0);
    assert.equal(f.store.safetyQueue.refresh(), 0);
    // A paused child is not checked either.
    const access = f.store.childAccess(f.a.familyId, f.a.childId);
    f.store.setChildAccess(f.a.familyId, f.a.childId, true, access.revision);
    await f.incoming(shared, TEXT, { id: 'R2' });
    await f.settle();
    assert.equal((await f.alerts()).items.length, 0);
  } finally { await f.close(); }
});

test('turning alerts off stops new findings; turning them on again starts a new moment', async () => {
  const f = await armed();
  try {
    await f.req(f.parent, `/api/parent/safety/${f.a.childId}`, 'PUT', { enabled: false, words: [WORD] });
    await f.incoming(granted, TEXT, { id: 'OFF1' });
    await f.settle();
    assert.equal((await f.alerts()).items.length, 0);
    const before = Date.now();
    await new Promise(r => setTimeout(r, 5));
    await f.req(f.parent, `/api/parent/safety/${f.a.childId}`, 'PUT', { enabled: true, words: [WORD] });
    f.service.update(f.a.familyId, granted, 'OFF1', { text: 'edited zorblax', edited: true });
    await f.incoming(granted, TEXT, { id: 'ON1' });
    await f.settle();
    // OFF1 was sent before alerts were turned on again; only ON1 counts.
    assert.deepEqual((await f.alerts()).items.map((i: any) => i.messageId), ['ON1']);
    assert.ok(f.store.safety.settings(f.a.familyId, f.a.childId).since! > before);
  } finally { await f.close(); }
});

test('show my parent: child only, readable chats only, idempotent, and only parents hear of it', async () => {
  const f = await familyFixture();
  try {
    const parent = f.session(f.a.parentId), child = f.session(f.a.childId);
    await f.incoming(granted, 'synthetic text', { id: 'S1' });
    await f.incoming(ungranted, 'synthetic text', { id: 'S2' });
    const show = (s: any, g: string, id: string) => f.req(s, `/api/groups/${enc(g)}/messages/${id}/show-parent`, 'POST', {});
    assert.equal((await show(parent, granted, 'S1')).json().error, 'CHILD_ONLY');
    assert.equal((await show(child, ungranted, 'S2')).statusCode, 404);
    assert.equal((await show(child, granted, 'missing')).statusCode, 404);
    assert.equal((await show(f.session(f.b.childId), granted, 'S1')).statusCode, 404);
    const events: string[] = [];
    f.service.listeners.add((_f, _g, type) => { events.push(type); });
    assert.deepEqual((await show(child, granted, 'S1')).json(), { ok: true });
    assert.deepEqual((await show(child, granted, 'S1')).json(), { ok: true });
    assert.deepEqual(events, ['alerts']);
    const items = (await f.req(parent, '/api/parent/alerts?kind=shown')).json().items;
    assert.equal(items.length, 1); assert.equal(items[0].words, undefined); assert.equal(items[0].kind, 'shown');
    assert.equal((await f.req(parent, '/api/parent/alerts?kind=word')).json().items.length, 0);
    // Revoked: the child can no longer show it.
    await f.service.grant(f.a.familyId, f.a.childId, granted, false);
    assert.equal((await show(child, granted, 'S1')).statusCode, 404);
  } finally { await f.close(); }
});

test('SSE alerts go to parents only and carry nothing', async () => {
  const f = await familyFixture();
  try {
    await f.app.ready();
    const parent = f.session(f.a.parentId), child = f.session(f.a.childId);
    const base = f.service.listeners.size;
    const open = [parent, child].map(s => f.app.inject({ url: '/api/events', headers: { cookie: 'sid=' + s.sid } }));
    for (let i = 0; i < 200 && f.service.listeners.size < base + 2; i++) await new Promise(r => setImmediate(r));
    f.service.notify(f.a.familyId, undefined, 'alerts');
    for (const s of [parent, child]) f.store.run('DELETE FROM sessions WHERE id=?', (await import('../src/crypto.js')).hash(s.sid));
    f.service.notify(f.a.familyId, undefined, 'usage');
    const [p, c] = (await Promise.all(open)).map(r => r.body);
    assert.match(p, /event: alerts\ndata: \{\}\n/);
    assert.doesNotMatch(c, /alerts/);
    assert.doesNotMatch(c, /reason/);
  } finally { await f.close(); }
});

test('alerts page with a cursor, newest first', async () => {
  const f = await armed();
  try {
    const start = Date.now() + 10;
    for (let i = 0; i < 35; i++) await f.incoming(granted, TEXT, { id: 'P' + String(i).padStart(2, '0'), time: start + i });
    await f.settle();
    const first = await f.alerts();
    assert.equal(first.items.length, 30); assert.equal(first.items[0].messageId, 'P34');
    const second = await f.alerts('?cursor=' + first.cursor);
    assert.deepEqual(second.items.map((i: any) => i.messageId), ['P04', 'P03', 'P02', 'P01', 'P00']);
    assert.equal(second.cursor, null);
    assert.equal((await f.req(f.parent, '/api/parent/alerts?cursor=nope')).json().error, 'BAD_CURSOR');
    assert.equal((await f.req(f.parent, '/api/parent/alerts?kind=other')).statusCode, 400);
  } finally { await f.close(); }
});

test('deleting a child removes its findings and settings; the sibling\'s stay', async () => {
  const f = await armed();
  try {
    await f.req(f.parent, `/api/parent/safety/${f.siblingId}`, 'PUT', { enabled: true, words: [WORD] });
    await f.incoming(shared, TEXT, { id: 'BOTH' });
    await f.settle();
    assert.equal((await f.alerts()).items.length, 2);
    await f.req(f.parent, `/api/parent/children/${f.a.childId}`, 'DELETE', { password: 'synthetic parent' });
    assert.deepEqual((await f.alerts()).items.map((i: any) => i.childId), [f.siblingId]);
    assert.equal(f.store.all('SELECT 1 FROM safety_settings WHERE child_id=?', f.a.childId).length, 0);
    assert.ok(f.store.getMessage(f.a.familyId, shared, 'BOTH'));
  } finally { await f.close(); }
});

test('findings go with their chat and their family', async () => {
  const f = await armed();
  try {
    await f.incoming(granted, TEXT, { id: 'G1' });
    await f.settle();
    assert.equal(f.store.all('SELECT 1 FROM safety_findings').length, 1);
    f.store.purgeGroup(f.a.familyId, granted);
    assert.equal(f.store.all('SELECT 1 FROM safety_findings').length, 0);
    await f.incoming(shared, TEXT, { id: 'G2' });
    await f.settle();
    assert.equal(f.store.all('SELECT 1 FROM safety_findings').length, 1);
    assert.deepEqual((await f.req(f.parent, '/api/parent/family', 'DELETE', { password: 'synthetic parent' })).json(), { ok: true });
    for (const table of ['safety_findings', 'safety_settings', 'safety_queue'])
      assert.equal(f.store.all(`SELECT 1 FROM ${table}`).length, 0, table);
  } finally { await f.close(); }
});

test('the queue survives a restart and finishes the work', async () => {
  const f = await armed();
  const { dir, config } = f;
  await f.safetyWorker.stop();
  await f.incoming(granted, TEXT, { id: 'RESTART' });
  assert.equal(await f.safetyWorker.pass(), 0, 'a stopped worker takes no work');
  assert.equal(f.store.safetyQueue.refresh(), 1);
  await f.app.close(); f.store.close();
  const again = await familyFixture({ dir, masterKey: config.masterKey });
  try {
    for (let i = 0; i < 3; i++) await again.safetyWorker.drain();
    const items = (await again.req(again.session(again.a.parentId), '/api/parent/alerts')).json().items;
    assert.deepEqual(items.map((i: any) => [i.messageId, i.words]), [['RESTART', [WORD]]]);
    assert.equal(again.store.safetyQueue.refresh(), 0);
  } finally { await again.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('a failing check is retried with a wait, then dropped; delivery never waits or fails', async () => {
  const f = await armed();
  try {
    await f.safetyWorker.stop();
    let now = Date.now(), calls = 0;
    const failing: SafetyDetector = { kind: 'word', detect() { calls++; throw new Error('synthetic failure zorblax'); } };
    const worker = new SafetyWorker(f.store, f.store.safety, f.store.safetyQueue, [failing], () => {}, { batch: 8, pollMs: 60_000, clock: () => now });
    const t = Date.now();
    await f.incoming(granted, TEXT, { id: 'FAIL1' });
    assert.ok(Date.now() - t < 1000);
    assert.ok(f.store.getMessage(f.a.familyId, granted, 'FAIL1'));
    for (let i = 0; i < 10; i++) { await worker.pass(); now += 3_600_000; }
    assert.equal(calls, 6);
    assert.equal(f.store.safetyQueue.refresh(), 0);
    const report = await f.store.diagnostics.report(f.a.familyId);
    assert.deepEqual(report.recentErrors.map(e => e.code).slice(0, 2), ['SAFETY_CHECK_DROPPED', 'SAFETY_CHECK_FAILED']);
    assert.doesNotMatch(JSON.stringify(report), /zorblax|synthetic failure/i);
    // A full queue skips new work; the message is still delivered.
    const full = new SafetyQueue(f.store, { queueRows: 0, attempts: 6, retryBaseMs: 1, retryMaxMs: 1 });
    assert.equal(full.add(f.a.familyId, granted, 'FAIL1'), false);
    (f.store as any).safetyQueue = full;
    await f.incoming(granted, TEXT, { id: 'FULL1' });
    assert.ok(f.store.getMessage(f.a.familyId, granted, 'FULL1'));
    assert.equal(f.store.all("SELECT 1 FROM safety_queue WHERE message_id='FULL1'").length, 0);
  } finally { await f.close(); }
});

test('no words or content reach logs, diagnostics or the database in plain text', async () => {
  const written: string[] = [];
  const write = process.stderr.write, out = process.stdout.write;
  process.stderr.write = ((chunk: any, ...rest: any[]) => { written.push(String(chunk)); return write.call(process.stderr, chunk, ...rest); }) as any;
  process.stdout.write = ((chunk: any, ...rest: any[]) => { written.push(String(chunk)); return out.call(process.stdout, chunk, ...rest); }) as any;
  const f = await armed();
  try {
    await f.incoming(granted, TEXT, { id: 'PRIV1' });
    await f.req(f.session(f.a.childId), `/api/groups/${enc(granted)}/messages/PRIV1/show-parent`, 'POST', {});
    await f.settle();
    await f.alerts();
    // A failing request too.
    await f.req(f.parent, `/api/parent/safety/${f.a.childId}`, 'PUT', { enabled: true, words: ['zorblax\u0007'] });
    f.store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const report = JSON.stringify(await f.store.diagnostics.report(f.a.familyId));
    for (const secret of [WORD, 'quindle', 'synthetic note']) {
      assert.doesNotMatch(report, new RegExp(secret, 'i'));
      assert.doesNotMatch(written.join(''), new RegExp(secret, 'i'));
      for (const name of readdirSync(f.dir).filter(n => n.startsWith('app.sqlite')))
        assert.equal(readFileSync(join(f.dir, name)).includes(Buffer.from(secret)), false, `${secret} in ${name}`);
    }
  } finally {
    process.stderr.write = write; process.stdout.write = out;
    await f.close();
  }
});

test('the database schema version is unchanged: an older release still opens it', async () => {
  const f = await armed();
  try {
    assert.equal(DATABASE_SCHEMA, 6);
    assert.equal(f.store.one('SELECT version FROM schema_version').version, 6);
    for (const table of ['safety_settings', 'safety_queue', 'safety_findings'])
      assert.ok(f.store.one("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", table), table);
  } finally { await f.close(); }
});
