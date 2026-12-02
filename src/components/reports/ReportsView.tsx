import React, { useState, useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { resolveBusinessProfile } from '../../config/appIdentity';
import { formatCurrency, formatDate, exportToCSV, toBnNumber } from '../../utils/formatters';
import { getShopLogo, printFinancialReport } from '../../utils/printEngine';
import {
  EXPENSE_CATEGORIES,
  buildMonthlyExpenseReport,
  formatExpenseMonthLabel,
  getEffectiveExpenseMonth,
  getEffectivePaymentDate,
  getEffectivePaymentStatus,
  getExpenseStaffDisplay,
  parseYearMonth,
} from '../../utils/expenseHelpers';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import {
  TrendingUp,
  Download,
  Printer,
  CheckCircle2,
  Clock,
  RotateCcw,
  ShieldAlert,
  Search,
} from 'lucide-react';

export const ReportsView: React.FC = () => {
  const { sales, purchases, expenses, employees, accounts, products, customers, suppliers, settings, branches, activeBranchId, hasPermission, belowFloorApprovals } = useApp();
  const feedback = useActionFeedback();
  const canExportReport = hasPermission('profit_loss_reports', 'export') || hasPermission('sales_reports', 'export');
  const lang = settings.language;
  const activeBranch = branches.find(b => b.id === activeBranchId) || branches[0];
  const biz = resolveBusinessProfile(settings, activeBranch);
  const shopLogo = getShopLogo(settings);

  const [dateRange, setDateRange] = useState<'today' | '7days' | 'month' | 'year' | 'all'>('month');
  const [reportTab, setReportTab] = useState<'pnl' | 'sales' | 'products' | 'variants' | 'expenses' | 'dues' | 'below_floor'>('pnl');
  const [belowFloorSearch, setBelowFloorSearch] = useState('');
  const [expCategoryFilter, setExpCategoryFilter] = useState('all');
  const [expMonthFilter, setExpMonthFilter] = useState('');
  const [expPaymentDateFilter, setExpPaymentDateFilter] = useState('');
  const [expStaffFilter, setExpStaffFilter] = useState('all');
  const [expStatusFilter, setExpStatusFilter] = useState<'all' | 'paid' | 'unpaid'>('all');
  const [expUseTopDateRange, setExpUseTopDateRange] = useState(false);

  // Filter by Date Range
  const now = new Date();
  const getFilterDate = () => {
    if (dateRange === 'today') {
      return new Date(now.getFullYear(), now.getMonth(), now.getDate());
    } else if (dateRange === '7days') {
      return new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
    } else if (dateRange === 'month') {
      return new Date(now.getFullYear(), now.getMonth(), 1);
    } else if (dateRange === 'year') {
      return new Date(now.getFullYear(), 0, 1);
    }
    return new Date(2000, 0, 1); // all
  };

  const filterDate = getFilterDate();

  const filteredSales = useMemo(() => {
    return sales.filter(s => new Date(s.date) >= filterDate && s.status !== 'voided' && s.status !== 'returned');
  }, [sales, filterDate]);

  const filteredPurchases = useMemo(() => {
    return purchases.filter(p => new Date(p.date) >= filterDate);
  }, [purchases, filterDate]);

  const filteredExpenses = useMemo(() => {
    return expenses.filter(e => new Date(e.date) >= filterDate);
  }, [expenses, filterDate]);

  // Financial Metrics
  const totalSalesRevenue = filteredSales.reduce((sum, s) => sum + Math.max(0, s.total - (s.refundedAmount || 0)), 0);

  // Cost of Goods Sold (COGS)
  const totalCOGS = filteredSales.reduce((sum, s) => {
    const saleCost = s.items.reduce((itemSum, item) => itemSum + (item.purchasePrice * item.quantity), 0);
    return sum + saleCost;
  }, 0);

  const grossProfit = totalSalesRevenue - totalCOGS;
  const totalExpensesAmount = filteredExpenses.reduce((sum, e) => sum + e.amount, 0);
  const netProfit = grossProfit - totalExpensesAmount;

  // Stock Valuation (exclude archived/inactive products)
  const activeProducts = useMemo(() => products.filter(p => p.isActive !== false), [products]);
  const stockCostValue = activeProducts.reduce((sum, p) => sum + (p.currentStock * p.purchasePrice), 0);
  const stockSaleValue = activeProducts.reduce((sum, p) => sum + (p.currentStock * p.salePrice), 0);

  // Customer & Supplier Dues
  const totalCustomerDue = customers.reduce((sum, c) => sum + c.currentDue, 0);
  const totalSupplierDue = suppliers.reduce((sum, s) => sum + s.currentDue, 0);

  // Product-wise sales breakdown
  const productSalesMap = useMemo(() => {
    const map = new Map<string, { name: string; qty: number; revenue: number; profit: number }>();
    filteredSales.forEach(sale => {
      sale.items.forEach(item => {
        const existing = map.get(item.productId) || { name: item.productName, qty: 0, revenue: 0, profit: 0 };
        const itemProfit = item.total - (item.purchasePrice * item.quantity);
        map.set(item.productId, {
          name: item.productName,
          qty: existing.qty + item.quantity,
          revenue: existing.revenue + item.total,
          profit: existing.profit + itemProfit,
        });
      });
    });
    return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);
  }, [filteredSales]);

  // Apparel Variant, Size & Color Performance
  const { sizePerformanceMap, colorPerformanceMap, variantSalesList } = useMemo(() => {
    const sizeMap = new Map<string, { qty: number; revenue: number }>();
    const colorMap = new Map<string, { qty: number; revenue: number }>();
    const varMap = new Map<string, { name: string; variantDetails: string; sku: string; qty: number; revenue: number; profit: number }>();

    filteredSales.forEach(sale => {
      sale.items.forEach(item => {
        if (item.variantDetails) {
          const parts = item.variantDetails.split('/').map(s => s.trim());
          const color = parts[0] || '';
          const size = parts[1] || '';

          if (size) {
            const cur = sizeMap.get(size) || { qty: 0, revenue: 0 };
            sizeMap.set(size, { qty: cur.qty + item.quantity, revenue: cur.revenue + item.total });
          }

          if (color) {
            const cur = colorMap.get(color) || { qty: 0, revenue: 0 };
            colorMap.set(color, { qty: cur.qty + item.quantity, revenue: cur.revenue + item.total });
          }

          const vKey = item.variantId || `${item.productId}_${item.variantDetails}`;
          const curVar = varMap.get(vKey) || {
            name: item.productName,
            variantDetails: item.variantDetails,
            sku: item.sku,
            qty: 0,
            revenue: 0,
            profit: 0,
          };
          const profit = item.total - (item.purchasePrice * item.quantity);
          varMap.set(vKey, {
            ...curVar,
            qty: curVar.qty + item.quantity,
            revenue: curVar.revenue + item.total,
            profit: curVar.profit + profit,
          });
        }
      });
    });

    return {
      sizePerformanceMap: Array.from(sizeMap.entries()).sort((a, b) => b[1].qty - a[1].qty),
      colorPerformanceMap: Array.from(colorMap.entries()).sort((a, b) => b[1].qty - a[1].qty),
      variantSalesList: Array.from(varMap.values()).sort((a, b) => b.qty - a.qty),
    };
  }, [filteredSales]);

  // Category-wise Expense breakdown (used by P&L Statement)
  const categoryExpenseMap = useMemo(() => {
    const map = new Map<string, number>();
    filteredExpenses.forEach(e => {
      map.set(e.category, (map.get(e.category) || 0) + e.amount);
    });
    return Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
  }, [filteredExpenses]);

  // Dedicated Expense Breakdown & Month-wise Expense Report lists
  const expenseReportCategories = useMemo(() => {
    const set = new Set<string>(EXPENSE_CATEGORIES);
    expenses.forEach(e => {
      if (e.category?.trim()) set.add(e.category.trim());
    });
    return Array.from(set);
  }, [expenses]);

  const expenseReportStaffList = useMemo(() => {
    const set = new Set<string>();
    employees.forEach(emp => {
      if (emp.name?.trim()) set.add(emp.name.trim());
    });
    expenses.forEach(e => {
      const s = getExpenseStaffDisplay(e, employees);
      if (s) set.add(s);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [employees, expenses]);

  const detailedReportExpenses = useMemo(() => {
    const monthNorm = parseYearMonth(expMonthFilter);
    return expenses.filter(e => {
      if (expUseTopDateRange && new Date(e.date) < filterDate) return false;
      if (expCategoryFilter !== 'all' && e.category !== expCategoryFilter) return false;
      if (monthNorm && getEffectiveExpenseMonth(e) !== monthNorm) return false;
      if (expPaymentDateFilter && getEffectivePaymentDate(e) !== expPaymentDateFilter) return false;
      if (expStatusFilter !== 'all' && getEffectivePaymentStatus(e) !== expStatusFilter) return false;
      if (
        expStaffFilter !== 'all' &&
        getExpenseStaffDisplay(e, employees).toLowerCase() !== expStaffFilter.toLowerCase()
      ) {
        return false;
      }
      return true;
    });
  }, [
    expenses,
    employees,
    expUseTopDateRange,
    filterDate,
    expCategoryFilter,
    expMonthFilter,
    expPaymentDateFilter,
    expStatusFilter,
    expStaffFilter,
  ]);

  const detailedReportCategoryMap = useMemo(() => {
    const map = new Map<string, { paid: number; unpaid: number; total: number }>();
    detailedReportExpenses.forEach(e => {
      const cur = map.get(e.category) || { paid: 0, unpaid: 0, total: 0 };
      const st = getEffectivePaymentStatus(e);
      if (st === 'unpaid') cur.unpaid += e.amount;
      else cur.paid += e.amount;
      cur.total += e.amount;
      map.set(e.category, cur);
    });
    return Array.from(map.entries()).sort((a, b) => b[1].total - a[1].total);
  }, [detailedReportExpenses]);

  const detailedReportTotal = useMemo(
    () => detailedReportExpenses.reduce((sum, e) => sum + e.amount, 0),
    [detailedReportExpenses]
  );

  const detailedReportPaidTotal = useMemo(
    () =>
      detailedReportExpenses
        .filter(e => getEffectivePaymentStatus(e) === 'paid')
        .reduce((sum, e) => sum + e.amount, 0),
    [detailedReportExpenses]
  );

  const detailedReportUnpaidTotal = useMemo(
    () =>
      detailedReportExpenses
        .filter(e => getEffectivePaymentStatus(e) === 'unpaid')
        .reduce((sum, e) => sum + e.amount, 0),
    [detailedReportExpenses]
  );

  const monthlyExpenseReport = useMemo(
    () => buildMonthlyExpenseReport(detailedReportExpenses),
    [detailedReportExpenses]
  );

  const filteredBelowFloorApprovals = useMemo(() => {
    const q = belowFloorSearch.trim().toLowerCase();
    return belowFloorApprovals.filter(rec => {
      if (new Date(rec.approvedAt || rec.createdAt) < filterDate) return false;
      if (!q) return true;
      return [
        rec.invoiceNumber,
        rec.productName,
        rec.reasonForApproval,
        rec.approvedByName,
        rec.approvedByRole,
        rec.requestedByName,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [belowFloorApprovals, filterDate, belowFloorSearch]);

  const belowFloorTotalLoss = useMemo(
    () =>
      filteredBelowFloorApprovals.reduce(
        (sum, r) => sum + Math.max(0, (r.originalMinSafePrice - r.actualSellingPrice) * r.quantity),
        0
      ),
    [filteredBelowFloorApprovals]
  );

  // Export handler
  const handleExportCSV = () => {
    if (!canExportReport) {
      feedback.showWarning('Permission Denied', 'Your role does not have report export permission.');
      return;
    }
    if (reportTab === 'pnl') {
      const rows = [
        ['Business Name', biz.shopName],
        ['Branch', biz.branchName || 'Main'],
        ['Financial Profit & Loss Statement'],
        ['Generated Date', new Date().toLocaleString()],
        ['Period', dateRange],
        [''],
        ['Metric', 'Amount (BDT)'],
        ['Total Sales Revenue', totalSalesRevenue],
        ['Cost of Goods Sold (COGS)', totalCOGS],
        ['Gross Profit', grossProfit],
        ['Total Operating Expenses', totalExpensesAmount],
        ['Net Profit', netProfit],
        [''],
        ['Total Customer Due Outstanding', totalCustomerDue],
        ['Total Supplier Due Payable', totalSupplierDue],
        ['Inventory Cost Valuation', stockCostValue],
        ['Inventory Retail Valuation', stockSaleValue],
      ];
      exportToCSV(`pnl-report-${Date.now()}`, rows);
      feedback.showSuccess('CSV Exported', 'Profit & Loss statement downloaded.');
    } else if (reportTab === 'products') {
      if (productSalesMap.length === 0) {
        feedback.showWarning('Nothing to export', 'No product sales found in the selected period.');
        return;
      }
      const rows = [
        ['Business Name', biz.shopName],
        ['Product-wise Sales & Profit Report'],
        ['Product Name', 'Sold Quantity', 'Revenue Generated', 'Net Profit Margin'],
        ...productSalesMap.map(p => [p.name, p.qty, p.revenue, p.profit]),
      ];
      exportToCSV(`product-sales-${Date.now()}`, rows);
      feedback.showSuccess('CSV Exported', `Exported ${productSalesMap.length} product rows.`);
    } else if (reportTab === 'expenses') {
      if (detailedReportExpenses.length === 0) {
        feedback.showWarning('Nothing to export', 'No expense entries match the current filters.');
        return;
      }
      const rows = [
        ['Business Name', biz.shopName],
        ['Month-wise & Category Expense Report'],
        ['Expense Month Filter', expMonthFilter || 'All Billing Months'],
        [''],
        ['Month-wise Summary'],
        ['Billing Month', 'Month Code', 'Entries', 'Staff Salary', 'Rent & Utilities', 'Other Expenses', 'Paid Total', 'Unpaid Total', 'Total Expense'],
        ...monthlyExpenseReport.map(m => [
          m.label,
          m.month,
          m.count,
          m.salaryTotal,
          m.utilityAndRentTotal,
          m.otherTotal,
          m.paidTotal,
          m.unpaidTotal,
          m.total,
        ]),
        [''],
        ['Category Breakdown'],
        ['Category', 'Paid Amount', 'Unpaid Amount', 'Total Spent'],
        ...detailedReportCategoryMap.map(([cat, stats]) => [cat, stats.paid, stats.unpaid, stats.total]),
        [''],
        ['Detailed Expense Entries'],
        ['Expense Month', 'Payment Date', 'Category', 'Staff Member', 'Paid To', 'Status', 'Account', 'Amount', 'Note'],
        ...detailedReportExpenses.map(e => [
          getEffectiveExpenseMonth(e),
          getEffectivePaymentDate(e) || 'Pending',
          e.category,
          getExpenseStaffDisplay(e, employees) || '—',
          e.paidTo || '—',
          getEffectivePaymentStatus(e).toUpperCase(),
          accounts.find(a => a.id === e.accountId)?.name || e.paymentMethod,
          e.amount,
          e.note || '',
        ]),
      ];
      exportToCSV(`expense-report-${expMonthFilter || 'all'}-${Date.now()}`, rows);
      feedback.showSuccess('CSV Exported', `Exported ${detailedReportExpenses.length} expense entries.`);
    } else if (reportTab === 'variants') {
      if (variantSalesList.length === 0) {
        feedback.showWarning('Nothing to export', 'No variant sales found in the selected period.');
        return;
      }
      const rows = [
        ['Business Name', biz.shopName],
        ['Apparel Variant Sales & Profit Report'],
        ['Period', dateRange],
        ['Product Name', 'Variant (Color / Size)', 'SKU', 'Units Sold', 'Revenue', 'Net Profit'],
        ...variantSalesList.map(v => [v.name, v.variantDetails, v.sku, v.qty, v.revenue, v.profit]),
      ];
      exportToCSV(`variant-sales-${Date.now()}`, rows);
      feedback.showSuccess('CSV Exported', `Exported ${variantSalesList.length} variant rows.`);
    } else if (reportTab === 'dues') {
      const dueCustomers = customers.filter(c => c.currentDue > 0);
      const dueSuppliers = suppliers.filter(s => s.currentDue > 0);
      const rows = [
        ['Business Name', biz.shopName],
        ['Receivable & Payable Due Report'],
        ['Total Customer Receivable Due', totalCustomerDue],
        ['Total Supplier Payable Due', totalSupplierDue],
        [''],
        ['Customer Dues', 'Phone', 'Due Amount'],
        ...dueCustomers.map(c => [c.name, c.mobile, c.currentDue]),
        [''],
        ['Supplier Dues', 'Mobile', 'Payable Amount'],
        ...dueSuppliers.map(s => [s.company, s.mobile, s.currentDue]),
      ];
      exportToCSV(`due-balance-sheet-${Date.now()}`, rows);
      feedback.showSuccess('CSV Exported', 'Receivable & payable summary downloaded.');
    } else if (reportTab === 'below_floor') {
      if (filteredBelowFloorApprovals.length === 0) {
        feedback.showWarning('Nothing to export', 'No below-floor approval logs found.');
        return;
      }
      const rows = [
        ['Business Name', biz.shopName],
        ['Below Minimum Safe Price Sales Audit Report'],
        ['Period', dateRange],
        ['Invoice No', 'Product Name', 'Qty', 'Min Safe Price', 'Actual Selling Price', 'Variance/Loss', 'Reason for Approval', 'Approved By', 'Role', 'Requested By', 'Approved At'],
        ...filteredBelowFloorApprovals.map(rec => [
          rec.invoiceNumber,
          rec.productName,
          rec.quantity,
          rec.originalMinSafePrice,
          rec.actualSellingPrice,
          Math.max(0, (rec.originalMinSafePrice - rec.actualSellingPrice) * rec.quantity),
          rec.reasonForApproval,
          rec.approvedByName,
          rec.approvedByRole,
          rec.requestedByName || '—',
          rec.approvedAt,
        ]),
      ];
      exportToCSV(`below-floor-sales-${Date.now()}`, rows);
      feedback.showSuccess('CSV Exported', `Exported ${filteredBelowFloorApprovals.length} approval records.`);
    } else {
      feedback.showWarning('Switch Tab to Export', 'Select P&L, Products, Variants, Expenses, Dues, or Audit tab to export CSV.');
    }
  };

  const handlePrintReport = () => {
    const periodLabel = dateRange.toUpperCase();
    const notifyPrint = (res: any, reportLabel: string) => {
      if (res?.opened) {
        feedback.showInfo('Print dialog opened', reportLabel, 'report_print_dialog');
      } else if (res && !res.cancelled) {
        feedback.showError('Report Print Failed', res.error || 'Could not open system print dialog.', {
          onRetry: handlePrintReport,
        });
      }
    };

    if (reportTab === 'products') {
      const res = printFinancialReport(
        'Product-wise Sales & Profit Report',
        periodLabel,
        productSalesMap.map(p => ({
          label: `${p.name} (${p.qty} pcs)`,
          value: `${formatCurrency(p.revenue, lang)} (Net: ${formatCurrency(p.profit, lang)})`,
        })),
        settings,
        activeBranch
      );
      notifyPrint(res, 'Product-wise Sales & Profit Report');
      return;
    }

    if (reportTab === 'variants') {
      const res = printFinancialReport(
        'Size & Color Variant Sales Report',
        periodLabel,
        variantSalesList.map(v => ({
          label: `${v.name} — ${v.variantDetails} (${v.qty} pcs)`,
          value: `${formatCurrency(v.revenue, lang)} (Net: ${formatCurrency(v.profit, lang)})`,
        })),
        settings,
        activeBranch
      );
      notifyPrint(res, 'Size & Color Variant Sales Report');
      return;
    }

    if (reportTab === 'expenses') {
      const expenseScopeLabel = expMonthFilter
        ? `${formatExpenseMonthLabel(expMonthFilter)} (${expMonthFilter})`
        : expUseTopDateRange
        ? periodLabel
        : 'ALL BILLING MONTHS';
      const res = printFinancialReport(
        'Month-wise & Operating Expense Report',
        expenseScopeLabel,
        [
          ...monthlyExpenseReport.map(m => ({
            label: `${m.label} (${m.month}) · ${m.count} entries [Paid: ${formatCurrency(m.paidTotal, lang)} | Unpaid: ${formatCurrency(m.unpaidTotal, lang)}]`,
            value: formatCurrency(m.total, lang),
          })),
          ...detailedReportCategoryMap.map(([cat, stats]) => ({
            label: `Category: ${cat}`,
            value: formatCurrency(stats.total, lang),
          })),
          { label: 'Total Paid Expenses', value: formatCurrency(detailedReportPaidTotal, lang) },
          { label: 'Total Unpaid / Pending Bills', value: formatCurrency(detailedReportUnpaidTotal, lang) },
          { label: 'Total Operating Expenses', value: formatCurrency(detailedReportTotal, lang), highlight: true },
        ],
        settings,
        activeBranch
      );
      notifyPrint(res, 'Expense Report');
      return;
    }

    if (reportTab === 'dues') {
      const res = printFinancialReport(
        'Receivable & Payable Balance Summary',
        periodLabel,
        [
          { label: 'Total Customer Receivable Due', value: formatCurrency(totalCustomerDue, lang) },
          { label: 'Total Supplier Payable Due', value: formatCurrency(totalSupplierDue, lang) },
          { label: 'Inventory Cost Valuation', value: formatCurrency(stockCostValue, lang) },
          { label: 'Inventory Retail Valuation', value: formatCurrency(stockSaleValue, lang), highlight: true },
        ],
        settings,
        activeBranch
      );
      notifyPrint(res, 'Receivable & Payable Summary');
      return;
    }

    if (reportTab === 'below_floor') {
      const res = printFinancialReport(
        'Below-Floor Sales Audit Report',
        periodLabel,
        [
          ...filteredBelowFloorApprovals.map(rec => ({
            label: `${rec.invoiceNumber} · ${rec.productName} (${rec.quantity}× @ ৳${rec.actualSellingPrice} vs Safe ৳${rec.originalMinSafePrice}) · Approved by ${rec.approvedByName}`,
            value: `-${formatCurrency(Math.max(0, (rec.originalMinSafePrice - rec.actualSellingPrice) * rec.quantity), lang)}`,
          })),
          {
            label: `Total Floor Variance Across ${filteredBelowFloorApprovals.length} Approvals`,
            value: formatCurrency(belowFloorTotalLoss, lang),
            highlight: true,
          },
        ],
        settings,
        activeBranch
      );
      notifyPrint(res, 'Below-Floor Sales Audit Report');
      return;
    }

    const res = printFinancialReport(
      'Financial Profit & Loss Statement',
      periodLabel,
      [
        { label: `Total Sales Revenue (${filteredSales.length} orders)`, value: formatCurrency(totalSalesRevenue, lang) },
        { label: 'Less: Cost of Goods Sold (COGS)', value: `-${formatCurrency(totalCOGS, lang)}` },
        { label: 'Gross Profit', value: formatCurrency(grossProfit, lang) },
        { label: `Less: Operating Expenses (${filteredExpenses.length} entries)`, value: `-${formatCurrency(totalExpensesAmount, lang)}` },
        { label: 'Net Profit', value: formatCurrency(netProfit, lang), highlight: true },
        { label: 'Customer Receivable Due', value: formatCurrency(totalCustomerDue, lang) },
        { label: 'Supplier Payable Due', value: formatCurrency(totalSupplierDue, lang) },
      ],
      settings,
      activeBranch
    );
    notifyPrint(res, 'Financial Profit & Loss Statement');
  };

  return (
    <div className="space-y-4">
      {/* Top Header & Range Controls */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          {shopLogo && (
            <img
              src={shopLogo}
              alt={biz.shopName}
              className="h-10 max-w-[84px] object-contain shrink-0 rounded-[8px] border border-slate-200 p-0.5 bg-slate-50"
            />
          )}
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <Module2DIcon moduleId="reports" size="header" />
              <h2 className="text-lg font-bold text-slate-900 tracking-tight">
                {'Profit/Loss & Financial Reports'}
              </h2>
              <span className="text-[11px] font-bold px-2 py-0.5 rounded-[6px] bg-[#101B3F]/10 text-[#101B3F] dark:bg-[#FF9D32]/15 dark:text-[#FF9D32] border border-[#FF9D32]/35">
                {biz.shopName}
                {biz.branchName ? ` · ${biz.branchName}` : ''}
              </span>
            </div>
            <p className="text-xs text-slate-600 mt-0.5">
              {'Automated P&L accounting, sales & inventory analytics'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {/* Date Range Selector */}
          <div className="flex flex-wrap bg-slate-100 p-0.5 rounded-lg gap-0.5">
            <button
              onClick={() => setDateRange('today')}
              className={`px-2.5 py-1.5 rounded-md font-medium transition-colors ${
                dateRange === 'today' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {'Today'}
            </button>
            <button
              onClick={() => setDateRange('7days')}
              className={`px-2.5 py-1.5 rounded-md font-medium transition-colors ${
                dateRange === '7days' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {'7 Days'}
            </button>
            <button
              onClick={() => setDateRange('month')}
              className={`px-2.5 py-1.5 rounded-md font-medium transition-colors ${
                dateRange === 'month' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {'This Month'}
            </button>
            <button
              onClick={() => setDateRange('year')}
              className={`px-2.5 py-1.5 rounded-md font-medium transition-colors ${
                dateRange === 'year' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {'This Year'}
            </button>
            <button
              onClick={() => setDateRange('all')}
              className={`px-2.5 py-1.5 rounded-md font-medium transition-colors ${
                dateRange === 'all' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              {'All Time'}
            </button>
          </div>

          <button
            onClick={handlePrintReport}
            title="Open browser print dialog for current report"
            className="flex items-center gap-1.5 px-3 py-1.5 text-white bg-emerald-600 hover:bg-emerald-700 active:scale-95 rounded-lg font-semibold transition-all cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>{'Print Report'}</span>
          </button>

          {canExportReport && (
            <button
              onClick={handleExportCSV}
              title="Export current report tab to CSV"
              className="flex items-center gap-1.5 px-3 py-1.5 text-slate-700 bg-slate-100 hover:bg-slate-200 active:scale-95 rounded-lg border border-slate-200 font-semibold transition-all cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-slate-600" />
              <span>{'Export CSV'}</span>
            </button>
          )}
        </div>
      </div>

      {/* P&L Key Summary Cards */}
      <div className="grid grid-cols-2 min-[1200px]:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <span className="text-xs text-slate-500 block">{'Total Revenue'}</span>
          <span className="text-xl md:text-2xl font-bold font-mono-num text-slate-900 mt-1 block">
            {formatCurrency(totalSalesRevenue, lang)}
          </span>
          <span className="text-[11px] text-slate-500 mt-0.5 block">
            {toBnNumber(filteredSales.length, lang)} {'orders'}
          </span>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <span className="text-xs text-slate-500 block">{'Cost of Goods Sold'}</span>
          <span className="text-xl md:text-2xl font-bold font-mono-num text-slate-700 mt-1 block">
            {formatCurrency(totalCOGS, lang)}
          </span>
          <span className="text-[11px] text-slate-500 mt-0.5 block">
            {'Cost of sold items'}
          </span>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <span className="text-xs text-slate-500 block">{'Total Expenses'}</span>
          <span className="text-xl md:text-2xl font-bold font-mono-num text-rose-700 mt-1 block">
            {formatCurrency(totalExpensesAmount, lang)}
          </span>
          <span className="text-[11px] text-slate-500 mt-0.5 block">
            {toBnNumber(filteredExpenses.length, lang)} {'expense entries'}
          </span>
        </div>

        <div className="bg-white rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 shadow-xs">
          <span className="text-xs text-emerald-800 font-semibold block">
            {'Net Profit'}
          </span>
          <span className={`text-xl md:text-2xl font-bold font-mono-num mt-1 block ${netProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
            {formatCurrency(netProfit, lang)}
          </span>
          <span className="text-[11px] text-emerald-600 mt-0.5 block">
            {'Gross Margin - Operating Costs'}
          </span>
        </div>
      </div>

      {/* Sub Tab Navigation */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 pb-2 text-xs font-semibold">
        <button
          onClick={() => setReportTab('pnl')}
          className={`px-3 py-1.5 min-h-[38px] rounded-lg border transition-colors cursor-pointer ${
            reportTab === 'pnl'
              ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-700'
          }`}
        >
          {'P&L Statement'}
        </button>
        <button
          onClick={() => setReportTab('products')}
          className={`px-3 py-1.5 min-h-[38px] rounded-lg border transition-colors cursor-pointer ${
            reportTab === 'products'
              ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-700'
          }`}
        >
          {'Product-wise Sales'}
        </button>
        <button
          onClick={() => setReportTab('variants')}
          className={`px-3 py-1.5 min-h-[38px] rounded-lg border transition-colors cursor-pointer ${
            reportTab === 'variants'
              ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs font-bold'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-700'
          }`}
        >
          {'Size & Color Variants'}
        </button>
        <button
          onClick={() => setReportTab('expenses')}
          className={`px-3 py-1.5 min-h-[38px] rounded-lg border transition-colors cursor-pointer ${
            reportTab === 'expenses'
              ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-700'
          }`}
        >
          {'Expense Breakdown'}
        </button>
        <button
          onClick={() => setReportTab('dues')}
          className={`px-3 py-1.5 min-h-[38px] rounded-lg border transition-colors cursor-pointer ${
            reportTab === 'dues'
              ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
              : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-700'
          }`}
        >
          {'Due & Balance Sheet'}
        </button>
        <button
          onClick={() => setReportTab('below_floor')}
          className={`px-3 py-1.5 min-h-[38px] rounded-lg border transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
            reportTab === 'below_floor'
              ? 'bg-rose-600 text-white border-rose-600 shadow-xs font-bold'
              : 'bg-white text-rose-700 border-rose-200 hover:bg-rose-50'
          }`}
        >
          <ShieldAlert className="w-3.5 h-3.5" />
          <span>{'Below-Floor Sales'}</span>
          {belowFloorApprovals.length > 0 && (
            <span className="px-1.5 py-0.2 rounded-full bg-rose-100 text-rose-900 text-[10px] font-bold">
              {belowFloorApprovals.length}
            </span>
          )}
        </button>
      </div>

      {/* Report Tab Contents */}
      {reportTab === 'pnl' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-5 max-w-2xl mx-auto space-y-4 text-xs">
          <div className="text-center pb-3 border-b border-slate-200">
            {shopLogo && (
              <img
                src={shopLogo}
                alt={biz.shopName}
                className="h-10 max-w-[110px] object-contain mx-auto mb-1.5"
              />
            )}
            <h3 className="text-base font-bold text-slate-900">{biz.shopName}</h3>
            {biz.tagline && <p className="text-[11px] text-slate-500">{biz.tagline}</p>}
            {biz.branchName && <p className="text-[11px] font-semibold text-emerald-700">Branch: {biz.branchName}</p>}
            {(biz.address || biz.mobile || biz.vatRegistrationNo) && (
              <p className="text-[11px] text-slate-500">
                {[biz.address, biz.mobile ? `Tel: ${biz.mobile}` : '', biz.vatRegistrationNo ? `BIN: ${biz.vatRegistrationNo}` : '']
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}
            <p className="text-slate-600 font-semibold mt-1">{'Income Statement'}</p>
            <p className="text-[11px] text-slate-400 font-mono mt-0.5">
              {'Period:'} {dateRange.toUpperCase()} · {formatDate(now.toISOString(), lang)}
            </p>
          </div>

          <div className="divide-y divide-slate-100 space-y-2">
            {/* Revenue */}
            <div className="pt-2">
              <div className="flex justify-between font-bold text-slate-900 text-sm py-1">
                <span>1. Total Sales Revenue:</span>
                <span className="font-mono-num">{formatCurrency(totalSalesRevenue, lang)}</span>
              </div>
            </div>

            {/* Cost of Goods Sold */}
            <div className="pt-2">
              <div className="flex justify-between text-slate-700 py-1">
                <span>2. Less: Cost of Goods Sold (COGS):</span>
                <span className="font-mono-num font-semibold text-rose-700">-{formatCurrency(totalCOGS, lang)}</span>
              </div>
              <div className="flex justify-between font-bold text-slate-900 py-1.5 bg-slate-50 px-2 rounded">
                <span>Gross Profit:</span>
                <span className="font-mono-num text-emerald-800 text-sm">{formatCurrency(grossProfit, lang)}</span>
              </div>
            </div>

            {/* Operating Expenses */}
            <div className="pt-2 space-y-1">
              <span className="font-semibold text-slate-800 block">3. Operating Expenses:</span>
              {categoryExpenseMap.map(([cat, amt]) => (
                <div key={cat} className="flex justify-between text-slate-600 pl-4 py-0.5">
                  <span>{cat}</span>
                  <span className="font-mono-num">-{formatCurrency(amt, lang)}</span>
                </div>
              ))}
              <div className="flex justify-between font-bold text-slate-800 pt-1 border-t border-slate-200">
                <span>Total Operating Expenses:</span>
                <span className="font-mono-num text-rose-700">-{formatCurrency(totalExpensesAmount, lang)}</span>
              </div>
            </div>

            {/* Net Profit */}
            <div className="pt-3">
              <div className="flex justify-between font-bold text-base text-slate-900 bg-emerald-50/80 p-3 rounded-xl border border-emerald-200">
                <span>Net Profit:</span>
                <span className={`font-mono-num ${netProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                  {formatCurrency(netProfit, lang)}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {reportTab === 'products' && (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="md:hidden divide-y divide-slate-100">
            {productSalesMap.map((p, idx) => (
              <div key={`mob-prod-${idx}`} className="p-3.5 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 truncate">{p.name}</div>
                  <div className="text-[11px] text-slate-500 font-mono-num mt-0.5">
                    Sold: <strong className="text-slate-800">{toBnNumber(p.qty, lang)}</strong> pcs
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-mono-num font-bold text-slate-900">{formatCurrency(p.revenue, lang)}</div>
                  <div className="text-[11px] font-mono-num font-bold text-emerald-700">
                    Net: {formatCurrency(p.profit, lang)}
                  </div>
                </div>
              </div>
            ))}
            {productSalesMap.length === 0 && (
              <div className="py-12 text-center text-slate-400 text-xs">
                {'No sales records in selected range.'}
              </div>
            )}
          </div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-semibold">{'Product'}</th>
                  <th className="px-4 py-3 font-semibold text-center">{'Sold Qty'}</th>
                  <th className="px-4 py-3 font-semibold text-right">{'Revenue'}</th>
                  <th className="px-4 py-3 font-semibold text-right">{'Net Margin'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {productSalesMap.map((p, idx) => (
                  <tr key={idx} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-4 py-3 font-semibold text-slate-900">{p.name}</td>
                    <td className="px-4 py-3 text-center font-mono-num font-bold text-slate-800">{toBnNumber(p.qty, lang)}</td>
                    <td className="px-4 py-3 text-right font-mono-num text-slate-900 font-semibold">{formatCurrency(p.revenue, lang)}</td>
                    <td className="px-4 py-3 text-right font-mono-num font-bold text-emerald-700">{formatCurrency(p.profit, lang)}</td>
                  </tr>
                ))}
                {productSalesMap.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-12 text-center text-slate-400 text-xs">
                      {'No sales records in selected range.'}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {reportTab === 'expenses' && (
        <div className="space-y-4">
          {/* Expense Report Filter Bar */}
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs space-y-3 text-xs">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Month-wise Expense Reports &amp; Category Breakdown
                </h3>
                <p className="text-[11px] text-slate-500">
                  Filter by Expense Month (YYYY-MM), Category, Payment Date, Staff Name &amp; Paid/Unpaid Status
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 bg-slate-50 px-2.5 py-1 rounded-lg border border-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={expUseTopDateRange}
                    onChange={(e) => setExpUseTopDateRange(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>Restrict by top Date Range ({dateRange})</span>
                </label>
                {(expCategoryFilter !== 'all' ||
                  expMonthFilter ||
                  expPaymentDateFilter ||
                  expStaffFilter !== 'all' ||
                  expStatusFilter !== 'all' ||
                  expUseTopDateRange) && (
                  <button
                    type="button"
                    onClick={() => {
                      setExpCategoryFilter('all');
                      setExpMonthFilter('');
                      setExpPaymentDateFilter('');
                      setExpStaffFilter('all');
                      setExpStatusFilter('all');
                      setExpUseTopDateRange(false);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 font-semibold cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset</span>
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 min-[1200px]:grid-cols-5 gap-2">
              <select
                aria-label="Report Expense Category Filter"
                value={expCategoryFilter}
                onChange={(e) => setExpCategoryFilter(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">All Categories</option>
                {expenseReportCategories.map(cat => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>

              <input
                type="month"
                aria-label="Report Expense Month Filter"
                value={expMonthFilter}
                onChange={(e) => setExpMonthFilter(e.target.value)}
                placeholder="YYYY-MM"
                className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white font-mono"
              />

              <input
                type="date"
                aria-label="Report Payment Date Filter"
                value={expPaymentDateFilter}
                onChange={(e) => setExpPaymentDateFilter(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white font-mono"
              />

              <select
                aria-label="Report Staff Name Filter"
                value={expStaffFilter}
                onChange={(e) => setExpStaffFilter(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">All Staff</option>
                {expenseReportStaffList.map(staff => (
                  <option key={staff} value={staff}>
                    {staff}
                  </option>
                ))}
              </select>

              <select
                aria-label="Report Payment Status Filter"
                value={expStatusFilter}
                onChange={(e) => setExpStatusFilter(e.target.value as 'all' | 'paid' | 'unpaid')}
                className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">All Status (Paid &amp; Unpaid)</option>
                <option value="paid">Paid Only</option>
                <option value="unpaid">Unpaid Only</option>
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
              <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-between">
                <span className="font-semibold text-emerald-800">Paid Expenses</span>
                <span className="font-mono-num font-bold text-emerald-900">
                  {formatCurrency(detailedReportPaidTotal, lang)}
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 flex items-center justify-between">
                <span className="font-semibold text-amber-800">Unpaid / Pending Bills</span>
                <span className="font-mono-num font-bold text-amber-900">
                  {formatCurrency(detailedReportUnpaidTotal, lang)}
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 flex items-center justify-between">
                <span className="font-semibold text-rose-800">
                  Total ({detailedReportExpenses.length} entries)
                </span>
                <span className="font-mono-num font-bold text-rose-900">
                  {formatCurrency(detailedReportTotal, lang)}
                </span>
              </div>
            </div>
          </div>

          {/* Month-wise Expense Report Table */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <span className="text-xs font-bold text-slate-900">
                Month-wise Expense Report
              </span>
              <span className="text-[11px] text-slate-500">
                Click any month row to filter by that billing month
              </span>
            </div>
            <div className="md:hidden divide-y divide-slate-100">
              {monthlyExpenseReport.map(row => (
                <button
                  key={`mob-mon-${row.month}`}
                  type="button"
                  onClick={() => setExpMonthFilter(prev => (prev === row.month ? '' : row.month))}
                  className={`w-full text-left p-3.5 space-y-2 text-xs transition-colors ${
                    expMonthFilter === row.month ? 'bg-[#101B3F]/5' : 'hover:bg-slate-50/80'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-slate-900">{row.label}</div>
                      <div className="text-[10px] font-mono text-slate-500">{row.month} · {toBnNumber(row.count, lang)} entries</div>
                    </div>
                    <div className="font-mono-num font-bold text-rose-700 text-sm">
                      {formatCurrency(row.total, lang)}
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2 p-2 rounded-lg bg-slate-50 border border-slate-100 text-[10px]">
                    <div>
                      <span className="text-slate-500 block">Salary</span>
                      <span className="font-mono-num font-semibold text-slate-800">{formatCurrency(row.salaryTotal, lang)}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Paid</span>
                      <span className="font-mono-num font-semibold text-emerald-700">{formatCurrency(row.paidTotal, lang)}</span>
                    </div>
                    <div className="text-right">
                      <span className="text-slate-500 block">Unpaid</span>
                      <span className="font-mono-num font-semibold text-amber-700">{formatCurrency(row.unpaidTotal, lang)}</span>
                    </div>
                  </div>
                </button>
              ))}
              {monthlyExpenseReport.length === 0 && (
                <div className="py-10 text-center text-slate-400 text-xs">
                  {'No expenses match the selected filters.'}
                </div>
              )}
            </div>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-3 font-semibold">{'Expense Month'}</th>
                    <th className="px-4 py-3 font-semibold text-center">{'Entries'}</th>
                    <th className="px-4 py-3 font-semibold text-right">{'Staff Salary'}</th>
                    <th className="px-4 py-3 font-semibold text-right">{'Rent & Utilities'}</th>
                    <th className="px-4 py-3 font-semibold text-right">{'Other'}</th>
                    <th className="px-4 py-3 font-semibold text-right">{'Paid'}</th>
                    <th className="px-4 py-3 font-semibold text-right">{'Unpaid'}</th>
                    <th className="px-4 py-3 font-semibold text-right">{'Month Total'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {monthlyExpenseReport.map(row => (
                    <tr
                      key={row.month}
                      onClick={() => setExpMonthFilter(prev => (prev === row.month ? '' : row.month))}
                      className={`cursor-pointer transition-colors ${
                        expMonthFilter === row.month
                          ? 'bg-[#101B3F]/5'
                          : 'hover:bg-slate-50/80'
                      }`}
                    >
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900">{row.label}</div>
                        <span className="text-[10px] font-mono text-slate-500">{row.month}</span>
                      </td>
                      <td className="px-4 py-3 text-center font-mono-num text-slate-700">
                        {toBnNumber(row.count, lang)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num text-slate-700">
                        {formatCurrency(row.salaryTotal, lang)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num text-slate-700">
                        {formatCurrency(row.utilityAndRentTotal, lang)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num text-slate-700">
                        {formatCurrency(row.otherTotal, lang)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num font-semibold text-emerald-700">
                        {formatCurrency(row.paidTotal, lang)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num font-semibold text-amber-700">
                        {formatCurrency(row.unpaidTotal, lang)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num font-bold text-rose-700">
                        {formatCurrency(row.total, lang)}
                      </td>
                    </tr>
                  ))}
                  {monthlyExpenseReport.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-slate-400 text-xs">
                        {'No expenses match the selected filters.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Category Breakdown Table */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 font-bold text-xs text-slate-900">
              Category-wise Breakdown {expMonthFilter ? `— ${formatExpenseMonthLabel(expMonthFilter)} (${expMonthFilter})` : ''}
            </div>
            <div className="md:hidden divide-y divide-slate-100">
              {detailedReportCategoryMap.map(([cat, stats], idx) => {
                const pct = detailedReportTotal > 0 ? Math.round((stats.total / detailedReportTotal) * 100) : 0;
                return (
                  <div key={`mob-cat-${idx}`} className="p-3.5 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">{cat}</span>
                      <span className="font-mono-num font-bold text-rose-700">{formatCurrency(stats.total, lang)} ({toBnNumber(pct, lang)}%)</span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-600">
                      <span className="text-emerald-700 font-semibold">Paid: {formatCurrency(stats.paid, lang)}</span>
                      <span className="text-amber-700 font-semibold">Unpaid: {formatCurrency(stats.unpaid, lang)}</span>
                    </div>
                  </div>
                );
              })}
              {detailedReportCategoryMap.length === 0 && (
                <div className="py-10 text-center text-slate-400 text-xs">
                  {'No expenses in selected filters.'}
                </div>
              )}
            </div>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-3 font-semibold">{'Category'}</th>
                    <th className="px-4 py-3 font-semibold text-right">{'Paid'}</th>
                    <th className="px-4 py-3 font-semibold text-right">{'Unpaid'}</th>
                    <th className="px-4 py-3 font-semibold text-right">{'Total Spent'}</th>
                    <th className="px-4 py-3 font-semibold text-right">{'Percentage'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {detailedReportCategoryMap.map(([cat, stats], idx) => {
                    const pct = detailedReportTotal > 0 ? Math.round((stats.total / detailedReportTotal) * 100) : 0;
                    return (
                      <tr key={idx} className="hover:bg-slate-50/80 transition-colors">
                        <td className="px-4 py-3 font-semibold text-slate-900">{cat}</td>
                        <td className="px-4 py-3 text-right font-mono-num text-emerald-700 font-semibold">
                          {formatCurrency(stats.paid, lang)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-num text-amber-700 font-semibold">
                          {formatCurrency(stats.unpaid, lang)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-num font-bold text-rose-700">
                          {formatCurrency(stats.total, lang)}
                        </td>
                        <td className="px-4 py-3 text-right font-mono-num text-slate-600">
                          {toBnNumber(pct, lang)}%
                        </td>
                      </tr>
                    );
                  })}
                  {detailedReportCategoryMap.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-10 text-center text-slate-400 text-xs">
                        {'No expenses in selected filters.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Filtered Detailed Expense Ledger */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 font-bold text-xs text-slate-900">
              Detailed Expense Entries ({detailedReportExpenses.length})
            </div>
            <div className="md:hidden divide-y divide-slate-100">
              {detailedReportExpenses.map(exp => {
                const effMonth = getEffectiveExpenseMonth(exp);
                const effDate = getEffectivePaymentDate(exp);
                const effStatus = getEffectivePaymentStatus(exp);
                const staff = getExpenseStaffDisplay(exp, employees);
                return (
                  <div key={`mob-exp-${exp.id}`} className="p-3.5 space-y-1.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 truncate">{exp.category}</div>
                        <div className="text-[11px] text-slate-500">
                          {formatExpenseMonthLabel(effMonth, true)} ({effMonth}) · {effDate ? formatDate(effDate, lang) : 'Pending'}
                        </div>
                        {(staff || exp.paidTo) && (
                          <div className="text-[11px] text-slate-600 truncate">{staff || exp.paidTo}</div>
                        )}
                      </div>
                      <div className="text-right shrink-0 space-y-1">
                        <div className="font-mono-num font-bold text-rose-700">{formatCurrency(exp.amount, lang)}</div>
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-semibold text-[10px] ${
                            effStatus === 'paid'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-amber-50 text-amber-800 border border-amber-300'
                          }`}
                        >
                          {effStatus === 'paid' ? 'Paid' : 'Unpaid'}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
              {detailedReportExpenses.length === 0 && (
                <div className="py-10 text-center text-slate-400 text-xs">
                  No detailed expense entries match the selected filters.
                </div>
              )}
            </div>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Expense Month</th>
                    <th className="px-4 py-2.5 font-semibold">Payment Date</th>
                    <th className="px-4 py-2.5 font-semibold">Category</th>
                    <th className="px-4 py-2.5 font-semibold">Staff / Paid To</th>
                    <th className="px-4 py-2.5 font-semibold">Status</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {detailedReportExpenses.map(exp => {
                    const effMonth = getEffectiveExpenseMonth(exp);
                    const effDate = getEffectivePaymentDate(exp);
                    const effStatus = getEffectivePaymentStatus(exp);
                    const staff = getExpenseStaffDisplay(exp, employees);
                    return (
                      <tr key={exp.id} className="hover:bg-slate-50/80">
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          <span className="font-semibold text-slate-900">{formatExpenseMonthLabel(effMonth, true)}</span>{' '}
                          <span className="text-[10px] font-mono text-slate-500">({effMonth})</span>
                        </td>
                        <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">
                          {effDate ? formatDate(effDate, lang) : 'Pending'}
                        </td>
                        <td className="px-4 py-2.5 font-semibold text-slate-900">{exp.category}</td>
                        <td className="px-4 py-2.5 text-slate-700">{staff || exp.paidTo || '—'}</td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          {effStatus === 'paid' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold text-[11px]">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Paid</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-300 font-semibold text-[11px]">
                              <Clock className="w-3 h-3" />
                              <span>Unpaid</span>
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono-num font-bold text-rose-700 whitespace-nowrap">
                          {formatCurrency(exp.amount, lang)}
                        </td>
                      </tr>
                    );
                  })}
                  {detailedReportExpenses.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-400 text-xs">
                        No detailed expense entries match the selected filters.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {reportTab === 'dues' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs space-y-3">
            <div className="flex justify-between items-center pb-2 border-b">
              <span className="font-bold text-slate-900 text-xs">{'Customer Due'}</span>
              <span className="font-bold font-mono-num text-amber-800 text-sm">{formatCurrency(totalCustomerDue, lang)}</span>
            </div>
            <div className="divide-y max-h-60 overflow-y-auto text-xs">
              {customers.filter(c => c.currentDue > 0).map(c => (
                <div key={c.id} className="py-2 flex justify-between">
                  <span className="text-slate-800 font-medium">{c.name}</span>
                  <span className="font-mono-num font-bold text-amber-800">{formatCurrency(c.currentDue, lang)}</span>
                </div>
              ))}
              {customers.filter(c => c.currentDue > 0).length === 0 && (
                <div className="py-8 text-center text-slate-400 text-xs">
                  {'No outstanding customer dues.'}
                </div>
              )}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs space-y-3">
            <div className="flex justify-between items-center pb-2 border-b">
              <span className="font-bold text-slate-900 text-xs">{'Supplier Due'}</span>
              <span className="font-bold font-mono-num text-rose-800 text-sm">{formatCurrency(totalSupplierDue, lang)}</span>
            </div>
            <div className="divide-y max-h-60 overflow-y-auto text-xs">
              {suppliers.filter(s => s.currentDue > 0).map(s => (
                <div key={s.id} className="py-2 flex justify-between">
                  <span className="text-slate-800 font-medium">{s.company}</span>
                  <span className="font-mono-num font-bold text-rose-800">{formatCurrency(s.currentDue, lang)}</span>
                </div>
              ))}
              {suppliers.filter(s => s.currentDue > 0).length === 0 && (
                <div className="py-8 text-center text-slate-400 text-xs">
                  {'No outstanding supplier dues.'}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Apparel Variants Report Tab */}
      {reportTab === 'variants' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Size Breakdown */}
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs space-y-3">
              <h3 className="text-xs font-bold text-slate-900 border-b pb-2 flex items-center justify-between">
                <span>Top Selling Clothing Sizes</span>
                <span className="text-[11px] text-slate-500 font-normal">By volume (pcs)</span>
              </h3>

              <div className="space-y-2">
                {sizePerformanceMap.length > 0 ? (
                  sizePerformanceMap.map(([size, stat]) => {
                    const totalUnits = sizePerformanceMap.reduce((s, [, st]) => s + st.qty, 0);
                    const pct = totalUnits > 0 ? Math.round((stat.qty / totalUnits) * 100) : 0;

                    return (
                      <div key={size} className="space-y-1 text-xs">
                        <div className="flex justify-between items-center font-mono">
                          <span className="font-bold text-slate-900">Size: {size}</span>
                          <span className="font-semibold text-slate-700">
                            {stat.qty} pcs ({pct}%) · {formatCurrency(stat.revenue, lang)}
                          </span>
                        </div>
                        <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                          <div
                            className="bg-purple-600 h-2 rounded-full transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <div className="text-slate-400 text-xs py-6 text-center">
                    No variant sales recorded yet in selected period.
                  </div>
                )}
              </div>
            </div>

            {/* Color Breakdown */}
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs space-y-3">
              <h3 className="text-xs font-bold text-slate-900 border-b pb-2 flex items-center justify-between">
                <span>Top Selling Apparel Colors</span>
                <span className="text-[11px] text-slate-500 font-normal">By volume (pcs)</span>
              </h3>

              <div className="space-y-2">
                {colorPerformanceMap.length > 0 ? (
                  colorPerformanceMap.map(([color, stat]) => {
                    const totalUnits = colorPerformanceMap.reduce((s, [, st]) => s + st.qty, 0);
                    const pct = totalUnits > 0 ? Math.round((stat.qty / totalUnits) * 100) : 0;

                    return (
                      <div key={color} className="space-y-1 text-xs">
                        <div className="flex justify-between items-center">
                          <span className="font-bold text-slate-900">{color}</span>
                          <span className="font-semibold text-slate-700 font-mono">
                            {stat.qty} pcs ({pct}%) · {formatCurrency(stat.revenue, lang)}
                          </span>
                        </div>
                        <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden">
                          <div
                            className="bg-indigo-600 h-2 rounded-full transition-all"
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <div className="text-slate-400 text-xs py-6 text-center">
                    No variant sales recorded yet in selected period.
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Top Selling Variants Table */}
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="p-3 border-b border-slate-200 bg-slate-50 font-bold text-xs text-slate-900">
              Detailed Variant Sales &amp; Profit Report
            </div>
            <div className="md:hidden divide-y divide-slate-100">
              {variantSalesList.map((v, i) => (
                <div key={`mob-var-${i}`} className="p-3.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 truncate">{v.name}</div>
                    <div className="text-[11px] font-mono text-purple-700 truncate">{v.variantDetails}</div>
                    <div className="text-[10px] font-mono text-slate-500">{v.sku} · {v.qty} pcs</div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono-num font-bold text-slate-900">{formatCurrency(v.revenue, lang)}</div>
                    <div className="text-[11px] font-mono-num font-bold text-emerald-700">Net: {formatCurrency(v.profit, lang)}</div>
                  </div>
                </div>
              ))}
              {variantSalesList.length === 0 && (
                <div className="py-8 text-center text-xs text-slate-400">
                  No apparel variant sales found for this period.
                </div>
              )}
            </div>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="py-2.5 px-3">Product Name</th>
                    <th className="py-2.5 px-3">Variant (Color / Size)</th>
                    <th className="py-2.5 px-3">SKU</th>
                    <th className="py-2.5 px-3 text-center">Units Sold</th>
                    <th className="py-2.5 px-3 text-right">Revenue</th>
                    <th className="py-2.5 px-3 text-right">Net Profit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {variantSalesList.map((v, i) => (
                    <tr key={i} className="hover:bg-slate-50">
                      <td className="py-2 px-3 font-semibold text-slate-900">{v.name}</td>
                      <td className="py-2 px-3 font-mono text-purple-700">{v.variantDetails}</td>
                      <td className="py-2 px-3 font-mono text-slate-500">{v.sku}</td>
                      <td className="py-2 px-3 text-center font-bold font-mono">{v.qty} pcs</td>
                      <td className="py-2 px-3 text-right font-mono-num font-bold text-slate-900">
                        {formatCurrency(v.revenue, lang)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono-num font-bold text-emerald-700">
                        {formatCurrency(v.profit, lang)}
                      </td>
                    </tr>
                  ))}
                  {variantSalesList.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-xs text-slate-400">
                        No apparel variant sales found for this period.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Below Minimum Safe Price Audit Report Tab */}
      {reportTab === 'below_floor' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div>
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-1.5">
                <ShieldAlert className="w-4 h-4 text-rose-600" />
                <span>Below Minimum Safe Price Sales Audit</span>
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Immutable log of POS sales authorized below product minimum safe price with Admin approval, reason, and variance.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-slate-400" />
                <input
                  type="text"
                  value={belowFloorSearch}
                  onChange={e => setBelowFloorSearch(e.target.value)}
                  placeholder="Search invoice, product, approver..."
                  className="pl-8 pr-3 py-1.5 border border-slate-200 rounded-lg bg-slate-50/70"
                />
              </div>
              <div className="px-3 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 font-semibold">
                Total Floor Variance:{' '}
                <span className="font-mono-num font-bold text-rose-700">
                  {formatCurrency(belowFloorTotalLoss, lang)}
                </span>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="md:hidden divide-y divide-slate-100">
              {filteredBelowFloorApprovals.map(rec => {
                const variance = Math.max(0, (rec.originalMinSafePrice - rec.actualSellingPrice) * rec.quantity);
                return (
                  <div key={`mob-bf-${rec.id}`} className="p-3.5 space-y-2 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono font-bold text-[#0B2A6B]">{rec.invoiceNumber}</div>
                        <div className="font-bold text-slate-900 truncate">{rec.productName} (×{rec.quantity})</div>
                        <div className="text-[11px] text-slate-500">{formatDate(rec.approvedAt || rec.createdAt, lang)}</div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono-num font-bold text-rose-800">-{formatCurrency(variance, lang)}</div>
                        <div className="text-[10px] text-slate-500 font-mono-num">
                          {formatCurrency(rec.actualSellingPrice, lang)} vs {formatCurrency(rec.originalMinSafePrice, lang)}
                        </div>
                      </div>
                    </div>
                    <div className="text-[11px] text-slate-700 bg-rose-50/60 border border-rose-100 rounded-lg p-2">
                      <div><span className="font-semibold">Reason:</span> {rec.reasonForApproval}</div>
                      <div className="text-slate-500 mt-0.5">
                        Approved by <strong className="text-slate-700">{rec.approvedByName}</strong> ({rec.approvedByRole})
                        {rec.requestedByName ? ` · Req: ${rec.requestedByName}` : ''}
                      </div>
                    </div>
                  </div>
                );
              })}
              {filteredBelowFloorApprovals.length === 0 && (
                <div className="py-12 text-center text-slate-400 text-xs">
                  No below-floor sales approvals recorded in selected range.
                </div>
              )}
            </div>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs min-w-[960px]">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3.5 py-3 font-semibold">Invoice No</th>
                    <th className="px-3.5 py-3 font-semibold">Product Name</th>
                    <th className="px-3.5 py-3 font-semibold text-center">Qty</th>
                    <th className="px-3.5 py-3 font-semibold text-right">Min Safe Price</th>
                    <th className="px-3.5 py-3 font-semibold text-right">Actual Price</th>
                    <th className="px-3.5 py-3 font-semibold text-right">Variance / Loss</th>
                    <th className="px-3.5 py-3 font-semibold">Reason for Approval</th>
                    <th className="px-3.5 py-3 font-semibold">Approved By</th>
                    <th className="px-3.5 py-3 font-semibold">Requested By</th>
                    <th className="px-3.5 py-3 font-semibold">Approved At</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredBelowFloorApprovals.map(rec => {
                    const variance = Math.max(0, (rec.originalMinSafePrice - rec.actualSellingPrice) * rec.quantity);
                    return (
                      <tr key={rec.id} className="hover:bg-rose-50/30 transition-colors">
                        <td className="px-3.5 py-3 font-mono font-bold text-[#0B2A6B]">
                          {rec.invoiceNumber}
                        </td>
                        <td className="px-3.5 py-3 font-semibold text-slate-900">
                          {rec.productName}
                        </td>
                        <td className="px-3.5 py-3 text-center font-mono-num font-bold text-slate-800">
                          {rec.quantity}
                        </td>
                        <td className="px-3.5 py-3 text-right font-mono-num text-slate-600">
                          {formatCurrency(rec.originalMinSafePrice, lang)}
                        </td>
                        <td className="px-3.5 py-3 text-right font-mono-num font-bold text-rose-700">
                          {formatCurrency(rec.actualSellingPrice, lang)}
                        </td>
                        <td className="px-3.5 py-3 text-right font-mono-num font-bold text-rose-800">
                          -{formatCurrency(variance, lang)}
                        </td>
                        <td className="px-3.5 py-3 text-slate-700 max-w-[220px]">
                          {rec.reasonForApproval}
                        </td>
                        <td className="px-3.5 py-3 whitespace-nowrap">
                          <div className="font-semibold text-slate-900">{rec.approvedByName}</div>
                          <span className="text-[10px] uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-mono">
                            {rec.approvedByRole}
                          </span>
                        </td>
                        <td className="px-3.5 py-3 text-slate-600 whitespace-nowrap">
                          {rec.requestedByName || '—'}
                        </td>
                        <td className="px-3.5 py-3 text-slate-500 font-mono text-[11px] whitespace-nowrap">
                          {formatDate(rec.approvedAt || rec.createdAt, lang)}
                        </td>
                      </tr>
                    );
                  })}
                  {filteredBelowFloorApprovals.length === 0 && (
                    <tr>
                      <td colSpan={10} className="py-12 text-center text-slate-400 text-xs">
                        No below-floor sales approvals recorded in selected range.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
