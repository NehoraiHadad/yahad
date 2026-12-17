#!/usr/bin/env node
// Rewrites the generated blocks of docs/design/prototype.html in place:
//   TOKENS block  <- docs/design/tokens.json (always)
//   FONTS block   <- Rubik variable woff2 (Hebrew + Latin subsets), only when a font directory is given.
// Usage: node docs/design/tools/build-prototype.mjs [path/to/@fontsource-variable/rubik]
// The font package is OFL-1.1 (`npm pack @fontsource-variable/rubik`); it is not a dependency of the app.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const here = new URL('..', import.meta.url);
const file = new URL('prototype.html', here);
const tokens = JSON.parse(readFileSync(new URL('tokens.json', here), 'utf8'));
const vars = (o) => Object.entries(o).map(([k, v]) => `--${k}:${v};`).join('');
let css = '';
for (const mode of ['light', 'dark']) {
  css += `[data-scheme="${mode}"]{color-scheme:${mode};${vars(tokens.base[mode])}}\n`;
  for (const [name, t] of Object.entries(tokens.themes))
    css += `[data-scheme="${mode}"] [data-theme="${name}"],[data-scheme="${mode}"][data-theme="${name}"]{${vars(t[mode])}}\n`;
}
let html = readFileSync(file, 'utf8');
const swap = (name, body) => {
  const re = new RegExp(`(/\\* ${name}:BEGIN \\*/)[\\s\\S]*?(/\\* ${name}:END \\*/)`);
  if (!re.test(html)) throw new Error(`missing ${name} markers`);
  html = html.replace(re, `$1\n${body}\n$2`);
};
swap('TOKENS', css.trim());
const fontDir = process.argv[2];
if (fontDir) {
  const face = (sub, range) => `@font-face{font-family:"Rubik";font-style:normal;font-display:swap;font-weight:300 800;src:url(data:font/woff2;base64,${readFileSync(join(fontDir, 'files', `rubik-${sub}-wght-normal.woff2`)).toString('base64')}) format("woff2-variations");unicode-range:${range};}`;
  swap('FONTS', [
    '/* Rubik variable, SIL Open Font License 1.1, Copyright 2015 The Rubik Project Authors. Embedded only so the prototype makes no requests. */',
    face('hebrew', 'U+0307-0308,U+0590-05FF,U+200C-2010,U+20AA,U+25CC,U+FB1D-FB4F'),
    face('latin', 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD'),
  ].join('\n'));
}
writeFileSync(file, html);
console.log(`prototype.html: ${(Buffer.byteLength(html) / 1024).toFixed(1)} KB`);
