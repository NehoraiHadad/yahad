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
export type PackName = 'large' | 'small';
/** The published version; also named in the report a parent may send. */
export const MODELS = 'message-check-3';
export const SOURCE = `https://huggingface.co/NHhadad/yahad-message-check/resolve/${MODELS}/`;
export const RUNTIME: PackFile = { name: 'ort-wasm-simd-threaded.wasm', size: 14_848_852, sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d' };
/** Best first. */
export const PACKS: Record<PackName, Pack> = {
  // neodictabert by Dicta (CC BY 4.0), tuned: 365 MB; 960 MB of memory while loading (1,300 in the Windows bundle), then 750.
  large: {
    limits: { one: 4.8, few: 1.5 },
    memory: 1100 * 1024 ** 2,
    files: [
      { name: 'graph.onnx', size: 2_289_194, sha256: '6bfd20f9623567e64a73810343d8c28c332d589fd4ff6c278208ed980fa31aa4' },
      { name: 'weights.bin', size: 362_724_864, sha256: 'b13eef46e055a0999fcbcead31f62b20d39bf6b2d9ad19faa651a699e220e296' },
      { name: 'tokenizer.json', size: 3_577_609, sha256: '4e520fd9025a2fd5f2dce1d04df5922954c8ff050cc3e67d4bc54a7347eccb32' },
    ],
  },
  // dictabert-tiny by Dicta (CC BY 4.0), tuned: 45 MB, for a weak computer. Misses more.
  small: {
    limits: { one: 6.65, few: 3 },
    memory: 450 * 1024 ** 2,
    files: [
      { name: 'graph.onnx', size: 200_060, sha256: '249490ceff02036afb1dbe212b2c426af7140f7de287e1c8efb239b558435bd2' },
      { name: 'weights.bin', size: 44_716_944, sha256: 'e27d6b9de34d9ab799279f2242cc02b3533f771ea53cb0d2e07b4d5eafe6a7a0' },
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
