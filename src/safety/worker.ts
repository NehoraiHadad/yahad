import type { Store, User } from '../store.js';
import type { StoredMessage } from '../connectors/types.js';
import type { SafetyFindings } from './findings.js';
import type { SafetyQueue, QueueRow } from './queue.js';
import type { SafetyDetector } from './types.js';
import { SAFETY_LIMITS } from './types.js';

/** The text a detector reads: the message's own text or caption, and a poll's options.
 * Placeholders the server wrote itself (unsupported, withdrawn) are not the child's content. */
export function checkedText(m: StoredMessage) {
  if (m.deleted || m.restricted || m.kind === 'unsupported') return '';
  return [m.text, ...(m.kind === 'poll' ? m.poll?.options ?? [] : [])].join('\n').slice(0, SAFETY_LIMITS.textChars);
}

/** Drains the queue in the background, a small batch at a time, yielding between messages.
 * Delivery never waits for it. A failing row is retried a bounded number of times. */
export class SafetyWorker {
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  /** Set by stop(); a worker never started can still run passes by hand. */
  private stopped = false;
  private started = false;
  constructor(
    private store: Store,
    private findings: SafetyFindings,
    private queue: SafetyQueue,
    private detectors: readonly SafetyDetector[],
    private notify: (familyId: string) => void,
    private options: { batch: number; pollMs: number; clock: () => number } = { batch: SAFETY_LIMITS.batch, pollMs: 30_000, clock: Date.now },
  ) {}
  start() {
    this.stopped = false;
    this.started = true;
    this.queue.onAdded = () => this.schedule(0);
    this.schedule(0);
  }
  async stop() {
    this.stopped = true;
    this.started = false;
    this.queue.onAdded = undefined;
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    await this.running;
  }
  private schedule(ms: number) {
    if (!this.started || this.stopped || this.running) return;
    if (this.timer) { if (ms > 0) return; clearTimeout(this.timer); }
    this.timer = setTimeout(() => { this.timer = undefined; void this.drain(); }, ms);
    this.timer.unref?.();
  }
  /** Runs passes until nothing is due, then sleeps until the next retry (or the poll). */
  async drain() {
    if (this.running) return this.running;
    this.running = (async () => {
      let next: number | undefined;
      try {
        while (!this.stopped && await this.pass() > 0) await new Promise(resolve => setImmediate(resolve));
        if (!this.stopped) next = this.queue.nextDue();
      } catch { /* Storage unavailable (or closing): try again at the next poll. */ }
      finally { this.running = undefined; }
      if (this.stopped || !this.store.db.isOpen) return;
      const wait = next === undefined ? this.options.pollMs : Math.max(0, Math.min(this.options.pollMs, next - this.options.clock()));
      this.schedule(Math.max(wait, 50));
    })();
    return this.running;
  }
  /** One batch. Returns how many rows it handled (0 once stopped). */
  async pass(): Promise<number> {
    if (this.stopped) return 0;
    const now = this.options.clock();
    const rows = this.queue.due(now, this.options.batch);
    const changed = new Set<string>();
    let handled = 0;
    for (const row of rows) {
      if (this.stopped) break;
      handled++;
      try {
        if (await this.check(row)) changed.add(row.familyId);
        this.queue.done(row);
      } catch (error) {
        try {
          if (this.queue.retry(row, this.options.clock()) === 'dropped')
            this.store.diagnostics.recordError(row.familyId, { code: 'SAFETY_CHECK_DROPPED', route: 'safety:worker', error });
          else this.store.diagnostics.recordError(row.familyId, { code: 'SAFETY_CHECK_FAILED', route: 'safety:worker', error });
        } catch { /* Storage is failing as well; the row stays due and is tried again. */ }
      }
      await new Promise(resolve => setImmediate(resolve));
    }
    if (rows.length < this.options.batch) this.queue.refresh();
    for (const f of changed) this.notify(f);
    return handled;
  }
  /** Checks one message for each child with alerts on who may read its chat. */
  private async check(row: QueueRow) {
    const { familyId: f, groupId: g, messageId: id } = row;
    const m = this.store.getMessage(f, g, id);
    if (!m || m.deleted || m.restricted) return m ? this.findings.removeMessage(f, g, id) : false;
    const text = checkedText(m);
    let changed = false;
    for (const settings of this.findings.enabledChildren(f)) {
      if (settings.since === null || m.time < settings.since) continue;
      const child: User = { id: settings.childId, familyId: f, role: 'child', name: '' };
      if (!this.store.allowed(child, g)) continue;
      const words = new Set<string>();
      for (const detector of this.detectors) {
        const found = text ? await detector.detect({ familyId: f, childId: child.id, text, settings }) : undefined;
        if (found?.kind === 'word') for (const word of found.words) if (settings.words.includes(word)) words.add(word);
      }
      // Checked again where the finding is written: the grant, the setting, the message.
      changed = this.store.tx(() => {
        const current = this.store.getMessage(f, g, id);
        const latest = this.findings.settings(f, child.id);
        if (!current || current.deleted || current.restricted || checkedText(current) !== text) return false;
        const kept = [...words].filter(word => latest.words.includes(word));
        if (!kept.length || !latest.enabled || latest.since === null || current.time < latest.since || !this.store.allowed(child, g))
          return this.findings.removeWords(f, child.id, g, id);
        return this.findings.putWords(f, child.id, g, id, current.time, kept);
      }) || changed;
    }
    return changed;
  }
}
