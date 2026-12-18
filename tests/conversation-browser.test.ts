/** The conversation in a real browser against the Vite dev server, with every /api route
 * stubbed by tests/helpers/conversation-fixture.ts (synthetic data, no server, no
 * WhatsApp). Covers each SSE refresh reason and the Conversation acceptance checks of
 * docs/DESIGN.md §7. Skips when no Chromium is installed (set CHROMIUM_PATH). */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createServer, type ViteDevServer } from 'vite';
import { chromium, type Browser, type Page } from 'playwright-core';
import { defaultGroups, emit, installConversationStub, makeFixture, type Fixture } from './helpers/conversation-fixture.ts';

const executablePath = [process.env.CHROMIUM_PATH, '/opt/pw-browsers/chromium', '/usr/bin/chromium', '/usr/bin/chromium-browser']
  .find((p): p is string => !!p && existsSync(p));
const skip = executablePath ? false : 'no Chromium (set CHROMIUM_PATH)';
let server: ViteDevServer, browser: Browser, base = '';

before(async () => {
  if (skip) return;
  server = await createServer({ configFile: 'vite.config.ts', logLevel: 'silent', server: { port: 0, host: '127.0.0.1' } });
  await server.listen();
  base = `http://127.0.0.1:${(server.httpServer!.address() as { port: number }).port}/`;
  browser = await chromium.launch({ executablePath });
});
after(async () => { await browser?.close(); await server?.close(); });

const SIZES = [[390, 844], [820, 1180], [1180, 820], [1280, 800]] as const;

async function open(f: Fixture = makeFixture(), viewport: { width: number; height: number } = { width: 1180, height: 820 }, dir: 'rtl' | 'ltr' = 'rtl') {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await installConversationStub(page, f);
  await page.goto(base);
  if (dir === 'ltr') await page.evaluate(`document.documentElement.dir = 'ltr'`);
  await page.locator('.chat-row', { hasText: 'המשפחה שלנו' }).click();
  await page.waitForSelector('.cv-row');
  await page.waitForTimeout(150);
  return Object.assign(page, { errors, f, done: async () => { assert.deepEqual(errors, []); await context.close(); } });
}
const rows = (page: Page) => page.locator('.cv-row').count();
const count = (f: Fixture, pattern: RegExp) => f.calls.filter((c) => pattern.test(c)).length;
const until = async (fn: () => boolean | Promise<boolean>, ms = 3000) => {
  const end = Date.now() + ms;
  while (!(await fn())) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 25)); }
};
const gate = (f: Fixture) => { let open!: () => void; f.groupsGate = new Promise<void>((r) => { open = r; }); return () => { f.groupsGate = null; open(); }; };

test('access: revocation empties the open chat within one event, before the server answers', { skip }, async () => {
  const page = await open();
  assert.ok((await rows(page)) > 10);
  const release = gate(page.f);
  page.f.groups = defaultGroups().filter((g) => g.id !== 'g-family');
  await emit(page, 'refresh', { reason: 'access' });
  await until(async () => (await rows(page)) === 0, 1000);
  assert.equal(await page.locator('.cv-stream').count(), 0, 'no message area while access is checked');
  assert.equal(await page.getByLabel('כתיבת הודעה').isVisible(), false, 'nothing can be sent');
  release();
  await page.getByText('השיחה הזו כבר לא זמינה כאן.').waitFor();
  assert.equal(await page.locator('.composer-wrap').count(), 0, 'the draft goes with the chat');
  await page.done();
});

test('a missing, unknown or malformed reason is treated as access', { skip }, async () => {
  const page = await open();
  for (const data of ['{}', '{"reason":"brand-new"}', 'not json', '{"group":"g-family","reason":"weird"}', '{"reason":7}']) {
    const release = gate(page.f);
    await emit(page, 'refresh', data);
    await until(async () => (await rows(page)) === 0, 1000);
    release();
    await until(async () => (await rows(page)) > 10);
  }
  await page.done();
});

test('catalog, connection and identity keep the open chat, its scroll position and its draft', { skip }, async () => {
  const page = await open();
  const box = page.getByLabel('כתיבת הודעה');
  await box.fill('טיוטה שלא נשלחה');
  await page.locator('.cv-stream').evaluate((v) => { v.scrollTop = 200; });
  const before = await rows(page), messageReads = count(page.f, /^GET \/groups\/g-family\/messages/);
  for (const reason of ['catalog', 'connection', 'identity']) {
    const groups = count(page.f, /^GET \/groups$/), me = count(page.f, /^GET \/me$/);
    const release = gate(page.f);
    await emit(page, 'refresh', { reason });
    await until(() => count(page.f, /^GET \/groups$/) > groups && count(page.f, /^GET \/me$/) > me);
    assert.equal(await rows(page), before, reason + ': content stays while the list reloads');
    release();
    await page.waitForTimeout(150);
    assert.equal(await rows(page), before, reason);
    assert.equal(await box.inputValue(), 'טיוטה שלא נשלחה', reason + ': draft kept');
    assert.equal(await page.locator('.cv-stream').evaluate((v) => v.scrollTop), 200, reason + ': scroll kept');
  }
  assert.equal(count(page.f, /^GET \/groups\/g-family\/messages/), messageReads, 'messages are not reloaded');
  await page.done();
});

test('content refetches only its own chat; history refetches the status instead of polling', { skip }, async () => {
  const page = await open();
  const reads = () => count(page.f, /^GET \/groups\/g-family\/messages$/), status = () => count(page.f, /^GET \/groups\/g-family\/history/);
  let n = reads();
  await emit(page, 'refresh', { group: 'g-trip', reason: 'content' });
  await page.waitForTimeout(200);
  assert.equal(reads(), n, 'another chat changed');
  await emit(page, 'refresh', { group: 'g-family', reason: 'content' });
  await until(() => reads() === n + 1);
  const polled = status();
  assert.ok(polled >= 1);
  await page.waitForTimeout(3500);
  assert.equal(status(), polled, 'no polling');
  await emit(page, 'refresh', { group: 'g-trip', reason: 'history' });
  await page.waitForTimeout(200);
  assert.equal(status(), polled);
  n = reads();
  await emit(page, 'refresh', { group: 'g-family', reason: 'history' });
  await until(() => status() === polled + 1);
  assert.equal(reads(), n, 'a history event alone does not reload messages');
  assert.equal(await rows(page) > 10, true);
  await page.done();
});

test('the chat opens at the unread divider; a quote jump loads older pages and focuses the original', { skip }, async () => {
  // Pictures above the divider arrive after the chat opened: they have no size until then.
  let release!: () => void;
  const f = makeFixture();
  f.mediaGate = new Promise<void>((r) => { release = r; });
  const page = await open(f);
  release();
  await page.waitForFunction(() => [...document.querySelectorAll<HTMLImageElement>('.cv-stream img')].every((i) => i.complete));
  await page.waitForTimeout(100);
  const divider = await page.locator('[data-unread-divider]').boundingBox(), stream = await page.locator('.cv-stream').boundingBox();
  assert.ok(divider && stream && divider.y >= stream.y && divider.y < stream.y + stream.height / 2, 'divider near the top');
  assert.equal(await page.locator('[data-unread-divider]').textContent(), '4 הודעות חדשות');
  assert.equal(count(page.f, /cursor=page-2/), 0);
  await page.locator('.cv-quote').first().click();
  await until(() => count(page.f, /cursor=page-2/) === 1);
  const original = page.f.older[0].id;
  await until(() => page.evaluate((id) => document.activeElement?.matches(`.cv-row[data-message-id="${id}"], .cv-row:has([data-message-id="${id}"])`) ?? false, original));
  assert.equal(await page.locator('.cv-row.is-flash').count(), 1, 'the original is ringed');
  const target = await page.locator('.cv-row.is-flash').boundingBox(), s2 = (await page.locator('.cv-stream').boundingBox())!;
  assert.ok(target!.y > s2.y && target!.y < s2.y + s2.height * 0.6, 'scrolled near 40% of the viewport');
  await page.done();
});

test('the message menu stays inside the viewport at every corner and size', { skip }, async () => {
  for (const [width, height] of SIZES) {
    const page = await open(makeFixture(), { width, height });
    for (const end of ['top', 'bottom'] as const) {
      await page.locator('.cv-stream').evaluate((v, e) => { v.scrollTop = e === 'top' ? 0 : v.scrollHeight; }, end);
      for (const side of ['is-own', 'is-other']) {
        const all = page.locator(`.cv-row.${side}:not(:has(.cv-deleted)) > .cv-bubble`);
        const bubble = end === 'top' ? all.first() : all.last();
        await bubble.evaluate((b, e) => b.scrollIntoView({ block: e === 'top' ? 'start' : 'end' }), end);
        await bubble.click({ button: 'right', position: { x: 8, y: 8 } });
        const panel = page.locator('.y-popover, dialog[open] .y-modal__panel').first();
        await panel.waitFor();
        await page.waitForTimeout(350);
        const b = (await panel.boundingBox())!;
        const tag = `${width}x${height} ${end} ${side}`;
        assert.ok(b.x >= 0 && b.y >= 0 && b.x + b.width <= width + 0.5 && b.y + b.height <= height + 0.5, `${tag}: ${JSON.stringify(b)}`);
        assert.ok(await page.getByRole('menuitem', { name: 'תשובה' }).isVisible(), tag);
        await page.keyboard.press('Escape');
        await page.locator('.y-popover, dialog[open]').first().waitFor({ state: 'detached' });
      }
    }
    await page.done();
  }
});

test('the menu opens from the keyboard, its reactions take arrow keys, and delete asks in a dialog', { skip }, async () => {
  const page = await open();
  const more = page.locator('.cv-row.is-own', { hasText: 'נתראה בשבת' }).getByRole('button', { name: 'פעולות בהודעה' });
  await more.focus();
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'תשובה');
  await page.keyboard.press('ArrowUp');
  assert.match(await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? ''), /תגובה/);
  await page.keyboard.press('End');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'מחיקה לכולם');
  await page.keyboard.press('Enter');
  const dialog = page.locator('dialog[open]');
  assert.equal(await dialog.getAttribute('role'), 'alertdialog');
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), 'ביטול');
  await page.keyboard.press('Enter');
  await dialog.waitFor({ state: 'detached' });
  assert.equal(page.f.calls.filter((c) => /^DELETE\b|\/delete$/.test(c)).length, 0, 'nothing deleted');
  await page.locator('.cv-row', { hasText: 'וגם קרם הגנה' }).locator('.cv-more').focus();
  await page.keyboard.press('Shift+F10');
  await page.getByRole('menuitem', { name: 'העתקה' }).waitFor();
  await page.keyboard.press('Escape');
  await page.done();
});

test('the media viewer works with the keyboard only, and focus returns to the tile', { skip }, async () => {
  const page = await open();
  const tile = page.locator('.cv-grid .cv-tile').first();
  await tile.focus();
  await page.keyboard.press('Enter');
  const viewer = page.locator('dialog.cv-viewer[open]');
  await viewer.waitFor();
  assert.match(await viewer.locator('.cv-viewer__count').textContent() ?? '', /^1 מתוך 6$/);
  await page.keyboard.press('ArrowLeft'); // forward in RTL
  assert.match(await viewer.locator('.cv-viewer__count').textContent() ?? '', /^2 מתוך 6$/);
  await page.keyboard.press('End');
  assert.match(await viewer.locator('.cv-viewer__count').textContent() ?? '', /^6 מתוך 6$/);
  await page.keyboard.press('ArrowRight');
  assert.match(await viewer.locator('.cv-viewer__count').textContent() ?? '', /^5 מתוך 6$/);
  await page.keyboard.press('Escape');
  await viewer.waitFor({ state: 'detached' });
  await until(() => page.evaluate(() => document.activeElement?.classList.contains('cv-tile') ?? false));
  await page.done();
});

test('links are http(s) only with rel="noopener noreferrer"; nothing is fetched for a preview', { skip }, async () => {
  const page = await open();
  const links = await page.locator('.cv-link').evaluateAll((as) => as.map((a) => [a.getAttribute('href'), a.getAttribute('rel'), a.getAttribute('target'), a.textContent]));
  assert.deepEqual(links, [['https://example.org/trail', 'noopener noreferrer', '_blank', 'example.org/trail']]);
  assert.ok(!page.f.calls.some((c) => c.includes('example.org')));
  assert.equal(await page.locator('.cv-mention').textContent(), '@נועה');
  await page.done();
});

test('search in chat counts results, jumps between them and highlights matches', { skip }, async () => {
  const page = await open();
  await page.getByRole('button', { name: 'חיפוש בשיחה' }).click();
  await page.keyboard.type('הודעה ישנה');
  await page.keyboard.press('Enter');
  await page.getByText('10 מתוך 10').waitFor();
  await until(() => count(page.f, /cursor=page-2/) === 1);
  await page.getByRole('button', { name: 'תוצאה קודמת' }).click();
  await page.getByText('9 מתוך 10').waitFor();
  assert.ok((await page.locator('.cv-text mark').count()) >= 10);
  await page.getByRole('button', { name: 'סגירת החיפוש' }).click();
  assert.equal(await page.locator('.cv-text mark').count(), 0);
  await page.done();
});

test('show my parent asks first, then confirms; a refusal is reported and the action stays', { skip }, async () => {
  for (const mode of ['ok', 'refused'] as const) {
    const page = await open(makeFixture({ showParent: mode }));
    const openMenu = async () => {
      await page.locator('.cv-row', { hasText: 'וגם קרם הגנה' }).locator('.cv-bubble').click({ button: 'right' });
      await page.getByRole('menuitem', { name: 'תשובה' }).waitFor();
    };
    await openMenu();
    await page.getByRole('menuitem', { name: 'להראות להורה' }).click();
    await page.getByText('ההורה יראה את ההודעה הזו ו־5 ההודעות שלפניה. אף אחד אחר לא יודע.').waitFor();
    assert.equal(page.f.posts.filter((p) => p.path.endsWith('/show-parent')).length, 0, 'never silent');
    await page.locator('dialog[open]').getByRole('button', { name: 'להראות להורה' }).click();
    await (mode === 'ok' ? page.getByText('נשלח להורה') : page.locator('.y-errtoast')).waitFor();
    await openMenu();
    assert.equal(await page.getByRole('menuitem', { name: 'להראות להורה' }).count(), 1);
    await page.keyboard.press('Escape');
    await page.done();
  }
});

test('own messages sit at inline-end and the LTR build mirrors with no CSS change', { skip }, async () => {
  for (const dir of ['rtl', 'ltr'] as const) {
    const page = await open(makeFixture(), { width: 1180, height: 820 }, dir);
    const own = (await page.locator('.cv-row.is-own > .cv-bubble').last().boundingBox())!;
    const other = (await page.locator('.cv-row.is-other > .cv-bubble').last().boundingBox())!;
    if (dir === 'rtl') assert.ok(own.x < other.x, 'own on the left in Hebrew');
    else assert.ok(own.x > other.x, 'own on the right in English');
    await page.done();
  }
});

test('drafts: shown in the list, gone with a revoked chat after an offer to copy, and cleared by signing out only', { skip }, async () => {
  const page = await open();
  await page.getByLabel('כתיבת הודעה').fill('טיוטה סינתטית');
  await page.locator('.chat-row', { hasText: 'יוצאות לטייל' }).click();
  await page.locator('.chat-row', { hasText: 'המשפחה שלנו' }).getByText('טיוטה סינתטית').waitFor();
  await page.locator('.chat-row', { hasText: 'המשפחה שלנו' }).click();
  await page.waitForSelector('.cv-row');
  assert.equal(await page.getByLabel('כתיבת הודעה').inputValue(), 'טיוטה סינתטית');
  // A draft of a chat that is not open goes as well.
  await page.evaluate(`(() => { const k = 'yachad-drafts:child-1', d = JSON.parse(localStorage.getItem(k)); d['g-removed'] = { text: 'נשאר מאחור', updated: 1 }; localStorage.setItem(k, JSON.stringify(d)); })()`);
  const saved = () => page.evaluate(`localStorage.getItem('yachad-drafts:child-1') || ''`) as Promise<string>;
  page.f.groups = defaultGroups().filter((g) => g.id !== 'g-family');
  await emit(page, 'refresh', { reason: 'access' });
  await page.getByRole('button', { name: 'העתקת הטיוטה' }).waitFor();
  assert.doesNotMatch(await saved(), /סינתטית|מאחור/, 'the drafts left the device');
  assert.equal(await page.getByText('טיוטה סינתטית').count(), 0);
  await page.done();
});

test('phones keep the message about a revoked chat on screen; media boxes keep their width', { skip }, async () => {
  const page = await open(undefined, { width: 390, height: 844 });
  for (const box of await page.$$eval('.cv-audio, .cv-video, .cv-document', (all) => all.map((e) => ({
    width: e.getBoundingClientRect().width, bubble: e.closest('.cv-bubble')!.getBoundingClientRect().width })))) {
    assert.ok(box.width >= 240, `media is ${box.width}px wide`);
    assert.ok(box.bubble - box.width <= 32, `bubble ${box.bubble}px around media ${box.width}px`);
  }
  page.f.groups = defaultGroups().filter((g) => g.id !== 'g-family');
  await emit(page, 'refresh', { reason: 'access' });
  await page.getByText('השיחה הזו כבר לא זמינה כאן.').waitFor();
  await page.done();
});
