/** The stack of open layers (dialog, sheet, menu, popover, viewer). Only the top one
 * reacts to Escape and to the browser back button (docs/DESIGN.md §5.1). */

type Layer = { id: number; close: () => void; history: boolean };
const stack: Layer[] = [];
const STATE_KEY = 'yahadLayer', POSITION_KEY = 'yahadAt';
// Ids grow across reloads too: an entry left in history by an earlier page load is always
// older than a layer opened now.
let nextId = Date.now();

// Closing a layer takes its entry back with history.back(), which lands later. Until then
// every history write waits, so the traversal cannot undo it.
let ownPops = 0;
let waiting: (() => void)[] = [];
const whenSettled = (write: () => void) => { if (ownPops) waiting.push(write); else write(); };
const entryLayer = () => (window.history.state as Record<string, unknown> | null)?.[STATE_KEY];

// Each entry holds its position, which tells the back button from the forward button. The last
// position is kept for the tab: a reload keeps the entries ahead but not this page's memory.
const position = () => Number((window.history.state as Record<string, unknown> | null)?.[POSITION_KEY]) || 0;
const tab = () => { try { return window.sessionStorage ?? null; } catch { return null; } };
let here = 0, last = 0;
function push(state: Record<string, unknown>, url?: string | URL | null) {
  here = last = position() + 1;
  window.history.pushState({ ...state, [POSITION_KEY]: here }, '', url);
  try { tab()?.setItem(POSITION_KEY, String(last)); } catch { /* Only a reload would miss it. */ }
}
/** Notes where a traversal landed; true when it went forward. */
function landed() {
  const forward = position() > here;
  here = position();
  return forward;
}

/** On an entry whose layer has already closed (two that closed together, or one left by a
 * reload), goes one further the same way, so neither button stops there. Nothing is ahead of
 * the last entry, so there it goes back. */
function skipDeadEntry(forward: boolean) {
  const id = entryLayer();
  if (id === undefined || stack.some((l) => l.id === id)) return false;
  ownPops++;
  if (forward && here < last) window.history.forward(); else window.history.back();
  return true;
}

/** The history the app's routes write to. Plain pushState would copy an open layer's mark
 * to the new page, and closing that layer would then go back from it. Here a new page takes
 * the place of the open layer's entry, so closing the layer leaves the page alone. */
export const appHistory: Pick<History, 'state' | 'pushState' | 'replaceState'> = {
  get state() { return window.history.state; },
  pushState(state, _unused, url) {
    whenSettled(() => {
      const layer = stack.find((l) => l.id === entryLayer());
      const next = { ...state, [STATE_KEY]: undefined };
      if (!layer) { push(next, url); return; }
      layer.history = false;
      window.history.replaceState({ ...next, [POSITION_KEY]: position() }, '', url);
    });
  },
  replaceState(state, unused, url) {
    whenSettled(() => window.history.replaceState({ ...state, [STATE_KEY]: entryLayer(), [POSITION_KEY]: position() }, unused, url));
  },
};

// Browsers call the window's popstate listeners in the order they were added (capture makes
// no difference there), so this one is added on import, before any component's effect.
function install() {
  here = position();
  last = Math.max(here, Number(tab()?.getItem(POSITION_KEY)) || 0);
  // Capture, so a layer closes before anything under it (a composer, a list) sees the key.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !stack.length) return;
    e.preventDefault();
    e.stopPropagation();
    stack[stack.length - 1].close();
  }, true);
  window.addEventListener('popstate', (e) => {
    if (ownPops > 0) {
      // Not navigation: the app's own popstate listeners (routes, error messages) must not see it.
      e.stopImmediatePropagation();
      const forward = landed();
      if (--ownPops === 0 && !skipDeadEntry(forward)) for (const write of waiting.splice(0)) whenSettled(write);
      return;
    }
    const forward = landed();
    // Close every history-backed layer newer than the entry we are back on.
    const at = Number((e.state as Record<string, unknown> | null)?.[STATE_KEY]) || 0;
    for (let i = stack.length - 1; i >= 0; i--) {
      const l = stack[i];
      if (!l.history || l.id <= at) break;
      l.history = false; // Its entry is already gone.
      l.close();
    }
    skipDeadEntry(forward);
  });
}
if (typeof window !== 'undefined') install();

/** Registers an open layer; returns its id. `history` adds a back-button entry. */
export function openLayer(close: () => void, history = true): number {
  const layer: Layer = { id: nextId++, close, history };
  stack.push(layer);
  if (history) whenSettled(() => {
    if (stack.includes(layer)) push({ ...window.history.state, [STATE_KEY]: layer.id });
  });
  return layer.id;
}

/** Removes a layer that closed (by any means); takes its history entry back if still there. */
export function closeLayer(id: number) {
  const i = stack.findIndex((l) => l.id === id);
  if (i < 0) return;
  const [layer] = stack.splice(i, 1);
  if (layer.history && entryLayer() === id) {
    ownPops++;
    window.history.back();
  }
}

export const isTopLayer = (id: number) => stack.length > 0 && stack[stack.length - 1].id === id;
export const openLayerCount = () => stack.length;

export const FOCUSABLE =
  'a[href],button:not(:disabled),input:not(:disabled):not([type=hidden]),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex="-1"]),[contenteditable="true"]';

export function focusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.closest('[inert]') && (el.offsetParent !== null || el === document.activeElement),
  );
}

/** Keeps Tab inside `root`. Returns true when it moved focus. */
export function trapTab(e: KeyboardEvent, root: HTMLElement): boolean {
  if (e.key !== 'Tab') return false;
  const items = focusables(root);
  const first = items[0] ?? root, last = items[items.length - 1] ?? root;
  const active = document.activeElement as HTMLElement | null;
  if (!active || !root.contains(active) || (e.shiftKey ? active === first : active === last)) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
    return true;
  }
  return false;
}

export type Box = { top: number; bottom: number; left: number; right: number };
export type Placement = { inlineStart: number; blockStart: number; maxBlockSize: number; side: 'block-start' | 'block-end' };

/**
 * Places a popover of `size` next to `anchor` (both in viewport pixels). It prefers
 * block-start (above), flips to block-end, aligns with the anchor's inline-start edge and
 * shifts along the inline axis, and always stays `margin` inside the viewport. The result
 * is logical (distance from the inline-start and block-start edges of the viewport), so it
 * is applied with inset-inline-start / inset-block-start and needs no RTL branch.
 */
export function placePopover(
  anchor: Box,
  size: { inline: number; block: number },
  viewport: { inline: number; block: number },
  dir: 'rtl' | 'ltr',
  { gap = 8, margin = 8, prefer = 'block-start' as 'block-start' | 'block-end' } = {},
): Placement {
  const aStart = dir === 'rtl' ? viewport.inline - anchor.right : anchor.left;
  const above = anchor.top - gap - margin, below = viewport.block - anchor.bottom - gap - margin;
  const fitsAbove = size.block <= above, fitsBelow = size.block <= below;
  const side = prefer === 'block-start'
    ? (fitsAbove || (!fitsBelow && above >= below) ? 'block-start' : 'block-end')
    : (fitsBelow || (!fitsAbove && below >= above) ? 'block-end' : 'block-start');
  const room = Math.max(0, side === 'block-start' ? above : below);
  const block = Math.min(size.block, room);
  const blockStart = side === 'block-start' ? anchor.top - gap - block : anchor.bottom + gap;
  const maxInline = viewport.inline - margin - size.inline;
  const inlineStart = Math.max(margin, Math.min(aStart, maxInline));
  return { inlineStart, blockStart: Math.max(margin, blockStart), maxBlockSize: room, side };
}
