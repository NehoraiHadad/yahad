/** Behaviour of the shared components (web/ui) in a real browser, against the dev-only
 * gallery served by Vite. Skips when no Chromium is installed (set CHROMIUM_PATH). */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createServer, type ViteDevServer } from 'vite';
import { chromium, type Browser, type Page } from 'playwright-core';
import { placePopover } from '../web/ui/layers.ts';

const executablePath = [process.env.CHROMIUM_PATH, '/opt/pw-browsers/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser']
  .find((p): p is string => !!p && existsSync(p));
const skip = executablePath ? false : 'no Chromium (set CHROMIUM_PATH)';
let server: ViteDevServer, browser: Browser, base = '';

before(async () => {
  if (skip) return;
  server = await createServer({ configFile: 'vite.config.ts', logLevel: 'silent', server: { port: 0, host: '127.0.0.1' } });
  await server.listen();
  const addr = server.httpServer!.address() as { port: number };
  base = `http://127.0.0.1:${addr.port}/gallery.html`;
  browser = await chromium.launch({ executablePath });
});
after(async () => { await browser?.close(); await server?.close(); });

async function open(query = '', viewport = { width: 1280, height: 800 }): Promise<Page> {
  const page = await browser.newPage({ viewport });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}?${query}`);
  await page.waitForSelector('.g-main');
  (page as Page & { errors: string[] }).errors = errors;
  return page;
}
const focused = (page: Page) => page.evaluate(() => {
  const a = document.activeElement as HTMLElement | null;
  return a ? (a.getAttribute('data-testid') || a.textContent || a.getAttribute('aria-label') || a.tagName).trim() : '';
});
const layerState = (page: Page) => page.evaluate(() => (history.state as Record<string, unknown> | null)?.yahadLayer ?? null);

test('placePopover prefers block-start, flips, shifts along the inline axis and stays inside', () => {
  const vp = { inline: 1000, block: 800 }, size = { inline: 200, block: 300 };
  const box = (top: number, left: number) => ({ top, bottom: top + 40, left, right: left + 40 });
  // Room above: opens above, aligned to the anchor's inline-start edge (LTR: left).
  assert.deepEqual(placePopover(box(500, 100), size, vp, 'ltr'), { inlineStart: 100, blockStart: 192, maxBlockSize: 484, side: 'block-start' });
  // No room above: flips below.
  assert.equal(placePopover(box(50, 100), size, vp, 'ltr').side, 'block-end');
  // RTL measures from the right edge; near the far edge it shifts back inside.
  assert.equal(placePopover(box(500, 900), size, vp, 'rtl').inlineStart, 1000 - 940);
  assert.equal(placePopover(box(500, 10), size, vp, 'rtl').inlineStart, 1000 - 8 - 200);
  // Neither side fits: the larger side, with a capped block size.
  const tall = placePopover(box(380, 100), { inline: 200, block: 900 }, vp, 'ltr');
  assert.ok(tall.blockStart >= 8 && tall.maxBlockSize <= 380);
});

test('dialog: focus starts on the safe action, Tab is trapped, Escape closes and returns focus', { skip }, async () => {
  const page = await open();
  await page.getByTestId('open-dialog').click();
  assert.equal(await focused(page), 'ביטול');
  for (let i = 0; i < 5; i++) await page.keyboard.press('Tab');
  assert.ok(await page.evaluate(() => !!document.activeElement?.closest('dialog')), 'focus left the dialog');
  await page.keyboard.press('Shift+Tab');
  assert.ok(await page.evaluate(() => !!document.activeElement?.closest('dialog')));
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog', { state: 'detached' });
  assert.equal(await focused(page), 'open-dialog');
  assert.equal(await page.getByTestId('log').textContent(), 'dialog-closed');
  await page.waitForFunction(() => !(history.state as Record<string, unknown> | null)?.yahadLayer);
  await page.close();
});

test('destructive dialog: alertdialog, danger action blocked until acknowledged, scrim closes', { skip }, async () => {
  const page = await open();
  await page.getByTestId('open-ack').click();
  assert.equal(await page.locator('dialog').getAttribute('role'), 'alertdialog');
  assert.equal(await focused(page), 'ביטול');
  const danger = page.locator('dialog [data-requires-ack]');
  assert.equal(await danger.getAttribute('aria-disabled'), 'true');
  await danger.click({ force: true }); // Playwright waits for aria-disabled buttons otherwise
  assert.equal(await page.locator('dialog').count(), 1, 'deleted without acknowledging');
  await page.locator('dialog').getByLabel('הבנתי שזה סופי').check();
  assert.equal(await danger.getAttribute('aria-disabled'), null);
  await danger.click();
  assert.equal(await page.getByTestId('log').textContent(), 'deleted');
  await page.getByTestId('open-dialog').click();
  await page.mouse.click(5, 795); // the scrim
  await page.waitForSelector('dialog', { state: 'detached' });
  await page.close();
});

test('the browser back button closes the sheet before leaving the page', { skip }, async () => {
  const page = await open('', { width: 390, height: 844 });
  const length = await page.evaluate(() => history.length);
  await page.getByTestId('open-sheet').click();
  assert.ok(await layerState(page));
  assert.equal(await page.evaluate(() => history.length), length + 1);
  await page.goBack();
  await page.waitForSelector('dialog', { state: 'detached' });
  assert.equal(await page.getByTestId('log').textContent(), 'sheet-closed');
  assert.equal(await focused(page), 'open-sheet');
  assert.match(page.url(), /gallery\.html/);
  // Closing with the button takes its history entry back too, so back is not wasted later.
  await page.getByTestId('open-sheet').click();
  await page.getByRole('button', { name: 'סגירה' }).click();
  await page.waitForSelector('dialog', { state: 'detached' });
  await page.waitForFunction(() => !(history.state as Record<string, unknown> | null)?.yahadLayer);
  // A new layer right after a close still gets its own entry.
  await page.getByTestId('open-sheet').click();
  await page.keyboard.press('Escape');
  await page.getByTestId('open-sheet').click();
  await page.waitForFunction(() => !!(history.state as Record<string, unknown> | null)?.yahadLayer);
  await page.goBack();
  await page.waitForSelector('dialog', { state: 'detached' });
  await page.close();
});

test('menu: keyboard navigation, typeahead, danger last, Escape and Tab close', { skip }, async () => {
  const page = await open();
  await page.getByTestId('open-menu').focus();
  await page.keyboard.press('Enter');
  await page.waitForSelector('[role=menu]');
  assert.equal(await focused(page), 'תשובה');
  const items = await page.locator('[role=menuitem]').allTextContents();
  assert.equal(items.at(-1), 'מחיקה', 'danger item is last');
  assert.equal(await page.locator('[role=menu] [role=separator]').count(), 1);
  await page.keyboard.press('ArrowDown');
  assert.equal(await focused(page), 'העתקה');
  await page.keyboard.press('End');
  assert.equal(await focused(page), 'מחיקה');
  await page.keyboard.press('ArrowDown'); // wraps, skipping the disabled item
  assert.equal(await focused(page), 'תשובה');
  await page.keyboard.press('ArrowUp');
  assert.equal(await focused(page), 'מחיקה');
  await page.locator('[role=menu]').dispatchEvent('keydown', { key: 'ל' }); // first letter (Playwright cannot press Hebrew keys)
  assert.equal(await focused(page), 'להראות להורה');
  await page.keyboard.press('Escape');
  await page.waitForSelector('[role=menu]', { state: 'detached' });
  assert.equal(await focused(page), 'open-menu');
  await page.keyboard.press('Enter');
  await page.waitForSelector('[role=menu]');
  await page.keyboard.press('Tab');
  await page.waitForSelector('[role=menu]', { state: 'detached' });
  // Focus is inside the menu before the task that opened it ends (React renders it in a microtask),
  // so the next key, even one pressed before the next frame, reaches the menu and not the trigger.
  assert.equal(await page.evaluate(async () => {
    (document.querySelector('[data-testid=open-menu]') as HTMLElement).click();
    for (let i = 0; i < 5; i++) await Promise.resolve();
    return !!document.activeElement?.closest('[role=menu]');
  }), true, 'focus moves into the menu as it opens');
  await page.keyboard.press('Escape');
  await page.waitForSelector('[role=menu]', { state: 'detached' });
  await page.getByTestId('open-menu').click();
  await page.getByRole('menuitem', { name: 'העתקה' }).click();
  assert.equal(await page.getByTestId('log').textContent(), 'copy');
  assert.deepEqual((page as Page & { errors: string[] }).errors, []);
  await page.close();
});

const sizes = [
  { width: 390, height: 844 },
  { width: 820, height: 1180 },
  { width: 1180, height: 820 },
  { width: 1280, height: 800 },
];
for (const viewport of sizes)
  for (const dir of ['rtl', 'ltr'])
    test(`menus at every corner stay inside the viewport at ${viewport.width}x${viewport.height} ${dir}`, { skip }, async () => {
      const page = await open(`corners=1&dir=${dir}`, viewport);
      for (const c of ['ss', 'se', 'es', 'ee']) {
        await page.getByTestId(`corner-${c}`).click();
        const menu = page.locator('[role=menu]');
        await menu.waitFor();
        await page.waitForTimeout(350); // let the entry animation finish
        const box = viewport.width < 600
          ? await page.locator('dialog .y-modal__panel').boundingBox()
          : await page.locator('.y-popover').boundingBox();
        assert.ok(box, c);
        const m = viewport.width < 600 ? 0 : 8;
        assert.ok(box.x >= m - 0.5 && box.y >= m - 0.5, `${c} starts outside: ${JSON.stringify(box)}`);
        assert.ok(box.x + box.width <= viewport.width - m + 0.5 && box.y + box.height <= viewport.height - m + 0.5, `${c} ends outside: ${JSON.stringify(box)}`);
        if (viewport.width >= 600) {
          // Next to its trigger with the 8px gap, on either side.
          const t = (await page.getByTestId(`corner-${c}`).boundingBox())!;
          const gap = Math.min(Math.abs(box.y + box.height - t.y), Math.abs(t.y + t.height - box.y));
          assert.ok(Math.abs(gap - 8) < 1, `${c} gap ${gap}`);
        } else assert.equal(await page.locator('dialog').count(), 1, 'a sheet on phones');
        await page.keyboard.press('Escape');
        await menu.waitFor({ state: 'detached' });
      }
      await page.close();
    });

test('tabs and segmented control follow the reading direction with the arrow keys', { skip }, async () => {
  for (const [dir, next] of [['rtl', 'ArrowLeft'], ['ltr', 'ArrowRight']] as const) {
    const page = await open(`dir=${dir}`);
    await page.getByRole('tab', { name: /שיחות/ }).focus();
    await page.keyboard.press(next);
    assert.equal(await page.getByRole('tab', { selected: true }).textContent(), 'זמן');
    assert.equal(await focused(page), 'זמן');
    await page.keyboard.press('End');
    assert.equal(await page.getByRole('tab', { selected: true }).textContent(), 'טאבלט');
    await page.getByRole('radio', { name: 'קבוצות' }).focus();
    await page.keyboard.press(next);
    assert.equal(await page.getByRole('radio', { checked: true, name: 'שיחות פרטיות' }).count(), 1);
    await page.close();
  }
});

test('switch toggles as one row; toast offers undo in a status region', { skip }, async () => {
  const page = await open();
  const sw = page.getByRole('switch', { name: 'אישורי קריאה' });
  assert.equal(await sw.getAttribute('aria-checked'), 'true');
  await sw.press('Space');
  assert.equal(await sw.getAttribute('aria-checked'), 'false');
  await page.getByTestId('open-toast').click();
  const region = page.locator('.y-toast-region');
  assert.equal(await region.getAttribute('role'), 'status');
  await region.getByRole('button', { name: 'ביטול' }).click();
  assert.equal(await page.getByTestId('log').textContent(), 'undo');
  assert.equal(await region.locator('.y-toast').count(), 0);
  // Every target in the gallery's components is at least 44px.
  const small = await page.evaluate(() =>
    Array.from(document.querySelectorAll<HTMLElement>('.y-btn, .y-icon-btn, .y-menu__item, .y-tabs__tab, .y-row__button, .y-switch-row__button, .y-check, .y-toast__action'))
      .map((el) => el.getBoundingClientRect()).filter((r) => r.width && (r.height < 43.5 || r.width < 43.5)).length);
  assert.equal(small, 0);
  await page.close();
});

test('the gallery is not part of the production build', () => {
  // Vite builds only web/index.html; gallery.html is not an input.
  assert.ok(existsSync('web/gallery.html'));
  if (existsSync('dist/index.html')) assert.ok(!existsSync('dist/gallery.html'));
});
