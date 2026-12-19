import { newClientId } from '../clientId';
import { fitDraftMentions, type DraftMention } from './mentionEditing';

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
  /** `@name` mentions in the text, with their opaque member tokens (never a number). */
  mentions?: DraftMention[];
  /** Names and sizes of attachments that were in the tray (the files are session-only). */
  files?: DraftFile[];
  /** A send whose outcome is unknown: its client id. Never sent again without the explicit button. */
  pending?: string;
  /** The client id the draft's text is sent with: every tab showing this draft sends it as this one
   * message, which the server submits once. A new one whenever the draft's content changes, a send of
   * it is confirmed, or the child sends anyway; never after a proven failure, since another tab's
   * request with it may still be on its way and a retry must stay the same message. */
  sendId?: string;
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
  const replyId = str(v.replyId, 300), pending = str(v.pending, 64), sendId = str(v.sendId, 64);
  if (replyId) draft.replyId = replyId;
  const mentions = Array.isArray(v.mentions) ? fitDraftMentions(draft.text, v.mentions.slice(0, 32) as DraftMention[]) : [];
  if (mentions.length) draft.mentions = mentions;
  if (files.length) draft.files = files;
  if (pending && CLIENT_ID.test(pending)) draft.pending = pending;
  if (sendId && CLIENT_ID.test(sendId)) draft.sendId = sendId;
  return isEmpty(draft) ? null : draft;
}
const CLIENT_ID = /^[0-9a-f-]{36}$/i;
const sameContent = (a: Draft, b: Draft) => a.text === b.text && a.replyId === b.replyId &&
  JSON.stringify(a.files ?? []) === JSON.stringify(b.files ?? []) && JSON.stringify(a.mentions ?? []) === JSON.stringify(b.mentions ?? []);
/** A draft stored before drafts carried their identity: each tab derives the same one from what is
 * stored (FNV-1a over it, shaped as a version 4 UUID), never one of its own. */
function derivedSendId(d: Draft) {
  const source = JSON.stringify([d.updated, d.text, d.replyId ?? null, d.files ?? []]);
  let hex = '';
  for (let seed = 1; hex.length < 32; seed++) {
    let h = 0x811c9dc5 ^ seed;
    for (let i = 0; i < source.length; i++) h = Math.imul(h ^ source.charCodeAt(i), 0x01000193);
    hex += (h >>> 0).toString(16).padStart(8, '0');
  }
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-${(8 | parseInt(hex[16], 16) & 3).toString(16)}${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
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
      // A draft stored before drafts carried their identity, marked with a send, was that send: the send
      // took the draft's text, so the draft is identified with it (see settleSend). Otherwise one derived.
      if (draft) out[group] = draft.sendId ? draft : { ...draft, sendId: draft.pending ?? derivedSendId(draft) };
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

// What this page last saw stored for each chat. Anything else there was written by another tab.
const seen = new Map<string, string>();
const stored = (userId: string, groupId: string) => JSON.stringify(readAll(userId)[groupId] ?? null);
/** Notes that this page's composer shows the chat's stored draft as it is now. */
export function markDraftSeen(userId: string, groupId: string) { seen.set(chat(userId, groupId), stored(userId, groupId)); }
/** The identity of the chat's draft as this page's composer shows it (see Draft.sendId). */
export function shownSendId(userId: string, groupId: string): string | undefined {
  const last = seen.get(chat(userId, groupId));
  return last ? (JSON.parse(last) as Draft | null)?.sendId : undefined;
}
/** Whether another tab has changed the chat's draft since this page last saw it. */
export function draftChangedElsewhere(userId: string, groupId: string) {
  const last = seen.get(chat(userId, groupId));
  return last !== undefined && last !== stored(userId, groupId);
}
/** Calls listener when another tab changes this chat's draft. Returns the unsubscribe. */
export function onDraftChangedElsewhere(userId: string, groupId: string, listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onStorage = (e: StorageEvent) => {
    if ((e.key === null || e.key === key(userId)) && draftChangedElsewhere(userId, groupId)) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}
/** Every chat this account has a draft or attachments for. */
export function draftChats(userId: string): string[] {
  const own = [...session.keys()].filter(k => k.startsWith(userId + '\n')).map(k => k.slice(userId.length + 1));
  return [...new Set([...Object.keys(readAll(userId)), ...own])];
}

function notify() { for (const listener of [...listeners]) listener(); }

/** One chat's draft, or null. */
export function readDraft(userId: string, groupId: string): Draft | null {
  return readAll(userId)[groupId] ?? null;
}

/** Saves (or, when empty, removes) one chat's draft. The unconfirmed-send marker is kept
 * unless `pending` is given: only markPending() and discardDraft() remove it. The identity is
 * kept while the content stays the same, unless a new `sendId` is given. */
export function writeDraft(userId: string, groupId: string,
  draft: Omit<Draft, 'updated' | 'pending' | 'sendId'> & { pending?: string; sendId?: string } | null) {
  const all = readAll(userId), previous = all[groupId];
  const merged = draft && 'pending' in draft ? draft : { text: '', ...draft, pending: previous?.pending };
  const next = clean({ ...merged, sendId: undefined, updated: Date.now() });
  if (!next) {
    if (!previous) { markDraftSeen(userId, groupId); return; }
    delete all[groupId];
  } else {
    const same = !!previous && sameContent(previous, next);
    next.sendId = merged.sendId ?? (same ? previous.sendId : undefined) ?? newClientId();
    if (same && previous.pending === next.pending && previous.sendId === next.sendId) { markDraftSeen(userId, groupId); return; }
    all[groupId] = next;
  }
  writeAll(userId, all);
  markDraftSeen(userId, groupId);
}

/** Records, before a send leaves the browser, the client id whose outcome would be unknown
 * if the page closed now; null once the outcome is known. A reload then restores the
 * uncertain state instead of a draft that could be sent twice. `sendId` gives the draft a new identity. */
export function markPending(userId: string, groupId: string, clientId: string | null, sendId?: string) {
  const previous = readDraft(userId, groupId);
  writeDraft(userId, groupId, { text: previous?.text ?? '', replyId: previous?.replyId, mentions: previous?.mentions, files: previous?.files, pending: clientId ?? undefined, sendId });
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
  // Sends still running are forgotten too: they settle without writing anything back (see settleSend).
  for (const map of [session, flights, seen]) for (const k of [...map.keys()]) if (!userId || k.startsWith(userId + '\n')) map.delete(k);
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

/** One message of a send: its client id, what it carries ('text', 'voice', a tray key, or '' when
 * unknown after a reload), whether the text and reply go with it (and that text), and its file's
 * name and size. */
export type SendPart = { clientId: string; part: string; carriesText: boolean; text?: string; file?: DraftFile };
/** 'refused': the server refused this request because its identity belongs to another payload
 * (another tab's send of the same draft): nothing of it was sent, and the identity's own outcome
 * is that send's to settle. */
export type SendOutcome = 'sent' | 'not_sent' | 'unknown' | 'refused';
/** The shape the composer keeps in the session for a chat (see keepAttachments). */
export type KeptSend = { items: { key: string }[]; voice: unknown; uncertain?: SendPart; note?: string };
type SettleListener = (part: SendPart, outcome: SendOutcome, note?: string) => void;

const flights = new Map<string, SendPart>(), settleListeners = new Map<string, Set<SettleListener>>();
const chat = (userId: string | undefined, groupId: string) => (userId ?? '') + '\n' + groupId;

/** A request is about to leave the browser. Until settleSend(), the chat cannot send again
 * (whichever composer is mounted for it), and a reload finds it as uncertain. Returns false,
 * and changes nothing, when another tab is sending from this chat or has changed the draft.
 * localStorage gives no atomic check-and-set across tabs, so two tabs can both pass this: what
 * keeps the draft one message is that both send it with its identity (Draft.sendId), which the
 * server submits once. */
export function beginSend(userId: string | undefined, groupId: string, part: SendPart): boolean {
  const other = userId ? readDraft(userId, groupId)?.pending : undefined;
  if (other || userId && part.carriesText && draftChangedElsewhere(userId, groupId)) return false;
  flights.set(chat(userId, groupId), part);
  if (userId) markPending(userId, groupId, part.clientId);
  return true;
}

/** Gives the chat's draft a new identity (see Draft.sendId), e.g. for a payload only this tab holds. */
export function renewSendId(userId: string, groupId: string, sendId: string) {
  const draft = readDraft(userId, groupId);
  if (draft) writeDraft(userId, groupId, { text: draft.text, replyId: draft.replyId, mentions: draft.mentions, files: draft.files, sendId });
}

/** The send still waiting for its answer in this chat, if any. */
export function sendInFlight(userId: string | undefined, groupId: string): SendPart | null {
  return flights.get(chat(userId, groupId)) ?? null;
}

/** The outcome of one message is known (or known to be unknown). The stored draft and the
 * attachments kept for the chat change here, whether or not a composer is still mounted;
 * a mounted composer follows the same transition through onSendSettled(). */
export function settleSend(userId: string | undefined, groupId: string, part: SendPart, outcome: SendOutcome, note?: string) {
  const k = chat(userId, groupId);
  if (flights.get(k)?.clientId === part.clientId) flights.delete(k);
  const previous = userId ? readDraft(userId, groupId) : null;
  // Every send in flight or unsure is marked in the stored draft; none means the account signed out.
  if (userId && previous) {
    // Without a copy of what was sent, only the draft still marked with this send is known to be it.
    const own = previous.pending === part.clientId;
    let files = previous?.files ?? [];
    if (outcome === 'sent') {
      const at = part.file ? files.findIndex(f => f.name === part.file!.name && f.size === part.file!.size) : -1;
      if (at >= 0) files = files.filter((_, i) => i !== at);
      if (!part.part && own) files = []; // After a reload nobody knows which file it was: the names to attach again go too.
    }
    // Only the draft that was sent leaves: the same words written again since, or a draft changed
    // while the send was pending (which keeps the mark but has another identity), are another message.
    // This holds for a send restored after a reload too, which knows only its id.
    const sentText = outcome === 'sent' && part.carriesText && previous.sendId === part.clientId;
    if (outcome !== 'refused') writeDraft(userId, groupId, {
      text: sentText ? '' : previous?.text ?? '', replyId: sentText ? undefined : previous?.replyId,
      mentions: sentText ? undefined : previous?.mentions, files,
      pending: outcome === 'unknown' ? part.clientId : own ? undefined : previous.pending,
      // A confirmed identity is never offered again.
      sendId: outcome === 'sent' && previous.sendId === part.clientId ? newClientId() : undefined,
    });
    // An unknown outcome is kept with what it carried, so coming back offers the explicit resend for that part.
    const kept = session.get(k) as KeptSend | undefined ?? (outcome === 'unknown' ? { items: [], voice: null } : undefined);
    if (kept) {
      const same = kept.uncertain?.clientId === part.clientId;
      const next: KeptSend = {
        items: outcome === 'sent' ? kept.items.filter(i => i.key !== part.part) : kept.items,
        voice: outcome === 'sent' && part.part === 'voice' ? null : kept.voice,
        uncertain: outcome === 'unknown' ? part : same ? undefined : kept.uncertain,
        note: note ?? kept.note,
      };
      if (next.items.length || next.voice || next.uncertain || next.note) session.set(k, next); else session.delete(k);
    }
  }
  for (const listener of [...settleListeners.get(k) ?? []]) listener(part, outcome, note);
}

/** A note for the chat's composer, e.g. that a queue stopped when the child left the chat. */
export function noteSend(userId: string | undefined, groupId: string, note: string) {
  const k = chat(userId, groupId), kept = session.get(k) as KeptSend | undefined;
  if (kept) session.set(k, { ...kept, note });
}

/** Calls listener when a send in this chat settles. Returns the unsubscribe. */
export function onSendSettled(userId: string | undefined, groupId: string, listener: SettleListener): () => void {
  const k = chat(userId, groupId), set = settleListeners.get(k) ?? new Set();
  set.add(listener); settleListeners.set(k, set);
  return () => { set.delete(listener); if (!set.size) settleListeners.delete(k); };
}
export function takeAttachments<T>(userId: string, groupId: string): T | null {
  return (session.get(userId + '\n' + groupId) as T | undefined) ?? null;
}
