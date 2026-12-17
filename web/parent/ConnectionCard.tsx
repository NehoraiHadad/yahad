import { CheckCheck, Link2 } from 'lucide-react';
import type { Me } from '../app/types';
import { ConnectionGuidance } from '../ConnectionGuidanceView';
import { DisconnectPanel } from '../DisconnectPanel';
import type { FamilyOverview } from '../FamilyProgress';
import { Badge, Button } from '../ui';

const stateLabels: Record<string, string> = {
  connected: 'מחובר',
  connecting: 'מתחברים…',
  reconnecting: 'מנסים להתחבר מחדש',
  qr: 'ממתין לסריקה',
  idle: 'עוד לא קושר',
  needs_pairing: 'צריך לקשר מחדש',
  conflict: 'החיבור הוחלף. בדקו מכשירים מקושרים',
};

/** Connected, confirmed by a fresh read, with the browser online. */
export function connectionHealthy(data: FamilyOverview | null, failed: boolean, online: boolean) {
  return online && !failed && data?.state === 'connected' && !data.disconnect;
}

export function connectionLabel(data: FamilyOverview | null, failed: boolean, online: boolean): string {
  if (!online) return 'אין חיבור לרשת';
  if (failed) return 'ממתינים לאימות';
  if (data?.disconnect) return 'WhatsApp מנותק';
  return data ? `WhatsApp: ${stateLabels[data.state] ?? 'מצב לא מוכר'}` : 'טוענים…';
}

export function ConnectionCard({
  connector,
  data,
  qr,
  busy,
  overviewStale,
  overviewFailed,
  browserOnline,
  onConnect,
  onDisconnect,
}: {
  connector: Me['connector'];
  data: FamilyOverview | null;
  qr: string | null;
  busy: boolean;
  overviewStale: boolean;
  overviewFailed: boolean;
  browserOnline: boolean;
  onConnect: () => void;
  /** Settings shows the disconnect flow; Home's first-run card does not. */
  onDisconnect?: () => Promise<void>;
}) {
  const healthy = connectionHealthy(data, overviewFailed, browserOnline);
  const connectionPending = ['connecting', 'reconnecting', 'qr'].includes(data?.state || '');
  const pill = !browserOnline ? 'אין חיבור לרשת' : overviewFailed ? 'ממתינים לאימות' : (data?.disconnect ? 'מנותק' : stateLabels[data?.state || '']) || 'טוענים…';
  return (
    <section className="parent-card connection-card" id="family-connection" aria-labelledby="connection-title">
      <header className="connection-card__head">
        <h2 id="connection-title" className="t-title">WhatsApp</h2>
        <Badge tone={healthy ? 'accent' : 'warning'} className="state-pill">{pill}</Badge>
      </header>
      <p className="t-small t-muted">חשבון ההורה משמש לשליחה ולקבלה. פרטי הקישור נשארים בשרת.</p>
      <ConnectionGuidance loaded={!!data} input={{ overviewFailed, browserOnline, state: data?.state, qrVisible: !!qr, disconnected: !!data?.disconnect }} />
      {qr && <div className="qr">
        <img src={qr} alt="קוד QR לקישור WhatsApp. להורה בלבד" />
        <p className="t-small">בטלפון: WhatsApp, מכשירים מקושרים, קישור מכשיר</p>
      </div>}
      {data?.state === 'connected'
        ? healthy && <p className="connected-note"><CheckCheck aria-hidden/>{connector === 'mock' ? 'המתאם המדומה פעיל' : 'החשבון מחובר'}</p>
        : <Button variant="primary" block icon={<Link2 aria-hidden/>} loading={busy && !connectionPending}
            disabled={busy || !data || overviewStale || !browserOnline || connectionPending} onClick={onConnect}>
            {connectionPending ? (data?.state === 'qr' ? 'ממתינים לסריקת הקוד' : 'ממתינים לחיבור…') : connector === 'mock' ? 'הפעלת המתאם המדומה' : 'קישור החשבון'}
          </Button>}
      {connector === 'waha' && <p className="t-small t-muted">WAHA שומר עותק מקומי נוסף של השיחות ונתוני הקישור. אחרי ניתוק בודקים בטלפון את רשימת המכשירים המקושרים.</p>}
      {data && onDisconnect && <DisconnectPanel active={!!data.linked || data.state !== 'idle'} busy={busy}
        mock={connector === 'mock'} result={data.disconnect} history={data.disconnectHistory} onDisconnect={onDisconnect} />}
      <p className="t-small t-muted">חיבור לא רשמי: הוא עלול להישבר או לגרום להגבלת החשבון. מכשירים מקושרים עשויים להתנתק אחרי 14 יום בלי שימוש בטלפון הראשי.</p>
    </section>
  );
}
