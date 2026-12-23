/** What a parent is shown once after an update, newest last. Add an entry only for something a
 * parent can use or must know; numbers only grow and are never reused. The sheet shows the
 * newest unseen entry (web/parent/NewsSheet.tsx). */
export const NEWS = [
  { number: 1, id: 'message-check', title: 'חדש: התראה על הודעות פוגעות' },
] as const;
export type NewsItem = (typeof NEWS)[number];
export const newest = (seen: number): NewsItem | undefined => NEWS.filter(item => item.number > seen).at(-1);
