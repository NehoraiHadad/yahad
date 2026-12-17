import React from 'react';
import { KeyRound, MessageCircle } from 'lucide-react';
import type { familyProgress } from './FamilyProgress';
import { CopyField, JoinSteps, NameFallback } from './HomeAddress';
import type { ParentRoute } from './parent/route';
import { isLoopbackOrigin, isNameAddress, sharedAddress, tabletAddress, type HomeNetwork } from './siteAddress';
import { Banner, Button } from './ui';

type Child = ReturnType<typeof familyProgress>['children'][number];
export function ChildTabletSetup({ child, loaded, stale, busy, origin, siteOrigin, homeNetwork, onPassword, openChat, navigate }: {
  child?: Child; loaded: boolean; stale: boolean; busy: boolean; origin: string; siteOrigin?: string; homeNetwork?: HomeNetwork;
  onPassword: (id: string) => void; openChat: () => void; navigate?: (route: ParentRoute) => void;
}) {
  // This computer's loopback entry is not reachable from another device; the
  // server's own address is, unless the server is reachable from its computer only.
  const loopback = isLoopbackOrigin(origin);
  const address = tabletAddress(origin, siteOrigin, homeNetwork?.homeAddress);
  const home = address && address === sharedAddress(siteOrigin) ? homeNetwork : undefined;
  const ready = loaded && !stale && !!child?.ready;
  const status = !loaded ? 'טוענים את מצב ההכנה…' : stale ? 'ממתינים לאימות מצב ההכנה מול השרת.'
    : !child ? 'בוחרים חשבון ברשימת הילדים. אם עוד אין חשבון, מוסיפים אותו קודם.'
    : child.paused ? 'הגישה לחשבון מושהית. מפעילים אותה מחדש בלשונית "חשבון" לפני הכניסה בטאבלט.'
    : !child.groups.length ? 'לפני הכניסה, בוחרים לפחות שיחה אחת לחשבון הזה.'
    : !child.ready ? 'השיחות נשמרו. מחברים את WhatsApp כדי להמשיך.'
    : 'החשבון מוכן לכניסה. את השלבים הבאים עושים בטאבלט של הילד או הילדה.';
  const next: { label: string; route: ParentRoute } | null = !loaded || stale || ready ? null
    : !child ? { label: 'לרשימת הילדים', route: { view: 'home' } }
    : child.paused ? { label: 'לניהול הגישה', route: { view: 'child', childId: child.id, tab: 'account' } }
    : !child.groups.length ? { label: 'לבחירת שיחות', route: { view: 'child', childId: child.id, tab: 'chats' } }
    : { label: 'לחיבור WhatsApp', route: { view: 'settings', section: 'connection' } };
  return <section className="tablet-setup" id="family-tablet" aria-labelledby="tablet-setup-title">
    <header className="tablet-setup-heading">
      <h2 id="tablet-setup-title" className="parent-subhead">{child ? <>מכניסים את <bdi>{child.name}</bdi> ליחד</> : 'מכינים את הטאבלט לכניסה'}</h2>
      {ready ? <p role="status" className="t-small tablet-ready">{status}</p>
        : <Banner tone={stale || !loaded ? 'info' : 'warning'} live="polite" title={status}
            action={next && navigate ? <Button onClick={() => navigate(next.route)}>{next.label}</Button> : undefined}/>}
    </header>
    {loaded && !stale && child && <ol className="tablet-setup-steps parent-card" aria-label="שלבי הכניסה בטאבלט">
      <li><h3><span aria-hidden="true">1</span> פותחים את יחד בטאבלט</h3>
        {address ? <>
          <p>{loopback ? 'הכתובת שבדפדפן כאן פועלת רק במחשב הזה. בטאבלט פותחים בדפדפן את הכתובת הזו:'
            : 'פותחים בדפדפן בטאבלט את הכתובת הזו:'}</p>
          <CopyField label="כתובת יחד" value={address}/>
          <p className="tablet-step-note">זו כתובת האתר, לא כתובת של הטאבלט.{home && !isNameAddress(address) ? ' הטאבלט צריך להיות מחובר לאותה רשת ביתית.' : ''}</p>
          {home && (isNameAddress(address) ? <NameFallback home={home}/> : <JoinSteps home={home}/>)}
        </> : <p>יחד זמינה כרגע רק במחשב שבו היא מותקנת, ולכן הטאבלט לא יכול להגיע אליה. כדי להוסיף גישה,
          מפעילים שוב במחשב הזה את התקנת יחד ובוחרים „גם בטלפון ובטאבלט שמחוברים לרשת הביתית”.</p>}
      </li>
      <li><h3><span aria-hidden="true">2</span> נכנסים לחשבון הילד</h3>
        <label className="tablet-login-field">שם לכניסה
          <input readOnly dir="auto" value={child.name} onFocus={event => event.currentTarget.select()}/>
        </label>
        <p>משתמשים בסיסמה שבחרתם לחשבון הזה, לא בסיסמת ההורה.</p>
        <Button variant="quiet" icon={<KeyRound aria-hidden/>} disabled={busy} onClick={() => onPassword(child.id)}>
          איפוס הסיסמה של <bdi>{child.name}</bdi>
        </Button>
      </li>
      <li><h3><span aria-hidden="true">3</span> בודקים שהכול מופיע</h3>
        <p>אחרי הכניסה בטאבלט, בודקים שמופיע השם הנכון ושמוצגות רק השיחות שבחרתם.</p>
        <p className="tablet-step-note">המסך הזה מציג הכנה בלבד. הוא אינו מאשר שהטאבלט התחבר.</p>
        <p className="tablet-step-note">כדי שיחד ייפתח כמו אפליקציה, מוסיפים אותו למסך הבית מתפריט הדפדפן בטאבלט.</p>
      </li>
    </ol>}
    <footer className="tablet-parent-navigation parent-card">
      <div><strong>רוצים לפתוח את השיחות של ההורה?</strong><p className="t-small t-muted">הפעולה הזו פותחת את השיחות שלכם כאן, ולא מחברת את הטאבלט.</p></div>
      <Button icon={<MessageCircle aria-hidden/>} onClick={openChat}>לשיחות של ההורה</Button>
    </footer>
  </section>;
}
