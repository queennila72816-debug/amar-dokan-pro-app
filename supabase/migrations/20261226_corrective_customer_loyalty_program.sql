-- =============================================================================
-- PROTIVA – Customer Loyalty Program: CORRECTIVE SECURITY & ACCOUNTING MIGRATION
-- File: supabase/migrations/20261226_corrective_customer_loyalty_program.sql
--
-- FOLLOWS (does NOT overwrite): supabase/migrations/20261225_customer_loyalty_program.sql
-- AUDIT STATUS: Prepared for manual review. NOT executed against live Supabase.
--
-- STRICT SAFETY GUARANTEES:
--   1. ZERO destructive statements: No DROP TABLE, DROP POLICY, DROP TRIGGER,
--      DELETE FROM, or TRUNCATE.
--   2. Additive & idempotent: safe to re-run without resetting balances or data.
--   3. TRULY APPEND-ONLY LEDGER:
--      - Historical loyalty_transactions rows are NEVER modified or deleted.
--      - Separate append-only loyalty_point_allocations table records every
--        FIFO redemption, expiry, and return/void reversal consumption against
--        its exact source earn/bonus batch.
--      - BEFORE UPDATE/DELETE immutability triggers block mutation of ledger
--        and allocation rows even by elevated callers.
--   4. STRICT MULTI-BUSINESS & MULTI-BRANCH AUTHORIZATION:
--      - loyalty_can_access_branch() verifies branch ownership & active status,
--        rejects NULL branch_id as implicit all-branch access for non-owners,
--        enforces staff_branch_access can_view/can_manage & soft-revocation.
--      - Ownership triggers validate customer, branch, sale, return, reward,
--        and free_product against business_id / branch_id / customer_id.
--   5. CONCURRENCY & IDEMPOTENCY:
--      - Locks loyalty_customer_profiles FOR UPDATE BEFORE reference_key lookup
--        and verifies reference_key matches customer_id, scope_key, and tx type.
--      - Unique partial indexes block duplicate payment awards and duplicate
--        return reversals even under different reference keys.
--   6. SERVER-SIDE VALIDATION:
--      - Enforces enabled, min/max points, max %, invoice total, balance,
--        point-to-currency conversion, and reward usage limits inside Postgres.
--      - Never trusts frontend-supplied discount amounts.
--   7. EXPLICIT REVERSAL SHORTFALL POLICY:
--      - Configurable loyalty_settings.reversal_shortfall_policy:
--        'record_debt' (default: tracks unrecovered redeemed points in
--        loyalty_customer_profiles.point_debt without negative balance)
--        or 'cap_at_available' (records unrecoveredShortfall in snapshot).
--   8. OWNER-ONLY SETTINGS INITIALIZATION:
--      - Non-owners calling loyalty_get_or_init_settings receive read-only
--        defaults in memory without inserting rows.
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- -----------------------------------------------------------------------------
-- 1. Pre-Flight Dependency Verification
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  v_missing TEXT[];
BEGIN
  SELECT ARRAY_AGG(req.item ORDER BY req.item)
    INTO v_missing
  FROM (
    SELECT 'table:public.' || t AS item
    FROM unnest(ARRAY[
      'businesses', 'branches', 'business_users', 'employees',
      'customers', 'sales', 'sale_returns', 'products',
      'loyalty_settings', 'loyalty_customer_profiles',
      'loyalty_transactions', 'loyalty_rewards', 'loyalty_reward_redemptions'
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
    RAISE EXCEPTION 'Corrective loyalty migration prerequisites missing: %', array_to_string(v_missing, ', ');
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 2. Additive Accounting & Shortfall Policy Columns
-- -----------------------------------------------------------------------------
ALTER TABLE public.loyalty_settings
  ADD COLUMN IF NOT EXISTS reversal_shortfall_policy TEXT NOT NULL DEFAULT 'record_debt';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'loyalty_settings_reversal_shortfall_policy_chk'
      AND conrelid = 'public.loyalty_settings'::regclass
  ) THEN
    ALTER TABLE public.loyalty_settings
      ADD CONSTRAINT loyalty_settings_reversal_shortfall_policy_chk
      CHECK (reversal_shortfall_policy IN ('record_debt', 'cap_at_available'));
  END IF;
END $$;

ALTER TABLE public.loyalty_customer_profiles
  ADD COLUMN IF NOT EXISTS lifetime_reversed NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS point_debt NUMERIC(14,2) NOT NULL DEFAULT 0;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'loyalty_profiles_point_debt_nonneg_chk'
      AND conrelid = 'public.loyalty_customer_profiles'::regclass
  ) THEN
    ALTER TABLE public.loyalty_customer_profiles
      ADD CONSTRAINT loyalty_profiles_point_debt_nonneg_chk
      CHECK (point_debt >= 0);
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 3. Truly Append-Only Batch Allocation / Consumption Ledger
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.loyalty_point_allocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL,
  scope_key TEXT NOT NULL DEFAULT 'business_wide',
  source_tx_id UUID NOT NULL REFERENCES public.loyalty_transactions(id) ON DELETE RESTRICT,
  consumer_tx_id UUID NOT NULL REFERENCES public.loyalty_transactions(id) ON DELETE RESTRICT,
  allocation_type TEXT NOT NULL CHECK (
    allocation_type IN ('redeem', 'expiry', 'return_reversal', 'void_reversal', 'adjustment_debit')
  ),
  points_consumed NUMERIC(14,2) NOT NULL CHECK (points_consumed > 0),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (source_tx_id, consumer_tx_id, allocation_type)
);

CREATE INDEX IF NOT EXISTS idx_loyalty_alloc_source
  ON public.loyalty_point_allocations(business_id, source_tx_id);

CREATE INDEX IF NOT EXISTS idx_loyalty_alloc_consumer
  ON public.loyalty_point_allocations(business_id, consumer_tx_id);

CREATE INDEX IF NOT EXISTS idx_loyalty_alloc_biz_cust_scope
  ON public.loyalty_point_allocations(business_id, customer_id, scope_key, created_at DESC);

-- FIFO & expiry indexes without relying on mutable remaining_points / is_expired flags
CREATE INDEX IF NOT EXISTS idx_loyalty_tx_fifo_earn_batches
  ON public.loyalty_transactions(business_id, customer_id, scope_key, expiry_date ASC NULLS LAST, created_at ASC, id ASC)
  WHERE transaction_type IN ('earn', 'bonus') AND points > 0;

-- Prevent duplicate earn awards for the same sale + payment_id even with different reference_key
CREATE UNIQUE INDEX IF NOT EXISTS ux_loyalty_tx_earn_sale_payment
  ON public.loyalty_transactions(business_id, sale_id, payment_id)
  WHERE transaction_type = 'earn' AND sale_id IS NOT NULL AND payment_id IS NOT NULL AND payment_id <> '';

-- Prevent duplicate reversal for the same return_id even with different reference_key
CREATE UNIQUE INDEX IF NOT EXISTS ux_loyalty_tx_reversal_return
  ON public.loyalty_transactions(business_id, return_id)
  WHERE transaction_type IN ('return_reversal', 'void_reversal') AND return_id IS NOT NULL;

-- Prevent duplicate void reversal for the same sale_id
CREATE UNIQUE INDEX IF NOT EXISTS ux_loyalty_tx_void_sale
  ON public.loyalty_transactions(business_id, sale_id)
  WHERE transaction_type = 'void_reversal' AND sale_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 4. One-Time Non-Destructive Backfill of Allocations for Pre-Existing Data
--    If 20261225 already ran and recorded any legacy expiry rows before this
--    corrective migration, mirror those consumed points into loyalty_point_allocations
--    WITHOUT modifying any historical loyalty_transactions rows!
-- -----------------------------------------------------------------------------
INSERT INTO public.loyalty_point_allocations (
  business_id, customer_id, branch_id, scope_key,
  source_tx_id, consumer_tx_id, allocation_type, points_consumed, created_by, created_at
)
SELECT
  exp_tx.business_id,
  exp_tx.customer_id,
  exp_tx.branch_id,
  exp_tx.scope_key,
  (exp_tx.rule_snapshot->>'expiredBatchId')::UUID AS source_tx_id,
  exp_tx.id AS consumer_tx_id,
  'expiry' AS allocation_type,
  ABS(exp_tx.points) AS points_consumed,
  exp_tx.created_by,
  exp_tx.created_at
FROM public.loyalty_transactions exp_tx
WHERE exp_tx.transaction_type = 'expiry'
  AND exp_tx.points < 0
  AND NULLIF(exp_tx.rule_snapshot->>'expiredBatchId', '') IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM public.loyalty_transactions src
    WHERE src.id = (exp_tx.rule_snapshot->>'expiredBatchId')::UUID
      AND src.business_id = exp_tx.business_id
      AND src.customer_id = exp_tx.customer_id
  )
ON CONFLICT (source_tx_id, consumer_tx_id, allocation_type) DO NOTHING;

-- -----------------------------------------------------------------------------
-- 5. Strict Fail-Closed Branch Authorization (Replaces 20261225 version)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._loyalty_check_branch_access(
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
  IF v_uid IS NULL OR p_business_id IS NULL THEN
    RETURN FALSE;
  END IF;

  -- Business must exist and be active (schema-safe)
  SELECT to_jsonb(b) INTO v_biz_json
  FROM public.businesses b
  WHERE b.id = p_business_id;

  IF v_biz_json IS NULL THEN
    RETURN FALSE;
  END IF;

  IF NOT COALESCE((v_biz_json->>'is_active')::BOOLEAN, TRUE)
     OR LOWER(COALESCE(NULLIF(v_biz_json->>'status', ''), 'active')) IN ('inactive', 'suspended', 'blocked', 'expired') THEN
    RETURN FALSE;
  END IF;

  -- Any non-NULL branch MUST belong to p_business_id and be active (even for owners!)
  IF p_branch_id IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.branches br
      WHERE br.id = p_branch_id
        AND br.business_id = p_business_id
        AND COALESCE((to_jsonb(br)->>'is_active')::BOOLEAN, TRUE) = TRUE
    ) INTO v_branch_ok;

    IF NOT COALESCE(v_branch_ok, FALSE) THEN
      RETURN FALSE;
    END IF;
  END IF;

  IF public.is_business_owner_or_admin(p_business_id) THEN
    RETURN TRUE;
  END IF;

  IF NOT public.is_active_staff_member(p_business_id) THEN
    RETURN FALSE;
  END IF;

  -- Fail closed for non-owner staff on NULL branch_id (never implicit all-branch access)
  IF p_branch_id IS NULL THEN
    RETURN FALSE;
  END IF;

  -- Authoritative explicit branch assignments when rows exist in staff_branch_access
  IF to_regclass('public.staff_branch_access') IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1 FROM public.staff_branch_access sba
      WHERE sba.business_id = p_business_id
        AND sba.user_id = v_uid
    ) INTO v_has_sba_rows;

    IF COALESCE(v_has_sba_rows, FALSE) THEN
      SELECT EXISTS (
        SELECT 1 FROM public.staff_branch_access sba
        WHERE sba.business_id = p_business_id
          AND sba.user_id = v_uid
          AND sba.branch_id = p_branch_id
          AND COALESCE(sba.can_view, FALSE) = TRUE
          AND (NOT p_require_manage OR COALESCE(sba.can_manage, FALSE) = TRUE)
          AND COALESCE((to_jsonb(sba)->>'is_active')::BOOLEAN, TRUE) = TRUE
          AND LOWER(COALESCE(NULLIF(to_jsonb(sba)->>'status', ''), 'active')) = 'active'
          AND NULLIF(to_jsonb(sba)->>'revoked_at', '') IS NULL
      ) INTO v_has_sba_match;

      RETURN COALESCE(v_has_sba_match, FALSE);
    END IF;
  END IF;

  -- Legacy fallback ONLY when zero rows exist in staff_branch_access; NULL branch_id NEVER grants all-branch access
  SELECT e.branch_id INTO v_emp_branch_id
  FROM public.employees e
  WHERE e.business_id = p_business_id
    AND e.user_id = v_uid
    AND e.account_status = 'active'
  LIMIT 1;

  IF v_emp_branch_id IS NOT NULL THEN
    RETURN v_emp_branch_id = p_branch_id;
  END IF;

  SELECT bu.branch_id INTO v_bu_branch_id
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

REVOKE ALL ON FUNCTION public._loyalty_check_branch_access(UUID, UUID, BOOLEAN) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._loyalty_check_branch_access(UUID, UUID, BOOLEAN) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.loyalty_can_access_branch(
  p_business_id UUID,
  p_branch_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public._loyalty_check_branch_access(p_business_id, p_branch_id, FALSE);
$$;

REVOKE ALL ON FUNCTION public.loyalty_can_access_branch(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.loyalty_can_access_branch(UUID, UUID) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.loyalty_can_manage_branch(
  p_business_id UUID,
  p_branch_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public._loyalty_check_branch_access(p_business_id, p_branch_id, TRUE);
$$;

REVOKE ALL ON FUNCTION public.loyalty_can_manage_branch(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.loyalty_can_manage_branch(UUID, UUID) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 6. Immutability & Cross-Business/Branch Ownership Triggers
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loyalty_block_ledger_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'Append-only violation: % on % is strictly forbidden. Create a compensating ledger entry instead.',
    TG_OP, TG_TABLE_NAME;
END;
$$;

REVOKE ALL ON FUNCTION public.loyalty_block_ledger_mutation() FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.loyalty_validate_entity_ownership()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_sale_json JSONB;
  v_ret_json JSONB;
  v_src_tx RECORD;
  v_con_tx RECORD;
BEGIN
  IF TG_TABLE_NAME IN ('loyalty_customer_profiles', 'loyalty_transactions', 'loyalty_point_allocations', 'loyalty_reward_redemptions') THEN
    IF NEW.customer_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.customers c
      WHERE c.id = NEW.customer_id AND c.business_id = NEW.business_id
    ) THEN
      RAISE EXCEPTION 'Cross-business violation: customer % does not belong to business %.', NEW.customer_id, NEW.business_id;
    END IF;
  END IF;

  IF TG_TABLE_NAME IN ('loyalty_customer_profiles', 'loyalty_transactions', 'loyalty_point_allocations', 'loyalty_rewards', 'loyalty_reward_redemptions') THEN
    IF NEW.branch_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.branches b
      WHERE b.id = NEW.branch_id AND b.business_id = NEW.business_id
    ) THEN
      RAISE EXCEPTION 'Cross-business violation: branch % does not belong to business %.', NEW.branch_id, NEW.business_id;
    END IF;
  END IF;

  IF TG_TABLE_NAME IN ('loyalty_transactions', 'loyalty_reward_redemptions') THEN
    IF NEW.sale_id IS NOT NULL THEN
      SELECT to_jsonb(s) INTO v_sale_json
      FROM public.sales s
      WHERE s.id = NEW.sale_id AND s.business_id = NEW.business_id;

      IF v_sale_json IS NULL THEN
        RAISE EXCEPTION 'Cross-business violation: sale % does not belong to business %.', NEW.sale_id, NEW.business_id;
      END IF;
      IF NEW.customer_id IS NOT NULL AND NULLIF(v_sale_json->>'customer_id', '') IS NOT NULL
         AND (v_sale_json->>'customer_id')::UUID <> NEW.customer_id THEN
        RAISE EXCEPTION 'Ownership violation: sale % belongs to a different customer.', NEW.sale_id;
      END IF;
      IF NEW.branch_id IS NOT NULL AND NULLIF(v_sale_json->>'branch_id', '') IS NOT NULL
         AND (v_sale_json->>'branch_id')::UUID <> NEW.branch_id THEN
        RAISE EXCEPTION 'Ownership violation: sale % belongs to a different branch.', NEW.sale_id;
      END IF;
    END IF;
  END IF;

  IF TG_TABLE_NAME = 'loyalty_transactions' AND NEW.return_id IS NOT NULL THEN
    SELECT to_jsonb(r) INTO v_ret_json
    FROM public.sale_returns r
    WHERE r.id = NEW.return_id AND r.business_id = NEW.business_id;

    IF v_ret_json IS NULL THEN
      RAISE EXCEPTION 'Cross-business violation: return % does not belong to business %.', NEW.return_id, NEW.business_id;
    END IF;
    IF NEW.sale_id IS NOT NULL AND (v_ret_json->>'sale_id')::UUID <> NEW.sale_id THEN
      RAISE EXCEPTION 'Ownership violation: return % does not belong to sale %.', NEW.return_id, NEW.sale_id;
    END IF;
    IF NEW.customer_id IS NOT NULL AND NULLIF(v_ret_json->>'customer_id', '') IS NOT NULL
       AND (v_ret_json->>'customer_id')::UUID <> NEW.customer_id THEN
      RAISE EXCEPTION 'Ownership violation: return % belongs to a different customer.', NEW.return_id;
    END IF;
  END IF;

  IF TG_TABLE_NAME = 'loyalty_rewards' AND NEW.free_product_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.products p
      WHERE p.id = NEW.free_product_id AND p.business_id = NEW.business_id
    ) THEN
      RAISE EXCEPTION 'Cross-business violation: free_product_id % does not belong to business %.', NEW.free_product_id, NEW.business_id;
    END IF;
  END IF;

  IF TG_TABLE_NAME = 'loyalty_reward_redemptions' THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.loyalty_rewards rw
      WHERE rw.id = NEW.reward_id AND rw.business_id = NEW.business_id
    ) THEN
      RAISE EXCEPTION 'Cross-business violation: reward % does not belong to business %.', NEW.reward_id, NEW.business_id;
    END IF;
  END IF;

  IF TG_TABLE_NAME = 'loyalty_point_allocations' THEN
    SELECT * INTO v_src_tx FROM public.loyalty_transactions WHERE id = NEW.source_tx_id;
    SELECT * INTO v_con_tx FROM public.loyalty_transactions WHERE id = NEW.consumer_tx_id;
    IF v_src_tx.id IS NULL OR v_con_tx.id IS NULL THEN
      RAISE EXCEPTION 'Allocation references missing transaction.';
    END IF;
    IF v_src_tx.business_id <> NEW.business_id OR v_con_tx.business_id <> NEW.business_id
       OR v_src_tx.customer_id <> NEW.customer_id OR v_con_tx.customer_id <> NEW.customer_id
       OR v_src_tx.scope_key <> NEW.scope_key OR v_con_tx.scope_key <> NEW.scope_key THEN
      RAISE EXCEPTION 'Allocation scope/customer/business mismatch between source and consumer transactions.';
    END IF;
    IF v_src_tx.transaction_type NOT IN ('earn', 'bonus') OR v_src_tx.points <= 0 THEN
      RAISE EXCEPTION 'Allocation source transaction must be a positive earn or bonus batch.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.loyalty_validate_entity_ownership() FROM PUBLIC;

-- Attach immutability and ownership triggers idempotently
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_loyalty_tx_immutable' AND tgrelid = 'public.loyalty_transactions'::regclass AND NOT tgisinternal) THEN
    CREATE TRIGGER trg_loyalty_tx_immutable BEFORE UPDATE OR DELETE ON public.loyalty_transactions
      FOR EACH ROW EXECUTE FUNCTION public.loyalty_block_ledger_mutation();
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_loyalty_alloc_immutable' AND tgrelid = 'public.loyalty_point_allocations'::regclass AND NOT tgisinternal) THEN
    CREATE TRIGGER trg_loyalty_alloc_immutable BEFORE UPDATE OR DELETE ON public.loyalty_point_allocations
      FOR EACH ROW EXECUTE FUNCTION public.loyalty_block_ledger_mutation();
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_loyalty_profiles_ownership' AND tgrelid = 'public.loyalty_customer_profiles'::regclass AND NOT tgisinternal) THEN
    CREATE TRIGGER trg_loyalty_profiles_ownership BEFORE INSERT OR UPDATE ON public.loyalty_customer_profiles
      FOR EACH ROW EXECUTE FUNCTION public.loyalty_validate_entity_ownership();
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_loyalty_tx_ownership' AND tgrelid = 'public.loyalty_transactions'::regclass AND NOT tgisinternal) THEN
    CREATE TRIGGER trg_loyalty_tx_ownership BEFORE INSERT ON public.loyalty_transactions
      FOR EACH ROW EXECUTE FUNCTION public.loyalty_validate_entity_ownership();
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_loyalty_alloc_ownership' AND tgrelid = 'public.loyalty_point_allocations'::regclass AND NOT tgisinternal) THEN
    CREATE TRIGGER trg_loyalty_alloc_ownership BEFORE INSERT ON public.loyalty_point_allocations
      FOR EACH ROW EXECUTE FUNCTION public.loyalty_validate_entity_ownership();
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_loyalty_rewards_ownership' AND tgrelid = 'public.loyalty_rewards'::regclass AND NOT tgisinternal) THEN
    CREATE TRIGGER trg_loyalty_rewards_ownership BEFORE INSERT OR UPDATE ON public.loyalty_rewards
      FOR EACH ROW EXECUTE FUNCTION public.loyalty_validate_entity_ownership();
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_loyalty_redemptions_ownership' AND tgrelid = 'public.loyalty_reward_redemptions'::regclass AND NOT tgisinternal) THEN
    CREATE TRIGGER trg_loyalty_redemptions_ownership BEFORE INSERT ON public.loyalty_reward_redemptions
      FOR EACH ROW EXECUTE FUNCTION public.loyalty_validate_entity_ownership();
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 7. Hardened RLS + AS RESTRICTIVE Guards (Prevents Permissive Policy Bypass)
-- -----------------------------------------------------------------------------
ALTER TABLE public.loyalty_point_allocations ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  -- Allocations ledger: SELECT scoped by business + branch; NO direct client writes
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_point_allocations' AND policyname = 'loyalty_alloc_select') THEN
    CREATE POLICY loyalty_alloc_select ON public.loyalty_point_allocations
      FOR SELECT TO authenticated
      USING (public.loyalty_can_access_branch(business_id, branch_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_point_allocations' AND policyname = 'loyalty_alloc_deny_insert') THEN
    CREATE POLICY loyalty_alloc_deny_insert ON public.loyalty_point_allocations AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (FALSE);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_point_allocations' AND policyname = 'loyalty_alloc_deny_update') THEN
    CREATE POLICY loyalty_alloc_deny_update ON public.loyalty_point_allocations AS RESTRICTIVE FOR UPDATE TO authenticated USING (FALSE) WITH CHECK (FALSE);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_point_allocations' AND policyname = 'loyalty_alloc_deny_delete') THEN
    CREATE POLICY loyalty_alloc_deny_delete ON public.loyalty_point_allocations AS RESTRICTIVE FOR DELETE TO authenticated USING (FALSE);
  END IF;

  -- Restrictive write/delete guards on loyalty_transactions (immutable append-only via RPC only)
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_transactions' AND policyname = 'loyalty_tx_restrict_select') THEN
    CREATE POLICY loyalty_tx_restrict_select ON public.loyalty_transactions AS RESTRICTIVE FOR SELECT TO authenticated
      USING (public.loyalty_can_access_branch(business_id, branch_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_transactions' AND policyname = 'loyalty_tx_deny_insert') THEN
    CREATE POLICY loyalty_tx_deny_insert ON public.loyalty_transactions AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (FALSE);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_transactions' AND policyname = 'loyalty_tx_deny_update') THEN
    CREATE POLICY loyalty_tx_deny_update ON public.loyalty_transactions AS RESTRICTIVE FOR UPDATE TO authenticated USING (FALSE) WITH CHECK (FALSE);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_transactions' AND policyname = 'loyalty_tx_deny_delete') THEN
    CREATE POLICY loyalty_tx_deny_delete ON public.loyalty_transactions AS RESTRICTIVE FOR DELETE TO authenticated USING (FALSE);
  END IF;

  -- Restrictive guards on loyalty_customer_profiles
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_customer_profiles' AND policyname = 'loyalty_profiles_restrict_select') THEN
    CREATE POLICY loyalty_profiles_restrict_select ON public.loyalty_customer_profiles AS RESTRICTIVE FOR SELECT TO authenticated
      USING (public.loyalty_can_access_branch(business_id, branch_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_customer_profiles' AND policyname = 'loyalty_profiles_deny_write') THEN
    CREATE POLICY loyalty_profiles_deny_write ON public.loyalty_customer_profiles AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (FALSE);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_customer_profiles' AND policyname = 'loyalty_profiles_deny_update') THEN
    CREATE POLICY loyalty_profiles_deny_update ON public.loyalty_customer_profiles AS RESTRICTIVE FOR UPDATE TO authenticated USING (FALSE) WITH CHECK (FALSE);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_customer_profiles' AND policyname = 'loyalty_profiles_deny_delete') THEN
    CREATE POLICY loyalty_profiles_deny_delete ON public.loyalty_customer_profiles AS RESTRICTIVE FOR DELETE TO authenticated USING (FALSE);
  END IF;

  -- Restrictive guards on loyalty_settings (Owner/Admin ONLY may write; zero deletes)
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_settings' AND policyname = 'loyalty_settings_restrict_insert') THEN
    CREATE POLICY loyalty_settings_restrict_insert ON public.loyalty_settings AS RESTRICTIVE FOR INSERT TO authenticated
      WITH CHECK (public.is_business_owner_or_admin(business_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_settings' AND policyname = 'loyalty_settings_restrict_update') THEN
    CREATE POLICY loyalty_settings_restrict_update ON public.loyalty_settings AS RESTRICTIVE FOR UPDATE TO authenticated
      USING (public.is_business_owner_or_admin(business_id))
      WITH CHECK (public.is_business_owner_or_admin(business_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_settings' AND policyname = 'loyalty_settings_deny_delete') THEN
    CREATE POLICY loyalty_settings_deny_delete ON public.loyalty_settings AS RESTRICTIVE FOR DELETE TO authenticated
      USING (FALSE);
  END IF;

  -- Restrictive guards on loyalty_rewards (Owner/Admin ONLY may write; zero deletes)
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_rewards' AND policyname = 'loyalty_rewards_restrict_insert') THEN
    CREATE POLICY loyalty_rewards_restrict_insert ON public.loyalty_rewards AS RESTRICTIVE FOR INSERT TO authenticated
      WITH CHECK (public.is_business_owner_or_admin(business_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_rewards' AND policyname = 'loyalty_rewards_restrict_update') THEN
    CREATE POLICY loyalty_rewards_restrict_update ON public.loyalty_rewards AS RESTRICTIVE FOR UPDATE TO authenticated
      USING (public.is_business_owner_or_admin(business_id))
      WITH CHECK (public.is_business_owner_or_admin(business_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_rewards' AND policyname = 'loyalty_rewards_deny_delete') THEN
    CREATE POLICY loyalty_rewards_deny_delete ON public.loyalty_rewards AS RESTRICTIVE FOR DELETE TO authenticated
      USING (FALSE);
  END IF;

  -- Restrictive guards on loyalty_reward_redemptions (append-only via RPC)
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_reward_redemptions' AND policyname = 'loyalty_redemptions_deny_insert') THEN
    CREATE POLICY loyalty_redemptions_deny_insert ON public.loyalty_reward_redemptions AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK (FALSE);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_reward_redemptions' AND policyname = 'loyalty_redemptions_deny_update') THEN
    CREATE POLICY loyalty_redemptions_deny_update ON public.loyalty_reward_redemptions AS RESTRICTIVE FOR UPDATE TO authenticated USING (FALSE) WITH CHECK (FALSE);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_reward_redemptions' AND policyname = 'loyalty_redemptions_deny_delete') THEN
    CREATE POLICY loyalty_redemptions_deny_delete ON public.loyalty_reward_redemptions AS RESTRICTIVE FOR DELETE TO authenticated USING (FALSE);
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 8. Owner-Safe Settings Read/Init RPC (Non-Owners NEVER Insert Settings Rows)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loyalty_get_or_init_settings(p_business_id UUID)
RETURNS public.loyalty_settings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.loyalty_settings;
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_is_owner BOOLEAN := FALSE;
BEGIN
  IF p_business_id IS NULL THEN
    RAISE EXCEPTION 'Missing business_id';
  END IF;

  IF v_jwt_role <> 'service_role' THEN
    IF NOT (public.is_business_owner_or_admin(p_business_id) OR public.is_active_staff_member(p_business_id)) THEN
      RAISE EXCEPTION 'Unauthorized business access';
    END IF;
    v_is_owner := public.is_business_owner_or_admin(p_business_id);
  ELSE
    v_is_owner := TRUE;
  END IF;

  SELECT * INTO v_row FROM public.loyalty_settings WHERE business_id = p_business_id;
  IF FOUND THEN
    RETURN v_row;
  END IF;

  IF v_is_owner THEN
    INSERT INTO public.loyalty_settings (business_id)
    VALUES (p_business_id)
    ON CONFLICT (business_id) DO NOTHING;
    SELECT * INTO v_row FROM public.loyalty_settings WHERE business_id = p_business_id;
    RETURN v_row;
  END IF;

  -- Non-owner staff receive read-only in-memory defaults without mutating DB
  v_row.business_id := p_business_id;
  v_row.enabled := TRUE;
  v_row.scope := 'business_wide';
  v_row.earn_spend_unit := 100;
  v_row.earn_points_per_unit := 1;
  v_row.remainder_mode := 'carry_forward';
  v_row.expiry_months := 12;
  v_row.point_redemption_value := 1;
  v_row.min_redemption_points := 10;
  v_row.max_redemption_points_per_invoice := NULL;
  v_row.max_redemption_percent_per_invoice := 50;
  v_row.partial_payment_rule := 'paid_only';
  v_row.reversal_shortfall_policy := 'record_debt';
  v_row.eligible_payment_methods := '["cash","bkash","nagad","card","bank","rocket","mixed"]'::jsonb;
  v_row.eligible_categories := '[]'::jsonb;
  v_row.expiry_notification_enabled := TRUE;
  v_row.expiry_notification_days := 30;
  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.loyalty_get_or_init_settings(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.loyalty_get_or_init_settings(UUID) TO authenticated, service_role;

-- Internal helper: compute exact unconsumed points on a single earn/bonus batch
CREATE OR REPLACE FUNCTION public._loyalty_batch_available_points(
  p_business_id UUID,
  p_batch_id UUID,
  p_batch_points NUMERIC
)
RETURNS NUMERIC
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT GREATEST(
    0,
    COALESCE(p_batch_points, 0) - COALESCE((
      SELECT SUM(a.points_consumed)
      FROM public.loyalty_point_allocations a
      WHERE a.business_id = p_business_id
        AND a.source_tx_id = p_batch_id
    ), 0)
  );
$$;

REVOKE ALL ON FUNCTION public._loyalty_batch_available_points(UUID, UUID, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public._loyalty_batch_available_points(UUID, UUID, NUMERIC) TO service_role;

-- -----------------------------------------------------------------------------
-- 9. Append-Only, Profile-Locked Points Expiry RPC (Safe vs Concurrent Redemption)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loyalty_expire_due_points(
  p_business_id UUID,
  p_customer_id UUID DEFAULT NULL,
  p_scope_key TEXT DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_profile RECORD;
  v_batch RECORD;
  v_unconsumed NUMERIC(14,2);
  v_running_balance NUMERIC(14,2);
  v_total_expired_for_profile NUMERIC(14,2);
  v_expiry_tx_id UUID;
  v_expired_count INTEGER := 0;
BEGIN
  IF v_jwt_role <> 'service_role' THEN
    IF NOT (public.is_business_owner_or_admin(p_business_id) OR public.is_active_staff_member(p_business_id)) THEN
      RAISE EXCEPTION 'Unauthorized business access';
    END IF;
  END IF;

  -- Lock target profiles in deterministic ID order BEFORE scanning batches (prevents deadlocks & expiry-vs-redeem races)
  FOR v_profile IN
    SELECT *
    FROM public.loyalty_customer_profiles
    WHERE business_id = p_business_id
      AND (p_customer_id IS NULL OR customer_id = p_customer_id)
      AND (p_scope_key IS NULL OR scope_key = p_scope_key)
    ORDER BY id ASC
    FOR UPDATE
  LOOP
    v_running_balance := COALESCE(v_profile.current_balance, 0);
    v_total_expired_for_profile := 0;

    FOR v_batch IN
      SELECT lt.*
      FROM public.loyalty_transactions lt
      WHERE lt.business_id = p_business_id
        AND lt.customer_id = v_profile.customer_id
        AND lt.scope_key = v_profile.scope_key
        AND lt.transaction_type IN ('earn', 'bonus')
        AND lt.points > 0
        AND lt.expiry_date IS NOT NULL
        AND lt.expiry_date <= NOW()
      ORDER BY lt.expiry_date ASC, lt.created_at ASC, lt.id ASC
    LOOP
      v_unconsumed := public._loyalty_batch_available_points(p_business_id, v_batch.id, v_batch.points);
      IF v_unconsumed <= 0 THEN
        CONTINUE;
      END IF;

      -- Skip if this batch already has an expiry ledger entry
      IF EXISTS (
        SELECT 1 FROM public.loyalty_transactions
        WHERE business_id = p_business_id
          AND reference_key = 'expiry:' || v_batch.id::text
      ) THEN
        CONTINUE;
      END IF;

      v_running_balance := GREATEST(0, v_running_balance - v_unconsumed);

      INSERT INTO public.loyalty_transactions (
        business_id, customer_id, branch_id, scope_key, transaction_type,
        points, remaining_points, eligible_amount, rule_snapshot,
        balance_after, reference_key, reason, created_by
      ) VALUES (
        p_business_id, v_batch.customer_id, v_batch.branch_id, v_batch.scope_key, 'expiry',
        -v_unconsumed, 0, 0,
        jsonb_build_object(
          'expiredBatchId', v_batch.id,
          'originalExpiryDate', v_batch.expiry_date,
          'originalPoints', v_batch.points,
          'expiredUnconsumedPoints', v_unconsumed
        ),
        v_running_balance,
        'expiry:' || v_batch.id::text,
        'Automatic expiry after validity period (append-only)',
        auth.uid()
      )
      RETURNING id INTO v_expiry_tx_id;

      -- Record exact consumption against source batch WITHOUT modifying the source earn row
      INSERT INTO public.loyalty_point_allocations (
        business_id, customer_id, branch_id, scope_key,
        source_tx_id, consumer_tx_id, allocation_type, points_consumed, created_by
      ) VALUES (
        p_business_id, v_batch.customer_id, v_batch.branch_id, v_batch.scope_key,
        v_batch.id, v_expiry_tx_id, 'expiry', v_unconsumed, auth.uid()
      );

      v_total_expired_for_profile := v_total_expired_for_profile + v_unconsumed;
      v_expired_count := v_expired_count + 1;
    END LOOP;

    IF v_total_expired_for_profile > 0 THEN
      UPDATE public.loyalty_customer_profiles
      SET current_balance = v_running_balance,
          lifetime_expired = COALESCE(lifetime_expired, 0) + v_total_expired_for_profile,
          updated_at = NOW()
      WHERE id = v_profile.id;
    END IF;
  END LOOP;

  RETURN v_expired_count;
END;
$$;

REVOKE ALL ON FUNCTION public.loyalty_expire_due_points(UUID, UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.loyalty_expire_due_points(UUID, UUID, TEXT) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 10. Race-Safe, Append-Only Earn Points RPC (Lock Profile FIRST!)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loyalty_earn_points(
  p_business_id UUID,
  p_customer_id UUID,
  p_branch_id UUID,
  p_sale_id UUID,
  p_payment_id TEXT,
  p_eligible_amount NUMERIC,
  p_reference_key TEXT,
  p_points_override NUMERIC DEFAULT NULL,
  p_carry_after NUMERIC DEFAULT 0,
  p_reason TEXT DEFAULT 'Eligible purchase points'
)
RETURNS public.loyalty_transactions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_settings public.loyalty_settings;
  v_scope_key TEXT;
  v_profile public.loyalty_customer_profiles;
  v_existing public.loyalty_transactions;
  v_sale_json JSONB;
  v_points NUMERIC(14,2);
  v_expiry TIMESTAMPTZ;
  v_new_balance NUMERIC(14,2);
  v_debt_offset NUMERIC(14,2) := 0;
  v_net_credit NUMERIC(14,2);
  v_tx public.loyalty_transactions;
BEGIN
  IF NULLIF(BTRIM(COALESCE(p_reference_key, '')), '') IS NULL THEN
    RAISE EXCEPTION 'p_reference_key is required for idempotent earn.';
  END IF;

  IF v_jwt_role <> 'service_role' THEN
    IF NOT public.loyalty_can_access_branch(p_business_id, p_branch_id) THEN
      RAISE EXCEPTION 'Unauthorized business or branch access';
    END IF;
  END IF;

  -- Validate customer ownership
  IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id = p_customer_id AND business_id = p_business_id) THEN
    RAISE EXCEPTION 'Customer does not belong to this business';
  END IF;

  -- Validate sale ownership when linked
  IF p_sale_id IS NOT NULL THEN
    SELECT to_jsonb(s) INTO v_sale_json FROM public.sales s
    WHERE s.id = p_sale_id AND s.business_id = p_business_id;
    IF v_sale_json IS NULL THEN
      RAISE EXCEPTION 'Sale does not belong to this business';
    END IF;
    IF NULLIF(v_sale_json->>'customer_id', '') IS NOT NULL
       AND (v_sale_json->>'customer_id')::UUID <> p_customer_id THEN
      RAISE EXCEPTION 'Sale belongs to a different customer';
    END IF;
    IF p_branch_id IS NOT NULL AND NULLIF(v_sale_json->>'branch_id', '') IS NOT NULL
       AND (v_sale_json->>'branch_id')::UUID <> p_branch_id THEN
      RAISE EXCEPTION 'Sale belongs to a different branch';
    END IF;
  END IF;

  v_settings := public.loyalty_get_or_init_settings(p_business_id);
  IF NOT v_settings.enabled THEN
    RAISE EXCEPTION 'Loyalty program is currently disabled';
  END IF;

  v_scope_key := CASE
    WHEN v_settings.scope = 'branch_specific' AND p_branch_id IS NOT NULL THEN p_branch_id::text
    ELSE 'business_wide'
  END;

  -- Ensure profile exists and LOCK FIRST before checking reference_key
  INSERT INTO public.loyalty_customer_profiles (
    business_id, customer_id, branch_id, scope_key, loyalty_card_code
  ) VALUES (
    p_business_id, p_customer_id,
    CASE WHEN v_scope_key = 'business_wide' THEN NULL ELSE p_branch_id END,
    v_scope_key,
    'PTV-' || upper(substr(replace(p_customer_id::text, '-', ''), 1, 8))
  ) ON CONFLICT (business_id, customer_id, scope_key) DO NOTHING;

  SELECT * INTO v_profile
  FROM public.loyalty_customer_profiles
  WHERE business_id = p_business_id AND customer_id = p_customer_id AND scope_key = v_scope_key
  FOR UPDATE;

  -- Now perform idempotency check strictly inside the profile row lock
  SELECT * INTO v_existing
  FROM public.loyalty_transactions
  WHERE business_id = p_business_id AND reference_key = BTRIM(p_reference_key);
  IF FOUND THEN
    IF v_existing.customer_id <> p_customer_id
       OR v_existing.transaction_type <> 'earn'
       OR v_existing.scope_key <> v_scope_key THEN
      RAISE EXCEPTION 'reference_key "%" is already bound to a different customer, scope, or transaction type.', p_reference_key;
    END IF;
    RETURN v_existing;
  END IF;

  -- Also check duplicate sale + payment_id inside lock
  IF p_sale_id IS NOT NULL AND NULLIF(BTRIM(COALESCE(p_payment_id, '')), '') IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.loyalty_transactions
    WHERE business_id = p_business_id
      AND sale_id = p_sale_id
      AND payment_id = BTRIM(p_payment_id)
      AND transaction_type = 'earn';
    IF FOUND THEN
      RETURN v_existing;
    END IF;
  END IF;

  -- Compute points from settings (never accept client override beyond sanity cap for non-service-role)
  IF p_points_override IS NOT NULL AND v_jwt_role = 'service_role' THEN
    v_points := FLOOR(GREATEST(0, p_points_override));
  ELSE
    v_points := FLOOR(GREATEST(0, p_eligible_amount) / v_settings.earn_spend_unit) * v_settings.earn_points_per_unit;
  END IF;

  v_expiry := NOW() + make_interval(months => v_settings.expiry_months);

  -- Offset any outstanding point_debt transparently if policy recorded prior debt
  v_debt_offset := LEAST(COALESCE(v_profile.point_debt, 0), v_points);
  v_net_credit := v_points - v_debt_offset;
  v_new_balance := COALESCE(v_profile.current_balance, 0) + v_net_credit;

  BEGIN
    INSERT INTO public.loyalty_transactions (
      business_id, customer_id, branch_id, scope_key, sale_id, payment_id,
      transaction_type, points, remaining_points, eligible_amount,
      rule_snapshot, balance_after, expiry_date, reference_key, reason, created_by
    ) VALUES (
      p_business_id, p_customer_id, p_branch_id, v_scope_key, p_sale_id, NULLIF(BTRIM(COALESCE(p_payment_id, '')), ''),
      'earn', v_points, v_net_credit, GREATEST(0, p_eligible_amount),
      jsonb_build_object(
        'scope', v_settings.scope,
        'earnSpendUnit', v_settings.earn_spend_unit,
        'earnPointsPerUnit', v_settings.earn_points_per_unit,
        'expiryMonths', v_settings.expiry_months,
        'pointRedemptionValue', v_settings.point_redemption_value,
        'debtOffset', v_debt_offset
      ),
      v_new_balance, v_expiry, BTRIM(p_reference_key), p_reason, auth.uid()
    ) RETURNING * INTO v_tx;
  EXCEPTION WHEN unique_violation THEN
    SELECT * INTO v_existing
    FROM public.loyalty_transactions
    WHERE business_id = p_business_id AND reference_key = BTRIM(p_reference_key);
    IF FOUND AND v_existing.customer_id = p_customer_id AND v_existing.transaction_type = 'earn' THEN
      RETURN v_existing;
    END IF;
    RAISE;
  END;

  UPDATE public.loyalty_customer_profiles
  SET current_balance = v_new_balance,
      lifetime_earned = COALESCE(lifetime_earned, 0) + v_points,
      point_debt = GREATEST(0, COALESCE(point_debt, 0) - v_debt_offset),
      pending_spend_carry = GREATEST(0, COALESCE(p_carry_after, 0)),
      updated_at = NOW()
  WHERE id = v_profile.id;

  IF p_sale_id IS NOT NULL THEN
    UPDATE public.sales
    SET loyalty_points_earned = COALESCE(loyalty_points_earned, 0) + v_points
    WHERE id = p_sale_id AND business_id = p_business_id;
  END IF;

  RETURN v_tx;
END;
$$;

REVOKE ALL ON FUNCTION public.loyalty_earn_points(UUID, UUID, UUID, UUID, TEXT, NUMERIC, TEXT, NUMERIC, NUMERIC, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.loyalty_earn_points(UUID, UUID, UUID, UUID, TEXT, NUMERIC, TEXT, NUMERIC, NUMERIC, TEXT) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 11. Append-Only FIFO Redemption RPC with Full Server-Side Limit Enforcement
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loyalty_redeem_points(
  p_business_id UUID,
  p_customer_id UUID,
  p_branch_id UUID,
  p_sale_id UUID,
  p_points NUMERIC,
  p_reference_key TEXT,
  p_reason TEXT DEFAULT 'POS checkout redemption',
  p_invoice_total NUMERIC DEFAULT NULL
)
RETURNS public.loyalty_transactions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_settings public.loyalty_settings;
  v_scope_key TEXT;
  v_profile public.loyalty_customer_profiles;
  v_existing public.loyalty_transactions;
  v_sale_json JSONB;
  v_invoice_payable NUMERIC(14,2);
  v_to_redeem NUMERIC(14,2) := FLOOR(GREATEST(0, COALESCE(p_points, 0)));
  v_discount NUMERIC(14,2);
  v_max_discount NUMERIC(14,2);
  v_remaining NUMERIC(14,2);
  v_allocated_total NUMERIC(14,2) := 0;
  v_batch RECORD;
  v_available NUMERIC(14,2);
  v_take NUMERIC(14,2);
  v_new_balance NUMERIC(14,2);
  v_tx public.loyalty_transactions;
BEGIN
  IF NULLIF(BTRIM(COALESCE(p_reference_key, '')), '') IS NULL THEN
    RAISE EXCEPTION 'p_reference_key is required for idempotent redemption.';
  END IF;

  IF v_jwt_role <> 'service_role' THEN
    IF NOT public.loyalty_can_access_branch(p_business_id, p_branch_id) THEN
      RAISE EXCEPTION 'Unauthorized business or branch access';
    END IF;
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id = p_customer_id AND business_id = p_business_id) THEN
    RAISE EXCEPTION 'Customer does not belong to this business';
  END IF;

  IF v_to_redeem <= 0 THEN
    RAISE EXCEPTION 'Redemption points must be greater than zero';
  END IF;

  v_settings := public.loyalty_get_or_init_settings(p_business_id);
  IF NOT v_settings.enabled THEN
    RAISE EXCEPTION 'Loyalty program is currently disabled';
  END IF;

  -- Validate sale ownership and determine server-authoritative payable amount
  IF p_sale_id IS NOT NULL THEN
    SELECT to_jsonb(s) INTO v_sale_json FROM public.sales s
    WHERE s.id = p_sale_id AND s.business_id = p_business_id;
    IF v_sale_json IS NULL THEN
      RAISE EXCEPTION 'Sale does not belong to this business';
    END IF;
    IF NULLIF(v_sale_json->>'customer_id', '') IS NOT NULL
       AND (v_sale_json->>'customer_id')::UUID <> p_customer_id THEN
      RAISE EXCEPTION 'Sale belongs to a different customer';
    END IF;
    IF p_branch_id IS NOT NULL AND NULLIF(v_sale_json->>'branch_id', '') IS NOT NULL
       AND (v_sale_json->>'branch_id')::UUID <> p_branch_id THEN
      RAISE EXCEPTION 'Sale belongs to a different branch';
    END IF;
    v_invoice_payable := GREATEST(
      0,
      COALESCE((v_sale_json->>'subtotal')::NUMERIC, (v_sale_json->>'total')::NUMERIC, 0)
    );
  ELSE
    v_invoice_payable := GREATEST(0, COALESCE(p_invoice_total, 0));
  END IF;

  v_scope_key := CASE
    WHEN v_settings.scope = 'branch_specific' AND p_branch_id IS NOT NULL THEN p_branch_id::text
    ELSE 'business_wide'
  END;

  -- Lock customer profile FIRST before idempotency check, expiry, and FIFO allocation
  SELECT * INTO v_profile
  FROM public.loyalty_customer_profiles
  WHERE business_id = p_business_id AND customer_id = p_customer_id AND scope_key = v_scope_key
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Loyalty profile not found for customer in this scope';
  END IF;

  -- Check idempotency inside lock and verify customer/scope/type match
  SELECT * INTO v_existing
  FROM public.loyalty_transactions
  WHERE business_id = p_business_id AND reference_key = BTRIM(p_reference_key);
  IF FOUND THEN
    IF v_existing.customer_id <> p_customer_id
       OR v_existing.transaction_type <> 'redeem'
       OR v_existing.scope_key <> v_scope_key THEN
      RAISE EXCEPTION 'reference_key "%" is already bound to a different customer, scope, or transaction type.', p_reference_key;
    END IF;
    RETURN v_existing;
  END IF;

  -- Server-side redemption rule enforcement
  IF v_to_redeem < v_settings.min_redemption_points THEN
    RAISE EXCEPTION 'Minimum redemption is % points', v_settings.min_redemption_points;
  END IF;

  IF v_settings.max_redemption_points_per_invoice IS NOT NULL AND v_to_redeem > v_settings.max_redemption_points_per_invoice THEN
    RAISE EXCEPTION 'Maximum % points allowed per invoice', v_settings.max_redemption_points_per_invoice;
  END IF;

  -- Server computes discount strictly from DB setting (never trusts client discount!)
  v_discount := ROUND(v_to_redeem * v_settings.point_redemption_value, 2);

  IF v_invoice_payable > 0 AND v_settings.max_redemption_percent_per_invoice < 100 THEN
    v_max_discount := ROUND(v_invoice_payable * (v_settings.max_redemption_percent_per_invoice / 100.0), 2);
    IF v_discount > v_max_discount + 0.01 THEN
      RAISE EXCEPTION 'Points discount (৳%) exceeds maximum % %% of invoice payable amount (৳%).',
        v_discount, v_settings.max_redemption_percent_per_invoice, v_max_discount;
    END IF;
  END IF;

  IF v_invoice_payable > 0 AND v_discount > v_invoice_payable THEN
    RAISE EXCEPTION 'Points discount cannot exceed invoice payable amount.';
  END IF;

  -- Expire overdue unconsumed points in THIS exact profile/scope under the existing row lock
  PERFORM public.loyalty_expire_due_points(p_business_id, p_customer_id, v_scope_key);

  -- Refresh locked profile after expiry sweep
  SELECT * INTO v_profile
  FROM public.loyalty_customer_profiles
  WHERE id = v_profile.id
  FOR UPDATE;

  IF v_profile.current_balance < v_to_redeem THEN
    RAISE EXCEPTION 'Insufficient non-expired loyalty points balance (available: %, requested: %).',
      v_profile.current_balance, v_to_redeem;
  END IF;

  v_new_balance := v_profile.current_balance - v_to_redeem;

  -- Insert append-only redeem ledger entry first so allocations can reference consumer_tx_id
  INSERT INTO public.loyalty_transactions (
    business_id, customer_id, branch_id, scope_key, sale_id,
    transaction_type, points, remaining_points, eligible_amount,
    rule_snapshot, balance_after, reference_key, reason, created_by
  ) VALUES (
    p_business_id, p_customer_id, p_branch_id, v_scope_key, p_sale_id,
    'redeem', -v_to_redeem, 0, v_discount,
    jsonb_build_object(
      'scope', v_settings.scope,
      'pointRedemptionValue', v_settings.point_redemption_value,
      'discountAmount', v_discount,
      'invoicePayable', v_invoice_payable
    ),
    v_new_balance, BTRIM(p_reference_key), p_reason, auth.uid()
  ) RETURNING * INTO v_tx;

  -- Deterministic FIFO allocation: earliest expiry -> created_at -> id
  v_remaining := v_to_redeem;
  FOR v_batch IN
    SELECT lt.*
    FROM public.loyalty_transactions lt
    WHERE lt.business_id = p_business_id
      AND lt.customer_id = p_customer_id
      AND lt.scope_key = v_scope_key
      AND lt.transaction_type IN ('earn', 'bonus')
      AND lt.points > 0
      AND (lt.expiry_date IS NULL OR lt.expiry_date > NOW())
    ORDER BY lt.expiry_date ASC NULLS LAST, lt.created_at ASC, lt.id ASC
  LOOP
    EXIT WHEN v_remaining <= 0;
    v_available := public._loyalty_batch_available_points(p_business_id, v_batch.id, v_batch.points);
    IF v_available <= 0 THEN
      CONTINUE;
    END IF;

    v_take := LEAST(v_remaining, v_available);
    INSERT INTO public.loyalty_point_allocations (
      business_id, customer_id, branch_id, scope_key,
      source_tx_id, consumer_tx_id, allocation_type, points_consumed, created_by
    ) VALUES (
      p_business_id, p_customer_id, p_branch_id, v_scope_key,
      v_batch.id, v_tx.id, 'redeem', v_take, auth.uid()
    );

    v_allocated_total := v_allocated_total + v_take;
    v_remaining := v_remaining - v_take;
  END LOOP;

  -- Atomic completeness check: if allocation < requested, ROLLBACK entire transaction!
  IF v_allocated_total <> v_to_redeem THEN
    RAISE EXCEPTION 'FIFO allocation incomplete (allocated: %, requested: %). Transaction rolled back.',
      v_allocated_total, v_to_redeem;
  END IF;

  UPDATE public.loyalty_customer_profiles
  SET current_balance = v_new_balance,
      lifetime_redeemed = COALESCE(lifetime_redeemed, 0) + v_to_redeem,
      updated_at = NOW()
  WHERE id = v_profile.id;

  IF p_sale_id IS NOT NULL THEN
    UPDATE public.sales
    SET loyalty_points_redeemed = COALESCE(loyalty_points_redeemed, 0) + v_to_redeem,
        loyalty_discount_amount = COALESCE(loyalty_discount_amount, 0) + v_discount
    WHERE id = p_sale_id AND business_id = p_business_id;
  END IF;

  RETURN v_tx;
END;
$$;

REVOKE ALL ON FUNCTION public.loyalty_redeem_points(UUID, UUID, UUID, UUID, NUMERIC, TEXT, TEXT, NUMERIC) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.loyalty_redeem_points(UUID, UUID, UUID, UUID, NUMERIC, TEXT, TEXT, NUMERIC) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 12. Server-Verified Return & Void Reversal RPC (Handles Redeemed Points Explicitly)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loyalty_reverse_points(
  p_business_id UUID,
  p_customer_id UUID,
  p_branch_id UUID,
  p_sale_id UUID,
  p_return_id UUID,
  p_points_to_reverse NUMERIC,
  p_tx_type TEXT, -- 'return_reversal' or 'void_reversal'
  p_reference_key TEXT,
  p_reason TEXT DEFAULT 'Sale return / void reversal'
)
RETURNS public.loyalty_transactions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_norm_type TEXT := CASE WHEN p_tx_type = 'void_reversal' THEN 'void_reversal' ELSE 'return_reversal' END;
  v_settings public.loyalty_settings;
  v_scope_key TEXT;
  v_profile public.loyalty_customer_profiles;
  v_existing public.loyalty_transactions;
  v_sale_json JSONB;
  v_ret_json JSONB;
  v_original_earned NUMERIC(14,2) := 0;
  v_already_reversed NUMERIC(14,2) := 0;
  v_remaining_reversible NUMERIC(14,2) := 0;
  v_req_rev NUMERIC(14,2);
  v_sale_total NUMERIC(14,2);
  v_refund_amt NUMERIC(14,2);
  v_deduct_from_balance NUMERIC(14,2) := 0;
  v_shortfall NUMERIC(14,2) := 0;
  v_debt_added NUMERIC(14,2) := 0;
  v_new_balance NUMERIC(14,2);
  v_remaining NUMERIC(14,2);
  v_batch RECORD;
  v_available NUMERIC(14,2);
  v_take NUMERIC(14,2);
  v_tx public.loyalty_transactions;
BEGIN
  IF NULLIF(BTRIM(COALESCE(p_reference_key, '')), '') IS NULL THEN
    RAISE EXCEPTION 'p_reference_key is required for idempotent reversal.';
  END IF;

  IF p_sale_id IS NULL THEN
    RAISE EXCEPTION 'p_sale_id is required to verify original earned points for reversal.';
  END IF;

  IF v_jwt_role <> 'service_role' THEN
    IF NOT public.loyalty_can_access_branch(p_business_id, p_branch_id) THEN
      RAISE EXCEPTION 'Unauthorized business or branch access';
    END IF;
  END IF;

  -- Verify sale ownership
  SELECT to_jsonb(s) INTO v_sale_json FROM public.sales s
  WHERE s.id = p_sale_id AND s.business_id = p_business_id;
  IF v_sale_json IS NULL THEN
    RAISE EXCEPTION 'Sale does not belong to this business.';
  END IF;
  IF NULLIF(v_sale_json->>'customer_id', '') IS NOT NULL
     AND (v_sale_json->>'customer_id')::UUID <> p_customer_id THEN
    RAISE EXCEPTION 'Sale belongs to a different customer.';
  END IF;

  -- Verify return ownership if supplied
  IF p_return_id IS NOT NULL THEN
    SELECT to_jsonb(r) INTO v_ret_json FROM public.sale_returns r
    WHERE r.id = p_return_id AND r.business_id = p_business_id;
    IF v_ret_json IS NULL THEN
      RAISE EXCEPTION 'Sale return does not belong to this business.';
    END IF;
    IF (v_ret_json->>'sale_id')::UUID <> p_sale_id THEN
      RAISE EXCEPTION 'Sale return does not belong to the specified sale.';
    END IF;
  END IF;

  v_settings := public.loyalty_get_or_init_settings(p_business_id);
  v_scope_key := CASE
    WHEN v_settings.scope = 'branch_specific' AND p_branch_id IS NOT NULL THEN p_branch_id::text
    ELSE 'business_wide'
  END;

  -- Lock profile FIRST
  SELECT * INTO v_profile
  FROM public.loyalty_customer_profiles
  WHERE business_id = p_business_id AND customer_id = p_customer_id AND scope_key = v_scope_key
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Loyalty profile not found for customer in this scope.';
  END IF;

  -- Idempotency checks inside lock
  SELECT * INTO v_existing
  FROM public.loyalty_transactions
  WHERE business_id = p_business_id AND reference_key = BTRIM(p_reference_key);
  IF FOUND THEN
    IF v_existing.customer_id <> p_customer_id OR v_existing.transaction_type <> v_norm_type THEN
      RAISE EXCEPTION 'reference_key "%" is already bound to another customer or transaction type.', p_reference_key;
    END IF;
    RETURN v_existing;
  END IF;

  IF p_return_id IS NOT NULL THEN
    SELECT * INTO v_existing
    FROM public.loyalty_transactions
    WHERE business_id = p_business_id
      AND return_id = p_return_id
      AND transaction_type IN ('return_reversal', 'void_reversal');
    IF FOUND THEN
      RETURN v_existing;
    END IF;
  END IF;

  -- Derive actual earned points & already-reversed points strictly from append-only ledger
  SELECT COALESCE(SUM(points), 0) INTO v_original_earned
  FROM public.loyalty_transactions
  WHERE business_id = p_business_id
    AND customer_id = p_customer_id
    AND sale_id = p_sale_id
    AND transaction_type IN ('earn', 'bonus')
    AND points > 0;

  SELECT COALESCE(SUM(ABS(points)), 0) INTO v_already_reversed
  FROM public.loyalty_transactions
  WHERE business_id = p_business_id
    AND customer_id = p_customer_id
    AND sale_id = p_sale_id
    AND transaction_type IN ('return_reversal', 'void_reversal');

  v_remaining_reversible := GREATEST(0, v_original_earned - v_already_reversed);
  IF v_remaining_reversible <= 0 THEN
    RAISE EXCEPTION 'No reversible loyalty points remain for sale %.', p_sale_id;
  END IF;

  -- Determine eligible reversal amount: server computes from return amount when available
  IF v_norm_type = 'void_reversal' THEN
    v_req_rev := v_remaining_reversible;
  ELSIF v_ret_json IS NOT NULL THEN
    v_sale_total := COALESCE((v_sale_json->>'total')::NUMERIC, 0);
    v_refund_amt := COALESCE((v_ret_json->>'total_refund_amount')::NUMERIC, 0);
    IF v_sale_total > 0 THEN
      v_req_rev := LEAST(v_remaining_reversible, ROUND(v_original_earned * LEAST(1, v_refund_amt / v_sale_total)));
    ELSE
      v_req_rev := v_remaining_reversible;
    END IF;
  ELSE
    v_req_rev := LEAST(v_remaining_reversible, FLOOR(GREATEST(0, COALESCE(p_points_to_reverse, 0))));
  END IF;

  -- Expire due batches first under lock
  PERFORM public.loyalty_expire_due_points(p_business_id, p_customer_id, v_scope_key);
  SELECT * INTO v_profile FROM public.loyalty_customer_profiles WHERE id = v_profile.id FOR UPDATE;

  -- Recover unconsumed points from balance (never negative!) and record explicit shortfall policy
  v_deduct_from_balance := LEAST(COALESCE(v_profile.current_balance, 0), v_req_rev);
  v_shortfall := GREATEST(0, v_req_rev - v_deduct_from_balance);
  v_debt_added := CASE WHEN v_settings.reversal_shortfall_policy = 'record_debt' THEN v_shortfall ELSE 0 END;
  v_new_balance := GREATEST(0, COALESCE(v_profile.current_balance, 0) - v_deduct_from_balance);

  INSERT INTO public.loyalty_transactions (
    business_id, customer_id, branch_id, scope_key, sale_id, return_id,
    transaction_type, points, remaining_points, eligible_amount,
    rule_snapshot, balance_after, reference_key, reason, created_by
  ) VALUES (
    p_business_id, p_customer_id, p_branch_id, v_scope_key, p_sale_id, p_return_id,
    v_norm_type, -v_deduct_from_balance, 0, 0,
    jsonb_build_object(
      'originalSaleEarned', v_original_earned,
      'alreadyReversed', v_already_reversed,
      'requestedReversal', v_req_rev,
      'recoveredFromBalance', v_deduct_from_balance,
      'unrecoveredShortfall', v_shortfall,
      'shortfallPolicy', v_settings.reversal_shortfall_policy,
      'debtRecorded', v_debt_added,
      'saleId', p_sale_id,
      'returnId', p_return_id
    ),
    v_new_balance, BTRIM(p_reference_key), p_reason, auth.uid()
  ) RETURNING * INTO v_tx;

  -- Allocate against original sale's batches first, then remaining unexpired batches (append-only)
  v_remaining := v_deduct_from_balance;
  FOR v_batch IN
    SELECT lt.*
    FROM public.loyalty_transactions lt
    WHERE lt.business_id = p_business_id
      AND lt.customer_id = p_customer_id
      AND lt.scope_key = v_scope_key
      AND lt.transaction_type IN ('earn', 'bonus')
      AND lt.points > 0
      AND (lt.expiry_date IS NULL OR lt.expiry_date > NOW())
    ORDER BY
      CASE WHEN lt.sale_id = p_sale_id THEN 0 ELSE 1 END ASC,
      lt.expiry_date DESC NULLS FIRST,
      lt.created_at DESC,
      lt.id DESC
  LOOP
    EXIT WHEN v_remaining <= 0;
    v_available := public._loyalty_batch_available_points(p_business_id, v_batch.id, v_batch.points);
    IF v_available <= 0 THEN
      CONTINUE;
    END IF;
    v_take := LEAST(v_remaining, v_available);
    INSERT INTO public.loyalty_point_allocations (
      business_id, customer_id, branch_id, scope_key,
      source_tx_id, consumer_tx_id, allocation_type, points_consumed, created_by
    ) VALUES (
      p_business_id, p_customer_id, p_branch_id, v_scope_key,
      v_batch.id, v_tx.id, v_norm_type, v_take, auth.uid()
    );
    v_remaining := v_remaining - v_take;
  END LOOP;

  UPDATE public.loyalty_customer_profiles
  SET current_balance = v_new_balance,
      lifetime_reversed = COALESCE(lifetime_reversed, 0) + v_deduct_from_balance,
      point_debt = COALESCE(point_debt, 0) + v_debt_added,
      updated_at = NOW()
  WHERE id = v_profile.id;

  RETURN v_tx;
END;
$$;

REVOKE ALL ON FUNCTION public.loyalty_reverse_points(UUID, UUID, UUID, UUID, UUID, NUMERIC, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.loyalty_reverse_points(UUID, UUID, UUID, UUID, UUID, NUMERIC, TEXT, TEXT, TEXT) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 13. Server-Side Validated Reward / Coupon Redemption RPC
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.loyalty_redeem_reward(
  p_business_id UUID,
  p_reward_id UUID,
  p_customer_id UUID,
  p_branch_id UUID,
  p_sale_id UUID,
  p_purchase_total NUMERIC,
  p_reference_key TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_reward public.loyalty_rewards;
  v_existing public.loyalty_reward_redemptions;
  v_cust_uses INTEGER := 0;
  v_total_uses INTEGER := 0;
  v_discount NUMERIC(14,2) := 0;
  v_sale_json JSONB;
  v_purchase_amt NUMERIC(14,2);
  v_rec public.loyalty_reward_redemptions;
BEGIN
  IF NULLIF(BTRIM(COALESCE(p_reference_key, '')), '') IS NULL THEN
    RAISE EXCEPTION 'p_reference_key is required.';
  END IF;

  IF v_jwt_role <> 'service_role' THEN
    IF NOT public.loyalty_can_access_branch(p_business_id, p_branch_id) THEN
      RAISE EXCEPTION 'Unauthorized business or branch access';
    END IF;
  END IF;

  SELECT * INTO v_existing
  FROM public.loyalty_reward_redemptions
  WHERE business_id = p_business_id AND reference_key = BTRIM(p_reference_key);
  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', TRUE, 'idempotent_replay', TRUE,
      'redemption_id', v_existing.id, 'discount_amount', v_existing.discount_amount
    );
  END IF;

  -- Lock reward row to enforce atomic usage limits
  SELECT * INTO v_reward
  FROM public.loyalty_rewards
  WHERE id = p_reward_id AND business_id = p_business_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Reward does not belong to this business.';
  END IF;
  IF NOT v_reward.is_active THEN
    RAISE EXCEPTION 'Reward is currently inactive.';
  END IF;
  IF v_reward.branch_id IS NOT NULL AND (p_branch_id IS NULL OR v_reward.branch_id <> p_branch_id) THEN
    RAISE EXCEPTION 'Reward is not valid for the selected branch.';
  END IF;
  IF v_reward.valid_from IS NOT NULL AND v_reward.valid_from > NOW() THEN
    RAISE EXCEPTION 'Reward is not yet active.';
  END IF;
  IF v_reward.valid_until IS NOT NULL AND v_reward.valid_until < NOW() THEN
    RAISE EXCEPTION 'Reward has expired.';
  END IF;

  IF p_sale_id IS NOT NULL THEN
    SELECT to_jsonb(s) INTO v_sale_json FROM public.sales s
    WHERE s.id = p_sale_id AND s.business_id = p_business_id;
    IF v_sale_json IS NULL THEN
      RAISE EXCEPTION 'Sale does not belong to this business.';
    END IF;
    v_purchase_amt := COALESCE((v_sale_json->>'subtotal')::NUMERIC, (v_sale_json->>'total')::NUMERIC, 0);
  ELSE
    v_purchase_amt := GREATEST(0, COALESCE(p_purchase_total, 0));
  END IF;

  IF v_purchase_amt < v_reward.min_purchase_amount THEN
    RAISE EXCEPTION 'Minimum purchase of ৳% required for this reward.', v_reward.min_purchase_amount;
  END IF;

  SELECT COUNT(*) INTO v_total_uses FROM public.loyalty_reward_redemptions
  WHERE business_id = p_business_id AND reward_id = v_reward.id;
  IF v_reward.usage_limit IS NOT NULL AND GREATEST(v_reward.usage_count, v_total_uses) >= v_reward.usage_limit THEN
    RAISE EXCEPTION 'Reward has reached its global usage limit.';
  END IF;

  IF p_customer_id IS NOT NULL AND v_reward.per_customer_limit IS NOT NULL THEN
    SELECT COUNT(*) INTO v_cust_uses FROM public.loyalty_reward_redemptions
    WHERE business_id = p_business_id AND reward_id = v_reward.id AND customer_id = p_customer_id;
    IF v_cust_uses >= v_reward.per_customer_limit THEN
      RAISE EXCEPTION 'Customer has reached the per-customer limit for this reward.';
    END IF;
  END IF;

  -- Server calculates discount strictly from reward definition
  IF v_reward.reward_type = 'percentage_discount' THEN
    v_discount := ROUND(v_purchase_amt * (v_reward.discount_value / 100.0), 2);
    IF v_reward.max_discount_amount IS NOT NULL AND v_reward.max_discount_amount > 0 THEN
      v_discount := LEAST(v_discount, v_reward.max_discount_amount);
    END IF;
  ELSIF v_reward.reward_type = 'free_product' THEN
    v_discount := 0;
  ELSE
    v_discount := LEAST(v_purchase_amt, ROUND(v_reward.discount_value, 2));
  END IF;

  IF v_reward.points_cost > 0 THEN
    IF p_customer_id IS NULL THEN
      RAISE EXCEPTION 'Customer is required to redeem a points-based reward.';
    END IF;
    PERFORM public.loyalty_redeem_points(
      p_business_id, p_customer_id, p_branch_id, p_sale_id,
      v_reward.points_cost, 'reward-pts:' || BTRIM(p_reference_key),
      'Redeemed reward: ' || v_reward.title, v_purchase_amt
    );
  END IF;

  INSERT INTO public.loyalty_reward_redemptions (
    business_id, reward_id, customer_id, branch_id, sale_id,
    coupon_code, discount_amount, points_spent, reference_key, created_by
  ) VALUES (
    p_business_id, v_reward.id, p_customer_id, p_branch_id, p_sale_id,
    v_reward.coupon_code, v_discount, v_reward.points_cost, BTRIM(p_reference_key), auth.uid()
  ) RETURNING * INTO v_rec;

  UPDATE public.loyalty_rewards
  SET usage_count = COALESCE(usage_count, 0) + 1, updated_at = NOW()
  WHERE id = v_reward.id AND business_id = p_business_id;

  RETURN jsonb_build_object(
    'success', TRUE, 'idempotent_replay', FALSE,
    'redemption_id', v_rec.id, 'discount_amount', v_discount, 'points_spent', v_reward.points_cost
  );
END;
$$;

REVOKE ALL ON FUNCTION public.loyalty_redeem_reward(UUID, UUID, UUID, UUID, UUID, NUMERIC, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.loyalty_redeem_reward(UUID, UUID, UUID, UUID, UUID, NUMERIC, TEXT) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
