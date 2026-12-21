import type { CasesAndOut, Product } from '../types/domain';

/**
 * Determine whether an SKU is case-only (loose Out sales disabled).
 * An SKU is case-only strictly when outPrice is 0 (or less).
 */
export function isCaseOnly(product: Pick<Product, 'outPrice'>): boolean {
  return product.outPrice <= 0;
}

export interface AutoPackResult {
  unitsPerCase: number;
  ruleLabel: string;
}

export const PACK_SIZE_PRESETS = [1, 6, 8, 12, 20, 24, 30] as const;

/**
 * Smart case-insensitive product-name detection for Units per Case (Auto mode).
 * Replaces legacy Math.round(cesPrice / outPrice) division guessing.
 * - Case-only SKUs (outPrice <= 0 when flagged case-only): 1 pc/case (Case Only)
 * - 1L, 1 L, 1 Litre, 1 Liter -> 6 pcs/case (1L Rule)
 * - Max Boom, Krunch          -> 8 pcs/case (Max Boom / Krunch Rule)
 * - Super Pop                 -> 20 pcs/case (Super Pop Rule)
 * - Crystal (and Krystal)     -> 24 pcs/case (Crystal Rule)
 * - All other products        -> 12 pcs/case (Default)
 */
export function resolveAutoPackSize(
  productName: string,
  options?: { caseOnly?: boolean }
): AutoPackResult {
  if (options?.caseOnly) {
    return { unitsPerCase: 1, ruleLabel: 'Case Only' };
  }
  const name = productName.trim();
  if (/(?:^|[^0-9.])1\s*(?:l|litre|liter)(?![a-z0-9])/i.test(name)) {
    return { unitsPerCase: 6, ruleLabel: '1L Rule' };
  }
  if (/max\s*boom|krunch/i.test(name)) {
    return { unitsPerCase: 8, ruleLabel: 'Max Boom / Krunch Rule' };
  }
  if (/super\s*pop/i.test(name)) {
    return { unitsPerCase: 20, ruleLabel: 'Super Pop Rule' };
  }
  if (/\b[ck]rystal\b/i.test(name)) {
    return { unitsPerCase: 24, ruleLabel: 'Crystal Rule' };
  }
  return { unitsPerCase: 12, ruleLabel: 'Default' };
}

/**
 * Convenience helper returning the auto unitsPerCase multiplier from product name.
 * When outPrice is explicitly <= 0 (case-only SKU), defaults to 1 pc/case.
 */
export function deriveUnitsPerCase(productName: string, outPrice?: number): number {
  const isExplicitCaseOnly = typeof outPrice === 'number' && outPrice <= 0;
  return resolveAutoPackSize(productName, { caseOnly: isExplicitCaseOnly }).unitsPerCase;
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
