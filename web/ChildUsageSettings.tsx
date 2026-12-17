import React, { useEffect, useRef, useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { api, ApiError, shownError, type ShownError } from './api';
import { InlineError } from './ErrorReference';
import { newClientId } from './clientId';
import type { UsageStatus } from '../src/usage';
import { usageMinutes } from './UsageBudget';
import { Banner, Button, IconButton, Meter, SegmentedControl } from './ui';

const timezoneChoices = [
  ['Asia/Jerusalem', 'ישראל — שעון ירושלים (כולל שעון קיץ)'],
  ['Europe/London', 'בריטניה — לונדון'], ['Europe/Paris', 'צרפת — פריז'],
  ['America/New_York', 'ארצות הברית — ניו יורק'], ['America/Los_Angeles', 'ארצות הברית — לוס אנג׳לס'],
  ['Australia/Sydney', 'אוסטרליה — סידני'], ['UTC', 'UTC — זמן עולמי'],
];
const timezoneName = (zone: string) => timezoneChoices.find(([id]) => id === zone)?.[1] || zone;
/** The stepper moves in quarter hours; any whole number can still be typed. */
export const LIMIT_STEP = 15;
/** "עוד זמן להיום" adds this much, once, for today only. The server has no undo for it. */
export const BONUS_MINUTES = 15;
export const stepLimit = (minutes: number, direction: 1 | -1) => direction > 0
  ? Math.min(1000000, Math.floor(minutes / LIMIT_STEP) * LIMIT_STEP + LIMIT_STEP)
  : Math.max(0, Math.ceil(minutes / LIMIT_STEP) * LIMIT_STEP - LIMIT_STEP);
const minutesText = (ms: number) => `${Math.round(usageMinutes(ms))} דק׳`;
type Notice = { where: 'limit' | 'bonus' | 'timezone'; text: string };

/** The parent's Time tab for one child (docs/DESIGN.md §4 Child detail, Time). There is no
 * seven-day chart and no active-days choice: the server keeps neither. */
export function ChildUsageSettings({ childId, name, disabled }: { childId: string; name: string; disabled: boolean }) {
  const [status, setStatus] = useState<UsageStatus | null>(null), [minutes, setMinutes] = useState(''), [unlimited, setUnlimited] = useState(true);
  const [zone, setZone] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState<ShownError | null>(null), [notice, setNotice] = useState<Notice | null>(null);
  const mounted = useRef(true), generation = useRef(0), edited = useRef(false), working = useRef(false);
  const pendingBonus = useRef<{ requestId: string; day: string; dayKey: string; minutes: number } | null>(null);
  const path = '/parent/usage/' + encodeURIComponent(childId);
  const accept = (value: UsageStatus) => {
    setStatus(value);
    if (!edited.current) { setUnlimited(value.minutes === null); setMinutes(String(value.minutes ?? '')); setZone(value.timezoneConfirmed ? value.pendingTimezone || value.timezone : ''); }
  };
  useEffect(() => {
    mounted.current = true;
    const load = async () => {
      if (working.current) return;
      const request = ++generation.current;
      try {
        const value = await api<UsageStatus>(path);
        if (mounted.current && request === generation.current) { accept(value); setError(null); }
      } catch (e) { if (mounted.current && request === generation.current) { setStatus(null); setError(shownError(e)); } }
    };
    void load(); const timer = setInterval(() => void load(), 10000);
    return () => { mounted.current = false; generation.current++; clearInterval(timer); };
  }, [childId]);
  const act = async (where: Notice['where'], operation: () => Promise<UsageStatus | void>, message: string | ((value: UsageStatus) => string)) => {
    if (!mounted.current || disabled || working.current || !status) return;
    working.current = true; generation.current++; setBusy(true); setError(null); setNotice(null);
    try {
      const result = await operation();
      const value = result || await api<UsageStatus>(path);
      if (!mounted.current) return;
      edited.current = false;
      accept(value); setNotice({ where, text: typeof message === 'function' ? message(value) : message });
    } catch (e) { if (mounted.current) setError(shownError(e)); }
    finally { working.current = false; if (mounted.current) setBusy(false); }
  };
  const number = Number(minutes);
  const valid = minutes !== '' && Number.isSafeInteger(number) && number >= 0 && number <= 1000000;
  const locked = disabled || busy || !status;
  const confirmed = !!status?.timezoneConfirmed;
  const edit = (next: string) => { edited.current = true; setNotice(null); setMinutes(next); };
  const allowance = status && status.minutes !== null ? status.minutes * 60000 + status.bonusMs : null;
  const done = (where: Notice['where']) => notice?.where === where
    ? <p className="usage-settings__done" role="status">{notice.text}</p> : null;

  const timezone = <section className="usage-settings__section" aria-labelledby="usage-zone-title">
    <h3 id="usage-zone-title">אזור זמן</h3>
    <form data-usage-action="timezone" aria-label="אזור הזמן המשפחתי" onSubmit={e => {
      e.preventDefault(); if (!zone) return;
      void act('timezone', async () => { await api('/parent/usage-timezone', 'PUT', { timezone: zone }); return api<UsageStatus>(path); },
        value => value.pendingTimezone ? 'השינוי נקבע לאיפוס עתידי. המכסה והתוספת הנוכחיות נשמרות עד המעבר.' : 'אזור הזמן המשפחתי נשמר. אפשר להגדיר מגבלה.');
    }}>
      <fieldset disabled={locked}>
        <label className="usage-settings__label" htmlFor={`usage-zone-${childId}`}>איפה המשפחה נמצאת?</label>
        <select id={`usage-zone-${childId}`} className="usage-select" value={zone} onChange={e => { edited.current = true; setNotice(null); setZone(e.target.value); }}>
          <option value="">בחירת אזור זמן</option>
          {timezoneChoices.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          {zone && !timezoneChoices.some(([id]) => id === zone) && <option value={zone}>{zone}</option>}
        </select>
        <div className="usage-settings__row">
          <Button type="submit" disabled={!zone}>{confirmed ? 'שמירת אזור הזמן' : 'אישור אזור הזמן והתחלת המדידה'}</Button>
          {done('timezone')}
        </div>
      </fieldset>
      {confirmed && status && <p className="usage-settings__lead">היום מתחיל בחצות לפי {timezoneName(status.timezone)}. אזור הזמן משותף לכל המשפחה.</p>}
      {status?.pendingTimezone && status.timezoneChangesAt && <p className="usage-settings__lead" role="status">מעבר ל־{timezoneName(status.pendingTimezone)} ב־<bdi>{new Intl.DateTimeFormat('he-IL', { dateStyle: 'medium', timeStyle: 'short', timeZone: status.pendingTimezone }).format(status.timezoneChangesAt)}</bdi> לפי השעון החדש. עד אז המכסה והתוספת של המחזור הנוכחי נשמרות, ולא יהיה איפוס נוסף בדרך.</p>}
    </form>
  </section>;

  return <div className="usage-settings" aria-label={`זמן שימוש של ${name}`} aria-busy={busy}>
    {status && !confirmed && <Banner tone="warning" title="קודם בוחרים אזור זמן">עד שבוחרים אזור זמן למשפחה אין ספירה, והמגבלה לא פועלת.</Banner>}
    {status && !confirmed && timezone}

    <section className="usage-settings__section" aria-labelledby="usage-today-title">
      <h3 id="usage-today-title">היום</h3>
      {status ? <div className="usage-today">
        <div className="usage-today__numbers">
          <span><span className="usage-today__big"><bdi>{minutesText(status.usedMs)}</bdi></span> <span className="usage-today__meta">בשימוש</span></span>
          <span className="usage-today__meta">{status.remainingMs === null ? 'ללא הגבלה' : <>נשארו <bdi>{minutesText(status.remainingMs)}</bdi></>}</span>
        </div>
        {allowance !== null && <Meter value={status.usedMs} max={Math.max(allowance, 1)} label={`זמן השימוש של ${name} היום`}
          valueText={`${minutesText(status.usedMs)} מתוך ${minutesText(allowance)}`} />}
        {status.bonusMs > 0 && <p className="usage-today__meta">כולל תוספת של <bdi>{minutesText(status.bonusMs)}</bdi> להיום.</p>}
      </div> : <p className="usage-settings__lead">טוענים את נתוני היום…</p>}
      <form data-usage-action="bonus" onSubmit={e => {
        e.preventDefault(); if (!mounted.current || !status?.timezoneConfirmed || disabled || working.current) return;
        if (!pendingBonus.current) pendingBonus.current = { requestId: newClientId(), day: status.day, dayKey: status.dayKey, minutes: BONUS_MINUTES };
        const request = pendingBonus.current;
        void act('bonus', async () => {
          try {
            const value = await api<UsageStatus>(path + '/bonus', 'POST', request);
            pendingBonus.current = null; return value;
          } catch (error) {
            if (error instanceof ApiError && ['BONUS_DAY_CHANGED', 'BONUS_CONFLICT', 'INVALID_INPUT'].includes(error.code)) pendingBonus.current = null;
            throw error;
          }
        }, value => value.dayKey === request.dayKey ? `נוספו ${request.minutes} דק׳ להיום.` : 'התוספת שויכה למחזור הקודם. לא נוסף זמן להיום.');
      }}>
        <fieldset disabled={locked || !confirmed}>
          <div className="usage-settings__row">
            <Button type="submit" icon={<Plus aria-hidden />}>{pendingBonus.current ? 'בדיקה חוזרת של התוספת' : `עוד ${BONUS_MINUTES} דק׳ להיום`}</Button>
            {done('bonus')}
          </div>
          <p className="usage-settings__lead">חד־פעמי, להיום בלבד. המגבלה הקבועה לא משתנה.</p>
        </fieldset>
      </form>
    </section>

    <section className="usage-settings__section" aria-labelledby="usage-limit-title">
      <h3 id="usage-limit-title">מגבלה יומית</h3>
      <form data-usage-action="limit" onSubmit={e => { e.preventDefault(); if (status?.timezoneConfirmed && (unlimited || valid)) void act('limit', () => api<UsageStatus>(path, 'PUT', { minutes: unlimited ? null : number }), 'נשמר.'); }}>
        <fieldset disabled={locked || !confirmed}>
          <SegmentedControl label="מגבלה יומית" value={unlimited ? 'unlimited' : 'limited'}
            options={[{ id: 'unlimited', label: 'ללא הגבלה' }, { id: 'limited', label: 'עם מגבלה' }]}
            onChange={id => {
              if (locked || !confirmed) return;
              edited.current = true; setNotice(null); setUnlimited(id === 'unlimited');
              if (id === 'limited' && minutes === '') setMinutes('60');
            }} />
          {!unlimited && <div className="usage-stepper">
            <IconButton label={`${LIMIT_STEP} דקות פחות`} disabled={!valid || number <= 0} onClick={() => edit(String(stepLimit(valid ? number : 0, -1)))}><Minus aria-hidden /></IconButton>
            <span className="usage-stepper__value">
              <input type="number" inputMode="numeric" min="0" max="1000000" step="1" aria-label="דקות ביום" aria-describedby="usage-limit-hint"
                value={minutes} onChange={e => edit(e.target.value)} />
              <span className="usage-stepper__unit">דק׳ ביום</span>
            </span>
            <IconButton label={`${LIMIT_STEP} דקות יותר`} disabled={valid && number >= 1000000} onClick={() => edit(String(stepLimit(valid ? number : 0, 1)))}><Plus aria-hidden /></IconButton>
          </div>}
          <p className="usage-settings__lead" id="usage-limit-hint">{unlimited ? 'הזמן נמדד ומוצג כאן, אבל לא נעצר.' : 'אפס דקות עוצר את השימוש. תוספת להיום עדיין אפשרית.'}</p>
          <div className="usage-settings__row">
            <Button type="submit" variant="primary" disabled={!unlimited && (!valid || !confirmed)}>שמירת המגבלה</Button>
            {done('limit')}
          </div>
        </fieldset>
      </form>
    </section>

    {status && confirmed && timezone}
    <p className="usage-settings__how">הספירה פועלת רק כשהחלון גלוי ובמיקוד. אחרי חמש דקות בלי פעולה מופיעה בקשת המשך, גם בזמן קריאה. סגירה או ניתוק פתאומי עשויים להוסיף עד 15 שניות.</p>
    <InlineError error={error} />
  </div>;
}
