/** An AI the family already has, asked for a second opinion. Optional and off by default.
 *
 * Nothing here runs until a parent connected a provider after reading what is sent and to
 * whom. A provider only ever answers with the closed shape below: it has no free text, so
 * nothing written in a message can reach the parent's screen through it. */
export const AI_KINDS = ['none', 'insult', 'exclusion', 'threat', 'selfharm', 'stranger'] as const;
export type AiKind = (typeof AI_KINDS)[number];
export interface AiAnswer {
  concern: boolean;
  /** 'none' exactly when `concern` is false. */
  kind: AiKind;
  certainty: 'low' | 'medium' | 'high';
}

export interface AiMessage {
  /** Any stable value per person. Never sent: it becomes a letter. */
  sender: string;
  text: string;
  /** The message to judge. Exactly one; the others are context, oldest first. */
  suspicious?: boolean;
}
export interface AiInput {
  messages: AiMessage[];
  /** Names to replace by the person's letter wherever they appear in the texts. */
  people?: { id: string; names: string[] }[];
}

/** Why there is no answer. None of these is ever an alert. */
export const AI_REASONS = ['off', 'not_installed', 'outdated', 'unsafe', 'signed_out', 'bad_key', 'quota', 'offline',
  'timeout', 'bad_answer', 'no_model', 'limit', 'busy', 'failed'] as const;
export type AiReason = (typeof AI_REASONS)[number];
export type AiResult = { ok: true; answer: AiAnswer } | { ok: false; reason: AiReason };

export const API_IDS = ['anthropic', 'openai', 'openrouter', 'google', 'custom'] as const;
export const CLI_IDS = ['claude', 'codex', 'opencode'] as const;
export type ApiId = (typeof API_IDS)[number];
export type CliId = (typeof CLI_IDS)[number];
export type ProviderId = ApiId | CliId;
export const isCli = (id: string): id is CliId => (CLI_IDS as readonly string[]).includes(id);

/** What is kept, sealed, for a connection. */
export interface AiSecret { key?: string; url?: string; model?: string }

export interface AiPrompt { system: string; user: string }

/** One connected AI. Every method resolves; none throws. */
export interface AiProvider {
  /** Free: installed and signed in, or the key is accepted. */
  available(): Promise<{ ok: true } | { ok: false; reason: AiReason }>;
  /** One tiny made-up question, answered. */
  test(): Promise<AiResult>;
  classify(input: AiInput): Promise<AiResult>;
}

export class AiFailure extends Error {
  constructor(readonly reason: AiReason) { super(reason); }
}

export const AI_LIMITS = Object.freeze({
  messages: 12,
  textChars: 600,
  perMinute: 10,
  perDay: 200,
  /** Waiting questions across the server; one runs at a time. */
  waiting: 20,
  httpMs: 30_000,
  cliMs: 90_000,
  /** Quick CLI questions: version, sign-in state. */
  cliInfoMs: 20_000,
  outputBytes: 256 * 1024,
  /** After "sign in again" or "quota used up", wait before asking again. */
  pauseMs: 15 * 60_000,
});
