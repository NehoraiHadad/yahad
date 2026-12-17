import React, { useState, useEffect } from 'react';
import { Clock4, KeyRound, LockKeyhole, Wifi } from 'lucide-react';
import { api, shownError, type ShownError } from '../api';
import { ErrorReference } from '../ErrorReference';
import { FamilySetup } from '../FamilySetup';
import { Banner, Button, Field } from '../ui';
import { AuthLayout } from './AuthLayout';

// The private setup link is read and removed from the address bar once, when the app loads.
let setupToken = new URLSearchParams(location.hash.slice(1)).get('setup') || '';
if (setupToken) history.replaceState(null, '', location.pathname + location.search);

/** Shown when no family exists yet, so there is no account to sign in to. */
export function SetupLinkScreen({ state, footer }: { state: 'closed' | 'ready'; footer?: React.ReactNode }) {
  return <AuthLayout labelledBy="setup-link-title" footer={footer}>
    <header className="auth__head">
      <h1 id="setup-link-title" className="auth__title">{state === 'closed' ? 'קישור ההכנה פג' : 'ההכנה עדיין פתוחה'}</h1>
      <p>{state === 'closed' ? 'קישור ההכנה תקף ל־15 דקות. שום דבר לא אבד.' : 'עוד לא נוצר חשבון הורה, ולכן אין עדיין למה להיכנס.'}</p>
    </header>
    <div className="auth__steps">
      {state === 'closed' ? <>
        <p><Clock4 aria-hidden /> <span>הפעילו שוב את המתקין של יחד באותו מחשב. הוא יפתח קישור חדש.</span></p>
        <p><KeyRound aria-hidden /> <span>הקישור החדש מוביל ישר ליצירת חשבון ההורה.</span></p>
      </> : <>
        <p><KeyRound aria-hidden /> <span>חזרו לקישור הפרטי שהציג המתקין.</span></p>
        <p><LockKeyhole aria-hidden /> <span>רענון הדף מסיר את הקישור הפרטי כדי להגן על החשבון. אין צורך ליצור משפחה נוספת.</span></p>
      </>}
    </div>
  </AuthLayout>;
}

export function Login({ onLogin }: { onLogin: () => Promise<void> }) {
  const [setupDone, setSetupDone] = useState(false);
  const [setupState, setSetupState] = useState('');
  // A failed check is said out loud: otherwise an expired link or a server that is down
  // looks exactly like a login screen whose passwords are all wrong.
  const [setupCheck, setSetupCheck] = useState<ShownError | null>(null);
  useEffect(() => {
    void api<{ state: string }>('/setup/status').then(x => setSetupState(x.state), e => setSetupCheck(shownError(e)));
  }, []);
  // Only the home-network proxy answers here with a certificate; anywhere else this is the app's page.
  const [homeNetworkHelp, setHomeNetworkHelp] = useState(false);
  useEffect(() => { void fetch('/certificate.crt', { method: 'HEAD' }).then(r => setHomeNetworkHelp(r.headers.get('content-type') === 'application/pkix-cert')).catch(() => {}); }, []);
  const [name, setName] = useState(''),
    [password, setPassword] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<ShownError | null>(null);
  const linkUsable = setupState !== 'closed' && setupState !== 'complete';
  if (setupToken && !setupDone && linkUsable) return <FamilySetup setupToken={setupToken}
    onDone={() => { setupToken = ''; setSetupDone(true); void onLogin(); }}
    onClose={() => { setupToken = ''; setSetupDone(true); }} />;
  const networkHelp = homeNetworkHelp && <a className="auth__link" href="/home-network"><Wifi aria-hidden /> הדפדפן הציג אזהרת אבטחה? כך מגדירים את המכשיר, פעם אחת</a>;
  if (setupState === 'closed' || setupState === 'ready' && !setupToken) return <SetupLinkScreen state={setupState} footer={networkHelp || undefined} />;
  return (
    <AuthLayout labelledBy="login-title" footer={<>
      <p className="auth__note"><LockKeyhole aria-hidden /> <span>שכחת סיסמה? ההורה יכול לקבוע חדשה מהמסך שלו. במכשיר משותף, זכרו לנעול ביציאה.</span></p>
      {networkHelp}
    </>}>
      <header className="auth__head">
        <h1 id="login-title" className="auth__title">טוב שבאת.</h1>
        <p>כניסה למרחב המשפחתי של יחד.</p>
      </header>
      {setupCheck && <Banner tone="warning" title="לא הצלחנו לבדוק את השרת של יחד">
        ייתכן שגם הכניסה תיכשל. {setupCheck.text}
        <ErrorReference code={setupCheck.code} refId={setupCheck.ref} disclosure />
      </Banner>}
      <form
        className="auth__form"
        aria-labelledby="login-title"
        onSubmit={async (e) => {
          e.preventDefault();
          if (busy) return;
          setBusy(true);
          setError(null);
          try {
            await api('/login', 'POST', { name, password });
            setPassword('');
            localStorage.removeItem('yachad-locked');
            await onLogin();
          } catch (e) {
            setError(shownError(e));
          } finally {
            setBusy(false);
          }
        }}
      >
        <Field
          id="login-name"
          label="שם"
          dir="auto"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          required
          maxLength={120}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Field
          id="login-password"
          label="סיסמה"
          type="password"
          autoComplete="current-password"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          dir="auto"
          required
          maxLength={256}
          value={password}
          error={error?.text}
          onChange={(e) => setPassword(e.target.value)}
        />
        {/* The error sits under the password field (linked by aria-describedby) and is
            announced once here. */}
        <p className="sr-only" role="alert">{error?.text}</p>
        {error && <ErrorReference code={error.code} refId={error.ref} />}
        <Button type="submit" variant="primary" size="lg" block loading={busy}>כניסה</Button>
      </form>
    </AuthLayout>
  );
}
