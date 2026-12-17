/** Per-account, per-chat composer drafts (docs/DESIGN.md §5.3).
 *
 * Text, the reply target id, attachment names and an unconfirmed send id are kept in
 * localStorage under one key per account, so they survive chat switches, reloads, the
 * time curtain and the lock. The files themselves stay in memory for this page only.
 * Nothing here is message content from others: the reply target is an id, and copied
 * text from an edit is never written. clearDrafts() is for sign-out. */

export type DraftFile = { name: string; size: number };
export type Draft = {
  text: string;
  /** The message this draft replies to. */
  replyId?: string;
  /** Names and sizes of attachments that were in the tray (the files are session-only). */
  files?: DraftFile[];
  /** A send whose outcome is unknown: its client id. Never sent again without the explicit button. */
  pending?: string;
  updated: number;
};

const PREFIX = 'yachad-drafts:';
const MAX_DRAFTS = 200, MAX_TEXT = 12000, MAX_FILES = 20, PREVIEW = 120;
const listeners = new Set<() => void>();
/** Attachments for this page only, by account and chat. Holds whatever the composer gives it. */
const session = new Map<string, unknown>();

function storage(): Storage | null {
  try { return globalThis.localStorage ?? null; } catch { return null; }
}
const key = (userId: string) => PREFIX + userId;
const str = (value: unknown, max: number) => typeof value === 'string' && value.length <= max ? value : undefined;

function clean(value: unknown): Draft | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const files = Array.isArray(v.files)
    ? v.files.slice(0, MAX_FILES).flatMap(f => {
      const name = str((f as DraftFile)?.name, 260), size = (f as DraftFile)?.size;
      return name && Number.isSafeInteger(size) && size >= 0 ? [{ name, size }] : [];
    })
    : [];
  const draft: Draft = {
    text: str(v.text, MAX_TEXT) ?? '',
    updated: Number.isFinite(v.updated) ? Number(v.updated) : 0,
  };
  const replyId = str(v.replyId, 300), pending = str(v.pending, 64);
  if (replyId) draft.replyId = replyId;
  if (files.length) draft.files = files;
  if (pending && /^[0-9a-f-]{36}$/i.test(pending)) draft.pending = pending;
  return isEmpty(draft) ? null : draft;
}
const isEmpty = (d: Omit<Draft, 'updated'>) => !d.text.trim() && !d.replyId && !d.files?.length && !d.pending;

function readAll(userId: string): Record<string, Draft> {
  const raw = storage()?.getItem(key(userId));
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: Record<string, Draft> = {};
    for (const [group, value] of Object.entries(parsed)) {
      const draft = clean(value);
      if (draft) out[group] = draft;
    }
    return out;
  } catch { return {}; }
}

function writeAll(userId: string, drafts: Record<string, Draft>) {
  const store = storage();
  if (!store) return;
  const entries = Object.entries(drafts).sort((a, b) => b[1].updated - a[1].updated).slice(0, MAX_DRAFTS);
  try {
    if (entries.length) store.setItem(key(userId), JSON.stringify(Object.fromEntries(entries)));
    else store.removeItem(key(userId));
  } catch { /* Full or blocked storage: the draft still lives in the open composer. */ }
  notify();
}

function notify() { for (const listener of [...listeners]) listener(); }

/** One chat's draft, or null. */
export function readDraft(userId: string, groupId: string): Draft | null {
  return readAll(userId)[groupId] ?? null;
}

/** Saves (or, when empty, removes) one chat's draft. The unconfirmed-send marker is kept
 * unless `pending` is given: only markPending() and discardDraft() remove it. */
export function writeDraft(userId: string, groupId: string, draft: Omit<Draft, 'updated' | 'pending'> & { pending?: string } | null) {
  const all = readAll(userId), previous = all[groupId];
  const merged = draft && 'pending' in draft ? draft : { text: '', ...draft, pending: previous?.pending };
  const next = clean({ ...merged, updated: Date.now() });
  if (!next) {
    if (!previous) return;
    delete all[groupId];
  } else {
    if (previous && previous.text === next.text && previous.replyId === next.replyId && previous.pending === next.pending &&
      JSON.stringify(previous.files ?? []) === JSON.stringify(next.files ?? [])) return;
    all[groupId] = next;
  }
  writeAll(userId, all);
}

/** Records, before a send leaves the browser, the client id whose outcome would be unknown
 * if the page closed now; null once the outcome is known. A reload then restores the
 * uncertain state instead of a draft that could be sent twice. */
export function markPending(userId: string, groupId: string, clientId: string | null) {
  const previous = readDraft(userId, groupId);
  writeDraft(userId, groupId, { text: previous?.text ?? '', replyId: previous?.replyId, files: previous?.files, pending: clientId ?? undefined });
}

/** Removes one chat's draft and its session attachments, e.g. after a confirmed revocation. */
export function discardDraft(userId: string, groupId: string) {
  session.delete(userId + '\n' + groupId);
  writeDraft(userId, groupId, { text: '', pending: undefined });
}

/** The text the chat list shows after "טיוטה:", by chat id. Chats without a draft are absent. */
export function readDrafts(userId: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [group, draft] of Object.entries(readAll(userId))) {
    const text = draft.text.replace(/\s+/g, ' ').trim();
    const files = draft.files ?? [];
    const preview = text || (files.length ? '📎 ' + files[0].name + (files.length > 1 ? ` +${files.length - 1}` : '') : '');
    if (preview) out[group] = [...preview].slice(0, PREVIEW).join('');
  }
  return out;
}

/** Calls listener after any draft changes, in this tab or another. Returns the unsubscribe. */
export function subscribeDrafts(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => { if (e.key === null || e.key.startsWith(PREFIX)) listener(); };
  const target = typeof window === 'undefined' ? null : window;
  target?.addEventListener('storage', onStorage);
  return () => { listeners.delete(listener); target?.removeEventListener('storage', onStorage); };
}

/** Sign-out: forgets every draft of the account (or of every account on this device). */
export function clearDrafts(userId?: string) {
  const store = storage();
  for (const k of [...session.keys()]) if (!userId || k.startsWith(userId + '\n')) session.delete(k);
  if (store) {
    try {
      if (userId) store.removeItem(key(userId));
      else for (let i = store.length - 1; i >= 0; i--) { const k = store.key(i); if (k?.startsWith(PREFIX)) store.removeItem(k); }
    } catch { /* nothing to clear */ }
  }
  notify();
}

/** Attachments that stay with a chat while this page is open (not across reloads). */
export function keepAttachments<T>(userId: string, groupId: string, value: T | null) {
  const k = userId + '\n' + groupId;
  if (value === null) session.delete(k); else session.set(k, value);
}
export function takeAttachments<T>(userId: string, groupId: string): T | null {
  return (session.get(userId + '\n' + groupId) as T | undefined) ?? null;
}
