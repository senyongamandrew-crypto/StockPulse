export const CATEGORIES = [
  'Sodas & Sparkling',
  'Juices & Water',
  'Energy & Malt',
  'Biscuits & Sweets',
] as const;

export type ProductCategory = (typeof CATEGORIES)[number];

export type TabId = 'load-out' | 'sell' | 'route' | 'promos' | 'balance' | 'catalog';

export const PRICE_TIERS = ['retail', 'wholesale', 'distributor', 'key_account'] as const;
/** Customer category tag used for filtering, reporting, and credit rules (does not alter prices). */
export type PriceTier = (typeof PRICE_TIERS)[number];

export interface TierPrice {
  cesPrice: number;
  outPrice: number;
}

/** Alternate pack-level barcode (e.g. a carton EAN beside the single-bottle EAN). */
export interface ProductPackBarcode {
  /** Normalized barcode payload (trimmed string, leading zeros preserved — never parsed as a number) */
  barcode: string;
  /** Human label shown on scan confirmation, e.g. "Carton (24 pcs)" */
  label?: string;
  /** Number of base loose units contained in one scan of this pack (e.g. 24 for a carton) */
  units: number;
}

export interface Product {
  /** Stable identifier (e.g., "sku-01" for preloaded SKUs, "sku-custom-..." for added SKUs) */
  id: string;
  /** Sequential display index (1..77 for default catalog, 78+ for custom SKUs) */
  code: number;
  name: string;
  category: ProductCategory;
  /** Uniform base case price in UGX (whole integer, applies equally to all customers) */
  cesPrice: number;
  /** Uniform base loose piece/bottle price in UGX (0 means Case-Only, loose sales disabled) */
  outPrice: number;
  /** Multiplier: base loose units per full case */
  unitsPerCase: number;
  /** True when user explicitly overrides unitsPerCase instead of smart product-name auto rules */
  isUnitsPerCaseCustom: boolean;
  /** True for the 77 built-in Harris International catalog SKUs */
  isBuiltIn: boolean;
  /**
   * Primary barcode payload shared by Till/Sell scanning and Stock Control receiving.
   * Always stored as a trimmed string so leading zeros (EAN-8/EAN-13) are preserved.
   */
  barcode?: string;
  /** Optional alternate pack barcodes (carton barcode beside the single-bottle barcode) */
  packBarcodes?: ProductPackBarcode[];
  /** Weighted average purchase cost per base unit in UGX (recalculated on every scan-to-receive) */
  weightedUnitCostUgx?: number;
  /** Latest supplier purchase cost per full case in UGX */
  lastCostPerCaseUgx?: number;
  /** Pack size (base units) used on the previous scan-to-receive, pre-filled on the next scan */
  lastReceivedPackUnits?: number;
  /** Phase 6: Main Depot sellable inventory in base units (incremented by Good offload returns) */
  depotSellableUnits?: number;
  createdAt: string;
  updatedAt: string;
}

export type RouteDayStatus = 'draft' | 'locked' | 'closed';

export interface RouteDay {
  /** Local ISO date key "YYYY-MM-DD" */
  id: string;
  status: RouteDayStatus;
  createdAt: string;
  updatedAt: string;
  lockedAt?: string;
  closedAt?: string;
  /** Phase 6: Finalized Section Offload record that closed & reconciled this section */
  offloadId?: string;
  note?: string;
}

export type MovementType =
  | 'OPENING_LOAD'
  | 'DEPOT_RESTOCK'
  | 'SALE_PAID'
  | 'PROMO_FREE'
  | 'CUSTOMER_BONUS'
  | 'CUSTOMER_RETURN'
  | 'DAMAGE_RETURN'
  | 'OFFLOAD_ZERO_OUT'
  | 'CATALOG_REINDEX'
  | 'VOID_REVERSAL';

export interface StockMovement {
  id: string;
  dayId: string;
  productId: string;
  type: MovementType;
  /** Signed delta in base loose units (+ adds to van stock, - removes from van stock) */
  deltaUnits: number;
  /** Snapshot of unitsPerCase at the time of recording */
  unitsPerCaseSnapshot: number;
  /** Snapshot of cesPrice at the time of recording */
  cesPriceSnapshot: number;
  /** Snapshot of outPrice at the time of recording */
  outPriceSnapshot: number;
  /** Signed valuation impact in UGX at snapshot pricing */
  valueUgx: number;
  /** Optional raw human entry (e.g. from restock drawer) */
  enteredCes?: number;
  enteredOut?: number;
  /** Optional depot receipt / reference / explanation */
  note?: string;
  /** Physical stock on hand (base units) immediately before this receipt (scan-to-receive audit) */
  stockBeforeUnits?: number;
  /** Physical stock on hand (base units) immediately after this receipt (scan-to-receive audit) */
  stockAfterUnits?: number;
  /** Operator who performed the entry */
  actorName?: string;
  /** Purchase cost applied to this receipt in UGX per base unit */
  unitCostUgx?: number;
  /** Barcode payload that triggered a scan-to-receive entry */
  scannedBarcode?: string;
  /** Optional link to a shop sale receipt */
  saleId?: string;
  /** When type is VOID_REVERSAL, points to the reversed movement id */
  reversesMovementId?: string;
  /** When type is CATALOG_REINDEX, clarifies which bucket absorbs the delta */
  reindexTarget?: 'opening' | 'restock';
  timestamp: string;
}

/* -------------------- Phase 2: Promotion Master -------------------- */

export type PromoRuleType = 'same_item_case' | 'mixed_unit' | 'cross_product';

export type PromoQualifyingScope = 'single' | 'group';

export interface Promotion {
  id: string;
  name: string;
  type: PromoRuleType;
  active: boolean;
  /** 'single' (default for legacy rules) or 'group' (Mix & Match across multiple SKUs) */
  qualifyingScope?: PromoQualifyingScope;
  /** Display name for a Mix & Match group (e.g., "All Oner 200ml", "All Sodas & Malts") */
  qualifyingGroupName?: string;
  /** Qualifying SKU IDs when qualifyingScope === 'group' */
  qualifyingProductIds?: string[];
  /** SKU that must be purchased in paid cases (primary SKU when qualifyingScope === 'group') */
  triggerProductId: string;
  /** Paid cases required per promo bundle (must be >= 1) */
  triggerCes: number;
  /** Reward SKU (same as triggerProductId for single same_item/mixed_unit; default flavor for group) */
  rewardProductId: string;
  /** Free cases earned per bundle */
  bonusCes: number;
  /** Free loose pieces/bottles earned per bundle */
  bonusOut: number;
  /** Optional field note / depot circular reference */
  note?: string;
  createdAt: string;
  updatedAt: string;
}

/* -------------------- Phase 2: Shop-by-Shop POS -------------------- */

export type PaymentMethod = 'cash' | 'momo' | 'credit' | 'split';

export interface SalePayment {
  method: PaymentMethod;
  cashAmount: number;
  momoAmount: number;
  creditAmount: number;
  cashTendered?: number;
  changeDue?: number;
  reference?: string;
}

export interface SalePaidLine {
  productId: string;
  productCode: number;
  productName: string;
  unitsPerCaseSnapshot: number;
  cesPriceSnapshot: number;
  outPriceSnapshot: number;
  paidCases: number;
  paidOuts: number;
  paidUnits: number;
  /** Standard tier price line total BEFORE discount */
  grossLineValueUgx?: number;
  /** Per-line discount percent (0..100) */
  discountPct?: number;
  /** Per-line discount amount in UGX */
  discountUgx?: number;
  /** Net collectible line value AFTER discount */
  lineValueUgx: number;
}

export interface SaleBonusLine {
  productId: string;
  productCode: number;
  productName: string;
  unitsPerCaseSnapshot: number;
  cesPriceSnapshot: number;
  outPriceSnapshot: number;
  bonusUnits: number;
  source: 'promo' | 'manual';
  /** Reference when source === 'promo' */
  promoId?: string;
  promoName?: string;
  bundlesApplied?: number;
  /** Optional trigger SKU name for clarity on receipts */
  reason?: string;
  /** Fair stock value of the free goods at catalog pricing */
  stockValueUgx: number;
}

export interface SaleRecord {
  id: string;
  dayId: string;
  /** Sequential receipt number within the route day (1, 2, 3...) */
  receiptNumber: number;
  /** Optional link to a saved Route shop customer record */
  shopId?: string;
  shopName: string;
  /** Customer category tag recorded for filtering/reporting (prices always use base Ces/Out) */
  priceTier?: PriceTier;
  isWalkIn: boolean;
  paidLines: SalePaidLine[];
  promoBonusLines: SaleBonusLine[];
  manualBonusLines: SaleBonusLine[];
  /** Gross order value at standard tier price BEFORE discounts */
  grossSalesValueUgx?: number;
  /** Total discount amount (line-level + order-level combined) */
  totalDiscountUgx?: number;
  /** Effective discount percent across the whole order */
  orderDiscountPct?: number;
  /** Discount override governance audit trail */
  discountOverrideUsed?: boolean;
  discountOverrideReason?: string;
  totalBillUgx: number;
  /** Uganda VAT summary (inclusive extraction when VAT enabled) */
  netSubtotalUgx?: number;
  vatRatePct?: number;
  vatAmountUgx?: number;
  /** Updated customer balance snapshot immediately after this receipt */
  previousBalanceUgx?: number;
  updatedBalanceUgx?: number;
  /** Credit governance override audit trail */
  creditOverrideUsed?: boolean;
  creditOverrideReason?: string;
  /** Uganda EFRIS fiscalization metadata */
  efris?: EfrisReceiptMeta;
  totalPromoValueUgx: number;
  totalManualBonusValueUgx: number;
  totalBonusValueUgx: number;
  payment: SalePayment;
  movementIds: string[];
  voided: boolean;
  voidedAt?: string;
  voidReason?: string;
  note?: string;
  createdAt: string;
}

/* -------------------- Phase 2: End-of-Day Audit -------------------- */

export interface PhysicalCountEntry {
  productId: string;
  totalUnits: number;
  updatedAt: string;
}

export interface DayAuditRecord {
  dayId: string;
  /** Keyed by productId; absent key means SKU has not been physically counted yet */
  physicalCounts: Record<string, PhysicalCountEntry>;
  /** Actual cash counted in hand (null/undefined means not yet entered) */
  actualCashInHand?: number | null;
  /** Optional UGX note/coin denomination breakdown keyed by denomination string e.g. "50000": 4 */
  cashDenominations?: Record<string, number>;
  note?: string;
  updatedAt: string;
}

export type OperatorRole = 'owner' | 'manager' | 'salesman';

export interface AppSettings {
  id: 'primary';
  salesmanName: string;
  depotName: string;
  routeLabel: string;
  activeDayId: string;
  catalogVersion: number;
  promosSeeded?: boolean;
  /** Operator role used to gate stock-control actions (Owner / Manager can add stock from Till) */
  operatorRole?: OperatorRole;
  /** Phase 4 Enterprise Uganda distribution settings */
  companyTin?: string;
  vatEnabled?: boolean;
  vatRatePct?: number;
  supervisorOverrideCode?: string;
  syncEndpointUrl?: string;
  googleMapsApiKey?: string;
  printerPaperWidth?: '58mm' | '80mm';
  /** Phase 5 Daily Balancing anti-fraud thresholds */
  expenseApprovalThresholdUgx?: number;
  maxDiscountPct?: number;
  /** Phase 6 Depot Storekeeper sign-off PIN for Section Stock Offload & Closing */
  storekeeperApprovalPin?: string;
  updatedAt: string;
}

export interface CasesAndOut {
  cases: number;
  outs: number;
  totalUnits: number;
  isNegative: boolean;
}

export interface SkuDayPosition {
  product: Product;
  openingUnits: number;
  restockUnits: number;
  soldPaidUnits: number;
  promoFreeUnits: number;
  bonusUnits: number;
  customerReturnUnits?: number;
  damageReturnUnits: number;
  offloadedUnits?: number;
  netUnits: number;
  openingValueUgx: number;
  restockValueUgx: number;
  currentValueUgx: number;
  activeRestockCount: number;
}

export type ReindexStrategy = 'preserve_cases_out' | 'preserve_total_units';

/* -------------------- Phase 3: Route & Customer Tracking -------------------- */

export type NoSaleReason = 'shop_closed' | 'still_has_stock' | 'no_cash' | 'other';

export type VisitOutcome = 'sale' | 'no_sale';

export type RouteShopStatus = 'sale' | 'no_sale' | 'pending';

export interface Shop {
  id: string;
  name: string;
  contactName: string;
  phone: string;
  zone: string;
  notes: string;
  lat: number | null;
  lng: number | null;
  accuracyMeters?: number;
  routeOrder: number;
  /** Phase 4: Multi-tier pricing & credit risk profile */
  priceTier?: PriceTier;
  creditLimitUgx?: number;
  openingBalanceUgx?: number;
  paymentTermsDays?: number;
  tin?: string;
  createdDayId: string;
  createdAt: string;
  updatedAt: string;
}

export interface ShopVisit {
  id: string;
  dayId: string;
  shopId: string;
  outcome: VisitOutcome;
  noSaleReason?: NoSaleReason;
  note?: string;
  saleId?: string;
  timestamp: string;
}

/* -------------------- Phase 4: Payments, EFRIS & Offline Auto-Sync -------------------- */

export interface PaymentCollection {
  id: string;
  dayId: string;
  receiptNumber: number;
  shopId: string;
  shopName: string;
  amountUgx: number;
  method: 'cash' | 'momo';
  reference?: string;
  note?: string;
  previousBalanceUgx: number;
  updatedBalanceUgx: number;
  voided: boolean;
  voidedAt?: string;
  createdAt: string;
}

export type EfrisStatus = 'pending_upload' | 'fiscalized' | 'exempt';

export interface EfrisReceiptMeta {
  status: EfrisStatus;
  /** Official URA Fiscal Document Number (only populated when issued by real EFRIS API/portal) */
  fdn?: string;
  /** Verification code / local offline tracking token */
  verificationCode: string;
  /** Local invoice reference for tracking until URA sync completes */
  localRef: string;
  qrPayload: string;
  fiscalizedAt?: string;
}

/* -------------------- Phase 5: Field Expenses & Mid-Route Deposits -------------------- */

export type FieldExpenseCategory =
  | 'fuel'
  | 'vehicle_repair'
  | 'meals_airtime'
  | 'loading_offloading'
  | 'misc';

export const FIELD_EXPENSE_CATEGORIES: ReadonlyArray<FieldExpenseCategory> = [
  'fuel',
  'vehicle_repair',
  'meals_airtime',
  'loading_offloading',
  'misc',
];

export type ExpenseApprovalStatus = 'approved' | 'pending_manager';

export interface FieldExpense {
  id: string;
  dayId: string;
  category: FieldExpenseCategory;
  amountUgx: number;
  description: string;
  reference?: string;
  /** Compressed offline JPEG data URL of receipt photo (optional) */
  receiptPhotoDataUrl?: string;
  approvalStatus: ExpenseApprovalStatus;
  autoApproved: boolean;
  approvedBy?: 'auto' | 'supervisor_pin';
  approvedAt?: string;
  voided: boolean;
  voidedAt?: string;
  createdAt: string;
}

export type DepositVerificationStatus = 'pending_verification' | 'verified';

export interface CashDeposit {
  id: string;
  dayId: string;
  channelName: string;
  referenceId: string;
  amountUgx: number;
  timestamp: string;
  verificationStatus: DepositVerificationStatus;
  verifiedAt?: string;
  verifiedBy?: 'supervisor_pin';
  note?: string;
  voided: boolean;
  voidedAt?: string;
  createdAt: string;
}

export type SyncEntityType =
  | 'sale'
  | 'void_sale'
  | 'payment_collection'
  | 'shop'
  | 'visit'
  | 'restock'
  | 'product'
  | 'efris_fiscalize'
  | 'field_expense'
  | 'cash_deposit'
  | 'customer_return'
  | 'section_offload';

/* -------------------- Phase 6: Section Stock Offload & Returns -------------------- */

export const DAMAGE_REASONS = [
  'Leaking',
  'Crushed',
  'Expired',
  'Broken Seal',
  'Spoiled',
  'Other',
] as const;

export type DamageReason = (typeof DAMAGE_REASONS)[number];

export interface SectionOffloadLine {
  productId: string;
  productCode: number;
  productName: string;
  unitsPerCaseSnapshot: number;
  cesPriceSnapshot: number;
  outPriceSnapshot: number;
  openingUnits: number;
  restockUnits: number;
  customerReturnUnits: number;
  soldPaidUnits: number;
  promoBonusUnits: number;
  /** opening + restock + customerReturn - soldPaid - promoBonus */
  expectedOffloadUnits: number;
  /** Physical Good / Resellable units returned to Main Depot sellable stock */
  goodUnits: number;
  /** Physical Damaged / Expired units routed to Quarantine log */
  damagedUnits: number;
  damageReason?: string;
  /** (goodUnits + damagedUnits) - expectedOffloadUnits */
  varianceUnits: number;
  shortageValueUgx: number;
  overageValueUgx: number;
  goodValueUgx: number;
  damagedValueUgx: number;
}

export interface EmptiesReconciliation {
  expectedCrates: number;
  actualCrates: number;
  cratesVariance: number;
  expectedBottles: number;
  actualBottles: number;
  bottlesVariance: number;
}

export interface DamagedStockEntry {
  id: string;
  dayId: string;
  offloadId: string;
  productId: string;
  productCode: number;
  productName: string;
  unitsPerCaseSnapshot: number;
  cesPriceSnapshot: number;
  outPriceSnapshot: number;
  damagedUnits: number;
  valueUgx: number;
  reason: string;
  storekeeperName?: string;
  createdAt: string;
}

export interface SectionOffloadRecord {
  id: string;
  dayId: string;
  slipNumber: number;
  status: 'recorded' | 'closed_reconciled';
  lines: SectionOffloadLine[];
  empties: EmptiesReconciliation;
  totalExpectedUnits: number;
  totalGoodUnits: number;
  totalDamagedUnits: number;
  totalShortageUnits: number;
  totalOverageUnits: number;
  totalGoodValueUgx: number;
  totalDamagedValueUgx: number;
  totalShortageValueUgx: number;
  totalOverageValueUgx: number;
  storekeeperName?: string;
  confirmationChecked?: boolean;
  signatureDataUrl?: string;
  note?: string;
  movementIds: string[];
  createdAt: string;
}

export type SyncItemStatus = 'pending' | 'syncing' | 'synced' | 'conflict' | 'failed';

export interface SyncQueueItem {
  /** Client-generated UUID */
  id: string;
  entityType: SyncEntityType;
  entityId: string;
  action: 'upsert' | 'delete' | 'void' | 'submit';
  payload: unknown;
  clientTimestamp: string;
  status: SyncItemStatus;
  attempts: number;
  lastAttemptAt?: string;
  lastError?: string;
  conflictNote?: string;
  syncedAt?: string;
}

export interface BackupPayload {
  app: 'StockPulse';
  schemaVersion: 1 | 2 | 3 | 4 | 5 | 6;
  exportedAt: string;
  products: Product[];
  days: RouteDay[];
  movements: StockMovement[];
  promotions?: Promotion[];
  sales?: SaleRecord[];
  audits?: DayAuditRecord[];
  shops?: Shop[];
  visits?: ShopVisit[];
  payments?: PaymentCollection[];
  expenses?: FieldExpense[];
  deposits?: CashDeposit[];
  offloads?: SectionOffloadRecord[];
  damagedStockLog?: DamagedStockEntry[];
  syncQueue?: SyncQueueItem[];
  settings: AppSettings;
}
