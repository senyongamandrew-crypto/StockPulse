import {
  Download,
  Upload,
  RotateCcw,
  Trash2,
  CalendarDays,
  Undo2,
  Database,
  CheckCircle2,
  AlertTriangle,
  User,
  Copy,
  FileText,
  Check,
  Receipt,
  Landmark,
  Calculator,
  ShieldCheck,
  Percent,
  Eye,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BottomSheet } from '../components/BottomSheet';
import { CashDepositSheet } from '../components/CashDepositSheet';
import { DenominationCounterSheet } from '../components/DenominationCounterSheet';
import { QuantityStepper } from '../components/QuantityStepper';
import { RouteProgressCard } from '../components/RouteProgressCard';
import { SectionOffloadPanel } from '../components/SectionOffloadPanel';
import { SpreadsheetExportBar } from '../components/SpreadsheetExportBar';
import { SupervisorPinSheet } from '../components/SupervisorPinSheet';
import {
  buildDailyBalancingDataset,
  exportSpreadsheetFile,
} from '../domain/spreadsheetExport';
import { EXPENSE_CATEGORY_LABELS } from '../domain/expenses';
import type { FinalizeSectionOffloadInput } from '../db/stockPulseDb';
import {
  formatDateTime,
  formatRouteDate,
  formatSkuCode,
  formatTime,
  formatUgx,
  getLocalDateId,
  triggerFileDownload,
} from '../domain/format';
import {
  getReversedMovementIds,
  movementTypeLabel,
  type RouteDaySummary,
} from '../domain/ledger';
import {
  buildBackupPayload,
  validateBackupJson,
} from '../domain/backup';
import { buildDailyRouteReportText, copyTextToClipboard } from '../domain/report';
import { formatCasesAndOut, fromBaseUnits, isCaseOnly, toBaseUnits } from '../domain/units';
import type { CashReconciliationSummary, StockAuditSummary } from '../domain/audit';
import type { DailyRouteProgress } from '../domain/route';
import type {
  AppSettings,
  BackupPayload,
  CashDeposit,
  DamagedStockEntry,
  DayAuditRecord,
  FieldExpense,
  PaymentCollection,
  Product,
  Promotion,
  RouteDay,
  SaleRecord,
  SectionOffloadRecord,
  Shop,
  ShopVisit,
  StockMovement,
  SyncQueueItem,
  TabId,
} from '../types/domain';

interface BalanceScreenProps {
  activeDay: RouteDay;
  days: RouteDay[];
  products: Product[];
  promotions: Promotion[];
  sales: SaleRecord[];
  audits: DayAuditRecord[];
  shops: Shop[];
  visits: ShopVisit[];
  payments: PaymentCollection[];
  expenses: FieldExpense[];
  deposits: CashDeposit[];
  offloads: SectionOffloadRecord[];
  damagedStockLog: DamagedStockEntry[];
  activeDayExpenses: FieldExpense[];
  activeDayDeposits: CashDeposit[];
  activeDayOffload: SectionOffloadRecord | null;
  syncQueue: SyncQueueItem[];
  allMovements: StockMovement[];
  activeDayMovements: StockMovement[];
  activeDayAudit: DayAuditRecord | null;
  settings: AppSettings;
  summary: RouteDaySummary;
  cash: CashReconciliationSummary;
  stockAudit: StockAuditSummary;
  routeProgress: DailyRouteProgress;
  isPersisted: boolean | null;
  onReverseMovement: (movement: StockMovement) => Promise<void>;
  onSetPhysicalCount: (productId: string, totalUnits: number | null) => Promise<void>;
  onSetActualCash: (
    amount: number | null,
    denominations?: Record<string, number>
  ) => Promise<void>;
  onOpenAddExpense: () => void;
  onApproveExpense: (
    expenseId: string,
    pin: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onVoidExpense: (expenseId: string) => Promise<void>;
  onAddDeposit: (params: {
    channelName: string;
    referenceId: string;
    amountUgx: number;
    timestamp?: string;
    note?: string;
  }) => Promise<void>;
  onToggleDepositVerification: (
    depositId: string,
    nextStatus: 'pending_verification' | 'verified',
    pin: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onVoidDeposit: (depositId: string) => Promise<void>;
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
  onSaveSettings: (patch: Partial<Omit<AppSettings, 'id'>>) => Promise<void>;
  onSelectRouteDay: (dayId: string) => Promise<void>;
  onResetActiveDay: () => Promise<void>;
  onRestoreCatalog: () => Promise<void>;
  onRestoreBackup: (payload: BackupPayload) => Promise<void>;
  onNavigate: (tab: TabId) => void;
  onShowToast: (msg: string, tone?: 'default' | 'ok' | 'warn') => void;
}

type BalanceView = 'audit' | 'offload' | 'ledger' | 'data';

export function BalanceScreen({
  activeDay,
  days,
  products,
  promotions,
  sales,
  audits,
  shops,
  visits,
  payments,
  expenses,
  deposits,
  offloads,
  damagedStockLog,
  activeDayExpenses,
  activeDayDeposits,
  activeDayOffload,
  syncQueue,
  allMovements,
  activeDayMovements,
  activeDayAudit,
  settings,
  summary,
  cash,
  stockAudit,
  routeProgress,
  isPersisted,
  onReverseMovement,
  onSetPhysicalCount,
  onSetActualCash,
  onOpenAddExpense,
  onApproveExpense,
  onVoidExpense,
  onAddDeposit,
  onToggleDepositVerification,
  onVoidDeposit,
  onRecordCustomerReturn,
  onFinalizeOffload,
  onSaveSettings,
  onSelectRouteDay,
  onResetActiveDay,
  onRestoreCatalog,
  onRestoreBackup,
  onNavigate,
  onShowToast,
}: BalanceScreenProps) {
  const [view, setView] = useState<BalanceView>('audit');
  const [voidTarget, setVoidTarget] = useState<StockMovement | null>(null);
  const [confirmClearDay, setConfirmClearDay] = useState(false);
  const [confirmRestoreCat, setConfirmRestoreCat] = useState(false);
  const [reportSheetOpen, setReportSheetOpen] = useState(false);
  const [depositSheetOpen, setDepositSheetOpen] = useState(false);
  const [denomSheetOpen, setDenomSheetOpen] = useState(false);
  const [receiptPreview, setReceiptPreview] = useState<FieldExpense | null>(null);
  const [pinRequest, setPinRequest] = useState<
    | null
    | { kind: 'approve_expense'; expense: FieldExpense }
    | {
        kind: 'toggle_deposit';
        deposit: CashDeposit;
        nextStatus: 'pending_verification' | 'verified';
      }
  >(null);
  const [pendingBackup, setPendingBackup] = useState<BackupPayload | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [newDayId, setNewDayId] = useState(() => getLocalDateId());
  const [salesmanDraft, setSalesmanDraft] = useState(settings.salesmanName);
  const [depotDraft, setDepotDraft] = useState(settings.depotName);
  const [routeDraft, setRouteDraft] = useState(settings.routeLabel);
  const [operatorRoleDraft, setOperatorRoleDraft] = useState<'owner' | 'manager' | 'salesman'>(
    settings.operatorRole ?? 'owner'
  );
  const [tinDraft, setTinDraft] = useState(settings.companyTin ?? '');
  const [vatEnabledDraft, setVatEnabledDraft] = useState(settings.vatEnabled ?? true);
  const [overrideCodeDraft, setOverrideCodeDraft] = useState(
    settings.supervisorOverrideCode ?? '2026'
  );
  const [expenseThresholdDraft, setExpenseThresholdDraft] = useState(
    String(settings.expenseApprovalThresholdUgx ?? 50000)
  );
  const [maxDiscountDraft, setMaxDiscountDraft] = useState(
    String(settings.maxDiscountPct ?? 5)
  );
  const [printerWidthDraft, setPrinterWidthDraft] = useState<'58mm' | '80mm'>(
    settings.printerPaperWidth ?? '58mm'
  );
  const [syncUrlDraft, setSyncUrlDraft] = useState(settings.syncEndpointUrl ?? '');
  const [gmapsKeyDraft, setGmapsKeyDraft] = useState(settings.googleMapsApiKey ?? '');
  const [cashDraft, setCashDraft] = useState<string>(() =>
    cash.actualCashUgx === null ? '' : String(cash.actualCashUgx)
  );
  const cashFocusedRef = useRef(false);
  const physCasesAnchorRef = useRef<Map<string, number>>(new Map());
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSalesmanDraft(settings.salesmanName);
    setDepotDraft(settings.depotName);
    setRouteDraft(settings.routeLabel);
    setOperatorRoleDraft(settings.operatorRole ?? 'owner');
    setTinDraft(settings.companyTin ?? '');
    setVatEnabledDraft(settings.vatEnabled ?? true);
    setOverrideCodeDraft(settings.supervisorOverrideCode ?? '2026');
    setExpenseThresholdDraft(String(settings.expenseApprovalThresholdUgx ?? 50000));
    setMaxDiscountDraft(String(settings.maxDiscountPct ?? 5));
    setPrinterWidthDraft(settings.printerPaperWidth ?? '58mm');
    setSyncUrlDraft(settings.syncEndpointUrl ?? '');
    setGmapsKeyDraft(settings.googleMapsApiKey ?? '');
  }, [
    settings.salesmanName,
    settings.depotName,
    settings.routeLabel,
    settings.operatorRole,
    settings.companyTin,
    settings.vatEnabled,
    settings.supervisorOverrideCode,
    settings.expenseApprovalThresholdUgx,
    settings.maxDiscountPct,
    settings.printerPaperWidth,
    settings.syncEndpointUrl,
    settings.googleMapsApiKey,
  ]);

  useEffect(() => {
    if (!cashFocusedRef.current) {
      setCashDraft(cash.actualCashUgx === null ? '' : String(cash.actualCashUgx));
    }
  }, [cash.actualCashUgx, activeDay.id]);

  const productById = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products]
  );

  const reversedIds = useMemo(
    () => getReversedMovementIds(activeDayMovements),
    [activeDayMovements]
  );

  const reportText = useMemo(
    () =>
      buildDailyRouteReportText({
        day: activeDay,
        settings,
        summary,
        cash,
        stockAudit,
        routeProgress,
      }),
    [activeDay, settings, summary, cash, stockAudit, routeProgress]
  );

  const balancingDataset = useMemo(
    () =>
      buildDailyBalancingDataset({
        dayId: activeDay.id,
        settings,
        cash,
        dayExpenses: activeDayExpenses,
        dayDeposits: activeDayDeposits,
        stockAudit,
      }),
    [activeDay.id, settings, cash, activeDayExpenses, activeDayDeposits, stockAudit]
  );

  const handleCopyReport = async () => {
    const ok = await copyTextToClipboard(reportText);
    if (ok) {
      onShowToast('Daily Route Report text copied for WhatsApp/SMS.', 'ok');
    } else {
      setReportSheetOpen(true);
    }
  };

  const handleExportCsv = async () => {
    const result = await exportSpreadsheetFile(balancingDataset, 'csv');
    if (!result.ok) {
      onShowToast(result.error, 'warn');
      return;
    }
    if (result.method === 'cancelled') return;
    onShowToast(
      result.method === 'download'
        ? 'Daily Balancing CSV exported.'
        : 'Daily Balancing CSV ready to share.',
      'ok'
    );
  };

  const handleExportJson = () => {
    const payload = buildBackupPayload(products, days, allMovements, settings, {
      promotions,
      sales,
      audits,
      shops,
      visits,
      payments,
      expenses,
      deposits,
      offloads,
      damagedStockLog,
      syncQueue,
    });
    triggerFileDownload(
      `stockpulse-backup-${activeDay.id}.json`,
      JSON.stringify(payload, null, 2),
      'application/json'
    );
    onShowToast('Full JSON v6 backup downloaded.', 'ok');
  };

  const handleFileChange = async (file: File | null) => {
    if (!file) return;
    setImportError(null);
    try {
      const text = await file.text();
      const result = validateBackupJson(text);
      if (!result.ok) {
        setImportError(result.error);
        return;
      }
      setPendingBackup(result.data);
    } catch {
      setImportError('Could not read the selected backup file.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-3 px-4 pb-8 pt-3">
      {/* Sub-Navigation */}
      <div className="grid grid-cols-4 gap-1 rounded-xl border border-line bg-surface-subtle p-1">
        {(
          [
            { id: 'audit', label: 'Balance' },
            { id: 'offload', label: activeDayOffload ? 'Offload ✓' : 'Offload' },
            { id: 'ledger', label: `Ledger` },
            { id: 'data', label: 'Data' },
          ] as const
        ).map((tab) => {
          const active = view === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setView(tab.id)}
              className={`min-h-[40px] rounded-lg px-1.5 text-[12px] font-bold transition-colors ${
                active
                  ? 'border border-line-strong bg-surface text-ink'
                  : 'text-ink-muted hover:text-ink'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* ---------------- View 1: End-of-Day Audit ---------------- */}
      {view === 'audit' && (
        <div className="space-y-3">
          {/* Structured Spreadsheet Export (Primary) + WhatsApp Text Summary (Secondary) */}
          <section className="space-y-2.5 rounded-2xl border border-line-strong bg-surface p-3.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-accent">
                Export Daily Balancing
              </p>
              <span className="rounded bg-accent-soft px-1.5 py-0.5 text-[10px] font-bold text-accent">
                Sheets / Excel
              </span>
            </div>

            <SpreadsheetExportBar
              dataset={balancingDataset}
              hint="3 Excel tabs: Reconciliation Summary, Expenses & Deposits Log, Stock Reconciliation"
              onToast={onShowToast}
            />

            <div className="grid grid-cols-[1fr_auto] gap-1.5 border-t border-line pt-2">
              <button
                type="button"
                onClick={() => void handleCopyReport()}
                className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-line bg-surface-subtle px-3 text-[11px] font-bold text-ink-secondary active:bg-line/40"
              >
                <Copy className="h-3.5 w-3.5" />
                Copy WhatsApp Text Report
              </button>
              <button
                type="button"
                onClick={() => setReportSheetOpen(true)}
                aria-label="Preview daily route report"
                className="inline-flex min-h-[38px] items-center justify-center gap-1 rounded-xl border border-line bg-surface-subtle px-3 text-[11px] font-bold text-ink-secondary active:bg-line/40"
              >
                <FileText className="h-3.5 w-3.5" />
                View
              </button>
            </div>
          </section>

          {/* Daily Route Progress Summary */}
          <RouteProgressCard
            progress={routeProgress}
            compact
            onOpenRoute={() => onNavigate('route')}
          />

          {/* Cash & Collections Reconciliation Card (Phase 5 Anti-Fraud Controls) */}
          <section className="space-y-3 rounded-2xl border border-line-strong bg-surface p-4">
            {/* Gross Sales | Discounts Given | Net Collectible Header */}
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                  Net Collectible Sales
                </p>
                <p className="mt-1 text-[26px] font-extrabold leading-none text-ink tabular-nums">
                  {formatUgx(cash.netCollectibleSalesUgx)}
                </p>
                <p className="mt-1 text-[11px] font-medium text-ink-muted tabular-nums">
                  {cash.activeSaleCount} active receipt{cash.activeSaleCount === 1 ? '' : 's'}
                  {cash.voidedSaleCount > 0 ? ` (${cash.voidedSaleCount} voided)` : ''}
                </p>
              </div>
              <span
                className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${
                  activeDay.status === 'locked'
                    ? 'border-accent-border bg-accent-soft text-accent'
                    : 'border-line bg-surface-subtle text-ink-secondary'
                }`}
              >
                {activeDay.status}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-line bg-surface-subtle/60 p-2.5 text-[11px] tabular-nums">
              <div>
                <p className="text-[10px] font-bold uppercase text-ink-muted">Gross Sales</p>
                <p className="mt-0.5 text-[13px] font-extrabold text-ink">
                  {formatUgx(cash.grossSalesValueUgx, false)}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase text-ink-muted">Discounts</p>
                <p
                  className={`mt-0.5 text-[13px] font-extrabold ${
                    cash.overLimitDiscountCount > 0
                      ? 'text-danger'
                      : cash.totalDiscountsUgx > 0
                        ? 'text-warn'
                        : 'text-ink-muted'
                  }`}
                >
                  −{formatUgx(cash.totalDiscountsUgx, false)}
                </p>
              </div>
              <div>
                <p className="text-[10px] font-bold uppercase text-ink-muted">Net Sales</p>
                <p className="mt-0.5 text-[13px] font-extrabold text-accent">
                  {formatUgx(cash.netCollectibleSalesUgx, false)}
                </p>
              </div>
            </div>

            {/* Quick Action Buttons */}
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={onOpenAddExpense}
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-accent-border bg-accent-soft px-2.5 text-[12px] font-bold text-accent active:bg-accent/15"
              >
                <Receipt className="h-3.5 w-3.5 shrink-0" />
                Add Field Expense
              </button>
              <button
                type="button"
                onClick={() => setDepositSheetOpen(true)}
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-line-strong bg-surface px-2.5 text-[12px] font-bold text-ink active:bg-surface-subtle"
              >
                <Landmark className="h-3.5 w-3.5 shrink-0 text-accent" />
                Log Bank Deposit
              </button>
            </div>

            {/* Payment Channel Split + Old Debt Collected Today */}
            <div className="grid grid-cols-2 gap-2 tabular-nums">
              <div className="rounded-xl border border-line bg-surface p-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wide text-ink-muted">
                  Cash Sales
                </p>
                <p className="mt-0.5 text-[14px] font-extrabold text-ink">
                  {formatUgx(cash.cashSalesUgx)}
                </p>
              </div>
              <div className="rounded-xl border border-line bg-surface p-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wide text-ink-muted">
                  Direct Digital / MoMo
                </p>
                <p className="mt-0.5 text-[14px] font-extrabold text-ink">
                  {formatUgx(cash.totalMomoUgx)}
                </p>
              </div>
              <div className="rounded-xl border border-line bg-surface p-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wide text-ink-muted">
                  Credit Sales (Unpaid)
                </p>
                <p className="mt-0.5 text-[14px] font-extrabold text-warn">
                  {formatUgx(cash.totalCreditUgx)}
                </p>
              </div>
              <div className="rounded-xl border border-accent-border bg-accent-soft/75 p-2.5">
                <p className="text-[10px] font-bold uppercase tracking-wide text-accent">
                  Old Debt Collected
                </p>
                <p className="mt-0.5 text-[14px] font-extrabold text-accent">
                  {formatUgx(cash.totalDebtCollectedUgx)}
                </p>
                {(cash.debtCollectedCashUgx > 0 || cash.debtCollectedMomoUgx > 0) && (
                  <p className="text-[10px] font-medium text-ink-secondary">
                    Cash {formatUgx(cash.debtCollectedCashUgx, false)} · MoMo{' '}
                    {formatUgx(cash.debtCollectedMomoUgx, false)}
                  </p>
                )}
              </div>
            </div>

            {/* Automated Expected Cash Formula Breakdown & Actual Counted Input */}
            <div className="space-y-2.5 rounded-xl border border-line bg-surface-subtle/70 p-3">
              <div className="space-y-1 text-[12px] tabular-nums">
                <div className="flex justify-between text-ink-secondary">
                  <span>Cash Sales + Cash Debt Collected</span>
                  <span className="font-bold text-ink">
                    +{formatUgx(cash.cashSalesUgx + cash.debtCollectedCashUgx, false)}
                  </span>
                </div>
                <div className="flex justify-between text-ink-secondary">
                  <span>Verified Bank / Depot Deposits</span>
                  <span className="font-bold text-accent">
                    −{formatUgx(cash.verifiedDepositsUgx, false)}
                  </span>
                </div>
                {cash.pendingDepositsUgx > 0 && (
                  <div className="flex justify-between text-[11px] text-warn">
                    <span>Pending Deposits (excluded until verified)</span>
                    <span className="font-bold">{formatUgx(cash.pendingDepositsUgx, false)}</span>
                  </div>
                )}
                <div className="flex justify-between text-ink-secondary">
                  <span>Approved Field Expenses</span>
                  <span className="font-bold text-accent">
                    −{formatUgx(cash.approvedExpensesUgx, false)}
                  </span>
                </div>
                {cash.pendingExpensesUgx > 0 && (
                  <div className="flex justify-between text-[11px] text-warn">
                    <span>Pending Expenses (excluded until approved)</span>
                    <span className="font-bold">{formatUgx(cash.pendingExpensesUgx, false)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between border-t border-line pt-1.5 text-[14px]">
                  <span className="font-bold text-ink">Expected Cash in Hand</span>
                  <span className="font-extrabold text-ink">
                    {formatUgx(cash.expectedCashUgx)}
                  </span>
                </div>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label
                    htmlFor="actual-cash-input"
                    className="text-[11px] font-bold uppercase tracking-wide text-ink-secondary"
                  >
                    Actual Physical Cash Counted (UGX)
                  </label>
                  <button
                    type="button"
                    onClick={() => setDenomSheetOpen(true)}
                    className="inline-flex items-center gap-1 rounded-md border border-accent-border bg-accent-soft px-2 py-0.5 text-[10px] font-bold text-accent"
                  >
                    <Calculator className="h-3 w-3" />
                    Count Notes
                  </button>
                </div>
                <input
                  id="actual-cash-input"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={cashDraft}
                  placeholder="Enter counted physical cash"
                  onFocus={() => {
                    cashFocusedRef.current = true;
                  }}
                  onChange={(e) => {
                    const raw = e.target.value;
                    setCashDraft(raw);
                    if (raw.trim() === '') {
                      void onSetActualCash(null);
                      return;
                    }
                    const parsed = Math.round(Number(raw));
                    if (Number.isFinite(parsed) && parsed >= 0) {
                      void onSetActualCash(parsed);
                    }
                  }}
                  onBlur={() => {
                    cashFocusedRef.current = false;
                  }}
                  className="min-h-[46px] w-full rounded-xl border border-line-strong bg-surface px-3 text-[17px] font-extrabold text-ink tabular-nums placeholder:text-[13px] placeholder:font-medium placeholder:text-ink-muted focus:border-accent focus:outline-none"
                />
              </div>

              {cash.cashVarianceUgx !== null && (
                <div className="space-y-2">
                  <div
                    className={`flex items-center justify-between rounded-lg border px-3 py-2 text-[12px] font-bold tabular-nums ${
                      cash.cashVarianceUgx === 0
                        ? 'border-ok-border bg-ok-soft text-ok'
                        : cash.cashVarianceUgx < 0
                          ? 'border-danger-border bg-danger-soft text-danger'
                          : 'border-warn-border bg-warn-soft text-warn'
                    }`}
                  >
                    <span>
                      {cash.cashVarianceUgx === 0
                        ? 'Final Variance: Balanced'
                        : cash.cashVarianceUgx < 0
                          ? 'Final Variance: Shortage'
                          : 'Final Variance: Overage'}
                    </span>
                    <span>
                      {cash.cashVarianceUgx > 0 ? '+' : ''}
                      {formatUgx(cash.cashVarianceUgx)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setView('offload')}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-accent px-4 text-[13px] font-bold text-surface active:bg-accent-hover"
                  >
                    <CheckCircle2 className="h-4 w-4" />
                    Cash Counted — Open Stock Offload &amp; Returns →
                  </button>
                </div>
              )}
            </div>

            {/* Promo / Bonus Stock Value Given */}
            <div className="rounded-xl border border-accent-border bg-accent-soft/75 p-2.5 tabular-nums">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[10px] font-bold uppercase tracking-wide text-accent">
                  Promo / Bonus Stock Value Given
                </p>
                <p className="text-[14px] font-extrabold text-accent">
                  {formatUgx(cash.totalBonusValueUgx)}
                </p>
              </div>
              <p className="mt-0.5 text-[11px] font-medium text-ink-secondary">
                Auto promos: {formatUgx(cash.totalPromoBonusValueUgx)} · Manual field bonus:{' '}
                {formatUgx(cash.totalManualBonusValueUgx)}
              </p>
            </div>

            {/* Discounts Audit Breakdown */}
            {(cash.discountsAudit.length > 0 || cash.totalDiscountsUgx > 0) && (
              <div
                className={`rounded-xl border p-3 ${
                  cash.overLimitDiscountCount > 0
                    ? 'border-danger-border bg-danger-soft/60'
                    : 'border-warn-border bg-warn-soft/50'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <p
                    className={`inline-flex items-center gap-1 text-[11px] font-bold uppercase tracking-wide ${
                      cash.overLimitDiscountCount > 0 ? 'text-danger' : 'text-warn'
                    }`}
                  >
                    <Percent className="h-3.5 w-3.5" />
                    Discounts Audit ({cash.discountsAudit.length})
                  </p>
                  <span className="text-[10px] font-bold text-ink-secondary tabular-nums">
                    Limit: {settings.maxDiscountPct ?? 5}%
                  </span>
                </div>
                <div className="mt-2 divide-y divide-line/60">
                  {cash.discountsAudit.map((d) => (
                    <div
                      key={d.saleId}
                      className="flex items-start justify-between gap-2 py-1.5 text-[12px] first:pt-0 last:pb-0 tabular-nums"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-bold text-ink">
                          #R{String(d.receiptNumber).padStart(2, '0')} {d.shopName}
                        </p>
                        <p className="text-[10px] text-ink-secondary">
                          Gross {formatUgx(d.grossValueUgx, false)} → Net{' '}
                          {formatUgx(d.netBillUgx, false)} · {d.effectivePct}%
                          {d.exceededLimit && (
                            <span className="ml-1 font-bold text-danger">
                              · OVER LIMIT{d.overrideUsed ? ' (PIN Approved)' : ''}
                            </span>
                          )}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 font-extrabold ${
                          d.exceededLimit ? 'text-danger' : 'text-warn'
                        }`}
                      >
                        −{formatUgx(d.discountUgx)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Categorized Field Expenses List & Approval Lock */}
            {activeDayExpenses.filter((e) => !e.voided).length > 0 && (
              <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-ink-muted">
                    Field Expenses ({activeDayExpenses.filter((e) => !e.voided).length})
                  </p>
                  <span className="text-[10px] font-bold text-ink-secondary tabular-nums">
                    Auto ≤ {formatUgx(settings.expenseApprovalThresholdUgx ?? 50000, false)}
                  </span>
                </div>
                <div className="divide-y divide-line">
                  {activeDayExpenses
                    .filter((e) => !e.voided)
                    .map((exp) => {
                      const pending = exp.approvalStatus === 'pending_manager';
                      return (
                        <div key={exp.id} className="space-y-1.5 py-2 first:pt-0 last:pb-0">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="rounded bg-surface-subtle px-1.5 py-0.5 text-[10px] font-bold text-ink-secondary">
                                  {EXPENSE_CATEGORY_LABELS[exp.category]}
                                </span>
                                <span
                                  className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                                    pending
                                      ? 'border-warn-border bg-warn-soft text-warn'
                                      : 'border-accent-border bg-accent-soft text-accent'
                                  }`}
                                >
                                  {pending
                                    ? 'Pending Manager Approval'
                                    : exp.autoApproved
                                      ? 'Approved (Auto)'
                                      : 'Approved (PIN)'}
                                </span>
                              </div>
                              <p className="mt-1 text-[12px] font-bold text-ink">
                                {exp.description}
                              </p>
                              <p className="text-[10px] text-ink-muted tabular-nums">
                                {formatTime(exp.createdAt)}
                                {exp.reference ? ` · Ref: ${exp.reference}` : ''}
                              </p>
                            </div>
                            <span className="shrink-0 text-[13px] font-extrabold text-ink tabular-nums">
                              −{formatUgx(exp.amountUgx)}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {exp.receiptPhotoDataUrl && (
                              <button
                                type="button"
                                onClick={() => setReceiptPreview(exp)}
                                className="inline-flex min-h-[30px] items-center gap-1 rounded-md border border-line bg-surface-subtle px-2 text-[11px] font-bold text-accent"
                              >
                                <Eye className="h-3 w-3" />
                                View Photo
                              </button>
                            )}
                            {pending && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPinRequest({ kind: 'approve_expense', expense: exp })
                                }
                                className="inline-flex min-h-[30px] items-center gap-1 rounded-md bg-accent px-2.5 text-[11px] font-bold text-surface"
                              >
                                <ShieldCheck className="h-3 w-3" />
                                Approve (PIN)
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void onVoidExpense(exp.id)}
                              className="inline-flex min-h-[30px] items-center gap-1 rounded-md border border-danger-border bg-danger-soft px-2 text-[11px] font-bold text-danger"
                            >
                              Void
                            </button>
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            )}

            {/* Mid-Route Bank & Depot Deposits List */}
            {activeDayDeposits.filter((d) => !d.voided).length > 0 && (
              <div className="space-y-2 rounded-xl border border-line bg-surface p-3">
                <p className="text-[11px] font-bold uppercase tracking-wide text-ink-muted">
                  Mid-Route Bank &amp; Depot Deposits (
                  {activeDayDeposits.filter((d) => !d.voided).length})
                </p>
                <div className="divide-y divide-line">
                  {activeDayDeposits
                    .filter((d) => !d.voided)
                    .map((dep) => {
                      const isVerified = dep.verificationStatus === 'verified';
                      return (
                        <div key={dep.id} className="space-y-1.5 py-2 first:pt-0 last:pb-0">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="truncate text-[13px] font-bold text-ink">
                                {dep.channelName}
                              </p>
                              <p className="text-[10px] font-medium text-ink-muted tabular-nums">
                                Ref: {dep.referenceId} · {formatTime(dep.timestamp)}
                              </p>
                            </div>
                            <span className="shrink-0 text-[13px] font-extrabold text-ink tabular-nums">
                              {formatUgx(dep.amountUgx)}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setPinRequest({
                                  kind: 'toggle_deposit',
                                  deposit: dep,
                                  nextStatus: isVerified ? 'pending_verification' : 'verified',
                                })
                              }
                              className={`inline-flex min-h-[30px] items-center gap-1 rounded-md border px-2.5 text-[11px] font-bold ${
                                isVerified
                                  ? 'border-accent-border bg-accent-soft text-accent'
                                  : 'border-warn-border bg-warn-soft text-warn'
                              }`}
                            >
                              <ShieldCheck className="h-3 w-3" />
                              {isVerified ? 'Verified (Tap to Unverify)' : 'Pending Verification → Verify'}
                            </button>
                            <button
                              type="button"
                              onClick={() => void onVoidDeposit(dep.id)}
                              className="inline-flex min-h-[30px] items-center gap-1 rounded-md border border-danger-border bg-danger-soft px-2 text-[11px] font-bold text-danger"
                            >
                              Void
                            </button>
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            )}

            {/* Shops Owing Credit List */}
            {cash.creditShops.length > 0 && (
              <div className="rounded-xl border border-warn-border bg-warn-soft/60 p-3">
                <p className="text-[11px] font-bold uppercase tracking-wide text-warn">
                  Shops Owing Credit ({cash.creditShops.length})
                </p>
                <div className="mt-2 divide-y divide-warn-border/60">
                  {cash.creditShops.map((shop) => (
                    <div
                      key={shop.saleId}
                      className="flex items-center justify-between gap-2 py-1.5 text-[12px] first:pt-0 last:pb-0 tabular-nums"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-bold text-ink">
                          #R{String(shop.receiptNumber).padStart(2, '0')} {shop.shopName}
                        </p>
                        <p className="text-[10px] text-ink-secondary">
                          {formatTime(shop.createdAt)}
                          {shop.reference ? ` · ${shop.reference}` : ''}
                        </p>
                      </div>
                      <span className="shrink-0 font-extrabold text-warn">
                        {formatUgx(shop.creditAmount)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Stock Reconciliation Audit Rollup */}
          <section className="rounded-2xl border border-line-strong bg-surface p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-[14px] font-extrabold text-ink">
                  Stock Reconciliation &amp; Shortage Audit
                </h2>
                <p className="text-[11px] font-medium text-ink-muted tabular-nums">
                  Counted {stockAudit.countedSkuCount} / {stockAudit.rows.length} loaded SKUs
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleExportCsv()}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-line-strong bg-surface-subtle px-2.5 text-[11px] font-bold text-ink"
              >
                <Download className="h-3.5 w-3.5" />
                CSV
              </button>
            </div>

            {stockAudit.countedSkuCount > 0 && (
              <div className="mt-3 grid grid-cols-2 gap-2 tabular-nums">
                <div className="rounded-xl border border-danger-border bg-danger-soft p-2.5">
                  <p className="text-[10px] font-bold uppercase text-danger">
                    Stock Shortages ({stockAudit.shortageSkuCount})
                  </p>
                  <p className="mt-0.5 text-[15px] font-extrabold text-danger">
                    -{formatUgx(stockAudit.totalShortageValueUgx)}
                  </p>
                </div>
                <div className="rounded-xl border border-warn-border bg-warn-soft p-2.5">
                  <p className="text-[10px] font-bold uppercase text-warn">
                    Stock Overages ({stockAudit.overageSkuCount})
                  </p>
                  <p className="mt-0.5 text-[15px] font-extrabold text-warn">
                    +{formatUgx(stockAudit.totalOverageValueUgx)}
                  </p>
                </div>
              </div>
            )}
          </section>

          {/* Per-SKU Stock Reconciliation Cards */}
          {stockAudit.rows.length === 0 ? (
            <div className="rounded-2xl border border-line bg-surface p-6 text-center">
              <p className="text-[14px] font-bold text-ink">No stock loaded for this route day</p>
              <p className="mt-1 text-[12px] font-medium text-ink-muted">
                Load stock in Load-Out to start end-of-day balancing and shortage auditing.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {stockAudit.rows.map((row) => {
                const pos = row.position;
                const p = pos.product;
                const caseOnly = isCaseOnly(p);
                const physParsed =
                  row.physicalUnits !== null
                    ? fromBaseUnits(row.physicalUnits, p.unitsPerCase)
                    : null;

                return (
                  <article
                    key={p.id}
                    className={`rounded-xl border p-3.5 ${
                      row.status === 'shortage'
                        ? 'border-danger-border border-l-4 border-l-danger bg-danger-soft/30'
                        : row.status === 'overage'
                          ? 'border-warn-border border-l-4 border-l-warn bg-warn-soft/35'
                          : row.status === 'matched'
                            ? 'border-ok-border border-l-4 border-l-ok bg-surface'
                            : 'border-line bg-surface'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-surface-subtle px-1.5 py-0.5 text-[10px] font-bold text-ink-secondary tabular-nums">
                            {formatSkuCode(p.code)}
                          </span>
                          <h3 className="text-[14px] font-extrabold text-ink">{p.name}</h3>
                        </div>
                        <p className="mt-0.5 text-[11px] font-medium text-ink-muted">
                          {p.category} · {caseOnly ? 'Case only' : `${p.unitsPerCase}/ces`}
                        </p>
                      </div>

                      {row.status === 'matched' && (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded border border-ok-border bg-ok-soft px-2 py-0.5 text-[11px] font-bold text-ok">
                          <Check className="h-3 w-3" strokeWidth={2.8} />
                          Exact
                        </span>
                      )}
                      {row.status === 'shortage' && (
                        <span className="shrink-0 rounded border border-danger-border bg-danger-soft px-2 py-0.5 text-right text-[11px] font-extrabold text-danger tabular-nums">
                          Short {formatCasesAndOut(row.varianceUnits ?? 0, p.unitsPerCase)}
                        </span>
                      )}
                      {row.status === 'overage' && (
                        <span className="shrink-0 rounded border border-warn-border bg-warn-soft px-2 py-0.5 text-right text-[11px] font-extrabold text-warn tabular-nums">
                          Over +{formatCasesAndOut(row.varianceUnits ?? 0, p.unitsPerCase)}
                        </span>
                      )}
                    </div>

                    {/* Open | Paid | Bonus | Expected Grid */}
                    <div className="mt-2.5 grid grid-cols-2 gap-1.5 rounded-lg border border-line bg-surface-subtle/60 p-2 text-[11px] tabular-nums sm:grid-cols-4">
                      <div>
                        <p className="text-[10px] font-bold uppercase text-ink-muted">
                          Opening{pos.restockUnits > 0 ? '+R' : ''}
                        </p>
                        <p className="font-bold text-ink">
                          {formatCasesAndOut(pos.openingUnits + pos.restockUnits, p.unitsPerCase)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] font-bold uppercase text-ink-muted">Paid Sold</p>
                        <p className="font-bold text-ink">
                          {formatCasesAndOut(pos.soldPaidUnits, p.unitsPerCase)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] font-bold uppercase text-ink-muted">Bonus Given</p>
                        <p className="font-bold text-accent">
                          {formatCasesAndOut(row.totalBonusUnits, p.unitsPerCase)}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] font-bold uppercase text-ink-muted">Expected</p>
                        <p className="font-extrabold text-ink">
                          {formatCasesAndOut(row.expectedUnits, p.unitsPerCase)}
                        </p>
                      </div>
                    </div>

                    {/* Physical Count Entry */}
                    <div className="mt-2.5">
                      <div className="mb-1.5 flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-ink-secondary">
                          Physical Count Leftover
                        </span>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => void onSetPhysicalCount(p.id, row.expectedUnits)}
                            className="min-h-[28px] rounded border border-line-strong bg-surface-subtle px-2 text-[10px] font-bold text-ink"
                          >
                            Match Expected
                          </button>
                          {row.physicalUnits !== null && (
                            <button
                              type="button"
                              onClick={() => void onSetPhysicalCount(p.id, null)}
                              className="min-h-[28px] rounded border border-line bg-surface px-2 text-[10px] font-semibold text-ink-muted"
                            >
                              Clear
                            </button>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2.5">
                        <QuantityStepper
                          label="Count Ces"
                          value={physParsed?.cases ?? 0}
                          ariaName={`${p.name} physical count`}
                          onChange={(nextCes) => {
                            void onSetPhysicalCount(
                              p.id,
                              toBaseUnits(nextCes, physParsed?.outs ?? 0, p.unitsPerCase, !caseOnly)
                            );
                          }}
                        />
                        <QuantityStepper
                          label="Count Out"
                          value={physParsed?.outs ?? 0}
                          ariaName={`${p.name} physical count`}
                          disabled={caseOnly}
                          disabledReason="Case only"
                          onFocusChange={(focused) => {
                            if (focused)
                              physCasesAnchorRef.current.set(p.id, physParsed?.cases ?? 0);
                            else physCasesAnchorRef.current.delete(p.id);
                          }}
                          onChange={(nextOut) => {
                            const anchor =
                              physCasesAnchorRef.current.get(p.id) ?? physParsed?.cases ?? 0;
                            void onSetPhysicalCount(
                              p.id,
                              toBaseUnits(anchor, nextOut, p.unitsPerCase, true)
                            );
                          }}
                        />
                      </div>
                    </div>

                    {/* Variance Banner */}
                    {row.status === 'shortage' && (
                      <p className="mt-2 rounded-lg border border-danger-border bg-danger-soft px-2.5 py-1.5 text-[12px] font-extrabold text-danger tabular-nums">
                        Stock Shortage: {formatCasesAndOut(row.varianceUnits ?? 0, p.unitsPerCase)} (
                        {formatUgx(row.varianceValueUgx ?? 0)})
                      </p>
                    )}
                    {row.status === 'overage' && (
                      <p className="mt-2 rounded-lg border border-warn-border bg-warn-soft px-2.5 py-1.5 text-[12px] font-extrabold text-warn tabular-nums">
                        Stock Overage: +{formatCasesAndOut(row.varianceUnits ?? 0, p.unitsPerCase)}{' '}
                        (+{formatUgx(row.varianceValueUgx ?? 0)})
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ---------------- View 1b: Section Stock Offload & Returns ---------------- */}
      {view === 'offload' && (
        <SectionOffloadPanel
          activeDay={activeDay}
          products={products}
          summary={summary}
          settings={settings}
          cashBalanced={cash.actualCashUgx !== null}
          activeDayOffload={activeDayOffload}
          damagedStockLog={damagedStockLog}
          onRecordCustomerReturn={onRecordCustomerReturn}
          onFinalizeOffload={onFinalizeOffload}
          onGoToBalance={() => setView('audit')}
          onToast={onShowToast}
        />
      )}

      {/* ---------------- View 2: Immutable Movement Ledger ---------------- */}
      {view === 'ledger' && (
        <section className="space-y-2">
          {activeDayMovements.length === 0 ? (
            <div className="rounded-2xl border border-line bg-surface p-6 text-center">
              <p className="text-[14px] font-bold text-ink">Ledger is empty for this route day</p>
              <p className="mt-1 text-[12px] font-medium text-ink-muted">
                Every opening load, restock, paid sale, promo freebie, and manual bonus is logged
                here in base units.
              </p>
            </div>
          ) : (
            activeDayMovements.map((mov) => {
              const prod = productById.get(mov.productId);
              const isReversed = reversedIds.has(mov.id);
              const canVoid = mov.type === 'DEPOT_RESTOCK' && !isReversed;
              const mult = prod?.unitsPerCase ?? mov.unitsPerCaseSnapshot;
              return (
                <article
                  key={mov.id}
                  className={`rounded-xl border p-3 ${
                    isReversed
                      ? 'border-line bg-surface-subtle/75 opacity-75'
                      : 'border-line bg-surface'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                            mov.type === 'DEPOT_RESTOCK'
                              ? 'bg-accent-soft text-accent'
                              : mov.type === 'VOID_REVERSAL'
                                ? 'bg-danger-soft text-danger'
                                : mov.type === 'PROMO_FREE'
                                  ? 'bg-accent-soft text-accent'
                                  : 'bg-surface-subtle text-ink-secondary'
                          }`}
                        >
                          {movementTypeLabel(mov.type)}
                        </span>
                        {isReversed && (
                          <span className="rounded border border-danger-border bg-danger-soft px-1.5 py-0.5 text-[10px] font-bold uppercase text-danger">
                            Voided
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-[14px] font-bold text-ink">
                        {prod ? `${formatSkuCode(prod.code)} ${prod.name}` : mov.productId}
                      </p>
                      <p className="mt-0.5 text-[11px] font-medium text-ink-muted tabular-nums">
                        {formatDateTime(mov.timestamp)}
                        {mov.note ? ` · ${mov.note}` : ''}
                      </p>
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      <p
                        className={`text-[13px] font-extrabold ${
                          mov.deltaUnits < 0 ? 'text-danger' : 'text-ink'
                        } ${isReversed ? 'line-through' : ''}`}
                      >
                        {mov.deltaUnits >= 0 ? '+' : ''}
                        {formatCasesAndOut(mov.deltaUnits, mov.unitsPerCaseSnapshot)}
                      </p>
                      <p className="text-[11px] font-semibold text-ink-muted">
                        {mov.deltaUnits >= 0 ? '+' : ''}
                        {mov.deltaUnits} base ({mult}/ces)
                      </p>
                      {mov.valueUgx !== 0 && (
                        <p className="text-[11px] font-bold text-ink-secondary">
                          {mov.valueUgx > 0 ? '+' : ''}
                          {formatUgx(mov.valueUgx)}
                        </p>
                      )}
                    </div>
                  </div>
                  {canVoid && (
                    <div className="mt-2 flex justify-end border-t border-line pt-2">
                      <button
                        type="button"
                        onClick={() => setVoidTarget(mov)}
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-danger-border bg-danger-soft px-2.5 text-[11px] font-bold text-danger"
                      >
                        <Undo2 className="h-3.5 w-3.5" />
                        Void Restock
                      </button>
                    </div>
                  )}
                  {mov.saleId && !isReversed && mov.type !== 'VOID_REVERSAL' && (
                    <p className="mt-1.5 border-t border-line pt-1.5 text-[10px] font-medium text-ink-muted">
                      Part of a POS receipt — void from Sell (POS) → Receipts to reverse all lines
                      together.
                    </p>
                  )}
                </article>
              );
            })
          )}
        </section>
      )}

      {/* ---------------- View 3: Data, Day Switcher & Backups ---------------- */}
      {view === 'data' && (
        <section className="space-y-3">
          <div className="rounded-xl border border-line bg-surface p-3.5">
            <div className="flex items-start gap-2.5">
              <Database className="mt-0.5 h-5 w-5 shrink-0 text-accent" strokeWidth={2.2} />
              <div className="min-w-0 flex-1">
                <p className="text-[14px] font-bold text-ink">Offline Device Storage (v4)</p>
                <p className="mt-0.5 text-[12px] font-medium text-ink-secondary tabular-nums">
                  {products.length} SKUs · {shops.length} shops · {payments.length} collections ·{' '}
                  {sales.length} receipts · {syncQueue.length} sync log
                </p>
                <p className="mt-1 inline-flex items-center gap-1 text-[11px] font-semibold text-ok">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {isPersisted === true
                    ? 'Persistent browser storage granted'
                    : 'All writes save instantly offline in IndexedDB'}
                </p>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-line bg-surface p-3.5">
            <div className="mb-2.5 flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-accent" strokeWidth={2.3} />
              <h3 className="text-[14px] font-bold text-ink">Route Day</h3>
            </div>
            <div className="flex gap-2">
              <input
                type="date"
                value={newDayId}
                onChange={(e) => setNewDayId(e.target.value)}
                aria-label="Choose route date"
                className="min-h-[44px] flex-1 rounded-lg border border-line-strong bg-surface px-3 text-[14px] font-semibold text-ink focus:border-accent focus:outline-none"
              />
              <button
                type="button"
                onClick={() => {
                  if (newDayId) void onSelectRouteDay(newDayId);
                }}
                className="min-h-[44px] shrink-0 rounded-lg bg-accent px-4 text-[13px] font-bold text-surface"
              >
                Open Day
              </button>
            </div>
            {days.length > 0 && (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {days.slice(0, 6).map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => void onSelectRouteDay(d.id)}
                    className={`min-h-[34px] rounded-full border px-2.5 text-[11px] font-bold tabular-nums ${
                      d.id === activeDay.id
                        ? 'border-accent bg-accent text-surface'
                        : 'border-line bg-surface-subtle text-ink-secondary'
                    }`}
                  >
                    {d.id} ({d.status})
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-2.5 rounded-xl border border-line bg-surface p-3.5">
            <div className="flex items-center gap-2">
              <User className="h-4 w-4 text-accent" strokeWidth={2.3} />
              <h3 className="text-[14px] font-bold text-ink">Field Profile</h3>
            </div>
            <div>
              <label
                htmlFor="profile-salesman"
                className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ink-muted"
              >
                Salesman Name
              </label>
              <input
                id="profile-salesman"
                type="text"
                value={salesmanDraft}
                onChange={(e) => setSalesmanDraft(e.target.value)}
                placeholder="Your name"
                className="min-h-[44px] w-full rounded-lg border border-line-strong bg-surface px-3 text-[14px] font-medium text-ink focus:border-accent focus:outline-none"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor="profile-depot"
                  className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ink-muted"
                >
                  Depot
                </label>
                <input
                  id="profile-depot"
                  type="text"
                  value={depotDraft}
                  onChange={(e) => setDepotDraft(e.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-line-strong bg-surface px-3 text-[13px] font-medium text-ink focus:border-accent focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="profile-route"
                  className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ink-muted"
                >
                  Route / Van
                </label>
                <input
                  id="profile-route"
                  type="text"
                  value={routeDraft}
                  onChange={(e) => setRouteDraft(e.target.value)}
                  className="min-h-[44px] w-full rounded-lg border border-line-strong bg-surface px-3 text-[13px] font-medium text-ink focus:border-accent focus:outline-none"
                />
              </div>
            </div>
            <div>
              <label
                htmlFor="profile-role"
                className="mb-1 block text-[11px] font-bold uppercase tracking-wide text-ink-muted"
              >
                Operator Role (stock &amp; scan permissions)
              </label>
              <select
                id="profile-role"
                value={operatorRoleDraft}
                onChange={(e) =>
                  setOperatorRoleDraft(e.target.value as 'owner' | 'manager' | 'salesman')
                }
                className="min-h-[44px] w-full rounded-lg border border-line-strong bg-surface px-3 text-[13px] font-semibold text-ink focus:border-accent focus:outline-none"
              >
                <option value="owner">Owner · full stock control</option>
                <option value="manager">Manager · full stock control</option>
                <option value="salesman">Salesman · Till only (no Add to Stock)</option>
              </select>
              <p className="mt-1 text-[10px] font-medium text-ink-muted">
                Owner / Manager see the “Add to Stock” action when a Till barcode is unknown.
              </p>
            </div>
            <button
              type="button"
              onClick={() =>
                void onSaveSettings({
                  salesmanName: salesmanDraft.trim(),
                  depotName: depotDraft.trim() || 'Harris International Uganda',
                  routeLabel: routeDraft.trim() || 'Route 01',
                  operatorRole: operatorRoleDraft,
                })
              }
              className="min-h-[44px] w-full rounded-lg bg-accent px-4 text-[13px] font-bold text-surface"
            >
              Save Field Profile
            </button>
          </div>

          <div className="space-y-2.5 rounded-xl border border-line bg-surface p-3.5">
            <h3 className="text-[14px] font-bold text-ink">Enterprise Tax, Credit &amp; Thermal</h3>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor="ent-tin"
                  className="mb-1 block text-[10px] font-bold uppercase text-ink-muted"
                >
                  Company TIN (EFRIS)
                </label>
                <input
                  id="ent-tin"
                  type="text"
                  value={tinDraft}
                  onChange={(e) => setTinDraft(e.target.value)}
                  placeholder="Optional TIN"
                  className="min-h-[40px] w-full rounded-lg border border-line-strong bg-surface px-2.5 text-[12px] font-medium text-ink"
                />
              </div>
              <div>
                <label
                  htmlFor="ent-override"
                  className="mb-1 block text-[10px] font-bold uppercase text-ink-muted"
                >
                  Supervisor Override PIN
                </label>
                <input
                  id="ent-override"
                  type="text"
                  value={overrideCodeDraft}
                  onChange={(e) => setOverrideCodeDraft(e.target.value)}
                  className="min-h-[40px] w-full rounded-lg border border-line-strong bg-surface px-2.5 text-[12px] font-bold text-ink tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <label className="flex min-h-[40px] items-center justify-between gap-2 rounded-lg border border-line bg-surface-subtle px-2.5 text-[12px] font-bold text-ink">
                <span>VAT 18% Incl.</span>
                <input
                  type="checkbox"
                  checked={vatEnabledDraft}
                  onChange={(e) => setVatEnabledDraft(e.target.checked)}
                  className="h-4 w-4 accent-accent"
                />
              </label>
              <select
                aria-label="Default thermal paper width"
                value={printerWidthDraft}
                onChange={(e) => setPrinterWidthDraft(e.target.value as '58mm' | '80mm')}
                className="min-h-[40px] rounded-lg border border-line-strong bg-surface px-2.5 text-[12px] font-bold text-ink"
              >
                <option value="58mm">Thermal 58mm</option>
                <option value="80mm">Thermal 80mm</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="ent-sync-url"
                className="mb-1 block text-[10px] font-bold uppercase text-ink-muted"
              >
                Background Sync API URL (Optional)
              </label>
              <input
                id="ent-sync-url"
                type="url"
                value={syncUrlDraft}
                onChange={(e) => setSyncUrlDraft(e.target.value)}
                placeholder="https://api.example.com/stockpulse/sync"
                className="min-h-[40px] w-full rounded-lg border border-line-strong bg-surface px-2.5 text-[12px] font-medium text-ink"
              />
            </div>

            <div>
              <label
                htmlFor="ent-gmaps-key"
                className="mb-1 block text-[10px] font-bold uppercase text-ink-muted"
              >
                Google Maps API Key (Optional — Multi-Pin SDK)
              </label>
              <input
                id="ent-gmaps-key"
                type="text"
                value={gmapsKeyDraft}
                onChange={(e) => setGmapsKeyDraft(e.target.value)}
                placeholder="AIzaSy... (blank = Standard Google Maps Embed)"
                className="min-h-[40px] w-full rounded-lg border border-line-strong bg-surface px-2.5 text-[12px] font-mono text-ink"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label
                  htmlFor="ent-expense-limit"
                  className="mb-1 block text-[10px] font-bold uppercase text-ink-muted"
                >
                  Expense Threshold (UGX)
                </label>
                <input
                  id="ent-expense-limit"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={expenseThresholdDraft}
                  onChange={(e) => setExpenseThresholdDraft(e.target.value)}
                  placeholder="50000"
                  className="min-h-[40px] w-full rounded-lg border border-line-strong bg-surface px-2.5 text-[12px] font-bold text-ink tabular-nums"
                />
              </div>
              <div>
                <label
                  htmlFor="ent-max-disc"
                  className="mb-1 block text-[10px] font-bold uppercase text-ink-muted"
                >
                  Max Discount Limit (%)
                </label>
                <input
                  id="ent-max-disc"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  max={100}
                  step="0.5"
                  value={maxDiscountDraft}
                  onChange={(e) => setMaxDiscountDraft(e.target.value)}
                  placeholder="5"
                  className="min-h-[40px] w-full rounded-lg border border-line-strong bg-surface px-2.5 text-[12px] font-bold text-ink tabular-nums"
                />
              </div>
            </div>

            <button
              type="button"
              onClick={() =>
                void onSaveSettings({
                  companyTin: tinDraft.trim(),
                  vatEnabled: vatEnabledDraft,
                  vatRatePct: 18,
                  supervisorOverrideCode: overrideCodeDraft.trim() || '2026',
                  expenseApprovalThresholdUgx: Math.max(
                    0,
                    Math.round(Number(expenseThresholdDraft) || 0)
                  ),
                  maxDiscountPct: Math.min(
                    100,
                    Math.max(0, Number(maxDiscountDraft) || 0)
                  ),
                  printerPaperWidth: printerWidthDraft,
                  syncEndpointUrl: syncUrlDraft.trim(),
                  googleMapsApiKey: gmapsKeyDraft.trim(),
                })
              }
              className="min-h-[42px] w-full rounded-lg bg-accent px-4 text-[13px] font-bold text-surface"
            >
              Save Enterprise Settings
            </button>
          </div>

          <div className="space-y-2.5 rounded-xl border border-line bg-surface p-3.5">
            <h3 className="text-[14px] font-bold text-ink">Backup &amp; Restore</h3>
            <p className="text-[12px] text-ink-secondary">
              Export all SKUs, shops, visits, payment collections, sync queue, promotions,
              receipts, physical counts, and movement logs into JSON. Supports v1–v4 imports.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={handleExportJson}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[13px] font-bold text-ink"
              >
                <Download className="h-4 w-4" />
                Export JSON
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-line-strong bg-surface px-3 text-[13px] font-bold text-ink"
              >
                <Upload className="h-4 w-4" />
                Import JSON
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => void handleFileChange(e.target.files?.[0] ?? null)}
              />
            </div>
            {importError && (
              <p
                role="alert"
                className="rounded-lg border border-danger-border bg-danger-soft px-3 py-2 text-[12px] font-semibold text-danger"
              >
                {importError}
              </p>
            )}
          </div>

          <div className="space-y-2 rounded-xl border border-line bg-surface p-3.5">
            <h3 className="text-[14px] font-bold text-ink">Reset Controls</h3>
            <button
              type="button"
              onClick={() => setConfirmRestoreCat(true)}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-line-strong bg-surface-subtle px-3 text-[13px] font-bold text-ink"
            >
              <RotateCcw className="h-4 w-4" />
              Restore Default 77 Harris SKUs &amp; Prices
            </button>
            <button
              type="button"
              onClick={() => setConfirmClearDay(true)}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-danger-border bg-danger-soft px-3 text-[13px] font-bold text-danger"
            >
              <Trash2 className="h-4 w-4" />
              Clear Active Day ({activeDay.id}) Data
            </button>
          </div>
        </section>
      )}

      {/* Daily Report Preview Sheet */}
      <BottomSheet
        open={reportSheetOpen}
        onClose={() => setReportSheetOpen(false)}
        title="Daily Route Report"
        subtitle="Export as Excel/CSV for Google Sheets, or copy plain text for WhatsApp"
        footer={
          <div className="space-y-2">
            <SpreadsheetExportBar
              dataset={balancingDataset}
              compact
              onToast={onShowToast}
            />
            <button
              type="button"
              onClick={async () => {
                const ok = await copyTextToClipboard(reportText);
                if (ok) {
                  onShowToast('Daily Route Report text copied.', 'ok');
                  setReportSheetOpen(false);
                }
              }}
              className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border border-line bg-surface-subtle px-4 text-[12px] font-bold text-ink-secondary"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy Plain Text (WhatsApp / SMS)
            </button>
          </div>
        }
      >
        <pre className="whitespace-pre-wrap rounded-xl border border-line bg-surface-subtle p-3 font-mono text-[11px] leading-relaxed text-ink">
          {reportText}
        </pre>
      </BottomSheet>

      {/* Void Restock Confirmation */}
      <BottomSheet
        open={Boolean(voidTarget)}
        onClose={() => setVoidTarget(null)}
        title="Void Restock Entry?"
        subtitle="Creates a reversal entry so the ledger audit trail stays complete"
        footer={
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setVoidTarget(null)}
              className="min-h-[48px] rounded-xl border border-line-strong bg-surface px-4 text-[14px] font-bold text-ink"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={async () => {
                if (voidTarget) await onReverseMovement(voidTarget);
                setVoidTarget(null);
              }}
              className="min-h-[48px] rounded-xl bg-danger px-4 text-[14px] font-bold text-surface"
            >
              Void Entry
            </button>
          </div>
        }
      >
        {voidTarget && (
          <div className="rounded-xl border border-danger-border bg-danger-soft p-3 text-[13px] text-danger">
            <p className="font-bold">
              {productById.get(voidTarget.productId)?.name ?? voidTarget.productId}
            </p>
            <p className="mt-1 font-medium tabular-nums">
              {formatCasesAndOut(voidTarget.deltaUnits, voidTarget.unitsPerCaseSnapshot)} (
              {formatUgx(voidTarget.valueUgx)}) will be reversed.
            </p>
          </div>
        )}
      </BottomSheet>

      {/* Clear Day Confirmation */}
      <BottomSheet
        open={confirmClearDay}
        onClose={() => setConfirmClearDay(false)}
        title={`Clear ${formatRouteDate(activeDay.id)}?`}
        subtitle="Catalog prices, promotions, and other route days are NOT affected"
        footer={
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setConfirmClearDay(false)}
              className="min-h-[48px] rounded-xl border border-line-strong bg-surface px-4 text-[14px] font-bold text-ink"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={async () => {
                setConfirmClearDay(false);
                await onResetActiveDay();
              }}
              className="min-h-[48px] rounded-xl bg-danger px-4 text-[14px] font-bold text-surface"
            >
              Clear Day
            </button>
          </div>
        }
      >
        <p className="flex items-start gap-2 text-[13px] leading-relaxed text-ink-secondary">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
          Deletes all opening load, restocks, receipts, physical counts, and audit data recorded for{' '}
          <strong>{activeDay.id}</strong> and resets the day to Draft.
        </p>
      </BottomSheet>

      {/* Restore Default Catalog Confirmation */}
      <BottomSheet
        open={confirmRestoreCat}
        onClose={() => setConfirmRestoreCat(false)}
        title="Restore Default 77 SKUs?"
        subtitle="Custom SKUs you added will remain intact"
        footer={
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setConfirmRestoreCat(false)}
              className="min-h-[48px] rounded-xl border border-line-strong bg-surface px-4 text-[14px] font-bold text-ink"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={async () => {
                setConfirmRestoreCat(false);
                await onRestoreCatalog();
              }}
              className="min-h-[48px] rounded-xl bg-accent px-4 text-[14px] font-bold text-surface"
            >
              Restore Defaults
            </button>
          </div>
        }
      >
        <p className="text-[13px] leading-relaxed text-ink-secondary">
          Resets the 77 built-in Harris International Uganda SKUs back to their original default
          prices, categories, and auto-calculated pack multipliers.
        </p>
      </BottomSheet>

      {/* Import Backup Confirmation */}
      <BottomSheet
        open={Boolean(pendingBackup)}
        onClose={() => setPendingBackup(null)}
        title="Restore From Backup?"
        subtitle="Replaces local device data with the contents of this backup"
        footer={
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setPendingBackup(null)}
              className="min-h-[48px] rounded-xl border border-line-strong bg-surface px-4 text-[14px] font-bold text-ink"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={async () => {
                if (pendingBackup) await onRestoreBackup(pendingBackup);
                setPendingBackup(null);
              }}
              className="min-h-[48px] rounded-xl bg-accent px-4 text-[14px] font-bold text-surface"
            >
              Restore Backup
            </button>
          </div>
        }
      >
        {pendingBackup && (
          <div className="space-y-2 rounded-xl border border-line bg-surface-subtle p-3 text-[13px] tabular-nums">
            <p className="font-bold text-ink">
              Backup v{pendingBackup.schemaVersion} · Exported:{' '}
              {formatDateTime(pendingBackup.exportedAt)}
            </p>
            <p className="text-ink-secondary">
              {pendingBackup.products.length} SKUs · {pendingBackup.days.length} route days ·{' '}
              {pendingBackup.movements.length} movements
              {pendingBackup.sales ? ` · ${pendingBackup.sales.length} receipts` : ''}
              {pendingBackup.shops ? ` · ${pendingBackup.shops.length} shops` : ''}
              {pendingBackup.payments ? ` · ${pendingBackup.payments.length} collections` : ''}
              {pendingBackup.expenses ? ` · ${pendingBackup.expenses.length} expenses` : ''}
              {pendingBackup.deposits ? ` · ${pendingBackup.deposits.length} deposits` : ''}
              {pendingBackup.offloads ? ` · ${pendingBackup.offloads.length} offloads` : ''}
            </p>
          </div>
        )}
      </BottomSheet>

      {/* Mid-Route Bank / Depot Deposit Sheet */}
      <CashDepositSheet
        open={depositSheetOpen}
        onClose={() => setDepositSheetOpen(false)}
        onSubmit={onAddDeposit}
      />

      {/* UGX Denomination Counter Sheet */}
      <DenominationCounterSheet
        open={denomSheetOpen}
        initialCounts={activeDayAudit?.cashDenominations}
        expectedCashUgx={cash.expectedCashUgx}
        onClose={() => setDenomSheetOpen(false)}
        onApply={async (totalUgx, counts) => {
          setCashDraft(String(totalUgx));
          await onSetActualCash(totalUgx, counts);
        }}
      />

      {/* Supervisor PIN Approval Sheet (Expenses & Deposit Verification) */}
      <SupervisorPinSheet
        open={Boolean(pinRequest)}
        title={
          pinRequest?.kind === 'approve_expense'
            ? 'Approve Field Expense'
            : pinRequest?.nextStatus === 'verified'
              ? 'Verify Bank Deposit'
              : 'Revert Deposit Status'
        }
        subtitle={
          pinRequest?.kind === 'approve_expense'
            ? `${EXPENSE_CATEGORY_LABELS[pinRequest.expense.category]} · ${formatUgx(
                pinRequest.expense.amountUgx
              )} — ${pinRequest.expense.description}`
            : pinRequest?.kind === 'toggle_deposit'
              ? `${pinRequest.deposit.channelName} (${pinRequest.deposit.referenceId}) · ${formatUgx(
                  pinRequest.deposit.amountUgx
                )}`
              : ''
        }
        confirmLabel={
          pinRequest?.kind === 'approve_expense'
            ? 'Approve Expense'
            : pinRequest?.nextStatus === 'verified'
              ? 'Mark Verified'
              : 'Mark Pending'
        }
        onClose={() => setPinRequest(null)}
        onConfirm={async (pin) => {
          if (!pinRequest) return { ok: false };
          if (pinRequest.kind === 'approve_expense') {
            return onApproveExpense(pinRequest.expense.id, pin);
          }
          return onToggleDepositVerification(
            pinRequest.deposit.id,
            pinRequest.nextStatus,
            pin
          );
        }}
      />

      {/* Receipt Photo Preview Sheet */}
      <BottomSheet
        open={Boolean(receiptPreview)}
        onClose={() => setReceiptPreview(null)}
        title="Expense Receipt Photo"
        subtitle={
          receiptPreview
            ? `${EXPENSE_CATEGORY_LABELS[receiptPreview.category]} · ${formatUgx(
                receiptPreview.amountUgx
              )}`
            : undefined
        }
      >
        {receiptPreview?.receiptPhotoDataUrl && (
          <img
            src={receiptPreview.receiptPhotoDataUrl}
            alt="Expense receipt"
            className="max-h-[65vh] w-full rounded-xl border border-line object-contain bg-surface-subtle"
          />
        )}
      </BottomSheet>
    </div>
  );
}
