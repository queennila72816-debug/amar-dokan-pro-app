import {
  supabase,
  isSupabaseConfigured,
  isValidUuid,
  getEphemeralAuthClient,
} from '../lib/supabase';
import { BelowFloorApprovalRecord } from '../types';

const LOCAL_APPROVALS_PREFIX = 'PROTIVA_BELOW_FLOOR_APPROVALS_V1_';

function isMissingSchemaError(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    code === 'PGRST202' ||
    code === '42883' ||
    msg.includes('below_floor_sale_approvals') ||
    msg.includes('below_floor_approval_tokens') ||
    msg.includes('issue_below_floor_approval_token') ||
    msg.includes('get_business_protection_status') ||
    msg.includes('set_business_protection_settings') ||
    msg.includes('schema cache')
  );
}

export interface IssuedApprovalTokenResult {
  approvalToken?: string;
  approvedByUserId?: string;
  approvedByName: string;
  approvedByRole: string;
  expiresAt?: string;
}

export interface BusinessProtectionStatus {
  strictDiscountProtection: boolean;
  offlineSalesEnabled: boolean;
  hasAdminOverridePin: boolean;
}

export function readLocalBelowFloorApprovals(businessId: string): BelowFloorApprovalRecord[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(`${LOCAL_APPROVALS_PREFIX}${businessId || 'default'}`);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function appendLocalBelowFloorApprovals(
  businessId: string,
  records: BelowFloorApprovalRecord[]
): void {
  try {
    if (typeof localStorage === 'undefined' || records.length === 0) return;
    const existing = readLocalBelowFloorApprovals(businessId);
    const merged = [...records, ...existing].slice(0, 500);
    localStorage.setItem(`${LOCAL_APPROVALS_PREFIX}${businessId || 'default'}`, JSON.stringify(merged));
  } catch {
    // ignore storage quota errors
  }
}

export const belowFloorService = {
  async fetchApprovals(businessId: string): Promise<BelowFloorApprovalRecord[]> {
    const biz = businessId || 'default';
    if (!isSupabaseConfigured || !isValidUuid(biz)) {
      return readLocalBelowFloorApprovals(biz);
    }

    try {
      const { data, error } = await supabase
        .from('below_floor_sale_approvals')
        .select('*')
        .eq('business_id', biz)
        .order('approved_at', { ascending: false })
        .limit(500);

      if (error) throw error;

      const dbRows: BelowFloorApprovalRecord[] = (data || []).map((r: any) => ({
        id: r.id,
        businessId: r.business_id,
        branchId: r.branch_id || undefined,
        saleId: r.sale_id || undefined,
        invoiceNumber: r.invoice_number,
        clientTxId: r.client_tx_id || undefined,
        productId: r.product_id || undefined,
        variantId: r.variant_id || undefined,
        productName: r.product_name,
        originalMinSafePrice: Number(r.original_min_safe_price || 0),
        actualSellingPrice: Number(r.actual_selling_price || 0),
        quantity: Number(r.quantity || 0),
        discountAmount: Number(r.discount_amount || 0),
        reasonForApproval: r.reason_for_approval,
        approvedByUserId: r.approved_by_user_id || undefined,
        approvedByName: r.approved_by_name,
        approvedByRole: r.approved_by_role,
        approvedAt: r.approved_at || r.created_at,
        requestedByUserId: r.requested_by_user_id || undefined,
        requestedByName: r.requested_by_name || undefined,
        createdAt: r.created_at,
      }));

      return dbRows;
    } catch (err) {
      if (isMissingSchemaError(err)) {
        return readLocalBelowFloorApprovals(biz);
      }
      throw err;
    }
  },

  async fetchProtectionStatus(businessId: string): Promise<BusinessProtectionStatus | null> {
    if (!isSupabaseConfigured || !isValidUuid(businessId)) return null;
    try {
      const { data, error } = await supabase.rpc('get_business_protection_status', {
        p_business_id: businessId,
      });
      if (error) throw error;
      return {
        strictDiscountProtection: Boolean(data?.strict_discount_protection),
        offlineSalesEnabled: data?.offline_sales_enabled !== false,
        hasAdminOverridePin: Boolean(data?.has_admin_override_pin),
      };
    } catch (err) {
      if (isMissingSchemaError(err)) return null;
      throw err;
    }
  },

  async saveProtectionSettings(
    businessId: string,
    payload: {
      strictDiscountProtection: boolean;
      offlineSalesEnabled: boolean;
      overridePin?: string;
    }
  ): Promise<BusinessProtectionStatus | null> {
    if (!isSupabaseConfigured || !isValidUuid(businessId)) return null;
    try {
      const { data, error } = await supabase.rpc('set_business_protection_settings', {
        p_business_id: businessId,
        p_strict: payload.strictDiscountProtection,
        p_offline_enabled: payload.offlineSalesEnabled,
        p_override_pin: payload.overridePin?.trim() ? payload.overridePin.trim() : null,
      });
      if (error) throw error;
      return {
        strictDiscountProtection: Boolean(data?.strict_discount_protection),
        offlineSalesEnabled: data?.offline_sales_enabled !== false,
        hasAdminOverridePin: Boolean(data?.has_admin_override_pin),
      };
    } catch (err) {
      if (isMissingSchemaError(err)) return null;
      throw err;
    }
  },

  /**
   * Issues a short-lived single-use server approval token when the active user is an Admin
   * OR provides the business Admin Override PIN (verified via pgcrypto on Postgres).
   */
  async issueApprovalTokenWithPin(
    businessId: string,
    pin?: string,
    requestedByName?: string
  ): Promise<IssuedApprovalTokenResult> {
    if (!isSupabaseConfigured || !isValidUuid(businessId)) {
      throw new Error('Server connection required to verify Admin PIN.');
    }

    const { data, error } = await supabase.rpc('issue_below_floor_approval_token', {
      p_business_id: businessId,
      p_pin: pin?.trim() ? pin.trim() : null,
      p_requested_by_name: requestedByName || 'Staff',
    });

    if (error) throw error;

    return {
      approvalToken: data?.approval_token,
      approvedByUserId: data?.approved_by_user_id,
      approvedByName: data?.approved_by_name || 'Admin',
      approvedByRole: data?.approved_by_role || 'super_admin',
      expiresAt: data?.expires_at,
    };
  },

  /**
   * Issues a short-lived server approval token using Admin email + password on an
   * isolated non-persisting Supabase auth client, so the cashier's main session is untouched.
   */
  async issueApprovalTokenWithAdminCredentials(
    businessId: string,
    adminEmail: string,
    adminPassword: string,
    requestedByName?: string
  ): Promise<IssuedApprovalTokenResult> {
    if (!isSupabaseConfigured || !isValidUuid(businessId)) {
      throw new Error('Server connection required to verify Admin credentials.');
    }

    const cleanEmail = adminEmail.trim().toLowerCase();
    if (!cleanEmail || !adminPassword) {
      throw new Error('Admin email and password are required.');
    }

    const ephemeral = getEphemeralAuthClient();
    try {
      const { data: authData, error: authErr } = await ephemeral.auth.signInWithPassword({
        email: cleanEmail,
        password: adminPassword,
      });

      if (authErr || !authData?.session?.access_token) {
        throw new Error(authErr?.message || 'Invalid Admin email or password.');
      }

      const { data, error: rpcErr } = await ephemeral.rpc('issue_below_floor_approval_token', {
        p_business_id: businessId,
        p_pin: null,
        p_requested_by_name: requestedByName || 'Staff',
      });

      if (rpcErr) {
        throw new Error(
          rpcErr.message || 'This account does not have Super Admin approval permissions for this business.'
        );
      }

      return {
        approvalToken: data?.approval_token,
        approvedByUserId: data?.approved_by_user_id,
        approvedByName: data?.approved_by_name || cleanEmail,
        approvedByRole: data?.approved_by_role || 'super_admin',
        expiresAt: data?.expires_at,
      };
    } finally {
      try {
        await ephemeral.auth.signOut();
      } catch {
        // ensure no lingering session
      }
    }
  },
};
