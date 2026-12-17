import React, { useRef, type RefObject } from 'react';
import { cx } from './Button';
import { Popover } from './Overlay';

export type MenuItem = {
  id: string;
  label: string;
  icon?: React.ReactNode;
  onSelect: () => void;
  /** Danger-coloured; always placed last, after a divider. */
  danger?: boolean;
  disabled?: boolean;
};

export type MenuProps = {
  open: boolean;
  onClose: () => void;
  anchor: RefObject<HTMLElement | null>;
  /** Accessible name of the menu (and the sheet title on phones). */
  label: string;
  items: MenuItem[];
  /** Extra content above the items, e.g. a reaction row. Its buttons with role="menuitem"
   * join the arrow-key order (before the items); focus still starts on the first item. */
  header?: React.ReactNode;
  prefer?: 'block-start' | 'block-end';
  className?: string;
};

/** Message and row menus: a popover clamped to the viewport, or a bottom sheet on phones.
 * Arrow keys move, Home/End jump, a letter selects by first letter, Enter/Space activate,
 * Escape or Tab close. The trigger should have aria-haspopup="menu" and aria-expanded. */
export function Menu({ open, onClose, anchor, label, items, header, prefer, className }: MenuProps) {
  const list = useRef<HTMLDivElement>(null), headerRef = useRef<HTMLDivElement>(null);
  const ordered = [...items.filter((i) => !i.danger), ...items.filter((i) => i.danger)];
  const firstDanger = ordered.findIndex((i) => i.danger);
  const enabled = '[role=menuitem]:not([aria-disabled=true])';
  const listItems = () => Array.from(list.current?.querySelectorAll<HTMLElement>(enabled) ?? []);
  const nodes = () => [...Array.from(headerRef.current?.querySelectorAll<HTMLElement>(enabled) ?? []), ...listItems()];
  const onKeyDown = (e: React.KeyboardEvent) => {
    const all = nodes();
    const at = all.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => { e.preventDefault(); all[(i + all.length) % all.length]?.focus(); };
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(all.length - 1);
    else if (e.key.length === 1 && /\S/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const k = e.key.toLocaleLowerCase();
      const order = [...all.slice(at + 1), ...all.slice(0, at + 1)];
      const hit = order.find((n) => (n.textContent ?? '').trim().toLocaleLowerCase().startsWith(k));
      if (hit) { e.preventDefault(); hit.focus(); }
    }
  };
  const first = { get current() { return listItems()[0] ?? null; } } as RefObject<HTMLElement | null>;
  return (
    <Popover open={open} onClose={onClose} anchor={anchor} label={label} kind="menu" prefer={prefer} className={cx('y-menu-pop', className)} initialFocus={first}>
      {header && <div ref={headerRef} style={{ display: 'contents' }} onKeyDown={onKeyDown}>{header}</div>}
      <div ref={list} role="menu" aria-label={label} className="y-menu" onKeyDown={onKeyDown}>
        {ordered.map((item, i) => (
          <React.Fragment key={item.id}>
            {i === firstDanger && i > 0 && <div role="separator" className="y-menu__sep" />}
            <button
              type="button"
              role="menuitem"
              tabIndex={-1}
              className={cx('y-menu__item', item.danger && 'is-danger')}
              aria-disabled={item.disabled || undefined}
              onClick={() => {
                if (item.disabled) return;
                onClose();
                item.onSelect();
              }}
            >
              {item.icon && <span className="y-menu__icon" aria-hidden="true">{item.icon}</span>}
              <span>{item.label}</span>
            </button>
          </React.Fragment>
        ))}
      </div>
    </Popover>
  );
}
