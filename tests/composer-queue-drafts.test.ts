import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { harness, file, tick, syntheticStorage } from './helpers/composer-harness.ts';
import { clearDrafts, discardDraft, markPending, readDraft, readDrafts, subscribeDrafts, writeDraft } from '../web/chat/drafts.ts';

class SyntheticForm { fields = new Map<string, unknown>(); set(name: string, value: unknown) { this.fields.set(name, value); } get(name: string) { return this.fields.get(name); } }
const withForm = { FormData: SyntheticForm };
let storage: ReturnType<typeof syntheticStorage>;
beforeEach(() => { storage = syntheticStorage(); });

test('several files go one after another through the media route, the text with the first', async () => {
  const h = harness(withForm, { reply: { id: 'quoted' } }); let state = h.flush();
  state.setText('synthetic caption'); state.addFiles([file('a.txt'), file('b.txt'), file('c.txt')]); state = h.flush();
  assert.equal(state.items.length, 3);
  const sending = state.send(); await tick();
  assert.equal(h.requests.length, 1, 'one upload at a time');
  const first = h.requests[0].body as SyntheticForm;
  assert.equal(h.requests[0].path, '/groups/synthetic-group/media');
  assert.equal(first.get('text'), 'synthetic caption'); assert.equal(first.get('replyId'), 'quoted');
  h.requests[0].resolve({}); await tick(); await tick();
  assert.equal(h.requests.length, 2);
  const second = h.requests[1].body as SyntheticForm;
  assert.equal(second.get('text'), ''); assert.equal(second.get('replyId'), undefined, 'the quote goes with the first file only');
  h.requests[1].resolve({}); await tick(); await tick();
  h.requests[2].resolve({}); await sending;
  const ids = h.requests.map(r => (r.body as SyntheticForm).get('clientId'));
  assert.equal(new Set(ids).size, 3, 'each file is its own message with its own identity');
  state = h.flush(); assert.equal(state.items.length, 0); assert.equal(state.text, ''); assert.equal(h.sent, 1);
});

test('a proven failure stops the queue, keeps the rest and says what was sent', async () => {
  const h = harness(withForm); let state = h.flush();
  state.setText('caption'); state.addFiles([file('a.txt'), file('b.txt'), file('c.txt')]); state = h.flush();
  const sending = state.send(); await tick();
  h.requests[0].resolve({}); await tick(); await tick();
  h.requests[1].reject(Object.assign(new Error('synthetic refusal'), { sendOutcome: 'not_submitted' })); await sending;
  state = h.flush();
  assert.equal(h.requests.length, 2, 'nothing after the failure is sent');
  assert.deepEqual(Array.from(state.items, (i: any) => i.file.name), ['b.txt', 'c.txt']);
  assert.equal(state.text, '', 'the caption went with the first file');
  assert.match(state.queueNote, /נשלחו 1 מתוך 3/);
  assert.equal(state.sendUncertain, false); assert.equal(h.sent, 1);
  // A manual retry sends the rest, the failed file with its same proven-unsent identity.
  const failedId = (h.requests[1].body as SyntheticForm).get('clientId');
  const retry = state.send(); await tick();
  assert.notEqual((h.requests[2].body as SyntheticForm).get('clientId'), undefined);
  h.requests[2].resolve({}); await tick(); await tick(); h.requests[3].resolve({}); await retry;
  assert.equal(h.flush().items.length, 0);
  assert.ok(failedId);
});

test('an uncertain file stops the queue and is never sent again without the explicit button', async () => {
  const h = harness(withForm); let state = h.flush();
  state.addFiles([file('a.txt'), file('b.txt'), file('c.txt')]); state = h.flush();
  const sending = state.send(); await tick();
  h.requests[0].resolve({}); await tick(); await tick();
  h.requests[1].reject(new Error('synthetic lost response')); await sending;
  state = h.flush();
  const uncertainId = (h.requests[1].body as SyntheticForm).get('clientId');
  assert.equal(state.sendUncertain, true); assert.match(state.queueNote, /נשלחו 1 מתוך 3/);
  await state.send(); await tick(); assert.equal(h.requests.length, 2, 'send is blocked while the outcome is unknown');
  const check = state.checkSend(); assert.equal(h.requests[2].method, 'GET');
  assert.ok(h.requests[2].path.endsWith('/outgoing/' + uncertainId));
  h.requests[2].resolve({ state: 'unknown' }); await check;
  state = h.flush(); assert.equal(state.sendUncertain, true); assert.equal(state.items.length, 2);
  // The explicit button gives the file a new identity and sends only it and the rest.
  state.resendAnyway(); state = h.flush(); await tick();
  const resent = (h.requests[3].body as SyntheticForm);
  assert.equal(h.requests[3].method, 'POST'); assert.notEqual(resent.get('clientId'), uncertainId);
  assert.equal((resent.get('file') as File).name, 'b.txt');
});

test('a confirmed uncertain file leaves the remaining files waiting, unsent', async () => {
  const h = harness(withForm); let state = h.flush();
  state.addFiles([file('a.txt'), file('b.txt')]); state = h.flush();
  const sending = state.send(); await tick();
  h.requests[0].reject(new Error('synthetic lost response')); await sending;
  state = h.flush(); const check = state.checkSend(); h.requests[1].resolve({ state: 'confirmed' }); await check;
  state = h.flush();
  assert.equal(state.sendUncertain, false); assert.deepEqual(Array.from(state.items, (i: any) => i.file.name), ['b.txt']);
  assert.equal(h.requests.filter(r => r.method === 'POST').length, 1);
});

test('files over the limit or of a kind the chat cannot take stay in the tray with the reason and are not sent', async () => {
  const h = harness(withForm, { caps: { image: true }, maxMedia: 16 * 1024 ** 2 }); let state = h.flush();
  state.addFiles([file('big.png', 17 * 1024 ** 2, 'image/png'), file('notes.pdf', 50, 'application/pdf'), file('ok.png', 50, 'image/png')]);
  state = h.flush();
  assert.deepEqual(Array.from(state.items, (i: any) => i.error), ['גדול מ־\u206616 MB\u2069', 'אי אפשר לשלוח קובץ כזה כאן', undefined]);
  const sending = state.send(); await tick();
  assert.equal(h.requests.length, 1); assert.equal(((h.requests[0].body as SyntheticForm).get('file') as File).name, 'ok.png');
  h.requests[0].resolve({}); await sending;
  state.removeItem(h.flush().items[0].key); state = h.flush(); state.removeItem(state.items[0].key);
  state = h.flush(); assert.equal(state.items.length, 0);
  // At most ten at a time.
  state.addFiles(Array.from({ length: 12 }, (_, i) => file(`f${i}.png`, 5, 'image/png'))); state = h.flush();
  assert.equal(state.items.length, 10); assert.match(String(h.errors.at(-1)), /עד 10/);
});

test('a draft is kept per account and chat, and survives remounting (chat switch or reload)', () => {
  const a = harness({}, { userId: 'account-a', group: 'chat-1' }); let state = a.flush();
  state.setText('first chat draft'); a.flush();
  const b = harness({}, { userId: 'account-a', group: 'chat-2' }); state = b.flush();
  assert.equal(state.text, '', 'another chat has its own draft'); state.setText('second chat draft'); b.flush();
  assert.equal(harness({}, { userId: 'account-a', group: 'chat-1' }).flush().text, 'first chat draft');
  assert.equal(harness({}, { userId: 'account-a', group: 'chat-2' }).flush().text, 'second chat draft');
  assert.equal(harness({}, { userId: 'account-b', group: 'chat-1' }).flush().text, '', 'another account never sees it');
  assert.deepEqual(readDrafts('account-a'), { 'chat-1': 'first chat draft', 'chat-2': 'second chat draft' });
  clearDrafts('account-a');
  assert.equal(harness({}, { userId: 'account-a', group: 'chat-1' }).flush().text, '', 'sign-out clears drafts');
});

test('a send in flight when the page closes comes back uncertain, never as a draft to send again', async () => {
  const h = harness({}, { userId: 'account-a' }); let state = h.flush();
  state.setText('synthetic draft'); state = h.flush();
  void state.send();
  const id = h.requests[0].body.clientId;
  assert.equal(readDraft('account-a', 'synthetic-group')?.pending, id, 'marked before the request leaves');
  // Reload: a new page, the request's answer never arrives.
  const reloaded = harness({}, { userId: 'account-a' }); state = reloaded.flush();
  assert.equal(state.sendUncertain, true); assert.equal(state.text, 'synthetic draft'); assert.equal(state.canResend, false);
  await state.send(); assert.equal(reloaded.requests.length, 0);
  const check = state.checkSend(); assert.ok(reloaded.requests[0].path.endsWith('/outgoing/' + id));
  reloaded.requests[0].resolve({ state: 'confirmed' }); await check;
  state = reloaded.flush(); assert.equal(state.text, ''); assert.equal(readDraft('account-a', 'synthetic-group'), null);
});

test('a confirmed send clears the stored draft; a known failure clears only the in-flight mark', async () => {
  const h = harness({}, { userId: 'account-a' }); let state = h.flush();
  state.setText('one'); state = h.flush();
  let sending = state.send(); h.requests[0].reject(Object.assign(new Error('no'), { sendOutcome: 'not_submitted' })); await sending;
  assert.deepEqual(readDraft('account-a', 'synthetic-group'), { text: 'one', updated: readDraft('account-a', 'synthetic-group')!.updated });
  state = h.flush(); sending = state.send(); h.requests[1].resolve({}); await sending;
  h.flush(); assert.equal(readDraft('account-a', 'synthetic-group'), null);
});

test('an edit never stores the copied message and gives the earlier draft back', () => {
  const h = harness({}, { userId: 'account-a' }); let state = h.flush();
  state.setText('my own draft'); state = h.flush();
  state = h.flush({ editing: { id: 'm1', text: 'sent message text' } });
  assert.equal(state.text, 'sent message text');
  state.setText('sent message text, changed'); h.flush();
  assert.equal(readDraft('account-a', 'synthetic-group')?.text, 'my own draft');
  state = h.flush({ editing: null }); assert.equal(state.text, 'my own draft');
});

test('drafts store: previews, attachment names, listeners, bad data and discard', () => {
  const seen: number[] = []; const stop = subscribeDrafts(() => seen.push(1));
  writeDraft('u', 'g1', { text: '  line one\n\nline two  ' });
  writeDraft('u', 'g2', { text: '', files: [{ name: 'trip.pdf', size: 10 }, { name: 'b.png', size: 2 }] });
  writeDraft('u', 'g3', { text: '' });
  assert.deepEqual(readDrafts('u'), { g1: 'line one line two', g2: '📎 trip.pdf +1' });
  assert.ok(seen.length >= 2); stop();
  markPending('u', 'g1', '00000000-0000-4000-8000-000000000009');
  writeDraft('u', 'g1', null);
  assert.equal(readDraft('u', 'g1')?.pending, '00000000-0000-4000-8000-000000000009', 'emptying the text keeps the in-flight mark');
  discardDraft('u', 'g1'); assert.equal(readDraft('u', 'g1'), null);
  storage.setItem('yachad-drafts:u', '{"g":{"text":5},"h":"x","i":{"text":"ok","pending":"<script>"}}');
  assert.deepEqual(readDrafts('u'), { i: 'ok' }); assert.equal(readDraft('u', 'i')?.pending, undefined);
  storage.setItem('yachad-drafts:u', 'not json'); assert.deepEqual(readDrafts('u'), {});
  writeDraft('other', 'g', { text: 'x' }); clearDrafts(); assert.equal(storage.length, 0);
});
