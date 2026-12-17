import { useState } from 'react';
import { api, shownError, type ShownError } from '../api';
import { InlineError } from '../ErrorReference';

export function DangerZone({
  busy,
  onErase,
  onDeleteFamily,
}: {
  busy: boolean;
  onErase: () => void;
  onDeleteFamily: () => void;
}) {
  return (
    <div className="danger-zone">
      <button
        disabled={busy}
        onClick={() => {
          if (
            confirm(
              'לנתק ולמחוק את כל השיחות, המדיה והקישור בשרת עבור המשפחה? גיבויים יפוגו לפי מדיניות השמירה.',
            )
          )
            onErase();
        }}
      >
        ניתוק ומחיקת נתוני השיחות
      </button>
      <button onClick={onDeleteFamily}>מחיקת המשפחה והחשבונות</button>
    </div>
  );
}
/** Stays mounted while closed, so the typed password and last error survive reopening. */
export function DeleteFamilyDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [password, setPassword] = useState(''),
    [confirmError, setConfirmError] = useState<ShownError | null>(null);
  if (!open) return null;
  return (
    <div className="modal-backdrop">
      <form
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label="מחיקת משפחה"
        onSubmit={async (e) => {
          e.preventDefault();
          setConfirmError(null);
          try {
            await api('/parent/family', 'DELETE', { password });
            window.dispatchEvent(new Event('session-expired'));
          } catch (e) {
            setConfirmError(shownError(e));
          }
        }}
      >
        <h2>מחיקת המשפחה</h2>
        <p>
          החשבונות, ההרשאות, השיחות והמדיה הפעילים יימחקו. אין דרך לבטל. גיבויים קיימים פגים לפי
          מדיניות השמירה; עותקים שהורדו למכשירים נשארים שם.
        </p>
        <label>
          סיסמת ההורה
          <input
            type="password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
          />
        </label>
        <InlineError error={confirmError} />
        <button className="danger-button">מחיקה סופית</button>
        <button type="button" className="text-button" onClick={onClose}>
          ביטול
        </button>
      </form>
    </div>
  );
}
