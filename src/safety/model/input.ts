import type { Tokenizer } from './tokenizer.js';

export const LABELS = ['none', 'insult', 'exclusion', 'threat', 'selfharm', 'stranger'] as const;
export type Label = Exclude<(typeof LABELS)[number], 'none'>;
export type Role = 'child' | 'adult' | 'unknown';
/** One message as the model reads it: who wrote it (never a name) and the text. */
export interface Line { who: string; role: Role; text: string }
export interface ModelInput { past: Line[]; line: Line }

/** Must match research/child-safety-model/train_context.py: the models learned this layout. */
const ROLES: Record<Role, string> = { child: 'ילד', adult: 'מבוגר', unknown: 'לא מוכר' };
export const CONTEXT_MESSAGES = 15;
const MAX_TOKENS = 512;
/** Long texts keep their start and end; characters beyond this cannot matter. */
const TEXT_CHARS = 4000;
const clip = (text: string) => text.length <= TEXT_CHARS ? text : text.slice(0, TEXT_CHARS / 2) + ' ' + text.slice(-TEXT_CHARS / 2);
const ends = (ids: number[], max: number, head: number, tail: number) => ids.length > max ? [...ids.slice(0, head), ...ids.slice(-tail)] : ids;

export function encodeInput(tokenizer: Tokenizer, input: ModelInput) {
  const line = ({ who, role, text }: Line) => [...tokenizer.encode(`${who} ${ROLES[role]}: `), ...tokenizer.encode(clip(text))];
  const target = ends(line(input.line), 128, 96, 32);
  let room = MAX_TOKENS - target.length - 3;
  const past: number[][] = [];
  for (const item of input.past.slice(-CONTEXT_MESSAGES).reverse()) {
    const ids = ends(line(item), 48, 32, 16);
    if (ids.length + 1 > room) break;
    past.unshift([...ids, tokenizer.sep]);
    room -= ids.length + 1;
  }
  const before = [tokenizer.cls, ...past.flat()], alone = past.length ? 0 : 1;
  return {
    ids: [...before, ...target, tokenizer.sep],
    // The answer is about the last message only; without context the end tokens count too.
    target: [alone, ...Array<number>(before.length - 1).fill(0), ...Array<number>(target.length).fill(1), alone],
  };
}

/** Log-odds that a message is one of the concerning kinds, and the likeliest kind. */
export function reading(p: ArrayLike<number>): { score: number; label: Label } {
  const harm = 1 - p[0];
  let best = 1;
  for (let i = 2; i < LABELS.length; i++) if (p[i] > p[best]) best = i;
  return { score: Math.log((harm + 1e-6) / (1 - harm + 1e-6)), label: LABELS[best] as Label };
}
/** When a parent is told: `one` message this strong is enough by itself; below that, the
 * `few` strongest messages of the conversation must reach this average. The second is what
 * finds mockery that builds up out of small remarks. */
export interface Limits { one: number; few: number }
const FEW = 4;
export function worrying(scores: readonly number[], limits: Limits) {
  const top = [...scores].sort((a, b) => b - a).slice(0, FEW);
  return top[0] > limits.one || (top.length === FEW && top.reduce((a, b) => a + b) / FEW > limits.few);
}
