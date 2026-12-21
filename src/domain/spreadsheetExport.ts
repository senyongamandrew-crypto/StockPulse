import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import * as XLSX from 'xlsx';
import type { CashReconciliationSummary, StockAuditSummary } from './audit';
import { EXPENSE_CATEGORY_LABELS } from './expenses';
import { formatTime } from './format';
import type {
  AppSettings,
  CashDeposit,
  FieldExpense,
  SaleRecord,
  SectionOffloadRecord,
} from '../types/domain';

export type CellValue = string | number;

export interface SpreadsheetSheet {
  name: string;
  headers: string[];
  rows: CellValue[][];
}

export interface ExportDataset {
  baseFilename: string;
  title: string;
  shareText: string;
  sheets: SpreadsheetSheet[];
}

export const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const CSV_MIME = 'text/csv;charset=utf-8';

/** Split total base units into signed integer (cases, looseUnits) — never mixed text strings */
export function splitCasesUnits(
  totalUnits: number,
  unitsPerCase: number
): { cases: number; units: number } {
  const safeMult = Math.max(1, Math.round(unitsPerCase || 1));
  const rounded = Math.round(totalUnits);
  const sign = rounded < 0 ? -1 : 1;
  const abs = Math.abs(rounded);
  return {
    cases: sign * Math.floor(abs / safeMult),
    units: sign * (abs % safeMult),
  };
}

/** Excel forbids \ / ? * [ ] : and limits sheet names to 31 chars */
export function sanitizeSheetName(name: string): string {
  const cleaned = name.replace(/[\\/?*[\]:]/g, ' ').replace(/\s+/g, ' ').trim();
  return (cleaned || 'Sheet').slice(0, 31);
}

/** RFC 4180 CSV serializer preserving pure unquoted numbers */
export function toCsvString(headers: string[], rows: CellValue[][]): string {
  const escapeCell = (val: CellValue): string => {
    if (typeof val === 'number') {
      return Number.isFinite(val) ? String(val) : '';
    }
    const str = String(val ?? '');
    if (/[",\r\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const lines = [headers, ...rows].map((row) => row.map(escapeCell).join(','));
  return lines.join('\r\n');
}

/** Clean Tab-Separated Values (TSV) serializer for one-tap paste into Google Sheets / Excel */
export function toTsvString(headers: string[], rows: CellValue[][]): string {
  const cleanCell = (val: CellValue): string => {
    if (typeof val === 'number') {
      return Number.isFinite(val) ? String(val) : '';
    }
    return String(val ?? '').replace(/[\t\r\n]+/g, ' ').trim();
  };
  const lines = [headers, ...rows].map((row) => row.map(cleanCell).join('\t'));
  return lines.join('\n');
}

/** Builds a real Excel (.xlsx) workbook Uint8Array with auto-sized column widths */
export function buildXlsxBytes(sheets: SpreadsheetSheet[]): Uint8Array {
  const wb = XLSX.utils.book_new();
  const usedNames = new Set<string>();

  for (const sheet of sheets) {
    let sheetName = sanitizeSheetName(sheet.name);
    let suffix = 2;
    while (usedNames.has(sheetName)) {
      const tag = ` (${suffix})`;
      sheetName = `${sanitizeSheetName(sheet.name).slice(0, 31 - tag.length)}${tag}`;
      suffix += 1;
    }
    usedNames.add(sheetName);

    const aoa: CellValue[][] = [sheet.headers, ...sheet.rows];
    const ws = XLSX.utils.aoa_to_sheet(aoa);

    // Auto-calculate readable column widths from headers & values
    const colWidths = sheet.headers.map((header, colIdx) => {
      let maxLen = String(header ?? '').length;
      for (const row of sheet.rows) {
        const cellLen = String(row[colIdx] ?? '').length;
        if (cellLen > maxLen) maxLen = cellLen;
      }
      return { wch: Math.min(42, Math.max(11, maxLen + 2)) };
    });
    ws['!cols'] = colWidths;

    XLSX.utils.book_append_sheet(wb, ws, sheetName);
  }

  const out = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer | Uint8Array;
  return out instanceof Uint8Array ? out : new Uint8Array(out);
}

/* -------------------- 1. Section Offload Slip Dataset -------------------- */

export const SECTION_OFFLOAD_HEADERS: string[] = [
  'Slip ID',
  'Date',
  'Time',
  'Depot',
  'Route / Section',
  'Item Code',
  'Product Name',
  'Expected Cases',
  'Expected Units',
  'Good Cases',
  'Good Units',
  'Damaged Cases',
  'Damaged Units',
  'Variance Cases',
  'Variance Units',
  'Status',
  'Shortage Value (UGX)',
];

export function buildSectionOffloadDataset(
  offload: SectionOffloadRecord,
  settings: AppSettings
): ExportDataset {
  const slipId = `OF-${offload.dayId}-${String(offload.slipNumber).padStart(2, '0')}`;
  const timeStr = formatTime(offload.createdAt);
  const depot = settings.depotName || 'Main Depot';
  const route = settings.routeLabel || 'Route 01';

  const rows: CellValue[][] = offload.lines.map((line) => {
    const exp = splitCasesUnits(line.expectedOffloadUnits, line.unitsPerCaseSnapshot);
    const good = splitCasesUnits(line.goodUnits, line.unitsPerCaseSnapshot);
    const dmg = splitCasesUnits(line.damagedUnits, line.unitsPerCaseSnapshot);
    const variance = splitCasesUnits(line.varianceUnits, line.unitsPerCaseSnapshot);
    const status =
      line.varianceUnits === 0
        ? 'Exact'
        : line.varianceUnits < 0
          ? 'Shortage'
          : 'Overage';

    return [
      slipId,
      offload.dayId,
      timeStr,
      depot,
      route,
      line.productCode,
      line.productName,
      exp.cases,
      exp.units,
      good.cases,
      good.units,
      dmg.cases,
      dmg.units,
      variance.cases,
      variance.units,
      status,
      line.shortageValueUgx,
    ];
  });

  // Sheet 2: Summary & Empties
  const summaryRows: CellValue[][] = [
    ['Slip ID', slipId, '', ''],
    ['Date', offload.dayId, '', ''],
    ['Time', timeStr, '', ''],
    ['Depot', depot, '', ''],
    ['Route / Section', route, '', ''],
    ['Salesman', settings.salesmanName || '', '', ''],
    ['Notes', offload.note || '', '', ''],
    ['', '', '', ''],
    ['Value Totals (UGX)', 'Amount (UGX)', 'Total Base Units', ''],
    ['Good Returned Value', offload.totalGoodValueUgx, offload.totalGoodUnits, ''],
    ['Damaged Value', offload.totalDamagedValueUgx, offload.totalDamagedUnits, ''],
    ['Total Shortage Value', offload.totalShortageValueUgx, offload.totalShortageUnits, ''],
    ['Total Overage Value', offload.totalOverageValueUgx, offload.totalOverageUnits, ''],
    ['Total Expected Offload Units', '', offload.totalExpectedUnits, ''],
    ['', '', '', ''],
    ['Empties Reconciliation', 'Expected', 'Offloaded', 'Variance'],
    [
      'Empty Crates',
      offload.empties.expectedCrates,
      offload.empties.actualCrates,
      offload.empties.cratesVariance,
    ],
    [
      'Returnable Bottles',
      offload.empties.expectedBottles,
      offload.empties.actualBottles,
      offload.empties.bottlesVariance,
    ],
  ];

  const damagedLines = offload.lines.filter((l) => l.damagedUnits > 0);
  if (damagedLines.length > 0) {
    summaryRows.push(['', '', '', '']);
    summaryRows.push([
      'Damaged / Quarantine Item',
      'Damaged Cases',
      'Damaged Units',
      'Reason / Value (UGX)',
    ]);
    for (const d of damagedLines) {
      const dmg = splitCasesUnits(d.damagedUnits, d.unitsPerCaseSnapshot);
      summaryRows.push([
        `${d.productCode} ${d.productName}`,
        dmg.cases,
        dmg.units,
        `${d.damageReason || 'Damaged'} (${d.damagedValueUgx})`,
      ]);
    }
  }

  return {
    baseFilename: `stockpulse-offload-${slipId}`,
    title: `StockPulse Section Offload ${slipId}`,
    shareText: `StockPulse Section Offload Slip ${slipId} (${route})`,
    sheets: [
      {
        name: 'Section Offload',
        headers: SECTION_OFFLOAD_HEADERS,
        rows,
      },
      {
        name: 'Summary & Empties',
        headers: ['Metric', 'Value', 'Count / Offloaded', 'Variance / Notes'],
        rows: summaryRows,
      },
    ],
  };
}

/* -------------------- 2. Daily Cash Balancing Dataset -------------------- */

export const DAILY_BALANCING_HEADERS: string[] = [
  'Date',
  'Route',
  'Gross Sales',
  'Discounts',
  'Net Sales',
  'Cash Sales',
  'Credit Sales',
  'Mobile Money Sales',
  'Debt Collected',
  'Bank Deposits',
  'Field Expenses',
  'Expected Cash',
  'Actual Cash Counted',
  'Variance',
];

export const EXPENSES_DEPOSITS_LOG_HEADERS: string[] = [
  'Type',
  'Category/Bank',
  'Reference ID',
  'Notes',
  'Status',
  'Amount (UGX)',
];

export const STOCK_RECONCILIATION_HEADERS: string[] = [
  'Item Code',
  'Product Name',
  'Opening Cases',
  'Opening Units',
  'Restock Cases',
  'Restock Units',
  'Paid Sold Cases',
  'Paid Sold Units',
  'Bonus Cases',
  'Bonus Units',
  'Expected Cases',
  'Expected Units',
  'Physical Cases',
  'Physical Units',
  'Variance Cases',
  'Variance Units',
  'Variance Value (UGX)',
];

export function buildDailyBalancingDataset(params: {
  dayId: string;
  settings: AppSettings;
  cash: CashReconciliationSummary;
  dayExpenses: FieldExpense[];
  dayDeposits: CashDeposit[];
  stockAudit: StockAuditSummary;
}): ExportDataset {
  const { dayId, settings, cash, dayExpenses, dayDeposits, stockAudit } = params;
  const route = settings.routeLabel || 'Route 01';

  const summaryRows: CellValue[][] = [
    [
      dayId,
      route,
      cash.grossSalesValueUgx,
      cash.totalDiscountsUgx,
      cash.netCollectibleSalesUgx,
      cash.cashSalesUgx,
      cash.totalCreditUgx,
      cash.totalMomoUgx,
      cash.totalDebtCollectedUgx,
      cash.verifiedDepositsUgx,
      cash.approvedExpensesUgx,
      cash.expectedCashUgx,
      cash.actualCashUgx === null ? '' : cash.actualCashUgx,
      cash.cashVarianceUgx === null ? '' : cash.cashVarianceUgx,
    ],
  ];

  const logRows: CellValue[][] = [];
  for (const exp of dayExpenses) {
    if (exp.voided) continue;
    logRows.push([
      'Expense',
      EXPENSE_CATEGORY_LABELS[exp.category] ?? exp.category,
      exp.reference || exp.id,
      exp.description,
      exp.approvalStatus === 'approved' ? 'Approved' : 'Pending Manager',
      exp.amountUgx,
    ]);
  }
  for (const dep of dayDeposits) {
    if (dep.voided) continue;
    logRows.push([
      'Deposit',
      dep.channelName,
      dep.referenceId || dep.id,
      dep.note || '',
      dep.verificationStatus === 'verified' ? 'Verified' : 'Pending Verification',
      dep.amountUgx,
    ]);
  }

  const stockRows: CellValue[][] = stockAudit.rows.map((row) => {
    const pos = row.position;
    const u = pos.product.unitsPerCase;
    const open = splitCasesUnits(pos.openingUnits, u);
    const restock = splitCasesUnits(pos.restockUnits, u);
    const sold = splitCasesUnits(pos.soldPaidUnits, u);
    const bonus = splitCasesUnits(row.totalBonusUnits, u);
    const exp = splitCasesUnits(row.expectedUnits, u);
    const phys = row.physicalUnits !== null ? splitCasesUnits(row.physicalUnits, u) : null;
    const variance = row.varianceUnits !== null ? splitCasesUnits(row.varianceUnits, u) : null;

    return [
      pos.product.code,
      pos.product.name,
      open.cases,
      open.units,
      restock.cases,
      restock.units,
      sold.cases,
      sold.units,
      bonus.cases,
      bonus.units,
      exp.cases,
      exp.units,
      phys ? phys.cases : '',
      phys ? phys.units : '',
      variance ? variance.cases : '',
      variance ? variance.units : '',
      row.varianceValueUgx === null ? '' : row.varianceValueUgx,
    ];
  });

  return {
    baseFilename: `stockpulse-daily-balance-${dayId}`,
    title: `StockPulse Daily Balancing ${dayId}`,
    shareText: `StockPulse Daily Cash & Stock Balancing for ${dayId} (${route})`,
    sheets: [
      {
        name: 'Reconciliation Summary',
        headers: DAILY_BALANCING_HEADERS,
        rows: summaryRows,
      },
      {
        name: 'Field Expenses & Deposits Log',
        headers: EXPENSES_DEPOSITS_LOG_HEADERS,
        rows: logRows,
      },
      {
        name: 'Stock Reconciliation',
        headers: STOCK_RECONCILIATION_HEADERS,
        rows: stockRows,
      },
    ],
  };
}

/* -------------------- 3. Sales Reports Dataset -------------------- */

export const SALES_REPORT_HEADERS: string[] = [
  'Receipt #',
  'Date',
  'Time',
  'Shop',
  'Payment Method',
  'Gross Sales',
  'Discounts',
  'Net Sales',
  'Cash',
  'Mobile Money',
  'Credit',
  'Bonus Value',
  'Status',
  'Reference',
];

export const SALES_LINE_ITEMS_HEADERS: string[] = [
  'Receipt #',
  'Date',
  'Shop',
  'Item Code',
  'Product Name',
  'Line Type',
  'Cases',
  'Units',
  'Total Units',
  'Line Value (UGX)',
  'Status',
];

export function buildSalesReportDataset(params: {
  dayId: string;
  sales: SaleRecord[];
  settings: AppSettings;
}): ExportDataset {
  const { dayId, sales, settings } = params;
  const route = settings.routeLabel || 'Route 01';

  const summaryRows: CellValue[][] = sales.map((s) => {
    const gross =
      typeof s.grossSalesValueUgx === 'number'
        ? s.grossSalesValueUgx
        : s.totalBillUgx + (s.totalDiscountUgx ?? 0);
    const discount = Math.max(0, Math.round(s.totalDiscountUgx ?? gross - s.totalBillUgx));
    const bonusVal = s.totalPromoValueUgx + s.totalManualBonusValueUgx;
    const methodLabel =
      s.payment.method === 'cash'
        ? 'Cash'
        : s.payment.method === 'momo'
          ? 'Mobile Money'
          : s.payment.method === 'credit'
            ? 'Credit'
            : 'Split';

    return [
      s.receiptNumber,
      s.dayId,
      formatTime(s.createdAt),
      s.shopName,
      methodLabel,
      gross,
      discount,
      s.totalBillUgx,
      s.payment.cashAmount,
      s.payment.momoAmount,
      s.payment.creditAmount,
      bonusVal,
      s.voided ? 'Voided' : 'Active',
      s.payment.reference || '',
    ];
  });

  const lineRows: CellValue[][] = [];
  for (const s of sales) {
    const status = s.voided ? 'Voided' : 'Active';
    for (const p of s.paidLines) {
      const qty = splitCasesUnits(p.paidUnits, p.unitsPerCaseSnapshot);
      lineRows.push([
        s.receiptNumber,
        s.dayId,
        s.shopName,
        p.productCode,
        p.productName,
        'Paid',
        qty.cases,
        qty.units,
        p.paidUnits,
        p.lineValueUgx,
        status,
      ]);
    }
    for (const b of s.promoBonusLines) {
      const qty = splitCasesUnits(b.bonusUnits, b.unitsPerCaseSnapshot);
      lineRows.push([
        s.receiptNumber,
        s.dayId,
        s.shopName,
        b.productCode,
        b.productName,
        'Promo Bonus',
        qty.cases,
        qty.units,
        b.bonusUnits,
        b.stockValueUgx,
        status,
      ]);
    }
    for (const b of s.manualBonusLines) {
      const qty = splitCasesUnits(b.bonusUnits, b.unitsPerCaseSnapshot);
      lineRows.push([
        s.receiptNumber,
        s.dayId,
        s.shopName,
        b.productCode,
        b.productName,
        'Manual Bonus',
        qty.cases,
        qty.units,
        b.bonusUnits,
        b.stockValueUgx,
        status,
      ]);
    }
  }

  return {
    baseFilename: `stockpulse-sales-${dayId}`,
    title: `StockPulse Sales Report ${dayId}`,
    shareText: `StockPulse Sales Report for ${dayId} (${route})`,
    sheets: [
      {
        name: 'Sales Report',
        headers: SALES_REPORT_HEADERS,
        rows: summaryRows,
      },
      {
        name: 'Line Items',
        headers: SALES_LINE_ITEMS_HEADERS,
        rows: lineRows,
      },
    ],
  };
}

/* -------------------- Native Share & Cross-Platform File Export -------------------- */

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...chunk));
  }
  return btoa(parts.join(''));
}

function downloadBlob(filename: string, bytes: Uint8Array, mimeType: string): void {
  const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const blob = new Blob([buf], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export type ExportOutcome =
  | { ok: true; method: 'native_share' | 'web_share' | 'download' }
  | { ok: true; method: 'cancelled' }
  | { ok: false; error: string };

/**
 * Exports an .xlsx or .csv file:
 * - On native Android (Capacitor APK): writes to Cache and opens the native Android Share Sheet
 *   so the user can send straight to WhatsApp, Gmail, Google Drive, or open in Sheets/Excel.
 * - On mobile web: uses Web Share API with files when supported.
 * - On desktop web: triggers a standard browser file download.
 */
export async function exportSpreadsheetFile(
  dataset: ExportDataset,
  format: 'xlsx' | 'csv'
): Promise<ExportOutcome> {
  try {
    const isXlsx = format === 'xlsx';
    const filename = `${dataset.baseFilename}.${format}`;
    const mimeType = isXlsx ? XLSX_MIME : CSV_MIME;
    const primarySheet = dataset.sheets[0];

    const bytes = isXlsx
      ? buildXlsxBytes(dataset.sheets)
      : new TextEncoder().encode(toCsvString(primarySheet.headers, primarySheet.rows));

    // 1. Native Android / iOS Capacitor APK: Filesystem Cache + Native Share Sheet
    if (Capacitor.isNativePlatform()) {
      const saved = await Filesystem.writeFile({
        path: filename,
        data: uint8ToBase64(bytes),
        directory: Directory.Cache,
      });
      const uriResult = await Filesystem.getUri({
        path: filename,
        directory: Directory.Cache,
      });
      const fileUri = uriResult.uri || saved.uri;
      try {
        await Share.share({
          title: dataset.title,
          text: dataset.shareText,
          url: fileUri,
          files: [fileUri],
          dialogTitle: `Share ${format.toUpperCase()} Report`,
        });
        return { ok: true, method: 'native_share' };
      } catch (err) {
        const msg = err instanceof Error ? err.message.toLowerCase() : '';
        if (msg.includes('cancel') || msg.includes('dismiss')) {
          return { ok: true, method: 'cancelled' };
        }
        throw err;
      }
    }

    // 2. Web Share API (Android Chrome / iOS Safari file sharing)
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const file = new File([buf], filename, { type: mimeType });
      if (typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({
            title: dataset.title,
            text: dataset.shareText,
            files: [file],
          });
          return { ok: true, method: 'web_share' };
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            return { ok: true, method: 'cancelled' };
          }
          // Fall through to standard file download
        }
      }
    }

    // 3. Standard Blob download fallback (Desktop & browsers without file share)
    downloadBlob(filename, bytes, mimeType);
    return { ok: true, method: 'download' };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : `Could not export ${format.toUpperCase()} file.`,
    };
  }
}
