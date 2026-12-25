import React from 'react';
import { LegacyAppModule } from './rbacDefaults';

type RouteLoader = () => Promise<{ default: React.ComponentType<any> }>;

const ROUTE_LOADERS: Record<string, RouteLoader> = {
  pos: () => import('../components/pos/POSView').then(m => ({ default: m.POSView })),
  sales: () => import('../components/sales/SalesHistoryView').then(m => ({ default: m.SalesHistoryView })),
  products: () => import('../components/products/ProductsView').then(m => ({ default: m.ProductsView })),
  inventory: () => import('../components/inventory/InventoryView').then(m => ({ default: m.InventoryView })),
  purchases: () => import('../components/purchases/PurchasesView').then(m => ({ default: m.PurchasesView })),
  customers: () => import('../components/customers/CustomersView').then(m => ({ default: m.CustomersView })),
  suppliers: () => import('../components/suppliers/SuppliersView').then(m => ({ default: m.SuppliersView })),
  accounts: () => import('../components/accounts/AccountsView').then(m => ({ default: m.AccountsView })),
  reports: () => import('../components/reports/ReportsView').then(m => ({ default: m.ReportsView })),
  employees: () => import('../components/employees/EmployeesView').then(m => ({ default: m.EmployeesView })),
  branches: () => import('../components/branches/BranchesView').then(m => ({ default: m.BranchesView })),
  settings: () => import('../components/settings/SettingsView').then(m => ({ default: m.SettingsView })),
  sellers: () => import('../components/sellers/SellerManagementView').then(m => ({ default: m.SellerManagementView })),
  setup: () => import('../components/setup/BusinessSetupWizard').then(m => ({ default: m.BusinessSetupWizard })),
  'pricing-calculator': () =>
    import('../components/pricing/SmartPricingCalculatorView').then(m => ({
      default: m.SmartPricingCalculatorView,
    })),
  barcodes: () =>
    import('../components/barcodes/BarcodeLabelStudio').then(m => ({ default: m.BarcodeLabelStudio })),
  scanner: () => import('../components/scanner/ScannerView').then(m => ({ default: m.ScannerView })),
  catalog: () =>
    import('../components/catalog/ProductCatalogView').then(m => ({ default: m.ProductCatalogView })),
  returns: () =>
    import('../components/returns/ExchangeReturnView').then(m => ({ default: m.ExchangeReturnView })),
  reorder: () => import('../components/inventory/SmartReorderView').then(m => ({ default: m.SmartReorderView })),
  combos: () => import('../components/combos/ComboOffersView').then(m => ({ default: m.ComboOffersView })),
  users: () =>
    import('../components/users/UserStaffManagementView').then(m => ({
      default: m.UserStaffManagementView,
    })),
  platform: () =>
    import('../components/platform/SuperAdminDashboardView').then(m => ({
      default: m.SuperAdminDashboardView,
    })),
  billing: () =>
    import('../components/billing/BillingSubscriptionView').then(m => ({
      default: m.BillingSubscriptionView,
    })),
  'wireless-scanner': () =>
    import('../components/scanner/MobileWirelessScannerView').then(m => ({
      default: m.MobileWirelessScannerView,
    })),
  'wholesale-markets': () =>
    import('../components/wholesale-market/WholesaleMarketGuideView').then(m => ({
      default: m.WholesaleMarketGuideView,
    })),
  loyalty: () =>
    import('../components/loyalty/LoyaltyProgramView').then(m => ({
      default: m.LoyaltyProgramView,
    })),
};

const ROUTE_TO_MODULE: Record<string, LegacyAppModule> = {
  dashboard: 'dashboard',
  pos: 'pos',
  sales: 'sales',
  products: 'products',
  inventory: 'stock',
  purchases: 'purchases',
  customers: 'customers',
  suppliers: 'suppliers',
  accounts: 'accounts',
  reports: 'reports',
  users: 'users',
  employees: 'employees',
  sellers: 'sellers',
  branches: 'branches',
  settings: 'settings',
  'pricing-calculator': 'pricing',
  returns: 'returns',
  catalog: 'catalog',
  barcodes: 'barcodes',
  scanner: 'scanner',
  reorder: 'reorder',
  combos: 'combos',
  billing: 'billing',
  'wireless-scanner': 'pos',
  'wholesale-markets': 'wholesale-markets',
  loyalty: 'loyalty',
};

const HIGH_PRIORITY_ROUTES = [
  'pos',
  'sales',
  'purchases',
  'inventory',
  'products',
  'customers',
  'reports',
  'accounts',
];

const SECONDARY_ROUTES = [
  'returns',
  'catalog',
  'suppliers',
  'combos',
  'reorder',
  'barcodes',
  'settings',
  'billing',
];

const loadedComponentMap = new Map<string, React.ComponentType<any>>();
const inFlightLoadMap = new Map<string, Promise<React.ComponentType<any>>>();
const lazyComponentMap = new Map<string, React.LazyExoticComponent<React.ComponentType<any>>>();

function loadRouteInternal(routeId: string): Promise<React.ComponentType<any>> | null {
  const alreadyLoaded = loadedComponentMap.get(routeId);
  if (alreadyLoaded) return Promise.resolve(alreadyLoaded);

  const inFlight = inFlightLoadMap.get(routeId);
  if (inFlight) return inFlight;

  const loader = ROUTE_LOADERS[routeId];
  if (!loader) return null;

  const promise = loader()
    .then(mod => {
      loadedComponentMap.set(routeId, mod.default);
      return mod.default;
    })
    .finally(() => {
      inFlightLoadMap.delete(routeId);
    });

  inFlightLoadMap.set(routeId, promise);
  return promise;
}

export function getLazyRouteComponent(
  routeId: string
): React.LazyExoticComponent<React.ComponentType<any>> | null {
  if (!ROUTE_LOADERS[routeId]) return null;
  let lazyComp = lazyComponentMap.get(routeId);
  if (!lazyComp) {
    lazyComp = React.lazy(async () => {
      const comp = await loadRouteInternal(routeId);
      if (!comp) {
        throw new Error(`Unknown route module: ${routeId}`);
      }
      return { default: comp };
    });
    lazyComponentMap.set(routeId, lazyComp);
  }
  return lazyComp;
}

/**
 * Returns the synchronously resolved component if already prefetched or previously visited.
 * Rendering this directly completely eliminates <Suspense> flicker and fallback spinners!
 */
export function getResolvedRouteComponent(routeId: string): React.ComponentType<any> | null {
  return loadedComponentMap.get(routeId) || null;
}

export function isRoutePrefetched(routeId: string): boolean {
  return loadedComponentMap.has(routeId);
}

export function prefetchRoute(routeId: string): Promise<void> {
  const promise = loadRouteInternal(routeId);
  if (!promise) return Promise.resolve();
  return promise.then(() => undefined).catch(() => undefined);
}

export async function prefetchRoutes(routeIds: string[]): Promise<void> {
  await Promise.all(routeIds.map(id => prefetchRoute(id)));
}

export function scheduleIdleRoutePrefetch(
  canAccess: (moduleKey: LegacyAppModule) => boolean
): () => void {
  if (typeof window === 'undefined') return () => {};

  let cancelled = false;
  const timers: number[] = [];
  let idleHandle: number | null = null;

  const filterAllowed = (list: string[]) =>
    list.filter(routeId => {
      const mod = ROUTE_TO_MODULE[routeId];
      return !mod || canAccess(mod);
    });

  const runStaggered = () => {
    if (cancelled) return;
    const tier1 = filterAllowed(HIGH_PRIORITY_ROUTES);
    const tier2 = filterAllowed(SECONDARY_ROUTES);

    // Batch 1: top 4 operational routes (POS, Sales, Purchases, Inventory)
    void prefetchRoutes(tier1.slice(0, 4));

    // Batch 2: remaining primary routes (Products, Customers, Reports, Accounts)
    const t2 = window.setTimeout(() => {
      if (!cancelled) void prefetchRoutes(tier1.slice(4));
    }, 350);
    timers.push(t2);

    // Batch 3: secondary routes during quiet time
    const t3 = window.setTimeout(() => {
      if (!cancelled) void prefetchRoutes(tier2);
    }, 1100);
    timers.push(t3);
  };

  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };

  if (typeof w.requestIdleCallback === 'function') {
    idleHandle = w.requestIdleCallback(runStaggered, { timeout: 600 });
  } else {
    const t0 = window.setTimeout(runStaggered, 200);
    timers.push(t0);
  }

  return () => {
    cancelled = true;
    if (idleHandle !== null && typeof w.cancelIdleCallback === 'function') {
      w.cancelIdleCallback(idleHandle);
    }
    timers.forEach(id => window.clearTimeout(id));
  };
}

export function getRoutePrefetchSnapshot(): {
  totalRegistered: number;
  loadedCount: number;
  loadedRoutes: string[];
} {
  return {
    totalRegistered: Object.keys(ROUTE_LOADERS).length,
    loadedCount: loadedComponentMap.size,
    loadedRoutes: Array.from(loadedComponentMap.keys()),
  };
}
