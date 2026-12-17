import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChatPicker, filterGroups, holders } from '../web/GroupPicker.js';
import { ToastProvider } from '../web/ui/index.js';

const groups = [{ id: 'a@g.us', title: 'משפחה' }, { id: 'b@g.us', title: 'School' }, { id: 'c@g.us', title: 'משפחה' },
  { id: '111@c.us', title: 'סבתא', kind: 'direct' as const }];
const grants = [{ user_id: 'child', group_id: 'a@g.us' }, { user_id: 'other-child', group_id: 'b@g.us' }];
const children = [{ id: 'child', name: 'ילד סינתטי' }, { id: 'other-child', name: 'אחות סינתטית' }];
const render = (props: Partial<Parameters<typeof ChatPicker>[0]> = {}) => renderToStaticMarkup(React.createElement(ToastProvider, null,
  React.createElement(ChatPicker, { open: true, onClose() {}, groups, grants, children, childId: 'child', childName: 'ילד סינתטי', busy: false,
    onConfirm: async () => ({ granted: 0 }), ...props })));

test('group search preserves stable IDs and duplicates and never rewrites grants', () => {
  assert.deepEqual(filterGroups(groups, '  SCHOOL  ').map(g => g.id), ['b@g.us']);
  assert.deepEqual(filterGroups(groups, 'משפחה').map(g => g.id), ['a@g.us', 'c@g.us']);
  assert.deepEqual(filterGroups(groups, '  '), groups);
  assert.deepEqual(filterGroups(groups, 'missing'), []);
  render();
  assert.deepEqual(grants.map(g => g.group_id), ['a@g.us', 'b@g.us']);
});

test('picker offers only chats the child does not have, unchecked, and says who already has one', () => {
  const html = render();
  assert.ok(!html.includes('value="a@g.us"') && (html.match(/type="checkbox"/g) || []).length === 2, 'owned chat excluded, two groups left');
  assert.equal((html.match(/checked=""/g) || []).length, 0);
  assert.ok(html.includes('כבר אצל אחות סינתטית'));
  assert.ok(html.includes('קבוצות (2)') && html.includes('פרטיות (1)'));
  assert.ok(html.includes('בוחרים שיחות להוספה'));
  assert.ok(/<button[^>]*aria-disabled="true"[^>]*><span class="y-btn__label">בוחרים שיחות להוספה/.test(html), 'confirm disabled until something is chosen');
  assert.deepEqual(holders('b@g.us', grants, children, 'child'), ['אחות סינתטית']);
  assert.deepEqual(holders('b@g.us', grants, children, 'other-child'), []);
});

test('empty picker explains what to do', () => {
  const html = render({ groups: [], grants: [] });
  assert.ok(html.includes('אין שיחות ברשימה'));
});
