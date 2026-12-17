import type { Detection, DetectionInput, SafetyDetector } from './types.js';
import { SAFETY_LIMITS } from './types.js';

/** Optional, language-specific single-letter prefixes. A prefix applies only when the word
 * it is attached to is written in the same script. Hebrew is one parameter set; the matcher
 * itself assumes no language or direction. */
export interface LanguageParameters {
  readonly name: string;
  readonly prefixes: ReadonlySet<string>;
  readonly script: RegExp;
}
export const HEBREW: LanguageParameters = Object.freeze({
  name: 'he',
  // ו ה ב כ ל מ ש: conjunction, article and the one-letter prepositions/relative.
  prefixes: new Set(['ו', 'ה', 'ב', 'כ', 'ל', 'מ', 'ש']),
  script: /^\p{Script=Hebrew}/u,
});
export const DEFAULT_LANGUAGES: readonly LanguageParameters[] = [HEBREW];

const MARKS = /\p{M}+/gu;
const APOSTROPHES = /['\u2018\u2019\u02BC\u05F3`\u00B4]/g;
const QUOTES = /["\u201C\u201D\u05F4]/g;
const TOKEN = /[\p{L}\p{N}]+(?:['"][\p{L}\p{N}]+)*/gu;

/** NFKC, case folding (with the full folds lowercasing misses), combining marks removed. */
export function foldText(value: string) {
  return value.normalize('NFKC').toLowerCase().replaceAll('ß', 'ss').replaceAll('ς', 'σ')
    .normalize('NFKD').replace(MARKS, '').normalize('NFKC')
    .replace(APOSTROPHES, "'").replace(QUOTES, '"');
}
/** Whole words of `value` after folding: runs of letters and digits, with an apostrophe or
 * gershayim allowed between letters (don't, צה"ל). Everything else separates words. */
export function wordTokens(value: string): string[] {
  return foldText(value).match(TOKEN) ?? [];
}
const codePoints = (value: string) => [...value].length;

/** Normalizes one entry of a parent's list, or explains why it is refused. */
export function parseWord(value: string): { word: string; key: string } | undefined {
  const word = value.normalize('NFC').trim().replace(/\s+/g, ' ');
  if (codePoints(word) < SAFETY_LIMITS.wordMin || codePoints(word) > SAFETY_LIMITS.wordMax) return;
  if (/[\p{Cc}\p{Cf}]/u.test(word.replace(/[\u200c\u200d]/g, ''))) return;
  const tokens = wordTokens(word);
  if (!tokens.length || tokens.join(' ').length < 2) return;
  return { word, key: tokens.join(' ') };
}

/** Whole-word matcher for one parent's list. Lookups are by token, so cost grows with the
 * message, not with the list. */
export class Lexicon {
  private byFirst = new Map<string, { rest: string[]; word: string }[]>();
  constructor(words: readonly string[], private languages: readonly LanguageParameters[] = DEFAULT_LANGUAGES) {
    const seen = new Set<string>();
    for (const entry of words) {
      const parsed = parseWord(entry);
      if (!parsed || seen.has(parsed.key)) continue;
      seen.add(parsed.key);
      const [first, ...rest] = parsed.key.split(' ');
      const list = this.byFirst.get(first) ?? [];
      list.push({ rest, word: parsed.word });
      this.byFirst.set(first, list);
    }
  }
  get size() { return this.byFirst.size; }
  /** The list entries found in `text`, in list order of first appearance. */
  match(text: string): string[] {
    if (!this.byFirst.size || !text) return [];
    const tokens = wordTokens(text.slice(0, SAFETY_LIMITS.textChars));
    const found = new Set<string>();
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      const heads = [token];
      for (const language of this.languages) {
        const first = token[0], stem = token.slice(1);
        if (language.prefixes.has(first) && codePoints(stem) >= 1 && language.script.test(stem)) heads.push(stem);
      }
      for (const head of heads)
        for (const candidate of this.byFirst.get(head) ?? [])
          if (candidate.rest.every((part, j) => tokens[i + 1 + j] === part)) found.add(candidate.word);
    }
    return [...found];
  }
}

/** The parent's word list as a detector. Lexicons are cached per child and list. */
export class WordListDetector implements SafetyDetector {
  readonly kind = 'word' as const;
  private cache = new Map<string, { list: string; lexicon: Lexicon }>();
  constructor(private languages: readonly LanguageParameters[] = DEFAULT_LANGUAGES) {}
  detect(input: DetectionInput): Detection | undefined {
    const key = `${input.familyId}:${input.childId}`, list = JSON.stringify(input.settings.words);
    let entry = this.cache.get(key);
    if (!entry || entry.list !== list) {
      if (this.cache.size >= 256) this.cache.clear();
      entry = { list, lexicon: new Lexicon(input.settings.words, this.languages) };
      this.cache.set(key, entry);
    }
    const words = entry.lexicon.match(input.text);
    return words.length ? { kind: 'word', words } : undefined;
  }
}
