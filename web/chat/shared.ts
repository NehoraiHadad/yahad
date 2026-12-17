import { Flower2, MessageCircleHeart, Sun } from 'lucide-react';
import type { Group } from '../app/types';

export const time = (n: number) =>
  new Intl.DateTimeFormat('he-IL', { hour: '2-digit', minute: '2-digit' }).format(n);
export const profileIcons: Record<string, typeof Flower2> = { flower: Flower2, heart: MessageCircleHeart, sun: Sun };

/** Chat-list strings, keyed by meaning, so another language is a data change (docs/DESIGN.md §6). */
export const chatListText = {
  title: 'השיחות שלי',
  search: 'חיפוש שיחה',
  yesterday: 'אתמול',
  draftPrefix: 'טיוטה:',
  me: 'אני',
  checking: 'בודקים את הגישה לתוכן…',
  unavailable: 'הגישה לשיחה אינה זמינה כרגע',
  deleted: 'ההודעה נמחקה',
  noMessages: 'כאן מתחילה השיחה',
  unread: (n: number) => (n === 1 ? 'הודעה אחת שלא נקראה' : `${n} הודעות שלא נקראו`),
  notice: 'רק השיחות שההורה בחר מופיעות כאן.',
  safetyNotice: 'ההורה מקבל התראה כשמופיעות מילים מסוימות.',
  parentNotice: 'חשבון הורה. הסינון לא משנה הרשאות.',
  loading: 'טוענים שיחות…',
  mySpace: 'המרחב שלי',
  lock: 'נעילה',
  parentArea: 'ניהול להורה',
} as const;

/** Preview line by message kind; text wins when there is any (a caption). */
const kindLabel: Record<string, string> = {
  image: 'תמונה',
  video: 'סרטון',
  audio: 'הודעה קולית',
  document: 'קובץ',
  sticker: 'מדבקה',
  poll: 'סקר',
  contact: 'איש קשר',
  location: 'מיקום',
  interactive: 'הודעה',
  unsupported: 'הודעה שאי אפשר להציג כאן',
};

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

/**
 * List-row time (docs/DESIGN.md §3 List row): the time today, "אתמול", the short weekday
 * within the last 6 days, otherwise the short date. `full` goes in `title` and the row name.
 */
export function chatTime(value: number, now: number = Date.now(), locale = 'he-IL'): { label: string; full: string } {
  const at = new Date(value), today = new Date(now);
  const full = new Intl.DateTimeFormat(locale, { dateStyle: 'full', timeStyle: 'short' }).format(at);
  if (sameDay(at, today)) return { label: new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(at), full };
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  const yesterday = new Date(startOfToday);
  yesterday.setDate(yesterday.getDate() - 1);
  if (sameDay(at, yesterday)) return { label: chatListText.yesterday, full };
  const weekAgo = new Date(startOfToday);
  weekAgo.setDate(weekAgo.getDate() - 6);
  if (value >= weekAgo.getTime() && value < startOfToday)
    return { label: new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(at), full };
  return { label: new Intl.DateTimeFormat(locale, { day: '2-digit', month: '2-digit', year: '2-digit' }).format(at), full };
}

/** Sender prefix (groups, and own messages anywhere) and the preview text of a chat's last message. */
export function chatPreview(group: Pick<Group, 'kind' | 'last'>, myId?: string): { sender?: string; text: string } {
  const last = group.last;
  if (!last) return { text: chatListText.noMessages };
  if (last.deleted) return { text: chatListText.deleted };
  const text = last.text?.trim() || kindLabel[last.kind] || chatListText.noMessages;
  const sender = last.fromMe
    ? (last.authorUserId && last.authorUserId === myId) || !last.authorLabel ? chatListText.me : last.authorLabel
    : group.kind === 'direct' ? undefined : last.sender || undefined;
  return { sender, text };
}

/** Unread messages across the chats the account may read (for the page title). */
export const unreadTotal = (groups: Pick<Group, 'canRead' | 'unreadCount'>[]) =>
  groups.reduce((sum, g) => sum + (g.canRead && g.unreadCount ? g.unreadCount : 0), 0);

/** "(3) title" while anything is unread. */
export const titleWithUnread = (base: string, unread: number) => (unread > 0 ? `(${unread > 99 ? '99+' : unread}) ${base}` : base);
