import React, { useEffect, useRef, useState } from 'react';
import type { FamilyChild } from './FamilyProgress';
import type { ActionOutcome, ChildAccessChange } from './childManagementState';
import { ApiError, shownError, type ShownError } from './api';
import { ErrorReference } from './ErrorReference';
import { Banner, Button, Dialog } from './ui';

export function ChildAccessSettings({ child, disabled, stale, onChange }: {
  child: FamilyChild; disabled: boolean; stale: boolean; onChange: (change: ChildAccessChange) => Promise<ActionOutcome>;
}) {
  const [confirmation, setConfirmation] = useState<ChildAccessChange | null>(null);
  const [saving, setSaving] = useState(false), [result, setResult] = useState<ChildAccessChange | null>(null);
  const [rejected, setRejected] = useState<ShownError | null>(null);
  const working = useRef(false), mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const changed = !!confirmation && (child.id !== confirmation.childId ||
    !!child.paused === confirmation.paused || (child.accessRevision ?? 0) !== confirmation.revision);
  const close = () => { if (!working.current) setConfirmation(null); };
  const submit = async () => {
    if (!mounted.current || working.current || !confirmation || disabled || changed) return;
    const request = confirmation;
    working.current = true; setSaving(true); setResult(null); setRejected(null);
    // The parent refreshes authoritative state either way. A definite server answer is
    // shown as itself; a lost response stays "not confirmed" since it may have been applied.
    const outcome = await onChange(request);
    working.current = false;
    if (mounted.current) {
      setSaving(false); setConfirmation(null); setResult(request);
      setRejected(!outcome.ok && outcome.error instanceof ApiError ? shownError(outcome.error) : null);
    }
  };
  const confirmed = result && !stale && result.childId === child.id && !!child.paused === result.paused &&
    (child.accessRevision ?? 0) === result.revision + 1;
  const message = result && (stale ? 'לא ניתן לאמת את הפעולה. ממתינים לרענון לפני שינוי נוסף.' : confirmed
    ? result.paused ? 'הגישה הושהתה וכל המכשירים נותקו.' : 'הגישה הופעלה מחדש. צריך להיכנס שוב; חיבורים ישנים נשארים מנותקים.'
    : rejected ? `הפעולה לא בוצעה. ${rejected.text}`
    : 'לא התקבל אישור לפעולה. מוצג המצב האחרון מהשרת; בדקו אותו לפני ניסיון נוסף.');
  return <section className="parent-section child-access-settings" aria-labelledby={`child-access-${child.id}`} aria-busy={saving}>
    <h2 id={`child-access-${child.id}`} className="parent-subhead">גישה לחשבון</h2>
    <div className="parent-card">
      {child.paused && !stale && <Banner tone="warning" title="הגישה מושהית">אי אפשר להיכנס לחשבון או להשתמש בו עד שמפעילים אותה מחדש.</Banner>}
      <p className="t-small" role="status">{stale ? 'ממתינים לאימות מצב הגישה מול השרת.' : child.paused ? 'השיחות, הסיסמה והגדרות הזמן נשמרו.' : 'הגישה פעילה, לפי הגדרות הזמן.'}</p>
      <p className="t-small t-muted">השהיה מנתקת את המכשירים ושומרת את הסיסמה, השיחות והגדרות הזמן. הזמן שנותר נשמר; מכסת היום ממשיכה להתחדש כרגיל.</p>
      <Button variant={child.paused ? 'primary' : 'secondary'} disabled={disabled || saving} onClick={() => {
        if (working.current || disabled) return;
        setResult(null); setRejected(null); setConfirmation({ childId: child.id, paused: !child.paused, revision: child.accessRevision ?? 0 });
      }}>{child.paused ? 'הפעלת הגישה מחדש' : 'השהיית הגישה'}</Button>
      {result && <p className="t-small" role={confirmed || stale ? 'status' : 'alert'}>{message}</p>}
      {result && !confirmed && !stale && rejected && <ErrorReference code={rejected.code} refId={rejected.ref}/>}
    </div>
    <Dialog open={!!confirmation} onClose={close}
      title={<>{confirmation?.paused ? 'להשהות' : 'להפעיל מחדש'} את הגישה של <bdi>{child.name}</bdi>?</>}
      actions={<>
        <Button disabled={saving} onClick={close}>ביטול</Button>
        <Button variant="primary" loading={saving} disabled={disabled || changed} onClick={() => void submit()}>
          {confirmation?.paused ? 'אישור השהיה' : 'אישור הפעלה מחדש'}</Button>
      </>}>
      {confirmation?.paused
        ? <ul><li>כל המכשירים המחוברים ינותקו, ואי אפשר יהיה להיכנס עד להפעלה מחדש.</li>
            <li>הסיסמה, הרשאות השיחות והגדרות הזמן נשמרות.</li><li>תוכן שכבר הורד למכשיר לא נמחק מרחוק.</li></ul>
        : <ul><li>אפשר יהיה להיכנס שוב עם אותה סיסמה, לפי הזמן שנותר.</li><li>מכשירים שהתנתקו לא יתחברו אוטומטית.</li></ul>}
      {changed && <p role="alert">מצב הגישה השתנה. סגרו את החלון ובדקו את המצב המעודכן.</p>}
    </Dialog>
  </section>;
}
