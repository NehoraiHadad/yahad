import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatRoute, parseRoute, sameRoute } from '../web/parent/route';
import { checkWord, normalizePhone, WORD_LIMIT } from '../web/parent/familyApi';

test('parent screens live in the URL and survive reload and back', () => {
  for (const hash of ['#/', '#/alerts', '#/settings', '#/settings/storage', '#/child/abc-1/chats', '#/child/abc-1/time', '#/child/abc-1/account', '#/child/abc-1/tablet'])
    assert.equal(formatRoute(parseRoute(hash)), hash, hash);
  assert.deepEqual(parseRoute('#/child/x%2Fy/time'), { view: 'child', childId: 'x/y', tab: 'time' });
  assert.equal(formatRoute({ view: 'child', childId: 'x/y', tab: 'time' }), '#/child/x%2Fy/time');
  // Unknown or malformed addresses fall back to a safe screen, never throw.
  assert.deepEqual(parseRoute(''), { view: 'home' });
  assert.deepEqual(parseRoute('#/nothing'), { view: 'home' });
  assert.equal(parseRoute('#/child/abc/unknown').view, 'child');
  assert.equal(formatRoute(parseRoute('#/settings/unknown')), '#/settings');
  assert.doesNotThrow(() => parseRoute('#/child/%E0%A4%A/chats'));
  assert.ok(sameRoute({ view: 'alerts' }, parseRoute('#/alerts')));
});

test('phone numbers are normalized for lookup and nonsense is refused', () => {
  assert.equal(normalizePhone('050-123 4567'), '+972501234567');
  assert.equal(normalizePhone('+1 (555) 010-0000'), '+15550100000');
  assert.equal(normalizePhone('00447700900000'), '+447700900000');
  for (const bad of ['', 'abc', '12', '+', '050-12a4567', '1234567890123456']) assert.equal(normalizePhone(bad), null, bad);
});

test('alert words follow the server limits before anything is sent', () => {
  assert.equal(checkWord('אב', []), null);
  assert.ok(checkWord('א', []));
  assert.ok(checkWord('x'.repeat(61), []));
  assert.ok(checkWord(' Word ', ['word']), 'duplicates are case-insensitive');
  assert.ok(checkWord('חדש', Array.from({ length: WORD_LIMIT }, (_, i) => `מילה${i}`)));
});
