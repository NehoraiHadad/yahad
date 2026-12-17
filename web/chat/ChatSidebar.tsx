import React, { memo, useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { Flower2, LockKeyhole, MessageCircleHeart, RefreshCw, Search, ShieldCheck, WifiOff, ChevronRight } from 'lucide-react';
import type { Group, Me } from '../app/types';
import { GroupAvatar } from '../GroupAvatar';
import { ParentChatFilter, parentEmptyMessage } from '../ParentChatFilter';
import { Badge, Banner, Button, EmptyState, IconButton, ListRow, SearchField, SkeletonRows } from '../ui';
import { UsageIndicator } from '../UsageBudget';
import { chatListText as text, chatPreview, chatTime, profileIcons } from './shared';
import type { Conversation } from './useConversation';

/** Lists longer than this render only the rows near the viewport (docs/DESIGN.md §1.7). */
export const VIRTUALIZE_AFTER = 200;
const OVERSCAN = 6;
const STEP = 4;

/** `me` as the server sends it once word alerts exist (wave 2 API); older servers omit it. */
type MeWithSafety = Me & { safetyActive?: boolean };

export function ChatSidebar({
  me,
  conversation: {
    budget, usageSuspended, online,
    groups, visibleGroups, listedGroups, listBusy, groupsVerified, needsRefresh, refreshList,
    query, setQuery, chatFilter, changeFilter, filterOverview, filterVerified,
    selected, selectGroup,
  },
  flair,
  logout,
  parent,
  onOpenTheme,
  spaceAnchor,
  drafts,
  timePill,
}: {
  me: Me;
  conversation: Pick<Conversation,
    'budget' | 'usageSuspended' | 'online' | 'groups' | 'visibleGroups' | 'listedGroups' | 'listBusy' | 'groupsVerified'
    | 'needsRefresh' | 'refreshList' | 'query' | 'setQuery' | 'chatFilter' | 'changeFilter' | 'filterOverview'
    | 'filterVerified' | 'selected' | 'selectGroup'>;
  flair: string;
  logout: () => Promise<void>;
  parent: () => void;
  onOpenTheme: () => void;
  /** The "My space" button; the panel opens next to it on wider screens. */
  spaceAnchor?: RefObject<HTMLButtonElement | null>;
  /** Unsent text per chat id (from the composer's drafts store). Optional: no drafts shown without it. */
  drafts?: Record<string, string>;
  /** Replaces the default time pill (the usage area owns its content). */
  timePill?: React.ReactNode;
}) {
  const isParent = me.user.role === 'parent';
  const safetyActive = !!(me as MeWithSafety).safetyActive;
  const offline = useOffline(online);
  const now = useMinute();
  const FlairIcon = profileIcons[flair] || Flower2;
  const loadFailed = !listBusy && needsRefresh && !groups.length;
  // Rows are memoised; they call the latest selectGroup through a stable function.
  const select = useRef(selectGroup);
  select.current = selectGroup;
  const onSelect = useCallback((id: string) => select.current(id), []);
  return (
    <aside className="chat-list" aria-labelledby="chat-list-title">
      <header className="chat-list__head">
        <span className="chat-list__mark" aria-hidden="true"><MessageCircleHeart /></span>
        <h1 className="chat-list__title" id="chat-list-title">{text.title}</h1>
        {!isParent && (
          <div className="chat-list__pill">
            {timePill ?? <UsageIndicator status={budget.status} paused={usageSuspended} />}
          </div>
        )}
      </header>
      {isParent && <ParentChatFilter filter={chatFilter} overview={filterOverview}
        verified={filterVerified} onChange={changeFilter} />}
      <SearchField className="chat-list__search" label={text.search} placeholder={text.search}
        value={query} onChange={setQuery} />
      {offline && (
        <Banner className="chat-list__banner" tone="warning" icon={<WifiOff aria-hidden />} live="polite"
          title="אין חיבור כרגע">מנסים להתחבר שוב. השיחות יתעדכנו כשהחיבור יחזור.</Banner>
      )}
      {!offline && !listBusy && needsRefresh && !!groups.length && (
        <Banner className="chat-list__banner" tone="warning" live="polite" title="הרשימה לא עודכנה"
          action={<Button variant="quiet" onClick={() => void refreshList()}>ניסיון נוסף</Button>}>
          ייתכן שחסרים בה שינויים אחרונים.
        </Banner>
      )}
      {listBusy ? (
        <div className="chat-list__scroll"><SkeletonRows count={6} label={text.loading} group /></div>
      ) : loadFailed ? (
        <div className="chat-list__scroll">
          <EmptyState tone="error" icon={<RefreshCw />} title="לא הצלחנו לטעון את השיחות"
            text="ייתכן שהשרת לא זמין לרגע. אפשר לנסות שוב."
            action={<Button variant="secondary" onClick={() => void refreshList()}>ניסיון נוסף</Button>} />
        </div>
      ) : !visibleGroups.length ? (
        <div className="chat-list__scroll">
          <EmptyState icon={<ShieldCheck />} title="עוד אין שיחות"
            text={isParent ? parentEmptyMessage(chatFilter, filterOverview, filterVerified) : 'ההורה בוחר אותן מהטלפון שלו, והן יופיעו כאן.'}
            action={<Button variant="quiet" onClick={() => void refreshList()}>רענון</Button>} />
        </div>
      ) : !listBusy && !!visibleGroups.length && !listedGroups.length ? (
        <div className="chat-list__scroll" role="status">
          <EmptyState icon={<Search />} title="לא נמצאו שיחות" text="נסו שם אחר, או נקו את החיפוש."
            action={<Button variant="quiet" onClick={() => setQuery('')}>ניקוי החיפוש</Button>} />
        </div>
      ) : (
        <ChatRows
          groups={listedGroups}
          resetKey={query}
          renderRow={(g) => (
            <ChatRow g={g} groupsVerified={groupsVerified} selected={g.id === selected} now={now}
              draft={groupsVerified && g.canRead && g.id !== selected ? drafts?.[g.id]?.trim() || '' : ''}
              myId={me.user.id} retryKey={me.connection} onSelect={onSelect} />
          )}
        />
      )}
      <p className="chat-list__notice">
        <ShieldCheck aria-hidden />
        <span>{isParent ? text.parentNotice : <>{text.notice}{safetyActive && <> {text.safetyNotice}</>}</>}</span>
      </p>
      <footer className="chat-list__foot">
        <button ref={spaceAnchor} type="button" className="chat-list__me" aria-haspopup="dialog" onClick={onOpenTheme}>
          <span className="chat-list__flair" aria-hidden="true"><FlairIcon /></span>
          <span className="chat-list__me-text">
            <bdi className="chat-list__name">{me.user.name}</bdi>
            <span className="chat-list__me-sub">{isParent ? 'חשבון הורה' : text.mySpace}</span>
          </span>
        </button>
        {isParent && (
          <Button variant="quiet" className="chat-list__parent" onClick={parent}>
            {text.parentArea}<ChevronRight className="flip" aria-hidden />
          </Button>
        )}
        <IconButton label={text.lock} onClick={() => void logout()}>
          <LockKeyhole aria-hidden />
        </IconButton>
      </footer>
    </aside>
  );
}

/** One chat. Content (time, preview, draft) appears only once access is verified and readable. */
const ChatRow = memo(function ChatRow({ g, groupsVerified, selected, now, draft, myId, retryKey, onSelect }: {
  g: Group; groupsVerified: boolean; selected: boolean; now: number; draft: string;
  myId: string; retryKey: string; onSelect: (id: string) => void;
}) {
  const verified = groupsVerified && g.canRead;
  const unread = verified ? g.unreadCount || 0 : 0;
  const when = groupsVerified && g.canRead && g.last ? chatTime(g.last.time, now) : null;
  const preview = chatPreview(g, myId);
  const line = !groupsVerified
    ? text.checking
    : !g.canRead
      ? text.unavailable
      : draft ? `${text.draftPrefix} ${draft}` : `${preview.sender ? preview.sender + ': ' : ''}${preview.text}`;
  const kind = g.kind === 'direct' ? 'person' : 'group';
  return (
    <ListRow
      className={'chat-row' + (!g.canRead ? ' is-catalog-only' : '')}
      selected={selected}
      unread={unread > 0}
      onClick={() => onSelect(g.id)}
      aria-label={[g.title, kind === 'person' ? 'שיחה פרטית' : 'קבוצה', unread ? text.unread(unread) : '', line, when?.full ?? '']
        .filter(Boolean).join(', ')}
      avatar={<GroupAvatar groupId={g.id} title={g.title} retryKey={retryKey} kind={kind} />}
      title={<bdi>{g.title}</bdi>}
      meta={when && <time dateTime={new Date(g.last!.time).toISOString()} title={when.full}>{when.label}</time>}
      secondary={!verified ? line : draft
        ? <><span className="chat-row__draft">{text.draftPrefix}</span> <bdi>{draft}</bdi></>
        : <>{preview.sender && <span className="chat-row__sender"><bdi>{preview.sender}</bdi>: </span>}<bdi>{preview.text}</bdi></>}
      badge={unread > 0 && <Badge>{unread > 99 ? '99+' : unread}</Badge>}
    />
  );
});

/** The scrolling list. Over VIRTUALIZE_AFTER rows only the window near the viewport is in the
 * DOM; arrow keys, Home and End move between rows (and scroll the window) either way. */
function ChatRows({ groups, renderRow, resetKey }: {
  groups: Group[];
  renderRow: (g: Group) => React.ReactNode;
  resetKey: string;
}) {
  const scroller = useRef<HTMLDivElement>(null), list = useRef<HTMLUListElement>(null);
  const virtual = groups.length > VIRTUALIZE_AFTER;
  // The window moves in steps of STEP rows, so scrolling re-renders every few rows, not every frame.
  const [view, setView] = useState({ top: 0, height: 900 });
  const [rowHeight, setRowHeight] = useState(72);
  const frame = useRef(0);
  const rowRef = useRef(rowHeight);
  rowRef.current = rowHeight;
  const read = () => {
    const el = scroller.current;
    if (!el) return;
    const step = STEP * rowRef.current;
    const top = Math.floor(el.scrollTop / step) * step, height = Math.ceil(el.clientHeight / step + 1) * step;
    setView(v => (v.top === top && v.height === height ? v : { top, height }));
  };
  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = 0;
    read();
  }, [resetKey]);
  useEffect(() => {
    const el = scroller.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => read());
    observer.observe(el);
    return () => { observer.disconnect(); cancelAnimationFrame(frame.current); };
  }, []);
  // Rows share one height (single-line ellipsis); it changes with the text size, so measure it.
  useLayoutEffect(() => {
    const h = list.current?.querySelector('li')?.getBoundingClientRect().height;
    if (h && Math.abs(h - rowHeight) > 0.5) setRowHeight(h);
  });
  const start = virtual ? Math.max(0, Math.floor(view.top / rowHeight) - OVERSCAN) : 0;
  const end = virtual ? Math.min(groups.length, Math.ceil((view.top + view.height) / rowHeight) + OVERSCAN) : groups.length;
  const focusRow = (index: number) => {
    const el = scroller.current;
    if (!el) return;
    const top = index * rowHeight, bottom = top + rowHeight;
    if (virtual) {
      if (top < el.scrollTop) el.scrollTop = top;
      else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight;
      flushSync(read);
    }
    const row = list.current?.querySelector<HTMLElement>(`[data-index="${index}"] button`);
    row?.focus();
    if (!virtual) row?.scrollIntoView?.({ block: 'nearest' });
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const at = Number((e.target as HTMLElement).closest('li')?.dataset.index);
    if (!Number.isFinite(at)) return;
    const last = groups.length - 1;
    const next = e.key === 'ArrowDown' ? Math.min(last, at + 1) : e.key === 'ArrowUp' ? Math.max(0, at - 1)
      : e.key === 'Home' ? 0 : e.key === 'End' ? last : -1;
    if (next < 0) return;
    e.preventDefault();
    focusRow(next);
  };
  return (
    <div className="chat-list__scroll" ref={scroller}
      onScroll={() => { cancelAnimationFrame(frame.current); frame.current = requestAnimationFrame(read); }}>
      <ul className="chat-list__rows" ref={list} onKeyDown={onKeyDown} aria-label={text.title}
        style={virtual ? { paddingBlockStart: start * rowHeight, paddingBlockEnd: (groups.length - end) * rowHeight } : undefined}>
        {groups.slice(start, end).map((g, i) => (
          <li key={g.id} data-index={start + i} aria-setsize={groups.length} aria-posinset={start + i + 1}>
            {renderRow(g)}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Offline once the browser says so, or the live connection has been down for 4 seconds
 * (the first connect after loading is not an outage). */
function useOffline(online: boolean) {
  const [streamDown, setStreamDown] = useState(false);
  const [browserOffline, setBrowserOffline] = useState(() => typeof navigator !== 'undefined' && navigator.onLine === false);
  useEffect(() => {
    const off = () => setBrowserOffline(true), on = () => setBrowserOffline(false);
    window.addEventListener('offline', off);
    window.addEventListener('online', on);
    return () => { window.removeEventListener('offline', off); window.removeEventListener('online', on); };
  }, []);
  useEffect(() => {
    if (online) { setStreamDown(false); return; }
    const timer = setTimeout(() => setStreamDown(true), 4000);
    return () => clearTimeout(timer);
  }, [online]);
  return browserOffline || streamDown;
}

/** The current time, refreshed every minute so "today" and "yesterday" roll over. */
function useMinute() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60000);
    return () => clearInterval(timer);
  }, []);
  return now;
}
