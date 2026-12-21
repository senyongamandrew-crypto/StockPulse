import { describe, expect, it } from 'vitest';
import { buildDefaultCatalog } from '../data/defaultCatalog';
import { buildDefaultPromotions } from '../data/defaultPromotions';
import {
  buildPromoGroupPresets,
  evaluateActivePromotions,
  formatPromoRuleSummary,
  getPromoQualifyingIds,
  isGroupPromo,
} from '../domain/promotions';
import { formatCasesAndOut } from '../domain/units';
import type { Promotion } from '../types/domain';

describe('Promotion Master Engine', () => {
  const catalog = buildDefaultCatalog('2026-12-20T06:00:00.000Z');
  const productById = new Map(catalog.map((p) => [p.id, p]));
  const defaults = buildDefaultPromotions('2026-12-20T06:00:00.000Z');

  it('preloads the exact 3 default active promotions without altering catalog prices', () => {
    expect(defaults).toHaveLength(3);
    expect(defaults.every((p) => p.active)).toBe(true);

    const rb500 = defaults.find((p) => p.triggerProductId === 'sku-04')!;
    expect(rb500.type).toBe('same_item_case');
    expect(rb500.triggerCes).toBe(15);
    expect(rb500.bonusCes).toBe(1);
    expect(rb500.bonusOut).toBe(0);

    const rbSilver = defaults.find((p) => p.triggerProductId === 'sku-76')!;
    expect(rbSilver.type).toBe('same_item_case');
    expect(rbSilver.triggerCes).toBe(20);
    expect(rbSilver.bonusCes).toBe(1);

    const riham = defaults.find((p) => p.triggerProductId === 'sku-07')!;
    expect(riham.type).toBe('mixed_unit');
    expect(riham.triggerCes).toBe(2);
    expect(riham.bonusOut).toBe(1);
    expect(riham.bonusCes).toBe(0);
  });

  it('scales Same-Item Case Bonus automatically on integer multiples (15+1 -> 30 gives 2 Ces)', () => {
    const paid = new Map<string, number>([
      ['sku-04', 30 * 12], // 30 Ces Rock boom 500ml (12/ces)
    ]);
    const res = evaluateActivePromotions(paid, defaults, productById);
    expect(res.bonusLines).toHaveLength(1);
    expect(res.bonusLines[0].bundlesApplied).toBe(2);
    expect(res.bonusLines[0].bonusUnits).toBe(24); // 2 Ces
    expect(formatCasesAndOut(res.bonusLines[0].bonusUnits, 12)).toBe('2 Ces, 0 Out');
    expect(res.totalValueUgx).toBe(50000); // 2 * 25,000 UGX
  });

  it('handles Mixed-Unit Bonus scaling and canonical overflow (20 Ces Riham -> 10 Out at 12/ces)', () => {
    const paid = new Map<string, number>([
      ['sku-07', 20 * 12], // 20 Ces Riham cola (Default 12/ces)
    ]);
    const res = evaluateActivePromotions(paid, defaults, productById);
    expect(res.bonusLines).toHaveLength(1);
    expect(res.bonusLines[0].bundlesApplied).toBe(10);
    expect(res.bonusLines[0].bonusUnits).toBe(10);
    expect(formatCasesAndOut(res.bonusLines[0].bonusUnits, 12)).toBe('0 Ces, 10 Out');
    expect(res.totalValueUgx).toBe(10000);
  });

  it('counts normalized overflow loose pieces toward case thresholds', () => {
    // 14 Ces + 12 Out on 12/ces Rock boom 500ml = 180 base units = 15 Ces!
    const paid = new Map<string, number>([['sku-04', 14 * 12 + 12]]);
    const res = evaluateActivePromotions(paid, defaults, productById);
    expect(res.bonusLines).toHaveLength(1);
    expect(res.bonusLines[0].bundlesApplied).toBe(1);
    expect(res.bonusLines[0].bonusUnits).toBe(12);
  });

  it('evaluates Cross-Product Bonus rules accurately and ignores inactive rules', () => {
    const crossPromo: Promotion = {
      id: 'promo-cross-oner-water',
      name: 'Oner Appel 300ml → Water 600ml',
      type: 'cross_product',
      active: true,
      triggerProductId: 'sku-11', // Oner Appel 300ml (12/ces)
      triggerCes: 10,
      rewardProductId: 'sku-28', // Water 600ml (Default 12/ces, Ces 5000)
      bonusCes: 1,
      bonusOut: 0,
      createdAt: '',
      updatedAt: '',
    };

    const paid = new Map<string, number>([['sku-11', 25 * 12]]); // 25 Ces -> 2 bundles
    const activeRes = evaluateActivePromotions(paid, [crossPromo], productById);
    expect(activeRes.bonusLines).toHaveLength(1);
    expect(activeRes.bonusLines[0].productId).toBe('sku-28');
    expect(activeRes.bonusLines[0].bonusUnits).toBe(24); // 2 * 12 units/ces
    expect(activeRes.totalValueUgx).toBe(10000); // 2 * 5000 UGX
    expect(formatPromoRuleSummary(crossPromo, productById)).toContain(
      'Buy 10 Ces Oner Appel 300ml → Get 1 Ces Water 600ml Free'
    );

    const pausedRes = evaluateActivePromotions(
      paid,
      [{ ...crossPromo, active: false }],
      productById
    );
    expect(pausedRes.bonusLines).toHaveLength(0);
    expect(pausedRes.totalValueUgx).toBe(0);
  });

  describe('Mix & Match Multi-SKU Group Promotions', () => {
    const presets = buildPromoGroupPresets(catalog);
    const oner200 = presets.find((g) => g.label === 'All Oner 200ml')!;
    const sodasMalts = presets.find((g) => g.label === 'All Sodas & Malts')!;

    it('builds Brand/Category/ml preset groups accurately from the catalog', () => {
      expect(presets.map((g) => g.label)).toEqual(
        expect.arrayContaining([
          'All Oner 200ml',
          'All Oner 300ml',
          'All Oner 500ml',
          'All Sodas & Malts',
        ])
      );
      expect(oner200.productIds.length).toBeGreaterThanOrEqual(4);
      expect(sodasMalts.productIds.length).toBeGreaterThanOrEqual(8);
    });

    it('combines mixed Oner 200ml flavors toward the case threshold and scales multiples', () => {
      const apple200 = catalog.find((p) => /oner/i.test(p.name) && /app/i.test(p.name) && /200ml/i.test(p.name))!;
      const mango200 = catalog.find((p) => /oner/i.test(p.name) && /mango/i.test(p.name) && /200ml/i.test(p.name))!;
      const berries200 = catalog.find((p) => /oner/i.test(p.name) && /berr/i.test(p.name) && /200ml/i.test(p.name))!;

      const promo: Promotion = {
        id: 'promo-oner-200-mix',
        name: 'All Oner 200ml (2 Ces + 1 Out)',
        type: 'mixed_unit',
        active: true,
        qualifyingScope: 'group',
        qualifyingGroupName: 'All Oner 200ml',
        qualifyingProductIds: oner200.productIds,
        triggerProductId: oner200.productIds[0],
        triggerCes: 2,
        rewardProductId: oner200.productIds[0],
        bonusCes: 0,
        bonusOut: 1,
        createdAt: '',
        updatedAt: '',
      };

      expect(isGroupPromo(promo)).toBe(true);
      expect(getPromoQualifyingIds(promo)).toEqual(oner200.productIds);
      expect(formatPromoRuleSummary(promo, productById)).toContain(
        'Buy 2 Ces All Oner 200ml (Mix & Match) → Get 1 Out Free'
      );

      // 1 Ces Apple + 1 Ces Mango = 2 Ces -> 1 Free Out (defaults to primary SKU)
      const cart1 = new Map<string, number>([
        [apple200.id, 1 * apple200.unitsPerCase],
        [mango200.id, 1 * mango200.unitsPerCase],
      ]);
      const res1 = evaluateActivePromotions(cart1, [promo], productById);
      expect(res1.bonusLines).toHaveLength(1);
      expect(res1.bonusLines[0].bundlesApplied).toBe(1);
      expect(res1.bonusLines[0].bonusUnits).toBe(1);
      expect(res1.groupRewardChoices).toHaveLength(1);
      expect(res1.groupRewardChoices[0].totalQualifyingCases).toBe(2);
      expect(res1.groupRewardChoices[0].candidateProductIds).toEqual(oner200.productIds);

      // 3 Ces Mango + 1 Ces Apple = 4 Ces -> 2 Free Out, defaulting to Mango (primary flavor!)
      const cart2 = new Map<string, number>([
        [apple200.id, 1 * apple200.unitsPerCase],
        [mango200.id, 3 * mango200.unitsPerCase],
      ]);
      const res2 = evaluateActivePromotions(cart2, [promo], productById);
      expect(res2.bonusLines[0].bundlesApplied).toBe(2);
      expect(res2.bonusLines[0].bonusUnits).toBe(2);
      expect(res2.bonusLines[0].productId).toBe(mango200.id);

      // Explicit reward flavor override chooses Berries 200ml and tracks exact stock deduction
      const override = new Map<string, string>([[promo.id, berries200.id]]);
      const resOverride = evaluateActivePromotions(cart2, [promo], productById, override);
      expect(resOverride.bonusLines[0].productId).toBe(berries200.id);
      expect(resOverride.totalBonusUnitsByProduct.get(berries200.id)).toBe(2);
      expect(resOverride.totalBonusUnitsByProduct.get(mango200.id)).toBeUndefined();
    });

    it('triggers All Sodas & Malts (Buy 10 Ces → Get 1 Ces Free) across mixed flavors', () => {
      const promo: Promotion = {
        id: 'promo-sodas-malts-10-1',
        name: 'All Sodas & Malts (10 + 1 Ces)',
        type: 'same_item_case',
        active: true,
        qualifyingScope: 'group',
        qualifyingGroupName: 'All Sodas & Malts',
        qualifyingProductIds: sodasMalts.productIds,
        triggerProductId: 'sku-04',
        triggerCes: 10,
        rewardProductId: 'sku-04',
        bonusCes: 1,
        bonusOut: 0,
        createdAt: '',
        updatedAt: '',
      };

      const rb500 = productById.get('sku-04')!; // Rock boom 500ml (12/ces)
      const riham = productById.get('sku-07')!; // Riham cola (12/ces)
      const lavita = catalog.find(
        (p) => sodasMalts.productIds.includes(p.id) && p.id !== rb500.id && p.id !== riham.id
      )!;

      // 4 Ces Rock boom + 3 Ces Riham cola + 3 Ces 3rd soda/malt = 10 Ces -> 1 Free Ces (defaults to rb500)
      const cart = new Map<string, number>([
        [rb500.id, 4 * rb500.unitsPerCase],
        [riham.id, 3 * riham.unitsPerCase],
        [lavita.id, 3 * lavita.unitsPerCase],
      ]);

      const res = evaluateActivePromotions(cart, [promo], productById);
      expect(res.bonusLines).toHaveLength(1);
      expect(res.bonusLines[0].bundlesApplied).toBe(1);
      expect(res.bonusLines[0].productId).toBe(rb500.id);
      expect(res.bonusLines[0].bonusUnits).toBe(rb500.unitsPerCase);
      expect(res.groupRewardChoices[0].totalQualifyingCases).toBe(10);

      // Switching reward to Riham Cola deducts 1 Ces of Riham Cola instead
      const override = new Map<string, string>([[promo.id, riham.id]]);
      const resRiham = evaluateActivePromotions(cart, [promo], productById, override);
      expect(resRiham.bonusLines[0].productId).toBe(riham.id);
      expect(resRiham.bonusLines[0].bonusUnits).toBe(riham.unitsPerCase);
      expect(resRiham.totalBonusUnitsByProduct.get(riham.id)).toBe(riham.unitsPerCase);
    });
  });
});
