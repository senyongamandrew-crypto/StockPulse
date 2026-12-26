import { CATEGORIES } from '../types/domain';
import type {
  AppSettings,
  BackupPayload,
  CashDeposit,
  DamagedStockEntry,
  DayAuditRecord,
  FieldExpense,
  PaymentCollection,
  Product,
  ProductCategory,
  Promotion,
  RouteDay,
  SaleRecord,
  SectionOffloadRecord,
  Shop,
  ShopVisit,
  StockMovement,
  SyncQueueItem,
} from '../types/domain';
import { normalizeBarcode, normalizePackBarcodes } from './barcodes';
import { escapeCsvCell } from './format';
import { formatCasesAndOut, fromBaseUnits } from './units';
import type { RouteDaySummary } from './ledger';

const VALID_CATEGORIES = new Set<string>(CATEGORIES);
const VALID_DAY_STATUSES = new Set<string>(['draft', 'locked', 'closed']);
const VALID_MOVEMENT_TYPES = new Set<string>([
  'OPENING_LOAD',
  'DEPOT_RESTOCK',
  'SALE_PAID',
  'PROMO_FREE',
  'CUSTOMER_BONUS',
  'CUSTOMER_RETURN',
  'DAMAGE_RETURN',
  'OFFLOAD_ZERO_OUT',
  'CATALOG_REINDEX',
  'VOID_REVERSAL',
]);
const VALID_PROMO_TYPES = new Set<string>(['same_item_case', 'mixed_unit', 'cross_product']);

export function buildBackupPayload(
  products: Product[],
  days: RouteDay[],
  movements: StockMovement[],
  settings: AppSettings,
  extras?: {
    promotions?: Promotion[];
    sales?: SaleRecord[];
    audits?: DayAuditRecord[];
    shops?: Shop[];
    visits?: ShopVisit[];
    payments?: PaymentCollection[];
    expenses?: FieldExpense[];
    deposits?: CashDeposit[];
    offloads?: SectionOffloadRecord[];
    damagedStockLog?: DamagedStockEntry[];
    syncQueue?: SyncQueueItem[];
  }
): BackupPayload {
  return {
    app: 'StockPulse',
    schemaVersion: 6,
    exportedAt: new Date().toISOString(),
    products,
    days,
    movements,
    promotions: extras?.promotions ?? [],
    sales: extras?.sales ?? [],
    audits: extras?.audits ?? [],
    shops: extras?.shops ?? [],
    visits: extras?.visits ?? [],
    payments: extras?.payments ?? [],
    expenses: extras?.expenses ?? [],
    deposits: extras?.deposits ?? [],
    offloads: extras?.offloads ?? [],
    damagedStockLog: extras?.damagedStockLog ?? [],
    syncQueue: extras?.syncQueue ?? [],
    settings,
  };
}

export function validateBackupJson(
  rawText: string
): { ok: true; data: BackupPayload } | { ok: false; error: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'The selected file is not valid JSON.' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, error: 'Backup file structure is invalid.' };
  }

  const obj = parsed as Record<string, unknown>;
  if (
    obj.app !== 'StockPulse' ||
    (obj.schemaVersion !== 1 &&
      obj.schemaVersion !== 2 &&
      obj.schemaVersion !== 3 &&
      obj.schemaVersion !== 4 &&
      obj.schemaVersion !== 5 &&
      obj.schemaVersion !== 6)
  ) {
    return { ok: false, error: 'This file is not a supported StockPulse backup (v1–v6).' };
  }

  if (!Array.isArray(obj.products) || !Array.isArray(obj.days) || !Array.isArray(obj.movements)) {
    return { ok: false, error: 'Backup is missing products, days, or movements arrays.' };
  }

  if (obj.products.length === 0) {
    return { ok: false, error: 'Backup contains zero products.' };
  }

  for (const p of obj.products) {
    if (!p || typeof p !== 'object') return { ok: false, error: 'Invalid product entry in backup.' };
    const prod = p as Record<string, unknown>;
    if (
      typeof prod.id !== 'string' ||
      typeof prod.code !== 'number' ||
      typeof prod.name !== 'string' ||
      prod.name.trim().length === 0 ||
      !VALID_CATEGORIES.has(String(prod.category)) ||
      typeof prod.cesPrice !== 'number' ||
      !Number.isFinite(prod.cesPrice) ||
      prod.cesPrice < 0 ||
      typeof prod.outPrice !== 'number' ||
      !Number.isFinite(prod.outPrice) ||
      prod.outPrice < 0 ||
      typeof prod.unitsPerCase !== 'number' ||
      !Number.isFinite(prod.unitsPerCase) ||
      prod.unitsPerCase < 1
    ) {
      return {
        ok: false,
        error: `Invalid product record detected: ${String(prod.name ?? prod.id ?? 'unknown')}.`,
      };
    }
    if (prod.barcode !== undefined && typeof prod.barcode !== 'string') {
      return {
        ok: false,
        error: `Invalid barcode on product: ${String(prod.name ?? prod.id ?? 'unknown')}.`,
      };
    }
    if (prod.packBarcodes !== undefined) {
      if (!Array.isArray(prod.packBarcodes)) {
        return {
          ok: false,
          error: `Invalid pack barcodes on product: ${String(prod.name ?? prod.id ?? 'unknown')}.`,
        };
      }
      for (const pack of prod.packBarcodes) {
        const entry = pack as Record<string, unknown>;
        if (
          !entry ||
          typeof entry !== 'object' ||
          typeof entry.barcode !== 'string' ||
          entry.barcode.trim().length === 0 ||
          typeof entry.units !== 'number' ||
          !Number.isFinite(entry.units) ||
          entry.units < 1 ||
          (entry.label !== undefined && typeof entry.label !== 'string')
        ) {
          return {
            ok: false,
            error: `Invalid pack barcode on product: ${String(prod.name ?? prod.id ?? 'unknown')}.`,
          };
        }
      }
    }
  }

  for (const d of obj.days) {
    if (!d || typeof d !== 'object') return { ok: false, error: 'Invalid route day entry in backup.' };
    const day = d as Record<string, unknown>;
    if (typeof day.id !== 'string' || !VALID_DAY_STATUSES.has(String(day.status))) {
      return { ok: false, error: 'Backup contains an invalid route day status.' };
    }
  }

  for (const m of obj.movements) {
    if (!m || typeof m !== 'object') return { ok: false, error: 'Invalid movement record in backup.' };
    const mov = m as Record<string, unknown>;
    if (
      typeof mov.id !== 'string' ||
      typeof mov.dayId !== 'string' ||
      typeof mov.productId !== 'string' ||
      !VALID_MOVEMENT_TYPES.has(String(mov.type)) ||
      typeof mov.deltaUnits !== 'number' ||
      !Number.isFinite(mov.deltaUnits)
    ) {
      return { ok: false, error: 'Backup contains a corrupted stock movement entry.' };
    }
  }

  if (obj.promotions !== undefined) {
    if (!Array.isArray(obj.promotions)) {
      return { ok: false, error: 'Backup promotions list is invalid.' };
    }
    for (const pr of obj.promotions) {
      if (!pr || typeof pr !== 'object') {
        return { ok: false, error: 'Invalid promotion entry in backup.' };
      }
      const promo = pr as Record<string, unknown>;
      if (
        typeof promo.id !== 'string' ||
        typeof promo.name !== 'string' ||
        !VALID_PROMO_TYPES.has(String(promo.type)) ||
        typeof promo.triggerProductId !== 'string' ||
        typeof promo.rewardProductId !== 'string' ||
        typeof promo.triggerCes !== 'number' ||
        promo.triggerCes < 1
      ) {
        return { ok: false, error: `Invalid promotion record: ${String(promo.name ?? promo.id ?? '')}.` };
      }
      if (
        promo.qualifyingScope !== undefined &&
        promo.qualifyingScope !== 'single' &&
        promo.qualifyingScope !== 'group'
      ) {
        return { ok: false, error: `Invalid promotion scope: ${String(promo.name ?? promo.id ?? '')}.` };
      }
      if (
        promo.qualifyingProductIds !== undefined &&
        (!Array.isArray(promo.qualifyingProductIds) ||
          !promo.qualifyingProductIds.every((id) => typeof id === 'string'))
      ) {
        return { ok: false, error: `Invalid promotion group SKUs: ${String(promo.name ?? promo.id ?? '')}.` };
      }
    }
  }

  if (obj.sales !== undefined && !Array.isArray(obj.sales)) {
    return { ok: false, error: 'Backup sales list is invalid.' };
  }
  if (obj.audits !== undefined && !Array.isArray(obj.audits)) {
    return { ok: false, error: 'Backup audits list is invalid.' };
  }
  if (obj.shops !== undefined && !Array.isArray(obj.shops)) {
    return { ok: false, error: 'Backup shops list is invalid.' };
  }
  if (obj.visits !== undefined && !Array.isArray(obj.visits)) {
    return { ok: false, error: 'Backup visits list is invalid.' };
  }

  const settingsRaw = obj.settings as Record<string, unknown> | undefined;
  if (!settingsRaw || typeof settingsRaw !== 'object' || typeof settingsRaw.activeDayId !== 'string') {
    return { ok: false, error: 'Backup settings are incomplete or corrupted.' };
  }

  const schemaVersion = obj.schemaVersion as 1 | 2 | 3 | 4 | 5 | 6;

  return {
    ok: true,
    data: {
      app: 'StockPulse',
      schemaVersion,
      exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
      products: (obj.products as Product[]).map((p) => {
        const next: Product = { ...p, category: p.category as ProductCategory };
        const barcode = normalizeBarcode(p.barcode ?? '');
        if (barcode) next.barcode = barcode;
        else delete next.barcode;
        const packs = normalizePackBarcodes(p.packBarcodes);
        if (packs) next.packBarcodes = packs;
        else delete next.packBarcodes;
        return next;
      }),
      days: obj.days as RouteDay[],
      movements: obj.movements as StockMovement[],
      promotions: Array.isArray(obj.promotions) ? (obj.promotions as Promotion[]) : undefined,
      sales: Array.isArray(obj.sales) ? (obj.sales as SaleRecord[]) : undefined,
      audits: Array.isArray(obj.audits) ? (obj.audits as DayAuditRecord[]) : undefined,
      shops: Array.isArray(obj.shops) ? (obj.shops as Shop[]) : undefined,
      visits: Array.isArray(obj.visits) ? (obj.visits as ShopVisit[]) : undefined,
      payments: Array.isArray(obj.payments) ? (obj.payments as PaymentCollection[]) : undefined,
      expenses: Array.isArray(obj.expenses) ? (obj.expenses as FieldExpense[]) : undefined,
      deposits: Array.isArray(obj.deposits) ? (obj.deposits as CashDeposit[]) : undefined,
      offloads: Array.isArray(obj.offloads)
        ? (obj.offloads as SectionOffloadRecord[])
        : undefined,
      damagedStockLog: Array.isArray(obj.damagedStockLog)
        ? (obj.damagedStockLog as DamagedStockEntry[])
        : undefined,
      syncQueue: Array.isArray(obj.syncQueue) ? (obj.syncQueue as SyncQueueItem[]) : undefined,
      settings: {
        id: 'primary',
        salesmanName: String(settingsRaw.salesmanName ?? ''),
        depotName: String(settingsRaw.depotName ?? 'Harris International Uganda'),
        routeLabel: String(settingsRaw.routeLabel ?? ''),
        activeDayId: String(settingsRaw.activeDayId),
        catalogVersion: Number(settingsRaw.catalogVersion ?? 1),
        promosSeeded:
          schemaVersion >= 2
            ? Boolean(settingsRaw.promosSeeded ?? true)
            : Boolean(settingsRaw.promosSeeded ?? false),
        companyTin: settingsRaw.companyTin ? String(settingsRaw.companyTin) : '',
        vatEnabled: settingsRaw.vatEnabled !== undefined ? Boolean(settingsRaw.vatEnabled) : true,
        vatRatePct:
          typeof settingsRaw.vatRatePct === 'number' ? settingsRaw.vatRatePct : 18,
        supervisorOverrideCode: settingsRaw.supervisorOverrideCode
          ? String(settingsRaw.supervisorOverrideCode)
          : '2026',
        syncEndpointUrl: settingsRaw.syncEndpointUrl ? String(settingsRaw.syncEndpointUrl) : '',
        googleMapsApiKey: settingsRaw.googleMapsApiKey ? String(settingsRaw.googleMapsApiKey) : '',
        printerPaperWidth:
          settingsRaw.printerPaperWidth === '80mm' ? '80mm' : '58mm',
        expenseApprovalThresholdUgx:
          typeof settingsRaw.expenseApprovalThresholdUgx === 'number'
            ? settingsRaw.expenseApprovalThresholdUgx
            : 50000,
        maxDiscountPct:
          typeof settingsRaw.maxDiscountPct === 'number' ? settingsRaw.maxDiscountPct : 5,
        storekeeperApprovalPin: settingsRaw.storekeeperApprovalPin
          ? String(settingsRaw.storekeeperApprovalPin)
          : '2026',
        operatorRole:
          settingsRaw.operatorRole === 'manager'
            ? 'manager'
            : settingsRaw.operatorRole === 'salesman'
              ? 'salesman'
              : 'owner',
        updatedAt:
          typeof settingsRaw.updatedAt === 'string'
            ? settingsRaw.updatedAt
            : new Date().toISOString(),
      },
    },
  };
}

export function buildStockBalanceCsv(
  dayId: string,
  summary: RouteDaySummary,
  audit?: DayAuditRecord | null
): string {
  const header = [
    'Route Date',
    'SKU Code',
    'Product Name',
    'Barcode',
    'Category',
    'Ces Price (UGX)',
    'Out Price (UGX)',
    'Units Per Case',
    'Opening (Ces/Out)',
    'Opening Base Units',
    'Opening Value (UGX)',
    'Restock (Ces/Out)',
    'Restock Base Units',
    'Paid Sold (Ces/Out)',
    'Paid Sold Base Units',
    'Auto Promo Free (Ces/Out)',
    'Manual Bonus Free (Ces/Out)',
    'Expected Remaining (Ces/Out)',
    'Expected Remaining (Ces)',
    'Expected Remaining (Out)',
    'Expected Base Units',
    'Expected Value (UGX)',
    'Physical Count (Ces/Out)',
    'Physical Base Units',
    'Variance (Ces/Out)',
    'Variance Base Units',
  ];

  const counts = audit?.physicalCounts ?? {};
  const lines = [header.map(escapeCsvCell).join(',')];

  for (const pos of summary.positions) {
    const p = pos.product;
    const net = fromBaseUnits(pos.netUnits, p.unitsPerCase);
    const phys = counts[p.id];
    const physUnits = phys ? phys.totalUnits : '';
    const physFormatted = phys ? formatCasesAndOut(phys.totalUnits, p.unitsPerCase) : '';
    const varUnits = phys ? phys.totalUnits - pos.netUnits : '';
    const varFormatted = phys
      ? formatCasesAndOut(phys.totalUnits - pos.netUnits, p.unitsPerCase)
      : '';

    const row = [
      dayId,
      p.code,
      p.name,
      p.barcode ?? '',
      p.category,
      p.cesPrice,
      p.outPrice,
      p.unitsPerCase,
      formatCasesAndOut(pos.openingUnits, p.unitsPerCase),
      pos.openingUnits,
      pos.openingValueUgx,
      formatCasesAndOut(pos.restockUnits, p.unitsPerCase),
      pos.restockUnits,
      formatCasesAndOut(pos.soldPaidUnits, p.unitsPerCase),
      pos.soldPaidUnits,
      formatCasesAndOut(pos.promoFreeUnits, p.unitsPerCase),
      formatCasesAndOut(pos.bonusUnits, p.unitsPerCase),
      formatCasesAndOut(pos.netUnits, p.unitsPerCase),
      net.cases,
      net.outs,
      pos.netUnits,
      pos.currentValueUgx,
      physFormatted,
      physUnits,
      varFormatted,
      varUnits,
    ];
    lines.push(row.map(escapeCsvCell).join(','));
  }

  return lines.join('\r\n');
}
