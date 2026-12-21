import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearDayMovements,
  deleteShopRecord,
  getDb,
  hydrateDatabase,
  importBackupPayload,
  logShopNoSaleVisit,
  recordSaleTransaction,
  reorderShopRecord,
  saveShopRecord,
  setOpeningLoadUnits,
  voidSaleTransaction,
} from '../db/stockPulseDb';
import { computeCashReconciliation, computeStockAudit } from '../domain/audit';
import { buildBackupPayload, validateBackupJson } from '../domain/backup';
import { computeRouteDaySummary } from '../domain/ledger';
import { buildDailyRouteReportText } from '../domain/report';
import {
  buildGoogleMapsAppUrl,
  buildGoogleMapsEmbedUrl,
  buildStorefrontPinIcon,
  buildSvgPinDataUrl,
  hasValidGps,
  SHOP_STATUS_COLORS,
} from '../domain/googleMaps';
import {
  buildShopMetrics,
  computeDailyRouteProgress,
  formatDistance,
  getGoogleMapsDirectionsUrl,
  haversineDistanceKm,
} from '../domain/route';
import type { Shop } from '../types/domain';

describe('Route Module (Field Journey Plan & Customer Tracking)', () => {
  beforeEach(async () => {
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
      tx.objectStore('syncQueue').clear(),
      tx.objectStore('settings').clear(),
    ]);
    await tx.done;
  });

  it('computes Haversine distances accurately and formats cleanly', () => {
    // Kampala City Square -> Nakawa Market (~4.5 km east)
    const km = haversineDistanceKm(0.3136, 32.5811, 0.3264, 32.6164);
    expect(km).toBeGreaterThan(3.5);
    expect(km).toBeLessThan(5.0);
    expect(formatDistance(0.34)).toBe('340 m');
    expect(formatDistance(1.84)).toBe('1.8 km');
    expect(formatDistance(null)).toBe('No GPS');
  });

  it('builds official Google Maps embed/app URLs and numbered pin SVGs', () => {
    const roadUrl = buildGoogleMapsEmbedUrl({ lat: 0.3476, lng: 32.5825, zoom: 14, layer: 'roadmap' });
    expect(roadUrl).toBe('https://maps.google.com/maps?q=0.3476,32.5825&z=14&t=m&output=embed');

    const satUrl = buildGoogleMapsEmbedUrl({ lat: 0.3264, lng: 32.6164, zoom: 16, layer: 'satellite' });
    expect(satUrl).toBe('https://maps.google.com/maps?q=0.3264,32.6164&z=16&t=k&output=embed');

    expect(buildGoogleMapsAppUrl({ lat: 0.3476, lng: 32.5825 })).toBe(
      'https://www.google.com/maps/search/?api=1&query=0.3476,32.5825'
    );

    const greenPin = decodeURIComponent(buildSvgPinDataUrl(1, 'sale', false));
    expect(greenPin).toContain('#1E4325');
    expect(greenPin).toContain('>1<');
    const amberPin = decodeURIComponent(buildSvgPinDataUrl(2, 'no_sale', true));
    expect(amberPin).toContain('#D97706');

    // Interactive JS API storefront pins match legend colors & escape shop names safely
    expect(SHOP_STATUS_COLORS.sale.fill).toBe('#16A34A');
    expect(SHOP_STATUS_COLORS.no_sale.fill).toBe('#D97706');
    expect(SHOP_STATUS_COLORS.pending.fill).toBe('#DC2626');

    const saleStorePin = buildStorefrontPinIcon({
      name: 'Kato & Sons <Main>',
      status: 'sale',
      showLabel: true,
    });
    const saleSvg = decodeURIComponent(saleStorePin.url);
    expect(saleSvg).toContain('#16A34A');
    expect(saleSvg).toContain('Kato &amp; Sons');
    expect(saleSvg).not.toContain('<Main>');
    expect(saleStorePin.anchorX).toBe(saleStorePin.width / 2);

    const pendingStorePin = buildStorefrontPinIcon({
      name: 'Corner Shop',
      status: 'pending',
      selected: true,
      showLabel: false,
    });
    const pendingSvg = decodeURIComponent(pendingStorePin.url);
    expect(pendingSvg).toContain('#DC2626');
    expect(pendingSvg).toContain('#7F1D1D');
    expect(pendingSvg).not.toContain('Corner Shop');

    expect(hasValidGps({ lat: 0.3476, lng: 32.5825 })).toBe(true);
    expect(hasValidGps({ lat: null, lng: 32.5825 })).toBe(false);
    expect(hasValidGps({ lat: 95, lng: 32.5825 })).toBe(false);
    expect(hasValidGps({ lat: Number.NaN, lng: 32.5825 })).toBe(false);
    expect(getGoogleMapsDirectionsUrl(0.3476, 32.5825)).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=0.3476%2C32.5825'
    );
  });

  it('tracks shops, GPS coords, reordering, auto-sale marking, no-sale visits, credit, metrics, void rollback, and v3 backup', async () => {
    const init = await hydrateDatabase();
    const dayId = init.settings.activeDayId;
    const rb500 = init.products.find((p) => p.id === 'sku-04')!; // 25000/ces, 12/ces
    const now = new Date().toISOString();

    await setOpeningLoadUnits(dayId, rb500, 10 * 12);

    const shopA: Shop = {
      id: 'shop-a',
      name: 'Kato Wholesalers',
      contactName: 'Kato Ivan',
      phone: '0772111222',
      zone: 'Nakawa',
      notes: 'Opposite taxi stage',
      priceTier: 'wholesale',
      creditLimitUgx: 100000,
      paymentTermsDays: 7,
      lat: 0.3264,
      lng: 32.6164,
      accuracyMeters: 8,
      routeOrder: 1,
      createdDayId: dayId,
      createdAt: now,
      updatedAt: now,
    };
    const shopB: Shop = {
      id: 'shop-b',
      name: 'Nalongo Mini Mart',
      contactName: 'Nalongo Sarah',
      phone: '0701333444',
      zone: 'Ntinda',
      notes: 'Green gate',
      lat: 0.3489,
      lng: 32.6122,
      routeOrder: 2,
      createdDayId: dayId,
      createdAt: now,
      updatedAt: now,
    };
    const shopC: Shop = {
      id: 'shop-c',
      name: 'Muwanga Traders',
      contactName: 'Peter',
      phone: '',
      zone: 'Nakawa',
      notes: '',
      lat: null,
      lng: null,
      routeOrder: 3,
      createdDayId: '2026-12-19', // created yesterday -> not counted as new today
      createdAt: '2026-12-19T08:00:00.000Z',
      updatedAt: '2026-12-19T08:00:00.000Z',
    };

    await saveShopRecord(shopA);
    await saveShopRecord(shopB);
    await saveShopRecord(shopC);

    // Reorder: move shopC up above shopB
    const reordered = await reorderShopRecord(shopC.id, 'up');
    expect(reordered.map((s) => s.id)).toEqual(['shop-a', 'shop-c', 'shop-b']);
    expect(reordered.map((s) => s.routeOrder)).toEqual([1, 2, 3]);

    // Record POS sale linked to shopA (with partial credit) -> auto-marks green!
    const saleRes = await recordSaleTransaction({
      dayId,
      shopId: shopA.id,
      shopNameInput: shopA.name,
      paidLines: [
        {
          productId: rb500.id,
          productCode: rb500.code,
          productName: rb500.name,
          unitsPerCaseSnapshot: 12,
          cesPriceSnapshot: 25000,
          outPriceSnapshot: 2100,
          paidCases: 4,
          paidOuts: 0,
          paidUnits: 48,
          lineValueUgx: 100000,
        },
      ],
      promoBonusLines: [],
      manualBonusLines: [],
      payment: {
        method: 'split',
        cashAmount: 60000,
        momoAmount: 0,
        creditAmount: 40000,
      },
    });
    expect(saleRes.ok).toBe(true);
    if (!saleRes.ok) return;
    expect(saleRes.sale.shopId).toBe(shopA.id);
    expect(saleRes.visits.some((v) => v.shopId === shopA.id && v.outcome === 'sale')).toBe(true);

    // Log 1-tap No Sale visit for shopB (Amber)
    const { visits: visitsAfterNoSale } = await logShopNoSaleVisit({
      dayId,
      shopId: shopB.id,
      reason: 'shop_closed',
      note: 'Opens at 2 PM',
    });

    // Check progress: 2 of 3 visited (1 Sale, 1 No Sale, 1 Pending), Strike Rate = 50%, New Today = 2
    const progress = computeDailyRouteProgress(reordered, visitsAfterNoSale, saleRes.sales, dayId);
    expect(progress.totalShops).toBe(3);
    expect(progress.visitedCount).toBe(2);
    expect(progress.saleCount).toBe(1);
    expect(progress.noSaleCount).toBe(1);
    expect(progress.pendingCount).toBe(1);
    expect(progress.visitedPct).toBe(67);
    expect(progress.strikeRatePct).toBe(50);
    expect(progress.newShopsTodayCount).toBe(2);

    // Check shopA metrics (total orders, credit, top products)
    const metricsA = buildShopMetrics(shopA, saleRes.sales, visitsAfterNoSale, dayId);
    expect(metricsA.todayStatus).toBe('sale');
    expect(metricsA.totalOrders).toBe(1);
    expect(metricsA.unpaidCreditUgx).toBe(40000);
    expect(metricsA.topProducts[0].productName).toBe('Rock boom 500ml');
    expect(metricsA.topProducts[0].formattedQty).toBe('4 Ces, 0 Out');

    const metricsB = buildShopMetrics(shopB, saleRes.sales, visitsAfterNoSale, dayId);
    expect(metricsB.todayStatus).toBe('no_sale');
    expect(metricsB.todayVisit?.noSaleReason).toBe('shop_closed');

    // Daily route report includes Route Coverage section
    const daySummary = computeRouteDaySummary(
      init.products,
      saleRes.movements.filter((m) => m.dayId === dayId)
    );
    const cash = computeCashReconciliation(saleRes.sales, null);
    const stockAudit = computeStockAudit(daySummary.positions, null);
    const report = buildDailyRouteReportText({
      day: init.days[0],
      settings: init.settings,
      summary: daySummary,
      cash,
      stockAudit,
      routeProgress: progress,
    });
    expect(report).toContain('ROUTE COVERAGE');
    expect(report).toContain('Shops Visited: 2 of 3 (67%)');
    expect(report).toContain('Strike Rate: 50% | New Shops Added: 2');

    // Backup v3 round-trip preserves shops & visits
    const payload = buildBackupPayload(init.products, init.days, saleRes.movements, init.settings, {
      promotions: init.promotions,
      sales: saleRes.sales,
      audits: [],
      shops: reordered,
      visits: visitsAfterNoSale,
    });
    const parsed = validateBackupJson(JSON.stringify(payload));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data.schemaVersion).toBe(6);
      const restored = await importBackupPayload(parsed.data);
      expect(restored.shops).toHaveLength(3);
      expect(restored.visits).toHaveLength(2);
    }

    // Voiding the sale rolls back shopA's auto-logged 'sale' visit to pending
    const afterVoid = await voidSaleTransaction(saleRes.sale.id, 'Entered wrong shop');
    const metricsAAfterVoid = buildShopMetrics(shopA, afterVoid.sales, afterVoid.visits, dayId);
    expect(metricsAAfterVoid.todayStatus).toBe('pending');
    expect(metricsAAfterVoid.unpaidCreditUgx).toBe(0);

    // Deleting shopB removes its visits cleanly
    const afterDel = await deleteShopRecord(shopB.id);
    expect(afterDel.shops).toHaveLength(2);
    expect(afterDel.visits.filter((v) => v.shopId === shopB.id)).toHaveLength(0);

    // Clearing active day wipes visits for that day cleanly
    const afterClear = await clearDayMovements(dayId);
    expect(afterClear.visits.filter((v) => v.dayId === dayId)).toHaveLength(0);
  });
});
