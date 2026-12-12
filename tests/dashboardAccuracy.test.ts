import assert from 'node:assert/strict';
import {
  computeUnifiedDashboardSnapshot,
  computeDashboardMetrics,
  computeInstallmentDashboardStats,
  computeSellerDashboardMetrics,
  computeBranchAlertCounts,
  resolveBranchScope,
} from '../src/utils/dashboardMetrics';
import {
  Account,
  Branch,
  Customer,
  Expense,
  InstallmentAgreement,
  InstallmentPaymentRecord,
  Product,
  Purchase,
  Sale,
  SaleReturn,
  Supplier,
} from '../src/types';

import { getLocalDateKey } from '../src/utils/dashboardMetrics';

function localIsoAt(year: number, month: number, day: number, hour = 12, minute = 0): string {
  const m = String(month).padStart(2, '0');
  const d = String(day).padStart(2, '0');
  const h = String(hour).padStart(2, '0');
  const min = String(minute).padStart(2, '0');
  return `${year}-${m}-${d}T${h}:${min}:00+06:00`;
}

function localDateKey(d: Date): string {
  return getLocalDateKey(d);
}

async function runTests() {
  const now = new Date('2026-12-07T15:30:00+06:00'); // Dec 7, 2026 15:30 Asia/Dhaka
  const todayIso = localDateKey(now); // '2026-12-07'
  const yesterdayIso = localDateKey(new Date('2026-12-06T12:00:00+06:00')); // '2026-12-06'
  const sixDaysAgoDate = new Date('2026-12-01T10:00:00+06:00'); // within 7d
  const tenDaysAgoDate = new Date('2026-11-27T10:00:00+06:00'); // within 30d, outside 7d
  const fortyDaysAgoDate = new Date('2026-10-25T10:00:00+06:00'); // outside 30d, inside all

  const branches: Branch[] = [
    { id: 'br-main', name: 'Main Branch', location: 'Dhaka', mobile: '01700000001', isMain: true },
    { id: 'br-north', name: 'North Branch', location: 'Uttara', mobile: '01700000002', isMain: false },
    { id: 'br-south', name: 'South Branch', location: 'Chattogram', mobile: '01700000003', isMain: false },
  ];

  // Products per branch + 1 inactive product (must NOT affect stock valuation or alerts)
  const products: Product[] = [
    {
      id: 'prod-1',
      name: 'LED TV 43"',
      code: 'TV-43',
      barcode: '1001',
      category: 'Electronics',
      purchasePrice: 20000,
      salePrice: 28000,
      currentStock: 5, // value = 100,000; retail = 140,000
      minStockAlert: 3,
      unit: 'pcs',
      branchId: 'br-main',
      isActive: true,
      createdAt: todayIso,
      updatedAt: todayIso,
    },
    {
      id: 'prod-2',
      name: 'Blender Pro',
      code: 'BL-01',
      barcode: '1002',
      category: 'Appliances',
      purchasePrice: 1500,
      salePrice: 2500,
      currentStock: 2, // low stock (<= 5); value = 3,000; retail = 5,000
      minStockAlert: 5,
      unit: 'pcs',
      branchId: 'br-main',
      isActive: true,
      createdAt: todayIso,
      updatedAt: todayIso,
    },
    {
      id: 'prod-3',
      name: 'Phone Charger (Loss-making)',
      code: 'CH-01',
      barcode: '1003',
      category: 'Accessories',
      purchasePrice: 500,
      totalUnitCost: 550,
      salePrice: 480, // < 550 loss-making
      currentStock: 0, // out of stock
      minStockAlert: 5,
      unit: 'pcs',
      branchId: 'br-north',
      isActive: true,
      createdAt: todayIso,
      updatedAt: todayIso,
    },
    {
      id: 'prod-4',
      name: 'Rice Cooker',
      code: 'RC-01',
      barcode: '1004',
      category: 'Appliances',
      purchasePrice: 2000,
      salePrice: 3200,
      currentStock: 10, // value = 20,000; retail = 32,000
      minStockAlert: 2,
      unit: 'pcs',
      branchId: 'br-north',
      isActive: true,
      createdAt: todayIso,
      updatedAt: todayIso,
    },
    {
      id: 'prod-inactive',
      name: 'Discontinued Item',
      code: 'OLD-1',
      barcode: '9999',
      category: 'Archive',
      purchasePrice: 5000,
      salePrice: 1000,
      currentStock: 50,
      minStockAlert: 10,
      unit: 'pcs',
      branchId: 'br-main',
      isActive: false,
      createdAt: todayIso,
      updatedAt: todayIso,
    },
  ];

  // Accounts per branch
  const accounts: Account[] = [
    { id: 'acc-main-cash', name: 'Main Cash', accountType: 'cash', balance: 45000, branchId: 'br-main' },
    { id: 'acc-north-bkash', name: 'North bKash', accountType: 'mobile_bank', balance: 12000, branchId: 'br-north' },
  ];

  // Customers (note: cust-main-1 has lump-sum payment reducing currentDue below sum of sales.due!)
  const customers: Customer[] = [
    {
      id: 'cust-main-1',
      name: 'Rahim Traders',
      mobile: '01711111111',
      customerType: 'retail',
      creditLimit: 50000,
      openingDue: 500,
      currentDue: 2100, // 500 opening + 2000 credit sale - 400 lump-sum collection = 2100
      totalPurchase: 2500,
      totalPaid: 400,
      branchId: 'br-main',
      createdAt: todayIso,
    },
    {
      id: 'cust-main-inst',
      name: 'Karim Home',
      mobile: '01722222222',
      customerType: 'retail',
      creditLimit: 100000,
      openingDue: 0,
      currentDue: 15000, // EMI agreement remainingDue (while linked sale.due is stale 20000!)
      totalPurchase: 28000,
      totalPaid: 13000,
      branchId: 'br-main',
      createdAt: todayIso,
    },
    {
      id: 'cust-north-1',
      name: 'Salma Store',
      mobile: '01733333333',
      customerType: 'retail',
      creditLimit: 25000,
      openingDue: 0,
      currentDue: 1200,
      totalPurchase: 3200,
      totalPaid: 2000,
      branchId: 'br-north',
      createdAt: todayIso,
    },
  ];

  const suppliers: Supplier[] = [
    {
      id: 'sup-main',
      name: 'Dhaka Distributors',
      company: 'Dhaka Distributors Ltd.',
      mobile: '01811111111',
      openingDue: 0,
      currentDue: 7500,
      totalPurchase: 20000,
      totalPaid: 12500,
      branchId: 'br-main',
      createdAt: todayIso,
    },
    {
      id: 'sup-north',
      name: 'Uttara Imports',
      company: 'Uttara Imports Co.',
      mobile: '01822222222',
      openingDue: 0,
      currentDue: 3000,
      totalPurchase: 10000,
      totalPaid: 7000,
      branchId: 'br-north',
      createdAt: todayIso,
    },
  ];

  // Sales across dates, statuses, partial returns, and branches
  const sales: Sale[] = [
    // Main Branch — Today 00:15 local (early morning edge case) — Partial return of 1 Blender
    {
      id: 'sale-main-1',
      invoiceNumber: 'INV-M01',
      date: localIsoAt(2026, 12, 7, 0, 15),
      customerId: 'cust-main-1',
      customerName: 'Rahim Traders',
      items: [
        {
          productId: 'prod-2',
          productName: 'Blender Pro',
          sku: 'BL-01',
          unitPrice: 2500,
          purchasePrice: 1500,
          quantity: 2, // 2 sold @ 2500 = 5000, 1 returned @ 2500 -> net 1 unit = 2500 rev, 1500 cogs
          discount: 0,
          total: 5000,
        },
      ],
      subtotal: 5000,
      discount: 0,
      vatTaxRate: 0,
      vatTaxAmount: 0,
      total: 5000,
      paid: 3000,
      due: 2000,
      dueDate: yesterdayIso, // Overdue credit sale!
      paymentMethod: 'cash',
      payments: [{ method: 'cash', amount: 3000 }],
      refundedAmount: 2500,
      servedBy: 'Cashier Ali',
      sellerId: 'user-ali',
      branchId: 'br-main',
      status: 'partial',
    },
    // Main Branch — Today 23:45 local (still today, NOT tomorrow!) — Installment linked sale
    {
      id: 'sale-main-inst',
      invoiceNumber: 'INV-M02',
      date: localIsoAt(2026, 12, 7, 23, 45),
      customerId: 'cust-main-inst',
      customerName: 'Karim Home',
      items: [
        {
          productId: 'prod-1',
          productName: 'LED TV 43"',
          sku: 'TV-43',
          unitPrice: 28000,
          purchasePrice: 20000,
          quantity: 1,
          discount: 0,
          total: 28000,
        },
      ],
      subtotal: 28000,
      discount: 0,
      vatTaxRate: 0,
      vatTaxAmount: 0,
      total: 28000,
      paid: 8000,
      due: 20000, // Deliberately stale DB column (5000 EMI was paid later in installmentPayments)
      paymentMethod: 'cash',
      payments: [{ method: 'cash', amount: 8000 }],
      servedBy: 'Cashier Ali',
      sellerId: 'user-ali',
      branchId: 'br-main',
      status: 'partial',
    },
    // Main Branch — Today voided sale (MUST be excluded from all KPIs & branchPerformance)
    {
      id: 'sale-main-void',
      invoiceNumber: 'INV-VOID',
      date: localIsoAt(2026, 12, 7, 14, 0),
      customerId: 'cust-main-1',
      customerName: 'Rahim Traders',
      items: [
        {
          productId: 'prod-2',
          productName: 'Blender Pro',
          sku: 'BL-01',
          unitPrice: 2500,
          purchasePrice: 1500,
          quantity: 4,
          discount: 0,
          total: 10000,
        },
      ],
      subtotal: 10000,
      discount: 0,
      vatTaxRate: 0,
      vatTaxAmount: 0,
      total: 10000,
      paid: 0,
      due: 10000,
      paymentMethod: 'cash',
      payments: [],
      servedBy: 'Cashier Ali',
      sellerId: 'user-ali',
      branchId: 'br-main',
      status: 'voided',
    },
    // Main Branch — 6 days ago (inside 7d, 30d, all; outside today)
    {
      id: 'sale-main-7d',
      invoiceNumber: 'INV-M03',
      date: sixDaysAgoDate.toISOString(),
      customerId: 'walkin',
      customerName: 'Walk-in',
      items: [
        {
          productId: 'prod-2',
          productName: 'Blender Pro',
          sku: 'BL-01',
          unitPrice: 2500,
          purchasePrice: 1500,
          quantity: 1,
          discount: 0,
          total: 2500,
        },
      ],
      subtotal: 2500,
      discount: 0,
      vatTaxRate: 0,
      vatTaxAmount: 0,
      total: 2500,
      paid: 2500,
      due: 0,
      paymentMethod: 'bkash',
      payments: [{ method: 'bkash', amount: 2500 }],
      servedBy: 'Cashier Ali',
      sellerId: 'user-ali',
      branchId: 'br-main',
      status: 'paid',
    },
    // North Branch — Today
    {
      id: 'sale-north-1',
      invoiceNumber: 'INV-N01',
      date: localIsoAt(2026, 12, 7, 11, 0),
      customerId: 'cust-north-1',
      customerName: 'Salma Store',
      items: [
        {
          productId: 'prod-4',
          productName: 'Rice Cooker',
          sku: 'RC-01',
          unitPrice: 3200,
          purchasePrice: 2000,
          quantity: 1,
          discount: 0,
          total: 3200,
        },
      ],
      subtotal: 3200,
      discount: 0,
      vatTaxRate: 0,
      vatTaxAmount: 0,
      total: 3200,
      paid: 2000,
      due: 1200,
      dueDate: todayIso, // Due today!
      paymentMethod: 'nagad',
      payments: [{ method: 'nagad', amount: 2000 }],
      servedBy: 'Cashier Ali',
      sellerId: 'user-ali',
      branchId: 'br-north',
      status: 'partial',
    },
    // North Branch — 40 days ago (only in 'all')
    {
      id: 'sale-north-old',
      invoiceNumber: 'INV-N00',
      date: fortyDaysAgoDate.toISOString(),
      customerId: 'walkin',
      customerName: 'Walk-in',
      items: [
        {
          productId: 'prod-4',
          productName: 'Rice Cooker',
          sku: 'RC-01',
          unitPrice: 3200,
          purchasePrice: 2000,
          quantity: 2,
          discount: 0,
          total: 6400,
        },
      ],
      subtotal: 6400,
      discount: 0,
      vatTaxRate: 0,
      vatTaxAmount: 0,
      total: 6400,
      paid: 6400,
      due: 0,
      paymentMethod: 'cash',
      payments: [{ method: 'cash', amount: 6400 }],
      servedBy: 'Other Staff',
      sellerId: 'user-other',
      branchId: 'br-north',
      status: 'paid',
    },
  ];

  const saleReturns: SaleReturn[] = [
    {
      id: 'sret-1',
      saleId: 'sale-main-1',
      invoiceNumber: 'INV-M01',
      date: localIsoAt(2026, 12, 7, 13, 0),
      customerId: 'cust-main-1',
      customerName: 'Rahim Traders',
      items: [
        {
          productId: 'prod-2',
          productName: 'Blender Pro',
          quantity: 1,
          unitPrice: 2500,
          totalRefund: 2500,
          reason: 'Damaged box',
        },
      ],
      totalRefundAmount: 2500,
      refundType: 'cash',
    },
  ];

  const purchases: Purchase[] = [
    {
      id: 'po-main-1',
      invoiceNumber: 'PO-M01',
      date: localIsoAt(2026, 12, 7, 9, 0),
      supplierId: 'sup-main',
      supplierName: 'Dhaka Distributors',
      items: [],
      subtotal: 20000,
      discount: 0,
      transportCost: 0,
      otherCost: 0,
      total: 20000,
      paid: 12500,
      due: 7500,
      paymentMethod: 'cash',
      branchId: 'br-main',
    },
    {
      id: 'po-north-1',
      invoiceNumber: 'PO-N01',
      date: tenDaysAgoDate.toISOString(),
      supplierId: 'sup-north',
      supplierName: 'Uttara Imports',
      items: [],
      subtotal: 10000,
      discount: 0,
      transportCost: 0,
      otherCost: 0,
      total: 10000,
      paid: 7000,
      due: 3000,
      paymentMethod: 'bank',
      branchId: 'br-north',
    },
  ];

  // Expenses including an UNPAID expense (must still count in accrued P&L Total Expenses!)
  const expenses: Expense[] = [
    {
      id: 'exp-main-1',
      date: localIsoAt(2026, 12, 7, 10, 0),
      category: 'Rent',
      amount: 1200,
      paymentMethod: 'cash',
      accountId: 'acc-main-cash',
      paymentStatus: 'paid',
      branchId: 'br-main',
    },
    {
      id: 'exp-main-2',
      date: localIsoAt(2026, 12, 7, 16, 0),
      category: 'Electricity',
      amount: 800,
      paymentMethod: 'cash',
      accountId: 'acc-main-cash',
      paymentStatus: 'unpaid',
      branchId: 'br-main',
    },
    {
      id: 'exp-north-1',
      date: localIsoAt(2026, 12, 7, 11, 0),
      category: 'Delivery',
      amount: 500,
      paymentMethod: 'bkash',
      accountId: 'acc-north-bkash',
      paymentStatus: 'paid',
      branchId: 'br-north',
    },
  ];

  // Installment agreement with 1 posted EMI (5000) and 1 REVERSED EMI (2000 - must be ignored!)
  const installmentAgreements: InstallmentAgreement[] = [
    {
      id: 'agr-1',
      businessId: 'biz-1',
      branchId: 'br-main',
      agreementCode: 'INS-0001',
      customerId: 'cust-main-inst',
      customerName: 'Karim Home',
      customerMobile: '01722222222',
      saleId: 'sale-main-inst',
      invoiceNumber: 'INV-M02',
      items: [],
      totalPurchaseAmount: 28000,
      downPayment: 8000,
      installmentBalance: 20000,
      durationMonths: 4,
      monthlyInstallment: 5000,
      firstDueDate: yesterdayIso,
      agreementDate: todayIso,
      nextDueDate: todayIso,
      totalPaidAmount: 13000,
      installmentsPaid: 1,
      remainingDue: 15000,
      overdueAmount: 5000,
      status: 'partial',
      schedule: [
        { installmentNumber: 1, labelEn: '1st', labelBn: '১ম', dueDate: yesterdayIso, amount: 5000, paidAmount: 5000, status: 'paid' },
        { installmentNumber: 2, labelEn: '2nd', labelBn: '২য়', dueDate: yesterdayIso, amount: 5000, paidAmount: 0, status: 'overdue' },
        { installmentNumber: 3, labelEn: '3rd', labelBn: '৩য়', dueDate: todayIso, amount: 5000, paidAmount: 0, status: 'due' },
        { installmentNumber: 4, labelEn: '4th', labelBn: '৪র্থ', dueDate: '2027-01-07', amount: 5000, paidAmount: 0, status: 'due' },
      ],
      createdAt: todayIso,
      updatedAt: todayIso,
    },
  ];

  const installmentPayments: InstallmentPaymentRecord[] = [
    {
      id: 'ip-1',
      businessId: 'biz-1',
      agreementId: 'agr-1',
      agreementCode: 'INS-0001',
      customerId: 'cust-main-inst',
      customerName: 'Karim Home',
      paymentDate: todayIso,
      amount: 5000,
      paymentMethod: 'cash',
      accountId: 'acc-main-cash',
      accountName: 'Main Cash',
      receiptNumber: 'EMI-001',
      collectedBy: 'Admin',
      status: 'posted',
      createdAt: todayIso,
    },
    {
      id: 'ip-rev',
      businessId: 'biz-1',
      agreementId: 'agr-1',
      agreementCode: 'INS-0001',
      customerId: 'cust-main-inst',
      customerName: 'Karim Home',
      paymentDate: todayIso,
      amount: 2000,
      paymentMethod: 'cash',
      accountId: 'acc-main-cash',
      accountName: 'Main Cash',
      receiptNumber: 'EMI-002',
      collectedBy: 'Admin',
      status: 'reversed', // Must NOT count in installmentCollectedTotal!
      createdAt: todayIso,
    },
  ];

  // =========================================================================
  // TEST 1: Single Branch ('br-main') — Verify all 14 metrics + returned COGS + due reconciliation
  // =========================================================================
  {
    const snap = computeUnifiedDashboardSnapshot({
      sales,
      purchases,
      expenses,
      products,
      customers,
      suppliers,
      accounts,
      branches,
      saleReturns,
      installmentAgreements,
      installmentPayments,
      activeBranchId: 'br-main',
      range: 'today',
      chartDays: 14,
      now,
    });

    const m = snap.metrics;
    const inst = snap.installmentKpis;
    const due = snap.dueAlertMetrics;

    // 1. Total Sales: INV-M01 net (5000 - 2500 = 2500) + INV-M02 (28000) = 30500 (voided excluded!)
    assert.equal(m.salesTotal, 30500);
    assert.equal(m.salesCount, 2);

    // 2. Total Purchases (today, br-main): PO-M01 = 20000
    assert.equal(m.purchasesTotal, 20000);
    assert.equal(m.purchasesCount, 1);

    // 3 & 4. COGS, Gross Profit & Net Profit (after partial return COGS deduction!):
    // Net COGS = 1 Blender remaining (1500) + 1 LED TV (20000) = 21500
    // Gross Profit = 30500 - 21500 = 9000
    // Expenses (paid 1200 + unpaid 800) = 2000
    // Net Profit = 9000 - 2000 = 7000
    assert.equal(m.cogsTotal, 21500);
    assert.equal(m.grossProfit, 9000);
    assert.equal(m.expensesTotal, 2000);
    assert.equal(m.netProfit, 7000);

    // 5. Total Due (customer & supplier, branch-scoped):
    // Customer cust-main-1 (2100) + cust-main-inst (15000) = 17100; cust-north-1 (1200) excluded!
    assert.equal(m.totalCustomerDue, 17100);
    assert.equal(m.dueCustomersCount, 2);
    assert.equal(m.totalSupplierDue, 7500);

    // 6. Stock Value & Stock Quantity (br-main active only: prod-1 + prod-2; prod-inactive excluded):
    // Cost value = 5*20000 + 2*1500 = 103000; Retail = 5*28000 + 2*2500 = 145000; Units = 7
    assert.equal(m.totalStockValue, 103000);
    assert.equal(m.totalRetailStockValue, 145000);
    assert.equal(m.totalStockUnits, 7);
    assert.equal(m.totalAccountBalance, 45000);
    assert.equal(m.accountCount, 1);

    // Top Selling Products (net of return, no cross-period fallback):
    assert.equal(m.topSellingProducts[0].productId, 'prod-1');
    assert.equal(m.topSellingProducts[0].revenue, 28000);
    assert.equal(m.topSellingProducts[1].productId, 'prod-2');
    assert.equal(m.topSellingProducts[1].quantitySold, 1); // 2 sold - 1 returned = 1
    assert.equal(m.topSellingProducts[1].revenue, 2500);

    // Installment KPIs (br-main today):
    assert.equal(inst.installmentSalesTotal, 28000);
    assert.equal(inst.installmentCollectedTotal, 13000); // 8000 down + 5000 posted EMI (2000 reversed excluded)
    assert.equal(inst.remainingInstallmentBalance, 15000);

    // Due Alerts (br-main):
    // Overdue credit INV-M01 (2000 due yesterday) + Overdue EMI #2 (5000 yesterday) = 7000 (overdueCount = 2)
    // Today Due EMI #3 = 5000 (todayCount = 1)
    // Total Scheduled Receivable = 2000 + 15000 = 17000
    assert.equal(due.overdueCount, 2);
    assert.equal(due.totalOverdue, 7000);
    assert.equal(due.todayCount, 1);
    assert.equal(due.todaysDue, 5000);
    assert.equal(due.totalReceivable, 17000);

    // Branch Performance uses installment remainingDue (15000) instead of stale sale.due (20000):
    const mainPerf = m.branchPerformance.find(b => b.branchId === 'br-main')!;
    const northPerf = m.branchPerformance.find(b => b.branchId === 'br-north')!;
    assert.equal(mainPerf.dueTotal, 17000); // 2000 credit + 15000 installment
    assert.equal(northPerf.dueTotal, 1200);
  }

  // =========================================================================
  // TEST 2: "All Branches" Scope vs RBAC Restricted Branches
  // =========================================================================
  {
    // Owner selects 'all' across all 3 branches
    const allSnap = computeUnifiedDashboardSnapshot({
      sales,
      purchases,
      expenses,
      products,
      customers,
      suppliers,
      accounts,
      branches,
      saleReturns,
      installmentAgreements,
      installmentPayments,
      activeBranchId: 'all',
      range: 'today',
      now,
    });

    assert.equal(allSnap.branchScope.isAllBranches, true);
    assert.equal(allSnap.metrics.salesTotal, 33700); // 30500 (main) + 3200 (north)
    assert.equal(allSnap.metrics.expensesTotal, 2500); // 2000 (main) + 500 (north)
    assert.equal(allSnap.metrics.totalCustomerDue, 18300); // 17100 (main) + 1200 (north)
    assert.equal(allSnap.metrics.totalSupplierDue, 10500); // 7500 + 3000
    assert.equal(allSnap.metrics.totalStockUnits, 17); // 7 (main) + 10 (north)
    assert.equal(allSnap.metrics.totalStockValue, 123000); // 103000 + 20000
    assert.equal(allSnap.metrics.totalAccountBalance, 57000); // 45000 + 12000
    assert.equal(allSnap.metrics.accountCount, 2);
    assert.equal(allSnap.dueAlertMetrics.todayCount, 2); // EMI #3 (5000) + North INV-N01 (1200)
    assert.equal(allSnap.dueAlertMetrics.todaysDue, 6200);

    // Staff authorized ONLY for ['br-north'] attempts to request 'all' or 'br-main':
    // resolveBranchScope must lock them strictly to 'br-north' and never leak 'br-main' data!
    const restrictedScope = resolveBranchScope({
      branches,
      activeBranchId: 'all',
      authorizedBranchIds: ['br-north'],
    });
    assert.equal(restrictedScope.isAllBranches, false);
    assert.equal(restrictedScope.effectiveBranchId, 'br-north');

    const northRestrictedSnap = computeUnifiedDashboardSnapshot({
      sales,
      purchases,
      expenses,
      products,
      customers,
      suppliers,
      accounts,
      branches,
      saleReturns,
      installmentAgreements,
      installmentPayments,
      activeBranchId: 'br-main', // Unauthorized attempt!
      authorizedBranchIds: ['br-north'],
      range: 'today',
      now,
    });
    assert.equal(northRestrictedSnap.metrics.salesTotal, 3200);
    assert.equal(northRestrictedSnap.metrics.totalCustomerDue, 1200);
    assert.equal(northRestrictedSnap.metrics.totalStockValue, 20000);
    assert.equal(northRestrictedSnap.metrics.branchPerformance.length, 1);
    assert.equal(northRestrictedSnap.metrics.branchPerformance[0].branchId, 'br-north');
  }

  // =========================================================================
  // TEST 3: Date Filter Consistency (today / 7d / 30d / all)
  // =========================================================================
  {
    const rToday = computeDashboardMetrics({
      sales, purchases, expenses, products, customers, suppliers, accounts, branches,
      saleReturns, installmentAgreements, branchId: 'all', range: 'today', now,
    });
    const r7d = computeDashboardMetrics({
      sales, purchases, expenses, products, customers, suppliers, accounts, branches,
      saleReturns, installmentAgreements, branchId: 'all', range: '7d', now,
    });
    const r30d = computeDashboardMetrics({
      sales, purchases, expenses, products, customers, suppliers, accounts, branches,
      saleReturns, installmentAgreements, branchId: 'all', range: '30d', now,
    });
    const rAll = computeDashboardMetrics({
      sales, purchases, expenses, products, customers, suppliers, accounts, branches,
      saleReturns, installmentAgreements, branchId: 'all', range: 'all', now,
    });

    assert.equal(rToday.salesTotal, 33700);
    assert.equal(rToday.purchasesTotal, 20000);

    assert.equal(r7d.salesTotal, 36200); // +2500 (6d ago)
    assert.equal(r7d.purchasesTotal, 20000);

    assert.equal(r30d.salesTotal, 36200);
    assert.equal(r30d.purchasesTotal, 30000); // +10000 (10d ago)

    assert.equal(rAll.salesTotal, 42600); // +6400 (40d ago)
    assert.equal(rAll.purchasesTotal, 30000);
  }

  // =========================================================================
  // TEST 4: Seller Dashboard Shared Metrics & Refund/Installment Reconciliation
  // =========================================================================
  {
    const sellerMain = computeSellerDashboardMetrics({
      sales,
      installmentAgreements,
      branches,
      activeBranchId: 'br-main',
      userId: 'user-ali',
      sellerDisplayName: 'Cashier Ali',
      now,
    });

    // Net sales: (5000 - 2500 = 2500) + 28000 = 30500 across 2 valid invoices (void excluded)
    assert.equal(sellerMain.todayTransactionCount, 2);
    assert.equal(sellerMain.todayTotalAmount, 30500);
    // Cash paid: net INV-M01 paid = min(3000, 2500) = 2500 + INV-M02 down 8000 = 10500
    assert.equal(sellerMain.methodBreakdown.cash, 10500);
    // Due: INV-M01 (2000) + INV-M02 installment remainingDue (15000, NOT stale 20000!) = 17000
    assert.equal(sellerMain.methodBreakdown.due, 17000);
  }

  // =========================================================================
  // TEST 5: Header / Sidebar / MobileBottomNav Alert Count Parity
  // =========================================================================
  {
    const mainAlerts = computeBranchAlertCounts({
      products,
      customers,
      sales,
      installmentAgreements,
      branches,
      activeBranchId: 'br-main',
      todayIso,
    });
    assert.equal(mainAlerts.outOfStockCount, 0);
    assert.equal(mainAlerts.lowStockCount, 1); // prod-2
    assert.equal(mainAlerts.lossMakingCount, 0); // prod-3 is in north branch
    assert.equal(mainAlerts.dueCustomersCount, 2);
    assert.equal(mainAlerts.overdueInstallmentCount, 1);

    const northAlerts = computeBranchAlertCounts({
      products,
      customers,
      sales,
      installmentAgreements,
      branches,
      activeBranchId: 'br-north',
      todayIso,
    });
    assert.equal(northAlerts.outOfStockCount, 1); // prod-3
    assert.equal(northAlerts.lowStockCount, 0);
    assert.equal(northAlerts.lossMakingCount, 1); // prod-3
    assert.equal(northAlerts.dueCustomersCount, 1);
    assert.equal(northAlerts.overdueInstallmentCount, 0);
  }

  // =========================================================================
  // TEST 6: Installment Reversal Exclusion & P&L Daily Series Partial Return COGS
  // =========================================================================
  {
    const instAll = computeInstallmentDashboardStats({
      agreements: installmentAgreements,
      payments: installmentPayments,
      sales,
      branchId: 'all',
      range: 'all',
      now,
    });
    assert.equal(instAll.installmentCollectedTotal, 13000);
    assert.equal(instAll.remainingInstallmentBalance, 15000);
  }

  console.log('ALL DASHBOARD ACCURACY, BRANCH ISOLATION, DATE RANGE, INSTALLMENT & MOBILE/DESKTOP PARITY TESTS PASSED!');
}

runTests().catch(err => {
  console.error(err);
  process.exit(1);
});
