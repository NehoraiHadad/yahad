import { promises as fs } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { gunzipSync, zstdDecompressSync } from 'node:zlib';
import { ANSWER_SCHEMA } from './prompt.js';
import { findProgram, programStamp, run, searchPath, type RunResult } from './run.js';
import { AI_LIMITS, AiFailure, type AiPrompt, type AiReason, type CliId } from './types.js';

/** The oldest version each lock-down below was checked with (docs/AI-PROVIDERS.md). */
export const MIN_VERSION: Record<CliId, string> = { claude: '2.1.356', codex: '0.179.0', opencode: '1.19.6' };

export interface CliOptions {
  /** This family's own folder for the program's sign-in and settings. Never another account's. */
  dir: string;
  /** The service's own account may already be signed in (it runs as the family's only user). */
  ownHome?: boolean;
  folders?: string[];
  timeoutMs?: number;
  /** Yahad is stopping. */
  signal?: AbortSignal;
}
/** What the lock-down check learned about the installed program. */
interface Prepared { stamp: string; args: string[] }
/** Points a run at a local address instead of the company, with a made-up key. */
interface Fake { url: string }

const fold = (text: string) => text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, '');
const older = (a: string, b: string) => {
  const [x, y] = [a, b].map(v => v.split('.').map(Number));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i];
  return false;
};
/** Only ever looked at to choose a reason; never kept or shown. */
function reasonIn(text: string): AiReason {
  if (/usage limit|rate.?limit|quota|insufficient|credit balance|\b429\b|\b402\b/i.test(text)) return 'quota';
  if (/not logged in|log ?in|sign ?in|unauthori[sz]ed|authentication|\b401\b|\b403\b|expired/i.test(text)) return 'signed_out';
  if (/ENOTFOUND|ECONN|EAI_AGAIN|network|could not resolve|dns|fetch failed|error sending request|connection/i.test(text)) return 'offline';
  return 'failed';
}
const lines = (text: string) => text.split('\n').flatMap(line => {
  try { const value = JSON.parse(line); return value && typeof value === 'object' ? [value] : []; } catch { return []; }
});

export abstract class CliEngine {
  protected constructor(readonly id: CliId, protected options: CliOptions) {}
  private static checked = new Map<string, Prepared>();

  /** The program's environment: a path, a home, a language and the network's own settings. */
  protected env(extra: Record<string, string> = {}): Record<string, string> {
    const env: Record<string, string> = { PATH: (this.options.folders ?? searchPath()).join(delimiter), LANG: 'C.UTF-8', NO_COLOR: '1',
      HOME: join(this.options.dir, 'home') };
    for (const name of ['HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SystemRoot'])
      if (process.env[name]) env[name] = process.env[name]!;
    return { ...env, ...extra };
  }
  protected async program() {
    const path = await findProgram(this.id, this.options.folders);
    if (!path) throw new AiFailure('not_installed');
    for (const dir of [this.options.dir, join(this.options.dir, 'home')]) await fs.mkdir(dir, { recursive: true, mode: 0o700 });
    return path;
  }
  protected info(path: string, args: string[], env = this.env()) { return run(path, args, { env, timeoutMs: AI_LIMITS.cliInfoMs, signal: this.options.signal }); }

  /** Installed, recent enough and signed in. Sends nothing to the company's models. */
  async ready() {
    const path = await this.program();
    const version = /(\d+\.\d+\.\d+)/.exec((await this.info(path, ['--version'])).stdout)?.[1];
    if (!version || older(version, MIN_VERSION[this.id])) throw new AiFailure('outdated');
    if (!await this.signedIn(path)) throw new AiFailure('signed_out');
    return path;
  }
  abstract signedIn(path: string): Promise<boolean>;
  /** Everything that must be learned from the installed version before a run. */
  protected prepare(_path: string): Promise<string[]> { return Promise.resolve([]); }
  protected abstract command(prepared: string[], prompt: AiPrompt, fake?: Fake): Promise<{ args: string[]; env: Record<string, string>; stdin: string }>;
  protected abstract answer(result: RunResult): string;
  /** Tools that may still be described to the model because they can do nothing here. */
  protected harmless: readonly string[] = [];

  async ask(prompt: AiPrompt): Promise<string> {
    const path = await this.program();
    const { args } = await this.locked(path);
    const command = await this.command(args, prompt);
    const result = await run(path, command.args, { env: command.env, stdin: command.stdin, timeoutMs: this.options.timeoutMs ?? AI_LIMITS.cliMs, signal: this.options.signal });
    if (result.timedOut) throw new AiFailure('timeout');
    if (result.tooLong) throw new AiFailure('bad_answer');
    return this.answer(result);
  }

  /** Proves the lock-down on the program that is really installed: runs it exactly as for a
   * question, but against a listener on this computer, and looks at which tools it offers
   * the model. Anything unexpected, and this program is not used. Once per installed version. */
  async locked(path?: string): Promise<Prepared> {
    path ??= await this.program();
    const stamp = await programStamp(path), key = this.options.dir + ':' + this.id;
    const known = CliEngine.checked.get(key);
    if (known?.stamp === stamp) return known;
    const args = await this.prepare(path);
    const canary = 'lock-down check', stop = new AbortController();
    let tools: string[] | undefined;
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      let size = 0;
      req.on('data', (chunk: Buffer) => { if ((size += chunk.length) <= 8 * 1024 ** 2) chunks.push(chunk); });
      req.on('end', () => {
        try {
          let body = Buffer.concat(chunks);
          if (req.headers['content-encoding'] === 'zstd') body = Buffer.from(zstdDecompressSync(body));
          if (req.headers['content-encoding'] === 'gzip') body = Buffer.from(gunzipSync(body));
          const text = body.toString('utf8');
          if (req.method === 'POST' && text.includes(canary)) { tools = offeredTools(JSON.parse(text)); stop.abort(); }
        } catch { /* Not the request looked for. */ }
        res.writeHead(404, { 'content-type': 'application/json' }).end('{}');
      });
    });
    await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const command = await this.command(args, { system: canary, user: canary }, { url });
      // The company's address is never reached: the listener is on this computer.
      const env = { ...command.env, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' };
      await run(path, command.args, { env, stdin: command.stdin, timeoutMs: this.options.timeoutMs ?? AI_LIMITS.cliMs, signal: this.options.signal ? AbortSignal.any([stop.signal, this.options.signal]) : stop.signal });
    } finally { server.closeAllConnections(); server.close(); }
    if (!tools || tools.some(tool => !this.harmless.includes(tool))) throw new AiFailure('unsafe');
    const prepared = { stamp, args };
    if (CliEngine.checked.size >= 64) CliEngine.checked.clear();
    CliEngine.checked.set(key, prepared);
    return prepared;
  }
}

/** Every tool named anywhere in a model request, whatever the company's format. */
export function offeredTools(body: any): string[] {
  const names: string[] = [];
  const walk = (list: unknown) => {
    if (!Array.isArray(list)) return;
    for (const tool of list) {
      if (Array.isArray(tool?.tools)) walk(tool.tools);
      else names.push(String(tool?.name ?? tool?.function?.name ?? tool?.type ?? 'unknown'));
    }
  };
  walk(body?.tools);
  walk(body?.mcp_servers);
  for (const item of Array.isArray(body?.input) ? body.input : []) walk(item?.tools);
  return names;
}

class ClaudeCli extends CliEngine {
  constructor(options: CliOptions) { super('claude', options); }
  private home?: Record<string, string>;
  private own() { return { CLAUDE_CONFIG_DIR: join(this.options.dir, 'claude') }; }
  private base(extra: Record<string, string>) {
    return this.env({ DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_SKIP_PROMPT_HISTORY: '1', ...extra });
  }
  /** Yahad's own sign-in first; then, where the family's user runs Yahad themselves, theirs.
   * User settings, hooks, memory and MCP servers there are switched off by the arguments. */
  private async signIn(path: string) {
    if (this.home) return this.home;
    const places = [this.own(), ...(this.options.ownHome ? [{ HOME: homedir(),
      ...(process.env.CLAUDE_CONFIG_DIR ? { CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR } : {}) }] : [])];
    for (const place of places) {
      const result = await this.info(path, ['auth', 'status'], this.base(place as Record<string, string>));
      try { if (result.code === 0 && JSON.parse(result.stdout).loggedIn === true) return this.home = place as Record<string, string>; } catch { /* Not signed in. */ }
    }
  }
  async signedIn(path: string) { this.home = undefined; return !!await this.signIn(path); }
  protected async command(_: string[], prompt: AiPrompt, fake?: Fake) {
    const place = fake ? this.own() : await this.signIn(await this.program());
    if (!place) throw new AiFailure('signed_out');
    return { stdin: prompt.user, env: this.base({ ...place, ...(fake ? { ANTHROPIC_BASE_URL: fake.url, ANTHROPIC_API_KEY: 'sk-ant-none' } : {}) }), args: ['-p', '--model', 'haiku', '--output-format', 'json', '--system-prompt', prompt.system,
      '--restricted', '--safe-mode', '--tools', '', '--disallowedTools', '*', '--strict-mcp-config', '--setting-sources', '',
      '--disable-slash-commands', '--no-session-persistence', '--max-turns', '1'] };
  }
  protected answer(result: RunResult) {
    let reply: any;
    try { reply = JSON.parse(result.stdout); } catch { throw new AiFailure(reasonIn(result.stderr + result.stdout)); }
    if (reply?.is_error || reply?.subtype !== 'success' || typeof reply.result !== 'string') {
      const status = Number(reply?.api_error_status);
      throw new AiFailure(status === 429 ? 'quota' : status === 401 || status === 403 ? 'signed_out' : reasonIn(String(reply?.result ?? '')));
    }
    return reply.result as string;
  }
}

/** Codex features that reach a shell, files, the network, other programs or a memory. Only
 * those the installed version lists are named: it refuses an unknown one. */
const CODEX_OFF = ['shell_tool', 'unified_exec', 'view_image', 'apps', 'plugins', 'remote_plugin', 'hooks', 'multi_agent', 'multi_agent_v2',
  'image_generation', 'tool_suggest', 'goals', 'sleep_tool', 'browser_use', 'browser_use_external', 'browser_use_full_cdp_access', 'computer_use',
  'in_app_browser', 'code_mode', 'code_mode_host', 'skill_mcp_dependency_install', 'model_catalog_lookup', 'shell_snapshot',
  'workspace_dependencies', 'daemon_auto_start', 'daemon_updates', 'memories'];
class CodexCli extends CliEngine {
  constructor(options: CliOptions) { super('codex', options); }
  /** Asks the person at the keyboard a question; there is none, so it is refused. */
  protected override harmless = ['request_user_input'];
  private base(extra: Record<string, string> = {}) { return this.env({ CODEX_HOME: join(this.options.dir, 'codex'), ...extra }); }
  protected override async program() {
    const path = await super.program();
    await fs.mkdir(join(this.options.dir, 'codex'), { recursive: true, mode: 0o700 });
    return path;
  }
  async signedIn(path: string) {
    return (await this.info(path, ['login', 'status', '-c', 'cli_auth_credentials_store="file"'], this.base())).code === 0;
  }
  protected override async prepare(path: string) {
    // Code mode and file editing come with the model's own description, not a feature
    // switch. Codex's supported way to change that is a catalogue file of our own.
    const [models, features] = await Promise.all([
      run(path, ['debug', 'models'], { env: this.base(), timeoutMs: AI_LIMITS.cliInfoMs, wide: true, signal: this.options.signal }),
      this.info(path, ['features', 'list'], this.base())]);
    let catalog: any;
    try { catalog = JSON.parse(models.stdout); } catch { throw new AiFailure('unsafe'); }
    if (!Array.isArray(catalog?.models) || !catalog.models.length) throw new AiFailure('unsafe');
    for (const model of catalog.models) Object.assign(model, { tool_mode: null, apply_patch_tool_type: null,
      experimental_supported_tools: [], multi_agent_version: null, supports_search_tool: false });
    await this.write('models.json', JSON.stringify(catalog));
    await this.write('answer.json', JSON.stringify(ANSWER_SCHEMA));
    const listed = new Set(features.stdout.split('\n').filter(line => !/\bremoved\b/.test(line)).map(line => line.trim().split(/\s+/)[0]));
    return CODEX_OFF.filter(name => listed.has(name)).flatMap(name => ['--disable', name]);
  }
  private file(name: string) { return join(this.options.dir, 'codex', 'yahad-' + name); }
  private write(name: string, text: string) { return fs.writeFile(this.file(name), text, { mode: 0o600 }); }
  protected async command(prepared: string[], prompt: AiPrompt, fake?: Fake) {
    await this.write('instructions.md', prompt.system);
    const set = (name: string, value: unknown) => ['-c', `${name}=${JSON.stringify(value)}`];
    return { stdin: prompt.user, env: this.base(fake ? { CODEX_API_KEY: 'sk-none' } : {}), args: ['exec', '--json', '--ephemeral', '--ignore-user-config',
      '--ignore-rules', '--skip-git-repo-check', '--sandbox', 'read-only', '--no-subagents', ...prepared,
      ...set('cli_auth_credentials_store', 'file'), ...set('approval_policy', 'never'), ...set('web_search', 'disabled'), ...set('project_doc_max_bytes', 0),
      ...set('model_catalog_json', this.file('models.json')), ...set('model_instructions_file', this.file('instructions.md')),
      ...set('skills.bundled.enabled', false), ...set('skills.include_instructions', false),
      ...(fake ? set('openai_base_url', fake.url + '/v1') : []), '--output-schema', this.file('answer.json'), '-'] };
  }
  protected answer(result: RunResult) {
    let text: string | undefined, trouble = '';
    for (const event of lines(result.stdout)) {
      if (event.type === 'error' || event.type === 'turn.failed') trouble += JSON.stringify(event);
      if (!String(event.type).startsWith('item.')) continue;
      const kind = event.item?.type;
      if (kind === 'agent_message') text = event.item.text;
      // It tried to do something other than answer.
      else if (kind !== 'reasoning' && kind !== 'error') throw new AiFailure('bad_answer');
    }
    if (result.code !== 0 || typeof text !== 'string') throw new AiFailure(reasonIn(trouble + result.stderr));
    return text;
  }
  /** OpenAI's own sign-in for a computer without a screen: the parent opens OpenAI's page
   * and types the code there. Yahad sees neither a password nor a token. */
  async signIn(signal: AbortSignal, onCode: (value: { url: string; code: string }) => void) {
    const path = await this.program();
    let seen = '', sent = false;
    const result = await run(path, ['login', '--device-auth', '-c', 'cli_auth_credentials_store="file"'], { env: this.base(), signal, timeoutMs: 15 * 60_000,
      onOutput: chunk => {
        if (sent) return;
        seen = fold(seen + chunk).slice(-8000);
        const url = /https:\/\/auth\.openai\.com\/[\w/-]+/.exec(seen)?.[0], code = /^\s*([A-Z0-9]{4}-[A-Z0-9]{4,6})\s*$/m.exec(seen)?.[1];
        if (url && code) { sent = true; onCode({ url, code }); }
      } });
    if (result.code !== 0) throw new AiFailure(result.timedOut ? 'timeout' : sent ? 'signed_out' : 'offline');
  }
}

class OpenCodeCli extends CliEngine {
  constructor(options: CliOptions) { super('opencode', options); }
  private base(extra: Record<string, string> = {}) {
    const dir = join(this.options.dir, 'opencode');
    return this.env({ XDG_CONFIG_HOME: join(dir, 'config'), XDG_DATA_HOME: join(dir, 'data'), XDG_STATE_HOME: join(dir, 'state'), XDG_CACHE_HOME: join(dir, 'cache'),
      // Conversations live in its database; keep that in memory only.
      OPENCODE_DB: ':memory:', OPENCODE_DISABLE_PROJECT_CONFIG: '1', OPENCODE_DISABLE_CLAUDE_CODE: '1', OPENCODE_DISABLE_AUTOUPDATE: '1', ...extra });
  }
  async signedIn(path: string) {
    const count = /(\d+) credentials?/.exec(fold((await this.info(path, ['auth', 'list'], this.base())).stdout))?.[1];
    return Number(count) > 0;
  }
  protected async command(_: string[], prompt: AiPrompt, fake?: Fake) {
    const config = { share: 'disabled', autoupdate: false, snapshot: false, plugin: [], mcp: {}, permission: { '*': 'deny' },
      // Its free models may learn from what they are sent. Only a company the parent signed in to.
      disabled_providers: ['opencode'],
      agent: { yahad: { mode: 'primary', prompt: prompt.system, permission: { '*': 'deny' }, tools: { '*': false } } },
      ...(fake ? { provider: { check: { npm: '@ai-sdk/openai-compatible', options: { baseURL: fake.url + '/v1', apiKey: 'none' }, models: { check: {} } } } } : {}) };
    return { stdin: prompt.user, env: this.base({ OPENCODE_CONFIG_CONTENT: JSON.stringify(config) }),
      args: ['run', '--pure', '--format', 'json', '--title', 'check', '--agent', 'yahad', ...(fake ? ['--model', 'check/check'] : [])] };
  }
  protected answer(result: RunResult) {
    let text = '', trouble = '';
    for (const event of lines(result.stdout)) {
      if (event.type === 'text') text += event.part?.text ?? '';
      else if (event.type === 'error') trouble += JSON.stringify(event);
      else if (event.type === 'tool_use') throw new AiFailure('bad_answer');
    }
    if (trouble || result.code !== 0 || !text) throw new AiFailure(reasonIn(trouble + result.stderr));
    return text;
  }
}

export const cliEngine = (id: CliId, options: CliOptions): CliEngine =>
  id === 'claude' ? new ClaudeCli(options) : id === 'codex' ? new CodexCli(options) : new OpenCodeCli(options);
export const codexSignIn = (options: CliOptions, signal: AbortSignal, onCode: (value: { url: string; code: string }) => void) =>
  new CodexCli(options).signIn(signal, onCode);
