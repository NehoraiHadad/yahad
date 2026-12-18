/** The composer's mention editing (docs/DESIGN.md §5.3): atomic `@name` tokens in a plain text box. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editText, fitDraftMentions, insertMention, matchMembers, mentionPayload, mentionQuery, snapCaret, type DraftMention } from '../web/chat/mentionEditing.js';
import { forwardTargets } from '../web/chat/ForwardSheet.js';

const T1 = 'a'.repeat(22), T2 = 'b'.repeat(22);
const dana: DraftMention = { token: T1, name: 'Dana', start: 3, length: 5 };

test('typing @ opens a query, after a space or at the start; not inside a word or a mention', () => {
  assert.deepEqual(mentionQuery('@', 1, []), { start: 0, query: '' });
  assert.deepEqual(mentionQuery('hi @Da', 6, []), { start: 3, query: 'Da' });
  assert.deepEqual(mentionQuery('שלום @דנ', 8, []), { start: 5, query: 'דנ' });
  assert.equal(mentionQuery('mail@host', 9, []), null);
  assert.equal(mentionQuery('hi @Da na', 9, []), null, 'a space ends the query');
  assert.equal(mentionQuery('hi @Dana', 8, [dana]), null, 'an inserted mention is not a query');
});

test('picking a member replaces the query with an atomic mention and a space', () => {
  const r = insertMention('hi @Da and @Avi', [{ token: T2, name: 'Avi', start: 11, length: 4 }], 3, 6, { token: T1, name: 'Dana' });
  assert.equal(r.text, 'hi @Dana  and @Avi');
  assert.deepEqual(r.mentions, [dana, { token: T2, name: 'Avi', start: 14, length: 4 }]);
  assert.equal(r.caret, 9);
});

test('an edit that touches a mention removes all of it; others move with the text', () => {
  const avi = { token: T2, name: 'Avi', start: 13, length: 4 };
  const text = 'hi @Dana and @Avi';
  // Backspace at the end of @Dana takes the whole mention.
  const back = editText(text, 'hi @Dan and @Avi', [dana, avi]);
  assert.deepEqual(back, { text: 'hi  and @Avi', mentions: [{ ...avi, start: 8 }], caret: 3 });
  // Typing inside it does the same, keeping what was typed.
  const typed = editText(text, 'hi @Daxna and @Avi', [dana, avi]);
  assert.equal(typed.text, 'hi x and @Avi');
  assert.deepEqual(typed.mentions, [{ ...avi, start: 9 }]);
  // Typing before or after a mention keeps it.
  assert.deepEqual(editText(text, 'oh hi @Dana and @Avi', [dana, avi]).mentions, [{ ...dana, start: 6 }, { ...avi, start: 16 }]);
  const after = editText(text, 'hi @Dana! and @Avi', [dana, avi]);
  assert.deepEqual([after.text, after.mentions], ['hi @Dana! and @Avi', [dana, { ...avi, start: 14 }]]);
  // Selecting across both and typing replaces them.
  assert.deepEqual(editText(text, 'hi x', [dana, avi]), { text: 'hi x', mentions: [], caret: 4 });
});

test('the caret never rests inside a mention', () => {
  assert.equal(snapCaret(5, [dana]), 8);
  assert.equal(snapCaret(3, [dana]), 3);
  assert.equal(snapCaret(8, [dana]), 8);
});

test('suggestions: at most five, names that start with the query first', () => {
  const members = ['Ben', 'Dana', 'Adan', 'Danny', 'Aunt Dana', 'Dan', 'Danit', 'Dani'].map((name, i) => ({ token: String(i).padStart(22, 'x'), name }));
  assert.deepEqual(matchMembers(members, 'dan').map((m) => m.name), ['Dan', 'Dana', 'Dani', 'Danit', 'Danny']);
  assert.deepEqual(matchMembers(members, 'dana').map((m) => m.name), ['Dana', 'Aunt Dana']);
  assert.equal(matchMembers(members, '').length, 5);
  assert.deepEqual(matchMembers(members, 'zz'), []);
});

test('the payload is the trimmed text with each mention as token and range; stale ones are dropped', () => {
  assert.deepEqual(mentionPayload('  hi @Dana  ', [{ ...dana, start: 5 }]), { text: 'hi @Dana', mentions: [{ token: T1, start: 3, length: 5 }] });
  assert.deepEqual(mentionPayload('hi @Dina', [dana]), { text: 'hi @Dina', mentions: [] });
  assert.deepEqual(fitDraftMentions('hi @Dana', [dana, { ...dana, token: '../x' }, { ...dana, start: 4 }]), [dana]);
});

test('forward targets are the chats the account may read, filtered by name', () => {
  const g = (id: string, title: string, canRead = true) => ({ id, title, canRead }) as never;
  const groups = [g('1', 'Family'), g('2', 'Class', false), g('3', 'Grandma')];
  assert.deepEqual(forwardTargets(groups).map((x) => x.id), ['1', '3']);
  assert.deepEqual(forwardTargets(groups, 'gra').map((x) => x.id), ['3']);
});
