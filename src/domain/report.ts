import { formatRouteDate, formatTime, formatUgx } from './format';
import { formatCasesAndOut } from './units';
import type { AppSettings, RouteDay, SaleRecord } from '../types/domain';
import type { RouteDaySummary } from './ledger';
import type { CashReconciliationSummary, StockAuditSummary } from './audit';
import type { DailyRouteProgress } from './route';

export function buildDailyRouteReportText(params: {
  day: RouteDay;
  settings: AppSettings;
  summary: RouteDaySummary;
  cash: CashReconciliationSummary;
  stockAudit: StockAuditSummary;
  routeProgress?: DailyRouteProgress;
}): string {
  const { day, settings, summary, cash, stockAudit, routeProgress } = params;
  const lines: string[] = [];

  lines.push(`STOCKPULSE DAILY ROUTE REPORT`);
  lines.push(`Date: ${formatRouteDate(day.id)} (${day.status.toUpperCase()})`);
  lines.push(`Depot: ${settings.depotName}`);
  lines.push(
    `Route: ${settings.routeLabel}${settings.salesmanName ? ` | Salesman: ${settings.salesmanName}` : ''}`
  );
  lines.push(`--------------------------------`);

  if (routeProgress && routeProgress.totalShops > 0) {
    lines.push(`ROUTE COVERAGE`);
    lines.push(
      `Shops Visited: ${routeProgress.visitedCount} of ${routeProgress.totalShops} (${routeProgress.visitedPct}%)`
    );
    lines.push(
      `Sales: ${routeProgress.saleCount} | No-Sale: ${routeProgress.noSaleCount} | Pending: ${routeProgress.pendingCount}`
    );
    lines.push(
      `Strike Rate: ${routeProgress.strikeRatePct}% | New Shops Added: ${routeProgress.newShopsTodayCount}`
    );
    lines.push(``);
  }

  lines.push(`STOCK VALUE SUMMARY`);
  lines.push(`Opening Load-Out: ${formatUgx(summary.openingValueUgx)}`);
  if (summary.restockValueUgx > 0) {
    lines.push(`Mid-Day Restocks: +${formatUgx(summary.restockValueUgx)}`);
  }
  lines.push(
    `Total Loaded: ${formatUgx(summary.openingValueUgx + summary.restockValueUgx)}`
  );
  lines.push(`Remaining On-Van Value: ${formatUgx(summary.totalLoadedValueUgx)}`);
  lines.push(``);

  lines.push(`SALES & COLLECTIONS (${cash.activeSaleCount} receipts)`);
  lines.push(`Gross Sales Value: ${formatUgx(cash.grossSalesValueUgx)}`);
  if (cash.totalDiscountsUgx > 0) {
    lines.push(
      `Total Discounts Given: -${formatUgx(cash.totalDiscountsUgx)}${
        cash.overLimitDiscountCount > 0
          ? ` (${cash.overLimitDiscountCount} over limit)`
          : ''
      }`
    );
  }
  lines.push(`Net Collectible Sales: ${formatUgx(cash.netCollectibleSalesUgx)}`);
  lines.push(`  Cash Sales: ${formatUgx(cash.cashSalesUgx)}`);
  lines.push(`  Mobile Money / Digital: ${formatUgx(cash.totalMomoUgx)}`);
  lines.push(`  Credit Sales (Unpaid): ${formatUgx(cash.totalCreditUgx)}`);
  if (cash.totalDebtCollectedUgx > 0) {
    lines.push(
      `Old Debt Collected Today: ${formatUgx(cash.totalDebtCollectedUgx)} (Cash ${formatUgx(
        cash.debtCollectedCashUgx,
        false
      )} | MoMo ${formatUgx(cash.debtCollectedMomoUgx, false)})`
    );
  }
  if (cash.verifiedDepositsUgx > 0 || cash.pendingDepositsUgx > 0) {
    lines.push(
      `Bank/Depot Deposits: Verified -${formatUgx(cash.verifiedDepositsUgx)}${
        cash.pendingDepositsUgx > 0
          ? ` | Pending ${formatUgx(cash.pendingDepositsUgx)} (excluded)`
          : ''
      }`
    );
  }
  if (cash.approvedExpensesUgx > 0 || cash.pendingExpensesUgx > 0) {
    lines.push(
      `Field Expenses: Approved -${formatUgx(cash.approvedExpensesUgx)}${
        cash.pendingExpensesUgx > 0
          ? ` | Pending Approval ${formatUgx(cash.pendingExpensesUgx)} (excluded)`
          : ''
      }`
    );
  }
  lines.push(`Expected Cash in Hand: ${formatUgx(cash.expectedCashUgx)}`);
  if (cash.actualCashUgx !== null && cash.cashVarianceUgx !== null) {
    const varLabel =
      cash.cashVarianceUgx === 0
        ? 'Balanced'
        : cash.cashVarianceUgx < 0
          ? `SHORTAGE ${formatUgx(cash.cashVarianceUgx)}`
          : `OVERAGE +${formatUgx(cash.cashVarianceUgx)}`;
    lines.push(`Actual Cash in Hand: ${formatUgx(cash.actualCashUgx)} (${varLabel})`);
  } else {
    lines.push(`Actual Cash in Hand: Not counted yet`);
  }
  if (cash.creditShops.length > 0) {
    for (const shop of cash.creditShops) {
      lines.push(
        `  - #R${String(shop.receiptNumber).padStart(2, '0')} ${shop.shopName}: ${formatUgx(shop.creditAmount)}${shop.reference ? ` (${shop.reference})` : ''}`
      );
    }
  }
  lines.push(``);

  lines.push(`FREE BONUS STOCK VALUE GIVEN`);
  lines.push(`Auto Promo Bonuses: ${formatUgx(cash.totalPromoBonusValueUgx)}`);
  lines.push(`Manual Field Bonuses: ${formatUgx(cash.totalManualBonusValueUgx)}`);
  lines.push(`Total Bonus Value: ${formatUgx(cash.totalBonusValueUgx)}`);
  lines.push(``);

  if (stockAudit.rows.length > 0) {
    lines.push(
      `STOCK RECONCILIATION (${stockAudit.countedSkuCount}/${stockAudit.rows.length} counted)`
    );
    if (stockAudit.countedSkuCount > 0) {
      lines.push(
        `Audit Variance: Shortages -${formatUgx(stockAudit.totalShortageValueUgx)} | Overages +${formatUgx(stockAudit.totalOverageValueUgx)}`
      );
    }
    for (const row of stockAudit.rows) {
      const p = row.position.product;
      const mult = p.unitsPerCase;
      const openTxt = formatCasesAndOut(
        row.position.openingUnits + row.position.restockUnits,
        mult
      );
      const soldTxt = formatCasesAndOut(row.position.soldPaidUnits, mult);
      const bonusTxt = formatCasesAndOut(row.totalBonusUnits, mult);
      const expTxt = formatCasesAndOut(row.expectedUnits, mult);
      const physTxt =
        row.physicalUnits === null ? 'Pending' : formatCasesAndOut(row.physicalUnits, mult);
      const varTxt =
        row.varianceUnits === null
          ? ''
          : row.varianceUnits === 0
            ? ' [OK]'
            : row.varianceUnits < 0
              ? ` [SHORT ${formatCasesAndOut(row.varianceUnits, mult)} / ${formatUgx(row.varianceValueUgx ?? 0)}]`
              : ` [OVER +${formatCasesAndOut(row.varianceUnits, mult)} / +${formatUgx(row.varianceValueUgx ?? 0)}]`;
      lines.push(
        `#${String(p.code).padStart(2, '0')} ${p.name}: Load ${openTxt} | Paid ${soldTxt} | Bonus ${bonusTxt} | Exp ${expTxt} | Phys ${physTxt}${varTxt}`
      );
    }
  } else {
    lines.push(`No stock loaded or sold on this date.`);
  }

  return lines.join('\n');
}

export function buildSingleReceiptText(sale: SaleRecord, depotName: string): string {
  const lines: string[] = [];
  lines.push(`${depotName}`);
  lines.push(
    `Receipt #R${String(sale.receiptNumber).padStart(2, '0')} · ${formatTime(sale.createdAt)}${sale.voided ? ' [VOIDED]' : ''}`
  );
  lines.push(`Shop: ${sale.shopName}`);
  lines.push(`--------------------------------`);

  if (sale.paidLines.length > 0) {
    lines.push(`PAID ITEMS`);
    for (const l of sale.paidLines) {
      lines.push(
        `- ${l.productName}: ${formatCasesAndOut(l.paidUnits, l.unitsPerCaseSnapshot)} = ${formatUgx(l.lineValueUgx)}`
      );
    }
  }
  if (sale.promoBonusLines.length > 0) {
    lines.push(`PROMO BONUS (FREE)`);
    for (const b of sale.promoBonusLines) {
      lines.push(
        `- ${b.productName}: ${formatCasesAndOut(b.bonusUnits, b.unitsPerCaseSnapshot)} [0 UGX]`
      );
    }
  }
  if (sale.manualBonusLines.length > 0) {
    lines.push(`MANUAL BONUS (FREE)`);
    for (const b of sale.manualBonusLines) {
      lines.push(
        `- ${b.productName}: ${formatCasesAndOut(b.bonusUnits, b.unitsPerCaseSnapshot)} [0 UGX]`
      );
    }
  }

  lines.push(`--------------------------------`);
  lines.push(`TOTAL BILL: ${formatUgx(sale.totalBillUgx)}`);
  lines.push(
    `Payment (${sale.payment.method.toUpperCase()}): Cash ${formatUgx(sale.payment.cashAmount, false)} | MoMo ${formatUgx(sale.payment.momoAmount, false)} | Credit ${formatUgx(sale.payment.creditAmount, false)}`
  );
  if (sale.payment.reference) {
    lines.push(`Ref: ${sale.payment.reference}`);
  }
  return lines.join('\n');
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '-9999px';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
