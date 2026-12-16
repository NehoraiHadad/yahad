import React, { useEffect, useState } from 'react';
import { api } from './api';

type Step = 'idle' | 'pairing' | 'mismatch' | 'failed' | 'cancelling';
type Result = { ok?: boolean; cancelled?: boolean; mismatch?: boolean; qr?: string };

export function WahaUpgrade({ linked, disabled }: { linked: boolean; disabled: boolean }) {
  const [step, setStep] = useState<Step>('idle');
  const [qr, setQr] = useState<string>();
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

  return <section className="parent-connection-details">
    <h3>מעבר ל־WAHA</h3>
    <p>WAHA שומר עותק מקומי נוסף של השיחות ונתוני הקישור. לאחר המעבר יש לאשר מחדש את השיחות לילדים.</p>
    {linked && <p>סרקו עם אותו טלפון. החיבור הקיים יישאר פעיל עד לאימות החשבון. רק אחרי שהמעבר הצליח, הסירו בטלפון את המכשיר הישן.</p>}
    {step === 'pairing' && (qr ? <div className="qr"><img src={qr} alt="קוד QR למעבר ל־WAHA — להורה בלבד" /></div>
      : <p role="status">בודקים את החיבור ל־WAHA…</p>)}
    {step === 'mismatch' && <p role="alert">קושר חשבון אחר. בטלו את הקישור החדש ובדקו בטלפון את המכשירים המקושרים.</p>}
    {step === 'failed' && <p role="alert">לא ניתן לאמת את המעבר. רעננו את הדף ובדקו ש־Docker ו־WAHA פועלים. ב־Windows יש להפעיל את Docker Desktop במצב Linux ולהריץ שוב את המתקין.</p>}
    {(step === 'idle' || step === 'failed') && <button className="outline-button" disabled={disabled}
      onClick={() => {
        if (window.confirm('לעבור ל־WAHA? במעבר הילדים ינותקו וכל הרשאות השיחות שלהם יאופסו.')) setStep('pairing');
      }}>מעבר ל־WAHA ואיפוס הרשאות הילדים</button>}
    {linked && step !== 'idle' && <button disabled={disabled || step === 'cancelling'}
      onClick={() => { setQr(undefined); setStep('cancelling'); }}>ביטול הקישור החדש</button>}
  </section>;
}
