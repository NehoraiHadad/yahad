import { defineConfig, type Plugin } from 'vite';
import { readdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { brotliCompressSync, gzipSync, constants } from 'node:zlib';

/** Hashed assets never change, so they are compressed once at build time (Brotli and
 * gzip beside each file) instead of on every request on the Raspberry Pi. The server
 * sends the variant the browser accepts. */
const precompressAssets = (): Plugin => ({
  name: 'yahad-precompress-assets',
  apply: 'build',
  writeBundle(options) {
    const dir = join(options.dir || 'dist', 'assets');
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
      if (!/\.(js|mjs|css|svg|json|txt|wasm)$/.test(name)) continue;
      const bytes = readFileSync(join(dir, name));
      if (bytes.length < 1024) continue;
      const br = brotliCompressSync(bytes, { params: {
        [constants.BROTLI_PARAM_QUALITY]: constants.BROTLI_MAX_QUALITY, [constants.BROTLI_PARAM_SIZE_HINT]: bytes.length } });
      if (br.length < bytes.length) writeFileSync(join(dir, name + '.br'), br);
      const gz = gzipSync(bytes, { level: 9 });
      if (gz.length < bytes.length) writeFileSync(join(dir, name + '.gz'), gz);
    }
  },
});
export default defineConfig({
  root: 'web',
  build: { outDir: '../dist', emptyOutDir: true },
  server: { host: '127.0.0.1' },
  plugins: [precompressAssets()],
});
