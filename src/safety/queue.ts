import type { Store } from '../store.js';
import { SAFETY_LIMITS } from './types.js';

export interface QueueRow { familyId: string; groupId: string; messageId: string; attempts: number; version: number }

/** Durable work list of message ids to check. Rows live in SQLite beside the messages, so
 * work survives a restart and a row disappears with its message. Holds ids only. Adding is
 * one insert and never waits for a check; when the list is full, new work is skipped. */
export class SafetyQueue {
  private rows: number;
  /** Called after a row is added, to wake the worker. */
  onAdded?: () => void;
  skipped = 0;
  constructor(private store: Store, private limits: { queueRows: number; attempts: number; retryBaseMs: number; retryMaxMs: number } = SAFETY_LIMITS,
    private table: 'safety_queue' | 'safety_model_queue' = 'safety_queue') {
    this.rows = this.count();
  }
  private count() { return Number(this.store.one(`SELECT count(*) AS n FROM ${this.table}`)?.n || 0); }
  get length() { return this.rows; }
  /** Recount (rows also leave by cascade when their message goes). */
  refresh() { this.rows = this.count(); return this.rows; }
  add(f: string, g: string, messageId: string, now = Date.now()) {
    if (this.rows >= this.limits.queueRows) { this.skipped++; return false; }
    const changes = Number(this.store.run(`INSERT INTO ${this.table}(family_id,group_id,message_id,attempts,next_at,version) VALUES(?,?,?,0,?,0)
      ON CONFLICT(family_id,group_id,message_id) DO UPDATE SET attempts=0,next_at=excluded.next_at,version=version+1`, f, g, messageId, now).changes);
    if (changes) this.rows++; // An update of a waiting row is counted once more; refresh() corrects it.
    this.onAdded?.();
    return true;
  }
  due(now: number, limit: number): QueueRow[] {
    return this.store.all(`SELECT family_id,group_id,message_id,attempts,version FROM ${this.table} WHERE next_at<=?
      ORDER BY next_at,rowid LIMIT ?`, now, limit).map(row => ({
      familyId: row.family_id, groupId: row.group_id, messageId: row.message_id, attempts: Number(row.attempts), version: Number(row.version) }));
  }
  nextDue(): number | undefined {
    const next = this.store.one(`SELECT min(next_at) AS t FROM ${this.table}`)?.t;
    return next === null || next === undefined ? undefined : Number(next);
  }
  /** Removes the row unless it was added again meanwhile (an edit while being checked). */
  done(row: QueueRow) {
    this.store.run(`DELETE FROM ${this.table} WHERE family_id=? AND group_id=? AND message_id=? AND version=?`,
      row.familyId, row.groupId, row.messageId, row.version);
    this.rows = Math.max(0, this.rows - 1);
  }
  /** Waits 5 s, 20 s, 80 s ... (at most an hour) and gives up after the last attempt. */
  retry(row: QueueRow, now: number): 'retry' | 'dropped' {
    const attempts = row.attempts + 1;
    if (attempts >= this.limits.attempts) { this.done(row); return 'dropped'; }
    const wait = Math.min(this.limits.retryMaxMs, this.limits.retryBaseMs * 4 ** (attempts - 1));
    this.store.run(`UPDATE ${this.table} SET attempts=?,next_at=? WHERE family_id=? AND group_id=? AND message_id=? AND version=?`,
      attempts, now + wait, row.familyId, row.groupId, row.messageId, row.version);
    return 'retry';
  }
}

/** Called by the store after every message write, inside the same transaction. Only
 * decides whether to add an id; the check itself happens later in the worker. Never throws
 * into delivery. `change` is 'new' for a live new message, 'edit' when its text changed. */
export function observeMessage(findings: import('./findings.js').SafetyFindings, queue: SafetyQueue, modelQueue: SafetyQueue,
  f: string, m: import('../connectors/types.js').StoredMessage, change: 'new' | 'edit' | 'other') {
  try {
    if (m.deleted || m.restricted) { findings.removeMessage(f, m.groupId, m.id); return; }
    if (change !== 'other' && findings.concerns(f, m.time)) queue.add(f, m.groupId, m.id);
    if (change !== 'other' && findings.modelConcerns(f, m.time)) modelQueue.add(f, m.groupId, m.id);
  } catch { /* A failed check must never fail or delay the message itself. */ }
}
