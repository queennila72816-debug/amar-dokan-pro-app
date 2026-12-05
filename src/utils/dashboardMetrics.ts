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
  Supplier,
} from '../types';

export type DashboardTimeRange = 'today' | '7d' | '30d' | 'all';

export interface InstallmentDashboardStats {
  installmentSalesTotal: number;
  installmentAgreementCount: number;
  installmentCollectedTotal: number;
  downPaymentsCollected: number;
  installmentPaymentsCollected: number;
  remainingInstallmentBalance: number;
  activeAgreementsCount: number;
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

/**
 * Normalizes either a calendar date string (`YYYY-MM-DD`) or ISO timestamp
 * into a local `YYYY-MM-DD` key without UTC midnight shifting.
 */
export function getLocalDateKey(isoOrDate: string | Date): string {
  if (isoOrDate instanceof Date) {
    if (Number.isNaN(isoOrDate.getTime())) return '';
    const yyyy = isoOrDate.getFullYear();
    const mm = String(isoOrDate.getMonth() + 1).padStart(2, '0');
    const dd = String(isoOrDate.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  const trimmed = String(isoOrDate || '').trim();
  if (!trimmed) return '';

  // Treat pure YYYY-MM-DD calendar strings directly in local calendar space
  // (JS `new Date('YYYY-MM-DD')` parses as UTC midnight and shifts backwards in UTC- timezones).
  const dateOnlyMatch = /^(\d{4}-\d{2}-\d{2})$/.exec(trimmed);
  if (dateOnlyMatch) {
    return dateOnlyMatch[1];
  }

  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) {
    return /^\d{4}-\d{2}-\d{2}/.test(trimmed) ? trimmed.slice(0, 10) : '';
  }

  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export function resolveMainBranchId(branches: Branch[]): string | undefined {
  return (branches.find(b => b.isMain) || branches[0])?.id;
}

export function matchesBranchFilter(
  itemBranchId: string | undefined,
  scopedBranchId: string | undefined,
  mainBranchId?: string,
  options?: { includeUnassignedOnNonMain?: boolean }
): boolean {
  if (!scopedBranchId || scopedBranchId === 'all') return true;
  const normalizedItem = String(itemBranchId || '').trim();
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
  const cutoff = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1));
  const cutoffKey = getLocalDateKey(cutoff);
  return targetKey >= cutoffKey;
}

export function buildDailyAnalyticsSeries(
  sales: Sale[],
  purchases: Purchase[],
  expenses: Expense[],
  days = 14,
  now = new Date()
): DailyAnalyticsPoint[] {
  const validSales = sales.filter(s => s.status !== 'voided' && s.status !== 'returned');
  const map = new Map<string, DailyAnalyticsPoint>();
  const orderedKeys: string[] = [];

  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const dateKey = getLocalDateKey(d);
    const label = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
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
    const cogs = (s.items || []).reduce(
      (sum, item) => sum + (item.purchasePrice || 0) * (item.quantity || 0),
      0
    );
    pt.cogsAmount += cogs;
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
      netProfit: grossProfit - pt.expenseAmount,
    };
  });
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
    branchId,
    range,
    chartDays = 14,
    now = new Date(),
  } = params;

  const mainBranchId = resolveMainBranchId(branches);
  const effectiveBranchId = branchId && branchId !== 'all' ? branchId : undefined;

  const branchSales = sales.filter(s =>
    matchesBranchFilter(s.branchId, effectiveBranchId, mainBranchId)
  );
  const branchPurchases = purchases.filter(p =>
    matchesBranchFilter(p.branchId, effectiveBranchId, mainBranchId)
  );
  const branchExpenses = expenses.filter(e =>
    matchesBranchFilter(e.branchId, effectiveBranchId, mainBranchId)
  );
  const branchProducts = products.filter(p =>
    matchesBranchFilter(p.branchId, effectiveBranchId, mainBranchId, {
      includeUnassignedOnNonMain: true,
    })
  );

  const validBranchSales = branchSales.filter(
    s => s.status !== 'voided' && s.status !== 'returned'
  );
  const validBusinessSales = sales.filter(
    s => s.status !== 'voided' && s.status !== 'returned'
  );

  const scopedSales = validBranchSales.filter(s => isWithinRange(s.date, range, now));
  const scopedPurchases = branchPurchases.filter(p => isWithinRange(p.date, range, now));
  const scopedExpenses = branchExpenses.filter(e => isWithinRange(e.date, range, now));

  const salesTotal = scopedSales.reduce(
    (sum, s) => sum + Math.max(0, (s.total || 0) - (s.refundedAmount || 0)),
    0
  );
  const purchasesTotal = scopedPurchases.reduce((sum, p) => sum + (p.total || 0), 0);
  const expensesTotal = scopedExpenses.reduce((sum, e) => sum + (e.amount || 0), 0);

  const cogsTotal = scopedSales.reduce((sum, sale) => {
    const saleCost = (sale.items || []).reduce(
      (itemSum, item) => itemSum + (item.purchasePrice || 0) * (item.quantity || 0),
      0
    );
    return sum + saleCost;
  }, 0);

  const grossProfit = salesTotal - cogsTotal;
  const netProfit = grossProfit - expensesTotal;

  const totalCustomerDue = customers.reduce((sum, c) => sum + Math.max(0, c.currentDue || 0), 0);
  const totalSupplierDue = suppliers.reduce((sum, s) => sum + Math.max(0, s.currentDue || 0), 0);
  const dueCustomersCount = customers.filter(c => (c.currentDue || 0) > 0).length;

  const activeProducts = branchProducts.filter(p => p.isActive !== false);
  const totalStockValue = activeProducts.reduce(
    (sum, p) => sum + Math.max(0, p.currentStock || 0) * (p.purchasePrice || 0),
    0
  );
  const totalRetailStockValue = activeProducts.reduce(
    (sum, p) => sum + Math.max(0, p.currentStock || 0) * (p.salePrice || 0),
    0
  );
  const totalStockUnits = activeProducts.reduce((sum, p) => sum + Math.max(0, p.currentStock || 0), 0);

  const totalAccountBalance = accounts.reduce((sum, a) => sum + (a.balance || 0), 0);

  const lowStockProducts = branchProducts
    .filter(p => p.isActive !== false && p.currentStock > 0 && p.currentStock <= p.minStockAlert)
    .sort((a, b) => a.currentStock - b.currentStock);
  const outOfStockProducts = branchProducts.filter(p => p.isActive !== false && p.currentStock <= 0);
  const criticalStockProducts = [...outOfStockProducts, ...lowStockProducts];
  const lossMakingProducts = branchProducts.filter(
    p => p.isActive !== false && p.salePrice > 0 && p.salePrice < (p.totalUnitCost || p.purchasePrice)
  );

  // Top Selling Products computed strictly from branch-scoped sales line items in selected range
  // (falls back to all-time branch sales only when no range sales exist)
  const productSalesMap = new Map<string, TopSellingProductStat>();
  const productSourceSales = scopedSales.length > 0 ? scopedSales : validBranchSales;
  for (const sale of productSourceSales) {
    for (const item of sale.items || []) {
      const existing = productSalesMap.get(item.productId);
      if (existing) {
        existing.quantitySold += item.quantity || 0;
        existing.revenue += item.total || 0;
      } else {
        productSalesMap.set(item.productId, {
          productId: item.productId,
          productName: item.productName,
          sku: item.sku || '',
          quantitySold: item.quantity || 0,
          revenue: item.total || 0,
        });
      }
    }
  }
  const topSellingProducts = Array.from(productSalesMap.values())
    .sort((a, b) => b.revenue - a.revenue || b.quantitySold - a.quantitySold)
    .slice(0, 6);

  // Branch performance computed strictly across all configured branches
  const branchPerformance: BranchPerformanceStat[] = branches
    .map(b => {
      const bSales = validBusinessSales.filter(s =>
        matchesBranchFilter(s.branchId, b.id, mainBranchId)
      );
      const bPurchases = purchases.filter(p =>
        matchesBranchFilter(p.branchId, b.id, mainBranchId)
      );
      return {
        branchId: b.id,
        branchName: b.name,
        location: b.location,
        isMain: b.isMain,
        salesCount: bSales.length,
        salesTotal: bSales.reduce(
          (sum, s) => sum + Math.max(0, (s.total || 0) - (s.refundedAmount || 0)),
          0
        ),
        purchaseTotal: bPurchases.reduce((sum, p) => sum + (p.total || 0), 0),
        dueTotal: bSales.reduce((sum, s) => sum + (s.due || 0), 0),
      };
    })
    .sort((a, b) => b.salesTotal - a.salesTotal);

  const dailySeries = buildDailyAnalyticsSeries(
    branchSales,
    branchPurchases,
    branchExpenses,
    chartDays,
    now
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
  range: DashboardTimeRange;
  now?: Date;
}): InstallmentDashboardStats {
  const {
    agreements,
    payments,
    sales,
    branchId,
    mainBranchId,
    range,
    now = new Date(),
  } = params;

  const effectiveBranchId = branchId && branchId !== 'all' ? branchId : undefined;
  const invalidSaleIds = new Set(
    (sales || [])
      .filter(s => s.status === 'voided' || s.status === 'returned')
      .map(s => s.id)
  );

  const allAgreementsById = new Map(agreements.map(a => [a.id, a]));
  const branchAgreements = agreements.filter(agr => {
    if (agr.saleId && invalidSaleIds.has(agr.saleId)) return false;
    return matchesBranchFilter(agr.branchId, effectiveBranchId, mainBranchId);
  });
  const validBranchAgreementIds = new Set(branchAgreements.map(a => a.id));

  const scopedAgreements = branchAgreements.filter(agr =>
    isWithinRange(agr.agreementDate || agr.createdAt, range, now)
  );
  const postedPayments = payments.filter(p => {
    if (p.status === 'reversed') return false;
    if (allAgreementsById.has(p.agreementId)) {
      return validBranchAgreementIds.has(p.agreementId);
    }
    return !effectiveBranchId;
  });
  const scopedPayments = postedPayments.filter(p =>
    isWithinRange(p.paymentDate || p.createdAt, range, now)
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

  const round2 = (n: number) => Math.round(n * 100) / 100;

  return {
    installmentSalesTotal: round2(installmentSalesTotal),
    installmentAgreementCount: scopedAgreements.length,
    installmentCollectedTotal: round2(installmentCollectedTotal),
    downPaymentsCollected: round2(downPaymentsCollected),
    installmentPaymentsCollected: round2(installmentPaymentsCollected),
    remainingInstallmentBalance: round2(remainingInstallmentBalance),
    activeAgreementsCount: activeAgreements.length,
  };
}
