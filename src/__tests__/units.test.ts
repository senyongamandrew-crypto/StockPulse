import { describe, expect, it } from 'vitest';
import {
  calculateStockValue,
  deriveUnitsPerCase,
  effectiveUnitPrice,
  formatCasesAndOut,
  fromBaseUnits,
  reindexStockUnits,
  toBaseUnits,
} from '../domain/units';

describe('Base-Unit Conversion Engine', () => {
  it('converts cases and loose units into canonical base units', () => {
    expect(toBaseUnits(14, 5, 10)).toBe(145);
    expect(toBaseUnits(0, 0, 12)).toBe(0);
    // Overflow normalization: 1 Ces, 12 Out at 10/ces -> 22 base units -> 2 Ces, 2 Out
    const overflow = toBaseUnits(1, 12, 10);
    expect(overflow).toBe(22);
    expect(fromBaseUnits(overflow, 10)).toEqual({
      cases: 2,
      outs: 2,
      totalUnits: 22,
      isNegative: false,
    });
    expect(formatCasesAndOut(overflow, 10)).toBe('2 Ces, 2 Out');
  });

  it('ignores loose units when allowLoose is false (case-only items)', () => {
    expect(toBaseUnits(5, 3, 1, false)).toBe(5);
    expect(toBaseUnits(5, 3, 12, false)).toBe(60);
    expect(formatCasesAndOut(5, 1)).toBe('5 Ces, 0 Out');
  });

  it('handles negative balances cleanly for shortages', () => {
    expect(fromBaseUnits(-14, 10)).toEqual({
      cases: 1,
      outs: 4,
      totalUnits: -14,
      isNegative: true,
    });
    expect(formatCasesAndOut(-14, 10)).toBe('-1 Ces, 4 Out');
  });

  it('calculates exact field valuation from canonical cases and remainder outs', () => {
    const rihamCola = { cesPrice: 9500, outPrice: 1000, unitsPerCase: 10 };
    // 22 units -> 2 Ces (19000) + 2 Out (2000) = 21000
    expect(calculateStockValue(22, rihamCola)).toBe(21000);
    // 10 units -> 1 full case = 9500
    expect(calculateStockValue(10, rihamCola)).toBe(9500);
    // 9 units -> 9 loose pieces = 9000
    expect(calculateStockValue(9, rihamCola)).toBe(9000);

    const caseOnly = { cesPrice: 8500, outPrice: 0, unitsPerCase: 1 };
    expect(calculateStockValue(6, caseOnly)).toBe(51000);
    // Case-only with user-overridden pack size of 12
    const caseOnlyPack12 = { cesPrice: 8500, outPrice: 0, unitsPerCase: 12 };
    expect(calculateStockValue(24, caseOnlyPack12)).toBe(17000);
    expect(calculateStockValue(29, caseOnlyPack12)).toBe(17000);
  });

  it('resolves smart auto pack sizes by product name (no price division)', () => {
    expect(deriveUnitsPerCase('Oner Mango 1L', 4000)).toBe(6);
    expect(deriveUnitsPerCase('Oner Apple 1 L', 4000)).toBe(6);
    expect(deriveUnitsPerCase('Juice 1 Litre', 3500)).toBe(6);
    expect(deriveUnitsPerCase('Water 1 Liter', 3000)).toBe(6);
    expect(deriveUnitsPerCase('Water 1.5L', 1500)).toBe(12); // must NOT match 1L rule!

    expect(deriveUnitsPerCase('Max boom', 7500)).toBe(8);
    expect(deriveUnitsPerCase('Max Boom Energy', 7000)).toBe(8);
    expect(deriveUnitsPerCase('Krunch Biscuit', 2500)).toBe(8);

    expect(deriveUnitsPerCase('Super pop', 3000)).toBe(20);
    expect(deriveUnitsPerCase('Super Pop Assorted', 3000)).toBe(20);

    expect(deriveUnitsPerCase('Crystal Water 500ml', 1000)).toBe(24);
    expect(deriveUnitsPerCase('Krystal shrink', 1000)).toBe(24);
    expect(deriveUnitsPerCase('Krystal box', 1000)).toBe(24);

    // Defaults to 12 regardless of cesPrice / outPrice ratio
    expect(deriveUnitsPerCase('Oner Pineapple 200ml', 1000)).toBe(12);
    expect(deriveUnitsPerCase('Riham cola', 1000)).toBe(12);
    expect(deriveUnitsPerCase('Water 600ml', 1000)).toBe(12);
    expect(deriveUnitsPerCase('Cafe', 1600)).toBe(12);
    // Explicit case-only SKU (outPrice <= 0) defaults to 1 pc/case
    expect(deriveUnitsPerCase('Milk and honey', 0)).toBe(1);
  });

  it('computes effective unit price cleanly', () => {
    expect(effectiveUnitPrice({ cesPrice: 10000, unitsPerCase: 10 })).toBe(1000);
    expect(effectiveUnitPrice({ cesPrice: 9500, unitsPerCase: 10 })).toBe(950);
    expect(effectiveUnitPrice({ cesPrice: 8500, unitsPerCase: 1 })).toBe(8500);
  });

  it('re-indexes existing stock safely under both strategies', () => {
    // Case-only Milk and honey loaded as 5 Ces at 1/ces -> updated to 12/ces
    // Preserving Ces & Out keeps 5 Ces = 60 base units (no stock loss!)
    expect(reindexStockUnits(5, 1, 12, 'preserve_cases_out')).toBe(60);
    // Preserving total base units keeps 5 base units (becomes 0 Ces, 5 Out)
    expect(reindexStockUnits(5, 1, 12, 'preserve_total_units')).toBe(5);
    // Loose item 2 Ces, 3 Out at 10/ces (23 units) changed to 12/ces
    expect(reindexStockUnits(23, 10, 12, 'preserve_cases_out')).toBe(27);
    expect(reindexStockUnits(23, 10, 12, 'preserve_total_units')).toBe(23);
  });
});
