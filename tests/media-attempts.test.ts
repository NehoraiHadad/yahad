import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { Config } from '../src/config.js';
import { createApp } from '../src/server.js';
import { MockConnector, mockGroups } from '../src/connectors/mock.js';
import { MediaUnavailable } from '../src/connectors/media-failure.js';
import { MEDIA_RETRY_BASE_MS, MEDIA_RETRY_MAX_MS, transientDelay } from '../src/media-attempts.js';
import type { Incoming } from '../src/connectors/types.js';

// Synthetic family, chat and media only. Never contacts WhatsApp.
class Quiet extends MockConnector { override async approved() {} }
const group = mockGroups[0].id;
const jpeg = readFileSync('fixtures/garden.jpg');
async function fixture(limits: { maxMedia?: number; maxStorage?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'yahad-media-attempts-'));
  const config: Config = { dataDir: dir, masterKey: randomBytes(32), connector: 'mock', realAllowed: false,
    host: '127.0.0.1', port: 3000, origin: 'http://localhost:3000', secureCookie: false,
    maxMedia: limits.maxMedia ?? 1024 ** 2, maxStorage: limits.maxStorage ?? 64 * 1024 ** 2, childIdleMs: 900000, sessionMs: 3600000,
    diagnosticsEnabled: false };
  const { app, store, service } = await createApp(config, { boot: false, factory: h => new Quiet(h) });
  const family = await store.createFamily('Synthetic', { name: 'media-parent', password: 'synthetic parent' });
  await service.connect(family.familyId);
  const f = family.familyId;
  let notices = 0;
  service.listeners.add((family, g) => { if (family === f && g === group) notices++; });
  let downloads = 0;
  const image = (id: string, download: () => Promise<Buffer>): Incoming => ({ id, groupId: group, sender: 'Synthetic', fromMe: false,
    time: 1700000000000, kind: 'image', text: 'Synthetic caption', mime: 'image/jpeg', download: async () => { downloads++; return download(); } });
  const row = (id: string) => store.one('SELECT body FROM messages WHERE family_id=? AND group_id=? AND id=?', f, group, id)?.body as Uint8Array;
  const attempt = (id: string) => store.one('SELECT outcome,failures,next_at,size FROM media_attempts WHERE family_id=? AND group_id=? AND message_id=?', f, group, id);
  const changes = () => Number(store.one('SELECT total_changes() AS n').n);
  return { dir, config, app, store, service, f, image, row, attempt, changes,
    get notices() { return notices; }, get downloads() { return downloads; },
    close: async () => { await app.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('backoff is one prompt retry, then doubling from a minute, capped at six hours', () => {
  assert.deepEqual([1, 2, 3, 4].map(transientDelay), [0, MEDIA_RETRY_BASE_MS, 2 * MEDIA_RETRY_BASE_MS, 4 * MEDIA_RETRY_BASE_MS]);
  assert.equal(transientDelay(40), MEDIA_RETRY_MAX_MS);
  assert.equal(transientDelay(10_000), MEDIA_RETRY_MAX_MS);
});

test('a transient failure is retried after backoff without rewriting or notifying, then recovers once', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  const x = await fixture();
  try {
    const failing = x.image('flaky', async () => { throw new Error('synthetic network failure'); });
    await x.service.ingest(x.f, failing);
    assert.equal(x.downloads, 1); assert.equal(x.notices, 1, 'the new message is announced once');
    assert.deepEqual({ ...x.attempt('flaky') }, { outcome: 'transient', failures: 1, next_at: 1_800_000_000_000, size: null });
    const stored = Buffer.from(x.row('flaky'));
    await x.service.ingest(x.f, failing);
    assert.equal(x.downloads, 2, 'one prompt retry');
    assert.equal(x.attempt('flaky').failures, 2);
    for (let i = 0; i < 10; i++) {
      const before = x.changes();
      await x.service.ingest(x.f, failing);
      assert.equal(x.changes(), before, 'a tick inside the backoff writes nothing');
    }
    assert.equal(x.downloads, 2);
    assert.deepEqual(Buffer.from(x.row('flaky')), stored, 'the message is never rewritten for a failed retry');
    assert.equal(x.notices, 1, 'and nobody is notified');
    t.mock.timers.tick(MEDIA_RETRY_BASE_MS);
    await x.service.ingest(x.f, x.image('flaky', async () => jpeg));
    assert.equal(x.downloads, 3);
    assert.ok(x.store.getMessage(x.f, group, 'flaky')?.mediaId, 'recovered media is stored');
    assert.equal(x.attempt('flaky'), undefined, 'and the outcome is cleared');
    assert.equal(x.notices, 2);
    await x.service.ingest(x.f, x.image('flaky', async () => jpeg));
    assert.equal(x.downloads, 3, 'stored media is never downloaded again');
  } finally { await x.close(); }
});

test('permanent outcomes (provider gone, too large) are never downloaded again', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 });
  const x = await fixture({ maxMedia: 1000 });
  try {
    await x.service.ingest(x.f, x.image('gone', async () => { throw new MediaUnavailable('gone'); }));
    await x.service.ingest(x.f, x.image('huge', async () => Buffer.alloc(5000, 1)));
    assert.equal(x.attempt('gone').outcome, 'permanent');
    assert.equal(x.attempt('huge').outcome, 'permanent');
    const before = x.changes(), notices = x.notices, downloads = x.downloads;
    t.mock.timers.tick(30 * 86400_000);
    for (const id of ['gone', 'huge']) await x.service.ingest(x.f, x.image(id, async () => jpeg));
    assert.equal(x.downloads, downloads); assert.equal(x.changes(), before); assert.equal(x.notices, notices);
    assert.equal(x.store.getMessage(x.f, group, 'gone')?.mediaId, undefined);
  } finally { await x.close(); }
});

test('a full store is retried only once space exists, then stores the media', async () => {
  const x = await fixture({ maxStorage: jpeg.length + 10 });
  try {
    await x.service.ingest(x.f, x.image('first', async () => jpeg));
    assert.ok(x.store.getMessage(x.f, group, 'first')?.mediaId);
    await x.service.ingest(x.f, x.image('second', async () => jpeg));
    assert.deepEqual({ ...x.attempt('second') }, { ...x.attempt('second'), outcome: 'full', size: jpeg.length });
    const downloads = x.downloads, before = x.changes();
    for (let i = 0; i < 5; i++) await x.service.ingest(x.f, x.image('second', async () => jpeg));
    assert.equal(x.downloads, downloads, 'no download while the store is still full');
    assert.equal(x.changes(), before);
    const first = x.store.getMessage(x.f, group, 'first')!;
    x.service.update(x.f, group, 'first', { deleted: true });
    assert.equal(x.store.getMessage(x.f, group, first.id)?.mediaId, undefined);
    await x.service.ingest(x.f, x.image('second', async () => jpeg));
    assert.equal(x.downloads, downloads + 1);
    assert.ok(x.store.getMessage(x.f, group, 'second')?.mediaId, 'retried once space exists');
    assert.equal(x.attempt('second'), undefined);
  } finally { await x.close(); }
});

test('a generic unsupported placeholder is upgraded when the provider now supplies text or media', async () => {
  const x = await fixture();
  try {
    for (const id of ['as-text', 'as-image', 'explained'])
      x.store.putMessage(x.f, { id, groupId: group, sender: 'Synthetic', fromMe: false, time: 1700000000000, kind: 'unsupported',
        text: 'סוג ההודעה אינו נתמך', status: 'sent', reactions: {}, ...(id === 'explained' ? { unsupportedReason: 'live-location' as const } : {}) });
    await x.service.ingest(x.f, { id: 'as-text', groupId: group, sender: 'Synthetic', fromMe: false, time: 1700000000000, kind: 'text', text: 'Synthetic now readable' });
    assert.deepEqual([x.store.getMessage(x.f, group, 'as-text')?.kind, x.store.getMessage(x.f, group, 'as-text')?.text], ['text', 'Synthetic now readable']);
    await x.service.ingest(x.f, x.image('as-image', async () => jpeg));
    const image = x.store.getMessage(x.f, group, 'as-image')!;
    assert.equal(image.kind, 'image'); assert.ok(image.mediaId);
    // A deliberate explanation is not a generic placeholder and is kept.
    await x.service.ingest(x.f, { id: 'explained', groupId: group, sender: 'Synthetic', fromMe: false, time: 1700000000000, kind: 'text', text: 'Synthetic' });
    assert.equal(x.store.getMessage(x.f, group, 'explained')?.kind, 'unsupported');
    // An upgrade whose download fails keeps the placeholder and writes only the outcome.
    x.store.putMessage(x.f, { id: 'pending-image', groupId: group, sender: 'Synthetic', fromMe: false, time: 1700000000000, kind: 'unsupported',
      text: 'סוג ההודעה אינו נתמך', status: 'sent', reactions: {} });
    const stored = Buffer.from(x.row('pending-image')), notices = x.notices;
    await x.service.ingest(x.f, x.image('pending-image', async () => { throw new MediaUnavailable('gone'); }));
    assert.deepEqual(Buffer.from(x.row('pending-image')), stored); assert.equal(x.notices, notices);
    assert.equal(x.attempt('pending-image').outcome, 'permanent');
  } finally { await x.close(); }
});

test('message content never reaches logs, attempt rows or diagnostics', async t => {
  const secret = 'SYNTHETIC-PRIVATE-' + randomBytes(6).toString('hex');
  const written: string[] = [];
  for (const stream of [process.stdout, process.stderr]) {
    const original = stream.write.bind(stream);
    t.mock.method(stream, 'write', (chunk: any, ...rest: any[]) => { written.push(String(chunk)); return original(chunk, ...rest); });
  }
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const)
    t.mock.method(console, method, (...args: unknown[]) => { written.push(args.map(String).join(' ')); });
  const x = await fixture({ maxStorage: 10 });
  try {
    const leaking = (id: string) => ({ ...x.image(id, async () => { throw new Error(secret); }), text: secret, filename: secret + '.jpg' });
    await x.service.ingest(x.f, leaking('one'));
    await x.service.ingest(x.f, leaking('one'));
    await x.service.ingest(x.f, { ...x.image('two', async () => jpeg), text: secret });
    await x.service.ingest(x.f, { ...x.image('three', async () => { throw new MediaUnavailable('gone'); }), text: secret });
    assert.ok(written.every(line => !line.includes(secret)), 'nothing logged carries content');
    assert.ok(!JSON.stringify(x.store.all('SELECT * FROM media_attempts')).includes(secret));
    assert.ok(!JSON.stringify(x.store.diagnostics.report(x.f)).includes(secret));
    for (const name of readdirSync(x.dir).filter(n => n.startsWith('app.sqlite')))
      assert.ok(!readFileSync(join(x.dir, name)).includes(secret), 'stored encrypted, never in clear');
  } finally { await x.close(); }
});
