import type { CasesAndOut, Product } from '../types/domain';

/**
 * Determine whether an SKU is case-only (loose Out sales disabled).
 * An SKU is case-only strictly when outPrice is 0 (or less).
 */
export function isCaseOnly(product: Pick<Product, 'outPrice'>): boolean {
  return product.outPrice <= 0;
}

/**
 * Auto-calculate base loose units per full case from prices.
 * - When outPrice > 0: Math.round(cesPrice / outPrice), minimum 1.
 * - When outPrice <= 0 (case-only): defaults to 1 unit per case so loose sales
 *   remain disabled and 1 carton = 1 canonical unit unless overridden in Catalog.
 */
export function deriveUnitsPerCase(cesPrice: number, outPrice: number): number {
  const safeCes = Math.max(0, Number.isFinite(cesPrice) ? cesPrice : 0);
  const safeOut = Math.max(0, Number.isFinite(outPrice) ? outPrice : 0);
  if (safeOut <= 0) {
    return 1;
  }
  return Math.max(1, Math.round(safeCes / safeOut));
}

/**
 * Normalize pack multiplier safely so division by zero or fractional units never occur.
 */
export function safeMultiplier(unitsPerCase: number): number {
  if (!Number.isFinite(unitsPerCase) || unitsPerCase < 1) {
    return 1;
  }
  return Math.floor(unitsPerCase);
}

/**
 * Convert Cases ("Ces") and loose pieces/bottles ("Out") into canonical base loose units.
 * Negative inputs are clamped to 0 for non-negative load/sale entries.
 */
export function toBaseUnits(
  cases: number,
  outs: number,
  unitsPerCase: number,
  allowLoose = true
): number {
  const mult = safeMultiplier(unitsPerCase);
  const cleanCases = Math.max(0, Math.floor(Number.isFinite(cases) ? cases : 0));
  const cleanOuts = allowLoose
    ? Math.max(0, Math.floor(Number.isFinite(outs) ? outs : 0))
    : 0;
  return cleanCases * mult + cleanOuts;
}

/**
 * Decompose canonical base loose units back into normalized X Ces, Y Out.
 * Preserves sign flag cleanly for shortage/variance display in Balance screens.
 */
export function fromBaseUnits(totalUnits: number, unitsPerCase: number): CasesAndOut {
  const mult = safeMultiplier(unitsPerCase);
  const cleanTotal = Math.trunc(Number.isFinite(totalUnits) ? totalUnits : 0);
  const isNegative = cleanTotal < 0;
  const absTotal = Math.abs(cleanTotal);
  return {
    cases: Math.floor(absTotal / mult),
    outs: absTotal % mult,
    totalUnits: cleanTotal,
    isNegative,
  };
}

/**
 * Canonical human-readable stock string: "X Ces, Y Out" (always explicit, never ambiguous).
 */
export function formatCasesAndOut(totalUnits: number, unitsPerCase: number): string {
  const parsed = fromBaseUnits(totalUnits, unitsPerCase);
  const prefix = parsed.isNegative ? '-' : '';
  return `${prefix}${parsed.cases} Ces, ${parsed.outs} Out`;
}

/**
 * Calculate canonical stock value in UGX using exact field pricing:
 *   fullCases * cesPrice + remainderOuts * outPrice
 * For case-only SKUs (outPrice <= 0), only full cases carry priced value.
 */
export function calculateStockValue(
  totalUnits: number,
  product: Pick<Product, 'cesPrice' | 'outPrice' | 'unitsPerCase'>
): number {
  const parsed = fromBaseUnits(totalUnits, product.unitsPerCase);
  const caseOnly = isCaseOnly(product);
  const gross = parsed.cases * product.cesPrice + (caseOnly ? 0 : parsed.outs * product.outPrice);
  const rounded = Math.round(gross);
  return parsed.isNegative ? -rounded : rounded;
}

/**
 * Effective implied per-unit rate inside a full case (rounded to nearest UGX).
 */
export function effectiveUnitPrice(
  product: Pick<Product, 'cesPrice' | 'unitsPerCase'>
): number {
  const mult = safeMultiplier(product.unitsPerCase);
  return Math.round(product.cesPrice / mult);
}

/**
 * Re-index an existing base-unit balance when a user edits unitsPerCase in Catalog.
 * - `preserve_cases_out`: keeps the physical count "X Ces, Y Out" unchanged
 *   (crucial when updating a case-only item from 1/ces to 12/ces without erasing cases).
 * - `preserve_total_units`: keeps total loose pieces unchanged and re-splits into new Ces/Out.
 */
export function reindexStockUnits(
  currentTotalUnits: number,
  oldUnitsPerCase: number,
  newUnitsPerCase: number,
  strategy: 'preserve_cases_out' | 'preserve_total_units'
): number {
  if (strategy === 'preserve_total_units') {
    return currentTotalUnits;
  }
  const parsed = fromBaseUnits(currentTotalUnits, oldUnitsPerCase);
  const newMult = safeMultiplier(newUnitsPerCase);
  const nextAbs = parsed.cases * newMult + parsed.outs;
  return parsed.isNegative ? -nextAbs : nextAbs;
}
