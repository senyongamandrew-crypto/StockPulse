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

  it('applies smart product-name auto pack rules across all loose-enabled SKUs', () => {
    for (const sku of catalog) {
      if (sku.outPrice > 0) {
        expect(sku.unitsPerCase).toBe(deriveUnitsPerCase(sku.name, sku.outPrice));
        expect([6, 8, 12, 20, 24]).toContain(sku.unitsPerCase);
      } else {
        expect(sku.unitsPerCase).toBe(1);
      }
    }
  });

  it('verifies smart auto pack size rule assignments and exact category counts', () => {
    const byCode = new Map(catalog.map((p) => [p.code, p]));
    expect(byCode.get(1)?.unitsPerCase).toBe(12); // Oner Pineapple 200ml -> Default 12
    expect(byCode.get(4)?.unitsPerCase).toBe(12); // Rock boom 500ml -> Default 12
    expect(byCode.get(7)?.unitsPerCase).toBe(12); // Riham cola -> Default 12
    expect(byCode.get(19)?.unitsPerCase).toBe(12); // Coffee malt -> Default 12
    expect(byCode.get(23)?.unitsPerCase).toBe(20); // Super pop -> Super Pop Rule 20
    expect(byCode.get(26)?.unitsPerCase).toBe(24); // Krystal shrink -> Crystal Rule 24
    expect(byCode.get(27)?.unitsPerCase).toBe(24); // Krystal box -> Crystal Rule 24
    expect(byCode.get(28)?.unitsPerCase).toBe(12); // Water 600ml -> Default 12
    expect(byCode.get(29)?.unitsPerCase).toBe(12); // Water 1.5l -> NOT 1L -> Default 12
    expect(byCode.get(31)?.unitsPerCase).toBe(6); // Oner mango 1l -> 1L Rule 6
    expect(byCode.get(33)?.unitsPerCase).toBe(6); // Oner Apple 1l -> 1L Rule 6
    expect(byCode.get(36)?.unitsPerCase).toBe(6); // Oner Berries 1l -> 1L Rule 6
    expect(byCode.get(63)?.unitsPerCase).toBe(8); // Max boom -> Max Boom / Krunch Rule 8
    expect(byCode.get(72)?.unitsPerCase).toBe(12); // Cafe -> Default 12
    expect(byCode.get(76)?.unitsPerCase).toBe(12); // Rockboom silver -> Default 12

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

  it('verifies preset pack sizes include 1, 6, 8, 12, 20, 24, 30', async () => {
    const { PACK_SIZE_PRESETS, resolveAutoPackSize } = await import('../domain/units');
    expect([...PACK_SIZE_PRESETS]).toEqual([1, 6, 8, 12, 20, 24, 30]);
    expect(resolveAutoPackSize('Oner mango 1l')).toEqual({
      unitsPerCase: 6,
      ruleLabel: '1L Rule',
    });
    expect(resolveAutoPackSize('Riham cola')).toEqual({
      unitsPerCase: 12,
      ruleLabel: 'Default',
    });
  });
});
