import React, { useEffect, useState } from 'react';
import { AlertTriangle, Info } from 'lucide-react';
import { explainConnection, type ConnectionInput } from './connectionGuidance';

export function useBrowserOnline() {
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true), off = () => setOnline(false);
    window.addEventListener('online', on); window.addEventListener('offline', off);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', off); };
  }, []);
  return online;
}

/** Explains the current connection state to the parent. Renders nothing while healthy or still loading. */
export function ConnectionGuidance({ input, loaded }: { input: ConnectionInput; loaded: boolean }) {
  if (!loaded && !input.overviewFailed && input.browserOnline) return null;
  const g = explainConnection(input);
  if (g.code === 'ok') return null;
  return <div className={'connection-guidance y-banner y-banner--' + (g.tone === 'action' ? 'warning' : 'info')} role="status" data-connection-code={g.code}>
    <span className="y-banner__icon">{g.tone === 'action' ? <AlertTriangle aria-hidden/> : <Info aria-hidden/>}</span>
    <div className="y-banner__text">
      <strong>{g.title}</strong>
      <p>{g.detail}</p>
      {g.steps.length > 0 && <ol>{g.steps.map(s => <li key={s}>{s}</li>)}</ol>}
      <p className="connection-guidance__note">{g.recoversAlone ? 'אין צורך ללחוץ על כלום. המסך מתעדכן לבד.' : g.needsQr ? 'נדרשת פעולה שלכם עם קוד QR.' : 'נדרשת בדיקה שלכם. לא מתבצעת שום פעולה אוטומטית.'}</p>
    </div>
  </div>;
}
