import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { resolveBusinessProfile } from '../../config/appIdentity';
import { Supplier, PaymentMethod } from '../../types';
import { useTranslation } from '../../i18n';
import { formatCurrency, formatDate } from '../../utils/formatters';
import { getShopLogo, printSupplierStatement } from '../../utils/printEngine';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import { PageHeader, KpiCard, ActionButton, FilterBar, SearchInput } from '../ui';
import {
  Building,
  Plus,
  CreditCard,
  X,
  FileText,
  Trash2,
  AlertTriangle,
  Printer,
} from 'lucide-react';

export const SuppliersView: React.FC = () => {
  const { suppliers, supplierTransactions, addSupplier, updateSupplier, deleteSupplier, isAdmin, paySupplierDue, accounts, settings, branches, activeBranchId, hasPermission } = useApp();
  const feedback = useActionFeedback();
  const { language: lang, bi, formatNum, formatMoney, paymentLabel } = useTranslation();
  const canPaySupplierDue = isAdmin || hasPermission('due_collection', 'create');
  const canEditSupplier = isAdmin || hasPermission('supplier_management', 'edit');
  const canDeleteSupplier = isAdmin || hasPermission('supplier_management', 'delete');
  const activeBranch = branches.find(b => b.id === activeBranchId) || branches[0];
  const biz = resolveBusinessProfile(settings, activeBranch);
  const shopLogo = getShopLogo(settings);

  const [searchQuery, setSearchQuery] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const [ledgerSupplier, setLedgerSupplier] = useState<Supplier | null>(null);

  // Delete Supplier State
  const [supplierToDelete, setSupplierToDelete] = useState<Supplier | null>(null);
  const [deleteSupplierError, setDeleteSupplierError] = useState<string | null>(null);

  // Pay Due Modal
  const [payingSupplier, setPayingSupplier] = useState<Supplier | null>(null);
  const [payAmount, setPayAmount] = useState<number | ''>('');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('cash');
  const [payAccountId, setPayAccountId] = useState(accounts[0]?.id || '');
  const [payNote, setPayNote] = useState('');

  // Form
  const [name, setName] = useState('');
  const [company, setCompany] = useState('');
  const [mobile, setMobile] = useState('');
  const [address, setAddress] = useState('');
  const [email, setEmail] = useState('');
  const [openingDue, setOpeningDue] = useState<number | ''>('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  React.useEffect(() => {
    if (accounts.length > 0 && (!payAccountId || !accounts.some(a => a.id === payAccountId))) {
      setPayAccountId(accounts[0].id);
    }
  }, [accounts, payAccountId]);

  const totalSupplierDue = suppliers.reduce((sum, s) => sum + s.currentDue, 0);

  const handleOpenAdd = () => {
    setEditingSupplier(null);
    setName('');
    setCompany('');
    setMobile('');
    setAddress('');
    setEmail('');
    setOpeningDue('');
    setIsModalOpen(true);
  };

  const handleOpenEdit = (s: Supplier) => {
    setEditingSupplier(s);
    setName(s.name);
    setCompany(s.company);
    setMobile(s.mobile);
    setAddress(s.address || '');
    setEmail(s.email || '');
    setOpeningDue('');
    setIsModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;
    if (!name.trim() || !company.trim() || !mobile.trim()) {
      feedback.showWarning(
        bi('Required Fields Missing', 'প্রয়োজনীয় তথ্য অনুপস্থিত'),
        bi('Company name, contact person, and mobile number are required.', 'কোম্পানির নাম, যোগাযোগের ব্যক্তি এবং মোবাইল নম্বর আবশ্যক।')
      );
      return;
    }

    const parsedOpeningDue = openingDue === '' ? 0 : Number(openingDue);
    if (parsedOpeningDue < 0) {
      feedback.showWarning(bi('Invalid Value', 'অবৈধ মান'), bi('Opening due cannot be negative.', 'প্রারম্ভিক বকেয়া ঋণাত্মক হতে পারে না।'));
      return;
    }

    setIsSubmitting(true);
    const toastId = editingSupplier ? `supp_update_${editingSupplier.id}` : 'supp_create';
    feedback.showLoading(
      editingSupplier ? bi('Updating supplier...', 'সরবরাহকারী আপডেট হচ্ছে...') : bi('Adding supplier...', 'সরবরাহকারী যোগ করা হচ্ছে...'),
      company.trim(),
      toastId
    );
    try {
      if (editingSupplier) {
        await updateSupplier(editingSupplier.id, {
          name: name.trim(),
          company: company.trim(),
          mobile: mobile.trim(),
          address: address.trim() || undefined,
          email: email.trim() || undefined,
        });
        feedback.showSuccess(
          bi('Supplier Updated', 'সরবরাহকারী আপডেট সম্পন্ন'),
          bi(`${company.trim()} saved cleanly.`, `${company.trim()} সফলভাবে সংরক্ষিত হয়েছে।`),
          toastId
        );
      } else {
        await addSupplier({
          name: name.trim(),
          company: company.trim(),
          mobile: mobile.trim(),
          address: address.trim() || undefined,
          email: email.trim() || undefined,
          openingDue: parsedOpeningDue,
        });
        feedback.showSuccess(
          bi('Supplier Added!', 'সরবরাহকারী যোগ হয়েছে!'),
          bi(`${company.trim()} added cleanly.`, `${company.trim()} সফলভাবে যুক্ত হয়েছে।`),
          toastId
        );
      }

      setIsModalOpen(false);
    } catch (err: any) {
      feedback.showError(bi('Supplier save failed', 'সরবরাহকারী সংরক্ষণ ব্যর্থ'), err?.message || bi('Database error', 'ডাটাবেস ত্রুটি'), { id: toastId });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleOpenPay = (s: Supplier) => {
    setPayingSupplier(s);
    setPayAmount(s.currentDue);
    setPayMethod('cash');
    setPayAccountId(accounts[0]?.id || '');
    setPayNote(bi('Supplier due payment', 'সরবরাহকারীর বকেয়া পরিশোধ'));
  };

  const handleSubmitPay = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting || !payingSupplier) return;

    const amount = Number(payAmount);
    if (!amount || amount <= 0) {
      feedback.showWarning(bi('Invalid Amount', 'অবৈধ পরিমাণ'), bi('Please enter a valid payment amount greater than 0.', 'দয়া করে ০-এর বেশি একটি বৈধ পরিমাণ লিখুন।'));
      return;
    }
    if (amount > payingSupplier.currentDue) {
      feedback.showWarning(
        bi('Invalid Amount', 'অবৈধ পরিমাণ'),
        bi(
          `Payment amount cannot exceed payable due balance (${formatMoney(payingSupplier.currentDue)}).`,
          `পরিশোধের পরিমাণ প্রদেয় বকেয়া (${formatMoney(payingSupplier.currentDue)})-এর বেশি হতে পারবে না।`
        )
      );
      return;
    }

    const targetAccountId = payAccountId || accounts[0]?.id;
    if (!targetAccountId) {
      feedback.showWarning(bi('Account Required', 'অ্যাকাউন্ট প্রয়োজন'), bi('Please select a valid payment account.', 'দয়া করে একটি বৈধ পেমেন্ট অ্যাকাউন্ট নির্বাচন করুন।'));
      return;
    }

    const targetSupplier = payingSupplier;
    setIsSubmitting(true);
    const toastId = `supp_pay_${targetSupplier.id}`;
    feedback.showLoading(
      bi('Recording payment...', 'পেমেন্ট সংরক্ষণ হচ্ছে...'),
      bi(
        `Paying ${formatMoney(amount)} to ${targetSupplier.company || targetSupplier.name}`,
        `${targetSupplier.company || targetSupplier.name}-কে ${formatMoney(amount)} পরিশোধ করা হচ্ছে`
      ),
      toastId
    );
    try {
      await paySupplierDue(
        targetSupplier.id,
        amount,
        payMethod,
        targetAccountId,
        payNote
      );

      setPayingSupplier(null);
      feedback.showSuccess(
        bi('Payment Recorded!', 'পেমেন্ট সংরক্ষিত হয়েছে!'),
        bi(
          `${formatMoney(amount)} paid to ${targetSupplier.company || targetSupplier.name}.`,
          `${targetSupplier.company || targetSupplier.name}-কে ${formatMoney(amount)} পরিশোধ সম্পন্ন হয়েছে।`
        ),
        toastId
      );
    } catch (err: any) {
      feedback.showError(bi('Supplier payment failed', 'সরবরাহকারীর পেমেন্ট ব্যর্থ'), err?.message || bi('Database error', 'ডাটাবেস ত্রুটি'), { id: toastId });
    } finally {
      setIsSubmitting(false);
    }
  };

  const filteredSuppliers = suppliers.filter(s =>
    s.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
    s.company.toLowerCase().includes(searchQuery.toLowerCase()) ||
    s.mobile.includes(searchQuery)
  );

  return (
    <div className="space-y-4">
      <PageHeader
        moduleId="suppliers"
        breadcrumbs={[
          { label: bi('Partners', 'পার্টনার') },
          { label: bi('Suppliers', 'সরবরাহকারী') },
        ]}
        title={bi('Suppliers & Payables', 'সরবরাহকারী ও প্রদেয় হিসাব')}
        subtitle={bi(
          'Manage registered vendors, distributors, statements, and payable dues',
          'নিবন্ধিত ভেন্ডর, পরিবেশক, বিবরণী এবং প্রদেয় বকেয়া পরিচালনা করুন'
        )}
        actions={
          <ActionButton
            variant="primary"
            onClick={handleOpenAdd}
            icon={<Plus className="w-4 h-4" />}
          >
            {bi('Add Supplier', 'নতুন সরবরাহকারী')}
          </ActionButton>
        }
      />

      {/* KPI Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <KpiCard
          tone="navy"
          moduleId="suppliers"
          label={bi('Total Suppliers', 'মোট সরবরাহকারী')}
          value={formatNum(suppliers.length)}
          subtext={bi('Registered vendors & distributors', 'নিবন্ধিত ভেন্ডর ও পরিবেশক')}
        />
        <KpiCard
          tone="danger"
          moduleId="due-management"
          label={bi('Total Payable Due', 'মোট প্রদেয় বকেয়া')}
          value={formatCurrency(totalSupplierDue, lang)}
          subtext={bi('Outstanding payable liability', 'বকেয়া প্রদেয় দায়')}
        />
      </div>

      <FilterBar>
        <SearchInput
          value={searchQuery}
          onChange={setSearchQuery}
          placeholder={bi('Search company, supplier name, phone...', 'কোম্পানি, সরবরাহকারীর নাম বা মোবাইল খুঁজুন...')}
          containerClassName="w-full"
        />
      </FilterBar>

      {/* Suppliers List — Mobile Cards (<768px) & Desktop/Tablet Table (768px+) */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        {/* Mobile Card View */}
        <div className="md:hidden divide-y divide-slate-100">
          {filteredSuppliers.map(supplier => (
            <div key={supplier.id} className="p-3.5 space-y-2.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-bold text-slate-900 truncate">{supplier.company}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {supplier.name} · <span className="font-mono">{supplier.mobile}</span>
                  </div>
                  {supplier.address && (
                    <div className="text-[11px] text-slate-400 truncate mt-0.5">{supplier.address}</div>
                  )}
                </div>
                <div className="text-right shrink-0">
                  <span className="text-[10px] text-slate-500 block">{bi('Payable Due', 'প্রদেয় বকেয়া')}</span>
                  <span className={`font-mono-num font-bold text-sm ${supplier.currentDue > 0 ? 'text-rose-700' : 'text-slate-400'}`}>
                    {supplier.currentDue > 0 ? formatCurrency(supplier.currentDue, lang) : formatMoney(0)}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 p-2 rounded-lg bg-slate-50 border border-slate-100 text-[11px]">
                <div>
                  <span className="text-slate-500 block">{bi('Total Purchase', 'মোট ক্রয়')}</span>
                  <span className="font-mono-num font-semibold text-slate-800">{formatCurrency(supplier.totalPurchase, lang)}</span>
                </div>
                <div className="text-right">
                  <span className="text-slate-500 block">{bi('Total Paid', 'মোট পরিশোধ')}</span>
                  <span className="font-mono-num font-semibold text-emerald-700">{formatCurrency(supplier.totalPaid, lang)}</span>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <button
                  onClick={() => setLedgerSupplier(supplier)}
                  className="flex-1 min-h-[38px] flex items-center justify-center gap-1 px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg font-medium transition-colors"
                >
                  <FileText className="w-3.5 h-3.5 text-slate-600" />
                  <span>{bi('Statement', 'বিবরণী')}</span>
                </button>
                {canPaySupplierDue && supplier.currentDue > 0 && (
                  <button
                    onClick={() => handleOpenPay(supplier)}
                    className="flex-1 min-h-[38px] flex items-center justify-center gap-1 px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 rounded-lg font-semibold transition-colors"
                  >
                    <CreditCard className="w-3.5 h-3.5 text-rose-700" />
                    <span>{bi('Pay Due', 'বকেয়া দিন')}</span>
                  </button>
                )}
                {canEditSupplier && (
                  <button
                    onClick={() => handleOpenEdit(supplier)}
                    className="min-h-[38px] px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg font-medium transition-colors"
                  >
                    {bi('Edit', 'সম্পাদনা')}
                  </button>
                )}
                {canDeleteSupplier && (
                  <button
                    onClick={() => {
                      setSupplierToDelete(supplier);
                      setDeleteSupplierError(null);
                    }}
                    className="min-h-[38px] min-w-[38px] flex items-center justify-center text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg border border-rose-100 transition-colors"
                    title={bi('Delete Supplier (Authorized Only)', 'সরবরাহকারী মুছুন (অনুমোদিত মাত্র)')}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          ))}
          {filteredSuppliers.length === 0 && (
            <div className="py-12 text-center text-slate-400 text-xs">{bi('No suppliers found.', 'কোনো সরবরাহকারী পাওয়া যায়নি।')}</div>
          )}
        </div>

        {/* Desktop & Tablet Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-semibold">{bi('Company & Supplier', 'কোম্পানি ও সরবরাহকারী')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Mobile', 'মোবাইল')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Address', 'ঠিকানা')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Total Purchase', 'মোট ক্রয়')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Total Paid', 'মোট পরিশোধ')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Current Due', 'বর্তমান বকেয়া')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Actions', 'কার্যক্রম')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredSuppliers.map(supplier => (
                <tr key={supplier.id} className="hover:bg-slate-50/80 transition-colors">
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900">{supplier.company}</div>
                    <span className="text-[11px] text-slate-500">{supplier.name}</span>
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-700">
                    {supplier.mobile}
                  </td>
                  <td className="px-4 py-3 text-slate-600 truncate max-w-[160px]">
                    {supplier.address || '—'}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num text-slate-700">
                    {formatCurrency(supplier.totalPurchase, lang)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num text-emerald-700 font-semibold">
                    {formatCurrency(supplier.totalPaid, lang)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num font-bold">
                    <span className={supplier.currentDue > 0 ? 'text-rose-700 text-sm' : 'text-slate-400'}>
                      {supplier.currentDue > 0 ? formatCurrency(supplier.currentDue, lang) : formatNum(0)}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        onClick={() => setLedgerSupplier(supplier)}
                        className="flex items-center gap-1 px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded font-medium transition-colors"
                        title={bi('View Supplier Statement', 'সরবরাহকারীর বিবরণী দেখুন')}
                      >
                        <FileText className="w-3.5 h-3.5 text-slate-600" />
                        <span>{bi('Statement', 'বিবরণী')}</span>
                      </button>
                      {canPaySupplierDue && supplier.currentDue > 0 && (
                        <button
                          onClick={() => handleOpenPay(supplier)}
                          className="flex items-center gap-1 px-2.5 py-1 bg-rose-50 hover:bg-rose-100 text-rose-800 border border-rose-200 rounded font-semibold transition-colors"
                          title={bi('Pay Due', 'বকেয়া পরিশোধ')}
                        >
                          <CreditCard className="w-3.5 h-3.5 text-rose-700" />
                          <span>{bi('Pay Due', 'বকেয়া দিন')}</span>
                        </button>
                      )}
                      {canEditSupplier && (
                        <button
                          onClick={() => handleOpenEdit(supplier)}
                          className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded font-medium transition-colors"
                        >
                          {bi('Edit', 'সম্পাদনা')}
                        </button>
                      )}
                      {canDeleteSupplier && (
                        <button
                          onClick={() => {
                            setSupplierToDelete(supplier);
                            setDeleteSupplierError(null);
                          }}
                          className="p-1 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded transition-colors"
                          title={bi('Delete Supplier (Authorized Only)', 'সরবরাহকারী মুছুন (অনুমোদিত মাত্র)')}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}

              {filteredSuppliers.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400 text-xs">
                    {bi('No suppliers found.', 'কোনো সরবরাহকারী পাওয়া যায়নি।')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pay Supplier Due Modal */}
      {payingSupplier && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <form
            onSubmit={handleSubmitPay}
            className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b pb-2">
              <div>
                <h3 className="font-bold text-sm text-slate-900 flex items-center gap-1.5">
                  <CreditCard className="w-4 h-4 text-emerald-600" />
                  <span>{bi('Pay Supplier Due', 'সরবরাহকারীর বকেয়া পরিশোধ')}</span>
                </h3>
                <span className="text-[11px] text-slate-500">
                  {payingSupplier.company} ({bi('Due', 'বকেয়া')}: {formatMoney(payingSupplier.currentDue)})
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPayingSupplier(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">{bi('Payment Amount *', 'পরিশোধের পরিমাণ *')}</label>
                <input
                  type="number"
                  required
                  min="1"
                  max={payingSupplier.currentDue}
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value === '' ? '' : Number(e.target.value))}
                  placeholder={payingSupplier.currentDue.toString()}
                  className="w-full p-2 border border-slate-200 rounded-lg font-mono-num font-bold text-base text-rose-700"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{bi('Method', 'মাধ্যম')}</label>
                  <select
                    aria-label={bi('Method', 'মাধ্যম')}
                    value={payMethod}
                    onChange={(e) => setPayMethod(e.target.value as any)}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                  >
                    <option value="cash">{paymentLabel('cash')}</option>
                    <option value="bank">{paymentLabel('bank')}</option>
                    <option value="bkash">{paymentLabel('bkash')}</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{bi('Deduct From', 'যে অ্যাকাউন্ট থেকে কাটবে')}</label>
                  <select
                    aria-label={bi('Deduct From Account', 'অ্যাকাউন্ট নির্বাচন')}
                    value={payAccountId}
                    onChange={(e) => setPayAccountId(e.target.value)}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {accounts.map(a => (
                      <option key={a.id} value={a.id}>
                        {a.name} ({bi('Balance', 'ব্যালেন্স')}: {formatMoney(a.balance)})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">{bi('Note', 'নোট')}</label>
                <input
                  type="text"
                  value={payNote}
                  onChange={(e) => setPayNote(e.target.value)}
                  placeholder={bi('Payment for previous dues', 'পূর্বের বকেয়া পরিশোধ')}
                  className="w-full p-2 border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={() => setPayingSupplier(null)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                {bi('Cancel', 'বাতিল')}
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-4 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-60 rounded-lg shadow-xs"
              >
                {isSubmitting ? bi('Processing...', 'প্রক্রিয়াধীন...') : bi('Confirm Payment', 'পেমেন্ট নিশ্চিত করুন')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Add / Edit Supplier Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <form
            onSubmit={handleSubmit}
            className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b pb-2">
              <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                <Building className="w-4 h-4 text-emerald-600" />
                <span>{editingSupplier ? bi('Edit Supplier', 'সরবরাহকারী সম্পাদনা') : bi('Add Supplier', 'সরবরাহকারী যোগ করুন')}</span>
              </h3>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">{bi('Company Name *', 'কোম্পানির নাম *')}</label>
                <input
                  type="text"
                  required
                  value={company}
                  onChange={(e) => setCompany(e.target.value)}
                  placeholder="e.g. Beximco Textile Distributors"
                  className="w-full p-2 border border-slate-200 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">{bi('Contact Person *', 'যোগাযোগের ব্যক্তি *')}</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Md. Rafiqul Islam"
                  className="w-full p-2 border border-slate-200 rounded-lg"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">{bi('Phone *', 'মোবাইল *')}</label>
                <input
                  type="text"
                  required
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value)}
                  placeholder="01711-334455"
                  className="w-full p-2 border border-slate-200 rounded-lg font-mono"
                />
              </div>

              {!editingSupplier && (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{bi('Opening Due', 'প্রারম্ভিক বকেয়া')}</label>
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
                  placeholder="Shyampur, Dhaka"
                  className="w-full p-2 border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                {bi('Cancel', 'বাতিল')}
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-4 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg"
              >
                {isSubmitting ? bi('Saving...', 'সংরক্ষণ হচ্ছে...') : bi('Save Supplier', 'সরবরাহকারী সংরক্ষণ করুন')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Supplier Confirmation Modal */}
      {supplierToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-xl border border-rose-200 w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto p-5 space-y-4">
            <div className="flex items-center justify-between border-b pb-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-rose-100 flex items-center justify-center text-rose-600">
                  <Trash2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">
                    {bi('Delete Supplier?', 'সরবরাহকারী মুছে ফেলবেন?')}
                  </h3>
                  <span className="text-[11px] text-slate-500 font-mono">
                    {supplierToDelete.name} ({supplierToDelete.company})
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSupplierToDelete(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2 text-xs text-slate-700">
              <p className="font-medium text-slate-800">
                {bi(
                  'Are you sure you want to permanently delete this supplier record?',
                  'আপনি কি নিশ্চিত এই সরবরাহকারীর রেকর্ড স্থায়ীভাবে মুছে ফেলতে চান?'
                )}
              </p>

              {supplierToDelete.currentDue > 0 ? (
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl space-y-1 text-rose-900 text-xs">
                  <div className="flex items-center gap-1.5 font-bold text-rose-800">
                    <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                    <span>{bi('Warning: Outstanding Due Balance!', 'সতর্কতা: বকেয়া ব্যালেন্স রয়েছে!')}</span>
                  </div>
                  <p>
                    {bi(
                      `This supplier has an outstanding due balance of ${formatMoney(supplierToDelete.currentDue)}. Please settle the due balance before deletion.`,
                      `এই সরবরাহকারীর ${formatMoney(supplierToDelete.currentDue)} বকেয়া রয়েছে। মুছে ফেলার আগে দয়া করে বকেয়া নিষ্পত্তি করুন।`
                    )}
                  </p>
                </div>
              ) : (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1 text-slate-700 text-xs">
                  <div className="flex justify-between">
                    <span>{bi('Total Purchases', 'মোট ক্রয়')}:</span>
                    <span className="font-mono-num font-bold">{formatCurrency(supplierToDelete.totalPurchase, lang)}</span>
                  </div>
                  <div className="flex justify-between text-emerald-700">
                    <span>{bi('Total Paid', 'মোট পরিশোধ')}:</span>
                    <span className="font-mono-num font-bold">{formatCurrency(supplierToDelete.totalPaid, lang)}</span>
                  </div>
                  <p className="pt-1 text-[11px] text-slate-500">
                    {bi('This action will be recorded in the audit logs.', 'এই কার্যক্রম অডিট লগে সংরক্ষিত হবে।')}
                  </p>
                </div>
              )}

              {deleteSupplierError && (
                <div className="p-2 bg-rose-50 text-rose-700 rounded-lg text-xs font-semibold">
                  {deleteSupplierError}
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={() => setSupplierToDelete(null)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg font-medium"
              >
                {bi('Cancel', 'বাতিল')}
              </button>
              <button
                type="button"
                disabled={supplierToDelete.currentDue > 0}
                onClick={async () => {
                  const target = supplierToDelete;
                  const toastId = `delete_supp_${target.id}`;
                  feedback.showLoading(bi('Deleting supplier...', 'সরবরাহকারী মুছে ফেলা হচ্ছে...'), target.company || target.name, toastId);
                  try {
                    const res = await deleteSupplier(target.id);
                    if (res.success) {
                      setSupplierToDelete(null);
                      feedback.showSuccess(
                        bi('Supplier Deleted', 'সরবরাহকারী মুছে ফেলা হয়েছে'),
                        bi(`${target.company || target.name} removed cleanly.`, `${target.company || target.name} সফলভাবে সরানো হয়েছে।`),
                        toastId
                      );
                    } else {
                      const msg = res.message || bi('Error deleting supplier', 'সরবরাহকারী মুছতে ত্রুটি');
                      setDeleteSupplierError(msg);
                      feedback.showWarning(bi('Cannot Delete Supplier', 'সরবরাহকারী মুছা যাবে না'), msg, toastId);
                    }
                  } catch (err: any) {
                    const msg = err?.message || bi('Error deleting supplier from database', 'ডাটাবেস থেকে সরবরাহকারী মুছতে ত্রুটি');
                    setDeleteSupplierError(msg);
                    feedback.showError(bi('Delete failed', 'মুছে ফেলা ব্যর্থ'), msg, { id: toastId });
                  }
                }}
                className={`px-4 py-1.5 text-xs font-bold text-white rounded-lg flex items-center gap-1.5 shadow-xs transition-colors ${
                  supplierToDelete.currentDue > 0
                    ? 'bg-slate-300 cursor-not-allowed'
                    : 'bg-rose-600 hover:bg-rose-700'
                }`}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{bi('Delete Supplier', 'সরবরাহকারী মুছুন')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Supplier Ledger / Statement Modal */}
      {ledgerSupplier && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-xl max-h-[90dvh] overflow-y-auto p-4 sm:p-5 space-y-4 my-auto">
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
                    <div className="text-[11px] font-semibold text-emerald-700">{bi('Branch', 'শাখা')}: {biz.branchName}</div>
                  )}
                  <div className="text-[11px] text-slate-600 truncate">
                    {[biz.address, biz.mobile ? `${bi('Tel', 'ফোন')}: ${biz.mobile}` : '', biz.vatRegistrationNo ? `BIN: ${biz.vatRegistrationNo}` : '']
                      .filter(Boolean)
                      .join(' · ')}
                  </div>
                </div>
              </div>
              <button
                onClick={() => setLedgerSupplier(null)}
                className="text-slate-400 hover:text-slate-600 shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex items-center justify-between border-b pb-2">
              <div>
                <h3 className="font-bold text-base text-slate-900">{ledgerSupplier.company}</h3>
                <p className="text-xs text-slate-500">
                  {ledgerSupplier.name} · {ledgerSupplier.mobile}
                  {ledgerSupplier.address ? ` · ${ledgerSupplier.address}` : ''}
                </p>
              </div>
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                {bi('Supplier Statement', 'সরবরাহকারী বিবরণী')}
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2 p-3 bg-slate-50 rounded-xl border text-center text-xs">
              <div>
                <span className="text-slate-500 block">{bi('Total Purchases', 'মোট ক্রয়')}</span>
                <span className="font-bold text-slate-900 font-mono-num">{formatCurrency(ledgerSupplier.totalPurchase, lang)}</span>
              </div>
              <div>
                <span className="text-slate-500 block">{bi('Total Paid', 'মোট পরিশোধ')}</span>
                <span className="font-bold text-emerald-700 font-mono-num">{formatCurrency(ledgerSupplier.totalPaid, lang)}</span>
              </div>
              <div>
                <span className="text-slate-500 block">{bi('Payable Due', 'প্রদেয় বকেয়া')}</span>
                <span className="font-bold text-rose-700 font-mono-num">{formatCurrency(ledgerSupplier.currentDue, lang)}</span>
              </div>
            </div>

            <div className="space-y-2">
              <span className="font-bold text-xs text-slate-800 block">{bi('Transaction History', 'লেনদেনের ইতিহাস')}</span>
              <div className="max-h-60 overflow-y-auto border rounded-xl divide-y text-xs">
                {supplierTransactions.filter(t => t.supplierId === ledgerSupplier.id).map(t => {
                  const isCredit = t.type === 'due_payment' || t.type === 'return_adjustment';
                  const typeLabel =
                    t.type === 'due_payment'
                      ? bi('Due Payment', 'বকেয়া পরিশোধ')
                      : t.type === 'return_adjustment'
                      ? bi('Return Adjustment', 'ফেরত সমন্বয়')
                      : t.type === 'opening'
                      ? bi('Opening Due', 'প্রারম্ভিক বকেয়া')
                      : bi('Purchase Due', 'ক্রয় বকেয়া');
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
                        <span className="text-[10px] text-slate-500 block">{bi('Balance', 'ব্যালেন্স')}: {formatMoney(t.balanceAfter)}</span>
                      </div>
                    </div>
                  );
                })}
                {supplierTransactions.filter(t => t.supplierId === ledgerSupplier.id).length === 0 && (
                  <div className="py-8 text-center text-slate-400 text-xs">
                    {bi('No previous transaction records found.', 'পূর্বের কোনো লেনদেনের রেকর্ড পাওয়া যায়নি।')}
                  </div>
                )}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={() => {
                  const res = printSupplierStatement(
                    ledgerSupplier,
                    supplierTransactions.filter(t => t.supplierId === ledgerSupplier.id),
                    { ...settings, language: lang },
                    activeBranch
                  );
                  if (res?.opened) {
                    feedback.showInfo(
                      bi('Print dialog opened', 'প্রিন্ট ডায়ালগ খোলা হয়েছে'),
                      `${bi('Statement for', 'বিবরণী:')} ${ledgerSupplier.company || ledgerSupplier.name}`,
                      'supp_stmt_print'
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
                type="button"
                onClick={() => setLedgerSupplier(null)}
                className="px-4 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                {bi('Close', 'বন্ধ করুন')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
