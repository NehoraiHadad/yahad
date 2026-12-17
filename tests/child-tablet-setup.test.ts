import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChildTabletSetup } from '../web/ChildTabletSetup';

const child = { id: 'synthetic-a', name: 'ילד לדוגמה', groups: [{ id: 'g', title: 'קבוצה לדוגמה' }], ready: true };
const props = { child, loaded: true, stale: false, busy: false, origin: 'https://family.example.test', onPassword() {}, openChat() {}, navigate() {} };
/** Finds an element in the component's own tree (child components are not rendered) by its text. */
function findElement(node: React.ReactNode, match: (element: React.ReactElement<any>) => boolean): React.ReactElement<any> | undefined {
  if (!React.isValidElement(node)) return Array.isArray(node) ? node.map(item => findElement(item, match)).find(Boolean) : undefined;
  const element = node as React.ReactElement<any>;
  if (match(element)) return element;
  return React.Children.toArray(element.props.children).map(child => findElement(child, match)).find(Boolean);
}
const text = (node: React.ReactNode): string => typeof node === 'string' || typeof node === 'number' ? String(node)
  : Array.isArray(node) ? node.map(text).join('') : React.isValidElement(node) ? text((node.props as any).children) : '';
const render = (changes: Partial<React.ComponentProps<typeof ChildTabletSetup>> = {}) =>
  renderToStaticMarkup(React.createElement(ChildTabletSetup, { ...props, ...changes }));

test('tablet handoff groups three instructions and labels site address separately from parent navigation', () => {
  const html = render();
  assert.match(html, /aria-labelledby="tablet-setup-title"/);
  assert.match(html, /<ol class="tablet-setup-steps parent-card"/);
  assert.equal((html.match(/<li>/g) || []).length, 3);
  assert.match(html, /כתובת יחד<input readOnly="" dir="ltr" value="https:\/\/family.example.test"/);
  assert.match(html, /שם לכניסה<input readOnly="" dir="auto" value="ילד לדוגמה"/);
  assert.match(html, /לא בסיסמת ההורה/);
  assert.match(html, /אינו מאשר שהטאבלט התחבר/);
  assert.match(html, /<footer class="tablet-parent-navigation parent-card">/);
  assert.match(html, /ולא מחברת את הטאבלט/);
});

test('on the loopback entry the tablet is given the home address, its join page and the fingerprint', () => {
  const homeNetwork = { joinPage: 'http://192.168.4.25/', certificateSha256: 'AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB' };
  const html = render({ origin: 'http://127.0.0.1:47123', siteOrigin: 'https://192.168.4.25', homeNetwork });
  assert.match(html, /כתובת יחד<input readOnly="" dir="ltr" value="https:\/\/192.168.4.25"/);
  assert.ok(!html.includes('value="http://127.0.0.1'));
  assert.match(html, /פועלת רק במחשב הזה/);
  assert.match(html, /דף ההצטרפות<input readOnly="" dir="ltr" value="http:\/\/192.168.4.25\/"/);
  assert.ok(html.includes('value="AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB"'));
});

test('a parent on a Tailscale address gives the tablet that address, without home-network steps', () => {
  const homeNetwork = { joinPage: 'http://192.168.4.25/', certificateSha256: 'AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB' };
  const html = render({ origin: 'https://test-device.test-tailnet.ts.net', siteOrigin: 'https://192.168.4.25', homeNetwork });
  assert.match(html, /value="https:\/\/test-device.test-tailnet.ts.net"/);
  assert.doesNotMatch(html, /192.168.4.25|דף ההצטרפות|רשת ביתית/);
});

test('a server reachable from its computer only says how to add home-network access instead of a useless address', () => {
  for (const siteOrigin of [undefined, 'http://127.0.0.1:47123']) {
    const html = render({ origin: 'http://127.0.0.1:47123', siteOrigin });
    assert.doesNotMatch(html, /value="http:\/\/127/);
    assert.match(html, /מפעילים שוב במחשב הזה את התקנת יחד/);
  }
});

test('stale, loading and missing child states never expose actionable old credentials', () => {
  for (const changes of [{ stale: true }, { loaded: false }, { child: undefined }]) {
    const html = render(changes);
    assert.doesNotMatch(html, /tablet-login-field|איפוס הסיסמה של|החשבון מוכן לכניסה/);
    assert.match(html, /לשיחות של ההורה/);
  }
  assert.match(render({ child: undefined }), /לרשימת הילדים/);
  assert.match(render({ stale: true }), /ממתינים לאימות/);
});

test('missing grants and disconnected account expose correct next step without claiming readiness', () => {
  const noGroups = render({ child: { ...child, groups: [], ready: false } });
  assert.match(noGroups, /בוחרים לפחות שיחה אחת/);
  assert.match(noGroups, /לבחירת שיחות/);
  const disconnected = render({ child: { ...child, ready: false } });
  assert.match(disconnected, /לחיבור WhatsApp/);
  assert.doesNotMatch(disconnected, /החשבון מוכן לכניסה/);
});

test('selected child replacement changes login identity and password action atomically', () => {
  let target = '';
  const replacement = { ...child, id: 'synthetic-b', name: 'שם אחר <test>' };
  const tree = ChildTabletSetup({ ...props, child: replacement, onPassword: id => { target = id; } });
  const reset = findElement(tree, element => !!element.props.onClick && text(element.props.children).includes('איפוס הסיסמה של'))!;
  assert.ok(text(reset.props.children).includes(replacement.name));
  reset.props.onClick();
  assert.equal(target, replacement.id);
  const html = render({ child: replacement, busy: true });
  assert.match(html, /value="שם אחר &lt;test&gt;"/);
  assert.doesNotMatch(html, /value="ילד לדוגמה"/);
  assert.match(html, /<button[^>]*aria-disabled="true"[^>]*>[\s\S]*?איפוס הסיסמה של/);
});

test('a loopback origin is never offered to the tablet as its address', () => {
  for (const origin of ['http://localhost:3000', 'https://127.0.0.1', 'http://[::1]:3000']) {
    const html = render({ origin });
    assert.ok(!html.includes(`value="${origin}`), origin);
    assert.doesNotMatch(html, /פותחים בדפדפן בטאבלט את הכתובת הזו/);
    assert.match(html, /יחד זמינה כרגע רק במחשב שבו היא מותקנת/);
  }
});

test('paused child directs the parent to access management instead of WhatsApp connection', () => {
  const html = render({ child: { ...child, paused: true, ready: false } });
  assert.match(html, /הגישה לחשבון מושהית/);
  // The next step routes to the child's Account tab, where access is resumed, never to the connection.
  const tree = ChildTabletSetup({ ...props, child: { ...child, paused: true, ready: false }, navigate: route => { routes.push(route); } });
  const routes: unknown[] = [];
  const banner = findElement(tree, element => !!element.props.action)!;
  banner.props.action.props.onClick();
  assert.deepEqual(routes, [{ view: 'child', childId: child.id, tab: 'account' }]);
  assert.match(html, /לניהול הגישה/);
  assert.doesNotMatch(html, /לחיבור WhatsApp/);
  assert.doesNotMatch(html, /החשבון מוכן לכניסה/);
});

test('a name is the tablet address, with the home-network address and join steps as the fallback', () => {
  const fingerprint = 'AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB:AB';
  const homeNetwork = { joinPage: 'http://192.168.4.25/', certificateSha256: fingerprint, homeAddress: 'https://192.168.4.25' };
  // From this computer, on the name, or on the home-network address behind it: the tablet gets the name.
  for (const origin of ['http://127.0.0.1:47123', 'https://home.example.test', 'https://192.168.4.25']) {
    const html = render({ origin, siteOrigin: 'https://home.example.test', homeNetwork });
    assert.match(html, /כתובת יחד<input readOnly="" dir="ltr" value="https:\/\/home.example.test"/, origin);
    assert.match(html, /אם הכתובת לא נפתחת במכשיר/);
    assert.match(html, /כתובת הרשת הביתית<input readOnly="" dir="ltr" value="https:\/\/192.168.4.25"/);
    assert.match(html, /דף ההצטרפות<input readOnly="" dir="ltr" value="http:\/\/192.168.4.25\/"/);
    assert.doesNotMatch(html, /הטאבלט צריך להיות מחובר לאותה רשת ביתית/);
  }
  const html = render({ origin: 'http://127.0.0.1:47123', siteOrigin: 'https://home.example.test' });
  assert.doesNotMatch(html, /דף ההצטרפות|אם הכתובת לא נפתחת/);
});
