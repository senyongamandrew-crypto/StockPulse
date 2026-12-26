import { Search, Plus, PackagePlus, ScanBarcode, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BarcodeScanner, type ScanFeedback } from './BarcodeScanner';
import { BottomSheet } from './BottomSheet';
import { QuantityStepper } from './QuantityStepper';
import { findProductByBarcode } from '../domain/barcodes';
import { formatSkuCode, formatUgx } from '../domain/format';
import {
  calculateStockValue,
  formatCasesAndOut,
  fromBaseUnits,
  isCaseOnly,
  toBaseUnits,
} from '../domain/units';
import type { Product } from '../types/domain';
import type { RestockLineInput } from '../db/stockPulseDb';

interface RestockSheetProps {
  open: boolean;
  products: Product[];
  initialProductId?: string | null;
  onClose: () => void;
  onSubmit: (lines: RestockLineInput[], note?: string) => Promise<void>;
  /** Optional toast bridge so scans confirm with the app-wide toast */
  onShowToast?: (msg: string, tone?: 'default' | 'ok' | 'warn') => void;
}

export function RestockSheet({
  open,
  products,
  initialProductId,
  onClose,
  onSubmit,
  onShowToast,
}: RestockSheetProps) {
  const [query, setQuery] = useState('');
  const [note, setNote] = useState('');
  const [entries, setEntries] = useState<Map<string, number>>(new Map());
  const [submitting, setSubmitting] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [unknownBarcode, setUnknownBarcode] = useState<string | null>(null);
  const [lastScan, setLastScan] = useState<{ name: string; units: number } | null>(null);
  const casesAnchorRef = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    if (open) {
      setQuery('');
      setNote('');
      setEntries(new Map());
      casesAnchorRef.current = new Map();
      setLastScan(null);
      setUnknownBarcode(null);
    } else {
      setScannerOpen(false);
    }
  }, [open, initialProductId]);

  const sortedProducts = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = products.filter((p) => {
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        formatSkuCode(p.code).includes(q)
      );
    });
    if (initialProductId && !q) {
      return [...list].sort((a, b) => {
        if (a.id === initialProductId) return -1;
        if (b.id === initialProductId) return 1;
        return a.code - b.code;
      });
    }
    return [...list].sort((a, b) => {
      const aHas = (entries.get(a.id) ?? 0) > 0 ? 0 : 1;
      const bHas = (entries.get(b.id) ?? 0) > 0 ? 0 : 1;
      if (aHas !== bHas) return aHas - bHas;
      return a.code - b.code;
    });
  }, [products, query, initialProductId, entries]);

  const productById = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products]
  );

  const selectedSummary = useMemo(() => {
    let lines = 0;
    let totalValue = 0;
    let totalUnits = 0;
    for (const [id, units] of entries.entries()) {
      if (units <= 0) continue;
      const p = productById.get(id);
      if (!p) continue;
      lines += 1;
      totalUnits += units;
      totalValue += calculateStockValue(units, p);
    }
    return { lines, totalValue, totalUnits };
  }, [entries, productById]);

  const updateUnits = (productId: string, nextUnits: number) => {
    setEntries((prev) => {
      const next = new Map(prev);
      if (nextUnits <= 0) {
        next.delete(productId);
      } else {
        next.set(productId, nextUnits);
      }
      return next;
    });
  };

  /** Functional add so back-to-back scans on a supplier invoice never overwrite each other. */
  const addUnits = (productId: string, deltaUnits: number) => {
    setEntries((prev) => {
      const next = new Map(prev);
      const current = next.get(productId) ?? 0;
      const nextUnits = Math.max(0, current + deltaUnits);
      if (nextUnits <= 0) next.delete(productId);
      else next.set(productId, nextUnits);
      return next;
    });
  };

  const handleScan = (raw: string): ScanFeedback => {
    const match = findProductByBarcode(products, raw);
    if (!match) {
      setUnknownBarcode(raw.trim());
      return { status: 'error' };
    }
    setUnknownBarcode(null);
    addUnits(match.product.id, match.units);
    setLastScan({ name: match.product.name, units: match.units });
    onShowToast?.(
      `+${match.units} ${match.product.name}${match.pack ? ` · ${match.label}` : ''}`,
      'ok'
    );
    return { status: 'ok' };
  };

  const handleConfirm = async () => {
    if (selectedSummary.lines === 0 || submitting) return;
    setSubmitting(true);
    try {
      const lines: RestockLineInput[] = [];
      for (const [id, units] of entries.entries()) {
        if (units <= 0) continue;
        const product = productById.get(id);
        if (!product) continue;
        const parsed = fromBaseUnits(units, product.unitsPerCase);
        lines.push({
          product,
          cases: parsed.cases,
          outs: parsed.outs,
          totalUnits: units,
        });
      }
      await onSubmit(lines, note);
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Add Mid-Day Depot Restock"
      subtitle="Recorded as timestamped additions in the immutable ledger"
      footer={
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-[13px]">
            <span className="font-semibold text-ink-secondary">
              {selectedSummary.lines} SKU{selectedSummary.lines === 1 ? '' : 's'} selected
            </span>
            <span className="font-extrabold text-ink tabular-nums">
              +{formatUgx(selectedSummary.totalValue)}
            </span>
          </div>
          <button
            type="button"
            disabled={selectedSummary.lines === 0 || submitting}
            onClick={() => void handleConfirm()}
            className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 text-[14px] font-bold text-surface active:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
          >
            <PackagePlus className="h-4 w-4" strokeWidth={2.4} />
            {submitting
              ? 'Saving Restock...'
              : selectedSummary.lines === 0
                ? 'Enter Quantity to Restock'
                : `Record Restock (+${formatUgx(selectedSummary.totalValue)})`}
          </button>
        </div>
      }
    >
      <div className="space-y-3">
        <div>
          <label
            htmlFor="restock-note"
            className="mb-1 block text-[11px] font-semibold uppercase tracking-wide text-ink-secondary"
          >
            Depot Slip / Note (optional)
          </label>
          <input
            id="restock-note"
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g., Mid-day top-up slip #14"
            className="min-h-[44px] w-full rounded-lg border border-line-strong bg-surface px-3 text-[14px] font-medium text-ink placeholder:text-ink-muted/75 focus:border-accent focus:outline-none"
          />
        </div>

        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-sky px-3 text-[13px] font-extrabold text-surface active:bg-sky-hover"
          >
            <ScanBarcode className="h-4 w-4" strokeWidth={2.5} />
            Scan supplier invoice items
          </button>
          {lastScan && (
            <span className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl border border-sky-border bg-sky-soft px-2 text-[10px] font-bold text-sky">
              Last: +{lastScan.units}
            </span>
          )}
        </div>

        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
            strokeWidth={2.2}
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search SKU by name or #code..."
            aria-label="Search SKU to restock"
            className="min-h-[44px] w-full rounded-lg border border-line-strong bg-surface pl-9 pr-9 text-[14px] font-medium text-ink placeholder:text-ink-muted/75 focus:border-accent focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear restock search"
              className="absolute right-1.5 top-1/2 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-ink-muted hover:bg-surface-subtle hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <div className="space-y-2.5">
          {sortedProducts.map((product) => {
            const totalUnits = entries.get(product.id) ?? 0;
            const parsed = fromBaseUnits(totalUnits, product.unitsPerCase);
            const caseOnly = isCaseOnly(product);
            const value = calculateStockValue(totalUnits, product);
            const active = totalUnits > 0;

            return (
              <div
                key={product.id}
                className={`rounded-xl border p-3 ${
                  active
                    ? 'border-accent-border bg-accent-soft/55'
                    : 'border-line bg-surface'
                }`}
              >
                <div className="mb-2 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] font-bold text-ink-muted tabular-nums">
                        {formatSkuCode(product.code)}
                      </span>
                      <p className="truncate text-[14px] font-bold text-ink">{product.name}</p>
                    </div>
                    <p className="mt-0.5 text-[11px] font-medium text-ink-muted tabular-nums">
                      Ces {formatUgx(product.cesPrice, false)}
                      {caseOnly
                        ? ' · Case only'
                        : ` · Out ${formatUgx(product.outPrice, false)} · ${product.unitsPerCase}/ces`}
                    </p>
                  </div>
                  {active && (
                    <div className="shrink-0 text-right">
                      <p className="inline-flex items-center gap-1 rounded border border-accent-border bg-surface px-1.5 py-0.5 text-[11px] font-bold text-accent tabular-nums">
                        <Plus className="h-3 w-3" strokeWidth={2.6} />
                        {formatCasesAndOut(totalUnits, product.unitsPerCase)}
                      </p>
                      <p className="mt-0.5 text-[11px] font-bold text-ink tabular-nums">
                        +{formatUgx(value)}
                      </p>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <QuantityStepper
                    label="Ces"
                    value={parsed.cases}
                    ariaName={`${product.name} restock`}
                    onChange={(nextCes) => {
                      updateUnits(
                        product.id,
                        toBaseUnits(nextCes, parsed.outs, product.unitsPerCase, !caseOnly)
                      );
                    }}
                  />
                  <QuantityStepper
                    label="Out"
                    value={parsed.outs}
                    ariaName={`${product.name} restock`}
                    disabled={caseOnly}
                    disabledReason="Case only"
                    onFocusChange={(focused) => {
                      if (focused) {
                        casesAnchorRef.current.set(product.id, parsed.cases);
                      } else {
                        casesAnchorRef.current.delete(product.id);
                      }
                    }}
                    onChange={(nextOut) => {
                      const anchorCes = casesAnchorRef.current.get(product.id) ?? parsed.cases;
                      updateUnits(
                        product.id,
                        toBaseUnits(anchorCes, nextOut, product.unitsPerCase, true)
                      );
                    }}
                  />
                </div>
              </div>
            );
          })}
          {sortedProducts.length === 0 && (
            <div className="rounded-xl border border-line bg-surface-subtle p-6 text-center text-[13px] font-medium text-ink-muted">
              No matching SKUs found for "{query}".
            </div>
          )}
        </div>
      </div>
    </BottomSheet>

      <BarcodeScanner
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScan={handleScan}
        title="Scan Restock Items"
        subtitle="Scan item after item — quantities stack on this restock slip"
        doneLabel="Back to Slip"
        banner={
          unknownBarcode ? (
            <div className="space-y-2 rounded-xl border border-danger-border bg-danger-soft p-2.5">
              <p className="inline-flex items-center gap-1.5 text-[12px] font-extrabold text-danger">
                Barcode not found · <span className="tabular-nums">{unknownBarcode}</span>
              </p>
              <p className="text-[11px] font-semibold text-danger/90">
                Add this product in Stock Control first, then scan again to receive it.
              </p>
              <button
                type="button"
                onClick={() => setUnknownBarcode(null)}
                className="min-h-[38px] w-full rounded-lg border border-danger-border bg-surface text-[11px] font-extrabold text-danger"
              >
                Retry
              </button>
            </div>
          ) : null
        }
        summary={
          <div className="rounded-xl border border-surface/25 bg-ink/80 px-3 py-2 backdrop-blur-sm">
            <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wide text-surface/65">
              <span>Restock slip</span>
              <span className="tabular-nums">
                {selectedSummary.lines} SKU{selectedSummary.lines === 1 ? '' : 's'}
              </span>
            </div>
            <div className="mt-0.5 flex items-end justify-between gap-2">
              <p className="text-[18px] font-extrabold leading-none text-surface tabular-nums">
                +{formatUgx(selectedSummary.totalValue)}
              </p>
              <span className="text-[10px] font-semibold text-surface/65 tabular-nums">
                {selectedSummary.totalUnits} pcs
              </span>
            </div>
            {lastScan && (
              <p className="mt-1 truncate text-[10px] font-bold text-sky">
                Last: +{lastScan.units} {lastScan.name}
              </p>
            )}
          </div>
        }
      />
    </>
  );
}
