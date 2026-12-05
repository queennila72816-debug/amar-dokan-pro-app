import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { useTranslation } from '../../i18n';
import { Expense, ExpensePaymentStatus, PaymentMethod } from '../../types';
import { exportToCSV, formatCurrency, formatDate } from '../../utils/formatters';
import {
  EXPENSE_CATEGORIES,
  buildMonthlyExpenseReport,
  findDuplicateExpenses,
  formatExpenseMonthLabel,
  getCurrentYearMonth,
  getEffectiveExpenseMonth,
  getEffectivePaymentDate,
  getEffectivePaymentStatus,
  getExpenseStaffDisplay,
  getTodayDateInput,
  isValidYearMonth,
  parseYearMonth,
  translateExpenseCategoryLabel,
} from '../../utils/expenseHelpers';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import { PageHeader, ActionButton } from '../ui';
import {
  Wallet,
  Plus,
  ArrowDownUp,
  Building,
  Smartphone,
  X,
  TrendingDown,
  Trash2,
  Search,
  Calendar,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Pencil,
  RotateCcw,
  Download,
  Users,
} from 'lucide-react';

interface AccountsViewProps {
  isExpenseModalOpen?: boolean;
  onCloseExpenseModal?: () => void;
}

export const AccountsView: React.FC<AccountsViewProps> = ({
  isExpenseModalOpen: propIsExpenseModalOpen,
  onCloseExpenseModal: propOnCloseExpenseModal,
}) => {
  const {
    accounts,
    expenses,
    employees,
    addAccount,
    deleteAccount,
    addExpense,
    updateExpense,
    deleteExpense,
    isAdmin,
    transferMoney,
    settings,
    hasPermission,
  } = useApp();
  const feedback = useActionFeedback();
  const { language: lang, bi, formatNum, formatMoney, paymentLabel, statusLabel } = useTranslation();

  const canCreateAccount =
    isAdmin || hasPermission('cash_management', 'create') || hasPermission('bank_management', 'create');
  const canDeleteAccount =
    isAdmin || hasPermission('cash_management', 'delete') || hasPermission('bank_management', 'delete');
  const canTransfer = isAdmin || hasPermission('accounts_transactions', 'create');
  const canCreateExpense = isAdmin || hasPermission('expense_management', 'create');
  const canEditExpense = isAdmin || hasPermission('expense_management', 'edit');
  const canDeleteExpense = isAdmin || hasPermission('expense_management', 'delete');

  // Modals
  const [isExpenseModalOpen, setIsExpenseModalOpen] = useState(propIsExpenseModalOpen || false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [isTransferModalOpen, setIsTransferModalOpen] = useState(false);
  const [isAddAccountModalOpen, setIsAddAccountModalOpen] = useState(false);
  const [expenseToDelete, setExpenseToDelete] = useState<Expense | null>(null);
  const [isDeletingExpense, setIsDeletingExpense] = useState(false);
  const [accountToDelete, setAccountToDelete] = useState<{ id: string; name: string } | null>(null);

  // New Account Form
  const [newAccName, setNewAccName] = useState('');
  const [newAccType, setNewAccType] = useState<'cash' | 'bank' | 'mobile_bank'>('cash');
  const [newAccNumber, setNewAccNumber] = useState('');
  const [newAccBalance, setNewAccBalance] = useState<number | ''>(0);
  const [isSavingAccount, setIsSavingAccount] = useState(false);

  // Expense Entry / Edit Form
  const [expCategory, setExpCategory] = useState<string>('Shop Rent');
  const [expMonth, setExpMonth] = useState<string>(getCurrentYearMonth());
  const [expPaymentDate, setExpPaymentDate] = useState<string>(getTodayDateInput());
  const [expPaymentStatus, setExpPaymentStatus] = useState<ExpensePaymentStatus>('paid');
  const [expEmployeeId, setExpEmployeeId] = useState<string>('');
  const [expStaffName, setExpStaffName] = useState<string>('');
  const [expAmount, setExpAmount] = useState<number | ''>('');
  const [expAccountId, setExpAccountId] = useState(accounts[0]?.id || '');
  const [expMethod, setExpMethod] = useState<PaymentMethod>('cash');
  const [expPaidTo, setExpPaidTo] = useState('');
  const [expNote, setExpNote] = useState('');
  const [confirmDuplicateSave, setConfirmDuplicateSave] = useState(false);

  // Expense Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [filterCategory, setFilterCategory] = useState('all');
  const [filterMonth, setFilterMonth] = useState('');
  const [filterPaymentDate, setFilterPaymentDate] = useState('');
  const [filterStaffName, setFilterStaffName] = useState('all');
  const [filterStatus, setFilterStatus] = useState<'all' | 'paid' | 'unpaid'>('all');
  const [showMonthlyBreakdown, setShowMonthlyBreakdown] = useState(true);

  // Transfer Form
  const [fromAccId, setFromAccId] = useState(accounts[0]?.id || '');
  const [toAccId, setToAccId] = useState(accounts[1]?.id || accounts[0]?.id || '');
  const [tfAmount, setTfAmount] = useState<number | ''>('');
  const [tfNote, setTfNote] = useState('');
  const [isSavingExpense, setIsSavingExpense] = useState(false);
  const [isTransferring, setIsTransferring] = useState(false);

  const resetExpenseFormForCreate = () => {
    setEditingExpense(null);
    setExpCategory('Shop Rent');
    setExpMonth(getCurrentYearMonth());
    setExpPaymentDate(getTodayDateInput());
    setExpPaymentStatus('paid');
    setExpEmployeeId('');
    setExpStaffName('');
    setExpAmount('');
    setExpMethod('cash');
    setExpAccountId(accounts[0]?.id || '');
    setExpPaidTo('');
    setExpNote('');
    setConfirmDuplicateSave(false);
  };

  useEffect(() => {
    if (propIsExpenseModalOpen === true) {
      resetExpenseFormForCreate();
      setIsExpenseModalOpen(true);
    } else if (propIsExpenseModalOpen === false) {
      setIsExpenseModalOpen(false);
    }
  }, [propIsExpenseModalOpen]);

  const closeExpenseModal = () => {
    setIsExpenseModalOpen(false);
    setEditingExpense(null);
    setConfirmDuplicateSave(false);
    if (propOnCloseExpenseModal) propOnCloseExpenseModal();
  };

  useEffect(() => {
    if ((!expAccountId || !accounts.some(a => a.id === expAccountId)) && accounts.length > 0) {
      setExpAccountId(accounts[0].id);
    }
    if ((!fromAccId || !accounts.some(a => a.id === fromAccId)) && accounts.length > 0) {
      setFromAccId(accounts[0].id);
    }
    if ((!toAccId || !accounts.some(a => a.id === toAccId)) && accounts.length > 0) {
      setToAccId(accounts[1]?.id || accounts[0].id);
    }
  }, [accounts, expAccountId, fromAccId, toAccId]);

  const openAddExpenseModal = () => {
    resetExpenseFormForCreate();
    setIsExpenseModalOpen(true);
  };

  const openEditExpenseModal = (exp: Expense, forceStatus?: ExpensePaymentStatus) => {
    const resolvedStatus = forceStatus || getEffectivePaymentStatus(exp);
    const resolvedPaymentDate =
      getEffectivePaymentDate(exp) || (resolvedStatus === 'paid' ? getTodayDateInput() : '');
    const resolvedStaff = getExpenseStaffDisplay(exp, employees);

    setEditingExpense(exp);
    setExpCategory(exp.category);
    setExpMonth(getEffectiveExpenseMonth(exp));
    setExpPaymentDate(resolvedPaymentDate);
    setExpPaymentStatus(resolvedStatus);
    setExpEmployeeId(exp.employeeId || '');
    setExpStaffName(resolvedStaff);
    setExpAmount(exp.amount);
    setExpMethod(exp.paymentMethod || 'cash');
    setExpAccountId(exp.accountId || accounts[0]?.id || '');
    setExpPaidTo(exp.paidTo || '');
    setExpNote(exp.note || '');
    setConfirmDuplicateSave(false);
    setIsExpenseModalOpen(true);
  };

  // All available categories (preserves legacy categories present in data)
  const categoryOptions = useMemo(() => {
    const set = new Set<string>(EXPENSE_CATEGORIES);
    expenses.forEach(e => {
      if (e.category?.trim()) set.add(e.category.trim());
    });
    return Array.from(set);
  }, [expenses]);

  // Distinct expense months & staff names for quick filtering
  const availableExpenseMonths = useMemo(() => {
    const set = new Set<string>();
    expenses.forEach(e => set.add(getEffectiveExpenseMonth(e)));
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [expenses]);

  const availableStaffNames = useMemo(() => {
    const set = new Set<string>();
    employees.forEach(emp => {
      if (emp.name?.trim()) set.add(emp.name.trim());
    });
    expenses.forEach(exp => {
      const staff = getExpenseStaffDisplay(exp, employees);
      if (staff) set.add(staff);
    });
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [employees, expenses]);

  // Filtered expense records
  const filteredExpenses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const monthFilterNorm = parseYearMonth(filterMonth);

    return expenses.filter(exp => {
      const effMonth = getEffectiveExpenseMonth(exp);
      const effDate = getEffectivePaymentDate(exp);
      const effStatus = getEffectivePaymentStatus(exp);
      const effStaff = getExpenseStaffDisplay(exp, employees);

      if (filterCategory !== 'all' && exp.category !== filterCategory) return false;
      if (monthFilterNorm && effMonth !== monthFilterNorm) return false;
      if (filterPaymentDate && effDate !== filterPaymentDate) return false;
      if (filterStatus !== 'all' && effStatus !== filterStatus) return false;
      if (filterStaffName !== 'all' && effStaff.toLowerCase() !== filterStaffName.toLowerCase()) return false;

      if (q) {
        const accName = accounts.find(a => a.id === exp.accountId)?.name || '';
        const haystack = [
          exp.category,
          translateExpenseCategoryLabel(exp.category, lang),
          effMonth,
          formatExpenseMonthLabel(effMonth, false, lang),
          effDate,
          effStaff,
          exp.paidTo || '',
          exp.note || '',
          effStatus,
          accName,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }

      return true;
    });
  }, [
    expenses,
    employees,
    accounts,
    searchQuery,
    filterCategory,
    filterMonth,
    filterPaymentDate,
    filterStaffName,
    filterStatus,
    lang,
  ]);

  const paidFilteredTotal = useMemo(
    () =>
      filteredExpenses
        .filter(e => getEffectivePaymentStatus(e) === 'paid')
        .reduce((sum, e) => sum + e.amount, 0),
    [filteredExpenses]
  );

  const unpaidFilteredTotal = useMemo(
    () =>
      filteredExpenses
        .filter(e => getEffectivePaymentStatus(e) === 'unpaid')
        .reduce((sum, e) => sum + e.amount, 0),
    [filteredExpenses]
  );

  const totalFilteredExpenses = paidFilteredTotal + unpaidFilteredTotal;

  // Month-wise expense summary across all (or category/staff-filtered) expenses
  const monthlyExpenseSummary = useMemo(() => buildMonthlyExpenseReport(filteredExpenses, lang), [filteredExpenses, lang]);

  // Duplicate check for current Expense Form inputs
  const duplicateWarning = useMemo(() => {
    if (!isExpenseModalOpen) return null;
    const normalizedMonth = parseYearMonth(expMonth);
    if (!normalizedMonth) return null;
    return findDuplicateExpenses(
      {
        category: expCategory,
        expenseMonth: normalizedMonth,
        employeeId: expCategory === 'Staff Salary' ? expEmployeeId : undefined,
        staffName: expCategory === 'Staff Salary' ? expStaffName : undefined,
        paidTo: expPaidTo,
      },
      expenses,
      employees,
      editingExpense?.id,
      lang
    );
  }, [
    isExpenseModalOpen,
    expCategory,
    expMonth,
    expEmployeeId,
    expStaffName,
    expPaidTo,
    expenses,
    employees,
    editingExpense,
    lang,
  ]);

  useEffect(() => {
    setConfirmDuplicateSave(false);
  }, [expCategory, expMonth, expEmployeeId, expStaffName, expPaidTo, editingExpense?.id]);

  const hasActiveFilters = Boolean(
    searchQuery.trim() ||
      filterCategory !== 'all' ||
      filterMonth ||
      filterPaymentDate ||
      filterStaffName !== 'all' ||
      filterStatus !== 'all'
  );

  const clearFilters = () => {
    setSearchQuery('');
    setFilterCategory('all');
    setFilterMonth('');
    setFilterPaymentDate('');
    setFilterStaffName('all');
    setFilterStatus('all');
  };

  const handleSelectStaffMember = (empId: string) => {
    setExpEmployeeId(empId);
    const emp = employees.find(e => e.id === empId);
    if (emp) {
      setExpStaffName(emp.name);
      setExpPaidTo(`${emp.name}${emp.position ? ` (${emp.position})` : ''}`);
      if (!editingExpense && (!expAmount || employees.some(other => other.salary === expAmount))) {
        if (emp.salary > 0) setExpAmount(emp.salary);
      }
      if (!expNote.trim() || expNote.startsWith('Salary payment for ')) {
        const ym = parseYearMonth(expMonth) || getCurrentYearMonth();
        setExpNote(`Salary payment for ${ym}`);
      }
    } else if (!empId) {
      setExpStaffName('');
    }
  };

  const handleSubmitExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSavingExpense) return;
    if (!expAmount || Number(expAmount) <= 0) {
      feedback.showWarning(
        bi('Invalid Amount', 'অবৈধ পরিমাণ'),
        bi('Please enter a valid expense amount greater than 0.', 'অনুগ্রহ করে ০-এর বেশি একটি বৈধ খরচের পরিমাণ লিখুন।')
      );
      return;
    }

    const normalizedMonth = parseYearMonth(expMonth);
    if (!normalizedMonth || !isValidYearMonth(normalizedMonth)) {
      feedback.showWarning(
        bi('Invalid Billing Month', 'অবৈধ বিলিং মাস'),
        bi('Please enter a valid Expense / Billing Month in YYYY-MM format (e.g., 2026-11).', 'অনুগ্রহ করে YYYY-MM ফরম্যাটে একটি বৈধ খরচের মাস লিখুন (যেমন: 2026-11)।')
      );
      return;
    }

    if (expPaymentStatus === 'paid' && !expPaymentDate) {
      feedback.showWarning(
        bi('Payment Date Required', 'পরিশোধের তারিখ প্রয়োজন'),
        bi('Please select a Payment Date for a Paid expense.', 'পরিশোধিত খরচের জন্য অনুগ্রহ করে পরিশোধের তারিখ নির্বাচন করুন।')
      );
      return;
    }

    if (expPaymentStatus === 'paid' && !expAccountId && accounts.length === 0) {
      feedback.showWarning(
        bi('Account Required', 'অ্যাকাউন্ট প্রয়োজন'),
        bi('Please add a Cash or Bank account first before recording a Paid expense.', 'পরিশোধিত খরচ রেকর্ড করার আগে অনুগ্রহ করে একটি ক্যাশ বা ব্যাংক অ্যাকাউন্ট যোগ করুন।')
      );
      return;
    }

    if (duplicateWarning && !confirmDuplicateSave) {
      feedback.showWarning(
        bi('Duplicate Entry Detected', 'ডুপ্লিকেট এন্ট্রি শনাক্ত হয়েছে'),
        bi('Review the duplicate warning and check the confirmation box to proceed.', 'ডুপ্লিকেট সতর্কতা পর্যালোচনা করুন এবং এগিয়ে যেতে নিশ্চিতকরণ বাক্সে টিক দিন।')
      );
      return;
    }

    const isSalary = expCategory === 'Staff Salary';
    const resolvedStaffName = isSalary ? expStaffName.trim() || expPaidTo.trim() || '' : '';
    const resolvedEmployeeId = isSalary && expEmployeeId ? expEmployeeId : '';
    const catLabel = translateExpenseCategoryLabel(expCategory, lang);

    setIsSavingExpense(true);
    const toastId = editingExpense ? `expense_update_${editingExpense.id}` : 'expense_create';
    feedback.showLoading(
      editingExpense ? bi('Updating expense...', 'খরচ আপডেট হচ্ছে...') : bi('Recording expense...', 'খরচ সংরক্ষণ হচ্ছে...'),
      `${catLabel} · ${formatMoney(Number(expAmount))}`,
      toastId
    );
    try {
      const payload = {
        category: expCategory,
        amount: Number(expAmount),
        paymentMethod: expMethod,
        accountId: expAccountId || accounts[0]?.id || '',
        expenseMonth: normalizedMonth,
        paymentDate: expPaymentDate || undefined,
        paymentStatus: expPaymentStatus,
        employeeId: resolvedEmployeeId || undefined,
        staffName: resolvedStaffName || undefined,
        paidTo: expPaidTo.trim() || resolvedStaffName || undefined,
        note: expNote.trim() || undefined,
      };

      if (editingExpense) {
        await updateExpense(editingExpense.id, {
          ...payload,
          employeeId: resolvedEmployeeId,
          staffName: resolvedStaffName,
        });
        feedback.showSuccess(
          bi('Expense Updated', 'খরচ আপডেট হয়েছে'),
          `${catLabel} ${bi('updated cleanly.', 'সফলভাবে আপডেট হয়েছে।')}`,
          toastId
        );
      } else {
        await addExpense(payload);
        feedback.showSuccess(
          bi('Expense Recorded!', 'খরচ সংরক্ষিত হয়েছে!'),
          `${catLabel} ${bi('saved cleanly.', 'সফলভাবে সংরক্ষিত হয়েছে।')}`,
          toastId
        );
      }

      closeExpenseModal();
      resetExpenseFormForCreate();
    } catch (err: any) {
      feedback.showError(
        bi('Expense save failed', 'খরচ সংরক্ষণ ব্যর্থ হয়েছে'),
        err?.message || bi('Database error', 'ডাটাবেস ত্রুটি'),
        { id: toastId }
      );
    } finally {
      setIsSavingExpense(false);
    }
  };

  const handleExportExpensesCSV = () => {
    if (filteredExpenses.length === 0) {
      feedback.showWarning(
        bi('Nothing to export', 'রপ্তানি করার কিছু নেই'),
        bi('No expenses match the active filter.', 'নির্বাচিত ফিল্টারে কোনো খরচ পাওয়া যায়নি।')
      );
      return;
    }
    const rows = [
      [
        bi('Expense Month', 'খরচের মাস'),
        bi('Billing Month Label', 'মাসের বিবরণ'),
        bi('Payment Date', 'পরিশোধের তারিখ'),
        bi('Category', 'খাত'),
        bi('Staff Member', 'কর্মী'),
        bi('Paid To', 'প্রাপক'),
        bi('Status', 'অবস্থা'),
        bi('Method', 'পদ্ধতি'),
        bi('Account', 'অ্যাকাউন্ট'),
        bi('Amount (BDT)', 'পরিমাণ (টাকা)'),
        bi('Note', 'নোট'),
      ],
      ...filteredExpenses.map(exp => {
        const effMonth = getEffectiveExpenseMonth(exp);
        const effDate = getEffectivePaymentDate(exp);
        const effStatus = getEffectivePaymentStatus(exp);
        const effStaff = getExpenseStaffDisplay(exp, employees);
        const acc = accounts.find(a => a.id === exp.accountId);
        return [
          effMonth,
          formatExpenseMonthLabel(effMonth, false, lang),
          effDate || bi('Pending', 'বকেয়া'),
          translateExpenseCategoryLabel(exp.category, lang),
          effStaff || '—',
          exp.paidTo || '—',
          statusLabel(effStatus),
          paymentLabel(exp.paymentMethod),
          acc?.name || paymentLabel(exp.paymentMethod),
          exp.amount,
          exp.note || '',
        ];
      }),
    ];
    exportToCSV(`expenses-${filterMonth || 'all'}-${Date.now()}`, rows);
    feedback.showSuccess(
      bi('CSV Exported', 'CSV রপ্তানি সম্পন্ন'),
      bi(`Exported ${filteredExpenses.length} expense record(s).`, `${formatNum(filteredExpenses.length)}টি খরচের রেকর্ড রপ্তানি করা হয়েছে।`)
    );
  };

  const handleSubmitTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isTransferring) return;
    if (!tfAmount || Number(tfAmount) <= 0 || !fromAccId || !toAccId || fromAccId === toAccId) {
      feedback.showWarning(
        bi('Invalid Transfer', 'অবৈধ ট্রান্সফার'),
        bi('Please choose two different accounts and an amount greater than 0.', 'অনুগ্রহ করে দুটি ভিন্ন অ্যাকাউন্ট এবং ০-এর বেশি পরিমাণ নির্বাচন করুন।')
      );
      return;
    }

    const fromAcc = accounts.find(a => a.id === fromAccId);
    if (fromAcc && fromAcc.balance < Number(tfAmount)) {
      feedback.showWarning(
        bi('Insufficient Balance', 'অপর্যাপ্ত ব্যালেন্স'),
        `${bi('Insufficient balance in', 'পর্যাপ্ত ব্যালেন্স নেই:')} ${fromAcc.name}`
      );
      return;
    }

    setIsTransferring(true);
    const toastId = 'account_transfer';
    feedback.showLoading(
      bi('Transferring funds...', 'তহবিল স্থানান্তর হচ্ছে...'),
      `${bi('Transferring', 'স্থানান্তর')} ${formatMoney(Number(tfAmount))}`,
      toastId
    );
    try {
      await transferMoney(fromAccId, toAccId, Number(tfAmount), tfNote);
      setIsTransferModalOpen(false);
      setTfAmount('');
      setTfNote('');
      feedback.showSuccess(
        bi('Transfer Complete', 'স্থানান্তর সম্পন্ন হয়েছে'),
        bi('Account balances updated cleanly.', 'অ্যাকাউন্টের ব্যালেন্স সফলভাবে হালনাগাদ হয়েছে।'),
        toastId
      );
    } catch (err: any) {
      feedback.showError(
        bi('Transfer failed', 'স্থানান্তর ব্যর্থ হয়েছে'),
        err?.message || bi('Database error', 'ডাটাবেস ত্রুটি'),
        { id: toastId }
      );
    } finally {
      setIsTransferring(false);
    }
  };

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAccName.trim()) {
      feedback.showWarning(
        bi('Account Name Required', 'অ্যাকাউন্টের নাম প্রয়োজন'),
        bi('Please enter an account name.', 'অনুগ্রহ করে অ্যাকাউন্টের নাম লিখুন।')
      );
      return;
    }
    setIsSavingAccount(true);
    const toastId = 'account_create';
    feedback.showLoading(bi('Creating account...', 'অ্যাকাউন্ট তৈরি হচ্ছে...'), newAccName.trim(), toastId);
    try {
      await addAccount({
        name: newAccName.trim(),
        accountType: newAccType,
        accountNumber: newAccNumber.trim() || undefined,
        balance: Number(newAccBalance) || 0,
      });
      setIsAddAccountModalOpen(false);
      feedback.showSuccess(
        bi('Account Created!', 'অ্যাকাউন্ট তৈরি হয়েছে!'),
        `${newAccName.trim()} ${bi('added cleanly.', 'সফলভাবে যোগ করা হয়েছে।')}`,
        toastId
      );
      setNewAccName('');
      setNewAccNumber('');
      setNewAccBalance(0);
    } catch (err: any) {
      feedback.showError(
        bi('Failed to add account', 'অ্যাকাউন্ট যোগ করতে ব্যর্থ হয়েছে'),
        err?.message || bi('Database error', 'ডাটাবেস ত্রুটি'),
        { id: toastId }
      );
    } finally {
      setIsSavingAccount(false);
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        moduleId="accounts"
        breadcrumbs={[
          { label: bi('Finance', 'আর্থিক') },
          { label: bi('Accounts & Expenses', 'অ্যাকাউন্ট ও খরচ') },
        ]}
        title={bi('Cash & Bank Accounts & Expenses', 'ক্যাশ ও ব্যাংক অ্যাকাউন্ট এবং খরচ')}
        subtitle={bi(
          'Manage cash drawer, mobile banking, bank balances & monthly operating expenses',
          'ক্যাশ ড্রয়ার, মোবাইল ব্যাংকিং, ব্যাংক ব্যালেন্স ও মাসিক পরিচালন খরচ পরিচালনা করুন'
        )}
        actions={
          <>
            {canCreateAccount && (
              <ActionButton
                variant="primary"
                size="sm"
                onClick={() => setIsAddAccountModalOpen(true)}
                icon={<Plus className="w-4 h-4" />}
              >
                {bi('Add Account', 'নতুন অ্যাকাউন্ট')}
              </ActionButton>
            )}
            {canTransfer && (
              <ActionButton
                variant="outline"
                size="sm"
                onClick={() => setIsTransferModalOpen(true)}
                disabled={accounts.length < 2}
                icon={<ArrowDownUp className="w-4 h-4" />}
              >
                {bi('Transfer Money', 'টাকা স্থানান্তর')}
              </ActionButton>
            )}
            {canCreateExpense && (
              <ActionButton
                variant="danger"
                size="sm"
                onClick={openAddExpenseModal}
                icon={<Plus className="w-4 h-4" />}
              >
                {bi('Add Expense', 'নতুন খরচ যোগ')}
              </ActionButton>
            )}
          </>
        }
      />

      {/* Account Cards Grid or Empty State */}
      {accounts.length === 0 ? (
        <div className="bg-white rounded-2xl border-2 border-dashed border-slate-200 p-8 text-center space-y-3">
          <div className="flex justify-center">
            <Module2DIcon moduleId="accounts" size="empty" />
          </div>
          <div>
            <h3 className="font-bold text-slate-900 text-sm">{bi('No Accounts Configured', 'কোনো অ্যাকাউন্ট সেট করা হয়নি')}</h3>
            <p className="text-xs text-slate-500 max-w-sm mx-auto mt-0.5">
              {bi(
                'Add your store cash drawer, bank account, or mobile banking (bKash/Nagad) accounts to start recording balances.',
                'ব্যালেন্স হিসাব শুরু করতে আপনার দোকানের ক্যাশ ড্রয়ার, ব্যাংক অ্যাকাউন্ট বা মোবাইল ব্যাংকিং (বিকাশ/নগদ) অ্যাকাউন্ট যোগ করুন।'
              )}
            </p>
          </div>
          {canCreateAccount && (
            <button
              onClick={() => setIsAddAccountModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl shadow-sm transition-all cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>{bi('Configure First Account', 'প্রথম অ্যাকাউন্ট যুক্ত করুন')}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 min-[1200px]:grid-cols-4 gap-3">
          {accounts.map(acc => (
            <div key={acc.id} className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs flex flex-col justify-between">
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700 truncate">{acc.name}</span>
                  <div className="flex items-center gap-1">
                    {acc.accountType === 'cash' ? (
                      <Wallet className="w-4 h-4 text-emerald-600" />
                    ) : acc.accountType === 'mobile_bank' ? (
                      <Smartphone className="w-4 h-4 text-pink-600" />
                    ) : (
                      <Building className="w-4 h-4 text-blue-600" />
                    )}
                    {canDeleteAccount && acc.balance === 0 && (
                      <button
                        onClick={() => setAccountToDelete({ id: acc.id, name: acc.name })}
                        className="p-1 text-slate-400 hover:text-rose-600 active:scale-95 rounded transition-all cursor-pointer"
                        title={bi('Delete empty account', 'শূন্য অ্যাকাউন্ট মুছুন')}
                        aria-label={`${bi('Delete account', 'অ্যাকাউন্ট মুছুন')} ${acc.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <div className="mt-2 text-xl font-bold font-mono-num text-slate-900">
                  {formatCurrency(acc.balance, lang)}
                </div>
              </div>
              <div className="mt-2 pt-2 border-t border-slate-100 text-[11px] text-slate-500 font-mono truncate">
                {acc.accountNumber || (acc.accountType === 'cash' ? bi('Cash in Drawer', 'ক্যাশ ড্রয়ার') : bi('No Account #', 'অ্যাকাউন্ট নম্বর নেই'))}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Month-wise Expense Summary Strip */}
      {monthlyExpenseSummary.length > 0 && (
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-[#243B70]" />
              <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wide">
                {bi('Month-wise Expense Overview', 'মাসভিত্তিক খরচের সারসংক্ষেপ')}
              </h3>
              <span className="text-[11px] text-slate-500">
                {bi('(Click a month card to filter records)', '(ফিল্টার করতে মাসের কার্ডে ক্লিক করুন)')}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowMonthlyBreakdown(v => !v)}
              className="text-[11px] font-semibold text-[#243B70] hover:underline cursor-pointer"
            >
              {showMonthlyBreakdown ? bi('Hide Summary', 'সারাংশ লুকান') : bi('Show Summary', 'সারাংশ দেখান')}
            </button>
          </div>

          {showMonthlyBreakdown && (
            <div className="grid grid-cols-1 sm:grid-cols-2 min-[1200px]:grid-cols-4 gap-2.5">
              {monthlyExpenseSummary.slice(0, 8).map(m => {
                const isSelected = filterMonth === m.month;
                return (
                  <button
                    key={m.month}
                    type="button"
                    onClick={() => setFilterMonth(isSelected ? '' : m.month)}
                    className={`text-left p-3 rounded-xl border transition-all cursor-pointer ${
                      isSelected
                        ? 'border-[#101B3F] bg-[#101B3F]/5 ring-1 ring-[#101B3F]'
                        : 'border-slate-200 bg-slate-50/70 hover:bg-slate-100/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900">{m.label}</span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600">
                        {m.month}
                      </span>
                    </div>
                    <div className="mt-1.5 text-sm font-bold font-mono-num text-rose-700">
                      {formatCurrency(m.total, lang)}
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[10px] text-slate-600">
                      <span className="text-emerald-700 font-semibold">
                        {bi('Paid:', 'পরিশোধ:')} {formatCurrency(m.paidTotal, lang)}
                      </span>
                      {m.unpaidTotal > 0 ? (
                        <span className="text-amber-700 font-semibold">
                          {bi('Unpaid:', 'অপরিশোধিত:')} {formatCurrency(m.unpaidTotal, lang)}
                        </span>
                      ) : (
                        <span>{formatNum(m.count)} {bi('entries', 'টি এন্ট্রি')}</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Expense Management Table & Filters */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="p-4 border-b border-slate-200 space-y-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <TrendingDown className="w-4 h-4 text-rose-600" />
              <h3 className="text-sm font-semibold text-slate-900">
                {bi('Expense Records', 'খরচের রেকর্ডসমূহ')}
              </h3>
              <span className="text-[11px] font-mono text-slate-500">
                ({formatNum(filteredExpenses.length)} {bi('of', '/')} {formatNum(expenses.length)})
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-semibold font-mono-num">
                {bi('Paid:', 'পরিশোধিত:')} {formatCurrency(paidFilteredTotal, lang)}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 font-semibold font-mono-num">
                {bi('Unpaid:', 'অপরিশোধিত:')} {formatCurrency(unpaidFilteredTotal, lang)}
              </span>
              <span className="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 font-bold font-mono-num">
                {bi('Total:', 'মোট:')} {formatCurrency(totalFilteredExpenses, lang)}
              </span>
              <button
                type="button"
                onClick={handleExportExpensesCSV}
                disabled={filteredExpenses.length === 0}
                className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-200 text-slate-700 font-semibold disabled:opacity-50 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            </div>
          </div>

          {/* Search & Multi-Field Filter Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-2 min-[1200px]:grid-cols-6 gap-2 text-xs">
            <div className="relative min-[1200px]:col-span-2">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder={bi('Search category, month (YYYY-MM), staff, note...', 'খাত, মাস (YYYY-MM), কর্মী, নোট খুঁজুন...')}
                className="w-full pl-8 pr-2.5 py-1.5 border border-slate-200 rounded-lg bg-slate-50 focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#243B70]/20"
              />
            </div>

            <div>
              <select
                aria-label={bi('Filter by Expense Category', 'খরচের খাত অনুযায়ী ফিল্টার')}
                value={filterCategory}
                onChange={e => setFilterCategory(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">{bi('All Categories', 'সকল খাত')}</option>
                {categoryOptions.map(cat => (
                  <option key={cat} value={cat}>
                    {translateExpenseCategoryLabel(cat, lang)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <input
                type="month"
                aria-label={bi('Filter by Expense Month', 'খরচের মাস অনুযায়ী ফিল্টার')}
                value={filterMonth}
                onChange={e => setFilterMonth(e.target.value)}
                title={bi('Filter by Expense Month (YYYY-MM)', 'খরচের মাস (YYYY-MM) অনুযায়ী ফিল্টার')}
                list="expense-month-datalist"
                className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white font-mono"
              />
              <datalist id="expense-month-datalist">
                {availableExpenseMonths.map(ym => (
                  <option key={ym} value={ym}>
                    {formatExpenseMonthLabel(ym, false, lang)}
                  </option>
                ))}
              </datalist>
            </div>

            <div>
              <input
                type="date"
                aria-label={bi('Filter by Payment Date', 'পরিশোধের তারিখ অনুযায়ী ফিল্টার')}
                value={filterPaymentDate}
                onChange={e => setFilterPaymentDate(e.target.value)}
                title={bi('Filter by Payment Date', 'পরিশোধের তারিখ অনুযায়ী ফিল্টার')}
                className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white font-mono"
              />
            </div>

            <div className="flex gap-1.5">
              <select
                aria-label={bi('Filter by Staff Name', 'কর্মীর নাম অনুযায়ী ফিল্টার')}
                value={filterStaffName}
                onChange={e => setFilterStaffName(e.target.value)}
                className="flex-1 min-w-0 px-2 py-1.5 border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">{bi('All Staff', 'সকল কর্মী')}</option>
                {availableStaffNames.map(staff => (
                  <option key={staff} value={staff}>
                    {staff}
                  </option>
                ))}
              </select>

              <select
                aria-label={bi('Filter by Payment Status', 'পরিশোধের অবস্থা অনুযায়ী ফিল্টার')}
                value={filterStatus}
                onChange={e => setFilterStatus(e.target.value as 'all' | 'paid' | 'unpaid')}
                className="w-24 px-2 py-1.5 border border-slate-200 rounded-lg bg-white"
              >
                <option value="all">{bi('All Status', 'সব অবস্থা')}</option>
                <option value="paid">{statusLabel('paid')}</option>
                <option value="unpaid">{statusLabel('unpaid')}</option>
              </select>
            </div>
          </div>

          {hasActiveFilters && (
            <div className="flex items-center justify-between text-[11px] text-slate-600 bg-slate-50 px-3 py-1.5 rounded-lg border border-slate-200">
              <span>
                {bi('Active filters applied', 'সক্রিয় ফিল্টার প্রয়োগ করা হয়েছে')}
                {filterMonth ? ` · ${bi('Expense Month:', 'খরচের মাস:')} ${formatExpenseMonthLabel(filterMonth, false, lang)} (${filterMonth})` : ''}
                {filterPaymentDate ? ` · ${bi('Payment Date:', 'পরিশোধের তারিখ:')} ${formatDate(filterPaymentDate, lang)}` : ''}
                {filterStaffName !== 'all' ? ` · ${bi('Staff:', 'কর্মী:')} ${filterStaffName}` : ''}
              </span>
              <button
                type="button"
                onClick={clearFilters}
                className="inline-flex items-center gap-1 font-semibold text-rose-600 hover:underline cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>{bi('Reset Filters', 'ফিল্টার রিসেট')}</span>
              </button>
            </div>
          )}
        </div>

        {/* Mobile Card View (<768px) */}
        <div className="md:hidden divide-y divide-slate-100">
          {filteredExpenses.map(exp => {
            const acc = accounts.find(a => a.id === exp.accountId);
            const effMonth = getEffectiveExpenseMonth(exp);
            const effPaymentDate = getEffectivePaymentDate(exp);
            const effStatus = getEffectivePaymentStatus(exp);
            const staffDisplay = getExpenseStaffDisplay(exp, employees);

            return (
              <div key={exp.id} className="p-3.5 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 truncate">{translateExpenseCategoryLabel(exp.category, lang)}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {formatExpenseMonthLabel(effMonth, true, lang)} ({effMonth})
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {effPaymentDate ? formatDate(effPaymentDate, lang) : bi('Pending Payment', 'পরিশোধ বাকি')} ·{' '}
                      {effStatus === 'unpaid'
                        ? acc?.name
                          ? `${acc.name} (${bi('Pending', 'অপেক্ষমাণ')})`
                          : bi('Unpaid / Payable', 'অপরিশোধিত / প্রদেয়')
                        : acc?.name || paymentLabel(exp.paymentMethod)}
                    </div>
                  </div>
                  <div className="text-right shrink-0 space-y-1">
                    <div className="font-mono-num font-bold text-rose-700 text-sm">
                      {formatCurrency(exp.amount, lang)}
                    </div>
                    {effStatus === 'paid' ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold text-[10px]">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>{statusLabel('paid')}</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-300 font-semibold text-[10px]">
                        <Clock className="w-3 h-3" />
                        <span>{statusLabel('unpaid')}</span>
                      </span>
                    )}
                  </div>
                </div>

                {(staffDisplay || exp.paidTo || exp.note) && (
                  <div className="text-[11px] text-slate-600 bg-slate-50 rounded-lg px-2.5 py-2 border border-slate-100 space-y-0.5">
                    {(staffDisplay || exp.paidTo) && (
                      <div className="font-medium text-slate-800">
                        {bi('Paid To:', 'প্রাপক:')} {staffDisplay || exp.paidTo}
                      </div>
                    )}
                    {exp.note && <div className="text-slate-500 truncate">{exp.note}</div>}
                  </div>
                )}

                {(canEditExpense || canDeleteExpense) && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {canEditExpense && effStatus === 'unpaid' && (
                      <button
                        type="button"
                        onClick={() => openEditExpenseModal(exp, 'paid')}
                        className="flex-1 min-h-[38px] px-2.5 py-1.5 text-[11px] font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg cursor-pointer"
                      >
                        {bi('Mark Paid', 'পরিশোধিত করুন')}
                      </button>
                    )}
                    {canEditExpense && (
                      <button
                        type="button"
                        onClick={() => openEditExpenseModal(exp)}
                        className="flex-1 min-h-[38px] flex items-center justify-center gap-1 px-2.5 py-1.5 text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg font-medium cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        <span>{bi('Edit', 'সম্পাদনা')}</span>
                      </button>
                    )}
                    {canDeleteExpense && (
                      <button
                        type="button"
                        onClick={() => setExpenseToDelete(exp)}
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center text-rose-500 hover:text-rose-700 hover:bg-rose-50 border border-rose-100 rounded-lg cursor-pointer"
                        title={bi('Delete Expense', 'খরচ মুছুন')}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {filteredExpenses.length === 0 && (
            <div className="py-12 text-center text-slate-400 text-xs">
              {hasActiveFilters
                ? bi('No expense records match the selected filters.', 'নির্বাচিত ফিল্টারে কোনো খরচের রেকর্ড পাওয়া যায়নি।')
                : bi('No expenses recorded.', 'কোনো খরচ রেকর্ড করা হয়নি।')}
            </div>
          )}
        </div>

        {/* Desktop & Tablet Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-semibold">{bi('Expense Month', 'খরচের মাস')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Payment Date', 'পরিশোধের তারিখ')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Category', 'খাত')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Staff / Paid To', 'কর্মী / প্রাপক')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Status', 'অবস্থা')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Account', 'অ্যাকাউন্ট')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Note', 'নোট')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Amount', 'পরিমাণ')}</th>
                {(canEditExpense || canDeleteExpense) && (
                  <th className="px-4 py-3 font-semibold text-right">{bi('Actions', 'অ্যাকশন')}</th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredExpenses.map(exp => {
                const acc = accounts.find(a => a.id === exp.accountId);
                const effMonth = getEffectiveExpenseMonth(exp);
                const effPaymentDate = getEffectivePaymentDate(exp);
                const effStatus = getEffectivePaymentStatus(exp);
                const staffDisplay = getExpenseStaffDisplay(exp, employees);

                return (
                  <tr key={exp.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-4 py-3 whitespace-nowrap">
                      <div className="font-semibold text-slate-900">
                        {formatExpenseMonthLabel(effMonth, true, lang)}
                      </div>
                      <span className="text-[10px] font-mono text-slate-500">{effMonth}</span>
                    </td>
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                      {effPaymentDate ? (
                        formatDate(effPaymentDate, lang)
                      ) : (
                        <span className="text-amber-700 italic text-[11px]">{bi('Pending Payment', 'পরিশোধ বাকি')}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-semibold text-slate-900">
                      {translateExpenseCategoryLabel(exp.category, lang)}
                    </td>
                    <td className="px-4 py-3 text-slate-700">
                      {staffDisplay ? (
                        <div className="space-y-0.5">
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200 font-semibold text-[11px]">
                            <Users className="w-3 h-3" />
                            <span>{staffDisplay}</span>
                          </span>
                          {exp.paidTo && exp.paidTo !== staffDisplay && (
                            <div className="text-[10px] text-slate-500">{exp.paidTo}</div>
                          )}
                        </div>
                      ) : (
                        exp.paidTo || '—'
                      )}
                    </td>
                    <td className="px-4 py-3 whitespace-nowrap">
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
                    <td className="px-4 py-3 text-slate-600">
                      {effStatus === 'unpaid'
                        ? acc?.name
                          ? `${acc.name} (${bi('Pending', 'অপেক্ষমাণ')})`
                          : bi('Unpaid / Payable', 'অপরিশোধিত / প্রদেয়')
                        : acc?.name || paymentLabel(exp.paymentMethod)}
                    </td>
                    <td className="px-4 py-3 text-slate-600 max-w-[200px] truncate" title={exp.note || ''}>
                      {exp.note || '—'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono-num font-bold text-rose-700 text-sm whitespace-nowrap">
                      {formatCurrency(exp.amount, lang)}
                    </td>
                    {(canEditExpense || canDeleteExpense) && (
                      <td className="px-4 py-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1">
                          {canEditExpense && effStatus === 'unpaid' && (
                            <button
                              type="button"
                              onClick={() => openEditExpenseModal(exp, 'paid')}
                              className="px-2 py-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded transition-colors cursor-pointer"
                              title={bi('Mark this expense as Paid', 'এই খরচটি পরিশোধিত হিসেবে চিহ্নিত করুন')}
                            >
                              {bi('Mark Paid', 'পরিশোধিত করুন')}
                            </button>
                          )}
                          {canEditExpense && (
                            <button
                              type="button"
                              onClick={() => openEditExpenseModal(exp)}
                              className="p-1 text-slate-500 hover:text-[#243B70] hover:bg-slate-100 rounded transition-colors cursor-pointer"
                              title={bi('Edit Expense', 'খরচ সম্পাদনা')}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {canDeleteExpense && (
                            <button
                              type="button"
                              onClick={() => setExpenseToDelete(exp)}
                              className="p-1 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded transition-colors cursor-pointer"
                              title={bi('Delete Expense (Authorized Only)', 'খরচ মুছুন (অনুমোদিত মাত্র)')}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}

              {filteredExpenses.length === 0 && (
                <tr>
                  <td colSpan={canEditExpense || canDeleteExpense ? 9 : 8} className="py-12 text-center text-slate-400 text-xs">
                    {hasActiveFilters
                      ? bi('No expense records match the selected filters.', 'নির্বাচিত ফিল্টারে কোনো খরচের রেকর্ড পাওয়া যায়নি।')
                      : bi('No expenses recorded.', 'কোনো খরচ রেকর্ড করা হয়নি।')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Expense Modal */}
      {isExpenseModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <form
            onSubmit={handleSubmitExpense}
            className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-lg max-h-[90dvh] overflow-y-auto p-4 sm:p-5 space-y-4 my-auto"
          >
            <div className="flex items-center justify-between border-b pb-2.5">
              <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                <TrendingDown className="w-4 h-4 text-rose-600" />
                <span>{editingExpense ? bi('Edit Expense Record', 'খরচের রেকর্ড সম্পাদনা') : bi('Add Expense', 'নতুন খরচ যোগ')}</span>
              </h3>
              <button
                type="button"
                onClick={closeExpenseModal}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{bi('Expense Category *', 'খরচের খাত *')}</label>
                  <select
                    aria-label={bi('Category', 'খাত')}
                    value={expCategory}
                    onChange={(e) => {
                      const nextCat = e.target.value;
                      setExpCategory(nextCat);
                      if (nextCat !== 'Staff Salary') {
                        setExpEmployeeId('');
                        setExpStaffName('');
                      }
                    }}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {categoryOptions.map(cat => (
                      <option key={cat} value={cat}>
                        {translateExpenseCategoryLabel(cat, lang)}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    {expCategory === 'Staff Salary'
                      ? bi('Salary Month (YYYY-MM) *', 'বেতনের মাস (YYYY-MM) *')
                      : bi('Expense / Billing Month (YYYY-MM) *', 'খরচের / বিলিং মাস (YYYY-MM) *')}
                  </label>
                  <input
                    type="month"
                    required
                    aria-label={bi('Expense Month', 'খরচের মাস')}
                    value={expMonth}
                    onChange={(e) => setExpMonth(e.target.value)}
                    placeholder="YYYY-MM"
                    pattern="\d{4}-(0[1-9]|1[0-2])"
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white font-mono"
                  />
                  {isValidYearMonth(expMonth) && (
                    <span className="text-[10px] text-[#243B70] font-semibold mt-0.5 block">
                      {bi('Billing Period:', 'বিলিং সময়কাল:')} {formatExpenseMonthLabel(expMonth, false, lang)} ({expMonth})
                    </span>
                  )}
                </div>
              </div>

              {/* Staff Member selector for Staff Salary */}
              {expCategory === 'Staff Salary' && (
                <div className="p-3 rounded-xl bg-indigo-50/60 border border-indigo-200 space-y-2">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block font-semibold text-indigo-950 mb-1">
                        {bi('Select Staff Member', 'কর্মী নির্বাচন করুন')}
                      </label>
                      <select
                        aria-label={bi('Select Staff Member', 'কর্মী নির্বাচন করুন')}
                        value={expEmployeeId}
                        onChange={(e) => handleSelectStaffMember(e.target.value)}
                        className="w-full p-2 border border-indigo-200 rounded-lg bg-white"
                      >
                        <option value="">{bi('-- Select Registered Staff --', '-- নিবন্ধিত কর্মী নির্বাচন করুন --')}</option>
                        {employees.map(emp => (
                          <option key={emp.id} value={emp.id}>
                            {emp.name} ({emp.position}) — {formatMoney(emp.salary)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-indigo-950 mb-1">
                        {bi('Staff Name', 'কর্মীর নাম')}
                      </label>
                      <input
                        type="text"
                        value={expStaffName}
                        onChange={(e) => {
                          setExpStaffName(e.target.value);
                          if (!expPaidTo || expPaidTo === expStaffName) {
                            setExpPaidTo(e.target.value);
                          }
                        }}
                        placeholder={bi('Staff full name', 'কর্মীর পুরো নাম')}
                        className="w-full p-2 border border-indigo-200 rounded-lg bg-white"
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* Payment Status + Separate Payment Date */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{bi('Payment Status *', 'পরিশোধের অবস্থা *')}</label>
                  <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-lg border border-slate-200">
                    <button
                      type="button"
                      onClick={() => {
                        setExpPaymentStatus('paid');
                        if (!expPaymentDate) setExpPaymentDate(getTodayDateInput());
                      }}
                      className={`py-1.5 rounded-md font-semibold flex items-center justify-center gap-1 transition-all cursor-pointer ${
                        expPaymentStatus === 'paid'
                          ? 'bg-emerald-600 text-white shadow-xs'
                          : 'text-slate-600 hover:bg-white/60'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{statusLabel('paid')}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setExpPaymentStatus('unpaid');
                      }}
                      className={`py-1.5 rounded-md font-semibold flex items-center justify-center gap-1 transition-all cursor-pointer ${
                        expPaymentStatus === 'unpaid'
                          ? 'bg-amber-600 text-white shadow-xs'
                          : 'text-slate-600 hover:bg-white/60'
                      }`}
                    >
                      <Clock className="w-3.5 h-3.5" />
                      <span>{statusLabel('unpaid')}</span>
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    {expPaymentStatus === 'paid'
                      ? bi('Payment Date *', 'পরিশোধের তারিখ *')
                      : bi('Payment / Due Date (Optional)', 'পরিশোধ / নির্ধারিত তারিখ (ঐচ্ছিক)')}
                  </label>
                  <input
                    type="date"
                    required={expPaymentStatus === 'paid'}
                    aria-label={bi('Payment Date', 'পরিশোধের তারিখ')}
                    value={expPaymentDate}
                    onChange={(e) => setExpPaymentDate(e.target.value)}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">{bi('Amount *', 'পরিমাণ *')}</label>
                <input
                  type="number"
                  required
                  min="1"
                  step="any"
                  value={expAmount}
                  onChange={(e) => setExpAmount(e.target.value === '' ? '' : Number(e.target.value))}
                  placeholder={bi('e.g. 5000', 'যেমন: 5000')}
                  className="w-full p-2 border border-slate-200 rounded-lg font-mono-num font-bold text-base text-rose-700"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{bi('Method', 'পদ্ধতি')}</label>
                  <select
                    aria-label={bi('Method', 'পদ্ধতি')}
                    value={expMethod}
                    onChange={(e) => setExpMethod(e.target.value as PaymentMethod)}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="cash">{paymentLabel('cash')}</option>
                    <option value="bkash">{paymentLabel('bkash')}</option>
                    <option value="bank">{paymentLabel('bank')}</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    {expPaymentStatus === 'paid' ? bi('Paid From Account', 'পরিশোধিত অ্যাকাউন্ট') : bi('Preferred Account', 'পছন্দের অ্যাকাউন্ট')}
                  </label>
                  <select
                    aria-label={bi('Paid From Account', 'পরিশোধিত অ্যাকাউন্ট')}
                    value={expAccountId}
                    onChange={(e) => setExpAccountId(e.target.value)}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {accounts.length === 0 && <option value="">{bi('No Account', 'কোনো অ্যাকাউন্ট নেই')}</option>}
                    {accounts.map(a => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {expPaymentStatus === 'unpaid' && (
                <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2">
                  {bi(
                    'Unpaid expenses are tracked in Monthly Expense Reports as pending bills/salaries without deducting cash or bank balances until marked as Paid.',
                    'অপরিশোধিত খরচসমূহ পরিশোধিত হিসেবে চিহ্নিত না হওয়া পর্যন্ত ক্যাশ বা ব্যাংক ব্যালেন্স থেকে কাটা ছাড়াই মাসিক খরচের রিপোর্টে বকেয়া বিল/বেতন হিসেবে ট্র্যাক করা হয়।'
                  )}
                </p>
              )}

              <div>
                <label className="block font-medium text-slate-700 mb-1">{bi('Paid To / Vendor', 'প্রাপক / সরবরাহকারী')}</label>
                <input
                  type="text"
                  value={expPaidTo}
                  onChange={(e) => setExpPaidTo(e.target.value)}
                  placeholder={bi('e.g. Landlord / DESCO / Staff Name', 'যেমন: বাড়ির মালিক / বিদ্যুৎ অফিস / কর্মীর নাম')}
                  className="w-full p-2 border border-slate-200 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">{bi('Note', 'নোট')}</label>
                <input
                  type="text"
                  value={expNote}
                  onChange={(e) => setExpNote(e.target.value)}
                  placeholder={bi('Enter expense details', 'খরচের বিবরণ লিখুন')}
                  className="w-full p-2 border border-slate-200 rounded-lg"
                />
              </div>

              {/* Duplicate Salary / Recurring Bill Warning */}
              {duplicateWarning && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <p className="font-bold text-xs">{duplicateWarning.title}</p>
                      <p className="text-[11px] text-amber-900">{duplicateWarning.message}</p>
                      <div className="space-y-1 pt-1">
                        {duplicateWarning.matches.slice(0, 3).map(m => (
                          <div
                            key={m.id}
                            className="text-[11px] bg-white/80 border border-amber-200 rounded px-2 py-1 flex items-center justify-between gap-2"
                          >
                            <span>
                              {translateExpenseCategoryLabel(m.category, lang)} · {statusLabel(getEffectivePaymentStatus(m))}
                              {getEffectivePaymentDate(m) ? ` (${formatDate(getEffectivePaymentDate(m)!, lang)})` : ''}
                            </span>
                            <span className="font-mono-num font-bold text-rose-700">
                              {formatCurrency(m.amount, lang)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                  <label className="flex items-center gap-2 pt-1 text-[11px] font-semibold text-amber-950 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmDuplicateSave}
                      onChange={(e) => setConfirmDuplicateSave(e.target.checked)}
                      className="rounded border-amber-400"
                    />
                    <span>{bi('I understand this month already has a matching entry — save anyway', 'এই মাসে ইতিমধ্যেই অনুরূপ এন্ট্রি আছে — তবুও সংরক্ষণ করুন')}</span>
                  </label>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={closeExpenseModal}
                className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg cursor-pointer"
              >
                {bi('Cancel', 'বাতিল')}
              </button>
              <button
                type="submit"
                disabled={isSavingExpense || (Boolean(duplicateWarning) && !confirmDuplicateSave)}
                className="px-4 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-50 rounded-lg shadow-xs cursor-pointer"
              >
                {isSavingExpense
                  ? bi('Saving...', 'সংরক্ষণ হচ্ছে...')
                  : editingExpense
                  ? bi('Update Expense', 'খরচ আপডেট করুন')
                  : bi('Save Expense', 'খরচ সংরক্ষণ করুন')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Transfer Modal */}
      {isTransferModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <form
            onSubmit={handleSubmitTransfer}
            className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto p-4 sm:p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b pb-2">
              <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                <ArrowDownUp className="w-4 h-4 text-emerald-600" />
                <span>{bi('Transfer Balance', 'ব্যালেন্স স্থানান্তর')}</span>
              </h3>
              <button
                type="button"
                onClick={() => setIsTransferModalOpen(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{bi('From', 'হতে')}</label>
                  <select
                    aria-label={bi('From Account', 'উৎস অ্যাকাউন্ট')}
                    value={fromAccId}
                    onChange={(e) => setFromAccId(e.target.value)}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {accounts.map(a => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({formatMoney(a.balance)})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{bi('To', 'প্রতি')}</label>
                  <select
                    aria-label={bi('To Account', 'গন্তব্য অ্যাকাউন্ট')}
                    value={toAccId}
                    onChange={(e) => setToAccId(e.target.value)}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {accounts.map(a => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({formatMoney(a.balance)})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">{bi('Amount *', 'পরিমাণ *')}</label>
                <input
                  type="number"
                  required
                  min="1"
                  value={tfAmount}
                  onChange={(e) => setTfAmount(e.target.value === '' ? '' : Number(e.target.value))}
                  placeholder={bi('e.g. 10000', 'যেমন: 10000')}
                  className="w-full p-2 border border-slate-200 rounded-lg font-mono-num font-bold text-base"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">{bi('Note', 'নোট')}</label>
                <input
                  type="text"
                  value={tfNote}
                  onChange={(e) => setTfNote(e.target.value)}
                  placeholder={bi('e.g. Transfer from Cash to Bank', 'যেমন: ক্যাশ থেকে ব্যাংকে স্থানান্তর')}
                  className="w-full p-2 border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={() => setIsTransferModalOpen(false)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                {bi('Cancel', 'বাতিল')}
              </button>
              <button
                type="submit"
                disabled={isTransferring}
                className="px-4 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg shadow-xs cursor-pointer"
              >
                {isTransferring ? bi('Transferring...', 'স্থানান্তর হচ্ছে...') : bi('Confirm Transfer', 'স্থানান্তর নিশ্চিত করুন')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Expense Confirmation Modal */}
      {expenseToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-xl border border-rose-200 w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between border-b pb-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-rose-100 flex items-center justify-center text-rose-600">
                  <Trash2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">
                    {bi('Delete Expense?', 'খরচ মুছবেন?')}
                  </h3>
                  <span className="text-[11px] text-slate-500 font-mono">
                    {translateExpenseCategoryLabel(expenseToDelete.category, lang)} · {getEffectiveExpenseMonth(expenseToDelete)}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setExpenseToDelete(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2 text-xs text-slate-700">
              <p className="font-medium text-slate-800">
                {getEffectivePaymentStatus(expenseToDelete) === 'paid'
                  ? bi(
                      'Are you sure you want to delete this paid expense record? Related account balance will be restored.',
                      'আপনি কি এই পরিশোধিত খরচের রেকর্ডটি মুছে ফেলতে চান? সংশ্লিষ্ট অ্যাকাউন্টের ব্যালেন্স পুনরুদ্ধার হবে।'
                    )
                  : bi(
                      'Are you sure you want to delete this unpaid expense record? Account balances will remain unchanged.',
                      'আপনি কি এই অপরিশোধিত খরচের রেকর্ডটি মুছে ফেলতে চান? অ্যাকাউন্টের ব্যালেন্স অপরিবর্তিত থাকবে।'
                    )}
              </p>
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl space-y-1 text-rose-900 text-xs">
                <div className="flex justify-between font-semibold">
                  <span>{bi('Expense Amount', 'খরচের পরিমাণ')}:</span>
                  <span className="font-mono-num font-bold">{formatCurrency(expenseToDelete.amount, lang)}</span>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span>{bi('Expense Month', 'খরচের মাস')}:</span>
                  <span>
                    {formatExpenseMonthLabel(getEffectiveExpenseMonth(expenseToDelete), false, lang)} (
                    {getEffectiveExpenseMonth(expenseToDelete)})
                  </span>
                </div>
                <div className="flex justify-between text-slate-700">
                  <span>{bi('Paid To', 'প্রাপক')}:</span>
                  <span>{expenseToDelete.paidTo || '—'}</span>
                </div>
                <p className="pt-1 text-rose-700 text-[11px]">
                  {getEffectivePaymentStatus(expenseToDelete) === 'paid'
                    ? bi(
                        '⚠ Deleting this paid expense will restore the spent amount back to the source account.',
                        '⚠ এই পরিশোধিত খরচ মুছে ফেললে খরচকৃত টাকা পুনরায় মূল অ্যাকাউন্টে ফেরত যোগ হবে।'
                      )
                    : bi(
                        'This unpaid bill has not been deducted from any account yet.',
                        'এই অপরিশোধিত বিল এখনো কোনো অ্যাকাউন্ট থেকে কাটা হয়নি।'
                      )}
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                disabled={isDeletingExpense}
                onClick={() => setExpenseToDelete(null)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg font-medium"
              >
                {bi('Cancel', 'বাতিল')}
              </button>
              <button
                type="button"
                disabled={isDeletingExpense}
                onClick={async () => {
                  const target = expenseToDelete;
                  const catLabel = translateExpenseCategoryLabel(target.category, lang);
                  setIsDeletingExpense(true);
                  const toastId = `delete_exp_${target.id}`;
                  feedback.showLoading(
                    bi('Deleting expense...', 'খরচ মুছে ফেলা হচ্ছে...'),
                    `${catLabel} · ${formatMoney(target.amount)}`,
                    toastId
                  );
                  try {
                    await deleteExpense(target.id);
                    setExpenseToDelete(null);
                    feedback.showSuccess(
                      bi('Expense Deleted', 'খরচ মুছে ফেলা হয়েছে'),
                      `${catLabel} ${bi('removed cleanly.', 'সফলভাবে সরানো হয়েছে।')}`,
                      toastId
                    );
                  } catch (err: any) {
                    feedback.showError(
                      bi('Failed to delete expense', 'খরচ মুছতে ব্যর্থ হয়েছে'),
                      err?.message || bi('Database error', 'ডাটাবেস ত্রুটি'),
                      { id: toastId }
                    );
                  } finally {
                    setIsDeletingExpense(false);
                  }
                }}
                className="px-4 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg flex items-center gap-1.5 shadow-xs transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isDeletingExpense ? bi('Deleting...', 'মুছে ফেলা হচ্ছে...') : bi('Delete Expense', 'খরচ মুছুন')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Empty Account Confirmation Modal */}
      {accountToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-xl border border-rose-200 w-full max-w-sm p-5 space-y-4">
            <div className="flex items-center justify-between border-b pb-2">
              <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                <Trash2 className="w-4 h-4 text-rose-600" />
                <span>{bi('Delete Account?', 'অ্যাকাউন্ট মুছবেন?')}</span>
              </h3>
              <button type="button" onClick={() => setAccountToDelete(null)} className="text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-700">
              {bi(
                `Are you sure you want to delete account "${accountToDelete.name}"?`,
                `আপনি কি "${accountToDelete.name}" অ্যাকাউন্টটি মুছে ফেলতে চান?`
              )}
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={() => setAccountToDelete(null)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                {bi('Cancel', 'বাতিল')}
              </button>
              <button
                type="button"
                onClick={async () => {
                  const target = accountToDelete;
                  setAccountToDelete(null);
                  const res = await deleteAccount(target.id);
                  if (res.success) {
                    feedback.showSuccess(
                      bi('Account Deleted', 'অ্যাকাউন্ট মুছে ফেলা হয়েছে'),
                      `${target.name} ${bi('removed cleanly.', 'সফলভাবে সরানো হয়েছে।')}`
                    );
                  } else {
                    feedback.showWarning(
                      bi('Cannot Delete Account', 'অ্যাকাউন্ট মুছা যাবে না'),
                      res.message || bi('Account could not be deleted.', 'অ্যাকাউন্ট মুছে ফেলা যায়নি।')
                    );
                  }
                }}
                className="px-4 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer"
              >
                {bi('Delete Account', 'অ্যাকাউন্ট মুছুন')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Account Modal */}
      {isAddAccountModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <form
            onSubmit={handleCreateAccount}
            className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto p-4 sm:p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b pb-2">
              <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                <Wallet className="w-4 h-4 text-emerald-600" />
                <span>{bi('Add New Financial Account', 'নতুন আর্থিক অ্যাকাউন্ট যোগ')}</span>
              </h3>
              <button
                type="button"
                onClick={() => setIsAddAccountModalOpen(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">{bi('Account Name *', 'অ্যাকাউন্টের নাম *')}</label>
                <input
                  type="text"
                  required
                  value={newAccName}
                  onChange={e => setNewAccName(e.target.value)}
                  placeholder={bi('e.g. Cash in Hand / Islami Bank / bKash Merchant', 'যেমন: হাতে নগদ / ইসলামী ব্যাংক / বিকাশ মার্চেন্ট')}
                  className="w-full p-2 border border-slate-200 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">{bi('Account Type *', 'অ্যাকাউন্টের ধরন *')}</label>
                <select
                  value={newAccType}
                  onChange={e => setNewAccType(e.target.value as any)}
                  className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                >
                  <option value="cash">{bi('Cash (Drawer / Register)', 'ক্যাশ (ড্রয়ার / রেজিস্টার)')}</option>
                  <option value="bank">{bi('Bank Account', 'ব্যাংক অ্যাকাউন্ট')}</option>
                  <option value="mobile_bank">{bi('Mobile Banking (bKash / Nagad / Rocket)', 'মোবাইল ব্যাংকিং (বিকাশ / নগদ / রকেট)')}</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {bi('Account / Mobile / Card Number', 'অ্যাকাউন্ট / মোবাইল / কার্ড নম্বর')}
                </label>
                <input
                  type="text"
                  value={newAccNumber}
                  onChange={e => setNewAccNumber(e.target.value)}
                  placeholder="e.g. 017xxxxxxxx or 2050112233..."
                  className="w-full p-2 border border-slate-200 rounded-lg font-mono"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">{bi('Opening Balance (৳)', 'প্রারম্ভিক ব্যালেন্স (৳)')}</label>
                <input
                  type="number"
                  min="0"
                  value={newAccBalance}
                  onChange={e => setNewAccBalance(e.target.value === '' ? '' : Number(e.target.value))}
                  placeholder="0"
                  className="w-full p-2 border border-slate-200 rounded-lg font-mono-num font-bold text-sm text-emerald-700"
                />
                <span className="text-[10px] text-slate-400 mt-0.5 block">
                  {bi('Initial funds available in this account.', 'এই অ্যাকাউন্টে প্রারম্ভিক তহবিল।')}
                </span>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={() => setIsAddAccountModalOpen(false)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                {bi('Cancel', 'বাতিল')}
              </button>
              <button
                type="submit"
                disabled={isSavingAccount}
                className="px-4 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg shadow-xs transition-colors"
              >
                {isSavingAccount ? bi('Saving...', 'সংরক্ষণ হচ্ছে...') : bi('Create Account', 'অ্যাকাউন্ট তৈরি করুন')}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
