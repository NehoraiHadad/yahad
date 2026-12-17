import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { familyProgress } from '../web/FamilyProgress';
import { ChildChats } from '../web/ChildManagement';
import { ChildList } from '../web/parent/ChildList';
import { chatCount } from '../web/parent/format';
import { ToastProvider } from '../web/ui';
import { readChildSelection, saveChildSelection, reconcileChildSelection } from '../web/childManagementState';

const data = { state: 'connected', children: [{ id: 'z', name: 'תמר' }, { id: 'b', name: 'אור' }, { id: 'a', name: 'אור' }], groups: [{ id: 'g', title: 'סינתטי' }], grants: [{ user_id: 'a', group_id: 'g' }] };

test('roster ordering is deterministic across server order and uses IDs to break name ties', () => {
  assert.deepEqual(familyProgress(data).children.map(x => x.id), ['a', 'b', 'z']);
  assert.deepEqual(familyProgress({ ...data, children: [...data.children].reverse() }).children.map(x => x.id), ['a', 'b', 'z']);
  assert.deepEqual(data.children.map(x => x.id), ['z', 'b', 'a'], 'does not mutate server snapshot');
});

test('child name is bidi isolated in mixed Hebrew copy and singular grant counts are grammatical', () => {
  const overview = { ...data, children: [{ id: 'a', name: 'Synthetic Jr.' }] };
  const child = familyProgress(overview).children[0];
  const features = { safety: null, available: true, refresh() {}, setUnread() {} };
  const html = renderToStaticMarkup(React.createElement(ToastProvider, null, React.createElement(ChildChats, {
    data: overview, child, busy: false, stale: false, features, onGrant: async () => ({ ok: true as const }),
    onGrantMany: async () => ({ granted: 0 }), onRefresh() {}, onChanged() {} })));
  assert.match(html, /הטאבלט של <bdi>Synthetic Jr\.<\/bdi>/);
  assert.equal(chatCount(1), 'שיחה אחת');
  assert.equal(chatCount(2), '2 שיחות');
  const rows = renderToStaticMarkup(React.createElement(ChildList, { children: [child], usage: {}, selected: '', loading: false, stale: false, busy: false,
    navigate() {}, onAdd() {}, onRetry() {} }));
  assert.match(rows, /<strong dir="auto">Synthetic Jr\.<\/strong>/);
  assert.match(rows, /שיחה אחת/);
  assert.doesNotMatch(rows, /1 שיחות/);
  assert.match(rows, /id="children-title"/);
});

test('the main action of a child screen spans the sticky footer while list headers keep compact buttons', () => {
  const css = readFileSync(new URL('../web/styles/parent.css', import.meta.url), 'utf8');
  assert.match(css, /\.parent-sticky-foot > \.y-btn \{ flex: 1; \}/);
  assert.match(css, /\.parent-section__head \{ display: flex;/);
});

test('remembered selection is account scoped, reconciled with server children, and storage failure is harmless', () => {
  const values = new Map<string, string>();
  const storage = { getItem: (key: string) => values.get(key) || null, setItem: (key: string, value: string) => { values.set(key, value); } };
  saveChildSelection('parent-a', 'z', storage);
  assert.equal(readChildSelection('parent-a', storage), 'z');
  assert.equal(readChildSelection('parent-b', storage), '');
  assert.equal(reconcileChildSelection(data, readChildSelection('parent-a', storage)), 'z');
  assert.equal(reconcileChildSelection({ ...data, children: [] }, 'z'), '');
  assert.equal(readChildSelection('parent-a', { getItem() { throw new Error('blocked'); } }), '');
  assert.doesNotThrow(() => saveChildSelection('parent-a', 'z', { setItem() { throw new Error('blocked'); } }));
});
