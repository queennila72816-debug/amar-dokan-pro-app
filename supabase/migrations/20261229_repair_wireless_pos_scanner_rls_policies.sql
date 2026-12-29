-- ============================================================================
-- PROTIVA ERP: Wireless POS Scanner RLS Policy Repair & Security Hardening
-- Migration: supabase/migrations/20261229_repair_wireless_pos_scanner_rls_policies.sql
--
-- Purely additive & idempotent corrective migration (follows 20261208–20261211
-- without modifying migration history).
-- ZERO DROP, DELETE FROM, TRUNCATE, or DISABLE ROW LEVEL SECURITY statements.
--
-- Purpose:
--   Repairs all 8 required RLS policies reported missing by Supabase security
--   verification on:
--     1. public.pos_scanner_pairing_sessions
--        - pos_pairing_sessions_select            (PERMISSIVE, SELECT)
--        - pos_pairing_sessions_strict_guard      (RESTRICTIVE, ALL)
--        - pos_pairing_sessions_no_direct_update  (RESTRICTIVE, UPDATE)
--        - pos_pairing_sessions_no_direct_delete  (RESTRICTIVE, DELETE)
--     2. public.pos_scanner_events
--        - pos_scanner_events_select              (PERMISSIVE, SELECT)
--        - pos_scanner_events_strict_guard        (RESTRICTIVE, ALL)
--        - pos_scanner_events_no_direct_update    (RESTRICTIVE, UPDATE)
--        - pos_scanner_events_no_direct_delete    (RESTRICTIVE, DELETE)
--
-- Root-cause resilience fixes over 20261211:
--   1. Defers optional unique-index creation until AFTER RLS policies are
--      applied and skips with a WARNING (instead of rolling back) if legacy
--      duplicate rows exist.
--   2. Does NOT abort RLS repair if optional tables (public.product_variants,
--      public.products, public.staff_branch_access, public.role_permissions,
--      public.user_roles) are absent; guards dynamic lookups safely inside
--      publish_pos_scan_event.
--   3. Validates BOTH `permissive` mode AND `cmd` scope before ALTER POLICY,
--      raising a clear diagnostic error on conflicting policy definitions
--      without calling DROP POLICY.
--   4. Updates existing no_direct_update / no_direct_delete restrictive
--      policies to enforce USING (FALSE) / WITH CHECK (FALSE) rather than
--      skipping them.
--   5. Enforces an inline 8/8 policy verification assertion before completion.
--   6. Preserves all 6 authorized RPC signatures and least-privilege grants
--      (REVOKE from PUBLIC and anon; internal user-probe helper restricted to
--      service_role only).
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. Ensure Scanner Tables & Required Columns Exist (Additive & Idempotent)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pos_scanner_pairing_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES public.branches(id) ON DELETE CASCADE,
  branch_name TEXT NOT NULL DEFAULT '',
  pos_session_id TEXT NOT NULL DEFAULT '',
  pc_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  pc_device_label TEXT NOT NULL DEFAULT 'PC POS',
  pairing_token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'connected', 'disconnected', 'expired', 'revoked')),
  claimed_at TIMESTAMPTZ,
  phone_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  phone_device_label TEXT,
  qr_expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  session_expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.pos_scanner_pairing_sessions
  ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES public.businesses(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES public.branches(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS branch_name TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS pos_session_id TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS pc_user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS pc_device_label TEXT NOT NULL DEFAULT 'PC POS',
  ADD COLUMN IF NOT EXISTS pairing_token_hash TEXT,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'waiting',
  ADD COLUMN IF NOT EXISTS claimed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS phone_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS phone_device_label TEXT,
  ADD COLUMN IF NOT EXISTS qr_expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS session_expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS expires_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS revoked_reason TEXT,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE TABLE IF NOT EXISTS public.pos_scanner_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pairing_session_id UUID NOT NULL REFERENCES public.pos_scanner_pairing_sessions(id) ON DELETE CASCADE,
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL,
  event_id TEXT NOT NULL DEFAULT '',
  sender_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  scanned_code TEXT NOT NULL DEFAULT '',
  resolved_product_id UUID,
  resolved_variant_id UUID,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'acknowledged', 'rejected')),
  ack_product_name TEXT,
  ack_variant_label TEXT,
  ack_quantity_in_cart NUMERIC(14,2),
  ack_message TEXT,
  ack_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ack_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (pairing_session_id, event_id)
);

ALTER TABLE public.pos_scanner_events
  ADD COLUMN IF NOT EXISTS pairing_session_id UUID REFERENCES public.pos_scanner_pairing_sessions(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS business_id UUID REFERENCES public.businesses(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS event_id TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS sender_user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS scanned_code TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS resolved_product_id UUID,
  ADD COLUMN IF NOT EXISTS resolved_variant_id UUID,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN IF NOT EXISTS ack_product_name TEXT,
  ADD COLUMN IF NOT EXISTS ack_variant_label TEXT,
  ADD COLUMN IF NOT EXISTS ack_quantity_in_cart NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS ack_message TEXT,
  ADD COLUMN IF NOT EXISTS ack_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS ack_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- ----------------------------------------------------------------------------
-- 2. Core Prerequisite Check (Optional Tables Emit NOTICE, Never Abort Repair)
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_missing TEXT[];
BEGIN
  SELECT ARRAY_AGG(req.item ORDER BY req.item)
    INTO v_missing
  FROM (
    SELECT 'extension:pgcrypto (gen_random_bytes)' AS item
    WHERE to_regprocedure('extensions.gen_random_bytes(integer)') IS NULL
      AND to_regprocedure('public.gen_random_bytes(integer)') IS NULL
    UNION ALL
    SELECT 'extension:pgcrypto (digest)'
    WHERE to_regprocedure('extensions.digest(text,text)') IS NULL
      AND to_regprocedure('public.digest(text,text)') IS NULL
    UNION ALL
    SELECT 'function:public.is_active_staff_member(uuid)'
    WHERE to_regprocedure('public.is_active_staff_member(uuid)') IS NULL
    UNION ALL
    SELECT 'function:public.is_business_owner_or_admin(uuid)'
    WHERE to_regprocedure('public.is_business_owner_or_admin(uuid)') IS NULL
    UNION ALL
    SELECT 'function:public.has_module_permission(uuid,text,text)'
    WHERE to_regprocedure('public.has_module_permission(uuid,text,text)') IS NULL
    UNION ALL
    SELECT 'table:public.' || t
    FROM unnest(ARRAY[
      'businesses',
      'branches',
      'business_users',
      'employees',
      'pos_scanner_pairing_sessions',
      'pos_scanner_events'
    ]) AS t
    WHERE to_regclass('public.' || t) IS NULL
    UNION ALL
    SELECT 'column:pos_scanner_pairing_sessions.' || c
    FROM unnest(ARRAY[
      'id', 'business_id', 'branch_id', 'branch_name', 'pos_session_id',
      'pc_user_id', 'pc_device_label', 'pairing_token_hash', 'status',
      'claimed_at', 'phone_user_id', 'phone_device_label', 'qr_expires_at',
      'session_expires_at', 'expires_at', 'last_heartbeat_at',
      'last_activity_at', 'revoked_reason', 'created_at', 'updated_at'
    ]) AS c
    WHERE NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'pos_scanner_pairing_sessions'
        AND column_name = c
    )
    UNION ALL
    SELECT 'column:pos_scanner_events.' || c
    FROM unnest(ARRAY[
      'id', 'pairing_session_id', 'business_id', 'branch_id', 'event_id',
      'sender_user_id', 'scanned_code', 'resolved_product_id',
      'resolved_variant_id', 'status', 'ack_product_name',
      'ack_variant_label', 'ack_quantity_in_cart', 'ack_message',
      'ack_by_user_id', 'ack_at', 'created_at'
    ]) AS c
    WHERE NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'pos_scanner_events'
        AND column_name = c
    )
  ) req;

  IF COALESCE(array_length(v_missing, 1), 0) > 0 THEN
    RAISE EXCEPTION 'Wireless POS RLS repair core prerequisites missing: %', array_to_string(v_missing, ', ');
  END IF;

  IF to_regclass('public.products') IS NULL THEN
    RAISE NOTICE 'Optional table public.products is absent; RLS repair continues and publish_pos_scan_event will reject resolved product IDs cleanly.';
  END IF;

  IF to_regclass('public.product_variants') IS NULL THEN
    RAISE NOTICE 'Optional table public.product_variants is absent; RLS repair continues and publish_pos_scan_event will reject resolved variant IDs cleanly.';
  END IF;

  IF to_regclass('public.staff_branch_access') IS NULL THEN
    RAISE NOTICE 'Optional table public.staff_branch_access is absent; branch checks will fall back strictly to employees.branch_id / business_users.branch_id.';
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. Schema-Safe Access Control & Per-User Revalidation Helpers
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._assert_pos_pairing_caller_access(
  p_business_id UUID,
  p_module_key TEXT DEFAULT 'pos_new_sale',
  p_action TEXT DEFAULT 'create',
  p_require_operational BOOLEAN DEFAULT TRUE
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_biz_json JSONB;
  v_biz_active BOOLEAN := TRUE;
  v_is_operational BOOLEAN := TRUE;
BEGIN
  IF v_jwt_role = 'service_role' THEN
    RETURN;
  END IF;

  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF p_business_id IS NULL THEN
    RAISE EXCEPTION 'Missing business_id.';
  END IF;

  IF to_regprocedure('public.assert_caller_business_permission(uuid,text,text,boolean)') IS NOT NULL THEN
    PERFORM public.assert_caller_business_permission(
      p_business_id,
      p_module_key,
      p_action,
      p_require_operational
    );
    RETURN;
  END IF;

  IF NOT public.is_active_staff_member(p_business_id) THEN
    RAISE EXCEPTION 'Access denied: you are not an active member of this business.';
  END IF;

  SELECT to_jsonb(b)
    INTO v_biz_json
  FROM public.businesses b
  WHERE b.id = p_business_id;

  IF v_biz_json IS NULL THEN
    RAISE EXCEPTION 'Business workspace not found.';
  END IF;

  IF p_require_operational THEN
    v_biz_active := COALESCE((v_biz_json->>'is_active')::BOOLEAN, TRUE);
    IF NOT v_biz_active OR LOWER(COALESCE(v_biz_json->>'status', 'active')) IN ('suspended', 'expired', 'inactive', 'blocked') THEN
      RAISE EXCEPTION 'Business workspace is currently inactive or suspended.';
    END IF;

    IF to_regprocedure('public.is_business_operational(uuid)') IS NOT NULL THEN
      EXECUTE 'SELECT public.is_business_operational($1)'
        INTO v_is_operational
        USING p_business_id;
      IF NOT COALESCE(v_is_operational, FALSE) THEN
        RAISE EXCEPTION 'Business workspace is currently suspended or expired. Please renew your subscription or contact support.';
      END IF;
    END IF;
  END IF;

  IF p_module_key IS NOT NULL AND NOT public.has_module_permission(p_business_id, p_module_key, p_action) THEN
    RAISE EXCEPTION 'Permission denied: missing % % permission.', p_module_key, p_action;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public._assert_pos_pairing_caller_access(UUID, TEXT, TEXT, BOOLEAN) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._assert_pos_pairing_caller_access(UUID, TEXT, TEXT, BOOLEAN) FROM anon;
GRANT EXECUTE ON FUNCTION public._assert_pos_pairing_caller_access(UUID, TEXT, TEXT, BOOLEAN) TO authenticated, service_role;

-- Internal-only helper (service_role ONLY; never exposed to authenticated/anon/PUBLIC)
CREATE OR REPLACE FUNCTION public._is_user_active_authorized_for_pos_branch(
  p_business_id UUID,
  p_user_id UUID,
  p_branch_id UUID DEFAULT NULL,
  p_action TEXT DEFAULT 'create'
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_biz_json JSONB;
  v_biz_active BOOLEAN := TRUE;
  v_is_operational BOOLEAN := TRUE;
  v_blocked BOOLEAN := FALSE;
  v_member BOOLEAN := FALSE;
  v_is_owner_admin BOOLEAN := FALSE;
  v_role_id UUID;
  v_role_key TEXT;
  v_perm_allowed BOOLEAN;
  v_has_sba_rows BOOLEAN := FALSE;
  v_has_sba_branch BOOLEAN := FALSE;
  v_emp_branch_id UUID;
  v_bu_branch_id UUID;
BEGIN
  IF p_business_id IS NULL OR p_user_id IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT to_jsonb(b)
    INTO v_biz_json
  FROM public.businesses b
  WHERE b.id = p_business_id;

  IF v_biz_json IS NULL THEN
    RETURN FALSE;
  END IF;

  v_biz_active := COALESCE((v_biz_json->>'is_active')::BOOLEAN, TRUE);
  IF NOT v_biz_active OR LOWER(COALESCE(v_biz_json->>'status', 'active')) IN ('suspended', 'expired', 'inactive', 'blocked') THEN
    RETURN FALSE;
  END IF;

  IF to_regprocedure('public.is_business_operational(uuid)') IS NOT NULL THEN
    EXECUTE 'SELECT public.is_business_operational($1)'
      INTO v_is_operational
      USING p_business_id;
    IF NOT COALESCE(v_is_operational, FALSE) THEN
      RETURN FALSE;
    END IF;
  END IF;

  IF p_branch_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.branches b
    WHERE b.id = p_branch_id
      AND b.business_id = p_business_id
      AND COALESCE((to_jsonb(b)->>'is_active')::BOOLEAN, TRUE) = TRUE
  ) THEN
    RETURN FALSE;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.employees e
    WHERE e.business_id = p_business_id
      AND e.user_id = p_user_id
      AND e.account_status IN ('inactive', 'suspended', 'blocked')
  ) OR EXISTS (
    SELECT 1
    FROM public.business_users bu
    WHERE bu.business_id = p_business_id
      AND bu.user_id = p_user_id
      AND COALESCE(NULLIF(to_jsonb(bu)->>'status', ''), 'active') IN ('inactive', 'suspended', 'blocked')
  ) INTO v_blocked;

  IF v_blocked THEN
    RETURN FALSE;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.employees e
    WHERE e.business_id = p_business_id
      AND e.user_id = p_user_id
      AND e.account_status = 'active'
  ) OR EXISTS (
    SELECT 1
    FROM public.business_users bu
    WHERE bu.business_id = p_business_id
      AND bu.user_id = p_user_id
      AND COALESCE(NULLIF(to_jsonb(bu)->>'status', ''), 'active') = 'active'
  ) INTO v_member;

  IF NOT v_member THEN
    RETURN FALSE;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.business_users bu
    WHERE bu.business_id = p_business_id
      AND bu.user_id = p_user_id
      AND COALESCE(NULLIF(to_jsonb(bu)->>'status', ''), 'active') = 'active'
      AND LOWER(COALESCE(bu.role, '')) IN ('owner', 'admin', 'super_admin')
  ) OR EXISTS (
    SELECT 1
    FROM public.employees e
    WHERE e.business_id = p_business_id
      AND e.user_id = p_user_id
      AND e.account_status = 'active'
      AND LOWER(COALESCE(NULLIF(to_jsonb(e)->>'role_key', ''), e.role, '')) IN ('owner', 'admin', 'super_admin')
  ) INTO v_is_owner_admin;

  IF v_is_owner_admin THEN
    RETURN TRUE;
  END IF;

  -- Non-owner staff must have a non-NULL authorized branch
  IF p_branch_id IS NULL THEN
    RETURN FALSE;
  END IF;

  IF to_regclass('public.role_permissions') IS NOT NULL AND to_regclass('public.user_roles') IS NOT NULL THEN
    SELECT e.role_id,
           CASE LOWER(COALESCE(NULLIF(to_jsonb(e)->>'role_key', ''), e.role, ''))
             WHEN 'owner' THEN 'super_admin'
             WHEN 'admin' THEN 'super_admin'
             WHEN 'super_admin' THEN 'super_admin'
             WHEN 'manager' THEN 'store_manager'
             WHEN 'store_manager' THEN 'store_manager'
             WHEN 'seller' THEN 'salesman'
             WHEN 'salesman' THEN 'salesman'
             WHEN 'storekeeper' THEN 'inventory_manager'
             WHEN 'inventory_manager' THEN 'inventory_manager'
             ELSE LOWER(COALESCE(NULLIF(to_jsonb(e)->>'role_key', ''), e.role, 'salesman'))
           END
      INTO v_role_id, v_role_key
    FROM public.employees e
    WHERE e.business_id = p_business_id
      AND e.user_id = p_user_id
      AND e.account_status = 'active'
    LIMIT 1;

    IF v_role_id IS NOT NULL THEN
      SELECT COALESCE(NULLIF(ur.role_key, ''), v_role_key)
        INTO v_role_key
      FROM public.user_roles ur
      WHERE ur.id = v_role_id
        AND ur.business_id = p_business_id
      LIMIT 1;
    ELSIF v_role_key IS NOT NULL THEN
      SELECT ur.id INTO v_role_id
      FROM public.user_roles ur
      WHERE ur.business_id = p_business_id
        AND ur.role_key = v_role_key
      LIMIT 1;
    END IF;

    IF v_role_id IS NULL THEN
      SELECT ur.id,
             CASE LOWER(COALESCE(bu.role, ''))
               WHEN 'owner' THEN 'super_admin'
               WHEN 'admin' THEN 'super_admin'
               WHEN 'super_admin' THEN 'super_admin'
               WHEN 'manager' THEN 'store_manager'
               WHEN 'store_manager' THEN 'store_manager'
               WHEN 'seller' THEN 'salesman'
               WHEN 'salesman' THEN 'salesman'
               WHEN 'storekeeper' THEN 'inventory_manager'
               WHEN 'inventory_manager' THEN 'inventory_manager'
               ELSE LOWER(COALESCE(bu.role, 'salesman'))
             END
        INTO v_role_id, v_role_key
      FROM public.business_users bu
      LEFT JOIN public.user_roles ur
        ON ur.business_id = bu.business_id
       AND ur.role_key = CASE LOWER(COALESCE(bu.role, ''))
         WHEN 'owner' THEN 'super_admin'
         WHEN 'admin' THEN 'super_admin'
         WHEN 'super_admin' THEN 'super_admin'
         WHEN 'manager' THEN 'store_manager'
         WHEN 'store_manager' THEN 'store_manager'
         WHEN 'seller' THEN 'salesman'
         WHEN 'salesman' THEN 'salesman'
         WHEN 'storekeeper' THEN 'inventory_manager'
         WHEN 'inventory_manager' THEN 'inventory_manager'
         ELSE LOWER(COALESCE(bu.role, 'salesman'))
       END
      WHERE bu.business_id = p_business_id
        AND bu.user_id = p_user_id
        AND COALESCE(NULLIF(to_jsonb(bu)->>'status', ''), 'active') = 'active'
      LIMIT 1;
    END IF;

    IF v_role_key = 'super_admin' THEN
      RETURN TRUE;
    END IF;

    IF v_role_id IS NULL THEN
      RETURN FALSE;
    END IF;

    SELECT CASE p_action
      WHEN 'view' THEN rp.can_view
      WHEN 'create' THEN rp.can_create
      ELSE FALSE
    END
      INTO v_perm_allowed
    FROM public.role_permissions rp
    WHERE rp.role_id = v_role_id
      AND rp.permission_key = 'pos_new_sale'
    LIMIT 1;

    IF NOT COALESCE(v_perm_allowed, FALSE) THEN
      RETURN FALSE;
    END IF;
  END IF;

  IF to_regclass('public.staff_branch_access') IS NOT NULL THEN
    EXECUTE $sba_exists$
      SELECT EXISTS (
        SELECT 1
        FROM public.staff_branch_access sba
        WHERE sba.business_id = $1
          AND sba.user_id = $2
      )
    $sba_exists$
      INTO v_has_sba_rows
      USING p_business_id, p_user_id;

    IF COALESCE(v_has_sba_rows, FALSE) THEN
      EXECUTE $sba_match$
        SELECT EXISTS (
          SELECT 1
          FROM public.staff_branch_access sba
          WHERE sba.business_id = $1
            AND sba.user_id = $2
            AND sba.branch_id = $3
            AND sba.can_view = TRUE
        )
      $sba_match$
        INTO v_has_sba_branch
        USING p_business_id, p_user_id, p_branch_id;

      RETURN COALESCE(v_has_sba_branch, FALSE);
    END IF;
  END IF;

  SELECT e.branch_id
    INTO v_emp_branch_id
  FROM public.employees e
  WHERE e.business_id = p_business_id
    AND e.user_id = p_user_id
    AND e.account_status = 'active'
  LIMIT 1;

  IF v_emp_branch_id IS NOT NULL THEN
    RETURN v_emp_branch_id = p_branch_id;
  END IF;

  SELECT bu.branch_id
    INTO v_bu_branch_id
  FROM public.business_users bu
  WHERE bu.business_id = p_business_id
    AND bu.user_id = p_user_id
    AND COALESCE(NULLIF(to_jsonb(bu)->>'status', ''), 'active') = 'active'
  LIMIT 1;

  IF v_bu_branch_id IS NOT NULL THEN
    RETURN v_bu_branch_id = p_branch_id;
  END IF;

  RETURN FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public._is_user_active_authorized_for_pos_branch(UUID, UUID, UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._is_user_active_authorized_for_pos_branch(UUID, UUID, UUID, TEXT) FROM anon;
REVOKE ALL ON FUNCTION public._is_user_active_authorized_for_pos_branch(UUID, UUID, UUID, TEXT) FROM authenticated;
GRANT EXECUTE ON FUNCTION public._is_user_active_authorized_for_pos_branch(UUID, UUID, UUID, TEXT) TO service_role;

CREATE OR REPLACE FUNCTION public.is_caller_authorized_for_branch(
  p_business_id UUID,
  p_branch_id UUID DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_has_sba_rows BOOLEAN := FALSE;
  v_has_sba_branch BOOLEAN := FALSE;
  v_emp_branch_id UUID;
  v_bu_branch_id UUID;
BEGIN
  IF v_uid IS NULL OR p_business_id IS NULL THEN
    RETURN FALSE;
  END IF;

  IF NOT public.is_active_staff_member(p_business_id) THEN
    RETURN FALSE;
  END IF;

  IF p_branch_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.branches b
    WHERE b.id = p_branch_id
      AND b.business_id = p_business_id
      AND COALESCE((to_jsonb(b)->>'is_active')::BOOLEAN, TRUE) = TRUE
  ) THEN
    RETURN FALSE;
  END IF;

  IF public.is_business_owner_or_admin(p_business_id) THEN
    RETURN TRUE;
  END IF;

  IF p_branch_id IS NULL THEN
    RETURN FALSE;
  END IF;

  IF to_regclass('public.staff_branch_access') IS NOT NULL THEN
    EXECUTE $sba_exists$
      SELECT EXISTS (
        SELECT 1
        FROM public.staff_branch_access sba
        WHERE sba.business_id = $1
          AND sba.user_id = $2
      )
    $sba_exists$
      INTO v_has_sba_rows
      USING p_business_id, v_uid;

    IF COALESCE(v_has_sba_rows, FALSE) THEN
      EXECUTE $sba_match$
        SELECT EXISTS (
          SELECT 1
          FROM public.staff_branch_access sba
          WHERE sba.business_id = $1
            AND sba.user_id = $2
            AND sba.branch_id = $3
            AND sba.can_view = TRUE
        )
      $sba_match$
        INTO v_has_sba_branch
        USING p_business_id, v_uid, p_branch_id;

      RETURN COALESCE(v_has_sba_branch, FALSE);
    END IF;
  END IF;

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

  RETURN FALSE;
END;
$$;

REVOKE ALL ON FUNCTION public.is_caller_authorized_for_branch(UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_caller_authorized_for_branch(UUID, UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.is_caller_authorized_for_branch(UUID, UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.is_pairing_session_pc_active(
  p_pairing_session_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session public.pos_scanner_pairing_sessions;
BEGIN
  IF v_uid IS NULL OR p_pairing_session_id IS NULL THEN
    RETURN FALSE;
  END IF;

  SELECT *
    INTO v_session
  FROM public.pos_scanner_pairing_sessions s
  WHERE s.id = p_pairing_session_id;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  IF NOT public.is_active_staff_member(v_session.business_id)
     OR NOT public.has_module_permission(v_session.business_id, 'pos_new_sale', 'view')
     OR NOT public.is_caller_authorized_for_branch(v_session.business_id, v_session.branch_id) THEN
    RETURN FALSE;
  END IF;

  IF v_session.pc_user_id IS DISTINCT FROM v_uid
     AND v_session.phone_user_id IS DISTINCT FROM v_uid
     AND NOT public.is_business_owner_or_admin(v_session.business_id) THEN
    RETURN FALSE;
  END IF;

  IF v_session.status NOT IN ('waiting', 'connected') THEN
    RETURN TRUE;
  END IF;

  IF NOT public._is_user_active_authorized_for_pos_branch(v_session.business_id, v_session.pc_user_id, v_session.branch_id, 'create') THEN
    RETURN FALSE;
  END IF;

  IF v_session.status = 'connected' AND v_session.phone_user_id IS NOT NULL THEN
    IF NOT public._is_user_active_authorized_for_pos_branch(v_session.business_id, v_session.phone_user_id, v_session.branch_id, 'create') THEN
      RETURN FALSE;
    END IF;
  END IF;

  RETURN TRUE;
END;
$$;

REVOKE ALL ON FUNCTION public.is_pairing_session_pc_active(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.is_pairing_session_pc_active(UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.is_pairing_session_pc_active(UUID) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 4. Repair & Harden All 8 Required RLS Policies (Additive & Conflict-Safe)
--    Applied BEFORE optional unique index creation so duplicate legacy rows
--    cannot prevent RLS protection from being restored.
-- ----------------------------------------------------------------------------
ALTER TABLE public.pos_scanner_pairing_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_scanner_pairing_sessions NO FORCE ROW LEVEL SECURITY;

ALTER TABLE public.pos_scanner_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_scanner_events NO FORCE ROW LEVEL SECURITY;

DO $$
DECLARE
  v_existing_permissive TEXT;
  v_existing_cmd TEXT;
  v_verified_count INTEGER;
BEGIN
  -- 1/8: pos_scanner_pairing_sessions.pos_pairing_sessions_select (PERMISSIVE SELECT)
  SELECT p.permissive, p.cmd
    INTO v_existing_permissive, v_existing_cmd
  FROM pg_policies p
  WHERE p.schemaname = 'public'
    AND p.tablename = 'pos_scanner_pairing_sessions'
    AND p.policyname = 'pos_pairing_sessions_select';

  IF FOUND THEN
    IF v_existing_permissive <> 'PERMISSIVE' OR v_existing_cmd <> 'SELECT' THEN
      RAISE EXCEPTION 'Conflicting policy pos_pairing_sessions_select found (permissive=%, cmd=%). Expected PERMISSIVE SELECT. Review manually before re-running.', v_existing_permissive, v_existing_cmd;
    END IF;
    ALTER POLICY "pos_pairing_sessions_select"
      ON public.pos_scanner_pairing_sessions
      TO authenticated
      USING (
        public.is_active_staff_member(business_id)
        AND public.has_module_permission(business_id, 'pos_new_sale', 'view')
        AND public.is_caller_authorized_for_branch(business_id, branch_id)
        AND (
          pc_user_id = auth.uid()
          OR phone_user_id = auth.uid()
          OR public.is_business_owner_or_admin(business_id)
        )
      );
  ELSE
    CREATE POLICY "pos_pairing_sessions_select"
      ON public.pos_scanner_pairing_sessions
      FOR SELECT
      TO authenticated
      USING (
        public.is_active_staff_member(business_id)
        AND public.has_module_permission(business_id, 'pos_new_sale', 'view')
        AND public.is_caller_authorized_for_branch(business_id, branch_id)
        AND (
          pc_user_id = auth.uid()
          OR phone_user_id = auth.uid()
          OR public.is_business_owner_or_admin(business_id)
        )
      );
  END IF;

  -- 2/8: pos_scanner_pairing_sessions.pos_pairing_sessions_strict_guard (RESTRICTIVE ALL)
  SELECT p.permissive, p.cmd
    INTO v_existing_permissive, v_existing_cmd
  FROM pg_policies p
  WHERE p.schemaname = 'public'
    AND p.tablename = 'pos_scanner_pairing_sessions'
    AND p.policyname = 'pos_pairing_sessions_strict_guard';

  IF FOUND THEN
    IF v_existing_permissive <> 'RESTRICTIVE' OR v_existing_cmd <> 'ALL' THEN
      RAISE EXCEPTION 'Conflicting policy pos_pairing_sessions_strict_guard found (permissive=%, cmd=%). Expected RESTRICTIVE ALL. Review manually before re-running.', v_existing_permissive, v_existing_cmd;
    END IF;
    ALTER POLICY "pos_pairing_sessions_strict_guard"
      ON public.pos_scanner_pairing_sessions
      TO PUBLIC
      USING (
        auth.uid() IS NOT NULL
        AND public.is_active_staff_member(business_id)
        AND public.has_module_permission(business_id, 'pos_new_sale', 'view')
        AND public.is_caller_authorized_for_branch(business_id, branch_id)
        AND (
          pc_user_id = auth.uid()
          OR phone_user_id = auth.uid()
          OR public.is_business_owner_or_admin(business_id)
        )
        AND (
          status NOT IN ('waiting', 'connected')
          OR public.is_pairing_session_pc_active(id)
        )
      )
      WITH CHECK (FALSE);
  ELSE
    CREATE POLICY "pos_pairing_sessions_strict_guard"
      ON public.pos_scanner_pairing_sessions
      AS RESTRICTIVE
      FOR ALL
      TO PUBLIC
      USING (
        auth.uid() IS NOT NULL
        AND public.is_active_staff_member(business_id)
        AND public.has_module_permission(business_id, 'pos_new_sale', 'view')
        AND public.is_caller_authorized_for_branch(business_id, branch_id)
        AND (
          pc_user_id = auth.uid()
          OR phone_user_id = auth.uid()
          OR public.is_business_owner_or_admin(business_id)
        )
        AND (
          status NOT IN ('waiting', 'connected')
          OR public.is_pairing_session_pc_active(id)
        )
      )
      WITH CHECK (FALSE);
  END IF;

  -- 3/8: pos_scanner_pairing_sessions.pos_pairing_sessions_no_direct_update (RESTRICTIVE UPDATE)
  SELECT p.permissive, p.cmd
    INTO v_existing_permissive, v_existing_cmd
  FROM pg_policies p
  WHERE p.schemaname = 'public'
    AND p.tablename = 'pos_scanner_pairing_sessions'
    AND p.policyname = 'pos_pairing_sessions_no_direct_update';

  IF FOUND THEN
    IF v_existing_permissive <> 'RESTRICTIVE' OR v_existing_cmd <> 'UPDATE' THEN
      RAISE EXCEPTION 'Conflicting policy pos_pairing_sessions_no_direct_update found (permissive=%, cmd=%). Expected RESTRICTIVE UPDATE. Review manually before re-running.', v_existing_permissive, v_existing_cmd;
    END IF;
    ALTER POLICY "pos_pairing_sessions_no_direct_update"
      ON public.pos_scanner_pairing_sessions
      TO PUBLIC
      USING (FALSE)
      WITH CHECK (FALSE);
  ELSE
    CREATE POLICY "pos_pairing_sessions_no_direct_update"
      ON public.pos_scanner_pairing_sessions
      AS RESTRICTIVE
      FOR UPDATE
      TO PUBLIC
      USING (FALSE)
      WITH CHECK (FALSE);
  END IF;

  -- 4/8: pos_scanner_pairing_sessions.pos_pairing_sessions_no_direct_delete (RESTRICTIVE DELETE)
  SELECT p.permissive, p.cmd
    INTO v_existing_permissive, v_existing_cmd
  FROM pg_policies p
  WHERE p.schemaname = 'public'
    AND p.tablename = 'pos_scanner_pairing_sessions'
    AND p.policyname = 'pos_pairing_sessions_no_direct_delete';

  IF FOUND THEN
    IF v_existing_permissive <> 'RESTRICTIVE' OR v_existing_cmd <> 'DELETE' THEN
      RAISE EXCEPTION 'Conflicting policy pos_pairing_sessions_no_direct_delete found (permissive=%, cmd=%). Expected RESTRICTIVE DELETE. Review manually before re-running.', v_existing_permissive, v_existing_cmd;
    END IF;
    ALTER POLICY "pos_pairing_sessions_no_direct_delete"
      ON public.pos_scanner_pairing_sessions
      TO PUBLIC
      USING (FALSE);
  ELSE
    CREATE POLICY "pos_pairing_sessions_no_direct_delete"
      ON public.pos_scanner_pairing_sessions
      AS RESTRICTIVE
      FOR DELETE
      TO PUBLIC
      USING (FALSE);
  END IF;

  -- 5/8: pos_scanner_events.pos_scanner_events_select (PERMISSIVE SELECT)
  SELECT p.permissive, p.cmd
    INTO v_existing_permissive, v_existing_cmd
  FROM pg_policies p
  WHERE p.schemaname = 'public'
    AND p.tablename = 'pos_scanner_events'
    AND p.policyname = 'pos_scanner_events_select';

  IF FOUND THEN
    IF v_existing_permissive <> 'PERMISSIVE' OR v_existing_cmd <> 'SELECT' THEN
      RAISE EXCEPTION 'Conflicting policy pos_scanner_events_select found (permissive=%, cmd=%). Expected PERMISSIVE SELECT. Review manually before re-running.', v_existing_permissive, v_existing_cmd;
    END IF;
    ALTER POLICY "pos_scanner_events_select"
      ON public.pos_scanner_events
      TO authenticated
      USING (
        public.is_active_staff_member(business_id)
        AND public.has_module_permission(business_id, 'pos_new_sale', 'view')
        AND public.is_caller_authorized_for_branch(business_id, branch_id)
        AND EXISTS (
          SELECT 1
          FROM public.pos_scanner_pairing_sessions s
          WHERE s.id = pairing_session_id
            AND s.business_id = pos_scanner_events.business_id
            AND s.branch_id IS NOT DISTINCT FROM pos_scanner_events.branch_id
            AND public.is_caller_authorized_for_branch(s.business_id, s.branch_id)
            AND (
              s.pc_user_id = auth.uid()
              OR s.phone_user_id = auth.uid()
              OR public.is_business_owner_or_admin(s.business_id)
            )
        )
      );
  ELSE
    CREATE POLICY "pos_scanner_events_select"
      ON public.pos_scanner_events
      FOR SELECT
      TO authenticated
      USING (
        public.is_active_staff_member(business_id)
        AND public.has_module_permission(business_id, 'pos_new_sale', 'view')
        AND public.is_caller_authorized_for_branch(business_id, branch_id)
        AND EXISTS (
          SELECT 1
          FROM public.pos_scanner_pairing_sessions s
          WHERE s.id = pairing_session_id
            AND s.business_id = pos_scanner_events.business_id
            AND s.branch_id IS NOT DISTINCT FROM pos_scanner_events.branch_id
            AND public.is_caller_authorized_for_branch(s.business_id, s.branch_id)
            AND (
              s.pc_user_id = auth.uid()
              OR s.phone_user_id = auth.uid()
              OR public.is_business_owner_or_admin(s.business_id)
            )
        )
      );
  END IF;

  -- 6/8: pos_scanner_events.pos_scanner_events_strict_guard (RESTRICTIVE ALL)
  SELECT p.permissive, p.cmd
    INTO v_existing_permissive, v_existing_cmd
  FROM pg_policies p
  WHERE p.schemaname = 'public'
    AND p.tablename = 'pos_scanner_events'
    AND p.policyname = 'pos_scanner_events_strict_guard';

  IF FOUND THEN
    IF v_existing_permissive <> 'RESTRICTIVE' OR v_existing_cmd <> 'ALL' THEN
      RAISE EXCEPTION 'Conflicting policy pos_scanner_events_strict_guard found (permissive=%, cmd=%). Expected RESTRICTIVE ALL. Review manually before re-running.', v_existing_permissive, v_existing_cmd;
    END IF;
    ALTER POLICY "pos_scanner_events_strict_guard"
      ON public.pos_scanner_events
      TO PUBLIC
      USING (
        auth.uid() IS NOT NULL
        AND public.is_active_staff_member(business_id)
        AND public.has_module_permission(business_id, 'pos_new_sale', 'view')
        AND public.is_caller_authorized_for_branch(business_id, branch_id)
        AND EXISTS (
          SELECT 1
          FROM public.pos_scanner_pairing_sessions s
          WHERE s.id = pairing_session_id
            AND s.business_id = pos_scanner_events.business_id
            AND s.branch_id IS NOT DISTINCT FROM pos_scanner_events.branch_id
            AND public.is_caller_authorized_for_branch(s.business_id, s.branch_id)
            AND (
              s.pc_user_id = auth.uid()
              OR s.phone_user_id = auth.uid()
              OR public.is_business_owner_or_admin(s.business_id)
            )
            AND (
              s.status NOT IN ('waiting', 'connected')
              OR public.is_pairing_session_pc_active(s.id)
            )
        )
      )
      WITH CHECK (FALSE);
  ELSE
    CREATE POLICY "pos_scanner_events_strict_guard"
      ON public.pos_scanner_events
      AS RESTRICTIVE
      FOR ALL
      TO PUBLIC
      USING (
        auth.uid() IS NOT NULL
        AND public.is_active_staff_member(business_id)
        AND public.has_module_permission(business_id, 'pos_new_sale', 'view')
        AND public.is_caller_authorized_for_branch(business_id, branch_id)
        AND EXISTS (
          SELECT 1
          FROM public.pos_scanner_pairing_sessions s
          WHERE s.id = pairing_session_id
            AND s.business_id = pos_scanner_events.business_id
            AND s.branch_id IS NOT DISTINCT FROM pos_scanner_events.branch_id
            AND public.is_caller_authorized_for_branch(s.business_id, s.branch_id)
            AND (
              s.pc_user_id = auth.uid()
              OR s.phone_user_id = auth.uid()
              OR public.is_business_owner_or_admin(s.business_id)
            )
            AND (
              s.status NOT IN ('waiting', 'connected')
              OR public.is_pairing_session_pc_active(s.id)
            )
        )
      )
      WITH CHECK (FALSE);
  END IF;

  -- 7/8: pos_scanner_events.pos_scanner_events_no_direct_update (RESTRICTIVE UPDATE)
  SELECT p.permissive, p.cmd
    INTO v_existing_permissive, v_existing_cmd
  FROM pg_policies p
  WHERE p.schemaname = 'public'
    AND p.tablename = 'pos_scanner_events'
    AND p.policyname = 'pos_scanner_events_no_direct_update';

  IF FOUND THEN
    IF v_existing_permissive <> 'RESTRICTIVE' OR v_existing_cmd <> 'UPDATE' THEN
      RAISE EXCEPTION 'Conflicting policy pos_scanner_events_no_direct_update found (permissive=%, cmd=%). Expected RESTRICTIVE UPDATE. Review manually before re-running.', v_existing_permissive, v_existing_cmd;
    END IF;
    ALTER POLICY "pos_scanner_events_no_direct_update"
      ON public.pos_scanner_events
      TO PUBLIC
      USING (FALSE)
      WITH CHECK (FALSE);
  ELSE
    CREATE POLICY "pos_scanner_events_no_direct_update"
      ON public.pos_scanner_events
      AS RESTRICTIVE
      FOR UPDATE
      TO PUBLIC
      USING (FALSE)
      WITH CHECK (FALSE);
  END IF;

  -- 8/8: pos_scanner_events.pos_scanner_events_no_direct_delete (RESTRICTIVE DELETE)
  SELECT p.permissive, p.cmd
    INTO v_existing_permissive, v_existing_cmd
  FROM pg_policies p
  WHERE p.schemaname = 'public'
    AND p.tablename = 'pos_scanner_events'
    AND p.policyname = 'pos_scanner_events_no_direct_delete';

  IF FOUND THEN
    IF v_existing_permissive <> 'RESTRICTIVE' OR v_existing_cmd <> 'DELETE' THEN
      RAISE EXCEPTION 'Conflicting policy pos_scanner_events_no_direct_delete found (permissive=%, cmd=%). Expected RESTRICTIVE DELETE. Review manually before re-running.', v_existing_permissive, v_existing_cmd;
    END IF;
    ALTER POLICY "pos_scanner_events_no_direct_delete"
      ON public.pos_scanner_events
      TO PUBLIC
      USING (FALSE);
  ELSE
    CREATE POLICY "pos_scanner_events_no_direct_delete"
      ON public.pos_scanner_events
      AS RESTRICTIVE
      FOR DELETE
      TO PUBLIC
      USING (FALSE);
  END IF;

  -- Inline assertion: confirm exact 8/8 policy presence, mode & command scope
  SELECT COUNT(*)
    INTO v_verified_count
  FROM (VALUES
    ('pos_scanner_pairing_sessions', 'pos_pairing_sessions_select', 'PERMISSIVE', 'SELECT'),
    ('pos_scanner_pairing_sessions', 'pos_pairing_sessions_strict_guard', 'RESTRICTIVE', 'ALL'),
    ('pos_scanner_pairing_sessions', 'pos_pairing_sessions_no_direct_update', 'RESTRICTIVE', 'UPDATE'),
    ('pos_scanner_pairing_sessions', 'pos_pairing_sessions_no_direct_delete', 'RESTRICTIVE', 'DELETE'),
    ('pos_scanner_events', 'pos_scanner_events_select', 'PERMISSIVE', 'SELECT'),
    ('pos_scanner_events', 'pos_scanner_events_strict_guard', 'RESTRICTIVE', 'ALL'),
    ('pos_scanner_events', 'pos_scanner_events_no_direct_update', 'RESTRICTIVE', 'UPDATE'),
    ('pos_scanner_events', 'pos_scanner_events_no_direct_delete', 'RESTRICTIVE', 'DELETE')
  ) AS e(tablename, policyname, expected_permissive, expected_cmd)
  JOIN pg_policies p
    ON p.schemaname = 'public'
   AND p.tablename = e.tablename
   AND p.policyname = e.policyname
   AND p.permissive = e.expected_permissive
   AND p.cmd = e.expected_cmd;

  IF v_verified_count <> 8 THEN
    RAISE EXCEPTION 'Wireless POS RLS repair verification failed: only %/8 required policies verified.', v_verified_count;
  END IF;

  RAISE NOTICE 'Verified 8/8 required RLS policies on pos_scanner_pairing_sessions and pos_scanner_events.';
END $$;

-- ----------------------------------------------------------------------------
-- 5. Sanitized Serializer & Authorized RPCs (Schema-Safe, Least-Privilege)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._serialize_pos_pairing_session(
  p_session public.pos_scanner_pairing_sessions,
  p_business_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'id', p_session.id,
    'business_id', p_session.business_id,
    'business_name', p_business_name,
    'branch_id', p_session.branch_id,
    'branch_name', p_session.branch_name,
    'pos_session_id', p_session.pos_session_id,
    'pc_user_id', p_session.pc_user_id,
    'pc_device_label', p_session.pc_device_label,
    'status', p_session.status,
    'claimed_at', p_session.claimed_at,
    'phone_user_id', p_session.phone_user_id,
    'phone_device_label', p_session.phone_device_label,
    'qr_expires_at', p_session.qr_expires_at,
    'session_expires_at', p_session.session_expires_at,
    'expires_at', p_session.expires_at,
    'last_heartbeat_at', p_session.last_heartbeat_at,
    'last_activity_at', p_session.last_activity_at,
    'revoked_reason', p_session.revoked_reason,
    'created_at', p_session.created_at,
    'updated_at', p_session.updated_at
  );
$$;

REVOKE ALL ON FUNCTION public._serialize_pos_pairing_session(public.pos_scanner_pairing_sessions, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._serialize_pos_pairing_session(public.pos_scanner_pairing_sessions, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION public._serialize_pos_pairing_session(public.pos_scanner_pairing_sessions, TEXT) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.create_pos_pairing_session(
  p_business_id UUID,
  p_branch_id UUID DEFAULT NULL,
  p_pos_session_id TEXT DEFAULT NULL,
  p_device_label TEXT DEFAULT 'PC POS',
  p_ttl_seconds INTEGER DEFAULT 120
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_biz_name TEXT := '';
  v_branch_name TEXT := 'All Branches';
  v_pos_session TEXT;
  v_ttl INTEGER;
  v_raw_token TEXT;
  v_token_hash TEXT;
  v_qr_expires TIMESTAMPTZ;
  v_session_expires TIMESTAMPTZ;
  v_row public.pos_scanner_pairing_sessions;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to create a wireless pairing session.';
  END IF;

  PERFORM public._assert_pos_pairing_caller_access(p_business_id, 'pos_new_sale', 'create', TRUE);

  IF NOT public.is_caller_authorized_for_branch(p_business_id, p_branch_id)
     OR NOT public._is_user_active_authorized_for_pos_branch(p_business_id, v_uid, p_branch_id, 'create') THEN
    RAISE EXCEPTION 'Access denied: you are not authorized to pair a scanner for this branch.';
  END IF;

  SELECT name INTO v_biz_name
  FROM public.businesses
  WHERE id = p_business_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Business workspace not found.';
  END IF;

  IF p_branch_id IS NOT NULL THEN
    SELECT b.name INTO v_branch_name
    FROM public.branches b
    WHERE b.id = p_branch_id
      AND b.business_id = p_business_id
      AND COALESCE((to_jsonb(b)->>'is_active')::BOOLEAN, TRUE) = TRUE;
    IF v_branch_name IS NULL THEN
      RAISE EXCEPTION 'Selected branch is inactive or does not belong to this business.';
    END IF;
  END IF;

  v_pos_session := LEFT(
    COALESCE(NULLIF(BTRIM(p_pos_session_id), ''), 'POS-' || SUBSTRING(gen_random_uuid()::TEXT, 1, 8)),
    128
  );
  v_ttl := LEAST(300, GREATEST(60, COALESCE(p_ttl_seconds, 120)));

  UPDATE public.pos_scanner_pairing_sessions
  SET
    status = 'revoked',
    revoked_reason = 'superseded',
    updated_at = NOW()
  WHERE business_id = p_business_id
    AND pc_user_id = v_uid
    AND status IN ('waiting', 'connected')
    AND (pos_session_id = v_pos_session OR status = 'waiting');

  v_raw_token := encode(gen_random_bytes(24), 'hex');
  v_token_hash := encode(digest(v_raw_token, 'sha256'), 'hex');
  v_qr_expires := NOW() + make_interval(secs => v_ttl);
  v_session_expires := NOW() + INTERVAL '4 hours';

  INSERT INTO public.pos_scanner_pairing_sessions (
    business_id,
    branch_id,
    branch_name,
    pos_session_id,
    pc_user_id,
    pc_device_label,
    pairing_token_hash,
    status,
    qr_expires_at,
    session_expires_at,
    expires_at
  ) VALUES (
    p_business_id,
    p_branch_id,
    COALESCE(v_branch_name, 'Main Branch'),
    v_pos_session,
    v_uid,
    LEFT(COALESCE(NULLIF(BTRIM(p_device_label), ''), 'PC POS'), 120),
    v_token_hash,
    'waiting',
    v_qr_expires,
    v_session_expires,
    v_qr_expires
  )
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'session', public._serialize_pos_pairing_session(v_row, v_biz_name),
    'raw_token', v_raw_token,
    'qr_payload', 'PROTIVA:PAIR:' || v_raw_token
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_pos_pairing_session(UUID, UUID, TEXT, TEXT, INTEGER) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.create_pos_pairing_session(UUID, UUID, TEXT, TEXT, INTEGER) FROM anon;
GRANT EXECUTE ON FUNCTION public.create_pos_pairing_session(UUID, UUID, TEXT, TEXT, INTEGER) TO authenticated;

CREATE OR REPLACE FUNCTION public.claim_pos_pairing_session(
  p_raw_token TEXT,
  p_device_label TEXT DEFAULT 'Mobile Phone'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean TEXT;
  v_hash TEXT;
  v_row public.pos_scanner_pairing_sessions;
  v_biz_name TEXT := '';
  v_new_session_exp TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to pair a mobile scanner.';
  END IF;

  v_clean := BTRIM(COALESCE(p_raw_token, ''));
  IF v_clean ILIKE 'PROTIVA:PAIR:%' THEN
    v_clean := SUBSTRING(v_clean FROM 14);
  END IF;
  v_clean := LOWER(BTRIM(v_clean));

  IF LENGTH(v_clean) < 32 OR v_clean !~ '^[0-9a-f]+$' THEN
    RAISE EXCEPTION 'Invalid pairing QR code format.';
  END IF;

  v_hash := encode(digest(v_clean, 'sha256'), 'hex');

  SELECT * INTO v_row
  FROM public.pos_scanner_pairing_sessions
  WHERE pairing_token_hash = v_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid or unrecognized pairing QR code.';
  END IF;

  IF v_row.claimed_at IS NOT NULL OR v_row.status <> 'waiting' THEN
    RAISE EXCEPTION 'This pairing QR code has already been used or closed. Generate a new QR code on PC POS.';
  END IF;

  IF v_row.qr_expires_at < NOW() THEN
    UPDATE public.pos_scanner_pairing_sessions
    SET status = 'expired',
        revoked_reason = 'qr_expired',
        updated_at = NOW()
    WHERE id = v_row.id;
    RAISE EXCEPTION 'Pairing QR code has expired. Please generate a new QR code on PC POS.';
  END IF;

  PERFORM public._assert_pos_pairing_caller_access(v_row.business_id, 'pos_new_sale', 'create', TRUE);

  IF NOT public.is_caller_authorized_for_branch(v_row.business_id, v_row.branch_id)
     OR NOT public._is_user_active_authorized_for_pos_branch(v_row.business_id, v_uid, v_row.branch_id, 'create') THEN
    RAISE EXCEPTION 'Access denied: your account is not authorized for the PC POS branch (%).', v_row.branch_name;
  END IF;

  IF NOT public._is_user_active_authorized_for_pos_branch(v_row.business_id, v_row.pc_user_id, v_row.branch_id, 'create') THEN
    RAISE EXCEPTION 'Pairing rejected: the originating PC POS user account or branch permission is no longer active.';
  END IF;

  v_new_session_exp := NOW() + INTERVAL '4 hours';

  UPDATE public.pos_scanner_pairing_sessions
  SET status = 'connected',
      claimed_at = NOW(),
      phone_user_id = v_uid,
      phone_device_label = LEFT(COALESCE(NULLIF(BTRIM(p_device_label), ''), 'Mobile Phone'), 120),
      session_expires_at = v_new_session_exp,
      expires_at = v_new_session_exp,
      last_heartbeat_at = NOW(),
      last_activity_at = NOW(),
      updated_at = NOW()
  WHERE id = v_row.id
  RETURNING * INTO v_row;

  SELECT name INTO v_biz_name
  FROM public.businesses
  WHERE id = v_row.business_id;

  RETURN jsonb_build_object(
    'session', public._serialize_pos_pairing_session(v_row, v_biz_name)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_pos_pairing_session(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_pos_pairing_session(TEXT, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION public.claim_pos_pairing_session(TEXT, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.publish_pos_scan_event(
  p_pairing_session_id UUID,
  p_event_id TEXT,
  p_scanned_code TEXT,
  p_resolved_product_id UUID DEFAULT NULL,
  p_resolved_variant_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session public.pos_scanner_pairing_sessions;
  v_event public.pos_scanner_events;
  v_clean_event_id TEXT := LEFT(BTRIM(COALESCE(p_event_id, '')), 128);
  v_clean_code TEXT := LEFT(BTRIM(COALESCE(p_scanned_code, '')), 512);
  v_dedup BOOLEAN := FALSE;
  v_prod_biz UUID;
  v_prod_json JSONB;
  v_prod_branch UUID;
  v_var_prod UUID;
  v_var_biz UUID;
  v_var_json JSONB;
  v_var_branch UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF p_pairing_session_id IS NULL THEN
    RAISE EXCEPTION 'Pairing session ID is required.';
  END IF;

  IF v_clean_event_id = '' OR v_clean_code = '' THEN
    RAISE EXCEPTION 'Event ID and scanned barcode are required.';
  END IF;

  IF p_resolved_variant_id IS NOT NULL AND p_resolved_product_id IS NULL THEN
    RAISE EXCEPTION 'Product ID is required when specifying a variant ID.';
  END IF;

  SELECT * INTO v_session
  FROM public.pos_scanner_pairing_sessions
  WHERE id = p_pairing_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pairing session not found.';
  END IF;

  IF v_session.phone_user_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Access denied: this device is not paired to this PC POS session.';
  END IF;

  PERFORM public._assert_pos_pairing_caller_access(v_session.business_id, 'pos_new_sale', 'create', TRUE);

  IF NOT public.is_caller_authorized_for_branch(v_session.business_id, v_session.branch_id)
     OR NOT public._is_user_active_authorized_for_pos_branch(v_session.business_id, v_uid, v_session.branch_id, 'create') THEN
    RAISE EXCEPTION 'Access denied: your branch authorization for (%) has been revoked.', v_session.branch_name;
  END IF;

  IF NOT public._is_user_active_authorized_for_pos_branch(v_session.business_id, v_session.pc_user_id, v_session.branch_id, 'create') THEN
    RAISE EXCEPTION 'Access denied: the paired PC POS account or branch authorization has been revoked.';
  END IF;

  IF v_session.status <> 'connected' THEN
    RAISE EXCEPTION 'Pairing session is no longer connected (status: %).', v_session.status;
  END IF;

  IF v_session.session_expires_at < NOW() THEN
    UPDATE public.pos_scanner_pairing_sessions
    SET status = 'expired',
        revoked_reason = 'session_expired',
        updated_at = NOW()
    WHERE id = v_session.id;
    RAISE EXCEPTION 'Pairing session expired. Please reconnect.';
  END IF;

  -- Schema-safe ownership checks for optional resolved product & variant IDs
  IF p_resolved_product_id IS NOT NULL THEN
    IF to_regclass('public.products') IS NULL THEN
      RAISE EXCEPTION 'Product catalog table is unavailable to validate resolved product ID.';
    END IF;

    EXECUTE 'SELECT p.business_id, to_jsonb(p) FROM public.products p WHERE p.id = $1'
      INTO v_prod_biz, v_prod_json
      USING p_resolved_product_id;

    IF v_prod_json IS NULL THEN
      RAISE EXCEPTION 'Resolved product does not exist.';
    END IF;

    IF v_prod_biz IS DISTINCT FROM v_session.business_id THEN
      RAISE EXCEPTION 'Access denied: resolved product belongs to another business.';
    END IF;

    IF COALESCE((v_prod_json->>'is_active')::BOOLEAN, TRUE) = FALSE THEN
      RAISE EXCEPTION 'Resolved product is inactive.';
    END IF;

    v_prod_branch := CASE
      WHEN COALESCE(v_prod_json->>'branch_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      THEN (v_prod_json->>'branch_id')::UUID
      ELSE NULL
    END;

    IF v_prod_branch IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.branches b
      WHERE b.id = v_prod_branch AND b.business_id = v_session.business_id
    ) THEN
      RAISE EXCEPTION 'Access denied: resolved product branch does not belong to this business.';
    END IF;

    IF v_session.branch_id IS NOT NULL
       AND v_prod_branch IS NOT NULL
       AND v_prod_branch IS DISTINCT FROM v_session.branch_id THEN
      RAISE EXCEPTION 'Access denied: resolved product belongs to another branch.';
    END IF;

    IF p_resolved_variant_id IS NOT NULL THEN
      IF to_regclass('public.product_variants') IS NULL THEN
        RAISE EXCEPTION 'Product variants table is unavailable to validate resolved variant ID.';
      END IF;

      EXECUTE 'SELECT pv.product_id, to_jsonb(pv) FROM public.product_variants pv WHERE pv.id = $1'
        INTO v_var_prod, v_var_json
        USING p_resolved_variant_id;

      IF v_var_json IS NULL THEN
        RAISE EXCEPTION 'Resolved product variant does not exist.';
      END IF;

      IF v_var_prod IS DISTINCT FROM p_resolved_product_id THEN
        RAISE EXCEPTION 'Resolved variant does not belong to the specified product.';
      END IF;

      v_var_biz := CASE
        WHEN COALESCE(v_var_json->>'business_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (v_var_json->>'business_id')::UUID
        ELSE v_prod_biz
      END;

      IF v_var_biz IS DISTINCT FROM v_session.business_id THEN
        RAISE EXCEPTION 'Access denied: resolved product variant belongs to another business.';
      END IF;

      IF COALESCE((v_var_json->>'is_active')::BOOLEAN, TRUE) = FALSE
         OR LOWER(COALESCE(v_var_json->>'status', 'active')) IN ('inactive', 'disabled', 'archived') THEN
        RAISE EXCEPTION 'Resolved product variant is inactive.';
      END IF;

      v_var_branch := CASE
        WHEN COALESCE(v_var_json->>'branch_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (v_var_json->>'branch_id')::UUID
        ELSE NULL
      END;

      IF v_var_branch IS NOT NULL AND (
        (v_session.branch_id IS NOT NULL AND v_var_branch IS DISTINCT FROM v_session.branch_id)
        OR (v_prod_branch IS NOT NULL AND v_var_branch IS DISTINCT FROM v_prod_branch)
        OR NOT EXISTS (
          SELECT 1 FROM public.branches b
          WHERE b.id = v_var_branch AND b.business_id = v_session.business_id
        )
      ) THEN
        RAISE EXCEPTION 'Access denied: resolved product variant belongs to another branch.';
      END IF;
    END IF;
  END IF;

  INSERT INTO public.pos_scanner_events (
    pairing_session_id,
    business_id,
    branch_id,
    event_id,
    sender_user_id,
    scanned_code,
    resolved_product_id,
    resolved_variant_id,
    status
  ) VALUES (
    v_session.id,
    v_session.business_id,
    v_session.branch_id,
    v_clean_event_id,
    v_uid,
    v_clean_code,
    p_resolved_product_id,
    p_resolved_variant_id,
    'pending'
  )
  ON CONFLICT (pairing_session_id, event_id) DO NOTHING
  RETURNING * INTO v_event;

  IF v_event.id IS NULL THEN
    v_dedup := TRUE;
    SELECT * INTO v_event
    FROM public.pos_scanner_events
    WHERE pairing_session_id = v_session.id
      AND business_id = v_session.business_id
      AND event_id = v_clean_event_id;
  END IF;

  UPDATE public.pos_scanner_pairing_sessions
  SET last_heartbeat_at = NOW(),
      last_activity_at = NOW(),
      updated_at = NOW()
  WHERE id = v_session.id;

  RETURN jsonb_build_object(
    'event', to_jsonb(v_event),
    'deduplicated', v_dedup
  );
END;
$$;

REVOKE ALL ON FUNCTION public.publish_pos_scan_event(UUID, TEXT, TEXT, UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.publish_pos_scan_event(UUID, TEXT, TEXT, UUID, UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.publish_pos_scan_event(UUID, TEXT, TEXT, UUID, UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.acknowledge_pos_scan_event(
  p_pairing_session_id UUID,
  p_event_id TEXT,
  p_status TEXT,
  p_product_name TEXT DEFAULT NULL,
  p_variant_label TEXT DEFAULT NULL,
  p_quantity_in_cart NUMERIC DEFAULT NULL,
  p_message TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session public.pos_scanner_pairing_sessions;
  v_event public.pos_scanner_events;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF p_pairing_session_id IS NULL OR NULLIF(BTRIM(p_event_id), '') IS NULL THEN
    RAISE EXCEPTION 'Pairing session ID and event ID are required.';
  END IF;

  IF p_status NOT IN ('acknowledged', 'rejected') THEN
    RAISE EXCEPTION 'Invalid acknowledgement status.';
  END IF;

  SELECT * INTO v_session
  FROM public.pos_scanner_pairing_sessions
  WHERE id = p_pairing_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pairing session not found.';
  END IF;

  PERFORM public._assert_pos_pairing_caller_access(v_session.business_id, 'pos_new_sale', 'create', TRUE);

  IF v_session.pc_user_id IS DISTINCT FROM v_uid AND NOT public.is_business_owner_or_admin(v_session.business_id) THEN
    RAISE EXCEPTION 'Access denied: only the paired PC POS operator can acknowledge events.';
  END IF;

  IF NOT public.is_caller_authorized_for_branch(v_session.business_id, v_session.branch_id) THEN
    RAISE EXCEPTION 'Access denied: your branch authorization for (%) has been revoked.', v_session.branch_name;
  END IF;

  IF NOT public._is_user_active_authorized_for_pos_branch(v_session.business_id, v_session.pc_user_id, v_session.branch_id, 'create') THEN
    RAISE EXCEPTION 'Access denied: the paired PC POS account or branch authorization has been revoked.';
  END IF;

  IF v_session.phone_user_id IS NOT NULL
     AND NOT public._is_user_active_authorized_for_pos_branch(v_session.business_id, v_session.phone_user_id, v_session.branch_id, 'create') THEN
    RAISE EXCEPTION 'Access denied: the paired mobile scanner account or branch authorization has been revoked.';
  END IF;

  IF v_session.status <> 'connected' THEN
    RAISE EXCEPTION 'Pairing session is no longer connected (status: %).', v_session.status;
  END IF;

  IF v_session.session_expires_at < NOW() THEN
    UPDATE public.pos_scanner_pairing_sessions
    SET status = 'expired',
        revoked_reason = 'session_expired',
        updated_at = NOW()
    WHERE id = v_session.id;
    RAISE EXCEPTION 'Pairing session expired. Please reconnect.';
  END IF;

  UPDATE public.pos_scanner_events
  SET status = p_status,
      ack_product_name = p_product_name,
      ack_variant_label = p_variant_label,
      ack_quantity_in_cart = p_quantity_in_cart,
      ack_message = p_message,
      ack_by_user_id = v_uid,
      ack_at = NOW()
  WHERE pairing_session_id = v_session.id
    AND business_id = v_session.business_id
    AND event_id = p_event_id
  RETURNING * INTO v_event;

  UPDATE public.pos_scanner_pairing_sessions
  SET last_heartbeat_at = NOW(),
      last_activity_at = NOW(),
      updated_at = NOW()
  WHERE id = v_session.id;

  RETURN jsonb_build_object('event', CASE WHEN v_event.id IS NOT NULL THEN to_jsonb(v_event) ELSE NULL END);
END;
$$;

REVOKE ALL ON FUNCTION public.acknowledge_pos_scan_event(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.acknowledge_pos_scan_event(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION public.acknowledge_pos_scan_event(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT) TO authenticated;

CREATE OR REPLACE FUNCTION public.heartbeat_pos_pairing_session(
  p_pairing_session_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session public.pos_scanner_pairing_sessions;
  v_biz_name TEXT := '';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF p_pairing_session_id IS NULL THEN
    RAISE EXCEPTION 'Pairing session ID is required.';
  END IF;

  SELECT * INTO v_session
  FROM public.pos_scanner_pairing_sessions
  WHERE id = p_pairing_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pairing session not found.';
  END IF;

  PERFORM public._assert_pos_pairing_caller_access(v_session.business_id, 'pos_new_sale', 'create', TRUE);

  IF v_session.pc_user_id IS DISTINCT FROM v_uid
     AND v_session.phone_user_id IS DISTINCT FROM v_uid
     AND NOT public.is_business_owner_or_admin(v_session.business_id) THEN
    RAISE EXCEPTION 'Access denied.';
  END IF;

  IF NOT public.is_caller_authorized_for_branch(v_session.business_id, v_session.branch_id) THEN
    RAISE EXCEPTION 'Access denied: your branch authorization for (%) has been revoked.', v_session.branch_name;
  END IF;

  IF NOT public._is_user_active_authorized_for_pos_branch(v_session.business_id, v_session.pc_user_id, v_session.branch_id, 'create') THEN
    RAISE EXCEPTION 'Access denied: the paired PC POS account or branch authorization has been revoked.';
  END IF;

  IF v_session.phone_user_id IS NOT NULL
     AND NOT public._is_user_active_authorized_for_pos_branch(v_session.business_id, v_session.phone_user_id, v_session.branch_id, 'create') THEN
    RAISE EXCEPTION 'Access denied: the paired mobile scanner account or branch authorization has been revoked.';
  END IF;

  IF v_session.status = 'waiting' AND v_session.qr_expires_at < NOW() THEN
    UPDATE public.pos_scanner_pairing_sessions
    SET status = 'expired',
        revoked_reason = 'qr_expired',
        updated_at = NOW()
    WHERE id = v_session.id
    RETURNING * INTO v_session;
  ELSIF v_session.status = 'connected' AND v_session.session_expires_at < NOW() THEN
    UPDATE public.pos_scanner_pairing_sessions
    SET status = 'expired',
        revoked_reason = 'session_expired',
        updated_at = NOW()
    WHERE id = v_session.id
    RETURNING * INTO v_session;
  ELSIF v_session.status IN ('waiting', 'connected') THEN
    UPDATE public.pos_scanner_pairing_sessions
    SET last_heartbeat_at = NOW(),
        session_expires_at = CASE
          WHEN status = 'connected' THEN GREATEST(session_expires_at, NOW() + INTERVAL '2 hours')
          ELSE session_expires_at
        END,
        expires_at = CASE
          WHEN status = 'connected' THEN GREATEST(session_expires_at, NOW() + INTERVAL '2 hours')
          ELSE qr_expires_at
        END,
        updated_at = NOW()
    WHERE id = v_session.id
    RETURNING * INTO v_session;
  END IF;

  SELECT name INTO v_biz_name FROM public.businesses WHERE id = v_session.business_id;
  RETURN jsonb_build_object('session', public._serialize_pos_pairing_session(v_session, v_biz_name));
END;
$$;

REVOKE ALL ON FUNCTION public.heartbeat_pos_pairing_session(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.heartbeat_pos_pairing_session(UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.heartbeat_pos_pairing_session(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.disconnect_pos_pairing_session(
  p_pairing_session_id UUID,
  p_reason TEXT DEFAULT 'user_disconnected'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session public.pos_scanner_pairing_sessions;
  v_next_status TEXT;
  v_biz_name TEXT := '';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF p_pairing_session_id IS NULL THEN
    RETURN jsonb_build_object('session', NULL);
  END IF;

  SELECT * INTO v_session
  FROM public.pos_scanner_pairing_sessions
  WHERE id = p_pairing_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('session', NULL);
  END IF;

  PERFORM public._assert_pos_pairing_caller_access(v_session.business_id, 'pos_new_sale', 'create', TRUE);

  IF v_session.pc_user_id IS DISTINCT FROM v_uid
     AND v_session.phone_user_id IS DISTINCT FROM v_uid
     AND NOT public.is_business_owner_or_admin(v_session.business_id) THEN
    RAISE EXCEPTION 'Access denied.';
  END IF;

  IF NOT public.is_caller_authorized_for_branch(v_session.business_id, v_session.branch_id) THEN
    RAISE EXCEPTION 'Access denied: your branch authorization for (%) has been revoked.', v_session.branch_name;
  END IF;

  IF NOT public._is_user_active_authorized_for_pos_branch(v_session.business_id, v_session.pc_user_id, v_session.branch_id, 'create') THEN
    RAISE EXCEPTION 'Access denied: the paired PC POS account or branch authorization has been revoked.';
  END IF;

  IF v_session.phone_user_id IS NOT NULL
     AND NOT public._is_user_active_authorized_for_pos_branch(v_session.business_id, v_session.phone_user_id, v_session.branch_id, 'create') THEN
    RAISE EXCEPTION 'Access denied: the paired mobile scanner account or branch authorization has been revoked.';
  END IF;

  v_next_status := CASE
    WHEN p_reason IN ('qr_expired', 'session_expired', 'expired') THEN 'expired'
    WHEN p_reason IN ('branch_changed', 'pos_closed', 'cancelled', 'revoked') THEN 'revoked'
    ELSE 'disconnected'
  END;

  IF v_session.status IN ('waiting', 'connected') THEN
    UPDATE public.pos_scanner_pairing_sessions
    SET status = v_next_status,
        revoked_reason = COALESCE(NULLIF(BTRIM(p_reason), ''), 'user_disconnected'),
        updated_at = NOW()
    WHERE id = v_session.id
    RETURNING * INTO v_session;
  END IF;

  SELECT name INTO v_biz_name FROM public.businesses WHERE id = v_session.business_id;
  RETURN jsonb_build_object('session', public._serialize_pos_pairing_session(v_session, v_biz_name));
END;
$$;

REVOKE ALL ON FUNCTION public.disconnect_pos_pairing_session(UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.disconnect_pos_pairing_session(UUID, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION public.disconnect_pos_pairing_session(UUID, TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. Supporting & Duplicate-Safe Unique Indexes (After RLS Is Secured)
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_pos_pairing_biz_status
  ON public.pos_scanner_pairing_sessions(business_id, status, expires_at DESC);

CREATE INDEX IF NOT EXISTS idx_pos_pairing_pc_user
  ON public.pos_scanner_pairing_sessions(pc_user_id, pos_session_id, status);

CREATE INDEX IF NOT EXISTS idx_pos_pairing_phone_user
  ON public.pos_scanner_pairing_sessions(phone_user_id, status);

CREATE INDEX IF NOT EXISTS idx_pos_scanner_events_session_created
  ON public.pos_scanner_events(pairing_session_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pos_scanner_events_biz_status
  ON public.pos_scanner_events(business_id, status, created_at DESC);

DO $$
DECLARE
  v_dup_tokens INTEGER := 0;
  v_dup_events INTEGER := 0;
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'pos_scanner_pairing_sessions'
      AND indexdef ILIKE '%UNIQUE%'
      AND indexdef ~* '\(pairing_token_hash\)'
  ) THEN
    SELECT COUNT(*)
      INTO v_dup_tokens
    FROM (
      SELECT pairing_token_hash
      FROM public.pos_scanner_pairing_sessions
      WHERE pairing_token_hash IS NOT NULL
      GROUP BY pairing_token_hash
      HAVING COUNT(*) > 1
    ) d;

    IF v_dup_tokens > 0 THEN
      RAISE WARNING 'Skipped ux_pos_pairing_token_hash_partial: found % duplicate pairing_token_hash groups. Clean up manually without deleting audit history.', v_dup_tokens;
    ELSE
      CREATE UNIQUE INDEX ux_pos_pairing_token_hash_partial
        ON public.pos_scanner_pairing_sessions(pairing_token_hash)
        WHERE pairing_token_hash IS NOT NULL;
    END IF;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_indexes
    WHERE schemaname = 'public'
      AND tablename = 'pos_scanner_events'
      AND indexdef ILIKE '%UNIQUE%'
      AND indexdef ~* '\(pairing_session_id,\s*event_id\)'
  ) THEN
    SELECT COUNT(*)
      INTO v_dup_events
    FROM (
      SELECT pairing_session_id, event_id
      FROM public.pos_scanner_events
      GROUP BY pairing_session_id, event_id
      HAVING COUNT(*) > 1
    ) d;

    IF v_dup_events > 0 THEN
      RAISE WARNING 'Skipped ux_pos_scanner_events_session_event_full: found % duplicate (pairing_session_id, event_id) groups. Clean up manually without deleting audit history.', v_dup_events;
    ELSE
      CREATE UNIQUE INDEX ux_pos_scanner_events_session_event_full
        ON public.pos_scanner_events(pairing_session_id, event_id);
    END IF;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 7. Realtime Publication & PostgREST Schema Cache Reload
-- ----------------------------------------------------------------------------
ALTER TABLE public.pos_scanner_pairing_sessions REPLICA IDENTITY FULL;
ALTER TABLE public.pos_scanner_events REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'pos_scanner_pairing_sessions'
      ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.pos_scanner_pairing_sessions;
      END IF;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;

    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'pos_scanner_events'
      ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.pos_scanner_events;
      END IF;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
