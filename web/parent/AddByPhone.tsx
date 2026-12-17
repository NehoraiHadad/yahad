import { useEffect, useRef, useState } from 'react';
import { Search, ShieldCheck } from 'lucide-react';
import { shownError, type ShownError } from '../api';
import { InlineError } from '../ErrorReference';
import { Avatar, Banner, Button, Dialog, Field, Sheet, useToast } from '../ui';
import { grantDirect, lookupDirect, missingRoute, normalizePhone, type DirectLookup } from './familyApi';

/** Add a private chat by phone number: look it up, show who it is, and grant only after an
 * explicit confirmation. Nothing is sent to that person. */
export function AddByPhone({ open, onClose, child, disabled, onGranted }: {
  open: boolean; onClose: () => void; child: { id: string; name: string }; disabled: boolean; onGranted: () => void;
}) {
  const [input, setInput] = useState(''), [touched, setTouched] = useState(false);
  const [result, setResult] = useState<{ phone: string; lookup: DirectLookup } | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState<ShownError | null>(null), [missing, setMissing] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const toast = useToast();
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) { setInput(''); setTouched(false); setResult(null); setError(null); setConfirming(false); } }, [open, child.id]);
  const phone = normalizePhone(input);
  const invalid = touched && !phone ? 'כתבו מספר טלפון עם 6 עד 15 ספרות. אפשר להתחיל ב־0 או ב־+.' : undefined;
  const lookup = async () => {
    setTouched(true);
    if (!phone || busy) return;
    setBusy(true); setError(null); setResult(null);
    try { setResult({ phone, lookup: await lookupDirect(phone) }); }
    catch (e) { if (missingRoute(e)) setMissing(true); else setError(shownError(e)); }
    finally { setBusy(false); }
  };
  const grant = async () => {
    if (!result?.lookup.exists || busy) return;
    setBusy(true); setError(null);
    try {
      // The server repeats the lookup; it never takes a chat id from here.
      const chat = await grantDirect(child.id, result.phone);
      setConfirming(false);
      toast.show({ message: `השיחה עם ${chat.title} נוספה ל־${child.name}.` });
      onGranted();
    } catch (e) { setConfirming(false); setError(missingRoute(e) ? { text: 'ההוספה לפי מספר עוד לא זמינה בגרסה הזו של השרת.' } : shownError(e)); }
    finally { setBusy(false); }
  };
  const found = result?.lookup.exists ? result.lookup : null;
  return <Sheet open={open} onClose={() => { if (!busy) onClose(); }} title="הוספה לפי מספר טלפון" initialFocus={field}
    footer={found ? <Button variant="primary" size="lg" block disabled={disabled} onClick={() => setConfirming(true)}>הוספת השיחה עם <bdi>{found.title}</bdi></Button> : undefined}>
    {missing ? <Banner tone="info" title="עוד לא זמין">ההוספה לפי מספר תעבוד אחרי עדכון השרת.</Banner> : <>
      <Banner tone="info" icon={<ShieldCheck aria-hidden/>} title="יחד לא שולח כלום לאדם הזה">
        בודקים רק אם למספר יש WhatsApp. הוא לא יקבל הודעה ולא יידע שבדקתם.</Banner>
      <form className="by-phone" onSubmit={event => { event.preventDefault(); void lookup(); }}>
        <Field ref={field} label="מספר טלפון" type="tel" autoComplete="tel" value={input} error={invalid}
          hint={phone ? <>נחפש את <bdi dir="ltr">{phone}</bdi></> : 'מספר ישראלי אפשר לכתוב עם 0 בהתחלה.'}
          onChange={event => { setInput(event.target.value); setResult(null); setError(null); }} onBlur={() => input && setTouched(true)}/>
        <Button type="submit" icon={<Search aria-hidden/>} loading={busy && !confirming}>בדיקת המספר</Button>
      </form>
      <InlineError error={error}/>
      {result && !result.lookup.exists && <p className="t-small" role="status">למספר <bdi dir="ltr">{result.phone}</bdi> אין WhatsApp. אפשר לבדוק את המספר ולנסות שוב.</p>}
      {found && <div className="by-phone__result" role="status">
        <Avatar name={found.title} kind="person" id={found.id}/>
        <span><strong dir="auto">{found.title}</strong><small><bdi dir="ltr">{result!.phone}</bdi>{found.known ? ', כבר מוכר במשפחה' : ''}</small></span>
      </div>}
    </>}
    <Dialog open={confirming && !!found} onClose={() => { if (!busy) setConfirming(false); }}
      title={<>להוסיף את <bdi>{found?.title}</bdi> לשיחות של <bdi>{child.name}</bdi>?</>}
      actions={<>
        <Button disabled={busy} onClick={() => setConfirming(false)}>ביטול</Button>
        <Button variant="primary" loading={busy} onClick={() => void grant()}>הוספת השיחה</Button>
      </>}>
      <ul>
        <li><bdi>{child.name}</bdi> יוכלו לקרוא ולכתוב בשיחה הזו, מהמספר שלך.</li>
        <li>יחד לא שולח שום הודעה ל־<bdi>{found?.title}</bdi>.</li>
        <li>אפשר לכבות את השיחה בכל רגע ברשימת השיחות.</li>
      </ul>
    </Dialog>
  </Sheet>;
}
