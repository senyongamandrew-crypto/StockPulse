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

  it('computes automated Expected Offload, Good/Damaged/Empties variance, Storekeeper PIN lock, depot update, quarantine log, zero-out, closed lock, slip text, and Backup v6 round-trip', async () => {
    const initial = await hydrateDatabase();
    const dayId = initial.settings.activeDayId;
    const sku = initial.products[0]; // built-in SKU
    const u = sku.unitsPerCase;

    await updateSettingsRecord({
      salesmanName: 'Peter Okello',
      routeLabel: 'Mukono North',
      storekeeperApprovalPin: '7788',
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

    // 1. Damaged without reason must be blocked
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
      storekeeperName: 'John Kato',
      storekeeperPin: '7788',
      confirmationChecked: true,
    });
    expect(blockedNoReason.ok).toBe(false);

    // 2. Valid categorized offload: 4 cases Good, 1 case Damaged (Leaking) => 1 case SHORT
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

    // Wrong PIN fails
    const badPin = await finalizeSectionOffload({
      dayId,
      lines: preview.lines,
      empties: preview.empties,
      storekeeperName: 'John Kato',
      storekeeperPin: '0000',
      confirmationChecked: true,
    });
    expect(badPin.ok).toBe(false);

    // Unchecked confirmation fails
    const badCheck = await finalizeSectionOffload({
      dayId,
      lines: preview.lines,
      empties: preview.empties,
      storekeeperName: 'John Kato',
      storekeeperPin: '7788',
      confirmationChecked: false,
    });
    expect(badCheck.ok).toBe(false);

    // Valid Storekeeper Sign-Off succeeds!
    const ok = await finalizeSectionOffload({
      dayId,
      lines: preview.lines,
      empties: preview.empties,
      storekeeperName: 'John Kato',
      storekeeperPin: '7788',
      confirmationChecked: true,
      note: 'Bay 2 check complete',
    });
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;

    // Main Depot sellable inventory increased ONLY by Good qty (4 cases), NOT Damaged qty!
    const updatedSku = ok.products.find((p) => p.id === sku.id)!;
    expect(updatedSku.depotSellableUnits).toBe(4 * u);

    // Damaged / Quarantine log received Damaged qty (1 case, Leaking)
    expect(ok.damagedStockLog).toHaveLength(1);
    expect(ok.damagedStockLog[0].damagedUnits).toBe(1 * u);
    expect(ok.damagedStockLog[0].reason).toBe('Leaking');

    // Section day locked as 'closed'
    const closedDay = ok.days.find((d) => d.id === dayId)!;
    expect(closedDay.status).toBe('closed');
    expect(closedDay.offloadId).toBe(ok.offload.id);

    // Active section van inventory zeroed out to 0!
    const summaryAfter = computeRouteDaySummary(
      ok.products,
      ok.movements.filter((m) => m.dayId === dayId)
    );
    expect(summaryAfter.byProductId.get(sku.id)!.netUnits).toBe(0);

    // Further sales/loads/returns on closed section are blocked
    await expect(setOpeningLoadUnits(dayId, updatedSku, 5 * u)).rejects.toThrow();
    const closedRet = await recordCustomerReturn({
      dayId,
      product: updatedSku,
      totalUnits: u,
    });
    expect(closedRet.ok).toBe(false);

    // Slip text contains all required audit fields
    const afterHydrated = await hydrateDatabase();
    const slip = buildSectionOffloadSlipText(ok.offload, afterHydrated.settings);
    expect(slip).toContain('STOCKPULSE SECTION OFFLOAD SLIP');
    expect(slip).toContain('CLOSED & RECONCILED');
    expect(slip).toContain('John Kato');
    expect(slip).toContain('Quarantine Reason: Leaking');
    expect(slip).toContain('Empty Crates: Exp 10 | Offloaded 9 (-1)');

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
    expect(restored.products.find((p) => p.id === sku.id)!.depotSellableUnits).toBe(4 * u);
    expect(restored.settings.storekeeperApprovalPin).toBe('7788');
  });
});
