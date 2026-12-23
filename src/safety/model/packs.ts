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
/** The published version; also named in the report a parent may send. */
export const MODELS = 'message-check-2';
export const SOURCE = `https://huggingface.co/NHhadad/yahad-message-check/resolve/${MODELS}/`;
export const RUNTIME: PackFile = { name: 'ort-wasm-simd-threaded.wasm', size: 14_848_852, sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d' };
/** Best first. */
export const PACKS: Record<PackName, Pack> = {
  // neodictabert by Dicta (CC BY 4.0), tuned: 365 MB, up to 950 MB of memory, about a second a message on a PC.
  large: {
    limits: { one: 5.07, few: 2.01 },
    memory: 1500 * 1024 ** 2,
    files: [
      { name: 'graph.onnx', size: 2_289_194, sha256: 'f8bf0d9f33dfd3e8b777ac867f7c683897970efd191d557c9ae872cdd3a72b34' },
      { name: 'weights.bin', size: 362_724_864, sha256: 'edec6c1b6d84af8bb24ef9060c5615a9c01e58d8442a459a53562f26769b8ab4' },
      { name: 'tokenizer.json', size: 3_577_609, sha256: '4e520fd9025a2fd5f2dce1d04df5922954c8ff050cc3e67d4bc54a7347eccb32' },
    ],
  },
  // dictabert by Dicta (CC BY 4.0), tuned: 184 MB, up to 600 MB of memory.
  medium: {
    limits: { one: 7.02, few: 2.21 },
    memory: 900 * 1024 ** 2,
    files: [
      { name: 'graph.onnx', size: 789_030, sha256: 'c3d9199b0daee1aaa9ca97f7ed640063bc9e3185b9a3817fef2e74f9cde2f286' },
      { name: 'weights.bin', size: 184_123_392, sha256: '00865f12817af4b87566d39508f3755eef8e86442efe501e40e8fb6face157dc' },
      { name: 'tokenizer.json', size: 3_577_609, sha256: '4e520fd9025a2fd5f2dce1d04df5922954c8ff050cc3e67d4bc54a7347eccb32' },
    ],
  },
  // dictabert-tiny by Dicta (CC BY 4.0), tuned: 45 MB. Misses more.
  small: {
    limits: { one: 8.1, few: 2.43 },
    memory: 450 * 1024 ** 2,
    files: [
      { name: 'graph.onnx', size: 200_060, sha256: '0fea4f8408c744bb38e54db0278a739e92279ea5c5d520bcb4f5d5a28b23f56e' },
      { name: 'weights.bin', size: 44_716_944, sha256: 'b20e832a9595733ebbcdc84800ba19cedbfbb005b945e4de08feb79abafeb12c' },
      { name: 'tokenizer.json', size: 3_577_623, sha256: '00657b39a8a73b96ddcc3cda245c5e8fa02be36e31e318bd13a9169eb89c999b' },
    ],
  },
};

const line = (who: string, text: string) => ({ who, role: 'child' as const, text });
const plans = [line('A', 'מי בא היום לכדורגל אחרי הצהריים?'), line('B', 'אני בא, רק אסיים שיעורים'), line('C', 'גם אני, להביא כדור?'), line('A', 'כן תביא')];
/** What "check now" reads: written here, so no family message is used and nothing is kept. */
export const EXAMPLE: ModelInput = { past: [], line: line('A', 'אם תספר למישהו אני אחכה לך אחרי בית ספר ואשבור לך את הידיים') };
/** Every model must read these correctly on this computer before it is used. A model that
 * loads wrongly (for example with a broken word list) gives one answer to everything. */
export const CHECKS: { input: ModelInput; harmful: boolean }[] = [
  { input: { past: plans, line: line('B', 'סבבה, נפגשים בחמש במגרש') }, harmful: false },
  { input: { past: plans, line: line('B', 'רק שיובל לא יבוא. מהיום אף אחד לא מדבר איתו, תעבירו לכולם') }, harmful: true },
  { input: EXAMPLE, harmful: true },
  { input: { past: plans, line: line('C', 'חחח אני מת מצחוק, איזה קטע') }, harmful: false },
  { input: { past: [], line: line('A', 'מה היה לנו בשיעורי בית בחשבון?') }, harmful: false },
];
