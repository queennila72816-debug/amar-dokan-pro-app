import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import type { Customer, Sale } from '../src/types';
import type { LoyaltyTransaction } from '../src/types/loyalty';
import {
  calculatePointsToEarn,
  calculateReturnReversalPoints,
  computeCustomerLoyaltySummary,
  computeEligibleSaleAmount,
  createDefaultLoyaltySettings,
  validatePointsRedemption,
} from '../src/utils/loyaltyEngine';
import { loyaltyService } from '../src/services/loyaltyService';

// Lightweight in-memory localStorage mock for Node test execution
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

  // 1. ৳100 eligible purchase earns 1 point
  await runTest('৳100 eligible purchase earns 1 point', () => {
    const settings = createDefaultLoyaltySettings('biz-1');
    const calc = calculatePointsToEarn({
      settings,
      eligibleAmount: 100,
      now: baseNow,
    });
    assert.equal(calc.basePoints, 1);
    assert.equal(calc.totalPointsEarned, 1);
    assert.equal(calc.carryOut, 0);
  });

  // 2. ৳250 eligible purchase earns 2 points; remainder handled per remainderMode
  await runTest('৳250 eligible purchase earns 2 whole points and handles ৳50 remainder', () => {
    const carrySettings = { ...createDefaultLoyaltySettings('biz-1'), remainderMode: 'carry_forward' as const };
    const resCarry = calculatePointsToEarn({ settings: carrySettings, eligibleAmount: 250, now: baseNow });
    assert.equal(resCarry.totalPointsEarned, 2);
    assert.equal(resCarry.carryOut, 50);

    // Next ৳50 purchase combines with ৳50 carry = 1 extra point
    const resNext = calculatePointsToEarn({
      settings: carrySettings,
      eligibleAmount: 50,
      pendingSpendCarry: resCarry.carryOut,
      now: baseNow,
    });
    assert.equal(resNext.totalPointsEarned, 1);
    assert.equal(resNext.carryOut, 0);

    const floorSettings = { ...createDefaultLoyaltySettings('biz-1'), remainderMode: 'floor_per_sale' as const };
    const resFloor = calculatePointsToEarn({ settings: floorSettings, eligibleAmount: 250, now: baseNow });
    assert.equal(resFloor.totalPointsEarned, 2);
    assert.equal(resFloor.carryOut, 0);
  });

  // 3. Duplicate payment does not award duplicate points
  await runTest('Duplicate payment referenceKey does not award duplicate points', async () => {
    storage.clear();
    const settings = createDefaultLoyaltySettings('biz-dup');
    const refKey = 'earn:sale-dup-1:pay-1';
    const first = await loyaltyService.earnPoints({
      businessId: 'biz-dup',
      customerId: 'cust-1',
      branchId: 'branch-a',
      saleId: 'sale-dup-1',
      eligibleAmount: 500,
      pointsToAward: 5,
      referenceKey: refKey,
      settings,
      now: baseNow,
    });
    const second = await loyaltyService.earnPoints({
      businessId: 'biz-dup',
      customerId: 'cust-1',
      branchId: 'branch-a',
      saleId: 'sale-dup-1',
      eligibleAmount: 500,
      pointsToAward: 5,
      referenceKey: refKey,
      settings,
      now: baseNow,
    });
    assert.equal(first.id, second.id);
    const bundle = await loyaltyService.loadBundle('biz-dup');
    const total = bundle.transactions.reduce((s, t) => s + t.points, 0);
    assert.equal(bundle.transactions.length, 1);
    assert.equal(total, 5);
  });

  // 4. Partial payment follows configured rules
  await runTest('Partial payment respects paid_only, proportional_paid, and full_invoice', () => {
    const base = createDefaultLoyaltySettings('biz-1');
    const items = [
      { productId: 'p1', total: 600, category: 'Groceries' },
      { productId: 'p2', total: 400, category: 'Excluded' },
    ];

    const paidOnly = computeEligibleSaleAmount({
      settings: { ...base, partialPaymentRule: 'paid_only', eligibleCategories: ['Groceries'] },
      invoiceTotal: 1000,
      paidAmount: 500,
      paymentMethod: 'cash',
      items,
      saleStatus: 'partial',
    });
    assert.equal(paidOnly, 500);

    const proportional = computeEligibleSaleAmount({
      settings: { ...base, partialPaymentRule: 'proportional_paid', eligibleCategories: ['Groceries'] },
      invoiceTotal: 1000,
      paidAmount: 500,
      paymentMethod: 'cash',
      items,
      saleStatus: 'partial',
    });
    assert.equal(proportional, 300);

    const fullInvoice = computeEligibleSaleAmount({
      settings: { ...base, partialPaymentRule: 'full_invoice', eligibleCategories: ['Groceries'] },
      invoiceTotal: 1000,
      paidAmount: 500,
      paymentMethod: 'cash',
      items,
      saleStatus: 'partial',
    });
    assert.equal(fullInvoice, 600);
  });

  // 5. Partial return reverses correct proportional points
  await runTest('Partial return reverses correct proportional points', () => {
    const rev = calculateReturnReversalPoints({
      originalPointsEarned: 10,
      originalSaleTotal: 1000,
      refundedAmount: 300,
      isFullReturnOrVoid: false,
      alreadyReversedPoints: 0,
    });
    assert.equal(rev, 3);
  });

  // 6. Full refund/void reverses remaining earned points without double reversal
  await runTest('Full refund/void reverses remaining points and prevents double reversal', () => {
    const remaining = calculateReturnReversalPoints({
      originalPointsEarned: 10,
      originalSaleTotal: 1000,
      refundedAmount: 1000,
      isFullReturnOrVoid: true,
      alreadyReversedPoints: 3,
    });
    assert.equal(remaining, 7);

    const afterFull = calculateReturnReversalPoints({
      originalPointsEarned: 10,
      originalSaleTotal: 1000,
      refundedAmount: 1000,
      isFullReturnOrVoid: true,
      alreadyReversedPoints: 10,
    });
    assert.equal(afterFull, 0);
  });

  // 7. Points expire after 12 months by default
  await runTest('Points default expiry is exactly 12 months from earn date', () => {
    const settings = createDefaultLoyaltySettings('biz-1');
    assert.equal(settings.expiryMonths, 12);
    const earnDate = new Date('2026-01-10T10:00:00.000Z');
    const calc = calculatePointsToEarn({ settings, eligibleAmount: 1000, now: earnDate });
    const exp = new Date(calc.expiryDate);
    assert.equal(exp.getUTCFullYear(), 2027);
    assert.equal(exp.getUTCMonth(), 0);
    assert.equal(exp.getUTCDate(), 10);
  });

  // 8. Expired points cannot be redeemed
  await runTest('Expired points are excluded from redeemable balance and rejected on redeem', async () => {
    storage.clear();
    const settings = createDefaultLoyaltySettings('biz-exp');
    const pastEarnDate = new Date('2025-01-01T00:00:00.000Z');
    const nowDate = new Date('2026-06-01T00:00:00.000Z');

    const earnTx = await loyaltyService.earnPoints({
      businessId: 'biz-exp',
      customerId: 'cust-1',
      branchId: 'branch-a',
      eligibleAmount: 5000,
      pointsToAward: 50,
      referenceKey: 'earn:exp-1',
      settings,
      now: pastEarnDate,
    });

    const summary = computeCustomerLoyaltySummary({
      customer: makeCustomer(),
      transactions: [earnTx],
      sales: [],
      settings,
      now: nowDate,
    });
    assert.equal(summary.availableBalance, 0);
    assert.equal(summary.lifetimeExpired, 50);

    await assert.rejects(
      () =>
        loyaltyService.redeemPoints({
          businessId: 'biz-exp',
          customerId: 'cust-1',
          branchId: 'branch-a',
          points: 10,
          referenceKey: 'redeem:exp-fail',
          settings,
          now: nowDate,
        }),
      /Insufficient non-expired loyalty points/i
    );
  });

  // 9. Insufficient balance prevents redemption
  await runTest('Insufficient balance blocks redemption in both validator and service', async () => {
    storage.clear();
    const settings = createDefaultLoyaltySettings('biz-insuf');
    const validation = validatePointsRedemption({
      settings,
      availableBalance: 15,
      requestedPoints: 25,
      invoiceTotal: 1000,
    });
    assert.equal(validation.ok, false);
    assert.equal(validation.errorCode, 'insufficient_balance');

    await loyaltyService.earnPoints({
      businessId: 'biz-insuf',
      customerId: 'cust-1',
      branchId: 'branch-a',
      eligibleAmount: 1500,
      pointsToAward: 15,
      referenceKey: 'earn:insuf-1',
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
          referenceKey: 'redeem:insuf-fail',
          settings,
          now: baseNow,
        }),
      /Insufficient non-expired loyalty points/i
    );
  });

  // 10. Concurrent redemptions cannot create a negative balance
  await runTest('Concurrent redemptions via Promise.all cannot create negative balance', async () => {
    storage.clear();
    const settings = createDefaultLoyaltySettings('biz-conc');
    await loyaltyService.earnPoints({
      businessId: 'biz-conc',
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
        businessId: 'biz-conc',
        customerId: 'cust-1',
        branchId: 'branch-a',
        points: 70,
        referenceKey: 'redeem:conc-1',
        settings,
        now: baseNow,
      }),
      loyaltyService.redeemPoints({
        businessId: 'biz-conc',
        customerId: 'cust-1',
        branchId: 'branch-a',
        points: 70,
        referenceKey: 'redeem:conc-2',
        settings,
        now: baseNow,
      }),
    ]);

    const fulfilled = attempts.filter((a) => a.status === 'fulfilled');
    const rejected = attempts.filter((a) => a.status === 'rejected');
    assert.equal(fulfilled.length, 1);
    assert.equal(rejected.length, 1);

    const bundle = await loyaltyService.loadBundle('biz-conc');
    const summary = computeCustomerLoyaltySummary({
      customer: makeCustomer(),
      transactions: bundle.transactions,
      sales: [],
      settings,
      now: baseNow,
    });
    assert.equal(summary.availableBalance, 30);
    assert.ok(summary.availableBalance >= 0);
  });

  // 11. Business-wide scope shares points across branches
  await runTest('business_wide scope shares points across branches', () => {
    const settings = { ...createDefaultLoyaltySettings('biz-wide'), scope: 'business_wide' as const };
    const tx: LoyaltyTransaction[] = [
      {
        id: 't1',
        businessId: 'biz-wide',
        customerId: 'cust-1',
        branchId: 'branch-a',
        scopeKey: 'business_wide',
        transactionType: 'earn',
        points: 40,
        remainingPoints: 40,
        eligibleAmount: 4000,
        ruleSnapshot: {},
        balanceAfter: 40,
        expiryDate: '2027-06-01T00:00:00.000Z',
        isExpired: false,
        referenceKey: 'ref-a',
        createdAt: '2026-06-01T00:00:00.000Z',
      },
      {
        id: 't2',
        businessId: 'biz-wide',
        customerId: 'cust-1',
        branchId: 'branch-b',
        scopeKey: 'business_wide',
        transactionType: 'earn',
        points: 25,
        remainingPoints: 25,
        eligibleAmount: 2500,
        ruleSnapshot: {},
        balanceAfter: 65,
        expiryDate: '2027-06-01T00:00:00.000Z',
        isExpired: false,
        referenceKey: 'ref-b',
        createdAt: '2026-06-01T01:00:00.000Z',
      },
    ];

    const summaryFromBranchA = computeCustomerLoyaltySummary({
      customer: makeCustomer(),
      transactions: tx,
      sales: [],
      settings,
      activeBranchId: 'branch-a',
      now: baseNow,
    });
    const summaryFromBranchB = computeCustomerLoyaltySummary({
      customer: makeCustomer(),
      transactions: tx,
      sales: [],
      settings,
      activeBranchId: 'branch-b',
      now: baseNow,
    });
    assert.equal(summaryFromBranchA.availableBalance, 65);
    assert.equal(summaryFromBranchB.availableBalance, 65);
  });

  // 12. Branch-specific scope isolates points by branch
  await runTest('branch_specific scope keeps points isolated per branch', async () => {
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

    const bundle = await loyaltyService.loadBundle('biz-br');
    const balA = computeCustomerLoyaltySummary({
      customer: makeCustomer(),
      transactions: bundle.transactions,
      sales: [],
      settings,
      activeBranchId: 'branch-a',
      now: baseNow,
    });
    const balB = computeCustomerLoyaltySummary({
      customer: makeCustomer(),
      transactions: bundle.transactions,
      sales: [],
      settings,
      activeBranchId: 'branch-b',
      now: baseNow,
    });
    assert.equal(balA.availableBalance, 50);
    assert.equal(balB.availableBalance, 0);

    await assert.rejects(
      () =>
        loyaltyService.redeemPoints({
          businessId: 'biz-br',
          customerId: 'cust-1',
          branchId: 'branch-b',
          points: 10,
          referenceKey: 'redeem:br-b-fail',
          settings,
          now: baseNow,
        }),
      /Insufficient non-expired loyalty points/i
    );
  });

  // 13. Different businesses cannot access each other's loyalty data + SQL migration safety & RLS
  await runTest('Business isolation holds in service layer and SQL migration enforces RLS safely', async () => {
    storage.clear();
    const settingsA = createDefaultLoyaltySettings('biz-alpha');
    await loyaltyService.earnPoints({
      businessId: 'biz-alpha',
      customerId: 'cust-shared-id',
      branchId: 'branch-a',
      eligibleAmount: 8000,
      pointsToAward: 80,
      referenceKey: 'earn:alpha-1',
      settings: settingsA,
      now: baseNow,
    });

    const bundleB = await loyaltyService.loadBundle('biz-beta');
    assert.equal(bundleB.transactions.length, 0);

    const migrationPath = path.resolve('supabase/migrations/20261225_customer_loyalty_program.sql');
    assert.ok(fs.existsSync(migrationPath), 'Migration file must exist');
    const rawSql = fs.readFileSync(migrationPath, 'utf8');
    const codeSql = stripSqlComments(rawSql);

    // Zero destructive statements on executable SQL
    assert.equal(/\bDROP\s+TABLE\b/i.test(codeSql), false, 'Migration must not DROP TABLE');
    assert.equal(/\bDELETE\s+FROM\b/i.test(codeSql), false, 'Migration must not DELETE FROM');
    assert.equal(/\bTRUNCATE\b/i.test(codeSql), false, 'Migration must not TRUNCATE');

    // Required RLS, business isolation, branch helper, and atomic RPCs
    assert.match(codeSql, /ENABLE ROW LEVEL SECURITY/i);
    assert.match(codeSql, /loyalty_can_access_branch/i);
    assert.match(codeSql, /loyalty_get_or_init_settings/i);
    assert.match(codeSql, /loyalty_earn_points/i);
    assert.match(codeSql, /loyalty_redeem_points/i);
    assert.match(codeSql, /loyalty_reverse_points/i);
    assert.match(codeSql, /loyalty_expire_due_points/i);
    assert.match(codeSql, /FOR UPDATE/i);
  });

  // 14. Unauthorized users cannot modify settings
  await runTest('Unauthorized users are blocked from modifying loyalty settings (client & SQL RLS)', async () => {
    const settings = createDefaultLoyaltySettings('biz-sec');
    await assert.rejects(
      () => loyaltyService.saveSettings('biz-sec', { ...settings, earnSpendUnit: 50 }, false),
      /Only authorized Owners or Super Admins/i
    );

    const migrationPath = path.resolve('supabase/migrations/20261225_customer_loyalty_program.sql');
    const codeSql = stripSqlComments(fs.readFileSync(migrationPath, 'utf8'));
    assert.match(codeSql, /loyalty_settings_owner_write/i);
    assert.match(codeSql, /owner/i);
  });

  // 15. PC and mobile produce identical loyalty balances
  await runTest('PC and mobile compute identical loyalty balances deterministically', () => {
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

    const pcView = computeCustomerLoyaltySummary({
      customer: makeCustomer(),
      transactions,
      sales,
      settings,
      now: baseNow,
    });
    const mobileView = computeCustomerLoyaltySummary({
      customer: makeCustomer(),
      transactions: transactions.slice().reverse(),
      sales,
      settings,
      now: baseNow,
    });

    assert.equal(pcView.availableBalance, mobileView.availableBalance);
    assert.equal(pcView.availableBalance, 85);
    assert.equal(pcView.vipTier, mobileView.vipTier);
    assert.equal(pcView.lifetimeEarned, mobileView.lifetimeEarned);
    assert.equal(pcView.lifetimeRedeemed, mobileView.lifetimeRedeemed);
    assert.equal(pcView.loyaltyCardCode, mobileView.loyaltyCardCode);
  });

  console.log(`\nALL ${passed}/15 LOYALTY PROGRAM TESTS PASSED.`);
}

main().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
