import React, { useEffect, useState } from 'react';
import {
  LoyaltyPartialPaymentRule,
  LoyaltyRemainderMode,
  LoyaltyReversalShortfallPolicy,
  LoyaltyScope,
  LoyaltySettings,
  VipTierConfig,
} from '../../types/loyalty';
import { useTranslation } from '../../i18n';
import { ActionButton } from '../ui';
import { Award, Lock, Save } from 'lucide-react';

interface LoyaltySettingsPanelProps {
  settings: LoyaltySettings;
  categories: string[];
  canEdit: boolean;
  storageNotice?: string | null;
  onSave: (next: LoyaltySettings) => Promise<void>;
}

const PAYMENT_METHODS = ['cash', 'bkash', 'nagad', 'rocket', 'card', 'bank', 'mixed'];

export const LoyaltySettingsPanel: React.FC<LoyaltySettingsPanelProps> = ({
  settings,
  categories,
  canEdit,
  storageNotice,
  onSave,
}) => {
  const { bi, formatNum } = useTranslation();
  const [draft, setDraft] = useState<LoyaltySettings>(settings);
  const [isSaving, setIsSaving] = useState(false);
  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    setDraft(settings);
  }, [settings]);

  const togglePaymentMethod = (method: string) => {
    setDraft((prev) => {
      const exists = prev.eligiblePaymentMethods.includes(method);
      return {
        ...prev,
        eligiblePaymentMethods: exists
          ? prev.eligiblePaymentMethods.filter((m) => m !== method)
          : [...prev.eligiblePaymentMethods, method],
      };
    });
  };

  const toggleCategory = (cat: string) => {
    setDraft((prev) => {
      const exists = prev.eligibleCategories.includes(cat);
      return {
        ...prev,
        eligibleCategories: exists
          ? prev.eligibleCategories.filter((c) => c !== cat)
          : [...prev.eligibleCategories, cat],
      };
    });
  };

  const updateTier = (idx: number, patch: Partial<VipTierConfig>) => {
    setDraft((prev) => ({
      ...prev,
      vipTiers: prev.vipTiers.map((t, i) => (i === idx ? { ...t, ...patch } : t)),
    }));
  };

  const handleSave = async () => {
    if (!canEdit || isSaving) return;
    setMessage(null);
    if (draft.earnSpendUnit <= 0 || draft.earnPointsPerUnit <= 0) {
      setMessage({ tone: 'error', text: bi('Earning rate values must be positive.', 'পয়েন্ট অর্জনের হার শূন্যের বেশি হতে হবে।') });
      return;
    }
    if (draft.expiryMonths < 1 || draft.expiryMonths > 120) {
      setMessage({ tone: 'error', text: bi('Expiry must be between 1 and 120 months.', 'মেয়াদ ১ থেকে ১২০ মাসের মধ্যে হতে হবে।') });
      return;
    }
    if (draft.pointRedemptionValue <= 0) {
      setMessage({ tone: 'error', text: bi('Point redemption value must be greater than zero.', 'পয়েন্টের মূল্য শূন্যের বেশি হতে হবে।') });
      return;
    }
    setIsSaving(true);
    try {
      await onSave(draft);
      setMessage({
        tone: 'success',
        text: bi(
          'Loyalty settings saved. Historical transactions keep their original applied rules.',
          'লয়্যালটি সেটিংস সংরক্ষিত হয়েছে। পূর্বের লেনদেনের নিয়ম অপরিবর্তিত থাকবে।'
        ),
      });
    } catch (err: any) {
      setMessage({ tone: 'error', text: err?.message || bi('Failed to save settings.', 'সেটিংস সংরক্ষণ ব্যর্থ হয়েছে।') });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <section className="ptv-card p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-100 dark:border-[#243B70]">
          <div>
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-white flex items-center gap-2">
              <Award className="w-4 h-4 text-[#0D9488] dark:text-[#22D3EE]" />
              <span>{bi('Customer Loyalty Program Settings', 'গ্রাহক লয়্যালটি প্রোগ্রাম সেটিংস')}</span>
            </h2>
            <p className="text-[11px] text-[#64748B] dark:text-slate-400 mt-0.5">
              {bi(
                'All rules are stored in the database and loaded dynamically. Changing rules never rewrites past ledger entries.',
                'সকল নিয়ম ডাটাবেজে সংরক্ষিত থাকে। নিয়ম পরিবর্তন করলে পূর্ববর্তী লেনদেন কখনো পরিবর্তিত হয় না।'
              )}
            </p>
          </div>
          {!canEdit && (
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
              <Lock className="w-3.5 h-3.5" />
              <span>{bi('Owner / Super Admin Only', 'শুধু মালিক / অ্যাডমিন')}</span>
            </span>
          )}
        </div>

        {storageNotice && (
          <div className="p-3 rounded-[10px] bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 text-[11.5px] text-amber-800 dark:text-amber-300">
            {storageNotice}
          </div>
        )}

        {/* Enable & Scope */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <label className="flex items-center justify-between p-3 rounded-[10px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] cursor-pointer">
            <div>
              <span className="font-bold text-[#0F172A] dark:text-white block">
                {bi('Enable Loyalty Program', 'লয়্যালটি প্রোগ্রাম চালু করুন')}
              </span>
              <span className="text-[11px] text-[#64748B] dark:text-slate-400">
                {bi('Toggle earning and redemption across POS & customer profiles', 'POS ও গ্রাহক প্রোফাইলে পয়েন্ট অর্জন ও রিডিম চালু/বন্ধ করুন')}
              </span>
            </div>
            <input
              type="checkbox"
              disabled={!canEdit}
              checked={draft.enabled}
              onChange={(e) => setDraft((p) => ({ ...p, enabled: e.target.checked }))}
              className="w-4 h-4 accent-[#0D9488]"
            />
          </label>

          <div className="p-3 rounded-[10px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70]">
            <label className="font-bold text-[#0F172A] dark:text-white block mb-1">
              {bi('Loyalty Scope', 'লয়্যালটি পরিধি')}
            </label>
            <select
              disabled={!canEdit}
              value={draft.scope}
              onChange={(e) => setDraft((p) => ({ ...p, scope: e.target.value as LoyaltyScope }))}
              className="w-full px-2.5 py-1.5 rounded-[8px] bg-white dark:bg-[#101B3F] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
            >
              <option value="business_wide">{bi('Business-wide (All branches)', 'সম্পূর্ণ ব্যবসা (সকল শাখা)')}</option>
              <option value="branch_specific">{bi('Branch-specific (Isolated per branch)', 'শাখাভিত্তিক (প্রতি শাখা আলাদা)')}</option>
            </select>
          </div>
        </div>

        {/* Earning & Expiry */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div>
            <label className="block text-[11px] font-semibold text-[#334155] dark:text-slate-300 mb-1">
              {bi('Eligible Spend (৳)', 'যোগ্য ক্রয় (৳)')}
            </label>
            <input
              type="number"
              min={1}
              disabled={!canEdit}
              value={draft.earnSpendUnit}
              onChange={(e) => setDraft((p) => ({ ...p, earnSpendUnit: Number(e.target.value) || 100 }))}
              className="w-full px-3 py-1.5 rounded-[8px] font-mono-num bg-white dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[#334155] dark:text-slate-300 mb-1">
              {bi('Points Earned per Unit', 'প্রতি ইউনিটে পয়েন্ট')}
            </label>
            <input
              type="number"
              min={1}
              disabled={!canEdit}
              value={draft.earnPointsPerUnit}
              onChange={(e) => setDraft((p) => ({ ...p, earnPointsPerUnit: Number(e.target.value) || 1 }))}
              className="w-full px-3 py-1.5 rounded-[8px] font-mono-num bg-white dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[#334155] dark:text-slate-300 mb-1">
              {bi('Remainder Handling', 'অবশিষ্ট টাকার নিয়ম')}
            </label>
            <select
              disabled={!canEdit}
              value={draft.remainderMode}
              onChange={(e) => setDraft((p) => ({ ...p, remainderMode: e.target.value as LoyaltyRemainderMode }))}
              className="w-full px-2.5 py-1.5 rounded-[8px] bg-white dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
            >
              <option value="carry_forward">{bi('Carry forward remainder', 'অবশিষ্ট টাকা জমা রাখুন')}</option>
              <option value="floor_per_sale">{bi('Whole points per sale only', 'প্রতি বিক্রয়ে পূর্ণ পয়েন্ট')}</option>
            </select>
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[#334155] dark:text-slate-300 mb-1">
              {bi('Point Expiry (Months)', 'পয়েন্টের মেয়াদ (মাস)')}
            </label>
            <input
              type="number"
              min={1}
              max={120}
              disabled={!canEdit}
              value={draft.expiryMonths}
              onChange={(e) => setDraft((p) => ({ ...p, expiryMonths: Number(e.target.value) || 12 }))}
              className="w-full px-3 py-1.5 rounded-[8px] font-mono-num bg-white dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
            />
          </div>
        </div>

        {/* Redemption & Partial Payment Rules */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
          <div>
            <label className="block text-[11px] font-semibold text-[#334155] dark:text-slate-300 mb-1">
              {bi('1 Point Value (৳)', '১ পয়েন্টের মূল্য (৳)')}
            </label>
            <input
              type="number"
              min={0.01}
              step="0.1"
              disabled={!canEdit}
              value={draft.pointRedemptionValue}
              onChange={(e) => setDraft((p) => ({ ...p, pointRedemptionValue: Number(e.target.value) || 1 }))}
              className="w-full px-3 py-1.5 rounded-[8px] font-mono-num bg-white dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[#334155] dark:text-slate-300 mb-1">
              {bi('Min Redeem Pts', 'সর্বনিম্ন রিডিম')}
            </label>
            <input
              type="number"
              min={0}
              disabled={!canEdit}
              value={draft.minRedemptionPoints}
              onChange={(e) => setDraft((p) => ({ ...p, minRedemptionPoints: Math.max(0, Number(e.target.value) || 0) }))}
              className="w-full px-3 py-1.5 rounded-[8px] font-mono-num bg-white dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[#334155] dark:text-slate-300 mb-1">
              {bi('Max Pts / Invoice', 'সর্বোচ্চ পয়েন্ট/ইনভয়েস')}
            </label>
            <input
              type="number"
              min={0}
              disabled={!canEdit}
              placeholder={bi('Unlimited', 'সীমাহীন')}
              value={draft.maxRedemptionPointsPerInvoice ?? ''}
              onChange={(e) =>
                setDraft((p) => ({
                  ...p,
                  maxRedemptionPointsPerInvoice: e.target.value === '' ? null : Number(e.target.value),
                }))
              }
              className="w-full px-3 py-1.5 rounded-[8px] font-mono-num bg-white dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-[#334155] dark:text-slate-300 mb-1">
              {bi('Max % / Invoice', 'সর্বোচ্চ %/ইনভয়েস')}
            </label>
            <input
              type="number"
              min={0}
              max={100}
              disabled={!canEdit}
              value={draft.maxRedemptionPercentPerInvoice}
              onChange={(e) =>
                setDraft((p) => ({
                  ...p,
                  maxRedemptionPercentPerInvoice: Math.min(100, Math.max(0, Number(e.target.value) || 0)),
                }))
              }
              className="w-full px-3 py-1.5 rounded-[8px] font-mono-num bg-white dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
            />
          </div>
          <div className="col-span-2 lg:col-span-1">
            <label className="block text-[11px] font-semibold text-[#334155] dark:text-slate-300 mb-1">
              {bi('Partial Payment Rule', 'আংশিক পরিশোধ নিয়ম')}
            </label>
            <select
              disabled={!canEdit}
              value={draft.partialPaymentRule}
              onChange={(e) => setDraft((p) => ({ ...p, partialPaymentRule: e.target.value as LoyaltyPartialPaymentRule }))}
              className="w-full px-2.5 py-1.5 rounded-[8px] bg-white dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
            >
              <option value="paid_only">{bi('Paid amount only', 'শুধু পরিশোধিত টাকা')}</option>
              <option value="proportional_paid">{bi('Proportional to paid', 'পরিশোধের অনুপাতে')}</option>
              <option value="full_invoice">{bi('Full invoice total', 'সম্পূর্ণ ইনভয়েস')}</option>
            </select>
          </div>
        </div>

        {/* Return Reversal Shortfall Policy */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
          <div className="p-3 rounded-[10px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70]">
            <label className="font-bold text-[#0F172A] dark:text-white block mb-1">
              {bi('Return After Redemption Policy', 'রিডিমের পর রিটার্ন নীতি')}
            </label>
            <select
              disabled={!canEdit}
              value={draft.reversalShortfallPolicy || 'record_debt'}
              onChange={(e) =>
                setDraft((p) => ({
                  ...p,
                  reversalShortfallPolicy: e.target.value as LoyaltyReversalShortfallPolicy,
                }))
              }
              className="w-full px-2.5 py-1.5 rounded-[8px] bg-white dark:bg-[#101B3F] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
            >
              <option value="record_debt">
                {bi('Record point debt (offset on future earns)', 'পয়েন্ট ঋণ হিসেবে রাখুন (পরবর্তী অর্জনে সমন্বয়)')}
              </option>
              <option value="cap_at_available">
                {bi('Cap reversal at available balance (no debt)', 'বর্তমান ব্যালেন্স পর্যন্ত কর্তন (ঋণ নেই)')}
              </option>
            </select>
          </div>
        </div>

        {/* Eligible Payment Methods & Categories */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs pt-2 border-t border-slate-100 dark:border-[#243B70]">
          <div>
            <div className="font-semibold text-[#334155] dark:text-slate-300 mb-1.5">
              {bi('Eligible Payment Methods', 'যোগ্য পেমেন্ট মাধ্যম')}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {PAYMENT_METHODS.map((pm) => {
                const active = draft.eligiblePaymentMethods.includes(pm);
                return (
                  <button
                    key={pm}
                    type="button"
                    disabled={!canEdit}
                    onClick={() => togglePaymentMethod(pm)}
                    className={`px-2.5 py-1 rounded-[8px] border text-[11px] font-semibold uppercase cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#0D9488] text-white border-[#0D9488]'
                        : 'bg-slate-50 dark:bg-[#0D1736] text-[#475569] dark:text-slate-300 border-[#DCE6F5] dark:border-[#243B70]'
                    }`}
                  >
                    {pm}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <div className="font-semibold text-[#334155] dark:text-slate-300 mb-1.5">
              {bi('Eligible Categories (empty = all)', 'যোগ্য ক্যাটাগরি (খালি = সব)')}
            </div>
            <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
              {categories.length === 0 ? (
                <span className="text-[11px] text-[#64748B] dark:text-slate-400">
                  {bi('All product categories are currently eligible.', 'সকল ক্যাটাগরি বর্তমানে যোগ্য।')}
                </span>
              ) : (
                categories.map((cat) => {
                  const active = draft.eligibleCategories.includes(cat);
                  return (
                    <button
                      key={cat}
                      type="button"
                      disabled={!canEdit}
                      onClick={() => toggleCategory(cat)}
                      className={`px-2.5 py-1 rounded-[8px] border text-[11px] font-semibold cursor-pointer transition-colors ${
                        active
                          ? 'bg-[#101B3F] dark:bg-[#1D4ED8] text-white border-[#101B3F] dark:border-[#1D4ED8]'
                          : 'bg-slate-50 dark:bg-[#0D1736] text-[#475569] dark:text-slate-300 border-[#DCE6F5] dark:border-[#243B70]'
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* Expiry Notification */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-2 border-t border-slate-100 dark:border-[#243B70]">
          <label className="flex items-center justify-between p-2.5 rounded-[8px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] cursor-pointer">
            <span className="font-semibold text-[#0F172A] dark:text-white">
              {bi('Expiry Reminder Notifications', 'মেয়াদ শেষের সতর্কতা বিজ্ঞপ্তি')}
            </span>
            <input
              type="checkbox"
              disabled={!canEdit}
              checked={draft.expiryNotificationEnabled}
              onChange={(e) => setDraft((p) => ({ ...p, expiryNotificationEnabled: e.target.checked }))}
              className="w-4 h-4 accent-[#0D9488]"
            />
          </label>
          <div className="flex items-center gap-2 text-xs">
            <label className="font-semibold text-[#334155] dark:text-slate-300 whitespace-nowrap">
              {bi('Notify before (days)', 'কত দিন আগে সতর্ক করবে')}
            </label>
            <input
              type="number"
              min={1}
              max={180}
              disabled={!canEdit}
              value={draft.expiryNotificationDays}
              onChange={(e) => setDraft((p) => ({ ...p, expiryNotificationDays: Math.max(1, Number(e.target.value) || 30) }))}
              className="w-20 px-2.5 py-1.5 rounded-[8px] font-mono-num bg-white dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
            />
          </div>
        </div>
      </section>

      {/* VIP Tiers Configuration */}
      <section className="ptv-card p-4 sm:p-5 space-y-3">
        <div>
          <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">
            {bi('VIP Membership Tiers', 'VIP সদস্যপদ স্তরসমূহ')}
          </h3>
          <p className="text-[11px] text-[#64748B] dark:text-slate-400">
            {bi('Configure spend thresholds, bonus multipliers, discounts, validity, and downgrade rules.', 'ক্রয়ের সীমা, বোনাস গুণক, ছাড়, মেয়াদ ও ডাউনগ্রেড নিয়ম নির্ধারণ করুন।')}
          </p>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-xs border-collapse">
            <thead className="bg-slate-50 dark:bg-[#0D1736] border-b border-[#DCE6F5] dark:border-[#243B70] text-[#475569] dark:text-slate-300 font-semibold">
              <tr>
                <th className="py-2 px-3">{bi('Tier', 'স্তর')}</th>
                <th className="py-2 px-3">{bi('Min Spend (৳)', 'সর্বনিম্ন ক্রয় (৳)')}</th>
                <th className="py-2 px-3">{bi('Multiplier', 'বোনাস গুণক')}</th>
                <th className="py-2 px-3">{bi('Discount %', 'ছাড় %')}</th>
                <th className="py-2 px-3">{bi('Validity (mo)', 'মেয়াদ (মাস)')}</th>
                <th className="py-2 px-3">{bi('Downgrade', 'ডাউনগ্রেড')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-[#1E315F]">
              {draft.vipTiers.map((tier, idx) => (
                <tr key={tier.key}>
                  <td className="py-2 px-3 font-bold text-[#0F172A] dark:text-white">
                    {bi(tier.label, tier.labelBn)}
                  </td>
                  <td className="py-2 px-3">
                    <input
                      type="number"
                      min={0}
                      disabled={!canEdit || tier.key === 'regular'}
                      value={tier.minLifetimeSpend}
                      onChange={(e) => updateTier(idx, { minLifetimeSpend: Math.max(0, Number(e.target.value) || 0) })}
                      className="w-24 px-2 py-1 rounded-md font-mono-num bg-white dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white disabled:opacity-60"
                    />
                  </td>
                  <td className="py-2 px-3">
                    <input
                      type="number"
                      min={1}
                      step="0.05"
                      disabled={!canEdit}
                      value={tier.bonusMultiplier}
                      onChange={(e) => updateTier(idx, { bonusMultiplier: Math.max(1, Number(e.target.value) || 1) })}
                      className="w-20 px-2 py-1 rounded-md font-mono-num bg-white dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
                    />
                  </td>
                  <td className="py-2 px-3">
                    <input
                      type="number"
                      min={0}
                      max={50}
                      disabled={!canEdit}
                      value={tier.discountPercent}
                      onChange={(e) => updateTier(idx, { discountPercent: Math.min(50, Math.max(0, Number(e.target.value) || 0)) })}
                      className="w-16 px-2 py-1 rounded-md font-mono-num bg-white dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
                    />
                  </td>
                  <td className="py-2 px-3">
                    <input
                      type="number"
                      min={1}
                      max={60}
                      disabled={!canEdit}
                      value={tier.validityMonths}
                      onChange={(e) => updateTier(idx, { validityMonths: Math.max(1, Number(e.target.value) || 12) })}
                      className="w-16 px-2 py-1 rounded-md font-mono-num bg-white dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
                    />
                  </td>
                  <td className="py-2 px-3">
                    <input
                      type="checkbox"
                      disabled={!canEdit || tier.key === 'regular'}
                      checked={tier.allowDowngrade}
                      onChange={(e) => updateTier(idx, { allowDowngrade: e.target.checked })}
                      className="w-4 h-4 accent-[#0D9488]"
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-[#243B70]">
          <div className="text-[11px] text-[#64748B] dark:text-slate-400">
            {bi('Active rule preview', 'বর্তমান নিয়ম')}: ৳{formatNum(draft.earnSpendUnit)} = {formatNum(draft.earnPointsPerUnit)} pt · 1 pt = ৳{formatNum(draft.pointRedemptionValue)} · {formatNum(draft.expiryMonths)} mo
          </div>
          {canEdit && (
            <ActionButton
              variant="primary"
              size="sm"
              disabled={isSaving}
              onClick={handleSave}
              icon={<Save className="w-3.5 h-3.5" />}
            >
              {isSaving ? bi('Saving...', 'সংরক্ষণ হচ্ছে...') : bi('Save Loyalty Settings', 'সেটিংস সংরক্ষণ করুন')}
            </ActionButton>
          )}
        </div>

        {message && (
          <p className={`text-xs font-medium ${message.tone === 'success' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
            {message.text}
          </p>
        )}
      </section>
    </div>
  );
};
