import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  deletePromotionRecord,
  getDb,
  hydrateDatabase,
  importBackupPayload,
  recordSaleTransaction,
  saveDayAuditCash,
  saveDayAuditPhysicalCount,
  savePromotionRecord,
  setOpeningLoadUnits,
  setRouteDayStatus,
  voidSaleTransaction,
} from '../db/stockPulseDb';
import { computeCashReconciliation, computeStockAudit } from '../domain/audit';
import {
  buildBackupPayload,
  buildStockBalanceCsv,
  validateBackupJson,
} from '../domain/backup';
import { computeRouteDaySummary } from '../domain/ledger';
import { evaluateActivePromotions } from '../domain/promotions';
import { buildDailyRouteReportText } from '../domain/report';
import { calculateStockValue, formatCasesAndOut } from '../domain/units';
import type { Promotion } from '../types/domain';

describe('Phase 2 End-to-End IndexedDB Flows (Promos, POS, Audits)', () => {
  beforeEach(async () => {
    const db = await getDb();
    const tx = db.transaction(
      ['products', 'days', 'movements', 'promotions', 'sales', 'audits', 'settings'],
      'readwrite'
    );
    await Promise.all([
      tx.objectStore('products').clear(),
      tx.objectStore('days').clear(),
      tx.objectStore('movements').clear(),
      tx.objectStore('promotions').clear(),
      tx.objectStore('sales').clear(),
      tx.objectStore('audits').clear(),
      tx.objectStore('settings').clear(),
    ]);
    await tx.done;
  });

  it('seeds 77 unchanged SKUs and 3 default active promos once (does not resurrect deleted promos)', async () => {
    const state1 = await hydrateDatabase();
    expect(state1.products).toHaveLength(77);
    expect(state1.promotions).toHaveLength(3);
    expect(state1.promotions.every((p) => p.active)).toBe(true);

    // Delete all 3 promos and re-hydrate -> should remain 0 because promosSeeded is true
    for (const p of state1.promotions) {
      await deletePromotionRecord(p.id);
    }
    const state2 = await hydrateDatabase();
    expect(state2.promotions).toHaveLength(0);
  });

  it('records shop sale with auto-promo + manual bonus + split payment, blocks oversell, and voids cleanly', async () => {
    const init = await hydrateDatabase();
    const dayId = init.settings.activeDayId;
    const productById = new Map(init.products.map((p) => [p.id, p]));
    const rb500 = productById.get('sku-04')!; // 25000/ces, 2100/out, 12/ces
    const riham = productById.get('sku-07')!; // 9500/ces, 1000/out, 10/ces
    const water600 = productById.get('sku-28')!; // 5000/ces, 1000/out, 5/ces

    // Load Morning Stock: 35 Ces Rock boom 500ml, 5 Ces Riham cola, 1 Ces Water 600ml
    await setOpeningLoadUnits(dayId, rb500, 35 * 12);
    await setOpeningLoadUnits(dayId, riham, 5 * 10);
    await setOpeningLoadUnits(dayId, water600, 1 * 5);
    await setRouteDayStatus(dayId, 'locked');

    // Add a Cross-Product promo: Buy 2 Ces Riham cola -> Get 1 Ces Water 600ml free
    const crossPromo: Promotion = {
      id: 'promo-riham-water',
      name: 'Riham → Water',
      type: 'cross_product',
      active: true,
      triggerProductId: riham.id,
      triggerCes: 2,
      rewardProductId: water600.id,
      bonusCes: 1,
      bonusOut: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const promos = await savePromotionRecord(crossPromo);

    // Sale 1: Buy 30 Ces Rock boom 500ml (triggers 2 Ces auto promo!) + 1 manual Out free
    const cart1Paid = new Map([[rb500.id, 30 * 12]]);
    const cart1Promo = evaluateActivePromotions(cart1Paid, promos, productById);
    expect(cart1Promo.bonusLines).toHaveLength(1);
    expect(cart1Promo.bonusLines[0].bonusUnits).toBe(24); // 2 Ces

    const totalBill1 = 30 * 25000; // 750,000 UGX
    const sale1 = await recordSaleTransaction({
      dayId,
      shopNameInput: 'Kato Wholesalers',
      paidLines: [
        {
          productId: rb500.id,
          productCode: rb500.code,
          productName: rb500.name,
          unitsPerCaseSnapshot: rb500.unitsPerCase,
          cesPriceSnapshot: rb500.cesPrice,
          outPriceSnapshot: rb500.outPrice,
          paidCases: 30,
          paidOuts: 0,
          paidUnits: 360,
          lineValueUgx: totalBill1,
        },
      ],
      promoBonusLines: cart1Promo.bonusLines,
      manualBonusLines: [
        {
          productId: rb500.id,
          productCode: rb500.code,
          productName: rb500.name,
          unitsPerCaseSnapshot: rb500.unitsPerCase,
          cesPriceSnapshot: rb500.cesPrice,
          outPriceSnapshot: rb500.outPrice,
          bonusUnits: 1, // 1 Out manual free
          source: 'manual',
          stockValueUgx: calculateStockValue(1, rb500),
        },
      ],
      payment: {
        method: 'split',
        cashAmount: 500000,
        momoAmount: 150000,
        creditAmount: 100000,
        reference: '0772-000111',
      },
    });
    expect(sale1.ok).toBe(true);
    if (!sale1.ok) return;
    expect(sale1.sale.receiptNumber).toBe(1);
    expect(sale1.sale.totalPromoValueUgx).toBe(50000);
    expect(sale1.sale.totalManualBonusValueUgx).toBe(2100);

    // Remaining Rock boom 500ml: 35*12 - 30*12 - 2*12 - 1 = 35 units (2 Ces, 11 Out)
    const after1Summary = computeRouteDaySummary(
      init.products,
      sale1.movements.filter((m) => m.dayId === dayId)
    );
    expect(after1Summary.byProductId.get(rb500.id)?.netUnits).toBe(35);
    expect(formatCasesAndOut(35, 12)).toBe('2 Ces, 11 Out');

    // Attempt Oversell #1: try buying 3 Ces Rock boom 500ml (only 2 Ces, 11 Out left)
    const oversell1 = await recordSaleTransaction({
      dayId,
      shopNameInput: '',
      paidLines: [
        {
          productId: rb500.id,
          productCode: rb500.code,
          productName: rb500.name,
          unitsPerCaseSnapshot: 12,
          cesPriceSnapshot: 25000,
          outPriceSnapshot: 2100,
          paidCases: 3,
          paidOuts: 0,
          paidUnits: 36,
          lineValueUgx: 75000,
        },
      ],
      promoBonusLines: [],
      manualBonusLines: [],
      payment: { method: 'cash', cashAmount: 75000, momoAmount: 0, creditAmount: 0 },
    });
    expect(oversell1.ok).toBe(false);
    if (!oversell1.ok) {
      expect(oversell1.error).toContain('Insufficient stock');
    }

    // Attempt Oversell #2 (cross-product reward shortage!):
    // Buying 4 Ces Riham triggers 2 Ces Water 600ml free, but only 1 Ces Water 600ml is loaded!
    const cart2Paid = new Map([[riham.id, 4 * 10]]);
    const cart2Promo = evaluateActivePromotions(cart2Paid, promos, productById);
    const oversell2 = await recordSaleTransaction({
      dayId,
      shopNameInput: '',
      paidLines: [
        {
          productId: riham.id,
          productCode: riham.code,
          productName: riham.name,
          unitsPerCaseSnapshot: 10,
          cesPriceSnapshot: 9500,
          outPriceSnapshot: 1000,
          paidCases: 4,
          paidOuts: 0,
          paidUnits: 40,
          lineValueUgx: 38000,
        },
      ],
      promoBonusLines: cart2Promo.bonusLines,
      manualBonusLines: [],
      payment: { method: 'cash', cashAmount: 38000, momoAmount: 0, creditAmount: 0 },
    });
    expect(oversell2.ok).toBe(false);
    if (!oversell2.ok) {
      expect(oversell2.error).toContain('Water 600ml');
    }

    // End-of-Day Audit: Cash shortage of -5,000 + Stock shortage of -1 Ces Rock boom 500ml
    await saveDayAuditCash(dayId, 495000); // expected 500,000
    await saveDayAuditPhysicalCount(dayId, rb500.id, 23); // expected 35 -> -12 = -1 Ces shortage
    const afterAudit = await hydrateDatabase();
    const audit = afterAudit.audits.find((a) => a.dayId === dayId)!;
    const cashSummary = computeCashReconciliation(
      afterAudit.sales.filter((s) => s.dayId === dayId),
      audit
    );
    expect(cashSummary.expectedCashUgx).toBe(500000);
    expect(cashSummary.actualCashUgx).toBe(495000);
    expect(cashSummary.cashVarianceUgx).toBe(-5000);
    expect(cashSummary.totalMomoUgx).toBe(150000);
    expect(cashSummary.totalCreditUgx).toBe(100000);
    expect(cashSummary.creditShops[0].shopName).toBe('Kato Wholesalers');
    expect(cashSummary.totalBonusValueUgx).toBe(52100);

    const stockAudit = computeStockAudit(after1Summary.positions, audit);
    const rbAuditRow = stockAudit.rows.find((r) => r.position.product.id === rb500.id)!;
    expect(rbAuditRow.status).toBe('shortage');
    expect(rbAuditRow.varianceUnits).toBe(-12);
    expect(rbAuditRow.varianceValueUgx).toBe(-25000);
    expect(stockAudit.totalShortageValueUgx).toBe(25000);

    // Daily Route Report text
    const report = buildDailyRouteReportText({
      day: afterAudit.days.find((d) => d.id === dayId)!,
      settings: afterAudit.settings,
      summary: after1Summary,
      cash: cashSummary,
      stockAudit,
    });
    expect(report).toContain('STOCKPULSE DAILY ROUTE REPORT');
    expect(report).toContain('Expected Cash in Hand: UGX 500,000');
    expect(report).toContain('SHORTAGE UGX -5,000');
    expect(report).toContain('Kato Wholesalers: UGX 100,000');
    expect(report).toContain('Rock boom 500ml');

    // CSV includes Phase 2 columns
    const csv = buildStockBalanceCsv(dayId, after1Summary, audit);
    expect(csv.split('\r\n')[0]).toContain('Paid Sold (Ces/Out)');
    expect(csv.split('\r\n')[0]).toContain('Physical Count (Ces/Out)');

    // Void Sale 1 -> restores 100% of Rock boom 500ml (back to 35 Ces = 420 units)
    const afterVoid = await voidSaleTransaction(sale1.sale.id, 'Wrong shop');
    const restoredSummary = computeRouteDaySummary(
      init.products,
      afterVoid.movements.filter((m) => m.dayId === dayId)
    );
    expect(restoredSummary.byProductId.get(rb500.id)?.netUnits).toBe(35 * 12);
    expect(afterVoid.sales.find((s) => s.id === sale1.sale.id)?.voided).toBe(true);

    // Verify v2 backup round-trip + v1 backward compatibility
    const v2Payload = buildBackupPayload(
      afterAudit.products,
      afterAudit.days,
      afterVoid.movements,
      afterAudit.settings,
      { promotions: promos, sales: afterVoid.sales, audits: afterAudit.audits }
    );
    const checkV2 = validateBackupJson(JSON.stringify(v2Payload));
    expect(checkV2.ok).toBe(true);
    if (checkV2.ok) {
      const rehydrated = await importBackupPayload(checkV2.data);
      expect(rehydrated.promotions).toHaveLength(4);
      expect(rehydrated.sales).toHaveLength(1);
    }

    const v1Json = JSON.stringify({
      app: 'StockPulse',
      schemaVersion: 1,
      exportedAt: new Date().toISOString(),
      products: init.products,
      days: init.days,
      movements: [],
      settings: { ...init.settings, promosSeeded: false },
    });
    const checkV1 = validateBackupJson(v1Json);
    expect(checkV1.ok).toBe(true);
    if (checkV1.ok) {
      const rehydratedV1 = await importBackupPayload(checkV1.data);
      expect(rehydratedV1.products).toHaveLength(77);
      expect(rehydratedV1.promotions).toHaveLength(3); // auto-seeds default promos cleanly!
    }
  });
});
