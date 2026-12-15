// Run only via tests/waha-offline.sh in a disposable, networkless WAHA container.
import { strict as assert } from 'node:assert';
import { networkInterfaces } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { createApp } from '../src/server.js';
import { loadConfig } from '../src/config.js';
import { writeFileSync } from 'node:fs';

assert.ok(
  Object.values(networkInterfaces())
    .flat()
    .every((i) => i?.internal),
);
const dir = '/app/.sessions/yahad-test';
const master = '/tmp/yahad-test.key';
writeFileSync(master, Buffer.alloc(32, 7).toString('base64'), { mode: 0o600 });
Object.assign(process.env, {
  DATA_DIR: dir,
  MASTER_KEY_FILE: master,
  CONNECTOR: 'waha',
  ALLOW_REAL_WHATSAPP: 'I_APPROVE_UNOFFICIAL_LINK',
  WAHA_URL: 'http://127.0.0.1:3000',
  WAHA_CALLBACK_URL: 'http://127.0.0.1:3210/hooks/waha',
  WAHA_HOOK_KEY: 'synthetic-callback-no-network-0000000000',
  APP_ORIGIN: 'http://127.0.0.1:3210',
  COOKIE_SECURE: 'false',
});
const config = loadConfig();
const { app, store, service } = await createApp(config, { boot: false });
let hooks = 0;
app.addHook('onResponse', async (req, res) => {
  if (req.url === '/hooks/waha' && res.statusCode === 200) hooks++;
});
try {
  await app.listen({ host: '127.0.0.1', port: 3210 });
  const existing = store.one('SELECT id FROM families');
  if (existing) await service.boot();
  else {
    const f = await store.createFamily('Local', { name: 'Parent', password: randomUUID() });
    const parent = store.createSession(store.user(store.one('SELECT * FROM users WHERE id=?', f.parentId)));
    const response = await app.inject({
      url: '/api/parent/connect',
      method: 'POST',
      headers: { origin: config.origin, cookie: 'sid=' + parent.sid, 'x-csrf-token': parent.csrf },
    });
    assert.equal(response.statusCode, 200);
  }
  const family = store.one('SELECT id FROM families').id;
  // A cold ARM runner must first start WAHA and exhaust the provider's
  // offline connection attempts. Keep the same assertions on both boots.
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    if (service.states.get(family)?.state === 'conflict' && (existing || hooks)) break;
    await delay(500);
  }
  const url = config.waha!.url + '/api/sessions/default';
  const session = await (await fetch(url, { headers: { 'X-Api-Key': config.waha!.apiKey } })).json();
  assert.equal(session.config.metadata.yahad, store.authGet(family, 'waha:binding'));
  assert.equal(session.status, 'FAILED');
  assert.equal(service.states.get(family)?.state, 'conflict');
  assert.equal(session.me, null);
  if (!existing) assert.ok(hooks > 0);
  console.log(
    'PASS',
    existing ? 'restart' : 'creation',
    'unpaired session, expected offline failure, accepted callbacks',
    hooks,
  );
} finally {
  await app.close();
}
