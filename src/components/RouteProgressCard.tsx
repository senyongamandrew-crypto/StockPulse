import { MapPin, ArrowRight } from 'lucide-react';
import type { DailyRouteProgress } from '../domain/route';

interface RouteProgressCardProps {
  progress: DailyRouteProgress;
  compact?: boolean;
  onOpenRoute?: () => void;
}

export function RouteProgressCard({
  progress,
  compact = false,
  onOpenRoute,
}: RouteProgressCardProps) {
  const {
    totalShops,
    saleCount,
    noSaleCount,
    visitedCount,
    pendingCount,
    visitedPct,
    strikeRatePct,
    newShopsTodayCount,
  } = progress;

  const salePct = totalShops > 0 ? Math.round((saleCount / totalShops) * 100) : 0;
  const noSalePct = totalShops > 0 ? Math.round((noSaleCount / totalShops) * 100) : 0;

  return (
    <section className="rounded-2xl border border-line bg-surface p-3.5">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-ink-muted">
            <MapPin className="h-3.5 w-3.5 text-accent" strokeWidth={2.3} />
            Daily Route Progress
          </p>
          <p className="mt-1 text-[19px] font-extrabold leading-tight text-ink tabular-nums">
            {visitedCount} of {totalShops}{' '}
            <span className="text-[13px] font-semibold text-ink-secondary">
              Shop{totalShops === 1 ? '' : 's'} Visited
            </span>
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <span className="rounded-full border border-accent-border bg-accent-soft px-2.5 py-0.5 text-[12px] font-extrabold text-accent tabular-nums">
            {visitedPct}%
          </span>
          {onOpenRoute && (
            <button
              type="button"
              onClick={onOpenRoute}
              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-line bg-surface-subtle px-2 text-[11px] font-bold text-ink"
            >
              Route
              <ArrowRight className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {/* Multi-segment progress bar: Sale (#1E4325) + No-Sale (#D97706) + Pending (#E2E7E3) */}
      <div
        className="mt-2.5 flex h-2.5 w-full overflow-hidden rounded-full bg-surface-subtle"
        role="progressbar"
        aria-valuenow={visitedPct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${visitedCount} of ${totalShops} shops visited`}
      >
        {salePct > 0 && (
          <div className="h-full bg-accent transition-all" style={{ width: `${salePct}%` }} />
        )}
        {noSalePct > 0 && (
          <div className="h-full bg-warn transition-all" style={{ width: `${noSalePct}%` }} />
        )}
      </div>

      {/* Stats Strip */}
      <div className={`mt-3 grid gap-2 tabular-nums ${compact ? 'grid-cols-3' : 'grid-cols-3'}`}>
        <div className="rounded-xl border border-line bg-surface-subtle/60 px-2.5 py-2">
          <p className="text-[10px] font-bold uppercase tracking-wide text-ink-muted">
            Strike Rate
          </p>
          <p className="mt-0.5 text-[15px] font-extrabold text-accent">{strikeRatePct}%</p>
          <p className="text-[10px] font-medium text-ink-secondary">
            {saleCount} sale · {noSaleCount} no-sale
          </p>
        </div>

        <div className="rounded-xl border border-line bg-surface-subtle/60 px-2.5 py-2">
          <p className="text-[10px] font-bold uppercase tracking-wide text-ink-muted">
            Remaining
          </p>
          <p className="mt-0.5 text-[15px] font-extrabold text-ink">{pendingCount}</p>
          <p className="text-[10px] font-medium text-ink-secondary">
            {pendingCount === 1 ? 'shop pending' : 'shops pending'}
          </p>
        </div>

        <div className="rounded-xl border border-line bg-surface-subtle/60 px-2.5 py-2">
          <p className="text-[10px] font-bold uppercase tracking-wide text-ink-muted">
            New Today
          </p>
          <p className="mt-0.5 text-[15px] font-extrabold text-accent">
            +{newShopsTodayCount}
          </p>
          <p className="text-[10px] font-medium text-ink-secondary">added today</p>
        </div>
      </div>

      {!compact && (
        <div className="mt-2.5 flex flex-wrap items-center gap-3 text-[11px] font-semibold text-ink-secondary">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-accent" />
            Sale ({saleCount})
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-warn" />
            No Sale ({noSaleCount})
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full bg-ink-muted" />
            Pending ({pendingCount})
          </span>
        </div>
      )}
    </section>
  );
}
