import { ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { BottomSheet } from './BottomSheet';

interface SupervisorPinSheetProps {
  open: boolean;
  title: string;
  subtitle: string;
  confirmLabel: string;
  onClose: () => void;
  onConfirm: (pin: string) => Promise<{ ok: boolean; error?: string }>;
}

export function SupervisorPinSheet({
  open,
  title,
  subtitle,
  confirmLabel,
  onClose,
  onConfirm,
}: SupervisorPinSheetProps) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setPin('');
      setError(null);
    }
  }, [open]);

  const handleSubmit = async () => {
    if (!pin.trim()) {
      setError('Enter Supervisor PIN to continue.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await onConfirm(pin.trim());
      if (!res.ok) {
        setError(res.error ?? 'Invalid Supervisor PIN.');
        return;
      }
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      footer={
        <div className="grid grid-cols-[1fr_1.6fr] gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[46px] rounded-xl border border-line bg-surface text-[13px] font-bold text-ink"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleSubmit()}
            className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl bg-accent text-[13px] font-bold text-surface disabled:opacity-50"
          >
            <ShieldCheck className="h-4 w-4" />
            {submitting ? 'Verifying...' : confirmLabel}
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        <div>
          <label
            htmlFor="supervisor-pin-input"
            className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-ink-muted"
          >
            Supervisor Override PIN
          </label>
          <input
            id="supervisor-pin-input"
            type="password"
            inputMode="numeric"
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void handleSubmit();
            }}
            placeholder="Enter manager PIN"
            className="min-h-[46px] w-full rounded-xl border border-line-strong bg-surface px-3 text-[16px] font-bold tracking-widest text-ink focus:border-accent focus:outline-none"
          />
        </div>
        {error && (
          <p
            role="alert"
            className="rounded-lg border border-danger-border bg-danger-soft px-3 py-2 text-[12px] font-semibold text-danger"
          >
            {error}
          </p>
        )}
      </div>
    </BottomSheet>
  );
}
