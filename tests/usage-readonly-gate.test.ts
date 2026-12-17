import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { Store, type Session } from '../src/store.js';
import { createApp } from '../src/server.js';
import type { Config } from '../src/config.js';

// Synthetic accounts and chats only. Never contacts WhatsApp.
async function fixture(start: number) {
  const dir = mkdtempSync(join(tmpdir(), 'yahad-usage-gate-'));
  const config: Config = { dataDir: dir, masterKey: randomBytes(32), connector: 'mock', realAllowed: false,
    host: '127.0.0.1', port: 3000, origin: 'http://localhost:3000', secureCookie: false,
    maxMedia: 1048576, maxStorage: 64 * 1048576, childIdleMs: 365 * 86400000, sessionMs: 365 * 86400000, diagnosticsEnabled: false };
  let now = start;
  const clock = () => now;
  let store = new Store(config, { usageClock: clock });
  const f = await store.createFamily('Synthetic', { name: 'gate-parent', password: 'synthetic parent' }, { name: 'gate-child', password: 'synthetic child' });
  const session = (s: Store, id: string): Session => {
    const created = s.createSession(s.user(s.one('SELECT * FROM users WHERE id=?', id)));
    return s.session(created.sid)!;
  };
  return { config, f, session, get store() { return store; }, get now() { return now; },
    advance: (ms: number) => { now += ms; }, at: (value: number) => { now = value; },
    restart: () => { store.close(); store = new Store(config, { usageClock: clock }); },
    close: () => { store.close(); rmSync(dir, { recursive: true, force: true }); } };
}

/** One deterministic household day. `gate` decides whether the read-only check runs
 * between every step; billing must not depend on how often content was requested. */
async function scenario(gate: boolean) {
  const x = await fixture(Date.parse('2026-03-10T23:40:00Z'));
  const tryGate = (s: Session) => { if (!gate) return; try { x.store.usage.require(s); } catch { /* denial is not billing */ } };
  try {
    const c = x.f.childId, fam = x.f.familyId;
    x.store.usage.setTimezone(fam, 'UTC');
    let a = x.session(x.store, c), b = x.session(x.store, c);
    const ta = x.store.usage.open(a).tab, tb = x.store.usage.open(b).tab;
    x.store.usage.setPolicy(fam, c, 30);
    x.store.usage.bonus(fam, c, randomUUID(), '2026-03-10', 1);
    let sa = 0, sb = 0;
    // Two tabs overlapping across midnight, with gate checks every second.
    for (let i = 0; i < 1500; i++) {
      if (i % 5 === 0) x.store.usage.heartbeat(a, ta, ++sa, true);
      if (i % 7 === 0 && i < 900) x.store.usage.heartbeat(b, tb, ++sb, i % 3 !== 0);
      tryGate(a); tryGate(b);
      x.advance(1000);
    }
    // A forward clock jump only bills up to the last lease expiry.
    x.advance(2 * 3600_000); tryGate(a);
    x.store.usage.heartbeat(a, ta, ++sa, true); tryGate(a);
    // Exhaust the allowance mid-stream: the gate denies, totals stop at the cap.
    for (let i = 0; i < 2400; i++) { if (i % 5 === 0) x.store.usage.heartbeat(a, ta, ++sa, true); tryGate(a); x.advance(1000); }
    // A process restart settles the bounded tail and revokes every lease.
    x.restart();
    a = x.session(x.store, c); b = x.session(x.store, c);
    tryGate(a);
    const t2 = x.store.usage.open(a).tab; let s2 = 0;
    x.store.usage.bonus(fam, c, randomUUID(), x.store.usage.status(fam, c).day, 5);
    for (let i = 0; i < 400; i++) { if (i % 5 === 0) x.store.usage.heartbeat(a, t2, ++s2, true); tryGate(a); x.advance(1000); }
    // A backward clock jump fails closed for the gate and never bills.
    x.advance(-60_000);
    if (gate) assert.throws(() => x.store.usage.require(a), /USAGE_CLOCK/);
    x.advance(120_000);
    x.store.usage.heartbeat(a, t2, ++s2, false); tryGate(a);
    x.advance(30_000);
    x.store.usage.status(fam, c);
    return x.store.all('SELECT day,used_ms,bonus_ms FROM usage_days WHERE child_id=? ORDER BY day', c)
      .map(r => ({ day: r.day, used: r.used_ms, bonus: r.bonus_ms }));
  } finally { x.close(); }
}

// Totals recorded from the settling gate (before it became read-only), same scenario.
const expected = [
  { day: '2026-03-10', used: 1200000, bonus: 60000 },
  { day: '2026-03-11', used: 2100000, bonus: 300000 },
];

test('usage totals are identical whether or not the read-only gate runs, across midnight, clock jumps, exhaustion and restart', async () => {
  const withGate = await scenario(true), without = await scenario(false);
  assert.deepEqual(withGate, without);
  assert.deepEqual(withGate, expected);
});

test('the authorization gate never writes: no row changes and no WAL growth across content GETs', async () => {
  const x = await fixture(Date.now());
  try {
    const fam = x.f.familyId, c = x.f.childId, g = '120363009@g.us';
    x.store.syncGroups(fam, [{ id: g, title: 'Synthetic gate chat' }]);
    x.store.grant(fam, c, g, true);
    x.store.putMessage(fam, { id: 'm1', groupId: g, sender: 'Synthetic', fromMe: false, time: 1, kind: 'text', text: 'Synthetic', status: 'sent', reactions: {} });
    x.store.usage.setTimezone(fam, 'UTC');
    x.store.usage.setPolicy(fam, c, 60);
    const { app } = await createApp(x.config, { store: x.store, boot: false });
    try {
      const s = x.session(x.store, c);
      const headers = { cookie: 'sid=' + s.sid, origin: x.config.origin, 'x-csrf-token': s.csrf };
      const tab = (await app.inject({ url: '/api/usage/open', method: 'POST', payload: {}, headers })).json().tab;
      assert.equal((await app.inject({ url: '/api/usage/heartbeat', method: 'POST', payload: { tab, seq: 1, active: true }, headers })).statusCode, 200);
      const changes = () => Number(x.store.one('SELECT total_changes() AS n').n);
      const before = changes();
      for (const url of ['/api/groups', `/api/groups/${g}/messages`, `/api/groups/${g}/history`, '/api/groups']) {
        x.advance(1000);
        const r = await app.inject({ url, headers });
        assert.equal(r.statusCode, 200, url);
      }
      assert.equal(changes(), before, 'content GETs settle nothing');
      // Billing is still exact once the next heartbeat settles.
      const used = x.store.usage.heartbeat(s, tab, 2, true).usedMs;
      assert.equal(used, 4000);
      // Quota exhausted between two requests: the gate denies without writing.
      x.store.usage.setPolicy(fam, c, 0);
      assert.equal((await app.inject({ url: '/api/groups', headers })).json().error, 'USAGE_EXHAUSTED');
    } finally { await app.close(); }
  } finally { x.close(); }
});
