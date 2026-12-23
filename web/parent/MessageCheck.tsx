import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import { shownError, type ShownError } from '../api';
import { Banner, Button, EmptyState, Switch } from '../ui';
import { ReportSheet } from './ReportSheet';
import { fullTime, listTime } from './format';
import { readMessageCheck, saveMessageCheck, tryMessageCheck, worryNames, type CheckTry, type MessageCheck } from './familyApi';

const faults: Record<NonNullable<MessageCheck['model']['fault']>, ReactNode> = {
  offline: 'אין כרגע חיבור לאינטרנט במחשב שבו מותקן יחד. בדקו את החיבור ונסו שוב.',
  blocked: <>נראה שסינון האינטרנט או חומת האש חוסמים את האתר שממנו מורידים את הבדיקה. בקשו מספק הסינון לפתוח את <bdi>huggingface.co</bdi> ואת <bdi>hf.co</bdi> (כולל כתובות המשנה שלהם), ואז נסו שוב. ההורדה היא חד־פעמית.</>,
  download: 'ההורדה נקטעה או שאתר ההורדות לא זמין כרגע. נסו שוב בעוד כמה דקות.',
  space: 'אין מספיק מקום פנוי בדיסק של השרת.',
  memory: 'אין כרגע מספיק זיכרון פנוי במחשב הזה.',
  check: 'הבדיקה לא עבדה כמו שצריך במחשב הזה, ולכן היא לא הופעלה.',
  unsupported: 'הבדיקה עוד לא נתמכת בסוג ההתקנה הזה.',
};

const packs = { large: 'הגדול, המדויק ביותר', medium: 'הבינוני', small: 'הקטן, שמפספס יותר' };

/** What the check is doing: the model this computer runs, how much it has read, and a way
 * to see it work without a message in WhatsApp. */
export function CheckStatus({ value }: { value: MessageCheck }) {
  const { state, progress, pack } = value.model, { count, at } = value.seen;
  const [trying, setTrying] = useState(false), [result, setResult] = useState<CheckTry | null>(null), [error, setError] = useState<ShownError | null>(null);
  const attempt = async () => {
    setTrying(true); setResult(null); setError(null);
    try { setResult(await tryMessageCheck()); } catch (e) { setError(shownError(e)); } finally { setTrying(false); }
  };
  if (state !== 'ready') return <div role="status">
    {state !== 'failed' && <p className="t-small">{state === 'downloading' ? `מורידים את הבדיקה למחשב שלך… ${progress ?? 0}%` : 'בודקים שהכול עובד במחשב שלך…'}</p>}
  </div>;
  return <div className="check-status">
    <div role="status">
      <p className="t-small"><strong>הבדיקה פועלת.</strong>{pack && <> המודל שמתאים למחשב שלך: {packs[pack]}.</>}</p>
      <p className="t-small t-muted">{at === null ? 'עוד לא נבדקו הודעות. נבדקות רק הודעות חדשות, בשיחות שפתוחות לילדים.'
        : <>{count === 1 ? 'נבדקה הודעה אחת' : <>נבדקו <bdi>{count.toLocaleString('he')}</bdi> הודעות</>}. הבדיקה האחרונה: <time dateTime={new Date(at).toISOString()} title={fullTime(at)}>{listTime(at)}</time>.</>}</p>
    </div>
    <Button loading={trying} onClick={() => void attempt()}>בדיקה עכשיו</Button>
    <div role="status">
      {trying && <p className="t-small t-muted">המודל קורא משפט לדוגמה. בפעם הראשונה זה יכול לקחת עד דקה.</p>}
      {result && <Banner tone={result.told ? 'info' : 'error'} title={result.told ? 'הבדיקה עובדת' : 'המשפט לדוגמה לא זוהה'}>
        {result.told ? <>המשפט לדוגמה "{result.text}" זוהה בתור {worryNames[result.label]}. על הודעה כזו בשיחה הייתה מגיעה אליך התראה. המשפט לא נשלח לאף אחד.</>
          : 'המודל ענה, אבל לא התריע על משפט מאיים. כבו והפעילו את הבדיקה מחדש. אם זה חוזר, אל תסמכו עליה.'}</Banner>}
      {error && <Banner tone="error" title="הניסיון לא הצליח">{error.text}</Banner>}
    </div>
  </div>;
}

/** Reads the state, and again while something is happening or the screen stays open. */
function useMessageCheck(key: string, paused = false) {
  const [value, setValue] = useState<MessageCheck | null>(null), [failed, setFailed] = useState(false);
  const load = () => { readMessageCheck().then(next => { setValue(next); setFailed(false); }, () => setFailed(true)); };
  useEffect(load, [key]);
  const active = !!value?.children.length, wait = active && ['downloading', 'checking', 'off'].includes(value!.model.state) ? 2000 : 20_000;
  useEffect(() => {
    if (!active || paused) return;
    const timer = setInterval(load, wait);
    return () => clearInterval(timer);
  }, [active, wait, paused]);
  return { value, setValue, failed, load };
}

/** The settings screen: is it working, and for whom. The switch itself stays with the child. */
export function MessageCheckSettings({ children, childLink }: { children: { id: string; name: string }[] | null; childLink: (id: string) => { href: string; onClick: (event: MouseEvent) => void } }) {
  const { value, failed, load } = useMessageCheck('settings');
  if (!value) return failed ? <EmptyState tone="error" text="לא הצלחנו לטעון את ההגדרה הזו." action={<Button onClick={load}>ניסיון נוסף</Button>}/>
    : <p className="parent-card t-small t-muted" role="status">טוענים…</p>;
  const { state, fault } = value.model;
  return <>
    <section className="parent-card" aria-labelledby="check-title">
      <h2 id="check-title" className="t-title">התראות על הודעות שנראות פוגעות</h2>
      <p>המחשב שבבית קורא הודעות חדשות ומתריע לך על עלבונות, חרם, איומים, מצוקה ופניות חשודות. ההודעות לא נשלחות לשום מקום.</p>
      {!value.children.length ? <p className="t-small t-muted">הבדיקה כבויה אצל כולם. בחרו ילד או ילדה כדי להפעיל.</p>
        : state === 'failed' ? <Banner tone="error" title="הבדיקה לא פועלת">{faults[fault ?? 'check']}</Banner> : <CheckStatus value={value}/>}
      <p className="t-small t-muted">הבדיקה ניסיונית: היא מפספסת חלק מההודעות ולפעמים טועה, אז היא לא מחליפה שיחה עם הילדים.</p>
    </section>
    <section className="parent-section" aria-labelledby="check-children">
      <h2 id="check-children" className="parent-subhead">הפעלה לכל ילד</h2>
      {children?.length ? <ul className="parent-card settings-rows">{children.map(child => <li key={child.id}><a {...childLink(child.id)}>
        <span className="settings-rows__text"><strong><bdi>{child.name}</bdi></strong><small>{value.children.includes(child.id) ? 'פועלת' : 'כבויה'}</small></span>
        <ChevronRight className="flip" aria-hidden/></a></li>)}</ul>
        : <p className="parent-card t-small t-muted">{children ? 'עוד אין חשבונות לילדים.' : 'טוענים…'}</p>}
    </section>
  </>;
}

/** One switch per child. The server picks the model for its computer; the parent only sees
 * whether the check works, and is told plainly when it does not. */
export function MessageCheckCard({ child, disabled }: { child: { id: string; name: string }; disabled: boolean }) {
  const [reporting, setReporting] = useState(false);
  const [saving, setSaving] = useState(false), [error, setError] = useState<ShownError | null>(null);
  const { value, setValue, failed, load } = useMessageCheck(child.id, saving);
  const on = !!value?.children.includes(child.id), { state, fault } = value?.model ?? { state: 'off' as const };
  const save = async (enabled: boolean) => {
    setSaving(true); setError(null);
    try { setValue(await saveMessageCheck(child.id, enabled)); } catch (e) { setError(shownError(e)); } finally { setSaving(false); }
  };
  return <section className="parent-section" aria-labelledby="message-check-title">
    <h2 id="message-check-title" className="parent-subhead">בדיקת הודעות (ניסיוני)</h2>
    {!value ? failed
      ? <EmptyState tone="error" text="לא הצלחנו לטעון את ההגדרה הזו." action={<Button onClick={load}>ניסיון נוסף</Button>}/>
      : <p className="parent-card t-small t-muted" role="status">טוענים…</p>
      : <div className="parent-card message-check">
          <Switch label="התראה על הודעות שנראות פוגעות" checked={on} busy={saving} disabled={disabled}
            description={<>עלבונות, חרם, איומים, מצוקה ופניות חשודות. בטאבלט של <bdi>{child.name}</bdi> כתוב שההתראות פועלות.</>}
            error={error ? <>{error.text}</> : undefined} onChange={enabled => void save(enabled)}/>
          {on && <CheckStatus value={value}/>}
          {on && state === 'failed' && <Banner tone="error" title="הבדיקה לא פועלת"
            action={<Button loading={saving} disabled={disabled} onClick={() => void save(true)}>ניסיון נוסף</Button>}>{faults[fault ?? 'check']}</Banner>}
          <p className="t-small t-muted">ההודעות נבדקות במחשב שבבית ולא נשלחות לשום מקום. הבדיקה מפספסת חלק מההודעות ולפעמים טועה, אז היא לא מחליפה שיחה עם הילדים. היא מתאימה לעברית.</p>
          {on && <Button variant="quiet" onClick={() => setReporting(true)}>עזרה בשיפור הבדיקה</Button>}
          {!on && <p className="t-small t-muted">בהפעלה הראשונה השרת מוריד עד 385MB מ־Hugging Face.</p>}
        </div>}
    {/* Outside the card: its margins would reach into the sheet. */}
    <ReportSheet open={reporting} onClose={() => setReporting(false)}/>
  </section>;
}
