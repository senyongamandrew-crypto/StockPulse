import {
  AlertTriangle,
  Archive,
  Check,
  CheckCircle2,
  Package,
  Printer,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { CustomerReturnSheet } from './CustomerReturnSheet';
import { SectionOffloadSlipSheet } from './SectionOffloadSlipSheet';
import { SignaturePad } from './SignaturePad';
import { formatDateTime, formatSkuCode, formatUgx } from '../domain/format';
import {
  computeExpectedOffloadItems,
  computeOffloadPreview,
  type OffloadLineDraft,
} from '../domain/offload';
import { formatCasesAndOut, fromBaseUnits, isCaseOnly, toBaseUnits } from '../domain/units';
import type { RouteDaySummary } from '../domain/ledger';
import {
  DAMAGE_REASONS,
  type AppSettings,
  type DamagedStockEntry,
  type Product,
  type RouteDay,
  type SectionOffloadRecord,
} from '../types/domain';
import type { FinalizeSectionOffloadInput } from '../db/stockPulseDb';

interface SectionOffloadPanelProps {
  activeDay: RouteDay;
  products: Product[];
  summary: RouteDaySummary;
  settings: AppSettings;
  cashBalanced: boolean;
  activeDayOffload: SectionOffloadRecord | null;
  damagedStockLog: DamagedStockEntry[];
  onRecordCustomerReturn: (params: {
    product: Product;
    totalUnits: number;
    note?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onFinalizeOffload: (
    input: Omit<FinalizeSectionOffloadInput, 'dayId'>
  ) => Promise<
    { ok: true; offload: SectionOffloadRecord } | { ok: false; error: string }
  >;
  onGoToBalance: () => void;
  onToast: (msg: string, tone?: 'default' | 'ok' | 'warn') => void;
}

type OffloadSubView = 'form' | 'depot' | 'damaged';

export function SectionOffloadPanel({
  activeDay,
  products,
  summary,
  settings,
  cashBalanced,
  activeDayOffload,
  damagedStockLog,
  onRecordCustomerReturn,
  onFinalizeOffload,
  onGoToBalance,
  onToast,
}: SectionOffloadPanelProps) {
  const [subView, setSubView] = useState<OffloadSubView>('form');
  const [drafts, setDrafts] = useState<Record<string, OffloadLineDraft>>({});
  const [expectedCrates, setExpectedCrates] = useState('');
  const [actualCrates, setActualCrates] = useState('');
  const [expectedBottles, setExpectedBottles] = useState('');
  const [actualBottles, setActualBottles] = useState('');
  const [storekeeperName, setStorekeeperName] = useState('');
  const [storekeeperPin, setStorekeeperPin] = useState('');
  const [confirmationChecked, setConfirmationChecked] = useState(false);
  const [signatureDataUrl, setSignatureDataUrl] = useState<string | undefined>(undefined);
  const [offloadNote, setOffloadNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [returnSheetOpen, setReturnSheetOpen] = useState(false);
  const [slipOpen, setSlipOpen] = useState(false);

  const isClosed = activeDay.status === 'closed' && Boolean(activeDayOffload);

  const expectedItems = useMemo(() => computeExpectedOffloadItems(summary), [summary]);

  // Reset form drafts when active day changes
  useEffect(() => {
    setDrafts({});
    setExpectedCrates('');
    setActualCrates('');
    setExpectedBottles('');
    setActualBottles('');
    setStorekeeperName('');
    setStorekeeperPin('');
    setConfirmationChecked(false);
    setSignatureDataUrl(undefined);
    setOffloadNote('');
    setError(null);
  }, [activeDay.id]);

  // Keep good/damaged entry objects initialized with expected defaults when untouched
  const getDraft = (productId: string): OffloadLineDraft =>
    drafts[productId] ?? { goodUnits: 0, damagedUnits: 0, damageReason: '' };

  const setDraftUnits = (
    product: Product,
    bucket: 'goodUnits' | 'damagedUnits',
    cases: number,
    outs: number
  ) => {
    const cleanCases = Math.max(0, Math.floor(cases));
    const cleanOuts = isCaseOnly(product) ? 0 : Math.max(0, Math.floor(outs));
    const total = toBaseUnits(cleanCases, cleanOuts, product.unitsPerCase);
    setDrafts((prev) => ({
      ...prev,
      [product.id]: {
        ...(prev[product.id] ?? { goodUnits: 0, damagedUnits: 0, damageReason: '' }),
        [bucket]: total,
      },
    }));
  };

  const setDamageReason = (productId: string, reason: string) => {
    setDrafts((prev) => ({
      ...prev,
      [productId]: {
        ...(prev[productId] ?? { goodUnits: 0, damagedUnits: 0, damageReason: '' }),
        damageReason: reason,
      },
    }));
  };

  const prefillExpectedAsGood = () => {
    const next: Record<string, OffloadLineDraft> = {};
    for (const item of expectedItems) {
      const existing = drafts[item.product.id];
      const dmg = existing?.damagedUnits ?? 0;
      next[item.product.id] = {
        goodUnits: Math.max(0, item.expectedOffloadUnits - dmg),
        damagedUnits: dmg,
        damageReason: existing?.damageReason ?? '',
      };
    }
    setDrafts(next);
    onToast('Prefilled Expected Offload Qty as Good / Resellable.', 'ok');
  };

  const preview = useMemo(
    () =>
      computeOffloadPreview(expectedItems, drafts, {
        expectedCrates: Number(expectedCrates) || 0,
        actualCrates: Number(actualCrates) || 0,
        expectedBottles: Number(expectedBottles) || 0,
        actualBottles: Number(actualBottles) || 0,
      }),
    [expectedItems, drafts, expectedCrates, actualCrates, expectedBottles, actualBottles]
  );

  const depotStockProducts = useMemo(
    () =>
      products
        .filter((p) => (p.depotSellableUnits ?? 0) > 0)
        .sort((a, b) => a.code - b.code),
    [products]
  );

  const handleFinalize = async () => {
    setError(null);
    if (preview.missingDamageReasonProducts.length > 0) {
      setError(
        `Enter a damage reason note for: ${preview.missingDamageReasonProducts.join(', ')}.`
      );
      return;
    }
    if (!storekeeperName.trim()) {
      setError('Enter the Depot Storekeeper name.');
      return;
    }
    if (!confirmationChecked) {
      setError('Check the confirmation box before closing the section.');
      return;
    }
    if (!storekeeperPin.trim()) {
      setError('Enter the Depot Storekeeper Approval PIN.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await onFinalizeOffload({
        lines: preview.lines,
        empties: preview.empties,
        storekeeperName: storekeeperName.trim(),
        storekeeperPin: storekeeperPin.trim(),
        confirmationChecked,
        signatureDataUrl,
        note: offloadNote.trim() || undefined,
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      setStorekeeperPin('');
      setSlipOpen(true);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-3">
      {/* Sub-navigation: Offload Form | Depot Stock | Damaged Log */}
      <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-line bg-surface-subtle p-1">
        <button
          type="button"
          onClick={() => setSubView('form')}
          className={`min-h-[36px] rounded-lg text-[11px] font-bold ${
            subView === 'form'
              ? 'border border-line-strong bg-surface text-ink'
              : 'text-ink-muted'
          }`}
        >
          Offload ({expectedItems.length})
        </button>
        <button
          type="button"
          onClick={() => setSubView('depot')}
          className={`min-h-[36px] rounded-lg text-[11px] font-bold ${
            subView === 'depot'
              ? 'border border-line-strong bg-surface text-ink'
              : 'text-ink-muted'
          }`}
        >
          Depot Stock ({depotStockProducts.length})
        </button>
        <button
          type="button"
          onClick={() => setSubView('damaged')}
          className={`min-h-[36px] rounded-lg text-[11px] font-bold ${
            subView === 'damaged'
              ? 'border border-line-strong bg-surface text-ink'
              : 'text-ink-muted'
          }`}
        >
          Damaged ({damagedStockLog.length})
        </button>
      </div>

      {/* ---------------- Sub-View 1: Section Stock Offload & Returns ---------------- */}
      {subView === 'form' && (
        <div className="space-y-3">
          {/* Closed & Reconciled Banner */}
          {isClosed && activeDayOffload && (
            <section className="space-y-2.5 rounded-2xl border border-accent-border bg-accent-soft p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-accent">
                    <CheckCircle2 className="h-4 w-4" />
                    Section Closed &amp; Reconciled
                  </p>
                  <p className="mt-1 text-[13px] font-bold text-ink">
                    Signed off by {activeDayOffload.storekeeperName} ·{' '}
                    {formatDateTime(activeDayOffload.createdAt)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-ink-secondary tabular-nums">
                    Van inventory reset to 0 · Good returned:{' '}
                    {formatUgx(activeDayOffload.totalGoodValueUgx)} · Damaged:{' '}
                    {formatUgx(activeDayOffload.totalDamagedValueUgx)} · Shortage:{' '}
                    {formatUgx(activeDayOffload.totalShortageValueUgx)}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSlipOpen(true)}
                className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-accent text-[13px] font-bold text-surface"
              >
                <Printer className="h-4 w-4" />
                View / Print Section Offload Slip
              </button>
            </section>
          )}

          {/* Prompt if Cash Balancing not completed yet */}
          {!isClosed && !cashBalanced && (
            <section className="flex items-start justify-between gap-2 rounded-xl border border-warn-border bg-warn-soft p-3 text-[12px]">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" />
                <div>
                  <p className="font-bold text-warn">Cash Balancing Pending</p>
                  <p className="text-[11px] text-ink-secondary">
                    Enter Actual Physical Cash Counted first so cash and physical stock close together.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onGoToBalance}
                className="shrink-0 rounded-lg border border-warn-border bg-surface px-2.5 py-1.5 text-[11px] font-bold text-warn"
              >
                Balance
              </button>
            </section>
          )}

          {!isClosed && (
            <>
              {/* Automated Expected Offload Rollup Card */}
              <section className="space-y-3 rounded-2xl border border-line-strong bg-surface p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                      Section Stock Offload &amp; Returns
                    </p>
                    <p className="mt-0.5 text-[11px] font-medium text-ink-muted">
                      Expected = Opening + Restocks + Returns − Sold − Bonus/Promo
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setReturnSheetOpen(true)}
                    className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg border border-accent-border bg-accent-soft px-2.5 text-[11px] font-bold text-accent"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Return
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2 tabular-nums">
                  <div className="rounded-xl border border-accent-border bg-accent-soft/75 p-2.5">
                    <p className="text-[10px] font-bold uppercase text-accent">Good Return</p>
                    <p className="mt-0.5 text-[13px] font-extrabold text-accent">
                      {formatUgx(preview.totalGoodValueUgx, false)}
                    </p>
                  </div>
                  <div className="rounded-xl border border-warn-border bg-warn-soft/70 p-2.5">
                    <p className="text-[10px] font-bold uppercase text-warn">Damaged Log</p>
                    <p className="mt-0.5 text-[13px] font-extrabold text-warn">
                      {formatUgx(preview.totalDamagedValueUgx, false)}
                    </p>
                  </div>
                  <div
                    className={`rounded-xl border p-2.5 ${
                      preview.totalShortageValueUgx > 0
                        ? 'border-danger-border bg-danger-soft'
                        : 'border-ok-border bg-ok-soft'
                    }`}
                  >
                    <p
                      className={`text-[10px] font-bold uppercase ${
                        preview.totalShortageValueUgx > 0 ? 'text-danger' : 'text-ok'
                      }`}
                    >
                      Shortage UGX
                    </p>
                    <p
                      className={`mt-0.5 text-[13px] font-extrabold ${
                        preview.totalShortageValueUgx > 0 ? 'text-danger' : 'text-ok'
                      }`}
                    >
                      {preview.totalShortageValueUgx > 0
                        ? `−${formatUgx(preview.totalShortageValueUgx, false)}`
                        : '0'}
                    </p>
                  </div>
                </div>

                {preview.totalOverageValueUgx > 0 && (
                  <p className="rounded-lg border border-warn-border bg-warn-soft px-2.5 py-1.5 text-[11px] font-bold text-warn tabular-nums">
                    Overage detected: +{preview.totalOverageUnits} unit(s) (+
                    {formatUgx(preview.totalOverageValueUgx)})
                  </p>
                )}

                {expectedItems.length > 0 && (
                  <button
                    type="button"
                    onClick={prefillExpectedAsGood}
                    className="min-h-[38px] w-full rounded-xl border border-line-strong bg-surface-subtle text-[12px] font-bold text-ink"
                  >
                    Prefill Expected Qty as Good / Resellable
                  </button>
                )}
              </section>

              {/* Itemized Offload Table / Cards */}
              {expectedItems.length === 0 ? (
                <div className="rounded-2xl border border-line bg-surface p-6 text-center">
                  <Package className="mx-auto h-7 w-7 text-ink-muted" />
                  <p className="mt-2 text-[14px] font-bold text-ink">
                    No stock issued in this section
                  </p>
                  <p className="mt-1 text-[12px] text-ink-muted">
                    Load stock in Load-Out (or log a Customer Return above) to reconcile offload quantities.
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {preview.lines.map((line) => {
                    const item = expectedItems.find((i) => i.product.id === line.productId)!;
                    const p = item.product;
                    const caseOnly = isCaseOnly(p);
                    const draft = getDraft(p.id);
                    const goodParsed = fromBaseUnits(draft.goodUnits, p.unitsPerCase);
                    const dmgParsed = fromBaseUnits(draft.damagedUnits, p.unitsPerCase);
                    const missingReason = draft.damagedUnits > 0 && !draft.damageReason.trim();

                    return (
                      <article
                        key={p.id}
                        className={`space-y-2.5 rounded-xl border p-3.5 ${
                          line.varianceUnits < 0
                            ? 'border-danger-border border-l-4 border-l-danger bg-danger-soft/25'
                            : line.varianceUnits > 0
                              ? 'border-warn-border border-l-4 border-l-warn bg-warn-soft/30'
                              : 'border-ok-border border-l-4 border-l-ok bg-surface'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="rounded bg-surface-subtle px-1.5 py-0.5 text-[10px] font-bold text-ink-secondary tabular-nums">
                                {formatSkuCode(p.code)}
                              </span>
                              <h3 className="text-[13px] font-extrabold text-ink">{p.name}</h3>
                            </div>
                            <p className="mt-0.5 text-[10px] font-medium text-ink-muted tabular-nums">
                              Open+R {formatCasesAndOut(line.openingUnits + line.restockUnits, p.unitsPerCase)}
                              {line.customerReturnUnits > 0
                                ? ` · Ret +${formatCasesAndOut(line.customerReturnUnits, p.unitsPerCase)}`
                                : ''}
                              {' · '}Sold −{formatCasesAndOut(line.soldPaidUnits, p.unitsPerCase)}
                              {line.promoBonusUnits > 0
                                ? ` · Bonus −${formatCasesAndOut(line.promoBonusUnits, p.unitsPerCase)}`
                                : ''}
                            </p>
                          </div>

                          {/* Live Stock Variance & Shortage UGX */}
                          <div className="shrink-0 text-right tabular-nums">
                            {line.varianceUnits === 0 ? (
                              <span className="inline-flex items-center gap-0.5 rounded border border-ok-border bg-ok-soft px-2 py-0.5 text-[10px] font-bold text-ok">
                                <Check className="h-3 w-3" />
                                Exact
                              </span>
                            ) : line.varianceUnits < 0 ? (
                              <div className="rounded border border-danger-border bg-danger-soft px-2 py-0.5 text-[10px] font-extrabold text-danger">
                                <p>Short {formatCasesAndOut(line.varianceUnits, p.unitsPerCase)}</p>
                                <p>−{formatUgx(line.shortageValueUgx)}</p>
                              </div>
                            ) : (
                              <div className="rounded border border-warn-border bg-warn-soft px-2 py-0.5 text-[10px] font-extrabold text-warn">
                                <p>Over +{formatCasesAndOut(line.varianceUnits, p.unitsPerCase)}</p>
                                <p>+{formatUgx(line.overageValueUgx)}</p>
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Expected vs Physical Readout */}
                        <div className="flex items-center justify-between rounded-lg border border-line bg-surface-subtle/70 px-2.5 py-1.5 text-[11px] tabular-nums">
                          <span className="font-semibold text-ink-secondary">
                            Expected Offload Qty
                          </span>
                          <span className="font-extrabold text-ink">
                            {formatCasesAndOut(line.expectedOffloadUnits, p.unitsPerCase)}
                          </span>
                        </div>

                        {/* Categorized Offload Entry: Good / Resellable vs Damaged / Expired */}
                        <div className="grid grid-cols-2 gap-2">
                          <div className="space-y-1 rounded-lg border border-accent-border/70 bg-accent-soft/40 p-2">
                            <p className="text-[10px] font-bold uppercase text-accent">
                              Good / Resellable
                            </p>
                            <div className="grid grid-cols-2 gap-1">
                              <div>
                                <label className="text-[9px] font-bold uppercase text-ink-muted">
                                  Ces
                                </label>
                                <input
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  value={goodParsed.cases === 0 ? '' : goodParsed.cases}
                                  placeholder="0"
                                  aria-label={`${p.name} Good Cases`}
                                  onChange={(e) =>
                                    setDraftUnits(
                                      p,
                                      'goodUnits',
                                      Number(e.target.value) || 0,
                                      goodParsed.outs
                                    )
                                  }
                                  className="min-h-[36px] w-full rounded-md border border-line-strong bg-surface px-1.5 text-center text-[13px] font-bold text-ink tabular-nums"
                                />
                              </div>
                              <div>
                                <label className="text-[9px] font-bold uppercase text-ink-muted">
                                  Out{caseOnly ? '*' : ''}
                                </label>
                                <input
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  disabled={caseOnly}
                                  value={
                                    caseOnly ? '0' : goodParsed.outs === 0 ? '' : goodParsed.outs
                                  }
                                  placeholder="0"
                                  aria-label={`${p.name} Good Loose`}
                                  onChange={(e) =>
                                    setDraftUnits(
                                      p,
                                      'goodUnits',
                                      goodParsed.cases,
                                      Number(e.target.value) || 0
                                    )
                                  }
                                  className="min-h-[36px] w-full rounded-md border border-line-strong bg-surface px-1.5 text-center text-[13px] font-bold text-ink tabular-nums disabled:bg-surface-subtle disabled:text-ink-muted"
                                />
                              </div>
                            </div>
                          </div>

                          <div className="space-y-1 rounded-lg border border-warn-border/80 bg-warn-soft/50 p-2">
                            <p className="text-[10px] font-bold uppercase text-warn">
                              Damaged / Expired
                            </p>
                            <div className="grid grid-cols-2 gap-1">
                              <div>
                                <label className="text-[9px] font-bold uppercase text-ink-muted">
                                  Ces
                                </label>
                                <input
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  value={dmgParsed.cases === 0 ? '' : dmgParsed.cases}
                                  placeholder="0"
                                  aria-label={`${p.name} Damaged Cases`}
                                  onChange={(e) =>
                                    setDraftUnits(
                                      p,
                                      'damagedUnits',
                                      Number(e.target.value) || 0,
                                      dmgParsed.outs
                                    )
                                  }
                                  className="min-h-[36px] w-full rounded-md border border-line-strong bg-surface px-1.5 text-center text-[13px] font-bold text-ink tabular-nums"
                                />
                              </div>
                              <div>
                                <label className="text-[9px] font-bold uppercase text-ink-muted">
                                  Out{caseOnly ? '*' : ''}
                                </label>
                                <input
                                  type="number"
                                  inputMode="numeric"
                                  min={0}
                                  disabled={caseOnly}
                                  value={
                                    caseOnly ? '0' : dmgParsed.outs === 0 ? '' : dmgParsed.outs
                                  }
                                  placeholder="0"
                                  aria-label={`${p.name} Damaged Loose`}
                                  onChange={(e) =>
                                    setDraftUnits(
                                      p,
                                      'damagedUnits',
                                      dmgParsed.cases,
                                      Number(e.target.value) || 0
                                    )
                                  }
                                  className="min-h-[36px] w-full rounded-md border border-line-strong bg-surface px-1.5 text-center text-[13px] font-bold text-ink tabular-nums disabled:bg-surface-subtle disabled:text-ink-muted"
                                />
                              </div>
                            </div>
                          </div>
                        </div>

                        {/* Required Damage Reason (routes to Quarantine Log) */}
                        {draft.damagedUnits > 0 && (
                          <div
                            className={`space-y-1.5 rounded-lg border p-2.5 ${
                              missingReason
                                ? 'border-danger-border bg-danger-soft'
                                : 'border-warn-border bg-warn-soft/40'
                            }`}
                          >
                            <p
                              className={`text-[10px] font-bold uppercase ${
                                missingReason ? 'text-danger' : 'text-warn'
                              }`}
                            >
                              Required Damage Reason (Quarantine Log)
                            </p>
                            <div className="flex flex-wrap gap-1">
                              {DAMAGE_REASONS.map((reason) => (
                                <button
                                  key={reason}
                                  type="button"
                                  onClick={() => setDamageReason(p.id, reason)}
                                  className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${
                                    draft.damageReason === reason
                                      ? 'border-accent bg-accent text-surface'
                                      : 'border-line bg-surface text-ink-secondary'
                                  }`}
                                >
                                  {reason}
                                </button>
                              ))}
                            </div>
                            <input
                              type="text"
                              value={draft.damageReason}
                              onChange={(e) => setDamageReason(p.id, e.target.value)}
                              placeholder="Required reason e.g. Leaking, Crushed, Expired..."
                              className="min-h-[36px] w-full rounded-lg border border-line-strong bg-surface px-2.5 text-[12px] text-ink focus:border-accent focus:outline-none"
                            />
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}

              {/* Dedicated Empty Crates / Returnable Bottles Counter */}
              <section className="space-y-2.5 rounded-2xl border border-line-strong bg-surface p-4">
                <p className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                  Empty Crates &amp; Returnable Bottles Offloaded
                </p>
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="space-y-1.5 rounded-xl border border-line bg-surface-subtle/60 p-2.5">
                    <p className="text-[11px] font-bold text-ink">Empty Crates</p>
                    <div className="grid grid-cols-2 gap-1.5">
                      <div>
                        <label className="text-[9px] font-bold uppercase text-ink-muted">
                          Expected
                        </label>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          value={expectedCrates}
                          onChange={(e) => setExpectedCrates(e.target.value)}
                          placeholder="0"
                          className="min-h-[38px] w-full rounded-lg border border-line-strong bg-surface px-2 text-center text-[13px] font-bold text-ink tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="text-[9px] font-bold uppercase text-ink-muted">
                          Offloaded
                        </label>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          value={actualCrates}
                          onChange={(e) => setActualCrates(e.target.value)}
                          placeholder="0"
                          className="min-h-[38px] w-full rounded-lg border border-line-strong bg-surface px-2 text-center text-[13px] font-bold text-ink tabular-nums"
                        />
                      </div>
                    </div>
                    <p
                      className={`text-[10px] font-bold tabular-nums ${
                        preview.empties.cratesVariance < 0
                          ? 'text-danger'
                          : preview.empties.cratesVariance > 0
                            ? 'text-warn'
                            : 'text-ok'
                      }`}
                    >
                      Variance:{' '}
                      {preview.empties.cratesVariance === 0
                        ? 'Balanced'
                        : preview.empties.cratesVariance > 0
                          ? `+${preview.empties.cratesVariance}`
                          : preview.empties.cratesVariance}
                    </p>
                  </div>

                  <div className="space-y-1.5 rounded-xl border border-line bg-surface-subtle/60 p-2.5">
                    <p className="text-[11px] font-bold text-ink">Returnable Bottles</p>
                    <div className="grid grid-cols-2 gap-1.5">
                      <div>
                        <label className="text-[9px] font-bold uppercase text-ink-muted">
                          Expected
                        </label>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          value={expectedBottles}
                          onChange={(e) => setExpectedBottles(e.target.value)}
                          placeholder="0"
                          className="min-h-[38px] w-full rounded-lg border border-line-strong bg-surface px-2 text-center text-[13px] font-bold text-ink tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="text-[9px] font-bold uppercase text-ink-muted">
                          Offloaded
                        </label>
                        <input
                          type="number"
                          inputMode="numeric"
                          min={0}
                          value={actualBottles}
                          onChange={(e) => setActualBottles(e.target.value)}
                          placeholder="0"
                          className="min-h-[38px] w-full rounded-lg border border-line-strong bg-surface px-2 text-center text-[13px] font-bold text-ink tabular-nums"
                        />
                      </div>
                    </div>
                    <p
                      className={`text-[10px] font-bold tabular-nums ${
                        preview.empties.bottlesVariance < 0
                          ? 'text-danger'
                          : preview.empties.bottlesVariance > 0
                            ? 'text-warn'
                            : 'text-ok'
                      }`}
                    >
                      Variance:{' '}
                      {preview.empties.bottlesVariance === 0
                        ? 'Balanced'
                        : preview.empties.bottlesVariance > 0
                          ? `+${preview.empties.bottlesVariance}`
                          : preview.empties.bottlesVariance}
                    </p>
                  </div>
                </div>
              </section>

              {/* Depot Storekeeper Sign-Off & Section Close */}
              <section className="space-y-3 rounded-2xl border border-line-strong bg-surface p-4">
                <div>
                  <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-accent">
                    <ShieldCheck className="h-4 w-4" />
                    Depot Storekeeper Sign-Off &amp; Section Reset
                  </p>
                  <p className="mt-0.5 text-[11px] text-ink-muted">
                    Finalizing adds Good qty to Main Depot sellable stock, logs Damaged qty to Quarantine, zeros out van inventory, and locks this section.
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label
                      htmlFor="storekeeper-name"
                      className="mb-1 block text-[11px] font-bold text-ink"
                    >
                      Storekeeper Name <span className="text-danger">*</span>
                    </label>
                    <input
                      id="storekeeper-name"
                      type="text"
                      value={storekeeperName}
                      onChange={(e) => setStorekeeperName(e.target.value)}
                      placeholder="Full name"
                      className="min-h-[42px] w-full rounded-xl border border-line-strong bg-surface px-3 text-[13px] font-semibold text-ink focus:border-accent focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="storekeeper-pin"
                      className="mb-1 block text-[11px] font-bold text-ink"
                    >
                      Approval PIN <span className="text-danger">*</span>
                    </label>
                    <input
                      id="storekeeper-pin"
                      type="password"
                      inputMode="numeric"
                      value={storekeeperPin}
                      onChange={(e) => setStorekeeperPin(e.target.value)}
                      placeholder="PIN"
                      className="min-h-[42px] w-full rounded-xl border border-line-strong bg-surface px-3 text-[14px] font-bold tracking-widest text-ink focus:border-accent focus:outline-none"
                    />
                  </div>
                </div>

                <SignaturePad value={signatureDataUrl} onChange={setSignatureDataUrl} />

                <div>
                  <label
                    htmlFor="offload-note"
                    className="mb-1 block text-[11px] font-bold text-ink"
                  >
                    Offload Note (Optional)
                  </label>
                  <input
                    id="offload-note"
                    type="text"
                    value={offloadNote}
                    onChange={(e) => setOffloadNote(e.target.value)}
                    placeholder="Bay number, seal status, remarks..."
                    className="min-h-[40px] w-full rounded-xl border border-line bg-surface px-3 text-[12px] text-ink focus:border-accent focus:outline-none"
                  />
                </div>

                <label className="flex items-start gap-2.5 rounded-xl border border-line bg-surface-subtle/70 p-2.5 text-[12px] font-semibold text-ink">
                  <input
                    type="checkbox"
                    checked={confirmationChecked}
                    onChange={(e) => setConfirmationChecked(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-accent"
                  />
                  <span>
                    I confirm the physical offload counts, damaged quarantine stock, and empties balance for this section.
                  </span>
                </label>

                {error && (
                  <p
                    role="alert"
                    className="rounded-lg border border-danger-border bg-danger-soft px-3 py-2 text-[12px] font-semibold text-danger"
                  >
                    {error}
                  </p>
                )}

                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleFinalize()}
                  className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 text-[14px] font-bold text-surface active:bg-accent-hover disabled:opacity-50"
                >
                  <ShieldCheck className="h-4 w-4" />
                  {submitting
                    ? 'Closing Section...'
                    : 'Finalize Offload & Close Section'}
                </button>
              </section>
            </>
          )}
        </div>
      )}

      {/* ---------------- Sub-View 2: Main Depot Sellable Inventory ---------------- */}
      {subView === 'depot' && (
        <section className="space-y-2.5 rounded-2xl border border-line-strong bg-surface p-4">
          <div>
            <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-accent">
              <Archive className="h-4 w-4" />
              Main Depot Sellable Inventory
            </p>
            <p className="mt-0.5 text-[11px] text-ink-muted">
              Updated only by confirmed Good / Resellable offload returns (excludes Damaged / Quarantine stock).
            </p>
          </div>
          {depotStockProducts.length === 0 ? (
            <p className="rounded-xl border border-line bg-surface-subtle p-4 text-center text-[12px] text-ink-muted">
              No Good offload stock returned to Main Depot yet.
            </p>
          ) : (
            <div className="divide-y divide-line">
              {depotStockProducts.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0 tabular-nums"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-bold text-ink">
                      {formatSkuCode(p.code)} {p.name}
                    </p>
                    <p className="text-[10px] text-ink-muted">{p.category}</p>
                  </div>
                  <span className="shrink-0 rounded-lg border border-accent-border bg-accent-soft px-2.5 py-1 text-[12px] font-extrabold text-accent">
                    {formatCasesAndOut(p.depotSellableUnits ?? 0, p.unitsPerCase)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* ---------------- Sub-View 3: Damaged / Quarantine Stock Log ---------------- */}
      {subView === 'damaged' && (
        <section className="space-y-2.5 rounded-2xl border border-line-strong bg-surface p-4">
          <div>
            <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-warn">
              <Trash2 className="h-4 w-4" />
              Damaged / Quarantine Stock Log
            </p>
            <p className="mt-0.5 text-[11px] text-ink-muted">
              Isolated from Main Depot sellable inventory for inspection, write-off, or supplier claims.
            </p>
          </div>
          {damagedStockLog.length === 0 ? (
            <p className="rounded-xl border border-line bg-surface-subtle p-4 text-center text-[12px] text-ink-muted">
              No damaged or expired items quarantined yet.
            </p>
          ) : (
            <div className="divide-y divide-line">
              {damagedStockLog.map((d) => (
                <div key={d.id} className="space-y-0.5 py-2.5 first:pt-0 last:pb-0 tabular-nums">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-[13px] font-bold text-ink">
                        {formatSkuCode(d.productCode)} {d.productName}
                      </p>
                      <p className="text-[11px] font-semibold text-warn">
                        Reason: {d.reason}
                      </p>
                      <p className="text-[10px] text-ink-muted">
                        {d.dayId} · {formatCasesAndOut(d.damagedUnits, d.unitsPerCaseSnapshot)} ·{' '}
                        {d.storekeeperName}
                      </p>
                    </div>
                    <span className="shrink-0 text-[12px] font-extrabold text-danger">
                      {formatUgx(d.valueUgx)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <CustomerReturnSheet
        open={returnSheetOpen}
        products={products}
        onClose={() => setReturnSheetOpen(false)}
        onSubmit={onRecordCustomerReturn}
      />

      <SectionOffloadSlipSheet
        offload={slipOpen ? activeDayOffload : null}
        settings={settings}
        onClose={() => setSlipOpen(false)}
        onToast={onToast}
      />
    </div>
  );
}
