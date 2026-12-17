import { useState, useEffect, useRef } from 'react';
import { shownError, type ShownError } from '../api';
import { InlineError } from '../ErrorReference';
import { Button, Field } from '../ui';

export function IdentitySettings({
  childId,
  value,
  onSave,
  disabled,
}: {
  childId: string;
  disabled: boolean;
  value: string;
  onSave: (label: string) => Promise<void>;
}) {
  const [label, setLabel] = useState(value),
    [saved, setSaved] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<ShownError | null>(null);
  const submitting = useRef(false);
  useEffect(() => { setLabel(value); setSaved(false); }, [value]);
  return (
    <form
      className="identity-settings"
      onSubmit={async (e) => {
        e.preventDefault();
        if (submitting.current || disabled || !childId) return;
        submitting.current = true; setBusy(true); setError(null);
        try {
          await onSave(label.trim());
          setSaved(true);
        } catch (e) {
          setError(shownError(e));
        } finally {
          submitting.current = false; setBusy(false);
        }
      }}
    >
      <p className="t-small">השולח ב־WhatsApp נשאר ההורה. חתימה עוזרת למשתתפים לדעת מי כתב או כתבה.</p>
      <Field
        label="חתימה אוטומטית"
        maxLength={40}
        disabled={disabled || busy}
        value={label}
        placeholder="בלי חתימה"
        onChange={(e) => {
          setLabel(e.target.value);
          setSaved(false);
          setError(null);
        }}
      />
      <div className="signature-preview" dir="auto">
        {label.trim() ? `${label.trim()}: היי, מתי נפגשים?` : 'בלי חתימה. ההודעות נשלחות מהמספר של ההורה.'}
      </div>
      <p className="t-small t-muted">
        בטקסט ובכיתובי תמונות, סרטונים ומסמכים החתימה מצורפת ישירות. לפני הודעה קולית או מדבקה נשלחת
        הודעת זיהוי נפרדת. אם היא נשלחה והמדיה נכשלה, היא עשויה להישאר לבדה. תגובות אימוג׳י תמיד
        מופיעות בשם ההורה. החתימה אינה הוכחת זהות.
      </p>
      <InlineError error={error} />
      <div className="form-actions">
        <Button type="submit" variant="primary" loading={busy} disabled={!childId || disabled || label.trim() === value}>שמירת החתימה</Button>
        {saved && !disabled && <span className="t-small form-saved" role="status">נשמר.</span>}
      </div>
    </form>
  );
}
