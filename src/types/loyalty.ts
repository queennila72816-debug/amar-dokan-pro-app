export type LoyaltyScope = 'business_wide' | 'branch_specific';

export type LoyaltyRemainderMode = 'carry_forward' | 'floor_per_sale';

export type LoyaltyPartialPaymentRule = 'paid_only' | 'proportional_paid' | 'full_invoice';

export type LoyaltyReversalShortfallPolicy = 'record_debt' | 'cap_at_available';

export type LoyaltyAllocationType =
  | 'redeem'
  | 'expiry'
  | 'return_reversal'
  | 'void_reversal'
  | 'adjustment_debit';

export type LoyaltyStorageMode = 'supabase' | 'local_offline' | 'cloud_migration_required';

export type VipTierKey = 'regular' | 'silver' | 'gold' | 'platinum';

export type LoyaltyTransactionType =
  | 'earn'
  | 'redeem'
  | 'return_reversal'
  | 'void_reversal'
  | 'expiry'
  | 'manual_adjustment'
  | 'bonus';

export type LoyaltyRewardType =
  | 'fixed_discount'
  | 'percentage_discount'
  | 'free_product'
  | 'special_offer'
  | 'birthday_reward'
  | 'festival_reward'
  | 'custom_coupon';

export interface VipTierConfig {
  key: VipTierKey;
  label: string;
  labelBn: string;
  minLifetimeSpend: number;
  bonusMultiplier: number;
  discountPercent: number;
  validityMonths: number;
  allowDowngrade: boolean;
  benefits: string;
}

export interface LoyaltySettings {
  businessId: string;
  enabled: boolean;
  scope: LoyaltyScope;
  earnSpendUnit: number; // default 100 BDT
  earnPointsPerUnit: number; // default 1 point
  remainderMode: LoyaltyRemainderMode; // default 'carry_forward'
  expiryMonths: number; // default 12
  pointRedemptionValue: number; // BDT discount per 1 point
  minRedemptionPoints: number;
  maxRedemptionPointsPerInvoice: number | null;
  maxRedemptionPercentPerInvoice: number;
  partialPaymentRule: LoyaltyPartialPaymentRule;
  reversalShortfallPolicy: LoyaltyReversalShortfallPolicy;
  eligiblePaymentMethods: string[];
  eligibleCategories: string[]; // empty = all categories eligible
  vipTiers: VipTierConfig[];
  expiryNotificationEnabled: boolean;
  expiryNotificationDays: number;
  updatedBy?: string;
  updatedAt?: string;
  storageMode?: LoyaltyStorageMode;
}

export interface LoyaltyTransactionRuleSnapshot {
  scope?: LoyaltyScope;
  earnSpendUnit?: number;
  earnPointsPerUnit?: number;
  remainderMode?: LoyaltyRemainderMode;
  expiryMonths?: number;
  pointRedemptionValue?: number;
  vipTier?: VipTierKey;
  bonusMultiplier?: number;
  discountAmount?: number;
  expiredBatchId?: string;
  originalExpiryDate?: string;
  reversedPoints?: number;
  shortfallPoints?: number;
  shortfallPolicy?: LoyaltyReversalShortfallPolicy;
  debtOffsetPoints?: number;
  saleId?: string;
  returnId?: string;
  invoiceTotal?: number;
}

export interface LoyaltyTransaction {
  id: string;
  businessId: string;
  customerId: string;
  branchId?: string | null;
  scopeKey: string; // 'business_wide' or branchId
  saleId?: string | null;
  paymentId?: string | null;
  returnId?: string | null;
  rewardId?: string | null;
  couponCode?: string | null;
  transactionType: LoyaltyTransactionType;
  points: number; // positive for earn/bonus, negative for redeem/reversal/expiry
  remainingPoints: number; // FIFO remaining balance on earn/bonus batches
  eligibleAmount: number;
  ruleSnapshot: LoyaltyTransactionRuleSnapshot;
  balanceAfter: number;
  expiryDate?: string | null;
  isExpired: boolean;
  referenceKey: string;
  reason?: string;
  createdBy?: string | null;
  createdAt: string;
}

export interface LoyaltyReward {
  id: string;
  businessId: string;
  branchId?: string | null;
  title: string;
  titleBn?: string;
  description?: string;
  rewardType: LoyaltyRewardType;
  couponCode?: string | null;
  pointsCost: number;
  discountValue: number;
  maxDiscountAmount?: number | null;
  freeProductId?: string | null;
  freeProductName?: string | null;
  minPurchaseAmount: number;
  usageLimit?: number | null;
  perCustomerLimit?: number | null;
  usageCount: number;
  validFrom?: string | null;
  validUntil?: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt?: string;
}

export interface LoyaltyRewardRedemption {
  id: string;
  businessId: string;
  rewardId: string;
  customerId?: string | null;
  branchId?: string | null;
  saleId?: string | null;
  couponCode?: string | null;
  discountAmount: number;
  pointsSpent: number;
  referenceKey: string;
  createdAt: string;
}

export interface LoyaltyPointAllocation {
  id: string;
  businessId: string;
  customerId: string;
  branchId?: string | null;
  scopeKey: string;
  sourceTxId: string;
  consumerTxId: string;
  allocationType: LoyaltyAllocationType;
  pointsConsumed: number;
  createdAt: string;
}

export interface LoyaltyCustomerProfile {
  businessId: string;
  customerId: string;
  scopeKey: string;
  currentBalance: number;
  pendingSpendCarry: number;
  pointDebt: number;
  lifetimeEarned: number;
  lifetimeRedeemed: number;
  lifetimeExpired: number;
  lifetimeReversed: number;
  updatedAt?: string;
}

export interface LoyaltyCustomerSummary {
  customerId: string;
  customerName: string;
  customerMobile: string;
  loyaltyCardCode: string;
  scopeKey: string;
  isMember: boolean;
  vipTier: VipTierKey;
  vipTierLabel: string;
  vipTierLabelBn: string;
  bonusMultiplier: number;
  tierDiscountPercent: number;
  availableBalance: number;
  pointDebt: number;
  lifetimeEarned: number;
  lifetimeRedeemed: number;
  lifetimeExpired: number;
  lifetimeReversed: number;
  expiringSoonPoints: number;
  nextExpiryDate: string | null;
  pendingSpendCarry: number;
  totalPurchases: number;
  purchaseCount: number;
  lastPurchaseDate: string | null;
  transactions: LoyaltyTransaction[];
}

export interface LoyaltyEarnCalculation {
  eligibleAmount: number;
  carryIn: number;
  totalEligibleWithCarry: number;
  basePoints: number;
  bonusPoints: number;
  totalPointsEarned: number;
  carryOut: number;
  multiplier: number;
  expiryDate: string;
}

export interface LoyaltyRedemptionValidation {
  ok: boolean;
  pointsToRedeem: number;
  discountAmount: number;
  errorCode?:
    | 'disabled'
    | 'zero_points'
    | 'below_minimum'
    | 'insufficient_balance'
    | 'above_max_points'
    | 'above_max_percent';
  message?: string;
  messageBn?: string;
}

export interface LoyaltyBranchPerformanceRow {
  branchId: string;
  branchName: string;
  memberCount: number;
  pointsEarned: number;
  pointsRedeemed: number;
  pointsExpired: number;
  pointsReversed: number;
  outstandingLiabilityPoints: number;
  outstandingLiabilityValue: number;
  redemptionValue: number;
}

export interface LoyaltyDashboardReport {
  totalMembers: number;
  activeMembers: number;
  totalPointsEarned: number;
  totalPointsRedeemed: number;
  totalPointsExpired: number;
  totalPointsReversed: number;
  outstandingPointsLiability: number;
  outstandingLiabilityValue: number;
  expiringSoonPoints: number;
  vipDistribution: Record<VipTierKey, number>;
  topCustomers: LoyaltyCustomerSummary[];
  recentTransactions: LoyaltyTransaction[];
  branchPerformance: LoyaltyBranchPerformanceRow[];
  expiringBatches: (LoyaltyTransaction & { customerName: string; customerMobile: string })[];
  rewardUsageCount: number;
  totalRewardDiscountGiven: number;
  repeatCustomerRatePct: number;
  averagePurchaseFrequency: number;
}

export interface CouponValidationResult {
  valid: boolean;
  reward?: LoyaltyReward;
  discountAmount: number;
  errorCode?:
    | 'not_found'
    | 'inactive'
    | 'not_started'
    | 'expired'
    | 'min_purchase'
    | 'usage_limit'
    | 'customer_limit'
    | 'branch_mismatch'
    | 'insufficient_points';
  message?: string;
  messageBn?: string;
}

export interface LoyaltyLocalSyncPreview {
  businessId: string;
  hasLocalData: boolean;
  hasSettings: boolean;
  transactionCount: number;
  earnCount: number;
  redeemCount: number;
  reversalCount: number;
  rewardCount: number;
  redemptionCount: number;
  lastSyncAt?: string;
  lastSyncedCount?: number;
}

export interface LoyaltyLocalSyncResult {
  syncedAt: string;
  settingsSynced: boolean;
  rewardsSynced: number;
  rewardsSkipped: number;
  transactionsSynced: number;
  transactionsSkipped: number;
  redemptionsSynced: number;
  redemptionsSkipped: number;
  errors: string[];
  preservedLocalRecords: true;
}
