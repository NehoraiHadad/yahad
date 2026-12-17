import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { familyProgress, type FamilyOverview } from '../web/FamilyProgress';
import { ChildActionGuard, confirmedChildGrant, type ActionOutcome } from '../web/childManagementState';
import * as apiModule from '../web/api';
import * as errorReferenceModule from '../web/ErrorReference';
import * as groupPickerModule from '../web/GroupPicker';
import * as uiModule from '../web/ui';

// The real handlers, rendered with deterministic hooks. This does not claim browser/focus QA.
function harness(childId = 'a') {
  const slots: any[] = []; let cursor = 0; const cleanups: Array<() => void> = [];
  const pending: Array<{ change: any; resolve: (outcome: ActionOutcome) => void }> = [];
  const module = { exports: {} as any }, require = createRequire(import.meta.url);
  const code = ts.transpileModule(readFileSync(new URL('../web/ChildManagement.tsx', import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { module, exports: module.exports,
    require: (name: string) => name === 'react' ? {
      useState(initial: any) { const i = cursor++; if (!(i in slots)) slots[i] = initial; return [slots[i], (v: any) => slots[i] = typeof v === 'function' ? v(slots[i]) : v]; },
      useRef(initial: any) { const i = cursor++; return slots[i] ||= { current: initial }; },
      useEffect(effect: () => (() => void)) { const i = cursor++; if (!(i in slots)) { slots[i] = true; const cleanup = effect(); if (cleanup) cleanups.push(cleanup); } },
    } : name === './GroupPicker' ? groupPickerModule : name === './FamilyProgress' ? { familyProgress }
      : name === './childManagementState' ? { ChildActionGuard, confirmedChildGrant }
      : name === './parent/AddByPhone' ? { AddByPhone: () => null } : name === './ui' ? uiModule
      : name === './api' ? apiModule : name === './ErrorReference' ? errorReferenceModule : require(name),
  });
  const data: FamilyOverview = { state: 'connected', children: [{ id: 'a', name: 'אלף' }, { id: 'b', name: 'בית' }],
    groups: [{ id: 'g', title: 'שיחה סינתטית' }], grants: [{ user_id: 'a', group_id: 'g' }] };
  const props = { data, childId, stale: false, busy: false, onRefresh() {}, onChanged() {},
    onGrantMany: async () => ({ granted: 0 }),
    onGrant: (change: any) => new Promise<ActionOutcome>(resolve => pending.push({ change, resolve })) };
  function nodes(node: any): any[] { return !node || typeof node !== 'object' ? [] : [node, ...[node.props?.children].flat(Infinity).flatMap(nodes)]; }
  const render = () => {
    cursor = 0;
    const child = familyProgress(props.data).children.find(item => item.id === props.childId)!;
    return module.exports.ChildChats({ ...props, child });
  };
  // The switch of chat g: the only control that grants or revokes it on this screen.
  const control = () => nodes(render()).find(node => node.type === uiModule.Switch);
  return { data, props, pending, render, control,
    toggle: (allowed: boolean) => control().props.onChange(allowed),
    picker: () => nodes(render()).find(node => node.type === groupPickerModule.ChatPicker),
    feedback: () => nodes(render()).find(node => typeof node.props?.className === 'string' && node.props.className.startsWith('child-save-feedback')),
    unmount: () => cleanups.forEach(cleanup => cleanup()),
  };
}

const settle = () => new Promise(resolve => setImmediate(resolve));

test('actual switch handler serializes repeated clicks and sends only captured account/group/allowed fields', async () => {
  const h = harness();
  const one = h.toggle(false), two = h.toggle(false);
  await settle();
  assert.equal(h.pending.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(h.pending[0].change)), { childId: 'a', groupId: 'g', allowed: false });
  assert.equal(h.control().props.busy, true);
  assert.equal(h.control().props.disabled, true);
  assert.ok(JSON.stringify(h.feedback()).includes('שומרים את השינוי'));
  h.pending[0].resolve({ ok: true }); await settle();
  assert.ok(!h.feedback().props.className.includes('confirmed'), 'HTTP acknowledgement alone cannot confirm persisted state');
  h.data.grants = [];
  assert.ok(h.feedback().props.className.includes('confirmed'));
  assert.ok(h.control(), 'a revoked chat stays listed, switched off, so it can be turned back on');
  assert.equal(h.control().props.checked, false);
  // Turning it back on: a sibling's grant of the same chat cannot confirm this child's save.
  const again = h.toggle(true);
  assert.deepEqual(JSON.parse(JSON.stringify(h.pending[1].change)), { childId: 'a', groupId: 'g', allowed: true });
  h.pending[1].resolve({ ok: true }); await settle();
  h.data.grants = [{ user_id: 'b', group_id: 'g' }];
  assert.ok(!h.feedback().props.className.includes('confirmed'), 'sibling grant cannot confirm selected-child save');
  h.data.grants.push({ user_id: 'a', group_id: 'g' });
  assert.ok(h.feedback().props.className.includes('confirmed'));
  assert.ok(JSON.stringify(h.feedback()).includes('אושרה עבור'));
});

test('stale or busy state and failed/lost mutation responses reconcile without fabricated success', async () => {
  const h = harness(); h.props.stale = true;
  assert.equal(h.control().props.disabled, true);
  h.toggle(false); await settle(); assert.equal(h.pending.length, 0);
  h.props.stale = false; h.props.busy = true;
  h.toggle(false); await settle(); assert.equal(h.pending.length, 0);
  h.props.busy = false;
  const pending = h.toggle(false); h.pending[0].resolve({ ok: false, error: new Error('lost') }); await settle();
  assert.ok(h.control().props.error, 'the failure is shown under its own switch');
  assert.equal(JSON.stringify(h.feedback().props.children), '""', 'and not announced twice');
  h.data.grants = []; h.props.stale = true;
  assert.ok(!h.feedback().props.className.includes('confirmed'));
  h.props.stale = false;
  assert.ok(h.feedback().props.className.includes('confirmed'), 'fresh authoritative state resolves a lost response');
});

test('switch/unmount invalidates late feedback and a new child starts without old save state', async () => {
  const first = harness(); const pending = first.toggle(false);
  first.unmount(); const next = harness('b'); next.data.grants = [{ user_id: 'b', group_id: 'g' }];
  assert.equal(next.control().props.busy, false);
  assert.ok(!JSON.stringify(next.feedback()).includes('שומרים את השינוי'));
  first.pending[0].resolve({ ok: true }); await settle();
  assert.ok(!JSON.stringify(next.feedback()).includes('הוסרה'));
  const second = next.toggle(false);
  assert.equal(next.pending[0].change.childId, 'b'); next.pending[0].resolve({ ok: true }); await settle();
  assert.equal(next.picker().props.childId, 'b');
});

test('revoke never rewrites grants locally, then confirms only fresh persisted removal', async () => {
  const h = harness();
  const pending = h.toggle(false);
  assert.deepEqual(h.data.grants, [{ user_id: 'a', group_id: 'g' }]);
  assert.ok(h.control(), 'still listed while saving');
  h.pending[0].resolve({ ok: true }); await settle();
  assert.ok(!h.feedback().props.className.includes('confirmed'));
  assert.equal(h.control().props.checked, true, 'the server still lists the grant, so the switch shows it');
  h.data.grants = []; assert.ok(h.feedback().props.className.includes('confirmed'));
  assert.ok(JSON.stringify(h.feedback()).includes('הוסרה מהשיחות המאושרות'));
});

test('a definite server refusal shows its own reason and support reference; a lost response stays "not confirmed"', async () => {
  const h = harness();
  const pending = h.toggle(false);
  h.pending[0].resolve({ ok: false, error: new apiModule.ApiError('הבקשה נדחתה מסיבה ידועה.', 409, 'GRANT_CONFLICT_TEST', undefined, 'abc123def0') });
  await settle();
  const shown = JSON.stringify(h.control().props.error);
  assert.ok(shown.includes('הבקשה נדחתה מסיבה ידועה.'), shown);
  assert.ok(shown.includes('"code":"GRANT_CONFLICT_TEST"') && shown.includes('"refId":"abc123def0"'), shown);
  assert.ok(!shown.includes('לא התקבל אישור'), 'a refusal is not reported as an unknown outcome');
  const lost = h.toggle(false);
  h.pending[1].resolve({ ok: false, error: new apiModule.ApiNetworkError('offline') });
  await settle();
  assert.ok(JSON.stringify(h.control().props.error).includes('לא התקבל אישור'));
  void settle;
});
