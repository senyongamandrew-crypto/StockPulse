import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import type { CashReconciliationSummary, StockAuditSummary } from '../domain/audit';
import {
  buildDailyBalancingDataset,
  buildSalesReportDataset,
  buildSectionOffloadDataset,
  buildXlsxBytes,
  DAILY_BALANCING_HEADERS,
  EXPENSES_DEPOSITS_LOG_HEADERS,
  SECTION_OFFLOAD_HEADERS,
  splitCasesUnits,
  toCsvString,
  toTsvString,
} from '../domain/spreadsheetExport';
import type {
  AppSettings,
  CashDeposit,
  FieldExpense,
  SaleRecord,
  SectionOffloadRecord,
} from '../types/domain';

const TEST_SETTINGS: AppSettings = {
  id: 'primary',
  activeDayId: '2026-12-21',
  depotName: 'Kampala Central Depot',
  routeLabel: 'Nakawa North',
  salesmanName: 'Peter Okello',
  companyTin: '',
  vatEnabled: false,
  vatRatePct: 18,
  supervisorOverrideCode: '2026',
  expenseApprovalThresholdUgx: 50000,
  maxDiscountPct: 5,
  printerPaperWidth: '58mm',
  syncEndpointUrl: '',
  googleMapsApiKey: '',
  catalogVersion: 1,
  updatedAt: '2026-12-21T10:00:00.000Z',
};

describe('Structured Spreadsheet Exports (.xlsx / .csv / TSV)', () => {
  it('splits positive and signed negative units into clean numeric (cases, loose units)', () => {
    expect(splitCasesUnits(27, 12)).toEqual({ cases: 2, units: 3 });
    expect(splitCasesUnits(-15, 12)).toEqual({ cases: -1, units: -3 });
    expect(splitCasesUnits(0, 12)).toEqual({ cases: 0, units: 0 });
  });

  it('generates Section Offload .xlsx with exact 17 columns, numeric cells, and Summary & Empties sheet', () => {
    const offload: SectionOffloadRecord = {
      id: 'off-1',
      dayId: '2026-12-21',
      slipNumber: 1,
      status: 'recorded',
      lines: [
        {
          productId: 'sku-04',
          productCode: 4,
          productName: 'Rock boom, 500ml',
          unitsPerCaseSnapshot: 12,
          cesPriceSnapshot: 24000,
          outPriceSnapshot: 2000,
          openingUnits: 120,
          restockUnits: 24,
          customerReturnUnits: 12,
          soldPaidUnits: 72,
          promoBonusUnits: 12,
          expectedOffloadUnits: 72, // 6 cases
          goodUnits: 51, // 4 cases, 3 units
          damagedUnits: 12, // 1 case, 0 units
          damageReason: 'Leaking',
          varianceUnits: -9, // 0 cases, -9 units short
          shortageValueUgx: 18000,
          overageValueUgx: 0,
          goodValueUgx: 102000,
          damagedValueUgx: 24000,
        },
      ],
      empties: {
        expectedCrates: 10,
        actualCrates: 9,
        cratesVariance: -1,
        expectedBottles: 24,
        actualBottles: 22,
        bottlesVariance: -2,
      },
      totalExpectedUnits: 72,
      totalGoodUnits: 51,
      totalDamagedUnits: 12,
      totalShortageUnits: 9,
      totalOverageUnits: 0,
      totalGoodValueUgx: 102000,
      totalDamagedValueUgx: 24000,
      totalShortageValueUgx: 18000,
      totalOverageValueUgx: 0,
      note: 'Bay 2 offload',
      movementIds: [],
      createdAt: '2026-12-21T14:35:00.000Z',
    };

    const dataset = buildSectionOffloadDataset(offload, TEST_SETTINGS);
    expect(dataset.sheets.map((s) => s.name)).toEqual(['Section Offload', 'Summary & Empties']);
    expect(dataset.sheets[0].headers).toEqual(SECTION_OFFLOAD_HEADERS);
    expect(dataset.sheets[0].headers).toHaveLength(17);

    // Parse actual generated .xlsx binary back with SheetJS to guarantee numeric cell types
    const bytes = buildXlsxBytes(dataset.sheets);
    const wb = XLSX.read(bytes, { type: 'array' });
    expect(wb.SheetNames).toEqual(['Section Offload', 'Summary & Empties']);

    const mainSheet = wb.Sheets['Section Offload'];
    // Row 2 cells: Item Code (F2=4), Exp Ces (H2=6), Good Ces (J2=4), Good Units (K2=3),
    // Dmg Ces (L2=1), Var Units (O2=-9), Status (P2='Shortage'), Shortage Value (Q2=18000)
    expect(mainSheet['F2']).toMatchObject({ t: 'n', v: 4 });
    expect(mainSheet['H2']).toMatchObject({ t: 'n', v: 6 });
    expect(mainSheet['J2']).toMatchObject({ t: 'n', v: 4 });
    expect(mainSheet['K2']).toMatchObject({ t: 'n', v: 3 });
    expect(mainSheet['L2']).toMatchObject({ t: 'n', v: 1 });
    expect(mainSheet['O2']).toMatchObject({ t: 'n', v: -9 });
    expect(mainSheet['P2']).toMatchObject({ t: 's', v: 'Shortage' });
    expect(mainSheet['Q2']).toMatchObject({ t: 'n', v: 18000 });

    // Confirm Summary & Empties sheet preserves numeric values for Good/Damaged/Shortage/Empties
    const summaryRows = XLSX.utils.sheet_to_json<Array<string | number>>(
      wb.Sheets['Summary & Empties'],
      { header: 1 }
    );
    expect(summaryRows.some((r) => r[0] === 'Good Returned Value' && r[1] === 102000)).toBe(true);
    expect(summaryRows.some((r) => r[0] === 'Damaged Value' && r[1] === 24000)).toBe(true);
    expect(summaryRows.some((r) => r[0] === 'Total Shortage Value' && r[1] === 18000)).toBe(true);
    expect(
      summaryRows.some((r) => r[0] === 'Empty Crates' && r[1] === 10 && r[2] === 9 && r[3] === -1)
    ).toBe(true);
    expect(
      summaryRows.some(
        (r) => r[0] === 'Returnable Bottles' && r[1] === 24 && r[2] === 22 && r[3] === -2
      )
    ).toBe(true);

    // CSV quotes commas safely & keeps numbers unquoted
    const csv = toCsvString(dataset.sheets[0].headers, dataset.sheets[0].rows);
    expect(csv).toContain('"Rock boom, 500ml"');
    expect(csv).toContain(',18000');
    expect(csv).not.toContain('UGX 18,000');

    // TSV produces tab-separated rows ready for Google Sheets paste
    const tsv = toTsvString(dataset.sheets[0].headers, dataset.sheets[0].rows);
    const tsvLines = tsv.split('\n');
    expect(tsvLines[0].split('\t')).toEqual(SECTION_OFFLOAD_HEADERS);
    expect(tsvLines[1].split('\t')[16]).toBe('18000');
  });

  it('generates Daily Cash Balancing .xlsx with Reconciliation Summary and Expenses & Deposits Log sheets', () => {
    const cash: CashReconciliationSummary = {
      activeSaleCount: 4,
      voidedSaleCount: 0,
      grossSalesValueUgx: 500000,
      totalDiscountsUgx: 20000,
      grossPaidSalesUgx: 480000,
      netCollectibleSalesUgx: 480000,
      cashSalesUgx: 300000,
      totalMomoUgx: 100000,
      totalCreditUgx: 80000,
      debtCollectedCashUgx: 50000,
      debtCollectedMomoUgx: 0,
      totalDebtCollectedUgx: 50000,
      verifiedDepositsUgx: 150000,
      pendingDepositsUgx: 0,
      approvedExpensesUgx: 30000,
      pendingExpensesUgx: 0,
      expectedCashUgx: 170000,
      actualCashUgx: 165000,
      cashVarianceUgx: -5000,
      creditShops: [],
      discountsAudit: [],
      overLimitDiscountCount: 0,
      totalPromoBonusValueUgx: 0,
      totalManualBonusValueUgx: 0,
      totalBonusValueUgx: 0,
    };

    const expenses: FieldExpense[] = [
      {
        id: 'exp-1',
        dayId: '2026-12-21',
        category: 'fuel',
        amountUgx: 30000,
        description: 'Diesel top-up\nShell',
        reference: 'REC-88',
        approvalStatus: 'approved',
        autoApproved: true,
        voided: false,
        createdAt: '2026-12-21T09:00:00.000Z',
      },
    ];
    const deposits: CashDeposit[] = [
      {
        id: 'dep-1',
        dayId: '2026-12-21',
        channelName: 'Stanbic Bank',
        referenceId: 'TXN-991',
        amountUgx: 150000,
        timestamp: '2026-12-21T12:00:00.000Z',
        verificationStatus: 'verified',
        note: 'Midday drop',
        voided: false,
        createdAt: '2026-12-21T12:00:00.000Z',
      },
    ];
    const stockAudit: StockAuditSummary = {
      rows: [],
      countedSkuCount: 0,
      matchedSkuCount: 0,
      shortageSkuCount: 0,
      overageSkuCount: 0,
      totalShortageValueUgx: 0,
      totalOverageValueUgx: 0,
      netVarianceValueUgx: 0,
    };

    const dataset = buildDailyBalancingDataset({
      dayId: '2026-12-21',
      settings: TEST_SETTINGS,
      cash,
      dayExpenses: expenses,
      dayDeposits: deposits,
      stockAudit,
    });

    expect(dataset.sheets[0].name).toBe('Reconciliation Summary');
    expect(dataset.sheets[0].headers).toEqual(DAILY_BALANCING_HEADERS);
    expect(dataset.sheets[1].name).toBe('Field Expenses & Deposits Log');
    expect(dataset.sheets[1].headers).toEqual(EXPENSES_DEPOSITS_LOG_HEADERS);

    const wb = XLSX.read(buildXlsxBytes(dataset.sheets), { type: 'array' });
    const recSheet = wb.Sheets['Reconciliation Summary'];
    expect(recSheet['C2']).toMatchObject({ t: 'n', v: 500000 }); // Gross Sales
    expect(recSheet['L2']).toMatchObject({ t: 'n', v: 170000 }); // Expected Cash
    expect(recSheet['M2']).toMatchObject({ t: 'n', v: 165000 }); // Actual Cash
    expect(recSheet['N2']).toMatchObject({ t: 'n', v: -5000 }); // Variance

    const logSheet = wb.Sheets['Field Expenses & Deposits Log'];
    expect(logSheet['A2']).toMatchObject({ t: 's', v: 'Expense' });
    expect(logSheet['F2']).toMatchObject({ t: 'n', v: 30000 });
    expect(logSheet['A3']).toMatchObject({ t: 's', v: 'Deposit' });
    expect(logSheet['F3']).toMatchObject({ t: 'n', v: 150000 });

    // Embedded newline inside description is flattened in TSV so pasting preserves exact rows
    const logTsv = toTsvString(dataset.sheets[1].headers, dataset.sheets[1].rows);
    expect(logTsv.split('\n')).toHaveLength(3);
    expect(logTsv).toContain('Diesel top-up Shell');
  });

  it('generates structured Sales Report with separate Sales Report and Line Items sheets', () => {
    const sales: SaleRecord[] = [
      {
        id: 'sale-1',
        dayId: '2026-12-21',
        receiptNumber: 1,
        shopName: 'Kato Wholesalers',
        isWalkIn: false,
        paidLines: [
          {
            productId: 'sku-04',
            productCode: 4,
            productName: 'Rock boom 500ml',
            unitsPerCaseSnapshot: 12,
            cesPriceSnapshot: 24000,
            outPriceSnapshot: 2000,
            paidCases: 2,
            paidOuts: 3,
            paidUnits: 27,
            lineValueUgx: 54000,
          },
        ],
        promoBonusLines: [],
        manualBonusLines: [],
        totalPromoValueUgx: 0,
        totalManualBonusValueUgx: 0,
        totalBonusValueUgx: 0,
        totalBillUgx: 54000,
        movementIds: [],
        payment: {
          method: 'cash',
          cashAmount: 54000,
          momoAmount: 0,
          creditAmount: 0,
        },
        voided: false,
        createdAt: '2026-12-21T11:00:00.000Z',
      },
    ];

    const dataset = buildSalesReportDataset({
      dayId: '2026-12-21',
      sales,
      settings: TEST_SETTINGS,
    });
    const wb = XLSX.read(buildXlsxBytes(dataset.sheets), { type: 'array' });
    expect(wb.SheetNames).toEqual(['Sales Report', 'Line Items']);
    expect(wb.Sheets['Sales Report']['H2']).toMatchObject({ t: 'n', v: 54000 });
    expect(wb.Sheets['Line Items']['G2']).toMatchObject({ t: 'n', v: 2 });
    expect(wb.Sheets['Line Items']['H2']).toMatchObject({ t: 'n', v: 3 });
  });
});
