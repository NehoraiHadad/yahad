import React, { useEffect, useState } from 'react';
import { api } from './api';
import { Banner, Button, Dialog } from './ui';

type Step = 'idle' | 'pairing' | 'mismatch' | 'failed' | 'cancelling';
type Result = { ok?: boolean; cancelled?: boolean; mismatch?: boolean; qr?: string };

export function WahaUpgrade({ linked, disabled }: { linked: boolean; disabled: boolean }) {
  const [step, setStep] = useState<Step>('idle');
  const [qr, setQr] = useState<string>();
  const [confirming, setConfirming] = useState(false);
  useEffect(() => {
    if (step !== 'pairing' && step !== 'cancelling') return;
    let stopped = false;
    let timer: number;
    async function advance() {
      try {
        const result = await api<Result>('/parent/migrate-waha', 'POST',
          step === 'cancelling' ? { cancel: true } : { resetChildAccess: true });
        if (stopped) return;
        if (result.ok) return window.location.reload();
        setQr(result.qr);
        if (result.cancelled) return setStep('idle');
        if (result.mismatch) return setStep('mismatch');
        timer = window.setTimeout(advance, 2500);
      } catch {
        if (!stopped) {
          setQr(undefined);
          setStep('failed');
        }
      }
    }
    timer = window.setTimeout(advance, 0);
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [step]);

  return <section className="parent-card waha-upgrade" aria-labelledby="waha-upgrade-title">
    <h2 id="waha-upgrade-title" className="t-title">מעבר ל־WAHA</h2>
    <p className="t-small">WAHA שומר עותק מקומי נוסף של השיחות ונתוני הקישור. אחרי המעבר צריך לאשר מחדש את השיחות לילדים.</p>
    {linked && <p className="t-small">סורקים עם אותו טלפון. החיבור הקיים נשאר פעיל עד שהחשבון מאומת. רק אחרי שהמעבר הצליח, מסירים בטלפון את המכשיר הישן.</p>}
    {step === 'pairing' && (qr ? <div className="qr"><img src={qr} alt="קוד QR למעבר ל־WAHA. להורה בלבד" /></div>
      : <p role="status" className="t-small">בודקים את החיבור ל־WAHA…</p>)}
    {step === 'mismatch' && <Banner tone="error" live="assertive" title="קושר חשבון אחר">מבטלים את הקישור החדש ובודקים בטלפון את המכשירים המקושרים.</Banner>}
    {step === 'failed' && <Banner tone="error" live="assertive" title="לא ניתן לאמת את המעבר">מרעננים את הדף ובודקים ש־Docker ו־WAHA פועלים. ב־Windows מפעילים את Docker Desktop במצב Linux ומריצים שוב את המתקין.</Banner>}
    <div className="settings-actions">
      {(step === 'idle' || step === 'failed') && <Button variant="danger" disabled={disabled} onClick={() => setConfirming(true)}>מעבר ל־WAHA ואיפוס הרשאות הילדים</Button>}
      {linked && step !== 'idle' && <Button disabled={disabled || step === 'cancelling'}
        onClick={() => { setQr(undefined); setStep('cancelling'); }}>ביטול הקישור החדש</Button>}
    </div>
    <Dialog open={confirming} destructive onClose={() => setConfirming(false)} title="לעבור ל־WAHA?"
      actions={<><Button onClick={() => setConfirming(false)}>ביטול</Button>
        <Button variant="danger-solid" onClick={() => { setConfirming(false); setStep('pairing'); }}>מעבר ואיפוס ההרשאות</Button></>}>
      <ul><li>הילדים ינותקו מכל המכשירים.</li><li>כל הרשאות השיחות של הילדים יאופסו, וצריך לבחור אותן מחדש.</li>
        <li>WAHA שומר עותק מקומי נוסף של השיחות.</li></ul>
    </Dialog>
  </section>;
}
