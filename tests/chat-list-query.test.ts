import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { StatementSync } from 'node:sqlite';
import type { Config } from '../src/config.js';
import { Store } from '../src/store.js';
import { createApp } from '../src/server.js';
import { unreadCount } from '../src/chat-read-state.js';

// Synthetic family, chats and messages only. Never contacts WhatsApp.
let statements = 0;
for (const method of ['get', 'all', 'run', 'iterate'] as const) {
  const original = (StatementSync.prototype as any)[method];
  (StatementSync.prototype as any)[method] = function (...args: unknown[]) { statements++; return original.apply(this, args); };
}
const chatId = (i: number) => `1203630000${String(i).padStart(4, '0')}@g.us`;
async function fixture(chats: number) {
  const dir = mkdtempSync(join(tmpdir(), 'yahad-chat-list-'));
  const config: Config = { dataDir: dir, masterKey: randomBytes(32), connector: 'mock', realAllowed: false,
    host: '127.0.0.1', port: 3000, origin: 'http://localhost:3000', secureCookie: false,
    maxMedia: 1024 ** 2, maxStorage: 64 * 1024 ** 2, childIdleMs: 900000, sessionMs: 3600000, diagnosticsEnabled: false };
  const store = new Store(config);
  const family = await store.createFamily('Synthetic', { name: 'list-parent', password: 'synthetic parent' },
    { name: 'list-child', password: 'synthetic child' });
  const f = family.familyId;
  store.syncGroups(f, Array.from({ length: chats }, (_, i) => ({ id: chatId(i), title: `Synthetic chat ${i}` })));
  for (let i = 0; i < chats; i++) {
    if (i % 2 === 0) store.grant(f, family.childId, chatId(i), true);
    for (let n = 0; n < 5 + i; n++)
      store.putMessage(f, { id: `m${n}`, groupId: chatId(i), sender: 'Synthetic', fromMe: n === 3, time: 1700000000000 + i * 1000 + n,
        kind: 'text', text: `Synthetic ${i}/${n}`, status: 'sent', reactions: {}, ...(n === 4 ? { replyId: 'm0' } : {}) }, n % 3 === 0);
  }
  // Same latest time in two chats: ties are ordered by chat ID.
  store.putMessage(f, { id: 'tie', groupId: chatId(0), sender: 'Synthetic', fromMe: false, time: 1800000000000, kind: 'text', text: 'Synthetic tie', status: 'sent', reactions: {} });
  store.putMessage(f, { id: 'tie', groupId: chatId(1), sender: 'Synthetic', fromMe: false, time: 1800000000000, kind: 'text', text: 'Synthetic tie', status: 'sent', reactions: {} });
  // No connector: a provider catalogue would replace these synthetic chats.
  const { app, service } = await createApp(config, { store, boot: false });
  const session = (id: string) => store.createSession(store.user(store.one('SELECT * FROM users WHERE id=?', id)));
  const parent = session(family.parentId), child = session(family.childId);
  const list = async (s: typeof parent) => {
    const before = statements;
    const r = await app.inject({ url: '/api/groups', headers: { cookie: 'sid=' + s.sid } });
    assert.equal(r.statusCode, 200);
    return { body: r.json(), statements: statements - before };
  };
  /** The list as the previous per-chat implementation built it. */
  const reference = (s: typeof parent) => {
    const user = store.session(s.sid)!.user;
    return store.groups(f).filter(g => store.allowed(user, g.id)).map(g => {
      const m = store.messages(f, g.id, undefined, 1)[0];
      return { ...g, canRead: true, unreadCount: unreadCount(store, user, g.id), last: m ? service.public(f, m) : undefined };
    });
  };
  return { store, service, app, family, parent, child, list, reference,
    close: async () => { await app.close(); store.close(); rmSync(dir, { recursive: true, force: true }); } };
}

test('the chat list equals the per-chat policy result, unread counts included, for parent and child', async () => {
  const x = await fixture(12);
  try {
    for (const s of [x.parent, x.child]) {
      const { body } = await x.list(s);
      assert.deepEqual(body, JSON.parse(JSON.stringify(x.reference(s))));
      assert.ok(body.some((g: any) => g.unreadCount > 0));
    }
    assert.deepEqual((await x.list(x.parent)).body.slice(0, 2).map((g: any) => g.id), [chatId(0), chatId(1)]);
    // Revocation and pause take effect on the very next list.
    await x.service.grant(x.family.familyId, x.family.childId, chatId(0), false);
    assert.ok(!(await x.list(x.child)).body.some((g: any) => g.id === chatId(0)));
    x.store.setChildAccess(x.family.familyId, x.family.childId, true, 0);
    assert.equal((await x.app.inject({ url: '/api/groups', headers: { cookie: 'sid=' + x.child.sid } })).statusCode, 401);
  } finally { await x.close(); }
});

test('the chat list costs the same number of statements for 4 or 24 chats', async () => {
  const small = await fixture(4), large = await fixture(24);
  try {
    const costs = [];
    for (const x of [small, large]) for (const s of [x.parent, x.child]) { await x.list(s); costs.push((await x.list(s)).statements); }
    // None of these latest messages is a reply, so nothing is read per chat.
    const [smallParent, smallChild, largeParent, largeChild] = costs;
    assert.equal(largeParent, smallParent, JSON.stringify(costs));
    assert.equal(largeChild, smallChild, JSON.stringify(costs));
    assert.ok(smallParent <= 4 && smallChild <= 12, JSON.stringify(costs));
  } finally { await small.close(); await large.close(); }
});

test('update() skips unchanged messages and persists private receipts without notifying', async () => {
  const x = await fixture(1);
  try {
    const f = x.family.familyId, g = chatId(0);
    let notices = 0;
    x.service.listeners.add((family, group) => { if (family === f && group === g) notices++; });
    const changes = () => Number(x.store.one('SELECT total_changes() AS n').n);
    const before = changes();
    x.service.update(f, g, 'm3', { status: 'sent' });
    x.service.update(f, g, 'm3', { status: 'pending' });
    assert.equal(changes(), before, 'a repeated or lower status writes nothing');
    assert.equal(notices, 0);
    x.service.update(f, g, 'm3', { groupReceipts: { 'synthetic-member': 'delivered' } as any });
    assert.equal(changes(), before + 1, 'private receipts are persisted');
    assert.equal(notices, 0, 'without telling anyone');
    assert.deepEqual(x.store.getMessage(f, g, 'm3')?.groupReceipts, { 'synthetic-member': 'delivered' });
    x.service.update(f, g, 'm3', { status: 'read' });
    assert.equal(notices, 1, 'a visible change is announced');
    x.service.update(f, g, 'm3', { deleted: true });
    x.service.update(f, g, 'm3', { deleted: true });
    assert.equal(notices, 2, 'a repeated deletion is not');
  } finally { await x.close(); }
});
