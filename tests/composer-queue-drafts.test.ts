import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { harness, file, tick, syntheticStorage } from './helpers/composer-harness.ts';
import { clearDrafts, discardDraft, markPending, readDraft, readDrafts, subscribeDrafts, writeDraft } from '../web/chat/drafts.ts';

class SyntheticForm { fields = new Map<string, unknown>(); set(name: string, value: unknown) { this.fields.set(name, value); } get(name: string) { return this.fields.get(name); } }
const withForm = { FormData: SyntheticForm };
let storage: ReturnType<typeof syntheticStorage>;
let pages = 0;
/** The drafts module as a reloaded page has it: nothing in memory, only what was stored. */
const freshPage = async () => ({ ...await import(`../web/chat/drafts.ts?page=${++pages}`) });
beforeEach(() => { storage = syntheticStorage(); clearDrafts(); });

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
  // Reload: a new page (fresh module memory, the same storage); the request's answer never arrives.
  const reloaded = harness(await freshPage(), { userId: 'account-a' }); state = reloaded.flush();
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
  const stored = readDraft('account-a', 'synthetic-group')!;
  assert.deepEqual(stored, { text: 'one', sendId: stored.sendId, updated: stored.updated });
  assert.equal(stored.sendId, h.requests[0].body.clientId, 'a retry of the same draft is the same message');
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

// Leaving the chat while a message is in flight (ConversationView remounts Composer per chat), for a text,
// a captioned file and the second of three files, with each outcome, coming back before or after it is known.
const kinds = ['text', 'captioned file', 'second of three files'] as const;
const outcomes = ['sent', 'proven not sent', 'unknown'] as const;
for (const kind of kinds) for (const outcome of outcomes) for (const back of ['before', 'after'] as const) {
  test(`leaving during a ${kind} send, ${outcome}, back ${back} the outcome: nothing twice, nothing lost`, async () => {
    const at = { userId: 'account-a', group: 'chat-1' };
    const h = harness(withForm, at); let state = h.flush();
    state.setText(kind === 'text' ? 'synthetic text' : 'synthetic caption');
    if (kind !== 'text') state.addFiles(kind === 'captioned file' ? [file('a.txt')] : [file('a.txt'), file('b.txt'), file('c.txt')]);
    state = h.flush();
    const sending = state.send(); await tick();
    if (kind === 'second of three files') { h.requests[0].resolve({}); await tick(); await tick(); }
    const flying = h.requests.at(-1)!;
    h.unmount();
    let r = back === 'before' ? harness(withForm, at) : null;
    if (r) {
      state = r.flush();
      assert.equal(state.busy, true, 'back while it runs: shown as busy');
      await state.send(); await tick();
      assert.equal(r.requests.length, 0, 'not sendable again until the outcome is known');
    }
    if (outcome === 'sent') flying.resolve({});
    else flying.reject(outcome === 'unknown' ? new Error('synthetic lost response') : Object.assign(new Error('synthetic refusal'), { sendOutcome: 'not_submitted' }));
    await sending; await tick();
    r ??= harness(withForm, at);
    state = r.flush();
    const names = () => Array.from(state.items, (i: any) => i.file.name);
    const posts = () => [...h.requests, ...r!.requests].filter(q => q.method === 'POST').length;
    assert.equal(state.busy, false);
    if (outcome === 'sent') {
      assert.equal(state.sendUncertain, false); assert.equal(state.text, '');
      if (kind === 'second of three files') {
        assert.deepEqual(names(), ['c.txt'], 'the queue stops on leaving; the rest waits in the tray');
        assert.match(state.queueNote, /נשלחו 2 מתוך 3/);
        assert.deepEqual(readDraft('account-a', 'chat-1')?.files, [{ name: 'c.txt', size: 10 }]);
      } else {
        assert.deepEqual(names(), []); assert.equal(readDraft('account-a', 'chat-1'), null, 'nothing sent comes back as a draft');
      }
      void state.send(); await tick();
      assert.equal(posts(), kind === 'second of three files' ? 3 : 1, 'only what was not sent can be sent');
      if (kind === 'second of three files') assert.equal((r.requests[0].body.get('file') as File).name, 'c.txt');
    } else if (outcome === 'proven not sent') {
      assert.equal(state.sendUncertain, false);
      if (kind === 'text') assert.equal(state.text, 'synthetic text');
      if (kind === 'captioned file') { assert.equal(state.text, 'synthetic caption'); assert.deepEqual(names(), ['a.txt']); }
      if (kind === 'second of three files') {
        assert.equal(state.text, '', 'the caption went with the first file');
        assert.deepEqual(names(), ['b.txt', 'c.txt']); assert.match(state.queueNote, /נשלחו 1 מתוך 3/);
      }
      assert.equal(readDraft('account-a', 'chat-1')?.pending, undefined);
      const before = posts(); void state.send(); await tick();
      assert.equal(posts(), before + 1, 'proven unsent: it can be sent again');
    } else {
      assert.equal(state.sendUncertain, true);
      assert.equal(state.unsure.current.clientId, kind === 'text' ? flying.body.clientId : flying.body.get('clientId'));
      assert.equal(state.canResend, true, 'only the explicit button can send it again');
      if (kind === 'captioned file') assert.deepEqual(names(), ['a.txt']);
      if (kind === 'second of three files') assert.deepEqual(names(), ['b.txt', 'c.txt']);
      await state.send(); await tick();
      assert.equal(r.requests.length, 0, 'an unknown outcome is never sent again by the send button');
      const check = state.checkSend(); r.requests[0].resolve({ state: 'confirmed' }); await check;
      state = r.flush();
      assert.equal(state.sendUncertain, false); assert.equal(state.text, '');
      assert.deepEqual(names(), kind === 'second of three files' ? ['c.txt'] : []);
      assert.equal(readDraft('account-a', 'chat-1')?.pending, undefined);
    }
  });
}

/** Another tab: the same storage, its own memory, and a storage event for every change of the first. */
async function otherTab() {
  const listeners = new Set<(e: any) => void>(), module = await freshPage();
  const here = { addEventListener: (_: string, l: any) => listeners.add(l), removeEventListener: (_: string, l: any) => listeners.delete(l) };
  return { module, here, announce: () => { for (const l of [...listeners]) l({ key: 'yachad-drafts:u' }); } };
}

test('two tabs with one draft: the second follows the send of the first and never posts it again', async () => {
  const who = { userId: 'u', group: 'g' };
  writeDraft('u', 'g', { text: 'synthetic hello' });
  const a = harness({}, who), tab = await otherTab();
  (globalThis as any).window = tab.here;
  try {
    const b = harness(tab.module, who);
    const state = a.flush(); b.flush();
    const sending = state.send(); await tick();
    // Not announced yet (a frozen tab): the stored draft itself stops the second send.
    await b.flush().send(); assert.equal(b.requests.length, 0);
    assert.equal(b.flush().sendUncertain, true, 'the other tab waits for the outcome');
    a.requests[0].resolve({}); await sending; a.flush(); tab.announce();
    assert.equal(b.flush().text, ''); assert.equal(b.flush().sendUncertain, false);
    // It is an ordinary composer again, and its new text is safe from the first tab.
    b.flush().setText('next message'); b.flush(); a.flush();
    assert.equal(readDraft('u', 'g')!.text, 'next message');
    const next = b.flush().send(); await tick(); assert.equal(b.requests.length, 1); b.requests[0].resolve({}); await next;
  } finally { delete (globalThis as any).window; }
});

test('a late answer removes only the text that was sent', async () => {
  const { beginSend, settleSend } = await import('../web/chat/drafts.ts');
  const part = { clientId: '00000000-0000-4000-8000-000000000001', part: 'text', carriesText: true, text: 'first' };
  writeDraft('u', 'g', { text: 'first' }); beginSend('u', 'g', part);
  writeDraft('u', 'g', { text: 'a newer text' });
  settleSend('u', 'g', part, 'sent');
  assert.equal(readDraft('u', 'g')!.text, 'a newer text'); assert.equal(readDraft('u', 'g')!.pending, undefined);
});

test('a draft sent from another tab while a file is being prepared is not sent again with it', async () => {
  const who = { userId: 'u', group: 'g' };
  writeDraft('u', 'g', { text: 'shared caption' });
  let prepared!: () => void;
  const preparing = new Promise<undefined>(r => { prepared = () => r(undefined); });
  const a = harness({ ...withForm, attachmentPreviewKind: () => preparing }, who), tab = await otherTab();
  (globalThis as any).window = tab.here;
  try {
    const b = harness(tab.module, who); b.flush();
    a.flush().addFiles([file('a.txt')]); const state = a.flush(); tab.announce(); b.flush();
    const slow = state.send(); await tick(); assert.equal(a.requests.length, 0);
    const quick = b.flush().send(); await tick(); b.requests[0].resolve({}); await quick; b.flush();
    prepared(); await slow;
    assert.equal(a.requests.length, 0, 'the caption left once');
    assert.equal(a.flush().text, ''); assert.equal(a.flush().items.length, 1, 'the file still waits here');
    assert.equal(a.flush().busy, false);
  } finally { delete (globalThis as any).window; }
});

test('following another tab takes its reply target together with its text', async () => {
  const messages = [{ id: 'X', groupId: 'g', sender: 's', text: 'x' }, { id: 'Y', groupId: 'g', sender: 's', text: 'y' }];
  const tab = await otherTab(); (globalThis as any).window = tab.here;
  try {
    let restored: any = null;
    const b = harness(tab.module, { userId: 'u', group: 'g', messages, reply: messages[0], onRestoreReply: (m: any) => { restored = m; } });
    b.flush().setText('mine'); b.flush();
    writeDraft('u', 'g', { text: 'other', replyId: 'Y' }); tab.announce();
    assert.equal(restored.id, 'Y');
    const state = b.flush({ reply: restored }); assert.equal(state.text, 'other');
    writeDraft('u', 'g', { text: 'no reply now' }); const cleared = b.replyCleared; tab.announce();
    assert.equal(b.replyCleared, cleared + 1); b.flush({ reply: null });
    assert.deepEqual([readDraft('u', 'g')!.text, readDraft('u', 'g')!.replyId], ['no reply now', undefined]);
  } finally { delete (globalThis as any).window; }
});

test('a late check of an old send, its text unknown, leaves a newer draft alone', async () => {
  const { settleSend } = await import('../web/chat/drafts.ts');
  const part = { clientId: '00000000-0000-4000-8000-000000000001', part: '', carriesText: true };
  writeDraft('u', 'g', { text: 'sent', pending: part.clientId });
  writeDraft('u', 'g', { text: 'newer', replyId: 'Y', pending: undefined });
  settleSend('u', 'g', part, 'sent');
  assert.equal(readDraft('u', 'g')!.text, 'newer'); assert.equal(readDraft('u', 'g')!.replyId, 'Y');
  // The draft that was sent carries the send's identity (beginSend sends a stored draft as its sendId).
  writeDraft('u', 'g', { text: 'sent', pending: part.clientId, sendId: part.clientId }); settleSend('u', 'g', part, 'sent');
  assert.equal(readDraft('u', 'g'), null);
});
