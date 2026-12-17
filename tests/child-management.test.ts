import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { ChildChats } from '../web/ChildManagement';
import { AccountSettings } from '../web/AccountSettings';
import { ChildActionGuard, confirmedChildGrant, reconcileChildSelection } from '../web/childManagementState';
import { familyProgress, type FamilyOverview } from '../web/FamilyProgress';
import { ChildDetail } from '../web/parent/ChildDetail';
import { ChildList } from '../web/parent/ChildList';
import { ToastProvider } from '../web/ui';

const overview = (): FamilyOverview => ({ state: 'connected', children: [
  { id: 'a', name: 'יעל לדוגמה' }, { id: 'b', name: 'נועם לדוגמה' },
], groups: [{ id: 'one', title: 'משפחה סינתטית' }, { id: 'two', title: 'כיתה סינתטית' }, { id: '972500000000@c.us', title: 'סבתא סינתטית', kind: 'direct' }],
grants: [{ user_id: 'a', group_id: 'one' }, { user_id: 'b', group_id: 'two' }] });
const shared = () => { const data = overview(); data.grants.push({ user_id: 'b', group_id: 'one' }); return data; };
const features = { safety: null, available: true, refresh() {}, setUnread() {} };
const child = (data: FamilyOverview, id: string) => familyProgress(data).children.find(item => item.id === id)!;
const chats = (data = overview(), id = 'a', overrides: Record<string, unknown> = {}) => renderToStaticMarkup(React.createElement(ToastProvider, null,
  React.createElement(ChildChats, { data, child: child(data, id), busy: false, stale: false, features,
    onGrant: async () => ({ ok: true as const }), onGrantMany: async () => ({ granted: 0 }), onRefresh() {}, onChanged() {}, ...overrides })));
const list = (data: FamilyOverview | null, overrides: Record<string, unknown> = {}) => renderToStaticMarkup(React.createElement(ChildList, {
  children: data ? familyProgress(data).children : [], usage: {}, selected: '', loading: !data, stale: false, busy: false,
  navigate() {}, onAdd() {}, onRetry() {}, ...overrides }));
const detail = (data: FamilyOverview | null, id: string, overrides: Record<string, unknown> = {}) => renderToStaticMarkup(React.createElement(ToastProvider, null,
  React.createElement(ChildDetail, { me: { user: { id: 'parent', name: 'הורה', role: 'parent' }, connector: 'mock' } as any, data, child: data ? child(data, id) : undefined,
    route: { view: 'child', childId: id, tab: 'chats' }, navigate() {}, busy: false, stale: false, createdChild: '', photoRetryKey: '', usage: undefined, features,
    wide: false, openChat() {}, onSettings() {}, onRetry() {}, onRefreshCatalog() {}, onAccess: async () => ({ ok: true as const }),
    onGrant: async () => ({ ok: true as const }), onGrantMany: async () => ({ granted: 0 }), onIdentity: async () => {}, onChanged() {}, ...overrides })));
const switches = (html: string) => [...html.matchAll(/role="switch"[^>]*aria-checked="(true|false)"[^>]*>/g)].map(match => match[0]);

test('child detail names the child, its tabs, and lists only its own chats with a switch each', () => {
  const html = detail(overview(), 'a');
  assert.match(html, /data-screen-title="true" dir="auto">יעל לדוגמה/);
  for (const tab of ['שיחות', 'זמן', 'חשבון', 'טאבלט']) assert.match(html, new RegExp(`role="tab"[^>]*><span>${tab}</span>`), tab);
  assert.match(html, /aria-selected="true"[^>]*><span>שיחות</);
  const own = chats(shared());
  assert.ok(own.includes('משפחה סינתטית'));
  assert.ok(!own.includes('כיתה סינתטית'), 'a sibling chat is not listed for this child');
  assert.equal(switches(own).length, 1);
  assert.match(switches(own)[0], /aria-checked="true"/);
  assert.ok(own.includes('גם אצל נועם לדוגמה'), 'a chat another child has says so');
  for (const text of ['קבוצות', 'שיחות פרטיות', 'הוספה לפי מספר טלפון', 'בחירת שיחות']) assert.ok(own.includes(text), text);
  assert.ok(!own.includes('האפליקציה מוחקת'));
});

test('switching child renders only that child grants, without copying sibling approvals', () => {
  const html = chats(shared(), 'b');
  assert.ok(html.includes('כיתה סינתטית') && html.includes('משפחה סינתטית'));
  assert.equal(switches(html).length, 2);
  assert.ok(switches(html).every(item => item.includes('aria-checked="true"')));
  assert.ok(!chats(overview(), 'a').includes('כיתה סינתטית'));
});

test('private chats are their own section and the phone row hides when the server lacks the route', () => {
  const data = overview(); data.grants.push({ user_id: 'a', group_id: '972500000000@c.us' });
  const html = chats(data, 'a');
  assert.ok(html.indexOf('סבתא סינתטית') > html.indexOf('שיחות פרטיות'));
  assert.ok(!chats(data, 'a', { features: { ...features, available: false } }).includes('הוספה לפי מספר טלפון'));
});

test('loading, failed load, zero children, created child and stale snapshots have explicit safe states', () => {
  assert.match(list(null), /class="y-skeleton-rows" aria-busy="true"/);
  assert.ok(!list(null).includes('הוספה'), 'no add while the family is unknown');
  const failed = list(null, { stale: true });
  assert.ok(failed.includes('לא הצלחנו לטעון את הילדים')); assert.ok(failed.includes('ניסיון נוסף'));
  const empty = list({ ...overview(), children: [], grants: [] });
  assert.ok(empty.includes('הוספת ילד או ילדה')); assert.ok(!empty.includes('role="switch"'));
  assert.ok(detail(overview(), 'a', { createdChild: 'a' }).includes('החשבון של <bdi>יעל לדוגמה</bdi> נוצר'));
  assert.ok(detail(null, 'a', { stale: true }).includes('לא הצלחנו לטעון את החשבון'));
  assert.ok(detail({ ...overview(), children: [] }, 'a').includes('החשבון הזה לא נמצא'));
  const stale = chats(shared(), 'b', { stale: true });
  assert.ok(!stale.includes('מוכן לכניסה בטאבלט'));
  assert.equal(switches(stale).filter(item => item.includes('aria-disabled="true"')).length, 2);
  assert.match(stale, /aria-disabled="true"[^>]*><span class="y-btn__icon"[\s\S]*?בחירת שיחות/);
  assert.match(list(overview(), { stale: true }), /aria-disabled="true"[^>]*>[\s\S]*?הוספה/);
});

test('selection survives reorder/rename/refresh but chooses a pending known child if removed', () => {
  const data = overview();
  assert.equal(reconcileChildSelection(data, 'b'), 'b');
  data.children.reverse(); data.children[0].name = 'שם חדש';
  assert.equal(reconcileChildSelection(data, 'b'), 'b');
  data.children.push({ id: 'new', name: 'חדש' });
  assert.equal(reconcileChildSelection(data, 'missing'), 'new');
  data.grants.push({ user_id: 'new', group_id: 'removed-group' });
  assert.equal(reconcileChildSelection(data, 'missing'), 'new');
  assert.equal(reconcileChildSelection({ ...data, children: [] }, 'a'), '');
});

test('confirmation needs the exact child/group in a fresh server snapshot, including revoke', () => {
  const data = overview(), grant = { childId: 'a', groupId: 'one', allowed: true };
  assert.equal(confirmedChildGrant(data, grant, false), true);
  assert.equal(confirmedChildGrant(data, grant, true), false);
  assert.equal(confirmedChildGrant(data, { ...grant, childId: 'b' }, false), false);
  assert.equal(confirmedChildGrant(data, { ...grant, allowed: false }, false), false);
  data.grants = data.grants.filter(item => item.user_id !== 'a');
  assert.equal(confirmedChildGrant(data, { ...grant, allowed: false }, false), true);
  assert.equal(confirmedChildGrant(data, { ...grant, childId: 'deleted', allowed: false }, false), false);
  assert.equal(confirmedChildGrant(data, { ...grant, groupId: 'deleted', allowed: false }, false), false);
});

test('repeated clicks are rejected synchronously and stale completions cannot finish newer work', () => {
  const guard = new ChildActionGuard(), first = guard.begin()!;
  assert.equal(guard.begin(), null);
  guard.invalidate(); // switching account or unmounting/cancelling
  const second = guard.begin()!;
  assert.equal(guard.finish(first), false);
  assert.equal(guard.begin(), null);
  assert.equal(guard.finish(second), true);
  assert.notEqual(guard.begin(), null);
});

test('direct password action opens the selected child password form, never the parent form', () => {
  const html = renderToStaticMarkup(React.createElement(AccountSettings, {
    children: overview().children, initialChildId: 'b', initialMode: 'password', onClose() {},
  }));
  assert.match(html, /<option value="b" selected="">נועם לדוגמה/);
  assert.ok(html.includes('סיסמה חדשה'));
  assert.ok(!html.includes('סיסמה נוכחית'));
  assert.equal((html.match(/autoComplete="new-password"/g) || []).length, 2);
});

test('a removed initial child never silently falls back to changing the parent account', () => {
  const html = renderToStaticMarkup(React.createElement(AccountSettings, {
    children: overview().children, initialChildId: 'removed-child', initialMode: 'password', onClose() {},
  }));
  assert.ok(html.includes('החשבון הזה כבר אינו זמין'));
  assert.ok(!html.includes('סיסמה נוכחית'));
  assert.ok(!html.includes('הגדרות החשבון שלי'));
  assert.match(html, /class="primary" disabled=""/);
});

test('long synthetic names are escaped and the parent styles keep responsive, logical layout', () => {
  const data = overview(); data.children[0].name = '<script>synthetic</script>';
  for (const html of [list(data), chats(data, 'a'), detail(data, 'a')]) {
    assert.ok(html.includes('&lt;script&gt;synthetic&lt;/script&gt;'));
    assert.ok(!html.includes('<script>'));
  }
  const css = readFileSync(new URL('../web/styles/parent.css', import.meta.url), 'utf8');
  assert.match(css, /focus-visible/);
  assert.match(css, /text-align:\s*start/);
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, 'tokens only');
  assert.doesNotMatch(css, /(margin|padding|border)-(left|right)|(^|[^-])(left|right):/m, 'logical sides only');
  const main = readFileSync(new URL('../web/main.tsx', import.meta.url), 'utf8');
  const shared = main.lastIndexOf("import './styles/");
  assert.ok(shared >= 0 && shared < main.indexOf("import './child-management.css'"));
  const source = readFileSync(new URL('../web/parent/Parent.tsx', import.meta.url), 'utf8');
  // Grants are reconciled with one fresh overview; the selected child comes from the URL.
  assert.ok(source.includes("familyProgress(data).children.find(item => item.id === route.childId)"));
});

test('maximum-sized family keeps every child reachable as a link to its own page', () => {
  const data = overview(); data.children = Array.from({ length: 20 }, (_, i) => ({ id: `child-${i}`, name: `ילד סינתטי ${i}` }));
  const html = list(data, { selected: 'child-19' });
  assert.equal((html.match(/class="child-row( is-selected)?"/g) || []).length, 20);
  for (let i = 0; i < 20; i++) assert.ok(html.includes(`href="#/child/child-${i}/chats"`));
  assert.match(html, /aria-current="page"[^>]*>[\s\S]*?ילד סינתטי 19/);
});
