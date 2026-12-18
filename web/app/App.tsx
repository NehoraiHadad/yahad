import { useState, useEffect, useCallback } from 'react';
import { AlertCircle, MessageCircleHeart } from 'lucide-react';
import { appHistory, Button, EmptyState, Spinner, ToastProvider } from '../ui';
import { api, ApiError, setCsrf, setViewerAccount, setViewerRole, shownError, type ShownError } from '../api';
import { Login } from '../auth/Login';
import { readRoute, writeRoute, type AppRoute } from '../browserNavigation';
import { Chat } from '../chat/Chat';
import { clearDrafts } from '../chat/drafts';
import { forgetForwards } from '../chat/forwardSends';
import { ErrorReference } from '../ErrorReference';
import { ErrorToast } from '../ErrorToast';
import { Parent } from '../parent/Parent';
import type { Me } from './types';

export function App() {
  const [me, setMe] = useState<Me | null>(null),
    [loaded, setLoaded] = useState(false),
    // /me failed for a reason other than a finished session: say so, never a silent sign-out.
    [bootError, setBootError] = useState<ShownError | null>(null),
    [error, setError] = useState<ShownError | null>(null);
  const showError = useCallback((e: unknown) => setError(shownError(e)), []);
  const [route, setRoute] = useState<AppRoute>({ mode: 'chat', group: null });
  const navigate = (next: AppRoute) => {
    if (!me) return;
    writeRoute(appHistory, next, me.user.id);
    setError(null);
    setRoute(next);
  };
  useEffect(() => {
    if (!me) return;
    const restore = () => {
      setError(null);
      setRoute(readRoute(history.state, me.user.id, me.user.role) ||
        { mode: me.user.role === 'parent' ? 'parent' : 'chat', group: null });
    };
    window.addEventListener('popstate', restore);
    return () => window.removeEventListener('popstate', restore);
  }, [me?.user.id, me?.user.role]);
  const refresh = useCallback(async () => {
    if (localStorage.getItem('yachad-locked') === '1') {
      setLoaded(true);
      setMe(null);
      return;
    }
    try {
      const m = await api<Me>('/me');
      setCsrf(m.csrf);
      setViewerRole(m.user.role);
      setViewerAccount(m.user.id);
      setBootError(null);
      setMe(m);
      const next = readRoute(history.state, m.user.id, m.user.role) ||
        { mode: m.user.role === 'parent' ? 'parent' as const : 'chat' as const, group: null };
      writeRoute(appHistory, next, m.user.id, true);
      setRoute(next);
    } catch (e) {
      setMe(null); setViewerRole(undefined); setViewerAccount(undefined);
      // 401 is a finished session (the login screen is the answer). Anything else is the
      // server not answering properly: show it, with a retry, instead of a login form.
      setBootError(e instanceof ApiError && e.status === 401 ? null : shownError(e));
    } finally {
      setLoaded(true);
    }
  }, []);
  useEffect(() => {
    void refresh();
    const expire = () => {
      localStorage.setItem('yachad-locked', '1');
      setMe(null);
      setCsrf(''); setViewerRole(undefined); setViewerAccount(undefined);
    };
    // Another window signed in as a different account: show that account, not a stale one.
    const changed = () => { setError(null); void refresh(); };
    window.addEventListener('session-expired', expire);
    window.addEventListener('session-changed', changed);
    return () => {
      window.removeEventListener('session-expired', expire);
      window.removeEventListener('session-changed', changed);
    };
  }, [refresh]);
  const logout = useCallback(async () => {
    const attempt = api('/logout', 'POST');
    localStorage.setItem('yachad-locked', '1');
    setMe(null);
    setCsrf(''); setViewerRole(undefined); setViewerAccount(undefined);
    try {
      await attempt;
    } catch {
      setError({ text: 'המכשיר ננעל מקומית. החיבור לשרת אינו זמין כרגע.' });
    }
  }, []);
  // Leaving the account, unlike the lock, also removes its unsent drafts from this device.
  const signOut = useCallback(async () => {
    if (me) clearDrafts(me.user.id);
    // Forward identities, like drafts, belong to the account that leaves.
    forgetForwards();
    await logout();
  }, [me?.user.id, logout]);
  useEffect(() => {
    if (!me) return;
    let last = Date.now(),
      sent = 0;
    const onActivity = () => {
      last = Date.now();
      if (Date.now() - sent > 30000) {
        sent = Date.now();
        void api('/activity', 'POST').catch(() => {});
      }
    };
    const check = () => {
      if (me.idleMs && Date.now() - last >= me.idleMs) void logout();
    };
    const timer = setInterval(check, 5000);
    for (const e of ['pointerdown', 'keydown', 'touchstart'])
      window.addEventListener(e, onActivity, { passive: true });
    const visibility = () => {
      if (document.visibilityState === 'visible') check();
    };
    document.addEventListener('visibilitychange', visibility);
    return () => {
      clearInterval(timer);
      for (const e of ['pointerdown', 'keydown', 'touchstart'])
        window.removeEventListener(e, onActivity);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [me?.user.id, logout]);
  useEffect(() => {
    const handler = (e: StorageEvent) => {
      if (e.key === 'yachad-locked' && e.newValue === '1') {
        setMe(null);
        setCsrf(''); setViewerRole(undefined); setViewerAccount(undefined);
      }
    };
    window.addEventListener('storage', handler);
    return () => window.removeEventListener('storage', handler);
  }, []);
  if (!loaded)
    return (
      <div className="splash" aria-busy="true">
        <MessageCircleHeart aria-hidden />
        <Spinner delay={400} label="רגע, מתחברים…" />
      </div>
    );
  if (bootError)
    return (
      <main className="splash splash--error">
        <EmptyState tone="error" icon={<AlertCircle />} title="השרת של יחד לא ענה כמו שצריך"
          text={<>{bootError.text} לא יצאתם מהחשבון. אפשר לנסות שוב בעוד רגע.</>}
          action={<Button variant="primary" onClick={() => { setLoaded(false); void refresh(); }}>ניסיון נוסף</Button>}>
          <ErrorReference code={bootError.code} refId={bootError.ref} />
        </EmptyState>
      </main>
    );
  if (!me) return <Login onLogin={refresh} />;
  return (
    <ToastProvider>
    <div className="app-shell">
      {error && (
        <ErrorToast error={error} onDismiss={() => setError(null)} />
      )}
      <div className="app-content">
      {route.mode === 'parent' && me.user.role === 'parent' ? (
        <Parent me={me} logout={signOut} openChat={() => navigate({ mode: 'chat', group: null })} onError={showError} />
      ) : (
        <Chat
          key={me.user.id}
          me={me}
          onMe={setMe}
          logout={logout}
          signOut={signOut}
          parent={() => navigate({ mode: 'parent', group: null })}
          routeGroup={route.group}
          onSelect={group => navigate({ mode: 'chat', group })}
          onError={showError}
        />
      )}
      </div>
    </div>
    </ToastProvider>
  );
}
