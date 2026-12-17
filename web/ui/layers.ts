/** The stack of open layers (dialog, sheet, menu, popover, viewer). Only the top one
 * reacts to Escape and to the browser back button (docs/DESIGN.md §5.1). */

type Layer = { id: number; close: () => void; history: boolean };
const stack: Layer[] = [];
let nextId = 1;
let ignorePops = 0;
// Layers opened while our own history.back() is still on its way push their entry after it lands.
let deferred: Layer[] = [];
const pushEntry = (l: Layer) =>
  window.history.pushState({ ...(window.history.state ?? {}), [STATE_KEY]: l.id }, '');
let installed = false;
const STATE_KEY = 'yahadLayer';

function install() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  // Capture, so a layer closes before anything under it (a composer, a list) sees the key.
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !stack.length) return;
    e.preventDefault();
    e.stopPropagation();
    stack[stack.length - 1].close();
  }, true);
  window.addEventListener('popstate', (e) => {
    if (ignorePops > 0) {
      if (--ignorePops === 0) { for (const l of deferred) if (stack.includes(l)) pushEntry(l); deferred = []; }
      return;
    }
    // Close every history-backed layer newer than the entry we are back on.
    const at = Number((e.state as Record<string, unknown> | null)?.[STATE_KEY]) || 0;
    for (let i = stack.length - 1; i >= 0; i--) {
      const l = stack[i];
      if (!l.history || l.id <= at) break;
      l.history = false; // Its entry is already gone.
      l.close();
    }
  });
}

/** Registers an open layer; returns its id. `history` adds a back-button entry. */
export function openLayer(close: () => void, history = true): number {
  install();
  const layer: Layer = { id: nextId++, close, history };
  stack.push(layer);
  if (history) { if (ignorePops > 0) deferred.push(layer); else pushEntry(layer); }
  return layer.id;
}

/** Removes a layer that closed (by any means); takes its history entry back if still there. */
export function closeLayer(id: number) {
  const i = stack.findIndex((l) => l.id === id);
  if (i < 0) return;
  const [layer] = stack.splice(i, 1);
  if (layer.history && (window.history.state as Record<string, unknown> | null)?.[STATE_KEY] === id) {
    ignorePops++;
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
