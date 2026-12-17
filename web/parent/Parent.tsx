import { useState, useEffect, useRef, useCallback } from 'react';
import { Flower2, LogOut, MessageCircleHeart, Settings } from 'lucide-react';
import { AccountSettings } from '../AccountSettings';
import { api, ApiError, isTransientApiError } from '../api';
import type { Me } from '../app/types';
import { ChildManagement } from '../ChildManagement';
import { reconcileChildSelection, readChildSelection, saveChildSelection, type ActionOutcome } from '../childManagementState';
import { ChildTabletSetup } from '../ChildTabletSetup';
import { useBrowserOnline } from '../ConnectionGuidanceView';
import { DiagnosticsPanel } from '../DiagnosticsPanel';
import { resilientEventStream } from '../eventStream';
import { FamilyProgress, familyProgress, type FamilyOverview } from '../FamilyProgress';
import { FamilySetup } from '../FamilySetup';
import { HomeAddress } from '../HomeAddress';
import { LegacyIconButton as IconButton } from '../ui/legacy';
import { UpdatesPanel } from '../UpdatesPanel';
import { WahaUpgrade } from '../WahaUpgrade';
import { ConnectionCard } from './ConnectionCard';
import { DangerZone, DeleteFamilyDialog } from './DangerZone';
import { IdentitySettings } from './IdentitySettings';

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
    [child, setChild] = useState(() => readChildSelection(me.user.id)),
    [settings, setSettings] = useState(false),
    [addingChild, setAddingChild] = useState(false),
    [deleteOpen, setDeleteOpen] = useState(false);
  useEffect(() => { if (data) saveChildSelection(me.user.id, child); }, [me.user.id, child, !!data]);
  const browserOnline = useBrowserOnline();
  const acting = useRef(false), overviewRequest = useRef(0);
  const load = useCallback(async (background = false) => {
    const request = ++overviewRequest.current;
    try {
      const d = await api<FamilyOverview>('/parent/overview');
      if (d.connector === 'waha' && me.connector === 'baileys') return window.location.reload();
      if (request !== overviewRequest.current) return;
      setData(d);
      setChild(prev => reconcileChildSelection(d, prev));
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
  useEffect(() => {
    void load();
    const source = resilientEventStream(() => new EventSource('/api/events'));
    source.addEventListener('ready', () => void load(true));
    source.addEventListener('refresh', () => void load(true));
    source.addEventListener('expired', () => window.dispatchEvent(new Event('session-expired')));
    const timer = setInterval(() => void load(true), 10000);
    return () => {
      overviewRequest.current++;
      source.close();
      clearInterval(timer);
    };
  }, []);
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
  const selectedChild = data ? familyProgress(data).children.find(item => item.id === child) : undefined;
  // Existing accounts/catalog are persisted setup evidence, not the current
  // connection state: a temporary disconnect must never hide family management.
  const familySetupAvailable = !!data && (data.state === 'connected' || data.children.length > 0 || data.groups.length > 0);
  return (
    // data-scheme="light": TEMPORARY until the parent area supports dark (listed in web/ui/aliases.css).
    <main className="parent-page" data-theme="mint" data-scheme="light">
      <header className="parent-nav">
        <div className="brand">
          <MessageCircleHeart /> יחד <span>המרחב להורה</span>
        </div>
        <div>
          <button className="text-button" disabled={busy || overviewStale} onClick={() => { setSettingsChild(''); setSettingsMode('password'); setSettings(true); }}>
            <Settings size={17} />
            החשבון שלי
          </button>
          <IconButton label="יציאה" onClick={() => void logout()}>
            <LogOut size={20} />
          </IconButton>
        </div>
      </header>
      <div className="parent-content">
        <span className="eyebrow">יחד · ניהול המשפחה</span>
        <h1>מרחב משלהם.<br /><span>בחירה שלכם.</span></h1>
        <p className="parent-intro">כל הילדים, השיחות וההגדרות — במקום אחד.</p>
        {overviewStale && <p className="diagnostics-caption" role="status">עדכון המסך ממתין לחיבור לשרת. ננסה שוב אוטומטית; המידע שכבר מוצג עשוי להיות לא מעודכן. שינויים חסומים עד לאימות המצב.</p>}
        {me.connector === 'mock' && (
          <div className="mock-notice">
            <Flower2 size={21} />
            <div>
              <b>אתם בסביבת דוגמה בטוחה</b>
              <p>אין חיבור ל־WhatsApp. כל השיחות והמדיה כאן הן דוגמאות מקומיות.</p>
            </div>
          </div>
        )}
        {data?.wahaPreparing && <p>WAHA עדיין אינו מוכן. ודאו ש־Docker ו־Compose v2 מותקנים ופועלים בשרת. שירות העדכון ינסה שוב אוטומטית. החיבור הקיים נשמר.</p>}
        {data?.wahaUpgrade && <WahaUpgrade linked={!!data.linked} disabled={busy || overviewStale || !browserOnline} />}
        {data && familyProgress(data).completed < 3 && <FamilyProgress data={data} busy={busy} stale={overviewStale} onAdd={() => setAddingChild(true)} onSelect={id => { setChild(id); setCreatedChild(''); }} />}
        <ConnectionCard
          connector={me.connector}
          data={data}
          qr={qr}
          busy={busy}
          overviewStale={overviewStale}
          overviewFailed={overviewFailed}
          browserOnline={browserOnline}
          onConnect={() => void act('/parent/connect')}
          onDisconnect={async () => {
            setBusy(true);
            try { await api('/parent/disconnect', 'POST', { erase: false }); setQr(null); await load(); }
            finally { setBusy(false); }
          }}
        />
        {familySetupAvailable ? <>
          <ChildManagement data={data} selected={child} busy={busy} stale={overviewStale} createdChild={createdChild}
            photoRetryKey={`${data?.state || 'idle'}:${groupPhotoRevision}`}
            onAdd={() => setAddingChild(true)} onSelect={id => { setChild(id); setCreatedChild(''); }}
            onSettings={(id, mode) => { setSettingsChild(id); setSettingsMode(mode); setSettings(true); }}
            onRetry={() => void load()} onRefresh={() => void act('/parent/sync-groups')}
            onAccess={change => act('/parent/child-access', change, 'PUT', true)}
            onGrant={change => { setCreatedChild(''); return act('/parent/grant', change, 'PUT', true); }}>
            <IdentitySettings key={child} childId={child} disabled={busy || overviewStale}
              value={data?.children.find(account => account.id === child)?.senderLabel || ''}
              onSave={async label => {
                const saved = await act('/parent/identity', { childId: child, label }, 'PUT', true);
                if (!saved.ok) throw saved.error instanceof ApiError ? saved.error
                  : new Error('לא התקבל אישור לשמירת החתימה. בדקו את המצב לאחר הרענון.');
              }}/>
          </ChildManagement>
          <ChildTabletSetup child={selectedChild} loaded={!!data} stale={overviewStale} busy={busy}
            origin={location.origin} siteOrigin={me.siteOrigin} homeNetwork={me.homeNetwork} openChat={openChat}
            onPassword={id => { setSettingsChild(id); setSettingsMode('password'); setSettings(true); }}/>
        </> : <section className="parent-card" aria-label="השלבים הבאים" aria-live="polite">
          <h2>אחרי חיבור החשבון</h2>
          <p>2. מוסיפים ילד או ילדה. 3. בוחרים אילו שיחות להציג להם.</p>
          <p>{!data ? 'טוענים את מצב החשבון…' : 'קודם מחברים את WhatsApp למעלה. לאחר החיבור אפשר להמשיך להגדרת הילדים והשיחות.'}</p>
          {overviewFailed && <button type="button" className="outline-button" disabled={busy} onClick={() => void load()}>ניסיון נוסף</button>}
        </section>}
        <HomeAddress siteOrigin={me.siteOrigin} homeNetwork={me.homeNetwork} currentOrigin={location.origin} />
        <DiagnosticsPanel />
        <UpdatesPanel />
        <details className="transparency">
          <summary>מה חשוב לדעת על המרחב הזה?</summary>
          <p>
            זו עדיין זהות ההורה: ההודעות נשלחות מהמספר שלו, והוא יכול לראות אותן ב־WhatsApp. השרת
            הוא מכשיר מקושר שעשוי לקבל ולפענח גם שיחות שאינן מוצגות לילדים. שיחות מוכרות במשפחה
            נשמרות עבור ההורה גם בלי אישור לילד. רק שיחות שאושרו זמינות לילד; אין כאן פרטיות
            מההורה או הצפנה מקצה לקצה עד הדפדפן. מידע ניהולי של שיחות זמין להורה בלבד.
          </p>
          <p>
            ההיסטוריה עלולה להיות חלקית, במיוחד לאחר ניתוק. אין הבטחה לשחזור מלא. שיחות קול ווידאו,
            הצבעה בסקרים ותוכן חד־פעמי אינם נתמכים. גיבויים מוצפנים עשויים להכיל מידע שנמחק עד לסיום השמירה
            המוגדרת.
          </p>
        </details>
        <DangerZone busy={busy} onErase={() => void act('/parent/disconnect', { erase: true })} onDeleteFamily={() => setDeleteOpen(true)} />
      </div>
      {addingChild && <FamilySetup onDone={id => { setAddingChild(false); setOverviewStale(true); if (id) { setChild(id); setCreatedChild(id); } void load(); }} onClose={() => { setAddingChild(false); setOverviewStale(true); void load(); }} />}
      {settings && (
        <AccountSettings
          children={data?.children}
          initialChildId={settingsChild}
          initialMode={settingsMode}
          onProfileChanged={() => { setOverviewStale(true); void load(); }}
          onClose={() => setSettings(false)}
        />
      )}
      <DeleteFamilyDialog open={deleteOpen} onClose={() => setDeleteOpen(false)} />
    </main>
  );
}
