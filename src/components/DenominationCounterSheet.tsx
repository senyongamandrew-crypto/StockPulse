import { Calculator, RotateCcw } from 'lucide-react';
import { useEffect, useState } from 'react';
import { BottomSheet } from './BottomSheet';
import { computeDenominationTotal, UGX_DENOMINATIONS } from '../domain/expenses';
import { formatUgx } from '../domain/format';

interface DenominationCounterSheetProps {
  open: boolean;
  initialCounts?: Record<string, number>;
  expectedCashUgx: number;
  onClose: () => void;
  onApply: (totalUgx: number, counts: Record<string, number>) => Promise<void>;
}

export function DenominationCounterSheet({
  open,
  initialCounts,
  expectedCashUgx,
  onClose,
  onApply,
}: DenominationCounterSheetProps) {
  const [counts, setCounts] = useState<Record<string, number>>({});

  useEffect(() => {
    if (open) setCounts({ ...(initialCounts ?? {}) });
  }, [open, initialCounts]);

  const totalUgx = computeDenominationTotal(counts);
  const diff = totalUgx - expectedCashUgx;

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="UGX Cash Denomination Counter"
      subtitle="Count notes & coins in hand to auto-fill Actual Physical Cash"
      footer={
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[13px] tabular-nums">
            <span className="font-semibold text-ink-secondary">
              Total Counted ({diff === 0 ? 'Balanced' : diff < 0 ? `Short ${formatUgx(diff)}` : `Over +${formatUgx(diff)}`})
            </span>
            <span className="text-[19px] font-extrabold text-ink">{formatUgx(totalUgx)}</span>
          </div>
          <div className="grid grid-cols-[auto_1fr] gap-2">
            <button
              type="button"
              onClick={() => setCounts({})}
              className="inline-flex min-h-[46px] items-center justify-center gap-1 rounded-xl border border-line bg-surface px-3 text-[12px] font-bold text-ink-secondary"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Clear
            </button>
            <button
              type="button"
              onClick={async () => {
                await onApply(totalUgx, counts);
                onClose();
              }}
              className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl bg-accent text-[14px] font-bold text-surface"
            >
              <Calculator className="h-4 w-4" />
              Use {formatUgx(totalUgx)}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-1.5">
        {UGX_DENOMINATIONS.map((d) => {
          const key = String(d.value);
          const qty = counts[key] ?? 0;
          const subtotal = qty * d.value;
          return (
            <div
              key={key}
              className="grid grid-cols-[1.1fr_1fr_1fr] items-center gap-2 rounded-xl border border-line bg-surface p-2 tabular-nums"
            >
              <div>
                <p className="text-[13px] font-extrabold text-ink">UGX {d.label}</p>
                <p className="text-[10px] font-bold uppercase text-ink-muted">{d.kind}</p>
              </div>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                value={qty === 0 ? '' : qty}
                onChange={(e) => {
                  const n = Math.max(0, Math.floor(Number(e.target.value) || 0));
                  setCounts((prev) => ({ ...prev, [key]: n }));
                }}
                placeholder="0"
                aria-label={`Count of ${d.label} UGX ${d.kind}s`}
                className="min-h-[38px] w-full rounded-lg border border-line-strong bg-surface-subtle px-2 text-center text-[14px] font-bold text-ink focus:border-accent focus:outline-none"
              />
              <p className="text-right text-[12px] font-bold text-ink-secondary">
                {formatUgx(subtotal, false)}
              </p>
            </div>
          );
        })}
      </div>
    </BottomSheet>
  );
}
