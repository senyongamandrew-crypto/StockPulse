import { calculateStockValue } from './units';
import type {
  CashDeposit,
  DayAuditRecord,
  FieldExpense,
  PaymentCollection,
  SaleRecord,
  SkuDayPosition,
} from '../types/domain';

export interface CreditShopRow {
  saleId: string;
  receiptNumber: number;
  shopName: string;
  reference?: string;
  creditAmount: number;
  createdAt: string;
}

export interface DiscountAuditRow {
  saleId: string;
  receiptNumber: number;
  shopName: string;
  grossValueUgx: number;
  discountUgx: number;
  netBillUgx: number;
  effectivePct: number;
  exceededLimit: boolean;
  overrideUsed: boolean;
  overrideReason?: string;
  lineDetails: Array<{
    productName: string;
    discountPct: number;
    discountUgx: number;
  }>;
  createdAt: string;
}

export interface CashReconciliationSummary {
  activeSaleCount: number;
  voidedSaleCount: number;
  /** Standard tier price gross value BEFORE any discounts */
  grossSalesValueUgx: number;
  /** Total discounts given (line-level + order-level) */
  totalDiscountsUgx: number;
  /** Gross Sales - Total Discounts = Net Collectible Sales */
  grossPaidSalesUgx: number;
  netCollectibleSalesUgx: number;
  /** Payment channel split of Net Sales */
  cashSalesUgx: number;
  totalMomoUgx: number;
  totalCreditUgx: number;
  /** Old customer debt collected today */
  debtCollectedCashUgx: number;
  debtCollectedMomoUgx: number;
  totalDebtCollectedUgx: number;
  /** Mid-route bank & depot deposits */
  verifiedDepositsUgx: number;
  pendingDepositsUgx: number;
  /** Categorized field expenses */
  approvedExpensesUgx: number;
  pendingExpensesUgx: number;
  /**
   * Exact Cash-in-Hand Formula:
   * (Cash Sales + Cash Debt Collected) - Verified Deposits - Approved Expenses
   */
  expectedCashUgx: number;
  actualCashUgx: number | null;
  cashVarianceUgx: number | null;
  creditShops: CreditShopRow[];
  discountsAudit: DiscountAuditRow[];
  overLimitDiscountCount: number;
  totalPromoBonusValueUgx: number;
  totalManualBonusValueUgx: number;
  totalBonusValueUgx: number;
}

export function computeCashReconciliation(
  daySales: SaleRecord[],
  audit: DayAuditRecord | null,
  extras?: {
    dayPayments?: PaymentCollection[];
    dayExpenses?: FieldExpense[];
    dayDeposits?: CashDeposit[];
    maxDiscountPct?: number;
  }
): CashReconciliationSummary {
  const maxDiscountPct = extras?.maxDiscountPct ?? 5;
  const dayPayments = extras?.dayPayments ?? [];
  const dayExpenses = extras?.dayExpenses ?? [];
  const dayDeposits = extras?.dayDeposits ?? [];

  let activeSaleCount = 0;
  let voidedSaleCount = 0;
  let grossSalesValueUgx = 0;
  let totalDiscountsUgx = 0;
  let netCollectibleSalesUgx = 0;
  let cashSalesUgx = 0;
  let totalMomoUgx = 0;
  let totalCreditUgx = 0;
  let totalPromoBonusValueUgx = 0;
  let totalManualBonusValueUgx = 0;
  let overLimitDiscountCount = 0;
  const creditShops: CreditShopRow[] = [];
  const discountsAudit: DiscountAuditRow[] = [];

  for (const sale of daySales) {
    if (sale.voided) {
      voidedSaleCount += 1;
      continue;
    }
    activeSaleCount += 1;
    const saleGross =
      typeof sale.grossSalesValueUgx === 'number'
        ? sale.grossSalesValueUgx
        : sale.totalBillUgx + (sale.totalDiscountUgx ?? 0);
    const saleDiscount = Math.max(0, Math.round(sale.totalDiscountUgx ?? saleGross - sale.totalBillUgx));
    grossSalesValueUgx += saleGross;
    totalDiscountsUgx += saleDiscount;
    netCollectibleSalesUgx += sale.totalBillUgx;
    cashSalesUgx += sale.payment.cashAmount;
    totalMomoUgx += sale.payment.momoAmount;
    totalCreditUgx += sale.payment.creditAmount;
    totalPromoBonusValueUgx += sale.totalPromoValueUgx;
    totalManualBonusValueUgx += sale.totalManualBonusValueUgx;

    if (sale.payment.creditAmount > 0) {
      creditShops.push({
        saleId: sale.id,
        receiptNumber: sale.receiptNumber,
        shopName: sale.shopName,
        reference: sale.payment.reference,
        creditAmount: sale.payment.creditAmount,
        createdAt: sale.createdAt,
      });
    }

    if (saleDiscount > 0) {
      const effectivePct =
        saleGross > 0 ? Math.round((saleDiscount / saleGross) * 1000) / 10 : 0;
      const lineDetails = sale.paidLines
        .filter((l) => (l.discountUgx ?? 0) > 0)
        .map((l) => ({
          productName: l.productName,
          discountPct: l.discountPct ?? 0,
          discountUgx: l.discountUgx ?? 0,
        }));
      const maxLinePct = lineDetails.reduce((m, d) => Math.max(m, d.discountPct), 0);
      const exceededLimit =
        Boolean(sale.discountOverrideUsed) ||
        effectivePct > maxDiscountPct ||
        maxLinePct > maxDiscountPct;
      if (exceededLimit) overLimitDiscountCount += 1;
      discountsAudit.push({
        saleId: sale.id,
        receiptNumber: sale.receiptNumber,
        shopName: sale.shopName,
        grossValueUgx: saleGross,
        discountUgx: saleDiscount,
        netBillUgx: sale.totalBillUgx,
        effectivePct,
        exceededLimit,
        overrideUsed: Boolean(sale.discountOverrideUsed),
        overrideReason: sale.discountOverrideReason,
        lineDetails,
        createdAt: sale.createdAt,
      });
    }
  }

  creditShops.sort((a, b) => b.creditAmount - a.creditAmount);
  discountsAudit.sort((a, b) => b.discountUgx - a.discountUgx);

  // Old customer debt collected today
  let debtCollectedCashUgx = 0;
  let debtCollectedMomoUgx = 0;
  for (const pmt of dayPayments) {
    if (pmt.voided) continue;
    if (pmt.method === 'cash') debtCollectedCashUgx += Math.round(pmt.amountUgx);
    else debtCollectedMomoUgx += Math.round(pmt.amountUgx);
  }
  const totalDebtCollectedUgx = debtCollectedCashUgx + debtCollectedMomoUgx;

  // Mid-route bank & depot deposits (only VERIFIED reduce Expected Cash)
  let verifiedDepositsUgx = 0;
  let pendingDepositsUgx = 0;
  for (const dep of dayDeposits) {
    if (dep.voided) continue;
    if (dep.verificationStatus === 'verified') {
      verifiedDepositsUgx += Math.round(dep.amountUgx);
    } else {
      pendingDepositsUgx += Math.round(dep.amountUgx);
    }
  }

  // Categorized field expenses (only APPROVED reduce Expected Cash)
  let approvedExpensesUgx = 0;
  let pendingExpensesUgx = 0;
  for (const exp of dayExpenses) {
    if (exp.voided) continue;
    if (exp.approvalStatus === 'approved') {
      approvedExpensesUgx += Math.round(exp.amountUgx);
    } else {
      pendingExpensesUgx += Math.round(exp.amountUgx);
    }
  }

  // Exact Automated Cash Reconciliation Formula
  const expectedCashUgx =
    cashSalesUgx + debtCollectedCashUgx - verifiedDepositsUgx - approvedExpensesUgx;

  const actualCashUgx =
    audit && typeof audit.actualCashInHand === 'number' && Number.isFinite(audit.actualCashInHand)
      ? audit.actualCashInHand
      : null;

  const cashVarianceUgx =
    actualCashUgx === null ? null : actualCashUgx - expectedCashUgx;

  return {
    activeSaleCount,
    voidedSaleCount,
    grossSalesValueUgx,
    totalDiscountsUgx,
    grossPaidSalesUgx: netCollectibleSalesUgx,
    netCollectibleSalesUgx,
    cashSalesUgx,
    totalMomoUgx,
    totalCreditUgx,
    debtCollectedCashUgx,
    debtCollectedMomoUgx,
    totalDebtCollectedUgx,
    verifiedDepositsUgx,
    pendingDepositsUgx,
    approvedExpensesUgx,
    pendingExpensesUgx,
    expectedCashUgx,
    actualCashUgx,
    cashVarianceUgx,
    creditShops,
    discountsAudit,
    overLimitDiscountCount,
    totalPromoBonusValueUgx,
    totalManualBonusValueUgx,
    totalBonusValueUgx: totalPromoBonusValueUgx + totalManualBonusValueUgx,
  };
}

export interface StockAuditRow {
  position: SkuDayPosition;
  totalBonusUnits: number;
  expectedUnits: number;
  expectedValueUgx: number;
  physicalUnits: number | null;
  varianceUnits: number | null;
  varianceValueUgx: number | null;
  status: 'uncounted' | 'matched' | 'shortage' | 'overage';
}

export interface StockAuditSummary {
  rows: StockAuditRow[];
  countedSkuCount: number;
  matchedSkuCount: number;
  shortageSkuCount: number;
  overageSkuCount: number;
  totalShortageValueUgx: number;
  totalOverageValueUgx: number;
  netVarianceValueUgx: number;
}

export function computeStockAudit(
  positions: SkuDayPosition[],
  audit: DayAuditRecord | null
): StockAuditSummary {
  const counts = audit?.physicalCounts ?? {};
  const rows: StockAuditRow[] = [];

  let countedSkuCount = 0;
  let matchedSkuCount = 0;
  let shortageSkuCount = 0;
  let overageSkuCount = 0;
  let totalShortageValueUgx = 0;
  let totalOverageValueUgx = 0;

  for (const pos of positions) {
    const physicalEntry = counts[pos.product.id];
    const hasActivity =
      pos.openingUnits > 0 ||
      pos.restockUnits > 0 ||
      pos.soldPaidUnits > 0 ||
      pos.promoFreeUnits > 0 ||
      pos.bonusUnits > 0 ||
      pos.netUnits !== 0 ||
      Boolean(physicalEntry);

    if (!hasActivity) continue;

    const totalBonusUnits = pos.promoFreeUnits + pos.bonusUnits;
    const expectedUnits = pos.netUnits;
    const expectedValueUgx = calculateStockValue(expectedUnits, pos.product);
    const physicalUnits =
      physicalEntry && Number.isFinite(physicalEntry.totalUnits)
        ? physicalEntry.totalUnits
        : null;

    let varianceUnits: number | null = null;
    let varianceValueUgx: number | null = null;
    let status: StockAuditRow['status'] = 'uncounted';

    if (physicalUnits !== null) {
      countedSkuCount += 1;
      varianceUnits = physicalUnits - expectedUnits;
      varianceValueUgx = calculateStockValue(varianceUnits, pos.product);
      if (varianceUnits === 0) {
        status = 'matched';
        matchedSkuCount += 1;
      } else if (varianceUnits < 0) {
        status = 'shortage';
        shortageSkuCount += 1;
        totalShortageValueUgx += Math.abs(varianceValueUgx);
      } else {
        status = 'overage';
        overageSkuCount += 1;
        totalOverageValueUgx += varianceValueUgx;
      }
    }

    rows.push({
      position: pos,
      totalBonusUnits,
      expectedUnits,
      expectedValueUgx,
      physicalUnits,
      varianceUnits,
      varianceValueUgx,
      status,
    });
  }

  return {
    rows,
    countedSkuCount,
    matchedSkuCount,
    shortageSkuCount,
    overageSkuCount,
    totalShortageValueUgx,
    totalOverageValueUgx,
    netVarianceValueUgx: totalOverageValueUgx - totalShortageValueUgx,
  };
}
