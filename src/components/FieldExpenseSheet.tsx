import { Camera, AlertTriangle, CheckCircle2, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { BottomSheet } from './BottomSheet';
import { compressReceiptImage, EXPENSE_CATEGORY_LABELS } from '../domain/expenses';
import { formatUgx } from '../domain/format';
import { FIELD_EXPENSE_CATEGORIES, type FieldExpenseCategory } from '../types/domain';

interface FieldExpenseSheetProps {
  open: boolean;
  approvalThresholdUgx: number;
  onClose: () => void;
  onSubmit: (params: {
    category: FieldExpenseCategory;
    amountUgx: number;
    description: string;
    reference?: string;
    receiptPhotoDataUrl?: string;
  }) => Promise<void>;
}

export function FieldExpenseSheet({
  open,
  approvalThresholdUgx,
  onClose,
  onSubmit,
}: FieldExpenseSheetProps) {
  const [category, setCategory] = useState<FieldExpenseCategory>('fuel');
  const [amountInput, setAmountInput] = useState('');
  const [description, setDescription] = useState('');
  const [reference, setReference] = useState('');
  const [photoDataUrl, setPhotoDataUrl] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setCategory('fuel');
    setAmountInput('');
    setDescription('');
    setReference('');
    setPhotoDataUrl(undefined);
    setError(null);
  }, [open]);

  const parsedAmount = Math.max(0, Math.round(Number(amountInput) || 0));
  const exceedsThreshold =
    parsedAmount > 0 && (approvalThresholdUgx <= 0 || parsedAmount > approvalThresholdUgx);

  const handlePhotoChange = async (file: File | null) => {
    if (!file) return;
    try {
      const compressed = await compressReceiptImage(file);
      setPhotoDataUrl(compressed);
      setError(null);
    } catch {
      setError('Could not load receipt photo. Try another image.');
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleSave = async () => {
    if (parsedAmount <= 0) {
      setError('Enter an expense amount greater than 0 UGX.');
      return;
    }
    if (!description.trim()) {
      setError('Enter a short description of the expense.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        category,
        amountUgx: parsedAmount,
        description: description.trim(),
        reference: reference.trim() || undefined,
        receiptPhotoDataUrl: photoDataUrl,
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
      title="Add Field Expense"
      subtitle={`Auto-approved up to ${formatUgx(approvalThresholdUgx)} · Higher requires Supervisor PIN`}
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
              className="min-h-[48px] rounded-xl bg-accent text-[14px] font-bold text-surface active:bg-accent-hover disabled:opacity-50"
            >
              {saving
                ? 'Saving...'
                : exceedsThreshold
                  ? 'Save (Pending Approval)'
                  : 'Save Field Expense'}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-3.5">
        {/* Category Selector */}
        <div>
          <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-ink-muted">
            Expense Category
          </label>
          <div className="grid grid-cols-2 gap-1.5">
            {FIELD_EXPENSE_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`min-h-[40px] rounded-lg border px-2.5 text-left text-[12px] font-bold ${
                  category === cat
                    ? 'border-accent bg-accent text-surface'
                    : 'border-line bg-surface text-ink'
                }`}
              >
                {EXPENSE_CATEGORY_LABELS[cat]}
              </button>
            ))}
          </div>
        </div>

        {/* Amount */}
        <div>
          <label
            htmlFor="exp-amount"
            className="mb-1 block text-[12px] font-bold text-ink"
          >
            Amount (UGX) <span className="text-danger">*</span>
          </label>
          <input
            id="exp-amount"
            type="number"
            inputMode="numeric"
            min={0}
            value={amountInput}
            onChange={(e) => setAmountInput(e.target.value)}
            placeholder="e.g. 30000"
            className="min-h-[46px] w-full rounded-xl border border-line-strong bg-surface px-3 text-[16px] font-bold text-ink tabular-nums focus:border-accent focus:outline-none"
          />
          {parsedAmount > 0 && (
            <p
              className={`mt-1.5 inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                exceedsThreshold
                  ? 'border-warn-border bg-warn-soft text-warn'
                  : 'border-accent-border bg-accent-soft text-accent'
              }`}
            >
              {exceedsThreshold ? (
                <>
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                  Exceeds limit ({formatUgx(approvalThresholdUgx)}) — Pending Manager Approval
                </>
              ) : (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  Within threshold — Auto-approved &amp; deducted from expected cash
                </>
              )}
            </p>
          )}
        </div>

        {/* Description */}
        <div>
          <label
            htmlFor="exp-desc"
            className="mb-1 block text-[12px] font-bold text-ink"
          >
            Description <span className="text-danger">*</span>
          </label>
          <input
            id="exp-desc"
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="e.g. Shell Jinja Rd diesel refill, flat tire patch..."
            className="min-h-[44px] w-full rounded-xl border border-line bg-surface px-3 text-[14px] font-medium text-ink focus:border-accent focus:outline-none"
          />
        </div>

        {/* Reference / Receipt Photo */}
        <div className="space-y-2">
          <label
            htmlFor="exp-ref"
            className="block text-[12px] font-bold text-ink"
          >
            Receipt Reference # (optional)
          </label>
          <input
            id="exp-ref"
            type="text"
            value={reference}
            onChange={(e) => setReference(e.target.value)}
            placeholder="e.g. Fuel slip #4829"
            className="min-h-[42px] w-full rounded-xl border border-line bg-surface px-3 text-[13px] font-medium text-ink focus:border-accent focus:outline-none"
          />

          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => void handlePhotoChange(e.target.files?.[0] ?? null)}
          />
          {photoDataUrl ? (
            <div className="relative overflow-hidden rounded-xl border border-line bg-surface-subtle">
              <img
                src={photoDataUrl}
                alt="Expense receipt preview"
                className="max-h-[160px] w-full object-contain"
              />
              <button
                type="button"
                onClick={() => setPhotoDataUrl(undefined)}
                className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-lg border border-danger-border bg-danger-soft px-2 py-1 text-[11px] font-bold text-danger"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Remove
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-dashed border-line-strong bg-surface-subtle/60 px-3 text-[12px] font-bold text-accent"
            >
              <Camera className="h-4 w-4" />
              Attach Receipt Photo (Optional)
            </button>
          )}
        </div>
      </div>
    </BottomSheet>
  );
}
