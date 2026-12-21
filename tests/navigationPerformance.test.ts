import assert from 'node:assert/strict';
import { ScopedQueryCache, buildScopedCacheKey } from '../src/utils/queryCache';
import {
  getLazyRouteComponent,
  getResolvedRouteComponent,
  getRoutePrefetchSnapshot,
  isRoutePrefetched,
  prefetchRoute,
  prefetchRoutes,
} from '../src/utils/routePrefetch';
import { computeDashboardMetrics } from '../src/utils/dashboardMetrics';
import { Account, Branch, Customer, Expense, Product, Purchase, Sale, Supplier } from '../src/types';

async function sleep(ms: number) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function runTests() {
  // 1. ScopedQueryCache: cold fetch vs warm cache hit + in-flight deduplication
  {
    const cache = new ScopedQueryCache();
    let networkCalls = 0;

    const key = buildScopedCacheKey({
      businessId: 'biz_1',
      branchId: 'branch_a',
      userId: 'user_1',
      domain: 'subscription_billing',
    });

    const fetcher = async () => {
      networkCalls += 1;
      await sleep(35);
      return { plan: 'pro', active: true, call: networkCalls };
    };

    // Cold fetch (also deduplicating 10 simultaneous callers)
    const tColdStart = performance.now();
    const concurrentResults = await Promise.all(
      Array.from({ length: 10 }, () =>
        cache.fetch({
          key,
          fetcher,
          tags: ['billing:biz_1', 'biz:biz_1'],
          businessId: 'biz_1',
          branchId: 'branch_a',
          staleTimeMs: 30_000,
        })
      )
    );
    const coldMs = performance.now() - tColdStart;

    assert.equal(networkCalls, 1, '10 concurrent callers to same key must trigger only 1 network request');
    assert.equal(concurrentResults.filter(r => !r.deduped).length, 1);
    assert.equal(concurrentResults.filter(r => r.deduped).length, 9);

    // Repeat navigation cache hit
    const tWarmStart = performance.now();
    const warmRes = await cache.fetch({
      key,
      fetcher,
      tags: ['billing:biz_1', 'biz:biz_1'],
      businessId: 'biz_1',
      branchId: 'branch_a',
      staleTimeMs: 30_000,
    });
    const warmMs = performance.now() - tWarmStart;

    assert.equal(warmRes.fromCache, true);
    assert.equal(networkCalls, 1, 'Warm cache hit must not trigger additional network requests');
    assert.ok(warmMs < 5, `Cached repeat navigation hit must be <5ms, took ${warmMs.toFixed(3)}ms`);
    assert.ok(coldMs > warmMs * 5, 'Warm cache hit should be dramatically faster than cold network roundtrip');
  }

  // 2. SWR (Stale-While-Revalidate): instant cached render + background refresh
  {
    const cache = new ScopedQueryCache();
    let version = 1;
    const key = buildScopedCacheKey({ businessId: 'biz_swr', domain: 'platform_snapshot' });

    cache.set(key, { version: 1 }, { tags: ['platform-admin'], businessId: 'biz_swr', branchId: 'all' });

    // Force stale check via staleTimeMs: -1
    let cachedDelivered: number | null = null;
    let freshDelivered: number | null = null;
    let isStaleFlag = false;

    const tStart = performance.now();
    await cache.swr({
      key,
      staleTimeMs: -1,
      fetcher: async () => {
        await sleep(25);
        version += 1;
        return { version };
      },
      onCached: (data, isStale) => {
        cachedDelivered = data.version;
        isStaleFlag = isStale;
      },
      onFresh: data => {
        freshDelivered = data.version;
      },
    });
    const swrReturnMs = performance.now() - tStart;

    assert.equal(cachedDelivered, 1, 'SWR must deliver cached snapshot immediately');
    assert.equal(isStaleFlag, true, 'SWR must mark stale snapshot');
    assert.ok(swrReturnMs < 10, `SWR must return immediately without awaiting background revalidation (${swrReturnMs.toFixed(2)}ms)`);

    await sleep(45);
    assert.equal(freshDelivered, 2, 'SWR background revalidation must deliver fresh payload asynchronously');
  }

  // 3. Multi-Tenant & Multi-Branch Cache Isolation + Selective Invalidation
  {
    const cache = new ScopedQueryCache();
    const bizABranch1 = buildScopedCacheKey({ businessId: 'biz_A', branchId: 'br_1', domain: 'sales_summary' });
    const bizABranch2 = buildScopedCacheKey({ businessId: 'biz_A', branchId: 'br_2', domain: 'sales_summary' });
    const bizABusinessWide = buildScopedCacheKey({ businessId: 'biz_A', branchId: 'all', domain: 'subscription' });
    const bizBBranch1 = buildScopedCacheKey({ businessId: 'biz_B', branchId: 'br_1', domain: 'sales_summary' });

    assert.notEqual(bizABranch1, bizABranch2);
    assert.notEqual(bizABranch1, bizBBranch1);

    cache.set(bizABranch1, { total: 1000 }, { tags: ['sales:biz_A'], businessId: 'biz_A', branchId: 'br_1' });
    cache.set(bizABranch2, { total: 2000 }, { tags: ['sales:biz_A'], businessId: 'biz_A', branchId: 'br_2' });
    cache.set(bizABusinessWide, { plan: 'pro' }, { tags: ['billing:biz_A'], businessId: 'biz_A', branchId: 'all' });
    cache.set(bizBBranch1, { total: 9999 }, { tags: ['sales:biz_B'], businessId: 'biz_B', branchId: 'br_1' });

    // Switching branch within biz_A to br_2 clears br_1 branch-scoped data, keeps br_2, keeps business-wide & biz_B
    const removedOnBranchSwitch = cache.invalidateBranchScoped('biz_A', 'br_2');
    assert.equal(removedOnBranchSwitch, 1);
    assert.equal(cache.get(bizABranch1), null, 'Old branch scoped cache must be cleared on branch switch');
    assert.deepEqual(cache.get<{ total: number }>(bizABranch2)?.data, { total: 2000 });
    assert.deepEqual(cache.get<{ plan: string }>(bizABusinessWide)?.data, { plan: 'pro' });
    assert.deepEqual(cache.get<{ total: number }>(bizBBranch1)?.data, { total: 9999 });

    // Switching away from biz_A clears all biz_A entries, keeps biz_B untouched
    cache.invalidateByBusiness('biz_A');
    assert.equal(cache.get(bizABranch2), null);
    assert.equal(cache.get(bizABusinessWide), null);
    assert.deepEqual(cache.get<{ total: number }>(bizBBranch1)?.data, { total: 9999 });
  }

  // 4. Route Prefetch Registry: all 26 routes registered + instant synchronous resolution once prefetched
  {
    const initialSnap = getRoutePrefetchSnapshot();
    assert.equal(initialSnap.totalRegistered, 26, 'All 26 lazy ERP routes must be registered for prefetching');
    assert.ok(getLazyRouteComponent('wireless-scanner'), 'wireless-scanner route must be registered');
    assert.ok(getLazyRouteComponent('wholesale-markets'), 'wholesale-markets route must be registered');

    const primaryNavFlow = ['sales', 'purchases', 'customers', 'reports'];
    for (const routeId of primaryNavFlow) {
      assert.ok(getLazyRouteComponent(routeId), `Route ${routeId} must provide a lazy component`);
    }

    const tPrefetch = performance.now();
    await prefetchRoutes(primaryNavFlow);
    const prefetchMs = performance.now() - tPrefetch;

    for (const routeId of primaryNavFlow) {
      assert.equal(isRoutePrefetched(routeId), true, `Route ${routeId} must be marked prefetched`);
      const resolved = getResolvedRouteComponent(routeId);
      assert.ok(resolved, `Route ${routeId} must resolve synchronously after prefetch to skip Suspense fallback`);
    }

    // Subsequent prefetch call must resolve near-instantly (already cached in loadedComponentMap)
    const tRepeatStart = performance.now();
    await prefetchRoute('sales');
    const repeatMs = performance.now() - tRepeatStart;
    assert.ok(repeatMs < 2, `Already-prefetched route check must be <2ms (got ${repeatMs.toFixed(3)}ms, initial batch ${prefetchMs.toFixed(1)}ms)`);
  }

  // 5. Multi-Branch Dashboard Metrics Computation Benchmark (2,000 sales + 1,000 products)
  {
    const branches: Branch[] = [
      { id: 'br_main', name: 'Main Branch', location: 'Dhaka', mobile: '01700000001', isMain: true },
      { id: 'br_north', name: 'North Branch', location: 'Uttara', mobile: '01700000002', isMain: false },
    ];
    const nowIso = new Date().toISOString();
    const products: Product[] = Array.from({ length: 1000 }, (_, i) => ({
      id: `p_${i}`,
      code: `SKU-${i}`,
      barcode: `89400${i}`,
      name: `Product ${i}`,
      category: 'General',
      purchasePrice: 100,
      salePrice: 150,
      currentStock: 20,
      minStockAlert: 5,
      unit: 'pcs',
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
    }));
    const sales: Sale[] = Array.from({ length: 2000 }, (_, i) => ({
      id: `s_${i}`,
      invoiceNumber: `INV-${1000 + i}`,
      date: nowIso,
      customerId: 'c_1',
      customerName: 'Walk-in',
      items: [
        {
          productId: `p_${i % 1000}`,
          productName: `Product ${i % 1000}`,
          sku: `SKU-${i % 1000}`,
          quantity: 1,
          purchasePrice: 100,
          salePrice: 150,
          unitPrice: 150,
          discount: 0,
          total: 150,
        },
      ],
      subtotal: 150,
      discount: 0,
      tax: 0,
      vatTaxRate: 0,
      vatTaxAmount: 0,
      total: 150,
      paid: 150,
      due: 0,
      paymentMethod: 'cash',
      payments: [{ method: 'cash', amount: 150 }],
      servedBy: 'Admin',
      status: 'paid',
      branchId: i % 2 === 0 ? 'br_main' : 'br_north',
    }));
    const purchases: Purchase[] = [];
    const expenses: Expense[] = [];
    const customers: Customer[] = [];
    const suppliers: Supplier[] = [];
    const accounts: Account[] = [];

    const t0 = performance.now();
    const mainMetrics = computeDashboardMetrics({
      sales,
      purchases,
      expenses,
      products,
      customers,
      suppliers,
      accounts,
      branches,
      branchId: 'br_main',
      range: 'today',
      chartDays: 14,
    });
    const northMetrics = computeDashboardMetrics({
      sales,
      purchases,
      expenses,
      products,
      customers,
      suppliers,
      accounts,
      branches,
      branchId: 'br_north',
      range: 'today',
      chartDays: 14,
    });
    const elapsedMs = performance.now() - t0;

    assert.equal(mainMetrics.salesCount, 1000, 'Main branch must strictly scope to its 1000 sales');
    assert.equal(northMetrics.salesCount, 1000, 'North branch must strictly scope to its 1000 sales');
    assert.equal(mainMetrics.salesTotal, 150_000);
    assert.equal(northMetrics.salesTotal, 150_000);
    assert.ok(elapsedMs < 150, `Two branch computations over 2000 sales + 1000 products must finish <150ms, took ${elapsedMs.toFixed(1)}ms`);
  }

  console.log('ALL NAVIGATION PERFORMANCE, CACHING, PREFETCH & MULTI-BRANCH TESTS PASSED!');
}

runTests().catch(err => {
  console.error(err);
  process.exit(1);
});
