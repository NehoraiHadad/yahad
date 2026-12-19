import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { fixture, message, allowed, hidden } from './helpers/waha.js';
import { neutralMentions, unnamedMention } from '../src/mentions.js';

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

test('a wire-form mention outside the named ranges reads as a neutral name, and named ranges move with it', () => {
  const named = { start: 0, length: 4, name: 'Dan' };
  const shown = neutralMentions('@Dan @972500000077 and @123456789012345 at @12 o\'clock', [named, ]);
  assert.equal(shown.text, `@Dan @${unnamedMention} and @${unnamedMention} at @12 o'clock`);
  assert.deepEqual(shown.mentions, [named,
    { start: 5, length: unnamedMention.length + 1, name: unnamedMention },
    { start: 5 + unnamedMention.length + 1 + 5, length: unnamedMention.length + 1, name: unnamedMention }]);
  for (const m of shown.mentions!) assert.equal(shown.text.slice(m.start, m.start + m.length), '@' + m.name);
  // A named range after a token moves by the difference; one that starts with digits is left alone.
  const after = neutralMentions('@972500000077 hi @123456 Dan', [{ start: 17, length: 11, name: '123456 Dan' }]);
  assert.equal(after.text, `@${unnamedMention} hi @123456 Dan`);
  assert.deepEqual(after.mentions!.map((m) => after.text.slice(m.start, m.start + m.length)), ['@' + unnamedMention, '@123456 Dan']);
  assert.deepEqual(neutralMentions('no numbers here'), { text: 'no numbers here', mentions: undefined });
});

test('an unresolved received mention, or one stored before this release, never shows its number and is not forwarded', async (t) => {
  const f = await connected();
  t.after(() => f.close());
  const digits = /9725000000\d\d/;
  type Row = { id: string; text: string; mentions?: { start: number; length: number; name: string }[]; actions: { forward: boolean } };
  const list = async () => (await request(f, f.child, 'groups/' + allowed + '/messages')).json().messages as Row[];
  // Nobody knows this account's name: WAHA has no contact and no push name for it.
  const text = 'hi @972500000077 look';
  f.data.rows.push(message('unnamed', text, allowed, Math.floor(Date.now() / 1000), { extendedTextMessage: { text,
    contextInfo: { mentionedJID: ['972500000077@s.whatsapp.net'] } } }));
  await f.hook();
  await until(async () => (await list()).some((m) => m.id === 'unnamed'));
  // A row stored by an earlier release, with the number as plain text and no mention list.
  f.store.putMessage(f.family.familyId, { id: 'legacy', groupId: allowed, sender: 'Synthetic', fromMe: false, time: Date.now(),
    kind: 'text', text: 'call @972500000078 now', status: 'sent', reactions: {} });
  const rows = await list();
  const unnamed = rows.find((m) => m.id === 'unnamed')!, legacy = rows.find((m) => m.id === 'legacy')!;
  assert.equal(unnamed.text, `hi @${unnamedMention} look`);
  assert.deepEqual(unnamed.mentions, [{ start: 3, length: unnamedMention.length + 1, name: unnamedMention }]);
  assert.equal(legacy.text, `call @${unnamedMention} now`);
  assert.doesNotMatch(JSON.stringify(rows), digits);
  // A search cannot find the number behind either.
  const found = await request(f, f.child, 'groups/' + allowed + '/search?q=972500000');
  assert.equal(found.statusCode, 200);
  assert.deepEqual(found.json().messages, []);
  // Neither can be forwarded, and the menu does not offer it.
  assert.equal((await request(f, f.parent, 'parent/grant', 'PUT', { childId: f.family.childId, groupId: hidden, allowed: true })).statusCode, 200);
  for (const row of [unnamed, legacy]) {
    assert.equal(row.actions.forward, false, row.id);
    const r = await request(f, f.child, 'groups/' + allowed + '/messages/' + row.id + '/forward', 'POST', { to: hidden, clientId: crypto.randomUUID() });
    assert.equal(r.statusCode, 409, row.id);
    assert.equal(r.json().error, 'FORWARD_UNAVAILABLE');
  }
  // Even once the provider edits the text so that it no longer reads as a mention.
  f.store.putMessage(f.family.familyId, { ...f.store.getMessage(f.family.familyId, allowed, 'unnamed')!, text: 'plain', mentions: undefined, edited: true });
  const edited = (await list()).find((m) => m.id === 'unnamed')!;
  assert.equal(edited.text, 'plain');
  assert.equal(edited.actions.forward, false);
  assert.equal(f.data.outbox.length, 0);
});

test('a child cannot remove the name before a forward; deleting the forward takes the name with it; a retry sends a new name', async (t) => {
  const f = await connected();
  t.after(() => f.close());
  f.store.setIdentityLabel(f.family.familyId, f.family.childId, 'Noa');
  assert.equal((await request(f, f.parent, 'parent/grant', 'PUT', { childId: f.family.childId, groupId: hidden, allowed: true })).statusCode, 200);
  const forward = (clientId: string) => request(f, f.child, `groups/${allowed}/messages/one/forward`, 'POST', { to: hidden, clientId });
  const idOf = (clientId: string) => 'FC' + clientId.replaceAll('-', '').toUpperCase();
  type Row = { id: string; text: string; deleted?: boolean; actions: { edit: boolean; delete: boolean } };
  const list = async () => (await request(f, f.child, 'groups/' + hidden + '/messages')).json().messages as Row[];
  const deletes = () => calls(f, 'DELETE').map((a) => a.target);

  const first = crypto.randomUUID(), main = idOf(first), marker = main + 'L';
  assert.equal((await forward(first)).statusCode, 200);
  assert.deepEqual(f.data.outbox.map((x) => x.endpoint), ['sendText', 'forwardMessage']);
  // The marker can be neither deleted nor edited by the child, and its menu offers neither.
  const locked = await request(f, f.child, `groups/${hidden}/messages/${marker}`, 'DELETE');
  assert.equal(locked.statusCode, 409);
  assert.equal(locked.json().error, 'NAME_MARKER_LOCKED');
  const rewritten = await request(f, f.child, `groups/${hidden}/messages/${marker}`, 'PATCH', { text: 'someone else' });
  assert.equal(rewritten.statusCode, 409);
  assert.equal(rewritten.json().error, 'NAME_MARKER_LOCKED');
  assert.deepEqual(deletes(), []);
  const shown = (await list()).find((m) => m.id === marker)!;
  assert.deepEqual([shown.text, shown.actions.edit, shown.actions.delete], ['Noa · הודעה מועברת', false, false]);
  assert.equal((await list()).find((m) => m.id === main)!.actions.delete, true);

  // Deleting the forward deletes it for everyone, then its name.
  assert.equal((await request(f, f.child, `groups/${hidden}/messages/${main}`, 'DELETE')).statusCode, 200);
  assert.deepEqual(deletes(), ['true_' + hidden + '_' + main, 'true_' + hidden + '_' + marker]);
  assert.ok((await list()).filter((m) => m.id === main || m.id === marker).every((m) => m.deleted));

  // A forward WAHA refused left only its name; with nothing sent to name, the child may delete it.
  const second = crypto.randomUUID(), retried = idOf(second);
  f.data.forwardStatus = 422;
  assert.equal((await forward(second)).statusCode, 409);
  f.data.forwardStatus = 0;
  assert.equal((await request(f, f.child, `groups/${hidden}/messages/${retried}L`, 'DELETE')).statusCode, 200);
  // The retry does not lean on the deleted name: it sends a new one first.
  const sent = f.data.texts.length;
  assert.equal((await forward(second)).statusCode, 200);
  assert.equal(f.data.texts.length, sent + 1);
  assert.equal(f.data.texts.at(-1)!.id, retried + 'L2');
  assert.equal(f.data.texts.at(-1)!.text, 'Noa · הודעה מועברת');
  assert.equal(f.data.outbox.at(-1)!.body.id, retried);
  const rows = await list();
  assert.deepEqual([rows.find((m) => m.id === retried + 'L2')!.actions.delete, rows.find((m) => m.id === retried)!.actions.delete], [false, true]);
});
