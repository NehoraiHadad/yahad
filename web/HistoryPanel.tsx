import React, { useEffect, useRef, useState } from 'react';
import { History } from 'lucide-react';
import { api } from './api';
import type { HistoryTracker } from '../src/history';
import { Button } from './ui';
type Status=ReturnType<HistoryTracker['view']>;
const phases: Record<string,string>={partial:'ההיסטוריה המקומית חלקית',requesting:'שולחים בקשה',waiting:'הבקשה נשלחה; ממתינים לנתונים',receiving:'מעבדים הודעות',timeout:'לא אומתה תשובה בזמן',failed:'חלק מהעיבוד או הבקשה נכשלו',overloaded:'עומס קליטה: חלק מהנתונים לא נקלטו'};
/** History status of one chat. It loads once and again whenever `revision` changes: the
 * server sends `refresh` with reason `history` for every change, a timeout included, so
 * there is no polling (docs/handoff/server-core.md). */
export function HistoryPanel({groupId,localStore=false,revision=0}:{groupId:string;localStore?:boolean;revision?:number}) {
  const [status,setStatus]=useState<Status|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const generation=useRef(0),closed=useRef(false);
  useEffect(()=>{
    ++generation.current;closed.current=false;setStatus(null);setBusy(false);setError('');
    return()=>{closed.current=true;++generation.current;};
  },[groupId]);
  useEffect(()=>{
    const current=generation.current;
    api<Status>('/groups/'+encodeURIComponent(groupId)+'/history')
      .then(data=>{if(!closed.current&&current===generation.current){setStatus(data);setError('');}})
      .catch(()=>{if(!closed.current&&current===generation.current){setStatus(null);setError('לא ניתן לבדוק את מצב ההיסטוריה.');}});
  },[groupId,revision]);
  return <section className="history-status" aria-label="מצב קליטת היסטוריה">
    <p className="history-status__phase" role="status" aria-live="polite"><History size={16} aria-hidden="true"/>{status?phases[status.phase]:'בודקים מצב היסטוריה…'}</p>
    {status && <>
      <p>שמורות כאן {status.totalStored} הודעות. ייתכן שיש הודעות נוספות בטלפון.</p>
      <details><summary>פרטי הסנכרון</summary>
      <p>נשמרו מהיסטוריה במדידה הנוכחית: {status.stored}.</p>
      <p>נבדקו בעיבוד: {status.processed} מתוך {status.received} הודעות מורשות שנמסרו לקליטה. מספר זה אינו מספר ההודעות שנשמרו.</p>
      {status.correlated && <p>נתונים עם מזהה תשובה תואם: {status.requestStored} הודעות חדשות נשמרו. זו אינה הוכחה להיסטוריה מלאה.</p>}
      {localStore && <p>נטענו מהשרת בבקשה האחרונה {status.requestStored} הודעות חדשות.</p>}
      {!localStore && !status.correlated && status.stored>0 && <p>הגיעו נתוני היסטוריה, אך לא אומת שהם תשובה לבקשה הנוכחית.</p>}
      </details>
      {status.reason==='no_anchor' && <p>אין עדיין הודעה מקומית שממנה אפשר לבקש הודעות קודמות. השאירו את WhatsApp בטלפון מחובר לאינטרנט; הודעה חדשה בשיחה או סנכרון שיישלח מהטלפון עשויים לאפשר את הבקשה. הודעות שנמחקו בעבר אינן משוחזרות אוטומטית, ואין הבטחה שכל ההיסטוריה זמינה.</p>}
      {status.reason==='anchor_scan_limit' && <p>לא נמצאה נקודת התחלה בטווח הבדיקה המקומי. אין בקשת שחזור זמינה כרגע.</p>}
      {status.reason==='capacity' && <p>מעקב ההיסטוריה עמוס. הנתונים שכבר נשמרו נשארים זמינים; המתינו לפני בקשה נוספת.</p>}
      {status.reason==='offline' && <p>נדרש חיבור פעיל כדי לבקש הודעות ישנות.</p>}
      {status.reason==='unsupported' && <p>בקשת היסטוריה אינה זמינה במתאם הזה.</p>}
      {status.incomplete && <p role="alert">יש מידע חסר או עיבוד שלא הושלם. שומרים את מה שנקלט; אין סימון שהכול שוחזר.</p>}
      <Button variant="secondary" loading={busy} disabled={!status.requestable} onClick={async()=>{
        const current=generation.current;setBusy(true);setError('');try{const result=await api<Status>('/groups/'+encodeURIComponent(groupId)+'/history','POST',{});if(current===generation.current)setStatus(result);}
        catch{if(current===generation.current)setError('הבקשה לא הושלמה. המתינו מעט ובדקו את החיבור.');}finally{if(current===generation.current)setBusy(false);}
      }}>{busy?'שולחים…':localStore?'טעינת הודעות ישנות מהשרת':'בקשת הודעות ישנות מהטלפון'}</Button>
    </>}
    {error&&<p className="history-status__error" role="alert">{error}</p>}
  </section>;
}
