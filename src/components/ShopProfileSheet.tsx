import {
  Phone,
  Navigation,
  ShoppingBag,
  ClipboardX,
  Edit3,
  Trash2,
  RotateCcw,
  User,
  MapPin,
  Package,
  Banknote,
  AlertTriangle,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { BottomSheet } from './BottomSheet';
import type { ShopCreditSummary } from '../domain/credit';
import { formatDateTime, formatUgx } from '../domain/format';
import { PRICE_TIER_LABELS } from '../domain/pricing';
import {
  getGoogleMapsDirectionsUrl,
  NO_SALE_REASON_OPTIONS,
  noSaleReasonLabel,
  routeStatusLabel,
  type ShopMetrics,
} from '../domain/route';
import type { NoSaleReason, PaymentCollection, Shop } from '../types/domain';

interface ShopProfileSheetProps {
  metrics: ShopMetrics | null;
  creditSummary?: ShopCreditSummary | null;
  onClose: () => void;
  onStartSale: (shop: Shop) => void;
  onLogNoSale: (shop: Shop, reason: NoSaleReason, note?: string) => Promise<void>;
  onRecordPayment?: (params: {
    shop: Shop;
    amountUgx: number;
    method: 'cash' | 'momo';
    reference?: string;
    note?: string;
  }) => Promise<PaymentCollection | null>;
  onResetToday: (shop: Shop) => Promise<void>;
  onEditShop: (shop: Shop) => void;
  onDeleteShop: (shop: Shop) => Promise<void>;
}

export function ShopProfileSheet({
  metrics,
  creditSummary = null,
  onClose,
  onStartSale,
  onLogNoSale,
  onRecordPayment,
  onResetToday,
  onEditShop,
  onDeleteShop,
}: ShopProfileSheetProps) {
  const [showNoSalePicker, setShowNoSalePicker] = useState(false);
  const [noSaleNote, setNoSaleNote] = useState('');
  const [showPaymentForm, setShowPaymentForm] = useState(false);
  const [paymentAmount, setPaymentAmount] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'momo'>('cash');
  const [paymentRef, setPaymentRef] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setShowNoSalePicker(false);
    setNoSaleNote('');
    setShowPaymentForm(false);
    setPaymentAmount('');
    setPaymentRef('');
    setConfirmDelete(false);
  }, [metrics?.shop.id]);

  if (!metrics) return null;
  const { shop, todayStatus, todayVisit, todaySalesUgx, totalOrders, lastVisitDate, topProducts } =
    metrics;
  const liveBalanceUgx = creditSummary?.currentBalanceUgx ?? metrics.unpaidCreditUgx;
  const liveOverdueUgx = creditSummary?.overdueUgx ?? 0;
  const liveCurrentUgx = creditSummary?.currentNotDueUgx ?? liveBalanceUgx;
  const creditLimitUgx = creditSummary?.creditLimitUgx ?? shop.creditLimitUgx ?? 0;
  const utilPct =
    creditLimitUgx > 0 ? Math.min(100, Math.round((liveBalanceUgx / creditLimitUgx) * 100)) : 0;

  const hasCoords = shop.lat !== null && shop.lng !== null;

  return (
    <BottomSheet
      open={Boolean(metrics)}
      onClose={onClose}
      title={shop.name}
      subtitle={`Stop #${shop.routeOrder} · ${shop.zone || 'General Route'}`}
      footer={
        <div className="space-y-2.5">
          {!showNoSalePicker ? (
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setShowNoSalePicker(true)}
                className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-[13px] font-bold text-ink active:bg-surface-subtle"
              >
                <ClipboardX className="h-4 w-4 text-warn" />
                Log Visit (No Sale)
              </button>
              <button
                type="button"
                onClick={() => {
                  onStartSale(shop);
                  onClose();
                }}
                className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl bg-accent px-3 text-[14px] font-bold text-surface active:bg-accent-hover"
              >
                <ShoppingBag className="h-4 w-4" />
                Start Sale
              </button>
            </div>
          ) : (
            <div className="space-y-2 rounded-xl border border-warn-border bg-warn-soft p-3">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-bold uppercase tracking-wider text-warn">
                  1-Tap No-Sale Reason
                </p>
                <button
                  type="button"
                  onClick={() => setShowNoSalePicker(false)}
                  className="text-[11px] font-bold text-ink-secondary"
                >
                  Cancel
                </button>
              </div>
              <input
                type="text"
                value={noSaleNote}
                onChange={(e) => setNoSaleNote(e.target.value)}
                placeholder="Optional note (e.g., owner back at 3 PM)"
                className="min-h-[38px] w-full rounded-lg border border-warn-border bg-surface px-2.5 text-[12px] font-medium text-ink focus:border-accent focus:outline-none"
              />
              <div className="grid grid-cols-2 gap-1.5">
                {NO_SALE_REASON_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={submitting}
                    onClick={async () => {
                      setSubmitting(true);
                      try {
                        await onLogNoSale(shop, opt.id, noSaleNote);
                        onClose();
                      } finally {
                        setSubmitting(false);
                      }
                    }}
                    className="min-h-[42px] rounded-lg border border-warn-border bg-surface px-2.5 text-[12px] font-bold text-ink active:bg-surface-subtle disabled:opacity-50"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      }
    >
      <div className="space-y-3.5">
        {/* Status + Customer Category Badge */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            <span
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-extrabold ${
                todayStatus === 'sale'
                  ? 'border-accent-border bg-accent-soft text-accent'
                  : todayStatus === 'no_sale'
                    ? 'border-warn-border bg-warn-soft text-warn'
                    : 'border-line bg-surface-subtle text-ink-secondary'
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  todayStatus === 'sale'
                    ? 'bg-accent'
                    : todayStatus === 'no_sale'
                      ? 'bg-warn'
                      : 'bg-ink-muted'
                }`}
              />
              {routeStatusLabel(todayStatus)}
              {todayStatus === 'no_sale' && todayVisit?.noSaleReason
                ? ` · ${noSaleReasonLabel(todayVisit.noSaleReason)}`
                : ''}
            </span>
            <span className="rounded-full border border-accent-border bg-accent-soft px-2.5 py-1 text-[11px] font-bold text-accent">
              {PRICE_TIER_LABELS[shop.priceTier ?? 'wholesale']}
            </span>
          </div>

          {todayStatus !== 'pending' && todaySalesUgx === 0 && (
            <button
              type="button"
              onClick={async () => {
                await onResetToday(shop);
                onClose();
              }}
              className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-line bg-surface px-2 text-[11px] font-semibold text-ink-secondary"
            >
              <RotateCcw className="h-3 w-3" />
              Reset Pending
            </button>
          )}
        </div>

        {/* Contact + Quick Call / Directions Links */}
        <section className="space-y-2.5 rounded-xl border border-line bg-surface-subtle/60 p-3">
          {shop.contactName && (
            <p className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink">
              <User className="h-3.5 w-3.5 text-ink-muted" />
              {shop.contactName}
            </p>
          )}
          {shop.notes && (
            <p className="flex items-start gap-1.5 text-[12px] text-ink-secondary">
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-muted" />
              <span>{shop.notes}</span>
            </p>
          )}

          <div className="grid grid-cols-2 gap-2 pt-0.5">
            {shop.phone ? (
              <a
                href={`tel:${shop.phone.replace(/\s+/g, '')}`}
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-2.5 text-[12px] font-bold text-accent"
              >
                <Phone className="h-4 w-4" />
                {shop.phone}
              </a>
            ) : (
              <span className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-dashed border-line bg-surface px-2.5 text-[11px] font-medium text-ink-muted">
                No phone saved
              </span>
            )}

            {hasCoords ? (
              <a
                href={getGoogleMapsDirectionsUrl(shop.lat!, shop.lng!)}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-line bg-surface px-2.5 text-[12px] font-bold text-accent"
              >
                <Navigation className="h-4 w-4" />
                Directions
              </a>
            ) : (
              <span className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-dashed border-line bg-surface px-2.5 text-[11px] font-medium text-ink-muted">
                No GPS pinned
              </span>
            )}
          </div>
        </section>

        {/* Sales Metrics + Aging Credit Card */}
        <section className="grid grid-cols-2 gap-2 tabular-nums">
          <div className="rounded-xl border border-line bg-surface p-3">
            <p className="text-[10px] font-bold uppercase tracking-wide text-ink-muted">
              Total Orders
            </p>
            <p className="mt-0.5 text-[18px] font-extrabold text-ink">{totalOrders}</p>
            <p className="text-[10px] font-medium text-ink-secondary">
              Today: {formatUgx(todaySalesUgx)}
            </p>
          </div>
          <div
            className={`rounded-xl border p-3 ${
              liveOverdueUgx > 0
                ? 'border-danger-border bg-danger-soft'
                : liveBalanceUgx > 0
                  ? 'border-warn-border bg-warn-soft'
                  : 'border-line bg-surface'
            }`}
          >
            <p
              className={`text-[10px] font-bold uppercase tracking-wide ${
                liveOverdueUgx > 0
                  ? 'text-danger'
                  : liveBalanceUgx > 0
                    ? 'text-warn'
                    : 'text-ink-muted'
              }`}
            >
              Credit Balance
            </p>
            <p
              className={`mt-0.5 text-[16px] font-extrabold ${
                liveOverdueUgx > 0 ? 'text-danger' : 'text-ink'
              }`}
            >
              {formatUgx(liveBalanceUgx)}
            </p>
            <p className="text-[10px] font-medium text-ink-secondary">
              Limit: {creditLimitUgx > 0 ? formatUgx(creditLimitUgx, false) : 'Cash Only'} ·{' '}
              {shop.paymentTermsDays ?? 7}d
            </p>
          </div>

          {/* Aging Breakdown & Record Payment */}
          <div className="col-span-2 space-y-2 rounded-xl border border-line bg-surface p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[10px] font-bold uppercase tracking-wider text-ink-muted">
                Aging Debt Breakdown
              </p>
              {liveBalanceUgx > 0 && onRecordPayment && (
                <button
                  type="button"
                  onClick={() => {
                    setPaymentAmount(String(liveBalanceUgx));
                    setShowPaymentForm((v) => !v);
                  }}
                  className="inline-flex min-h-[30px] items-center gap-1 rounded-lg bg-accent px-2.5 text-[11px] font-bold text-surface"
                >
                  <Banknote className="h-3.5 w-3.5" />
                  Collect Payment
                </button>
              )}
            </div>

            {creditLimitUgx > 0 && (
              <div className="space-y-1">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-subtle">
                  <div
                    className={`h-full rounded-full ${
                      liveBalanceUgx > creditLimitUgx || liveOverdueUgx > 0
                        ? 'bg-danger'
                        : 'bg-accent'
                    }`}
                    style={{ width: `${utilPct}%` }}
                  />
                </div>
                <p className="text-[10px] text-ink-muted">
                  Credit used: {utilPct}% · Available:{' '}
                  {formatUgx(Math.max(0, creditLimitUgx - liveBalanceUgx))}
                </p>
              </div>
            )}

            <div className="grid grid-cols-3 gap-1.5 text-center text-[11px]">
              <div className="rounded-lg border border-line bg-surface-subtle p-1.5">
                <p className="font-extrabold text-ink">
                  {formatUgx(liveCurrentUgx, false)}
                </p>
                <p className="text-[9px] font-bold uppercase text-ink-muted">Current</p>
              </div>
              <div
                className={`rounded-lg border p-1.5 ${
                  liveOverdueUgx > 0
                    ? 'border-danger-border bg-danger-soft text-danger'
                    : 'border-line bg-surface-subtle text-ink'
                }`}
              >
                <p className="font-extrabold">{formatUgx(liveOverdueUgx, false)}</p>
                <p className="text-[9px] font-bold uppercase opacity-80">Overdue</p>
              </div>
              <div className="rounded-lg border border-line bg-surface-subtle p-1.5">
                <p className="font-extrabold text-ink">
                  {formatUgx(creditSummary?.buckets.d61plus ?? 0, false)}
                </p>
                <p className="text-[9px] font-bold uppercase text-ink-muted">61+ Days</p>
              </div>
            </div>

            {liveOverdueUgx > 0 && (
              <p className="inline-flex items-center gap-1 rounded border border-danger-border bg-danger-soft px-2 py-1 text-[10px] font-bold text-danger">
                <AlertTriangle className="h-3 w-3 shrink-0" />
                Overdue invoice blocks standard credit checkout (override required).
              </p>
            )}

            {showPaymentForm && onRecordPayment && (
              <div className="space-y-2 rounded-lg border border-accent-border bg-accent-soft p-2.5">
                <div className="grid grid-cols-[1.2fr_1fr] gap-2">
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    value={paymentAmount}
                    onChange={(e) => setPaymentAmount(e.target.value)}
                    placeholder="Amount UGX"
                    className="min-h-[38px] rounded-lg border border-line bg-surface px-2.5 text-[13px] font-bold text-ink tabular-nums focus:border-accent focus:outline-none"
                  />
                  <select
                    aria-label="Collection payment method"
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as 'cash' | 'momo')}
                    className="min-h-[38px] rounded-lg border border-line bg-surface px-2 text-[12px] font-bold text-ink"
                  >
                    <option value="cash">Cash</option>
                    <option value="momo">MoMo</option>
                  </select>
                </div>
                <input
                  type="text"
                  value={paymentRef}
                  onChange={(e) => setPaymentRef(e.target.value)}
                  placeholder="Receipt ref / MoMo ID (optional)"
                  className="min-h-[36px] w-full rounded-lg border border-line bg-surface px-2.5 text-[12px] text-ink"
                />
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => setShowPaymentForm(false)}
                    className="min-h-[38px] rounded-lg border border-line bg-surface text-[12px] font-bold text-ink"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={submitting || (Number(paymentAmount) || 0) <= 0}
                    onClick={async () => {
                      const amt = Math.round(Number(paymentAmount) || 0);
                      if (amt <= 0) return;
                      setSubmitting(true);
                      try {
                        const created = await onRecordPayment({
                          shop,
                          amountUgx: amt,
                          method: paymentMethod,
                          reference: paymentRef,
                        });
                        if (created) {
                          setShowPaymentForm(false);
                          onClose();
                        }
                      } finally {
                        setSubmitting(false);
                      }
                    }}
                    className="min-h-[38px] rounded-lg bg-accent text-[12px] font-bold text-surface disabled:opacity-50"
                  >
                    Save &amp; Receipt
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="col-span-2 rounded-xl border border-line bg-surface px-3 py-2">
            <p className="text-[10px] font-bold uppercase tracking-wide text-ink-muted">
              Last Visit Date
            </p>
            <p className="mt-0.5 text-[13px] font-bold text-ink">
              {lastVisitDate ? formatDateTime(lastVisitDate) : 'Never visited yet'}
            </p>
          </div>
        </section>

        {/* Top Purchased Items */}
        <section className="rounded-xl border border-line bg-surface p-3">
          <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-ink-muted">
            <Package className="h-3.5 w-3.5 text-accent" />
            Top Purchased Items
          </p>
          {topProducts.length === 0 ? (
            <p className="mt-1.5 text-[12px] text-ink-muted">
              No sales recorded for this shop yet.
            </p>
          ) : (
            <div className="mt-2 divide-y divide-line">
              {topProducts.map((tp) => (
                <div
                  key={tp.productId}
                  className="flex items-center justify-between gap-2 py-1.5 first:pt-0 last:pb-0 text-[12px] tabular-nums"
                >
                  <span className="truncate font-bold text-ink">{tp.productName}</span>
                  <span className="shrink-0 rounded bg-accent-soft px-1.5 py-0.5 font-bold text-accent">
                    {tp.formattedQty}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Manage Shop Row */}
        <div className="border-t border-line pt-2.5">
          {!confirmDelete ? (
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onEditShop(shop);
                }}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-line bg-surface text-[12px] font-bold text-ink"
              >
                <Edit3 className="h-3.5 w-3.5" />
                Edit Shop
              </button>
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg border border-danger-border bg-danger-soft text-[12px] font-bold text-danger"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete Shop
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-danger-border bg-danger-soft p-2.5">
              <span className="text-[12px] font-bold text-danger">Delete shop &amp; visits?</span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="min-h-[34px] rounded-md border border-line bg-surface px-2.5 text-[12px] font-bold text-ink"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await onDeleteShop(shop);
                    onClose();
                  }}
                  className="min-h-[34px] rounded-md bg-danger px-3 text-[12px] font-bold text-surface"
                >
                  Delete
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </BottomSheet>
  );
}
