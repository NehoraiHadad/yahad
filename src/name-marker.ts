import type { StoredMessage } from './connectors/types.js';

/** A child's name goes first, as a text message of its own, before a kind that cannot carry it
 * (voice, sticker, a poll whose question is full, a forward). The marker's ID is the marked
 * message's ID (`FC` and 32 hex digits, see outgoingId) followed by `L`; a retry after that marker
 * was deleted sends the next one, `L2`, `L3`, and so on. The IDs alone tie them together. */
const markerPattern = /^(FC[0-9A-F]{32})L([2-9]|[1-9][0-9]+)?$/;

/** The ID the `n`th marker (from 1) of message `id` takes. */
export const markerId = (id: string, n: number) => id + 'L' + (n > 1 ? String(n) : '');

/** The ID of the message that `m` names, when `m` is a name marker. */
export function markedId(m: StoredMessage) {
  if (!m.fromMe || m.clientId) return;
  return markerPattern.exec(m.id)?.[1];
}

/** The markers sent for message `id`, oldest first, and the ID the next one would take. */
export function markersOf(get: (id: string) => StoredMessage | undefined, id: string) {
  const rows: StoredMessage[] = [];
  for (let n = 1; ; n++) {
    const row = get(markerId(id, n));
    if (!row) return { rows, next: markerId(id, n) };
    rows.push(row);
  }
}

/** The marked message is on WhatsApp, or may be: its name must stay with it. Only a deleted
 * message, or one proven never submitted, has nothing left to name. */
export const standing = (main: StoredMessage | undefined) =>
  !!main && !main.deleted && !(main.status === 'failed' && main.retrySafe === true);
