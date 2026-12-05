import React, { useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { resolveBusinessProfile } from '../../config/appIdentity';
import { Customer, DueCategoryStatus, DueOverdueDurationFilter, DueReceivableRecord, InstallmentAgreement, InstallmentPaymentRecord, PaymentMethod } from '../../types';
import { useTranslation } from '../../i18n';
import { formatCurrency, formatDate } from '../../utils/formatters';
import { getShopLogo, printCustomerStatement } from '../../utils/printEngine';
import {
  buildUnifiedDueReceivables,
  computeDueSummaryMetrics,
  filterDueReceivables,
  getLocalIsoDate,
} from '../../utils/dueManagementUtils';
import {
  compressKycImageFile,
  generateInstallmentReceiptNumber,
  getTodayIsoDate,
  roundMoney,
} from '../../utils/installmentUtils';
import { printInstallmentPaymentReceipt } from '../../utils/installmentSlipExport';
import { InstallmentSlipPreviewModal } from '../installments/InstallmentSlipPreviewModal';
import { speakVoiceEvent } from '../../utils/voiceAssistant';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import { ActionButton } from '../ui';
import {
  Users,
  Plus,
  Search,
  MessageSquare,
  FileText,
  X,
  CreditCard,
  History,
  Edit,
  Trash2,
  AlertTriangle,
  Printer,
  CalendarClock,
  ImagePlus,
  ShieldCheck,
  RotateCcw,
  CheckCircle2,
  Calendar,
} from 'lucide-react';

interface CustomersViewProps {
  isAddModalOpen?: boolean;
  onCloseAddModal?: () => void;
}

export const CustomersView: React.FC<CustomersViewProps> = ({ isAddModalOpen: propIsAddModalOpen, onCloseAddModal: propOnCloseAddModal }) => {
  const {
    customers,
    customerTransactions,
    sales,
    addCustomer,
    updateCustomer,
    deleteCustomer,
    isAdmin,
    collectCustomerDue,
    updateSaleDueDate,
    updateInstallmentDueDate,
    accounts,
    settings,
    branches,
    activeBranchId,
    hasPermission,
    installmentAgreements,
    installmentPayments,
    collectInstallmentPayment,
    reverseInstallmentPayment,
    user,
    currentEmployee,
    currentUserRole,
  } = useApp();
  const feedback = useActionFeedback();
  const { language: lang, bi, formatNum, formatMoney, paymentLabel, statusLabel } = useTranslation();
  const canEditCustomer = isAdmin || hasPermission('customer_management', 'edit');
  const canDeleteCustomer = isAdmin || hasPermission('customer_management', 'delete');
  const canEditDueDate = isAdmin || hasPermission('due_collection', 'edit') || hasPermission('customer_management', 'edit');
  const canCollectInstallment = isAdmin || hasPermission('due_collection', 'create') || hasPermission('due_collection', 'edit');
  const canReverseInstallment = isAdmin || hasPermission('due_collection', 'delete') || hasPermission('sales_history', 'edit');
  const activeBranch = branches.find(b => b.id === activeBranchId) || branches[0];
  const biz = resolveBusinessProfile(settings, activeBranch);
  const shopLogo = getShopLogo(settings);

  const staffNameDefault =
    currentEmployee?.name ||
    user?.user_metadata?.full_name ||
    user?.email?.split('@')[0] ||
    (currentUserRole === 'seller' || currentUserRole === 'salesman' ? 'Seller' : 'Admin');

  const [viewMode, setViewMode] = useState<'directory' | 'due_management'>('directory');
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState<'all' | 'due'>('all');

  // Smart Due Management Filters
  const [dueSearch, setDueSearch] = useState('');
  const [dueCustomerFilter, setDueCustomerFilter] = useState<string>('all');
  const [dueStatusFilter, setDueStatusFilter] = useState<'active' | 'all' | DueCategoryStatus>('active');
  const [dueOverdueFilter, setDueOverdueFilter] = useState<DueOverdueDurationFilter>('all');
  const [dueDateFrom, setDueDateFrom] = useState('');
  const [dueDateTo, setDueDateTo] = useState('');

  // Edit Due Date Modal State
  const [editingDueRecord, setEditingDueRecord] = useState<DueReceivableRecord | null>(null);
  const [editingDueDateInput, setEditingDueDateInput] = useState('');
  const [isSavingDueDate, setIsSavingDueDate] = useState(false);
  const [dueDateEditError, setDueDateEditError] = useState<string | null>(null);

  // Add / Edit Modal
  const [isModalOpen, setIsModalOpen] = useState(propIsAddModalOpen || false);
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);

  // Delete Customer State
  const [customerToDelete, setCustomerToDelete] = useState<Customer | null>(null);
  const [deleteCustomerError, setDeleteCustomerError] = useState<string | null>(null);

  // Due Collection Modal
  const [collectingCustomer, setCollectingCustomer] = useState<Customer | null>(null);
  const [collectingSaleRecord, setCollectingSaleRecord] = useState<DueReceivableRecord | null>(null);
  const [collectAmount, setCollectAmount] = useState<number | ''>('');
  const [collectMethod, setCollectMethod] = useState<PaymentMethod>('cash');
  const [collectAccountId, setCollectAccountId] = useState(accounts[0]?.id || '');
  const [collectNote, setCollectNote] = useState('');

  // Customer Ledger Modal
  const [ledgerCustomer, setLedgerCustomer] = useState<Customer | null>(null);

  // Customer Installment Profile Modal & Slip Preview
  const [installmentProfileCustomerId, setInstallmentProfileCustomerId] = useState<string | null>(null);
  const [slipAgreement, setSlipAgreement] = useState<InstallmentAgreement | null>(null);
  const [collectingAgreement, setCollectingAgreement] = useState<InstallmentAgreement | null>(null);
  const [instPayDate, setInstPayDate] = useState(getTodayIsoDate());
  const [instPayAmount, setInstPayAmount] = useState<number | ''>('');
  const [instPayMethod, setInstPayMethod] = useState<PaymentMethod>('cash');
  const [instPayAccountId, setInstPayAccountId] = useState(accounts[0]?.id || '');
  const [instPayReceiptNo, setInstPayReceiptNo] = useState('');
  const [instPayRemarks, setInstPayRemarks] = useState('');
  const [instPayClientTxId, setInstPayClientTxId] = useState('');
  const [isSubmittingInstPay, setIsSubmittingInstPay] = useState(false);
  const [instPayError, setInstPayError] = useState<string | null>(null);
  const [completedInstPayment, setCompletedInstPayment] = useState<{
    payment: InstallmentPaymentRecord;
    agreement: InstallmentAgreement;
  } | null>(null);
  const instPayLockRef = useRef(false);
  const [reversingInstPaymentId, setReversingInstPaymentId] = useState<string | null>(null);
  const [reversalReasonInput, setReversalReasonInput] = useState('');
  const [isReversingInst, setIsReversingInst] = useState(false);

  // Form Fields
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [address, setAddress] = useState('');
  const [email, setEmail] = useState('');
  const [customerType, setCustomerType] = useState<'retail' | 'wholesale'>('retail');
  const [openingDue, setOpeningDue] = useState<number | ''>('');
  const [creditLimit, setCreditLimit] = useState<number>(10000);

  // Optional Private KYC Fields
  const [photoUrl, setPhotoUrl] = useState('');
  const [nidNumber, setNidNumber] = useState('');
  const [nidFrontUrl, setNidFrontUrl] = useState('');
  const [nidBackUrl, setNidBackUrl] = useState('');
  const [kycConsent, setKycConsent] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);

  React.useEffect(() => {
    if (propIsAddModalOpen === true) {
      handleOpenAdd();
    } else if (propIsAddModalOpen === false) {
      setIsModalOpen(false);
    }
  }, [propIsAddModalOpen]);

  React.useEffect(() => {
    if (accounts.length > 0 && (!collectAccountId || !accounts.some(a => a.id === collectAccountId))) {
      setCollectAccountId(accounts[0].id);
    }
    if (accounts.length > 0 && (!instPayAccountId || !accounts.some(a => a.id === instPayAccountId))) {
      setInstPayAccountId(accounts[0].id);
    }
  }, [accounts, collectAccountId, instPayAccountId]);

  const installmentSummaryByCustomer = useMemo(() => {
    const map: Record<string, { total: number; active: number; overdue: number }> = {};
    installmentAgreements.forEach(ag => {
      if (!map[ag.customerId]) {
        map[ag.customerId] = { total: 0, active: 0, overdue: 0 };
      }
      map[ag.customerId].total += 1;
      if (ag.status !== 'paid') {
        map[ag.customerId].active += 1;
        if (ag.overdueAmount > 0) map[ag.customerId].overdue += 1;
      }
    });
    return map;
  }, [installmentAgreements]);

  const todayIso = getLocalIsoDate();
  const allDueReceivables = useMemo(
    () =>
      buildUnifiedDueReceivables({
        sales,
        installmentAgreements,
        customers,
        todayIso,
      }),
    [sales, installmentAgreements, customers, todayIso]
  );

  const dueSummaryMetrics = useMemo(
    () => computeDueSummaryMetrics(allDueReceivables),
    [allDueReceivables]
  );

  const filteredDueReceivables = useMemo(
    () =>
      filterDueReceivables(allDueReceivables, {
        search: dueSearch,
        customerId: dueCustomerFilter,
        statusFilter: dueStatusFilter,
        overdueDuration: dueOverdueFilter,
        dateFrom: dueDateFrom,
        dateTo: dueDateTo,
      }),
    [allDueReceivables, dueSearch, dueCustomerFilter, dueStatusFilter, dueOverdueFilter, dueDateFrom, dueDateTo]
  );

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingCustomer(null);
    if (propOnCloseAddModal) propOnCloseAddModal();
  };

  const handleOpenAdd = () => {
    setEditingCustomer(null);
    setName('');
    setMobile('');
    setAddress('');
    setEmail('');
    setCustomerType('retail');
    setOpeningDue('');
    setCreditLimit(10000);
    setPhotoUrl('');
    setNidNumber('');
    setNidFrontUrl('');
    setNidBackUrl('');
    setKycConsent(false);
    setIsModalOpen(true);
  };

  const handleOpenEdit = (c: Customer) => {
    setEditingCustomer(c);
    setName(c.name);
    setMobile(c.mobile);
    setAddress(c.address || '');
    setEmail(c.email || '');
    setCustomerType(c.customerType);
    setOpeningDue('');
    setCreditLimit(c.creditLimit);
    setPhotoUrl(c.photoUrl || '');
    setNidNumber(c.nidNumber || '');
    setNidFrontUrl(c.nidFrontUrl || '');
    setNidBackUrl(c.nidBackUrl || '');
    setKycConsent(Boolean(c.kycConsent));
    setIsModalOpen(true);
  };

  const handlePickKycFile = async (
    file: File | undefined,
    setter: React.Dispatch<React.SetStateAction<string>>
  ) => {
    if (!file) return;
    try {
      const compressed = await compressKycImageFile(file);
      setter(compressed);
      feedback.showSuccess(bi('Photo Ready', 'ছবি প্রস্তুত'), bi('Image compressed and attached.', 'ছবি কম্প্রেস ও সংযুক্ত করা হয়েছে।'));
    } catch (err: any) {
      feedback.showError(bi('Image Error', 'ছবি ত্রুটি'), err?.message || bi('Could not process image file.', 'ছবি প্রসেস করা যায়নি।'));
    }
  };

  const handleSubmitCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (!name.trim() || !mobile.trim()) {
      feedback.showWarning(
        bi('Required Fields Missing', 'প্রয়োজনীয় তথ্য অনুপস্থিত'),
        bi('Customer name and mobile number are required.', 'গ্রাহকের নাম এবং মোবাইল নম্বর আবশ্যক।')
      );
      return;
    }

    const parsedOpeningDue = openingDue === '' ? 0 : Number(openingDue);
    const parsedCreditLimit = Number.isNaN(Number(creditLimit)) ? 10000 : Number(creditLimit);

    if (parsedOpeningDue < 0 || parsedCreditLimit < 0) {
      feedback.showWarning(
        bi('Invalid Value', 'অবৈধ মান'),
        bi('Opening due and credit limit cannot be negative.', 'প্রারম্ভিক বকেয়া এবং ক্রেডিট সীমা ঋণাত্মক হতে পারে না।')
      );
      return;
    }

    setIsSubmitting(true);
    const toastId = editingCustomer ? `cust_update_${editingCustomer.id}` : 'cust_create';
    feedback.showLoading(
      editingCustomer ? bi('Updating customer...', 'গ্রাহক আপডেট হচ্ছে...') : bi('Adding customer...', 'গ্রাহক যোগ করা হচ্ছে...'),
      name.trim(),
      toastId
    );
    try {
      if (editingCustomer) {
        await updateCustomer(editingCustomer.id, {
          name: name.trim(),
          mobile: mobile.trim(),
          address: address.trim() || undefined,
          email: email.trim() || undefined,
          customerType,
          creditLimit: parsedCreditLimit,
          photoUrl: photoUrl || undefined,
          nidNumber: nidNumber.trim() || undefined,
          nidFrontUrl: nidFrontUrl || undefined,
          nidBackUrl: nidBackUrl || undefined,
          kycConsent,
          kycConsentAt: kycConsent ? editingCustomer.kycConsentAt || new Date().toISOString() : undefined,
        });
        feedback.showSuccess(
          bi('Customer Updated', 'গ্রাহক আপডেট সম্পন্ন'),
          bi(`${name.trim()} saved cleanly.`, `${name.trim()} সফলভাবে সংরক্ষিত হয়েছে।`),
          toastId
        );
      } else {
        await addCustomer({
          name: name.trim(),
          mobile: mobile.trim(),
          address: address.trim() || undefined,
          email: email.trim() || undefined,
          customerType,
          openingDue: parsedOpeningDue,
          creditLimit: parsedCreditLimit,
          photoUrl: photoUrl || undefined,
          nidNumber: nidNumber.trim() || undefined,
          nidFrontUrl: nidFrontUrl || undefined,
          nidBackUrl: nidBackUrl || undefined,
          kycConsent,
          kycConsentAt: kycConsent ? new Date().toISOString() : undefined,
        });
        feedback.showSuccess(
          bi('Customer Added!', 'গ্রাহক যোগ হয়েছে!'),
          bi(`${name.trim()} added cleanly.`, `${name.trim()} সফলভাবে যুক্ত হয়েছে।`),
          toastId
        );
        speakVoiceEvent('customer_saved');
      }

      closeModal();
    } catch (err: any) {
      feedback.showError(bi('Customer save failed', 'গ্রাহক সংরক্ষণ ব্যর্থ'), err?.message || bi('Database error', 'ডাটাবেস ত্রুটি'), { id: toastId });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenCollectDue = (c: Customer, saleRec?: DueReceivableRecord | null) => {
    setCollectingCustomer(c);
    setCollectingSaleRecord(saleRec || null);
    setCollectAmount(saleRec ? saleRec.remainingDue : c.currentDue);
    setCollectMethod('cash');
    setCollectAccountId(accounts[0]?.id || '');
    setCollectNote(
      saleRec
        ? bi(`Due payment for invoice ${saleRec.referenceCode}`, `ইনভয়েস ${saleRec.referenceCode}-এর বকেয়া পরিশোধ`)
        : bi('Due payment collection', 'বকেয়া আদায়')
    );
  };

  const handleOpenCollectReceivable = (rec: DueReceivableRecord) => {
    if (rec.sourceType === 'installment') {
      const ag = installmentAgreements.find(a => a.id === rec.sourceId);
      if (ag) {
        setCollectingAgreement(ag);
        setCompletedInstPayment(null);
        setInstPayDate(getTodayIsoDate());
        setInstPayAmount(Math.min(ag.remainingDue, ag.monthlyInstallment || ag.remainingDue));
        setInstPayMethod('cash');
        setInstPayAccountId(accounts[0]?.id || '');
        setInstPayReceiptNo(generateInstallmentReceiptNumber());
        setInstPayRemarks(bi(`Installment payment for ${ag.agreementCode}`, `কিস্তি চুক্তি ${ag.agreementCode}-এর পেমেন্ট`));
        setInstPayClientTxId(`cust-inst-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
        setInstPayError(null);
      }
      return;
    }

    const cust = customers.find(c => c.id === rec.customerId) || {
      id: rec.customerId || '',
      customerCode: rec.customerCode,
      name: rec.customerName,
      mobile: rec.customerMobile || '',
      customerType: 'retail' as const,
      openingDue: 0,
      currentDue: rec.remainingDue,
      totalPurchase: rec.originalAmount,
      totalPaid: rec.paidAmount,
      creditLimit: 0,
      createdAt: rec.saleDate,
    };
    handleOpenCollectDue(cust, rec);
  };

  const handleOpenEditDueDate = (rec: DueReceivableRecord) => {
    setDueDateEditError(null);
    setEditingDueRecord(rec);
    setEditingDueDateInput(rec.dueDate || getLocalIsoDate());
  };

  const handleSaveDueDate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDueRecord || isSavingDueDate) return;
    if (editingDueRecord.sourceType === 'installment' && !editingDueDateInput) {
      setDueDateEditError(bi('Please choose a valid installment due date.', 'দয়া করে একটি বৈধ কিস্তির তারিখ নির্বাচন করুন।'));
      return;
    }
    setIsSavingDueDate(true);
    setDueDateEditError(null);
    const toastId = `due_date_${editingDueRecord.sourceId}`;
    feedback.showLoading(bi('Updating due date...', 'বকেয়ার তারিখ আপডেট হচ্ছে...'), editingDueRecord.customerName, toastId);
    try {
      if (editingDueRecord.sourceType === 'credit_sale') {
        await updateSaleDueDate(editingDueRecord.sourceId, editingDueDateInput || null);
      } else {
        await updateInstallmentDueDate(editingDueRecord.sourceId, editingDueDateInput);
      }
      setEditingDueRecord(null);
      feedback.showSuccess(bi('Due Date Updated', 'তারিখ আপডেট হয়েছে'), bi('Payment due date saved cleanly.', 'পরিশোধের নির্ধারিত তারিখ সংরক্ষিত হয়েছে।'), toastId);
    } catch (err: any) {
      const msg = err?.message || bi('Failed to update payment due date.', 'নির্ধারিত তারিখ আপডেট করা যায়নি।');
      setDueDateEditError(msg);
      feedback.showError(bi('Due Date Update Failed', 'তারিখ আপডেট ব্যর্থ'), msg, { id: toastId });
    } finally {
      setIsSavingDueDate(false);
    }
  };

  const handleSubmitCollect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || !collectingCustomer) return;

    const maxCollectable = collectingSaleRecord
      ? collectingSaleRecord.remainingDue
      : collectingCustomer.currentDue;

    const amount = Number(collectAmount);
    if (!amount || amount <= 0) {
      feedback.showWarning(bi('Invalid Amount', 'অবৈধ পরিমাণ'), bi('Please enter a valid collection amount greater than 0.', 'দয়া করে ০-এর বেশি একটি বৈধ পরিমাণ লিখুন।'));
      return;
    }
    if (amount > maxCollectable + 0.01) {
      feedback.showWarning(
        bi('Invalid Amount', 'অবৈধ পরিমাণ'),
        bi(
          `Collection amount cannot exceed balance (${formatMoney(maxCollectable)}).`,
          `আদায়ের পরিমাণ বকেয়া (${formatMoney(maxCollectable)})-এর বেশি হতে পারবে না।`
        )
      );
      return;
    }

    const targetAccountId = collectAccountId || accounts[0]?.id;
    if (!targetAccountId) {
      feedback.showWarning(bi('Account Required', 'অ্যাকাউন্ট প্রয়োজন'), bi('Please select a valid deposit account.', 'দয়া করে একটি বৈধ জমা অ্যাকাউন্ট নির্বাচন করুন।'));
      return;
    }

    const targetCustomer = collectingCustomer;
    setIsSubmitting(true);
    const toastId = `collect_due_${targetCustomer.id}`;
    feedback.showLoading(
      bi('Recording payment...', 'পেমেন্ট সংরক্ষণ হচ্ছে...'),
      bi(
        `Collecting ${formatMoney(amount)} from ${targetCustomer.name}`,
        `${targetCustomer.name}-এর কাছ থেকে ${formatMoney(amount)} আদায় করা হচ্ছে`
      ),
      toastId
    );
    try {
      await collectCustomerDue(
        targetCustomer.id,
        amount,
        collectMethod,
        targetAccountId,
        collectNote,
        collectingSaleRecord?.sourceType === 'credit_sale'
          ? {
              saleId: collectingSaleRecord.sourceId,
              clientTxId: `due-collect-${collectingSaleRecord.sourceId}-${Date.now()}`,
            }
          : undefined
      );

      setCollectingCustomer(null);
      setCollectingSaleRecord(null);
      feedback.showSuccess(
        bi('Payment Collected!', 'বকেয়া আদায় সম্পন্ন!'),
        bi(
          `${formatMoney(amount)} received from ${targetCustomer.name}.`,
          `${targetCustomer.name}-এর কাছ থেকে ${formatMoney(amount)} গ্রহণ করা হয়েছে।`
        ),
        toastId
      );
      speakVoiceEvent('payment_received');
    } catch (err: any) {
      feedback.showError(bi('Due collection failed', 'বকেয়া আদায় ব্যর্থ'), err?.message || bi('Database error', 'ডাটাবেস ত্রুটি'), { id: toastId });
    } finally {
      setIsSubmitting(false);
    }
  };

  const sendWhatsAppReminder = (c: { name: string; mobile?: string; currentDue: number; dueDate?: string; ref?: string }) => {
    const shopLabel = biz.shopName || settings.shopName;
    const contactPhone = biz.mobile || settings.mobile;
    const dueStr = c.dueDate ? ` (${bi('Due Date', 'পরিশোধের তারিখ')}: ${formatDate(c.dueDate, lang)})` : '';
    const refStr = c.ref ? (lang === 'bn' ? ` (${c.ref})` : ` for ${c.ref}`) : '';
    const text =
      lang === 'bn'
        ? `প্রিয় ${c.name},%0A%0A${encodeURIComponent(shopLabel)}-এ আপনার বকেয়া${encodeURIComponent(refStr)} হলো ${encodeURIComponent(formatMoney(c.currentDue))}${encodeURIComponent(dueStr)}। অনুগ্রহ করে সুবিধামতো পরিশোধ করুন।%0A%0Aযেকোনো প্রয়োজনে কল করুন: ${contactPhone}। ধন্যবাদ!`
        : `Dear ${c.name},%0A%0AYour outstanding balance${refStr} at ${encodeURIComponent(shopLabel)} is ৳${c.currentDue}${encodeURIComponent(dueStr)}. Please arrange payment at your earliest convenience.%0A%0AFor any queries, please call: ${contactPhone}. Thank you!`;
    const cleanPhone = (c.mobile || '').replace(/[^0-9]/g, '');
    window.open(`https://api.whatsapp.com/send?phone=${cleanPhone}&text=${text}`, '_blank');
  };

  const { totalDueAmount, dueCustomersCount } = useMemo(() => {
    let due = 0;
    let count = 0;
    for (let i = 0; i < customers.length; i++) {
      if (customers[i].currentDue > 0) {
        due += customers[i].currentDue;
        count += 1;
      }
    }
    return { totalDueAmount: due, dueCustomersCount: count };
  }, [customers]);

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.toLowerCase();
    return customers.filter(c => {
      const matchSearch =
        !q ||
        c.name.toLowerCase().includes(q) ||
        c.mobile.includes(searchQuery) ||
        (c.address && c.address.toLowerCase().includes(q));

      const matchFilter = filterType === 'all' || (filterType === 'due' && c.currentDue > 0);
      return matchSearch && matchFilter;
    });
  }, [customers, searchQuery, filterType]);

  return (
    <div className="space-y-4">
      {/* Mode Switcher: Customers Directory vs Smart Due Management */}
      <div className="ptv-card p-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setViewMode('directory')}
            className={`group flex items-center gap-2 px-3.5 py-2 min-h-[40px] rounded-[10px] text-xs font-bold border transition-colors cursor-pointer ${
              viewMode === 'directory'
                ? 'bg-[#1D4ED8] text-white border-[#1D4ED8] shadow-xs'
                : 'bg-white dark:bg-[#101B3F] text-[#475569] dark:text-slate-200 border-[#DCE6F5] dark:border-[#243B70] hover:bg-[#EFF6FF] hover:border-[#BFDBFE] hover:text-[#1D4ED8]'
            }`}
          >
            <Module2DIcon moduleId="customers" size="action" />
            <span>{bi('Customers Directory', 'গ্রাহক তালিকা')} ({formatNum(customers.length)})</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('due_management')}
            className={`group flex items-center gap-2 px-3.5 py-2 min-h-[40px] rounded-[10px] text-xs font-bold border transition-colors cursor-pointer ${
              viewMode === 'due_management'
                ? 'bg-[#1D4ED8] text-white border-[#1D4ED8] shadow-xs'
                : 'bg-white dark:bg-[#101B3F] text-[#475569] dark:text-slate-200 border-[#DCE6F5] dark:border-[#243B70] hover:bg-[#EFF6FF] hover:border-[#BFDBFE] hover:text-[#1D4ED8]'
            }`}
          >
            <Module2DIcon moduleId="due-management" size="action" />
            <span>{bi('Smart Due Management', 'স্মার্ট বকেয়া ব্যবস্থাপনা')}</span>
            {dueSummaryMetrics.overdueCount > 0 && (
              <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-rose-600 text-white">
                {formatNum(dueSummaryMetrics.overdueCount)} {bi('Overdue', 'মেয়াদোত্তীর্ণ')}
              </span>
            )}
          </button>
        </div>

        <ActionButton
          variant="primary"
          size="sm"
          onClick={handleOpenAdd}
          icon={<Plus className="w-4 h-4" />}
        >
          {bi('Add Customer', 'নতুন গ্রাহক')}
        </ActionButton>
      </div>

      {viewMode === 'due_management' ? (
        <div className="space-y-4">
          {/* Smart Due Management 4 KPI Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
              <span className="text-xs font-semibold text-slate-500 block">{bi('Total Receivable', 'মোট প্রাপ্য বকেয়া')}</span>
              <span className="text-xl md:text-2xl font-bold font-mono-num text-slate-900 mt-1 block">
                {formatCurrency(dueSummaryMetrics.totalReceivable, lang)}
              </span>
              <span className="text-[11px] text-slate-500 mt-0.5 block">
                {bi('Active unpaid credit & installment balances', 'চলমান অপরিশোধিত বাকি ও কিস্তির বকেয়া')}
              </span>
            </div>

            <div className="bg-amber-50/70 rounded-xl border border-amber-200 p-4 shadow-xs">
              <span className="text-xs font-bold text-amber-800 block">{bi("Today's Due", 'আজকের বকেয়া')}</span>
              <span className="text-xl md:text-2xl font-bold font-mono-num text-amber-950 mt-1 block">
                {formatCurrency(dueSummaryMetrics.todaysDue, lang)}
              </span>
              <span className="text-[11px] text-amber-700 mt-0.5 block">
                {formatNum(dueSummaryMetrics.todayCount)}{' '}
                {bi(
                  `invoice${dueSummaryMetrics.todayCount === 1 ? '' : 's'} due today`,
                  'টি ইনভয়েস আজ পরিশোধের দিন'
                )}
              </span>
            </div>

            <div className="bg-sky-50/70 rounded-xl border border-sky-200 p-4 shadow-xs">
              <span className="text-xs font-bold text-sky-800 block">{bi('Upcoming Due', 'আসন্ন বকেয়া')}</span>
              <span className="text-xl md:text-2xl font-bold font-mono-num text-sky-950 mt-1 block">
                {formatCurrency(dueSummaryMetrics.upcomingDue, lang)}
              </span>
              <span className="text-[11px] text-sky-700 mt-0.5 block">
                {formatNum(dueSummaryMetrics.upcomingCount)} {bi('scheduled / partial', 'নির্ধারিত / আংশিক')}
              </span>
            </div>

            <div className="bg-rose-50/80 rounded-xl border border-rose-300 p-4 shadow-xs">
              <span className="text-xs font-bold text-rose-800 block">{bi('Total Overdue', 'মোট মেয়াদোত্তীর্ণ')}</span>
              <span className="text-xl md:text-2xl font-bold font-mono-num text-rose-700 mt-1 block">
                {formatCurrency(dueSummaryMetrics.totalOverdue, lang)}
              </span>
              <span className="text-[11px] text-rose-700 font-semibold mt-0.5 block">
                {formatNum(dueSummaryMetrics.overdueCount)}{' '}
                {bi(
                  `past-due record${dueSummaryMetrics.overdueCount === 1 ? '' : 's'}`,
                  'টি মেয়াদোত্তীর্ণ বকেয়া'
                )}
              </span>
            </div>
          </div>

          {/* Due Management Filter Bar */}
          <div className="bg-white rounded-xl border border-slate-200 p-3 shadow-xs space-y-2.5 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2">
              <div className="relative lg:col-span-2">
                <Search className="w-4 h-4 absolute left-3 top-2 text-slate-400" />
                <input
                  type="text"
                  value={dueSearch}
                  onChange={e => setDueSearch(e.target.value)}
                  placeholder={bi('Search customer, ID, phone, invoice #...', 'গ্রাহক, আইডি, ফোন বা ইনভয়েস খুঁজুন...')}
                  className="w-full pl-9 pr-3 py-1.5 border border-slate-200 rounded-lg bg-slate-50/50 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>

              <select
                aria-label={bi('Filter Due by Customer', 'গ্রাহক অনুযায়ী ফিল্টার')}
                value={dueCustomerFilter}
                onChange={e => setDueCustomerFilter(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">{bi('All Customers', 'সকল গ্রাহক')}</option>
                {customers.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.mobile})
                  </option>
                ))}
              </select>

              <select
                aria-label={bi('Filter Due by Status', 'অবস্থা অনুযায়ী ফিল্টার')}
                value={dueStatusFilter}
                onChange={e => setDueStatusFilter(e.target.value as any)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white font-semibold"
              >
                <option value="active">{bi('Active Dues Only', 'শুধুমাত্র চলমান বকেয়া')}</option>
                <option value="all">{bi('All Records (Incl. Paid)', 'সকল রেকর্ড (পরিশোধিতসহ)')}</option>
                <option value="Overdue">{statusLabel('Overdue')}</option>
                <option value="Today Due">{statusLabel('Today Due')}</option>
                <option value="Upcoming Due">{statusLabel('Upcoming Due')}</option>
                <option value="Partially Paid">{statusLabel('Partially Paid')}</option>
                <option value="Fully Paid">{statusLabel('Fully Paid')}</option>
              </select>

              <select
                aria-label={bi('Filter by Overdue Duration', 'মেয়াদোত্তীর্ণ সময় অনুযায়ী ফিল্টার')}
                value={dueOverdueFilter}
                onChange={e => setDueOverdueFilter(e.target.value as DueOverdueDurationFilter)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">{bi('Any Overdue Duration', 'যেকোনো মেয়াদোত্তীর্ণ সময়')}</option>
                <option value="1-7">{bi('1–7 Days Overdue', '১–৭ দিন মেয়াদোত্তীর্ণ')}</option>
                <option value="8-30">{bi('8–30 Days Overdue', '৮–৩০ দিন মেয়াদোত্তীর্ণ')}</option>
                <option value="30+">{bi('30+ Days Overdue', '৩০+ দিন মেয়াদোত্তীর্ণ')}</option>
              </select>

              <div className="flex items-center gap-1">
                <input
                  type="date"
                  aria-label={bi('Due Date From', 'শুরুর তারিখ')}
                  value={dueDateFrom}
                  onChange={e => setDueDateFrom(e.target.value)}
                  className="w-1/2 px-2 py-1.5 border border-slate-200 rounded-lg font-mono text-[11px]"
                  title={bi('Due Date From', 'শুরুর তারিখ')}
                />
                <input
                  type="date"
                  aria-label={bi('Due Date To', 'শেষের তারিখ')}
                  value={dueDateTo}
                  onChange={e => setDueDateTo(e.target.value)}
                  className="w-1/2 px-2 py-1.5 border border-slate-200 rounded-lg font-mono text-[11px]"
                  title={bi('Due Date To', 'শেষের তারিখ')}
                />
              </div>
            </div>

            {(dueSearch || dueCustomerFilter !== 'all' || dueStatusFilter !== 'active' || dueOverdueFilter !== 'all' || dueDateFrom || dueDateTo) && (
              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setDueSearch('');
                    setDueCustomerFilter('all');
                    setDueStatusFilter('active');
                    setDueOverdueFilter('all');
                    setDueDateFrom('');
                    setDueDateTo('');
                  }}
                  className="text-rose-600 hover:text-rose-800 font-semibold cursor-pointer"
                >
                  {bi('Reset Filters', 'ফিল্টার রিসেট')}
                </button>
              </div>
            )}
          </div>

          {/* Smart Due Management: Mobile Cards + Tablet/Desktop Table */}
          <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
            {/* Mobile Card View */}
            <div className="md:hidden divide-y divide-slate-100">
              {filteredDueReceivables.map(rec => {
                const statusBadgeClass =
                  rec.status === 'Overdue'
                    ? 'bg-rose-600 text-white'
                    : rec.status === 'Today Due'
                    ? 'bg-amber-100 text-amber-900 border border-amber-300'
                    : rec.status === 'Partially Paid'
                    ? 'bg-sky-100 text-sky-900 border border-sky-200'
                    : rec.status === 'Fully Paid'
                    ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                    : 'bg-indigo-50 text-indigo-800 border border-indigo-200';
                return (
                  <div
                    key={`mob-${rec.id}`}
                    className={`p-3.5 space-y-2.5 text-xs ${rec.status === 'Overdue' ? 'bg-rose-50/45' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-bold text-slate-900">{rec.customerName}</span>
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${statusBadgeClass}`}>
                            {statusLabel(rec.status)}
                          </span>
                        </div>
                        <p className="text-[11px] font-mono text-[#0B2A6B] font-semibold mt-0.5">
                          {rec.referenceCode} · {rec.customerMobile || bi('No phone', 'ফোন নেই')}
                        </p>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {bi('Due', 'নির্ধারিত তারিখ')}: {rec.dueDate ? formatDate(rec.dueDate, lang) : bi('Not Scheduled', 'নির্ধারিত নয়')}
                          {rec.overdueDays > 0 ? ` (${formatNum(rec.overdueDays)}${bi('d overdue', ' দিন অতিক্রান্ত')})` : ''}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="block text-[10px] text-slate-500">{bi('Remaining', 'বাকি')}</span>
                        <span className="font-mono-num font-bold text-sm text-slate-900">
                          {rec.remainingDue > 0 ? formatCurrency(rec.remainingDue, lang) : formatMoney(0)}
                        </span>
                      </div>
                    </div>

                    {rec.remainingDue > 0 && (
                      <div className="flex flex-wrap items-center justify-end gap-1.5 pt-2 border-t border-slate-100">
                        <button
                          type="button"
                          onClick={() => handleOpenCollectReceivable(rec)}
                          className="min-h-[38px] px-3 inline-flex items-center gap-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold cursor-pointer"
                        >
                          <CreditCard className="w-3.5 h-3.5" />
                          <span>{bi('Collect', 'আদায়')}</span>
                        </button>
                        {canEditDueDate && (
                          <button
                            type="button"
                            onClick={() => handleOpenEditDueDate(rec)}
                            className="min-h-[38px] px-3 inline-flex items-center gap-1 bg-slate-100 text-slate-800 border border-slate-200 rounded-lg font-medium cursor-pointer"
                          >
                            <Calendar className="w-3.5 h-3.5" />
                            <span>{bi('Due Date', 'তারিখ')}</span>
                          </button>
                        )}
                        {rec.customerMobile && (
                          <button
                            type="button"
                            onClick={() =>
                              sendWhatsAppReminder({
                                name: rec.customerName,
                                mobile: rec.customerMobile,
                                currentDue: rec.remainingDue,
                                dueDate: rec.dueDate,
                                ref: rec.referenceCode,
                              })
                            }
                            className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-lg cursor-pointer"
                            aria-label={bi('Send WhatsApp Reminder', 'হোয়াটসঅ্যাপ রিমাইন্ডার পাঠান')}
                          >
                            <MessageSquare className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
              {filteredDueReceivables.length === 0 && (
                <div className="py-10 text-center text-slate-400 text-xs">
                  {bi('No receivables match the selected filters.', 'নির্বাচিত ফিল্টারে কোনো বকেয়া পাওয়া যায়নি।')}
                </div>
              )}
            </div>

            {/* Tablet & Desktop Table View */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs min-w-[980px]">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th className="px-3.5 py-3 font-semibold">{bi('Customer Name', 'গ্রাহকের নাম')}</th>
                    <th className="px-3.5 py-3 font-semibold">{bi('Customer ID', 'গ্রাহক আইডি')}</th>
                    <th className="px-3.5 py-3 font-semibold">{bi('Invoice / Agreement ID', 'ইনভয়েস / চুক্তি নং')}</th>
                    <th className="px-3.5 py-3 font-semibold text-right">{bi('Original Amount', 'মোট বিল')}</th>
                    <th className="px-3.5 py-3 font-semibold text-right">{bi('Paid Amount', 'পরিশোধিত')}</th>
                    <th className="px-3.5 py-3 font-semibold text-right">{bi('Remaining Due', 'বাকি বকেয়া')}</th>
                    <th className="px-3.5 py-3 font-semibold">{bi('Due Date', 'নির্ধারিত তারিখ')}</th>
                    <th className="px-3.5 py-3 font-semibold text-center">{bi('Overdue Days', 'অতিক্রান্ত দিন')}</th>
                    <th className="px-3.5 py-3 font-semibold">{bi('Payment Status', 'পেমেন্ট অবস্থা')}</th>
                    <th className="px-3.5 py-3 font-semibold text-right">{bi('Actions', 'কার্যক্রম')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredDueReceivables.map(rec => {
                    const statusBadgeClass =
                      rec.status === 'Overdue'
                        ? 'bg-rose-600 text-white'
                        : rec.status === 'Today Due'
                        ? 'bg-amber-100 text-amber-900 border border-amber-300'
                        : rec.status === 'Partially Paid'
                        ? 'bg-sky-100 text-sky-900 border border-sky-200'
                        : rec.status === 'Fully Paid'
                        ? 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                        : 'bg-indigo-50 text-indigo-800 border border-indigo-200';

                    return (
                      <tr
                        key={rec.id}
                        className={`transition-colors ${
                          rec.status === 'Overdue'
                            ? 'bg-rose-50/45 hover:bg-rose-50/75'
                            : 'hover:bg-slate-50/80'
                        }`}
                      >
                        <td className="px-3.5 py-3">
                          <div className="font-semibold text-slate-900">{rec.customerName}</div>
                          <div className="text-[10px] text-slate-500 font-mono">
                            {rec.customerMobile || bi('No phone', 'ফোন নেই')} ·{' '}
                            <span className="font-sans font-semibold text-slate-600">
                              {rec.sourceType === 'installment' ? bi('Installment Plan', 'কিস্তি পরিকল্পনা') : bi('Credit Sale', 'বাকি বিক্রয়')}
                            </span>
                          </div>
                        </td>
                        <td className="px-3.5 py-3 font-mono text-[11px] text-slate-600">
                          {rec.customerCode || (rec.customerId ? rec.customerId.slice(0, 8) : bi('WALK-IN', 'ওয়াক-ইন'))}
                        </td>
                        <td className="px-3.5 py-3 font-mono font-bold text-[#0B2A6B]">
                          {rec.referenceCode}
                        </td>
                        <td className="px-3.5 py-3 text-right font-mono-num text-slate-700">
                          {formatCurrency(rec.originalAmount, lang)}
                        </td>
                        <td className="px-3.5 py-3 text-right font-mono-num text-emerald-700 font-semibold">
                          {formatCurrency(rec.paidAmount, lang)}
                        </td>
                        <td className="px-3.5 py-3 text-right font-mono-num font-bold text-slate-900">
                          {rec.remainingDue > 0 ? formatCurrency(rec.remainingDue, lang) : formatMoney(0)}
                        </td>
                        <td className="px-3.5 py-3 whitespace-nowrap">
                          <div className={`font-mono text-[11px] font-semibold ${rec.status === 'Overdue' ? 'text-rose-700' : 'text-slate-700'}`}>
                            {rec.dueDate ? formatDate(rec.dueDate, lang) : bi('Not Scheduled', 'নির্ধারিত নয়')}
                          </div>
                          {rec.dueDateUpdatedBy && (
                            <div className="text-[9.5px] text-slate-400">
                              {bi('Edited by', 'সম্পাদনা')}: {rec.dueDateUpdatedBy}
                            </div>
                          )}
                        </td>
                        <td className="px-3.5 py-3 text-center whitespace-nowrap">
                          {rec.overdueDays > 0 ? (
                            <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-rose-100 text-rose-800 border border-rose-300 font-bold text-[10px] font-mono-num">
                              {formatNum(rec.overdueDays)} {bi(`day${rec.overdueDays === 1 ? '' : 's'}`, 'দিন')}
                            </span>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                        <td className="px-3.5 py-3 whitespace-nowrap">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold ${statusBadgeClass}`}>
                            {statusLabel(rec.status)}
                          </span>
                        </td>
                        <td className="px-3.5 py-3 text-right whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1.5">
                            {rec.remainingDue > 0 && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleOpenCollectReceivable(rec)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded font-semibold text-[11px] cursor-pointer"
                                >
                                  <CreditCard className="w-3 h-3" />
                                  <span>{bi('Collect', 'আদায়')}</span>
                                </button>
                                {canEditDueDate && (
                                  <button
                                    type="button"
                                    onClick={() => handleOpenEditDueDate(rec)}
                                    className="inline-flex items-center gap-1 px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 rounded font-medium text-[11px] cursor-pointer"
                                    title={bi('Edit Due Date', 'পরিশোধের তারিখ পরিবর্তন')}
                                  >
                                    <Calendar className="w-3 h-3" />
                                    <span>{bi('Due Date', 'তারিখ')}</span>
                                  </button>
                                )}
                                {rec.customerMobile && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      sendWhatsAppReminder({
                                        name: rec.customerName,
                                        mobile: rec.customerMobile,
                                        currentDue: rec.remainingDue,
                                        dueDate: rec.dueDate,
                                        ref: rec.referenceCode,
                                      })
                                    }
                                    className="p-1 text-emerald-600 hover:bg-emerald-50 rounded cursor-pointer"
                                    title={bi('Send WhatsApp Reminder', 'হোয়াটসঅ্যাপ রিমাইন্ডার পাঠান')}
                                  >
                                    <MessageSquare className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}

                  {filteredDueReceivables.length === 0 && (
                    <tr>
                      <td colSpan={10} className="py-12 text-center text-slate-400 text-xs">
                        {bi('No receivables match the selected filters.', 'নির্বাচিত ফিল্টারে কোনো বকেয়া পাওয়া যায়নি।')}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        <>
      {/* Top Banner & Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs">
          <span className="text-xs text-slate-500 block">{bi('Total Customers', 'মোট গ্রাহক')}</span>
          <span className="text-xl md:text-2xl font-bold font-mono-num text-slate-900 mt-1 block">
            {formatNum(customers.length)}
          </span>
          <span className="text-[11px] text-slate-500 mt-0.5 block">
            {formatNum(dueCustomersCount)} {bi('have pending due', 'জনের বকেয়া রয়েছে')}
          </span>
        </div>

        <div className="bg-white rounded-xl border border-amber-200 bg-amber-50/40 p-4 shadow-xs">
          <span className="text-xs text-amber-800 font-semibold block">
            {bi('Total Due Outstanding', 'মোট পাওনা বকেয়া')}
          </span>
          <span className="text-xl md:text-2xl font-bold font-mono-num text-amber-900 mt-1 block">
            {formatCurrency(totalDueAmount, lang)}
          </span>
          <span className="text-[11px] text-amber-700 mt-0.5 block">
            {bi('Receivable credit balance', 'গ্রাহকদের কাছ থেকে প্রাপ্য বকেয়া')}
          </span>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs flex items-center justify-between">
          <div>
            <span className="text-xs text-slate-500 block">{bi('Quick Actions', 'দ্রুত কার্যক্রম')}</span>
            <span className="text-xs text-slate-700 mt-1 block font-medium">
              {bi('Register retail/wholesale', 'খুচরা/পাইকারি গ্রাহক নিবন্ধন')}
            </span>
          </div>
          <button
            onClick={handleOpenAdd}
            className="flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-[#06B6D4] hover:brightness-110 rounded-[10px] shadow-xs transition-all cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{bi('Add', 'যোগ করুন')}</span>
          </button>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="bg-white rounded-xl border border-slate-200 p-3 shadow-xs flex flex-col sm:flex-row items-center gap-2 text-xs">
        <div className="relative flex-1 w-full">
          <Search className="w-4 h-4 absolute left-3 top-2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={bi('Search by name, phone, address...', 'নাম, ফোন বা ঠিকানা দিয়ে খুঁজুন...')}
            className="w-full pl-9 pr-3 py-1.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-emerald-500 bg-slate-50/50"
          />
        </div>

        <div className="flex items-center gap-1 w-full sm:w-auto">
          <button
            onClick={() => setFilterType('all')}
            className={`flex-1 sm:flex-none px-3 py-1.5 rounded-lg border font-medium ${
              filterType === 'all' ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-700 border-slate-200'
            }`}
          >
            {bi('All Customers', 'সকল গ্রাহক')}
          </button>
          <button
            onClick={() => setFilterType('due')}
            className={`flex-1 sm:flex-none px-3 py-1.5 rounded-lg border font-semibold flex items-center justify-center gap-1 ${
              filterType === 'due' ? 'bg-amber-600 text-white border-amber-600' : 'bg-white text-amber-700 border-amber-200'
            }`}
          >
            <span>{bi('Due Customers', 'বকেয়া গ্রাহক')}</span>
            <span>({formatNum(dueCustomersCount)})</span>
          </button>
        </div>
      </div>

      {/* Customers List: Mobile Cards + Tablet/Desktop Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        {/* Mobile Card View */}
        <div className="md:hidden divide-y divide-slate-100">
          {filteredCustomers.map(customer => {
            const instInfo = installmentSummaryByCustomer[customer.id];
            return (
              <div key={`mob-${customer.id}`} className="p-3.5 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2.5">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {customer.photoUrl && (
                      <img
                        src={customer.photoUrl}
                        alt={customer.name}
                        className="w-9 h-9 rounded-lg object-cover border border-slate-200 shrink-0"
                      />
                    )}
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate">{customer.name}</div>
                      <div className="text-[11px] font-mono text-slate-600">{customer.mobile}</div>
                      {customer.address && (
                        <div className="text-[11px] text-slate-500 truncate">{customer.address}</div>
                      )}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="block text-[10px] text-slate-500">{bi('Current Due', 'বর্তমান বকেয়া')}</span>
                    <span className={`font-mono-num font-bold text-sm ${customer.currentDue > 0 ? 'text-amber-800' : 'text-slate-400'}`}>
                      {customer.currentDue > 0 ? formatCurrency(customer.currentDue, lang) : formatMoney(0)}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100">
                  <div>
                    <span className="block text-[10px] text-slate-500">{bi('Purchases', 'মোট ক্রয়')}</span>
                    <span className="font-mono-num font-semibold text-slate-700">{formatCurrency(customer.totalPurchase, lang)}</span>
                  </div>
                  <div className="text-right">
                    <span className="block text-[10px] text-slate-500">{bi('Paid', 'পরিশোধিত')}</span>
                    <span className="font-mono-num font-semibold text-emerald-700">{formatCurrency(customer.totalPaid, lang)}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setInstallmentProfileCustomerId(customer.id)}
                    className={`min-h-[38px] px-2.5 inline-flex items-center gap-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                      instInfo?.overdue
                        ? 'bg-rose-50 text-rose-800 border-rose-200'
                        : instInfo?.total
                        ? 'bg-blue-50 text-[#0B2A6B] border-blue-200'
                        : 'bg-slate-50 text-slate-600 border-slate-200'
                    }`}
                  >
                    <CalendarClock className="w-3.5 h-3.5" />
                    <span>{bi('Installments', 'কিস্তি')}{instInfo?.total ? ` (${formatNum(instInfo.total)})` : ''}</span>
                  </button>
                  {customer.currentDue > 0 && (
                    <button
                      onClick={() => handleOpenCollectDue(customer)}
                      className="min-h-[38px] px-3 inline-flex items-center gap-1 bg-amber-50 text-amber-800 border border-amber-200 rounded-lg font-semibold cursor-pointer"
                    >
                      <CreditCard className="w-3.5 h-3.5" />
                      <span>{bi('Collect', 'আদায়')}</span>
                    </button>
                  )}
                  <button
                    onClick={() => setLedgerCustomer(customer)}
                    className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center bg-slate-100 text-slate-700 rounded-lg cursor-pointer"
                    aria-label={`${bi('View ledger for', 'লেজার দেখুন')} ${customer.name}`}
                  >
                    <FileText className="w-4 h-4" />
                  </button>
                  {canEditCustomer && (
                    <button
                      onClick={() => handleOpenEdit(customer)}
                      className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center bg-slate-100 text-slate-700 rounded-lg cursor-pointer"
                      aria-label={`${bi('Edit', 'সম্পাদনা')} ${customer.name}`}
                    >
                      <Edit className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          {filteredCustomers.length === 0 && (
            <div className="py-10 text-center text-slate-400 text-xs flex flex-col items-center gap-2">
              <Module2DIcon moduleId="customers" size="empty" variant="badge" />
              <span className="font-medium text-slate-500">{bi('No customers found.', 'কোনো গ্রাহক পাওয়া যায়নি।')}</span>
            </div>
          )}
        </div>

        {/* Tablet & Desktop Table View */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-semibold">{bi('Customer Name', 'গ্রাহকের নাম')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Phone', 'ফোন')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Address', 'ঠিকানা')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Purchases', 'মোট ক্রয়')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Paid', 'পরিশোধিত')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Due', 'বকেয়া')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Actions', 'কার্যক্রম')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredCustomers.map(customer => {
                const instInfo = installmentSummaryByCustomer[customer.id];
                return (
                <tr key={customer.id} className="hover:bg-slate-50/80 transition-colors">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      {customer.photoUrl && (
                        <img
                          src={customer.photoUrl}
                          alt={customer.name}
                          className="w-8 h-8 rounded-lg object-cover border border-slate-200 shrink-0"
                        />
                      )}
                      <div>
                        <div className="font-semibold text-slate-900">{customer.name}</div>
                        <span className="text-[10px] text-slate-500">
                          {customer.customerType === 'wholesale' ? bi('Wholesale', 'পাইকারি') : bi('Retail', 'খুচরা')}
                        </span>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-700">
                    {customer.mobile}
                  </td>
                  <td className="px-4 py-3 text-slate-600 truncate max-w-[160px]">
                    {customer.address || '—'}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num text-slate-700">
                    {formatCurrency(customer.totalPurchase, lang)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num text-emerald-700 font-semibold">
                    {formatCurrency(customer.totalPaid, lang)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num font-bold">
                    <span className={customer.currentDue > 0 ? 'text-amber-800 text-sm' : 'text-slate-400'}>
                      {customer.currentDue > 0 ? formatCurrency(customer.currentDue, lang) : formatNum(0)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setInstallmentProfileCustomerId(customer.id)}
                        className={`flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-semibold transition-colors cursor-pointer ${
                          instInfo?.overdue
                            ? 'bg-rose-50 text-rose-800 border-rose-200 hover:bg-rose-100'
                            : instInfo?.total
                            ? 'bg-blue-50 text-[#0B2A6B] border-blue-200 hover:bg-blue-100'
                            : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                        title={bi('Customer Installment Profile', 'গ্রাহকের কিস্তি প্রোফাইল')}
                      >
                        <CalendarClock className="w-3.5 h-3.5" />
                        <span>{bi('Installments', 'কিস্তি')}{instInfo?.total ? ` (${formatNum(instInfo.total)})` : ''}</span>
                      </button>
                      {customer.currentDue > 0 && (
                        <>
                          <button
                            onClick={() => handleOpenCollectDue(customer)}
                            className="flex items-center gap-1 px-2.5 py-1 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded font-semibold transition-colors"
                            title={bi('Collect Due', 'বকেয়া আদায়')}
                          >
                            <CreditCard className="w-3.5 h-3.5 text-amber-700" />
                            <span>{bi('Collect', 'আদায়')}</span>
                          </button>
                          <button
                            onClick={() => sendWhatsAppReminder(customer)}
                            className="p-1 text-emerald-600 hover:text-emerald-800 hover:bg-emerald-50 rounded transition-colors"
                            title={bi('WhatsApp Due Reminder', 'হোয়াটসঅ্যাপ বকেয়া রিমাইন্ডার')}
                          >
                            <MessageSquare className="w-4 h-4" />
                          </button>
                        </>
                      )}
                      <button
                        onClick={() => setLedgerCustomer(customer)}
                        className="p-1 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors"
                        title={bi('View Ledger', 'লেজার দেখুন')}
                      >
                        <FileText className="w-4 h-4" />
                      </button>
                      {canEditCustomer && (
                        <button
                          onClick={() => handleOpenEdit(customer)}
                          className="p-1 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded transition-colors"
                          title={bi('Edit Customer', 'গ্রাহক সম্পাদনা')}
                        >
                          <Edit className="w-4 h-4" />
                        </button>
                      )}
                      {canDeleteCustomer && (
                        <button
                          onClick={() => {
                            setCustomerToDelete(customer);
                            setDeleteCustomerError(null);
                          }}
                          className="p-1 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded transition-colors"
                          title={bi('Delete Customer (Authorized Only)', 'গ্রাহক মুছুন (অনুমোদিত মাত্র)')}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
                );
              })}

              {filteredCustomers.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400 text-xs">
                    <div className="flex flex-col items-center justify-center gap-2.5">
                      <Module2DIcon moduleId="customers" size="empty" variant="badge" />
                      <span className="font-medium text-slate-500">{bi('No customers found.', 'কোনো গ্রাহক পাওয়া যায়নি।')}</span>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
        </>
      )}

      {/* Edit Due Date Modal */}
      {editingDueRecord && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <form
            onSubmit={handleSaveDueDate}
            className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-sm max-h-[90dvh] overflow-y-auto my-auto p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b pb-2">
              <div>
                <h3 className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                  <Calendar className="w-4 h-4 text-[#0B2A6B]" />
                  <span>{bi('Edit Payment Due Date', 'পরিশোধের নির্ধারিত তারিখ সম্পাদনা')}</span>
                </h3>
                <span className="text-[11px] text-slate-500 font-mono">
                  {editingDueRecord.customerName} · {editingDueRecord.referenceCode}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setEditingDueRecord(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {dueDateEditError && (
              <div className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg">
                {dueDateEditError}
              </div>
            )}

            <div>
              <label className="block font-medium text-slate-700 mb-1">
                {editingDueRecord.sourceType === 'installment'
                  ? bi('Next Installment Due Date *', 'পরবর্তী কিস্তির নির্ধারিত তারিখ *')
                  : bi('Credit Sale Due Date', 'বাকি বিক্রয়ের নির্ধারিত তারিখ')}
              </label>
              <input
                type="date"
                required={editingDueRecord.sourceType === 'installment'}
                value={editingDueDateInput}
                onChange={e => setEditingDueDateInput(e.target.value)}
                className="w-full p-2.5 border border-slate-200 rounded-lg font-mono"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={() => setEditingDueRecord(null)}
                className="px-3 py-1.5 text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                {bi('Cancel', 'বাতিল')}
              </button>
              <button
                type="submit"
                disabled={isSavingDueDate}
                className="px-4 py-1.5 font-bold text-white bg-[#0B2A6B] hover:brightness-110 disabled:opacity-60 rounded-lg cursor-pointer"
              >
                {isSavingDueDate ? bi('Saving...', 'সংরক্ষণ হচ্ছে...') : bi('Save Due Date', 'তারিখ সংরক্ষণ')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Due Collection Modal */}
      {collectingCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <form
            onSubmit={handleSubmitCollect}
            className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b pb-2">
              <div>
                <h3 className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                  <CreditCard className="w-4 h-4 text-emerald-600" />
                  <span>{bi('Collect Due Payment', 'বাকি টাকা আদায় করুন')}</span>
                </h3>
                <span className="text-[11px] text-slate-500">
                  {collectingCustomer.name}{' '}
                  {collectingSaleRecord
                    ? `(${bi('Invoice', 'চালান')} ${collectingSaleRecord.referenceCode} · ${bi('Remaining', 'বাকি')}: ${formatMoney(collectingSaleRecord.remainingDue)})`
                    : `(${bi('Due', 'বাকি')}: ${formatMoney(collectingCustomer.currentDue)})`}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCollectingCustomer(null);
                  setCollectingSaleRecord(null);
                }}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">{bi('Amount *', 'পরিমাণ *')}</label>
                <input
                  type="number"
                  required
                  min="1"
                  max={collectingSaleRecord ? collectingSaleRecord.remainingDue : collectingCustomer.currentDue}
                  value={collectAmount}
                  onChange={(e) => setCollectAmount(e.target.value === '' ? '' : Number(e.target.value))}
                  placeholder={(collectingSaleRecord ? collectingSaleRecord.remainingDue : collectingCustomer.currentDue).toString()}
                  className="w-full p-2 border border-slate-200 rounded-lg font-mono-num font-bold text-base text-emerald-700"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{bi('Method', 'পদ্ধতি')}</label>
                  <select
                    aria-label={bi('Method', 'পদ্ধতি')}
                    value={collectMethod}
                    onChange={(e) => setCollectMethod(e.target.value as any)}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="cash">{paymentLabel('cash')}</option>
                    <option value="bkash">{paymentLabel('bkash')}</option>
                    <option value="nagad">{paymentLabel('nagad')}</option>
                    <option value="bank">{paymentLabel('bank')}</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{bi('Deposit To Account', 'জমা অ্যাকাউন্ট')}</label>
                  <select
                    aria-label={bi('Deposit To Account', 'জমা অ্যাকাউন্ট')}
                    value={collectAccountId}
                    onChange={(e) => setCollectAccountId(e.target.value)}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {accounts.map(a => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">{bi('Note', 'নোট')}</label>
                <input
                  type="text"
                  value={collectNote}
                  onChange={(e) => setCollectNote(e.target.value)}
                  placeholder={bi('Due payment received and deposited', 'বাকি পরিশোধ গ্রহণ ও জমা হয়েছে')}
                  className="w-full p-2 border border-slate-200 rounded-lg"
                />
              </div>

              <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-[11px]">
                {`${bi('Remaining due balance will be:', 'অবশিষ্ট বাকি থাকবে:')} ${formatMoney(Math.max(0, (collectingSaleRecord ? collectingSaleRecord.remainingDue : collectingCustomer.currentDue) - (Number(collectAmount) || 0)))}`}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={() => {
                  setCollectingCustomer(null);
                  setCollectingSaleRecord(null);
                }}
                className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                {bi('Cancel', 'বাতিল')}
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-4 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg shadow-xs"
              >
                {isSubmitting ? bi('Collecting...', 'আদায় হচ্ছে...') : bi('Confirm Collection', 'আদায় নিশ্চিত করুন')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Customer Ledger Modal */}
      {ledgerCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-xl p-5 space-y-4 my-6">
            {/* Business Identity Header */}
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-start justify-between gap-3 text-xs">
              <div className="flex items-start gap-2.5 min-w-0">
                {shopLogo && (
                  <img
                    src={shopLogo}
                    alt={biz.shopName}
                    className="h-9 max-w-[72px] object-contain shrink-0"
                  />
                )}
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 text-sm">{biz.shopName}</div>
                  {biz.branchName && (
                    <div className="text-[11px] font-semibold text-emerald-700">
                      {bi('Branch:', 'শাখা:')} {biz.branchName}
                    </div>
                  )}
                  <div className="text-[11px] text-slate-600 truncate">
                    {[biz.address, biz.mobile ? `${bi('Tel:', 'ফোন:')} ${biz.mobile}` : '', biz.vatRegistrationNo ? `${bi('BIN:', 'বিন:')} ${biz.vatRegistrationNo}` : '']
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </div>
              </div>
              <button
                onClick={() => setLedgerCustomer(null)}
                className="text-slate-400 hover:text-slate-600 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex items-center justify-between border-b pb-2">
              <div>
                <h3 className="font-bold text-base text-slate-900">{ledgerCustomer.name}</h3>
                <p className="text-xs text-slate-500">{ledgerCustomer.mobile} · {ledgerCustomer.address}</p>
              </div>
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                {bi('Customer Statement', 'গ্রাহক বিবরণী')}
              </span>
            </div>

            {/* Quick Balance */}
            <div className="grid grid-cols-3 gap-2 p-3 bg-slate-50 rounded-xl border text-center text-xs">
              <div>
                <span className="text-slate-500 block">{bi('Total Purchases', 'মোট ক্রয়')}</span>
                <span className="font-bold text-slate-900 font-mono-num">{formatCurrency(ledgerCustomer.totalPurchase, lang)}</span>
              </div>
              <div>
                <span className="text-slate-500 block">{bi('Total Paid', 'মোট পরিশোধ')}</span>
                <span className="font-bold text-emerald-700 font-mono-num">{formatCurrency(ledgerCustomer.totalPaid, lang)}</span>
              </div>
              <div>
                <span className="text-slate-500 block">{bi('Current Due', 'বর্তমান বাকি')}</span>
                <span className="font-bold text-amber-800 font-mono-num">{formatCurrency(ledgerCustomer.currentDue, lang)}</span>
              </div>
            </div>

            {/* Customer Pending Due Dates & Schedules */}
            {(() => {
              const custReceivables = allDueReceivables.filter(
                r => r.customerId === ledgerCustomer.id && r.remainingDue > 0
              );
              if (custReceivables.length === 0) return null;
              return (
                <div className="space-y-1.5">
                  <span className="font-bold text-xs text-slate-800 flex items-center gap-1.5">
                    <CalendarClock className="w-3.5 h-3.5 text-amber-600" />
                    <span>
                      {bi('Scheduled Payment Due Dates', 'নির্ধারিত পরিশোধের তারিখসমূহ')} ({formatNum(custReceivables.length)})
                    </span>
                  </span>
                  <div className="border rounded-xl divide-y text-xs bg-amber-50/30">
                    {custReceivables.map(rec => (
                      <div key={rec.id} className="px-3 py-2 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-mono font-bold text-slate-900">{rec.referenceCode}</span>
                          <span className="text-[10px] text-slate-500 ml-2">
                            {bi('Due Date:', 'নির্ধারিত তারিখ:')} {rec.dueDate ? formatDate(rec.dueDate, lang) : bi('Not Scheduled', 'নির্ধারিত নয়')}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          {rec.overdueDays > 0 && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 font-bold text-[10px]">
                              {formatNum(rec.overdueDays)}{bi('d Overdue', ' দিন বকেয়া')}
                            </span>
                          )}
                          <span className="font-mono-num font-bold text-amber-900">
                            {formatCurrency(rec.remainingDue, lang)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              );
            })()}

            {/* Transactions History Table */}
            <div className="space-y-2">
              <span className="font-bold text-xs text-slate-800 block">{bi('Transaction History', 'লেনদেনের ইতিহাস')}</span>
              <div className="max-h-60 overflow-y-auto border rounded-xl divide-y text-xs">
                {customerTransactions.filter(t => t.customerId === ledgerCustomer.id).map(t => {
                  const isCredit = t.type === 'due_collection' || t.type === 'return_adjustment';
                  const typeLabel =
                    t.type === 'due_collection'
                      ? bi('Due Payment', 'বাকি পরিশোধ')
                      : t.type === 'return_adjustment'
                      ? bi('Return Adjustment', 'ফেরত সমন্বয়')
                      : t.type === 'opening'
                      ? bi('Opening Due', 'পূর্বের বাকি')
                      : bi('Due Sale', 'বাকি বিক্রয়');
                  return (
                    <div key={t.id} className="p-2.5 flex items-center justify-between">
                      <div>
                        <span className="font-medium text-slate-800 block">
                          {typeLabel}
                          {t.referenceId && ` (${t.referenceId})`}
                        </span>
                        <span className="text-[10px] text-slate-500">{formatDate(t.date, lang)} · {t.note}</span>
                      </div>
                      <div className="text-right">
                        <span className={`font-bold font-mono-num ${isCredit ? 'text-emerald-700' : 'text-rose-700'}`}>
                          {isCredit ? `-${formatCurrency(t.amount, lang)}` : `+${formatCurrency(t.amount, lang)}`}
                        </span>
                        <span className="text-[10px] text-slate-500 block">
                          {bi('Balance:', 'জের:')} {formatCurrency(t.balanceAfter, lang)}
                        </span>
                      </div>
                    </div>
                  );
                })}
                {customerTransactions.filter(t => t.customerId === ledgerCustomer.id).length === 0 && (
                  <div className="py-8 text-center text-slate-400 text-xs">
                    {bi('No previous transaction records found.', 'পূর্ববর্তী কোনো লেনদেনের রেকর্ড পাওয়া যায়নি।')}
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={() => {
                  const res = printCustomerStatement(
                    ledgerCustomer,
                    customerTransactions.filter(t => t.customerId === ledgerCustomer.id),
                    { ...settings, language: lang },
                    activeBranch
                  );
                  if (res?.opened) {
                    feedback.showInfo(
                      bi('Print dialog opened', 'প্রিন্ট ডায়ালগ খোলা হয়েছে'),
                      `${bi('Statement for', 'বিবরণী:')} ${ledgerCustomer.name}`,
                      'cust_stmt_print'
                    );
                  } else if (res && !res.cancelled) {
                    feedback.showError(
                      bi('Print failed', 'প্রিন্ট ব্যর্থ হয়েছে'),
                      res.error || bi('Could not open system print dialog.', 'সিস্টেম প্রিন্ট ডায়ালগ খোলা যায়নি।')
                    );
                  }
                }}
                className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 active:scale-95 rounded-lg transition-all cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{bi('Print Statement', 'বিবরণী প্রিন্ট করুন')}</span>
              </button>
              <button
                onClick={() => setLedgerCustomer(null)}
                className="px-4 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                {bi('Close', 'বন্ধ করুন')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Customer Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <form
            onSubmit={handleSubmitCustomer}
            className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-lg p-5 space-y-4 my-auto max-h-[92vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b pb-2">
              <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                <Users className="w-4 h-4 text-emerald-600" />
                <span>{editingCustomer ? bi('Edit Customer', 'গ্রাহকের তথ্য সম্পাদনা') : bi('Add Customer', 'নতুন গ্রাহক যোগ')}</span>
              </h3>
              <button
                type="button"
                onClick={closeModal}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">{bi('Full Name *', 'পুরো নাম *')}</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={bi('e.g. Tanvir Ahmed', 'যেমন: তানভীর আহমেদ')}
                  className="w-full p-2 border border-slate-200 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">{bi('Phone *', 'মোবাইল নম্বর *')}</label>
                <input
                  type="text"
                  required
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value)}
                  placeholder="01715-112233"
                  className="w-full p-2 border border-slate-200 rounded-lg font-mono"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{bi('Type', 'ধরন')}</label>
                  <select
                    aria-label={bi('Type', 'ধরন')}
                    value={customerType}
                    onChange={(e) => setCustomerType(e.target.value as any)}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="retail">{bi('Retail', 'খুচরা')}</option>
                    <option value="wholesale">{bi('Wholesale', 'পাইকারি')}</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{bi('Credit Limit', 'বাকির সীমা')}</label>
                  <input
                    type="number"
                    value={creditLimit}
                    onChange={(e) => setCreditLimit(Number(e.target.value) || 10000)}
                    className="w-full p-2 border border-slate-200 rounded-lg font-mono-num"
                  />
                </div>
              </div>

              {!editingCustomer && (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{bi('Opening Due', 'পূর্বের বাকি')}</label>
                  <input
                    type="number"
                    min="0"
                    value={openingDue}
                    onChange={(e) => setOpeningDue(e.target.value === '' ? '' : Number(e.target.value))}
                    placeholder="0"
                    className="w-full p-2 border border-slate-200 rounded-lg font-mono-num"
                  />
                </div>
              )}

              <div>
                <label className="block font-medium text-slate-700 mb-1">{bi('Address', 'ঠিকানা')}</label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  placeholder={bi('House, Road, Area', 'বাড়ি, রোড, এলাকা')}
                  className="w-full p-2 border border-slate-200 rounded-lg"
                />
              </div>

              {/* Optional Private Photo & NID Verification */}
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800 flex items-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-[#0B2A6B]" />
                    <span>{bi('Photo & NID Verification (Optional & Private)', 'ছবি ও এনআইডি যাচাইকরণ (ঐচ্ছিক ও গোপনীয়)')}</span>
                  </span>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">{bi('NID Number (Optional)', 'এনআইডি নম্বর (ঐচ্ছিক)')}</label>
                  <input
                    type="text"
                    value={nidNumber}
                    onChange={(e) => setNidNumber(e.target.value)}
                    placeholder={bi('National ID number (masked on printed Customer Slip)', 'জাতীয় পরিচয়পত্র নম্বর (স্লিপে আংশিক গোপন থাকবে)')}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white font-mono"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <div className="space-y-1">
                    <label className="flex flex-col items-center justify-center p-2 border border-dashed border-slate-300 rounded-lg bg-white hover:bg-slate-50 cursor-pointer text-center min-h-[68px]">
                      {photoUrl ? (
                        <img src={photoUrl} alt={bi('Customer', 'গ্রাহক')} className="w-12 h-12 rounded object-cover" />
                      ) : (
                        <>
                          <ImagePlus className="w-4 h-4 text-[#0B2A6B] mb-1" />
                          <span className="text-[10px] font-medium text-slate-600">{bi('Customer Photo', 'গ্রাহকের ছবি')}</span>
                        </>
                      )}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => handlePickKycFile(e.target.files?.[0], setPhotoUrl)}
                      />
                    </label>
                    {photoUrl && (
                      <button type="button" onClick={() => setPhotoUrl('')} className="w-full text-[10px] text-rose-600 hover:underline">
                        {bi('Remove', 'মুছুন')}
                      </button>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label className="flex flex-col items-center justify-center p-2 border border-dashed border-slate-300 rounded-lg bg-white hover:bg-slate-50 cursor-pointer text-center min-h-[68px]">
                      {nidFrontUrl ? (
                        <img src={nidFrontUrl} alt={bi('NID Front', 'এনআইডি সামনের অংশ')} className="w-full h-12 rounded object-cover" />
                      ) : (
                        <>
                          <ImagePlus className="w-4 h-4 text-[#0B2A6B] mb-1" />
                          <span className="text-[10px] font-medium text-slate-600">{bi('NID Front', 'এনআইডি সামনে')}</span>
                        </>
                      )}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => handlePickKycFile(e.target.files?.[0], setNidFrontUrl)}
                      />
                    </label>
                    {nidFrontUrl && (
                      <button type="button" onClick={() => setNidFrontUrl('')} className="w-full text-[10px] text-rose-600 hover:underline">
                        {bi('Remove', 'মুছুন')}
                      </button>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label className="flex flex-col items-center justify-center p-2 border border-dashed border-slate-300 rounded-lg bg-white hover:bg-slate-50 cursor-pointer text-center min-h-[68px]">
                      {nidBackUrl ? (
                        <img src={nidBackUrl} alt={bi('NID Back', 'এনআইডি পেছনের অংশ')} className="w-full h-12 rounded object-cover" />
                      ) : (
                        <>
                          <ImagePlus className="w-4 h-4 text-[#0B2A6B] mb-1" />
                          <span className="text-[10px] font-medium text-slate-600">{bi('NID Back', 'এনআইডি পেছনে')}</span>
                        </>
                      )}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => handlePickKycFile(e.target.files?.[0], setNidBackUrl)}
                      />
                    </label>
                    {nidBackUrl && (
                      <button type="button" onClick={() => setNidBackUrl('')} className="w-full text-[10px] text-rose-600 hover:underline">
                        {bi('Remove', 'মুছুন')}
                      </button>
                    )}
                  </div>
                </div>

                <label className="flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={kycConsent}
                    onChange={(e) => setKycConsent(e.target.checked)}
                  />
                  <span>{bi('Customer consented to private identity verification storage', 'গ্রাহক গোপনীয় পরিচয় যাচাইকরণ সংরক্ষণে সম্মতি দিয়েছেন')}</span>
                </label>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={closeModal}
                className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                {bi('Cancel', 'বাতিল')}
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-4 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg"
              >
                {isSubmitting ? bi('Saving...', 'সংরক্ষণ হচ্ছে...') : bi('Save Customer', 'গ্রাহক সংরক্ষণ করুন')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Customer Confirmation Modal */}
      {customerToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-xl border border-rose-200 w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto p-5 space-y-4">
            <div className="flex items-center justify-between border-b pb-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-rose-100 flex items-center justify-center text-rose-600">
                  <Trash2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">
                    {bi('Delete Customer?', 'গ্রাহক মুছবেন?')}
                  </h3>
                  <span className="text-[11px] text-slate-500 font-mono">
                    {customerToDelete.name} ({customerToDelete.mobile})
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCustomerToDelete(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2 text-xs text-slate-700">
              <p className="font-medium text-slate-800">
                {bi('Are you sure you want to permanently delete this customer record?', 'আপনি কি নিশ্চিত যে আপনি এই গ্রাহকের রেকর্ডটি স্থায়ীভাবে মুছে ফেলতে চান?')}
              </p>

              {customerToDelete.currentDue > 0 ? (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl space-y-1 text-amber-900 text-xs">
                  <div className="flex items-center gap-1.5 font-bold text-amber-800">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>{bi('Warning: Outstanding Due Balance!', 'সতর্কতা: গ্রাহকের বকেয়া রয়েছে!')}</span>
                  </div>
                  <p>
                    {bi(
                      `This customer has an outstanding due balance of ${formatMoney(customerToDelete.currentDue)}. Please clear or adjust the due balance before deletion.`,
                      `এই গ্রাহকের ${formatMoney(customerToDelete.currentDue)} বকেয়া রয়েছে। মুছে ফেলার আগে অনুগ্রহ করে বকেয়া পরিশোধ বা সমন্বয় করুন।`
                    )}
                  </p>
                </div>
              ) : (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1 text-slate-700 text-xs">
                  <div className="flex justify-between">
                    <span>{bi('Total Purchases', 'মোট ক্রয়')}:</span>
                    <span className="font-mono-num font-bold">{formatCurrency(customerToDelete.totalPurchase, lang)}</span>
                  </div>
                  <div className="flex justify-between text-emerald-700">
                    <span>{bi('Current Due', 'বর্তমান বাকি')}:</span>
                    <span className="font-mono-num font-bold">{formatNum(0)} ({bi('Paid', 'পরিশোধিত')})</span>
                  </div>
                  <p className="pt-1 text-[11px] text-slate-500">
                    {bi('This action will be recorded in the audit logs.', 'এই কাজটি অডিট লগে সংরক্ষিত থাকবে।')}
                  </p>
                </div>
              )}

              {deleteCustomerError && (
                <div className="p-2 bg-rose-50 text-rose-700 rounded-lg text-xs font-semibold">
                  {deleteCustomerError}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={() => setCustomerToDelete(null)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg font-medium"
              >
                {bi('Cancel', 'বাতিল')}
              </button>
              <button
                type="button"
                disabled={customerToDelete.currentDue > 0}
                onClick={async () => {
                  const target = customerToDelete;
                  const toastId = `delete_cust_${target.id}`;
                  feedback.showLoading(bi('Deleting customer...', 'গ্রাহক মুছে ফেলা হচ্ছে...'), target.name, toastId);
                  try {
                    const res = await deleteCustomer(target.id);
                    if (res.success) {
                      setCustomerToDelete(null);
                      feedback.showSuccess(
                        bi('Customer Deleted', 'গ্রাহক মুছে ফেলা হয়েছে'),
                        `${target.name} ${bi('removed cleanly.', 'সফলভাবে সরানো হয়েছে।')}`,
                        toastId
                      );
                    } else {
                      const msg = res.message || bi('Error deleting customer', 'গ্রাহক মুছতে ত্রুটি হয়েছে');
                      setDeleteCustomerError(msg);
                      feedback.showWarning(bi('Cannot Delete Customer', 'গ্রাহক মুছা যাবে না'), msg, toastId);
                    }
                  } catch (err: any) {
                    const msg = err?.message || bi('Error deleting customer from database', 'ডাটাবেস থেকে গ্রাহক মুছতে ত্রুটি হয়েছে');
                    setDeleteCustomerError(msg);
                    feedback.showError(bi('Delete failed', 'মুছতে ব্যর্থ হয়েছে'), msg, { id: toastId });
                  }
                }}
                className={`px-4 py-1.5 text-xs font-bold text-white rounded-lg flex items-center gap-1.5 shadow-xs transition-colors ${
                  customerToDelete.currentDue > 0
                    ? 'bg-slate-300 cursor-not-allowed'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{bi('Delete Customer', 'গ্রাহক মুছুন')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Customer Installment Profile Modal (Supports Multiple Separate Installment Agreements) */}
      {installmentProfileCustomerId && (() => {
        const profileCustomer = customers.find(c => c.id === installmentProfileCustomerId);
        if (!profileCustomer) return null;
        const custAgreements = installmentAgreements.filter(a => a.customerId === profileCustomer.id);
        const totalFinanced = roundMoney(custAgreements.reduce((s, a) => s + a.installmentBalance, 0));
        const totalRemaining = roundMoney(custAgreements.reduce((s, a) => s + a.remainingDue, 0));
        const totalOverdue = roundMoney(custAgreements.reduce((s, a) => s + a.overdueAmount, 0));

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-900/65 backdrop-blur-xs overflow-y-auto">
            <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden my-auto">
              <div className="px-5 py-3.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-3 min-w-0">
                  {profileCustomer.photoUrl ? (
                    <img
                      src={profileCustomer.photoUrl}
                      alt={profileCustomer.name}
                      className="w-11 h-11 rounded-xl object-cover border border-slate-200 shrink-0"
                    />
                  ) : (
                    <div className="w-11 h-11 rounded-xl bg-[#0B2A6B] text-white font-bold flex items-center justify-center shrink-0">
                      {profileCustomer.name.slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <h3 className="font-bold text-sm sm:text-base text-slate-900 truncate">
                      {profileCustomer.name} — {bi('Installment Profile', 'কিস্তি প্রোফাইল')}
                    </h3>
                    <p className="text-[11px] text-slate-500 truncate">
                      {profileCustomer.mobile} · {profileCustomer.address || bi('No address', 'ঠিকানা নেই')}
                      {profileCustomer.nidNumber && ` · ${bi('Private NID:', 'ব্যক্তিগত এনআইডি:')} ${profileCustomer.nidNumber}`}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setInstallmentProfileCustomerId(null)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-4 text-xs">
                {/* Summary Strip + Private KYC Cards */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                    <span className="text-[10px] text-slate-500 block">{bi('Total Agreements', 'মোট চুক্তি')}</span>
                    <span className="text-lg font-bold font-mono-num text-slate-900">{formatNum(custAgreements.length)}</span>
                  </div>
                  <div className="p-3 rounded-xl bg-blue-50 border border-blue-200">
                    <span className="text-[10px] text-blue-700 block">{bi('Total Installment Principal', 'মোট কিস্তির মূলধন')}</span>
                    <span className="text-lg font-bold font-mono-num text-blue-950">{formatCurrency(totalFinanced, lang)}</span>
                  </div>
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200">
                    <span className="text-[10px] text-amber-800 block">{bi('Remaining Installment Due', 'অবশিষ্ট কিস্তি বাকি')}</span>
                    <span className="text-lg font-bold font-mono-num text-amber-900">{formatCurrency(totalRemaining, lang)}</span>
                  </div>
                  <div className="p-3 rounded-xl bg-rose-50 border border-rose-200">
                    <span className="text-[10px] text-rose-700 block">{bi('Total Overdue', 'মোট বকেয়া')}</span>
                    <span className="text-lg font-bold font-mono-num text-rose-900">{formatCurrency(totalOverdue, lang)}</span>
                  </div>
                </div>

                {(profileCustomer.nidNumber || profileCustomer.nidFrontUrl || profileCustomer.nidBackUrl) && (
                  <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-slate-800 flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 text-emerald-600" />
                        <span>{bi('Authorized Staff KYC View (Private — Masked/Hidden on Customer Slip)', 'অনুমোদিত স্টাফ কেওয়াইসি ভিউ (গোপনীয় — গ্রাহক স্লিপে আংশিক/লুকানো থাকবে)')}</span>
                      </span>
                      {profileCustomer.nidNumber && (
                        <span className="font-mono font-bold text-[#0B2A6B]">{bi('NID:', 'এনআইডি:')} {profileCustomer.nidNumber}</span>
                      )}
                    </div>
                    {(profileCustomer.nidFrontUrl || profileCustomer.nidBackUrl) && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {profileCustomer.nidFrontUrl && (
                          <div className="bg-white p-2 rounded-lg border border-slate-200">
                            <span className="text-[10px] font-semibold text-slate-500 block mb-1">{bi('NID Front', 'এনআইডি সামনের অংশ')}</span>
                            <img src={profileCustomer.nidFrontUrl} alt={bi('NID Front', 'এনআইডি সামনের অংশ')} className="w-full h-32 object-contain rounded" />
                          </div>
                        )}
                        {profileCustomer.nidBackUrl && (
                          <div className="bg-white p-2 rounded-lg border border-slate-200">
                            <span className="text-[10px] font-semibold text-slate-500 block mb-1">{bi('NID Back', 'এনআইডি পেছনের অংশ')}</span>
                            <img src={profileCustomer.nidBackUrl} alt={bi('NID Back', 'এনআইডি পেছনের অংশ')} className="w-full h-32 object-contain rounded" />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Separate Installment Agreements List */}
                {custAgreements.length === 0 ? (
                  <div className="py-10 text-center text-slate-400 border border-dashed border-slate-200 rounded-xl">
                    <CalendarClock className="w-8 h-8 mx-auto mb-2 opacity-40" />
                    <p>{bi('No installment agreements recorded for this customer yet.', 'এই গ্রাহকের জন্য এখনো কোনো কিস্তি চুক্তি রেকর্ড করা হয়নি।')}</p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {custAgreements.map(ag => {
                      const agPayments = installmentPayments.filter(p => p.agreementId === ag.id);
                      return (
                        <div key={ag.id} className="border border-slate-200 rounded-xl overflow-hidden shadow-xs">
                          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-bold text-sm text-[#0B2A6B] font-mono">{ag.agreementCode}</span>
                              {ag.invoiceNumber && (
                                <span className="px-2 py-0.5 rounded bg-white border border-slate-200 font-mono text-[11px] text-slate-700">
                                  {bi('Invoice:', 'চালান:')} {ag.invoiceNumber}
                                </span>
                              )}
                              <span
                                className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                                  ag.status === 'paid'
                                    ? 'bg-emerald-100 text-emerald-800'
                                    : ag.overdueAmount > 0
                                    ? 'bg-rose-100 text-rose-800'
                                    : ag.status === 'partial'
                                    ? 'bg-sky-100 text-sky-800'
                                    : 'bg-amber-100 text-amber-800'
                                }`}
                              >
                                {ag.status === 'paid'
                                  ? statusLabel('paid')
                                  : ag.overdueAmount > 0
                                  ? statusLabel('overdue')
                                  : statusLabel(ag.status)}
                              </span>
                            </div>

                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => setSlipAgreement(ag)}
                                className="flex items-center gap-1 px-2.5 py-1 bg-white hover:bg-slate-100 text-[#0B2A6B] border border-[#0B2A6B]/30 rounded-lg font-semibold cursor-pointer"
                              >
                                <Printer className="w-3.5 h-3.5" />
                                <span>{bi('Slip Preview / PDF', 'স্লিপ প্রিভিউ / পিডিএফ')}</span>
                              </button>
                              {ag.remainingDue > 0 && canCollectInstallment && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCollectingAgreement(ag);
                                    setCompletedInstPayment(null);
                                    setInstPayDate(getTodayIsoDate());
                                    setInstPayAmount(Math.min(ag.remainingDue, ag.monthlyInstallment || ag.remainingDue));
                                    setInstPayMethod('cash');
                                    setInstPayAccountId(accounts[0]?.id || '');
                                    setInstPayReceiptNo(generateInstallmentReceiptNumber());
                                    setInstPayRemarks(`Installment payment for ${ag.agreementCode}`);
                                    setInstPayClientTxId(`cust-inst-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
                                    setInstPayError(null);
                                  }}
                                  className="flex items-center gap-1 px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold cursor-pointer"
                                >
                                  <CreditCard className="w-3.5 h-3.5" />
                                  <span>{bi('Collect', 'আদায়')}</span>
                                </button>
                              )}
                            </div>
                          </div>

                          <div className="p-4 space-y-3 bg-white">
                            {/* All §5 Agreement Fields */}
                            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2 text-[11px]">
                              <div className="p-2 bg-slate-50 rounded-lg">
                                <span className="text-slate-500 block">{bi('Total Purchase', 'মোট ক্রয়')}</span>
                                <span className="font-bold font-mono-num">{formatCurrency(ag.totalPurchaseAmount, lang)}</span>
                              </div>
                              <div className="p-2 bg-slate-50 rounded-lg">
                                <span className="text-slate-500 block">{bi('Down Payment', 'ডাউন পেমেন্ট')}</span>
                                <span className="font-bold font-mono-num text-emerald-700">{formatCurrency(ag.downPayment, lang)}</span>
                              </div>
                              <div className="p-2 bg-slate-50 rounded-lg">
                                <span className="text-slate-500 block">{bi('Installment Balance', 'কিস্তির মূল বাকি')}</span>
                                <span className="font-bold font-mono-num text-blue-900">{formatCurrency(ag.installmentBalance, lang)}</span>
                              </div>
                              <div className="p-2 bg-slate-50 rounded-lg">
                                <span className="text-slate-500 block">{bi('Duration / Monthly', 'মেয়াদ / মাসিক')}</span>
                                <span className="font-bold font-mono-num">
                                  {formatNum(ag.durationMonths)}{bi('M', ' মাস')} × {formatCurrency(ag.monthlyInstallment, lang)}
                                </span>
                              </div>
                              <div className="p-2 bg-emerald-50 rounded-lg">
                                <span className="text-emerald-700 block">{bi('Total Paid', 'মোট পরিশোধ')}</span>
                                <span className="font-bold font-mono-num text-emerald-800">{formatCurrency(ag.totalPaidAmount, lang)}</span>
                              </div>
                              <div className="p-2 bg-amber-50 rounded-lg">
                                <span className="text-amber-800 block font-semibold">{bi('Remaining Due', 'অবশিষ্ট বাকি')}</span>
                                <span className="font-bold font-mono-num text-amber-950">{formatCurrency(ag.remainingDue, lang)}</span>
                              </div>
                              <div className="p-2 bg-slate-50 rounded-lg">
                                <span className="text-slate-500 block">{bi('Last Payment Date', 'সর্বশেষ পরিশোধ')}</span>
                                <span className="font-bold">{ag.lastPaymentDate ? formatDate(ag.lastPaymentDate, lang) : '—'}</span>
                              </div>
                              <div className="p-2 bg-slate-50 rounded-lg">
                                <span className="text-slate-500 block">{bi('Next Due Date', 'পরবর্তী তারিখ')}</span>
                                <span className="font-bold">{ag.nextDueDate ? formatDate(ag.nextDueDate, lang) : bi('Settled', 'পরিশোধিত')}</span>
                              </div>
                              <div className="p-2 bg-rose-50 rounded-lg">
                                <span className="text-rose-700 block">{bi('Overdue Amount', 'বকেয়া পরিমাণ')}</span>
                                <span className="font-bold font-mono-num text-rose-900">{formatCurrency(ag.overdueAmount, lang)}</span>
                              </div>
                            </div>

                            {/* Payment History inside Agreement Card */}
                            {agPayments.length > 0 && (
                              <div className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                                <div className="px-3 py-1.5 bg-slate-50 font-semibold text-[11px] text-slate-600 flex items-center gap-1.5">
                                  <History className="w-3.5 h-3.5" />
                                  <span>{bi('Installment Payment History', 'কিস্তি পরিশোধের ইতিহাস')}</span>
                                </div>
                                {agPayments.map(pmt => (
                                  <div key={pmt.id} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                                    <div>
                                      <span className="font-mono font-bold text-slate-800">{pmt.receiptNumber}</span>
                                      <span className="text-slate-500 ml-2">
                                        {formatDate(pmt.paymentDate, lang)} · {paymentLabel(pmt.paymentMethod)} · {pmt.collectedBy}
                                      </span>
                                      {pmt.status === 'reversed' && (
                                        <span className="ml-2 px-1.5 py-0.5 bg-rose-100 text-rose-800 rounded font-bold text-[10px]">
                                          {bi('REVERSED', 'বাতিলকৃত')} ({pmt.reversalReason})
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-2">
                                      <span className={`font-mono-num font-bold ${pmt.status === 'reversed' ? 'line-through text-slate-400' : 'text-emerald-700'}`}>
                                        {formatCurrency(pmt.amount, lang)}
                                      </span>
                                      {pmt.status === 'posted' && (
                                        <>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              printInstallmentPaymentReceipt({
                                                payment: pmt,
                                                agreement: ag,
                                                settings: { ...settings, language: lang },
                                                activeBranch,
                                              })
                                            }
                                            className="p-1 text-slate-600 hover:bg-slate-100 rounded border border-slate-200 cursor-pointer"
                                            title={bi('Print Receipt', 'রসিদ প্রিন্ট')}
                                          >
                                            <Printer className="w-3 h-3" />
                                          </button>
                                          {canReverseInstallment && (
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setReversingInstPaymentId(pmt.id);
                                                setReversalReasonInput('');
                                              }}
                                              className="flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded cursor-pointer"
                                            >
                                              <RotateCcw className="w-3 h-3" />
                                              <span>{bi('Reverse', 'রিভার্স')}</span>
                                            </button>
                                          )}
                                        </>
                                      )}
                                    </div>
                                    {reversingInstPaymentId === pmt.id && (
                                      <div className="w-full mt-1.5 p-2 bg-rose-50 border border-rose-200 rounded flex items-center gap-2">
                                        <input
                                          type="text"
                                          value={reversalReasonInput}
                                          onChange={e => setReversalReasonInput(e.target.value)}
                                          placeholder={bi('Reason for reversal...', 'বাতিল করার কারণ...')}
                                          className="flex-1 p-1 border border-rose-300 rounded bg-white text-xs"
                                        />
                                        <button
                                          type="button"
                                          onClick={() => setReversingInstPaymentId(null)}
                                          className="px-2 py-1 text-[10px] text-slate-600"
                                        >
                                          {bi('Cancel', 'বাতিল')}
                                        </button>
                                        <button
                                          type="button"
                                          disabled={isReversingInst}
                                          onClick={async () => {
                                            if (!reversalReasonInput.trim()) return;
                                            setIsReversingInst(true);
                                            try {
                                              await reverseInstallmentPayment(pmt.id, reversalReasonInput.trim());
                                              setReversingInstPaymentId(null);
                                              setReversalReasonInput('');
                                            } finally {
                                              setIsReversingInst(false);
                                            }
                                          }}
                                          className="px-2.5 py-1 text-[10px] font-bold text-white bg-rose-600 rounded cursor-pointer"
                                        >
                                          {bi('Confirm', 'নিশ্চিত করুন')}
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end shrink-0">
                <button
                  type="button"
                  onClick={() => setInstallmentProfileCustomerId(null)}
                  className="px-4 py-2 text-xs font-semibold text-slate-700 bg-slate-200 hover:bg-slate-300 rounded-lg cursor-pointer"
                >
                  {bi('Close', 'বন্ধ করুন')}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Quick Collect Installment Payment Modal inside CustomersView */}
      {collectingAgreement && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto p-5 space-y-4">
            <div className="flex items-center justify-between border-b pb-2">
              <div>
                <h3 className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                  <CreditCard className="w-4 h-4 text-emerald-600" />
                  <span>{bi('Collect Installment', 'কিস্তি আদায়')} ({collectingAgreement.agreementCode})</span>
                </h3>
                <span className="text-[11px] text-slate-500">
                  {collectingAgreement.customerName} · {bi('Remaining:', 'বাকি:')} {formatCurrency(collectingAgreement.remainingDue, lang)}
                </span>
              </div>
              <button type="button" onClick={() => setCollectingAgreement(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-5 h-5" />
              </button>
            </div>

            {completedInstPayment ? (
              <div className="space-y-4 text-xs">
                <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 text-center space-y-1">
                  <CheckCircle2 className="w-7 h-7 text-emerald-600 mx-auto" />
                  <div className="font-bold text-emerald-950">{bi('Payment Recorded!', 'পেমেন্ট সংরক্ষিত হয়েছে!')}</div>
                  <div className="font-mono text-slate-700">
                    {bi('Receipt:', 'রসিদ:')} {completedInstPayment.payment.receiptNumber} · {bi('Paid:', 'পরিশোধ:')} {formatCurrency(completedInstPayment.payment.amount, lang)}
                  </div>
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setCollectingAgreement(null)}
                    className="px-3.5 py-2 text-xs font-semibold bg-slate-100 rounded-lg"
                  >
                    {bi('Done', 'সম্পন্ন')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const res = printInstallmentPaymentReceipt({
                        payment: completedInstPayment.payment,
                        agreement: completedInstPayment.agreement,
                        settings: { ...settings, language: lang },
                        activeBranch,
                      });
                      if (res?.opened) {
                        feedback.showInfo(
                          bi('Print dialog opened', 'প্রিন্ট ডায়ালগ খোলা হয়েছে'),
                          `${bi('Receipt', 'রসিদ')} ${completedInstPayment.payment.receiptNumber}`,
                          'inst_receipt_print'
                        );
                      } else if (res && !res.cancelled) {
                        feedback.showError(
                          bi('Print failed', 'প্রিন্ট ব্যর্থ হয়েছে'),
                          res.error || bi('Could not open system print dialog.', 'সিস্টেম প্রিন্ট ডায়ালগ খোলা যায়নি।')
                        );
                      }
                    }}
                    className="flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#0B2A6B] active:scale-95 rounded-lg transition-all cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    <span>{bi('Print Receipt', 'রসিদ প্রিন্ট করুন')}</span>
                  </button>
                </div>
              </div>
            ) : (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (isSubmittingInstPay || instPayLockRef.current) return;
                  setInstPayError(null);
                  const amt = roundMoney(Number(instPayAmount) || 0);
                  if (amt <= 0 || amt > collectingAgreement.remainingDue + 0.01) {
                    const msg = bi(
                      `Enter an amount between ৳1 and ${formatCurrency(collectingAgreement.remainingDue, lang)}.`,
                      `অনুগ্রহ করে ৳১ থেকে ${formatCurrency(collectingAgreement.remainingDue, lang)} এর মধ্যে পরিমাণ লিখুন।`
                    );
                    setInstPayError(msg);
                    feedback.showWarning(bi('Invalid Amount', 'অবৈধ পরিমাণ'), msg);
                    return;
                  }
                  instPayLockRef.current = true;
                  setIsSubmittingInstPay(true);
                  const toastId = `cust_inst_pay_${collectingAgreement.id}`;
                  feedback.showLoading(
                    bi('Recording installment...', 'কিস্তি সংরক্ষণ হচ্ছে...'),
                    `${bi('Collecting', 'আদায়')} ${formatCurrency(amt, lang)}`,
                    toastId
                  );
                  try {
                    const pmt = await collectInstallmentPayment({
                      agreementId: collectingAgreement.id,
                      paymentDate: instPayDate,
                      amount: amt,
                      paymentMethod: instPayMethod,
                      accountId: instPayAccountId || accounts[0]?.id || '',
                      receiptNumber: instPayReceiptNo.trim() || undefined,
                      collectedBy: staffNameDefault,
                      remarks: instPayRemarks.trim() || undefined,
                      clientTxId: instPayClientTxId,
                    });
                    const updatedAg = installmentAgreements.find(a => a.id === collectingAgreement.id) || {
                      ...collectingAgreement,
                      remainingDue: roundMoney(Math.max(0, collectingAgreement.remainingDue - amt)),
                    };
                    setCompletedInstPayment({ payment: pmt, agreement: updatedAg });
                    feedback.showSuccess(
                      bi('Installment Recorded!', 'কিস্তি সংরক্ষিত হয়েছে!'),
                      `${bi('Receipt', 'রসিদ')} ${pmt.receiptNumber} ${bi('saved.', 'সংরক্ষিত হয়েছে।')}`,
                      toastId
                    );
                  } catch (err: any) {
                    const msg = err?.message || bi('Failed to record payment.', 'পেমেন্ট সংরক্ষণ ব্যর্থ হয়েছে।');
                    setInstPayError(msg);
                    feedback.showError(bi('Installment payment failed', 'কিস্তি পরিশোধ ব্যর্থ হয়েছে'), msg, { id: toastId });
                  } finally {
                    instPayLockRef.current = false;
                    setIsSubmittingInstPay(false);
                  }
                }}
                className="space-y-3 text-xs"
              >
                {instPayError && (
                  <div className="p-2 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg">{instPayError}</div>
                )}
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">{bi('Amount *', 'পরিমাণ *')}</label>
                    <input
                      type="number"
                      required
                      min="1"
                      step="any"
                      max={collectingAgreement.remainingDue}
                      value={instPayAmount}
                      onChange={e => setInstPayAmount(e.target.value === '' ? '' : Number(e.target.value))}
                      className="w-full p-2 border border-slate-200 rounded-lg font-mono-num font-bold text-emerald-700"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">{bi('Date *', 'তারিখ *')}</label>
                    <input
                      type="date"
                      required
                      value={instPayDate}
                      onChange={e => setInstPayDate(e.target.value)}
                      className="w-full p-2 border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">{bi('Method', 'পদ্ধতি')}</label>
                    <select
                      value={instPayMethod}
                      onChange={e => setInstPayMethod(e.target.value as PaymentMethod)}
                      className="w-full p-2 border border-slate-200 rounded-lg bg-white"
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
                    <label className="block font-medium text-slate-700 mb-1">{bi('Account *', 'অ্যাকাউন্ট *')}</label>
                    <select
                      value={instPayAccountId}
                      onChange={e => setInstPayAccountId(e.target.value)}
                      className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                    >
                      {accounts.map(a => (
                        <option key={a.id} value={a.id}>{a.name}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">{bi('Receipt #', 'রসিদ নং')}</label>
                    <input
                      type="text"
                      value={instPayReceiptNo}
                      onChange={e => setInstPayReceiptNo(e.target.value)}
                      className="w-full p-2 border border-slate-200 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">{bi('Remarks', 'মন্তব্য')}</label>
                    <input
                      type="text"
                      value={instPayRemarks}
                      onChange={e => setInstPayRemarks(e.target.value)}
                      className="w-full p-2 border border-slate-200 rounded-lg"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-2 border-t">
                  <button
                    type="button"
                    onClick={() => setCollectingAgreement(null)}
                    className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg"
                  >
                    {bi('Cancel', 'বাতিল')}
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingInstPay}
                    className="px-4 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
                  >
                    {isSubmittingInstPay ? bi('Saving...', 'সংরক্ষণ হচ্ছে...') : bi('Confirm Payment', 'পেমেন্ট নিশ্চিত করুন')}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Installment Slip Preview / Print / A4 PDF Modal */}
      <InstallmentSlipPreviewModal
        isOpen={Boolean(slipAgreement)}
        agreement={slipAgreement}
        customer={slipAgreement ? customers.find(c => c.id === slipAgreement.customerId) || null : null}
        settings={{ ...settings, language: lang }}
        activeBranch={activeBranch}
        onClose={() => setSlipAgreement(null)}
      />
    </div>
  );
};
