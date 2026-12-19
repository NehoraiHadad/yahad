import type { Me } from '../app/types';

/** For a child, the one sentence saying what other people see when this account reads or
 * types (both go out as the parent's account), or null when nothing does. */
export function sharingNote(me: Pick<Me, 'user' | 'capabilities' | 'sharing'>): string | null {
  if (me.user.role !== 'child') return null;
  const read = !!me.capabilities.read && me.sharing?.read !== false;
  const typing = !!me.capabilities.typing && me.sharing?.typing !== false;
  const what = read && typing ? 'מתי ההודעות נקראו ומתי מקלידים כאן' : read ? 'מתי ההודעות נקראו' : typing ? 'מתי מקלידים כאן' : null;
  return what && `האחרים בשיחה רואים ${what}, כאילו זה ההורה.`;
}

const noteKey = (userId: string) => 'yahad:sharing-note:' + userId;
/** The child said "understood" on this device. Storage that cannot be read shows the note again. */
export function sharingNoteSeen(userId: string) {
  try { return localStorage.getItem(noteKey(userId)) === '1'; } catch { return false; }
}
export function markSharingNoteSeen(userId: string) {
  try { localStorage.setItem(noteKey(userId), '1'); } catch { /* Shown again next time; nothing is lost. */ }
}
