import { useState, useEffect } from 'react';
import { ArrowLeft, Eye, EyeOff, Flower2, LoaderCircle, LockKeyhole, MessageCircleHeart } from 'lucide-react';
import { api, shownError, type ShownError } from '../api';
import { ErrorReference, InlineError } from '../ErrorReference';
import { FamilySetup } from '../FamilySetup';
import { LegacyIconButton as IconButton } from '../ui/legacy';

// The private setup link is read and removed from the address bar once, when the app loads.
let setupToken = new URLSearchParams(location.hash.slice(1)).get('setup') || '';
if (setupToken) history.replaceState(null, '', location.pathname + location.search);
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
    [show, setShow] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState<ShownError | null>(null);
  const linkUsable = setupState !== 'closed' && setupState !== 'complete';
  if (setupToken && !setupDone && linkUsable) return <FamilySetup setupToken={setupToken}
    onDone={() => { setupToken = ''; setSetupDone(true); void onLogin(); }}
    onClose={() => { setupToken = ''; setSetupDone(true); }} />;
  return (
    // data-scheme="light": TEMPORARY until the auth area supports dark (listed in web/ui/aliases.css).
    <main className="login-page" data-theme="mint" data-scheme="light">
      {setupState === 'closed' && <p className="setup-link-notice" role="status">קישור ההכנה תקף ל־15 דקות, והוא פג. כדי להמשיך, הפעילו שוב את המתקין של יחד באותו מחשב והוא יפתח קישור חדש. שום דבר לא אבד.</p>}
      {setupState === 'ready' && !setupToken && <p className="setup-link-notice" role="status">ההכנה עדיין פתוחה. חזרו לקישור הפרטי שהציג המתקין. רענון הדף מסיר את הקישור הפרטי להגנה על החשבון; אין צורך ליצור משפחה נוספת.</p>}
      {setupCheck && <div className="setup-link-notice" role="status"><p>לא הצלחנו לבדוק את מצב השרת של יחד, ולכן ייתכן שגם הכניסה תיכשל. {setupCheck.text}</p>
        <ErrorReference code={setupCheck.code} refId={setupCheck.ref} /></div>}
      <div className="login-art">
        <div className="brand">
          <MessageCircleHeart /> יחד<span>השיחות שלנו</span>
        </div>
        <div className="art-bubble one">
          קצת מילים.
          <br />
          הרבה ביחד.<span>💚</span>
        </div>
        <div className="art-bubble two">
          איזה כיף שנפגשים כאן <Flower2 />
        </div>
        <div className="art-orbit" />
        <p>
          מרחב משפחתי לשיחות, לרגעים
          <br />
          ולכל הדברים הקטנים שביניהם.
        </p>
      </div>
      <form
        className="login-card"
        onSubmit={async (e) => {
          e.preventDefault();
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
        <span className="eyebrow">טוב להיפגש</span>
        <h1>נכנסים לשיחות</h1>
        <p>עם פרטי הכניסה האישיים שהוגדרו בבית.</p>
        <label>
          שם
          <input
            dir="auto"
            autoComplete="username"
            required
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          סיסמה או קוד
          <div className="password-field">
            <input
              type={show ? 'text' : 'password'}
              autoComplete="current-password"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              dir="auto"
              required
              value={password}
              maxLength={256}
              onChange={(e) => setPassword(e.target.value)}
            />
            <IconButton label={show ? 'הסתרת סיסמה' : 'הצגת סיסמה'} onClick={() => setShow(!show)}>
              {show ? <EyeOff size={18} /> : <Eye size={18} />}
            </IconButton>
          </div>
        </label>
        <InlineError error={error} />
        <button className="primary" disabled={busy}>
          {busy ? (
            <LoaderCircle className="spin" />
          ) : (
            <>
              בואו ניכנס <ArrowLeft size={18} />
            </>
          )}
        </button>
        <div className="login-note">
          <LockKeyhole size={15} /> כניסה אישית · מכשיר משותף? זכרו לנעול ביציאה
        </div>
        {homeNetworkHelp && <a className="home-network-help" href="/home-network">הדפדפן הציג אזהרת אבטחה? כך מגדירים את המכשיר, פעם אחת</a>}
      </form>
    </main>
  );
}
