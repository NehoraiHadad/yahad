import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChatPicker } from '../web/GroupPicker.js';
import { ToastProvider } from '../web/ui/index.js';
import { appStyles } from './helpers/web-styles.js';

// Structural guards, not browser geometry/visual acceptance. In a long list,
// absolute checkboxes must remain inside the list's overflow clipping chain.
const css = appStyles()
  .replace(/\/\*[\s\S]*?\*\//g, '');
function rules(selector: string): string[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
    .filter(([, selectors]) => selectors.split(',').some(value => value.trim() === selector))
    .map(([, , declarations]) => declarations);
}
function property(selector: string, name: string): string | undefined {
  const values = rules(selector).flatMap(rule => rule.split(';'))
    .map(declaration => declaration.split(':').map(value => value.trim()))
    .filter(([key]) => key === name);
  return values.at(-1)?.[1];
}

test('picker checkboxes are real, visible controls inside each row', () => {
  // Native checkboxes, never visually hidden 1px inputs that could escape list clipping.
  for (const rule of rules('.picker-row input')) {
    assert.doesNotMatch(rule, /position:\s*absolute|display:\s*none|opacity:\s*0/);
    assert.match(rule, /inline-size:\s*24px/);
  }
  assert.match(rules('.picker-row').join(''), /min-block-size:\s*64px/, 'rows stay comfortable touch targets');
  assert.notEqual(property('.picker-row', 'overflow'), 'hidden', 'Do not clip the visible keyboard focus ring');
});

test('the chat picker is full screen on phones with its controls kept in view', () => {
  assert.match(rules('.chat-picker .y-modal__panel').join(''), /block-size:\s*100dvh/);
  assert.equal(property('.chat-picker__controls', 'position'), 'sticky');
  assert.notEqual(property('.parent-page', 'overflow'), 'hidden', 'Real admin content must stay reachable');
  assert.equal(property('.parent-detail', 'overflow'), 'auto');
});

test('long, filtered, and cleared chat lists retain native labelled keyboard controls', () => {
  const groups = Array.from({ length: 180 }, (_, i) => ({ id: `synthetic-${i}@g.us`, title: `שיחה ${i}` }));
  const render = (visible: typeof groups) => renderToStaticMarkup(React.createElement(ToastProvider, null, React.createElement(ChatPicker, {
    open: true, onClose() {}, groups: visible, grants: [{ user_id: 'synthetic-child', group_id: groups[179].id }], children: [],
    childId: 'synthetic-child', childName: 'ילד סינתטי', busy: false, onConfirm: async () => ({ granted: 0 }),
  })));
  for (const visible of [groups, [groups[179]], [groups[0]], [], groups]) {
    const html = render(visible);
    const offered = visible.filter(group => group.id !== groups[179].id).length;
    assert.equal((html.match(/<label class="picker-row/g) || []).length, offered);
    assert.equal((html.match(/<input type="checkbox"/g) || []).length, offered);
    assert.doesNotMatch(html, /<input[^>]*(?:hidden=|tabindex="-1"|disabled="")/);
    assert.equal((html.match(/checked=""/g) || []).length, 0, 'nothing is pre-selected');
  }
});

// Tablet instructions must remain available on the device being set up.
test('child login details are not hidden by responsive styles', () => {
  for (const rule of rules('.tablet-login-field'))
    assert.doesNotMatch(rule, /display:\s*none|visibility:\s*hidden/);
  assert.match(rules('.tablet-login-field input').join(''), /min-inline-size:\s*0/);
  assert.match(rules('.tablet-login-field input').join(''), /(^|;|\s)inline-size:\s*100%/);
  assert.match(rules('.tablet-setup bdi').join(''), /overflow-wrap:\s*anywhere/);
  assert.match(rules('.tablet-setup-steps').join(''), /grid-template-columns:\s*1fr/);
});
