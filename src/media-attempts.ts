import type { Store } from './store.js';

/** Why a message's media is not stored. Content-free: identifiers, counts and times only.
 * - permanent: the provider said the media is gone or too large (MediaUnavailable), or it
 *   exceeds the size limit. Never downloaded again.
 * - transient: any other download failure. Retried after a bounded backoff.
 * - full: the family's media store had no room. Retried once enough space exists. */
export type MediaOutcome = 'permanent' | 'transient' | 'full';
export const MEDIA_RETRY_BASE_MS = 60_000;
export const MEDIA_RETRY_MAX_MS = 6 * 3600_000;

/** Additive, like chat_unread: no schema bump, so an updater rollback keeps working.
 * Rows cascade away with their message (deletion, revocation, membership loss). */
export function initializeMediaAttempts(store: Store) {
  store.db.exec(`CREATE TABLE IF NOT EXISTS media_attempts (
    family_id TEXT NOT NULL, group_id TEXT NOT NULL, message_id TEXT NOT NULL,
    outcome TEXT NOT NULL CHECK(outcome IN ('permanent','transient','full')),
    failures INTEGER NOT NULL CHECK(failures>=1), next_at INTEGER NOT NULL, size INTEGER,
    PRIMARY KEY(family_id,group_id,message_id),
    FOREIGN KEY(family_id,group_id,message_id) REFERENCES messages(family_id,group_id,id) ON DELETE CASCADE
  )`);
}
/** The wait after the n-th consecutive transient failure: one prompt retry, then
 * doubling from one minute, capped at six hours. */
export function transientDelay(failures: number) {
  return failures <= 1 ? 0 : Math.min(MEDIA_RETRY_MAX_MS, MEDIA_RETRY_BASE_MS * 2 ** Math.min(failures - 2, 30));
}
export function mediaAttempt(store: Store, f: string, g: string, id: string) {
  return store.one('SELECT outcome,failures,next_at,size FROM media_attempts WHERE family_id=? AND group_id=? AND message_id=?', f, g, id) as
    { outcome: MediaOutcome; failures: number; next_at: number; size: number | null } | undefined;
}
/** Whether a download may be attempted now. */
export function mediaAttemptDue(store: Store, f: string, g: string, id: string, now: number) {
  const row = mediaAttempt(store, f, g, id);
  if (!row) return true;
  if (row.outcome === 'permanent') return false;
  if (row.outcome === 'transient') return now >= Number(row.next_at);
  const used = Number(store.one('SELECT coalesce(sum(size),0) AS n FROM media WHERE family_id=?', f)?.n);
  return used + Number(row.size || 0) <= store.config.maxStorage;
}
export function recordMediaFailure(store: Store, f: string, g: string, id: string, outcome: MediaOutcome, now: number, size?: number) {
  const previous = mediaAttempt(store, f, g, id);
  const failures = previous?.outcome === outcome ? Number(previous.failures) + 1 : 1;
  const nextAt = outcome === 'transient' ? now + transientDelay(failures) : now;
  try {
    store.run(`INSERT INTO media_attempts VALUES(?,?,?,?,?,?,?) ON CONFLICT(family_id,group_id,message_id)
      DO UPDATE SET outcome=excluded.outcome,failures=excluded.failures,next_at=excluded.next_at,size=excluded.size`,
      f, g, id, outcome, failures, nextAt, size ?? null);
  } catch { /* The message was removed meanwhile; there is nothing left to retry. */ }
}
export function clearMediaAttempt(store: Store, f: string, g: string, id: string) {
  store.run('DELETE FROM media_attempts WHERE family_id=? AND group_id=? AND message_id=?', f, g, id);
}
