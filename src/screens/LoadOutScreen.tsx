import {
  Search,
  X,
  Lock,
  Unlock,
  PackagePlus,
  Filter,
  CheckCircle2,
  Edit3,
} from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { CategoryPills, type CategoryFilter } from '../components/CategoryPills';
import { LockConfirmSheet } from '../components/LockConfirmSheet';
import { QuantityStepper } from '../components/QuantityStepper';
import { RestockSheet } from '../components/RestockSheet';
import { formatNumber, formatSkuCode, formatTime, formatUgx } from '../domain/format';
import {
  formatCasesAndOut,
  fromBaseUnits,
  isCaseOnly,
  toBaseUnits,
} from '../domain/units';
import { CATEGORIES, type Product, type RouteDay } from '../types/domain';
import type { RouteDaySummary } from '../domain/ledger';
import type { RestockLineInput } from '../db/stockPulseDb';
import { BottomSheet } from '../components/BottomSheet';

interface LoadOutScreenProps {
  activeDay: RouteDay;
  products: Product[];
  summary: RouteDaySummary;
  onSetOpeningUnits: (product: Product, totalUnits: number) => Promise<void>;
  onLockDay: () => Promise<void>;
  onUnlockDay: () => Promise<void>;
  onAddRestocks: (lines: RestockLineInput[], note?: string) => Promise<void>;
  onOpenCatalogForSku: (productId: string) => void;
  onShowToast?: (msg: string, tone?: 'default' | 'ok' | 'warn') => void;
}

export function LoadOutScreen({
  activeDay,
  products,
  summary,
  onSetOpeningUnits,
  onLockDay,
  onUnlockDay,
  onAddRestocks,
  onOpenCatalogForSku,
  onShowToast,
}: LoadOutScreenProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('All');
  const [loadedOnly, setLoadedOnly] = useState(false);
  const [lockSheetOpen, setLockSheetOpen] = useState(false);
  const [unlockSheetOpen, setUnlockSheetOpen] = useState(false);
  const [restockOpen, setRestockOpen] = useState(false);
  const [restockFocusId, setRestockFocusId] = useState<string | null>(null);
  const casesAnchorRef = useRef<Map<string, number>>(new Map());

  const isLocked = activeDay.status === 'locked' || activeDay.status === 'closed';

  const categoryOptions = useMemo(() => {
    const counts = new Map<string, number>();
    let caseOnlyCount = 0;
    for (const p of products) {
      counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
      if (isCaseOnly(p)) caseOnlyCount += 1;
    }
    return [
      { value: 'All' as const, label: 'All', count: products.length },
      ...CATEGORIES.map((cat) => ({
        value: cat,
        label: cat,
        count: counts.get(cat) ?? 0,
      })),
      { value: 'Case Only' as const, label: 'Case Only', count: caseOnlyCount },
    ];
  }, [products]);

  const filteredPositions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return summary.positions.filter((pos) => {
      const p = pos.product;
      if (loadedOnly && pos.netUnits <= 0) return false;
      if (category === 'Case Only' && !isCaseOnly(p)) return false;
      if (category !== 'All' && category !== 'Case Only' && p.category !== category) {
        return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        formatSkuCode(p.code).includes(q) ||
        String(p.code) === q
      );
    });
  }, [summary.positions, query, category, loadedOnly]);

  const openRestockFor = (productId: string | null) => {
    setRestockFocusId(productId);
    setRestockOpen(true);
  };

  return (
    <div className="space-y-3 px-4 pb-8 pt-3">
      {/* Opening / Route Total Summary Card */}
      <section className="rounded-2xl border border-line-strong bg-surface p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
              {isLocked ? 'Total Loaded Route Value' : 'Morning Opening Stock Value'}
            </p>
            <p className="mt-1 text-[28px] font-extrabold leading-none tracking-tight text-ink tabular-nums">
              {formatUgx(isLocked ? summary.totalLoadedValueUgx : summary.openingValueUgx)}
            </p>
          </div>
          <div className="shrink-0 text-right">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
              Loaded
            </p>
            <p className="mt-0.5 text-[18px] font-extrabold text-ink tabular-nums">
              {summary.loadedSkuCount}
              <span className="text-[13px] font-semibold text-ink-muted">
                /{summary.totalCatalogCount}
              </span>
            </p>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-3 gap-2 border-t border-line pt-3">
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
              Opening
            </p>
            <p className="mt-0.5 text-[13px] font-bold text-ink tabular-nums">
              {formatUgx(summary.openingValueUgx, false)}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
              Restocks
            </p>
            <p className="mt-0.5 text-[13px] font-bold text-ok tabular-nums">
              +{formatUgx(summary.restockValueUgx, false)}
            </p>
          </div>
          <div>
            <p className="text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
              Base Units
            </p>
            <p className="mt-0.5 text-[13px] font-bold text-ink tabular-nums">
              {formatNumber(summary.totalLoadedBaseUnits)}
            </p>
          </div>
        </div>

        <div className="mt-3.5">
          {!isLocked ? (
            <button
              type="button"
              onClick={() => setLockSheetOpen(true)}
              className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 text-[14px] font-bold text-surface transition-colors active:bg-accent-hover"
            >
              <Lock className="h-4 w-4" strokeWidth={2.4} />
              Lock Morning Load-Out
            </button>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 rounded-xl border border-ok-border bg-ok-soft px-3 py-2 text-[12px] font-semibold text-ok">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 className="h-4 w-4 shrink-0" strokeWidth={2.4} />
                  Opening locked
                  {activeDay.lockedAt ? ` at ${formatTime(activeDay.lockedAt)}` : ''}
                </span>
                <button
                  type="button"
                  onClick={() => setUnlockSheetOpen(true)}
                  className="inline-flex items-center gap-1 rounded-md border border-ok-border bg-surface px-2 py-1 text-[11px] font-bold text-ok"
                >
                  <Unlock className="h-3 w-3" />
                  Unlock
                </button>
              </div>
              <button
                type="button"
                onClick={() => openRestockFor(null)}
                className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 text-[14px] font-bold text-surface transition-colors active:bg-accent-hover"
              >
                <PackagePlus className="h-4 w-4" strokeWidth={2.4} />
                Add Mid-Day Depot Restock
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Search + Loaded-Only Toggle */}
      <div className="space-y-2.5">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
              strokeWidth={2.2}
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search 77+ SKUs or #code..."
              aria-label="Search products for load-out"
              className="min-h-[46px] w-full rounded-xl border border-line-strong bg-surface pl-9 pr-9 text-[15px] font-medium text-ink placeholder:text-ink-muted/75 focus:border-accent focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-subtle hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
          <button
            type="button"
            aria-pressed={loadedOnly}
            onClick={() => setLoadedOnly((v) => !v)}
            className={`inline-flex min-h-[46px] shrink-0 items-center gap-1.5 rounded-xl border px-3 text-[12px] font-bold transition-colors ${
              loadedOnly
                ? 'border-accent bg-accent text-surface'
                : 'border-line-strong bg-surface text-ink-secondary'
            }`}
          >
            <Filter className="h-4 w-4" strokeWidth={2.2} />
            <span className="whitespace-nowrap">Loaded ({summary.loadedSkuCount})</span>
          </button>
        </div>

        <CategoryPills
          options={categoryOptions}
          selected={category}
          onSelect={setCategory}
        />
      </div>

      {/* Results count */}
      <div className="flex items-center justify-between px-0.5 text-[12px] font-semibold text-ink-muted">
        <span>
          Showing {filteredPositions.length} of {products.length} SKUs
        </span>
        {!isLocked && (
          <span className="text-[11px] font-medium">Auto-saved to device</span>
        )}
      </div>

      {/* SKU List */}
      <div className="space-y-2.5">
        {filteredPositions.map((pos) => {
          const { product } = pos;
          const caseOnly = isCaseOnly(product);
          const openingParsed = fromBaseUnits(pos.openingUnits, product.unitsPerCase);
          const hasLoaded = pos.netUnits > 0;
          const hasRestock = pos.restockUnits > 0;

          return (
            <article
              key={product.id}
              data-sku-code={product.code}
              className={`rounded-xl border p-3.5 transition-colors ${
                hasLoaded
                  ? 'border-accent-border border-l-4 border-l-accent bg-surface'
                  : 'border-line bg-surface'
              }`}
            >
              <div className="flex items-start justify-between gap-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-surface-subtle px-1.5 py-0.5 text-[10px] font-bold text-ink-secondary tabular-nums">
                      {formatSkuCode(product.code)}
                    </span>
                    <h2 className="text-[15px] font-bold leading-snug text-ink">
                      {product.name}
                    </h2>
                    {caseOnly && (
                      <span className="rounded border border-warn-border bg-warn-soft px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-warn">
                        Case Only
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-[12px] font-medium text-ink-muted tabular-nums">
                    {product.category} · Ces {formatUgx(product.cesPrice, false)}
                    {caseOnly
                      ? ` · ${product.unitsPerCase}/ces`
                      : ` · Out ${formatUgx(product.outPrice, false)} · ${product.unitsPerCase}/ces`}
                  </p>
                </div>

                <div className="shrink-0 text-right">
                  {hasLoaded ? (
                    <>
                      <p className="rounded-md border border-accent-border bg-accent-soft px-2 py-0.5 text-[12px] font-extrabold text-accent tabular-nums">
                        {formatCasesAndOut(pos.netUnits, product.unitsPerCase)}
                      </p>
                      <p className="mt-1 text-[12px] font-bold text-ink tabular-nums">
                        {formatUgx(pos.currentValueUgx)}
                      </p>
                    </>
                  ) : (
                    <p className="text-[12px] font-semibold text-ink-muted tabular-nums">
                      0 Ces, 0 Out
                    </p>
                  )}
                </div>
              </div>

              {!isLocked ? (
                <div className="mt-3 grid grid-cols-2 gap-2.5">
                  <QuantityStepper
                    label="Ces"
                    value={openingParsed.cases}
                    ariaName={product.name}
                    onChange={(nextCes) => {
                      void onSetOpeningUnits(
                        product,
                        toBaseUnits(nextCes, openingParsed.outs, product.unitsPerCase, !caseOnly)
                      );
                    }}
                  />
                  <QuantityStepper
                    label="Out"
                    value={openingParsed.outs}
                    ariaName={product.name}
                    disabled={caseOnly}
                    disabledReason="Case only · Edit in Catalog"
                    onFocusChange={(focused) => {
                      if (focused) {
                        casesAnchorRef.current.set(product.id, openingParsed.cases);
                      } else {
                        casesAnchorRef.current.delete(product.id);
                      }
                    }}
                    onChange={(nextOut) => {
                      const anchorCes =
                        casesAnchorRef.current.get(product.id) ?? openingParsed.cases;
                      void onSetOpeningUnits(
                        product,
                        toBaseUnits(anchorCes, nextOut, product.unitsPerCase, true)
                      );
                    }}
                  />
                </div>
              ) : (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2.5">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] tabular-nums">
                    <span className="font-medium text-ink-secondary">
                      Open:{' '}
                      <strong className="font-bold text-ink">
                        {formatCasesAndOut(pos.openingUnits, product.unitsPerCase)}
                      </strong>
                    </span>
                    {hasRestock && (
                      <span className="font-semibold text-ok">
                        +{formatCasesAndOut(pos.restockUnits, product.unitsPerCase)} restock
                      </span>
                    )}
                    <span className="text-[11px] font-medium text-ink-muted">
                      ({pos.netUnits} base units)
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => openRestockFor(product.id)}
                    className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-accent-border bg-accent-soft px-3 text-[12px] font-bold text-accent active:bg-line"
                  >
                    <PackagePlus className="h-3.5 w-3.5" strokeWidth={2.4} />
                    Restock
                  </button>
                </div>
              )}

              {caseOnly && !isLocked && (
                <div className="mt-2 flex items-center justify-end">
                  <button
                    type="button"
                    onClick={() => onOpenCatalogForSku(product.id)}
                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-accent underline underline-offset-2"
                  >
                    <Edit3 className="h-3 w-3" />
                    Update pack size / enable Out sales in Catalog
                  </button>
                </div>
              )}

              {!isLocked && hasRestock && (
                <p className="mt-2 rounded-lg border border-ok-border bg-ok-soft px-2.5 py-1 text-[11px] font-semibold text-ok tabular-nums">
                  Includes +{formatCasesAndOut(pos.restockUnits, product.unitsPerCase)} from mid-day
                  depot restocks
                </p>
              )}
            </article>
          );
        })}

        {filteredPositions.length === 0 && (
          <div className="rounded-2xl border border-line bg-surface p-8 text-center">
            <p className="text-[14px] font-bold text-ink">No matching products</p>
            <p className="mt-1 text-[12px] font-medium text-ink-muted">
              {loadedOnly
                ? 'No stock has been loaded matching these filters yet.'
                : 'Try clearing your search or choosing All categories.'}
            </p>
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setCategory('All');
                setLoadedOnly(false);
              }}
              className="mt-3 min-h-[42px] rounded-xl border border-line-strong bg-surface-subtle px-4 text-[13px] font-bold text-ink"
            >
              Reset Filters
            </button>
          </div>
        )}
      </div>

      <LockConfirmSheet
        open={lockSheetOpen}
        dayId={activeDay.id}
        summary={summary}
        onClose={() => setLockSheetOpen(false)}
        onConfirm={() => {
          setLockSheetOpen(false);
          void onLockDay();
        }}
      />

      <BottomSheet
        open={unlockSheetOpen}
        onClose={() => setUnlockSheetOpen(false)}
        title="Unlock Morning Load-Out?"
        subtitle="Use only if you need to correct depot opening counts"
        footer={
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setUnlockSheetOpen(false)}
              className="min-h-[48px] rounded-xl border border-line-strong bg-surface px-4 text-[14px] font-bold text-ink"
            >
              Keep Locked
            </button>
            <button
              type="button"
              onClick={() => {
                setUnlockSheetOpen(false);
                void onUnlockDay();
              }}
              className="min-h-[48px] rounded-xl bg-accent px-4 text-[14px] font-bold text-surface active:bg-accent-hover"
            >
              Unlock Opening
            </button>
          </div>
        }
      >
        <p className="text-[13px] leading-relaxed text-ink-secondary">
          Your existing mid-day depot restocks will stay safely recorded in the ledger. Unlocking
          lets you adjust the morning opening counts before locking again.
        </p>
      </BottomSheet>

      <RestockSheet
        open={restockOpen}
        products={products}
        initialProductId={restockFocusId}
        onClose={() => setRestockOpen(false)}
        onSubmit={onAddRestocks}
        onShowToast={onShowToast}
      />
    </div>
  );
}
