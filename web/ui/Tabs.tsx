import React, { useRef } from 'react';
import { cx } from './Button';

/** Arrow keys follow the reading direction: in RTL, ArrowLeft goes to the next item. */
function arrowStep(e: React.KeyboardEvent, el: HTMLElement): number {
  const rtl = getComputedStyle(el).direction === 'rtl';
  if (e.key === 'ArrowRight') return rtl ? -1 : 1;
  if (e.key === 'ArrowLeft') return rtl ? 1 : -1;
  return 0;
}

function roving<T extends { id: string; disabled?: boolean }>(
  e: React.KeyboardEvent<HTMLElement>, items: T[], value: string, select: (id: string) => void,
) {
  const enabled = items.filter((i) => !i.disabled);
  const at = enabled.findIndex((i) => i.id === value);
  let next = -1;
  const step = arrowStep(e, e.currentTarget);
  if (step) next = (at + step + enabled.length) % enabled.length;
  else if (e.key === 'Home') next = 0;
  else if (e.key === 'End') next = enabled.length - 1;
  if (next < 0) return;
  e.preventDefault();
  select(enabled[next].id);
  const target = e.currentTarget.querySelector<HTMLElement>(`[data-id="${CSS.escape(enabled[next].id)}"]`);
  target?.focus();
  target?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
}

export type TabItem = { id: string; label: React.ReactNode; badge?: React.ReactNode; disabled?: boolean };

export type TabsProps = {
  /** Accessible name of the tab list. */
  label: string;
  items: TabItem[];
  value: string;
  onChange: (id: string) => void;
  /** Prefix for tab and panel ids; TabPanel takes the same one. */
  idPrefix: string;
  className?: string;
};

/** 48px tabs with an accent underline. They scroll, never wrap. Keep the value in the URL. */
export function Tabs({ label, items, value, onChange, idPrefix, className }: TabsProps) {
  return (
    <div role="tablist" aria-label={label} className={cx('y-tabs', className)} onKeyDown={(e) => roving(e, items, value, onChange)}>
      {items.map((t) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          data-id={t.id}
          id={`${idPrefix}-tab-${t.id}`}
          aria-controls={`${idPrefix}-panel-${t.id}`}
          aria-selected={t.id === value}
          aria-disabled={t.disabled || undefined}
          tabIndex={t.id === value ? 0 : -1}
          className="y-tabs__tab"
          onClick={() => !t.disabled && onChange(t.id)}
        >
          <span>{t.label}</span>
          {t.badge}
        </button>
      ))}
    </div>
  );
}

export function TabPanel({ idPrefix, id, children, className }: { idPrefix: string; id: string; children: React.ReactNode; className?: string }) {
  return (
    <div role="tabpanel" id={`${idPrefix}-panel-${id}`} aria-labelledby={`${idPrefix}-tab-${id}`} tabIndex={0} className={cx('y-tabpanel', className)}>
      {children}
    </div>
  );
}

export type SegmentedControlProps = {
  label: string;
  options: { id: string; label: React.ReactNode; disabled?: boolean }[];
  value: string;
  onChange: (id: string) => void;
  className?: string;
};

/** A small single-choice group (Groups / Private; Light / Dark / System). A radiogroup. */
export function SegmentedControl({ label, options, value, onChange, className }: SegmentedControlProps) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div ref={ref} role="radiogroup" aria-label={label} className={cx('y-segmented', className)}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          const enabled = options.filter((o) => !o.disabled), at = enabled.findIndex((o) => o.id === value);
          const next = enabled[(at + (e.key === 'ArrowDown' ? 1 : -1) + enabled.length) % enabled.length];
          e.preventDefault();
          onChange(next.id);
          ref.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(next.id)}"]`)?.focus();
          return;
        }
        roving(e, options, value, onChange);
      }}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          data-id={o.id}
          aria-checked={o.id === value}
          aria-disabled={o.disabled || undefined}
          tabIndex={o.id === value ? 0 : -1}
          className="y-segmented__option"
          onClick={() => !o.disabled && onChange(o.id)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
