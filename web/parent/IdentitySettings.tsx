import { useState, useEffect, useRef } from 'react';
import { Check } from 'lucide-react';
import { shownError, type ShownError } from '../api';
import { InlineError } from '../ErrorReference';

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
      className="parent-card identity-settings"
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
      <div>
        <span className="eyebrow">מי כותב או כותבת?</span>
        <h2>חתימה אוטומטית להודעות</h2>
        <p>השולח ב־WhatsApp נשאר ההורה. חתימה עוזרת למשתתפים לדעת מי כתב או כתבה.</p>
      </div>
      <label>
        כיתוב שההורה בוחר
        <input
          aria-label="חתימה אוטומטית"
          maxLength={40}
          disabled={disabled || busy}
          value={label}
          placeholder="ללא חתימה"
          onChange={(e) => {
            setLabel(e.target.value);
            setSaved(false);
            setError(null);
          }}
        />
      </label>
      <div className="signature-preview">
        {label.trim()
          ? `${label.trim()}: היי, מתי נפגשים?`
          : 'ללא חתימה · ההודעות נשלחות מהמספר של ההורה'}
      </div>
      <p>
        בטקסט ובכיתובי תמונות, סרטונים ומסמכים החתימה מצורפת ישירות. לפני הודעה קולית או מדבקה נשלחת
        הודעת זיהוי נפרדת. אם היא נשלחה והמדיה נכשלה, היא עשויה להישאר לבדה. תגובות אימוג׳י תמיד
        מופיעות בשם ההורה. החתימה אינה הוכחת זהות.
      </p>
      <InlineError error={error} />
      <button className="outline-button" disabled={!childId || busy || disabled || label.trim() === value}>
        {busy ? 'שומרים…' : saved && !disabled ? 'החתימה נשמרה' : 'שמירת החתימה'}
        <Check size={17} />
      </button>
    </form>
  );
}
