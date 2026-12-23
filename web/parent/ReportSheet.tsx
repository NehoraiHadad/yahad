import { useEffect, useState } from 'react';
import { shownError, type ShownError } from '../api';
import { InlineError } from '../ErrorReference';
import { Button, EmptyState, Sheet, useToast } from '../ui';
import { readReport, sendReport } from './familyApi';

/** The parent sees the whole report before it goes anywhere, and only their press sends it. */
export function ReportSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [report, setReport] = useState<{ text: string; answers: number } | null>(null), [failed, setFailed] = useState(false);
  const [sending, setSending] = useState(false), [error, setError] = useState<ShownError | null>(null);
  const toast = useToast();
  const load = () => { setFailed(false); return readReport().then(setReport, () => setFailed(true)); };
  useEffect(() => { if (open) { setReport(null); setError(null); void load(); } }, [open]);
  const send = async () => {
    if (!report) return;
    setSending(true); setError(null);
    try { await sendReport(report.text); toast.show({ message: 'הדוח נשלח. תודה!' }); onClose(); }
    catch (e) { setError(shownError(e)); await load(); } finally { setSending(false); }
  };
  return <Sheet open={open} onClose={onClose} title="עזרה בשיפור הבדיקה" className="alert-sheet"
    footer={report ? <Button block variant="primary" loading={sending} disabled={!report.answers} onClick={() => void send()}>שליחה</Button> : undefined}>
    <p className="t-small">זה כל מה שיישלח למפתח של יחד: כמה פעמים הבדיקה צדקה, טעתה או פספסה, ומאיזה סוג. אין כאן הודעות, שמות, קבוצות או תאריכים.</p>
    {failed ? <EmptyState tone="error" text="לא הצלחנו להכין את הדוח." action={<Button onClick={() => void load()}>ניסיון נוסף</Button>}/>
      : !report ? <p className="t-small t-muted" role="status">מכינים…</p>
      : <>
          {!report.answers && <p className="t-small">אין עדיין מה לשלוח. סמנו התראות כ"נכונה" או "טעות", או הודעות שהבדיקה פספסה, וחזרו לכאן.</p>}
          <pre className="message-report" dir="ltr" tabIndex={0} aria-label="תוכן הדוח">{report.text}</pre>
        </>}
    <InlineError error={error}/>
    <p className="t-small t-muted">שום דבר לא נשלח בלי הלחיצה שלכם, ולא צריך חשבון. הדוח עובר דרך Cloudflare, שרואה את כתובת האינטרנט שלכם כמו כל אתר. אנחנו לא שומרים אותה.</p>
  </Sheet>;
}
