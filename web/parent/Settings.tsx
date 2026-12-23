import { useEffect, useState, type ReactNode } from 'react';
import { Activity, ArrowLeft, ChevronRight, Database, Download, Home as HomeIcon, Info, KeyRound, LogOut, MessageCircle, Moon, Lightbulb, ShieldCheck, Sparkles, Trash2, Wifi } from 'lucide-react';
import type { Me } from '../app/types';
import type { ActionOutcome } from '../childManagementState';
import { DiagnosticsPanel } from '../DiagnosticsPanel';
import type { FamilyOverview } from '../FamilyProgress';
import { HomeAddress, homeAddressVisible } from '../HomeAddress';
import { Banner, Button, EmptyState, IconButton, Meter, SegmentedControl, cx, useScheme, type SchemePreference } from '../ui';
import { UpdatesPanel } from '../UpdatesPanel';
import { WahaUpgrade } from '../WahaUpgrade';
import { AiSettings } from './AiSettings';
import { readAi } from './familyApi';
import { Features } from './Features';
import { MessageCheckSettings } from './MessageCheck';
import { ConnectionCard, connectionHealthy, connectionLabel } from './ConnectionCard';
import { DangerZone } from './DangerZone';
import { bytes } from './format';
import { useStorage } from './Home';
import { formatRoute, type ParentRoute, type SettingsSection } from './route';

const titles: Record<SettingsSection, string> = {
  connection: 'חיבור WhatsApp', storage: 'אחסון', updates: 'עדכונים', check: 'בדיקת הודעות', features: 'מה אפשר לעשות ביחד', ai: 'בדיקה נוספת עם AI', appearance: 'מראה', account: 'החשבון שלי',
  address: 'כתובת למכשירים אחרים', diagnostics: 'מצב המערכת', about: 'מה חשוב לדעת', danger: 'מחיקה',
};

export function SettingsScreen({ me, route, navigate, data, qr, busy, stale, failed, browserOnline, wide, logout, openChat, onParentPassword, onConnect, onDisconnect, onErase }: {
  me: Me; route: { view: 'settings'; section?: SettingsSection }; navigate: (route: ParentRoute, options?: { replace?: boolean }) => void;
  data: FamilyOverview | null; qr: string | null; busy: boolean; stale: boolean; failed: boolean; browserOnline: boolean; wide: boolean;
  logout: () => Promise<void>; openChat: () => void; onParentPassword: () => void; onConnect: () => void; onDisconnect: () => Promise<void>; onErase: () => Promise<ActionOutcome>;
}) {
  const scheme = useScheme();
  const showAddress = homeAddressVisible(me.siteOrigin, location.origin);
  // Yahad does not use a connected AI yet, so only a family that already connected one is
  // shown the screen: to disconnect it. The address #/settings/ai keeps working.
  const [ai, setAi] = useState(false);
  useEffect(() => { readAi().then(({ connection }) => setAi(!!connection), () => {}); }, [route.section]);
  const healthy = connectionHealthy(data, failed, browserOnline);
  const section = route.section ?? (wide ? 'connection' : undefined);
  const groups: { title: string; rows: { id: SettingsSection; icon: ReactNode; hint?: string; tone?: 'warning' | 'danger' }[] }[] = [
    { title: 'המערכת', rows: [
      { id: 'connection', icon: <Wifi aria-hidden/>, hint: healthy ? 'מחובר' : connectionLabel(data, failed, browserOnline), tone: healthy ? undefined : 'warning' },
      { id: 'storage', icon: <Database aria-hidden/> },
      { id: 'updates', icon: <Download aria-hidden/> },
      { id: 'check', icon: <ShieldCheck aria-hidden/>, hint: 'התראות על הודעות שנראות פוגעות' },
      ...(ai || section === 'ai' ? [{ id: 'ai' as const, icon: <Sparkles aria-hidden/> }] : []),
      ...(showAddress ? [{ id: 'address' as const, icon: <HomeIcon aria-hidden/> }] : []),
      { id: 'diagnostics', icon: <Activity aria-hidden/> },
    ] },
    { title: 'אישי', rows: [
      { id: 'account', icon: <KeyRound aria-hidden/>, hint: me.user.name },
      { id: 'appearance', icon: <Moon aria-hidden/>, hint: { system: 'לפי המכשיר', light: 'בהיר', dark: 'כהה' }[scheme.preference] },
      { id: 'features', icon: <Lightbulb aria-hidden/> },
      { id: 'about', icon: <Info aria-hidden/> },
      { id: 'danger', icon: <Trash2 aria-hidden/>, tone: 'danger' },
    ] },
  ];
  const index = <nav className="settings-index" aria-label="הגדרות">
    {!wide && <h1 className="t-heading" tabIndex={-1} data-screen-title>הגדרות</h1>}
    {groups.map(group => <section key={group.title} className="parent-section" aria-label={group.title}>
      <h2 className="t-small t-muted settings-index__group">{group.title}</h2>
      <ul className="parent-card settings-rows">{group.rows.map(row => {
        const target: ParentRoute = { view: 'settings', section: row.id };
        return <li key={row.id}><a href={formatRoute(target)} aria-current={section === row.id ? 'page' : undefined}
          className={cx(row.tone === 'danger' && 'is-danger')} onClick={event => { event.preventDefault(); navigate(target, { replace: wide && !!route.section }); }}>
          {row.icon}<span className="settings-rows__text"><strong>{titles[row.id]}</strong>
            {row.hint && <small className={cx(row.tone === 'warning' && 'is-warning')}>{row.hint}</small>}</span>
          <ChevronRight className="flip" aria-hidden/></a></li>;
      })}</ul>
    </section>)}
  </nav>;
  if (!section) return <div className="parent-screen">{index}</div>;
  let body: ReactNode;
  switch (section) {
    case 'connection': body = <>
      {data?.wahaPreparing && <Banner tone="info" title="WAHA עוד לא מוכן">ודאו ש־Docker ו־Compose v2 מותקנים ופועלים בשרת. שירות העדכון ינסה שוב לבד, והחיבור הקיים נשמר.</Banner>}
      <ConnectionCard connector={me.connector} data={data} qr={qr} busy={busy} overviewStale={stale} overviewFailed={failed}
        browserOnline={browserOnline} onConnect={onConnect} onDisconnect={onDisconnect}/>
      {data?.wahaUpgrade && <WahaUpgrade linked={!!data.linked} disabled={busy || stale || !browserOnline} />}
    </>; break;
    case 'storage': body = <StorageCard/>; break;
    case 'updates': body = <UpdatesPanel />; break;
    case 'check': body = <MessageCheckSettings children={data?.children ?? null} disabled={busy || stale}/>; break;
    case 'features': body = <Features children={data?.children ?? null} navigate={navigate}/>; break;
    case 'ai': body = <AiSettings/>; break;
    case 'address': body = <HomeAddress siteOrigin={me.siteOrigin} homeNetwork={me.homeNetwork} currentOrigin={location.origin} />; break;
    case 'diagnostics': body = <DiagnosticsPanel />; break;
    case 'appearance': body = <section className="parent-card" aria-labelledby="appearance-title">
      <h2 id="appearance-title" className="t-title">ערכת צבעים</h2>
      <p className="t-small t-muted">חל על המכשיר הזה בלבד, בכל המסכים של יחד.</p>
      <SegmentedControl label="ערכת צבעים" value={scheme.preference} onChange={value => scheme.setPreference(value as SchemePreference)}
        options={[{ id: 'system', label: 'לפי המכשיר' }, { id: 'light', label: 'בהיר' }, { id: 'dark', label: 'כהה' }]}/>
    </section>; break;
    case 'account': body = <section className="parent-card" aria-labelledby="me-title">
      <h2 id="me-title" className="t-title"><bdi>{me.user.name}</bdi></h2>
      <p className="t-small t-muted">חשבון ההורה. ההודעות נשלחות מהמספר שלך.</p>
      <div className="settings-actions">
        <Button icon={<KeyRound aria-hidden/>} disabled={busy || stale} onClick={onParentPassword}>שינוי הסיסמה שלי</Button>
        <Button icon={<MessageCircle aria-hidden/>} onClick={openChat}>השיחות של ההורה</Button>
        <Button icon={<LogOut aria-hidden/>} onClick={() => void logout()}>יציאה מהחשבון</Button>
      </div>
    </section>; break;
    case 'about': body = <section className="parent-card transparency" aria-labelledby="about-title">
      <h2 id="about-title" className="t-title">מה חשוב לדעת על המרחב הזה</h2>
      <p>זו עדיין זהות ההורה: ההודעות נשלחות מהמספר שלך, ואפשר לראות אותן ב־WhatsApp. השרת הוא מכשיר מקושר שעשוי לקבל ולפענח
        גם שיחות שלא מוצגות לילדים. שיחות מוכרות במשפחה נשמרות עבור ההורה גם בלי אישור לילד. רק שיחות שאושרו זמינות לילד; אין כאן
        פרטיות מההורה או הצפנה מקצה לקצה עד הדפדפן. מידע ניהולי של שיחות זמין להורה בלבד.</p>
      <p>ההיסטוריה עלולה להיות חלקית, במיוחד אחרי ניתוק. אין הבטחה לשחזור מלא. שיחות קול ווידאו, הצבעה בסקרים ותוכן חד־פעמי
        לא נתמכים. גיבויים מוצפנים עשויים להכיל מידע שנמחק, עד סוף תקופת השמירה.</p>
    </section>; break;
    case 'danger': body = <DangerZone busy={busy || stale} onErase={onErase}/>; break;
  }
  const page = <div className="parent-screen settings-page">
    <header className="parent-screen__head">
      {!wide && <IconButton label="חזרה להגדרות" onClick={() => navigate({ view: 'settings' })}><ArrowLeft className="flip" aria-hidden/></IconButton>}
      <h1 className="t-heading" tabIndex={-1} data-screen-title>{titles[section]}</h1>
    </header>
    {body}
  </div>;
  return wide ? <div className="settings-split">{index}{page}</div> : page;
}

function StorageCard() {
  const [storage, retry] = useStorage();
  if (storage === 'failed') return <EmptyState tone="error" text="לא הצלחנו לטעון את מצב האחסון." action={<Button onClick={retry}>ניסיון נוסף</Button>}/>;
  if (!storage) return <p className="parent-card t-small t-muted" role="status">טוענים את מצב האחסון…</p>;
  const other = Math.max(0, storage.used - storage.media.bytes - storage.database.bytes);
  return <section className="parent-card storage-card" aria-labelledby="storage-title">
    {storage.full && <Banner tone="error" title="האחסון מלא">מדיה חדשה לא נשמרת עד שיתפנה מקום. ההודעות עצמן ממשיכות להגיע.</Banner>}
    <h2 id="storage-title" className="t-title"><bdi>{bytes(storage.used)}</bdi> מתוך <bdi>{bytes(storage.limit)}</bdi></h2>
    <Meter value={storage.used} max={storage.limit} label="שימוש באחסון" valueText={`${bytes(storage.used)} מתוך ${bytes(storage.limit)}`}/>
    <dl className="storage-card__list">
      <div><dt>מדיה</dt><dd><bdi>{bytes(storage.media.bytes)}</bdi>, {storage.media.count === 1 ? 'קובץ אחד' : `${storage.media.count} קבצים`}</dd></div>
      <div><dt>מסד הנתונים</dt><dd><bdi>{bytes(storage.database.bytes)}</bdi></dd></div>
      {other > 0 && <div><dt>אחר</dt><dd><bdi>{bytes(other)}</bdi></dd></div>}
    </dl>
  </section>;
}
