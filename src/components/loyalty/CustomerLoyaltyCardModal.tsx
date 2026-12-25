import React from 'react';
import { LoyaltyCustomerSummary, LoyaltySettings } from '../../types/loyalty';
import { useTranslation } from '../../i18n';
import { ActionButton } from '../ui';
import { Award, Printer, X } from 'lucide-react';

interface CustomerLoyaltyCardModalProps {
  isOpen: boolean;
  onClose: () => void;
  summary: LoyaltyCustomerSummary | null;
  settings: LoyaltySettings;
  shopName: string;
  branchName?: string;
  shopMobile?: string;
}

const TIER_GRADIENT: Record<string, string> = {
  regular: 'from-[#101B3F] via-[#1B2F68] to-[#0D9488]',
  silver: 'from-[#1E293B] via-[#475569] to-[#0F766E]',
  gold: 'from-[#101B3F] via-[#78350F] to-[#D97706]',
  platinum: 'from-[#0F172A] via-[#1E3A8A] to-[#0891B2]',
};

export const CustomerLoyaltyCardModal: React.FC<CustomerLoyaltyCardModalProps> = ({
  isOpen,
  onClose,
  summary,
  settings,
  shopName,
  branchName,
  shopMobile,
}) => {
  const { bi, formatNum, formatMoney, formatDate } = useTranslation();

  if (!isOpen || !summary) return null;

  const handlePrint = () => {
    if (typeof window !== 'undefined' && typeof window.print === 'function') {
      window.print();
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#101B3F]/75 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={bi('Customer Loyalty Card', 'গ্রাহক লয়্যালটি কার্ড')}
        className="bg-white dark:bg-[#101B3F] rounded-[16px] border border-[#DCE6F5] dark:border-[#243B70] shadow-2xl max-w-md w-full p-5 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold text-[#0F172A] dark:text-white flex items-center gap-2">
            <Award className="w-4 h-4 text-[#D97706]" />
            <span>{bi('Digital Loyalty Card', 'ডিজিটাল লয়্যালটি কার্ড')}</span>
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
            aria-label={bi('Close', 'বন্ধ করুন')}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Printable Membership Card */}
        <div
          id="printable-loyalty-card"
          className={`rounded-[14px] p-5 text-white bg-gradient-to-br ${TIER_GRADIENT[summary.vipTier] || TIER_GRADIENT.regular} shadow-lg space-y-4`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs uppercase tracking-widest text-teal-200 font-semibold">
                {shopName || 'PROTIVA'}
              </div>
              <div className="text-[11px] text-white/75 truncate">
                {settings.scope === 'branch_specific' && branchName
                  ? `${branchName} · ${bi('Branch Card', 'শাখা কার্ড')}`
                  : bi('All-Branch Loyalty Card', 'সকল শাখার লয়্যালটি কার্ড')}
              </div>
            </div>
            <div className="text-right shrink-0">
              <div className="text-[10px] uppercase tracking-wider text-amber-200">
                {bi('VIP Tier', 'VIP স্তর')}
              </div>
              <div className="text-sm font-extrabold text-amber-300">
                {bi(summary.vipTierLabel, summary.vipTierLabelBn)}
              </div>
            </div>
          </div>

          <div className="pt-1">
            <div className="text-[10px] uppercase tracking-wider text-white/70">
              {bi('Member Name', 'সদস্যের নাম')}
            </div>
            <div className="text-lg font-extrabold truncate">{summary.customerName}</div>
            <div className="text-xs font-mono-num text-white/85">{summary.customerMobile}</div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-3 border-t border-white/20">
            <div>
              <div className="text-[10px] uppercase tracking-wider text-white/70">
                {bi('Card Number', 'কার্ড নম্বর')}
              </div>
              <div className="font-mono-num font-bold text-sm tracking-wider">
                {summary.loyaltyCardCode}
              </div>
            </div>
            <div className="text-right">
              <div className="text-[10px] uppercase tracking-wider text-white/70">
                {bi('Available Points', 'ব্যবহারযোগ্য পয়েন্ট')}
              </div>
              <div className="font-mono-num font-extrabold text-xl text-teal-200">
                {formatNum(summary.availableBalance)}
              </div>
            </div>
          </div>

          <div className="flex items-center justify-between text-[10px] text-white/75 pt-1">
            <span>
              {bi('Value', 'মূল্য')}: {formatMoney(summary.availableBalance * settings.pointRedemptionValue)}
            </span>
            {summary.nextExpiryDate && (
              <span>
                {bi('Next expiry', 'পরবর্তী মেয়াদ')}: {formatDate(summary.nextExpiryDate)}
              </span>
            )}
          </div>
          {shopMobile && (
            <div className="text-[9.5px] text-white/60 text-center">
              {bi('Support', 'সহায়তা')}: {shopMobile}
            </div>
          )}
        </div>

        <div className="text-[11px] text-[#64748B] dark:text-slate-400 text-center">
          {bi(
            `Earn ${formatNum(settings.earnPointsPerUnit)} pt per ${formatMoney(settings.earnSpendUnit)} spent · Points valid for ${formatNum(settings.expiryMonths)} months.`,
            `প্রতি ${formatMoney(settings.earnSpendUnit)} ক্রয়ে ${formatNum(settings.earnPointsPerUnit)} পয়েন্ট · পয়েন্টের মেয়াদ ${formatNum(settings.expiryMonths)} মাস।`
          )}
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <ActionButton variant="ghost" size="sm" onClick={onClose}>
            {bi('Close', 'বন্ধ')}
          </ActionButton>
          <ActionButton
            variant="primary"
            size="sm"
            onClick={handlePrint}
            icon={<Printer className="w-3.5 h-3.5" />}
          >
            {bi('Print Card', 'কার্ড প্রিন্ট')}
          </ActionButton>
        </div>
      </div>
    </div>
  );
};
