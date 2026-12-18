import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { sharingRows, WhatOthersSee } from '../web/parent/ChildAccount';
import { Switch } from '../web/ui';
import { markSharingNoteSeen, sharingNote, sharingNoteSeen } from '../web/chat/sharingNote';
import { syntheticStorage } from './helpers/composer-harness.ts';
import { errorText } from '../web/errorCatalog';

test('"what others see" has one switch per thing, each saying what others see and where', () => {
  assert.deepEqual(sharingRows.map(row => row.key), ['read', 'typing', 'polls']);
  for (const row of sharingRows) {
    const html = renderToStaticMarkup(React.createElement(Switch, { label: row.label, checked: true, onChange() {},
      description: row.consequence('Synthetic child') }));
    assert.match(html, /role="switch"/);
    assert.match(html, /aria-checked="true"/);
    assert.match(html, /aria-describedby=/);
    assert.match(html, /<bdi>Synthetic child<\/bdi>/, row.key);
    assert.match(html, /החשבון שלך/, row.key);
  }
  // Read receipts and votes reach the parent's own phone as well.
  assert.match(renderToStaticMarkup(React.createElement(React.Fragment, null, sharingRows[0].consequence('x'))), /בטלפון שלך/);
  assert.match(renderToStaticMarkup(React.createElement(React.Fragment, null, sharingRows[2].consequence('x'))), /בטלפון שלך/);
  // Before the settings are read, nothing can be switched.
  const loading = renderToStaticMarkup(React.createElement(WhatOthersSee, { child: { id: 'c', name: 'Synthetic' }, disabled: false }));
  assert.match(loading, /מה אחרים רואים/);
  assert.doesNotMatch(loading, /role="switch"/);
});

test('a child is told once what reading and typing show others', () => {
  syntheticStorage();
  const me = (role: 'parent' | 'child', sharing?: { read: boolean; typing: boolean; polls: boolean }, capabilities = { read: true, typing: true }) =>
    ({ user: { id: 'u', familyId: 'f', role, name: 'x' }, capabilities, sharing });
  assert.equal(sharingNote(me('parent')), null);
  assert.match(sharingNote(me('child', { read: true, typing: true, polls: true }))!, /נקראו ומתי מקלידים/);
  assert.match(sharingNote(me('child', { read: true, typing: false, polls: true }))!, /^האחרים בשיחה רואים מתי ההודעות נקראו,/);
  assert.match(sharingNote(me('child', { read: false, typing: true, polls: true }))!, /^האחרים בשיחה רואים מתי מקלידים כאן,/);
  assert.equal(sharingNote(me('child', { read: false, typing: false, polls: true })), null);
  assert.equal(sharingNote(me('child', { read: true, typing: true, polls: true }, { read: false, typing: false })), null);
  assert.equal(sharingNoteSeen('u'), false);
  markSharingNoteSeen('u');
  assert.equal(sharingNoteSeen('u'), true);
  assert.equal(sharingNoteSeen('other'), false);
});

test('a refused switch reads as the parent\'s choice', () => {
  assert.match(errorText('SHARING_OFF', 'child'), /ההורה כיבה/);
  assert.match(errorText('SHARING_OFF', 'parent'), /מה אחרים רואים/);
});
