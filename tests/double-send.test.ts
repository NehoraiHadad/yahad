import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { harness, tick, syntheticStorage } from './helpers/composer-harness.ts';
import { clearDrafts, readDraft, settleSend, writeDraft } from '../web/chat/drafts.ts';

let storage: ReturnType<typeof syntheticStorage>;
let pages = 0;
beforeEach(() => { storage = syntheticStorage(); clearDrafts(); });

const who = { userId: 'u', group: 'g' };
/** Another tab of the same account: its own drafts module (its own memory), the same storage,
 * and client ids of its own (each tab's crypto gives different ones). */
async function otherTab() {
  const module = { ...await import(`../web/chat/drafts.ts?tab=${++pages}`) };
  let n = 0;
  return { ...module, newId: () => `00000000-0000-4000-8000-b${String(++n).padStart(11, '0')}` };
}
/** localStorage is not atomic across tabs: a tab can read the stored drafts as they were before
 * another tab's write reaches it (or run its click handler only after a stall). */
function stale() {
  const copy = new Map<string, string>();
  for (let i = 0; i < storage.length; i++) { const k = storage.key(i)!; copy.set(k, storage.getItem(k)!); }
  return copy;
}
function seeing<T>(view: Map<string, string>, run: () => T): T {
  const real = storage, shown = syntheticStorage();
  for (const [k, v] of view) shown.setItem(k, v);
  try { return run(); } finally { Object.defineProperty(globalThis, 'localStorage', { value: real, configurable: true, writable: true }); }
}
const ids = (...tabs: { requests: { body: any }[] }[]) => new Set(tabs.flatMap(t => t.requests.map(r => r.body.clientId)));

test('two tabs pressing Send on one draft at the same instant send it under one identity', async () => {
  writeDraft('u', 'g', { text: 'synthetic hello' });
  const a = harness({}, who), b = harness(await otherTab(), who);
  a.flush(); b.flush();
  const before = stale();
  const first = a.flush().send();
  // The second tab's claim reads the storage without the first tab's claim in it.
  const second = seeing(before, () => b.flush().send());
  await tick();
  assert.equal(a.requests.length + b.requests.length, 2, 'both requests left (the race)');
  // The server submits one identity once (tests/send-outcomes.test.ts, "two tabs racing one stable ID").
  assert.equal(ids(a, b).size, 1, 'one message: both requests carry the same client id');
  a.requests[0].resolve({}); b.requests[0].resolve({}); await Promise.all([first, second]);
});

test('a tab that stalls until the draft was already sent elsewhere repeats the same identity', async () => {
  writeDraft('u', 'g', { text: 'synthetic hello' });
  const a = harness({}, who), b = harness(await otherTab(), who);
  a.flush(); b.flush();
  const before = stale();
  const first = a.flush().send(); await tick(); a.requests[0].resolve({}); await first;
  assert.equal(readDraft('u', 'g'), null, 'the first tab sent and cleared the draft');
  const late = seeing(before, () => b.flush().send()); await tick();
  assert.equal(ids(a, b).size, 1, 'the late request is the confirmed message, not a second one');
  b.requests[0].resolve({}); await late;
});

test('the draft identity follows its content and is renewed once a send of it settles', () => {
  writeDraft('u', 'g', { text: 'one' });
  const first = readDraft('u', 'g')!.sendId!;
  assert.match(first, /^[0-9a-f-]{36}$/);
  writeDraft('u', 'g', { text: 'one' }); assert.equal(readDraft('u', 'g')!.sendId, first, 'unchanged draft, same identity');
  writeDraft('u', 'g', { text: 'two' }); const second = readDraft('u', 'g')!.sendId!;
  assert.notEqual(second, first, 'another text is another message');
  settleSend('u', 'g', { clientId: second, part: 'text', carriesText: true, text: 'two' }, 'not_sent');
  assert.equal(readDraft('u', 'g')!.text, 'two');
  assert.notEqual(readDraft('u', 'g')!.sendId, second, 'after a proven failure the next attempt is a new identity');
});

test('a draft saved without an identity gets the same one in every tab', async () => {
  storage.setItem('yachad-drafts:u', JSON.stringify({ g: { text: 'saved before', updated: 1 } }));
  const tab = await otherTab();
  assert.match(readDraft('u', 'g')!.sendId!, /^[0-9a-f-]{36}$/);
  assert.equal(tab.readDraft('u', 'g')!.sendId, readDraft('u', 'g')!.sendId);
});

test('a refused identity conflict is a message that was not sent, not an uncertain one', async () => {
  writeDraft('u', 'g', { text: 'synthetic hello' });
  const h = harness({}, who);
  const sending = h.flush().send(); await tick();
  h.requests[0].reject(Object.assign(new Error('synthetic conflict'), { status: 409, code: 'SEND_ID_CONFLICT' })); await sending;
  assert.equal(h.flush().sendUncertain, false);
  assert.equal(readDraft('u', 'g')!.pending, undefined);
  assert.equal(readDraft('u', 'g')!.text, 'synthetic hello', 'the text stays to send again');
});
