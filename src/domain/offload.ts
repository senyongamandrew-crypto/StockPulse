import { formatRouteDate, formatSkuCode, formatTime, formatUgx } from './format';
import { formatCasesAndOut } from './units';
import { calculateStockValue } from './units';
import type { RouteDaySummary } from './ledger';
import type {
  AppSettings,
  EmptiesReconciliation,
  Product,
  SectionOffloadLine,
  SectionOffloadRecord,
} from '../types/domain';

export interface OffloadLineDraft {
  goodUnits: number;
  damagedUnits: number;
  damageReason: string;
}

export interface OffloadPreviewSummary {
  lines: SectionOffloadLine[];
  totalExpectedUnits: number;
  totalGoodUnits: number;
  totalDamagedUnits: number;
  totalPhysicalUnits: number;
  totalShortageUnits: number;
  totalOverageUnits: number;
  totalGoodValueUgx: number;
  totalDamagedValueUgx: number;
  totalShortageValueUgx: number;
  totalOverageValueUgx: number;
  shortageLineCount: number;
  overageLineCount: number;
  missingDamageReasonProducts: string[];
  empties: EmptiesReconciliation;
}

export interface ExpectedOffloadItem {
  product: Product;
  openingUnits: number;
  restockUnits: number;
  customerReturnUnits: number;
  soldPaidUnits: number;
  promoBonusUnits: number;
  /** Opening Stock Loaded + Depot Restocks + Customer Returns - Units Sold - Spot-Bonus/Promo Issued */
  expectedOffloadUnits: number;
  /** Live current on-van units (after any prior zero-out movement) */
  netUnitsNow: number;
}

/**
 * Extracts every SKU issued or moved during the active route section
 * and calculates its exact automated Expected Offload Quantity.
 */
export function computeExpectedOffloadItems(summary: RouteDaySummary): ExpectedOffloadItem[] {
  const items: ExpectedOffloadItem[] = [];

  for (const pos of summary.positions) {
    const customerReturnUnits = pos.customerReturnUnits ?? Math.max(0, pos.damageReturnUnits);
    const promoBonusUnits = pos.promoFreeUnits + pos.bonusUnits;
    const touched =
      pos.openingUnits > 0 ||
      pos.restockUnits > 0 ||
      customerReturnUnits > 0 ||
      pos.soldPaidUnits > 0 ||
      promoBonusUnits > 0;
    if (!touched) continue;

    const expectedOffloadUnits = Math.max(
      0,
      pos.openingUnits +
        pos.restockUnits +
        customerReturnUnits -
        pos.soldPaidUnits -
        promoBonusUnits
    );

    items.push({
      product: pos.product,
      openingUnits: pos.openingUnits,
      restockUnits: pos.restockUnits,
      customerReturnUnits,
      soldPaidUnits: pos.soldPaidUnits,
      promoBonusUnits,
      expectedOffloadUnits,
      netUnitsNow: pos.netUnits,
    });
  }

  return items;
}

/**
 * Computes categorized Good vs Damaged vs Empties offload totals,
 * per-SKU Stock Variance = (Good + Damaged) - Expected Offload,
 * and Financial Shortage / Overage Valuation in UGX.
 */
export function computeOffloadPreview(
  items: ExpectedOffloadItem[],
  drafts: Record<string, OffloadLineDraft>,
  emptiesInput: {
    expectedCrates: number;
    actualCrates: number;
    expectedBottles: number;
    actualBottles: number;
  }
): OffloadPreviewSummary {
  const lines: SectionOffloadLine[] = [];
  const missingDamageReasonProducts: string[] = [];

  let totalExpectedUnits = 0;
  let totalGoodUnits = 0;
  let totalDamagedUnits = 0;
  let totalShortageUnits = 0;
  let totalOverageUnits = 0;
  let totalGoodValueUgx = 0;
  let totalDamagedValueUgx = 0;
  let totalShortageValueUgx = 0;
  let totalOverageValueUgx = 0;
  let shortageLineCount = 0;
  let overageLineCount = 0;

  for (const item of items) {
    const p = item.product;
    const draft = drafts[p.id];
    const goodUnits = Math.max(0, Math.round(draft?.goodUnits ?? 0));
    const damagedUnits = Math.max(0, Math.round(draft?.damagedUnits ?? 0));
    const damageReason = (draft?.damageReason ?? '').trim();

    if (damagedUnits > 0 && !damageReason) {
      missingDamageReasonProducts.push(p.name);
    }

    const varianceUnits = goodUnits + damagedUnits - item.expectedOffloadUnits;
    const goodValueUgx = calculateStockValue(goodUnits, p);
    const damagedValueUgx = calculateStockValue(damagedUnits, p);
    const shortageValueUgx =
      varianceUnits < 0 ? calculateStockValue(Math.abs(varianceUnits), p) : 0;
    const overageValueUgx = varianceUnits > 0 ? calculateStockValue(varianceUnits, p) : 0;

    if (varianceUnits < 0) {
      totalShortageUnits += Math.abs(varianceUnits);
      totalShortageValueUgx += shortageValueUgx;
      shortageLineCount += 1;
    } else if (varianceUnits > 0) {
      totalOverageUnits += varianceUnits;
      totalOverageValueUgx += overageValueUgx;
      overageLineCount += 1;
    }

    totalExpectedUnits += item.expectedOffloadUnits;
    totalGoodUnits += goodUnits;
    totalDamagedUnits += damagedUnits;
    totalGoodValueUgx += goodValueUgx;
    totalDamagedValueUgx += damagedValueUgx;

    lines.push({
      productId: p.id,
      productCode: p.code,
      productName: p.name,
      unitsPerCaseSnapshot: p.unitsPerCase,
      cesPriceSnapshot: p.cesPrice,
      outPriceSnapshot: p.outPrice,
      openingUnits: item.openingUnits,
      restockUnits: item.restockUnits,
      customerReturnUnits: item.customerReturnUnits,
      soldPaidUnits: item.soldPaidUnits,
      promoBonusUnits: item.promoBonusUnits,
      expectedOffloadUnits: item.expectedOffloadUnits,
      goodUnits,
      damagedUnits,
      damageReason: damagedUnits > 0 ? damageReason : undefined,
      varianceUnits,
      shortageValueUgx,
      overageValueUgx,
      goodValueUgx,
      damagedValueUgx,
    });
  }

  const expectedCrates = Math.max(0, Math.round(emptiesInput.expectedCrates));
  const actualCrates = Math.max(0, Math.round(emptiesInput.actualCrates));
  const expectedBottles = Math.max(0, Math.round(emptiesInput.expectedBottles));
  const actualBottles = Math.max(0, Math.round(emptiesInput.actualBottles));

  return {
    lines,
    totalExpectedUnits,
    totalGoodUnits,
    totalDamagedUnits,
    totalPhysicalUnits: totalGoodUnits + totalDamagedUnits,
    totalShortageUnits,
    totalOverageUnits,
    totalGoodValueUgx,
    totalDamagedValueUgx,
    totalShortageValueUgx,
    totalOverageValueUgx,
    shortageLineCount,
    overageLineCount,
    missingDamageReasonProducts,
    empties: {
      expectedCrates,
      actualCrates,
      cratesVariance: actualCrates - expectedCrates,
      expectedBottles,
      actualBottles,
      bottlesVariance: actualBottles - expectedBottles,
    },
  };
}

/**
 * Generates a crisp WhatsApp / SMS / printable plain-text Section Offload Summary Slip.
 */
export function buildSectionOffloadSlipText(
  offload: SectionOffloadRecord,
  settings: AppSettings
): string {
  const slipRef = `#OF-${offload.dayId}-${String(offload.slipNumber).padStart(2, '0')}`;
  const lines: string[] = [
    'STOCKPULSE SECTION OFFLOAD SLIP',
    `Slip: ${slipRef} | Status: CLOSED & RECONCILED`,
    `Date: ${formatRouteDate(offload.dayId)} (${formatTime(offload.createdAt)})`,
    `Depot: ${settings.depotName}`,
    `Route / Section: ${settings.routeLabel || 'Route 01'}`,
  ];

  if (settings.salesmanName) lines.push(`Salesman: ${settings.salesmanName}`);
  lines.push(`Depot Storekeeper: ${offload.storekeeperName} (PIN Verified)`);
  lines.push('--------------------------------');

  lines.push('SUMMARY');
  lines.push(`Good / Resellable Returned: ${formatUgx(offload.totalGoodValueUgx)}`);
  lines.push(`Damaged / Quarantine Log: ${formatUgx(offload.totalDamagedValueUgx)}`);
  lines.push(
    `Stock Shortages: -${formatUgx(offload.totalShortageValueUgx)} (${offload.totalShortageUnits} units)`
  );
  if (offload.totalOverageValueUgx > 0) {
    lines.push(
      `Stock Overages: +${formatUgx(offload.totalOverageValueUgx)} (${offload.totalOverageUnits} units)`
    );
  }
  lines.push('');

  lines.push('EMPTIES RECONCILIATION');
  const cv = offload.empties.cratesVariance;
  const bv = offload.empties.bottlesVariance;
  lines.push(
    `Empty Crates: Exp ${offload.empties.expectedCrates} | Offloaded ${offload.empties.actualCrates} (${cv === 0 ? 'Balanced' : cv > 0 ? `+${cv}` : cv})`
  );
  lines.push(
    `Returnable Bottles: Exp ${offload.empties.expectedBottles} | Offloaded ${offload.empties.actualBottles} (${bv === 0 ? 'Balanced' : bv > 0 ? `+${bv}` : bv})`
  );
  lines.push('');

  lines.push('ITEMIZED OFFLOAD');
  for (const row of offload.lines) {
    const expStr = formatCasesAndOut(row.expectedOffloadUnits, row.unitsPerCaseSnapshot);
    const goodStr = formatCasesAndOut(row.goodUnits, row.unitsPerCaseSnapshot);
    const dmgStr = formatCasesAndOut(row.damagedUnits, row.unitsPerCaseSnapshot);
    const varTag =
      row.varianceUnits === 0
        ? '[EXACT]'
        : row.varianceUnits < 0
          ? `[SHORT ${formatCasesAndOut(row.varianceUnits, row.unitsPerCaseSnapshot)} / -${formatUgx(row.shortageValueUgx)}]`
          : `[OVER +${formatCasesAndOut(row.varianceUnits, row.unitsPerCaseSnapshot)} / +${formatUgx(row.overageValueUgx)}]`;
    lines.push(
      `${formatSkuCode(row.productCode)} ${row.productName}: Exp ${expStr} | Good ${goodStr} | Dmg ${dmgStr} ${varTag}`
    );
    if (row.damagedUnits > 0 && row.damageReason) {
      lines.push(`  Quarantine Reason: ${row.damageReason}`);
    }
  }

  if (offload.note) {
    lines.push('');
    lines.push(`Note: ${offload.note}`);
  }

  lines.push('--------------------------------');
  lines.push('Active van inventory reset to 0.');
  lines.push('Section ledger locked: Closed & Reconciled.');

  return lines.join('\n');
}
