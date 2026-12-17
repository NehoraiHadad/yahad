import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { closeLayer, focusables, openLayer, trapTab } from './layers';

/** Widths below this use sheets instead of popovers (docs/DESIGN.md §2.4 `compact`). */
export const COMPACT_QUERY = '(max-width: 599.98px)';

export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = matchMedia(query);
      m.addEventListener?.('change', cb);
      return () => m.removeEventListener?.('change', cb);
    },
    () => matchMedia(query).matches,
    () => false,
  );
}
export const useCompact = () => useMediaQuery(COMPACT_QUERY);

let uid = 0;
/** Stable id for aria wiring (React 18's useId would also do; this keeps ids readable in tests). */
export function useUid(prefix = 'y'): string {
  const ref = useRef<string>('');
  if (!ref.current) ref.current = `${prefix}-${++uid}`;
  return ref.current;
}

export type LayerOptions = {
  open: boolean;
  onClose: () => void;
  ref: RefObject<HTMLElement | null>;
  /** Element to focus first; otherwise [data-autofocus], then the first focusable, then the container. */
  initialFocus?: RefObject<HTMLElement | null>;
  /** Add a back-button entry (sheets, dialogs, viewers). Default true. */
  history?: boolean;
  /** Keep Tab inside. Menus pass false and close on Tab instead. Default true. */
  trap?: boolean;
};

/**
 * The behaviour every layer shares: registers in the layer stack (Escape and back close
 * the top one), moves focus in, traps Tab, and returns focus to the opener on close.
 */
export function useLayer({ open, onClose, ref, initialFocus, history = true, trap = true }: LayerOptions) {
  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const id = openLayer(() => close.current(), history);
    const root = ref.current;
    // The first call always runs: showModal() has already focused the first control, which
    // may not be the one we want (the safe action). The retry only rescues lost focus.
    const focusFirst = (retry = false) => {
      if (!root || (retry && root.contains(document.activeElement))) return;
      const target = initialFocus?.current ?? root.querySelector<HTMLElement>('[data-autofocus]') ?? focusables(root)[0] ?? root;
      if (target === root && !root.hasAttribute('tabindex')) root.tabIndex = -1;
      target.focus({ preventScroll: true });
    };
    focusFirst();
    // Content that renders a frame later (a portal measured first) still gets focus.
    const raf = requestAnimationFrame(() => focusFirst(true));
    const onKey = (e: KeyboardEvent) => {
      if (!root) return;
      if (trap) trapTab(e, root);
      else if (e.key === 'Tab') close.current();
    };
    root?.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(raf);
      root?.removeEventListener('keydown', onKey);
      closeLayer(id);
      // After React commits the close, so the opener is not disabled or hidden any more.
      queueMicrotask(() => {
        if (opener?.isConnected && opener !== document.body && !opener.closest('[inert]')) opener.focus({ preventScroll: true });
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
}

/** Copies the scheme, theme and direction that apply at `from` onto `to` (for portals). */
export function inheritContext(from: Element | null, to: HTMLElement) {
  const theme = from?.closest('[data-theme]')?.getAttribute('data-theme');
  const scheme = from?.closest('[data-scheme]')?.getAttribute('data-scheme');
  const dir = from?.closest('[dir]')?.getAttribute('dir') ?? document.documentElement.dir;
  if (theme) to.setAttribute('data-theme', theme);
  if (scheme) to.setAttribute('data-scheme', scheme);
  to.setAttribute('dir', dir || 'rtl');
}

/** True once `ms` have passed while `active` stays true (spinners only after 400ms). */
export function useDelayed(active: boolean, ms: number) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!active) { setShown(false); return; }
    const t = setTimeout(() => setShown(true), ms);
    return () => clearTimeout(t);
  }, [active, ms]);
  return shown;
}
