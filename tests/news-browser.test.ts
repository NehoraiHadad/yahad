/** What a parent sees once after an update: the news sheet with its demonstration, and the way
 * from it to the switch. Real server and browser; the model is never started. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { browserApp, skip } from './helpers/browser-app.ts';
import { demoScenes } from '../web/parent/demoScenes.ts';
import { NEWS, newest } from '../web/parent/news.ts';

let app: Awaited<ReturnType<typeof browserApp>> | undefined;
const shots = process.env.YAHAD_SHOTS;
before(async () => { if (!skip) app = await browserApp('120363003@g.us', undefined, undefined, undefined, true); });
after(async () => { await app?.close(); });

test('news numbers only grow, and only what was not seen is shown', () => {
  assert.deepEqual(NEWS.map(item => item.number), [...new Set(NEWS.map(item => item.number))].sort((a, b) => a - b));
  assert.equal(newest(0), NEWS.at(-1)); assert.equal(newest(NEWS.at(-1)!.number), undefined);
});

test('once, for the parent only: the demonstration plays, stops, and leads to the switch', { skip, timeout: 120_000 }, async () => {
  const page = await app!.open('parent'), sheet = page.locator('dialog[open]'), end = sheet.locator('.check-demo__end');
  const shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
  await sheet.getByText('חדש: התראה על הודעות פוגעות').waitFor(); await page.waitForTimeout(600); await shot('news');
  await sheet.getByRole('button', { name: 'הפעלת ההדגמה' }).click();
  await page.waitForTimeout(2500);
  await sheet.getByRole('button', { name: 'עצירה' }).click();
  const count = () => sheet.locator('.check-demo li:not(.is-waiting)').count(), paused = await count(); await shot('news-playing');
  await page.waitForTimeout(2200); assert.equal(await count(), paused, 'paused'); assert.ok(paused < demoScenes[0].lines.length);
  await sheet.getByRole('button', { name: 'המשך' }).click();
  await sheet.getByRole('button', { name: 'הפעלה שוב' }).waitFor({ timeout: 20_000 }); await page.waitForTimeout(700); await shot('news-end');
  assert.ok(await end.evaluate(node => { const { top, bottom } = node.getBoundingClientRect(), foot = document.querySelector('dialog[open] .check-demo')!.closest('.y-modal__panel')!.lastElementChild!.getBoundingClientRect().top; return top > 0 && bottom <= foot + 1; }), 'the result is brought into view');
  assert.match(await end.innerText(), /אולי חרם או הדרה, אצל נועה/);
  await sheet.getByRole('button', { name: 'בחירת ילדים והפעלה' }).click();
  await page.locator('.settings-page').getByRole('switch', { name: 'synthetic-child' }).waitFor(); await page.waitForTimeout(500); await shot('check-settings');
  assert.match(page.url(), /#\/settings\/check$/);
  await page.reload(); await page.locator('.settings-page').getByRole('switch').waitFor(); await page.waitForTimeout(500);
  assert.equal(await sheet.count(), 0, 'shown once');
  await page.goto(app!.origin + '/#/settings/features'); await page.getByRole('link', { name: 'זמן שימוש' }).waitFor(); await page.waitForTimeout(300); await shot('features');
  const other = await app!.open('parent'); await other.getByText('בדיקת הודעות').first().waitFor(); assert.equal(await other.locator('dialog[open]').count(), 0, 'nor on another device');
  await other.getByText('כבויה. אפשר לראות איך זה עובד').scrollIntoViewIfNeeded(); if (shots) await other.screenshot({ path: join(shots, 'home.png') });
  const child = await app!.open('child'); await child.locator('.chat-row').first().waitFor(); assert.equal(await child.locator('dialog[open]').count(), 0);
  assert.equal((await child.evaluate(async () => (await fetch('/api/parent/news')).status)), 403);
  assert.deepEqual([page.errors, other.errors, child.errors], [[], [], []]);
  for (const p of [page, other, child]) await p.context().close();
});

test('every scene ends as written; reduced motion goes straight to the end; nothing overflows', { skip, timeout: 60_000 }, async () => {
  const page = await app!.open('parent', { width: 320, height: 640 }); await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(app!.origin + '/#/settings/check');
  const demo = page.locator('.check-demo');
  for (const scene of demoScenes) {
    await demo.getByRole('radio', { name: scene.tab }).click();
    await demo.locator('.check-demo__end:not(.is-waiting)').waitFor({ timeout: 2000 });
    assert.match(await demo.locator('.check-demo__end').innerText(), scene.alert ? /אולי/ : /אין התראה/, scene.id);
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('.check-demo')!.scrollWidth <= document.querySelector('.check-demo')!.clientWidth));
  assert.deepEqual(page.errors, []); await page.context().close();
});
