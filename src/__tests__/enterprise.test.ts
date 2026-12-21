import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getDb,
  hydrateDatabase,
  recordPaymentCollection,
  recordSaleTransaction,
  saveShopRecord,
  setOpeningLoadUnits,
} from '../db/stockPulseDb';
import { buildBackupPayload, validateBackupJson } from '../domain/backup';
import { computeShopAging, evaluateCreditGate } from '../domain/credit';
import { buildPendingEfrisMeta, computeVatBreakdown } from '../domain/efris';
import { encodeEscPosReceipt } from '../domain/escpos';
import {
  calculateTierLineValue,
  deriveDefaultTierPrices,
  resolveTierPrice,
} from '../domain/pricing';
import {
  buildWhatsAppSaleReceipt,
  buildWhatsAppUrl,
  formatThermalPaymentLines,
  formatThermalSaleLines,
  normalizeUgandaPhone,
} from '../domain/receipt';
import { runSyncBatch, summarizeSyncQueue } from '../domain/sync';
import type { AppSettings, PaymentCollection, SaleRecord, Shop, SyncQueueItem } from '../types/domain';

describe('Enterprise Upgrade Domain & DB v4', () => {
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

  it('uses uniform single base Ces/Out pricing across all customer categories and keeps case-only items Out: 0', () => {
    const normal = { cesPrice: 12000, outPrice: 1000, unitsPerCase: 12 };
    const tiers = deriveDefaultTierPrices(normal);
    expect(tiers.wholesale).toEqual({ cesPrice: 12000, outPrice: 1000 });
    expect(tiers.retail).toEqual({ cesPrice: 12000, outPrice: 1000 });
    expect(tiers.distributor).toEqual({ cesPrice: 12000, outPrice: 1000 });
    expect(tiers.key_account).toEqual({ cesPrice: 12000, outPrice: 1000 });

    const caseOnly = { cesPrice: 48000, outPrice: 0, unitsPerCase: 1 };
    const caseOnlyTiers = deriveDefaultTierPrices(caseOnly);
    expect(caseOnlyTiers.retail).toEqual({ cesPrice: 48000, outPrice: 0 });
    expect(caseOnlyTiers.distributor).toEqual({ cesPrice: 48000, outPrice: 0 });

    expect(resolveTierPrice(normal, 'key_account')).toEqual({
      cesPrice: 12000,
      outPrice: 1000,
    });
    expect(calculateTierLineValue(13, normal, 'retail')).toBe(12000 + 1000);
    expect(calculateTierLineValue(13, normal, 'distributor')).toBe(12000 + 1000);
    expect(calculateTierLineValue(13, normal, 'key_account')).toBe(12000 + 1000);
  });

  it('computes FIFO aging debt buckets and enforces credit governance gate', () => {
    const shop: Shop = {
      id: 'shop-1',
      name: 'Kato Wholesalers',
      contactName: 'Kato',
      phone: '0772123456',
      zone: 'Nakawa',
      notes: '',
      priceTier: 'wholesale',
      creditLimitUgx: 100000,
      openingBalanceUgx: 20000,
      paymentTermsDays: 7,
      lat: 0.34,
      lng: 32.58,
      routeOrder: 1,
      createdDayId: '2026-12-01',
      createdAt: '2026-12-01T08:00:00Z',
      updatedAt: '2026-12-01T08:00:00Z',
    };

    const oldSale: SaleRecord = {
      id: 's1',
      dayId: '2026-12-01',
      receiptNumber: 1,
      shopId: 'shop-1',
      shopName: 'Kato Wholesalers',
      isWalkIn: false,
      paidLines: [],
      promoBonusLines: [],
      manualBonusLines: [],
      totalBillUgx: 50000,
      totalPromoValueUgx: 0,
      totalManualBonusValueUgx: 0,
      totalBonusValueUgx: 0,
      payment: { method: 'credit', cashAmount: 0, momoAmount: 0, creditAmount: 50000 },
      movementIds: [],
      voided: false,
      createdAt: '2026-12-01T10:00:00Z',
    };
    const recentSale: SaleRecord = {
      ...oldSale,
      id: 's2',
      dayId: '2026-12-18',
      receiptNumber: 2,
      totalBillUgx: 30000,
      payment: { method: 'credit', cashAmount: 0, momoAmount: 0, creditAmount: 30000 },
      createdAt: '2026-12-18T10:00:00Z',
    };

    // Paying 25,000 clears opening balance (20k) + 5k of oldSale -> 45k still overdue!
    const pmt: PaymentCollection = {
      id: 'p1',
      dayId: '2026-12-19',
      receiptNumber: 1,
      shopId: 'shop-1',
      shopName: 'Kato Wholesalers',
      amountUgx: 25000,
      method: 'cash',
      previousBalanceUgx: 100000,
      updatedBalanceUgx: 75000,
      voided: false,
      createdAt: '2026-12-19T09:00:00Z',
    };

    const aging = computeShopAging(shop, [oldSale, recentSale], [pmt], '2026-12-20T12:00:00Z');
    expect(aging.currentBalanceUgx).toBe(75000);
    expect(aging.overdueUgx).toBe(45000);
    expect(aging.currentNotDueUgx).toBe(30000);

    const blocked = evaluateCreditGate({
      creditRequestedUgx: 10000,
      creditSummary: aging,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.requiresOverride).toBe(true);
    expect(blocked.reasons).toContain('overdue_invoices');
  });

  it('computes inclusive 18% VAT, honest offline EFRIS meta, WhatsApp & ESC/POS 58mm/80mm receipts', () => {
    const vat = computeVatBreakdown(118000, true, 18);
    expect(vat.netSubtotalUgx).toBe(100000);
    expect(vat.vatAmountUgx).toBe(18000);

    const efris = buildPendingEfrisMeta({
      dayId: '2026-12-20',
      receiptNumber: 4,
      totalBillUgx: 118000,
      vatEnabled: true,
    });
    expect(efris.status).toBe('pending_upload');
    expect(efris.localRef).toBe('SP-20261220-R004');
    expect(efris.verificationCode.startsWith('OFF-')).toBe(true);
    expect(efris.fdn).toBeUndefined();

    expect(normalizeUgandaPhone('0772 123 456')).toBe('256772123456');
    expect(normalizeUgandaPhone('+256701123456')).toBe('256701123456');
    expect(normalizeUgandaPhone('772123456')).toBe('256772123456');

    const settings: AppSettings = {
      id: 'primary',
      salesmanName: 'Andrew',
      depotName: 'Harris International Uganda',
      routeLabel: 'Route 01',
      activeDayId: '2026-12-20',
      catalogVersion: 1,
      promosSeeded: true,
      vatEnabled: true,
      vatRatePct: 18,
      printerPaperWidth: '58mm',
      updatedAt: '2026-12-20T08:00:00Z',
    };

    const sale: SaleRecord = {
      id: 's-wa',
      dayId: '2026-12-20',
      receiptNumber: 4,
      shopName: 'Kampala Mini Mart',
      isWalkIn: true,
      priceTier: 'retail',
      paidLines: [
        {
          productId: 'p1',
          productCode: 1,
          productName: 'Oner Pineapple 200ml',
          unitsPerCaseSnapshot: 12,
          cesPriceSnapshot: 12000,
          outPriceSnapshot: 1000,
          paidCases: 2,
          paidOuts: 0,
          paidUnits: 24,
          lineValueUgx: 24000,
        },
      ],
      promoBonusLines: [],
      manualBonusLines: [],
      netSubtotalUgx: 20339,
      vatAmountUgx: 3661,
      vatRatePct: 18,
      totalBillUgx: 24000,
      totalPromoValueUgx: 0,
      totalManualBonusValueUgx: 0,
      totalBonusValueUgx: 0,
      payment: { method: 'cash', cashAmount: 24000, momoAmount: 0, creditAmount: 0 },
      updatedBalanceUgx: 0,
      efris,
      movementIds: [],
      voided: false,
      createdAt: '2026-12-20T10:00:00Z',
    };

    const waText = buildWhatsAppSaleReceipt({ sale, settings, shopPhone: '0772123456' });
    expect(waText).toContain('Kampala Mini Mart');
    expect(waText).toContain('VAT (18% incl.)');
    expect(waText).toContain('OFF-');
    expect(buildWhatsAppUrl(waText, '0772123456')).toContain('https://wa.me/256772123456?text=');

    const lines58 = formatThermalSaleLines({ sale, settings, paperWidth: '58mm' });
    const lines80 = formatThermalSaleLines({ sale, settings, paperWidth: '80mm' });
    expect(lines58.every((l) => l.length <= 32)).toBe(true);
    expect(lines80.every((l) => l.length <= 48)).toBe(true);
    expect(lines58.join('\n')).toContain('Driver/Rep');
    expect(lines58.join('\n')).toContain('Shopkeeper');

    const escBytes = encodeEscPosReceipt(lines58);
    expect(escBytes[0]).toBe(0x1b);
    expect(escBytes[1]).toBe(0x40);
    expect(escBytes[escBytes.length - 4]).toBe(0x1d);
    expect(escBytes[escBytes.length - 3]).toBe(0x56);

    const pmtLines = formatThermalPaymentLines({
      payment: {
        id: 'p1',
        dayId: '2026-12-20',
        receiptNumber: 2,
        shopId: 'sh1',
        shopName: 'Kato',
        amountUgx: 20000,
        method: 'momo',
        previousBalanceUgx: 50000,
        updatedBalanceUgx: 30000,
        voided: false,
        createdAt: '2026-12-20T11:00:00Z',
      },
      settings,
      paperWidth: '58mm',
    });
    expect(pmtLines.join('\n')).toContain('PAYMENT RECEIVED');
  });

  it('persists credit checks, payments, sync queue UUIDs, HTTP 409 conflicts, and v4 backups', async () => {
    const dbState = await hydrateDatabase();
    const sku = dbState.products[0];
    await setOpeningLoadUnits(dbState.settings.activeDayId, sku, sku.unitsPerCase * 5);

    const shop: Shop = {
      id: 'shop-credit',
      name: 'Credit Test Shop',
      contactName: 'Musa',
      phone: '0701112233',
      zone: 'Ntinda',
      notes: '',
      priceTier: 'wholesale',
      creditLimitUgx: 20000,
      openingBalanceUgx: 0,
      paymentTermsDays: 7,
      lat: 0.35,
      lng: 32.61,
      routeOrder: 1,
      createdDayId: dbState.settings.activeDayId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const savedShop = await saveShopRecord(shop);
    expect(savedShop.syncQueue.some((q) => q.entityType === 'shop')).toBe(true);

    // Try selling over 20,000 limit on credit without override -> blocked!
    const bill = sku.cesPrice * 3;
    const blockedRes = await recordSaleTransaction({
      dayId: dbState.settings.activeDayId,
      shopId: shop.id,
      shopNameInput: shop.name,
      priceTier: 'wholesale',
      paidLines: [
        {
          productId: sku.id,
          productCode: sku.code,
          productName: sku.name,
          unitsPerCaseSnapshot: sku.unitsPerCase,
          cesPriceSnapshot: sku.cesPrice,
          outPriceSnapshot: sku.outPrice,
          paidCases: 3,
          paidOuts: 0,
          paidUnits: sku.unitsPerCase * 3,
          lineValueUgx: bill,
        },
      ],
      promoBonusLines: [],
      manualBonusLines: [],
      payment: { method: 'credit', cashAmount: 0, momoAmount: 0, creditAmount: bill },
    });
    expect(blockedRes.ok).toBe(false);

    // Retry with valid default supervisor override PIN '2026' -> succeeds & queues sale + EFRIS + visit
    const okRes = await recordSaleTransaction({
      dayId: dbState.settings.activeDayId,
      shopId: shop.id,
      shopNameInput: shop.name,
      priceTier: 'wholesale',
      paidLines: [
        {
          productId: sku.id,
          productCode: sku.code,
          productName: sku.name,
          unitsPerCaseSnapshot: sku.unitsPerCase,
          cesPriceSnapshot: sku.cesPrice,
          outPriceSnapshot: sku.outPrice,
          paidCases: 3,
          paidOuts: 0,
          paidUnits: sku.unitsPerCase * 3,
          lineValueUgx: bill,
        },
      ],
      promoBonusLines: [],
      manualBonusLines: [],
      payment: { method: 'credit', cashAmount: 0, momoAmount: 0, creditAmount: bill },
      creditOverrideCode: '2026',
      creditOverrideReason: 'Approved by manager',
    });
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.sale.creditOverrideUsed).toBe(true);
      expect(okRes.sale.efris?.status).toBe('pending_upload');
      expect(okRes.syncQueue.some((q) => q.entityType === 'sale')).toBe(true);
      expect(okRes.syncQueue.some((q) => q.entityType === 'efris_fiscalize')).toBe(true);
    }

    // Record partial repayment -> updated balance reduced cleanly
    const pmtRes = await recordPaymentCollection({
      dayId: dbState.settings.activeDayId,
      shop,
      amountUgx: 10000,
      method: 'momo',
      reference: 'MOMO123',
    });
    expect(pmtRes.payment.previousBalanceUgx).toBe(bill);
    expect(pmtRes.payment.updatedBalanceUgx).toBe(bill - 10000);
    expect(pmtRes.syncQueue.some((q) => q.entityType === 'payment_collection')).toBe(true);

    // Sync worker conflict handling (HTTP 409) & success (HTTP 200)
    const queue: SyncQueueItem[] = [
      {
        id: 'uuid-1',
        entityType: 'sale',
        entityId: 's1',
        action: 'upsert',
        payload: {},
        clientTimestamp: '2026-12-20T10:00:00Z',
        status: 'pending',
        attempts: 0,
      },
      {
        id: 'uuid-2',
        entityType: 'payment_collection',
        entityId: 'p1',
        action: 'upsert',
        payload: {},
        clientTimestamp: '2026-12-20T10:01:00Z',
        status: 'pending',
        attempts: 0,
      },
    ];
    expect(summarizeSyncQueue(queue).totalWaitingCount).toBe(2);

    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, status: 200, text: async () => '' })
      .mockResolvedValueOnce({ ok: false, status: 409, text: async () => 'Already updated on server' });
    const outcome = await runSyncBatch({
      items: queue,
      endpointUrl: 'https://example.invalid/sync',
      fetchImpl: mockFetch as unknown as typeof fetch,
    });
    expect(outcome.syncedIds).toEqual(['uuid-1']);
    expect(outcome.conflicts).toHaveLength(1);
    expect(outcome.conflicts[0].id).toBe('uuid-2');

    // v4 Backup round-trip check
    const payload = buildBackupPayload(
      dbState.products,
      dbState.days,
      [],
      dbState.settings,
      {
        shops: savedShop.shops,
        payments: pmtRes.payments,
        syncQueue: pmtRes.syncQueue,
      }
    );
    expect(payload.schemaVersion).toBe(6);
    const parsed = validateBackupJson(JSON.stringify(payload));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data.schemaVersion).toBe(6);
      expect(parsed.data.payments).toHaveLength(1);
      expect(parsed.data.syncQueue!.length).toBeGreaterThanOrEqual(4);
    }
  });
});
