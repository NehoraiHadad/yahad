/** The parent area in a real browser against the real server: dialogs and navigation share
 * the browser history. Skips without Chromium (set CHROMIUM_PATH). */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { browserApp, skip } from './helpers/browser-app.ts';

let app: Awaited<ReturnType<typeof browserApp>> | undefined;
before(async () => { if (!skip) app = await browserApp('120363003@g.us'); });
after(() => app?.close());

test('adding a child closes the sheet and stays on the new child; Back returns home once', { skip }, async () => {
  const page = await app!.open('parent');
  await page.getByRole('button', { name: 'הוספה', exact: true }).click();
  const sheet = page.locator('dialog[open]'), password = randomBytes(12).toString('hex');
  await sheet.getByLabel('שם הילד או הילדה').fill('ילדה סינתטית');
  await sheet.getByLabel('סיסמה', { exact: true }).fill(password);
  await sheet.getByLabel('אישור הסיסמה').fill(password);
  await sheet.getByRole('button', { name: 'יצירה ובחירת שיחות' }).click();
  await page.getByText(/החשבון של\s*ילדה סינתטית\s*נוצר/).waitFor();
  await page.waitForTimeout(300); // Long enough for a history.back() to land.
  assert.match(new URL(page.url()).hash, /^#\/child\/.+\/chats$/);
  await page.goBack();
  await page.locator('.parent-home').waitFor();
  assert.deepEqual(page.errors, []);
  await page.context().close();
});
