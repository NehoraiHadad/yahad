import { test } from 'node:test';
import assert from 'node:assert/strict';

// A browser history small enough to read: back() lands later, as in a browser.
const entries: any[] = [{ route: 'home' }], listeners: ((e: any) => void)[] = [];
let at = 0;
const history = {
  get state() { return entries[at]; },
  pushState(s: any) { entries.splice(++at); entries[at] = s; },
  replaceState(s: any) { entries[at] = s; },
  back() { history.go(-1); },
  forward() { history.go(1); },
  go(step: number) { setImmediate(() => { if (!entries[at + step]) return; at += step; const e = { state: entries[at], stopped: false, stopImmediatePropagation() { this.stopped = true; } };
    for (const l of listeners) { if (e.stopped) break; l(e); } }); },
};
(globalThis as any).window = { history, addEventListener: (type: string, l: any) => { if (type === 'popstate') listeners.push(l); } };
(globalThis as any).document = { addEventListener() {} };
const { openLayer, closeLayer, appHistory } = await import('../web/ui/layers.ts');
let seen = 0; listeners.push(() => seen++);
// Each way back takes one turn of the event loop.
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(r => setImmediate(r)); };

test('two layers that close together leave no dead entry, in either order', async () => {
  for (const reverse of [false, true]) {
    const ids = [openLayer(() => {}), openLayer(() => {})];
    for (const id of reverse ? [...ids].reverse() : ids) closeLayer(id);
    await settle();
    assert.equal(at, 0); assert.equal(history.state.route, 'home'); assert.equal(seen, 0, 'the app never sees these');
  }
});

test('navigating from a layer replaces its entry; navigating just after closing waits for the way back', async () => {
  const id = openLayer(() => {});
  appHistory.pushState({ route: 'child' }, ''); closeLayer(id); await settle();
  assert.equal(history.state.route, 'child'); assert.equal(at, 1);
  closeLayer(openLayer(() => {}));
  appHistory.pushState({ route: 'next' }, ''); await settle();
  assert.equal(history.state.route, 'next'); assert.equal(at, 2);
});

test('back and forward pass an entry whose layer has closed, in the direction pressed', async () => {
  // A sheet with a dialog over it; the dialog leads to a page, and the sheet closes.
  const start = at, sheet = openLayer(() => {}), dialog = openLayer(() => {});
  appHistory.pushState({ route: 'page' }, ''); closeLayer(dialog); closeLayer(sheet); await settle();
  assert.equal(history.state.route, 'page');
  history.back(); await settle(); assert.equal(at, start);
  history.forward(); await settle(); assert.equal(history.state.route, 'page');
  // At the end of the history there is nothing to go forward to.
  closeLayer(openLayer(() => {})); await settle();
  const end = at; history.forward(); await settle(); assert.equal(at, end);
  appHistory.pushState({ route: 'after' }, ''); assert.equal(history.state.route, 'after');
});
