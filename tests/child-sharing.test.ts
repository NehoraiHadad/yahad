import { test } from 'node:test';
import assert from 'node:assert/strict';
import { familyFixture, granted, ungranted } from './helpers/family-fixture.js';
import { sharingAllows } from '../src/sharing/settings.js';

const all = { read: true, typing: true, polls: true };

test('sharing switches default on, save per child, and reach the child through /api/me', async () => {
  const f = await familyFixture();
  try {
    const parent = f.session(f.a.parentId), child = f.session(f.a.childId);
    const url = `/api/parent/sharing/${f.a.childId}`;
    assert.deepEqual((await f.req(parent, url)).json(), { childId: f.a.childId, ...all });
    assert.deepEqual((await f.req(child, '/api/me')).json().sharing, all);
    // A parent's own /api/me carries no switches: the account is theirs.
    assert.equal((await f.req(parent, '/api/me')).json().sharing, undefined);

    const saved = await f.req(parent, url, 'PUT', { read: false, typing: true, polls: false });
    assert.equal(saved.statusCode, 200);
    assert.deepEqual(saved.json(), { childId: f.a.childId, read: false, typing: true, polls: false });
    assert.deepEqual((await f.req(parent, url)).json(), { childId: f.a.childId, read: false, typing: true, polls: false });
    assert.deepEqual((await f.req(child, '/api/me')).json().sharing, { read: false, typing: true, polls: false });
    // The sibling keeps the defaults.
    assert.deepEqual(f.store.sharing.get(f.a.familyId, f.siblingId), all);

    assert.equal(sharingAllows(f.store, f.a.familyId, f.a.childId, 'read'), false);
    assert.equal(sharingAllows(f.store, f.a.familyId, f.a.childId, 'typing'), true);
    assert.equal(sharingAllows(f.store, f.a.familyId, f.a.childId, 'polls'), false);
    // A parent always may; an unknown account never.
    for (const key of ['read', 'typing', 'polls'] as const) {
      assert.equal(sharingAllows(f.store, f.a.familyId, f.a.parentId, key), true);
      assert.equal(sharingAllows(f.store, f.a.familyId, 'not-a-user', key), false);
      assert.equal(sharingAllows(f.store, f.b.familyId, f.a.childId, key), false);
    }

    // Partial or extra fields are refused, and nothing changes.
    for (const body of [{ read: true }, { ...all, extra: true }, { read: 'yes', typing: true, polls: true }])
      assert.equal((await f.req(parent, url, 'PUT', body)).statusCode, 400);
    assert.deepEqual(f.store.sharing.get(f.a.familyId, f.a.childId), { read: false, typing: true, polls: false });

    // The row goes with the child.
    assert.equal((await f.req(parent, `/api/parent/children/${f.a.childId}`, 'DELETE', { password: 'synthetic parent' })).statusCode, 200);
    assert.equal(f.store.all('SELECT 1 FROM child_sharing WHERE child_id=?', f.a.childId).length, 0);
  } finally { await f.close(); }
});

test('sharing routes are the parent\'s, for their own children only, with CSRF', async () => {
  const f = await familyFixture();
  try {
    const parent = f.session(f.a.parentId), child = f.session(f.a.childId), other = f.session(f.b.parentId);
    const url = `/api/parent/sharing/${f.a.childId}`;
    for (const [method, body] of [['GET', undefined], ['PUT', all]] as const) {
      const asChild = await f.req(child, url, method, body);
      assert.equal(asChild.statusCode, 403); assert.equal(asChild.json().error, 'PARENT_ONLY');
      assert.equal((await f.req(undefined, url, method, body)).statusCode, 401);
      assert.equal((await f.req(other, url, method, body)).statusCode, 404);
      // A parent's own id is not a child.
      assert.equal((await f.req(parent, `/api/parent/sharing/${f.a.parentId}`, method, body)).statusCode, 404);
    }
    const noToken = await f.app.inject({ url, method: 'PUT', payload: { ...all, read: false },
      headers: { cookie: 'sid=' + parent.sid, origin: f.config.origin } });
    assert.equal(noToken.json().error, 'CSRF_DENIED');
    assert.equal(f.store.sharing.get(f.a.familyId, f.a.childId).read, true);
  } finally { await f.close(); }
});

test('read and typing routes refuse when the switch is off, the chat is not granted, or the child is paused', async () => {
  const f = await familyFixture();
  try {
    const parent = f.session(f.a.parentId);
    let child = f.session(f.a.childId);
    const g = encodeURIComponent(granted);
    await f.incoming(granted, 'synthetic hello', { id: 'READ1' });
    const read = (s = child, group = g) => f.req(s, `/api/groups/${group}/read`, 'POST', { ids: ['READ1'] });
    const typing = (s = child, group = g) => f.req(s, `/api/groups/${group}/typing`, 'POST', { active: true });
    assert.equal((await read()).statusCode, 200);
    assert.equal((await typing()).statusCode, 200);

    await f.req(parent, `/api/parent/sharing/${f.a.childId}`, 'PUT', { read: false, typing: false, polls: true });
    for (const response of [await read(), await typing()]) {
      assert.equal(response.statusCode, 403);
      assert.equal(response.json().error, 'SHARING_OFF');
    }
    // The parent's own account is never limited by a child's switches.
    assert.equal((await read(parent)).statusCode, 200);
    assert.equal((await typing(parent)).statusCode, 200);

    // A chat the child was not given is refused before anything else is said about it.
    await f.req(parent, `/api/parent/sharing/${f.a.childId}`, 'PUT', all);
    for (const response of [await read(child, encodeURIComponent(ungranted)), await typing(child, encodeURIComponent(ungranted))])
      assert.equal(response.statusCode, 404);
    // Without IDs there is nothing to read; a malformed body is refused.
    assert.equal((await f.req(child, `/api/groups/${g}/read`, 'POST', { ids: [''] })).statusCode, 400);
    assert.equal((await f.req(child, `/api/groups/${g}/typing`, 'POST', { active: true, chat: 'x' })).statusCode, 400);

    // A paused child has no session at all.
    f.store.setChildAccess(f.a.familyId, f.a.childId, true, 0);
    assert.equal((await read()).statusCode, 401);
    assert.equal((await typing()).statusCode, 401);
    f.store.setChildAccess(f.a.familyId, f.a.childId, false, 1);
    child = f.session(f.a.childId);
    assert.equal((await read(child)).statusCode, 200);
  } finally { await f.close(); }
});
