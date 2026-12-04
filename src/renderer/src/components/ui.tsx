import { useEffect, useId, useRef, type ReactNode, type RefObject } from 'react';
import { Minus, Plus, X } from 'lucide-react';
import { formatINR, type Paise } from '@shared/money';
import { PAYMENT_MODE_LABEL, PAYMENT_MODES, type PaymentMode } from '@shared/types';

export function inr(paise: Paise): string {
  return formatINR(paise, { symbol: true, decimals: paise % 100 !== 0 });
}

export function Money({ paise, className }: { paise: Paise; className?: string }) {
  return <span className={`num ${className ?? ''}`}>{inr(paise)}</span>;
}

interface FieldProps {
  label: string;
  hint?: string;
  error?: string;
  children: (props: {
    id: string;
    'aria-describedby'?: string;
    'aria-invalid'?: boolean;
  }) => ReactNode;
}

/** A label above its control, with a hint or an error message next to the field. */
export function Field({ label, hint, error, children }: FieldProps) {
  const id = useId();
  const msgId = `${id}-msg`;
  const message = error || hint;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children({
        id,
        'aria-describedby': message ? msgId : undefined,
        'aria-invalid': error ? true : undefined,
      })}
      {message && (
        <span id={msgId} className={error ? 'err' : 'hint'}>
          {message}
        </span>
      )}
    </div>
  );
}

interface MoneyInputProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  'aria-describedby'?: string;
  'aria-invalid'?: boolean;
  autoFocus?: boolean;
}

export function MoneyInput({ value, onChange, ...rest }: MoneyInputProps) {
  return (
    <div className="money-input">
      <span aria-hidden="true">₹</span>
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onFocus={(e) => e.target.select()}
        {...rest}
      />
    </div>
  );
}

interface StepperProps {
  value: number;
  onChange: (value: number) => void;
  label: string;
  min?: number;
  max?: number;
}

export function Stepper({ value, onChange, label, min = 0, max = 999 }: StepperProps) {
  return (
    <div className="stepper" role="group" aria-label={`Quantity of ${label}`}>
      <button
        type="button"
        aria-label={`One less ${label}`}
        disabled={value <= min}
        onClick={() => onChange(value - 1)}
      >
        <Minus size={20} aria-hidden="true" />
      </button>
      <output aria-live="polite">{value}</output>
      <button
        type="button"
        aria-label={`One more ${label}`}
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
      >
        <Plus size={20} aria-hidden="true" />
      </button>
    </div>
  );
}

export function ModeChooser({
  value,
  onChange,
  legend = 'Payment mode',
}: {
  value: PaymentMode;
  onChange: (m: PaymentMode) => void;
  legend?: string;
}) {
  const name = useId();
  return (
    <div className="field">
      <span className="label" id={`${name}-l`}>
        {legend}
      </span>
      <div className="segmented" role="radiogroup" aria-labelledby={`${name}-l`}>
        {PAYMENT_MODES.map((m) => (
          <label key={m}>
            <input
              type="radio"
              name={name}
              value={m}
              checked={value === m}
              onChange={() => onChange(m)}
            />
            {PAYMENT_MODE_LABEL[m]}
          </label>
        ))}
      </div>
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  label,
}: {
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string }[];
  label: string;
}) {
  const name = useId();
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <label key={o.value}>
          <input
            type="radio"
            name={name}
            checked={value === o.value}
            onChange={() => onChange(o.value)}
          />
          {o.label}
        </label>
      ))}
    </div>
  );
}

function useEscape(onClose: () => void): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
}

/** Keeps keyboard focus inside an open drawer or dialog and returns it on close. */
function useFocusTrap(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const node = ref.current;
    const focusables = () =>
      Array.from(
        node?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      );
    const first =
      node?.querySelector<HTMLElement>('[data-autofocus]') ??
      focusables().find((el) => !el.closest('.drawer-head')) ??
      focusables()[0];
    first?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return;
      const list = focusables();
      const head = list[0];
      const tail = list[list.length - 1];
      if (!head || !tail) return;
      if (e.shiftKey && document.activeElement === head) {
        e.preventDefault();
        tail.focus();
      } else if (!e.shiftKey && document.activeElement === tail) {
        e.preventDefault();
        head.focus();
      }
    };
    node?.addEventListener('keydown', onKey);
    return () => {
      node?.removeEventListener('keydown', onKey);
      previous?.focus();
    };
  }, [ref]);
}

export function Drawer({
  title,
  onClose,
  children,
  footer,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEscape(onClose);
  useFocusTrap(ref);
  return (
    <>
      <div className="overlay" onClick={onClose} />
      <div className="drawer" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref}>
        <div className="drawer-head">
          <h2 id={titleId}>{title}</h2>
          <button type="button" className="btn ghost" onClick={onClose}>
            <X size={20} aria-hidden="true" /> Close
          </button>
        </div>
        <div className="drawer-body">{children}</div>
        <div className="drawer-foot">{footer}</div>
      </div>
    </>
  );
}

export function Dialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  useEscape(onClose);
  useFocusTrap(ref);
  return (
    <>
      <div className="overlay" onClick={onClose} />
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={ref}>
        <h2 id={titleId}>{title}</h2>
        {children}
      </div>
    </>
  );
}

export function FormError({ message }: { message: string }) {
  if (!message) return null;
  return (
    <p className="form-error" role="alert">
      {message}
    </p>
  );
}
