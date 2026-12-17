import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import { fixture, message } from './helpers/waha.js';

const f = await fixture(true);
const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
  headless: true,
});
const parent = await browser.newPage(),
  child = await browser.newPage();
try {
  const origin = await f.app.listen({ port: 0, host: '127.0.0.1' });
  f.config.origin = origin;
  const port = Number(new URL(origin).port);
  async function restart() {
    await f.restart();
    await f.app.listen({ host: '127.0.0.1', port });
  }
  await restart();
  for (const [page, user] of [
    [parent, f.parent],
    [child, f.child],
  ] as const) {
    page.setDefaultTimeout(15000);
    await page.context().addCookies([{ name: 'sid', value: user.sid, url: origin }]);
  }
  f.store.authSet(f.family.familyId, 'creds', JSON.stringify({ me: { id: '11:2@s.whatsapp.net' } }));
  f.store.run('UPDATE families SET linked=1');
  f.data.initialStatus = 'SCAN_QR_CODE';
  await parent.goto(origin + '/#/settings/connection');
  await parent.getByRole('button', { name: 'מעבר ל־WAHA ואיפוס הרשאות הילדים' }).click();
  await parent.locator('dialog[open]').getByRole('button', { name: 'מעבר ואיפוס ההרשאות' }).click();
  await parent.locator('.qr img').waitFor();
  assert.ok(f.store.session(f.child.sid));
  assert.equal(f.config.connector, 'baileys');
  Object.assign(f.data.session as object, { status: 'WORKING' });
  await parent.getByText('WAHA שומר עותק מקומי נוסף של השיחות ונתוני הקישור. אחרי ניתוק בודקים בטלפון את רשימת המכשירים המקושרים.', { exact: true }).waitFor({ state: 'attached' });
  await parent.waitForFunction(() => !document.body.textContent?.includes('מעבר ל־WAHA ואיפוס'));
  assert.equal(f.store.session(f.child.sid), undefined);
  const newLogin = f.store.createSession(f.store.user(f.store.one('SELECT * FROM users WHERE id=?', f.family.childId)));
  await child.context().addCookies([{ name: 'sid', value: newLogin.sid, url: origin }]);
  await parent.goto(origin + `/#/child/${f.family.childId}/chats`);
  const granted = parent.locator('.grant-row').filter({ hasText: 'Shared room' }).locator('[aria-checked=true], input:checked');
  await parent.getByRole('button', { name: 'בחירת שיחות' }).click();
  await parent.locator('.picker-row').filter({ hasText: 'Shared room' }).click();
  await parent.locator('dialog[open]').getByRole('button', { name: 'הוספת שיחה אחת' }).click();
  await granted.waitFor();
  await child.goto(origin);
  const open = async () => {
    await child.getByText('Shared room').first().click();
    await child.locator('.cv-bubble').getByText('First', { exact: true }).waitFor();
    assert.doesNotMatch(await child.locator('body').innerText(), /Private room|Private text|Never display/);
  };
  await open();
  await child.waitForFunction(() =>
    [...document.querySelectorAll<HTMLImageElement>('.cv-bubble img')].some((img) => img.naturalWidth > 0),
  );
  await child.locator('.history-status button').click();
  await child.locator('.cv-bubble').getByText('Older message').waitFor();
  await child.locator('input[type=file]').setInputFiles('fixtures/garden.jpg');
  const sent = child.waitForResponse((r) => r.url().endsWith('/media') && r.request().method() === 'POST');
  await child.locator('.send-button').click();
  assert.equal((await sent).status(), 200);
  assert.equal(f.data.photos, 1);
  console.log('PASS grant, incoming and outgoing media, history and child isolation');
  const scansBeforeOutage = f.data.qr;
  assert.ok(scansBeforeOutage > 0);
  f.data.offline = true;
  await f.hook();
  await parent.waitForFunction(
    async () => (await (await fetch('/api/parent/overview')).json()).state === 'reconnecting',
  );
  f.data.rows.push(message('gap', 'During outage'));
  f.data.offline = false;
  // No webhook: a scheduled pull must close the gap.
  await child.locator('.cv-bubble').getByText('During outage').waitFor();
  await Promise.all([f.hook(), f.hook()]);
  await parent.getByRole('button', { name: 'רענון רשימת השיחות' }).click();
  Object.assign(f.data.session as object, { status: 'STOPPED' });
  await restart();
  await f.hook();
  await Promise.all([parent.reload(), child.reload()]);
  await granted.waitFor();
  if (!(await child.locator('.cv-stream').count())) await open();
  await child.locator('.cv-bubble').getByText('During outage').waitFor();
  assert.equal(await child.locator('.cv-bubble').getByText('During outage').count(), 1);
  assert.doesNotMatch(await child.locator('body').innerText(), /Private room|Private text|Never display/);
  assert.equal(f.data.qr, scansBeforeOutage);
  assert.equal(f.data.starts, 1);
  assert.equal(f.data.created, 1);
  console.log('PASS outage, callback replay, resync, restart, no repeat QR or duplicate');
} catch (e) {
  console.error(
    (await parent.locator('body').innerText()).slice(0, 650),
    (await child.locator('body').innerText()).slice(0, 650),
  );
  throw e;
} finally {
  await browser.close();
  await f.close();
}
