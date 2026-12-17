import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import type { Config } from '../src/config.js';
import { createApp } from '../src/server.js';
import { MockConnector, mockGroups } from '../src/connectors/mock.js';
import type { Capabilities, ConnectorHooks } from '../src/connectors/types.js';

// Synthetic family and chat only. Never contacts WhatsApp.
const group = mockGroups[0].id;
class SilentPhone extends MockConnector {
  constructor(hooks: ConnectorHooks) { super(hooks); Object.assign(this.capabilities, { historyRequest: true } satisfies Partial<Capabilities>); }
  override async approved() {}
  historyAnchor() { return true; }
  // The phone accepts the request and never answers.
  override async history() { return 'synthetic-provider-request'; }
}

test('a history request that gets no answer times out by itself and is announced once, without polling', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_800_000_000_000 });
  const dir = mkdtempSync(join(tmpdir(), 'yahad-history-timer-'));
  const config: Config = { dataDir: dir, masterKey: randomBytes(32), connector: 'mock', realAllowed: false,
    host: '127.0.0.1', port: 3000, origin: 'http://localhost:3000', secureCookie: false,
    maxMedia: 1024 ** 2, maxStorage: 64 * 1024 ** 2, childIdleMs: 900000, sessionMs: 3600000, diagnosticsEnabled: false };
  const { app, store, service } = await createApp(config, { boot: false, factory: h => new SilentPhone(h) });
  try {
    const family = await store.createFamily('Synthetic', { name: 'history-parent', password: 'synthetic parent' });
    await service.connect(family.familyId);
    store.putMessage(family.familyId, { id: 'anchor', groupId: group, sender: 'Synthetic', fromMe: false, time: 1700000000000,
      kind: 'text', text: 'Synthetic anchor', status: 'sent', reactions: {} });
    const events: string[] = [];
    service.listeners.add((f, g, type) => { if (f === family.familyId && type === 'history') events.push(String(g)); });
    const status = await service.requestHistory(family.familyId, group);
    assert.equal(status.phase, 'waiting');
    assert.deepEqual(events, [group]);
    t.mock.timers.tick(44_000);
    assert.deepEqual(events, [group], 'nothing before the deadline');
    t.mock.timers.tick(2_000);
    assert.deepEqual(events, [group, group], 'the timeout is announced by the timer, not by a read');
    assert.equal(service.historyStatus(family.familyId, group).phase, 'timeout');
    t.mock.timers.tick(10 * 60_000);
    assert.deepEqual(events, [group, group], 'and only once');
  } finally {
    await app.close(); rmSync(dir, { recursive: true, force: true });
  }
});
