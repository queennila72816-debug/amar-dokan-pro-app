import React, { useState, useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { useTranslation } from '../../i18n';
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
  translateExpenseCategoryLabel,
} from '../../utils/expenseHelpers';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import { PageHeader, KpiCard, ActionButton, FilterChipGroup } from '../ui';
import {
  AlertTriangle,
  TrendingUp,
  Download,
  Printer,
  CheckCircle2,
  Clock,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Search,
} from 'lucide-react';
import {
  createSalesRangeMatcher,
  matchesBranchFilter,
  resolveBranchScope,
  SalesHistoryDateRange,
} from '../../utils/dashboardMetrics';

export const ReportsView: React.FC = () => {
  const {
    sales,
    saleReturns,
    purchases,
    expenses,
    employees,
    accounts,
    products,
    customers,
    suppliers,
    settings,
    branches,
    authorizedBranches,
    activeBranchId,
    hasPermission,
    belowFloorApprovals,
    isDataRefreshing,
    dataLoadErrors,
    refreshAllData,
  } = useApp();
  const feedback = useActionFeedback();
  const { language: lang, bi, formatNum, formatMoney, paymentLabel, statusLabel } = useTranslation();
  const canExportReport = hasPermission('profit_loss_reports', 'export') || hasPermission('sales_reports', 'export');

  const authorizedBranchIds = useMemo(
    () => (authorizedBranches.length > 0 ? authorizedBranches : branches).map(b => b.id),
    [authorizedBranches, branches]
  );
  const branchScope = useMemo(
    () => resolveBranchScope({ branches, activeBranchId, authorizedBranchIds }),
    [branches, activeBranchId, authorizedBranchIds]
  );
  const activeBranch = branchScope.activeBranch || branches[0];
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

  const getDateRangeLabel = (range: typeof dateRange) => {
    switch (range) {
      case 'today':
        return bi('TODAY', 'আজ');
      case '7days':
        return bi('7 DAYS', '৭ দিন');
      case 'month':
        return bi('THIS MONTH', 'এই মাস');
      case 'year':
        return bi('THIS YEAR', 'এই বছর');
      default:
        return bi('ALL TIME', 'সর্বমোট');
    }
  };

  // Authoritative Asia/Dhaka date matcher & branch isolation
  const mappedRange: SalesHistoryDateRange =
    dateRange === '7days' ? '7d' : dateRange === 'month' ? 'this_month' : dateRange;

  const matchesTopDateRange = useMemo(
    () => createSalesRangeMatcher(mappedRange),
    [mappedRange]
  );

  const branchSales = useMemo(
    () =>
      sales.filter(s =>
        matchesBranchFilter(
          s.branchId,
          branchScope.effectiveBranchId,
          branchScope.mainBranchId,
          { authorizedBranchIds: branchScope.authorizedBranchIds }
        )
      ),
    [sales, branchScope]
  );

  const filteredSales = useMemo(
    () =>
      branchSales.filter(
        s => matchesTopDateRange(s.date) && s.status !== 'voided' && s.status !== 'returned'
      ),
    [branchSales, matchesTopDateRange]
  );

  const filteredPurchases = useMemo(
    () =>
      purchases.filter(
        p =>
          matchesBranchFilter(
            p.branchId,
            branchScope.effectiveBranchId,
            branchScope.mainBranchId,
            { authorizedBranchIds: branchScope.authorizedBranchIds }
          ) && matchesTopDateRange(p.date)
      ),
    [purchases, branchScope, matchesTopDateRange]
  );

  const branchExpenses = useMemo(
    () =>
      expenses.filter(e =>
        matchesBranchFilter(
          e.branchId,
          branchScope.effectiveBranchId,
          branchScope.mainBranchId,
          { authorizedBranchIds: branchScope.authorizedBranchIds }
        )
      ),
    [expenses, branchScope]
  );

  const filteredExpenses = useMemo(
    () => branchExpenses.filter(e => matchesTopDateRange(e.date)),
    [branchExpenses, matchesTopDateRange]
  );

  const returnQtyBySaleAndProduct = useMemo(() => {
    const outer = new Map<string, Map<string, number>>();
    for (const ret of saleReturns) {
      if (!ret.saleId || !Array.isArray(ret.items)) continue;
      let inner = outer.get(ret.saleId);
      if (!inner) {
        inner = new Map<string, number>();
        outer.set(ret.saleId, inner);
      }
      for (const it of ret.items) {
        if (!it.productId) continue;
        inner.set(it.productId, (inner.get(it.productId) || 0) + Math.max(0, Number(it.quantity || 0)));
      }
    }
    return outer;
  }, [saleReturns]);

  // Financial Metrics (memoized, deducting partial returns from revenue & COGS)
  const { totalSalesRevenue, totalCOGS, grossProfit, totalExpensesAmount, netProfit } = useMemo(() => {
    let rev = 0;
    let cogs = 0;
    for (let i = 0; i < filteredSales.length; i++) {
      const s = filteredSales[i];
      rev += Math.max(0, s.total - (s.refundedAmount || 0));
      let saleOrigCogs = 0;
      const retMap = returnQtyBySaleAndProduct.get(s.id);
      if (retMap && retMap.size > 0) {
        const remRet = new Map(retMap);
        for (let j = 0; j < s.items.length; j++) {
          const it = s.items[j];
          const retAvail = remRet.get(it.productId) || 0;
          const used = Math.min(Math.max(0, it.quantity), retAvail);
          if (used > 0) remRet.set(it.productId, retAvail - used);
          cogs += (it.purchasePrice || 0) * Math.max(0, it.quantity - used);
        }
      } else {
        for (let j = 0; j < s.items.length; j++) {
          saleOrigCogs += (s.items[j].purchasePrice || 0) * (s.items[j].quantity || 0);
        }
        const refunded = Math.max(0, s.refundedAmount || 0);
        if (refunded > 0 && (s.total || 0) > 0) {
          const ratio = Math.max(0, 1 - Math.min(1, refunded / s.total));
          cogs += saleOrigCogs * ratio;
        } else {
          cogs += saleOrigCogs;
        }
      }
    }
    let exp = 0;
    for (let i = 0; i < filteredExpenses.length; i++) {
      exp += filteredExpenses[i].amount;
    }
    const gp = rev - cogs;
    return {
      totalSalesRevenue: Math.round(rev * 100) / 100,
      totalCOGS: Math.round(cogs * 100) / 100,
      grossProfit: Math.round(gp * 100) / 100,
      totalExpensesAmount: Math.round(exp * 100) / 100,
      netProfit: Math.round((gp - exp) * 100) / 100,
    };
  }, [filteredSales, filteredExpenses, returnQtyBySaleAndProduct]);

  // Stock Valuation (branch-scoped & exclude archived/inactive products)
  const activeProducts = useMemo(
    () =>
      products.filter(
        p =>
          p.isActive !== false &&
          matchesBranchFilter(
            p.branchId,
            branchScope.effectiveBranchId,
            branchScope.mainBranchId,
            {
              includeUnassignedOnNonMain: true,
              authorizedBranchIds: branchScope.authorizedBranchIds,
            }
          )
      ),
    [products, branchScope]
  );
  const { stockCostValue, stockSaleValue } = useMemo(() => {
    let cost = 0;
    let saleVal = 0;
    for (let i = 0; i < activeProducts.length; i++) {
      const p = activeProducts[i];
      cost += p.currentStock * p.purchasePrice;
      saleVal += p.currentStock * p.salePrice;
    }
    return { stockCostValue: cost, stockSaleValue: saleVal };
  }, [activeProducts]);

  const branchCustomers = useMemo(
    () =>
      customers.filter(c =>
        matchesBranchFilter(
          c.branchId,
          branchScope.effectiveBranchId,
          branchScope.mainBranchId,
          { authorizedBranchIds: branchScope.authorizedBranchIds }
        )
      ),
    [customers, branchScope]
  );
  const branchSuppliers = useMemo(
    () =>
      suppliers.filter(s =>
        matchesBranchFilter(
          s.branchId,
          branchScope.effectiveBranchId,
          branchScope.mainBranchId,
          { authorizedBranchIds: branchScope.authorizedBranchIds }
        )
      ),
    [suppliers, branchScope]
  );

  // Customer & Supplier Dues
  const totalCustomerDue = useMemo(
    () => branchCustomers.reduce((sum, c) => sum + c.currentDue, 0),
    [branchCustomers]
  );
  const totalSupplierDue = useMemo(
    () => branchSuppliers.reduce((sum, s) => sum + s.currentDue, 0),
    [branchSuppliers]
  );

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
    branchExpenses.forEach(e => {
      if (e.category?.trim()) set.add(e.category.trim());
    });
    return Array.from(set);
  }, [branchExpenses]);

  const expenseReportStaffList = useMemo(() => {
    const set = new Set<string>();
    employees.forEach(emp => {
      if (emp.name?.trim()) set.add(emp.name.trim());
    });
    branchExpenses.forEach(e => {
      const s = getExpenseStaffDisplay(e, employees);
      if (s) set.add(s);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [employees, branchExpenses]);

  const detailedReportExpenses = useMemo(() => {
    const monthNorm = parseYearMonth(expMonthFilter);
    return branchExpenses.filter(e => {
      if (expUseTopDateRange && !matchesTopDateRange(e.date)) return false;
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
    branchExpenses,
    employees,
    expUseTopDateRange,
    matchesTopDateRange,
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
    () => buildMonthlyExpenseReport(detailedReportExpenses, lang),
    [detailedReportExpenses, lang]
  );

  const filteredBelowFloorApprovals = useMemo(() => {
    const q = belowFloorSearch.trim().toLowerCase();
    return belowFloorApprovals.filter(rec => {
      if (
        !matchesBranchFilter(
          rec.branchId,
          branchScope.effectiveBranchId,
          branchScope.mainBranchId,
          { authorizedBranchIds: branchScope.authorizedBranchIds }
        )
      ) {
        return false;
      }
      if (!matchesTopDateRange(rec.approvedAt || rec.createdAt)) return false;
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
  }, [belowFloorApprovals, branchScope, matchesTopDateRange, belowFloorSearch]);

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
      feedback.showWarning(
        bi('Permission Denied', 'অনুমতি নেই'),
        bi('Your role does not have report export permission.', 'আপনার ভূমিকার রিপোর্ট রপ্তানি করার অনুমতি নেই।')
      );
      return;
    }
    const rangeLabel = getDateRangeLabel(dateRange);
    if (reportTab === 'pnl') {
      const rows = [
        [bi('Business Name', 'ব্যবসার নাম'), biz.shopName],
        [bi('Branch', 'শাখা'), biz.branchName || bi('Main', 'প্রধান')],
        [bi('Financial Profit & Loss Statement', 'আর্থিক লাভ-ক্ষতির বিবরণী')],
        [bi('Generated Date', 'তৈরির তারিখ'), new Date().toLocaleString(lang === 'bn' ? 'bn-BD' : 'en-US')],
        [bi('Period', 'সময়কাল'), rangeLabel],
        [''],
        [bi('Metric', 'বিবরণ'), bi('Amount (BDT)', 'পরিমাণ (টাকা)')],
        [bi('Total Sales Revenue', 'মোট বিক্রয় আয়'), totalSalesRevenue],
        [bi('Cost of Goods Sold (COGS)', 'বিক্রীত পণ্যের ক্রয়মূল্য'), totalCOGS],
        [bi('Gross Profit', 'মোট মুনাফা'), grossProfit],
        [bi('Total Operating Expenses', 'মোট পরিচালন খরচ'), totalExpensesAmount],
        [bi('Net Profit', 'নিট মুনাফা'), netProfit],
        [''],
        [bi('Total Customer Due Outstanding', 'গ্রাহকের মোট বকেয়া'), totalCustomerDue],
        [bi('Total Supplier Due Payable', 'সরবরাহকারীর মোট পাওনা'), totalSupplierDue],
        [bi('Inventory Cost Valuation', 'মজুদ পণ্যের ক্রয়মূল্য'), stockCostValue],
        [bi('Inventory Retail Valuation', 'মজুদ পণ্যের বিক্রয়মূল্য'), stockSaleValue],
      ];
      exportToCSV(`pnl-report-${Date.now()}`, rows);
      feedback.showSuccess(
        bi('CSV Exported', 'CSV রপ্তানি সম্পন্ন'),
        bi('Profit & Loss statement downloaded.', 'লাভ-ক্ষতির বিবরণী ডাউনলোড হয়েছে।')
      );
    } else if (reportTab === 'products') {
      if (productSalesMap.length === 0) {
        feedback.showWarning(
          bi('Nothing to export', 'রপ্তানি করার কিছু নেই'),
          bi('No product sales found in the selected period.', 'নির্বাচিত সময়ে কোনো পণ্য বিক্রয় পাওয়া যায়নি।')
        );
        return;
      }
      const rows = [
        [bi('Business Name', 'ব্যবসার নাম'), biz.shopName],
        [bi('Product-wise Sales & Profit Report', 'পণ্যভিত্তিক বিক্রয় ও মুনাফার রিপোর্ট')],
        [bi('Product Name', 'পণ্যের নাম'), bi('Sold Quantity', 'বিক্রীত পরিমাণ'), bi('Revenue Generated', 'মোট আয়'), bi('Net Profit Margin', 'নিট মুনাফা')],
        ...productSalesMap.map(p => [p.name, p.qty, p.revenue, p.profit]),
      ];
      exportToCSV(`product-sales-${Date.now()}`, rows);
      feedback.showSuccess(
        bi('CSV Exported', 'CSV রপ্তানি সম্পন্ন'),
        bi(`Exported ${productSalesMap.length} product rows.`, `${formatNum(productSalesMap.length)}টি পণ্যের সারি রপ্তানি হয়েছে।`)
      );
    } else if (reportTab === 'expenses') {
      if (detailedReportExpenses.length === 0) {
        feedback.showWarning(
          bi('Nothing to export', 'রপ্তানি করার কিছু নেই'),
          bi('No expense entries match the current filters.', 'বর্তমান ফিল্টারে কোনো খরচের এন্ট্রি পাওয়া যায়নি।')
        );
        return;
      }
      const rows = [
        [bi('Business Name', 'ব্যবসার নাম'), biz.shopName],
        [bi('Month-wise & Category Expense Report', 'মাসভিত্তিক ও খাতভিত্তিক খরচের রিপোর্ট')],
        [bi('Expense Month Filter', 'খরচের মাস ফিল্টার'), expMonthFilter || bi('All Billing Months', 'সকল বিলিং মাস')],
        [''],
        [bi('Month-wise Summary', 'মাসভিত্তিক সারসংক্ষেপ')],
        [
          bi('Billing Month', 'বিলিং মাস'),
          bi('Month Code', 'মাস কোড'),
          bi('Entries', 'এন্ট্রি'),
          bi('Staff Salary', 'কর্মীদের বেতন'),
          bi('Rent & Utilities', 'ভাড়া ও ইউটিলিটি'),
          bi('Other Expenses', 'অন্যান্য খরচ'),
          bi('Paid Total', 'মোট পরিশোধ'),
          bi('Unpaid Total', 'মোট অপরিশোধিত'),
          bi('Total Expense', 'মোট খরচ'),
        ],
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
        [bi('Category Breakdown', 'খাতভিত্তিক বিবরণ')],
        [bi('Category', 'খাত'), bi('Paid Amount', 'পরিশোধিত পরিমাণ'), bi('Unpaid Amount', 'অপরিশোধিত পরিমাণ'), bi('Total Spent', 'মোট খরচ')],
        ...detailedReportCategoryMap.map(([cat, stats]) => [translateExpenseCategoryLabel(cat, lang), stats.paid, stats.unpaid, stats.total]),
        [''],
        [bi('Detailed Expense Entries', 'বিস্তারিত খরচের এন্ট্রি')],
        [
          bi('Expense Month', 'খরচের মাস'),
          bi('Payment Date', 'পরিশোধের তারিখ'),
          bi('Category', 'খাত'),
          bi('Staff Member', 'কর্মী'),
          bi('Paid To', 'প্রাপক'),
          bi('Status', 'অবস্থা'),
          bi('Account', 'অ্যাকাউন্ট'),
          bi('Amount', 'পরিমাণ'),
          bi('Note', 'নোট'),
        ],
        ...detailedReportExpenses.map(e => [
          getEffectiveExpenseMonth(e),
          getEffectivePaymentDate(e) || bi('Pending', 'বকেয়া'),
          translateExpenseCategoryLabel(e.category, lang),
          getExpenseStaffDisplay(e, employees) || '—',
          e.paidTo || '—',
          statusLabel(getEffectivePaymentStatus(e)),
          accounts.find(a => a.id === e.accountId)?.name || paymentLabel(e.paymentMethod),
          e.amount,
          e.note || '',
        ]),
      ];
      exportToCSV(`expense-report-${expMonthFilter || 'all'}-${Date.now()}`, rows);
      feedback.showSuccess(
        bi('CSV Exported', 'CSV রপ্তানি সম্পন্ন'),
        bi(`Exported ${detailedReportExpenses.length} expense entries.`, `${formatNum(detailedReportExpenses.length)}টি খরচের এন্ট্রি রপ্তানি হয়েছে।`)
      );
    } else if (reportTab === 'variants') {
      if (variantSalesList.length === 0) {
        feedback.showWarning(
          bi('Nothing to export', 'রপ্তানি করার কিছু নেই'),
          bi('No variant sales found in the selected period.', 'নির্বাচিত সময়ে কোনো ভ্যারিয়েন্ট বিক্রয় পাওয়া যায়নি।')
        );
        return;
      }
      const rows = [
        [bi('Business Name', 'ব্যবসার নাম'), biz.shopName],
        [bi('Apparel Variant Sales & Profit Report', 'পোশাক ভ্যারিয়েন্ট বিক্রয় ও মুনাফা রিপোর্ট')],
        [bi('Period', 'সময়কাল'), rangeLabel],
        [bi('Product Name', 'পণ্যের নাম'), bi('Variant (Color / Size)', 'ভ্যারিয়েন্ট (রঙ / সাইজ)'), 'SKU', bi('Units Sold', 'বিক্রীত ইউনিট'), bi('Revenue', 'মোট আয়'), bi('Net Profit', 'নিট মুনাফা')],
        ...variantSalesList.map(v => [v.name, v.variantDetails, v.sku, v.qty, v.revenue, v.profit]),
      ];
      exportToCSV(`variant-sales-${Date.now()}`, rows);
      feedback.showSuccess(
        bi('CSV Exported', 'CSV রপ্তানি সম্পন্ন'),
        bi(`Exported ${variantSalesList.length} variant rows.`, `${formatNum(variantSalesList.length)}টি ভ্যারিয়েন্ট সারি রপ্তানি হয়েছে।`)
      );
    } else if (reportTab === 'dues') {
      const dueCustomers = branchCustomers.filter(c => c.currentDue > 0);
      const dueSuppliers = branchSuppliers.filter(s => s.currentDue > 0);
      const rows = [
        [bi('Business Name', 'ব্যবসার নাম'), biz.shopName],
        [bi('Receivable & Payable Due Report', 'প্রাপ্য ও প্রদেয় বাকি রিপোর্ট')],
        [bi('Total Customer Receivable Due', 'গ্রাহকের নিকট মোট প্রাপ্য'), totalCustomerDue],
        [bi('Total Supplier Payable Due', 'সরবরাহকারীকে মোট প্রদেয়'), totalSupplierDue],
        [''],
        [bi('Customer Dues', 'গ্রাহকের বাকি'), bi('Phone', 'ফোন'), bi('Due Amount', 'বাকির পরিমাণ')],
        ...dueCustomers.map(c => [c.name, c.mobile, c.currentDue]),
        [''],
        [bi('Supplier Dues', 'সরবরাহকারীর পাওনা'), bi('Mobile', 'মোবাইল'), bi('Payable Amount', 'প্রদেয় পরিমাণ')],
        ...dueSuppliers.map(s => [s.company, s.mobile, s.currentDue]),
      ];
      exportToCSV(`due-balance-sheet-${Date.now()}`, rows);
      feedback.showSuccess(
        bi('CSV Exported', 'CSV রপ্তানি সম্পন্ন'),
        bi('Receivable & payable summary downloaded.', 'প্রাপ্য ও প্রদেয় সারসংক্ষেপ ডাউনলোড হয়েছে।')
      );
    } else if (reportTab === 'below_floor') {
      if (filteredBelowFloorApprovals.length === 0) {
        feedback.showWarning(
          bi('Nothing to export', 'রপ্তানি করার কিছু নেই'),
          bi('No below-floor approval logs found.', 'সর্বনিম্ন মূল্যের নিচে অনুমোদিত বিক্রয়ের কোনো লগ পাওয়া যায়নি।')
        );
        return;
      }
      const rows = [
        [bi('Business Name', 'ব্যবসার নাম'), biz.shopName],
        [bi('Below Minimum Safe Price Sales Audit Report', 'সর্বনিম্ন নিরাপদ মূল্যের নিচে বিক্রয় অডিট রিপোর্ট')],
        [bi('Period', 'সময়কাল'), rangeLabel],
        [
          bi('Invoice No', 'চালান নং'),
          bi('Product Name', 'পণ্যের নাম'),
          bi('Qty', 'পরিমাণ'),
          bi('Min Safe Price', 'সর্বনিম্ন নিরাপদ মূল্য'),
          bi('Actual Selling Price', 'প্রকৃত বিক্রয়মূল্য'),
          bi('Variance/Loss', 'পার্থক্য/ক্ষতি'),
          bi('Reason for Approval', 'অনুমোদনের কারণ'),
          bi('Approved By', 'অনুমোদনকারী'),
          bi('Role', 'ভূমিকা'),
          bi('Requested By', 'অনুরোধকারী'),
          bi('Approved At', 'অনুমোদনের সময়'),
        ],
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
      feedback.showSuccess(
        bi('CSV Exported', 'CSV রপ্তানি সম্পন্ন'),
        bi(`Exported ${filteredBelowFloorApprovals.length} approval records.`, `${formatNum(filteredBelowFloorApprovals.length)}টি অনুমোদন রেকর্ড রপ্তানি হয়েছে।`)
      );
    } else {
      feedback.showWarning(
        bi('Switch Tab to Export', 'রপ্তানি করতে ট্যাব পরিবর্তন করুন'),
        bi('Select P&L, Products, Variants, Expenses, Dues, or Audit tab to export CSV.', 'CSV রপ্তানি করতে লাভ-ক্ষতি, পণ্য, ভ্যারিয়েন্ট, খরচ, বাকি বা অডিট ট্যাব নির্বাচন করুন।')
      );
    }
  };

  const handlePrintReport = () => {
    const periodLabel = getDateRangeLabel(dateRange);
    const localizedSettings = { ...settings, language: lang };
    const notifyPrint = (res: any, reportLabel: string) => {
      if (res?.opened) {
        feedback.showInfo(bi('Print dialog opened', 'প্রিন্ট ডায়ালগ খোলা হয়েছে'), reportLabel, 'report_print_dialog');
      } else if (res && !res.cancelled) {
        feedback.showError(
          bi('Report Print Failed', 'রিপোর্ট প্রিন্ট ব্যর্থ হয়েছে'),
          res.error || bi('Could not open system print dialog.', 'সিস্টেম প্রিন্ট ডায়ালগ খোলা যায়নি।'),
          { onRetry: handlePrintReport }
        );
      }
    };

    if (reportTab === 'products') {
      const title = bi('Product-wise Sales & Profit Report', 'পণ্যভিত্তিক বিক্রয় ও মুনাফা রিপোর্ট');
      const res = printFinancialReport(
        title,
        periodLabel,
        productSalesMap.map(p => ({
          label: `${p.name} (${formatNum(p.qty)} ${bi('pcs', 'টি')})`,
          value: `${formatCurrency(p.revenue, lang)} (${bi('Net:', 'নিট:')} ${formatCurrency(p.profit, lang)})`,
        })),
        localizedSettings,
        activeBranch
      );
      notifyPrint(res, title);
      return;
    }

    if (reportTab === 'variants') {
      const title = bi('Size & Color Variant Sales Report', 'সাইজ ও রঙ ভ্যারিয়েন্ট বিক্রয় রিপোর্ট');
      const res = printFinancialReport(
        title,
        periodLabel,
        variantSalesList.map(v => ({
          label: `${v.name} — ${v.variantDetails} (${formatNum(v.qty)} ${bi('pcs', 'টি')})`,
          value: `${formatCurrency(v.revenue, lang)} (${bi('Net:', 'নিট:')} ${formatCurrency(v.profit, lang)})`,
        })),
        localizedSettings,
        activeBranch
      );
      notifyPrint(res, title);
      return;
    }

    if (reportTab === 'expenses') {
      const expenseScopeLabel = expMonthFilter
        ? `${formatExpenseMonthLabel(expMonthFilter, false, lang)} (${expMonthFilter})`
        : expUseTopDateRange
        ? periodLabel
        : bi('ALL BILLING MONTHS', 'সকল বিলিং মাস');
      const title = bi('Month-wise & Operating Expense Report', 'মাসভিত্তিক ও পরিচালন খরচ রিপোর্ট');
      const res = printFinancialReport(
        title,
        expenseScopeLabel,
        [
          ...monthlyExpenseReport.map(m => ({
            label: `${m.label} (${m.month}) · ${formatNum(m.count)} ${bi('entries', 'টি')} [${bi('Paid:', 'পরিশোধ:')} ${formatCurrency(m.paidTotal, lang)} | ${bi('Unpaid:', 'বকেয়া:')} ${formatCurrency(m.unpaidTotal, lang)}]`,
            value: formatCurrency(m.total, lang),
          })),
          ...detailedReportCategoryMap.map(([cat, stats]) => ({
            label: `${bi('Category:', 'খাত:')} ${translateExpenseCategoryLabel(cat, lang)}`,
            value: formatCurrency(stats.total, lang),
          })),
          { label: bi('Total Paid Expenses', 'মোট পরিশোধিত খরচ'), value: formatCurrency(detailedReportPaidTotal, lang) },
          { label: bi('Total Unpaid / Pending Bills', 'মোট অপরিশোধিত / বকেয়া বিল'), value: formatCurrency(detailedReportUnpaidTotal, lang) },
          { label: bi('Total Operating Expenses', 'মোট পরিচালন খরচ'), value: formatCurrency(detailedReportTotal, lang), highlight: true },
        ],
        localizedSettings,
        activeBranch
      );
      notifyPrint(res, title);
      return;
    }

    if (reportTab === 'dues') {
      const title = bi('Receivable & Payable Balance Summary', 'প্রাপ্য ও প্রদেয় ব্যালেন্স সারসংক্ষেপ');
      const res = printFinancialReport(
        title,
        periodLabel,
        [
          { label: bi('Total Customer Receivable Due', 'গ্রাহকের নিকট মোট প্রাপ্য'), value: formatCurrency(totalCustomerDue, lang) },
          { label: bi('Total Supplier Payable Due', 'সরবরাহকারীকে মোট প্রদেয়'), value: formatCurrency(totalSupplierDue, lang) },
          { label: bi('Inventory Cost Valuation', 'মজুদ পণ্যের ক্রয়মূল্য'), value: formatCurrency(stockCostValue, lang) },
          { label: bi('Inventory Retail Valuation', 'মজুদ পণ্যের বিক্রয়মূল্য'), value: formatCurrency(stockSaleValue, lang), highlight: true },
        ],
        localizedSettings,
        activeBranch
      );
      notifyPrint(res, title);
      return;
    }

    if (reportTab === 'below_floor') {
      const title = bi('Below-Floor Sales Audit Report', 'সর্বনিম্ন মূল্যের নিচে বিক্রয় অডিট রিপোর্ট');
      const res = printFinancialReport(
        title,
        periodLabel,
        [
          ...filteredBelowFloorApprovals.map(rec => ({
            label: `${rec.invoiceNumber} · ${rec.productName} (${formatNum(rec.quantity)}× @ ${formatMoney(rec.actualSellingPrice)} vs ${bi('Safe', 'সর্বনিম্ন')} ${formatMoney(rec.originalMinSafePrice)}) · ${bi('Approved by', 'অনুমোদনকারী')} ${rec.approvedByName}`,
            value: `-${formatCurrency(Math.max(0, (rec.originalMinSafePrice - rec.actualSellingPrice) * rec.quantity), lang)}`,
          })),
          {
            label: `${bi('Total Floor Variance Across', 'মোট মূল্যের পার্থক্য')} (${formatNum(filteredBelowFloorApprovals.length)} ${bi('Approvals', 'টি অনুমোদন')})`,
            value: formatCurrency(belowFloorTotalLoss, lang),
            highlight: true,
          },
        ],
        localizedSettings,
        activeBranch
      );
      notifyPrint(res, title);
      return;
    }

    const title = bi('Financial Profit & Loss Statement', 'আর্থিক লাভ-ক্ষতির বিবরণী');
    const res = printFinancialReport(
      title,
      periodLabel,
      [
        { label: `${bi('Total Sales Revenue', 'মোট বিক্রয় আয়')} (${formatNum(filteredSales.length)} ${bi('orders', 'টি অর্ডার')})`, value: formatCurrency(totalSalesRevenue, lang) },
        { label: bi('Less: Cost of Goods Sold (COGS)', 'বাদ: বিক্রীত পণ্যের ক্রয়মূল্য'), value: `-${formatCurrency(totalCOGS, lang)}` },
        { label: bi('Gross Profit', 'মোট মুনাফা'), value: formatCurrency(grossProfit, lang) },
        { label: `${bi('Less: Operating Expenses', 'বাদ: পরিচালন খরচ')} (${formatNum(filteredExpenses.length)} ${bi('entries', 'টি এন্ট্রি')})`, value: `-${formatCurrency(totalExpensesAmount, lang)}` },
        { label: bi('Net Profit', 'নিট মুনাফা'), value: formatCurrency(netProfit, lang), highlight: true },
        { label: bi('Customer Receivable Due', 'গ্রাহকের নিকট প্রাপ্য'), value: formatCurrency(totalCustomerDue, lang) },
        { label: bi('Supplier Payable Due', 'সরবরাহকারীকে প্রদেয়'), value: formatCurrency(totalSupplierDue, lang) },
      ],
      localizedSettings,
      activeBranch
    );
    notifyPrint(res, title);
  };

  return (
    <div className="space-y-4">
      <PageHeader
        moduleId="reports"
        breadcrumbs={[
          { label: bi('Analytics', 'বিশ্লেষণ') },
          { label: bi('Reports & P&L', 'রিপোর্ট ও লাভ-ক্ষতি') },
        ]}
        icon={
          shopLogo ? (
            <img
              src={shopLogo}
              alt={biz.shopName}
              className="w-8 h-8 object-contain"
            />
          ) : undefined
        }
        title={bi('Profit/Loss & Financial Reports', 'লাভ/ক্ষতি ও আর্থিক রিপোর্ট')}
        badge={
          <span className="text-[11px] font-bold px-2 py-0.5 rounded-[6px] bg-[#EFF6FF] text-[#1D4ED8] dark:bg-[#172855] dark:text-[#22D3EE] border border-[#BFDBFE] dark:border-[#243B70]">
            {biz.shopName}
            {biz.branchName ? ` · ${biz.branchName}` : ''}
          </span>
        }
        subtitle={bi('Automated P&L accounting, sales & inventory analytics', 'স্বয়ংক্রিয় লাভ-ক্ষতি হিসাব, বিক্রয় ও মজুদ বিশ্লেষণ')}
        actions={
          <>
            <FilterChipGroup
              value={dateRange}
              onChange={setDateRange}
              options={[
                { id: 'today', label: bi('Today', 'আজ') },
                { id: '7days', label: bi('7 Days', '৭ দিন') },
                { id: 'month', label: bi('This Month', 'এই মাস') },
                { id: 'year', label: bi('This Year', 'এই বছর') },
                { id: 'all', label: bi('All Time', 'সব সময়') },
              ]}
            />
            <ActionButton
              variant="primary"
              size="sm"
              onClick={handlePrintReport}
              title={bi('Open browser print dialog for current report', 'বর্তমান রিপোর্টের জন্য প্রিন্ট ডায়ালগ খুলুন')}
              icon={<Printer className="w-3.5 h-3.5" />}
            >
              {bi('Print Report', 'রিপোর্ট প্রিন্ট')}
            </ActionButton>
            {canExportReport && (
              <ActionButton
                variant="outline"
                size="sm"
                onClick={handleExportCSV}
                title={bi('Export current report tab to CSV', 'বর্তমান রিপোর্ট ট্যাব CSV হিসেবে রপ্তানি করুন')}
                icon={<Download className="w-3.5 h-3.5" />}
              >
                {bi('Export CSV', 'CSV রপ্তানি')}
              </ActionButton>
            )}
          </>
        }
      />

      {(dataLoadErrors.sales || dataLoadErrors.expenses || dataLoadErrors.purchases) && (
        <div
          role="alert"
          className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-2.5 text-xs text-rose-900 flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold block">{bi('Report data sync error', 'রিপোর্টের তথ্য লোড করতে সমস্যা হয়েছে')}</span>
              <span className="text-[11px] text-rose-700">
                {dataLoadErrors.sales || dataLoadErrors.expenses || dataLoadErrors.purchases}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void refreshAllData()}
            disabled={isDataRefreshing}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isDataRefreshing ? 'animate-spin' : ''}`} />
            <span>{bi('Retry', 'আবার চেষ্টা করুন')}</span>
          </button>
        </div>
      )}

      {/* P&L Key Summary Cards */}
      <div className="grid grid-cols-2 min-[1200px]:grid-cols-4 gap-3">
        <KpiCard
          tone="primary"
          moduleId="sales"
          label={bi('Total Revenue', 'মোট বিক্রয় আয়')}
          value={dataLoadErrors.sales && sales.length === 0 ? bi('Sync Error', 'সিঙ্ক ত্রুটি') : formatCurrency(totalSalesRevenue, lang)}
          subtext={`${toBnNumber(filteredSales.length, lang)} ${bi('orders', 'টি অর্ডার')}`}
        />
        <KpiCard
          tone="navy"
          moduleId="purchases"
          label={bi('Cost of Goods Sold', 'বিক্রীত পণ্যের ক্রয়মূল্য')}
          value={dataLoadErrors.sales && sales.length === 0 ? bi('Sync Error', 'সিঙ্ক ত্রুটি') : formatCurrency(totalCOGS, lang)}
          subtext={bi('Cost of sold items', 'বিক্রীত পণ্যের খরচ')}
        />
        <KpiCard
          tone="danger"
          moduleId="accounts"
          label={bi('Total Expenses', 'মোট খরচ')}
          value={dataLoadErrors.expenses && expenses.length === 0 ? bi('Sync Error', 'সিঙ্ক ত্রুটি') : formatCurrency(totalExpensesAmount, lang)}
          subtext={`${toBnNumber(filteredExpenses.length, lang)} ${bi('expense entries', 'টি খরচের এন্ট্রি')}`}
        />
        <KpiCard
          tone={netProfit >= 0 ? 'success' : 'danger'}
          moduleId="reports"
          label={bi('Net Profit', 'নিট মুনাফা')}
          value={(dataLoadErrors.sales && sales.length === 0) ? bi('Sync Error', 'সিঙ্ক ত্রুটি') : formatCurrency(netProfit, lang)}
          subtext={bi('Gross Margin - Operating Costs', 'মোট মুনাফা - পরিচালন ব্যয়')}
        />
      </div>

      {/* Sub Tab Navigation */}
      <div className="flex flex-wrap items-center gap-1.5 border-b border-[#DCE6F5] dark:border-[#243B70] pb-2 text-xs font-semibold">
        <button
          onClick={() => setReportTab('pnl')}
          className={`px-3 py-1.5 min-h-[38px] rounded-[9px] border transition-colors cursor-pointer ${
            reportTab === 'pnl'
              ? 'bg-[#1D4ED8] text-white border-[#1D4ED8] shadow-xs'
              : 'bg-white dark:bg-[#101B3F] text-[#475569] dark:text-slate-200 border-[#DCE6F5] dark:border-[#243B70] hover:bg-[#EFF6FF] hover:border-[#BFDBFE] hover:text-[#1D4ED8]'
          }`}
        >
          {bi('P&L Statement', 'লাভ-ক্ষতি বিবরণী')}
        </button>
        <button
          onClick={() => setReportTab('products')}
          className={`px-3 py-1.5 min-h-[38px] rounded-[9px] border transition-colors cursor-pointer ${
            reportTab === 'products'
              ? 'bg-[#1D4ED8] text-white border-[#1D4ED8] shadow-xs'
              : 'bg-white dark:bg-[#101B3F] text-[#475569] dark:text-slate-200 border-[#DCE6F5] dark:border-[#243B70] hover:bg-[#EFF6FF] hover:border-[#BFDBFE] hover:text-[#1D4ED8]'
          }`}
        >
          {bi('Product-wise Sales', 'পণ্যভিত্তিক বিক্রয়')}
        </button>
        <button
          onClick={() => setReportTab('variants')}
          className={`px-3 py-1.5 min-h-[38px] rounded-[9px] border transition-colors cursor-pointer ${
            reportTab === 'variants'
              ? 'bg-[#1D4ED8] text-white border-[#1D4ED8] shadow-xs font-bold'
              : 'bg-white dark:bg-[#101B3F] text-[#475569] dark:text-slate-200 border-[#DCE6F5] dark:border-[#243B70] hover:bg-[#EFF6FF] hover:border-[#BFDBFE] hover:text-[#1D4ED8]'
          }`}
        >
          {bi('Size & Color Variants', 'সাইজ ও রঙ ভ্যারিয়েন্ট')}
        </button>
        <button
          onClick={() => setReportTab('expenses')}
          className={`px-3 py-1.5 min-h-[38px] rounded-[9px] border transition-colors cursor-pointer ${
            reportTab === 'expenses'
              ? 'bg-[#1D4ED8] text-white border-[#1D4ED8] shadow-xs'
              : 'bg-white dark:bg-[#101B3F] text-[#475569] dark:text-slate-200 border-[#DCE6F5] dark:border-[#243B70] hover:bg-[#EFF6FF] hover:border-[#BFDBFE] hover:text-[#1D4ED8]'
          }`}
        >
          {bi('Expense Breakdown', 'খরচের বিশ্লেষণ')}
        </button>
        <button
          onClick={() => setReportTab('dues')}
          className={`px-3 py-1.5 min-h-[38px] rounded-[9px] border transition-colors cursor-pointer ${
            reportTab === 'dues'
              ? 'bg-[#1D4ED8] text-white border-[#1D4ED8] shadow-xs'
              : 'bg-white dark:bg-[#101B3F] text-[#475569] dark:text-slate-200 border-[#DCE6F5] dark:border-[#243B70] hover:bg-[#EFF6FF] hover:border-[#BFDBFE] hover:text-[#1D4ED8]'
          }`}
        >
          {bi('Due & Balance Sheet', 'বাকি ও ব্যালেন্স শিট')}
        </button>
        <button
          onClick={() => setReportTab('below_floor')}
          className={`px-3 py-1.5 min-h-[38px] rounded-[9px] border transition-colors inline-flex items-center gap-1.5 cursor-pointer ${
            reportTab === 'below_floor'
              ? 'bg-rose-600 text-white border-rose-600 shadow-xs font-bold'
              : 'bg-white dark:bg-[#101B3F] text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-700/50 hover:bg-rose-50'
          }`}
        >
          <ShieldAlert className="w-3.5 h-3.5" />
          <span>{bi('Below-Floor Sales', 'সর্বনিম্ন মূল্যের নিচে বিক্রয়')}</span>
          {belowFloorApprovals.length > 0 && (
            <span className="px-1.5 py-0.2 rounded-full bg-rose-100 text-rose-900 text-[10px] font-bold">
              {formatNum(belowFloorApprovals.length)}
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
            {biz.branchName && (
              <p className="text-[11px] font-semibold text-emerald-700">
                {bi('Branch:', 'শাখা:')} {biz.branchName}
              </p>
            )}
            {(biz.address || biz.mobile || biz.vatRegistrationNo) && (
              <p className="text-[11px] text-slate-500">
                {[biz.address, biz.mobile ? `${bi('Tel:', 'ফোন:')} ${biz.mobile}` : '', biz.vatRegistrationNo ? `${bi('BIN:', 'বিন:')} ${biz.vatRegistrationNo}` : '']
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            )}
            <p className="text-slate-600 font-semibold mt-1">{bi('Income Statement', 'আয়-ব্যয় বিবরণী')}</p>
            <p className="text-[11px] text-slate-400 font-mono mt-0.5">
              {bi('Period:', 'সময়কাল:')} {getDateRangeLabel(dateRange)} · {formatDate(new Date().toISOString(), lang)}
            </p>
          </div>

          <div className="divide-y divide-slate-100 space-y-2">
            {/* Revenue */}
            <div className="pt-2">
              <div className="flex justify-between font-bold text-slate-900 text-sm py-1">
                <span>{bi('1. Total Sales Revenue:', '১. মোট বিক্রয় আয়:')}</span>
                <span className="font-mono-num">{formatCurrency(totalSalesRevenue, lang)}</span>
              </div>
            </div>

            {/* Cost of Goods Sold */}
            <div className="pt-2">
              <div className="flex justify-between text-slate-700 py-1">
                <span>{bi('2. Less: Cost of Goods Sold (COGS):', '২. বাদ: বিক্রীত পণ্যের ক্রয়মূল্য:')}</span>
                <span className="font-mono-num font-semibold text-rose-700">-{formatCurrency(totalCOGS, lang)}</span>
              </div>
              <div className="flex justify-between font-bold text-slate-900 py-1.5 bg-slate-50 px-2 rounded">
                <span>{bi('Gross Profit:', 'মোট মুনাফা:')}</span>
                <span className="font-mono-num text-emerald-800 text-sm">{formatCurrency(grossProfit, lang)}</span>
              </div>
            </div>

            {/* Operating Expenses */}
            <div className="pt-2 space-y-1">
              <span className="font-semibold text-slate-800 block">{bi('3. Operating Expenses:', '৩. পরিচালন ব্যয়:')}</span>
              {categoryExpenseMap.map(([cat, amt]) => (
                <div key={cat} className="flex justify-between text-slate-600 pl-4 py-0.5">
                  <span>{translateExpenseCategoryLabel(cat, lang)}</span>
                  <span className="font-mono-num">-{formatCurrency(amt, lang)}</span>
                </div>
              ))}
              <div className="flex justify-between font-bold text-slate-800 pt-1 border-t border-slate-200">
                <span>{bi('Total Operating Expenses:', 'মোট পরিচালন ব্যয়:')}</span>
                <span className="font-mono-num text-rose-700">-{formatCurrency(totalExpensesAmount, lang)}</span>
              </div>
            </div>

            {/* Net Profit */}
            <div className="pt-3">
              <div className="flex justify-between font-bold text-base text-slate-900 bg-emerald-50/80 p-3 rounded-xl border border-emerald-200">
                <span>{bi('Net Profit:', 'নিট মুনাফা:')}</span>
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
                    {bi('Sold:', 'বিক্রীত:')} <strong className="text-slate-800">{toBnNumber(p.qty, lang)}</strong> {bi('pcs', 'টি')}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-mono-num font-bold text-slate-900">{formatCurrency(p.revenue, lang)}</div>
                  <div className="text-[11px] font-mono-num font-bold text-emerald-700">
                    {bi('Net:', 'নিট:')} {formatCurrency(p.profit, lang)}
                  </div>
                </div>
              </div>
            ))}
            {productSalesMap.length === 0 && (
              <div className="py-12 text-center text-slate-400 text-xs">
                {bi('No sales records in selected range.', 'নির্বাচিত সময়কালে কোনো বিক্রয়ের রেকর্ড নেই।')}
              </div>
            )}
          </div>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-semibold">{bi('Product', 'পণ্য')}</th>
                  <th className="px-4 py-3 font-semibold text-center">{bi('Sold Qty', 'বিক্রীত পরিমাণ')}</th>
                  <th className="px-4 py-3 font-semibold text-right">{bi('Revenue', 'মোট আয়')}</th>
                  <th className="px-4 py-3 font-semibold text-right">{bi('Net Margin', 'নিট মুনাফা')}</th>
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
                      {bi('No sales records in selected range.', 'নির্বাচিত সময়কালে কোনো বিক্রয়ের রেকর্ড নেই।')}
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
                  {bi('Month-wise Expense Reports & Category Breakdown', 'মাসভিত্তিক খরচের রিপোর্ট ও খাতভিত্তিক বিশ্লেষণ')}
                </h3>
                <p className="text-[11px] text-slate-500">
                  {bi('Filter by Expense Month (YYYY-MM), Category, Payment Date, Staff Name & Paid/Unpaid Status', 'খরচের মাস (YYYY-MM), খাত, পরিশোধের তারিখ, কর্মীর নাম ও পরিশোধিত/অপরিশোধিত অবস্থা দিয়ে ফিল্টার করুন')}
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
                  <span>{bi('Restrict by top Date Range', 'উপরের সময়কাল দিয়ে সীমিত করুন')} ({getDateRangeLabel(dateRange)})</span>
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
                    <span>{bi('Reset', 'রিসেট')}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 min-[1200px]:grid-cols-5 gap-2">
              <select
                aria-label={bi('Report Expense Category Filter', 'রিপোর্ট খরচের খাত ফিল্টার')}
                value={expCategoryFilter}
                onChange={(e) => setExpCategoryFilter(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">{bi('All Categories', 'সকল খাত')}</option>
                {expenseReportCategories.map(cat => (
                  <option key={cat} value={cat}>
                    {translateExpenseCategoryLabel(cat, lang)}
                  </option>
                ))}
              </select>

              <input
                type="month"
                aria-label={bi('Report Expense Month Filter', 'রিপোর্ট খরচের মাস ফিল্টার')}
                value={expMonthFilter}
                onChange={(e) => setExpMonthFilter(e.target.value)}
                placeholder="YYYY-MM"
                className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white font-mono"
              />

              <input
                type="date"
                aria-label={bi('Report Payment Date Filter', 'রিপোর্ট পরিশোধের তারিখ ফিল্টার')}
                value={expPaymentDateFilter}
                onChange={(e) => setExpPaymentDateFilter(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white font-mono"
              />

              <select
                aria-label={bi('Report Staff Name Filter', 'রিপোর্ট কর্মীর নাম ফিল্টার')}
                value={expStaffFilter}
                onChange={(e) => setExpStaffFilter(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">{bi('All Staff', 'সকল কর্মী')}</option>
                {expenseReportStaffList.map(staff => (
                  <option key={staff} value={staff}>
                    {staff}
                  </option>
                ))}
              </select>

              <select
                aria-label={bi('Report Payment Status Filter', 'রিপোর্ট পরিশোধের অবস্থা ফিল্টার')}
                value={expStatusFilter}
                onChange={(e) => setExpStatusFilter(e.target.value as 'all' | 'paid' | 'unpaid')}
                className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">{bi('All Status (Paid & Unpaid)', 'সব অবস্থা (পরিশোধিত ও অপরিশোধিত)')}</option>
                <option value="paid">{bi('Paid Only', 'শুধু পরিশোধিত')}</option>
                <option value="unpaid">{bi('Unpaid Only', 'শুধু অপরিশোধিত')}</option>
              </select>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1">
              <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 flex items-center justify-between">
                <span className="font-semibold text-emerald-800">{bi('Paid Expenses', 'পরিশোধিত খরচ')}</span>
                <span className="font-mono-num font-bold text-emerald-900">
                  {formatCurrency(detailedReportPaidTotal, lang)}
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 flex items-center justify-between">
                <span className="font-semibold text-amber-800">{bi('Unpaid / Pending Bills', 'অপরিশোধিত / বকেয়া বিল')}</span>
                <span className="font-mono-num font-bold text-amber-900">
                  {formatCurrency(detailedReportUnpaidTotal, lang)}
                </span>
              </div>
              <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 flex items-center justify-between">
                <span className="font-semibold text-rose-800">
                  {bi('Total', 'মোট')} ({formatNum(detailedReportExpenses.length)} {bi('entries', 'টি এন্ট্রি')})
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
                {bi('Month-wise Expense Report', 'মাসভিত্তিক খরচের রিপোর্ট')}
              </span>
              <span className="text-[11px] text-slate-500">
                {bi('Click any month row to filter by that billing month', 'নির্দিষ্ট বিলিং মাসে ফিল্টার করতে মাসের সারিতে ক্লিক করুন')}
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
                      <div className="text-[10px] font-mono text-slate-500">
                        {row.month} · {toBnNumber(row.count, lang)} {bi('entries', 'টি এন্ট্রি')}
                      </div>
                    </div>
                    <div className="font-mono-num font-bold text-rose-700 text-sm">
                      {formatCurrency(row.total, lang)}
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2 p-2 rounded-lg bg-slate-50 border border-slate-100 text-[10px]">
                    <div>
                      <span className="text-slate-500 block">{bi('Salary', 'বেতন')}</span>
                      <span className="font-mono-num font-semibold text-slate-800">{formatCurrency(row.salaryTotal, lang)}</span>
                    </div>
                    <div>
                      <span className="text-slate-500 block">{bi('Paid', 'পরিশোধিত')}</span>
                      <span className="font-mono-num font-semibold text-emerald-700">{formatCurrency(row.paidTotal, lang)}</span>
                    </div>
                    <div className="text-right">
                      <span className="text-slate-500 block">{bi('Unpaid', 'অপরিশোধিত')}</span>
                      <span className="font-mono-num font-semibold text-amber-700">{formatCurrency(row.unpaidTotal, lang)}</span>
                    </div>
                  </div>
                </button>
              ))}
              {monthlyExpenseReport.length === 0 && (
                <div className="py-10 text-center text-slate-400 text-xs">
                  {bi('No expenses match the selected filters.', 'নির্বাচিত ফিল্টারে কোনো খরচ পাওয়া যায়নি।')}
                </div>
              )}
            </div>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-3 font-semibold">{bi('Expense Month', 'খরচের মাস')}</th>
                    <th className="px-4 py-3 font-semibold text-center">{bi('Entries', 'এন্ট্রি')}</th>
                    <th className="px-4 py-3 font-semibold text-right">{bi('Staff Salary', 'কর্মী বেতন')}</th>
                    <th className="px-4 py-3 font-semibold text-right">{bi('Rent & Utilities', 'ভাড়া ও ইউটিলিটি')}</th>
                    <th className="px-4 py-3 font-semibold text-right">{bi('Other', 'অন্যান্য')}</th>
                    <th className="px-4 py-3 font-semibold text-right">{bi('Paid', 'পরিশোধিত')}</th>
                    <th className="px-4 py-3 font-semibold text-right">{bi('Unpaid', 'অপরিশোধিত')}</th>
                    <th className="px-4 py-3 font-semibold text-right">{bi('Month Total', 'মাসের মোট')}</th>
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
                        {bi('No expenses match the selected filters.', 'নির্বাচিত ফিল্টারে কোনো খরচ পাওয়া যায়নি।')}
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
              {bi('Category-wise Breakdown', 'খাতভিত্তিক বিশ্লেষণ')} {expMonthFilter ? `— ${formatExpenseMonthLabel(expMonthFilter, false, lang)} (${expMonthFilter})` : ''}
            </div>
            <div className="md:hidden divide-y divide-slate-100">
              {detailedReportCategoryMap.map(([cat, stats], idx) => {
                const pct = detailedReportTotal > 0 ? Math.round((stats.total / detailedReportTotal) * 100) : 0;
                return (
                  <div key={`mob-cat-${idx}`} className="p-3.5 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-slate-900">{translateExpenseCategoryLabel(cat, lang)}</span>
                      <span className="font-mono-num font-bold text-rose-700">{formatCurrency(stats.total, lang)} ({toBnNumber(pct, lang)}%)</span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-slate-600">
                      <span className="text-emerald-700 font-semibold">{bi('Paid:', 'পরিশোধ:')} {formatCurrency(stats.paid, lang)}</span>
                      <span className="text-amber-700 font-semibold">{bi('Unpaid:', 'অপরিশোধিত:')} {formatCurrency(stats.unpaid, lang)}</span>
                    </div>
                  </div>
                );
              })}
              {detailedReportCategoryMap.length === 0 && (
                <div className="py-10 text-center text-slate-400 text-xs">
                  {bi('No expenses in selected filters.', 'নির্বাচিত ফিল্টারে কোনো খরচ নেই।')}
                </div>
              )}
            </div>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-3 font-semibold">{bi('Category', 'খাত')}</th>
                    <th className="px-4 py-3 font-semibold text-right">{bi('Paid', 'পরিশোধিত')}</th>
                    <th className="px-4 py-3 font-semibold text-right">{bi('Unpaid', 'অপরিশোধিত')}</th>
                    <th className="px-4 py-3 font-semibold text-right">{bi('Total Spent', 'মোট খরচ')}</th>
                    <th className="px-4 py-3 font-semibold text-right">{bi('Percentage', 'শতকরা হার')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {detailedReportCategoryMap.map(([cat, stats], idx) => {
                    const pct = detailedReportTotal > 0 ? Math.round((stats.total / detailedReportTotal) * 100) : 0;
                    return (
                      <tr key={idx} className="hover:bg-slate-50/80 transition-colors">
                        <td className="px-4 py-3 font-semibold text-slate-900">{translateExpenseCategoryLabel(cat, lang)}</td>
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
                        {bi('No expenses in selected filters.', 'নির্বাচিত ফিল্টারে কোনো খরচ নেই।')}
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
              {bi('Detailed Expense Entries', 'বিস্তারিত খরচের এন্ট্রিসমূহ')} ({formatNum(detailedReportExpenses.length)})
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
                        <div className="font-bold text-slate-900 truncate">{translateExpenseCategoryLabel(exp.category, lang)}</div>
                        <div className="text-[11px] text-slate-500">
                          {formatExpenseMonthLabel(effMonth, true, lang)} ({effMonth}) · {effDate ? formatDate(effDate, lang) : bi('Pending', 'বকেয়া')}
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
                          {statusLabel(effStatus)}
                        </span>
                      </div>
                    </div>
                  </div>
                );
              })}
              {detailedReportExpenses.length === 0 && (
                <div className="py-10 text-center text-slate-400 text-xs">
                  {bi('No detailed expense entries match the selected filters.', 'নির্বাচিত ফিল্টারে বিস্তারিত কোনো খরচের এন্ট্রি পাওয়া যায়নি।')}
                </div>
              )}
            </div>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">{bi('Expense Month', 'খরচের মাস')}</th>
                    <th className="px-4 py-2.5 font-semibold">{bi('Payment Date', 'পরিশোধের তারিখ')}</th>
                    <th className="px-4 py-2.5 font-semibold">{bi('Category', 'খাত')}</th>
                    <th className="px-4 py-2.5 font-semibold">{bi('Staff / Paid To', 'কর্মী / প্রাপক')}</th>
                    <th className="px-4 py-2.5 font-semibold">{bi('Status', 'অবস্থা')}</th>
                    <th className="px-4 py-2.5 font-semibold text-right">{bi('Amount', 'পরিমাণ')}</th>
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
                          <span className="font-semibold text-slate-900">{formatExpenseMonthLabel(effMonth, true, lang)}</span>{' '}
                          <span className="text-[10px] font-mono text-slate-500">({effMonth})</span>
                        </td>
                        <td className="px-4 py-2.5 text-slate-600 whitespace-nowrap">
                          {effDate ? formatDate(effDate, lang) : bi('Pending', 'বকেয়া')}
                        </td>
                        <td className="px-4 py-2.5 font-semibold text-slate-900">{translateExpenseCategoryLabel(exp.category, lang)}</td>
                        <td className="px-4 py-2.5 text-slate-700">{staff || exp.paidTo || '—'}</td>
                        <td className="px-4 py-2.5 whitespace-nowrap">
                          {effStatus === 'paid' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold text-[11px]">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>{statusLabel('paid')}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-300 font-semibold text-[11px]">
                              <Clock className="w-3 h-3" />
                              <span>{statusLabel('unpaid')}</span>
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
                        {bi('No detailed expense entries match the selected filters.', 'নির্বাচিত ফিল্টারে বিস্তারিত কোনো খরচের এন্ট্রি পাওয়া যায়নি।')}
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
              <span className="font-bold text-slate-900 text-xs">{bi('Customer Due', 'গ্রাহকের বাকি')}</span>
              <span className="font-bold font-mono-num text-amber-800 text-sm">{formatCurrency(totalCustomerDue, lang)}</span>
            </div>
            <div className="divide-y max-h-60 overflow-y-auto text-xs">
              {branchCustomers.filter(c => c.currentDue > 0).map(c => (
                <div key={c.id} className="py-2 flex justify-between">
                  <span className="text-slate-800 font-medium">{c.name}</span>
                  <span className="font-mono-num font-bold text-amber-800">{formatCurrency(c.currentDue, lang)}</span>
                </div>
              ))}
              {branchCustomers.filter(c => c.currentDue > 0).length === 0 && (
                <div className="py-8 text-center text-slate-400 text-xs">
                  {bi('No outstanding customer dues.', 'গ্রাহকদের কোনো বকেয়া নেই।')}
                </div>
              )}
            </div>
          </div>

          <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs space-y-3">
            <div className="flex justify-between items-center pb-2 border-b">
              <span className="font-bold text-slate-900 text-xs">{bi('Supplier Due', 'সরবরাহকারীর পাওনা')}</span>
              <span className="font-bold font-mono-num text-rose-800 text-sm">{formatCurrency(totalSupplierDue, lang)}</span>
            </div>
            <div className="divide-y max-h-60 overflow-y-auto text-xs">
              {branchSuppliers.filter(s => s.currentDue > 0).map(s => (
                <div key={s.id} className="py-2 flex justify-between">
                  <span className="text-slate-800 font-medium">{s.company}</span>
                  <span className="font-mono-num font-bold text-rose-800">{formatCurrency(s.currentDue, lang)}</span>
                </div>
              ))}
              {branchSuppliers.filter(s => s.currentDue > 0).length === 0 && (
                <div className="py-8 text-center text-slate-400 text-xs">
                  {bi('No outstanding supplier dues.', 'সরবরাহকারীদের কোনো বকেয়া পাওনা নেই।')}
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
                <span>{bi('Top Selling Clothing Sizes', 'সর্বাধিক বিক্রীত সাইজসমূহ')}</span>
                <span className="text-[11px] text-slate-500 font-normal">{bi('By volume (pcs)', 'পরিমাণ অনুযায়ী (টি)')}</span>
              </h3>

              <div className="space-y-2">
                {sizePerformanceMap.length > 0 ? (
                  sizePerformanceMap.map(([size, stat]) => {
                    const totalUnits = sizePerformanceMap.reduce((s, [, st]) => s + st.qty, 0);
                    const pct = totalUnits > 0 ? Math.round((stat.qty / totalUnits) * 100) : 0;

                    return (
                      <div key={size} className="space-y-1 text-xs">
                        <div className="flex justify-between items-center font-mono">
                          <span className="font-bold text-slate-900">{bi('Size:', 'সাইজ:')} {size}</span>
                          <span className="font-semibold text-slate-700">
                            {formatNum(stat.qty)} {bi('pcs', 'টি')} ({formatNum(pct)}%) · {formatCurrency(stat.revenue, lang)}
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
                    {bi('No variant sales recorded yet in selected period.', 'নির্বাচিত সময়ে কোনো ভ্যারিয়েন্ট বিক্রয় রেকর্ড হয়নি।')}
                  </div>
                )}
              </div>
            </div>

            {/* Color Breakdown */}
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs space-y-3">
              <h3 className="text-xs font-bold text-slate-900 border-b pb-2 flex items-center justify-between">
                <span>{bi('Top Selling Apparel Colors', 'সর্বাধিক বিক্রীত রঙসমূহ')}</span>
                <span className="text-[11px] text-slate-500 font-normal">{bi('By volume (pcs)', 'পরিমাণ অনুযায়ী (টি)')}</span>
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
                            {formatNum(stat.qty)} {bi('pcs', 'টি')} ({formatNum(pct)}%) · {formatCurrency(stat.revenue, lang)}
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
                    {bi('No variant sales recorded yet in selected period.', 'নির্বাচিত সময়ে কোনো ভ্যারিয়েন্ট বিক্রয় রেকর্ড হয়নি।')}
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Top Selling Variants Table */}
          <div className="bg-white rounded-xl border border-slate-200 overflow-hidden shadow-xs">
            <div className="p-3 border-b border-slate-200 bg-slate-50 font-bold text-xs text-slate-900">
              {bi('Detailed Variant Sales & Profit Report', 'বিস্তারিত ভ্যারিয়েন্ট বিক্রয় ও মুনাফা রিপোর্ট')}
            </div>
            <div className="md:hidden divide-y divide-slate-100">
              {variantSalesList.map((v, i) => (
                <div key={`mob-var-${i}`} className="p-3.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 truncate">{v.name}</div>
                    <div className="text-[11px] font-mono text-purple-700 truncate">{v.variantDetails}</div>
                    <div className="text-[10px] font-mono text-slate-500">{v.sku} · {formatNum(v.qty)} {bi('pcs', 'টি')}</div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono-num font-bold text-slate-900">{formatCurrency(v.revenue, lang)}</div>
                    <div className="text-[11px] font-mono-num font-bold text-emerald-700">{bi('Net:', 'নিট:')} {formatCurrency(v.profit, lang)}</div>
                  </div>
                </div>
              ))}
              {variantSalesList.length === 0 && (
                <div className="py-8 text-center text-xs text-slate-400">
                  {bi('No apparel variant sales found for this period.', 'এই সময়কালে কোনো পোশাক ভ্যারিয়েন্ট বিক্রয় পাওয়া যায়নি।')}
                </div>
              )}
            </div>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="py-2.5 px-3">{bi('Product Name', 'পণ্যের নাম')}</th>
                    <th className="py-2.5 px-3">{bi('Variant (Color / Size)', 'ভ্যারিয়েন্ট (রঙ / সাইজ)')}</th>
                    <th className="py-2.5 px-3">SKU</th>
                    <th className="py-2.5 px-3 text-center">{bi('Units Sold', 'বিক্রীত ইউনিট')}</th>
                    <th className="py-2.5 px-3 text-right">{bi('Revenue', 'মোট আয়')}</th>
                    <th className="py-2.5 px-3 text-right">{bi('Net Profit', 'নিট মুনাফা')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {variantSalesList.map((v, i) => (
                    <tr key={i} className="hover:bg-slate-50">
                      <td className="py-2 px-3 font-semibold text-slate-900">{v.name}</td>
                      <td className="py-2 px-3 font-mono text-purple-700">{v.variantDetails}</td>
                      <td className="py-2 px-3 font-mono text-slate-500">{v.sku}</td>
                      <td className="py-2 px-3 text-center font-bold font-mono">{formatNum(v.qty)} {bi('pcs', 'টি')}</td>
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
                        {bi('No apparel variant sales found for this period.', 'এই সময়কালে কোনো পোশাক ভ্যারিয়েন্ট বিক্রয় পাওয়া যায়নি।')}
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
                <span>{bi('Below Minimum Safe Price Sales Audit', 'সর্বনিম্ন নিরাপদ মূল্যের নিচে বিক্রয় অডিট')}</span>
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {bi(
                  'Immutable log of POS sales authorized below product minimum safe price with Admin approval, reason, and variance.',
                  'অ্যাডমিন অনুমোদন, কারণ ও মূল্যের পার্থক্যসহ সর্বনিম্ন নিরাপদ মূল্যের নিচে অনুমোদিত POS বিক্রয়ের অপরিবর্তনীয় লগ।'
                )}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-slate-400" />
                <input
                  type="text"
                  value={belowFloorSearch}
                  onChange={e => setBelowFloorSearch(e.target.value)}
                  placeholder={bi('Search invoice, product, approver...', 'চালান, পণ্য, অনুমোদনকারী খুঁজুন...')}
                  className="pl-8 pr-3 py-1.5 border border-slate-200 rounded-lg bg-slate-50/70"
                />
              </div>
              <div className="px-3 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 font-semibold">
                {bi('Total Floor Variance:', 'মোট মূল্যের পার্থক্য:')}{' '}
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
                        <div className="font-bold text-slate-900 truncate">{rec.productName} (×{formatNum(rec.quantity)})</div>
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
                      <div><span className="font-semibold">{bi('Reason:', 'কারণ:')}</span> {rec.reasonForApproval}</div>
                      <div className="text-slate-500 mt-0.5">
                        {bi('Approved by', 'অনুমোদনকারী')} <strong className="text-slate-700">{rec.approvedByName}</strong> ({rec.approvedByRole})
                        {rec.requestedByName ? ` · ${bi('Req:', 'অনুরোধকারী:')} ${rec.requestedByName}` : ''}
                      </div>
                    </div>
                  </div>
                );
              })}
              {filteredBelowFloorApprovals.length === 0 && (
                <div className="py-12 text-center text-slate-400 text-xs">
                  {bi('No below-floor sales approvals recorded in selected range.', 'নির্বাচিত সময়কালে সর্বনিম্ন মূল্যের নিচে কোনো বিক্রয় অনুমোদন রেকর্ড নেই।')}
                </div>
              )}
            </div>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs min-w-[960px]">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3.5 py-3 font-semibold">{bi('Invoice No', 'চালান নং')}</th>
                    <th className="px-3.5 py-3 font-semibold">{bi('Product Name', 'পণ্যের নাম')}</th>
                    <th className="px-3.5 py-3 font-semibold text-center">{bi('Qty', 'পরিমাণ')}</th>
                    <th className="px-3.5 py-3 font-semibold text-right">{bi('Min Safe Price', 'সর্বনিম্ন নিরাপদ মূল্য')}</th>
                    <th className="px-3.5 py-3 font-semibold text-right">{bi('Actual Price', 'প্রকৃত মূল্য')}</th>
                    <th className="px-3.5 py-3 font-semibold text-right">{bi('Variance / Loss', 'পার্থক্য / ক্ষতি')}</th>
                    <th className="px-3.5 py-3 font-semibold">{bi('Reason for Approval', 'অনুমোদনের কারণ')}</th>
                    <th className="px-3.5 py-3 font-semibold">{bi('Approved By', 'অনুমোদনকারী')}</th>
                    <th className="px-3.5 py-3 font-semibold">{bi('Requested By', 'অনুরোধকারী')}</th>
                    <th className="px-3.5 py-3 font-semibold">{bi('Approved At', 'অনুমোদনের সময়')}</th>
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
                          {formatNum(rec.quantity)}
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
                        {bi('No below-floor sales approvals recorded in selected range.', 'নির্বাচিত সময়কালে সর্বনিম্ন মূল্যের নিচে কোনো বিক্রয় অনুমোদন রেকর্ড নেই।')}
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
