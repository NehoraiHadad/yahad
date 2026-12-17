import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { FamilySetup } from '../web/FamilySetup';

test('setup consistently labels password and ties name errors to name input', () => {
  const html = renderToStaticMarkup(React.createElement(FamilySetup, { onDone() {}, onClose() {} }));
  assert.match(html, /for="family-password">סיסמה/);
  assert.match(html, /for="family-confirmation">אישור הסיסמה/);
  assert.match(html, /aria-invalid="false" aria-describedby="account-name-hint family-error"/);
  assert.match(html, /id="account-name-hint"><span>שם אחד שמופיע באפליקציה/);
  assert.match(readFileSync(new URL('../web/styles/auth.css', import.meta.url), 'utf8'), /\.family-error > p \{[^}]*color: var\(--danger\)/);
});

test('sign-in follows the device scheme instead of pinning light', () => {
  const login = readFileSync(new URL('../web/auth/Login.tsx', import.meta.url), 'utf8');
  const layout = readFileSync(new URL('../web/auth/AuthLayout.tsx', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../web/styles/auth.css', import.meta.url), 'utf8');
  assert.doesNotMatch(login + layout, /data-scheme/);
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, 'tokens only');
  assert.match(css, /\.auth \{[^}]*color: var\(--ink\)/);
  assert.match(css, /\.auth \{[^}]*background: var\(--paper\)/);
});
