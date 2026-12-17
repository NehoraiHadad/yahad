/** Word alerts: shared shapes. Nothing here leaves the home server: no model, no network.
 *
 * A finding records ids, a time, its kind and (for `word`) the matched words from the
 * parent's own list, sealed with the chat's key. It never holds an excerpt of the message;
 * the parent's inbox reads the message live, and a finding disappears with it. */
export type FindingKind = 'word' | 'shown';
export const FINDING_KINDS: readonly FindingKind[] = ['word', 'shown'];

/** One child's settings. `since` is when alerts were last turned on: only messages newer
 * than that are checked, so history imports never raise alerts. */
export interface ChildSafety {
  childId: string;
  enabled: boolean;
  since: number | null;
  words: string[];
}

/** The text a detector may read: one message's own text, caption or poll text. */
export interface DetectionInput {
  familyId: string;
  childId: string;
  text: string;
  settings: ChildSafety;
}
export interface Detection {
  kind: FindingKind;
  /** Entries of the parent's list that matched (never message text). */
  words: string[];
}
/** The seam for another detector (for example a local language model) later: the queue,
 * worker and storage only see `Detection`s, so adding one changes none of them. */
export interface SafetyDetector {
  readonly kind: FindingKind;
  detect(input: DetectionInput): Detection | undefined | Promise<Detection | undefined>;
}

export const SAFETY_LIMITS = Object.freeze({
  words: 200,
  wordMin: 2,
  wordMax: 60,
  /** Queue rows across the whole server; beyond this new work is skipped, not buffered. */
  queueRows: 20_000,
  /** Rows taken into memory per worker pass. */
  batch: 32,
  /** A row that keeps failing is retried with a growing wait, then dropped. */
  attempts: 6,
  retryBaseMs: 5_000,
  retryMaxMs: 3_600_000,
  /** Text read per message by a detector. */
  textChars: 70_000,
});
