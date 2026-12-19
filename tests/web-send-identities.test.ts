import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { syntheticStorage, tick } from './helpers/composer-harness.ts';
import { clearDrafts, readDraft, renewSendId, settleSend, beginSend, writeDraft } from '../web/chat/drafts.ts';
import { checkForward, forgetForwards, forwardAnyway, forwardMessage, forwardUncertain } from '../web/chat/forwardSends.ts';
import { pollLimits } from '../src/poll-display.ts';

let storage: ReturnType<typeof syntheticStorage>;
beforeEach(() => { storage = syntheticStorage(); clearDrafts(); forgetForwards(); });

type Call = { path: string; method: string; body: any };
/** A server that answers each request with the next scripted answer (a value, or an error to throw). */
function server(...answers: unknown[]) {
  const calls: Call[] = [];
  const api = async <T,>(path: string, method = 'GET', body?: unknown): Promise<T> => {
    calls.push({ path, method, body });
    const next = answers.shift();
    if (next instanceof Error) throw next;
    return next as T;
  };
  return { api, calls };
}
const lost = () => Object.assign(new Error('synthetic lost response'), { code: 'UNREADABLE_RESPONSE' });
const refused = () => Object.assign(new Error('synthetic refusal'), { sendOutcome: 'not_submitted' });

test('a forward whose answer was lost is checked, never sent again, until the child forwards anyway', async () => {
  const s = server(lost(), { state: 'unknown' }, { state: 'confirmed' });
  await assert.rejects(forwardMessage('from', 'm1', 'to', s.api));
  const first = s.calls[0].body.clientId;
  assert.equal(forwardUncertain('from', 'm1', 'to'), true, 'the outcome is shown as unclear');
  // Choosing the same chat again only asks the target chat about the same identity.
  assert.equal(await forwardMessage('from', 'm1', 'to', s.api), 'uncertain');
  assert.deepEqual(s.calls[1], { path: `/groups/to/outgoing/${first}`, method: 'GET', body: undefined });
  assert.equal(await forwardMessage('from', 'm1', 'to', s.api), 'forwarded');
  assert.equal(s.calls.filter(c => c.method === 'POST').length, 1, 'one forward left the browser');
  assert.equal(forwardUncertain('from', 'm1', 'to'), false);
});

test('a forward that proved not to go keeps its identity; forwarding anyway takes a new one', async () => {
  const s = server(refused(), lost(), { state: 'failed' }, {}, lost(), { state: 'not_found' }, {});
  await assert.rejects(forwardMessage('from', 'm1', 'to', s.api));
  assert.equal(forwardUncertain('from', 'm1', 'to'), false, 'a proven non-submission is not unclear');
  await assert.rejects(forwardMessage('from', 'm1', 'to', s.api));
  const id = s.calls[0].body.clientId;
  assert.equal(s.calls[1].body.clientId, id, 'the retry is the same forward');
  // A check that proves the forward failed lets the next press send it, still as the same forward.
  assert.equal(await checkForward('from', 'm1', 'to', s.api), 'not_forwarded');
  assert.equal(await forwardMessage('from', 'm1', 'to', s.api), 'forwarded');
  assert.equal(s.calls[3].body.clientId, id);
  // Another unclear one: a missing record proves nothing; only the explicit choice sends again.
  await assert.rejects(forwardMessage('from', 'm2', 'to', s.api));
  assert.equal(await forwardMessage('from', 'm2', 'to', s.api), 'uncertain');
  assert.equal(await forwardAnyway('from', 'm2', 'to', s.api), 'forwarded');
  const posts = s.calls.filter(c => c.method === 'POST' && c.path.includes('/m2/'));
  assert.equal(posts.length, 2); assert.notEqual(posts[1].body.clientId, posts[0].body.clientId);
  assert.equal(posts[1].body.to, 'to');
});

test('each message and chat has its own forward identity', async () => {
  const s = server(lost(), {});
  await assert.rejects(forwardMessage('from', 'm1', 'a', s.api));
  assert.equal(await forwardMessage('from', 'm1', 'b', s.api), 'forwarded', 'another chat is not held back');
  assert.notEqual(s.calls[1].body.clientId, s.calls[0].body.clientId);
  assert.equal(forwardUncertain('from', 'm1', 'a'), true);
  forgetForwards(); assert.equal(forwardUncertain('from', 'm1', 'a'), false, 'sign-out forgets them');
});

/** ForwardSheet's hooks (everything before its JSX), with forwardSends.ts and a scripted server. */
async function forwardSheet(api: (path: string, method?: string, body?: unknown) => Promise<any>) {
  const sends = await import('../web/chat/forwardSends.ts');
  const source = readFileSync(new URL('../web/chat/ForwardSheet.tsx', import.meta.url), 'utf8');
  const start = source.indexOf('export function forwardTargets('), end = source.indexOf('  return (\n    <Sheet', start);
  assert.ok(start >= 0 && end > start);
  const code = ts.transpileModule(`${source.slice(start, end).replaceAll('export function', 'function')} return { run, confirm, unclear, note }; } ForwardSheet;`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  let cursor = 0; const slots: any[] = [], errors: unknown[] = [], forwarded: string[] = [];
  const bound = <F extends (...a: any[]) => any>(f: F) => (from: string, id: string, to: string) => f(from, id, to, api);
  const forward = bound(sends.forwardMessage), anyway = bound(sends.forwardAnyway);
  const ForwardSheet = vm.runInNewContext(code, {
    useState(value: any) { const i = cursor++; if (!(i in slots)) slots[i] = value; return [slots[i], (v: any) => { slots[i] = typeof v === 'function' ? v(slots[i]) : v; }]; },
    useReducer(_r: unknown, value: any) { const i = cursor++; if (!(i in slots)) slots[i] = value; return [slots[i], () => {}]; },
    useEffect() { cursor++; },
    forwardUncertain: sends.forwardUncertain, subscribeForwards: sends.subscribeForwards,
  });
  const target = { id: 'to', title: 'Synthetic chat', canRead: true, kind: 'group' };
  const props = { message: { id: 'm1' }, from: 'from', groups: [target], isParent: true, retryKey: '', onClose() {},
    onForwarded(title: string) { forwarded.push(title); }, onError(e: unknown) { errors.push(e); } };
  // The rows press run(target, forwardMessage); the dialog run(target, forwardAnyway).
  return { target, errors, forwarded, forward, anyway, render: () => { cursor = 0; return ForwardSheet(props); } };
}

test('the forward sheet shows an unclear forward and checks it before any resend', async () => {
  const s = server(lost(), { state: 'pending' }, {});
  const sheet = await forwardSheet(s.api);
  await sheet.render().run(sheet.target, sheet.forward);
  const view = sheet.render();
  assert.equal(sheet.errors.length, 1); assert.equal(view.unclear, true, 'the sheet says the outcome is unclear');
  await view.run(sheet.target, sheet.forward);
  assert.deepEqual(s.calls.map(c => c.method), ['POST', 'GET'], 'the same chat chosen again is checked, not sent');
  const asked = sheet.render();
  assert.equal(asked.confirm?.id, 'to', 'still unclear: the child is asked before forwarding anyway');
  await asked.run(asked.confirm, sheet.anyway);
  assert.deepEqual(sheet.forwarded, ['Synthetic chat']);
  assert.notEqual(s.calls[2].body.clientId, s.calls[0].body.clientId);
});

/** PollSheet's hooks (everything before its JSX), as the composer harness runs the Composer's. */
function pollSheet(api: (path: string, method: string, body: any) => Promise<unknown>) {
  const source = readFileSync(new URL('../web/chat/PollSheet.tsx', import.meta.url), 'utf8');
  const start = source.indexOf('export function pollProblems('), end = source.indexOf('  return (\n    <Sheet', start);
  assert.ok(start >= 0 && end > start);
  const body = source.slice(start, end).replaceAll('export function', 'function');
  const code = ts.transpileModule(`${body} return { draft, change, submit, unclear }; } PollSheet;`,
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  let cursor = 0, n = 0; const slots: any[] = [];
  const PollSheet = vm.runInNewContext(code, {
    useState(value: any) { const i = cursor++; if (!(i in slots)) slots[i] = value; return [slots[i], (v: any) => { slots[i] = typeof v === 'function' ? v(slots[i]) : v; }]; },
    useRef(value: any) { const i = cursor++; return slots[i] ||= { current: value }; },
    newClientId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`,
    pollLimits, api, requestAnimationFrame: (fn: () => void) => fn(),
  });
  const props = { open: true, group: 'g', onClose() {}, onSent() {}, onError() {} };
  return () => { cursor = 0; return PollSheet(props); };
}

test('a poll changed only in whether several answers are allowed is a new send', async () => {
  const bodies: any[] = [];
  const render = pollSheet(async (_path, _method, body) => {
    bodies.push(body);
    throw Object.assign(new Error('synthetic unclear'), { code: 'SEND_UNCERTAIN' });
  });
  let sheet = render();
  sheet.change({ question: 'Q', options: ['A', 'B'], multiple: false }); sheet = render();
  await sheet.submit(); sheet = render();
  assert.equal(sheet.unclear, true);
  await sheet.submit(); sheet = render();
  assert.equal(bodies[1].clientId, bodies[0].clientId, 'the same poll keeps its identity');
  // The server's identity covers `multiple`: the same id with another value would be SEND_ID_CONFLICT.
  sheet.change({ ...sheet.draft, multiple: true }); sheet = render();
  assert.equal(sheet.unclear, false, 'a changed poll is a new send');
  await sheet.submit();
  assert.equal(bodies[2].multiple, true);
  assert.notEqual(bodies[2].clientId, bodies[0].clientId, 'another poll, another identity');
});

const T1 = 'AAAAAAAAAAAAAAAAAAAAAA';
test('renewing a draft identity keeps its mentions', () => {
  const mentions = [{ token: T1, name: 'Dana', start: 3, length: 5 }];
  writeDraft('u', 'g', { text: 'hi @Dana', mentions });
  renewSendId('u', 'g', '00000000-0000-4000-8000-000000000009');
  assert.equal(readDraft('u', 'g')!.sendId, '00000000-0000-4000-8000-000000000009');
  assert.deepEqual(readDraft('u', 'g')!.mentions, mentions, 'the mentions stay with the text');
});

test('a restored send confirmed after a reload leaves alone a draft changed while it was pending', () => {
  writeDraft('u', 'g', { text: 'sent words' });
  const id = readDraft('u', 'g')!.sendId!;
  assert.ok(beginSend('u', 'g', { clientId: id, part: 'text', carriesText: true, text: 'sent words' }));
  // Another tab changes the text: the draft keeps the mark of the pending send, with another identity.
  writeDraft('u', 'g', { text: 'newer words' });
  assert.equal(readDraft('u', 'g')!.pending, id); assert.notEqual(readDraft('u', 'g')!.sendId, id);
  // After a reload the send is known only by its id.
  settleSend('u', 'g', { clientId: id, part: '', carriesText: true }, 'sent');
  assert.equal(readDraft('u', 'g')!.text, 'newer words', 'the newer text is not the message that was sent');
  assert.equal(readDraft('u', 'g')!.pending, undefined);
});

test('a draft stored before drafts had an identity is the send it marks', async () => {
  const pending = '00000000-0000-4000-8000-000000000007';
  storage.setItem('yachad-drafts:u', JSON.stringify({ g: { text: 'old words', pending, updated: 1 } }));
  assert.equal(readDraft('u', 'g')!.sendId, pending);
  settleSend('u', 'g', { clientId: pending, part: '', carriesText: true }, 'sent');
  assert.equal(readDraft('u', 'g'), null, 'its text was the message that was sent');
  await tick();
});
