import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { filterParentGroups, searchChatGroups } from '../web/ParentChatFilter.js';
import { compareChatActivity } from '../web/chatOrder.js';
import { LatestRequest } from '../web/latestRequest.js';
import { unreadAnchor } from '../web/chat/conversationLayout.js';

// Execute the actual useConversation hooks/handlers (all of Chat's conversation state) with synthetic deferred API responses.
// This verifies state/race behavior; it is not a browser layout or focus test.
function harness(role: 'parent' | 'child' = 'parent') {
  const source = readFileSync(new URL('../web/chat/useConversation.ts', import.meta.url), 'utf8');
  const start = source.indexOf('function useConversation('), end = source.indexOf('  return {\n    budget,', start);
  assert.ok(start >= 0 && end > start);
  const code = ts.transpileModule(`${source.slice(start, end)}return {
    visibleGroups, listedGroups, activeSelected, current, composerGroup, verifyingSelection, selectedRef, requestGeneration,
    chatFilter, query, changeFilter, refreshList, refreshGroupData, refreshMessages,
    setSelected, setQuery, setGroups, setFilterOverview, setFilterVerified, setMessages, messages,
    setGroupsVerified, groupsVerified, groupsChecking, find, clearResults, results, setSearch, refreshCatalog, revoked, unread, jump, jumpTo, cursor, selectGroup,
    usageVerifying, usageSuspended, needsRefresh, listBusy, groups
  }; }; useConversation;`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
  const slots: any[] = [], effects: (() => void)[] = [], requests: { path: string; resolve: (value: any) => void; reject: (error: Error) => void }[] = [];
  let cursor = 0;
  const budget = { suspended: false, suspendedRef: { current: false }, activation: { current: 0 }, reconcile() {} };
  const useConversation = vm.runInNewContext(code, {
    useState(value: any) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof value === 'function' ? value() : value;
      return [slots[index], (next: any) => { slots[index] = typeof next === 'function' ? next(slots[index]) : next; }];
    },
    useRef(value: any) { const index = cursor++; return slots[index] ||= { current: value }; },
    useCallback(fn: any) { return fn; },
    useEffect(fn: () => void, deps: any[]) {
      const index = cursor++, previous = slots[index];
      slots[index] = deps;
      // The SSE mount is unrelated to this local state harness.
      if (fn.toString().includes('new EventSource')) return;
      if (!previous || deps.some((dep, i) => !Object.is(dep, previous[i]))) effects.push(fn);
    },
    api: (path: string) => new Promise((resolve, reject) => requests.push({ path, resolve, reject })),
    filterParentGroups, searchChatGroups, LatestRequest, draftChats: () => [], discardDraft() {}, compareChatActivity, unreadAnchor, useVisibleChatRead() {}, setTimeout() {}, clearTimeout() {},
    useUsageBudget: () => budget,
    document: { visibilityState: 'hidden' },
  });
  const render = () => { cursor = 0; return useConversation({ me: { user: { id: role, role }, capabilities: {} }, overlayOpen: false, onError() {}, onMe() {} }); };
  const flush = () => { let value = render(); while (effects.length) { effects.splice(0).forEach(fn => fn()); value = render(); } return value; };
  return { render, flush, requests, budget };
}
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const knownGroups = [{ id: 'approved', title: 'Synthetic approved', canRead: true }, { id: 'catalog', title: 'Synthetic catalog', canRead: false }];

test('revocation closes content immediately and rejects late messages; new approval reopens through a fresh read', async () => {
  const h = harness();
  let state = h.flush();
  state.setGroups(knownGroups); state.setGroupsVerified(true); state.setSelected('approved');
  state = h.flush();
  assert.equal(state.activeSelected, 'approved');
  assert.equal(h.requests.length, 1);
  const oldGeneration = state.requestGeneration.current;
  state.setMessages([{ id: 'old-visible-message' }]);
  state.setGroups(knownGroups.map(g => ({ ...g, canRead: false })));
  state = h.render();
  assert.equal(state.current.id, 'approved', 'catalog details remain selected');
  assert.equal(state.current.canRead, false);
  assert.equal(state.activeSelected, null);
  assert.equal(state.selectedRef.current, null, 'response guard closes during render, before effects');
  state = h.flush();
  assert.ok(state.requestGeneration.current > oldGeneration);
  assert.equal(state.messages.length, 0);
  h.requests[0].resolve({ messages: [{ id: 'late', time: 1 }], cursor: null });
  await tick();
  assert.equal(h.flush().messages.length, 0, 'old content must not return after revocation');
  state.setGroups(knownGroups);
  state = h.flush();
  assert.equal(state.activeSelected, 'approved');
  assert.equal(h.requests.length, 2, 'new permission requires new content request');
  h.requests[1].resolve({ messages: [{ id: 'new', time: 2 }], cursor: null });
  await tick();
  assert.equal(h.flush().messages[0].id, 'new');
});

test('catalog selection never requests content; All resets child search and repeated clicks are inert', () => {
  const h = harness();
  let state = h.flush();
  state.setGroups(knownGroups); state.setGroupsVerified(true); state.setSelected('catalog');
  state = h.flush();
  assert.equal(state.current.id, 'catalog');
  assert.equal(state.activeSelected, null);
  assert.equal(h.requests.length, 0);
  state.changeFilter({ mode: 'child', childId: 'child-a' });
  state = h.flush();
  assert.equal(h.requests.length, 2, 'entering child mode validates groups and grants');
  state.setQuery('old child search');
  state = h.flush();
  state.changeFilter({ mode: 'all', childId: 'child-a' });
  state = h.flush();
  assert.equal(state.query, '');
  assert.equal(state.current, undefined);
  assert.equal(state.listedGroups.length, 2);
  const generation = state.requestGeneration.current;
  state.changeFilter({ mode: 'all', childId: 'child-a' });
  state = h.flush();
  assert.equal(state.requestGeneration.current, generation);
  assert.equal(h.requests.length, 2, 'repeated All never starts duplicate work');
});

test('failed permission refresh stays closed in All mode and late message-only snapshots cannot reopen it', async () => {
  const h = harness();
  let state = h.flush();
  state.setGroups(knownGroups); state.setGroupsVerified(true); state.setSelected('approved');
  state = h.flush();
  state.setMessages([{ id: 'old-visible' }]);
  const oldGroupRead = state.refreshGroupData();
  assert.equal(h.requests[1].path, '/groups');
  const permissionRead = state.refreshList();
  state = h.flush();
  assert.equal(state.groupsVerified, false);
  assert.equal(state.groupsChecking, true);
  assert.equal(state.selectedRef.current, null);
  assert.equal(state.messages.length, 0);
  assert.equal(state.visibleGroups.length, 2, 'catalog names remain visible while content is suspended');
  await state.refreshGroupData();
  assert.equal(h.requests.length, 4, 'message events cannot overtake the pending full snapshot');
  h.requests[0].resolve({ messages: [{ id: 'late-content', time: 1 }], cursor: null });
  h.requests[1].resolve(knownGroups); await oldGroupRead;
  h.requests[2].reject(new Error('Synthetic offline failure'));
  h.requests[3].resolve({ children: [], grants: [], groups: [] });
  await permissionRead; await tick();
  state = h.flush();
  assert.equal(state.groupsVerified, false);
  assert.equal(state.groupsChecking, false);
  assert.equal(state.current.canRead, true, 'old metadata can remain, but not authorize content');
  assert.equal(state.activeSelected, null);
  assert.equal(state.messages.length, 0);
  await state.refreshGroupData();
  assert.equal(h.requests.length, 4, 'message events cannot clear failed permission state');

  const retry = state.refreshList();
  h.requests[4].resolve(knownGroups.map(group => ({ ...group, canRead: false })));
  h.requests[5].resolve({ children: [], grants: [], groups: [] });
  await retry;
  state = h.flush();
  assert.equal(state.groupsVerified, true);
  assert.equal(state.current.canRead, false);
  assert.equal(state.activeSelected, null);
  assert.equal(state.messages.length, 0);
});

test('only newest full snapshot restores content; ordinary messages do not reset verified conversation state', async () => {
  const h = harness();
  let state = h.flush();
  const oldRead = state.refreshList(), newRead = state.refreshList();
  h.requests[2].resolve(knownGroups);
  h.requests[3].resolve({ children: [], grants: [], groups: [] });
  await newRead;
  h.requests[0].resolve([]);
  h.requests[1].resolve({ children: [], grants: [], groups: [] });
  await oldRead;
  state = h.flush();
  assert.equal(state.groupsVerified, true);
  assert.equal(state.visibleGroups.length, 2);
  state.setSelected('approved');
  state = h.flush();
  h.requests[4].resolve({ messages: [{ id: 'saved', time: 1 }], cursor: null });
  await tick();
  state = h.flush();
  const generation = state.requestGeneration.current;
  const messageUpdate = state.refreshGroupData();
  state = h.flush();
  assert.equal(state.groupsVerified, true);
  assert.equal(state.activeSelected, 'approved');
  h.requests[5].resolve(knownGroups);
  await messageUpdate;
  state = h.flush();
  assert.equal(state.requestGeneration.current, generation, 'no content/composer lifecycle reset for message updates');
  assert.equal(state.messages[0].id, 'saved');
  assert.equal(h.requests.length, 6, 'message-only list update does not request history or permissions again');
});

test('removed catalog selection stays cleared when the group reappears later', async () => {
  const h = harness();
  let state = h.flush();
  state.setGroups(knownGroups); state.setGroupsVerified(true); state.setSelected('catalog');
  state = h.flush();
  assert.equal(state.current.id, 'catalog');
  const removed = state.refreshList();
  h.requests[0].resolve([knownGroups[0]]);
  h.requests[1].resolve({ children: [], grants: [], groups: [] });
  await removed;
  state = h.flush();
  assert.equal(state.current, undefined);
  const restored = state.refreshList();
  h.requests[2].resolve(knownGroups);
  h.requests[3].resolve({ children: [], grants: [], groups: [] });
  await restored;
  state = h.flush();
  assert.equal(state.visibleGroups.length, 2);
  assert.equal(state.current, undefined, 'reappearing catalog entries do not silently reopen');
});

test('parent-only conversation opens in All, survives child-grant refresh and repeated All, and retries failed verification safely', async () => {
  const h = harness();
  const parentGroups = knownGroups.map(group => ({ ...group, canRead: true }));
  let state = h.flush();
  state.setGroups(parentGroups); state.setGroupsVerified(true); state.setSelected('catalog');
  state = h.flush();
  assert.equal(state.activeSelected, 'catalog');
  assert.equal(h.requests[0].path, '/groups/catalog/messages');
  h.requests[0].resolve({ messages: [{ id: 'parent-visible', time: 1 }], cursor: null });
  await tick(); state = h.flush();
  state.changeFilter({ mode: 'all', childId: '' });
  state = h.flush();
  assert.equal(h.requests.length, 1, 'repeat All neither reloads nor closes the parent-only conversation');
  const childRevocation = state.refreshList();
  state = h.flush(); assert.equal(state.activeSelected, null, 'content suspends during permissions verification');
  h.requests[1].resolve(parentGroups);
  h.requests[2].resolve({ children: [{ id: 'child-a', name: 'Synthetic child' }], grants: [], groups: [] });
  await childRevocation; state = h.flush();
  assert.equal(state.activeSelected, 'catalog', 'no child grant is needed for parent');
  h.requests[3].resolve({ messages: [{ id: 'after-child-revoke', time: 2 }], cursor: null });
  await tick(); state = h.flush();
  const failed = state.refreshList();
  h.requests[4].reject(new Error('Synthetic offline'));
  h.requests[5].resolve({ children: [], grants: [], groups: [] });
  await failed; state = h.flush();
  assert.equal(state.groupsVerified, false); assert.equal(state.activeSelected, null);
  assert.equal(state.messages.length, 0);
  const retry = state.refreshList();
  h.requests[6].resolve(parentGroups); h.requests[7].resolve({ children: [], grants: [], groups: [] });
  await retry; state = h.flush();
  assert.equal(state.activeSelected, 'catalog');
  h.requests[8].resolve({ messages: [{ id: 'fresh-after-retry', time: 3 }], cursor: null });
  await tick(); state = h.flush();
  assert.equal(state.messages[0].id, 'fresh-after-retry');
});


test('temporary verification retains only composer identity; confirmed revocation or navigation destroys it', async () => {
  const h = harness(); let state = h.flush();
  state.setGroups(knownGroups); state.setGroupsVerified(true); state.setSelected('approved');
  state = h.flush(); assert.equal(state.composerGroup.id, 'approved');
  const checking = state.refreshList(); state = h.flush();
  assert.equal(state.activeSelected, null, 'content and send permission fail closed');
  assert.equal(state.composerGroup.id, 'approved', 'local composer can remain mounted, hidden');
  assert.equal(state.messages.length, 0);
  const pending = h.requests.filter(r => r.path === '/groups').at(-1)!;
  pending.resolve(knownGroups.map(g => ({ ...g, canRead: false })));
  h.requests.filter(r => r.path === '/parent/overview').at(-1)!.resolve({ children: [], groups: [], grants: [] });
  await checking; state = h.flush();
  assert.equal(state.composerGroup, undefined, 'verified denial destroys the draft');
  state.setGroups(knownGroups); state.setSelected('approved'); state = h.flush();
  assert.equal(state.composerGroup.id, 'approved');
  state.setSelected(null); assert.equal(h.flush().composerGroup, undefined, 'leaving the group destroys local draft');
});

test('child-filter verification retains the selected composer without retaining visible conversation content', () => {
  const h = harness(); let state = h.flush();
  state.changeFilter({ mode: 'child', childId: 'synthetic-child' }); state = h.flush();
  state.setGroups(knownGroups); state.setGroupsVerified(true);
  state.setFilterOverview({ children: [{ id: 'synthetic-child', name: 'Synthetic' }], groups: knownGroups, grants: [{ user_id: 'synthetic-child', group_id: 'approved' }] });
  state.setFilterVerified(true); state.setSelected('approved'); state = h.flush();
  assert.equal(state.activeSelected, 'approved'); assert.equal(state.composerGroup.id, 'approved');
  state.setFilterVerified(false); state = h.flush();
  assert.equal(state.current, undefined); assert.equal(state.activeSelected, null);
  assert.equal(state.verifyingSelection, true); assert.equal(state.composerGroup.id, 'approved');
  state.setFilterOverview({ children: [{ id: 'synthetic-child', name: 'Synthetic' }], groups: knownGroups, grants: [] });
  state.setFilterVerified(true); state = h.flush();
  assert.equal(state.composerGroup, undefined, 'confirmed filter removal destroys suspended local draft');
});

test('a renewed child lease cannot reveal chats until a fresh permission snapshot confirms that activation', async () => {
  const h = harness('child'); let state = h.flush();
  h.requests[0].resolve(knownGroups); await tick(); state = h.flush();
  state.setSelected('approved'); state = h.flush(); assert.equal(state.activeSelected, 'approved');
  const staleMessages = h.requests.filter(r => r.path.endsWith('/messages')).at(-1)!;
  h.budget.suspended = true; h.budget.suspendedRef.current = true; state = h.flush();
  assert.equal(state.activeSelected, null); assert.equal(state.composerGroup.id, 'approved');
  h.budget.suspended = false; h.budget.suspendedRef.current = false; h.budget.activation.current++;
  state = h.render(); assert.equal(state.activeSelected, null, 'even before effects, the old permission epoch cannot reopen content');
  state = h.flush(); assert.equal(state.composerGroup.id, 'approved');
  staleMessages.resolve({ messages: [{ id: 'stale-before-pause', time: 1 }], cursor: null }); await tick();
  assert.equal(h.flush().messages.length, 0);
  h.requests.filter(r => r.path === '/groups').at(-1)!.resolve([]); await tick(); state = h.flush();
  assert.equal(state.activeSelected, null); assert.equal(state.composerGroup, undefined, 'a newly confirmed revocation destroys the local draft');
});


test('quiet catalog, connection or identity refresh keeps the open chat, its content and its composer', async () => {
  const h = harness();
  let state = h.flush();
  state.setGroups(knownGroups); state.setGroupsVerified(true); state.setSelected('approved');
  state = h.flush();
  h.requests[0].resolve({ messages: [{ id: 'visible', time: 1 }], cursor: null });
  await tick(); state = h.flush();
  const generation = state.requestGeneration.current;
  const quiet = state.refreshCatalog();
  state = h.flush();
  assert.equal(state.groupsVerified, true, 'nothing is hidden while the catalog reloads');
  assert.equal(state.activeSelected, 'approved');
  assert.equal(state.messages.length, 1);
  assert.deepEqual(h.requests.slice(1).map(r => r.path), ['/groups', '/parent/overview']);
  h.requests[1].resolve([...knownGroups, { id: 'new', title: 'Synthetic new', canRead: true }]);
  h.requests[2].resolve({ children: [], grants: [], groups: [] });
  await quiet; state = h.flush();
  assert.equal(state.visibleGroups.length, 3);
  assert.equal(state.requestGeneration.current, generation, 'no content or composer reset');
  assert.equal(state.messages[0].id, 'visible');
  assert.equal(state.composerGroup.id, 'approved');
  assert.equal(h.requests.length, 3, 'messages are not reloaded');
});

test('a quiet refresh without a verified snapshot verifies instead of trusting old data', () => {
  const h = harness('child');
  let state = h.flush();
  const before = h.requests.length;
  void state.refreshCatalog(); state = h.flush();
  assert.equal(state.groupsChecking, true);
  assert.equal(h.requests.length, before + 1);
});

test('revocation of the open chat empties it, then names it as gone until another chat opens', async () => {
  const h = harness('child');
  let state = h.flush();
  h.requests[0].resolve(knownGroups); await tick(); state = h.flush();
  state.selectGroup('approved'); state = h.flush();
  h.requests[1].resolve({ messages: [{ id: 'visible', time: 1 }], cursor: null }); await tick(); state = h.flush();
  assert.equal(state.messages.length, 1);
  const revoke = state.refreshList(); state = h.flush();
  assert.equal(state.messages.length, 0, 'content is gone before the server answers');
  assert.equal(state.activeSelected, null);
  h.requests[2].resolve([knownGroups[1]]); await revoke; state = h.flush();
  assert.equal(state.revoked.id, 'approved'); assert.equal(state.revoked.title, 'Synthetic approved');
  assert.equal(state.composerGroup, undefined, 'the draft goes with the chat');
  state.selectGroup('catalog'); state = h.flush();
  assert.equal(state.revoked, null);
});

test('a chat opens at its first unread message, and a quote jump loads older pages until it finds the original', async () => {
  const h = harness('child');
  let state = h.flush();
  h.requests[0].resolve([{ ...knownGroups[0], unreadCount: 2 }]); await tick(); state = h.flush();
  state.selectGroup('approved'); state = h.flush();
  const page = [{ id: 'a', time: 1 }, { id: 'b', time: 2, fromMe: true }, { id: 'c', time: 3 }, { id: 'd', time: 4 }];
  h.requests[1].resolve({ messages: page, cursor: 'older-1' }); await tick(); state = h.flush();
  assert.equal(state.unread.id, 'c'); assert.equal(state.unread.count, 2);
  const found = state.jumpTo('original');
  h.requests[2].resolve({ messages: [{ id: 'x', time: 0.5 }], cursor: 'older-2' }); await tick();
  assert.match(h.requests[3].path, /cursor=older-2$/);
  h.requests[3].resolve({ messages: [{ id: 'original', time: 0.1 }], cursor: null });
  assert.equal(await found, true);
  state = h.flush();
  assert.equal(state.messages[0].id, 'original');
  assert.equal(state.jump.id, 'original');
  assert.equal(await state.jumpTo('never-there'), false, 'no more pages: the original is not reachable');
});

test('a child whose list fails to load sees the error and retry, and still no chat content', async () => {
  const h = harness('child');
  let state = h.flush();
  assert.equal(state.usageVerifying, true, 'the curtain covers the first load');
  assert.deepEqual(h.requests.map(r => r.path), ['/groups']);
  h.requests[0].resolve(knownGroups);
  await tick();
  state = h.flush();
  assert.equal(state.usageVerifying, false);
  state.setSelected('approved');
  state = h.flush();
  assert.equal(state.activeSelected, 'approved');
  h.requests[1].resolve({ messages: [{ id: 'before-pause', time: 1 }], cursor: null });
  await tick();
  assert.equal(h.flush().messages.length, 1);

  // Usage pauses and resumes (a new activation); the list then fails to load.
  h.budget.suspended = true; h.budget.suspendedRef.current = true;
  state = h.flush();
  h.budget.suspended = false; h.budget.suspendedRef.current = false; h.budget.activation.current = 1;
  state = h.flush();
  assert.equal(state.usageVerifying, true);
  const listRequest = h.requests.length - 1;
  assert.equal(h.requests[listRequest].path, '/groups');
  h.requests[listRequest].reject(new Error('offline'));
  await tick();
  state = h.flush();
  assert.equal(state.usageVerifying, false, 'the checking curtain does not hide the failure');
  assert.equal(state.usageSuspended, false);
  assert.equal(state.needsRefresh, true, 'the list shows its error and retry');
  assert.equal(state.listBusy, false);
  assert.equal(state.groupsVerified, false);
  assert.equal(state.groups.length, 0, 'no list from before the pause');
  assert.equal(state.visibleGroups.length, 0);
  assert.equal(state.activeSelected, null);
  assert.equal(state.current, undefined);
  assert.equal(state.verifyingSelection, true);
  assert.equal(h.requests.filter(r => r.path.includes('/messages')).length, 1, 'no content was requested');

  // Retry: content returns only through a verified list and a fresh read.
  void state.refreshList();
  const retry = h.requests[h.requests.length - 1];
  assert.equal(retry.path, '/groups');
  retry.resolve(knownGroups);
  await tick();
  state = h.flush();
  assert.equal(state.groupsVerified, true);
  assert.equal(state.needsRefresh, false);
});

async function openedChat() {
  const h = harness();
  let state = h.flush();
  state.setGroups(knownGroups); state.setGroupsVerified(true); state.setSelected('approved');
  state = h.flush();
  return { h, state };
}

test('an older message response never replaces a newer one: refreshes of one chat run one at a time', async () => {
  const { h } = await openedChat();
  const first = h.flush().refreshMessages('approved'), second = h.flush().refreshMessages('approved');
  assert.equal(h.requests.length, 1, 'both wait for the opening request');
  h.requests[0].resolve({ messages: [{ id: 'a', time: 1, text: 'before edit' }], cursor: null });
  await tick(); await tick();
  assert.equal(h.requests.length, 2, 'one refresh follows for both callers');
  h.requests[1].resolve({ messages: [{ id: 'a', time: 1, text: 'after edit' }, { id: 'b', time: 2, text: 'new' }], cursor: null });
  await Promise.all([first, second]);
  assert.deepEqual(Array.from(h.flush().messages, (m: any) => m.text), ['after edit', 'new']);
  // A failed request must not block the next one.
  const failed = h.flush().refreshMessages('approved'); h.requests[2].reject(new Error('synthetic')); await failed;
  void h.flush().refreshMessages('approved'); assert.equal(h.requests.length, 4);
});

test('a slow search never replaces a newer one, nor reopens a search that was closed', async () => {
  const { h } = await openedChat();
  h.requests[0].resolve({ messages: [{ id: 'a', time: 1 }, { id: 'b', time: 2 }], cursor: null }); await tick();
  const submit = (text: string) => { h.flush().setSearch(text); void h.flush().find({ preventDefault() {} }); };
  submit('first'); submit('second');
  h.requests[2].resolve({ messages: [{ id: 'b', time: 2 }] }); await tick();
  h.requests[1].resolve({ messages: [{ id: 'a', time: 1 }] }); await tick();
  assert.deepEqual(Array.from(h.flush().results, (m: any) => m.id), ['b']);
  assert.equal(h.flush().jump.id, 'b');
  submit('third'); h.flush().clearResults();
  h.requests[3].resolve({ messages: [{ id: 'a', time: 1 }] }); await tick();
  assert.equal(h.flush().results, null); assert.equal(h.flush().jump.id, 'b');
});

test('when the opening request fails, the refresh after it opens the chat', async () => {
  const { h } = await openedChat();
  const next = h.flush().refreshMessages('approved');
  h.requests[0].reject(new Error('synthetic')); await tick(); await tick();
  h.requests[1].resolve({ messages: [{ id: 'a', time: 1 }], cursor: 'older' }); await next;
  assert.equal(h.flush().cursor, 'older', 'older pages stay reachable');
});

test('a new search stops the jump of the one before it', async () => {
  const { h } = await openedChat();
  h.requests[0].resolve({ messages: [{ id: 'b', time: 2 }], cursor: 'older' }); await tick(); h.flush();
  const submit = (text: string) => { h.flush().setSearch(text); void h.flush().find({ preventDefault() {} }); };
  submit('first'); h.requests[1].resolve({ messages: [{ id: 'old', time: 1 }] }); await tick(); h.flush();
  submit('second'); h.requests[3].resolve({ messages: [] }); await tick();
  h.requests[2].resolve({ messages: [{ id: 'old', time: 1 }], cursor: null }); await tick();
  assert.equal(h.flush().jump, null);
});
