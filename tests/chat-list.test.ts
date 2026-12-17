import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ChatSidebar, VIRTUALIZE_AFTER } from '../web/chat/ChatSidebar.js';
import { chatPreview, chatTime, titleWithUnread, unreadTotal } from '../web/chat/shared.js';
import type { Group, Me } from '../web/app/types.js';

// Synthetic data only. Wednesday 16 December 2026, 16:42 local time.
const now = new Date(2026, 11, 16, 16, 42).getTime();
const at = (days: number, hour = 10) => new Date(2026, 11, 16 - days, hour, 5).getTime();

test('row times: today the time, yesterday a word, this week a weekday, older a short date', () => {
  assert.match(chatTime(at(0, 9), now).label, /^0?9:05$/);
  assert.equal(chatTime(at(1), now).label, 'אתמול');
  const weekday = chatTime(at(3), now).label;
  assert.match(weekday, /^יום /, 'short Hebrew weekday');
  assert.equal(weekday, new Intl.DateTimeFormat('he-IL', { weekday: 'short' }).format(at(3)));
  assert.equal(chatTime(at(6), now).label, new Intl.DateTimeFormat('he-IL', { weekday: 'short' }).format(at(6)));
  assert.equal(chatTime(at(7), now).label, new Intl.DateTimeFormat('he-IL', { day: '2-digit', month: '2-digit', year: '2-digit' }).format(at(7)));
  assert.match(chatTime(at(30), now).label, /^\d\d\.\d\d\.\d\d$/);
  // The full date and time are always available for title and the accessible name.
  assert.match(chatTime(at(30), now).full, /2026/);
  assert.match(chatTime(at(0), now).full, /2026/);
  // Locale is a parameter (LTR languages are a data change).
  assert.equal(chatTime(at(1), now, 'en-GB').label, 'אתמול');
  assert.match(chatTime(at(30), now, 'en-GB').label, /^\d\d\/\d\d\/\d\d$/);
});

const message = (over: Record<string, unknown> = {}) => ({
  id: 'm', groupId: 'g', sender: 'נועה', fromMe: false, time: now, kind: 'text', text: 'שלום', status: 'read', reactions: [], ...over,
}) as unknown as NonNullable<Group['last']>;

test('previews carry the sender in groups, not in private chats, and name the kind of media', () => {
  assert.deepEqual(chatPreview({ kind: 'group', last: message() }), { sender: 'נועה', text: 'שלום' });
  assert.deepEqual(chatPreview({ kind: 'direct', last: message() }), { sender: undefined, text: 'שלום' });
  assert.deepEqual(chatPreview({ kind: 'direct', last: message({ fromMe: true }) }), { sender: 'אני', text: 'שלום' });
  assert.equal(chatPreview({ kind: 'group', last: message({ fromMe: true, authorUserId: 'other', authorLabel: 'אבא' }) }, 'me').sender, 'אבא');
  assert.equal(chatPreview({ kind: 'group', last: message({ fromMe: true, authorUserId: 'me', authorLabel: 'ילד' }) }, 'me').sender, 'אני');
  assert.equal(chatPreview({ kind: 'group', last: message({ kind: 'image', text: '' }) }).text, 'תמונה');
  assert.equal(chatPreview({ kind: 'group', last: message({ kind: 'audio', text: '' }) }).text, 'הודעה קולית');
  assert.equal(chatPreview({ kind: 'group', last: message({ kind: 'image', text: 'כיתוב' }) }).text, 'כיתוב');
  assert.deepEqual(chatPreview({ kind: 'group', last: message({ deleted: true }) }), { text: 'ההודעה נמחקה' });
  assert.deepEqual(chatPreview({ kind: 'group' }), { text: 'כאן מתחילה השיחה' });
});

test('the page title counts unread messages only in chats the account may read', () => {
  const groups = [
    { canRead: true, unreadCount: 3 }, { canRead: false, unreadCount: 50 }, { canRead: true }, { canRead: true, unreadCount: 2 },
  ];
  assert.equal(unreadTotal(groups), 5);
  assert.equal(titleWithUnread('יחד', 5), '(5) יחד');
  assert.equal(titleWithUnread('יחד', 0), 'יחד');
  assert.equal(titleWithUnread('יחד', 250), '(99+) יחד');
});

const me = (role: 'child' | 'parent', extra: Record<string, unknown> = {}) => ({
  user: { id: 'u1', familyId: 'f', role, name: 'ילד לדוגמה' }, csrf: 'x', connector: 'mock', capabilities: {},
  connection: 'connected', idleMs: null, maxMedia: 1, ...extra,
}) as unknown as Me;

const group = (i: number, over: Partial<Group> = {}): Group => ({
  id: `g${i}`, title: `קבוצה ${i}`, canRead: true, kind: i % 2 ? 'group' : 'direct', unreadCount: i === 1 ? 4 : 0,
  lastMessageTime: now - i, last: message({ id: `m${i}`, groupId: `g${i}`, time: Date.now() - i * 1000, text: `תוכן ${i}` }), ...over,
});

function render({ groups, role = 'child', verified = true, selected = null, drafts, extra, query = '' }: {
  groups: Group[]; role?: 'child' | 'parent'; verified?: boolean; selected?: string | null;
  drafts?: Record<string, string>; extra?: Record<string, unknown>; query?: string;
}) {
  const conversation = {
    budget: { status: null }, usageSuspended: false, online: true,
    groups, visibleGroups: groups, listedGroups: groups, listBusy: false, groupsVerified: verified, needsRefresh: false,
    refreshList: async () => {}, query, setQuery() {}, chatFilter: { mode: 'all', childId: '' }, changeFilter() {},
    filterOverview: null, filterVerified: false, selected, selectGroup() {},
  } as unknown as Parameters<typeof ChatSidebar>[0]['conversation'];
  return renderToStaticMarkup(React.createElement(ChatSidebar, {
    me: me(role, extra), conversation, flair: 'flower', logout: async () => {}, parent() {}, onOpenTheme() {}, drafts,
  }));
}

test('rows: leaf for groups, circle for people, unread in the badge and the name, drafts in accent', () => {
  const html = render({ groups: [group(1), group(2), group(3)], selected: 'g3', drafts: { g2: 'עוד רגע', g3: 'לא מוצג בשיחה הפתוחה' } });
  assert.match(html, /y-avatar--group/);
  assert.match(html, /y-avatar--person/);
  assert.match(html, /class="y-badge y-badge--accent">4</);
  assert.match(html, /aria-label="קבוצה 1, קבוצה, 4 הודעות שלא נקראו, נועה: תוכן 1, /);
  assert.match(html, /<span class="chat-row__draft">טיוטה:<\/span> <bdi>עוד רגע<\/bdi>/);
  assert.ok(!html.includes('לא מוצג בשיחה הפתוחה'), 'the open chat shows its composer, not a draft line');
  assert.match(html, /aria-current="true"/);
  assert.match(html, /<time dateTime="[^"]+" title="[^"]+">/);
});

test('nothing from a chat is shown before access is verified, drafts included', () => {
  const html = render({ groups: [group(1)], verified: false, drafts: { g1: 'טיוטה סודית' } });
  assert.ok(html.includes('בודקים את הגישה לתוכן…'));
  assert.ok(!html.includes('תוכן 1') && !html.includes('טיוטה סודית') && !html.includes('y-badge'));
  const revoked = render({ groups: [group(1, { canRead: false })], drafts: { g1: 'טיוטה סודית' } });
  assert.ok(revoked.includes('הגישה לשיחה אינה זמינה כרגע'));
  assert.ok(!revoked.includes('תוכן 1') && !revoked.includes('טיוטה סודית'));
});

test('the notice says only chosen chats appear, and adds word alerts only when they are on', () => {
  const off = render({ groups: [group(1)] });
  assert.ok(off.includes('רק השיחות שההורה בחר מופיעות כאן.'));
  assert.ok(!off.includes('מילים מסוימות'));
  const on = render({ groups: [group(1)], extra: { safetyActive: true } });
  assert.ok(on.includes('ההורה מקבל התראה כשמופיעות מילים מסוימות.'));
  const parent = render({ groups: [group(1)], role: 'parent', extra: { safetyActive: true } });
  assert.ok(parent.includes('חשבון הורה. הסינון לא משנה הרשאות.'));
  assert.ok(!parent.includes('מילים מסוימות'));
});

test(`lists over ${VIRTUALIZE_AFTER} rows render only a window, with set size and position`, () => {
  const small = render({ groups: Array.from({ length: VIRTUALIZE_AFTER }, (_, i) => group(i + 1)) });
  assert.equal(small.match(/<li /g)?.length, VIRTUALIZE_AFTER);
  const big = render({ groups: Array.from({ length: 500 }, (_, i) => group(i + 1)) });
  const rows = big.match(/<li /g)?.length ?? 0;
  assert.ok(rows > 0 && rows < 40, `rendered ${rows} of 500`);
  assert.match(big, /aria-setsize="500" aria-posinset="1"/);
  assert.match(big, /padding-block-end:\d+px/);
});

test('shell keeps its protections and drops the boolean dark toggle', () => {
  const chat = readFileSync(new URL('../web/chat/Chat.tsx', import.meta.url), 'utf8');
  assert.match(chat, /inert=\{usageSuspended\}/);
  assert.match(chat, /visibility: 'hidden'/);
  assert.match(chat, /overlayOpen: settingsOpen \|\| themeOpen/);
  assert.match(chat, /const unread = groupsVerified && !usageSuspended \? unreadTotal\(groups\) : 0/);
  assert.doesNotMatch(chat, /setDark|dark \? 'dark'/);
  const panel = readFileSync(new URL('../web/chat/ThemePanel.tsx', import.meta.url), 'utf8');
  assert.match(panel, /id: 'system'/);
  assert.doesNotMatch(panel, /dark-toggle/);
  const css = readFileSync(new URL('../web/styles/chat-list.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, 'tokens only');
  assert.doesNotMatch(css, /(margin|padding|border)-(left|right)|[^-](left|right):|text-align:\s*(left|right)/);
  for (const [, px] of css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)) assert.ok(Number(px) >= 13);
});
