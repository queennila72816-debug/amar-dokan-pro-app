import React, { useState, useMemo } from 'react';
import { useApp } from '../../context/AppContext';
import { useTranslation } from '../../i18n';
import { resolveBusinessProfile } from '../../config/appIdentity';
import { Sale } from '../../types';
import { getShopLogo } from '../../utils/printEngine';
import { InvoiceModal } from '../pos/InvoiceModal';
import { supabase, isSupabaseConfigured } from '../../lib/supabase';
import { isSalesmanOrCashierRole } from '../../utils/rbacDefaults';
import {
  isWithinRange,
  matchesBranchFilter,
  resolveMainBranchId,
} from '../../utils/dashboardMetrics';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import {
  ShoppingCart,
  Receipt,
  TrendingUp,
  Banknote,
  Smartphone,
  Building2,
  AlertCircle,
  Eye,
  Lock,
  CheckCircle2,
  Sparkles,
  Loader2,
  X,
  CreditCard,
} from 'lucide-react';

interface SellerDashboardViewProps {
  onOpenPOS: () => void;
}

export const SellerDashboardView: React.FC<SellerDashboardViewProps> = ({ onOpenPOS }) => {
  const { sales, user, currentUserRole, currentEmployee, settings, branches, activeBranchId } = useApp();
  const { bi, formatMoney, formatNum, formatDate: fmtDate, paymentLabel, statusLabel } = useTranslation();

  const [selectedInvoice, setSelectedInvoice] = useState<Sale | null>(null);
  const [isPasswordModalOpen, setIsPasswordModalOpen] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);
  const [passwordFeedback, setPasswordFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const sellerDisplayName =
    currentEmployee?.name || user?.user_metadata?.full_name || user?.email?.split('@')[0] || (isSalesmanOrCashierRole(currentUserRole) ? bi('Staff', 'কর্মী') : bi('Seller', 'বিক্রেতা'));

  const mainBranchId = useMemo(() => resolveMainBranchId(branches), [branches]);
  const currentBranch = branches.find(b => b.id === activeBranchId) || branches[0];
  const effectiveBranchId = currentBranch?.id || activeBranchId || undefined;
  const biz = resolveBusinessProfile(settings, currentBranch);
  const shopLogo = getShopLogo(settings);

  const sellerSales = useMemo(() => {
    return sales.filter(s => {
      if (!matchesBranchFilter(s.branchId, effectiveBranchId, mainBranchId)) return false;
      if (user?.id && s.sellerId === user.id) return true;
      if (currentEmployee?.id && s.employeeId === currentEmployee.id) return true;
      if (currentEmployee?.employeeCode && s.employeeCode === currentEmployee.employeeCode) return true;
      if (s.employeeName === sellerDisplayName || s.servedBy === sellerDisplayName || s.sellerName === sellerDisplayName) return true;
      if (user?.email && s.servedBy === user.email) return true;
      return false;
    });
  }, [sales, effectiveBranchId, mainBranchId, user, currentEmployee, sellerDisplayName]);

  const todaySales = useMemo(() => {
    const now = new Date();
    return sellerSales.filter(
      s => s.status !== 'voided' && s.status !== 'returned' && isWithinRange(s.date, 'today', now)
    );
  }, [sellerSales]);

  const todayTotalAmount = useMemo(
    () => todaySales.reduce((acc, curr) => acc + Math.max(0, (curr.total || 0) - (curr.refundedAmount || 0)), 0),
    [todaySales]
  );

  const todayTransactionCount = todaySales.length;
  const todayAvgTicket = todayTransactionCount > 0 ? Math.round(todayTotalAmount / todayTransactionCount) : 0;

  const methodBreakdown = useMemo(() => {
    const breakdown = { cash: 0, bkash: 0, nagad: 0, bank: 0, due: 0 };

    todaySales.forEach(s => {
      if (s.due > 0) breakdown.due += s.due;
      if (s.payments && s.payments.length > 0) {
        s.payments.forEach(p => {
          if (p.method === 'cash') breakdown.cash += p.amount;
          else if (p.method === 'bkash') breakdown.bkash += p.amount;
          else if (p.method === 'nagad') breakdown.nagad += p.amount;
          else if (p.method === 'bank' || p.method === 'card') breakdown.bank += p.amount;
          else breakdown.cash += p.amount;
        });
      } else {
        if (s.paymentMethod === 'cash') breakdown.cash += s.paid;
        else if (s.paymentMethod === 'bkash') breakdown.bkash += s.paid;
        else if (s.paymentMethod === 'nagad') breakdown.nagad += s.paid;
        else if (s.paymentMethod === 'bank' || s.paymentMethod === 'card') breakdown.bank += s.paid;
        else breakdown.cash += s.paid;
      }
    });

    return breakdown;
  }, [todaySales]);

  const recentTransactions = useMemo(() => {
    return [...sellerSales]
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
      .slice(0, 15);
  }, [sellerSales]);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordFeedback(null);

    if (newPassword.length < 6) {
      setPasswordFeedback({ type: 'error', text: bi('Password must be at least 6 characters long.', 'পাসওয়ার্ড কমপক্ষে ৬ অক্ষরের হতে হবে।') });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordFeedback({ type: 'error', text: bi('Passwords do not match.', 'পাসওয়ার্ড দুটি মেলেনি।') });
      return;
    }

    setIsUpdatingPassword(true);
    try {
      if (isSupabaseConfigured) {
        const { error } = await supabase.auth.updateUser({ password: newPassword });
        if (error) throw error;
      }
      setPasswordFeedback({ type: 'success', text: bi('Password changed successfully!', 'পাসওয়ার্ড সফলভাবে পরিবর্তন হয়েছে!') });
      setTimeout(() => {
        setIsPasswordModalOpen(false);
        setNewPassword('');
        setConfirmPassword('');
        setPasswordFeedback(null);
      }, 1200);
    } catch (err: any) {
      setPasswordFeedback({ type: 'error', text: err.message || bi('Failed to update password.', 'পাসওয়ার্ড আপডেট করা যায়নি।') });
    } finally {
      setIsUpdatingPassword(false);
    }
  };

  return (
    <div className="space-y-3.5 sm:space-y-6">
      {/* PROTIVA Navy + Secondary Blue + Orange Welcome Banner */}
      <div className="bg-[#101B3F] bg-gradient-to-r from-[#101B3F] via-[#1B2F63] to-[#243B70] rounded-[14px] p-4 sm:p-6 text-white shadow-lg border border-[#FF9D32]/30 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 sm:gap-4">
        <div className="flex items-start gap-3 sm:gap-3.5">
          {shopLogo && (
            <div className="w-11 h-11 sm:w-12 sm:h-12 rounded-[10px] bg-white p-1 flex items-center justify-center shrink-0 shadow-xs">
              <img src={shopLogo} alt={biz.shopName} className="max-w-full max-h-full object-contain" />
            </div>
          )}
          <div>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] bg-white/10 border border-[#FF9D32]/35 text-[11px] font-semibold text-[#FF9D32] mb-1.5 sm:mb-2">
              <Sparkles className="w-3.5 h-3.5" />
              <span>{biz.shopName} · {biz.branchName || bi('Main Branch', 'প্রধান শাখা')}</span>
            </div>
            <h1 className="text-lg sm:text-2xl font-bold tracking-tight text-white">
              {bi(`Welcome back, ${sellerDisplayName}!`, `স্বাগতম, ${sellerDisplayName}!`)}
            </h1>
            <p className="text-[11px] sm:text-xs text-[#CBD5E1] mt-0.5 sm:mt-1">
              {bi(`Your daily sales summary and counter ledger for ${biz.shopName}.`, `${biz.shopName}-এর আপনার দৈনিক বিক্রয় ও কাউন্টার হিসাব।`)}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 sm:gap-2.5 w-full sm:w-auto">
          <button
            onClick={() => {
              setIsPasswordModalOpen(true);
              setPasswordFeedback(null);
            }}
            className="flex-1 sm:flex-none flex items-center justify-center gap-1.5 px-3 py-2 bg-white/10 hover:bg-white/20 active:scale-95 border border-white/20 rounded-[10px] text-xs font-semibold text-white transition-all cursor-pointer"
          >
            <Lock className="w-3.5 h-3.5" />
            <span>{bi('Change Password', 'পাসওয়ার্ড পরিবর্তন')}</span>
          </button>

          <button
            onClick={onOpenPOS}
            title={bi('Open POS / New Sale', 'পিওএস / নতুন বিক্রয় খুলুন')}
            className="group flex-1 sm:flex-none flex items-center justify-center gap-2 px-4 py-2 sm:py-2.5 bg-[#D6AD60] bg-gradient-to-r from-[#D6AD60] to-[#E6BE73] hover:brightness-105 text-[#0B1428] rounded-[10px] text-xs sm:text-sm font-bold shadow-md active:scale-95 transition-all cursor-pointer"
          >
            <Module2DIcon moduleId="pos" size="action" />
            <span>{bi('Open POS / New Sale', 'পিওএস / নতুন বিক্রয়')}</span>
          </button>
        </div>
      </div>

      {/* Gradient KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2 sm:gap-3.5">
        <div className="group rounded-[12px] sm:rounded-[14px] p-3 sm:p-4 text-white bg-[#10B981] bg-gradient-to-br from-[#10B981] to-[#059669] shadow-md shadow-[#10B981]/20">
          <div className="flex items-center justify-between text-[#ECFDF5] mb-1 sm:mb-1.5">
            <span className="text-[10.5px] sm:text-xs font-semibold uppercase tracking-wider">{bi("Today's Sales", 'আজকের বিক্রয়')}</span>
            <Module2DIcon moduleId="sales" size={30} variant="glass" />
          </div>
          <p className="text-lg sm:text-2xl font-bold font-mono-num">
            {formatMoney(todayTotalAmount)}
          </p>
          <span className="text-[10.5px] sm:text-[11px] text-[#ECFDF5] font-medium">{bi('Your counter sales today', 'আজ আপনার কাউন্টারের বিক্রয়')}</span>
        </div>

        <div className="group rounded-[12px] sm:rounded-[14px] p-3 sm:p-4 text-white bg-[#4169E1] bg-gradient-to-br from-[#4169E1] to-[#284BC2] shadow-md shadow-[#4169E1]/20">
          <div className="flex items-center justify-between text-[#EFF6FF] mb-1 sm:mb-1.5">
            <span className="text-[10.5px] sm:text-xs font-semibold uppercase tracking-wider">{bi('Transactions', 'লেনদেন')}</span>
            <Module2DIcon moduleId="invoice" size={30} variant="glass" />
          </div>
          <p className="text-lg sm:text-2xl font-bold font-mono-num">
            {formatNum(todayTransactionCount)}
          </p>
          <span className="text-[10.5px] sm:text-[11px] text-[#EFF6FF] font-medium">{bi('Invoices completed', 'সম্পন্ন ইনভয়েস')}</span>
        </div>

        <div className="group rounded-[12px] sm:rounded-[14px] p-3 sm:p-4 text-white bg-[#087F8C] bg-gradient-to-br from-[#087F8C] to-[#055B65] shadow-md shadow-[#087F8C]/20">
          <div className="flex items-center justify-between text-[#F0FDFA] mb-1 sm:mb-1.5">
            <span className="text-[10.5px] sm:text-xs font-semibold uppercase tracking-wider">{bi('Cash Collected', 'নগদ আদায়')}</span>
            <Module2DIcon moduleId="accounts" size={30} variant="glass" />
          </div>
          <p className="text-lg sm:text-2xl font-bold font-mono-num">
            {formatMoney(methodBreakdown.cash)}
          </p>
          <span className="text-[10.5px] sm:text-[11px] text-[#F0FDFA] font-medium">{bi('In cash drawer', 'ক্যাশ ড্রয়ারে')}</span>
        </div>

        <div className="group rounded-[12px] sm:rounded-[14px] p-3 sm:p-4 text-white bg-[#7357D9] bg-gradient-to-br from-[#7357D9] to-[#563AB8] shadow-md shadow-[#7357D9]/20">
          <div className="flex items-center justify-between text-[#FAF5FF] mb-1 sm:mb-1.5">
            <span className="text-[10.5px] sm:text-xs font-semibold uppercase tracking-wider">{bi('Average Sale', 'গড় বিক্রয়')}</span>
            <Module2DIcon moduleId="reports" size={30} variant="glass" />
          </div>
          <p className="text-lg sm:text-2xl font-bold font-mono-num">
            {formatMoney(todayAvgTicket)}
          </p>
          <span className="text-[10.5px] sm:text-[11px] text-[#FAF5FF] font-medium">{bi('Per transaction', 'প্রতি লেনদেনে')}</span>
        </div>
      </div>

      {/* Payment Method Breakdown */}
      <div className="adp-card p-4 sm:p-5">
        <h3 className="text-xs sm:text-sm font-bold text-[#172033] dark:text-white uppercase tracking-wider mb-3">
          {bi("Today's Sales Breakdown by Payment Method", 'পেমেন্ট মাধ্যম অনুযায়ী আজকের বিক্রয় বিভাজন')}
        </h3>

        <div className="grid grid-cols-2 sm:grid-cols-3 min-[1200px]:grid-cols-5 gap-2.5 sm:gap-3">
          <div className="p-3 rounded-[10px] bg-emerald-500/10 border border-emerald-500/25">
            <div className="flex items-center gap-1.5 text-[#10B981] text-xs font-semibold mb-1">
              <Banknote className="w-4 h-4" />
              <span>{paymentLabel('cash')}</span>
            </div>
            <p className="text-base sm:text-lg font-bold text-[#172033] dark:text-white font-mono-num">
              {formatMoney(methodBreakdown.cash)}
            </p>
          </div>

          <div className="p-3 rounded-[10px] bg-pink-500/10 border border-pink-500/25">
            <div className="flex items-center gap-1.5 text-pink-600 dark:text-pink-400 text-xs font-semibold mb-1">
              <Smartphone className="w-4 h-4" />
              <span>{paymentLabel('bkash')}</span>
            </div>
            <p className="text-base sm:text-lg font-bold text-[#172033] dark:text-white font-mono-num">
              {formatMoney(methodBreakdown.bkash)}
            </p>
          </div>

          <div className="p-3 rounded-[10px] bg-orange-500/10 border border-orange-500/25">
            <div className="flex items-center gap-1.5 text-orange-600 dark:text-orange-400 text-xs font-semibold mb-1">
              <Smartphone className="w-4 h-4" />
              <span>{paymentLabel('nagad')}</span>
            </div>
            <p className="text-base sm:text-lg font-bold text-[#172033] dark:text-white font-mono-num">
              {formatMoney(methodBreakdown.nagad)}
            </p>
          </div>

          <div className="p-3 rounded-[10px] bg-[#4169E1]/10 border border-[#4169E1]/25">
            <div className="flex items-center gap-1.5 text-[#4169E1] dark:text-[#93C5FD] text-xs font-semibold mb-1">
              <Building2 className="w-4 h-4" />
              <span>{paymentLabel('bank_card')}</span>
            </div>
            <p className="text-base sm:text-lg font-bold text-[#172033] dark:text-white font-mono-num">
              {formatMoney(methodBreakdown.bank)}
            </p>
          </div>

          <div className="p-3 rounded-[10px] bg-[#F59E0B]/10 border border-[#F59E0B]/25">
            <div className="flex items-center gap-1.5 text-[#F59E0B] text-xs font-semibold mb-1">
              <CreditCard className="w-4 h-4" />
              <span>{bi('Customer Due', 'ক্রেতার বাকি')}</span>
            </div>
            <p className="text-base sm:text-lg font-bold text-[#172033] dark:text-white font-mono-num">
              {formatMoney(methodBreakdown.due)}
            </p>
          </div>
        </div>
      </div>

      {/* Recent Transactions Table */}
      <div className="adp-card overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-[#E2E8F0] dark:border-[#1F3158] flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="font-bold text-[#172033] dark:text-white text-sm sm:text-base">{bi('Your Recent Transactions', 'আপনার সাম্প্রতিক লেনদেন')}</h3>
            <p className="text-xs text-[#64748B] dark:text-slate-400">{bi('Invoices completed under your account', 'আপনার অ্যাকাউন্টে সম্পন্ন ইনভয়েসসমূহ')}</p>
          </div>
          <button
            onClick={onOpenPOS}
            className="flex items-center gap-1.5 text-xs font-bold text-white bg-[#087F8C] hover:brightness-110 px-3 py-1.5 rounded-[10px] transition-all cursor-pointer"
          >
            <ShoppingCart className="w-3.5 h-3.5" />
            <span>{bi('New Sale', 'নতুন বিক্রয়')}</span>
          </button>
        </div>

        {/* Mobile Card View */}
        <div className="md:hidden divide-y divide-[#E2E8F0] dark:divide-[#1F3158]">
          {recentTransactions.map(sale => (
            <div key={`mob-${sale.id}`} className="p-3.5 space-y-2 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono font-bold text-[#172033] dark:text-white">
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
                  <p className="font-medium text-[#172033] dark:text-slate-200 mt-0.5 truncate">
                    {sale.customerName}
                  </p>
                  <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                    {fmtDate(sale.date)} · <span className="capitalize">{paymentLabel(sale.paymentMethod)}</span>
                  </p>
                </div>
                <button
                  onClick={() => setSelectedInvoice(sale)}
                  className="inline-flex items-center gap-1 min-h-[40px] px-3 text-[#172033] dark:text-slate-200 bg-[#F1F4F9] dark:bg-[#162344] hover:bg-slate-200 dark:hover:bg-[#1F3158] rounded-[10px] font-semibold transition-colors cursor-pointer shrink-0"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>{bi('View', 'দেখুন')}</span>
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-1.5 border-t border-[#E2E8F0]/70 dark:border-[#1F3158]/70">
                <div>
                  <span className="block text-[10px] text-[#64748B] dark:text-slate-400">{bi('Total', 'মোট')}</span>
                  <span className="font-mono-num font-bold text-[#172033] dark:text-white">{formatMoney(sale.total)}</span>
                </div>
                <div>
                  <span className="block text-[10px] text-[#64748B] dark:text-slate-400">{bi('Paid', 'পরিশোধিত')}</span>
                  <span className="font-mono-num font-semibold text-[#10B981]">{formatMoney(sale.paid)}</span>
                </div>
                <div className="text-right">
                  <span className="block text-[10px] text-[#64748B] dark:text-slate-400">{bi('Due', 'বাকি')}</span>
                  <span className={`font-mono-num font-bold ${sale.due > 0 ? 'text-[#F06464]' : 'text-slate-400'}`}>
                    {sale.due > 0 ? formatMoney(sale.due) : '—'}
                  </span>
                </div>
              </div>
            </div>
          ))}
          {recentTransactions.length === 0 && (
            <div className="py-10 text-center text-xs text-[#64748B] dark:text-slate-400 flex flex-col items-center gap-2 px-4">
              <Module2DIcon moduleId="invoice" size="empty" />
              <p className="font-medium">{bi('No sales recorded yet under your account.', 'আপনার অ্যাকাউন্টে এখনো কোনো বিক্রয় রেকর্ড করা হয়নি।')}</p>
              <button
                onClick={onOpenPOS}
                className="mt-1 min-h-[40px] px-4 rounded-lg bg-[#087F8C] text-white font-semibold cursor-pointer"
              >
                {bi('Start a sale at POS', 'পিওএস-এ বিক্রয় শুরু করুন')}
              </button>
            </div>
          )}
        </div>

        {/* Tablet & Desktop Table View */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#F8FAFC] dark:bg-[#0E182E] border-b border-[#E2E8F0] dark:border-[#1F3158] text-[#64748B] dark:text-slate-400">
              <tr>
                <th className="px-4 py-3 font-semibold">{bi('Invoice #', 'ইনভয়েস #')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Date & Time', 'তারিখ ও সময়')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Customer', 'ক্রেতা')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Total', 'মোট')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Paid', 'পরিশোধিত')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Due', 'বাকি')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Method', 'মাধ্যম')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Status', 'অবস্থা')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Action', 'কার্যক্রম')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#1F3158]">
              {recentTransactions.map(sale => (
                <tr key={sale.id} className="hover:bg-[#F8FAFC] dark:hover:bg-[#162344]/60 transition-colors">
                  <td className="px-4 py-3 font-mono font-bold text-[#172033] dark:text-white">
                    {sale.invoiceNumber}
                  </td>
                  <td className="px-4 py-3 text-[#64748B] dark:text-slate-400 whitespace-nowrap">
                    {fmtDate(sale.date)}
                  </td>
                  <td className="px-4 py-3 font-medium text-[#172033] dark:text-slate-200">
                    {sale.customerName}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num font-bold text-[#172033] dark:text-white">
                    {formatMoney(sale.total)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num text-[#10B981] font-semibold">
                    {formatMoney(sale.paid)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num font-bold">
                    <span className={sale.due > 0 ? 'text-[#F06464]' : 'text-slate-400'}>
                      {sale.due > 0 ? formatMoney(sale.due) : '—'}
                    </span>
                  </td>
                  <td className="px-4 py-3 capitalize text-[#64748B] dark:text-slate-300 font-medium">
                    {paymentLabel(sale.paymentMethod)}
                  </td>
                  <td className="px-4 py-3">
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
                  <td className="px-4 py-3 text-right">
                    <button
                      onClick={() => setSelectedInvoice(sale)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[#172033] dark:text-slate-200 bg-[#F1F4F9] dark:bg-[#162344] hover:bg-slate-200 dark:hover:bg-[#1F3158] rounded-[8px] font-semibold transition-colors cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>{bi('View', 'দেখুন')}</span>
                    </button>
                  </td>
                </tr>
              ))}

              {recentTransactions.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-[#64748B] dark:text-slate-400">
                    <div className="flex flex-col items-center gap-2">
                      <Module2DIcon moduleId="invoice" size="empty" />
                      <p className="font-medium">{bi('No sales recorded yet under your account.', 'আপনার অ্যাকাউন্টে এখনো কোনো বিক্রয় রেকর্ড করা হয়নি।')}</p>
                      <button
                        onClick={onOpenPOS}
                        className="mt-1 text-[#087F8C] dark:text-[#D6AD60] font-semibold hover:underline cursor-pointer"
                      >
                        {bi('Click here to start a sale at POS', 'পিওএস-এ বিক্রয় শুরু করতে এখানে ক্লিক করুন')}
                      </button>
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

      {/* Change Password Modal */}
      {isPasswordModalOpen && (
        <div className="fixed inset-0 bg-[#0B1428]/60 backdrop-blur-xs z-50 flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-[#101B35] rounded-[14px] shadow-2xl border border-[#E2E8F0] dark:border-[#1F3158] w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto adp-modal-enter">
            <div className="flex items-center justify-between p-4 border-b border-[#E2E8F0] dark:border-[#1F3158] bg-[#101B35] text-white">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-[#D6AD60]" />
                <h3 className="font-bold text-sm sm:text-base">{bi('Change My Password', 'আমার পাসওয়ার্ড পরিবর্তন')}</h3>
              </div>
              <button
                onClick={() => setIsPasswordModalOpen(false)}
                className="text-slate-300 hover:text-white p-1 rounded-[8px] cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleChangePassword} className="p-4 sm:p-6 space-y-4">
              {passwordFeedback && (
                <div
                  className={`p-3 text-xs rounded-[10px] flex items-center gap-2 ${
                    passwordFeedback.type === 'success'
                      ? 'bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-700/60 text-emerald-800 dark:text-emerald-200'
                      : 'bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-700/60 text-rose-800 dark:text-rose-200'
                  }`}
                >
                  {passwordFeedback.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 text-[#10B981] shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 text-[#F06464] shrink-0" />
                  )}
                  <span>{passwordFeedback.text}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#172033] dark:text-slate-200 mb-1">{bi('New Password', 'নতুন পাসওয়ার্ড')}</label>
                <input
                  type="password"
                  required
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                  placeholder={bi('At least 6 characters', 'কমপক্ষে ৬ অক্ষর')}
                  className="adp-input w-full px-3 py-2 text-xs sm:text-sm"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#172033] dark:text-slate-200 mb-1">{bi('Confirm New Password', 'নতুন পাসওয়ার্ড নিশ্চিত করুন')}</label>
                <input
                  type="password"
                  required
                  value={confirmPassword}
                  onChange={e => setConfirmPassword(e.target.value)}
                  placeholder={bi('Re-type new password', 'নতুন পাসওয়ার্ড আবার লিখুন')}
                  className="adp-input w-full px-3 py-2 text-xs sm:text-sm"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E2E8F0] dark:border-[#1F3158]">
                <button
                  type="button"
                  onClick={() => setIsPasswordModalOpen(false)}
                  className="px-4 py-2 border border-[#E2E8F0] dark:border-[#1F3158] text-[#172033] dark:text-slate-200 rounded-[10px] text-xs font-medium hover:bg-[#F8FAFC] dark:hover:bg-[#162344] cursor-pointer"
                >
                  {bi('Cancel', 'বাতিল')}
                </button>
                <button
                  type="submit"
                  disabled={isUpdatingPassword}
                  className="flex items-center gap-2 px-5 py-2 bg-[#087F8C] hover:brightness-110 text-white rounded-[10px] text-xs font-semibold cursor-pointer"
                >
                  {isUpdatingPassword ? <Loader2 className="w-4 h-4 animate-spin" /> : <span>{bi('Update Password', 'পাসওয়ার্ড আপডেট করুন')}</span>}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
