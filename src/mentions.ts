import type { Mention } from './connectors/types.js';

const MAX_MENTIONS = 64;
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
