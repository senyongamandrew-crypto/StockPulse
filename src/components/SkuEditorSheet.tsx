import { AlertTriangle, Edit3, Lock, PackagePlus, RotateCcw, ScanBarcode, Trash2 } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BottomSheet } from './BottomSheet';
import { findBarcodeOwner, normalizeBarcode, normalizePackBarcodes } from '../domain/barcodes';
import { formatSkuCode, formatUgx } from '../domain/format';
import {
  calculateStockValue,
  effectiveUnitPrice,
  formatCasesAndOut,
  PACK_SIZE_PRESETS,
  reindexStockUnits,
  resolveAutoPackSize,
} from '../domain/units';
import {
  CATEGORIES,
  type Product,
  type ProductCategory,
  type ProductPackBarcode,
  type ReindexStrategy,
} from '../types/domain';

export interface SkuSaveOptions {
  previousUnitsPerCase?: number;
  reindexStrategy?: ReindexStrategy;
  /** Optional first delivery recorded atomically right after the SKU is created */
  initialStock?: { units: number; costPerCaseUgx: number | null };
}

interface SkuEditorSheetProps {
  open: boolean;
  mode: 'add' | 'edit';
  product?: Product | null;
  nextCode: number;
  currentDayNetUnits?: number;
  hasAnyMovements?: boolean;
  /** Catalog used for the unique barcode guard */
  products?: Product[];
  /** Barcode captured by the shared <BarcodeScanner /> before the sheet opened */
  initialBarcode?: string | null;
  /** Locks the Barcode / SKU field (scan-to-create flow) until the operator taps edit */
  barcodeLocked?: boolean;
  /** Opens the shared scanner from beside the Barcode / SKU field */
  onRequestScan?: () => void;
  /** One-tap jump to the SKU that already owns a duplicate barcode */
  onOpenExistingProduct?: (product: Product) => void;
  onClose: () => void;
  onSave: (product: Product, options?: SkuSaveOptions) => Promise<void>;
  onDeleteCustom?: (product: Product) => Promise<void>;
}

interface PackDraft {
  key: string;
  barcode: string;
  label: string;
  units: string;
}

let packDraftSeq = 0;
const newPackDraft = (units: number): PackDraft => ({
  key: `pack-${(packDraftSeq += 1)}`,
  barcode: '',
  label: 'Carton',
  units: String(units),
});

export function SkuEditorSheet({
  open,
  mode,
  product,
  nextCode,
  currentDayNetUnits = 0,
  hasAnyMovements = false,
  products = [],
  initialBarcode,
  barcodeLocked = false,
  onRequestScan,
  onOpenExistingProduct,
  onClose,
  onSave,
  onDeleteCustom,
}: SkuEditorSheetProps) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState<ProductCategory>('Sodas & Sparkling');
  const [barcode, setBarcode] = useState('');
  const [isBarcodeLocked, setIsBarcodeLocked] = useState(false);
  const [packDrafts, setPackDrafts] = useState<PackDraft[]>([]);
  const [cesPriceInput, setCesPriceInput] = useState('');
  const [outPriceInput, setOutPriceInput] = useState('');
  const [caseOnly, setCaseOnly] = useState(false);
  const [isCustomPack, setIsCustomPack] = useState(false);
  const [packInput, setPackInput] = useState('12');
  const [reindexStrategy, setReindexStrategy] = useState<ReindexStrategy>('preserve_cases_out');
  const [openingQtyInput, setOpeningQtyInput] = useState('');
  const [openingCostInput, setOpeningCostInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [saving, setSaving] = useState(false);
  const nameInputRef = useRef<HTMLInputElement | null>(null);
  const openedWithBarcodeRef = useRef('');
  const openedLockedRef = useRef(false);
  const wasOpenRef = useRef(false);

  /* Capture the values the sheet opened with (a later in-sheet scan must not reset the form). */
  useEffect(() => {
    if (open && !wasOpenRef.current) {
      openedWithBarcodeRef.current = normalizeBarcode(initialBarcode ?? '');
      openedLockedRef.current = Boolean(initialBarcode) && barcodeLocked;
    }
    if (!open) {
      openedWithBarcodeRef.current = '';
      openedLockedRef.current = false;
    }
    wasOpenRef.current = open;
  }, [open, initialBarcode, barcodeLocked]);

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
      setOpeningQtyInput('');
      setOpeningCostInput('');
      setBarcode(normalizeBarcode(product.barcode ?? ''));
      setIsBarcodeLocked(false);
      setPackDrafts(
        (product.packBarcodes ?? []).map((pack) => ({
          key: `pack-${(packDraftSeq += 1)}`,
          barcode: pack.barcode,
          label: pack.label ?? 'Carton',
          units: String(pack.units),
        }))
      );
    } else {
      setName('');
      setCategory('Sodas & Sparkling');
      setCesPriceInput('');
      setOutPriceInput('');
      setCaseOnly(false);
      setIsCustomPack(false);
      setPackInput('12');
      setOpeningQtyInput('');
      setOpeningCostInput('');
      setBarcode(openedWithBarcodeRef.current);
      setIsBarcodeLocked(openedLockedRef.current);
      setPackDrafts([]);
    }
  }, [open, mode, product]);

  /* A barcode scanned while this sheet is already open fills the field (never wipes the form). */
  useEffect(() => {
    if (!open) return;
    const next = normalizeBarcode(initialBarcode ?? '');
    if (!next) return;
    if (next === openedWithBarcodeRef.current) return;
    openedWithBarcodeRef.current = next;
    setBarcode(next);
    setIsBarcodeLocked(false);
  }, [initialBarcode, open]);

  /* Scan-to-create: land the cursor on Product Name so the operator can type immediately. */
  useEffect(() => {
    if (!open || mode !== 'add' || !openedLockedRef.current) return;
    const timer = window.setTimeout(() => nameInputRef.current?.focus(), 180);
    return () => window.clearTimeout(timer);
  }, [open, mode]);

  const cesPrice = Math.max(0, Math.round(Number(cesPriceInput) || 0));
  const rawOutPrice = caseOnly ? 0 : Math.max(0, Math.round(Number(outPriceInput) || 0));
  const autoPack = resolveAutoPackSize(name, { caseOnly });
  const autoMultiplier = autoPack.unitsPerCase;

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

  const trimmedBarcode = normalizeBarcode(barcode);
  const barcodeConflict = useMemo(
    () =>
      trimmedBarcode ? findBarcodeOwner(products, trimmedBarcode, product?.id) : null,
    [products, trimmedBarcode, product?.id]
  );

  const packConflicts = useMemo(() => {
    const map = new Map<string, Product>();
    for (const draft of packDrafts) {
      const code = normalizeBarcode(draft.barcode);
      if (!code) continue;
      const owner = findBarcodeOwner(products, code, product?.id);
      if (owner) map.set(draft.key, owner.product);
    }
    return map;
  }, [packDrafts, products, product?.id]);

  const collectPackBarcodes = (): ProductPackBarcode[] => {
    const cleaned = packDrafts
      .map((draft) => ({
        barcode: normalizeBarcode(draft.barcode),
        label: draft.label.trim(),
        units: Math.max(1, Math.floor(Number(draft.units) || effectivePack)),
      }))
      .filter((pack) => pack.barcode.length > 0);
    return normalizePackBarcodes(cleaned) ?? [];
  };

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
    if (barcodeConflict) {
      setError(
        `Barcode ${trimmedBarcode} is already used by ${barcodeConflict.product.name}. Open that SKU to restock it instead.`
      );
      return;
    }
    if (packConflicts.size > 0) {
      const firstOwner = [...packConflicts.values()][0];
      setError(`A pack barcode is already used by ${firstOwner.name}. Remove or edit it first.`);
      return;
    }

    setError(null);
    setSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const nextCaseOnly = caseOnly || rawOutPrice <= 0;
      const packBarcodes = collectPackBarcodes();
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
              isBuiltIn: false,
              createdAt: nowIso,
              updatedAt: nowIso,
            };
      if (trimmedBarcode) saved.barcode = trimmedBarcode;
      else delete saved.barcode;
      if (packBarcodes.length > 0) saved.packBarcodes = packBarcodes;
      else delete saved.packBarcodes;

      const openingUnits = Math.max(0, Math.floor(Number(openingQtyInput) || 0));
      const openingCost = Math.max(0, Math.round(Number(openingCostInput) || 0));
      await onSave(
        saved,
        mode === 'edit' && product
          ? {
              previousUnitsPerCase: product.unitsPerCase,
              reindexStrategy,
            }
          : openingUnits > 0
            ? { initialStock: { units: openingUnits, costPerCaseUgx: openingCost > 0 ? openingCost : null } }
            : undefined
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save this SKU.');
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
              disabled={saving || Boolean(barcodeConflict)}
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
            ref={nameInputRef}
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g., Rock boom 500ml"
            className="min-h-[46px] w-full rounded-xl border border-line-strong bg-surface px-3 text-[15px] font-semibold text-ink placeholder:text-ink-muted/70 focus:border-accent focus:outline-none"
          />
        </div>

        {/* Barcode / SKU + shared scanner (same normalized field the Till searches) */}
        <div>
          <div className="mb-1 flex items-center justify-between gap-2">
            <label
              htmlFor="sku-barcode"
              className="block text-[12px] font-bold text-ink-secondary"
            >
              Barcode / SKU
            </label>
            {isBarcodeLocked && (
              <button
                type="button"
                onClick={() => setIsBarcodeLocked(false)}
                className="inline-flex items-center gap-1 rounded-md border border-sky-border bg-sky-soft px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-sky"
              >
                <Lock className="h-3 w-3" />
                Scanned · Edit
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <input
              id="sku-barcode"
              type="text"
              inputMode="numeric"
              autoComplete="off"
              readOnly={isBarcodeLocked}
              value={barcode}
              onChange={(e) => setBarcode(e.target.value)}
              placeholder="Scan or type EAN / UPC / Code128"
              className={`min-h-[46px] min-w-0 flex-1 rounded-xl border px-3 text-[15px] font-bold text-ink tabular-nums placeholder:font-medium placeholder:text-ink-muted/70 focus:border-accent focus:outline-none ${
                isBarcodeLocked
                  ? 'border-sky-border bg-sky-soft/60 text-sky'
                  : 'border-line-strong bg-surface'
              }`}
            />
            {onRequestScan && (
              <button
                type="button"
                onClick={onRequestScan}
                aria-label="Scan barcode with camera"
                className="inline-flex min-h-[46px] min-w-[46px] shrink-0 items-center justify-center gap-1 rounded-xl bg-sky px-3 text-[12px] font-extrabold text-surface active:bg-sky-hover"
              >
                <ScanBarcode className="h-4 w-4" strokeWidth={2.4} />
                Scan
              </button>
            )}
          </div>
          <p className="mt-1 text-[10px] font-medium text-ink-muted">
            Stored as a trimmed string so leading zeros survive · Till &amp; Stock share this field.
          </p>

          {isBarcodeLocked && mode === 'add' && (
            <div className="mt-2 flex items-start gap-1.5 rounded-lg border border-sky-border bg-sky-soft p-2.5 text-[11px] font-bold text-sky">
              <ScanBarcode className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              New barcode — not in stock yet. Name it to create the SKU; stock starts at 0.
            </div>
          )}

          {barcodeConflict && (
            <div className="mt-2 space-y-2 rounded-lg border border-warn-border bg-warn-soft p-2.5">
              <p className="inline-flex items-start gap-1.5 text-[12px] font-bold text-warn">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                Barcode already used by {barcodeConflict.product.name} (
                {formatSkuCode(barcodeConflict.product.code)})
              </p>
              {onOpenExistingProduct && (
                <button
                  type="button"
                  onClick={() => onOpenExistingProduct(barcodeConflict.product)}
                  className="min-h-[36px] rounded-lg bg-warn px-3 text-[11px] font-extrabold text-surface"
                >
                  Open &amp; restock {barcodeConflict.product.name}
                </button>
              )}
            </div>
          )}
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
                Auto: {autoMultiplier} {autoMultiplier === 1 ? 'pc' : 'pcs'}/case ({autoPack.ruleLabel})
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
            {PACK_SIZE_PRESETS.map((preset) => {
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

        {/* Alternate pack barcodes (carton EAN vs single-bottle EAN) */}
        <div className="space-y-2 rounded-xl border border-line bg-surface p-3.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-[12px] font-bold text-ink-secondary">Pack barcodes (optional)</p>
              <p className="text-[11px] font-medium text-ink-muted">
                Scan a carton barcode at the Till to add that whole pack.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setPackDrafts((prev) => [...prev, newPackDraft(effectivePack)])}
              className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg border border-sky-border bg-sky-soft px-2.5 text-[11px] font-bold text-sky"
            >
              <PackagePlus className="h-3.5 w-3.5" />
              Add pack
            </button>
          </div>

          {packDrafts.length === 0 ? (
            <p className="rounded-lg border border-dashed border-line px-2.5 py-2 text-[11px] font-medium text-ink-muted">
              No pack barcode yet — the base barcode above sells single pieces.
            </p>
          ) : (
            <div className="space-y-2">
              {packDrafts.map((draft) => {
                const conflict = packConflicts.get(draft.key);
                return (
                  <div key={draft.key} className="rounded-lg border border-line bg-surface-subtle/60 p-2">
                    <div className="flex gap-1.5">
                      <input
                        type="text"
                        inputMode="numeric"
                        value={draft.barcode}
                        onChange={(e) =>
                          setPackDrafts((prev) =>
                            prev.map((d) =>
                              d.key === draft.key ? { ...d, barcode: e.target.value } : d
                            )
                          )
                        }
                        placeholder="Pack barcode"
                        aria-label="Pack barcode"
                        className="min-h-[38px] min-w-0 flex-1 rounded-md border border-line-strong bg-surface px-2 text-[13px] font-bold text-ink tabular-nums"
                      />
                      <input
                        type="text"
                        value={draft.label}
                        onChange={(e) =>
                          setPackDrafts((prev) =>
                            prev.map((d) =>
                              d.key === draft.key ? { ...d, label: e.target.value } : d
                            )
                          )
                        }
                        placeholder="Label"
                        aria-label="Pack label"
                        className="min-h-[38px] w-24 shrink-0 rounded-md border border-line-strong bg-surface px-2 text-[12px] font-semibold text-ink"
                      />
                      <input
                        type="number"
                        inputMode="numeric"
                        min={1}
                        value={draft.units}
                        onChange={(e) =>
                          setPackDrafts((prev) =>
                            prev.map((d) =>
                              d.key === draft.key ? { ...d, units: e.target.value } : d
                            )
                          )
                        }
                        aria-label="Units in pack"
                        className="min-h-[38px] w-16 shrink-0 rounded-md border border-line-strong bg-surface px-2 text-center text-[13px] font-bold text-ink tabular-nums"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          setPackDrafts((prev) => prev.filter((d) => d.key !== draft.key))
                        }
                        aria-label="Remove pack barcode"
                        className="inline-flex min-h-[38px] w-9 shrink-0 items-center justify-center rounded-md border border-danger-border bg-danger-soft text-danger"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    {conflict && (
                      <p className="mt-1 inline-flex items-center gap-1 text-[10px] font-bold text-danger">
                        <AlertTriangle className="h-3 w-3" />
                        Already used by {conflict.name}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {mode === 'add' && !product && (
          <div className="space-y-2 rounded-xl border border-sky-border bg-sky-soft/40 p-3.5">
            <div>
              <p className="text-[12px] font-bold text-ink-secondary">
                Opening stock received (optional)
              </p>
              <p className="text-[11px] font-medium text-ink-muted">
                Record the first delivery in the same save — stock, cost and audit movement.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label
                  htmlFor="sku-opening-qty"
                  className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-ink-muted"
                >
                  Qty received (pcs)
                </label>
                <input
                  id="sku-opening-qty"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={openingQtyInput}
                  onChange={(e) => setOpeningQtyInput(e.target.value)}
                  placeholder="0"
                  className="min-h-[44px] w-full rounded-lg border border-line-strong bg-surface px-3 text-[15px] font-bold text-ink tabular-nums focus:border-accent focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="sku-opening-cost"
                  className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-ink-muted"
                >
                  Cost per case (UGX)
                </label>
                <input
                  id="sku-opening-cost"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={openingCostInput}
                  onChange={(e) => setOpeningCostInput(e.target.value)}
                  placeholder="Optional"
                  className="min-h-[44px] w-full rounded-lg border border-line-strong bg-surface px-3 text-[15px] font-bold text-ink tabular-nums focus:border-accent focus:outline-none"
                />
              </div>
            </div>
            <p className="text-[10px] font-semibold text-ink-muted tabular-nums">
              {Math.max(0, Math.floor(Number(openingQtyInput) || 0)) > 0
                ? `= ${formatCasesAndOut(
                    Math.max(0, Math.floor(Number(openingQtyInput) || 0)),
                    effectivePack
                  )} at ${effectivePack}/ces`
                : 'Leave 0 to create the SKU with no stock on the van.'}
            </p>
          </div>
        )}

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

        {mode === 'add' && !product && (
          <p className="flex items-center gap-1.5 rounded-lg border border-line bg-surface-subtle px-2.5 py-2 text-[11px] font-medium text-ink-secondary">
            <Edit3 className="h-3.5 w-3.5 shrink-0" />
            Scanned barcodes arrive pre-filled and locked — tap the lock badge to edit.
          </p>
        )}
      </div>
    </BottomSheet>
  );
}
