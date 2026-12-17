import { useSyncExternalStore } from 'react';

export function formatUsageTime(ms: number) {
  const seconds = Math.ceil(Math.max(0, ms) / 1000), pad = (n: number) => String(n).padStart(2, '0');
  const minutes = Math.floor(seconds / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}:${pad(minutes % 60)}:${pad(seconds % 60)}` : `${pad(minutes)}:${pad(seconds % 60)}`;
}

/** The pill's short text: whole minutes ("42 דק׳", "1:05 ש׳") while there is time to spare,
 * then M:SS for the last two minutes, when every second matters. */
export function formatUsagePill(ms: number) {
  if (ms <= 120000) {
    const seconds = Math.ceil(Math.max(0, ms) / 1000);
    return { value: `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`, unit: '' };
  }
  const minutes = Math.ceil(ms / 60000);
  if (minutes < 60) return { value: String(minutes), unit: 'דק׳' };
  return { value: `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`, unit: 'ש׳' };
}

/** Display projection only. Server snapshots replace the estimate; pausing
 * freezes it. This clock never grants a lease or submits elapsed usage. */
export function createUsageBadgeClock() {
  let previous: object | null = null, base: number | null = null, at = 0, running = false;
  const value = (now: number) => base === null ? null : Math.max(0, base - (running ? Math.max(0, now - at) : 0));
  return { update(snapshot: { remainingMs: number | null }, active: boolean, now: number): number | null {
    const current = value(now);
    base = snapshot !== previous ? snapshot.remainingMs : current;
    previous = snapshot; at = now; running = active;
    return value(now);
  } };
}

/** What the time pill and the check banner need from useUsageBudget, for components that
 * are not handed the hook's result. Display only: it never decides what content is shown. */
export type UsageSignals = { paused: boolean; checking: boolean };
let signals: UsageSignals = { paused: false, checking: false };
const watchers = new Set<() => void>();
export function publishUsageSignals(next: Partial<UsageSignals>) {
  const merged = { ...signals, ...next };
  if (merged.paused === signals.paused && merged.checking === signals.checking) return;
  signals = merged;
  for (const watcher of watchers) watcher();
}
const subscribe = (watcher: () => void) => { watchers.add(watcher); return () => { watchers.delete(watcher); }; };
const read = () => signals;
export function useUsageSignals() {
  return useSyncExternalStore(subscribe, read, read);
}
