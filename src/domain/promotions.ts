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

export function formatPromoRuleSummary(
  promo: Promotion,
  productById: Map<string, Product>
): string {
  const trigger = productById.get(promo.triggerProductId);
  const reward = productById.get(promo.rewardProductId);
  const triggerName = trigger?.name ?? promo.triggerProductId;
  const rewardName = reward?.name ?? promo.rewardProductId;

  const rewardParts: string[] = [];
  if (promo.bonusCes > 0) rewardParts.push(`${promo.bonusCes} Ces`);
  if (promo.bonusOut > 0) rewardParts.push(`${promo.bonusOut} Out`);
  const rewardQty = rewardParts.length > 0 ? rewardParts.join(', ') : '0';

  if (promo.type === 'cross_product') {
    return `Buy ${promo.triggerCes} Ces ${triggerName} → Get ${rewardQty} ${rewardName} Free`;
  }
  return `Buy ${promo.triggerCes} Ces ${triggerName} → Get ${rewardQty} Free`;
}

export function formatPromoScaleExample(
  promo: Promotion,
  productById: Map<string, Product>
): string {
  const reward = productById.get(promo.rewardProductId);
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

export interface AppliedPromoResult {
  bonusLines: SaleBonusLine[];
  totalBonusUnitsByProduct: Map<string, number>;
  totalValueUgx: number;
}

/**
 * Evaluate all active Promotion Master rules against the paid base units in a cart.
 * Scales automatically on integer multiples (e.g., 30 Ces on a 15+1 promo -> 2 Ces free).
 * Uses canonical base units so overflow (e.g., 14 Ces + 12 Out on 12/ces = 15 Ces) qualifies cleanly.
 */
export function evaluateActivePromotions(
  paidUnitsByProduct: Map<string, number>,
  promotions: Promotion[],
  productById: Map<string, Product>
): AppliedPromoResult {
  const bonusLines: SaleBonusLine[] = [];
  const totalBonusUnitsByProduct = new Map<string, number>();
  let totalValueUgx = 0;

  for (const promo of promotions) {
    if (!promo.active) continue;
    const triggerProduct = productById.get(promo.triggerProductId);
    const rewardProduct = productById.get(promo.rewardProductId);
    if (!triggerProduct || !rewardProduct) continue;

    const triggerCes = Math.floor(promo.triggerCes);
    if (triggerCes < 1) continue;

    const paidUnits = Math.max(0, Math.floor(paidUnitsByProduct.get(promo.triggerProductId) ?? 0));
    if (paidUnits <= 0) continue;

    const thresholdUnits = triggerCes * safeMultiplier(triggerProduct.unitsPerCase);
    const bundles = Math.floor(paidUnits / thresholdUnits);
    if (bundles < 1) continue;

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
      reason: `${bundles}× (${promo.triggerCes} Ces ${triggerProduct.name})`,
      stockValueUgx,
    });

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
  };
}
