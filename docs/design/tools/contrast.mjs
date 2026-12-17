#!/usr/bin/env node
// Computes WCAG 2.1 contrast for every token pair the UI actually uses.
// Usage: node docs/design/tools/contrast.mjs [--markdown]. Exits 1 if any pair misses its target.
import { readFileSync } from 'node:fs';
const tokens = JSON.parse(readFileSync(new URL('../tokens.json', import.meta.url), 'utf8'));
const lum = (hex) => {
  const n = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(n.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
};
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
// [foreground, background, minimum, what it is]
const pairs = [
  ['ink', 'paper', 4.5, 'body text on page'],
  ['ink', 'surface', 4.5, 'body text on cards, other bubbles'],
  ['ink', 'own', 4.5, 'text in own bubble'],
  ['ink', 'chat-bg', 4.5, 'day separator text'],
  ['ink-2', 'paper', 4.5, 'secondary text on page'],
  ['ink-2', 'surface', 4.5, 'secondary text, times in other bubbles'],
  ['ink-2', 'own', 4.5, 'times in own bubble'],
  ['ink-2', 'sunken', 4.5, 'secondary text on sunken fields'],
  ['ink-2', 'accent-soft', 4.5, 'secondary text on selected row'],
  ['accent', 'paper', 4.5, 'accent text and links on page'],
  ['accent', 'surface', 4.5, 'links in other bubbles, sender names'],
  ['accent-strong', 'own', 4.5, 'links in own bubble'],
  ['accent-strong', 'accent-soft', 4.5, 'text on selected row, chips'],
  ['on-accent', 'accent', 4.5, 'primary button label'],
  ['accent', 'chat-bg', 3, 'unread divider line and badge'],
  ['line-strong', 'surface', 3, 'field and switch outlines'],
  ['line-strong', 'paper', 3, 'control outlines on page'],
  ['danger', 'surface', 4.5, 'danger text and button outline'],
  ['danger', 'danger-soft', 4.5, 'error banner text'],
  ['warning', 'warning-soft', 4.5, 'warning banner text'],
  ['alert', 'alert-soft', 4.5, 'word-alert chip'],
  ['info', 'own', 3, 'read ticks in own bubble'],
  ['accent', 'surface', 3, 'focus ring against surface'],
];
let failed = 0;
const rows = [];
for (const [theme, modes] of Object.entries(tokens.themes)) for (const mode of ['light', 'dark']) {
  const t = { ...tokens.base[mode], ...modes[mode] };
  for (const [fg, bg, min, what] of pairs) {
    const r = ratio(t[fg], t[bg]);
    if (r < min) failed++;
    rows.push({ theme, mode, fg, bg, r, min, what, ok: r >= min });
  }
}
if (process.argv.includes('--markdown')) {
  const byPair = new Map();
  for (const r of rows) {
    const k = `${r.fg} on ${r.bg}`;
    if (!byPair.has(k)) byPair.set(k, { what: r.what, min: r.min, cells: {} });
    byPair.get(k).cells[`${r.theme}-${r.mode}`] = r.r.toFixed(2) + (r.ok ? '' : ' ✗');
  }
  const cols = Object.keys(tokens.themes).flatMap((t) => [`${t}-light`, `${t}-dark`]);
  console.log(`| Pair | Use | Min | ${cols.join(' | ')} |`);
  console.log(`|---|---|---|${cols.map(() => '---').join('|')}|`);
  for (const [k, v] of byPair) console.log(`| \`${k}\` | ${v.what} | ${v.min} | ${cols.map((c) => v.cells[c]).join(' | ')} |`);
} else {
  for (const r of rows.filter((x) => !x.ok)) console.log(`FAIL ${r.theme}/${r.mode}: ${r.fg} on ${r.bg} = ${r.r.toFixed(2)} (< ${r.min}) — ${r.what}`);
  console.log(`${rows.length - failed}/${rows.length} pairs pass.`);
}
process.exit(failed ? 1 : 0);
