import {
  AlertTriangle,
  Banknote,
  CheckCircle2,
  Gift,
  Plus,
  Smartphone,
  Sparkles,
  Trash2,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BottomSheet } from './BottomSheet';
import { QuantityStepper } from './QuantityStepper';
import { evaluateCreditGate, type ShopCreditSummary } from '../domain/credit';
import { computeVatBreakdown } from '../domain/efris';
import { formatSkuCode, formatUgx } from '../domain/format';
import { PRICE_TIER_LABELS } from '../domain/pricing';
import type { GroupPromoRewardChoice } from '../domain/promotions';
import {
  formatCasesAndOut,
  fromBaseUnits,
  isCaseOnly,
  toBaseUnits,
} from '../domain/units';
import type {
  PaymentMethod,
  PriceTier,
  Product,
  SaleBonusLine,
  SalePaidLine,
  SalePayment,
} from '../types/domain';
import type { RouteDaySummary } from '../domain/ledger';

interface CheckoutSheetProps {
  open: boolean;
  onClose: () => void;
  nextReceiptNumber: number;
  shopName: string;
  onShopNameChange: (val: string) => void;
  priceTier?: PriceTier;
  shopCredit?: ShopCreditSummary | null;
  vatEnabled?: boolean;
  vatRatePct?: number;
  maxDiscountPct?: number;
  products: Product[];
  summary: RouteDaySummary;
  paidLines: SalePaidLine[];
  promoBonusLines: SaleBonusLine[];
  groupRewardChoices?: GroupPromoRewardChoice[];
  onSelectPromoReward?: (promoId: string, productId: string) => void;
  manualBonusLines: SaleBonusLine[];
  totalBillUgx: number;
  totalBonusValueUgx: number;
  shortages: Array<{
    productName: string;
    neededUnits: number;
    availableUnits: number;
    unitsPerCase: number;
    paidUnits: number;
    bonusUnits: number;
  }>;
  onUpdateManualBonus: (productId: string, nextUnits: number) => void;
  onRemovePaidLine: (productId: string) => void;
  onConfirmCheckout: (
    payment: SalePayment,
    note?: string,
    override?: { code: string; reason: string },
    discount?: {
      paidLines: SalePaidLine[];
      grossSalesValueUgx: number;
      totalDiscountUgx: number;
      orderDiscountPct: number;
      discountOverrideCode?: string;
      discountOverrideReason?: string;
    }
  ) => Promise<{ ok: boolean; error?: string }>;
}

const METHODS: ReadonlyArray<{
  id: PaymentMethod;
  label: string;
  Icon: typeof Banknote;
}> = [
  { id: 'cash', label: 'Cash', Icon: Banknote },
  { id: 'momo', label: 'MoMo', Icon: Smartphone },
  { id: 'credit', label: 'Credit', Icon: UserCheck },
  { id: 'split', label: 'Split', Icon: Wallet },
];

export function CheckoutSheet({
  open,
  onClose,
  nextReceiptNumber,
  shopName,
  onShopNameChange,
  priceTier = 'wholesale',
  shopCredit = null,
  vatEnabled = true,
  vatRatePct = 18,
  maxDiscountPct = 5,
  products,
  summary,
  paidLines,
  promoBonusLines,
  groupRewardChoices = [],
  onSelectPromoReward,
  manualBonusLines,
  totalBillUgx: grossBillUgx,
  totalBonusValueUgx,
  shortages,
  onUpdateManualBonus,
  onRemovePaidLine,
  onConfirmCheckout,
}: CheckoutSheetProps) {
  const [method, setMethod] = useState<PaymentMethod>('cash');
  const [cashTenderedInput, setCashTenderedInput] = useState('');
  const [splitCash, setSplitCash] = useState('');
  const [splitMomo, setSplitMomo] = useState('');
  const [splitCredit, setSplitCredit] = useState('');
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const [overrideCode, setOverrideCode] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [lineDiscounts, setLineDiscounts] = useState<Record<string, string>>({});
  const [orderDiscountPctInput, setOrderDiscountPctInput] = useState('');
  const [discountPin, setDiscountPin] = useState('');
  const [discountReason, setDiscountReason] = useState('');
  const [showAddBonusPicker, setShowAddBonusPicker] = useState(false);
  const [bonusSkuId, setBonusSkuId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const manualCasesAnchor = useRef<Map<string, number>>(new Map());

  // Compute live per-line + order-level discounts (against standard tier gross prices)
  const discountedCalc = useMemo(() => {
    const orderPct = Math.min(100, Math.max(0, Number(orderDiscountPctInput) || 0));
    let maxLinePct = 0;
    let grossSum = 0;
    let totalDisc = 0;
    const adjustedLines: SalePaidLine[] = paidLines.map((l) => {
      const lineGross = l.lineValueUgx;
      const linePct = Math.min(100, Math.max(0, Number(lineDiscounts[l.productId]) || 0));
      const effectiveLinePct = Math.max(linePct, orderPct);
      maxLinePct = Math.max(maxLinePct, effectiveLinePct);
      const discUgx = Math.round((lineGross * effectiveLinePct) / 100);
      const netVal = Math.max(0, lineGross - discUgx);
      grossSum += lineGross;
      totalDisc += discUgx;
      return {
        ...l,
        grossLineValueUgx: lineGross,
        discountPct: effectiveLinePct > 0 ? effectiveLinePct : undefined,
        discountUgx: discUgx > 0 ? discUgx : undefined,
        lineValueUgx: netVal,
      };
    });
    const netBill = Math.max(0, grossSum - totalDisc);
    const effectiveOrderPct =
      grossSum > 0 ? Math.round((totalDisc / grossSum) * 1000) / 10 : 0;
    const requiresDiscountPin =
      totalDisc > 0 && (effectiveOrderPct > maxDiscountPct || maxLinePct > maxDiscountPct);
    return {
      adjustedLines,
      grossSalesValueUgx: grossSum,
      totalDiscountUgx: totalDisc,
      orderDiscountPct: effectiveOrderPct,
      netBillUgx: netBill,
      requiresDiscountPin,
    };
  }, [paidLines, lineDiscounts, orderDiscountPctInput, maxDiscountPct]);

  const totalBillUgx = discountedCalc.netBillUgx;
  const discountBlockedWithoutPin =
    discountedCalc.requiresDiscountPin && !discountPin.trim() && !overrideCode.trim();

  useEffect(() => {
    if (!open) return;
    setError(null);
    setMethod('cash');
    setCashTenderedInput('');
    setSplitCash(String(grossBillUgx));
    setSplitMomo('0');
    setSplitCredit('0');
    setReference('');
    setNote('');
    setOverrideCode('');
    setOverrideReason('');
    setLineDiscounts({});
    setOrderDiscountPctInput('');
    setDiscountPin('');
    setDiscountReason('');
    setShowAddBonusPicker(false);
    setBonusSkuId(products[0]?.id ?? '');
  }, [open, grossBillUgx, products]);

  const productById = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products]
  );

  const cashTendered = Math.max(0, Math.round(Number(cashTenderedInput) || 0));
  const changeDue =
    method === 'cash' && cashTenderedInput.trim() !== ''
      ? cashTendered - totalBillUgx
      : null;

  const sCash = Math.max(0, Math.round(Number(splitCash) || 0));
  const sMomo = Math.max(0, Math.round(Number(splitMomo) || 0));
  const sCredit = Math.max(0, Math.round(Number(splitCredit) || 0));
  const splitRemaining = totalBillUgx - (sCash + sMomo + sCredit);

  const vat = useMemo(
    () => computeVatBreakdown(totalBillUgx, vatEnabled, vatRatePct),
    [totalBillUgx, vatEnabled, vatRatePct]
  );

  const plannedCreditAmount =
    totalBillUgx === 0
      ? 0
      : method === 'credit'
        ? totalBillUgx
        : method === 'split'
          ? sCredit
          : 0;

  const creditGate = useMemo(() => {
    if (!shopCredit || plannedCreditAmount <= 0) return null;
    return evaluateCreditGate({
      creditRequestedUgx: plannedCreditAmount,
      creditSummary: shopCredit,
    });
  }, [shopCredit, plannedCreditAmount]);

  const creditBlockedWithoutOverride = Boolean(
    creditGate && !creditGate.allowed && !overrideCode.trim()
  );

  const hasItems = paidLines.length > 0 || manualBonusLines.length > 0;
  const hasShortage = shortages.length > 0;

  const handleCheckout = async () => {
    if (!hasItems || hasShortage || submitting) return;
    setError(null);

    let payment: SalePayment;
    if (totalBillUgx === 0) {
      payment = { method: 'cash', cashAmount: 0, momoAmount: 0, creditAmount: 0 };
    } else if (method === 'cash') {
      payment = {
        method: 'cash',
        cashAmount: totalBillUgx,
        momoAmount: 0,
        creditAmount: 0,
        cashTendered: cashTenderedInput.trim() ? cashTendered : undefined,
        changeDue: changeDue !== null && changeDue >= 0 ? changeDue : undefined,
        reference: reference.trim() || undefined,
      };
    } else if (method === 'momo') {
      payment = {
        method: 'momo',
        cashAmount: 0,
        momoAmount: totalBillUgx,
        creditAmount: 0,
        reference: reference.trim() || undefined,
      };
    } else if (method === 'credit') {
      payment = {
        method: 'credit',
        cashAmount: 0,
        momoAmount: 0,
        creditAmount: totalBillUgx,
        reference: reference.trim() || undefined,
      };
    } else {
      if (splitRemaining !== 0) {
        setError(
          `Split amounts must equal ${formatUgx(totalBillUgx)} (difference: ${formatUgx(
            splitRemaining
          )}).`
        );
        return;
      }
      payment = {
        method: 'split',
        cashAmount: sCash,
        momoAmount: sMomo,
        creditAmount: sCredit,
        reference: reference.trim() || undefined,
      };
    }

    setSubmitting(true);
    try {
      const override =
        creditGate && !creditGate.allowed && overrideCode.trim()
          ? { code: overrideCode.trim(), reason: overrideReason.trim() }
          : undefined;
      const discountPayload =
        discountedCalc.totalDiscountUgx > 0
          ? {
              paidLines: discountedCalc.adjustedLines,
              grossSalesValueUgx: discountedCalc.grossSalesValueUgx,
              totalDiscountUgx: discountedCalc.totalDiscountUgx,
              orderDiscountPct: discountedCalc.orderDiscountPct,
              discountOverrideCode: discountPin.trim() || overrideCode.trim() || undefined,
              discountOverrideReason: discountReason.trim() || undefined,
            }
          : {
              paidLines: discountedCalc.adjustedLines,
              grossSalesValueUgx: discountedCalc.grossSalesValueUgx,
              totalDiscountUgx: 0,
              orderDiscountPct: 0,
            };
      const res = await onConfirmCheckout(payment, note, override, discountPayload);
      if (!res.ok) {
        setError(res.error ?? 'Could not record sale.');
        return;
      }
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title={`Checkout · #R${String(nextReceiptNumber).padStart(2, '0')}`}
      subtitle="Review paid items, promo bonuses, manual giveaways, and payment"
      footer={
        <div className="space-y-2">
          {error && (
            <p
              role="alert"
              className="rounded-lg border border-danger-border bg-danger-soft px-3 py-2 text-[12px] font-semibold text-danger"
            >
              {error}
            </p>
          )}
          <div className="space-y-0.5 text-[12px] tabular-nums">
            {discountedCalc.totalDiscountUgx > 0 && (
              <div className="flex justify-between text-[11px] font-bold text-warn">
                <span>
                  Gross {formatUgx(discountedCalc.grossSalesValueUgx, false)} · Disc{' '}
                  −{formatUgx(discountedCalc.totalDiscountUgx, false)} (
                  {discountedCalc.orderDiscountPct}%)
                </span>
                <span>Limit {maxDiscountPct}%</span>
              </div>
            )}
            {vatEnabled && totalBillUgx > 0 && (
              <div className="flex justify-between text-[11px] text-ink-muted">
                <span>
                  Net {formatUgx(vat.netSubtotalUgx, false)} · VAT ({vat.vatRatePct}% incl.){' '}
                  {formatUgx(vat.vatAmountUgx, false)}
                </span>
                <span>Category: {PRICE_TIER_LABELS[priceTier]}</span>
              </div>
            )}
            <div className="flex items-center justify-between text-[13px]">
              <span className="font-semibold text-ink-secondary">
                Net Bill
                {totalBonusValueUgx > 0
                  ? ` (+${formatUgx(totalBonusValueUgx, false)} free)`
                  : ''}
              </span>
              <span className="text-[19px] font-extrabold text-ink">
                {formatUgx(totalBillUgx)}
              </span>
            </div>
          </div>
          <button
            type="button"
            disabled={
              !hasItems ||
              hasShortage ||
              creditBlockedWithoutOverride ||
              discountBlockedWithoutPin ||
              submitting
            }
            onClick={() => void handleCheckout()}
            className="inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 text-[15px] font-bold text-surface active:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-45"
          >
            <CheckCircle2 className="h-4 w-4" strokeWidth={2.5} />
            {submitting
              ? 'Recording Sale...'
              : hasShortage
                ? 'Fix Stock Shortage to Checkout'
                : creditBlockedWithoutOverride
                  ? 'Credit Blocked — Pay Cash/MoMo or Override'
                  : discountBlockedWithoutPin
                    ? `Discount > ${maxDiscountPct}% — Enter Supervisor PIN`
                    : totalBillUgx === 0
                      ? 'Record Free Bonus Giveaway'
                      : `Record Sale · ${formatUgx(totalBillUgx)}`}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {/* Shop Name */}
        <div>
          <label
            htmlFor="checkout-shop-name"
            className="mb-1 block text-[12px] font-bold text-ink-secondary"
          >
            Shop Name / Location (optional)
          </label>
          <input
            id="checkout-shop-name"
            type="text"
            value={shopName}
            onChange={(e) => onShopNameChange(e.target.value)}
            placeholder={`Walk-in Shop #${nextReceiptNumber}`}
            className="min-h-[44px] w-full rounded-xl border border-line-strong bg-surface px-3 text-[14px] font-semibold text-ink placeholder:text-ink-muted/75 focus:border-accent focus:outline-none"
          />
        </div>

        {/* Stock Shortage Alert */}
        {hasShortage && (
          <div
            role="alert"
            className="space-y-1.5 rounded-xl border border-danger-border bg-danger-soft p-3 text-[12px] font-semibold text-danger"
          >
            <p className="inline-flex items-center gap-1.5 font-extrabold">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              Insufficient Van Stock (Sale Blocked)
            </p>
            {shortages.map((s) => (
              <p key={s.productName} className="tabular-nums">
                {s.productName}: need {formatCasesAndOut(s.neededUnits, s.unitsPerCase)} (paid{' '}
                {formatCasesAndOut(s.paidUnits, s.unitsPerCase)}
                {s.bonusUnits > 0
                  ? ` + bonus ${formatCasesAndOut(s.bonusUnits, s.unitsPerCase)}`
                  : ''}
                ), only {formatCasesAndOut(s.availableUnits, s.unitsPerCase)} left.
              </p>
            ))}
          </div>
        )}

        {/* Paid Items Summary + Per-Item & Order Discounts */}
        <section className="rounded-xl border border-line bg-surface p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
              Paid Cart Items ({paidLines.length})
            </p>
            <span className="text-[10px] font-bold text-ink-muted tabular-nums">
              Max Disc: {maxDiscountPct}%
            </span>
          </div>
          {paidLines.length === 0 ? (
            <p className="mt-1.5 text-[12px] text-ink-muted">No paid items added.</p>
          ) : (
            <>
              <div className="mt-2 divide-y divide-line">
                {discountedCalc.adjustedLines.map((l) => (
                  <div
                    key={l.productId}
                    className="space-y-1.5 py-2 first:pt-0 last:pb-0"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-bold text-ink">{l.productName}</p>
                        <p className="text-[11px] font-medium text-ink-muted tabular-nums">
                          {formatCasesAndOut(l.paidUnits, l.unitsPerCaseSnapshot)} · Ces{' '}
                          {formatUgx(l.cesPriceSnapshot, false)}
                          {l.outPriceSnapshot > 0
                            ? ` / Out ${formatUgx(l.outPriceSnapshot, false)}`
                            : ''}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <div className="text-right tabular-nums">
                          {(l.discountUgx ?? 0) > 0 && (
                            <p className="text-[10px] text-ink-muted line-through">
                              {formatUgx(l.grossLineValueUgx ?? l.lineValueUgx, false)}
                            </p>
                          )}
                          <span className="text-[13px] font-extrabold text-ink">
                            {formatUgx(l.lineValueUgx)}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => onRemovePaidLine(l.productId)}
                          aria-label={`Remove ${l.productName} from cart`}
                          className="flex h-8 w-8 items-center justify-center rounded-md border border-danger-border bg-danger-soft text-danger"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <label className="text-[10px] font-bold uppercase text-ink-muted">
                        Item Disc %
                      </label>
                      <input
                        type="number"
                        inputMode="decimal"
                        min={0}
                        max={100}
                        step="0.5"
                        value={lineDiscounts[l.productId] ?? ''}
                        onChange={(e) =>
                          setLineDiscounts((prev) => ({
                            ...prev,
                            [l.productId]: e.target.value,
                          }))
                        }
                        placeholder="0"
                        className="h-7 w-16 rounded-md border border-line bg-surface-subtle px-2 text-[12px] font-bold text-ink tabular-nums focus:border-accent focus:outline-none"
                      />
                      {(l.discountUgx ?? 0) > 0 && (
                        <span
                          className={`text-[11px] font-bold tabular-nums ${
                            (l.discountPct ?? 0) > maxDiscountPct ? 'text-danger' : 'text-warn'
                          }`}
                        >
                          −{formatUgx(l.discountUgx ?? 0)} ({l.discountPct}%)
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Order-Level Discount Control */}
              <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-line bg-surface-subtle px-2.5 py-2">
                <label
                  htmlFor="order-discount-pct"
                  className="text-[11px] font-bold text-ink-secondary"
                >
                  Order Discount % (all lines)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    id="order-discount-pct"
                    type="number"
                    inputMode="decimal"
                    min={0}
                    max={100}
                    step="0.5"
                    value={orderDiscountPctInput}
                    onChange={(e) => setOrderDiscountPctInput(e.target.value)}
                    placeholder="0"
                    className="h-8 w-20 rounded-lg border border-line-strong bg-surface px-2 text-right text-[13px] font-bold text-ink tabular-nums focus:border-accent focus:outline-none"
                  />
                  <span className="text-[12px] font-bold text-ink-muted">%</span>
                </div>
              </div>

              {/* Supervisor PIN Lock when Discount > maxDiscountPct */}
              {discountedCalc.requiresDiscountPin && (
                <div className="mt-2 space-y-2 rounded-xl border border-danger-border bg-danger-soft p-2.5">
                  <p className="text-[11px] font-bold text-danger">
                    Discount exceeds allowed limit ({maxDiscountPct}%). Supervisor PIN required:
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="password"
                      inputMode="numeric"
                      value={discountPin}
                      onChange={(e) => setDiscountPin(e.target.value)}
                      placeholder="Supervisor PIN"
                      aria-label="Supervisor PIN for discount override"
                      className="min-h-[38px] rounded-lg border border-danger-border bg-surface px-2.5 text-[13px] font-bold text-ink focus:outline-none"
                    />
                    <input
                      type="text"
                      value={discountReason}
                      onChange={(e) => setDiscountReason(e.target.value)}
                      placeholder="Reason (optional)"
                      className="min-h-[38px] rounded-lg border border-danger-border bg-surface px-2.5 text-[12px] text-ink focus:outline-none"
                    />
                  </div>
                </div>
              )}
            </>
          )}
        </section>

        {/* Auto Promo Bonus */}
        {promoBonusLines.length > 0 && (
          <section className="rounded-xl border border-accent-border bg-accent-soft p-3">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-accent">
              <Sparkles className="h-3.5 w-3.5" />
              Promo Bonus (Free) · Auto-Applied
            </p>
            <div className="mt-2 space-y-2">
              {promoBonusLines.map((b, i) => {
                const choice = b.promoId
                  ? groupRewardChoices.find((g) => g.promoId === b.promoId)
                  : undefined;
                return (
                  <div
                    key={`${b.promoId ?? b.productId}-${i}`}
                    className="space-y-1.5 text-[12px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate font-bold text-ink">{b.productName}</p>
                        <p className="text-[11px] text-ink-secondary tabular-nums">
                          {b.promoName} · {b.reason}
                        </p>
                      </div>
                      <span className="shrink-0 rounded border border-accent-border bg-surface px-1.5 py-0.5 font-extrabold text-accent tabular-nums">
                        +{formatCasesAndOut(b.bonusUnits, b.unitsPerCaseSnapshot)} · 0 UGX
                      </span>
                    </div>
                    {choice && onSelectPromoReward && (
                      <div className="flex items-center gap-2">
                        <label
                          htmlFor={`checkout-promo-reward-${choice.promoId}`}
                          className="shrink-0 text-[10px] font-bold uppercase tracking-wide text-accent"
                        >
                          Free Flavor:
                        </label>
                        <select
                          id={`checkout-promo-reward-${choice.promoId}`}
                          value={choice.selectedRewardProductId}
                          onChange={(e) => onSelectPromoReward(choice.promoId, e.target.value)}
                          className="min-h-[34px] min-w-0 flex-1 rounded-lg border border-accent-border bg-surface px-2 text-[11px] font-bold text-ink focus:border-accent focus:outline-none"
                        >
                          {choice.candidateProductIds.map((cid) => {
                            const prod = productById.get(cid);
                            const avail = summary.byProductId.get(cid)?.netUnits ?? 0;
                            if (!prod) return null;
                            return (
                              <option key={cid} value={cid}>
                                {prod.name} (Left: {formatCasesAndOut(avail, prod.unitsPerCase)})
                              </option>
                            );
                          })}
                        </select>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Manual Field Bonuses (Cart-wide + per-item adjustments) */}
        <section className="rounded-xl border border-line bg-surface-subtle p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-ink">
              <Gift className="h-3.5 w-3.5 text-accent" />
              Manual Field Bonus ({manualBonusLines.length})
            </p>
            <button
              type="button"
              onClick={() => setShowAddBonusPicker((v) => !v)}
              className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-accent-border bg-surface px-2 text-[11px] font-bold text-accent"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Free Item
            </button>
          </div>

          {showAddBonusPicker && (
            <div className="mt-2 flex gap-2">
              <select
                aria-label="Select SKU for free manual bonus"
                value={bonusSkuId}
                onChange={(e) => setBonusSkuId(e.target.value)}
                className="min-h-[40px] min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 text-[12px] font-semibold text-ink focus:border-accent focus:outline-none"
              >
                {products.map((p) => {
                  const avail = summary.byProductId.get(p.id)?.netUnits ?? 0;
                  return (
                    <option key={p.id} value={p.id}>
                      {formatSkuCode(p.code)} {p.name} ({formatCasesAndOut(avail, p.unitsPerCase)})
                    </option>
                  );
                })}
              </select>
              <button
                type="button"
                onClick={() => {
                  const prod = productById.get(bonusSkuId);
                  if (!prod) return;
                  const existingUnits =
                    manualBonusLines.find((b) => b.productId === prod.id)?.bonusUnits ?? 0;
                  const stepUnits = isCaseOnly(prod) ? prod.unitsPerCase : 1;
                  onUpdateManualBonus(prod.id, existingUnits + stepUnits);
                  setShowAddBonusPicker(false);
                }}
                className="min-h-[40px] shrink-0 rounded-lg bg-accent px-3 text-[12px] font-bold text-surface active:bg-accent-hover"
              >
                Add Free
              </button>
            </div>
          )}

          {manualBonusLines.length === 0 ? (
            <p className="mt-1.5 text-[11px] font-medium text-ink-muted">
              No extra free items given. Use + Manual Bonus on any item or Add Free Item above.
            </p>
          ) : (
            <div className="mt-2.5 space-y-2">
              {manualBonusLines.map((b) => {
                const prod = productById.get(b.productId);
                if (!prod) return null;
                const caseOnly = isCaseOnly(prod);
                const parsed = fromBaseUnits(b.bonusUnits, prod.unitsPerCase);
                return (
                  <div
                    key={b.productId}
                    className="rounded-lg border border-line bg-surface p-2.5"
                  >
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <span className="truncate text-[13px] font-bold text-ink">{b.productName}</span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[11px] font-bold text-accent tabular-nums">
                          {formatCasesAndOut(b.bonusUnits, prod.unitsPerCase)} · 0 UGX
                        </span>
                        <button
                          type="button"
                          onClick={() => onUpdateManualBonus(b.productId, 0)}
                          aria-label={`Remove manual bonus for ${b.productName}`}
                          className="rounded border border-danger-border bg-danger-soft p-1 text-danger"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <QuantityStepper
                        label="Free Ces"
                        value={parsed.cases}
                        ariaName={`${b.productName} free bonus`}
                        onChange={(nextCes) =>
                          onUpdateManualBonus(
                            b.productId,
                            toBaseUnits(nextCes, parsed.outs, prod.unitsPerCase, !caseOnly)
                          )
                        }
                      />
                      <QuantityStepper
                        label="Free Out"
                        value={parsed.outs}
                        ariaName={`${b.productName} free bonus`}
                        disabled={caseOnly}
                        disabledReason="Case only"
                        onFocusChange={(focused) => {
                          if (focused) manualCasesAnchor.current.set(b.productId, parsed.cases);
                          else manualCasesAnchor.current.delete(b.productId);
                        }}
                        onChange={(nextOut) => {
                          const anchor =
                            manualCasesAnchor.current.get(b.productId) ?? parsed.cases;
                          onUpdateManualBonus(
                            b.productId,
                            toBaseUnits(anchor, nextOut, prod.unitsPerCase, true)
                          );
                        }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Payment Method & Split */}
        {totalBillUgx > 0 && (
          <section className="space-y-3 rounded-xl border border-line bg-surface p-3">
            <p className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
              Payment Method
            </p>
            <div className="grid grid-cols-4 gap-1.5">
              {METHODS.map(({ id, label, Icon }) => {
                const selected = method === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      setMethod(id);
                      if (id === 'split') {
                        setSplitCash(String(totalBillUgx));
                        setSplitMomo('0');
                        setSplitCredit('0');
                      }
                    }}
                    className={`flex min-h-[54px] flex-col items-center justify-center gap-1 rounded-xl border px-1 text-[11px] font-bold ${
                      selected
                        ? 'border-accent bg-accent text-surface'
                        : 'border-line-strong bg-surface text-ink-secondary'
                    }`}
                  >
                    <Icon className="h-4 w-4" strokeWidth={2.2} />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            {method === 'cash' && (
              <div className="space-y-2 rounded-lg bg-surface-subtle/70 p-2.5">
                <label
                  htmlFor="cash-tendered"
                  className="block text-[11px] font-bold text-ink-secondary"
                >
                  Cash Received (optional — change helper)
                </label>
                <input
                  id="cash-tendered"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={cashTenderedInput}
                  onChange={(e) => setCashTenderedInput(e.target.value)}
                  placeholder={String(totalBillUgx)}
                  className="min-h-[42px] w-full rounded-lg border border-line-strong bg-surface px-3 text-[15px] font-bold text-ink tabular-nums focus:border-accent focus:outline-none"
                />
                {changeDue !== null && (
                  <p
                    className={`text-[12px] font-bold tabular-nums ${
                      changeDue >= 0 ? 'text-ok' : 'text-danger'
                    }`}
                  >
                    {changeDue >= 0
                      ? `Change to return: ${formatUgx(changeDue)}`
                      : `Short by: ${formatUgx(Math.abs(changeDue))}`}
                  </p>
                )}
              </div>
            )}

            {method === 'split' && (
              <div className="space-y-2 rounded-lg bg-surface-subtle/70 p-2.5">
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label
                      htmlFor="split-cash"
                      className="mb-1 block text-[10px] font-bold uppercase text-ink-muted"
                    >
                      Cash
                    </label>
                    <input
                      id="split-cash"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      value={splitCash}
                      onChange={(e) => setSplitCash(e.target.value)}
                      className="min-h-[42px] w-full rounded-lg border border-line-strong bg-surface px-2 text-[14px] font-bold text-ink tabular-nums focus:border-accent focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="split-momo"
                      className="mb-1 block text-[10px] font-bold uppercase text-ink-muted"
                    >
                      MoMo
                    </label>
                    <input
                      id="split-momo"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      value={splitMomo}
                      onChange={(e) => setSplitMomo(e.target.value)}
                      className="min-h-[42px] w-full rounded-lg border border-line-strong bg-surface px-2 text-[14px] font-bold text-ink tabular-nums focus:border-accent focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="split-credit"
                      className="mb-1 block text-[10px] font-bold uppercase text-ink-muted"
                    >
                      Credit
                    </label>
                    <input
                      id="split-credit"
                      type="number"
                      inputMode="numeric"
                      min={0}
                      value={splitCredit}
                      onChange={(e) => setSplitCredit(e.target.value)}
                      className="min-h-[42px] w-full rounded-lg border border-line-strong bg-surface px-2 text-[14px] font-bold text-ink tabular-nums focus:border-accent focus:outline-none"
                    />
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold tabular-nums">
                  <span
                    className={
                      splitRemaining === 0
                        ? 'text-accent'
                        : 'rounded bg-danger-soft px-2 py-0.5 text-danger'
                    }
                  >
                    {splitRemaining === 0
                      ? 'Split matches bill exactly'
                      : splitRemaining > 0
                        ? `Remaining to assign: ${formatUgx(splitRemaining)}`
                        : `Over-assigned by: ${formatUgx(Math.abs(splitRemaining))}`}
                  </span>
                  {splitRemaining > 0 && (
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => setSplitMomo(String(sMomo + splitRemaining))}
                        className="rounded border border-line-strong bg-surface px-2 py-0.5 text-[10px] font-bold text-ink"
                      >
                        → MoMo
                      </button>
                      <button
                        type="button"
                        onClick={() => setSplitCredit(String(sCredit + splitRemaining))}
                        className="rounded border border-line-strong bg-surface px-2 py-0.5 text-[10px] font-bold text-ink"
                      >
                        → Credit
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}

            {(method === 'momo' || method === 'credit' || method === 'split') && (
              <input
                type="text"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
                placeholder={
                  method === 'momo'
                    ? 'MTN/Airtel transaction ID or phone (optional)'
                    : 'Customer phone / due date (optional)'
                }
                className="min-h-[42px] w-full rounded-lg border border-line-strong bg-surface px-3 text-[13px] font-medium text-ink focus:border-accent focus:outline-none"
              />
            )}

            {/* Credit Risk Governance Gate */}
            {creditGate && !creditGate.allowed && (
              <div
                role="alert"
                className="space-y-2 rounded-xl border border-danger-border bg-danger-soft p-3 text-[12px]"
              >
                <p className="inline-flex items-center gap-1.5 font-extrabold text-danger">
                  <AlertTriangle className="h-4 w-4 shrink-0" />
                  Credit Risk Alert — Standard Credit Blocked
                </p>
                <ul className="list-disc space-y-0.5 pl-4 text-[11px] font-semibold text-danger">
                  {creditGate.messages.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
                <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                  <button
                    type="button"
                    onClick={() => setMethod('cash')}
                    className="min-h-[36px] rounded-lg border border-line bg-surface px-2 text-[11px] font-bold text-accent"
                  >
                    Switch to Full Cash
                  </button>
                  <button
                    type="button"
                    onClick={() => setMethod('momo')}
                    className="min-h-[36px] rounded-lg border border-line bg-surface px-2 text-[11px] font-bold text-accent"
                  >
                    Switch to Full MoMo
                  </button>
                </div>
                <div className="space-y-1.5 border-t border-danger-border/60 pt-2">
                  <p className="text-[10px] font-bold uppercase tracking-wider text-danger">
                    Or Supervisor Override Code
                  </p>
                  <div className="grid grid-cols-[1fr_1.4fr] gap-1.5">
                    <input
                      type="password"
                      value={overrideCode}
                      onChange={(e) => setOverrideCode(e.target.value)}
                      placeholder="PIN / Code"
                      aria-label="Supervisor override code"
                      className="min-h-[38px] rounded-lg border border-danger-border bg-surface px-2.5 text-[13px] font-bold text-ink focus:outline-none"
                    />
                    <input
                      type="text"
                      value={overrideReason}
                      onChange={(e) => setOverrideReason(e.target.value)}
                      placeholder="Override reason"
                      className="min-h-[38px] rounded-lg border border-danger-border bg-surface px-2.5 text-[12px] text-ink focus:outline-none"
                    />
                  </div>
                </div>
              </div>
            )}

            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Receipt note (optional)"
              className="min-h-[40px] w-full rounded-lg border border-line bg-surface px-3 text-[12px] font-medium text-ink focus:border-accent focus:outline-none"
            />
          </section>
        )}
      </div>
    </BottomSheet>
  );
}
