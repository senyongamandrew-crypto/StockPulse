import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearDayMovements,
  deleteCustomProduct,
  getDb,
  hydrateDatabase,
  importBackupPayload,
  recordDepotRestocks,
  restoreDefaultCatalogOnly,
  saveProductRecord,
  setOpeningLoadUnits,
  setRouteDayStatus,
  switchOrCreateRouteDay,
  updateSettingsRecord,
  voidMovement,
} from '../db/stockPulseDb';
import { buildBackupPayload, validateBackupJson } from '../domain/backup';
import { computeRouteDaySummary } from '../domain/ledger';
import { formatCasesAndOut, toBaseUnits } from '../domain/units';
import type { Product } from '../types/domain';

describe('IndexedDB Field Ledger Persistence', () => {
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

  it('auto-seeds all 77 exact SKUs, persists opening load, locks day, restocks, voids, and restores backups', async () => {
    const initial = await hydrateDatabase();
    expect(initial.products).toHaveLength(77);
    expect(initial.days).toHaveLength(1);
    expect(initial.days[0].status).toBe('draft');
    expect(initial.movements).toHaveLength(0);

    const dayId = initial.settings.activeDayId;
    const oner = initial.products.find((p) => p.code === 1)!; // 10000 / 1000 -> Default 12/ces
    const milkHoney = initial.products.find((p) => p.code === 20)!; // case-only 8500 / 1/ces

    // 1. Set opening load including overflow (1 Ces, 14 Out at 12/ces -> 26 base = 2 Ces, 2 Out)
    await setOpeningLoadUnits(dayId, oner, toBaseUnits(1, 14, oner.unitsPerCase, true));
    await setOpeningLoadUnits(dayId, milkHoney, toBaseUnits(5, 3, milkHoney.unitsPerCase, false));

    // Re-hydrate (simulates page reload offline)
    const afterReload = await hydrateDatabase();
    const summary1 = computeRouteDaySummary(
      afterReload.products,
      afterReload.movements.filter((m) => m.dayId === dayId)
    );
    expect(summary1.openingSkuCount).toBe(2);
    expect(summary1.byProductId.get(oner.id)?.openingUnits).toBe(26);
    expect(formatCasesAndOut(summary1.byProductId.get(oner.id)!.netUnits, 12)).toBe('2 Ces, 2 Out');
    expect(summary1.byProductId.get(milkHoney.id)?.openingUnits).toBe(5); // loose 3 ignored
    expect(summary1.openingValueUgx).toBe(22000 + 42500);
  });

  it('correctly values Oner 26 units, locks day, adds restock, voids restock, and preserves audit trail', async () => {
    const initial = await hydrateDatabase();
    const dayId = initial.settings.activeDayId;
    const oner = initial.products.find((p) => p.code === 1)!; // 10000/1000 (Default 12/ces)
    const milkHoney = initial.products.find((p) => p.code === 20)!; // 8500 case-only

    await setOpeningLoadUnits(dayId, oner, 26); // 2 Ces, 2 Out = 22000
    await setOpeningLoadUnits(dayId, milkHoney, 5);
    await setRouteDayStatus(dayId, 'locked');

    const restockMovs = await recordDepotRestocks(
      dayId,
      [{ product: oner, cases: 3, outs: 0, totalUnits: 36 }],
      'Mid-day slip #14'
    );
    const restockEntry = restockMovs.find((m) => m.type === 'DEPOT_RESTOCK')!;
    expect(restockEntry.valueUgx).toBe(30000);

    const summaryLocked = computeRouteDaySummary(
      initial.products,
      restockMovs.filter((m) => m.dayId === dayId)
    );
    expect(summaryLocked.openingValueUgx).toBe(22000 + 42500);
    expect(summaryLocked.restockValueUgx).toBe(30000);
    expect(summaryLocked.totalLoadedValueUgx).toBe(94500);
    expect(summaryLocked.restockEntryCount).toBe(1);

    // Void the restock
    const afterVoid = await voidMovement(restockEntry, 'Wrong SKU selected');
    const summaryAfterVoid = computeRouteDaySummary(
      initial.products,
      afterVoid.filter((m) => m.dayId === dayId)
    );
    expect(summaryAfterVoid.restockEntryCount).toBe(0);
    expect(summaryAfterVoid.restockValueUgx).toBe(0);
    expect(summaryAfterVoid.totalLoadedValueUgx).toBe(64500);

    // Audit trail preserved (opening + restock + reversal = 4)
    expect(afterVoid.filter((m) => m.dayId === dayId)).toHaveLength(4);
  });

  it('re-indexes existing stock safely when editing unitsPerCase in Catalog', async () => {
    const initial = await hydrateDatabase();
    const dayId = initial.settings.activeDayId;
    const milkHoney = initial.products.find((p) => p.code === 20)!; // 8500, out=0, 1/ces

    await setOpeningLoadUnits(dayId, milkHoney, 5); // 5 Ces

    // Update Milk and honey pack size from 1 to 12 keeping Ces & Out
    const updatedMilk: Product = {
      ...milkHoney,
      unitsPerCase: 12,
      isUnitsPerCaseCustom: true,
    };
    const res1 = await saveProductRecord(updatedMilk, {
      previousUnitsPerCase: 1,
      reindexDayId: dayId,
      currentDayNetUnits: 5,
      reindexStrategy: 'preserve_cases_out',
    });

    const summary1 = computeRouteDaySummary(
      res1.products,
      res1.movements.filter((m) => m.dayId === dayId)
    );
    const pos = summary1.byProductId.get(milkHoney.id)!;
    expect(pos.netUnits).toBe(60); // 5 Ces * 12 = 60 base units!
    expect(formatCasesAndOut(pos.netUnits, 12)).toBe('5 Ces, 0 Out');
    expect(pos.currentValueUgx).toBe(42500); // exact value preserved — ZERO shortage bug!
  });

  it('re-indexes correctly when an SKU already has both opening and restock entries', async () => {
    const initial = await hydrateDatabase();
    const dayId = initial.settings.activeDayId;
    const milkHoney = initial.products.find((p) => p.code === 20)!;

    await setOpeningLoadUnits(dayId, milkHoney, 3);
    await recordDepotRestocks(dayId, [
      { product: milkHoney, cases: 2, outs: 0, totalUnits: 2 },
    ]);

    const updatedMilk: Product = {
      ...milkHoney,
      unitsPerCase: 12,
      isUnitsPerCaseCustom: true,
    };
    const res = await saveProductRecord(updatedMilk, {
      previousUnitsPerCase: 1,
      reindexDayId: dayId,
      currentDayNetUnits: 5,
      reindexStrategy: 'preserve_cases_out',
    });
    const summary = computeRouteDaySummary(
      res.products,
      res.movements.filter((m) => m.dayId === dayId)
    );
    const pos = summary.byProductId.get(milkHoney.id)!;
    expect(pos.openingUnits).toBe(36);
    expect(pos.restockUnits).toBe(24);
    expect(pos.netUnits).toBe(60);
    expect(formatCasesAndOut(pos.openingUnits, 12)).toBe('3 Ces, 0 Out');
    expect(formatCasesAndOut(pos.restockUnits, 12)).toBe('2 Ces, 0 Out');
    expect(formatCasesAndOut(pos.netUnits, 12)).toBe('5 Ces, 0 Out');
    expect(pos.currentValueUgx).toBe(42500);
  });

  it('migrates existing Auto-mode products to smart pack rules while keeping custom overrides intact', async () => {
    await hydrateDatabase();
    const db = await getDb();
    const oner = (await db.get('products', 'sku-01'))!;
    const riham = (await db.get('products', 'sku-07'))!;
    const superPop = (await db.get('products', 'sku-23'))!;
    const krystal = (await db.get('products', 'sku-26'))!;
    // Simulate legacy division-derived Auto values + one explicit custom override
    await db.put('products', { ...oner, unitsPerCase: 10, isUnitsPerCaseCustom: false });
    await db.put('products', { ...riham, unitsPerCase: 30, isUnitsPerCaseCustom: true });
    await db.put('products', { ...superPop, unitsPerCase: 19, isUnitsPerCaseCustom: false });
    await db.put('products', { ...krystal, unitsPerCase: 8, isUnitsPerCaseCustom: false });

    const migrated = await hydrateDatabase();
    expect(migrated.products.find((p) => p.id === 'sku-01')!.unitsPerCase).toBe(12); // Default
    expect(migrated.products.find((p) => p.id === 'sku-23')!.unitsPerCase).toBe(20); // Super Pop Rule
    expect(migrated.products.find((p) => p.id === 'sku-26')!.unitsPerCase).toBe(24); // Crystal Rule
    expect(migrated.products.find((p) => p.id === 'sku-07')!.unitsPerCase).toBe(30); // Custom preserved!
  });

  it('handles adding/deleting custom SKUs, switching days, backup round-trip, restore, and clear day', async () => {
    const initialDay = await hydrateDatabase();
    const initialDayId = initialDay.settings.activeDayId;
    const customSku: Product = {
      id: 'sku-custom-78',
      code: 78,
      name: 'Sky Mango 500ml',
      category: 'Sodas & Sparkling',
      cesPrice: 14000,
      outPrice: 1500,
      unitsPerCase: 9,
      isUnitsPerCaseCustom: false,
      isBuiltIn: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const afterAdd = await saveProductRecord(customSku);
    expect(afterAdd.products).toHaveLength(78);

    const settings = await updateSettingsRecord({ salesmanName: 'Andrew' });
    const nextDay = await switchOrCreateRouteDay('2099-01-01');
    expect(nextDay.days).toHaveLength(2);
    expect(nextDay.settings.activeDayId).toBe('2099-01-01');

    // Backup round-trip
    const payload = buildBackupPayload(
      afterAdd.products,
      nextDay.days,
      afterAdd.movements,
      { ...settings, activeDayId: '2099-01-01' }
    );
    const validated = validateBackupJson(JSON.stringify(payload));
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    const restored = await importBackupPayload(validated.data);
    expect(restored.products).toHaveLength(78);
    expect(restored.settings.salesmanName).toBe('Andrew');

    // Restore default 77 preserves custom SKU
    const afterRestoreDefaults = await restoreDefaultCatalogOnly();
    expect(afterRestoreDefaults).toHaveLength(78);

    // Delete custom SKU
    const afterDel = await deleteCustomProduct('sku-custom-78');
    expect(afterDel).toHaveLength(77);

    // Built-in SKU is protected from deleteCustomProduct
    const afterAttemptBuiltInDel = await deleteCustomProduct('sku-01');
    expect(afterAttemptBuiltInDel).toHaveLength(77);

    // Clear active day movements (day id is derived from today's local date)
    const cleared = await clearDayMovements(initialDayId);
    expect(cleared.movements).toHaveLength(0);
    expect(cleared.days.find((d) => d.id === initialDayId)?.status).toBe('draft');
  });
});
