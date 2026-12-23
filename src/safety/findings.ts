import { randomUUID } from 'node:crypto';
import { open, seal } from '../crypto.js';
import type { Store } from '../store.js';
import type { ChildSafety, FindingKind } from './types.js';
import type { Label } from './model/input.js';
import type { Answer } from './report.js';
import { FINDING_KINDS } from './types.js';

/** Additive tables only (DATABASE_SCHEMA unchanged): an older release opens the database
 * and ignores them. Every row cascades away with its child, message, chat or family. */
export function initializeSafety(store: Store) {
  store.db.exec(`CREATE TABLE IF NOT EXISTS safety_settings (
    family_id TEXT NOT NULL, child_id TEXT NOT NULL,
    enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), since INTEGER, words BLOB NOT NULL,
    PRIMARY KEY(family_id,child_id),
    FOREIGN KEY(family_id,child_id) REFERENCES users(family_id,id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS safety_queue (
    family_id TEXT NOT NULL, group_id TEXT NOT NULL, message_id TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0), next_at INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(family_id,group_id,message_id),
    FOREIGN KEY(family_id,group_id,message_id) REFERENCES messages(family_id,group_id,id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS safety_queue_due ON safety_queue(next_at);
  CREATE TABLE IF NOT EXISTS safety_findings (
    id TEXT PRIMARY KEY, family_id TEXT NOT NULL, child_id TEXT NOT NULL,
    group_id TEXT NOT NULL, message_id TEXT NOT NULL, kind TEXT NOT NULL,
    time INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0 CHECK(read IN (0,1)), body BLOB,
    UNIQUE(family_id,child_id,group_id,message_id,kind),
    FOREIGN KEY(family_id,child_id) REFERENCES users(family_id,id) ON DELETE CASCADE,
    FOREIGN KEY(family_id,group_id,message_id) REFERENCES messages(family_id,group_id,id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS safety_model_children (
    family_id TEXT NOT NULL, child_id TEXT NOT NULL, since INTEGER NOT NULL,
    PRIMARY KEY(family_id,child_id),
    FOREIGN KEY(family_id,child_id) REFERENCES users(family_id,id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS safety_model_queue (
    family_id TEXT NOT NULL, group_id TEXT NOT NULL, message_id TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0 CHECK(attempts>=0), next_at INTEGER NOT NULL, version INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(family_id,group_id,message_id),
    FOREIGN KEY(family_id,group_id,message_id) REFERENCES messages(family_id,group_id,id) ON DELETE CASCADE
  );
  CREATE INDEX IF NOT EXISTS safety_model_queue_due ON safety_model_queue(next_at);
  CREATE TABLE IF NOT EXISTS safety_answers (
    finding_id TEXT PRIMARY KEY REFERENCES safety_findings(id) ON DELETE CASCADE, body BLOB NOT NULL
  );
  CREATE TABLE IF NOT EXISTS safety_missed (
    family_id TEXT NOT NULL, group_id TEXT NOT NULL, message_id TEXT NOT NULL, time INTEGER NOT NULL, body BLOB NOT NULL,
    PRIMARY KEY(family_id,group_id,message_id),
    FOREIGN KEY(family_id,group_id,message_id) REFERENCES messages(family_id,group_id,id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS safety_reported (
    family_id TEXT PRIMARY KEY REFERENCES families(id) ON DELETE CASCADE, at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS safety_checked (
    family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE, day INTEGER NOT NULL, count INTEGER NOT NULL,
    PRIMARY KEY(family_id,day)
  );
  CREATE TABLE IF NOT EXISTS safety_check_seen (
    family_id TEXT PRIMARY KEY REFERENCES families(id) ON DELETE CASCADE, count INTEGER NOT NULL, at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS safety_findings_order ON safety_findings(family_id,time,id);
  CREATE INDEX IF NOT EXISTS safety_findings_message ON safety_findings(family_id,group_id,message_id);`);
}

export interface FindingRow {
  id: string; kind: FindingKind; childId: string; groupId: string; messageId: string;
  time: number; read: boolean; words?: string[];
  /** `model` only: the likeliest kind of worry, how sure the model was, and the parent's answer. */
  label?: Label; score?: number; answer?: Answer | null;
}
const wordsAad = (f: string, c: string) => `${f}:safety-words:${c}`;
const DAY = 86_400_000;
const missedAad = (f: string, g: string, m: string) => `${f}:${g}:missed:${m}`;
const findingAad = (f: string, g: string, id: string) => `${f}:${g}:finding:${id}`;

export class SafetyFindings {
  /** Per family: the earliest `since` of a child with alerts on, or null for none. */
  private armed = new Map<string, number | null>();
  private modelArmed = new Map<string, number | null>();
  constructor(readonly store: Store) {}

  forget(f?: string) {
    for (const map of [this.armed, this.modelArmed]) if (f) map.delete(f); else map.clear();
  }
  /** Cheap check for the ingest path: could a message at `time` concern any child? */
  concerns(f: string, time: number) {
    let since: number | null | undefined = this.armed.get(f);
    if (since === undefined) {
      since = this.store.one('SELECT min(since) AS since FROM safety_settings WHERE family_id=? AND enabled=1', f)?.since ?? null;
      if (this.armed.size >= 1024) this.armed.clear();
      this.armed.set(f, since ?? null);
    }
    return since !== null && since !== undefined && time >= since;
  }
  private row(f: string, c: string, row: any): ChildSafety {
    return { childId: c, enabled: !!row?.enabled, since: row?.since ?? null,
      words: row ? JSON.parse(open(this.store.config.masterKey, row.words, wordsAad(f, c)).toString()) : [] };
  }
  settings(f: string, c: string) {
    return this.row(f, c, this.store.one('SELECT enabled,since,words FROM safety_settings WHERE family_id=? AND child_id=?', f, c));
  }
  /** Every child of the family, with defaults (off, no words) for those never set. */
  family(f: string): ChildSafety[] {
    return this.store.all(`SELECT u.id,s.enabled,s.since,s.words FROM users u LEFT JOIN safety_settings s
      ON s.family_id=u.family_id AND s.child_id=u.id WHERE u.family_id=? AND u.role='child' ORDER BY u.id`, f)
      .map(row => this.row(f, row.id, row.words ? row : undefined));
  }
  enabledChildren(f: string): ChildSafety[] {
    return this.store.all('SELECT child_id,enabled,since,words FROM safety_settings WHERE family_id=? AND enabled=1', f)
      .map(row => this.row(f, row.child_id, row));
  }
  active(f: string, c: string) {
    return !!this.store.one('SELECT 1 FROM safety_settings WHERE family_id=? AND child_id=? AND enabled=1', f, c) || this.modelOn(f, c);
  }

  /** The local model, per child. A row means on, from `since`; earlier messages are never read. */
  modelOn(f: string, c: string) {
    return !!this.store.one('SELECT 1 FROM safety_model_children WHERE family_id=? AND child_id=?', f, c);
  }
  modelChildren(f: string): { childId: string; since: number }[] {
    return this.store.all('SELECT child_id,since FROM safety_model_children WHERE family_id=? ORDER BY child_id', f)
      .map(row => ({ childId: row.child_id, since: Number(row.since) }));
  }
  modelConcerns(f: string, time: number) {
    let since = this.modelArmed.get(f);
    if (since === undefined) {
      since = this.store.one('SELECT min(since) AS since FROM safety_model_children WHERE family_id=?', f)?.since ?? null;
      if (this.modelArmed.size >= 1024) this.modelArmed.clear();
      this.modelArmed.set(f, since ?? null);
    }
    return since !== null && since !== undefined && time >= since;
  }
  saveModel(f: string, c: string, on: boolean, now = Date.now()) {
    if (on) this.store.run('INSERT OR IGNORE INTO safety_model_children VALUES(?,?,?)', f, c, now);
    else this.store.run('DELETE FROM safety_model_children WHERE family_id=? AND child_id=?', f, c);
    this.modelArmed.delete(f);
  }
  putModel(f: string, c: string, g: string, messageId: string, time: number, label: Label, score: number) {
    const id = randomUUID();
    return Number(this.store.run('INSERT OR IGNORE INTO safety_findings SELECT ?,?,?,?,?,?,?,0,? WHERE EXISTS(SELECT 1 FROM messages WHERE family_id=? AND group_id=? AND id=?)',
      id, f, c, g, messageId, 'model', time, seal(this.store.groupKey(f, g), JSON.stringify({ label, score }), findingAad(f, g, id)), f, g, messageId).changes) > 0;
  }
  removeModel(f: string, c: string, g: string, messageId: string) {
    return Number(this.store.run(`DELETE FROM safety_findings WHERE family_id=? AND child_id=? AND group_id=?
      AND message_id=? AND kind='model'`, f, c, g, messageId).changes) > 0;
  }
  /** The kinds already told about this chat since `after`. */
  modelLabels(f: string, c: string, g: string, after: number): Label[] {
    return this.store.all(`SELECT id,group_id,body FROM safety_findings WHERE family_id=? AND child_id=? AND group_id=?
      AND kind='model' AND time>=?`, f, c, g, after).flatMap(row => this.body(f, row).label ?? []);
  }
  /** The parent's answer about a `model` alert; stays on this server. */
  judge(f: string, id: string, answer: Answer) {
    const row = this.store.one("SELECT group_id FROM safety_findings WHERE family_id=? AND id=? AND kind='model'", f, id);
    if (!row) return false;
    this.store.run('INSERT INTO safety_answers VALUES(?,?) ON CONFLICT(finding_id) DO UPDATE SET body=excluded.body',
      id, seal(this.store.groupKey(f, row.group_id), JSON.stringify({ answer }), findingAad(f, row.group_id, id) + ':answer'));
    return true;
  }
  /** A message the parent would have wanted to hear about. `score`: what the model thought of it. */
  putMissed(f: string, g: string, messageId: string, time: number, value: { answer: Label; score: number | null; also: boolean }) {
    this.store.run('INSERT INTO safety_missed VALUES(?,?,?,?,?) ON CONFLICT(family_id,group_id,message_id) DO UPDATE SET body=excluded.body',
      f, g, messageId, time, seal(this.store.groupKey(f, g), JSON.stringify(value), missedAad(f, g, messageId)));
  }
  removeMissed(f: string, g: string, messageId: string) {
    this.store.run('DELETE FROM safety_missed WHERE family_id=? AND group_id=? AND message_id=?', f, g, messageId);
  }
  missedSince(f: string, from: number): { answer: Label; score: number | null; also: boolean }[] {
    return this.store.all('SELECT group_id,message_id,body FROM safety_missed WHERE family_id=? AND time>=?', f, from).flatMap(row => {
      try { return [JSON.parse(open(this.store.groupKey(f, row.group_id), row.body, missedAad(f, row.group_id, row.message_id)).toString())]; } catch { return []; }
    });
  }
  modelSince(f: string, from: number) {
    return this.store.all(`SELECT id,group_id,body,(SELECT body FROM safety_answers WHERE finding_id=safety_findings.id) AS answer
      FROM safety_findings WHERE family_id=? AND kind='model' AND time>=?`, f, from).map(row => ({ ...this.body(f, row), answer: this.answer(f, row) }));
  }
  private answer(f: string, row: any): Answer | null {
    try { return row.answer ? JSON.parse(open(this.store.groupKey(f, row.group_id), row.answer, findingAad(f, row.group_id, row.id) + ':answer').toString()).answer : null; } catch { return null; }
  }
  /** How many messages the model read, by day; only for the report's rough total. */
  countChecked(f: string, now: number) {
    const day = Math.floor(now / DAY);
    this.store.run('INSERT INTO safety_checked VALUES(?,?,1) ON CONFLICT(family_id,day) DO UPDATE SET count=count+1', f, day);
    this.store.run('DELETE FROM safety_checked WHERE family_id=? AND day<?', f, day - 60);
    this.store.run('INSERT INTO safety_check_seen VALUES(?,1,?) ON CONFLICT(family_id) DO UPDATE SET count=count+1,at=excluded.at', f, now);
  }
  /** For the parent's own screen: all messages the model has read, and when it last read one. */
  seen(f: string): { count: number; at: number | null } {
    const row = this.store.one('SELECT count,at FROM safety_check_seen WHERE family_id=?', f);
    return { count: Number(row?.count ?? 0), at: row ? Number(row.at) : null };
  }
  /** When the parent last sent a report: the next one starts there, so nothing counts twice. */
  reportedAt(f: string) { return Number(this.store.one('SELECT at FROM safety_reported WHERE family_id=?', f)?.at || 0); }
  reported(f: string, at: number) {
    this.store.run('INSERT INTO safety_reported VALUES(?,?) ON CONFLICT(family_id) DO UPDATE SET at=excluded.at', f, at);
    this.store.run('DELETE FROM safety_checked WHERE family_id=?', f);
  }
  checkedSince(f: string, from: number) {
    return Number(this.store.one('SELECT sum(count) AS n FROM safety_checked WHERE family_id=? AND day>=?', f, Math.floor(from / DAY))?.n || 0);
  }
  /** Turning alerts on starts a new `since`; changing words while on keeps it. */
  save(f: string, c: string, enabled: boolean, words: string[], now = Date.now()) {
    const result = this.store.tx(() => {
      const current = this.settings(f, c);
      const since = enabled ? (current.enabled && current.since !== null ? current.since : now) : null;
      this.store.run(`INSERT INTO safety_settings VALUES(?,?,?,?,?) ON CONFLICT(family_id,child_id)
        DO UPDATE SET enabled=excluded.enabled,since=excluded.since,words=excluded.words`,
        f, c, Number(enabled), since, seal(this.store.config.masterKey, JSON.stringify(words), wordsAad(f, c)));
      return { childId: c, enabled, since, words };
    });
    this.armed.delete(f);
    return result;
  }

  /** Writes or updates a word finding; true when the parent should hear about it. */
  putWords(f: string, c: string, g: string, messageId: string, time: number, words: string[]) {
    const existing = this.store.one(`SELECT id,body FROM safety_findings WHERE family_id=? AND child_id=? AND group_id=?
      AND message_id=? AND kind='word'`, f, c, g, messageId);
    const key = this.store.groupKey(f, g);
    if (existing) {
      const before = JSON.parse(open(key, existing.body, findingAad(f, g, existing.id)).toString()).words as string[];
      if (JSON.stringify(before) === JSON.stringify(words)) return false;
      this.store.run('UPDATE safety_findings SET body=?,read=0 WHERE id=?',
        seal(key, JSON.stringify({ words }), findingAad(f, g, existing.id)), existing.id);
      return true;
    }
    const id = randomUUID();
    this.store.run('INSERT INTO safety_findings VALUES(?,?,?,?,?,?,?,0,?)', id, f, c, g, messageId, 'word', time,
      seal(key, JSON.stringify({ words }), findingAad(f, g, id)));
    return true;
  }
  removeWords(f: string, c: string, g: string, messageId: string) {
    return Number(this.store.run(`DELETE FROM safety_findings WHERE family_id=? AND child_id=? AND group_id=?
      AND message_id=? AND kind='word'`, f, c, g, messageId).changes) > 0;
  }
  /** A child chose "show my parent". Idempotent: true only the first time. */
  putShown(f: string, c: string, g: string, messageId: string, time: number) {
    return Number(this.store.run('INSERT OR IGNORE INTO safety_findings VALUES(?,?,?,?,?,?,?,0,NULL)',
      randomUUID(), f, c, g, messageId, 'shown', time).changes) > 0;
  }
  /** The message was deleted or withdrawn: its findings and queued work go with it. */
  removeMessage(f: string, g: string, messageId: string) {
    const removed = Number(this.store.run('DELETE FROM safety_findings WHERE family_id=? AND group_id=? AND message_id=?',
      f, g, messageId).changes);
    for (const table of ['safety_queue', 'safety_model_queue'])
      this.store.run(`DELETE FROM ${table} WHERE family_id=? AND group_id=? AND message_id=?`, f, g, messageId);
    return removed > 0;
  }

  list(f: string, options: { kind?: FindingKind; before?: { time: number; id: string }; limit: number }): FindingRow[] {
    const kinds = options.kind ? [options.kind] : FINDING_KINDS;
    const rows = this.store.all(`SELECT id,kind,child_id,group_id,message_id,time,read,body,
        (SELECT body FROM safety_answers WHERE finding_id=safety_findings.id) AS answer FROM safety_findings
      WHERE family_id=? AND kind IN (${kinds.map(() => '?')}) AND (?=0 OR time<? OR (time=? AND id<?))
      ORDER BY time DESC,id DESC LIMIT ?`, f, ...kinds,
      options.before ? 1 : 0, options.before?.time ?? 0, options.before?.time ?? 0, options.before?.id ?? '', options.limit);
    return rows.map(row => ({
      id: row.id, kind: row.kind, childId: row.child_id, groupId: row.group_id, messageId: row.message_id,
      time: Number(row.time), read: !!row.read,
      ...(row.kind === 'word' ? { words: this.body(f, row).words ?? [] } : {}),
      ...(row.kind === 'model' ? { label: this.body(f, row).label, answer: this.answer(f, row) } : {}),
    }));
  }
  private body(f: string, row: any): { words?: string[]; label?: Label; score?: number } {
    try { return JSON.parse(open(this.store.groupKey(f, row.group_id), row.body, findingAad(f, row.group_id, row.id)).toString()); }
    catch { return {}; }
  }
  unread(f: string) {
    return Number(this.store.one('SELECT count(*) AS n FROM safety_findings WHERE family_id=? AND read=0', f)?.n || 0);
  }
  markRead(f: string, ids: string[]) {
    let changed = 0;
    this.store.tx(() => {
      for (const id of new Set(ids))
        changed += Number(this.store.run('UPDATE safety_findings SET read=1 WHERE family_id=? AND id=? AND read=0', f, id).changes);
    });
    return changed;
  }
}
