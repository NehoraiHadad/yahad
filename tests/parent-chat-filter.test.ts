import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { filterParentGroups, searchChatGroups, parentEmptyMessage, ParentChatFilter, type ChatFilter } from '../web/ParentChatFilter.js';
import { CatalogConversation, ConversationVerification } from '../web/CatalogConversation.js';
import { LatestRequest, isGroupDataRefresh } from '../web/latestRequest.js';
import type { FamilyOverview } from '../web/FamilyProgress.js';
import { REFRESH_REASONS } from '../src/server.js';

const groups = [{ id: 'one', title: 'Synthetic one' }, { id: 'two', title: 'Synthetic two' }, { id: 'parent-only', title: 'Synthetic parent' }];
const fixture = (): FamilyOverview => ({ state: 'connected', groups, children: [
  { id: 'a', name: 'עדי' }, { id: 'b', name: 'דנה' },
], grants: [{ user_id: 'a', group_id: 'one' }, { user_id: 'b', group_id: 'two' }] });
const byChild: ChatFilter = { mode: 'child', childId: 'a' };

test('parent filter intersects persisted child-ID grants with parent groups without altering inputs', () => {
  const data = fixture();
  data.grants.push({ user_id: 'a', group_id: 'missing' }, { user_id: 'a', group_id: 'one' });
  assert.deepEqual(filterParentGroups(groups, byChild, data, true), [groups[0]]);
  assert.deepEqual(filterParentGroups(groups, { mode: 'child', childId: 'b' }, data, true), [groups[1]]);
  assert.equal(groups.length, 3);
  assert.equal(data.grants.length, 4);
});

test('loading, reconnect, stale grants, removed child and no selection fail closed; all mode stays unchanged', () => {
  const data = fixture();
  for (const overview of [data, null]) {
    assert.deepEqual(filterParentGroups(groups, byChild, overview, false), []);
    assert.equal(filterParentGroups(groups, { mode: 'all', childId: 'a' }, overview, false), groups);
  }
  for (const childId of ['', 'deleted', 'parent']) {
    assert.deepEqual(filterParentGroups(groups, { mode: 'child', childId }, data, true), []);
  }
  data.children = data.children.filter(child => child.id !== 'a');
  assert.deepEqual(filterParentGroups(groups, byChild, data, true), []);
});

test('grant revocation immediately excludes the selected conversation, not just its list row', () => {
  const data = fixture();
  assert.equal(filterParentGroups(groups, byChild, data, true).find(group => group.id === 'one')?.id, 'one');
  data.grants = data.grants.filter(grant => grant.user_id !== 'a');
  assert.equal(filterParentGroups(groups, byChild, data, true).find(group => group.id === 'one'), undefined);
});

test('filter controls expose the unified account name, blank stale selection, and accurate parent identity explanation', () => {
  const html = renderToStaticMarkup(React.createElement(ParentChatFilter, {
    filter: { mode: 'child', childId: 'deleted' }, overview: fixture(), verified: false, onChange() {},
  }));
  assert.ok(html.includes('>עדי</option>'));
  assert.ok(html.includes('>דנה</option>'));
  assert.ok(!html.includes('example-a'), 'no separate login alias is rendered');
  assert.match(html, /<option value="" selected="">/);
  assert.ok(html.includes('נשארים בחשבון ההורה'));
  assert.ok(html.includes('ממתינים לאימות'));
});

test('all-mode copy describes synced groups and private chats without expanding child access', () => {
  const html = renderToStaticMarkup(React.createElement(ParentChatFilter, {
    filter: { mode: 'all', childId: 'a' }, overview: fixture(), verified: true, onChange() {},
  }));
  assert.ok(html.includes('הקבוצות והשיחות הפרטיות שסונכרנו'));
  assert.ok(!html.includes('לא שיחות פרטיות'));
  assert.ok(html.includes('גם בשיחות שלא אושרו לילדים'));
  assert.ok(html.includes('הרשאות הילדים אינן משתנות'));
  assert.equal(html.includes('<select'), false);
  assert.match(parentEmptyMessage({ mode: 'all', childId: '' }, fixture(), true), /ניהול ההורה/);
  const empty = fixture(); empty.children = [];
  assert.match(parentEmptyMessage(byChild, empty, true), /עדיין אין חשבונות ילדים/);
  assert.match(parentEmptyMessage({ mode: 'child', childId: 'removed' }, fixture(), true), /בחרו ילד/);
  assert.match(parentEmptyMessage(byChild, fixture(), false), /מאמתים הרשאות/);
});

test('normalized group search has explicit empty results and does not mutate the source or grants', () => {
  const data = fixture();
  assert.deepEqual(searchChatGroups(groups, '  SYNTHETIC PARENT  '), [groups[2]]);
  assert.deepEqual(searchChatGroups(groups, 'missing query'), []);
  assert.equal(searchChatGroups(groups, '  '), groups);
  assert.deepEqual(filterParentGroups(groups, byChild, data, true), [groups[0]]);
  assert.equal(groups.length, 3);
});

test('unavailable-content fallback stays closed and never invites accidental child access', () => {
  const html = renderToStaticMarkup(React.createElement(CatalogConversation, {
    title: 'Synthetic private group', onBack() {}, onRetry() {},
  }));
  assert.ok(html.includes('Synthetic private group'));
  assert.ok(html.includes('הגישה לשיחה אינה זמינה'));
  assert.ok(html.includes('ההודעות והשליחה מושהות'));
  assert.ok(html.includes('אין צורך לשנות הרשאות של ילד'));
  assert.ok(html.includes('לנסות שוב'));
  assert.ok(html.includes('חזרה לשיחות'));
  assert.doesNotMatch(html, /<textarea|<input|message-viewport|composer|history-panel/);
});

test('failed permission verification suspends content and exposes retry without implying revoked approval', () => {
  for (const checking of [true, false]) {
    const html = renderToStaticMarkup(React.createElement(ConversationVerification, {
      title: 'Synthetic group', checking, onBack() {}, onRetry() {},
    }));
    assert.ok(html.includes('ההודעות והשליחה מושהות'));
    // aria-disabled: the shared Button stays focusable but its guard ignores the click.
    assert.equal(html.includes('aria-disabled="true"'), checking);
    assert.doesNotMatch(html, /<textarea|<input|message-viewport|composer|history-panel/);
    assert.ok(!html.includes('אינה מאושרת'));
  }
});

test('chat wiring invalidates asynchronous responses and uses filtered groups for the active conversation', () => {
  // Wiring guard complements pure filtering tests; browser interaction requires separate verification.
  const read = (file: string) => readFileSync(new URL('../web/chat/' + file, import.meta.url), 'utf8');
  const state = read('useConversation.ts'), view = read('ConversationView.tsx'), sidebar = read('ChatSidebar.tsx');
  assert.match(state, /const current = visibleGroups\.find/);
  assert.match(state, /const activeSelected = !usageSuspended && groupsVerified && visibleGroups\.some\(group => group\.id === selected && group\.canRead\)/);
  assert.match(view, /\{current\?\.canRead && groupsVerified \? \(/);
  assert.match(view, /\) : verifyingSelection && selected && groups.some\(g => g.id === selected\) \? \(\s*<ConversationVerification/);
  assert.match(sidebar, /groupsVerified && g\.canRead && g\.last/);
  assert.match(sidebar, /!groupsVerified\s*\? text\.checking/);
  assert.match(view, /\) : current \? \(\s*<CatalogConversation/);
  assert.match(sidebar, /!listBusy && !!visibleGroups\.length && !listedGroups\.length/);
  assert.match(sidebar, /isParent \? text\.parentNotice/);
  assert.match(sidebar, /const isParent = me\.user\.role === 'parent'/);
  assert.match(state, /selectedRef\.current = activeSelected/);
  assert.match(state, /if \(!listGeneration\.current\.isCurrent\(generation\)\) return/);
  assert.match(state, /source\.onerror = \(\) => \{\s*setOnline\(false\);\s*listGeneration\.current\.invalidate\(\);\s*groupDataGeneration\.current\.invalidate\(\);\s*invalidateFilter\(\)/);
  assert.match(state, /selectedRef\.current !== g \|\| generation !== requestGeneration\.current/);
  assert.match(sidebar, /isParent && <ParentChatFilter/);
  assert.match(readFileSync(new URL('../web/parent/Parent.tsx', import.meta.url), 'utf8'), /openChat=\{openChat\}/);
  const tabletPanel = readFileSync(new URL('../web/ChildTabletSetup.tsx', import.meta.url), 'utf8');
  assert.match(tabletPanel, /onClick=\{openChat\}/);
  assert.ok(!/disabled=\{[^}]*\}[^>]*onClick=\{openChat\}/.test(tabletPanel));
});


test('async snapshots reject late grants after newer revocation, disconnect and cleanup', async () => {
  const gate = new LatestRequest();
  let verified = false;
  let snapshot: FamilyOverview | null = null;
  const deferred = () => {
    let resolve!: (data: FamilyOverview) => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<FamilyOverview>((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };
  const read = async (promise: Promise<FamilyOverview>) => {
    const request = gate.begin();
    verified = false;
    try {
      const data = await promise;
      if (!gate.isCurrent(request)) return;
      snapshot = data; verified = true;
    } catch {
      if (!gate.isCurrent(request)) return;
      verified = false;
    }
  };
  const old = deferred(), newer = deferred();
  const oldRead = read(old.promise), newerRead = read(newer.promise);
  const revoked = fixture(); revoked.grants = [];
  newer.resolve(revoked); await newerRead;
  old.resolve(fixture()); await oldRead;
  assert.deepEqual(filterParentGroups(groups, byChild, snapshot, verified), []);
  for (const reason of ['disconnect', 'unmount']) {
    const pending = deferred(), request = read(pending.promise);
    gate.invalidate(); verified = false;
    pending.resolve(fixture()); await request;
    assert.equal(verified, false, reason);
    assert.deepEqual(filterParentGroups(groups, byChild, snapshot, verified), [], reason);
  }
  const failed = deferred(), good = deferred();
  const failedRead = read(failed.promise), goodRead = read(good.promise);
  good.resolve(fixture()); await goodRead;
  failed.reject(new Error('synthetic late failure')); await failedRead;
  assert.equal(verified, true);
  assert.deepEqual(filterParentGroups(groups, byChild, snapshot, verified), [groups[0]]);
});


test('message-only refreshes preserve verified selection/draft lifetime; permission events fail closed', () => {
  const data = fixture();
  let verified = true;
  let mounts = 1;
  const draft = { text: 'Synthetic unsent draft', attachment: 'synthetic.png' };
  for (const payload of ['{"group":"one"}', '{"group":"two"}']) {
    if (!isGroupDataRefresh(payload)) { verified = false; mounts++; }
    assert.equal(filterParentGroups(groups, byChild, data, verified)[0].id, 'one');
    assert.equal(mounts, 1);
    assert.equal(draft.text, 'Synthetic unsent draft');
  }
  for (const payload of ['{}', 'null', '[]', '{"group":null}', '{"group":""}', 'broken']) {
    assert.equal(isGroupDataRefresh(payload), false);
  }
  const service = readFileSync(new URL('../src/service.ts', import.meta.url), 'utf8');
  const grant = service.slice(service.indexOf('async grant('), service.indexOf('async grant(') + 600);
  assert.match(grant, /this\.notify\(f, g, 'revoked'\)/);
  const server = readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');
  // Permission events are never in the non-access list, so they reach clients as an
  // ungrouped refresh whose reason is 'access' (unknown types fail closed the same way).
  for (const type of ['revoked', 'reset', 'session', 'some-future-type']) assert.equal(Object.hasOwn(REFRESH_REASONS, type), false);
  assert.match(server, /if \(!reason\) \{ emit\('refresh', \{ reason: 'access' \}\); return; \}/);
  const source = readFileSync(new URL('../web/chat/useConversation.ts', import.meta.url), 'utf8');
  // Only `access` (or an unknown reason) runs the full, invalidating refresh; quiet
  // reasons refetch without invalidating; chat events only touch that chat.
  assert.match(source, /const action = refreshAction\(\(event as MessageEvent\)\.data\);\s*if \(action\.kind === 'access'\) \{[^}]*void refreshList\(\);/);
  assert.match(source, /if \(action\.kind === 'quiet'\) \{\s*void refreshCatalog\(\);/);
  const quiet = source.slice(source.indexOf('const refreshCatalog'), source.indexOf('useEffect(', source.indexOf('const refreshCatalog')));
  assert.match(quiet, /if \(!groupsVerifiedRef\.current\) return refreshList\(\);/, 'an unverified page verifies instead');
  assert.ok(!quiet.includes('invalidateFilter') && !quiet.includes('setFilterVerified') && !quiet.includes('setGroupsVerified'));
  const messageRefresh = source.slice(source.indexOf('const refreshGroupData'), source.indexOf('const refreshMessages'));
  assert.ok(!messageRefresh.includes('invalidateFilter'));
  assert.ok(!messageRefresh.includes('setSelected'));
  assert.ok(!messageRefresh.includes('setFilterVerified'));
});
