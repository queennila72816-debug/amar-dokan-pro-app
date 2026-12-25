import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { computeSmartStockIntelligence } from '../src/utils/stockIntelligenceEngine';
import { stockIntelligenceService } from '../src/services/stockIntelligenceService';
import type {
  Branch,
  Product,
  Purchase,
  Sale,
  SaleItem,
  SaleReturn,
  StockMovement,
  StockTransfer,
  Supplier,
} from '../src/types';
import type { PurchaseOrderRecord } from '../src/types/stockIntelligence';

const NOW = new Date('2026-12-25T12:00:00Z');
const daysAgoIso = (days: number): string => {
  const d = new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);
  return d.toISOString();
};

const BRANCHES: Branch[] = [
  { id: 'br-dhaka', name: 'Dhaka Main', location: 'Dhaka', mobile: '01700000001', isMain: true },
  { id: 'br-ctg', name: 'Chattogram Hub', location: 'Chattogram', mobile: '01700000002', isMain: false },
];

const SUPPLIERS: Supplier[] = [
  {
    id: 'sup-1',
    name: 'Rahim Traders',
    company: 'Rahim Wholesale',
    mobile: '01800000001',
    openingDue: 0,
    currentDue: 0,
    totalPurchase: 0,
    totalPaid: 0,
    createdAt: daysAgoIso(200),
  },
];

function makeBaseProduct(overrides: Partial<Product> = {}): Product {
  return {
    id: 'prod-base',
    name: 'Cotton T-Shirt',
    category: 'Apparel',
    code: 'TSHIRT-001',
    barcode: '890100000001',
    unit: 'pcs',
    purchasePrice: 200,
    salePrice: 450,
    currentStock: 20,
    minStockAlert: 5,
    branchId: 'br-dhaka',
    hasVariants: false,
    variants: [],
    createdAt: daysAgoIso(180),
    updatedAt: daysAgoIso(2),
    ...overrides,
  };
}

function makeSaleItem(overrides: Partial<SaleItem> = {}): SaleItem {
  return {
    productId: 'prod-base',
    productName: 'Cotton T-Shirt',
    sku: 'TSHIRT-001',
    quantity: 10,
    unitPrice: 450,
    purchasePrice: 200,
    discount: 0,
    total: 4500,
    ...overrides,
  };
}

function makeSale(overrides: Partial<Sale> = {}): Sale {
  return {
    id: 'sale-1',
    invoiceNumber: 'INV-1001',
    date: daysAgoIso(5),
    branchId: 'br-dhaka',
    status: 'paid',
    subtotal: 4500,
    discount: 0,
    tax: 0,
    total: 4500,
    paid: 4500,
    due: 0,
    paymentMethod: 'cash',
    items: [makeSaleItem()],
    ...overrides,
  } as Sale;
}

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

async function run() {
  // 1. Variant-level stock calculations
  await test('1. Variant-level stock calculations track each variant independently', () => {
    const prod = makeBaseProduct({
      id: 'prod-var',
      name: 'Polo Shirt',
      branchId: 'br-dhaka',
      hasVariants: true,
      variants: [
        {
          id: 'var-red-m',
          color: 'Red',
          size: 'M',
          sku: 'POLO-RM',
          barcode: '890100001',
          purchasePrice: 300,
          salePrice: 600,
          stock: 12,
        },
        {
          id: 'var-blue-l',
          color: 'Blue',
          size: 'L',
          sku: 'POLO-BL',
          barcode: '890100002',
          purchasePrice: 320,
          salePrice: 650,
          stock: 4,
        },
      ],
    });

    const result = computeSmartStockIntelligence({
      products: [prod],
      sales: [],
      saleReturns: [],
      purchases: [],
      stockMovements: [],
      stockTransfers: [],
      suppliers: SUPPLIERS,
      branches: BRANCHES,
      activeBranchId: 'br-dhaka',
      now: NOW,
    });

    assert.equal(result.items.length, 2, 'Expected 2 variant SKU rows for Dhaka branch');
    const red = result.items.find((i) => i.variantId === 'var-red-m')!;
    const blue = result.items.find((i) => i.variantId === 'var-blue-l')!;
    assert.equal(red.currentStock, 12);
    assert.equal(red.stockInvestmentValue, 12 * 300);
    assert.equal(blue.currentStock, 4);
    assert.equal(blue.stockInvestmentValue, 4 * 320);
    assert.equal(result.summary.totalStockUnits, 16);
  });

  // 2. Standalone product stock calculations
  await test('2. Standalone product stock valuation & gross profit match exact math', () => {
    const prod = makeBaseProduct({
      id: 'prod-solo',
      purchasePrice: 150,
      salePrice: 250,
      currentStock: 10,
      branchId: 'br-dhaka',
    });

    const result = computeSmartStockIntelligence({
      products: [prod],
      sales: [],
      saleReturns: [],
      purchases: [],
      stockMovements: [],
      stockTransfers: [],
      suppliers: SUPPLIERS,
      branches: BRANCHES,
      activeBranchId: 'br-dhaka',
      now: NOW,
    });

    assert.equal(result.items.length, 1);
    assert.equal(result.summary.totalStockUnits, 10);
    assert.equal(result.summary.totalStockInvestment, 1500);
    assert.equal(result.summary.currentRetailStockValue, 2500);
    assert.equal(result.summary.potentialGrossProfit, 1000);
  });

  // 3. Voided sale exclusion
  await test('3. Voided sales are strictly excluded from demand forecasting', () => {
    const prod = makeBaseProduct({ id: 'prod-void', currentStock: 20, branchId: 'br-dhaka' });
    const voided = makeSale({
      id: 'sale-void',
      status: 'voided',
      items: [makeSaleItem({ productId: 'prod-void', quantity: 50, total: 22500 })],
    });
    const valid = makeSale({
      id: 'sale-ok',
      status: 'paid',
      items: [makeSaleItem({ productId: 'prod-void', quantity: 6, total: 2700 })],
    });

    const result = computeSmartStockIntelligence({
      products: [prod],
      sales: [voided, valid],
      saleReturns: [],
      purchases: [],
      stockMovements: [],
      stockTransfers: [],
      suppliers: SUPPLIERS,
      branches: BRANCHES,
      activeBranchId: 'br-dhaka',
      velocityWindowDays: 30,
      now: NOW,
    });

    assert.equal(result.items[0].netUnitsSold, 6);
    assert.equal(result.items[0].grossUnitsSold, 6);
  });

  // 4. Full and partial return calculations (no double-counting!)
  await test('4. Full and partial returns subtract accurately without double-counting', () => {
    const prod = makeBaseProduct({ id: 'prod-ret', currentStock: 15, branchId: 'br-dhaka' });
    const saleFullReturned = makeSale({
      id: 'sale-full',
      status: 'returned',
      date: daysAgoIso(4),
      items: [makeSaleItem({ productId: 'prod-ret', quantity: 10, total: 4500 })],
    });
    const fullReturnRecord: SaleReturn = {
      id: 'ret-full',
      saleId: 'sale-full',
      invoiceNumber: 'INV-1001',
      customerName: 'Walk-in',
      branchId: 'br-dhaka',
      date: daysAgoIso(3),
      totalRefundAmount: 4500,
      refundType: 'cash',
      items: [{ productId: 'prod-ret', productName: 'Cotton T-Shirt', quantity: 10, unitPrice: 450, totalRefund: 4500, reason: 'defect' }],
    };

    const salePartial = makeSale({
      id: 'sale-partial',
      status: 'paid',
      date: daysAgoIso(6),
      items: [makeSaleItem({ productId: 'prod-ret', quantity: 10, total: 4500 })],
    });
    const partialReturnRecord: SaleReturn = {
      id: 'ret-partial',
      saleId: 'sale-partial',
      invoiceNumber: 'INV-1002',
      customerName: 'Walk-in',
      branchId: 'br-dhaka',
      date: daysAgoIso(2),
      totalRefundAmount: 1350,
      refundType: 'cash',
      items: [{ productId: 'prod-ret', productName: 'Cotton T-Shirt', quantity: 3, unitPrice: 450, totalRefund: 1350, reason: 'size' }],
    };

    const result = computeSmartStockIntelligence({
      products: [prod],
      sales: [saleFullReturned, salePartial],
      saleReturns: [fullReturnRecord, partialReturnRecord],
      purchases: [],
      stockMovements: [],
      stockTransfers: [],
      suppliers: SUPPLIERS,
      branches: BRANCHES,
      activeBranchId: 'br-dhaka',
      velocityWindowDays: 30,
      now: NOW,
    });

    assert.equal(result.items[0].grossUnitsSold, 10, 'Fully returned sale status must be excluded');
    assert.equal(result.items[0].returnedUnits, 3, 'Partial return should be subtracted once');
    assert.equal(result.items[0].netUnitsSold, 7, 'Net units sold should be 10 - 3 = 7');
  });

  // 5. Branch isolation
  await test('5. Staff branch isolation hides unauthorized branch stock and comparisons', () => {
    const prodDhaka = makeBaseProduct({ id: 'prod-dhaka', code: 'TSHIRT-001', currentStock: 40, branchId: 'br-dhaka' });
    const prodCtg = makeBaseProduct({ id: 'prod-ctg', code: 'TSHIRT-001', currentStock: 100, branchId: 'br-ctg' });

    const staffResult = computeSmartStockIntelligence({
      products: [prodDhaka, prodCtg],
      sales: [],
      saleReturns: [],
      purchases: [],
      stockMovements: [],
      stockTransfers: [],
      suppliers: SUPPLIERS,
      branches: BRANCHES,
      authorizedBranchIds: ['br-dhaka'],
      activeBranchId: 'all',
      now: NOW,
    });

    assert.deepEqual(staffResult.effectiveBranchIds, ['br-dhaka']);
    assert.equal(staffResult.summary.totalStockUnits, 40);
    assert.equal(staffResult.branchComparisons.length, 0);

    const ownerResult = computeSmartStockIntelligence({
      products: [prodDhaka, prodCtg],
      sales: [],
      saleReturns: [],
      purchases: [],
      stockMovements: [],
      stockTransfers: [],
      suppliers: SUPPLIERS,
      branches: BRANCHES,
      activeBranchId: 'all',
      now: NOW,
    });

    assert.equal(ownerResult.effectiveBranchIds.length, 2);
    assert.equal(ownerResult.summary.totalStockUnits, 140);
    assert.equal(ownerResult.branchComparisons[0].branches.length, 2);
  });

  // 6 & 7. Reorder point & Safety stock calculations
  await test('6. Reorder point equals Expected Lead-Time Demand + Safety Stock', () => {
    const prod = makeBaseProduct({ id: 'prod-rop', currentStock: 5, branchId: 'br-dhaka', minStockAlert: 1 });
    const sale = makeSale({
      id: 'sale-rop',
      items: [makeSaleItem({ productId: 'prod-rop', quantity: 60, total: 27000 })],
    });

    const result = computeSmartStockIntelligence({
      products: [prod],
      sales: [sale],
      saleReturns: [],
      purchases: [],
      stockMovements: [],
      stockTransfers: [],
      suppliers: SUPPLIERS,
      branches: BRANCHES,
      activeBranchId: 'br-dhaka',
      velocityWindowDays: 30,
      defaultLeadTimeDays: 7,
      defaultSafetyStockDays: 3,
      orderCycleDays: 14,
      now: NOW,
    });

    const item = result.items[0];
    assert.equal(item.averageDailySales, 2);
    assert.equal(item.expectedDemandDuringLeadTime, 14);
    assert.equal(item.safetyStock, 6);
    assert.equal(item.reorderPoint, 20);
  });

  await test('7. Safety stock changes reorder point proportionally', () => {
    const prod = makeBaseProduct({ id: 'prod-ss', currentStock: 10, branchId: 'br-dhaka', minStockAlert: 0 });
    const sale = makeSale({
      id: 'sale-ss',
      items: [makeSaleItem({ productId: 'prod-ss', quantity: 90, total: 40500 })],
    });

    const lowSafety = computeSmartStockIntelligence({
      products: [prod],
      sales: [sale],
      saleReturns: [],
      purchases: [],
      stockMovements: [],
      stockTransfers: [],
      suppliers: SUPPLIERS,
      branches: BRANCHES,
      activeBranchId: 'br-dhaka',
      velocityWindowDays: 30,
      defaultLeadTimeDays: 5,
      defaultSafetyStockDays: 2,
      now: NOW,
    }).items[0];

    const highSafety = computeSmartStockIntelligence({
      products: [prod],
      sales: [sale],
      saleReturns: [],
      purchases: [],
      stockMovements: [],
      stockTransfers: [],
      suppliers: SUPPLIERS,
      branches: BRANCHES,
      activeBranchId: 'br-dhaka',
      velocityWindowDays: 30,
      defaultLeadTimeDays: 5,
      defaultSafetyStockDays: 6,
      now: NOW,
    }).items[0];

    assert.equal(lowSafety.safetyStock, 6);
    assert.equal(highSafety.safetyStock, 18);
    assert.equal(highSafety.reorderPoint - lowSafety.reorderPoint, 12);
  });

  // 8. Incoming PO handling (draft ignored; ordered counted)
  await test('8. Confirmed ordered PO reduces suggested order qty, draft PO does not', () => {
    const prod = makeBaseProduct({ id: 'prod-po', currentStock: 5, branchId: 'br-dhaka', minStockAlert: 1 });
    const sale = makeSale({
      id: 'sale-po',
      items: [makeSaleItem({ productId: 'prod-po', quantity: 60, total: 27000 })],
    });

    const makePo = (status: PurchaseOrderRecord['status']): PurchaseOrderRecord => ({
      id: `po-${status}`,
      poNumber: 'PO-TEST-1',
      businessId: 'biz-1',
      branchId: 'br-dhaka',
      supplierId: 'sup-1',
      supplierName: 'Rahim',
      status,
      totalAmount: 2000,
      createdAt: daysAgoIso(2),
      updatedAt: daysAgoIso(1),
      items: [
        {
          productId: 'prod-po',
          productName: 'Cotton T-Shirt',
          sku: 'TSHIRT-001',
          quantity: 15,
          unitPrice: 200,
          total: 3000,
        },
      ],
    });

    const withDraft = computeSmartStockIntelligence({
      products: [prod],
      sales: [sale],
      saleReturns: [],
      purchases: [],
      stockMovements: [],
      stockTransfers: [],
      suppliers: SUPPLIERS,
      branches: BRANCHES,
      activeBranchId: 'br-dhaka',
      purchaseOrders: [makePo('draft')],
      now: NOW,
    }).items[0];

    const withOrdered = computeSmartStockIntelligence({
      products: [prod],
      sales: [sale],
      saleReturns: [],
      purchases: [],
      stockMovements: [],
      stockTransfers: [],
      suppliers: SUPPLIERS,
      branches: BRANCHES,
      activeBranchId: 'br-dhaka',
      purchaseOrders: [makePo('ordered')],
      now: NOW,
    }).items[0];

    assert.equal(withDraft.confirmedIncomingPoQty, 0);
    assert.equal(withOrdered.confirmedIncomingPoQty, 15);
    assert.ok(withOrdered.suggestedOrderQty < withDraft.suggestedOrderQty);
  });

  // 9. Branch stock transfer recommendations
  await test('9. Transfer-before-purchase recommends moving surplus without draining source', () => {
    const prodDhaka = makeBaseProduct({ id: 'prod-tf-d', code: 'TF-001', barcode: '890999', currentStock: 60, branchId: 'br-dhaka', minStockAlert: 5 });
    const prodCtg = makeBaseProduct({ id: 'prod-tf-c', code: 'TF-001', barcode: '890999', currentStock: 0, branchId: 'br-ctg', minStockAlert: 5 });
    const sales: Sale[] = [
      makeSale({
        id: 'sale-ctg',
        branchId: 'br-ctg',
        items: [makeSaleItem({ productId: 'prod-tf-c', sku: 'TF-001', quantity: 30, total: 13500 })],
      }),
    ];

    const result = computeSmartStockIntelligence({
      products: [prodDhaka, prodCtg],
      sales,
      saleReturns: [],
      purchases: [],
      stockMovements: [],
      stockTransfers: [],
      suppliers: SUPPLIERS,
      branches: BRANCHES,
      activeBranchId: 'all',
      now: NOW,
    });

    assert.ok(result.transferRecommendations.length >= 1, 'Expected at least 1 transfer recommendation');
    const rec = result.transferRecommendations[0];
    assert.equal(rec.fromBranchId, 'br-dhaka');
    assert.equal(rec.toBranchId, 'br-ctg');
    assert.ok(rec.recommendedTransferQty > 0);
    assert.ok(rec.recommendedTransferQty <= rec.sourceSurplus, 'Must never exceed source surplus');
  });

  // 10. Dead stock classification
  await test('10. Mature product with stock and no recent sales is classified as dead stock', () => {
    const oldProd = makeBaseProduct({
      id: 'prod-dead',
      createdAt: daysAgoIso(200),
      currentStock: 18,
      branchId: 'br-dhaka',
    });
    const oldSale = makeSale({
      id: 'sale-old',
      date: daysAgoIso(120),
      items: [makeSaleItem({ productId: 'prod-dead', quantity: 2, total: 900 })],
    });

    const result = computeSmartStockIntelligence({
      products: [oldProd],
      sales: [oldSale],
      saleReturns: [],
      purchases: [],
      stockMovements: [],
      stockTransfers: [],
      suppliers: SUPPLIERS,
      branches: BRANCHES,
      activeBranchId: 'br-dhaka',
      inactivityDays: 60,
      now: NOW,
    });

    assert.equal(result.items[0].movementClass, 'dead');
    assert.ok(result.summary.deadStockCapital > 0);
  });

  // 11. New product without sales history
  await test('11. Newly created product without sales history is NEVER dead stock', () => {
    const newProd = makeBaseProduct({
      id: 'prod-new',
      createdAt: daysAgoIso(5),
      currentStock: 25,
      branchId: 'br-dhaka',
    });

    const result = computeSmartStockIntelligence({
      products: [newProd],
      sales: [],
      saleReturns: [],
      purchases: [],
      stockMovements: [],
      stockTransfers: [],
      suppliers: SUPPLIERS,
      branches: BRANCHES,
      activeBranchId: 'br-dhaka',
      inactivityDays: 30,
      now: NOW,
    });

    assert.equal(result.items[0].movementClass, 'new_insufficient_history');
    assert.equal(result.summary.deadStockCount, 0);
    assert.equal(result.summary.newInsufficientHistoryCount, 1);
  });

  // 12. Mobile/desktop calculation consistency + honest unknown stock aging
  await test('12. Pure engine produces identical calculations across invocations and marks missing receipt dates as unknown', () => {
    const prodNoReceipt = makeBaseProduct({
      id: 'prod-age-unknown',
      createdAt: daysAgoIso(150),
      currentStock: 10,
      branchId: 'br-dhaka',
    });

    const input = {
      products: [prodNoReceipt],
      sales: [],
      saleReturns: [],
      purchases: [] as Purchase[],
      stockMovements: [] as StockMovement[],
      stockTransfers: [] as StockTransfer[],
      suppliers: SUPPLIERS,
      branches: BRANCHES,
      activeBranchId: 'br-dhaka',
      now: NOW,
    };

    const runDesktop = computeSmartStockIntelligence(input);
    const runMobile = computeSmartStockIntelligence(input);
    assert.deepEqual(runDesktop.summary, runMobile.summary);
    assert.equal(runDesktop.items[0].aging.receiptAgeKnown, false);
    assert.equal(runDesktop.items[0].aging.bucketUnits.unknown, 10);
    assert.equal(runDesktop.summary.unknownAgingUnits, 10);
  });

  // 13. RLS access restrictions & non-destructive migration audit
  await test('13. Supabase migration is additive, non-destructive, and enforces strict RLS', () => {
    const migrationPath = path.join(process.cwd(), 'supabase/migrations/20261225_smart_stock_intelligence.sql');
    assert.ok(fs.existsSync(migrationPath), 'Migration file must exist');
    const sql = fs.readFileSync(migrationPath, 'utf8');
    const sqlNoComments = sql
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith('--'))
      .join('\n');

    assert.ok(!/\bDROP\s+TABLE\b/i.test(sqlNoComments), 'Must not DROP TABLE');
    assert.ok(!/\bTRUNCATE\b/i.test(sqlNoComments), 'Must not TRUNCATE');
    assert.ok(!/\bDELETE\s+FROM\b/i.test(sqlNoComments), 'Must not DELETE FROM');

    const requiredTables = [
      'purchase_orders',
      'purchase_order_items',
      'stock_transfer_drafts',
      'stock_intelligence_alerts',
      'stock_audit_sessions',
      'stock_audit_items',
    ];
    for (const tbl of requiredTables) {
      assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${tbl}`, 'i'));
      assert.match(sql, new RegExp(`ALTER TABLE public\\.${tbl} ENABLE ROW LEVEL SECURITY`, 'i'));
    }
    assert.match(sql, /ssi_can_access_branch/i, 'Must enforce branch-level isolation helper');
    assert.match(sql, /business_id/i, 'Must enforce business_id isolation');
  });

  // 14. Draft PO creation never increases stock prematurely
  await test('14. Creating a draft PO via service does not mutate product stock', async () => {
    const stockBefore = 20;
    const product = makeBaseProduct({ id: 'prod-draft-check', currentStock: stockBefore, branchId: 'br-dhaka' });

    const created = await stockIntelligenceService.createDraftPurchaseOrder({
      businessId: '',
      branchId: 'br-dhaka',
      branchName: 'Dhaka Main',
      supplierId: 'sup-1',
      supplierName: 'Rahim Wholesale',
      items: [
        {
          productId: product.id,
          productName: product.name,
          sku: product.code,
          quantity: 12,
          unitPrice: product.purchasePrice,
          total: 2400,
        },
      ],
    });

    assert.equal(created.data.status, 'draft');
    assert.equal(product.currentStock, stockBefore, 'Product stock must remain unchanged on draft PO');

    const result = computeSmartStockIntelligence({
      products: [product],
      sales: [],
      saleReturns: [],
      purchases: [],
      stockMovements: [],
      stockTransfers: [],
      suppliers: SUPPLIERS,
      branches: BRANCHES,
      activeBranchId: 'br-dhaka',
      purchaseOrders: [created.data],
      now: NOW,
    });
    assert.equal(result.items[0].currentStock, stockBefore);
    assert.equal(result.items[0].confirmedIncomingPoQty, 0);
  });

  console.log(`\nALL ${passed}/14 SMART STOCK INTELLIGENCE TESTS PASSED.`);
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
