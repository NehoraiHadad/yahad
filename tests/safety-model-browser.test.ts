/** The message check as a parent meets it: one switch, plain progress and faults, an alert
 * with its context, and "was this right?". Real server and browser, stand-in or real model. */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { browserApp, skip } from './helpers/browser-app.ts';
import { ModelManager, ModelUnavailable, type ModelStatus } from '../src/safety/model/manager.ts';
import { PACKS } from '../src/safety/model/packs.ts';

const group = '120363003@g.us', real = process.env.YAHAD_MODEL_FILES, shots = process.env.YAHAD_SHOTS;
class StandIn extends ModelManager {
  state: ModelStatus = { state: 'off' }; next: ModelStatus = { state: 'failed', fault: 'download' };
  override get status() { return this.state; }
  override get pack() { return PACKS.medium; }
  override async prepare() { this.state = this.next; this.onChange?.(); }
  override release() { this.state = { state: 'off' }; }
  override async close() {}
  override async read({ line }: Parameters<ModelManager['read']>[0]) {
    if (this.state.state !== 'ready') throw new ModelUnavailable('check');
    return line.text.includes('לא מדבר איתו') ? [0.0001, 0, 0.9999, 0, 0, 0] : [0.9999, 0.0001, 0, 0, 0, 0];
  }
}
const dir = mkdtempSync(join(tmpdir(), 'yahad-model-'));
const model = real ? new ModelManager(dir, { fetch: (async (url: string) => new Response(new Uint8Array(readFileSync(join(real, url.split('/').at(-1)!))))) as typeof fetch }) : new StandIn(dir);
let app: Awaited<ReturnType<typeof browserApp>> | undefined;
before(async () => { if (!skip) app = await browserApp(group, undefined, model); });
after(async () => { await app?.close(); rmSync(dir, { recursive: true, force: true }); });

test('a parent turns the check on, sees what is wrong or that it works, and answers an alert', { skip }, async () => {
  const page = await app!.open('parent'), shot = async (name: string) => { if (shots) await page.screenshot({ path: join(shots, name + '.png') }); };
  await page.goto(`${app!.origin}/#/child/${app!.family.childId}/account`);
  const card = page.locator('.message-check'), toggle = card.getByRole('switch');
  await toggle.waitFor(); await card.scrollIntoViewIfNeeded(); await shot('off');
  assert.equal(await toggle.getAttribute('aria-checked'), 'false');
  await toggle.click();
  if (model instanceof StandIn) {
    await card.getByText('ההורדה לא הצליחה.', { exact: false }).waitFor(); await shot('failed');
    model.next = { state: 'ready', pack: 'medium' };
    await card.getByRole('button', { name: 'ניסיון נוסף' }).click();
  }
  await card.getByText('הבדיקה פועלת ומותאמת למחשב שלך.').waitFor({ timeout: 60_000 }); await card.scrollIntoViewIfNeeded(); await shot('on');
  let at = Date.now();
  const say = (sender: string, text: string) => app!.service.ingest(app!.family.familyId, { id: 'SYN' + Math.random().toString(36).slice(2), groupId: group, sender, fromMe: false, time: ++at, kind: 'text', text });
  await say('נועה', 'מי בא היום לכדורגל אחרי הצהריים?');
  await say('איתי', 'אני בא, רק אסיים שיעורים');
  await say('נועה', 'רק שיובל לא יבוא. מהיום אף אחד לא מדבר איתו, תעבירו לכולם');
  await page.goto(`${app!.origin}/#/alerts`);
  const row = page.locator('.alert-row'); await row.waitFor({ timeout: 30_000 }); await shot('alerts');
  assert.equal(await row.count(), 1);
  assert.match(await row.innerText(), /אולי חרם או הדרה[\s\S]*יובל/);
  await row.click();
  const sheet = page.locator('dialog[open]'), wrong = sheet.getByRole('button', { name: 'טעות' });
  await wrong.click(); await sheet.locator('[aria-pressed=true]', { hasText: 'טעות' }).waitFor(); await shot('detail');
  await page.reload(); await row.click();
  assert.equal(await wrong.getAttribute('aria-pressed'), 'true');
  assert.deepEqual(page.errors, []);
  await page.context().close();
});
