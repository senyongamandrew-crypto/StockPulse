import { describe, expect, it } from 'vitest';
import { buildDefaultCatalog } from '../data/defaultCatalog';
import {
  buildBackupPayload,
  buildStockBalanceCsv,
  validateBackupJson,
} from '../domain/backup';
import { computeRouteDaySummary } from '../domain/ledger';
import type { AppSettings, RouteDay, StockMovement } from '../types/domain';

describe('Route-Day Ledger Aggregation & Backups', () => {
  const catalog = buildDefaultCatalog('2026-12-20T06:00:00.000Z');
  const oner = catalog[0]; // Oner Pineapple 200ml: Ces 10000, Out 1000, Default 12/ces
  const milkHoney = catalog[19]; // Milk and honey: Ces 8500, Out 0, 1/ces

  const sampleMovements: StockMovement[] = [
    {
      id: 'm1',
      dayId: '2026-12-20',
      productId: oner.id,
      type: 'OPENING_LOAD',
      deltaUnits: 145, // 14 Ces, 5 Out = 145,000 UGX
      unitsPerCaseSnapshot: 10,
      cesPriceSnapshot: 10000,
      outPriceSnapshot: 1000,
      valueUgx: 145000,
      timestamp: '2026-12-20T06:10:00.000Z',
    },
    {
      id: 'm2',
      dayId: '2026-12-20',
      productId: milkHoney.id,
      type: 'OPENING_LOAD',
      deltaUnits: 4, // 4 Ces = 34,000 UGX
      unitsPerCaseSnapshot: 1,
      cesPriceSnapshot: 8500,
      outPriceSnapshot: 0,
      valueUgx: 34000,
      timestamp: '2026-12-20T06:12:00.000Z',
    },
    {
      id: 'm3',
      dayId: '2026-12-20',
      productId: oner.id,
      type: 'DEPOT_RESTOCK',
      deltaUnits: 20, // +2 Ces = +20,000 UGX
      unitsPerCaseSnapshot: 10,
      cesPriceSnapshot: 10000,
      outPriceSnapshot: 1000,
      valueUgx: 20000,
      timestamp: '2026-12-20T12:00:00.000Z',
    },
    {
      id: 'm4',
      dayId: '2026-12-20',
      productId: oner.id,
      type: 'DEPOT_RESTOCK',
      deltaUnits: 30, // voided below!
      unitsPerCaseSnapshot: 10,
      cesPriceSnapshot: 10000,
      outPriceSnapshot: 1000,
      valueUgx: 30000,
      timestamp: '2026-12-20T12:30:00.000Z',
    },
    {
      id: 'm5',
      dayId: '2026-12-20',
      productId: oner.id,
      type: 'VOID_REVERSAL',
      deltaUnits: -30,
      unitsPerCaseSnapshot: 10,
      cesPriceSnapshot: 10000,
      outPriceSnapshot: 1000,
      valueUgx: -30000,
      reversesMovementId: 'm4',
      timestamp: '2026-12-20T12:35:00.000Z',
    },
  ];

  it('aggregates opening load, restocks, and ignores voided movements accurately', () => {
    const summary = computeRouteDaySummary(catalog, sampleMovements);
    expect(summary.totalCatalogCount).toBe(77);
    expect(summary.loadedSkuCount).toBe(2);
    expect(summary.openingSkuCount).toBe(2);
    expect(summary.restockEntryCount).toBe(1); // m4 voided!
    expect(summary.caseOnlyCount).toBe(4);
    expect(summary.openingValueUgx).toBe(155000); // (12*10000 + 1*1000) + 4*8500
    expect(summary.restockValueUgx).toBe(18000); // 1*10000 + 8*1000
    expect(summary.totalLoadedValueUgx).toBe(173000);

    const onerPos = summary.byProductId.get(oner.id)!;
    expect(onerPos.openingUnits).toBe(145);
    expect(onerPos.restockUnits).toBe(20);
    expect(onerPos.netUnits).toBe(165); // 13 Ces, 9 Out at 12/ces
    expect(onerPos.currentValueUgx).toBe(139000);
  });

  it('generates valid CSV with quoted cells containing commas', () => {
    const summary = computeRouteDaySummary(catalog, sampleMovements);
    const csv = buildStockBalanceCsv('2026-12-20', summary);
    const lines = csv.split('\r\n');
    expect(lines).toHaveLength(78); // header + all 77 SKUs
    expect(lines[1]).toContain('"12 Ces, 1 Out"');
    expect(lines[1]).toContain('"13 Ces, 9 Out"');
  });

  it('validates exported JSON backups and rejects corrupted payloads', () => {
    const days: RouteDay[] = [
      {
        id: '2026-12-20',
        status: 'locked',
        createdAt: '2026-12-20T06:00:00.000Z',
        updatedAt: '2026-12-20T07:00:00.000Z',
        lockedAt: '2026-12-20T07:00:00.000Z',
      },
    ];
    const settings: AppSettings = {
      id: 'primary',
      salesmanName: 'Andrew',
      depotName: 'Harris International Uganda',
      routeLabel: 'Route 01',
      activeDayId: '2026-12-20',
      catalogVersion: 1,
      updatedAt: '2026-12-20T07:00:00.000Z',
    };

    const payload = buildBackupPayload(catalog, days, sampleMovements, settings);
    const result = validateBackupJson(JSON.stringify(payload));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.products).toHaveLength(77);
      expect(result.data.movements).toHaveLength(5);
    }

    expect(validateBackupJson('not json').ok).toBe(false);
    expect(validateBackupJson(JSON.stringify({ app: 'OtherApp' })).ok).toBe(false);
    expect(
      validateBackupJson(JSON.stringify({ ...payload, products: [] })).ok
    ).toBe(false);
  });
});
