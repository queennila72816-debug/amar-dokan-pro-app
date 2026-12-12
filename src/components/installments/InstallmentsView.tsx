import React, { useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import {
  InstallmentAgreement,
  InstallmentDurationMonths,
  InstallmentPaymentRecord,
  InstallmentProductItem,
  PaymentMethod,
  SaleItem,
} from '../../types';
import { useTranslation } from '../../i18n/LanguageContext';
import {
  buildInstallmentItemsFromSaleItems,
  calculateInstallmentSchedule,
  compressKycImageFile,
  generateInstallmentReceiptNumber,
  getDefaultFirstDueDate,
  getTodayIsoDate,
  maskNidNumber,
  roundMoney,
} from '../../utils/installmentUtils';
import {
  computeInstallmentDashboardStats,
  DashboardTimeRange,
  getLocalDateKey,
  matchesBranchFilter,
  resolveBranchScope,
  resolveConcreteBranchId,
} from '../../utils/dashboardMetrics';
import { printInstallmentPaymentReceipt } from '../../utils/installmentSlipExport';
import { InstallmentSlipPreviewModal } from './InstallmentSlipPreviewModal';
import { speakVoiceEvent } from '../../utils/voiceAssistant';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import { PageHeader, ActionButton, FilterBar, SearchInput } from '../ui';
import {
  AlertTriangle,
  Building2,
  CalendarClock,
  CheckCircle2,
  CreditCard,
  Eye,
  FileText,
  History,
  ImagePlus,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';

type StatusFilter = 'all' | 'unpaid' | 'partial' | 'paid' | 'overdue';

interface DraftCartRow {
  rowKey: string;
  productId: string;
  variantId?: string;
  productName: string;
  size: string;
  color: string;
  variantDetails?: string;
  sku?: string;
  quantity: number;
  unitPrice: number;
  purchasePrice: number;
  availableStock: number;
}

export const InstallmentsView: React.FC = () => {
  const {
    installmentAgreements,
    installmentPayments,
    createInstallmentAgreement,
    collectInstallmentPayment,
    reverseInstallmentPayment,
    customers,
    products,
    sales,
    accounts,
    branches,
    authorizedBranches,
    activeBranchId,
    settings,
    recordSale,
    addCustomer,
    user,
    currentEmployee,
    currentUserRole,
    isAdmin,
    hasPermission,
    isLoading,
    isDataRefreshing,
    dataLoadErrors,
    refreshAllData,
  } = useApp();
  const feedback = useActionFeedback();
  const {
    language,
    bi,
    formatMoney,
    formatNum,
    formatDate: formatLocalizedDate,
    paymentLabel,
    statusLabel,
  } = useTranslation();

  const authorizedBranchIds = useMemo(
    () => (authorizedBranches.length > 0 ? authorizedBranches : branches).map(b => b.id),
    [authorizedBranches, branches]
  );
  const branchScope = useMemo(
    () =>
      resolveBranchScope({
        branches,
        activeBranchId,
        authorizedBranchIds,
      }),
    [branches, activeBranchId, authorizedBranchIds]
  );
  const activeBranch = branchScope.activeBranch || branches[0];
  const canCreate = isAdmin || hasPermission('pos_new_sale', 'create') || hasPermission('customer_management', 'edit');
  const canCollect = isAdmin || hasPermission('due_collection', 'create') || hasPermission('due_collection', 'edit');
  const canReverse = isAdmin || hasPermission('due_collection', 'delete') || hasPermission('sales_history', 'edit');

  // Filters & Search
  const [timeRange, setTimeRange] = useState<DashboardTimeRange>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');

  // Preview Slip Modal
  const [slipAgreement, setSlipAgreement] = useState<InstallmentAgreement | null>(null);

  // Agreement Detail & History Modal
  const [detailAgreementId, setDetailAgreementId] = useState<string | null>(null);
  const [reversingPaymentId, setReversingPaymentId] = useState<string | null>(null);
  const [reversalReason, setReversalReason] = useState('');
  const [isReversing, setIsReversing] = useState(false);

  // Payment Collection Modal
  const [collectingAgreement, setCollectingAgreement] = useState<InstallmentAgreement | null>(null);
  const [payDate, setPayDate] = useState(getTodayIsoDate());
  const [payAmount, setPayAmount] = useState<number | ''>('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('cash');
  const [payAccountId, setPayAccountId] = useState(accounts[0]?.id || '');
  const [payReceiptNo, setPayReceiptNo] = useState(generateInstallmentReceiptNumber());
  const [payCollectedBy, setPayCollectedBy] = useState('');
  const [payRemarks, setPayRemarks] = useState('');
  const [payClientTxId, setPayClientTxId] = useState('');
  const [isSubmittingPay, setIsSubmittingPay] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [lastCompletedPayment, setLastCompletedPayment] = useState<{
    payment: InstallmentPaymentRecord;
    agreement: InstallmentAgreement;
  } | null>(null);
  const payLockRef = useRef(false);

  // New Installment Agreement / Sale Modal
  const [isNewModalOpen, setIsNewModalOpen] = useState(false);
  const [newMode, setNewMode] = useState<'new_sale' | 'from_due_sale'>('new_sale');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [selectedExistingSaleId, setSelectedExistingSaleId] = useState('');
  const [draftItems, setDraftItems] = useState<DraftCartRow[]>([]);
  const [pickerProductId, setPickerProductId] = useState('');
  const [pickerVariantId, setPickerVariantId] = useState('');
  const [pickerQty, setPickerQty] = useState(1);
  const [downPayment, setDownPayment] = useState<number | ''>(0);
  const [downPayMethod, setDownPayMethod] = useState<PaymentMethod>('cash');
  const [downAccountId, setDownAccountId] = useState(accounts[0]?.id || '');
  const [durationMonths, setDurationMonths] = useState<InstallmentDurationMonths>(6);
  const [firstDueDate, setFirstDueDate] = useState(getDefaultFirstDueDate());
  const [agreementNote, setAgreementNote] = useState('');
  const [isCreatingAgreement, setIsCreatingAgreement] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const createLockRef = useRef(false);

  // Inline Quick-Add Customer (with optional KYC photo/NID)
  const [showQuickCustomer, setShowQuickCustomer] = useState(false);
  const [qcName, setQcName] = useState('');
  const [qcMobile, setQcMobile] = useState('');
  const [qcAddress, setQcAddress] = useState('');
  const [qcPhotoUrl, setQcPhotoUrl] = useState('');
  const [qcNidNumber, setQcNidNumber] = useState('');
  const [qcNidFrontUrl, setQcNidFrontUrl] = useState('');
  const [qcNidBackUrl, setQcNidBackUrl] = useState('');
  const [qcConsent, setQcConsent] = useState(false);

  const staffNameDefault =
    currentEmployee?.name ||
    user?.user_metadata?.full_name ||
    user?.email?.split('@')[0] ||
    (currentUserRole === 'seller' || currentUserRole === 'salesman'
      ? bi('Seller', 'বিক্রেতা')
      : bi('Admin', 'অ্যাডমিন'));

  const invalidSaleIds = useMemo(
    () => new Set(sales.filter(s => s.status === 'voided' || s.status === 'returned').map(s => s.id)),
    [sales]
  );

  // Valid branch-scoped installment agreements (never mix branches, never count cancelled/voided/returned)
  const scopedAgreements = useMemo(() => {
    const seen = new Set<string>();
    return installmentAgreements.filter(a => {
      if (!a) return false;
      if (a.id) {
        if (seen.has(a.id)) return false;
        seen.add(a.id);
      }
      if (a.isCancelled) return false;
      if (a.saleId && invalidSaleIds.has(a.saleId)) return false;
      return matchesBranchFilter(
        a.branchId,
        branchScope.effectiveBranchId,
        branchScope.mainBranchId,
        { authorizedBranchIds: branchScope.authorizedBranchIds }
      );
    });
  }, [installmentAgreements, invalidSaleIds, branchScope]);

  // Always pick live agreement from state so updates show immediately
  const detailAgreement = useMemo(
    () => installmentAgreements.find(a => a.id === detailAgreementId) || null,
    [installmentAgreements, detailAgreementId]
  );

  // Single Source of Truth KPIs (exact parity with PC & Mobile Dashboard)
  const metrics = useMemo(() => {
    const stats = computeInstallmentDashboardStats({
      agreements: installmentAgreements,
      payments: installmentPayments,
      sales,
      branchId: branchScope.isAllBranches ? 'all' : branchScope.effectiveBranchId,
      mainBranchId: branchScope.mainBranchId,
      authorizedBranchIds: branchScope.authorizedBranchIds,
      range: timeRange,
    });
    const overdueAgreements = scopedAgreements.filter(a => a.status !== 'paid' && a.overdueAmount > 0);
    return {
      ...stats,
      overdueCount: overdueAgreements.length,
      totalAgreementsInScope: scopedAgreements.length,
    };
  }, [installmentAgreements, installmentPayments, sales, branchScope, timeRange, scopedAgreements]);

  const filteredAgreements = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return scopedAgreements.filter(a => {
      const matchesStatus =
        statusFilter === 'all'
          ? true
          : statusFilter === 'overdue'
          ? a.overdueAmount > 0 && a.status !== 'paid'
          : a.status === statusFilter;

      if (!matchesStatus) return false;
      if (!q) return true;
      return (
        a.customerName.toLowerCase().includes(q) ||
        a.customerMobile.toLowerCase().includes(q) ||
        a.agreementCode.toLowerCase().includes(q) ||
        (a.invoiceNumber || '').toLowerCase().includes(q)
      );
    });
  }, [scopedAgreements, searchQuery, statusFilter]);

  // Existing due sales in the current branch scope that do not yet have an active installment agreement
  const eligibleDueSales = useMemo(() => {
    const linkedSaleIds = new Set(
      installmentAgreements
        .filter(a => !a.isCancelled && (!a.saleId || !invalidSaleIds.has(a.saleId)))
        .map(a => a.saleId)
        .filter(Boolean) as string[]
    );
    return sales.filter(
      s =>
        s.due > 0 &&
        s.status !== 'returned' &&
        s.status !== 'voided' &&
        s.customerId &&
        !linkedSaleIds.has(s.id) &&
        matchesBranchFilter(
          s.branchId,
          branchScope.effectiveBranchId,
          branchScope.mainBranchId,
          { authorizedBranchIds: branchScope.authorizedBranchIds }
        ) &&
        (!selectedCustomerId || s.customerId === selectedCustomerId)
    );
  }, [sales, installmentAgreements, invalidSaleIds, branchScope, selectedCustomerId]);

  const activeProducts = useMemo(
    () => products.filter(p => p.isActive !== false),
    [products]
  );

  const selectedPickerProduct = useMemo(
    () => activeProducts.find(p => p.id === pickerProductId) || null,
    [activeProducts, pickerProductId]
  );

  // Live Schedule Preview for New Installment Modal
  const draftTotals = useMemo(() => {
    if (newMode === 'from_due_sale') {
      const sale = eligibleDueSales.find(s => s.id === selectedExistingSaleId);
      if (!sale) {
        return {
          totalPurchase: 0,
          downPaymentAmt: 0,
          balance: 0,
          monthlyInstallment: 0,
          schedule: [],
          sale: null,
        };
      }
      const calc = calculateInstallmentSchedule(sale.due, durationMonths, firstDueDate);
      return {
        totalPurchase: sale.total,
        downPaymentAmt: sale.paid,
        balance: calc.installmentBalance,
        monthlyInstallment: calc.monthlyInstallment,
        schedule: calc.schedule,
        sale,
      };
    }

    const totalPurchase = roundMoney(
      draftItems.reduce((sum, it) => sum + it.unitPrice * it.quantity, 0)
    );
    const downAmt = Math.min(totalPurchase, Math.max(0, Number(downPayment) || 0));
    const balance = roundMoney(Math.max(0, totalPurchase - downAmt));
    const calc = calculateInstallmentSchedule(balance, durationMonths, firstDueDate);
    return {
      totalPurchase,
      downPaymentAmt: downAmt,
      balance: calc.installmentBalance,
      monthlyInstallment: calc.monthlyInstallment,
      schedule: calc.schedule,
      sale: null,
    };
  }, [newMode, eligibleDueSales, selectedExistingSaleId, draftItems, downPayment, durationMonths, firstDueDate]);

  // Helpers
  const getBranchStockForProduct = (productId: string, variantId?: string): number => {
    const prod = activeProducts.find(p => p.id === productId);
    if (!prod) return 0;
    if (variantId && prod.variants?.length) {
      const v = prod.variants.find(vr => vr.id === variantId);
      if (v) return v.stock ?? 0;
    }
    return prod.currentStock ?? 0;
  };

  const handleOpenNewModal = () => {
    setCreateError(null);
    setNewMode('new_sale');
    setSelectedCustomerId('');
    setSelectedExistingSaleId('');
    setDraftItems([]);
    setPickerProductId('');
    setPickerVariantId('');
    setPickerQty(1);
    setDownPayment(0);
    setDownPayMethod('cash');
    setDownAccountId(accounts[0]?.id || '');
    setDurationMonths(6);
    setFirstDueDate(getDefaultFirstDueDate());
    setAgreementNote('');
    setShowQuickCustomer(false);
    setIsNewModalOpen(true);
  };

  const handleAddDraftItem = () => {
    if (!selectedPickerProduct) return;
    const variant = selectedPickerProduct.variants?.find(v => v.id === pickerVariantId);
    const stock = getBranchStockForProduct(selectedPickerProduct.id, variant?.id);
    const qty = Math.max(1, Math.floor(Number(pickerQty) || 1));

    if (stock < qty) {
      setCreateError(
        bi(
          `Insufficient stock for ${selectedPickerProduct.name}${variant ? ` (${variant.color}/${variant.size})` : ''}. Available: ${stock}`,
          `${selectedPickerProduct.name}${variant ? ` (${variant.color}/${variant.size})` : ''}-এর পর্যাপ্ত স্টক নেই। মজুদ আছে: ${formatNum(stock)}`
        )
      );
      return;
    }

    const unitPrice = roundMoney(
      variant?.salePrice ?? selectedPickerProduct.salePrice
    );
    const purchasePrice = roundMoney(
      variant?.purchasePrice ??
        selectedPickerProduct.totalUnitCost ??
        selectedPickerProduct.purchasePrice
    );

    const rowKey = `${selectedPickerProduct.id}::${variant?.id || 'base'}`;
    setCreateError(null);
    setDraftItems(prev => {
      const existing = prev.find(r => r.rowKey === rowKey);
      if (existing) {
        const nextQty = existing.quantity + qty;
        if (nextQty > stock) {
          setCreateError(
            bi(
              `Total quantity (${nextQty}) exceeds available stock (${stock}).`,
              `মোট পরিমাণ (${formatNum(nextQty)}) মজুদ স্টকের (${formatNum(stock)}) চেয়ে বেশি।`
            )
          );
          return prev;
        }
        return prev.map(r => (r.rowKey === rowKey ? { ...r, quantity: nextQty } : r));
      }
      return [
        ...prev,
        {
          rowKey,
          productId: selectedPickerProduct.id,
          variantId: variant?.id,
          productName: selectedPickerProduct.name,
          size: variant?.size || '—',
          color: variant?.color || '—',
          variantDetails: variant ? `${variant.color} / ${variant.size}` : undefined,
          sku: variant?.sku || selectedPickerProduct.code || selectedPickerProduct.barcode || '',
          quantity: qty,
          unitPrice,
          purchasePrice,
          availableStock: stock,
        },
      ];
    });
    setPickerQty(1);
  };

  const handleSaveQuickCustomer = async () => {
    if (!qcName.trim() || !qcMobile.trim()) {
      setCreateError(bi('Customer name and mobile number are required.', 'গ্রাহকের নাম ও মোবাইল নম্বর আবশ্যক।'));
      return;
    }
    try {
      const created = await addCustomer({
        name: qcName.trim(),
        mobile: qcMobile.trim(),
        address: qcAddress.trim() || undefined,
        customerType: 'retail',
        creditLimit: 50000,
        photoUrl: qcPhotoUrl || undefined,
        nidNumber: qcNidNumber.trim() || undefined,
        nidFrontUrl: qcNidFrontUrl || undefined,
        nidBackUrl: qcNidBackUrl || undefined,
        kycConsent: qcConsent,
        kycConsentAt: qcConsent ? new Date().toISOString() : undefined,
      });
      setSelectedCustomerId(created.id);
      setShowQuickCustomer(false);
      setQcName('');
      setQcMobile('');
      setQcAddress('');
      setQcPhotoUrl('');
      setQcNidNumber('');
      setQcNidFrontUrl('');
      setQcNidBackUrl('');
      setQcConsent(false);
      setCreateError(null);
    } catch (err: any) {
      setCreateError(err?.message || bi('Failed to save customer.', 'গ্রাহক সংরক্ষণ ব্যর্থ হয়েছে।'));
    }
  };

  const handleKycImagePick = async (
    file: File | undefined,
    setter: React.Dispatch<React.SetStateAction<string>>
  ) => {
    if (!file) return;
    try {
      const compressed = await compressKycImageFile(file);
      setter(compressed);
      setCreateError(null);
    } catch (err: any) {
      setCreateError(err?.message || bi('Invalid image file.', 'অবৈধ ছবির ফাইল।'));
    }
  };

  const handleSubmitNewAgreement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isCreatingAgreement || createLockRef.current) return;
    setCreateError(null);

    if (newMode === 'from_due_sale') {
      const sale = draftTotals.sale;
      if (!sale || !sale.customerId) {
        setCreateError(bi('Please select a due invoice with a registered customer.', 'নিবন্ধিত গ্রাহকসহ একটি বাকি চালান নির্বাচন করুন।'));
        return;
      }
      createLockRef.current = true;
      setIsCreatingAgreement(true);
      const loadingId = feedback.showLoading(
        bi('Creating installment agreement...', 'কিস্তি চুক্তি তৈরি হচ্ছে...'),
        sale.invoiceNumber || sale.customerName
      );
      try {
        const items: InstallmentProductItem[] = buildInstallmentItemsFromSaleItems(sale.items);
        const concreteBranchId = resolveConcreteBranchId(
          sale.branchId || activeBranchId,
          authorizedBranches.length > 0 ? authorizedBranches : branches
        );
        const created = await createInstallmentAgreement({
          customerId: sale.customerId,
          saleId: sale.id,
          branchId: concreteBranchId,
          invoiceNumber: sale.invoiceNumber,
          items,
          totalPurchaseAmount: sale.total,
          downPayment: sale.paid,
          durationMonths,
          firstDueDate,
          agreementDate: getLocalDateKey(sale.date) || getTodayIsoDate(),
          notes: agreementNote.trim() || undefined,
        });
        feedback.showSuccess(
          bi('Installment Agreement Created', 'কিস্তি চুক্তি তৈরি হয়েছে'),
          bi(`${created.agreementCode} for ${created.customerName}`, `${created.customerName}-এর জন্য ${created.agreementCode}`),
          loadingId
        );
        setIsNewModalOpen(false);
        setSlipAgreement(created);
      } catch (err: any) {
        const msg = err?.message || bi('Failed to create installment agreement.', 'কিস্তি চুক্তি তৈরি ব্যর্থ হয়েছে।');
        setCreateError(msg);
        feedback.showError(bi('Failed to create agreement', 'চুক্তি তৈরি ব্যর্থ'), msg, { id: loadingId });
      } finally {
        createLockRef.current = false;
        setIsCreatingAgreement(false);
      }
      return;
    }

    // Mode: Brand-new Installment Sale
    if (!selectedCustomerId) {
      setCreateError(bi('Please select or register a customer for installment sales.', 'কিস্তি বিক্রয়ের জন্য একজন গ্রাহক নির্বাচন বা নিবন্ধন করুন।'));
      speakVoiceEvent('customer_required');
      return;
    }
    if (draftItems.length === 0) {
      setCreateError(bi('Please add at least one product to the installment sale.', 'কিস্তি বিক্রয়ে কমপক্ষে একটি পণ্য যোগ করুন।'));
      return;
    }
    if (draftTotals.balance <= 0) {
      setCreateError(
        bi(
          'Installment balance must be greater than ৳0 (Down payment cannot equal full price).',
          'কিস্তির অবশিষ্ট টাকা ৳০-এর বেশি হতে হবে (ডাউন পেমেন্ট সম্পূর্ণ মূল্যের সমান হতে পারবে না)।'
        )
      );
      return;
    }

    const customer = customers.find(c => c.id === selectedCustomerId);
    if (!customer) {
      setCreateError(bi('Selected customer not found.', 'নির্বাচিত গ্রাহক পাওয়া যায়নি।'));
      return;
    }

    const downAmt = draftTotals.downPaymentAmt;
    const depositAcc = accounts.find(a => a.id === downAccountId) || accounts[0];
    if (downAmt > 0 && !depositAcc) {
      setCreateError(bi('Please select a valid deposit account for the down payment.', 'ডাউন পেমেন্টের জন্য একটি সঠিক অ্যাকাউন্ট নির্বাচন করুন।'));
      return;
    }

    createLockRef.current = true;
    setIsCreatingAgreement(true);
    const loadingId = feedback.showLoading(
      bi('Creating installment sale & schedule...', 'কিস্তি বিক্রয় ও সময়সূচি তৈরি হচ্ছে...'),
      customer.name
    );
    try {
      const saleItems: SaleItem[] = draftItems.map(row => ({
        productId: row.productId,
        variantId: row.variantId,
        productName: row.productName,
        variantDetails: row.variantDetails,
        colorName: row.color !== '—' ? row.color : undefined,
        sku: row.sku || '',
        quantity: row.quantity,
        unitPrice: row.unitPrice,
        purchasePrice: row.purchasePrice,
        discount: 0,
        total: roundMoney(row.unitPrice * row.quantity),
      }));

      const totalPurchase = draftTotals.totalPurchase;
      const clientTxId = `inst-sale-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

      const saleBranchId = resolveConcreteBranchId(
        activeBranchId,
        authorizedBranches.length > 0 ? authorizedBranches : branches
      );

      // Record ONE authoritative Sale (deducts stock once, credits down payment once, records profit once, adds balance to customer.currentDue once)
      const saleRecord = await recordSale({
        clientTxId,
        customerId: customer.id,
        customerName: customer.name,
        customerMobile: customer.mobile,
        items: saleItems,
        subtotal: totalPurchase,
        discount: 0,
        vatTaxRate: 0,
        vatTaxAmount: 0,
        total: totalPurchase,
        paid: downAmt,
        due: draftTotals.balance,
        paymentMethod: downAmt > 0 ? downPayMethod : 'due',
        payments:
          downAmt > 0 && depositAcc
            ? [
                {
                  method: downPayMethod,
                  amount: downAmt,
                  accountId: depositAcc.id,
                  accountName: depositAcc.name,
                },
              ]
            : [],
        servedBy: staffNameDefault,
        sellerId: user?.id,
        sellerName: staffNameDefault,
        employeeId: currentEmployee?.id,
        employeeCode: currentEmployee?.employeeCode,
        employeeName: staffNameDefault,
        branchId: saleBranchId,
        notes: `Installment Sale (${durationMonths}M)${agreementNote.trim() ? ` · ${agreementNote.trim()}` : ''}`,
      });

      const agreementItems: InstallmentProductItem[] = draftItems.map(r => ({
        productId: r.productId,
        productName: r.productName,
        size: r.size,
        color: r.color,
        quantity: r.quantity,
        unitPrice: r.unitPrice,
        totalPrice: roundMoney(r.unitPrice * r.quantity),
      }));

      const createdAgreement = await createInstallmentAgreement({
        customerId: customer.id,
        saleId: saleRecord.id,
        branchId: saleRecord.branchId || saleBranchId,
        invoiceNumber: saleRecord.invoiceNumber,
        items: agreementItems,
        totalPurchaseAmount: totalPurchase,
        downPayment: downAmt,
        durationMonths,
        firstDueDate,
        agreementDate: getTodayIsoDate(),
        notes: agreementNote.trim() || undefined,
      });

      feedback.showSuccess(
        bi('Installment Sale Recorded!', 'কিস্তি বিক্রয় সম্পন্ন হয়েছে!'),
        `${createdAgreement.agreementCode} · ${bi('Balance', 'অবশিষ্ট')} ${formatMoney(draftTotals.balance)}`,
        loadingId
      );
      setIsNewModalOpen(false);
      setSlipAgreement(createdAgreement);
    } catch (err: any) {
      const msg = err?.message || bi('Failed to record installment sale.', 'কিস্তি বিক্রয় সংরক্ষণ ব্যর্থ হয়েছে।');
      setCreateError(msg);
      feedback.showError(bi('Installment sale failed', 'কিস্তি বিক্রয় ব্যর্থ'), msg, { id: loadingId });
    } finally {
      createLockRef.current = false;
      setIsCreatingAgreement(false);
    }
  };

  // Payment Collection Handlers
  const handleOpenCollectPayment = (ag: InstallmentAgreement) => {
    setCollectingAgreement(ag);
    setLastCompletedPayment(null);
    setPayDate(getTodayIsoDate());
    const suggested = Math.min(ag.remainingDue, ag.monthlyInstallment || ag.remainingDue);
    setPayAmount(suggested);
    setPayMethod('cash');
    setPayAccountId(accounts[0]?.id || '');
    setPayReceiptNo(generateInstallmentReceiptNumber());
    setPayCollectedBy(staffNameDefault);
    setPayRemarks(bi(`Installment payment for ${ag.agreementCode}`, `${ag.agreementCode}-এর কিস্তি পরিশোধ`));
    setPayClientTxId(`inst-pay-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    setPayError(null);
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!collectingAgreement || isSubmittingPay || payLockRef.current) return;
    setPayError(null);

    const amountNum = roundMoney(Number(payAmount) || 0);
    if (amountNum <= 0) {
      setPayError(bi('Payment amount must be greater than ৳0.', 'পরিশোধের পরিমাণ ৳০-এর বেশি হতে হবে।'));
      return;
    }
    if (amountNum > collectingAgreement.remainingDue + 0.01) {
      setPayError(
        bi(
          `Amount cannot exceed remaining balance (${formatMoney(collectingAgreement.remainingDue)}).`,
          `পরিমাণ অবশিষ্ট বকেয়ার (${formatMoney(collectingAgreement.remainingDue)}) বেশি হতে পারবে না।`
        )
      );
      return;
    }
    if (!payAccountId) {
      setPayError(bi('Please select a deposit account.', 'একটি জমার অ্যাকাউন্ট নির্বাচন করুন।'));
      return;
    }

    payLockRef.current = true;
    setIsSubmittingPay(true);
    const loadingId = feedback.showLoading(
      bi('Recording installment payment...', 'কিস্তির টাকা জমা হচ্ছে...'),
      collectingAgreement.agreementCode
    );
    try {
      const payment = await collectInstallmentPayment({
        agreementId: collectingAgreement.id,
        paymentDate: payDate,
        amount: amountNum,
        paymentMethod: payMethod,
        accountId: payAccountId,
        receiptNumber: payReceiptNo.trim() || undefined,
        collectedBy: payCollectedBy.trim() || staffNameDefault,
        remarks: payRemarks.trim() || undefined,
        clientTxId: payClientTxId,
      });

      const refreshedAg =
        installmentAgreements.find(a => a.id === collectingAgreement.id) || {
          ...collectingAgreement,
          remainingDue: roundMoney(Math.max(0, collectingAgreement.remainingDue - amountNum)),
        };

      setLastCompletedPayment({ payment, agreement: refreshedAg });
      feedback.showSuccess(
        bi('Installment Payment Recorded!', 'কিস্তির টাকা জমা হয়েছে!'),
        bi(
          `${formatMoney(payment.amount)} collected (${payment.receiptNumber}).`,
          `${formatMoney(payment.amount)} আদায় হয়েছে (${payment.receiptNumber})।`
        ),
        loadingId
      );
    } catch (err: any) {
      const msg = err?.message || bi('Failed to record installment payment.', 'কিস্তির টাকা জমা ব্যর্থ হয়েছে।');
      setPayError(msg);
      feedback.showError(bi('Installment payment failed', 'কিস্তি আদায় ব্যর্থ'), msg, { id: loadingId });
    } finally {
      payLockRef.current = false;
      setIsSubmittingPay(false);
    }
  };

  const handleConfirmReverse = async (paymentId: string) => {
    if (!reversalReason.trim()) {
      feedback.showWarning(
        bi('Reason required', 'কারণ আবশ্যক'),
        bi('Please enter a reason for reversing this installment payment.', 'এই কিস্তি লেনদেন বাতিল/রিভার্স করার কারণ লিখুন।')
      );
      return;
    }
    if (isReversing) return;
    setIsReversing(true);
    try {
      const res = await feedback.runAction({
        actionKey: `installments:reverse:${paymentId}`,
        loadingTitle: bi('Reversing installment payment...', 'কিস্তি পেমেন্ট রিভার্স হচ্ছে...'),
        successTitle: bi('Payment Reversed', 'পেমেন্ট রিভার্স হয়েছে'),
        successMessage: bi('Installment balance and schedule updated cleanly.', 'কিস্তির বকেয়া ও সময়সূচি সঠিকভাবে হালনাগাদ হয়েছে।'),
        errorTitle: bi('Failed to reverse payment', 'পেমেন্ট রিভার্স ব্যর্থ হয়েছে'),
        onRetry: () => handleConfirmReverse(paymentId),
        action: () => reverseInstallmentPayment(paymentId, reversalReason.trim()),
      });
      if (res.ok) {
        setReversingPaymentId(null);
        setReversalReason('');
      }
    } finally {
      setIsReversing(false);
    }
  };

  const statusBadge = (ag: InstallmentAgreement) => {
    if (ag.status === 'paid') {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
          <CheckCircle2 className="w-3 h-3" />
          {statusLabel('paid')}
        </span>
      );
    }
    if (ag.overdueAmount > 0) {
      return (
        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800 border border-rose-200">
          <AlertTriangle className="w-3 h-3" />
          {bi(`Overdue (${formatMoney(ag.overdueAmount)})`, `মেয়াদোত্তীর্ণ (${formatMoney(ag.overdueAmount)})`)}
        </span>
      );
    }
    if (ag.status === 'partial') {
      const paidCount = ag.schedule.filter(r => r.status === 'paid').length;
      return (
        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-sky-100 text-sky-800 border border-sky-200">
          {bi(
            `Partial (${paidCount}/${ag.durationMonths})`,
            `আংশিক (${formatNum(paidCount)}/${formatNum(ag.durationMonths)})`
          )}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-200">
        {statusLabel('unpaid')}
      </span>
    );
  };

  const detailPayments = useMemo(
    () =>
      detailAgreement
        ? installmentPayments.filter(p => p.agreementId === detailAgreement.id)
        : [],
    [installmentPayments, detailAgreement]
  );

  return (
    <div className="space-y-4">
      <PageHeader
        moduleId="installments"
        breadcrumbs={[
          { label: bi('Sales & Finance', 'বিক্রয় ও আর্থিক') },
          { label: bi('Installment Sales', 'কিস্তি বিক্রয়') },
        ]}
        title={bi('Installment & EMI Management', 'কিস্তি ও ইএমআই ব্যবস্থাপনা')}
        subtitle={bi(
          'Track customer installment plans, down payments, due dates, and collections',
          'গ্রাহকের কিস্তি পরিকল্পনা, ডাউন পেমেন্ট, মেয়াদ ও আদায় পরিচালনা করুন'
        )}
        actions={
          canCreate ? (
            <ActionButton
              variant="primary"
              onClick={handleOpenNewModal}
              icon={<Plus className="w-4 h-4" />}
            >
              {bi('New Installment', 'নতুন কিস্তি')}
            </ActionButton>
          ) : undefined
        }
      />

      {/* Data Sync Error State (never silently hide failed queries as zero) */}
      {(dataLoadErrors.installments || dataLoadErrors.sales) && (
        <div
          role="alert"
          className="rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-900 flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold block">
                {bi('Failed to load latest installment data', 'সর্বশেষ কিস্তি তথ্য লোড করা যায়নি')}
              </span>
              <span className="text-[11px] text-rose-700">
                {dataLoadErrors.installments || dataLoadErrors.sales}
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

      {/* Branch Scope + Time Range Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-semibold text-slate-700">
          <Building2 className="w-3.5 h-3.5 text-[#1D4ED8] shrink-0" />
          <span>
            {branchScope.isAllBranches
              ? bi(`All Authorized Branches (${branchScope.availableBranches.length})`, `সব অনুমোদিত শাখা (${formatNum(branchScope.availableBranches.length)})`)
              : activeBranch?.name || bi('Main Branch', 'প্রধান শাখা')}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: 'today', label: bi('Today', 'আজ') },
              { id: '7d', label: bi('7 Days', '৭ দিন') },
              { id: '30d', label: bi('30 Days', '৩০ দিন') },
              { id: 'all', label: bi('All Time', 'সর্বমোট') },
            ] as { id: DashboardTimeRange; label: string }[]
          ).map(opt => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setTimeRange(opt.id)}
              className={`px-3 py-1.5 min-h-[34px] rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                timeRange === opt.id
                  ? 'bg-[#1D4ED8] text-white border-[#1D4ED8] shadow-xs'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Equal-width 3 Installment KPI Cards (matching PC & Mobile Dashboard 100%) */}
      {isLoading && installmentAgreements.length === 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3" aria-busy="true">
          {[0, 1, 2].map(idx => (
            <div key={idx} className="h-24 rounded-xl bg-slate-200/70 animate-pulse" />
          ))}
        </div>
      ) : (
        <>
          <div
            data-testid="installments-kpi-cards"
            className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-stretch"
          >
            <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-4 h-full min-w-0 flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 leading-snug">
                  {bi('Total Installment Sales', 'মোট কিস্তি বিক্রয়')}
                </div>
                <div className="mt-1.5 text-lg sm:text-xl font-extrabold font-mono-num text-slate-900 break-words leading-tight">
                  {dataLoadErrors.installments && installmentAgreements.length === 0
                    ? bi('Sync Error', 'সিঙ্ক ত্রুটি')
                    : formatMoney(metrics.installmentSalesTotal)}
                </div>
                <div className="mt-1 text-[11px] text-slate-500 leading-snug break-words">
                  {formatNum(metrics.installmentAgreementCount)}{' '}
                  {bi(metrics.installmentAgreementCount === 1 ? 'agreement' : 'agreements', 'টি চুক্তি')}
                </div>
              </div>
              <Module2DIcon moduleId="installments" size={32} className="shrink-0" />
            </div>

            <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-4 h-full min-w-0 flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 leading-snug">
                  {bi('Total Installment Collected', 'মোট কিস্তি আদায়')}
                </div>
                <div className="mt-1.5 text-lg sm:text-xl font-extrabold font-mono-num text-emerald-700 break-words leading-tight">
                  {dataLoadErrors.installments && installmentAgreements.length === 0
                    ? bi('Sync Error', 'সিঙ্ক ত্রুটি')
                    : formatMoney(metrics.installmentCollectedTotal)}
                </div>
                <div className="mt-1 text-[11px] text-slate-500 leading-snug break-words">
                  {bi('Down', 'ডাউন')}: {formatMoney(metrics.downPaymentsCollected)} · {bi('EMI', 'কিস্তি')}: {formatMoney(metrics.installmentPaymentsCollected)}
                </div>
              </div>
              <Module2DIcon moduleId="accounts" size={32} className="shrink-0" />
            </div>

            <div className="bg-white rounded-xl border border-slate-200 shadow-xs p-4 h-full min-w-0 flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-[11px] font-bold uppercase tracking-wider text-amber-700 leading-snug">
                  {bi('Remaining Installment Balance', 'অবশিষ্ট কিস্তি পাওনা')}
                </div>
                <div className="mt-1.5 text-lg sm:text-xl font-extrabold font-mono-num text-amber-700 break-words leading-tight">
                  {dataLoadErrors.installments && installmentAgreements.length === 0
                    ? bi('Sync Error', 'সিঙ্ক ত্রুটি')
                    : formatMoney(metrics.remainingInstallmentBalance)}
                </div>
                <div className="mt-1 text-[11px] text-slate-500 leading-snug break-words">
                  {formatNum(metrics.activeAgreementsCount)} {bi('active open', 'টি চলমান')} · {formatNum(metrics.totalAgreementsInScope)} {bi('total', 'টি মোট')}
                </div>
              </div>
              <Module2DIcon moduleId="due-management" size={32} className="shrink-0" />
            </div>
          </div>

          {/* Scheduled Receivable Breakdown Strip (Overdue / Today / Future) */}
          <div
            data-testid="installments-scheduled-breakdown"
            className="bg-white rounded-xl border border-slate-200 shadow-xs p-3.5 sm:p-4 grid grid-cols-2 lg:grid-cols-4 gap-3"
          >
            <div className="min-w-0 pr-2 lg:border-r border-slate-200">
              <div className="text-[11px] font-semibold text-slate-500">
                {bi('Scheduled Receivable', 'মোট নির্ধারিত পাওনা')}
              </div>
              <div className="mt-1 text-base sm:text-lg font-extrabold font-mono-num text-slate-900 break-words">
                {formatMoney(metrics.scheduledReceivableTotal)}
              </div>
              <div className="text-[10.5px] text-slate-500 mt-0.5">
                {formatNum(metrics.activeAgreementsCount)} {bi('active plans', 'টি সক্রিয় চুক্তি')}
              </div>
            </div>

            <div className="min-w-0 pr-2 lg:border-r border-slate-200">
              <div className="text-[11px] font-semibold text-rose-700">
                {bi('Overdue Installments', 'মেয়াদোত্তীর্ণ কিস্তি')}
              </div>
              <div className="mt-1 text-base sm:text-lg font-extrabold font-mono-num text-rose-600 break-words">
                {formatMoney(metrics.overdueScheduledReceivable)}
              </div>
              <div className="text-[10.5px] text-slate-500 mt-0.5">
                {formatNum(metrics.overdueInstallmentCount)} {bi('installments', 'টি কিস্তি')} · {formatNum(metrics.overdueCount)} {bi('plans', 'টি চুক্তি')}
              </div>
            </div>

            <div className="min-w-0 pr-2 lg:border-r border-slate-200">
              <div className="text-[11px] font-semibold text-amber-700">
                {bi("Today's Installment Due", 'আজকের কিস্তি পাওনা')}
              </div>
              <div className="mt-1 text-base sm:text-lg font-extrabold font-mono-num text-amber-600 break-words">
                {formatMoney(metrics.todayDueScheduledReceivable)}
              </div>
              <div className="text-[10.5px] text-slate-500 mt-0.5">
                {formatNum(metrics.todayInstallmentCount)} {bi('due today', 'টি আজ নির্ধারিত')}
              </div>
            </div>

            <div className="min-w-0">
              <div className="text-[11px] font-semibold text-sky-700">
                {bi('Future Receivable', 'ভবিষ্যৎ নির্ধারিত পাওনা')}
              </div>
              <div className="mt-1 text-base sm:text-lg font-extrabold font-mono-num text-sky-700 break-words">
                {formatMoney(metrics.futureScheduledReceivable)}
              </div>
              <div className="text-[10.5px] text-slate-500 mt-0.5">
                {formatNum(metrics.futureInstallmentCount)} {bi('upcoming installments', 'টি আসন্ন কিস্তি')}
              </div>
            </div>
          </div>
        </>
      )}

      {/* Search & Status Filter Toolbar */}
      <FilterBar className="md:flex-nowrap justify-between">
        <SearchInput
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder={bi(
            'Search by customer name, phone, Agreement ID (INS-...), or Invoice #...',
            'গ্রাহকের নাম, ফোন, চুক্তি আইডি (INS-...), বা চালান নং দিয়ে খুঁজুন...'
          )}
          containerClassName="w-full"
        />

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {(
            [
              { id: 'all', label: bi('All', 'সব') },
              { id: 'unpaid', label: statusLabel('unpaid') },
              { id: 'partial', label: statusLabel('partial') },
              { id: 'overdue', label: bi(`Overdue (${metrics.overdueCount})`, `মেয়াদোত্তীর্ণ (${formatNum(metrics.overdueCount)})`) },
              { id: 'paid', label: statusLabel('paid') },
            ] as { id: StatusFilter; label: string }[]
          ).map(tab => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 min-h-[36px] rounded-[8px] border font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                statusFilter === tab.id
                  ? tab.id === 'overdue'
                    ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                    : 'bg-[#1D4ED8] text-white border-[#1D4ED8] shadow-xs'
                  : 'bg-white dark:bg-[#101B3F] text-[#475569] dark:text-slate-300 border-[#DCE6F5] dark:border-[#243B70] hover:bg-[#EFF6FF] hover:border-[#BFDBFE] hover:text-[#1D4ED8]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </FilterBar>

      {/* Agreements: Mobile Cards + Tablet/Desktop Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        {/* Mobile Card View */}
        <div className="md:hidden divide-y divide-slate-100">
          {filteredAgreements.map(ag => {
            const cust = customers.find(c => c.id === ag.customerId);
            const photo = ag.customerPhotoUrl || cust?.photoUrl;
            return (
              <div key={`mob-${ag.id}`} className="p-3.5 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {photo ? (
                      <img
                        src={photo}
                        alt={ag.customerName}
                        className="w-10 h-10 rounded-lg object-cover border border-slate-200 shrink-0"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-lg bg-[#0B2A6B]/10 text-[#0B2A6B] font-bold flex items-center justify-center shrink-0">
                        {ag.customerName.slice(0, 1).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate">{ag.customerName}</div>
                      <div className="text-[11px] font-mono text-[#0B2A6B] font-semibold">
                        {ag.agreementCode} · {ag.customerMobile}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {ag.nextDueDate
                          ? `${bi('Next', 'পরবর্তী')}: ${formatLocalizedDate(ag.nextDueDate)}`
                          : bi('Completed', 'সম্পন্ন')}
                      </div>
                    </div>
                  </div>
                  <div className="shrink-0">{statusBadge(ag)}</div>
                </div>

                <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100">
                  <div>
                    <span className="block text-[10px] text-slate-500">
                      {bi(`Monthly (${ag.durationMonths}M)`, `মাসিক (${formatNum(ag.durationMonths)} মাস)`)}
                    </span>
                    <span className="font-mono-num font-bold text-slate-900">
                      {formatMoney(ag.monthlyInstallment)}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[10px] text-slate-500">{bi('Paid', 'পরিশোধিত')}</span>
                    <span className="font-mono-num font-semibold text-emerald-700">
                      {formatMoney(ag.totalPaidAmount)}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="block text-[10px] text-slate-500">{bi('Remaining', 'অবশিষ্ট')}</span>
                    <span className={`font-mono-num font-bold ${ag.remainingDue > 0 ? 'text-amber-800' : 'text-slate-400'}`}>
                      {formatMoney(ag.remainingDue)}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setSlipAgreement(ag)}
                    className="min-h-[38px] px-3 inline-flex items-center gap-1 rounded-lg bg-[#0B2A6B]/10 text-[#0B2A6B] font-semibold cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>{bi('Slip', 'স্লিপ')}</span>
                  </button>
                  {ag.remainingDue > 0 && canCollect && (
                    <button
                      type="button"
                      onClick={() => handleOpenCollectPayment(ag)}
                      className="min-h-[38px] px-3 inline-flex items-center gap-1 rounded-lg bg-emerald-600 text-white font-semibold cursor-pointer"
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      <span>{bi('Collect', 'আদায়')}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setDetailAgreementId(ag.id)}
                    className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center rounded-lg text-slate-700 bg-slate-100 border border-slate-200 cursor-pointer"
                    aria-label={bi('View Schedule & Payment History', 'সময়সূচি ও পেমেন্ট ইতিহাস দেখুন')}
                  >
                    <Eye className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
          {filteredAgreements.length === 0 && (
            <div className="py-10 text-center text-slate-400">
              <CalendarClock className="w-8 h-8 mx-auto mb-2 opacity-40" />
              <p className="text-xs font-medium">{bi('No installment agreements found.', 'কোনো কিস্তি চুক্তি পাওয়া যায়নি।')}</p>
            </div>
          )}
        </div>

        {/* Tablet & Desktop Table View */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-semibold">{bi('Customer', 'গ্রাহক')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Agreement & Invoice', 'চুক্তি ও চালান')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Purchase / Down', 'মোট মূল্য / ডাউন')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Monthly (1–6M)', 'মাসিক (১–৬ মাস)')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Paid / Remaining Due', 'পরিশোধ / অবশিষ্ট বকেয়া')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Next / Last Date', 'পরবর্তী / শেষ তারিখ')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Status', 'অবস্থা')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Actions', 'কার্যক্রম')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredAgreements.map(ag => {
                const cust = customers.find(c => c.id === ag.customerId);
                const photo = ag.customerPhotoUrl || cust?.photoUrl;
                const maskedNid = maskNidNumber(ag.customerNidNumber || cust?.nidNumber);
                return (
                  <tr key={ag.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        {photo ? (
                          <img
                            src={photo}
                            alt={ag.customerName}
                            className="w-9 h-9 rounded-lg object-cover border border-slate-200 shrink-0"
                          />
                        ) : (
                          <div className="w-9 h-9 rounded-lg bg-[#0B2A6B]/10 text-[#0B2A6B] font-bold flex items-center justify-center shrink-0">
                            {ag.customerName.slice(0, 1).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 truncate max-w-[160px]">
                            {ag.customerName}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {ag.customerMobile}
                          </div>
                          {maskedNid && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] text-emerald-700 font-mono">
                              <ShieldCheck className="w-3 h-3" /> {bi('NID', 'এনআইডি')}: {maskedNid}
                            </span>
                          )}
                        </div>
                      </div>
                    </td>

                    <td className="px-4 py-3">
                      <div className="font-bold text-[#0B2A6B] font-mono">
                        {ag.agreementCode}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        {ag.invoiceNumber ? `${bi('Inv', 'চালান')}: ${ag.invoiceNumber}` : bi('Direct Agreement', 'সরাসরি চুক্তি')}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {formatLocalizedDate(ag.agreementDate)}
                      </div>
                    </td>

                    <td className="px-4 py-3 text-right font-mono-num">
                      <div className="font-semibold text-slate-900">
                        {formatMoney(ag.totalPurchaseAmount)}
                      </div>
                      <div className="text-[11px] text-emerald-700">
                        {bi('Down', 'ডাউন')}: {formatMoney(ag.downPayment)}
                      </div>
                    </td>

                    <td className="px-4 py-3 text-right font-mono-num">
                      <div className="font-bold text-slate-900">
                        {formatMoney(ag.monthlyInstallment)}
                      </div>
                      <div className="text-[10px] text-purple-700 font-semibold">
                        {bi(
                          `${ag.durationMonths} Month${ag.durationMonths > 1 ? 's' : ''}`,
                          `${formatNum(ag.durationMonths)} মাস`
                        )}
                      </div>
                    </td>

                    <td className="px-4 py-3 text-right font-mono-num">
                      <div className="text-[11px] text-emerald-700 font-semibold">
                        {bi('Paid', 'পরিশোধ')}: {formatMoney(ag.totalPaidAmount)}
                      </div>
                      <div
                        className={`font-bold text-sm ${
                          ag.remainingDue > 0 ? 'text-amber-800' : 'text-slate-400'
                        }`}
                      >
                        {bi('Due', 'বকেয়া')}: {formatMoney(ag.remainingDue)}
                      </div>
                    </td>

                    <td className="px-4 py-3 text-[11px]">
                      {ag.nextDueDate ? (
                        <div className="font-medium text-slate-800">
                          {bi('Next', 'পরবর্তী')}: {formatLocalizedDate(ag.nextDueDate)}
                        </div>
                      ) : (
                        <div className="text-emerald-700 font-semibold">{bi('Completed', 'সম্পন্ন')}</div>
                      )}
                      <div className="text-[10px] text-slate-500">
                        {bi('Last Paid', 'সর্বশেষ জমা')}: {ag.lastPaymentDate ? formatLocalizedDate(ag.lastPaymentDate) : '—'}
                      </div>
                    </td>

                    <td className="px-4 py-3 whitespace-nowrap">{statusBadge(ag)}</td>

                    <td className="px-4 py-3 text-right whitespace-nowrap">
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSlipAgreement(ag)}
                          title={bi('Preview / Print / Download Customer Slip', 'গ্রাহক স্লিপ প্রিভিউ / প্রিন্ট / ডাউনলোড')}
                          className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0B2A6B]/10 hover:bg-[#0B2A6B]/15 text-[#0B2A6B] font-semibold transition-colors cursor-pointer"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>{bi('Slip', 'স্লিপ')}</span>
                        </button>

                        {ag.remainingDue > 0 && canCollect && (
                          <button
                            type="button"
                            onClick={() => handleOpenCollectPayment(ag)}
                            title={bi('Collect Installment Payment', 'কিস্তির টাকা আদায় করুন')}
                            className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold transition-colors cursor-pointer"
                          >
                            <CreditCard className="w-3.5 h-3.5" />
                            <span>{bi('Collect', 'আদায়')}</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => setDetailAgreementId(ag.id)}
                          title={bi('View Schedule & Payment History', 'সময়সূচি ও পেমেন্ট ইতিহাস দেখুন')}
                          className="p-1.5 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 border border-slate-200 transition-colors cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}

              {filteredAgreements.length === 0 && (
                <tr>
                  <td colSpan={8} className="py-12 text-center text-slate-400">
                    <CalendarClock className="w-8 h-8 mx-auto mb-2 opacity-40" />
                    <p className="text-xs font-medium">{bi('No installment agreements found.', 'কোনো কিস্তি চুক্তি পাওয়া যায়নি।')}</p>
                    {canCreate && (
                      <button
                        type="button"
                        onClick={handleOpenNewModal}
                        className="mt-3 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0B2A6B] text-white text-xs font-semibold cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        {bi('Create First Installment Sale', 'প্রথম কিস্তি বিক্রয় তৈরি করুন')}
                      </button>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Customer Installment Slip Preview / Print / PDF Modal */}
      <InstallmentSlipPreviewModal
        isOpen={Boolean(slipAgreement)}
        agreement={slipAgreement}
        customer={
          slipAgreement
            ? customers.find(c => c.id === slipAgreement.customerId) || null
            : null
        }
        settings={settings}
        activeBranch={activeBranch}
        onClose={() => setSlipAgreement(null)}
      />

      {/* Payment Collection Modal */}
      {collectingAgreement && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto p-5 space-y-4">
            <div className="flex items-center justify-between border-b pb-2.5">
              <div>
                <h3 className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                  <CreditCard className="w-4 h-4 text-emerald-600" />
                  <span>{bi('Collect Installment Payment', 'কিস্তির টাকা আদায়')}</span>
                </h3>
                <p className="text-[11px] text-slate-500">
                  {collectingAgreement.customerName} · {collectingAgreement.agreementCode}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCollectingAgreement(null)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {lastCompletedPayment ? (
              <div className="space-y-4 text-xs">
                <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-center space-y-1.5">
                  <CheckCircle2 className="w-8 h-8 text-emerald-600 mx-auto" />
                  <div className="font-bold text-emerald-950 text-sm">
                    {bi('Installment Payment Recorded!', 'কিস্তির টাকা জমা হয়েছে!')}
                  </div>
                  <div className="text-slate-700 font-mono-num">
                    {bi('Receipt', 'রসিদ')}: <strong>{lastCompletedPayment.payment.receiptNumber}</strong> · {bi('Paid', 'জমা')}:{' '}
                    <strong>{formatMoney(lastCompletedPayment.payment.amount)}</strong>
                  </div>
                  <div className="text-[11px] text-emerald-800">
                    {bi('Remaining Agreement Balance', 'চুক্তির অবশিষ্ট বকেয়া')}:{' '}
                    <strong className="font-mono-num">
                      {formatMoney(lastCompletedPayment.agreement.remainingDue)}
                    </strong>
                  </div>
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setCollectingAgreement(null)}
                    className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer"
                  >
                    {bi('Done', 'সম্পন্ন')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const res = printInstallmentPaymentReceipt({
                        payment: lastCompletedPayment.payment,
                        agreement: lastCompletedPayment.agreement,
                        settings,
                        activeBranch,
                      });
                      if (res.opened) {
                        feedback.showInfo(
                          bi('Print dialog opened', 'প্রিন্ট ডায়ালগ খোলা হয়েছে'),
                          bi(
                            `Receipt ${lastCompletedPayment.payment.receiptNumber} sent to print dialog.`,
                            `রসিদ ${lastCompletedPayment.payment.receiptNumber} প্রিন্টের জন্য পাঠানো হয়েছে।`
                          )
                        );
                      } else if (!res.cancelled && res.error) {
                        feedback.showError(bi('Print failed', 'প্রিন্ট ব্যর্থ'), res.error);
                      }
                    }}
                    title={bi('Print installment payment receipt', 'কিস্তি জমার রসিদ প্রিন্ট করুন')}
                    className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#0B2A6B] hover:brightness-110 rounded-lg active:scale-95 transition-all cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    <span>{bi('Print Payment Receipt', 'জমার রসিদ প্রিন্ট')}</span>
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSubmitPayment} className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-2 p-2.5 bg-slate-50 rounded-xl border border-slate-200">
                  <div>
                    <span className="text-[10px] text-slate-500 block">{bi('Remaining Balance', 'অবশিষ্ট বকেয়া')}</span>
                    <span className="font-bold text-sm font-mono-num text-amber-800">
                      {formatMoney(collectingAgreement.remainingDue)}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] text-slate-500 block">{bi('Monthly Installment', 'মাসিক কিস্তি')}</span>
                    <span className="font-bold text-sm font-mono-num text-slate-900">
                      {formatMoney(collectingAgreement.monthlyInstallment)}
                    </span>
                  </div>
                </div>

                {payError && (
                  <div className="p-2 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg font-medium">
                    {payError}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {bi('Payment Amount *', 'জমার পরিমাণ *')}
                    </label>
                    <input
                      type="number"
                      required
                      min="1"
                      step="any"
                      max={collectingAgreement.remainingDue}
                      value={payAmount}
                      onChange={e =>
                        setPayAmount(e.target.value === '' ? '' : Number(e.target.value))
                      }
                      className="w-full p-2 border border-slate-200 rounded-lg font-mono-num font-bold text-emerald-700 text-sm"
                    />
                    <div className="flex gap-1 mt-1">
                      <button
                        type="button"
                        onClick={() =>
                          setPayAmount(
                            Math.min(
                              collectingAgreement.remainingDue,
                              collectingAgreement.monthlyInstallment
                            )
                          )
                        }
                        className="px-1.5 py-0.5 bg-slate-100 hover:bg-slate-200 rounded text-[10px] font-semibold text-slate-700 cursor-pointer"
                      >
                        {bi('1 Month', '১ মাস')}
                      </button>
                      <button
                        type="button"
                        onClick={() => setPayAmount(collectingAgreement.remainingDue)}
                        className="px-1.5 py-0.5 bg-emerald-50 hover:bg-emerald-100 rounded text-[10px] font-semibold text-emerald-800 cursor-pointer"
                      >
                        {bi('Full Due', 'সম্পূর্ণ বকেয়া')}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {bi('Payment Date *', 'জমার তারিখ *')}
                    </label>
                    <input
                      type="date"
                      required
                      value={payDate}
                      onChange={e => setPayDate(e.target.value)}
                      className="w-full p-2 border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">{bi('Method', 'মাধ্যম')}</label>
                    <select
                      value={payMethod}
                      onChange={e => setPayMethod(e.target.value as PaymentMethod)}
                      className="w-full p-2 border border-slate-200 rounded-lg bg-white capitalize"
                    >
                      <option value="cash">{paymentLabel('cash')}</option>
                      <option value="bkash">{paymentLabel('bkash')}</option>
                      <option value="nagad">{paymentLabel('nagad')}</option>
                      <option value="rocket">{paymentLabel('rocket')}</option>
                      <option value="bank">{paymentLabel('bank')}</option>
                      <option value="card">{paymentLabel('card')}</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {bi('Deposit Account *', 'জমার অ্যাকাউন্ট *')}
                    </label>
                    <select
                      required
                      value={payAccountId}
                      onChange={e => setPayAccountId(e.target.value)}
                      className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                    >
                      {accounts.map(acc => (
                        <option key={acc.id} value={acc.id}>
                          {acc.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {bi('Receipt Number', 'রসিদ নম্বর')}
                    </label>
                    <input
                      type="text"
                      value={payReceiptNo}
                      onChange={e => setPayReceiptNo(e.target.value)}
                      className="w-full p-2 border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {bi('Collected By', 'আদায়কারী')}
                    </label>
                    <input
                      type="text"
                      value={payCollectedBy}
                      onChange={e => setPayCollectedBy(e.target.value)}
                      className="w-full p-2 border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">{bi('Remarks', 'মন্তব্য')}</label>
                  <input
                    type="text"
                    value={payRemarks}
                    onChange={e => setPayRemarks(e.target.value)}
                    placeholder={bi('Optional note or installment month reference', 'ঐচ্ছিক মন্তব্য বা কিস্তির মাসের তথ্য')}
                    className="w-full p-2 border border-slate-200 rounded-lg"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t">
                  <button
                    type="button"
                    onClick={() => setCollectingAgreement(null)}
                    className="px-3.5 py-2 text-xs text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
                  >
                    {bi('Cancel', 'বাতিল')}
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingPay}
                    className="px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg shadow-xs cursor-pointer"
                  >
                    {isSubmittingPay ? bi('Recording...', 'সংরক্ষণ হচ্ছে...') : bi('Confirm Payment', 'পেমেন্ট নিশ্চিত করুন')}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Agreement Full Profile, Schedule & Payment History / Reversal Modal */}
      {detailAgreement && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-900/65 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[92vh] flex flex-col overflow-hidden my-auto">
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3 shrink-0">
              <div>
                <h3 className="font-bold text-sm sm:text-base text-slate-900 flex items-center gap-2">
                  <FileText className="w-4 h-4 text-[#0B2A6B]" />
                  <span>{bi('Installment Agreement', 'কিস্তি চুক্তি')} · {detailAgreement.agreementCode}</span>
                  {statusBadge(detailAgreement)}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {bi('Customer', 'গ্রাহক')}: <strong>{detailAgreement.customerName}</strong> ({detailAgreement.customerMobile})
                  {detailAgreement.invoiceNumber && ` · ${bi('Invoice', 'চালান')}: ${detailAgreement.invoiceNumber}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDetailAgreementId(null);
                  setReversingPaymentId(null);
                }}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
              {/* Complete §5 Metrics Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] text-slate-500 block">{bi('Total Purchase', 'মোট ক্রয়মূল্য')}</span>
                  <span className="font-bold text-sm font-mono-num text-slate-900">
                    {formatMoney(detailAgreement.totalPurchaseAmount)}
                  </span>
                </div>
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
                  <span className="text-[10px] text-emerald-700 block">{bi('Down Payment', 'ডাউন পেমেন্ট')}</span>
                  <span className="font-bold text-sm font-mono-num text-emerald-900">
                    {formatMoney(detailAgreement.downPayment)}
                  </span>
                </div>
                <div className="p-3 rounded-xl bg-blue-50 border border-blue-200">
                  <span className="text-[10px] text-blue-700 block">{bi('Installment Balance', 'কিস্তি ব্যালেন্স')}</span>
                  <span className="font-bold text-sm font-mono-num text-blue-950">
                    {formatMoney(detailAgreement.installmentBalance)}
                  </span>
                </div>
                <div className="p-3 rounded-xl bg-purple-50 border border-purple-200">
                  <span className="text-[10px] text-purple-700 block">{bi('Duration & Monthly', 'মেয়াদ ও মাসিক')}</span>
                  <span className="font-bold text-sm font-mono-num text-purple-950">
                    {bi(`${detailAgreement.durationMonths}M`, `${formatNum(detailAgreement.durationMonths)} মাস`)} × {formatMoney(detailAgreement.monthlyInstallment)}
                  </span>
                </div>
                <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200">
                  <span className="text-[10px] text-emerald-700 block">{bi('Total Installments Paid', 'মোট কিস্তি পরিশোধ')}</span>
                  <span className="font-bold text-sm font-mono-num text-emerald-800">
                    {formatMoney(detailAgreement.totalPaidAmount)}
                  </span>
                </div>
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-300">
                  <span className="text-[10px] text-amber-800 font-semibold block">{bi('Remaining Due', 'অবশিষ্ট বকেয়া')}</span>
                  <span className="font-bold text-sm font-mono-num text-amber-950">
                    {formatMoney(detailAgreement.remainingDue)}
                  </span>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] text-slate-500 block">{bi('Last Payment Date', 'সর্বশেষ জমার তারিখ')}</span>
                  <span className="font-bold text-slate-900">
                    {detailAgreement.lastPaymentDate
                      ? formatLocalizedDate(detailAgreement.lastPaymentDate)
                      : bi('No payment yet', 'এখনো কোনো পেমেন্ট হয়নি')}
                  </span>
                </div>
                <div className="p-3 rounded-xl bg-rose-50/70 border border-rose-200">
                  <span className="text-[10px] text-rose-700 block">{bi('Next Due / Overdue', 'পরবর্তী / মেয়াদোত্তীর্ণ')}</span>
                  <span className="font-bold text-rose-900 block">
                    {detailAgreement.nextDueDate
                      ? formatLocalizedDate(detailAgreement.nextDueDate)
                      : bi('Settled', 'পরিশোধিত')}
                  </span>
                  {detailAgreement.overdueAmount > 0 && (
                    <span className="text-[10px] font-bold font-mono-num text-rose-700">
                      {bi('Overdue', 'মেয়াদোত্তীর্ণ')}: {formatMoney(detailAgreement.overdueAmount)}
                    </span>
                  )}
                </div>
              </div>

              {/* Installment Schedule Table */}
              <div className="space-y-2">
                <h4 className="font-bold text-slate-800 flex items-center gap-1.5">
                  <CalendarClock className="w-4 h-4 text-[#0B2A6B]" />
                  <span>
                    {bi(
                      `Installment Schedule (${detailAgreement.durationMonths} Months)`,
                      `কিস্তির সময়সূচি (${formatNum(detailAgreement.durationMonths)} মাস)`
                    )}
                  </span>
                </h4>
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="px-3 py-2">#</th>
                        <th className="px-3 py-2">{bi('Installment', 'কিস্তি')}</th>
                        <th className="px-3 py-2">{bi('Due Date', 'নির্ধারিত তারিখ')}</th>
                        <th className="px-3 py-2 text-right">{bi('Amount', 'পরিমাণ')}</th>
                        <th className="px-3 py-2 text-right">{bi('Paid', 'পরিশোধ')}</th>
                        <th className="px-3 py-2 text-center">{bi('Status', 'অবস্থা')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {detailAgreement.schedule.map(row => (
                        <tr key={row.installmentNumber}>
                          <td className="px-3 py-2 font-mono">{formatNum(row.installmentNumber)}</td>
                          <td className="px-3 py-2 font-medium">{language === 'bn' ? row.labelBn : row.labelEn}</td>
                          <td className="px-3 py-2 font-mono">{formatLocalizedDate(row.dueDate)}</td>
                          <td className="px-3 py-2 text-right font-mono-num font-bold">
                            {formatMoney(row.amount)}
                          </td>
                          <td className="px-3 py-2 text-right font-mono-num text-emerald-700">
                            {formatMoney(row.paidAmount)}
                          </td>
                          <td className="px-3 py-2 text-center">
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                row.status === 'paid'
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : row.status === 'overdue'
                                  ? 'bg-rose-100 text-rose-800'
                                  : row.status === 'partial'
                                  ? 'bg-sky-100 text-sky-800'
                                  : 'bg-amber-100 text-amber-800'
                              }`}
                            >
                              {statusLabel(row.status)}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Payment Collection History & Immutable Reversal */}
              <div className="space-y-2">
                <h4 className="font-bold text-slate-800 flex items-center gap-1.5">
                  <History className="w-4 h-4 text-emerald-600" />
                  <span>{bi(`Payment History (${detailPayments.length})`, `পেমেন্ট ইতিহাস (${formatNum(detailPayments.length)})`)}</span>
                </h4>
                <div className="border border-slate-200 rounded-xl divide-y divide-slate-100">
                  {detailPayments.map(pmt => (
                    <div key={pmt.id} className="p-3 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold font-mono text-slate-900">
                              {pmt.receiptNumber}
                            </span>
                            <span className="text-[11px] uppercase px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 font-semibold">
                              {paymentLabel(pmt.paymentMethod)}
                            </span>
                            {pmt.status === 'reversed' ? (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-100 text-rose-800">
                                {bi('REVERSED', 'রিভার্সকৃত')}
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800">
                                {bi('POSTED', 'জমাকৃত')}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {bi('Date', 'তারিখ')}: {formatLocalizedDate(pmt.paymentDate)} · {bi('By', 'আদায়কারী')}: {pmt.collectedBy}
                            {pmt.accountName && ` · ${bi('Account', 'অ্যাকাউন্ট')}: ${pmt.accountName}`}
                          </div>
                          {pmt.remarks && (
                            <div className="text-[11px] text-slate-600 italic mt-0.5">
                              {pmt.remarks}
                            </div>
                          )}
                          {pmt.status === 'reversed' && pmt.reversalReason && (
                            <div className="text-[11px] text-rose-700 mt-0.5">
                              {bi('Reversed reason', 'রিভার্সের কারণ')}: {pmt.reversalReason}
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          <span
                            className={`font-bold font-mono-num text-sm ${
                              pmt.status === 'reversed'
                                ? 'line-through text-slate-400'
                                : 'text-emerald-700'
                            }`}
                          >
                            {formatMoney(pmt.amount)}
                          </span>

                          {pmt.status === 'posted' && (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  printInstallmentPaymentReceipt({
                                    payment: pmt,
                                    agreement: detailAgreement,
                                    settings,
                                    activeBranch,
                                  })
                                }
                                title={bi('Print Payment Receipt', 'পেমেন্ট রসিদ প্রিন্ট করুন')}
                                className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded border border-slate-200 cursor-pointer"
                              >
                                <Printer className="w-3.5 h-3.5" />
                              </button>
                              {canReverse && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setReversingPaymentId(pmt.id);
                                    setReversalReason('');
                                  }}
                                  title={bi('Reverse / Correct Payment (Immutable Audit)', 'পেমেন্ট রিভার্স / সংশোধন করুন (অডিট সংরক্ষিত)')}
                                  className="flex items-center gap-1 px-2 py-1 text-[11px] font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded cursor-pointer"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>{bi('Reverse', 'রিভার্স')}</span>
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>

                      {reversingPaymentId === pmt.id && (
                        <div className="p-2.5 bg-rose-50 border border-rose-200 rounded-lg flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                          <input
                            type="text"
                            value={reversalReason}
                            onChange={e => setReversalReason(e.target.value)}
                            placeholder={bi('Reason for reversing this payment (required)...', 'এই পেমেন্ট রিভার্স করার কারণ লিখুন (আবশ্যক)...')}
                            className="flex-1 p-1.5 border border-rose-300 rounded bg-white text-xs"
                          />
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setReversingPaymentId(null)}
                              className="px-2.5 py-1 text-[11px] text-slate-600 hover:bg-white rounded cursor-pointer"
                            >
                              {bi('Cancel', 'বাতিল')}
                            </button>
                            <button
                              type="button"
                              disabled={isReversing}
                              onClick={() => handleConfirmReverse(pmt.id)}
                              className="px-3 py-1 text-[11px] font-bold text-white bg-rose-600 hover:bg-rose-700 rounded cursor-pointer"
                            >
                              {isReversing ? bi('Reversing...', 'রিভার্স হচ্ছে...') : bi('Confirm Reverse', 'রিভার্স নিশ্চিত করুন')}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}

                  {detailPayments.length === 0 && (
                    <div className="py-6 text-center text-slate-400 text-xs">
                      {bi('No installment payments collected yet.', 'এখনো কোনো কিস্তির টাকা আদায় হয়নি।')}
                    </div>
                  )}
                </div>
              </div>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setSlipAgreement(detailAgreement)}
                className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-bold text-[#0B2A6B] bg-white border border-[#0B2A6B]/30 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                <Printer className="w-4 h-4" />
                <span>{bi('Customer Slip Preview / PDF', 'গ্রাহক স্লিপ প্রিভিউ / পিডিএফ')}</span>
              </button>

              <div className="flex items-center gap-2">
                {detailAgreement.remainingDue > 0 && canCollect && (
                  <button
                    type="button"
                    onClick={() => {
                      const ag = detailAgreement;
                      setDetailAgreementId(null);
                      handleOpenCollectPayment(ag);
                    }}
                    className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg cursor-pointer"
                  >
                    <CreditCard className="w-4 h-4" />
                    <span>{bi('Collect Payment', 'টাকা আদায়')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDetailAgreementId(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-200 hover:bg-slate-300 rounded-lg cursor-pointer"
                >
                  {bi('Close', 'বন্ধ করুন')}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* New Installment Sale / Convert Existing Due Modal */}
      {isNewModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/65 backdrop-blur-xs overflow-y-auto">
          <form
            onSubmit={handleSubmitNewAgreement}
            className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-3xl max-h-[94vh] flex flex-col overflow-hidden my-auto"
          >
            <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2">
                <CalendarClock className="w-5 h-5 text-[#0B2A6B]" />
                <div>
                  <h3 className="font-bold text-sm text-slate-900">
                    {bi('Create Installment Agreement (1–6 Months)', 'কিস্তি চুক্তি তৈরি করুন (১–৬ মাস)')}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {bi(
                      'Record a new installment sale or attach a schedule to an existing due invoice.',
                      'নতুন কিস্তি বিক্রয় রেকর্ড করুন বা পূর্বের বকেয়া চালানে কিস্তির সময়সূচি যুক্ত করুন।'
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsNewModalOpen(false)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
              {/* Mode Switcher */}
              <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl">
                <button
                  type="button"
                  onClick={() => {
                    setNewMode('new_sale');
                    setCreateError(null);
                  }}
                  className={`py-2 px-3 rounded-lg font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                    newMode === 'new_sale'
                      ? 'bg-[#0B2A6B] text-white shadow-xs'
                      : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  <ShoppingBag className="w-3.5 h-3.5" />
                  <span>{bi('New Installment Sale', 'নতুন কিস্তি বিক্রয়')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setNewMode('from_due_sale');
                    setCreateError(null);
                  }}
                  className={`py-2 px-3 rounded-lg font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                    newMode === 'from_due_sale'
                      ? 'bg-[#0B2A6B] text-white shadow-xs'
                      : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>
                    {bi(
                      `Existing Due Invoice (${eligibleDueSales.length})`,
                      `পূর্বের বকেয়া চালান (${formatNum(eligibleDueSales.length)})`
                    )}
                  </span>
                </button>
              </div>

              {createError && (
                <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg font-medium">
                  {createError}
                </div>
              )}

              {/* Customer Selection */}
              <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-slate-800 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-[#0B2A6B]" />
                    <span>{bi('Customer *', 'গ্রাহক *')}</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowQuickCustomer(v => !v)}
                    className="flex items-center gap-1 text-[11px] font-bold text-[#0B2A6B] hover:underline cursor-pointer"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>
                      {showQuickCustomer
                        ? bi('Cancel Quick Add', 'দ্রুত যোগ বাতিল')
                        : bi('+ Quick Add Customer & KYC', '+ নতুন গ্রাহক ও KYC যোগ')}
                    </span>
                  </button>
                </div>

                {showQuickCustomer ? (
                  <div className="p-3 bg-white border border-slate-200 rounded-xl space-y-2.5">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={qcName}
                        onChange={e => setQcName(e.target.value)}
                        placeholder={bi('Customer Full Name *', 'গ্রাহকের পূর্ণ নাম *')}
                        className="p-2 border border-slate-200 rounded-lg"
                      />
                      <input
                        type="text"
                        value={qcMobile}
                        onChange={e => setQcMobile(e.target.value)}
                        placeholder={bi('Mobile Number *', 'মোবাইল নম্বর *')}
                        className="p-2 border border-slate-200 rounded-lg font-mono"
                      />
                      <input
                        type="text"
                        value={qcAddress}
                        onChange={e => setQcAddress(e.target.value)}
                        placeholder={bi('Address (Optional)', 'ঠিকানা (ঐচ্ছিক)')}
                        className="p-2 border border-slate-200 rounded-lg"
                      />
                      <input
                        type="text"
                        value={qcNidNumber}
                        onChange={e => setQcNidNumber(e.target.value)}
                        placeholder={bi('NID Number (Optional)', 'এনআইডি নম্বর (ঐচ্ছিক)')}
                        className="p-2 border border-slate-200 rounded-lg font-mono"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                      <label className="flex items-center gap-1.5 px-2.5 py-1.5 border border-dashed border-slate-300 rounded-lg cursor-pointer hover:bg-slate-50">
                        <ImagePlus className="w-3.5 h-3.5 text-[#0B2A6B]" />
                        <span className="truncate">
                          {qcPhotoUrl ? bi('Photo Attached ✓', 'ছবি সংযুক্ত ✓') : bi('Customer Photo (Opt)', 'গ্রাহকের ছবি (ঐচ্ছিক)')}
                        </span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={e => handleKycImagePick(e.target.files?.[0], setQcPhotoUrl)}
                        />
                      </label>
                      <label className="flex items-center gap-1.5 px-2.5 py-1.5 border border-dashed border-slate-300 rounded-lg cursor-pointer hover:bg-slate-50">
                        <ImagePlus className="w-3.5 h-3.5 text-[#0B2A6B]" />
                        <span className="truncate">
                          {qcNidFrontUrl ? bi('NID Front ✓', 'এনআইডি সামনের অংশ ✓') : bi('NID Front (Opt)', 'এনআইডি সামনে (ঐচ্ছিক)')}
                        </span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={e => handleKycImagePick(e.target.files?.[0], setQcNidFrontUrl)}
                        />
                      </label>
                      <label className="flex items-center gap-1.5 px-2.5 py-1.5 border border-dashed border-slate-300 rounded-lg cursor-pointer hover:bg-slate-50">
                        <ImagePlus className="w-3.5 h-3.5 text-[#0B2A6B]" />
                        <span className="truncate">
                          {qcNidBackUrl ? bi('NID Back ✓', 'এনআইডি পেছনের অংশ ✓') : bi('NID Back (Opt)', 'এনআইডি পেছনে (ঐচ্ছিক)')}
                        </span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={e => handleKycImagePick(e.target.files?.[0], setQcNidBackUrl)}
                        />
                      </label>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <label className="flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={qcConsent}
                          onChange={e => setQcConsent(e.target.checked)}
                        />
                        <span>
                          {bi(
                            'Customer consented to private KYC verification storage',
                            'গ্রাহক ব্যক্তিগত KYC তথ্য সংরক্ষণে সম্মতি দিয়েছেন'
                          )}
                        </span>
                      </label>
                      <button
                        type="button"
                        onClick={handleSaveQuickCustomer}
                        className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg cursor-pointer"
                      >
                        {bi('Save & Select Customer', 'সংরক্ষণ ও নির্বাচন করুন')}
                      </button>
                    </div>
                  </div>
                ) : (
                  <select
                    value={selectedCustomerId}
                    onChange={e => {
                      setSelectedCustomerId(e.target.value);
                      setSelectedExistingSaleId('');
                    }}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white font-medium"
                  >
                    <option value="">{bi('-- Select Customer --', '-- গ্রাহক নির্বাচন করুন --')}</option>
                    {customers.map(c => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.mobile}) {c.currentDue > 0 ? `· ${bi('Existing Due', 'পূর্বের বকেয়া')} ${formatMoney(c.currentDue)}` : ''}
                      </option>
                    ))}
                  </select>
                )}
              </div>

              {newMode === 'from_due_sale' ? (
                <div className="p-3.5 rounded-xl border border-slate-200 space-y-2">
                  <label className="font-bold text-slate-800 block">
                    {bi('Select Unlinked Due Invoice *', 'অসংযুক্ত বকেয়া চালান নির্বাচন করুন *')}
                  </label>
                  <select
                    value={selectedExistingSaleId}
                    onChange={e => setSelectedExistingSaleId(e.target.value)}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="">{bi('-- Select Due Invoice --', '-- বকেয়া চালান নির্বাচন করুন --')}</option>
                    {eligibleDueSales.map(s => (
                      <option key={s.id} value={s.id}>
                        {s.invoiceNumber} · {s.customerName} · {bi('Total', 'মোট')} {formatMoney(s.total)} · {bi('Paid', 'পরিশোধ')} {formatMoney(s.paid)} · {bi('Due', 'বকেয়া')} {formatMoney(s.due)}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                /* Product Picker & Cart Rows */
                <div className="p-3.5 rounded-xl border border-slate-200 space-y-3">
                  <label className="font-bold text-slate-800 block">
                    {bi('Select Products for Installment Sale *', 'কিস্তি বিক্রয়ের জন্য পণ্য নির্বাচন করুন *')}
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                    <select
                      value={pickerProductId}
                      onChange={e => {
                        setPickerProductId(e.target.value);
                        const prod = activeProducts.find(p => p.id === e.target.value);
                        setPickerVariantId(prod?.variants?.[0]?.id || '');
                      }}
                      className="sm:col-span-5 p-2 border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="">{bi('-- Choose Product --', '-- পণ্য বাছাই করুন --')}</option>
                      {activeProducts.map(p => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({formatMoney(p.salePrice)} · {bi('Stock', 'স্টক')} {formatNum(getBranchStockForProduct(p.id))})
                        </option>
                      ))}
                    </select>

                    <select
                      value={pickerVariantId}
                      disabled={!selectedPickerProduct?.variants?.length}
                      onChange={e => setPickerVariantId(e.target.value)}
                      className="sm:col-span-4 p-2 border border-slate-200 rounded-lg bg-white disabled:bg-slate-100"
                    >
                      {!selectedPickerProduct?.variants?.length ? (
                        <option value="">{bi('Standard / No Variant', 'স্ট্যান্ডার্ড / ভ্যারিয়েন্ট নেই')}</option>
                      ) : (
                        selectedPickerProduct.variants.map(v => (
                          <option key={v.id} value={v.id}>
                            {v.color} / {v.size} ({formatMoney(v.salePrice ?? selectedPickerProduct.salePrice)} · {bi('Stock', 'স্টক')}{' '}
                            {formatNum(getBranchStockForProduct(selectedPickerProduct.id, v.id))})
                          </option>
                        ))
                      )}
                    </select>

                    <input
                      type="number"
                      min="1"
                      value={pickerQty}
                      onChange={e => setPickerQty(Math.max(1, Number(e.target.value) || 1))}
                      className="sm:col-span-1 p-2 border border-slate-200 rounded-lg text-center font-mono"
                    />

                    <button
                      type="button"
                      onClick={handleAddDraftItem}
                      disabled={!pickerProductId}
                      className="sm:col-span-2 px-3 py-2 bg-[#0B2A6B] hover:brightness-110 disabled:opacity-40 text-white font-bold rounded-lg cursor-pointer"
                    >
                      {bi('+ Add', '+ যোগ করুন')}
                    </button>
                  </div>

                  {draftItems.length > 0 && (
                    <div className="border border-slate-200 rounded-lg overflow-hidden">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-slate-50 border-b border-slate-200">
                          <tr>
                            <th className="px-2.5 py-1.5">{bi('Product', 'পণ্য')}</th>
                            <th className="px-2.5 py-1.5 text-center">{bi('Size/Color', 'সাইজ/রঙ')}</th>
                            <th className="px-2.5 py-1.5 text-center">{bi('Qty', 'পরিমাণ')}</th>
                            <th className="px-2.5 py-1.5 text-right">{bi('Price', 'দর')}</th>
                            <th className="px-2.5 py-1.5 text-right">{bi('Total', 'মোট')}</th>
                            <th className="px-2.5 py-1.5" />
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {draftItems.map(item => (
                            <tr key={item.rowKey}>
                              <td className="px-2.5 py-1.5 font-semibold">{item.productName}</td>
                              <td className="px-2.5 py-1.5 text-center text-slate-600">
                                {item.size} / {item.color}
                              </td>
                              <td className="px-2.5 py-1.5 text-center font-mono">{formatNum(item.quantity)}</td>
                              <td className="px-2.5 py-1.5 text-right font-mono-num">
                                {formatMoney(item.unitPrice)}
                              </td>
                              <td className="px-2.5 py-1.5 text-right font-mono-num font-bold">
                                {formatMoney(roundMoney(item.unitPrice * item.quantity))}
                              </td>
                              <td className="px-2.5 py-1.5 text-right">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setDraftItems(prev => prev.filter(r => r.rowKey !== item.rowKey))
                                  }
                                  className="text-rose-500 hover:text-rose-700 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* Down Payment + 1-6 Months Duration + First Due Date */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                {newMode === 'new_sale' && (
                  <>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        {bi('Down Payment (৳)', 'ডাউন পেমেন্ট (৳)')}
                      </label>
                      <input
                        type="number"
                        min="0"
                        max={draftTotals.totalPurchase || undefined}
                        value={downPayment}
                        onChange={e =>
                          setDownPayment(e.target.value === '' ? '' : Math.max(0, Number(e.target.value)))
                        }
                        className="w-full p-2 border border-slate-200 rounded-lg font-mono-num font-bold text-emerald-700"
                      />
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">
                        {bi('Down Payment Account', 'ডাউন পেমেন্ট অ্যাকাউন্ট')}
                      </label>
                      <div className="flex gap-1">
                        <select
                          value={downPayMethod}
                          onChange={e => setDownPayMethod(e.target.value as PaymentMethod)}
                          className="w-24 p-2 border border-slate-200 rounded-lg bg-white capitalize"
                        >
                          <option value="cash">{paymentLabel('cash')}</option>
                          <option value="bkash">{paymentLabel('bkash')}</option>
                          <option value="nagad">{paymentLabel('nagad')}</option>
                          <option value="bank">{paymentLabel('bank')}</option>
                        </select>
                        <select
                          value={downAccountId}
                          onChange={e => setDownAccountId(e.target.value)}
                          className="flex-1 p-2 border border-slate-200 rounded-lg bg-white"
                        >
                          {accounts.map(a => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </>
                )}

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {bi('Duration (Max 6 Months) *', 'মেয়াদ (সর্বোচ্চ ৬ মাস) *')}
                  </label>
                  <select
                    value={durationMonths}
                    onChange={e =>
                      setDurationMonths(Number(e.target.value) as InstallmentDurationMonths)
                    }
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white font-bold text-[#0B2A6B]"
                  >
                    {[1, 2, 3, 4, 5, 6].map(m => (
                      <option key={m} value={m}>
                        {bi(`${m} Month${m > 1 ? 's' : ''}`, `${formatNum(m)} মাস`)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    {bi('First Due Date *', 'প্রথম কিস্তির তারিখ *')}
                  </label>
                  <input
                    type="date"
                    required
                    value={firstDueDate}
                    onChange={e => setFirstDueDate(e.target.value)}
                    className="w-full p-2 border border-slate-200 rounded-lg"
                  />
                </div>
              </div>

              {/* Live Calculation Summary & Schedule Preview */}
              {draftTotals.balance > 0 && (
                <div className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-200 space-y-2.5">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                    <div className="bg-white p-2 rounded-lg border border-blue-100">
                      <span className="text-[10px] text-slate-500 block">{bi('Total Purchase', 'মোট ক্রয়মূল্য')}</span>
                      <span className="font-bold font-mono-num text-slate-900">
                        {formatMoney(draftTotals.totalPurchase)}
                      </span>
                    </div>
                    <div className="bg-white p-2 rounded-lg border border-emerald-100">
                      <span className="text-[10px] text-emerald-700 block">{bi('Down Payment', 'ডাউন পেমেন্ট')}</span>
                      <span className="font-bold font-mono-num text-emerald-800">
                        {formatMoney(draftTotals.downPaymentAmt)}
                      </span>
                    </div>
                    <div className="bg-white p-2 rounded-lg border border-blue-200">
                      <span className="text-[10px] text-blue-700 block">{bi('Installment Balance', 'কিস্তি ব্যালেন্স')}</span>
                      <span className="font-bold font-mono-num text-blue-950">
                        {formatMoney(draftTotals.balance)}
                      </span>
                    </div>
                    <div className="bg-white p-2 rounded-lg border border-purple-200">
                      <span className="text-[10px] text-purple-700 block">{bi('Monthly Installment', 'মাসিক কিস্তি')}</span>
                      <span className="font-bold font-mono-num text-purple-900">
                        {formatMoney(draftTotals.monthlyInstallment)}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-1.5">
                    {draftTotals.schedule.map(row => (
                      <div
                        key={row.installmentNumber}
                        className="bg-white border border-blue-100 rounded-lg p-1.5 text-center"
                      >
                        <div className="text-[10px] font-bold text-[#0B2A6B]">
                          {language === 'bn' ? row.labelBn : row.labelEn}
                        </div>
                        <div className="text-[10px] text-slate-500">{formatLocalizedDate(row.dueDate)}</div>
                        <div className="font-bold font-mono-num text-slate-900 mt-0.5">
                          {formatMoney(row.amount)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 mb-1">{bi('Agreement Notes', 'চুক্তির মন্তব্য')}</label>
                <input
                  type="text"
                  value={agreementNote}
                  onChange={e => setAgreementNote(e.target.value)}
                  placeholder={bi('Optional guarantor or special notes...', 'জামিনদার বা বিশেষ কোনো নোট (ঐচ্ছিক)...')}
                  className="w-full p-2 border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setIsNewModalOpen(false)}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-200 rounded-lg cursor-pointer"
              >
                {bi('Cancel', 'বাতিল')}
              </button>
              <button
                type="submit"
                disabled={isCreatingAgreement || draftTotals.balance <= 0}
                className="px-5 py-2 text-xs font-bold text-white bg-[#0B2A6B] hover:brightness-110 disabled:opacity-50 rounded-lg shadow-xs cursor-pointer"
              >
                {isCreatingAgreement
                  ? bi('Saving Agreement...', 'চুক্তি সংরক্ষণ হচ্ছে...')
                  : bi('Create Agreement & Open Slip', 'চুক্তি তৈরি ও স্লিপ দেখুন')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
