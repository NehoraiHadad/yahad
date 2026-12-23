import { useEffect, useState } from 'react';
import { ChevronRight, Database, Download, MessageCircle, ShieldCheck } from 'lucide-react';
import type { Me } from '../app/types';
import { familySetupAvailable } from '../childManagementState';
import { familyProgress, FamilyProgress, type FamilyOverview } from '../FamilyProgress';
import { Banner, Button, IconButton, Meter, cx } from '../ui';
import { AlertRow, useAlerts } from './Alerts';
import { ChildList, type UsageMap } from './ChildList';
import { ConnectionCard, connectionLabel, connectionHealthy } from './ConnectionCard';
import { readMessageCheck, readStorage, type MessageCheck, type StorageReport } from './familyApi';
import { bytes, greeting } from './format';
import { LeafMark, type FamilyFeatures } from './Parent';
import { formatRoute, type ParentRoute } from './route';

/** Storage use: null while loading, 'failed' when the server did not answer. */
export function useStorage(): [StorageReport | null | 'failed', () => void] {
  const [storage, setStorage] = useState<StorageReport | null | 'failed'>(null), [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setStorage(null);
    readStorage().then(value => { if (current) setStorage(value); }, () => { if (current) setStorage('failed'); });
    return () => { current = false; };
  }, [attempt]);
  return [storage, () => setAttempt(n => n + 1)];
}

function statusLine(data: FamilyOverview | null, failed: boolean, online: boolean) {
  if (!online) return 'אין חיבור לרשת במכשיר הזה.';
  if (failed && !data) return 'השרת לא ענה. ננסה שוב לבד.';
  if (!data) return 'טוענים…';
  const n = data.children.length;
  const kids = n === 0 ? 'עוד אין חשבונות ילדים' : n === 1 ? 'ילד אחד' : `${n} ילדים`;
  return `${kids}, ${connectionHealthy(data, failed, online) ? 'הכול מחובר.' : 'WhatsApp לא מחובר כרגע.'}`;
}

/** The message check from the home screen: whether it works, or that it can be tried. */
function CheckLine({ go }: { go: (route: ParentRoute) => (event: React.MouseEvent) => void }) {
  const [check, setCheck] = useState<MessageCheck | null>(null);
  useEffect(() => { readMessageCheck().then(setCheck, () => {}); }, []);
  if (!check) return null;
  const { children, model: { state } } = check, target: ParentRoute = { view: 'settings', section: 'check' };
  return <li><a href={formatRoute(target)} onClick={go(target)}>
    <ShieldCheck aria-hidden/>
    <span className="status-lines__text"><strong>בדיקת הודעות</strong><small>{!children.length ? 'כבויה. אפשר לראות איך זה עובד'
      : state === 'failed' ? 'לא פועלת כרגע' : state === 'ready' ? 'פועלת' : 'בהכנה'}</small></span>
    <ChevronRight className="flip" aria-hidden/></a></li>;
}

export function HomeScreen({ me, data, qr, busy, stale, failed, browserOnline, showChildren, usage, features, revision, navigate, openChat, onAdd, onRetry, onConnect }: {
  me: Me; data: FamilyOverview | null; qr: string | null; busy: boolean; stale: boolean; failed: boolean; browserOnline: boolean;
  showChildren: boolean; usage: UsageMap; features: FamilyFeatures; revision: number;
  navigate: (route: ParentRoute) => void; openChat: () => void; onAdd: () => void; onRetry: () => void; onConnect: () => void;
}) {
  const setup = familySetupAvailable(data);
  const progress = data ? familyProgress(data) : null;
  const alerts = useAlerts('all', revision, setup);
  const [storage] = useStorage();
  const healthy = connectionHealthy(data, failed, browserOnline);
  const go = (route: ParentRoute) => (event: React.MouseEvent) => { event.preventDefault(); navigate(route); };
  return <div className="parent-screen parent-home">
    <header className="parent-appbar">
      <span className="parent-brand"><LeafMark/>יחד</span>
      <IconButton label="השיחות של ההורה" onClick={openChat}><MessageCircle aria-hidden/></IconButton>
    </header>
    <div className="parent-greet">
      <h1 className="t-display" tabIndex={-1} data-screen-title>{greeting()}{me.user.name ? <>, <bdi>{me.user.name}</bdi></> : ''}</h1>
      <p className="t-body t-muted" role="status">{statusLine(data, failed, browserOnline)}</p>
    </div>
    {me.connector === 'mock' && <Banner tone="info" title="סביבת דוגמה בטוחה">אין כאן חיבור ל־WhatsApp. כל השיחות והמדיה הן דוגמאות מקומיות.</Banner>}
    {setup && data && !healthy && <Banner tone="warning" title={connectionLabel(data, failed, browserOnline)}
      action={<Button onClick={() => navigate({ view: 'settings', section: 'connection' })}>לחיבור</Button>}>
      הילדים לא מקבלים הודעות חדשות עד שהחיבור יחזור.</Banner>}
    {data?.wahaUpgrade && <Banner tone="info" title="אפשר לעבור ל־WAHA"
      action={<Button onClick={() => navigate({ view: 'settings', section: 'connection' })}>פרטים</Button>}>המעבר מתבצע מההגדרות.</Banner>}
    {data && progress && progress.completed < 3 && <FamilyProgress data={data} busy={busy} stale={stale} onAdd={onAdd} navigate={navigate}/>}
    {!setup ? <>
      <ConnectionCard connector={me.connector} data={data} qr={qr} busy={busy} overviewStale={stale} overviewFailed={failed}
        browserOnline={browserOnline} onConnect={onConnect}/>
      <section className="parent-card" aria-label="השלבים הבאים" aria-live="polite">
        <h2 className="t-title">אחרי חיבור החשבון</h2>
        <p>מוסיפים חשבון לכל ילד או ילדה, ובוחרים אילו שיחות יראו.</p>
        <p className="t-small t-muted">{!data ? 'טוענים את מצב החשבון…' : 'קודם מחברים את WhatsApp. אחר כך ממשיכים לילדים ולשיחות.'}</p>
        {failed && <Button disabled={busy} onClick={onRetry}>ניסיון נוסף</Button>}
      </section>
    </> : <>
      {showChildren && <ChildList children={progress?.children ?? []} usage={usage} selected="" loading={!data} stale={stale} busy={busy}
        navigate={navigate} onAdd={onAdd} onRetry={onRetry}/>}
      <section className="parent-section" aria-labelledby="home-alerts-title">
        <header className="parent-section__head">
          <h2 id="home-alerts-title" className="t-title">התראות</h2>
          {!!features.safety?.unread && <span className="t-small parent-count">{features.safety.unread === 1 ? 'חדשה אחת' : `${features.safety.unread} חדשות`}</span>}
          <a className="parent-link" href={formatRoute({ view: 'alerts' })} onClick={go({ view: 'alerts' })}>הכול</a>
        </header>
        {alerts.items && alerts.items.length
          ? <ul className="parent-card alert-list">{alerts.items.slice(0, 3).map(alert =>
              <AlertRow key={alert.id} alert={alert} data={data} onOpen={() => navigate({ view: 'alerts' })}/>)}</ul>
          : <p className="parent-card parent-card--quiet t-small t-muted">{alerts.items ? 'אין התראות חדשות.' : alerts.error ? 'לא הצלחנו לטעון התראות.' : 'טוענים…'}</p>}
      </section>
      <section className="parent-section" aria-labelledby="home-system-title">
        <header className="parent-section__head"><h2 id="home-system-title" className="t-title">המערכת</h2></header>
        <ul className="parent-card status-lines">
          <li><a href={formatRoute({ view: 'settings', section: 'connection' })} onClick={go({ view: 'settings', section: 'connection' })}>
            <span className={cx('status-dot', healthy ? 'is-ok' : 'is-warning')} aria-hidden="true"/>
            <span className="status-lines__text"><strong>{healthy ? 'WhatsApp מחובר' : connectionLabel(data, failed, browserOnline)}</strong>
              <small>החשבון של ההורה</small></span>
            <ChevronRight className="flip" aria-hidden/></a></li>
          <CheckLine go={go}/>
          {storage && storage !== 'failed' && <li><a href={formatRoute({ view: 'settings', section: 'storage' })} onClick={go({ view: 'settings', section: 'storage' })}>
            <Database aria-hidden/>
            <span className="status-lines__text"><strong>אחסון: <bdi>{bytes(storage.used)}</bdi> מתוך <bdi>{bytes(storage.limit)}</bdi></strong>
              <Meter value={storage.used} max={storage.limit} label="שימוש באחסון" valueText={`${bytes(storage.used)} מתוך ${bytes(storage.limit)}`}/></span>
            <ChevronRight className="flip" aria-hidden/></a></li>}
          <li><a href={formatRoute({ view: 'settings', section: 'updates' })} onClick={go({ view: 'settings', section: 'updates' })}>
            <Download aria-hidden/>
            <span className="status-lines__text"><strong>עדכונים</strong><small>גרסאות חדשות וגיבוי</small></span>
            <ChevronRight className="flip" aria-hidden/></a></li>
        </ul>
      </section>
    </>}
  </div>;
}
