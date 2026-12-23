import { useEffect, useRef, useState } from 'react';
import { Bell, CheckCheck, Eye, MessageCircleWarning } from 'lucide-react';
import { shownError, type ShownError } from '../api';
import { InlineError } from '../ErrorReference';
import type { FamilyOverview } from '../FamilyProgress';
import type { PublicMessage } from '../../src/service';
import { Banner, Button, EmptyState, SegmentedControl, Sheet, SkeletonRows, cx, useToast } from '../ui';
import { judgeAlert, markAlertsRead, readAlerts, readContext, worryNames, type AlertItem, type AlertKind, type Answer, type WorryLabel } from './familyApi';
import { fullTime, listTime } from './format';
import type { FamilyFeatures } from './Parent';

const childName = (data: FamilyOverview | null, id: string) => data?.children.find(child => child.id === id)?.name ?? 'חשבון שנמחק';

export const worries: Record<WorryLabel, string> = {
  insult: 'אולי עלבון', exclusion: 'אולי חרם או הדרה', threat: 'אולי איום', selfharm: 'אולי מצוקה', stranger: 'אולי פנייה חשודה',
};
export function alertTitle(alert: Pick<AlertItem, 'kind' | 'label'>, name: string) {
  if (alert.kind === 'model') return `${worries[alert.label ?? 'insult'] ?? 'כדאי לבדוק'}, אצל ${name}`;
  return alert.kind === 'word' ? `מילה במעקב אצל ${name}` : `שיתוף הודעה מ${name}`;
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
      <span className={cx('alert-row__icon', alert.kind === 'shown' && 'is-shown')} aria-hidden="true">{alert.kind === 'word' ? <Bell/> : alert.kind === 'model' ? <MessageCircleWarning/> : <Eye/>}</span>
      <span className="alert-row__text">
        <span className="alert-row__line1"><strong>{title}</strong><time dateTime={new Date(alert.time).toISOString()}>{listTime(alert.time)}</time></span>
        <span className="alert-row__chat" dir="auto">{alert.groupTitle}</span>
        <span className="alert-row__excerpt" dir="auto"><Highlighted text={excerpt(text, alert.words)} words={alert.words}/></span>
      </span>
      {!alert.read && <span className="alert-row__dot" aria-hidden="true"/>}
    </button>
  </li>;
}

/** Alerts of one kind, newest first; `revision` reloads them. */
export function useAlerts(kind: AlertKind | 'all', revision: number, enabled: boolean) {
  const [items, setItems] = useState<AlertItem[] | null>(null), [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<ShownError | null>(null), [loading, setLoading] = useState(false);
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
      setError(shownError(e));
    } finally { if (request === generation.current) setLoading(false); }
  };
  useEffect(() => { if (enabled) void load(); }, [kind, revision, enabled]);
  const update = (ids: string[]) => setItems(current => current && current.map(item => ids.includes(item.id) ? { ...item, read: true } : item));
  const judged = (id: string, answer: Answer) => setItems(current => current && current.map(item => item.id === id ? { ...item, answer } : item));
  return { items, cursor, error, loading, load, update, judged };
}

export function AlertsScreen({ data, features, revision, openChat }: {
  data: FamilyOverview | null; features: FamilyFeatures; revision: number; openChat: () => void;
}) {
  const [kind, setKind] = useState<AlertKind | 'all'>('all');
  const [open, setOpen] = useState<AlertItem | null>(null);
  const [marking, setMarking] = useState(false), [markError, setMarkError] = useState<ShownError | null>(null);
  const alerts = useAlerts(kind, revision, true);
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
    <p className="t-small t-muted parent-screen__lead">מילים שבחרתם, הודעות שנראות פוגעות, והודעות שהילדים בחרו להראות לכם. רק אתם רואים את הרשימה הזו.</p>
    <SegmentedControl label="סינון התראות" value={kind} onChange={value => setKind(value as AlertKind | 'all')}
      options={[{ id: 'all', label: 'הכול' }, { id: 'word', label: 'מילים' }, { id: 'model', label: 'בדיקה' }, { id: 'shown', label: 'הוצגו לי' }]}/>
    <InlineError error={markError}/>
    {alerts.error && !alerts.items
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
    <AlertDetail key={open?.id} alert={open} data={data} onJudged={alerts.judged} onClose={() => setOpen(null)} openChat={openChat}/>
  </div>;
}

/** The alert's message with the 5 before it, read-only. */
function AlertDetail({ alert, data, onJudged, onClose, openChat }: { alert: AlertItem | null; data: FamilyOverview | null; onJudged: (id: string, answer: Answer) => void; onClose: () => void; openChat: () => void }) {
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
    {alert.kind === 'model' && alert.label === 'selfharm' && <Banner tone="alert" title="אם יש חשש לסכנה מיידית">משטרה 100. ער״ן, עזרה ראשונה נפשית: 1201. מוקד 105 להגנה על ילדים ברשת.</Banner>}
    {!alert.message ? <Banner tone="info" title="ההודעה כבר לא קיימת">היא נמחקה מהשיחה או מהשרת אחרי ההתראה.</Banner>
      : <ol className="alert-context" aria-label="ההודעה וההודעות שלפניה">
          {failed && <li className="t-small t-muted">לא הצלחנו לטעון את ההודעות שלפניה.</li>}
          {(context ?? []).map(message => <ContextMessage key={message.id} message={message}/>)}
          <ContextMessage message={alert.message} words={alert.words} current/>
        </ol>}
    {alert.kind === 'model' && <Judge alert={alert} onJudged={onJudged}/>}
    <p className="t-small t-muted">{alert.kind === 'model' ? `המחשב שבבית סימן את ההודעה הזו, והוא עלול לטעות. בטאבלט של ${name} כתוב שההתראות פועלות, אבל ההתראה הזו לא מופיעה שם.`
      : alert.kind === 'shown' ? `ההודעה הזו נשלחה אליך מהטאבלט של ${name}. אף אחד אחר לא יודע.`
      : `בטאבלט של ${name} כתוב שההתראות פועלות, אבל הרשימה וההתראה הזו לא מופיעות שם.`}</p>
  </Sheet>;
}

/** "Was this right?": kept on the home server only, with the alert. One tap is enough;
 * after "wrong" the parent may say what it really was. */
function Judge({ alert, onJudged }: { alert: AlertItem; onJudged: (id: string, answer: Answer) => void }) {
  const told = alert.label ?? 'insult';
  const [value, setValue] = useState<Answer | null>(alert.answer ?? null), [saving, setSaving] = useState<Answer | null>(null), [error, setError] = useState<ShownError | null>(null);
  const save = async (answer: Answer) => {
    setSaving(answer); setError(null);
    try { await judgeAlert(alert.id, answer); setValue(answer); onJudged(alert.id, answer); } catch (e) { setError(shownError(e)); } finally { setSaving(null); }
  };
  const wrong = value !== null && value !== told;
  return <div className="alert-judge" role="group" aria-label="האם ההתראה נכונה?">
    <p className="t-small">האם ההתראה נכונה? התשובה נשמרת במחשב שבבית.</p>
    <div className="settings-actions">
      <Button aria-pressed={value === told} variant={value === told ? 'primary' : undefined} loading={saving === told} onClick={() => void save(told)}>נכונה</Button>
      <Button aria-pressed={wrong} variant={wrong ? 'primary' : undefined} loading={saving === 'none' && !wrong} onClick={() => { if (!wrong) void save('none'); }}>טעות</Button>
    </div>
    {wrong && <label className="alert-judge__kind t-small">מה באמת היה כאן?
      <select value={value} disabled={saving !== null} onChange={event => void save(event.target.value as Answer)}>
        <option value="none">שום דבר מדאיג</option>
        {(Object.keys(worryNames) as WorryLabel[]).filter(kind => kind !== told).map(kind => <option key={kind} value={kind}>{worryNames[kind]}</option>)}
      </select></label>}
    <InlineError error={error}/>
  </div>;
}

function ContextMessage({ message, words, current }: { message: PublicMessage; words?: string[]; current?: boolean }) {
  return <li className={cx('alert-context__message', current && 'is-current')}>
    <span className="alert-context__meta"><strong dir="auto">{message.fromMe ? 'נשלחה מהחשבון שלך' : message.sender}</strong>
      <time dateTime={new Date(message.time).toISOString()}>{listTime(message.time)}</time></span>
    <span dir="auto">{message.deleted ? 'ההודעה נמחקה' : <Highlighted text={message.text || 'קובץ מצורף'} words={words}/>}</span>
  </li>;
}

