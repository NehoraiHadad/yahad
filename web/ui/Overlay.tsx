import React, { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { IconButton, cx } from './Button';
import { Checkbox } from './Field';
import { inheritContext, useCompact, useLayer, useUid } from './hooks';
import { placePopover } from './layers';

/* Dialog and Sheet use a native <dialog> opened with showModal(): it sits in the top layer
 * and makes the rest of the page inert (Safari 15.4+, Chrome 37+, so iPadOS 16 and older
 * Android tablets). The dialog element itself is the full-screen scrim, so no ::backdrop
 * styling is needed (older engines do not pass custom properties into ::backdrop).
 * Escape, the back button, Tab and focus return come from useLayer. */

type ModalProps = {
  onClose: () => void;
  labelledBy: string;
  describedBy?: string;
  role?: 'dialog' | 'alertdialog';
  className?: string;
  initialFocus?: RefObject<HTMLElement | null>;
  children: React.ReactNode;
  panelRef?: RefObject<HTMLDivElement | null>;
};

function Modal({ onClose, labelledBy, describedBy, role, className, initialFocus, children, panelRef }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const closed = useRef(false);
  const downOnScrim = useRef(false);
  const close = () => { if (!closed.current) { closed.current = true; onClose(); } };
  useLayoutEffect(() => {
    const d = ref.current!;
    if (!d.open) {
      try { d.showModal(); } catch { d.setAttribute('open', ''); }
    }
    return () => { if (d.open) d.close(); };
  }, []);
  useLayer({ open: true, onClose: close, ref, initialFocus });
  return (
    <dialog
      ref={ref}
      className={cx('y-modal', className)}
      role={role === 'alertdialog' ? 'alertdialog' : undefined}
      aria-modal="true"
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      // Escape normally never gets here (the layer stack takes it first); Android's back
      // gesture can. Either way the owner decides.
      onCancel={(e) => { e.preventDefault(); close(); }}
      onClose={close}
      onPointerDown={(e) => { downOnScrim.current = e.target === e.currentTarget; }}
      onClick={(e) => { if (downOnScrim.current && e.target === e.currentTarget) close(); }}
    >
      <div className="y-modal__panel" ref={panelRef}>{children}</div>
    </dialog>
  );
}

export type DialogProps = {
  open: boolean;
  onClose: () => void;
  /** A question ("למחוק את החשבון של תמר?"). */
  title: React.ReactNode;
  /** The consequences, ideally as a list. */
  children?: React.ReactNode;
  /** Buttons at inline-end: secondary first, then primary or danger-solid. */
  actions: React.ReactNode;
  /** role="alertdialog". Focus starts on the first action, which must be the safe one. */
  destructive?: boolean;
  /** For irreversible deletes: a checkbox ("הבנתי שזה סופי") that must be ticked before the
   * actions marked data-requires-ack work. */
  acknowledge?: { label: React.ReactNode; checked: boolean; onChange: (checked: boolean) => void };
  initialFocus?: RefObject<HTMLElement | null>;
  className?: string;
};

/** For decisions only: confirm or destroy. Centred, at most 420px. */
export function Dialog({ open, onClose, title, children, actions, destructive, acknowledge, initialFocus, className }: DialogProps) {
  const id = useUid('dialog');
  const actionsRef = useRef<HTMLDivElement>(null);
  const blocked = !!acknowledge && !acknowledge.checked;
  useLayoutEffect(() => {
    actionsRef.current?.querySelectorAll('[data-requires-ack]').forEach((b) =>
      blocked ? b.setAttribute('aria-disabled', 'true') : b.removeAttribute('aria-disabled'));
  });
  if (!open) return null;
  return (
    <Modal
      onClose={onClose}
      labelledBy={`${id}-t`}
      describedBy={children ? `${id}-b` : undefined}
      role={destructive ? 'alertdialog' : 'dialog'}
      className={cx('y-modal--dialog', className)}
      initialFocus={initialFocus ?? { get current() { return actionsRef.current?.querySelector('button') ?? null; } } as RefObject<HTMLElement | null>}
    >
      <h2 className="y-modal__title" id={`${id}-t`}>{title}</h2>
      {children && <div className="y-modal__body" id={`${id}-b`}>{children}</div>}
      {acknowledge && <Checkbox label={acknowledge.label} checked={acknowledge.checked} onChange={(e) => acknowledge.onChange(e.target.checked)} />}
      <div
        className="y-modal__actions"
        ref={actionsRef}
        onClickCapture={(e) => {
          if (blocked && (e.target as Element).closest('[data-requires-ack]')) { e.preventDefault(); e.stopPropagation(); }
        }}
      >
        {actions}
      </div>
    </Modal>
  );
}

export type SheetProps = {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  children: React.ReactNode;
  /** Sticky footer (the sheet's main action). */
  footer?: React.ReactNode;
  closeLabel?: string;
  /** Hide the visible header (a menu sheet keeps the title for screen readers only). */
  hideTitle?: boolean;
  initialFocus?: RefObject<HTMLElement | null>;
  className?: string;
};

/** Bottom sheet for compact widths, at most 85% of the viewport. Swipe down, the scrim,
 * Escape, back or the close button dismiss it. */
export function Sheet({ open, onClose, title, children, footer, closeLabel = 'סגירה', hideTitle, initialFocus, className }: SheetProps) {
  const id = useUid('sheet');
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<{ y: number; t: number } | null>(null);
  if (!open) return null;
  const onPointerDown = (e: React.PointerEvent) => {
    // Buttons in the header (close) keep their own click; capture would swallow it.
    if (e.button !== 0 || (e.target as Element).closest('button, a, input')) return;
    drag.current = { y: e.clientY, t: performance.now() };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.current || !panel.current) return;
    const dy = Math.max(0, e.clientY - drag.current.y);
    panel.current.style.transform = `translateY(${dy}px)`;
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (!drag.current || !panel.current) return;
    const dy = e.clientY - drag.current.y, v = dy / Math.max(1, performance.now() - drag.current.t);
    drag.current = null;
    panel.current.style.transform = '';
    if (dy > 96 || (dy > 24 && v > 0.6)) onClose();
  };
  return (
    <Modal onClose={onClose} labelledBy={`${id}-t`} className={cx('y-modal--sheet', className)} initialFocus={initialFocus} panelRef={panel}>
      <div className="y-sheet__drag" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
        <div className="y-sheet__grab" aria-hidden="true" />
        <div className={cx('y-sheet__head', hideTitle && 'sr-only')}>
          <h2 className="y-sheet__title" id={`${id}-t`}>{title}</h2>
          {!hideTitle && (
            <IconButton label={closeLabel} onClick={onClose}>
              <X aria-hidden />
            </IconButton>
          )}
        </div>
      </div>
      <div className="y-sheet__body">{children}</div>
      {footer && <div className="y-sheet__footer">{footer}</div>}
    </Modal>
  );
}

export type PopoverProps = {
  open: boolean;
  onClose: () => void;
  /** The trigger: the popover opens next to it. */
  anchor: RefObject<HTMLElement | null>;
  /** Accessible name; also the sheet title on compact widths. */
  label: string;
  children: React.ReactNode;
  /** 'dialog' traps focus; 'menu' closes on Tab (used by Menu). */
  kind?: 'dialog' | 'menu';
  prefer?: 'block-start' | 'block-end';
  className?: string;
  /** Below 600px wide a popover becomes a bottom sheet. Default true. */
  sheetOnCompact?: boolean;
  initialFocus?: RefObject<HTMLElement | null>;
};

/** Anchored popover, clamped to the viewport (§3 Menu / popover); a sheet on phones. */
export function Popover(props: PopoverProps) {
  const compact = useCompact();
  if (!props.open) return null;
  if (compact && props.sheetOnCompact !== false)
    return (
      <Sheet open onClose={props.onClose} title={props.label} hideTitle={props.kind === 'menu'} initialFocus={props.initialFocus} className={props.className}>
        {props.children}
      </Sheet>
    );
  return <AnchoredPopover {...props} />;
}

function AnchoredPopover({ onClose, anchor, label, children, kind = 'dialog', prefer = 'block-start', className, initialFocus }: PopoverProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [host] = useState(() => {
    const el = document.createElement('div');
    el.className = 'y-popover-host';
    return el;
  });
  const [pos, setPos] = useState<ReturnType<typeof placePopover> | null>(null);
  useLayoutEffect(() => {
    inheritContext(anchor.current, host);
    document.body.appendChild(host);
    return () => host.remove();
  }, [host, anchor]);
  useLayoutEffect(() => {
    const place = () => {
      const a = anchor.current, el = ref.current;
      if (!a || !el) return;
      const dir = (getComputedStyle(a).direction === 'ltr' ? 'ltr' : 'rtl') as 'ltr' | 'rtl';
      const vp = window.visualViewport;
      const viewport = { inline: vp?.width ?? window.innerWidth, block: vp?.height ?? window.innerHeight };
      setPos(placePopover(a.getBoundingClientRect(), { inline: el.offsetWidth, block: el.scrollHeight }, viewport, dir, { prefer }));
    };
    place();
    window.addEventListener('resize', place);
    window.visualViewport?.addEventListener('resize', place);
    // Scrolling the page moves the anchor: follow it (capture catches scrolling containers).
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [anchor, prefer]);
  useLayer({ open: true, onClose, ref, initialFocus, history: false, trap: kind !== 'menu' });
  // A press outside closes it (the trigger toggles it itself).
  useLayoutEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor.current?.contains(t)) return;
      onClose();
    };
    document.addEventListener('pointerdown', down, true);
    return () => document.removeEventListener('pointerdown', down, true);
  }, [anchor, onClose]);
  return createPortal(
    <div
      ref={ref}
      className={cx('y-popover', className)}
      role={kind === 'menu' ? undefined : 'dialog'}
      aria-label={kind === 'menu' ? undefined : label}
      style={{
        insetInlineStart: pos?.inlineStart ?? 0,
        insetBlockStart: pos?.blockStart ?? 0,
        maxBlockSize: pos?.maxBlockSize,
        // Placed by a layout effect before the first paint, so it is never seen unplaced. It must not
        // be hidden meanwhile: a hidden popover cannot take focus, and a key pressed in that frame
        // (Tab, which closes a menu) would go to the trigger instead. Hidden only with no anchor.
        visibility: pos || anchor.current ? undefined : 'hidden',
        // Springs out of the side that faces the trigger.
        ['--pop-origin' as string]: pos?.side === 'block-end' ? '50% 0%' : '50% 100%',
      }}
    >
      {children}
    </div>,
    host,
  );
}
