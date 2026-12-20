import { Landmark } from 'lucide-react';
import { useEffect, useState } from 'react';
import { BottomSheet } from './BottomSheet';
import { DEPOSIT_CHANNEL_PRESETS } from '../domain/expenses';

interface CashDepositSheetProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (params: {
    channelName: string;
    referenceId: string;
    amountUgx: number;
    timestamp: string;
    note?: string;
  }) => Promise<void>;
}

function toLocalDateTimeInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

export function CashDepositSheet({ open, onClose, onSubmit }: CashDepositSheetProps) {
  const [channelName, setChannelName] = useState('Stanbic Bank');
  const [referenceId, setReferenceId] = useState('');
  const [amountInput, setAmountInput] = useState('');
  const [timeInput, setTimeInput] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setChannelName('Stanbic Bank');
    setReferenceId('');
    setAmountInput('');
    setTimeInput(toLocalDateTimeInput(new Date().toISOString()));
    setNote('');
    setError(null);
  }, [open]);

  const parsedAmount = Math.max(0, Math.round(Number(amountInput) || 0));

  const handleSave = async () => {
    if (!channelName.trim()) {
      setError('Enter the Bank or Depot channel name.');
      return;
    }
    if (!referenceId.trim()) {
      setError('Deposit slip / transaction Ref ID is required.');
      return;
    }
    if (parsedAmount <= 0) {
      setError('Enter a deposit amount greater than 0 UGX.');
      return;
    }
    const timestamp = timeInput
      ? new Date(timeInput).toISOString()
      : new Date().toISOString();

    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        channelName: channelName.trim(),
        referenceId: referenceId.trim(),
        amountUgx: parsedAmount,
        timestamp,
        note: note.trim() || undefined,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Log Bank / Depot Deposit"
      subtitle="Recorded as Pending Verification until confirmed against bank statement"
      footer={
        <div className="space-y-2">
          {error && (
            <p
              role="alert"
              className="rounded-lg border border-danger-border bg-danger-soft px-3 py-2 text-[12px] font-semibold text-danger"
            >
              {error}
            </p>
          )}
          <div className="grid grid-cols-[1fr_1.6fr] gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[48px] rounded-xl border border-line bg-surface text-[14px] font-bold text-ink"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-accent text-[14px] font-bold text-surface active:bg-accent-hover disabled:opacity-50"
            >
              <Landmark className="h-4 w-4" />
              {saving ? 'Saving...' : 'Log Deposit'}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-3.5">
        <div>
          <label
            htmlFor="dep-channel"
            className="mb-1 block text-[12px] font-bold text-ink"
          >
            Bank / Channel Name <span className="text-danger">*</span>
          </label>
          <input
            id="dep-channel"
            type="text"
            list="stockpulse-deposit-channels"
            value={channelName}
            onChange={(e) => setChannelName(e.target.value)}
            placeholder="e.g. Stanbic Bank, Depot Safe..."
            className="min-h-[44px] w-full rounded-xl border border-line bg-surface px-3 text-[14px] font-semibold text-ink focus:border-accent focus:outline-none"
          />
          <datalist id="stockpulse-deposit-channels">
            {DEPOSIT_CHANNEL_PRESETS.map((p) => (
              <option key={p} value={p} />
            ))}
          </datalist>
          <div className="mt-1.5 flex flex-wrap gap-1.5">
            {DEPOSIT_CHANNEL_PRESETS.slice(0, 4).map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setChannelName(preset)}
                className={`rounded-full border px-2.5 py-0.5 text-[10px] font-bold ${
                  channelName === preset
                    ? 'border-accent bg-accent-soft text-accent'
                    : 'border-line bg-surface-subtle text-ink-secondary'
                }`}
              >
                {preset}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label
              htmlFor="dep-amount"
              className="mb-1 block text-[12px] font-bold text-ink"
            >
              Amount (UGX) <span className="text-danger">*</span>
            </label>
            <input
              id="dep-amount"
              type="number"
              inputMode="numeric"
              min={0}
              value={amountInput}
              onChange={(e) => setAmountInput(e.target.value)}
              placeholder="e.g. 500000"
              className="min-h-[46px] w-full rounded-xl border border-line-strong bg-surface px-3 text-[15px] font-bold text-ink tabular-nums focus:border-accent focus:outline-none"
            />
          </div>
          <div>
            <label
              htmlFor="dep-ref"
              className="mb-1 block text-[12px] font-bold text-ink"
            >
              Slip / Txn Ref ID <span className="text-danger">*</span>
            </label>
            <input
              id="dep-ref"
              type="text"
              value={referenceId}
              onChange={(e) => setReferenceId(e.target.value)}
              placeholder="e.g. DEP-90812"
              className="min-h-[46px] w-full rounded-xl border border-line-strong bg-surface px-3 text-[13px] font-bold text-ink focus:border-accent focus:outline-none"
            />
          </div>
        </div>

        <div>
          <label
            htmlFor="dep-time"
            className="mb-1 block text-[12px] font-bold text-ink"
          >
            Deposit Timestamp
          </label>
          <input
            id="dep-time"
            type="datetime-local"
            value={timeInput}
            onChange={(e) => setTimeInput(e.target.value)}
            className="min-h-[42px] w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-medium text-ink focus:border-accent focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="dep-note"
            className="mb-1 block text-[12px] font-bold text-ink"
          >
            Note (optional)
          </label>
          <input
            id="dep-note"
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Branch name, cashier, merchant ID..."
            className="min-h-[40px] w-full rounded-xl border border-line bg-surface px-3 text-[12px] font-medium text-ink focus:border-accent focus:outline-none"
          />
        </div>
      </div>
    </BottomSheet>
  );
}
