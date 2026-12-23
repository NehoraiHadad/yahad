import type { Limits, ModelInput } from './input.js';

/** The models a server may fetch, pinned by size and hash: anything else is refused, so the
 * download host is not trusted. How they were made and tested: research/child-safety-model. */
export interface PackFile { name: string; size: number; sha256: string }
export interface Pack {
  /** When a conversation is told to the parent. Chosen on conversations outside the final
   * test; change it only with a new model or rule. */
  limits: Limits;
  /** Free memory needed to load it, in bytes, with room left for the chats. */
  memory: number;
  files: PackFile[];
}
export type PackName = 'large' | 'medium' | 'small';
export const SOURCE = 'https://github.com/NehoraiHadad/yahad/releases/download/message-check-1/';
export const RUNTIME: PackFile = { name: 'ort-wasm-simd-threaded.wasm', size: 14_848_852, sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d' };
/** Best first. */
export const PACKS: Record<PackName, Pack> = {
  // neodictabert by Dicta (CC BY 4.0), tuned: 365 MB, up to 950 MB of memory, about a second a message on a PC.
  large: {
    limits: { one: 5.98, few: -1.17 },
    memory: 1500 * 1024 ** 2,
    files: [
      { name: 'graph.onnx', size: 2_289_194, sha256: '17fd5ce3ab759b36157ab4213d3e286738a871cc493d4fa7bd116834ebd7f448' },
      { name: 'weights.bin', size: 362_724_864, sha256: '8e77753fa4f6e97e175d979a360f1327820730e5113ebe9793598a0e95e46a93' },
      { name: 'tokenizer.json', size: 3_577_609, sha256: '4e520fd9025a2fd5f2dce1d04df5922954c8ff050cc3e67d4bc54a7347eccb32' },
    ],
  },
  // dictabert by Dicta (CC BY 4.0), tuned: 184 MB, up to 600 MB of memory.
  medium: {
    limits: { one: 8.76, few: 2.65 },
    memory: 900 * 1024 ** 2,
    files: [
      { name: 'graph.onnx', size: 373_921, sha256: 'a6b4f2222b019fad0d34ec9a53d895b2c6b0a453a8ac499b61ffe1c844ff6eac' },
      { name: 'weights.bin', size: 184_123_392, sha256: 'efc0784fc0aa1a7f0ce0a30ab43e6e8c1982ea547ca5ba073f433680cbc64537' },
      { name: 'tokenizer.json', size: 3_577_609, sha256: '4e520fd9025a2fd5f2dce1d04df5922954c8ff050cc3e67d4bc54a7347eccb32' },
    ],
  },
  // dictabert-tiny by Dicta (CC BY 4.0), tuned: 45 MB. Misses more.
  small: {
    limits: { one: 9.79, few: 4.88 },
    memory: 450 * 1024 ** 2,
    files: [
      { name: 'graph.onnx', size: 144_711, sha256: 'b46823253592fd1eda4fe5832660027f3fc47cade33256e3fadaf5b6d8f5f170' },
      { name: 'weights.bin', size: 44_716_944, sha256: '6b72074bc8fc97e5b19c920d2bfc1d98255f0bdb3d572a776c047ea9243c1df5' },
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
