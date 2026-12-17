import React from 'react';
import { cx } from './Button';
import { useUid } from './hooks';

export type SwitchProps = {
  label: React.ReactNode;
  /** The consequence, under the label. */
  description?: React.ReactNode;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  /** Inline error under the row (after a failed save the caller flips `checked` back). */
  error?: React.ReactNode;
  /** While a save is in flight. */
  busy?: boolean;
  className?: string;
};

/** 52×32 switch; the whole row is the control. It applies at once. */
export function Switch({ label, description, checked, onChange, disabled, error, busy, className }: SwitchProps) {
  const id = useUid('switch');
  const describedBy = [description && `${id}-d`, error && `${id}-e`].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cx('y-switch-row', className)}>
      <button
        type="button"
        role="switch"
        className="y-switch-row__button"
        aria-checked={checked}
        aria-disabled={disabled || undefined}
        aria-busy={busy || undefined}
        aria-labelledby={`${id}-l`}
        aria-describedby={describedBy}
        onClick={() => !disabled && !busy && onChange(!checked)}
      >
        <span className="y-switch-row__text">
          <span className="y-switch-row__label" id={`${id}-l`}>{label}</span>
          {description && <span className="y-switch-row__desc" id={`${id}-d`}>{description}</span>}
        </span>
        <span className="y-switch" aria-hidden="true" />
      </button>
      {error && <p className="y-switch-row__error" id={`${id}-e`} role="alert">{error}</p>}
    </div>
  );
}
