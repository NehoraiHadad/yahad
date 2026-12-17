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
  assert.match(html, /aria-invalid="false" aria-describedby="account-name-help family-error"/);
  assert.match(readFileSync(new URL('../web/styles/auth.css', import.meta.url), 'utf8'), /\.family-form > \.error \{ color:#b14151; \}/);
});
