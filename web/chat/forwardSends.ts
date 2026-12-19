import { api as defaultApi } from '../api';
import { newClientId } from '../clientId';

/** The identity of each forward (one message to one chat) while the page is open, and whether its
 * outcome is unknown. The server submits one identity once and records it in the target chat, so the
 * same id can be asked about there (GET /groups/:to/outgoing/:clientId), as the composer does.
 *
 * An identity stays until the forward is confirmed. After a proven non-submission another try sends
 * the same identity; after any other failure the outcome is unknown, and nothing is sent again until
 * a check settles it or the child explicitly forwards anyway (a new identity, perhaps a second copy). */
type Entry = { clientId: string; uncertain: boolean };
type Api = <T = unknown>(path: string, method?: string, body?: unknown) => Promise<T>;

const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
const notify = () => { for (const listener of [...listeners]) listener(); };
const forwardKey = (from: string, messageId: string, to: string) => [from, messageId, to].join('\n');

/** What a press on a chat in the forward sheet came to. 'uncertain': the outcome is still unknown,
 * and only forwardAnyway() sends it again. */
export type ForwardResult = 'forwarded' | 'not_forwarded' | 'uncertain';

/** Whether the forward of this message to this chat has an unknown outcome. */
export function forwardUncertain(from: string, messageId: string, to: string) {
  return !!entries.get(forwardKey(from, messageId, to))?.uncertain;
}

/** Calls listener whenever a forward's state changes. Returns the unsubscribe. */
export function subscribeForwards(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Sign-out: the identities belong to the account that made them. */
export function forgetForwards() { entries.clear(); notify(); }

function settle(key: string, result: ForwardResult) {
  if (result === 'forwarded') entries.delete(key);
  else { const entry = entries.get(key); if (entry) entries.set(key, { ...entry, uncertain: result === 'uncertain' }); }
  notify();
  return result;
}

/** Forwards the message, or, when an earlier forward of it to this chat has an unknown outcome,
 * only asks the server how that one ended: a repeat is never sent while it may already have arrived.
 * Throws the request's error after recording what it proves. */
export async function forwardMessage(from: string, messageId: string, to: string, api: Api = defaultApi): Promise<ForwardResult> {
  const key = forwardKey(from, messageId, to), known = entries.get(key);
  if (known?.uncertain) return checkForward(from, messageId, to, api);
  const entry = known ?? { clientId: newClientId(), uncertain: false };
  entries.set(key, entry);
  try {
    await api(`/groups/${encodeURIComponent(from)}/messages/${encodeURIComponent(messageId)}/forward`, 'POST', { to, clientId: entry.clientId });
  } catch (e) {
    // Only a proven non-submission is known not to have gone; its identity is kept for another try.
    settle(key, (e as { sendOutcome?: string }).sendOutcome === 'not_submitted' ? 'not_forwarded' : 'uncertain');
    throw e;
  }
  return settle(key, 'forwarded');
}

/** Asks the target chat how the forward with an unknown outcome ended. A missing record or an
 * unknown state proves nothing, so it stays uncertain. */
export async function checkForward(from: string, messageId: string, to: string, api: Api = defaultApi): Promise<ForwardResult> {
  const key = forwardKey(from, messageId, to), entry = entries.get(key);
  if (!entry?.uncertain) return 'not_forwarded';
  const { state } = await api<{ state: string }>(`/groups/${encodeURIComponent(to)}/outgoing/${encodeURIComponent(entry.clientId)}`);
  if (entries.get(key) !== entry) return forwardUncertain(from, messageId, to) ? 'uncertain' : 'not_forwarded';
  return settle(key, state === 'confirmed' ? 'forwarded' : state === 'failed' ? 'not_forwarded' : 'uncertain');
}

/** Only after the child confirmed that the message may arrive twice: a new identity, sent now. */
export async function forwardAnyway(from: string, messageId: string, to: string, api: Api = defaultApi): Promise<ForwardResult> {
  entries.set(forwardKey(from, messageId, to), { clientId: newClientId(), uncertain: false });
  notify();
  return forwardMessage(from, messageId, to, api);
}
