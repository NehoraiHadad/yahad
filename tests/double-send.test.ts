import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { harness, file, tick, syntheticStorage } from './helpers/composer-harness.ts';
import { clearDrafts, readDraft, settleSend, writeDraft } from '../web/chat/drafts.ts';

class SyntheticForm { fields = new Map<string, unknown>(); set(name: string, value: unknown) { this.fields.set(name, value); } get(name: string) { return this.fields.get(name); } }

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
const clientId = (body: any) => body instanceof SyntheticForm ? body.get('clientId') : body.clientId;
const ids = (...tabs: { requests: { body: any }[] }[]) => new Set(tabs.flatMap(t => t.requests.map(r => clientId(r.body))));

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

test('the draft identity follows its content and is renewed once a send of it is confirmed', () => {
  writeDraft('u', 'g', { text: 'one' });
  const first = readDraft('u', 'g')!.sendId!;
  assert.match(first, /^[0-9a-f-]{36}$/);
  writeDraft('u', 'g', { text: 'one' }); assert.equal(readDraft('u', 'g')!.sendId, first, 'unchanged draft, same identity');
  writeDraft('u', 'g', { text: 'two' }); const second = readDraft('u', 'g')!.sendId!;
  assert.notEqual(second, first, 'another text is another message');
  writeDraft('u', 'g', { text: 'two', files: [{ name: 'a.txt', size: 1 }] }); const third = readDraft('u', 'g')!.sendId!;
  assert.notEqual(third, second, 'another attachment is another message');
  settleSend('u', 'g', { clientId: third, part: 'text', carriesText: true, text: 'two' }, 'sent');
  assert.notEqual(readDraft('u', 'g')!.sendId, third, 'a confirmed identity is never offered again');
});

test('a retry after a proven failure keeps the identity a slower tab may still be sending', async () => {
  writeDraft('u', 'g', { text: 'synthetic hello' });
  const a = harness({}, who), b = harness(await otherTab(), who);
  a.flush(); b.flush();
  const before = stale();
  const first = a.flush().send();
  const slow = seeing(before, () => b.flush().send()); await tick();
  // The first tab's request was refused before submission; the second tab's is still on its way.
  a.requests[0].reject(Object.assign(new Error('synthetic refusal'), { sendOutcome: 'not_submitted' })); await first;
  const retry = a.flush().send(); await tick();
  assert.equal(a.requests.length, 2, 'the retry left');
  // Whichever of the two arrives second, the server finds the identity of the first: one message.
  assert.equal(ids(a, b).size, 1, 'the retry and the slow request are one identity');
  a.requests[1].resolve({}); b.requests[0].resolve({}); await Promise.all([retry, slow]);
});

test('a late confirmation of a sent draft leaves the same text written again alone', () => {
  writeDraft('u', 'g', { text: 'same words' });
  const sent = { clientId: readDraft('u', 'g')!.sendId!, part: 'text', carriesText: true, text: 'same words' };
  settleSend('u', 'g', sent, 'sent'); assert.equal(readDraft('u', 'g'), null);
  writeDraft('u', 'g', { text: 'same words', replyId: 'Y' });
  // The other tab's answer for the same message arrives now.
  settleSend('u', 'g', sent, 'sent');
  assert.deepEqual([readDraft('u', 'g')?.text, readDraft('u', 'g')?.replyId], ['same words', 'Y'], 'the new message is still there');
});

test('a caption refused for conflicting with another tab\'s attachment leaves that send pending', async () => {
  writeDraft('u', 'g', { text: 'shared caption' });
  const a = harness({ FormData: SyntheticForm }, who);
  a.flush().addFiles([file('a.txt')]); a.flush();
  const b = harness(await otherTab(), who); b.flush();
  const before = stale();
  const withFile = a.flush().send(); await tick();
  assert.equal(a.requests.length, 1); const shared = clientId(a.requests[0].body);
  assert.equal(readDraft('u', 'g')!.pending, shared);
  const caption = seeing(before, () => b.flush().send()); await tick();
  assert.equal(clientId(b.requests[0].body), shared);
  b.requests[0].reject(Object.assign(new Error('synthetic conflict'), { status: 409, code: 'SEND_ID_CONFLICT' })); await caption;
  assert.equal(readDraft('u', 'g')!.pending, shared, 'the attachment\'s send is still pending');
  assert.equal(readDraft('u', 'g')!.sendId, shared, 'and keeps its identity');
  assert.equal(b.flush().sendUncertain, false, 'the refused caption is not uncertain');
  await b.flush().send(); assert.equal(b.requests.length, 1, 'the caption is not sent again while the attachment is on its way');
  a.requests[0].resolve({}); await withFile;
  assert.equal(readDraft('u', 'g'), null, 'the caption went once, with the attachment');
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
  assert.equal(readDraft('u', 'g')!.text, 'synthetic hello', 'the text stays');
  // The identity belongs to another payload: its outcome is that send's to settle, not this one's.
  assert.equal(readDraft('u', 'g')!.pending, h.requests[0].body.clientId);
});
