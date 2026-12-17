import { useCallback, useEffect, useRef, useState } from 'react';
import { api, csrf, ApiError } from './api';
import type { UsageStatus } from '../src/usage';

/** Why content is hidden. '' means it is shown. 'checking' conceals content without a
 * curtain: the page is hidden, or a lease and grants are being confirmed. Every other reason
 * is the curtain: time has really stopped or cannot be confirmed. Focus plays no part: a
 * visible window beside another one still counts time and still receives access events. */
export type UsageReason = 'checking' | 'idle' | 'offline' | 'exhausted' | 'setup' | 'tabs' | 'unavailable' | '';
export function useUsageBudget(child: boolean, identity: string) {
  const [status, setStatus] = useState<UsageStatus | null>(null);
  const [reason, setReason] = useState<UsageReason>(child ? 'checking' : '');
  const suspended = child && reason !== '';
  const suspendedRef = useRef(suspended); suspendedRef.current = suspended;
  const reasonRef = useRef(reason); reasonRef.current = reason;
  const activation = useRef(0);
  const trigger = useRef<(resume?: boolean) => void>(() => {});
  const resume = useCallback(() => trigger.current(true), []);
  const reconcile = useCallback(() => trigger.current(), []);
  useEffect(() => {
    if (!child) return;
    let alive = true, seq = 0, revision = 0, last = performance.now(), deadline = 0;
    let idle = false, exhausted = false, idleMs = 300000, latest: UsageStatus | null = null;
    let tab: string | null = null, opening = false;
    const visible = () => document.visibilityState === 'visible';
    // Leaving '' for any reason later forces a new activation, so the conversation re-reads
    // its grants before anything is shown again: nothing stale can flash on return.
    const block = (why: UsageReason) => {
      if (!why && suspendedRef.current) activation.current++;
      suspendedRef.current = !!why; reasonRef.current = why; setReason(why);
    };
    // A hidden page is concealed quietly; a curtain that is already up stays up.
    const conceal = () => { if (reasonRef.current === '' || reasonRef.current === 'checking') block('checking'); };
    const failed = (error: unknown) => {
      deadline = 0;
      if (error instanceof ApiError && error.code === 'USAGE_TAB_EXPIRED') { tab = null; block('checking'); }
      else if (error instanceof ApiError) { setStatus(null); block(error.code === 'USAGE_TAB_LIMIT' ? 'tabs' : 'unavailable'); }
      else block('offline');
    };
    const beat = (resume = false) => {
      if (!alive) return;
      if (resume) { idle = false; last = performance.now(); }
      const shown = visible();
      if (shown && performance.now() - last >= idleMs) idle = true;
      const active = shown && !idle && navigator.onLine;
      const request = ++revision, sent = performance.now();
      // A response, never visibility/online alone, authorizes revealing content.
      if (!navigator.onLine) { deadline = 0; block('offline'); }
      else if (!shown) { deadline = 0; conceal(); }
      else if (idle) { deadline = 0; block('idle'); }
      else if (resume || deadline <= performance.now()) { deadline = 0; block(exhausted || reasonRef.current === 'exhausted' ? 'exhausted' : 'checking'); }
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
        const lease = value.leaseUntil - value.serverNow;
        // Subtract full request latency conservatively; use monotonic browser
        // time only to expire permission, never to bill time or reset a day.
        deadline = active ? sent + Math.max(0, lease) : 0;
        if (value.timezoneConfirmed === false && value.minutes !== null) block('setup');
        else if (value.exhausted) block('exhausted');
        else if (!active) { if (!navigator.onLine) block('offline'); else if (!visible()) conceal(); else if (idle) block('idle'); }
        else if (deadline > performance.now()) block('');
        else block('offline');
      }).catch(error => { if (alive && request === revision) failed(error); });
    };
    trigger.current = beat;
    const activity = () => { if (visible() && !idle) last = performance.now(); };
    const pause = () => { deadline = 0; conceal(); beat(); };
    // Showing the page again is itself activity. Content stays concealed until a fresh
    // lease arrives and the conversation has re-read its grants.
    const back = () => {
      if (!visible()) { pause(); return; }
      if (!idle) last = performance.now();
      deadline = 0; conceal(); beat();
    };
    const change = () => visible() ? back() : pause();
    const failure = () => { deadline = 0; block('checking'); beat(); };
    const pagehide = () => {
      deadline = 0; conceal(); revision++;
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
    window.addEventListener('online', back); window.addEventListener('offline', pause);
    window.addEventListener('pagehide', pagehide); window.addEventListener('pageshow', back);
    window.addEventListener('usage-required', failure);
    document.addEventListener('visibilitychange', change);
    return () => {
      pagehide(); alive = false; trigger.current = () => {};
      clearInterval(timer); clearInterval(expiry);
      for (const event of ['pointerdown', 'keydown', 'touchstart', 'scroll']) window.removeEventListener(event, activity, true);
      window.removeEventListener('online', back); window.removeEventListener('offline', pause);
      window.removeEventListener('pagehide', pagehide); window.removeEventListener('pageshow', back);
      window.removeEventListener('usage-required', failure); document.removeEventListener('visibilitychange', change);
    };
  }, [child, identity]);
  return { status, suspended, suspendedRef, activation, reason, resume, reconcile };
}
