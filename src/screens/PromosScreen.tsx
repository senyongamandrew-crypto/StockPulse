import { Plus, Copy, Edit3, Trash2, RotateCcw, Tag } from 'lucide-react';
import { useMemo, useState } from 'react';
import { BottomSheet } from '../components/BottomSheet';
import { PromoEditorSheet } from '../components/PromoEditorSheet';
import {
  formatPromoRuleSummary,
  formatPromoScaleExample,
  getPromoQualifyingIds,
  isGroupPromo,
  promoTypeLabel,
} from '../domain/promotions';
import { createId, type RouteDaySummary } from '../domain/ledger';
import { formatCasesAndOut, safeMultiplier } from '../domain/units';
import type { Product, Promotion } from '../types/domain';

interface PromosScreenProps {
  promotions: Promotion[];
  products: Product[];
  summary: RouteDaySummary;
  onSavePromotion: (promo: Promotion) => Promise<void>;
  onTogglePromotion: (promo: Promotion) => Promise<void>;
  onDeletePromotion: (promo: Promotion) => Promise<void>;
  onRestoreDefaults: () => Promise<void>;
}

type PromoFilter = 'all' | 'active' | 'paused';

export function PromosScreen({
  promotions,
  products,
  summary,
  onSavePromotion,
  onTogglePromotion,
  onDeletePromotion,
  onRestoreDefaults,
}: PromosScreenProps) {
  const [filter, setFilter] = useState<PromoFilter>('all');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorMode, setEditorMode] = useState<'add' | 'edit'>('add');
  const [editingPromo, setEditingPromo] = useState<Promotion | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Promotion | null>(null);

  const productById = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products]
  );

  const activeCount = useMemo(
    () => promotions.filter((p) => p.active).length,
    [promotions]
  );
  const pausedCount = promotions.length - activeCount;

  const filtered = useMemo(() => {
    if (filter === 'active') return promotions.filter((p) => p.active);
    if (filter === 'paused') return promotions.filter((p) => !p.active);
    return promotions;
  }, [promotions, filter]);

  const handleDuplicate = async (promo: Promotion) => {
    const nowIso = new Date().toISOString();
    await onSavePromotion({
      ...promo,
      id: createId('promo'),
      name: `${promo.name} (Copy)`,
      active: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  };

  return (
    <div className="space-y-3 px-4 pb-8 pt-3">
      {/* Header Summary */}
      <section className="flex items-center justify-between gap-3 rounded-2xl border border-line-strong bg-surface p-4">
        <div>
          <p className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
            Promotion Master
          </p>
          <p className="mt-0.5 text-[22px] font-extrabold tracking-tight text-ink tabular-nums">
            {activeCount} Active
          </p>
          <p className="text-[11px] font-medium text-ink-secondary tabular-nums">
            {promotions.length} total rule{promotions.length === 1 ? '' : 's'} · {pausedCount} paused
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditingPromo(null);
            setEditorMode('add');
            setEditorOpen(true);
          }}
          className="inline-flex min-h-[48px] shrink-0 items-center gap-1.5 rounded-xl bg-accent px-4 text-[14px] font-bold text-surface active:bg-accent-hover"
        >
          <Plus className="h-4 w-4" strokeWidth={2.6} />
          New Promo
        </button>
      </section>

      {/* Filter Segmented Bar */}
      <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-line bg-surface-subtle p-1">
        {(
          [
            { id: 'all', label: `All (${promotions.length})` },
            { id: 'active', label: `Active (${activeCount})` },
            { id: 'paused', label: `Paused (${pausedCount})` },
          ] as const
        ).map((tab) => {
          const isSelected = filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`min-h-[38px] rounded-lg px-2 text-[12px] font-bold transition-colors ${
                isSelected
                  ? 'border border-line-strong bg-surface text-ink'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Promo Cards */}
      <div className="space-y-2.5">
        {filtered.map((promo) => {
          const isGroup = isGroupPromo(promo);
          const qualifyingIds = getPromoQualifyingIds(promo);
          const triggerPos = summary.byProductId.get(promo.triggerProductId);
          const triggerMult = triggerPos?.product.unitsPerCase ?? 1;
          const availUnits = triggerPos?.netUnits ?? 0;
          const combinedGroupCases = isGroup
            ? Math.round(
                qualifyingIds.reduce((sum, id) => {
                  const pos = summary.byProductId.get(id);
                  if (!pos || pos.netUnits <= 0) return sum;
                  return sum + pos.netUnits / safeMultiplier(pos.product.unitsPerCase);
                }, 0) * 10
              ) / 10
            : 0;

          return (
            <article
              key={promo.id}
              className={`rounded-2xl border p-4 transition-colors ${
                promo.active
                  ? 'border-accent-border border-l-4 border-l-accent bg-surface'
                  : 'border-line bg-surface-subtle/50'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                        promo.type === 'cross_product'
                          ? 'border-accent-border bg-accent-soft text-accent'
                          : 'border-line bg-surface-subtle text-ink-secondary'
                      }`}
                    >
                      {promoTypeLabel(promo.type)}
                    </span>
                    {isGroup && (
                      <span className="rounded border border-accent-border bg-accent-soft px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-accent">
                        Mix &amp; Match · {qualifyingIds.length} SKUs
                      </span>
                    )}
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                        promo.active
                          ? 'bg-ok-soft text-ok'
                          : 'bg-surface-subtle text-ink-muted'
                      }`}
                    >
                      {promo.active ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                  <h2 className="mt-1.5 text-[15px] font-extrabold leading-snug text-ink">
                    {promo.name}
                  </h2>
                </div>

                {/* High-contrast accessible toggle switch */}
                <button
                  type="button"
                  role="switch"
                  aria-checked={promo.active}
                  aria-label={`Toggle ${promo.name}`}
                  onClick={() => void onTogglePromotion(promo)}
                  className={`relative inline-flex h-[32px] w-[54px] shrink-0 items-center rounded-full border p-0.5 transition-colors ${
                    promo.active
                      ? 'border-accent bg-accent'
                      : 'border-line-strong bg-surface-subtle'
                  }`}
                >
                  <span
                    className={`h-[26px] w-[26px] rounded-full bg-surface shadow-xs transition-transform ${
                      promo.active ? 'translate-x-[22px]' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              <p className="mt-2 rounded-lg border border-line bg-surface-subtle/60 px-3 py-2 text-[13px] font-bold text-ink">
                {formatPromoRuleSummary(promo, productById)}
              </p>

              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-ink-muted tabular-nums">
                <span>{formatPromoScaleExample(promo, productById)}</span>
                <span>
                  {isGroup ? (
                    <>
                      Group on van:{' '}
                      <strong className="text-ink">{combinedGroupCases} Ces</strong>
                    </>
                  ) : (
                    <>
                      On van:{' '}
                      <strong className="text-ink">
                        {formatCasesAndOut(availUnits, triggerMult)}
                      </strong>
                    </>
                  )}
                </span>
              </div>

              {promo.note && (
                <p className="mt-1.5 text-[11px] text-ink-secondary">{promo.note}</p>
              )}

              <div className="mt-3 grid grid-cols-3 gap-2 border-t border-line pt-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setEditingPromo(promo);
                    setEditorMode('edit');
                    setEditorOpen(true);
                  }}
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2 text-[12px] font-bold text-ink active:bg-surface-subtle"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => void handleDuplicate(promo)}
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-surface px-2 text-[12px] font-bold text-ink active:bg-surface-subtle"
                >
                  <Copy className="h-3.5 w-3.5" />
                  Duplicate
                </button>
                <button
                  type="button"
                  onClick={() => setDeleteTarget(promo)}
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-danger-border bg-danger-soft px-2 text-[12px] font-bold text-danger"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </button>
              </div>
            </article>
          );
        })}

        {filtered.length === 0 && (
          <div className="rounded-2xl border border-line bg-surface p-6 text-center">
            <Tag className="mx-auto h-6 w-6 text-ink-muted" />
            <p className="mt-2 text-[14px] font-bold text-ink">
              {promotions.length === 0
                ? 'No promotions configured'
                : `No ${filter} promotions`}
            </p>
            <p className="mt-1 text-[12px] font-medium text-ink-muted">
              Create a rule or restore the 3 standard Harris International example rules.
            </p>
          </div>
        )}
      </div>

      {/* Restore Defaults Shortcut */}
      <button
        type="button"
        onClick={() => void onRestoreDefaults()}
        className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-line-strong bg-surface px-3 text-[12px] font-bold text-ink-secondary active:bg-surface-subtle"
      >
        <RotateCcw className="h-3.5 w-3.5" />
        Restore 3 Default Promotions
      </button>

      <PromoEditorSheet
        open={editorOpen}
        mode={editorMode}
        promo={editingPromo}
        products={products}
        onClose={() => setEditorOpen(false)}
        onSave={onSavePromotion}
      />

      <BottomSheet
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Delete Promotion Rule?"
        subtitle="Completed receipts keep their saved promo snapshots"
        footer={
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setDeleteTarget(null)}
              className="min-h-[48px] rounded-xl border border-line-strong bg-surface px-4 text-[14px] font-bold text-ink"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={async () => {
                if (deleteTarget) await onDeletePromotion(deleteTarget);
                setDeleteTarget(null);
              }}
              className="min-h-[48px] rounded-xl bg-danger px-4 text-[14px] font-bold text-surface"
            >
              Delete Rule
            </button>
          </div>
        }
      >
        {deleteTarget && (
          <p className="text-[13px] leading-relaxed text-ink-secondary">
            Remove <strong className="text-ink">{deleteTarget.name}</strong> from the Promotion
            Master? You can pause it instead if it might return later this week.
          </p>
        )}
      </BottomSheet>
    </div>
  );
}
