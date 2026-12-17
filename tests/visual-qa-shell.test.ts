import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { ErrorToast } from '../web/ErrorToast';
import { recoverDialogFocus } from '../web/useDialogFocus';

test('toast has a keyboard-operable explicit dismiss button and a bounded lifetime', () => {
  const html = renderToStaticMarkup(React.createElement(ErrorToast, { error: { text: 'synthetic error' }, onDismiss() {} }));
  assert.match(html, /role="alert"/);
  assert.match(html, /<button type="button" class="icon-button" aria-label="סגירת הודעה"/);
  const source = readFileSync(new URL('../web/ErrorToast.tsx', import.meta.url), 'utf8');
  assert.match(source, /setTimeout\(\(\) => dismiss.current\(\), 8000\)/);
  assert.match(source, /clearTimeout\(timer\)/);
});

test('focus recovers from body or a disabled submitting control without stealing an external focus target', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const body = {}, field = { disabled: false, focused: 0, focus() { this.focused++; } }, disabled = { disabled: true }, outside = {};
  const dialog = { contains: (element: unknown) => element === field || element === disabled, querySelector: () => field };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: { body } });
  try {
    recoverDialogFocus(dialog as unknown as HTMLElement, body as Element);
    assert.equal(field.focused, 1);
    recoverDialogFocus(dialog as unknown as HTMLElement, disabled as unknown as Element);
    assert.equal(field.focused, 2);
    recoverDialogFocus(dialog as unknown as HTMLElement, field as unknown as Element);
    recoverDialogFocus(dialog as unknown as HTMLElement, outside as Element);
    assert.equal(field.focused, 2);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else Reflect.deleteProperty(globalThis, 'document');
  }
});

test('account heading isolates and wraps long names without shrinking its close control', () => {
  const source = readFileSync(new URL('../web/AccountSettings.tsx', import.meta.url), 'utf8');
  assert.match(source, /החשבון של <bdi>\{childLabel\(selected\)\}<\/bdi>/);
  const css = readFileSync(new URL('../web/styles/ui.css', import.meta.url), 'utf8');
  assert.match(css, /\.account-settings \.modal-top h2 \{ display:block; flex:1; min-width:0; overflow-wrap:anywhere;/);
  assert.match(css, /\.account-settings \.modal-top \.icon-button \{ flex:0 0 auto;/);
});

test('error notification reserves layout space rather than overlaying composer or navigation', () => {
  const base = readFileSync(new URL('../web/styles/base.css', import.meta.url), 'utf8');
  const ui = readFileSync(new URL('../web/styles/ui.css', import.meta.url), 'utf8');
  const source = readFileSync(new URL('../web/app/App.tsx', import.meta.url), 'utf8');
  assert.match(source, /className="app-shell"[\s\S]*<ErrorToast[\s\S]*className="app-content"/);
  assert.match(base, /\.app-shell \{ height:100dvh; display:flex; flex-direction:column; overflow:hidden;/);
  assert.match(base, /\.app-content \{ flex:1; min-height:0; overflow:auto;/);
  assert.match(base, /\.app-content > \.chat-app \{ height:100%;/);
  assert.match(base, /\.app-shell:has\(\.chat-app\) \{ height:calc\(100dvh - 50px\);/);
  const notice = ui.slice(ui.indexOf('.toast {'), ui.indexOf('.error {'));
  assert.doesNotMatch(notice, /position:\s*(fixed|absolute)|bottom:|transform:/);
  assert.match(notice, /flex: 0 0 auto/);
  assert.match(notice, /max-height:min\(20dvh, 10rem\); overflow:auto; overflow-wrap:anywhere/);
});
