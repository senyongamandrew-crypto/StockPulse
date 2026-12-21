import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  finalizeSectionOffload,
  getDb,
  hydrateDatabase,
  importBackupPayload,
  recordCustomerReturn,
  recordDepotRestocks,
  recordSaleTransaction,
  setOpeningLoadUnits,
  updateSettingsRecord,
} from '../db/stockPulseDb';
import { buildBackupPayload, validateBackupJson } from '../domain/backup';
import { computeRouteDaySummary } from '../domain/ledger';
import {
  buildSectionOffloadSlipText,
  computeExpectedOffloadItems,
  computeOffloadPreview,
} from '../domain/offload';
import { calculateStockValue } from '../domain/units';

async function clearAllStores() {
  const db = await getDb();
  const tx = db.transaction(
    [
      'products',
      'days',
      'movements',
      'promotions',
      'sales',
      'audits',
      'shops',
      'visits',
      'paymentCollections',
      'expenses',
      'deposits',
      'offloads',
      'damagedStockLog',
      'syncQueue',
      'settings',
    ],
    'readwrite'
  );
  await Promise.all([
    tx.objectStore('products').clear(),
    tx.objectStore('days').clear(),
    tx.objectStore('movements').clear(),
    tx.objectStore('promotions').clear(),
    tx.objectStore('sales').clear(),
    tx.objectStore('audits').clear(),
    tx.objectStore('shops').clear(),
    tx.objectStore('visits').clear(),
    tx.objectStore('paymentCollections').clear(),
    tx.objectStore('expenses').clear(),
    tx.objectStore('deposits').clear(),
    tx.objectStore('offloads').clear(),
    tx.objectStore('damagedStockLog').clear(),
    tx.objectStore('syncQueue').clear(),
    tx.objectStore('settings').clear(),
  ]);
  await tx.done;
}

describe('Phase 6 — Section Stock Offload & Returns Module', () => {
  beforeEach(async () => {
    await clearAllStores();
  });

  it('computes Expected Offload, Good/Damaged/Empties variance, updates Depot & Quarantine idempotently without Storekeeper PIN/reset, builds slip text, and round-trips Backup v6', async () => {
    const initial = await hydrateDatabase();
    const dayId = initial.settings.activeDayId;
    const sku = initial.products[0];
    const u = sku.unitsPerCase;

    await updateSettingsRecord({
      salesmanName: 'Peter Okello',
      routeLabel: 'Mukono North',
    });

    // Load 10 cases opening + 2 cases depot restock = 12 cases
    await setOpeningLoadUnits(dayId, sku, 10 * u);
    await recordDepotRestocks(
      dayId,
      [{ product: sku, cases: 2, outs: 0, totalUnits: 2 * u }],
      'Midday load'
    );

    // Customer return collected: 1 case
    const ret = await recordCustomerReturn({
      dayId,
      product: sku,
      totalUnits: 1 * u,
      note: 'Returned unopened case',
    });
    expect(ret.ok).toBe(true);

    // Sell 6 cases paid + 1 case spot bonus = 7 cases out
    const sale = await recordSaleTransaction({
      dayId,
      shopNameInput: 'Central Mart',
      paidLines: [
        {
          productId: sku.id,
          productCode: sku.code,
          productName: sku.name,
          unitsPerCaseSnapshot: sku.unitsPerCase,
          cesPriceSnapshot: sku.cesPrice,
          outPriceSnapshot: sku.outPrice,
          paidCases: 6,
          paidOuts: 0,
          paidUnits: 6 * u,
          lineValueUgx: 6 * sku.cesPrice,
        },
      ],
      promoBonusLines: [],
      manualBonusLines: [
        {
          productId: sku.id,
          productCode: sku.code,
          productName: sku.name,
          unitsPerCaseSnapshot: sku.unitsPerCase,
          cesPriceSnapshot: sku.cesPrice,
          outPriceSnapshot: sku.outPrice,
          bonusUnits: 1 * u,
          source: 'manual',
          stockValueUgx: sku.cesPrice,
          reason: 'Spot bonus',
        },
      ],
      payment: { method: 'cash', cashAmount: 6 * sku.cesPrice, momoAmount: 0, creditAmount: 0 },
    });
    expect(sale.ok).toBe(true);

    const hydratedBefore = await hydrateDatabase();
    const summaryBefore = computeRouteDaySummary(
      hydratedBefore.products,
      hydratedBefore.movements.filter((m) => m.dayId === dayId)
    );
    const expectedItems = computeExpectedOffloadItems(summaryBefore);
    expect(expectedItems).toHaveLength(1);
    // Expected = 10 + 2 + 1 - 6 - 1 = 6 cases
    expect(expectedItems[0].expectedOffloadUnits).toBe(6 * u);

    // 1. Damaged without reason must still be blocked
    const missingReasonPreview = computeOffloadPreview(
      expectedItems,
      {
        [sku.id]: {
          goodUnits: 4 * u,
          damagedUnits: 1 * u,
          damageReason: '',
        },
      },
      { expectedCrates: 10, actualCrates: 9, expectedBottles: 24, actualBottles: 22 }
    );
    expect(missingReasonPreview.missingDamageReasonProducts).toEqual([sku.name]);

    const blockedNoReason = await finalizeSectionOffload({
      dayId,
      lines: missingReasonPreview.lines,
      empties: missingReasonPreview.empties,
    });
    expect(blockedNoReason.ok).toBe(false);

    // 2. Valid categorized offload saved directly (no Storekeeper PIN / name / signature / reset)
    const preview = computeOffloadPreview(
      expectedItems,
      {
        [sku.id]: {
          goodUnits: 4 * u,
          damagedUnits: 1 * u,
          damageReason: 'Leaking',
        },
      },
      { expectedCrates: 10, actualCrates: 9, expectedBottles: 24, actualBottles: 22 }
    );
    expect(preview.missingDamageReasonProducts).toHaveLength(0);
    expect(preview.lines[0].varianceUnits).toBe(-1 * u);
    expect(preview.totalShortageValueUgx).toBe(calculateStockValue(1 * u, sku));
    expect(preview.empties.cratesVariance).toBe(-1);
    expect(preview.empties.bottlesVariance).toBe(-2);

    const saved = await finalizeSectionOffload({
      dayId,
      lines: preview.lines,
      empties: preview.empties,
      note: 'Bay 2 check complete',
    });
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;

    // Main Depot sellable inventory increased ONLY by Good qty (4 cases), NOT Damaged qty!
    expect(saved.products.find((p) => p.id === sku.id)!.depotSellableUnits).toBe(4 * u);
    expect(saved.damagedStockLog).toHaveLength(1);
    expect(saved.damagedStockLog[0].damagedUnits).toBe(1 * u);
    expect(saved.damagedStockLog[0].reason).toBe('Leaking');
    expect(saved.offload.status).toBe('recorded');

    // Section is NOT closed/locked and van stock is NOT zeroed out
    const dayAfter = saved.days.find((d) => d.id === dayId)!;
    expect(dayAfter.status).toBe('draft');
    const summaryAfter = computeRouteDaySummary(
      saved.products,
      saved.movements.filter((m) => m.dayId === dayId)
    );
    expect(summaryAfter.byProductId.get(sku.id)!.netUnits).toBe(6 * u);

    // Re-saving updated offload replaces previous delta cleanly (idempotent — no double counting!)
    const updatedPreview = computeOffloadPreview(
      expectedItems,
      {
        [sku.id]: {
          goodUnits: 5 * u,
          damagedUnits: 1 * u,
          damageReason: 'Crushed',
        },
      },
      { expectedCrates: 10, actualCrates: 10, expectedBottles: 24, actualBottles: 24 }
    );
    const updated = await finalizeSectionOffload({
      dayId,
      lines: updatedPreview.lines,
      empties: updatedPreview.empties,
      note: 'Updated count',
    });
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;
    expect(updated.products.find((p) => p.id === sku.id)!.depotSellableUnits).toBe(5 * u);
    expect(updated.damagedStockLog).toHaveLength(1);
    expect(updated.damagedStockLog[0].reason).toBe('Crushed');
    expect(updated.offloads).toHaveLength(1);

    // Slip text contains offload audit details without storekeeper sign-off / van reset text
    const afterHydrated = await hydrateDatabase();
    const slip = buildSectionOffloadSlipText(updated.offload, afterHydrated.settings);
    expect(slip).toContain('STOCKPULSE SECTION OFFLOAD SLIP');
    expect(slip).toContain('Quarantine Reason: Crushed');
    expect(slip).toContain('Empty Crates: Exp 10 | Offloaded 10 (Balanced)');
    expect(slip).not.toContain('Storekeeper');
    expect(slip).not.toContain('reset to 0');
    expect(slip).not.toContain('CLOSED & RECONCILED');

    // Backup v6 round-trip preserves offloads & damagedStockLog
    const backup = buildBackupPayload(
      afterHydrated.products,
      afterHydrated.days,
      afterHydrated.movements,
      afterHydrated.settings,
      {
        offloads: afterHydrated.offloads,
        damagedStockLog: afterHydrated.damagedStockLog,
        syncQueue: afterHydrated.syncQueue,
      }
    );
    expect(backup.schemaVersion).toBe(6);
    const parsed = validateBackupJson(JSON.stringify(backup));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    await clearAllStores();
    const restored = await importBackupPayload(parsed.data);
    expect(restored.offloads).toHaveLength(1);
    expect(restored.damagedStockLog).toHaveLength(1);
    expect(restored.products.find((p) => p.id === sku.id)!.depotSellableUnits).toBe(5 * u);
  });
});
