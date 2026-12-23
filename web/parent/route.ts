import { useCallback, useEffect, useState } from 'react';
import { appHistory } from '../ui/layers';

/** The parent area keeps its place in the URL hash, so reload and back return to the same
 * screen and tab (docs/DESIGN.md §3 Tabs: `#/child/<id>/time`). The app-level history state
 * (web/browserNavigation.ts) is carried over unchanged on every push. */
export const childTabs = ['chats', 'time', 'account', 'tablet'] as const;
export type ChildTab = typeof childTabs[number];
export const settingsSections = ['connection', 'storage', 'updates', 'check', 'features', 'ai', 'appearance', 'account', 'address', 'diagnostics', 'about', 'danger'] as const;
export type SettingsSection = typeof settingsSections[number];

export type ParentRoute =
  | { view: 'home' }
  | { view: 'alerts' }
  | { view: 'settings'; section?: SettingsSection }
  | { view: 'child'; childId: string; tab: ChildTab };

const home: ParentRoute = { view: 'home' };

export function parseRoute(hash: string): ParentRoute {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(part => {
    try { return decodeURIComponent(part); } catch { return ''; }
  });
  if (parts[0] === 'alerts') return { view: 'alerts' };
  if (parts[0] === 'settings') {
    const section = settingsSections.find(item => item === parts[1]);
    return section ? { view: 'settings', section } : { view: 'settings' };
  }
  if (parts[0] === 'child' && parts[1]) {
    const tab = childTabs.find(item => item === parts[2]) ?? 'chats';
    return { view: 'child', childId: parts[1], tab };
  }
  return home;
}

export function formatRoute(route: ParentRoute): string {
  switch (route.view) {
    case 'home': return '#/';
    case 'alerts': return '#/alerts';
    case 'settings': return route.section ? `#/settings/${route.section}` : '#/settings';
    case 'child': return `#/child/${encodeURIComponent(route.childId)}/${route.tab}`;
  }
}

export const sameRoute = (a: ParentRoute, b: ParentRoute) => formatRoute(a) === formatRoute(b);

/** The current route and a navigate function. `replace` rewrites the entry (a tab switch
 * or a correction) instead of adding one. */
export function useParentRoute(): [ParentRoute, (next: ParentRoute, options?: { replace?: boolean }) => void] {
  const [route, setRoute] = useState<ParentRoute>(() => parseRoute(location.hash));
  useEffect(() => {
    const sync = () => setRoute(parseRoute(location.hash));
    window.addEventListener('popstate', sync);
    window.addEventListener('hashchange', sync);
    return () => { window.removeEventListener('popstate', sync); window.removeEventListener('hashchange', sync); };
  }, []);
  const navigate = useCallback((next: ParentRoute, options: { replace?: boolean } = {}) => {
    const url = formatRoute(next);
    if (url !== location.hash || options.replace) appHistory[options.replace ? 'replaceState' : 'pushState'](appHistory.state, '', url);
    setRoute(next);
  }, []);
  return [route, navigate];
}
