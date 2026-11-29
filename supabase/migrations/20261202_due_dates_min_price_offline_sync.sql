-- ============================================================================
-- PROTIVA Retail ERP: Additive Production Upgrade Migration (4 Modules)
-- File: 20261202_due_dates_min_price_offline_sync.sql
--
-- Modules Covered:
--   1. Customer Due Date & Smart Due Management (sales.due_date, audit & atomic payment updates)
--   2. Min Safe Price Protection (per-product server enforcement, pgcrypto Admin PIN,
--      short-lived Admin approval tokens, & immutable below_floor_sale_approvals audit table)
--   3. Internet Disconnect Warning & Offline Sales Sync (offline sale metadata & idempotent sync)
--   4. Smart Refresh Support (non-destructive server settings lookup)
--
-- Deployment Safety:
--   - 100% ADDITIVE. Does NOT delete, truncate, or alter existing business data.
--   - Idempotent (`IF NOT EXISTS`, `CREATE OR REPLACE`, safe constraint/index guards).
--   - Run via Supabase SQL Editor or `supabase db push` with an authenticated Admin role.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. ADDITIVE COLUMNS ON public.sales & public.businesses
-- ----------------------------------------------------------------------------
ALTER TABLE public.sales ADD COLUMN IF NOT EXISTS due_date DATE;
ALTER TABLE public.sales ADD COLUMN IF NOT EXISTS due_date_updated_at TIMESTAMPTZ;
ALTER TABLE public.sales ADD COLUMN IF NOT EXISTS due_date_updated_by TEXT;
ALTER TABLE public.sales ADD COLUMN IF NOT EXISTS is_offline_sale BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.sales ADD COLUMN IF NOT EXISTS offline_tx_id TEXT;
ALTER TABLE public.sales ADD COLUMN IF NOT EXISTS synced_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_sales_business_due_date
  ON public.sales(business_id, due_date)
  WHERE due > 0;

CREATE INDEX IF NOT EXISTS idx_sales_business_offline_tx
  ON public.sales(business_id, offline_tx_id)
  WHERE offline_tx_id IS NOT NULL;

ALTER TABLE public.businesses ADD COLUMN IF NOT EXISTS strict_discount_protection BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.businesses ADD COLUMN IF NOT EXISTS offline_sales_enabled BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.businesses ADD COLUMN IF NOT EXISTS admin_override_pin_hash TEXT;

-- ----------------------------------------------------------------------------
-- 2. SHORT-LIVED BELOW-FLOOR ADMIN APPROVAL TOKENS (Server-Verified)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.below_floor_approval_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  approved_by_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  approved_by_name TEXT NOT NULL,
  approved_by_role TEXT NOT NULL,
  requested_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  requested_by_name TEXT,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '20 minutes'),
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_below_floor_tokens_hash
  ON public.below_floor_approval_tokens(business_id, token_hash)
  WHERE consumed_at IS NULL;

ALTER TABLE public.below_floor_approval_tokens ENABLE ROW LEVEL SECURITY;
-- Zero client-side direct SELECT/INSERT/UPDATE/DELETE policies; managed exclusively by SECURITY DEFINER RPCs.

-- ----------------------------------------------------------------------------
-- 3. IMMUTABLE BELOW-FLOOR SALE APPROVALS AUDIT TABLE
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.below_floor_sale_approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL,
  sale_id UUID REFERENCES public.sales(id) ON DELETE CASCADE,
  invoice_number TEXT NOT NULL,
  client_tx_id TEXT,
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  variant_id UUID REFERENCES public.product_variants(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  original_min_safe_price NUMERIC(14,2) NOT NULL,
  actual_selling_price NUMERIC(14,2) NOT NULL,
  quantity NUMERIC(14,2) NOT NULL,
  discount_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  reason_for_approval TEXT NOT NULL,
  approved_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_by_name TEXT NOT NULL,
  approved_by_role TEXT NOT NULL,
  approved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  requested_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  requested_by_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_below_floor_approvals_biz_date
  ON public.below_floor_sale_approvals(business_id, approved_at DESC);

CREATE INDEX IF NOT EXISTS idx_below_floor_approvals_sale
  ON public.below_floor_sale_approvals(business_id, sale_id);

ALTER TABLE public.below_floor_sale_approvals ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS below_floor_approvals_select ON public.below_floor_sale_approvals;
CREATE POLICY below_floor_approvals_select
  ON public.below_floor_sale_approvals
  FOR SELECT
  TO authenticated
  USING (
    public.is_active_staff_member(business_id)
    AND (
      public.is_business_owner_or_admin(business_id)
      OR public.has_module_permission(business_id, 'sales_reports', 'view')
      OR public.has_module_permission(business_id, 'profit_loss_reports', 'view')
      OR public.has_module_permission(business_id, 'pos_new_sale', 'view')
    )
  );
-- Immutable ledger: no direct INSERT/UPDATE/DELETE policies from client; populated inside complete_sale_transaction.

-- ----------------------------------------------------------------------------
-- 4. PROTECTION SETTINGS & ADMIN APPROVAL TOKEN RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.get_business_protection_status(p_business_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row RECORD;
BEGIN
  IF NOT public.is_active_staff_member(p_business_id) THEN
    RAISE EXCEPTION 'Unauthorized business access';
  END IF;

  SELECT
    COALESCE(strict_discount_protection, FALSE) AS strict_discount_protection,
    COALESCE(offline_sales_enabled, TRUE) AS offline_sales_enabled,
    (admin_override_pin_hash IS NOT NULL AND LENGTH(admin_override_pin_hash) > 0) AS has_admin_override_pin
  INTO v_row
  FROM public.businesses
  WHERE id = p_business_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Business not found';
  END IF;

  RETURN jsonb_build_object(
    'strict_discount_protection', v_row.strict_discount_protection,
    'offline_sales_enabled', v_row.offline_sales_enabled,
    'has_admin_override_pin', v_row.has_admin_override_pin
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.set_business_protection_settings(
  p_business_id UUID,
  p_strict BOOLEAN,
  p_offline_enabled BOOLEAN,
  p_override_pin TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_clean_pin TEXT := NULLIF(BTRIM(COALESCE(p_override_pin, '')), '');
BEGIN
  IF NOT (
    public.is_business_owner_or_admin(p_business_id)
    OR public.has_module_permission(p_business_id, 'application_settings', 'edit')
  ) THEN
    RAISE EXCEPTION 'Only an Admin or authorized settings manager can update protection policies';
  END IF;

  IF v_clean_pin IS NOT NULL AND LENGTH(v_clean_pin) < 4 THEN
    RAISE EXCEPTION 'Admin Override PIN must be at least 4 characters';
  END IF;

  UPDATE public.businesses
  SET
    strict_discount_protection = COALESCE(p_strict, strict_discount_protection),
    offline_sales_enabled = COALESCE(p_offline_enabled, offline_sales_enabled),
    admin_override_pin_hash = CASE
      WHEN v_clean_pin IS NOT NULL THEN crypt(v_clean_pin, gen_salt('bf'))
      ELSE admin_override_pin_hash
    END,
    updated_at = NOW()
  WHERE id = p_business_id;

  RETURN public.get_business_protection_status(p_business_id);
END;
$$;

CREATE OR REPLACE FUNCTION public.issue_below_floor_approval_token(
  p_business_id UUID,
  p_pin TEXT DEFAULT NULL,
  p_requested_by_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_is_admin BOOLEAN := FALSE;
  v_pin_hash TEXT;
  v_clean_pin TEXT := NULLIF(BTRIM(COALESCE(p_pin, '')), '');
  v_approver_uid UUID;
  v_approver_name TEXT;
  v_approver_role TEXT := 'super_admin';
  v_raw_token TEXT;
  v_expires_at TIMESTAMPTZ := NOW() + INTERVAL '20 minutes';
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required for below-floor approval';
  END IF;

  IF NOT public.is_active_staff_member(p_business_id) THEN
    RAISE EXCEPTION 'Caller is not an active staff member of this business';
  END IF;

  v_is_admin := public.is_business_owner_or_admin(p_business_id);

  IF v_is_admin THEN
    v_approver_uid := auth.uid();
    SELECT COALESCE(NULLIF(BTRIM(e.name), ''), NULLIF(BTRIM(up.full_name), ''), 'Admin')
      INTO v_approver_name
    FROM auth.users u
    LEFT JOIN public.employees e ON e.user_id = u.id AND e.business_id = p_business_id
    LEFT JOIN public.user_profiles up ON up.id = u.id
    WHERE u.id = v_approver_uid
    LIMIT 1;
    v_approver_name := COALESCE(v_approver_name, 'Admin');
    v_approver_role := 'super_admin';
  ELSE
    IF v_clean_pin IS NULL THEN
      RAISE EXCEPTION 'Admin credentials or Admin Override PIN required to approve below-floor selling price';
    END IF;

    SELECT admin_override_pin_hash INTO v_pin_hash
    FROM public.businesses
    WHERE id = p_business_id;

    IF v_pin_hash IS NULL OR crypt(v_clean_pin, v_pin_hash) <> v_pin_hash THEN
      RAISE EXCEPTION 'Invalid Admin Override PIN';
    END IF;

    SELECT bu.user_id, COALESCE(NULLIF(BTRIM(up.full_name), ''), 'Business Admin')
      INTO v_approver_uid, v_approver_name
    FROM public.business_users bu
    LEFT JOIN public.user_profiles up ON up.id = bu.user_id
    WHERE bu.business_id = p_business_id
      AND COALESCE(bu.status, 'active') = 'active'
      AND public.normalize_rbac_role_key(bu.role) = 'super_admin'
    ORDER BY bu.created_at ASC
    LIMIT 1;

    IF v_approver_uid IS NULL THEN
      v_approver_uid := auth.uid();
      v_approver_name := 'Admin Override PIN';
    END IF;
    v_approver_role := 'super_admin (PIN)';
  END IF;

  v_raw_token := encode(gen_random_bytes(24), 'hex');

  INSERT INTO public.below_floor_approval_tokens (
    business_id, token_hash, approved_by_user_id, approved_by_name, approved_by_role,
    requested_by_user_id, requested_by_name, expires_at
  ) VALUES (
    p_business_id,
    encode(digest(v_raw_token, 'sha256'), 'hex'),
    v_approver_uid,
    v_approver_name,
    v_approver_role,
    auth.uid(),
    COALESCE(NULLIF(BTRIM(p_requested_by_name), ''), 'Staff'),
    v_expires_at
  );

  RETURN jsonb_build_object(
    'approval_token', v_raw_token,
    'approved_by_user_id', v_approver_uid,
    'approved_by_name', v_approver_name,
    'approved_by_role', v_approver_role,
    'expires_at', v_expires_at
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. DUE DATE MANAGEMENT & ATOMIC COLLECTION RPCs
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_sale_due_date(
  p_business_id UUID,
  p_sale_id UUID,
  p_due_date DATE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sale RECORD;
  v_actor_name TEXT := 'Staff';
  v_actor_role TEXT := 'staff';
BEGIN
  IF NOT public.is_active_staff_member(p_business_id) THEN
    RAISE EXCEPTION 'Unauthorized business access';
  END IF;

  IF NOT (
    public.is_business_owner_or_admin(p_business_id)
    OR public.has_module_permission(p_business_id, 'due_collection', 'edit')
    OR public.has_module_permission(p_business_id, 'customer_management', 'edit')
  ) THEN
    RAISE EXCEPTION 'Permission denied: you are not authorized to edit payment due dates';
  END IF;

  SELECT id, invoice_number, due_date, customer_name
    INTO v_sale
  FROM public.sales
  WHERE id = p_sale_id AND business_id = p_business_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sale invoice not found';
  END IF;

  SELECT
    COALESCE(NULLIF(BTRIM(e.name), ''), NULLIF(BTRIM(up.full_name), ''), 'Admin'),
    COALESCE(public.normalize_rbac_role_key(COALESCE(e.role_key, e.role)), 'staff')
  INTO v_actor_name, v_actor_role
  FROM auth.users u
  LEFT JOIN public.employees e ON e.user_id = u.id AND e.business_id = p_business_id
  LEFT JOIN public.user_profiles up ON up.id = u.id
  WHERE u.id = auth.uid()
  LIMIT 1;

  UPDATE public.sales
  SET
    due_date = p_due_date,
    due_date_updated_at = NOW(),
    due_date_updated_by = COALESCE(v_actor_name, 'Staff')
  WHERE id = p_sale_id;

  INSERT INTO public.user_activity_logs (
    business_id, user_id, employee_name, role_key, role_name,
    event_type, module_key, action, entity_type, entity_id, details, metadata
  ) VALUES (
    p_business_id,
    auth.uid(),
    COALESCE(v_actor_name, 'Staff'),
    COALESCE(v_actor_role, 'staff'),
    COALESCE(v_actor_role, 'Staff'),
    'SALE_UPDATED',
    'due_collection',
    'edit',
    'sale_due_date',
    p_sale_id::TEXT,
    'Updated due date for invoice ' || v_sale.invoice_number || ' to ' || COALESCE(p_due_date::TEXT, 'none'),
    jsonb_build_object(
      'invoice_number', v_sale.invoice_number,
      'previous_due_date', v_sale.due_date,
      'new_due_date', p_due_date
    )
  );

  RETURN jsonb_build_object(
    'sale_id', p_sale_id,
    'due_date', p_due_date,
    'updated_by', v_actor_name
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.update_installment_due_date(
  p_business_id UUID,
  p_agreement_id UUID,
  p_due_date DATE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_agr RECORD;
  v_actor_name TEXT := 'Staff';
  v_actor_role TEXT := 'staff';
  v_new_schedule JSONB := '[]'::jsonb;
  v_elem JSONB;
  v_updated_first BOOLEAN := FALSE;
BEGIN
  IF NOT public.is_active_staff_member(p_business_id) THEN
    RAISE EXCEPTION 'Unauthorized business access';
  END IF;

  IF NOT (
    public.is_business_owner_or_admin(p_business_id)
    OR public.has_module_permission(p_business_id, 'due_collection', 'edit')
    OR public.has_module_permission(p_business_id, 'customer_management', 'edit')
  ) THEN
    RAISE EXCEPTION 'Permission denied: you are not authorized to edit installment due dates';
  END IF;

  SELECT * INTO v_agr
  FROM public.installment_agreements
  WHERE id = p_agreement_id AND business_id = p_business_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Installment agreement not found';
  END IF;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(COALESCE(v_agr.schedule, '[]'::jsonb))
  LOOP
    IF NOT v_updated_first AND COALESCE(v_elem->>'status', 'due') <> 'paid' THEN
      v_elem := jsonb_set(v_elem, '{dueDate}', to_jsonb(p_due_date::TEXT), TRUE);
      v_updated_first := TRUE;
    END IF;
    v_new_schedule := v_new_schedule || jsonb_build_array(v_elem);
  END LOOP;

  UPDATE public.installment_agreements
  SET
    next_due_date = p_due_date,
    schedule = v_new_schedule,
    updated_at = NOW()
  WHERE id = p_agreement_id;

  SELECT
    COALESCE(NULLIF(BTRIM(e.name), ''), NULLIF(BTRIM(up.full_name), ''), 'Admin'),
    COALESCE(public.normalize_rbac_role_key(COALESCE(e.role_key, e.role)), 'staff')
  INTO v_actor_name, v_actor_role
  FROM auth.users u
  LEFT JOIN public.employees e ON e.user_id = u.id AND e.business_id = p_business_id
  LEFT JOIN public.user_profiles up ON up.id = u.id
  WHERE u.id = auth.uid()
  LIMIT 1;

  INSERT INTO public.user_activity_logs (
    business_id, user_id, employee_name, role_key, role_name,
    event_type, module_key, action, entity_type, entity_id, details, metadata
  ) VALUES (
    p_business_id,
    auth.uid(),
    COALESCE(v_actor_name, 'Staff'),
    COALESCE(v_actor_role, 'staff'),
    COALESCE(v_actor_role, 'Staff'),
    'SALE_UPDATED',
    'due_collection',
    'edit',
    'installment_due_date',
    p_agreement_id::TEXT,
    'Updated next installment due date for ' || v_agr.agreement_code || ' to ' || COALESCE(p_due_date::TEXT, 'none'),
    jsonb_build_object(
      'agreement_code', v_agr.agreement_code,
      'previous_due_date', v_agr.next_due_date,
      'new_due_date', p_due_date
    )
  );

  RETURN jsonb_build_object(
    'agreement_id', p_agreement_id,
    'next_due_date', p_due_date
  );
END;
$$;

-- Upgrade collect_customer_due_payment to optionally settle a specific invoice (`p_sale_id`)
DROP FUNCTION IF EXISTS public.collect_customer_due_payment(UUID, UUID, NUMERIC, TEXT, UUID, TEXT);
CREATE OR REPLACE FUNCTION public.collect_customer_due_payment(
  p_business_id UUID,
  p_customer_id UUID,
  p_amount NUMERIC,
  p_payment_method TEXT,
  p_account_id UUID,
  p_note TEXT DEFAULT NULL,
  p_sale_id UUID DEFAULT NULL,
  p_client_tx_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_cust RECORD;
  v_sale RECORD;
  v_prev_due NUMERIC(14,2);
  v_new_due NUMERIC(14,2);
  v_acc_id UUID;
  v_acc_bal NUMERIC(14,2);
  v_acc_name TEXT;
  v_ref TEXT := COALESCE(NULLIF(BTRIM(p_client_tx_id), ''), 'DUE-' || TO_CHAR(NOW(), 'YYMMDDHH24MISS'));
  v_sale_new_due NUMERIC(14,2);
  v_sale_new_paid NUMERIC(14,2);
  v_sale_new_status TEXT;
BEGIN
  IF NOT (
    public.is_business_owner_or_admin(p_business_id)
    OR public.has_module_permission(p_business_id, 'due_collection', 'create')
    OR public.has_module_permission(p_business_id, 'customer_management', 'edit')
  ) THEN
    RAISE EXCEPTION 'Permission denied: you are not authorized to collect customer dues';
  END IF;

  IF p_amount <= 0 THEN
    RAISE EXCEPTION 'Collection amount must be greater than zero';
  END IF;

  SELECT * INTO v_cust
  FROM public.customers
  WHERE id = p_customer_id AND business_id = p_business_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Customer not found';
  END IF;

  IF p_sale_id IS NOT NULL THEN
    SELECT id, invoice_number, paid, due, status, total
      INTO v_sale
    FROM public.sales
    WHERE id = p_sale_id AND business_id = p_business_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Target invoice not found for due settlement';
    END IF;

    v_sale_new_due := GREATEST(0, COALESCE(v_sale.due, 0) - p_amount);
    v_sale_new_paid := COALESCE(v_sale.paid, 0) + LEAST(p_amount, COALESCE(v_sale.due, p_amount));
    v_sale_new_status := CASE
      WHEN v_sale_new_due <= 0 THEN 'paid'
      WHEN v_sale_new_paid > 0 THEN 'partial'
      ELSE 'due'
    END;

    UPDATE public.sales
    SET
      paid = v_sale_new_paid,
      due = v_sale_new_due,
      status = v_sale_new_status
    WHERE id = p_sale_id;
  END IF;

  v_prev_due := COALESCE(v_cust.current_due, 0);
  v_new_due := GREATEST(0, v_prev_due - p_amount);

  UPDATE public.customers
  SET current_due = v_new_due,
      total_paid = COALESCE(total_paid, 0) + p_amount,
      updated_at = NOW()
  WHERE id = p_customer_id;

  INSERT INTO public.customer_transactions (
    business_id, customer_id, customer_name, transaction_type,
    amount, balance_after, payment_method, reference_id, note
  ) VALUES (
    p_business_id, p_customer_id, v_cust.name, 'due_collection',
    p_amount, v_new_due, p_payment_method,
    COALESCE(v_sale.invoice_number, v_ref),
    COALESCE(
      p_note,
      CASE WHEN v_sale.invoice_number IS NOT NULL
        THEN 'Due payment for Invoice ' || v_sale.invoice_number
        ELSE 'Due payment collection'
      END
    )
  );

  v_acc_id := public.resolve_business_account(p_business_id, p_account_id, p_payment_method);
  IF v_acc_id IS NOT NULL THEN
    SELECT balance, name INTO v_acc_bal, v_acc_name FROM public.accounts WHERE id = v_acc_id FOR UPDATE;
    IF FOUND THEN
      UPDATE public.accounts
      SET balance = COALESCE(v_acc_bal, 0) + p_amount, updated_at = NOW()
      WHERE id = v_acc_id;

      INSERT INTO public.account_transactions (
        business_id, account_id, account_name, transaction_type,
        amount, balance_after, reference_id, note
      ) VALUES (
        p_business_id, v_acc_id, v_acc_name, 'customer_payment',
        p_amount, COALESCE(v_acc_bal, 0) + p_amount,
        COALESCE(v_sale.invoice_number, v_ref),
        'Due collection from ' || v_cust.name
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'previous_due', v_prev_due,
    'new_due', v_new_due,
    'reference_id', COALESCE(v_sale.invoice_number, v_ref),
    'sale_id', p_sale_id,
    'sale_new_due', v_sale_new_due,
    'sale_status', v_sale_new_status
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 6. UPGRADE complete_sale_transaction:
--    - Due Date persistence
--    - Offline Sale tracking & sync timestamp
--    - Per-product Min Safe Price server verification + immutable audit log
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.complete_sale_transaction(
  p_sale JSONB,
  p_items JSONB,
  p_payments JSONB DEFAULT '[]'::jsonb
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_business_id UUID := public.safe_uuid(p_sale->>'business_id');
  v_branch_id UUID := public.safe_uuid(p_sale->>'branch_id');
  v_customer_id UUID := public.safe_uuid(p_sale->>'customer_id');
  v_employee_id UUID := public.safe_uuid(p_sale->>'employee_id');
  v_seller_id UUID := public.safe_uuid(p_sale->>'seller_id');
  v_invoice_number TEXT := NULLIF(BTRIM(p_sale->>'invoice_number'), '');
  v_client_tx_id TEXT := NULLIF(BTRIM(p_sale->>'client_tx_id'), '');
  v_combo_packages JSONB := COALESCE(p_sale->'combo_packages', '[]'::jsonb);
  v_subtotal NUMERIC(14,2) := COALESCE((p_sale->>'subtotal')::NUMERIC, 0);
  v_discount NUMERIC(14,2) := COALESCE((p_sale->>'discount')::NUMERIC, 0);
  v_combo_discount NUMERIC(14,2) := COALESCE((p_sale->>'combo_discount')::NUMERIC, 0);
  v_vat_rate NUMERIC(6,2) := COALESCE((p_sale->>'vat_tax_rate')::NUMERIC, 0);
  v_vat_amount NUMERIC(14,2) := COALESCE((p_sale->>'vat_tax_amount')::NUMERIC, 0);
  v_total NUMERIC(14,2) := COALESCE((p_sale->>'total')::NUMERIC, 0);
  v_paid NUMERIC(14,2) := COALESCE((p_sale->>'paid')::NUMERIC, 0);
  v_due NUMERIC(14,2) := COALESCE((p_sale->>'due')::NUMERIC, 0);
  v_due_date DATE := NULLIF(BTRIM(p_sale->>'due_date'), '')::DATE;
  v_is_offline_sale BOOLEAN := COALESCE((p_sale->>'is_offline_sale')::BOOLEAN, FALSE);
  v_offline_tx_id TEXT := NULLIF(BTRIM(p_sale->>'offline_tx_id'), '');
  v_created_at TIMESTAMPTZ := COALESCE(NULLIF(BTRIM(p_sale->>'created_at'), '')::TIMESTAMPTZ, NOW());
  v_payment_method TEXT := COALESCE(NULLIF(p_sale->>'payment_method', ''), 'cash');
  v_status TEXT := COALESCE(NULLIF(p_sale->>'status', ''), CASE WHEN v_due <= 0 THEN 'paid' WHEN v_paid > 0 THEN 'partial' ELSE 'due' END);

  -- Min safe price approval verification variables
  v_approval_token TEXT := NULLIF(BTRIM(p_sale->>'approval_token'), '');
  v_override_pin TEXT := NULLIF(BTRIM(p_sale->>'admin_override_pin'), '');
  v_global_reason TEXT := NULLIF(BTRIM(p_sale->>'below_floor_reason'), '');
  v_approvals_json JSONB := COALESCE(p_sale->'below_floor_approvals', '[]'::jsonb);
  v_token_row RECORD;
  v_pin_hash TEXT;
  v_has_below_floor BOOLEAN := FALSE;
  v_floor_authorized BOOLEAN := FALSE;
  v_approver_uid UUID;
  v_approver_name TEXT;
  v_approver_role TEXT;
  v_requester_name TEXT := COALESCE(NULLIF(BTRIM(p_sale->>'employee_name'), ''), NULLIF(BTRIM(p_sale->>'seller_name'), ''), NULLIF(BTRIM(p_sale->>'served_by'), ''), 'Staff');
  v_item_reason TEXT;
  v_effective_unit_price NUMERIC(14,2);
  v_min_sale_price NUMERIC(14,2);

  v_existing_sale RECORD;
  v_sale_id UUID;
  v_agg RECORD;
  v_item JSONB;
  v_pay JSONB;
  v_prod_id UUID;
  v_var_id UUID;
  v_qty NUMERIC(14,2);
  v_prev_stock NUMERIC(14,2);
  v_new_stock NUMERIC(14,2);
  v_var_stock NUMERIC(14,2);
  v_prod_name TEXT;
  v_prod_branch UUID;
  v_cust_row RECORD;
  v_new_cust_due NUMERIC(14,2);
  v_acc_id UUID;
  v_acc_bal NUMERIC(14,2);
  v_acc_name TEXT;
  v_pay_amt NUMERIC(14,2);
  v_pay_method TEXT;
  v_total_payments_processed NUMERIC(14,2) := 0;
BEGIN
  PERFORM public.assert_caller_business_permission(v_business_id, 'pos_new_sale', 'create', TRUE);

  IF p_items IS NULL OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'Cannot complete sale without at least one item';
  END IF;

  -- Idempotent replay protection on client_tx_id (critical for offline-to-online sync)
  IF v_client_tx_id IS NOT NULL THEN
    SELECT id, invoice_number, total, paid, due
      INTO v_existing_sale
    FROM public.sales
    WHERE business_id = v_business_id AND client_tx_id = v_client_tx_id
    LIMIT 1;

    IF FOUND THEN
      RETURN jsonb_build_object(
        'sale_id', v_existing_sale.id,
        'invoice_number', v_existing_sale.invoice_number,
        'total', v_existing_sale.total,
        'paid', v_existing_sale.paid,
        'due', v_existing_sale.due,
        'idempotent_hit', TRUE
      );
    END IF;
  END IF;

  IF v_invoice_number IS NULL THEN
    v_invoice_number := 'INV-' || TO_CHAR(NOW(), 'YYMMDDHH24MISS');
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.sales
    WHERE business_id = v_business_id AND invoice_number = v_invoice_number
  ) THEN
    RAISE EXCEPTION 'Duplicate invoice number "%" detected. Sale already recorded.', v_invoice_number;
  END IF;

  -- Deterministic sorted pre-validation & row locking across aggregated (product_id, variant_id)
  FOR v_agg IN
    SELECT
      public.safe_uuid(elem->>'product_id') AS product_id,
      SUM(COALESCE((elem->>'quantity')::NUMERIC, 0)) AS total_prod_qty
    FROM jsonb_array_elements(p_items) AS elem
    GROUP BY public.safe_uuid(elem->>'product_id')
    ORDER BY public.safe_uuid(elem->>'product_id')
  LOOP
    IF v_agg.product_id IS NULL THEN
      RAISE EXCEPTION 'Invalid product_id in sale items';
    END IF;
    IF v_agg.total_prod_qty <= 0 THEN
      RAISE EXCEPTION 'Sale item quantity must be greater than zero';
    END IF;

    SELECT current_stock, name, branch_id
      INTO v_prev_stock, v_prod_name, v_prod_branch
    FROM public.products
    WHERE id = v_agg.product_id AND business_id = v_business_id
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Product % not found in active business inventory', v_agg.product_id;
    END IF;

    IF v_branch_id IS NOT NULL AND v_prod_branch IS NOT NULL AND v_prod_branch <> v_branch_id THEN
      RAISE EXCEPTION 'Product "%" belongs to another branch and cannot be deducted from this branch', v_prod_name;
    END IF;

    IF COALESCE(v_prev_stock, 0) < v_agg.total_prod_qty THEN
      RAISE EXCEPTION 'Insufficient stock for "%" (Required: %, Available: %)', v_prod_name, v_agg.total_prod_qty, COALESCE(v_prev_stock, 0);
    END IF;
  END LOOP;

  FOR v_agg IN
    SELECT
      public.safe_uuid(elem->>'product_id') AS product_id,
      public.safe_uuid(elem->>'variant_id') AS variant_id,
      MAX(NULLIF(elem->>'product_name', '')) AS product_name,
      MAX(NULLIF(elem->>'variant_details', '')) AS variant_details,
      SUM(COALESCE((elem->>'quantity')::NUMERIC, 0)) AS total_var_qty
    FROM jsonb_array_elements(p_items) AS elem
    WHERE public.safe_uuid(elem->>'variant_id') IS NOT NULL
    GROUP BY public.safe_uuid(elem->>'product_id'), public.safe_uuid(elem->>'variant_id')
    ORDER BY public.safe_uuid(elem->>'product_id'), public.safe_uuid(elem->>'variant_id')
  LOOP
    SELECT stock INTO v_var_stock
    FROM public.product_variants
    WHERE id = v_agg.variant_id AND product_id = v_agg.product_id AND business_id = v_business_id
    FOR UPDATE;

    IF FOUND AND COALESCE(v_var_stock, 0) < v_agg.total_var_qty THEN
      RAISE EXCEPTION 'Insufficient variant stock for "% %" (Required: %, Available: %)',
        COALESCE(v_agg.product_name, 'Product'),
        COALESCE('(' || v_agg.variant_details || ')', ''),
        v_agg.total_var_qty,
        COALESCE(v_var_stock, 0);
    END IF;
  END LOOP;

  -- Per-product Min Safe Price server verification (each standalone product evaluated independently)
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    IF NULLIF(v_item->>'combo_offer_id', '') IS NULL
       AND NOT COALESCE((v_item->>'is_free_item')::BOOLEAN, FALSE) THEN
      v_prod_id := public.safe_uuid(v_item->>'product_id');
      v_qty := GREATEST(1, COALESCE((v_item->>'quantity')::NUMERIC, 1));
      SELECT COALESCE(min_sale_price, 0), name INTO v_min_sale_price, v_prod_name
      FROM public.products
      WHERE id = v_prod_id AND business_id = v_business_id;

      v_effective_unit_price := COALESCE((v_item->>'total')::NUMERIC, 0) / v_qty;

      IF v_min_sale_price > 0 AND v_effective_unit_price < (v_min_sale_price - 0.01) THEN
        v_has_below_floor := TRUE;

        -- Resolve item-specific approval reason or fallback global reason
        SELECT NULLIF(BTRIM(app->>'reason_for_approval'), '')
          INTO v_item_reason
        FROM jsonb_array_elements(v_approvals_json) AS app
        WHERE public.safe_uuid(app->>'product_id') = v_prod_id
        LIMIT 1;

        v_item_reason := COALESCE(v_item_reason, v_global_reason);

        IF v_item_reason IS NULL OR LENGTH(v_item_reason) < 3 THEN
          RAISE EXCEPTION 'WARNING: Selling price for "%" is below the minimum safe price. A valid approval reason is required.', v_prod_name;
        END IF;
      END IF;
    END IF;
  END LOOP;

  IF v_has_below_floor THEN
    -- Verify server-issued short-lived token first
    IF v_approval_token IS NOT NULL THEN
      SELECT * INTO v_token_row
      FROM public.below_floor_approval_tokens
      WHERE business_id = v_business_id
        AND token_hash = encode(digest(v_approval_token, 'sha256'), 'hex')
        AND consumed_at IS NULL
        AND expires_at >= NOW()
      FOR UPDATE;

      IF FOUND THEN
        v_floor_authorized := TRUE;
        v_approver_uid := v_token_row.approved_by_user_id;
        v_approver_name := v_token_row.approved_by_name;
        v_approver_role := v_token_row.approved_by_role;

        UPDATE public.below_floor_approval_tokens
        SET consumed_at = NOW()
        WHERE id = v_token_row.id;
      END IF;
    END IF;

    -- Or verify direct Admin caller
    IF NOT v_floor_authorized AND public.is_business_owner_or_admin(v_business_id) THEN
      v_floor_authorized := TRUE;
      v_approver_uid := auth.uid();
      SELECT COALESCE(NULLIF(BTRIM(e.name), ''), NULLIF(BTRIM(up.full_name), ''), 'Admin')
        INTO v_approver_name
      FROM auth.users u
      LEFT JOIN public.employees e ON e.user_id = u.id AND e.business_id = v_business_id
      LEFT JOIN public.user_profiles up ON up.id = u.id
      WHERE u.id = v_approver_uid
      LIMIT 1;
      v_approver_name := COALESCE(v_approver_name, 'Admin');
      v_approver_role := 'super_admin';
    END IF;

    -- Or verify Admin Override PIN hash via pgcrypto
    IF NOT v_floor_authorized AND v_override_pin IS NOT NULL THEN
      SELECT admin_override_pin_hash INTO v_pin_hash
      FROM public.businesses
      WHERE id = v_business_id;

      IF v_pin_hash IS NOT NULL AND crypt(v_override_pin, v_pin_hash) = v_pin_hash THEN
        v_floor_authorized := TRUE;
        SELECT bu.user_id, COALESCE(NULLIF(BTRIM(up.full_name), ''), 'Business Admin')
          INTO v_approver_uid, v_approver_name
        FROM public.business_users bu
        LEFT JOIN public.user_profiles up ON up.id = bu.user_id
        WHERE bu.business_id = v_business_id
          AND COALESCE(bu.status, 'active') = 'active'
          AND public.normalize_rbac_role_key(bu.role) = 'super_admin'
        ORDER BY bu.created_at ASC
        LIMIT 1;
        v_approver_uid := COALESCE(v_approver_uid, auth.uid());
        v_approver_name := COALESCE(v_approver_name, 'Admin Override PIN');
        v_approver_role := 'super_admin (PIN)';
      END IF;
    END IF;

    IF NOT v_floor_authorized THEN
      RAISE EXCEPTION 'WARNING: Selling price is below the minimum safe price. Admin authorization is required.';
    END IF;
  END IF;

  -- Insert canonical Sale header
  INSERT INTO public.sales (
    business_id, branch_id, invoice_number, client_tx_id, customer_id, customer_name, customer_mobile,
    subtotal, discount, combo_discount, applied_offers, combo_packages, vat_tax_rate, vat_tax_amount,
    total, paid, due, due_date, is_offline_sale, offline_tx_id, synced_at,
    payment_method, status, served_by,
    employee_id, employee_code, employee_name, seller_id, seller_name, notes, created_at
  ) VALUES (
    v_business_id, v_branch_id, v_invoice_number, v_client_tx_id, v_customer_id,
    COALESCE(NULLIF(p_sale->>'customer_name', ''), 'Walk-in Customer'),
    NULLIF(p_sale->>'customer_mobile', ''),
    v_subtotal, v_discount, v_combo_discount, COALESCE(p_sale->'applied_offers', '[]'::jsonb), v_combo_packages,
    v_vat_rate, v_vat_amount, v_total, v_paid, v_due, v_due_date, v_is_offline_sale, v_offline_tx_id,
    CASE WHEN v_is_offline_sale THEN NOW() ELSE NULL END,
    v_payment_method, v_status,
    COALESCE(NULLIF(p_sale->>'served_by', ''), 'Staff'),
    v_employee_id, NULLIF(p_sale->>'employee_code', ''), NULLIF(p_sale->>'employee_name', ''),
    v_seller_id, NULLIF(p_sale->>'seller_name', ''), NULLIF(p_sale->>'notes', ''),
    v_created_at
  )
  RETURNING id INTO v_sale_id;

  -- Deduct exact inventory & insert sale_items + stock_movements (+ below_floor_sale_approvals audit rows)
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items)
  LOOP
    v_prod_id := public.safe_uuid(v_item->>'product_id');
    v_var_id := public.safe_uuid(v_item->>'variant_id');
    v_qty := COALESCE((v_item->>'quantity')::NUMERIC, 0);

    SELECT current_stock, name, COALESCE(min_sale_price, 0)
      INTO v_prev_stock, v_prod_name, v_min_sale_price
    FROM public.products
    WHERE id = v_prod_id AND business_id = v_business_id;

    v_new_stock := v_prev_stock - v_qty;

    IF v_var_id IS NOT NULL THEN
      SELECT stock INTO v_var_stock
      FROM public.product_variants
      WHERE id = v_var_id AND product_id = v_prod_id AND business_id = v_business_id;

      IF FOUND THEN
        UPDATE public.product_variants
        SET stock = v_var_stock - v_qty, updated_at = NOW()
        WHERE id = v_var_id;
      END IF;
    END IF;

    UPDATE public.products
    SET current_stock = v_new_stock, updated_at = NOW()
    WHERE id = v_prod_id;

    INSERT INTO public.sale_items (
      sale_id, business_id, product_id, variant_id, product_name, sku, variant_details,
      quantity, unit_price, purchase_price, discount, total,
      combo_offer_id, combo_offer_name, combo_instance_id, combo_quantity, is_free_item
    ) VALUES (
      v_sale_id, v_business_id, v_prod_id, v_var_id,
      COALESCE(NULLIF(v_item->>'product_name', ''), v_prod_name),
      COALESCE(v_item->>'sku', ''), NULLIF(v_item->>'variant_details', ''),
      v_qty, COALESCE((v_item->>'unit_price')::NUMERIC, 0), COALESCE((v_item->>'purchase_price')::NUMERIC, 0),
      COALESCE((v_item->>'discount')::NUMERIC, 0), COALESCE((v_item->>'total')::NUMERIC, 0),
      NULLIF(v_item->>'combo_offer_id', ''), NULLIF(v_item->>'combo_offer_name', ''),
      NULLIF(v_item->>'combo_instance_id', ''),
      NULLIF(v_item->>'combo_quantity', '')::INTEGER,
      COALESCE((v_item->>'is_free_item')::BOOLEAN, FALSE)
    );

    -- Write immutable below-floor approval audit record when product sold below its safe price floor
    IF v_has_below_floor
       AND NULLIF(v_item->>'combo_offer_id', '') IS NULL
       AND NOT COALESCE((v_item->>'is_free_item')::BOOLEAN, FALSE)
       AND v_min_sale_price > 0 THEN
      v_effective_unit_price := COALESCE((v_item->>'total')::NUMERIC, 0) / GREATEST(1, v_qty);
      IF v_effective_unit_price < (v_min_sale_price - 0.01) THEN
        SELECT NULLIF(BTRIM(app->>'reason_for_approval'), '')
          INTO v_item_reason
        FROM jsonb_array_elements(v_approvals_json) AS app
        WHERE public.safe_uuid(app->>'product_id') = v_prod_id
        LIMIT 1;
        v_item_reason := COALESCE(v_item_reason, v_global_reason, 'Admin override');

        INSERT INTO public.below_floor_sale_approvals (
          business_id, branch_id, sale_id, invoice_number, client_tx_id,
          product_id, variant_id, product_name,
          original_min_safe_price, actual_selling_price, quantity, discount_amount,
          reason_for_approval, approved_by_user_id, approved_by_name, approved_by_role,
          approved_at, requested_by_user_id, requested_by_name
        ) VALUES (
          v_business_id, v_branch_id, v_sale_id, v_invoice_number, v_client_tx_id,
          v_prod_id, v_var_id, COALESCE(NULLIF(v_item->>'product_name', ''), v_prod_name),
          v_min_sale_price, ROUND(v_effective_unit_price, 2), v_qty,
          COALESCE((v_item->>'discount')::NUMERIC, 0),
          v_item_reason, v_approver_uid, COALESCE(v_approver_name, 'Admin'),
          COALESCE(v_approver_role, 'super_admin'),
          NOW(), auth.uid(), v_requester_name
        );
      END IF;
    END IF;

    INSERT INTO public.stock_movements (
      business_id, branch_id, product_id, product_name,
      movement_type, quantity, previous_stock, new_stock, reference, note
    ) VALUES (
      v_business_id, v_branch_id, v_prod_id,
      COALESCE(NULLIF(v_item->>'product_name', ''), v_prod_name),
      'sale_out', -v_qty, v_prev_stock, v_new_stock, v_invoice_number,
      CASE
        WHEN NULLIF(v_item->>'combo_offer_name', '') IS NOT NULL
          THEN 'Combo sale (' || (v_item->>'combo_offer_name') || ') ' || v_invoice_number
        WHEN v_is_offline_sale
          THEN 'Offline sale synced (' || v_invoice_number || ')'
        ELSE 'Sale invoice ' || v_invoice_number
      END
    );
  END LOOP;

  -- Update customer ledger & dues
  IF v_customer_id IS NOT NULL THEN
    SELECT id, name, current_due, total_purchase, total_paid
      INTO v_cust_row
    FROM public.customers
    WHERE id = v_customer_id AND business_id = v_business_id
    FOR UPDATE;

    IF FOUND THEN
      v_new_cust_due := GREATEST(0, COALESCE(v_cust_row.current_due, 0) + v_due);
      UPDATE public.customers
      SET total_purchase = COALESCE(total_purchase, 0) + v_total,
          total_paid = COALESCE(total_paid, 0) + v_paid,
          current_due = v_new_cust_due,
          updated_at = NOW()
      WHERE id = v_customer_id;

      IF v_due > 0 THEN
        INSERT INTO public.customer_transactions (
          business_id, customer_id, customer_name, transaction_type,
          amount, balance_after, payment_method, reference_id, note
        ) VALUES (
          v_business_id, v_customer_id, v_cust_row.name, 'sale_due',
          v_due, v_new_cust_due, v_payment_method, v_invoice_number,
          'Credit/Due on Invoice ' || v_invoice_number ||
          CASE WHEN v_due_date IS NOT NULL THEN ' (Due: ' || v_due_date::TEXT || ')' ELSE '' END
        );
      END IF;
    END IF;
  END IF;

  -- Process sale payments & financial accounts
  IF p_payments IS NOT NULL AND jsonb_array_length(p_payments) > 0 THEN
    FOR v_pay IN SELECT * FROM jsonb_array_elements(p_payments)
    LOOP
      v_pay_amt := COALESCE((v_pay->>'amount')::NUMERIC, 0);
      v_pay_method := COALESCE(NULLIF(v_pay->>'payment_method', ''), v_payment_method);
      IF v_pay_amt > 0 THEN
        v_acc_id := public.resolve_business_account(v_business_id, public.safe_uuid(v_pay->>'account_id'), v_pay_method);

        INSERT INTO public.sale_payments (
          sale_id, business_id, account_id, payment_method, amount, trx_id
        ) VALUES (
          v_sale_id, v_business_id, v_acc_id, v_pay_method, v_pay_amt, NULLIF(v_pay->>'trx_id', '')
        );

        IF v_acc_id IS NOT NULL THEN
          SELECT balance, name INTO v_acc_bal, v_acc_name
          FROM public.accounts WHERE id = v_acc_id AND business_id = v_business_id FOR UPDATE;
          IF FOUND THEN
            UPDATE public.accounts SET balance = COALESCE(v_acc_bal, 0) + v_pay_amt, updated_at = NOW() WHERE id = v_acc_id;
            INSERT INTO public.account_transactions (
              business_id, account_id, account_name, transaction_type, amount, balance_after, reference_id, note
            ) VALUES (
              v_business_id, v_acc_id, v_acc_name, 'sale_payment',
              v_pay_amt, COALESCE(v_acc_bal, 0) + v_pay_amt, v_invoice_number,
              'Sale payment (' || v_pay_method || ') for ' || v_invoice_number
            );
          END IF;
        END IF;

        v_total_payments_processed := v_total_payments_processed + v_pay_amt;
      END IF;
    END LOOP;
  END IF;

  IF v_paid > 0 AND v_total_payments_processed = 0 THEN
    v_acc_id := public.resolve_business_account(v_business_id, NULL, v_payment_method);
    INSERT INTO public.sale_payments (sale_id, business_id, account_id, payment_method, amount)
    VALUES (v_sale_id, v_business_id, v_acc_id, v_payment_method, v_paid);

    IF v_acc_id IS NOT NULL THEN
      SELECT balance, name INTO v_acc_bal, v_acc_name
      FROM public.accounts WHERE id = v_acc_id AND business_id = v_business_id FOR UPDATE;
      IF FOUND THEN
        UPDATE public.accounts SET balance = COALESCE(v_acc_bal, 0) + v_paid, updated_at = NOW() WHERE id = v_acc_id;
        INSERT INTO public.account_transactions (
          business_id, account_id, account_name, transaction_type, amount, balance_after, reference_id, note
        ) VALUES (
          v_business_id, v_acc_id, v_acc_name, 'sale_payment',
          v_paid, COALESCE(v_acc_bal, 0) + v_paid, v_invoice_number,
          'Sale payment for ' || v_invoice_number
        );
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'sale_id', v_sale_id,
    'invoice_number', v_invoice_number,
    'total', v_total,
    'paid', v_paid,
    'due', v_due,
    'due_date', v_due_date,
    'is_offline_sale', v_is_offline_sale,
    'idempotent_hit', FALSE
  );
END;
$$;

-- Tighten function execution grants
REVOKE ALL ON FUNCTION public.get_business_protection_status(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_business_protection_status(UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.set_business_protection_settings(UUID, BOOLEAN, BOOLEAN, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_business_protection_settings(UUID, BOOLEAN, BOOLEAN, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.issue_below_floor_approval_token(UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.issue_below_floor_approval_token(UUID, TEXT, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.update_sale_due_date(UUID, UUID, DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_sale_due_date(UUID, UUID, DATE) TO authenticated;

REVOKE ALL ON FUNCTION public.update_installment_due_date(UUID, UUID, DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_installment_due_date(UUID, UUID, DATE) TO authenticated;

REVOKE ALL ON FUNCTION public.collect_customer_due_payment(UUID, UUID, NUMERIC, TEXT, UUID, TEXT, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.collect_customer_due_payment(UUID, UUID, NUMERIC, TEXT, UUID, TEXT, UUID, TEXT) TO authenticated;

REVOKE ALL ON FUNCTION public.complete_sale_transaction(JSONB, JSONB, JSONB) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.complete_sale_transaction(JSONB, JSONB, JSONB) TO authenticated;
