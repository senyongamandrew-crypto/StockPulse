import { describe, expect, it } from 'vitest';
import { buildDefaultCatalog } from '../data/defaultCatalog';
import { buildDefaultPromotions } from '../data/defaultPromotions';
import { evaluateActivePromotions, formatPromoRuleSummary } from '../domain/promotions';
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
});
