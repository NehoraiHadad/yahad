// Renders the app icons in web/public/ from web/public/favicon.svg (the template).
//
//   export PATH=/opt/node24/bin:$PATH
//   node scripts/build-icons.mjs        # CHROMIUM_PATH=/path/to/chrome to pick another browser
//
// Writes icon-192.png and icon-512.png (the leaf on a transparent background),
// icon-maskable-512.png (full-bleed mint, glyph inside the 80% safe zone) and
// apple-touch-icon.png (180 px, full-bleed mint: iOS rounds the corners itself).
// Idempotent: the same template gives the same files. Chromium renders each SVG at its
// exact pixel size; the PNG is then re-encoded here as an indexed PNG (zlib level 9),
// because Chromium's own encoder favours speed over size. When the anti-aliasing makes
// more than 256 RGBA values, the closest ones are merged, which moves a channel by a
// unit or two at most: invisible, and it keeps every icon well under 20 KB.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import { chromium } from 'playwright-core';

const dir = join(import.meta.dirname, '..', 'web', 'public');
const template = readFileSync(join(dir, 'favicon.svg'), 'utf8');
const VIEW = 72; // the template's viewBox is 0 0 72 72

/** The template with a full square background and the glyph at `frac` of the side. */
const fullBleed = (frac) => {
  const side = VIEW * frac;
  const at = (VIEW - side) / 2;
  return template
    .replace(/<path id="shape"[^>]*\/>/, `<rect width="${VIEW}" height="${VIEW}" fill="#16705D"/>`)
    .replace(/(<svg id="glyph") x="[^"]*" y="[^"]*" width="[^"]*" height="[^"]*"/,
      `$1 x="${at}" y="${at}" width="${side}" height="${side}"`);
};

const icons = [
  { file: 'icon-192.png', size: 192, svg: template },
  { file: 'icon-512.png', size: 512, svg: template },
  { file: 'icon-maskable-512.png', size: 512, svg: fullBleed(0.5) },
  { file: 'apple-touch-icon.png', size: 180, svg: fullBleed(0.55) },
];

// ---- PNG decode (Chromium output: 8-bit RGB or RGBA, not interlaced) ----
const paeth = (a, b, c) => {
  const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

function decodeRGBA(png) {
  let pos = 8, width = 0, height = 0, bpp = 4;
  const idat = [];
  while (pos < png.length) {
    const len = png.readUInt32BE(pos), type = png.toString('latin1', pos + 4, pos + 8);
    const data = png.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      if (data[8] !== 8 || ![2, 6].includes(data[9]) || data[12] !== 0) throw new Error('expected 8-bit RGB(A), not interlaced');
      bpp = data[9] === 6 ? 4 : 3;
    } else if (type === 'IDAT') idat.push(data);
    pos += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat)), stride = width * bpp;
  const out = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)], src = y * (stride + 1) + 1, row = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[row + x - bpp] : 0, b = y ? out[row - stride + x] : 0;
      const c = x >= bpp && y ? out[row - stride + x - bpp] : 0, v = raw[src + x];
      out[row + x] = (f === 0 ? v : f === 1 ? v + a : f === 2 ? v + b : f === 3 ? v + ((a + b) >> 1) : v + paeth(a, b, c)) & 255;
    }
  }
  if (bpp === 4) return { width, height, pixels: out };
  const rgba = Buffer.alloc(width * height * 4, 255);
  for (let i = 0; i < width * height; i++) out.copy(rgba, i * 4, i * 3, i * 3 + 3);
  return { width, height, pixels: rgba };
}

// ---- PNG encode ----
const CRC = new Int32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (buf) => {
  let c = -1;
  for (const b of buf) c = CRC[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
};
const chunk = (type, data) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0); head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])));
  return Buffer.concat([head, data, crc]);
};

/** Filters each row with every PNG filter and keeps the one with the smallest signed sum. */
function filterRows(rows, stride, bpp) {
  const out = Buffer.alloc((stride + 1) * rows.length), cand = Buffer.alloc(stride);
  rows.forEach((row, y) => {
    const prev = y ? rows[y - 1] : Buffer.alloc(stride);
    let best = Infinity;
    for (let f = 0; f < 5; f++) {
      let score = 0;
      for (let x = 0; x < stride; x++) {
        const a = x >= bpp ? row[x - bpp] : 0, b = prev[x], c = x >= bpp ? prev[x - bpp] : 0;
        const v = (row[x] - (f === 0 ? 0 : f === 1 ? a : f === 2 ? b : f === 3 ? (a + b) >> 1 : paeth(a, b, c))) & 255;
        cand[x] = v; score += v < 128 ? v : 256 - v;
      }
      if (score < best) {
        best = score;
        out[y * (stride + 1)] = f; cand.copy(out, y * (stride + 1) + 1);
      }
    }
  });
  return out;
}

/** Up to 256 RGBA colours: counts every colour, then merges the closest pair (count-weighted
 * mean) until 256 are left. Returns the palette and a map from each original colour to it. */
function palette(pixels) {
  const key = (i) => (pixels[i + 3] ? pixels.readUInt32BE(i) : 0) >>> 0; // all fully transparent pixels are one colour
  const counts = new Map();
  for (let i = 0; i < pixels.length; i += 4) counts.set(key(i), (counts.get(key(i)) || 0) + 1);
  let groups = [...counts].sort((p, q) => p[0] - q[0])
    .map(([k, n]) => ({ c: [k >>> 24, (k >>> 16) & 255, (k >>> 8) & 255, k & 255], n, members: [k] }));
  const dist = (p, q) => p.c.reduce((s, v, j) => s + (v - q.c[j]) ** 2, 0);
  while (groups.length > 256) {
    let best = [Infinity, 0, 0];
    for (let a = 0; a < groups.length; a++)
      for (let b = a + 1; b < groups.length; b++) {
        const d = dist(groups[a], groups[b]);
        if (d < best[0]) best = [d, a, b];
      }
    const [, a, b] = best, p = groups[a], q = groups[b], n = p.n + q.n;
    // Keep fully transparent and fully opaque values exact so edges and fills stay clean.
    const c = p.c.map((v, j) => j === 3 && (v === 0 || v === 255) && p.n >= q.n ? v
      : j === 3 && (q.c[3] === 0 || q.c[3] === 255) && q.n > p.n ? q.c[3] : Math.round((v * p.n + q.c[j] * q.n) / n));
    groups[a] = { c, n, members: [...p.members, ...q.members] };
    groups.splice(b, 1);
  }
  groups.sort((p, q) => q.c[3] - p.c[3] || q.n - p.n); // opaque first, so tRNS can be short
  const index = new Map();
  groups.forEach((g, i) => g.members.forEach((k) => index.set(k, i)));
  return { colours: groups.map((g) => g.c), lookup: (i) => index.get(key(i)) };
}

function encode({ width, height, pixels }) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 3;
  const { colours, lookup } = palette(pixels);
  const plte = Buffer.from(colours.flatMap((c) => c.slice(0, 3))), alpha = Buffer.from(colours.map((c) => c[3]));
  let trns = alpha.length;
  while (trns && alpha[trns - 1] === 255) trns--;
  const rows = [];
  for (let y = 0; y < height; y++) {
    const row = Buffer.alloc(width);
    for (let x = 0; x < width; x++) row[x] = lookup((y * width + x) * 4);
    rows.push(row);
  }
  // Filters rarely help palette data; compare none with adaptive and keep the smaller.
  const none = Buffer.concat(rows.map((r) => Buffer.concat([Buffer.from([0]), r])));
  const data = [none, filterRows(rows, width, 1)].map((d) => deflateSync(d, { level: 9, memLevel: 9 }))
    .sort((p, q) => p.length - q.length)[0];
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('PLTE', plte),
    ...(trns ? [chunk('tRNS', alpha.subarray(0, trns))] : []), chunk('IDAT', data), chunk('IEND', Buffer.alloc(0))]);
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || '/opt/pw-browsers/chromium' });
try {
  for (const { file, size, svg } of icons) {
    const page = await browser.newPage({ viewport: { width: size, height: size }, deviceScaleFactor: 1 });
    await page.setContent(`<!doctype html><style>html,body{margin:0;background:transparent}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
    const png = encode(decodeRGBA(await page.screenshot({ omitBackground: true })));
    await page.close();
    writeFileSync(join(dir, file), png);
    console.log(`${file}  ${size}x${size}  ${png.length} bytes`);
  }
} finally {
  await browser.close();
}
