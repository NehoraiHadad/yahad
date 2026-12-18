import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { fixture, message, allowed } from './helpers/waha.js';

async function until(predicate: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 100; i++) {
    if (await predicate()) return;
    await delay(50);
  }
  assert.fail('condition did not become true');
}
type Fixture = Awaited<ReturnType<typeof fixture>>;
const calls = (f: Fixture, method: string) => f.data.actions.filter((a) => a.method === method);
const request = (f: Fixture, who: Fixture['parent'], path: string, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' = 'GET', payload?: object) =>
  f.app.inject({ url: '/api/' + path, method, payload,
    headers: { cookie: 'sid=' + who.sid, origin: f.config.origin, 'x-csrf-token': who.csrf } });

/** A connected family whose child may use `allowed`, with its four synthetic messages stored. */
async function connected() {
  const f = await fixture();
  assert.equal((await request(f, f.parent, 'parent/connect', 'POST')).statusCode, 200);
  await until(() => f.data.pulls > 0);
  assert.equal((await request(f, f.parent, 'parent/grant', 'PUT', { childId: f.family.childId, groupId: allowed, allowed: true })).statusCode, 200);
  await until(async () => (await request(f, f.child, 'groups/' + allowed + '/messages')).json().messages?.length === 4);
  return f;
}

test('a read receipt is not sent when the switch, the pause or the grant changed while WAHA was paged', async (t) => {
  const f = await connected();
  t.after(() => f.close());
  f.data.chatRows[allowed] = [message('one', 'First')];
  const read = () => request(f, f.child, 'groups/' + allowed + '/read', 'POST', { ids: ['one'] });
  // Unchanged, the request sends its receipt.
  assert.equal((await read()).statusCode, 200);
  assert.equal(calls(f, 'sendSeen').length, 1);
  const setPaused = async (paused: boolean) => {
    const revision = (await request(f, f.parent, 'parent/overview')).json().children[0].accessRevision;
    return request(f, f.parent, 'parent/child-access', 'PUT', { childId: f.family.childId, paused, revision });
  };
  // Pausing also ends the child's sessions, so it comes last.
  const changes: [string, () => Promise<{ statusCode: number }>, () => Promise<{ statusCode: number }>][] = [
    ['switch', () => request(f, f.parent, 'parent/sharing/' + f.family.childId, 'PUT', { read: false, typing: true, polls: true }),
      () => request(f, f.parent, 'parent/sharing/' + f.family.childId, 'PUT', { read: true, typing: true, polls: true })],
    ['grant', () => request(f, f.parent, 'parent/grant', 'PUT', { childId: f.family.childId, groupId: allowed, allowed: false }),
      () => request(f, f.parent, 'parent/grant', 'PUT', { childId: f.family.childId, groupId: allowed, allowed: true })],
    ['pause', () => setPaused(true), () => setPaused(false)],
  ];
  for (const [name, change, undo] of changes) {
    let release!: () => void;
    f.data.pageHold = new Promise((resolve) => { release = resolve; });
    const pages = calls(f, 'PAGE').length;
    const pendingRead = read();
    await until(() => calls(f, 'PAGE').length > pages);
    assert.equal((await change()).statusCode, 200, name);
    f.data.pageHold = null;
    release();
    const response = await pendingRead;
    assert.ok([401, 403, 404].includes(response.statusCode), name + ': ' + response.statusCode);
    assert.equal(calls(f, 'sendSeen').length, 1, name + ': no receipt after the change');
    assert.equal((await undo()).statusCode, 200, name);
  }
});

test('a session config update that fails is tried again after a wait, and never in a loop', async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  assert.equal((await request(f, f.parent, 'parent/connect', 'POST')).statusCode, 200);
  await until(() => f.data.pulls > 0);
  assert.equal(f.data.updates.length, 0, 'a current session is left alone');
  const config = (f.data.session as { config: { webhooks: { events: string[] }[] } }).config;
  config.webhooks[0].events = config.webhooks[0].events.filter((name) => !name.startsWith('poll.'));
  f.data.updateFails = 1;
  await f.hook();
  await until(() => f.data.updateFails === 0);
  // Refreshes go on (the 2.5 s retry after the error, and every wake-up), but the update waits.
  await f.hook();
  await delay(3000);
  assert.equal(f.data.updates.length, 0);
  // Once its wait has passed, the next refresh applies it, and then leaves the session alone.
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 31_000 });
  await f.hook();
  await until(() => f.data.updates.length === 1);
  assert.ok(f.data.updates[0].config.webhooks[0].events.includes('poll.vote'));
  await f.hook();
  await delay(300);
  assert.equal(f.data.updates.length, 1);
});

test('a mention is checked against the group as WAHA lists it at the send, not a recent copy', async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  f.data.contacts.push({ id: '972500000000@c.us', name: 'Aunt Dana' });
  assert.equal((await request(f, f.parent, 'parent/connect', 'POST')).statusCode, 200);
  await until(() => f.data.pulls > 0);
  assert.equal((await request(f, f.parent, 'parent/grant', 'PUT', { childId: f.family.childId, groupId: allowed, allowed: true })).statusCode, 200);
  const { members } = (await request(f, f.child, 'groups/' + allowed + '/members')).json() as { members: { token: string; name: string }[] };
  assert.equal(members.length, 1);
  const at = '@' + members[0].name, send = () => request(f, f.child, 'groups/' + allowed + '/messages', 'POST',
    { clientId: crypto.randomUUID(), text: at + ' hi', mentions: [{ token: members[0].token, start: 0, length: at.length }] });
  // While a member, the mention is sent.
  assert.equal((await send()).statusCode, 200);
  assert.equal(f.data.outbox.length, 1);
  // The member leaves the group: a moment later they can no longer be mentioned.
  f.data.participants = f.data.participants.filter((p) => p.id !== '123@lid');
  const refused = await send();
  assert.equal(refused.statusCode, 400);
  assert.equal(refused.json().error, 'INVALID_MENTION');
  assert.equal(f.data.outbox.length, 1);
});
