import type { Mention } from './connectors/types.js';

const MAX_MENTIONS = 64;
/** How a mentioned account with no usable name reads: the neutral word an unnamed sender gets. */
export const unnamedMention = 'משתתף/ת';
/** WhatsApp's wire form of a mention: `@` and the account's user part, a phone number or a LID
 * (at least 6 digits; shorter runs name no account). */
const wireToken = /@[0-9]{6,32}(?![0-9])/g;
/** The text still holds a mention in wire form, which would show a number. */
export const hasWireMention = (text: string) => text.search(wireToken) >= 0;
/** A message that names accounts, now or as it was sent or received. Its forwarded copy would
 * drop the mention list but keep the text, which then shows `@<number>` to its readers. */
export const carriesMentions = (m: { text: string; mentions?: Mention[]; mentioned?: true }) =>
  !!m.mentioned || !!m.mentions?.length || hasWireMention(m.text);
/** What any client is shown: each wire-form mention outside the resolved ranges reads
 * `@<unnamedMention>` and becomes a range like the others, so no number ever shows. This covers
 * rows stored before unresolved mentions were named at ingest, and edits the provider reports
 * as plain text. Resolved ranges move with the text before them. */
export function neutralMentions(text: string, mentions?: Mention[]): { text: string; mentions?: Mention[] } {
  if (!hasWireMention(text)) return { text, mentions };
  const ranges = mentions ?? [], out: Mention[] = [];
  let shown = '', last = 0, next = 0;
  const keep = (upTo: number) => {
    for (; next < ranges.length && ranges[next].start < upTo; next++)
      out.push({ ...ranges[next], start: ranges[next].start - last + shown.length });
  };
  for (const match of text.matchAll(wireToken)) {
    const at = match.index;
    if (ranges.some((m) => at >= m.start && at < m.start + m.length)) continue;
    keep(at);
    shown += text.slice(last, at);
    out.push({ start: shown.length, length: unnamedMention.length + 1, name: unnamedMention });
    shown += '@' + unnamedMention;
    last = at + match[0].length;
  }
  keep(Infinity);
  return { text: shown + text.slice(last), mentions: out.length ? out : undefined };
}
/** The shape of an opaque member reference (see server mention tokens). */
export const mentionToken = /^[A-Za-z0-9_-]{22}$/;

/** The ranges that still read `@name` in `text`, in order and without overlap. Anything
 * else (a range an edit moved, cut or replaced, or malformed provider data) is dropped,
 * so a client can trust every published range without checking it again. */
export function fitMentions(text: string, mentions: unknown): Mention[] | undefined {
  if (!Array.isArray(mentions) || !mentions.length || !text) return undefined;
  const fitted: Mention[] = [];
  let end = 0;
  for (const item of mentions.slice(0, MAX_MENTIONS * 4)) {
    if (!item || typeof item !== 'object') continue;
    const { start, length, name, self, token } = item as Partial<Mention>;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(length) || typeof name !== 'string') continue;
    if (start! < end || length! < 2 || length! > 81 || name.length !== length! - 1) continue;
    if (start! + length! > text.length || text.slice(start!, start! + length!) !== '@' + name) continue;
    fitted.push({ start: start!, length: length!, name, ...(self === true ? { self } : {}),
      ...(typeof token === 'string' && mentionToken.test(token) ? { token } : {}) });
    end = start! + length!;
    if (fitted.length >= MAX_MENTIONS) break;
  }
  return fitted.length ? fitted : undefined;
}
