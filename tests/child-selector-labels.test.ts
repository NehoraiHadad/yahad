import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AccountSettings } from '../web/AccountSettings.js';
import { FamilyProgress, familyProgress, type FamilyOverview } from '../web/FamilyProgress.js';
import { ChildList } from '../web/parent/ChildList.js';

const children = [
  { id: 'unique-id', name: 'יעל' },
  { id: 'second-id', name: 'נועם לוי' },
  { id: 'third-id', name: 'נועם כהן' },
];
const overview = (): FamilyOverview => ({ state: 'connected', children, groups: [], grants: [] });

test('account selector shows the sole canonical name and preserves account IDs', () => {
  const html = renderToStaticMarkup(React.createElement(AccountSettings, { children, onClose() {} }));
  for (const child of children) assert.ok(html.includes(`<option value="${child.id}">${child.name}</option>`));
  assert.ok(!html.includes('שם לתצוגה'));
});

test('child rows link each child by stable ID and show the canonical name once', () => {
  const html = renderToStaticMarkup(React.createElement(ChildList, {
    children: familyProgress(overview()).children, usage: {}, selected: 'third-id', loading: false, stale: false, busy: false,
    navigate() {}, onAdd() {}, onRetry() {},
  }));
  for (const child of children) {
    assert.ok(html.includes(`href="#/child/${child.id}/chats"`), child.id);
    assert.equal(html.split(`>${child.name}</strong>`).length - 1, 1, child.name);
  }
  assert.equal((html.match(/aria-current="page"/g) || []).length, 1);
});

test('setup next action identifies the pending child by the same canonical name', () => {
  const data = overview();
  data.groups = [{ id: 'group', title: 'שיחה סינתטית' }];
  data.grants = [{ user_id: 'unique-id', group_id: 'group' }];
  const html = renderToStaticMarkup(React.createElement(FamilyProgress, {
    data, busy: false, stale: false, onAdd() {}, navigate() {},
  }));
  assert.ok(html.includes('בחירת שיחות עבור נועם כהן'));
});
