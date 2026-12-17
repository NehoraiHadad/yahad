import React, { useRef, useState } from 'react';
import { XCircle } from 'lucide-react';
import { ApiError, ApiNetworkError, api, isTransientApiError, shownError, type ShownError } from './api';
import { ErrorReference } from './ErrorReference';
import { normalizeAccountName } from '../src/account-name';
import { AuthLayout } from './auth/AuthLayout';
import { Button, Field, Sheet } from './ui';

export const passphraseHelp = 'אפשר לבחור קוד קצר של 4 תווים לפחות — מספרים, אותיות או שילוב. סיסמה ארוכה עדיין נתמכת ובטוחה יותר. בחרו קוד שונה לכל חשבון; אחרי ניסיונות שגויים הכניסה תושהה זמנית.';

/** First-run setup (the parent's account, a full page) or adding a child (a sheet over the
 * parent's screen). A lost response may still have created the account, so the form then
 * locks and says where to check instead of offering a second create. */
export function FamilySetup({ setupToken, onDone, onClose }: {
  setupToken?: string; onDone: (childId?: string) => void; onClose?: () => void;
}) {
  const setup = setupToken !== undefined;
  const [name, setName] = useState(''), [familyName, setFamilyName] = useState('המשפחה שלנו'),
    [password, setPassword] = useState(''), [confirmation, setConfirmation] = useState(''),
    [uncertain, setUncertain] = useState(false),
    [nameInvalid, setNameInvalid] = useState(false),
    [busy, setBusy] = useState(false), [error, setError] = useState<ShownError | null>(null);
  const submitting = useRef(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); if (submitting.current || uncertain) return; setError(null); setNameInvalid(false);
    if (password !== confirmation) { setError({ text: 'הסיסמאות אינן זהות. נסו שוב בשדה האישור.' }); return; }
    let accountName: string;
    try { accountName = normalizeAccountName(name); }
    catch { setNameInvalid(true); setError({ text: 'כתבו שם באורך 1–60 תווים: אותיות, מספרים, רווח, נקודה או מקף.' }); return; }
    submitting.current = true; setBusy(true);
    try {
      let childId: string | undefined;
      if (setup) {
        await api('/setup', 'POST', { familyName: familyName.trim() || 'המשפחה שלנו', name: accountName, password, confirmation },
          { 'X-Setup-Token': setupToken });
        localStorage.removeItem('yachad-locked');
      } else childId = (await api<{id: string}>('/parent/children', 'POST', { name: accountName, password, confirmation })).id;
      setPassword(''); setConfirmation(''); onDone(childId);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'NAME_UNAVAILABLE') setNameInvalid(true);
      // A lost or failed response may still have created the account: lock the form and send
      // the person to check, keeping the code and reference of what actually came back.
      const unconfirmed = e instanceof ApiNetworkError || e instanceof SyntaxError || isTransientApiError(e);
      if (unconfirmed) setUncertain(true);
      setError(!unconfirmed ? shownError(e) : { ...shownError(e), text: setup
        ? 'לא התקבל אישור מהשרת. ייתכן שהחשבון נוצר. עברו לכניסה ונסו את הפרטים שבחרתם לפני פתיחת הכנה חדשה.'
        : 'לא התקבל אישור מהשרת. ייתכן שהחשבון נוצר. סגרו את החלון ובדקו ברשימת החשבונות לפני יצירה נוספת.' });
    }
    finally { submitting.current = false; setBusy(false); }
  };
  const locked = busy || uncertain;
  const fields = <>
    {setup && <Field id="family-label" label="שם המשפחה באפליקציה" disabled={locked} autoComplete="off" maxLength={80}
      value={familyName} onChange={e => setFamilyName(e.target.value)} />}
    <Field id="account-name" label={setup ? 'השם שלך' : 'שם הילד או הילדה'} disabled={locked} dir="auto" autoFocus={setup} required
      autoComplete="username" spellCheck={false} autoCapitalize="none" autoCorrect="off" maxLength={120}
      className={nameInvalid ? 'is-invalid' : undefined} aria-invalid={nameInvalid} aria-describedby="family-error"
      hint="שם אחד שמופיע באפליקציה וגם משמש לכניסה. אפשר בעברית או באנגלית, עד 60 תווים."
      value={name} onChange={e => { setName(e.target.value); setNameInvalid(false); setError(null); }} />
    <Field id="family-password" label="סיסמה" type="password" disabled={locked} dir="auto" spellCheck={false} autoCapitalize="none"
      autoCorrect="off" autoComplete="new-password" required minLength={4} maxLength={256} hint={passphraseHelp}
      aria-describedby="family-error" value={password} onChange={e => setPassword(e.target.value)} />
    <Field id="family-confirmation" label="אישור הסיסמה" type="password" disabled={locked} dir="auto" spellCheck={false} autoCapitalize="none"
      autoCorrect="off" autoComplete="new-password" required minLength={4} maxLength={256}
      aria-describedby="family-error" value={confirmation} onChange={e => setConfirmation(e.target.value)} />
    <div className="family-error" id="family-error" role={error ? 'alert' : undefined}>
      {error && <p><XCircle aria-hidden /><span>{error.text}</span></p>}
      {error && <ErrorReference code={error.code} refId={error.ref} />}
    </div>
  </>;
  const create = setup ? 'יצירת חשבון והמשך' : 'יצירה ובחירת שיחות';
  if (setup) return <AuthLayout labelledBy="family-form-title">
    <header className="auth__head">
      <h1 id="family-form-title" className="auth__title">ברוכים הבאים ליחד</h1>
      <p>יוצרים את חשבון ההורה. אחר כך מוסיפים ילדים ובוחרים אילו שיחות הם רואים.</p>
    </header>
    <form className="auth__form family-form" aria-labelledby="family-form-title" aria-busy={busy} onSubmit={submit}>
      {fields}
      <Button type="submit" variant="primary" size="lg" block loading={busy} disabled={uncertain}>{create}</Button>
      {onClose && <Button variant="quiet" block disabled={busy} onClick={onClose}>מעבר לכניסה</Button>}
    </form>
  </AuthLayout>;
  return <Sheet open title={<span id="family-form-title">מוסיפים ילד או ילדה</span>} onClose={() => { if (!busy) onClose?.(); }}
    className="family-sheet"
    footer={<div className="family-sheet__actions">
      <Button type="submit" form="family-form" variant="primary" loading={busy} disabled={uncertain}>{create}</Button>
      {onClose && <Button disabled={busy} onClick={onClose}>אחר כך</Button>}
    </div>}>
    <form id="family-form" className="family-form" aria-labelledby="family-form-title" aria-busy={busy} onSubmit={submit}>
      <p className="family-form__lead">חשבון אישי, בלי גישה אוטומטית לשיחות. אחרי היצירה בוחרים יחד מה להציג.</p>
      {fields}
    </form>
  </Sheet>;
}
