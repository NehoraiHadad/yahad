import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { api, shownError, type ShownError } from '../api';
import type { ActionOutcome } from '../childManagementState';
import { InlineError } from '../ErrorReference';
import { Button, Dialog, Field } from '../ui';

/** The two family-wide destructive actions, each an outlined danger button that opens a dialog. */
export function DangerZone({ busy, onErase }: { busy: boolean; onErase: () => Promise<ActionOutcome> }) {
  const [erase, setErase] = useState(false), [deleting, setDeleting] = useState(false);
  const [ack, setAck] = useState(false), [working, setWorking] = useState(false), [error, setError] = useState<ShownError | null>(null);
  return <section className="parent-card danger-zone" aria-labelledby="danger-title">
    <h2 id="danger-title" className="t-title">מחיקה</h2>
    <div className="danger-zone__item">
      <p className="t-small t-muted">ניתוק WhatsApp ומחיקת כל השיחות והמדיה בשרת. חשבונות הילדים נשמרים.</p>
      <Button variant="danger" icon={<Trash2 aria-hidden/>} disabled={busy} onClick={() => { setAck(false); setError(null); setErase(true); }}>ניתוק ומחיקת נתוני השיחות</Button>
    </div>
    <div className="danger-zone__item">
      <p className="t-small t-muted">מחיקת המשפחה כולה: כל החשבונות, ההרשאות, השיחות והמדיה.</p>
      <Button variant="danger" icon={<Trash2 aria-hidden/>} onClick={() => setDeleting(true)}>מחיקת המשפחה והחשבונות</Button>
    </div>
    <Dialog open={erase} destructive onClose={() => { if (!working) setErase(false); }} title="למחוק את כל נתוני השיחות?"
      acknowledge={{ label: 'הבנתי שזה סופי', checked: ack, onChange: setAck }}
      actions={<>
        <Button disabled={working} onClick={() => setErase(false)}>ביטול</Button>
        <Button variant="danger-solid" data-requires-ack loading={working} onClick={async () => {
          setWorking(true); setError(null);
          const result = await onErase();
          setWorking(false);
          if (result.ok) setErase(false); else setError(result.error ? shownError(result.error) : null);
        }}>מחיקת נתוני השיחות</Button>
      </>}>
      <ul>
        <li>WhatsApp ינותק, ונתוני הקישור יימחקו מהשרת.</li>
        <li>כל השיחות והמדיה בשרת יימחקו. הילדים לא יראו אותן יותר.</li>
        <li>חשבונות הילדים נשמרים.</li>
        <li>גיבויים יפוגו לפי מדיניות השמירה. עותקים שהורדו למכשירים נשארים שם.</li>
      </ul>
      <InlineError error={error}/>
    </Dialog>
    <DeleteFamilyDialog open={deleting} onClose={() => setDeleting(false)}/>
  </section>;
}

/** Stays mounted while closed, so the typed password and last error survive reopening. */
export function DeleteFamilyDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [password, setPassword] = useState(''), [ack, setAck] = useState(false), [working, setWorking] = useState(false),
    [confirmError, setConfirmError] = useState<ShownError | null>(null), [missing, setMissing] = useState(false);
  const submit = async () => {
    if (working) return;
    if (!password) { setMissing(true); return; }
    setConfirmError(null); setWorking(true);
    try {
      await api('/parent/family', 'DELETE', { password });
      window.dispatchEvent(new Event('session-expired'));
    } catch (e) {
      setConfirmError(shownError(e));
    } finally { setWorking(false); }
  };
  return <Dialog open={open} destructive onClose={() => { if (!working) onClose(); }} title="למחוק את המשפחה?"
    acknowledge={{ label: 'הבנתי שזה סופי', checked: ack, onChange: setAck }}
    actions={<>
      <Button disabled={working} onClick={onClose}>ביטול</Button>
      <Button variant="danger-solid" data-requires-ack loading={working} onClick={() => void submit()}>מחיקת המשפחה</Button>
    </>}>
    <ul>
      <li>כל החשבונות, ההרשאות, השיחות והמדיה יימחקו. אי אפשר לבטל.</li>
      <li>גיבויים קיימים פגים לפי מדיניות השמירה. עותקים שהורדו למכשירים נשארים שם.</li>
    </ul>
    <form onSubmit={event => { event.preventDefault(); if (ack) void submit(); }}>
      <Field label="סיסמת ההורה" type="password" required autoComplete="current-password" value={password}
        error={missing && !password ? 'כתבו את הסיסמה שלכם כדי לאשר.' : undefined}
        onChange={event => { setPassword(event.target.value); setMissing(false); }}/>
    </form>
    <InlineError error={confirmError}/>
  </Dialog>;
}
