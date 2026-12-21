import { AlertTriangle, Check, Layers, Search, Sparkles, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { BottomSheet } from './BottomSheet';
import { formatSkuCode } from '../domain/format';
import {
  buildPromoGroupPresets,
  formatPromoRuleSummary,
  formatPromoScaleExample,
  isGroupPromo,
  promoTypeLabel,
} from '../domain/promotions';
import { createId } from '../domain/ledger';
import { isCaseOnly } from '../domain/units';
import type { Product, PromoQualifyingScope, PromoRuleType, Promotion } from '../types/domain';

interface PromoEditorSheetProps {
  open: boolean;
  mode: 'add' | 'edit';
  promo?: Promotion | null;
  products: Product[];
  onClose: () => void;
  onSave: (promo: Promotion) => Promise<void>;
}

const RULE_TYPES: ReadonlyArray<{
  value: PromoRuleType;
  title: string;
  hint: string;
}> = [
  {
    value: 'same_item_case',
    title: 'Same-Item Case',
    hint: 'Buy X Ces → Get Y Ces free',
  },
  {
    value: 'mixed_unit',
    title: 'Mixed-Unit',
    hint: 'Buy X Ces → Get Y Out (loose) free',
  },
  {
    value: 'cross_product',
    title: 'Cross-Product',
    hint: 'Buy X Ces → Get another SKU free',
  },
];

export function PromoEditorSheet({
  open,
  mode,
  promo,
  products,
  onClose,
  onSave,
}: PromoEditorSheetProps) {
  const [name, setName] = useState('');
  const [type, setType] = useState<PromoRuleType>('same_item_case');
  const [scope, setScope] = useState<PromoQualifyingScope>('single');
  const [qualifyingGroupName, setQualifyingGroupName] = useState('');
  const [qualifyingProductIds, setQualifyingProductIds] = useState<string[]>([]);
  const [groupQuery, setGroupQuery] = useState('');
  const [active, setActive] = useState(true);
  const [triggerProductId, setTriggerProductId] = useState('');
  const [triggerCesInput, setTriggerCesInput] = useState('15');
  const [rewardProductId, setRewardProductId] = useState('');
  const [bonusCesInput, setBonusCesInput] = useState('1');
  const [bonusOutInput, setBonusOutInput] = useState('0');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const productById = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products]
  );

  const groupPresets = useMemo(() => buildPromoGroupPresets(products), [products]);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setGroupQuery('');
    if (mode === 'edit' && promo) {
      const editIsGroup = isGroupPromo(promo);
      setName(promo.name);
      setType(promo.type);
      setScope(editIsGroup ? 'group' : 'single');
      setQualifyingGroupName(promo.qualifyingGroupName ?? '');
      setQualifyingProductIds(
        editIsGroup ? [...new Set(promo.qualifyingProductIds ?? [])] : []
      );
      setActive(promo.active);
      setTriggerProductId(promo.triggerProductId);
      setTriggerCesInput(String(promo.triggerCes));
      setRewardProductId(promo.rewardProductId);
      setBonusCesInput(String(promo.bonusCes));
      setBonusOutInput(String(promo.bonusOut));
      setNote(promo.note ?? '');
    } else {
      const defaultTrigger = products.find((p) => p.id === 'sku-04')?.id ?? products[0]?.id ?? '';
      setName('');
      setType('same_item_case');
      setScope('single');
      setQualifyingGroupName('');
      setQualifyingProductIds([]);
      setActive(true);
      setTriggerProductId(defaultTrigger);
      setTriggerCesInput('15');
      setRewardProductId(defaultTrigger);
      setBonusCesInput('1');
      setBonusOutInput('0');
      setNote('');
    }
  }, [open, mode, promo, products]);

  const primaryGroupId = qualifyingProductIds[0] ?? triggerProductId;
  const effectiveTriggerId = scope === 'group' ? primaryGroupId : triggerProductId;
  const effectiveRewardId =
    type === 'cross_product' ? rewardProductId : effectiveTriggerId;

  const triggerProd = productById.get(effectiveTriggerId);
  const rewardProd = productById.get(effectiveRewardId);
  const rewardCaseOnly =
    scope === 'group' && type !== 'cross_product'
      ? qualifyingProductIds.length > 0 &&
        qualifyingProductIds.every((id) => {
          const p = productById.get(id);
          return p ? isCaseOnly(p) : true;
        })
      : rewardProd
        ? isCaseOnly(rewardProd)
        : false;

  const triggerCes = Math.max(0, Math.floor(Number(triggerCesInput) || 0));
  const bonusCes =
    type === 'mixed_unit' ? 0 : Math.max(0, Math.floor(Number(bonusCesInput) || 0));
  const bonusOut =
    type === 'same_item_case' || rewardCaseOnly
      ? 0
      : Math.max(0, Math.floor(Number(bonusOutInput) || 0));

  const filteredGroupProducts = useMemo(() => {
    const q = groupQuery.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        formatSkuCode(p.code).includes(q) ||
        String(p.code) === q
    );
  }, [products, groupQuery]);

  const toggleGroupSku = (productId: string) => {
    setQualifyingProductIds((prev) =>
      prev.includes(productId) ? prev.filter((id) => id !== productId) : [...prev, productId]
    );
  };

  const applyPreset = (presetLabel: string, ids: string[]) => {
    setQualifyingGroupName(presetLabel);
    setQualifyingProductIds([...ids]);
  };

  const previewPromo: Promotion | null =
    (scope === 'group' ? qualifyingProductIds.length > 0 : Boolean(triggerProd)) &&
    Boolean(rewardProd) &&
    triggerCes >= 1 &&
    (bonusCes > 0 || bonusOut > 0)
      ? {
          id: promo?.id ?? 'preview',
          name: name.trim() || 'Untitled Promotion',
          type,
          active,
          qualifyingScope: scope,
          qualifyingGroupName:
            scope === 'group'
              ? qualifyingGroupName.trim() || `${qualifyingProductIds.length} Mixed SKUs`
              : undefined,
          qualifyingProductIds: scope === 'group' ? qualifyingProductIds : undefined,
          triggerProductId: effectiveTriggerId,
          triggerCes,
          rewardProductId: effectiveRewardId,
          bonusCes,
          bonusOut,
          note: note.trim() || undefined,
          createdAt: '',
          updatedAt: '',
        }
      : null;

  const autoSuggestedName = () => {
    const baseLabel =
      scope === 'group'
        ? qualifyingGroupName.trim() || `${qualifyingProductIds.length} Mixed SKUs`
        : triggerProd?.name ?? '';
    if (!baseLabel) return '';
    if (type === 'same_item_case') return `${baseLabel} (${triggerCes} + ${bonusCes} Ces)`;
    if (type === 'mixed_unit') return `${baseLabel} (${triggerCes} Ces + ${bonusOut} Out)`;
    const rName = rewardProd?.name ?? 'Bonus';
    const qtyParts: string[] = [];
    if (bonusCes > 0) qtyParts.push(`${bonusCes} Ces`);
    if (bonusOut > 0) qtyParts.push(`${bonusOut} Out`);
    return `${baseLabel} → ${qtyParts.join(' ')} ${rName}`;
  };

  const handleSave = async () => {
    if (scope === 'single' && !triggerProd) {
      setError('Select a qualifying trigger product.');
      return;
    }
    if (scope === 'group' && qualifyingProductIds.length < 2) {
      setError('Select at least 2 SKUs for a Mix & Match Product Group (or use Single SKU).');
      return;
    }
    if (triggerCes < 1) {
      setError('Buy Cases threshold must be at least 1.');
      return;
    }
    if (type === 'cross_product' && !rewardProd) {
      setError('Select a free reward product.');
      return;
    }
    if (type === 'mixed_unit' && rewardCaseOnly) {
      setError(
        'Selected product(s) are Case-Only (Out price = 0). Choose Same-Item Case or update Out prices in Catalog.'
      );
      return;
    }
    if (bonusCes <= 0 && bonusOut <= 0) {
      setError('Enter at least 1 free case or 1 free loose bottle.');
      return;
    }

    setError(null);
    setSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const finalName = name.trim() || autoSuggestedName();
      const saved: Promotion = {
        id: mode === 'edit' && promo ? promo.id : createId('promo'),
        name: finalName,
        type,
        active,
        qualifyingScope: scope,
        qualifyingGroupName:
          scope === 'group'
            ? qualifyingGroupName.trim() || `${qualifyingProductIds.length} Mixed SKUs`
            : undefined,
        qualifyingProductIds: scope === 'group' ? [...new Set(qualifyingProductIds)] : undefined,
        triggerProductId: effectiveTriggerId,
        triggerCes,
        rewardProductId: effectiveRewardId,
        bonusCes,
        bonusOut,
        note: note.trim() || undefined,
        createdAt: mode === 'edit' && promo ? promo.createdAt : nowIso,
        updatedAt: nowIso,
      };
      await onSave(saved);
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={mode === 'edit' ? 'Edit Promotion' : 'New Promotion Rule'}
      subtitle="Single SKU or Multi-SKU Mix & Match auto-applied in Sell (POS)"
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
              className="min-h-[48px] rounded-xl border border-line-strong bg-surface px-4 text-[14px] font-bold text-ink"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="min-h-[48px] rounded-xl bg-accent px-4 text-[14px] font-bold text-surface active:bg-accent-hover disabled:opacity-50"
            >
              {saving ? 'Saving...' : mode === 'edit' ? 'Save Promotion' : 'Create Promotion'}
            </button>
          </div>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Rule Type */}
        <div>
          <p className="mb-1.5 text-[12px] font-bold text-ink-secondary">Rule Type</p>
          <div className="grid grid-cols-3 gap-1.5">
            {RULE_TYPES.map((rt) => {
              const selected = type === rt.value;
              return (
                <button
                  key={rt.value}
                  type="button"
                  onClick={() => {
                    setType(rt.value);
                    if (rt.value === 'same_item_case') {
                      if (bonusCesInput === '0') setBonusCesInput('1');
                      setBonusOutInput('0');
                      setRewardProductId(effectiveTriggerId);
                    } else if (rt.value === 'mixed_unit') {
                      setBonusCesInput('0');
                      if (bonusOutInput === '0') setBonusOutInput('1');
                      setRewardProductId(effectiveTriggerId);
                    } else {
                      const alt =
                        products.find((p) => p.id !== effectiveTriggerId && p.id === 'sku-28')
                          ?.id ??
                        products.find((p) => p.id !== effectiveTriggerId)?.id ??
                        effectiveTriggerId;
                      if (rewardProductId === effectiveTriggerId) setRewardProductId(alt);
                      if (bonusCesInput === '0' && bonusOutInput === '0') setBonusCesInput('1');
                    }
                  }}
                  className={`min-h-[54px] rounded-xl border px-2 py-2 text-center text-[11px] font-bold leading-tight transition-colors ${
                    selected
                      ? 'border-accent bg-accent text-surface'
                      : 'border-line-strong bg-surface text-ink-secondary'
                  }`}
                >
                  {rt.title}
                </button>
              );
            })}
          </div>
          <p className="mt-1 text-[11px] font-medium text-ink-muted">
            {RULE_TYPES.find((r) => r.value === type)?.hint}
          </p>
        </div>

        {/* Qualifying Scope Selector: Single SKU vs Product Group (Mix & Match) */}
        <div className="space-y-2.5">
          <div>
            <p className="mb-1.5 text-[12px] font-bold text-ink-secondary">
              Qualifying Scope (Buy)
            </p>
            <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-line bg-surface-subtle p-1">
              <button
                type="button"
                onClick={() => setScope('single')}
                className={`min-h-[38px] rounded-lg px-2 text-[12px] font-bold transition-colors ${
                  scope === 'single'
                    ? 'border border-line-strong bg-surface text-ink'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                Single SKU
              </button>
              <button
                type="button"
                onClick={() => {
                  setScope('group');
                  if (qualifyingProductIds.length === 0 && groupPresets.length > 0) {
                    applyPreset(groupPresets[0].label, groupPresets[0].productIds);
                  }
                }}
                className={`inline-flex min-h-[38px] items-center justify-center gap-1 rounded-lg px-2 text-[12px] font-bold transition-colors ${
                  scope === 'group'
                    ? 'border border-accent-border bg-surface text-accent'
                    : 'text-ink-muted hover:text-ink'
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
                Mix &amp; Match
              </button>
            </div>
          </div>

          {scope === 'single' ? (
            <div>
              <label
                htmlFor="promo-trigger-sku"
                className="mb-1 block text-[12px] font-bold text-ink-secondary"
              >
                Qualifying Product (Buy)
              </label>
              <select
                id="promo-trigger-sku"
                value={triggerProductId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setTriggerProductId(nextId);
                  if (type !== 'cross_product') setRewardProductId(nextId);
                }}
                className="min-h-[46px] w-full rounded-xl border border-line-strong bg-surface px-3 text-[14px] font-semibold text-ink focus:border-accent focus:outline-none"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {formatSkuCode(p.code)} {p.name} ({p.unitsPerCase}/ces
                    {isCaseOnly(p) ? ' · Case only' : ''})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="space-y-2.5 rounded-xl border border-accent-border bg-accent-soft/45 p-3">
              {/* Quick Preset Groups */}
              <div>
                <p className="mb-1.5 text-[10px] font-bold uppercase tracking-wider text-accent">
                  Quick Preset Groups
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {groupPresets.map((preset) => {
                    const isSelected =
                      qualifyingGroupName === preset.label &&
                      qualifyingProductIds.length === preset.productIds.length &&
                      preset.productIds.every((id) => qualifyingProductIds.includes(id));
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => applyPreset(preset.label, preset.productIds)}
                        className={`min-h-[30px] rounded-full border px-2.5 text-[11px] font-bold transition-colors ${
                          isSelected
                            ? 'border-accent bg-accent text-surface'
                            : 'border-accent-border bg-surface text-accent hover:bg-accent-soft'
                        }`}
                      >
                        {preset.label} ({preset.productIds.length})
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Group Name */}
              <div>
                <label
                  htmlFor="promo-group-name"
                  className="mb-1 block text-[11px] font-bold text-ink-secondary"
                >
                  Group Name
                </label>
                <input
                  id="promo-group-name"
                  type="text"
                  value={qualifyingGroupName}
                  onChange={(e) => setQualifyingGroupName(e.target.value)}
                  placeholder="e.g., All Oner 200ml"
                  className="min-h-[40px] w-full rounded-lg border border-line-strong bg-surface px-2.5 text-[13px] font-semibold text-ink focus:border-accent focus:outline-none"
                />
              </div>

              {/* Searchable Multi-Select SKU Checklist */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="font-bold text-ink tabular-nums">
                    {qualifyingProductIds.length} SKU
                    {qualifyingProductIds.length === 1 ? '' : 's'} selected
                  </span>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const visibleIds = filteredGroupProducts.map((p) => p.id);
                        setQualifyingProductIds((prev) => [
                          ...new Set([...prev, ...visibleIds]),
                        ]);
                      }}
                      className="font-bold text-accent"
                    >
                      Select Visible
                    </button>
                    <button
                      type="button"
                      onClick={() => setQualifyingProductIds([])}
                      className="font-bold text-ink-muted"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="relative">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
                  <input
                    type="search"
                    value={groupQuery}
                    onChange={(e) => setGroupQuery(e.target.value)}
                    placeholder="Filter SKUs by name, ml, or category..."
                    className="min-h-[38px] w-full rounded-lg border border-line bg-surface pl-8 pr-8 text-[12px] text-ink focus:border-accent focus:outline-none"
                  />
                  {groupQuery && (
                    <button
                      type="button"
                      aria-label="Clear SKU filter"
                      onClick={() => setGroupQuery('')}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-ink-muted"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>

                <div className="max-h-[190px] divide-y divide-line overflow-y-auto rounded-lg border border-line bg-surface">
                  {filteredGroupProducts.map((p) => {
                    const checked = qualifyingProductIds.includes(p.id);
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => toggleGroupSku(p.id)}
                        className={`flex w-full items-center gap-2 px-2.5 py-2 text-left text-[12px] transition-colors ${
                          checked ? 'bg-accent-soft/60' : 'hover:bg-surface-subtle'
                        }`}
                      >
                        <span
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                            checked
                              ? 'border-accent bg-accent text-surface'
                              : 'border-line-strong bg-surface'
                          }`}
                        >
                          {checked && <Check className="h-3 w-3" strokeWidth={3} />}
                        </span>
                        <span className="min-w-0 flex-1 truncate font-semibold text-ink">
                          {formatSkuCode(p.code)} {p.name}
                        </span>
                        <span className="shrink-0 text-[10px] font-medium text-ink-muted tabular-nums">
                          {p.unitsPerCase}/ces
                          {isCaseOnly(p) ? ' · Case' : ''}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Reward SKU / Mix & Match Hint */}
        {type === 'cross_product' ? (
          <div>
            <label
              htmlFor="promo-reward-sku"
              className="mb-1 block text-[12px] font-bold text-ink-secondary"
            >
              Free Bonus Product (Get)
            </label>
            <select
              id="promo-reward-sku"
              value={rewardProductId}
              onChange={(e) => setRewardProductId(e.target.value)}
              className="min-h-[46px] w-full rounded-xl border border-line-strong bg-surface px-3 text-[14px] font-semibold text-ink focus:border-accent focus:outline-none"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id}>
                  {formatSkuCode(p.code)} {p.name} ({p.unitsPerCase}/ces
                  {isCaseOnly(p) ? ' · Case only' : ''})
                </option>
              ))}
            </select>
          </div>
        ) : (
          scope === 'group' && (
            <p className="rounded-lg border border-line bg-surface-subtle/70 px-3 py-2 text-[11px] font-medium text-ink-secondary">
              Free reward flavor picker appears automatically in <strong>Sell (POS)</strong> —
              salesman chooses any qualifying SKU from this group (defaults to primary flavor in
              the cart).
            </p>
          )
        )}

        {/* Quantities */}
        <div className="grid grid-cols-3 gap-2.5">
          <div>
            <label
              htmlFor="promo-trigger-ces"
              className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ink-secondary"
            >
              Buy (Ces)
            </label>
            <input
              id="promo-trigger-ces"
              type="number"
              inputMode="numeric"
              min={1}
              value={triggerCesInput}
              onChange={(e) => setTriggerCesInput(e.target.value)}
              className="min-h-[46px] w-full rounded-xl border border-line-strong bg-surface px-2.5 text-center text-[16px] font-bold text-ink tabular-nums focus:border-accent focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="promo-bonus-ces"
              className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ink-secondary"
            >
              Free Ces
            </label>
            <input
              id="promo-bonus-ces"
              type="number"
              inputMode="numeric"
              min={0}
              disabled={type === 'mixed_unit'}
              value={type === 'mixed_unit' ? '0' : bonusCesInput}
              onChange={(e) => setBonusCesInput(e.target.value)}
              className="min-h-[46px] w-full rounded-xl border border-line-strong bg-surface px-2.5 text-center text-[16px] font-bold text-ink tabular-nums focus:border-accent focus:outline-none disabled:bg-surface-subtle disabled:text-ink-muted"
            />
          </div>

          <div>
            <label
              htmlFor="promo-bonus-out"
              className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ink-secondary"
            >
              Free Out
            </label>
            <input
              id="promo-bonus-out"
              type="number"
              inputMode="numeric"
              min={0}
              disabled={type === 'same_item_case' || rewardCaseOnly}
              value={type === 'same_item_case' || rewardCaseOnly ? '0' : bonusOutInput}
              onChange={(e) => setBonusOutInput(e.target.value)}
              className="min-h-[46px] w-full rounded-xl border border-line-strong bg-surface px-2.5 text-center text-[16px] font-bold text-ink tabular-nums focus:border-accent focus:outline-none disabled:bg-surface-subtle disabled:text-ink-muted"
            />
          </div>
        </div>

        {type === 'mixed_unit' && rewardCaseOnly && (
          <p className="flex items-start gap-2 rounded-xl border border-warn-border bg-warn-soft p-2.5 text-[12px] font-semibold text-warn">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>
              Selected qualifying SKU(s) are Case-Only (Out price = 0), so loose bonus bottles
              cannot be awarded until you set an Out price in Catalog.
            </span>
          </p>
        )}

        {/* Live Preview */}
        {previewPromo && (
          <div className="rounded-xl border border-accent-border bg-accent-soft p-3">
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-accent">
              <Sparkles className="h-3.5 w-3.5" />
              Rule Preview · {promoTypeLabel(previewPromo.type)}
              {scope === 'group' ? ' · Mix & Match' : ''}
            </div>
            <p className="mt-1 text-[13px] font-bold text-ink">
              {formatPromoRuleSummary(previewPromo, productById)}
            </p>
            <p className="mt-0.5 text-[11px] font-medium text-ink-secondary tabular-nums">
              Multiples scale automatically · {formatPromoScaleExample(previewPromo, productById)}
            </p>
          </div>
        )}

        {/* Name & Note */}
        <div>
          <label
            htmlFor="promo-name"
            className="mb-1 block text-[12px] font-bold text-ink-secondary"
          >
            Display Label (optional — auto-named if blank)
          </label>
          <input
            id="promo-name"
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={autoSuggestedName() || 'e.g., All Oner 200ml (2 Ces + 1 Out)'}
            className="min-h-[44px] w-full rounded-xl border border-line-strong bg-surface px-3 text-[14px] font-medium text-ink focus:border-accent focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="promo-note"
            className="mb-1 block text-[12px] font-bold text-ink-secondary"
          >
            Depot Circular / Field Note (optional)
          </label>
          <input
            id="promo-note"
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g., Valid for December route push"
            className="min-h-[44px] w-full rounded-xl border border-line-strong bg-surface px-3 text-[14px] font-medium text-ink focus:border-accent focus:outline-none"
          />
        </div>

        <label className="flex min-h-[44px] cursor-pointer items-center justify-between gap-3 rounded-xl border border-line bg-surface-subtle/70 px-3 py-2">
          <div>
            <p className="text-[13px] font-bold text-ink">Active in Sell (POS)</p>
            <p className="text-[11px] font-medium text-ink-muted">
              Toggle off anytime to pause without deleting this rule
            </p>
          </div>
          <input
            type="checkbox"
            checked={active}
            onChange={(e) => setActive(e.target.checked)}
            className="h-5 w-5 shrink-0 accent-accent"
          />
        </label>
      </div>
    </BottomSheet>
  );
}
