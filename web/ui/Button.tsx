import React, { forwardRef } from 'react';
import { useDelayed } from './hooks';

const cx = (...c: unknown[]) => c.filter(Boolean).join(' ');
export { cx };

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger' | 'danger-solid';

type NativeButton = Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'disabled'>;

export type ButtonProps = NativeButton & {
  variant?: ButtonVariant;
  /** 44px, or 52px for sign-in and a sheet's main action. */
  size?: 'md' | 'lg';
  block?: boolean;
  /** Keeps the width, shows a spinner, announces the label and ignores clicks. */
  loading?: boolean;
  /** aria-disabled: still focusable (so a hint can explain why) but clicks do nothing. */
  disabled?: boolean;
  /** Icon before the label (inline-start). Mark directional icons with className="flip". */
  icon?: React.ReactNode;
};

/** Blocks the click (and form submit) of an aria-disabled or loading button. */
function guard(blocked: boolean | undefined, onClick: ButtonProps['onClick']) {
  return (e: React.MouseEvent<HTMLButtonElement>) => {
    if (blocked) { e.preventDefault(); e.stopPropagation(); return; }
    onClick?.(e);
  };
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', block, loading, disabled, icon, className, children, onClick, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cx('y-btn', `y-btn--${variant}`, size === 'lg' && 'y-btn--lg', block && 'y-btn--block', loading && 'is-loading', className)}
      aria-disabled={disabled || loading || undefined}
      aria-busy={loading || undefined}
      onClick={guard(disabled || loading, onClick)}
      {...rest}
    >
      {icon && <span className="y-btn__icon" aria-hidden="true">{icon}</span>}
      <span className="y-btn__label">{children}</span>
      {loading && <Spinner className="y-btn__spinner" />}
    </button>
  );
});

export type IconButtonProps = NativeButton & {
  /** Required: the accessible name (also the tooltip). */
  label: string;
  /** `filled` (48px, accent) is for send and record only. */
  variant?: 'standard' | 'filled';
  disabled?: boolean;
  /** For toggles; sets aria-pressed. */
  pressed?: boolean;
  children: React.ReactNode;
};

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(function IconButton(
  { label, variant = 'standard', disabled, pressed, className, children, onClick, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cx('y-icon-btn', variant === 'filled' && 'y-icon-btn--filled', className)}
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      aria-disabled={disabled || undefined}
      onClick={guard(disabled, onClick)}
      {...rest}
    >
      {children}
    </button>
  );
});

/** 16px spinner. `delay` hides it until loading has taken that long (400ms in lists). */
export function Spinner({ className, delay = 0, label }: { className?: string; delay?: number; label?: string }) {
  const shown = useDelayed(true, delay);
  if (delay && !shown) return null;
  return (
    <span className={cx('y-spinner', className)} role={label ? 'status' : undefined} aria-label={label} aria-hidden={label ? undefined : true} />
  );
}
