import { Minus, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';

interface QuantityStepperProps {
  label: string;
  value: number;
  onChange: (next: number) => void;
  onFocusChange?: (focused: boolean) => void;
  disabled?: boolean;
  disabledReason?: string;
  ariaName: string;
  min?: number;
  max?: number;
}

export function QuantityStepper({
  label,
  value,
  onChange,
  onFocusChange,
  disabled = false,
  disabledReason,
  ariaName,
  min = 0,
  max = 99999,
}: QuantityStepperProps) {
  const [draft, setDraft] = useState(String(value));
  const [focused, setFocused] = useState(false);

  useEffect(() => {
    if (!focused) {
      setDraft(String(value));
    }
  }, [value, focused]);

  const commit = (raw: string) => {
    if (raw.trim() === '') {
      setDraft(String(min));
      if (value !== min) onChange(min);
      return;
    }
    const parsed = Math.floor(Number(raw));
    if (!Number.isFinite(parsed)) {
      setDraft(String(value));
      return;
    }
    const clamped = Math.max(min, Math.min(max, parsed));
    setDraft(String(clamped));
    if (clamped !== value) onChange(clamped);
  };

  const step = (delta: number) => {
    if (disabled) return;
    const next = Math.max(min, Math.min(max, value + delta));
    setDraft(String(next));
    onChange(next);
  };

  if (disabled) {
    return (
      <div className="flex flex-col gap-1">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
          {label}
        </span>
        <div
          className="flex min-h-[44px] items-center justify-center rounded-lg border border-dashed border-warn-border bg-warn-soft px-2 text-center text-[11px] font-semibold leading-tight text-warn"
          aria-disabled="true"
        >
          {disabledReason ?? 'Disabled'}
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <label
        className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-ink-secondary"
        aria-hidden="true"
      >
        <span>{label}</span>
      </label>
      <div className="grid grid-cols-[44px_1fr_44px] overflow-hidden rounded-lg border border-line-strong bg-surface">
        <button
          type="button"
          onClick={() => step(-1)}
          disabled={value <= min}
          aria-label={`Decrease ${label} for ${ariaName}`}
          className="flex min-h-[44px] min-w-[44px] items-center justify-center border-r border-line bg-surface-subtle text-ink transition-colors active:bg-line disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Minus className="h-4 w-4" strokeWidth={2.5} />
        </button>
        <input
          type="number"
          inputMode="numeric"
          pattern="[0-9]*"
          min={min}
          max={max}
          value={draft}
          aria-label={`${label} quantity for ${ariaName}`}
          onFocus={(e) => {
            setFocused(true);
            onFocusChange?.(true);
            if (value === 0) {
              setDraft('');
            } else {
              e.currentTarget.select();
            }
          }}
          onChange={(e) => {
            const raw = e.target.value;
            setDraft(raw);
            if (raw === '') {
              onChange(min);
              return;
            }
            const parsed = Math.floor(Number(raw));
            if (Number.isFinite(parsed) && parsed >= min) {
              onChange(Math.min(max, parsed));
            }
          }}
          onBlur={() => {
            setFocused(false);
            onFocusChange?.(false);
            commit(draft);
          }}
          className="min-h-[44px] w-full min-w-0 bg-surface px-1 text-center text-[16px] font-bold text-ink tabular-nums focus:bg-accent-soft/50 focus:outline-none"
        />
        <button
          type="button"
          onClick={() => step(1)}
          aria-label={`Increase ${label} for ${ariaName}`}
          className="flex min-h-[44px] min-w-[44px] items-center justify-center border-l border-line bg-surface-subtle text-ink transition-colors active:bg-line"
        >
          <Plus className="h-4 w-4" strokeWidth={2.5} />
        </button>
      </div>
    </div>
  );
}
