import {
  Account,
  AccountTransaction,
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
} from '../types';
import {
  formatDhakaMonthDayLabel,
  getDhakaDateParts,
  getDhakaIsoDate,
  shiftDhakaIsoDate,
  toDhakaDateKey,
} from './clockUtils';
import {
  computeDashboardDueSummary,
  computeInstallmentScheduledReceivableBreakdown,
} from './dueManagementUtils';

export type DashboardTimeRange = 'today' | '7d' | '30d' | 'all';
export type SalesHistoryDateRange =
  | 'all'
  | 'today'
  | 'yesterday'
  | '7d'
  | '30d'
  | 'week'
  | 'month'
  | 'this_month'
  | 'year';

export interface InstallmentDashboardStats {
  installmentSalesTotal: number;
  installmentAgreementCount: number;
  installmentCollectedTotal: number;
  downPaymentsCollected: number;
  installmentPaymentsCollected: number;
  remainingInstallmentBalance: number;
  activeAgreementsCount: number;
  scheduledReceivableTotal: number;
  overdueScheduledReceivable: number;
  todayDueScheduledReceivable: number;
  futureScheduledReceivable: number;
  overdueInstallmentCount: number;
  todayInstallmentCount: number;
  futureInstallmentCount: number;
  overdueAgreementCount: number;
}

export interface SalesBreakdownMetrics {
  todaySalesTotal: number;
  todaySalesCount: number;
  totalSalesNet: number;
  salesCount: number;
  grossSales: number;
  discountsTotal: number;
  returnsAndRefundsTotal: number;
  returnedSalesCount: number;
  voidedSalesCount: number;
  voidedSalesTotal: number;
  paidTotal: number;
  dueTotal: number;
  cashTotal: number;
  bkashTotal: number;
  nagadTotal: number;
  rocketTotal: number;
  bankTotal: number;
  mixedSalesTotal: number;
  mixedSalesCount: number;
  installmentSalesTotal: number;
  installmentSalesCount: number;
}

export interface DailyAnalyticsPoint {
  dateKey: string;
  label: string;
  salesAmount: number;
  salesCount: number;
  purchaseAmount: number;
  purchaseCount: number;
  expenseAmount: number;
  cogsAmount: number;
  netProfit: number;
}

export interface TopSellingProductStat {
  productId: string;
  productName: string;
  sku: string;
  quantitySold: number;
  revenue: number;
}

export interface BranchPerformanceStat {
  branchId: string;
  branchName: string;
  location: string;
  isMain: boolean;
  salesCount: number;
  salesTotal: number;
  purchaseTotal: number;
  dueTotal: number;
}

export interface BranchScopeResolution {
  availableBranches: Branch[];
  authorizedBranchIds?: string[];
  mainBranchId?: string;
  isAllBranches: boolean;
  activeBranch: Branch | null;
  effectiveBranchId?: string;
}

export interface BranchAlertCounts {
  outOfStockCount: number;
  lowStockCount: number;
  lossMakingCount: number;
  dueCustomersCount: number;
  overdueInstallmentCount: number;
}

const round2 = (n: number): number => Math.round((Number(n) || 0) * 100) / 100;

function toBranchSet(ids?: string[] | Set<string>): Set<string> | undefined {
  if (!ids) return undefined;
  const s = ids instanceof Set ? ids : new Set(ids.filter(Boolean));
  return s.size > 0 ? s : undefined;
}

/**
 * Normalizes either a calendar date string (`YYYY-MM-DD`) or ISO timestamp
 * into an authoritative `Asia/Dhaka` `YYYY-MM-DD` key.
 */
export function getLocalDateKey(isoOrDate: string | Date): string {
  return toDhakaDateKey(isoOrDate);
}

export function resolveMainBranchId(branches: Branch[]): string | undefined {
  return (branches.find(b => b.isMain) || branches[0])?.id;
}

/**
 * Resolves a concrete branch ID when persisting new operational records (sales, purchases,
 * installment agreements). Never returns `'all'`.
 */
export function resolveConcreteBranchId(
  preferredBranchId: string | undefined,
  branches: Branch[]
): string {
  const clean = String(preferredBranchId || '').trim();
  if (clean && clean !== 'all') {
    if (branches.length === 0 || branches.some(b => b.id === clean)) {
      return clean;
    }
  }
  return resolveMainBranchId(branches) || '';
}

export function resolveBranchScope(params: {
  branches: Branch[];
  activeBranchId?: string;
  authorizedBranchIds?: string[];
}): BranchScopeResolution {
  const { branches, activeBranchId, authorizedBranchIds } = params;
  const authSet = toBranchSet(authorizedBranchIds);
  const availableBranches = authSet
    ? branches.filter(b => authSet.has(b.id))
    : branches;
  const mainBranchId = resolveMainBranchId(branches);
  const isAllBranches = activeBranchId === 'all' && availableBranches.length > 1;
  const activeBranch = isAllBranches
    ? null
    : availableBranches.find(b => b.id === activeBranchId) || availableBranches[0] || null;
  const effectiveBranchId = isAllBranches
    ? undefined
    : activeBranch?.id || (activeBranchId && activeBranchId !== 'all' ? activeBranchId : undefined);

  return {
    availableBranches,
    authorizedBranchIds: authSet ? Array.from(authSet) : undefined,
    mainBranchId,
    isAllBranches,
    activeBranch,
    effectiveBranchId,
  };
}

export function matchesBranchFilter(
  itemBranchId: string | undefined,
  scopedBranchId: string | undefined,
  mainBranchId?: string,
  options?: {
    includeUnassignedOnNonMain?: boolean;
    authorizedBranchIds?: string[] | Set<string>;
  }
): boolean {
  const authSet = toBranchSet(options?.authorizedBranchIds);
  const normalizedItem = String(itemBranchId || '').trim();

  if (!scopedBranchId || scopedBranchId === 'all') {
    if (!authSet) return true;
    if (normalizedItem) return authSet.has(normalizedItem);
    if (options?.includeUnassignedOnNonMain) return true;
    if (mainBranchId) return authSet.has(mainBranchId);
    return true;
  }

  if (authSet && !authSet.has(scopedBranchId)) {
    return false;
  }

  if (normalizedItem) {
    return normalizedItem === scopedBranchId;
  }
  if (options?.includeUnassignedOnNonMain) {
    return true;
  }
  if (mainBranchId) {
    return scopedBranchId === mainBranchId;
  }
  return true;
}

export function isWithinRange(dateStr: string, range: DashboardTimeRange, now = new Date()): boolean {
  if (range === 'all') return true;
  const targetKey = getLocalDateKey(dateStr);
  if (!targetKey) return false;
  const todayKey = getLocalDateKey(now);
  if (range === 'today') return targetKey === todayKey;

  const days = range === '7d' ? 7 : 30;
  const cutoffKey = shiftDhakaIsoDate(todayKey, -(days - 1));
  return targetKey >= cutoffKey && targetKey <= todayKey;
}

export function createSalesRangeMatcher(
  range: SalesHistoryDateRange,
  now = new Date()
): (dateStr: string) => boolean {
  if (range === 'all') return () => true;
  const todayKey = getLocalDateKey(now);
  if (range === 'today') {
    return (dateStr: string) => {
      const targetKey = getLocalDateKey(dateStr);
      return Boolean(targetKey) && targetKey === todayKey;
    };
  }
  if (range === 'yesterday') {
    const yesterdayKey = shiftDhakaIsoDate(todayKey, -1);
    return (dateStr: string) => {
      const targetKey = getLocalDateKey(dateStr);
      return Boolean(targetKey) && targetKey === yesterdayKey;
    };
  }
  if (range === 'this_month') {
    const { year, month } = getDhakaDateParts(now);
    const monthStartKey = `${year}-${String(month).padStart(2, '0')}-01`;
    return (dateStr: string) => {
      const targetKey = getLocalDateKey(dateStr);
      return Boolean(targetKey) && targetKey >= monthStartKey && targetKey <= todayKey;
    };
  }
  if (range === 'year') {
    const { year } = getDhakaDateParts(now);
    const yearStartKey = `${year}-01-01`;
    return (dateStr: string) => {
      const targetKey = getLocalDateKey(dateStr);
      return Boolean(targetKey) && targetKey >= yearStartKey && targetKey <= todayKey;
    };
  }
  const days = range === '7d' || range === 'week' ? 7 : 30;
  const cutoffKey = shiftDhakaIsoDate(todayKey, -(days - 1));
  return (dateStr: string) => {
    const targetKey = getLocalDateKey(dateStr);
    return Boolean(targetKey) && targetKey >= cutoffKey && targetKey <= todayKey;
  };
}

export function isWithinSalesRange(
  dateStr: string,
  range: SalesHistoryDateRange,
  now = new Date()
): boolean {
  return createSalesRangeMatcher(range, now)(dateStr);
}

function createRangeMatcher(range: DashboardTimeRange, now: Date): (dateStr: string) => boolean {
  return createSalesRangeMatcher(range, now);
}

interface SaleReturnIndex {
  qtyBySaleAndProduct: Map<string, Map<string, number>>;
  amountBySaleAndProduct: Map<string, Map<string, number>>;
}

function buildSaleReturnIndex(saleReturns: SaleReturn[] = []): SaleReturnIndex {
  const qtyBySaleAndProduct = new Map<string, Map<string, number>>();
  const amountBySaleAndProduct = new Map<string, Map<string, number>>();

  for (const ret of saleReturns) {
    if (!ret.saleId || !Array.isArray(ret.items) || ret.items.length === 0) continue;
    let qtyMap = qtyBySaleAndProduct.get(ret.saleId);
    if (!qtyMap) {
      qtyMap = new Map<string, number>();
      qtyBySaleAndProduct.set(ret.saleId, qtyMap);
    }
    let amtMap = amountBySaleAndProduct.get(ret.saleId);
    if (!amtMap) {
      amtMap = new Map<string, number>();
      amountBySaleAndProduct.set(ret.saleId, amtMap);
    }
    for (const item of ret.items) {
      if (!item.productId) continue;
      qtyMap.set(item.productId, (qtyMap.get(item.productId) || 0) + Math.max(0, Number(item.quantity || 0)));
      amtMap.set(
        item.productId,
        (amtMap.get(item.productId) || 0) + Math.max(0, Number(item.totalRefund || 0))
      );
    }
  }

  return { qtyBySaleAndProduct, amountBySaleAndProduct };
}

function computeSaleNetCogs(sale: Sale, returnIndex: SaleReturnIndex): number {
  const items = sale.items || [];
  let originalCogs = 0;
  for (let i = 0; i < items.length; i++) {
    originalCogs += (items[i].purchasePrice || 0) * (items[i].quantity || 0);
  }

  const returnedProdQty = returnIndex.qtyBySaleAndProduct.get(sale.id);
  if (returnedProdQty && returnedProdQty.size > 0) {
    const remainingRetQty = new Map(returnedProdQty);
    let netCogs = 0;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const retAvail = remainingRetQty.get(it.productId) || 0;
      const qty = Math.max(0, it.quantity || 0);
      const returnedForLine = Math.min(qty, retAvail);
      if (returnedForLine > 0) {
        remainingRetQty.set(it.productId, retAvail - returnedForLine);
      }
      netCogs += (it.purchasePrice || 0) * Math.max(0, qty - returnedForLine);
    }
    return round2(netCogs);
  }

  const refunded = Math.max(0, sale.refundedAmount || 0);
  if (refunded > 0 && (sale.total || 0) > 0) {
    const netRatio = Math.max(0, 1 - Math.min(1, refunded / sale.total));
    return round2(originalCogs * netRatio);
  }

  return round2(originalCogs);
}

export function buildDailyAnalyticsSeries(
  sales: Sale[],
  purchases: Purchase[],
  expenses: Expense[],
  days = 14,
  now = new Date(),
  saleReturns: SaleReturn[] = []
): DailyAnalyticsPoint[] {
  const validSales = sales.filter(s => s.status !== 'voided' && s.status !== 'returned');
  const returnIndex = buildSaleReturnIndex(saleReturns);
  const map = new Map<string, DailyAnalyticsPoint>();
  const orderedKeys: string[] = [];

  const todayKey = getLocalDateKey(now);

  for (let i = days - 1; i >= 0; i--) {
    const dateKey = shiftDhakaIsoDate(todayKey, -i);
    const label = formatDhakaMonthDayLabel(dateKey);
    orderedKeys.push(dateKey);
    map.set(dateKey, {
      dateKey,
      label,
      salesAmount: 0,
      salesCount: 0,
      purchaseAmount: 0,
      purchaseCount: 0,
      expenseAmount: 0,
      cogsAmount: 0,
      netProfit: 0,
    });
  }

  for (const s of validSales) {
    const key = getLocalDateKey(s.date);
    const pt = map.get(key);
    if (!pt) continue;
    pt.salesAmount += Math.max(0, (s.total || 0) - (s.refundedAmount || 0));
    pt.salesCount += 1;
    pt.cogsAmount += computeSaleNetCogs(s, returnIndex);
  }

  for (const p of purchases) {
    const key = getLocalDateKey(p.date);
    const pt = map.get(key);
    if (!pt) continue;
    pt.purchaseAmount += p.total || 0;
    pt.purchaseCount += 1;
  }

  for (const e of expenses) {
    const key = getLocalDateKey(e.date);
    const pt = map.get(key);
    if (!pt) continue;
    pt.expenseAmount += e.amount || 0;
  }

  return orderedKeys.map(k => {
    const pt = map.get(k)!;
    const grossProfit = pt.salesAmount - pt.cogsAmount;
    return {
      ...pt,
      salesAmount: round2(pt.salesAmount),
      purchaseAmount: round2(pt.purchaseAmount),
      expenseAmount: round2(pt.expenseAmount),
      cogsAmount: round2(pt.cogsAmount),
      netProfit: round2(grossProfit - pt.expenseAmount),
    };
  });
}

function computeBranchScopedCustomerAndSupplierDues(params: {
  customers: Customer[];
  suppliers: Supplier[];
  validSales: Sale[];
  purchases: Purchase[];
  validAgreements: InstallmentAgreement[];
  agreementBySaleId: Map<string, InstallmentAgreement>;
  effectiveBranchId?: string;
  mainBranchId?: string;
  authorizedSet?: Set<string>;
}) {
  const {
    customers,
    suppliers,
    validSales,
    purchases,
    validAgreements,
    agreementBySaleId,
    effectiveBranchId,
    mainBranchId,
    authorizedSet,
  } = params;

  const branchFilterOpts = { authorizedBranchIds: authorizedSet };

  // Pre-aggregate customer tracked dues (all branches vs scoped branch)
  const allCustTracked = new Map<string, number>();
  const scopedCustTracked = new Map<string, number>();

  for (const s of validSales) {
    if (!s.customerId || agreementBySaleId.has(s.id)) continue;
    const dueAmt = Math.max(0, Number(s.due || 0));
    if (dueAmt <= 0.009) continue;
    allCustTracked.set(s.customerId, (allCustTracked.get(s.customerId) || 0) + dueAmt);
    if (matchesBranchFilter(s.branchId, effectiveBranchId, mainBranchId, branchFilterOpts)) {
      scopedCustTracked.set(s.customerId, (scopedCustTracked.get(s.customerId) || 0) + dueAmt);
    }
  }

  for (const agr of validAgreements) {
    if (!agr.customerId || agr.status === 'paid') continue;
    const rem = Math.max(0, Number(agr.remainingDue || 0));
    if (rem <= 0.009) continue;
    allCustTracked.set(agr.customerId, (allCustTracked.get(agr.customerId) || 0) + rem);
    if (matchesBranchFilter(agr.branchId, effectiveBranchId, mainBranchId, branchFilterOpts)) {
      scopedCustTracked.set(agr.customerId, (scopedCustTracked.get(agr.customerId) || 0) + rem);
    }
  }

  let totalCustomerDue = 0;
  let dueCustomersCount = 0;

  for (const c of customers) {
    const ledgerDue = Math.max(0, Number(c.currentDue || 0));
    if (ledgerDue <= 0.009) continue;

    const allTracked = allCustTracked.get(c.id) || 0;
    const scopedTracked = scopedCustTracked.get(c.id) || 0;
    const homeMatches = matchesBranchFilter(c.branchId, effectiveBranchId, mainBranchId, branchFilterOpts);
    const unlinkedOpening = Math.max(0, ledgerDue - allTracked);

    let scopedCustomerDue = 0;
    if (!effectiveBranchId && !authorizedSet) {
      scopedCustomerDue = ledgerDue;
    } else {
      const scale = allTracked > 0 ? Math.min(1, ledgerDue / allTracked) : 1;
      scopedCustomerDue = scopedTracked * scale + (homeMatches ? unlinkedOpening : 0);
      scopedCustomerDue = Math.min(ledgerDue, scopedCustomerDue);
    }

    if (scopedCustomerDue > 0.009) {
      totalCustomerDue += scopedCustomerDue;
      dueCustomersCount += 1;
    }
  }

  // Pre-aggregate supplier tracked dues (all branches vs scoped branch)
  const allSuppTracked = new Map<string, number>();
  const scopedSuppTracked = new Map<string, number>();

  for (const p of purchases) {
    if (!p.supplierId) continue;
    const dueAmt = Math.max(0, Number(p.due || 0));
    if (dueAmt <= 0.009) continue;
    allSuppTracked.set(p.supplierId, (allSuppTracked.get(p.supplierId) || 0) + dueAmt);
    if (matchesBranchFilter(p.branchId, effectiveBranchId, mainBranchId, branchFilterOpts)) {
      scopedSuppTracked.set(p.supplierId, (scopedSuppTracked.get(p.supplierId) || 0) + dueAmt);
    }
  }

  let totalSupplierDue = 0;
  for (const sup of suppliers) {
    const ledgerDue = Math.max(0, Number(sup.currentDue || 0));
    if (ledgerDue <= 0.009) continue;

    const allTracked = allSuppTracked.get(sup.id) || 0;
    const scopedTracked = scopedSuppTracked.get(sup.id) || 0;
    const homeMatches = matchesBranchFilter(sup.branchId, effectiveBranchId, mainBranchId, branchFilterOpts);
    const unlinkedOpening = Math.max(0, ledgerDue - allTracked);

    let scopedSupplierDue = 0;
    if (!effectiveBranchId && !authorizedSet) {
      scopedSupplierDue = ledgerDue;
    } else {
      const scale = allTracked > 0 ? Math.min(1, ledgerDue / allTracked) : 1;
      scopedSupplierDue = scopedTracked * scale + (homeMatches ? unlinkedOpening : 0);
      scopedSupplierDue = Math.min(ledgerDue, scopedSupplierDue);
    }

    if (scopedSupplierDue > 0.009) {
      totalSupplierDue += scopedSupplierDue;
    }
  }

  return {
    totalCustomerDue: round2(totalCustomerDue),
    dueCustomersCount,
    totalSupplierDue: round2(totalSupplierDue),
  };
}

export function computeDashboardMetrics(params: {
  sales: Sale[];
  purchases: Purchase[];
  expenses: Expense[];
  products: Product[];
  customers: Customer[];
  suppliers: Supplier[];
  accounts: Account[];
  branches: Branch[];
  saleReturns?: SaleReturn[];
  installmentAgreements?: InstallmentAgreement[];
  authorizedBranchIds?: string[];
  branchId?: string;
  range: DashboardTimeRange;
  chartDays?: 7 | 14 | 30;
  now?: Date;
}) {
  const {
    sales,
    purchases,
    expenses,
    products,
    customers,
    suppliers,
    accounts,
    branches,
    saleReturns = [],
    installmentAgreements = [],
    authorizedBranchIds,
    branchId,
    range,
    chartDays = 14,
    now = new Date(),
  } = params;

  const mainBranchId = resolveMainBranchId(branches);
  const authorizedSet = toBranchSet(authorizedBranchIds);
  const effectiveBranchId = branchId && branchId !== 'all' ? branchId : undefined;
  const branchOpts = { authorizedBranchIds: authorizedSet };

  const returnIndex = buildSaleReturnIndex(saleReturns);

  const invalidSaleIds = new Set<string>();
  const validBusinessSales: Sale[] = [];
  for (const s of sales) {
    if (s.status === 'voided' || s.status === 'returned') {
      invalidSaleIds.add(s.id);
    } else {
      validBusinessSales.push(s);
    }
  }

  const validBusinessAgreements: InstallmentAgreement[] = [];
  const agreementBySaleId = new Map<string, InstallmentAgreement>();
  for (const agr of installmentAgreements) {
    if (agr.isCancelled) continue;
    if (agr.saleId && invalidSaleIds.has(agr.saleId)) continue;
    validBusinessAgreements.push(agr);
    if (agr.saleId) agreementBySaleId.set(agr.saleId, agr);
  }

  const branchSales = sales.filter(s =>
    matchesBranchFilter(s.branchId, effectiveBranchId, mainBranchId, branchOpts)
  );
  const branchPurchases = purchases.filter(p =>
    matchesBranchFilter(p.branchId, effectiveBranchId, mainBranchId, branchOpts)
  );
  const branchExpenses = expenses.filter(e =>
    matchesBranchFilter(e.branchId, effectiveBranchId, mainBranchId, branchOpts)
  );
  const branchProducts = products.filter(p =>
    matchesBranchFilter(p.branchId, effectiveBranchId, mainBranchId, {
      includeUnassignedOnNonMain: true,
      authorizedBranchIds: authorizedSet,
    })
  );
  const branchAccounts = accounts.filter(a =>
    matchesBranchFilter(a.branchId, effectiveBranchId, mainBranchId, branchOpts)
  );

  const validBranchSales = branchSales.filter(
    s => s.status !== 'voided' && s.status !== 'returned'
  );

  const matchesRange = createRangeMatcher(range, now);
  const scopedSales = validBranchSales.filter(s => matchesRange(s.date));
  const scopedPurchases = branchPurchases.filter(p => matchesRange(p.date));
  const scopedExpenses = branchExpenses.filter(e => matchesRange(e.date));

  const salesTotal = round2(
    scopedSales.reduce(
      (sum, s) => sum + Math.max(0, (s.total || 0) - (s.refundedAmount || 0)),
      0
    )
  );
  const purchasesTotal = round2(scopedPurchases.reduce((sum, p) => sum + (p.total || 0), 0));
  const expensesTotal = round2(scopedExpenses.reduce((sum, e) => sum + (e.amount || 0), 0));

  const cogsTotal = round2(
    scopedSales.reduce((sum, sale) => sum + computeSaleNetCogs(sale, returnIndex), 0)
  );

  const grossProfit = round2(salesTotal - cogsTotal);
  const netProfit = round2(grossProfit - expensesTotal);

  const { totalCustomerDue, dueCustomersCount, totalSupplierDue } =
    computeBranchScopedCustomerAndSupplierDues({
      customers,
      suppliers,
      validSales: validBusinessSales,
      purchases,
      validAgreements: validBusinessAgreements,
      agreementBySaleId,
      effectiveBranchId,
      mainBranchId,
      authorizedSet,
    });

  const activeProducts = branchProducts.filter(p => p.isActive !== false);
  const totalStockValue = round2(
    activeProducts.reduce(
      (sum, p) => sum + Math.max(0, p.currentStock || 0) * (p.purchasePrice || 0),
      0
    )
  );
  const totalRetailStockValue = round2(
    activeProducts.reduce(
      (sum, p) => sum + Math.max(0, p.currentStock || 0) * (p.salePrice || 0),
      0
    )
  );
  const totalStockUnits = activeProducts.reduce((sum, p) => sum + Math.max(0, p.currentStock || 0), 0);

  const totalAccountBalance = round2(
    branchAccounts.reduce((sum, a) => sum + (a.balance || 0), 0)
  );

  const lowStockProducts = activeProducts
    .filter(p => p.currentStock > 0 && p.currentStock <= p.minStockAlert)
    .sort((a, b) => a.currentStock - b.currentStock);
  const outOfStockProducts = activeProducts.filter(p => p.currentStock <= 0);
  const criticalStockProducts = [...outOfStockProducts, ...lowStockProducts];
  const lossMakingProducts = activeProducts.filter(
    p => p.salePrice > 0 && p.salePrice < (p.totalUnitCost || p.purchasePrice)
  );

  // Top Selling Products computed strictly from branch-scoped & date-scoped sales, net of partial returns
  const productSalesMap = new Map<string, TopSellingProductStat>();
  for (const sale of scopedSales) {
    const retQtyByProd = returnIndex.qtyBySaleAndProduct.get(sale.id);
    const retAmtByProd = returnIndex.amountBySaleAndProduct.get(sale.id);
    const remRetQty = retQtyByProd ? new Map(retQtyByProd) : undefined;
    const remRetAmt = retAmtByProd ? new Map(retAmtByProd) : undefined;
    const fallbackRatio =
      !retQtyByProd && (sale.refundedAmount || 0) > 0 && (sale.total || 0) > 0
        ? Math.max(0, 1 - Math.min(1, sale.refundedAmount! / sale.total))
        : 1;

    for (const item of sale.items || []) {
      let lineQty = Math.max(0, item.quantity || 0);
      let lineRev = Math.max(0, item.total || 0);

      if (remRetQty) {
        const retQ = Math.min(lineQty, remRetQty.get(item.productId) || 0);
        if (retQ > 0) {
          remRetQty.set(item.productId, (remRetQty.get(item.productId) || 0) - retQ);
          lineQty = Math.max(0, lineQty - retQ);
        }
      } else if (fallbackRatio < 1) {
        lineQty = Math.max(0, Math.round(lineQty * fallbackRatio));
      }

      if (remRetAmt) {
        const retA = Math.min(lineRev, remRetAmt.get(item.productId) || 0);
        if (retA > 0) {
          remRetAmt.set(item.productId, (remRetAmt.get(item.productId) || 0) - retA);
          lineRev = Math.max(0, lineRev - retA);
        }
      } else if (fallbackRatio < 1) {
        lineRev = Math.max(0, lineRev * fallbackRatio);
      }

      if (lineQty <= 0 && lineRev <= 0.009) continue;

      const existing = productSalesMap.get(item.productId);
      if (existing) {
        existing.quantitySold += lineQty;
        existing.revenue = round2(existing.revenue + lineRev);
      } else {
        productSalesMap.set(item.productId, {
          productId: item.productId,
          productName: item.productName,
          sku: item.sku || '',
          quantitySold: lineQty,
          revenue: round2(lineRev),
        });
      }
    }
  }
  const topSellingProducts = Array.from(productSalesMap.values())
    .sort((a, b) => b.revenue - a.revenue || b.quantitySold - a.quantitySold)
    .slice(0, 6);

  // Branch performance computed across authorized branches (with installment-reconciled dues)
  const comparisonBranches = authorizedSet
    ? branches.filter(b => authorizedSet.has(b.id))
    : branches;
  const branchPerformance: BranchPerformanceStat[] = comparisonBranches
    .map(b => {
      const bSales = validBusinessSales.filter(s =>
        matchesBranchFilter(s.branchId, b.id, mainBranchId)
      );
      const bPurchases = purchases.filter(p =>
        matchesBranchFilter(p.branchId, b.id, mainBranchId)
      );
      const bAgreements = validBusinessAgreements.filter(agr =>
        matchesBranchFilter(agr.branchId, b.id, mainBranchId)
      );
      const creditDueTotal = bSales.reduce((sum, s) => {
        if (agreementBySaleId.has(s.id)) return sum;
        return sum + Math.max(0, s.due || 0);
      }, 0);
      const installmentDueTotal = bAgreements.reduce(
        (sum, agr) => (agr.status === 'paid' ? sum : sum + Math.max(0, agr.remainingDue || 0)),
        0
      );

      return {
        branchId: b.id,
        branchName: b.name,
        location: b.location,
        isMain: b.isMain,
        salesCount: bSales.length,
        salesTotal: round2(
          bSales.reduce(
            (sum, s) => sum + Math.max(0, (s.total || 0) - (s.refundedAmount || 0)),
            0
          )
        ),
        purchaseTotal: round2(bPurchases.reduce((sum, p) => sum + (p.total || 0), 0)),
        dueTotal: round2(creditDueTotal + installmentDueTotal),
      };
    })
    .sort((a, b) => b.salesTotal - a.salesTotal);

  const dailySeries = buildDailyAnalyticsSeries(
    branchSales,
    branchPurchases,
    branchExpenses,
    chartDays,
    now,
    saleReturns
  );

  return {
    salesTotal,
    salesCount: scopedSales.length,
    purchasesTotal,
    purchasesCount: scopedPurchases.length,
    expensesTotal,
    expensesCount: scopedExpenses.length,
    cogsTotal,
    grossProfit,
    netProfit,
    totalCustomerDue,
    totalSupplierDue,
    dueCustomersCount,
    totalStockValue,
    totalRetailStockValue,
    totalStockUnits,
    totalAccountBalance,
    accountCount: branchAccounts.length,
    lowStockProducts,
    outOfStockProducts,
    criticalStockProducts,
    lossMakingProducts,
    topSellingProducts,
    branchPerformance,
    dailySeries,
  };
}

export function computeInstallmentDashboardStats(params: {
  agreements: InstallmentAgreement[];
  payments: InstallmentPaymentRecord[];
  sales?: Sale[];
  branchId?: string;
  mainBranchId?: string;
  authorizedBranchIds?: string[];
  range: DashboardTimeRange;
  now?: Date;
}): InstallmentDashboardStats {
  const {
    agreements,
    payments,
    sales,
    branchId,
    mainBranchId,
    authorizedBranchIds,
    range,
    now = new Date(),
  } = params;

  const authorizedSet = toBranchSet(authorizedBranchIds);
  const effectiveBranchId = branchId && branchId !== 'all' ? branchId : undefined;
  const invalidSaleIds = new Set(
    (sales || [])
      .filter(s => s.status === 'voided' || s.status === 'returned')
      .map(s => s.id)
  );

  // Deduplicate agreements by id and exclude cancelled or voided/returned sale agreements
  const seenAgreementIds = new Set<string>();
  const validAgreementsList: InstallmentAgreement[] = [];
  for (const agr of agreements) {
    if (!agr) continue;
    if (agr.id) {
      if (seenAgreementIds.has(agr.id)) continue;
      seenAgreementIds.add(agr.id);
    }
    if (agr.isCancelled) continue;
    if (agr.saleId && invalidSaleIds.has(agr.saleId)) continue;
    validAgreementsList.push(agr);
  }

  const branchAgreements = validAgreementsList.filter(agr =>
    matchesBranchFilter(agr.branchId, effectiveBranchId, mainBranchId, {
      authorizedBranchIds: authorizedSet,
    })
  );
  const validBranchAgreementIds = new Set(branchAgreements.map(a => a.id));

  const matchesRange = createRangeMatcher(range, now);
  const scopedAgreements = branchAgreements.filter(agr =>
    matchesRange(agr.agreementDate || agr.createdAt)
  );

  // Deduplicate posted payments by id and clientTxId, strictly scoped to valid branch agreements
  const seenPaymentIds = new Set<string>();
  const seenPaymentClientTxIds = new Set<string>();
  const postedPayments = payments.filter(p => {
    if (!p || p.status === 'reversed') return false;
    if (!validBranchAgreementIds.has(p.agreementId)) return false;
    if (p.id) {
      if (seenPaymentIds.has(p.id)) return false;
      seenPaymentIds.add(p.id);
    }
    const txId = String(p.clientTxId || '').trim();
    if (txId) {
      if (seenPaymentClientTxIds.has(txId)) return false;
      seenPaymentClientTxIds.add(txId);
    }
    return true;
  });

  const scopedPayments = postedPayments.filter(p =>
    matchesRange(p.paymentDate || p.createdAt)
  );

  const installmentSalesTotal = scopedAgreements.reduce(
    (sum, agr) => sum + Math.max(0, Number(agr.totalPurchaseAmount || 0)),
    0
  );
  const downPaymentsCollected = scopedAgreements.reduce(
    (sum, agr) => sum + Math.max(0, Number(agr.downPayment || 0)),
    0
  );
  const installmentPaymentsCollected = scopedPayments.reduce(
    (sum, p) => sum + Math.max(0, Number(p.amount || 0)),
    0
  );
  const installmentCollectedTotal = downPaymentsCollected + installmentPaymentsCollected;

  // Remaining installment balance across active installment plans in the active branch scope
  const activeAgreements = branchAgreements.filter(
    agr => agr.status !== 'paid' && Number(agr.remainingDue || 0) > 0.009
  );
  const remainingInstallmentBalance = activeAgreements.reduce(
    (sum, agr) => sum + Math.max(0, Number(agr.remainingDue || 0)),
    0
  );

  const scheduledBreakdown = computeInstallmentScheduledReceivableBreakdown({
    installmentAgreements: branchAgreements,
    sales,
    todayIso: getDhakaIsoDate(now),
  });

  return {
    installmentSalesTotal: round2(installmentSalesTotal),
    installmentAgreementCount: scopedAgreements.length,
    installmentCollectedTotal: round2(installmentCollectedTotal),
    downPaymentsCollected: round2(downPaymentsCollected),
    installmentPaymentsCollected: round2(installmentPaymentsCollected),
    remainingInstallmentBalance: round2(remainingInstallmentBalance),
    activeAgreementsCount: activeAgreements.length,
    scheduledReceivableTotal: scheduledBreakdown.scheduledReceivableTotal,
    overdueScheduledReceivable: scheduledBreakdown.overdueScheduledReceivable,
    todayDueScheduledReceivable: scheduledBreakdown.todayDueScheduledReceivable,
    futureScheduledReceivable: scheduledBreakdown.futureScheduledReceivable,
    overdueInstallmentCount: scheduledBreakdown.overdueInstallmentCount,
    todayInstallmentCount: scheduledBreakdown.todayInstallmentCount,
    futureInstallmentCount: scheduledBreakdown.futureInstallmentCount,
    overdueAgreementCount: scheduledBreakdown.overdueAgreementCount,
  };
}

/**
 * Single Source of Truth for Sales Accounting & Payment Breakdown across Dashboard & Sales History.
 * Excludes voided/returned invoices from active net sales, accurately accounts for partial refunds
 * & discounts, reconciles installment-linked dues without double-counting collections, and tracks
 * all payment methods (including mixed split payments) using Asia/Dhaka date boundaries.
 */
export function computeSalesBreakdownMetrics(params: {
  sales: Sale[];
  installmentAgreements?: InstallmentAgreement[];
  branches: Branch[];
  activeBranchId?: string;
  authorizedBranchIds?: string[];
  range?: SalesHistoryDateRange;
  sellerScope?: {
    isRestrictedSeller?: boolean;
    userId?: string;
    userEmail?: string;
    employeeId?: string;
    employeeCode?: string;
    sellerDisplayName?: string;
    sellerFilter?: string;
  };
  now?: Date;
}): SalesBreakdownMetrics {
  const {
    sales,
    installmentAgreements = [],
    branches,
    activeBranchId,
    authorizedBranchIds,
    range = 'all',
    sellerScope,
    now = new Date(),
  } = params;

  const branchScope = resolveBranchScope({ branches, activeBranchId, authorizedBranchIds });
  const authorizedSet = toBranchSet(branchScope.authorizedBranchIds);
  const branchOpts = { authorizedBranchIds: authorizedSet };

  const invalidSaleIds = new Set(
    sales.filter(s => s.status === 'voided' || s.status === 'returned').map(s => s.id)
  );
  const agreementBySaleId = new Map<string, InstallmentAgreement>();
  const seenAgreementIds = new Set<string>();
  const validBranchAgreements: InstallmentAgreement[] = [];

  for (const agr of installmentAgreements) {
    if (!agr) continue;
    if (agr.id) {
      if (seenAgreementIds.has(agr.id)) continue;
      seenAgreementIds.add(agr.id);
    }
    if (agr.isCancelled) continue;
    if (agr.saleId && invalidSaleIds.has(agr.saleId)) continue;
    if (
      !matchesBranchFilter(
        agr.branchId,
        branchScope.effectiveBranchId,
        branchScope.mainBranchId,
        branchOpts
      )
    ) {
      continue;
    }
    validBranchAgreements.push(agr);
    if (agr.saleId) agreementBySaleId.set(agr.saleId, agr);
  }

  const matchesSeller = (s: Sale): boolean => {
    if (!sellerScope) return true;
    if (sellerScope.isRestrictedSeller) {
      return (
        (Boolean(sellerScope.userId) && s.sellerId === sellerScope.userId) ||
        (Boolean(sellerScope.employeeId) && s.employeeId === sellerScope.employeeId) ||
        (Boolean(sellerScope.employeeCode) && s.employeeCode === sellerScope.employeeCode) ||
        (Boolean(sellerScope.sellerDisplayName) &&
          (s.employeeName === sellerScope.sellerDisplayName ||
            s.sellerName === sellerScope.sellerDisplayName ||
            s.servedBy === sellerScope.sellerDisplayName)) ||
        (Boolean(sellerScope.userEmail) && s.servedBy === sellerScope.userEmail)
      );
    }
    if (sellerScope.sellerFilter && sellerScope.sellerFilter !== 'all') {
      const f = sellerScope.sellerFilter;
      return (
        s.employeeId === f ||
        s.employeeCode === f ||
        s.employeeName === f ||
        s.sellerId === f ||
        s.sellerName === f ||
        s.servedBy === f
      );
    }
    return true;
  };

  const branchAndSellerSales = sales.filter(
    s =>
      matchesBranchFilter(
        s.branchId,
        branchScope.effectiveBranchId,
        branchScope.mainBranchId,
        branchOpts
      ) && matchesSeller(s)
  );

  const matchesToday = createSalesRangeMatcher('today', now);
  const matchesSelectedRange = createSalesRangeMatcher(range, now);

  let todaySalesTotal = 0;
  let todaySalesCount = 0;
  for (const s of branchAndSellerSales) {
    if (s.status === 'voided' || s.status === 'returned') continue;
    if (!matchesToday(s.date)) continue;
    todaySalesTotal += Math.max(0, (s.total || 0) - (s.refundedAmount || 0));
    todaySalesCount += 1;
  }

  const scopedSales = branchAndSellerSales.filter(s => matchesSelectedRange(s.date));

  let totalSalesNet = 0;
  let salesCount = 0;
  let grossSales = 0;
  let discountsTotal = 0;
  let returnsAndRefundsTotal = 0;
  let returnedSalesCount = 0;
  let voidedSalesCount = 0;
  let voidedSalesTotal = 0;
  let paidTotal = 0;
  let dueTotal = 0;
  let cashTotal = 0;
  let bkashTotal = 0;
  let nagadTotal = 0;
  let rocketTotal = 0;
  let bankTotal = 0;
  let mixedSalesTotal = 0;
  let mixedSalesCount = 0;

  for (const s of scopedSales) {
    if (s.status === 'voided') {
      voidedSalesCount += 1;
      voidedSalesTotal += Math.max(0, Number(s.total || 0));
      continue;
    }

    if (s.status === 'returned') {
      returnedSalesCount += 1;
      const retAmt = Math.max(0, Number(s.refundedAmount || s.total || 0));
      returnsAndRefundsTotal += retAmt;
      continue;
    }

    const total = Math.max(0, Number(s.total || 0));
    const partialRefund = Math.min(total, Math.max(0, Number(s.refundedAmount || 0)));
    const netSale = Math.max(0, total - partialRefund);
    const disc = Math.max(0, Number(s.discount || 0));
    const vat = Math.max(0, Number(s.vatTaxAmount || 0));
    const gross =
      Number(s.subtotal || 0) > 0
        ? Math.max(total, Number(s.subtotal || 0) + vat)
        : total + disc;

    salesCount += 1;
    grossSales += gross;
    discountsTotal += disc;
    returnsAndRefundsTotal += partialRefund;
    totalSalesNet += netSale;

    const linkedAgr = agreementBySaleId.get(s.id);
    const effectiveDue = linkedAgr
      ? Math.max(0, Number(linkedAgr.remainingDue || 0))
      : Math.max(0, Number(s.due || 0));
    const rawPaid = Math.max(0, Number(s.paid || 0));
    const effectivePaid = Math.max(0, Math.min(rawPaid, netSale));

    paidTotal += effectivePaid;
    dueTotal += effectiveDue;

    const isMixed =
      s.paymentMethod === 'mixed' || (Array.isArray(s.payments) && s.payments.length > 1);
    if (isMixed) {
      mixedSalesCount += 1;
      mixedSalesTotal += netSale;
    }

    const payRows = Array.isArray(s.payments) ? s.payments : [];
    if (payRows.length > 0 && effectivePaid > 0) {
      const paySum = payRows.reduce((acc, p) => acc + Math.max(0, Number(p.amount || 0)), 0);
      const scale = paySum > 0 ? Math.min(1, effectivePaid / paySum) : 0;
      for (const p of payRows) {
        const amt = Math.max(0, Number(p.amount || 0)) * scale;
        if (p.method === 'cash') cashTotal += amt;
        else if (p.method === 'bkash') bkashTotal += amt;
        else if (p.method === 'nagad') nagadTotal += amt;
        else if (p.method === 'rocket') rocketTotal += amt;
        else if (p.method === 'bank' || p.method === 'card') bankTotal += amt;
        else if (p.method !== 'due') cashTotal += amt;
      }
    } else if (effectivePaid > 0) {
      if (s.paymentMethod === 'cash') cashTotal += effectivePaid;
      else if (s.paymentMethod === 'bkash') bkashTotal += effectivePaid;
      else if (s.paymentMethod === 'nagad') nagadTotal += effectivePaid;
      else if (s.paymentMethod === 'rocket') rocketTotal += effectivePaid;
      else if (s.paymentMethod === 'bank' || s.paymentMethod === 'card') bankTotal += effectivePaid;
      else if (s.paymentMethod !== 'due') cashTotal += effectivePaid;
    }
  }

  // Installment Sales in the same branch & date scope (respecting seller scope if filtered)
  const branchSellerSaleIds = new Set(branchAndSellerSales.map(s => s.id));
  const scopedInstallments = validBranchAgreements.filter(agr => {
    if (!matchesSelectedRange(agr.agreementDate || agr.createdAt)) return false;
    if (sellerScope?.isRestrictedSeller || (sellerScope?.sellerFilter && sellerScope.sellerFilter !== 'all')) {
      return Boolean(agr.saleId && branchSellerSaleIds.has(agr.saleId));
    }
    return true;
  });

  const installmentSalesTotal = scopedInstallments.reduce(
    (sum, agr) => sum + Math.max(0, Number(agr.totalPurchaseAmount || 0)),
    0
  );

  return {
    todaySalesTotal: round2(todaySalesTotal),
    todaySalesCount,
    totalSalesNet: round2(totalSalesNet),
    salesCount,
    grossSales: round2(grossSales),
    discountsTotal: round2(discountsTotal),
    returnsAndRefundsTotal: round2(returnsAndRefundsTotal),
    returnedSalesCount,
    voidedSalesCount,
    voidedSalesTotal: round2(voidedSalesTotal),
    paidTotal: round2(paidTotal),
    dueTotal: round2(dueTotal),
    cashTotal: round2(cashTotal),
    bkashTotal: round2(bkashTotal),
    nagadTotal: round2(nagadTotal),
    rocketTotal: round2(rocketTotal),
    bankTotal: round2(bankTotal),
    mixedSalesTotal: round2(mixedSalesTotal),
    mixedSalesCount,
    installmentSalesTotal: round2(installmentSalesTotal),
    installmentSalesCount: scopedInstallments.length,
  };
}

/**
 * Single Source of Truth for Unified Dashboard State (Desktop & Mobile).
 */
export function computeUnifiedDashboardSnapshot(params: {
  sales: Sale[];
  purchases: Purchase[];
  expenses: Expense[];
  products: Product[];
  customers: Customer[];
  suppliers: Supplier[];
  accounts: Account[];
  accountTransactions?: AccountTransaction[];
  branches: Branch[];
  saleReturns?: SaleReturn[];
  installmentAgreements: InstallmentAgreement[];
  installmentPayments: InstallmentPaymentRecord[];
  activeBranchId?: string;
  authorizedBranchIds?: string[];
  range: DashboardTimeRange;
  chartDays?: 7 | 14 | 30;
  now?: Date;
}) {
  const {
    sales,
    purchases,
    expenses,
    products,
    customers,
    suppliers,
    accounts,
    accountTransactions = [],
    branches,
    saleReturns = [],
    installmentAgreements,
    installmentPayments,
    activeBranchId,
    authorizedBranchIds,
    range,
    chartDays = 14,
    now = new Date(),
  } = params;

  const branchScope = resolveBranchScope({
    branches,
    activeBranchId,
    authorizedBranchIds,
  });
  const authorizedSet = toBranchSet(branchScope.authorizedBranchIds);
  const branchOpts = { authorizedBranchIds: authorizedSet };

  const branchSales = sales.filter(s =>
    matchesBranchFilter(s.branchId, branchScope.effectiveBranchId, branchScope.mainBranchId, branchOpts)
  );
  const branchPurchases = purchases.filter(p =>
    matchesBranchFilter(p.branchId, branchScope.effectiveBranchId, branchScope.mainBranchId, branchOpts)
  );
  const branchExpenses = expenses.filter(e =>
    matchesBranchFilter(e.branchId, branchScope.effectiveBranchId, branchScope.mainBranchId, branchOpts)
  );
  const branchAccounts = accounts.filter(a =>
    matchesBranchFilter(a.branchId, branchScope.effectiveBranchId, branchScope.mainBranchId, branchOpts)
  );
  const branchAccountTransactions = accountTransactions.filter(tx =>
    matchesBranchFilter(tx.branchId, branchScope.effectiveBranchId, branchScope.mainBranchId, branchOpts)
  );

  const invalidSaleIds = new Set(
    sales.filter(s => s.status === 'voided' || s.status === 'returned').map(s => s.id)
  );
  const allValidInstallmentSaleIds = new Set<string>();
  const seenAgreementIds = new Set<string>();
  const branchInstallmentAgreements = installmentAgreements.filter(agr => {
    if (!agr) return false;
    if (agr.id) {
      if (seenAgreementIds.has(agr.id)) return false;
      seenAgreementIds.add(agr.id);
    }
    if (agr.isCancelled) return false;
    if (agr.saleId && invalidSaleIds.has(agr.saleId)) return false;
    if (agr.saleId) allValidInstallmentSaleIds.add(agr.saleId);
    return matchesBranchFilter(
      agr.branchId,
      branchScope.effectiveBranchId,
      branchScope.mainBranchId,
      branchOpts
    );
  });
  const agreementBySaleId = new Map<string, InstallmentAgreement>();
  for (const agr of branchInstallmentAgreements) {
    if (agr.saleId) agreementBySaleId.set(agr.saleId, agr);
  }

  const metrics = computeDashboardMetrics({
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
    authorizedBranchIds: branchScope.authorizedBranchIds,
    branchId: branchScope.isAllBranches ? 'all' : branchScope.effectiveBranchId,
    range,
    chartDays,
    now,
  });

  const salesBreakdown = computeSalesBreakdownMetrics({
    sales,
    installmentAgreements,
    branches,
    activeBranchId: branchScope.isAllBranches ? 'all' : branchScope.effectiveBranchId,
    authorizedBranchIds: branchScope.authorizedBranchIds,
    range,
    now,
  });

  const dueAlertMetrics = computeDashboardDueSummary({
    sales: branchSales,
    installmentAgreements: branchInstallmentAgreements,
    customers,
    todayIso: getDhakaIsoDate(now),
    excludeSaleIds: allValidInstallmentSaleIds,
  });

  const installmentKpis = computeInstallmentDashboardStats({
    agreements: installmentAgreements,
    payments: installmentPayments,
    sales,
    branchId: branchScope.isAllBranches ? 'all' : branchScope.effectiveBranchId,
    mainBranchId: branchScope.mainBranchId,
    authorizedBranchIds: branchScope.authorizedBranchIds,
    range,
    now,
  });

  return {
    branchScope,
    branchSales,
    branchPurchases,
    branchExpenses,
    branchAccounts,
    branchAccountTransactions,
    branchInstallmentAgreements,
    agreementBySaleId,
    metrics,
    salesBreakdown,
    dueAlertMetrics,
    installmentKpis,
  };
}

/**
 * Shared Seller/Cashier Counter Dashboard calculations (used by SellerDashboardView).
 */
export function computeSellerDashboardMetrics(params: {
  sales: Sale[];
  installmentAgreements?: InstallmentAgreement[];
  branches: Branch[];
  activeBranchId?: string;
  authorizedBranchIds?: string[];
  userId?: string;
  userEmail?: string;
  employeeId?: string;
  employeeCode?: string;
  sellerDisplayName?: string;
  now?: Date;
}) {
  const {
    sales,
    installmentAgreements = [],
    branches,
    activeBranchId,
    authorizedBranchIds,
    userId,
    userEmail,
    employeeId,
    employeeCode,
    sellerDisplayName,
    now = new Date(),
  } = params;

  const branchScope = resolveBranchScope({
    branches,
    activeBranchId,
    authorizedBranchIds,
  });
  const authorizedSet = toBranchSet(branchScope.authorizedBranchIds);

  const agreementBySaleId = new Map<string, InstallmentAgreement>();
  for (const agr of installmentAgreements) {
    if (!agr.isCancelled && agr.saleId) agreementBySaleId.set(agr.saleId, agr);
  }

  const sellerSales = sales.filter(s => {
    if (
      !matchesBranchFilter(s.branchId, branchScope.effectiveBranchId, branchScope.mainBranchId, {
        authorizedBranchIds: authorizedSet,
      })
    ) {
      return false;
    }
    if (userId && s.sellerId === userId) return true;
    if (employeeId && s.employeeId === employeeId) return true;
    if (employeeCode && s.employeeCode === employeeCode) return true;
    if (
      sellerDisplayName &&
      (s.employeeName === sellerDisplayName ||
        s.servedBy === sellerDisplayName ||
        s.sellerName === sellerDisplayName)
    ) {
      return true;
    }
    if (userEmail && s.servedBy === userEmail) return true;
    return false;
  });

  const todaySales = sellerSales.filter(
    s => s.status !== 'voided' && s.status !== 'returned' && isWithinRange(s.date, 'today', now)
  );

  const todayTotalAmount = round2(
    todaySales.reduce(
      (acc, curr) => acc + Math.max(0, (curr.total || 0) - (curr.refundedAmount || 0)),
      0
    )
  );
  const todayTransactionCount = todaySales.length;
  const todayAvgTicket =
    todayTransactionCount > 0 ? Math.round(todayTotalAmount / todayTransactionCount) : 0;

  const breakdown = { cash: 0, bkash: 0, nagad: 0, bank: 0, due: 0 };

  for (const s of todaySales) {
    const linkedAgr = agreementBySaleId.get(s.id);
    const effectiveDue = linkedAgr ? Math.max(0, linkedAgr.remainingDue || 0) : Math.max(0, s.due || 0);
    if (effectiveDue > 0) breakdown.due += effectiveDue;

    const netSaleTotal = Math.max(0, (s.total || 0) - (s.refundedAmount || 0));
    const rawPaid = Math.max(0, s.paid || 0);
    const netPaid = Math.max(0, Math.min(rawPaid, netSaleTotal));
    const scale = rawPaid > 0 ? netPaid / rawPaid : 0;

    if (s.payments && s.payments.length > 0) {
      const paymentSum = s.payments.reduce((acc, p) => acc + Math.max(0, p.amount || 0), 0);
      const payScale = paymentSum > 0 ? Math.min(1, netPaid / paymentSum) : scale;
      for (const p of s.payments) {
        const amt = Math.max(0, p.amount || 0) * payScale;
        if (p.method === 'cash') breakdown.cash += amt;
        else if (p.method === 'bkash') breakdown.bkash += amt;
        else if (p.method === 'nagad') breakdown.nagad += amt;
        else if (p.method === 'bank' || p.method === 'card') breakdown.bank += amt;
        else breakdown.cash += amt;
      }
    } else if (netPaid > 0) {
      if (s.paymentMethod === 'cash') breakdown.cash += netPaid;
      else if (s.paymentMethod === 'bkash') breakdown.bkash += netPaid;
      else if (s.paymentMethod === 'nagad') breakdown.nagad += netPaid;
      else if (s.paymentMethod === 'bank' || s.paymentMethod === 'card') breakdown.bank += netPaid;
      else breakdown.cash += netPaid;
    }
  }

  return {
    branchScope,
    sellerSales,
    todaySales,
    todayTotalAmount,
    todayTransactionCount,
    todayAvgTicket,
    methodBreakdown: {
      cash: round2(breakdown.cash),
      bkash: round2(breakdown.bkash),
      nagad: round2(breakdown.nagad),
      bank: round2(breakdown.bank),
      due: round2(breakdown.due),
    },
    recentTransactions: [...sellerSales]
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
      .slice(0, 15),
  };
}

/**
 * Shared branch-scoped alert counts consumed identically by Header, Sidebar, and MobileBottomNav.
 */
export function computeBranchAlertCounts(params: {
  products: Product[];
  customers: Customer[];
  sales: Sale[];
  installmentAgreements: InstallmentAgreement[];
  branches: Branch[];
  activeBranchId?: string;
  authorizedBranchIds?: string[];
  todayIso?: string;
}): BranchAlertCounts {
  const {
    products,
    customers,
    sales,
    installmentAgreements,
    branches,
    activeBranchId,
    authorizedBranchIds,
    todayIso = getDhakaIsoDate(),
  } = params;

  const branchScope = resolveBranchScope({ branches, activeBranchId, authorizedBranchIds });
  const authorizedSet = toBranchSet(branchScope.authorizedBranchIds);

  const branchProducts = products.filter(
    p =>
      p.isActive !== false &&
      matchesBranchFilter(p.branchId, branchScope.effectiveBranchId, branchScope.mainBranchId, {
        includeUnassignedOnNonMain: true,
        authorizedBranchIds: authorizedSet,
      })
  );

  let outOfStockCount = 0;
  let lowStockCount = 0;
  let lossMakingCount = 0;
  for (const p of branchProducts) {
    if (p.currentStock <= 0) outOfStockCount += 1;
    else if (p.currentStock <= p.minStockAlert) lowStockCount += 1;
    if (p.salePrice > 0 && p.salePrice < (p.totalUnitCost || p.purchasePrice)) {
      lossMakingCount += 1;
    }
  }

  const invalidSaleIds = new Set(
    sales.filter(s => s.status === 'voided' || s.status === 'returned').map(s => s.id)
  );
  const validSales = sales.filter(s => s.status !== 'voided' && s.status !== 'returned');
  const validAgreements = installmentAgreements.filter(
    agr => !agr.isCancelled && !(agr.saleId && invalidSaleIds.has(agr.saleId))
  );
  const agreementBySaleId = new Map<string, InstallmentAgreement>();
  for (const agr of validAgreements) {
    if (agr.saleId) agreementBySaleId.set(agr.saleId, agr);
  }

  const { dueCustomersCount } = computeBranchScopedCustomerAndSupplierDues({
    customers,
    suppliers: [],
    validSales,
    purchases: [],
    validAgreements,
    agreementBySaleId,
    effectiveBranchId: branchScope.effectiveBranchId,
    mainBranchId: branchScope.mainBranchId,
    authorizedSet,
  });

  let overdueInstallmentCount = 0;
  for (const agr of validAgreements) {
    if (agr.status === 'paid' || Number(agr.remainingDue || 0) <= 0.009) continue;
    if (
      !matchesBranchFilter(
        agr.branchId,
        branchScope.effectiveBranchId,
        branchScope.mainBranchId,
        { authorizedBranchIds: authorizedSet }
      )
    ) {
      continue;
    }
    const rows = Array.isArray(agr.schedule) ? agr.schedule : [];
    const hasOverdueRow = rows.some(
      r =>
        r.status !== 'paid' &&
        Math.max(0, Number(r.amount || 0) - Number(r.paidAmount || 0)) > 0.009 &&
        String(r.dueDate || '').slice(0, 10) < todayIso
    );
    if (hasOverdueRow || Number(agr.overdueAmount || 0) > 0.009) {
      overdueInstallmentCount += 1;
    }
  }

  return {
    outOfStockCount,
    lowStockCount,
    lossMakingCount,
    dueCustomersCount,
    overdueInstallmentCount,
  };
}
