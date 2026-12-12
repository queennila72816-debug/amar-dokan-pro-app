import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { Sale } from '../../types';
import { useTranslation } from '../../i18n/LanguageContext';
import { InvoiceModal } from '../pos/InvoiceModal';
import { previewInvoice, printInvoice, PrintPreviewPayload } from '../../utils/printEngine';
import { PrintPreviewModal } from '../printing/PrintPreviewModal';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import { PaymentMethodIcon } from '../icons/PaymentMethodIcons';
import {
  Receipt,
  Search,
  RotateCcw,
  Printer,
  X,
  FileText,
  Undo2,
  Eye,
  EyeOff,
  AlertTriangle,
  CheckCircle,
  History,
  ShieldCheck,
  Trash2,
  RefreshCw,
} from 'lucide-react';

import { computeOverdueDays, getLocalIsoDate } from '../../utils/dueManagementUtils';
import { isSalesmanOrCashierRole } from '../../utils/rbacDefaults';
import {
  computeSalesBreakdownMetrics,
  createSalesRangeMatcher,
  matchesBranchFilter,
  resolveBranchScope,
  SalesHistoryDateRange,
} from '../../utils/dashboardMetrics';

export const SalesHistoryView: React.FC = () => {
  const {
    sales,
    installmentAgreements,
    recordSaleReturn,
    quickRefundSale,
    voidSale,
    deleteSale,
    isAdmin,
    currentUserRole,
    user,
    sellers,
    employees,
    currentEmployee,
    branches,
    authorizedBranches,
    activeBranchId,
    auditLogs,
    settings,
    hasPermission,
    isLoading,
    isDataRefreshing,
    dataLoadErrors,
    refreshAllData,
  } = useApp();
  const feedback = useActionFeedback();
  const { bi, formatMoney, formatNum, formatDate, paymentLabel, statusLabel } = useTranslation();

  const isSeller = isSalesmanOrCashierRole(currentUserRole);
  const canPrintInvoice = hasPermission('invoice_printing', 'print');
  const canEditSale = hasPermission('sales_history', 'edit');
  const canDeleteSale = hasPermission('sales_history', 'delete');
  const sellerDisplayName = currentEmployee?.name || user?.user_metadata?.full_name || user?.email?.split('@')[0] || bi('Staff', 'স্টাফ');

  const selectableBranches = useMemo(
    () => (authorizedBranches.length > 0 ? authorizedBranches : branches),
    [authorizedBranches, branches]
  );
  const authorizedBranchIds = useMemo(
    () => selectableBranches.map(b => b.id),
    [selectableBranches]
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'paid' | 'due' | 'partial' | 'returned' | 'voided'>('all');
  const [sellerFilter, setSellerFilter] = useState<string>('all');
  const [branchFilter, setBranchFilter] = useState<string>(() => activeBranchId || 'all');
  const [dateFilter, setDateFilter] = useState<'all' | 'today' | 'yesterday' | 'week' | 'month'>('all');
  const [methodFilter, setMethodFilter] = useState<string>('all');
  const [selectedInvoice, setSelectedInvoice] = useState<Sale | null>(null);
  const [previewPayload, setPreviewPayload] = useState<PrintPreviewPayload | null>(null);
  const [printError, setPrintError] = useState<string | null>(null);

  useEffect(() => {
    if (selectableBranches.length === 1) {
      setBranchFilter(selectableBranches[0].id);
      return;
    }
    if (activeBranchId === 'all' && selectableBranches.length > 1) {
      setBranchFilter('all');
    } else if (activeBranchId && selectableBranches.some(b => b.id === activeBranchId)) {
      setBranchFilter(activeBranchId);
    } else if (
      branchFilter !== 'all' &&
      !selectableBranches.some(b => b.id === branchFilter)
    ) {
      setBranchFilter(selectableBranches[0]?.id || 'all');
    }
  }, [activeBranchId, selectableBranches]);

  const branchScope = useMemo(
    () =>
      resolveBranchScope({
        branches,
        activeBranchId: branchFilter,
        authorizedBranchIds,
      }),
    [branches, branchFilter, authorizedBranchIds]
  );

  // Delete Invoice Modal State
  const [saleToDelete, setSaleToDelete] = useState<Sale | null>(null);
  const [isDeletingSale, setIsDeletingSale] = useState(false);

  // Toggle to show/hide voided and returned transactions
  const [showVoided, setShowVoided] = useState<boolean>(true);

  // Quick Refund Modal State
  const [quickRefundTarget, setQuickRefundTarget] = useState<Sale | null>(null);
  const [quickRefundReason, setQuickRefundReason] = useState('Full Customer Refund');
  const [isProcessingRefund, setIsProcessingRefund] = useState(false);

  // Partial Sales Return Modal State
  const [returnSale, setReturnSale] = useState<Sale | null>(null);
  const [returnItemIdx, setReturnItemIdx] = useState<number>(0);
  const [returnQty, setReturnQty] = useState<number>(1);
  const [returnCondition, setReturnCondition] = useState<'sellable' | 'damaged'>('sellable');
  const [returnReason, setReturnReason] = useState('Product Exchange / Defective');
  const [refundType, setRefundType] = useState<'cash' | 'adjust_due'>('cash');
  const [actionError, setActionError] = useState<string | null>(null);

  // Audit Logs Modal
  const [showAuditLogsModal, setShowAuditLogsModal] = useState(false);

  // Shared Sales & Collection Breakdown (Single Source of Truth matching PC & Mobile Dashboard)
  const mappedDateRange: SalesHistoryDateRange =
    dateFilter === 'week' ? '7d' : dateFilter === 'month' ? '30d' : dateFilter;

  const salesSummary = useMemo(
    () =>
      computeSalesBreakdownMetrics({
        sales,
        installmentAgreements,
        branches,
        activeBranchId: branchScope.isAllBranches ? 'all' : branchScope.effectiveBranchId,
        authorizedBranchIds: branchScope.authorizedBranchIds,
        range: mappedDateRange,
        sellerScope: {
          isRestrictedSeller: isSeller,
          userId: user?.id,
          userEmail: user?.email,
          employeeId: currentEmployee?.id,
          employeeCode: currentEmployee?.employeeCode,
          sellerDisplayName,
          sellerFilter,
        },
      }),
    [
      sales,
      installmentAgreements,
      branches,
      branchScope,
      mappedDateRange,
      isSeller,
      user?.id,
      user?.email,
      currentEmployee?.id,
      currentEmployee?.employeeCode,
      sellerDisplayName,
      sellerFilter,
    ]
  );

  // Filter sales based on role, search, status, seller/employee, date, authorized branch, method
  const filteredSales = useMemo(() => {
    const matchesDateRange = createSalesRangeMatcher(mappedDateRange);
    const q = searchQuery.toLowerCase();
    return sales.filter(s => {
      // 1. Salesman/Cashier Role Restriction: See ONLY their own sales
      if (isSeller) {
        const isMine =
          (user?.id && s.sellerId === user.id) ||
          (currentEmployee?.id && s.employeeId === currentEmployee.id) ||
          (currentEmployee?.employeeCode && s.employeeCode === currentEmployee.employeeCode) ||
          s.employeeName === sellerDisplayName ||
          s.sellerName === sellerDisplayName ||
          s.servedBy === sellerDisplayName ||
          (user?.email && s.servedBy === user.email);
        if (!isMine) return false;
      } else if (sellerFilter !== 'all') {
        const match =
          s.employeeId === sellerFilter ||
          s.employeeCode === sellerFilter ||
          s.employeeName === sellerFilter ||
          s.sellerId === sellerFilter ||
          s.sellerName === sellerFilter ||
          s.servedBy === sellerFilter;
        if (!match) return false;
      }

      // 3. Strict Authorized Branch Isolation (even when 'All Branches' is selected)
      if (
        !matchesBranchFilter(
          s.branchId,
          branchScope.effectiveBranchId,
          branchScope.mainBranchId,
          { authorizedBranchIds: branchScope.authorizedBranchIds }
        )
      ) {
        return false;
      }

      // 4. Payment Method Filter (matches either primary method or split payment rows)
      if (methodFilter !== 'all') {
        const hasSplitMethod = Array.isArray(s.payments) && s.payments.some(p => p.method === methodFilter);
        if (s.paymentMethod !== methodFilter && !hasSplitMethod) {
          return false;
        }
      }

      // 5. Asia/Dhaka Date Range Filter
      if (!matchesDateRange(s.date)) {
        return false;
      }

      // 6. Voided & Returned Filter
      if (!showVoided && (s.status === 'returned' || s.status === 'voided')) {
        return false;
      }

      // 7. Text Search
      const matchSearch =
        !q ||
        (s.invoiceNumber || '').toLowerCase().includes(q) ||
        (s.customerName || '').toLowerCase().includes(q) ||
        (s.customerMobile && s.customerMobile.includes(searchQuery)) ||
        (s.sellerName && s.sellerName.toLowerCase().includes(q));

      const matchStatus = statusFilter === 'all' || s.status === statusFilter;
      return matchSearch && matchStatus;
    });
  }, [
    sales,
    isSeller,
    user?.id,
    user?.email,
    currentEmployee?.id,
    currentEmployee?.employeeCode,
    sellerDisplayName,
    sellerFilter,
    branchScope,
    methodFilter,
    mappedDateRange,
    showVoided,
    searchQuery,
    statusFilter,
  ]);

  // Count voided / returned in current scope
  const voidedCount = useMemo(
    () => filteredSales.filter(s => s.status === 'returned' || s.status === 'voided').length,
    [filteredSales]
  );

  const handleOpenQuickRefund = (sale: Sale) => {
    setActionError(null);
    setQuickRefundTarget(sale);
    setQuickRefundReason(bi('Customer returned items and requested full refund', 'ক্রেতা পণ্য ফেরত দিয়ে সম্পূর্ণ রিফান্ড চেয়েছেন'));
  };

  const executeQuickRefund = async (targetSale: Sale, reason: string) => {
    if (isProcessingRefund) return;
    setActionError(null);
    setIsProcessingRefund(true);
    const toastId = `refund_${targetSale.id}`;
    feedback.showLoading(
      bi('Processing refund...', 'রিফান্ড প্রক্রিয়া চলছে...'),
      bi(`Restoring stock & ledger for ${targetSale.invoiceNumber}`, `${targetSale.invoiceNumber}-এর স্টক ও খতিয়ান পুনরুদ্ধার হচ্ছে`),
      toastId
    );
    try {
      const success = await quickRefundSale(targetSale.id, reason);
      if (success) {
        setQuickRefundTarget(null);
        feedback.showSuccess(
          bi('Refund Completed', 'রিফান্ড সম্পন্ন হয়েছে'),
          bi(`Invoice ${targetSale.invoiceNumber} refunded cleanly.`, `ইনভয়েস ${targetSale.invoiceNumber} সফলভাবে রিফান্ড করা হয়েছে।`),
          toastId
        );
      } else {
        const msg = bi('Could not complete refund. Already returned or voided.', 'রিফান্ড সম্পন্ন করা যায়নি। এটি ইতিমধ্যে ফেরত বা বাতিল হয়েছে।');
        setActionError(msg);
        feedback.showWarning(bi('Refund Unavailable', 'রিফান্ড অনুপলব্ধ'), msg, toastId);
      }
    } catch (err: any) {
      const msg = err?.message || bi('Database error', 'ডাটাবেস ত্রুটি');
      setActionError(bi(`Refund failed: ${msg}`, `রিফান্ড ব্যর্থ হয়েছে: ${msg}`));
      feedback.showError(bi('Refund failed', 'রিফান্ড ব্যর্থ হয়েছে'), msg, {
        id: toastId,
        onRetry: () => {
          void executeQuickRefund(targetSale, reason);
        },
      });
    } finally {
      setIsProcessingRefund(false);
    }
  };

  const handleConfirmQuickRefund = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickRefundTarget || isProcessingRefund) return;
    await executeQuickRefund(quickRefundTarget, quickRefundReason);
  };

  const handleOpenReturnModal = (sale: Sale) => {
    setActionError(null);
    setReturnSale(sale);
    setReturnItemIdx(0);
    setReturnQty(1);
    setReturnCondition('sellable');
    setRefundType(sale.due > 0 ? 'adjust_due' : 'cash');
  };

  const handleSubmitReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnSale || returnQty <= 0 || isProcessingRefund) return;
    setActionError(null);

    const item = returnSale.items[returnItemIdx];
    if (!item) {
      const msg = bi('Please select a valid item to return.', 'ফেরত দেওয়ার জন্য একটি সঠিক পণ্য নির্বাচন করুন।');
      setActionError(msg);
      feedback.showWarning(bi('Invalid Selection', 'সঠিক নির্বাচন নয়'), msg);
      return;
    }
    if (returnQty > item.quantity || returnQty < 1) {
      const msg = bi('Return quantity must be between 1 and purchased quantity!', 'ফেরতের পরিমাণ ১ এবং ক্রয়কৃত পরিমাণের মধ্যে হতে হবে!');
      setActionError(msg);
      feedback.showWarning(bi('Invalid Quantity', 'ভুল পরিমাণ'), msg);
      return;
    }

    const effectiveUnitPrice =
      item.quantity > 0 && Number.isFinite(item.total)
        ? Math.round((item.total / item.quantity) * 100) / 100
        : item.unitPrice;
    const returnTxId = `sh-ret-${returnSale.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const targetSale = returnSale;

    setIsProcessingRefund(true);
    const toastId = `return_${targetSale.id}`;
    feedback.showLoading(
      bi('Processing return...', 'পণ্য ফেরত প্রক্রিয়া চলছে...'),
      bi(`Updating stock & balance for ${targetSale.invoiceNumber}`, `${targetSale.invoiceNumber}-এর স্টক ও ব্যালেন্স আপডেট হচ্ছে`),
      toastId
    );
    try {
      await recordSaleReturn(
        targetSale.id,
        [
          {
            productId: item.productId,
            variantId: item.variantId,
            quantity: Number(returnQty),
            unitPrice: effectiveUnitPrice,
            reason: returnReason,
            condition: returnCondition,
          },
        ],
        refundType,
        returnTxId
      );

      setReturnSale(null);
      feedback.showSuccess(
        bi('Return Recorded', 'রিটার্ন সংরক্ষিত হয়েছে'),
        bi(`${returnQty}× ${item.productName} processed.`, `${formatNum(returnQty)}× ${item.productName} প্রক্রিয়াকরণ সম্পন্ন হয়েছে।`),
        toastId
      );
    } catch (err: any) {
      const msg = err?.message || bi('Database error', 'ডাটাবেস ত্রুটি');
      setActionError(bi(`Return failed: ${msg}`, `রিটার্ন ব্যর্থ হয়েছে: ${msg}`));
      feedback.showError(bi('Return failed', 'রিটার্ন ব্যর্থ হয়েছে'), msg, { id: toastId });
    } finally {
      setIsProcessingRefund(false);
    }
  };

  // Recent sales audit logs
  const salesAuditLogs = auditLogs.filter(l => l.entityType === 'sale');

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Module2DIcon moduleId="invoice" size="header" />
          <div>
            <h2 className="text-lg font-bold text-slate-900 tracking-tight">
              {bi('Sales Records & Invoices', 'বিক্রয়ের হিসাব ও ইনভয়েস')}
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              {bi(
                `${sales.length} total sales invoices recorded · Quick Refund restores stock & accounts instantly`,
                `মোট ${formatNum(sales.length)}টি বিক্রয় ইনভয়েস সংরক্ষিত · কুইক রিফান্ডের মাধ্যমে স্টক ও হিসাব তাৎক্ষণিক সমন্বয় হয়`
              )}
            </p>
          </div>
        </div>

        {/* Audit Logs button */}
        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowAuditLogsModal(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg border border-slate-200 transition-colors"
          >
            <History className="w-4 h-4 text-slate-600" />
            <span>{bi('Audit Logs', 'অডিট লগ')} ({formatNum(salesAuditLogs.length)})</span>
          </button>
        </div>
      </div>

      {(printError || actionError) && (
        <div className="bg-rose-50 border border-rose-200 text-rose-800 px-4 py-2.5 rounded-xl text-xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{printError || actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => {
              setPrintError(null);
              setActionError(null);
            }}
            className="text-rose-600 hover:text-rose-800 font-bold"
          >
            {bi('Dismiss', 'বাদ দিন')}
          </button>
        </div>
      )}

      {dataLoadErrors.sales && (
        <div
          role="alert"
          className="bg-rose-50 border border-rose-300 text-rose-900 px-4 py-2.5 rounded-xl text-xs flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold block">{bi('Unable to refresh sales history', 'বিক্রয়ের তথ্য হালনাগাদ হয়নি')}</span>
              <span className="text-[11px] text-rose-700">{dataLoadErrors.sales}</span>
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

      {/* Sales & Payment Method Summary Strip (Single Source of Truth matching Dashboard) */}
      {isLoading && sales.length === 0 ? (
        <div className="h-28 rounded-xl bg-slate-200/70 animate-pulse" aria-busy="true" />
      ) : (
        <div
          data-testid="sales-history-summary"
          className="bg-white rounded-xl border border-slate-200 p-3.5 sm:p-4 shadow-xs space-y-3"
        >
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-slate-500">{bi('Net Sales', 'নিট বিক্রয়')}</div>
              <div className="mt-0.5 text-sm sm:text-base font-extrabold font-mono-num text-slate-900 break-words">
                {dataLoadErrors.sales && sales.length === 0 ? bi('Sync Error', 'সিঙ্ক ত্রুটি') : formatMoney(salesSummary.totalSalesNet)}
              </div>
              <div className="text-[10.5px] text-slate-500">
                {formatNum(salesSummary.salesCount)} {bi('valid orders', 'টি বৈধ অর্ডার')}
              </div>
            </div>

            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-slate-500">{bi('Gross & Discounts', 'মোট মূল্য ও ছাড়')}</div>
              <div className="mt-0.5 text-sm sm:text-base font-extrabold font-mono-num text-slate-900 break-words">
                {formatMoney(salesSummary.grossSales)}
              </div>
              <div className="text-[10.5px] text-slate-500">
                {bi('Disc', 'ছাড়')}: {formatMoney(salesSummary.discountsTotal)}
              </div>
            </div>

            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-slate-500">{bi('Returns & Refunds', 'রিটার্ন ও রিফান্ড')}</div>
              <div className="mt-0.5 text-sm sm:text-base font-extrabold font-mono-num text-rose-600 break-words">
                {formatMoney(salesSummary.returnsAndRefundsTotal)}
              </div>
              <div className="text-[10.5px] text-slate-500">
                {formatNum(salesSummary.returnedSalesCount)} {bi('ret', 'ফেরত')} · {formatNum(salesSummary.voidedSalesCount)} {bi('void', 'বাতিল')}
              </div>
            </div>

            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-emerald-700">{bi('Paid Collected', 'নগদ/ডিজিটাল আদায়')}</div>
              <div className="mt-0.5 text-sm sm:text-base font-extrabold font-mono-num text-emerald-700 break-words">
                {formatMoney(salesSummary.paidTotal)}
              </div>
              <div className="text-[10.5px] text-slate-500">
                {bi("Today's", 'আজ')}: {formatMoney(salesSummary.todaySalesTotal)}
              </div>
            </div>

            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-amber-700">{bi('Credit / Due', 'বাকি বিক্রয়')}</div>
              <div className="mt-0.5 text-sm sm:text-base font-extrabold font-mono-num text-amber-700 break-words">
                {formatMoney(salesSummary.dueTotal)}
              </div>
              <div className="text-[10.5px] text-slate-500">
                {bi('Reconciled due balance', 'সমন্বিত বাকি')}
              </div>
            </div>

            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-[#1D4ED8]">{bi('Installment Sales', 'কিস্তি বিক্রয়')}</div>
              <div className="mt-0.5 text-sm sm:text-base font-extrabold font-mono-num text-[#1D4ED8] break-words">
                {formatMoney(salesSummary.installmentSalesTotal)}
              </div>
              <div className="text-[10.5px] text-slate-500">
                {formatNum(salesSummary.installmentSalesCount)} {bi('plans', 'টি চুক্তি')}
              </div>
            </div>
          </div>

          <div className="pt-2.5 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
            <div className="flex items-center justify-between gap-2 py-0.5">
              <span className="inline-flex items-center gap-1.5 text-slate-600 font-medium whitespace-nowrap">
                <PaymentMethodIcon method="cash" size={16} />
                <span>{paymentLabel('cash')}</span>
              </span>
              <span className="font-mono-num font-bold text-slate-900">{formatMoney(salesSummary.cashTotal)}</span>
            </div>
            <div className="flex items-center justify-between gap-2 py-0.5">
              <span className="inline-flex items-center gap-1.5 text-slate-600 font-medium whitespace-nowrap">
                <PaymentMethodIcon method="bkash" size={16} />
                <span>{paymentLabel('bkash')}</span>
              </span>
              <span className="font-mono-num font-bold text-slate-900">{formatMoney(salesSummary.bkashTotal)}</span>
            </div>
            <div className="flex items-center justify-between gap-2 py-0.5">
              <span className="inline-flex items-center gap-1.5 text-slate-600 font-medium whitespace-nowrap">
                <PaymentMethodIcon method="nagad" size={16} />
                <span>{paymentLabel('nagad')}</span>
              </span>
              <span className="font-mono-num font-bold text-slate-900">{formatMoney(salesSummary.nagadTotal)}</span>
            </div>
            <div className="flex items-center justify-between gap-2 py-0.5">
              <span className="inline-flex items-center gap-1.5 text-slate-600 font-medium whitespace-nowrap">
                <PaymentMethodIcon method="rocket" size={16} />
                <span>{paymentLabel('rocket')}</span>
              </span>
              <span className="font-mono-num font-bold text-slate-900">{formatMoney(salesSummary.rocketTotal)}</span>
            </div>
            <div className="flex items-center justify-between gap-2 py-0.5">
              <span className="inline-flex items-center gap-1.5 text-slate-600 font-medium whitespace-nowrap">
                <PaymentMethodIcon method="bank" size={16} />
                <span>{paymentLabel('bank')}</span>
              </span>
              <span className="font-mono-num font-bold text-slate-900">{formatMoney(salesSummary.bankTotal)}</span>
            </div>
            <div className="flex items-center justify-between gap-2 py-0.5">
              <span className="inline-flex items-center gap-1.5 text-slate-600 font-medium whitespace-nowrap">
                <PaymentMethodIcon method="mixed" size={16} />
                <span>{paymentLabel('mixed')}</span>
              </span>
              <span className="font-mono-num font-bold text-slate-900">{formatMoney(salesSummary.mixedSalesTotal)}</span>
            </div>
          </div>
        </div>
      )}

      {/* Filter Bar with Multi-Filter Options */}
      <div className="bg-white rounded-xl border border-slate-200 p-3 shadow-xs space-y-2.5 text-xs">
        <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-2.5">
          {/* Search */}
          <div className="relative flex-1 min-w-0 w-full md:w-auto">
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={bi('Search invoice #, customer, or seller...', 'ইনভয়েস নম্বর, ক্রেতা বা বিক্রেতা খুঁজুন...')}
              className="w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-500/20 bg-slate-50/50"
            />
          </div>

          {/* Toggle to show/hide voided/returned transactions */}
          <div className="flex items-center gap-2 justify-end">
            <button
              type="button"
              onClick={() => setShowVoided(prev => !prev)}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg border font-medium transition-all ${
                showVoided
                  ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                  : 'bg-slate-100 border-slate-200 text-slate-600 hover:bg-slate-200'
              }`}
              title={bi('Show or hide voided/refunded transactions', 'বাতিল বা রিফান্ডকৃত লেনদেন দেখুন অথবা লুকান')}
            >
              {showVoided ? (
                <Eye className="w-4 h-4 text-emerald-600" />
              ) : (
                <EyeOff className="w-4 h-4 text-slate-500" />
              )}
              <span>
                {showVoided
                  ? bi('Showing Voided & Returned', 'বাতিল ও ফেরতকৃত দেখাচ্ছে')
                  : bi('Hiding Voided & Returned', 'বাতিল ও ফেরতকৃত লুকানো')}
              </span>
              {voidedCount > 0 && (
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${showVoided ? 'bg-emerald-200 text-emerald-900' : 'bg-slate-300 text-slate-700'}`}>
                  {formatNum(voidedCount)}
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Filter Dropdowns Row */}
        <div className="flex items-center gap-2 flex-wrap pt-1 border-t border-slate-100">
          {/* Admin Employee / Seller Filter */}
          {!isSeller && (
            <select
              aria-label={bi('Filter by Staff Member', 'কর্মী অনুযায়ী ফিল্টার')}
              value={sellerFilter}
              onChange={(e) => setSellerFilter(e.target.value)}
              className="py-1.5 px-2.5 border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500 font-medium text-slate-700"
            >
              <option value="all">{bi('All Staff / Employees', 'সব কর্মী / স্টাফ')}</option>
              {employees.map(emp => (
                <option key={emp.id} value={emp.id}>
                  {emp.employeeCode ? `${emp.employeeCode} · ` : ''}{emp.name}
                </option>
              ))}
              {sellers
                .filter(sl => !employees.some(e => e.userId === sl.id || e.username === sl.username))
                .map(s => (
                  <option key={s.id} value={s.id}>
                    {s.fullName} (@{s.username})
                  </option>
                ))}
            </select>
          )}

          {/* Date Filter */}
          <select
            aria-label={bi('Filter by Date', 'তারিখ অনুযায়ী ফিল্টার')}
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value as any)}
            className="py-1.5 px-2.5 border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500 font-medium text-slate-700"
          >
            <option value="all">{bi('All Dates', 'সব তারিখ')}</option>
            <option value="today">{bi('Today', 'আজ')}</option>
            <option value="yesterday">{bi('Yesterday', 'গতকাল')}</option>
            <option value="week">{bi('This Week', 'এই সপ্তাহ')}</option>
            <option value="month">{bi('This Month', 'এই মাস')}</option>
          </select>

          {/* Authorized Branch Filter */}
          <select
            aria-label={bi('Filter by Branch', 'শাখা অনুযায়ী ফিল্টার')}
            value={branchScope.isAllBranches ? 'all' : branchScope.effectiveBranchId || branchFilter}
            onChange={(e) => setBranchFilter(e.target.value)}
            className="py-1.5 px-2.5 border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500 font-medium text-slate-700"
          >
            {selectableBranches.length > 1 && (
              <option value="all">
                {bi(`All Authorized Branches (${selectableBranches.length})`, `সব অনুমোদিত শাখা (${formatNum(selectableBranches.length)})`)}
              </option>
            )}
            {selectableBranches.map(b => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>

          {/* Payment Method Filter */}
          <select
            aria-label={bi('Filter by Payment Method', 'পেমেন্ট মাধ্যম অনুযায়ী ফিল্টার')}
            value={methodFilter}
            onChange={(e) => setMethodFilter(e.target.value)}
            className="py-1.5 px-2.5 border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500 font-medium text-slate-700"
          >
            <option value="all">{bi('All Payment Methods', 'সব পেমেন্ট মাধ্যম')}</option>
            <option value="cash">{paymentLabel('cash')}</option>
            <option value="bkash">{paymentLabel('bkash')}</option>
            <option value="nagad">{paymentLabel('nagad')}</option>
            <option value="rocket">{paymentLabel('rocket')}</option>
            <option value="bank">{paymentLabel('bank')}</option>
            <option value="card">{paymentLabel('card')}</option>
            <option value="due">{paymentLabel('due')}</option>
          </select>

          {/* Status Filter */}
          <select
            aria-label={bi('Filter by status', 'অবস্থা অনুযায়ী ফিল্টার')}
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as any)}
            className="py-1.5 px-2.5 border border-slate-200 rounded-lg bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500 font-medium text-slate-700"
          >
            <option value="all">{bi('All Status', 'সব অবস্থা')}</option>
            <option value="paid">{statusLabel('paid')}</option>
            <option value="partial">{statusLabel('partial')}</option>
            <option value="due">{bi('Full Due', 'সম্পূর্ণ বাকি')}</option>
            <option value="returned">{statusLabel('returned')}</option>
            <option value="voided">{statusLabel('voided')}</option>
          </select>

          {/* Reset Filters */}
          {(sellerFilter !== 'all' || branchFilter !== 'all' || dateFilter !== 'all' || methodFilter !== 'all' || statusFilter !== 'all' || searchQuery) && (
            <button
              onClick={() => {
                setSellerFilter('all');
                setBranchFilter('all');
                setDateFilter('all');
                setMethodFilter('all');
                setStatusFilter('all');
                setSearchQuery('');
              }}
              className="py-1.5 px-2.5 text-rose-600 hover:text-rose-700 hover:bg-rose-50 rounded-lg font-medium transition-colors"
            >
              {bi('Reset Filters', 'ফিল্টার রিসেট')}
            </button>
          )}
        </div>
      </div>

      {/* Sales Invoices: Mobile Cards + Tablet/Desktop Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        {/* Mobile Card View */}
        <div className="md:hidden divide-y divide-slate-100">
          {filteredSales.map(sale => {
            const isReturnedOrVoid = sale.status === 'returned' || sale.status === 'voided';
            return (
              <div
                key={`mob-${sale.id}`}
                className={`p-3.5 space-y-2.5 text-xs ${isReturnedOrVoid ? 'bg-rose-50/40 opacity-85' : ''}`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className={`font-mono font-bold text-slate-900 ${isReturnedOrVoid ? 'line-through text-slate-500' : ''}`}>
                        {sale.invoiceNumber}
                      </span>
                      <span
                        className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-md ${
                          sale.status === 'paid'
                            ? 'bg-emerald-50 text-emerald-700'
                            : sale.status === 'due'
                            ? 'bg-rose-50 text-rose-700'
                            : sale.status === 'partial'
                            ? 'bg-amber-50 text-amber-700'
                            : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {statusLabel(sale.status)}
                      </span>
                    </div>
                    <p className="font-semibold text-slate-800 mt-0.5 truncate">{sale.customerName}</p>
                    <p className="text-[11px] text-slate-500">
                      {formatDate(sale.date)} · <span>{paymentLabel(sale.paymentMethod)}</span>
                    </p>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="font-mono-num font-bold text-sm text-slate-900 block">
                      {formatMoney(sale.total)}
                    </span>
                    {sale.due > 0 && (
                      <span className="font-mono-num text-[11px] font-bold text-rose-700">
                        {bi('Due:', 'বাকি:')} {formatMoney(sale.due)}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-1.5 pt-2 border-t border-slate-100">
                  <button
                    onClick={() => setSelectedInvoice(sale)}
                    className="min-h-[38px] px-3 inline-flex items-center gap-1 text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg font-semibold cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>{bi('View', 'দেখুন')}</span>
                  </button>
                  {canPrintInvoice && (
                    <button
                      onClick={() => {
                        setPrintError(null);
                        const res = printInvoice(sale, settings);
                        if (res.opened) {
                          feedback.showInfo(
                            bi('Print dialog opened', 'প্রিন্ট ডায়ালগ খোলা হয়েছে'),
                            bi(`Invoice ${sale.invoiceNumber}`, `ইনভয়েস ${sale.invoiceNumber}`),
                            'sales_print'
                          );
                        } else if (!res.cancelled) {
                          const msg = res.error || bi('Could not open system print dialog.', 'সিস্টেম প্রিন্ট ডায়ালগ খোলা যায়নি।');
                          setPrintError(msg);
                          feedback.showError(bi('Print failed', 'প্রিন্ট ব্যর্থ হয়েছে'), msg);
                        }
                      }}
                      className="min-h-[38px] px-3 inline-flex items-center gap-1 text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg font-semibold cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>{bi('Print', 'প্রিন্ট')}</span>
                    </button>
                  )}
                  {!isReturnedOrVoid && canEditSale && (
                    <button
                      onClick={() => handleOpenQuickRefund(sale)}
                      className="min-h-[38px] px-3 inline-flex items-center gap-1 text-rose-700 bg-rose-50 border border-rose-200 rounded-lg font-semibold cursor-pointer"
                    >
                      <Undo2 className="w-3.5 h-3.5" />
                      <span>{bi('Refund', 'রিফান্ড')}</span>
                    </button>
                  )}
                  {(canDeleteSale || isAdmin) && (
                    <button
                      onClick={() => setSaleToDelete(sale)}
                      className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center text-rose-600 bg-rose-50 border border-rose-200 rounded-lg cursor-pointer"
                      aria-label={bi(`Delete invoice ${sale.invoiceNumber}`, `ইনভয়েস ${sale.invoiceNumber} মুছুন`)}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          {filteredSales.length === 0 && (
            <div className="py-10 text-center text-slate-400 text-xs flex flex-col items-center gap-2">
              <Module2DIcon moduleId="invoice" size="empty" variant="badge" />
              <span className="font-medium text-slate-500">{bi('No sales records found.', 'কোনো বিক্রয়ের রেকর্ড পাওয়া যায়নি।')}</span>
            </div>
          )}
        </div>

        {/* Tablet & Desktop Table View */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-semibold">{bi('Invoice #', 'ইনভয়েস #')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Date', 'তারিখ')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Customer', 'ক্রেতা')}</th>
                {!isSeller && <th className="px-4 py-3 font-semibold">{bi('Seller', 'বিক্রেতা')}</th>}
                <th className="px-4 py-3 font-semibold text-right">{bi('Total', 'মোট')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Paid', 'পরিশোধিত')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Due', 'বাকি')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Method', 'মাধ্যম')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Status', 'অবস্থা')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Actions', 'কার্যক্রম')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredSales.map(sale => {
                const isReturnedOrVoid = sale.status === 'returned' || sale.status === 'voided';

                return (
                  <tr
                    key={sale.id}
                    className={`transition-colors ${
                      isReturnedOrVoid
                        ? 'bg-rose-50/40 opacity-80 hover:bg-rose-50/60'
                        : 'hover:bg-slate-50/80'
                    }`}
                  >
                    <td className="px-4 py-3 font-mono font-bold text-slate-900">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className={isReturnedOrVoid ? 'line-through text-slate-500' : ''}>
                          {sale.invoiceNumber}
                        </span>
                        {((sale.comboPackages && sale.comboPackages.length > 0) || (sale.appliedOffers && sale.appliedOffers.length > 0)) && (
                          <span className="text-[10px] bg-emerald-50 text-emerald-700 border border-emerald-200 font-sans font-semibold px-1.5 py-0.2 rounded">
                            {bi('Combo', 'কম্বো')}
                          </span>
                        )}
                        {sale.isOfflineSale && (
                          <span
                            className={`text-[10px] font-sans font-bold px-1.5 py-0.2 rounded border ${
                              sale.syncedAt
                                ? 'bg-sky-50 text-sky-700 border-sky-200'
                                : 'bg-amber-50 text-amber-800 border-amber-300'
                            }`}
                          >
                            {sale.syncedAt ? bi('Offline Synced', 'অফলাইন সিঙ্কড') : bi('Offline Pending', 'অফলাইন পেন্ডিং')}
                          </span>
                        )}
                        {isReturnedOrVoid && (
                          <span className="text-[10px] bg-rose-100 text-rose-800 font-semibold px-1 rounded">
                            {sale.status === 'voided' ? bi('Void', 'বাতিল') : bi('Refund', 'রিফান্ড')}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                      {formatDate(sale.date)}
                    </td>
                    <td className="px-4 py-3 text-slate-800">
                      <span className="font-semibold block">{sale.customerName}</span>
                      {sale.customerMobile && (
                        <span className="text-[10px] text-slate-500 font-mono">{sale.customerMobile}</span>
                      )}
                    </td>
                    {!isSeller && (
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 font-medium text-[11px] border border-slate-200">
                          {sale.employeeCode ? `${sale.employeeCode} · ` : ''}
                          {sale.employeeName || sale.sellerName || sale.servedBy || bi('Staff', 'স্টাফ')}
                        </span>
                      </td>
                    )}
                    <td className="px-4 py-3 text-right font-mono-num font-bold text-slate-900">
                      <span className={isReturnedOrVoid ? 'line-through text-slate-400' : ''}>
                        {formatMoney(sale.total)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num text-emerald-700 font-semibold">
                      {formatMoney(sale.paid)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num font-bold">
                      <span className={sale.due > 0 ? 'text-rose-700' : 'text-slate-400'}>
                        {sale.due > 0 ? formatMoney(sale.due) : '—'}
                      </span>
                      {sale.dueDate && sale.due > 0 && (() => {
                        const overdueDays = computeOverdueDays(sale.dueDate, sale.due, getLocalIsoDate());
                        return (
                          <div className={`text-[10px] font-sans mt-0.5 ${overdueDays > 0 ? 'text-rose-700 font-bold' : 'text-slate-500 font-normal'}`}>
                            {bi('Due:', 'বাকি তারিখ:')} {formatDate(sale.dueDate)}
                            {overdueDays > 0 ? bi(` (${overdueDays}d overdue)`, ` (${formatNum(overdueDays)} দিন অতিক্রান্ত)`) : ''}
                          </div>
                        );
                      })()}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {paymentLabel(sale.paymentMethod)}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${
                          sale.status === 'paid'
                            ? 'bg-emerald-50 text-emerald-700'
                            : sale.status === 'due'
                            ? 'bg-rose-50 text-rose-700'
                            : sale.status === 'partial'
                            ? 'bg-amber-50 text-amber-700'
                            : sale.status === 'voided'
                            ? 'bg-slate-200 text-slate-700 line-through'
                            : 'bg-rose-100 text-rose-800'
                        }`}
                      >
                        {statusLabel(sale.status)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1.5">
                        {/* View Invoice */}
                        <button
                          onClick={() => setSelectedInvoice(sale)}
                          className="flex items-center gap-1 px-2 py-1 text-slate-700 bg-slate-100 hover:bg-slate-200 rounded font-medium transition-colors cursor-pointer"
                          title={bi('View Invoice Details', 'ইনভয়েস বিস্তারিত দেখুন')}
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>{bi('View', 'দেখুন')}</span>
                        </button>

                        {/* Print Preview & Direct Print (guarded by invoice_printing permission) */}
                        {canPrintInvoice && (
                          <>
                            <button
                              onClick={() => {
                                setPrintError(null);
                                setPreviewPayload(previewInvoice(sale, settings));
                                feedback.showInfo(
                                  bi('Preview ready', 'প্রিভিউ প্রস্তুত'),
                                  bi(`Invoice ${sale.invoiceNumber}`, `ইনভয়েস ${sale.invoiceNumber}`),
                                  'sales_preview'
                                );
                              }}
                              className="p-1 text-slate-600 hover:text-slate-900 hover:bg-slate-100 active:scale-95 rounded transition-all cursor-pointer"
                              title={bi('Print Preview', 'প্রিন্ট প্রিভিউ')}
                              aria-label={bi(`Print preview ${sale.invoiceNumber}`, `${sale.invoiceNumber} প্রিন্ট প্রিভিউ`)}
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </button>

                            <button
                              onClick={() => {
                                setPrintError(null);
                                const res = printInvoice(sale, settings);
                                if (res.opened) {
                                  feedback.showInfo(
                                    bi('Print dialog opened', 'প্রিন্ট ডায়ালগ খোলা হয়েছে'),
                                    bi(`Invoice ${sale.invoiceNumber}`, `ইনভয়েস ${sale.invoiceNumber}`),
                                    'sales_print'
                                  );
                                } else if (!res.cancelled) {
                                  const msg = res.error || bi('Could not open system print dialog.', 'সিস্টেম প্রিন্ট ডায়ালগ খোলা যায়নি।');
                                  setPrintError(msg);
                                  feedback.showError(bi('Print failed', 'প্রিন্ট ব্যর্থ হয়েছে'), msg);
                                }
                              }}
                              className="flex items-center gap-1 px-2 py-1 text-emerald-700 bg-emerald-50 hover:bg-emerald-100 active:scale-95 border border-emerald-200 rounded font-medium transition-all cursor-pointer"
                              title={bi('Print Invoice Directly', 'সরাসরি ইনভয়েস প্রিন্ট করুন')}
                              aria-label={bi(`Print invoice ${sale.invoiceNumber}`, `${sale.invoiceNumber} ইনভয়েস প্রিন্ট`)}
                            >
                              <Printer className="w-3.5 h-3.5" />
                              <span>{bi('Print', 'প্রিন্ট')}</span>
                            </button>
                          </>
                        )}

                        {/* Quick Refund Button */}
                        {!isReturnedOrVoid && canEditSale && (
                          <button
                            onClick={() => handleOpenQuickRefund(sale)}
                            className="flex items-center gap-1 px-2 py-1 text-rose-700 bg-rose-50 hover:bg-rose-100 active:scale-95 border border-rose-200 rounded font-semibold transition-all cursor-pointer"
                            title={bi('Quick Refund Transaction', 'দ্রুত রিফান্ড করুন')}
                            aria-label={bi(`Quick refund ${sale.invoiceNumber}`, `${sale.invoiceNumber} দ্রুত রিফান্ড`)}
                          >
                            <Undo2 className="w-3.5 h-3.5 text-rose-600" />
                            <span>{bi('Refund', 'রিফান্ড')}</span>
                          </button>
                        )}

                        {/* Partial Return Button */}
                        {!isReturnedOrVoid && canEditSale && (
                          <button
                            onClick={() => handleOpenReturnModal(sale)}
                            className="p-1 text-amber-600 hover:text-amber-800 hover:bg-amber-50 active:scale-95 rounded transition-all cursor-pointer"
                            title={bi('Item Return', 'পণ্য ফেরত')}
                            aria-label={bi(`Return item from ${sale.invoiceNumber}`, `${sale.invoiceNumber} থেকে পণ্য ফেরত`)}
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                        )}

                        {/* Granular Delete Permission Button */}
                        {(canDeleteSale || isAdmin) && (
                          <button
                            onClick={() => setSaleToDelete(sale)}
                            className="p-1 text-rose-500 hover:text-rose-700 hover:bg-rose-50 active:scale-95 rounded transition-all cursor-pointer"
                            title={bi('Delete Invoice (Authorized Only)', 'ইনভয়েস মুছুন (শুধুমাত্র অনুমোদিত)')}
                            aria-label={bi(`Delete invoice ${sale.invoiceNumber}`, `ইনভয়েস ${sale.invoiceNumber} মুছুন`)}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}

              {filteredSales.length === 0 && (
                <tr>
                  <td colSpan={!isSeller ? 10 : 9} className="py-12 text-center text-slate-400 text-xs">
                    <div className="flex flex-col items-center justify-center gap-2.5">
                      <Module2DIcon moduleId="invoice" size="empty" variant="badge" />
                      <span className="font-medium text-slate-500">{bi('No sales records found.', 'কোনো বিক্রয়ের রেকর্ড পাওয়া যায়নি।')}</span>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Invoice Modal */}
      {selectedInvoice && (
        <InvoiceModal
          sale={selectedInvoice}
          onClose={() => setSelectedInvoice(null)}
          settings={settings}
        />
      )}

      {/* Direct Print Preview Modal */}
      {previewPayload && (
        <PrintPreviewModal
          isOpen={Boolean(previewPayload)}
          title={previewPayload.title}
          html={previewPayload.html}
          paperInfo={previewPayload.paperInfo}
          showScaleGuidance={previewPayload.showScaleGuidance}
          onClose={() => setPreviewPayload(null)}
        />
      )}

      {/* Quick Refund Confirmation Modal */}
      {quickRefundTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <form
            onSubmit={handleConfirmQuickRefund}
            className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto p-4 sm:p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b pb-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-rose-100 flex items-center justify-center text-rose-600">
                  <Undo2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">
                    {bi('Quick Refund Confirmation', 'দ্রুত রিফান্ড নিশ্চিতকরণ')}
                  </h3>
                  <span className="text-[11px] text-slate-500 font-mono">
                    {quickRefundTarget.invoiceNumber} · {quickRefundTarget.customerName}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setQuickRefundTarget(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Refund Overview Breakdown */}
            <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2 text-xs">
              <div className="flex justify-between text-slate-700">
                <span>{bi('Sale Total', 'মোট বিক্রয়')}:</span>
                <span className="font-bold font-mono-num">{formatMoney(quickRefundTarget.total)}</span>
              </div>
              <div className="flex justify-between text-emerald-700 font-medium">
                <span>{bi('Cash/Bank to Refund', 'ফেরতযোগ্য নগদ/ব্যাংক')}:</span>
                <span className="font-bold font-mono-num">{formatMoney(quickRefundTarget.paid)}</span>
              </div>
              {quickRefundTarget.due > 0 && (
                <div className="flex justify-between text-rose-700 font-medium">
                  <span>{bi('Customer Due Adjusted', 'ক্রেতার বাকি সমন্বয়')}:</span>
                  <span className="font-bold font-mono-num">-{formatMoney(quickRefundTarget.due)}</span>
                </div>
              )}
              <div className="border-t pt-2 text-[11px] text-slate-600">
                <span className="font-semibold block mb-1">{bi('Items to Restock:', 'স্টকে ফেরত যাবে:')}</span>
                <ul className="list-disc list-inside space-y-0.5 text-slate-700">
                  {quickRefundTarget.items.map((it, idx) => (
                    <li key={idx}>
                      {it.productName} — <strong className="font-mono-num">{formatNum(it.quantity)}</strong> {bi('pcs', 'টি')}
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            <div className="space-y-1.5 text-xs">
              <label className="block font-medium text-slate-700">
                {bi('Refund Reason *', 'রিফান্ডের কারণ *')}
              </label>
              <input
                type="text"
                required
                value={quickRefundReason}
                onChange={(e) => setQuickRefundReason(e.target.value)}
                placeholder={bi('Enter reason for refund...', 'রিফান্ডের কারণ লিখুন...')}
                className="w-full p-2 border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-1 focus:ring-rose-500"
              />
            </div>

            <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 text-[11px] flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
              <span>
                {bi(
                  'This action will instantly restore product stocks, adjust account balances, and update the audit log.',
                  'এই প্রক্রিয়ায় পণ্যের স্টক, অ্যাকাউন্ট ব্যালেন্স এবং অডিট লগ তাৎক্ষণিকভাবে সমন্বয় হবে।'
                )}
              </span>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                disabled={isProcessingRefund}
                onClick={() => setQuickRefundTarget(null)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg font-medium"
              >
                {bi('Cancel', 'বাতিল')}
              </button>
              <button
                type="submit"
                disabled={isProcessingRefund}
                className="px-4 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg flex items-center gap-1.5 shadow-xs transition-colors"
              >
                <Undo2 className="w-3.5 h-3.5" />
                <span>{isProcessingRefund ? bi('Processing...', 'প্রক্রিয়াকরণ হচ্ছে...') : bi('Confirm Quick Refund', 'কুইক রিফান্ড নিশ্চিত করুন')}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Partial Sales Return Modal */}
      {returnSale && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <form
            onSubmit={handleSubmitReturn}
            className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto p-4 sm:p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b pb-2">
              <div>
                <h3 className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                  <RotateCcw className="w-4 h-4 text-amber-600" />
                  <span>{bi('Item Return', 'পণ্য ফেরত')}</span>
                </h3>
                <span className="text-[11px] text-slate-500 font-mono">
                  {returnSale.invoiceNumber} · {returnSale.customerName}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setReturnSale(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {bi('Select Item *', 'পণ্য নির্বাচন করুন *')}
                </label>
                <select
                  aria-label={bi('Select Item', 'পণ্য নির্বাচন করুন')}
                  value={returnItemIdx}
                  onChange={(e) => setReturnItemIdx(Number(e.target.value))}
                  className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                >
                  {returnSale.items.map((item, idx) => {
                    const effectivePrice =
                      item.quantity > 0 && Number.isFinite(item.total)
                        ? Math.round((item.total / item.quantity) * 100) / 100
                        : item.unitPrice;
                    return (
                      <option key={idx} value={idx}>
                        {item.productName}{item.variantDetails ? ` (${item.variantDetails})` : ''}{item.comboOfferName ? ` [${bi('Combo', 'কম্বো')}: ${item.comboOfferName}]` : ''} — {formatNum(item.quantity)} {bi('pcs', 'টি')} @ {formatMoney(effectivePrice)}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    {bi('Return Quantity *', 'ফেরতের পরিমাণ *')}
                  </label>
                  <input
                    type="number"
                    required
                    min="1"
                    max={returnSale.items[returnItemIdx]?.quantity || 1}
                    value={returnQty}
                    onChange={(e) => setReturnQty(Number(e.target.value) || 1)}
                    className="w-full p-2 border border-slate-200 rounded-lg font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    {bi('Item Condition *', 'পণ্যের অবস্থা *')}
                  </label>
                  <select
                    aria-label={bi('Item Condition', 'পণ্যের অবস্থা')}
                    value={returnCondition}
                    onChange={(e) => setReturnCondition(e.target.value as 'sellable' | 'damaged')}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="sellable">{bi('Sellable (Restock)', 'বিক্রয়যোগ্য (পুনরায় স্টকে যোগ)')}</option>
                    <option value="damaged">{bi('Damaged (Quarantine)', 'ক্ষতিগ্রস্ত (পৃথক সংরক্ষণ)')}</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {bi('Refund Type *', 'রিফান্ডের ধরন *')}
                </label>
                <select
                  aria-label={bi('Refund Type', 'রিফান্ডের ধরন')}
                  value={refundType}
                  onChange={(e) => setRefundType(e.target.value as any)}
                  className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="cash">{bi('Cash Refund', 'নগদ রিফান্ড')}</option>
                  <option value="adjust_due">{bi('Adjust Customer Due', 'ক্রেতার বাকিতে সমন্বয়')}</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {bi('Reason', 'কারণ')}
                </label>
                <input
                  type="text"
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                  placeholder={bi('e.g. Size change or defective item', 'যেমন: সাইজ পরিবর্তন বা ত্রুটিপূর্ণ পণ্য')}
                  className="w-full p-2 border border-slate-200 rounded-lg"
                />
              </div>

              <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-lg text-amber-800 text-[11px]">
                {returnCondition === 'sellable'
                  ? bi(
                      'Confirming return will restore sellable product stock, refund net price, and log in audit trail.',
                      'রিটার্ন নিশ্চিত করলে বিক্রয়যোগ্য পণ্যের স্টক পুনরুদ্ধার হবে, নিট মূল্য রিফান্ড হবে এবং অডিট লগে সংরক্ষিত হবে।'
                    )
                  : bi(
                      'Damaged items will be quarantined without inflating sellable stock, and refund will be issued.',
                      'ক্ষতিগ্রস্ত পণ্যগুলো বিক্রয়যোগ্য স্টকে যোগ না করে পৃথক রাখা হবে এবং রিফান্ড দেওয়া হবে।'
                    )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                disabled={isProcessingRefund}
                onClick={() => setReturnSale(null)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                {bi('Cancel', 'বাতিল')}
              </button>
              <button
                type="submit"
                disabled={isProcessingRefund}
                className="px-4 py-1.5 text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-60 rounded-lg cursor-pointer"
              >
                {isProcessingRefund ? bi('Processing...', 'প্রক্রিয়াকরণ হচ্ছে...') : bi('Confirm Return', 'রিটার্ন নিশ্চিত করুন')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Audit Logs Modal */}
      {showAuditLogsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-2xl p-4 sm:p-5 space-y-4 max-h-[88dvh] flex flex-col my-auto">
            <div className="flex items-center justify-between border-b pb-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="w-5 h-5 text-emerald-600" />
                <h3 className="font-bold text-sm text-slate-900">
                  {bi('Sales & Refund Audit Logs', 'বিক্রয় ও রিফান্ড অডিট লগ')}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowAuditLogsModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto space-y-2">
              {salesAuditLogs.map(log => (
                <div key={log.id} className="p-2.5 rounded-lg border border-slate-200 bg-slate-50/70 text-xs flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 mb-1">
                      <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                        log.action.includes('REFUND') || log.action.includes('VOID')
                          ? 'bg-rose-100 text-rose-800'
                          : 'bg-emerald-100 text-emerald-800'
                      }`}>
                        {log.action}
                      </span>
                      <span className="text-[10px] text-slate-500 font-mono">
                        {formatDate(log.date)}
                      </span>
                    </div>
                    <p className="text-slate-800 font-medium">{log.details}</p>
                  </div>
                  <span className="text-[10px] bg-slate-200 text-slate-700 px-1.5 py-0.5 rounded font-mono uppercase">
                    {log.userRole}
                  </span>
                </div>
              ))}

              {salesAuditLogs.length === 0 && (
                <div className="py-8 text-center text-slate-400 text-xs">
                  {bi('No sales audit logs recorded yet.', 'এখনও কোনো বিক্রয় অডিট লগ সংরক্ষিত হয়নি।')}
                </div>
              )}
            </div>

            <div className="flex justify-end pt-2 border-t">
              <button
                type="button"
                onClick={() => setShowAuditLogsModal(false)}
                className="px-4 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                {bi('Close', 'বন্ধ করুন')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Invoice Confirmation Modal */}
      {saleToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-xl border border-rose-200 w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between border-b pb-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-rose-100 flex items-center justify-center text-rose-600">
                  <Trash2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">
                    {bi('Delete Invoice?', 'ইনভয়েস মুছবেন?')}
                  </h3>
                  <span className="text-[11px] text-slate-500 font-mono">
                    {saleToDelete.invoiceNumber} · {saleToDelete.customerName}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSaleToDelete(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2 text-xs text-slate-700">
              <p className="font-medium text-slate-800">
                {bi(
                  'Are you sure you want to delete this invoice? This action may affect stock, customer due, payments and reports.',
                  'আপনি কি নিশ্চিতভাবে এই ইনভয়েসটি মুছতে চান? এটি স্টক, ক্রেতার বাকি, পেমেন্ট এবং রিপোর্টে প্রভাব ফেলতে পারে।'
                )}
              </p>
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl space-y-1 text-rose-900 text-[11px]">
                <div className="flex justify-between font-semibold">
                  <span>{bi('Total Amount', 'মোট পরিমাণ')}:</span>
                  <span className="font-mono-num">{formatMoney(saleToDelete.total)}</span>
                </div>
                <div className="flex justify-between text-emerald-800">
                  <span>{bi('Paid amount to reverse', 'সমন্বয়যোগ্য পরিশোধিত অর্থ')}:</span>
                  <span className="font-mono-num">{formatMoney(saleToDelete.paid)}</span>
                </div>
                {saleToDelete.due > 0 && (
                  <div className="flex justify-between text-rose-800">
                    <span>{bi('Due to reverse', 'সমন্বয়যোগ্য বাকি')}:</span>
                    <span className="font-mono-num">{formatMoney(saleToDelete.due)}</span>
                  </div>
                )}
                <p className="pt-1 text-rose-700 text-[10px]">
                  {bi(
                    '⚠ Sold items will be restocked to inventory and account balances reversed.',
                    '⚠ বিক্রিত পণ্যগুলো ইনভেন্টরিতে ফেরত যোগ হবে এবং অ্যাকাউন্ট ব্যালেন্স সমন্বয় করা হবে।'
                  )}
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                disabled={isDeletingSale}
                onClick={() => setSaleToDelete(null)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg font-medium"
              >
                {bi('Cancel', 'বাতিল')}
              </button>
              <button
                type="button"
                disabled={isDeletingSale}
                onClick={async () => {
                  const target = saleToDelete;
                  setIsDeletingSale(true);
                  const toastId = `delete_sale_${target.id}`;
                  feedback.showLoading(
                    bi('Deleting invoice...', 'ইনভয়েস মুছে ফেলা হচ্ছে...'),
                    bi(`Reversing stock & ledger for ${target.invoiceNumber}`, `${target.invoiceNumber}-এর স্টক ও খতিয়ান সমন্বয় হচ্ছে`),
                    toastId
                  );
                  try {
                    await deleteSale(target.id);
                    setSaleToDelete(null);
                    feedback.showSuccess(
                      bi('Invoice Deleted', 'ইনভয়েস মুছে ফেলা হয়েছে'),
                      bi(`${target.invoiceNumber} deleted and stock reversed.`, `${target.invoiceNumber} মুছে ফেলা হয়েছে এবং স্টক পুনরুদ্ধার করা হয়েছে।`),
                      toastId
                    );
                  } catch (err: any) {
                    const msg = err?.message || bi('Database error', 'ডাটাবেস ত্রুটি');
                    setActionError(bi(`Failed to delete invoice: ${msg}`, `ইনভয়েস মুছতে ব্যর্থ: ${msg}`));
                    setSaleToDelete(null);
                    feedback.showError(bi('Failed to delete invoice', 'ইনভয়েস মুছতে ব্যর্থ'), msg, { id: toastId });
                  } finally {
                    setIsDeletingSale(false);
                  }
                }}
                className="px-4 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 active:scale-95 disabled:opacity-60 rounded-lg flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isDeletingSale ? bi('Deleting...', 'মুছে ফেলা হচ্ছে...') : bi('Delete Invoice', 'ইনভয়েস মুছুন')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
