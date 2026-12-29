import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { useTranslation } from '../../i18n';
import { resolveBusinessProfile } from '../../config/appIdentity';
import { loyaltyService } from '../../services/loyaltyService';
import {
  computeCustomerLoyaltySummary,
  computeLoyaltyDashboardAndReports,
  createDefaultLoyaltySettings,
} from '../../utils/loyaltyEngine';
import {
  LoyaltyCustomerSummary,
  LoyaltyLocalSyncPreview,
  LoyaltyReward,
  LoyaltyRewardRedemption,
  LoyaltyRewardType,
  LoyaltySettings,
  LoyaltyStorageMode,
  LoyaltyTransaction,
  VipTierKey,
} from '../../types/loyalty';
import { exportToCSV } from '../../utils/formatters';
import { ActionButton, EmptyState, KpiCard, PageHeader, TabItem, Tabs } from '../ui';
import { CustomerLoyaltyCardModal } from './CustomerLoyaltyCardModal';
import { LoyaltySettingsPanel } from './LoyaltySettingsPanel';
import {
  Award,
  BarChart3,
  Clock,
  CreditCard,
  Download,
  Gift,
  LayoutDashboard,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Users,
} from 'lucide-react';

type LoyaltyTab = 'dashboard' | 'members' | 'rewards' | 'reports' | 'settings';

export const LoyaltyProgramView: React.FC = () => {
  const {
    activeBusinessId,
    customers,
    sales,
    products,
    branches,
    authorizedBranches,
    activeBranchId,
    currentUserRole,
    settings: shopSettings,
  } = useApp();
  const feedback = useActionFeedback();
  const { bi, formatMoney, formatNum, formatDate } = useTranslation();

  const isOwnerOrAdmin = currentUserRole === 'owner' || currentUserRole === 'admin';
  const availableBranches = useMemo(
    () => (isOwnerOrAdmin ? branches : authorizedBranches),
    [isOwnerOrAdmin, branches, authorizedBranches]
  );

  const [activeTab, setActiveTab] = useState<LoyaltyTab>('dashboard');
  const [branchFilter, setBranchFilter] = useState<string>(() =>
    activeBranchId && activeBranchId !== 'all' ? activeBranchId : isOwnerOrAdmin ? 'all' : availableBranches[0]?.id || 'all'
  );
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [searchQuery, setSearchQuery] = useState('');

  const [loyaltySettings, setLoyaltySettings] = useState<LoyaltySettings>(() =>
    createDefaultLoyaltySettings(activeBusinessId)
  );
  const [transactions, setTransactions] = useState<LoyaltyTransaction[]>([]);
  const [allocations, setAllocations] = useState<import('../../types/loyalty').LoyaltyPointAllocation[]>([]);
  const [profiles, setProfiles] = useState<import('../../types/loyalty').LoyaltyCustomerProfile[]>([]);
  const [rewards, setRewards] = useState<LoyaltyReward[]>([]);
  const [redemptions, setRedemptions] = useState<LoyaltyRewardRedemption[]>([]);
  const [storageMode, setStorageMode] = useState<LoyaltyStorageMode>('supabase');
  const [isLoading, setIsLoading] = useState(false);
  const [localPreview, setLocalPreview] = useState<LoyaltyLocalSyncPreview | null>(null);
  const [isSyncingLocal, setIsSyncingLocal] = useState(false);

  const [cardTarget, setCardTarget] = useState<LoyaltyCustomerSummary | null>(null);

  // New Reward Form State
  const [showRewardForm, setShowRewardForm] = useState(false);
  const [rwTitle, setRwTitle] = useState('');
  const [rwType, setRwType] = useState<LoyaltyRewardType>('fixed_discount');
  const [rwCoupon, setRwCoupon] = useState('');
  const [rwPointsCost, setRwPointsCost] = useState(0);
  const [rwDiscountVal, setRwDiscountVal] = useState(100);
  const [rwMinPurchase, setRwMinPurchase] = useState(500);
  const [rwUsageLimit, setRwUsageLimit] = useState('');
  const [rwValidUntil, setRwValidUntil] = useState('');

  const loadData = useCallback(async () => {
    if (!activeBusinessId) return;
    setIsLoading(true);
    try {
      const bundle = await loyaltyService.loadBundle(activeBusinessId);
      setLoyaltySettings(bundle.settings);
      setTransactions(bundle.transactions);
      setAllocations(bundle.allocations);
      setProfiles(bundle.profiles);
      setRewards(bundle.rewards);
      setRedemptions(bundle.redemptions);
      setStorageMode(bundle.storageMode);
      setLocalPreview(loyaltyService.inspectLocalLegacyData(activeBusinessId));
    } catch (err: any) {
      feedback.showError(
        bi('Failed to load loyalty data', 'লয়্যালটি তথ্য লোড করা যায়নি'),
        err?.message || bi('Please retry.', 'আবার চেষ্টা করুন।')
      );
    } finally {
      setIsLoading(false);
    }
  }, [activeBusinessId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSyncLocalToCloud = async () => {
    if (!activeBusinessId || !isOwnerOrAdmin || isSyncingLocal) return;
    setIsSyncingLocal(true);
    try {
      const res = await loyaltyService.syncLocalRecordsToCloud(activeBusinessId, {
        isOwnerOrAdmin: true,
        syncSettings: false,
      });
      const syncedTotal = res.rewardsSynced + res.transactionsSynced + res.redemptionsSynced;
      const skippedTotal = res.rewardsSkipped + res.transactionsSkipped + res.redemptionsSkipped;
      if (res.errors.length > 0) {
        feedback.showWarning(
          bi('Partial local sync completed', 'আংশিক স্থানীয় সিঙ্ক সম্পন্ন'),
          bi(
            `Synced ${syncedTotal}, skipped ${skippedTotal} duplicates, ${res.errors.length} issue(s). Local records were kept safe.`,
            `${formatNum(syncedTotal)}টি সিঙ্ক হয়েছে, ${formatNum(skippedTotal)}টি ডুপ্লিকেট বাদ পড়েছে, ${formatNum(res.errors.length)}টি সমস্যা হয়েছে। স্থানীয় তথ্য সুরক্ষিত রয়েছে।`
          )
        );
      } else {
        feedback.showSuccess(
          bi('Local records synced to cloud', 'স্থানীয় তথ্য ক্লাউডে সিঙ্ক সম্পন্ন'),
          bi(
            `Synced ${syncedTotal} item(s), skipped ${skippedTotal} duplicate(s). Local records were kept safe as backup.`,
            `${formatNum(syncedTotal)}টি সিঙ্ক হয়েছে, ${formatNum(skippedTotal)}টি ডুপ্লিকেট বাদ পড়েছে। ব্যাকআপ হিসেবে স্থানীয় তথ্য সুরক্ষিত আছে।`
          )
        );
      }
      await loadData();
    } catch (err: any) {
      feedback.showError(
        bi('Local sync failed', 'স্থানীয় সিঙ্ক ব্যর্থ'),
        err?.message || bi('Please verify migrations and retry.', 'মাইগ্রেশন যাচাই করে আবার চেষ্টা করুন।')
      );
    } finally {
      setIsSyncingLocal(false);
    }
  };

  const storageNotice =
    storageMode === 'cloud_migration_required'
      ? bi(
          'Cloud database setup required: apply 20261225_customer_loyalty_program.sql, 20261226_corrective_customer_loyalty_program.sql, and 20261229_customer_loyalty_production_hardening.sql in order. Cloud writes are paused so no records are silently saved only on this device.',
          'ক্লাউড ডাটাবেজ সেটআপ প্রয়োজন: ক্রম অনুযায়ী 20261225, 20261226 ও 20261229 মাইগ্রেশন প্রয়োগ করুন। ভুলবশত শুধুমাত্র ডিভাইসে তথ্য সেভ হওয়া বন্ধ রাখতে ক্লাউড সংরক্ষণ সাময়িক স্থগিত রয়েছে।'
        )
      : storageMode === 'local_offline'
        ? bi(
            'Cloud database is not configured. Loyalty records are stored locally on this device.',
            'ক্লাউড ডাটাবেজ কনফিগার করা নেই। লয়্যালটি তথ্য এই ডিভাইসে স্থানীয়ভাবে সংরক্ষিত রয়েছে।'
          )
        : null;

  const authorizedBranchIds = useMemo(() => availableBranches.map((b) => b.id), [availableBranches]);

  const report = useMemo(
    () =>
      computeLoyaltyDashboardAndReports({
        customers,
        sales,
        branches,
        authorizedBranchIds: isOwnerOrAdmin ? undefined : authorizedBranchIds,
        activeBranchId: branchFilter,
        transactions,
        allocations,
        profiles,
        redemptions,
        settings: loyaltySettings,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
      }),
    [customers, sales, branches, isOwnerOrAdmin, authorizedBranchIds, branchFilter, transactions, allocations, profiles, redemptions, loyaltySettings, dateFrom, dateTo]
  );

  const memberSummaries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return customers
      .map((c) =>
        computeCustomerLoyaltySummary({
          customer: c,
          transactions,
          allocations,
          profiles,
          sales,
          settings: loyaltySettings,
          activeBranchId: branchFilter !== 'all' ? branchFilter : undefined,
        })
      )
      .filter((s) => {
        if (!q) return true;
        return (
          s.customerName.toLowerCase().includes(q) ||
          s.customerMobile.toLowerCase().includes(q) ||
          s.loyaltyCardCode.toLowerCase().includes(q) ||
          s.vipTierLabel.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.availableBalance - a.availableBalance || b.totalPurchases - a.totalPurchases);
  }, [customers, transactions, allocations, profiles, sales, loyaltySettings, branchFilter, searchQuery]);

  const availableCategories = useMemo(
    () => Array.from(new Set(products.map((p) => p.category).filter(Boolean))).sort(),
    [products]
  );

  const activeBranchObj = availableBranches.find((b) => b.id === branchFilter) || availableBranches[0];
  const biz = resolveBusinessProfile(shopSettings, activeBranchObj);

  const handleSaveSettings = async (next: LoyaltySettings) => {
    const res = await loyaltyService.saveSettings(activeBusinessId, next, isOwnerOrAdmin);
    setLoyaltySettings(res.data);
    setStorageMode(res.storageMode);
  };

  const handleCreateReward = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rwTitle.trim() || !activeBusinessId) return;
    const created = await loyaltyService.createReward(activeBusinessId, {
      title: rwTitle.trim(),
      rewardType: rwType,
      couponCode: rwCoupon.trim() ? rwCoupon.trim().toUpperCase() : null,
      pointsCost: Math.max(0, Number(rwPointsCost) || 0),
      discountValue: Math.max(0, Number(rwDiscountVal) || 0),
      minPurchaseAmount: Math.max(0, Number(rwMinPurchase) || 0),
      usageLimit: rwUsageLimit ? Math.max(1, Number(rwUsageLimit)) : null,
      perCustomerLimit: 1,
      validUntil: rwValidUntil ? new Date(`${rwValidUntil}T23:59:59`).toISOString() : null,
      branchId: loyaltySettings.scope === 'branch_specific' && branchFilter !== 'all' ? branchFilter : null,
      isActive: true,
    });
    setRewards((prev) => [created, ...prev]);
    setShowRewardForm(false);
    setRwTitle('');
    setRwCoupon('');
    feedback.showSuccess(
      bi('Reward Created', 'রিওয়ার্ড তৈরি সম্পন্ন'),
      bi(`${created.title} is now available.`, `${created.title} এখন ব্যবহারযোগ্য।`)
    );
  };

  const handleExportReportCsv = () => {
    const rows: (string | number)[][] = [
      ['Metric', 'Value'],
      ['Total Loyalty Members', report.totalMembers],
      ['Active Members', report.activeMembers],
      ['Total Points Earned', report.totalPointsEarned],
      ['Total Points Redeemed', report.totalPointsRedeemed],
      ['Total Points Expired', report.totalPointsExpired],
      ['Total Points Reversed', report.totalPointsReversed],
      ['Outstanding Points Liability', report.outstandingPointsLiability],
      ['Outstanding Liability Value (BDT)', report.outstandingLiabilityValue],
      ['Expiring Soon Points', report.expiringSoonPoints],
      ['Repeat Customer Rate (%)', report.repeatCustomerRatePct],
      ['Average Purchase Frequency', report.averagePurchaseFrequency],
      [],
      ['Branch', 'Members', 'Earned', 'Redeemed', 'Expired', 'Reversed', 'Liability Pts', 'Liability Value'],
      ...report.branchPerformance.map((b) => [
        b.branchName,
        b.memberCount,
        b.pointsEarned,
        b.pointsRedeemed,
        b.pointsExpired,
        b.pointsReversed,
        b.outstandingLiabilityPoints,
        b.outstandingLiabilityValue,
      ]),
    ];
    exportToCSV(`protiva-loyalty-report-${new Date().toISOString().slice(0, 10)}`, rows);
  };

  const tabs: TabItem<LoyaltyTab>[] = [
    { id: 'dashboard', label: bi('Dashboard', 'ড্যাশবোর্ড'), icon: <LayoutDashboard className="w-3.5 h-3.5" /> },
    { id: 'members', label: bi('Members & Cards', 'সদস্য ও কার্ড'), icon: <Users className="w-3.5 h-3.5" /> },
    { id: 'rewards', label: bi('Rewards & Coupons', 'রিওয়ার্ড ও কুপন'), icon: <Gift className="w-3.5 h-3.5" /> },
    { id: 'reports', label: bi('Reports & Expiry', 'রিপোর্ট ও মেয়াদ'), icon: <BarChart3 className="w-3.5 h-3.5" /> },
    { id: 'settings', label: bi('Settings', 'সেটিংস'), icon: <Settings className="w-3.5 h-3.5" /> },
  ];

  const tierKeys: { key: VipTierKey; en: string; bn: string; bar: string }[] = [
    { key: 'regular', en: 'Regular', bn: 'রেগুলার', bar: 'bg-slate-400' },
    { key: 'silver', en: 'Silver', bn: 'সিলভার', bar: 'bg-teal-500' },
    { key: 'gold', en: 'Gold', bn: 'গোল্ড', bar: 'bg-amber-500' },
    { key: 'platinum', en: 'Platinum', bn: 'প্ল্যাটিনাম', bar: 'bg-[#1D4ED8]' },
  ];

  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeader
        moduleId="loyalty"
        title={bi('Customer Loyalty Program', 'গ্রাহক লয়্যালটি প্রোগ্রাম')}
        subtitle={bi(
          `Active rule: ৳${formatNum(loyaltySettings.earnSpendUnit)} = ${formatNum(loyaltySettings.earnPointsPerUnit)} pt · Expiry: ${formatNum(loyaltySettings.expiryMonths)} mo · Scope: ${
            loyaltySettings.scope === 'branch_specific' ? 'Branch-specific' : 'Business-wide'
          }`,
          `সক্রিয় নিয়ম: ৳${formatNum(loyaltySettings.earnSpendUnit)} = ${formatNum(loyaltySettings.earnPointsPerUnit)} পয়েন্ট · মেয়াদ: ${formatNum(loyaltySettings.expiryMonths)} মাস · পরিধি: ${
            loyaltySettings.scope === 'branch_specific' ? 'শাখাভিত্তিক' : 'সকল শাখা'
          }`
        )}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              aria-label={bi('Branch filter', 'শাখা ফিল্টার')}
              className="px-3 py-1.5 text-xs font-semibold rounded-[10px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
            >
              {isOwnerOrAdmin && <option value="all">{bi('All Branches', 'সকল শাখা')}</option>}
              {availableBranches.map((br) => (
                <option key={br.id} value={br.id}>{br.name}</option>
              ))}
            </select>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              aria-label={bi('From date', 'শুরুর তারিখ')}
              className="px-2.5 py-1.5 text-xs rounded-[10px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
            />
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              aria-label={bi('To date', 'শেষ তারিখ')}
              className="px-2.5 py-1.5 text-xs rounded-[10px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
            />
            <button
              type="button"
              onClick={() => void loadData()}
              disabled={isLoading}
              className="p-2 rounded-[10px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#334155] dark:text-slate-200 cursor-pointer"
              aria-label={bi('Refresh loyalty data', 'রিফ্রেশ করুন')}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        }
      >
        <Tabs items={tabs} activeId={activeTab} onChange={setActiveTab} variant="underline" />
      </PageHeader>

      {storageNotice && activeTab !== 'settings' && (
        <div className="p-3 rounded-[10px] bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 text-xs text-amber-800 dark:text-amber-300">
          {storageNotice}
        </div>
      )}

      {isOwnerOrAdmin && storageMode === 'supabase' && localPreview?.hasLocalData && (localPreview.transactionCount > 0 || localPreview.rewardCount > 0 || localPreview.redemptionCount > 0) && (
        <div className="p-3.5 rounded-[10px] bg-teal-50/70 dark:bg-[#0D1736] border border-teal-200 dark:border-[#243B70] flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="text-[#0F172A] dark:text-slate-200 space-y-0.5">
            <div className="font-bold">
              {bi('Local backup loyalty records found on this device', 'এই ডিভাইসে পূর্বের স্থানীয় লয়্যালটি তথ্য পাওয়া গেছে')}
            </div>
            <div className="text-[#475569] dark:text-slate-300">
              {bi(
                `${localPreview.transactionCount} transactions, ${localPreview.rewardCount} rewards, ${localPreview.redemptionCount} redemptions. Sync safely without deleting local backup or creating duplicates.`,
                `${formatNum(localPreview.transactionCount)}টি লেনদেন, ${formatNum(localPreview.rewardCount)}টি রিওয়ার্ড, ${formatNum(localPreview.redemptionCount)}টি রিডিম। স্থানীয় ব্যাকআপ মুছে না ফেলে বা ডুপ্লিকেট তৈরি না করে নিরাপদে ক্লাউডে সিঙ্ক করুন।`
              )}
            </div>
          </div>
          <ActionButton
            variant="primary"
            size="sm"
            onClick={() => void handleSyncLocalToCloud()}
            disabled={isSyncingLocal}
            icon={<RefreshCw className={`w-3.5 h-3.5 ${isSyncingLocal ? 'animate-spin' : ''}`} />}
          >
            {isSyncingLocal
              ? bi('Syncing...', 'সিঙ্ক হচ্ছে...')
              : bi('Sync Local Records to Cloud', 'ক্লাউডে সিঙ্ক করুন')}
          </ActionButton>
        </div>
      )}

      {/* DASHBOARD TAB */}
      {activeTab === 'dashboard' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4">
            <KpiCard
              label={bi('Total Loyalty Members', 'মোট লয়্যালটি সদস্য')}
              value={formatNum(report.totalMembers)}
              subtext={`${bi('Active', 'সক্রিয়')}: ${formatNum(report.activeMembers)}`}
              icon={<Users className="w-4 h-4" />}
              tone="primary"
            />
            <KpiCard
              label={bi('Points Earned', 'অর্জিত পয়েন্ট')}
              value={formatNum(report.totalPointsEarned)}
              subtext={`${bi('Redeemed', 'ব্যবহৃত')}: ${formatNum(report.totalPointsRedeemed)}`}
              icon={<Award className="w-4 h-4" />}
              tone="success"
            />
            <KpiCard
              label={bi('Outstanding Liability', 'বকেয়া পয়েন্ট দায়')}
              value={formatNum(report.outstandingPointsLiability)}
              subtext={formatMoney(report.outstandingLiabilityValue)}
              icon={<CreditCard className="w-4 h-4" />}
              tone="navy"
            />
            <KpiCard
              label={bi('Expiring Soon', 'শীঘ্রই মেয়াদোত্তীর্ণ')}
              value={formatNum(report.expiringSoonPoints)}
              subtext={`${bi('Within', 'আগামী')} ${formatNum(loyaltySettings.expiryNotificationDays)} ${bi('days', 'দিনে')}`}
              icon={<Clock className="w-4 h-4" />}
              tone="warning"
            />
            <KpiCard
              label={bi('Repeat Customer Rate', 'পুনরাবৃত্ত গ্রাহক হার')}
              value={`${formatNum(report.repeatCustomerRatePct)}%`}
              subtext={`${bi('Avg freq', 'গড় ক্রয়')}: ${formatNum(report.averagePurchaseFrequency)}`}
              icon={<BarChart3 className="w-4 h-4" />}
              tone="cyan"
            />
            <KpiCard
              label={bi('Rewards Used', 'ব্যবহৃত রিওয়ার্ড')}
              value={formatNum(report.rewardUsageCount)}
              subtext={`${bi('Discount', 'ছাড়')}: ${formatMoney(report.totalRewardDiscountGiven)}`}
              icon={<Gift className="w-4 h-4" />}
              tone="neutral"
            />
          </div>

          {/* VIP Distribution + Branch Performance */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <section className="ptv-card p-4 sm:p-5 space-y-3">
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                {bi('VIP Members by Tier', 'VIP স্তর অনুযায়ী সদস্য')}
              </h2>
              <div className="space-y-2.5 text-xs">
                {tierKeys.map((tk) => {
                  const count = report.vipDistribution[tk.key];
                  const pct = report.totalMembers > 0 ? Math.round((count / report.totalMembers) * 100) : 0;
                  return (
                    <div key={tk.key} className="space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-[#334155] dark:text-slate-200">{bi(tk.en, tk.bn)}</span>
                        <span className="font-mono-num text-[#0F172A] dark:text-white font-bold">
                          {formatNum(count)} ({formatNum(pct)}%)
                        </span>
                      </div>
                      <div className="h-2 rounded-full bg-slate-100 dark:bg-[#0D1736] overflow-hidden">
                        <div className={`h-full ${tk.bar} rounded-full`} style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>

            <section className="ptv-card p-4 sm:p-5 space-y-3">
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                {bi('Top Loyalty Customers', 'শীর্ষ লয়্যালটি গ্রাহক')}
              </h2>
              {report.topCustomers.length === 0 ? (
                <p className="text-xs text-[#64748B] dark:text-slate-400">
                  {bi('No loyalty activity recorded yet. Points will appear automatically after paid sales.', 'এখনো কোনো লয়্যালটি লেনদেন নেই। পরিশোধিত বিক্রয়ের পর পয়েন্ট স্বয়ংক্রিয়ভাবে যুক্ত হবে।')}
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-[#243B70]">
                  {report.topCustomers.slice(0, 6).map((c) => (
                    <div key={c.customerId} className="py-2 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <div className="font-semibold text-[#0F172A] dark:text-white truncate">{c.customerName}</div>
                        <div className="text-[11px] text-[#64748B] dark:text-slate-400">
                          {bi(c.vipTierLabel, c.vipTierLabelBn)} · {c.customerMobile}
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="font-mono-num font-bold text-[#0D9488] dark:text-[#22D3EE] block">
                          {formatNum(c.availableBalance)} {bi('pts', 'পয়েন্ট')}
                        </span>
                        <span className="text-[10.5px] font-mono-num text-[#64748B] dark:text-slate-400">
                          {formatMoney(c.totalPurchases)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Branch Performance */}
          <section className="ptv-card overflow-hidden">
            <div className="p-4 border-b border-[#DCE6F5] dark:border-[#243B70]">
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                {bi('Branch-wise Loyalty Performance', 'শাখাভিত্তিক লয়্যালটি পারফরম্যান্স')}
              </h2>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[600px] text-left text-xs border-collapse">
                <thead className="bg-slate-50 dark:bg-[#0D1736] border-b border-[#DCE6F5] dark:border-[#243B70] text-[#475569] dark:text-slate-300 font-semibold">
                  <tr>
                    <th className="py-2.5 px-3">{bi('Branch', 'শাখা')}</th>
                    <th className="py-2.5 px-3 text-right">{bi('Members', 'সদস্য')}</th>
                    <th className="py-2.5 px-3 text-right">{bi('Earned', 'অর্জিত')}</th>
                    <th className="py-2.5 px-3 text-right">{bi('Redeemed', 'ব্যবহৃত')}</th>
                    <th className="py-2.5 px-3 text-right">{bi('Expired', 'মেয়াদোত্তীর্ণ')}</th>
                    <th className="py-2.5 px-3 text-right">{bi('Liability', 'দায়')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#1E315F]">
                  {report.branchPerformance.map((bp) => (
                    <tr key={bp.branchId}>
                      <td className="py-2.5 px-3 font-semibold text-[#0F172A] dark:text-white">{bp.branchName}</td>
                      <td className="py-2.5 px-3 text-right font-mono-num">{formatNum(bp.memberCount)}</td>
                      <td className="py-2.5 px-3 text-right font-mono-num text-emerald-700 dark:text-emerald-400 font-semibold">{formatNum(bp.pointsEarned)}</td>
                      <td className="py-2.5 px-3 text-right font-mono-num text-[#1D4ED8] dark:text-[#60A5FA]">{formatNum(bp.pointsRedeemed)}</td>
                      <td className="py-2.5 px-3 text-right font-mono-num text-amber-700 dark:text-amber-400">{formatNum(bp.pointsExpired)}</td>
                      <td className="py-2.5 px-3 text-right font-mono-num font-bold text-[#0F172A] dark:text-white">
                        {formatNum(bp.outstandingLiabilityPoints)} ({formatMoney(bp.outstandingLiabilityValue)})
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Recent Transactions */}
          <section className="ptv-card overflow-hidden">
            <div className="p-4 border-b border-[#DCE6F5] dark:border-[#243B70]">
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                {bi('Recent Loyalty Transactions', 'সাম্প্রতিক লয়্যালটি লেনদেন')}
              </h2>
            </div>
            {report.recentTransactions.length === 0 ? (
              <div className="p-4 text-xs text-[#64748B] dark:text-slate-400">
                {bi('No loyalty transactions found for the selected filters.', 'নির্বাচিত ফিল্টারে কোনো লেনদেন পাওয়া যায়নি।')}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[600px] text-left text-xs border-collapse">
                  <thead className="bg-slate-50 dark:bg-[#0D1736] border-b border-[#DCE6F5] dark:border-[#243B70] text-[#475569] dark:text-slate-300 font-semibold">
                    <tr>
                      <th className="py-2.5 px-3">{bi('Date', 'তারিখ')}</th>
                      <th className="py-2.5 px-3">{bi('Type', 'ধরন')}</th>
                      <th className="py-2.5 px-3">{bi('Reason', 'কারণ')}</th>
                      <th className="py-2.5 px-3 text-right">{bi('Points', 'পয়েন্ট')}</th>
                      <th className="py-2.5 px-3 text-right">{bi('Balance After', 'পরবর্তী ব্যালেন্স')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#1E315F]">
                    {report.recentTransactions.slice(0, 15).map((tx) => (
                      <tr key={tx.id}>
                        <td className="py-2 px-3 whitespace-nowrap text-[#475569] dark:text-slate-300">{formatDate(tx.createdAt)}</td>
                        <td className="py-2 px-3 font-semibold uppercase text-[10.5px]">{tx.transactionType.replace('_', ' ')}</td>
                        <td className="py-2 px-3 text-[#475569] dark:text-slate-300">{tx.reason || '—'}</td>
                        <td className={`py-2 px-3 text-right font-mono-num font-bold ${tx.points >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                          {tx.points > 0 ? `+${formatNum(tx.points)}` : formatNum(tx.points)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono-num">{formatNum(tx.balanceAfter)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* MEMBERS & CARDS TAB */}
      {activeTab === 'members' && (
        <section className="ptv-card overflow-hidden">
          <div className="p-4 border-b border-[#DCE6F5] dark:border-[#243B70] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
              {bi('Loyalty Members & Cards', 'লয়্যালটি সদস্য ও কার্ড')}
            </h2>
            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={bi('Search name, phone, card code...', 'নাম, ফোন বা কার্ড কোড খুঁজুন...')}
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-[8px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
              />
            </div>
          </div>

          {memberSummaries.length === 0 ? (
            <EmptyState
              title={bi('No customers found', 'কোনো গ্রাহক পাওয়া যায়নি')}
              description={bi('Add customers in the existing Customers module to enroll them.', 'নতুন গ্রাহক যোগ করতে গ্রাহক মডিউল ব্যবহার করুন।')}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] text-left text-xs border-collapse">
                <thead className="bg-slate-50 dark:bg-[#0D1736] border-b border-[#DCE6F5] dark:border-[#243B70] text-[#475569] dark:text-slate-300 font-semibold">
                  <tr>
                    <th className="py-2.5 px-3">{bi('Customer / Card', 'গ্রাহক / কার্ড')}</th>
                    <th className="py-2.5 px-3">{bi('VIP Tier', 'VIP স্তর')}</th>
                    <th className="py-2.5 px-3 text-right">{bi('Available', 'ব্যবহারযোগ্য')}</th>
                    <th className="py-2.5 px-3 text-right">{bi('Earned / Used', 'অর্জিত / ব্যবহৃত')}</th>
                    <th className="py-2.5 px-3 text-right">{bi('Expiring', 'মেয়াদোত্তীর্ণ')}</th>
                    <th className="py-2.5 px-3 text-right">{bi('Card', 'কার্ড')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#1E315F]">
                  {memberSummaries.map((m) => (
                    <tr key={m.customerId} className="hover:bg-slate-50/70 dark:hover:bg-[#172855]/40">
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-[#0F172A] dark:text-white">{m.customerName}</div>
                        <div className="text-[11px] font-mono-num text-[#64748B] dark:text-slate-400">
                          {m.customerMobile} · {m.loyaltyCardCode}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-semibold text-amber-700 dark:text-amber-400">
                        {bi(m.vipTierLabel, m.vipTierLabelBn)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num font-bold text-[#0D9488] dark:text-[#22D3EE]">
                        {formatNum(m.availableBalance)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num text-[#475569] dark:text-slate-300">
                        {formatNum(m.lifetimeEarned)} / {formatNum(m.lifetimeRedeemed)}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num text-amber-700 dark:text-amber-400">
                        {formatNum(m.expiringSoonPoints)}
                      </td>
                      <td className="py-2.5 px-3 text-right">
                        <ActionButton variant="outline" size="sm" onClick={() => setCardTarget(m)}>
                          {bi('View Card', 'কার্ড দেখুন')}
                        </ActionButton>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* REWARDS & COUPONS TAB */}
      {activeTab === 'rewards' && (
        <div className="space-y-4">
          <section className="ptv-card p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                  {bi('Rewards & Coupon Rules', 'রিওয়ার্ড ও কুপন নিয়ম')}
                </h2>
                <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                  {bi('Supports fixed/percentage discounts, free products, birthday/festival offers, and custom coupon codes.', 'নির্দিষ্ট/শতাংশ ছাড়, ফ্রি পণ্য, জন্মদিন/উৎসব অফার এবং কাস্টম কুপন কোড সমর্থন করে।')}
                </p>
              </div>
              {isOwnerOrAdmin && (
                <ActionButton
                  variant="primary"
                  size="sm"
                  onClick={() => setShowRewardForm((v) => !v)}
                  icon={<Plus className="w-3.5 h-3.5" />}
                >
                  {bi('New Reward / Coupon', 'নতুন রিওয়ার্ড / কুপন')}
                </ActionButton>
              )}
            </div>

            {showRewardForm && (
              <form onSubmit={handleCreateReward} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-3 border-t border-slate-100 dark:border-[#243B70] text-xs">
                <input
                  required
                  type="text"
                  placeholder={bi('Reward title (e.g. Eid Festival 10% Off)', 'রিওয়ার্ডের নাম')}
                  value={rwTitle}
                  onChange={(e) => setRwTitle(e.target.value)}
                  className="px-3 py-2 rounded-[8px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
                />
                <select
                  value={rwType}
                  onChange={(e) => setRwType(e.target.value as LoyaltyRewardType)}
                  className="px-3 py-2 rounded-[8px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
                >
                  <option value="fixed_discount">{bi('Fixed Discount', 'নির্দিষ্ট ছাড়')}</option>
                  <option value="percentage_discount">{bi('Percentage Discount', 'শতাংশ ছাড়')}</option>
                  <option value="free_product">{bi('Free Product', 'ফ্রি পণ্য')}</option>
                  <option value="special_offer">{bi('Special Offer', 'বিশেষ অফার')}</option>
                  <option value="birthday_reward">{bi('Birthday Reward', 'জন্মদিন রিওয়ার্ড')}</option>
                  <option value="festival_reward">{bi('Festival Reward', 'উৎসব রিওয়ার্ড')}</option>
                  <option value="custom_coupon">{bi('Custom Coupon', 'কাস্টম কুপন')}</option>
                </select>
                <input
                  type="text"
                  placeholder={bi('Coupon Code (optional)', 'কুপন কোড (ঐচ্ছিক)')}
                  value={rwCoupon}
                  onChange={(e) => setRwCoupon(e.target.value.toUpperCase())}
                  className="px-3 py-2 rounded-[8px] font-mono bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
                />
                <input
                  type="number"
                  min={0}
                  placeholder={bi('Discount Value', 'ছাড়ের মান')}
                  value={rwDiscountVal}
                  onChange={(e) => setRwDiscountVal(Number(e.target.value) || 0)}
                  className="px-3 py-2 rounded-[8px] font-mono-num bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
                />
                <input
                  type="number"
                  min={0}
                  placeholder={bi('Points Cost', 'পয়েন্ট খরচ')}
                  value={rwPointsCost}
                  onChange={(e) => setRwPointsCost(Number(e.target.value) || 0)}
                  className="px-3 py-2 rounded-[8px] font-mono-num bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
                />
                <input
                  type="number"
                  min={0}
                  placeholder={bi('Min Purchase (৳)', 'সর্বনিম্ন ক্রয় (৳)')}
                  value={rwMinPurchase}
                  onChange={(e) => setRwMinPurchase(Number(e.target.value) || 0)}
                  className="px-3 py-2 rounded-[8px] font-mono-num bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
                />
                <input
                  type="number"
                  min={1}
                  placeholder={bi('Usage Limit (blank = unlimited)', 'ব্যবহার সীমা')}
                  value={rwUsageLimit}
                  onChange={(e) => setRwUsageLimit(e.target.value)}
                  className="px-3 py-2 rounded-[8px] font-mono-num bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
                />
                <input
                  type="date"
                  value={rwValidUntil}
                  onChange={(e) => setRwValidUntil(e.target.value)}
                  className="px-3 py-2 rounded-[8px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
                />
                <div className="sm:col-span-2 lg:col-span-4 flex justify-end gap-2">
                  <ActionButton variant="ghost" size="sm" onClick={() => setShowRewardForm(false)}>
                    {bi('Cancel', 'বাতিল')}
                  </ActionButton>
                  <ActionButton type="submit" variant="primary" size="sm">
                    {bi('Create Reward', 'রিওয়ার্ড তৈরি')}
                  </ActionButton>
                </div>
              </form>
            )}
          </section>

          <section className="ptv-card divide-y divide-slate-100 dark:divide-[#243B70]">
            {rewards.length === 0 ? (
              <div className="p-6 text-center text-xs text-[#64748B] dark:text-slate-400">
                {bi('No rewards or coupons configured yet.', 'এখনো কোনো রিওয়ার্ড বা কুপন তৈরি করা হয়নি।')}
              </div>
            ) : (
              rewards.map((rw) => (
                <div key={rw.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                  <div>
                    <div className="font-bold text-[#0F172A] dark:text-white">
                      {rw.title}
                      {rw.couponCode ? ` · ${rw.couponCode}` : ''}
                    </div>
                    <div className="text-[11px] text-[#64748B] dark:text-slate-400">
                      {rw.rewardType.replace(/_/g, ' ')} ·{' '}
                      {rw.rewardType === 'percentage_discount'
                        ? `${formatNum(rw.discountValue)}%`
                        : formatMoney(rw.discountValue)}
                      {` · ${bi('Min', 'সর্বনিম্ন')} ${formatMoney(rw.minPurchaseAmount)}`}
                      {rw.validUntil ? ` · ${bi('Expires', 'মেয়াদ')} ${formatDate(rw.validUntil)}` : ''}
                    </div>
                  </div>
                  <div className="text-right font-mono-num shrink-0">
                    <span className="font-bold text-[#0D9488] dark:text-[#22D3EE] block">
                      {rw.pointsCost > 0 ? `${formatNum(rw.pointsCost)} pts` : bi('Coupon / Offer', 'কুপন / অফার')}
                    </span>
                    <span className="text-[10.5px] text-[#64748B] dark:text-slate-400">
                      {bi('Used', 'ব্যবহৃত')}: {formatNum(rw.usageCount)}
                      {rw.usageLimit ? ` / ${formatNum(rw.usageLimit)}` : ''}
                    </span>
                  </div>
                </div>
              ))
            )}
          </section>
        </div>
      )}

      {/* REPORTS & EXPIRY TAB */}
      {activeTab === 'reports' && (
        <div className="space-y-4">
          <section className="ptv-card p-4 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                {bi('Loyalty Reports & Expiring Points', 'লয়্যালটি রিপোর্ট ও মেয়াদোত্তীর্ণ পয়েন্ট')}
              </h2>
              <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                {bi(
                  `Earned: ${formatNum(report.totalPointsEarned)} · Redeemed: ${formatNum(report.totalPointsRedeemed)} · Reversed: ${formatNum(report.totalPointsReversed)} · Expired: ${formatNum(report.totalPointsExpired)}`,
                  `অর্জিত: ${formatNum(report.totalPointsEarned)} · ব্যবহৃত: ${formatNum(report.totalPointsRedeemed)} · বাতিল: ${formatNum(report.totalPointsReversed)} · মেয়াদোত্তীর্ণ: ${formatNum(report.totalPointsExpired)}`
                )}
              </p>
            </div>
            <ActionButton
              variant="secondary"
              size="sm"
              onClick={handleExportReportCsv}
              icon={<Download className="w-3.5 h-3.5" />}
            >
              {bi('Export CSV', 'CSV এক্সপোর্ট')}
            </ActionButton>
          </section>

          <section className="ptv-card overflow-hidden">
            <div className="p-4 border-b border-[#DCE6F5] dark:border-[#243B70]">
              <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
                {bi('Upcoming Expiring Point Batches', 'শীঘ্রই মেয়াদ শেষ হতে যাওয়া পয়েন্ট')}
              </h3>
            </div>
            {report.expiringBatches.length === 0 ? (
              <div className="p-4 text-xs text-[#64748B] dark:text-slate-400">
                {bi('No points expiring within the configured notification window.', 'নির্ধারিত সময়ের মধ্যে কোনো পয়েন্টের মেয়াদ শেষ হচ্ছে না।')}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[540px] text-left text-xs border-collapse">
                  <thead className="bg-slate-50 dark:bg-[#0D1736] border-b border-[#DCE6F5] dark:border-[#243B70] text-[#475569] dark:text-slate-300 font-semibold">
                    <tr>
                      <th className="py-2.5 px-3">{bi('Customer', 'গ্রাহক')}</th>
                      <th className="py-2.5 px-3">{bi('Expiry Date', 'মেয়াদ শেষের তারিখ')}</th>
                      <th className="py-2.5 px-3 text-right">{bi('Remaining Pts', 'অবশিষ্ট পয়েন্ট')}</th>
                      <th className="py-2.5 px-3 text-right">{bi('Value', 'মূল্য')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#1E315F]">
                    {report.expiringBatches.map((b) => (
                      <tr key={b.id}>
                        <td className="py-2 px-3">
                          <span className="font-semibold text-[#0F172A] dark:text-white block">{b.customerName}</span>
                          <span className="text-[10.5px] font-mono-num text-[#64748B] dark:text-slate-400">{b.customerMobile}</span>
                        </td>
                        <td className="py-2 px-3 text-amber-700 dark:text-amber-400 font-semibold">
                          {b.expiryDate ? formatDate(b.expiryDate) : '—'}
                        </td>
                        <td className="py-2 px-3 text-right font-mono-num font-bold">{formatNum(b.remainingPoints)}</td>
                        <td className="py-2 px-3 text-right font-mono-num">
                          {formatMoney(b.remainingPoints * loyaltySettings.pointRedemptionValue)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* SETTINGS TAB */}
      {activeTab === 'settings' && (
        <LoyaltySettingsPanel
          settings={loyaltySettings}
          categories={availableCategories}
          canEdit={isOwnerOrAdmin}
          storageNotice={storageNotice}
          onSave={handleSaveSettings}
        />
      )}

      <CustomerLoyaltyCardModal
        isOpen={Boolean(cardTarget)}
        onClose={() => setCardTarget(null)}
        summary={cardTarget}
        settings={loyaltySettings}
        shopName={biz.shopName}
        branchName={biz.branchName}
        shopMobile={biz.mobile}
      />
    </div>
  );
};
