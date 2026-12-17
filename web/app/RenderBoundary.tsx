import React from 'react';
import { AlertCircle } from 'lucide-react';
import { api } from '../api';
import { errorText } from '../errorCatalog';
import { ErrorReference } from '../ErrorReference';

/** A reference the crash screen shows and the parent's report lists (sent once, below). */
function clientRef() {
  const bytes = crypto.getRandomValues(new Uint8Array(5));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}
export class RenderBoundary extends React.Component<{ children: React.ReactNode }, { failed: boolean; ref: string }> {
  state = { failed: false, ref: '' };
  static getDerivedStateFromError() {
    return { failed: true, ref: clientRef() };
  }
  componentDidCatch(error: unknown) {
    // Only the exception's class name leaves the page: its message and stack can contain
    // conversation text, names or IDs. Recording fails quietly when signed out or offline.
    const name = error instanceof Error ? error.constructor?.name || error.name : typeof error;
    void api('/client-error', 'POST', { kind: 'render', ref: this.state.ref,
      errorClass: /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(name) ? name : 'Unknown' }).catch(() => {});
  }
  render() {
    return this.state.failed ? (
      <main className="splash" role="alert">
        <AlertCircle />
        <h1>לא הצלחנו להציג את המסך</h1>
        <p>{errorText('CLIENT_RENDER_FAILED')}</p>
        <ErrorReference code="CLIENT_RENDER_FAILED" refId={this.state.ref} />
        <button className="primary" onClick={() => location.reload()}>
          רענון
        </button>
      </main>
    ) : (
      this.props.children
    );
  }
}
