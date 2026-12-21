import { Search, Plus, Edit3, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { CategoryPills, type CategoryFilter } from '../components/CategoryPills';
import { SkuEditorSheet } from '../components/SkuEditorSheet';
import { formatSkuCode, formatUgx } from '../domain/format';
import { isCaseOnly, resolveAutoPackSize } from '../domain/units';
import { CATEGORIES, type Product, type ReindexStrategy, type StockMovement } from '../types/domain';
import type { RouteDaySummary } from '../domain/ledger';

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
}

export function CatalogScreen({
  products,
  allMovements,
  summary,
  focusProductId,
  onClearFocus,
  onSaveProduct,
  onDeleteCustom,
}: CatalogScreenProps) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('All');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorMode, setEditorMode] = useState<'add' | 'edit'>('add');
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);

  useEffect(() => {
    if (!focusProductId) return;
    const found = products.find((p) => p.id === focusProductId);
    if (found) {
      setEditingProduct(found);
      setEditorMode('edit');
      setEditorOpen(true);
    }
    onClearFocus?.();
  }, [focusProductId, products, onClearFocus]);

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
        String(p.code) === q
      );
    });
  }, [products, query, category]);

  const nextCode = useMemo(() => {
    return products.reduce((max, p) => Math.max(max, p.code), 0) + 1;
  }, [products]);

  const openAdd = () => {
    setEditingProduct(null);
    setEditorMode('add');
    setEditorOpen(true);
  };

  const openEdit = (product: Product) => {
    setEditingProduct(product);
    setEditorMode('edit');
    setEditorOpen(true);
  };

  return (
    <div className="space-y-3 px-4 pb-8 pt-3">
      {/* Header Summary + Add SKU CTA */}
      <section className="flex items-center justify-between gap-3 rounded-2xl border border-line-strong bg-surface p-4">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
            Price &amp; Catalog Manager
          </p>
          <p className="mt-0.5 text-[22px] font-extrabold tracking-tight text-ink tabular-nums">
            {products.length} SKUs
          </p>
          <p className="text-[11px] font-medium text-ink-secondary tabular-nums">
            {products.length - summary.caseOnlyCount} loose-enabled · {summary.caseOnlyCount}{' '}
            case-only
          </p>
        </div>
        <button
          type="button"
          onClick={openAdd}
          className="inline-flex min-h-[48px] shrink-0 items-center gap-1.5 rounded-xl bg-accent px-4 text-[14px] font-bold text-surface active:bg-accent-hover"
        >
          <Plus className="h-4 w-4" strokeWidth={2.6} />
          Add SKU
        </button>
      </section>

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
            placeholder="Search SKU name, category, or #code..."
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
        Showing {filteredProducts.length} of {products.length} SKUs · Tap any row to edit
      </p>

      {/* SKU List */}
      <div className="space-y-2">
        {filteredProducts.map((product) => {
          const caseOnly = isCaseOnly(product);
          return (
            <button
              key={product.id}
              type="button"
              onClick={() => openEdit(product)}
              className="w-full rounded-xl border border-line bg-surface p-3.5 text-left transition-colors hover:border-line-strong active:bg-surface-subtle"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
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
                </div>
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-line bg-surface-subtle text-ink-secondary">
                  <Edit3 className="h-4 w-4" strokeWidth={2.2} />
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
            </button>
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
        onClose={() => setEditorOpen(false)}
        onSave={onSaveProduct}
        onDeleteCustom={onDeleteCustom}
      />
    </div>
  );
}
