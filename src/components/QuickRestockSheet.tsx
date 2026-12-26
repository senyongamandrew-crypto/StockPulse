import { ArrowRight, CheckCheck, PackagePlus, ScanBarcode, TrendingUp } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { BottomSheet } from './BottomSheet';
import { NumericInput } from './NumericInput';
import { formatSkuCode, formatUgx } from '../domain/format';
import { formatCasesAndOut, fromBaseUnits, isCaseOnly, safeMultiplier } from '../domain/units';
import type { Product, ProductPackBarcode } from '../types/domain';

export interface QuickRestockSubmit {
  /** Base loose units received (pieces) */
  units: number;
  /** Supplier cost for one full case in UGX (null keeps the previous cost) */
  costPerCaseUgx: number | null;
  /** Selling price per full case in UGX */
  cesPrice: number;
  /** Selling price per loose piece in UGX (0 = case only) */
  outPrice: number;
  /** Human-readable receipt note for the ledger movement */
  note: string;
}

interface QuickRestockSheetProps {
  open: boolean;
  product: Product | null;
  /** Barcode that opened the sheet (audit trail) */
  scannedBarcode?: string | null;
  /** Pack matched by the barcode (e.g. carton barcode) */
  scannedPack?: ProductPackBarcode | null;
  /** Current stock on hand in base units */
  stockOnHand: number;
  onClose: () => void;
  onSave: (input: QuickRestockSubmit, mode: 'next' | 'done') => Promise<void>;
}

interface PackQuickAdd {
  label: string;
  units: number;
}

function packQuickAdds(product: Product, scannedPack?: ProductPackBarcode | null): PackQuickAdd[] {
  const unitsPerCase = safeMultiplier(product.unitsPerCase);
  const options: PackQuickAdd[] = [
    {
      label: unitsPerCase === 1 ? 'Case (1 pc)' : `Carton (${unitsPerCase} pcs)`,
      units: unitsPerCase,
    },
  ];
  if (!isCaseOnly(product) && unitsPerCase > 1) {
    options.push({ label: 'Single Piece (1)', units: 1 });
  }
  for (const pack of product.packBarcodes ?? []) {
    const units = Math.max(1, Math.floor(pack.units || 1));
    if (options.some((o) => o.units === units)) continue;
    options.push({ label: pack.label?.trim() || `Pack (${units} pcs)`, units });
  }
  if (scannedPack) {
    const units = Math.max(1, Math.floor(scannedPack.units || 1));
    if (!options.some((o) => o.units === units)) {
      options.push({ label: scannedPack.label?.trim() || `Pack (${units} pcs)`, units });
    }
  }
  return options;
}

/**
 * Quick Restock Sheet — opened the moment a known barcode is scanned in Stock Control.
 *
 * Quantity is entered in base pieces (so 12 then 6 totals 18), with one-tap pack chips
 * (carton / single piece / pack barcode) to add a whole pack in a single tap. Cost and
 * selling prices stay editable with a live margin preview; both save buttons write through
 * the atomic scan-to-receive ledger path.
 */
export function QuickRestockSheet({
  open,
  product,
  scannedBarcode,
  scannedPack,
  stockOnHand,
  onClose,
  onSave,
}: QuickRestockSheetProps) {
  const [qtyInput, setQtyInput] = useState('0');
  const [costInput, setCostInput] = useState('');
  const [cesPriceInput, setCesPriceInput] = useState('');
  const [outPriceInput, setOutPriceInput] = useState('');
  const [savingMode, setSavingMode] = useState<'next' | 'done' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const unitsPerCase = product ? safeMultiplier(product.unitsPerCase) : 1;

  useEffect(() => {
    if (!open || !product) return;
    const lastPack = Math.max(
      1,
      Math.floor(scannedPack?.units ?? product.lastReceivedPackUnits ?? unitsPerCase)
    );
    setQtyInput(String(lastPack));
    const lastCostPerCase =
      product.lastCostPerCaseUgx ??
      (product.weightedUnitCostUgx
        ? Math.round(product.weightedUnitCostUgx * unitsPerCase)
        : product.cesPrice);
    setCostInput(lastCostPerCase ? String(Math.max(0, Math.round(lastCostPerCase))) : '');
    setCesPriceInput(String(product.cesPrice));
    setOutPriceInput(product.outPrice > 0 ? String(product.outPrice) : '');
    setError(null);
    setSavingMode(null);
  }, [open, product, scannedPack, unitsPerCase]);

  const quickAdds = useMemo(
    () => (product ? packQuickAdds(product, scannedPack) : []),
    [product, scannedPack]
  );

  if (!product) return null;

  const caseOnly = isCaseOnly(product);
  const units = Math.max(0, Math.floor(Number(qtyInput) || 0));
  const newStock = stockOnHand + units;
  const parsed = fromBaseUnits(units, unitsPerCase);

  const costPerCaseValue = Math.max(0, Math.round(Number(costInput) || 0));
  const costPerCase = costPerCaseValue > 0 ? costPerCaseValue : null;
  const unitCost = costPerCaseValue > 0 ? costPerCaseValue / unitsPerCase : 0;

  const cesPrice = Math.max(0, Math.round(Number(cesPriceInput) || 0));
  const outPrice = caseOnly ? 0 : Math.max(0, Math.round(Number(outPriceInput) || 0));

  const cesMarginPct =
    costPerCase && cesPrice > 0 ? ((cesPrice - costPerCase) / cesPrice) * 100 : null;
  const outMarginPct =
    unitCost > 0 && outPrice > 0 ? ((outPrice - unitCost) / outPrice) * 100 : null;

  const addPack = (packUnits: number) => {
    setQtyInput(String(Math.max(0, units + packUnits)));
    setError(null);
  };

  const handleSave = async (mode: 'next' | 'done') => {
    if (savingMode) return;
    if (units < 1) {
      setError('Enter how many pieces were received (at least 1).');
      return;
    }
    if (cesPrice <= 0) {
      setError('Case selling price must be greater than 0 UGX.');
      return;
    }
    if (!caseOnly && outPrice <= 0) {
      setError('Enter a loose Out price, or tick Case only to disable loose sales.');
      return;
    }
    setError(null);
    setSavingMode(mode);
    try {
      await onSave(
        {
          units,
          costPerCaseUgx: costPerCase,
          cesPrice,
          outPrice,
          note: `Scan-to-receive · ${units} pcs (${parsed.cases} Ces, ${parsed.outs} Out)`,
        },
        mode
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save this receipt.');
    } finally {
      setSavingMode(null);
    }
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Quick Restock"
      subtitle="Scanned item found · stock + prices update together"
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
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={savingMode !== null}
              onClick={() => void handleSave('next')}
              className="inline-flex min-h-[48px] items-center justify-center gap-1 rounded-xl bg-sky px-2.5 text-[12px] font-extrabold leading-tight text-surface active:bg-sky-hover disabled:opacity-50"
            >
              <ScanBarcode className="h-4 w-4" strokeWidth={2.4} />
              {savingMode === 'next' ? 'Saving…' : 'Save & Scan Next'}
            </button>
            <button
              type="button"
              disabled={savingMode !== null}
              onClick={() => void handleSave('done')}
              className="inline-flex min-h-[48px] items-center justify-center gap-1 rounded-xl bg-accent px-2.5 text-[12px] font-extrabold leading-tight text-surface active:bg-accent-hover disabled:opacity-50"
            >
              <CheckCheck className="h-4 w-4" strokeWidth={2.4} />
              {savingMode === 'done' ? 'Saving…' : 'Save & Done'}
            </button>
          </div>
          <p className="text-center text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
            Atomic receipt · movement logged with before / added / after qty
          </p>
        </div>
      }
    >
      <div className="space-y-3.5">
        {/* Product identity + current stock */}
        <div className="rounded-xl border border-sky-border bg-sky-soft/60 p-3">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="rounded bg-surface px-1.5 py-0.5 text-[10px] font-bold text-ink-secondary tabular-nums">
                  {formatSkuCode(product.code)}
                </span>
                <p className="truncate text-[15px] font-bold text-ink">{product.name}</p>
              </div>
              <p className="mt-1 inline-flex flex-wrap items-center gap-1.5 text-[11px] font-semibold text-ink-secondary tabular-nums">
                <span className="inline-flex items-center gap-1 rounded border border-sky-border bg-surface px-1.5 py-0.5 font-bold text-sky">
                  <ScanBarcode className="h-3 w-3" />
                  {scannedBarcode ?? product.barcode ?? 'No barcode'}
                </span>
                <span>{product.unitsPerCase}/ces</span>
                {caseOnly && <span className="font-bold text-warn">Case only</span>}
              </p>
            </div>
            <div className="shrink-0 text-right">
              <p className="text-[10px] font-bold uppercase tracking-wide text-ink-muted">
                On hand
              </p>
              <p className="text-[13px] font-extrabold text-ink tabular-nums">
                {formatCasesAndOut(stockOnHand, unitsPerCase)}
              </p>
              <p className="text-[10px] font-semibold text-ink-muted tabular-nums">
                {stockOnHand} base pcs
              </p>
            </div>
          </div>
        </div>

        {/* Quantity received in pieces + pack quick-add */}
        <div className="rounded-xl border border-line bg-surface p-3">
          <div className="flex items-end justify-between gap-2">
            <label
              htmlFor="quick-restock-qty"
              className="text-[11px] font-bold uppercase tracking-wide text-ink-muted"
            >
              Quantity received (pcs)
            </label>
            <span className="text-[11px] font-bold text-sky tabular-nums">
              = {parsed.cases} Ces, {parsed.outs} Out
            </span>
          </div>
          <div className="mt-1.5 grid grid-cols-[44px_1fr_44px] overflow-hidden rounded-xl border border-line-strong bg-surface">
            <button
              type="button"
              onClick={() => setQtyInput(String(Math.max(0, units - 1)))}
              aria-label="Decrease pieces received"
              className="min-h-[52px] border-r border-line bg-surface-subtle text-[18px] font-bold text-ink active:bg-line"
            >
              −
            </button>
            <NumericInput
              id="quick-restock-qty"
              value={units}
              onChange={(next) => setQtyInput(String(next))}
              min={0}
              max={999999}
              autoFocus
              ariaLabel="Quantity received in pieces"
              inputClassName="min-h-[52px] w-full border-0 bg-surface p-0 text-[20px] font-extrabold text-ink focus:bg-sky-soft/50 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setQtyInput(String(units + 1))}
              aria-label="Increase pieces received"
              className="min-h-[52px] border-l border-line bg-surface-subtle text-[18px] font-bold text-ink active:bg-line"
            >
              +
            </button>
          </div>

          <p className="mb-1 mt-2 text-[10px] font-bold uppercase tracking-wide text-ink-muted">
            Quick add pack size
          </p>
          <div className="flex flex-wrap gap-1.5">
            {quickAdds.map((option) => (
              <button
                key={`${option.label}-${option.units}`}
                type="button"
                onClick={() => addPack(option.units)}
                className="min-h-[36px] rounded-lg border border-sky-border bg-sky-soft px-2.5 text-[11px] font-bold text-sky active:bg-sky active:text-surface"
              >
                + {option.label}
              </button>
            ))}
          </div>

          <p className="mt-2 text-[11px] font-semibold text-ink-secondary tabular-nums">
            Stock after save: {formatCasesAndOut(stockOnHand, unitsPerCase)} →{' '}
            <strong className="text-ink">{formatCasesAndOut(newStock, unitsPerCase)}</strong>
          </p>
        </div>

        {/* Cost + selling prices */}
        <div className="space-y-2.5 rounded-xl border border-line bg-surface-subtle/60 p-3">
          <div>
            <label
              htmlFor="quick-restock-cost"
              className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ink-muted"
            >
              Cost price · per case (UGX)
            </label>
            <input
              id="quick-restock-cost"
              type="number"
              inputMode="numeric"
              min={0}
              value={costInput}
              onChange={(e) => setCostInput(e.target.value)}
              placeholder="Last purchase cost"
              className="min-h-[44px] w-full rounded-lg border border-line-strong bg-surface px-3 text-[15px] font-bold text-ink tabular-nums focus:border-accent focus:outline-none"
            />
            <p className="mt-1 text-[10px] font-semibold text-ink-muted tabular-nums">
              {costPerCase
                ? `Unit cost ${formatUgx(unitCost)} · weighted average recalculated on save`
                : 'Leave blank to keep the previous cost'}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label
                htmlFor="quick-restock-ces"
                className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ink-muted"
              >
                Selling price · Ces
              </label>
              <input
                id="quick-restock-ces"
                type="number"
                inputMode="numeric"
                min={0}
                value={cesPriceInput}
                onChange={(e) => setCesPriceInput(e.target.value)}
                className="min-h-[44px] w-full rounded-lg border border-line-strong bg-surface px-3 text-[15px] font-bold text-ink tabular-nums focus:border-accent focus:outline-none"
              />
            </div>
            <div>
              <label
                htmlFor="quick-restock-out"
                className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ink-muted"
              >
                Selling price · Out
              </label>
              <input
                id="quick-restock-out"
                type="number"
                inputMode="numeric"
                min={0}
                disabled={caseOnly}
                value={caseOnly ? '' : outPriceInput}
                onChange={(e) => setOutPriceInput(e.target.value)}
                placeholder={caseOnly ? 'Case only' : 'Loose price'}
                className="min-h-[44px] w-full rounded-lg border border-line-strong bg-surface px-3 text-[15px] font-bold text-ink tabular-nums focus:border-accent focus:outline-none disabled:border-dashed disabled:border-warn-border disabled:bg-warn-soft disabled:text-warn"
              />
            </div>
          </div>

          <div className="flex items-center justify-between gap-2 rounded-lg border border-accent-border bg-accent-soft px-2.5 py-1.5">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-accent">
              <TrendingUp className="h-3.5 w-3.5" />
              Live margin
            </span>
            <span className="text-[11px] font-extrabold text-accent tabular-nums">
              {cesMarginPct === null ? '—' : `Ces ${cesMarginPct.toFixed(1)}%`}
              {caseOnly || outMarginPct === null
                ? ''
                : ` · Out ${outMarginPct.toFixed(1)}%`}
            </span>
          </div>
        </div>

        <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2">
          <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-ink-muted">
            <PackagePlus className="h-3.5 w-3.5" />
            Add {units} pcs to {product.name}
          </span>
          <span className="inline-flex items-center gap-1 text-[12px] font-extrabold text-sky tabular-nums">
            {formatCasesAndOut(newStock, unitsPerCase)}
            <ArrowRight className="h-3.5 w-3.5" />
          </span>
        </div>
      </div>
    </BottomSheet>
  );
}
