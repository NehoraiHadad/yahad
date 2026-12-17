/** A response is usable only while its request is newest and has not been invalidated.
 * Invalidating on event-stream loss also rejects reads that finish after disconnect. */
export class LatestRequest {
  private generation = 0;
  begin(): number { return ++this.generation; }
  invalidate(): void { this.generation++; }
  isCurrent(request: number): boolean { return request === this.generation; }
}

/** What one `event: refresh` asks the page to do (docs/handoff/server-core.md).
 * - access: grants, reset, session or anything unknown. Hide content now and re-verify.
 * - quiet: catalog, connection or identity. Access is unchanged: refetch the list and /me
 *   without closing the open chat, its scroll position or its draft.
 * - content: one chat's messages changed.
 * - history: one chat's history status changed (a request finished or timed out). */
export type RefreshAction =
  | { kind: 'access' }
  | { kind: 'quiet'; reason: 'catalog' | 'connection' | 'identity' }
  | { kind: 'content'; group: string | null }
  | { kind: 'history'; group: string };

const quietReasons = new Set(['catalog', 'connection', 'identity']);

/** Fails closed: unreadable data, a missing, unknown or non-string reason, or a chat
 * event without its chat all mean `access`. */
export function refreshAction(data: unknown): RefreshAction {
  let value: unknown;
  try { value = typeof data === 'string' ? JSON.parse(data) : data; } catch { return { kind: 'access' }; }
  if (!value || typeof value !== 'object') return { kind: 'access' };
  const { reason, group } = value as { reason?: unknown; group?: unknown };
  const chat = typeof group === 'string' && group.length > 0 ? group : null;
  if (typeof reason !== 'string') return { kind: 'access' };
  if (quietReasons.has(reason)) return { kind: 'quiet', reason: reason as 'catalog' | 'connection' | 'identity' };
  if (reason === 'content') return { kind: 'content', group: chat };
  if (reason === 'history' && chat) return { kind: 'history', group: chat };
  return { kind: 'access' };
}

/** Server refresh events with a group are message/history updates only.
 * Permission, session, reset and connection invalidations carry no group.
 * Kept for older callers; new code reads `refreshAction`, which also checks the reason. */
export function isGroupDataRefresh(data: string): boolean {
  try {
    const value: unknown = JSON.parse(data);
    return !!value && typeof value === 'object' && 'group' in value &&
      typeof value.group === 'string' && value.group.length > 0;
  } catch { return false; }
}
