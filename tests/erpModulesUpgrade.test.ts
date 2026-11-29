import assert from 'node:assert/strict';
import {
  addDaysToIsoDate,
  buildUnifiedDueReceivables,
  classifyDueStatus,
  computeDueSummaryMetrics,
  computeOverdueDays,
  filterDueReceivables,
} from '../src/utils/dueManagementUtils';
import {
  buildApprovalPayloads,
  detectBelowFloorItems,
  resetViolatedItemsToSafePrice,
} from '../src/utils/minPriceUtils';
import {
  detectOfflineSaleConflicts,
  generateOfflineInvoiceNumber,
  offlineSyncDb,
  setOfflineQueueStorageAdapterForTests,
} from '../src/utils/offlineSyncDb';
import {
  Customer,
  InstallmentAgreement,
  Product,
  Sale,
  SaleItem,
} from '../src/types';

// Ensure localStorage mock exists in Node
const memStorage = new Map<string, string>();
if (typeof (globalThis as any).localStorage === 'undefined') {
  (globalThis as any).localStorage = {
    getItem: (k: string) => memStorage.get(k) ?? null,
    setItem: (k: string, v: string) => memStorage.set(k, String(v)),
    removeItem: (k: string) => memStorage.delete(k),
    clear: () => memStorage.clear(),
  };
}

// ============================================================================
// MODULE 1 TESTS: Customer Due Date & Smart Due Management
// ============================================================================

const todayIso = '2026-11-29';

// 1.1 Overdue days calculation boundaries
assert.equal(computeOverdueDays('2026-11-24', 500, todayIso), 5);
assert.equal(computeOverdueDays('2026-11-29', 500, todayIso), 0);
assert.equal(computeOverdueDays('2026-12-05', 500, todayIso), 0);
assert.equal(computeOverdueDays('2026-11-01', 0, todayIso), 0); // Settled due never reports overdue
assert.equal(computeOverdueDays(undefined, 500, todayIso), 0);

// 1.2 Auto-status classification for all 5 categories
assert.equal(
  classifyDueStatus({ originalAmount: 1000, paidAmount: 1000, remainingDue: 0, dueDate: '2026-11-01', todayIso }),
  'Fully Paid'
);
assert.equal(
  classifyDueStatus({ originalAmount: 1000, paidAmount: 200, remainingDue: 800, dueDate: '2026-11-20', todayIso }),
  'Overdue'
);
assert.equal(
  classifyDueStatus({ originalAmount: 1000, paidAmount: 0, remainingDue: 1000, dueDate: '2026-11-29', todayIso }),
  'Today Due'
);
assert.equal(
  classifyDueStatus({ originalAmount: 1000, paidAmount: 300, remainingDue: 700, dueDate: '2026-12-10', todayIso }),
  'Partially Paid'
);
assert.equal(
  classifyDueStatus({ originalAmount: 1000, paidAmount: 0, remainingDue: 1000, dueDate: '2026-12-10', todayIso }),
  'Upcoming Due'
);

// 1.3 Unified Receivables: Zero double-counting of installment-linked sales
const testCustomers: Customer[] = [
  {
    id: 'cust-1',
    customerCode: 'C-001',
    name: 'Rahim Hossain',
    mobile: '01711111111',
    customerType: 'retail',
    openingDue: 0,
    currentDue: 9500,
    creditLimit: 50000,
    totalPurchase: 12000,
    totalPaid: 2500,
    createdAt: '2026-10-01T10:00:00Z',
  },
  {
    id: 'cust-2',
    customerCode: 'C-002',
    name: 'Karim Uddin',
    mobile: '01822222222',
    customerType: 'retail',
    openingDue: 0,
    currentDue: 1200,
    creditLimit: 25000,
    totalPurchase: 2100,
    totalPaid: 900,
    createdAt: '2026-10-02T10:00:00Z',
  },
];

const testSales: Sale[] = [
  // Overdue credit sale (12 days overdue)
  {
    id: 'sale-overdue',
    invoiceNumber: 'INV-1001',
    date: '2026-11-01',
    customerId: 'cust-1',
    customerName: 'Rahim Hossain',
    customerMobile: '01711111111',
    items: [],
    subtotal: 2000,
    discount: 0,
    vatTaxRate: 0,
    vatTaxAmount: 0,
    total: 2000,
    paid: 500,
    due: 1500,
    dueDate: '2026-11-17',
    paymentMethod: 'due',
    payments: [{ method: 'cash', amount: 500 }],
    servedBy: 'Cashier 1',
    status: 'partial',
    branchId: 'branch-1',
  },
  // Today due credit sale
  {
    id: 'sale-today',
    invoiceNumber: 'INV-1002',
    date: '2026-11-15',
    customerId: 'cust-2',
    customerName: 'Karim Uddin',
    customerMobile: '01822222222',
    items: [],
    subtotal: 1200,
    discount: 0,
    vatTaxRate: 0,
    vatTaxAmount: 0,
    total: 1200,
    paid: 0,
    due: 1200,
    dueDate: '2026-11-29',
    paymentMethod: 'due',
    payments: [],
    servedBy: 'Cashier 1',
    status: 'due',
    branchId: 'branch-1',
  },
  // Installment-linked POS sale (MUST BE EXCLUDED from credit_sale list because installmentAgreements tracks it)
  {
    id: 'sale-inst-linked',
    invoiceNumber: 'INV-1003',
    date: '2026-11-10',
    customerId: 'cust-1',
    customerName: 'Rahim Hossain',
    items: [],
    subtotal: 10000,
    discount: 0,
    vatTaxRate: 0,
    vatTaxAmount: 0,
    total: 10000,
    paid: 2000,
    due: 8000,
    paymentMethod: 'due',
    payments: [{ method: 'cash', amount: 2000 }],
    servedBy: 'Cashier 1',
    status: 'partial',
    branchId: 'branch-1',
  },
  // Fully paid credit sale with dueDate history
  {
    id: 'sale-settled',
    invoiceNumber: 'INV-1004',
    date: '2026-10-20',
    customerId: 'cust-2',
    customerName: 'Karim Uddin',
    items: [],
    subtotal: 900,
    discount: 0,
    vatTaxRate: 0,
    vatTaxAmount: 0,
    total: 900,
    paid: 900,
    due: 0,
    dueDate: '2026-11-05',
    paymentMethod: 'due',
    payments: [{ method: 'cash', amount: 900 }],
    servedBy: 'Cashier 1',
    status: 'paid',
    branchId: 'branch-1',
  },
];

const testAgreements: InstallmentAgreement[] = [
  {
    id: 'agr-1',
    agreementCode: 'INST-2026-001',
    businessId: 'biz-1',
    branchId: 'branch-1',
    customerId: 'cust-1',
    customerCode: 'C-001',
    customerName: 'Rahim Hossain',
    customerMobile: '01711111111',
    saleId: 'sale-inst-linked',
    invoiceNumber: 'INV-1003',
    items: [],
    totalPurchaseAmount: 10000,
    downPayment: 2000,
    installmentBalance: 8000,
    durationMonths: 4,
    monthlyInstallment: 2000,
    firstDueDate: '2026-12-10',
    nextDueDate: '2026-12-10',
    lastPaymentDate: '2027-03-10',
    totalPaidAmount: 2000,
    installmentsPaid: 0,
    remainingDue: 8000,
    overdueAmount: 0,
    schedule: [
      {
        installmentNumber: 1,
        labelEn: '1st Installment',
        labelBn: '১ম কিস্তি',
        dueDate: '2026-12-10',
        amount: 2000,
        paidAmount: 0,
        status: 'due',
      },
    ],
    status: 'partial',
    agreementDate: '2026-11-10',
    createdAt: '2026-11-10T10:00:00Z',
    updatedAt: '2026-11-10T10:00:00Z',
  },
];

const unified = buildUnifiedDueReceivables({
  sales: testSales,
  installmentAgreements: testAgreements,
  customers: testCustomers,
  todayIso,
});

// Verify zero double counting: 4 items total (sale-overdue, sale-today, sale-settled, agr-1) - sale-inst-linked is NOT duplicated!
assert.equal(unified.length, 4);
assert.equal(unified.some(r => r.sourceType === 'credit_sale' && r.sourceId === 'sale-inst-linked'), false);
assert.equal(unified.some(r => r.sourceType === 'installment' && r.linkedSaleId === 'sale-inst-linked'), true);

// Sorting: Overdue first -> Today Due -> Partially Paid / Upcoming -> Fully Paid
assert.equal(unified[0].sourceId, 'sale-overdue');
assert.equal(unified[0].overdueDays, 12);
assert.equal(unified[1].sourceId, 'sale-today');
assert.equal(unified[2].sourceId, 'agr-1');
assert.equal(unified[2].status, 'Partially Paid');
assert.equal(unified[3].sourceId, 'sale-settled');
assert.equal(unified[3].status, 'Fully Paid');

// Summary KPI metrics (excludes Fully Paid)
const metrics = computeDueSummaryMetrics(unified);
assert.equal(metrics.totalReceivable, 1500 + 1200 + 8000);
assert.equal(metrics.totalOverdue, 1500);
assert.equal(metrics.todaysDue, 1200);
assert.equal(metrics.upcomingDue, 8000);
assert.equal(metrics.overdueCount, 1);
assert.equal(metrics.todayCount, 1);

// Filters: active vs all, overdue duration 8-30 days, customer filter, date range
assert.equal(filterDueReceivables(unified, { statusFilter: 'active' }).length, 3);
assert.equal(filterDueReceivables(unified, { statusFilter: 'all' }).length, 4);
assert.equal(filterDueReceivables(unified, { overdueDuration: '8-30', statusFilter: 'all' }).length, 1);
assert.equal(filterDueReceivables(unified, { overdueDuration: '1-7', statusFilter: 'all' }).length, 0);
assert.equal(filterDueReceivables(unified, { customerId: 'cust-2', statusFilter: 'active' }).length, 1);
assert.equal(addDaysToIsoDate('2026-11-29', 7), '2026-12-06');

// ============================================================================
// MODULE 2 TESTS: Min Safe Price Protection
// ============================================================================

const prodShirt: Product = {
  id: 'prod-1',
  name: 'Premium Oxford Shirt',
  code: 'SHIRT-001',
  category: 'Shirts',
  purchasePrice: 900,
  salePrice: 1500,
  minSalePrice: 1200,
  currentStock: 20,
  minStockAlert: 3,
  unit: 'pcs',
  barcode: 'SHIRT-001',
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
};

const prodBelt: Product = {
  id: 'prod-2',
  name: 'Leather Belt',
  code: 'BELT-001',
  category: 'Accessories',
  purchasePrice: 400,
  salePrice: 800,
  minSalePrice: 650,
  currentStock: 10,
  minStockAlert: 2,
  unit: 'pcs',
  barcode: 'BELT-001',
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
};

const prodNoFloor: Product = {
  id: 'prod-3',
  name: 'Gift Box',
  code: 'BOX-001',
  category: 'Accessories',
  purchasePrice: 50,
  salePrice: 100,
  minSalePrice: 0,
  currentStock: 50,
  minStockAlert: 5,
  unit: 'pcs',
  barcode: 'BOX-001',
  createdAt: '2026-10-01T00:00:00Z',
  updatedAt: '2026-10-01T00:00:00Z',
};

const cartItems: SaleItem[] = [
  // Violating by unit price & discount: (1100 * 2 - 100) / 2 = 1050 < 1200
  {
    productId: 'prod-1',
    productName: 'Premium Oxford Shirt',
    sku: 'SHIRT-001',
    quantity: 2,
    unitPrice: 1100,
    purchasePrice: 900,
    discount: 100,
    total: 2100,
  },
  // Safe standalone item: (800 * 1 - 100) = 700 >= 650
  {
    productId: 'prod-2',
    productName: 'Leather Belt',
    sku: 'BELT-001',
    quantity: 1,
    unitPrice: 800,
    purchasePrice: 400,
    discount: 100,
    total: 700,
  },
  // Combo line component: must not trigger false positive even if pro-rated below floor
  {
    productId: 'prod-1',
    productName: 'Premium Oxford Shirt (Combo)',
    sku: 'SHIRT-001',
    quantity: 1,
    unitPrice: 950,
    purchasePrice: 900,
    discount: 0,
    total: 950,
    comboOfferId: 'combo-1',
  },
  // Zero floor product
  {
    productId: 'prod-3',
    productName: 'Gift Box',
    sku: 'BOX-001',
    quantity: 1,
    unitPrice: 50,
    purchasePrice: 50,
    discount: 0,
    total: 50,
  },
];

const violations = detectBelowFloorItems(cartItems, [prodShirt, prodBelt, prodNoFloor]);
assert.equal(violations.length, 1);
assert.equal(violations[0].productId, 'prod-1');
assert.equal(violations[0].minSafePrice, 1200);
assert.equal(violations[0].actualUnitPrice, 1050);
assert.equal(violations[0].shortfallPerUnit, 150);
assert.equal(violations[0].shortfallTotal, 300);

// Adjust Selling Price resets only the violating standalone line item
const adjustedItems = resetViolatedItemsToSafePrice(cartItems, [prodShirt, prodBelt, prodNoFloor]);
assert.equal(adjustedItems[0].unitPrice, 1200);
assert.equal(adjustedItems[0].discount, 0);
assert.equal(adjustedItems[0].total, 2400);
assert.equal(adjustedItems[1].total, 700); // Untouched
assert.equal(detectBelowFloorItems(adjustedItems, [prodShirt, prodBelt, prodNoFloor]).length, 0);

// Build audit payloads
const payloads = buildApprovalPayloads(violations, 'Regular VIP customer negotiation');
assert.equal(payloads.length, 1);
assert.equal(payloads[0].originalMinSafePrice, 1200);
assert.equal(payloads[0].actualSellingPrice, 1050);
assert.equal(payloads[0].reasonForApproval, 'Regular VIP customer negotiation');

// ============================================================================
// MODULE 3 & 4 TESTS: Offline Sync Queue (FIFO, Sanitization, Conflicts, Refresh Invariant)
// ============================================================================

async function runOfflineTests() {
  setOfflineQueueStorageAdapterForTests(null); // Use built-in memory adapter in Node

  const invNo = generateOfflineInvoiceNumber(new Date('2026-11-29T10:00:00Z'));
  assert.ok(invNo.startsWith('OFF-261129-'));

  const saleA: Sale = {
    id: 'off-1',
    invoiceNumber: '',
    date: '2026-11-29T09:00:00.000Z',
    customerName: 'Offline Buyer A',
    items: [
      {
        productId: 'prod-1',
        productName: 'Premium Oxford Shirt',
        sku: 'SHIRT-001',
        quantity: 25,
        unitPrice: 1500,
        purchasePrice: 900,
        discount: 0,
        total: 37500,
      },
    ],
    subtotal: 37500,
    discount: 0,
    vatTaxRate: 0,
    vatTaxAmount: 0,
    total: 37500,
    paid: 37500,
    due: 0,
    paymentMethod: 'cash',
    payments: [{ method: 'cash', amount: 37500 }],
    servedBy: 'Cashier 1',
    status: 'paid',
    branchId: 'branch-1',
  };

  const saleB: Sale = {
    ...saleA,
    id: 'off-2',
    date: '2026-11-29T09:05:00.000Z',
    customerName: 'Offline Buyer B',
    items: [
      {
        productId: 'prod-2',
        productName: 'Leather Belt',
        sku: 'BELT-001',
        quantity: 2,
        unitPrice: 800,
        purchasePrice: 400,
        discount: 0,
        total: 1600,
      },
    ],
    subtotal: 1600,
    total: 1600,
    paid: 1600,
    payments: [{ method: 'cash', amount: 1600 }],
  };

  const queuedA = await offlineSyncDb.enqueueSale({
    businessId: 'biz-test',
    branchId: 'branch-1',
    sale: saleA,
    createdBy: 'Cashier 1',
  });
  const queuedB = await offlineSyncDb.enqueueSale({
    businessId: 'biz-test',
    branchId: 'branch-1',
    sale: saleB,
    createdBy: 'Cashier 1',
  });

  // Verify FIFO ordering and collision-safe OFF- prefix
  const listed = await offlineSyncDb.listByBusiness('biz-test');
  assert.equal(listed.length, 2);
  assert.equal(listed[0].offlineTxId, queuedA.offlineTxId);
  assert.equal(listed[1].offlineTxId, queuedB.offlineTxId);
  assert.ok(listed[0].invoiceNumber.startsWith('OFF-'));
  assert.equal(listed[0].sale.isOfflineSale, true);

  // Verify Admin PIN stripping invariant: adminOverridePinForSync must NEVER persist to storage
  await offlineSyncDb.updateEntry({
    ...queuedB,
    adminOverridePinForSync: '9999',
  });
  const afterUpdate = await offlineSyncDb.listByBusiness('biz-test');
  const storedB = afterUpdate.find(e => e.offlineTxId === queuedB.offlineTxId)!;
  assert.equal(storedB.adminOverridePinForSync, undefined);

  // Conflict detection: prod-1 has 20 stock, saleA requested 25 -> shortage conflict; saleB has sufficient stock
  const conflictsA = detectOfflineSaleConflicts(queuedA, [prodShirt, prodBelt]);
  assert.equal(conflictsA.length, 1);
  assert.equal(conflictsA[0].productId, 'prod-1');
  assert.equal(conflictsA[0].requiredQty, 25);
  assert.equal(conflictsA[0].availableStock, 20);

  const conflictsB = detectOfflineSaleConflicts(queuedB, [prodShirt, prodBelt]);
  assert.equal(conflictsB.length, 0);

  // Cleanup / remove entry
  await offlineSyncDb.removeEntry(queuedA.offlineTxId);
  await offlineSyncDb.removeEntry(queuedB.offlineTxId);
  const finalListed = await offlineSyncDb.listByBusiness('biz-test');
  assert.equal(finalListed.length, 0);
}

runOfflineTests().then(() => {
  console.log('ALL ERP MODULES UPGRADE TESTS PASSED');
});
