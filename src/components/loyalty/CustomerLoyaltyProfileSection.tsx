import React, { useEffect, useMemo, useState } from 'react';
import { Customer, Sale } from '../../types';
import {
  LoyaltyCustomerProfile,
  LoyaltyPointAllocation,
  LoyaltyReward,
  LoyaltySettings,
  LoyaltyStorageMode,
  LoyaltyTransaction,
} from '../../types/loyalty';
import { loyaltyService } from '../../services/loyaltyService';
import { computeCustomerLoyaltySummary, createDefaultLoyaltySettings } from '../../utils/loyaltyEngine';
import { useTranslation } from '../../i18n';
import { ActionButton } from '../ui';
import { CustomerLoyaltyCardModal } from './CustomerLoyaltyCardModal';
import { Award, CreditCard, Gift } from 'lucide-react';

interface CustomerLoyaltyProfileSectionProps {
  businessId: string;
  customer: Customer;
  sales: Sale[];
  activeBranchId?: string;
  shopName: string;
  branchName?: string;
  shopMobile?: string;
}

export const CustomerLoyaltyProfileSection: React.FC<CustomerLoyaltyProfileSectionProps> = ({
  businessId,
  customer,
  sales,
  activeBranchId,
  shopName,
  branchName,
  shopMobile,
}) => {
  const { bi, formatNum, formatMoney, formatDate } = useTranslation();
  const [settings, setSettings] = useState<LoyaltySettings>(() => createDefaultLoyaltySettings(businessId));
  const [transactions, setTransactions] = useState<LoyaltyTransaction[]>([]);
  const [allocations, setAllocations] = useState<LoyaltyPointAllocation[]>([]);
  const [profiles, setProfiles] = useState<LoyaltyCustomerProfile[]>([]);
  const [rewards, setRewards] = useState<LoyaltyReward[]>([]);
  const [storageMode, setStorageMode] = useState<LoyaltyStorageMode>('supabase');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [cardOpen, setCardOpen] = useState(false);

  useEffect(() => {
    let active = true;
    setLoadError(null);
    void loyaltyService
      .loadBundle(businessId)
      .then((bundle) => {
        if (!active) return;
        setSettings(bundle.settings);
        setTransactions(bundle.transactions);
        setAllocations(bundle.allocations);
        setProfiles(bundle.profiles);
        setRewards(bundle.rewards.filter((r) => r.isActive));
        setStorageMode(bundle.storageMode);
      })
      .catch((err: any) => {
        if (!active) return;
        setLoadError(err?.message || bi('Could not load loyalty points from cloud.', 'ক্লাউড থেকে লয়্যালটি পয়েন্ট লোড করা যায়নি।'));
      });
    return () => {
      active = false;
    };
  }, [businessId, customer.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const summary = useMemo(
    () =>
      computeCustomerLoyaltySummary({
        customer,
        transactions,
        allocations,
        profiles,
        sales,
        settings,
        activeBranchId,
      }),
    [customer, transactions, allocations, profiles, sales, settings, activeBranchId]
  );

  const eligibleRewards = rewards.filter((r) => r.pointsCost <= summary.availableBalance);

  return (
    <div className="p-3.5 rounded-xl bg-teal-50/50 dark:bg-[#0D1736] border border-teal-200/80 dark:border-[#243B70] space-y-2.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-bold text-[#0F172A] dark:text-white">
          <Award className="w-4 h-4 text-[#0D9488]" />
          <span>{bi('Customer Loyalty Status', 'গ্রাহক লয়্যালটি অবস্থা')}</span>
          <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
            · {bi(summary.vipTierLabel, summary.vipTierLabelBn)}
          </span>
        </div>
        <ActionButton
          variant="outline"
          size="sm"
          onClick={() => setCardOpen(true)}
          icon={<CreditCard className="w-3.5 h-3.5" />}
        >
          {bi('Loyalty Card', 'লয়্যালটি কার্ড')}
        </ActionButton>
      </div>

      {(loadError || storageMode === 'cloud_migration_required') && (
        <div className="p-2 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 text-[11px] text-amber-800 dark:text-amber-300">
          {loadError ||
            bi(
              'Loyalty database update is pending in Supabase. Showing read-only local data.',
              'সুপাবেজে লয়্যালটি ডাটাবেজ আপডেট অপেক্ষমান। শুধুমাত্র পঠনযোগ্য স্থানীয় তথ্য দেখানো হচ্ছে।'
            )}
        </div>
      )}

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
        <div className="p-2 rounded-lg bg-white dark:bg-[#101B3F] border border-teal-100 dark:border-[#243B70]">
          <span className="text-[#64748B] dark:text-slate-400 block">{bi('Available Pts', 'ব্যবহারযোগ্য পয়েন্ট')}</span>
          <span className="font-mono-num font-bold text-sm text-[#0D9488] dark:text-[#22D3EE]">
            {formatNum(summary.availableBalance)}
          </span>
        </div>
        <div className="p-2 rounded-lg bg-white dark:bg-[#101B3F] border border-teal-100 dark:border-[#243B70]">
          <span className="text-[#64748B] dark:text-slate-400 block">{bi('Lifetime Earned', 'মোট অর্জিত')}</span>
          <span className="font-mono-num font-bold text-sm text-emerald-700 dark:text-emerald-400">
            {formatNum(summary.lifetimeEarned)}
          </span>
        </div>
        <div className="p-2 rounded-lg bg-white dark:bg-[#101B3F] border border-teal-100 dark:border-[#243B70]">
          <span className="text-[#64748B] dark:text-slate-400 block">{bi('Redeemed', 'ব্যবহৃত')}</span>
          <span className="font-mono-num font-bold text-sm text-[#1D4ED8] dark:text-[#60A5FA]">
            {formatNum(summary.lifetimeRedeemed)}
          </span>
        </div>
        <div className="p-2 rounded-lg bg-white dark:bg-[#101B3F] border border-teal-100 dark:border-[#243B70]">
          <span className="text-[#64748B] dark:text-slate-400 block">{bi('Expiring Soon', 'মেয়াদোত্তীর্ণ হচ্ছে')}</span>
          <span className="font-mono-num font-bold text-sm text-amber-700 dark:text-amber-400">
            {formatNum(summary.expiringSoonPoints)}
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#475569] dark:text-slate-300">
        <span>
          {bi('Card', 'কার্ড')}: <strong className="font-mono-num">{summary.loyaltyCardCode}</strong> ·{' '}
          {bi('Value', 'মূল্য')}: <strong className="font-mono-num">{formatMoney(summary.availableBalance * settings.pointRedemptionValue)}</strong>
        </span>
        {summary.lastPurchaseDate && (
          <span>
            {bi('Last purchase', 'সর্বশেষ ক্রয়')}: {formatDate(summary.lastPurchaseDate)}
          </span>
        )}
      </div>

      {eligibleRewards.length > 0 && (
        <div className="text-[11px] text-teal-800 dark:text-teal-300 flex items-center gap-1.5">
          <Gift className="w-3.5 h-3.5 shrink-0" />
          <span>
            {bi(`${eligibleRewards.length} reward(s) available for this customer`, `এই গ্রাহকের জন্য ${formatNum(eligibleRewards.length)}টি রিওয়ার্ড পাওয়া যাচ্ছে`)}
          </span>
        </div>
      )}

      {summary.transactions.length > 0 && (
        <div className="max-h-32 overflow-y-auto border border-teal-100 dark:border-[#243B70] rounded-lg divide-y divide-teal-100/70 dark:divide-[#1E315F] bg-white dark:bg-[#101B3F]">
          {summary.transactions.slice(0, 8).map((tx) => (
            <div key={tx.id} className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px]">
              <span className="text-[#475569] dark:text-slate-300 truncate">
                {formatDate(tx.createdAt)} · {tx.transactionType.replace('_', ' ')}
              </span>
              <span className={`font-mono-num font-bold shrink-0 ${tx.points >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
                {tx.points > 0 ? `+${formatNum(tx.points)}` : formatNum(tx.points)}
              </span>
            </div>
          ))}
        </div>
      )}

      <CustomerLoyaltyCardModal
        isOpen={cardOpen}
        onClose={() => setCardOpen(false)}
        summary={summary}
        settings={settings}
        shopName={shopName}
        branchName={branchName}
        shopMobile={shopMobile}
      />
    </div>
  );
};
