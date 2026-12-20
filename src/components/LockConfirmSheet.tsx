import { Lock, AlertTriangle } from 'lucide-react';
import { BottomSheet } from './BottomSheet';
import { formatNumber, formatRouteDate, formatUgx } from '../domain/format';
import type { RouteDaySummary } from '../domain/ledger';

interface LockConfirmSheetProps {
  open: boolean;
  dayId: string;
  summary: RouteDaySummary;
  onClose: () => void;
  onConfirm: () => void;
}

export function LockConfirmSheet({
  open,
  dayId,
  summary,
  onClose,
  onConfirm,
}: LockConfirmSheetProps) {
  const isEmpty = summary.openingSkuCount === 0;

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Lock Morning Load-Out"
      subtitle={formatRouteDate(dayId)}
      footer={
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[48px] rounded-xl border border-line-strong bg-surface px-4 text-[14px] font-bold text-ink active:bg-surface-subtle"
          >
            Review Again
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-accent px-4 text-[14px] font-bold text-surface active:bg-accent-hover"
          >
            <Lock className="h-4 w-4" strokeWidth={2.4} />
            Lock Load-Out
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-line bg-surface-subtle/70 p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
            Opening Stock Value
          </p>
          <p className="mt-1 text-[26px] font-extrabold tracking-tight text-ink tabular-nums">
            {formatUgx(summary.openingValueUgx)}
          </p>
          <div className="mt-3 grid grid-cols-2 gap-3 border-t border-line pt-3">
            <div>
              <p className="text-[11px] font-semibold text-ink-muted">SKUs Loaded</p>
              <p className="text-[16px] font-bold text-ink tabular-nums">
                {summary.openingSkuCount} / {summary.totalCatalogCount}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-semibold text-ink-muted">Total Base Units</p>
              <p className="text-[16px] font-bold text-ink tabular-nums">
                {formatNumber(summary.openingBaseUnits)}
              </p>
            </div>
          </div>
        </div>

        {isEmpty && (
          <div className="flex items-start gap-2.5 rounded-xl border border-warn-border bg-warn-soft p-3 text-[13px] font-medium text-warn">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2.3} />
            <span>
              You have not entered any stock yet. You can still lock now and add mid-day depot
              restocks later, or tap Review Again to enter opening cases.
            </span>
          </div>
        )}

        <p className="text-[13px] leading-relaxed text-ink-secondary">
          Locking protects your morning opening figures from accidental taps on the route. After
          locking, any extra stock picked up from the depot can be recorded as a{' '}
          <strong className="font-semibold text-ink">Mid-Day Restock</strong> in the immutable
          ledger.
        </p>
      </div>
    </BottomSheet>
  );
}
