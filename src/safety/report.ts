import { appVersion } from '../diagnostics.js';
import type { Store } from '../store.js';
import type { LABELS } from './model/input.js';
import { MODELS, type PackName } from './model/packs.js';

/** What a parent may answer: a kind of harm, or that there was nothing. */
export type Answer = (typeof LABELS)[number];
export const REPORT_DAYS = 30;
/** One line of the report: what the check said, what the parent said, how sure the check was. */
interface Line { told: Answer; answer: Answer | 'unanswered'; score: number | null; also: boolean }

/** Never an exact count of a family's messages. */
export function about(n: number) {
  for (const limit of [0, 100, 500, 2000, 10_000]) if (n <= limit) return limit ? `up to ${limit}` : '0';
  return 'over 10000';
}
/** The text a parent may choose to send. Kinds and numbers only: no text, name, chat, person,
 * date, time or id can enter it, because nothing of that kind is passed in. */
export function reportText(input: { pack?: PackName; checked: number; lines: Line[] }) {
  const counts = new Map<string, number>();
  for (const { told, answer, score, also } of input.lines) {
    const line = `told=${told} parent=${answer}` + (score === null ? '' : ` score=${Math.max(-14, Math.min(14, Math.round(score)))}`) + (also ? ' chat-alerted' : '');
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  const rows = [...counts].sort(([a], [b]) => a < b ? -1 : 1), shown = rows.slice(0, 40);
  return [`yahad message check report 1`, `app ${appVersion()}`, `models ${MODELS} ${input.pack ?? 'none'}`, `days ${REPORT_DAYS}`, `messages checked ${about(input.checked)}`,
    ...shown.map(([line, n]) => `${line} x${n}`), ...(rows.length > shown.length ? [`more ${rows.length - shown.length}`] : [])].join('\n');
}
export function report(store: Store, f: string, pack: PackName | undefined, now = Date.now()) {
  const from = now - REPORT_DAYS * 86_400_000, lines: Line[] = [];
  for (const { label, answer, score } of store.safety.modelSince(f, from)) if (label) lines.push({ told: label, answer: answer ?? 'unanswered', score: score ?? null, also: false });
  for (const { answer, score, also } of store.safety.missedSince(f, from)) lines.push({ told: 'none', answer, score, also });
  return { text: reportText({ pack, checked: store.safety.checkedSince(f, from), lines }), answers: lines.filter(line => line.answer !== 'unanswered').length };
}
