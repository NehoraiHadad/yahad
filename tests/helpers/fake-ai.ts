import { chmodSync, mkdtempSync, readFileSync, existsSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const calm = '{"concern":false,"kind":"none","certainty":"high"}';
export const alarm = '{"concern":true,"kind":"threat","certainty":"high"}';

/** Stand-ins for the three programs: no network, no account. They write down how they were
 * started and behave as `control` says. */
const SCRIPT = String.raw`
import fs from 'node:fs'; import { join, dirname, basename } from 'node:path'; import { fileURLToPath } from 'node:url';
const here = dirname(process.argv[1]), id = basename(process.argv[1]), args = process.argv.slice(2);
const control = JSON.parse(fs.readFileSync(join(here, 'control.json'), 'utf8'))[id] ?? {};
const say = value => process.stdout.write(typeof value === 'string' ? value : JSON.stringify(value) + '\n');
const note = extra => fs.appendFileSync(join(here, 'log.jsonl'), JSON.stringify({ id, args, env: process.env, cwd: process.cwd(), files: fs.readdirSync('.'), ...extra }) + '\n');
if (args[0] === '--version') { say((control.version ?? '9.0.0') + ' (fake)\n'); process.exit(0); }
if (args[0] === 'auth' && args[1] === 'status') { say({ loggedIn: !control.signedOut }); process.exit(control.signedOut ? 1 : 0); }
if (args[0] === 'auth') { say(control.signedOut ? '0 credentials\n' : '1 credentials\n'); process.exit(0); }
if (args[0] === 'debug') { say({ models: [{ slug: 'm', tool_mode: 'code_mode_only', apply_patch_tool_type: 'freeform' }] }); process.exit(0); }
if (args[0] === 'features') { say('shell_tool  stable  true\nold_thing  removed  false\n'); process.exit(0); }
if (args[0] === 'login' && args[1] === 'status') process.exit(control.signedOut ? 1 : 0);
if (args[0] === 'login') {
  say('\u001b[94mhttps://auth.openai.com/codex/device\u001b[0m\n\n2. Enter this one-time code\n   \u001b[94mABCD-12345\u001b[0m\n');
  await new Promise(resolve => setTimeout(resolve, control.signInMs ?? 50)); process.exit(0);
}
let text = ''; for await (const chunk of process.stdin) text += chunk;
const config = JSON.parse(process.env.OPENCODE_CONFIG_CONTENT ?? '{}');
const base = process.env.ANTHROPIC_BASE_URL ?? args.find(a => a.startsWith('openai_base_url='))?.slice(17, -1) ?? config.provider?.check.options.baseURL;
if (base) {
  note({ check: true });
  const tools = (control.tools ?? []).map(name => ({ name }));
  await fetch(base + '/v1/messages', { method: 'POST', body: JSON.stringify(control.hidden ? { input: [{ type: 'additional_tools', tools: [{ type: 'namespace', tools }] }], text } : { tools, text }) }).catch(() => {});
  process.exit(0);
}
note({ text });
if (control.hang) { const { spawn } = await import('node:child_process'); const c = spawn('sleep', ['30'], { stdio: 'inherit' }); fs.writeFileSync(join(here, 'pid'), String(c.pid)); await new Promise(resolve => setTimeout(resolve, 30000)); }
if (control.flood) { for (;;) if (!process.stdout.write('x'.repeat(65536))) await new Promise(resolve => process.stdout.once('drain', resolve)); }
if (control.stderr) process.stderr.write(control.stderr);
if (control.raw !== undefined) { say(control.raw); process.exit(control.code ?? 0); }
const reply = control.reply ?? '{"concern":false,"kind":"none","certainty":"high"}';
if (id === 'claude') say({ type: 'result', subtype: 'success', is_error: false, result: reply });
if (id === 'codex') { say({ type: 'turn.started' }); if (control.acts) say({ type: 'item.completed', item: { type: 'command_execution' } }); say({ type: 'item.completed', item: { type: 'agent_message', text: reply } }); }
if (id === 'opencode') { if (control.acts) say({ type: 'tool_use', part: {} }); say({ type: 'text', part: { text: reply } }); }
`;
export type Control = Record<string, { version?: string; signedOut?: boolean; tools?: string[]; hidden?: boolean; hang?: boolean; flood?: boolean;
  acts?: boolean; reply?: string; raw?: string; code?: number; stderr?: string; signInMs?: number }>;
export function fakePrograms(ids: string[] = ['claude', 'codex', 'opencode']) {
  const dir = mkdtempSync(join(tmpdir(), 'yahad-fake-ai-'));
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
  for (const id of ids) { writeFileSync(join(dir, id), `#!${process.execPath}\n${SCRIPT}`); chmodSync(join(dir, id), 0o755); }
  const control = (value: Control) => writeFileSync(join(dir, 'control.json'), JSON.stringify(value));
  control({});
  const log = join(dir, 'log.jsonl');
  return { dir, control, folders: [dir, dirname(process.execPath), '/usr/bin', '/bin'],
    runs: (): any[] => existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').map(line => JSON.parse(line)) : [],
    close: () => rmSync(dir, { recursive: true, force: true }) };
}

export interface Seen { method: string; path: string; headers: IncomingHttpHeaders; body: any }
/** Stands in for a company's API on this computer. */
export async function fakeApi(handle: (seen: Seen) => { status?: number; body?: unknown; wait?: number }) {
  const seen: Seen[] = [];
  const server = createServer(async (req, res) => {
    let text = ''; for await (const chunk of req) text += chunk;
    const entry = { method: req.method!, path: req.url!, headers: req.headers, body: text ? JSON.parse(text) : undefined };
    seen.push(entry);
    const { status = 200, body = {}, wait } = handle(entry);
    if (wait) await new Promise(resolve => setTimeout(resolve, wait));
    res.writeHead(status, { 'content-type': 'application/json' }).end(typeof body === 'string' ? body : JSON.stringify(body));
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  return { seen, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }) };
}
