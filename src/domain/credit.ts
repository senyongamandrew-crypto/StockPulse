import { saleBelongsToShop } from './route';
import type { PaymentCollection, SaleRecord, Shop } from '../types/domain';

export interface AgingBuckets {
  /** Past due 1..30 days */
  d0to30: number;
  /** Past due 31..60 days */
  d31to60: number;
  /** Past due 61+ days */
  d61plus: number;
}

export interface OpenInvoice {
  id: string;
  label: string;
  issuedAt: string;
  dueDateIso: string;
  originalCreditUgx: number;
  remainingUgx: number;
  daysPastDue: number;
  isOverdue: boolean;
}

export interface ShopCreditSummary {
  shopId: string;
  creditLimitUgx: number;
  paymentTermsDays: number;
  openingBalanceUgx: number;
  /** Total unpaid balance (Current + Overdue) */
  currentBalanceUgx: number;
  /** Unpaid balance still within payment terms */
  currentNotDueUgx: number;
  /** Unpaid balance strictly past due date */
  overdueUgx: number;
  overdueInvoiceCount: number;
  oldestOverdueDays: number;
  availableCreditUgx: number;
  utilizationPct: number;
  buckets: AgingBuckets;
  openInvoices: OpenInvoice[];
  totalCollectedUgx: number;
}

function addDaysIso(isoDate: string, days: number): string {
  const ms = Date.parse(isoDate);
  if (!Number.isFinite(ms)) return isoDate;
  return new Date(ms + days * 86_400_000).toISOString();
}

function diffDays(nowMs: number, dueMs: number): number {
  const diff = Math.floor((nowMs - dueMs) / 86_400_000);
  return Math.max(0, diff);
}

/**
 * Compute authoritative shop credit aging using FIFO allocation of PaymentCollections
 * against the shop's opening balance (treated as oldest overdue invoice) and every
 * non-voided credit sale receipt.
 */
export function computeShopAging(
  shop: Shop,
  allSales: SaleRecord[],
  allCollections: PaymentCollection[],
  nowIso = new Date().toISOString()
): ShopCreditSummary {
  const creditLimitUgx = Math.max(0, Math.round(shop.creditLimitUgx ?? 0));
  const paymentTermsDays = Math.max(0, Math.floor(shop.paymentTermsDays ?? 7));
  const openingBalanceUgx = Math.max(0, Math.round(shop.openingBalanceUgx ?? 0));
  const nowMs = Date.parse(nowIso);

  const rawInvoices: Array<{
    id: string;
    label: string;
    issuedAt: string;
    dueDateIso: string;
    amountUgx: number;
    isOpening?: boolean;
  }> = [];

  if (openingBalanceUgx > 0) {
    rawInvoices.push({
      id: `opening-${shop.id}`,
      label: 'Opening Balance',
      issuedAt: shop.createdAt,
      dueDateIso: shop.createdAt, // Opening balances are immediately due unless cleared
      amountUgx: openingBalanceUgx,
      isOpening: true,
    });
  }

  const creditSales = allSales
    .filter((s) => !s.voided && s.payment.creditAmount > 0 && saleBelongsToShop(s, shop))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  for (const s of creditSales) {
    rawInvoices.push({
      id: s.id,
      label: `#R${String(s.receiptNumber).padStart(2, '0')}`,
      issuedAt: s.createdAt,
      dueDateIso: addDaysIso(s.createdAt, paymentTermsDays),
      amountUgx: Math.round(s.payment.creditAmount),
    });
  }

  const totalCollectedUgx = allCollections
    .filter((c) => !c.voided && c.shopId === shop.id)
    .reduce((sum, c) => sum + Math.round(c.amountUgx), 0);

  // Allocate collected payments FIFO against oldest invoices first
  let remainingPayment = totalCollectedUgx;
  let currentBalanceUgx = 0;
  let currentNotDueUgx = 0;
  let overdueUgx = 0;
  let overdueInvoiceCount = 0;
  let oldestOverdueDays = 0;
  const buckets: AgingBuckets = { d0to30: 0, d31to60: 0, d61plus: 0 };
  const openInvoices: OpenInvoice[] = [];

  for (const inv of rawInvoices) {
    let remainingUgx = inv.amountUgx;
    if (remainingPayment > 0) {
      const applied = Math.min(remainingPayment, remainingUgx);
      remainingUgx -= applied;
      remainingPayment -= applied;
    }
    if (remainingUgx <= 0) continue;

    const dueMs = Date.parse(inv.dueDateIso);
    const isOverdue = inv.isOpening ? true : Number.isFinite(dueMs) && nowMs > dueMs + 86_400_000 - 1;
    const daysPastDue = isOverdue && Number.isFinite(dueMs) ? Math.max(inv.isOpening ? 1 : 0, diffDays(nowMs, dueMs)) : 0;

    currentBalanceUgx += remainingUgx;
    if (isOverdue) {
      overdueUgx += remainingUgx;
      overdueInvoiceCount += 1;
      oldestOverdueDays = Math.max(oldestOverdueDays, daysPastDue);
      if (daysPastDue <= 30) buckets.d0to30 += remainingUgx;
      else if (daysPastDue <= 60) buckets.d31to60 += remainingUgx;
      else buckets.d61plus += remainingUgx;
    } else {
      currentNotDueUgx += remainingUgx;
    }

    openInvoices.push({
      id: inv.id,
      label: inv.label,
      issuedAt: inv.issuedAt,
      dueDateIso: inv.dueDateIso,
      originalCreditUgx: inv.amountUgx,
      remainingUgx,
      daysPastDue,
      isOverdue,
    });
  }

  const availableCreditUgx = Math.max(0, creditLimitUgx - currentBalanceUgx);
  const utilizationPct =
    creditLimitUgx > 0 ? Math.min(999, Math.round((currentBalanceUgx / creditLimitUgx) * 100)) : 0;

  return {
    shopId: shop.id,
    creditLimitUgx,
    paymentTermsDays,
    openingBalanceUgx,
    currentBalanceUgx,
    currentNotDueUgx,
    overdueUgx,
    overdueInvoiceCount,
    oldestOverdueDays,
    availableCreditUgx,
    utilizationPct,
    buckets,
    openInvoices,
    totalCollectedUgx,
  };
}

export interface CreditGateResult {
  allowed: boolean;
  requiresOverride: boolean;
  reasons: Array<'no_credit_limit' | 'limit_exceeded' | 'overdue_invoices'>;
  messages: string[];
  projectedBalanceUgx: number;
  creditLimitUgx: number;
  overdueUgx: number;
}

/**
 * Enforce credit governance at POS checkout whenever a linked shop requests credit > 0.
 * If the shop has overdue invoices OR the new order pushes balance past creditLimitUgx,
 * standard credit checkout is blocked unless unlocked with the Supervisor Override Code.
 */
export function evaluateCreditGate(params: {
  creditRequestedUgx: number;
  creditSummary: ShopCreditSummary | null;
}): CreditGateResult {
  const { creditRequestedUgx, creditSummary } = params;
  if (creditRequestedUgx <= 0 || !creditSummary) {
    return {
      allowed: true,
      requiresOverride: false,
      reasons: [],
      messages: [],
      projectedBalanceUgx: creditSummary?.currentBalanceUgx ?? 0,
      creditLimitUgx: creditSummary?.creditLimitUgx ?? 0,
      overdueUgx: creditSummary?.overdueUgx ?? 0,
    };
  }

  const reasons: CreditGateResult['reasons'] = [];
  const messages: string[] = [];
  const projectedBalanceUgx = creditSummary.currentBalanceUgx + Math.round(creditRequestedUgx);

  if (creditSummary.overdueUgx > 0) {
    reasons.push('overdue_invoices');
    messages.push(
      `Overdue debt of UGX ${creditSummary.overdueUgx.toLocaleString('en-UG')} (${creditSummary.overdueInvoiceCount} invoice${creditSummary.overdueInvoiceCount === 1 ? '' : 's'}, oldest ${creditSummary.oldestOverdueDays}d past due).`
    );
  }

  if (creditSummary.creditLimitUgx <= 0) {
    reasons.push('no_credit_limit');
    messages.push('This shop is set to Cash/MoMo on delivery (Credit Limit: UGX 0).');
  } else if (projectedBalanceUgx > creditSummary.creditLimitUgx) {
    reasons.push('limit_exceeded');
    messages.push(
      `Exceeds Credit Limit of UGX ${creditSummary.creditLimitUgx.toLocaleString('en-UG')} (projected balance: UGX ${projectedBalanceUgx.toLocaleString('en-UG')}).`
    );
  }

  return {
    allowed: reasons.length === 0,
    requiresOverride: reasons.length > 0,
    reasons,
    messages,
    projectedBalanceUgx,
    creditLimitUgx: creditSummary.creditLimitUgx,
    overdueUgx: creditSummary.overdueUgx,
  };
}
