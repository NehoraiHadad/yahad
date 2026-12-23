import { api } from '../api';
import type { PublicMessage } from '../../src/service';
import type { AiReason, AiResult, CliId, ProviderId } from '../../src/ai/types';

/** The family routes: src/family-api.ts, src/safety/routes.ts and src/sharing/routes.ts. */
export type SafetyEntry = { childId: string; enabled: boolean; words: string[] };
export type Safety = { children: SafetyEntry[]; unread: number };
export type AlertKind = 'word' | 'shown' | 'model';
export type WorryLabel = 'insult' | 'exclusion' | 'threat' | 'selfharm' | 'stranger';
export type AlertItem = {
  id: string; kind: AlertKind; childId: string; groupId: string; groupTitle: string; messageId: string;
  time: number; read: boolean; words?: string[]; label?: WorryLabel; answer?: WorryLabel | 'none' | null; message: PublicMessage | null;
};
export type AlertPage = { items: AlertItem[]; cursor: string | null };
export type StorageReport = { used: number; limit: number; media: { bytes: number; count: number }; database: { bytes: number }; full: boolean };
export type DirectLookup = { exists: false } | { exists: true; id: string; title: string; known: boolean };

export const readSafety = () => api<Safety>('/parent/safety');
export const saveSafety = (childId: string, value: { enabled: boolean; words: string[] }) =>
  api<SafetyEntry>('/parent/safety/' + encodeURIComponent(childId), 'PUT', value);
/** The local model that reads messages on the home server (src/safety/model). */
export type MessageCheck = { children: string[]; model: { state: 'off' | 'downloading' | 'checking' | 'ready' | 'failed'; pack?: 'large' | 'medium' | 'small'; progress?: number;
  fault?: 'offline' | 'blocked' | 'download' | 'space' | 'memory' | 'check' | 'unsupported' };
  /** Every message read so far, and when the last one was. */
  seen: { count: number; at: number | null } };
export const readMessageCheck = () => api<MessageCheck>('/parent/message-check');
export const saveMessageCheck = (childId: string, enabled: boolean) => api<MessageCheck>('/parent/message-check/' + encodeURIComponent(childId), 'PUT', { enabled });
/** "Check now": the model reads a sentence that comes with Yahad, not a family message. */
export type CheckTry = { text: string; label: WorryLabel; told: boolean; ms: number };
export const tryMessageCheck = (text?: string) => api<CheckTry>('/parent/message-check/try', 'POST', text ? { text } : {});
/** Which "what's new" this parent was already shown (src/news.ts). */
export const readNews = () => api<{ seen: number }>('/parent/news');
export const saveNews = (seen: number) => api<{ seen: number }>('/parent/news', 'PUT', { seen });
/** What was really there; `none`: nothing worth an alert. */
export type Answer = WorryLabel | 'none';
export const judgeAlert = (id: string, answer: Answer) => api<{ ok: true }>('/parent/alerts/' + encodeURIComponent(id) + '/feedback', 'POST', { answer });
export const reportMissed = (groupId: string, messageId: string, answer: Answer) =>
  api<{ ok: true }>(`/groups/${encodeURIComponent(groupId)}/messages/${encodeURIComponent(messageId)}/missed`, 'POST', { answer });
export const readReport = () => api<{ text: string; answers: number }>('/parent/message-check/report');
export const sendReport = (text: string) => api<{ ok: true }>('/parent/message-check/report', 'POST', { text });
/** The kinds a parent chooses from, in plain words. */
export const worryNames: Record<WorryLabel, string> = {
  insult: 'עלבון או לעג', exclusion: 'חרם או הדרה', threat: 'איום או סחיטה', selfharm: 'מצוקה', stranger: 'פנייה חשודה',
};
/** What a child's use of the account shows others (src/sharing/routes.ts). */
export type Sharing = { read: boolean; typing: boolean; polls: boolean };
export const readSharing = (childId: string) => api<Sharing & { childId: string }>('/parent/sharing/' + encodeURIComponent(childId));
export const saveSharing = (childId: string, value: Sharing) =>
  api<Sharing & { childId: string }>('/parent/sharing/' + encodeURIComponent(childId), 'PUT', value);
export const readAlerts = (kind: AlertKind | 'all', cursor?: string | null) => {
  const query = new URLSearchParams();
  if (cursor) query.set('cursor', cursor);
  if (kind !== 'all') query.set('kind', kind);
  const text = query.toString();
  return api<AlertPage>('/parent/alerts' + (text ? '?' + text : ''));
};
export const markAlertsRead = (ids: string[]) => api<{ unread: number }>('/parent/alerts/read', 'POST', { ids });
/** A second opinion from an AI the parent connects (src/ai/routes.ts). */
export type AiConnection = { provider: ProviderId; since: number; atHome: boolean; trouble: AiReason | null; usedToday: number; perDay: number };
export type AiFound = { ollama: boolean; programs: { id: CliId; state: 'ready' | AiReason; command?: string }[] };
export type AiChoice = { provider: ProviderId | 'ollama'; key?: string; url?: string; model?: string };
export const readAi = () => api<{ connection: AiConnection | null }>('/parent/ai');
export const findAi = () => api<AiFound>('/parent/ai/found');
export const connectAi = (choice: AiChoice) => api<AiResult>('/parent/ai/connect', 'POST', { ...choice, agreed: true });
export const testAi = () => api<AiResult>('/parent/ai/test', 'POST', {});
export const disconnectAi = () => api<{ connection: null }>('/parent/ai', 'DELETE');
export const signInCodex = () => api<{ ok: true; url: string; code: string } | { ok: false; reason: AiReason }>('/parent/ai/sign-in', 'POST', { provider: 'codex' });
export const readStorage = () => api<StorageReport>('/parent/storage');
export const lookupDirect = (phone: string) => api<DirectLookup>('/parent/direct-lookup', 'POST', { phone });
export const grantDirect = (childId: string, phone: string) => api<{ id: string; title: string }>('/parent/direct-grant', 'POST', { childId, phone });
export const deleteChild = (childId: string, password: string) =>
  api<{ ok: true }>('/parent/children/' + encodeURIComponent(childId), 'DELETE', { password });

/** Word list rules from the contract: at most 200 words of 2 to 60 characters. */
export const WORD_LIMIT = 200;
export function checkWord(word: string, existing: string[]): string | null {
  const value = word.normalize('NFKC').trim();
  if (value.length < 2) return 'מילה צריכה להיות באורך 2 תווים לפחות.';
  if (value.length > 60) return 'אפשר עד 60 תווים למילה.';
  if (existing.some(item => item.toLocaleLowerCase() === value.toLocaleLowerCase())) return 'המילה הזו כבר ברשימה.';
  if (existing.length >= WORD_LIMIT) return `אפשר עד ${WORD_LIMIT} מילים. הסירו מילה לפני שמוסיפים חדשה.`;
  return null;
}

/** Phone input: digits with an optional +, spaces and dashes. A local number (leading 0)
 * gets the family's country code, Israel by default. Returns null when it cannot be a number. */
export function normalizePhone(input: string, countryCode = '972'): string | null {
  const raw = input.trim().replace(/[\s\-().]/g, '');
  if (!/^\+?\d+$/.test(raw)) return null;
  const digits = raw.startsWith('+') ? raw.slice(1) : raw.startsWith('00') ? raw.slice(2) : raw.startsWith('0') ? countryCode + raw.slice(1) : raw;
  return digits.length >= 6 && digits.length <= 15 ? '+' + digits : null;
}

/** The `count` messages just before `message`, oldest first, for read-only context. */
export async function readContext(groupId: string, message: PublicMessage, count = 5): Promise<PublicMessage[]> {
  // The messages route pages backwards from a (time, id) cursor and excludes it.
  const cursor = btoa(JSON.stringify({ time: message.time, id: message.id })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const page = await api<{ messages: PublicMessage[] }>(`/groups/${encodeURIComponent(groupId)}/messages?cursor=${cursor}`);
  return page.messages.slice(-count);
}
