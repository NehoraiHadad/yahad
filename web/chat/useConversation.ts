import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { PublicMessage } from '../../src/service';
import { api, setCsrf } from '../api';
import type { Group, Me } from '../app/types';
import { compareChatActivity } from '../chatOrder';
import { resilientEventStream } from '../eventStream';
import type { FamilyOverview } from '../FamilyProgress';
import { LatestRequest, refreshAction } from '../latestRequest';
import { discardDraft, draftChats } from './drafts';
import { unreadAnchor } from './conversationLayout';
import { filterParentGroups, searchChatGroups, type ChatFilter } from '../ParentChatFilter';
import { useUsageBudget } from '../useUsageBudget';
import { useVisibleChatRead } from '../useVisibleChatRead';

/** Chat list, permissions, selection, messages and live events for one signed-in account.
 * They share refs and effect order, so they stay together; components only render them. */
/** Opens a chat with its unread divider at 20% of the message area, measured against the area
 * itself (offsetTop counts from the nearest positioned ancestor, which also holds the banners).
 * Pictures and videos above it have no size until they load (the provider gives none), so the
 * position is set again as each loads, until the reader scrolls or the chat closes. */
function holdAtDivider(v: HTMLElement, divider: HTMLElement) {
  let placed = 0;
  const place = () => {
    v.scrollTop += divider.getBoundingClientRect().top - v.getBoundingClientRect().top - v.clientHeight * 0.2;
    placed = v.scrollTop;
  };
  const media = [...v.querySelectorAll<HTMLImageElement | HTMLVideoElement>('img, video')].filter((el) =>
    el.compareDocumentPosition(divider) & Node.DOCUMENT_POSITION_FOLLOWING &&
    !(el instanceof HTMLImageElement ? el.complete : el.readyState >= HTMLMediaElement.HAVE_METADATA));
  const loaded = () => { if (divider.isConnected) place(); else stop(); };
  const scrolled = () => { if (Math.abs(v.scrollTop - placed) > 1) stop(); };
  function stop() {
    for (const el of media) { el.removeEventListener('load', loaded); el.removeEventListener('loadedmetadata', loaded); el.removeEventListener('error', loaded); }
    v.removeEventListener('scroll', scrolled);
  }
  place();
  if (!media.length) return;
  for (const el of media) { el.addEventListener('load', loaded); el.addEventListener('loadedmetadata', loaded); el.addEventListener('error', loaded); }
  v.addEventListener('scroll', scrolled, { passive: true });
}

export function useConversation({
  me,
  onMe,
  routeGroup,
  onSelect,
  onError,
  overlayOpen,
}: {
  me: Me;
  onMe: (x: Me) => void;
  routeGroup?: string | null;
  onSelect?: (group: string | null) => void;
  onError: (error: unknown) => void;
  /** A dialog covers the messages, so they do not count as read. */
  overlayOpen: boolean;
}) {
  const budget = useUsageBudget(me.user.role === 'child', me.user.id);
  const [confirmedUsage, setConfirmedUsage] = useState(-1);
  const usageVerifying = me.user.role === 'child' && confirmedUsage !== budget.activation.current;
  const usageSuspended = budget.suspended || usageVerifying;
  const [groups, setGroups] = useState<Group[]>([]),
    [selected, setSelected] = useState<string | null>(routeGroup ?? null),
    [messages, setMessages] = useState<PublicMessage[]>([]),
    [cursor, setCursor] = useState<string | null>(null),
    [busy, setBusy] = useState(true),
    [listBusy, setListBusy] = useState(true),
    [online, setOnline] = useState(false),
    [typing, setTyping] = useState(false),
    [query, setQuery] = useState(''),
    [searchOpen, setSearchOpen] = useState(false),
    [search, setSearch] = useState(''),
    [results, setResults] = useState<PublicMessage[] | null>(null),
    [reply, setReply] = useState<PublicMessage | null>(null),
    [menu, setMenu] = useState<string | null>(null),
    [editing, setEditing] = useState<PublicMessage | null>(null),
    [oldBusy, setOldBusy] = useState(false),
    [newCount, setNewCount] = useState(0),
    [needsRefresh, setNeedsRefresh] = useState(false),
    // The unread divider is placed once when a chat opens and stays until it closes.
    [unread, setUnread] = useState<{ id: string; count: number } | null>(null),
    // A jump target (quote, search result): `n` repeats a jump to the same message.
    [jump, setJump] = useState<{ id: string; n: number } | null>(null),
    [searchIndex, setSearchIndex] = useState(-1),
    // Bumped by `history` events for the open chat and on reconnect; HistoryPanel refetches.
    [historyTick, setHistoryTick] = useState(0),
    // The chat that was open when a verified snapshot took it away.
    [revoked, setRevoked] = useState<{ id: string; title: string } | null>(null);
  useEffect(() => { if (routeGroup !== undefined) setSelected(routeGroup); }, [routeGroup]);
  const lastOpened = useRef<{ id: string; title: string } | null>(null), openUnread = useRef(0);
  const selectGroup = (group: string | null) => {
    if (group !== lastOpened.current?.id) lastOpened.current = null;
    setRevoked(null);
    setSelected(group);
    onSelect?.(group);
  };
  const [chatFilter, setChatFilter] = useState<ChatFilter>({ mode: 'all', childId: '' });
  const [filterOverview, setFilterOverview] = useState<FamilyOverview | null>(null);
  const [filterVerified, setFilterVerified] = useState(false);
  const [groupsVerified, setGroupsVerified] = useState(false), [groupsChecking, setGroupsChecking] = useState(false);
  const groupsVerifiedRef = useRef(groupsVerified);
  groupsVerifiedRef.current = groupsVerified;
  const filterRef = useRef(chatFilter), listGeneration = useRef(new LatestRequest()), groupDataGeneration = useRef(new LatestRequest()),
    searchRequest = useRef(new LatestRequest()), jumpRequest = useRef(new LatestRequest());
  filterRef.current = chatFilter;
  const visibleGroups = me.user.role === 'parent'
    ? filterParentGroups(groups, chatFilter, filterOverview, filterVerified) : groups;
  const listedGroups = searchChatGroups(visibleGroups, query).slice().sort(compareChatActivity);
  const activeSelected = !usageSuspended && groupsVerified && visibleGroups.some(group => group.id === selected && group.canRead) ? selected : null;
  const viewport = useRef<HTMLDivElement>(null),
    bottom = useRef<HTMLDivElement>(null),
    selectedRef = useRef(selected),
    nearBottom = useRef(true),
    requestGeneration = useRef(0),
    typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null),
    seenIds = useRef(new Set<string>()),
    composerPending = useRef(false),
    messagesRef = useRef(messages),
    cursorRef = useRef(cursor);
  messagesRef.current = messages;
  cursorRef.current = cursor;
  const composerBusyChanged = useCallback((value: boolean) => { composerPending.current = value; }, []);
  selectedRef.current = activeSelected;
  const verifyingSelection = usageSuspended || !groupsVerified || (me.user.role === 'parent' && chatFilter.mode === 'child' && !filterVerified);
  // Preserve only the local composer while verification is pending, never message content.
  // A confirmed removal/revocation destroys it, as does leaving this Chat/account.
  const composerGroup = (verifyingSelection ? groups : visibleGroups).find(g => g.id === selected && g.canRead);
  const current = visibleGroups.find((g) => g.id === selected),
    c = me.capabilities;
  const invalidateFilter = () => {
    setFilterVerified(false);
    groupsVerifiedRef.current = false;
    setGroupsVerified(false);
    selectedRef.current = null;
    requestGeneration.current++;
  };
  const changeFilter = (next: ChatFilter) => {
    if (next.mode === filterRef.current.mode && next.childId === filterRef.current.childId) return;
    filterRef.current = next;
    selectedRef.current = null;
    requestGeneration.current++;
    selectGroup(null);
    setQuery('');
    setChatFilter(next);
    // Never reuse a previously verified grant snapshot when entering a child view.
    if (next.mode === 'child') void refreshList();
  };
  const refreshList = useCallback(async () => {
    if (budget.suspendedRef.current) return;
    const usageActivation = budget.activation.current;
    const generation = listGeneration.current.begin();
    groupDataGeneration.current.invalidate();
    invalidateFilter();
    setGroupsChecking(true);
    try {
      const [data, overview] = await Promise.all([
        api<Group[]>('/groups'),
        me.user.role === 'parent' ? api<FamilyOverview>('/parent/overview').catch(() => null) : Promise.resolve(null),
      ]);
      if (!listGeneration.current.isCurrent(generation) || budget.suspendedRef.current || usageActivation !== budget.activation.current) return;
      setFilterOverview(overview);
      setFilterVerified(overview !== null);
      setGroups(data);
      setConfirmedUsage(usageActivation);
      groupsVerifiedRef.current = true;
      setGroupsVerified(true);
      setGroupsChecking(false);
      setNeedsRefresh(me.user.role === 'parent' && overview === null);
      setListBusy(false);
      // The open chat is gone or no longer readable: say so in its place (§5.2 Revocation).
      const opened = lastOpened.current;
      if (opened && !data.some(group => group.id === opened.id && group.canRead)) {
        lastOpened.current = null;
        setRevoked(opened);
      }
      // The same for drafts of chats that are not open. The open one is discarded by the
      // conversation, which first offers to copy it.
      for (const id of draftChats(me.user.id))
        if (id !== opened?.id && !data.some(group => group.id === id && group.canRead)) discardDraft(me.user.id, id);
      // Content invalidation clears selectedRef before the request. Reconcile
      // the raw selection separately so removed/readded catalog rows cannot reopen.
      setSelected(previous => previous && data.some(group => group.id === previous) ? previous : null);
    } catch (e) {
      if (!listGeneration.current.isCurrent(generation)) return;
      // Usage was checked for this activation even though the list was not: lift the
      // "checking" curtain so a child sees the list's error and retry. Access stays
      // unverified (groupsVerified false), and a child keeps no list from before, so
      // nothing of any chat shows until a load succeeds.
      if (me.user.role === 'child' && !budget.suspendedRef.current && usageActivation === budget.activation.current) {
        setGroups([]);
        setConfirmedUsage(usageActivation);
      }
      setGroupsChecking(false);
      setListBusy(false);
      setNeedsRefresh(true);
    }
  }, [me.user.id, me.user.role]);
  useEffect(() => {
    if (me.user.role !== 'child') return;
    invalidateFilter();
    listGeneration.current.invalidate(); groupDataGeneration.current.invalidate();
    if (!budget.suspended) void refreshList();
  }, [budget.suspended, me.user.role]);
  // Message-only events cannot change grants. Keep the composer mounted so incoming
  // messages and successful sends do not destroy a parent's unsent draft/attachment.
  const refreshGroupData = useCallback(async () => {
    // A message-only response must not race or bypass a full permission check.
    // Full refresh invalidates older reads; newer ones wait for its confirmation.
    if (!groupsVerifiedRef.current) return;
    const generation = groupDataGeneration.current.begin();
    try {
      const data = await api<Group[]>('/groups');
      if (!groupDataGeneration.current.isCurrent(generation)) return;
      setGroups(data);
    } catch { /* Full permission refresh/reconnect owns recovery and its stale flag. */ }
  }, []);
  // A provider read receipt shows others that the parent's account read: only as the parent's switch for a child allows.
  useVisibleChatRead(viewport, activeSelected, groupsVerified && !busy && results === null && !overlayOpen, !!c.read && me.sharing?.read !== false, messages, refreshGroupData);
  const fetching = useRef<{ group: string; generation: number; done: Promise<void>; next: Promise<void> | null } | null>(null);
  // Until the first page of the open chat arrives, every request is its opening one.
  const opening = useRef(false);
  const loadMessages = useCallback(
    async (g: string) => {
      const generation = requestGeneration.current;
      try {
        const data = await api<{ messages: PublicMessage[]; cursor: string | null }>(
          '/groups/' + encodeURIComponent(g) + '/messages',
        );
        if (selectedRef.current !== g || generation !== requestGeneration.current) return;
        const initial = opening.current;
        opening.current = false;
        const added = data.messages.filter((m) => !seenIds.current.has(m.id)).length;
        for (const m of data.messages) seenIds.current.add(m.id);
        setMessages((prev) => {
          const byId = new Map(prev.map((m) => [m.id, m]));
          if (initial) byId.clear();
          for (const m of data.messages) byId.set(m.id, m);
          return [...byId.values()].sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
        });
        const anchor = initial ? unreadAnchor(data.messages, openUnread.current) : null;
        if (initial) { setCursor(data.cursor); setUnread(anchor); }
        // A chat opens at its first unread message, not at the bottom (§4 Conversation).
        if (anchor) setTimeout(() => {
          const divider = viewport.current?.querySelector<HTMLElement>('[data-unread-divider]');
          const v = viewport.current;
          if (divider && v) holdAtDivider(v, divider);
          else bottom.current?.scrollIntoView({ behavior: 'instant' });
        }, 20);
        else if (initial || nearBottom.current)
          setTimeout(
            () => bottom.current?.scrollIntoView({ behavior: initial ? 'instant' : 'smooth' }),
            20,
          );
        else if (!initial && added > 0) setNewCount((n) => n + added);
        setBusy(false);
        // Local read state is updated only after visible message rows render.
      } catch (e) {
        if (selectedRef.current === g && generation === requestGeneration.current) {
          setBusy(false);
          onError(e);
        }
      }
    },
    [c.read, onError],
  );
  /** One request at a time per open chat, so an older answer can never replace a newer one.
   * A refresh asked for meanwhile runs once after it, and every caller waits for that one. */
  const refreshMessages = useCallback((g: string, initial = false): Promise<void> => {
    const running = fetching.current, generation = requestGeneration.current;
    if (initial) opening.current = true;
    if (running && running.group === g && running.generation === generation)
      return running.next ??= running.done.then(() => {
        if (selectedRef.current === g && generation === requestGeneration.current) return refreshMessages(g);
      });
    const run = { group: g, generation, done: Promise.resolve(), next: null as Promise<void> | null };
    fetching.current = run;
    return run.done = loadMessages(g).finally(() => { if (fetching.current === run) fetching.current = null; });
  }, [loadMessages]);
  // Catalog, connection and identity changes leave access as it was: refetch the list
  // (and the parent's filter snapshot) without invalidating, so the open chat keeps its
  // messages, scroll position and draft. Without a verified snapshot, verify instead.
  const refreshCatalog = useCallback(async () => {
    if (!groupsVerifiedRef.current) return refreshList();
    const generation = groupDataGeneration.current.begin();
    try {
      const [data, overview] = await Promise.all([
        api<Group[]>('/groups'),
        me.user.role === 'parent' ? api<FamilyOverview>('/parent/overview').catch(() => null) : Promise.resolve(null),
      ]);
      if (!groupDataGeneration.current.isCurrent(generation)) return;
      setGroups(data);
      if (overview) setFilterOverview(overview);
      setSelected(previous => previous && data.some(group => group.id === previous) ? previous : null);
    } catch { /* The next event or reconnect retries; nothing was hidden or shown. */ }
  }, [refreshList, me.user.role]);
  useEffect(() => {
    void refreshList();
    const source = resilientEventStream(() => new EventSource('/api/events'));
    let active = true;
    const refreshMe = () => void api<Me>('/me').then(m => {
      if (!active) return;
      // Another window signed in as someone else: the app switches accounts as a whole.
      if (m.user.id !== me.user.id) { window.dispatchEvent(new Event('session-changed')); return; }
      setCsrf(m.csrf); onMe(m);
    }).catch(() => {});
    source.addEventListener('ready', () => {
      refreshMe();
      setOnline(true);
      void refreshList();
      setHistoryTick((n) => n + 1);
      const g = selectedRef.current;
      if (g) void refreshMessages(g);
    });
    // The SSE reason contract (docs/handoff/server-core.md). Only `access`, or a reason
    // this code does not know, hides content and re-verifies; the rest keep the open chat.
    source.addEventListener('refresh', (event) => {
      const action = refreshAction((event as MessageEvent).data);
      if (action.kind === 'access') {
        // Clears selectedRef and the stream synchronously, before any response returns.
        void refreshList();
        refreshMe();
        return;
      }
      if (action.kind === 'quiet') {
        void refreshCatalog();
        refreshMe();
        return;
      }
      const g = selectedRef.current;
      if (action.kind === 'history') {
        if (action.group === g) setHistoryTick((n) => n + 1);
        return;
      }
      void refreshGroupData();
      if (g && (action.group === null || action.group === g)) void refreshMessages(g);
    });
    source.addEventListener('expired', () => window.dispatchEvent(new Event('session-expired')));
    source.addEventListener('typing', (e) => {
      if (JSON.parse((e as MessageEvent).data).group === selectedRef.current) {
        setTyping(true);
        if (typingTimer.current) clearTimeout(typingTimer.current);
        typingTimer.current = setTimeout(() => setTyping(false), 6000);
      }
    });
    // Someone stopping in another chat says nothing about the open one.
    source.addEventListener('paused', (e) => {
      if (JSON.parse((e as MessageEvent).data).group !== selectedRef.current) return;
      setTyping(false);
      if (typingTimer.current) clearTimeout(typingTimer.current);
    });
    source.addEventListener('usage', budget.reconcile);
    source.onerror = () => {
      setOnline(false);
      listGeneration.current.invalidate();
      groupDataGeneration.current.invalidate();
      invalidateFilter();
      setGroupsChecking(false);
    };
    return () => {
      active = false;
      listGeneration.current.invalidate();
      groupDataGeneration.current.invalidate();
      requestGeneration.current++;
      source.close();
      if (typingTimer.current) clearTimeout(typingTimer.current);
    };
  }, [me.user.id]);
  useEffect(() => {
    requestGeneration.current++;
    searchRequest.current.invalidate(); jumpRequest.current.invalidate();
    seenIds.current.clear();
    setMessages([]);
    setResults(null);
    setSearch('');
    setSearchOpen(false);
    setReply(null);
    setEditing(null);
    setMenu(null);
    setTyping(false);
    setNewCount(0);
    setCursor(null);
    setUnread(null);
    setJump(null);
    setSearchIndex(-1);
    nearBottom.current = true;
    if (activeSelected) {
      openUnread.current = current?.unreadCount ?? 0;
      lastOpened.current = { id: activeSelected, title: current?.title ?? '' };
      setRevoked(null);
      setBusy(true);
      void refreshMessages(activeSelected, true);
    }
  }, [activeSelected]);
  const action = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      if (selectedRef.current) await refreshMessages(selectedRef.current);
    } catch (e) {
      onError(e);
    }
  };
  /** One older page, merged into the stream. Returns the merged list, or null when the
   * chat changed or access was re-verified meanwhile. */
  const fetchOlder = async (g: string, gen: number, from: string) => {
    const data = await api<{ messages: PublicMessage[]; cursor: string | null }>(
      '/groups/' + encodeURIComponent(g) + '/messages?cursor=' + encodeURIComponent(from),
    );
    if (g !== selectedRef.current || gen !== requestGeneration.current) return null;
    const ids = new Set(data.messages.map((m) => m.id));
    const merged = [...data.messages, ...messagesRef.current.filter((m) => !ids.has(m.id))];
    messagesRef.current = merged;
    cursorRef.current = data.cursor;
    setMessages((prev) => [...data.messages, ...prev.filter((m) => !ids.has(m.id))]);
    setCursor(data.cursor);
    return merged;
  };
  const loadOlder = async () => {
    if (!selected || !cursor) return;
    setOldBusy(true);
    const g = selected,
      gen = requestGeneration.current,
      v = viewport.current,
      old = v?.scrollHeight || 0;
    try {
      if (!(await fetchOlder(g, gen, cursor))) return;
      setTimeout(() => {
        if (v) v.scrollTop += v.scrollHeight - old;
      }, 0);
    } catch (e) {
      onError(e);
    } finally {
      setOldBusy(false);
    }
  };
  /** Opens the stream at one message, loading older pages until it is there (§5.2 Jump).
   * Resolves false when the message cannot be reached. */
  const jumpTo = async (id: string): Promise<boolean> => {
    const g = selectedRef.current;
    if (!g) return false;
    const request = jumpRequest.current.begin();
    const gen = requestGeneration.current;
    let list = messagesRef.current, pages = 0;
    if (!list.some((m) => m.id === id) && cursorRef.current) setOldBusy(true);
    try {
      while (!list.some((m) => m.id === id) && cursorRef.current && pages++ < 40) {
        const merged = await fetchOlder(g, gen, cursorRef.current);
        if (!merged || !jumpRequest.current.isCurrent(request)) return false;
        list = merged;
      }
    } catch (e) {
      if (jumpRequest.current.isCurrent(request)) onError(e);
      return false;
    } finally {
      setOldBusy(false);
    }
    if (!list.some((m) => m.id === id) || !jumpRequest.current.isCurrent(request)) return false;
    nearBottom.current = false;
    setJump((j) => ({ id, n: (j?.n ?? 0) + 1 }));
    return true;
  };
  /** Forgets the results, and any search or jump still on its way. */
  const clearResults = () => {
    searchRequest.current.invalidate(); jumpRequest.current.invalidate();
    setResults(null);
    setSearchIndex(-1);
  };
  const find = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    const request = searchRequest.current.begin();
    jumpRequest.current.invalidate();
    const g = selected,
      gen = requestGeneration.current;
    try {
      if (!search.trim()) { clearResults(); return; }
      const data = await api(
        '/groups/' + encodeURIComponent(g) + '/search?q=' + encodeURIComponent(search),
      );
      if (g === selectedRef.current && gen === requestGeneration.current && searchRequest.current.isCurrent(request)) {
        const found = (data.messages as PublicMessage[]).slice().sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
        setResults(found);
        setSearchIndex(found.length - 1);
        if (found.length) void jumpTo(found[found.length - 1].id);
        if (data.limited) onError('החיפוש הוגבל ל־2,000 ההודעות האחרונות שנשמרו.');
      }
    } catch (e) {
      if (searchRequest.current.isCurrent(request)) onError(e);
    }
  };
  /** Moves between search results: -1 is older, +1 is newer. */
  const stepSearch = (delta: number) => {
    if (!results?.length) return;
    const next = Math.min(results.length - 1, Math.max(0, searchIndex + delta));
    setSearchIndex(next);
    void jumpTo(results[next].id);
  };
  return {
    budget, usageVerifying, usageSuspended,
    groups, visibleGroups, listedGroups, listBusy, groupsVerified, groupsChecking, needsRefresh, refreshList, refreshGroupData,
    query, setQuery, chatFilter, changeFilter, filterOverview, filterVerified,
    selected, selectGroup, activeSelected, verifyingSelection, current, composerGroup,
    online, typing, messages, refreshMessages, busy, cursor, oldBusy, loadOlder, newCount, setNewCount,
    viewport, bottom, nearBottom,
    searchOpen, setSearchOpen, search, setSearch, results, clearResults, find,
    menu, setMenu, reply, setReply, editing, setEditing, composerPending, composerBusyChanged, action,
    unread, jump, setJump, jumpTo, searchIndex, stepSearch, historyTick, revoked,
  };
}
export type Conversation = ReturnType<typeof useConversation>;
