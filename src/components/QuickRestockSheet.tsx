import { ArrowRight, CheckCheck, PackagePlus, ScanBarcode, TrendingUp } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { BottomSheet } from './BottomSheet';
import { NumericInput } from './NumericInput';
import { formatSkuCode, formatUgx } from '../domain/format';
import { formatCasesAndOut, isCaseOnly, safeMultiplier } from '../domain/units';
import type { Product, ProductPackBarcode } from '../types/domain';

export interface QuickRestockSubmit {
  /** Packs received (e.g. 2 cartons) */
  packs: number;
  /** Base units in the selected pack */
  packUnits: number;
  /** Label of the selected pack */
  packLabel: string;
  /** Base loose units added to stock */
  addedUnits: number;
  /** Supplier cost for one full case in UGX (null keeps previous cost) */
  costPerCaseUgx: number | null;
  /** Selling price per full case in UGX */
  cesPrice: number;
  /** Selling price per loose piece in UGX (0 = case only) */
  outPrice: number;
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

interface PackOption {
  label: string;
  units: number;
}

function packsForProduct(product: Product, scannedPack?: ProductPackBarcode | null): PackOption[] {
  const unitsPerCase = safeMultiplier(product.unitsPerCase);
  const options: PackOption[] = [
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
 * Quantity + cost + selling prices are editable with a live margin preview; both save
 * buttons write through the atomic scan-to-receive ledger path.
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
  const [packs, setPacks] = useState('1');
  const [packUnits, setPackUnits] = useState(1);
  const [costInput, setCostInput] = useState('');
  const [cesPriceInput, setCesPriceInput] = useState('');
  const [outPriceInput, setOutPriceInput] = useState('');
  const [savingMode, setSavingMode] = useState<'next' | 'done' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const unitsPerCase = product ? safeMultiplier(product.unitsPerCase) : 1;

  useEffect(() => {
    if (!open || !product) return;
    const options = packsForProduct(product, scannedPack);
    const defaultUnits = Math.max(
      1,
      Math.floor(scannedPack?.units ?? product.lastReceivedPackUnits ?? unitsPerCase)
    );
    const matched = options.some((o) => o.units === defaultUnits) ? defaultUnits : options[0].units;
    setPackUnits(matched);
    setPacks('1');
    const lastCostPerCase =
      product.lastCostPerCaseUgx ??
      (product.weightedUnitCostUgx
        ? Math.round(product.weightedUnitCostUgx * unitsPerCase)
        : product.cesPrice);
    const defaultCost = lastCostPerCase
      ? Math.max(0, Math.round((lastCostPerCase / unitsPerCase) * matched))
      : 0;
    setCostInput(defaultCost ? String(defaultCost) : '');
    setCesPriceInput(String(product.cesPrice));
    setOutPriceInput(product.outPrice > 0 ? String(product.outPrice) : '');
    setError(null);
    setSavingMode(null);
  }, [open, product, scannedPack, unitsPerCase]);

  const packOptions = useMemo(
    () => (product ? packsForProduct(product, scannedPack) : []),
    [product, scannedPack]
  );

  if (!product) return null;

  const caseOnly = isCaseOnly(product);
  const packCount = Math.max(0, Math.floor(Number(packs) || 0));
  const addedUnits = packCount * packUnits;
  const newStock = stockOnHand + addedUnits;

  const costValue = Math.max(0, Number(costInput) || 0);
  const costPerCase = costValue > 0 ? (costValue / packUnits) * unitsPerCase : null;
  const unitCost = costValue > 0 ? costValue / packUnits : 0;

  const cesPrice = Math.max(0, Math.round(Number(cesPriceInput) || 0));
  const outPrice = caseOnly ? 0 : Math.max(0, Math.round(Number(outPriceInput) || 0));

  const cesMarginPct =
    costPerCase && cesPrice > 0 && costPerCase > 0
      ? ((cesPrice - costPerCase) / cesPrice) * 100
      : null;
  const outMarginPct =
    costValue > 0 && outPrice > 0 && unitCost > 0
      ? ((outPrice - unitCost) / outPrice) * 100
      : null;

  const packLabel =
    packOptions.find((o) => o.units === packUnits)?.label ?? `Pack (${packUnits} pcs)`;

  const handleSave = async (mode: 'next' | 'done') => {
    if (savingMode) return;
    if (!Number.isFinite(packCount) || packCount < 1) {
      setError('Enter how many packs were received (at least 1).');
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
          packs: packCount,
          packUnits,
          packLabel,
          addedUnits,
          costPerCaseUgx: costPerCase,
          cesPrice,
          outPrice,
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

        {/* Pack size */}
        <div>
          <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-ink-muted">
            Pack size received
          </p>
          <div className="grid grid-cols-2 gap-2">
            {packOptions.map((option) => {
              const selected = option.units === packUnits;
              return (
                <button
                  key={`${option.label}-${option.units}`}
                  type="button"
                  onClick={() => {
                    setPackUnits(option.units);
                    if (costValue > 0) {
                      const nextDefault = Math.round(unitCost * option.units);
                      setCostInput(nextDefault ? String(nextDefault) : '');
                    }
                  }}
                  aria-pressed={selected}
                  className={`min-h-[44px] rounded-xl border px-2.5 text-[12px] font-bold ${
                    selected
                      ? 'border-sky bg-sky text-surface'
                      : 'border-line-strong bg-surface text-ink-secondary'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Quantity received */}
        <div className="rounded-xl border border-line bg-surface p-3">
          <div className="flex items-end justify-between gap-2">
            <label
              htmlFor="quick-restock-qty"
              className="text-[11px] font-bold uppercase tracking-wide text-ink-muted"
            >
              Quantity received
            </label>
            <span className="text-[11px] font-bold text-sky tabular-nums">
              = {addedUnits} pcs
            </span>
          </div>
          <div className="mt-1.5 flex items-center gap-2">
            <div className="grid flex-1 grid-cols-[44px_1fr_44px] overflow-hidden rounded-xl border border-line-strong bg-surface">
              <button
                type="button"
                onClick={() => setPacks(String(Math.max(1, packCount - 1)))}
                aria-label="Decrease packs received"
                className="min-h-[52px] border-r border-line bg-surface-subtle text-[18px] font-bold text-ink active:bg-line"
              >
                −
              </button>
              <NumericInput
                id="quick-restock-qty"
                value={packCount}
                onChange={(next) => setPacks(String(next))}
                min={1}
                max={9999}
                autoFocus
                ariaLabel={`Quantity received in ${packLabel}`}
                inputClassName="min-h-[52px] w-full border-0 bg-surface p-0 text-[20px] font-extrabold text-ink focus:bg-sky-soft/50 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setPacks(String(packCount + 1))}
                aria-label="Increase packs received"
                className="min-h-[52px] border-l border-line bg-surface-subtle text-[18px] font-bold text-ink active:bg-line"
              >
                +
              </button>
            </div>
            <span className="shrink-0 text-[11px] font-bold text-ink-secondary">
              × {packLabel}
            </span>
          </div>
          <p className="mt-1.5 text-[11px] font-semibold text-ink-secondary tabular-nums">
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
              Cost price · {packUnits === unitsPerCase ? 'per case' : 'per piece'} (UGX)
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
              {costValue > 0
                ? `Unit cost ${formatUgx(unitCost)} · weighted after save recalculated`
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
            Add {addedUnits} pcs to {product.name}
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
