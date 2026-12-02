import React, { useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { resolveBusinessProfile } from '../../config/appIdentity';
import { formatCurrency, formatDate } from '../../utils/formatters';
import { getShopLogo } from '../../utils/printEngine';
import {
  computeDashboardMetrics,
  computeInstallmentDashboardStats,
  DailyAnalyticsPoint,
  DashboardTimeRange,
} from '../../utils/dashboardMetrics';
import {
  computeDashboardDueSummary,
  getLocalIsoDate,
} from '../../utils/dueManagementUtils';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import {
  TrendingUp,
  ShoppingBag,
  AlertTriangle,
  Users,
  Wallet,
  Boxes,
  ArrowUpRight,
  ArrowDownRight,
  ShoppingCart,
  Receipt,
  Calculator,
  Store,
  BarChart3,
  Building2,
  PackageCheck,
  ArrowRightLeft,
  Flame,
  CalendarClock,
} from 'lucide-react';

interface DashboardViewProps {
  onNavigate: (tab: string) => void;
}

const RANGE_OPTIONS: { id: DashboardTimeRange; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: '7d', label: '7 Days' },
  { id: '30d', label: '30 Days' },
  { id: 'all', label: 'All Time' },
];

export const DashboardView: React.FC<DashboardViewProps> = ({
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
    activeBranchId,
    currentUserRole,
    hasPermission,
    installmentAgreements,
    installmentPayments,
  } = useApp();

  const [timeRange, setTimeRange] = useState<DashboardTimeRange>('today');
  const [chartDays, setChartDays] = useState<7 | 14 | 30>(14);
  const [hoveredChartIdx, setHoveredChartIdx] = useState<number | null>(null);

  const canViewProfit = hasPermission('profit_loss_reports', 'view');
  const isStaffMasked = !canViewProfit || currentUserRole === 'salesman' || currentUserRole === 'cashier';
  const lang = settings.language;
  const activeBranch = branches.find(b => b.id === activeBranchId) || branches[0];
  const biz = resolveBusinessProfile(settings, activeBranch);
  const shopLogo = getShopLogo(settings);
  const isEasyMode = settings.uiMode === 'easy';

  const metrics = useMemo(
    () =>
      computeDashboardMetrics({
        sales,
        purchases,
        expenses,
        products,
        customers,
        suppliers,
        accounts,
        branches,
        range: timeRange,
        chartDays,
      }),
    [sales, purchases, expenses, products, customers, suppliers, accounts, branches, timeRange, chartDays]
  );

  const dueAlertMetrics = useMemo(
    () =>
      computeDashboardDueSummary({
        sales,
        installmentAgreements,
        customers,
        todayIso: getLocalIsoDate(),
      }),
    [sales, installmentAgreements, customers]
  );

  const installmentKpis = useMemo(
    () =>
      computeInstallmentDashboardStats({
        agreements: installmentAgreements,
        payments: installmentPayments,
        range: timeRange,
      }),
    [installmentAgreements, installmentPayments, timeRange]
  );

  // Unified recent transactions strictly from real sales, purchases, expenses, and account transactions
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

    if (accountTransactions.length > 0) {
      accountTransactions.slice(0, 8).forEach(tx => {
        const isIn =
          tx.type === 'sale_payment' ||
          tx.type === 'customer_payment' ||
          tx.type === 'transfer_in';
        items.push({
          id: tx.id,
          date: tx.date,
          title: tx.accountName || 'Account Entry',
          subtitle: tx.note || tx.type.replace(/_/g, ' '),
          amount: Math.abs(tx.amount),
          direction: isIn ? 'in' : 'out',
          badge: tx.type.replace(/_/g, ' '),
          badgeClass: isIn
            ? 'bg-emerald-50 text-[#10B981] dark:bg-emerald-950/50'
            : 'bg-rose-50 text-[#F06464] dark:bg-rose-950/50',
        });
      });
    } else {
      sales.slice(0, 4).forEach(s => {
        items.push({
          id: `s-${s.id}`,
          date: s.date,
          title: `Sale ${s.invoiceNumber}`,
          subtitle: s.customerName,
          amount: s.paid || s.total,
          direction: 'in',
          badge: 'Sale',
          badgeClass: 'bg-emerald-50 text-[#10B981] dark:bg-emerald-950/50',
        });
      });
      purchases.slice(0, 3).forEach(p => {
        items.push({
          id: `p-${p.id}`,
          date: p.date,
          title: `PO ${p.invoiceNumber}`,
          subtitle: p.supplierName,
          amount: p.paid || p.total,
          direction: 'out',
          badge: 'Purchase',
          badgeClass: 'bg-blue-50 text-[#4169E1] dark:bg-blue-950/50',
        });
      });
      expenses.slice(0, 3).forEach(e => {
        items.push({
          id: `e-${e.id}`,
          date: e.date,
          title: e.category,
          subtitle: e.paidTo || e.note || e.paymentMethod,
          amount: e.amount,
          direction: 'out',
          badge: 'Expense',
          badgeClass: 'bg-rose-50 text-[#F06464] dark:bg-rose-950/50',
        });
      });
    }

    return items
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
      .slice(0, 7);
  }, [accountTransactions, sales, purchases, expenses]);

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

  const rangeLabel = RANGE_OPTIONS.find(r => r.id === timeRange)?.label || 'Today';

  return (
    <div className="space-y-6">
      {/* Top Executive Store Identity Header */}
      <div
        data-testid="dashboard-store-header"
        className="adp-card p-5 md:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
      >
        <div className="flex items-start sm:items-center gap-4 min-w-0">
          {shopLogo ? (
            <div className="w-14 h-14 sm:w-16 sm:h-16 rounded-[14px] border border-[#E2E8F0] dark:border-[#243B70] bg-[#F5F7FC] dark:bg-[#0D1736] flex items-center justify-center overflow-hidden shrink-0 shadow-xs">
              <img src={shopLogo} alt={biz.shopName} className="max-w-full max-h-full object-contain p-1.5" />
            </div>
          ) : (
            <Module2DIcon moduleId="store-info" size={52} className="rounded-[14px] shadow-xs" />
          )}

          <div className="min-w-0 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-xl sm:text-2xl font-extrabold text-[#172033] dark:text-white tracking-tight">
                {biz.shopName}
              </h1>
              {biz.branchName && (
                <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-2.5 py-0.5 rounded-[8px]">
                  {biz.branchName}
                </span>
              )}
              {isEasyMode && (
                <span className="text-[11px] font-semibold text-[#D97706] dark:text-[#FBBF24] bg-amber-500/10 border border-amber-500/25 px-2.5 py-0.5 rounded-[8px]">
                  Easy Mode
                </span>
              )}
            </div>

            {biz.tagline && (
              <p className="text-xs font-medium text-[#475569] dark:text-slate-300">
                {biz.tagline}
              </p>
            )}

            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#64748B] dark:text-slate-300">
              {biz.address && (
                <span className="inline-flex items-start gap-1.5 leading-snug">
                  <Building2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                  <span>{biz.address}</span>
                </span>
              )}
              {biz.mobile && (
                <span className="inline-flex items-center gap-1.5 font-mono-num font-semibold text-[#172033] dark:text-slate-200 whitespace-nowrap">
                  <Store className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>{biz.mobile}</span>
                </span>
              )}
              {biz.vatRegistrationNo && (
                <span className="font-mono text-[11px] text-[#64748B] dark:text-slate-400 whitespace-nowrap">
                  BIN: {biz.vatRegistrationNo}
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Period Filter Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
            Executive KPIs ({rangeLabel})
          </span>
        </div>
        <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-[10px] bg-white dark:bg-[#101B35] border border-[#E2E8F0] dark:border-[#1F3158] shadow-2xs">
          {RANGE_OPTIONS.map(opt => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setTimeRange(opt.id)}
              title={`Show KPIs for ${opt.label}`}
              className={`px-3 py-1.5 min-h-[36px] rounded-[8px] text-xs font-semibold active:scale-95 transition-all cursor-pointer border ${
                timeRange === opt.id
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                  : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 hover:text-emerald-700 dark:hover:text-emerald-300'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* 6 GRADIENT KPI CARDS (Mobile: 2-col, Tablet: 3-col, Desktop 1200px+: 6-col) */}
      <div className="grid grid-cols-2 md:grid-cols-3 min-[1200px]:grid-cols-6 gap-2.5 sm:gap-3.5">
        {/* 1. Total Sales (Emerald) */}
        <button
          type="button"
          onClick={() => onNavigate('sales')}
          className="group min-w-0 text-left rounded-[14px] p-4 text-white bg-[#10B981] bg-gradient-to-br from-[#10B981] to-[#059669] shadow-md shadow-[#10B981]/20 hover:translate-y-[-2px] transition-all cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#ECFDF5]">
              Total Sales
            </span>
            <Module2DIcon moduleId="invoice" size={34} variant="glass" />
          </div>
          <div className="mt-2 text-xl font-bold font-mono-num tracking-tight">
            {formatCurrency(metrics.salesTotal, lang)}
          </div>
          <div className="mt-1.5 text-[11px] text-[#ECFDF5] font-medium">
            {metrics.salesCount} {metrics.salesCount === 1 ? 'invoice' : 'invoices'} · {rangeLabel}
          </div>
        </button>

        {/* 2. Total Purchases (Royal Blue) */}
        <button
          type="button"
          onClick={() => onNavigate('purchases')}
          className="group min-w-0 text-left rounded-[14px] p-4 text-white bg-[#4169E1] bg-gradient-to-br from-[#4169E1] to-[#284BC2] shadow-md shadow-[#4169E1]/20 hover:translate-y-[-2px] transition-all cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#EFF6FF]">
              Total Purchases
            </span>
            <Module2DIcon moduleId="purchases" size={34} variant="glass" />
          </div>
          <div className="mt-2 text-xl font-bold font-mono-num tracking-tight">
            {formatCurrency(metrics.purchasesTotal, lang)}
          </div>
          <div className="mt-1.5 text-[11px] text-[#EFF6FF] font-medium">
            {metrics.purchasesCount} PO{metrics.purchasesCount === 1 ? '' : 's'} · {rangeLabel}
          </div>
        </button>

        {/* 3. Total Profit (Teal) */}
        <button
          type="button"
          onClick={() => onNavigate('reports')}
          className="group min-w-0 text-left rounded-[14px] p-4 text-white bg-[#087F8C] bg-gradient-to-br from-[#087F8C] to-[#055B65] shadow-md shadow-[#087F8C]/20 hover:translate-y-[-2px] transition-all cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#F0FDFA]">
              Total Profit
            </span>
            <Module2DIcon moduleId="reports" size={34} variant="glass" />
          </div>
          <div className="mt-2 text-xl font-bold font-mono-num tracking-tight">
            {isStaffMasked ? '•••' : formatCurrency(metrics.netProfit, lang)}
          </div>
          <div className="mt-1.5 text-[11px] text-[#F0FDFA] font-medium">
            {isStaffMasked ? 'Restricted access' : `Gross: ${formatCurrency(metrics.grossProfit, lang)}`}
          </div>
        </button>

        {/* 4. Total Expenses (Coral) */}
        <button
          type="button"
          onClick={() => onNavigate('accounts')}
          className="group min-w-0 text-left rounded-[14px] p-4 text-white bg-[#E24E4E] bg-gradient-to-br from-[#F06464] to-[#D44444] shadow-md shadow-[#F06464]/20 hover:translate-y-[-2px] transition-all cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#FFF1F2]">
              Total Expenses
            </span>
            <Module2DIcon moduleId="accounts" size={34} variant="glass" />
          </div>
          <div className="mt-2 text-xl font-bold font-mono-num tracking-tight">
            {formatCurrency(metrics.expensesTotal, lang)}
          </div>
          <div className="mt-1.5 text-[11px] text-[#FFF1F2] font-medium">
            {metrics.expensesCount} entries · {rangeLabel}
          </div>
        </button>

        {/* 5. Total Due (Amber) */}
        <button
          type="button"
          onClick={() => onNavigate('customers')}
          className="group min-w-0 text-left rounded-[14px] p-4 text-white bg-[#D97706] bg-gradient-to-br from-[#F59E0B] to-[#D97706] shadow-md shadow-[#F59E0B]/20 hover:translate-y-[-2px] transition-all cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#FFFBEB]">
              Total Due
            </span>
            <Module2DIcon moduleId="due-management" size={34} variant="glass" />
          </div>
          <div className="mt-2 text-xl font-bold font-mono-num tracking-tight">
            {formatCurrency(metrics.totalCustomerDue, lang)}
          </div>
          <div className="mt-1.5 text-[11px] text-[#FFFBEB] font-medium truncate">
            {metrics.dueCustomersCount} due · Payable {formatCurrency(metrics.totalSupplierDue, lang)}
          </div>
        </button>

        {/* 6. Total Stock Value (Royal Purple) */}
        <button
          type="button"
          onClick={() => onNavigate('inventory')}
          className="group min-w-0 text-left rounded-[14px] p-4 text-white bg-[#7357D9] bg-gradient-to-br from-[#7357D9] to-[#563AB8] shadow-md shadow-[#7357D9]/20 hover:translate-y-[-2px] transition-all cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#FAF5FF]">
              Stock Value
            </span>
            <Module2DIcon moduleId="inventory" size={34} variant="glass" />
          </div>
          <div className="mt-2 text-xl font-bold font-mono-num tracking-tight">
            {formatCurrency(metrics.totalStockValue, lang)}
          </div>
          <div className="mt-1.5 text-[11px] text-[#FAF5FF] font-medium truncate">
            {metrics.totalStockUnits} pcs · Retail {formatCurrency(metrics.totalRetailStockValue, lang)}
          </div>
        </button>
      </div>

      {/* Installment Sales Financial KPIs */}
      <div
        data-testid="dashboard-installment-kpis"
        className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-3.5"
      >
        <button
          type="button"
          onClick={() => onNavigate('installments')}
          className="adp-card p-4 text-left hover:border-emerald-400 dark:hover:border-emerald-600 transition-all cursor-pointer flex items-center justify-between gap-3"
        >
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
              Total Installment Sales ({rangeLabel})
            </div>
            <div className="mt-1 text-lg sm:text-xl font-extrabold font-mono-num text-[#172033] dark:text-white">
              {formatCurrency(installmentKpis.installmentSalesTotal, lang)}
            </div>
            <div className="mt-0.5 text-[11px] text-[#64748B] dark:text-slate-400">
              {installmentKpis.installmentAgreementCount} agreement{installmentKpis.installmentAgreementCount === 1 ? '' : 's'} · {rangeLabel}
            </div>
          </div>
          <Module2DIcon moduleId="installments" size={38} />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('installments')}
          className="adp-card p-4 text-left hover:border-emerald-400 dark:hover:border-emerald-600 transition-all cursor-pointer flex items-center justify-between gap-3"
        >
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
              Total Installment Collected ({rangeLabel})
            </div>
            <div className="mt-1 text-lg sm:text-xl font-extrabold font-mono-num text-emerald-700 dark:text-emerald-300">
              {formatCurrency(installmentKpis.installmentCollectedTotal, lang)}
            </div>
            <div className="mt-0.5 text-[11px] text-[#64748B] dark:text-slate-400">
              Down payments + EMI collections
            </div>
          </div>
          <Module2DIcon moduleId="accounts" size={38} />
        </button>

        <button
          type="button"
          onClick={() => onNavigate('installments')}
          className="adp-card p-4 text-left hover:border-amber-400 dark:hover:border-amber-500 transition-all cursor-pointer flex items-center justify-between gap-3"
        >
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
              Remaining Installment Balance
            </div>
            <div className="mt-1 text-lg sm:text-xl font-extrabold font-mono-num text-amber-700 dark:text-amber-300">
              {formatCurrency(installmentKpis.remainingInstallmentBalance, lang)}
            </div>
            <div className="mt-0.5 text-[11px] text-[#64748B] dark:text-slate-400">
              {installmentKpis.activeAgreementsCount} active plan{installmentKpis.activeAgreementsCount === 1 ? '' : 's'} open
            </div>
          </div>
          <Module2DIcon moduleId="due-management" size={38} />
        </button>
      </div>

      {/* Critical Alerts (Loss-Making Pricing & Stock Alerts) */}
      {(metrics.lossMakingProducts.length > 0 ||
        metrics.lowStockProducts.length > 0 ||
        metrics.outOfStockProducts.length > 0) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {metrics.lossMakingProducts.length > 0 && (
            <div className="adp-card p-4 bg-rose-50/90 dark:bg-rose-950/30 border-rose-300 dark:border-rose-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <Module2DIcon moduleId="pricing-calculator" size={34} />
                <div>
                  <h4 className="text-sm font-bold text-rose-950 dark:text-rose-100">
                    Loss-Making Pricing Alert · {metrics.lossMakingProducts.length} Product{metrics.lossMakingProducts.length === 1 ? '' : 's'}
                  </h4>
                  <p className="text-xs text-rose-800 dark:text-rose-200/80 mt-0.5">
                    Priced below total unit break-even cost. Review fair selling price now.
                  </p>
                </div>
              </div>
              <button
                onClick={() => onNavigate('pricing-calculator')}
                className="px-3.5 py-1.5 text-xs font-bold text-white bg-[#F06464] hover:brightness-110 rounded-[10px] self-start sm:self-auto transition-all whitespace-nowrap cursor-pointer"
              >
                Open Price Calculator
              </button>
            </div>
          )}

          {(metrics.lowStockProducts.length > 0 || metrics.outOfStockProducts.length > 0) && (
            <div className="adp-card p-4 bg-amber-50/90 dark:bg-amber-950/25 border-amber-300 dark:border-amber-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <Module2DIcon moduleId="reorder" size={34} />
                <div>
                  <h4 className="text-sm font-bold text-amber-950 dark:text-amber-100">
                    Inventory Stock Alert
                  </h4>
                  <p className="text-xs text-amber-800 dark:text-amber-200/80 mt-0.5">
                    {metrics.lowStockProducts.length} items low in stock · {metrics.outOfStockProducts.length} items out of stock.
                  </p>
                </div>
              </div>
              <button
                onClick={() => onNavigate('reorder')}
                className="px-3.5 py-1.5 text-xs font-bold text-amber-950 dark:text-amber-100 bg-amber-200/70 dark:bg-amber-900/50 hover:bg-amber-300/70 rounded-[10px] border border-amber-400/40 self-start sm:self-auto transition-all whitespace-nowrap cursor-pointer"
              >
                Smart Reorder
              </button>
            </div>
          )}
        </div>
      )}

      {/* Customer Due Date & Overdue Receivable Alerts */}
      {(dueAlertMetrics.overdueCount > 0 || dueAlertMetrics.todayCount > 0 || dueAlertMetrics.totalReceivable > 0) && (
        <div
          className={`adp-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            dueAlertMetrics.overdueCount > 0
              ? 'bg-rose-50/85 dark:bg-rose-950/30 border-rose-300 dark:border-rose-800/60'
              : 'bg-sky-50/80 dark:bg-sky-950/25 border-sky-200 dark:border-sky-800/50'
          }`}
        >
          <div className="flex items-start gap-3">
            <Module2DIcon moduleId="due-management" size={34} />
            <div>
              <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
                <span>Due Date &amp; Receivable Alerts</span>
                {dueAlertMetrics.overdueCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-600 text-white">
                    {dueAlertMetrics.overdueCount} Overdue
                  </span>
                )}
                {dueAlertMetrics.todayCount > 0 && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500 text-white">
                    {dueAlertMetrics.todayCount} Today Due
                  </span>
                )}
              </h4>
              <p className="text-xs text-slate-700 dark:text-slate-300 mt-0.5">
                Overdue: <strong className="font-mono-num text-rose-700 dark:text-rose-300">{formatCurrency(dueAlertMetrics.totalOverdue, lang)}</strong>
                {' · '}Today&apos;s Due: <strong className="font-mono-num text-amber-800 dark:text-amber-300">{formatCurrency(dueAlertMetrics.todaysDue, lang)}</strong>
                {' · '}Total Scheduled Receivable: <strong className="font-mono-num">{formatCurrency(dueAlertMetrics.totalReceivable, lang)}</strong>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('customers')}
            className="px-3.5 py-1.5 text-xs font-bold text-white bg-[#101B3F] hover:brightness-110 rounded-[10px] self-start sm:self-auto transition-all whitespace-nowrap cursor-pointer"
          >
            Open Due Management
          </button>
        </div>
      )}

      {/* 3 REAL-DATA ANALYTICS CHARTS */}
      <div className="adp-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Module2DIcon moduleId="reports" size={32} />
            <div>
              <h2 className="text-sm font-bold text-[#172033] dark:text-white">
                Financial &amp; Operations Analytics
              </h2>
              <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                Real-time daily trends calculated from your recorded sales, purchases, and expenses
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
                {days}D
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 min-[1200px]:grid-cols-3 gap-4 sm:gap-5 pt-1">
          {/* Chart 1: Sales Analytics */}
          <AnalyticsBarChartCard
            title="Sales Analytics"
            subtitle={`Last ${chartDays} days revenue`}
            accentColor="#10B981"
            secondaryColor="#059669"
            hasData={hasSalesSeriesData}
            emptyLabel="No sales recorded in this period yet"
            series={metrics.dailySeries}
            maxValue={maxSalesChartVal}
            hoveredIdx={hoveredChartIdx}
            onHover={setHoveredChartIdx}
            getValue={d => d.salesAmount}
            formatVal={v => formatCurrency(v, lang)}
            getDetail={d => `${d.salesCount} order${d.salesCount === 1 ? '' : 's'}`}
          />

          {/* Chart 2: Purchase Analytics */}
          <AnalyticsBarChartCard
            title="Purchase Analytics"
            subtitle={`Last ${chartDays} days procurement`}
            accentColor="#4169E1"
            secondaryColor="#284BC2"
            hasData={hasPurchaseSeriesData}
            emptyLabel="No purchase orders in this period yet"
            series={metrics.dailySeries}
            maxValue={maxPurchaseChartVal}
            hoveredIdx={hoveredChartIdx}
            onHover={setHoveredChartIdx}
            getValue={d => d.purchaseAmount}
            formatVal={v => formatCurrency(v, lang)}
            getDetail={d => `${d.purchaseCount} PO${d.purchaseCount === 1 ? '' : 's'}`}
          />

          {/* Chart 3: Profit & Loss Chart */}
          <div className="min-w-0 rounded-[12px] p-4 bg-[#F8FAFC] dark:bg-[#0E182E] border border-[#E2E8F0] dark:border-[#1F3158] flex flex-col justify-between">
            <div className="flex items-start justify-between gap-2 mb-3">
              <div>
                <h3 className="text-xs font-bold text-[#172033] dark:text-white">
                  Profit &amp; Loss Overview
                </h3>
                <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                  Revenue vs Cost + Expenses
                </p>
              </div>
              <div className="flex items-center gap-2 text-[10px] font-semibold">
                <span className="inline-flex items-center gap-1 text-[#10B981]">
                  <span className="w-2 h-2 rounded-full bg-[#10B981]" />
                  Rev
                </span>
                <span className="inline-flex items-center gap-1 text-[#F06464]">
                  <span className="w-2 h-2 rounded-full bg-[#F06464]" />
                  Cost
                </span>
              </div>
            </div>

            {isStaffMasked ? (
              <div className="h-40 flex flex-col items-center justify-center text-center text-xs text-[#64748B] dark:text-slate-400 border border-dashed border-[#E2E8F0] dark:border-[#1F3158] rounded-[10px]">
                <span>Profit &amp; Loss chart hidden for current role</span>
              </div>
            ) : !hasPLSeriesData ? (
              <div className="h-40 flex flex-col items-center justify-center text-center text-xs text-[#64748B] dark:text-slate-400 border border-dashed border-[#E2E8F0] dark:border-[#1F3158] rounded-[10px] px-4">
                <span>No revenue or expense activity in this period yet</span>
              </div>
            ) : (
              <div>
                <div className="h-36 flex items-end gap-1 pt-2">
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
                        title={`${pt.label} | Rev: ${formatCurrency(pt.salesAmount, lang)} | Cost+Exp: ${formatCurrency(costTotal, lang)} | Net: ${formatCurrency(pt.netProfit, lang)}`}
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
                      ? `${metrics.dailySeries[hoveredChartIdx].label}: Net ${formatCurrency(
                          metrics.dailySeries[hoveredChartIdx].netProfit,
                          lang
                        )}`
                      : `Avg Net: ${formatCurrency(
                          metrics.dailySeries.reduce((s, d) => s + d.netProfit, 0) /
                            Math.max(1, metrics.dailySeries.length),
                          lang
                        )}/day`}
                  </span>
                  <span>{metrics.dailySeries[metrics.dailySeries.length - 1]?.label}</span>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Operational Grid: Recent Sales & Recent Purchases */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-5">
        {/* Recent Sales */}
        <div className="adp-card overflow-hidden">
          <div className="p-4 border-b border-[#E2E8F0] dark:border-[#1F3158] flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Module2DIcon moduleId="invoice" size={28} />
              <h3 className="text-sm font-bold text-[#172033] dark:text-white">Recent Sales</h3>
            </div>
            <button
              onClick={() => onNavigate('sales')}
              className="text-xs font-semibold text-[#10B981] hover:underline cursor-pointer min-h-[36px] flex items-center"
            >
              View All →
            </button>
          </div>
          {/* Mobile Card View */}
          <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-[#1F3158]">
            {sales.slice(0, 5).map(sale => (
              <div key={`mob-${sale.id}`} className="p-3.5 flex items-center justify-between gap-3">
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
                      {sale.status}
                    </span>
                  </div>
                  <p className="text-xs text-[#64748B] dark:text-slate-300 truncate mt-0.5">
                    {sale.customerName}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-sm font-bold font-mono-num text-[#172033] dark:text-white">
                    {formatCurrency(sale.total, lang)}
                  </div>
                  {sale.due > 0 && (
                    <div className="text-[11px] font-mono-num font-semibold text-[#F59E0B]">
                      Due: {formatCurrency(sale.due, lang)}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {sales.length === 0 && (
              <div className="px-4 py-8 text-center text-xs text-[#64748B] dark:text-slate-400 flex flex-col items-center gap-2">
                <Module2DIcon moduleId="invoice" size="empty" />
                <span>No sales recorded yet. Create your first invoice from POS.</span>
              </div>
            )}
          </div>
          {/* Tablet & Desktop Table View */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F8FAFC] dark:bg-[#0E182E] border-b border-[#E2E8F0] dark:border-[#1F3158] text-[#64748B] dark:text-slate-400">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Invoice #</th>
                  <th className="px-4 py-2.5 font-semibold">Customer</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Total</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Due</th>
                  <th className="px-4 py-2.5 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1F3158]">
                {sales.slice(0, 5).map(sale => (
                  <tr key={sale.id} className="hover:bg-[#F8FAFC] dark:hover:bg-[#162344]/60 transition-colors">
                    <td className="px-4 py-2.5 font-mono font-semibold text-[#172033] dark:text-white whitespace-nowrap">
                      {sale.invoiceNumber}
                    </td>
                    <td className="px-4 py-2.5 text-[#172033] dark:text-slate-200 truncate max-w-[140px]">
                      {sale.customerName}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-bold text-[#172033] dark:text-white">
                      {formatCurrency(sale.total, lang)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-[#F59E0B]">
                      {sale.due > 0 ? formatCurrency(sale.due, lang) : '—'}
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
                        {sale.status}
                      </span>
                    </td>
                  </tr>
                ))}
                {sales.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-[#64748B] dark:text-slate-400">
                      <div className="flex flex-col items-center gap-2">
                        <Module2DIcon moduleId="invoice" size="empty" />
                        <span>No sales recorded yet. Create your first invoice from POS.</span>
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
          <div className="p-4 border-b border-[#E2E8F0] dark:border-[#1F3158] flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <Module2DIcon moduleId="purchases" size={28} />
              <h3 className="text-sm font-bold text-[#172033] dark:text-white">Recent Purchases</h3>
            </div>
            <button
              onClick={() => onNavigate('purchases')}
              className="text-xs font-semibold text-[#4169E1] hover:underline cursor-pointer min-h-[36px] flex items-center"
            >
              View All →
            </button>
          </div>
          {/* Mobile Card View */}
          <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-[#1F3158]">
            {purchases.slice(0, 5).map(po => (
              <div key={`mob-${po.id}`} className="p-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-[#172033] dark:text-white">
                      {po.invoiceNumber}
                    </span>
                    <span className="text-[10px] capitalize px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#182954] text-[#64748B] dark:text-slate-300 font-semibold">
                      {po.paymentMethod}
                    </span>
                  </div>
                  <p className="text-xs text-[#64748B] dark:text-slate-300 truncate mt-0.5">
                    {po.supplierName}
                  </p>
                </div>
                <div className="text-right shrink-0">
                  <div className="text-sm font-bold font-mono-num text-[#172033] dark:text-white">
                    {formatCurrency(po.total, lang)}
                  </div>
                  {po.due > 0 && (
                    <div className="text-[11px] font-mono-num font-semibold text-[#F06464]">
                      Due: {formatCurrency(po.due, lang)}
                    </div>
                  )}
                </div>
              </div>
            ))}
            {purchases.length === 0 && (
              <div className="px-4 py-8 text-center text-xs text-[#64748B] dark:text-slate-400">
                No purchase orders recorded yet.
              </div>
            )}
          </div>
          {/* Tablet & Desktop Table View */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#F8FAFC] dark:bg-[#0E182E] border-b border-[#E2E8F0] dark:border-[#1F3158] text-[#64748B] dark:text-slate-400">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">PO #</th>
                  <th className="px-4 py-2.5 font-semibold">Supplier</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Total</th>
                  <th className="px-4 py-2.5 font-semibold text-right">Due</th>
                  <th className="px-4 py-2.5 font-semibold">Method</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1F3158]">
                {purchases.slice(0, 5).map(po => (
                  <tr key={po.id} className="hover:bg-[#F8FAFC] dark:hover:bg-[#162344]/60 transition-colors">
                    <td className="px-4 py-2.5 font-mono font-semibold text-[#172033] dark:text-white whitespace-nowrap">
                      {po.invoiceNumber}
                    </td>
                    <td className="px-4 py-2.5 text-[#172033] dark:text-slate-200 truncate max-w-[140px]">
                      {po.supplierName}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num font-bold text-[#172033] dark:text-white">
                      {formatCurrency(po.total, lang)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono-num text-[#F06464]">
                      {po.due > 0 ? formatCurrency(po.due, lang) : '—'}
                    </td>
                    <td className="px-4 py-2.5 capitalize text-[#64748B] dark:text-slate-400">
                      {po.paymentMethod}
                    </td>
                  </tr>
                ))}
                {purchases.length === 0 && (
                  <tr>
                    <td colSpan={5} className="px-4 py-8 text-center text-[#64748B] dark:text-slate-400">
                      No purchase orders recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Bottom Operational Row: Low Stock, Top Selling Products, Branch Performance & Recent Transactions / Accounts */}
      <div className="grid grid-cols-1 md:grid-cols-2 min-[1200px]:grid-cols-3 gap-4 sm:gap-5">
        {/* Top Selling Products */}
        <div className="adp-card p-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-[#E2E8F0] dark:border-[#1F3158]">
              <div className="flex items-center gap-2.5">
                <Module2DIcon moduleId="products" size={28} />
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">Top Selling Products</h3>
              </div>
              <button
                onClick={() => onNavigate('products')}
                className="text-xs font-semibold text-[#6366F1] hover:underline cursor-pointer"
              >
                Catalog →
              </button>
            </div>
            <div className="divide-y divide-[#E2E8F0] dark:divide-[#1F3158] mt-1">
              {metrics.topSellingProducts.map((item, idx) => (
                <div key={item.productId} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-5 h-5 rounded-[6px] bg-[#101B35] text-[#D6AD60] font-mono-num text-[10px] font-bold flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <p className="font-semibold text-[#172033] dark:text-white truncate">
                        {item.productName}
                      </p>
                      <p className="text-[10px] text-[#64748B] dark:text-slate-400 font-mono-num">
                        {item.quantitySold} sold {item.sku ? `· ${item.sku}` : ''}
                      </p>
                    </div>
                  </div>
                  <span className="font-mono-num font-bold text-[#10B981] shrink-0">
                    {formatCurrency(item.revenue, lang)}
                  </span>
                </div>
              ))}
              {metrics.topSellingProducts.length === 0 && (
                <div className="py-8 text-center text-xs text-[#64748B] dark:text-slate-400 flex flex-col items-center gap-2">
                  <Module2DIcon moduleId="products" size="empty" />
                  <span>Top products appear automatically after sales are recorded.</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Low Stock Products */}
        <div className="adp-card p-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-[#E2E8F0] dark:border-[#1F3158]">
              <div className="flex items-center gap-2.5">
                <Module2DIcon moduleId="reorder" size={28} />
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">Low Stock Products</h3>
              </div>
              <button
                onClick={() => onNavigate('inventory')}
                className="text-xs font-semibold text-[#7357D9] hover:underline cursor-pointer"
              >
                Inventory →
              </button>
            </div>

            <div className="divide-y divide-[#E2E8F0] dark:divide-[#1F3158] mt-1">
              {metrics.criticalStockProducts.slice(0, 6).map(prod => (
                <div key={prod.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-semibold text-[#172033] dark:text-white truncate">{prod.name}</p>
                    <p className="text-[10px] text-[#64748B] dark:text-slate-400">
                      {prod.category} · Min alert: {prod.minStockAlert} {prod.unit}
                    </p>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-[6px] font-mono-num text-[11px] font-bold shrink-0 ${
                      prod.currentStock <= 0
                        ? 'bg-rose-500/15 text-[#F06464]'
                        : 'bg-amber-500/15 text-[#F59E0B]'
                    }`}
                  >
                    {prod.currentStock} {prod.unit}
                  </span>
                </div>
              ))}
              {metrics.criticalStockProducts.length === 0 && (
                <div className="py-8 text-center text-xs text-[#64748B] dark:text-slate-400 flex flex-col items-center gap-2">
                  <Module2DIcon moduleId="inventory" size="empty" />
                  <span>All active products are well stocked above minimum alert levels.</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Recent Transactions & Cash/Bank Snapshot */}
        <div className="adp-card p-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between pb-3 border-b border-[#E2E8F0] dark:border-[#1F3158]">
              <div className="flex items-center gap-2.5">
                <Module2DIcon moduleId="activity-center" size={28} />
                <h3 className="text-sm font-bold text-[#172033] dark:text-white">Recent Transactions</h3>
              </div>
              <button
                onClick={() => onNavigate('accounts')}
                className="text-xs font-semibold text-[#087F8C] hover:underline cursor-pointer"
              >
                Ledger →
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
                      <span className={`text-[9px] font-bold px-1.5 py-0.5 rounded uppercase ${tx.badgeClass}`}>
                        {tx.badge}
                      </span>
                    </div>
                    <p className="text-[10px] text-[#64748B] dark:text-slate-400 truncate">
                      {tx.subtitle} · {formatDate(tx.date, lang)}
                    </p>
                  </div>
                  <span
                    className={`font-mono-num font-bold shrink-0 ${
                      tx.direction === 'in' ? 'text-[#10B981]' : 'text-[#F06464]'
                    }`}
                  >
                    {tx.direction === 'in' ? '+' : '-'}{formatCurrency(tx.amount, lang)}
                  </span>
                </div>
              ))}
              {recentTransactions.length === 0 && (
                <div className="py-8 text-center text-xs text-[#64748B] dark:text-slate-400 flex flex-col items-center gap-2">
                  <Module2DIcon moduleId="activity-center" size="empty" />
                  <span>No financial transactions recorded yet.</span>
                </div>
              )}
            </div>
          </div>

          <div className="pt-3 border-t border-[#E2E8F0] dark:border-[#1F3158] mt-3">
            <div className="flex items-center justify-between text-xs font-bold text-[#172033] dark:text-white">
              <span>Liquid Cash &amp; Bank ({accounts.length})</span>
              <span className="font-mono-num text-[#10B981] text-sm">
                {formatCurrency(metrics.totalAccountBalance, lang)}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Branch Performance Table */}
      <div className="adp-card overflow-hidden">
        <div className="p-4 border-b border-[#E2E8F0] dark:border-[#1F3158] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <Module2DIcon moduleId="branches" size={32} />
            <div>
              <h3 className="text-sm font-bold text-[#172033] dark:text-white">Branch Performance</h3>
              <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                Revenue, order volume, and payables across configured outlets
              </p>
            </div>
          </div>
          <button
            onClick={() => onNavigate('branches')}
            className="text-xs font-semibold text-[#087F8C] hover:underline cursor-pointer"
          >
            Manage Branches →
          </button>
        </div>

        {/* Mobile Card View for Branch Performance */}
        <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-[#1F3158]">
          {metrics.branchPerformance.map(b => (
            <div key={`mob-${b.branchId}`} className="p-3.5 space-y-2 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap font-bold text-[#172033] dark:text-white">
                    <span>{b.branchName}</span>
                    {b.isMain && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#D6AD60]/20 text-[#9A7222] dark:text-[#D6AD60]">
                        Main
                      </span>
                    )}
                    {b.branchId === activeBranchId && (
                      <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#087F8C]/15 text-[#087F8C] dark:text-[#5EEAD4]">
                        Active
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#64748B] dark:text-slate-400 mt-0.5">
                    {b.location || 'Main outlet'} · {b.salesCount} order{b.salesCount === 1 ? '' : 's'}
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1.5 border-t border-[#E2E8F0]/70 dark:border-[#1F3158]/70">
                <div>
                  <span className="block text-[10px] text-[#64748B] dark:text-slate-400">Sales</span>
                  <span className="font-mono-num font-bold text-[#10B981]">{formatCurrency(b.salesTotal, lang)}</span>
                </div>
                <div>
                  <span className="block text-[10px] text-[#64748B] dark:text-slate-400">Purchases</span>
                  <span className="font-mono-num font-semibold text-[#4169E1]">{formatCurrency(b.purchaseTotal, lang)}</span>
                </div>
                <div className="text-right">
                  <span className="block text-[10px] text-[#64748B] dark:text-slate-400">Due</span>
                  <span className="font-mono-num font-semibold text-[#F59E0B]">{formatCurrency(b.dueTotal, lang)}</span>
                </div>
              </div>
            </div>
          ))}
          {metrics.branchPerformance.length === 0 && (
            <div className="px-4 py-6 text-center text-xs text-[#64748B] dark:text-slate-400">
              No branches configured yet.
            </div>
          )}
        </div>

        {/* Tablet & Desktop Table for Branch Performance */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F8FAFC] dark:bg-[#0E182E] border-b border-[#E2E8F0] dark:border-[#1F3158] text-[#64748B] dark:text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Branch</th>
                <th className="px-4 py-2.5 font-semibold">Location</th>
                <th className="px-4 py-2.5 font-semibold text-right">Orders</th>
                <th className="px-4 py-2.5 font-semibold text-right">Total Sales</th>
                <th className="px-4 py-2.5 font-semibold text-right">Total Purchases</th>
                <th className="px-4 py-2.5 font-semibold text-right">Outstanding Due</th>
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
                          Main
                        </span>
                      )}
                      {b.branchId === activeBranchId && (
                        <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#087F8C]/15 text-[#087F8C] dark:text-[#5EEAD4]">
                          Active
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-[#64748B] dark:text-slate-400">{b.location || '—'}</td>
                  <td className="px-4 py-3 text-right font-mono-num text-[#172033] dark:text-slate-200">
                    {b.salesCount}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num font-bold text-[#10B981]">
                    {formatCurrency(b.salesTotal, lang)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num font-semibold text-[#4169E1]">
                    {formatCurrency(b.purchaseTotal, lang)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num text-[#F59E0B]">
                    {formatCurrency(b.dueTotal, lang)}
                  </td>
                </tr>
              ))}
              {metrics.branchPerformance.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-[#64748B] dark:text-slate-400">
                    No branches configured yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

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
}) => {
  const totalInSeries = series.reduce((s, d) => s + getValue(d), 0);

  return (
    <div className="min-w-0 rounded-[12px] p-4 bg-[#F8FAFC] dark:bg-[#0E182E] border border-[#E2E8F0] dark:border-[#1F3158] flex flex-col justify-between">
      <div className="flex items-start justify-between gap-2 mb-3">
        <div>
          <h3 className="text-xs font-bold text-[#172033] dark:text-white">{title}</h3>
          <p className="text-[11px] text-[#64748B] dark:text-slate-400">{subtitle}</p>
        </div>
        <span className="font-mono-num text-xs font-bold shrink-0" style={{ color: accentColor }}>
          {formatVal(totalInSeries)}
        </span>
      </div>

      {!hasData ? (
        <div className="h-40 flex items-center justify-center text-center text-xs text-[#64748B] dark:text-slate-400 border border-dashed border-[#E2E8F0] dark:border-[#1F3158] rounded-[10px] px-4">
          <span>{emptyLabel}</span>
        </div>
      ) : (
        <div>
          <div className="h-36 flex items-end gap-1 pt-2">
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
                : `Peak: ${formatVal(Math.max(...series.map(getValue)))}`}
            </span>
            <span>{series[series.length - 1]?.label}</span>
          </div>
        </div>
      )}
    </div>
  );
};
