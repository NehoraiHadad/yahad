/** Connecting an AI from the parent's phone, against the real server with stand-in programs
 * and a stand-in company. Skips without Chromium (set CHROMIUM_PATH). */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { AI_REASONS } from '../src/ai/types.ts';
import { aiProviders, aiReasons } from '../web/parent/AiSettings.tsx';
import { browserApp, skip } from './helpers/browser-app.ts';
import { calm, fakeApi, fakePrograms } from './helpers/fake-ai.ts';

let app: Awaited<ReturnType<typeof browserApp>> | undefined, api: Awaited<ReturnType<typeof fakeApi>> | undefined;
const programs = fakePrograms();
let status = 200;
before(async () => {
  if (skip) return;
  api = await fakeApi(({ path }) => path.startsWith('/models') ? { status, body: { data: [{ id: 'some-haiku-9' }] } } : { status, body: { content: [{ type: 'text', text: calm }] } });
  app = await browserApp('120363003@g.us', { folders: programs.folders, base: api.url, ollama: 'http://127.0.0.1:9/v1' });
});
after(async () => { await app?.close(); await api?.close(); programs.close(); });

test('every reason has words for the parent, and only the home option says nothing leaves', () => {
  for (const reason of AI_REASONS) assert.ok(aiReasons[reason]?.length > 5, reason);
  assert.deepEqual(Object.entries(aiProviders).filter(([, p]) => /לא יוצאת מהבית/.test(p.to)).map(([id]) => id), ['ollama']);
  for (const id of ['claude', 'codex', 'opencode', 'google', 'openai'] as const) assert.ok(aiProviders[id].terms && aiProviders[id].link, id);
});

const open = async (viewport?: { width: number; height: number }) => {
  const page = await app!.open('parent', viewport);
  await page.goto(app!.origin + '/#/settings/ai');
  return page;
};

/** Programs and subscriptions are folded away behind a warning. */
const advanced = (page: Awaited<ReturnType<typeof open>>) => page.getByText('מתקדם: תוכנות AI ומנויים').click();

test('a key and a home server come first; programs are folded away with a warning', { skip }, async () => {
  const page = await open(), fold = page.locator('.ai-advanced');
  await page.getByText('לא צריך לחבר AI כדי לקבל אותן').waitFor();
  await fold.locator('.ai-program').first().waitFor({ state: 'attached' });
  assert.equal(await fold.locator('.ai-program').first().isVisible(), false);
  await page.getByRole('radio', { name: 'שרת בבית' }).click();
  await page.getByLabel('כתובת', { exact: true }).fill('http://127.0.0.1:9/v1');
  await page.getByRole('button', { name: 'המשך' }).click();
  assert.match(await page.locator('dialog[open]').innerText(), /לשרת שבכתובת שהזנתם/);
  await page.locator('dialog[open]').getByRole('button', { name: 'ביטול' }).click();
  await advanced(page);
  assert.equal(await fold.locator('.ai-program').first().isVisible(), true);
  await fold.getByText('לא ברור שזה מותר').waitFor();
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('a program found on the computer: connect, agree, connected, disconnect', { skip }, async () => {
  programs.control({ codex: { signedOut: true }, opencode: { version: '0.1.0' } });
  const page = await open();
  await advanced(page);
  const claude = page.locator('.ai-program', { hasText: 'Claude Code' });
  await claude.getByRole('button', { name: 'חיבור', exact: true }).click();
  const dialog = page.locator('dialog[open]');
  assert.match(await dialog.innerText(), /מה יישלח[\s\S]*Anthropic[\s\S]*תנאי השימוש/);
  assert.ok(!programs.runs().some(r => r.text), 'nothing is asked before agreeing');
  await dialog.getByRole('button', { name: 'ביטול' }).click();
  await claude.getByRole('button', { name: 'חיבור', exact: true }).click();
  await dialog.getByRole('button', { name: 'הבנתי, לחבר' }).click();
  await page.getByRole('heading', { name: /מחובר:\s*Claude Code/ }).waitFor();
  await page.getByRole('button', { name: 'ניתוק' }).click();
  await page.getByRole('heading', { name: 'איך לחבר?' }).waitFor();
  assert.deepEqual(page.errors, []);
  await page.context().close();
});

test('signing in to Codex shows the company\'s page and code, then offers to connect', { skip }, async () => {
  programs.control({ codex: { signedOut: true, signInMs: 3000 } });
  const page = await open();
  await advanced(page);
  const codex = page.locator('.ai-program', { hasText: 'Codex' });
  await codex.getByRole('button', { name: 'כניסה לחשבון' }).click();
  await codex.getByText('ABCD-12345').waitFor();
  assert.equal(await codex.getByRole('link', { name: 'פתיחת הדף' }).getAttribute('href'), 'https://auth.openai.com/codex/device');
  programs.control({});
  await codex.getByRole('button', { name: 'חיבור', exact: true }).waitFor({ timeout: 15_000 });
  await page.context().close();
});

test('a pasted key names its company, a refused key is explained, and the key never comes back', { skip }, async () => {
  const page = await open(), key = 'sk-ant-api03-synthetic-never-real';
  await page.getByLabel('מפתח', { exact: true }).fill(key);
  await page.getByText('זיהינו:').waitFor();
  await page.getByRole('button', { name: 'המשך' }).click();
  const dialog = page.locator('dialog[open]');
  status = 401;
  await dialog.getByRole('button', { name: 'הבנתי, לחבר' }).click();
  await dialog.getByText(aiReasons.bad_key).waitFor();
  status = 200;
  await dialog.getByRole('button', { name: 'הבנתי, לחבר' }).click();
  await page.getByRole('heading', { name: /מחובר:\s*Anthropic/ }).waitFor();
  await page.getByRole('button', { name: 'בדיקת החיבור' }).click();
  await page.getByText('הבדיקה עברה').waitFor();
  assert.ok(!(await page.content()).includes('synthetic-never'));
  await page.getByRole('button', { name: 'ניתוק' }).click();
  // A plain "sk-" key belongs to more than one company: the parent says which.
  await page.getByLabel('מפתח', { exact: true }).fill('sk-0123456789');
  await page.getByRole('button', { name: 'המשך' }).click();
  await page.getByText('בחרו של איזו חברה המפתח.').waitFor();
  assert.deepEqual(page.errors, []);
  await page.context().close();
});
