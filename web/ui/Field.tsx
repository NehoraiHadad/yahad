import React, { forwardRef, useState } from 'react';
import { Eye, EyeOff, Search, X, XCircle } from 'lucide-react';
import { IconButton, cx } from './Button';
import { useUid } from './hooks';

type InputProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'>;

export type FieldProps = InputProps & {
  label: React.ReactNode;
  /** Shown under the field in ink-2, linked with aria-describedby. */
  hint?: React.ReactNode;
  /** Says what to do. The caller shows it after blur or submit, never while typing. */
  error?: React.ReactNode;
  /** Content at inline-end inside the control (a unit, a button). */
  end?: React.ReactNode;
  /** Labels for the password toggle (Hebrew defaults). */
  showLabel?: string;
  hideLabel?: string;
};

/** Label above, 48px control, hint or error below. `type="password"` gets a show/hide
 * button; `type="tel"` is always LTR. */
export const Field = forwardRef<HTMLInputElement, FieldProps>(function Field(
  { label, hint, error, end, id, type = 'text', dir, inputMode, className, showLabel = 'הצגת הסיסמה', hideLabel = 'הסתרת הסיסמה', ...rest },
  ref,
) {
  const auto = useUid('field');
  const inputId = id ?? auto;
  const [reveal, setReveal] = useState(false);
  const message = error ?? hint;
  const described = [message && `${inputId}-hint`, rest['aria-describedby']].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cx('y-field', error && 'is-invalid', className)}>
      <label className="y-field__label" htmlFor={inputId}>{label}</label>
      <div className="y-field__control">
        <input
          ref={ref}
          id={inputId}
          type={type === 'password' && reveal ? 'text' : type}
          {...rest}
          dir={type === 'tel' ? 'ltr' : dir}
          inputMode={type === 'tel' ? 'tel' : inputMode}
          aria-invalid={error ? true : rest['aria-invalid']}
          aria-describedby={described}
        />
        {type === 'password' && (
          <IconButton label={reveal ? hideLabel : showLabel} pressed={reveal} onClick={() => setReveal(!reveal)}>
            {reveal ? <EyeOff aria-hidden /> : <Eye aria-hidden />}
          </IconButton>
        )}
        {end}
      </div>
      {message && (
        <p className="y-field__hint" id={`${inputId}-hint`}>
          {error && <XCircle size={18} aria-hidden />}
          <span>{message}</span>
        </p>
      )}
    </div>
  );
});

export type SearchFieldProps = Omit<InputProps, 'onChange' | 'value'> & {
  /** Accessible name (there is no visible label). */
  label: string;
  value: string;
  onChange: (value: string) => void;
  clearLabel?: string;
};

/** The one search style: a sunken pill with the icon at inline-start and a clear button once there is text. */
export const SearchField = forwardRef<HTMLInputElement, SearchFieldProps>(function SearchField(
  { label, value, onChange, clearLabel = 'ניקוי החיפוש', className, ...rest },
  ref,
) {
  return (
    <div className={cx('y-search', className)} role="search">
      <Search size={20} aria-hidden />
      <input ref={ref} type="search" aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} {...rest} />
      {value && (
        <IconButton label={clearLabel} onClick={() => onChange('')}>
          <X size={20} aria-hidden />
        </IconButton>
      )}
    </div>
  );
});

export type CheckboxProps = Omit<InputProps, 'type'> & { label: React.ReactNode; description?: React.ReactNode };

/** 24px box. Only for "I understand" acknowledgements and multi-select. */
export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { label, description, className, id, ...rest },
  ref,
) {
  const auto = useUid('check');
  const inputId = id ?? auto;
  return (
    <label className={cx('y-check', className)} htmlFor={inputId}>
      <input ref={ref} id={inputId} type="checkbox" aria-describedby={description ? `${inputId}-d` : undefined} {...rest} />
      <span className="y-check__text">
        <span>{label}</span>
        {description && <span className="y-check__desc" id={`${inputId}-d`}>{description}</span>}
      </span>
    </label>
  );
});
