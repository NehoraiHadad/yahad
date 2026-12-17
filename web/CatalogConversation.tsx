import React from 'react';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import { Button, IconButton } from './ui';

function Bar({ title, status, onBack }: { title: string; status: string; onBack: () => void }) {
  return (
    <header className="cv-bar">
      <IconButton className="cv-bar__back" label="חזרה לשיחות" onClick={onBack}><ArrowLeft className="flip" aria-hidden /></IconButton>
      <div className="cv-bar__title"><h2 dir="auto">{title}</h2><span>{status}</span></div>
    </header>
  );
}

/** Fail-closed fallback for older or inconsistent server snapshots. */
export function CatalogConversation({ title, onBack, onRetry }: {
  title: string; onBack: () => void; onRetry: () => void;
}) {
  return <div className="catalog-conversation">
    <Bar title={title} status="הגישה לשיחה אינה זמינה" onBack={onBack} />
    <div className="catalog-explanation" role="status">
      <ShieldCheck size={36} aria-hidden="true" />
      <h2>לא ניתן לפתוח את השיחה כרגע</h2>
      <p>השרת לא אישר גישה לתוכן השיחה. ההודעות והשליחה מושהות עד לאימות הגישה.</p>
      <p>חשבון ההורה אינו תלוי באישור קבוצה לילדים. אין צורך לשנות הרשאות של ילד כדי לפתוח שיחה בחשבון ההורה.</p>
      <Button variant="secondary" onClick={onRetry}>לנסות שוב</Button>
    </div>
  </div>;
}

export function ConversationVerification({ title, checking, onBack, onRetry }: {
  title: string; checking: boolean; onBack: () => void; onRetry: () => void;
}) {
  return <div className="catalog-conversation">
    <Bar title={title} status="בודקים את הגישה לשיחה" onBack={onBack} />
    <div className="catalog-explanation" role="status">
      <ShieldCheck size={36} aria-hidden="true" />
      <h2>{checking ? 'מאמתים את הגישה לשיחה' : 'לא הצלחנו לאמת את הגישה לשיחה'}</h2>
      <p>ההודעות והשליחה מושהות עד לקבלת הרשאות עדכניות מהשרת. שם הקבוצה נשאר ברשימה.</p>
      <p>טיוטת הודעה חדשה נשמרת זמנית במסך הזה ותופיע שוב אחרי אימות הגישה. יציאה מהשיחה או ביטול הגישה מוחקים אותה.</p>
      <Button variant="secondary" disabled={checking} onClick={onRetry}>{checking ? 'מאמתים…' : 'לנסות שוב'}</Button>
    </div>
  </div>;
}
