import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { buildDefaultCatalog, DEFAULT_CATALOG_VERSION } from '../data/defaultCatalog';
import { buildDefaultPromotions } from '../data/defaultPromotions';
import { getLocalDateId } from '../domain/format';
import { createId, computeRouteDaySummary } from '../domain/ledger';
import { computeShopAging, evaluateCreditGate } from '../domain/credit';
import { buildPendingEfrisMeta, computeVatBreakdown } from '../domain/efris';
import {
  findBarcodeOwner,
  normalizeBarcode,
  normalizePackBarcodes,
  productBarcodeEntries,
} from '../domain/barcodes';
import { generateUuid, runSyncBatch, type SyncBatchOutcome } from '../domain/sync';
import {
  calculateStockValue,
  formatCasesAndOut,
  reindexStockUnits,
  resolveAutoPackSize,
  safeMultiplier,
} from '../domain/units';
import type {
  AppSettings,
  BackupPayload,
  CashDeposit,
  DamagedStockEntry,
  DayAuditRecord,
  EmptiesReconciliation,
  FieldExpense,
  FieldExpenseCategory,
  NoSaleReason,
  PaymentCollection,
  PriceTier,
  Product,
  Promotion,
  ReindexStrategy,
  RouteDay,
  SaleBonusLine,
  SalePaidLine,
  SalePayment,
  SaleRecord,
  SectionOffloadLine,
  SectionOffloadRecord,
  Shop,
  ShopVisit,
  StockMovement,
  SyncEntityType,
  SyncQueueItem,
} from '../types/domain';

interface StockPulseDB extends DBSchema {
  products: {
    key: string;
    value: Product;
    indexes: { 'by-code': number; 'by-category': string; 'by-barcode': string };
  };
  days: {
    key: string;
    value: RouteDay;
  };
  movements: {
    key: string;
    value: StockMovement;
    indexes: {
      'by-day': string;
      'by-product': string;
      'by-day-product': [string, string];
    };
  };
  settings: {
    key: string;
    value: AppSettings;
  };
  promotions: {
    key: string;
    value: Promotion;
  };
  sales: {
    key: string;
    value: SaleRecord;
    indexes: { 'by-day': string };
  };
  audits: {
    key: string;
    value: DayAuditRecord;
  };
  shops: {
    key: string;
    value: Shop;
  };
  visits: {
    key: string;
    value: ShopVisit;
    indexes: { 'by-day': string; 'by-shop': string };
  };
  paymentCollections: {
    key: string;
    value: PaymentCollection;
    indexes: { 'by-day': string; 'by-shop': string };
  };
  syncQueue: {
    key: string;
    value: SyncQueueItem;
    indexes: { 'by-status': string; 'by-createdAt': string };
  };
  expenses: {
    key: string;
    value: FieldExpense;
    indexes: { 'by-day': string };
  };
  deposits: {
    key: string;
    value: CashDeposit;
    indexes: { 'by-day': string };
  };
  offloads: {
    key: string;
    value: SectionOffloadRecord;
    indexes: { 'by-day': string };
  };
  damagedStockLog: {
    key: string;
    value: DamagedStockEntry;
    indexes: { 'by-day': string; 'by-product': string };
  };
}

const DB_NAME = 'stockpulse_field_ledger';
const DB_VERSION = 7;

let dbPromise: Promise<IDBPDatabase<StockPulseDB>> | null = null;

export function getDb(): Promise<IDBPDatabase<StockPulseDB>> {
  if (!dbPromise) {
    dbPromise = openDB<StockPulseDB>(DB_NAME, DB_VERSION, {
      upgrade(db, _oldVersion, _newVersion, tx) {
        if (!db.objectStoreNames.contains('products')) {
          const prodStore = db.createObjectStore('products', { keyPath: 'id' });
          prodStore.createIndex('by-code', 'code', { unique: false });
          prodStore.createIndex('by-category', 'category', { unique: false });
          prodStore.createIndex('by-barcode', 'barcode', { unique: false });
        } else if (!tx.objectStore('products').indexNames.contains('by-barcode')) {
          // v7 non-destructive upgrade: offline scan lookups get an IndexedDB barcode index
          tx.objectStore('products').createIndex('by-barcode', 'barcode', { unique: false });
        }
        if (!db.objectStoreNames.contains('days')) {
          db.createObjectStore('days', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('movements')) {
          const movStore = db.createObjectStore('movements', { keyPath: 'id' });
          movStore.createIndex('by-day', 'dayId', { unique: false });
          movStore.createIndex('by-product', 'productId', { unique: false });
          movStore.createIndex('by-day-product', ['dayId', 'productId'], { unique: false });
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'id' });
        }
        // Phase 2 non-destructive stores
        if (!db.objectStoreNames.contains('promotions')) {
          db.createObjectStore('promotions', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('sales')) {
          const salesStore = db.createObjectStore('sales', { keyPath: 'id' });
          salesStore.createIndex('by-day', 'dayId', { unique: false });
        }
        if (!db.objectStoreNames.contains('audits')) {
          db.createObjectStore('audits', { keyPath: 'dayId' });
        }
        // Phase 3 non-destructive Route & Customer Tracking stores
        if (!db.objectStoreNames.contains('shops')) {
          db.createObjectStore('shops', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('visits')) {
          const visitStore = db.createObjectStore('visits', { keyPath: 'id' });
          visitStore.createIndex('by-day', 'dayId', { unique: false });
          visitStore.createIndex('by-shop', 'shopId', { unique: false });
        }
        // Phase 4 non-destructive Enterprise stores (payments + offline auto-sync queue)
        if (!db.objectStoreNames.contains('paymentCollections')) {
          const pmtStore = db.createObjectStore('paymentCollections', { keyPath: 'id' });
          pmtStore.createIndex('by-day', 'dayId', { unique: false });
          pmtStore.createIndex('by-shop', 'shopId', { unique: false });
        }
        if (!db.objectStoreNames.contains('syncQueue')) {
          const syncStore = db.createObjectStore('syncQueue', { keyPath: 'id' });
          syncStore.createIndex('by-status', 'status', { unique: false });
          syncStore.createIndex('by-createdAt', 'clientTimestamp', { unique: false });
        }
        // Phase 5 non-destructive Daily Balancing stores (field expenses + mid-route deposits)
        if (!db.objectStoreNames.contains('expenses')) {
          const expStore = db.createObjectStore('expenses', { keyPath: 'id' });
          expStore.createIndex('by-day', 'dayId', { unique: false });
        }
        if (!db.objectStoreNames.contains('deposits')) {
          const depStore = db.createObjectStore('deposits', { keyPath: 'id' });
          depStore.createIndex('by-day', 'dayId', { unique: false });
        }
        // Phase 6 non-destructive Section Stock Offload & Damaged/Quarantine Log stores
        if (!db.objectStoreNames.contains('offloads')) {
          const offStore = db.createObjectStore('offloads', { keyPath: 'id' });
          offStore.createIndex('by-day', 'dayId', { unique: false });
        }
        if (!db.objectStoreNames.contains('damagedStockLog')) {
          const dmgStore = db.createObjectStore('damagedStockLog', { keyPath: 'id' });
          dmgStore.createIndex('by-day', 'dayId', { unique: false });
          dmgStore.createIndex('by-product', 'productId', { unique: false });
        }
      },
    });
  }
  return dbPromise;
}

export interface HydratedState {
  products: Product[];
  days: RouteDay[];
  movements: StockMovement[];
  promotions: Promotion[];
  sales: SaleRecord[];
  audits: DayAuditRecord[];
  shops: Shop[];
  visits: ShopVisit[];
  payments: PaymentCollection[];
  expenses: FieldExpense[];
  deposits: CashDeposit[];
  offloads: SectionOffloadRecord[];
  damagedStockLog: DamagedStockEntry[];
  syncQueue: SyncQueueItem[];
  settings: AppSettings;
}

function sortOffloads(list: SectionOffloadRecord[]): SectionOffloadRecord[] {
  return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function sortDamagedLog(list: DamagedStockEntry[]): DamagedStockEntry[] {
  return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function sortExpenses(list: FieldExpense[]): FieldExpense[] {
  return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function sortDeposits(list: CashDeposit[]): CashDeposit[] {
  return list.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

function makeSyncItem(
  entityType: SyncEntityType,
  entityId: string,
  action: SyncQueueItem['action'],
  payload: unknown,
  timestamp = new Date().toISOString()
): SyncQueueItem {
  return {
    id: generateUuid(),
    entityType,
    entityId,
    action,
    payload,
    clientTimestamp: timestamp,
    status: 'pending',
    attempts: 0,
  };
}

function sortPayments(list: PaymentCollection[]): PaymentCollection[] {
  return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function sortSyncQueue(list: SyncQueueItem[]): SyncQueueItem[] {
  return list.sort((a, b) => b.clientTimestamp.localeCompare(a.clientTimestamp));
}

function sortShops(list: Shop[]): Shop[] {
  return list.sort((a, b) => {
    if (a.routeOrder !== b.routeOrder) return a.routeOrder - b.routeOrder;
    return a.name.localeCompare(b.name);
  });
}

function sortVisits(list: ShopVisit[]): ShopVisit[] {
  return list.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

/**
 * Initialize IndexedDB, preserving all existing products/days/movements/promos/sales/audits intact.
 * Seeds the 77 default SKUs once when products store is empty.
 * Seeds the 3 default active promotions once when settings.promosSeeded is not yet true.
 */
export async function hydrateDatabase(): Promise<HydratedState> {
  const db = await getDb();
  const nowIso = new Date().toISOString();
  const todayId = getLocalDateId();

  let [
    products,
    days,
    promotions,
    sales,
    audits,
    shops,
    visits,
    payments,
    expenses,
    deposits,
    offloads,
    damagedStockLog,
    syncQueue,
    settings,
  ] = await Promise.all([
    db.getAll('products'),
    db.getAll('days'),
    db.getAll('promotions'),
    db.getAll('sales'),
    db.getAll('audits'),
    db.getAll('shops'),
    db.getAll('visits'),
    db.getAll('paymentCollections'),
    db.getAll('expenses'),
    db.getAll('deposits'),
    db.getAll('offloads'),
    db.getAll('damagedStockLog'),
    db.getAll('syncQueue'),
    db.get('settings', 'primary'),
  ]);

  if (products.length === 0) {
    const defaults = buildDefaultCatalog(nowIso);
    const tx = db.transaction('products', 'readwrite');
    await Promise.all(defaults.map((p) => tx.store.put(p)));
    await tx.done;
    products = defaults;
  } else {
    // Sync existing Auto-mode products to the smart product-name pack rules
    // while strictly preserving any manual custom overrides.
    const updatedAuto: Product[] = [];
    products = products.map((p) => {
      if (p.isUnitsPerCaseCustom) return p;
      const expected = resolveAutoPackSize(p.name, { caseOnly: p.outPrice <= 0 }).unitsPerCase;
      if (p.unitsPerCase !== expected) {
        const next: Product = { ...p, unitsPerCase: expected, updatedAt: nowIso };
        updatedAuto.push(next);
        return next;
      }
      return p;
    });
    if (updatedAuto.length > 0) {
      const tx = db.transaction('products', 'readwrite');
      await Promise.all(updatedAuto.map((p) => tx.store.put(p)));
      await tx.done;
    }

    // Normalize stored barcode payloads (trimmed strings, leading zeros preserved) so the
    // Till scanner, Stock Control scanner, and backups always compare identical values.
    const updatedBarcodes: Product[] = [];
    products = products.map((p) => {
      const rawBarcode = p.barcode;
      const normalized = normalizeBarcode(rawBarcode ?? '');
      const packs = normalizePackBarcodes(p.packBarcodes);
      const barcodeChanged = rawBarcode !== undefined && normalized !== rawBarcode;
      const packsChanged = JSON.stringify(packs ?? null) !== JSON.stringify(p.packBarcodes ?? null);
      if (!barcodeChanged && !packsChanged) return p;
      const next: Product = { ...p, updatedAt: nowIso };
      if (normalized) next.barcode = normalized;
      else delete next.barcode;
      if (packs) next.packBarcodes = packs;
      else delete next.packBarcodes;
      updatedBarcodes.push(next);
      return next;
    });
    if (updatedBarcodes.length > 0) {
      const tx = db.transaction('products', 'readwrite');
      await Promise.all(updatedBarcodes.map((p) => tx.store.put(p)));
      await tx.done;
    }
  }

  if (!settings) {
    const newSettings: AppSettings = {
      id: 'primary',
      salesmanName: '',
      depotName: 'Harris International Uganda',
      routeLabel: 'Route 01',
      activeDayId: todayId,
      catalogVersion: DEFAULT_CATALOG_VERSION,
      promosSeeded: false,
      companyTin: '',
      vatEnabled: true,
      vatRatePct: 18,
      supervisorOverrideCode: '2026',
      syncEndpointUrl: '',
      googleMapsApiKey: '',
      printerPaperWidth: '58mm',
      expenseApprovalThresholdUgx: 50000,
      maxDiscountPct: 5,
      storekeeperApprovalPin: '2026',
      operatorRole: 'owner',
      updatedAt: nowIso,
    };
    await db.put('settings', newSettings);
    settings = newSettings;
  } else if (
    settings.vatEnabled === undefined ||
    settings.supervisorOverrideCode === undefined ||
    settings.printerPaperWidth === undefined ||
    settings.googleMapsApiKey === undefined ||
    settings.expenseApprovalThresholdUgx === undefined ||
    settings.maxDiscountPct === undefined ||
    settings.storekeeperApprovalPin === undefined ||
    settings.operatorRole === undefined
  ) {
    const upgraded: AppSettings = {
      ...settings,
      companyTin: settings.companyTin ?? '',
      vatEnabled: settings.vatEnabled ?? true,
      vatRatePct: settings.vatRatePct ?? 18,
      supervisorOverrideCode: settings.supervisorOverrideCode ?? '2026',
      syncEndpointUrl: settings.syncEndpointUrl ?? '',
      googleMapsApiKey: settings.googleMapsApiKey ?? '',
      printerPaperWidth: settings.printerPaperWidth ?? '58mm',
      expenseApprovalThresholdUgx: settings.expenseApprovalThresholdUgx ?? 50000,
      maxDiscountPct: settings.maxDiscountPct ?? 5,
      storekeeperApprovalPin: settings.storekeeperApprovalPin ?? '2026',
      operatorRole: settings.operatorRole ?? 'owner',
      updatedAt: nowIso,
    };
    await db.put('settings', upgraded);
    settings = upgraded;
  }

  if (!settings.promosSeeded) {
    if (promotions.length === 0) {
      const defaults = buildDefaultPromotions(nowIso);
      const tx = db.transaction(['promotions', 'settings'], 'readwrite');
      for (const pr of defaults) {
        await tx.objectStore('promotions').put(pr);
      }
      const nextSettings: AppSettings = {
        ...settings,
        promosSeeded: true,
        updatedAt: nowIso,
      };
      await tx.objectStore('settings').put(nextSettings);
      await tx.done;
      promotions = defaults;
      settings = nextSettings;
    } else {
      const nextSettings: AppSettings = {
        ...settings,
        promosSeeded: true,
        updatedAt: nowIso,
      };
      await db.put('settings', nextSettings);
      settings = nextSettings;
    }
  }

  const activeDay = days.find((d) => d.id === settings.activeDayId);
  if (!activeDay) {
    const newDay: RouteDay = {
      id: settings.activeDayId,
      status: 'draft',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    await db.put('days', newDay);
    days = [...days, newDay];
  }

  const movements = await db.getAll('movements');
  products.sort((a, b) => a.code - b.code);
  days.sort((a, b) => b.id.localeCompare(a.id));
  movements.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  promotions.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  sales.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  sortShops(shops);
  sortVisits(visits);
  sortPayments(payments);
  sortExpenses(expenses);
  sortDeposits(deposits);
  sortOffloads(offloads);
  sortDamagedLog(damagedStockLog);
  sortSyncQueue(syncQueue);

  if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
    navigator.storage.persist().catch(() => {});
  }

  return {
    products,
    days,
    movements,
    promotions,
    sales,
    audits,
    shops,
    visits,
    payments,
    expenses,
    deposits,
    offloads,
    damagedStockLog,
    syncQueue,
    settings,
  };
}

export async function setOpeningLoadUnits(
  dayId: string,
  product: Product,
  totalUnits: number
): Promise<StockMovement[]> {
  const db = await getDb();
  const day = await db.get('days', dayId);
  if (day?.status === 'closed') {
    throw new Error('This route section is Closed & Reconciled.');
  }
  const tx = db.transaction('movements', 'readwrite');
  const idx = tx.store.index('by-day-product');
  const existingKeys = await idx.getAllKeys([dayId, product.id]);
  for (const key of existingKeys) {
    const row = await tx.store.get(key);
    if (row && row.type === 'OPENING_LOAD') {
      await tx.store.delete(key);
    }
  }

  const cleanUnits = Math.max(0, Math.floor(totalUnits));
  if (cleanUnits > 0) {
    const nowIso = new Date().toISOString();
    const movement: StockMovement = {
      id: createId('mov'),
      dayId,
      productId: product.id,
      type: 'OPENING_LOAD',
      deltaUnits: cleanUnits,
      unitsPerCaseSnapshot: product.unitsPerCase,
      cesPriceSnapshot: product.cesPrice,
      outPriceSnapshot: product.outPrice,
      valueUgx: calculateStockValue(cleanUnits, product),
      timestamp: nowIso,
    };
    await tx.store.put(movement);
  }
  await tx.done;
  const all = await db.getAll('movements');
  all.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return all;
}

export async function setRouteDayStatus(
  dayId: string,
  status: RouteDay['status']
): Promise<RouteDay[]> {
  const db = await getDb();
  const nowIso = new Date().toISOString();
  const existing = (await db.get('days', dayId)) ?? {
    id: dayId,
    status: 'draft' as const,
    createdAt: nowIso,
    updatedAt: nowIso,
  };
  const updated: RouteDay = {
    ...existing,
    status,
    updatedAt: nowIso,
    lockedAt: status === 'locked' ? nowIso : status === 'draft' ? undefined : existing.lockedAt,
    closedAt: status === 'closed' ? nowIso : existing.closedAt,
  };
  await db.put('days', updated);
  const days = await db.getAll('days');
  days.sort((a, b) => b.id.localeCompare(a.id));
  return days;
}

export interface RestockLineInput {
  product: Product;
  cases: number;
  outs: number;
  totalUnits: number;
}

export async function recordDepotRestocks(
  dayId: string,
  lines: RestockLineInput[],
  note?: string
): Promise<StockMovement[]> {
  const validLines = lines.filter((l) => l.totalUnits > 0);
  if (validLines.length === 0) {
    const db = await getDb();
    const all = await db.getAll('movements');
    all.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    return all;
  }

  const db = await getDb();
  const day = await db.get('days', dayId);
  if (day?.status === 'closed') {
    throw new Error('This route section is Closed & Reconciled.');
  }
  const tx = db.transaction('movements', 'readwrite');
  const nowIso = new Date().toISOString();
  const cleanNote = note?.trim() || undefined;

  for (const line of validLines) {
    const movement: StockMovement = {
      id: createId('mov'),
      dayId,
      productId: line.product.id,
      type: 'DEPOT_RESTOCK',
      deltaUnits: line.totalUnits,
      unitsPerCaseSnapshot: line.product.unitsPerCase,
      cesPriceSnapshot: line.product.cesPrice,
      outPriceSnapshot: line.product.outPrice,
      valueUgx: calculateStockValue(line.totalUnits, line.product),
      enteredCes: line.cases,
      enteredOut: line.outs,
      note: cleanNote,
      timestamp: nowIso,
    };
    await tx.store.put(movement);
  }
  await tx.done;

  const all = await db.getAll('movements');
  all.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return all;
}

export async function voidMovement(
  target: StockMovement,
  reason = 'Restock entry voided'
): Promise<StockMovement[]> {
  const db = await getDb();
  const nowIso = new Date().toISOString();
  const reversal: StockMovement = {
    id: createId('mov'),
    dayId: target.dayId,
    productId: target.productId,
    type: 'VOID_REVERSAL',
    deltaUnits: -target.deltaUnits,
    unitsPerCaseSnapshot: target.unitsPerCaseSnapshot,
    cesPriceSnapshot: target.cesPriceSnapshot,
    outPriceSnapshot: target.outPriceSnapshot,
    valueUgx: -target.valueUgx,
    reversesMovementId: target.id,
    saleId: target.saleId,
    note: reason,
    timestamp: nowIso,
  };
  await db.put('movements', reversal);
  const all = await db.getAll('movements');
  all.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return all;
}

/**
 * Unique Barcode Guard — throws a human-readable error when a barcode is already in use by
 * another active product. Callers surface this with a one-tap link to the existing product.
 */
export async function assertBarcodeAvailable(product: Product): Promise<void> {
  const db = await getDb();
  const all = await db.getAll('products');
  const incoming = productBarcodeEntries({
    ...product,
    packBarcodes: normalizePackBarcodes(product.packBarcodes),
    barcode: normalizeBarcode(product.barcode ?? ''),
  } as Product);
  const seen = new Set<string>();
  for (const entry of incoming) {
    const key = entry.barcode.toLowerCase();
    if (seen.has(key)) {
      throw new Error(`Barcode ${entry.barcode} is listed twice on this product.`);
    }
    seen.add(key);
    const owner = findBarcodeOwner(all, entry.barcode, product.id);
    if (owner) {
      throw new Error(
        `Barcode ${entry.barcode} is already used by ${owner.product.name} (#${String(
          owner.product.code
        ).padStart(2, '0')}). Open that SKU to receive stock instead.`
      );
    }
  }
}

export async function saveProductRecord(
  product: Product,
  options?: {
    previousUnitsPerCase?: number;
    reindexDayId?: string;
    currentDayNetUnits?: number;
    reindexStrategy?: ReindexStrategy;
  }
): Promise<{ products: Product[]; movements: StockMovement[] }> {
  const db = await getDb();
  const normalizedBarcode = normalizeBarcode(product.barcode ?? '');
  const normalizedPacks = normalizePackBarcodes(product.packBarcodes);
  const cleanProduct: Product = { ...product };
  if (normalizedBarcode) cleanProduct.barcode = normalizedBarcode;
  else delete cleanProduct.barcode;
  if (normalizedPacks) cleanProduct.packBarcodes = normalizedPacks;
  else delete cleanProduct.packBarcodes;

  // Unique Barcode Guard runs before the write transaction so no partial product is stored.
  await assertBarcodeAvailable(cleanProduct);

  const tx = db.transaction(['products', 'movements'], 'readwrite');
  const nowIso = new Date().toISOString();

  await tx.objectStore('products').put({ ...cleanProduct, updatedAt: nowIso });

  if (
    options?.previousUnitsPerCase &&
    options.previousUnitsPerCase !== product.unitsPerCase &&
    options.reindexDayId &&
    options.currentDayNetUnits &&
    options.currentDayNetUnits !== 0
  ) {
    const strategy = options.reindexStrategy ?? 'preserve_cases_out';
    const dayIdx = tx.objectStore('movements').index('by-day-product');
    const existingMovs = await dayIdx.getAll([options.reindexDayId, product.id]);
    const reversed = new Set<string>();
    for (const em of existingMovs) {
      if (em.type === 'VOID_REVERSAL' && em.reversesMovementId) {
        reversed.add(em.reversesMovementId);
      }
    }

    let openingTotal = 0;
    let restockTotal = 0;
    for (const em of existingMovs) {
      if (em.type === 'VOID_REVERSAL' || reversed.has(em.id)) continue;
      if (em.type === 'OPENING_LOAD') openingTotal += em.deltaUnits;
      else if (em.type === 'DEPOT_RESTOCK') restockTotal += em.deltaUnits;
      else if (em.type === 'CATALOG_REINDEX') {
        if (em.reindexTarget === 'restock') restockTotal += em.deltaUnits;
        else if (em.reindexTarget === 'opening' || restockTotal === 0) openingTotal += em.deltaUnits;
      }
    }

    const note = `Pack size updated ${options.previousUnitsPerCase} -> ${product.unitsPerCase}/ces (${
      strategy === 'preserve_cases_out' ? 'kept Ces/Out' : 'kept total units'
    })`;

    const nextOpening = reindexStockUnits(
      openingTotal,
      options.previousUnitsPerCase,
      product.unitsPerCase,
      strategy
    );
    const openingDelta = nextOpening - openingTotal;
    if (openingDelta !== 0) {
      await tx.objectStore('movements').put({
        id: createId('mov'),
        dayId: options.reindexDayId,
        productId: product.id,
        type: 'CATALOG_REINDEX',
        deltaUnits: openingDelta,
        unitsPerCaseSnapshot: product.unitsPerCase,
        cesPriceSnapshot: product.cesPrice,
        outPriceSnapshot: product.outPrice,
        valueUgx: 0,
        reindexTarget: 'opening',
        note,
        timestamp: nowIso,
      });
    }

    const nextRestock = reindexStockUnits(
      restockTotal,
      options.previousUnitsPerCase,
      product.unitsPerCase,
      strategy
    );
    const restockDelta = nextRestock - restockTotal;
    if (restockDelta !== 0) {
      await tx.objectStore('movements').put({
        id: createId('mov'),
        dayId: options.reindexDayId,
        productId: product.id,
        type: 'CATALOG_REINDEX',
        deltaUnits: restockDelta,
        unitsPerCaseSnapshot: product.unitsPerCase,
        cesPriceSnapshot: product.cesPrice,
        outPriceSnapshot: product.outPrice,
        valueUgx: 0,
        reindexTarget: 'restock',
        note,
        timestamp: nowIso,
      });
    }
  }

  await tx.done;

  const [products, movements] = await Promise.all([
    db.getAll('products'),
    db.getAll('movements'),
  ]);
  products.sort((a, b) => a.code - b.code);
  movements.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return { products, movements };
}

/* -------------------- Scan-to-Receive: atomic stock + price + cost update -------------------- */

export interface ScannedRestockInput {
  dayId: string;
  productId: string;
  /** Base loose units received (packs x pack units) */
  addedUnits: number;
  /** Packs received as entered on the quick sheet (e.g. 2) */
  packs: number;
  /** Base units contained in one pack as selected (e.g. 24 for a carton) */
  packUnits: number;
  /** Label of the selected pack, e.g. "Carton (24 pcs)" */
  packLabel?: string;
  /** Supplier purchase cost for one full case in UGX (null/undefined keeps the previous cost) */
  costPerCaseUgx?: number | null;
  /** Current selling price per full case in UGX (persisted so prices stay editable) */
  cesPrice: number;
  /** Current selling price per loose piece in UGX (0 keeps the SKU case-only) */
  outPrice: number;
  /** Operator name recorded on the movement for the audit trail */
  actorName: string;
  /** Barcode that triggered this receipt (audit only) */
  scannedBarcode?: string;
  note?: string;
}

export interface ScannedRestockResult {
  products: Product[];
  movements: StockMovement[];
  product: Product;
  previousUnits: number;
  newUnits: number;
  addedUnits: number;
  unitCostUgx: number | null;
  weightedUnitCostUgx: number | null;
}

function netUnitsFromMovements(movements: StockMovement[]): number {
  const reversed = new Set<string>();
  for (const m of movements) {
    if (m.type === 'VOID_REVERSAL' && m.reversesMovementId) reversed.add(m.reversesMovementId);
  }
  let total = 0;
  for (const m of movements) {
    if (m.type === 'VOID_REVERSAL' || reversed.has(m.id)) continue;
    total += m.deltaUnits;
  }
  return total;
}

/**
 * Atomic Scan-to-Receive write: one IndexedDB transaction updates the product (selling prices,
 * supplier cost, weighted average unit cost) AND appends the immutable stock receipt movement
 * carrying timestamp, actor, previous qty, added qty, and new qty.
 */
export async function recordScannedRestock(
  input: ScannedRestockInput
): Promise<ScannedRestockResult> {
  const addedUnits = Math.max(0, Math.floor(Number(input.addedUnits) || 0));
  if (addedUnits <= 0) {
    throw new Error('Enter the quantity received before saving.');
  }
  const db = await getDb();
  const day = await db.get('days', input.dayId);
  if (day?.status === 'closed') {
    throw new Error('This route section is Closed & Reconciled.');
  }

  const tx = db.transaction(['products', 'movements'], 'readwrite');
  const nowIso = new Date().toISOString();
  const product = await tx.objectStore('products').get(input.productId);
  if (!product) {
    tx.abort();
    throw new Error('This product no longer exists in the local catalog.');
  }

  const dayIdx = tx.objectStore('movements').index('by-day-product');
  const dayMovements = await dayIdx.getAll([input.dayId, input.productId]);
  const previousUnits = netUnitsFromMovements(dayMovements);
  const newUnits = previousUnits + addedUnits;

  const unitsPerCase = safeMultiplier(product.unitsPerCase);
  const costPerCase =
    typeof input.costPerCaseUgx === 'number' && Number.isFinite(input.costPerCaseUgx)
      ? Math.max(0, input.costPerCaseUgx)
      : null;
  const unitCostUgx = costPerCase !== null ? costPerCase / unitsPerCase : null;

  let weightedUnitCostUgx = product.weightedUnitCostUgx ?? unitCostUgx ?? null;
  if (unitCostUgx !== null) {
    const heldUnits = Math.max(0, previousUnits);
    const heldCost = product.weightedUnitCostUgx ?? unitCostUgx;
    const totalUnits = heldUnits + addedUnits;
    weightedUnitCostUgx =
      totalUnits > 0 ? (heldUnits * heldCost + addedUnits * unitCostUgx) / totalUnits : unitCostUgx;
    weightedUnitCostUgx = Math.round(weightedUnitCostUgx * 100) / 100;
  }

  const nextCesPrice = Math.max(0, Math.round(Number(input.cesPrice) || 0));
  const nextOutPrice = Math.max(0, Math.round(Number(input.outPrice) || 0));

  const updatedProduct: Product = {
    ...product,
    cesPrice: nextCesPrice > 0 ? nextCesPrice : product.cesPrice,
    outPrice: nextOutPrice,
    updatedAt: nowIso,
  };
  if (costPerCase !== null) updatedProduct.lastCostPerCaseUgx = costPerCase;
  if (weightedUnitCostUgx !== null) updatedProduct.weightedUnitCostUgx = weightedUnitCostUgx;
  updatedProduct.lastReceivedPackUnits = Math.max(1, Math.floor(input.packUnits || unitsPerCase));
  await tx.objectStore('products').put(updatedProduct);

  const packLabel = input.packLabel?.trim();
  const scanNote =
    input.note?.trim() ||
    (packLabel
      ? `Scan-to-receive · ${Math.max(1, Math.floor(input.packs || 1))} × ${packLabel}`
      : 'Scan-to-receive');

  const movement: StockMovement = {
    id: createId('mov'),
    dayId: input.dayId,
    productId: product.id,
    type: 'DEPOT_RESTOCK',
    deltaUnits: addedUnits,
    unitsPerCaseSnapshot: unitsPerCase,
    cesPriceSnapshot: updatedProduct.cesPrice,
    outPriceSnapshot: updatedProduct.outPrice,
    valueUgx: calculateStockValue(addedUnits, updatedProduct),
    enteredCes: Math.max(0, Math.floor(input.packs || 0)),
    enteredOut: 0,
    note: scanNote,
    stockBeforeUnits: previousUnits,
    stockAfterUnits: newUnits,
    actorName: input.actorName.trim() || 'Operator',
    timestamp: nowIso,
  };
  if (unitCostUgx !== null) movement.unitCostUgx = Math.round(unitCostUgx * 100) / 100;
  if (input.scannedBarcode) movement.scannedBarcode = normalizeBarcode(input.scannedBarcode);
  await tx.objectStore('movements').put(movement);
  await tx.done;

  const products = await db.getAll('products');
  products.sort((a, b) => a.code - b.code);
  const movements = await db.getAll('movements');
  movements.sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  return {
    products,
    movements,
    product: updatedProduct,
    previousUnits,
    newUnits,
    addedUnits,
    unitCostUgx,
    weightedUnitCostUgx,
  };
}

export async function deleteCustomProduct(productId: string): Promise<Product[]> {
  const db = await getDb();
  const prod = await db.get('products', productId);
  if (prod && !prod.isBuiltIn) {
    await db.delete('products', productId);
  }
  const products = await db.getAll('products');
  products.sort((a, b) => a.code - b.code);
  return products;
}

/* -------------------- Phase 2: Promotions -------------------- */

export async function savePromotionRecord(promo: Promotion): Promise<Promotion[]> {
  const db = await getDb();
  await db.put('promotions', { ...promo, updatedAt: new Date().toISOString() });
  const list = await db.getAll('promotions');
  list.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return list;
}

export async function deletePromotionRecord(promoId: string): Promise<Promotion[]> {
  const db = await getDb();
  await db.delete('promotions', promoId);
  const list = await db.getAll('promotions');
  list.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return list;
}

export async function restoreDefaultPromotions(): Promise<Promotion[]> {
  const db = await getDb();
  const defaults = buildDefaultPromotions(new Date().toISOString());
  const tx = db.transaction('promotions', 'readwrite');
  for (const pr of defaults) {
    await tx.store.put(pr);
  }
  await tx.done;
  const list = await db.getAll('promotions');
  list.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  return list;
}

/* -------------------- Phase 2: Sales / Checkout -------------------- */

export interface RecordSaleInput {
  dayId: string;
  shopId?: string;
  shopNameInput: string;
  priceTier?: PriceTier;
  paidLines: SalePaidLine[];
  promoBonusLines: SaleBonusLine[];
  manualBonusLines: SaleBonusLine[];
  payment: SalePayment;
  grossSalesValueUgx?: number;
  totalDiscountUgx?: number;
  orderDiscountPct?: number;
  creditOverrideCode?: string;
  creditOverrideReason?: string;
  discountOverrideCode?: string;
  discountOverrideReason?: string;
  note?: string;
}

export interface RecordSaleResult {
  ok: true;
  sale: SaleRecord;
  sales: SaleRecord[];
  movements: StockMovement[];
  visits: ShopVisit[];
  syncQueue: SyncQueueItem[];
}

export interface RecordSaleError {
  ok: false;
  error: string;
}

/**
 * Atomically validate remaining van stock + shop credit risk governance inside one
 * IndexedDB transaction, write immutable ledger entries + VAT/EFRIS metadata,
 * auto-mark the linked route shop green, and enqueue a UUID-tagged offline sync event.
 */
export async function recordSaleTransaction(
  input: RecordSaleInput
): Promise<RecordSaleResult | RecordSaleError> {
  if (input.paidLines.length === 0 && input.manualBonusLines.length === 0) {
    return { ok: false, error: 'Add at least one paid item or bonus item before checkout.' };
  }

  const db = await getDb();
  const tx = db.transaction(
    ['days', 'products', 'movements', 'sales', 'shops', 'visits', 'paymentCollections', 'syncQueue', 'settings'],
    'readwrite'
  );

  const dayRecord = await tx.objectStore('days').get(input.dayId);
  if (dayRecord?.status === 'closed') {
    tx.done.catch(() => undefined);
    tx.abort();
    return {
      ok: false,
      error: 'This route section is Closed & Reconciled. Switch to a new route day to record sales.',
    };
  }

  const [products, dayMovements, allSales, allShops, allCollections, settings] = await Promise.all([
    tx.objectStore('products').getAll(),
    tx.objectStore('movements').index('by-day').getAll(input.dayId),
    tx.objectStore('sales').getAll(),
    tx.objectStore('shops').getAll(),
    tx.objectStore('paymentCollections').getAll(),
    tx.objectStore('settings').get('primary'),
  ]);
  const daySales = allSales.filter((s) => s.dayId === input.dayId);

  const summary = computeRouteDaySummary(products, dayMovements);

  // Aggregate total requested deduction per SKU across Paid + Promo Bonus + Manual Bonus
  const requiredBySku = new Map<string, number>();
  for (const l of input.paidLines) {
    requiredBySku.set(l.productId, (requiredBySku.get(l.productId) ?? 0) + l.paidUnits);
  }
  for (const b of input.promoBonusLines) {
    requiredBySku.set(b.productId, (requiredBySku.get(b.productId) ?? 0) + b.bonusUnits);
  }
  for (const b of input.manualBonusLines) {
    requiredBySku.set(b.productId, (requiredBySku.get(b.productId) ?? 0) + b.bonusUnits);
  }

  const abortCleanly = () => {
    tx.done.catch(() => undefined);
    tx.abort();
  };

  for (const [productId, needed] of requiredBySku.entries()) {
    const pos = summary.byProductId.get(productId);
    if (!pos) {
      abortCleanly();
      return { ok: false, error: 'One of the selected products no longer exists in catalog.' };
    }
    if (needed > pos.netUnits) {
      abortCleanly();
      return {
        ok: false,
        error: `Insufficient stock for ${pos.product.name}: need ${formatCasesAndOut(
          needed,
          pos.product.unitsPerCase
        )} (including bonuses), only ${formatCasesAndOut(
          pos.netUnits,
          pos.product.unitsPerCase
        )} remaining.`,
      };
    }
  }

  const maxReceipt = daySales.reduce((max, s) => Math.max(max, s.receiptNumber), 0);
  const receiptNumber = maxReceipt + 1;
  const trimmedShop = input.shopNameInput.trim();
  const isWalkIn = trimmedShop.length === 0;
  const shopName = isWalkIn ? `Walk-in Shop #${receiptNumber}` : trimmedShop;

  const totalBillUgx = input.paidLines.reduce((sum, l) => sum + l.lineValueUgx, 0);
  const computedGrossFromLines = input.paidLines.reduce(
    (sum, l) => sum + (l.grossLineValueUgx ?? l.lineValueUgx + (l.discountUgx ?? 0)),
    0
  );
  const grossSalesValueUgx =
    typeof input.grossSalesValueUgx === 'number'
      ? Math.max(totalBillUgx, Math.round(input.grossSalesValueUgx))
      : computedGrossFromLines;
  const totalDiscountUgx = Math.max(0, Math.round(grossSalesValueUgx - totalBillUgx));
  const orderDiscountPct =
    typeof input.orderDiscountPct === 'number'
      ? input.orderDiscountPct
      : grossSalesValueUgx > 0
        ? Math.round((totalDiscountUgx / grossSalesValueUgx) * 1000) / 10
        : 0;
  const maxLineDiscountPct = input.paidLines.reduce(
    (max, l) => Math.max(max, l.discountPct ?? 0),
    0
  );
  const maxDiscountLimitPct = settings?.maxDiscountPct ?? 5;
  let discountOverrideUsed = false;

  if (
    totalDiscountUgx > 0 &&
    (orderDiscountPct > maxDiscountLimitPct || maxLineDiscountPct > maxDiscountLimitPct)
  ) {
    const expectedCode = (settings?.supervisorOverrideCode ?? '2026').trim();
    const provided = (
      input.discountOverrideCode ??
      input.creditOverrideCode ??
      ''
    ).trim();
    if (!expectedCode || provided !== expectedCode) {
      abortCleanly();
      return {
        ok: false,
        error: `Discount exceeds max allowed limit (${maxDiscountLimitPct}%). Enter a valid Supervisor PIN to approve.`,
      };
    }
    discountOverrideUsed = true;
  }

  const totalPromoValueUgx = input.promoBonusLines.reduce((sum, b) => sum + b.stockValueUgx, 0);
  const totalManualBonusValueUgx = input.manualBonusLines.reduce(
    (sum, b) => sum + b.stockValueUgx,
    0
  );

  const paymentSum =
    input.payment.cashAmount + input.payment.momoAmount + input.payment.creditAmount;
  if (Math.round(paymentSum) !== Math.round(totalBillUgx)) {
    abortCleanly();
    return {
      ok: false,
      error: 'Payment split amounts must equal the Total Bill in UGX.',
    };
  }

  const nowIso = new Date().toISOString();
  const saleId = createId('sale');
  const movementIds: string[] = [];
  const receiptTag = `#R${String(receiptNumber).padStart(2, '0')} ${shopName}`;

  for (const l of input.paidLines) {
    if (l.paidUnits <= 0) continue;
    const movId = createId('mov');
    movementIds.push(movId);
    await tx.objectStore('movements').put({
      id: movId,
      dayId: input.dayId,
      productId: l.productId,
      type: 'SALE_PAID',
      deltaUnits: -l.paidUnits,
      unitsPerCaseSnapshot: l.unitsPerCaseSnapshot,
      cesPriceSnapshot: l.cesPriceSnapshot,
      outPriceSnapshot: l.outPriceSnapshot,
      valueUgx: -l.lineValueUgx,
      enteredCes: l.paidCases,
      enteredOut: l.paidOuts,
      saleId,
      note: receiptTag,
      timestamp: nowIso,
    });
  }

  for (const b of input.promoBonusLines) {
    if (b.bonusUnits <= 0) continue;
    const movId = createId('mov');
    movementIds.push(movId);
    await tx.objectStore('movements').put({
      id: movId,
      dayId: input.dayId,
      productId: b.productId,
      type: 'PROMO_FREE',
      deltaUnits: -b.bonusUnits,
      unitsPerCaseSnapshot: b.unitsPerCaseSnapshot,
      cesPriceSnapshot: b.cesPriceSnapshot,
      outPriceSnapshot: b.outPriceSnapshot,
      valueUgx: -b.stockValueUgx,
      saleId,
      note: `${receiptTag} · Promo: ${b.promoName ?? 'Auto'}`,
      timestamp: nowIso,
    });
  }

  for (const b of input.manualBonusLines) {
    if (b.bonusUnits <= 0) continue;
    const movId = createId('mov');
    movementIds.push(movId);
    await tx.objectStore('movements').put({
      id: movId,
      dayId: input.dayId,
      productId: b.productId,
      type: 'CUSTOMER_BONUS',
      deltaUnits: -b.bonusUnits,
      unitsPerCaseSnapshot: b.unitsPerCaseSnapshot,
      cesPriceSnapshot: b.cesPriceSnapshot,
      outPriceSnapshot: b.outPriceSnapshot,
      valueUgx: -b.stockValueUgx,
      saleId,
      note: `${receiptTag} · Manual bonus`,
      timestamp: nowIso,
    });
  }

  // Resolve linked shop by explicit shopId or exact case-insensitive name match
  let matchedShop: Shop | undefined;
  if (input.shopId) {
    matchedShop = allShops.find((s) => s.id === input.shopId);
  } else if (!isWalkIn) {
    const lowerName = trimmedShop.toLowerCase();
    matchedShop = allShops.find((s) => s.name.trim().toLowerCase() === lowerName);
  }

  // Enforce Credit Risk Governance if requesting credit on a linked shop
  let previousBalanceUgx: number | undefined;
  let updatedBalanceUgx: number | undefined;
  let creditOverrideUsed = false;

  if (matchedShop) {
    const aging = computeShopAging(matchedShop, allSales, allCollections, nowIso);
    previousBalanceUgx = aging.currentBalanceUgx;
    updatedBalanceUgx = aging.currentBalanceUgx + Math.round(input.payment.creditAmount);

    if (input.payment.creditAmount > 0) {
      const gate = evaluateCreditGate({
        creditRequestedUgx: input.payment.creditAmount,
        creditSummary: aging,
      });
      if (!gate.allowed) {
        const expectedCode = (settings?.supervisorOverrideCode ?? '2026').trim();
        const provided = (input.creditOverrideCode ?? '').trim();
        if (!expectedCode || provided !== expectedCode) {
          abortCleanly();
          return {
            ok: false,
            error: `Credit blocked: ${gate.messages[0]} Pay Cash/MoMo on delivery or enter a valid supervisor override code.`,
          };
        }
        creditOverrideUsed = true;
      }
    }
  }

  const vat = computeVatBreakdown(
    totalBillUgx,
    settings?.vatEnabled !== false,
    settings?.vatRatePct ?? 18
  );
  const efris = buildPendingEfrisMeta({
    dayId: input.dayId,
    receiptNumber,
    totalBillUgx,
    companyTin: settings?.companyTin,
    vatEnabled: settings?.vatEnabled,
  });

  const sale: SaleRecord = {
    id: saleId,
    dayId: input.dayId,
    receiptNumber,
    shopId: matchedShop?.id,
    shopName: matchedShop ? matchedShop.name : shopName,
    priceTier: input.priceTier ?? matchedShop?.priceTier ?? 'wholesale',
    isWalkIn: matchedShop ? false : isWalkIn,
    paidLines: input.paidLines,
    promoBonusLines: input.promoBonusLines,
    manualBonusLines: input.manualBonusLines,
    grossSalesValueUgx,
    totalDiscountUgx,
    orderDiscountPct,
    discountOverrideUsed: discountOverrideUsed || undefined,
    discountOverrideReason: discountOverrideUsed
      ? input.discountOverrideReason?.trim() || 'Supervisor discount override'
      : undefined,
    totalBillUgx,
    netSubtotalUgx: vat.netSubtotalUgx,
    vatRatePct: vat.vatRatePct,
    vatAmountUgx: vat.vatAmountUgx,
    previousBalanceUgx,
    updatedBalanceUgx,
    creditOverrideUsed: creditOverrideUsed || undefined,
    creditOverrideReason: creditOverrideUsed
      ? input.creditOverrideReason?.trim() || 'Supervisor override'
      : undefined,
    efris,
    totalPromoValueUgx,
    totalManualBonusValueUgx,
    totalBonusValueUgx: totalPromoValueUgx + totalManualBonusValueUgx,
    payment: input.payment,
    movementIds,
    voided: false,
    note: input.note?.trim() || undefined,
    createdAt: nowIso,
  };

  await tx.objectStore('sales').put(sale);
  await tx.objectStore('syncQueue').put(makeSyncItem('sale', saleId, 'upsert', sale, nowIso));
  if (efris.status === 'pending_upload') {
    await tx
      .objectStore('syncQueue')
      .put(
        makeSyncItem(
          'efris_fiscalize',
          saleId,
          'submit',
          { saleId, localRef: efris.localRef, totalBillUgx, vatAmountUgx: vat.vatAmountUgx },
          nowIso
        )
      );
  }

  // Auto-mark shop route status for today as Sale Recorded (Green)
  if (matchedShop) {
    const visit: ShopVisit = {
      id: createId('visit'),
      dayId: input.dayId,
      shopId: matchedShop.id,
      outcome: 'sale',
      saleId,
      note: `Sale #R${String(receiptNumber).padStart(2, '0')} recorded`,
      timestamp: nowIso,
    };
    await tx.objectStore('visits').put(visit);
    await tx.objectStore('syncQueue').put(makeSyncItem('visit', visit.id, 'upsert', visit, nowIso));
  }

  await tx.done;

  const [sales, movements, visits, syncQueue] = await Promise.all([
    db.getAll('sales'),
    db.getAll('movements'),
    db.getAll('visits'),
    db.getAll('syncQueue'),
  ]);
  sales.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  movements.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  sortVisits(visits);
  sortSyncQueue(syncQueue);
  return { ok: true, sale, sales, movements, visits, syncQueue };
}

/**
 * Void a completed sale receipt and append signed VOID_REVERSAL movements for every
 * paid, promo-bonus, and manual-bonus movement belonging to it (restoring van stock).
 * Also removes the auto-logged 'sale' visit record tied to this receipt.
 */
export async function voidSaleTransaction(
  saleId: string,
  reason = 'Sale voided by salesman'
): Promise<{
  sales: SaleRecord[];
  movements: StockMovement[];
  visits: ShopVisit[];
  syncQueue: SyncQueueItem[];
}> {
  const db = await getDb();
  const tx = db.transaction(['sales', 'movements', 'visits', 'syncQueue'], 'readwrite');
  const sale = await tx.objectStore('sales').get(saleId);
  if (!sale || sale.voided) {
    await tx.done;
    const [sales, movements, visits, syncQueue] = await Promise.all([
      db.getAll('sales'),
      db.getAll('movements'),
      db.getAll('visits'),
      db.getAll('syncQueue'),
    ]);
    sales.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    movements.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    sortVisits(visits);
    sortSyncQueue(syncQueue);
    return { sales, movements, visits, syncQueue };
  }

  const nowIso = new Date().toISOString();
  const movStore = tx.objectStore('movements');
  for (const movId of sale.movementIds) {
    const orig = await movStore.get(movId);
    if (!orig) continue;
    await movStore.put({
      id: createId('mov'),
      dayId: orig.dayId,
      productId: orig.productId,
      type: 'VOID_REVERSAL',
      deltaUnits: -orig.deltaUnits,
      unitsPerCaseSnapshot: orig.unitsPerCaseSnapshot,
      cesPriceSnapshot: orig.cesPriceSnapshot,
      outPriceSnapshot: orig.outPriceSnapshot,
      valueUgx: -orig.valueUgx,
      reversesMovementId: orig.id,
      saleId: sale.id,
      note: `Voided #R${String(sale.receiptNumber).padStart(2, '0')} (${reason})`,
      timestamp: nowIso,
    });
  }

  await tx.objectStore('sales').put({
    ...sale,
    voided: true,
    voidedAt: nowIso,
    voidReason: reason,
  });
  await tx
    .objectStore('syncQueue')
    .put(makeSyncItem('void_sale', sale.id, 'void', { saleId: sale.id, reason }, nowIso));

  if (sale.shopId) {
    const shopVisits = await tx.objectStore('visits').index('by-shop').getAll(sale.shopId);
    for (const v of shopVisits) {
      if (v.saleId === sale.id) {
        await tx.objectStore('visits').delete(v.id);
      }
    }
  }

  await tx.done;

  const [sales, movements, visits, syncQueue] = await Promise.all([
    db.getAll('sales'),
    db.getAll('movements'),
    db.getAll('visits'),
    db.getAll('syncQueue'),
  ]);
  sales.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  movements.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  sortVisits(visits);
  sortSyncQueue(syncQueue);
  return { sales, movements, visits, syncQueue };
}

/* -------------------- Phase 3: Route Shops & Visits -------------------- */

export async function saveShopRecord(
  shop: Shop
): Promise<{ shops: Shop[]; syncQueue: SyncQueueItem[] }> {
  const db = await getDb();
  const nowIso = new Date().toISOString();
  const cleaned: Shop = {
    ...shop,
    name: shop.name.trim(),
    contactName: shop.contactName.trim(),
    phone: shop.phone.trim(),
    zone: shop.zone.trim(),
    notes: shop.notes.trim(),
    priceTier: shop.priceTier ?? 'wholesale',
    creditLimitUgx: Math.max(0, Math.round(shop.creditLimitUgx ?? 0)),
    openingBalanceUgx: Math.max(0, Math.round(shop.openingBalanceUgx ?? 0)),
    paymentTermsDays: Math.max(0, Math.floor(shop.paymentTermsDays ?? 7)),
    updatedAt: nowIso,
  };
  const tx = db.transaction(['shops', 'syncQueue'], 'readwrite');
  await tx.objectStore('shops').put(cleaned);
  await tx.objectStore('syncQueue').put(makeSyncItem('shop', cleaned.id, 'upsert', cleaned, nowIso));
  await tx.done;
  const [shops, syncQueue] = await Promise.all([db.getAll('shops'), db.getAll('syncQueue')]);
  return { shops: sortShops(shops), syncQueue: sortSyncQueue(syncQueue) };
}

export async function deleteShopRecord(
  shopId: string
): Promise<{ shops: Shop[]; visits: ShopVisit[] }> {
  const db = await getDb();
  const tx = db.transaction(['shops', 'visits'], 'readwrite');
  await tx.objectStore('shops').delete(shopId);
  const visitKeys = await tx.objectStore('visits').index('by-shop').getAllKeys(shopId);
  for (const key of visitKeys) {
    await tx.objectStore('visits').delete(key);
  }
  await tx.done;
  const [shops, visits] = await Promise.all([db.getAll('shops'), db.getAll('visits')]);
  return { shops: sortShops(shops), visits: sortVisits(visits) };
}

export async function reorderShopRecord(
  shopId: string,
  direction: 'up' | 'down'
): Promise<Shop[]> {
  const db = await getDb();
  const shops = sortShops(await db.getAll('shops'));
  const idx = shops.findIndex((s) => s.id === shopId);
  const swapIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (idx === -1 || swapIdx < 0 || swapIdx >= shops.length) return shops;

  const nowIso = new Date().toISOString();
  const reordered = [...shops];
  const [moved] = reordered.splice(idx, 1);
  reordered.splice(swapIdx, 0, moved);

  const tx = db.transaction('shops', 'readwrite');
  for (let i = 0; i < reordered.length; i += 1) {
    await tx.store.put({
      ...reordered[i],
      routeOrder: i + 1,
      updatedAt: nowIso,
    });
  }
  await tx.done;
  return sortShops(await db.getAll('shops'));
}

export async function logShopNoSaleVisit(params: {
  dayId: string;
  shopId: string;
  reason: NoSaleReason;
  note?: string;
}): Promise<{ visits: ShopVisit[]; syncQueue: SyncQueueItem[] }> {
  const db = await getDb();
  const nowIso = new Date().toISOString();
  const visit: ShopVisit = {
    id: createId('visit'),
    dayId: params.dayId,
    shopId: params.shopId,
    outcome: 'no_sale',
    noSaleReason: params.reason,
    note: params.note?.trim() || undefined,
    timestamp: nowIso,
  };
  const tx = db.transaction(['visits', 'syncQueue'], 'readwrite');
  await tx.objectStore('visits').put(visit);
  await tx.objectStore('syncQueue').put(makeSyncItem('visit', visit.id, 'upsert', visit, nowIso));
  await tx.done;
  const [visits, syncQueue] = await Promise.all([db.getAll('visits'), db.getAll('syncQueue')]);
  return { visits: sortVisits(visits), syncQueue: sortSyncQueue(syncQueue) };
}

/* -------------------- Phase 4: Payment Collections & Background Sync -------------------- */

export async function recordPaymentCollection(params: {
  dayId: string;
  shop: Shop;
  amountUgx: number;
  method: 'cash' | 'momo';
  reference?: string;
  note?: string;
}): Promise<{
  payment: PaymentCollection;
  payments: PaymentCollection[];
  syncQueue: SyncQueueItem[];
}> {
  const amount = Math.max(0, Math.round(params.amountUgx));
  if (amount <= 0) {
    throw new Error('Payment amount must be greater than 0 UGX.');
  }
  const db = await getDb();
  const tx = db.transaction(['sales', 'paymentCollections', 'syncQueue'], 'readwrite');
  const [allSales, allPayments] = await Promise.all([
    tx.objectStore('sales').getAll(),
    tx.objectStore('paymentCollections').getAll(),
  ]);
  const nowIso = new Date().toISOString();
  const aging = computeShopAging(params.shop, allSales, allPayments, nowIso);
  const maxNum = allPayments
    .filter((p) => p.dayId === params.dayId)
    .reduce((max, p) => Math.max(max, p.receiptNumber), 0);

  const payment: PaymentCollection = {
    id: createId('pmt'),
    dayId: params.dayId,
    receiptNumber: maxNum + 1,
    shopId: params.shop.id,
    shopName: params.shop.name,
    amountUgx: amount,
    method: params.method,
    reference: params.reference?.trim() || undefined,
    note: params.note?.trim() || undefined,
    previousBalanceUgx: aging.currentBalanceUgx,
    updatedBalanceUgx: Math.max(0, aging.currentBalanceUgx - amount),
    voided: false,
    createdAt: nowIso,
  };

  await tx.objectStore('paymentCollections').put(payment);
  await tx
    .objectStore('syncQueue')
    .put(makeSyncItem('payment_collection', payment.id, 'upsert', payment, nowIso));
  await tx.done;

  const [payments, syncQueue] = await Promise.all([
    db.getAll('paymentCollections'),
    db.getAll('syncQueue'),
  ]);
  return {
    payment,
    payments: sortPayments(payments),
    syncQueue: sortSyncQueue(syncQueue),
  };
}

export async function executeSyncWorker(endpointUrl?: string): Promise<{
  outcome: SyncBatchOutcome;
  syncQueue: SyncQueueItem[];
}> {
  const db = await getDb();
  const items = sortSyncQueue(await db.getAll('syncQueue'));
  const outcome = await runSyncBatch({ items, endpointUrl });
  const nowIso = new Date().toISOString();

  if (
    outcome.syncedIds.length > 0 ||
    outcome.failed.length > 0 ||
    outcome.conflicts.length > 0
  ) {
    const tx = db.transaction('syncQueue', 'readwrite');
    for (const id of outcome.syncedIds) {
      const existing = await tx.store.get(id);
      if (existing) {
        await tx.store.put({
          ...existing,
          status: 'synced',
          attempts: existing.attempts + 1,
          lastAttemptAt: nowIso,
          lastError: undefined,
          syncedAt: nowIso,
        });
      }
    }
    for (const fail of outcome.failed) {
      const existing = await tx.store.get(fail.id);
      if (existing) {
        await tx.store.put({
          ...existing,
          status: 'failed',
          attempts: existing.attempts + 1,
          lastAttemptAt: nowIso,
          lastError: fail.error,
        });
      }
    }
    for (const c of outcome.conflicts) {
      const existing = await tx.store.get(c.id);
      if (existing) {
        await tx.store.put({
          ...existing,
          status: 'conflict',
          attempts: existing.attempts + 1,
          lastAttemptAt: nowIso,
          conflictNote: c.note,
        });
      }
    }
    await tx.done;
  }

  return { outcome, syncQueue: sortSyncQueue(await db.getAll('syncQueue')) };
}

export async function resolveSyncQueueItem(
  id: string,
  resolution: 'retry_local' | 'mark_synced'
): Promise<SyncQueueItem[]> {
  const db = await getDb();
  const item = await db.get('syncQueue', id);
  if (item) {
    await db.put('syncQueue', {
      ...item,
      status: resolution === 'retry_local' ? 'pending' : 'synced',
      conflictNote: undefined,
      lastError: undefined,
      syncedAt: resolution === 'mark_synced' ? new Date().toISOString() : undefined,
    });
  }
  return sortSyncQueue(await db.getAll('syncQueue'));
}

export async function clearSyncedQueueItems(): Promise<SyncQueueItem[]> {
  const db = await getDb();
  const tx = db.transaction('syncQueue', 'readwrite');
  const keys = await tx.store.index('by-status').getAllKeys('synced');
  for (const key of keys) {
    await tx.store.delete(key);
  }
  await tx.done;
  return sortSyncQueue(await db.getAll('syncQueue'));
}

export async function clearTodayShopVisits(dayId: string, shopId: string): Promise<ShopVisit[]> {
  const db = await getDb();
  const tx = db.transaction('visits', 'readwrite');
  const rows = await tx.store.index('by-shop').getAll(shopId);
  for (const r of rows) {
    if (r.dayId === dayId) {
      await tx.store.delete(r.id);
    }
  }
  await tx.done;
  return sortVisits(await db.getAll('visits'));
}

/* -------------------- Phase 2: End-of-Day Audit -------------------- */

export async function saveDayAuditPhysicalCount(
  dayId: string,
  productId: string,
  totalUnits: number | null
): Promise<DayAuditRecord[]> {
  const db = await getDb();
  const nowIso = new Date().toISOString();
  const existing: DayAuditRecord = (await db.get('audits', dayId)) ?? {
    dayId,
    physicalCounts: {},
    actualCashInHand: null,
    updatedAt: nowIso,
  };
  const nextCounts = { ...existing.physicalCounts };
  if (totalUnits === null) {
    delete nextCounts[productId];
  } else {
    nextCounts[productId] = {
      productId,
      totalUnits: Math.max(0, Math.floor(totalUnits)),
      updatedAt: nowIso,
    };
  }
  await db.put('audits', {
    ...existing,
    physicalCounts: nextCounts,
    updatedAt: nowIso,
  });
  return db.getAll('audits');
}

export async function saveDayAuditCash(
  dayId: string,
  actualCashInHand: number | null,
  cashDenominations?: Record<string, number>
): Promise<DayAuditRecord[]> {
  const db = await getDb();
  const nowIso = new Date().toISOString();
  const existing: DayAuditRecord = (await db.get('audits', dayId)) ?? {
    dayId,
    physicalCounts: {},
    actualCashInHand: null,
    updatedAt: nowIso,
  };
  await db.put('audits', {
    ...existing,
    actualCashInHand:
      actualCashInHand === null
        ? null
        : Math.max(0, Math.round(Number.isFinite(actualCashInHand) ? actualCashInHand : 0)),
    cashDenominations:
      cashDenominations !== undefined ? cashDenominations : existing.cashDenominations,
    updatedAt: nowIso,
  });
  return db.getAll('audits');
}

/* -------------------- Phase 5: Field Expenses & Mid-Route Bank/Depot Deposits -------------------- */

export async function recordFieldExpense(params: {
  dayId: string;
  category: FieldExpenseCategory;
  amountUgx: number;
  description: string;
  reference?: string;
  receiptPhotoDataUrl?: string;
}): Promise<{
  expense: FieldExpense;
  expenses: FieldExpense[];
  syncQueue: SyncQueueItem[];
}> {
  const amount = Math.max(0, Math.round(params.amountUgx));
  if (amount <= 0) {
    throw new Error('Expense amount must be greater than 0 UGX.');
  }
  const db = await getDb();
  const settings = await db.get('settings', 'primary');
  const threshold = Math.max(0, Math.round(settings?.expenseApprovalThresholdUgx ?? 50000));
  const autoApproved = threshold > 0 && amount <= threshold;
  const nowIso = new Date().toISOString();

  const expense: FieldExpense = {
    id: createId('exp'),
    dayId: params.dayId,
    category: params.category,
    amountUgx: amount,
    description: params.description.trim(),
    reference: params.reference?.trim() || undefined,
    receiptPhotoDataUrl: params.receiptPhotoDataUrl || undefined,
    approvalStatus: autoApproved ? 'approved' : 'pending_manager',
    autoApproved,
    approvedBy: autoApproved ? 'auto' : undefined,
    approvedAt: autoApproved ? nowIso : undefined,
    voided: false,
    createdAt: nowIso,
  };

  const tx = db.transaction(['expenses', 'syncQueue'], 'readwrite');
  await tx.objectStore('expenses').put(expense);
  await tx
    .objectStore('syncQueue')
    .put(makeSyncItem('field_expense', expense.id, 'upsert', expense, nowIso));
  await tx.done;

  const [expenses, syncQueue] = await Promise.all([db.getAll('expenses'), db.getAll('syncQueue')]);
  return {
    expense,
    expenses: sortExpenses(expenses),
    syncQueue: sortSyncQueue(syncQueue),
  };
}

export async function approveFieldExpenseWithPin(
  expenseId: string,
  pin: string
): Promise<{ ok: true; expenses: FieldExpense[]; syncQueue: SyncQueueItem[] } | { ok: false; error: string }> {
  const db = await getDb();
  const settings = await db.get('settings', 'primary');
  const expected = (settings?.supervisorOverrideCode ?? '2026').trim();
  if (!expected || pin.trim() !== expected) {
    return { ok: false, error: 'Invalid Supervisor PIN.' };
  }
  const existing = await db.get('expenses', expenseId);
  if (!existing) {
    return { ok: false, error: 'Expense record not found.' };
  }
  const nowIso = new Date().toISOString();
  const updated: FieldExpense = {
    ...existing,
    approvalStatus: 'approved',
    approvedBy: 'supervisor_pin',
    approvedAt: nowIso,
  };
  const tx = db.transaction(['expenses', 'syncQueue'], 'readwrite');
  await tx.objectStore('expenses').put(updated);
  await tx
    .objectStore('syncQueue')
    .put(makeSyncItem('field_expense', updated.id, 'upsert', updated, nowIso));
  await tx.done;

  const [expenses, syncQueue] = await Promise.all([db.getAll('expenses'), db.getAll('syncQueue')]);
  return { ok: true, expenses: sortExpenses(expenses), syncQueue: sortSyncQueue(syncQueue) };
}

export async function voidFieldExpense(expenseId: string): Promise<FieldExpense[]> {
  const db = await getDb();
  const existing = await db.get('expenses', expenseId);
  if (existing) {
    await db.put('expenses', {
      ...existing,
      voided: true,
      voidedAt: new Date().toISOString(),
    });
  }
  return sortExpenses(await db.getAll('expenses'));
}

export async function recordCashDeposit(params: {
  dayId: string;
  channelName: string;
  referenceId: string;
  amountUgx: number;
  timestamp?: string;
  note?: string;
}): Promise<{
  deposit: CashDeposit;
  deposits: CashDeposit[];
  syncQueue: SyncQueueItem[];
}> {
  const amount = Math.max(0, Math.round(params.amountUgx));
  if (amount <= 0) {
    throw new Error('Deposit amount must be greater than 0 UGX.');
  }
  if (!params.channelName.trim() || !params.referenceId.trim()) {
    throw new Error('Bank / channel name and deposit slip reference ID are required.');
  }
  const db = await getDb();
  const nowIso = new Date().toISOString();
  const deposit: CashDeposit = {
    id: createId('dep'),
    dayId: params.dayId,
    channelName: params.channelName.trim(),
    referenceId: params.referenceId.trim(),
    amountUgx: amount,
    timestamp: params.timestamp || nowIso,
    verificationStatus: 'pending_verification',
    note: params.note?.trim() || undefined,
    voided: false,
    createdAt: nowIso,
  };

  const tx = db.transaction(['deposits', 'syncQueue'], 'readwrite');
  await tx.objectStore('deposits').put(deposit);
  await tx
    .objectStore('syncQueue')
    .put(makeSyncItem('cash_deposit', deposit.id, 'upsert', deposit, nowIso));
  await tx.done;

  const [deposits, syncQueue] = await Promise.all([db.getAll('deposits'), db.getAll('syncQueue')]);
  return {
    deposit,
    deposits: sortDeposits(deposits),
    syncQueue: sortSyncQueue(syncQueue),
  };
}

export async function toggleDepositVerificationWithPin(
  depositId: string,
  nextStatus: 'pending_verification' | 'verified',
  pin: string
): Promise<{ ok: true; deposits: CashDeposit[]; syncQueue: SyncQueueItem[] } | { ok: false; error: string }> {
  const db = await getDb();
  const settings = await db.get('settings', 'primary');
  const expected = (settings?.supervisorOverrideCode ?? '2026').trim();
  if (!expected || pin.trim() !== expected) {
    return { ok: false, error: 'Invalid Supervisor PIN.' };
  }
  const existing = await db.get('deposits', depositId);
  if (!existing) {
    return { ok: false, error: 'Deposit record not found.' };
  }
  const nowIso = new Date().toISOString();
  const updated: CashDeposit = {
    ...existing,
    verificationStatus: nextStatus,
    verifiedAt: nextStatus === 'verified' ? nowIso : undefined,
    verifiedBy: nextStatus === 'verified' ? 'supervisor_pin' : undefined,
  };
  const tx = db.transaction(['deposits', 'syncQueue'], 'readwrite');
  await tx.objectStore('deposits').put(updated);
  await tx
    .objectStore('syncQueue')
    .put(makeSyncItem('cash_deposit', updated.id, 'upsert', updated, nowIso));
  await tx.done;

  const [deposits, syncQueue] = await Promise.all([db.getAll('deposits'), db.getAll('syncQueue')]);
  return { ok: true, deposits: sortDeposits(deposits), syncQueue: sortSyncQueue(syncQueue) };
}

export async function voidCashDeposit(depositId: string): Promise<CashDeposit[]> {
  const db = await getDb();
  const existing = await db.get('deposits', depositId);
  if (existing) {
    await db.put('deposits', {
      ...existing,
      voided: true,
      voidedAt: new Date().toISOString(),
    });
  }
  return sortDeposits(await db.getAll('deposits'));
}

/* -------------------- Phase 6: Customer Returns & Section Stock Offload -------------------- */

export async function recordCustomerReturn(params: {
  dayId: string;
  product: Product;
  totalUnits: number;
  note?: string;
}): Promise<
  | { ok: true; movements: StockMovement[]; syncQueue: SyncQueueItem[] }
  | { ok: false; error: string }
> {
  const units = Math.max(0, Math.round(params.totalUnits));
  if (units <= 0) {
    return { ok: false, error: 'Enter a return quantity greater than 0.' };
  }
  const db = await getDb();
  const day = await db.get('days', params.dayId);
  if (day?.status === 'closed') {
    return { ok: false, error: 'Section is already Closed & Reconciled.' };
  }

  const nowIso = new Date().toISOString();
  const movement: StockMovement = {
    id: createId('mov'),
    dayId: params.dayId,
    productId: params.product.id,
    type: 'CUSTOMER_RETURN',
    deltaUnits: units,
    unitsPerCaseSnapshot: params.product.unitsPerCase,
    cesPriceSnapshot: params.product.cesPrice,
    outPriceSnapshot: params.product.outPrice,
    valueUgx: calculateStockValue(units, params.product),
    note: params.note?.trim() || 'Customer return collected on route',
    timestamp: nowIso,
  };

  const tx = db.transaction(['movements', 'syncQueue'], 'readwrite');
  await tx.objectStore('movements').put(movement);
  await tx
    .objectStore('syncQueue')
    .put(makeSyncItem('customer_return', movement.id, 'upsert', movement, nowIso));
  await tx.done;

  const [movements, syncQueue] = await Promise.all([db.getAll('movements'), db.getAll('syncQueue')]);
  movements.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return { ok: true, movements, syncQueue: sortSyncQueue(syncQueue) };
}

export interface FinalizeSectionOffloadInput {
  dayId: string;
  lines: SectionOffloadLine[];
  empties: EmptiesReconciliation;
  note?: string;
}

/**
 * Save or update the active section's Stock Offload & Returns record.
 * - No Depot Storekeeper Sign-Off / PIN / Signature required.
 * - Does NOT zero out active van stock or lock/reset the section day.
 * - Idempotent: re-saving cleanly replaces the previous offload delta for the same day
 *   so Main Depot sellable stock and the Damaged/Quarantine log are never double-counted.
 */
export async function finalizeSectionOffload(
  input: FinalizeSectionOffloadInput
): Promise<
  | {
      ok: true;
      offload: SectionOffloadRecord;
      offloads: SectionOffloadRecord[];
      damagedStockLog: DamagedStockEntry[];
      products: Product[];
      days: RouteDay[];
      movements: StockMovement[];
      syncQueue: SyncQueueItem[];
    }
  | { ok: false; error: string }
> {
  for (const line of input.lines) {
    if (line.damagedUnits > 0 && !(line.damageReason ?? '').trim()) {
      return {
        ok: false,
        error: `Damage reason note is required for ${line.productName} (${line.damagedUnits} damaged units).`,
      };
    }
  }

  const db = await getDb();
  const tx = db.transaction(
    ['days', 'products', 'movements', 'offloads', 'damagedStockLog', 'syncQueue'],
    'readwrite'
  );

  const [dayRecord, allProducts, existingOffloads, existingDayDamaged] = await Promise.all([
    tx.objectStore('days').get(input.dayId),
    tx.objectStore('products').getAll(),
    tx.objectStore('offloads').index('by-day').getAll(input.dayId),
    tx.objectStore('damagedStockLog').index('by-day').getAll(input.dayId),
  ]);

  const nowIso = new Date().toISOString();
  const productById = new Map(allProducts.map((p) => [p.id, p]));

  // Reverse any previous Good offload delta for this day so re-saving stays exact
  const prevOffload = existingOffloads[0] ?? null;
  if (prevOffload) {
    for (const prevLine of prevOffload.lines) {
      if (prevLine.goodUnits > 0) {
        const product = productById.get(prevLine.productId);
        if (product) {
          const reverted: Product = {
            ...product,
            depotSellableUnits: Math.max(0, (product.depotSellableUnits ?? 0) - prevLine.goodUnits),
            updatedAt: nowIso,
          };
          await tx.objectStore('products').put(reverted);
          productById.set(product.id, reverted);
        }
      }
    }
    await tx.objectStore('offloads').delete(prevOffload.id);
  }

  // Replace previous Damaged/Quarantine log entries for this day
  for (const oldDmg of existingDayDamaged) {
    await tx.objectStore('damagedStockLog').delete(oldDmg.id);
  }

  const offloadId = prevOffload?.id ?? createId('off');
  const slipNumber = prevOffload?.slipNumber ?? 1;

  // 1. Add Good / Resellable Qty to Main Depot sellable inventory
  // 2. Route Damaged / Expired Qty to separate Damaged / Quarantine Stock Log
  let totalExpectedUnits = 0;
  let totalGoodUnits = 0;
  let totalDamagedUnits = 0;
  let totalShortageUnits = 0;
  let totalOverageUnits = 0;
  let totalGoodValueUgx = 0;
  let totalDamagedValueUgx = 0;
  let totalShortageValueUgx = 0;
  let totalOverageValueUgx = 0;

  for (const line of input.lines) {
    totalExpectedUnits += line.expectedOffloadUnits;
    totalGoodUnits += line.goodUnits;
    totalDamagedUnits += line.damagedUnits;
    totalGoodValueUgx += line.goodValueUgx;
    totalDamagedValueUgx += line.damagedValueUgx;
    if (line.varianceUnits < 0) {
      totalShortageUnits += Math.abs(line.varianceUnits);
      totalShortageValueUgx += line.shortageValueUgx;
    } else if (line.varianceUnits > 0) {
      totalOverageUnits += line.varianceUnits;
      totalOverageValueUgx += line.overageValueUgx;
    }

    const product = productById.get(line.productId);
    if (product && line.goodUnits > 0) {
      const updatedProd: Product = {
        ...product,
        depotSellableUnits: (product.depotSellableUnits ?? 0) + line.goodUnits,
        updatedAt: nowIso,
      };
      await tx.objectStore('products').put(updatedProd);
      productById.set(product.id, updatedProd);
    }

    if (line.damagedUnits > 0) {
      const dmgEntry: DamagedStockEntry = {
        id: createId('dmg'),
        dayId: input.dayId,
        offloadId,
        productId: line.productId,
        productCode: line.productCode,
        productName: line.productName,
        unitsPerCaseSnapshot: line.unitsPerCaseSnapshot,
        cesPriceSnapshot: line.cesPriceSnapshot,
        outPriceSnapshot: line.outPriceSnapshot,
        damagedUnits: line.damagedUnits,
        valueUgx: line.damagedValueUgx,
        reason: (line.damageReason ?? 'Damaged').trim(),
        createdAt: nowIso,
      };
      await tx.objectStore('damagedStockLog').put(dmgEntry);
    }
  }

  const offload: SectionOffloadRecord = {
    id: offloadId,
    dayId: input.dayId,
    slipNumber,
    status: 'recorded',
    lines: input.lines,
    empties: input.empties,
    totalExpectedUnits,
    totalGoodUnits,
    totalDamagedUnits,
    totalShortageUnits,
    totalOverageUnits,
    totalGoodValueUgx,
    totalDamagedValueUgx,
    totalShortageValueUgx,
    totalOverageValueUgx,
    note: input.note?.trim() || undefined,
    movementIds: [],
    createdAt: nowIso,
  };

  await tx.objectStore('offloads').put(offload);

  // Keep existing section status (do NOT lock/reset the section day)
  const updatedDay: RouteDay = {
    ...(dayRecord ?? {
      id: input.dayId,
      status: 'draft' as const,
      createdAt: nowIso,
    }),
    offloadId,
    updatedAt: nowIso,
  };
  await tx.objectStore('days').put(updatedDay);

  await tx
    .objectStore('syncQueue')
    .put(makeSyncItem('section_offload', offload.id, 'upsert', offload, nowIso));

  await tx.done;

  const [offloads, damagedStockLog, products, days, movements, syncQueue] = await Promise.all([
    db.getAll('offloads'),
    db.getAll('damagedStockLog'),
    db.getAll('products'),
    db.getAll('days'),
    db.getAll('movements'),
    db.getAll('syncQueue'),
  ]);
  products.sort((a, b) => a.code - b.code);
  days.sort((a, b) => b.id.localeCompare(a.id));
  movements.sort((a, b) => b.timestamp.localeCompare(a.timestamp));

  return {
    ok: true,
    offload,
    offloads: sortOffloads(offloads),
    damagedStockLog: sortDamagedLog(damagedStockLog),
    products,
    days,
    movements,
    syncQueue: sortSyncQueue(syncQueue),
  };
}

/* -------------------- Settings, Days, Reset & Backup -------------------- */

export async function updateSettingsRecord(
  patch: Partial<Omit<AppSettings, 'id'>>
): Promise<AppSettings> {
  const db = await getDb();
  const current = await db.get('settings', 'primary');
  const nowIso = new Date().toISOString();
  const next: AppSettings = {
    id: 'primary',
    salesmanName: current?.salesmanName ?? '',
    depotName: current?.depotName ?? 'Harris International Uganda',
    routeLabel: current?.routeLabel ?? 'Route 01',
    activeDayId: current?.activeDayId ?? getLocalDateId(),
    catalogVersion: current?.catalogVersion ?? DEFAULT_CATALOG_VERSION,
    promosSeeded: current?.promosSeeded ?? true,
    companyTin: current?.companyTin ?? '',
    vatEnabled: current?.vatEnabled ?? true,
    vatRatePct: current?.vatRatePct ?? 18,
    supervisorOverrideCode: current?.supervisorOverrideCode ?? '2026',
    syncEndpointUrl: current?.syncEndpointUrl ?? '',
    googleMapsApiKey: current?.googleMapsApiKey ?? '',
    printerPaperWidth: current?.printerPaperWidth ?? '58mm',
    expenseApprovalThresholdUgx: current?.expenseApprovalThresholdUgx ?? 50000,
    maxDiscountPct: current?.maxDiscountPct ?? 5,
    storekeeperApprovalPin: current?.storekeeperApprovalPin ?? '2026',
    ...patch,
    updatedAt: nowIso,
  };
  await db.put('settings', next);
  return next;
}

export async function switchOrCreateRouteDay(
  dayId: string
): Promise<{ days: RouteDay[]; settings: AppSettings }> {
  const db = await getDb();
  const nowIso = new Date().toISOString();
  const existing = await db.get('days', dayId);
  if (!existing) {
    await db.put('days', {
      id: dayId,
      status: 'draft',
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  }
  const settings = await updateSettingsRecord({ activeDayId: dayId });
  const days = await db.getAll('days');
  days.sort((a, b) => b.id.localeCompare(a.id));
  return { days, settings };
}

export async function clearDayMovements(dayId: string): Promise<{
  days: RouteDay[];
  movements: StockMovement[];
  sales: SaleRecord[];
  audits: DayAuditRecord[];
  visits: ShopVisit[];
  expenses: FieldExpense[];
  deposits: CashDeposit[];
  offloads: SectionOffloadRecord[];
  damagedStockLog: DamagedStockEntry[];
}> {
  const db = await getDb();
  const tx = db.transaction(
    [
      'days',
      'movements',
      'sales',
      'audits',
      'visits',
      'expenses',
      'deposits',
      'offloads',
      'damagedStockLog',
    ],
    'readwrite'
  );

  const movKeys = await tx.objectStore('movements').index('by-day').getAllKeys(dayId);
  for (const key of movKeys) {
    await tx.objectStore('movements').delete(key);
  }
  const saleKeys = await tx.objectStore('sales').index('by-day').getAllKeys(dayId);
  for (const key of saleKeys) {
    await tx.objectStore('sales').delete(key);
  }
  const visitKeys = await tx.objectStore('visits').index('by-day').getAllKeys(dayId);
  for (const key of visitKeys) {
    await tx.objectStore('visits').delete(key);
  }
  const expKeys = await tx.objectStore('expenses').index('by-day').getAllKeys(dayId);
  for (const key of expKeys) {
    await tx.objectStore('expenses').delete(key);
  }
  const depKeys = await tx.objectStore('deposits').index('by-day').getAllKeys(dayId);
  for (const key of depKeys) {
    await tx.objectStore('deposits').delete(key);
  }
  const offKeys = await tx.objectStore('offloads').index('by-day').getAllKeys(dayId);
  for (const key of offKeys) {
    await tx.objectStore('offloads').delete(key);
  }
  const dmgKeys = await tx.objectStore('damagedStockLog').index('by-day').getAllKeys(dayId);
  for (const key of dmgKeys) {
    await tx.objectStore('damagedStockLog').delete(key);
  }
  await tx.objectStore('audits').delete(dayId);

  const existingDay = await tx.objectStore('days').get(dayId);
  if (existingDay) {
    await tx.objectStore('days').put({
      ...existingDay,
      status: 'draft',
      lockedAt: undefined,
      closedAt: undefined,
      offloadId: undefined,
      updatedAt: new Date().toISOString(),
    });
  }
  await tx.done;

  const [days, movements, sales, audits, visits, expenses, deposits, offloads, damagedStockLog] =
    await Promise.all([
      db.getAll('days'),
      db.getAll('movements'),
      db.getAll('sales'),
      db.getAll('audits'),
      db.getAll('visits'),
      db.getAll('expenses'),
      db.getAll('deposits'),
      db.getAll('offloads'),
      db.getAll('damagedStockLog'),
    ]);
  days.sort((a, b) => b.id.localeCompare(a.id));
  movements.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  sales.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return {
    days,
    movements,
    sales,
    audits,
    visits: sortVisits(visits),
    expenses: sortExpenses(expenses),
    deposits: sortDeposits(deposits),
    offloads: sortOffloads(offloads),
    damagedStockLog: sortDamagedLog(damagedStockLog),
  };
}

export async function restoreDefaultCatalogOnly(): Promise<Product[]> {
  const db = await getDb();
  const nowIso = new Date().toISOString();
  const defaults = buildDefaultCatalog(nowIso);
  const tx = db.transaction('products', 'readwrite');
  for (const p of defaults) {
    await tx.store.put(p);
  }
  await tx.done;
  const products = await db.getAll('products');
  products.sort((a, b) => a.code - b.code);
  return products;
}

export async function importBackupPayload(payload: BackupPayload): Promise<HydratedState> {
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
  for (const p of payload.products) await tx.objectStore('products').put(p);
  for (const d of payload.days) await tx.objectStore('days').put(d);
  for (const m of payload.movements) await tx.objectStore('movements').put(m);
  if (payload.promotions) {
    for (const pr of payload.promotions) await tx.objectStore('promotions').put(pr);
  }
  if (payload.sales) {
    for (const s of payload.sales) await tx.objectStore('sales').put(s);
  }
  if (payload.audits) {
    for (const a of payload.audits) await tx.objectStore('audits').put(a);
  }
  if (payload.shops) {
    for (const sh of payload.shops) await tx.objectStore('shops').put(sh);
  }
  if (payload.visits) {
    for (const v of payload.visits) await tx.objectStore('visits').put(v);
  }
  if (payload.payments) {
    for (const pm of payload.payments) await tx.objectStore('paymentCollections').put(pm);
  }
  if (payload.expenses) {
    for (const ex of payload.expenses) await tx.objectStore('expenses').put(ex);
  }
  if (payload.deposits) {
    for (const dp of payload.deposits) await tx.objectStore('deposits').put(dp);
  }
  if (payload.offloads) {
    for (const ofl of payload.offloads) await tx.objectStore('offloads').put(ofl);
  }
  if (payload.damagedStockLog) {
    for (const dm of payload.damagedStockLog) await tx.objectStore('damagedStockLog').put(dm);
  }
  if (payload.syncQueue) {
    for (const sq of payload.syncQueue) await tx.objectStore('syncQueue').put(sq);
  }
  await tx.objectStore('settings').put(payload.settings);
  await tx.done;

  return hydrateDatabase();
}
