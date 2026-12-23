import { useEffect, useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { copyText } from '../ErrorReference';
import { Button, EmptyState, Sheet, useToast } from '../ui';
import { readReport } from './familyApi';

const ISSUES = 'https://github.com/NehoraiHadad/yahad/issues/new';
export const issueUrl = (text: string) => ISSUES + '?' + new URLSearchParams({ title: 'Message check report', body: '```\n' + text + '\n```' });

/** The parent sees the whole report before it goes anywhere, and sends it themselves: the
 * server has no key and no address to send it to. */
export function ReportSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [report, setReport] = useState<{ text: string; answers: number } | null>(null), [failed, setFailed] = useState(false);
  const toast = useToast();
  const load = () => { setFailed(false); readReport().then(setReport, () => setFailed(true)); };
  useEffect(() => { if (open) { setReport(null); load(); } }, [open]);
  return <Sheet open={open} onClose={onClose} title="עזרה בשיפור הבדיקה" className="alert-sheet"
    footer={report ? <div className="settings-actions">
      <a className="y-btn y-btn--primary" href={issueUrl(report.text)} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden/>פתיחה ב־GitHub</a>
      <Button onClick={() => copyText(report.text).then(() => toast.show({ message: 'הדוח הועתק.' }), () => toast.show({ message: 'ההעתקה לא הצליחה. אפשר לסמן את הטקסט ולהעתיק.' }))}>העתקה</Button>
    </div> : undefined}>
    <p className="t-small">זה כל מה שיישלח: כמה פעמים הבדיקה צדקה, טעתה או פספסה, ומאיזה סוג. אין כאן הודעות, שמות, קבוצות או תאריכים.</p>
    {failed ? <EmptyState tone="error" text="לא הצלחנו להכין את הדוח." action={<Button onClick={load}>ניסיון נוסף</Button>}/>
      : !report ? <p className="t-small t-muted" role="status">מכינים…</p>
      : <>
          {!report.answers && <p className="t-small">עוד לא סימנתם אף התראה. הדוח מועיל יותר אחרי כמה תשובות.</p>}
          <pre className="message-report" dir="ltr" tabIndex={0} aria-label="תוכן הדוח">{report.text}</pre>
        </>}
    <p className="t-small t-muted">שום דבר לא נשלח מעצמו. ב־GitHub צריך חשבון, והדוח יתפרסם שם לעיני כולם עם שם המשתמש שלכם. אפשר גם להעתיק ולשלוח בדרך אחרת.</p>
  </Sheet>;
}
