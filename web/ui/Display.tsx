import React from 'react';
import { cx } from './Button';

/** Tint 1–4 from a stable hash of the chat id. */
export function avatarTint(id: string): 1 | 2 | 3 | 4 {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return ((h % 4) + 1) as 1 | 2 | 3 | 4;
}

const initial = (name: string) => Array.from(name.trim())[0]?.toLocaleUpperCase() ?? '?';

export type AvatarProps = {
  name: string;
  /** The shape is information: a group is a leaf, a person is a circle. */
  kind: 'group' | 'person';
  /** Picks the tint; defaults to the name. */
  id?: string;
  src?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
};

/** Decorative by default (the row or title carries the name). */
export function Avatar({ name, kind, id, src, size = 'md', className }: AvatarProps) {
  return (
    <span className={cx('y-avatar', `y-avatar--${kind}`, `y-avatar--${size}`, `y-avatar--t${avatarTint(id ?? name)}`, className)} aria-hidden="true">
      {src ? <img src={src} alt="" /> : initial(name)}
    </span>
  );
}

/** Count or short label. `label` is the accessible text ("3 הודעות שלא נקראו"). */
export function Badge({ children, tone = 'accent', label, className }: {
  children: React.ReactNode;
  tone?: 'accent' | 'alert' | 'warning' | 'neutral';
  label?: string;
  className?: string;
}) {
  return (
    <span className={cx('y-badge', `y-badge--${tone}`, className)} aria-label={label} role={label ? 'img' : undefined}>
      {children}
    </span>
  );
}

/** Used versus limit. Turns warning at `warnAt` (85% by default); `valueText` is spoken. */
export function Meter({ value, max, label, valueText, warnAt = 0.85, className }: {
  value: number;
  max: number;
  label: string;
  valueText?: string;
  warnAt?: number;
  className?: string;
}) {
  const ratio = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  return (
    <div
      className={cx('y-meter', ratio >= warnAt && 'is-warning', className)}
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.min(value, max)}
      aria-valuetext={valueText}
    >
      <span className="y-meter__fill" style={{ '--meter': ratio } as React.CSSProperties} />
    </div>
  );
}

export type ListRowProps = Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'title'> & {
  avatar?: React.ReactNode;
  title: React.ReactNode;
  /** Time or other short meta at inline-end of line 1. Accent and 600 when `unread`. */
  meta?: React.ReactNode;
  /** Line 2 (preview). */
  secondary?: React.ReactNode;
  /** Badge at inline-end of line 2. */
  badge?: React.ReactNode;
  selected?: boolean;
  unread?: boolean;
  /** Whole-row accessible name: include the unread count and full time. */
  'aria-label'?: string;
  /** Trailing control outside the button (a switch, a more button). */
  trailing?: React.ReactNode;
};

/** A 72px row that is one button (aria-current when selected). */
export function ListRow({ avatar, title, meta, secondary, badge, selected, unread, trailing, className, type = 'button', ...rest }: ListRowProps) {
  return (
    <div className={cx('y-row', selected && 'is-selected', unread && 'is-unread', className)}>
      <button type={type} className="y-row__button" aria-current={selected || undefined} {...rest}>
        {avatar}
        <span className="y-row__lines">
          <span className="y-row__line1">
            <span className="y-row__title">{title}</span>
            {meta && <span className="y-row__meta">{meta}</span>}
          </span>
          {(secondary || badge) && (
            <span className="y-row__line2">
              <span className="y-row__secondary">{secondary}</span>
              {badge}
            </span>
          )}
        </span>
      </button>
      {trailing && <span className="y-row__trailing">{trailing}</span>}
    </div>
  );
}
