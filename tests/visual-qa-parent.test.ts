import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { familyProgress } from '../web/FamilyProgress';
import { ChildManagement } from '../web/ChildManagement';
import { readChildSelection, saveChildSelection, reconcileChildSelection } from '../web/childManagementState';

const data = { state: 'connected', children: [{ id: 'z', name: 'תמר' }, { id: 'b', name: 'אור' }, { id: 'a', name: 'אור' }], groups: [{ id: 'g', title: 'סינתטי' }], grants: [{ user_id: 'a', group_id: 'g' }] };

test('roster ordering is deterministic across server order and uses IDs to break name ties', () => {
  assert.deepEqual(familyProgress(data).children.map(x => x.id), ['a', 'b', 'z']);
  assert.deepEqual(familyProgress({ ...data, children: [...data.children].reverse() }).children.map(x => x.id), ['a', 'b', 'z']);
  assert.deepEqual(data.children.map(x => x.id), ['z', 'b', 'a'], 'does not mutate server snapshot');
});

test('child name is bidi isolated in mixed Hebrew copy and singular grant counts are grammatical', () => {
  const html = renderToStaticMarkup(React.createElement(ChildManagement, {
    data: { ...data, children: [{ id: 'a', name: 'Synthetic Jr.' }] }, selected: 'a', busy: false, stale: false, createdChild: 'a',
    onSelect() {}, onAdd() {}, onSettings() {}, onRefresh() {}, onRetry() {}, onGrant: async () => ({ ok: true as const }),
  }));
  assert.match(html, /השיחות של <bdi>Synthetic Jr\.<\/bdi>/);
  assert.match(html, /שיחה אחת מאושרת/);
  assert.doesNotMatch(html, /1 שיחות מאושרות/);
  assert.match(html, /id="children-title" tabindex="-1"/);
});

test('desktop add button overrides inherited full width while mobile retains full width', () => {
  const css = readFileSync(new URL('../web/child-management.css', import.meta.url), 'utf8');
  assert.match(css, /\.children-heading \.primary \{ flex:0 0 auto; width:auto;/);
  assert.match(css, /@media\(max-width:760px\)[\s\S]*\.children-heading \.primary \{ width:100%;/);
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
