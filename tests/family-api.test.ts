import { test } from 'node:test';
import assert from 'node:assert/strict';
import { familyFixture, granted, shared } from './helpers/family-fixture.js';
import { fitMentions } from '../src/mentions.js';

const childRoutes = (childId: string) => [
  ['POST', '/api/parent/direct-lookup', { phone: '+972 50-000-0001' }],
  ['POST', '/api/parent/direct-grant', { childId, phone: '+972 50-000-0001' }],
  ['DELETE', `/api/parent/children/${childId}`, { password: 'synthetic parent' }],
  ['GET', '/api/parent/storage', undefined],
  ['GET', '/api/parent/safety', undefined],
  ['PUT', `/api/parent/safety/${childId}`, { enabled: true, words: ['synthetic'] }],
  ['GET', '/api/parent/alerts', undefined],
  ['POST', '/api/parent/alerts/read', { ids: [] }],
] as const;

test('every new parent route refuses a child, a missing session and a foreign origin', async () => {
  const f = await familyFixture();
  try {
    const child = f.session(f.a.childId);
    for (const [method, url, body] of childRoutes(f.a.childId)) {
      const asChild = await f.req(child, url, method, body);
      assert.equal(asChild.statusCode, 403, url); assert.equal(asChild.json().error, 'PARENT_ONLY', url);
      assert.equal((await f.req(undefined, url, method, body)).statusCode, 401, url);
      assert.equal((await f.req(f.session(f.a.parentId), url, method, body, 'https://elsewhere.example')).json().error, 'ORIGIN_DENIED', url);
    }
    // Nothing changed for the child after all those attempts.
    assert.ok(f.store.one('SELECT 1 FROM users WHERE id=?', f.a.childId));
    assert.equal(f.store.all('SELECT 1 FROM grants WHERE family_id=?', f.a.familyId).length, 3);
  } finally { await f.close(); }
});

test('another family\'s parent cannot reach this family\'s children, settings or alerts', async () => {
  const f = await familyFixture();
  try {
    const other = f.session(f.b.parentId), mine = f.session(f.a.parentId);
    await f.service.connect(f.b.familyId);
    for (const [method, url, body] of [
      ['DELETE', `/api/parent/children/${f.a.childId}`, { password: 'synthetic parent' }],
      ['PUT', `/api/parent/safety/${f.a.childId}`, { enabled: true, words: ['synthetic'] }],
      ['POST', '/api/parent/direct-grant', { childId: f.a.childId, phone: '+972500000001' }],
    ] as const) assert.equal((await f.req(other, url, method, body)).statusCode, 404, url);
    assert.ok(f.store.one('SELECT 1 FROM users WHERE id=?', f.a.childId));
    assert.equal(f.store.safety.active(f.a.familyId, f.a.childId), false);
    // A shown finding of family A is invisible to B and cannot be marked read by B.
    await f.incoming(granted, 'synthetic hello', { id: 'SHOWN1' });
    assert.equal((await f.req(f.session(f.a.childId), `/api/groups/${encodeURIComponent(granted)}/messages/SHOWN1/show-parent`, 'POST', {})).statusCode, 200);
    const id = (await f.req(mine, '/api/parent/alerts')).json().items[0].id;
    assert.deepEqual((await f.req(other, '/api/parent/alerts')).json().items, []);
    assert.deepEqual((await f.req(other, '/api/parent/alerts/read', 'POST', { ids: [id] })).json(), { unread: 0 });
    assert.equal((await f.req(mine, '/api/parent/safety')).json().unread, 1);
    // B's overview of children never includes A's.
    assert.deepEqual((await f.req(other, '/api/parent/safety')).json().children.map((c: any) => c.childId), [f.b.childId]);
  } finally { await f.close(); }
});

test('a number lookup sends nothing, grants nothing and adds nothing', async () => {
  const f = await familyFixture();
  try {
    const parent = f.session(f.a.parentId);
    const before = { groups: f.store.groupIds(f.a.familyId), grants: f.store.all('SELECT * FROM grants ORDER BY user_id,group_id') };
    const found = await f.req(parent, '/api/parent/direct-lookup', 'POST', { phone: '+972 50-000-0001' });
    assert.deepEqual(found.json(), { exists: true, id: '972500000001@s.whatsapp.net', title: 'איש קשר לדוגמה 0001', known: false });
    assert.deepEqual((await f.req(parent, '/api/parent/direct-lookup', 'POST', { phone: '972500000010' })).json(), { exists: false });
    assert.deepEqual(f.store.groupIds(f.a.familyId), before.groups);
    assert.deepEqual(f.store.all('SELECT * FROM grants ORDER BY user_id,group_id'), before.grants);
    for (const phone of ['12', '972500000004; DROP', 'abc', '+'.repeat(3), '1'.repeat(16)])
      assert.equal((await f.req(parent, '/api/parent/direct-lookup', 'POST', { phone })).json().error, 'INVALID_INPUT', phone);
    assert.equal((await f.req(parent, '/api/parent/direct-lookup', 'POST', { phone: '972500000001', id: 'x@g.us' })).statusCode, 400);
    // Rate limited per family: 10 a minute, lookups and grants together.
    let limited;
    for (let i = 0; i < 12 && !limited; i++) {
      const r = await f.req(parent, '/api/parent/direct-lookup', 'POST', { phone: '972500000003' });
      if (r.statusCode === 429) limited = r.json().error;
    }
    assert.equal(limited, 'SEND_RATE_LIMIT');
  } finally { await f.close(); }
});

test('a lookup refuses cleanly when not connected or when the connector has no lookup', async () => {
  const f = await familyFixture();
  try {
    const parent = f.session(f.a.parentId);
    await f.service.connectors.get(f.a.familyId)!.stop();
    assert.equal((await f.req(parent, '/api/parent/direct-lookup', 'POST', { phone: '972500000001' })).json().error, 'NOT_CONNECTED');
    await f.service.connect(f.a.familyId);
    (f.service.connectors.get(f.a.familyId) as any).lookupDirect = undefined;
    assert.equal((await f.req(parent, '/api/parent/direct-lookup', 'POST', { phone: '972500000001' })).json().error, 'UNSUPPORTED');
    // A provider failure is reported as a failed WhatsApp read, without its message.
    (f.service.connectors.get(f.a.familyId) as any).lookupDirect = async () => { throw new Error('synthetic provider detail 972500000001'); };
    const failed = await f.req(parent, '/api/parent/direct-lookup', 'POST', { phone: '972500000001' });
    assert.equal(failed.statusCode, 502); assert.deepEqual(Object.keys(failed.json()).sort(), ['error', 'ref']);
    assert.equal(failed.json().error, 'GROUP_SYNC_FAILED');
    assert.doesNotMatch(JSON.stringify(await f.store.diagnostics.report(f.a.familyId)), /synthetic provider|972500000001/);
  } finally { await f.close(); }
});

test('direct grant resolves the number on the server, adds the chat and grants only that child', async () => {
  const f = await familyFixture();
  try {
    const parent = f.session(f.a.parentId);
    // The client cannot name a chat: an id field is refused before any lookup.
    assert.equal((await f.req(parent, '/api/parent/direct-grant', 'POST', { childId: f.a.childId, phone: '972500000002', groupId: '1@s.whatsapp.net' })).statusCode, 400);
    const none = await f.req(parent, '/api/parent/direct-grant', 'POST', { childId: f.a.childId, phone: '972500000020' });
    assert.equal(none.statusCode, 404); assert.equal(none.json().error, 'NOT_FOUND');
    assert.equal(f.store.knownGroup(f.a.familyId, '972500000020@s.whatsapp.net'), false);
    const r = await f.req(parent, '/api/parent/direct-grant', 'POST', { childId: f.a.childId, phone: '+972 50-000-0002' });
    assert.deepEqual(r.json(), { id: '972500000002@s.whatsapp.net', title: 'איש קשר לדוגמה 0002' });
    const child = { id: f.a.childId, familyId: f.a.familyId, role: 'child' as const, name: '' };
    assert.equal(f.store.allowed(child, '972500000002@s.whatsapp.net'), true);
    assert.equal(f.store.allowed({ ...child, id: f.siblingId }, '972500000002@s.whatsapp.net'), false);
    // Now known: a second lookup says so and keeps the stored title.
    assert.equal((await f.req(parent, '/api/parent/direct-lookup', 'POST', { phone: '972500000002' })).json().known, true);
    const unknownChild = await f.req(parent, '/api/parent/direct-grant', 'POST', { childId: f.b.childId, phone: '972500000005' });
    assert.equal(unknownChild.statusCode, 404);
    assert.equal(f.store.knownGroup(f.a.familyId, '972500000005@s.whatsapp.net'), false);
  } finally { await f.close(); }
});

test('deleting one child removes that account only; family messages and siblings stay', async () => {
  const f = await familyFixture();
  try {
    const parent = f.session(f.a.parentId), child = f.session(f.a.childId), sibling = f.session(f.siblingId);
    await f.incoming(shared, 'synthetic shared message', { id: 'KEEP1' });
    f.store.usage.setTimezone(f.a.familyId, 'UTC');
    f.store.usage.setPolicy(f.a.familyId, f.a.childId, 30);
    f.store.setIdentityLabel(f.a.familyId, f.a.childId, 'Synthetic label');
    await f.req(parent, `/api/parent/safety/${f.a.childId}`, 'PUT', { enabled: true, words: ['synthetic'] });
    const wrong = await f.req(parent, `/api/parent/children/${f.a.childId}`, 'DELETE', { password: 'not it' });
    assert.equal(wrong.statusCode, 403); assert.equal(wrong.json().error, 'WRONG_PASSWORD');
    assert.ok(f.store.one('SELECT 1 FROM users WHERE id=?', f.a.childId));
    assert.equal((await f.req(parent, `/api/parent/children/${f.a.parentId}`, 'DELETE', { password: 'synthetic parent' })).statusCode, 404);
    const r = await f.req(parent, `/api/parent/children/${f.a.childId}`, 'DELETE', { password: 'synthetic parent' });
    assert.deepEqual(r.json(), { ok: true });
    for (const table of ['users', 'sessions', 'chat_unread', 'usage_policy', 'identity_labels', 'safety_settings'])
      assert.equal(f.store.all(`SELECT 1 FROM ${table} WHERE ${table === 'users' ? 'id' : table.startsWith('usage') || table === 'safety_settings' ? 'child_id' : 'user_id'}=?`, f.a.childId).length, 0, table);
    assert.equal(f.store.all('SELECT 1 FROM grants WHERE user_id=?', f.a.childId).length, 0);
    assert.equal((await f.req(child, '/api/me')).statusCode, 401);
    assert.equal(f.store.getMessage(f.a.familyId, shared, 'KEEP1')?.text, 'synthetic shared message');
    const list = (await f.req(sibling, '/api/groups')).json();
    assert.deepEqual(list.map((g: any) => g.id), [shared]);
    assert.equal((await f.req(sibling, `/api/groups/${encodeURIComponent(shared)}/messages`)).json().messages.length, 1);
    assert.equal(f.store.all('SELECT 1 FROM users WHERE id=?', f.b.childId).length, 1);
  } finally { await f.close(); }
});

test('storage reports media, database and the limit for this family', async () => {
  const f = await familyFixture();
  try {
    const parent = f.session(f.a.parentId);
    await f.incoming(granted, 'synthetic photo', { kind: 'image', bytes: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 74, 70, 73, 70, 0, 1]), mime: 'image/jpeg', id: 'IMG1' });
    const r = (await f.req(parent, '/api/parent/storage')).json();
    assert.equal(r.limit, f.config.maxStorage);
    assert.equal(r.media.count, 1); assert.equal(r.media.bytes, 12); assert.equal(r.used, 12);
    assert.ok(r.database.bytes > 0); assert.equal(r.full, false);
    f.config.maxStorage = 12;
    assert.equal((await f.req(parent, '/api/parent/storage')).json().full, true);
    // The other family sees only its own media.
    await f.service.connect(f.b.familyId);
    assert.equal((await f.req(f.session(f.b.parentId), '/api/parent/storage')).json().media.count, 0);
  } finally { await f.close(); }
});

test('mentions are stored, published, and dropped when an edit moves them', async () => {
  const f = await familyFixture();
  try {
    const parent = f.session(f.a.parentId);
    const text = 'hi @Synthetic Name and @Other';
    await f.incoming(granted, text, { id: 'MEN1', mentions: [{ start: 3, length: 15, name: 'Synthetic Name' },
      { start: 23, length: 6, name: 'Other' }, { start: 0, length: 2, name: 'h' }] });
    const read = async () => (await f.req(parent, `/api/groups/${encodeURIComponent(granted)}/messages`)).json().messages.find((m: any) => m.id === 'MEN1');
    assert.deepEqual((await read()).mentions, [{ start: 3, length: 15, name: 'Synthetic Name' }, { start: 23, length: 6, name: 'Other' }]);
    f.service.update(f.a.familyId, granted, 'MEN1', { text: 'hi @Synthetic Name', edited: true });
    assert.deepEqual((await read()).mentions, [{ start: 3, length: 15, name: 'Synthetic Name' }]);
    f.service.update(f.a.familyId, granted, 'MEN1', { text: 'hello @Synthetic Name', edited: true });
    assert.equal((await read()).mentions, undefined);
    f.service.update(f.a.familyId, granted, 'MEN1', { text: 'x @A', mentions: [{ start: 2, length: 2, name: 'A' }], edited: true });
    assert.deepEqual((await read()).mentions, [{ start: 2, length: 2, name: 'A' }]);
    f.service.update(f.a.familyId, granted, 'MEN1', { deleted: true });
    assert.equal((await read()).mentions, undefined);
  } finally { await f.close(); }
});

test('fitMentions keeps only ordered, non-overlapping ranges that read @name', () => {
  assert.equal(fitMentions('', [{ start: 0, length: 2, name: 'a' }]), undefined);
  assert.equal(fitMentions('@a', 'nope'), undefined);
  assert.deepEqual(fitMentions('@a @b', [{ start: 0, length: 2, name: 'a' }, { start: 1, length: 2, name: 'b' }, { start: 3, length: 2, name: 'b' }]),
    [{ start: 0, length: 2, name: 'a' }, { start: 3, length: 2, name: 'b' }]);
  assert.equal(fitMentions('@a', [{ start: -1, length: 2, name: 'a' }, { start: 0.5, length: 2, name: 'a' }, { start: 0, length: 3, name: 'a' }]), undefined);
});
