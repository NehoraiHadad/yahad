import { useCallback, useEffect, useRef, useState } from 'react';
import { api, csrf, ApiError } from './api';
import type { UsageStatus } from '../src/usage';
import { publishUsageSignals } from './usageBadgeClock';

/** Why content is hidden. '' means it is shown. 'checking' hides content without a curtain
 * (a check is in flight); 'hidden' is a window that lost focus before any content was ever
 * confirmed. Every other reason is the curtain: time has really stopped or cannot be
 * confirmed. Losing focus after content was shown is not a reason: see `paused`. */
export type UsageReason = 'checking' | 'hidden' | 'idle' | 'offline' | 'exhausted' | 'setup' | 'tabs' | 'unavailable' | '';
export function useUsageBudget(child: boolean, identity: string) {
  const [status, setStatus] = useState<UsageStatus | null>(null);
  const [reason, setReason] = useState<UsageReason>(child ? 'checking' : '');
  // The window is not focused or not visible: time is not counted and the pill says so,
  // but content that was already confirmed stays on screen (docs/DESIGN.md §5.4).
  const [paused, setPaused] = useState(false);
  // A silent check after the window comes back. The UI shows a banner if it takes long.
  const [checking, setChecking] = useState(false);
  const suspended = child && reason !== '';
  const suspendedRef = useRef(suspended); suspendedRef.current = suspended;
  const reasonRef = useRef(reason); reasonRef.current = reason;
  const activation = useRef(0);
  const trigger = useRef<(resume?: boolean) => void>(() => {});
  const reverify = useRef<(() => void) | null>(null);
  const resume = useCallback(() => trigger.current(true), []);
  const reconcile = useCallback(() => trigger.current(), []);
  // After a pause in which access events may have been missed, content is hidden for one
  // commit and then released with a new activation, so the conversation re-reads its grants.
  useEffect(() => {
    if (reason !== 'checking' || !reverify.current) return;
    const release = reverify.current; reverify.current = null; release();
  }, [reason]);
  useEffect(() => {
    if (!child) return;
    let alive = true, seq = 0, revision = 0, last = performance.now(), deadline = 0;
    let idle = false, exhausted = false, idleMs = 300000, latest: UsageStatus | null = null;
    let tab: string | null = null, opening = false;
    // pausedNow: the window is away. returning: it came back with content still shown and a
    // check is in flight. lapsed: while away the server may have dropped access events
    // (it does so once a limited child's lease ends), so grants must be read again.
    let pausedNow = false, returning = false, lapsed = false;
    const visible = () => document.visibilityState === 'visible' && document.hasFocus();
    const block = (why: UsageReason) => {
      if (!why && suspendedRef.current) activation.current++;
      suspendedRef.current = !!why; reasonRef.current = why; setReason(why);
    };
    const signal = (next: { paused?: boolean; checking?: boolean }) => {
      if (next.paused !== undefined) setPaused(next.paused);
      if (next.checking !== undefined) setChecking(next.checking);
      publishUsageSignals(next);
    };
    const stopReturning = () => { if (returning) { returning = false; signal({ checking: false }); } };
    // The window went away. Shown content stays; nothing new is confirmed until it returns.
    const away = () => {
      if (!pausedNow) { pausedNow = true; lapsed = latest?.minutes !== null; }
      deadline = 0; stopReturning(); signal({ paused: true });
      if (reasonRef.current === 'checking') block('hidden');
    };
    const failed = (error: unknown) => {
      deadline = 0; stopReturning();
      if (error instanceof ApiError && error.code === 'USAGE_TAB_EXPIRED') { tab = null; block('checking'); }
      else if (error instanceof ApiError) { setStatus(null); block(error.code === 'USAGE_TAB_LIMIT' ? 'tabs' : 'unavailable'); }
      else block('offline');
    };
    const reveal = () => {
      const quietReturn = returning && reasonRef.current === '';
      stopReturning();
      if (quietReturn && lapsed) {
        lapsed = false;
        reverify.current = () => { if (alive && deadline > performance.now() && reasonRef.current === 'checking') block(''); };
        block('checking');
        return;
      }
      lapsed = false;
      block('');
    };
    const beat = (resume = false) => {
      if (!alive) return;
      if (resume) { idle = false; last = performance.now(); }
      const focused = visible();
      if (focused && performance.now() - last >= idleMs) idle = true;
      const active = focused && !idle && navigator.onLine;
      const request = ++revision, sent = performance.now();
      if (focused && pausedNow) { pausedNow = false; signal({ paused: false }); }
      // A response, never focus/online alone, authorizes revealing content.
      if (!navigator.onLine) { deadline = 0; stopReturning(); block('offline'); }
      else if (!focused) away();
      else if (idle) { deadline = 0; stopReturning(); block('idle'); }
      else if (resume || (deadline <= performance.now() && !returning)) { deadline = 0; block(exhausted || reasonRef.current === 'exhausted' ? 'exhausted' : 'checking'); }
      if (!tab) {
        if (!active || opening) return;
        opening = true;
        // Admission cannot bill time. A lost/unmounted response reserves at most
        // one slot for 15s; late responses cannot activate an unmounted client.
        void api<{ tab: string }>('/usage/open', 'POST', {}).then(value => {
          opening = false; if (!alive) return;
          tab = value.tab; seq = 0; beat();
        }).catch(error => { opening = false; if (alive) failed(error); });
        return;
      }
      void api<UsageStatus>('/usage/heartbeat', 'POST', { tab, seq: ++seq, active }).then(value => {
        if (!alive || request !== revision) return;
        latest = value; setStatus(value); idleMs = value.idleMs; exhausted = value.exhausted;
        if (pausedNow && value.minutes !== null) lapsed = true;
        const lease = value.leaseUntil - value.serverNow;
        // Subtract full request latency conservatively; use monotonic browser
        // time only to expire permission, never to bill time or reset a day.
        deadline = active ? sent + Math.max(0, lease) : 0;
        if (value.timezoneConfirmed === false && value.minutes !== null) { stopReturning(); block('setup'); }
        else if (value.exhausted) { stopReturning(); block('exhausted'); }
        else if (!active) { if (!visible()) away(); }
        else if (deadline > performance.now()) reveal();
        else { stopReturning(); block('offline'); }
      }).catch(error => { if (alive && request === revision) failed(error); });
    };
    trigger.current = beat;
    const activity = () => { if (visible() && !idle) last = performance.now(); };
    const pause = () => { away(); beat(); };
    // Coming back is itself activity. Shown content stays while the server is asked again;
    // anything that was already hidden stays hidden until a fresh lease arrives.
    const back = () => {
      if (!visible()) { pause(); return; }
      if (!idle) last = performance.now();
      if (pausedNow && reasonRef.current === '' && navigator.onLine) {
        if (!returning) { returning = true; signal({ checking: true }); }
      } else { deadline = 0; if (reasonRef.current === '') block('checking'); }
      beat();
    };
    const change = () => visible() ? back() : pause();
    const failure = () => { deadline = 0; stopReturning(); block('checking'); beat(); };
    const pagehide = () => {
      deadline = 0; stopReturning(); block('hidden'); revision++;
      if (!tab) return;
      // Best effort only. The server expires the last lease within 15 seconds.
      void fetch('/api/usage/heartbeat', { method: 'POST', credentials: 'same-origin', keepalive: true,
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ tab, seq: ++seq, active: false }) }).catch(() => {});
    };
    beat();
    const timer = setInterval(beat, 5000);
    const expiry = setInterval(() => {
      if (!deadline || deadline > performance.now()) return;
      // A lease that ran out with the projected remainder at zero is the day's time used up:
      // cover at once (within this 250ms tick) and let the server confirm or lift it.
      const usedUp = exhausted || latest?.remainingMs === 0 || (latest?.remainingMs != null && latest.leaseUntil - latest.serverNow >= latest.remainingMs);
      deadline = 0; block(usedUp ? 'exhausted' : 'checking'); beat();
    }, 250);
    for (const event of ['pointerdown', 'keydown', 'touchstart', 'scroll']) window.addEventListener(event, activity, { passive: true, capture: true });
    window.addEventListener('focus', back); window.addEventListener('blur', pause);
    window.addEventListener('online', back); window.addEventListener('offline', pause);
    window.addEventListener('pagehide', pagehide); window.addEventListener('pageshow', back);
    window.addEventListener('usage-required', failure);
    document.addEventListener('visibilitychange', change);
    return () => {
      pagehide(); alive = false; trigger.current = () => {}; reverify.current = null;
      publishUsageSignals({ paused: false, checking: false });
      clearInterval(timer); clearInterval(expiry);
      for (const event of ['pointerdown', 'keydown', 'touchstart', 'scroll']) window.removeEventListener(event, activity, true);
      window.removeEventListener('focus', back); window.removeEventListener('blur', pause);
      window.removeEventListener('online', back); window.removeEventListener('offline', pause);
      window.removeEventListener('pagehide', pagehide); window.removeEventListener('pageshow', back);
      window.removeEventListener('usage-required', failure); document.removeEventListener('visibilitychange', change);
    };
  }, [child, identity]);
  return { status, suspended, suspendedRef, activation, reason, paused: child && paused, checking: child && checking, resume, reconcile };
}
