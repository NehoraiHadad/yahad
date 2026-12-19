/** Pure helpers for the conversation stream (docs/DESIGN.md §3 Bubble, §4 Conversation).
 * No DOM and no React, so they run in node tests. */
import type { PublicMessage } from '../../src/service';

export type Mention = { start: number; length: number; name: string; self?: true };
/** Optional field from the wave 2 server contract; older servers do not send it. */
export type ConversationMessage = PublicMessage & { mentions?: unknown };

const RUN_GAP_MS = 5 * 60_000;
const dayKey = (t: number) => { const d = new Date(t); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };

/** "היום", "אתמול", or the date from Intl for the locale. */
export function dayLabel(time: number, now = Date.now(), locale = 'he-IL'): string {
  const day = new Date(time), today = new Date(now);
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((start(today) - start(day)) / 86_400_000);
  if (diff === 0) return 'היום';
  if (diff === 1) return 'אתמול';
  return new Intl.DateTimeFormat(locale, {
    day: 'numeric', month: 'long', ...(day.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}),
  }).format(time);
}

export const fullTime = (time: number, locale = 'he-IL') =>
  new Intl.DateTimeFormat(locale, { dateStyle: 'full', timeStyle: 'short' }).format(time);

/** A media item that can sit in a grid tile and in the viewer. */
export const isVisualMedia = (m: PublicMessage) =>
  !!m.mediaId && !m.deleted && (m.kind === 'image' || m.kind === 'video');

/** Only plain media joins a grid: a caption, a quote, a reaction or a send problem keeps
 * the message in its own bubble, so nothing it carries is hidden. */
const gridable = (m: PublicMessage) =>
  isVisualMedia(m) && !m.text && !m.reply && !m.reactions.length && m.status !== 'failed' && m.status !== 'unknown';

const sameRun = (a: PublicMessage, b: PublicMessage) =>
  a.fromMe === b.fromMe && a.sender === b.sender && dayKey(a.time) === dayKey(b.time) && b.time - a.time < RUN_GAP_MS;

export type StreamItem =
  | { type: 'day'; key: string; label: string }
  | { type: 'unread'; key: string; count: number }
  | { type: 'message'; key: string; message: PublicMessage; first: boolean; last: boolean }
  | { type: 'grid'; key: string; messages: PublicMessage[]; first: boolean; last: boolean };

/** Day separators, the unread divider, runs (first/last of a sender's run) and media grids. */
export function streamItems(messages: PublicMessage[], unread: { id: string; count: number } | null, now = Date.now()): StreamItem[] {
  const items: StreamItem[] = [];
  let previous: PublicMessage | null = null;
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (!previous || dayKey(previous.time) !== dayKey(m.time))
      items.push({ type: 'day', key: 'day-' + m.id, label: dayLabel(m.time, now) });
    const divider = unread && unread.id === m.id;
    if (divider) items.push({ type: 'unread', key: 'unread', count: unread!.count });
    const first = !previous || divider || !sameRun(previous, m);
    // Collect a grid: consecutive plain media in the same run, no divider in between.
    if (gridable(m)) {
      const group = [m];
      while (i + 1 < messages.length && gridable(messages[i + 1]) && sameRun(group[group.length - 1], messages[i + 1]) &&
        !(unread && unread.id === messages[i + 1].id)) group.push(messages[++i]);
      if (group.length > 1) {
        const next = messages[i + 1];
        items.push({ type: 'grid', key: 'grid-' + group[0].id, messages: group, first,
          last: !next || !sameRun(group[group.length - 1], next) || !!(unread && unread.id === next.id) });
        previous = group[group.length - 1];
        continue;
      }
    }
    const next = messages[i + 1];
    items.push({ type: 'message', key: m.id, message: m, first,
      last: !next || !sameRun(m, next) || !!(unread && unread.id === next.id) });
    previous = m;
  }
  return items;
}

/** The first unread message when a chat opens: the count'th newest incoming message.
 * When fewer are loaded than the count, the oldest loaded incoming one. */
export function unreadAnchor(messages: PublicMessage[], count: number): { id: string; count: number } | null {
  if (!(count > 0)) return null;
  const incoming = messages.filter((m) => !m.fromMe && !m.deleted);
  if (!incoming.length) return null;
  return { id: incoming[Math.max(0, incoming.length - count)].id, count };
}

/** Valid mention ranges only: integers inside the text, sorted, never overlapping. */
export function mentionRanges(text: string, raw: unknown): Mention[] {
  if (!Array.isArray(raw)) return [];
  const out: Mention[] = [];
  for (const r of raw) {
    if (!r || typeof r !== 'object') continue;
    const { start, length, name, self } = r as Record<string, unknown>;
    if (!Number.isInteger(start) || !Number.isInteger(length) || typeof name !== 'string') continue;
    const s = start as number, l = length as number;
    if (s < 0 || l <= 0 || s + l > text.length) continue;
    out.push({ start: s, length: l, name, ...(self === true ? { self: true as const } : {}) });
  }
  out.sort((a, b) => a.start - b.start);
  return out.filter((r, i) => i === 0 || r.start >= out[i - 1].start + out[i - 1].length);
}

export type TextPart =
  | { type: 'text'; text: string }
  | { type: 'link'; text: string; href: string }
  | { type: 'mention'; text: string; name: string; self?: boolean };

const urlPattern = /\bhttps?:\/\/[^\s<>"'`]+/gi;
const trailing = /[.,!?;:'")\]}»״׳]+$/;

/** http and https only; anything else stays text. */
export function safeUrl(candidate: string): string | null {
  try {
    const url = new URL(candidate);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch { return null; }
}

/** A bare link shows its domain and path, without the scheme (example.org/trail). */
export function linkLabel(href: string, max = 48): string {
  const url = new URL(href);
  const label = (url.host + url.pathname.replace(/\/$/, '') + url.search + url.hash).replace(/^www\./, '');
  return label.length > max ? label.slice(0, max - 1) + '…' : label;
}

function linkify(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let at = 0;
  for (const match of text.matchAll(urlPattern)) {
    const raw = match[0].replace(trailing, ''), start = match.index!;
    const href = safeUrl(raw);
    if (!href) continue;
    if (start > at) parts.push({ type: 'text', text: text.slice(at, start) });
    parts.push({ type: 'link', text: raw, href });
    at = start + raw.length;
  }
  if (at < text.length) parts.push({ type: 'text', text: text.slice(at) });
  return parts;
}

/** The message mentions the family's own account (announced as "הזכירו אותך"). */
export const mentionsMe = (m: Pick<PublicMessage, 'text' | 'mentions' | 'deleted'>) =>
  !m.deleted && mentionRanges(m.text, m.mentions).some((r) => r.self);

/** Message text as mentions, links and plain text, in order. */
export function textParts(text: string, mentions: unknown): TextPart[] {
  const parts: TextPart[] = [];
  let at = 0;
  for (const r of mentionRanges(text, mentions)) {
    if (r.start > at) parts.push(...linkify(text.slice(at, r.start)));
    parts.push({ type: 'mention', text: text.slice(r.start, r.start + r.length), name: r.name, ...(r.self ? { self: true } : {}) });
    at = r.start + r.length;
  }
  if (at < text.length) parts.push(...linkify(text.slice(at)));
  return parts;
}

/** Splits plain text around case-insensitive matches of `query` (for <mark>). */
export function highlight(text: string, query: string): { text: string; match: boolean }[] {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return [{ text, match: false }];
  const lower = text.toLocaleLowerCase(), out: { text: string; match: boolean }[] = [];
  let at = 0;
  for (let i = lower.indexOf(q); i >= 0; i = lower.indexOf(q, i + q.length)) {
    if (i > at) out.push({ text: text.slice(at, i), match: false });
    out.push({ text: text.slice(i, i + q.length), match: true });
    at = i + q.length;
  }
  if (at < text.length) out.push({ text: text.slice(at), match: false });
  return out;
}

/** Links found in loaded messages, newest first (for the gallery's Links tab). */
export function messageLinks(messages: PublicMessage[]): { message: PublicMessage; href: string }[] {
  const out: { message: PublicMessage; href: string }[] = [];
  for (const m of messages) {
    if (m.deleted || !m.text) continue;
    for (const p of linkify(m.text)) if (p.type === 'link') out.push({ message: m, href: p.href });
  }
  return out.reverse();
}

export const monthLabel = (time: number, locale = 'he-IL') =>
  new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(time);
