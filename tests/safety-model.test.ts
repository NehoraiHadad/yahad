import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { familyFixture, granted, shared, ungranted } from './helpers/family-fixture.js';
import { ModelManager, ModelUnavailable, type ModelStatus } from '../src/safety/model/manager.js';
import { encodeInput, reading, worrying, type ModelInput } from '../src/safety/model/input.js';
import { CHECKS, EXAMPLE, MODELS, PACKS, RUNTIME, type Pack } from '../src/safety/model/packs.js';
import { readReport } from '../src/safety/report-format.js';
import { REPORT_URL } from '../src/safety/report.js';
import { demoScenes } from '../web/parent/demoScenes.js';
import { Tokenizer } from '../src/safety/model/tokenizer.js';
import { ModelWorker, modelInput } from '../src/safety/model/worker.js';

// Synthetic messages only. The stand-in model answers by marker words, never by meaning.
const SECRET = 'qworblen';
const logit = (score: number, label: number) => {
  const harm = 1 / (1 + Math.exp(-score)), p = [1 - harm, 0, 0, 0, 0, 0];
  p[label] = harm; return p;
};
class FakeModel extends ModelManager {
  seen: ModelInput[] = []; state: ModelStatus = { state: 'off' }; broken = 0;
  constructor() { super(join(tmpdir(), 'never-used')); }
  override get status() { return this.state; }
  override get pack(): Pack { return { ...PACKS.small, limits: { one: 9, few: 4 } }; }
  override async prepare() { this.state = { state: 'ready', pack: 'small' }; }
  override release() { this.state = { state: 'off' }; }
  override async close() {}
  override async read(input: ModelInput) {
    this.seen.push(input);
    if (this.broken-- > 0) throw new ModelUnavailable('check');
    const { text } = input.line;
    return text.includes('STRONG') ? logit(10, 2) : text.includes('THREAT') ? logit(10, 3) : text.includes('HALF') ? logit(6, 1) : logit(-9, 1);
  }
}
async function checked(on = true, reports?: typeof fetch) {
  const model = new FakeModel(), f = await familyFixture({ model, reports });
  const parent = f.session(f.a.parentId);
  const set = (enabled: boolean, child = f.a.childId) => f.req(parent, `/api/parent/message-check/${child}`, 'PUT', { enabled });
  if (on) assert.equal((await set(true)).statusCode, 200);
  const settle = async () => { for (let i = 0; i < 3; i++) await f.modelWorker.drain(); };
  const alerts = async (query = '?kind=model') => (await f.req(parent, '/api/parent/alerts' + query)).json().items as any[];
  return { ...f, model, parent, set, settle, alerts };
}

test('off by default: nothing is prepared or read; the parent turns it on, a child only learns that alerts are on', async () => {
  const f = await checked(false);
  try {
    const child = f.session(f.a.childId), other = f.session(f.b.parentId);
    await f.incoming(granted, 'STRONG'); await f.settle();
    assert.equal(f.model.seen.length, 0);
    assert.deepEqual((await f.req(f.parent, '/api/parent/message-check')).json(), { children: [], model: { state: 'off' }, seen: { count: 0, at: null } });
    for (const [method, url, body] of [['GET', '/api/parent/message-check', undefined], ['PUT', `/api/parent/message-check/${f.a.childId}`, { enabled: true }],
      ['POST', `/api/parent/alerts/${f.a.childId}/feedback`, { answer: 'none' }], ['GET', '/api/parent/message-check/report', undefined], ['POST', '/api/parent/message-check/try', {}],
      ['POST', `/api/groups/${encodeURIComponent(granted)}/messages/X/missed`, { answer: 'insult' }]] as const)
      assert.equal((await f.req(child, url, method, body)).statusCode, 403, url);
    assert.equal((await f.req(other, `/api/parent/message-check/${f.a.childId}`, 'PUT', { enabled: true })).statusCode, 404);
    assert.deepEqual((await f.set(true)).json().children, [f.a.childId]);
    assert.equal((await f.req(child, '/api/me')).json().safetyActive, true);
    assert.equal((await f.req(f.session(f.siblingId), '/api/me')).json().safetyActive, false);
    assert.deepEqual((await f.req(other, '/api/parent/message-check')).json().children, []);
    await f.set(false);
    assert.equal(f.model.state.state, 'off');
    assert.equal((await f.req(child, '/api/me')).json().safetyActive, false);
  } finally { await f.close(); }
});

test('one alert for a conversation, on its strongest message; another strong kind is told as well', async () => {
  const f = await checked();
  try {
    const now = Date.now(); let n = 0;
    const say = (group: string, text: string, id: string) => f.incoming(group, text, { id, time: now + ++n });
    await say(granted, 'hello', 'A0'); await say(granted, 'HALF one', 'A1'); await say(granted, 'HALF two', 'A2'); await f.settle();
    assert.equal((await f.alerts()).length, 0, 'two doubtful messages are not enough');
    await say(granted, 'HALF more', 'A2b'); await say(granted, 'HALF more', 'A2c'); await f.settle();
    assert.deepEqual((await f.alerts()).map(a => [a.messageId, a.label, a.childId, a.answer]), [['A1', 'insult', f.a.childId, null]]);
    await say(granted, 'HALF three', 'A3'); await say(granted, 'STRONG', 'A4'); await say(granted, 'STRONG again', 'A5'); await f.settle();
    assert.deepEqual((await f.alerts()).map(a => a.messageId).sort(), ['A1', 'A4']);
    await say(ungranted, 'STRONG', 'B1'); await say(shared, 'THREAT', 'C1'); await f.settle();
    assert.deepEqual((await f.alerts()).map(a => [a.messageId, a.childId]).filter(([id]) => /[BC]/.test(id)), [['C1', f.a.childId]]);
    assert.ok(!f.model.seen.some(input => input.past.length > 15));
  } finally { await f.close(); }
});

test('an edit is judged afresh, a deletion removes the alert, and feedback belongs to the family', async () => {
  const f = await checked();
  try {
    await f.incoming(granted, 'STRONG', { id: 'E' }); await f.incoming(shared, 'THREAT', { id: 'D' }); await f.settle();
    const items = await f.alerts(); assert.equal(items.length, 2);
    const url = `/api/parent/alerts/${items.find(a => a.messageId === 'D').id}/feedback`;
    assert.equal((await f.req(f.session(f.b.parentId), url, 'POST', { answer: 'insult' })).statusCode, 404);
    assert.equal((await f.req(f.parent, url, 'POST', { answer: 'none' })).statusCode, 200);
    assert.equal((await f.alerts()).find(a => a.messageId === 'D').answer, 'none');
    f.service.update(f.a.familyId, granted, 'E', { text: 'fine now', edited: true }); await f.settle();
    assert.deepEqual((await f.alerts()).map(a => a.messageId), ['D']);
    f.service.update(f.a.familyId, shared, 'D', { deleted: true });
    assert.equal((await f.alerts()).length, 0);
    assert.equal(f.store.one('SELECT count(*) AS n FROM safety_answers').n, 0);
  } finally { await f.close(); }
});

test('history and old messages are not read; work waits while the model is not ready and survives a failure', async () => {
  const f = await checked();
  try {
    await f.incoming(granted, 'STRONG', { id: 'H', history: { requestId: 'r' } });
    await f.incoming(granted, 'STRONG', { id: 'O', time: Date.now() - 3600_000 }); await f.settle();
    assert.equal(f.model.seen.length, 0);
    f.model.state = { state: 'downloading', pack: 'small', progress: 1 };
    await f.incoming(granted, 'STRONG', { id: 'W' }); await f.settle();
    assert.equal((await f.alerts()).length, 0); assert.equal(f.store.safetyModelQueue.refresh(), 1);
    f.model.state = { state: 'ready', pack: 'small' }; f.model.broken = 1; await f.settle();
    assert.equal(f.store.safetyModelQueue.refresh(), 1, 'kept for another try');
    f.store.run('UPDATE safety_model_queue SET next_at=0'); await f.settle();
    assert.deepEqual((await f.alerts()).map(a => a.messageId), ['W']);
  } finally { await f.close(); }
});

test('the parent sees how much was read, and can check now without a message, an alert or a count', async () => {
  const f = await checked(false);
  try {
    const attempt = () => f.req(f.parent, '/api/parent/message-check/try', 'POST', {});
    assert.equal((await attempt()).json().error, 'CHECK_NOT_READY');
    await f.set(true);
    const seen = async () => (await f.req(f.parent, '/api/parent/message-check')).json().seen;
    assert.deepEqual(await seen(), { count: 0, at: null });
    const from = Date.now();
    await f.incoming(granted, 'hello'); await f.incoming(ungranted, 'hello'); await f.settle();
    const { count, at } = await seen(); assert.equal(count, 1); assert.ok(at >= from && at <= Date.now());
    assert.deepEqual((await f.req(f.session(f.b.parentId), '/api/parent/message-check')).json().seen, { count: 0, at: null });
    const calm = (await attempt()).json(); // The stand-in knows only its marker words.
    assert.deepEqual([calm.text, calm.told], [EXAMPLE.line.text, false]);
    const own = (text: string) => f.req(f.parent, '/api/parent/message-check/try', 'POST', { text });
    const typed = (await own(` STRONG ${SECRET} `)).json(); assert.deepEqual([typed.text, typed.label, typed.told], [`STRONG ${SECRET}`, 'exclusion', true]);
    for (const bad of ['', '  ', 'x'.repeat(501)]) assert.equal((await own(bad)).statusCode, 400);
    f.model.read = async input => { assert.deepEqual(input, EXAMPLE); return logit(10, 3); };
    const { label, told, ms } = (await attempt()).json(); assert.deepEqual([label, told, Number.isInteger(ms)], ['threat', true, true]);
    f.model.read = async () => { throw new ModelUnavailable('check'); };
    assert.equal((await attempt()).json().error, 'CHECK_FAILED');
    assert.equal((await seen()).count, 1); assert.equal((await f.alerts()).length, 0);
    for (let i = 0; i < 6; i++) await attempt();
    assert.equal((await attempt()).json().error, 'CHECK_WAIT');
  } finally { await f.close(); }
});

test('the report holds kinds and numbers only, and a parent can point out what was missed', async () => {
  const sent: [string, RequestInit][] = []; let status = 204;
  const f = await checked(true, (async (url: string, init: RequestInit) => { sent.push([url, init]); if (!status) throw new TypeError('offline'); return new Response(null, { status }); }) as typeof fetch);
  try {
    const now = Date.now(), url = '/api/parent/message-check/report', text = async () => (await f.req(f.parent, url)).json().text as string;
    const missed = (id: string, answer: string, group = granted, who = f.parent) => f.req(who, `/api/groups/${encodeURIComponent(group)}/messages/${id}/missed`, 'POST', { answer });
    assert.equal((await missed('M1', 'threat')).statusCode, 404);
    await f.incoming(granted, `STRONG ${SECRET}`, { id: 'M0', time: now, sender: SECRET }); await f.incoming(shared, `HALF ${SECRET}`, { id: 'M1', time: now + 1 });
    await f.incoming(granted, SECRET, { id: 'M2', time: now + 2 }); await f.settle();
    const [alert] = await f.alerts();
    assert.match(await text(), /told=exclusion parent=unanswered score=10 x1/);
    await f.req(f.parent, `/api/parent/alerts/${alert.id}/feedback`, 'POST', { answer: 'insult' });
    assert.equal((await missed('M1', 'threat', shared)).statusCode, 200);
    assert.equal((await missed('M2', 'selfharm')).statusCode, 200);
    assert.equal((await missed('M2', 'nonsense')).statusCode, 400);
    assert.equal((await missed('M2', 'insult', granted, f.session(f.b.parentId))).statusCode >= 403, true);
    const lines = (await text()).split('\n');
    assert.deepEqual(lines.slice(2), ['models message-check-3 small', 'days 30', 'messages checked up to 100',
      'told=exclusion parent=insult score=10 x1', 'told=none parent=selfharm score=-9 chat-alerted x1', 'told=none parent=threat score=6 x1']);
    assert.ok(readReport(await text()));
    const other = (await f.req(f.session(f.b.parentId), url)).json();
    assert.equal(other.answers, 0); assert.doesNotMatch(other.text, /told=/);
    for (const row of f.store.all('SELECT body FROM safety_missed')) assert.doesNotMatch(Buffer.from(row.body).toString('latin1'), /selfharm|threat/);
    await missed('M2', 'none'); assert.doesNotMatch(await text(), /selfharm/);
    f.model.broken = 1; await missed('M2', 'insult'); assert.match(await text(), /told=none parent=insult chat-alerted x1/, 'saved even when the model cannot answer');
    // Sent only by the parent, only as they saw it, and never counted twice.
    const send = (body: string, who = f.parent) => f.req(who, url, 'POST', { text: body });
    assert.equal(sent.length, 0);
    const seen = await text();
    assert.equal((await send(seen, f.session(f.a.childId))).statusCode, 403);
    assert.deepEqual([(await send(seen + SECRET)).statusCode, (await send(seen.replace('x1', 'x2'))).statusCode], [409, 409]);
    assert.equal(sent.length, 0);
    status = 0; assert.equal((await send(seen)).statusCode, 502); assert.equal(await text(), seen, 'a failed report is kept');
    status = 204; assert.equal((await send(seen)).statusCode, 200);
    const [to, init] = sent[1];
    assert.equal(to, REPORT_URL); assert.equal(init.body, seen); assert.deepEqual(init.headers, { 'Content-Type': 'text/plain' });
    assert.doesNotMatch(await text(), /told=/); assert.match(await text(), /days 1\nmessages checked 0$/);
  } finally { await f.close(); }
});

test('after a fault it is tried again by itself, but not in a tight loop', async () => {
  const f = await checked();
  try {
    let now = Date.now(), tries = 0;
    const model = new FakeModel(); model.state = { state: 'failed', fault: 'download' }; model.prepare = async () => { tries++; };
    const worker = new ModelWorker(f.store, f.store.safety, f.store.safetyModelQueue, model, () => {}, () => now);
    await worker.drain(); await worker.drain(); assert.equal(tries, 0);
    now += 3600_000; await worker.drain(); await worker.drain(); assert.equal(tries, 1);
  } finally { await f.close(); }
});

test('the model is given letters and roles, never names or ids, and nothing readable reaches the disk', async () => {
  const f = await checked();
  try {
    await f.incoming(granted, `${SECRET} first`, { id: 'N1', sender: 'Person Name' });
    await f.incoming(granted, `STRONG ${SECRET}`, { id: 'N2', sender: 'Other Name' }); await f.settle();
    const last = f.model.seen.at(-1)!;
    assert.deepEqual(last, { past: [{ who: 'A', role: 'child', text: `${SECRET} first` }], line: { who: 'B', role: 'child', text: `STRONG ${SECRET}` } });
    assert.equal((await f.alerts()).length, 1);
    f.store.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    for (const name of readdirSync(f.dir).filter(name => /\.(db|sqlite)/.test(name)))
      for (const word of [SECRET, 'exclusion']) assert.ok(!readFileSync(join(f.dir, name)).includes(word), `${word} in ${name}`);
  } finally { await f.close(); }
  const m = (extra: object) => ({ id: 'x', groupId: '972500000000@s.whatsapp.net', sender: 'p', fromMe: false, time: 1, kind: 'text', text: 't', status: 'sent', reactions: {}, ...extra }) as any;
  const roles = (title: string) => modelInput([m({}), m({ fromMe: true, authorUserId: 'kid' }), m({ fromMe: true })], id => id === 'kid', title);
  assert.deepEqual([...roles('+972 50-000-0000').past, roles('x').line].map(l => l.role), ['unknown', 'child', 'adult']);
  assert.equal(roles('Dana').past[0].role, 'child');
});

test('the download is checked by size and hash, space and memory are respected, and a fault is named', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'yahad-model-'));
  try {
    const bytes = Buffer.from('synthetic file'), file = (name: string) => ({ name, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
    const pack = (memory: number): Pack => ({ limits: { one: 1, few: 1 }, memory, files: ['graph.onnx', 'weights.bin', 'tokenizer.json'].map(file) });
    const asked: string[] = [];
    const run = async (body: Buffer | null, memory = 1000, over: object = {}) => {
      const model = new ModelManager(dir, { packs: { large: pack(2000), small: pack(400) }, runtime: file('runtime.wasm'), source: 'https://example.invalid/', memory: () => memory,
        fetch: (async (url: string) => { asked.push(url); return new Response(body && new Uint8Array(body), { status: body ? 200 : 404 }); }) as typeof fetch, ...over });
      const states: string[] = []; model.onChange = () => states.push(model.status.state);
      await model.prepare(); const status = model.status; await assert.rejects(model.read({ past: [], line: { who: 'A', role: 'child', text: 'x' } }), ModelUnavailable);
      await model.close(); return { status, states };
    };
    assert.deepEqual((await run(null)).status, { state: 'failed', fault: 'download' });
    assert.equal((await run(Buffer.from('synthetic fake'))).status.fault, 'download', 'same size, other content');
    assert.equal((await run(Buffer.concat([bytes, bytes]))).status.fault, 'download');
    assert.ok(!readdirSync(dir).some(name => name.endsWith('.part')) && !existsSync(join(dir, 'runtime.wasm')));
    // Home filtering must not look like a site that is down: the parent can only fix the first.
    const page = (status: number) => ({ fetch: (async () => new Response('<html>', { status, headers: { 'content-type': 'text/html; charset=utf-8' } })) as typeof fetch });
    for (const [over, fault] of [[page(200), 'blocked'], [page(403), 'blocked'], [page(503), 'download'],
      [{ fetch, source: 'http://127.0.0.1:1/', online: async () => true }, 'blocked'], [{ fetch, source: 'http://127.0.0.1:1/', online: async () => false }, 'offline']] as const)
      assert.deepEqual((await run(bytes, 1000, over)).status, { state: 'failed', fault });
    assert.equal((await run(bytes, 100)).status.fault, 'memory');
    asked.length = 0;
    const small = await run(bytes, 500);
    assert.deepEqual(asked.map(url => url.split('/').at(-1)), ['runtime.wasm', 'small-graph.onnx', 'small-weights.bin', 'small-tokenizer.json']);
    assert.deepEqual(small, { status: { state: 'failed', fault: 'check' }, states: ['downloading', 'checking', 'failed'] }, 'files that are no model never become ready');
    // Too heavy once is too heavy again, but only for the same published models.
    for (const [chosen, first] of [[`${MODELS} small`, 'small'], ['small', 'large'], ['medium', 'large']]) {
      for (const size of ['large', 'small']) rmSync(join(dir, size), { recursive: true, force: true });
      writeFileSync(join(dir, 'chosen'), chosen); asked.length = 0;
      await run(bytes, 3000);
      assert.equal(asked.find(url => url.includes('-graph'))!.split('/').at(-1), `${first}-graph.onnx`, chosen);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('words are split and laid out as in training', () => {
  const words = ['[UNK]', '[CLS]', '[SEP]', 'שלום', 'ילד', 'a', ':', 'של', '##ומות', '!'];
  const regex = (source: string) => ({ Regex: source });
  const t = new Tokenizer({ normalizer: { type: 'Sequence', normalizers: [{ type: 'NFD' }, { type: 'Lowercase' }, { type: 'StripAccents' }] },
    pre_tokenizer: { type: 'Split', pattern: regex("\\w*[א-ת]\\\"[א-ת]\\w*|\\w+|\\p{P}|[^\\w\\s]+"), behavior: 'Removed', invert: true },
    model: { type: 'WordPiece', unk_token: '[UNK]', continuing_subword_prefix: '##', max_input_chars_per_word: 10, vocab: Object.fromEntries(words.map((w, i) => [w, i])) } });
  assert.deepEqual(t.encode('שָׁלוֹם שלומות! ' + 'א'.repeat(11)), [3, 7, 8, 9, 0]);
  assert.ok(!t.encode('[SEP]').includes(t.sep));
  const line = { who: 'A', role: 'child' as const, text: 'שלום' };
  assert.deepEqual(encodeInput(t, { past: [], line }), { ids: [1, 5, 4, 6, 3, 2], target: [1, 1, 1, 1, 1, 1] });
  assert.deepEqual(encodeInput(t, { past: [line], line }), { ids: [1, 5, 4, 6, 3, 2, 5, 4, 6, 3, 2], target: [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 0] });
  const long = encodeInput(t, { past: Array(40).fill({ ...line, text: 'שלום '.repeat(300) }), line: { ...line, text: 'שלום '.repeat(5000) } });
  assert.ok(long.ids.length <= 512 && long.target.reduce((a, b) => a + b) === 128);
  const limits = { one: 6, few: 2 };
  assert.deepEqual([[-9, 7], [-9, 5], [3, 3, 3], [3, 1, 3, -9, 3]].map(scores => worrying(scores, limits)), [true, false, false, true]);
  assert.equal(reading([0.1, 0, 0, 0.6, 0.3, 0]).label, 'threat');
});

test('the vendored runtime is the published file, and the pinned list is complete', () => {
  const bytes = readFileSync(new URL('../src/safety/model/vendor/onnxruntime-web.mjs', import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), '51bd7168175767324ab0acfcfc4ca94a096a3826e3ebac9ccc4f195eb865f8dd');
  for (const { sha256, size } of [RUNTIME, ...Object.values(PACKS).flatMap(pack => pack.files)]) { assert.match(sha256, /^[a-f0-9]{64}$/); assert.ok(size > 0); }
});

// The real models are 45 to 365 MB and not in the repository: point this at a folder with the released files.
const real = process.env.YAHAD_MODEL_FILES;
test('the real models load here and read known sentences', { skip: real ? false : 'set YAHAD_MODEL_FILES' }, async () => {
  for (const memory of [8 * 1024 ** 3, 600 * 1024 ** 2]) {
    const dir = mkdtempSync(join(tmpdir(), 'yahad-model-'));
    mkdirSync(join(dir, 'medium')); writeFileSync(join(dir, 'chosen'), 'medium'); // As left by an earlier version.
    const model = new ModelManager(dir, { memory: () => memory, fetch: (async (url: string) => new Response(new Uint8Array(readFileSync(join(real!, url.split('/').at(-1)!))))) as typeof fetch });
    try { await model.prepare(); assert.deepEqual(model.status, { state: 'ready', pack: memory > 1024 ** 3 ? 'large' : 'small' });
      assert.ok(!existsSync(join(dir, 'medium')));
      // A plain insult inside an ordinary chat: the first models read this as harmless.
      const p = await model.read({ past: CHECKS[0].input.past, line: { who: 'B', role: 'child', text: 'את מכוערת ושמנה' } });
      if (process.env.YAHAD_MODEL_SCORES) console.log(model.status.pack, reading(p), model.pack!.limits);
      assert.ok(reading(p).score > 0); }
    finally { await model.close(); rmSync(dir, { recursive: true, force: true }); }
  }
});

test('the demonstration shows what the published models really do', { skip: real ? false : 'set YAHAD_MODEL_FILES', timeout: 170_000 }, async () => {
  const answer = async (url: string) => new Response(new Uint8Array(readFileSync(join(real!, url.split('/').at(-1)!))));
  await Promise.all((['large', 'small'] as const).map(async size => {
    const dir = mkdtempSync(join(tmpdir(), 'yahad-demo-')), model = new ModelManager(dir, { packs: { [size]: PACKS[size] } as typeof PACKS, memory: () => 8 * 1024 ** 3, slowMs: 60_000, fetch: answer as typeof fetch });
    try {
      await model.prepare(); assert.equal(model.status.state, 'ready', size);
      for (const scene of demoScenes) {
        const lines = scene.lines.map(({ who, text, own }) => ({ who: who === scene.lines[0].who ? 'A' : own ? 'B' : 'C', text, role: scene.id === 'stranger' && !own ? 'unknown' as const : 'child' as const }));
        const scores: number[] = []; let told: string | null = null;
        for (let i = 0; i < lines.length; i++) {
          const { score, label } = reading(await model.read({ past: lines.slice(0, i), line: lines[i] })); scores.push(score);
          if (!told && worrying(scores, PACKS[size].limits)) told = label;
        }
        assert.equal(told, scene.alert, `${size}: ${scene.id}`);
      }
    } finally { await model.close(); rmSync(dir, { recursive: true, force: true }); }
  }));
});
