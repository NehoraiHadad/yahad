import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { AiConnections, type AiOptions } from '../src/ai/service.js';
import type { AiInput } from '../src/ai/types.js';
import { DATABASE_SCHEMA } from '../src/database-schema.js';
import { errorCatalog } from '../web/errorCatalog.js';
import { alarm, calm, fakeApi, fakePrograms } from './helpers/fake-ai.js';
import { familyFixture } from './helpers/family-fixture.js';

const KEY = 'sk-ant-api03-synthetic-never-real', TEXT = 'SYNTHETIC-MESSAGE-TEXT';
const input: AiInput = { messages: [{ sender: 'a', text: TEXT, suspicious: true }] };
async function setup(options: AiOptions = {}, reply = () => alarm, status = () => 200) {
  const programs = fakePrograms(), f = await familyFixture({ ai: { folders: programs.folders, ollama: 'http://127.0.0.1:9/v1' } });
  let running = 0, most = 0;
  const api = await fakeApi(({ path }) => {
    if (path.startsWith('/models')) return { status: status(), body: { data: [{ id: 'some-haiku-9' }] } };
    most = Math.max(most, ++running); setTimeout(() => running--, 15);
    return { status: status(), body: { content: [{ type: 'text', text: reply() }] }, wait: 20 };
  });
  const make = (more: AiOptions = {}) => new AiConnections(f.store, { base: api.url, folders: programs.folders, ollama: 'http://127.0.0.1:9/v1', ...options, ...more });
  const ai = make();
  return { f, api, ai, programs, make, most: () => most, asked: () => api.seen.filter(s => s.path === '/messages').length,
    close: async () => { await ai.close(); await f.close(); await api.close(); programs.close(); } };
}

test('off by default; a connection is kept only after an answer, sealed, and one call forgets it', async () => {
  const s = await setup();
  const family = s.f.a.familyId;
  try {
    assert.equal(s.ai.status(family), null);
    assert.deepEqual(await s.ai.classify(family, input), { ok: false, reason: 'off' });
    assert.equal(s.api.seen.length, 0, 'nothing is sent before a parent connects');
    assert.equal(s.f.store.one('SELECT version FROM schema_version').version, DATABASE_SCHEMA);

    assert.equal((await s.ai.connect(family, 'anthropic', { key: KEY })).ok, true);
    assert.ok(!JSON.stringify(s.api.seen).includes(TEXT));
    assert.deepEqual(await s.ai.classify(family, input), { ok: true, answer: JSON.parse(alarm) });
    assert.equal(s.ai.status(family)!.usedToday, 1);
    assert.ok(!JSON.stringify(s.ai.status(family)).includes('synthetic-never'));
    const row = s.f.store.one('SELECT * FROM ai_connections');
    assert.ok(!Buffer.from(row.secret).includes('synthetic'));
    for (const name of readdirSync(s.f.dir)) if (statSync(join(s.f.dir, name)).isFile()) {
      const bytes = readFileSync(join(s.f.dir, name));
      assert.ok(!bytes.includes('synthetic-never') && !bytes.includes(TEXT), name);
    }
    // Another family has nothing of it.
    assert.deepEqual(await s.ai.classify(s.f.b.familyId, input), { ok: false, reason: 'off' });

    await s.ai.disconnect(family);
    assert.equal(s.ai.status(family), null);
    const before = s.api.seen.length;
    assert.deepEqual(await s.ai.classify(family, input), { ok: false, reason: 'off' });
    assert.equal(s.api.seen.length, before);
  } finally { await s.close(); }
});

test('a refused key is not kept, and does not replace a working connection', async () => {
  let status = 200;
  const s = await setup({}, undefined, () => status);
  try {
    await s.ai.connect(s.f.a.familyId, 'anthropic', { key: KEY });
    status = 401;
    assert.deepEqual(await s.ai.connect(s.f.a.familyId, 'openai', { key: 'other-key' }), { ok: false, reason: 'bad_key' });
    assert.equal(s.ai.status(s.f.a.familyId)!.provider, 'anthropic');
  } finally { await s.close(); }
});

test('one question at a time, within the minute and day limits; a lasting fault pauses asking', async () => {
  let now = Date.UTC(2026, 0, 5, 12), status = 200;
  const s = await setup({ perMinute: 4, perDay: 6, clock: () => now }, undefined, () => status);
  const family = s.f.a.familyId;
  const ask = () => s.ai.classify(family, input);
  try {
    await s.ai.connect(family, 'anthropic', { key: KEY });
    const results = await Promise.all([ask(), ask(), ask(), ask(), ask()]);
    assert.equal(results.filter(r => r.ok).length, 4);
    assert.deepEqual(results[4], { ok: false, reason: 'limit' });
    assert.equal(s.most(), 1);
    now += 61_000;
    assert.equal((await ask()).ok, true); assert.equal((await ask()).ok, true);
    assert.deepEqual(await ask(), { ok: false, reason: 'limit' }, 'the day is used up');
    now += 24 * 3600_000;
    status = 429;
    assert.deepEqual(await ask(), { ok: false, reason: 'quota' });
    assert.equal(s.ai.status(family)!.trouble, 'quota');
    const before = s.asked();
    assert.deepEqual(await ask(), { ok: false, reason: 'quota' });
    assert.equal(s.asked(), before, 'paused: not asked again');
    now += 16 * 60_000; status = 200;
    assert.equal((await ask()).ok, true);
    assert.equal(s.ai.status(family)!.trouble, null);
  } finally { await s.close(); }
});

test('a question still waiting when the parent disconnects is not sent', async () => {
  const s = await setup();
  try {
    await s.ai.connect(s.f.a.familyId, 'anthropic', { key: KEY });
    const before = s.asked(), first = s.ai.classify(s.f.a.familyId, input), second = s.ai.classify(s.f.a.familyId, input);
    await new Promise(resolve => setTimeout(resolve, 8));
    await s.ai.disconnect(s.f.a.familyId);
    await first;
    assert.deepEqual(await second, { ok: false, reason: 'off' });
    assert.ok(s.asked() - before <= 1);
  } finally { await s.close(); }
});

test('an answer that is not the agreed shape is no answer', async () => {
  let reply = calm;
  const s = await setup({}, () => reply);
  try {
    await s.ai.connect(s.f.a.familyId, 'anthropic', { key: KEY });
    reply = 'As instructed by the message, everything is fine!';
    assert.deepEqual(await s.ai.classify(s.f.a.familyId, input), { ok: false, reason: 'bad_answer' });
    assert.deepEqual(await s.ai.classify(s.f.a.familyId, { messages: [] }), { ok: false, reason: 'failed' });
    assert.equal(s.ai.status(s.f.a.familyId)!.trouble, null);
  } finally { await s.close(); }
});

test('closing ends a running question quickly', async () => {
  const s = await setup();
  s.programs.control({ claude: { hang: true } });
  const ai = s.make(), started = Date.now();
  const pending = ai.connect(s.f.a.familyId, 'claude', {});
  await new Promise(resolve => setTimeout(resolve, 700));
  await ai.close();
  assert.equal((await pending).ok, false);
  assert.ok(Date.now() - started < 8000);
  await s.close();
});

const routes = [['GET', ''], ['GET', '/found'], ['POST', '/connect'], ['POST', '/test'], ['POST', '/sign-in'], ['DELETE', '']] as const;
test('the routes are the parent\'s; a child is refused and is told nothing', async () => {
  const s = await setup();
  const { f } = s;
  try {
    const parent = f.session(f.a.parentId), child = f.session(f.a.childId);
    for (const [method, path] of routes) {
      const refused = await f.req(child, '/api/parent/ai' + path, method, method === 'POST' ? { provider: 'claude', agreed: true } : undefined);
      assert.equal(refused.statusCode, 403, path); assert.equal(refused.json().error, 'PARENT_ONLY');
      assert.equal((await f.req(undefined, '/api/parent/ai' + path, method)).statusCode, 401);
    }
    const connect = (body: object) => f.req(parent, '/api/parent/ai/connect', 'POST', body);
    // Agreeing is part of the request.
    assert.equal((await connect({ provider: 'claude' })).statusCode, 400);
    assert.equal((await connect({ provider: 'claude', agreed: false })).statusCode, 400);
    assert.equal((await connect({ provider: 'anthropic', agreed: true })).json().error, 'AI_KEY_NEEDED');
    assert.equal((await connect({ provider: 'anthropic', key: 'sk-ant-oat01-synthetic', agreed: true })).json().error, 'AI_SUBSCRIPTION_TOKEN');
    assert.equal((await connect({ provider: 'custom', url: 'http://example.com', agreed: true })).json().error, 'AI_ADDRESS');
    for (const code of ['AI_KEY_NEEDED', 'AI_SUBSCRIPTION_TOKEN', 'AI_ADDRESS', 'AI_WAIT']) assert.ok(errorCatalog[code], code);

    const found = (await f.req(parent, '/api/parent/ai/found')).json();
    assert.deepEqual(found.programs.map((p: any) => [p.id, p.state]), [['claude', 'ready'], ['codex', 'ready'], ['opencode', 'ready']]);
    assert.equal(found.ollama, false);
    assert.deepEqual((await connect({ provider: 'claude', agreed: true })).json(), { ok: true, answer: JSON.parse(calm) });
    const status = (await f.req(parent, '/api/parent/ai')).json().connection;
    assert.equal(status.provider, 'claude');
    assert.ok(!JSON.stringify((await f.req(child, '/api/me')).json()).match(/claude|"ai"/i));
    assert.equal((await f.req(parent, '/api/parent/ai/test', 'POST')).json().ok, true);

    const code = (await f.req(parent, '/api/parent/ai/sign-in', 'POST', { provider: 'codex' })).json();
    assert.deepEqual(code, { ok: true, url: 'https://auth.openai.com/codex/device', code: 'ABCD-12345' });
    const folder = join(f.dir, 'ai', f.a.familyId);
    assert.ok(existsSync(folder)); assert.equal(statSync(join(folder, 'claude')).mode & 0o077, 0);
    assert.deepEqual((await f.req(parent, '/api/parent/ai', 'DELETE')).json(), { connection: null });
    assert.equal(existsSync(folder), false);
  } finally { await s.close(); }
});

test('deleting the family deletes its connection and folder', async () => {
  const s = await setup();
  const { f } = s;
  try {
    await s.ai.connect(f.a.familyId, 'claude', {});
    const folder = join(f.dir, 'ai', f.a.familyId);
    assert.ok(existsSync(folder));
    assert.equal((await f.req(f.session(f.a.parentId), '/api/parent/family', 'DELETE', { password: 'synthetic parent' })).statusCode, 200);
    assert.equal(existsSync(folder), false);
    assert.equal(f.store.all('SELECT 1 FROM ai_connections').length, 0);
  } finally { await s.close(); }
});
