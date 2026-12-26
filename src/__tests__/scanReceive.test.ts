import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  getDb,
  hydrateDatabase,
  recordSaleTransaction,
  recordScannedRestock,
  saveProductRecord,
} from '../db/stockPulseDb';
import { findProductByBarcode } from '../domain/barcodes';
import { computeRouteDaySummary } from '../domain/ledger';
import type { Product, SalePaidLine } from '../types/domain';

function makeScannedProduct(overrides?: Partial<Product>): Product {
  const now = '2026-12-26T06:00:00.000Z';
  return {
    id: 'sku-custom-scan-1',
    code: 78,
    name: 'Oner Apple 500ml (Scan Test)',
    category: 'Juices & Water',
    cesPrice: 12000,
    outPrice: 1200,
    unitsPerCase: 12,
    isUnitsPerCaseCustom: true,
    isBuiltIn: false,
    barcode: '0001234567895',
    packBarcodes: [{ barcode: '4006381333931', label: 'Carton (12 pcs)', units: 12 }],
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('Scan-First Stock Intake (offline IndexedDB)', () => {
  beforeEach(async () => {
    const db = await getDb();
    const tx = db.transaction(['products', 'days', 'movements', 'settings'], 'readwrite');
    await Promise.all([
      tx.objectStore('products').clear(),
      tx.objectStore('days').clear(),
      tx.objectStore('movements').clear(),
      tx.objectStore('settings').clear(),
    ]);
    await tx.done;
  });

  it('stores the barcode as a trimmed string with leading zeros preserved', async () => {
    await hydrateDatabase();
    await saveProductRecord(makeScannedProduct());

    const hydrated = await hydrateDatabase();
    const saved = hydrated.products.find((p) => p.id === 'sku-custom-scan-1')!;
    expect(saved.barcode).toBe('0001234567895');
    expect(saved.packBarcodes?.[0].barcode).toBe('4006381333931');

    const match = findProductByBarcode(hydrated.products, ' 0001234567895 ');
    expect(match?.product.id).toBe('sku-custom-scan-1');
    expect(match?.units).toBe(1);

    const packMatch = findProductByBarcode(hydrated.products, '4006381333931');
    expect(packMatch?.units).toBe(12);
  });

  it('blocks duplicate barcodes (primary and pack) for active products', async () => {
    await hydrateDatabase();
    await saveProductRecord(makeScannedProduct());

    await expect(
      saveProductRecord(makeScannedProduct({ id: 'sku-custom-scan-2', code: 79, name: 'Copy' }))
    ).rejects.toThrow(/already used by Oner Apple 500ml \(Scan Test\)/);

    await expect(
      saveProductRecord(
        makeScannedProduct({
          id: 'sku-custom-scan-3',
          code: 80,
          name: 'Pack conflict',
          barcode: '6009999999991',
        })
      )
    ).rejects.toThrow(/already used by/);
  });

  it('writes stock, prices, weighted cost and before/added/after audit atomically', async () => {
    const initial = await hydrateDatabase();
    const dayId = initial.settings.activeDayId;
    await saveProductRecord(makeScannedProduct());

    const first = await recordScannedRestock({
      dayId,
      productId: 'sku-custom-scan-1',
      addedUnits: 12,
      packs: 1,
      packUnits: 12,
      packLabel: 'Carton (12 pcs)',
      costPerCaseUgx: 12000,
      cesPrice: 12000,
      outPrice: 1200,
      actorName: 'Andrew',
      scannedBarcode: '4006381333931',
    });

    expect(first.previousUnits).toBe(0);
    expect(first.newUnits).toBe(12);
    expect(first.unitCostUgx).toBe(1000);
    expect(first.weightedUnitCostUgx).toBe(1000);

    const firstMovement = first.movements.find(
      (m) => m.id === first.movements.find((x) => x.type === 'DEPOT_RESTOCK')?.id
    )!;
    expect(firstMovement.type).toBe('DEPOT_RESTOCK');
    expect(firstMovement.deltaUnits).toBe(12);
    expect(firstMovement.stockBeforeUnits).toBe(0);
    expect(firstMovement.stockAfterUnits).toBe(12);
    expect(firstMovement.actorName).toBe('Andrew');
    expect(firstMovement.unitCostUgx).toBe(1000);
    expect(firstMovement.scannedBarcode).toBe('4006381333931');
    expect(firstMovement.note).toContain('Scan-to-receive');

    // Second delivery: 6 loose pieces at a higher supplier cost -> weighted average recalculated
    const second = await recordScannedRestock({
      dayId,
      productId: 'sku-custom-scan-1',
      addedUnits: 6,
      packs: 6,
      packUnits: 1,
      packLabel: 'Single Piece (1)',
      costPerCaseUgx: 24000,
      cesPrice: 13500,
      outPrice: 1350,
      actorName: 'Andrew',
      scannedBarcode: '0001234567895',
    });

    expect(second.previousUnits).toBe(12);
    expect(second.newUnits).toBe(18);
    expect(second.unitCostUgx).toBe(2000);
    expect(second.weightedUnitCostUgx).toBe(1333.33);
    expect(second.product.cesPrice).toBe(13500);
    expect(second.product.outPrice).toBe(1350);
    expect(second.product.lastCostPerCaseUgx).toBe(24000);

    const latest = second.movements[0];
    expect(latest.stockBeforeUnits).toBe(12);
    expect(latest.stockAfterUnits).toBe(18);

    const summary = computeRouteDaySummary(second.products, second.movements.filter((m) => m.dayId === dayId));
    expect(summary.byProductId.get('sku-custom-scan-1')?.netUnits).toBe(18);
    expect(summary.byProductId.get('sku-custom-scan-1')?.restockUnits).toBe(18);
  });

  it('rejects a receipt on a closed route section', async () => {
    const initial = await hydrateDatabase();
    const dayId = initial.settings.activeDayId;
    await saveProductRecord(makeScannedProduct());

    const db = await getDb();
    const day = await db.get('days', dayId);
    await db.put('days', { ...day!, status: 'closed' });

    await expect(
      recordScannedRestock({
        dayId,
        productId: 'sku-custom-scan-1',
        addedUnits: 12,
        packs: 1,
        packUnits: 12,
        costPerCaseUgx: 12000,
        cesPrice: 12000,
        outPrice: 1200,
        actorName: 'Andrew',
      })
    ).rejects.toThrow(/Closed/);
  });

  it('keeps Till checkout in sync: scanned stock 18 sells 1 at the updated price → 17', async () => {
    const initial = await hydrateDatabase();
    const dayId = initial.settings.activeDayId;
    await saveProductRecord(makeScannedProduct());

    await recordScannedRestock({
      dayId,
      productId: 'sku-custom-scan-1',
      addedUnits: 12,
      packs: 1,
      packUnits: 12,
      costPerCaseUgx: 12000,
      cesPrice: 12000,
      outPrice: 1200,
      actorName: 'Andrew',
    });
    const second = await recordScannedRestock({
      dayId,
      productId: 'sku-custom-scan-1',
      addedUnits: 6,
      packs: 6,
      packUnits: 1,
      costPerCaseUgx: 24000,
      cesPrice: 13500,
      outPrice: 1350,
      actorName: 'Andrew',
      scannedBarcode: '0001234567895',
    });

    const product = second.product;
    const line: SalePaidLine = {
      productId: product.id,
      productCode: product.code,
      productName: product.name,
      unitsPerCaseSnapshot: product.unitsPerCase,
      cesPriceSnapshot: product.cesPrice,
      outPriceSnapshot: product.outPrice,
      paidCases: 0,
      paidOuts: 1,
      paidUnits: 1,
      lineValueUgx: 1350,
    };

    const sale = await recordSaleTransaction({
      dayId,
      shopNameInput: 'Walk-in Scan Test',
      priceTier: 'wholesale',
      paidLines: [line],
      promoBonusLines: [],
      manualBonusLines: [],
      payment: {
        method: 'cash',
        cashAmount: 1350,
        momoAmount: 0,
        creditAmount: 0,
        cashTendered: 2000,
        changeDue: 650,
      },
    });

    expect(sale.ok).toBe(true);
    if (!sale.ok) return;
    expect(sale.sale.totalBillUgx).toBe(1350);

    const hydrated = await hydrateDatabase();
    const summary = computeRouteDaySummary(
      hydrated.products,
      sale.movements.filter((m) => m.dayId === dayId)
    );
    const pos = summary.byProductId.get(product.id)!;
    expect(pos.restockUnits).toBe(18);
    expect(pos.soldPaidUnits).toBe(1);
    expect(pos.netUnits).toBe(17);
  });
});
