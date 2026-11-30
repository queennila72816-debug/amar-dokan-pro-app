import React, { useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { Employee, ExpensePaymentStatus, PaymentMethod, UserRole } from '../../types';
import { formatCurrency } from '../../utils/formatters';
import {
  findDuplicateExpenses,
  formatExpenseMonthLabel,
  getCurrentYearMonth,
  getEffectiveExpenseMonth,
  getEffectivePaymentStatus,
  getTodayDateInput,
  isValidYearMonth,
  parseYearMonth,
} from '../../utils/expenseHelpers';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import {
  UserCheck,
  Plus,
  CreditCard,
  X,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  Clock,
} from 'lucide-react';

export const EmployeesView: React.FC = () => {
  const { employees, expenses, addEmployee, deleteEmployee, isAdmin, isAuthenticatedAdmin, disburseSalary, accounts, settings, branches, hasPermission } = useApp();
  const feedback = useActionFeedback();
  const canViewSalary = isAdmin || isAuthenticatedAdmin;
  const canDisburseSalary = isAdmin || hasPermission('accounts_transactions', 'create');
  const canDeleteEmp = isAdmin || hasPermission('user_management', 'delete');
  const lang = settings.language;
  const currentMonth = getCurrentYearMonth();

  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [payingEmployee, setPayingEmployee] = useState<Employee | null>(null);
  const [payMonth, setPayMonth] = useState(currentMonth);
  const [payDate, setPayDate] = useState(getTodayDateInput());
  const [payStatus, setPayStatus] = useState<ExpensePaymentStatus>('paid');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('cash');
  const [payAccountId, setPayAccountId] = useState(accounts[0]?.id || '');
  const [payAmount, setPayAmount] = useState<number>(0);
  const [confirmDuplicateSalary, setConfirmDuplicateSalary] = useState(false);

  React.useEffect(() => {
    if (accounts.length > 0 && (!payAccountId || !accounts.some(a => a.id === payAccountId))) {
      setPayAccountId(accounts[0].id);
    }
  }, [accounts, payAccountId]);

  // Delete Employee State
  const [employeeToDelete, setEmployeeToDelete] = useState<Employee | null>(null);
  const [isDeletingEmployee, setIsDeletingEmployee] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Form Fields
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [username, setUsername] = useState('');
  const [usernameEdited, setUsernameEdited] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [addFormError, setAddFormError] = useState<string | null>(null);
  const [position, setPosition] = useState('');
  const [role, setRole] = useState<UserRole>('salesman');
  const [salary, setSalary] = useState<number | ''>('');
  const [joiningDate, setJoiningDate] = useState(new Date().toISOString().slice(0, 10));

  const generateTempPassword = () => {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#';
    let pass = '';
    for (let i = 0; i < 10; i++) pass += chars[Math.floor(Math.random() * chars.length)];
    return pass;
  };

  const handleOpenAdd = () => {
    setName('');
    setMobile('');
    setUsername('');
    setUsernameEdited(false);
    setEmail('');
    setPassword(generateTempPassword());
    setAddFormError(null);
    setPosition('');
    setRole('salesman');
    setSalary('');
    setJoiningDate(new Date().toISOString().slice(0, 10));
    setIsAddModalOpen(true);
  };

  const handleSubmitAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !mobile.trim() || salary === '' || isSubmitting) return;
    if (password.trim().length < 6) {
      setAddFormError('Login password must be at least 6 characters.');
      return;
    }

    setAddFormError(null);
    setIsSubmitting(true);
    const toastId = 'emp_create';
    feedback.showLoading('Adding employee...', name.trim(), toastId);
    try {
      const cleanUser = (
        username.trim() ||
        name
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '')
      )
        .toLowerCase()
        .replace(/\s+/g, '_');

      await addEmployee({
        name: name.trim(),
        mobile: mobile.trim(),
        username: cleanUser,
        email: email.trim() || undefined,
        password: password.trim(),
        position: position.trim() || 'Staff',
        role,
        salary: Number(salary),
        joiningDate,
        branchId: branches[0]?.id || 'branch-1',
        status: 'active',
      });

      setIsAddModalOpen(false);
      feedback.showSuccess('Employee Added!', `${name.trim()} account created cleanly.`, toastId);
    } catch (err: any) {
      const msg = err?.message || 'Failed to save employee to database.';
      setAddFormError(msg);
      feedback.showError('Employee save failed', msg, { id: toastId });
    } finally {
      setIsSubmitting(false);
    }
  };

  const salaryDuplicateWarning = useMemo(() => {
    if (!payingEmployee) return null;
    const normMonth = parseYearMonth(payMonth);
    if (!normMonth) return null;
    return findDuplicateExpenses(
      {
        category: 'Staff Salary',
        expenseMonth: normMonth,
        employeeId: payingEmployee.id,
        staffName: payingEmployee.name,
        paidTo: payingEmployee.name,
      },
      expenses,
      employees
    );
  }, [payingEmployee, payMonth, expenses, employees]);

  const handleOpenPaySalary = (emp: Employee) => {
    setPayingEmployee(emp);
    setPayAmount(emp.salary);
    setPayMonth(getCurrentYearMonth());
    setPayDate(getTodayDateInput());
    setPayStatus('paid');
    setPayMethod('cash');
    setPayAccountId(accounts[0]?.id || '');
    setConfirmDuplicateSalary(false);
  };

  const handleSubmitSalary = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingEmployee || isSubmitting) return;
    const normalizedMonth = parseYearMonth(payMonth);
    if (!normalizedMonth || !isValidYearMonth(normalizedMonth)) {
      feedback.showWarning('Invalid Salary Month', 'Please select a valid Salary Month (YYYY-MM).');
      return;
    }
    if (!payAmount || payAmount <= 0) {
      feedback.showWarning('Invalid Amount', 'Please enter a valid salary amount greater than 0.');
      return;
    }
    if (payStatus === 'paid' && !payDate) {
      feedback.showWarning('Payment Date Required', 'Please select a Payment Date.');
      return;
    }
    const targetAccountId = payAccountId || accounts[0]?.id || '';
    if (payStatus === 'paid' && !targetAccountId) {
      feedback.showWarning('Account Required', 'Please select or create a payment account first.');
      return;
    }
    if (salaryDuplicateWarning && !confirmDuplicateSalary) {
      feedback.showWarning('Duplicate Salary Entry', 'Duplicate salary entry detected for this month. Confirm the warning checkbox to proceed.');
      return;
    }

    const targetEmp = payingEmployee;
    setIsSubmitting(true);
    const toastId = `salary_${targetEmp.id}_${normalizedMonth}`;
    feedback.showLoading('Processing payroll...', `Recording salary for ${targetEmp.name}`, toastId);
    try {
      await disburseSalary(targetEmp.id, normalizedMonth, targetAccountId, payAmount, {
        paymentDate: payDate || undefined,
        paymentMethod: payMethod,
        paymentStatus: payStatus,
      });
      setPayingEmployee(null);
      feedback.showSuccess(
        'Salary Recorded!',
        `৳${payAmount} (${payStatus.toUpperCase()}) for ${formatExpenseMonthLabel(normalizedMonth)} recorded for ${targetEmp.name}.`,
        toastId
      );
    } catch (err: any) {
      feedback.showError('Salary disbursement failed', err?.message || 'Failed to disburse salary.', { id: toastId });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Header */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Module2DIcon moduleId="employees" size="header" />
          <div>
            <h2 className="text-lg font-bold text-slate-900 tracking-tight">
              {'Employees & Payroll'}
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              {'Manage staff roles, permissions & salary disbursements'}
            </p>
          </div>
        </div>

        <button
          onClick={handleOpenAdd}
          className="flex items-center gap-2 px-3.5 py-2 text-xs md:text-sm font-semibold text-white bg-[#8B5CF6] hover:brightness-110 rounded-[10px] shadow-xs transition-all self-start md:self-auto cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>{'Add Employee'}</span>
        </button>
      </div>

      {/* Employees List — Mobile Cards (<768px) & Desktop/Tablet Table (768px+) */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        {/* Mobile Card View */}
        <div className="md:hidden divide-y divide-slate-100">
          {employees.map(emp => {
            const monthSalaries = expenses.filter(
              e =>
                e.category.trim().toLowerCase() === 'staff salary' &&
                getEffectiveExpenseMonth(e) === currentMonth &&
                (e.employeeId === emp.id ||
                  (e.staffName && e.staffName.trim().toLowerCase() === emp.name.trim().toLowerCase()))
            );
            const hasPaidSalary = monthSalaries.some(e => getEffectivePaymentStatus(e) === 'paid');
            const hasUnpaidSalary = monthSalaries.some(e => getEffectivePaymentStatus(e) === 'unpaid');

            return (
              <div key={emp.id} className="p-3.5 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 flex flex-wrap items-center gap-1.5">
                      <span>{emp.name}</span>
                      {emp.employeeCode && (
                        <span className="text-[10px] font-mono-num px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                          {emp.employeeCode}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {emp.position} · <span className="capitalize font-medium text-slate-700">{emp.roleName || emp.role}</span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                      {emp.mobile} · Joined {emp.joiningDate}
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    {hasPaidSalary ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold text-[10px]">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>Paid</span>
                      </span>
                    ) : hasUnpaidSalary ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-300 font-semibold text-[10px]">
                        <Clock className="w-3 h-3" />
                        <span>Unpaid</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 font-medium text-[10px]">
                        <Clock className="w-3 h-3" />
                        <span>Pending</span>
                      </span>
                    )}
                    {canViewSalary && (
                      <div className="font-mono-num font-bold text-slate-900 text-sm mt-1">
                        {formatCurrency(emp.salary, lang)}
                      </div>
                    )}
                  </div>
                </div>

                {(canDisburseSalary || canDeleteEmp) && (
                  <div className="flex items-center gap-2 pt-1">
                    {canDisburseSalary && (
                      <button
                        onClick={() => handleOpenPaySalary(emp)}
                        className="flex-1 min-h-[38px] flex items-center justify-center gap-1.5 px-3 py-1.5 text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg font-semibold transition-colors cursor-pointer"
                      >
                        <CreditCard className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Pay Salary ({formatExpenseMonthLabel(currentMonth, true)})</span>
                      </button>
                    )}
                    {canDeleteEmp && (
                      <button
                        onClick={() => setEmployeeToDelete(emp)}
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center text-rose-500 hover:text-rose-700 hover:bg-rose-50 border border-rose-100 rounded-lg transition-colors"
                        title="Delete Employee (Authorized Only)"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {employees.length === 0 && (
            <div className="py-12 text-center text-slate-400 text-xs">No employees found.</div>
          )}
        </div>

        {/* Desktop & Tablet Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-semibold">{'Name & Position'}</th>
                <th className="px-4 py-3 font-semibold">{'Mobile'}</th>
                <th className="px-4 py-3 font-semibold">{'System Role'}</th>
                <th className="px-4 py-3 font-semibold">{'Joining Date'}</th>
                {canViewSalary && <th className="px-4 py-3 font-semibold text-right">{'Salary'}</th>}
                <th className="px-4 py-3 font-semibold">{`${formatExpenseMonthLabel(currentMonth, true)} Status`}</th>
                <th className="px-4 py-3 font-semibold text-right">{'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {employees.map(emp => {
                const monthSalaries = expenses.filter(
                  e =>
                    e.category.trim().toLowerCase() === 'staff salary' &&
                    getEffectiveExpenseMonth(e) === currentMonth &&
                    (e.employeeId === emp.id ||
                      (e.staffName && e.staffName.trim().toLowerCase() === emp.name.trim().toLowerCase()))
                );
                const hasPaidSalary = monthSalaries.some(e => getEffectivePaymentStatus(e) === 'paid');
                const hasUnpaidSalary = monthSalaries.some(e => getEffectivePaymentStatus(e) === 'unpaid');

                return (
                <tr key={emp.id} className="hover:bg-slate-50/80 transition-colors">
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900">
                      {emp.name}{' '}
                      {emp.employeeCode && (
                        <span className="text-[10px] font-mono-num px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 ml-1">
                          {emp.employeeCode}
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-slate-500">{emp.position}</span>
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-700">{emp.mobile}</td>
                  <td className="px-4 py-3 capitalize">
                    <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-800 font-medium">
                      {emp.roleName || emp.role}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-600">{emp.joiningDate}</td>
                  {canViewSalary && (
                    <td className="px-4 py-3 text-right font-mono-num font-bold text-slate-900">
                      {formatCurrency(emp.salary, lang)}
                    </td>
                  )}
                  <td className="px-4 py-3 whitespace-nowrap">
                    {hasPaidSalary ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold text-[11px]">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>Paid</span>
                      </span>
                    ) : hasUnpaidSalary ? (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-300 font-semibold text-[11px]">
                        <Clock className="w-3 h-3" />
                        <span>Unpaid</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 font-medium text-[11px]">
                        <Clock className="w-3 h-3" />
                        <span>Not Recorded</span>
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <div className="flex items-center justify-end gap-1.5">
                      {canDisburseSalary && (
                        <button
                          onClick={() => handleOpenPaySalary(emp)}
                          className="flex items-center gap-1 px-2.5 py-1 text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded font-semibold transition-colors cursor-pointer"
                        >
                          <CreditCard className="w-3.5 h-3.5 text-emerald-600" />
                          <span>{'Pay Salary'}</span>
                        </button>
                      )}

                      {canDeleteEmp && (
                        <button
                          onClick={() => setEmployeeToDelete(emp)}
                          className="p-1 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded transition-colors"
                          title={'Delete Employee (Authorized Only)'}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pay Salary Modal */}
      {payingEmployee && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <form
            onSubmit={handleSubmitSalary}
            className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b pb-2">
              <h3 className="font-bold text-sm text-slate-900">
                {'Pay Salary'}
              </h3>
              <button
                type="button"
                onClick={() => setPayingEmployee(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <span className="text-slate-500 block">Employee:</span>
                <span className="font-bold text-sm text-slate-900 block">{payingEmployee.name} ({payingEmployee.position})</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{'Salary Month (YYYY-MM) *'}</label>
                  <input
                    type="month"
                    required
                    value={payMonth}
                    onChange={(e) => {
                      setPayMonth(e.target.value);
                      setConfirmDuplicateSalary(false);
                    }}
                    placeholder="YYYY-MM"
                    pattern="\d{4}-(0[1-9]|1[0-2])"
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white font-mono"
                  />
                  {isValidYearMonth(payMonth) && (
                    <span className="text-[10px] text-slate-500 mt-0.5 block">
                      {formatExpenseMonthLabel(payMonth)} ({payMonth})
                    </span>
                  )}
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    {payStatus === 'paid' ? 'Payment Date *' : 'Payment Date (Optional)'}
                  </label>
                  <input
                    type="date"
                    required={payStatus === 'paid'}
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{'Payment Status *'}</label>
                  <select
                    value={payStatus}
                    onChange={(e) => setPayStatus(e.target.value as ExpensePaymentStatus)}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="paid">Paid (Deduct Account)</option>
                    <option value="unpaid">Unpaid (Salary Due)</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">{'Amount *'}</label>
                  <input
                    type="number"
                    required
                    min="1"
                    value={payAmount}
                    onChange={(e) => setPayAmount(Number(e.target.value) || 0)}
                    className="w-full p-2 border border-slate-200 rounded-lg font-mono-num font-bold text-base text-emerald-700"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{'Method'}</label>
                  <select
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white capitalize"
                  >
                    <option value="cash">Cash</option>
                    <option value="bkash">bKash</option>
                    <option value="bank">Bank</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    {payStatus === 'paid' ? 'Deduct From' : 'Preferred Account'}
                  </label>
                  <select
                    aria-label={'Deduct From Account'}
                    value={payAccountId}
                    onChange={(e) => setPayAccountId(e.target.value)}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {accounts.map(a => (
                      <option key={a.id} value={a.id}>
                        {a.name} (৳{a.balance})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {salaryDuplicateWarning && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 space-y-2">
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold text-xs">{salaryDuplicateWarning.title}</p>
                      <p className="text-[11px] text-amber-900">{salaryDuplicateWarning.message}</p>
                    </div>
                  </div>
                  <label className="flex items-center gap-2 text-[11px] font-semibold cursor-pointer">
                    <input
                      type="checkbox"
                      checked={confirmDuplicateSalary}
                      onChange={(e) => setConfirmDuplicateSalary(e.target.checked)}
                      className="rounded border-amber-400"
                    />
                    <span>Record another salary entry for this month anyway</span>
                  </label>
                </div>
              )}

              <p className="text-[11px] text-slate-500 bg-slate-50 p-2 rounded border">
                {payStatus === 'paid'
                  ? "Salary payment will be recorded under 'Staff Salary' with this Salary Month and deducted from the selected account."
                  : "Salary will be recorded as 'Unpaid' under Staff Salary without deducting any account balance until marked Paid."}
              </p>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={() => setPayingEmployee(null)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                {'Cancel'}
              </button>
              <button
                type="submit"
                disabled={isSubmitting || (Boolean(salaryDuplicateWarning) && !confirmDuplicateSalary)}
                className="px-4 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 rounded-lg cursor-pointer"
              >
                {isSubmitting ? 'Processing...' : payStatus === 'paid' ? 'Confirm Payment' : 'Save Unpaid Salary'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add Employee Modal */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <form
            onSubmit={handleSubmitAdd}
            className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b pb-2">
              <h3 className="font-bold text-sm text-slate-900">
                {'Register New Employee'}
              </h3>
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              {addFormError && (
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs">
                  {addFormError}
                </div>
              )}

              <div>
                <label className="block font-medium text-slate-700 mb-1">{'Name *'}</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => {
                    const val = e.target.value;
                    setName(val);
                    if (!usernameEdited) {
                      const suggested = val
                        .trim()
                        .toLowerCase()
                        .replace(/[^a-z0-9]+/g, '_')
                        .replace(/^_+|_+$/g, '');
                      setUsername(suggested);
                    }
                  }}
                  placeholder="e.g. Tanvir Hasan"
                  className="w-full p-2 border border-slate-200 rounded-lg"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{'Mobile *'}</label>
                  <input
                    type="text"
                    required
                    value={mobile}
                    onChange={(e) => setMobile(e.target.value)}
                    placeholder="017xxxxxxxx"
                    className="w-full p-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{'Login Username *'}</label>
                  <input
                    type="text"
                    required
                    value={username}
                    onChange={(e) => {
                      setUsernameEdited(true);
                      setUsername(e.target.value.toLowerCase().replace(/\s+/g, '_'));
                    }}
                    placeholder="e.g. raju_pos"
                    className="w-full p-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{'Email (Optional)'}</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Optional login email"
                    className="w-full p-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{'Initial Password *'}</label>
                  <div className="flex gap-1">
                    <input
                      type="text"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Min 6 chars"
                      className="flex-1 min-w-0 p-2 border border-slate-200 rounded-lg font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setPassword(generateTempPassword())}
                      className="px-2 py-1 text-[10px] font-semibold bg-slate-100 hover:bg-slate-200 rounded-lg shrink-0"
                    >
                      Gen
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{'Position'}</label>
                  <input
                    type="text"
                    value={position}
                    onChange={(e) => setPosition(e.target.value)}
                    placeholder="e.g. Salesman"
                    className="w-full p-2 border border-slate-200 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{'Role'}</label>
                  <select
                    aria-label={'Role'}
                    value={role}
                    onChange={(e) => setRole(e.target.value as any)}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white capitalize"
                  >
                    <option value="salesman">Salesman</option>
                    <option value="manager">Manager</option>
                    <option value="storekeeper">Storekeeper</option>
                    <option value="accountant">Accountant</option>
                    <option value="admin">Admin</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{'Monthly Salary *'}</label>
                  <input
                    type="number"
                    required
                    min="0"
                    value={salary}
                    onChange={(e) => setSalary(e.target.value === '' ? '' : Number(e.target.value))}
                    placeholder="15000"
                    className="w-full p-2 border border-slate-200 rounded-lg font-mono-num"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{'Joining Date'}</label>
                  <input
                    type="date"
                    value={joiningDate}
                    onChange={(e) => setJoiningDate(e.target.value)}
                    className="w-full p-2 border border-slate-200 rounded-lg"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                {'Cancel'}
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-4 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg"
              >
                {isSubmitting ? 'Saving...' : 'Save Employee'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Employee Confirmation Modal */}
      {employeeToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-xl border border-rose-200 w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto p-5 space-y-4">
            <div className="flex items-center justify-between border-b pb-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-rose-100 flex items-center justify-center text-rose-600">
                  <Trash2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">
                    {'Delete Employee?'}
                  </h3>
                  <span className="text-[11px] text-slate-500 font-mono">
                    {employeeToDelete.name} ({employeeToDelete.position})
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEmployeeToDelete(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2 text-xs text-slate-700">
              <p className="font-medium text-slate-800">
                {'Are you sure you want to delete this employee record? This action will be recorded in the audit logs.'}
              </p>
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1 text-slate-700 text-xs">
                <div className="flex justify-between">
                  <span>{'Position & Role'}:</span>
                  <span className="font-semibold">{employeeToDelete.position} ({employeeToDelete.role})</span>
                </div>
                <div className="flex justify-between">
                  <span>{'Mobile'}:</span>
                  <span className="font-mono">{employeeToDelete.mobile}</span>
                </div>
                <div className="flex justify-between text-slate-800">
                  <span>{'Salary'}:</span>
                  <span className="font-mono-num font-bold">{formatCurrency(employeeToDelete.salary, lang)}</span>
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                disabled={isDeletingEmployee}
                onClick={() => setEmployeeToDelete(null)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg font-medium"
              >
                {'Cancel'}
              </button>
              <button
                type="button"
                disabled={isDeletingEmployee}
                onClick={async () => {
                  const target = employeeToDelete;
                  setIsDeletingEmployee(true);
                  const toastId = `delete_emp_${target.id}`;
                  feedback.showLoading('Removing employee...', target.name, toastId);
                  try {
                    await deleteEmployee(target.id);
                    setEmployeeToDelete(null);
                    feedback.showSuccess('Employee Deleted', `${target.name} removed cleanly.`, toastId);
                  } catch (err: any) {
                    feedback.showError('Failed to delete employee', err?.message || 'Database error', { id: toastId });
                  } finally {
                    setIsDeletingEmployee(false);
                  }
                }}
                className="px-4 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg flex items-center gap-1.5 shadow-xs transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isDeletingEmployee ? ('Deleting...') : ('Delete Employee')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
