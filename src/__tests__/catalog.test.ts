import { describe, expect, it } from 'vitest';
import { buildDefaultCatalog, RAW_DEFAULT_CATALOG } from '../data/defaultCatalog';
import { CATEGORIES } from '../types/domain';
import { deriveUnitsPerCase, isCaseOnly } from '../domain/units';

describe('Default Harris International 77-SKU Catalog', () => {
  const catalog = buildDefaultCatalog('2026-12-20T06:00:00.000Z');

  it('preloads all 77 SKUs without truncation or duplicate codes/IDs', () => {
    expect(RAW_DEFAULT_CATALOG).toHaveLength(77);
    expect(catalog).toHaveLength(77);

    const codes = catalog.map((p) => p.code);
    expect(codes).toEqual(Array.from({ length: 77 }, (_, idx) => idx + 1));

    const ids = new Set(catalog.map((p) => p.id));
    expect(ids.size).toBe(77);
  });

  it('assigns valid categories and positive case prices to every SKU', () => {
    const validCategories = new Set<string>(CATEGORIES);
    for (const sku of catalog) {
      expect(validCategories.has(sku.category)).toBe(true);
      expect(sku.cesPrice).toBeGreaterThan(0);
      expect(sku.outPrice).toBeGreaterThanOrEqual(0);
      expect(sku.name.trim().length).toBeGreaterThan(0);
      expect(sku.isBuiltIn).toBe(true);
      expect(sku.isUnitsPerCaseCustom).toBe(false);
    }
  });

  it('marks the exact four Out: 0 SKUs as case-only defaulting to 1 unit per case', () => {
    const caseOnlySkus = catalog.filter((p) => isCaseOnly(p));
    expect(caseOnlySkus.map((p) => [p.code, p.name, p.cesPrice, p.unitsPerCase])).toEqual([
      [20, 'Milk and honey', 8500, 1],
      [37, 'Red 84', 14000, 1],
      [58, 'Cream60', 5000, 1],
      [77, 'Water 320ml', 5500, 1],
    ]);
  });

  it('auto-calculates unitsPerCase via Math.round(cesPrice / outPrice) across all loose-enabled SKUs', () => {
    for (const sku of catalog) {
      if (sku.outPrice > 0) {
        expect(sku.unitsPerCase).toBe(Math.round(sku.cesPrice / sku.outPrice));
        expect(sku.unitsPerCase).toBe(deriveUnitsPerCase(sku.cesPrice, sku.outPrice));
        expect(sku.unitsPerCase).toBeGreaterThanOrEqual(1);
      } else {
        expect(sku.unitsPerCase).toBe(1);
      }
    }
  });

  it('verifies key rounding boundary SKUs and exact category counts', () => {
    const byCode = new Map(catalog.map((p) => [p.code, p]));
    expect(byCode.get(1)?.unitsPerCase).toBe(10); // Oner Pineapple 200ml: 10000/1000
    expect(byCode.get(4)?.unitsPerCase).toBe(12); // Rock boom 500ml: round(25000/2100)
    expect(byCode.get(7)?.unitsPerCase).toBe(10); // Riham cola: round(9500/1000)=10
    expect(byCode.get(19)?.unitsPerCase).toBe(9); // Coffee malt: round(13000/1500)=9
    expect(byCode.get(23)?.unitsPerCase).toBe(19); // Super pop: round(58000/3000)=19
    expect(byCode.get(26)?.unitsPerCase).toBe(8); // Krystal shrink: round(7500/1000)=8
    expect(byCode.get(27)?.unitsPerCase).toBe(16); // Krystal box: 16000/1000
    expect(byCode.get(28)?.unitsPerCase).toBe(5); // Water 600ml: 5000/1000
    expect(byCode.get(31)?.unitsPerCase).toBe(6); // Oner mango 1l: round(22500/4000)=6
    expect(byCode.get(42)?.unitsPerCase).toBe(6); // Jars 1kg: round(76000/13000)=6
    expect(byCode.get(52)?.unitsPerCase).toBe(21); // caramela: 42000/2000
    expect(byCode.get(67)?.unitsPerCase).toBe(6); // Sky (p): round(96000/16500)=6
    expect(byCode.get(70)?.unitsPerCase).toBe(5); // Lavita 500ml: round(17000/3500)=5
    expect(byCode.get(72)?.unitsPerCase).toBe(30); // Cafe: 48000/1600
    expect(byCode.get(73)?.unitsPerCase).toBe(9); // Fortunes pop: round(68000/8000)=9
    expect(byCode.get(76)?.unitsPerCase).toBe(12); // Rockboom silver: 18000/1500

    const countByCat = catalog.reduce<Record<string, number>>((acc, sku) => {
      acc[sku.category] = (acc[sku.category] ?? 0) + 1;
      return acc;
    }, {});
    expect(countByCat['Sodas & Sparkling']).toBe(15);
    expect(countByCat['Juices & Water']).toBe(17);
    expect(countByCat['Energy & Malt']).toBe(9);
    expect(countByCat['Biscuits & Sweets']).toBe(36);
    expect(
      countByCat['Sodas & Sparkling'] +
        countByCat['Juices & Water'] +
        countByCat['Energy & Malt'] +
        countByCat['Biscuits & Sweets']
    ).toBe(77);
  });

  it('ensures remainder loose value is strictly below case price for every SKU', () => {
    for (const sku of catalog) {
      if (sku.outPrice > 0) {
        const maxLooseRemainderValue = (sku.unitsPerCase - 1) * sku.outPrice;
        expect(maxLooseRemainderValue).toBeLessThan(sku.cesPrice);
      }
    }
  });
});
