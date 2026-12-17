import { AlertCircle, CheckCheck, Flower2, LoaderCircle, MessageCircleHeart, Plus } from 'lucide-react';
import type { Me } from '../app/types';
import { ConnectionGuidance } from '../ConnectionGuidanceView';
import { DisconnectPanel } from '../DisconnectPanel';
import type { FamilyOverview } from '../FamilyProgress';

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
  onDisconnect: () => Promise<void>;
}) {
  const connectionReadUnavailable = overviewFailed || !browserOnline;
  const connectionPending = ['connecting', 'reconnecting', 'qr'].includes(data?.state || '');
  const stateLabels: Record<string, string> = {
    connected: 'מחובר',
    connecting: 'מתחברים…',
    reconnecting: 'מנסים להתחבר מחדש',
    qr: 'ממתין לסריקה',
    idle: 'טרם קושר',
    needs_pairing: 'נדרש קישור מחדש',
    conflict: 'החיבור הוחלף — בדקו מכשירים מקושרים',
  };
  return (
    <details className="parent-connection-details" open={connectionReadUnavailable || data?.state !== 'connected' || !!data?.disconnect}>
      <summary>חיבור החשבון <span>{!connectionReadUnavailable && data?.state === 'connected' && !data?.disconnect ? 'מחובר' : 'נדרשת בדיקה'}</span></summary>
      <section className="parent-card" id="family-connection" tabIndex={-1}>
        <div className="step-title">
          <span>01</span>
          <h2>מחברים את WhatsApp</h2>
          <span className={'state-pill ' + (!connectionReadUnavailable && data?.state === 'connected' && !data?.disconnect ? 'connected' : '')}>
            {!browserOnline ? 'אין חיבור לרשת' : overviewFailed ? 'ממתינים לאימות' : (data?.disconnect ? 'מנותק' : stateLabels[data?.state || '']) || 'טוענים…'}
          </span>
        </div>
        <p>חשבון ההורה משמש לשליחה ולקבלה. פרטי הקישור נשארים בשרת.</p>
        <ConnectionGuidance loaded={!!data} input={{ overviewFailed, browserOnline, state: data?.state, qrVisible: !!qr, disconnected: !!data?.disconnect }} />
        {qr ? (
          <div className="qr">
            <img src={qr} alt="קוד QR לקישור WhatsApp — להורה בלבד" />
            <p>WhatsApp בטלפון ← מכשירים מקושרים ← קישור מכשיר</p>
          </div>
        ) : (
          <div className="link-illustration">
            <div className="phone-frame">
              <MessageCircleHeart size={35} />
              <span>WhatsApp</span>
            </div>
            <span className="link-dots">•••••</span>
            <div className="tablet-frame">
              <Flower2 size={36} />
              <span>יחד</span>
            </div>
          </div>
        )}
        {data?.state === 'connected' ? (
          !connectionReadUnavailable && <div className="connected-note">
            <CheckCheck size={20} />{' '}
            {connector === 'mock' ? 'המתאם המדומה פעיל' : 'החשבון מחובר'}
          </div>
        ) : (
          <button
            className="primary"
            disabled={busy || !data || overviewStale || !browserOnline || connectionPending}
            onClick={onConnect}
          >
            {busy ? <LoaderCircle className="spin" size={18} /> : <Plus size={19} />}{' '}
            {connectionPending ? (data?.state === 'qr' ? 'ממתינים לסריקת הקוד' : 'ממתינים לחיבור…') : connector === 'mock' ? 'הפעלת המתאם המדומה' : 'קישור החשבון'}
          </button>
        )}
        {connector === 'waha' && <p>WAHA שומר עותק מקומי נוסף של השיחות ונתוני הקישור. אחרי ניתוק יש לבדוק בטלפון את רשימת המכשירים המקושרים.</p>}
        {data && <DisconnectPanel active={!!data.linked || data.state !== 'idle'} busy={busy}
          mock={connector === 'mock'} result={data.disconnect} history={data.disconnectHistory} onDisconnect={onDisconnect} />}
        <div className="small-note">
          <AlertCircle size={14} />
          <p>
            חיבור לא רשמי: הוא עלול להישבר או לגרום להגבלת החשבון. מכשירים מקושרים עשויים להתנתק
            אחרי 14 יום ללא שימוש בטלפון הראשי.
          </p>
        </div>
      </section>
    </details>
  );
}
