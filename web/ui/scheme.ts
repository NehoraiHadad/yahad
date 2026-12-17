import { useSyncExternalStore } from 'react';

/** Light/dark scheme. The default follows the system; a stored choice overrides it.
 * /scheme.js (web/public) sets the first value before paint; this module keeps it current. */
export type Scheme = 'light' | 'dark';
export type SchemePreference = Scheme | 'system';

export const SCHEME_KEY = 'yachad-scheme';
/** `surface` per scheme, for <meta name="theme-color"> (checked against tokens.json by tests). */
export const THEME_COLOR: Record<Scheme, string> = { light: '#FFFFFF', dark: '#17221E' };

const listeners = new Set<() => void>();
const media = () => (typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null);

export function readPreference(): SchemePreference {
  try {
    const v = localStorage.getItem(SCHEME_KEY);
    return v === 'light' || v === 'dark' ? v : 'system';
  } catch {
    return 'system';
  }
}

export function resolveScheme(pref: SchemePreference = readPreference()): Scheme {
  if (pref !== 'system') return pref;
  return media()?.matches ? 'dark' : 'light';
}

function apply() {
  const scheme = resolveScheme();
  document.documentElement.setAttribute('data-scheme', scheme);
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', THEME_COLOR[scheme]);
  for (const l of listeners) l();
}

export function setSchemePreference(pref: SchemePreference) {
  try {
    if (pref === 'system') localStorage.removeItem(SCHEME_KEY);
    else localStorage.setItem(SCHEME_KEY, pref);
  } catch {
    /* Storage blocked: the choice lasts for this page only. */
  }
  current = pref;
  apply();
}

let current: SchemePreference | null = null;
let started = false;
function start() {
  if (started || typeof window === 'undefined') return;
  started = true;
  current = readPreference();
  media()?.addEventListener?.('change', () => current === 'system' && apply());
  // Another tab changed the choice.
  window.addEventListener('storage', (e) => {
    if (e.key !== SCHEME_KEY && e.key !== null) return;
    current = readPreference();
    apply();
  });
  apply();
}

function subscribe(cb: () => void) {
  start();
  listeners.add(cb);
  return () => listeners.delete(cb);
}
const snapshot = () => `${current ?? readPreference()}:${resolveScheme(current ?? undefined)}`;

/** `{ preference, scheme, setPreference }`; re-renders on system or other-tab changes. */
export function useScheme() {
  const [preference, scheme] = useSyncExternalStore(subscribe, snapshot, () => 'system:light').split(':') as [SchemePreference, Scheme];
  return { preference, scheme, setPreference: setSchemePreference };
}
