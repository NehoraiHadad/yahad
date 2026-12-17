import { useEffect, useRef, useState } from 'react';
import { Bell, CheckCheck, Eye } from 'lucide-react';
import { shownError, type ShownError } from '../api';
import { InlineError } from '../ErrorReference';
import type { FamilyOverview } from '../FamilyProgress';
import type { PublicMessage } from '../../src/service';
import { Banner, Button, EmptyState, SegmentedControl, Sheet, SkeletonRows, cx, useToast } from '../ui';
import { markAlertsRead, missingRoute, readAlerts, readContext, type AlertItem, type AlertKind } from './familyApi';
import { fullTime, listTime } from './format';
import type { FamilyFeatures } from './Parent';

const childName = (data: FamilyOverview | null, id: string) => data?.children.find(child => child.id === id)?.name ?? 'חשבון שנמחק';

export function alertTitle(alert: AlertItem, name: string) {
  return alert.kind === 'word' ? `מילה במעקב אצל ${name}` : `${name} שיתפו איתך הודעה`;
}

/** The message text with the matched words marked (case-insensitive, whole text kept). */
export function Highlighted({ text, words = [] }: { text: string; words?: string[] }) {
  const terms = words.map(word => word.trim()).filter(Boolean);
  if (!terms.length) return <>{text}</>;
  const pattern = new RegExp('(' + terms.map(word => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')', 'giu');
  return <>{text.split(pattern).map((part, index) => index % 2 ? <mark key={index}>{part}</mark> : part)}</>;
}

/** An excerpt around the first matched word, so the match is visible in one line. */
export function excerpt(text: string, words: string[] = [], room = 60) {
  const lower = text.toLocaleLowerCase();
  const at = Math.min(...words.map(word => lower.indexOf(word.toLocaleLowerCase())).filter(index => index >= 0), Infinity);
  if (!Number.isFinite(at) || at < room / 2) return text.length > room * 2 ? text.slice(0, room * 2) + '…' : text;
  return '…' + text.slice(at - room / 2, at + room * 1.5) + (text.length > at + room * 1.5 ? '…' : '');
}

export function AlertRow({ alert, data, onOpen }: { alert: AlertItem; data: FamilyOverview | null; onOpen: () => void }) {
  const name = childName(data, alert.childId), title = alertTitle(alert, name);
  const text = alert.message ? alert.message.text || 'קובץ מצורף' : 'ההודעה כבר לא קיימת';
  return <li>
    <button type="button" className={cx('alert-row', !alert.read && 'is-unread')} onClick={onOpen}
      aria-label={`${title}, ${alert.groupTitle}, ${fullTime(alert.time)}${alert.read ? '' : ', לא נקראה'}`}>
      <span className={cx('alert-row__icon', alert.kind === 'shown' && 'is-shown')} aria-hidden="true">{alert.kind === 'word' ? <Bell/> : <Eye/>}</span>
      <span className="alert-row__text">
        <span className="alert-row__line1"><strong>{title}</strong><time dateTime={new Date(alert.time).toISOString()}>{listTime(alert.time)}</time></span>
        <span className="alert-row__chat" dir="auto">{alert.groupTitle}</span>
        <span className="alert-row__excerpt" dir="auto"><Highlighted text={excerpt(text, alert.words)} words={alert.words}/></span>
      </span>
      {!alert.read && <span className="alert-row__dot" aria-hidden="true"/>}
    </button>
  </li>;
}

/** Latest alerts for Home; null while the family API is absent. */
export function useAlerts(kind: AlertKind | 'all', revision: number, enabled: boolean) {
  const [items, setItems] = useState<AlertItem[] | null>(null), [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<ShownError | null>(null), [loading, setLoading] = useState(false), [missing, setMissing] = useState(false);
  const generation = useRef(0);
  const load = async (more = false) => {
    const request = ++generation.current;
    setLoading(true); setError(null);
    try {
      const page = await readAlerts(kind, more ? cursor : null);
      if (request !== generation.current) return;
      setItems(current => more && current ? [...current, ...page.items] : page.items);
      setCursor(page.cursor);
    } catch (e) {
      if (request !== generation.current) return;
      if (missingRoute(e)) setMissing(true); else setError(shownError(e));
    } finally { if (request === generation.current) setLoading(false); }
  };
  useEffect(() => { if (enabled) void load(); }, [kind, revision, enabled]);
  const update = (ids: string[]) => setItems(current => current && current.map(item => ids.includes(item.id) ? { ...item, read: true } : item));
  return { items, cursor, error, loading, missing, load, update };
}

export function AlertsScreen({ data, features, revision, openChat }: {
  data: FamilyOverview | null; features: FamilyFeatures; revision: number; openChat: () => void;
}) {
  const [kind, setKind] = useState<AlertKind | 'all'>('all');
  const [open, setOpen] = useState<AlertItem | null>(null);
  const [marking, setMarking] = useState(false), [markError, setMarkError] = useState<ShownError | null>(null);
  const alerts = useAlerts(kind, revision, features.available === true);
  const toast = useToast();
  const unreadIds = (alerts.items ?? []).filter(item => !item.read).map(item => item.id);
  const mark = async (ids: string[]) => {
    if (!ids.length) return true;
    setMarkError(null);
    try {
      const result = await markAlertsRead(ids);
      alerts.update(ids); features.setUnread(result.unread);
      return true;
    } catch (e) { setMarkError(shownError(e)); return false; }
  };
  return <div className="parent-screen">
    <header className="parent-screen__head">
      <h1 className="t-heading" tabIndex={-1} data-screen-title>התראות</h1>
      {!!unreadIds.length && <Button variant="quiet" icon={<CheckCheck aria-hidden/>} loading={marking}
        onClick={async () => { setMarking(true); if (await mark(unreadIds)) toast.show({ message: 'כל ההתראות סומנו כנקראו.' }); setMarking(false); }}>
        סימון הכול כנקרא</Button>}
    </header>
    <p className="t-small t-muted parent-screen__lead">מילים שבחרתם להתריע עליהן, והודעות שהילדים בחרו להראות לכם. רק אתם רואים את הרשימה הזו.</p>
    <SegmentedControl label="סינון התראות" value={kind} onChange={value => setKind(value as AlertKind | 'all')}
      options={[{ id: 'all', label: 'הכול' }, { id: 'word', label: 'מילים' }, { id: 'shown', label: 'הוצגו לי' }]}/>
    <InlineError error={markError}/>
    {features.available === false || alerts.missing
      ? <EmptyState text="ההתראות עוד לא זמינות בגרסה הזו של השרת. אחרי עדכון הן יופיעו כאן."/>
      : alerts.error && !alerts.items
        ? <EmptyState tone="error" text="לא הצלחנו לטעון את ההתראות." action={<Button onClick={() => void alerts.load()}>ניסיון נוסף</Button>}>
            <InlineError error={alerts.error}/></EmptyState>
        : !alerts.items
          ? <div className="parent-card"><SkeletonRows count={3} label="טוענים התראות…"/></div>
          : !alerts.items.length
            ? <EmptyState icon={<Bell/>} text={kind === 'all' ? 'אין התראות. כשתהיה התראה חדשה, היא תופיע כאן.' : 'אין התראות מהסוג הזה.'}/>
            : <>
                <ul className="parent-card alert-list">{alerts.items.map(alert =>
                  <AlertRow key={alert.id} alert={alert} data={data} onOpen={() => { setOpen(alert); if (!alert.read) void mark([alert.id]); }}/>)}</ul>
                {alerts.cursor && <Button loading={alerts.loading} onClick={() => void alerts.load(true)}>טעינת התראות קודמות</Button>}
                {alerts.error && <InlineError error={alerts.error}/>}
              </>}
    <AlertDetail alert={open} data={data} onClose={() => setOpen(null)} openChat={openChat}/>
  </div>;
}

/** The alert's message with the 5 before it, read-only. */
function AlertDetail({ alert, data, onClose, openChat }: { alert: AlertItem | null; data: FamilyOverview | null; onClose: () => void; openChat: () => void }) {
  const [context, setContext] = useState<PublicMessage[] | null>(null), [failed, setFailed] = useState(false);
  useEffect(() => {
    setContext(null); setFailed(false);
    if (!alert?.message) return;
    let current = true;
    readContext(alert.groupId, alert.message).then(value => { if (current) setContext(value); }, () => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [alert?.id]);
  if (!alert) return null;
  const name = childName(data, alert.childId);
  return <Sheet open onClose={onClose} title={alertTitle(alert, name)} className="alert-sheet"
    footer={<Button block onClick={() => { onClose(); openChat(); }}>מעבר לשיחות של ההורה</Button>}>
    <p className="t-small t-muted"><bdi>{alert.groupTitle}</bdi>, <time dateTime={new Date(alert.time).toISOString()}>{fullTime(alert.time)}</time></p>
    {alert.kind === 'word' && !!alert.words?.length && <p className="t-small">המילים שנמצאו: {alert.words.map((word, index) =>
      <span key={word}>{index ? ', ' : ''}<mark>{word}</mark></span>)}</p>}
    {!alert.message ? <Banner tone="info" title="ההודעה כבר לא קיימת">היא נמחקה מהשיחה או מהשרת אחרי ההתראה.</Banner>
      : <ol className="alert-context" aria-label="ההודעה וההודעות שלפניה">
          {failed && <li className="t-small t-muted">לא הצלחנו לטעון את ההודעות שלפניה.</li>}
          {(context ?? []).map(message => <ContextMessage key={message.id} message={message}/>)}
          <ContextMessage message={alert.message} words={alert.words} current/>
        </ol>}
    <p className="t-small t-muted">{alert.kind === 'shown' ? `${name} בחרו להראות לך את ההודעה הזו. אף אחד אחר לא יודע.`
      : `${name} רואים בטאבלט שההתראות על מילים פועלות, אבל לא את הרשימה ולא את ההתראה הזו.`}</p>
  </Sheet>;
}

function ContextMessage({ message, words, current }: { message: PublicMessage; words?: string[]; current?: boolean }) {
  return <li className={cx('alert-context__message', current && 'is-current')}>
    <span className="alert-context__meta"><strong dir="auto">{message.fromMe ? 'נשלחה מהחשבון שלך' : message.sender}</strong>
      <time dateTime={new Date(message.time).toISOString()}>{listTime(message.time)}</time></span>
    <span dir="auto">{message.deleted ? 'ההודעה נמחקה' : <Highlighted text={message.text || 'קובץ מצורף'} words={words}/>}</span>
  </li>;
}

