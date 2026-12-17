import React, { useState } from 'react';
import { shownError, type ShownError } from './api';
import { InlineError } from './ErrorReference';
import { Banner, Button, Dialog } from './ui';

export function DisconnectPanel({ active, busy, mock, result, history, onDisconnect }: {
  active: boolean; busy: boolean; mock: boolean; result?: string | null; history?: string | null;
  onDisconnect: () => Promise<unknown>;
}) {
  const [confirming, setConfirming] = useState(false), [error, setError] = useState<ShownError | null>(null);
  return <div className="disconnect-panel" id="whatsapp-disconnect">
    {!active && <p role="status" className="t-small">WhatsApp מנותק. חיבור מחדש קורה רק בלחיצה על כפתור החיבור.</p>}
    {result && <p role="status" className="t-small">הקישור המקומי נותק, ולא יתחבר שוב לבד גם אחרי הפעלה מחדש. ניתוק רגיל שומר שיחות והרשאות; מחיקה היא פעולה נפרדת.</p>}
    {history === 'retained' && <p className="t-small">השיחות, המדיה וההרשאות נשמרו.</p>}
    {history === 'deleted' && <p className="t-small">נתוני השיחות המקומיים נמחקו בפעולת המחיקה הנפרדת שאישרתם.</p>}
    {history === 'deleting' && <Banner tone="warning" live="assertive" title="המחיקה לא הושלמה">היא נקטעה באמצע. בדקו את המצב לפני שמאשרים מחיקה שוב.</Banner>}
    {result === 'unconfirmed' && !mock && <Banner tone="warning" live="assertive" title="אין אישור מ־WhatsApp">
      בטלפון של ההורה פותחים WhatsApp, מכשירים מקושרים, ומנתקים את המכשיר הזה אם הוא עדיין מופיע. החיבור המקומי נשאר מנותק.</Banner>}
    {result === 'confirmed' && <p className="t-small">המתאם אישר את ניתוק המכשיר המקושר. אפשר לבדוק גם ברשימת המכשירים בטלפון.</p>}
    {active && <Button variant="danger" disabled={busy} onClick={() => { setError(null); setConfirming(true); }}>{mock ? 'ניתוק המתאם המדומה' : 'ניתוק מ־WhatsApp'}</Button>}
    <Dialog open={confirming} onClose={() => { if (!busy) setConfirming(false); }} destructive title="לנתק את WhatsApp?"
      actions={<>
        <Button disabled={busy} onClick={() => setConfirming(false)}>ביטול</Button>
        <Button variant="danger-solid" loading={busy} onClick={async () => {
          try { await onDisconnect(); setConfirming(false); } catch (e) { setError(shownError(e)); }
        }}>ניתוק ושמירת השיחות</Button>
      </>}>
      <ul>
        <li>השליחה והקבלה ייפסקו מיד, גם אצל הילדים.</li>
        <li>נתוני הקישור בשרת יימחקו, ונבקש מ־WhatsApp לבטל את המכשיר המקושר. אם לא יגיע אישור, תופיע הנחיה לניתוק מהטלפון.</li>
        <li><strong>השיחות, המדיה, חשבונות הילדים וההרשאות נשמרים.</strong></li>
        <li>חיבור מחדש ידרוש קישור חדש עם קוד QR.</li>
        {mock && <li>זו סביבת דוגמה; לא נוגעים בחשבון WhatsApp אמיתי.</li>}
      </ul>
      <InlineError error={error} />
    </Dialog>
  </div>;
}
