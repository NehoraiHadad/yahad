// Synthetic server-core benchmark: statements, WAL bytes and p50 latency per GET.
// Never contacts WhatsApp; every chat, title and message here is generated.
// Run: node --import tsx scripts/bench-server-core.ts [chats=20] [messagesPerChat=1000]
import { mkdtempSync, rmSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { StatementSync } from 'node:sqlite';
import { performance } from 'node:perf_hooks';
import type { Config } from '../src/config.js';
import { Store } from '../src/store.js';
import { createApp } from '../src/server.js';

const chats = Number(process.argv[2] || 20), perChat = Number(process.argv[3] || 1000);
let statements = 0;
for (const method of ['get', 'all', 'run', 'iterate'] as const) {
  const original = (StatementSync.prototype as any)[method];
  (StatementSync.prototype as any)[method] = function (...args: unknown[]) { statements++; return original.apply(this, args); };
}
const dir = mkdtempSync(join(tmpdir(), 'yahad-bench-'));
const config: Config = { dataDir: dir, masterKey: randomBytes(32), connector: 'mock', realAllowed: false,
  host: '127.0.0.1', port: 3000, origin: 'http://localhost:3000', secureCookie: false,
  maxMedia: 1024 ** 2, maxStorage: 64 * 1024 ** 2, childIdleMs: 3600000, sessionMs: 3600000, diagnosticsEnabled: false };
const store = new Store(config);
const family = await store.createFamily('Bench', { name: 'bench-parent', password: 'synthetic password' },
  { name: 'bench-child', password: 'synthetic password' });
const f = family.familyId;
const groups = Array.from({ length: chats }, (_, i) => ({ id: `1203630000000${String(i).padStart(5, '0')}@g.us`, title: `Synthetic chat ${i}` }));
store.syncGroups(f, groups);
const start = Date.now() - perChat * 60000;
store.tx(() => {
  for (const g of groups) {
    store.grant(f, family.childId, g.id, true);
    for (let i = 0; i < perChat; i++)
      store.putMessage(f, { id: `M${i}`, groupId: g.id, sender: 'Synthetic', fromMe: false, time: start + i * 60000,
        kind: 'text', text: `Synthetic message ${i}`, status: 'sent', reactions: {} }, i >= perChat - 3);
  }
});
const created: any = await createApp(config, { store, boot: false });
const { app, service } = created;
await app.ready();
const session = (id: string) => store.createSession(store.user(store.one('SELECT * FROM users WHERE id=?', id)));
const parent = session(family.parentId), child = session(family.childId);
const headers = (s: typeof parent) => ({ cookie: 'sid=' + s.sid, 'x-csrf-token': s.csrf, origin: config.origin });
store.usage.setTimezone(f, 'UTC');
store.usage.setPolicy(f, family.childId, 600);
const tab = (await app.inject({ url: '/api/usage/open', method: 'POST', payload: {}, headers: headers(child) })).json().tab;
let seq = 0;
const beat = async () => {
  const r = await app.inject({ url: '/api/usage/heartbeat', method: 'POST', payload: { tab, seq: ++seq, active: true }, headers: headers(child) });
  if (r.statusCode !== 200) throw new Error('heartbeat ' + r.statusCode);
};
const wal = join(dir, 'app.sqlite-wal');
const walBytes = () => existsSync(wal) ? statSync(wal).size : 0;
async function measure(label: string, s: typeof parent, url: string, n = 40) {
  await beat();
  const warm = await app.inject({ url, headers: headers(s) });
  if (warm.statusCode !== 200) throw new Error(label + ' ' + warm.statusCode + ' ' + warm.body);
  store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const changesBefore = Number(store.one('SELECT total_changes() AS n').n);
  const before = statements, walBefore = walBytes(), times: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = performance.now();
    const r = await app.inject({ url, headers: headers(s) });
    times.push(performance.now() - t);
    if (r.statusCode !== 200) throw new Error(label + ' ' + r.statusCode);
  }
  const rowsChanged = Number(store.one('SELECT total_changes() AS n').n) - changesBefore;
  times.sort((a, b) => a - b);
  return { label, statements: Math.round((statements - before - 1) / n), walBytesPerGet: Math.round((walBytes() - walBefore) / n),
    rowsChangedPerGet: +(rowsChanged / n).toFixed(2), p50ms: +times[Math.floor(n / 2)].toFixed(2) };
}
const g = groups[0].id;
const results = [
  await measure('child GET /api/groups', child, '/api/groups'),
  await measure('parent GET /api/groups', parent, '/api/groups'),
  await measure('child GET messages', child, `/api/groups/${g}/messages`),
  await measure('parent GET messages', parent, `/api/groups/${g}/messages`),
];
// An unchanged provider catalogue reloaded (WAHA does this every minute).
store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
const reloadChanges = Number(store.one('SELECT total_changes() AS n').n), reloadWal = walBytes();
for (let i = 0; i < 10; i++) store.syncGroups(f, groups);
const catalogReload = { rowsWrittenPerReload: (Number(store.one('SELECT total_changes() AS n').n) - reloadChanges) / 10,
  walBytesPerReload: Math.round((walBytes() - reloadWal) / 10) };
// Ingest: one live incoming message through the service, as a connector delivers it.
// Word alerts (when this build has them) are measured off, then on for one child with a
// 200-word list; the background check is timed separately, since delivery never waits for it.
async function ingest(label: string, n = 400) {
  store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const before = statements, walBefore = walBytes(), times: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = performance.now();
    await service.ingest(f, { id: `I-${label.length}-${i}`, groupId: g, sender: 'Synthetic', fromMe: false,
      time: Date.now(), kind: 'text', text: `Synthetic incoming message ${i} with a few ordinary words in it` });
    times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  return { label, statements: Math.round((statements - before) / n), walBytesPerGet: Math.round((walBytes() - walBefore) / n),
    rowsChangedPerGet: NaN, p50ms: +times[Math.floor(n / 2)].toFixed(3) };
}
results.push(await ingest('ingest, alerts off'));
const safety = (store as any).safety;
let check: { messages: number; msPerMessage: number; statementsPerMessage: number } | undefined;
if (safety && created.safetyWorker) {
  // Stop the app's own worker; a fresh one, never started, is timed by hand below.
  await created.safetyWorker.stop();
  const { SafetyWorker } = await import('../src/safety/worker.js');
  const { WordListDetector } = await import('../src/safety/lexicon.js');
  const worker = new SafetyWorker(store, safety, (store as any).safetyQueue, [new WordListDetector()], () => {},
    { batch: 32, pollMs: 60_000, clock: Date.now });
  safety.save(f, family.childId, true, Array.from({ length: 200 }, (_, i) => `synthword${i}`));
  results.push(await ingest('ingest, alerts on'));
  const queued = Number(store.one('SELECT count(*) AS n FROM safety_queue').n), before = statements, t = performance.now();
  while (await worker.pass() > 0);
  check = { messages: queued, msPerMessage: +((performance.now() - t) / queued).toFixed(3),
    statementsPerMessage: Math.round((statements - before) / queued) };
}
console.table(results);
console.log(JSON.stringify({ chats, perChat, results, catalogReload, check }));
await app.close();
store.close();
rmSync(dir, { recursive: true, force: true });
void randomUUID;
