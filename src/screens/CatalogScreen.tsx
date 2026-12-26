import { Barcode, Edit3, PackagePlus, Plus, ScanBarcode, Search, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { BarcodeScanner, type ScanFeedback } from '../components/BarcodeScanner';
import { CategoryPills, type CategoryFilter } from '../components/CategoryPills';
import { QuickRestockSheet, type QuickRestockSubmit } from '../components/QuickRestockSheet';
import { SkuEditorSheet, type SkuSaveOptions } from '../components/SkuEditorSheet';
import {
  countBarcodedProducts,
  findProductByBarcode,
  normalizeBarcode,
  productBarcodeEntries,
} from '../domain/barcodes';
import { formatSkuCode, formatUgx } from '../domain/format';
import { formatCasesAndOut, isCaseOnly, resolveAutoPackSize } from '../domain/units';
import { useKeyboardWedgeScanner } from '../hooks/useKeyboardWedgeScanner';
import {
  CATEGORIES,
  type Product,
  type ProductPackBarcode,
  type ReindexStrategy,
  type StockMovement,
} from '../types/domain';
import type { RouteDaySummary } from '../domain/ledger';

export interface QuickRestockRequest {
  productId: string;
  packs: number;
  packUnits: number;
  packLabel: string;
  addedUnits: number;
  costPerCaseUgx: number | null;
  cesPrice: number;
  outPrice: number;
  scannedBarcode?: string;
  note?: string;
}

interface CatalogScreenProps {
  products: Product[];
  allMovements: StockMovement[];
  summary: RouteDaySummary;
  focusProductId?: string | null;
  onClearFocus?: () => void;
  onSaveProduct: (
    product: Product,
    options?: { previousUnitsPerCase?: number; reindexStrategy?: ReindexStrategy }
  ) => Promise<void>;
  onDeleteCustom: (product: Product) => Promise<void>;
  /** Atomic scan-to-receive write (stock + prices + weighted cost + audit movement) */
  onQuickRestock: (request: QuickRestockRequest) => Promise<unknown>;
  /** Barcode handed over from the Till "Add to Stock" action */
  initialBarcode?: string | null;
  onClearInitialBarcode?: () => void;
}

type ScannerPurpose = 'receive' | 'sku';

export function CatalogScreen({
  products,
  allMovements,
  summary,
  focusProductId,
  onClearFocus,
  onSaveProduct,
  onDeleteCustom,
  onQuickRestock,
  initialBarcode,
  onClearInitialBarcode,
}: CatalogScreenProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('All');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorMode, setEditorMode] = useState<'add' | 'edit'>('add');
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [editorBarcode, setEditorBarcode] = useState<string | null>(null);
  const [editorBarcodeLocked, setEditorBarcodeLocked] = useState(false);
  const [resumeScanAfterEditor, setResumeScanAfterEditor] = useState(false);

  const [scannerOpen, setScannerOpen] = useState(false);
  const [scannerPurpose, setScannerPurpose] = useState<ScannerPurpose>('receive');
  const [scanSessionActive, setScanSessionActive] = useState(false);

  const [quickProduct, setQuickProduct] = useState<Product | null>(null);
  const [quickPack, setQuickPack] = useState<ProductPackBarcode | null>(null);
  const [quickBarcode, setQuickBarcode] = useState<string | null>(null);

  const barcodedCount = useMemo(() => countBarcodedProducts(products), [products]);

  useEffect(() => {
    if (!focusProductId) return;
    const found = products.find((p) => p.id === focusProductId);
    if (found) {
      setEditingProduct(found);
      setEditorMode('edit');
      setEditorBarcode(null);
      setEditorBarcodeLocked(false);
      setEditorOpen(true);
    }
    onClearFocus?.();
  }, [focusProductId, products, onClearFocus]);

  /* Barcode handed over from the Till "Add to Stock" action */
  useEffect(() => {
    if (!initialBarcode) return;
    const code = normalizeBarcode(initialBarcode);
    const existing = findProductByBarcode(products, code);
    if (existing) {
      setQuickProduct(existing.product);
      setQuickPack(existing.pack);
      setQuickBarcode(existing.barcode);
    } else {
      setEditingProduct(null);
      setEditorMode('add');
      setEditorBarcode(code);
      setEditorBarcodeLocked(true);
      setResumeScanAfterEditor(false);
      setEditorOpen(true);
    }
    onClearInitialBarcode?.();
  }, [initialBarcode, products, onClearInitialBarcode]);

  const movementProductIds = useMemo(
    () => new Set(allMovements.map((m) => m.productId)),
    [allMovements]
  );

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

  const filteredProducts = useMemo(() => {
    const q = query.trim().toLowerCase();
    return products.filter((p) => {
      if (category === 'Case Only' && !isCaseOnly(p)) return false;
      if (category !== 'All' && category !== 'Case Only' && p.category !== category) {
        return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        formatSkuCode(p.code).includes(q) ||
        String(p.code) === q ||
        productBarcodeEntries(p).some((entry) => entry.barcode.toLowerCase().includes(q))
      );
    });
  }, [products, query, category]);

  const nextCode = useMemo(() => {
    return products.reduce((max, p) => Math.max(max, p.code), 0) + 1;
  }, [products]);

  const openAdd = () => {
    setEditingProduct(null);
    setEditorMode('add');
    setEditorBarcode(null);
    setEditorBarcodeLocked(false);
    setResumeScanAfterEditor(false);
    setEditorOpen(true);
  };

  /** Open Quick Restock for a known SKU without scanning (fallback for missing labels). */
  const openQuickFor = (product: Product) => {
    setQuickProduct(product);
    setQuickPack(null);
    setQuickBarcode(normalizeBarcode(product.barcode ?? ''));
  };

  const openEdit = (product: Product) => {
    setEditingProduct(product);
    setEditorMode('edit');
    setEditorBarcode(null);
    setEditorBarcodeLocked(false);
    setEditorOpen(true);
  };

  const openScanner = (purpose: ScannerPurpose = 'receive') => {
    setScannerPurpose(purpose);
    setScannerOpen(true);
  };

  /** Smart routing for a barcode detected in Stock Control (camera or laser wedge). */
  const routeScannedCode = useCallback(
    (raw: string) => {
      const code = normalizeBarcode(raw);
      if (!code) return;
      const match = findProductByBarcode(products, code);
      setScanSessionActive(true);
      if (match) {
        setQuickProduct(match.product);
        setQuickPack(match.pack);
        setQuickBarcode(match.barcode);
        setScannerOpen(false);
        return;
      }
      // New barcode: jump straight into Add New Product with the barcode pre-filled + locked
      setEditingProduct(null);
      setEditorMode('add');
      setEditorBarcode(code);
      setEditorBarcodeLocked(true);
      setResumeScanAfterEditor(true);
      setEditorOpen(true);
      setScannerOpen(false);
    },
    [products]
  );

  const handleScannerScan = (code: string): ScanFeedback => {
    if (scannerPurpose === 'sku') {
      setEditorBarcode(normalizeBarcode(code));
      setEditorBarcodeLocked(false);
      setScannerOpen(false);
      return { status: 'ok' };
    }
    routeScannedCode(code);
    return { status: 'ok' };
  };

  /** Hands-free USB/Bluetooth laser scanners while no sheet or camera is open. */
  useKeyboardWedgeScanner({
    enabled: !scannerOpen && !editorOpen && !quickProduct,
    onScan: routeScannedCode,
  });

  const quickStockOnHand = quickProduct
    ? summary.byProductId.get(quickProduct.id)?.netUnits ?? 0
    : 0;

  const handleQuickSave = async (input: QuickRestockSubmit, mode: 'next' | 'done') => {
    if (!quickProduct) return;
    const unitsPerCase = Math.max(1, quickProduct.unitsPerCase);
    await onQuickRestock({
      productId: quickProduct.id,
      packs: Math.floor(input.units / unitsPerCase),
      packUnits: unitsPerCase,
      packLabel: `Carton (${unitsPerCase} pcs)`,
      addedUnits: input.units,
      costPerCaseUgx: input.costPerCaseUgx,
      cesPrice: input.cesPrice,
      outPrice: input.outPrice,
      scannedBarcode: quickBarcode ?? quickProduct.barcode,
      note: input.note,
    });
    setQuickProduct(null);
    setQuickPack(null);
    setQuickBarcode(null);
    if (mode === 'next') {
      setScannerPurpose('receive');
      setScannerOpen(true);
    } else {
      setScanSessionActive(false);
    }
  };

  const handleSaveProduct = async (product: Product, options?: SkuSaveOptions) => {
    await onSaveProduct(
      product,
      options
        ? {
            previousUnitsPerCase: options.previousUnitsPerCase,
            reindexStrategy: options.reindexStrategy,
          }
        : undefined
    );
    // New SKU with a first delivery: record the stock atomically right after creation.
    if (options?.initialStock && options.initialStock.units > 0) {
      const unitsPerCase = Math.max(1, product.unitsPerCase);
      await onQuickRestock({
        productId: product.id,
        packs: Math.floor(options.initialStock.units / unitsPerCase),
        packUnits: unitsPerCase,
        packLabel: `Carton (${unitsPerCase} pcs)`,
        addedUnits: options.initialStock.units,
        costPerCaseUgx: options.initialStock.costPerCaseUgx,
        cesPrice: product.cesPrice,
        outPrice: product.outPrice,
        scannedBarcode: product.barcode,
        note: `Opening stock · ${options.initialStock.units} pcs`,
      });
    }
    const cameFromReceiving =
      resumeScanAfterEditor || (scanSessionActive && !options?.previousUnitsPerCase);
    if (cameFromReceiving) {
      setResumeScanAfterEditor(false);
      setScanSessionActive(true);
      setScannerPurpose('receive');
      setScannerOpen(true);
    }
  };

  return (
    <div className="space-y-3 px-4 pb-8 pt-3">
      {/* Header Summary + Scan / Add SKU CTAs */}
      <section className="rounded-2xl border border-line-strong bg-surface p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
              Stock Control · Price &amp; Catalog
            </p>
            <p className="mt-0.5 text-[22px] font-extrabold tracking-tight text-ink tabular-nums">
              {products.length} SKUs
            </p>
            <p className="text-[11px] font-medium text-ink-secondary tabular-nums">
              {products.length - summary.caseOnlyCount} loose-enabled · {summary.caseOnlyCount}{' '}
              case-only
            </p>
          </div>
          <div className="shrink-0 rounded-lg border border-sky-border bg-sky-soft px-2 py-1.5 text-right">
            <p className="text-[10px] font-bold uppercase tracking-wide text-sky">Barcodes</p>
            <p className="text-[13px] font-extrabold text-sky tabular-nums">
              {barcodedCount}/{products.length}
            </p>
          </div>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => openScanner('receive')}
            className="inline-flex min-h-[52px] items-center justify-center gap-1.5 rounded-xl bg-sky px-3 text-[13px] font-extrabold text-surface shadow-sm active:bg-sky-hover"
          >
            <ScanBarcode className="h-4 w-4" strokeWidth={2.5} />
            Scan to receive
          </button>
          <button
            type="button"
            onClick={openAdd}
            className="inline-flex min-h-[52px] items-center justify-center gap-1.5 rounded-xl bg-accent px-3 text-[13px] font-extrabold text-surface active:bg-accent-hover"
          >
            <Plus className="h-4 w-4" strokeWidth={2.6} />
            Add SKU
          </button>
        </div>
      </section>

      {scanSessionActive && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-sky-border bg-sky-soft px-3 py-2">
          <span className="inline-flex min-w-0 items-center gap-1.5 text-[11px] font-bold text-sky">
            <PackagePlus className="h-3.5 w-3.5 shrink-0" />
            Receiving session active · laser scanners work hands-free
          </span>
          <button
            type="button"
            onClick={() => setScanSessionActive(false)}
            className="shrink-0 rounded-md border border-sky-border bg-surface px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-sky"
          >
            End
          </button>
        </div>
      )}

      {/* Search + Category Filters */}
      <div className="space-y-2.5">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
            strokeWidth={2.2}
          />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search name, #code, or scan barcode…"
            aria-label="Search catalog SKUs"
            className="min-h-[46px] w-full rounded-xl border border-line-strong bg-surface pl-9 pr-9 text-[15px] font-medium text-ink placeholder:text-ink-muted/75 focus:border-accent focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear catalog search"
              className="absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-subtle hover:text-ink"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <CategoryPills
          options={categoryOptions}
          selected={category}
          onSelect={setCategory}
        />
      </div>

      <p className="px-0.5 text-[12px] font-semibold text-ink-muted">
        Showing {filteredProducts.length} of {products.length} SKUs · Tap to edit ·{' '}
        <span className="text-sky">⊞ Receive stock</span>
      </p>

      {/* SKU List */}
      <div className="space-y-2">
        {filteredProducts.map((product) => {
          const caseOnly = isCaseOnly(product);
          const primaryBarcode = normalizeBarcode(product.barcode ?? '');
          const packCount = product.packBarcodes?.length ?? 0;
          return (
            <div
              key={product.id}
              className="w-full rounded-xl border border-line bg-surface p-3.5 text-left transition-colors hover:border-line-strong"
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => openEdit(product)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded bg-surface-subtle px-1.5 py-0.5 text-[10px] font-bold text-ink-secondary tabular-nums">
                      {formatSkuCode(product.code)}
                    </span>
                    <span className="text-[15px] font-bold leading-snug text-ink">
                      {product.name}
                    </span>
                    {caseOnly && (
                      <span className="rounded border border-warn-border bg-warn-soft px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-warn">
                        Case Only
                      </span>
                    )}
                    {!product.isBuiltIn && (
                      <span className="rounded border border-accent-border bg-accent-soft px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-accent">
                        Custom
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[11px] font-medium text-ink-muted">
                    {product.category}
                  </p>
                </button>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openQuickFor(product)}
                    aria-label={`Receive stock for ${product.name}`}
                    title="Receive stock"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-sky-border bg-sky-soft text-sky"
                  >
                    <PackagePlus className="h-4 w-4" strokeWidth={2.3} />
                  </button>
                  <button
                    type="button"
                    onClick={() => openEdit(product)}
                    aria-label={`Edit ${product.name}`}
                    title="Edit SKU"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-surface-subtle text-ink-secondary"
                  >
                    <Edit3 className="h-4 w-4" strokeWidth={2.2} />
                  </button>
                </div>
              </div>

              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {primaryBarcode ? (
                  <span className="inline-flex items-center gap-1 rounded border border-sky-border bg-sky-soft px-1.5 py-0.5 text-[10px] font-bold text-sky tabular-nums">
                    <Barcode className="h-3 w-3" />
                    {primaryBarcode}
                  </span>
                ) : (
                  <span className="rounded border border-dashed border-line px-1.5 py-0.5 text-[10px] font-semibold text-ink-muted">
                    No barcode
                  </span>
                )}
                {packCount > 0 && (
                  <span className="rounded bg-surface-subtle px-1.5 py-0.5 text-[10px] font-bold text-ink-secondary">
                    +{packCount} pack barcode{packCount === 1 ? '' : 's'}
                  </span>
                )}
                <span className="rounded bg-surface-subtle px-1.5 py-0.5 text-[10px] font-bold text-ink-secondary tabular-nums">
                  On van: {formatCasesAndOut(
                    summary.byProductId.get(product.id)?.netUnits ?? 0,
                    product.unitsPerCase
                  )}
                </span>
              </div>

              <div className="mt-2.5 grid grid-cols-3 gap-2 border-t border-line pt-2.5 tabular-nums">
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wide text-ink-muted">
                    Ces Price
                  </p>
                  <p className="text-[13px] font-extrabold text-ink">
                    {formatUgx(product.cesPrice, false)}
                  </p>
                </div>
                <div>
                  <p className="text-[10px] font-bold uppercase tracking-wide text-ink-muted">
                    Out Price
                  </p>
                  <p
                    className={`text-[13px] font-extrabold ${
                      caseOnly ? 'text-warn' : 'text-ink'
                    }`}
                  >
                    {caseOnly ? 'Case only' : formatUgx(product.outPrice, false)}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-[10px] font-bold uppercase tracking-wide text-ink-muted">
                    Pack Size
                  </p>
                  <p className="text-[13px] font-extrabold text-ink">
                    {product.unitsPerCase} / ces{' '}
                    <span className="text-[10px] font-semibold text-ink-muted">
                      {product.isUnitsPerCaseCustom
                        ? 'Custom'
                        : `Auto · ${resolveAutoPackSize(product.name, { caseOnly }).ruleLabel}`}
                    </span>
                  </p>
                </div>
              </div>
            </div>
          );
        })}

        {filteredProducts.length === 0 && (
          <div className="rounded-2xl border border-line bg-surface p-8 text-center">
            <p className="text-[14px] font-bold text-ink">No matching SKUs</p>
            <p className="mt-1 text-[12px] font-medium text-ink-muted">
              Try a different search or tap Add SKU to create a new product.
            </p>
          </div>
        )}
      </div>

      <SkuEditorSheet
        open={editorOpen}
        mode={editorMode}
        product={editingProduct}
        nextCode={nextCode}
        currentDayNetUnits={
          editingProduct ? (summary.byProductId.get(editingProduct.id)?.netUnits ?? 0) : 0
        }
        hasAnyMovements={
          editingProduct ? movementProductIds.has(editingProduct.id) : false
        }
        products={products}
        initialBarcode={editorBarcode}
        barcodeLocked={editorBarcodeLocked}
        onRequestScan={() => openScanner('sku')}
        onOpenExistingProduct={(product) => {
          setEditorOpen(false);
          setQuickProduct(product);
          setQuickPack(null);
          setQuickBarcode(product.barcode ?? null);
        }}
        onClose={() => {
          setEditorOpen(false);
          setResumeScanAfterEditor(false);
        }}
        onSave={handleSaveProduct}
        onDeleteCustom={onDeleteCustom}
      />

      <QuickRestockSheet
        open={Boolean(quickProduct)}
        product={quickProduct}
        scannedBarcode={quickBarcode}
        scannedPack={quickPack}
        stockOnHand={quickStockOnHand}
        onClose={() => {
          setQuickProduct(null);
          setQuickPack(null);
          setQuickBarcode(null);
        }}
        onSave={handleQuickSave}
      />

      <BarcodeScanner
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScan={handleScannerScan}
        paused={Boolean(quickProduct)}
        title={scannerPurpose === 'sku' ? 'Scan SKU Barcode' : 'Scan to receive'}
        subtitle={
          scannerPurpose === 'sku'
            ? 'Point at the product label to fill the Barcode / SKU field'
            : 'Existing item → Quick Restock · New barcode → Add New Product'
        }
        doneLabel="Done"
      />
    </div>
  );
}
