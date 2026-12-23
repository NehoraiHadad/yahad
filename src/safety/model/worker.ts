import type { StoredMessage } from '../../connectors/types.js';
import { conversationKind } from '../../conversation-id.js';
import type { Store, User } from '../../store.js';
import type { SafetyFindings } from '../findings.js';
import type { QueueRow, SafetyQueue } from '../queue.js';
import { checkedText } from '../worker.js';
import { CONTEXT_MESSAGES, reading, worrying, type Label, type Line, type ModelInput, type Role } from './input.js';
import { ModelUnavailable, type ModelManager } from './manager.js';
import { EXAMPLE } from './packs.js';

/** One read message, kept in memory only: which messages looked worrying is never stored. */
interface Mark { id: string; time: number; score: number; label: Label }
/** Messages judged together as one conversation. */
const WINDOW = 30, WINDOW_MS = 12 * 3600_000;
const CONTEXT_MS = 24 * 3600_000;
/** After a long stop, old messages are not worth an alert or an hour of work. */
const STALE_MS = 48 * 3600_000;
/** After a fault (no internet, no memory) it is tried again without the parent. */
const RETRY_MS = 3600_000;

/** Who wrote a message, as far as Yahad can know: the family's children by their account,
 * other people in a group as children, and an unnamed private number as unknown. */
export function roleOf(m: StoredMessage, isChild: (userId: string) => boolean, title: string): Role {
  if (m.fromMe) return m.authorUserId && isChild(m.authorUserId) ? 'child' : 'adult';
  return conversationKind(m.groupId) === 'direct' && /^[+\d\s()-]*$/.test(title) ? 'unknown' : 'child';
}
/** Names become letters in the order people first appear; the model never sees a name. */
export function modelInput(messages: StoredMessage[], isChild: (userId: string) => boolean, title: string): ModelInput {
  const letters = new Map<string, string>();
  const lines = messages.map((m): Line => {
    const person = m.fromMe ? 'me:' + (m.authorUserId ?? '') : 'other:' + m.sender;
    if (!letters.has(person)) letters.set(person, String.fromCharCode(65 + letters.size % 26));
    return { who: letters.get(person)!, role: roleOf(m, isChild, title), text: checkedText(m) };
  });
  return { past: lines.slice(0, -1), line: lines[lines.length - 1] };
}

/** Reads queued messages one at a time with the local model. Separate from the word
 * alerts, so a slow or missing model never delays them. */
export class ModelWorker {
  private timer?: ReturnType<typeof setTimeout>;
  private running?: Promise<void>;
  private started = false;
  private failedAt?: number;
  private marks = new Map<string, Mark[]>();
  constructor(
    private store: Store, private findings: SafetyFindings, private queue: SafetyQueue, private model: ModelManager,
    private notify: (familyId: string) => void, private clock: () => number = Date.now,
  ) {}
  start() {
    this.started = true;
    this.queue.onAdded = () => this.schedule(0);
    this.model.onChange = () => {
      for (const { family_id: f } of this.store.all('SELECT DISTINCT family_id FROM safety_model_children')) this.notify(f);
      this.schedule(0);
    };
    this.sync();
  }
  /** Follows the parents' choices: the model is prepared only while someone uses it. */
  sync() {
    if (this.store.one('SELECT 1 FROM safety_model_children LIMIT 1')) void this.model.prepare().then(() => this.schedule(0));
    else { this.marks.clear(); this.model.release(); }
  }
  async stop() {
    this.started = false;
    this.queue.onAdded = undefined;
    this.model.onChange = undefined;
    if (this.timer) clearTimeout(this.timer);
    await this.model.close();
    await this.running;
  }
  private schedule(ms: number) {
    if (!this.started || this.running) return;
    if (this.timer) { if (ms > 0) return; clearTimeout(this.timer); }
    this.timer = setTimeout(() => { this.timer = undefined; void this.drain(); }, ms);
    this.timer.unref?.();
  }
  private recover() {
    if (this.model.status.state !== 'failed') { this.failedAt = undefined; return; }
    this.failedAt ??= this.clock();
    if (this.clock() - this.failedAt < RETRY_MS) return;
    this.failedAt = undefined;
    this.sync();
  }
  async drain() {
    if (this.running) return this.running;
    this.running = (async () => {
      let next: number | undefined;
      this.recover();
      await undefined; // Without work this would end before `running` is set, and stay set.
      try {
        while (this.model.status.state === 'ready') {
          const [row] = this.queue.due(this.clock(), 1);
          if (!row) { this.queue.refresh(); next = this.queue.nextDue(); break; }
          await this.handle(row);
        }
      } catch { /* Storage unavailable (or closing): try again at the next poll. */ }
      finally { this.running = undefined; }
      if (!this.started || !this.store.db.isOpen) return;
      this.schedule(next === undefined ? 60_000 : Math.max(50, Math.min(60_000, next - this.clock())));
    })();
    return this.running;
  }
  private async handle(row: QueueRow) {
    try {
      if (await this.check(row)) this.notify(row.familyId);
      this.queue.done(row);
    } catch (error) {
      if (error instanceof ModelUnavailable && (this.model.status.state !== 'ready' || !this.started)) throw error;
      const dropped = this.queue.retry(row, this.clock()) === 'dropped';
      this.store.diagnostics.recordError(row.familyId, { code: dropped ? 'SAFETY_CHECK_DROPPED' : 'SAFETY_CHECK_FAILED', route: 'safety:model', error });
    }
  }
  private readers(f: string, g: string, time: number) {
    return this.findings.modelChildren(f).filter(({ childId, since }) => time >= since &&
      this.store.allowed({ id: childId, familyId: f, role: 'child', name: '' } as User, g));
  }
  private input(f: string, m: StoredMessage) {
    const g = m.groupId;
    const before = this.store.messages(f, g, { time: m.time, id: m.id }, CONTEXT_MESSAGES)
      .filter(other => m.time - other.time <= CONTEXT_MS && checkedText(other).trim());
    const children = new Set(this.store.all("SELECT id FROM users WHERE family_id=? AND role='child'", f).map(user => user.id));
    return modelInput([...before, m], userId => children.has(userId), this.store.groupTitles(f).get(g) ?? '');
  }
  /** What the model thinks of one message, when it can say so soon; for the parent's report. */
  async score(f: string, m: StoredMessage): Promise<number | null> {
    if (this.model.status.state !== 'ready' || !checkedText(m).trim()) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 10_000); });
    try { return await Promise.race([this.model.read(this.input(f, m)).then(p => reading(p).score), late]); }
    catch { return null; } finally { clearTimeout(timer); }
  }
  /** The parent's "check now": the example, or a sentence they typed, judged as one real
   * message would be. It is never stored or logged. */
  async example(text = EXAMPLE.line.text) {
    const { pack } = this.model;
    if (!pack) throw new ModelUnavailable('check');
    const from = performance.now(), { score, label } = reading(await this.model.read({ past: [], line: { ...EXAMPLE.line, text } }));
    return { text, label, told: worrying([score], pack.limits), ms: Math.round(performance.now() - from) };
  }
  private async check(row: QueueRow) {
    const { familyId: f, groupId: g, messageId: id } = row, key = `${f}\n${g}`;
    const m = this.store.getMessage(f, g, id), text = m ? checkedText(m) : '';
    const forget = () => { const kept = this.marks.get(key)?.filter(mark => mark.id !== id); if (kept) this.marks.set(key, kept); };
    if (!m || !text.trim() || this.clock() - m.time > STALE_MS || !this.readers(f, g, m.time).length) { forget(); return false; }
    const mark: Mark = { id, time: m.time, ...reading(await this.model.read(this.input(f, m))) };
    this.findings.countChecked(f, this.clock());
    const limits = this.model.pack?.limits;
    if (!limits) throw new ModelUnavailable('check');
    // Everything is read again where the alert is written: the message, the grant, the setting.
    return this.store.tx(() => {
      const current = this.store.getMessage(f, g, id);
      if (!current || checkedText(current) !== text) { forget(); return false; }
      const marks = [...(this.marks.get(key) ?? []).filter(other => other.id !== id), mark].sort((a, b) => a.time - b.time).slice(-WINDOW);
      if (this.marks.size >= 2000) this.marks.delete(this.marks.keys().next().value!);
      this.marks.set(key, marks);
      let changed = false;
      for (const { childId, since } of this.readers(f, g, current.time)) {
        // An edited message is judged afresh.
        changed = this.findings.removeModel(f, childId, g, id) || changed;
        const recent = marks.filter(other => other.time >= since && Math.abs(other.time - mark.time) <= WINDOW_MS);
        if (!worrying(recent.map(other => other.score), limits)) continue;
        const alerted = this.findings.modelLabels(f, childId, g, mark.time - WINDOW_MS);
        // One alert for a conversation, not one for each message of it; a different kind of
        // worry that is strong by itself is told as well.
        if (alerted.length && (alerted.includes(mark.label) || mark.score <= limits.one)) continue;
        const strongest = alerted.length ? mark : recent.reduce((a, b) => b.score > a.score ? b : a);
        changed = this.findings.putModel(f, childId, g, strongest.id, strongest.time, strongest.label, strongest.score) || changed;
      }
      return changed;
    });
  }
}
