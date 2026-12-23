import { fork, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reading, type ModelInput } from './input.js';
import { CHECKS, MODELS, PACKS, RUNTIME, SOURCE, type Pack, type PackFile, type PackName } from './packs.js';

export type ModelState = 'off' | 'downloading' | 'checking' | 'ready' | 'failed';
/** `offline`: no internet at all. `blocked`: the internet works, but something (usually home
 * filtering) stands between this server and the download site. `download`: the site failed. */
export type ModelFault = 'offline' | 'blocked' | 'download' | 'space' | 'memory' | 'check' | 'unsupported';
export interface ModelStatus { state: ModelState; pack?: PackName; progress?: number; fault?: ModelFault }
export class ModelUnavailable extends Error { constructor(readonly fault: ModelFault) { super('Model unavailable'); this.name = 'ModelUnavailable'; } }

export interface ModelOptions {
  packs: Record<PackName, Pack>;
  runtime: PackFile;
  source: string;
  fetch: typeof fetch;
  /** Whether anything outside is reachable: asks for an address this server uses anyway. */
  online: () => Promise<boolean>;
  /** Free memory in bytes, as the machine (or its service limit) allows. */
  memory: () => number;
  checks: typeof CHECKS;
  /** The slowest acceptable median for one check message, before the small model is used. */
  slowMs: number;
  idleMs: number;
  answerMs: number;
  stallMs: number;
}
const defaults: ModelOptions = {
  packs: PACKS, runtime: RUNTIME, source: SOURCE, fetch: (...args) => fetch(...args),
  online: () => lookup('web.whatsapp.com').then(() => true, () => false), memory: () => process.availableMemory(),
  checks: CHECKS, slowMs: 6_000, idleMs: 10 * 60_000, answerMs: 180_000, stallMs: 60_000,
};

/** The one local model of this server: fetched when a parent first turns the check on,
 * chosen by measuring this computer rather than by its name, proven on known sentences
 * before it is trusted, and kept in memory only while there are messages to read. */
export class ModelManager {
  private current: ModelStatus = { state: 'off' };
  private preparing?: Promise<void>;
  private child?: ChildProcess;
  private starting?: Promise<void>;
  private waiting = new Map<number, { resolve: (p: number[]) => void; reject: (error: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  private serial = 0;
  private idle?: ReturnType<typeof setTimeout>;
  private closed = false;
  private crashes = 0;
  private abort = new AbortController();
  private options: ModelOptions;
  /** Called when the state (not merely the download's progress) changes. */
  onChange?: () => void;
  constructor(private dir: string, options: Partial<ModelOptions> = {}) { this.options = { ...defaults, ...options }; }

  get status(): ModelStatus { return { ...this.current }; }
  get pack(): Pack | undefined { return this.current.state === 'ready' ? this.options.packs[this.current.pack!] : undefined; }
  private set(status: ModelStatus) {
    const changed = status.state !== this.current.state;
    this.current = status;
    if (changed && !this.closed) this.onChange?.();
  }
  /** Gets a model ready in the background. Safe to call again; also retries after a fault. */
  prepare(): Promise<void> {
    if (this.closed || this.current.state === 'ready') return Promise.resolve();
    return this.preparing ??= this.choose().catch(error => {
      this.stop();
      this.set({ state: 'failed', fault: error instanceof ModelUnavailable ? error.fault : 'check' });
    }).finally(() => { this.preparing = undefined; });
  }
  private async choose() {
    if (!program) throw new ModelUnavailable('unsupported');
    // Best first, and never again one that was already too heavy for this computer.
    const names = Object.keys(this.options.packs) as PackName[], order = names.slice(Math.max(0, names.indexOf(this.remembered() as PackName)));
    let fault: ModelFault = 'memory';
    for (const name of order) {
      const pack = this.options.packs[name];
      if (this.options.memory() < pack.memory) continue;
      await this.download(name, pack);
      this.set({ state: 'checking', pack: name });
      const median = await this.check(name).catch(() => undefined);
      if (this.closed) return;
      if (median !== undefined && (median <= this.options.slowMs || name === 'small')) {
        writeFileSync(join(this.dir, 'chosen'), `${MODELS} ${name}`, { mode: 0o600 });
        this.tidy(name);
        this.set({ state: 'ready', pack: name });
        this.rest();
        return;
      }
      this.stop();
      fault = 'check';
    }
    throw new ModelUnavailable(fault);
  }
  private remembered() {
    // A choice made for older models says nothing about these.
    try { const [models, name] = readFileSync(join(this.dir, 'chosen'), 'utf8').trim().split(' '); return models === MODELS ? name : undefined; } catch { return; }
  }
  /** The other models' files are not kept: they are large and can be fetched again.
   * `medium` was a size until message-check-2. */
  private tidy(keep: PackName) {
    for (const entry of readdirSync(this.dir)) {
      if (entry.endsWith('.part') || ((entry in this.options.packs || entry === 'medium') && entry !== keep)) rmSync(join(this.dir, entry), { recursive: true, force: true });
    }
  }
  private files(name: PackName) {
    const at = (file: string) => join(this.dir, name, file);
    return [at('graph.onnx'), at('weights.bin'), at('tokenizer.json'), join(this.dir, this.options.runtime.name)];
  }
  private async download(name: PackName, pack: Pack) {
    mkdirSync(join(this.dir, name), { recursive: true, mode: 0o700 });
    const wanted = [{ file: this.options.runtime, path: join(this.dir, this.options.runtime.name), remote: this.options.runtime.name },
      ...pack.files.map(file => ({ file, path: join(this.dir, name, file.name), remote: `${name}-${file.name}` }))];
    const missing: typeof wanted = [];
    for (const item of wanted) if (!await matches(item.path, item.file)) missing.push(item);
    if (!missing.length) return;
    const total = missing.reduce((sum, { file }) => sum + file.size, 0);
    const disk = statfsSync(this.dir);
    if (disk.bavail * disk.bsize < total + 200 * 1024 ** 2) throw new ModelUnavailable('space');
    let done = 0;
    this.set({ state: 'downloading', pack: name, progress: 0 });
    for (const { file, path, remote } of missing)
      await this.fetchFile(this.options.source + remote, path, file, bytes => { done += bytes; this.current.progress = Math.min(99, Math.floor(done / total * 100)); });
  }
  private async fetchFile(url: string, path: string, file: PackFile, received: (bytes: number) => void) {
    const part = join(this.dir, randomUUID() + '.part'), stall = new AbortController();
    let timer = setTimeout(() => stall.abort(), this.options.stallMs), answered = false;
    try {
      const response = await this.options.fetch(url, { signal: AbortSignal.any([this.abort.signal, stall.signal]), redirect: 'follow' });
      answered = true;
      // A filter answers in the site's place, with a refusal or a page of its own.
      if ([403, 407, 451, 511].includes(response.status) || (response.ok && response.headers.get('content-type')?.startsWith('text/html'))) throw new ModelUnavailable('blocked');
      if (!response.ok || !response.body) throw new Error('download');
      const digest = createHash('sha256'), out = await open(part, 'wx', 0o600);
      let size = 0;
      try {
        for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
          clearTimeout(timer); timer = setTimeout(() => stall.abort(), this.options.stallMs);
          size += chunk.length;
          if (size > file.size) throw new Error('download');
          digest.update(chunk); await out.writeFile(chunk); received(chunk.length);
        }
        await out.sync();
      } finally { await out.close(); }
      if (size !== file.size || digest.digest('hex') !== file.sha256) throw new Error('download');
      renameSync(part, path);
    } catch (error) {
      rmSync(part, { force: true });
      if (error instanceof ModelUnavailable) throw error;
      // No answer at all, a refused connection or a certificate that is not the site's.
      if (!answered && !this.closed) throw new ModelUnavailable(await this.options.online() ? 'blocked' : 'offline');
      throw new ModelUnavailable('download');
    }
    finally { clearTimeout(timer); }
  }
  /** Known sentences must get the known answers. Returns the median time for one. */
  private async check(name: PackName) {
    await this.start(name);
    const times: number[] = [];
    for (const { input, harmful } of this.options.checks) {
      const from = performance.now();
      const { score } = reading(await this.ask(input));
      times.push(performance.now() - from);
      if (score > 0 !== harmful) throw new ModelUnavailable('check');
    }
    return times.sort((a, b) => a - b)[times.length >> 1];
  }

  /** The probabilities for one message, in the order of LABELS. */
  async read(input: ModelInput): Promise<number[]> {
    if (this.current.state !== 'ready') throw new ModelUnavailable(this.current.fault ?? 'check');
    if (this.idle) clearTimeout(this.idle);
    try {
      if (!this.child) await this.start(this.current.pack!);
      const p = await this.ask(input);
      this.crashes = 0;
      return p;
    } catch (error) {
      // A model that keeps crashing must not look like protection.
      if (!this.closed && this.current.state === 'ready' && ++this.crashes >= 5) { this.crashes = 0; this.stop(); this.set({ state: 'failed', fault: 'check' }); }
      throw error;
    } finally { this.rest(); }
  }
  private rest() {
    if (this.idle) clearTimeout(this.idle);
    this.idle = undefined;
    if (this.closed || !this.child || this.waiting.size) return;
    this.idle = setTimeout(() => this.stop(), this.options.idleMs);
    this.idle.unref?.();
  }
  private start(name: PackName): Promise<void> {
    return this.starting ??= new Promise<void>((resolve, reject) => {
      if (this.closed) { reject(new ModelUnavailable('check')); return; }
      // Only what a runtime needs: no key path, address or other setting of the server.
      const env = Object.fromEntries(['PATH', 'SystemRoot', 'TEMP', 'TMP', 'TMPDIR'].flatMap(key => process.env[key] ? [[key, process.env[key]]] : []));
      const child = fork(program, this.files(name), { env, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
      this.child = child;
      const timer = setTimeout(() => fail(), this.options.answerMs);
      const fail = () => { clearTimeout(timer); if (this.child === child) this.stop(); reject(new ModelUnavailable('check')); };
      child.on('error', fail);
      child.on('exit', fail);
      child.on('message', (message: { ready?: true; failed?: true; id?: number; p?: number[] }) => {
        if (message.ready) { clearTimeout(timer); resolve(); return; }
        if (message.id === undefined) { fail(); return; }
        const item = this.waiting.get(message.id);
        if (!item) return;
        this.waiting.delete(message.id); clearTimeout(item.timer);
        if (message.p?.length === 6 && message.p.every(Number.isFinite)) item.resolve(message.p); else item.reject(new ModelUnavailable('check'));
      });
    }).finally(() => { this.starting = undefined; });
  }
  private ask(input: ModelInput) {
    return new Promise<number[]>((resolve, reject) => {
      const id = ++this.serial, child = this.child;
      if (!child?.connected) { reject(new ModelUnavailable('check')); return; }
      // A stuck model is ended; the next message starts it again.
      const timer = setTimeout(() => this.stop(), this.options.answerMs);
      this.waiting.set(id, { resolve, reject, timer });
      child.send({ id, input }, error => { if (error) this.stop(); });
    });
  }
  private stop() {
    const { child } = this;
    this.child = undefined;
    if (this.idle) clearTimeout(this.idle);
    this.idle = undefined;
    for (const item of this.waiting.values()) { clearTimeout(item.timer); item.reject(new ModelUnavailable('check')); }
    this.waiting.clear();
    child?.kill('SIGKILL');
    return child;
  }
  /** No child has the check on: free the memory; the files stay for the next time. */
  release() { if (!this.preparing) { this.stop(); this.set({ state: 'off' }); } }
  async close() {
    this.closed = true;
    this.abort.abort();
    const child = this.stop();
    if (child && child.exitCode === null && child.signalCode === null) await new Promise(resolve => child.once('exit', resolve));
    await this.preparing;
  }
}

// From source, or beside the bundled server in the Windows package (scripts/build-server.mjs).
const program = ['./process.ts', './message-check.mjs'].map(name => fileURLToPath(new URL(name, import.meta.url))).find(existsSync) ?? '';
async function matches(path: string, file: PackFile) {
  try { if (statSync(path).size !== file.size) return false; } catch { return false; }
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  return digest.digest('hex') === file.sha256;
}
