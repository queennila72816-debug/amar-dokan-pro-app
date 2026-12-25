import { supabase, isSupabaseConfigured, sanitizeUuid } from '../lib/supabase';
import {
  LoyaltyReward,
  LoyaltyRewardRedemption,
  LoyaltySettings,
  LoyaltyTransaction,
  LoyaltyTransactionType,
} from '../types/loyalty';
import {
  addMonthsIso,
  createDefaultLoyaltySettings,
  resolveScopeKey,
} from '../utils/loyaltyEngine';

const SETTINGS_KEY = (bizId: string) => `PROTIVA_LOYALTY_SETTINGS_V1_${bizId || 'default'}`;
const TX_KEY = (bizId: string) => `PROTIVA_LOYALTY_TX_V1_${bizId || 'default'}`;
const REWARDS_KEY = (bizId: string) => `PROTIVA_LOYALTY_REWARDS_V1_${bizId || 'default'}`;
const REDEMPTIONS_KEY = (bizId: string) => `PROTIVA_LOYALTY_REDEMPTIONS_V1_${bizId || 'default'}`;
const CARRY_KEY = (bizId: string) => `PROTIVA_LOYALTY_CARRY_V1_${bizId || 'default'}`;

// In-process mutex to guarantee atomic sequential execution against concurrent redemptions
const lockQueue = new Map<string, Promise<unknown>>();
async function withCustomerLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = lockQueue.get(key) || Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((res) => {
    release = res;
  });
  lockQueue.set(key, prev.then(() => next));
  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (lockQueue.get(key) === next) {
      lockQueue.delete(key);
    }
  }
}

function isMissingSchemaError(err: unknown): boolean {
  const code = String((err as { code?: string })?.code || '');
  const msg = String((err as { message?: string })?.message || '').toLowerCase();
  return (
    code === 'PGRST205' ||
    code === 'PGRST202' ||
    code === '42P01' ||
    code === '42883' ||
    (msg.includes('relation') && msg.includes('does not exist')) ||
    (msg.includes('function') && msg.includes('does not exist')) ||
    msg.includes('could not find the table') ||
    msg.includes('could not find the function')
  );
}

function readLocal<T>(key: string, fallback: T): T {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeLocal<T>(key: string, value: T): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

function mapSettingsRow(row: any): LoyaltySettings {
  const defaults = createDefaultLoyaltySettings(row.business_id);
  return {
    businessId: row.business_id,
    enabled: row.enabled !== false,
    scope: row.scope === 'branch_specific' ? 'branch_specific' : 'business_wide',
    earnSpendUnit: Number(row.earn_spend_unit ?? defaults.earnSpendUnit),
    earnPointsPerUnit: Number(row.earn_points_per_unit ?? defaults.earnPointsPerUnit),
    remainderMode: row.remainder_mode === 'floor_per_sale' ? 'floor_per_sale' : 'carry_forward',
    expiryMonths: Number(row.expiry_months ?? defaults.expiryMonths),
    pointRedemptionValue: Number(row.point_redemption_value ?? defaults.pointRedemptionValue),
    minRedemptionPoints: Number(row.min_redemption_points ?? defaults.minRedemptionPoints),
    maxRedemptionPointsPerInvoice:
      row.max_redemption_points_per_invoice != null ? Number(row.max_redemption_points_per_invoice) : null,
    maxRedemptionPercentPerInvoice: Number(
      row.max_redemption_percent_per_invoice ?? defaults.maxRedemptionPercentPerInvoice
    ),
    partialPaymentRule: row.partial_payment_rule || defaults.partialPaymentRule,
    eligiblePaymentMethods: Array.isArray(row.eligible_payment_methods)
      ? row.eligible_payment_methods
      : defaults.eligiblePaymentMethods,
    eligibleCategories: Array.isArray(row.eligible_categories)
      ? row.eligible_categories
      : [],
    vipTiers: Array.isArray(row.vip_tiers) && row.vip_tiers.length > 0 ? row.vip_tiers : defaults.vipTiers,
    expiryNotificationEnabled: row.expiry_notification_enabled !== false,
    expiryNotificationDays: Number(row.expiry_notification_days ?? defaults.expiryNotificationDays),
    updatedBy: row.updated_by || undefined,
    updatedAt: row.updated_at || undefined,
    storageMode: 'supabase',
  };
}

function mapTxRow(row: any): LoyaltyTransaction {
  return {
    id: row.id,
    businessId: row.business_id,
    customerId: row.customer_id,
    branchId: row.branch_id || null,
    scopeKey: row.scope_key || 'business_wide',
    saleId: row.sale_id || null,
    paymentId: row.payment_id || null,
    returnId: row.return_id || null,
    rewardId: row.reward_id || null,
    couponCode: row.coupon_code || null,
    transactionType: row.transaction_type as LoyaltyTransactionType,
    points: Number(row.points || 0),
    remainingPoints: Number(row.remaining_points || 0),
    eligibleAmount: Number(row.eligible_amount || 0),
    ruleSnapshot: row.rule_snapshot || {},
    balanceAfter: Number(row.balance_after || 0),
    expiryDate: row.expiry_date || null,
    isExpired: Boolean(row.is_expired),
    referenceKey: row.reference_key,
    reason: row.reason || undefined,
    createdBy: row.created_by || null,
    createdAt: row.created_at,
  };
}

function mapRewardRow(row: any): LoyaltyReward {
  return {
    id: row.id,
    businessId: row.business_id,
    branchId: row.branch_id || null,
    title: row.title,
    titleBn: row.title_bn || undefined,
    description: row.description || undefined,
    rewardType: row.reward_type,
    couponCode: row.coupon_code || null,
    pointsCost: Number(row.points_cost || 0),
    discountValue: Number(row.discount_value || 0),
    maxDiscountAmount: row.max_discount_amount != null ? Number(row.max_discount_amount) : null,
    freeProductId: row.free_product_id || null,
    freeProductName: row.free_product_name || null,
    minPurchaseAmount: Number(row.min_purchase_amount || 0),
    usageLimit: row.usage_limit != null ? Number(row.usage_limit) : null,
    perCustomerLimit: row.per_customer_limit != null ? Number(row.per_customer_limit) : 1,
    usageCount: Number(row.usage_count || 0),
    validFrom: row.valid_from || null,
    validUntil: row.valid_until || null,
    isActive: row.is_active !== false,
    createdAt: row.created_at,
    updatedAt: row.updated_at || undefined,
  };
}

export interface LoyaltyBundleResult {
  settings: LoyaltySettings;
  transactions: LoyaltyTransaction[];
  rewards: LoyaltyReward[];
  redemptions: LoyaltyRewardRedemption[];
  storageMode: 'supabase' | 'local_pending_migration';
}

export const loyaltyService = {
  async loadBundle(businessId: string): Promise<LoyaltyBundleResult> {
    const localSettings = readLocal<LoyaltySettings>(
      SETTINGS_KEY(businessId),
      { ...createDefaultLoyaltySettings(businessId), storageMode: 'local_pending_migration' }
    );
    const localTx = readLocal<LoyaltyTransaction[]>(TX_KEY(businessId), []);
    const localRewards = readLocal<LoyaltyReward[]>(REWARDS_KEY(businessId), []);
    const localRedemptions = readLocal<LoyaltyRewardRedemption[]>(REDEMPTIONS_KEY(businessId), []);

    if (!isSupabaseConfigured || !businessId) {
      return {
        settings: localSettings,
        transactions: localTx,
        rewards: localRewards,
        redemptions: localRedemptions,
        storageMode: 'local_pending_migration',
      };
    }

    const [settingsRes, txRes, rewardsRes, redemptionsRes] = await Promise.all([
      supabase.rpc('loyalty_get_or_init_settings', { p_business_id: businessId }),
      supabase
        .from('loyalty_transactions')
        .select('*')
        .eq('business_id', businessId)
        .order('created_at', { ascending: false }),
      supabase
        .from('loyalty_rewards')
        .select('*')
        .eq('business_id', businessId)
        .order('created_at', { ascending: false }),
      supabase
        .from('loyalty_reward_redemptions')
        .select('*')
        .eq('business_id', businessId)
        .order('created_at', { ascending: false }),
    ]);

    if (
      (settingsRes.error && isMissingSchemaError(settingsRes.error)) ||
      (txRes.error && isMissingSchemaError(txRes.error))
    ) {
      return {
        settings: localSettings,
        transactions: localTx,
        rewards: localRewards,
        redemptions: localRedemptions,
        storageMode: 'local_pending_migration',
      };
    }

    if (settingsRes.error) throw settingsRes.error;
    if (txRes.error) throw txRes.error;

    return {
      settings: settingsRes.data ? mapSettingsRow(settingsRes.data) : localSettings,
      transactions: (txRes.data || []).map(mapTxRow),
      rewards: (rewardsRes.data || []).map(mapRewardRow),
      redemptions: (redemptionsRes.data || []).map((r: any) => ({
        id: r.id,
        businessId: r.business_id,
        rewardId: r.reward_id,
        customerId: r.customer_id || null,
        branchId: r.branch_id || null,
        saleId: r.sale_id || null,
        couponCode: r.coupon_code || null,
        discountAmount: Number(r.discount_amount || 0),
        pointsSpent: Number(r.points_spent || 0),
        referenceKey: r.reference_key,
        createdAt: r.created_at,
      })),
      storageMode: 'supabase',
    };
  },

  async saveSettings(
    businessId: string,
    settings: LoyaltySettings,
    isAuthorizedOwnerOrAdmin: boolean
  ): Promise<{ data: LoyaltySettings; storageMode: 'supabase' | 'local_pending_migration' }> {
    if (!isAuthorizedOwnerOrAdmin) {
      throw new Error('Only authorized Owners or Super Admins can modify loyalty settings.');
    }
    if (settings.earnSpendUnit <= 0 || settings.earnPointsPerUnit <= 0) {
      throw new Error('Earning spend unit and points per unit must be greater than zero.');
    }
    if (settings.expiryMonths < 1 || settings.expiryMonths > 120) {
      throw new Error('Point expiry must be between 1 and 120 months.');
    }
    if (settings.pointRedemptionValue <= 0) {
      throw new Error('Point redemption value must be greater than zero.');
    }
    if (settings.minRedemptionPoints < 0) {
      throw new Error('Minimum redemption points cannot be negative.');
    }
    if (settings.maxRedemptionPercentPerInvoice < 0 || settings.maxRedemptionPercentPerInvoice > 100) {
      throw new Error('Max redemption percentage must be between 0 and 100.');
    }

    const updated: LoyaltySettings = {
      ...settings,
      businessId,
      updatedAt: new Date().toISOString(),
    };

    if (!isSupabaseConfigured || !businessId) {
      const localCopy = { ...updated, storageMode: 'local_pending_migration' as const };
      writeLocal(SETTINGS_KEY(businessId), localCopy);
      return { data: localCopy, storageMode: 'local_pending_migration' };
    }

    const { data, error } = await supabase
      .from('loyalty_settings')
      .upsert(
        {
          business_id: businessId,
          enabled: updated.enabled,
          scope: updated.scope,
          earn_spend_unit: updated.earnSpendUnit,
          earn_points_per_unit: updated.earnPointsPerUnit,
          remainder_mode: updated.remainderMode,
          expiry_months: updated.expiryMonths,
          point_redemption_value: updated.pointRedemptionValue,
          min_redemption_points: updated.minRedemptionPoints,
          max_redemption_points_per_invoice: updated.maxRedemptionPointsPerInvoice,
          max_redemption_percent_per_invoice: updated.maxRedemptionPercentPerInvoice,
          partial_payment_rule: updated.partialPaymentRule,
          eligible_payment_methods: updated.eligiblePaymentMethods,
          eligible_categories: updated.eligibleCategories,
          vip_tiers: updated.vipTiers,
          expiry_notification_enabled: updated.expiryNotificationEnabled,
          expiry_notification_days: updated.expiryNotificationDays,
          updated_at: updated.updatedAt,
        },
        { onConflict: 'business_id' }
      )
      .select('*')
      .single();

    if (error) {
      if (isMissingSchemaError(error)) {
        const localCopy = { ...updated, storageMode: 'local_pending_migration' as const };
        writeLocal(SETTINGS_KEY(businessId), localCopy);
        return { data: localCopy, storageMode: 'local_pending_migration' };
      }
      throw error;
    }

    return { data: mapSettingsRow(data), storageMode: 'supabase' };
  },

  async earnPoints(params: {
    businessId: string;
    customerId: string;
    branchId?: string | null;
    saleId?: string | null;
    paymentId?: string | null;
    eligibleAmount: number;
    pointsToAward: number;
    carryAfter?: number;
    referenceKey: string;
    settings: LoyaltySettings;
    reason?: string;
    now?: Date;
  }): Promise<LoyaltyTransaction> {
    const lockKey = `${params.businessId}::${params.customerId}`;
    return withCustomerLock(lockKey, async () => {
      const scopeKey = resolveScopeKey(params.settings.scope, params.branchId);
      const now = params.now || new Date();

      if (isSupabaseConfigured && params.businessId) {
        const { data, error } = await supabase.rpc('loyalty_earn_points', {
          p_business_id: params.businessId,
          p_customer_id: params.customerId,
          p_branch_id: sanitizeUuid(params.branchId || undefined),
          p_sale_id: sanitizeUuid(params.saleId || undefined),
          p_payment_id: params.paymentId || null,
          p_eligible_amount: params.eligibleAmount,
          p_reference_key: params.referenceKey,
          p_points_override: params.pointsToAward,
          p_carry_after: params.carryAfter ?? 0,
          p_reason: params.reason || 'Eligible purchase points',
        });

        if (!error && data) {
          return mapTxRow(data);
        }
        if (error && !isMissingSchemaError(error)) {
          throw error;
        }
      }

      // Local idempotent fallback (pre-migration mode or unit tests)
      const list = readLocal<LoyaltyTransaction[]>(TX_KEY(params.businessId), []);
      const existing = list.find((t) => t.referenceKey === params.referenceKey);
      if (existing) return existing;

      const currentBal = list
        .filter((t) => t.customerId === params.customerId && t.scopeKey === scopeKey)
        .reduce((s, t) => s + t.points, 0);

      const pts = Math.max(0, Math.floor(params.pointsToAward));
      const tx: LoyaltyTransaction = {
        id: `ltx-local-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
        businessId: params.businessId,
        customerId: params.customerId,
        branchId: params.branchId || null,
        scopeKey,
        saleId: params.saleId || null,
        paymentId: params.paymentId || null,
        transactionType: 'earn',
        points: pts,
        remainingPoints: pts,
        eligibleAmount: params.eligibleAmount,
        ruleSnapshot: {
          scope: params.settings.scope,
          earnSpendUnit: params.settings.earnSpendUnit,
          earnPointsPerUnit: params.settings.earnPointsPerUnit,
          remainderMode: params.settings.remainderMode,
          expiryMonths: params.settings.expiryMonths,
          pointRedemptionValue: params.settings.pointRedemptionValue,
        },
        balanceAfter: Math.max(0, currentBal + pts),
        expiryDate: addMonthsIso(now, params.settings.expiryMonths),
        isExpired: false,
        referenceKey: params.referenceKey,
        reason: params.reason || 'Eligible purchase points',
        createdAt: now.toISOString(),
      };

      writeLocal(TX_KEY(params.businessId), [tx, ...list]);
      const carries = readLocal<Record<string, number>>(CARRY_KEY(params.businessId), {});
      carries[`${params.customerId}::${scopeKey}`] = params.carryAfter ?? 0;
      writeLocal(CARRY_KEY(params.businessId), carries);
      return tx;
    });
  },

  async redeemPoints(params: {
    businessId: string;
    customerId: string;
    branchId?: string | null;
    saleId?: string | null;
    points: number;
    referenceKey: string;
    settings: LoyaltySettings;
    reason?: string;
    now?: Date;
  }): Promise<LoyaltyTransaction> {
    const lockKey = `${params.businessId}::${params.customerId}`;
    return withCustomerLock(lockKey, async () => {
      const scopeKey = resolveScopeKey(params.settings.scope, params.branchId);
      const pts = Math.floor(Math.max(0, params.points));
      const now = params.now || new Date();

      if (pts <= 0) {
        throw new Error('Redemption points must be greater than zero.');
      }

      if (isSupabaseConfigured && params.businessId) {
        const { data, error } = await supabase.rpc('loyalty_redeem_points', {
          p_business_id: params.businessId,
          p_customer_id: params.customerId,
          p_branch_id: sanitizeUuid(params.branchId || undefined),
          p_sale_id: sanitizeUuid(params.saleId || undefined),
          p_points: pts,
          p_reference_key: params.referenceKey,
          p_reason: params.reason || 'POS checkout redemption',
        });

        if (!error && data) {
          return mapTxRow(data);
        }
        if (error && !isMissingSchemaError(error)) {
          throw error;
        }
      }

      // Local atomic fallback enforcing expiry + non-negative balance + idempotency
      const list = readLocal<LoyaltyTransaction[]>(TX_KEY(params.businessId), []);
      const existing = list.find((t) => t.referenceKey === params.referenceKey);
      if (existing) return existing;

      const nowMs = now.getTime();
      const activeBatches = list
        .filter(
          (t) =>
            t.customerId === params.customerId &&
            t.scopeKey === scopeKey &&
            (t.transactionType === 'earn' || t.transactionType === 'bonus') &&
            !t.isExpired &&
            t.remainingPoints > 0 &&
            (!t.expiryDate || new Date(t.expiryDate).getTime() > nowMs)
        )
        .sort(
          (a, b) =>
            (a.expiryDate ? new Date(a.expiryDate).getTime() : Infinity) -
            (b.expiryDate ? new Date(b.expiryDate).getTime() : Infinity)
        );

      const available = activeBatches.reduce((s, b) => s + b.remainingPoints, 0);
      if (available < pts) {
        throw new Error('Insufficient non-expired loyalty points balance.');
      }

      let remaining = pts;
      const deductedById = new Map<string, number>();
      for (const batch of activeBatches) {
        if (remaining <= 0) break;
        const take = Math.min(remaining, batch.remainingPoints);
        deductedById.set(batch.id, take);
        remaining -= take;
      }

      const discountAmount = Math.round(pts * params.settings.pointRedemptionValue * 100) / 100;
      const tx: LoyaltyTransaction = {
        id: `ltx-red-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
        businessId: params.businessId,
        customerId: params.customerId,
        branchId: params.branchId || null,
        scopeKey,
        saleId: params.saleId || null,
        transactionType: 'redeem',
        points: -pts,
        remainingPoints: 0,
        eligibleAmount: discountAmount,
        ruleSnapshot: {
          scope: params.settings.scope,
          pointRedemptionValue: params.settings.pointRedemptionValue,
          discountAmount,
        },
        balanceAfter: Math.max(0, available - pts),
        isExpired: false,
        referenceKey: params.referenceKey,
        reason: params.reason || 'POS checkout redemption',
        createdAt: now.toISOString(),
      };

      const nextList = [
        tx,
        ...list.map((row) => {
          const take = deductedById.get(row.id);
          return take ? { ...row, remainingPoints: Math.max(0, row.remainingPoints - take) } : row;
        }),
      ];
      writeLocal(TX_KEY(params.businessId), nextList);
      return tx;
    });
  },

  async reversePoints(params: {
    businessId: string;
    customerId: string;
    branchId?: string | null;
    saleId?: string | null;
    returnId?: string | null;
    pointsToReverse: number;
    txType: 'return_reversal' | 'void_reversal';
    referenceKey: string;
    settings: LoyaltySettings;
    reason?: string;
  }): Promise<LoyaltyTransaction> {
    const lockKey = `${params.businessId}::${params.customerId}`;
    return withCustomerLock(lockKey, async () => {
      const rev = Math.floor(Math.max(0, params.pointsToReverse));
      const scopeKey = resolveScopeKey(params.settings.scope, params.branchId);

      if (isSupabaseConfigured && params.businessId) {
        const { data, error } = await supabase.rpc('loyalty_reverse_points', {
          p_business_id: params.businessId,
          p_customer_id: params.customerId,
          p_branch_id: sanitizeUuid(params.branchId || undefined),
          p_sale_id: sanitizeUuid(params.saleId || undefined),
          p_return_id: sanitizeUuid(params.returnId || undefined),
          p_points_to_reverse: rev,
          p_tx_type: params.txType,
          p_reference_key: params.referenceKey,
          p_reason: params.reason || 'Sale return / void reversal',
        });

        if (!error && data) return mapTxRow(data);
        if (error && !isMissingSchemaError(error)) throw error;
      }

      const list = readLocal<LoyaltyTransaction[]>(TX_KEY(params.businessId), []);
      const existing = list.find((t) => t.referenceKey === params.referenceKey);
      if (existing) return existing;

      const currentBal = list
        .filter((t) => t.customerId === params.customerId && t.scopeKey === scopeKey)
        .reduce((s, t) => s + t.points, 0);

      const tx: LoyaltyTransaction = {
        id: `ltx-rev-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
        businessId: params.businessId,
        customerId: params.customerId,
        branchId: params.branchId || null,
        scopeKey,
        saleId: params.saleId || null,
        returnId: params.returnId || null,
        transactionType: params.txType,
        points: -rev,
        remainingPoints: 0,
        eligibleAmount: 0,
        ruleSnapshot: { reversedPoints: rev, saleId: params.saleId || undefined, returnId: params.returnId || undefined },
        balanceAfter: Math.max(0, currentBal - rev),
        isExpired: false,
        referenceKey: params.referenceKey,
        reason: params.reason || 'Sale return / void reversal',
        createdAt: new Date().toISOString(),
      };
      writeLocal(TX_KEY(params.businessId), [tx, ...list]);
      return tx;
    });
  },

  async createReward(businessId: string, reward: Omit<LoyaltyReward, 'id' | 'businessId' | 'usageCount' | 'createdAt'>): Promise<LoyaltyReward> {
    if (!isSupabaseConfigured || !businessId) {
      const rec: LoyaltyReward = {
        ...reward,
        id: `rew-local-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        businessId,
        usageCount: 0,
        createdAt: new Date().toISOString(),
      };
      const existing = readLocal<LoyaltyReward[]>(REWARDS_KEY(businessId), []);
      writeLocal(REWARDS_KEY(businessId), [rec, ...existing]);
      return rec;
    }

    const { data, error } = await supabase
      .from('loyalty_rewards')
      .insert({
        business_id: businessId,
        branch_id: sanitizeUuid(reward.branchId || undefined),
        title: reward.title,
        title_bn: reward.titleBn || null,
        description: reward.description || null,
        reward_type: reward.rewardType,
        coupon_code: reward.couponCode ? reward.couponCode.trim().toUpperCase() : null,
        points_cost: reward.pointsCost,
        discount_value: reward.discountValue,
        max_discount_amount: reward.maxDiscountAmount ?? null,
        free_product_id: sanitizeUuid(reward.freeProductId || undefined),
        free_product_name: reward.freeProductName || null,
        min_purchase_amount: reward.minPurchaseAmount,
        usage_limit: reward.usageLimit ?? null,
        per_customer_limit: reward.perCustomerLimit ?? 1,
        valid_from: reward.validFrom || null,
        valid_until: reward.validUntil || null,
        is_active: reward.isActive,
      })
      .select('*')
      .single();

    if (error) {
      if (isMissingSchemaError(error)) {
        const rec: LoyaltyReward = {
          ...reward,
          id: `rew-local-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          businessId,
          usageCount: 0,
          createdAt: new Date().toISOString(),
        };
        const existing = readLocal<LoyaltyReward[]>(REWARDS_KEY(businessId), []);
        writeLocal(REWARDS_KEY(businessId), [rec, ...existing]);
        return rec;
      }
      throw error;
    }

    return mapRewardRow(data);
  },

  async recordCouponRedemption(params: {
    businessId: string;
    rewardId: string;
    customerId?: string | null;
    branchId?: string | null;
    saleId?: string | null;
    couponCode?: string | null;
    discountAmount: number;
    pointsSpent: number;
    referenceKey: string;
  }): Promise<void> {
    if (!isSupabaseConfigured || !params.businessId || params.rewardId.startsWith('rew-local-')) {
      const existing = readLocal<LoyaltyRewardRedemption[]>(REDEMPTIONS_KEY(params.businessId), []);
      if (existing.some((r) => r.referenceKey === params.referenceKey)) return;
      const rec: LoyaltyRewardRedemption = {
        id: `rd-local-${Date.now()}`,
        businessId: params.businessId,
        rewardId: params.rewardId,
        customerId: params.customerId || null,
        branchId: params.branchId || null,
        saleId: params.saleId || null,
        couponCode: params.couponCode || null,
        discountAmount: params.discountAmount,
        pointsSpent: params.pointsSpent,
        referenceKey: params.referenceKey,
        createdAt: new Date().toISOString(),
      };
      writeLocal(REDEMPTIONS_KEY(params.businessId), [rec, ...existing]);
      const rewards = readLocal<LoyaltyReward[]>(REWARDS_KEY(params.businessId), []).map((rw) =>
        rw.id === params.rewardId ? { ...rw, usageCount: (rw.usageCount || 0) + 1 } : rw
      );
      writeLocal(REWARDS_KEY(params.businessId), rewards);
      return;
    }

    const { error } = await supabase.from('loyalty_reward_redemptions').insert({
      business_id: params.businessId,
      reward_id: params.rewardId,
      customer_id: sanitizeUuid(params.customerId || undefined),
      branch_id: sanitizeUuid(params.branchId || undefined),
      sale_id: sanitizeUuid(params.saleId || undefined),
      coupon_code: params.couponCode || null,
      discount_amount: params.discountAmount,
      points_spent: params.pointsSpent,
      reference_key: params.referenceKey,
    });
    if (error && !isMissingSchemaError(error) && error.code !== '23505') {
      throw error;
    }
  },

  async runExpirySweep(businessId: string): Promise<number> {
    if (!isSupabaseConfigured || !businessId) return 0;
    const { data, error } = await supabase.rpc('loyalty_expire_due_points', {
      p_business_id: businessId,
    });
    if (error) {
      if (isMissingSchemaError(error)) return 0;
      throw error;
    }
    return Number(data || 0);
  },

  getLocalCarry(businessId: string, customerId: string, scopeKey: string): number {
    const carries = readLocal<Record<string, number>>(CARRY_KEY(businessId), {});
    return Number(carries[`${customerId}::${scopeKey}`] || 0);
  },
};
