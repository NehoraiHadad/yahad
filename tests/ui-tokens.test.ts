import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { runInNewContext } from 'node:vm';
// @ts-expect-error: plain ESM script without types.
import { renderTokensCss, readTokens, cssPath } from '../scripts/build-tokens.mjs';
import { THEME_COLOR } from '../web/ui/scheme.ts';

const tokens = readTokens();
const lum = (hex: string) =>
  [0, 2, 4]
    .map((i) => parseInt(hex.slice(1).slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
const ratio = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const uiCss = readdirSync('web/ui').filter((f) => f.endsWith('.css')).map((f) => [f, readFileSync(`web/ui/${f}`, 'utf8')] as const);

test('web/ui/tokens.css is exactly what docs/design/tokens.json generates', () => {
  assert.equal(readFileSync(cssPath, 'utf8'), renderTokensCss(tokens), 'drift: run node scripts/build-tokens.mjs');
});

test('every token pair passes the design contrast check', () => {
  const run = spawnSync(process.execPath, ['docs/design/tools/contrast.mjs'], { encoding: 'utf8' });
  assert.equal(run.status, 0, run.stdout + run.stderr);
});

test('avatar letters are at least 7:1 on their tint in both schemes', () => {
  for (const mode of ['light', 'dark'])
    for (const n of [1, 2, 3, 4]) {
      const t = tokens.avatar[mode];
      const r = ratio(t[`t${n}-ink`], t[`t${n}-bg`]);
      assert.ok(r >= 7, `${mode} t${n}: ${r.toFixed(2)}`);
    }
});

test('theme-color, manifest and the boot script use surface and paper from tokens.json', () => {
  assert.equal(THEME_COLOR.light.toUpperCase(), tokens.base.light.surface);
  assert.equal(THEME_COLOR.dark.toUpperCase(), tokens.base.dark.surface);
  const boot = readFileSync('web/public/scheme.js', 'utf8');
  assert.ok(boot.includes(`'${tokens.base.dark.surface}'`) && boot.includes(`'${tokens.base.light.surface}'`));
  const manifest = JSON.parse(readFileSync('web/public/manifest.webmanifest', 'utf8'));
  assert.equal(manifest.theme_color, tokens.base.light.surface);
  assert.equal(manifest.background_color, tokens.base.light.paper);
  assert.match(readFileSync('web/index.html', 'utf8'), new RegExp(`name="theme-color" content="${tokens.base.light.surface}"`));
});

test('foundation CSS: hex only in tokens.css, logical properties only, nothing under 13px', () => {
  for (const [name, css] of uiCss) {
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '');
    if (name !== 'tokens.css') assert.doesNotMatch(code, /#[0-9a-f]{3,8}\b/i, `${name} has a hex colour`);
    assert.doesNotMatch(code, /(margin|padding|border)-(left|right)|[^-](left|right)\s*:|text-align:\s*(left|right)/, `${name} uses a physical side`);
    for (const m of code.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)) assert.ok(Number(m[1]) >= 13, `${name}: font-size ${m[1]}px`);
  }
});

/** Runs web/public/scheme.js against a fake page. */
function boot(stored: Record<string, string>, systemDark: boolean) {
  const store = new Map(Object.entries(stored));
  const attrs = new Map<string, string>();
  let meta = '';
  runInNewContext(readFileSync('web/public/scheme.js', 'utf8'), {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => store.set(k, v),
      removeItem: (k: string) => store.delete(k),
    },
    window: { matchMedia: () => ({ matches: systemDark }) },
    document: {
      documentElement: { setAttribute: (k: string, v: string) => attrs.set(k, v), hasAttribute: (k: string) => attrs.has(k) },
      querySelector: () => ({ setAttribute: (_: string, v: string) => (meta = v) }),
    },
  });
  return { scheme: attrs.get('data-scheme'), theme: attrs.get('data-theme'), meta, store: Object.fromEntries(store) };
}

test('boot script follows the system by default and an explicit choice otherwise', () => {
  assert.deepEqual(boot({}, false), { scheme: 'light', theme: 'mint', meta: '#FFFFFF', store: {} });
  assert.equal(boot({}, true).scheme, 'dark');
  assert.equal(boot({}, true).meta, '#17221E');
  assert.equal(boot({ 'yachad-scheme': 'light' }, true).scheme, 'light');
  assert.equal(boot({ 'yachad-scheme': 'dark' }, false).scheme, 'dark');
  assert.equal(boot({ 'yachad-scheme': 'bogus' }, true).scheme, 'dark');
});

test('boot script migrates the 0.7 dark setting once', () => {
  // 0.7 wrote "true" only when the child turned dark on.
  assert.deepEqual(boot({ 'yachad-dark': 'true' }, false).store, { 'yachad-scheme': 'dark' });
  assert.equal(boot({ 'yachad-dark': 'true' }, false).scheme, 'dark');
  // "false" was written on every visit, so it means "never chose": follow the system.
  const off = boot({ 'yachad-dark': 'false' }, true);
  assert.deepEqual([off.scheme, off.store], ['dark', {}]);
  // A newer explicit choice wins over the old key.
  assert.deepEqual(boot({ 'yachad-dark': 'true', 'yachad-scheme': 'light' }, true).store, { 'yachad-scheme': 'light' });
});
