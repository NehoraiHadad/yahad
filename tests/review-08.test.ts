import { test } from 'node:test';
import assert from 'node:assert/strict';
import { familyFixture, granted } from './helpers/family-fixture.js';

test('a page never receives another account\'s data after the shared cookie was replaced', async () => {
  const f = await familyFixture();
  try {
    const parent = f.session(f.a.parentId);
    const get = (account?: string) => f.app.inject({ url: '/api/groups', headers: { cookie: 'sid=' + parent.sid, ...(account ? { 'x-yahad-account': account } : {}) } });
    const refused = await get(f.a.childId);
    assert.equal(refused.statusCode, 409); assert.equal(refused.json().error, 'ACCOUNT_CHANGED');
    assert.equal((await get(f.a.parentId)).statusCode, 200);
    assert.equal((await get()).statusCode, 200);
    // Images and downloads cannot send a header, so their address names the account.
    const photo = (account: string) => f.app.inject({ url: `/api/groups?account=${account}`, headers: { cookie: 'sid=' + parent.sid } });
    assert.equal((await photo(f.a.childId)).json().error, 'ACCOUNT_CHANGED');
    assert.equal((await photo(f.a.parentId)).statusCode, 200);
  } finally { await f.close(); }
});

test('reading a group message again after its receipts writes and announces nothing', async () => {
  const f = await familyFixture();
  try {
    f.config.connector = 'waha';
    const own = { id: 'MINE', fromMe: true, sender: 'אני', status: 'sent' as const, time: Date.now() };
    await f.incoming(granted, 'synthetic', own);
    f.service.update(f.a.familyId, granted, 'MINE', { status: 'read' });
    let writes = 0; const put = f.store.putMessage.bind(f.store);
    f.store.putMessage = ((...args: Parameters<typeof put>) => { writes++; return put(...args); }) as typeof put;
    await f.incoming(granted, 'synthetic', own);
    assert.equal(writes, 0);
    assert.equal(f.store.getMessage(f.a.familyId, granted, 'MINE')!.status, 'read');
  } finally { f.config.connector = 'mock'; await f.close(); }
});
