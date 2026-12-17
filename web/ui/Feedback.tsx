import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bell, Info, XCircle } from 'lucide-react';
import { Spinner, cx } from './Button';

export type BannerTone = 'info' | 'warning' | 'error' | 'alert';
const bannerIcon: Record<BannerTone, React.ReactNode> = {
  info: <Info aria-hidden />,
  warning: <AlertTriangle aria-hidden />,
  error: <XCircle aria-hidden />,
  alert: <Bell aria-hidden />,
};

/** Inline, in the flow, never floating. It stays until its condition ends. */
export function Banner({ tone = 'info', title, children, action, icon, className, live }: {
  tone?: BannerTone;
  title: React.ReactNode;
  /** One sentence. */
  children?: React.ReactNode;
  /** Optional action at inline-end. */
  action?: React.ReactNode;
  icon?: React.ReactNode;
  className?: string;
  /** Announce when it appears: 'polite' (status) or 'assertive' (alert). Default none. */
  live?: 'polite' | 'assertive';
}) {
  return (
    <div className={cx('y-banner', `y-banner--${tone}`, className)} role={live === 'assertive' ? 'alert' : live === 'polite' ? 'status' : undefined}>
      <span className="y-banner__icon">{icon ?? bannerIcon[tone]}</span>
      <div className="y-banner__text">
        <strong>{title}</strong>
        {children && <p>{children}</p>}
      </div>
      {action && <div className="y-banner__action">{action}</div>}
    </div>
  );
}

export type ToastOptions = {
  message: React.ReactNode;
  /** Undo or another follow-up. Running it closes the toast. */
  action?: { label: string; onAction: () => void };
  /** Default: 5s plus 1s per 10 words. */
  duration?: number;
};
type ToastState = ToastOptions & { key: number };

const ToastContext = createContext<{ show: (t: ToastOptions) => void; dismiss: () => void } | null>(null);

/** `const toast = useToast(); toast.show({ message, action: { label: 'ביטול', onAction } })` */
export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast needs <ToastProvider> above it');
  return ctx;
}

const words = (n: React.ReactNode): number =>
  typeof n === 'string' || typeof n === 'number' ? String(n).trim().split(/\s+/).length
    : Array.isArray(n) ? n.reduce((s: number, c) => s + words(c), 0)
      : React.isValidElement(n) ? words((n.props as { children?: React.ReactNode }).children) : 0;

export const toastDuration = (t: ToastOptions) => t.duration ?? 5000 + Math.floor(words(t.message) / 10) * 1000;

/** One toast at a time (a new one replaces the old), at block-end above the tab bar or
 * composer (set --toast-offset on an ancestor). Hover or focus pauses the timer. */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toast, setToast] = useState<ToastState | null>(null);
  const seq = useRef(0);
  const show = useCallback((t: ToastOptions) => setToast({ ...t, key: ++seq.current }), []);
  const dismiss = useCallback(() => setToast(null), []);
  return (
    <ToastContext.Provider value={{ show, dismiss }}>
      {children}
      <div className="y-toast-region" role="status" aria-live="polite">
        {toast && <Toast key={toast.key} toast={toast} onDone={dismiss} />}
      </div>
    </ToastContext.Provider>
  );
}

function Toast({ toast, onDone }: { toast: ToastState; onDone: () => void }) {
  const [paused, setPaused] = useState(0); // hover and focus count separately
  const left = useRef(toastDuration(toast));
  useEffect(() => {
    if (paused) return;
    const start = Date.now();
    const t = setTimeout(onDone, left.current);
    return () => { clearTimeout(t); left.current -= Date.now() - start; };
  }, [paused, onDone]);
  const pause = () => setPaused((p) => p + 1), resume = () => setPaused((p) => Math.max(0, p - 1));
  return (
    <div className="y-toast" onPointerEnter={pause} onPointerLeave={resume} onFocus={pause} onBlur={resume}>
      <span className="y-toast__msg">{toast.message}</span>
      {toast.action && (
        <button type="button" className="y-toast__action" onClick={() => { onDone(); toast.action!.onAction(); }}>
          {toast.action.label}
        </button>
      )}
    </div>
  );
}

/** Empty or error state: one sentence plus one action (or who can act). For errors pass
 * tone="error" and put the ErrorReference disclosure in `children`. */
export function EmptyState({ icon, title, text, action, tone = 'empty', children, className }: {
  icon?: React.ReactNode;
  title?: React.ReactNode;
  text: React.ReactNode;
  action?: React.ReactNode;
  tone?: 'empty' | 'error';
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cx('y-empty', tone === 'error' && 'y-empty--error', className)} role={tone === 'error' ? 'alert' : undefined}>
      {icon && <span className="y-empty__icon" aria-hidden="true">{icon}</span>}
      {title && <h2 className="y-empty__title">{title}</h2>}
      <p className="y-empty__text">{text}</p>
      {action}
      {children}
    </div>
  );
}

/** Skeletons with the real geometry. No shimmer under reduced motion (CSS). */
export function Skeleton({ shape = 'line', className, style }: { shape?: 'line' | 'circle' | 'leaf' | 'block'; className?: string; style?: React.CSSProperties }) {
  return <span className={cx('y-skeleton', `y-skeleton--${shape}`, className)} style={style} aria-hidden="true" />;
}

/** `count` list-row skeletons plus, after 400ms, a spinner with a label for screen readers. */
export function SkeletonRows({ count = 4, label = 'טוען…', group }: { count?: number; label?: string; group?: boolean }) {
  return (
    <div className="y-skeleton-rows" aria-busy="true">
      {Array.from({ length: count }, (_, i) => (
        <div className="y-skeleton-row" key={i}>
          <Skeleton shape={group ? 'leaf' : 'circle'} />
          <span className="y-skeleton-row__lines">
            <Skeleton style={{ inlineSize: `${60 - (i % 3) * 12}%` }} />
            <Skeleton style={{ inlineSize: `${85 - (i % 2) * 20}%` }} />
          </span>
        </div>
      ))}
      <Spinner delay={400} label={label} className="y-skeleton-rows__spinner" />
    </div>
  );
}

