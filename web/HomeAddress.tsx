import React, { useEffect, useState } from 'react';
import { Copy } from 'lucide-react';
import { copyText } from './ErrorReference';
import { Button } from './ui';
import { isLoopbackOrigin, isNameAddress, sharedAddress, type HomeNetwork } from './siteAddress';

/** A read-only value with a copy button. */
export function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState<'idle' | 'done' | 'failed'>('idle');
  useEffect(() => setCopied('idle'), [value]);
  return <div className="tablet-login-field copy-field">
    <label>{label}<input readOnly dir="ltr" value={value} onFocus={event => event.currentTarget.select()}/></label>
    <Button variant="quiet" icon={<Copy aria-hidden/>} onClick={() => {
      copyText(value).then(() => setCopied('done'), () => setCopied('failed'));
    }}>{copied === 'done' ? 'הועתק' : 'העתקה'}</Button>
    {copied === 'failed' && <span role="status" className="t-small">ההעתקה לא זמינה בדפדפן הזה. אפשר לסמן את הטקסט ולהעתיק אותו.</span>}
  </div>;
}

/** The join page Setup set up and the fingerprint a new device compares against.
 * The plain-HTTP page opens without a warning; the HTTPS one only after it. */
export function JoinSteps({ home }: { home: HomeNetwork }) {
  const plain = home.joinPage.startsWith('http://');
  return <>
    <p className="tablet-step-note">{plain
      ? 'בפעם הראשונה, פותחים במכשיר החדש את דף ההצטרפות. הוא מסביר איך להוריד את תעודת הבית ולבדוק אותה לפני שנכנסים ליחד.'
      : 'דף ההצטרפות זמין כרגע רק בכתובת המאובטחת, ולכן במכשיר חדש הדפדפן חוסם אותו באזהרת אבטחה. אל תדלגו על האזהרה. '
        + 'כדי לפתוח את הדף בלי אזהרה, מפעילים שוב במחשב הזה את התקנת יחד, בוחרים „גם בטלפון ובטאבלט שמחוברים לרשת הביתית” '
        + 'ומסמנים „להוסיף כתובת HTTP לדף העזרה”.'}</p>
    <CopyField label="דף ההצטרפות" value={home.joinPage}/>
    <CopyField label="טביעת האצבע של תעודת הבית, להשוואה במכשיר החדש" value={home.certificateSha256}/>
  </>;
}

/** Shown under a name address: the home-network address and its join steps, for a
 * device that cannot open the name. */
export function NameFallback({ home }: { home: HomeNetwork }) {
  return <>
    <p className="tablet-step-note">אם הכתובת לא נפתחת במכשיר (חלק מהנתבים הביתיים חוסמים אותה, וגם ברשת אורחים), משתמשים בכתובת הרשת הביתית. כל מכשיר נכנס שוב ליחד בכתובת החדשה.</p>
    {home.homeAddress && <CopyField label="כתובת הרשת הביתית" value={home.homeAddress}/>}
    <JoinSteps home={home}/>
  </>;
}

/** The parent's lasting place, on the computer Yahad runs on, for the address other
 * devices open, so it does not depend on the Setup window that first showed it. */
export const homeAddressVisible = (siteOrigin: string | undefined, currentOrigin: string) =>
  !!sharedAddress(siteOrigin) && isLoopbackOrigin(currentOrigin);

export function HomeAddress({ siteOrigin, homeNetwork, currentOrigin }: {
  siteOrigin?: string; homeNetwork?: HomeNetwork; currentOrigin: string;
}) {
  const address = sharedAddress(siteOrigin);
  if (!address || !isLoopbackOrigin(currentOrigin)) return null;
  return <section className="parent-card home-address" aria-labelledby="home-address-title">
    <h2 id="home-address-title" className="t-title">כתובת יחד למכשירים אחרים</h2>
    <p className="t-small">הכתובת שבדפדפן כאן פועלת רק במחשב הזה. בטלפון או בטאבלט פותחים את הכתובת הזו:</p>
    <CopyField label="כתובת יחד" value={address}/>
    {homeNetwork && (isNameAddress(address) ? <NameFallback home={homeNetwork}/> : <>
      <p className="tablet-step-note">המכשיר צריך להיות מחובר לאותה רשת ביתית.</p>
      <JoinSteps home={homeNetwork}/>
    </>)}
  </section>;
}
