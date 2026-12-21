import type { PriceTier, Product, TierPrice } from '../types/domain';
import { fromBaseUnits, isCaseOnly } from './units';

export const PRICE_TIER_LABELS: Record<PriceTier, string> = {
  retail: 'Retail',
  wholesale: 'Wholesale',
  distributor: 'Distributor',
  key_account: 'Key Account',
};

export const PRICE_TIER_SHORT: Record<PriceTier, string> = {
  retail: 'RTL',
  wholesale: 'WHS',
  distributor: 'DST',
  key_account: 'KEY',
};

/**
 * Uniform single base pricing for all customer categories.
 * Every shop (Retail, Wholesale, Key Account, Distributor) uses the exact same
 * catalog Ces Price and Out Price. Any customer-specific reduction must be applied
 * via explicit Line/Order Discounts or Spot-Bonus Promotions.
 */
export function resolveBasePrice(
  product: Pick<Product, 'cesPrice' | 'outPrice'>
): TierPrice {
  return {
    cesPrice: Math.max(0, Math.round(product.cesPrice)),
    outPrice: isCaseOnly(product) ? 0 : Math.max(0, Math.round(product.outPrice)),
  };
}

/**
 * Always resolves to the product's single base catalog Ces/Out price regardless of
 * the customer category tag. Kept for call-site clarity and compatibility.
 */
export function resolveTierPrice(
  product: Pick<Product, 'cesPrice' | 'outPrice'>,
  _tier: PriceTier = 'wholesale'
): TierPrice {
  void _tier;
  return resolveBasePrice(product);
}

/**
 * Returns the uniform base catalog price across all 4 customer category tags.
 */
export function deriveDefaultTierPrices(
  product: Pick<Product, 'cesPrice' | 'outPrice'>
): Record<PriceTier, TierPrice> {
  const base = resolveBasePrice(product);
  return {
    retail: base,
    wholesale: base,
    distributor: base,
    key_account: base,
  };
}

/**
 * Calculate line total in UGX for a base-unit quantity using the uniform base catalog price.
 */
export function calculateTierLineValue(
  totalUnits: number,
  product: Pick<Product, 'cesPrice' | 'outPrice' | 'unitsPerCase'>,
  _tier: PriceTier = 'wholesale'
): number {
  void _tier;
  const pricing = resolveBasePrice(product);
  const parsed = fromBaseUnits(totalUnits, product.unitsPerCase);
  if (isCaseOnly(product)) {
    return parsed.cases * pricing.cesPrice;
  }
  return parsed.cases * pricing.cesPrice + parsed.outs * pricing.outPrice;
}
