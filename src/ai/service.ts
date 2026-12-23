import { existsSync, promises as fs } from 'node:fs';
import { join } from 'node:path';
import { open, seal } from '../crypto.js';
import type { Store } from '../store.js';
import { cliEngine, codexSignIn, type CliOptions } from './cli.js';
import { HttpEngine, OLLAMA_URL, findOllama } from './http.js';
import { buildPrompt, parseAnswer, TEST_INPUT } from './prompt.js';
import { AI_LIMITS, AiFailure, CLI_IDS, isCli, type AiInput, type AiProvider, type AiReason, type AiResult, type AiSecret,
  type CliId, type ProviderId } from './types.js';

/** Additive table only (DATABASE_SCHEMA unchanged): an older release opens the database and
 * ignores it. One connection per family; it goes with the family. */
export function initializeAi(store: Store) {
  store.db.exec(`CREATE TABLE IF NOT EXISTS ai_connections (
    family_id TEXT PRIMARY KEY REFERENCES families(id) ON DELETE CASCADE,
    provider TEXT NOT NULL, secret BLOB NOT NULL, since INTEGER NOT NULL,
    trouble TEXT, day TEXT NOT NULL DEFAULT '', used INTEGER NOT NULL DEFAULT 0 CHECK(used>=0)
  );`);
}

interface Engine { ready(): Promise<unknown>; ask(prompt: ReturnType<typeof buildPrompt>): Promise<string> }
const reasonOf = (error: unknown): AiReason => error instanceof AiFailure ? error.reason : 'failed';

function providerOf(engine: Engine): AiProvider {
  const classify = async (input: AiInput): Promise<AiResult> => {
    try { return { ok: true, answer: parseAnswer(await engine.ask(buildPrompt(input))) }; }
    catch (error) { return { ok: false, reason: reasonOf(error) }; }
  };
  return {
    classify, test: () => classify(TEST_INPUT),
    available: async () => { try { await engine.ready(); return { ok: true }; } catch (error) { return { ok: false, reason: reasonOf(error) }; } },
  };
}

export interface AiOptions {
  perMinute?: number; perDay?: number; waiting?: number; pauseMs?: number; httpMs?: number; cliMs?: number;
  clock?: () => number;
  /** Tests: where to look for programs, and a listener in place of the companies. */
  folders?: string[]; base?: string; ollama?: string;
}
export interface FoundProgram { id: CliId; state: 'ready' | AiReason }
export interface AiStatus { provider: ProviderId; since: number; atHome: boolean; trouble: AiReason | null; usedToday: number; perDay: number }

export class AiConnections {
  private tail: Promise<unknown> = Promise.resolve();
  private waiting = 0;
  private recent = new Map<string, number[]>();
  private paused = new Map<string, { until: number; reason: AiReason }>();
  private signIns = new Map<string, { stop: AbortController; done: Promise<void> }>();
  private closed = false;
  private stop = new AbortController();
  private clock: () => number;
  constructor(private store: Store, private options: AiOptions = {}) { this.clock = options.clock ?? Date.now; }

  private aad(f: string, provider: string) { return `${f}:ai:${provider}`; }
  private row(f: string) { return this.store.one('SELECT provider,secret,since,trouble,day,used FROM ai_connections WHERE family_id=?', f); }
  private day() { return new Date(this.clock()).toISOString().slice(0, 10); }
  private dir(f: string, id?: CliId) { return join(this.store.config.dataDir, 'ai', f, ...(id ? [id] : [])); }
  private cli(f: string, id: CliId): CliOptions {
    return { dir: this.dir(f, id), folders: this.options.folders, timeoutMs: this.options.cliMs, signal: this.stop.signal,
      // With several families the account's own sign-in is not clearly this family's.
      ownHome: Number(this.store.one('SELECT count(*) AS n FROM families')?.n) === 1 };
  }
  private provider(f: string, id: ProviderId, secret: AiSecret): AiProvider {
    return providerOf(isCli(id) ? cliEngine(id, this.cli(f, id)) : new HttpEngine(id, secret, this.options.httpMs, this.options.base, this.stop.signal));
  }

  /** For the parent's screen. Never the key, not even a part of it. */
  status(f: string): AiStatus | null {
    const row = this.row(f);
    if (!row) return null;
    let atHome = false;
    try { atHome = row.provider === 'custom' && this.secret(f, row).url === (this.options.ollama ?? OLLAMA_URL); } catch { /* Shown as not at home. */ }
    return { provider: row.provider, since: Number(row.since), atHome, trouble: row.trouble,
      usedToday: row.day === this.day() ? Number(row.used) : 0, perDay: this.options.perDay ?? AI_LIMITS.perDay };
  }
  private secret(f: string, row: any): AiSecret {
    return JSON.parse(open(this.store.config.masterKey, row.secret, this.aad(f, row.provider)).toString());
  }

  /** What is already on this computer. Runs version and sign-in questions only. */
  async found(f: string): Promise<{ programs: FoundProgram[]; ollama: boolean }> {
    const [ollama, ...states] = await Promise.all([findOllama(this.options.ollama),
      ...CLI_IDS.map(async id => {
        const result = await this.provider(f, id, {}).available();
        return { id, state: result.ok ? 'ready' as const : result.reason };
      })]);
    return { ollama, programs: states.filter(program => program.state !== 'not_installed') };
  }
  /** A made-up question first; the connection is kept only when it was answered. */
  async connect(f: string, id: ProviderId, secret: AiSecret): Promise<AiResult> {
    const result = await this.queued(() => this.provider(f, id, secret).test());
    if (result.ok && !this.closed) {
      this.store.run(`INSERT INTO ai_connections(family_id,provider,secret,since) VALUES(?,?,?,?) ON CONFLICT(family_id)
        DO UPDATE SET provider=excluded.provider,secret=excluded.secret,since=excluded.since,trouble=NULL`,
        f, id, seal(this.store.config.masterKey, JSON.stringify(secret), this.aad(f, id)), this.clock());
      this.paused.delete(f);
    }
    return result;
  }
  /** The parent's "check again". */
  async test(f: string): Promise<AiResult> {
    const row = this.row(f);
    if (!row) return { ok: false, reason: 'off' };
    return this.record(f, row, await this.queued(() => this.provider(f, row.provider, this.secret(f, row)).test()));
  }
  /** Forgets the key and signs Yahad's own copy of a program out. */
  async disconnect(f: string) {
    this.store.run('DELETE FROM ai_connections WHERE family_id=?', f);
    this.paused.delete(f); this.recent.delete(f);
    const signIn = this.signIns.get(f);
    signIn?.stop.abort();
    await signIn?.done;
    // After any running question, so that nothing writes there again.
    await this.queued(async () => { if (existsSync(this.dir(f))) await fs.rm(this.dir(f), { recursive: true, force: true, maxRetries: 3 }); return { ok: false, reason: 'off' }; }, true);
  }

  /** A second opinion on one message. Resolves in every case and never raises an alert by
   * itself: `ok: false` means "no answer", and the caller goes on as if this did not exist. */
  async classify(f: string, input: AiInput): Promise<AiResult> {
    try {
      const row = this.row(f);
      if (!row || this.closed) return { ok: false, reason: 'off' };
      const now = this.clock(), paused = this.paused.get(f);
      if (paused && paused.until > now) return { ok: false, reason: paused.reason };
      const times = (this.recent.get(f) ?? []).filter(t => t > now - 60_000);
      const day = this.day(), used = row.day === day ? Number(row.used) : 0;
      if (times.length >= (this.options.perMinute ?? AI_LIMITS.perMinute) || used >= (this.options.perDay ?? AI_LIMITS.perDay))
        return { ok: false, reason: 'limit' };
      if (this.waiting >= (this.options.waiting ?? AI_LIMITS.waiting)) return { ok: false, reason: 'busy' };
      this.recent.set(f, [...times, now]);
      this.store.run('UPDATE ai_connections SET day=?,used=? WHERE family_id=?', day, used + 1, f);
      return await this.queued(async () => {
        // Disconnected, or connected to another company, while waiting: nothing is sent.
        const current = this.row(f);
        if (!current || current.since !== row.since || current.provider !== row.provider) return { ok: false, reason: 'off' };
        return this.record(f, current, await this.provider(f, current.provider, this.secret(f, current)).classify(input));
      });
    } catch { return { ok: false, reason: 'failed' }; }
  }
  private record(f: string, row: any, result: AiResult) {
    const lasting: AiReason[] = ['signed_out', 'bad_key', 'quota', 'not_installed', 'outdated', 'unsafe', 'no_model'];
    const trouble = !result.ok && lasting.includes(result.reason) ? result.reason : null;
    if (trouble) this.paused.set(f, { until: this.clock() + (this.options.pauseMs ?? AI_LIMITS.pauseMs), reason: trouble });
    // A passing fault (no network, a slow answer) does not change what the parent sees.
    if (trouble) { if (row.trouble !== trouble) this.store.run('UPDATE ai_connections SET trouble=? WHERE family_id=? AND since=?', trouble, f, row.since); }
    else if (result.ok) {
      this.paused.delete(f);
      if (row.trouble) this.store.run('UPDATE ai_connections SET trouble=NULL WHERE family_id=? AND since=?', f, row.since);
    }
    return result;
  }
  /** One at a time across the server: a home computer, and one account. */
  private queued(work: () => Promise<AiResult>, always = false): Promise<AiResult> {
    this.waiting++;
    const next = this.tail.then(() => this.closed && !always ? { ok: false as const, reason: 'off' as const } : work())
      .catch((): AiResult => ({ ok: false, reason: 'failed' })).finally(() => { this.waiting--; });
    this.tail = next;
    return next;
  }

  /** Starts OpenAI's own sign-in and resolves with the code to type on OpenAI's page. The
   * parent's screen then asks `found()` until the program is ready. */
  async signIn(f: string): Promise<{ ok: true; url: string; code: string } | { ok: false; reason: AiReason }> {
    const before = this.signIns.get(f);
    before?.stop.abort();
    await before?.done;
    const stop = new AbortController();
    return new Promise(resolve => {
      const done = codexSignIn(this.cli(f, 'codex'), stop.signal, value => resolve({ ok: true, ...value }))
        .then(() => resolve({ ok: false, reason: 'failed' }), error => resolve({ ok: false, reason: reasonOf(error) }))
        .finally(() => { if (this.signIns.get(f)?.stop === stop) this.signIns.delete(f); });
      this.signIns.set(f, { stop, done });
    });
  }
  async close() {
    this.closed = true;
    this.stop.abort();
    for (const { stop } of this.signIns.values()) stop.abort();
    await Promise.all([...this.signIns.values()].map(s => s.done));
    await this.tail;
  }
}
