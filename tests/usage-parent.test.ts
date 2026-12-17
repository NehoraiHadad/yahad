import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import { ApiError, shownError } from '../web/api.js';
import * as errorReferenceModule from '../web/ErrorReference.js';

function harness(childId = 'child-a') {
  let cursor = 0, nextId = 0, writes = 0; const slots: any[] = [], effects: (() => (() => void) | void)[] = [], cleanup: (() => void)[] = [];
  const requests: { path: string; method?: string; body: any; resolve: (v: any) => void; reject: (e: Error) => void }[] = [];
  const module = { exports: {} as any }, require = createRequire(import.meta.url);
  const hooks = {
    useState(value: any) { const i = cursor++; if (!(i in slots)) slots[i] = value; return [slots[i], (v: any) => { writes++; slots[i] = typeof v === 'function' ? v(slots[i]) : v; }]; },
    useRef(value: any) { const i = cursor++; return slots[i] ||= { current: value }; },
    useEffect(fn: any, deps: any[]) { const i = cursor++, old = slots[i]; slots[i] = deps; if (!old || deps.some((d, j) => !Object.is(d, old[j]))) effects.push(fn); },
  };
  const code = ts.transpileModule(readFileSync(new URL('../web/ChildUsageSettings.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { module, exports: module.exports, require: (name: string) => name === 'react' ? hooks
    : name === './ErrorReference' ? errorReferenceModule
    : name === './api' ? { ApiError, shownError, api: (path: string, method?: string, body?: any) => new Promise((resolve, reject) => requests.push({ path, method, body, resolve, reject })) }
    : name === './UsageBudget' ? { usageMinutes: (ms: number) => ms / 60000 }
    : name === './clientId' ? { newClientId: () => 'synthetic-id-' + ++nextId }
    : name === './ui' ? require('../web/ui/index.ts') : require(name),
    setInterval() { return 1; }, clearInterval() {},
  });
  const props = { childId, name: 'Synthetic child', disabled: false };
  const render = () => { cursor = 0; return module.exports.ChildUsageSettings(props); };
  const flush = () => { let tree = render(); while (effects.length) { for (const effect of effects.splice(0)) { const result = effect(); if (result) cleanup.push(result); } tree = render(); } return tree; };
  const nodes = (node: any): any[] => !node || typeof node !== 'object' ? [] : [node, ...[node.props?.children].flat(Infinity).flatMap(nodes)];
  const find = (predicate: (node: any) => boolean) => nodes(flush()).filter(predicate);
  const form = (action: string) => find(n => n.type === 'form' && n.props['data-usage-action'] === action)[0];
  const submit = (action: 'limit' | 'bonus') => form(action).props.onSubmit({ preventDefault() {} });
  const submitTimezone = () => form('timezone').props.onSubmit({ preventDefault() {} });
  const limited = (on: boolean) => find(n => n.props?.label === 'מגבלה יומית' && typeof n.props.onChange === 'function')[0].props.onChange(on ? 'limited' : 'unlimited');
  const numeric = (value: string) => find(n => n.type === 'input' && n.props.type === 'number')[0].props.onChange({ target: { value } });
  const status = { day: '2026-10-28', dayKey: '2026-10-28', timezone: 'UTC', timezoneConfirmed: true, pendingTimezone: null, timezoneChangesAt: null, minutes: null, usedMs: 0, bonusMs: 0, remainingMs: null, exhausted: false, serverNow: 1, resetAt: 2, leaseUntil: 0, heartbeatMs: 5000, idleMs: 300000 };
  const respond = async (index: number, patch = {}) => { requests[index].resolve({ ...status, ...patch }); await new Promise(resolve => setImmediate(resolve)); return flush(); };
  return { props, requests, flush, find, form, submit, submitTimezone, limited, numeric, respond, writes: () => writes, unmount: () => cleanup.forEach(fn => fn()) };
}

test('parent form captures the selected child, accepts arbitrary/zero/unlimited values and serializes clicks', async () => {
  const h = harness(); h.flush(); await h.respond(0);
  h.limited(true); h.numeric('37'); h.submit('limit'); h.submit('limit');
  assert.equal(h.requests.length, 2); assert.equal(h.requests[1].path, '/parent/usage/child-a');
  assert.equal(h.requests[1].body.minutes, 37); await h.respond(1, { minutes: 37 });
  h.numeric('0'); h.submit('limit'); assert.equal(h.requests[2].body.minutes, 0); await h.respond(2, { minutes: 0 });
  h.limited(false);
  h.submit('limit'); assert.equal(h.requests[3].body.minutes, null); await h.respond(3);
  h.props.disabled = true; h.submit('limit'); assert.equal(h.requests.length, 4);
  h.unmount();
});

test('the stepper moves in quarter hours from any typed value and never below zero', async () => {
  const code = readFileSync(new URL('../web/ChildUsageSettings.tsx', import.meta.url), 'utf8');
  assert.match(code, /export const LIMIT_STEP = 15;/);
  const h = harness(); h.flush(); await h.respond(0, { minutes: 37, remainingMs: 37 * 60000 });
  const step = (label: string) => h.find(n => n.props?.label === label)[0].props.onClick();
  step('15 דקות יותר'); assert.equal(h.find(n => n.type === 'input' && n.props.type === 'number')[0].props.value, '45');
  step('15 דקות פחות'); step('15 דקות פחות'); assert.equal(h.find(n => n.type === 'input' && n.props.type === 'number')[0].props.value, '15');
  step('15 דקות פחות'); step('15 דקות פחות'); assert.equal(h.find(n => n.type === 'input' && n.props.type === 'number')[0].props.value, '0');
  h.submit('limit'); assert.equal(h.requests[1].body.minutes, 0);
  h.unmount();
});

test('lost bonus response retains the same child/day/idempotency key; unmount suppresses stale feedback', async () => {
  const h = harness(); h.flush(); await h.respond(0);
  h.submit('bonus'); h.submit('bonus'); assert.equal(h.requests.length, 2, 'duplicate click cannot create a second bonus');
  const original = h.requests[1]; assert.equal(original.body.day, '2026-10-28'); assert.equal(original.body.minutes, 15);
  original.reject(new Error('Synthetic lost response')); await new Promise(resolve => setImmediate(resolve)); h.flush();
  assert.ok(JSON.stringify(h.form('bonus')).includes('בדיקה חוזרת של התוספת'), 'the retry says it checks the same grant');
  h.submit('bonus'); assert.equal(h.requests.length, 3);
  assert.deepEqual(h.requests[2].body, original.body);
  assert.equal(h.requests[2].path, '/parent/usage/child-a/bonus');
  h.unmount(); const before = h.writes();
  h.requests[2].resolve({ day: '2026-10-28', minutes: 37 }); await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.writes(), before, 'response for unmounted child cannot update another workspace');
});

test('extra time is one-off with no undo the server cannot honour', async () => {
  const h = harness(); h.flush(); await h.respond(0, { minutes: 30 });
  h.submit('bonus'); await h.respond(1, { minutes: 30, bonusMs: 15 * 60000 });
  const text = JSON.stringify(h.flush());
  assert.ok(text.includes('נוספו 15 דק׳ להיום.'));
  assert.ok(!text.includes('ביטול'), 'no Undo: the server cannot take a bonus back');
  h.unmount();
});

test('a confirmed retry after midnight acknowledges yesterday without claiming a new bonus today', async () => {
  const h = harness(); h.flush(); await h.respond(0);
  h.submit('bonus');
  h.requests[1].reject(new Error('Synthetic lost response')); await new Promise(resolve => setImmediate(resolve)); h.flush();
  h.submit('bonus'); await h.respond(2, { day: '2026-10-29', dayKey: '2026-10-29', bonusMs: 0 });
  assert.equal(h.requests[2].body.day, '2026-10-28');
  assert.ok(JSON.stringify(h.flush()).includes('לא נוסף זמן להיום'));
  h.unmount();
});

test('parent chooses Israel from a Hebrew dropdown before enabling metering, without typing an IANA identifier', async () => {
  const h = harness(); h.flush(); await h.respond(0, { timezoneConfirmed: false });
  const select = h.find(n => n.type === 'select')[0];
  assert.equal(select.props.value, '');
  assert.ok(h.find(n => n.type === 'option' && n.props.value === 'Asia/Jerusalem')[0].props.children.includes('ישראל'));
  h.limited(true);
  assert.equal(h.find(n => n.type === 'input' && n.props.type === 'number').length, 0, 'no limit before a timezone exists');
  h.submit('limit'); assert.equal(h.requests.length, 1);
  h.submit('bonus'); assert.equal(h.requests.length, 1, 'no extra time before a timezone exists');
  select.props.onChange({ target: { value: 'Asia/Jerusalem' } }); h.submitTimezone();
  assert.equal(h.requests[1].body.timezone, 'Asia/Jerusalem');
  await h.respond(1); await h.respond(2, { timezone: 'Asia/Jerusalem', timezoneConfirmed: true });
  assert.equal(h.find(n => n.type === 'select')[0].props.value, 'Asia/Jerusalem');
  h.unmount();
});

test('switching child invalidates stale bonus handlers and late feedback without changing the recurring quota', async () => {
  const a = harness('child-a'); a.flush(); await a.respond(0);
  const staleSubmit = a.form('bonus').props.onSubmit;
  a.unmount(); staleSubmit({ preventDefault() {} }); assert.equal(a.requests.length, 1);
  const b = harness('child-b'); b.flush(); await b.respond(0, { minutes: 37 });
  b.submit('bonus');
  assert.equal(b.requests[1].path, '/parent/usage/child-b/bonus');
  assert.equal(b.requests[1].body.minutes, 15);
  await b.respond(1, { minutes: 37, bonusMs: 900000 });
  assert.equal(b.find(n => n.type === 'input' && n.props.type === 'number')[0].props.value, '37');
  b.unmount();
});
