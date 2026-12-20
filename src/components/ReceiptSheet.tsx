import {
  Copy,
  Undo2,
  AlertTriangle,
  Gift,
  Sparkles,
  Printer,
  Share2,
  Download,
  Bluetooth,
  ShieldCheck,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { BottomSheet } from './BottomSheet';
import { formatDateTime, formatUgx } from '../domain/format';
import {
  downloadEscPosBin,
  encodeEscPosReceipt,
  isWebBluetoothSupported,
  printViaWebBluetooth,
} from '../domain/escpos';
import { PRICE_TIER_LABELS } from '../domain/pricing';
import {
  buildWhatsAppPaymentReceipt,
  buildWhatsAppSaleReceipt,
  buildWhatsAppUrl,
  formatThermalPaymentLines,
  formatThermalSaleLines,
} from '../domain/receipt';
import { copyTextToClipboard } from '../domain/report';
import { formatCasesAndOut } from '../domain/units';
import type { AppSettings, PaymentCollection, SaleRecord } from '../types/domain';

interface ReceiptSheetProps {
  sale: SaleRecord | null;
  paymentReceipt?: PaymentCollection | null;
  settings: AppSettings;
  shopPhone?: string;
  currentBalanceUgx?: number;
  overdueUgx?: number;
  onClose: () => void;
  onVoidSale?: (sale: SaleRecord, reason: string) => Promise<void>;
  onCopied: (msg?: string) => void;
  onPrintStatus?: (msg: string, tone: 'ok' | 'warn' | 'default') => void;
}

export function ReceiptSheet({
  sale,
  paymentReceipt = null,
  settings,
  shopPhone,
  currentBalanceUgx,
  overdueUgx,
  onClose,
  onVoidSale,
  onCopied,
  onPrintStatus,
}: ReceiptSheetProps) {
  const [confirmVoid, setConfirmVoid] = useState(false);
  const [voidReason, setVoidReason] = useState('Mistaken entry');
  const [voiding, setVoiding] = useState(false);
  const [showThermal, setShowThermal] = useState(false);
  const [paperWidth, setPaperWidth] = useState<'58mm' | '80mm'>(
    settings.printerPaperWidth ?? '58mm'
  );
  const [printing, setPrinting] = useState(false);
  const [printMessage, setPrintMessage] = useState<string | null>(null);

  const isOpen = Boolean(sale || paymentReceipt);

  const whatsappText = useMemo(() => {
    if (sale) {
      return buildWhatsAppSaleReceipt({
        sale,
        settings,
        shopPhone,
        currentBalanceUgx,
        overdueUgx,
      });
    }
    if (paymentReceipt) {
      return buildWhatsAppPaymentReceipt({
        payment: paymentReceipt,
        settings,
        overdueUgx,
      });
    }
    return '';
  }, [sale, paymentReceipt, settings, shopPhone, currentBalanceUgx, overdueUgx]);

  const thermalLines = useMemo(() => {
    if (sale) {
      return formatThermalSaleLines({
        sale,
        settings,
        paperWidth,
        currentBalanceUgx,
      });
    }
    if (paymentReceipt) {
      return formatThermalPaymentLines({
        payment: paymentReceipt,
        settings,
        paperWidth,
      });
    }
    return [];
  }, [sale, paymentReceipt, settings, paperWidth, currentBalanceUgx]);

  const handleClose = () => {
    setConfirmVoid(false);
    setVoidReason('Mistaken entry');
    setShowThermal(false);
    setPrintMessage(null);
    onClose();
  };

  if (!isOpen) return null;

  const title = sale
    ? `#R${String(sale.receiptNumber).padStart(2, '0')} · ${sale.shopName}`
    : `#P${String(paymentReceipt!.receiptNumber).padStart(2, '0')} · ${paymentReceipt!.shopName}`;
  const subtitle = sale
    ? `${formatDateTime(sale.createdAt)} · ${
        sale.priceTier ? PRICE_TIER_LABELS[sale.priceTier] : 'Wholesale'
      }${sale.voided ? ' · VOIDED' : ''}`
    : `${formatDateTime(paymentReceipt!.createdAt)} · Debt Payment Receipt`;

  const handleBluetoothPrint = async () => {
    setPrinting(true);
    setPrintMessage(null);
    try {
      const bytes = encodeEscPosReceipt(thermalLines);
      const res = await printViaWebBluetooth(bytes);
      if (res.ok) {
        const msg = `Printed to ${res.deviceName} (${paperWidth}).`;
        setPrintMessage(msg);
        onPrintStatus?.(msg, 'ok');
      } else {
        setPrintMessage(res.error);
        onPrintStatus?.(res.error, 'warn');
      }
    } finally {
      setPrinting(false);
    }
  };

  const handleDownloadBin = () => {
    const bytes = encodeEscPosReceipt(thermalLines);
    const name = sale
      ? `stockpulse-R${String(sale.receiptNumber).padStart(2, '0')}-${paperWidth}.bin`
      : `stockpulse-P${String(paymentReceipt!.receiptNumber).padStart(2, '0')}-${paperWidth}.bin`;
    downloadEscPosBin(name, bytes);
    onCopied(`Downloaded ${name} for ESC/POS printing.`);
  };

  return (
    <BottomSheet
      open={isOpen}
      onClose={handleClose}
      title={title}
      subtitle={subtitle}
      footer={
        confirmVoid && sale && onVoidSale ? (
          <div className="space-y-2">
            <input
              type="text"
              value={voidReason}
              onChange={(e) => setVoidReason(e.target.value)}
              placeholder="Reason for voiding receipt"
              className="min-h-[42px] w-full rounded-lg border border-danger-border bg-surface px-3 text-[13px] font-medium text-ink focus:outline-none"
            />
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setConfirmVoid(false)}
                className="min-h-[46px] rounded-xl border border-line bg-surface text-[13px] font-bold text-ink"
              >
                Keep Receipt
              </button>
              <button
                type="button"
                disabled={voiding}
                onClick={async () => {
                  setVoiding(true);
                  try {
                    await onVoidSale(sale, voidReason.trim() || 'Mistaken entry');
                    handleClose();
                  } finally {
                    setVoiding(false);
                  }
                }}
                className="min-h-[46px] rounded-xl bg-danger text-[13px] font-bold text-surface disabled:opacity-50"
              >
                {voiding ? 'Voiding...' : 'Confirm Void & Restore'}
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <a
                href={buildWhatsAppUrl(whatsappText, shopPhone)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl bg-accent px-3 text-[13px] font-bold text-surface active:bg-accent-hover"
              >
                <Share2 className="h-4 w-4" />
                Share via WhatsApp
              </a>
              <button
                type="button"
                onClick={() => setShowThermal((v) => !v)}
                className="inline-flex min-h-[46px] items-center justify-center gap-1.5 rounded-xl border border-accent-border bg-accent-soft px-3 text-[13px] font-bold text-accent"
              >
                <Printer className="h-4 w-4" />
                Thermal Receipt
              </button>
            </div>
            <div className={`grid gap-2 ${sale && !sale.voided && onVoidSale ? 'grid-cols-2' : 'grid-cols-1'}`}>
              <button
                type="button"
                onClick={async () => {
                  const ok = await copyTextToClipboard(whatsappText);
                  if (ok) onCopied('Receipt copied to clipboard.');
                }}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[12px] font-bold text-ink"
              >
                <Copy className="h-3.5 w-3.5" />
                Copy Text
              </button>
              {sale && !sale.voided && onVoidSale && (
                <button
                  type="button"
                  onClick={() => setConfirmVoid(true)}
                  className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-danger-border bg-danger-soft px-3 text-[12px] font-bold text-danger"
                >
                  <Undo2 className="h-3.5 w-3.5" />
                  Void Sale
                </button>
              )}
            </div>
          </div>
        )
      }
    >
      <div className="space-y-3.5">
        {/* ESC/POS 58mm / 80mm Bluetooth Thermal Preview */}
        {showThermal && (
          <section className="space-y-2.5 rounded-xl border border-accent-border bg-surface-subtle p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-accent">
                Bluetooth Thermal ESC/POS
              </p>
              <div className="flex overflow-hidden rounded-lg border border-line bg-surface">
                {(['58mm', '80mm'] as const).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => setPaperWidth(w)}
                    className={`min-h-[30px] px-2.5 text-[11px] font-bold ${
                      paperWidth === w ? 'bg-accent text-surface' : 'text-ink-secondary'
                    }`}
                  >
                    {w}
                  </button>
                ))}
              </div>
            </div>

            <pre className="max-h-[220px] overflow-auto rounded-lg border border-line bg-surface p-2.5 font-mono text-[10px] leading-[1.35] text-ink">
              {thermalLines.join('\n')}
            </pre>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={printing}
                onClick={() => void handleBluetoothPrint()}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg bg-accent px-2 text-[12px] font-bold text-surface disabled:opacity-50"
              >
                <Bluetooth className="h-3.5 w-3.5" />
                {printing ? 'Printing...' : 'Print Bluetooth'}
              </button>
              <button
                type="button"
                onClick={handleDownloadBin}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-line bg-surface px-2 text-[12px] font-bold text-ink"
              >
                <Download className="h-3.5 w-3.5" />
                Download .bin
              </button>
            </div>
            {!isWebBluetoothSupported() && (
              <p className="text-[10px] text-ink-muted">
                Tip: Web Bluetooth works in Android Chrome/Edge. On other browsers, use Download
                .bin with RawBT or Copy Text.
              </p>
            )}
            {printMessage && (
              <p className="rounded border border-line bg-surface px-2 py-1 text-[11px] font-semibold text-ink-secondary">
                {printMessage}
              </p>
            )}
          </section>
        )}

        {/* Sale Receipt Body */}
        {sale && (
          <>
            {sale.voided && (
              <div className="flex items-start gap-2 rounded-xl border border-danger-border bg-danger-soft p-3 text-[12px] font-semibold text-danger">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Voided{sale.voidedAt ? ` at ${formatDateTime(sale.voidedAt)}` : ''}. All paid &amp;
                  bonus stock was restored via ledger reversals.
                  {sale.voidReason ? ` Reason: ${sale.voidReason}` : ''}
                </span>
              </div>
            )}

            <section className="rounded-xl border border-line bg-surface p-3.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                Paid Items ({sale.paidLines.length})
              </p>
              {sale.paidLines.length === 0 ? (
                <p className="mt-1.5 text-[12px] text-ink-muted">None (bonus-only delivery).</p>
              ) : (
                <div className="mt-2 divide-y divide-line">
                  {sale.paidLines.map((l) => (
                    <div
                      key={l.productId}
                      className="flex items-start justify-between gap-2 py-2 first:pt-0 last:pb-0"
                    >
                      <div>
                        <p className="text-[13px] font-bold text-ink">{l.productName}</p>
                        <p className="text-[11px] text-ink-muted tabular-nums">
                          {formatCasesAndOut(l.paidUnits, l.unitsPerCaseSnapshot)} · Ces{' '}
                          {formatUgx(l.cesPriceSnapshot, false)}
                        </p>
                      </div>
                      <span className="shrink-0 text-[13px] font-extrabold text-ink tabular-nums">
                        {formatUgx(l.lineValueUgx)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {sale.promoBonusLines.length > 0 && (
              <section className="rounded-xl border border-accent-border bg-accent-soft p-3">
                <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-accent">
                  <Sparkles className="h-3.5 w-3.5" />
                  Promo Bonus (Free)
                </p>
                <div className="mt-1.5 space-y-1.5">
                  {sale.promoBonusLines.map((b, i) => (
                    <div key={`${b.promoId ?? b.productId}-${i}`} className="flex justify-between gap-2 text-[12px]">
                      <span className="font-bold text-ink">{b.productName}</span>
                      <span className="font-bold text-accent tabular-nums">
                        +{formatCasesAndOut(b.bonusUnits, b.unitsPerCaseSnapshot)} · 0 UGX
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {sale.manualBonusLines.length > 0 && (
              <section className="rounded-xl border border-line bg-surface-subtle p-3">
                <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-ink">
                  <Gift className="h-3.5 w-3.5 text-accent" />
                  Manual Field Bonus (Free)
                </p>
                <div className="mt-1.5 space-y-1.5">
                  {sale.manualBonusLines.map((b, i) => (
                    <div key={`${b.productId}-${i}`} className="flex justify-between gap-2 text-[12px]">
                      <span className="font-bold text-ink">{b.productName}</span>
                      <span className="font-bold text-accent tabular-nums">
                        +{formatCasesAndOut(b.bonusUnits, b.unitsPerCaseSnapshot)} · 0 UGX
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Totals, VAT & Credit Snapshot */}
            <section className="space-y-2 rounded-xl border border-line bg-surface-subtle/70 p-3.5 text-[12px] tabular-nums">
              {settings.vatEnabled !== false && sale.vatAmountUgx !== undefined && (
                <>
                  <div className="flex justify-between text-ink-secondary">
                    <span>Net Subtotal</span>
                    <span className="font-bold text-ink">
                      {formatUgx(sale.netSubtotalUgx ?? sale.totalBillUgx)}
                    </span>
                  </div>
                  <div className="flex justify-between text-ink-secondary">
                    <span>VAT ({sale.vatRatePct ?? 18}% incl.)</span>
                    <span className="font-bold text-ink">{formatUgx(sale.vatAmountUgx)}</span>
                  </div>
                </>
              )}
              <div className="flex items-center justify-between border-t border-line pt-2">
                <span className="font-bold text-ink">Total Bill</span>
                <span className="text-[18px] font-extrabold text-ink">
                  {formatUgx(sale.totalBillUgx)}
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2 border-t border-line pt-2 text-[11px]">
                <div>
                  <p className="font-bold uppercase text-ink-muted">Cash</p>
                  <p className="font-bold text-ink">{formatUgx(sale.payment.cashAmount, false)}</p>
                </div>
                <div>
                  <p className="font-bold uppercase text-ink-muted">MoMo</p>
                  <p className="font-bold text-ink">{formatUgx(sale.payment.momoAmount, false)}</p>
                </div>
                <div>
                  <p className="font-bold uppercase text-ink-muted">Credit</p>
                  <p className="font-bold text-ink">{formatUgx(sale.payment.creditAmount, false)}</p>
                </div>
              </div>
              {typeof sale.updatedBalanceUgx === 'number' && (
                <div className="flex justify-between border-t border-line pt-2 font-bold">
                  <span className="text-ink-secondary">Updated Credit Balance</span>
                  <span className={sale.updatedBalanceUgx > 0 ? 'text-danger' : 'text-accent'}>
                    {formatUgx(sale.updatedBalanceUgx)}
                  </span>
                </div>
              )}
            </section>

            {/* EFRIS Metadata Block */}
            {sale.efris && (
              <section className="rounded-xl border border-line bg-surface p-3 text-[11px]">
                <p className="inline-flex items-center gap-1.5 font-bold uppercase tracking-wider text-accent">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  EFRIS Tax Verification
                </p>
                <div className="mt-1.5 grid grid-cols-2 gap-1.5 tabular-nums">
                  <span className="text-ink-muted">Status:</span>
                  <span className="font-bold text-ink">
                    {sale.efris.status === 'fiscalized'
                      ? 'Fiscalized'
                      : sale.efris.status === 'exempt'
                        ? 'VAT Exempt'
                        : 'Pending URA Sync'}
                  </span>
                  <span className="text-ink-muted">Local Ref:</span>
                  <span className="font-mono font-semibold text-ink">{sale.efris.localRef}</span>
                  <span className="text-ink-muted">Token / Code:</span>
                  <span className="font-mono font-semibold text-ink">
                    {sale.efris.fdn ?? sale.efris.verificationCode}
                  </span>
                </div>
              </section>
            )}
          </>
        )}

        {/* Standalone Payment Collection Receipt Body */}
        {!sale && paymentReceipt && (
          <section className="space-y-2.5 rounded-xl border border-line bg-surface p-4 text-[13px] tabular-nums">
            <div className="flex justify-between">
              <span className="text-ink-secondary">Method</span>
              <span className="font-bold uppercase text-ink">
                {paymentReceipt.method === 'momo' ? 'MTN/Airtel MoMo' : 'Cash'}
              </span>
            </div>
            {paymentReceipt.reference && (
              <div className="flex justify-between">
                <span className="text-ink-secondary">Reference</span>
                <span className="font-bold text-ink">{paymentReceipt.reference}</span>
              </div>
            )}
            <div className="flex justify-between border-t border-line pt-2">
              <span className="text-ink-secondary">Previous Balance</span>
              <span className="font-bold text-ink">
                {formatUgx(paymentReceipt.previousBalanceUgx)}
              </span>
            </div>
            <div className="flex justify-between text-[16px]">
              <span className="font-bold text-accent">Payment Received</span>
              <span className="font-extrabold text-accent">
                {formatUgx(paymentReceipt.amountUgx)}
              </span>
            </div>
            <div className="flex justify-between border-t border-line pt-2">
              <span className="font-bold text-ink">Updated Balance</span>
              <span
                className={`font-extrabold ${
                  paymentReceipt.updatedBalanceUgx > 0 ? 'text-danger' : 'text-accent'
                }`}
              >
                {formatUgx(paymentReceipt.updatedBalanceUgx)}
              </span>
            </div>
          </section>
        )}
      </div>
    </BottomSheet>
  );
}
