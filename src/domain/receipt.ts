import { formatDateTime, formatUgx } from './format';
import { computeVatBreakdown } from './efris';
import { PRICE_TIER_LABELS } from './pricing';
import { formatCasesAndOut } from './units';
import type { AppSettings, PaymentCollection, SaleRecord } from '../types/domain';

/** Normalize Ugandan phone numbers to international WhatsApp digits (e.g., 0772123456 -> 256772123456) */
export function normalizeUgandaPhone(rawPhone?: string | null): string {
  if (!rawPhone) return '';
  const digits = rawPhone.replace(/\D+/g, '');
  if (!digits) return '';
  if (digits.startsWith('256') && digits.length >= 11) return digits;
  if (digits.startsWith('0') && digits.length === 10) return `256${digits.slice(1)}`;
  if (digits.length === 9 && (digits.startsWith('7') || digits.startsWith('3') || digits.startsWith('4'))) {
    return `256${digits}`;
  }
  return digits;
}

export function buildWhatsAppUrl(text: string, phone?: string | null): string {
  const normalized = normalizeUgandaPhone(phone);
  const encoded = encodeURIComponent(text);
  if (normalized) {
    return `https://wa.me/${normalized}?text=${encoded}`;
  }
  return `https://wa.me/?text=${encoded}`;
}

export function buildWhatsAppSaleReceipt(params: {
  sale: SaleRecord;
  settings: AppSettings;
  shopPhone?: string;
  currentBalanceUgx?: number;
  overdueUgx?: number;
}): string {
  const { sale, settings, currentBalanceUgx, overdueUgx } = params;
  const vat = computeVatBreakdown(
    sale.totalBillUgx,
    settings.vatEnabled !== false,
    sale.vatRatePct ?? settings.vatRatePct ?? 18
  );
  const tierLabel = sale.priceTier ? PRICE_TIER_LABELS[sale.priceTier] : 'Wholesale';
  const lines: string[] = [];

  lines.push(`*${settings.depotName || 'StockPulse Distribution'}*`);
  if (settings.companyTin) lines.push(`TIN: ${settings.companyTin}`);
  lines.push(
    `Route: ${settings.routeLabel}${settings.salesmanName ? ` | Rep: ${settings.salesmanName}` : ''}`
  );
  lines.push(`------------------------------`);
  lines.push(
    `*SALES RECEIPT #R${String(sale.receiptNumber).padStart(2, '0')}*${sale.voided ? ' [VOIDED]' : ''}`
  );
  lines.push(`Shop: ${sale.shopName}`);
  lines.push(`Date: ${formatDateTime(sale.createdAt)}`);
  lines.push(`Price Tier: ${tierLabel}`);
  lines.push(`------------------------------`);

  if (sale.paidLines.length > 0) {
    lines.push(`*ITEMS*`);
    for (const l of sale.paidLines) {
      const qtyStr = formatCasesAndOut(l.paidUnits, l.unitsPerCaseSnapshot);
      const unitInfo =
        l.paidOuts > 0
          ? `Ces ${formatUgx(l.cesPriceSnapshot, false)} / Out ${formatUgx(l.outPriceSnapshot, false)}`
          : `${l.paidCases} x ${formatUgx(l.cesPriceSnapshot, false)}`;
      lines.push(`- ${l.productName}`);
      lines.push(`  ${qtyStr} (${unitInfo}) = ${formatUgx(l.lineValueUgx)}`);
    }
  }

  if (sale.promoBonusLines.length > 0) {
    lines.push(``);
    lines.push(`*PROMO BONUS (FREE)*`);
    for (const b of sale.promoBonusLines) {
      lines.push(
        `- ${b.productName}: +${formatCasesAndOut(b.bonusUnits, b.unitsPerCaseSnapshot)} (0 UGX)`
      );
    }
  }

  if (sale.manualBonusLines.length > 0) {
    lines.push(``);
    lines.push(`*MANUAL BONUS (FREE)*`);
    for (const b of sale.manualBonusLines) {
      lines.push(
        `- ${b.productName}: +${formatCasesAndOut(b.bonusUnits, b.unitsPerCaseSnapshot)} (0 UGX)`
      );
    }
  }

  lines.push(`------------------------------`);
  if (settings.vatEnabled !== false) {
    lines.push(`Net Subtotal: ${formatUgx(vat.netSubtotalUgx)}`);
    lines.push(`VAT (${vat.vatRatePct}% incl.): ${formatUgx(vat.vatAmountUgx)}`);
  }
  lines.push(`*TOTAL BILL: ${formatUgx(sale.totalBillUgx)}*`);
  lines.push(
    `Paid (${sale.payment.method.toUpperCase()}): Cash ${formatUgx(sale.payment.cashAmount, false)} | MoMo ${formatUgx(sale.payment.momoAmount, false)} | Credit ${formatUgx(sale.payment.creditAmount, false)}`
  );
  if (sale.payment.reference) lines.push(`Ref: ${sale.payment.reference}`);
  if (sale.creditOverrideUsed) {
    lines.push(`Credit Override: Approved (${sale.creditOverrideReason || 'Supervisor'})`);
  }

  const displayBalance =
    typeof currentBalanceUgx === 'number'
      ? currentBalanceUgx
      : typeof sale.updatedBalanceUgx === 'number'
        ? sale.updatedBalanceUgx
        : undefined;
  if (typeof displayBalance === 'number') {
    lines.push(`*Updated Credit Balance: ${formatUgx(displayBalance)}*`);
    if (typeof overdueUgx === 'number' && overdueUgx > 0) {
      lines.push(`(Overdue portion: ${formatUgx(overdueUgx)})`);
    }
  }

  if (sale.efris) {
    lines.push(`------------------------------`);
    lines.push(`*EFRIS TAX DETAILS*`);
    if (sale.efris.status === 'fiscalized' && sale.efris.fdn) {
      lines.push(`FDN: ${sale.efris.fdn}`);
      lines.push(`Verify Code: ${sale.efris.verificationCode}`);
    } else if (sale.efris.status === 'exempt') {
      lines.push(`Tax Status: VAT Exempt`);
    } else {
      lines.push(`Status: Pending URA EFRIS Sync`);
      lines.push(`Local Ref: ${sale.efris.localRef}`);
      lines.push(`Token: ${sale.efris.verificationCode}`);
    }
  }

  lines.push(``);
  lines.push(`Thank you for your business!`);
  return lines.join('\n');
}

export function buildWhatsAppPaymentReceipt(params: {
  payment: PaymentCollection;
  settings: AppSettings;
  overdueUgx?: number;
}): string {
  const { payment, settings, overdueUgx } = params;
  const lines: string[] = [];
  lines.push(`*${settings.depotName || 'StockPulse Distribution'}*`);
  if (settings.companyTin) lines.push(`TIN: ${settings.companyTin}`);
  lines.push(`------------------------------`);
  lines.push(
    `*PAYMENT RECEIPT #P${String(payment.receiptNumber).padStart(2, '0')}*${payment.voided ? ' [VOIDED]' : ''}`
  );
  lines.push(`Shop: ${payment.shopName}`);
  lines.push(`Date: ${formatDateTime(payment.createdAt)}`);
  lines.push(`Method: ${payment.method === 'momo' ? 'MTN/Airtel Mobile Money' : 'Cash'}`);
  if (payment.reference) lines.push(`Ref: ${payment.reference}`);
  lines.push(`------------------------------`);
  lines.push(`Previous Balance: ${formatUgx(payment.previousBalanceUgx)}`);
  lines.push(`*Payment Received: ${formatUgx(payment.amountUgx)}*`);
  lines.push(`*Updated Balance: ${formatUgx(payment.updatedBalanceUgx)}*`);
  if (typeof overdueUgx === 'number' && overdueUgx > 0) {
    lines.push(`(Overdue remaining: ${formatUgx(overdueUgx)})`);
  }
  if (payment.note) lines.push(`Note: ${payment.note}`);
  lines.push(``);
  lines.push(`Thank you for your payment!`);
  return lines.join('\n');
}

/* -------------------- Monospace 58mm (32 cols) / 80mm (48 cols) Layout -------------------- */

function padBetween(left: string, right: string, width: number): string {
  const cleanLeft = left.replace(/\s+/g, ' ');
  const maxLeft = Math.max(4, width - right.length - 1);
  const clippedLeft = cleanLeft.length > maxLeft ? cleanLeft.slice(0, maxLeft) : cleanLeft;
  const spaces = Math.max(1, width - clippedLeft.length - right.length);
  return `${clippedLeft}${' '.repeat(spaces)}${right}`;
}

function centerLine(text: string, width: number): string {
  if (text.length >= width) return text.slice(0, width);
  const pad = Math.floor((width - text.length) / 2);
  return `${' '.repeat(pad)}${text}`;
}

function wrapLine(text: string, width: number): string[] {
  if (text.length <= width) return [text];
  const words = text.split(' ');
  const out: string[] = [];
  let current = '';
  for (const w of words) {
    if (!current) {
      current = w;
    } else if (current.length + 1 + w.length <= width) {
      current = `${current} ${w}`;
    } else {
      out.push(current);
      current = w;
    }
  }
  if (current) out.push(current);
  return out;
}

export function formatThermalSaleLines(params: {
  sale: SaleRecord;
  settings: AppSettings;
  paperWidth: '58mm' | '80mm';
  currentBalanceUgx?: number;
}): string[] {
  const { sale, settings, paperWidth, currentBalanceUgx } = params;
  const W = paperWidth === '80mm' ? 48 : 32;
  const sep = '-'.repeat(W);
  const eq = '='.repeat(W);
  const vat = computeVatBreakdown(
    sale.totalBillUgx,
    settings.vatEnabled !== false,
    sale.vatRatePct ?? settings.vatRatePct ?? 18
  );
  const tierLabel = sale.priceTier ? PRICE_TIER_LABELS[sale.priceTier] : 'Wholesale';

  const out: string[] = [];
  out.push(centerLine(settings.depotName || 'STOCKPULSE', W));
  if (settings.companyTin) out.push(centerLine(`TIN: ${settings.companyTin}`, W));
  out.push(centerLine(`Route: ${settings.routeLabel}`, W));
  if (settings.salesmanName) out.push(centerLine(`Rep: ${settings.salesmanName}`, W));
  out.push(eq);
  out.push(
    padBetween(
      `RCT #R${String(sale.receiptNumber).padStart(2, '0')}`,
      sale.voided ? 'VOIDED' : tierLabel.toUpperCase(),
      W
    )
  );
  out.push(...wrapLine(`Shop: ${sale.shopName}`, W));
  out.push(`Date: ${formatDateTime(sale.createdAt)}`);
  out.push(sep);

  if (sale.paidLines.length > 0) {
    out.push(padBetween('ITEM / QTY', 'UGX', W));
    out.push(sep);
    for (const l of sale.paidLines) {
      out.push(...wrapLine(l.productName, W));
      const qty = formatCasesAndOut(l.paidUnits, l.unitsPerCaseSnapshot);
      out.push(padBetween(`  ${qty}`, formatUgx(l.lineValueUgx, false), W));
    }
  }

  const allBonuses = [...sale.promoBonusLines, ...sale.manualBonusLines];
  if (allBonuses.length > 0) {
    out.push(sep);
    out.push('FREE BONUSES:');
    for (const b of allBonuses) {
      out.push(...wrapLine(`  ${b.productName}`, W));
      out.push(
        padBetween(
          `  +${formatCasesAndOut(b.bonusUnits, b.unitsPerCaseSnapshot)} (${b.source === 'promo' ? 'PRM' : 'MAN'})`,
          '0',
          W
        )
      );
    }
  }

  out.push(eq);
  if (settings.vatEnabled !== false) {
    out.push(padBetween('NET SUBTOTAL', formatUgx(vat.netSubtotalUgx, false), W));
    out.push(padBetween(`VAT (${vat.vatRatePct}% INCL)`, formatUgx(vat.vatAmountUgx, false), W));
  }
  out.push(padBetween('TOTAL BILL (UGX)', formatUgx(sale.totalBillUgx, false), W));
  out.push(sep);
  out.push(padBetween('CASH PAID', formatUgx(sale.payment.cashAmount, false), W));
  out.push(padBetween('MOBILE MONEY', formatUgx(sale.payment.momoAmount, false), W));
  out.push(padBetween('SHOP CREDIT', formatUgx(sale.payment.creditAmount, false), W));
  if (sale.payment.reference) out.push(...wrapLine(`Ref: ${sale.payment.reference}`, W));

  const bal =
    typeof currentBalanceUgx === 'number' ? currentBalanceUgx : sale.updatedBalanceUgx;
  if (typeof bal === 'number') {
    out.push(sep);
    out.push(padBetween('UPDATED BALANCE', formatUgx(bal, false), W));
  }

  if (sale.efris) {
    out.push(sep);
    out.push(centerLine('EFRIS TAX SUMMARY', W));
    if (sale.efris.status === 'fiscalized' && sale.efris.fdn) {
      out.push(`FDN: ${sale.efris.fdn}`);
      out.push(`Code: ${sale.efris.verificationCode}`);
    } else if (sale.efris.status === 'exempt') {
      out.push(centerLine('VAT EXEMPT', W));
    } else {
      out.push(centerLine('PENDING URA EFRIS SYNC', W));
      out.push(`Ref: ${sale.efris.localRef}`);
      out.push(`Token: ${sale.efris.verificationCode}`);
    }
  }

  out.push(sep);
  out.push('');
  out.push(`Driver/Rep Sig: ${'_'.repeat(Math.max(8, W - 16))}`);
  out.push('');
  out.push(`Shopkeeper Sig: ${'_'.repeat(Math.max(8, W - 16))}`);
  out.push('');
  out.push(centerLine('THANK YOU FOR YOUR BUSINESS', W));
  out.push('');
  out.push('');
  return out;
}

export function formatThermalPaymentLines(params: {
  payment: PaymentCollection;
  settings: AppSettings;
  paperWidth: '58mm' | '80mm';
}): string[] {
  const { payment, settings, paperWidth } = params;
  const W = paperWidth === '80mm' ? 48 : 32;
  const sep = '-'.repeat(W);
  const eq = '='.repeat(W);

  const out: string[] = [];
  out.push(centerLine(settings.depotName || 'STOCKPULSE', W));
  if (settings.companyTin) out.push(centerLine(`TIN: ${settings.companyTin}`, W));
  out.push(eq);
  out.push(
    padBetween(
      `PMT #P${String(payment.receiptNumber).padStart(2, '0')}`,
      payment.voided ? 'VOIDED' : payment.method.toUpperCase(),
      W
    )
  );
  out.push(...wrapLine(`Shop: ${payment.shopName}`, W));
  out.push(`Date: ${formatDateTime(payment.createdAt)}`);
  if (payment.reference) out.push(...wrapLine(`Ref: ${payment.reference}`, W));
  out.push(sep);
  out.push(padBetween('PREVIOUS BALANCE', formatUgx(payment.previousBalanceUgx, false), W));
  out.push(padBetween('PAYMENT RECEIVED', formatUgx(payment.amountUgx, false), W));
  out.push(eq);
  out.push(padBetween('UPDATED BALANCE', formatUgx(payment.updatedBalanceUgx, false), W));
  out.push(sep);
  out.push('');
  out.push(`Driver/Rep Sig: ${'_'.repeat(Math.max(8, W - 16))}`);
  out.push('');
  out.push(`Shopkeeper Sig: ${'_'.repeat(Math.max(8, W - 16))}`);
  out.push('');
  out.push(centerLine('THANK YOU FOR YOUR PAYMENT', W));
  out.push('');
  out.push('');
  return out;
}
