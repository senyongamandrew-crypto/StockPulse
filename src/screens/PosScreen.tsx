import {
  Search,
  X,
  Gift,
  Sparkles,
  AlertTriangle,
  Receipt,
  ShoppingBag,
  ChevronRight,
  Lock,
  MapPin,
  ScanBarcode,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BarcodeScanner, type ScanFeedback } from '../components/BarcodeScanner';
import { CategoryPills, type CategoryFilter } from '../components/CategoryPills';
import {
  findProductByBarcode,
  normalizeBarcode,
  productBarcodeEntries,
  productMatchesBarcodeQuery,
  type BarcodeMatch,
} from '../domain/barcodes';
import { useKeyboardWedgeScanner } from '../hooks/useKeyboardWedgeScanner';
import { CheckoutSheet } from '../components/CheckoutSheet';
import { QuantityStepper } from '../components/QuantityStepper';
import { ReceiptSheet } from '../components/ReceiptSheet';
import { SpreadsheetExportBar } from '../components/SpreadsheetExportBar';
import { buildSalesReportDataset } from '../domain/spreadsheetExport';
import type { ShopCreditSummary } from '../domain/credit';
import { formatSkuCode, formatTime, formatUgx } from '../domain/format';
import {
  calculateTierLineValue,
  PRICE_TIER_LABELS,
  resolveTierPrice,
} from '../domain/pricing';
import {
  evaluateActivePromotions,
  getPromoQualifyingIds,
  isGroupPromo,
  type GroupPromoRewardChoice,
} from '../domain/promotions';
import {
  calculateStockValue,
  formatCasesAndOut,
  fromBaseUnits,
  isCaseOnly,
  toBaseUnits,
} from '../domain/units';
import {
  CATEGORIES,
  PRICE_TIERS,
  type AppSettings,
  type PriceTier,
  type Product,
  type Promotion,
  type RouteDay,
  type SaleBonusLine,
  type SalePaidLine,
  type SalePayment,
  type SaleRecord,
  type Shop,
  type TabId,
} from '../types/domain';
import type { RouteDaySummary } from '../domain/ledger';
import type { RecordSaleInput, RecordSaleResult, RecordSaleError } from '../db/stockPulseDb';

interface PosScreenProps {
  activeDay: RouteDay;
  products: Product[];
  promotions: Promotion[];
  daySales: SaleRecord[];
  shops: Shop[];
  creditSummaryByShopId: Map<string, ShopCreditSummary>;
  settings: AppSettings;
  preselectedShop: Shop | null;
  onClearPreselectedShop: () => void;
  summary: RouteDaySummary;
  onRecordSale: (input: Omit<RecordSaleInput, 'dayId'>) => Promise<RecordSaleResult | RecordSaleError>;
  onVoidSale: (sale: SaleRecord, reason?: string) => Promise<void>;
  onNavigate: (tab: TabId) => void;
  onShowToast: (msg: string, tone?: 'default' | 'ok' | 'warn') => void;
  /** Owner/Manager only: jump to Stock Control with the unknown barcode pre-filled */
  onOpenStockWithBarcode: (barcode: string) => void;
  /** Role gate for the "Add to Stock" quick action */
  canAddStock: boolean;
}

type PosView = 'sell' | 'receipts';

export function PosScreen({
  activeDay,
  products,
  promotions,
  daySales,
  shops,
  creditSummaryByShopId,
  settings,
  preselectedShop,
  onClearPreselectedShop,
  summary,
  onRecordSale,
  onVoidSale,
  onNavigate,
  onShowToast,
  onOpenStockWithBarcode,
  canAddStock,
}: PosScreenProps) {
  const [view, setView] = useState<PosView>('sell');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('All');
  const [inStockOnly, setInStockOnly] = useState(true);
  const [shopName, setShopName] = useState(() => preselectedShop?.name ?? '');
  const [selectedShopId, setSelectedShopId] = useState<string | undefined>(
    () => preselectedShop?.id
  );
  const [activeTier, setActiveTier] = useState<PriceTier>(
    () => preselectedShop?.priceTier ?? 'wholesale'
  );
  const [paidCart, setPaidCart] = useState<Map<string, number>>(new Map());
  const [manualBonusCart, setManualBonusCart] = useState<Map<string, number>>(new Map());
  const [promoRewardOverrides, setPromoRewardOverrides] = useState<Map<string, string>>(
    new Map()
  );
  const [expandedBonusIds, setExpandedBonusIds] = useState<Set<string>>(new Set());
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [selectedReceipt, setSelectedReceipt] = useState<SaleRecord | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [scanUnknown, setScanUnknown] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (preselectedShop) {
      setView('sell');
      setShopName(preselectedShop.name);
      setSelectedShopId(preselectedShop.id);
      setActiveTier(preselectedShop.priceTier ?? 'wholesale');
    }
  }, [preselectedShop]);

  const selectedShop = useMemo(
    () => (selectedShopId ? shops.find((s) => s.id === selectedShopId) ?? null : null),
    [selectedShopId, shops]
  );

  const selectedShopCredit = selectedShopId
    ? creditSummaryByShopId.get(selectedShopId) ?? null
    : null;

  const paidCasesAnchorRef = useRef<Map<string, number>>(new Map());
  const bonusCasesAnchorRef = useRef<Map<string, number>>(new Map());

  const productById = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products]
  );

  const nextReceiptNumber = useMemo(() => {
    return daySales.reduce((max, s) => Math.max(max, s.receiptNumber), 0) + 1;
  }, [daySales]);

  const salesReportDataset = useMemo(
    () =>
      buildSalesReportDataset({
        dayId: activeDay.id,
        sales: daySales,
        settings,
      }),
    [activeDay.id, daySales, settings]
  );

  // Evaluate automatic Promotion Master rules (Single SKU & Mix & Match groups) whenever cart changes
  const appliedPromos = useMemo(
    () =>
      evaluateActivePromotions(paidCart, promotions, productById, promoRewardOverrides),
    [paidCart, promotions, productById, promoRewardOverrides]
  );

  const setPromoRewardFlavor = (promoId: string, productId: string) => {
    setPromoRewardOverrides((prev) => {
      const next = new Map(prev);
      next.set(promoId, productId);
      return next;
    });
  };

  // Build canonical paid lines using uniform base catalog Ces/Out prices
  const paidLines = useMemo<SalePaidLine[]>(() => {
    const lines: SalePaidLine[] = [];
    for (const [productId, paidUnits] of paidCart.entries()) {
      if (paidUnits <= 0) continue;
      const product = productById.get(productId);
      if (!product) continue;
      const tierPrice = resolveTierPrice(product, activeTier);
      const parsed = fromBaseUnits(paidUnits, product.unitsPerCase);
      lines.push({
        productId,
        productCode: product.code,
        productName: product.name,
        unitsPerCaseSnapshot: product.unitsPerCase,
        cesPriceSnapshot: tierPrice.cesPrice,
        outPriceSnapshot: tierPrice.outPrice,
        paidCases: parsed.cases,
        paidOuts: parsed.outs,
        paidUnits,
        lineValueUgx: calculateTierLineValue(paidUnits, product, activeTier),
      });
    }
    return lines.sort((a, b) => a.productCode - b.productCode);
  }, [paidCart, productById, activeTier]);

  // Build manual bonus lines
  const manualBonusLines = useMemo<SaleBonusLine[]>(() => {
    const lines: SaleBonusLine[] = [];
    for (const [productId, bonusUnits] of manualBonusCart.entries()) {
      if (bonusUnits <= 0) continue;
      const product = productById.get(productId);
      if (!product) continue;
      lines.push({
        productId,
        productCode: product.code,
        productName: product.name,
        unitsPerCaseSnapshot: product.unitsPerCase,
        cesPriceSnapshot: product.cesPrice,
        outPriceSnapshot: product.outPrice,
        bonusUnits,
        source: 'manual',
        stockValueUgx: calculateStockValue(bonusUnits, product),
      });
    }
    return lines.sort((a, b) => a.productCode - b.productCode);
  }, [manualBonusCart, productById]);

  const totalBillUgx = useMemo(
    () => paidLines.reduce((sum, l) => sum + l.lineValueUgx, 0),
    [paidLines]
  );
  const totalManualBonusValueUgx = useMemo(
    () => manualBonusLines.reduce((sum, b) => sum + b.stockValueUgx, 0),
    [manualBonusLines]
  );
  const totalBonusValueUgx = appliedPromos.totalValueUgx + totalManualBonusValueUgx;

  // Map promo bonuses keyed by reward productId for fast inline badges
  const promoLinesByProduct = useMemo(() => {
    const map = new Map<string, SaleBonusLine[]>();
    for (const line of appliedPromos.bonusLines) {
      const list = map.get(line.productId) ?? [];
      list.push(line);
      map.set(line.productId, list);
    }
    return map;
  }, [appliedPromos.bonusLines]);

  // Compute stock shortage blockers across Paid + Promo Bonus + Manual Bonus combined
  const shortages = useMemo(() => {
    const allIds = new Set<string>([
      ...paidCart.keys(),
      ...manualBonusCart.keys(),
      ...appliedPromos.totalBonusUnitsByProduct.keys(),
    ]);
    const list: Array<{
      productId: string;
      productName: string;
      neededUnits: number;
      availableUnits: number;
      unitsPerCase: number;
      paidUnits: number;
      bonusUnits: number;
    }> = [];
    for (const id of allIds) {
      const product = productById.get(id);
      if (!product) continue;
      const paid = paidCart.get(id) ?? 0;
      const promo = appliedPromos.totalBonusUnitsByProduct.get(id) ?? 0;
      const manual = manualBonusCart.get(id) ?? 0;
      const needed = paid + promo + manual;
      const available = summary.byProductId.get(id)?.netUnits ?? 0;
      if (needed > available) {
        list.push({
          productId: id,
          productName: product.name,
          neededUnits: needed,
          availableUnits: available,
          unitsPerCase: product.unitsPerCase,
          paidUnits: paid,
          bonusUnits: promo + manual,
        });
      }
    }
    return list;
  }, [paidCart, manualBonusCart, appliedPromos.totalBonusUnitsByProduct, productById, summary.byProductId]);

  const shortageByProductId = useMemo(
    () => new Set(shortages.map((s) => s.productId)),
    [shortages]
  );

  // Active promo trigger indicator per SKU (includes every SKU inside a Mix & Match group)
  const activePromoByTrigger = useMemo(() => {
    const map = new Map<string, Promotion[]>();
    for (const p of promotions) {
      if (!p.active) continue;
      for (const triggerId of getPromoQualifyingIds(p)) {
        const list = map.get(triggerId) ?? [];
        list.push(p);
        map.set(triggerId, list);
      }
    }
    return map;
  }, [promotions]);

  const categoryOptions = useMemo(() => {
    const counts = new Map<string, number>();
    let caseOnlyCount = 0;
    for (const p of products) {
      if (inStockOnly && (summary.byProductId.get(p.id)?.netUnits ?? 0) <= 0) continue;
      counts.set(p.category, (counts.get(p.category) ?? 0) + 1);
      if (isCaseOnly(p)) caseOnlyCount += 1;
    }
    const baseTotal = inStockOnly ? summary.loadedSkuCount : products.length;
    return [
      { value: 'All' as const, label: 'All', count: baseTotal },
      ...CATEGORIES.map((cat) => ({
        value: cat,
        label: cat,
        count: counts.get(cat) ?? 0,
      })),
      { value: 'Case Only' as const, label: 'Case Only', count: caseOnlyCount },
    ];
  }, [products, inStockOnly, summary.byProductId, summary.loadedSkuCount]);

  /** Typing a full barcode in the search bar resolves to the exact SKU. */
  const exactBarcodeMatch = useMemo(
    () => (query.trim() ? findProductByBarcode(products, query.trim()) : null),
    [products, query]
  );

  const filteredPositions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return summary.positions.filter((pos) => {
      const p = pos.product;
      const inCart =
        (paidCart.get(p.id) ?? 0) > 0 ||
        (manualBonusCart.get(p.id) ?? 0) > 0 ||
        (appliedPromos.totalBonusUnitsByProduct.get(p.id) ?? 0) > 0;
      if (inStockOnly && pos.netUnits <= 0 && !inCart) return false;
      if (category === 'Case Only' && !isCaseOnly(p)) return false;
      if (category !== 'All' && category !== 'Case Only' && p.category !== category) {
        return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        formatSkuCode(p.code).includes(q) ||
        String(p.code) === q ||
        productMatchesBarcodeQuery(p, q) ||
        productBarcodeEntries(p).some((entry) => entry.barcode.toLowerCase().includes(q))
      );
    });
  }, [
    summary.positions,
    inStockOnly,
    category,
    query,
    paidCart,
    manualBonusCart,
    appliedPromos.totalBonusUnitsByProduct,
  ]);

  const receiptUnitCount = useMemo(
    () => paidLines.reduce((sum, line) => sum + line.paidUnits, 0),
    [paidLines]
  );

  const setPaidUnits = (productId: string, nextUnits: number) => {
    setPaidCart((prev) => {
      const next = new Map(prev);
      if (nextUnits <= 0) next.delete(productId);
      else next.set(productId, nextUnits);
      return next;
    });
  };

  const setManualBonusUnits = (productId: string, nextUnits: number) => {
    setManualBonusCart((prev) => {
      const next = new Map(prev);
      if (nextUnits <= 0) next.delete(productId);
      else next.set(productId, nextUnits);
      return next;
    });
  };

  /* -------------------- Scan-to-Receipt -------------------- */

  /** Adds a scanned barcode straight onto the active receipt (1 unit, or a whole pack). */
  const addScannedToCart = (match: BarcodeMatch): string => {
    const product = match.product;
    const units = Math.max(1, match.units);
    const before = paidCart.get(product.id) ?? 0;
    const after = before + units;
    setPaidUnits(product.id, after);
    const addedValue =
      calculateTierLineValue(after, product, activeTier) -
      calculateTierLineValue(before, product, activeTier);
    const onVan = summary.byProductId.get(product.id)?.netUnits ?? 0;
    const overStock = after > onVan;
    const packNote = match.pack ? ` · ${match.label}` : '';
    const message = `+${units} ${product.name}${packNote} · ${formatUgx(addedValue)}${
      overStock ? ` · only ${formatCasesAndOut(onVan, product.unitsPerCase)} on van` : ''
    }`;
    onShowToast(message, overStock ? 'warn' : 'ok');
    return message;
  };

  const handleTillScan = (raw: string): ScanFeedback => {
    const match = findProductByBarcode(products, raw);
    if (!match) {
      setScanUnknown(normalizeBarcode(raw));
      return { status: 'error' };
    }
    setScanUnknown(null);
    const message = addScannedToCart(match);
    return { status: 'ok', message };
  };

  /** USB/Bluetooth laser scanner: adds straight to the receipt, no modal. */
  const handleWedgeScan = (raw: string) => {
    const match = findProductByBarcode(products, raw);
    if (!match) {
      onShowToast(`Barcode not found · ${normalizeBarcode(raw)}`, 'warn');
      return;
    }
    addScannedToCart(match);
  };

  useKeyboardWedgeScanner({
    enabled: view === 'sell' && !scannerOpen && !checkoutOpen && !selectedReceipt,
    onScan: handleWedgeScan,
  });

  const toggleBonusPanel = (productId: string) => {
    setExpandedBonusIds((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      return next;
    });
  };

  const clearCart = () => {
    setPaidCart(new Map());
    setManualBonusCart(new Map());
    setPromoRewardOverrides(new Map());
    setExpandedBonusIds(new Set());
    setShopName('');
    setSelectedShopId(undefined);
    setActiveTier('wholesale');
    setScanUnknown(null);
    onClearPreselectedShop();
  };

  const handleConfirmCheckout = async (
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
  ) => {
    const res = await onRecordSale({
      shopId: selectedShopId,
      shopNameInput: shopName,
      priceTier: activeTier,
      paidLines: discount?.paidLines ?? paidLines,
      promoBonusLines: appliedPromos.bonusLines,
      manualBonusLines,
      payment,
      grossSalesValueUgx: discount?.grossSalesValueUgx,
      totalDiscountUgx: discount?.totalDiscountUgx,
      orderDiscountPct: discount?.orderDiscountPct,
      note,
      creditOverrideCode: override?.code,
      creditOverrideReason: override?.reason,
      discountOverrideCode: discount?.discountOverrideCode,
      discountOverrideReason: discount?.discountOverrideReason,
    });
    if (res.ok) {
      clearCart();
      setSelectedReceipt(res.sale);
      return { ok: true };
    }
    return { ok: false, error: res.error };
  };

  const cartItemCount =
    paidLines.length + manualBonusLines.length + appliedPromos.bonusLines.length;
  const activeSalesToday = daySales.filter((s) => !s.voided);
  const todayRevenueUgx = activeSalesToday.reduce((sum, s) => sum + s.totalBillUgx, 0);

  return (
    <div className="space-y-3 px-4 pb-24 pt-3">
      {/* Sub-Tabs */}
      <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-line bg-surface-subtle p-1">
        <button
          type="button"
          onClick={() => setView('sell')}
          className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-[13px] font-bold transition-colors ${
            view === 'sell'
              ? 'border border-line-strong bg-surface text-ink'
              : 'text-ink-muted hover:text-ink'
          }`}
        >
          <ShoppingBag className="h-4 w-4" />
          New Sale
        </button>
        <button
          type="button"
          onClick={() => setView('receipts')}
          className={`inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg text-[13px] font-bold transition-colors ${
            view === 'receipts'
              ? 'border border-line-strong bg-surface text-ink'
              : 'text-ink-muted hover:text-ink'
          }`}
        >
          <Receipt className="h-4 w-4" />
          Receipts ({daySales.length})
        </button>
      </div>

      {view === 'sell' && (
        <>
          {/* Draft Day Gentle Reminder */}
          {activeDay.status === 'draft' && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface-subtle px-3 py-2 text-[12px] font-semibold text-ink-secondary">
              <span className="inline-flex items-center gap-1.5">
                <Lock className="h-3.5 w-3.5 shrink-0 text-accent" />
                Load-Out is still Draft
              </span>
              <button
                type="button"
                onClick={() => onNavigate('load-out')}
                className="shrink-0 rounded-md border border-line bg-surface px-2.5 py-1 text-[11px] font-bold text-accent"
              >
                Open Load-Out
              </button>
            </div>
          )}

          {/* Shop Name + Route Customer Picker */}
          <div className="space-y-2 rounded-2xl border border-line bg-surface p-3.5">
            <div className="flex items-center justify-between gap-2">
              <label
                htmlFor="pos-shop-name"
                className="text-[11px] font-bold uppercase tracking-wider text-ink-muted"
              >
                Shop Name / Location
              </label>
              <span className="rounded bg-surface-subtle px-1.5 py-0.5 text-[10px] font-bold text-ink-secondary tabular-nums">
                #R{String(nextReceiptNumber).padStart(2, '0')}
              </span>
            </div>

            {selectedShopId && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-accent-border bg-accent-soft px-2.5 py-1.5 text-[11px] font-bold text-accent">
                <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                  <MapPin className="h-3.5 w-3.5 shrink-0" />
                  Linked to Route Stop: {shopName}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedShopId(undefined);
                    setShopName('');
                    onClearPreselectedShop();
                  }}
                  aria-label="Unlink route shop"
                  className="shrink-0 rounded p-0.5 hover:bg-surface"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <input
              id="pos-shop-name"
              type="text"
              list="pos-route-shops-list"
              value={shopName}
              onChange={(e) => {
                const val = e.target.value;
                setShopName(val);
                const match = shops.find(
                  (s) => s.name.trim().toLowerCase() === val.trim().toLowerCase()
                );
                setSelectedShopId(match?.id);
                if (match) setActiveTier(match.priceTier ?? 'wholesale');
              }}
              placeholder={`Walk-in Shop #${nextReceiptNumber}`}
              className="min-h-[44px] w-full rounded-xl border border-line bg-surface px-3 text-[14px] font-semibold text-ink placeholder:text-ink-muted/75 focus:border-accent focus:outline-none"
            />
            {shops.length > 0 && (
              <datalist id="pos-route-shops-list">
                {shops.map((s) => (
                  <option key={s.id} value={s.name} />
                ))}
              </datalist>
            )}

            {/* Customer Category Tag (for reporting & filtering only — does not alter base prices) */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <span className="text-[11px] font-bold text-ink-muted">
                Customer Category:
              </span>
              <select
                aria-label="Customer category"
                value={activeTier}
                onChange={(e) => setActiveTier(e.target.value as PriceTier)}
                className="min-h-[34px] rounded-lg border border-accent-border bg-accent-soft px-2.5 text-[12px] font-bold text-accent focus:outline-none"
              >
                {PRICE_TIERS.map((tier) => (
                  <option key={tier} value={tier}>
                    {PRICE_TIER_LABELS[tier]}
                  </option>
                ))}
              </select>
            </div>
            {selectedShopCredit && selectedShopCredit.currentBalanceUgx > 0 && (
              <p
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold tabular-nums ${
                  selectedShopCredit.overdueUgx > 0
                    ? 'border-danger-border bg-danger-soft text-danger'
                    : 'border-warn-border bg-warn-soft text-warn'
                }`}
              >
                Balance: {formatUgx(selectedShopCredit.currentBalanceUgx)}
                {selectedShopCredit.overdueUgx > 0
                  ? ` (Overdue ${formatUgx(selectedShopCredit.overdueUgx, false)})`
                  : ''}
                {' · '}
                Limit:{' '}
                {selectedShopCredit.creditLimitUgx > 0
                  ? formatUgx(selectedShopCredit.creditLimitUgx, false)
                  : 'Cash Only'}
              </p>
            )}
          </div>

          {/* Search + In-Stock Filter */}
          <div className="space-y-2.5">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                  strokeWidth={2.2}
                />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key !== 'Enter') return;
                    const match = findProductByBarcode(products, query);
                    if (!match) return;
                    e.preventDefault();
                    addScannedToCart(match);
                    setQuery('');
                  }}
                  placeholder="Search product, SKU, or barcode..."
                  aria-label="Search products to sell"
                  className="min-h-[46px] w-full rounded-xl border border-line-strong bg-surface pl-9 pr-[92px] text-[15px] font-medium text-ink placeholder:text-ink-muted/75 focus:border-accent focus:outline-none"
                />
                <div className="absolute right-1 top-1/2 flex -translate-y-1/2 items-center gap-1">
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      aria-label="Clear POS search"
                      className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-muted hover:bg-surface-subtle"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setScannerOpen(true)}
                    aria-label="Scan barcode to receipt"
                    className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-lg bg-sky text-surface active:bg-sky-hover"
                  >
                    <ScanBarcode className="h-[18px] w-[18px]" strokeWidth={2.5} />
                  </button>
                </div>
              </div>
              <button
                type="button"
                aria-pressed={inStockOnly}
                onClick={() => setInStockOnly((v) => !v)}
                className={`min-h-[46px] shrink-0 rounded-xl border px-3 text-[12px] font-bold transition-colors ${
                  inStockOnly
                    ? 'border-accent bg-accent text-surface'
                    : 'border-line-strong bg-surface text-ink-secondary'
                }`}
              >
                In Stock ({summary.loadedSkuCount})
              </button>
            </div>

            <CategoryPills
              options={categoryOptions}
              selected={category}
              onSelect={setCategory}
            />

            {exactBarcodeMatch && (
              <button
                type="button"
                onClick={() => {
                  addScannedToCart(exactBarcodeMatch);
                  setQuery('');
                }}
                className="flex w-full items-center justify-between gap-2 rounded-xl border border-sky-border bg-sky-soft px-3 py-2 text-left"
              >
                <span className="inline-flex min-w-0 items-center gap-1.5 text-[12px] font-bold text-sky">
                  <ScanBarcode className="h-4 w-4 shrink-0" />
                  <span className="truncate">
                    Barcode match · {exactBarcodeMatch.product.name}
                    {exactBarcodeMatch.pack ? ` · ${exactBarcodeMatch.label}` : ''}
                  </span>
                </span>
                <span className="shrink-0 rounded bg-sky px-2 py-1 text-[11px] font-extrabold text-surface">
                  Add +{exactBarcodeMatch.units}
                </span>
              </button>
            )}
          </div>

          {summary.loadedSkuCount === 0 && (
            <div className="rounded-2xl border border-line bg-surface p-6 text-center">
              <p className="text-[14px] font-bold text-ink">No stock currently loaded on van</p>
              <p className="mt-1 text-[12px] font-medium text-ink-muted">
                Go to Morning Load-Out to enter your opening cases and bottles before selling.
              </p>
              <button
                type="button"
                onClick={() => onNavigate('load-out')}
                className="mt-3 min-h-[44px] rounded-xl bg-accent px-4 text-[13px] font-bold text-surface"
              >
                Go to Load-Out
              </button>
            </div>
          )}

          {/* Active Mix & Match Free Reward Flavor Picker */}
          {appliedPromos.groupRewardChoices.length > 0 && (
            <section className="space-y-2 rounded-xl border border-accent-border bg-accent-soft p-3">
              <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-accent">
                <Sparkles className="h-3.5 w-3.5" />
                Mix &amp; Match Free Reward Flavor
              </p>
              {appliedPromos.groupRewardChoices.map((choice: GroupPromoRewardChoice) => (
                <div key={choice.promoId} className="space-y-1">
                  <div className="flex items-center justify-between gap-2 text-[11px] font-bold text-ink">
                    <span className="truncate">{choice.promoName}</span>
                    <span className="shrink-0 rounded bg-surface px-1.5 py-0.5 text-[10px] text-accent tabular-nums">
                      +{choice.bonusLabel} Free ({choice.totalQualifyingCases} Ces mixed)
                    </span>
                  </div>
                  <select
                    aria-label={`Choose free reward flavor for ${choice.promoName}`}
                    value={choice.selectedRewardProductId}
                    onChange={(e) => setPromoRewardFlavor(choice.promoId, e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-accent-border bg-surface px-2.5 text-[12px] font-bold text-ink focus:border-accent focus:outline-none"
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
              ))}
            </section>
          )}

          {/* Product List */}
          <div className="space-y-2.5">
            {filteredPositions.map((pos) => {
              const product = pos.product;
              const caseOnly = isCaseOnly(product);
              const tierPrice = resolveTierPrice(product, activeTier);
              const paidUnits = paidCart.get(product.id) ?? 0;
              const manualUnits = manualBonusCart.get(product.id) ?? 0;
              const promoBonusLinesForSku = promoLinesByProduct.get(product.id) ?? [];
              const promoUnitsReceived = promoBonusLinesForSku.reduce(
                (s, b) => s + b.bonusUnits,
                0
              );
              const triggeredPromos = activePromoByTrigger.get(product.id) ?? [];
              const paidParsed = fromBaseUnits(paidUnits, product.unitsPerCase);
              const manualParsed = fromBaseUnits(manualUnits, product.unitsPerCase);
              const isShort = shortageByProductId.has(product.id);
              const showBonusDrawer =
                expandedBonusIds.has(product.id) || manualUnits > 0;
              const inCart = paidUnits > 0 || manualUnits > 0 || promoUnitsReceived > 0;

              return (
                <article
                  key={product.id}
                  className={`rounded-xl border p-3.5 transition-colors ${
                    isShort
                      ? 'border-danger-border border-l-4 border-l-danger bg-danger-soft/30'
                      : inCart
                        ? 'border-accent-border border-l-4 border-l-accent bg-surface'
                        : 'border-line bg-surface'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-surface-subtle px-1.5 py-0.5 text-[10px] font-bold text-ink-secondary tabular-nums">
                          {formatSkuCode(product.code)}
                        </span>
                        <h2 className="text-[15px] font-bold leading-snug text-ink">
                          {product.name}
                        </h2>
                        {caseOnly && (
                          <span className="rounded border border-warn-border bg-warn-soft px-1.5 py-0.5 text-[10px] font-bold uppercase text-warn">
                            Case Only
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[12px] font-medium text-ink-muted tabular-nums">
                        Ces {formatUgx(tierPrice.cesPrice, false)}
                        {caseOnly
                          ? ''
                          : ` · Out ${formatUgx(tierPrice.outPrice, false)} · ${product.unitsPerCase}/ces`}
                      </p>
                      {product.barcode && (
                        <p className="mt-0.5 inline-flex items-center gap-1 text-[10px] font-bold text-sky tabular-nums">
                          <ScanBarcode className="h-2.5 w-2.5" />
                          {product.barcode}
                        </p>
                      )}
                      {triggeredPromos.length > 0 && (
                        <div className="mt-1 flex flex-wrap gap-1">
                          {triggeredPromos.map((pr) => (
                            <span
                              key={pr.id}
                              className="inline-flex items-center gap-1 rounded border border-accent-border bg-accent-soft px-1.5 py-0.5 text-[10px] font-bold text-accent"
                            >
                              <Sparkles className="h-2.5 w-2.5" />
                              Promo: {pr.triggerCes} Ces +{' '}
                              {pr.bonusCes > 0 ? `${pr.bonusCes} Ces` : ''}
                              {pr.bonusCes > 0 && pr.bonusOut > 0 ? ' ' : ''}
                              {pr.bonusOut > 0 ? `${pr.bonusOut} Out` : ''} free
                              {isGroupPromo(pr) ? ' (Mix)' : ''}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="shrink-0 text-right tabular-nums">
                      <p
                        className={`rounded-md border px-2 py-0.5 text-[11px] font-extrabold ${
                          pos.netUnits <= 0
                            ? 'border-danger-border bg-danger-soft text-danger'
                            : pos.netUnits <= product.unitsPerCase
                              ? 'border-warn-border bg-warn-soft text-warn'
                              : 'border-accent-border bg-accent-soft text-accent'
                        }`}
                      >
                        Left: {formatCasesAndOut(pos.netUnits, product.unitsPerCase)}
                      </p>
                      {paidUnits > 0 && (
                        <p className="mt-1 text-[12px] font-extrabold text-ink">
                          {formatUgx(calculateTierLineValue(paidUnits, product, activeTier))}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Paid Ces / Out Steppers */}
                  <div className="mt-3 grid grid-cols-2 gap-2.5">
                    <QuantityStepper
                      label="Paid Ces"
                      value={paidParsed.cases}
                      ariaName={`${product.name} paid`}
                      onChange={(nextCes) => {
                        setPaidUnits(
                          product.id,
                          toBaseUnits(nextCes, paidParsed.outs, product.unitsPerCase, !caseOnly)
                        );
                      }}
                    />
                    <QuantityStepper
                      label="Paid Out"
                      value={paidParsed.outs}
                      ariaName={`${product.name} paid`}
                      disabled={caseOnly}
                      disabledReason="Case only"
                      onFocusChange={(focused) => {
                        if (focused) paidCasesAnchorRef.current.set(product.id, paidParsed.cases);
                        else paidCasesAnchorRef.current.delete(product.id);
                      }}
                      onChange={(nextOut) => {
                        const anchor =
                          paidCasesAnchorRef.current.get(product.id) ?? paidParsed.cases;
                        setPaidUnits(
                          product.id,
                          toBaseUnits(anchor, nextOut, product.unitsPerCase, true)
                        );
                      }}
                    />
                  </div>

                  {/* Auto Promo Bonus Badge */}
                  {promoUnitsReceived > 0 && (
                    <div className="mt-2.5 flex items-center justify-between gap-2 rounded-lg border border-accent-border bg-accent-soft px-2.5 py-1.5 text-[12px] font-bold text-accent">
                      <span className="inline-flex items-center gap-1.5">
                        <Sparkles className="h-3.5 w-3.5 shrink-0" />
                        Promo Bonus (Free)
                      </span>
                      <span className="tabular-nums">
                        +{formatCasesAndOut(promoUnitsReceived, product.unitsPerCase)} · 0 UGX
                      </span>
                    </div>
                  )}

                  {/* Manual Bonus Toggle & Inline Steppers */}
                  <div className="mt-2.5 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => toggleBonusPanel(product.id)}
                      className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-2.5 text-[12px] font-bold ${
                        manualUnits > 0
                          ? 'border-accent-border bg-accent-soft text-accent'
                          : 'border-line bg-surface-subtle text-ink-secondary'
                      }`}
                    >
                      <Gift className="h-3.5 w-3.5" />
                      {manualUnits > 0
                        ? `Manual Bonus: +${formatCasesAndOut(manualUnits, product.unitsPerCase)}`
                        : '+ Manual Bonus'}
                    </button>

                    {paidUnits > 0 && (
                      <span className="rounded-md border border-accent-border bg-accent-soft px-2 py-0.5 text-[11px] font-bold text-accent tabular-nums">
                        Paid: {formatCasesAndOut(paidUnits, product.unitsPerCase)}
                      </span>
                    )}
                  </div>

                  {showBonusDrawer && (
                    <div className="mt-2 grid grid-cols-2 gap-2.5 rounded-lg border border-line bg-surface-subtle p-2.5">
                      <QuantityStepper
                        label="Free Ces"
                        value={manualParsed.cases}
                        ariaName={`${product.name} manual bonus`}
                        onChange={(nextCes) => {
                          setManualBonusUnits(
                            product.id,
                            toBaseUnits(nextCes, manualParsed.outs, product.unitsPerCase, !caseOnly)
                          );
                        }}
                      />
                      <QuantityStepper
                        label="Free Out"
                        value={manualParsed.outs}
                        ariaName={`${product.name} manual bonus`}
                        disabled={caseOnly}
                        disabledReason="Case only"
                        onFocusChange={(focused) => {
                          if (focused)
                            bonusCasesAnchorRef.current.set(product.id, manualParsed.cases);
                          else bonusCasesAnchorRef.current.delete(product.id);
                        }}
                        onChange={(nextOut) => {
                          const anchor =
                            bonusCasesAnchorRef.current.get(product.id) ?? manualParsed.cases;
                          setManualBonusUnits(
                            product.id,
                            toBaseUnits(anchor, nextOut, product.unitsPerCase, true)
                          );
                        }}
                      />
                    </div>
                  )}

                  {isShort && (
                    <p className="mt-2 inline-flex w-full items-center gap-1.5 rounded-lg border border-danger-border bg-danger-soft px-2.5 py-1.5 text-[11px] font-bold text-danger tabular-nums">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      Exceeds stock on van (need{' '}
                      {formatCasesAndOut(
                        paidUnits + promoUnitsReceived + manualUnits,
                        product.unitsPerCase
                      )}
                      , left {formatCasesAndOut(pos.netUnits, product.unitsPerCase)})
                    </p>
                  )}
                </article>
              );
            })}
          </div>
        </>
      )}

      {/* Receipts History Log */}
      {view === 'receipts' && (
        <section className="space-y-3">
          <div className="space-y-3 rounded-2xl border border-line-strong bg-surface p-4">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-ink-muted">
                Today&apos;s Paid Sales ({activeSalesToday.length} active)
              </p>
              <p className="mt-1 text-[26px] font-extrabold leading-none text-ink tabular-nums">
                {formatUgx(todayRevenueUgx)}
              </p>
              <p className="mt-1 text-[11px] font-medium text-ink-secondary">
                Tap any receipt to inspect Paid vs Bonus lines, copy, or void to restore stock.
              </p>
            </div>

            {daySales.length > 0 && (
              <div className="border-t border-line pt-2.5">
                <SpreadsheetExportBar
                  dataset={salesReportDataset}
                  compact
                  hint="2 Excel tabs: Sales Report + Line Items · Pure numbers for =SUM()"
                  onToast={onShowToast}
                />
              </div>
            )}
          </div>

          {daySales.length === 0 ? (
            <div className="rounded-2xl border border-line bg-surface p-8 text-center">
              <Receipt className="mx-auto h-6 w-6 text-ink-muted" />
              <p className="mt-2 text-[14px] font-bold text-ink">No sales recorded today</p>
              <p className="mt-1 text-[12px] text-ink-muted">
                Switch to New Sale to record your first shop delivery.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {daySales.map((sale) => (
                <button
                  key={sale.id}
                  type="button"
                  onClick={() => setSelectedReceipt(sale)}
                  className={`w-full rounded-xl border p-3.5 text-left transition-colors active:bg-surface-subtle ${
                    sale.voided
                      ? 'border-line bg-surface-subtle/70 opacity-75'
                      : 'border-line-strong bg-surface'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded bg-surface-subtle px-1.5 py-0.5 text-[10px] font-bold text-ink-secondary tabular-nums">
                          #R{String(sale.receiptNumber).padStart(2, '0')}
                        </span>
                        <span className="truncate text-[14px] font-bold text-ink">
                          {sale.shopName}
                        </span>
                        {sale.voided && (
                          <span className="rounded border border-danger-border bg-danger-soft px-1.5 py-0.5 text-[10px] font-bold uppercase text-danger">
                            Voided
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-[11px] font-medium text-ink-muted tabular-nums">
                        {formatTime(sale.createdAt)} · {sale.payment.method.toUpperCase()} ·{' '}
                        {sale.paidLines.length} paid SKU{sale.paidLines.length === 1 ? '' : 's'}
                        {sale.totalBonusValueUgx > 0
                          ? ` · Free val ${formatUgx(sale.totalBonusValueUgx, false)}`
                          : ''}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <span
                        className={`text-[14px] font-extrabold text-ink tabular-nums ${
                          sale.voided ? 'line-through' : ''
                        }`}
                      >
                        {formatUgx(sale.totalBillUgx)}
                      </span>
                      <ChevronRight className="h-4 w-4 text-ink-muted" />
                    </div>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      )}

      {/* Sticky Cart Checkout Bar */}
      {view === 'sell' && cartItemCount > 0 && (
        <div className="fixed inset-x-0 bottom-[66px] z-30 px-3 pb-1">
          <div className="mx-auto flex max-w-lg items-center justify-between gap-2.5 rounded-2xl border border-accent-hover bg-accent px-3.5 py-2.5 text-surface shadow-lg">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-surface/85 tabular-nums">
                {paidLines.length} paid
                {appliedPromos.bonusLines.length > 0
                  ? ` · ${appliedPromos.bonusLines.length} promo`
                  : ''}
                {manualBonusLines.length > 0 ? ` · ${manualBonusLines.length} manual` : ''}
                {shortages.length > 0 ? ' · SHORTAGE' : ''}
              </p>
              <p className="truncate text-[17px] font-extrabold leading-tight tabular-nums">
                {formatUgx(totalBillUgx)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setCheckoutOpen(true)}
              className={`inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl px-4 text-[14px] font-extrabold ${
                shortages.length > 0
                  ? 'bg-danger text-surface'
                  : 'bg-surface text-accent active:bg-accent-soft'
              }`}
            >
              {shortages.length > 0 ? 'Fix Cart' : 'Checkout'}
            </button>
          </div>
        </div>
      )}

      {/* Live rear-camera scan-to-receipt (shared component, continuous mode) */}
      <BarcodeScanner
        open={scannerOpen}
        onClose={() => {
          setScannerOpen(false);
          setScanUnknown(null);
        }}
        onScan={handleTillScan}
        title="Scan to Receipt"
        subtitle={`Receipt ${shopName.trim() || `#R${String(nextReceiptNumber).padStart(2, '0')}`} · camera stays open`}
        doneLabel="View Receipt"
        banner={
          scanUnknown ? (
            <div className="space-y-2 rounded-xl border border-danger-border bg-danger-soft p-2.5">
              <p className="inline-flex items-center gap-1.5 text-[12px] font-extrabold text-danger">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                Barcode not found · <span className="tabular-nums">{scanUnknown}</span>
              </p>
              <div className={`grid gap-1.5 ${canAddStock ? 'grid-cols-3' : 'grid-cols-2'}`}>
                <button
                  type="button"
                  onClick={() => setScanUnknown(null)}
                  className="min-h-[40px] rounded-lg border border-danger-border bg-surface px-2 text-[11px] font-extrabold text-danger"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScannerOpen(false);
                    setQuery('');
                    setScanUnknown(null);
                    window.setTimeout(() => searchInputRef.current?.focus(), 80);
                  }}
                  className="min-h-[40px] rounded-lg border border-line-strong bg-surface px-2 text-[11px] font-extrabold text-ink"
                >
                  Search manually
                </button>
                {canAddStock && (
                  <button
                    type="button"
                    onClick={() => {
                      const code = scanUnknown;
                      setScannerOpen(false);
                      setScanUnknown(null);
                      onOpenStockWithBarcode(code);
                    }}
                    className="min-h-[40px] rounded-lg bg-sky px-2 text-[11px] font-extrabold text-surface"
                  >
                    Add to Stock
                  </button>
                )}
              </div>
            </div>
          ) : null
        }
        summary={
          <div className="rounded-xl border border-surface/25 bg-ink/80 px-3 py-2 backdrop-blur-sm">
            <div className="flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wide text-surface/65">
              <span>
                {paidLines.length} line{paidLines.length === 1 ? '' : 's'} · {receiptUnitCount} pcs
              </span>
              <span className="tabular-nums">#R{String(nextReceiptNumber).padStart(2, '0')}</span>
            </div>
            <div className="mt-0.5 flex items-end justify-between gap-2">
              <p className="text-[22px] font-extrabold leading-none text-surface tabular-nums">
                {formatUgx(totalBillUgx)}
              </p>
              <span className="text-[10px] font-semibold text-surface/65">
                Running receipt
              </span>
            </div>
          </div>
        }
      />

      <CheckoutSheet
        open={checkoutOpen}
        onClose={() => setCheckoutOpen(false)}
        nextReceiptNumber={nextReceiptNumber}
        shopName={shopName}
        onShopNameChange={setShopName}
        priceTier={activeTier}
        shopCredit={selectedShopCredit}
        vatEnabled={settings.vatEnabled ?? true}
        vatRatePct={settings.vatRatePct ?? 18}
        maxDiscountPct={settings.maxDiscountPct ?? 5}
        products={products}
        summary={summary}
        paidLines={paidLines}
        promoBonusLines={appliedPromos.bonusLines}
        groupRewardChoices={appliedPromos.groupRewardChoices}
        onSelectPromoReward={setPromoRewardFlavor}
        manualBonusLines={manualBonusLines}
        totalBillUgx={totalBillUgx}
        totalBonusValueUgx={totalBonusValueUgx}
        shortages={shortages}
        onUpdateManualBonus={setManualBonusUnits}
        onRemovePaidLine={(id) => setPaidUnits(id, 0)}
        onConfirmCheckout={handleConfirmCheckout}
      />

      <ReceiptSheet
        sale={selectedReceipt}
        settings={settings}
        shopPhone={
          selectedReceipt?.shopId
            ? shops.find((s) => s.id === selectedReceipt.shopId)?.phone
            : selectedShop?.phone
        }
        currentBalanceUgx={
          selectedReceipt?.shopId
            ? creditSummaryByShopId.get(selectedReceipt.shopId)?.currentBalanceUgx
            : undefined
        }
        overdueUgx={
          selectedReceipt?.shopId
            ? creditSummaryByShopId.get(selectedReceipt.shopId)?.overdueUgx
            : undefined
        }
        onClose={() => setSelectedReceipt(null)}
        onVoidSale={onVoidSale}
        onCopied={(msg) => onShowToast(msg ?? 'Receipt copied to clipboard.', 'ok')}
        onPrintStatus={(msg, tone) => onShowToast(msg, tone)}
      />
    </div>
  );
}
