/** The composer in a real browser, against a fresh production build and the mock connector:
 * the tray (paste, drop, keyboard removal), the uncertain-send guard and the on-screen keyboard.
 * Synthetic family, loopback only. Skips without Chromium (set CHROMIUM_PATH). */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Page } from 'playwright-core';
import { browserApp, skip } from './helpers/browser-app.ts';

const group = '120363003@g.us';
let app: Awaited<ReturnType<typeof browserApp>> | undefined;
before(async () => { if (!skip) app = await browserApp(group); });
after(() => app?.close());

async function openChat(viewport = { width: 390, height: 844 }, init?: string): Promise<Page> {
  const page = await app!.open('child', viewport, init);
  await page.locator('aside button').filter({ hasText: 'יוצאות לטייל' }).first().click();
  await page.locator('.composer textarea').waitFor();
  return page;
}
const active = (page: Page) => page.evaluate(() => document.activeElement?.className || document.activeElement?.tagName || '');

test('pasting 2 images and dropping 1 PDF makes 3 tray items, each removable by keyboard', { skip }, async () => {
  const page = await openChat();
  await page.evaluate(async () => {
    const png = await new Promise<Blob>(resolve => { const c = document.createElement('canvas'); c.width = c.height = 8; c.toBlob(b => resolve(b!), 'image/png'); });
    const pasted = new DataTransfer();
    pasted.items.add(new File([png], 'one.png', { type: 'image/png' }));
    pasted.items.add(new File([png], 'two.png', { type: 'image/png' }));
    document.querySelector('.composer textarea')!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: pasted, bubbles: true, cancelable: true }));
    const dropped = new DataTransfer();
    dropped.items.add(new File(['%PDF-1.4 synthetic'], 'route.pdf', { type: 'application/pdf' }));
    const pane = document.querySelector('.conversation')!;
    pane.dispatchEvent(new DragEvent('dragenter', { dataTransfer: dropped, bubbles: true, cancelable: true }));
    pane.dispatchEvent(new DragEvent('drop', { dataTransfer: dropped, bubbles: true, cancelable: true }));
  });
  const items = page.locator('.composer-tray__item');
  await assert.doesNotReject(items.nth(2).waitFor());
  assert.equal(await items.count(), 3);
  assert.equal(await page.locator('.composer-tray__item.is-thumb').count(), 2);
  assert.match(await items.nth(2).innerText(), /route\.pdf/);
  assert.equal(await page.locator('.composer-drop').count(), 0, 'the drop zone closes after the drop');
  await page.getByRole('button', { name: 'הסרת one.png' }).focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('.composer-tray__item').length === 2);
  await page.waitForFunction(() => document.activeElement?.classList.contains('composer-tray__remove'));
  assert.match(await active(page), /composer-tray__remove/, 'focus stays in the tray');
  await page.keyboard.press('Space');
  await page.waitForFunction(() => document.querySelectorAll('.composer-tray__item').length === 1
    && document.activeElement?.classList.contains('composer-tray__remove'));
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.querySelector('.composer-tray') && document.activeElement?.tagName === 'TEXTAREA');
  const small = await page.$$eval('.composer-wrap button', buttons => buttons.filter(b => (b as HTMLElement).offsetParent)
    .map(b => b.getBoundingClientRect()).filter(r => r.width < 44 || r.height < 44).length);
  assert.equal(small, 0, 'every composer target is at least 44px');
  assert.deepEqual((page as Page & { errors: string[] }).errors, []);
  await page.context().close();
});

test('an uncertain send shows the check, and pressing send again never posts it twice', { skip }, async () => {
  const page = await openChat();
  let posts = 0;
  await page.route('**/api/groups/*/messages', route => {
    if (route.request().method() !== 'POST') return route.continue();
    posts++; return route.abort('connectionreset');
  });
  await page.locator('.composer textarea').fill('synthetic uncertain message');
  await page.keyboard.press('Enter');
  await page.locator('.composer-uncertain').waitFor();
  assert.equal(posts, 1);
  await page.locator('.composer .send-button').click({ force: true });
  await page.keyboard.press('Enter');
  const check = page.waitForRequest(r => r.url().includes('/outgoing/') && r.method() === 'GET');
  await page.getByRole('button', { name: 'לבדוק שוב' }).click();
  await check;
  await page.waitForTimeout(300);
  assert.equal(posts, 1, 'no second POST without the explicit button');
  assert.equal(await page.locator('.composer textarea').inputValue(), 'synthetic uncertain message');
  await page.getByRole('button', { name: 'שליחה מחדש בכל זאת' }).click();
  const confirm = page.getByRole('dialog', { name: 'לשלוח שוב בכל זאת?' });
  await confirm.waitFor();
  await confirm.getByRole('button', { name: 'ביטול' }).click();
  assert.equal(posts, 1, 'cancelling the confirmation sends nothing');
  await page.context().close();
});

test('the on-screen keyboard lifts the composer and keeps the last message above it', { skip }, async () => {
  // A string, not a function: the test transpiler would add helpers the page does not have.
  const page = await openChat({ width: 390, height: 844 }, `
    const viewport = Object.assign(new EventTarget(), { height: innerHeight, width: innerWidth, offsetTop: 0, offsetLeft: 0, scale: 1 });
    Object.defineProperty(window, 'visualViewport', { get: () => viewport, configurable: true });
    window.fakeKeyboard = px => { viewport.height = innerHeight - px; viewport.dispatchEvent(new Event('resize')); };`);
  await page.locator('.cv-bubble').last().waitFor();
  await page.evaluate(() => { const v = document.querySelector('.message-viewport')!; v.scrollTop = v.scrollHeight; });
  await page.waitForTimeout(200);
  await page.evaluate(() => (window as unknown as { fakeKeyboard: (px: number) => void }).fakeKeyboard(320));
  await page.waitForTimeout(300);
  const box = await page.evaluate(() => ({
    composerTop: document.querySelector('.composer-wrap')!.getBoundingClientRect().top,
    composerBottom: document.querySelector('.composer')!.getBoundingClientRect().bottom,
    lastBottom: [...document.querySelectorAll('.cv-bubble')].at(-1)!.getBoundingClientRect().bottom,
    visible: visualViewport!.height,
  }));
  assert.ok(box.composerBottom <= box.visible, `composer ${box.composerBottom} is above the keyboard at ${box.visible}`);
  assert.ok(box.lastBottom <= box.composerTop, `last message ${box.lastBottom} is not under the composer at ${box.composerTop}`);
  await page.context().close();
});
