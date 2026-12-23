import { useState, useEffect, useRef, useCallback, useLayoutEffect, type ReactNode } from 'react';
import { Bell, Home, LogOut, MessageCircle, Settings as SettingsIcon } from 'lucide-react';
import { AccountSettings } from '../AccountSettings';
import { api, ApiError, isTransientApiError } from '../api';
import type { Me } from '../app/types';
import { familySetupAvailable, type ActionOutcome } from '../childManagementState';
import { useBrowserOnline } from '../ConnectionGuidanceView';
import { resilientEventStream } from '../eventStream';
import { familyProgress, type FamilyOverview } from '../FamilyProgress';
import { FamilySetup } from '../FamilySetup';
import { Badge, Banner, Button, cx, useMediaQuery } from '../ui';
import { AlertsScreen } from './Alerts';
import { ChildDetail } from './ChildDetail';
import { ChildList, useChildUsage } from './ChildList';
import { readSafety, type Safety } from './familyApi';
import { HomeScreen } from './Home';
import { formatRoute, useParentRoute, type ParentRoute } from './route';
import { SettingsScreen } from './Settings';
import { NewsSheet } from './NewsSheet';

/** Word alerts for the family: `safety` is null until it was read; `failed` says the last read did not work. */
export type FamilyFeatures = { safety: Safety | null; failed: boolean; refresh: () => void; setUnread: (n: number) => void };

export function Parent({
  me,
  logout,
  openChat,
  onError,
}: {
  me: Me;
  logout: () => Promise<void>;
  openChat: () => void;
  onError: (error: unknown) => void;
}) {
  const [groupPhotoRevision, setGroupPhotoRevision] = useState(0);
  const [createdChild, setCreatedChild] = useState('');
  const [settingsChild, setSettingsChild] = useState('');
  const [settingsMode, setSettingsMode] = useState<'profile' | 'password'>('profile');
  const [overviewStale, setOverviewStale] = useState(false), [overviewFailed, setOverviewFailed] = useState(false);
  const [data, setData] = useState<FamilyOverview | null>(null),
    [qr, setQr] = useState<string | null>(null),
    [busy, setBusy] = useState(false),
    [settings, setSettings] = useState(false),
    [addingChild, setAddingChild] = useState(false);
  const [safety, setSafety] = useState<Safety | null>(null), [safetyFailed, setSafetyFailed] = useState(false);
  const [alertsRevision, setAlertsRevision] = useState(0);
  const [route, navigate] = useParentRoute();
  const browserOnline = useBrowserOnline();
  const wide = useMediaQuery('(min-width: 1024px)');
  const safetyRequest = useRef(0);
  const acting = useRef(false), overviewRequest = useRef(0);
  const load = useCallback(async (background = false) => {
    const request = ++overviewRequest.current;
    try {
      const d = await api<FamilyOverview>('/parent/overview');
      if (d.connector === 'waha' && me.connector === 'baileys') return window.location.reload();
      if (request !== overviewRequest.current) return;
      setData(d);
      if (d.state === 'qr') {
        // A QR read failure is not an overview failure: the overview succeeded. Drop any old code.
        try {
          const q = await api('/parent/qr');
          if (request !== overviewRequest.current) return;
          setQr(q.qr);
        } catch (e) {
          if (request !== overviewRequest.current) return;
          setQr(null);
          if (!(background && isTransientApiError(e))) onError(e);
        }
      } else setQr(null);
      setOverviewStale(false);
      setOverviewFailed(false);
    } catch (e) {
      if (request !== overviewRequest.current) return;
      setOverviewStale(true);
      setOverviewFailed(true);
      if (background && isTransientApiError(e)) return;
      else onError(e);
    }
  }, [onError]);
  /** Run one parent action. `inline` actions report their failure next to the control that
   * started them (the caller shows it); every other failure goes to the notification row. */
  const act = async (path: string, body?: unknown, method = 'POST', inline = false): Promise<ActionOutcome> => {
    if (acting.current) return { ok: false, error: null };
    acting.current = true; setBusy(true);
    try {
      await api(path, method, body);
      if (path === '/parent/sync-groups') setGroupPhotoRevision(value => value + 1);
      // If an SSE/timer read supersedes this refresh, keep edits blocked until
      // the newest read confirms the persisted state (even after busy clears).
      setOverviewStale(true);
      await load(path === '/parent/grant');
      return { ok: true };
    } catch (e) {
      if (!inline) onError(e);
      // A lost mutation response may still have committed. Reconcile before another click.
      setOverviewStale(true);
      await load(true);
      return { ok: false, error: e };
    } finally {
      acting.current = false; setBusy(false);
    }
  };
  const selectedChild = route.view === 'child' && data ? familyProgress(data).children.find(item => item.id === route.childId) : undefined;
  const loadSafety = useCallback(async () => {
    const request = ++safetyRequest.current;
    try {
      const value = await readSafety();
      if (request !== safetyRequest.current) return;
      setSafety(value); setSafetyFailed(false);
    } catch { if (request === safetyRequest.current) setSafetyFailed(true); }
  }, []);
  useEffect(() => {
    void load();
    void loadSafety();
    const alertsChanged = () => { setAlertsRevision(value => value + 1); void loadSafety(); };
    const source = resilientEventStream(() => new EventSource('/api/events'));
    // Also after a reconnect: alerts raised while the stream was down are read now.
    source.addEventListener('ready', () => { void load(true); alertsChanged(); });
    source.addEventListener('refresh', () => void load(true));
    source.addEventListener('alerts', alertsChanged);
    source.addEventListener('expired', () => window.dispatchEvent(new Event('session-expired')));
    const timer = setInterval(() => void load(true), 10000);
    return () => {
      overviewRequest.current++; safetyRequest.current++;
      source.close();
      clearInterval(timer);
    };
  }, []);
  /** Grants several chats in a row, then reads the overview once. Stops at the first refusal. */
  const grantMany = async (childId: string, groupIds: string[]): Promise<{ granted: number; error?: unknown }> => {
    if (acting.current) return { granted: 0, error: null };
    acting.current = true; setBusy(true);
    let granted = 0;
    try {
      for (const groupId of groupIds) { await api('/parent/grant', 'PUT', { childId, groupId, allowed: true }); granted++; }
      return { granted };
    } catch (e) {
      return { granted, error: e };
    } finally {
      setOverviewStale(true);
      await load(true);
      acting.current = false; setBusy(false);
    }
  };
  const features: FamilyFeatures = {
    safety, failed: safetyFailed, refresh: () => { void loadSafety(); setAlertsRevision(value => value + 1); },
    setUnread: unread => setSafety(current => current && { ...current, unread }),
  };
  const children = data ? familyProgress(data).children : [];
  const usage = useChildUsage(children.map(child => child.id));
  const setupAvailable = familySetupAvailable(data);
  const unread = safety?.unread ?? 0;
  const openSettings = (id: string, mode: 'profile' | 'password') => { setSettingsChild(id); setSettingsMode(mode); setSettings(true); };
  const listPane = wide && setupAvailable && (route.view === 'home' || route.view === 'child');
  const detail = useRef<HTMLDivElement>(null), first = useRef(true);
  // A route change moves focus to the new screen title and starts it at the top (§5.1).
  useLayoutEffect(() => {
    if (first.current) { first.current = false; return; }
    detail.current?.scrollTo?.({ top: 0 });
    detail.current?.querySelector<HTMLElement>('[data-screen-title]')?.focus({ preventScroll: true });
  }, [formatRoute(route).replace(/\/(chats|time|account|tablet)$/, '')]);
  let screen;
  if (route.view === 'child')
    screen = <ChildDetail key={route.childId} me={me} data={data} child={selectedChild} route={route} navigate={navigate} busy={busy} stale={overviewStale}
      createdChild={createdChild} photoRetryKey={`${data?.state || 'idle'}:${groupPhotoRevision}`} usage={usage[route.childId]} features={features}
      wide={wide} openChat={openChat} onSettings={openSettings} onRetry={() => void load()}
      onRefreshCatalog={() => void act('/parent/sync-groups')}
      onAccess={change => act('/parent/child-access', change, 'PUT', true)}
      onGrant={change => { setCreatedChild(''); return act('/parent/grant', change, 'PUT', true); }}
      onGrantMany={grantMany}
      onIdentity={async (childId, label) => {
        const saved = await act('/parent/identity', { childId, label }, 'PUT', true);
        if (!saved.ok) throw saved.error instanceof ApiError ? saved.error
          : new Error('לא התקבל אישור לשמירת החתימה. בדקו את המצב לאחר הרענון.');
      }}
      onChanged={() => { setOverviewStale(true); void load(); }}/>;
  else if (route.view === 'alerts')
    screen = <AlertsScreen data={data} features={features} revision={alertsRevision} openChat={openChat}/>;
  else if (route.view === 'settings')
    screen = <SettingsScreen me={me} route={route} navigate={navigate} data={data} qr={qr} busy={busy} stale={overviewStale} failed={overviewFailed}
      browserOnline={browserOnline} wide={wide} logout={logout} openChat={openChat} onParentPassword={() => openSettings('', 'password')}
      onConnect={() => void act('/parent/connect')}
      onDisconnect={async () => {
        setBusy(true);
        try { await api('/parent/disconnect', 'POST', { erase: false }); setQr(null); await load(); }
        finally { setBusy(false); }
      }}
      onErase={() => act('/parent/disconnect', { erase: true }, 'POST', true)}/>;
  else
    screen = <HomeScreen me={me} data={data} qr={qr} busy={busy} stale={overviewStale} failed={overviewFailed} browserOnline={browserOnline}
      showChildren={!listPane} usage={usage} features={features} navigate={navigate} openChat={openChat} revision={alertsRevision}
      onAdd={() => setAddingChild(true)} onRetry={() => void load()} onConnect={() => void act('/parent/connect')}/>;
  return (
    <>
      <main className={cx('parent-page', wide && 'is-wide', route.view === 'child' && 'is-child')} data-theme="mint">
        <ParentNav route={route} navigate={navigate} unread={unread} rail={wide}
          openChat={openChat} logout={logout}/>
        {listPane && <aside className="parent-list-pane" aria-label="הילדים">
          <ChildList children={children} usage={usage} selected={route.view === 'child' ? route.childId : ''} loading={!data} stale={overviewStale}
            busy={busy} heading navigate={navigate} onAdd={() => setAddingChild(true)} onRetry={() => void load()}/>
        </aside>}
        <div className="parent-detail" ref={detail}>
          {overviewStale && data && <div className="parent-stale"><Banner tone="info" live="polite" title="ממתינים לחיבור לשרת">
            המידע המוצג עשוי להיות לא מעודכן. שינויים חסומים עד שהמצב יאומת, וננסה שוב לבד.</Banner></div>}
          {screen}
        </div>
      </main>
      {addingChild && <FamilySetup onDone={id => {
        setAddingChild(false); setOverviewStale(true);
        if (id) { setCreatedChild(id); navigate({ view: 'child', childId: id, tab: 'chats' }); }
        void load();
      }} onClose={() => { setAddingChild(false); setOverviewStale(true); void load(); }} />}
      <NewsSheet navigate={navigate} ready={!!data && familyProgress(data).completed === 3 && !addingChild && !settings}/>
      {settings && (
        <AccountSettings
          children={data?.children}
          initialChildId={settingsChild}
          initialMode={settingsMode}
          onProfileChanged={() => { setOverviewStale(true); void load(); }}
          onClose={() => setSettings(false)}
        />
      )}
    </>
  );
}

/** Home, Alerts and Settings: a bottom tab bar on phones and tablets, a rail at ≥ 1024px. */
function ParentNav({ route, navigate, unread, rail, openChat, logout }: {
  route: ParentRoute; navigate: (route: ParentRoute) => void; unread: number; rail: boolean;
  openChat: () => void; logout: () => Promise<void>;
}) {
  const current = route.view === 'child' ? 'home' : route.view;
  const items: { id: 'home' | 'alerts' | 'settings'; label: string; icon: ReactNode; badge?: number }[] = [
    { id: 'home', label: 'בית', icon: <Home aria-hidden/> },
    { id: 'alerts', label: 'התראות', icon: <Bell aria-hidden/>, badge: unread },
    { id: 'settings', label: 'הגדרות', icon: <SettingsIcon aria-hidden/> },
  ];
  return <nav className={rail ? 'parent-rail' : 'parent-tabbar'} aria-label="ניווט ראשי">
    {rail && <span className="parent-brand"><LeafMark/>יחד</span>}
    {items.map(item => <a key={item.id} href={formatRoute({ view: item.id })} aria-current={current === item.id ? 'page' : undefined}
      onClick={event => { event.preventDefault(); navigate({ view: item.id }); }}>
      <span className="parent-nav__icon">{item.icon}{!!item.badge && <Badge tone="alert" label={`${item.badge} התראות שלא נקראו`}>{item.badge}</Badge>}</span>
      <span className="parent-nav__label">{item.label}</span>
    </a>)}
    {rail && <>
      <span className="parent-rail__spacer"/>
      <Button variant="quiet" icon={<MessageCircle aria-hidden/>} onClick={openChat}>השיחות של ההורה</Button>
      <Button variant="quiet" icon={<LogOut aria-hidden/>} onClick={() => void logout()}>יציאה</Button>
    </>}
  </nav>;
}

/** The leaf: two opposite pointed corners (docs/DESIGN.md Summary). */
export function LeafMark() {
  return <span className="parent-leaf" aria-hidden="true"/>;
}
