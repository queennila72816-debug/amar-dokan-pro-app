import React from 'react';
import { LoyaltyCustomerSummary, LoyaltySettings } from '../../types/loyalty';
import { useTranslation } from '../../i18n';
import { Award, Gift } from 'lucide-react';

interface PosLoyaltyWidgetProps {
  settings: LoyaltySettings | null;
  summary: LoyaltyCustomerSummary | null;
  projectedPointsEarned: number;
  pointsToRedeem: number;
  onPointsToRedeemChange: (pts: number) => void;
  redeemError?: string | null;
  couponCode: string;
  onCouponCodeChange: (code: string) => void;
  onApplyCoupon: () => void;
  couponFeedback?: { tone: 'success' | 'error'; text: string } | null;
  canRedeem: boolean;
}

export const PosLoyaltyWidget: React.FC<PosLoyaltyWidgetProps> = ({
  settings,
  summary,
  projectedPointsEarned,
  pointsToRedeem,
  onPointsToRedeemChange,
  redeemError,
  couponCode,
  onCouponCodeChange,
  onApplyCoupon,
  couponFeedback,
  canRedeem,
}) => {
  const { bi, formatNum, formatMoney } = useTranslation();

  if (!settings || !settings.enabled || !summary) return null;

  const estimatedDiscount = Math.round(pointsToRedeem * settings.pointRedemptionValue * 100) / 100;

  return (
    <div className="p-2.5 rounded-xl bg-teal-50/70 dark:bg-[#0D1736] border border-teal-200 dark:border-[#243B70] space-y-2 text-[11px]">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-bold text-[#0F172A] dark:text-white min-w-0">
          <Award className="w-3.5 h-3.5 text-[#0D9488] shrink-0" />
          <span className="truncate">{bi(summary.vipTierLabel, summary.vipTierLabelBn)}</span>
          <span className="text-slate-400">·</span>
          <span className="font-mono-num text-[#0D9488] dark:text-[#22D3EE]">
            {formatNum(summary.availableBalance)} {bi('pts', 'পয়েন্ট')}
          </span>
        </div>
        {projectedPointsEarned > 0 && (
          <span className="font-mono-num font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
            +{formatNum(projectedPointsEarned)} {bi('earn', 'অর্জন')}
          </span>
        )}
      </div>

      {canRedeem && summary.availableBalance >= settings.minRedemptionPoints && (
        <div className="flex items-center gap-2">
          <label className="text-[#475569] dark:text-slate-300 whitespace-nowrap">
            {bi('Redeem pts:', 'রিডিম পয়েন্ট:')}
          </label>
          <input
            type="number"
            min={0}
            max={summary.availableBalance}
            value={pointsToRedeem || ''}
            placeholder="0"
            onChange={(e) => onPointsToRedeemChange(Math.max(0, Math.floor(Number(e.target.value) || 0)))}
            className="w-20 px-2 py-1 rounded-md font-mono-num bg-white dark:bg-[#101B3F] border border-teal-200 dark:border-[#243B70] text-[#0F172A] dark:text-white"
          />
          {estimatedDiscount > 0 && (
            <span className="font-mono-num font-bold text-emerald-700 dark:text-emerald-400">
              -{formatMoney(estimatedDiscount)}
            </span>
          )}
        </div>
      )}
      {redeemError && (
        <p className="text-[10.5px] text-rose-700 dark:text-rose-400 font-medium">{redeemError}</p>
      )}

      <div className="flex items-center gap-1.5 pt-1 border-t border-teal-200/60 dark:border-[#1E315F]">
        <Gift className="w-3.5 h-3.5 text-amber-600 shrink-0" />
        <input
          type="text"
          value={couponCode}
          onChange={(e) => onCouponCodeChange(e.target.value.toUpperCase())}
          placeholder={bi('Coupon code...', 'কুপন কোড...')}
          className="flex-1 min-w-0 px-2 py-1 rounded-md font-mono uppercase bg-white dark:bg-[#101B3F] border border-teal-200 dark:border-[#243B70] text-[#0F172A] dark:text-white"
        />
        <button
          type="button"
          onClick={onApplyCoupon}
          disabled={!couponCode.trim()}
          className="px-2.5 py-1 rounded-md bg-[#0D9488] text-white font-semibold disabled:opacity-50 cursor-pointer"
        >
          {bi('Apply', 'প্রয়োগ')}
        </button>
      </div>
      {couponFeedback && (
        <p className={`text-[10.5px] font-medium ${couponFeedback.tone === 'success' ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-700 dark:text-rose-400'}`}>
          {couponFeedback.text}
        </p>
      )}
    </div>
  );
};
