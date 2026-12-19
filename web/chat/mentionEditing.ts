/** Mentions in the composer (docs/DESIGN.md §5.3): `@name` ranges of a plain text box, each
 * tied to an opaque member token from the server. A mention is one atomic token: an edit that
 * touches it removes all of it, and the caret never rests inside one. Pure, so it is tested
 * without a browser. */

export type DraftMention = { token: string; name: string; start: number; length: number };
/** A member the server offers for mentions: a token and a display name, never a number. */
export type Member = { token: string; name: string };

/** At most this many suggestions are shown. */
export const SUGGESTIONS = 5;
const TOKEN = /^[A-Za-z0-9_-]{22}$/;

/** The mentions that still read `@name` in `text`, in order and without overlap. */
export function fitDraftMentions(text: string, mentions: readonly DraftMention[] | undefined): DraftMention[] {
  const out: DraftMention[] = [];
  let end = 0;
  for (const m of [...(mentions ?? [])].sort((a, b) => a.start - b.start)) {
    if (!m || typeof m.token !== 'string' || !TOKEN.test(m.token) || typeof m.name !== 'string') continue;
    if (!Number.isSafeInteger(m.start) || m.start < end || m.length !== m.name.length + 1) continue;
    if (text.slice(m.start, m.start + m.length) !== '@' + m.name) continue;
    out.push({ token: m.token, name: m.name, start: m.start, length: m.length });
    end = m.start + m.length;
  }
  return out;
}

/** Applies a change of the text box (`before` → `after`) to the mentions. A change that touches a
 * mention takes the whole mention with it; the others move with the text. `caret` is where the
 * caret belongs when the text differs from `after` (a mention was removed whole). */
export function editText(before: string, after: string, mentions: readonly DraftMention[]) {
  const max = Math.min(before.length, after.length);
  let p = 0;
  while (p < max && before[p] === after[p]) p++;
  let tail = 0;
  while (tail < max - p && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  const oldEnd = before.length - tail, inserted = after.slice(p, after.length - tail);
  const touched = mentions.filter((m) => {
    const end = m.start + m.length;
    return p < oldEnd ? m.start < oldEnd && end > p : m.start < p && p < end;
  });
  const from = Math.min(p, ...touched.map((m) => m.start));
  const to = Math.max(oldEnd, ...touched.map((m) => m.start + m.length));
  const text = before.slice(0, from) + inserted + before.slice(to);
  const delta = inserted.length - (to - from);
  const kept = mentions.filter((m) => !touched.includes(m)).map((m) => (m.start >= to ? { ...m, start: m.start + delta } : m));
  return { text, mentions: kept, caret: from + inserted.length };
}

/** Where a caret inside a mention belongs: after it. */
export function snapCaret(caret: number, mentions: readonly DraftMention[]) {
  const inside = mentions.find((m) => caret > m.start && caret < m.start + m.length);
  return inside ? inside.start + inside.length : caret;
}

/** The `@query` being typed right before the caret, if any (not inside an existing mention). */
export function mentionQuery(text: string, caret: number, mentions: readonly DraftMention[]): { start: number; query: string } | null {
  const typed = /(^|[\s([{"'«])@([^\s@]{0,32})$/u.exec(text.slice(0, caret));
  if (!typed) return null;
  const start = caret - typed[2].length - 1;
  if (mentions.some((m) => start >= m.start && start < m.start + m.length)) return null;
  return { start, query: typed[2] };
}

/** Members whose name matches the query: names starting with it first, then names containing it. */
export function matchMembers(members: readonly Member[], query: string, limit = SUGGESTIONS): Member[] {
  const q = query.toLocaleLowerCase();
  const scored = members.flatMap((m) => {
    const name = m.name.toLocaleLowerCase();
    const at = q ? name.indexOf(q) : 0;
    if (at < 0) return [];
    const word = at === 0 ? 0 : /\s/u.test(name[at - 1]) ? 1 : 2;
    return [{ m, word }];
  });
  return scored.sort((a, b) => a.word - b.word || a.m.name.localeCompare(b.m.name)).slice(0, limit).map((x) => x.m);
}

/** Replaces the typed `@query` (from `start` to the caret) with the member's mention and a space. */
export function insertMention(text: string, mentions: readonly DraftMention[], start: number, caret: number, member: Member) {
  const shown = '@' + member.name + ' ';
  const delta = shown.length - (caret - start);
  const moved = mentions.map((m) => (m.start >= caret ? { ...m, start: m.start + delta } : m));
  const added: DraftMention = { token: member.token, name: member.name, start, length: member.name.length + 1 };
  return {
    text: text.slice(0, start) + shown + text.slice(caret),
    mentions: [...moved, added].sort((a, b) => a.start - b.start),
    caret: start + shown.length,
  };
}

/** What the server receives: the text as it stores it (trimmed) and each mention as token and range. */
export function mentionPayload(text: string, mentions: readonly DraftMention[] | undefined) {
  const lead = text.length - text.trimStart().length, trimmed = text.trim();
  const fitted = fitDraftMentions(text, mentions).flatMap((m) => {
    const start = m.start - lead;
    return start >= 0 && start + m.length <= trimmed.length ? [{ token: m.token, start, length: m.length }] : [];
  });
  return { text: trimmed, mentions: fitted };
}
