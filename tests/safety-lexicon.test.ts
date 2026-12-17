import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Lexicon, foldText, parseWord, wordTokens } from '../src/safety/lexicon.js';

// [list entry, message text, should match, why]. Synthetic words only.
const table: [string, string, boolean, string][] = [
  ['bad', 'that is BAD.', true, 'case folding'],
  ['bad', 'ｂａｄ news', true, 'NFKC folds full-width letters'],
  ['bad', 'badge', false, 'whole words only'],
  ['bad', 'a bad-word', true, 'punctuation separates words'],
  ['bad', 'bad😀', true, 'emoji separates words'],
  ['bad', 'b a d', false, 'letters apart are not the word'],
  ['café', 'meet at the CAFE', true, 'combining marks removed (e + acute)'],
  ['cafe', 'meet at the café', true, 'precomposed accent folded'],
  ['straße', 'STRASSE', true, 'full case fold of sharp s'],
  ['σοφια', 'ΣΟΦΙΑ', true, 'Greek case folding'],
  ['λογος', 'λόγος', true, 'Greek tonos removed'],
  ['привет', 'ПРИВЕТ!', true, 'Cyrillic case folding'],
  ['bad word', 'such a Bad   word here', true, 'phrase across spaces'],
  ['bad word', 'badword', false, 'phrase needs its space'],
  ['bad word', 'bad words', false, 'phrase is whole words too'],
  ["don't", 'I don’t know', true, 'apostrophe variants'],
  ['שלום', 'שָׁלוֹם לכולם', true, 'Hebrew niqqud removed'],
  ['שלום', 'ושלום', true, 'single Hebrew prefix ו'],
  ['שלום', 'השלום', true, 'single Hebrew prefix ה'],
  ['שלום', 'כשלום', true, 'single Hebrew prefix כ'],
  ['שלום', 'ושהשלום', false, 'only one prefix letter'],
  ['שלום', 'שלומי', false, 'suffix makes another word'],
  ['שלום', 'גשלום', false, 'ג is not a prefix'],
  ['צה"ל', 'שירות בצה״ל', true, 'gershayim variants and a prefix'],
  ['ילד רע', 'הילד רע מאוד', true, 'prefix on the first word of a phrase'],
  ['ילד רע', 'ילד הרע', false, 'prefix only on the first word'],
  ['bad', 'וbad', false, 'a Hebrew prefix never attaches to Latin'],
  ['كلب', 'كَلْب', true, 'Arabic harakat removed'],
  ['123', 'code 123!', true, 'digits are words'],
  ['123', '1234', false, 'digits are whole too'],
  ['猫', '猫がいる', false, 'no word segmentation for unspaced scripts: whole runs only'],
];

test('word matching table: true and false matches', () => {
  for (const [word, text, expected, why] of table)
    assert.equal(new Lexicon([word]).match(text).length > 0, expected, `${why}: ${word} in ${text}`);
});

test('matches report list entries as the parent wrote them, once, in order found', () => {
  const lexicon = new Lexicon(['Bad', 'שלום', 'bad', 'other']);
  assert.deepEqual(lexicon.match('bad, שלום and BAD again'), ['Bad', 'שלום']);
  assert.deepEqual(new Lexicon([]).match('anything'), []);
});

test('list entries are validated: length, controls and something to match', () => {
  assert.equal(parseWord('a'), undefined);
  assert.equal(parseWord('x'.repeat(61)), undefined);
  assert.ok(parseWord('x'.repeat(60)));
  assert.equal(parseWord('!!'), undefined);
  assert.equal(parseWord('a\u0000b'), undefined);
  assert.equal(parseWord('a\u202eb'), undefined);
  assert.deepEqual(parseWord('  Bad   Word '), { word: 'Bad Word', key: 'bad word' });
  assert.equal(foldText('ＡＢＣ'), 'abc');
  assert.deepEqual(wordTokens('one, two-three'), ['one', 'two', 'three']);
});
