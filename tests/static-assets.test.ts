import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { brotliCompressSync, gzipSync, brotliDecompressSync } from 'node:zlib';
import type { Config } from '../src/config.js';
import { createApp } from '../src/server.js';

// A synthetic build directory; no real bundle is needed.
test('hashed assets are immutable and precompressed; HTML, fallbacks and the API stay no-store', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yahad-static-'));
  const root = join(dir, 'dist');
  mkdirSync(join(root, 'assets'), { recursive: true });
  const script = Buffer.from('console.log("synthetic");\n'.repeat(200));
  writeFileSync(join(root, 'index.html'), '<!doctype html><title>Synthetic</title>');
  writeFileSync(join(root, 'assets', 'index-AbC123.js'), script);
  writeFileSync(join(root, 'assets', 'index-AbC123.js.br'), brotliCompressSync(script));
  writeFileSync(join(root, 'assets', 'index-AbC123.js.gz'), gzipSync(script));
  const config: Config = { dataDir: join(dir, 'data'), masterKey: randomBytes(32), connector: 'mock', realAllowed: false,
    host: '127.0.0.1', port: 3000, origin: 'http://localhost:3000', secureCookie: false,
    maxMedia: 1024 ** 2, maxStorage: 64 * 1024 ** 2, childIdleMs: 900000, sessionMs: 3600000, diagnosticsEnabled: false };
  const { app } = await createApp(config, { boot: false, staticRoot: root });
  try {
    const br = await app.inject({ url: '/assets/index-AbC123.js', headers: { 'accept-encoding': 'gzip, br' } });
    assert.equal(br.statusCode, 200);
    assert.equal(br.headers['cache-control'], 'public, max-age=31536000, immutable');
    assert.equal(br.headers['content-encoding'], 'br');
    assert.match(String(br.headers.vary), /accept-encoding/i);
    assert.match(String(br.headers['content-type']), /javascript/);
    assert.deepEqual(brotliDecompressSync(br.rawPayload), script);
    const gz = await app.inject({ url: '/assets/index-AbC123.js', headers: { 'accept-encoding': 'gzip' } });
    assert.equal(gz.headers['content-encoding'], 'gzip');
    const plain = await app.inject({ url: '/assets/index-AbC123.js' });
    assert.equal(plain.headers['content-encoding'], undefined);
    assert.deepEqual(plain.rawPayload, script);
    assert.equal(plain.headers['cache-control'], 'public, max-age=31536000, immutable');
    // A missing asset must not be answered (and cached for a year) with the HTML page.
    const missing = await app.inject({ url: '/assets/index-Gone99.js' });
    assert.equal(missing.statusCode, 404);
    assert.equal(missing.headers['cache-control'], 'no-store, max-age=0');
    for (const url of ['/', '/index.html', '/some/client/route']) {
      const page = await app.inject({ url });
      assert.equal(page.statusCode, 200, url);
      assert.equal(page.headers['cache-control'], 'no-store, max-age=0', url);
    }
    const api = await app.inject({ url: '/api/me' });
    assert.equal(api.headers['cache-control'], 'no-store, max-age=0');
  } finally { await app.close(); rmSync(dir, { recursive: true, force: true }); }
});
