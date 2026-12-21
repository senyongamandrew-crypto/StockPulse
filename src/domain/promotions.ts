import {
  calculateStockValue,
  formatCasesAndOut,
  isCaseOnly,
  safeMultiplier,
  toBaseUnits,
} from './units';
import type { Product, PromoRuleType, Promotion, SaleBonusLine } from '../types/domain';

export function promoTypeLabel(type: PromoRuleType): string {
  switch (type) {
    case 'same_item_case':
      return 'Same-Item Case';
    case 'mixed_unit':
      return 'Mixed-Unit';
    case 'cross_product':
      return 'Cross-Product';
  }
}

export function isGroupPromo(promo: Pick<Promotion, 'qualifyingScope' | 'qualifyingProductIds'>): boolean {
  return (
    promo.qualifyingScope === 'group' &&
    Array.isArray(promo.qualifyingProductIds) &&
    promo.qualifyingProductIds.length > 0
  );
}

/** Returns every qualifying SKU ID for a promotion (single or Mix & Match group). */
export function getPromoQualifyingIds(promo: Promotion): string[] {
  if (isGroupPromo(promo)) {
    return [...new Set(promo.qualifyingProductIds!)];
  }
  return promo.triggerProductId ? [promo.triggerProductId] : [];
}

export interface PromoGroupPreset {
  id: string;
  label: string;
  productIds: string[];
}

/**
 * Dynamic Mix & Match preset groups derived from the active catalog by Brand, Category, and Pack Size (ml).
 */
export function buildPromoGroupPresets(products: Product[]): PromoGroupPreset[] {
  const match = (fn: (p: Product) => boolean): string[] =>
    products.filter(fn).map((p) => p.id);

  const candidates: Array<{ id: string; label: string; ids: string[] }> = [
    {
      id: 'oner_200',
      label: 'All Oner 200ml',
      ids: match((p) => /oner/i.test(p.name) && /200\s*ml/i.test(p.name)),
    },
    {
      id: 'oner_300',
      label: 'All Oner 300ml',
      ids: match((p) => /oner/i.test(p.name) && /300\s*ml/i.test(p.name)),
    },
    {
      id: 'oner_500',
      label: 'All Oner 500ml',
      ids: match((p) => /oner/i.test(p.name) && /500\s*ml/i.test(p.name)),
    },
    {
      id: 'oner_1l',
      label: 'All Oner 1L',
      ids: match(
        (p) => /oner/i.test(p.name) && /(?:^|[^0-9.])1\s*(?:l|litre|liter)(?![a-z0-9])/i.test(p.name)
      ),
    },
    {
      id: 'sodas_malts',
      label: 'All Sodas & Malts',
      ids: match((p) => p.category === 'Sodas & Sparkling' || p.category === 'Energy & Malt'),
    },
    {
      id: 'sodas',
      label: 'All Sodas & Sparkling',
      ids: match((p) => p.category === 'Sodas & Sparkling'),
    },
    {
      id: 'malts',
      label: 'All Energy & Malt',
      ids: match((p) => p.category === 'Energy & Malt'),
    },
    {
      id: 'juices_water',
      label: 'All Juices & Water',
      ids: match((p) => p.category === 'Juices & Water'),
    },
    {
      id: 'biscuits_sweets',
      label: 'All Biscuits & Sweets',
      ids: match((p) => p.category === 'Biscuits & Sweets'),
    },
  ];

  return candidates
    .filter((c) => c.ids.length >= 2)
    .map((c) => ({ id: c.id, label: c.label, productIds: c.ids }));
}

export function formatPromoRuleSummary(
  promo: Promotion,
  productById: Map<string, Product>
): string {
  const isGroup = isGroupPromo(promo);
  const triggerLabel = isGroup
    ? promo.qualifyingGroupName?.trim() || `${getPromoQualifyingIds(promo).length} Mixed SKUs`
    : productById.get(promo.triggerProductId)?.name ?? promo.triggerProductId;
  const reward = productById.get(promo.rewardProductId);
  const rewardName = reward?.name ?? promo.rewardProductId;

  const rewardParts: string[] = [];
  if (promo.bonusCes > 0) rewardParts.push(`${promo.bonusCes} Ces`);
  if (promo.bonusOut > 0) rewardParts.push(`${promo.bonusOut} Out`);
  const rewardQty = rewardParts.length > 0 ? rewardParts.join(', ') : '0';

  if (promo.type === 'cross_product') {
    return `Buy ${promo.triggerCes} Ces ${triggerLabel} → Get ${rewardQty} ${rewardName} Free`;
  }
  if (isGroup) {
    return `Buy ${promo.triggerCes} Ces ${triggerLabel} (Mix & Match) → Get ${rewardQty} Free (pick flavor)`;
  }
  return `Buy ${promo.triggerCes} Ces ${triggerLabel} → Get ${rewardQty} Free`;
}

export function formatPromoScaleExample(
  promo: Promotion,
  productById: Map<string, Product>
): string {
  const reward =
    productById.get(promo.rewardProductId) ??
    productById.get(getPromoQualifyingIds(promo)[0] ?? '');
  if (!reward) return '';
  const doubleTrigger = promo.triggerCes * 2;
  const doubleBonusUnits = toBaseUnits(
    promo.bonusCes * 2,
    promo.bonusOut * 2,
    reward.unitsPerCase,
    true
  );
  return `At ${doubleTrigger} Ces → ${formatCasesAndOut(doubleBonusUnits, reward.unitsPerCase)} free`;
}

export interface GroupPromoRewardChoice {
  promoId: string;
  promoName: string;
  groupName: string;
  bundlesApplied: number;
  totalQualifyingCases: number;
  selectedRewardProductId: string;
  candidateProductIds: string[];
  bonusLabel: string;
}

export interface AppliedPromoResult {
  bonusLines: SaleBonusLine[];
  totalBonusUnitsByProduct: Map<string, number>;
  totalValueUgx: number;
  /** Interactive flavor choices for any triggered Mix & Match group promo (non-cross-product) */
  groupRewardChoices: GroupPromoRewardChoice[];
}

/**
 * Evaluate all active Promotion Master rules (Single SKU & Multi-SKU Mix & Match)
 * against the paid base units in a cart.
 * - For Mix & Match group rules, sums combined Cases (Ces) across EVERY qualifying SKU in the cart.
 * - Multiples scale automatically (e.g., 4 Ces mixed Oner 200ml on 2 Ces -> 2 bundles).
 * - For non-cross-product group rules, lets the salesman override which flavor is given free
 *   via `rewardOverridesByPromoId`, defaulting to the primary qualifying flavor in the cart.
 */
export function evaluateActivePromotions(
  paidUnitsByProduct: Map<string, number>,
  promotions: Promotion[],
  productById: Map<string, Product>,
  rewardOverridesByPromoId?: Map<string, string>
): AppliedPromoResult {
  const bonusLines: SaleBonusLine[] = [];
  const totalBonusUnitsByProduct = new Map<string, number>();
  const groupRewardChoices: GroupPromoRewardChoice[] = [];
  let totalValueUgx = 0;

  for (const promo of promotions) {
    if (!promo.active) continue;

    const triggerCes = Math.floor(promo.triggerCes);
    if (triggerCes < 1) continue;

    const isGroup = isGroupPromo(promo);
    const qualifyingIds = getPromoQualifyingIds(promo).filter((id) => productById.has(id));
    if (qualifyingIds.length === 0) continue;

    // Combined case calculation across all qualifying SKUs (single item = length 1)
    let totalQualifyingCases = 0;
    let primaryCartSkuId = '';
    let primaryContributionCases = -1;

    for (const qId of qualifyingIds) {
      const qProd = productById.get(qId)!;
      const paidUnits = Math.max(0, Math.floor(paidUnitsByProduct.get(qId) ?? 0));
      if (paidUnits <= 0) continue;
      const cases = paidUnits / safeMultiplier(qProd.unitsPerCase);
      totalQualifyingCases += cases;
      if (cases > primaryContributionCases) {
        primaryContributionCases = cases;
        primaryCartSkuId = qId;
      }
    }

    if (totalQualifyingCases <= 0) continue;

    // Small epsilon protects exact integer multiples against IEEE-754 drift (e.g. 1/12 + 11/12)
    const bundles = Math.floor((totalQualifyingCases + 1e-9) / triggerCes);
    if (bundles < 1) continue;

    const requiresLooseOnly = promo.bonusOut > 0 && promo.bonusCes === 0;
    const eligibleRewardIds =
      isGroup && promo.type !== 'cross_product'
        ? qualifyingIds.filter((id) => {
            const p = productById.get(id)!;
            return !requiresLooseOnly || !isCaseOnly(p);
          })
        : [];

    // Resolve chosen reward SKU
    let rewardProductId = promo.rewardProductId;
    if (isGroup && promo.type !== 'cross_product') {
      const overrideId = rewardOverridesByPromoId?.get(promo.id);
      if (overrideId && eligibleRewardIds.includes(overrideId)) {
        rewardProductId = overrideId;
      } else if (primaryCartSkuId && eligibleRewardIds.includes(primaryCartSkuId)) {
        rewardProductId = primaryCartSkuId;
      } else if (eligibleRewardIds.includes(promo.rewardProductId)) {
        rewardProductId = promo.rewardProductId;
      } else {
        rewardProductId = eligibleRewardIds[0] ?? qualifyingIds[0];
      }
    }

    const rewardProduct = productById.get(rewardProductId);
    if (!rewardProduct) continue;

    const allowRewardLoose = !isCaseOnly(rewardProduct);
    const perBundleBonusUnits = toBaseUnits(
      promo.bonusCes,
      promo.bonusOut,
      rewardProduct.unitsPerCase,
      allowRewardLoose
    );
    if (perBundleBonusUnits <= 0) continue;

    const bonusUnits = bundles * perBundleBonusUnits;
    const stockValueUgx = calculateStockValue(bonusUnits, rewardProduct);

    const groupLabel = isGroup
      ? promo.qualifyingGroupName?.trim() || `${qualifyingIds.length} Mixed SKUs`
      : productById.get(qualifyingIds[0])?.name ?? promo.triggerProductId;
    const combinedRounded = Math.round(totalQualifyingCases * 100) / 100;

    bonusLines.push({
      productId: rewardProduct.id,
      productCode: rewardProduct.code,
      productName: rewardProduct.name,
      unitsPerCaseSnapshot: rewardProduct.unitsPerCase,
      cesPriceSnapshot: rewardProduct.cesPrice,
      outPriceSnapshot: rewardProduct.outPrice,
      bonusUnits,
      source: 'promo',
      promoId: promo.id,
      promoName: promo.name,
      bundlesApplied: bundles,
      reason: isGroup
        ? `${bundles}× (${promo.triggerCes} Ces ${groupLabel} · ${combinedRounded} Ces mixed)`
        : `${bundles}× (${promo.triggerCes} Ces ${groupLabel})`,
      stockValueUgx,
    });

    if (isGroup && promo.type !== 'cross_product' && eligibleRewardIds.length > 1) {
      groupRewardChoices.push({
        promoId: promo.id,
        promoName: promo.name,
        groupName: groupLabel,
        bundlesApplied: bundles,
        totalQualifyingCases: combinedRounded,
        selectedRewardProductId: rewardProduct.id,
        candidateProductIds: eligibleRewardIds,
        bonusLabel: formatCasesAndOut(bonusUnits, rewardProduct.unitsPerCase),
      });
    }

    totalBonusUnitsByProduct.set(
      rewardProduct.id,
      (totalBonusUnitsByProduct.get(rewardProduct.id) ?? 0) + bonusUnits
    );
    totalValueUgx += stockValueUgx;
  }

  return {
    bonusLines,
    totalBonusUnitsByProduct,
    totalValueUgx,
    groupRewardChoices,
  };
}
