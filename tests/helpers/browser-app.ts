/** A fresh production build served by the real app with the mock connector, for tests that
 * drive a browser. Synthetic family, loopback only. */
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:net';
import { build } from 'vite';
import { chromium, type Browser, type Page } from 'playwright-core';
import { createApp } from '../../src/server.ts';
import type { Config } from '../../src/config.ts';
import type { ModelManager } from '../../src/safety/model/manager.ts';

const executablePath = [process.env.CHROMIUM_PATH, '/opt/pw-browsers/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser']
  .find((p): p is string => !!p && existsSync(p));
export const skip = executablePath ? false : 'no Chromium (set CHROMIUM_PATH)';
export type TestPage = Page & { errors: string[] };

export async function browserApp(group: string, ai?: import('../../src/ai/service.ts').AiOptions, model?: ModelManager, reports?: typeof fetch, news = false) {
  const dir = mkdtempSync(join(tmpdir(), 'yahad-browser-')), dist = join(dir, 'dist');
  await build({ configFile: 'vite.config.ts', logLevel: 'silent', build: { outDir: dist, emptyOutDir: true } });
  // The server fixes its accepted origin at creation, so the port is chosen first.
  const port = await new Promise<number>(resolve => { const s = createServer().listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => resolve(p)); }); });
  const origin = `http://127.0.0.1:${port}`;
  const config: Config = { dataDir: join(dir, 'data'), masterKey: randomBytes(32), connector: 'mock', realAllowed: false, host: '127.0.0.1', port,
    origin, secureCookie: false, maxMedia: 16 * 1024 ** 2, maxStorage: 64 * 1024 ** 2, childIdleMs: 900000, sessionMs: 3600000 };
  const { app, store, service } = await createApp(config, { staticRoot: dist, ai, model, reports });
  const password = randomBytes(24).toString('hex');
  const family = await store.createFamily('Synthetic', { name: 'synthetic-parent', password }, { name: 'synthetic-child', password });
  await service.connect(family.familyId);
  await service.grant(family.familyId, family.childId, group, true);
  // What's new would cover the screen a test is about; tests/news-browser.test.ts opens it.
  if (!news) store.run('INSERT INTO news_seen VALUES(?,?,100000)', family.familyId, family.parentId);
  await app.listen({ host: '127.0.0.1', port });
  const sid = (id: string) => store.createSession(store.user(store.one('SELECT * FROM users WHERE id=?', id))).sid;
  const sids = { child: sid(family.childId), parent: sid(family.parentId) };
  const browser: Browser = await chromium.launch({ executablePath });
  return {
    origin, family, service,
    async open(role: 'child' | 'parent', viewport = { width: 390, height: 844 }, init?: string): Promise<TestPage> {
      const context = await browser.newContext({ viewport });
      await context.addCookies([{ name: 'sid', value: sids[role], url: origin }]);
      const page = await context.newPage() as TestPage;
      if (init) await page.addInitScript(init);
      page.errors = [];
      page.on('pageerror', e => page.errors.push(String(e)));
      await page.goto(origin + '/');
      return page;
    },
    async close() { await browser.close(); await app.close(); rmSync(dir, { recursive: true, force: true }); },
  };
}
