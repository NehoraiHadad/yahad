import React, { useEffect, useRef, useState } from 'react';
import { Clock3, CloudOff, Hourglass, MapPin, Pause, PauseCircle, ShieldAlert, AppWindow } from 'lucide-react';
import type { UsageStatus } from '../src/usage';
import type { UsageReason } from './useUsageBudget';
import { useDialogFocus } from './useDialogFocus';
import { createUsageBadgeClock, formatUsagePill, useUsageSignals } from './usageBadgeClock';
import { Banner, Button, Spinner } from './ui';

export const usageMinutes = (ms: number) => Math.round(ms / 6000) / 10;

/** The time pill (docs/DESIGN.md §4, §5.4). `paused` comes from the caller (content is being
 * checked) or from useUsageBudget (the window is away); either way the clock freezes.
 * Ticks are silent; one polite line changes only at two minutes and at one minute. */
export function UsageIndicator({ status, paused = false }: { status: UsageStatus | null; paused?: boolean }) {
  const signals = useUsageSignals();
  const stopped = paused || signals.paused;
  const clock = useRef<ReturnType<typeof createUsageBadgeClock> | null>(null);
  if (!clock.current) clock.current = createUsageBadgeClock();
  const [, tick] = useState(0);
  useEffect(() => {
    if (stopped || !status || status.remainingMs === null || status.exhausted) return;
    const timer = setInterval(() => tick(n => n + 1), 1000);
    return () => clearInterval(timer);
  }, [stopped, status?.remainingMs === null, status?.exhausted]);
  if (!status) return null;
  const remaining = clock.current.update(status, !stopped && !status.exhausted, performance.now());
  // Unlimited and not counting: nothing to say, so no pill.
  if (remaining === null && !stopped) return null;
  const warning = remaining !== null && remaining > 0 && remaining <= 120000;
  const done = remaining === 0;
  const announcement = !stopped && warning ? remaining <= 60000 ? 'נותרה פחות מדקת שימוש.' : 'נותרו פחות משתי דקות שימוש.' : '';
  const pill = remaining === null ? null : formatUsagePill(remaining);
  const tone = stopped ? 'is-paused' : done || warning ? 'is-warning' : '';
  const label = stopped ? 'הזמן מושהה בחלון הזה' : done ? 'הזמן להיום נגמר' : 'יתרת זמן השימוש להיום';
  return <>
    <p className={'usage-pill ' + tone} role="timer" aria-live="off" aria-label={label}>
      {stopped ? <Pause size={16} aria-hidden /> : <Clock3 size={16} aria-hidden />}
      {stopped ? <span>הזמן מושהה</span>
        : done ? <span>הזמן נגמר</span>
          : <span>נשארו <bdi className="usage-time">{pill!.value}</bdi>{pill!.unit && <> {pill!.unit}</>}</span>}
    </p>
    <span className="sr-only" role="status" aria-live="polite">{announcement}</span>
  </>;
}

const curtainReasons: UsageReason[] = ['exhausted', 'setup', 'idle', 'offline', 'tabs', 'unavailable', 'hidden'];
const themes = ['mint', 'lilac', 'peach'];
const savedTheme = () => { try { const t = localStorage.getItem('yachad-theme'); return t && themes.includes(t) ? t : 'mint'; } catch { return 'mint'; } };
const icons: Partial<Record<UsageReason, React.ReactNode>> = {
  exhausted: <Hourglass aria-hidden />, setup: <MapPin aria-hidden />, idle: <PauseCircle aria-hidden />,
  offline: <CloudOff aria-hidden />, tabs: <AppWindow aria-hidden />, unavailable: <ShieldAlert aria-hidden />, hidden: <PauseCircle aria-hidden />,
};

/** The curtain covers the screen only when time has really stopped or cannot be confirmed.
 * A check in flight (on load, or after the window comes back) never covers: after 400ms it
 * shows a small banner. Media stops whenever time is not running. */
export function UsageOverlay({ reason, status, resume, logout, theme }: {
  reason: UsageReason; status: UsageStatus | null; resume: () => void; logout: () => Promise<void>;
  /** The child's theme, so the curtain matches the room. Defaults to the saved one. */
  theme?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  const signals = useUsageSignals();
  const curtain = curtainReasons.includes(reason);
  const checking = !curtain && (reason === 'checking' || signals.checking);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!checking) return;
    const timer = setTimeout(() => setSlow(true), 400);
    return () => clearTimeout(timer);
  }, [checking]);
  useDialogFocus(ref, curtain);
  const stopMedia = !!reason || signals.paused;
  useEffect(() => {
    if (stopMedia) for (const media of document.querySelectorAll<HTMLMediaElement>('video,audio')) media.pause();
  }, [stopMedia, reason]);
  const room = theme && themes.includes(theme) ? theme : savedTheme();
  if (!curtain) return checking && slow
    ? <div className="usage-check" data-theme={room}><Banner tone="info" live="polite" icon={<Spinner />} title="בודקים את הזמן…" /></div>
    : null;
  const title = reason === 'setup' ? 'נדרשת בחירת אזור זמן' : reason === 'exhausted' ? 'זמן השימוש להיום הסתיים' : reason === 'idle' ? 'עדיין כאן?' : reason === 'offline' ? 'ממתינים לחיבור' : 'הזמן מושהה';
  return <div className="usage-curtain" data-theme={room}>
    <section ref={ref} className="usage-curtain__panel" role="dialog" aria-modal="true" aria-labelledby="usage-title" aria-describedby="usage-body">
      <span className="usage-curtain__icon">{icons[reason]}</span>
      <h2 id="usage-title" className="usage-curtain__title">{title}</h2>
      <div id="usage-body" className="usage-curtain__body">
        <p>{reason === 'exhausted' ? 'אפשר לבקש מההורה להוסיף זמן להיום. השיחות ייפתחו אחרי עדכון המכסה.' : reason === 'idle' ? 'אחרי חמש דקות ללא פעולה עוצרים את הספירה. לחצו להמשך הקריאה והשיחה.' : 'נבדוק את המכסה וההרשאות לפני פתיחת השיחות מחדש.'}</p>
        {reason === 'tabs' && <p>יש יותר מדי חלונות פעילים בחשבון הזה. סגרו חלון אחר ונסו שוב בעוד כמה שניות. אין צורך לצאת מהחשבון.</p>}
        {reason === 'unavailable' && <p>השרת לא אישר כרגע את המשך השימוש. אפשר לנסות בדיקה מחדש; אם זה נמשך, פנו להורה.</p>}
        {reason === 'setup' && <p>ההורה צריך לבחור אזור זמן למשפחה כדי שהמכסה תתחדש בזמן המתאים.</p>}
        {reason === 'exhausted' && status && <p>{status.pendingTimezone ? 'המחזור הנוכחי יסתיים במעבר המתוזמן לאזור הזמן החדש.' : <>המכסה מתחדשת בחצות לפי <bdi>{status.timezone}</bdi>.</>}</p>}
      </div>
      <p className="usage-curtain__note">טיוטה מקומית נשמרת בחלון הזה בלבד. החזרה לשיחה אינה שולחת אותה.</p>
      <div className="usage-curtain__actions">
        <Button variant="primary" size="lg" block onClick={resume}>בדיקה והמשך</Button>
        <Button variant="quiet" block onClick={() => void logout()}>יציאה מהחשבון</Button>
      </div>
    </section>
  </div>;
}
