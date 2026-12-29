import { Branch, Customer, Product, Sale } from '../types';
import {
  CouponValidationResult,
  LoyaltyBranchPerformanceRow,
  LoyaltyCustomerProfile,
  LoyaltyCustomerSummary,
  LoyaltyDashboardReport,
  LoyaltyEarnCalculation,
  LoyaltyPointAllocation,
  LoyaltyRedemptionValidation,
  LoyaltyReward,
  LoyaltyRewardRedemption,
  LoyaltyScope,
  LoyaltySettings,
  LoyaltyTransaction,
  VipTierConfig,
  VipTierKey,
} from '../types/loyalty';

export const DEFAULT_VIP_TIERS: VipTierConfig[] = [
  {
    key: 'regular',
    label: 'Regular',
    labelBn: 'রেগুলার',
    minLifetimeSpend: 0,
    bonusMultiplier: 1,
    discountPercent: 0,
    validityMonths: 12,
    allowDowngrade: false,
    benefits: 'Standard points earning and rewards access',
  },
  {
    key: 'silver',
    label: 'Silver',
    labelBn: 'সিলভার',
    minLifetimeSpend: 10000,
    bonusMultiplier: 1.15,
    discountPercent: 2,
    validityMonths: 12,
    allowDowngrade: true,
    benefits: '1.15x points multiplier and priority offers',
  },
  {
    key: 'gold',
    label: 'Gold',
    labelBn: 'গোল্ড',
    minLifetimeSpend: 30000,
    bonusMultiplier: 1.25,
    discountPercent: 5,
    validityMonths: 12,
    allowDowngrade: true,
    benefits: '1.25x points multiplier, birthday bonus, and VIP coupons',
  },
  {
    key: 'platinum',
    label: 'Platinum',
    labelBn: 'প্ল্যাটিনাম',
    minLifetimeSpend: 75000,
    bonusMultiplier: 1.5,
    discountPercent: 8,
    validityMonths: 12,
    allowDowngrade: true,
    benefits: '1.5x points multiplier, exclusive free gifts, and VIP support',
  },
];

export function createDefaultLoyaltySettings(businessId = ''): LoyaltySettings {
  return {
    businessId,
    enabled: true,
    scope: 'business_wide',
    earnSpendUnit: 100,
    earnPointsPerUnit: 1,
    remainderMode: 'carry_forward',
    expiryMonths: 12,
    pointRedemptionValue: 1,
    minRedemptionPoints: 10,
    maxRedemptionPointsPerInvoice: null,
    maxRedemptionPercentPerInvoice: 50,
    partialPaymentRule: 'paid_only',
    reversalShortfallPolicy: 'record_debt',
    eligiblePaymentMethods: ['cash', 'bkash', 'nagad', 'card', 'bank', 'rocket', 'mixed'],
    eligibleCategories: [],
    vipTiers: DEFAULT_VIP_TIERS.map((t) => ({ ...t })),
    expiryNotificationEnabled: true,
    expiryNotificationDays: 30,
  };
}

export function resolveScopeKey(scope: LoyaltyScope, branchId?: string | null): string {
  if (scope === 'branch_specific' && branchId && branchId !== 'all') {
    return branchId;
  }
  return 'business_wide';
}

export function generateLoyaltyCardCode(customerId: string): string {
  const clean = (customerId || 'MEMBER').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  return `PTV-${clean.slice(0, 8).padEnd(6, '0')}`;
}

export function addMonthsIso(baseDate: Date, months: number): string {
  const d = new Date(baseDate.getTime());
  d.setMonth(d.getMonth() + Math.max(1, Math.floor(months)));
  return d.toISOString();
}

const round2 = (n: number): number => Math.round((Number(n) || 0) * 100) / 100;

export function resolveVipTier(lifetimeSpend: number, tiers: VipTierConfig[]): VipTierConfig {
  const list = (tiers && tiers.length > 0 ? tiers : DEFAULT_VIP_TIERS)
    .slice()
    .sort((a, b) => b.minLifetimeSpend - a.minLifetimeSpend);
  return list.find((t) => lifetimeSpend >= t.minLifetimeSpend) || list[list.length - 1];
}

export function computeEligibleSaleAmount(params: {
  settings: LoyaltySettings;
  invoiceTotal: number;
  paidAmount: number;
  paymentMethod?: string;
  items?: { productId: string; total: number; category?: string }[];
  productsById?: Map<string, Product>;
  saleStatus?: Sale['status'];
}): number {
  const { settings, invoiceTotal, paidAmount, paymentMethod, items, productsById, saleStatus } = params;
  if (!settings.enabled) return 0;
  if (saleStatus === 'voided' || saleStatus === 'returned') return 0;
  if (invoiceTotal <= 0) return 0;

  // Payment method eligibility
  if (
    paymentMethod &&
    settings.eligiblePaymentMethods.length > 0 &&
    !settings.eligiblePaymentMethods.map((m) => m.toLowerCase()).includes(paymentMethod.toLowerCase())
  ) {
    return 0;
  }

  // Category eligibility
  let categoryEligibleTotal = invoiceTotal;
  if (settings.eligibleCategories.length > 0 && items && items.length > 0) {
    const allowedCats = new Set(settings.eligibleCategories.map((c) => c.trim().toLowerCase()));
    categoryEligibleTotal = items.reduce((sum, it) => {
      const cat = (it.category || productsById?.get(it.productId)?.category || '').trim().toLowerCase();
      return allowedCats.has(cat) ? sum + Math.max(0, Number(it.total || 0)) : sum;
    }, 0);
  }

  if (categoryEligibleTotal <= 0) return 0;

  const clampedPaid = Math.max(0, Math.min(invoiceTotal, paidAmount));
  if (settings.partialPaymentRule === 'full_invoice') {
    return round2(categoryEligibleTotal);
  }
  if (settings.partialPaymentRule === 'proportional_paid') {
    const ratio = invoiceTotal > 0 ? clampedPaid / invoiceTotal : 0;
    return round2(categoryEligibleTotal * ratio);
  }
  // Default: 'paid_only'
  return round2(Math.min(categoryEligibleTotal, clampedPaid));
}

export function calculatePointsToEarn(params: {
  settings: LoyaltySettings;
  eligibleAmount: number;
  pendingSpendCarry?: number;
  vipTier?: VipTierConfig;
  now?: Date;
}): LoyaltyEarnCalculation {
  const { settings, vipTier } = params;
  const now = params.now || new Date();
  const unit = Math.max(0.01, Number(settings.earnSpendUnit || 100));
  const pointsPerUnit = Math.max(0, Number(settings.earnPointsPerUnit || 1));
  const carryIn = settings.remainderMode === 'carry_forward' ? Math.max(0, Number(params.pendingSpendCarry || 0)) : 0;
  const cleanEligible = Math.max(0, round2(params.eligibleAmount));
  const totalEligibleWithCarry = round2(cleanEligible + carryIn);

  if (!settings.enabled || totalEligibleWithCarry <= 0 || pointsPerUnit <= 0) {
    return {
      eligibleAmount: cleanEligible,
      carryIn,
      totalEligibleWithCarry,
      basePoints: 0,
      bonusPoints: 0,
      totalPointsEarned: 0,
      carryOut: settings.remainderMode === 'carry_forward' ? totalEligibleWithCarry : 0,
      multiplier: vipTier?.bonusMultiplier || 1,
      expiryDate: addMonthsIso(now, settings.expiryMonths),
    };
  }

  const wholeUnits = Math.floor(totalEligibleWithCarry / unit);
  const basePoints = Math.floor(wholeUnits * pointsPerUnit);
  const multiplier = Math.max(1, Number(vipTier?.bonusMultiplier || 1));
  const totalWithMultiplier = Math.floor(basePoints * multiplier);
  const bonusPoints = Math.max(0, totalWithMultiplier - basePoints);
  const carryOut =
    settings.remainderMode === 'carry_forward'
      ? round2(totalEligibleWithCarry - wholeUnits * unit)
      : 0;

  return {
    eligibleAmount: cleanEligible,
    carryIn,
    totalEligibleWithCarry,
    basePoints,
    bonusPoints,
    totalPointsEarned: totalWithMultiplier,
    carryOut,
    multiplier,
    expiryDate: addMonthsIso(now, settings.expiryMonths),
  };
}

export function calculateReturnReversalPoints(params: {
  originalPointsEarned: number;
  originalSaleTotal: number;
  refundedAmount: number;
  isFullReturnOrVoid: boolean;
  alreadyReversedPoints?: number;
}): number {
  const earned = Math.max(0, Number(params.originalPointsEarned || 0));
  const alreadyReversed = Math.max(0, Number(params.alreadyReversedPoints || 0));
  const remainingReversible = Math.max(0, earned - alreadyReversed);
  if (remainingReversible <= 0) return 0;

  if (params.isFullReturnOrVoid || params.originalSaleTotal <= 0) {
    return Math.floor(remainingReversible);
  }

  const ratio = Math.min(1, Math.max(0, params.refundedAmount / params.originalSaleTotal));
  const computed = Math.round(earned * ratio);
  return Math.min(Math.floor(remainingReversible), Math.max(0, computed));
}

export function validatePointsRedemption(params: {
  settings: LoyaltySettings;
  availableBalance: number;
  requestedPoints: number;
  invoiceTotal: number;
}): LoyaltyRedemptionValidation {
  const { settings, availableBalance, invoiceTotal } = params;
  const pts = Math.floor(Number(params.requestedPoints || 0));

  if (!settings.enabled) {
    return {
      ok: false,
      pointsToRedeem: 0,
      discountAmount: 0,
      errorCode: 'disabled',
      message: 'Loyalty program is currently disabled.',
      messageBn: 'লয়্যালটি প্রোগ্রাম বর্তমানে বন্ধ রয়েছে।',
    };
  }
  if (pts <= 0) {
    return {
      ok: false,
      pointsToRedeem: 0,
      discountAmount: 0,
      errorCode: 'zero_points',
      message: 'Enter a valid number of points to redeem.',
      messageBn: 'রিডিম করার জন্য সঠিক পয়েন্ট সংখ্যা দিন।',
    };
  }
  if (pts < settings.minRedemptionPoints) {
    return {
      ok: false,
      pointsToRedeem: pts,
      discountAmount: 0,
      errorCode: 'below_minimum',
      message: `Minimum redemption is ${settings.minRedemptionPoints} points.`,
      messageBn: `সর্বনিম্ন ${settings.minRedemptionPoints} পয়েন্ট রিডিম করতে হবে।`,
    };
  }
  if (pts > availableBalance) {
    return {
      ok: false,
      pointsToRedeem: pts,
      discountAmount: 0,
      errorCode: 'insufficient_balance',
      message: 'Insufficient non-expired loyalty points balance.',
      messageBn: 'মেয়াদসহ পর্যাপ্ত লয়্যালটি পয়েন্ট নেই।',
    };
  }
  if (settings.maxRedemptionPointsPerInvoice && pts > settings.maxRedemptionPointsPerInvoice) {
    return {
      ok: false,
      pointsToRedeem: pts,
      discountAmount: 0,
      errorCode: 'above_max_points',
      message: `Maximum ${settings.maxRedemptionPointsPerInvoice} points allowed per invoice.`,
      messageBn: `প্রতি ইনভয়েসে সর্বোচ্চ ${settings.maxRedemptionPointsPerInvoice} পয়েন্ট ব্যবহার করা যাবে।`,
    };
  }

  const discountAmount = round2(pts * settings.pointRedemptionValue);
  const maxDiscountByPercent = round2((Math.max(0, invoiceTotal) * settings.maxRedemptionPercentPerInvoice) / 100);
  if (settings.maxRedemptionPercentPerInvoice < 100 && invoiceTotal > 0 && discountAmount > maxDiscountByPercent + 0.01) {
    return {
      ok: false,
      pointsToRedeem: pts,
      discountAmount,
      errorCode: 'above_max_percent',
      message: `Points discount cannot exceed ${settings.maxRedemptionPercentPerInvoice}% of invoice total.`,
      messageBn: `পয়েন্ট ছাড় ইনভয়েস মোটের ${settings.maxRedemptionPercentPerInvoice}%-এর বেশি হতে পারবে না।`,
    };
  }

  return {
    ok: true,
    pointsToRedeem: pts,
    discountAmount,
  };
}

/**
 * Pure FIFO balance & expiry engine — guarantees identical results on PC, tablet, and mobile.
 * Never counts expired earn batches toward redeemable balance.
 */
export function computeCustomerLoyaltySummary(params: {
  customer: Customer;
  transactions: LoyaltyTransaction[];
  allocations?: LoyaltyPointAllocation[];
  profiles?: LoyaltyCustomerProfile[];
  sales: Sale[];
  settings: LoyaltySettings;
  activeBranchId?: string;
  now?: Date;
}): LoyaltyCustomerSummary {
  const { customer, settings, activeBranchId } = params;
  const now = params.now || new Date();
  const nowMs = now.getTime();
  const soonMs = nowMs + Math.max(1, settings.expiryNotificationDays || 30) * 24 * 60 * 60 * 1000;
  const scopeKey = resolveScopeKey(settings.scope, activeBranchId);

  const txOrderRank = (type: LoyaltyTransaction['transactionType']): number => {
    if (type === 'earn' || type === 'bonus') return 0;
    if (type === 'manual_adjustment') return 1;
    if (type === 'redeem') return 2;
    if (type === 'return_reversal' || type === 'void_reversal') return 3;
    return 4; // expiry
  };

  const scopedTx = params.transactions
    .filter((tx) => tx.customerId === customer.id)
    .filter((tx) => (settings.scope === 'branch_specific' && scopeKey !== 'business_wide' ? tx.scopeKey === scopeKey || tx.branchId === scopeKey : true))
    .sort((a, b) => {
      const diff = new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      if (diff !== 0) return diff;
      const rankDiff = txOrderRank(a.transactionType) - txOrderRank(b.transactionType);
      if (rankDiff !== 0) return rankDiff;
      return a.id.localeCompare(b.id);
    });

  const matchingProfile = params.profiles?.find(
    (p) => p.customerId === customer.id && p.scopeKey === scopeKey
  );

  // If append-only allocations are present for this customer/scope, derive exact remaining
  // points per source earn batch from allocations instead of mutating historical rows.
  const scopedAllocations = (params.allocations || []).filter(
    (a) =>
      a.customerId === customer.id &&
      (settings.scope === 'branch_specific' && scopeKey !== 'business_wide'
        ? a.scopeKey === scopeKey || a.branchId === scopeKey
        : true)
  );
  const useAllocations = scopedAllocations.length > 0;
  const consumedBySourceId = new Map<string, number>();
  if (useAllocations) {
    for (const al of scopedAllocations) {
      consumedBySourceId.set(
        al.sourceTxId,
        (consumedBySourceId.get(al.sourceTxId) || 0) + Math.max(0, Number(al.pointsConsumed || 0))
      );
    }
  }

  // FIFO batch simulation for exact non-expired available balance
  const activeBatches: {
    id: string;
    createdMs: number;
    remaining: number;
    expiryMs: number | null;
    expiryIso: string | null;
  }[] = [];
  let lifetimeEarned = 0;
  let lifetimeRedeemed = 0;
  let lifetimeExpired = 0;
  let lifetimeReversed = 0;
  let explicitExpiredAlready = 0;

  const compareFifo = (
    a: { id: string; createdMs: number; expiryMs: number | null },
    b: { id: string; createdMs: number; expiryMs: number | null }
  ) => {
    const expDiff = (a.expiryMs ?? Infinity) - (b.expiryMs ?? Infinity);
    if (expDiff !== 0) return expDiff;
    if (a.createdMs !== b.createdMs) return a.createdMs - b.createdMs;
    return a.id.localeCompare(b.id);
  };

  for (const tx of scopedTx) {
    const txMs = new Date(tx.createdAt).getTime();
    if (tx.transactionType === 'earn' || tx.transactionType === 'bonus') {
      const pts = Math.max(0, Number(tx.points || 0));
      lifetimeEarned += pts;
      const expMs = tx.expiryDate ? new Date(tx.expiryDate).getTime() : null;
      const remainingFromBatch = useAllocations
        ? Math.max(0, pts - (consumedBySourceId.get(tx.id) || 0))
        : tx.isExpired
        ? 0
        : pts;
      if (remainingFromBatch > 0) {
        activeBatches.push({
          id: tx.id,
          createdMs: txMs,
          remaining: remainingFromBatch,
          expiryMs: expMs,
          expiryIso: tx.expiryDate || null,
        });
      }
    } else if (tx.transactionType === 'manual_adjustment') {
      if (tx.points >= 0) {
        lifetimeEarned += tx.points;
        const remainingFromAdj = useAllocations
          ? Math.max(0, tx.points - (consumedBySourceId.get(tx.id) || 0))
          : tx.points;
        if (remainingFromAdj > 0) {
          activeBatches.push({
            id: tx.id,
            createdMs: txMs,
            remaining: remainingFromAdj,
            expiryMs: null,
            expiryIso: null,
          });
        }
      } else if (!useAllocations) {
        let toTake = Math.abs(tx.points);
        activeBatches.sort(compareFifo);
        for (const b of activeBatches) {
          if (toTake <= 0) break;
          const take = Math.min(b.remaining, toTake);
          b.remaining -= take;
          toTake -= take;
        }
      }
    } else if (tx.transactionType === 'redeem') {
      let toRedeem = Math.abs(Number(tx.points || 0));
      lifetimeRedeemed += toRedeem;
      if (!useAllocations) {
        // Expire any batches overdue at time of redemption
        for (const b of activeBatches) {
          if (b.remaining > 0 && b.expiryMs !== null && b.expiryMs <= txMs) {
            lifetimeExpired += b.remaining;
            b.remaining = 0;
          }
        }
        activeBatches.sort(compareFifo);
        for (const b of activeBatches) {
          if (toRedeem <= 0) break;
          const take = Math.min(b.remaining, toRedeem);
          b.remaining -= take;
          toRedeem -= take;
        }
      }
    } else if (tx.transactionType === 'return_reversal' || tx.transactionType === 'void_reversal') {
      let toReverse = Math.abs(Number(tx.points || 0));
      lifetimeReversed += toReverse;
      if (!useAllocations) {
        activeBatches.sort((a, b) => {
          const expDiff = (b.expiryMs ?? 0) - (a.expiryMs ?? 0);
          if (expDiff !== 0) return expDiff;
          if (b.createdMs !== a.createdMs) return b.createdMs - a.createdMs;
          return b.id.localeCompare(a.id);
        });
        for (const b of activeBatches) {
          if (toReverse <= 0) break;
          const take = Math.min(b.remaining, toReverse);
          b.remaining -= take;
          toReverse -= take;
        }
      }
    } else if (tx.transactionType === 'expiry') {
      const expPts = Math.abs(Number(tx.points || 0));
      explicitExpiredAlready += expPts;
      lifetimeExpired += expPts;
    }
  }

  // Final pass at `nowMs` so expired batches are never redeemable
  let availableBalance = 0;
  let expiringSoonPoints = 0;
  let nextExpiryMs: number | null = null;
  let nextExpiryIso: string | null = null;

  for (const b of activeBatches) {
    if (b.remaining <= 0) continue;
    if (b.expiryMs !== null && b.expiryMs <= nowMs) {
      if (explicitExpiredAlready > 0) {
        const covered = Math.min(explicitExpiredAlready, b.remaining);
        explicitExpiredAlready -= covered;
        const extra = b.remaining - covered;
        lifetimeExpired += extra;
      } else {
        lifetimeExpired += b.remaining;
      }
      b.remaining = 0;
      continue;
    }
    availableBalance += b.remaining;
    if (b.expiryMs !== null) {
      if (b.expiryMs <= soonMs) expiringSoonPoints += b.remaining;
      if (nextExpiryMs === null || b.expiryMs < nextExpiryMs) {
        nextExpiryMs = b.expiryMs;
        nextExpiryIso = b.expiryIso;
      }
    }
  }

  // Valid customer sales for VIP tier & frequency
  const custSales = params.sales.filter(
    (s) =>
      s.customerId === customer.id &&
      s.status !== 'voided' &&
      s.status !== 'returned' &&
      (settings.scope === 'branch_specific' && scopeKey !== 'business_wide' ? s.branchId === scopeKey : true)
  );
  const totalPurchases = round2(
    custSales.reduce((sum, s) => sum + Math.max(0, Number(s.total || 0) - Number(s.refundedAmount || 0)), 0)
  );
  const lastPurchaseDate =
    custSales.length > 0
      ? custSales
          .map((s) => s.date)
          .sort((a, b) => new Date(b).getTime() - new Date(a).getTime())[0]
      : null;

  const tier = resolveVipTier(totalPurchases, settings.vipTiers);

  return {
    customerId: customer.id,
    customerName: customer.name,
    customerMobile: customer.mobile,
    loyaltyCardCode: generateLoyaltyCardCode(customer.id),
    scopeKey,
    isMember: scopedTx.length > 0 || custSales.length > 0,
    vipTier: tier.key,
    vipTierLabel: tier.label,
    vipTierLabelBn: tier.labelBn,
    bonusMultiplier: tier.bonusMultiplier,
    tierDiscountPercent: tier.discountPercent,
    availableBalance: Math.max(0, Math.floor(availableBalance)),
    pointDebt: Math.max(0, Math.floor(matchingProfile?.pointDebt || 0)),
    lifetimeEarned: Math.floor(lifetimeEarned),
    lifetimeRedeemed: Math.floor(lifetimeRedeemed),
    lifetimeExpired: Math.floor(lifetimeExpired),
    lifetimeReversed: Math.floor(lifetimeReversed),
    expiringSoonPoints: Math.floor(expiringSoonPoints),
    nextExpiryDate: nextExpiryIso,
    pendingSpendCarry: Math.max(0, Number(matchingProfile?.pendingSpendCarry || 0)),
    totalPurchases,
    purchaseCount: custSales.length,
    lastPurchaseDate,
    transactions: scopedTx.slice().reverse(),
  };
}

export function validateCouponRedemption(params: {
  couponCode: string;
  rewards: LoyaltyReward[];
  redemptions: LoyaltyRewardRedemption[];
  customerId?: string;
  customerAvailablePoints: number;
  branchId?: string;
  purchaseTotal: number;
  now?: Date;
}): CouponValidationResult {
  const code = params.couponCode.trim().toUpperCase();
  const now = params.now || new Date();
  const reward = params.rewards.find((r) => (r.couponCode || '').trim().toUpperCase() === code);

  if (!reward) {
    return {
      valid: false,
      discountAmount: 0,
      errorCode: 'not_found',
      message: 'Coupon code not found.',
      messageBn: 'কুপন কোডটি পাওয়া যায়নি।',
    };
  }
  if (!reward.isActive) {
    return {
      valid: false,
      reward,
      discountAmount: 0,
      errorCode: 'inactive',
      message: 'This coupon is currently inactive.',
      messageBn: 'এই কুপনটি বর্তমানে নিষ্ক্রিয়।',
    };
  }
  if (reward.branchId && params.branchId && reward.branchId !== params.branchId) {
    return {
      valid: false,
      reward,
      discountAmount: 0,
      errorCode: 'branch_mismatch',
      message: 'This coupon is not valid for the selected branch.',
      messageBn: 'নির্বাচিত শাখার জন্য এই কুপনটি প্রযোজ্য নয়।',
    };
  }
  if (reward.validFrom && new Date(reward.validFrom).getTime() > now.getTime()) {
    return {
      valid: false,
      reward,
      discountAmount: 0,
      errorCode: 'not_started',
      message: 'This coupon is not active yet.',
      messageBn: 'এই কুপনের মেয়াদ এখনো শুরু হয়নি।',
    };
  }
  if (reward.validUntil && new Date(reward.validUntil).getTime() < now.getTime()) {
    return {
      valid: false,
      reward,
      discountAmount: 0,
      errorCode: 'expired',
      message: 'This coupon has expired.',
      messageBn: 'এই কুপনের মেয়াদ শেষ হয়ে গেছে।',
    };
  }
  if (params.purchaseTotal < reward.minPurchaseAmount) {
    return {
      valid: false,
      reward,
      discountAmount: 0,
      errorCode: 'min_purchase',
      message: `Minimum purchase of ৳${reward.minPurchaseAmount} required.`,
      messageBn: `সর্বনিম্ন ৳${reward.minPurchaseAmount} কেনাকাটা প্রয়োজন।`,
    };
  }
  if (reward.pointsCost > 0 && params.customerAvailablePoints < reward.pointsCost) {
    return {
      valid: false,
      reward,
      discountAmount: 0,
      errorCode: 'insufficient_points',
      message: `Requires ${reward.pointsCost} loyalty points.`,
      messageBn: `এই কুপনের জন্য ${reward.pointsCost} লয়্যালটি পয়েন্ট প্রয়োজন।`,
    };
  }

  const totalUses = Math.max(
    reward.usageCount || 0,
    params.redemptions.filter((rd) => rd.rewardId === reward.id).length
  );
  if (reward.usageLimit !== null && reward.usageLimit !== undefined && totalUses >= reward.usageLimit) {
    return {
      valid: false,
      reward,
      discountAmount: 0,
      errorCode: 'usage_limit',
      message: 'This coupon has reached its maximum usage limit.',
      messageBn: 'এই কুপনের সর্বোচ্চ ব্যবহারের সীমা পূর্ণ হয়েছে।',
    };
  }

  if (params.customerId && reward.perCustomerLimit) {
    const custUses = params.redemptions.filter(
      (rd) => rd.rewardId === reward.id && rd.customerId === params.customerId
    ).length;
    if (custUses >= reward.perCustomerLimit) {
      return {
        valid: false,
        reward,
        discountAmount: 0,
        errorCode: 'customer_limit',
        message: 'Customer has already redeemed this coupon.',
        messageBn: 'গ্রাহক ইতিমধ্যে এই কুপনটি ব্যবহার করেছেন।',
      };
    }
  }

  let discountAmount = 0;
  if (reward.rewardType === 'percentage_discount') {
    discountAmount = round2((params.purchaseTotal * reward.discountValue) / 100);
    if (reward.maxDiscountAmount && reward.maxDiscountAmount > 0) {
      discountAmount = Math.min(discountAmount, reward.maxDiscountAmount);
    }
  } else if (reward.rewardType === 'fixed_discount' || reward.rewardType === 'custom_coupon' || reward.rewardType === 'birthday_reward' || reward.rewardType === 'festival_reward' || reward.rewardType === 'special_offer') {
    discountAmount = Math.min(params.purchaseTotal, round2(reward.discountValue));
  }

  return { valid: true, reward, discountAmount };
}

export function computeLoyaltyDashboardAndReports(params: {
  customers: Customer[];
  sales: Sale[];
  branches: Branch[];
  authorizedBranchIds?: string[];
  activeBranchId?: string;
  transactions: LoyaltyTransaction[];
  allocations?: LoyaltyPointAllocation[];
  profiles?: LoyaltyCustomerProfile[];
  redemptions: LoyaltyRewardRedemption[];
  settings: LoyaltySettings;
  dateFrom?: string;
  dateTo?: string;
  now?: Date;
}): LoyaltyDashboardReport {
  const { customers, sales, branches, transactions, allocations, profiles, redemptions, settings, dateFrom, dateTo } = params;
  const now = params.now || new Date();
  const fromMs = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
  const toMs = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null;

  const allowedBranchIds = new Set(
    params.authorizedBranchIds !== undefined
      ? params.authorizedBranchIds
      : branches.map((b) => b.id)
  );
  const selectedBranchFilter =
    params.activeBranchId && params.activeBranchId !== 'all' ? params.activeBranchId : null;

  const isTxAllowed = (tx: LoyaltyTransaction): boolean => {
    if (tx.branchId && !allowedBranchIds.has(tx.branchId)) return false;
    if (selectedBranchFilter && tx.branchId && tx.branchId !== selectedBranchFilter) return false;
    const ms = new Date(tx.createdAt).getTime();
    if (fromMs !== null && ms < fromMs) return false;
    if (toMs !== null && ms > toMs) return false;
    return true;
  };

  const filteredTx = transactions.filter(isTxAllowed);
  const filteredRedemptions = redemptions.filter((rd) => {
    if (rd.branchId && !allowedBranchIds.has(rd.branchId)) return false;
    if (selectedBranchFilter && rd.branchId && rd.branchId !== selectedBranchFilter) return false;
    const ms = new Date(rd.createdAt).getTime();
    if (fromMs !== null && ms < fromMs) return false;
    if (toMs !== null && ms > toMs) return false;
    return true;
  });

  const customerMap = new Map(customers.map((c) => [c.id, c]));
  const summaries = customers.map((customer) =>
    computeCustomerLoyaltySummary({
      customer,
      transactions,
      allocations,
      profiles,
      sales,
      settings,
      activeBranchId: selectedBranchFilter || undefined,
      now,
    })
  );

  const memberSummaries = summaries.filter((s) => s.isMember);
  const activeMembers = summaries.filter((s) => s.availableBalance > 0 || s.purchaseCount > 0).length;

  const vipDistribution: Record<VipTierKey, number> = {
    regular: 0,
    silver: 0,
    gold: 0,
    platinum: 0,
  };
  memberSummaries.forEach((s) => {
    vipDistribution[s.vipTier] += 1;
  });

  const totalPointsEarned = Math.floor(
    filteredTx
      .filter((t) => t.transactionType === 'earn' || t.transactionType === 'bonus')
      .reduce((s, t) => s + Math.max(0, t.points), 0)
  );
  const totalPointsRedeemed = Math.floor(
    filteredTx
      .filter((t) => t.transactionType === 'redeem')
      .reduce((s, t) => s + Math.abs(t.points), 0)
  );
  const totalPointsExpired = Math.floor(
    filteredTx
      .filter((t) => t.transactionType === 'expiry')
      .reduce((s, t) => s + Math.abs(t.points), 0)
  );
  const totalPointsReversed = Math.floor(
    filteredTx
      .filter((t) => t.transactionType === 'return_reversal' || t.transactionType === 'void_reversal')
      .reduce((s, t) => s + Math.abs(t.points), 0)
  );

  const outstandingPointsLiability = Math.floor(
    memberSummaries.reduce((s, m) => s + m.availableBalance, 0)
  );
  const outstandingLiabilityValue = round2(outstandingPointsLiability * settings.pointRedemptionValue);
  const expiringSoonPoints = Math.floor(
    memberSummaries.reduce((s, m) => s + m.expiringSoonPoints, 0)
  );

  const nowMs = now.getTime();
  const soonMs = nowMs + Math.max(1, settings.expiryNotificationDays || 30) * 24 * 60 * 60 * 1000;

  // Compute exact unconsumed balance per earn/bonus batch from append-only allocations
  // (never trust mutable remainingPoints / isExpired flags when allocations exist).
  const hasAllocations = Boolean(allocations && allocations.length > 0);
  const consumedBySource = new Map<string, number>();
  if (allocations) {
    for (const al of allocations) {
      consumedBySource.set(
        al.sourceTxId,
        (consumedBySource.get(al.sourceTxId) || 0) + Math.max(0, Number(al.pointsConsumed || 0))
      );
    }
  }
  const getBatchRemaining = (t: LoyaltyTransaction): number => {
    if (t.transactionType !== 'earn' && t.transactionType !== 'bonus') return 0;
    if (hasAllocations) {
      return Math.max(0, Math.floor(Math.max(0, t.points) - (consumedBySource.get(t.id) || 0)));
    }
    return t.isExpired ? 0 : Math.max(0, Math.floor(t.remainingPoints));
  };

  const expiringBatches = filteredTx
    .filter((t) => {
      if (t.transactionType !== 'earn' && t.transactionType !== 'bonus') return false;
      if (!t.expiryDate) return false;
      const expMs = new Date(t.expiryDate).getTime();
      if (expMs <= nowMs || expMs > soonMs) return false;
      return getBatchRemaining(t) > 0;
    })
    .map((t) => ({
      ...t,
      remainingPoints: getBatchRemaining(t),
      customerName: customerMap.get(t.customerId)?.name || 'Customer',
      customerMobile: customerMap.get(t.customerId)?.mobile || '',
    }))
    .sort((a, b) => new Date(a.expiryDate!).getTime() - new Date(b.expiryDate!).getTime());

  // Use all-time allowed transactions for cumulative branch liability so it matches KPI card
  // regardless of date range filters.
  const branchPerformance: LoyaltyBranchPerformanceRow[] = branches
    .filter((b) => allowedBranchIds.has(b.id) && (!selectedBranchFilter || b.id === selectedBranchFilter))
    .map((branch) => {
      const bTx = filteredTx.filter((t) => t.branchId === branch.id);
      const bAllTimeTx = transactions.filter((t) => t.branchId === branch.id);
      const earned = Math.floor(
        bTx.filter((t) => t.transactionType === 'earn' || t.transactionType === 'bonus').reduce((s, t) => s + Math.max(0, t.points), 0)
      );
      const redeemed = Math.floor(
        bTx.filter((t) => t.transactionType === 'redeem').reduce((s, t) => s + Math.abs(t.points), 0)
      );
      const expired = Math.floor(
        bTx.filter((t) => t.transactionType === 'expiry').reduce((s, t) => s + Math.abs(t.points), 0)
      );
      const reversed = Math.floor(
        bTx.filter((t) => t.transactionType === 'return_reversal' || t.transactionType === 'void_reversal').reduce((s, t) => s + Math.abs(t.points), 0)
      );
      let cumulativeLiability = 0;
      if (hasAllocations) {
        cumulativeLiability = Math.floor(
          bAllTimeTx
            .filter((t) => {
              if (t.transactionType !== 'earn' && t.transactionType !== 'bonus') return false;
              if (t.expiryDate && new Date(t.expiryDate).getTime() <= nowMs) return false;
              return true;
            })
            .reduce((s, t) => s + getBatchRemaining(t), 0)
        );
      } else {
        const allEarned = Math.floor(
          bAllTimeTx.filter((t) => t.transactionType === 'earn' || t.transactionType === 'bonus').reduce((s, t) => s + Math.max(0, t.points), 0)
        );
        const allRedeemed = Math.floor(
          bAllTimeTx.filter((t) => t.transactionType === 'redeem').reduce((s, t) => s + Math.abs(t.points), 0)
        );
        const allExpired = Math.floor(
          bAllTimeTx.filter((t) => t.transactionType === 'expiry').reduce((s, t) => s + Math.abs(t.points), 0)
        );
        const allReversed = Math.floor(
          bAllTimeTx.filter((t) => t.transactionType === 'return_reversal' || t.transactionType === 'void_reversal').reduce((s, t) => s + Math.abs(t.points), 0)
        );
        cumulativeLiability = Math.max(0, allEarned - allRedeemed - allExpired - allReversed);
      }
      const members = new Set(bTx.map((t) => t.customerId)).size;
      return {
        branchId: branch.id,
        branchName: branch.name,
        memberCount: members,
        pointsEarned: earned,
        pointsRedeemed: redeemed,
        pointsExpired: expired,
        pointsReversed: reversed,
        outstandingLiabilityPoints: cumulativeLiability,
        outstandingLiabilityValue: round2(cumulativeLiability * settings.pointRedemptionValue),
        redemptionValue: round2(redeemed * settings.pointRedemptionValue),
      };
    });

  const repeatCustomers = memberSummaries.filter((m) => m.purchaseCount >= 2).length;
  const repeatCustomerRatePct = memberSummaries.length > 0 ? round2((repeatCustomers / memberSummaries.length) * 100) : 0;
  const totalPurchasesCount = memberSummaries.reduce((s, m) => s + m.purchaseCount, 0);
  const averagePurchaseFrequency = memberSummaries.length > 0 ? round2(totalPurchasesCount / memberSummaries.length) : 0;

  return {
    totalMembers: memberSummaries.length,
    activeMembers,
    totalPointsEarned,
    totalPointsRedeemed,
    totalPointsExpired,
    totalPointsReversed,
    outstandingPointsLiability,
    outstandingLiabilityValue,
    expiringSoonPoints,
    vipDistribution,
    topCustomers: memberSummaries
      .slice()
      .sort((a, b) => b.availableBalance - a.availableBalance || b.totalPurchases - a.totalPurchases)
      .slice(0, 15),
    recentTransactions: filteredTx
      .slice()
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, 40),
    branchPerformance,
    expiringBatches,
    rewardUsageCount: filteredRedemptions.length,
    totalRewardDiscountGiven: round2(filteredRedemptions.reduce((s, r) => s + r.discountAmount, 0)),
    repeatCustomerRatePct,
    averagePurchaseFrequency,
  };
}
