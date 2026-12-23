/** Conversation package (docs/DESIGN.md §3 Bubble, §5.2): the SSE reason contract, the
 * stream layout, links, mentions, message actions and bubble states. Browser behaviour
 * is in conversation-browser.test.ts. Synthetic data only. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { refreshAction } from '../web/latestRequest.js';
import {
  dayLabel, highlight, linkLabel, mentionRanges, messageLinks, safeUrl, streamItems, textParts, unreadAnchor,
} from '../web/chat/conversationLayout.js';
import { messageActions } from '../web/chat/MessageMenu.js';
import { Message } from '../web/chat/Message.js';
import { RichText } from '../web/chat/RichText.js';
import type { PublicMessage } from '../src/service.js';

const NOW = new Date(2026, 11, 17, 16, 0).getTime();
let seq = 0;
const msg = (over: Partial<PublicMessage> = {}): PublicMessage => ({
  id: 'm' + ++seq, groupId: 'g', sender: 'Synthetic A', fromMe: false, time: NOW - 60_000, kind: 'text', text: 'hello',
  status: 'read', reactions: [], ...over,
} as PublicMessage);

test('refresh reasons: only access, missing or unknown reasons hide and re-verify', () => {
  for (const data of ['{"reason":"access"}', '{}', '{"reason":5}', '{"reason":"something-new"}', 'not json', 'null', '[]',
    '{"group":"g","reason":"unknown"}', '{"group":"g"}', '{"reason":"history"}', '{"reason":"history","group":""}'])
    assert.deepEqual(refreshAction(data), { kind: 'access' }, data);
  for (const reason of ['catalog', 'connection', 'identity'] as const)
    assert.deepEqual(refreshAction(JSON.stringify({ reason })), { kind: 'quiet', reason });
  assert.deepEqual(refreshAction('{"group":"g1","reason":"content"}'), { kind: 'content', group: 'g1' });
  assert.deepEqual(refreshAction('{"reason":"content"}'), { kind: 'content', group: null });
  assert.deepEqual(refreshAction('{"group":"g1","reason":"history"}'), { kind: 'history', group: 'g1' });
});

test('stream: day separators, runs, the unread divider and media grids', () => {
  const yesterday = NOW - 86_400_000;
  const a1 = msg({ time: yesterday }), a2 = msg({ time: yesterday + 1000 }), mine = msg({ fromMe: true, sender: 'Me', time: yesterday + 2000 });
  const b1 = msg({ sender: 'Synthetic B', time: NOW - 5000 }), b2 = msg({ sender: 'Synthetic B', time: NOW - 4000 });
  const img = (t: number) => msg({ sender: 'Synthetic B', kind: 'image', text: '', mediaId: 'x' + t, time: t });
  const g1 = img(NOW - 3000), g2 = img(NOW - 2000), g3 = img(NOW - 1000);
  const items = streamItems([a1, a2, mine, b1, b2, g1, g2, g3], { id: b2.id, count: 4 }, NOW);
  assert.deepEqual(items.map((i) => i.type), ['day', 'message', 'message', 'message', 'day', 'message', 'unread', 'message', 'grid']);
  assert.equal((items[0] as any).label, 'אתמול');
  assert.equal((items[4] as any).label, 'היום');
  const [, first, second, own] = items as any[];
  assert.deepEqual([first.first, first.last, second.first, second.last, own.first, own.last], [true, false, false, true, true, true]);
  // The divider starts a new run, so its message shows its sender again.
  assert.equal((items[7] as any).first, true);
  assert.equal((items[8] as any).messages.length, 3);
  // A caption, a reaction or a send problem keeps media in its own bubble.
  const captioned = { ...img(NOW - 900), text: 'caption' }, reacted = { ...img(NOW - 800), reactions: [{ emoji: '💚', count: 1, mine: false }] };
  assert.ok(streamItems([captioned, reacted, img(NOW - 700)], null, NOW).every((i) => i.type !== 'grid'));
  assert.match(dayLabel(NOW - 5 * 86_400_000, NOW), /\d/);
});

test('unread anchor: the count-th newest incoming message, ignoring own and deleted ones', () => {
  const list = [msg(), msg(), msg({ fromMe: true }), msg({ deleted: true }), msg(), msg({ fromMe: true })];
  assert.equal(unreadAnchor(list, 2)!.id, list[1].id);
  assert.equal(unreadAnchor(list, 9)!.id, list[0].id, 'more unread than loaded: the oldest loaded incoming one');
  assert.equal(unreadAnchor(list, 0), null);
  assert.equal(unreadAnchor([msg({ fromMe: true })], 3), null);
});

test('links: http and https only, trailing punctuation stays text, bare links show the domain', () => {
  const parts = textParts('see https://example.org/trail. and javascript:alert(1) or http://a.test/x?y=1), ftp://no', undefined);
  const links = parts.filter((p) => p.type === 'link');
  assert.deepEqual(links.map((l: any) => l.href), ['https://example.org/trail', 'http://a.test/x?y=1']);
  assert.equal(safeUrl('javascript:alert(1)'), null);
  assert.equal(safeUrl('data:text/html,x'), null);
  assert.equal(linkLabel('https://www.example.org/trail/'), 'example.org/trail');
  assert.ok(linkLabel('https://example.org/' + 'a'.repeat(100)).endsWith('…'));
  const html = renderToStaticMarkup(React.createElement(RichText, { text: 'go https://example.org/a now' }));
  assert.match(html, /<a class="cv-link" href="https:\/\/example.org\/a" target="_blank" rel="noopener noreferrer"/);
  assert.ok(!/<img|<iframe|fetch/.test(html), 'no preview is fetched');
  assert.equal(messageLinks([msg({ text: 'x https://a.test y https://b.test' })]).length, 2);
});

test('mentions: only valid, non-overlapping ranges inside the text become mentions', () => {
  const text = '@Synthetic Noa hi @Dan';
  assert.deepEqual(mentionRanges(text, [{ start: 18, length: 4, name: 'Dan' }, { start: 0, length: 14, name: 'Noa' }]).map((m) => m.name), ['Noa', 'Dan']);
  for (const bad of [null, 'x', [{ start: -1, length: 2, name: 'a' }], [{ start: 0, length: 99, name: 'a' }], [{ start: 1.5, length: 2, name: 'a' }], [{ start: 0, length: 2 }]])
    assert.deepEqual(mentionRanges(text, bad), []);
  assert.equal(mentionRanges(text, [{ start: 0, length: 5, name: 'a' }, { start: 3, length: 5, name: 'b' }]).length, 1, 'overlap dropped');
  const html = renderToStaticMarkup(React.createElement(RichText, { text, mentions: [{ start: 18, length: 4, name: 'Dan' }] }));
  assert.match(html, /<span class="cv-mention" title="Dan">@Dan<\/span>/);
});

test('search highlight is case-insensitive and keeps the original text', () => {
  assert.deepEqual(highlight('Hello hello', 'HELLO'), [{ text: 'Hello', match: true }, { text: ' ', match: false }, { text: 'hello', match: true }]);
  assert.deepEqual(highlight('abc', '  '), [{ text: 'abc', match: false }]);
});

test('message actions: own edits within the window, delete for the author or parent, show-parent for a child', () => {
  const caps = { reply: true, reactions: true, edit: true, delete: true, editWindowMs: 60_000 };
  const child = { userId: 'child', isParent: false, showParent: true };
  const own = msg({ fromMe: true, authorUserId: 'child', time: NOW - 1000 });
  assert.deepEqual(messageActions(own, caps, child, NOW), { react: true, reply: true, copy: true, forward: false, showParent: true, missed: false, edit: true, delete: true });
  assert.equal(messageActions(own, caps, child, NOW + 120_000).edit, false, 'edit window passed');
  const sibling = msg({ fromMe: true, authorUserId: 'other-child' });
  assert.equal(messageActions(sibling, caps, child, NOW).delete, false, 'another account sent it from the shared number');
  assert.equal(messageActions(sibling, caps, { userId: 'p', isParent: true, showParent: true }, NOW).delete, true);
  assert.equal(messageActions(msg(), caps, { userId: 'p', isParent: true, showParent: true }, NOW).showParent, false, 'never for a parent');
  const missed = (m: PublicMessage, isParent = true, on = true) => messageActions(m, caps, { userId: 'p', isParent, showParent: false, missed: on }, NOW).missed;
  assert.deepEqual([missed(msg()), missed(sibling), missed(msg({ fromMe: true, authorUserId: 'p' })), missed(msg(), false), missed(msg(), true, false)], [true, true, false, false, false]);
  assert.equal(messageActions(msg(), caps, { ...child, showParent: false }, NOW).showParent, false, 'hidden after a 404');
  assert.equal(messageActions(msg({ actions: { reply: false, reactions: false, edit: false, delete: false } }), caps, child, NOW).reply, false);
});

const render = (m: PublicMessage, over: Record<string, unknown> = {}) => renderToStaticMarkup(React.createElement(Message, {
  userId: 'child', message: m, group: 'g', caps: { reactions: true }, showSender: true, first: true, last: true, menuOpen: false,
  onOpenMenu() {}, onQuote: async () => true, onOpenMedia() {}, onReaction() {}, onRetry() {}, ...over,
}));

test('bubble states: failed, uncertain, edited, deleted, missing media and unreachable quotes say so', () => {
  assert.match(render(msg({ fromMe: true, status: 'failed', retrySafe: true, clientId: 'c', authorUserId: 'child' })), /לא נשלחה, לנסות שוב\?.*ניסיון נוסף/);
  assert.doesNotMatch(render(msg({ fromMe: true, status: 'failed', retrySafe: false, authorUserId: 'child' })), /ניסיון נוסף/, 'no retry unless proven not submitted');
  const uncertain = render(msg({ fromMe: true, status: 'unknown', authorUserId: 'child' }));
  assert.match(uncertain, /לא ברור אם נשלחה/);
  assert.doesNotMatch(uncertain, /ניסיון נוסף/, 'an uncertain send is never retried from the bubble');
  assert.match(render(msg({ edited: true })), /נערכה/);
  const deleted = render(msg({ deleted: true, text: 'secret' }));
  assert.match(deleted, /ההודעה נמחקה/);
  assert.ok(!deleted.includes('secret') && !deleted.includes('data-local-unread-id'));
  assert.match(render(msg({ kind: 'image', text: '' })), /התמונה לא נשמרה כאן/);
  assert.match(render(msg({ kind: 'video', text: '' })), /הסרטון לא נשמר כאן/);
  assert.match(render(msg({ reply: { id: 'x', text: 'q', sender: 'S', available: false } })), /ההודעה המקורית לא זמינה/);
  assert.match(render(msg({ reply: { id: 'x', text: 'q', sender: 'S' } })), /<button type="button" class="cv-quote"/);
  const html = render(msg({ sender: 'Synthetic B' }), { showSender: false });
  assert.ok(!html.includes('cv-sender'));
  assert.match(render(msg()), /aria-haspopup="menu"/);
  assert.match(render(msg({ fromMe: true })), /class="cv-row is-own is-first is-last"/);
});

test('history status follows SSE events instead of polling', () => {
  const panel = readFileSync(new URL('../web/HistoryPanel.tsx', import.meta.url), 'utf8');
  assert.ok(!/setInterval|setTimeout/.test(panel));
  assert.match(panel, /\[groupId,revision\]/);
  const hook = readFileSync(new URL('../web/chat/useConversation.ts', import.meta.url), 'utf8');
  assert.match(hook, /if \(action\.kind === 'history'\) \{\s*if \(action\.group === g\) setHistoryTick/);
});

test('conversation CSS uses logical properties, tokens and no small type', () => {
  for (const file of ['styles/conversation.css', 'poll-message.css', 'chatCelebration.css']) {
    const css = readFileSync(new URL('../web/' + file, import.meta.url), 'utf8');
    assert.doesNotMatch(css, /(margin|padding|border)-(left|right)|[^-](left|right):|text-align:\s*(left|right)/, file);
    assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/, file + ' has a hex colour');
    for (const [, size] of css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)) assert.ok(Number(size) >= 13, file + ' font ' + size);
  }
});
