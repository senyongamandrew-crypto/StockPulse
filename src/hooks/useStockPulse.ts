import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  approveFieldExpenseWithPin,
  clearDayMovements,
  clearSyncedQueueItems,
  clearTodayShopVisits,
  deleteCustomProduct,
  deletePromotionRecord,
  deleteShopRecord,
  executeSyncWorker,
  finalizeSectionOffload,
  hydrateDatabase,
  importBackupPayload,
  logShopNoSaleVisit,
  recordCashDeposit,
  recordCustomerReturn,
  recordDepotRestocks,
  recordFieldExpense,
  recordPaymentCollection,
  recordSaleTransaction,
  recordScannedRestock,
  reorderShopRecord,
  resolveSyncQueueItem,
  restoreDefaultCatalogOnly,
  restoreDefaultPromotions,
  saveDayAuditCash,
  saveDayAuditPhysicalCount,
  saveProductRecord,
  savePromotionRecord,
  saveShopRecord,
  setOpeningLoadUnits,
  setRouteDayStatus,
  switchOrCreateRouteDay,
  toggleDepositVerificationWithPin,
  updateSettingsRecord,
  voidCashDeposit,
  voidFieldExpense,
  voidMovement,
  voidSaleTransaction,
  type FinalizeSectionOffloadInput,
  type RecordSaleInput,
  type RestockLineInput,
  type ScannedRestockInput,
  type ScannedRestockResult,
} from '../db/stockPulseDb';
import { computeCashReconciliation, computeStockAudit } from '../domain/audit';
import { computeShopAging, type ShopCreditSummary } from '../domain/credit';
import { computeRouteDaySummary } from '../domain/ledger';
import {
  buildShopMetrics,
  computeDailyRouteProgress,
  noSaleReasonLabel,
  type ShopMetrics,
} from '../domain/route';
import { summarizeSyncQueue } from '../domain/sync';
import type {
  AppSettings,
  BackupPayload,
  CashDeposit,
  DamagedStockEntry,
  DayAuditRecord,
  FieldExpense,
  FieldExpenseCategory,
  NoSaleReason,
  PaymentCollection,
  Product,
  Promotion,
  ReindexStrategy,
  RouteDay,
  SaleRecord,
  SectionOffloadRecord,
  Shop,
  ShopVisit,
  StockMovement,
  SyncQueueItem,
} from '../types/domain';

export function useStockPulse() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [days, setDays] = useState<RouteDay[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [audits, setAudits] = useState<DayAuditRecord[]>([]);
  const [shops, setShops] = useState<Shop[]>([]);
  const [visits, setVisits] = useState<ShopVisit[]>([]);
  const [payments, setPayments] = useState<PaymentCollection[]>([]);
  const [expenses, setExpenses] = useState<FieldExpense[]>([]);
  const [deposits, setDeposits] = useState<CashDeposit[]>([]);
  const [offloads, setOffloads] = useState<SectionOffloadRecord[]>([]);
  const [damagedStockLog, setDamagedStockLog] = useState<DamagedStockEntry[]>([]);
  const [syncQueue, setSyncQueue] = useState<SyncQueueItem[]>([]);
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncMessage, setLastSyncMessage] = useState<string | null>(null);
  const syncInFlightRef = useRef(false);
  const [toast, setToast] = useState<{
    id: number;
    message: string;
    tone?: 'default' | 'ok' | 'warn';
  } | null>(null);

  const showToast = useCallback(
    (message: string, tone: 'default' | 'ok' | 'warn' = 'default') => {
      const id = Date.now() + Math.floor(Math.random() * 1000);
      setToast({ id, message, tone });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), 2800);
    return () => clearTimeout(timer);
  }, [toast]);

  const reload = useCallback(async () => {
    try {
      setError(null);
      const data = await hydrateDatabase();
      setProducts(data.products);
      setDays(data.days);
      setMovements(data.movements);
      setPromotions(data.promotions);
      setSales(data.sales);
      setAudits(data.audits);
      setShops(data.shops);
      setVisits(data.visits);
      setPayments(data.payments);
      setExpenses(data.expenses);
      setDeposits(data.deposits);
      setOffloads(data.offloads);
      setDamagedStockLog(data.damagedStockLog);
      setSyncQueue(data.syncQueue);
      setSettings(data.settings);
      setLastSavedAt(new Date().toISOString());
    } catch (err) {
      setError(
        err instanceof Error
          ? `Local storage error: ${err.message}`
          : 'Unable to open offline ledger database.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const syncSummary = useMemo(() => summarizeSyncQueue(syncQueue), [syncQueue]);

  const triggerSyncNow = useCallback(
    async (silent = false) => {
      if (syncInFlightRef.current) return;
      syncInFlightRef.current = true;
      setIsSyncing(true);
      try {
        const res = await executeSyncWorker(settings?.syncEndpointUrl);
        setSyncQueue(res.syncQueue);
        if (res.outcome.skippedReason) {
          setLastSyncMessage(res.outcome.skippedReason);
          if (!silent) showToast(res.outcome.skippedReason, 'default');
        } else {
          const synced = res.outcome.syncedIds.length;
          const conflicts = res.outcome.conflicts.length;
          const failed = res.outcome.failed.length;
          const msg =
            conflicts > 0
              ? `Synced ${synced} · ${conflicts} conflict${conflicts === 1 ? '' : 's'} need review.`
              : failed > 0
                ? `Synced ${synced} · ${failed} failed (will retry).`
                : synced > 0
                  ? `Synced ${synced} queued record${synced === 1 ? '' : 's'}.`
                  : 'All records are up to date.';
          setLastSyncMessage(msg);
          if (!silent) showToast(msg, conflicts > 0 || failed > 0 ? 'warn' : 'ok');
        }
      } finally {
        syncInFlightRef.current = false;
        setIsSyncing(false);
      }
    },
    [settings?.syncEndpointUrl, showToast]
  );

  // Background Auto-Sync Worker: detect reconnect + periodic flush when endpoint is configured
  useEffect(() => {
    if (!settings?.syncEndpointUrl?.trim()) return;
    const handleOnline = () => {
      void triggerSyncNow(true);
    };
    window.addEventListener('online', handleOnline);
    const interval = setInterval(() => {
      if (typeof navigator !== 'undefined' && navigator.onLine && syncSummary.pendingCount > 0) {
        void triggerSyncNow(true);
      }
    }, 30000);
    return () => {
      window.removeEventListener('online', handleOnline);
      clearInterval(interval);
    };
  }, [settings?.syncEndpointUrl, syncSummary.pendingCount, triggerSyncNow]);

  const activeDay = useMemo(() => {
    if (!settings) return null;
    return days.find((d) => d.id === settings.activeDayId) ?? null;
  }, [days, settings]);

  const activeDayMovements = useMemo(() => {
    if (!settings) return [];
    return movements.filter((m) => m.dayId === settings.activeDayId);
  }, [movements, settings]);

  const activeDaySales = useMemo(() => {
    if (!settings) return [];
    return sales.filter((s) => s.dayId === settings.activeDayId);
  }, [sales, settings]);

  const activeDayAudit = useMemo(() => {
    if (!settings) return null;
    return audits.find((a) => a.dayId === settings.activeDayId) ?? null;
  }, [audits, settings]);

  const activeDayVisits = useMemo(() => {
    if (!settings) return [];
    return visits.filter((v) => v.dayId === settings.activeDayId);
  }, [visits, settings]);

  const activeDayPayments = useMemo(() => {
    if (!settings) return [];
    return payments.filter((p) => p.dayId === settings.activeDayId);
  }, [payments, settings]);

  const activeDayExpenses = useMemo(() => {
    if (!settings) return [];
    return expenses.filter((e) => e.dayId === settings.activeDayId);
  }, [expenses, settings]);

  const activeDayDeposits = useMemo(() => {
    if (!settings) return [];
    return deposits.filter((d) => d.dayId === settings.activeDayId);
  }, [deposits, settings]);

  const activeDayOffload = useMemo(() => {
    if (!settings) return null;
    return offloads.find((o) => o.dayId === settings.activeDayId) ?? null;
  }, [offloads, settings]);

  const summary = useMemo(
    () => computeRouteDaySummary(products, activeDayMovements),
    [products, activeDayMovements]
  );

  const cashReconciliation = useMemo(
    () =>
      computeCashReconciliation(activeDaySales, activeDayAudit, {
        dayPayments: activeDayPayments,
        dayExpenses: activeDayExpenses,
        dayDeposits: activeDayDeposits,
        maxDiscountPct: settings?.maxDiscountPct ?? 5,
      }),
    [
      activeDaySales,
      activeDayAudit,
      activeDayPayments,
      activeDayExpenses,
      activeDayDeposits,
      settings?.maxDiscountPct,
    ]
  );

  const stockAudit = useMemo(
    () => computeStockAudit(summary.positions, activeDayAudit),
    [summary.positions, activeDayAudit]
  );

  const routeProgress = useMemo(
    () =>
      computeDailyRouteProgress(
        shops,
        activeDayVisits,
        activeDaySales,
        settings?.activeDayId ?? ''
      ),
    [shops, activeDayVisits, activeDaySales, settings?.activeDayId]
  );

  const shopMetricsById = useMemo(() => {
    const map = new Map<string, ShopMetrics>();
    const activeDayId = settings?.activeDayId ?? '';
    for (const shop of shops) {
      map.set(shop.id, buildShopMetrics(shop, sales, visits, activeDayId));
    }
    return map;
  }, [shops, sales, visits, settings?.activeDayId]);

  const creditSummaryByShopId = useMemo(() => {
    const map = new Map<string, ShopCreditSummary>();
    const nowIso = new Date().toISOString();
    for (const shop of shops) {
      map.set(shop.id, computeShopAging(shop, sales, payments, nowIso));
    }
    return map;
  }, [shops, sales, payments]);

  const setOpeningUnits = useCallback(
    async (product: Product, totalUnits: number) => {
      if (!settings) return;
      const nextMovements = await setOpeningLoadUnits(settings.activeDayId, product, totalUnits);
      setMovements(nextMovements);
      setLastSavedAt(new Date().toISOString());
    },
    [settings]
  );

  const lockActiveDay = useCallback(async () => {
    if (!settings) return;
    const nextDays = await setRouteDayStatus(settings.activeDayId, 'locked');
    setDays(nextDays);
    setLastSavedAt(new Date().toISOString());
    showToast('Morning Load-Out locked locally.', 'ok');
  }, [settings, showToast]);

  const unlockActiveDay = useCallback(async () => {
    if (!settings) return;
    const nextDays = await setRouteDayStatus(settings.activeDayId, 'draft');
    setDays(nextDays);
    setLastSavedAt(new Date().toISOString());
    showToast('Load-Out unlocked for editing.', 'warn');
  }, [settings, showToast]);

  const addRestocks = useCallback(
    async (lines: RestockLineInput[], note?: string) => {
      if (!settings) return;
      const nextMovements = await recordDepotRestocks(settings.activeDayId, lines, note);
      setMovements(nextMovements);
      setLastSavedAt(new Date().toISOString());
      const count = lines.filter((l) => l.totalUnits > 0).length;
      showToast(
        count === 1 ? 'Restock saved to ledger.' : `${count} restock lines saved to ledger.`,
        'ok'
      );
    },
    [settings, showToast]
  );

  const reverseMovement = useCallback(
    async (target: StockMovement, reason?: string) => {
      const nextMovements = await voidMovement(target, reason);
      setMovements(nextMovements);
      setLastSavedAt(new Date().toISOString());
      showToast('Movement voided with reversal entry.', 'warn');
    },
    [showToast]
  );

  const saveProduct = useCallback(
    async (
      product: Product,
      options?: {
        previousUnitsPerCase?: number;
        reindexStrategy?: ReindexStrategy;
      }
    ) => {
      const pos = summary.byProductId.get(product.id);
      const res = await saveProductRecord(product, {
        previousUnitsPerCase: options?.previousUnitsPerCase,
        reindexDayId: settings?.activeDayId,
        currentDayNetUnits: pos?.netUnits ?? 0,
        reindexStrategy: options?.reindexStrategy,
      });
      setProducts(res.products);
      setMovements(res.movements);
      setLastSavedAt(new Date().toISOString());
      showToast(`${product.name} saved.`, 'ok');
    },
    [settings, summary, showToast]
  );

  /**
   * Scan-to-Receive: writes stock, selling price changes, supplier cost, weighted average unit
   * cost and the audit movement atomically, then refreshes products + ledger in memory.
   */
  const quickRestock = useCallback(
    async (
      input: Omit<ScannedRestockInput, 'dayId' | 'actorName'> & { actorName?: string }
    ): Promise<ScannedRestockResult> => {
      if (!settings) throw new Error('Route day not initialized.');
      const res = await recordScannedRestock({
        ...input,
        actorName: input.actorName?.trim() || settings.salesmanName?.trim() || 'Operator',
        dayId: settings.activeDayId,
      });
      setProducts(res.products);
      setMovements(res.movements);
      setLastSavedAt(new Date().toISOString());
      showToast(`+${res.addedUnits} ${res.product.name}`, 'ok');
      return res;
    },
    [settings, showToast]
  );

  const removeCustomProduct = useCallback(
    async (product: Product) => {
      const nextProducts = await deleteCustomProduct(product.id);
      setProducts(nextProducts);
      setLastSavedAt(new Date().toISOString());
      showToast(`Removed ${product.name}.`, 'warn');
    },
    [showToast]
  );

  /* -------------------- Phase 2 Mutators -------------------- */

  const savePromotion = useCallback(
    async (promo: Promotion) => {
      const next = await savePromotionRecord(promo);
      setPromotions(next);
      setLastSavedAt(new Date().toISOString());
      showToast(`Promo "${promo.name}" saved.`, 'ok');
    },
    [showToast]
  );

  const togglePromotion = useCallback(
    async (promo: Promotion) => {
      const next = await savePromotionRecord({ ...promo, active: !promo.active });
      setPromotions(next);
      setLastSavedAt(new Date().toISOString());
      showToast(
        !promo.active ? `Promo enabled: ${promo.name}` : `Promo paused: ${promo.name}`,
        !promo.active ? 'ok' : 'default'
      );
    },
    [showToast]
  );

  const removePromotion = useCallback(
    async (promo: Promotion) => {
      const next = await deletePromotionRecord(promo.id);
      setPromotions(next);
      setLastSavedAt(new Date().toISOString());
      showToast(`Deleted promo "${promo.name}".`, 'warn');
    },
    [showToast]
  );

  const restorePromos = useCallback(async () => {
    const next = await restoreDefaultPromotions();
    setPromotions(next);
    setLastSavedAt(new Date().toISOString());
    showToast('3 default promotions restored.', 'ok');
  }, [showToast]);

  const recordSale = useCallback(
    async (input: Omit<RecordSaleInput, 'dayId'>) => {
      if (!settings) return { ok: false as const, error: 'Route day not initialized.' };
      const res = await recordSaleTransaction({
        ...input,
        dayId: settings.activeDayId,
      });
      if (!res.ok) return res;
      setSales(res.sales);
      setMovements(res.movements);
      setVisits(res.visits);
      setSyncQueue(res.syncQueue);
      setLastSavedAt(new Date().toISOString());
      showToast(
        res.sale.shopId
          ? `Saved #R${String(res.sale.receiptNumber).padStart(2, '0')} · Marked ${res.sale.shopName} green.`
          : `Saved #R${String(res.sale.receiptNumber).padStart(2, '0')} (${res.sale.shopName}).`,
        'ok'
      );
      if (settings.syncEndpointUrl?.trim() && typeof navigator !== 'undefined' && navigator.onLine) {
        void triggerSyncNow(true);
      }
      return res;
    },
    [settings, showToast, triggerSyncNow]
  );

  const voidSale = useCallback(
    async (sale: SaleRecord, reason?: string) => {
      const res = await voidSaleTransaction(sale.id, reason);
      setSales(res.sales);
      setMovements(res.movements);
      setVisits(res.visits);
      setSyncQueue(res.syncQueue);
      setLastSavedAt(new Date().toISOString());
      showToast(
        `Voided #R${String(sale.receiptNumber).padStart(2, '0')} — stock restored.`,
        'warn'
      );
    },
    [showToast]
  );

  const setPhysicalCount = useCallback(
    async (productId: string, totalUnits: number | null) => {
      if (!settings) return;
      const next = await saveDayAuditPhysicalCount(settings.activeDayId, productId, totalUnits);
      setAudits(next);
      setLastSavedAt(new Date().toISOString());
    },
    [settings]
  );

  const setActualCash = useCallback(
    async (amount: number | null, denominations?: Record<string, number>) => {
      if (!settings) return;
      const next = await saveDayAuditCash(settings.activeDayId, amount, denominations);
      setAudits(next);
      setLastSavedAt(new Date().toISOString());
    },
    [settings]
  );

  /* -------------------- Phase 5: Field Expenses & Mid-Route Deposits -------------------- */

  const addFieldExpense = useCallback(
    async (params: {
      category: FieldExpenseCategory;
      amountUgx: number;
      description: string;
      reference?: string;
      receiptPhotoDataUrl?: string;
    }) => {
      if (!settings) return;
      const res = await recordFieldExpense({
        dayId: settings.activeDayId,
        ...params,
      });
      setExpenses(res.expenses);
      setSyncQueue(res.syncQueue);
      setLastSavedAt(new Date().toISOString());
      showToast(
        res.expense.approvalStatus === 'pending_manager'
          ? 'Expense saved · Pending Manager Approval.'
          : 'Field expense approved & deducted from expected cash.',
        res.expense.approvalStatus === 'pending_manager' ? 'warn' : 'ok'
      );
    },
    [settings, showToast]
  );

  const approveExpense = useCallback(
    async (expenseId: string, pin: string) => {
      const res = await approveFieldExpenseWithPin(expenseId, pin);
      if (!res.ok) return res;
      setExpenses(res.expenses);
      setSyncQueue(res.syncQueue);
      setLastSavedAt(new Date().toISOString());
      showToast('Expense approved by supervisor.', 'ok');
      return { ok: true as const };
    },
    [showToast]
  );

  const removeFieldExpense = useCallback(
    async (expenseId: string) => {
      const next = await voidFieldExpense(expenseId);
      setExpenses(next);
      setLastSavedAt(new Date().toISOString());
      showToast('Expense voided.', 'warn');
    },
    [showToast]
  );

  const addCashDeposit = useCallback(
    async (params: {
      channelName: string;
      referenceId: string;
      amountUgx: number;
      timestamp?: string;
      note?: string;
    }) => {
      if (!settings) return;
      const res = await recordCashDeposit({
        dayId: settings.activeDayId,
        ...params,
      });
      setDeposits(res.deposits);
      setSyncQueue(res.syncQueue);
      setLastSavedAt(new Date().toISOString());
      showToast('Deposit logged · Pending Verification.', 'default');
    },
    [settings, showToast]
  );

  const toggleDepositVerification = useCallback(
    async (
      depositId: string,
      nextStatus: 'pending_verification' | 'verified',
      pin: string
    ) => {
      const res = await toggleDepositVerificationWithPin(depositId, nextStatus, pin);
      if (!res.ok) return res;
      setDeposits(res.deposits);
      setSyncQueue(res.syncQueue);
      setLastSavedAt(new Date().toISOString());
      showToast(
        nextStatus === 'verified'
          ? 'Deposit verified against bank statement.'
          : 'Deposit reverted to Pending Verification.',
        nextStatus === 'verified' ? 'ok' : 'warn'
      );
      return { ok: true as const };
    },
    [showToast]
  );

  const removeCashDeposit = useCallback(
    async (depositId: string) => {
      const next = await voidCashDeposit(depositId);
      setDeposits(next);
      setLastSavedAt(new Date().toISOString());
      showToast('Deposit voided.', 'warn');
    },
    [showToast]
  );

  /* -------------------- Phase 3 & 4 Route + Payment + Sync Mutators -------------------- */

  const saveShop = useCallback(
    async (shop: Shop, isNew = false) => {
      const res = await saveShopRecord(shop);
      setShops(res.shops);
      setSyncQueue(res.syncQueue);
      setLastSavedAt(new Date().toISOString());
      showToast(isNew ? `Added "${shop.name}" to route.` : `Updated "${shop.name}".`, 'ok');
    },
    [showToast]
  );

  const removeShop = useCallback(
    async (shop: Shop) => {
      const res = await deleteShopRecord(shop.id);
      setShops(res.shops);
      setVisits(res.visits);
      setLastSavedAt(new Date().toISOString());
      showToast(`Deleted shop "${shop.name}".`, 'warn');
    },
    [showToast]
  );

  const reorderShop = useCallback(async (shopId: string, direction: 'up' | 'down') => {
    const next = await reorderShopRecord(shopId, direction);
    setShops(next);
    setLastSavedAt(new Date().toISOString());
  }, []);

  const logNoSaleVisit = useCallback(
    async (shop: Shop, reason: NoSaleReason, note?: string) => {
      if (!settings) return;
      const res = await logShopNoSaleVisit({
        dayId: settings.activeDayId,
        shopId: shop.id,
        reason,
        note,
      });
      setVisits(res.visits);
      setSyncQueue(res.syncQueue);
      setLastSavedAt(new Date().toISOString());
      showToast(`Logged ${shop.name}: ${noSaleReasonLabel(reason)}.`, 'warn');
    },
    [settings, showToast]
  );

  const resetTodayVisit = useCallback(
    async (shop: Shop) => {
      if (!settings) return;
      const next = await clearTodayShopVisits(settings.activeDayId, shop.id);
      setVisits(next);
      setLastSavedAt(new Date().toISOString());
      showToast(`${shop.name} reset to Pending.`, 'default');
    },
    [settings, showToast]
  );

  const recordPayment = useCallback(
    async (params: {
      shop: Shop;
      amountUgx: number;
      method: 'cash' | 'momo';
      reference?: string;
      note?: string;
    }) => {
      if (!settings) return null;
      const res = await recordPaymentCollection({
        dayId: settings.activeDayId,
        ...params,
      });
      setPayments(res.payments);
      setSyncQueue(res.syncQueue);
      setLastSavedAt(new Date().toISOString());
      showToast(
        `Collected #P${String(res.payment.receiptNumber).padStart(2, '0')} from ${params.shop.name}.`,
        'ok'
      );
      return res.payment;
    },
    [settings, showToast]
  );

  const resolveSyncItem = useCallback(
    async (id: string, resolution: 'retry_local' | 'mark_synced') => {
      const next = await resolveSyncQueueItem(id, resolution);
      setSyncQueue(next);
      showToast(
        resolution === 'retry_local' ? 'Queued for retry.' : 'Conflict marked resolved.',
        'default'
      );
    },
    [showToast]
  );

  const clearSyncedQueue = useCallback(async () => {
    const next = await clearSyncedQueueItems();
    setSyncQueue(next);
    showToast('Cleared synced history.', 'default');
  }, [showToast]);

  /* -------------------- Settings / Days / Backup -------------------- */

  const saveSettings = useCallback(
    async (patch: Partial<Omit<AppSettings, 'id'>>) => {
      const next = await updateSettingsRecord(patch);
      setSettings(next);
      setLastSavedAt(new Date().toISOString());
      showToast('Settings saved locally.', 'ok');
    },
    [showToast]
  );

  const selectRouteDay = useCallback(
    async (dayId: string) => {
      const res = await switchOrCreateRouteDay(dayId);
      setDays(res.days);
      setSettings(res.settings);
      setLastSavedAt(new Date().toISOString());
      showToast(`Switched to ${dayId}.`);
    },
    [showToast]
  );

  const addCustomerReturn = useCallback(
    async (params: { product: Product; totalUnits: number; note?: string }) => {
      if (!settings) return { ok: false as const, error: 'Route day not initialized.' };
      const res = await recordCustomerReturn({
        dayId: settings.activeDayId,
        ...params,
      });
      if (!res.ok) return res;
      setMovements(res.movements);
      setSyncQueue(res.syncQueue);
      setLastSavedAt(new Date().toISOString());
      showToast(`Logged customer return for ${params.product.name}.`, 'ok');
      return { ok: true as const };
    },
    [settings, showToast]
  );

  const submitSectionOffload = useCallback(
    async (input: Omit<FinalizeSectionOffloadInput, 'dayId'>) => {
      if (!settings) return { ok: false as const, error: 'Route day not initialized.' };
      const res = await finalizeSectionOffload({
        dayId: settings.activeDayId,
        ...input,
      });
      if (!res.ok) return res;
      setOffloads(res.offloads);
      setDamagedStockLog(res.damagedStockLog);
      setProducts(res.products);
      setDays(res.days);
      setMovements(res.movements);
      setSyncQueue(res.syncQueue);
      setLastSavedAt(new Date().toISOString());
      showToast('Section offload saved — summary slip ready.', 'ok');
      return res;
    },
    [settings, showToast]
  );

  const resetActiveDay = useCallback(async () => {
    if (!settings) return;
    const res = await clearDayMovements(settings.activeDayId);
    setDays(res.days);
    setMovements(res.movements);
    setSales(res.sales);
    setAudits(res.audits);
    setVisits(res.visits);
    setExpenses(res.expenses);
    setDeposits(res.deposits);
    setOffloads(res.offloads);
    setDamagedStockLog(res.damagedStockLog);
    setLastSavedAt(new Date().toISOString());
    showToast('Active route day cleared to draft.', 'warn');
  }, [settings, showToast]);

  const restoreDefaultCatalog = useCallback(async () => {
    const nextProducts = await restoreDefaultCatalogOnly();
    setProducts(nextProducts);
    setLastSavedAt(new Date().toISOString());
    showToast('Default 77 Harris SKUs restored.', 'ok');
  }, [showToast]);

  const restoreFromBackup = useCallback(
    async (payload: BackupPayload) => {
      const hydrated = await importBackupPayload(payload);
      setProducts(hydrated.products);
      setDays(hydrated.days);
      setMovements(hydrated.movements);
      setPromotions(hydrated.promotions);
      setSales(hydrated.sales);
      setAudits(hydrated.audits);
      setShops(hydrated.shops);
      setVisits(hydrated.visits);
      setPayments(hydrated.payments);
      setExpenses(hydrated.expenses);
      setDeposits(hydrated.deposits);
      setOffloads(hydrated.offloads);
      setDamagedStockLog(hydrated.damagedStockLog);
      setSyncQueue(hydrated.syncQueue);
      setSettings(hydrated.settings);
      setLastSavedAt(new Date().toISOString());
      showToast('Backup restored successfully.', 'ok');
    },
    [showToast]
  );

  return {
    loading,
    error,
    products,
    days,
    movements,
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
    syncSummary,
    isSyncing,
    lastSyncMessage,
    activeDay,
    activeDayMovements,
    activeDaySales,
    activeDayAudit,
    activeDayVisits,
    activeDayPayments,
    activeDayExpenses,
    activeDayDeposits,
    activeDayOffload,
    settings,
    summary,
    cashReconciliation,
    stockAudit,
    routeProgress,
    shopMetricsById,
    creditSummaryByShopId,
    lastSavedAt,
    toast,
    dismissToast: () => setToast(null),
    reload,
    setOpeningUnits,
    lockActiveDay,
    unlockActiveDay,
    addRestocks,
    reverseMovement,
    saveProduct,
    quickRestock,
    removeCustomProduct,
    savePromotion,
    togglePromotion,
    removePromotion,
    restorePromos,
    recordSale,
    voidSale,
    setPhysicalCount,
    setActualCash,
    addFieldExpense,
    approveExpense,
    removeFieldExpense,
    addCashDeposit,
    toggleDepositVerification,
    removeCashDeposit,
    addCustomerReturn,
    submitSectionOffload,
    saveShop,
    removeShop,
    reorderShop,
    logNoSaleVisit,
    resetTodayVisit,
    recordPayment,
    triggerSyncNow,
    resolveSyncItem,
    clearSyncedQueue,
    saveSettings,
    selectRouteDay,
    resetActiveDay,
    restoreDefaultCatalog,
    restoreFromBackup,
    showToast,
  };
}
