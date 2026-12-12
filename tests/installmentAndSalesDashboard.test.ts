import assert from 'node:assert/strict';
import {
  computeUnifiedDashboardSnapshot,
  computeInstallmentDashboardStats,
  computeSalesBreakdownMetrics,
  computeDashboardMetrics,
  resolveBranchScope,
  resolveConcreteBranchId,
  matchesBranchFilter,
  createSalesRangeMatcher,
  getLocalDateKey,
} from '../src/utils/dashboardMetrics';
import {
  calculateInstallmentSchedule,
  roundMoney,
} from '../src/utils/installmentUtils';
import { computeInstallmentScheduledReceivableBreakdown } from '../src/utils/dueManagementUtils';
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

function makeAgreement(params: {
  id: string;
  branchId: string;
  saleId: string;
  customerId: string;
  customerName: string;
  totalPurchaseAmount: number;
  downPayment: number;
  durationMonths: 1 | 2 | 3 | 4 | 5 | 6;
  agreementDate: string;
  firstDueDate: string;
  paidTowardBalance?: number;
  isCancelled?: boolean;
  duplicateRowCount?: number;
}): InstallmentAgreement {
  const installmentBalance = roundMoney(params.totalPurchaseAmount - params.downPayment);
  const calc = calculateInstallmentSchedule(
    installmentBalance,
    params.durationMonths,
    params.firstDueDate
  );

  let remPay = roundMoney(params.paidTowardBalance || 0);
  const schedule = calc.schedule.map(row => {
    const payThis = Math.min(row.amount, Math.max(0, remPay));
    remPay = roundMoney(remPay - payThis);
    const paidAmount = roundMoney(payThis);
    const status =
      paidAmount >= row.amount - 0.01
        ? ('paid' as const)
        : paidAmount > 0.01
        ? ('partial' as const)
        : ('due' as const);
    return {
      ...row,
      paidAmount,
      status,
    };
  });

  if (params.duplicateRowCount && schedule.length > 0) {
    // Inject duplicate installmentNumber rows to test schedule deduplication safety
    for (let i = 0; i < params.duplicateRowCount; i++) {
      schedule.push({ ...schedule[0] });
    }
  }

  const totalPaidAmount = roundMoney(params.paidTowardBalance || 0);
  const installmentsPaid = schedule.filter(r => r.status === 'paid').length;
  const remainingDue = roundMoney(Math.max(0, installmentBalance - totalPaidAmount));
  const status =
    remainingDue <= 0.01
      ? ('paid' as const)
      : totalPaidAmount > 0.01
      ? ('partial' as const)
      : ('unpaid' as const);

  return {
    id: params.id,
    businessId: 'biz-1',
    branchId: params.branchId,
    agreementCode: `INS-${params.id}`,
    saleId: params.saleId,
    invoiceNumber: `INV-${params.saleId}`,
    customerId: params.customerId,
    customerName: params.customerName,
    customerMobile: '01700000000',
    items: [
      {
        productName: 'Test Item',
        size: 'Std',
        color: 'Black',
        quantity: 1,
        unitPrice: params.totalPurchaseAmount,
        totalPrice: params.totalPurchaseAmount,
      },
    ],
    totalPurchaseAmount: params.totalPurchaseAmount,
    downPayment: params.downPayment,
    installmentBalance,
    durationMonths: params.durationMonths,
    monthlyInstallment: calc.monthlyInstallment,
    firstDueDate: params.firstDueDate,
    schedule,
    totalPaidAmount,
    installmentsPaid,
    remainingDue,
    overdueAmount: 0,
    status,
    agreementDate: params.agreementDate,
    isCancelled: params.isCancelled,
    createdAt: `${params.agreementDate}T10:00:00+06:00`,
    updatedAt: `${params.agreementDate}T10:00:00+06:00`,
  };
}

function makeSale(params: {
  id: string;
  branchId: string;
  date: string;
  total: number;
  subtotal?: number;
  discount?: number;
  paid: number;
  due: number;
  paymentMethod: Sale['paymentMethod'];
  payments?: Sale['payments'];
  status: Sale['status'];
  refundedAmount?: number;
  customerId?: string;
  sellerId?: string;
  purchasePrice?: number;
}): Sale {
  return {
    id: params.id,
    invoiceNumber: `INV-${params.id}`,
    date: params.date,
    customerId: params.customerId,
    customerName: params.customerId ? `Cust ${params.customerId}` : 'Walk-in',
    items: [
      {
        productId: 'p-1',
        productName: 'Product 1',
        sku: 'SKU-1',
        quantity: 1,
        unitPrice: params.total,
        purchasePrice: params.purchasePrice ?? Math.round(params.total * 0.6),
        discount: params.discount ?? 0,
        total: params.total,
      },
    ],
    subtotal: params.subtotal ?? params.total + (params.discount ?? 0),
    discount: params.discount ?? 0,
    vatTaxRate: 0,
    vatTaxAmount: 0,
    total: params.total,
    paid: params.paid,
    due: params.due,
    paymentMethod: params.paymentMethod,
    payments: params.payments ?? [],
    status: params.status,
    refundedAmount: params.refundedAmount,
    branchId: params.branchId,
    sellerId: params.sellerId || 'seller-1',
    servedBy: 'Seller One',
  };
}

function runSuite() {
  // Fixed Dhaka midpoint: 2026-12-10 12:00:00+06:00
  const now = new Date('2026-12-10T12:00:00+06:00');
  const todayDhaka = '2026-12-10';

  const branches: Branch[] = [
    { id: 'br-a', name: 'Dhaka Main', location: 'Dhaka', mobile: '01711111111', isMain: true },
    { id: 'br-b', name: 'Chattogram', location: 'CTG', mobile: '01722222222', isMain: false },
    { id: 'br-unauth', name: 'Secret Branch', location: 'Sylhet', mobile: '01733333333', isMain: false },
  ];

  // 1. Concrete branch resolution never saves 'all'
  assert.equal(resolveConcreteBranchId('all', branches), 'br-a');
  assert.equal(resolveConcreteBranchId('br-b', branches), 'br-b');
  assert.equal(resolveConcreteBranchId('nonexistent', branches), 'br-a');
  assert.equal(resolveConcreteBranchId('', branches), 'br-a');

  // Sales across branches & payment methods + Asia/Dhaka edge timestamps:
  // '2026-12-09T18:30:00Z' === '2026-12-10T00:30:00+06:00' -> STILL TODAY in Asia/Dhaka!
  // '2026-12-09T17:59:59Z' === '2026-12-09T23:59:59+06:00' -> YESTERDAY in Asia/Dhaka!
  const sales: Sale[] = [
    // Branch A ordinary cash sale TODAY (early Dhaka morning = prev UTC day!)
    makeSale({
      id: 'sa-1',
      branchId: 'br-a',
      date: '2026-12-09T18:30:00.000Z',
      subtotal: 1200,
      discount: 200,
      total: 1000,
      paid: 1000,
      due: 0,
      paymentMethod: 'cash',
      status: 'paid',
      purchasePrice: 600,
    }),
    // Branch A mixed payment sale (1,000 bKash + 1,000 Nagad + 500 due) + 300 partial refund -> net 2,200
    makeSale({
      id: 'sa-2',
      branchId: 'br-a',
      date: '2026-12-09T17:59:59.000Z', // Yesterday Dhaka
      total: 2500,
      paid: 2000,
      due: 500,
      paymentMethod: 'mixed',
      payments: [
        { method: 'bkash', amount: 1000 },
        { method: 'nagad', amount: 1000 },
      ],
      status: 'partial',
      refundedAmount: 300,
      customerId: 'cust-a',
      purchasePrice: 1500,
    }),
    // Branch A installment sale (total 10,000, down 2,000 bank, balance 8,000)
    makeSale({
      id: 'sa-inst-1',
      branchId: 'br-a',
      date: '2026-12-05T14:00:00+06:00',
      total: 10000,
      paid: 2000,
      due: 8000,
      paymentMethod: 'bank',
      status: 'partial',
      customerId: 'cust-a',
    }),
    // Branch A VOIDED sale (and linked cancelled agreement) - must be excluded everywhere
    makeSale({
      id: 'sa-void',
      branchId: 'br-a',
      date: '2026-12-10T10:00:00+06:00',
      total: 5000,
      paid: 1000,
      due: 4000,
      paymentMethod: 'cash',
      status: 'voided',
      customerId: 'cust-a',
    }),
    // Branch A RETURNED sale (with non-cancelled stale agreement flag to verify sale status guard!)
    makeSale({
      id: 'sa-ret',
      branchId: 'br-a',
      date: '2026-12-10T09:00:00+06:00',
      total: 4000,
      paid: 4000,
      due: 0,
      refundedAmount: 4000,
      paymentMethod: 'cash',
      status: 'returned',
      customerId: 'cust-a',
    }),
    // Branch B installment sale (total 6,000, down 1,500 cash, balance 4,500) TODAY
    makeSale({
      id: 'sb-inst-1',
      branchId: 'br-b',
      date: '2026-12-10T11:00:00+06:00',
      total: 6000,
      paid: 1500,
      due: 4500,
      paymentMethod: 'cash',
      status: 'partial',
      customerId: 'cust-b',
    }),
    // Unauthorized branch C sale (must be excluded even in 'All Authorized Branches'!)
    makeSale({
      id: 'sc-unauth',
      branchId: 'br-unauth',
      date: '2026-12-10T11:00:00+06:00',
      total: 99000,
      paid: 99000,
      due: 0,
      paymentMethod: 'cash',
      status: 'paid',
    }),
  ];

  // Customers: Notice cust-a also has 1,200 general non-installment ledger due, MUST NOT leak into Remaining Installment Balance!
  const customers: Customer[] = [
    {
      id: 'cust-a',
      name: 'Customer A',
      mobile: '01700000001',
      customerType: 'retail',
      openingDue: 1200,
      currentDue: 6700, // 500 ordinary + 5000 remaining installment + 1200 opening due
      creditLimit: 50000,
      totalPurchase: 12500,
      totalPaid: 5800,
      branchId: 'br-a',
      createdAt: '2026-12-01',
    },
    {
      id: 'cust-b',
      name: 'Customer B',
      mobile: '01700000002',
      customerType: 'retail',
      openingDue: 0,
      currentDue: 4500,
      creditLimit: 50000,
      totalPurchase: 6000,
      totalPaid: 1500,
      branchId: 'br-b',
      createdAt: '2026-12-01',
    },
  ];

  // Installment Agreements:
  // 1) ag-a1: 10,000 purchase, 2,000 down, 8,000 balance over 4 months (2,000/mo):
  //    Dates: 2026-11-10 (overdue), 2026-12-10 (today), 2027-01-10 (future), 2027-02-10 (future)
  //    3,000 paid -> Row1 (2,000) paid, Row2 (2,000) 1,000 partial (1,000 due TODAY!), Row3 (2,000) unpaid future, Row4 (2,000) unpaid future.
  //    Also includes 1 duplicate Row1 copy to verify duplicate schedule protection!
  const agA1 = makeAgreement({
    id: 'ag-a1',
    branchId: 'br-a',
    saleId: 'sa-inst-1',
    customerId: 'cust-a',
    customerName: 'Customer A',
    totalPurchaseAmount: 10000,
    downPayment: 2000,
    durationMonths: 4,
    agreementDate: '2026-11-05',
    firstDueDate: '2026-11-10',
    paidTowardBalance: 3000,
    duplicateRowCount: 1,
  });

  // 2) ag-a2-overdue: 4,000 purchase, 1,000 down, 3,000 balance over 2 months (1,500/mo):
  //    Dates: 2026-11-25 (overdue), 2026-12-25 (future)
  //    0 paid -> Row1 (1,500) overdue, Row2 (1,500) future.
  const agA2 = makeAgreement({
    id: 'ag-a2',
    branchId: 'br-a',
    saleId: 'sa-2-missing-link', // standalone installment without returned sale
    customerId: 'cust-a',
    customerName: 'Customer A',
    totalPurchaseAmount: 4000,
    downPayment: 1000,
    durationMonths: 2,
    agreementDate: '2026-12-05',
    firstDueDate: '2026-11-25',
    paidTowardBalance: 0,
  });

  // 3) ag-cancelled (cancelled plan -> MUST be ignored everywhere)
  const agCancelled = makeAgreement({
    id: 'ag-cancelled',
    branchId: 'br-a',
    saleId: 'sa-void',
    customerId: 'cust-a',
    customerName: 'Customer A',
    totalPurchaseAmount: 5000,
    downPayment: 1000,
    durationMonths: 2,
    agreementDate: '2026-12-10',
    firstDueDate: '2026-12-15',
    isCancelled: true,
  });

  // 4) ag-returned-sale (linked to returned sale sa-ret -> MUST be ignored everywhere even if isCancelled is false)
  const agReturnedSale = makeAgreement({
    id: 'ag-ret-sale',
    branchId: 'br-a',
    saleId: 'sa-ret',
    customerId: 'cust-a',
    customerName: 'Customer A',
    totalPurchaseAmount: 4000,
    downPayment: 1000,
    durationMonths: 2,
    agreementDate: '2026-12-10',
    firstDueDate: '2026-12-15',
  });

  // 5) ag-b1 in Branch B: 6,000 purchase, 1,500 down, 4,500 balance over 3 months (1,500/mo), firstDueDate 2026-12-10 (today)
  const agB1 = makeAgreement({
    id: 'ag-b1',
    branchId: 'br-b',
    saleId: 'sb-inst-1',
    customerId: 'cust-b',
    customerName: 'Customer B',
    totalPurchaseAmount: 6000,
    downPayment: 1500,
    durationMonths: 3,
    agreementDate: '2026-12-10',
    firstDueDate: '2026-12-10',
    paidTowardBalance: 500, // Row1 (1,500) -> 1,000 remaining due TODAY; Row2 (1,500) + Row3 (1,500) = 3,000 future
  });

  // 6) ag-unauth in Unauthorized Branch C
  const agUnauth = makeAgreement({
    id: 'ag-unauth',
    branchId: 'br-unauth',
    saleId: 'sc-unauth',
    customerId: 'cust-unauth',
    customerName: 'Unauth Customer',
    totalPurchaseAmount: 50000,
    downPayment: 10000,
    durationMonths: 4,
    agreementDate: '2026-12-10',
    firstDueDate: '2026-12-10',
  });

  const installmentAgreements: InstallmentAgreement[] = [
    agA1,
    agA2,
    agCancelled,
    agReturnedSale,
    agB1,
    agUnauth,
  ];

  const installmentPayments: InstallmentPaymentRecord[] = [
    {
      id: 'ip-1',
      businessId: 'biz-1',
      agreementId: 'ag-a1',
      agreementCode: 'INS-ag-a1',
      customerId: 'cust-a',
      customerName: 'Customer A',
      paymentDate: '2026-12-01',
      amount: 3000,
      paymentMethod: 'cash',
      accountId: 'acc-1',
      receiptNumber: 'REC-1',
      collectedBy: 'Admin',
      status: 'posted',
      clientTxId: 'tx-dup-check',
      createdAt: '2026-12-01T12:00:00+06:00',
    },
    // Duplicate id/clientTxId payment -> must NOT double-count!
    {
      id: 'ip-1-dup',
      businessId: 'biz-1',
      agreementId: 'ag-a1',
      agreementCode: 'INS-ag-a1',
      customerId: 'cust-a',
      customerName: 'Customer A',
      paymentDate: '2026-12-01',
      amount: 3000,
      paymentMethod: 'cash',
      accountId: 'acc-1',
      receiptNumber: 'REC-1-DUP',
      collectedBy: 'Admin',
      status: 'posted',
      clientTxId: 'tx-dup-check',
      createdAt: '2026-12-01T12:00:00+06:00',
    },
    // Reversed payment -> must NOT count!
    {
      id: 'ip-rev',
      businessId: 'biz-1',
      agreementId: 'ag-a1',
      agreementCode: 'INS-ag-a1',
      customerId: 'cust-a',
      customerName: 'Customer A',
      paymentDate: '2026-12-02',
      amount: 1000,
      paymentMethod: 'cash',
      accountId: 'acc-1',
      receiptNumber: 'REC-REV',
      collectedBy: 'Admin',
      status: 'reversed',
      createdAt: '2026-12-02T12:00:00+06:00',
    },
    // Payment belonging to cancelled/voided agreement -> must NOT count!
    {
      id: 'ip-cancelled',
      businessId: 'biz-1',
      agreementId: 'ag-cancelled',
      agreementCode: 'INS-ag-cancelled',
      customerId: 'cust-a',
      customerName: 'Customer A',
      paymentDate: '2026-12-10',
      amount: 999,
      paymentMethod: 'cash',
      accountId: 'acc-1',
      receiptNumber: 'REC-CANC',
      collectedBy: 'Admin',
      status: 'posted',
      createdAt: '2026-12-10T12:00:00+06:00',
    },
    // Branch B EMI payment
    {
      id: 'ip-b1',
      businessId: 'biz-1',
      agreementId: 'ag-b1',
      agreementCode: 'INS-ag-b1',
      customerId: 'cust-b',
      customerName: 'Customer B',
      paymentDate: '2026-12-10',
      amount: 500,
      paymentMethod: 'bkash',
      accountId: 'acc-b',
      receiptNumber: 'REC-B1',
      collectedBy: 'Admin',
      status: 'posted',
      createdAt: '2026-12-10T12:30:00+06:00',
    },
    // Unauthorized branch payment -> must NOT count!
    {
      id: 'ip-unauth',
      businessId: 'biz-1',
      agreementId: 'ag-unauth',
      agreementCode: 'INS-ag-unauth',
      customerId: 'cust-unauth',
      customerName: 'Unauth Customer',
      paymentDate: '2026-12-10',
      amount: 10000,
      paymentMethod: 'cash',
      accountId: 'acc-u',
      receiptNumber: 'REC-U1',
      collectedBy: 'Admin',
      status: 'posted',
      createdAt: '2026-12-10T12:30:00+06:00',
    },
  ];

  const authorizedBranchIds = ['br-a', 'br-b'];
  const products: Product[] = [];
  const purchases: Purchase[] = [];
  const expenses: Expense[] = [];
  const suppliers: Supplier[] = [];
  const accounts: Account[] = [];
  const saleReturns: SaleReturn[] = [];

  // TEST 1: Branch A Isolated Snapshot (Desktop === Mobile === Installment Stats)
  const snapA = computeUnifiedDashboardSnapshot({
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
    activeBranchId: 'br-a',
    authorizedBranchIds,
    range: 'all',
    now,
  });

  // agA1 (10k) + agA2 (4k) = 14,000; excludes cancelled, returned, Branch B, Branch C!
  assert.equal(snapA.installmentKpis.installmentSalesTotal, 14000);
  assert.equal(snapA.installmentKpis.installmentAgreementCount, 2);
  // Down payments: 2,000 + 1,000 = 3,000; EMI: 3,000 (deduped + reversed excluded) => 6,000
  assert.equal(snapA.installmentKpis.downPaymentsCollected, 3000);
  assert.equal(snapA.installmentKpis.installmentPaymentsCollected, 3000);
  assert.equal(snapA.installmentKpis.installmentCollectedTotal, 6000);
  // Remaining Installment Balance: agA1 (5,000) + agA2 (3,000) = 8,000 (excludes 1,200 non-installment opening due & 500 credit sale due!)
  assert.equal(snapA.installmentKpis.remainingInstallmentBalance, 8000);
  assert.equal(snapA.installmentKpis.activeAgreementsCount, 2);
  // Scheduled Receivable Breakdown:
  // Overdue: agA2 Row1 (1,500) -> 1,500
  // Today: agA1 Row2 remaining (1,000) -> 1,000
  // Future: agA1 Row3+Row4 (4,000) + agA2 Row2 (1,500) = 5,500
  // Total = 1,500 + 1,000 + 5,500 = 8,000
  assert.equal(snapA.installmentKpis.overdueScheduledReceivable, 1500);
  assert.equal(snapA.installmentKpis.todayDueScheduledReceivable, 1000);
  assert.equal(snapA.installmentKpis.futureScheduledReceivable, 5500);
  assert.equal(snapA.installmentKpis.scheduledReceivableTotal, 8000);

  // TEST 2: Branch B Isolated Snapshot
  const snapB = computeUnifiedDashboardSnapshot({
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
    activeBranchId: 'br-b',
    authorizedBranchIds,
    range: 'all',
    now,
  });

  assert.equal(snapB.installmentKpis.installmentSalesTotal, 6000);
  assert.equal(snapB.installmentKpis.downPaymentsCollected, 1500);
  assert.equal(snapB.installmentKpis.installmentPaymentsCollected, 500);
  assert.equal(snapB.installmentKpis.installmentCollectedTotal, 2000);
  assert.equal(snapB.installmentKpis.remainingInstallmentBalance, 4000);
  assert.equal(snapB.installmentKpis.overdueScheduledReceivable, 0);
  assert.equal(snapB.installmentKpis.todayDueScheduledReceivable, 1000);
  assert.equal(snapB.installmentKpis.futureScheduledReceivable, 3000);
  assert.equal(snapB.installmentKpis.scheduledReceivableTotal, 4000);

  // TEST 3: 'All Authorized Branches' === exact sum of Branch A + Branch B (zero leak from Unauthorized Branch C)
  const snapAll = computeUnifiedDashboardSnapshot({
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
    authorizedBranchIds,
    range: 'all',
    now,
  });

  assert.equal(
    snapAll.installmentKpis.installmentSalesTotal,
    snapA.installmentKpis.installmentSalesTotal + snapB.installmentKpis.installmentSalesTotal
  );
  assert.equal(
    snapAll.installmentKpis.installmentCollectedTotal,
    snapA.installmentKpis.installmentCollectedTotal + snapB.installmentKpis.installmentCollectedTotal
  );
  assert.equal(
    snapAll.installmentKpis.remainingInstallmentBalance,
    snapA.installmentKpis.remainingInstallmentBalance + snapB.installmentKpis.remainingInstallmentBalance
  );
  assert.equal(
    snapAll.installmentKpis.scheduledReceivableTotal,
    snapA.installmentKpis.scheduledReceivableTotal + snapB.installmentKpis.scheduledReceivableTotal
  );
  assert.equal(
    snapAll.installmentKpis.overdueScheduledReceivable,
    snapA.installmentKpis.overdueScheduledReceivable + snapB.installmentKpis.overdueScheduledReceivable
  );
  assert.equal(
    snapAll.installmentKpis.todayDueScheduledReceivable,
    snapA.installmentKpis.todayDueScheduledReceivable + snapB.installmentKpis.todayDueScheduledReceivable
  );
  assert.equal(
    snapAll.installmentKpis.futureScheduledReceivable,
    snapA.installmentKpis.futureScheduledReceivable + snapB.installmentKpis.futureScheduledReceivable
  );

  // TEST 4: Identical calculation engine guarantee (DashboardView & Seller/Mobile & InstallmentsView call same pure function)
  const directInstallmentStats = computeInstallmentDashboardStats({
    agreements: installmentAgreements,
    payments: installmentPayments,
    sales,
    branchId: 'all',
    mainBranchId: 'br-a',
    authorizedBranchIds,
    range: 'all',
    now,
  });
  assert.deepEqual(snapAll.installmentKpis, directInstallmentStats);

  // TEST 5: Sales Breakdown Accounting & Parity with computeDashboardMetrics (no double counting of EMI collections, exclusions verified)
  // Valid sales in Branch A: sa-1 (1000 net), sa-2 (2500 - 300 refund = 2200 net), sa-inst-1 (10000 net) => Total Net = 13,200
  // Paid: sa-1 (1000) + sa-2 (2000) + sa-inst-1 (2000) = 5,000 (NOT 5,000 + 3,000 EMI!)
  // Due: sa-2 (500) + agA1.remainingDue (5000) = 5,500
  // Returns & Refunds: sa-2 partial (300) + sa-ret full (4000) = 4,300
  // Voided: sa-void (5,000) counted only in voided stats, NOT net sales
  assert.equal(snapA.metrics.salesTotal, 13200);
  assert.equal(snapA.salesBreakdown.totalSalesNet, snapA.metrics.salesTotal);
  assert.equal(snapA.salesBreakdown.salesCount, 3);
  assert.equal(snapA.salesBreakdown.paidTotal, 5000);
  assert.equal(snapA.salesBreakdown.dueTotal, 5500);
  assert.equal(snapA.salesBreakdown.discountsTotal, 200);
  assert.equal(snapA.salesBreakdown.returnsAndRefundsTotal, 4300);
  assert.equal(snapA.salesBreakdown.voidedSalesCount, 1);
  assert.equal(snapA.salesBreakdown.returnedSalesCount, 1);
  assert.equal(snapA.salesBreakdown.cashTotal, 1000);
  assert.equal(snapA.salesBreakdown.bkashTotal, 1000);
  assert.equal(snapA.salesBreakdown.nagadTotal, 1000);
  assert.equal(snapA.salesBreakdown.bankTotal, 2000);
  assert.equal(snapA.salesBreakdown.mixedSalesCount, 1);
  assert.equal(snapA.salesBreakdown.mixedSalesTotal, 2200);

  // Verify Asia/Dhaka date boundary: sa-1 ('2026-12-09T18:30:00Z' === Dec 10 00:30 Dhaka) counts as TODAY;
  // sa-2 ('2026-12-09T17:59:59Z' === Dec 9 23:59 Dhaka) does NOT count as TODAY!
  assert.equal(getLocalDateKey('2026-12-09T18:30:00.000Z'), '2026-12-10');
  assert.equal(getLocalDateKey('2026-12-09T17:59:59.000Z'), '2026-12-09');
  assert.equal(snapA.salesBreakdown.todaySalesTotal, 1000);
  assert.equal(snapA.salesBreakdown.todaySalesCount, 1);

  const yesterdayMatcher = createSalesRangeMatcher('yesterday', now);
  assert.equal(yesterdayMatcher('2026-12-09T17:59:59.000Z'), true);
  assert.equal(yesterdayMatcher('2026-12-09T18:30:00.000Z'), false);

  // TEST 6: Today range Installment KPIs (Branch A has 0 agreements created today, Branch B has agB1 created today)
  const snapAllToday = computeUnifiedDashboardSnapshot({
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
    authorizedBranchIds,
    range: 'today',
    now,
  });
  assert.equal(snapAllToday.installmentKpis.installmentSalesTotal, 6000);
  assert.equal(snapAllToday.installmentKpis.downPaymentsCollected, 1500);
  assert.equal(snapAllToday.installmentKpis.installmentPaymentsCollected, 500);
  assert.equal(snapAllToday.installmentKpis.installmentCollectedTotal, 2000);
  // Balance & scheduled receivable represent open portfolio in active branch scope
  assert.equal(snapAllToday.installmentKpis.remainingInstallmentBalance, 12000);
  assert.equal(snapAllToday.installmentKpis.scheduledReceivableTotal, 12000);

  // TEST 7: Scheduled Receivable excludes unpaid balance > remainingDue (FIFO cap reconciliation)
  const mismatchedAgr: InstallmentAgreement = {
    ...agA1,
    id: 'ag-mismatch',
    remainingDue: 1500, // Even if schedule rows have 5000 unpaid, scheduled receivable caps strictly at remainingDue!
  };
  const cappedBreakdown = computeInstallmentScheduledReceivableBreakdown({
    installmentAgreements: [mismatchedAgr],
    sales,
    todayIso: todayDhaka,
  });
  assert.equal(cappedBreakdown.scheduledReceivableTotal, 1500);

  // TEST 8: Restricted single-branch staff NEVER leaks another branch even if 'all' is requested
  const restrictedScope = resolveBranchScope({
    branches,
    activeBranchId: 'all',
    authorizedBranchIds: ['br-b'],
  });
  assert.equal(restrictedScope.isAllBranches, false);
  assert.equal(restrictedScope.effectiveBranchId, 'br-b');
  assert.equal(
    matchesBranchFilter('br-a', restrictedScope.effectiveBranchId, restrictedScope.mainBranchId, {
      authorizedBranchIds: restrictedScope.authorizedBranchIds,
    }),
    false
  );
  assert.equal(
    matchesBranchFilter('br-b', restrictedScope.effectiveBranchId, restrictedScope.mainBranchId, {
      authorizedBranchIds: restrictedScope.authorizedBranchIds,
    }),
    true
  );

  // TEST 9: Direct computeSalesBreakdownMetrics parity with All-Time totalSalesNet across Authorized Branches
  const allBreakdown = computeSalesBreakdownMetrics({
    sales,
    installmentAgreements,
    branches,
    activeBranchId: 'all',
    authorizedBranchIds,
    range: 'all',
    now,
  });
  const allMetrics = computeDashboardMetrics({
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
    authorizedBranchIds,
    branchId: 'all',
    range: 'all',
    now,
  });
  assert.equal(allBreakdown.totalSalesNet, allMetrics.salesTotal);
  assert.equal(allBreakdown.totalSalesNet, 19200); // 13,200 (Br A) + 6,000 (Br B); excludes voided, returned, Br C!

  console.log('ALL INSTALLMENT & SALES DASHBOARD CONSISTENCY TESTS PASSED!');
}

runSuite();
