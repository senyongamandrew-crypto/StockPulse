import { RotateCcw, Trash2, AlertTriangle } from 'lucide-react';
import { useEffect, useState } from 'react';
import { BottomSheet } from './BottomSheet';
import { formatSkuCode, formatUgx } from '../domain/format';
import { deriveDefaultTierPrices, PRICE_TIER_LABELS } from '../domain/pricing';
import {
  calculateStockValue,
  deriveUnitsPerCase,
  effectiveUnitPrice,
  formatCasesAndOut,
  reindexStockUnits,
} from '../domain/units';
import {
  CATEGORIES,
  PRICE_TIERS,
  type PriceTier,
  type Product,
  type ProductCategory,
  type ReindexStrategy,
  type TierPrice,
} from '../types/domain';

interface SkuEditorSheetProps {
  open: boolean;
  mode: 'add' | 'edit';
  product?: Product | null;
  nextCode: number;
  currentDayNetUnits?: number;
  hasAnyMovements?: boolean;
  onClose: () => void;
  onSave: (
    product: Product,
    options?: { previousUnitsPerCase?: number; reindexStrategy?: ReindexStrategy }
  ) => Promise<void>;
  onDeleteCustom?: (product: Product) => Promise<void>;
}

const PACK_PRESETS = [1, 5, 6, 10, 11, 12, 16, 24, 30];

export function SkuEditorSheet({
  open,
  mode,
  product,
  nextCode,
  currentDayNetUnits = 0,
  hasAnyMovements = false,
  onClose,
  onSave,
  onDeleteCustom,
}: SkuEditorSheetProps) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<ProductCategory>('Sodas & Sparkling');
  const [cesPriceInput, setCesPriceInput] = useState('');
  const [outPriceInput, setOutPriceInput] = useState('');
  const [caseOnly, setCaseOnly] = useState(false);
  const [isCustomPack, setIsCustomPack] = useState(false);
  const [packInput, setPackInput] = useState('12');
  const [tierOverrides, setTierOverrides] = useState<
    Partial<Record<PriceTier, { ces: string; out: string }>>
  >({});
  const [reindexStrategy, setReindexStrategy] = useState<ReindexStrategy>('preserve_cases_out');
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setConfirmDelete(false);
    setReindexStrategy('preserve_cases_out');
    if (mode === 'edit' && product) {
      setName(product.name);
      setCategory(product.category);
      setCesPriceInput(String(product.cesPrice));
      setCaseOnly(product.outPrice <= 0);
      setOutPriceInput(product.outPrice > 0 ? String(product.outPrice) : '');
      setIsCustomPack(product.isUnitsPerCaseCustom);
      setPackInput(String(product.unitsPerCase));
      const initialOverrides: Partial<Record<PriceTier, { ces: string; out: string }>> = {};
      if (product.tierPrices) {
        for (const t of PRICE_TIERS) {
          const tp = product.tierPrices[t];
          if (tp && t !== 'wholesale') {
            initialOverrides[t] = { ces: String(tp.cesPrice), out: tp.outPrice > 0 ? String(tp.outPrice) : '' };
          }
        }
      }
      setTierOverrides(initialOverrides);
    } else {
      setName('');
      setCategory('Sodas & Sparkling');
      setCesPriceInput('');
      setOutPriceInput('');
      setCaseOnly(false);
      setIsCustomPack(false);
      setPackInput('12');
      setTierOverrides({});
    }
  }, [open, mode, product]);

  const cesPrice = Math.max(0, Math.round(Number(cesPriceInput) || 0));
  const rawOutPrice = caseOnly ? 0 : Math.max(0, Math.round(Number(outPriceInput) || 0));
  const autoMultiplier =
    rawOutPrice > 0
      ? deriveUnitsPerCase(cesPrice, rawOutPrice)
      : caseOnly
        ? 1
        : 12; // Editable default 12 when Out Price is blank on a new non-case-only SKU

  const effectivePack = isCustomPack
    ? Math.max(1, Math.floor(Number(packInput) || 1))
    : autoMultiplier;

  const impliedUnitRate = effectiveUnitPrice({
    cesPrice,
    unitsPerCase: effectivePack,
  });

  const multiplierChangedWithStock =
    mode === 'edit' &&
    Boolean(product) &&
    currentDayNetUnits > 0 &&
    product!.unitsPerCase !== effectivePack;

  const handleSave = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Enter a product name.');
      return;
    }
    if (!Number.isFinite(Number(cesPriceInput)) || cesPrice <= 0) {
      setError('Case (Ces) price must be greater than 0 UGX.');
      return;
    }
    if (!caseOnly && outPriceInput.trim() !== '' && rawOutPrice < 0) {
      setError('Out price cannot be negative.');
      return;
    }
    if (!Number.isFinite(effectivePack) || effectivePack < 1) {
      setError('Units per case must be at least 1.');
      return;
    }

    setError(null);
    setSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const nextCaseOnly = caseOnly || rawOutPrice <= 0;
      const customTiers: Partial<Record<PriceTier, TierPrice>> = {};
      for (const t of PRICE_TIERS) {
        if (t === 'wholesale') continue;
        const entry = tierOverrides[t];
        if (entry && entry.ces.trim() !== '') {
          const parsedCes = Math.max(0, Math.round(Number(entry.ces) || 0));
          const parsedOut = nextCaseOnly
            ? 0
            : Math.max(0, Math.round(Number(entry.out) || 0));
          if (parsedCes > 0) {
            customTiers[t] = { cesPrice: parsedCes, outPrice: parsedOut };
          }
        }
      }
      const hasCustomTiers = Object.keys(customTiers).length > 0;
      const saved: Product =
        mode === 'edit' && product
          ? {
              ...product,
              name: trimmedName,
              category,
              cesPrice,
              outPrice: nextCaseOnly ? 0 : rawOutPrice,
              unitsPerCase: effectivePack,
              isUnitsPerCaseCustom: isCustomPack,
              tierPrices: hasCustomTiers ? customTiers : undefined,
              updatedAt: nowIso,
            }
          : {
              id: `sku-custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              code: nextCode,
              name: trimmedName,
              category,
              cesPrice,
              outPrice: nextCaseOnly ? 0 : rawOutPrice,
              unitsPerCase: effectivePack,
              isUnitsPerCaseCustom: isCustomPack,
              tierPrices: hasCustomTiers ? customTiers : undefined,
              isBuiltIn: false,
              createdAt: nowIso,
              updatedAt: nowIso,
            };

      await onSave(
        saved,
        mode === 'edit' && product
          ? {
              previousUnitsPerCase: product.unitsPerCase,
              reindexStrategy,
            }
          : undefined
      );
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={mode === 'edit' && product ? `Edit ${formatSkuCode(product.code)}` : 'Add New SKU'}
      subtitle={
        mode === 'edit' && product
          ? product.isBuiltIn
            ? 'Built-in Harris International catalog item'
            : 'Custom catalog item'
          : `Will be assigned ${formatSkuCode(nextCode)}`
      }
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
          <div className="grid grid-cols-[1fr_2fr] gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[48px] rounded-xl border border-line-strong bg-surface px-4 text-[14px] font-bold text-ink active:bg-surface-subtle"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="min-h-[48px] rounded-xl bg-accent px-4 text-[14px] font-bold text-surface active:bg-accent-hover disabled:opacity-50"
            >
              {saving ? 'Saving...' : mode === 'edit' ? 'Save Changes' : 'Add SKU to Catalog'}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        <div>
          <label
            htmlFor="sku-name"
            className="mb-1 block text-[12px] font-bold text-ink-secondary"
          >
            Product Name
          </label>
          <input
            id="sku-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., Rock boom 500ml"
            className="min-h-[46px] w-full rounded-xl border border-line-strong bg-surface px-3 text-[15px] font-semibold text-ink placeholder:text-ink-muted/70 focus:border-accent focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="sku-category"
            className="mb-1 block text-[12px] font-bold text-ink-secondary"
          >
            Category
          </label>
          <select
            id="sku-category"
            value={category}
            onChange={(e) => setCategory(e.target.value as ProductCategory)}
            className="min-h-[46px] w-full rounded-xl border border-line-strong bg-surface px-3 text-[15px] font-semibold text-ink focus:border-accent focus:outline-none"
          >
            {CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label
              htmlFor="sku-ces-price"
              className="mb-1 block text-[12px] font-bold text-ink-secondary"
            >
              Ces Price (UGX)
            </label>
            <input
              id="sku-ces-price"
              type="number"
              inputMode="numeric"
              min={0}
              value={cesPriceInput}
              onChange={(e) => setCesPriceInput(e.target.value)}
              placeholder="10000"
              className="min-h-[46px] w-full rounded-xl border border-line-strong bg-surface px-3 text-[16px] font-bold text-ink tabular-nums focus:border-accent focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="sku-out-price"
              className="mb-1 block text-[12px] font-bold text-ink-secondary"
            >
              Out Price (UGX)
            </label>
            <input
              id="sku-out-price"
              type="number"
              inputMode="numeric"
              min={0}
              disabled={caseOnly}
              value={caseOnly ? '' : outPriceInput}
              onChange={(e) => setOutPriceInput(e.target.value)}
              placeholder={caseOnly ? 'Case only' : '1000'}
              className="min-h-[46px] w-full rounded-xl border border-line-strong bg-surface px-3 text-[16px] font-bold text-ink tabular-nums focus:border-accent focus:outline-none disabled:border-dashed disabled:border-warn-border disabled:bg-warn-soft disabled:text-warn"
            />
          </div>
        </div>

        <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 rounded-xl border border-line bg-surface-subtle/70 px-3 py-2">
          <div>
            <p className="text-[13px] font-bold text-ink">Case-only SKU</p>
            <p className="text-[11px] font-medium text-ink-muted">
              Sets Out price to 0 and disables loose piece sales
            </p>
          </div>
          <input
            type="checkbox"
            checked={caseOnly}
            onChange={(e) => {
              const checked = e.target.checked;
              setCaseOnly(checked);
              if (checked) {
                setOutPriceInput('');
                if (!isCustomPack) setPackInput('1');
              } else if (!isCustomPack) {
                setPackInput(String(autoMultiplier));
              }
            }}
            className="h-5 w-5 shrink-0 accent-accent"
          />
        </label>

        <div className="rounded-xl border border-line bg-surface p-3.5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div>
              <label
                htmlFor="sku-pack"
                className="block text-[12px] font-bold text-ink-secondary"
              >
                Units per Case (Pack Multiplier)
              </label>
              <p className="text-[11px] font-medium text-ink-muted tabular-nums">
                {rawOutPrice > 0
                  ? `Auto: Math.round(${formatUgx(cesPrice, false)} / ${formatUgx(rawOutPrice, false)}) = ${autoMultiplier}`
                  : caseOnly
                    ? 'Auto: 1 unit/case while case-only (editable)'
                    : 'Auto default: 12 (no Out price set yet)'}
              </p>
            </div>
            {isCustomPack && (
              <button
                type="button"
                onClick={() => {
                  setIsCustomPack(false);
                  setPackInput(String(autoMultiplier));
                }}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-line-strong bg-surface-subtle px-2.5 text-[11px] font-bold text-ink"
              >
                <RotateCcw className="h-3 w-3" />
                Use Auto ({autoMultiplier})
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <input
              id="sku-pack"
              type="number"
              inputMode="numeric"
              min={1}
              value={isCustomPack ? packInput : String(autoMultiplier)}
              onChange={(e) => {
                setIsCustomPack(true);
                setPackInput(e.target.value);
              }}
              className="min-h-[46px] w-28 rounded-xl border border-line-strong bg-surface px-3 text-[16px] font-bold text-ink tabular-nums focus:border-accent focus:outline-none"
            />
            <div className="text-[12px] font-medium text-ink-secondary">
              <p className="tabular-nums">
                Effective rate:{' '}
                <strong className="font-bold text-ink">
                  {formatUgx(impliedUnitRate)} / unit
                </strong>
              </p>
              <p className="text-[11px] text-ink-muted">
                Mode: {isCustomPack ? 'Custom override' : 'Auto-calculated'}
              </p>
            </div>
          </div>

          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {PACK_PRESETS.map((preset) => {
              const selected = effectivePack === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setIsCustomPack(preset !== autoMultiplier);
                    setPackInput(String(preset));
                  }}
                  className={`min-h-[32px] min-w-[38px] rounded-md border px-2 text-[12px] font-bold tabular-nums ${
                    selected
                      ? 'border-accent bg-accent text-surface'
                      : 'border-line bg-surface-subtle text-ink-secondary'
                  }`}
                >
                  {preset}
                </button>
              );
            })}
          </div>
        </div>

        {multiplierChangedWithStock && product && (
          <div className="space-y-2 rounded-xl border border-warn-border bg-warn-soft p-3.5">
            <div className="flex items-start gap-2 text-[12px] font-bold text-warn">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2.3} />
              <span>
                Active route stock exists ({formatCasesAndOut(currentDayNetUnits, product.unitsPerCase)}
                ). Choose how to re-index it:
              </span>
            </div>

            {(['preserve_cases_out', 'preserve_total_units'] as const).map((strategy) => {
              const nextUnits = reindexStockUnits(
                currentDayNetUnits,
                product.unitsPerCase,
                effectivePack,
                strategy
              );
              const nextVal = calculateStockValue(nextUnits, {
                cesPrice,
                outPrice: caseOnly ? 0 : rawOutPrice,
                unitsPerCase: effectivePack,
              });
              const selected = reindexStrategy === strategy;
              return (
                <label
                  key={strategy}
                  className={`flex cursor-pointer items-start gap-2.5 rounded-lg border p-2.5 ${
                    selected
                      ? 'border-accent bg-surface'
                      : 'border-warn-border/60 bg-surface/60'
                  }`}
                >
                  <input
                    type="radio"
                    name="reindex-strategy"
                    checked={selected}
                    onChange={() => setReindexStrategy(strategy)}
                    className="mt-1 accent-accent"
                  />
                  <div className="text-[12px]">
                    <p className="font-bold text-ink">
                      {strategy === 'preserve_cases_out'
                        ? 'Keep Ces & Out counts'
                        : 'Keep total base units'}
                    </p>
                    <p className="text-ink-secondary tabular-nums">
                      Becomes {formatCasesAndOut(nextUnits, effectivePack)} ({nextUnits} base
                      units · {formatUgx(nextVal)})
                    </p>
                  </div>
                </label>
              );
            })}
          </div>
        )}

        {/* Multi-Tier Pricing Overrides */}
        {cesPrice > 0 && (
          <details className="rounded-xl border border-line bg-surface-subtle/60 p-3">
            <summary className="cursor-pointer text-[12px] font-bold text-accent">
              Customer Price Tiers (Retail / Distributor / Key Account)
            </summary>
            <div className="mt-2.5 space-y-2">
              <p className="text-[10px] text-ink-muted">
                Wholesale uses the base Ces/Out prices above. Leave overrides blank to use default
                tier formulas (Retail +10%, Key Account -3%, Distributor -5%).
              </p>
              {(() => {
                const derived = deriveDefaultTierPrices({
                  cesPrice,
                  outPrice: caseOnly ? 0 : rawOutPrice,
                });
                return (['retail', 'key_account', 'distributor'] as const).map((tier) => (
                  <div key={tier} className="grid grid-cols-[1.1fr_1fr_1fr] items-center gap-1.5">
                    <span className="text-[11px] font-bold text-ink">
                      {PRICE_TIER_LABELS[tier]}
                    </span>
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      placeholder={`Ces ${derived[tier].cesPrice}`}
                      value={tierOverrides[tier]?.ces ?? ''}
                      onChange={(e) =>
                        setTierOverrides((prev) => ({
                          ...prev,
                          [tier]: { ces: e.target.value, out: prev[tier]?.out ?? '' },
                        }))
                      }
                      className="min-h-[36px] rounded-lg border border-line bg-surface px-2 text-[11px] font-semibold text-ink tabular-nums"
                    />
                    <input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      disabled={caseOnly}
                      placeholder={caseOnly ? 'Case only' : `Out ${derived[tier].outPrice}`}
                      value={caseOnly ? '' : tierOverrides[tier]?.out ?? ''}
                      onChange={(e) =>
                        setTierOverrides((prev) => ({
                          ...prev,
                          [tier]: { ces: prev[tier]?.ces ?? '', out: e.target.value },
                        }))
                      }
                      className="min-h-[36px] rounded-lg border border-line bg-surface px-2 text-[11px] font-semibold text-ink tabular-nums disabled:opacity-50"
                    />
                  </div>
                ));
              })()}
            </div>
          </details>
        )}

        {mode === 'edit' && product && !product.isBuiltIn && onDeleteCustom && (
          <div className="border-t border-line pt-3">
            {hasAnyMovements ? (
              <p className="text-[12px] font-medium text-ink-muted">
                This custom SKU has recorded ledger movements and cannot be deleted. You can
                still edit its prices or name anytime.
              </p>
            ) : !confirmDelete ? (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-lg border border-danger-border bg-danger-soft px-3 text-[12px] font-bold text-danger"
              >
                <Trash2 className="h-4 w-4" />
                Delete Custom SKU
              </button>
            ) : (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-danger-border bg-danger-soft p-2.5">
                <span className="text-[12px] font-bold text-danger">Delete permanently?</span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="min-h-[34px] rounded-md border border-line-strong bg-surface px-2.5 text-[12px] font-bold text-ink"
                  >
                    No
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await onDeleteCustom(product);
                      onClose();
                    }}
                    className="min-h-[34px] rounded-md bg-danger px-3 text-[12px] font-bold text-surface"
                  >
                    Delete
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </BottomSheet>
  );
}
