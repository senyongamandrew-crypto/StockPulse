import { useEffect, useRef, useState } from 'react';

interface NumericInputProps {
  id?: string;
  /** Committed numeric value */
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
  ariaLabel: string;
  placeholder?: string;
  /** Focus and select the draft on mount (used by Quick Restock quantity) */
  autoFocus?: boolean;
  disabled?: boolean;
  allowDecimal?: boolean;
  align?: 'left' | 'center' | 'right';
  /** Extra classes for the input element only */
  inputClassName?: string;
  /** Fired on Enter (e.g. Save & Next) */
  onSubmit?: () => void;
  /** Fired on Escape */
  onCancel?: () => void;
}

/**
 * String-draft numeric input.
 *
 * Keeps the raw keystrokes in local state so Backspace clears the field cleanly, typing
 * "2" then "4" works effortlessly (no leading-zero fighting), and no cursor jumps happen
 * while the parent re-renders. The committed number is only reported upward.
 */
export function NumericInput({
  id,
  value,
  onChange,
  min = 0,
  max = 999999,
  ariaLabel,
  placeholder,
  autoFocus = false,
  disabled = false,
  allowDecimal = false,
  align = 'center',
  inputClassName = '',
  onSubmit,
  onCancel,
}: NumericInputProps) {
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!focused) setDraft(String(value));
  }, [value, focused]);

  useEffect(() => {
    if (!autoFocus) return;
    const node = inputRef.current;
    if (!node) return;
    const timer = window.setTimeout(() => {
      node.focus();
      node.select();
    }, 60);
    return () => window.clearTimeout(timer);
  }, [autoFocus]);

  const parse = (raw: string): number | null => {
    const normalized = raw.replace(/,/g, '.').trim();
    if (normalized === '') return min;
    const parsed = allowDecimal ? Number(normalized) : Math.floor(Number(normalized));
    if (!Number.isFinite(parsed)) return null;
    return Math.max(min, Math.min(max, parsed));
  };

  const commit = (raw: string) => {
    const parsed = parse(raw);
    if (parsed === null) {
      setDraft(String(value));
      return;
    }
    setDraft(String(parsed));
    if (parsed !== value) onChange(parsed);
  };

  return (
    <input
      id={id}
      ref={inputRef}
      type="text"
      inputMode={allowDecimal ? 'decimal' : 'numeric'}
      pattern={allowDecimal ? '[0-9.,]*' : '[0-9]*'}
      autoComplete="off"
      enterKeyHint="done"
      value={draft}
      disabled={disabled}
      aria-label={ariaLabel}
      placeholder={placeholder}
      onFocus={(e) => {
        setFocused(true);
        if (value === 0) setDraft('');
        else e.currentTarget.select();
      }}
      onChange={(e) => {
        const raw = e.target.value.replace(/[^0-9.,]/g, '');
        setDraft(raw);
        const parsed = parse(raw);
        if (parsed !== null) onChange(parsed);
      }}
      onBlur={() => {
        setFocused(false);
        commit(draft);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit(draft);
          onSubmit?.();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          onCancel?.();
        }
      }}
      className={`tabular-nums ${align === 'center' ? 'text-center' : align === 'right' ? 'text-right' : 'text-left'} ${inputClassName}`}
    />
  );
}
