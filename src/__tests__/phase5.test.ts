import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  approveFieldExpenseWithPin,
  getDb,
  hydrateDatabase,
  importBackupPayload,
  recordCashDeposit,
  recordFieldExpense,
  recordPaymentCollection,
  recordSaleTransaction,
  saveDayAuditCash,
  saveShopRecord,
  setOpeningLoadUnits,
  toggleDepositVerificationWithPin,
  updateSettingsRecord,
} from '../db/stockPulseDb';
import { computeCashReconciliation } from '../domain/audit';
import { buildBackupPayload, validateBackupJson } from '../domain/backup';
import { computeDenominationTotal } from '../domain/expenses';
import { buildDailyRouteReportText } from '../domain/report';
import { computeRouteDaySummary } from '../domain/ledger';
import { computeDailyRouteProgress } from '../domain/route';
import type { Shop } from '../types/domain';

async function clearAllStores() {
  const db = await getDb();
  const tx = db.transaction(
    [
      'products',
      'days',
      'movements',
      'promotions',
      'sales',
      'audits',
      'shops',
      'visits',
      'paymentCollections',
      'expenses',
      'deposits',
      'syncQueue',
      'settings',
    ],
    'readwrite'
  );
  await Promise.all([
    tx.objectStore('products').clear(),
    tx.objectStore('days').clear(),
    tx.objectStore('movements').clear(),
    tx.objectStore('promotions').clear(),
    tx.objectStore('sales').clear(),
    tx.objectStore('audits').clear(),
    tx.objectStore('shops').clear(),
    tx.objectStore('visits').clear(),
    tx.objectStore('paymentCollections').clear(),
    tx.objectStore('expenses').clear(),
    tx.objectStore('deposits').clear(),
    tx.objectStore('syncQueue').clear(),
    tx.objectStore('settings').clear(),
  ]);
  await tx.done;
}

describe('Phase 5 — Daily Balancing & Anti-Fraud Reconciliation Controls', () => {
  beforeEach(async () => {
    await clearAllStores();
  });

  it('computes UGX denomination counter totals accurately', () => {
    expect(
      computeDenominationTotal({
        '50000': 3,
        '20000': 2,
        '10000': 1,
        '5000': 2,
        '500': 4,
        '200': 5,
      })
    ).toBe(213000);
  });

  it('enforces Expense Approval Threshold & excludes unapproved expenses until Supervisor PIN', async () => {
    const state = await hydrateDatabase();
    const dayId = state.settings.activeDayId;
    await updateSettingsRecord({
      expenseApprovalThresholdUgx: 50000,
      supervisorOverrideCode: '4321',
    });

    // Under threshold => auto-approved
    const fuel = await recordFieldExpense({
      dayId,
      category: 'fuel',
      amountUgx: 40000,
      description: 'Fuel top-up',
      reference: 'FUEL-1',
    });
    expect(fuel.expense.approvalStatus).toBe('approved');
    expect(fuel.expense.autoApproved).toBe(true);

    // Over threshold => pending_manager
    const repair = await recordFieldExpense({
      dayId,
      category: 'vehicle_repair',
      amountUgx: 120000,
      description: 'Rear tire replacement',
    });
    expect(repair.expense.approvalStatus).toBe('pending_manager');
    expect(repair.expense.autoApproved).toBe(false);

    // Wrong PIN fails
    const badPin = await approveFieldExpenseWithPin(repair.expense.id, '0000');
    expect(badPin.ok).toBe(false);

    // Reconciliation BEFORE approval only deducts 40,000
    const beforeRecon = computeCashReconciliation([], null, {
      dayExpenses: repair.expenses,
      dayDeposits: [],
    });
    expect(beforeRecon.approvedExpensesUgx).toBe(40000);
    expect(beforeRecon.pendingExpensesUgx).toBe(120000);
    expect(beforeRecon.expectedCashUgx).toBe(-40000);

    // Valid PIN approves
    const goodPin = await approveFieldExpenseWithPin(repair.expense.id, '4321');
    expect(goodPin.ok).toBe(true);
    if (!goodPin.ok) return;
    const afterRecon = computeCashReconciliation([], null, {
      dayExpenses: goodPin.expenses,
      dayDeposits: [],
    });
    expect(afterRecon.approvedExpensesUgx).toBe(160000);
    expect(afterRecon.pendingExpensesUgx).toBe(0);
    expect(afterRecon.expectedCashUgx).toBe(-160000);
  });

  it('keeps Mid-Route Bank Deposits Pending Verification until Supervisor PIN confirms', async () => {
    const state = await hydrateDatabase();
    const dayId = state.settings.activeDayId;
    await updateSettingsRecord({ supervisorOverrideCode: '2026' });

    const dep = await recordCashDeposit({
      dayId,
      channelName: 'Stanbic Bank',
      referenceId: 'SLIP-77821',
      amountUgx: 200000,
    });
    expect(dep.deposit.verificationStatus).toBe('pending_verification');

    const before = computeCashReconciliation([], null, {
      dayDeposits: dep.deposits,
    });
    expect(before.pendingDepositsUgx).toBe(200000);
    expect(before.verifiedDepositsUgx).toBe(0);

    const bad = await toggleDepositVerificationWithPin(dep.deposit.id, 'verified', '9999');
    expect(bad.ok).toBe(false);

    const ok = await toggleDepositVerificationWithPin(dep.deposit.id, 'verified', '2026');
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    const after = computeCashReconciliation([], null, {
      dayDeposits: ok.deposits,
    });
    expect(after.verifiedDepositsUgx).toBe(200000);
    expect(after.pendingDepositsUgx).toBe(0);
  });

  it('blocks discounts exceeding maxDiscountPct without valid Supervisor PIN and computes exact Expected Cash formula + Backup v5 round-trip', async () => {
    const state = await hydrateDatabase();
    const dayId = state.settings.activeDayId;
    const sku = state.products[0];

    await updateSettingsRecord({
      supervisorOverrideCode: '2026',
      maxDiscountPct: 5,
      expenseApprovalThresholdUgx: 50000,
    });
    await setOpeningLoadUnits(dayId, sku, 100);

    const shop: Shop = {
      id: 'shop-p5-1',
      name: 'Kampala Mart',
      contactName: 'Sarah',
      phone: '+256700111222',
      zone: 'Central',
      lat: null,
      lng: null,
      notes: '',
      routeOrder: 1,
      createdDayId: dayId,
      priceTier: 'wholesale',
      creditLimitUgx: 500000,
      paymentTermsDays: 7,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    await saveShopRecord(shop);

    const gross = 100000;
    const disc10 = 10000; // 10% > 5% limit

    // Rejected without PIN
    const blocked = await recordSaleTransaction({
      dayId,
      shopId: shop.id,
      shopNameInput: shop.name,
      paidLines: [
        {
          productId: sku.id,
          productCode: sku.code,
          productName: sku.name,
          unitsPerCaseSnapshot: sku.unitsPerCase,
          cesPriceSnapshot: sku.cesPrice,
          outPriceSnapshot: sku.outPrice,
          paidCases: 1,
          paidOuts: 0,
          paidUnits: 12,
          grossLineValueUgx: gross,
          discountPct: 10,
          discountUgx: disc10,
          lineValueUgx: gross - disc10,
        },
      ],
      promoBonusLines: [],
      manualBonusLines: [],
      grossSalesValueUgx: gross,
      totalDiscountUgx: disc10,
      orderDiscountPct: 10,
      payment: {
        method: 'split',
        cashAmount: 50000,
        momoAmount: 20000,
        creditAmount: 20000,
      },
    });
    expect(blocked.ok).toBe(false);

    // Approved with Supervisor PIN
    const allowed = await recordSaleTransaction({
      dayId,
      shopId: shop.id,
      shopNameInput: shop.name,
      paidLines: [
        {
          productId: sku.id,
          productCode: sku.code,
          productName: sku.name,
          unitsPerCaseSnapshot: sku.unitsPerCase,
          cesPriceSnapshot: sku.cesPrice,
          outPriceSnapshot: sku.outPrice,
          paidCases: 1,
          paidOuts: 0,
          paidUnits: 12,
          grossLineValueUgx: gross,
          discountPct: 10,
          discountUgx: disc10,
          lineValueUgx: gross - disc10,
        },
      ],
      promoBonusLines: [],
      manualBonusLines: [],
      grossSalesValueUgx: gross,
      totalDiscountUgx: disc10,
      orderDiscountPct: 10,
      discountOverrideCode: '2026',
      payment: {
        method: 'split',
        cashAmount: 50000,
        momoAmount: 20000,
        creditAmount: 20000,
      },
    });
    expect(allowed.ok).toBe(true);
    if (!allowed.ok) return;

    // Old debt collected today: 30,000 cash + 10,000 momo
    const pmCash = await recordPaymentCollection({
      dayId,
      shop,
      amountUgx: 30000,
      method: 'cash',
    });
    const pmMomo = await recordPaymentCollection({
      dayId,
      shop,
      amountUgx: 10000,
      method: 'momo',
    });

    // Approved fuel expense: 15,000
    const exp = await recordFieldExpense({
      dayId,
      category: 'fuel',
      amountUgx: 15000,
      description: 'Petrol',
    });

    // Verified bank deposit: 25,000
    const dep = await recordCashDeposit({
      dayId,
      channelName: 'Depot Safe',
      referenceId: 'DEP-01',
      amountUgx: 25000,
    });
    const verified = await toggleDepositVerificationWithPin(dep.deposit.id, 'verified', '2026');
    expect(verified.ok).toBe(true);
    if (!verified.ok) return;

    // Actual physical cash counted = 40,000
    const audits = await saveDayAuditCash(dayId, 40000, { '20000': 2 });
    const dayAudit = audits.find((a) => a.dayId === dayId) ?? null;

    // Expected Cash = (50,000 cash sales + 30,000 cash debt collected) - 25,000 verified deposit - 15,000 approved expense = 40,000
    const recon = computeCashReconciliation([allowed.sale], dayAudit, {
      dayPayments: [pmCash.payment, pmMomo.payment],
      dayExpenses: exp.expenses,
      dayDeposits: verified.deposits,
      maxDiscountPct: 5,
    });

    expect(recon.grossSalesValueUgx).toBe(100000);
    expect(recon.totalDiscountsUgx).toBe(10000);
    expect(recon.netCollectibleSalesUgx).toBe(90000);
    expect(recon.cashSalesUgx).toBe(50000);
    expect(recon.totalMomoUgx).toBe(20000);
    expect(recon.totalCreditUgx).toBe(20000);
    expect(recon.debtCollectedCashUgx).toBe(30000);
    expect(recon.debtCollectedMomoUgx).toBe(10000);
    expect(recon.verifiedDepositsUgx).toBe(25000);
    expect(recon.approvedExpensesUgx).toBe(15000);
    expect(recon.expectedCashUgx).toBe(40000);
    expect(recon.cashVarianceUgx).toBe(0);
    expect(recon.overLimitDiscountCount).toBe(1);
    expect(recon.discountsAudit[0].overrideUsed).toBe(true);

    // Report includes Phase 5 lines
    const hydrated = await hydrateDatabase();
    const summary = computeRouteDaySummary(hydrated.products, hydrated.movements);
    const report = buildDailyRouteReportText({
      day: hydrated.days[0],
      settings: hydrated.settings,
      summary,
      cash: recon,
      stockAudit: {
        rows: [],
        countedSkuCount: 0,
        matchedSkuCount: 0,
        shortageSkuCount: 0,
        overageSkuCount: 0,
        totalShortageValueUgx: 0,
        totalOverageValueUgx: 0,
        netVarianceValueUgx: 0,
      },
      routeProgress: computeDailyRouteProgress(hydrated.shops, hydrated.visits, hydrated.sales, dayId),
    });
    expect(report).toContain('Gross Sales Value: UGX 100,000');
    expect(report).toContain('Total Discounts Given: -UGX 10,000');
    expect(report).toContain('Old Debt Collected Today: UGX 40,000');
    expect(report).toContain('Bank/Depot Deposits: Verified -UGX 25,000');
    expect(report).toContain('Field Expenses: Approved -UGX 15,000');
    expect(report).toContain('Expected Cash in Hand: UGX 40,000');

    // Backup v5 round-trip preserves expenses & deposits
    const backup = buildBackupPayload(
      hydrated.products,
      hydrated.days,
      hydrated.movements,
      hydrated.settings,
      {
        sales: hydrated.sales,
        audits: hydrated.audits,
        shops: hydrated.shops,
        payments: hydrated.payments,
        expenses: hydrated.expenses,
        deposits: hydrated.deposits,
        syncQueue: hydrated.syncQueue,
      }
    );
    expect(backup.schemaVersion).toBe(5);
    const validated = validateBackupJson(JSON.stringify(backup));
    expect(validated.ok).toBe(true);
    if (!validated.ok) return;

    await clearAllStores();
    const restored = await importBackupPayload(validated.data);
    expect(restored.expenses).toHaveLength(1);
    expect(restored.deposits).toHaveLength(1);
    expect(restored.settings.expenseApprovalThresholdUgx).toBe(50000);
    expect(restored.settings.maxDiscountPct).toBe(5);
  });
});
