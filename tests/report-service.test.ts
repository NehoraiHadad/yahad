/** The Worker that receives a parent's report, with D1 stood in for by node:sqlite. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker, { type Env } from '../report-service/src/index.ts';
import { about, readReport, REPORT_LINES, writeReport, type Report } from '../src/safety/report-format.ts';
import { REPORT_URL } from '../src/safety/report.ts';

const good: Report = { app: '0.9.0', models: 'message-check-1', pack: 'large', days: 30, checked: about(1200), more: 0, lines: [
  { told: 'insult', parent: 'none', score: 5, also: false, count: 3 }, { told: 'none', parent: 'threat', score: null, also: true, count: 1 }] };
function service(cap = '500') {
  const db = new DatabaseSync(':memory:'); db.exec(readFileSync(new URL('../report-service/schema.sql', import.meta.url), 'utf8'));
  const keys: string[] = []; let allowed = true;
  const statement = (sql: string, values: any[] = []): any => ({ bind: (...v: any[]) => statement(sql, v), first: async (c: string) => (db.prepare(sql).get(...values) as any)?.[c], run: () => db.prepare(sql).run(...values) });
  const env: Env = { DB: { prepare: statement, batch: async s => { for (const one of s as any[]) one.run(); } }, REPORTS_PER_DAY: cap,
    LIMITER: { limit: async ({ key }) => { keys.push(key); return { success: allowed }; } } };
  const post = (body: BodyInit, path = REPORT_URL, method = 'POST') => worker.fetch(new Request(path, { method, body, headers: { 'CF-Connecting-IP': '192.0.2.7', 'User-Agent': 'synthetic' } }), env);
  return { db, env, post, keys, block: () => { allowed = false; } };
}

test('a report is stored as kinds and numbers, without the sender', async () => {
  const s = service();
  assert.equal((await s.post(writeReport(good))).status, 204);
  const { id, ...row } = s.db.prepare('SELECT * FROM reports').get() as any;
  assert.deepEqual({ ...row }, { day: new Date().toISOString().slice(0, 10), app: '0.9.0', models: 'message-check-1', pack: 'large', days: 30, checked: 'up to 2000', more: 0 });
  assert.deepEqual(s.db.prepare('SELECT told,parent,score,also,count FROM lines WHERE report=?').all(id).map(r => Object.values(r as object)), [['insult', 'none', 5, 0, 3], ['none', 'threat', null, 1, 1]]);
  assert.doesNotMatch(JSON.stringify([s.db.prepare('SELECT * FROM reports').all(), s.db.prepare('SELECT * FROM lines').all()]), /192\.0\.2|synthetic/);
});

test('anything that is not exactly a report is refused and stored nowhere', async () => {
  const s = service(), text = writeReport(good);
  assert.deepEqual(readReport(text), good);
  const line = text.split('\n')[5];
  for (const bad of ['', 'שלום', text + '\n', text + '\nשם של ילד', text + ' ', ' ' + text, text.replace('insult', 'dana'), text.replace('0.9.0', '0.9.0-dana'), text.replace('up to 2000', '1234'), text.replace('days 30', 'days 31'),
    text.replace('days 30', 'days 03'), text.replace('x3', 'x03'), text.replace('score=5', 'score=5.123'), text.replaceAll('\n', '\r\n'), [...text.split('\n').slice(0, 5), ...Array(REPORT_LINES + 1).fill(line)].join('\n'), 'x'.repeat(100_000)])
    assert.equal((await s.post(bad)).status, 400, JSON.stringify(bad.slice(0, 60)));
  assert.equal((s.db.prepare('SELECT count(*) AS n FROM reports').get() as any).n, 0);
  assert.equal((await s.post(text, 'https://yahad-reports.nehoraihadad.com/other')).status, 404);
  assert.equal((await s.post(text, REPORT_URL, 'PUT')).status, 405);
});

test('a daily cap, a limit per address, and storage that fails', async () => {
  const s = service('1'), text = writeReport(good);
  assert.deepEqual([(await s.post(text)).status, (await s.post(text)).status], [204, 503]);
  s.block(); assert.equal((await s.post(text)).status, 429); assert.deepEqual([...new Set(s.keys)], ['192.0.2.7']);
  const broken = service(); broken.db.close(); assert.equal((await broken.post(text)).status, 503);
});
