import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { fixture, message, allowed, hidden } from './helpers/waha.js';
import { envelope, incoming, pollVote } from '../src/connectors/waha-message.js';
import { newPollState, observedPollResults } from '../src/polls/receive.js';
import { applyProviderVote, publicPollVote, validChoice } from '../src/polls/provider.js';
import { checkedText } from '../src/safety/worker.js';
import type { StoredMessage } from '../src/connectors/types.js';
import type { ProviderPollVote } from '../src/polls/types.js';

async function until(predicate: () => boolean | Promise<boolean>) {
  for (let i = 0; i < 100; i++) {
    if (await predicate()) return;
    await delay(50);
  }
  assert.fail('condition did not become true');
}
/** A GOWS poll vote event as WAHA 2026.11.1 emits it (toPollVotePayload): `_data` is the
 * gows PollVoteEvent, an embedded whatsmeow events.Message plus `Votes`. */
function voteEvent(target: string, selected: string[] | null, o: { id?: string; chat?: string; sender?: string; alt?: string | null;
  fromMe?: boolean; time?: number | string } = {}) {
  const chat = o.chat ?? allowed, time = o.time ?? Date.now() - 1000, id = o.id ?? 'V' + randomUUID().slice(0, 8);
  return {
    event: selected === null ? 'poll.vote.failed' : 'poll.vote',
    session: 'default',
    payload: {
      poll: { id: 'false_' + chat + '_' + target, to: chat, from: chat, fromMe: false },
      vote: { id: 'false_' + chat + '_' + id, from: chat, fromMe: !!o.fromMe, to: chat, participant: '972500000000@c.us',
        selectedOptions: selected, timestamp: time },
      _data: {
        Info: { ID: id, Chat: chat, Sender: o.sender ?? '123@lid', SenderAlt: o.alt === undefined ? '972500000000@s.whatsapp.net' : o.alt,
          IsFromMe: !!o.fromMe, IsGroup: chat.endsWith('@g.us'), Timestamp: new Date().toISOString() },
        Message: { pollUpdateMessage: { pollCreationMessageKey: { remoteJID: chat, fromMe: false, ID: target },
          vote: { encPayload: 'AAAA', encIV: 'AAAA' }, senderTimestampMS: time } },
        Votes: selected,
      },
    },
  };
}
const pollRow = (id: string, name: string, options: string[], selectable?: number) =>
  message(id, '', allowed, Math.floor(Date.now() / 1000), {
    pollCreationMessage: { name, options: options.map((optionName) => ({ optionName })),
      ...(selectable === undefined ? {} : { selectableOptionsCount: selectable }) },
    messageContextInfo: { messageSecret: 'c2VjcmV0' },
  });

test('GOWS vote events: aliases, own votes, withdrawals, failures and malformed events', () => {
  const parsed = pollVote(voteEvent('P1', ['Sun'], { id: 'V1', sender: '123:4@lid', alt: '972500000000@s.whatsapp.net', time: '1700000000123' }));
  assert.deepEqual(parsed, { chat: allowed, vote: { target: 'P1', id: 'V1', time: 1700000000123,
    voters: ['123@lid', '972500000000@s.whatsapp.net'], selected: ['Sun'] } });
  assert.deepEqual(pollVote(voteEvent('P1', ['Sun'], { id: 'V2', fromMe: true, sender: '11@s.whatsapp.net' }))?.vote.voters, ['self']);
  assert.deepEqual(pollVote(voteEvent('P1', [], { id: 'W', alt: null, time: 5 }))?.vote, { target: 'P1', id: 'W', time: 5, voters: ['123@lid'], selected: [] });
  assert.equal(pollVote(voteEvent('P1', null))?.vote.selected, null);
  // Two numbers of one kind, no identity, a broken key or an unknown event never become a vote.
  assert.equal(pollVote(voteEvent('P1', ['Sun'], { sender: '1@lid', alt: '2@lid' })), undefined);
  assert.equal(pollVote(voteEvent('P1', ['Sun'], { sender: 'x', alt: null })), undefined);
  const broken = voteEvent('P1', ['Sun']) as any;
  delete broken.payload._data.Message.pollUpdateMessage.pollCreationMessageKey;
  assert.equal(pollVote(broken), undefined);
  assert.equal(pollVote({ ...voteEvent('P1', ['Sun']), event: 'poll.vote.other' }), undefined);
  // A success event without a list is not a withdrawal.
  const unlisted = voteEvent('P1', ['Sun']) as any;
  unlisted.payload.vote.selectedOptions = null;
  assert.equal(pollVote(unlisted), undefined);
});

test('GOWS poll creation keeps the selectable count as provider context', () => {
  const single = incoming(envelope.parse(pollRow('S', 'One?', ['A', 'B', 'C'], 1)))!;
  assert.deepEqual(single.pollContext, { source: 'provider', creators: [], selectable: 1 });
  assert.equal(incoming(envelope.parse(pollRow('M', 'Many?', ['A', 'B', 'C'], 0)))!.pollContext!.selectable, 3);
  assert.equal(incoming(envelope.parse(pollRow('N', 'Many?', ['A', 'B', 'C'])))!.pollContext!.selectable, 3);
});

test('provider ballots: newest per voter wins, aliases merge, withdrawal stays, unreadable votes mark results', () => {
  const m: StoredMessage = { id: 'P', groupId: allowed, sender: 'x', fromMe: false, time: 1, kind: 'poll', text: 'Q?',
    poll: { options: ['A', 'B', 'C'] }, status: 'sent', reactions: {} };
  m.pollState = newPollState({ source: 'provider', creators: [], selectable: 1 }, m.text, m.poll!.options);
  const v = (id: string, time: number, voters: string[], selected: string[] | null): ProviderPollVote => ({ target: 'P', id, time, voters, selected });
  assert.deepEqual(observedPollResults(m), { counts: [0, 0, 0], partial: true }, 'zeros before any vote');
  assert.equal(applyProviderVote(m, v('1', 100, ['1@lid'], ['A'])), true);
  assert.equal(applyProviderVote(m, v('2', 200, ['1@lid'], ['B'])), true);
  assert.equal(applyProviderVote(m, v('0', 50, ['1@lid'], ['C'])), false, 'an older replay changes nothing');
  assert.deepEqual(observedPollResults(m)!.counts, [0, 1, 0]);
  // The same person, now also known by phone number: still one ballot.
  assert.equal(applyProviderVote(m, v('3', 300, ['1@lid', '9@s.whatsapp.net'], ['C'])), true);
  assert.equal(applyProviderVote(m, v('4', 400, ['9@s.whatsapp.net'], [])), true);
  assert.deepEqual(observedPollResults(m)!.counts, [0, 0, 0]);
  assert.equal(m.pollState!.ballots.length, 1);
  assert.equal(applyProviderVote(m, v('5', 350, ['1@lid'], ['A'])), false, 'a withdrawal is not undone by an older vote');
  assert.equal(applyProviderVote(m, v('6', 500, ['self'], ['A'])), true);
  assert.deepEqual(publicPollVote(m), { selectable: 1, myChoice: [0] });
  assert.equal(observedPollResults(m)!.missed, undefined);
  // Too many for a single-choice poll, an unknown option and an unreadable vote: not counted, but noticed.
  assert.equal(applyProviderVote(m, v('7', 600, ['2@lid'], ['A', 'B'])), true);
  assert.equal(observedPollResults(m)!.missed, true);
  assert.equal(applyProviderVote(m, v('8', 600, ['2@lid'], ['Z'])), false);
  assert.equal(applyProviderVote(m, v('9', 600, ['2@lid'], null)), false);
  assert.deepEqual(observedPollResults(m)!.counts, [1, 0, 0]);
  assert.equal(validChoice(m, [0, 1]), false);
  assert.equal(validChoice(m, [3]), false);
  assert.equal(validChoice(m, []), true);
  assert.doesNotMatch(JSON.stringify([observedPollResults(m), publicPollVote(m)]), /lid|whatsapp|self/);
});

test('WAHA polls end to end: votes before their poll, live counts, the family vote, refusals, restart and creation', async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const request = (who: typeof f.parent, path: string, method: 'GET' | 'POST' | 'PUT' = 'GET', payload?: object) =>
    f.app.inject({ url: '/api/' + path, method, payload,
      headers: { cookie: 'sid=' + who.sid, origin: f.config.origin, 'x-csrf-token': who.csrf } });
  const rows = async (who = f.child, g = allowed) =>
    (await request(who, 'groups/' + g + '/messages')).json().messages as Record<string, any>[];
  const find = async (id: string, who = f.child) => (await rows(who)).find((m) => m.id === id);
  f.data.rows.push(pollRow('single', 'Which one?', ['Red', 'Blue'], 1));
  assert.equal((await request(f.parent, 'parent/connect', 'POST')).statusCode, 200);
  await until(() => f.data.pulls > 0);
  assert.equal((await request(f.parent, 'parent/grant', 'PUT', { childId: f.family.childId, groupId: allowed, allowed: true })).statusCode, 200);
  await until(async () => !!(await find('single')));
  const me = (await request(f.child, 'me')).json();
  assert.deepEqual(me.capabilities.polls, { identify: true, display: true, observedResults: true, create: true, vote: true, results: false });
  assert.deepEqual((await find('poll'))!.pollResults, { counts: [0, 0], partial: true });
  assert.deepEqual((await find('poll'))!.pollVote, { selectable: 2, myChoice: [] });

  // Someone votes; the same person later changes the vote under the other identity.
  await f.hook(voteEvent('poll', ['Sun'], { id: 'A1', time: Date.now() - 5000 }));
  await until(async () => (await find('poll'))!.pollResults.counts[0] === 1);
  await f.hook(voteEvent('poll', ['Sun', 'Mon'], { id: 'A2', sender: '972500000000@s.whatsapp.net', alt: null, time: Date.now() - 4000 }));
  await until(async () => (await find('poll'))!.pollResults.counts[1] === 1);
  assert.deepEqual((await find('poll'))!.pollResults.counts, [1, 1]);
  // A vote for a poll that is not here yet waits for it, sealed.
  await f.hook(voteEvent('late', ['Yes'], { id: 'L1' }));
  await until(() => f.store.one('SELECT count(*) AS n FROM pending_poll_votes').n === 1);
  f.data.rows.push(pollRow('late', 'Later?', ['Yes', 'No']));
  await f.hook();
  await until(async () => (await find('late'))?.pollResults?.counts[0] === 1);
  assert.equal(f.store.one('SELECT count(*) AS n FROM pending_poll_votes').n, 0);
  // An unreadable vote marks the results as missing a vote.
  await f.hook(voteEvent('late', null, { id: 'L2', sender: '55@lid', alt: null }));
  await until(async () => (await find('late'))!.pollResults.missed === true);
  // Votes in a chat the family does not keep are ignored.
  await f.hook(voteEvent('poll', ['Sun'], { id: 'H1', chat: hidden }));

  // The child votes for the family account.
  const vote = (options: number[], id = 'single', who = f.child) => request(who, 'groups/' + allowed + '/messages/' + id + '/vote', 'POST', { options });
  const voted = await vote([1]);
  assert.equal(voted.statusCode, 200);
  assert.deepEqual(f.data.votes.at(-1), { session: 'default', chatId: allowed, pollMessageId: 'single', votes: ['Blue'] });
  assert.deepEqual(voted.json().message.pollVote, { selectable: 1, myChoice: [1] });
  assert.deepEqual(voted.json().message.pollResults.counts, [0, 1]);
  // The parent sees the same, single family vote; a new vote replaces it.
  assert.deepEqual((await find('single', f.parent))!.pollVote.myChoice, [1]);
  assert.equal((await vote([0], 'single', f.parent)).statusCode, 200);
  assert.deepEqual((await find('single'))!.pollResults.counts, [1, 0]);
  // The parent's phone (another device of the account) votes too: it is the same ballot.
  await f.hook(voteEvent('single', ['Blue'], { id: 'PH', fromMe: true, sender: '11@s.whatsapp.net', alt: null, time: Date.now() + 1000 }));
  await until(async () => (await find('single'))!.pollVote.myChoice[0] === 1);
  assert.deepEqual((await find('single'))!.pollResults.counts, [0, 1]);
  // Withdrawal.
  assert.equal((await vote([])).statusCode, 200);
  assert.deepEqual(f.data.votes.at(-1)!.votes, []);
  assert.deepEqual((await find('single'))!.pollVote.myChoice, []);
  assert.deepEqual((await find('single'))!.pollResults.counts, [0, 0]);
  // Refusals, before anything reaches the provider.
  const sent = f.data.votes.length;
  assert.equal((await vote([0, 1])).json().error, 'POLL_CHOICE_INVALID', 'single choice');
  assert.equal((await vote([2])).json().error, 'POLL_CHOICE_INVALID');
  assert.equal((await vote([0, 0], 'poll')).json().error, 'POLL_CHOICE_INVALID');
  assert.equal((await vote([0], 'one')).json().error, 'ORIGINAL_UNAVAILABLE', 'not a poll');
  assert.equal((await vote([0], 'missing')).statusCode, 404);
  assert.equal((await request(f.child, 'groups/' + hidden + '/messages/poll/vote', 'POST', { options: [0] })).statusCode, 404, 'not granted');
  assert.equal((await request(f.child, 'groups/' + allowed + '/messages/single/vote', 'POST', { options: [0], extra: 1 })).statusCode, 400);
  assert.equal((await request(f.parent, 'parent/child-access', 'PUT', { childId: f.family.childId, paused: true, revision: 0 })).statusCode, 200);
  assert.equal((await vote([0])).statusCode, 401, 'paused: the session ends');
  assert.equal(f.data.votes.length, sent);
  assert.equal((await request(f.parent, 'parent/child-access', 'PUT', { childId: f.family.childId, paused: false, revision: 1 })).statusCode, 200);
  Object.assign(f.child, f.store.createSession(f.store.user(f.store.one('SELECT * FROM users WHERE id=?', f.family.childId))));
  // A provider failure after submission is uncertain and nothing is counted.
  f.data.voteFails = true;
  assert.equal((await vote([0])).json().error, 'VOTE_UNCERTAIN');
  f.data.voteFails = false;
  assert.deepEqual((await find('single'))!.pollVote.myChoice, []);
  assert.equal((await vote([1], 'poll')).statusCode, 200);
  assert.deepEqual((await find('poll'))!.pollVote.myChoice, [1]);
  // No voter identity or number ever reaches a client.
  const body = (await request(f.parent, 'groups/' + allowed + '/messages')).body;
  assert.doesNotMatch(body, /123@lid|972500000000|55@lid|11@s\.whatsapp|pollState|ballots|"self"/);

  // Everything survives a restart.
  await f.restart();
  await until(async () => (await find('poll'))?.pollVote?.myChoice?.[0] === 1);
  assert.deepEqual((await find('poll'))!.pollResults.counts, [1, 2]);
  assert.equal((await find('late'))!.pollResults.missed, true);

  // Creating a poll: the child's name starts the question; the same request never sends twice.
  f.store.setIdentityLabel(f.family.familyId, f.family.childId, 'Dana');
  const poll = { clientId: randomUUID(), name: '  Pizza or pasta?  ', options: [' Pizza', 'Pasta ', 'Both'], multiple: true };
  for (let round = 0; round < 2; round++)
    assert.equal((await request(f.child, 'groups/' + allowed + '/polls', 'POST', poll)).statusCode, 200);
  assert.equal(f.data.polls.length, 1);
  const created = f.data.polls[0];
  const { id: _id, ...fields } = created;
  assert.deepEqual(fields, { session: 'default', chatId: allowed,
    poll: { name: 'Dana: Pizza or pasta?', options: ['Pizza', 'Pasta', 'Both'], multipleAnswers: true } });
  const mine = await find(created.id);
  assert.equal(mine!.kind, 'poll');
  assert.equal(mine!.text, 'Dana: Pizza or pasta?');
  assert.deepEqual(mine!.pollVote, { selectable: 3, myChoice: [] });
  assert.deepEqual(mine!.pollResults, { counts: [0, 0, 0], partial: true });
  // Word alerts read the question and every option.
  assert.equal(checkedText(f.store.getMessage(f.family.familyId, allowed, created.id)!), 'Dana: Pizza or pasta?\nPizza\nPasta\nBoth');
  // Votes on our own poll count, our own vote included.
  assert.equal((await vote([0, 2], created.id)).statusCode, 200);
  await f.hook(voteEvent(created.id, ['Pasta'], { id: 'O1', sender: '77@lid', alt: null }));
  await until(async () => (await find(created.id))!.pollResults.counts[1] === 1);
  assert.deepEqual((await find(created.id))!.pollResults.counts, [1, 1, 1]);
  // A question too long to carry the name goes after a name marker, unchanged.
  const long = { clientId: randomUUID(), name: 'Q'.repeat(252), options: ['A', 'B'], multiple: false };
  const texts = f.data.texts.length;
  assert.equal((await request(f.child, 'groups/' + allowed + '/polls', 'POST', long)).statusCode, 200);
  assert.equal(f.data.texts.length, texts + 1);
  assert.equal(f.data.texts.at(-1)!.text, 'Dana · סקר');
  assert.equal(f.data.polls.at(-1)!.poll.name, 'Q'.repeat(252));
  assert.equal(f.data.polls.at(-1)!.reply_to, f.data.texts.at(-1)!.id);
  assert.equal(f.data.polls.at(-1)!.poll.multipleAnswers, false);
  // The parent's polls carry no name.
  assert.equal((await request(f.parent, 'groups/' + allowed + '/polls', 'POST', { ...poll, clientId: randomUUID() })).statusCode, 200);
  assert.equal(f.data.polls.at(-1)!.poll.name, 'Pizza or pasta?');
  // WAHA's limits, checked before anything is sent.
  const polls = f.data.polls.length;
  for (const bad of [
    { name: 'Q', options: ['A'] },
    { name: 'Q', options: Array.from({ length: 13 }, (_, i) => 'O' + i) },
    { name: 'Q', options: ['A', ' A '] },
    { name: 'Q', options: ['A', 'B'.repeat(101)] },
    { name: 'Q'.repeat(256), options: ['A', 'B'] },
    { name: '   ', options: ['A', 'B'] },
    { name: 'Q', options: ['A', ''] },
  ]) assert.equal((await request(f.child, 'groups/' + allowed + '/polls', 'POST', { clientId: randomUUID(), multiple: false, ...bad })).statusCode, 400, JSON.stringify(bad));
  assert.equal((await request(f.child, 'groups/' + hidden + '/polls', 'POST', { ...poll, clientId: randomUUID() })).statusCode, 404);
  assert.equal(f.data.polls.length, polls);
});

test('a session made by an earlier version is updated to receive the poll vote events', async (t) => {
  const f = await fixture();
  t.after(() => f.close());
  const headers = { cookie: 'sid=' + f.parent.sid, origin: f.config.origin, 'x-csrf-token': f.parent.csrf };
  await f.app.inject({ method: 'POST', url: '/api/parent/connect', headers });
  await until(() => f.data.pulls > 0);
  assert.equal(f.data.updates.length, 0, 'a current session is left alone');
  const config = (f.data.session as any).config;
  config.webhooks[0].events = config.webhooks[0].events.filter((name: string) => !name.startsWith('poll.'));
  await f.hook();
  await until(() => f.data.updates.length === 1);
  const update = f.data.updates[0];
  assert.deepEqual(update.config.metadata, config.metadata);
  assert.deepEqual(update.config.webhooks[0].customHeaders, config.webhooks[0].customHeaders);
  assert.ok(update.config.webhooks[0].events.includes('poll.vote'));
  assert.ok(update.config.webhooks[0].events.includes('poll.vote.failed'));
  await f.hook();
  await delay(300);
  assert.equal(f.data.updates.length, 1);
});

test('the poll card votes for the family account, says so, and shows partial counts', async () => {
  const React = (await import('react')).default;
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { PollMessage } = await import('../web/PollMessage');
  const { familyVoteNotice, missedVotesNotice, providerResultsNotice } = await import('../src/poll-display.js');
  const card = (props: object) => renderToStaticMarkup(React.createElement(PollMessage, {
    question: '<b>Q</b>', options: ['Red', 'Blue'], results: { counts: [1, 3], partial: true }, ...props }));
  const single = card({ vote: { selectable: 1, myChoice: [1] }, onVote: async () => true });
  assert.equal((single.match(/type="radio"/g) || []).length, 2);
  assert.match(single, /<fieldset/);
  assert.match(single, /ההצבעה שלך: <bdi>Blue<\/bdi>/);
  assert.ok(single.includes(familyVoteNotice) && single.includes(providerResultsNotice));
  assert.match(single, /3 קולות/);
  assert.match(single, /&lt;b&gt;Q/);
  assert.ok(single.includes('ביטול ההצבעה'));
  const multiple = card({ vote: { selectable: 2, myChoice: [] }, results: { counts: [0, 0], partial: true, missed: true }, onVote: async () => true });
  assert.equal((multiple.match(/type="checkbox"/g) || []).length, 2);
  assert.ok(multiple.includes(missedVotesNotice) && multiple.includes('עוד לא הצבעת'));
  // Without a vote handler (no permission or provider) it shows the vote but offers no button.
  const view = card({ vote: { selectable: 1, myChoice: [] } });
  assert.doesNotMatch(view, /<button/);
  // A vote projection that does not fit the poll falls back to the read-only card.
  assert.ok(card({ vote: { selectable: 3, myChoice: [] } }).includes('סקר לקריאה בלבד'));
});

test('the new-poll form checks the same limits as WAHA before sending', async () => {
  const { pollProblems } = await import('../web/chat/PollSheet');
  const ok = pollProblems({ question: ' Q ', options: [' A', 'B '], multiple: false });
  assert.equal(ok.valid, true);
  assert.deepEqual([ok.question, ok.options], ['Q', ['A', 'B']]);
  assert.equal(pollProblems({ question: '', options: ['A', 'B'], multiple: false }).valid, false);
  assert.equal(pollProblems({ question: 'Q'.repeat(256), options: ['A', 'B'], multiple: false }).valid, false);
  assert.equal(pollProblems({ question: 'Q', options: ['A'], multiple: false }).problems.list !== undefined, true);
  assert.equal(pollProblems({ question: 'Q', options: ['A', ' A'], multiple: false }).problems.options[1], 'האפשרות הזאת כבר ברשימה.');
  assert.equal(pollProblems({ question: 'Q', options: ['A', 'B'.repeat(101)], multiple: false }).valid, false);
  assert.equal(pollProblems({ question: 'Q', options: ['A', ''], multiple: false }).valid, false);
});
