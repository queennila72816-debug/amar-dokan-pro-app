import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Customer, Sale } from '../src/types';
import type { LoyaltyPointAllocation, LoyaltyTransaction } from '../src/types/loyalty';
import {
  calculatePointsToEarn,
  calculateReturnReversalPoints,
  computeCustomerLoyaltySummary,
  computeLoyaltyDashboardAndReports,
  createDefaultLoyaltySettings,
  validatePointsRedemption,
} from '../src/utils/loyaltyEngine';
import { loyaltyService } from '../src/services/loyaltyService';

function installMockLocalStorage() {
  const store = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockStorage,
    configurable: true,
    writable: true,
  });
  return mockStorage;
}

const makeCustomer = (overrides?: Partial<Customer>): Customer => ({
  id: 'cust-1',
  name: 'Rahim Uddin',
  mobile: '01711000001',
  address: 'Dhaka',
  customerType: 'retail',
  openingDue: 0,
  currentDue: 0,
  creditLimit: 50000,
  totalPurchase: 0,
  totalPaid: 0,
  createdAt: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

const makeSale = (overrides?: Partial<Sale>): Sale => ({
  id: 'sale-1',
  invoiceNumber: 'INV-001',
  date: '2026-01-15T10:00:00.000Z',
  customerId: 'cust-1',
  customerName: 'Rahim Uddin',
  branchId: 'branch-a',
  items: [],
  subtotal: 500,
  discount: 0,
  vatTaxRate: 0,
  vatTaxAmount: 0,
  total: 500,
  paid: 500,
  due: 0,
  paymentMethod: 'cash',
  payments: [],
  servedBy: 'Owner',
  status: 'paid',
  ...overrides,
});

const stripSqlComments = (sql: string): string =>
  sql
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');

let passed = 0;
async function runTest(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed += 1;
  console.log(`PASS [${passed}]: ${name}`);
}

async function main() {
  const storage = installMockLocalStorage();
  const baseNow = new Date('2026-06-01T12:00:00.000Z');
  const correctiveSqlPath = path.resolve('supabase/migrations/20261226_corrective_customer_loyalty_program.sql');
  const correctiveSql = stripSqlComments(fs.readFileSync(correctiveSqlPath, 'utf8'));

  // 1. ৳100 earns 1 point
  await runTest('1. ৳100 eligible purchase earns 1 point', () => {
    const settings = createDefaultLoyaltySettings('biz-1');
    const calc = calculatePointsToEarn({ settings, eligibleAmount: 100, now: baseNow });
    assert.equal(calc.basePoints, 1);
    assert.equal(calc.totalPointsEarned, 1);
    assert.equal(calc.carryOut, 0);
  });

  // 2. ৳250 earns 2 whole points + ৳50 remainder
  await runTest('2. ৳250 eligible purchase earns 2 whole points + ৳50 remainder', () => {
    const settings = { ...createDefaultLoyaltySettings('biz-1'), remainderMode: 'carry_forward' as const };
    const first = calculatePointsToEarn({ settings, eligibleAmount: 250, now: baseNow });
    assert.equal(first.totalPointsEarned, 2);
    assert.equal(first.carryOut, 50);

    const next = calculatePointsToEarn({
      settings,
      eligibleAmount: 50,
      pendingSpendCarry: first.carryOut,
      now: baseNow,
    });
    assert.equal(next.totalPointsEarned, 1);
    assert.equal(next.carryOut, 0);

    const floor = calculatePointsToEarn({
      settings: { ...settings, remainderMode: 'floor_per_sale' },
      eligibleAmount: 250,
      now: baseNow,
    });
    assert.equal(floor.totalPointsEarned, 2);
    assert.equal(floor.carryOut, 0);
  });

  // 3. Duplicate payment blocked even with different referenceKey
  await runTest('3. Duplicate payment (saleId + paymentId) blocked even with different referenceKey', async () => {
    storage.clear();
    const settings = createDefaultLoyaltySettings('biz-dup-pay');
    const first = await loyaltyService.earnPoints({
      businessId: 'biz-dup-pay',
      customerId: 'cust-1',
      branchId: 'branch-a',
      saleId: 'sale-dup-1',
      paymentId: 'pay-unique-1',
      eligibleAmount: 500,
      pointsToAward: 5,
      referenceKey: 'earn:key-a',
      settings,
      now: baseNow,
    });
    const second = await loyaltyService.earnPoints({
      businessId: 'biz-dup-pay',
      customerId: 'cust-1',
      branchId: 'branch-a',
      saleId: 'sale-dup-1',
      paymentId: 'pay-unique-1',
      eligibleAmount: 500,
      pointsToAward: 5,
      referenceKey: 'earn:key-b-different',
      settings,
      now: baseNow,
    });
    assert.equal(first.id, second.id);
    const bundle = await loyaltyService.loadBundle('biz-dup-pay');
    assert.equal(bundle.transactions.length, 1);
    assert.match(correctiveSql, /ux_loyalty_tx_earn_sale_payment/i);
  });

  // 4. Simultaneous duplicate earn requests
  await runTest('4. Simultaneous duplicate earn requests via Promise.all award once', async () => {
    storage.clear();
    const settings = createDefaultLoyaltySettings('biz-sim-earn');
    const results = await Promise.all([
      loyaltyService.earnPoints({
        businessId: 'biz-sim-earn',
        customerId: 'cust-1',
        branchId: 'branch-a',
        saleId: 'sale-sim-1',
        paymentId: 'pay-sim-1',
        eligibleAmount: 1000,
        pointsToAward: 10,
        referenceKey: 'earn:sim-1',
        settings,
        now: baseNow,
      }),
      loyaltyService.earnPoints({
        businessId: 'biz-sim-earn',
        customerId: 'cust-1',
        branchId: 'branch-a',
        saleId: 'sale-sim-1',
        paymentId: 'pay-sim-1',
        eligibleAmount: 1000,
        pointsToAward: 10,
        referenceKey: 'earn:sim-1',
        settings,
        now: baseNow,
      }),
    ]);
    assert.equal(results[0].id, results[1].id);
    const bundle = await loyaltyService.loadBundle('biz-sim-earn');
    assert.equal(bundle.transactions.length, 1);
    assert.equal(bundle.transactions[0].points, 10);
  });

  // 5. Concurrent redemption cannot create negative balance
  await runTest('5. Concurrent redemptions via Promise.all prevent negative balance', async () => {
    storage.clear();
    const settings = createDefaultLoyaltySettings('biz-conc-red');
    await loyaltyService.earnPoints({
      businessId: 'biz-conc-red',
      customerId: 'cust-1',
      branchId: 'branch-a',
      eligibleAmount: 10000,
      pointsToAward: 100,
      referenceKey: 'earn:conc-init',
      settings,
      now: baseNow,
    });

    const attempts = await Promise.allSettled([
      loyaltyService.redeemPoints({
        businessId: 'biz-conc-red',
        customerId: 'cust-1',
        branchId: 'branch-a',
        points: 70,
        invoiceTotal: 500,
        referenceKey: 'redeem:c1',
        settings,
        now: baseNow,
      }),
      loyaltyService.redeemPoints({
        businessId: 'biz-conc-red',
        customerId: 'cust-1',
        branchId: 'branch-a',
        points: 70,
        invoiceTotal: 500,
        referenceKey: 'redeem:c2',
        settings,
        now: baseNow,
      }),
    ]);

    assert.equal(attempts.filter((a) => a.status === 'fulfilled').length, 1);
    assert.equal(attempts.filter((a) => a.status === 'rejected').length, 1);

    const bundle = await loyaltyService.loadBundle('biz-conc-red');
    const summary = computeCustomerLoyaltySummary({
      customer: makeCustomer(),
      transactions: bundle.transactions,
      allocations: bundle.allocations,
      profiles: bundle.profiles,
      sales: [],
      settings,
      now: baseNow,
    });
    assert.equal(summary.availableBalance, 30);
    assert.ok(summary.availableBalance >= 0);
  });

  // 6. FIFO allocation consumes earliest expiry first without mutating source earn row
  await runTest('6. FIFO allocation consumes earliest expiry first and leaves earn rows immutable', async () => {
    storage.clear();
    const settings = createDefaultLoyaltySettings('biz-fifo');
    const earlyBatch = await loyaltyService.earnPoints({
      businessId: 'biz-fifo',
      customerId: 'cust-1',
      branchId: 'branch-a',
      eligibleAmount: 4000,
      pointsToAward: 40,
      referenceKey: 'earn:fifo-early',
      settings: { ...settings, expiryMonths: 6 },
      now: new Date('2026-06-01T00:00:00.000Z'),
    });
    const lateBatch = await loyaltyService.earnPoints({
      businessId: 'biz-fifo',
      customerId: 'cust-1',
      branchId: 'branch-a',
      eligibleAmount: 6000,
      pointsToAward: 60,
      referenceKey: 'earn:fifo-late',
      settings: { ...settings, expiryMonths: 18 },
      now: new Date('2026-06-01T01:00:00.000Z'),
    });

    await loyaltyService.redeemPoints({
      businessId: 'biz-fifo',
      customerId: 'cust-1',
      branchId: 'branch-a',
      points: 50,
      invoiceTotal: 500,
      referenceKey: 'redeem:fifo-50',
      settings,
      now: new Date('2026-06-02T00:00:00.000Z'),
    });

    const bundle = await loyaltyService.loadBundle('biz-fifo');
    // Source earn rows must remain untouched (append-only ledger)
    const rawEarly = bundle.transactions.find((t) => t.id === earlyBatch.id)!;
    const rawLate = bundle.transactions.find((t) => t.id === lateBatch.id)!;
    assert.equal(rawEarly.points, 40);
    assert.equal(rawEarly.remainingPoints, 40);
    assert.equal(rawLate.points, 60);
    assert.equal(rawLate.remainingPoints, 60);

    const earlyAlloc = bundle.allocations.find((a) => a.sourceTxId === earlyBatch.id);
    const lateAlloc = bundle.allocations.find((a) => a.sourceTxId === lateBatch.id);
    assert.equal(earlyAlloc?.pointsConsumed, 40);
    assert.equal(lateAlloc?.pointsConsumed, 10);

    const summary = computeCustomerLoyaltySummary({
      customer: makeCustomer(),
      transactions: bundle.transactions,
      allocations: bundle.allocations,
      profiles: bundle.profiles,
      sales: [],
      settings,
      now: new Date('2026-06-02T00:00:00.000Z'),
    });
    assert.equal(summary.availableBalance, 50);
  });

  // 7. Equal expiry timestamp ordering is deterministic (createdAt ASC, id ASC)
  await runTest('7. Equal expiry timestamp uses deterministic createdAt ASC, id ASC tie-break', () => {
    const settings = createDefaultLoyaltySettings('biz-tie');
    const sharedExpiry = '2027-06-01T00:00:00.000Z';
    const txA: LoyaltyTransaction = {
      id: 'tx-a',
      businessId: 'biz-tie',
      customerId: 'cust-1',
      branchId: 'branch-a',
      scopeKey: 'business_wide',
      transactionType: 'earn',
      points: 20,
      remainingPoints: 20,
      eligibleAmount: 2000,
      ruleSnapshot: {},
      balanceAfter: 20,
      expiryDate: sharedExpiry,
      isExpired: false,
      referenceKey: 'ref-a',
      createdAt: '2026-06-01T10:00:00.000Z',
    };
    const txB: LoyaltyTransaction = {
      ...txA,
      id: 'tx-b',
      points: 30,
      remainingPoints: 30,
      eligibleAmount: 3000,
      referenceKey: 'ref-b',
      createdAt: '2026-06-01T10:00:00.000Z',
    };
    const alloc: LoyaltyPointAllocation = {
      id: 'al-1',
      businessId: 'biz-tie',
      customerId: 'cust-1',
      scopeKey: 'business_wide',
      sourceTxId: 'tx-a',
      consumerTxId: 'tx-red',
      allocationType: 'redeem',
      pointsConsumed: 20,
      createdAt: '2026-06-02T00:00:00.000Z',
    };
    const redeemTx: LoyaltyTransaction = {
      ...txA,
      id: 'tx-red',
      transactionType: 'redeem',
      points: -20,
      remainingPoints: 0,
      expiryDate: null,
      referenceKey: 'ref-red',
      createdAt: '2026-06-02T00:00:00.000Z',
    };

    const s1 = computeCustomerLoyaltySummary({
      customer: makeCustomer(),
      transactions: [txA, txB, redeemTx],
      allocations: [alloc],
      sales: [],
      settings,
      now: baseNow,
    });
    const s2 = computeCustomerLoyaltySummary({
      customer: makeCustomer(),
      transactions: [redeemTx, txB, txA],
      allocations: [alloc],
      sales: [],
      settings,
      now: baseNow,
    });
    assert.equal(s1.availableBalance, 30);
    assert.equal(s1.availableBalance, s2.availableBalance);
    assert.match(correctiveSql, /ORDER\s+BY\s+lt\.expiry_date\s+ASC\s+NULLS\s+LAST,\s*lt\.created_at\s+ASC,\s*lt\.id\s+ASC/i);
  });

  // 8. 12-month default expiry
  await runTest('8. Default expiry is 12 months from earn date', () => {
    const settings = createDefaultLoyaltySettings('biz-exp-def');
    assert.equal(settings.expiryMonths, 12);
    const calc = calculatePointsToEarn({
      settings,
      eligibleAmount: 1000,
      now: new Date('2026-01-10T10:00:00.000Z'),
    });
    const exp = new Date(calc.expiryDate);
    assert.equal(exp.getUTCFullYear(), 2027);
    assert.equal(exp.getUTCMonth(), 0);
    assert.equal(exp.getUTCDate(), 10);
  });

  // 9. Expiry racing with redemption serializes safely
  await runTest('9. Expiry racing with redemption cannot double-spend expired points', async () => {
    storage.clear();
    const settings = createDefaultLoyaltySettings('biz-race');
    const pastEarnDate = new Date('2025-01-01T00:00:00.000Z');
    const raceNow = new Date('2026-06-01T00:00:00.000Z');
    await loyaltyService.earnPoints({
      businessId: 'biz-race',
      customerId: 'cust-1',
      branchId: 'branch-a',
      eligibleAmount: 5000,
      pointsToAward: 50,
      referenceKey: 'earn:race-old',
      settings,
      now: pastEarnDate,
    });

    const [expRes, redRes] = await Promise.allSettled([
      loyaltyService.expireDuePoints('biz-race', 'cust-1', 'business_wide', raceNow),
      loyaltyService.redeemPoints({
        businessId: 'biz-race',
        customerId: 'cust-1',
        branchId: 'branch-a',
        points: 20,
        invoiceTotal: 500,
        referenceKey: 'redeem:race-fail',
        settings,
        now: raceNow,
      }),
    ]);
    assert.equal(expRes.status, 'fulfilled');
    if (expRes.status === 'fulfilled') assert.equal(expRes.value, 50);
    assert.equal(redRes.status, 'rejected');

    const bundle = await loyaltyService.loadBundle('biz-race');
    const summary = computeCustomerLoyaltySummary({
      customer: makeCustomer(),
      transactions: bundle.transactions,
      allocations: bundle.allocations,
      profiles: bundle.profiles,
      sales: [],
      settings,
      now: raceNow,
    });
    assert.equal(summary.availableBalance, 0);
    assert.equal(summary.lifetimeExpired, 50);
  });

  // 10. Partial return reversal
  await runTest('10. Partial return reverses proportional points accurately', async () => {
    storage.clear();
    const settings = createDefaultLoyaltySettings('biz-part-ret');
    await loyaltyService.earnPoints({
      businessId: 'biz-part-ret',
      customerId: 'cust-1',
      branchId: 'branch-a',
      saleId: 'sale-p1',
      eligibleAmount: 1000,
      pointsToAward: 10,
      referenceKey: 'earn:sale-p1',
      settings,
      now: baseNow,
    });
    const toRev = calculateReturnReversalPoints({
      originalPointsEarned: 10,
      originalSaleTotal: 1000,
      refundedAmount: 300,
      isFullReturnOrVoid: false,
    });
    assert.equal(toRev, 3);
    const revTx = await loyaltyService.reversePoints({
      businessId: 'biz-part-ret',
      customerId: 'cust-1',
      branchId: 'branch-a',
      saleId: 'sale-p1',
      returnId: 'ret-p1',
      pointsToReverse: toRev,
      txType: 'return_reversal',
      referenceKey: 'rev:ret-p1',
      settings,
      now: baseNow,
    });
    assert.equal(revTx.points, -3);
    const bundle = await loyaltyService.loadBundle('biz-part-ret');
    const summary = computeCustomerLoyaltySummary({
      customer: makeCustomer(),
      transactions: bundle.transactions,
      allocations: bundle.allocations,
      profiles: bundle.profiles,
      sales: [],
      settings,
      now: baseNow,
    });
    assert.equal(summary.availableBalance, 7);
  });

  // 11. Full return / void reversal
  await runTest('11. Full return / void reverses remaining earned points', async () => {
    storage.clear();
    const settings = createDefaultLoyaltySettings('biz-void');
    await loyaltyService.earnPoints({
      businessId: 'biz-void',
      customerId: 'cust-1',
      branchId: 'branch-a',
      saleId: 'sale-v1',
      eligibleAmount: 2000,
      pointsToAward: 20,
      referenceKey: 'earn:sale-v1',
      settings,
      now: baseNow,
    });
    await loyaltyService.reversePoints({
      businessId: 'biz-void',
      customerId: 'cust-1',
      branchId: 'branch-a',
      saleId: 'sale-v1',
      pointsToReverse: 20,
      txType: 'void_reversal',
      referenceKey: 'void:sale-v1',
      settings,
      now: baseNow,
    });
    const bundle = await loyaltyService.loadBundle('biz-void');
    const summary = computeCustomerLoyaltySummary({
      customer: makeCustomer(),
      transactions: bundle.transactions,
      allocations: bundle.allocations,
      profiles: bundle.profiles,
      sales: [],
      settings,
      now: baseNow,
    });
    assert.equal(summary.availableBalance, 0);
    assert.equal(summary.lifetimeReversed, 20);
  });

  // 12. Return after points redeemed honors reversal_shortfall_policy
  await runTest('12. Return after redemption records point debt (or caps without debt)', async () => {
    // Policy A: record_debt (default)
    storage.clear();
    const debtSettings = { ...createDefaultLoyaltySettings('biz-debt'), reversalShortfallPolicy: 'record_debt' as const };
    await loyaltyService.earnPoints({
      businessId: 'biz-debt',
      customerId: 'cust-1',
      branchId: 'branch-a',
      saleId: 'sale-d1',
      eligibleAmount: 10000,
      pointsToAward: 100,
      referenceKey: 'earn:d1',
      settings: debtSettings,
      now: baseNow,
    });
    await loyaltyService.redeemPoints({
      businessId: 'biz-debt',
      customerId: 'cust-1',
      branchId: 'branch-a',
      points: 80,
      invoiceTotal: 500,
      referenceKey: 'redeem:d1',
      settings: debtSettings,
      now: baseNow,
    });
    const revDebt = await loyaltyService.reversePoints({
      businessId: 'biz-debt',
      customerId: 'cust-1',
      branchId: 'branch-a',
      saleId: 'sale-d1',
      returnId: 'ret-d1',
      pointsToReverse: 100,
      txType: 'return_reversal',
      referenceKey: 'rev:d1',
      settings: debtSettings,
      now: baseNow,
    });
    assert.equal(revDebt.points, -20);
    assert.equal(revDebt.ruleSnapshot.shortfallPoints, 80);
    const debtBundle = await loyaltyService.loadBundle('biz-debt');
    const debtSummary = computeCustomerLoyaltySummary({
      customer: makeCustomer(),
      transactions: debtBundle.transactions,
      allocations: debtBundle.allocations,
      profiles: debtBundle.profiles,
      sales: [],
      settings: debtSettings,
      now: baseNow,
    });
    assert.equal(debtSummary.availableBalance, 0);
    assert.equal(debtSummary.pointDebt, 80);

    // Subsequent earn of 100 pts offsets 80 pts debt → 20 pts net available
    await loyaltyService.earnPoints({
      businessId: 'biz-debt',
      customerId: 'cust-1',
      branchId: 'branch-a',
      saleId: 'sale-d2',
      eligibleAmount: 10000,
      pointsToAward: 100,
      referenceKey: 'earn:d2',
      settings: debtSettings,
      now: baseNow,
    });
    const afterOffset = await loyaltyService.loadBundle('biz-debt');
    assert.equal(afterOffset.profiles[0].pointDebt, 0);
    assert.equal(afterOffset.profiles[0].currentBalance, 20);
    // Verify adjustment_debit allocation prevents double-spend in FIFO summary
    const offsetAlloc = afterOffset.allocations.find((a) => a.allocationType === 'adjustment_debit');
    assert.ok(offsetAlloc, 'Expected adjustment_debit allocation for debt offset');
    assert.equal(offsetAlloc?.pointsConsumed, 80);
    const afterOffsetSummary = computeCustomerLoyaltySummary({
      customer: makeCustomer(),
      transactions: afterOffset.transactions,
      allocations: afterOffset.allocations,
      profiles: afterOffset.profiles,
      sales: [],
      settings: debtSettings,
      now: baseNow,
    });
    assert.equal(afterOffsetSummary.availableBalance, 20);

    // Policy B: cap_at_available
    storage.clear();
    const capSettings = { ...createDefaultLoyaltySettings('biz-cap'), reversalShortfallPolicy: 'cap_at_available' as const };
    await loyaltyService.earnPoints({
      businessId: 'biz-cap',
      customerId: 'cust-1',
      branchId: 'branch-a',
      saleId: 'sale-c1',
      eligibleAmount: 5000,
      pointsToAward: 50,
      referenceKey: 'earn:c1',
      settings: capSettings,
      now: baseNow,
    });
    await loyaltyService.redeemPoints({
      businessId: 'biz-cap',
      customerId: 'cust-1',
      branchId: 'branch-a',
      points: 40,
      invoiceTotal: 500,
      referenceKey: 'redeem:c1',
      settings: capSettings,
      now: baseNow,
    });
    await loyaltyService.reversePoints({
      businessId: 'biz-cap',
      customerId: 'cust-1',
      branchId: 'branch-a',
      saleId: 'sale-c1',
      returnId: 'ret-c1',
      pointsToReverse: 50,
      txType: 'return_reversal',
      referenceKey: 'rev:c1',
      settings: capSettings,
      now: baseNow,
    });
    const capBundle = await loyaltyService.loadBundle('biz-cap');
    assert.equal(capBundle.profiles[0].pointDebt, 0);
    assert.equal(capBundle.profiles[0].currentBalance, 0);
  });

  // 13. Duplicate return reversal blocked even with different referenceKey
  await runTest('13. Duplicate return reversal blocked even with different referenceKey', async () => {
    storage.clear();
    const settings = createDefaultLoyaltySettings('biz-dup-rev');
    await loyaltyService.earnPoints({
      businessId: 'biz-dup-rev',
      customerId: 'cust-1',
      branchId: 'branch-a',
      saleId: 'sale-dr1',
      eligibleAmount: 5000,
      pointsToAward: 50,
      referenceKey: 'earn:dr1',
      settings,
      now: baseNow,
    });
    const r1 = await loyaltyService.reversePoints({
      businessId: 'biz-dup-rev',
      customerId: 'cust-1',
      branchId: 'branch-a',
      saleId: 'sale-dr1',
      returnId: 'ret-dup-1',
      pointsToReverse: 20,
      txType: 'return_reversal',
      referenceKey: 'rev:key-1',
      settings,
      now: baseNow,
    });
    const r2 = await loyaltyService.reversePoints({
      businessId: 'biz-dup-rev',
      customerId: 'cust-1',
      branchId: 'branch-a',
      saleId: 'sale-dr1',
      returnId: 'ret-dup-1',
      pointsToReverse: 20,
      txType: 'return_reversal',
      referenceKey: 'rev:key-2-diff',
      settings,
      now: baseNow,
    });
    assert.equal(r1.id, r2.id);
    assert.match(correctiveSql, /ux_loyalty_tx_reversal_return/i);
    assert.match(correctiveSql, /ux_loyalty_tx_void_sale/i);
  });

  // 14. Unauthorized branch access blocked (fail-closed helper + branch_specific isolation)
  await runTest('14. Unauthorized branch access fails closed in SQL helper & branch_specific mode', async () => {
    assert.match(correctiveSql, /_loyalty_check_branch_access/i);
    assert.match(correctiveSql, /IF\s+p_branch_id\s+IS\s+NULL\s+THEN\s+RETURN\s+FALSE/i);
    assert.match(correctiveSql, /sba\.can_view/i);
    assert.match(correctiveSql, /sba\.can_manage/i);

    storage.clear();
    const settings = { ...createDefaultLoyaltySettings('biz-br'), scope: 'branch_specific' as const };
    await loyaltyService.earnPoints({
      businessId: 'biz-br',
      customerId: 'cust-1',
      branchId: 'branch-a',
      eligibleAmount: 5000,
      pointsToAward: 50,
      referenceKey: 'earn:br-a',
      settings,
      now: baseNow,
    });
    await assert.rejects(
      () =>
        loyaltyService.redeemPoints({
          businessId: 'biz-br',
          customerId: 'cust-1',
          branchId: 'branch-b',
          points: 10,
          invoiceTotal: 500,
          referenceKey: 'redeem:br-b-fail',
          settings,
          now: baseNow,
        }),
      /Insufficient non-expired loyalty points/i
    );
  });

  // 15. Cross-business customer access blocked
  await runTest('15. Cross-business customer access blocked in service & SQL triggers', async () => {
    storage.clear();
    await loyaltyService.earnPoints({
      businessId: 'biz-alpha',
      customerId: 'cust-shared',
      branchId: 'branch-a',
      eligibleAmount: 5000,
      pointsToAward: 50,
      referenceKey: 'earn:alpha',
      settings: createDefaultLoyaltySettings('biz-alpha'),
      now: baseNow,
    });
    const betaBundle = await loyaltyService.loadBundle('biz-beta');
    assert.equal(betaBundle.transactions.length, 0);
    assert.match(correctiveSql, /Customer does not belong to this business/i);
  });

  // 16. Cross-business sale access blocked
  await runTest('16. Cross-business sale access blocked by ownership triggers & RPCs', () => {
    assert.match(correctiveSql, /Sale does not belong to this business/i);
    assert.match(correctiveSql, /Sale return does not belong to this business/i);
    assert.match(correctiveSql, /loyalty_validate_entity_ownership/i);
    assert.match(correctiveSql, /loyalty_block_ledger_mutation/i);
    assert.match(correctiveSql, /AS\s+RESTRICTIVE/i);
  });

  // 17. Reward ownership & usage limits enforced
  await runTest('17. Reward ownership, min purchase, usage limits & server discount enforced', async () => {
    storage.clear();
    const settings = createDefaultLoyaltySettings('biz-rw');
    await loyaltyService.earnPoints({
      businessId: 'biz-rw',
      customerId: 'cust-1',
      branchId: 'branch-a',
      eligibleAmount: 5000,
      pointsToAward: 50,
      referenceKey: 'earn:rw-init',
      settings,
      now: baseNow,
    });
    const reward = await loyaltyService.createReward('biz-rw', {
      title: 'Eid ৳100 Off',
      rewardType: 'fixed_discount',
      couponCode: 'EID100',
      pointsCost: 20,
      discountValue: 100,
      minPurchaseAmount: 500,
      usageLimit: 1,
      perCustomerLimit: 1,
      isActive: true,
    });

    // Cross-business redemption rejected
    await assert.rejects(
      () =>
        loyaltyService.redeemReward({
          businessId: 'biz-other',
          rewardId: reward.id,
          customerId: 'cust-1',
          branchId: 'branch-a',
          invoiceTotal: 1000,
          couponCode: 'EID100',
          referenceKey: 'rwd:cross',
        }),
      /does not exist in this business/i
    );

    // Below min purchase rejected
    await assert.rejects(
      () =>
        loyaltyService.redeemReward({
          businessId: 'biz-rw',
          rewardId: reward.id,
          customerId: 'cust-1',
          branchId: 'branch-a',
          invoiceTotal: 200,
          couponCode: 'EID100',
          referenceKey: 'rwd:minfail',
          settings,
          now: baseNow,
        }),
      /Minimum purchase/i
    );

    // Valid redemption deducts points & calculates discount server-side
    const res = await loyaltyService.redeemReward({
      businessId: 'biz-rw',
      rewardId: reward.id,
      customerId: 'cust-1',
      branchId: 'branch-a',
      invoiceTotal: 1000,
      couponCode: 'EID100',
      referenceKey: 'rwd:ok-1',
      settings,
      now: baseNow,
    });
    assert.equal(res.discountAmount, 100);
    assert.equal(res.pointsSpent, 20);

    // Exceeding usage limit rejected
    await assert.rejects(
      () =>
        loyaltyService.redeemReward({
          businessId: 'biz-rw',
          rewardId: reward.id,
          customerId: 'cust-1',
          branchId: 'branch-a',
          invoiceTotal: 1000,
          couponCode: 'EID100',
          referenceKey: 'rwd:limit-fail',
          settings,
          now: baseNow,
        }),
      /usage limit|already redeemed/i
    );
    assert.match(correctiveSql, /CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.loyalty_redeem_reward/i);
  });

  // 18. Maximum redemption percentage enforced
  await runTest('18. Maximum redemption percentage per invoice enforced in service & validator', async () => {
    storage.clear();
    const settings = {
      ...createDefaultLoyaltySettings('biz-maxpct'),
      pointRedemptionValue: 1,
      minRedemptionPoints: 10,
      maxRedemptionPercentPerInvoice: 50,
    };
    await loyaltyService.earnPoints({
      businessId: 'biz-maxpct',
      customerId: 'cust-1',
      branchId: 'branch-a',
      eligibleAmount: 20000,
      pointsToAward: 200,
      referenceKey: 'earn:maxpct',
      settings,
      now: baseNow,
    });

    await assert.rejects(
      () =>
        loyaltyService.redeemPoints({
          businessId: 'biz-maxpct',
          customerId: 'cust-1',
          branchId: 'branch-a',
          points: 150,
          invoiceTotal: 200, // 50% cap = ৳100, requested = ৳150
          referenceKey: 'redeem:maxpct-fail',
          settings,
          now: baseNow,
        }),
      /cannot exceed 50%/i
    );
    assert.match(correctiveSql, /exceeds maximum % %% of invoice payable amount/i);
  });

  // 19. Insufficient points rejected
  await runTest('19. Insufficient points rejected in validator & service', async () => {
    storage.clear();
    const settings = createDefaultLoyaltySettings('biz-insuf');
    const v = validatePointsRedemption({
      settings,
      availableBalance: 15,
      requestedPoints: 25,
      invoiceTotal: 1000,
    });
    assert.equal(v.ok, false);
    assert.equal(v.errorCode, 'insufficient_balance');

    await loyaltyService.earnPoints({
      businessId: 'biz-insuf',
      customerId: 'cust-1',
      branchId: 'branch-a',
      eligibleAmount: 1500,
      pointsToAward: 15,
      referenceKey: 'earn:insuf',
      settings,
      now: baseNow,
    });
    await assert.rejects(
      () =>
        loyaltyService.redeemPoints({
          businessId: 'biz-insuf',
          customerId: 'cust-1',
          branchId: 'branch-a',
          points: 20,
          invoiceTotal: 1000,
          referenceKey: 'redeem:insuf',
          settings,
          now: baseNow,
        }),
      /Insufficient non-expired loyalty points/i
    );
  });

  // 20. Desktop/mobile balance consistency with append-only allocations
  await runTest('20. Desktop and mobile compute identical balances deterministically with allocations', () => {
    const settings = createDefaultLoyaltySettings('biz-sync');
    const sales = [makeSale({ id: 's1', total: 12000, paid: 12000 })];
    const transactions: LoyaltyTransaction[] = [
      {
        id: 'tx-1',
        businessId: 'biz-sync',
        customerId: 'cust-1',
        branchId: 'branch-a',
        scopeKey: 'business_wide',
        transactionType: 'earn',
        points: 120,
        remainingPoints: 120,
        eligibleAmount: 12000,
        ruleSnapshot: {},
        balanceAfter: 120,
        expiryDate: '2027-06-01T00:00:00.000Z',
        isExpired: false,
        referenceKey: 'sync-earn-1',
        createdAt: '2026-06-01T08:00:00.000Z',
      },
      {
        id: 'tx-2',
        businessId: 'biz-sync',
        customerId: 'cust-1',
        branchId: 'branch-b',
        scopeKey: 'business_wide',
        transactionType: 'redeem',
        points: -35,
        remainingPoints: 0,
        eligibleAmount: 35,
        ruleSnapshot: {},
        balanceAfter: 85,
        isExpired: false,
        referenceKey: 'sync-redeem-1',
        createdAt: '2026-06-01T09:00:00.000Z',
      },
    ];
    const allocations: LoyaltyPointAllocation[] = [
      {
        id: 'al-sync-1',
        businessId: 'biz-sync',
        customerId: 'cust-1',
        branchId: 'branch-b',
        scopeKey: 'business_wide',
        sourceTxId: 'tx-1',
        consumerTxId: 'tx-2',
        allocationType: 'redeem',
        pointsConsumed: 35,
        createdAt: '2026-06-01T09:00:00.000Z',
      },
    ];

    const pc = computeCustomerLoyaltySummary({
      customer: makeCustomer(),
      transactions,
      allocations,
      sales,
      settings,
      now: baseNow,
    });
    const mobile = computeCustomerLoyaltySummary({
      customer: makeCustomer(),
      transactions: transactions.slice().reverse(),
      allocations,
      sales,
      settings,
      now: baseNow,
    });

    assert.equal(pc.availableBalance, 85);
    assert.equal(pc.availableBalance, mobile.availableBalance);
    assert.equal(pc.vipTier, mobile.vipTier);
    assert.equal(pc.lifetimeEarned, mobile.lifetimeEarned);
    assert.equal(pc.lifetimeRedeemed, mobile.lifetimeRedeemed);
    assert.equal(pc.loyaltyCardCode, mobile.loyaltyCardCode);
  });

  // 21. Production hardening SQL 20261229 invariants & non-destructive guarantees
  await runTest('21. Migration 20261229 is non-destructive, scoped, and matches RPC signatures', () => {
    const hardeningPath = path.resolve('supabase/migrations/20261229_customer_loyalty_production_hardening.sql');
    const rawHardening = fs.readFileSync(hardeningPath, 'utf8');
    const hardeningSql = stripSqlComments(rawHardening);

    assert.doesNotMatch(hardeningSql, /\bDROP\s+(TABLE|FUNCTION|POLICY|TRIGGER|INDEX)\b/i);
    assert.doesNotMatch(hardeningSql, /\bDELETE\s+FROM\b/i);
    assert.doesNotMatch(hardeningSql, /\bTRUNCATE\b/i);
    assert.match(hardeningSql, /ALTER\s+POLICY\s+loyalty_profiles_restrict_select/i);
    assert.match(hardeningSql, /loyalty_rewards_restrict_select/i);
    assert.match(hardeningSql, /loyalty_redemptions_restrict_select/i);
    assert.match(hardeningSql, /v_row\.vip_tiers\s*:=/i);
    assert.match(hardeningSql, /'adjustment_debit'/i);
    assert.match(hardeningSql, /loyalty_discount_amount/i);
    assert.match(hardeningSql, /p_purchase_total\s+NUMERIC/i);
    assert.match(hardeningSql, /NOTIFY\s+pgrst,\s*'reload schema'/i);
  });

  // 22. Debt-offset points cannot be redeemed a second time
  await runTest('22. Offset debt points cannot be double-redeemed under append-only allocations', async () => {
    storage.clear();
    const settings = { ...createDefaultLoyaltySettings('biz-debt-ds'), reversalShortfallPolicy: 'record_debt' as const };
    await loyaltyService.earnPoints({
      businessId: 'biz-debt-ds',
      customerId: 'cust-1',
      branchId: 'branch-a',
      saleId: 'sale-ds1',
      eligibleAmount: 10000,
      pointsToAward: 100,
      referenceKey: 'earn:ds1',
      settings,
      now: baseNow,
    });
    await loyaltyService.redeemPoints({
      businessId: 'biz-debt-ds',
      customerId: 'cust-1',
      branchId: 'branch-a',
      points: 80,
      invoiceTotal: 500,
      referenceKey: 'redeem:ds1',
      settings,
      now: baseNow,
    });
    await loyaltyService.reversePoints({
      businessId: 'biz-debt-ds',
      customerId: 'cust-1',
      branchId: 'branch-a',
      saleId: 'sale-ds1',
      returnId: 'ret-ds1',
      pointsToReverse: 100,
      txType: 'return_reversal',
      referenceKey: 'rev:ds1',
      settings,
      now: baseNow,
    });
    await loyaltyService.earnPoints({
      businessId: 'biz-debt-ds',
      customerId: 'cust-1',
      branchId: 'branch-a',
      saleId: 'sale-ds2',
      eligibleAmount: 10000,
      pointsToAward: 100,
      referenceKey: 'earn:ds2',
      settings,
      now: baseNow,
    });

    await assert.rejects(
      () =>
        loyaltyService.redeemPoints({
          businessId: 'biz-debt-ds',
          customerId: 'cust-1',
          branchId: 'branch-a',
          points: 25,
          invoiceTotal: 500,
          referenceKey: 'redeem:ds-fail',
          settings,
          now: baseNow,
        }),
      /Insufficient non-expired loyalty points/i
    );
  });

  // 23. Empty authorizedBranchIds fails closed
  await runTest('23. Empty authorizedBranchIds fails closed in dashboard report', () => {
    const settings = createDefaultLoyaltySettings('biz-failclosed');
    const branches = [
      { id: 'br-1', name: 'Main', businessId: 'biz-failclosed', isDefault: true, isActive: true, createdAt: '' },
      { id: 'br-2', name: 'Second', businessId: 'biz-failclosed', isDefault: false, isActive: true, createdAt: '' },
    ] as any;
    const report = computeLoyaltyDashboardAndReports({
      customers: [makeCustomer()],
      sales: [],
      branches,
      authorizedBranchIds: [],
      transactions: [],
      redemptions: [],
      settings,
      now: baseNow,
    });
    assert.equal(report.branchPerformance.length, 0);
  });

  // 24. Append-only expiringBatches derives remaining points from allocations
  await runTest('24. expiringBatches computes remaining points from allocations (ignores stale remainingPoints)', () => {
    const settings = createDefaultLoyaltySettings('biz-exp-alloc');
    const branches = [{ id: 'branch-a', name: 'Main', businessId: 'biz-exp-alloc', isDefault: true, isActive: true, createdAt: '' }] as any;
    const soonIso = new Date(baseNow.getTime() + 10 * 24 * 60 * 60 * 1000).toISOString();
    const earnTx: LoyaltyTransaction = {
      id: 'earn-exp-1',
      businessId: 'biz-exp-alloc',
      customerId: 'cust-1',
      branchId: 'branch-a',
      scopeKey: 'business_wide',
      transactionType: 'earn',
      points: 100,
      remainingPoints: 100, // unmutated append-only value
      eligibleAmount: 10000,
      ruleSnapshot: {},
      balanceAfter: 100,
      expiryDate: soonIso,
      isExpired: false,
      referenceKey: 'ref-exp-1',
      createdAt: '2025-06-11T00:00:00.000Z',
    };
    const alloc: LoyaltyPointAllocation = {
      id: 'al-exp-1',
      businessId: 'biz-exp-alloc',
      customerId: 'cust-1',
      branchId: 'branch-a',
      scopeKey: 'business_wide',
      sourceTxId: 'earn-exp-1',
      consumerTxId: 'red-exp-1',
      allocationType: 'redeem',
      pointsConsumed: 70,
      createdAt: '2026-05-01T00:00:00.000Z',
    };
    const report = computeLoyaltyDashboardAndReports({
      customers: [makeCustomer()],
      sales: [],
      branches,
      transactions: [earnTx],
      allocations: [alloc],
      redemptions: [],
      settings,
      now: baseNow,
    });
    assert.equal(report.expiringBatches.length, 1);
    assert.equal(report.expiringBatches[0].remainingPoints, 30);
  });

  // 25. Branch liability remains cumulative across date range filters
  await runTest('25. Branch outstanding liability stays cumulative when date filter narrows period', () => {
    const settings = createDefaultLoyaltySettings('biz-cum');
    const branches = [{ id: 'branch-a', name: 'Main', businessId: 'biz-cum', isDefault: true, isActive: true, createdAt: '' }] as any;
    const oldEarn: LoyaltyTransaction = {
      id: 'earn-old',
      businessId: 'biz-cum',
      customerId: 'cust-1',
      branchId: 'branch-a',
      scopeKey: 'business_wide',
      transactionType: 'earn',
      points: 60,
      remainingPoints: 60,
      eligibleAmount: 6000,
      ruleSnapshot: {},
      balanceAfter: 60,
      expiryDate: '2027-01-01T00:00:00.000Z',
      isExpired: false,
      referenceKey: 'cum-old',
      createdAt: '2026-01-01T00:00:00.000Z',
    };
    const newEarn: LoyaltyTransaction = {
      ...oldEarn,
      id: 'earn-new',
      points: 40,
      remainingPoints: 40,
      eligibleAmount: 4000,
      balanceAfter: 100,
      referenceKey: 'cum-new',
      createdAt: '2026-05-20T00:00:00.000Z',
    };
    const report = computeLoyaltyDashboardAndReports({
      customers: [makeCustomer()],
      sales: [],
      branches,
      transactions: [oldEarn, newEarn],
      redemptions: [],
      settings,
      dateFrom: '2026-05-01',
      dateTo: '2026-05-31',
      now: baseNow,
    });
    assert.equal(report.branchPerformance[0].pointsEarned, 40);
    assert.equal(report.branchPerformance[0].outstandingLiabilityPoints, 100);
    assert.equal(report.outstandingPointsLiability, 100);
  });

  // 26. Cloud error hardening parity in loyaltyService.ts
  await runTest('26. loyaltyService aligns RPC params & allocation types and forbids silent cloud fallback', () => {
    const svcSrc = fs.readFileSync(path.resolve('src/services/loyaltyService.ts'), 'utf8');
    assert.match(svcSrc, /class\s+LoyaltyCloudError/);
    assert.match(svcSrc, /p_purchase_total:\s*params\.invoiceTotal/);
    assert.doesNotMatch(svcSrc, /p_coupon_code:/);
    assert.doesNotMatch(svcSrc, /allocationType:\s*'reversal'/);
    assert.doesNotMatch(svcSrc, /if\s*\(\s*error\s*&&\s*!isMissingSchemaError/);
  });

  // 27. Read-only inspectLocalLegacyData preserves local records
  await runTest('27. inspectLocalLegacyData reports counts without modifying local records', async () => {
    storage.clear();
    const settings = createDefaultLoyaltySettings('biz-inspect');
    await loyaltyService.earnPoints({
      businessId: 'biz-inspect',
      customerId: 'cust-1',
      branchId: 'branch-a',
      eligibleAmount: 1000,
      pointsToAward: 10,
      referenceKey: 'earn:ins-1',
      settings,
      now: baseNow,
    });
    const before = storage.getItem('PROTIVA_LOYALTY_TX_V1_biz-inspect');
    const preview = loyaltyService.inspectLocalLegacyData('biz-inspect');
    const after = storage.getItem('PROTIVA_LOYALTY_TX_V1_biz-inspect');
    assert.equal(preview.hasLocalData, true);
    assert.equal(preview.transactionCount, 1);
    assert.equal(preview.earnCount, 1);
    assert.equal(before, after);
  });

  console.log(`\nALL ${passed}/27 LOYALTY SECURITY & ACCOUNTING TESTS PASSED.`);
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});

