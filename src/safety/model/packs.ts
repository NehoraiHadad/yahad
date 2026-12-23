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
export const MODELS = 'message-check-1';
export const SOURCE = `https://huggingface.co/NHhadad/yahad-message-check/resolve/${MODELS}/`;
export const RUNTIME: PackFile = { name: 'ort-wasm-simd-threaded.wasm', size: 14_848_852, sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d' };
/** Best first. */
export const PACKS: Record<PackName, Pack> = {
  // neodictabert by Dicta (CC BY 4.0), tuned: 365 MB, up to 950 MB of memory, about a second a message on a PC.
  large: {
    limits: { one: 4.63, few: -0.27 },
    memory: 1500 * 1024 ** 2,
    files: [
      { name: 'graph.onnx', size: 2_289_194, sha256: '2d676ae1c31e0fac46951ee5e303a511d926e11c6c39df742234e623840925fb' },
      { name: 'weights.bin', size: 362_724_864, sha256: 'c4d121acf4c089835f6eb1485ce9c0acc457c84b64960921cc1e8ea424085e71' },
      { name: 'tokenizer.json', size: 3_577_609, sha256: '4e520fd9025a2fd5f2dce1d04df5922954c8ff050cc3e67d4bc54a7347eccb32' },
    ],
  },
  // dictabert by Dicta (CC BY 4.0), tuned: 184 MB, up to 600 MB of memory.
  medium: {
    limits: { one: 8.46, few: 3.67 },
    memory: 900 * 1024 ** 2,
    files: [
      { name: 'graph.onnx', size: 789_030, sha256: 'f0b3c4f6e8c1ebe14e7870f7ec02c5f77413ec447cd6095711fa8bc5c767ad65' },
      { name: 'weights.bin', size: 184_123_392, sha256: 'e4fea425164d77cece7d9f5723fdff794ae1049818b07fcfc06675a38221c55e' },
      { name: 'tokenizer.json', size: 3_577_609, sha256: '4e520fd9025a2fd5f2dce1d04df5922954c8ff050cc3e67d4bc54a7347eccb32' },
    ],
  },
  // dictabert-tiny by Dicta (CC BY 4.0), tuned: 45 MB. Misses more.
  small: {
    limits: { one: 9.17, few: 4.67 },
    memory: 450 * 1024 ** 2,
    files: [
      { name: 'graph.onnx', size: 144_711, sha256: 'ca36c5eda53b65b42109f9d07396cd23cba444835703e820d47d92c530919c63' },
      { name: 'weights.bin', size: 44_716_944, sha256: 'e7504c2a2ab3de1e8ac88bb3d56e0a795e6e82b67c2a9bec3e436085ccf71bf9' },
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
