import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ConnectionGuidance } from '../web/ConnectionGuidanceView';
import { familyProgress, type FamilyOverview } from '../web/FamilyProgress';
import { familySetupAvailable } from '../web/childManagementState';
import { ChildAccount } from '../web/parent/ChildAccount';
import { connectionHealthy, connectionLabel } from '../web/parent/ConnectionCard';
import { ToastProvider } from '../web/ui';

// Execute the real Home render (and the real connection card inside it) with deterministic
// hooks, then inspect the connection card and the real guidance component's rendered output.
// This is not browser geometry/focus QA.
function home(sample: { failed?: boolean; stale?: boolean; online?: boolean; loading?: boolean; state?: string; qr?: string | null; paused?: boolean; children?: FamilyOverview['children']; groups?: FamilyOverview['groups']; linked?: boolean; disconnect?: string } = {}) {
  const declare = (file: string, name: string) => {
    const path = `../web/parent/${file}.tsx`;
    const source = ts.createSourceFile(path, readFileSync(new URL(path, import.meta.url), 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const declaration = source.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name);
    assert.ok(declaration, name);
    return declaration;
  };
  const declarations = [declare('Home', 'statusLine'), declare('Home', 'HomeScreen'), declare('ConnectionCard', 'ConnectionCard')];
  const context: Record<string, any> = {};
  const tags = (node: ts.Node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && ts.isIdentifier(node.tagName) && /^[A-Z]/.test(node.tagName.text))
      context[node.tagName.text] = () => null;
    ts.forEachChild(node, tags);
  };
  declarations.forEach(tags);
  const child = { id: 'a', name: 'Synthetic child', paused: !!sample.paused, accessRevision: sample.paused ? 1 : 0 };
  const data = sample.loading ? null : { state: sample.state || 'connected', children: sample.children ?? [child], groups: sample.groups ?? [], grants: [], linked: sample.linked, disconnect: sample.disconnect };
  const module = { exports: {} };
  Object.assign(context, {
    module, exports: module.exports, require: createRequire(new URL('../web/parent/Home.tsx', import.meta.url)),
    useAlerts: () => ({ items: [], missing: false }), useStorage: () => null,
    familyProgress, familySetupAvailable, connectionHealthy, connectionLabel, greeting: () => 'שלום',
    formatRoute: () => '#/', cx: (...names: unknown[]) => names.filter(Boolean).join(' '), stateLabels: { connected: 'מחובר' },
  });
  // The real connection card replaces its stub, so its output is inspected as part of Home.
  delete context.ConnectionCard;
  const body = declarations.map(node => node.getText().replace(/^export /, '')).join('\n');
  const code = ts.transpileModule(body + '\nmodule.exports={HomeScreen,ConnectionCard};', {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(code, context);
  const { HomeScreen, ConnectionCard } = context.module.exports;
  const connects: number[] = [];
  const stale = !!sample.failed || !!sample.stale;
  const tree = HomeScreen({ me: { user: { id: 'synthetic-parent' }, connector: 'mock' }, data, qr: sample.qr ?? null, busy: false, stale, failed: !!sample.failed,
    browserOnline: sample.online !== false, showChildren: true, usage: {}, features: { safety: null, available: false, refresh() {}, setUnread() {} }, revision: 0,
    navigate() {}, openChat() {}, onAdd() {}, onRetry() {}, onConnect: () => connects.push(1) });
  const nodes = (node: any): any[] => !node || typeof node !== 'object' ? [] : node.type === ConnectionCard ? nodes(ConnectionCard(node.props)) : [node, ...[node.props?.children, node.props?.action].flat(Infinity).flatMap(nodes)];
  const all = nodes(tree);
  const card = all.find(node => node.props?.className === 'parent-card connection-card');
  const guidance = all.find(node => node.type === context.ConnectionGuidance);
  const pill = card && nodes(card).find(node => node.type === context.Badge);
  const connect = card && nodes(card).find(node => node.type === context.Button && node.props.variant === 'primary');
  const banner = all.find(node => node.type === context.Banner && node.props.tone === 'warning');
  return { card, guidance, pill, connect, banner, all, context, connects,
    childList: all.find(node => node.type === context.ChildList),
    html: () => renderToStaticMarkup(React.createElement(ConnectionGuidance, guidance.props)) };
}

test('Parent feeds Home its fresh-read flags and the real connect action', () => {
  const source = readFileSync(new URL('../web/parent/Parent.tsx', import.meta.url), 'utf8');
  assert.ok(source.includes('stale={overviewStale} failed={overviewFailed} browserOnline={browserOnline}'));
  assert.ok(source.includes("onConnect={() => void act('/parent/connect')}"));
});

test('a failed overview or offline browser never claims connected and shows guidance on first setup', () => {
  for (const sample of [{ failed: true }, { online: false }]) {
    // Existing family: the home warns instead of saying "all connected".
    const h = home(sample);
    assert.ok(h.banner, 'a warning banner replaces the quiet state');
    assert.doesNotMatch(JSON.stringify(h.banner.props.title), /^"?WhatsApp: מחובר/);
    assert.equal(h.all.some(node => node.props?.className === 'connected-note'), false);
    // First setup: the connection card shows guidance for the actual cause.
    const first = home({ ...sample, state: 'idle', children: [] });
    assert.ok(!['מחובר'].includes(first.pill.props.children));
    assert.match(first.html(), new RegExp(sample.failed ? 'server_no_answer' : 'device_offline'));
  }
});

test('a healthy connected overview remains quiet', () => {
  const h = home();
  assert.equal(h.banner, undefined);
  assert.equal(h.card, undefined, 'the connection card lives in Settings once the family is set up');
  assert.ok(connectionHealthy({ state: 'connected', children: [], groups: [], grants: [] }, false, true));
  assert.ok(!connectionHealthy({ state: 'connected', children: [], groups: [], grants: [], disconnect: 'done' }, false, true));
});

test('first setup passes actual QR visibility; child access management stays available while QR is unavailable', () => {
  const missing = home({ state: 'qr', children: [], linked: true });
  assert.equal(missing.guidance.props.input.qrVisible, false);
  assert.match(missing.html(), /qr_pending/);
  assert.match(missing.html(), /קוד ה־QR עדיין לא זמין/);
  assert.doesNotMatch(missing.html(), /סרקו|מכשירים מקושרים|לקשר מכשיר/);
  assert.equal(missing.all.some(node => node.type === 'img' && node.props.src), false);
  const visible = home({ state: 'qr', qr: 'data:synthetic-qr', children: [], linked: true });
  assert.equal(visible.guidance.props.input.qrVisible, true);
  assert.match(visible.html(), /scan_qr/);
  assert.ok(visible.all.some(node => node.type === 'img' && node.props.src === 'data:synthetic-qr'));
  // A paused child's account tab keeps the access control whatever the connection state.
  const paused = { ...familyProgress({ state: 'qr', children: [{ id: 'a', name: 'Synthetic child', paused: true, accessRevision: 1 }], groups: [], grants: [] }).children[0] };
  const html = renderToStaticMarkup(React.createElement(ToastProvider, null, React.createElement(ChildAccount, { child: paused, busy: false, stale: false,
    features: { safety: null, available: false, refresh() {}, setUnread() {} }, onSettings() {}, onAccess: async () => ({ ok: true as const }), onIdentity: async () => {}, onDeleted() {} })));
  assert.match(html, /גישה לחשבון/);
  assert.match(html, /הפעלת הגישה מחדש/);
});

test('first setup renders connection before any child controls and waits for a confirmed connection', () => {
  for (const state of ['idle', 'connecting', 'qr', 'reconnecting', 'needs_pairing', 'conflict']) {
    const h = home({ state, children: [], linked: true });
    assert.equal(h.childList, undefined, state);
    assert.ok(h.all.some(node => node.props?.['aria-label'] === 'השלבים הבאים'), state);
    assert.ok(h.card, state);
    assert.equal(h.connect.props.disabled, ['connecting', 'reconnecting', 'qr'].includes(state), state);
    h.connect.props.onClick();
    assert.equal(h.connects.length, 1, state);
  }
  const connected = home({ state: 'connected', children: [] });
  assert.ok(connected.childList);
  assert.equal(connected.all.some(node => node.props?.['aria-label'] === 'השלבים הבאים'), false);
  assert.equal(connected.all.find(node => node.type === connected.context.FamilyProgress).props.data.state, 'connected');
});

test('reload and screen re-entry derive setup from server evidence; a linking attempt is not a completed connection', () => {
  for (let entry = 0; entry < 2; entry++) {
    for (const sample of [
      { state: 'idle', children: [] },
      { state: 'connected', children: [] },
      { state: 'reconnecting', children: [], linked: true },
      { state: 'qr', children: [], linked: true },
      { state: 'connecting', children: [], linked: true },
      { state: 'needs_pairing', children: [{ id: 'saved', name: 'Saved synthetic child' }] },
      { state: 'idle', children: [], groups: [{ id: 'saved-group', title: 'Synthetic saved catalog' }] },
    ]) {
      const h = home(sample);
      assert.equal(!!h.childList, sample.state === 'connected' || !!sample.children.length || !!sample.groups?.length);
    }
  }
});

test('existing family management remains available through every disconnected state', () => {
  for (const state of ['idle', 'connecting', 'qr', 'reconnecting', 'needs_pairing', 'conflict']) {
    const h = home({ state });
    assert.ok(h.childList, state);
    assert.equal(h.childList.props.stale, false, state);
    assert.ok(h.banner, state);
    assert.ok(h.all.indexOf(h.banner) < h.all.indexOf(h.childList), 'the warning comes first');
  }
});

test('loading and stale reads do not enable connection mutations or first-child setup', () => {
  for (const sample of [{ loading: true }, { state: 'idle', children: [], failed: true }, { state: 'idle', children: [], online: false }]) {
    const h = home(sample);
    assert.equal(h.childList, undefined);
    assert.equal(h.connect.props.disabled, true);
  }
  const existing = home({ state: 'needs_pairing', failed: true });
  assert.equal(existing.childList.props.stale, true);
});
