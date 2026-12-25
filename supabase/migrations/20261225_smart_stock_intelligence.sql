-- ============================================================================
-- PROTIVA — Smart Stock Intelligence (Corrective Security-Hardened Migration)
-- File: supabase/migrations/20261225_smart_stock_intelligence.sql
-- ============================================================================
-- AUDIT STATUS:
--   Prepared for manual review & deployment. NOT executed on live Supabase.
--   Run supabase/audits/smart_stock_intelligence_pre_deployment_audit.sql FIRST.
--
-- STRICT SAFETY GUARANTEES:
--   1. ZERO destructive statements: No DROP, DELETE, or TRUNCATE statements.
--   2. 100% Idempotent: Safe to run on fresh DB or re-run over an earlier draft.
--   3. Preserves all existing tables, rows, constraints, policies, and RPCs.
--   4. NEVER fabricates historical receipt dates from purchases.created_at or
--      products.created_at. Unverified receipt_date remains NULL.
--   5. PostgreSQL-valid UPDATE ... FROM syntax with unambiguous matching only.
--   6. Strict fail-closed multi-business & multi-branch authorization:
--      - Validates branch belongs to p_business_id and is active.
--      - NULL business_users.branch_id NEVER grants all-branch access.
--      - Respects staff_branch_access.can_view / can_manage & defensive status.
--   7. Cross-business & cross-branch integrity enforced via composite keys +
--      BEFORE INSERT/UPDATE validation triggers.
--   8. Hardened RLS with explicit WITH CHECK, AS RESTRICTIVE tenant/delete
--      guards, and server-side status-transition protection.
--   9. Atomic, row-locked, idempotent SECURITY DEFINER RPCs for goods receipt
--      (full & partial), transfer approval, and audit variance approval.
--  10. Does NOT silently label historical stock_transfers as 'completed'.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- 0. Pre-Flight Dependency Check (Fail Fast if Core Helpers Are Missing)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_missing TEXT[];
BEGIN
  SELECT ARRAY_AGG(req.item ORDER BY req.item)
    INTO v_missing
  FROM (
    SELECT 'table:public.' || t AS item
    FROM unnest(ARRAY[
      'businesses',
      'branches',
      'business_users',
      'employees',
      'suppliers',
      'products',
      'product_variants',
      'purchases',
      'purchase_items',
      'stock_movements',
      'stock_transfers'
    ]) AS t
    WHERE to_regclass('public.' || t) IS NULL
    UNION ALL
    SELECT 'function:public.is_business_owner_or_admin(uuid)'
    WHERE to_regprocedure('public.is_business_owner_or_admin(uuid)') IS NULL
    UNION ALL
    SELECT 'function:public.is_active_staff_member(uuid)'
    WHERE to_regprocedure('public.is_active_staff_member(uuid)') IS NULL
    UNION ALL
    SELECT 'function:public.has_module_permission(uuid,text,text)'
    WHERE to_regprocedure('public.has_module_permission(uuid,text,text)') IS NULL
  ) req;

  IF COALESCE(array_length(v_missing, 1), 0) > 0 THEN
    RAISE EXCEPTION 'Smart Stock Intelligence migration prerequisites missing: %', array_to_string(v_missing, ', ');
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 1. Additive Procurement & Tracking Columns on Existing Tables
-- ----------------------------------------------------------------------------
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS min_order_qty NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS pack_size NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS safety_stock_days INTEGER,
  ADD COLUMN IF NOT EXISTS reorder_cycle_days INTEGER;

ALTER TABLE public.product_variants
  ADD COLUMN IF NOT EXISTS min_order_qty NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS pack_size NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS lead_time_days INTEGER,
  ADD COLUMN IF NOT EXISTS safety_stock_days INTEGER;

ALTER TABLE public.purchases
  ADD COLUMN IF NOT EXISTS expected_delivery_date DATE,
  ADD COLUMN IF NOT EXISTS received_at TIMESTAMPTZ;

ALTER TABLE public.stock_movements
  ADD COLUMN IF NOT EXISTS variant_id UUID REFERENCES public.product_variants(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS receipt_date TIMESTAMPTZ;

-- Historical stock_transfers.status MUST NOT default historical rows to 'completed'!
-- Only add status as nullable with NO default if the column does not yet exist.
ALTER TABLE public.stock_transfers
  ADD COLUMN IF NOT EXISTS variant_id UUID REFERENCES public.product_variants(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS target_product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS target_variant_id UUID REFERENCES public.product_variants(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'stock_transfers'
      AND column_name = 'status'
  ) THEN
    -- Preserve historical meaning: existing rows receive NULL (unverified) instead of fabricated 'completed'.
    ALTER TABLE public.stock_transfers
      ADD COLUMN status TEXT;

    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
      WHERE conname = 'stock_transfers_status_chk'
        AND conrelid = 'public.stock_transfers'::regclass
    ) THEN
      ALTER TABLE public.stock_transfers
        ADD CONSTRAINT stock_transfers_status_chk
        CHECK (status IS NULL OR status IN ('pending', 'approved', 'completed', 'rejected', 'cancelled', 'legacy_unverified'));
    END IF;
  END IF;
END $$;

-- Safe indexes for high-performance branch-scoped analytics
CREATE INDEX IF NOT EXISTS idx_stock_movements_biz_branch_prod_created
  ON public.stock_movements(business_id, branch_id, product_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_stock_movements_biz_variant
  ON public.stock_movements(business_id, variant_id, created_at DESC)
  WHERE variant_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sales_biz_branch_status_created
  ON public.sales(business_id, branch_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sale_items_biz_prod_variant
  ON public.sale_items(business_id, product_id, variant_id);

CREATE INDEX IF NOT EXISTS idx_purchases_biz_branch_created
  ON public.purchases(business_id, branch_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_purchase_items_biz_prod_variant
  ON public.purchase_items(business_id, product_id, variant_id);

-- ----------------------------------------------------------------------------
-- 2. Strict Fail-Closed Branch Authorization Helpers
--    Verified against actual definitions in:
--      - 20261122_permanent_rls_recursion_and_setup_fix.sql
--      - 20261127_multi_branch_schema_and_backfill.sql
--      - 20261211_corrective_wireless_pos_rls_schema_and_ownership.sql
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._ssi_check_branch_access(
  p_business_id UUID,
  p_branch_id UUID,
  p_require_manage BOOLEAN DEFAULT FALSE
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_biz_json JSONB;
  v_branch_ok BOOLEAN := FALSE;
  v_has_sba_rows BOOLEAN := FALSE;
  v_has_sba_match BOOLEAN := FALSE;
  v_emp_branch_id UUID;
  v_bu_branch_id UUID;
BEGIN
  -- Fail closed on missing identity or business
  IF v_uid IS NULL OR p_business_id IS NULL THEN
    RETURN FALSE;
  END IF;

  -- Verify business exists and is not suspended/inactive/blocked (schema-safe)
  SELECT to_jsonb(b)
    INTO v_biz_json
  FROM public.businesses b
  WHERE b.id = p_business_id;

  IF v_biz_json IS NULL THEN
    RETURN FALSE;
  END IF;

  IF NOT COALESCE((v_biz_json->>'is_active')::BOOLEAN, TRUE)
     OR LOWER(COALESCE(NULLIF(v_biz_json->>'status', ''), 'active')) IN ('inactive', 'suspended', 'blocked', 'expired') THEN
    RETURN FALSE;
  END IF;

  -- If a specific branch is supplied, verify it belongs to p_business_id and is active
  -- (applies to owners/admins too — prevents cross-business branch references!)
  IF p_branch_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.branches br
      WHERE br.id = p_branch_id
        AND br.business_id = p_business_id
        AND COALESCE((to_jsonb(br)->>'is_active')::BOOLEAN, TRUE) = TRUE
    ) INTO v_branch_ok;

    IF NOT COALESCE(v_branch_ok, FALSE) THEN
      RETURN FALSE;
    END IF;
  END IF;

  -- Business owners / super admins (per existing PROTIVA helper) may access all active branches of their business
  IF public.is_business_owner_or_admin(p_business_id) THEN
    RETURN TRUE;
  END IF;

  -- Non-owner staff must pass existing active-member check
  IF NOT public.is_active_staff_member(p_business_id) THEN
    RETURN FALSE;
  END IF;

  -- Fail closed for non-owner staff on NULL-branch rows (never treat NULL as all-branch access)
  IF p_branch_id IS NULL THEN
    RETURN FALSE;
  END IF;

  -- Authoritative explicit branch assignment table (if rows exist for this user in this business)
  IF to_regclass('public.staff_branch_access') IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.staff_branch_access sba
      WHERE sba.business_id = p_business_id
        AND sba.user_id = v_uid
    ) INTO v_has_sba_rows;

    IF COALESCE(v_has_sba_rows, FALSE) THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.staff_branch_access sba
        WHERE sba.business_id = p_business_id
          AND sba.user_id = v_uid
          AND sba.branch_id = p_branch_id
          AND COALESCE(sba.can_view, FALSE) = TRUE
          AND (NOT p_require_manage OR COALESCE(sba.can_manage, FALSE) = TRUE)
          -- Defensive checks in case live DB has soft-revocation columns
          AND COALESCE((to_jsonb(sba)->>'is_active')::BOOLEAN, TRUE) = TRUE
          AND LOWER(COALESCE(NULLIF(to_jsonb(sba)->>'status', ''), 'active')) = 'active'
          AND NULLIF(to_jsonb(sba)->>'revoked_at', '') IS NULL
      ) INTO v_has_sba_match;

      RETURN COALESCE(v_has_sba_match, FALSE);
    END IF;
  END IF;

  -- Legacy fallback ONLY when user has zero rows in staff_branch_access.
  -- STRICT: NULL branch_id NEVER grants access to every branch!
  SELECT e.branch_id
    INTO v_emp_branch_id
  FROM public.employees e
  WHERE e.business_id = p_business_id
    AND e.user_id = v_uid
    AND e.account_status = 'active'
  LIMIT 1;

  IF v_emp_branch_id IS NOT NULL THEN
    RETURN v_emp_branch_id = p_branch_id;
  END IF;

  SELECT bu.branch_id
    INTO v_bu_branch_id
  FROM public.business_users bu
  WHERE bu.business_id = p_business_id
    AND bu.user_id = v_uid
    AND COALESCE(NULLIF(to_jsonb(bu)->>'status', ''), 'active') = 'active'
  LIMIT 1;

  IF v_bu_branch_id IS NOT NULL THEN
    RETURN v_bu_branch_id = p_branch_id;
  END IF;

  -- Fail closed when no explicit branch assignment can be verified
  RETURN FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public._ssi_check_branch_access(UUID, UUID, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._ssi_check_branch_access(UUID, UUID, BOOLEAN) TO authenticated, service_role;

-- Read / view access check (preserves existing 2-argument signature)
CREATE OR REPLACE FUNCTION public.ssi_can_access_branch(
  p_business_id UUID,
  p_branch_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public._ssi_check_branch_access(p_business_id, p_branch_id, FALSE);
$$;

REVOKE ALL ON FUNCTION public.ssi_can_access_branch(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ssi_can_access_branch(UUID, UUID) TO authenticated, service_role;

-- Write / manage access check (requires can_manage = TRUE when staff_branch_access is used)
CREATE OR REPLACE FUNCTION public.ssi_can_manage_branch(
  p_business_id UUID,
  p_branch_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public._ssi_check_branch_access(p_business_id, p_branch_id, TRUE);
$$;

REVOKE ALL ON FUNCTION public.ssi_can_manage_branch(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ssi_can_manage_branch(UUID, UUID) TO authenticated, service_role;

-- Helper: caller operational permission + branch check for SSI RPCs
CREATE OR REPLACE FUNCTION public._ssi_assert_rpc_access(
  p_business_id UUID,
  p_module_key TEXT,
  p_action TEXT,
  p_branch_id UUID,
  p_require_manage BOOLEAN DEFAULT TRUE
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
BEGIN
  IF v_jwt_role = 'service_role' THEN
    IF p_business_id IS NULL THEN
      RAISE EXCEPTION 'Missing business_id.';
    END IF;
    RETURN;
  END IF;

  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF p_business_id IS NULL THEN
    RAISE EXCEPTION 'Missing business_id.';
  END IF;

  IF to_regprocedure('public.assert_caller_business_permission(uuid,text,text,boolean)') IS NOT NULL THEN
    PERFORM public.assert_caller_business_permission(p_business_id, p_module_key, p_action, TRUE);
  ELSE
    IF NOT public.is_active_staff_member(p_business_id) THEN
      RAISE EXCEPTION 'Access denied: not an active member of this business.';
    END IF;
    IF p_module_key IS NOT NULL AND NOT public.has_module_permission(p_business_id, p_module_key, p_action) THEN
      RAISE EXCEPTION 'Permission denied: missing % % permission.', p_module_key, p_action;
    END IF;
  END IF;

  IF p_branch_id IS NULL OR NOT public._ssi_check_branch_access(p_business_id, p_branch_id, p_require_manage) THEN
    RAISE EXCEPTION 'Branch access denied for branch % in business %.', p_branch_id, p_business_id;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public._ssi_assert_rpc_access(UUID, TEXT, TEXT, UUID, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._ssi_assert_rpc_access(UUID, TEXT, TEXT, UUID, BOOLEAN) TO service_role;

-- ----------------------------------------------------------------------------
-- 3. Draft Purchase Orders & Idempotent Receipt Ledger
--    (Draft POs NEVER increase inventory automatically!)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.purchase_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  po_number TEXT NOT NULL,
  supplier_id UUID REFERENCES public.suppliers(id) ON DELETE SET NULL,
  supplier_name TEXT NOT NULL DEFAULT 'Supplier',
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'approved', 'ordered', 'partially_received', 'received', 'cancelled')),
  expected_delivery_date DATE,
  total_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (total_amount >= 0),
  notes TEXT,
  received_purchase_id UUID REFERENCES public.purchases(id) ON DELETE SET NULL,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, po_number),
  UNIQUE (business_id, branch_id, id)
);

ALTER TABLE public.purchase_orders
  ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS public.purchase_order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id UUID NOT NULL REFERENCES public.purchase_orders(id) ON DELETE CASCADE,
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  variant_id UUID REFERENCES public.product_variants(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  variant_details TEXT,
  sku TEXT DEFAULT '',
  quantity NUMERIC(14,2) NOT NULL CHECK (quantity > 0),
  received_qty NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  unit_price NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  total NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (total >= 0),
  min_order_qty NUMERIC(14,2),
  pack_size NUMERIC(14,2),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.purchase_order_items
  ADD COLUMN IF NOT EXISTS received_qty NUMERIC(14,2) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS public.purchase_order_receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  purchase_order_id UUID NOT NULL REFERENCES public.purchase_orders(id) ON DELETE CASCADE,
  purchase_id UUID REFERENCES public.purchases(id) ON DELETE SET NULL,
  reference_key TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL,
  received_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  items_received JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, reference_key)
);

CREATE INDEX IF NOT EXISTS idx_purchase_orders_biz_branch_status
  ON public.purchase_orders(business_id, branch_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_purchase_order_items_po_id
  ON public.purchase_order_items(purchase_order_id);
CREATE INDEX IF NOT EXISTS idx_purchase_order_receipts_po_id
  ON public.purchase_order_receipts(business_id, purchase_order_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 4. Draft Branch Stock Transfers (Executed Only on Approval via RPC)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stock_transfer_drafts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  transfer_ref TEXT NOT NULL,
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  variant_id UUID REFERENCES public.product_variants(id) ON DELETE SET NULL,
  target_product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  target_variant_id UUID REFERENCES public.product_variants(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  variant_details TEXT,
  sku TEXT DEFAULT '',
  quantity NUMERIC(14,2) NOT NULL CHECK (quantity > 0),
  from_branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  from_branch_name TEXT NOT NULL,
  to_branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  to_branch_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'pending_approval', 'completed', 'cancelled')),
  note TEXT,
  executed_transfer_id UUID REFERENCES public.stock_transfers(id) ON DELETE SET NULL,
  approval_reference_key TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, transfer_ref)
);

ALTER TABLE public.stock_transfer_drafts
  ADD COLUMN IF NOT EXISTS target_product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS target_variant_id UUID REFERENCES public.product_variants(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS executed_transfer_id UUID REFERENCES public.stock_transfers(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approval_reference_key TEXT,
  ADD COLUMN IF NOT EXISTS approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS approved_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_stock_transfer_drafts_biz_branches
  ON public.stock_transfer_drafts(business_id, from_branch_id, to_branch_id, status);

CREATE UNIQUE INDEX IF NOT EXISTS ux_stock_transfer_drafts_biz_approval_key
  ON public.stock_transfer_drafts(business_id, approval_reference_key)
  WHERE approval_reference_key IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 5. Deduplicated Smart Stock Intelligence Alert States
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stock_intelligence_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES public.branches(id) ON DELETE CASCADE,
  dedupe_key TEXT NOT NULL,
  alert_type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'warning' CHECK (severity IN ('critical', 'warning', 'info')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'read', 'resolved')),
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  variant_id UUID REFERENCES public.product_variants(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, dedupe_key)
);

CREATE INDEX IF NOT EXISTS idx_ssi_alerts_biz_branch_status
  ON public.stock_intelligence_alerts(business_id, branch_id, status, updated_at DESC);

-- ----------------------------------------------------------------------------
-- 6. Stock Audit & Physical Count Accuracy Sessions
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stock_audit_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  audit_code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'submitted', 'approved')),
  notes TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, audit_code),
  UNIQUE (business_id, branch_id, id)
);

CREATE TABLE IF NOT EXISTS public.stock_audit_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.stock_audit_sessions(id) ON DELETE CASCADE,
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  variant_id UUID REFERENCES public.product_variants(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  variant_details TEXT,
  sku TEXT DEFAULT '',
  barcode TEXT DEFAULT '',
  expected_qty NUMERIC(14,2) NOT NULL DEFAULT 0,
  counted_qty NUMERIC(14,2) NOT NULL DEFAULT 0,
  variance_qty NUMERIC(14,2) NOT NULL DEFAULT 0,
  unit_cost NUMERIC(14,2) NOT NULL DEFAULT 0,
  variance_value NUMERIC(14,2) NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT 'inventory_correction',
  note TEXT,
  status TEXT NOT NULL DEFAULT 'counted' CHECK (status IN ('counted', 'proposed', 'approved', 'rejected')),
  scanned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  approved_at TIMESTAMPTZ,
  approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_stock_audit_sessions_biz_branch
  ON public.stock_audit_sessions(business_id, branch_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stock_audit_items_session
  ON public.stock_audit_items(session_id);

-- ----------------------------------------------------------------------------
-- 6B. Safe Composite Unique Keys (for NOT VALID / Verified Composite FKs)
--     Note: Adding UNIQUE (business_id, branch_id, id) on new parent tables
--     is always valid; existing tables are validated safely via trigger below.
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'ux_purchase_orders_biz_branch_id'
      AND conrelid = 'public.purchase_orders'::regclass
  ) THEN
    ALTER TABLE public.purchase_orders
      ADD CONSTRAINT ux_purchase_orders_biz_branch_id UNIQUE (business_id, branch_id, id);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'ux_stock_audit_sessions_biz_branch_id'
      AND conrelid = 'public.stock_audit_sessions'::regclass
  ) THEN
    ALTER TABLE public.stock_audit_sessions
      ADD CONSTRAINT ux_stock_audit_sessions_biz_branch_id UNIQUE (business_id, branch_id, id);
  END IF;

  -- Composite FKs linking child rows strictly to same (business_id, branch_id, parent_id).
  -- Added NOT VALID so pre-existing bad rows never break migration; audited by verification SQL.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'fk_po_items_parent_biz_branch'
      AND conrelid = 'public.purchase_order_items'::regclass
  ) THEN
    ALTER TABLE public.purchase_order_items
      ADD CONSTRAINT fk_po_items_parent_biz_branch
      FOREIGN KEY (business_id, branch_id, purchase_order_id)
      REFERENCES public.purchase_orders(business_id, branch_id, id)
      ON DELETE CASCADE
      NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'fk_po_receipts_parent_biz_branch'
      AND conrelid = 'public.purchase_order_receipts'::regclass
  ) THEN
    ALTER TABLE public.purchase_order_receipts
      ADD CONSTRAINT fk_po_receipts_parent_biz_branch
      FOREIGN KEY (business_id, branch_id, purchase_order_id)
      REFERENCES public.purchase_orders(business_id, branch_id, id)
      ON DELETE CASCADE
      NOT VALID;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'fk_audit_items_session_biz_branch'
      AND conrelid = 'public.stock_audit_items'::regclass
  ) THEN
    ALTER TABLE public.stock_audit_items
      ADD CONSTRAINT fk_audit_items_session_biz_branch
      FOREIGN KEY (business_id, branch_id, session_id)
      REFERENCES public.stock_audit_sessions(business_id, branch_id, id)
      ON DELETE CASCADE
      NOT VALID;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 6C. Cross-Business / Cross-Branch Integrity & Status-Transition Triggers
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._ssi_assert_product_and_variant(
  p_business_id UUID,
  p_branch_id UUID,
  p_product_id UUID,
  p_variant_id UUID,
  p_allow_shared_branch BOOLEAN DEFAULT TRUE
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_prod_json JSONB;
  v_var_json JSONB;
BEGIN
  IF p_product_id IS NOT NULL THEN
    SELECT to_jsonb(p) INTO v_prod_json
    FROM public.products p
    WHERE p.id = p_product_id
      AND p.business_id = p_business_id;

    IF v_prod_json IS NULL THEN
      RAISE EXCEPTION 'Cross-business violation: product % does not belong to business %.', p_product_id, p_business_id;
    END IF;

    IF p_branch_id IS NOT NULL AND NULLIF(v_prod_json->>'branch_id', '') IS NOT NULL THEN
      IF (v_prod_json->>'branch_id')::UUID <> p_branch_id AND NOT p_allow_shared_branch THEN
        RAISE EXCEPTION 'Cross-branch violation: product % does not belong to branch %.', p_product_id, p_branch_id;
      END IF;
    END IF;
  END IF;

  IF p_variant_id IS NOT NULL THEN
    SELECT to_jsonb(pv) INTO v_var_json
    FROM public.product_variants pv
    WHERE pv.id = p_variant_id
      AND pv.business_id = p_business_id;

    IF v_var_json IS NULL THEN
      RAISE EXCEPTION 'Cross-business violation: variant % does not belong to business %.', p_variant_id, p_business_id;
    END IF;

    IF p_product_id IS NOT NULL AND (v_var_json->>'product_id')::UUID <> p_product_id THEN
      RAISE EXCEPTION 'Integrity violation: variant % does not belong to product %.', p_variant_id, p_product_id;
    END IF;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public._ssi_assert_product_and_variant(UUID, UUID, UUID, UUID, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._ssi_assert_product_and_variant(UUID, UUID, UUID, UUID, BOOLEAN) TO service_role;

CREATE OR REPLACE FUNCTION public.ssi_guard_purchase_orders()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_in_rpc BOOLEAN := COALESCE(current_setting('protiva.ssi_rpc', true), '') = '1';
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
BEGIN
  -- Validate branch ownership
  IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = NEW.branch_id AND b.business_id = NEW.business_id) THEN
    RAISE EXCEPTION 'Cross-business violation: branch % does not belong to business %.', NEW.branch_id, NEW.business_id;
  END IF;

  -- Validate supplier ownership
  IF NEW.supplier_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.suppliers s WHERE s.id = NEW.supplier_id AND s.business_id = NEW.business_id
  ) THEN
    RAISE EXCEPTION 'Cross-business violation: supplier % does not belong to business %.', NEW.supplier_id, NEW.business_id;
  END IF;

  -- Validate linked received purchase ownership
  IF NEW.received_purchase_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.purchases p
    WHERE p.id = NEW.received_purchase_id
      AND p.business_id = NEW.business_id
      AND (p.branch_id IS NULL OR p.branch_id = NEW.branch_id)
  ) THEN
    RAISE EXCEPTION 'Cross-business/branch violation: received_purchase_id % invalid for business % / branch %.',
      NEW.received_purchase_id, NEW.business_id, NEW.branch_id;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NOT v_in_rpc AND v_jwt_role <> 'service_role' AND (NEW.status <> 'draft' OR NEW.received_purchase_id IS NOT NULL) THEN
      RAISE EXCEPTION 'New purchase orders must be created in draft status without a received_purchase_id.';
    END IF;
    NEW.created_by := COALESCE(NEW.created_by, auth.uid());
    RETURN NEW;
  END IF;

  -- Immutable tenant identity
  IF NEW.business_id <> OLD.business_id OR NEW.branch_id <> OLD.branch_id THEN
    RAISE EXCEPTION 'Cannot reassign purchase order to a different business or branch.';
  END IF;

  -- Enforce status transitions and block direct client receipt completion / received_purchase_id linking
  IF NEW.status IS DISTINCT FROM OLD.status OR NEW.received_purchase_id IS DISTINCT FROM OLD.received_purchase_id THEN
    IF (NEW.status IN ('partially_received', 'received') OR NEW.received_purchase_id IS DISTINCT FROM OLD.received_purchase_id)
       AND NOT v_in_rpc AND v_jwt_role <> 'service_role' THEN
      RAISE EXCEPTION 'Purchase orders can only be marked received or linked to a purchase via ssi_receive_purchase_order RPC.';
    END IF;

    IF OLD.status IN ('received', 'cancelled') THEN
      RAISE EXCEPTION 'Terminal purchase order status (%) cannot be changed.', OLD.status;
    END IF;

    IF NOT (
      (OLD.status = 'draft' AND NEW.status IN ('draft', 'approved', 'ordered', 'cancelled')) OR
      (OLD.status = 'approved' AND NEW.status IN ('approved', 'ordered', 'partially_received', 'received', 'cancelled')) OR
      (OLD.status = 'ordered' AND NEW.status IN ('ordered', 'partially_received', 'received', 'cancelled')) OR
      (OLD.status = 'partially_received' AND NEW.status IN ('partially_received', 'received'))
    ) THEN
      RAISE EXCEPTION 'Invalid purchase order status transition: % -> %.', OLD.status, NEW.status;
    END IF;

    IF NEW.status = 'approved' AND OLD.status = 'draft' THEN
      NEW.approved_by := COALESCE(NEW.approved_by, auth.uid());
      NEW.approved_at := COALESCE(NEW.approved_at, NOW());
    END IF;
  END IF;

  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.ssi_guard_purchase_order_items()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_po_status TEXT;
BEGIN
  SELECT po.status INTO v_po_status
  FROM public.purchase_orders po
  WHERE po.id = NEW.purchase_order_id
    AND po.business_id = NEW.business_id
    AND po.branch_id = NEW.branch_id;

  IF v_po_status IS NULL THEN
    RAISE EXCEPTION 'Cross-business/branch violation: purchase_order_id % does not match business % / branch %.',
      NEW.purchase_order_id, NEW.business_id, NEW.branch_id;
  END IF;

  PERFORM public._ssi_assert_product_and_variant(NEW.business_id, NEW.branch_id, NEW.product_id, NEW.variant_id, TRUE);

  IF TG_OP = 'UPDATE' AND (NEW.business_id <> OLD.business_id OR NEW.branch_id <> OLD.branch_id OR NEW.purchase_order_id <> OLD.purchase_order_id) THEN
    RAISE EXCEPTION 'Cannot move purchase order item across orders, businesses, or branches.';
  END IF;

  IF TG_OP = 'INSERT' AND v_po_status IN ('received', 'cancelled') THEN
    RAISE EXCEPTION 'Cannot add items to a % purchase order.', v_po_status;
  END IF;

  IF NEW.received_qty > NEW.quantity THEN
    RAISE EXCEPTION 'received_qty (%) cannot exceed ordered quantity (%).', NEW.received_qty, NEW.quantity;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.ssi_guard_transfer_drafts()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_in_rpc BOOLEAN := COALESCE(current_setting('protiva.ssi_rpc', true), '') = '1';
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
BEGIN
  IF NEW.from_branch_id = NEW.to_branch_id THEN
    RAISE EXCEPTION 'Source and destination branches must be different.';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = NEW.from_branch_id AND b.business_id = NEW.business_id) THEN
    RAISE EXCEPTION 'Cross-business violation: from_branch_id % does not belong to business %.', NEW.from_branch_id, NEW.business_id;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = NEW.to_branch_id AND b.business_id = NEW.business_id) THEN
    RAISE EXCEPTION 'Cross-business violation: to_branch_id % does not belong to business %.', NEW.to_branch_id, NEW.business_id;
  END IF;

  PERFORM public._ssi_assert_product_and_variant(NEW.business_id, NEW.from_branch_id, NEW.product_id, NEW.variant_id, TRUE);
  IF NEW.target_product_id IS NOT NULL OR NEW.target_variant_id IS NOT NULL THEN
    PERFORM public._ssi_assert_product_and_variant(NEW.business_id, NEW.to_branch_id, NEW.target_product_id, NEW.target_variant_id, TRUE);
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NOT v_in_rpc AND v_jwt_role <> 'service_role' AND NEW.status NOT IN ('draft', 'pending_approval') THEN
      RAISE EXCEPTION 'New transfer drafts must start in draft or pending_approval status.';
    END IF;
    NEW.created_by := COALESCE(NEW.created_by, auth.uid());
    RETURN NEW;
  END IF;

  IF NEW.business_id <> OLD.business_id OR NEW.from_branch_id <> OLD.from_branch_id OR NEW.to_branch_id <> OLD.to_branch_id THEN
    RAISE EXCEPTION 'Cannot reassign transfer draft to different business or branches.';
  END IF;

  IF OLD.status IN ('completed', 'cancelled') THEN
    RAISE EXCEPTION 'Terminal transfer draft status (%) cannot be modified.', OLD.status;
  END IF;

  IF NEW.status = 'completed' AND NOT v_in_rpc AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Transfer drafts can only be completed via ssi_approve_stock_transfer_draft RPC.';
  END IF;

  IF NOT (
    (OLD.status = 'draft' AND NEW.status IN ('draft', 'pending_approval', 'cancelled')) OR
    (OLD.status = 'pending_approval' AND NEW.status IN ('pending_approval', 'completed', 'cancelled'))
  ) THEN
    RAISE EXCEPTION 'Invalid transfer draft status transition: % -> %.', OLD.status, NEW.status;
  END IF;

  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.ssi_guard_alerts()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.branch_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.branches b WHERE b.id = NEW.branch_id AND b.business_id = NEW.business_id
  ) THEN
    RAISE EXCEPTION 'Cross-business violation: alert branch % does not belong to business %.', NEW.branch_id, NEW.business_id;
  END IF;

  PERFORM public._ssi_assert_product_and_variant(NEW.business_id, NEW.branch_id, NEW.product_id, NEW.variant_id, TRUE);

  IF TG_OP = 'UPDATE' AND NEW.business_id <> OLD.business_id THEN
    RAISE EXCEPTION 'Cannot move alert across businesses.';
  END IF;

  NEW.updated_by := auth.uid();
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.ssi_guard_audit_sessions()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_in_rpc BOOLEAN := COALESCE(current_setting('protiva.ssi_rpc', true), '') = '1';
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = NEW.branch_id AND b.business_id = NEW.business_id) THEN
    RAISE EXCEPTION 'Cross-business violation: audit session branch % does not belong to business %.', NEW.branch_id, NEW.business_id;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NOT v_in_rpc AND v_jwt_role <> 'service_role' AND NEW.status <> 'in_progress' THEN
      RAISE EXCEPTION 'New audit sessions must start in in_progress status.';
    END IF;
    NEW.created_by := COALESCE(NEW.created_by, auth.uid());
    RETURN NEW;
  END IF;

  IF NEW.business_id <> OLD.business_id OR NEW.branch_id <> OLD.branch_id THEN
    RAISE EXCEPTION 'Cannot reassign audit session across businesses or branches.';
  END IF;

  IF OLD.status = 'approved' THEN
    RAISE EXCEPTION 'Approved audit session is immutable.';
  END IF;

  IF NEW.status = 'approved' AND NOT v_in_rpc AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Audit sessions can only be approved via ssi_approve_stock_audit_item RPC.';
  END IF;

  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.ssi_guard_audit_items()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_in_rpc BOOLEAN := COALESCE(current_setting('protiva.ssi_rpc', true), '') = '1';
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_sess_status TEXT;
BEGIN
  SELECT s.status INTO v_sess_status
  FROM public.stock_audit_sessions s
  WHERE s.id = NEW.session_id
    AND s.business_id = NEW.business_id
    AND s.branch_id = NEW.branch_id;

  IF v_sess_status IS NULL THEN
    RAISE EXCEPTION 'Cross-business/branch violation: audit session % does not match business % / branch %.',
      NEW.session_id, NEW.business_id, NEW.branch_id;
  END IF;

  PERFORM public._ssi_assert_product_and_variant(NEW.business_id, NEW.branch_id, NEW.product_id, NEW.variant_id, TRUE);

  IF TG_OP = 'INSERT' THEN
    IF NOT v_in_rpc AND v_jwt_role <> 'service_role' AND NEW.status NOT IN ('counted', 'proposed') THEN
      RAISE EXCEPTION 'New audit items must start in counted or proposed status.';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.business_id <> OLD.business_id OR NEW.branch_id <> OLD.branch_id OR NEW.session_id <> OLD.session_id THEN
    RAISE EXCEPTION 'Cannot move audit item across sessions, businesses, or branches.';
  END IF;

  IF OLD.status = 'approved' THEN
    RAISE EXCEPTION 'Approved audit item is immutable.';
  END IF;

  IF NEW.status = 'approved' AND NOT v_in_rpc AND v_jwt_role <> 'service_role' THEN
    RAISE EXCEPTION 'Audit items can only be approved via ssi_approve_stock_audit_item RPC.';
  END IF;

  RETURN NEW;
END;
$$;

-- Attach triggers idempotently (zero DROP TRIGGER statements)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_ssi_guard_purchase_orders' AND tgrelid = 'public.purchase_orders'::regclass AND NOT tgisinternal) THEN
    CREATE TRIGGER trg_ssi_guard_purchase_orders BEFORE INSERT OR UPDATE ON public.purchase_orders
      FOR EACH ROW EXECUTE FUNCTION public.ssi_guard_purchase_orders();
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_ssi_guard_purchase_order_items' AND tgrelid = 'public.purchase_order_items'::regclass AND NOT tgisinternal) THEN
    CREATE TRIGGER trg_ssi_guard_purchase_order_items BEFORE INSERT OR UPDATE ON public.purchase_order_items
      FOR EACH ROW EXECUTE FUNCTION public.ssi_guard_purchase_order_items();
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_ssi_guard_transfer_drafts' AND tgrelid = 'public.stock_transfer_drafts'::regclass AND NOT tgisinternal) THEN
    CREATE TRIGGER trg_ssi_guard_transfer_drafts BEFORE INSERT OR UPDATE ON public.stock_transfer_drafts
      FOR EACH ROW EXECUTE FUNCTION public.ssi_guard_transfer_drafts();
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_ssi_guard_alerts' AND tgrelid = 'public.stock_intelligence_alerts'::regclass AND NOT tgisinternal) THEN
    CREATE TRIGGER trg_ssi_guard_alerts BEFORE INSERT OR UPDATE ON public.stock_intelligence_alerts
      FOR EACH ROW EXECUTE FUNCTION public.ssi_guard_alerts();
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_ssi_guard_audit_sessions' AND tgrelid = 'public.stock_audit_sessions'::regclass AND NOT tgisinternal) THEN
    CREATE TRIGGER trg_ssi_guard_audit_sessions BEFORE INSERT OR UPDATE ON public.stock_audit_sessions
      FOR EACH ROW EXECUTE FUNCTION public.ssi_guard_audit_sessions();
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_ssi_guard_audit_items' AND tgrelid = 'public.stock_audit_items'::regclass AND NOT tgisinternal) THEN
    CREATE TRIGGER trg_ssi_guard_audit_items BEFORE INSERT OR UPDATE ON public.stock_audit_items
      FOR EACH ROW EXECUTE FUNCTION public.ssi_guard_audit_items();
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 7. Strict Row Level Security (Explicit SELECT/INSERT/UPDATE/DELETE + RESTRICTIVE Guards)
-- ----------------------------------------------------------------------------
ALTER TABLE public.purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_order_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_transfer_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_intelligence_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_audit_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_audit_items ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  -- ---- purchase_orders ----
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'purchase_orders' AND policyname = 'ssi_po_select') THEN
    CREATE POLICY ssi_po_select ON public.purchase_orders FOR SELECT TO authenticated
      USING (public.ssi_can_access_branch(business_id, branch_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'purchase_orders' AND policyname = 'ssi_po_insert') THEN
    CREATE POLICY ssi_po_insert ON public.purchase_orders FOR INSERT TO authenticated
      WITH CHECK (
        public.ssi_can_manage_branch(business_id, branch_id)
        AND status = 'draft'
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'purchase_management', 'create'))
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'purchase_orders' AND policyname = 'ssi_po_update') THEN
    CREATE POLICY ssi_po_update ON public.purchase_orders FOR UPDATE TO authenticated
      USING (
        public.ssi_can_manage_branch(business_id, branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'purchase_management', 'edit'))
      )
      WITH CHECK (
        public.ssi_can_manage_branch(business_id, branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'purchase_management', 'edit'))
      );
  END IF;
  -- Restrictive guards ensure even pre-existing permissive policies cannot bypass rules
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'purchase_orders' AND policyname = 'ssi_po_restrict_update') THEN
    CREATE POLICY ssi_po_restrict_update ON public.purchase_orders AS RESTRICTIVE FOR UPDATE TO authenticated
      USING (
        public.ssi_can_manage_branch(business_id, branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'purchase_management', 'edit'))
      )
      WITH CHECK (
        public.ssi_can_manage_branch(business_id, branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'purchase_management', 'edit'))
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'purchase_orders' AND policyname = 'ssi_po_deny_delete') THEN
    CREATE POLICY ssi_po_deny_delete ON public.purchase_orders AS RESTRICTIVE FOR DELETE TO authenticated
      USING (FALSE);
  END IF;

  -- ---- purchase_order_items ----
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'purchase_order_items' AND policyname = 'ssi_po_items_select') THEN
    CREATE POLICY ssi_po_items_select ON public.purchase_order_items FOR SELECT TO authenticated
      USING (public.ssi_can_access_branch(business_id, branch_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'purchase_order_items' AND policyname = 'ssi_po_items_insert') THEN
    CREATE POLICY ssi_po_items_insert ON public.purchase_order_items FOR INSERT TO authenticated
      WITH CHECK (
        public.ssi_can_manage_branch(business_id, branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'purchase_management', 'create'))
        AND EXISTS (
          SELECT 1 FROM public.purchase_orders po
          WHERE po.id = purchase_order_id
            AND po.business_id = purchase_order_items.business_id
            AND po.branch_id = purchase_order_items.branch_id
            AND po.status = 'draft'
        )
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'purchase_order_items' AND policyname = 'ssi_po_items_restrict_insert') THEN
    CREATE POLICY ssi_po_items_restrict_insert ON public.purchase_order_items AS RESTRICTIVE FOR INSERT TO authenticated
      WITH CHECK (
        public.ssi_can_manage_branch(business_id, branch_id)
        AND EXISTS (
          SELECT 1 FROM public.purchase_orders po
          WHERE po.id = purchase_order_id
            AND po.business_id = purchase_order_items.business_id
            AND po.branch_id = purchase_order_items.branch_id
        )
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'purchase_order_items' AND policyname = 'ssi_po_items_update') THEN
    CREATE POLICY ssi_po_items_update ON public.purchase_order_items FOR UPDATE TO authenticated
      USING (
        public.ssi_can_manage_branch(business_id, branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'purchase_management', 'edit'))
        AND EXISTS (
          SELECT 1 FROM public.purchase_orders po
          WHERE po.id = purchase_order_id
            AND po.business_id = purchase_order_items.business_id
            AND po.branch_id = purchase_order_items.branch_id
            AND po.status = 'draft'
        )
      )
      WITH CHECK (
        public.ssi_can_manage_branch(business_id, branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'purchase_management', 'edit'))
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'purchase_order_items' AND policyname = 'ssi_po_items_deny_delete') THEN
    CREATE POLICY ssi_po_items_deny_delete ON public.purchase_order_items AS RESTRICTIVE FOR DELETE TO authenticated
      USING (FALSE);
  END IF;

  -- ---- purchase_order_receipts (Immutable audit ledger — RPC insert only) ----
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'purchase_order_receipts' AND policyname = 'ssi_po_receipts_select') THEN
    CREATE POLICY ssi_po_receipts_select ON public.purchase_order_receipts FOR SELECT TO authenticated
      USING (public.ssi_can_access_branch(business_id, branch_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'purchase_order_receipts' AND policyname = 'ssi_po_receipts_deny_insert') THEN
    CREATE POLICY ssi_po_receipts_deny_insert ON public.purchase_order_receipts AS RESTRICTIVE FOR INSERT TO authenticated
      WITH CHECK (FALSE);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'purchase_order_receipts' AND policyname = 'ssi_po_receipts_deny_update') THEN
    CREATE POLICY ssi_po_receipts_deny_update ON public.purchase_order_receipts AS RESTRICTIVE FOR UPDATE TO authenticated
      USING (FALSE) WITH CHECK (FALSE);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'purchase_order_receipts' AND policyname = 'ssi_po_receipts_deny_delete') THEN
    CREATE POLICY ssi_po_receipts_deny_delete ON public.purchase_order_receipts AS RESTRICTIVE FOR DELETE TO authenticated
      USING (FALSE);
  END IF;

  -- ---- stock_transfer_drafts ----
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_transfer_drafts' AND policyname = 'ssi_transfer_drafts_select') THEN
    CREATE POLICY ssi_transfer_drafts_select ON public.stock_transfer_drafts FOR SELECT TO authenticated
      USING (
        public.ssi_can_access_branch(business_id, from_branch_id)
        OR public.ssi_can_access_branch(business_id, to_branch_id)
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_transfer_drafts' AND policyname = 'ssi_transfer_drafts_insert') THEN
    CREATE POLICY ssi_transfer_drafts_insert ON public.stock_transfer_drafts FOR INSERT TO authenticated
      WITH CHECK (
        public.ssi_can_manage_branch(business_id, from_branch_id)
        AND public.ssi_can_manage_branch(business_id, to_branch_id)
        AND status IN ('draft', 'pending_approval')
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'create'))
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_transfer_drafts' AND policyname = 'ssi_transfer_drafts_update') THEN
    CREATE POLICY ssi_transfer_drafts_update ON public.stock_transfer_drafts FOR UPDATE TO authenticated
      USING (
        public.ssi_can_manage_branch(business_id, from_branch_id)
        AND public.ssi_can_manage_branch(business_id, to_branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'edit'))
      )
      WITH CHECK (
        public.ssi_can_manage_branch(business_id, from_branch_id)
        AND public.ssi_can_manage_branch(business_id, to_branch_id)
        AND status IN ('draft', 'pending_approval', 'cancelled')
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'edit'))
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_transfer_drafts' AND policyname = 'ssi_transfer_drafts_restrict_update') THEN
    CREATE POLICY ssi_transfer_drafts_restrict_update ON public.stock_transfer_drafts AS RESTRICTIVE FOR UPDATE TO authenticated
      USING (
        public.ssi_can_manage_branch(business_id, from_branch_id)
        AND public.ssi_can_manage_branch(business_id, to_branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'edit'))
      )
      WITH CHECK (
        public.ssi_can_manage_branch(business_id, from_branch_id)
        AND public.ssi_can_manage_branch(business_id, to_branch_id)
        AND status IN ('draft', 'pending_approval', 'cancelled')
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'edit'))
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_transfer_drafts' AND policyname = 'ssi_transfer_drafts_deny_delete') THEN
    CREATE POLICY ssi_transfer_drafts_deny_delete ON public.stock_transfer_drafts AS RESTRICTIVE FOR DELETE TO authenticated
      USING (FALSE);
  END IF;

  -- ---- stock_intelligence_alerts ----
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_intelligence_alerts' AND policyname = 'ssi_alerts_select') THEN
    CREATE POLICY ssi_alerts_select ON public.stock_intelligence_alerts FOR SELECT TO authenticated
      USING (public.ssi_can_access_branch(business_id, branch_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_intelligence_alerts' AND policyname = 'ssi_alerts_insert') THEN
    CREATE POLICY ssi_alerts_insert ON public.stock_intelligence_alerts FOR INSERT TO authenticated
      WITH CHECK (
        public.ssi_can_manage_branch(business_id, branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'edit'))
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_intelligence_alerts' AND policyname = 'ssi_alerts_update') THEN
    CREATE POLICY ssi_alerts_update ON public.stock_intelligence_alerts FOR UPDATE TO authenticated
      USING (
        public.ssi_can_manage_branch(business_id, branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'edit'))
      )
      WITH CHECK (
        public.ssi_can_manage_branch(business_id, branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'edit'))
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_intelligence_alerts' AND policyname = 'ssi_alerts_restrict_update') THEN
    CREATE POLICY ssi_alerts_restrict_update ON public.stock_intelligence_alerts AS RESTRICTIVE FOR UPDATE TO authenticated
      USING (
        public.ssi_can_manage_branch(business_id, branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'edit'))
      )
      WITH CHECK (
        public.ssi_can_manage_branch(business_id, branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'edit'))
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_intelligence_alerts' AND policyname = 'ssi_alerts_deny_delete') THEN
    CREATE POLICY ssi_alerts_deny_delete ON public.stock_intelligence_alerts AS RESTRICTIVE FOR DELETE TO authenticated
      USING (FALSE);
  END IF;

  -- ---- stock_audit_sessions ----
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_audit_sessions' AND policyname = 'ssi_audit_sessions_select') THEN
    CREATE POLICY ssi_audit_sessions_select ON public.stock_audit_sessions FOR SELECT TO authenticated
      USING (public.ssi_can_access_branch(business_id, branch_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_audit_sessions' AND policyname = 'ssi_audit_sessions_insert') THEN
    CREATE POLICY ssi_audit_sessions_insert ON public.stock_audit_sessions FOR INSERT TO authenticated
      WITH CHECK (
        public.ssi_can_manage_branch(business_id, branch_id)
        AND status = 'in_progress'
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'edit'))
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_audit_sessions' AND policyname = 'ssi_audit_sessions_update') THEN
    CREATE POLICY ssi_audit_sessions_update ON public.stock_audit_sessions FOR UPDATE TO authenticated
      USING (
        public.ssi_can_manage_branch(business_id, branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'edit'))
      )
      WITH CHECK (
        public.ssi_can_manage_branch(business_id, branch_id)
        AND status IN ('in_progress', 'submitted')
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'edit'))
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_audit_sessions' AND policyname = 'ssi_audit_sessions_restrict_update') THEN
    CREATE POLICY ssi_audit_sessions_restrict_update ON public.stock_audit_sessions AS RESTRICTIVE FOR UPDATE TO authenticated
      USING (
        public.ssi_can_manage_branch(business_id, branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'edit'))
      )
      WITH CHECK (
        public.ssi_can_manage_branch(business_id, branch_id)
        AND status IN ('in_progress', 'submitted')
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'edit'))
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_audit_sessions' AND policyname = 'ssi_audit_sessions_deny_delete') THEN
    CREATE POLICY ssi_audit_sessions_deny_delete ON public.stock_audit_sessions AS RESTRICTIVE FOR DELETE TO authenticated
      USING (FALSE);
  END IF;

  -- ---- stock_audit_items ----
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_audit_items' AND policyname = 'ssi_audit_items_select') THEN
    CREATE POLICY ssi_audit_items_select ON public.stock_audit_items FOR SELECT TO authenticated
      USING (public.ssi_can_access_branch(business_id, branch_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_audit_items' AND policyname = 'ssi_audit_items_insert') THEN
    CREATE POLICY ssi_audit_items_insert ON public.stock_audit_items FOR INSERT TO authenticated
      WITH CHECK (
        public.ssi_can_manage_branch(business_id, branch_id)
        AND status IN ('counted', 'proposed')
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'edit'))
        AND EXISTS (
          SELECT 1 FROM public.stock_audit_sessions s
          WHERE s.id = session_id
            AND s.business_id = stock_audit_items.business_id
            AND s.branch_id = stock_audit_items.branch_id
            AND s.status <> 'approved'
        )
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_audit_items' AND policyname = 'ssi_audit_items_update') THEN
    CREATE POLICY ssi_audit_items_update ON public.stock_audit_items FOR UPDATE TO authenticated
      USING (
        public.ssi_can_manage_branch(business_id, branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'edit'))
      )
      WITH CHECK (
        public.ssi_can_manage_branch(business_id, branch_id)
        AND status IN ('counted', 'proposed', 'rejected')
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'edit'))
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_audit_items' AND policyname = 'ssi_audit_items_restrict_update') THEN
    CREATE POLICY ssi_audit_items_restrict_update ON public.stock_audit_items AS RESTRICTIVE FOR UPDATE TO authenticated
      USING (
        public.ssi_can_manage_branch(business_id, branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'edit'))
      )
      WITH CHECK (
        public.ssi_can_manage_branch(business_id, branch_id)
        AND status IN ('counted', 'proposed', 'rejected')
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'edit'))
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_audit_items' AND policyname = 'ssi_audit_items_deny_delete') THEN
    CREATE POLICY ssi_audit_items_deny_delete ON public.stock_audit_items AS RESTRICTIVE FOR DELETE TO authenticated
      USING (FALSE);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 8. Atomic, Row-Locked, Idempotent Inventory Mutation RPCs
-- ----------------------------------------------------------------------------

-- 8A. Receive Purchase Order (supports full & partial receipts, idempotent by reference_key)
CREATE OR REPLACE FUNCTION public.ssi_receive_purchase_order(
  p_business_id UUID,
  p_po_id UUID,
  p_reference_key TEXT,
  p_received_at TIMESTAMPTZ DEFAULT NULL,
  p_receipt_items JSONB DEFAULT NULL,
  p_payment_method TEXT DEFAULT 'cash',
  p_paid_amount NUMERIC DEFAULT 0,
  p_notes TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_po RECORD;
  v_existing_receipt RECORD;
  v_item RECORD;
  v_req_qty NUMERIC(14,2);
  v_remaining NUMERIC(14,2);
  v_receipt_ts TIMESTAMPTZ := COALESCE(p_received_at, NOW());
  v_inv_no TEXT;
  v_purchase_id UUID;
  v_subtotal NUMERIC(14,2) := 0;
  v_total_paid NUMERIC(14,2) := GREATEST(0, COALESCE(p_paid_amount, 0));
  v_due NUMERIC(14,2) := 0;
  v_lines JSONB := '[]'::jsonb;
  v_prev_stock NUMERIC(14,2);
  v_new_stock NUMERIC(14,2);
  v_var_stock NUMERIC(14,2);
  v_prod_name TEXT;
  v_all_received BOOLEAN := TRUE;
  v_any_processed BOOLEAN := FALSE;
  v_supp RECORD;
BEGIN
  IF NULLIF(BTRIM(COALESCE(p_reference_key, '')), '') IS NULL THEN
    RAISE EXCEPTION 'p_reference_key is required for idempotent goods receipt.';
  END IF;

  -- Check idempotency ledger first
  SELECT * INTO v_existing_receipt
  FROM public.purchase_order_receipts
  WHERE business_id = p_business_id
    AND reference_key = BTRIM(p_reference_key);

  IF FOUND THEN
    PERFORM public._ssi_assert_rpc_access(v_existing_receipt.business_id, 'purchase_management', 'create', v_existing_receipt.branch_id, TRUE);
    RETURN jsonb_build_object(
      'success', TRUE,
      'idempotent_replay', TRUE,
      'purchase_id', v_existing_receipt.purchase_id,
      'receipt_id', v_existing_receipt.id,
      'received_at', v_existing_receipt.received_at
    );
  END IF;

  -- Lock PO row
  SELECT * INTO v_po
  FROM public.purchase_orders
  WHERE id = p_po_id
    AND business_id = p_business_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Purchase order not found in this business.';
  END IF;

  PERFORM public._ssi_assert_rpc_access(p_business_id, 'purchase_management', 'create', v_po.branch_id, TRUE);

  IF v_po.status IN ('received', 'cancelled') THEN
    RAISE EXCEPTION 'Purchase order % cannot receive goods in status %.', v_po.po_number, v_po.status;
  END IF;

  PERFORM set_config('protiva.ssi_rpc', '1', true);

  v_inv_no := 'GRN-' || v_po.po_number || '-' || SUBSTRING(encode(gen_random_bytes(3), 'hex') FROM 1 FOR 6);

  -- First pass: compute receipt subtotal from remaining quantities or explicit p_receipt_items
  FOR v_item IN
    SELECT * FROM public.purchase_order_items
    WHERE purchase_order_id = v_po.id
      AND business_id = p_business_id
      AND branch_id = v_po.branch_id
    ORDER BY id ASC
    FOR UPDATE
  LOOP
    v_remaining := GREATEST(0, v_item.quantity - v_item.received_qty);
    IF v_remaining <= 0 THEN
      CONTINUE;
    END IF;

    IF p_receipt_items IS NULL OR jsonb_array_length(p_receipt_items) = 0 THEN
      v_req_qty := v_remaining;
    ELSE
      SELECT COALESCE((el->>'quantity')::NUMERIC, 0)
        INTO v_req_qty
      FROM jsonb_array_elements(p_receipt_items) el
      WHERE (el->>'item_id')::UUID = v_item.id
      LIMIT 1;
      v_req_qty := COALESCE(v_req_qty, 0);
    END IF;

    IF v_req_qty <= 0 THEN
      CONTINUE;
    END IF;
    IF v_req_qty > v_remaining THEN
      RAISE EXCEPTION 'Receipt quantity (%) exceeds remaining ordered quantity (%) for %.',
        v_req_qty, v_remaining, v_item.product_name;
    END IF;
    IF v_item.product_id IS NULL THEN
      RAISE EXCEPTION 'Cannot receive PO line "%" without a valid product_id.', v_item.product_name;
    END IF;

    v_subtotal := v_subtotal + ROUND(v_req_qty * v_item.unit_price, 2);
    v_lines := v_lines || jsonb_build_object(
      'item_id', v_item.id,
      'product_id', v_item.product_id,
      'variant_id', v_item.variant_id,
      'product_name', v_item.product_name,
      'quantity', v_req_qty,
      'unit_price', v_item.unit_price,
      'line_total', ROUND(v_req_qty * v_item.unit_price, 2)
    );
    v_any_processed := TRUE;
  END LOOP;

  IF NOT v_any_processed THEN
    RAISE EXCEPTION 'No receivable line items found for purchase order %.', v_po.po_number;
  END IF;

  v_total_paid := LEAST(v_subtotal, v_total_paid);
  v_due := GREATEST(0, v_subtotal - v_total_paid);

  INSERT INTO public.purchases (
    business_id, branch_id, supplier_id, supplier_name, invoice_number,
    subtotal, discount, transport_cost, loading_cost, packaging_cost, other_cost,
    total, paid, due, payment_method, status, expected_delivery_date, received_at, notes
  ) VALUES (
    p_business_id, v_po.branch_id, v_po.supplier_id, v_po.supplier_name, v_inv_no,
    v_subtotal, 0, 0, 0, 0, 0,
    v_subtotal, v_total_paid, v_due, COALESCE(NULLIF(p_payment_method, ''), 'cash'),
    CASE WHEN v_due <= 0 THEN 'paid' WHEN v_total_paid > 0 THEN 'partial' ELSE 'due' END,
    v_po.expected_delivery_date, v_receipt_ts,
    CONCAT_WS(' · ', v_po.po_number, NULLIF(p_notes, ''), NULLIF(v_po.notes, ''))
  )
  RETURNING id INTO v_purchase_id;

  -- Apply stock mutations once per line
  FOR v_item IN SELECT * FROM jsonb_to_recordset(v_lines) AS x(
    item_id UUID, product_id UUID, variant_id UUID, product_name TEXT,
    quantity NUMERIC(14,2), unit_price NUMERIC(14,2), line_total NUMERIC(14,2)
  )
  LOOP
    PERFORM public._ssi_assert_product_and_variant(p_business_id, v_po.branch_id, v_item.product_id, v_item.variant_id, TRUE);

    SELECT current_stock, name INTO v_prev_stock, v_prod_name
    FROM public.products
    WHERE id = v_item.product_id AND business_id = p_business_id
    FOR UPDATE;

    v_new_stock := COALESCE(v_prev_stock, 0) + v_item.quantity;

    UPDATE public.products
    SET current_stock = v_new_stock,
        purchase_price = v_item.unit_price,
        landed_cost_per_unit = COALESCE(landed_cost_per_unit, v_item.unit_price),
        updated_at = NOW()
    WHERE id = v_item.product_id AND business_id = p_business_id;

    IF v_item.variant_id IS NOT NULL THEN
      SELECT stock INTO v_var_stock
      FROM public.product_variants
      WHERE id = v_item.variant_id AND product_id = v_item.product_id AND business_id = p_business_id
      FOR UPDATE;

      IF FOUND THEN
        UPDATE public.product_variants
        SET stock = COALESCE(v_var_stock, 0) + v_item.quantity,
            updated_at = NOW()
        WHERE id = v_item.variant_id AND business_id = p_business_id;
      END IF;
    END IF;

    INSERT INTO public.purchase_items (
      purchase_id, business_id, branch_id, product_id, variant_id, product_name,
      quantity, purchase_price, sale_price, landed_cost_per_unit, total
    ) VALUES (
      v_purchase_id, p_business_id, v_po.branch_id, v_item.product_id, v_item.variant_id,
      COALESCE(v_item.product_name, v_prod_name),
      v_item.quantity, v_item.unit_price, 0, v_item.unit_price, v_item.line_total
    );

    INSERT INTO public.stock_movements (
      business_id, branch_id, product_id, variant_id, product_name,
      movement_type, quantity, previous_stock, new_stock,
      unit_cost, receipt_date, reference, note
    ) VALUES (
      p_business_id, v_po.branch_id, v_item.product_id, v_item.variant_id,
      COALESCE(v_item.product_name, v_prod_name),
      'purchase_in', v_item.quantity, v_prev_stock, v_new_stock,
      v_item.unit_price, v_receipt_ts, v_inv_no,
      'Goods receipt for ' || v_po.po_number
    );

    UPDATE public.purchase_order_items
    SET received_qty = received_qty + v_item.quantity
    WHERE id = v_item.item_id
      AND purchase_order_id = v_po.id
      AND business_id = p_business_id;
  END LOOP;

  -- Update supplier totals safely if linked
  IF v_po.supplier_id IS NOT NULL THEN
    SELECT * INTO v_supp FROM public.suppliers
    WHERE id = v_po.supplier_id AND business_id = p_business_id
    FOR UPDATE;
    IF FOUND THEN
      UPDATE public.suppliers
      SET total_purchase = COALESCE(total_purchase, 0) + v_subtotal,
          total_paid = COALESCE(total_paid, 0) + v_total_paid,
          current_due = COALESCE(current_due, 0) + v_due,
          updated_at = NOW()
      WHERE id = v_po.supplier_id AND business_id = p_business_id;
    END IF;
  END IF;

  SELECT NOT EXISTS (
    SELECT 1 FROM public.purchase_order_items
    WHERE purchase_order_id = v_po.id
      AND business_id = p_business_id
      AND received_qty < quantity
  ) INTO v_all_received;

  UPDATE public.purchase_orders
  SET status = CASE WHEN v_all_received THEN 'received' ELSE 'partially_received' END,
      received_purchase_id = v_purchase_id,
      updated_at = NOW()
  WHERE id = v_po.id AND business_id = p_business_id;

  INSERT INTO public.purchase_order_receipts (
    business_id, branch_id, purchase_order_id, purchase_id,
    reference_key, received_at, received_by, items_received
  ) VALUES (
    p_business_id, v_po.branch_id, v_po.id, v_purchase_id,
    BTRIM(p_reference_key), v_receipt_ts, auth.uid(), v_lines
  );

  RETURN jsonb_build_object(
    'success', TRUE,
    'idempotent_replay', FALSE,
    'purchase_id', v_purchase_id,
    'invoice_number', v_inv_no,
    'po_status', CASE WHEN v_all_received THEN 'received' ELSE 'partially_received' END,
    'received_at', v_receipt_ts
  );
END;
$$;

REVOKE ALL ON FUNCTION public.ssi_receive_purchase_order(UUID, UUID, TEXT, TIMESTAMPTZ, JSONB, TEXT, NUMERIC, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ssi_receive_purchase_order(UUID, UUID, TEXT, TIMESTAMPTZ, JSONB, TEXT, NUMERIC, TEXT) TO authenticated, service_role;

-- 8B. Approve & Execute Stock Transfer Draft (atomic, idempotent, both branches authorized)
CREATE OR REPLACE FUNCTION public.ssi_approve_stock_transfer_draft(
  p_business_id UUID,
  p_draft_id UUID,
  p_reference_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_draft RECORD;
  v_src_prod RECORD;
  v_dst_prod RECORD;
  v_src_var_stock NUMERIC(14,2);
  v_dst_var_stock NUMERIC(14,2);
  v_dst_prod_id UUID;
  v_dst_var_id UUID;
  v_src_prev NUMERIC(14,2);
  v_src_next NUMERIC(14,2);
  v_dst_prev NUMERIC(14,2);
  v_dst_next NUMERIC(14,2);
  v_transfer_id UUID;
  v_from_name TEXT;
  v_to_name TEXT;
  v_first_id UUID;
  v_second_id UUID;
BEGIN
  IF NULLIF(BTRIM(COALESCE(p_reference_key, '')), '') IS NULL THEN
    RAISE EXCEPTION 'p_reference_key is required for idempotent transfer approval.';
  END IF;

  SELECT * INTO v_draft
  FROM public.stock_transfer_drafts
  WHERE id = p_draft_id
    AND business_id = p_business_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Stock transfer draft not found in this business.';
  END IF;

  -- Require manage authorization on BOTH source and destination branches
  PERFORM public._ssi_assert_rpc_access(p_business_id, 'stock_management', 'edit', v_draft.from_branch_id, TRUE);
  PERFORM public._ssi_assert_rpc_access(p_business_id, 'stock_management', 'edit', v_draft.to_branch_id, TRUE);

  -- Idempotent replay check
  IF v_draft.status = 'completed' AND v_draft.approval_reference_key = BTRIM(p_reference_key) THEN
    RETURN jsonb_build_object(
      'success', TRUE,
      'idempotent_replay', TRUE,
      'transfer_id', v_draft.executed_transfer_id,
      'transfer_ref', v_draft.transfer_ref
    );
  END IF;

  IF v_draft.status <> 'pending_approval' THEN
    RAISE EXCEPTION 'Transfer draft % cannot be approved from status %.', v_draft.transfer_ref, v_draft.status;
  END IF;

  IF v_draft.product_id IS NULL OR v_draft.quantity <= 0 OR v_draft.from_branch_id = v_draft.to_branch_id THEN
    RAISE EXCEPTION 'Invalid transfer draft product, quantity, or branches.';
  END IF;

  SELECT name INTO v_from_name FROM public.branches
  WHERE id = v_draft.from_branch_id AND business_id = p_business_id AND COALESCE((to_jsonb(branches)->>'is_active')::BOOLEAN, TRUE) = TRUE;
  SELECT name INTO v_to_name FROM public.branches
  WHERE id = v_draft.to_branch_id AND business_id = p_business_id AND COALESCE((to_jsonb(branches)->>'is_active')::BOOLEAN, TRUE) = TRUE;

  IF v_from_name IS NULL OR v_to_name IS NULL THEN
    RAISE EXCEPTION 'Source or destination branch is inactive or does not belong to this business.';
  END IF;

  v_dst_prod_id := COALESCE(v_draft.target_product_id, v_draft.product_id);
  v_dst_var_id := COALESCE(v_draft.target_variant_id, CASE WHEN v_dst_prod_id = v_draft.product_id THEN v_draft.variant_id ELSE NULL END);

  PERFORM public._ssi_assert_product_and_variant(p_business_id, v_draft.from_branch_id, v_draft.product_id, v_draft.variant_id, TRUE);
  PERFORM public._ssi_assert_product_and_variant(p_business_id, v_draft.to_branch_id, v_dst_prod_id, v_dst_var_id, TRUE);

  -- Lock product rows in deterministic UUID order to prevent deadlocks
  v_first_id := LEAST(v_draft.product_id, v_dst_prod_id);
  v_second_id := GREATEST(v_draft.product_id, v_dst_prod_id);
  PERFORM 1 FROM public.products WHERE id = v_first_id AND business_id = p_business_id FOR UPDATE;
  IF v_second_id <> v_first_id THEN
    PERFORM 1 FROM public.products WHERE id = v_second_id AND business_id = p_business_id FOR UPDATE;
  END IF;

  SELECT * INTO v_src_prod FROM public.products WHERE id = v_draft.product_id AND business_id = p_business_id;
  SELECT * INTO v_dst_prod FROM public.products WHERE id = v_dst_prod_id AND business_id = p_business_id;

  IF v_src_prod.id IS NULL OR v_dst_prod.id IS NULL THEN
    RAISE EXCEPTION 'Source or destination product record not found in business.';
  END IF;

  v_src_prev := COALESCE(v_src_prod.current_stock, 0);
  v_dst_prev := COALESCE(v_dst_prod.current_stock, 0);

  IF v_src_prev < v_draft.quantity THEN
    RAISE EXCEPTION 'Insufficient stock at source branch (available: %, requested: %).', v_src_prev, v_draft.quantity;
  END IF;

  IF v_draft.variant_id IS NOT NULL THEN
    SELECT stock INTO v_src_var_stock FROM public.product_variants
    WHERE id = v_draft.variant_id AND product_id = v_draft.product_id AND business_id = p_business_id FOR UPDATE;
    IF NOT FOUND OR COALESCE(v_src_var_stock, 0) < v_draft.quantity THEN
      RAISE EXCEPTION 'Insufficient variant stock at source branch.';
    END IF;
  END IF;

  PERFORM set_config('protiva.ssi_rpc', '1', true);

  IF v_dst_prod_id <> v_draft.product_id THEN
    -- Distinct branch-scoped product rows: decrement source, increment destination atomically
    v_src_next := v_src_prev - v_draft.quantity;
    v_dst_next := v_dst_prev + v_draft.quantity;

    UPDATE public.products SET current_stock = v_src_next, updated_at = NOW()
    WHERE id = v_draft.product_id AND business_id = p_business_id;
    UPDATE public.products SET current_stock = v_dst_next, updated_at = NOW()
    WHERE id = v_dst_prod_id AND business_id = p_business_id;

    IF v_draft.variant_id IS NOT NULL THEN
      UPDATE public.product_variants SET stock = v_src_var_stock - v_draft.quantity, updated_at = NOW()
      WHERE id = v_draft.variant_id AND business_id = p_business_id;
    END IF;
    IF v_dst_var_id IS NOT NULL THEN
      SELECT stock INTO v_dst_var_stock FROM public.product_variants
      WHERE id = v_dst_var_id AND product_id = v_dst_prod_id AND business_id = p_business_id FOR UPDATE;
      IF FOUND THEN
        UPDATE public.product_variants SET stock = COALESCE(v_dst_var_stock, 0) + v_draft.quantity, updated_at = NOW()
        WHERE id = v_dst_var_id AND business_id = p_business_id;
      END IF;
    END IF;
  ELSE
    -- Shared product row across branches: net business stock unchanged, branch ledger tracks movement
    v_src_next := v_src_prev;
    v_dst_next := v_dst_prev;
  END IF;

  INSERT INTO public.stock_transfers (
    business_id, product_id, variant_id, target_product_id, target_variant_id,
    product_name, quantity, from_branch_id, from_branch_name, to_branch_id, to_branch_name,
    status, approved_by, approved_at, reference, note
  ) VALUES (
    p_business_id, v_draft.product_id, v_draft.variant_id, v_dst_prod_id, v_dst_var_id,
    v_draft.product_name, v_draft.quantity, v_draft.from_branch_id, v_from_name, v_draft.to_branch_id, v_to_name,
    'completed', auth.uid(), NOW(), v_draft.transfer_ref, v_draft.note
  )
  RETURNING id INTO v_transfer_id;

  INSERT INTO public.stock_movements (
    business_id, branch_id, product_id, variant_id, product_name,
    movement_type, quantity, previous_stock, new_stock, reference, note
  ) VALUES
    (
      p_business_id, v_draft.from_branch_id, v_draft.product_id, v_draft.variant_id, v_draft.product_name,
      'transfer_out', -v_draft.quantity, v_src_prev, v_src_next, v_draft.transfer_ref,
      'Approved transfer to ' || v_to_name
    ),
    (
      p_business_id, v_draft.to_branch_id, v_dst_prod_id, v_dst_var_id, v_draft.product_name,
      'transfer_in', v_draft.quantity, v_dst_prev, v_dst_next, v_draft.transfer_ref,
      'Approved transfer from ' || v_from_name
    );

  UPDATE public.stock_transfer_drafts
  SET status = 'completed',
      executed_transfer_id = v_transfer_id,
      approval_reference_key = BTRIM(p_reference_key),
      approved_by = auth.uid(),
      approved_at = NOW(),
      updated_at = NOW()
  WHERE id = v_draft.id AND business_id = p_business_id;

  RETURN jsonb_build_object(
    'success', TRUE,
    'idempotent_replay', FALSE,
    'transfer_id', v_transfer_id,
    'transfer_ref', v_draft.transfer_ref,
    'source_new_stock', v_src_next,
    'destination_new_stock', v_dst_next
  );
END;
$$;

REVOKE ALL ON FUNCTION public.ssi_approve_stock_transfer_draft(UUID, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ssi_approve_stock_transfer_draft(UUID, UUID, TEXT) TO authenticated, service_role;

-- 8C. Approve Physical Audit Item Variance (applies approved variance exactly once)
CREATE OR REPLACE FUNCTION public.ssi_approve_stock_audit_item(
  p_business_id UUID,
  p_item_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item RECORD;
  v_session RECORD;
  v_variance NUMERIC(14,2);
  v_prev_stock NUMERIC(14,2);
  v_new_stock NUMERIC(14,2);
  v_var_stock NUMERIC(14,2);
  v_prod_name TEXT;
  v_all_resolved BOOLEAN := FALSE;
BEGIN
  SELECT * INTO v_item
  FROM public.stock_audit_items
  WHERE id = p_item_id
    AND business_id = p_business_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Audit item not found in this business.';
  END IF;

  SELECT * INTO v_session
  FROM public.stock_audit_sessions
  WHERE id = v_item.session_id
    AND business_id = p_business_id
    AND branch_id = v_item.branch_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Parent audit session not found for business/branch.';
  END IF;

  PERFORM public._ssi_assert_rpc_access(p_business_id, 'stock_management', 'edit', v_session.branch_id, TRUE);

  IF v_item.status = 'approved' THEN
    RETURN jsonb_build_object(
      'success', TRUE,
      'idempotent_replay', TRUE,
      'item_id', v_item.id,
      'approved_at', v_item.approved_at
    );
  END IF;

  IF v_item.status NOT IN ('counted', 'proposed') THEN
    RAISE EXCEPTION 'Audit item cannot be approved from status %.', v_item.status;
  END IF;

  IF v_item.product_id IS NULL THEN
    RAISE EXCEPTION 'Audit item is missing product_id.';
  END IF;

  PERFORM public._ssi_assert_product_and_variant(p_business_id, v_session.branch_id, v_item.product_id, v_item.variant_id, TRUE);

  -- Compute variance strictly from persisted counted_qty - expected_qty
  v_variance := COALESCE(v_item.counted_qty, 0) - COALESCE(v_item.expected_qty, 0);

  SELECT current_stock, name INTO v_prev_stock, v_prod_name
  FROM public.products
  WHERE id = v_item.product_id AND business_id = p_business_id
  FOR UPDATE;

  v_new_stock := GREATEST(0, COALESCE(v_prev_stock, 0) + v_variance);

  IF v_item.variant_id IS NOT NULL THEN
    SELECT stock INTO v_var_stock
    FROM public.product_variants
    WHERE id = v_item.variant_id AND product_id = v_item.product_id AND business_id = p_business_id
    FOR UPDATE;
    IF FOUND THEN
      UPDATE public.product_variants
      SET stock = GREATEST(0, COALESCE(v_var_stock, 0) + v_variance),
          updated_at = NOW()
      WHERE id = v_item.variant_id AND business_id = p_business_id;
    END IF;
  END IF;

  UPDATE public.products
  SET current_stock = v_new_stock,
      updated_at = NOW()
  WHERE id = v_item.product_id AND business_id = p_business_id;

  PERFORM set_config('protiva.ssi_rpc', '1', true);

  IF v_variance <> 0 THEN
    INSERT INTO public.stock_movements (
      business_id, branch_id, product_id, variant_id, product_name,
      movement_type, quantity, previous_stock, new_stock, unit_cost, reference, note
    ) VALUES (
      p_business_id, v_session.branch_id, v_item.product_id, v_item.variant_id, COALESCE(v_item.product_name, v_prod_name),
      'adjustment', v_variance, v_prev_stock, v_new_stock, NULLIF(v_item.unit_cost, 0), v_session.audit_code,
      'Audit approval (' || COALESCE(v_item.reason, 'inventory_correction') || ')' ||
      CASE WHEN v_item.note IS NOT NULL AND v_item.note <> '' THEN ': ' || v_item.note ELSE '' END
    );
  END IF;

  UPDATE public.stock_audit_items
  SET status = 'approved',
      variance_qty = v_variance,
      variance_value = ROUND(v_variance * COALESCE(v_item.unit_cost, 0), 2),
      approved_at = NOW(),
      approved_by = auth.uid()
  WHERE id = v_item.id AND business_id = p_business_id;

  SELECT NOT EXISTS (
    SELECT 1 FROM public.stock_audit_items
    WHERE session_id = v_session.id
      AND business_id = p_business_id
      AND status IN ('counted', 'proposed')
  ) INTO v_all_resolved;

  IF v_all_resolved THEN
    UPDATE public.stock_audit_sessions
    SET status = 'approved',
        approved_by = auth.uid(),
        updated_at = NOW()
    WHERE id = v_session.id AND business_id = p_business_id;
  END IF;

  RETURN jsonb_build_object(
    'success', TRUE,
    'idempotent_replay', FALSE,
    'item_id', v_item.id,
    'previous_stock', v_prev_stock,
    'new_stock', v_new_stock,
    'variance_applied', v_variance,
    'session_approved', v_all_resolved
  );
END;
$$;

REVOKE ALL ON FUNCTION public.ssi_approve_stock_audit_item(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ssi_approve_stock_audit_item(UUID, UUID) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 9. Safe Non-Destructive Backfill (VERIFIED Actual Receipt Dates & Unambiguous Costs ONLY)
--    - NEVER substitutes purchases.created_at for receipt_date.
--    - PostgreSQL-valid UPDATE ... FROM (no illegal target alias inside FROM JOIN ON).
--    - Requires unambiguous invoice_number, matching business_id & non-NULL branch_id,
--      and verified purchase_items product match.
-- ----------------------------------------------------------------------------
WITH unambiguous_purchases AS (
  SELECT
    p.business_id,
    p.branch_id,
    p.invoice_number,
    MIN(p.id::TEXT)::UUID AS purchase_id,
    MIN(p.received_at) AS verified_received_at
  FROM public.purchases p
  WHERE p.branch_id IS NOT NULL
    AND NULLIF(BTRIM(COALESCE(p.invoice_number, '')), '') IS NOT NULL
    AND p.received_at IS NOT NULL
  GROUP BY p.business_id, p.branch_id, p.invoice_number
  HAVING COUNT(*) = 1
),
invoice_global_uniqueness AS (
  SELECT business_id, invoice_number
  FROM public.purchases
  WHERE NULLIF(BTRIM(COALESCE(invoice_number, '')), '') IS NOT NULL
  GROUP BY business_id, invoice_number
  HAVING COUNT(*) = 1
)
UPDATE public.stock_movements sm
SET receipt_date = up.verified_received_at
FROM unambiguous_purchases up
JOIN invoice_global_uniqueness igu
  ON igu.business_id = up.business_id
 AND igu.invoice_number = up.invoice_number
WHERE sm.receipt_date IS NULL
  AND sm.movement_type IN ('purchase_in', 'purchase')
  AND sm.business_id = up.business_id
  AND sm.branch_id IS NOT NULL
  AND sm.branch_id = up.branch_id
  AND NULLIF(BTRIM(COALESCE(sm.reference, '')), '') IS NOT NULL
  AND sm.reference = up.invoice_number
  AND EXISTS (
    SELECT 1
    FROM public.purchase_items pi
    WHERE pi.purchase_id = up.purchase_id
      AND pi.business_id = up.business_id
      AND pi.product_id = sm.product_id
      AND (pi.branch_id IS NULL OR pi.branch_id = up.branch_id)
  );

-- PostgreSQL-valid UPDATE ... FROM subquery for deterministic unit_cost backfill
WITH invoice_global_uniqueness AS (
  SELECT business_id, invoice_number
  FROM public.purchases
  WHERE NULLIF(BTRIM(COALESCE(invoice_number, '')), '') IS NOT NULL
    AND branch_id IS NOT NULL
  GROUP BY business_id, invoice_number
  HAVING COUNT(*) = 1
),
matched_item_costs AS (
  SELECT
    p.business_id,
    p.branch_id,
    p.invoice_number,
    pi.product_id,
    pi.variant_id,
    MIN(COALESCE(pi.landed_cost_per_unit, pi.purchase_price)) AS resolved_unit_cost
  FROM public.purchases p
  JOIN invoice_global_uniqueness igu
    ON igu.business_id = p.business_id
   AND igu.invoice_number = p.invoice_number
  JOIN public.purchase_items pi
    ON pi.purchase_id = p.id
   AND pi.business_id = p.business_id
   AND (pi.branch_id IS NULL OR pi.branch_id = p.branch_id)
  WHERE pi.product_id IS NOT NULL
    AND COALESCE(pi.landed_cost_per_unit, pi.purchase_price) IS NOT NULL
  GROUP BY p.business_id, p.branch_id, p.invoice_number, pi.product_id, pi.variant_id
  HAVING COUNT(*) = 1
     AND COUNT(DISTINCT COALESCE(pi.landed_cost_per_unit, pi.purchase_price)) = 1
)
UPDATE public.stock_movements sm
SET unit_cost = mc.resolved_unit_cost
FROM matched_item_costs mc
WHERE sm.unit_cost IS NULL
  AND sm.movement_type IN ('purchase_in', 'purchase')
  AND sm.business_id = mc.business_id
  AND sm.branch_id IS NOT NULL
  AND sm.branch_id = mc.branch_id
  AND NULLIF(BTRIM(COALESCE(sm.reference, '')), '') IS NOT NULL
  AND sm.reference = mc.invoice_number
  AND sm.product_id = mc.product_id
  AND sm.variant_id IS NOT DISTINCT FROM mc.variant_id;

-- Refresh PostgREST schema cache cleanly
NOTIFY pgrst, 'reload schema';

-- Rows without real verified received_at or unambiguous purchase_items remain NULL
-- and are shown accurately as "Unknown" aging in the Smart Stock Intelligence UI.
