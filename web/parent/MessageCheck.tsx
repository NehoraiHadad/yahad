import { useEffect, useState, type ReactNode } from 'react';
import { shownError, type ShownError } from '../api';
import { Banner, Button, EmptyState, Switch } from '../ui';
import { ReportSheet } from './ReportSheet';
import { readMessageCheck, saveMessageCheck, type MessageCheck } from './familyApi';

const faults: Record<NonNullable<MessageCheck['model']['fault']>, ReactNode> = {
  offline: 'אין כרגע חיבור לאינטרנט במחשב שבו מותקן יחד. בדקו את החיבור ונסו שוב.',
  blocked: <>נראה שסינון האינטרנט או חומת האש חוסמים את האתר שממנו מורידים את הבדיקה. בקשו מספק הסינון לפתוח את <bdi>huggingface.co</bdi> ואת <bdi>hf.co</bdi> (כולל כתובות המשנה שלהם), ואז נסו שוב. ההורדה היא חד־פעמית.</>,
  download: 'ההורדה נקטעה או שאתר ההורדות לא זמין כרגע. נסו שוב בעוד כמה דקות.',
  space: 'אין מספיק מקום פנוי בדיסק של השרת.',
  memory: 'אין כרגע מספיק זיכרון פנוי במחשב הזה.',
  check: 'הבדיקה לא עבדה כמו שצריך במחשב הזה, ולכן היא לא הופעלה.',
  unsupported: 'הבדיקה עוד לא נתמכת בסוג ההתקנה הזה.',
};

/** One switch per child. The server picks the model for its computer; the parent only sees
 * whether the check works, and is told plainly when it does not. */
export function MessageCheckCard({ child, disabled }: { child: { id: string; name: string }; disabled: boolean }) {
  const [value, setValue] = useState<MessageCheck | null>(null), [failed, setFailed] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [saving, setSaving] = useState(false), [error, setError] = useState<ShownError | null>(null);
  const load = () => { readMessageCheck().then(next => { setValue(next); setFailed(false); }, () => setFailed(true)); };
  useEffect(load, [child.id]);
  const on = !!value?.children.includes(child.id), { state, progress, pack, fault } = value?.model ?? { state: 'off' as const };
  const busy = on && (state === 'downloading' || state === 'checking' || state === 'off');
  useEffect(() => {
    if (!busy || saving) return;
    const timer = setInterval(load, 2000);
    return () => clearInterval(timer);
  }, [busy, saving]);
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
            description={<>עלבונות, חרם, איומים, מצוקה ופניות חשודות. <bdi>{child.name}</bdi> רואים בטאבלט שההתראות פועלות.</>}
            error={error ? <>{error.text}</> : undefined} onChange={enabled => void save(enabled)}/>
          <div role="status">
            {on && busy && <p className="t-small">{state === 'downloading' ? `מורידים את הבדיקה למחשב שלך… ${progress ?? 0}%` : 'בודקים שהכול עובד במחשב שלך…'}</p>}
            {on && state === 'ready' && <p className="t-small">{pack === 'small'
              ? 'הבדיקה פועלת. המחשב הזה מתאים לגרסה הקטנה, שמפספסת יותר.' : 'הבדיקה פועלת ומותאמת למחשב שלך.'}</p>}
          </div>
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
