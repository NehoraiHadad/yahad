import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { PublicMessage } from '../../src/service';
import { api, setCsrf } from '../api';
import type { Group, Me } from '../app/types';
import { compareChatActivity } from '../chatOrder';
import { resilientEventStream } from '../eventStream';
import type { FamilyOverview } from '../FamilyProgress';
import { LatestRequest, isGroupDataRefresh } from '../latestRequest';
import { filterParentGroups, searchChatGroups, type ChatFilter } from '../ParentChatFilter';
import { useUsageBudget } from '../useUsageBudget';
import { useVisibleChatRead } from '../useVisibleChatRead';

/** Chat list, permissions, selection, messages and live events for one signed-in account.
 * They share refs and effect order, so they stay together; components only render them. */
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
    [needsRefresh, setNeedsRefresh] = useState(false);
  useEffect(() => { if (routeGroup !== undefined) setSelected(routeGroup); }, [routeGroup]);
  const selectGroup = (group: string | null) => { setSelected(group); onSelect?.(group); };
  const [chatFilter, setChatFilter] = useState<ChatFilter>({ mode: 'all', childId: '' });
  const [filterOverview, setFilterOverview] = useState<FamilyOverview | null>(null);
  const [filterVerified, setFilterVerified] = useState(false);
  const [groupsVerified, setGroupsVerified] = useState(false), [groupsChecking, setGroupsChecking] = useState(false);
  const groupsVerifiedRef = useRef(groupsVerified);
  groupsVerifiedRef.current = groupsVerified;
  const filterRef = useRef(chatFilter), listGeneration = useRef(new LatestRequest()), groupDataGeneration = useRef(new LatestRequest());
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
    composerPending = useRef(false);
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
      // Content invalidation clears selectedRef before the request. Reconcile
      // the raw selection separately so removed/readded catalog rows cannot reopen.
      setSelected(previous => previous && data.some(group => group.id === previous) ? previous : null);
    } catch (e) {
      if (!listGeneration.current.isCurrent(generation)) return;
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
  useVisibleChatRead(viewport, activeSelected, groupsVerified && !busy && results === null && !overlayOpen, !!c.read, messages, refreshGroupData);
  const refreshMessages = useCallback(
    async (g: string, initial = false) => {
      const generation = requestGeneration.current;
      try {
        const data = await api<{ messages: PublicMessage[]; cursor: string | null }>(
          '/groups/' + encodeURIComponent(g) + '/messages',
        );
        if (selectedRef.current !== g || generation !== requestGeneration.current) return;
        const added = data.messages.filter((m) => !seenIds.current.has(m.id)).length;
        for (const m of data.messages) seenIds.current.add(m.id);
        setMessages((prev) => {
          const byId = new Map(prev.map((m) => [m.id, m]));
          if (initial) byId.clear();
          for (const m of data.messages) byId.set(m.id, m);
          return [...byId.values()].sort((a, b) => a.time - b.time || a.id.localeCompare(b.id));
        });
        if (initial) setCursor(data.cursor);
        if (initial || nearBottom.current)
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
  useEffect(() => {
    void refreshList();
    const source = resilientEventStream(() => new EventSource('/api/events'));
    let active = true;
    const refreshMe = () => void api<Me>('/me').then(m => {
      if (!active) return;
      setCsrf(m.csrf); onMe(m);
    }).catch(() => {});
    source.addEventListener('ready', () => {
      refreshMe();
      setOnline(true);
      void refreshList();
      const g = selectedRef.current;
      if (g) void refreshMessages(g);
    });
    source.addEventListener('refresh', (event) => {
      if (isGroupDataRefresh((event as MessageEvent).data)) void refreshGroupData();
      else void refreshList();
      refreshMe();
      const g = selectedRef.current;
      if (g) void refreshMessages(g);
    });
    source.addEventListener('expired', () => window.dispatchEvent(new Event('session-expired')));
    source.addEventListener('typing', (e) => {
      if (JSON.parse((e as MessageEvent).data).group === selectedRef.current) {
        setTyping(true);
        if (typingTimer.current) clearTimeout(typingTimer.current);
        typingTimer.current = setTimeout(() => setTyping(false), 6000);
      }
    });
    source.addEventListener('paused', () => setTyping(false));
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
    nearBottom.current = true;
    if (activeSelected) {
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
  const loadOlder = async () => {
    if (!selected || !cursor) return;
    setOldBusy(true);
    const g = selected,
      gen = requestGeneration.current,
      v = viewport.current,
      old = v?.scrollHeight || 0;
    try {
      const data = await api(
        '/groups/' + encodeURIComponent(g) + '/messages?cursor=' + encodeURIComponent(cursor),
      );
      if (g !== selectedRef.current || gen !== requestGeneration.current) return;
      setMessages((prev) => [
        ...data.messages,
        ...prev.filter((m) => !data.messages.some((x: PublicMessage) => x.id === m.id)),
      ]);
      setCursor(data.cursor);
      setTimeout(() => {
        if (v) v.scrollTop += v.scrollHeight - old;
      }, 0);
    } catch (e) {
      onError(e);
    } finally {
      setOldBusy(false);
    }
  };
  const find = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    const g = selected,
      gen = requestGeneration.current;
    try {
      if (!search.trim()) {
        setResults(null);
        return;
      }
      const data = await api(
        '/groups/' + encodeURIComponent(g) + '/search?q=' + encodeURIComponent(search),
      );
      if (g === selectedRef.current && gen === requestGeneration.current) {
        setResults(data.messages);
        if (data.limited) onError('החיפוש הוגבל ל־2,000 ההודעות האחרונות שנשמרו.');
      }
    } catch (e) {
      onError(e);
    }
  };
  return {
    budget, usageVerifying, usageSuspended,
    groups, visibleGroups, listedGroups, listBusy, groupsVerified, groupsChecking, needsRefresh, refreshList, refreshGroupData,
    query, setQuery, chatFilter, changeFilter, filterOverview, filterVerified,
    selected, selectGroup, activeSelected, verifyingSelection, current, composerGroup,
    online, typing, messages, refreshMessages, busy, cursor, oldBusy, loadOlder, newCount, setNewCount,
    viewport, bottom, nearBottom,
    searchOpen, setSearchOpen, search, setSearch, results, setResults, find,
    menu, setMenu, reply, setReply, editing, setEditing, composerPending, composerBusyChanged, action,
  };
}
export type Conversation = ReturnType<typeof useConversation>;
