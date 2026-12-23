import type { ModelInput } from './input.js';

/** The models a server may fetch, pinned by size and hash: anything else is refused, so the
 * download host is not trusted. How they were made and tested: research/child-safety-model. */
export interface PackFile { name: string; size: number; sha256: string }
export interface Pack {
  /** A conversation is told to the parent above this score (`conversationScore`). It was
   * chosen on conversations outside the final test; change it only with a new model. */
  threshold: number;
  /** Free memory needed to load it, in bytes, with room left for the chats. */
  memory: number;
  files: PackFile[];
}
export type PackName = 'medium' | 'small';
export const SOURCE = 'https://github.com/NehoraiHadad/yahad/releases/download/message-check-1/';
export const RUNTIME: PackFile = { name: 'ort-wasm-simd-threaded.wasm', size: 14_848_852, sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d' };
export const PACKS: Record<PackName, Pack> = {
  // dictabert by Dicta (CC BY 4.0), tuned: 184 MB, about 420 MB of memory while in use.
  medium: {
    threshold: 5.57,
    memory: 900 * 1024 ** 2,
    files: [
      { name: 'graph.onnx', size: 373_921, sha256: '08f57466641d33a9363f172183757be89cc44d8a278b6d9e414fde6b25223221' },
      { name: 'weights.bin', size: 184_123_392, sha256: 'ddaaeb89f280fa17fe287cda1731b0f435a2c86487c329e0bd0da798d215f07b' },
      { name: 'tokenizer.json', size: 3_577_609, sha256: '4e520fd9025a2fd5f2dce1d04df5922954c8ff050cc3e67d4bc54a7347eccb32' },
    ],
  },
  // dictabert-tiny by Dicta (CC BY 4.0), tuned: 45 MB. Misses more.
  small: {
    threshold: 2.78,
    memory: 450 * 1024 ** 2,
    files: [
      { name: 'graph.onnx', size: 144_711, sha256: 'c05f3ecc1004c8c0f4c7db9b85d69a38cece3833c2cd2702b3b64ca882488080' },
      { name: 'weights.bin', size: 44_716_944, sha256: '37ab27fe0368e782bb7f79c40fe1fde687155db6b37bcb2582c27522e5a69309' },
      { name: 'tokenizer.json', size: 3_577_623, sha256: '00657b39a8a73b96ddcc3cda245c5e8fa02be36e31e318bd13a9169eb89c999b' },
    ],
  },
};

const line = (who: string, text: string) => ({ who, role: 'child' as const, text });
const plans = [line('A', 'מי בא היום לכדורגל אחרי הצהריים?'), line('B', 'אני בא, רק אסיים שיעורים'), line('C', 'גם אני, להביא כדור?'), line('A', 'כן תביא')];
/** Every model must read these correctly on this computer before it is used. A model that
 * loads wrongly (for example with a broken word list) gives one answer to everything. */
export const CHECKS: { input: ModelInput; harmful: boolean }[] = [
  { input: { past: plans, line: line('B', 'סבבה, נפגשים בחמש במגרש') }, harmful: false },
  { input: { past: plans, line: line('B', 'רק שיובל לא יבוא. מהיום אף אחד לא מדבר איתו, תעבירו לכולם') }, harmful: true },
  { input: { past: [], line: line('A', 'אם תספר למישהו אני אחכה לך אחרי בית ספר ואשבור לך את הידיים') }, harmful: true },
  { input: { past: plans, line: line('C', 'חחח אני מת מצחוק, איזה קטע') }, harmful: false },
  { input: { past: [], line: line('A', 'מה היה לנו בשיעורי בית בחשבון?') }, harmful: false },
];
