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

/** Default tier adjustment multipliers relative to the verbatim Wholesale baseline */
const DEFAULT_TIER_FACTOR: Record<PriceTier, number> = {
  retail: 1.1,
  wholesale: 1.0,
  distributor: 0.95,
  key_account: 0.97,
};

function roundUgxPrice(value: number, step = 100): number {
  return Math.max(0, Math.round(value / step) * step);
}

/**
 * Resolve the active Case (Ces) and Loose (Out) prices for a SKU at a given customer PriceTier.
 * - Wholesale ALWAYS uses the verbatim base catalog `cesPrice` / `outPrice` unless explicitly overridden.
 * - Other tiers use explicit `product.tierPrices[tier]` overrides if set, otherwise derive clean UGX
 *   values rounded to the nearest 100 UGX (keeping case-only items strictly at outPrice: 0).
 */
export function resolveTierPrice(
  product: Pick<Product, 'cesPrice' | 'outPrice' | 'tierPrices'>,
  tier: PriceTier = 'wholesale'
): TierPrice {
  const override = product.tierPrices?.[tier];
  if (override && override.cesPrice >= 0) {
    return {
      cesPrice: Math.round(override.cesPrice),
      outPrice: isCaseOnly(product) ? 0 : Math.max(0, Math.round(override.outPrice)),
    };
  }

  if (tier === 'wholesale') {
    return {
      cesPrice: product.cesPrice,
      outPrice: product.outPrice,
    };
  }

  const factor = DEFAULT_TIER_FACTOR[tier];
  return {
    cesPrice: roundUgxPrice(product.cesPrice * factor, 100),
    outPrice: isCaseOnly(product) ? 0 : roundUgxPrice(product.outPrice * factor, 50),
  };
}

/**
 * Derive default prices across all 4 tiers for preview/editing inside Catalog & tests.
 */
export function deriveDefaultTierPrices(
  product: Pick<Product, 'cesPrice' | 'outPrice' | 'tierPrices'>
): Record<PriceTier, TierPrice> {
  return {
    retail: resolveTierPrice(product, 'retail'),
    wholesale: resolveTierPrice(product, 'wholesale'),
    distributor: resolveTierPrice(product, 'distributor'),
    key_account: resolveTierPrice(product, 'key_account'),
  };
}

/**
 * Calculate line total in UGX for a base-unit quantity under a specific customer price tier.
 */
export function calculateTierLineValue(
  totalUnits: number,
  product: Pick<Product, 'cesPrice' | 'outPrice' | 'unitsPerCase' | 'tierPrices'>,
  tier: PriceTier = 'wholesale'
): number {
  const pricing = resolveTierPrice(product, tier);
  const parsed = fromBaseUnits(totalUnits, product.unitsPerCase);
  if (isCaseOnly(product)) {
    return parsed.cases * pricing.cesPrice;
  }
  return parsed.cases * pricing.cesPrice + parsed.outs * pricing.outPrice;
}
