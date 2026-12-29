import { supabase, isSupabaseConfigured, sanitizeUuid } from '../lib/supabase';
import {
  LoyaltyAllocationType,
  LoyaltyCustomerProfile,
  LoyaltyLocalSyncPreview,
  LoyaltyLocalSyncResult,
  LoyaltyPointAllocation,
  LoyaltyReversalShortfallPolicy,
  LoyaltyReward,
  LoyaltyRewardRedemption,
  LoyaltySettings,
  LoyaltyStorageMode,
  LoyaltyTransaction,
  LoyaltyTransactionType,
} from '../types/loyalty';
import {
  addMonthsIso,
  createDefaultLoyaltySettings,
  resolveScopeKey,
  validateCouponRedemption,
  validatePointsRedemption,
} from '../utils/loyaltyEngine';

const SETTINGS_KEY = (bizId: string) => `PROTIVA_LOYALTY_SETTINGS_V1_${bizId || 'default'}`;
const TX_KEY = (bizId: string) => `PROTIVA_LOYALTY_TX_V1_${bizId || 'default'}`;
const ALLOC_KEY = (bizId: string) => `PROTIVA_LOYALTY_ALLOC_V1_${bizId || 'default'}`;
const PROFILES_KEY = (bizId: string) => `PROTIVA_LOYALTY_PROFILES_V1_${bizId || 'default'}`;
const REWARDS_KEY = (bizId: string) => `PROTIVA_LOYALTY_REWARDS_V1_${bizId || 'default'}`;
const REDEMPTIONS_KEY = (bizId: string) => `PROTIVA_LOYALTY_REDEMPTIONS_V1_${bizId || 'default'}`;
const CARRY_KEY = (bizId: string) => `PROTIVA_LOYALTY_CARRY_V1_${bizId || 'default'}`;
const SYNC_REPORT_KEY = (bizId: string) => `PROTIVA_LOYALTY_SYNC_REPORT_V1_${bizId || 'default'}`;

export type LoyaltyCloudErrorCode =
  | 'MIGRATION_REQUIRED'
  | 'AUTH_OR_RLS_ERROR'
  | 'NETWORK_ERROR'
  | 'RPC_ERROR'
  | 'VALIDATION_ERROR';

export class LoyaltyCloudError extends Error {
  public readonly code: LoyaltyCloudErrorCode;
  public readonly causeError?: unknown;

  constructor(code: LoyaltyCloudErrorCode, message: string, causeError?: unknown) {
    super(message);
    this.name = 'LoyaltyCloudError';
    this.code = code;
    this.causeError = causeError;
  }
}

// In-process mutex to guarantee atomic sequential execution against concurrent redemptions & expiry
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

function toCloudError(err: unknown, context: string): LoyaltyCloudError {
  if (err instanceof LoyaltyCloudError) return err;
  const code = String((err as { code?: string })?.code || '');
  const msg = String((err as { message?: string })?.message || err || 'Unknown cloud error');
  const lower = msg.toLowerCase();

  if (isMissingSchemaError(err)) {
    return new LoyaltyCloudError(
      'MIGRATION_REQUIRED',
      `${context}: Required Customer Loyalty database migrations are not yet applied in Supabase (20261225, 20261226, 20261229). Changes were NOT saved locally.`,
      err
    );
  }
  if (code === '42501' || code === '401' || code === '403' || lower.includes('unauthorized') || lower.includes('permission denied') || lower.includes('row-level security')) {
    return new LoyaltyCloudError(
      'AUTH_OR_RLS_ERROR',
      `${context}: Permission denied by cloud security policy (${msg}).`,
      err
    );
  }
  if (lower.includes('failed to fetch') || lower.includes('network') || lower.includes('timeout')) {
    return new LoyaltyCloudError(
      'NETWORK_ERROR',
      `${context}: Network connection unavailable. Changes were NOT saved locally so your cloud ledger stays accurate.`,
      err
    );
  }
  return new LoyaltyCloudError('RPC_ERROR', `${context}: ${msg}`, err);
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

function hasLocalKey(key: string): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(key) !== null;
  } catch {
    return false;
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

let localSeq = 0;
function nextLocalId(prefix: string): string {
  localSeq += 1;
  return `${prefix}-${Date.now()}-${String(localSeq).padStart(4, '0')}`;
}

function assertRefKeyConsistency(
  existing: LoyaltyTransaction,
  expectedCustomerId: string,
  expectedScopeKey: string,
  expectedType: LoyaltyTransactionType
): void {
  if (
    existing.customerId !== expectedCustomerId ||
    existing.scopeKey !== expectedScopeKey ||
    existing.transactionType !== expectedType
  ) {
    throw new LoyaltyCloudError(
      'VALIDATION_ERROR',
      `referenceKey "${existing.referenceKey}" conflicts with an existing ${existing.transactionType} transaction for another customer or scope.`
    );
  }
}

function getOrCreateLocalProfile(
  businessId: string,
  customerId: string,
  scopeKey: string
): LoyaltyCustomerProfile {
  const list = readLocal<LoyaltyCustomerProfile[]>(PROFILES_KEY(businessId), []);
  const found = list.find((p) => p.customerId === customerId && p.scopeKey === scopeKey);
  if (found) return { ...found };
  return {
    businessId,
    customerId,
    scopeKey,
    currentBalance: 0,
    pendingSpendCarry: 0,
    pointDebt: 0,
    lifetimeEarned: 0,
    lifetimeRedeemed: 0,
    lifetimeExpired: 0,
    lifetimeReversed: 0,
    updatedAt: new Date().toISOString(),
  };
}

function saveLocalProfile(profile: LoyaltyCustomerProfile): void {
  const list = readLocal<LoyaltyCustomerProfile[]>(PROFILES_KEY(profile.businessId), []);
  const idx = list.findIndex(
    (p) => p.customerId === profile.customerId && p.scopeKey === profile.scopeKey
  );
  const nextProfile: LoyaltyCustomerProfile = {
    ...profile,
    updatedAt: new Date().toISOString(),
  };
  if (idx >= 0) {
    const copy = list.slice();
    copy[idx] = nextProfile;
    writeLocal(PROFILES_KEY(profile.businessId), copy);
  } else {
    writeLocal(PROFILES_KEY(profile.businessId), [...list, nextProfile]);
  }
}

function computeConsumedMap(allocs: LoyaltyPointAllocation[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const a of allocs) {
    map.set(a.sourceTxId, (map.get(a.sourceTxId) || 0) + Math.max(0, Number(a.pointsConsumed || 0)));
  }
  return map;
}

function compareBatchFifo(a: LoyaltyTransaction, b: LoyaltyTransaction): number {
  const aExp = a.expiryDate ? new Date(a.expiryDate).getTime() : Infinity;
  const bExp = b.expiryDate ? new Date(b.expiryDate).getTime() : Infinity;
  if (aExp !== bExp) return aExp - bExp;
  const aCr = new Date(a.createdAt).getTime();
  const bCr = new Date(b.createdAt).getTime();
  if (aCr !== bCr) return aCr - bCr;
  return a.id.localeCompare(b.id);
}

/**
 * Append-only expiry sweep used ONLY in offline/unconfigured local mode (and unit tests).
 * Never mutates source earn/bonus rows in loyalty_transactions.
 */
function runLocalExpirySweepInternal(
  businessId: string,
  customerId: string,
  scopeKey: string,
  now: Date
): { expiredPoints: number; txList: LoyaltyTransaction[]; allocList: LoyaltyPointAllocation[]; profile: LoyaltyCustomerProfile } {
  const txList = readLocal<LoyaltyTransaction[]>(TX_KEY(businessId), []);
  const allocList = readLocal<LoyaltyPointAllocation[]>(ALLOC_KEY(businessId), []);
  const profile = getOrCreateLocalProfile(businessId, customerId, scopeKey);
  const consumed = computeConsumedMap(allocList);
  const nowMs = now.getTime();

  const dueBatches = txList
    .filter(
      (t) =>
        t.customerId === customerId &&
        t.scopeKey === scopeKey &&
        (t.transactionType === 'earn' || t.transactionType === 'bonus') &&
        t.points > 0 &&
        t.expiryDate != null &&
        new Date(t.expiryDate).getTime() <= nowMs
    )
    .sort(compareBatchFifo);

  const newTxRows: LoyaltyTransaction[] = [];
  const newAllocRows: LoyaltyPointAllocation[] = [];
  let totalExpired = 0;

  for (const batch of dueBatches) {
    const used = consumed.get(batch.id) || 0;
    const avail = Math.max(0, Math.floor(batch.points - used));
    if (avail <= 0) continue;

    const expRef = `expiry:${batch.id}`;
    if (txList.some((t) => t.referenceKey === expRef)) continue;

    totalExpired += avail;
    const expTx: LoyaltyTransaction = {
      id: nextLocalId('ltx-exp'),
      businessId,
      customerId,
      branchId: batch.branchId || null,
      scopeKey,
      transactionType: 'expiry',
      points: -avail,
      remainingPoints: 0,
      eligibleAmount: 0,
      ruleSnapshot: {
        expiredBatchId: batch.id,
        originalExpiryDate: batch.expiryDate || undefined,
      },
      balanceAfter: Math.max(0, profile.currentBalance - totalExpired),
      isExpired: true,
      referenceKey: expRef,
      reason: `Batch ${batch.id} expired on ${batch.expiryDate}`,
      createdAt: now.toISOString(),
    };
    const alloc: LoyaltyPointAllocation = {
      id: nextLocalId('lal'),
      businessId,
      customerId,
      branchId: batch.branchId || null,
      scopeKey,
      sourceTxId: batch.id,
      consumerTxId: expTx.id,
      allocationType: 'expiry',
      pointsConsumed: avail,
      createdAt: now.toISOString(),
    };
    consumed.set(batch.id, used + avail);
    newTxRows.push(expTx);
    newAllocRows.push(alloc);
  }

  if (totalExpired > 0) {
    profile.currentBalance = Math.max(0, profile.currentBalance - totalExpired);
    profile.lifetimeExpired += totalExpired;
    const nextTx = [...newTxRows.reverse(), ...txList];
    const nextAlloc = [...allocList, ...newAllocRows];
    writeLocal(TX_KEY(businessId), nextTx);
    writeLocal(ALLOC_KEY(businessId), nextAlloc);
    saveLocalProfile(profile);
    return { expiredPoints: totalExpired, txList: nextTx, allocList: nextAlloc, profile };
  }

  return { expiredPoints: 0, txList, allocList, profile };
}

function mapSettingsRow(row: any): LoyaltySettings {
  const defaults = createDefaultLoyaltySettings(row.business_id);
  const policy: LoyaltyReversalShortfallPolicy =
    row.reversal_shortfall_policy === 'cap_at_available' ? 'cap_at_available' : 'record_debt';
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
    reversalShortfallPolicy: policy,
    eligiblePaymentMethods: Array.isArray(row.eligible_payment_methods)
      ? row.eligible_payment_methods
      : defaults.eligiblePaymentMethods,
    eligibleCategories: Array.isArray(row.eligible_categories) ? row.eligible_categories : [],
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

function mapAllocationRow(row: any): LoyaltyPointAllocation {
  return {
    id: row.id,
    businessId: row.business_id,
    customerId: row.customer_id,
    branchId: row.branch_id || null,
    scopeKey: row.scope_key || 'business_wide',
    sourceTxId: row.source_tx_id,
    consumerTxId: row.consumer_tx_id,
    allocationType: row.allocation_type as LoyaltyAllocationType,
    pointsConsumed: Number(row.points_consumed || 0),
    createdAt: row.created_at,
  };
}

function mapProfileRow(row: any): LoyaltyCustomerProfile {
  return {
    businessId: row.business_id,
    customerId: row.customer_id,
    scopeKey: row.scope_key || 'business_wide',
    currentBalance: Number(row.current_balance || 0),
    pendingSpendCarry: Number(row.pending_spend_carry || 0),
    pointDebt: Number(row.point_debt || 0),
    lifetimeEarned: Number(row.lifetime_earned || 0),
    lifetimeRedeemed: Number(row.lifetime_redeemed || 0),
    lifetimeExpired: Number(row.lifetime_expired || 0),
    lifetimeReversed: Number(row.lifetime_reversed || 0),
    updatedAt: row.updated_at || undefined,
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
  allocations: LoyaltyPointAllocation[];
  profiles: LoyaltyCustomerProfile[];
  rewards: LoyaltyReward[];
  redemptions: LoyaltyRewardRedemption[];
  storageMode: LoyaltyStorageMode;
}

export const loyaltyService = {
  async loadBundle(businessId: string): Promise<LoyaltyBundleResult> {
    const localSettings = readLocal<LoyaltySettings>(SETTINGS_KEY(businessId), {
      ...createDefaultLoyaltySettings(businessId),
      storageMode: 'local_offline',
    });
    const localTx = readLocal<LoyaltyTransaction[]>(TX_KEY(businessId), []);
    const localAlloc = readLocal<LoyaltyPointAllocation[]>(ALLOC_KEY(businessId), []);
    const localProfiles = readLocal<LoyaltyCustomerProfile[]>(PROFILES_KEY(businessId), []);
    const localRewards = readLocal<LoyaltyReward[]>(REWARDS_KEY(businessId), []);
    const localRedemptions = readLocal<LoyaltyRewardRedemption[]>(REDEMPTIONS_KEY(businessId), []);

    if (!isSupabaseConfigured || !businessId) {
      return {
        settings: { ...localSettings, storageMode: 'local_offline' },
        transactions: localTx,
        allocations: localAlloc,
        profiles: localProfiles,
        rewards: localRewards,
        redemptions: localRedemptions,
        storageMode: 'local_offline',
      };
    }

    const [settingsRes, txRes, rewardsRes, redemptionsRes, allocRes, profilesRes] = await Promise.all([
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
      supabase
        .from('loyalty_point_allocations')
        .select('*')
        .eq('business_id', businessId)
        .order('created_at', { ascending: true }),
      supabase
        .from('loyalty_customer_profiles')
        .select('*')
        .eq('business_id', businessId),
    ]);

    const anyMissingSchema = [
      settingsRes.error,
      txRes.error,
      rewardsRes.error,
      redemptionsRes.error,
      allocRes.error,
      profilesRes.error,
    ].some((e) => e && isMissingSchemaError(e));

    if (anyMissingSchema) {
      // Surface cloud_migration_required explicitly while keeping legacy local records read-only intact.
      return {
        settings: { ...localSettings, storageMode: 'cloud_migration_required' },
        transactions: localTx,
        allocations: localAlloc,
        profiles: localProfiles,
        rewards: localRewards,
        redemptions: localRedemptions,
        storageMode: 'cloud_migration_required',
      };
    }

    // Never mask auth, permission, or network errors with local fallback balances.
    if (settingsRes.error) throw toCloudError(settingsRes.error, 'Load loyalty settings');
    if (txRes.error) throw toCloudError(txRes.error, 'Load loyalty transactions');
    if (rewardsRes.error) throw toCloudError(rewardsRes.error, 'Load loyalty rewards');
    if (redemptionsRes.error) throw toCloudError(redemptionsRes.error, 'Load loyalty redemptions');
    if (allocRes.error) throw toCloudError(allocRes.error, 'Load loyalty allocations');
    if (profilesRes.error) throw toCloudError(profilesRes.error, 'Load loyalty profiles');

    return {
      settings: settingsRes.data
        ? mapSettingsRow(settingsRes.data)
        : { ...createDefaultLoyaltySettings(businessId), storageMode: 'supabase' },
      transactions: (txRes.data || []).map(mapTxRow),
      allocations: (allocRes.data || []).map(mapAllocationRow),
      profiles: (profilesRes.data || []).map(mapProfileRow),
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
  ): Promise<{ data: LoyaltySettings; storageMode: LoyaltyStorageMode }> {
    if (!isAuthorizedOwnerOrAdmin) {
      throw new LoyaltyCloudError(
        'AUTH_OR_RLS_ERROR',
        'Only authorized Owners or Super Admins can modify loyalty settings.'
      );
    }
    if (settings.earnSpendUnit <= 0 || settings.earnPointsPerUnit <= 0) {
      throw new LoyaltyCloudError('VALIDATION_ERROR', 'Earning spend unit and points per unit must be greater than zero.');
    }
    if (settings.expiryMonths < 1 || settings.expiryMonths > 120) {
      throw new LoyaltyCloudError('VALIDATION_ERROR', 'Point expiry must be between 1 and 120 months.');
    }
    if (settings.pointRedemptionValue <= 0) {
      throw new LoyaltyCloudError('VALIDATION_ERROR', 'Point redemption value must be greater than zero.');
    }
    if (settings.minRedemptionPoints < 0) {
      throw new LoyaltyCloudError('VALIDATION_ERROR', 'Minimum redemption points cannot be negative.');
    }
    if (settings.maxRedemptionPercentPerInvoice < 0 || settings.maxRedemptionPercentPerInvoice > 100) {
      throw new LoyaltyCloudError('VALIDATION_ERROR', 'Max redemption percentage must be between 0 and 100.');
    }

    const updated: LoyaltySettings = {
      ...settings,
      businessId,
      reversalShortfallPolicy:
        settings.reversalShortfallPolicy === 'cap_at_available' ? 'cap_at_available' : 'record_debt',
      updatedAt: new Date().toISOString(),
    };

    if (!isSupabaseConfigured || !businessId) {
      const localCopy = { ...updated, storageMode: 'local_offline' as const };
      writeLocal(SETTINGS_KEY(businessId), localCopy);
      return { data: localCopy, storageMode: 'local_offline' };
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
          reversal_shortfall_policy: updated.reversalShortfallPolicy,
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
      // NEVER silently fall back to localStorage in cloud mode.
      throw toCloudError(error, 'Save loyalty settings');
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

        if (error || !data) {
          // NEVER silently write production loyalty earn records locally when cloud fails.
          throw toCloudError(error || new Error('Empty response from loyalty_earn_points'), 'Earn loyalty points');
        }
        return mapTxRow(data);
      }

      // Local-offline mode ONLY (when Supabase is not configured / unit tests)
      const swept = runLocalExpirySweepInternal(params.businessId, params.customerId, scopeKey, now);
      const list = swept.txList;
      const allocList = swept.allocList;
      const existingByRef = list.find((t) => t.referenceKey === params.referenceKey);
      if (existingByRef) {
        assertRefKeyConsistency(existingByRef, params.customerId, scopeKey, 'earn');
        return existingByRef;
      }

      if (params.saleId && params.paymentId) {
        const existingByPayment = list.find(
          (t) =>
            t.businessId === params.businessId &&
            t.transactionType === 'earn' &&
            t.saleId === params.saleId &&
            t.paymentId === params.paymentId
        );
        if (existingByPayment) {
          return existingByPayment;
        }
      }

      const grossPts = Math.max(0, Math.floor(params.pointsToAward));
      const profile = swept.profile;
      const debtOffset = Math.min(profile.pointDebt, grossPts);
      const netPts = grossPts - debtOffset;
      const newBalance = Math.max(0, profile.currentBalance + netPts);

      const tx: LoyaltyTransaction = {
        id: nextLocalId('ltx-earn'),
        businessId: params.businessId,
        customerId: params.customerId,
        branchId: params.branchId || null,
        scopeKey,
        saleId: params.saleId || null,
        paymentId: params.paymentId || null,
        transactionType: 'earn',
        points: grossPts,
        remainingPoints: netPts,
        eligibleAmount: params.eligibleAmount,
        ruleSnapshot: {
          scope: params.settings.scope,
          earnSpendUnit: params.settings.earnSpendUnit,
          earnPointsPerUnit: params.settings.earnPointsPerUnit,
          remainderMode: params.settings.remainderMode,
          expiryMonths: params.settings.expiryMonths,
          pointRedemptionValue: params.settings.pointRedemptionValue,
          debtOffsetPoints: debtOffset > 0 ? debtOffset : undefined,
        },
        balanceAfter: newBalance,
        expiryDate: addMonthsIso(now, params.settings.expiryMonths),
        isExpired: false,
        referenceKey: params.referenceKey,
        reason: params.reason || 'Eligible purchase points',
        createdAt: now.toISOString(),
      };

      const nextAllocs = allocList.slice();
      if (debtOffset > 0) {
        // Mirror SQL migration 20261229: record adjustment_debit allocation so offset points
        // cannot be double-spent when computing batch availability from allocations.
        nextAllocs.push({
          id: nextLocalId('lal-debt'),
          businessId: params.businessId,
          customerId: params.customerId,
          branchId: params.branchId || null,
          scopeKey,
          sourceTxId: tx.id,
          consumerTxId: tx.id,
          allocationType: 'adjustment_debit',
          pointsConsumed: debtOffset,
          createdAt: now.toISOString(),
        });
      }

      profile.pointDebt = Math.max(0, profile.pointDebt - debtOffset);
      profile.currentBalance = newBalance;
      profile.lifetimeEarned += grossPts;
      profile.pendingSpendCarry = Math.max(0, Number(params.carryAfter ?? 0));

      writeLocal(TX_KEY(params.businessId), [tx, ...list]);
      writeLocal(ALLOC_KEY(params.businessId), nextAllocs);
      saveLocalProfile(profile);
      const carries = readLocal<Record<string, number>>(CARRY_KEY(params.businessId), {});
      carries[`${params.customerId}::${scopeKey}`] = profile.pendingSpendCarry;
      writeLocal(CARRY_KEY(params.businessId), carries);
      return tx;
    });
  },

  async expireDuePoints(
    businessId: string,
    customerId: string,
    scopeKey: string,
    now?: Date
  ): Promise<number> {
    const lockKey = `${businessId}::${customerId}`;
    return withCustomerLock(lockKey, async () => {
      if (isSupabaseConfigured && businessId) {
        const { data, error } = await supabase.rpc('loyalty_expire_due_points', {
          p_business_id: businessId,
          p_customer_id: customerId,
          p_scope_key: scopeKey,
        });
        if (error) throw toCloudError(error, 'Expire due loyalty points');
        return Number(data || 0);
      }

      const swept = runLocalExpirySweepInternal(businessId, customerId, scopeKey, now || new Date());
      return swept.expiredPoints;
    });
  },

  async redeemPoints(params: {
    businessId: string;
    customerId: string;
    branchId?: string | null;
    saleId?: string | null;
    points: number;
    invoiceTotal?: number;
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
        throw new LoyaltyCloudError('VALIDATION_ERROR', 'Redemption points must be greater than zero.');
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
          p_invoice_total: params.invoiceTotal ?? null,
        });

        if (error || !data) {
          throw toCloudError(error || new Error('Empty response from loyalty_redeem_points'), 'Redeem loyalty points');
        }
        return mapTxRow(data);
      }

      // Local-offline mode ONLY
      const swept = runLocalExpirySweepInternal(params.businessId, params.customerId, scopeKey, now);
      const list = swept.txList;
      const allocList = swept.allocList;
      const profile = swept.profile;

      const existing = list.find((t) => t.referenceKey === params.referenceKey);
      if (existing) {
        assertRefKeyConsistency(existing, params.customerId, scopeKey, 'redeem');
        return existing;
      }

      const consumed = computeConsumedMap(allocList);
      const nowMs = now.getTime();
      const activeBatches = list
        .filter(
          (t) =>
            t.customerId === params.customerId &&
            t.scopeKey === scopeKey &&
            (t.transactionType === 'earn' || t.transactionType === 'bonus') &&
            t.points > 0 &&
            (!t.expiryDate || new Date(t.expiryDate).getTime() > nowMs)
        )
        .map((batch) => ({
          batch,
          available: Math.max(0, Math.floor(batch.points - (consumed.get(batch.id) || 0))),
        }))
        .filter((entry) => entry.available > 0)
        .sort((a, b) => compareBatchFifo(a.batch, b.batch));

      const available = activeBatches.reduce((s, b) => s + b.available, 0);

      const invoiceTotal = params.invoiceTotal ?? Number.MAX_SAFE_INTEGER;
      const check = validatePointsRedemption({
        settings: params.settings,
        availableBalance: available,
        requestedPoints: pts,
        invoiceTotal,
      });
      if (!check.ok) {
        throw new LoyaltyCloudError('VALIDATION_ERROR', check.message || 'Redemption rejected by loyalty policy.');
      }

      const discountAmount = Math.round(pts * params.settings.pointRedemptionValue * 100) / 100;
      if (params.invoiceTotal != null && discountAmount > params.invoiceTotal + 0.01) {
        throw new LoyaltyCloudError('VALIDATION_ERROR', 'Redemption discount cannot exceed invoice payable amount.');
      }

      const tx: LoyaltyTransaction = {
        id: nextLocalId('ltx-red'),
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
          invoiceTotal: params.invoiceTotal,
        },
        balanceAfter: Math.max(0, available - pts),
        isExpired: false,
        referenceKey: params.referenceKey,
        reason: params.reason || 'POS checkout redemption',
        createdAt: now.toISOString(),
      };

      let remaining = pts;
      const newAllocs: LoyaltyPointAllocation[] = [];
      let allocatedTotal = 0;
      for (const entry of activeBatches) {
        if (remaining <= 0) break;
        const take = Math.min(remaining, entry.available);
        newAllocs.push({
          id: nextLocalId('lal'),
          businessId: params.businessId,
          customerId: params.customerId,
          branchId: params.branchId || null,
          scopeKey,
          sourceTxId: entry.batch.id,
          consumerTxId: tx.id,
          allocationType: 'redeem',
          pointsConsumed: take,
          createdAt: now.toISOString(),
        });
        remaining -= take;
        allocatedTotal += take;
      }

      if (allocatedTotal !== pts) {
        throw new LoyaltyCloudError('VALIDATION_ERROR', 'Atomic FIFO allocation mismatch. Redemption aborted.');
      }

      profile.currentBalance = Math.max(0, available - pts);
      profile.lifetimeRedeemed += pts;

      writeLocal(TX_KEY(params.businessId), [tx, ...list]);
      writeLocal(ALLOC_KEY(params.businessId), [...allocList, ...newAllocs]);
      saveLocalProfile(profile);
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
    now?: Date;
  }): Promise<LoyaltyTransaction> {
    const lockKey = `${params.businessId}::${params.customerId}`;
    return withCustomerLock(lockKey, async () => {
      const requestedRev = Math.floor(Math.max(0, params.pointsToReverse));
      const scopeKey = resolveScopeKey(params.settings.scope, params.branchId);
      const now = params.now || new Date();

      if (isSupabaseConfigured && params.businessId) {
        const { data, error } = await supabase.rpc('loyalty_reverse_points', {
          p_business_id: params.businessId,
          p_customer_id: params.customerId,
          p_branch_id: sanitizeUuid(params.branchId || undefined),
          p_sale_id: sanitizeUuid(params.saleId || undefined),
          p_return_id: sanitizeUuid(params.returnId || undefined),
          p_points_to_reverse: requestedRev,
          p_tx_type: params.txType,
          p_reference_key: params.referenceKey,
          p_reason: params.reason || 'Sale return / void reversal',
        });

        if (error || !data) {
          throw toCloudError(error || new Error('Empty response from loyalty_reverse_points'), 'Reverse loyalty points');
        }
        return mapTxRow(data);
      }

      // Local-offline mode ONLY
      const swept = runLocalExpirySweepInternal(params.businessId, params.customerId, scopeKey, now);
      const list = swept.txList;
      const allocList = swept.allocList;
      const profile = swept.profile;

      const existingByRef = list.find((t) => t.referenceKey === params.referenceKey);
      if (existingByRef) {
        assertRefKeyConsistency(existingByRef, params.customerId, scopeKey, params.txType);
        return existingByRef;
      }

      if (params.returnId) {
        const existingReturn = list.find(
          (t) =>
            t.businessId === params.businessId &&
            t.returnId === params.returnId &&
            (t.transactionType === 'return_reversal' || t.transactionType === 'void_reversal')
        );
        if (existingReturn) return existingReturn;
      }
      if (params.saleId && params.txType === 'void_reversal') {
        const existingVoid = list.find(
          (t) =>
            t.businessId === params.businessId &&
            t.saleId === params.saleId &&
            t.transactionType === 'void_reversal'
        );
        if (existingVoid) return existingVoid;
      }

      let maxReversible = requestedRev;
      if (params.saleId) {
        const saleEarned = list
          .filter(
            (t) =>
              t.saleId === params.saleId &&
              t.customerId === params.customerId &&
              (t.transactionType === 'earn' || t.transactionType === 'bonus')
          )
          .reduce((s, t) => s + Math.max(0, t.points), 0);
        const alreadyReversed = list
          .filter(
            (t) =>
              t.saleId === params.saleId &&
              t.customerId === params.customerId &&
              (t.transactionType === 'return_reversal' || t.transactionType === 'void_reversal')
          )
          .reduce((s, t) => s + Math.abs(t.points), 0);
        maxReversible = Math.max(0, saleEarned - alreadyReversed);
      }

      const targetRev = Math.min(requestedRev, maxReversible);
      const consumed = computeConsumedMap(allocList);
      const nowMs = now.getTime();

      const candidateBatches = list
        .filter(
          (t) =>
            t.customerId === params.customerId &&
            t.scopeKey === scopeKey &&
            (t.transactionType === 'earn' || t.transactionType === 'bonus') &&
            t.points > 0 &&
            (!t.expiryDate || new Date(t.expiryDate).getTime() > nowMs)
        )
        .map((batch) => ({
          batch,
          available: Math.max(0, Math.floor(batch.points - (consumed.get(batch.id) || 0))),
        }))
        .filter((e) => e.available > 0)
        .sort((a, b) => {
          const aMatch = params.saleId && a.batch.saleId === params.saleId ? 0 : 1;
          const bMatch = params.saleId && b.batch.saleId === params.saleId ? 0 : 1;
          if (aMatch !== bMatch) return aMatch - bMatch;
          return compareBatchFifo(a.batch, b.batch);
        });

      const availablePoints = candidateBatches.reduce((s, b) => s + b.available, 0);
      const policy: LoyaltyReversalShortfallPolicy =
        params.settings.reversalShortfallPolicy === 'cap_at_available' ? 'cap_at_available' : 'record_debt';
      const deductedFromBalance = Math.min(targetRev, availablePoints);
      const shortfall = Math.max(0, targetRev - deductedFromBalance);

      const tx: LoyaltyTransaction = {
        id: nextLocalId('ltx-rev'),
        businessId: params.businessId,
        customerId: params.customerId,
        branchId: params.branchId || null,
        scopeKey,
        saleId: params.saleId || null,
        returnId: params.returnId || null,
        transactionType: params.txType,
        points: -deductedFromBalance,
        remainingPoints: 0,
        eligibleAmount: 0,
        ruleSnapshot: {
          reversedPoints: deductedFromBalance,
          shortfallPoints: shortfall,
          shortfallPolicy: policy,
          saleId: params.saleId || undefined,
          returnId: params.returnId || undefined,
        },
        balanceAfter: Math.max(0, availablePoints - deductedFromBalance),
        isExpired: false,
        referenceKey: params.referenceKey,
        reason: params.reason || 'Sale return / void reversal',
        createdAt: now.toISOString(),
      };

      let remaining = deductedFromBalance;
      const newAllocs: LoyaltyPointAllocation[] = [];
      for (const entry of candidateBatches) {
        if (remaining <= 0) break;
        const take = Math.min(remaining, entry.available);
        newAllocs.push({
          id: nextLocalId('lal'),
          businessId: params.businessId,
          customerId: params.customerId,
          branchId: params.branchId || null,
          scopeKey,
          sourceTxId: entry.batch.id,
          consumerTxId: tx.id,
          allocationType: params.txType,
          pointsConsumed: take,
          createdAt: now.toISOString(),
        });
        remaining -= take;
      }

      profile.currentBalance = Math.max(0, availablePoints - deductedFromBalance);
      profile.lifetimeReversed += deductedFromBalance;
      if (shortfall > 0 && policy === 'record_debt') {
        profile.pointDebt += shortfall;
      }

      writeLocal(TX_KEY(params.businessId), [tx, ...list]);
      writeLocal(ALLOC_KEY(params.businessId), [...allocList, ...newAllocs]);
      saveLocalProfile(profile);
      return tx;
    });
  },

  async createReward(
    businessId: string,
    reward: Omit<LoyaltyReward, 'id' | 'businessId' | 'usageCount' | 'createdAt'>
  ): Promise<LoyaltyReward> {
    if (!isSupabaseConfigured || !businessId) {
      const rec: LoyaltyReward = {
        ...reward,
        id: nextLocalId('rew-local'),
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

    if (error || !data) {
      throw toCloudError(error || new Error('Empty response creating reward'), 'Create loyalty reward');
    }

    return mapRewardRow(data);
  },

  async redeemReward(params: {
    businessId: string;
    rewardId: string;
    customerId?: string | null;
    branchId?: string | null;
    saleId?: string | null;
    invoiceTotal: number;
    couponCode?: string | null;
    referenceKey: string;
    settings?: LoyaltySettings;
    now?: Date;
  }): Promise<{ discountAmount: number; pointsSpent: number }> {
    if (isSupabaseConfigured && params.businessId) {
      if (params.rewardId.startsWith('rew-local-')) {
        throw new LoyaltyCloudError(
          'VALIDATION_ERROR',
          'This reward exists only in local storage. Sync local loyalty records to cloud before redeeming it.'
        );
      }
      // Exact 7-parameter signature matching supabase/migrations/20261226 & 20261229.
      const { data, error } = await supabase.rpc('loyalty_redeem_reward', {
        p_business_id: params.businessId,
        p_reward_id: params.rewardId,
        p_customer_id: sanitizeUuid(params.customerId || undefined),
        p_branch_id: sanitizeUuid(params.branchId || undefined),
        p_sale_id: sanitizeUuid(params.saleId || undefined),
        p_purchase_total: params.invoiceTotal,
        p_reference_key: params.referenceKey,
      });
      if (error || !data) {
        throw toCloudError(error || new Error('Empty response from loyalty_redeem_reward'), 'Redeem loyalty reward');
      }
      return {
        discountAmount: Number(data.discount_amount || 0),
        pointsSpent: Number(data.points_spent || 0),
      };
    }

    const lockKey = `${params.businessId}::${params.customerId || 'walkin'}`;
    return withCustomerLock(lockKey, async () => {
      const rewards = readLocal<LoyaltyReward[]>(REWARDS_KEY(params.businessId), []);
      const redemptions = readLocal<LoyaltyRewardRedemption[]>(REDEMPTIONS_KEY(params.businessId), []);
      const existing = redemptions.find((r) => r.referenceKey === params.referenceKey);
      if (existing) {
        return { discountAmount: existing.discountAmount, pointsSpent: existing.pointsSpent };
      }

      const reward = rewards.find((r) => r.id === params.rewardId && r.businessId === params.businessId);
      if (!reward) {
        throw new LoyaltyCloudError('VALIDATION_ERROR', 'Reward does not exist in this business.');
      }

      const settings = params.settings || createDefaultLoyaltySettings(params.businessId);
      const scopeKey = resolveScopeKey(settings.scope, params.branchId);
      const now = params.now || new Date();

      let available = 0;
      if (params.customerId) {
        const swept = runLocalExpirySweepInternal(params.businessId, params.customerId, scopeKey, now);
        available = swept.profile.currentBalance;
      }

      const check = validateCouponRedemption({
        couponCode: params.couponCode || reward.couponCode || '',
        rewards: [reward],
        redemptions,
        customerId: params.customerId || undefined,
        customerAvailablePoints: available,
        branchId: params.branchId || undefined,
        purchaseTotal: params.invoiceTotal,
        now,
      });
      if (!check.valid) {
        throw new LoyaltyCloudError('VALIDATION_ERROR', check.message || 'Reward redemption rejected.');
      }

      if (reward.pointsCost > 0 && params.customerId) {
        const txList = readLocal<LoyaltyTransaction[]>(TX_KEY(params.businessId), []);
        const allocList = readLocal<LoyaltyPointAllocation[]>(ALLOC_KEY(params.businessId), []);
        const profile = getOrCreateLocalProfile(params.businessId, params.customerId, scopeKey);
        const consumed = computeConsumedMap(allocList);
        const nowMs = now.getTime();
        const activeBatches = txList
          .filter(
            (t) =>
              t.customerId === params.customerId &&
              t.scopeKey === scopeKey &&
              (t.transactionType === 'earn' || t.transactionType === 'bonus') &&
              t.points > 0 &&
              (!t.expiryDate || new Date(t.expiryDate).getTime() > nowMs)
          )
          .map((batch) => ({
            batch,
            available: Math.max(0, Math.floor(batch.points - (consumed.get(batch.id) || 0))),
          }))
          .filter((e) => e.available > 0)
          .sort((a, b) => compareBatchFifo(a.batch, b.batch));

        const totalAvail = activeBatches.reduce((s, e) => s + e.available, 0);
        if (totalAvail < reward.pointsCost) {
          throw new LoyaltyCloudError('VALIDATION_ERROR', 'Insufficient non-expired loyalty points for this reward.');
        }

        const redTx: LoyaltyTransaction = {
          id: nextLocalId('ltx-rwd'),
          businessId: params.businessId,
          customerId: params.customerId,
          branchId: params.branchId || null,
          scopeKey,
          saleId: params.saleId || null,
          rewardId: reward.id,
          couponCode: reward.couponCode || null,
          transactionType: 'redeem',
          points: -reward.pointsCost,
          remainingPoints: 0,
          eligibleAmount: check.discountAmount,
          ruleSnapshot: { discountAmount: check.discountAmount, invoiceTotal: params.invoiceTotal },
          balanceAfter: Math.max(0, totalAvail - reward.pointsCost),
          isExpired: false,
          referenceKey: `${params.referenceKey}:pts`,
          reason: `Reward redeemed: ${reward.title}`,
          createdAt: now.toISOString(),
        };

        let left = reward.pointsCost;
        const newAllocs: LoyaltyPointAllocation[] = [];
        for (const e of activeBatches) {
          if (left <= 0) break;
          const take = Math.min(left, e.available);
          newAllocs.push({
            id: nextLocalId('lal'),
            businessId: params.businessId,
            customerId: params.customerId,
            branchId: params.branchId || null,
            scopeKey,
            sourceTxId: e.batch.id,
            consumerTxId: redTx.id,
            allocationType: 'redeem',
            pointsConsumed: take,
            createdAt: now.toISOString(),
          });
          left -= take;
        }
        profile.currentBalance = Math.max(0, totalAvail - reward.pointsCost);
        profile.lifetimeRedeemed += reward.pointsCost;
        writeLocal(TX_KEY(params.businessId), [redTx, ...txList]);
        writeLocal(ALLOC_KEY(params.businessId), [...allocList, ...newAllocs]);
        saveLocalProfile(profile);
      }

      const rec: LoyaltyRewardRedemption = {
        id: nextLocalId('rd-local'),
        businessId: params.businessId,
        rewardId: reward.id,
        customerId: params.customerId || null,
        branchId: params.branchId || null,
        saleId: params.saleId || null,
        couponCode: params.couponCode || reward.couponCode || null,
        discountAmount: check.discountAmount,
        pointsSpent: reward.pointsCost || 0,
        referenceKey: params.referenceKey,
        createdAt: now.toISOString(),
      };
      writeLocal(REDEMPTIONS_KEY(params.businessId), [rec, ...redemptions]);
      writeLocal(
        REWARDS_KEY(params.businessId),
        rewards.map((rw) =>
          rw.id === reward.id ? { ...rw, usageCount: (rw.usageCount || 0) + 1 } : rw
        )
      );

      return { discountAmount: check.discountAmount, pointsSpent: reward.pointsCost || 0 };
    });
  },

  async runExpirySweep(businessId: string): Promise<number> {
    if (!isSupabaseConfigured || !businessId) return 0;
    const { data, error } = await supabase.rpc('loyalty_expire_due_points', {
      p_business_id: businessId,
    });
    if (error) {
      throw toCloudError(error, 'Run loyalty expiry sweep');
    }
    return Number(data || 0);
  },

  getLocalCarry(businessId: string, customerId: string, scopeKey: string): number {
    const profile = getOrCreateLocalProfile(businessId, customerId, scopeKey);
    if (profile.pendingSpendCarry > 0) return profile.pendingSpendCarry;
    const carries = readLocal<Record<string, number>>(CARRY_KEY(businessId), {});
    return Number(carries[`${customerId}::${scopeKey}`] || 0);
  },

  /**
   * Read-only inspection of any locally saved loyalty records for safe migration to cloud.
   * Never deletes or modifies local records.
   */
  inspectLocalLegacyData(businessId: string): LoyaltyLocalSyncPreview {
    const hasSettings = hasLocalKey(SETTINGS_KEY(businessId));
    const txList = readLocal<LoyaltyTransaction[]>(TX_KEY(businessId), []);
    const rewards = readLocal<LoyaltyReward[]>(REWARDS_KEY(businessId), []);
    const redemptions = readLocal<LoyaltyRewardRedemption[]>(REDEMPTIONS_KEY(businessId), []);
    const lastReport = readLocal<LoyaltyLocalSyncResult | null>(SYNC_REPORT_KEY(businessId), null);

    const earnCount = txList.filter((t) => t.transactionType === 'earn' || t.transactionType === 'bonus').length;
    const redeemCount = txList.filter((t) => t.transactionType === 'redeem').length;
    const reversalCount = txList.filter(
      (t) => t.transactionType === 'return_reversal' || t.transactionType === 'void_reversal'
    ).length;

    return {
      businessId,
      hasLocalData: hasSettings || txList.length > 0 || rewards.length > 0 || redemptions.length > 0,
      hasSettings,
      transactionCount: txList.length,
      earnCount,
      redeemCount,
      reversalCount,
      rewardCount: rewards.length,
      redemptionCount: redemptions.length,
      lastSyncAt: lastReport?.syncedAt,
      lastSyncedCount: lastReport
        ? lastReport.rewardsSynced + lastReport.transactionsSynced + lastReport.redemptionsSynced
        : undefined,
    };
  },

  /**
   * Safe, duplicate-resistant Local-to-Cloud sync.
   * Preserves ALL localStorage records untouched and replays operations in chronological
   * order using idempotent reference keys so re-running never duplicates points or rewards.
   */
  async syncLocalRecordsToCloud(
    businessId: string,
    options: { isOwnerOrAdmin: boolean; syncSettings?: boolean }
  ): Promise<LoyaltyLocalSyncResult> {
    if (!options.isOwnerOrAdmin) {
      throw new LoyaltyCloudError(
        'AUTH_OR_RLS_ERROR',
        'Only authorized Owners or Super Admins can sync local loyalty records to cloud.'
      );
    }
    if (!isSupabaseConfigured || !businessId) {
      throw new LoyaltyCloudError(
        'NETWORK_ERROR',
        'Cloud database is not configured. Local records remain safely preserved on this device.'
      );
    }

    const bundle = await this.loadBundle(businessId);
    if (bundle.storageMode !== 'supabase') {
      throw new LoyaltyCloudError(
        'MIGRATION_REQUIRED',
        'Apply the Loyalty Program Supabase migrations (20261225, 20261226, 20261229) before syncing local records.'
      );
    }

    const result: LoyaltyLocalSyncResult = {
      syncedAt: new Date().toISOString(),
      settingsSynced: false,
      rewardsSynced: 0,
      rewardsSkipped: 0,
      transactionsSynced: 0,
      transactionsSkipped: 0,
      redemptionsSynced: 0,
      redemptionsSkipped: 0,
      errors: [],
      preservedLocalRecords: true,
    };

    // 1. Optional settings sync
    if (options.syncSettings && hasLocalKey(SETTINGS_KEY(businessId))) {
      try {
        const localSettings = readLocal<LoyaltySettings | null>(SETTINGS_KEY(businessId), null);
        if (localSettings) {
          await this.saveSettings(businessId, localSettings, true);
          result.settingsSynced = true;
        }
      } catch (err: any) {
        result.errors.push(`Settings sync failed: ${err?.message || String(err)}`);
      }
    }

    // 2. Rewards sync (dedupe by normalized title + couponCode)
    const cloudRewardByKey = new Map<string, LoyaltyReward>();
    for (const r of bundle.rewards) {
      const k = `${r.title.trim().toLowerCase()}::${(r.couponCode || '').trim().toUpperCase()}`;
      cloudRewardByKey.set(k, r);
    }
    const localToCloudRewardId = new Map<string, string>();
    const localRewards = readLocal<LoyaltyReward[]>(REWARDS_KEY(businessId), []);
    for (const rw of localRewards) {
      const k = `${rw.title.trim().toLowerCase()}::${(rw.couponCode || '').trim().toUpperCase()}`;
      const existingCloud = cloudRewardByKey.get(k);
      if (existingCloud) {
        localToCloudRewardId.set(rw.id, existingCloud.id);
        result.rewardsSkipped += 1;
        continue;
      }
      try {
        const created = await this.createReward(businessId, {
          branchId: rw.branchId || null,
          title: rw.title,
          titleBn: rw.titleBn,
          description: rw.description,
          rewardType: rw.rewardType,
          couponCode: rw.couponCode || null,
          pointsCost: rw.pointsCost,
          discountValue: rw.discountValue,
          maxDiscountAmount: rw.maxDiscountAmount ?? null,
          freeProductId: rw.freeProductId || null,
          freeProductName: rw.freeProductName || null,
          minPurchaseAmount: rw.minPurchaseAmount,
          usageLimit: rw.usageLimit ?? null,
          perCustomerLimit: rw.perCustomerLimit ?? 1,
          validFrom: rw.validFrom || null,
          validUntil: rw.validUntil || null,
          isActive: rw.isActive,
        });
        cloudRewardByKey.set(k, created);
        localToCloudRewardId.set(rw.id, created.id);
        result.rewardsSynced += 1;
      } catch (err: any) {
        result.errors.push(`Reward "${rw.title}": ${err?.message || String(err)}`);
      }
    }

    // 3. Transactions sync in chronological order with strict duplicate prevention
    const cloudRefSet = new Set(bundle.transactions.map((t) => t.referenceKey));
    const localTx = readLocal<LoyaltyTransaction[]>(TX_KEY(businessId), [])
      .slice()
      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

    const activeSettings = bundle.settings;
    const typeRank = (t: LoyaltyTransactionType) =>
      t === 'earn' || t === 'bonus' ? 0 : t === 'redeem' ? 1 : 2;

    localTx.sort((a, b) => {
      const rDiff = typeRank(a.transactionType) - typeRank(b.transactionType);
      if (rDiff !== 0) return rDiff;
      return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
    });

    for (const tx of localTx) {
      if (!tx.referenceKey || cloudRefSet.has(tx.referenceKey)) {
        result.transactionsSkipped += 1;
        continue;
      }
      try {
        if (tx.transactionType === 'earn' || tx.transactionType === 'bonus') {
          await this.earnPoints({
            businessId,
            customerId: tx.customerId,
            branchId: tx.branchId || null,
            saleId: tx.saleId || null,
            paymentId: tx.paymentId || null,
            eligibleAmount: tx.eligibleAmount,
            pointsToAward: Math.max(0, tx.points),
            referenceKey: tx.referenceKey,
            settings: activeSettings,
            reason: tx.reason || 'Migrated from local storage',
          });
          cloudRefSet.add(tx.referenceKey);
          result.transactionsSynced += 1;
        } else if (tx.transactionType === 'redeem') {
          // Skip reward-points mirror rows because redemption sync replays them atomically
          if (tx.rewardId) {
            result.transactionsSkipped += 1;
            continue;
          }
          await this.redeemPoints({
            businessId,
            customerId: tx.customerId,
            branchId: tx.branchId || null,
            saleId: tx.saleId || null,
            points: Math.abs(tx.points),
            invoiceTotal: tx.ruleSnapshot?.invoiceTotal,
            referenceKey: tx.referenceKey,
            settings: activeSettings,
            reason: tx.reason || 'Migrated redemption from local storage',
          });
          cloudRefSet.add(tx.referenceKey);
          result.transactionsSynced += 1;
        } else if (
          tx.transactionType === 'return_reversal' ||
          tx.transactionType === 'void_reversal'
        ) {
          if (!tx.saleId) {
            result.transactionsSkipped += 1;
            continue;
          }
          await this.reversePoints({
            businessId,
            customerId: tx.customerId,
            branchId: tx.branchId || null,
            saleId: tx.saleId,
            returnId: tx.returnId || null,
            pointsToReverse: Math.abs(tx.points),
            txType: tx.transactionType,
            referenceKey: tx.referenceKey,
            settings: activeSettings,
            reason: tx.reason || 'Migrated reversal from local storage',
          });
          cloudRefSet.add(tx.referenceKey);
          result.transactionsSynced += 1;
        } else {
          result.transactionsSkipped += 1;
        }
      } catch (err: any) {
        result.errors.push(`Tx ${tx.referenceKey}: ${err?.message || String(err)}`);
      }
    }

    // 4. Reward redemptions sync (idempotent by referenceKey)
    const cloudRedRefSet = new Set(bundle.redemptions.map((r) => r.referenceKey));
    const localRedemptions = readLocal<LoyaltyRewardRedemption[]>(REDEMPTIONS_KEY(businessId), []);
    for (const rd of localRedemptions) {
      if (!rd.referenceKey || cloudRedRefSet.has(rd.referenceKey)) {
        result.redemptionsSkipped += 1;
        continue;
      }
      const mappedRewardId = localToCloudRewardId.get(rd.rewardId) || rd.rewardId;
      if (mappedRewardId.startsWith('rew-local-')) {
        result.errors.push(`Redemption ${rd.referenceKey}: parent reward not yet synced.`);
        continue;
      }
      try {
        await this.redeemReward({
          businessId,
          rewardId: mappedRewardId,
          customerId: rd.customerId || null,
          branchId: rd.branchId || null,
          saleId: rd.saleId || null,
          invoiceTotal: Math.max(0, rd.discountAmount),
          referenceKey: rd.referenceKey,
          settings: activeSettings,
        });
        cloudRedRefSet.add(rd.referenceKey);
        result.redemptionsSynced += 1;
      } catch (err: any) {
        result.errors.push(`Redemption ${rd.referenceKey}: ${err?.message || String(err)}`);
      }
    }

    writeLocal(SYNC_REPORT_KEY(businessId), result);
    return result;
  },
};
