import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  Branch,
  Customer,
  Expense,
  InstallmentAgreement,
  InstallmentPaymentRecord,
  Product,
  Purchase,
  Sale,
} from '../src/types';
import { computeDashboardDueSummary } from '../src/utils/dueManagementUtils';
import {
  computeDashboardMetrics,
  computeInstallmentDashboardStats,
  getLocalDateKey,
} from '../src/utils/dashboardMetrics';
import { FeedbackStore } from '../src/utils/feedbackStore';
import { formatDhakaClock } from '../src/utils/clockUtils';
import { lookupProductByScannedCode } from '../src/utils/scannerLookup';

const TODAY_ISO = '2026-12-03';

function makeCustomer(id: string, name: string): Customer {
  return {
    id,
    name,
    mobile: '01700000000',
    customerType: 'retail',
    openingDue: 0,
    currentDue: 0,
    creditLimit: 50000,
    totalPurchase: 0,
    totalPaid: 0,
    createdAt: '2026-11-01T00:00:00.000Z',
  };
}

function makeCreditSale(overrides: Partial<Sale> = {}): Sale {
  return {
    id: overrides.id || 'sale_1',
    invoiceNumber: overrides.invoiceNumber || 'INV-1001',
    date: overrides.date || '2026-11-25T10:00:00.000Z',
    customerId: overrides.customerId || 'cust_1',
    customerName: overrides.customerName || 'Rahim Mia',
    items: [],
    subtotal: 1500,
    discount: 0,
    vatTaxRate: 0,
    vatTaxAmount: 0,
    total: 1500,
    paid: 500,
    due: 1000,
    paymentMethod: 'due',
    payments: [],
    servedBy: 'Admin',
    branchId: 'br_main',
    status: 'partial',
    dueDate: TODAY_ISO,
    ...overrides,
  };
}

function makeAgreement(overrides: Partial<InstallmentAgreement> = {}): InstallmentAgreement {
  return {
    id: overrides.id || 'agr_1',
    businessId: 'biz_1',
    branchId: 'br_main',
    agreementCode: overrides.agreementCode || 'INS-0001',
    customerId: overrides.customerId || 'cust_1',
    customerName: overrides.customerName || 'Rahim Mia',
    customerMobile: '01700000000',
    saleId: overrides.saleId,
    items: [],
    totalPurchaseAmount: 12000,
    downPayment: 3000,
    installmentBalance: 9000,
    durationMonths: 3,
    monthlyInstallment: 3000,
    firstDueDate: '2026-11-20',
    agreementDate: '2026-11-15',
    totalPaidAmount: 6000,
    installmentsPaid: 3000,
    remainingDue: 6000,
    overdueAmount: 3000,
    status: 'partial',
    schedule: [
      {
        installmentNumber: 1,
        labelEn: '1st Installment',
        labelBn: '১ম কিস্তি',
        dueDate: '2026-11-20',
        amount: 3000,
        paidAmount: 3000,
        status: 'paid',
      },
      {
        installmentNumber: 2,
        labelEn: '2nd Installment',
        labelBn: '২য় কিস্তি',
        dueDate: '2026-11-30',
        amount: 3000,
        paidAmount: 0,
        status: 'overdue',
      },
      {
        installmentNumber: 3,
        labelEn: '3rd Installment',
        labelBn: '৩য় কিস্তি',
        dueDate: TODAY_ISO,
        amount: 3000,
        paidAmount: 500,
        status: 'partial',
      },
    ],
    createdAt: '2026-11-15T09:00:00.000Z',
    updatedAt: '2026-11-15T09:00:00.000Z',
    ...overrides,
  };
}

function makePayment(overrides: Partial<InstallmentPaymentRecord> = {}): InstallmentPaymentRecord {
  return {
    id: overrides.id || 'pay_1',
    businessId: 'biz_1',
    agreementId: overrides.agreementId || 'agr_1',
    agreementCode: 'INS-0001',
    customerId: 'cust_1',
    customerName: 'Rahim Mia',
    paymentDate: TODAY_ISO,
    amount: 2000,
    paymentMethod: 'cash',
    accountId: 'acc_cash',
    receiptNumber: 'RCP-001',
    collectedBy: 'Admin',
    status: 'posted',
    createdAt: `${TODAY_ISO}T11:00:00.000Z`,
    ...overrides,
  };
}

function makeProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: overrides.id || 'prod_1',
    name: overrides.name || 'Cotton Panjabi',
    code: overrides.code || 'SKU-PNJ-01',
    barcode: overrides.barcode || '894000123456',
    category: 'Apparel',
    purchasePrice: 800,
    salePrice: 1450,
    currentStock: 10,
    minStockAlert: 2,
    unit: 'pcs',
    isActive: true,
    createdAt: '2026-11-01T00:00:00.000Z',
    updatedAt: '2026-11-01T00:00:00.000Z',
    ...overrides,
  };
}

function runTests() {
  // 1. Dashboard Due Summary: accurate Today Due + Overdue + Upcoming without double-counting linked installment sales
  {
    const customers = [makeCustomer('cust_1', 'Rahim Mia'), makeCustomer('cust_2', 'Karim Uddin')];
    const sales: Sale[] = [
      // Standard overdue credit sale (due 1000)
      makeCreditSale({
        id: 'sale_overdue',
        invoiceNumber: 'INV-001',
        customerId: 'cust_1',
        due: 1000,
        dueDate: '2026-12-01',
      }),
      // Standard today due credit sale (due 700)
      makeCreditSale({
        id: 'sale_today',
        invoiceNumber: 'INV-002',
        customerId: 'cust_2',
        due: 700,
        dueDate: TODAY_ISO,
      }),
      // Installment-linked sale that MUST NOT be double-counted alongside agr_1
      makeCreditSale({
        id: 'sale_linked_agr',
        invoiceNumber: 'INV-003',
        customerId: 'cust_1',
        due: 6000,
        dueDate: '2026-11-30',
      }),
    ];

    const agr1 = makeAgreement({
      id: 'agr_1',
      saleId: 'sale_linked_agr',
      remainingDue: 5500, // 3000 unpaid on 2026-11-30 + (3000 - 500 = 2500) unpaid on TODAY_ISO
    });

    const summary = computeDashboardDueSummary({
      sales,
      installmentAgreements: [agr1],
      customers,
      todayIso: TODAY_ISO,
    });

    // Credit sales: overdue 1000 + today 700 = 1700
    // Installment schedule rows: overdue row 3000 + today partial row (3000 - 500 = 2500) = 5500
    assert.equal(summary.totalReceivable, 7200, 'Must combine credit sales + active installment remaining without double-counting sale_linked_agr');
    assert.equal(summary.totalOverdue, 4000, 'Overdue must equal 1000 (credit) + 3000 (overdue installment row)');
    assert.equal(summary.todaysDue, 3200, 'Today Due must equal 700 (credit) + 2500 (today installment partial unpaid)');
    assert.equal(summary.overdueInstallmentCount, 1);
    assert.equal(summary.todayInstallmentCount, 1);
    assert.equal(summary.overdueInstallmentsAmount, 3000);
    assert.equal(summary.todaysInstallmentsDueAmount, 2500);
  }

  // 2. Installment Dashboard KPIs across Today / 7d / 30d / All Time ranges
  {
    const now = new Date('2026-12-03T12:00:00.000Z');
    const agreements: InstallmentAgreement[] = [
      makeAgreement({
        id: 'agr_today',
        agreementDate: '2026-12-03',
        createdAt: '2026-12-03T08:00:00.000Z',
        totalPurchaseAmount: 10000,
        downPayment: 2500,
        remainingDue: 7500,
        status: 'partial',
      }),
      makeAgreement({
        id: 'agr_5d_ago',
        agreementDate: '2026-11-29',
        createdAt: '2026-11-29T08:00:00.000Z',
        totalPurchaseAmount: 20000,
        downPayment: 5000,
        remainingDue: 10000,
        status: 'partial',
      }),
      makeAgreement({
        id: 'agr_20d_ago',
        agreementDate: '2026-11-15',
        createdAt: '2026-11-15T08:00:00.000Z',
        totalPurchaseAmount: 15000,
        downPayment: 3000,
        remainingDue: 0,
        status: 'paid',
      }),
    ];

    const payments: InstallmentPaymentRecord[] = [
      makePayment({ id: 'p_today', agreementId: 'agr_today', paymentDate: '2026-12-03', amount: 1500, status: 'posted' }),
      makePayment({ id: 'p_reversed', agreementId: 'agr_today', paymentDate: '2026-12-03', amount: 9999, status: 'reversed' }),
      makePayment({ id: 'p_5d', agreementId: 'agr_5d_ago', paymentDate: '2026-11-29', amount: 5000, status: 'posted' }),
    ];

    const todayStats = computeInstallmentDashboardStats({ agreements, payments, range: 'today', now });
    assert.equal(todayStats.installmentSalesTotal, 10000);
    assert.equal(todayStats.installmentAgreementCount, 1);
    assert.equal(todayStats.downPaymentsCollected, 2500);
    assert.equal(todayStats.installmentPaymentsCollected, 1500, 'Reversed payment must be excluded');
    assert.equal(todayStats.installmentCollectedTotal, 4000);
    assert.equal(todayStats.remainingInstallmentBalance, 17500);
    assert.equal(todayStats.activeAgreementsCount, 2);

    const weekStats = computeInstallmentDashboardStats({ agreements, payments, range: '7d', now });
    assert.equal(weekStats.installmentSalesTotal, 30000);
    assert.equal(weekStats.installmentAgreementCount, 2);
    assert.equal(weekStats.installmentCollectedTotal, 2500 + 5000 + 1500 + 5000);

    const allStats = computeInstallmentDashboardStats({ agreements, payments, range: 'all', now });
    assert.equal(allStats.installmentSalesTotal, 45000);
    assert.equal(allStats.installmentAgreementCount, 3);
    assert.equal(allStats.remainingInstallmentBalance, 17500);
  }

  // 3. FeedbackStore duplicate cooldown suppression & auto-dismiss durations
  {
    const store = new FeedbackStore();
    const id1 = store.showInfo('Added to cart', 'Item scanned');
    const id2 = store.showInfo('Added to cart', 'Item scanned');
    assert.equal(id1, id2, 'Duplicate notification within cooldown window must reuse active toast ID');
    assert.equal(store.getItems().length, 1, 'Toast stack must not duplicate rapid identical messages');
    assert.equal(store.getItems()[0].durationMs, 3200);

    const idErr = store.showError('Stock insufficient', 'Only 2 left');
    assert.notEqual(idErr, id1);
    const errItem = store.getItems().find(i => i.id === idErr);
    assert.equal(errItem?.durationMs, 6200);
    store.clearAll();
  }

  // 4. Live Bangladesh Date & Time (Asia/Dhaka) 12h vs 24h formatting
  {
    // 2026-12-03T09:15:30Z => 15:15:30 in Asia/Dhaka (UTC+6)
    const sampleUtc = new Date('2026-12-03T09:15:30.000Z');
    const snap12 = formatDhakaClock(sampleUtc, '12h');
    const snap24 = formatDhakaClock(sampleUtc, '24h');

    assert.equal(snap12.isoDateDhaka, '2026-12-03');
    assert.ok(/03:15:30\s*PM/i.test(snap12.timeLabel), `Expected 03:15:30 PM, got ${snap12.timeLabel}`);
    assert.ok(snap12.dateLabel.includes('2026') && snap12.dateLabel.includes('December'));
    assert.ok(/^15:15:30$/.test(snap24.timeLabel), `Expected 15:15:30, got ${snap24.timeLabel}`);
  }

  // 5. Barcode / QR / SKU lookup for Add-to-Sales scanner flow
  {
    const variantProduct = makeProduct({
      id: 'prod_var',
      name: 'Denim Shirt',
      code: 'DENIM-01',
      barcode: '894999000100',
      hasVariants: true,
      variants: [
        {
          id: 'var_m',
          sku: 'DENIM-01-M',
          barcode: '894999000101',
          size: 'M',
          color: 'Blue',
          stock: 5,
          status: 'active',
        },
        {
          id: 'var_l',
          sku: 'DENIM-01-L',
          barcode: '894999000102',
          size: 'L',
          color: 'Black',
          stock: 0,
          status: 'active',
        },
      ],
    });
    const simpleProduct = makeProduct({
      id: 'prod_simple',
      name: 'Leather Belt',
      code: 'BELT-01',
      barcode: '894888000200',
      currentStock: 8,
    });

    const m1 = lookupProductByScannedCode('894888000200', [variantProduct, simpleProduct]);
    assert.equal(m1.found, true);
    assert.equal(m1.product?.id, 'prod_simple');
    assert.equal(m1.matchType, 'product_barcode');
    assert.equal(m1.requiresVariantSelection, false);

    const m2 = lookupProductByScannedCode('894999000101', [variantProduct, simpleProduct]);
    assert.equal(m2.found, true);
    assert.equal(m2.matchType, 'variant_barcode');
    assert.equal(m2.variant?.id, 'var_m');

    const m3 = lookupProductByScannedCode('DENIM-01', [variantProduct, simpleProduct]);
    assert.equal(m3.found, true);
    assert.equal(m3.matchType, 'product_sku');
    assert.equal(m3.requiresVariantSelection, true);

    const m4 = lookupProductByScannedCode('NON-EXISTENT', [variantProduct, simpleProduct]);
    assert.equal(m4.found, false);
    assert.equal(m4.matchType, 'none');
  }

  // 6. Routine success/info suppression & loading dismissal while preserving errors/warnings
  {
    const quietStore = new FeedbackStore({
      suppressRoutineSuccess: true,
      suppressRoutineInfo: true,
    });

    // Routine success & info popups should be suppressed
    quietStore.showSuccess('Sale Completed!', 'INV-9999');
    quietStore.showInfo('Data refreshed cleanly', 'All records refreshed cleanly.');
    assert.equal(quietStore.getItems().length, 0, 'Routine success and info toasts must be suppressed');

    // Sticky loading toast with same id must be dismissed cleanly when suppressed success completes
    quietStore.showLoading('Refreshing...', 'Please wait', 'sync_refresh');
    assert.equal(quietStore.getItems().length, 1);
    quietStore.showSuccess('All records refreshed cleanly.', undefined, 'sync_refresh');
    assert.equal(quietStore.getItems().length, 0, 'Suppressed success with matching id must dismiss prior loading toast');

    // Essential alerts, warnings, and errors must still be displayed
    quietStore.showWarning('Low stock warning', 'Only 1 unit left');
    quietStore.showError('Database Error', 'Failed to sync transaction');
    quietStore.notify({ tone: 'success', title: 'Critical backup finished', essential: true });
    assert.equal(quietStore.getItems().length, 3, 'Warnings, errors, and essential notices must remain active');
    quietStore.clearAll();
  }

  // 7. Header cleanup check: Time & Date clock removed cleanly
  {
    const headerPath = path.resolve(process.cwd(), 'src/components/layout/Header.tsx');
    const headerSource = fs.readFileSync(headerPath, 'utf8');
    assert.equal(headerSource.includes('DhakaClock'), false, 'Header.tsx must not import or render DhakaClock');
    assert.equal(headerSource.includes('dhaka-live-clock'), false, 'Header.tsx must not render dhaka-live-clock');
  }

  // 8. Unified Dashboard: Branch isolation, voided sale exclusion & YYYY-MM-DD local calendar matching
  {
    const branches: Branch[] = [
      { id: 'br_main', name: 'Main Branch', location: 'Dhaka', mobile: '01711111111', isMain: true },
      { id: 'br_2', name: 'Chattogram Branch', location: 'CTG', mobile: '01822222222', isMain: false },
    ];

    const localEarly = new Date('2026-12-03T00:30:00+06:00');
    const localLate = new Date('2026-12-03T23:30:00+06:00');
    const localIsoToday = localEarly.toISOString();

    assert.equal(getLocalDateKey('2026-12-03'), '2026-12-03', 'Calendar YYYY-MM-DD must stay exact in Asia/Dhaka space');
    assert.equal(getLocalDateKey(localEarly), '2026-12-03');
    assert.equal(getLocalDateKey(localLate), '2026-12-03');

    const branchSales: Sale[] = [
      makeCreditSale({ id: 'sale_main_1', branchId: 'br_main', total: 5000, paid: 5000, due: 0, date: localIsoToday, status: 'paid' }),
      makeCreditSale({ id: 'sale_legacy_unassigned', branchId: undefined, total: 2000, paid: 2000, due: 0, date: localIsoToday, status: 'paid' }),
      makeCreditSale({ id: 'sale_b2_1', branchId: 'br_2', total: 3500, paid: 3500, due: 0, date: localIsoToday, status: 'paid' }),
      makeCreditSale({ id: 'sale_voided_inst', branchId: 'br_main', total: 9000, paid: 1000, due: 8000, date: localIsoToday, status: 'voided' }),
      makeCreditSale({ id: 'sale_returned_inst', branchId: 'br_2', total: 4000, paid: 1000, due: 3000, date: localIsoToday, status: 'returned' }),
    ];

    const branchPurchases: Purchase[] = [
      {
        id: 'pur_main',
        invoiceNumber: 'PUR-1',
        date: localIsoToday,
        supplierId: 'sup_1',
        supplierName: 'Sup A',
        items: [],
        subtotal: 2500,
        discount: 0,
        transportCost: 0,
        otherCost: 0,
        total: 2500,
        paid: 2500,
        due: 0,
        paymentMethod: 'cash',
        branchId: 'br_main',
      },
      {
        id: 'pur_b2',
        invoiceNumber: 'PUR-2',
        date: localIsoToday,
        supplierId: 'sup_1',
        supplierName: 'Sup A',
        items: [],
        subtotal: 1200,
        discount: 0,
        transportCost: 0,
        otherCost: 0,
        total: 1200,
        paid: 1200,
        due: 0,
        paymentMethod: 'cash',
        branchId: 'br_2',
      },
    ];

    const branchExpenses: Expense[] = [
      { id: 'exp_main', date: '2026-12-03', category: 'Rent', note: 'Main rent', amount: 400, paymentMethod: 'cash', accountId: 'acc_cash', branchId: 'br_main' },
      { id: 'exp_legacy', date: '2026-12-03', category: 'Misc', note: 'Legacy', amount: 100, paymentMethod: 'cash', accountId: 'acc_cash' },
      { id: 'exp_b2', date: '2026-12-03', category: 'Utility', note: 'B2 util', amount: 250, paymentMethod: 'cash', accountId: 'acc_cash', branchId: 'br_2' },
    ];

    const productsList: Product[] = [
      makeProduct({
        id: 'p_shared',
        name: 'Shared Item',
        code: 'SH-1',
        barcode: '111',
        category: 'General',
        purchasePrice: 100,
        salePrice: 150,
        minStockAlert: 2,
        currentStock: 10,
        branchId: undefined,
      }),
      makeProduct({
        id: 'p_main_only',
        name: 'Main Only',
        code: 'MO-1',
        barcode: '222',
        category: 'General',
        purchasePrice: 200,
        salePrice: 300,
        minStockAlert: 2,
        currentStock: 5,
        branchId: 'br_main',
      }),
      makeProduct({
        id: 'p_b2_only',
        name: 'B2 Only',
        code: 'B2-1',
        barcode: '333',
        category: 'General',
        purchasePrice: 50,
        salePrice: 90,
        minStockAlert: 2,
        currentStock: 4,
        branchId: 'br_2',
      }),
    ];

    const mainMetrics = computeDashboardMetrics({
      sales: branchSales,
      purchases: branchPurchases,
      expenses: branchExpenses,
      products: productsList,
      customers: [],
      suppliers: [],
      accounts: [],
      branches,
      branchId: 'br_main',
      range: 'today',
      now: localLate,
    });

    assert.equal(mainMetrics.salesTotal, 7000, 'Main branch sales must include br_main + unassigned legacy sales, excluding br_2 and voided/returned');
    assert.equal(mainMetrics.purchasesTotal, 2500);
    assert.equal(mainMetrics.expensesTotal, 500, 'Main branch expenses must include br_main + unassigned legacy expenses');
    assert.equal(mainMetrics.totalStockValue, 10 * 100 + 5 * 200, 'Main branch stock must include shared unassigned + br_main only');

    const b2Metrics = computeDashboardMetrics({
      sales: branchSales,
      purchases: branchPurchases,
      expenses: branchExpenses,
      products: productsList,
      customers: [],
      suppliers: [],
      accounts: [],
      branches,
      branchId: 'br_2',
      range: 'today',
      now: localLate,
    });

    assert.equal(b2Metrics.salesTotal, 3500, 'Branch 2 sales must exclude main/unassigned/returned sales');
    assert.equal(b2Metrics.purchasesTotal, 1200);
    assert.equal(b2Metrics.expensesTotal, 250);
    assert.equal(b2Metrics.totalStockValue, 10 * 100 + 4 * 50, 'Branch 2 stock must include shared unassigned + br_2 only');
    assert.equal(b2Metrics.branchPerformance.length, 2, 'Branch comparison must retain all branches');

    const branchAgreements: InstallmentAgreement[] = [
      makeAgreement({
        id: 'agr_m_today',
        branchId: 'br_main',
        agreementDate: '2026-12-03',
        totalPurchaseAmount: 10000,
        downPayment: 2000,
        remainingDue: 7000,
        status: 'partial',
      }),
      makeAgreement({
        id: 'agr_m_voided',
        branchId: 'br_main',
        saleId: 'sale_voided_inst',
        agreementDate: '2026-12-03',
        totalPurchaseAmount: 9000,
        downPayment: 1000,
        remainingDue: 8000,
        status: 'partial',
      }),
      makeAgreement({
        id: 'agr_b2_today',
        branchId: 'br_2',
        agreementDate: '2026-12-03',
        totalPurchaseAmount: 6000,
        downPayment: 1500,
        remainingDue: 4000,
        status: 'partial',
      }),
      makeAgreement({
        id: 'agr_b2_returned',
        branchId: 'br_2',
        saleId: 'sale_returned_inst',
        agreementDate: '2026-12-03',
        totalPurchaseAmount: 4000,
        downPayment: 1000,
        remainingDue: 3000,
        status: 'partial',
      }),
    ];

    const branchPayments: InstallmentPaymentRecord[] = [
      makePayment({ id: 'pm_1', agreementId: 'agr_m_today', paymentDate: '2026-12-03', amount: 1000, status: 'posted' }),
      makePayment({ id: 'pm_voided', agreementId: 'agr_m_voided', paymentDate: '2026-12-03', amount: 500, status: 'posted' }),
      makePayment({ id: 'pb2_1', agreementId: 'agr_b2_today', paymentDate: '2026-12-03', amount: 500, status: 'posted' }),
    ];

    const instMainEarly = computeInstallmentDashboardStats({
      agreements: branchAgreements,
      payments: branchPayments,
      sales: branchSales,
      branchId: 'br_main',
      mainBranchId: 'br_main',
      range: 'today',
      now: localEarly,
    });
    const instMainLate = computeInstallmentDashboardStats({
      agreements: branchAgreements,
      payments: branchPayments,
      sales: branchSales,
      branchId: 'br_main',
      mainBranchId: 'br_main',
      range: 'today',
      now: localLate,
    });

    assert.deepEqual(instMainEarly, instMainLate, 'Installment KPIs must remain identical from 00:30 to 23:30 local time');
    assert.equal(instMainEarly.installmentSalesTotal, 10000);
    assert.equal(instMainEarly.installmentCollectedTotal, 3000, 'Must include downPayment (2000) + posted payment (1000), excluding voided sale agreement');
    assert.equal(instMainEarly.remainingInstallmentBalance, 7000);

    const instB2 = computeInstallmentDashboardStats({
      agreements: branchAgreements,
      payments: branchPayments,
      sales: branchSales,
      branchId: 'br_2',
      mainBranchId: 'br_main',
      range: 'today',
      now: localLate,
    });
    assert.equal(instB2.installmentSalesTotal, 6000);
    assert.equal(instB2.installmentCollectedTotal, 2000);
    assert.equal(instB2.remainingInstallmentBalance, 4000);

    const dueSummaryMain = computeDashboardDueSummary({
      sales: branchSales.filter(s => !s.branchId || s.branchId === 'br_main'),
      installmentAgreements: branchAgreements.filter(a => a.branchId === 'br_main'),
      customers: [],
      todayIso: '2026-12-03',
    });
    assert.equal(dueSummaryMain.todayCount, 1, 'Voided sale installment agreement must be excluded from due summary');
    assert.equal(dueSummaryMain.totalReceivable, 7000, 'Receivable total must exclude voided sale installment agreement');
  }

  console.log('All System Optimization & UI/UX Upgrade tests passed!');
}

runTests();
