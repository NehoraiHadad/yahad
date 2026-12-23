/** The message check as a parent meets it: one switch, plain progress and faults, an alert
 * with its context, and "was this right?". Real server and browser, stand-in or real model. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserApp, skip } from './helpers/browser-app.ts';
import { ModelManager, ModelUnavailable, type ModelStatus } from '../src/safety/model/manager.ts';
import { EXAMPLE, PACKS } from '../src/safety/model/packs.ts';

const group = '120363003@g.us', real = process.env.YAHAD_MODEL_FILES, shots = process.env.YAHAD_SHOTS;
class StandIn extends ModelManager {
  state: ModelStatus = { state: 'off' }; next: ModelStatus = { state: 'failed', fault: 'blocked' };
  override get status() { return this.state; }
  override get pack() { return PACKS.medium; }
  override async prepare() { this.state = this.next; this.onChange?.(); }
  override release() { this.state = { state: 'off' }; }
  override async close() {}
  override async read({ line }: Parameters<ModelManager['read']>[0]) {
    if (this.state.state !== 'ready') throw new ModelUnavailable('check');
    if (line.text === EXAMPLE.line.text) return [0.0001, 0, 0, 0.9999, 0, 0];
    return line.text.includes('לא מדבר איתו') ? [0.0001, 0, 0.9999, 0, 0, 0] : [0.9999, 0.0001, 0, 0, 0, 0];
  }
}
const sent: string[] = [];
const dir = mkdtempSync(join(tmpdir(), 'yahad-model-'));
const model = real ? new ModelManager(dir, { fetch: (async (url: string) => new Response(new Uint8Array(readFileSync(join(real, url.split('/').at(-1)!))))) as typeof fetch }) : new StandIn(dir);
let app: Awaited<ReturnType<typeof browserApp>> | undefined;
before(async () => { if (!skip) app = await browserApp(group, undefined, model, (async (_: string, init: RequestInit) => { sent.push(String(init.body)); return new Response(null, { status: 204 }); }) as typeof fetch); });
after(async () => { await app?.close(); rmSync(dir, { recursive: true, force: true }); });

test('a parent turns the check on, sees what is wrong or that it works, and answers an alert', { skip }, async () => {
  const page = await app!.open('parent'), shot = async (name: string) => { if (shots) await page.waitForTimeout(700); if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
  await page.goto(`${app!.origin}/#/child/${app!.family.childId}/account`);
  const card = page.locator('.message-check'), toggle = card.getByRole('switch');
  await toggle.waitFor(); await card.scrollIntoViewIfNeeded(); await shot('off');
  assert.equal(await toggle.getAttribute('aria-checked'), 'false');
  await toggle.click();
  if (model instanceof StandIn) {
    await card.getByText('huggingface.co', { exact: false }).waitFor(); await shot('failed');
    model.next = { state: 'ready', pack: 'medium' };
    await card.getByRole('button', { name: 'ניסיון נוסף' }).click();
  }
  await card.getByText('הבדיקה פועלת.').waitFor({ timeout: 60_000 }); await card.scrollIntoViewIfNeeded(); await shot('on');
  await card.getByText('עוד לא נבדקו הודעות.', { exact: false }).waitFor();
  await card.getByRole('button', { name: 'בדיקה עכשיו' }).click();
  await card.getByText('זוהה בתור איום או סחיטה', { exact: false }).waitFor({ timeout: 60_000 }); await shot('tried');
  let at = Date.now();
  const say = (sender: string, text: string) => app!.service.ingest(app!.family.familyId, { id: 'SYN' + Math.random().toString(36).slice(2), groupId: group, sender, fromMe: false, time: ++at, kind: 'text', text });
  await say('נועה', 'מי בא היום לכדורגל אחרי הצהריים?');
  await say('איתי', 'אני בא, רק אסיים שיעורים');
  await say('נועה', 'רק שיובל לא יבוא. מהיום אף אחד לא מדבר איתו, תעבירו לכולם');
  // The settings lead to it, and no longer to an AI that nothing uses yet.
  await page.goto(`${app!.origin}/#/settings`);
  await page.getByRole('link', { name: 'בדיקת הודעות' }).click();
  await page.getByText('נבדקו 3 הודעות', { exact: false }).waitFor({ timeout: 40_000 }); await shot('settings');
  assert.equal(await page.getByRole('link', { name: 'בדיקה נוספת עם AI' }).count(), 0);
  const own = page.getByLabel('ניסיון: כתבו הודעה ובדקו'); await own.fill('מחר יש חוג בארבע');
  await page.getByRole('button', { name: 'בדיקת ההודעה' }).click(); await page.getByText('לא הייתה מגיעה התראה').waitFor({ timeout: 60_000 });
  const here = page.locator('.settings-page').getByRole('switch'); assert.equal(await here.getAttribute('aria-checked'), 'true');
  await page.goto(`${app!.origin}/#/alerts`);
  const row = page.locator('.alert-row'); await row.waitFor({ timeout: 30_000 }); await shot('alerts');
  assert.equal(await row.count(), 1);
  assert.match(await row.innerText(), /אולי חרם או הדרה[\s\S]*יובל/);
  await row.click();
  const sheet = page.locator('dialog[open]'), wrong = sheet.getByRole('button', { name: 'טעות' });
  await wrong.click(); await sheet.locator('[aria-pressed=true]', { hasText: 'טעות' }).waitFor(); await shot('detail');
  await page.reload(); await row.click();
  assert.equal(await wrong.getAttribute('aria-pressed'), 'true');
  await sheet.getByLabel('מה באמת היה כאן?').selectOption('insult'); await shot('kind');
  // A message the check missed, pointed out from the chat.
  await sheet.getByRole('button', { name: 'מעבר לשיחות של ההורה' }).click();
  await page.locator('.chat-row').first().click();
  const message = page.locator('[data-message-id]', { hasText: 'רק אסיים שיעורים' }).first(); await message.waitFor();
  await message.getByText('רק אסיים שיעורים').click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'היה צריך להתריע' }).click(); await shot('missed');
  await page.getByRole('button', { name: 'מצוקה' }).click(); await page.getByText('נשמר במחשב שבבית.').waitFor();
  await page.goto(`${app!.origin}/#/child/${app!.family.childId}/account`); await page.reload();
  await card.getByRole('button', { name: 'עזרה בשיפור הבדיקה' }).click();
  const report = page.locator('.message-report'); await report.waitFor(); await shot('report');
  assert.equal((await page.locator('dialog[open] .y-modal__panel').boundingBox())!.x, 0, 'the sheet fills the screen');
  assert.match(await report.innerText(), /told=exclusion parent=insult[\s\S]*told=none parent=selfharm/);
  const shown = (await report.innerText()).trim();
  await page.getByRole('button', { name: 'שליחה' }).click(); await page.getByText('הדוח נשלח. תודה!').waitFor();
  assert.deepEqual(sent, [shown]);
  assert.deepEqual(page.errors, []);
  await page.context().close();
});
