import React, { useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useTranslation } from '../../i18n';
import { resolveBusinessProfile } from '../../config/appIdentity';
import { getShopLogo } from '../../utils/printEngine';
import {
  computeUnifiedDashboardSnapshot,
  DailyAnalyticsPoint,
  DashboardTimeRange,
} from '../../utils/dashboardMetrics';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import { PaymentMethodIcon } from '../icons/PaymentMethodIcons';
import { prefetchRoute } from '../../utils/routePrefetch';
import { Store, Building2, AlertTriangle, RefreshCw } from 'lucide-react';

interface DashboardViewProps {
  onNavigate: (tab: string) => void;
}

const getPrefetchProps = (tab: string) => ({
  onMouseEnter: () => {
    void prefetchRoute(tab);
  },
  onFocus: () => {
    void prefetchRoute(tab);
  },
  onTouchStart: () => {
    void prefetchRoute(tab);
  },
});

const RANGE_OPTIONS: { id: DashboardTimeRange; labelEn: string; labelBn: string }[] = [
  { id: 'today', labelEn: 'Today', labelBn: 'আজ' },
  { id: '7d', labelEn: '7 Days', labelBn: '৭ দিন' },
  { id: '30d', labelEn: '30 Days', labelBn: '৩০ দিন' },
  { id: 'all', labelEn: 'All Time', labelBn: 'সর্বমোট' },
];

export const DashboardView: React.FC<DashboardViewProps> = React.memo(({
  onNavigate,
}) => {
  const {
    settings,
    products,
    sales,
    purchases,
    expenses,
    customers,
    suppliers,
    accounts,
    accountTransactions,
    branches,
    authorizedBranches,
    activeBranchId,
    setActiveBranchId,
    currentUserRole,
    hasPermission,
    saleReturns,
    installmentAgreements,
    installmentPayments,
    isLoading,
    isDataRefreshing,
    dataLoadErrors,
    refreshAllData,
  } = useApp();

  const { t, bi, formatMoney, formatNum, formatDate: fmtDate, paymentLabel, statusLabel } = useTranslation();

  const [timeRange, setTimeRange] = useState<DashboardTimeRange>('today');
  const [chartDays, setChartDays] = useState<7 | 14 | 30>(14);
  const [hoveredChartIdx, setHoveredChartIdx] = useState<number | null>(null);

  const canViewProfit = hasPermission('profit_loss_reports', 'view');
  const isStaffMasked = !canViewProfit || currentUserRole === 'salesman' || currentUserRole === 'cashier';

  const authorizedBranchIds = useMemo(
    () => authorizedBranches.map(b => b.id),
    [authorizedBranches]
  );

  const snapshot = useMemo(
    () =>
      computeUnifiedDashboardSnapshot({
        sales,
        purchases,
        expenses,
        products,
        customers,
        suppliers,
        accounts,
        accountTransactions,
        branches,
        saleReturns,
        installmentAgreements,
        installmentPayments,
        activeBranchId,
        authorizedBranchIds,
        range: timeRange,
        chartDays,
      }),
    [
      sales,
      purchases,
      expenses,
      products,
      customers,
      suppliers,
      accounts,
      accountTransactions,
      branches,
      saleReturns,
      installmentAgreements,
      installmentPayments,
      activeBranchId,
      authorizedBranchIds,
      timeRange,
      chartDays,
    ]
  );

  const {
    branchScope,
    branchSales,
    branchPurchases,
    branchExpenses,
    branchAccountTransactions,
    agreementBySaleId,
    metrics,
    salesBreakdown,
    dueAlertMetrics,
    installmentKpis,
  } = snapshot;

  const salesSyncFailedEmpty = Boolean(dataLoadErrors.sales && sales.length === 0);
  const purchasesSyncFailedEmpty = Boolean(dataLoadErrors.purchases && purchases.length === 0);
  const expensesSyncFailedEmpty = Boolean(dataLoadErrors.expenses && expenses.length === 0);
  const customersSyncFailedEmpty = Boolean(dataLoadErrors.customers && customers.length === 0);
  const productsSyncFailedEmpty = Boolean(dataLoadErrors.products && products.length === 0);
  const installmentsSyncFailedEmpty = Boolean(
    dataLoadErrors.installments && installmentAgreements.length === 0
  );
  const criticalDataErrors = [
    dataLoadErrors.sales,
    dataLoadErrors.installments,
    dataLoadErrors.purchases,
    dataLoadErrors.expenses,
    dataLoadErrors.customers,
    dataLoadErrors.products,
  ].filter(Boolean) as string[];
  const isInitialDashboardLoading =
    isLoading && sales.length === 0 && purchases.length === 0 && installmentAgreements.length === 0;

  const activeBranch = branchScope.activeBranch;
  const effectiveBranchId = branchScope.effectiveBranchId;
  const biz = resolveBusinessProfile(settings, activeBranch);
  const displayBranchBadge = branchScope.isAllBranches
    ? t('common.allBranches')
    : biz.branchName;
  const shopLogo = getShopLogo(settings);
  const isEasyMode = settings.uiMode === 'easy';

  // Unified recent transactions strictly from branch-scoped sales, purchases, expenses, and account transactions
  const recentTransactions = useMemo(() => {
    const items: {
      id: string;
      date: string;
      title: string;
      subtitle: string;
      amount: number;
      direction: 'in' | 'out';
      badge: string;
      badgeClass: string;
    }[] = [];

    if (branchAccountTransactions.length > 0) {
      branchAccountTransactions.slice(0, 8).forEach(tx => {
        const isIn =
          tx.type === 'sale_payment' ||
          tx.type === 'customer_payment' ||
          tx.type === 'transfer_in';
        const typeLabelMap: Record<string, [string, string]> = {
          sale_payment: ['Sale Payment', 'বিক্রয় জমা'],
          customer_payment: ['Customer Payment', 'ক্রেতার বকেয়া আদায়'],
          transfer_in: ['Transfer In', 'ট্রান্সফার ইন'],
          transfer_out: ['Transfer Out', 'ট্রান্সফার আউট'],
          expense: ['Expense', 'খরচ'],
          purchase_payment: ['Purchase Payment', 'ক্রয় পরিশোধ'],
          supplier_payment: ['Supplier Payment', 'সাপ্লায়ার পরিশোধ'],
          refund: ['Refund', 'ফেরত'],
        };
        const typePair = typeLabelMap[tx.type];
        const localizedType = typePair ? bi(typePair[0], typePair[1]) : tx.type.replace(/_/g, ' ');
        items.push({
          id: tx.id,
          date: tx.date,
          title: tx.accountName || bi('Account Entry', 'অ্যাকাউন্ট এন্ট্রি'),
          subtitle: tx.note || localizedType,
          amount: Math.abs(tx.amount),
          direction: isIn ? 'in' : 'out',
          badge: localizedType,
          badgeClass: isIn
            ? 'bg-emerald-50 text-[#10B981] dark:bg-emerald-950/50'
            : 'bg-rose-50 text-[#F06464] dark:bg-rose-950/50',
        });
      });
    } else {
      branchSales.slice(0, 4).forEach(s => {
        items.push({
          id: `s-${s.id}`,
          date: s.date,
          title: `${bi('Sale', 'বিক্রয়')} ${s.invoiceNumber}`,
          subtitle: s.customerName,
          amount: s.paid || s.total,
          direction: 'in',
          badge: bi('Sale', 'বিক্রয়'),
          badgeClass: 'bg-emerald-50 text-[#10B981] dark:bg-emerald-950/50',
        });
      });
      branchPurchases.slice(0, 3).forEach(p => {
        items.push({
          id: `p-${p.id}`,
          date: p.date,
          title: `${bi('PO', 'ক্রয়')} ${p.invoiceNumber}`,
          subtitle: p.supplierName,
          amount: p.paid || p.total,
          direction: 'out',
          badge: bi('Purchase', 'ক্রয়'),
          badgeClass: 'bg-blue-50 text-[#4169E1] dark:bg-blue-950/50',
        });
      });
      branchExpenses.slice(0, 3).forEach(e => {
        items.push({
          id: `e-${e.id}`,
          date: e.date,
          title: e.category,
          subtitle: e.paidTo || e.note || paymentLabel(e.paymentMethod),
          amount: e.amount,
          direction: 'out',
          badge: bi('Expense', 'খরচ'),
          badgeClass: 'bg-rose-50 text-[#F06464] dark:bg-rose-950/50',
        });
      });
    }

    return items
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
      .slice(0, 7);
  }, [branchAccountTransactions, branchSales, branchPurchases, branchExpenses, bi, paymentLabel]);

  const maxSalesChartVal = useMemo(
    () => Math.max(1, ...metrics.dailySeries.map(d => d.salesAmount)),
    [metrics.dailySeries]
  );
  const maxPurchaseChartVal = useMemo(
    () => Math.max(1, ...metrics.dailySeries.map(d => d.purchaseAmount)),
    [metrics.dailySeries]
  );
  const maxPLChartVal = useMemo(
    () =>
      Math.max(
        1,
        ...metrics.dailySeries.map(d =>
          Math.max(d.salesAmount, d.cogsAmount + d.expenseAmount, Math.abs(d.netProfit))
        )
      ),
    [metrics.dailySeries]
  );

  const hasSalesSeriesData = metrics.dailySeries.some(d => d.salesAmount > 0);
  const hasPurchaseSeriesData = metrics.dailySeries.some(d => d.purchaseAmount > 0);
  const hasPLSeriesData = metrics.dailySeries.some(
    d => d.salesAmount > 0 || d.expenseAmount > 0 || d.cogsAmount > 0
  );

  const activeRangeOpt = RANGE_OPTIONS.find(r => r.id === timeRange) || RANGE_OPTIONS[0];
  const rangeLabel = bi(activeRangeOpt.labelEn, activeRangeOpt.labelBn);

  return (
    <div className="space-y-3.5 sm:space-y-5" data-testid="unified-dashboard-root">
      {/* Store Identity Card */}
      <div
        data-testid="dashboard-store-header"
        className="adp-card p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
      >
        <div className="flex items-start gap-3 sm:gap-3.5 min-w-0">
          {shopLogo ? (
            <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-[12px] border border-[#E2E8F0] dark:border-[#1F3158] bg-white flex items-center justify-center overflow-hidden shrink-0 shadow-2xs">
              <img src={shopLogo} alt={biz.shopName} className="max-w-full max-h-full object-contain p-1" />
            </div>
          ) : (
            <Module2DIcon moduleId="store-info" size="header" />
          )}
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-base sm:text-xl font-extrabold text-[#172033] dark:text-white tracking-tight truncate">
                {biz.shopName}
              </h1>
              {displayBranchBadge && (
                <span
                  data-testid="dashboard-active-branch-badge"
                  className="text-[10.5px] sm:text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/60 px-2 py-0.5 rounded-[6px]"
                >
                  {displayBranchBadge}
                </span>
              )}
              {isEasyMode && (
                <span className="text-[10.5px] sm:text-[11px] font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 px-2 py-0.5 rounded-[6px]">
                  {bi('Easy Mode', 'সহজ মোড')}
                </span>
              )}
            </div>
            {biz.tagline && (
              <p className="text-[11px] sm:text-xs font-medium text-[#64748B] dark:text-slate-400 truncate mt-0.5">
                {biz.tagline}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] sm:text-xs text-[#64748B] dark:text-slate-400 mt-1">
              {biz.address && (
                <span className="inline-flex items-start gap-1 leading-snug">
                  <Building2 className="w-3.5 h-3.5 text-[#087F8C] shrink-0 mt-0.5" />
                  <span>{biz.address}</span>
                </span>
              )}
              {biz.mobile && (
                <span className="inline-flex items-center gap-1 font-mono-num font-semibold text-[#172033] dark:text-slate-200 whitespace-nowrap">
                  <Store className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                  <span>{biz.mobile}</span>
                </span>
              )}
              {biz.vatRegistrationNo && (
                <span className="font-mono text-[10.5px] sm:text-[11px] whitespace-nowrap">
                  {bi('BIN:', 'বিন (BIN):')} {biz.vatRegistrationNo}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Period Filter Strip & Synced Branch Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
        <div className="flex items-center gap-2 min-w-0 flex-wrap">
          <span className="text-[11px] sm:text-xs font-bold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
            {bi(`Executive KPIs (${rangeLabel})`, `মূল পরিসংখ্যান (${rangeLabel})`)}
          </span>
          {authorizedBranches.length > 1 && (
            <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-[9px] bg-white dark:bg-[#101B35] border border-[#E2E8F0] dark:border-[#1F3158] text-xs shadow-2xs">
              <Module2DIcon moduleId="branches" size={15} />
              <select
                aria-label={bi('Dashboard Branch Scope', 'ড্যাশবোর্ড শাখা নির্বাচন')}
                data-testid="dashboard-branch-selector"
                value={branchScope.isAllBranches ? 'all' : effectiveBranchId || ''}
                onChange={(e) => setActiveBranchId(e.target.value)}
                className="bg-transparent text-xs font-semibold text-[#172033] dark:text-white focus:outline-none cursor-pointer pr-1 max-w-[160px] truncate"
              >
                <option value="all">{t('common.allBranches')}</option>
                {authorizedBranches.map(b => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
        <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-[10px] bg-white dark:bg-[#101B35] border border-[#E2E8F0] dark:border-[#1F3158] shadow-2xs">
          {RANGE_OPTIONS.map(opt => {
            const optLabel = bi(opt.labelEn, opt.labelBn);
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setTimeRange(opt.id)}
                title={bi(`Show KPIs for ${optLabel}`, `${optLabel} এর পরিসংখ্যান দেখুন`)}
                className={`px-2.5 sm:px-3 py-1 sm:py-1.5 min-h-[32px] sm:min-h-[36px] rounded-[8px] text-[11px] sm:text-xs font-semibold active:scale-95 transition-all cursor-pointer border ${
                  timeRange === opt.id
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                    : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 hover:text-emerald-700 dark:hover:text-emerald-300'
                }`}
              >
                {optLabel}
              </button>
            );
          })}
        </div>
      </div>

      {/* Cloud Sync Failure Alert */}
      {criticalDataErrors.length > 0 && (
        <div
          role="alert"
          data-testid="dashboard-sync-error-banner"
          className="adp-card p-3.5 sm:p-4 bg-rose-50 dark:bg-rose-950/30 border border-rose-300 dark:border-rose-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <div className="min-w-0 text-xs text-rose-900 dark:text-rose-100">
              <div className="font-bold">
                {bi(
                  'Some live financial records could not load completely',
                  'কিছু লাইভ আর্থিক তথ্য সম্পূর্ণ লোড করা যায়নি'
                )}
              </div>
              <p className="text-rose-700 dark:text-rose-300 mt-0.5 break-words">
                {criticalDataErrors[0]}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isDataRefreshing}
            onClick={() => void refreshAllData()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-[8px] disabled:opacity-60 cursor-pointer whitespace-nowrap self-start sm:self-auto"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isDataRefreshing ? 'animate-spin' : ''}`} />
            <span>{isDataRefreshing ? bi('Refreshing...', 'রিফ্রেশ হচ্ছে...') : bi('Retry Sync', 'পুনরায় চেষ্টা করুন')}</span>
          </button>
        </div>
      )}

      {/* 6 GRADIENT KPI CARDS (Mobile: compact 2-col, Tablet: 3-col, Desktop 1200px+: 6-col) */}
      {isInitialDashboardLoading ? (
        <div className="space-y-3" aria-busy="true">
          <div className="grid grid-cols-2 md:grid-cols-3 min-[1200px]:grid-cols-6 gap-2.5 sm:gap-3.5">
            {[0, 1, 2, 3, 4, 5].map(idx => (
              <div key={idx} className="h-28 rounded-[12px] sm:rounded-[14px] bg-slate-200/70 dark:bg-slate-800/60 animate-pulse" />
            ))}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3.5">
            {[0, 1, 2].map(idx => (
              <div key={idx} className="h-24 rounded-[12px] sm:rounded-[14px] bg-slate-200/70 dark:bg-slate-800/60 animate-pulse" />
            ))}
          </div>
        </div>
      ) : (
      <>
      <div className="grid grid-cols-2 md:grid-cols-3 min-[1200px]:grid-cols-6 gap-2.5 sm:gap-3.5 items-stretch">
        {/* 1. Total Sales (Emerald) */}
        <button
          type="button"
          data-testid="kpi-total-sales"
          onClick={() => onNavigate('sales')}
          {...getPrefetchProps('sales')}
          className="group h-full min-w-0 text-left rounded-[12px] sm:rounded-[14px] p-3 sm:p-4 text-white bg-[#10B981] bg-gradient-to-br from-[#10B981] to-[#059669] shadow-md shadow-[#10B981]/20 hover:translate-y-[-2px] transition-all cursor-pointer flex flex-col justify-between"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="text-[10.5px] sm:text-[11px] font-semibold uppercase tracking-wider text-[#ECFDF5] leading-snug">
              {bi('Total Sales', 'মোট বিক্রয়')}
            </span>
            <Module2DIcon moduleId="invoice" size={28} variant="glass" className="shrink-0" />
          </div>
          <div className="mt-2 text-[15px] sm:text-xl font-bold font-mono-num tracking-tight break-words leading-tight">
            {salesSyncFailedEmpty ? bi('Sync Error', 'সিঙ্ক ত্রুটি') : formatMoney(metrics.salesTotal)}
          </div>
          <div className="mt-1.5 text-[10.5px] sm:text-[11px] text-[#ECFDF5] font-medium leading-snug break-words">
            {salesSyncFailedEmpty
              ? bi('Retry to load sales', 'পুনরায় লোড করুন')
              : `${formatNum(metrics.salesCount)} ${metrics.salesCount === 1 ? bi('invoice', 'ইনভয়েস') : bi('invoices', 'ইনভয়েস')} · ${rangeLabel}`}
          </div>
        </button>

        {/* 2. Total Purchases (Royal Blue) */}
        <button
          type="button"
          data-testid="kpi-total-purchases"
          onClick={() => onNavigate('purchases')}
          {...getPrefetchProps('purchases')}
          className="group h-full min-w-0 text-left rounded-[12px] sm:rounded-[14px] p-3 sm:p-4 text-white bg-[#4169E1] bg-gradient-to-br from-[#4169E1] to-[#284BC2] shadow-md shadow-[#4169E1]/20 hover:translate-y-[-2px] transition-all cursor-pointer flex flex-col justify-between"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="text-[10.5px] sm:text-[11px] font-semibold uppercase tracking-wider text-[#EFF6FF] leading-snug">
              {bi('Total Purchases', 'মোট ক্রয়')}
            </span>
            <Module2DIcon moduleId="purchases" size={28} variant="glass" className="shrink-0" />
          </div>
          <div className="mt-2 text-[15px] sm:text-xl font-bold font-mono-num tracking-tight break-words leading-tight">
            {purchasesSyncFailedEmpty ? bi('Sync Error', 'সিঙ্ক ত্রুটি') : formatMoney(metrics.purchasesTotal)}
          </div>
          <div className="mt-1.5 text-[10.5px] sm:text-[11px] text-[#EFF6FF] font-medium leading-snug break-words">
            {purchasesSyncFailedEmpty
              ? bi('Retry to load purchases', 'পুনরায় লোড করুন')
              : `${formatNum(metrics.purchasesCount)} ${bi(metrics.purchasesCount === 1 ? 'PO' : 'POs', 'ক্রয় অর্ডার')} · ${rangeLabel}`}
          </div>
        </button>

        {/* 3. Total Profit (Teal) */}
        <button
          type="button"
          data-testid="kpi-total-profit"
          onClick={() => onNavigate('reports')}
          {...getPrefetchProps('reports')}
          className="group h-full min-w-0 text-left rounded-[12px] sm:rounded-[14px] p-3 sm:p-4 text-white bg-[#087F8C] bg-gradient-to-br from-[#087F8C] to-[#055B65] shadow-md shadow-[#087F8C]/20 hover:translate-y-[-2px] transition-all cursor-pointer flex flex-col justify-between"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="text-[10.5px] sm:text-[11px] font-semibold uppercase tracking-wider text-[#F0FDFA] leading-snug">
              {bi('Total Profit', 'মোট লাভ')}
            </span>
            <Module2DIcon moduleId="reports" size={28} variant="glass" className="shrink-0" />
          </div>
          <div className="mt-2 text-[15px] sm:text-xl font-bold font-mono-num tracking-tight break-words leading-tight">
            {salesSyncFailedEmpty
              ? bi('Sync Error', 'সিঙ্ক ত্রুটি')
              : isStaffMasked
              ? '•••'
              : formatMoney(metrics.netProfit)}
          </div>
          <div className="mt-1.5 text-[10.5px] sm:text-[11px] text-[#F0FDFA] font-medium leading-snug break-words">
            {isStaffMasked
              ? bi('Restricted access', 'সীমাবদ্ধ তথ্য')
              : salesSyncFailedEmpty
              ? bi('Profit unavailable', 'তথ্য লোড হয়নি')
              : `${bi('Gross', 'মোট আয়')}: ${formatMoney(metrics.grossProfit)}`}
          </div>
        </button>

        {/* 4. Total Expenses (Coral) */}
        <button
          type="button"
          data-testid="kpi-total-expenses"
          onClick={() => onNavigate('accounts')}
          {...getPrefetchProps('accounts')}
          className="group h-full min-w-0 text-left rounded-[12px] sm:rounded-[14px] p-3 sm:p-4 text-white bg-[#E24E4E] bg-gradient-to-br from-[#F06464] to-[#D44444] shadow-md shadow-[#F06464]/20 hover:translate-y-[-2px] transition-all cursor-pointer flex flex-col justify-between"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="text-[10.5px] sm:text-[11px] font-semibold uppercase tracking-wider text-[#FFF1F2] leading-snug">
              {bi('Total Expenses', 'মোট খরচ')}
            </span>
            <Module2DIcon moduleId="accounts" size={28} variant="glass" className="shrink-0" />
          </div>
          <div className="mt-2 text-[15px] sm:text-xl font-bold font-mono-num tracking-tight break-words leading-tight">
            {expensesSyncFailedEmpty ? bi('Sync Error', 'সিঙ্ক ত্রুটি') : formatMoney(metrics.expensesTotal)}
          </div>
          <div className="mt-1.5 text-[10.5px] sm:text-[11px] text-[#FFF1F2] font-medium leading-snug break-words">
            {expensesSyncFailedEmpty
              ? bi('Retry to load expenses', 'পুনরায় লোড করুন')
              : `${formatNum(metrics.expensesCount)} ${bi('entries', 'টি এন্ট্রি')} · ${rangeLabel}`}
          </div>
        </button>

        {/* 5. Total Due (Amber/Orange) */}
        <button
          type="button"
          data-testid="kpi-total-due"
          onClick={() => onNavigate('customers')}
          {...getPrefetchProps('customers')}
          className="group h-full min-w-0 text-left rounded-[12px] sm:rounded-[14px] p-3 sm:p-4 text-white bg-[#D97706] bg-gradient-to-br from-[#F59E0B] to-[#D97706] shadow-md shadow-[#F59E0B]/20 hover:translate-y-[-2px] transition-all cursor-pointer flex flex-col justify-between"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="text-[10.5px] sm:text-[11px] font-semibold uppercase tracking-wider text-[#FFFBEB] leading-snug">
              {bi('Total Due', 'মোট বাকি')}
            </span>
            <Module2DIcon moduleId="due-management" size={28} variant="glass" className="shrink-0" />
          </div>
          <div className="mt-2 text-[15px] sm:text-xl font-bold font-mono-num tracking-tight break-words leading-tight">
            {customersSyncFailedEmpty ? bi('Sync Error', 'সিঙ্ক ত্রুটি') : formatMoney(metrics.totalCustomerDue)}
          </div>
          <div className="mt-1.5 text-[10.5px] sm:text-[11px] text-[#FFFBEB] font-medium leading-snug break-words">
            {customersSyncFailedEmpty
              ? bi('Retry to load dues', 'পুনরায় লোড করুন')
              : `${formatNum(metrics.dueCustomersCount)} ${bi('due', 'বাকি')} · ${bi('Payable', 'দেনা')} ${formatMoney(metrics.totalSupplierDue)}`}
          </div>
        </button>

        {/* 6. Total Stock Value (Royal Purple) */}
        <button
          type="button"
          data-testid="kpi-stock-value"
          onClick={() => onNavigate('inventory')}
          {...getPrefetchProps('inventory')}
          className="group h-full min-w-0 text-left rounded-[12px] sm:rounded-[14px] p-3 sm:p-4 text-white bg-[#7357D9] bg-gradient-to-br from-[#7357D9] to-[#563AB8] shadow-md shadow-[#7357D9]/20 hover:translate-y-[-2px] transition-all cursor-pointer flex flex-col justify-between"
        >
          <div className="flex items-start justify-between gap-2">
            <span className="text-[10.5px] sm:text-[11px] font-semibold uppercase tracking-wider text-[#FAF5FF] leading-snug">
              {bi('Stock Value', 'স্টক মূল্য')}
            </span>
            <Module2DIcon moduleId="inventory" size={28} variant="glass" className="shrink-0" />
          </div>
          <div className="mt-2 text-[15px] sm:text-xl font-bold font-mono-num tracking-tight break-words leading-tight">
            {productsSyncFailedEmpty ? bi('Sync Error', 'সিঙ্ক ত্রুটি') : formatMoney(metrics.totalStockValue)}
          </div>
          <div className="mt-1.5 text-[10.5px] sm:text-[11px] text-[#FAF5FF] font-medium leading-snug break-words">
            {productsSyncFailedEmpty
              ? bi('Retry to load stock', 'পুনরায় লোড করুন')
              : `${formatNum(metrics.totalStockUnits)} ${bi('pcs', 'পিস')} · ${bi('Retail', 'খুচরা')} ${formatMoney(metrics.totalRetailStockValue)}`}
          </div>
        </button>
      </div>

      {/* Installment Sales Financial KPIs (Mobile: clean stacked 1-col, Tablet/Desktop: 3 equal-width & equal-height cards) */}
      <div
        data-testid="dashboard-installment-kpis"
        className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3.5 items-stretch"
      >
        <button
          type="button"
          data-testid="kpi-installment-sales"
          onClick={() => onNavigate('installments')}
          {...getPrefetchProps('installments')}
          className="adp-card h-full min-w-0 p-3.5 sm:p-4 text-left hover:border-emerald-400 dark:hover:border-emerald-600 transition-all cursor-pointer flex items-center justify-between gap-3"
        >
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#64748B] dark:text-slate-400 leading-snug">
              {bi(`Total Installment Sales (${rangeLabel})`, `মোট কিস্তি বিক্রয় (${rangeLabel})`)}
            </div>
            <div className="mt-1.5 text-lg sm:text-xl font-extrabold font-mono-num text-[#172033] dark:text-white break-words leading-tight">
              {installmentsSyncFailedEmpty
                ? bi('Sync Error', 'সিঙ্ক ত্রুটি')
                : formatMoney(installmentKpis.installmentSalesTotal)}
            </div>
            <div className="mt-1 text-[11px] text-[#64748B] dark:text-slate-400 leading-snug break-words">
              {formatNum(installmentKpis.installmentAgreementCount)}{' '}
              {bi(installmentKpis.installmentAgreementCount === 1 ? 'agreement' : 'agreements', 'টি চুক্তি')} · {rangeLabel}
            </div>
          </div>
          <Module2DIcon moduleId="installments" size={32} className="shrink-0" />
        </button>

        <button
          type="button"
          data-testid="kpi-installment-collected"
          onClick={() => onNavigate('installments')}
          {...getPrefetchProps('installments')}
          className="adp-card h-full min-w-0 p-3.5 sm:p-4 text-left hover:border-emerald-400 dark:hover:border-emerald-600 transition-all cursor-pointer flex items-center justify-between gap-3"
        >
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400 leading-snug">
              {bi(`Total Installment Collected (${rangeLabel})`, `মোট কিস্তি আদায় (${rangeLabel})`)}
            </div>
            <div className="mt-1.5 text-lg sm:text-xl font-extrabold font-mono-num text-emerald-700 dark:text-emerald-300 break-words leading-tight">
              {installmentsSyncFailedEmpty
                ? bi('Sync Error', 'সিঙ্ক ত্রুটি')
                : formatMoney(installmentKpis.installmentCollectedTotal)}
            </div>
            <div className="mt-1 text-[11px] text-[#64748B] dark:text-slate-400 leading-snug break-words">
              {bi('Down payments', 'ডাউন পেমেন্ট')}: {formatMoney(installmentKpis.downPaymentsCollected)} · {bi('EMI', 'কিস্তি')}: {formatMoney(installmentKpis.installmentPaymentsCollected)}
            </div>
          </div>
          <Module2DIcon moduleId="accounts" size={32} className="shrink-0" />
        </button>

        <button
          type="button"
          data-testid="kpi-installment-remaining"
          onClick={() => onNavigate('installments')}
          {...getPrefetchProps('installments')}
          className="adp-card h-full min-w-0 p-3.5 sm:p-4 text-left hover:border-amber-400 dark:hover:border-amber-500 transition-all cursor-pointer flex items-center justify-between gap-3"
        >
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400 leading-snug">
              {bi('Remaining Installment Balance', 'অবশিষ্ট কিস্তি পাওনা')}
            </div>
            <div className="mt-1.5 text-lg sm:text-xl font-extrabold font-mono-num text-amber-700 dark:text-amber-300 break-words leading-tight">
              {installmentsSyncFailedEmpty
                ? bi('Sync Error', 'সিঙ্ক ত্রুটি')
                : formatMoney(installmentKpis.remainingInstallmentBalance)}
            </div>
            <div className="mt-1 text-[11px] text-[#64748B] dark:text-slate-400 leading-snug break-words">
              {formatNum(installmentKpis.activeAgreementsCount)}{' '}
              {bi(installmentKpis.activeAgreementsCount === 1 ? 'active plan open' : 'active plans open', 'টি চলমান কিস্তি')} · {bi('Scheduled', 'নির্ধারিত')}: {formatMoney(installmentKpis.scheduledReceivableTotal)}
            </div>
          </div>
          <Module2DIcon moduleId="due-management" size={32} className="shrink-0" />
        </button>
      </div>

      {/* Scheduled Installment Receivable Breakdown (Overdue / Today's Due / Future) */}
      <div
        data-testid="dashboard-scheduled-receivable-breakdown"
        className="adp-card p-3.5 sm:p-4 flex flex-col gap-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] dark:border-[#1F3158] pb-2.5">
          <div>
            <h3 className="text-xs sm:text-sm font-bold text-[#172033] dark:text-white">
              {bi('Scheduled Installment Receivable Breakdown', 'নির্ধারিত কিস্তি পাওনার বিভাজন')}
            </h3>
            <p className="text-[11px] text-[#64748B] dark:text-slate-400">
              {bi(
                'Active unpaid schedule rows reconciled against agreement remaining balances (Overdue + Today + Future)',
                'চলমান চুক্তির অবশিষ্ট পাওনার সাথে সমন্বিত কিস্তি সময়সূচি (মেয়াদোত্তীর্ণ + আজকের + ভবিষ্যৎ)'
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('installments')}
            className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer whitespace-nowrap"
          >
            {bi('Manage Installments →', 'কিস্তি পরিচালনা →')}
          </button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 divide-y-0">
          <div className="min-w-0 pr-2 lg:border-r border-[#E2E8F0] dark:border-[#1F3158]">
            <div className="text-[11px] font-semibold text-[#64748B] dark:text-slate-400">
              {bi('Scheduled Receivable', 'মোট নির্ধারিত পাওনা')}
            </div>
            <div className="mt-1 text-base sm:text-lg font-extrabold font-mono-num text-[#172033] dark:text-white break-words">
              {installmentsSyncFailedEmpty ? '—' : formatMoney(installmentKpis.scheduledReceivableTotal)}
            </div>
            <div className="text-[10.5px] text-[#64748B] dark:text-slate-400 mt-0.5">
              {formatNum(installmentKpis.activeAgreementsCount)} {bi('active agreements', 'টি সক্রিয় চুক্তি')}
            </div>
          </div>

          <div className="min-w-0 pr-2 lg:border-r border-[#E2E8F0] dark:border-[#1F3158]">
            <div className="text-[11px] font-semibold text-rose-700 dark:text-rose-400">
              {bi('Overdue Installments', 'মেয়াদোত্তীর্ণ কিস্তি')}
            </div>
            <div className="mt-1 text-base sm:text-lg font-extrabold font-mono-num text-rose-600 dark:text-rose-400 break-words">
              {installmentsSyncFailedEmpty ? '—' : formatMoney(installmentKpis.overdueScheduledReceivable)}
            </div>
            <div className="text-[10.5px] text-[#64748B] dark:text-slate-400 mt-0.5">
              {formatNum(installmentKpis.overdueInstallmentCount)} {bi('installments', 'টি কিস্তি')} · {formatNum(installmentKpis.overdueAgreementCount)} {bi('plans', 'টি চুক্তি')}
            </div>
          </div>

          <div className="min-w-0 pr-2 lg:border-r border-[#E2E8F0] dark:border-[#1F3158]">
            <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
              {bi("Today's Installment Due", 'আজকের কিস্তি পাওনা')}
            </div>
            <div className="mt-1 text-base sm:text-lg font-extrabold font-mono-num text-amber-600 dark:text-amber-400 break-words">
              {installmentsSyncFailedEmpty ? '—' : formatMoney(installmentKpis.todayDueScheduledReceivable)}
            </div>
            <div className="text-[10.5px] text-[#64748B] dark:text-slate-400 mt-0.5">
              {formatNum(installmentKpis.todayInstallmentCount)} {bi('due today', 'টি আজ নির্ধারিত')}
            </div>
          </div>

          <div className="min-w-0">
            <div className="text-[11px] font-semibold text-sky-700 dark:text-sky-400">
              {bi('Future Receivable', 'ভবিষ্যৎ নির্ধারিত পাওনা')}
            </div>
            <div className="mt-1 text-base sm:text-lg font-extrabold font-mono-num text-sky-700 dark:text-sky-300 break-words">
              {installmentsSyncFailedEmpty ? '—' : formatMoney(installmentKpis.futureScheduledReceivable)}
            </div>
            <div className="text-[10.5px] text-[#64748B] dark:text-slate-400 mt-0.5">
              {formatNum(installmentKpis.futureInstallmentCount)} {bi('upcoming installments', 'টি আসন্ন কিস্তি')}
            </div>
          </div>
        </div>
      </div>

      {/* Sales & Payment Method Summary Strip (Single Source of Truth) */}
      <div
        data-testid="dashboard-sales-breakdown"
        className="adp-card p-3.5 sm:p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E2E8F0] dark:border-[#1F3158] pb-2.5">
          <div>
            <h3 className="text-xs sm:text-sm font-bold text-[#172033] dark:text-white">
              {bi(`Sales & Collection Summary (${rangeLabel})`, `বিক্রয় ও আদায়ের সারসংক্ষেপ (${rangeLabel})`)}
            </h3>
            <p className="text-[11px] text-[#64748B] dark:text-slate-400">
              {bi(
                'Net POS revenue excluding voided/returned invoices, matching Sales History & Seller counters',
                'বাতিল ও ফেরতকৃত ইনভয়েস বাদে প্রকৃত বিক্রয় এবং পেমেন্ট মাধ্যম অনুযায়ী বিভাজন'
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('sales')}
            className="text-xs font-semibold text-[#1D4ED8] dark:text-sky-400 hover:underline cursor-pointer whitespace-nowrap"
          >
            {bi('View Sales Records →', 'বিক্রয় রেকর্ড দেখুন →')}
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="min-w-0">
            <div className="text-[11px] text-[#64748B] dark:text-slate-400">{bi("Today's Sales", 'আজকের বিক্রয়')}</div>
            <div className="mt-0.5 text-sm sm:text-base font-extrabold font-mono-num text-[#172033] dark:text-white break-words">
              {salesSyncFailedEmpty ? '—' : formatMoney(salesBreakdown.todaySalesTotal)}
            </div>
            <div className="text-[10.5px] text-[#64748B] dark:text-slate-400">
              {formatNum(salesBreakdown.todaySalesCount)} {bi('invoices', 'টি')}
            </div>
          </div>

          <div className="min-w-0">
            <div className="text-[11px] text-[#64748B] dark:text-slate-400">{bi('Gross Sales', 'মোট মূল বিক্রয়')}</div>
            <div className="mt-0.5 text-sm sm:text-base font-extrabold font-mono-num text-[#172033] dark:text-white break-words">
              {salesSyncFailedEmpty ? '—' : formatMoney(salesBreakdown.grossSales)}
            </div>
            <div className="text-[10.5px] text-[#64748B] dark:text-slate-400">
              {bi('Discount', 'ছাড়')}: {formatMoney(salesBreakdown.discountsTotal)}
            </div>
          </div>

          <div className="min-w-0">
            <div className="text-[11px] text-[#64748B] dark:text-slate-400">{bi('Returns & Refunds', 'রিটার্ন ও রিফান্ড')}</div>
            <div className="mt-0.5 text-sm sm:text-base font-extrabold font-mono-num text-rose-600 dark:text-rose-400 break-words">
              {salesSyncFailedEmpty ? '—' : formatMoney(salesBreakdown.returnsAndRefundsTotal)}
            </div>
            <div className="text-[10.5px] text-[#64748B] dark:text-slate-400">
              {formatNum(salesBreakdown.returnedSalesCount)} {bi('ret', 'ফেরত')} · {formatNum(salesBreakdown.voidedSalesCount)} {bi('void', 'বাতিল')}
            </div>
          </div>

          <div className="min-w-0">
            <div className="text-[11px] text-emerald-700 dark:text-emerald-400 font-semibold">{bi('Paid Collected', 'নগদ/ডিজিটাল আদায়')}</div>
            <div className="mt-0.5 text-sm sm:text-base font-extrabold font-mono-num text-emerald-700 dark:text-emerald-300 break-words">
              {salesSyncFailedEmpty ? '—' : formatMoney(salesBreakdown.paidTotal)}
            </div>
            <div className="text-[10.5px] text-[#64748B] dark:text-slate-400">
              {formatNum(salesBreakdown.salesCount)} {bi('valid orders', 'টি বৈধ অর্ডার')}
            </div>
          </div>

          <div className="min-w-0">
            <div className="text-[11px] text-amber-700 dark:text-amber-400 font-semibold">{bi('Credit / Due', 'বাকি বিক্রয়')}</div>
            <div className="mt-0.5 text-sm sm:text-base font-extrabold font-mono-num text-amber-700 dark:text-amber-300 break-words">
              {salesSyncFailedEmpty ? '—' : formatMoney(salesBreakdown.dueTotal)}
            </div>
            <div className="text-[10.5px] text-[#64748B] dark:text-slate-400">
              {bi('Remaining receivable', 'ইনভয়েস বকেয়া')}
            </div>
          </div>

          <div className="min-w-0">
            <div className="text-[11px] text-[#1D4ED8] dark:text-sky-400 font-semibold">{bi('Installment Sales', 'কিস্তি বিক্রয়')}</div>
            <div className="mt-0.5 text-sm sm:text-base font-extrabold font-mono-num text-[#1D4ED8] dark:text-sky-300 break-words">
              {salesSyncFailedEmpty ? '—' : formatMoney(salesBreakdown.installmentSalesTotal)}
            </div>
            <div className="text-[10.5px] text-[#64748B] dark:text-slate-400">
              {formatNum(salesBreakdown.installmentSalesCount)} {bi('plans', 'টি চুক্তি')}
            </div>
          </div>
        </div>

        <div className="pt-2.5 border-t border-[#E2E8F0] dark:border-[#1F3158] grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
          <div className="flex items-center justify-between gap-2 py-1 pr-2">
            <span className="inline-flex items-center gap-1.5 text-[#475569] dark:text-slate-300 font-medium whitespace-nowrap">
              <PaymentMethodIcon method="cash" size={16} />
              <span>{paymentLabel('cash')}</span>
            </span>
            <span className="font-mono-num font-bold text-[#172033] dark:text-white">{formatMoney(salesBreakdown.cashTotal)}</span>
          </div>
          <div className="flex items-center justify-between gap-2 py-1 pr-2">
            <span className="inline-flex items-center gap-1.5 text-[#475569] dark:text-slate-300 font-medium whitespace-nowrap">
              <PaymentMethodIcon method="bkash" size={16} />
              <span>{paymentLabel('bkash')}</span>
            </span>
            <span className="font-mono-num font-bold text-[#172033] dark:text-white">{formatMoney(salesBreakdown.bkashTotal)}</span>
          </div>
          <div className="flex items-center justify-between gap-2 py-1 pr-2">
            <span className="inline-flex items-center gap-1.5 text-[#475569] dark:text-slate-300 font-medium whitespace-nowrap">
              <PaymentMethodIcon method="nagad" size={16} />
              <span>{paymentLabel('nagad')}</span>
            </span>
            <span className="font-mono-num font-bold text-[#172033] dark:text-white">{formatMoney(salesBreakdown.nagadTotal)}</span>
          </div>
          <div className="flex items-center justify-between gap-2 py-1 pr-2">
            <span className="inline-flex items-center gap-1.5 text-[#475569] dark:text-slate-300 font-medium whitespace-nowrap">
              <PaymentMethodIcon method="rocket" size={16} />
              <span>{paymentLabel('rocket')}</span>
            </span>
            <span className="font-mono-num font-bold text-[#172033] dark:text-white">{formatMoney(salesBreakdown.rocketTotal)}</span>
          </div>
          <div className="flex items-center justify-between gap-2 py-1 pr-2">
            <span className="inline-flex items-center gap-1.5 text-[#475569] dark:text-slate-300 font-medium whitespace-nowrap">
              <PaymentMethodIcon method="bank" size={16} />
              <span>{paymentLabel('bank')}</span>
            </span>
            <span className="font-mono-num font-bold text-[#172033] dark:text-white">{formatMoney(salesBreakdown.bankTotal)}</span>
          </div>
          <div className="flex items-center justify-between gap-2 py-1">
            <span className="inline-flex items-center gap-1.5 text-[#475569] dark:text-slate-300 font-medium whitespace-nowrap">
              <PaymentMethodIcon method="mixed" size={16} />
              <span>{paymentLabel('mixed')}</span>
            </span>
            <span className="font-mono-num font-bold text-[#172033] dark:text-white">{formatMoney(salesBreakdown.mixedSalesTotal)}</span>
          </div>
        </div>
      </div>
      </>
      )}

      {/* Critical Alerts (Loss-Making Pricing & Stock Alerts) */}
      {(metrics.lossMakingProducts.length > 0 ||
        metrics.lowStockProducts.length > 0 ||
        metrics.outOfStockProducts.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4">
          {metrics.lossMakingProducts.length > 0 && (
            <div className="adp-card p-3.5 sm:p-4 bg-rose-50/90 dark:bg-rose-950/30 border-rose-300 dark:border-rose-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
              <div className="flex items-start gap-3">
                <Module2DIcon moduleId="pricing-calculator" size={32} />
                <div>
                  <h4 className="text-xs sm:text-sm font-bold text-rose-950 dark:text-rose-100">
                    {bi(
                      `Loss-Making Pricing Alert · ${metrics.lossMakingProducts.length} Product${metrics.lossMakingProducts.length === 1 ? '' : 's'}`,
                      `লোকসানি মূল্য সতর্কতা · ${formatNum(metrics.lossMakingProducts.length)} টি পণ্য`
                    )}
                  </h4>
                  <p className="text-[11px] sm:text-xs text-rose-800 dark:text-rose-200/80 mt-0.5">
                    {bi(
                      'Priced below total unit break-even cost. Review fair selling price now.',
                      'মোট খরচের চেয়ে কম দামে নির্ধারিত। এখনই সঠিক বিক্রয়মূল্য পর্যালোচনা করুন।'
                    )}
                  </p>
                </div>
              </div>
              <button
                onClick={() => onNavigate('pricing-calculator')}
                {...getPrefetchProps('pricing-calculator')}
                className="px-3.5 py-1.5 text-xs font-bold text-white bg-[#F06464] hover:brightness-110 rounded-[10px] self-start sm:self-auto transition-all whitespace-nowrap cursor-pointer"
              >
                {bi('Open Price Calculator', 'মূল্য ক্যালকুলেটর খুলুন')}
              </button>
            </div>
          )}

          {(metrics.lowStockProducts.length > 0 || metrics.outOfStockProducts.length > 0) && (
            <div className="adp-card p-3.5 sm:p-4 bg-amber-50/90 dark:bg-amber-950/25 border-amber-300 dark:border-amber-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
              <div className="flex items-start gap-3">
                <Module2DIcon moduleId="reorder" size={32} />
                <div>
                  <h4 className="text-xs sm:text-sm font-bold text-amber-950 dark:text-amber-100">
                    {bi('Inventory Stock Alert', 'ইনভেন্টরি স্টক সতর্কতা')}
                  </h4>
                  <p className="text-[11px] sm:text-xs text-amber-800 dark:text-amber-200/80 mt-0.5">
                    {bi(
                      `${metrics.lowStockProducts.length} items low in stock · ${metrics.outOfStockProducts.length} items out of stock.`,
                      `${formatNum(metrics.lowStockProducts.length)} টি পণ্যে কম স্টক · ${formatNum(metrics.outOfStockProducts.length)} টি পণ্য স্টক শেষ।`
                    )}
                  </p>
                </div>
              </div>
              <button
                onClick={() => onNavigate('reorder')}
                {...getPrefetchProps('reorder')}
                className="px-3.5 py-1.5 text-xs font-bold text-amber-950 dark:text-amber-100 bg-amber-200/70 dark:bg-amber-900/50 hover:bg-amber-300/70 rounded-[10px] border border-amber-400/40 self-start sm:self-auto transition-all whitespace-nowrap cursor-pointer"
              >
                {bi('Smart Reorder', 'স্মার্ট রিঅর্ডার')}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Customer Due Date & Overdue Receivable Alerts */}
      {(dueAlertMetrics.overdueCount > 0 || dueAlertMetrics.todayCount > 0 || dueAlertMetrics.totalReceivable > 0) && (
        <div
          className={`adp-card p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 ${
            dueAlertMetrics.overdueCount > 0
              ? 'bg-rose-50/85 dark:bg-rose-950/30 border-rose-300 dark:border-rose-800/60'
              : 'bg-sky-50/80 dark:bg-sky-950/25 border-sky-200 dark:border-sky-800/50'
          }`}
        >
          <div className="flex items-start gap-3">
            <Module2DIcon moduleId="due-management" size={32} />
            <div>
              <h4 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
                <span>{bi('Due Date & Receivable Alerts', 'বকেয়ার তারিখ ও পাওনা সতর্কতা')}</span>
                {dueAlertMetrics.overdueCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-600 text-white">
                    {formatNum(dueAlertMetrics.overdueCount)} {bi('Overdue', 'মেয়াদোত্তীর্ণ')}
                  </span>
                )}
                {dueAlertMetrics.todayCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500 text-white">
                    {formatNum(dueAlertMetrics.todayCount)} {bi('Today Due', 'আজকের বকেয়া')}
                  </span>
                )}
              </h4>
              <p className="text-[11px] sm:text-xs text-slate-700 dark:text-slate-300 mt-0.5">
                {bi('Overdue', 'মেয়াদোত্তীর্ণ')}: <strong className="font-mono-num text-rose-700 dark:text-rose-300">{formatMoney(dueAlertMetrics.totalOverdue)}</strong>
                {' · '}{bi("Today's Due", 'আজকের বকেয়া')}: <strong className="font-mono-num text-amber-800 dark:text-amber-300">{formatMoney(dueAlertMetrics.todaysDue)}</strong>
                {' · '}{bi('Total Scheduled Receivable', 'মোট নির্ধারিত পাওনা')}: <strong className="font-mono-num">{formatMoney(dueAlertMetrics.totalReceivable)}</strong>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('customers')}
            {...getPrefetchProps('customers')}
            className="px-3.5 py-1.5 text-xs font-bold text-white bg-[#101B3F] hover:brightness-110 rounded-[10px] self-start sm:self-auto transition-all whitespace-nowrap cursor-pointer"
          >
            {bi('Open Due Management', 'বাকি ব্যবস্থাপনা খুলুন')}
          </button>
        </div>
      )}

      {/* 3 REAL-DATA ANALYTICS CHARTS */}
      <div className="adp-card p-3.5 sm:p-5 space-y-3 sm:space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2.5">
            <Module2DIcon moduleId="reports" size={30} />
            <div>
              <h2 className="text-xs sm:text-sm font-bold text-[#172033] dark:text-white">
                {bi('Financial & Operations Analytics', 'আর্থিক ও পরিচালন বিশ্লেষণ')}
              </h2>
              <p className="text-[10.5px] sm:text-[11px] text-[#64748B] dark:text-slate-400">
                {bi(
                  'Real-time daily trends calculated from your recorded sales, purchases, and expenses',
                  'আপনার সংরক্ষিত বিক্রয়, ক্রয় ও খরচ থেকে হিসাবকৃত দৈনিক রিয়েল-টাইম প্রবণতা'
                )}
              </p>
            </div>
          </div>

          <div className="inline-flex items-center gap-1 p-1 rounded-[10px] bg-[#F1F4F9] dark:bg-[#0B1428] border border-[#E2E8F0] dark:border-[#1F3158]">
            {([7, 14, 30] as const).map(days => (
              <button
                key={days}
                type="button"
                onClick={() => setChartDays(days)}
                className={`px-2.5 py-1 rounded-[7px] text-[11px] font-semibold transition-all cursor-pointer border ${
                  chartDays === days
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                    : 'border-transparent text-[#64748B] dark:text-slate-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 hover:text-emerald-700 dark:hover:text-emerald-300'
                }`}
              >
                {formatNum(days)}{bi('D', ' দিন')}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 min-[1200px]:grid-cols-3 gap-3 sm:gap-5 pt-0.5 sm:pt-1">
          {/* Chart 1: Sales Analytics */}
          <AnalyticsBarChartCard
            title={bi('Sales Analytics', 'বিক্রয় বিশ্লেষণ')}
            subtitle={bi(`Last ${chartDays} days revenue`, `গত ${formatNum(chartDays)} দিনের আয়`)}
            accentColor="#10B981"
            secondaryColor="#059669"
            hasData={hasSalesSeriesData}
            emptyLabel={bi('No sales recorded in this period yet', 'এই সময়ে এখনো কোনো বিক্রয় হয়নি')}
            series={metrics.dailySeries}
            maxValue={maxSalesChartVal}
            hoveredIdx={hoveredChartIdx}
            onHover={setHoveredChartIdx}
            getValue={d => d.salesAmount}
            formatVal={v => formatMoney(v)}
            getDetail={d => `${formatNum(d.salesCount)} ${bi(d.salesCount === 1 ? 'order' : 'orders', 'টি অর্ডার')}`}
            peakLabel={bi('Peak', 'সর্বোচ্চ')}
          />

          {/* Chart 2: Purchase Analytics */}
          <AnalyticsBarChartCard
            title={bi('Purchase Analytics', 'ক্রয় বিশ্লেষণ')}
            subtitle={bi(`Last ${chartDays} days procurement`, `গত ${formatNum(chartDays)} দিনের ক্রয়`)}
            accentColor="#4169E1"
            secondaryColor="#284BC2"
            hasData={hasPurchaseSeriesData}
            emptyLabel={bi('No purchase orders in this period yet', 'এই সময়ে এখনো কোনো ক্রয় অর্ডার নেই')}
            series={metrics.dailySeries}
            maxValue={maxPurchaseChartVal}
            hoveredIdx={hoveredChartIdx}
            onHover={setHoveredChartIdx}
            getValue={d => d.purchaseAmount}
            formatVal={v => formatMoney(v)}
            getDetail={d => `${formatNum(d.purchaseCount)} ${bi(d.purchaseCount === 1 ? 'PO' : 'POs', 'টি ক্রয়')}`}
            peakLabel={bi('Peak', 'সর্বোচ্চ')}
          />

          {/* Chart 3: Profit & Loss Chart */}
          <div className="min-w-0 rounded-[12px] p-3 sm:p-4 bg-[#F8FAFC] dark:bg-[#0E182E] border border-[#E2E8F0] dark:border-[#1F3158] flex flex-col justify-between">
            <div className="flex items-start justify-between gap-2 mb-2.5 sm:mb-3">
              <div>
                <h3 className="text-xs font-bold text-[#172033] dark:text-white">
                  {bi('Profit & Loss Overview', 'লাভ-ক্ষতি সারসংক্ষেপ')}
                </h3>
                <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                  {bi('Revenue vs Cost + Expenses', 'আয় বনাম ক্রয়মূল্য ও খরচ')}
                </p>
              </div>
              <div className="flex items-center gap-2 text-[10px] font-semibold">
                <span className="inline-flex items-center gap-1 text-[#10B981]">
                  <span className="w-2 h-2 rounded-full bg-[#10B981]" />
                  {bi('Rev', 'আয়')}
                </span>
                <span className="inline-flex items-center gap-1 text-[#F06464]">
                  <span className="w-2 h-2 rounded-full bg-[#F06464]" />
                  {bi('Cost', 'ব্যয়')}
                </span>
              </div>
            </div>

            {isStaffMasked ? (
              <div className="h-32 sm:h-40 flex flex-col items-center justify-center text-center text-xs text-[#64748B] dark:text-slate-400 border border-dashed border-[#E2E8F0] dark:border-[#1F3158] rounded-[10px]">
                <span>{bi('Profit & Loss chart hidden for current role', 'বর্তমান ভূমিকার জন্য লাভ-ক্ষতি চার্ট গোপন রাখা হয়েছে')}</span>
              </div>
            ) : !hasPLSeriesData ? (
              <div className="h-32 sm:h-40 flex flex-col items-center justify-center text-center text-xs text-[#64748B] dark:text-slate-400 border border-dashed border-[#E2E8F0] dark:border-[#1F3158] rounded-[10px] px-4">
                <span>{bi('No revenue or expense activity in this period yet', 'এই সময়ে কোনো আয় বা খরচের তথ্য নেই')}</span>
              </div>
            ) : (
              <div>
                <div className="h-28 sm:h-36 flex items-end gap-1 pt-2">
                  {metrics.dailySeries.map((pt, idx) => {
                    const revPct = Math.round((pt.salesAmount / maxPLChartVal) * 100);
                    const costTotal = pt.cogsAmount + pt.expenseAmount;
                    const costPct = Math.round((costTotal / maxPLChartVal) * 100);
                    const isHovered = hoveredChartIdx === idx;
                    return (
                      <div
                        key={pt.dateKey}
                        onMouseEnter={() => setHoveredChartIdx(idx)}
                        onMouseLeave={() => setHoveredChartIdx(null)}
                        className="flex-1 h-full flex flex-col justify-end items-center gap-0.5 group relative cursor-pointer"
                        title={`${pt.label} | ${bi('Rev', 'আয়')}: ${formatMoney(pt.salesAmount)} | ${bi('Cost+Exp', 'ব্যয়+খরচ')}: ${formatMoney(costTotal)} | ${bi('Net', 'নিট')}: ${formatMoney(pt.netProfit)}`}
                      >
                        <div className="w-full h-full flex items-end justify-center gap-[2px]">
                          <div
                            style={{ height: `${Math.max(pt.salesAmount > 0 ? 6 : 2, revPct)}%` }}
                            className={`flex-1 rounded-t-[3px] transition-all ${
                              isHovered ? 'bg-[#10B981]' : 'bg-[#10B981]/80'
                            }`}
                          />
                          <div
                            style={{ height: `${Math.max(costTotal > 0 ? 6 : 2, costPct)}%` }}
                            className={`flex-1 rounded-t-[3px] transition-all ${
                              isHovered ? 'bg-[#F06464]' : 'bg-[#F06464]/75'
                            }`}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[10px] text-[#64748B] dark:text-slate-400 mt-2 font-mono-num">
                  <span>{metrics.dailySeries[0]?.label}</span>
                  <span>
                    {hoveredChartIdx !== null && metrics.dailySeries[hoveredChartIdx]
                      ? `${metrics.dailySeries[hoveredChartIdx].label}: ${bi('Net', 'নিট')} ${formatMoney(
                          metrics.dailySeries[hoveredChartIdx].netProfit
                        )}`
                      : `${bi('Avg Net', 'গড় নিট')}: ${formatMoney(
                          metrics.dailySeries.reduce((s, d) => s + d.netProfit, 0) /
                            Math.max(1, metrics.dailySeries.length)
                        )}${bi('/day', '/দিন')}`}
                  </span>
                  <span>{metrics.dailySeries[metrics.dailySeries.length - 1]?.label}</span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Operational Grid: Recent Sales & Recent Purchases */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-5">
        {/* Recent Sales */}
        <div className="adp-card overflow-hidden">
          <div className="p-3.5 sm:p-4 border-b border-[#E2E8F0] dark:border-[#1F3158] flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Module2DIcon moduleId="invoice" size={26} />
              <h3 className="text-xs sm:text-sm font-bold text-[#172033] dark:text-white">{bi('Recent Sales', 'সাম্প্রতিক বিক্রয়')}</h3>
            </div>
            <button
              onClick={() => onNavigate('sales')}
              {...getPrefetchProps('sales')}
              className="text-xs font-semibold text-[#10B981] hover:underline cursor-pointer min-h-[32px] sm:min-h-[36px] flex items-center"
            >
              {bi('View All →', 'সব দেখুন →')}
            </button>
          </div>
          {/* Mobile Card View */}
          <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-[#1F3158]">
            {branchSales.slice(0, 5).map(sale => {
              const effectiveDue = agreementBySaleId.get(sale.id)?.remainingDue ?? sale.due;
              return (
              <div key={`mob-${sale.id}`} className="p-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-[#172033] dark:text-white">
                      {sale.invoiceNumber}
                    </span>
                    <span
                      className={`text-[10px] font-bold px-1.5 py-0.5 rounded-[5px] uppercase ${
                        sale.status === 'paid'
                          ? 'bg-emerald-500/15 text-[#10B981]'
                          : sale.status === 'due'
                          ? 'bg-rose-500/15 text-[#F06464]'
                          : sale.status === 'partial'
                          ? 'bg-amber-500/15 text-[#F59E0B]'
                          : 'bg-slate-500/15 text-slate-500'
                      }`}
                    >
                      {statusLabel(sale.status)}
                    </span>
                  </div>
                  <p className="text-xs text-[#64748B] dark:text-slate-300 truncate mt-0.5">
                    {sale.customerName}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-sm font-bold font-mono-num text-[#172033] dark:text-white">
                    {formatMoney(sale.total)}
                  </div>
                  {effectiveDue > 0 && (
                    <div className="text-[11px] font-mono-num font-semibold text-[#F59E0B]">
                      {bi('Due', 'বাকি')}: {formatMoney(effectiveDue)}
                    </div>
                  )}
                </div>
              </div>
              );
            })}
            {branchSales.length === 0 && (
              <div className="px-4 py-6 text-center text-xs text-[#64748B] dark:text-slate-400 flex flex-col items-center gap-2">
                <Module2DIcon moduleId="invoice" size="empty" />
                <span>{bi('No sales recorded for this branch yet.', 'এই শাখায় এখনো কোনো বিক্রয় রেকর্ড নেই।')}</span>
              </div>
            )}
          </div>
          {/* Tablet & Desktop Table View */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F8FAFC] dark:bg-[#0E182E] border-b border-[#E2E8F0] dark:border-[#1F3158] text-[#64748B] dark:text-slate-400">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">{bi('Invoice #', 'ইনভয়েস #')}</th>
                  <th className="px-4 py-2.5 font-semibold">{bi('Customer', 'ক্রেতা')}</th>
                  <th className="px-4 py-2.5 font-semibold text-right">{bi('Total', 'মোট')}</th>
                  <th className="px-4 py-2.5 font-semibold text-right">{bi('Due', 'বাকি')}</th>
                  <th className="px-4 py-2.5 font-semibold">{bi('Status', 'অবস্থা')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1F3158]">
                {branchSales.slice(0, 5).map(sale => {
                  const effectiveDue = agreementBySaleId.get(sale.id)?.remainingDue ?? sale.due;
                  return (
                  <tr key={sale.id} className="hover:bg-[#F8FAFC] dark:hover:bg-[#162344]/60 transition-colors">
                    <td className="px-4 py-2.5 font-mono font-semibold text-[#172033] dark:text-white whitespace-nowrap">
                      {sale.invoiceNumber}
                    </td>
                    <td className="px-4 py-2.5 text-[#172033] dark:text-slate-200 truncate max-w-[140px]">
                      {sale.customerName}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-bold text-[#172033] dark:text-white">
                      {formatMoney(sale.total)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-[#F59E0B]">
                      {effectiveDue > 0 ? formatMoney(effectiveDue) : '—'}
                    </td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-[6px] uppercase ${
                          sale.status === 'paid'
                            ? 'bg-emerald-500/15 text-[#10B981]'
                            : sale.status === 'due'
                            ? 'bg-rose-500/15 text-[#F06464]'
                            : sale.status === 'partial'
                            ? 'bg-amber-500/15 text-[#F59E0B]'
                            : 'bg-slate-500/15 text-slate-500'
                        }`}
                      >
                        {statusLabel(sale.status)}
                      </span>
                    </td>
                  </tr>
                  );
                })}
                {branchSales.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-[#64748B] dark:text-slate-400">
                      <div className="flex flex-col items-center gap-2">
                        <Module2DIcon moduleId="invoice" size="empty" />
                        <span>{bi('No sales recorded for this branch yet.', 'এই শাখায় এখনো কোনো বিক্রয় রেকর্ড নেই।')}</span>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Recent Purchases */}
        <div className="adp-card overflow-hidden">
          <div className="p-3.5 sm:p-4 border-b border-[#E2E8F0] dark:border-[#1F3158] flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Module2DIcon moduleId="purchases" size={26} />
              <h3 className="text-xs sm:text-sm font-bold text-[#172033] dark:text-white">{bi('Recent Purchases', 'সাম্প্রতিক ক্রয়')}</h3>
            </div>
            <button
              onClick={() => onNavigate('purchases')}
              {...getPrefetchProps('purchases')}
              className="text-xs font-semibold text-[#4169E1] hover:underline cursor-pointer min-h-[32px] sm:min-h-[36px] flex items-center"
            >
              {bi('View All →', 'সব দেখুন →')}
            </button>
          </div>
          {/* Mobile Card View */}
          <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-[#1F3158]">
            {branchPurchases.slice(0, 5).map(po => (
              <div key={`mob-${po.id}`} className="p-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-[#172033] dark:text-white">
                      {po.invoiceNumber}
                    </span>
                    <span className="text-[10px] capitalize px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#182954] text-[#64748B] dark:text-slate-300 font-semibold">
                      {paymentLabel(po.paymentMethod)}
                    </span>
                  </div>
                  <p className="text-xs text-[#64748B] dark:text-slate-300 truncate mt-0.5">
                    {po.supplierName}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-sm font-bold font-mono-num text-[#172033] dark:text-white">
                    {formatMoney(po.total)}
                  </div>
                  {po.due > 0 && (
                    <div className="text-[11px] font-mono-num font-semibold text-[#F06464]">
                      {bi('Due', 'বাকি')}: {formatMoney(po.due)}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {branchPurchases.length === 0 && (
              <div className="px-4 py-6 text-center text-xs text-[#64748B] dark:text-slate-400">
                {bi('No purchase orders recorded for this branch yet.', 'এই শাখায় এখনো কোনো ক্রয় অর্ডার নেই।')}
              </div>
            )}
          </div>
          {/* Tablet & Desktop Table View */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F8FAFC] dark:bg-[#0E182E] border-b border-[#E2E8F0] dark:border-[#1F3158] text-[#64748B] dark:text-slate-400">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">{bi('PO #', 'ক্রয় #')}</th>
                  <th className="px-4 py-2.5 font-semibold">{bi('Supplier', 'সাপ্লায়ার')}</th>
                  <th className="px-4 py-2.5 font-semibold text-right">{bi('Total', 'মোট')}</th>
                  <th className="px-4 py-2.5 font-semibold text-right">{bi('Due', 'বাকি')}</th>
                  <th className="px-4 py-2.5 font-semibold">{bi('Method', 'মাধ্যম')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1F3158]">
                {branchPurchases.slice(0, 5).map(po => (
                  <tr key={po.id} className="hover:bg-[#F8FAFC] dark:hover:bg-[#162344]/60 transition-colors">
                    <td className="px-4 py-2.5 font-mono font-semibold text-[#172033] dark:text-white whitespace-nowrap">
                      {po.invoiceNumber}
                    </td>
                    <td className="px-4 py-2.5 text-[#172033] dark:text-slate-200 truncate max-w-[140px]">
                      {po.supplierName}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-bold text-[#172033] dark:text-white">
                      {formatMoney(po.total)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-[#F06464]">
                      {po.due > 0 ? formatMoney(po.due) : '—'}
                    </td>
                    <td className="px-4 py-2.5 capitalize text-[#64748B] dark:text-slate-400">
                      {paymentLabel(po.paymentMethod)}
                    </td>
                  </tr>
                ))}
                {branchPurchases.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-[#64748B] dark:text-slate-400">
                      {bi('No purchase orders recorded for this branch yet.', 'এই শাখায় এখনো কোনো ক্রয় অর্ডার নেই।')}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Bottom Operational Row: Top Selling Products, Low Stock Products, Recent Transactions */}
      <div className="grid grid-cols-1 md:grid-cols-2 min-[1200px]:grid-cols-3 gap-3.5 sm:gap-5">
        {/* Top Selling Products */}
        <div className="adp-card p-3.5 sm:p-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-2.5 sm:pb-3 border-b border-[#E2E8F0] dark:border-[#1F3158]">
              <div className="flex items-center gap-2.5">
                <Module2DIcon moduleId="products" size={26} />
                <h3 className="text-xs sm:text-sm font-bold text-[#172033] dark:text-white">{bi('Top Selling Products', 'সর্বাধিক বিক্রিত পণ্য')}</h3>
              </div>
              <button
                onClick={() => onNavigate('products')}
                {...getPrefetchProps('products')}
                className="text-xs font-semibold text-[#6366F1] hover:underline cursor-pointer"
              >
                {bi('Catalog →', 'ক্যাটালগ →')}
              </button>
            </div>
            <div className="divide-y divide-[#E2E8F0] dark:divide-[#1F3158] mt-1">
              {metrics.topSellingProducts.map((item, idx) => (
                <div key={item.productId} className="py-2 sm:py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-5 h-5 rounded-[6px] bg-[#101B35] text-[#D6AD60] font-mono-num text-[10px] font-bold flex items-center justify-center shrink-0">
                      {formatNum(idx + 1)}
                    </span>
                    <div className="min-w-0">
                      <p className="font-semibold text-[#172033] dark:text-white truncate">
                        {item.productName}
                      </p>
                      <p className="text-[10px] text-[#64748B] dark:text-slate-400 font-mono-num">
                        {formatNum(item.quantitySold)} {bi('sold', 'টি বিক্রিত')} {item.sku ? `· ${item.sku}` : ''}
                      </p>
                    </div>
                  </div>
                  <span className="font-mono-num font-bold text-[#10B981] shrink-0">
                    {formatMoney(item.revenue)}
                  </span>
                </div>
              ))}
              {metrics.topSellingProducts.length === 0 && (
                <div className="py-6 sm:py-8 text-center text-xs text-[#64748B] dark:text-slate-400 flex flex-col items-center gap-2">
                  <Module2DIcon moduleId="products" size="empty" />
                  <span>{bi('Top products appear automatically after sales are recorded.', 'বিক্রয় রেকর্ড হলে শীর্ষ পণ্যগুলো স্বয়ংক্রিয়ভাবে এখানে দেখা যাবে।')}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Low Stock Products */}
        <div className="adp-card p-3.5 sm:p-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-2.5 sm:pb-3 border-b border-[#E2E8F0] dark:border-[#1F3158]">
              <div className="flex items-center gap-2.5">
                <Module2DIcon moduleId="reorder" size={26} />
                <h3 className="text-xs sm:text-sm font-bold text-[#172033] dark:text-white">{bi('Low Stock Products', 'কম স্টকের পণ্য')}</h3>
              </div>
              <button
                onClick={() => onNavigate('inventory')}
                {...getPrefetchProps('inventory')}
                className="text-xs font-semibold text-[#7357D9] hover:underline cursor-pointer"
              >
                {bi('Inventory →', 'ইনভেন্টরি →')}
              </button>
            </div>

            <div className="divide-y divide-[#E2E8F0] dark:divide-[#1F3158] mt-1">
              {metrics.criticalStockProducts.slice(0, 6).map(prod => (
                <div key={prod.id} className="py-2 sm:py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold text-[#172033] dark:text-white truncate">{prod.name}</p>
                    <p className="text-[10px] text-[#64748B] dark:text-slate-400">
                      {prod.category} · {bi('Min alert:', 'ন্যূনতম সতর্কতা:')} {formatNum(prod.minStockAlert)} {prod.unit}
                    </p>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-[6px] font-mono-num text-[11px] font-bold shrink-0 ${
                      prod.currentStock <= 0
                        ? 'bg-rose-500/15 text-[#F06464]'
                        : 'bg-amber-500/15 text-[#F59E0B]'
                    }`}
                  >
                    {formatNum(prod.currentStock)} {prod.unit}
                  </span>
                </div>
              ))}
              {metrics.criticalStockProducts.length === 0 && (
                <div className="py-6 sm:py-8 text-center text-xs text-[#64748B] dark:text-slate-400 flex flex-col items-center gap-2">
                  <Module2DIcon moduleId="inventory" size="empty" />
                  <span>{bi('All active products are well stocked above minimum alert levels.', 'সব সক্রিয় পণ্যের স্টক ন্যূনতম সীমার উপরে রয়েছে।')}</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Recent Transactions & Cash/Bank Snapshot */}
        <div className="adp-card p-3.5 sm:p-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-2.5 sm:pb-3 border-b border-[#E2E8F0] dark:border-[#1F3158]">
              <div className="flex items-center gap-2.5">
                <Module2DIcon moduleId="activity-center" size={26} />
                <h3 className="text-xs sm:text-sm font-bold text-[#172033] dark:text-white">{bi('Recent Transactions', 'সাম্প্রতিক লেনদেন')}</h3>
              </div>
              <button
                onClick={() => onNavigate('accounts')}
                {...getPrefetchProps('accounts')}
                className="text-xs font-semibold text-[#087F8C] hover:underline cursor-pointer"
              >
                {bi('Ledger →', 'খাতা →')}
              </button>
            </div>

            <div className="divide-y divide-[#E2E8F0] dark:divide-[#1F3158] mt-1">
              {recentTransactions.slice(0, 5).map(tx => (
                <div key={tx.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-[#172033] dark:text-white truncate">
                        {tx.title}
                      </span>
                      <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded uppercase shrink-0 ${tx.badgeClass}`}>
                        {tx.badge}
                      </span>
                    </div>
                    <p className="text-[10px] text-[#64748B] dark:text-slate-400 truncate">
                      {tx.subtitle} · {fmtDate(tx.date)}
                    </p>
                  </div>
                  <span
                    className={`font-mono-num font-bold shrink-0 ${
                      tx.direction === 'in' ? 'text-[#10B981]' : 'text-[#F06464]'
                    }`}
                  >
                    {tx.direction === 'in' ? '+' : '-'}{formatMoney(tx.amount)}
                  </span>
                </div>
              ))}
              {recentTransactions.length === 0 && (
                <div className="py-6 sm:py-8 text-center text-xs text-[#64748B] dark:text-slate-400 flex flex-col items-center gap-2">
                  <Module2DIcon moduleId="activity-center" size="empty" />
                  <span>{bi('No financial transactions recorded yet.', 'এখনো কোনো আর্থিক লেনদেন রেকর্ড করা হয়নি।')}</span>
                </div>
              )}
            </div>
          </div>

          <div className="pt-2.5 sm:pt-3 border-t border-[#E2E8F0] dark:border-[#1F3158] mt-2.5 sm:mt-3">
            <div className="flex items-center justify-between text-xs font-bold text-[#172033] dark:text-white">
              <span>{bi(`Liquid Cash & Bank (${metrics.accountCount})`, `নগদ ও ব্যাংক স্থিতি (${formatNum(metrics.accountCount)})`)}</span>
              <span className="font-mono-num text-[#10B981] text-sm">
                {formatMoney(metrics.totalAccountBalance)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Branch Performance Table */}
      <div className="adp-card overflow-hidden">
        <div className="p-3.5 sm:p-4 border-b border-[#E2E8F0] dark:border-[#1F3158] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Module2DIcon moduleId="branches" size={30} />
            <div>
              <h3 className="text-xs sm:text-sm font-bold text-[#172033] dark:text-white">{bi('Branch Performance', 'শাখার কার্যকারিতা')}</h3>
              <p className="text-[10.5px] sm:text-[11px] text-[#64748B] dark:text-slate-400">
                {bi('Revenue, order volume, and payables across configured outlets', 'সকল শাখার বিক্রয়, অর্ডার সংখ্যা ও বকেয়ার হিসাব')}
              </p>
            </div>
          </div>
          <button
            onClick={() => onNavigate('branches')}
            {...getPrefetchProps('branches')}
            className="text-xs font-semibold text-[#087F8C] hover:underline cursor-pointer"
          >
            {bi('Manage Branches →', 'শাখা পরিচালনা →')}
          </button>
        </div>

        {/* Mobile Card View for Branch Performance */}
        <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-[#1F3158]">
          {metrics.branchPerformance.map(b => (
            <div key={`mob-${b.branchId}`} className="p-3 space-y-2 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap font-bold text-[#172033] dark:text-white">
                    <span>{b.branchName}</span>
                    {b.isMain && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#D6AD60]/20 text-[#9A7222] dark:text-[#D6AD60]">
                        {bi('Main', 'প্রধান')}
                      </span>
                    )}
                    {b.branchId === effectiveBranchId && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#087F8C]/15 text-[#087F8C] dark:text-[#5EEAD4]">
                        {bi('Active', 'সক্রিয়')}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#64748B] dark:text-slate-400 mt-0.5">
                    {b.location || bi('Main outlet', 'প্রধান শাখা')} · {formatNum(b.salesCount)} {bi(b.salesCount === 1 ? 'order' : 'orders', 'টি অর্ডার')}
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1.5 border-t border-[#E2E8F0]/70 dark:border-[#1F3158]/70">
                <div>
                  <span className="block text-[10px] text-[#64748B] dark:text-slate-400">{bi('Sales', 'বিক্রয়')}</span>
                  <span className="font-mono-num font-bold text-[#10B981]">{formatMoney(b.salesTotal)}</span>
                </div>
                <div>
                  <span className="block text-[10px] text-[#64748B] dark:text-slate-400">{bi('Purchases', 'ক্রয়')}</span>
                  <span className="font-mono-num font-semibold text-[#4169E1]">{formatMoney(b.purchaseTotal)}</span>
                </div>
                <div className="text-right">
                  <span className="block text-[10px] text-[#64748B] dark:text-slate-400">{bi('Due', 'বাকি')}</span>
                  <span className="font-mono-num font-semibold text-[#F59E0B]">{formatMoney(b.dueTotal)}</span>
                </div>
              </div>
            </div>
          ))}
          {metrics.branchPerformance.length === 0 && (
            <div className="px-4 py-6 text-center text-xs text-[#64748B] dark:text-slate-400">
              {bi('No branches configured yet.', 'এখনো কোনো শাখা যোগ করা হয়নি।')}
            </div>
          )}
        </div>

        {/* Tablet & Desktop Table for Branch Performance */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F8FAFC] dark:bg-[#0E182E] border-b border-[#E2E8F0] dark:border-[#1F3158] text-[#64748B] dark:text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-semibold">{bi('Branch', 'শাখা')}</th>
                <th className="px-4 py-2.5 font-semibold">{bi('Location', 'অবস্থান')}</th>
                <th className="px-4 py-2.5 font-semibold text-right">{bi('Orders', 'অর্ডার')}</th>
                <th className="px-4 py-2.5 font-semibold text-right">{bi('Total Sales', 'মোট বিক্রয়')}</th>
                <th className="px-4 py-2.5 font-semibold text-right">{bi('Total Purchases', 'মোট ক্রয়')}</th>
                <th className="px-4 py-2.5 font-semibold text-right">{bi('Outstanding Due', 'বকেয়া পাওনা')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1F3158]">
              {metrics.branchPerformance.map(b => (
                <tr key={b.branchId} className="hover:bg-[#F8FAFC] dark:hover:bg-[#162344]/60 transition-colors">
                  <td className="px-4 py-3 font-semibold text-[#172033] dark:text-white">
                    <div className="flex items-center gap-2">
                      <span>{b.branchName}</span>
                      {b.isMain && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#D6AD60]/20 text-[#9A7222] dark:text-[#D6AD60]">
                          {bi('Main', 'প্রধান')}
                        </span>
                      )}
                      {b.branchId === effectiveBranchId && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#087F8C]/15 text-[#087F8C] dark:text-[#5EEAD4]">
                          {bi('Active', 'সক্রিয়')}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-[#64748B] dark:text-slate-400">{b.location || '—'}</td>
                  <td className="px-4 py-3 text-right font-mono-num text-[#172033] dark:text-slate-200">
                    {formatNum(b.salesCount)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num font-bold text-[#10B981]">
                    {formatMoney(b.salesTotal)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num font-semibold text-[#4169E1]">
                    {formatMoney(b.purchaseTotal)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num text-[#F59E0B]">
                    {formatMoney(b.dueTotal)}
                  </td>
                </tr>
              ))}
              {metrics.branchPerformance.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-[#64748B] dark:text-slate-400">
                    {bi('No branches configured yet.', 'এখনো কোনো শাখা যোগ করা হয়নি।')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
});

interface AnalyticsBarChartCardProps {
  title: string;
  subtitle: string;
  accentColor: string;
  secondaryColor: string;
  hasData: boolean;
  emptyLabel: string;
  series: DailyAnalyticsPoint[];
  maxValue: number;
  hoveredIdx: number | null;
  onHover: (idx: number | null) => void;
  getValue: (d: DailyAnalyticsPoint) => number;
  formatVal: (v: number) => string;
  getDetail: (d: DailyAnalyticsPoint) => string;
  peakLabel: string;
}

const AnalyticsBarChartCard: React.FC<AnalyticsBarChartCardProps> = ({
  title,
  subtitle,
  accentColor,
  hasData,
  emptyLabel,
  series,
  maxValue,
  hoveredIdx,
  onHover,
  getValue,
  formatVal,
  getDetail,
  peakLabel,
}) => {
  const totalInSeries = series.reduce((s, d) => s + getValue(d), 0);

  return (
    <div className="min-w-0 rounded-[12px] p-3 sm:p-4 bg-[#F8FAFC] dark:bg-[#0E182E] border border-[#E2E8F0] dark:border-[#1F3158] flex flex-col justify-between">
      <div className="flex items-start justify-between gap-2 mb-2.5 sm:mb-3">
        <div>
          <h3 className="text-xs font-bold text-[#172033] dark:text-white">{title}</h3>
          <p className="text-[11px] text-[#64748B] dark:text-slate-400">{subtitle}</p>
        </div>
        <span className="font-mono-num text-xs font-bold shrink-0" style={{ color: accentColor }}>
          {formatVal(totalInSeries)}
        </span>
      </div>

      {!hasData ? (
        <div className="h-32 sm:h-40 flex items-center justify-center text-center text-xs text-[#64748B] dark:text-slate-400 border border-dashed border-[#E2E8F0] dark:border-[#1F3158] rounded-[10px] px-4">
          <span>{emptyLabel}</span>
        </div>
      ) : (
        <div>
          <div className="h-28 sm:h-36 flex items-end gap-1 pt-2">
            {series.map((pt, idx) => {
              const val = getValue(pt);
              const pct = Math.round((val / maxValue) * 100);
              const isHovered = hoveredIdx === idx;
              return (
                <div
                  key={pt.dateKey}
                  onMouseEnter={() => onHover(idx)}
                  onMouseLeave={() => onHover(null)}
                  className="flex-1 h-full flex items-end justify-center cursor-pointer"
                  title={`${pt.label}: ${formatVal(val)} (${getDetail(pt)})`}
                >
                  <div
                    style={{
                      height: `${Math.max(val > 0 ? 7 : 3, pct)}%`,
                      backgroundColor: accentColor,
                      opacity: isHovered ? 1 : val > 0 ? 0.82 : 0.16,
                    }}
                    className="w-full rounded-t-[4px] transition-all duration-150"
                  />
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[10px] text-[#64748B] dark:text-slate-400 mt-2 font-mono-num">
            <span>{series[0]?.label}</span>
            <span>
              {hoveredIdx !== null && series[hoveredIdx]
                ? `${series[hoveredIdx].label}: ${formatVal(getValue(series[hoveredIdx]))}`
                : `${peakLabel}: ${formatVal(Math.max(...series.map(getValue)))}`}
            </span>
            <span>{series[series.length - 1]?.label}</span>
          </div>
        </div>
      )}
    </div>
  );
};
