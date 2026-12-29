-- =============================================================================
-- PROTIVA — Customer Loyalty Program: Production Hardening Migration
-- File: supabase/migrations/20261229_customer_loyalty_production_hardening.sql
-- =============================================================================
-- Prerequisite migrations (strict order):
--   1. 20261114_core_schema.sql
--   2. 20261115_rbac_staff_management.sql
--   3. 20261122_permanent_rls_recursion_and_setup_fix.sql
--   4. 20261127_multi_branch_schema_and_backfill.sql
--   5. 20261225_customer_loyalty_program.sql
--   6. 20261226_corrective_customer_loyalty_program.sql
--
-- Safety guarantees:
--   * Strictly additive & idempotent (safe to re-run).
--   * ZERO DROP TABLE / DROP FUNCTION / DROP POLICY / DROP TRIGGER.
--   * ZERO DELETE FROM / TRUNCATE statements.
--   * Preserves all existing customer loyalty records and default rules
--     (BDT 100 = 1 point, 12 months expiry, business_wide default scope).
--
-- Fixes applied in this hardening migration:
--   1. Business-wide RLS SELECT access for active staff when settings.scope = 'business_wide'
--      while keeping loyalty_can_access_branch() strictly fail-closed on NULL branch_id.
--   2. Restrictive SELECT policy on loyalty_reward_redemptions and loyalty_rewards
--      (missing in 20261226).
--   3. Default vip_tiers JSONB populated for non-owner staff in loyalty_get_or_init_settings().
--   4. Debt-offset allocation fix in loyalty_earn_points(): writes an 'adjustment_debit'
--      allocation row consuming v_debt_offset so _loyalty_batch_available_points() matches
--      remaining_points and prevents double-spending offset points.
--   5. Server-side carry_forward and VIP tier bonus multiplier calculation in loyalty_earn_points()
--      so authenticated clients receive accurate points without trusting client overrides.
--   6. Net pre-loyalty payable calculation (total + loyalty_discount_amount) in loyalty_redeem_points()
--      instead of gross subtotal.
--   7. loyalty_redeem_reward() keeps exact 7-param signature matching app code, validates
--      customers.business_id and sale customer/branch ownership, and performs atomic
--      profile-locked FIFO deduction for points_cost > 0 without conflicting with min_redemption_points.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Pre-flight dependency guard
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.loyalty_settings') IS NULL
     OR to_regclass('public.loyalty_customer_profiles') IS NULL
     OR to_regclass('public.loyalty_transactions') IS NULL
     OR to_regclass('public.loyalty_point_allocations') IS NULL
     OR to_regclass('public.loyalty_rewards') IS NULL
     OR to_regclass('public.loyalty_reward_redemptions') IS NULL THEN
    RAISE EXCEPTION 'Missing Loyalty Program tables. Apply 20261225_customer_loyalty_program.sql and 20261226_corrective_customer_loyalty_program.sql first.';
  END IF;

  IF to_regprocedure('public.loyalty_can_access_branch(uuid,uuid)') IS NULL
     OR to_regprocedure('public.is_business_owner_or_admin(uuid)') IS NULL
     OR to_regprocedure('public.is_active_staff_member(uuid)') IS NULL THEN
    RAISE EXCEPTION 'Missing required RBAC / loyalty helper functions. Apply core RBAC and 20261226 migrations first.';
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 2. Scoped SELECT RLS Policy Hardening (No DROP POLICY — ALTER / CREATE IF NOT EXISTS)
--    * Owners/Admins always see all rows in their business.
--    * Active staff see 'business_wide' rows ONLY when loyalty_settings.scope = 'business_wide'.
--    * In 'branch_specific' mode, active staff strictly see authorized branches only.
--    * loyalty_can_access_branch(biz, NULL) remains strictly FALSE for non-owners.
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  -- Helper expression semantics:
  --   is_business_owner_or_admin(business_id)
  --   OR loyalty_can_access_branch(business_id, branch_id)
  --   OR (scope_key = 'business_wide'
  --       AND is_active_staff_member(business_id)
  --       AND EXISTS (SELECT 1 FROM public.loyalty_settings ls
  --                   WHERE ls.business_id = <tbl>.business_id AND ls.scope = 'business_wide'))

  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_customer_profiles' AND policyname = 'loyalty_profiles_restrict_select') THEN
    ALTER POLICY loyalty_profiles_restrict_select ON public.loyalty_customer_profiles
      USING (
        public.is_business_owner_or_admin(business_id)
        OR public.loyalty_can_access_branch(business_id, branch_id)
        OR (
          scope_key = 'business_wide'
          AND branch_id IS NULL
          AND public.is_active_staff_member(business_id)
          AND EXISTS (
            SELECT 1 FROM public.loyalty_settings ls
            WHERE ls.business_id = loyalty_customer_profiles.business_id
              AND ls.scope = 'business_wide'
          )
        )
      );
  ELSE
    CREATE POLICY loyalty_profiles_restrict_select ON public.loyalty_customer_profiles
      AS RESTRICTIVE FOR SELECT TO authenticated
      USING (
        public.is_business_owner_or_admin(business_id)
        OR public.loyalty_can_access_branch(business_id, branch_id)
        OR (
          scope_key = 'business_wide'
          AND branch_id IS NULL
          AND public.is_active_staff_member(business_id)
          AND EXISTS (
            SELECT 1 FROM public.loyalty_settings ls
            WHERE ls.business_id = loyalty_customer_profiles.business_id
              AND ls.scope = 'business_wide'
          )
        )
      );
  END IF;

  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_transactions' AND policyname = 'loyalty_tx_restrict_select') THEN
    ALTER POLICY loyalty_tx_restrict_select ON public.loyalty_transactions
      USING (
        public.is_business_owner_or_admin(business_id)
        OR public.loyalty_can_access_branch(business_id, branch_id)
        OR (
          scope_key = 'business_wide'
          AND public.is_active_staff_member(business_id)
          AND EXISTS (
            SELECT 1 FROM public.loyalty_settings ls
            WHERE ls.business_id = loyalty_transactions.business_id
              AND ls.scope = 'business_wide'
          )
        )
      );
  ELSE
    CREATE POLICY loyalty_tx_restrict_select ON public.loyalty_transactions
      AS RESTRICTIVE FOR SELECT TO authenticated
      USING (
        public.is_business_owner_or_admin(business_id)
        OR public.loyalty_can_access_branch(business_id, branch_id)
        OR (
          scope_key = 'business_wide'
          AND public.is_active_staff_member(business_id)
          AND EXISTS (
            SELECT 1 FROM public.loyalty_settings ls
            WHERE ls.business_id = loyalty_transactions.business_id
              AND ls.scope = 'business_wide'
          )
        )
      );
  END IF;

  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_point_allocations' AND policyname = 'loyalty_alloc_select') THEN
    ALTER POLICY loyalty_alloc_select ON public.loyalty_point_allocations
      USING (
        public.is_business_owner_or_admin(business_id)
        OR public.loyalty_can_access_branch(business_id, branch_id)
        OR (
          scope_key = 'business_wide'
          AND public.is_active_staff_member(business_id)
          AND EXISTS (
            SELECT 1 FROM public.loyalty_settings ls
            WHERE ls.business_id = loyalty_point_allocations.business_id
              AND ls.scope = 'business_wide'
          )
        )
      );
  ELSE
    CREATE POLICY loyalty_alloc_select ON public.loyalty_point_allocations
      AS RESTRICTIVE FOR SELECT TO authenticated
      USING (
        public.is_business_owner_or_admin(business_id)
        OR public.loyalty_can_access_branch(business_id, branch_id)
        OR (
          scope_key = 'business_wide'
          AND public.is_active_staff_member(business_id)
          AND EXISTS (
            SELECT 1 FROM public.loyalty_settings ls
            WHERE ls.business_id = loyalty_point_allocations.business_id
              AND ls.scope = 'business_wide'
          )
        )
      );
  END IF;

  -- Restrictive SELECT guard on loyalty_rewards (allows active staff to read global rewards where branch_id IS NULL)
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_rewards' AND policyname = 'loyalty_rewards_restrict_select') THEN
    CREATE POLICY loyalty_rewards_restrict_select ON public.loyalty_rewards
      AS RESTRICTIVE FOR SELECT TO authenticated
      USING (
        public.is_business_owner_or_admin(business_id)
        OR (branch_id IS NULL AND public.is_active_staff_member(business_id))
        OR public.loyalty_can_access_branch(business_id, branch_id)
      );
  END IF;

  -- Restrictive SELECT guard on loyalty_reward_redemptions (omitted in 20261226)
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_reward_redemptions' AND policyname = 'loyalty_redemptions_restrict_select') THEN
    CREATE POLICY loyalty_redemptions_restrict_select ON public.loyalty_reward_redemptions
      AS RESTRICTIVE FOR SELECT TO authenticated
      USING (
        public.is_business_owner_or_admin(business_id)
        OR public.loyalty_can_access_branch(business_id, branch_id)
        OR (
          public.is_active_staff_member(business_id)
          AND EXISTS (
            SELECT 1 FROM public.loyalty_settings ls
            WHERE ls.business_id = loyalty_reward_redemptions.business_id
              AND ls.scope = 'business_wide'
          )
        )
      );
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 3. Populate default vip_tiers JSONB for non-owner staff in loyalty_get_or_init_settings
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

  -- Non-owner staff receive complete read-only in-memory defaults without mutating DB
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
  v_row.vip_tiers := '[
    {"key":"regular","label":"Regular","labelBn":"রেগুলার","minLifetimeSpend":0,"bonusMultiplier":1,"discountPercent":0,"validityMonths":12,"allowDowngrade":false,"benefits":"Standard points earning and rewards access"},
    {"key":"silver","label":"Silver","labelBn":"সিলভার","minLifetimeSpend":10000,"bonusMultiplier":1.15,"discountPercent":2,"validityMonths":12,"allowDowngrade":true,"benefits":"1.15x points multiplier and priority offers"},
    {"key":"gold","label":"Gold","labelBn":"গোল্ড","minLifetimeSpend":30000,"bonusMultiplier":1.25,"discountPercent":5,"validityMonths":12,"allowDowngrade":true,"benefits":"1.25x points multiplier, birthday bonus, and VIP coupons"},
    {"key":"platinum","label":"Platinum","labelBn":"প্ল্যাটিনাম","minLifetimeSpend":75000,"bonusMultiplier":1.5,"discountPercent":8,"validityMonths":12,"allowDowngrade":true,"benefits":"1.5x points multiplier, exclusive free gifts, and VIP support"}
  ]'::jsonb;
  v_row.expiry_notification_enabled := TRUE;
  v_row.expiry_notification_days := 30;
  RETURN v_row;
END;
$$;

REVOKE ALL ON FUNCTION public.loyalty_get_or_init_settings(UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.loyalty_get_or_init_settings(UUID) TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 4. Hardened loyalty_earn_points:
--    * Server-side carry_forward & VIP tier multiplier calculation
--    * Appends 'adjustment_debit' allocation row when v_debt_offset > 0 so
--      _loyalty_batch_available_points() reconciles with remaining_points
--    * Zero client override trust for authenticated callers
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
  v_clean_eligible NUMERIC(14,2) := ROUND(GREATEST(0, COALESCE(p_eligible_amount, 0)), 2);
  v_carry_in NUMERIC(14,2) := 0;
  v_total_eligible NUMERIC(14,2) := 0;
  v_units INTEGER := 0;
  v_base_points NUMERIC(14,2) := 0;
  v_carry_out NUMERIC(14,2) := 0;
  v_lifetime_spend NUMERIC(14,2) := 0;
  v_vip_tier_key TEXT := 'regular';
  v_multiplier NUMERIC(8,4) := 1;
  v_tier JSONB;
  v_tier_min NUMERIC;
  v_best_min NUMERIC := -1;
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

  IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id = p_customer_id AND business_id = p_business_id) THEN
    RAISE EXCEPTION 'Customer does not belong to this business';
  END IF;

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

  -- Idempotency check strictly inside the profile row lock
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

  -- Server-authoritative carry_forward + VIP multiplier calculation
  IF v_settings.remainder_mode = 'carry_forward' THEN
    v_carry_in := GREATEST(0, COALESCE(v_profile.pending_spend_carry, 0));
  ELSE
    v_carry_in := 0;
  END IF;
  v_total_eligible := ROUND(v_clean_eligible + v_carry_in, 2);

  IF v_settings.earn_spend_unit > 0 THEN
    v_units := FLOOR(v_total_eligible / v_settings.earn_spend_unit)::INTEGER;
    v_base_points := FLOOR(v_units * v_settings.earn_points_per_unit);
    IF v_settings.remainder_mode = 'carry_forward' THEN
      v_carry_out := ROUND(GREATEST(0, v_total_eligible - (v_units * v_settings.earn_spend_unit)), 2);
    ELSE
      v_carry_out := 0;
    END IF;
  END IF;

  -- Derive lifetime spend server-side from sales for VIP multiplier
  SELECT COALESCE(SUM(GREATEST(0, COALESCE((to_jsonb(s)->>'total')::NUMERIC, 0) - COALESCE((to_jsonb(s)->>'refunded_amount')::NUMERIC, 0))), 0)
  INTO v_lifetime_spend
  FROM public.sales s
  WHERE s.business_id = p_business_id
    AND s.customer_id = p_customer_id
    AND COALESCE(to_jsonb(s)->>'status', 'completed') NOT IN ('voided', 'returned')
    AND (
      v_settings.scope <> 'branch_specific'
      OR v_scope_key = 'business_wide'
      OR (to_jsonb(s)->>'branch_id') = v_scope_key
    );

  IF jsonb_typeof(COALESCE(v_settings.vip_tiers, '[]'::jsonb)) = 'array' THEN
    FOR v_tier IN SELECT * FROM jsonb_array_elements(v_settings.vip_tiers)
    LOOP
      v_tier_min := COALESCE((v_tier->>'minLifetimeSpend')::NUMERIC, 0);
      IF v_lifetime_spend >= v_tier_min AND v_tier_min >= v_best_min THEN
        v_best_min := v_tier_min;
        v_vip_tier_key := COALESCE(NULLIF(v_tier->>'key', ''), 'regular');
        v_multiplier := GREATEST(1, COALESCE((v_tier->>'bonusMultiplier')::NUMERIC, 1));
      END IF;
    END LOOP;
  END IF;

  IF p_points_override IS NOT NULL AND v_jwt_role = 'service_role' THEN
    v_points := FLOOR(GREATEST(0, p_points_override));
    v_carry_out := GREATEST(0, COALESCE(p_carry_after, v_carry_out));
  ELSE
    v_points := FLOOR(v_base_points * v_multiplier);
  END IF;

  v_expiry := NOW() + make_interval(months => v_settings.expiry_months);

  -- Offset any outstanding point_debt transparently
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
      'earn', v_points, v_net_credit, v_clean_eligible,
      jsonb_build_object(
        'scope', v_settings.scope,
        'earnSpendUnit', v_settings.earn_spend_unit,
        'earnPointsPerUnit', v_settings.earn_points_per_unit,
        'remainderMode', v_settings.remainder_mode,
        'carryIn', v_carry_in,
        'carryOut', v_carry_out,
        'vipTier', v_vip_tier_key,
        'bonusMultiplier', v_multiplier,
        'basePoints', v_base_points,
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

  -- CRITICAL ACCOUNTING FIX: record exact allocation for debt offset so
  -- _loyalty_batch_available_points(biz, v_tx.id, v_tx.points) returns v_net_credit
  -- and prevents previously offset debt points from ever being redeemed twice.
  IF v_debt_offset > 0 THEN
    INSERT INTO public.loyalty_point_allocations (
      business_id, customer_id, branch_id, scope_key,
      source_tx_id, consumer_tx_id, allocation_type, points_consumed, created_by
    ) VALUES (
      p_business_id, p_customer_id, p_branch_id, v_scope_key,
      v_tx.id, v_tx.id, 'adjustment_debit', v_debt_offset, auth.uid()
    );
  END IF;

  UPDATE public.loyalty_customer_profiles
  SET current_balance = v_new_balance,
      lifetime_earned = COALESCE(lifetime_earned, 0) + v_points,
      point_debt = GREATEST(0, COALESCE(point_debt, 0) - v_debt_offset),
      pending_spend_carry = v_carry_out,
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
-- 5. Hardened loyalty_redeem_points:
--    * Computes v_invoice_payable from net pre-loyalty payable
--      (total + loyalty_discount_amount) instead of gross subtotal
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

  -- Server-authoritative net pre-loyalty payable amount (accounts for store discounts)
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
      COALESCE((v_sale_json->>'total')::NUMERIC, 0)
      + COALESCE((v_sale_json->>'loyalty_discount_amount')::NUMERIC, 0)
    );
  ELSE
    v_invoice_payable := GREATEST(0, COALESCE(p_invoice_total, 0));
  END IF;

  v_scope_key := CASE
    WHEN v_settings.scope = 'branch_specific' AND p_branch_id IS NOT NULL THEN p_branch_id::text
    ELSE 'business_wide'
  END;

  SELECT * INTO v_profile
  FROM public.loyalty_customer_profiles
  WHERE business_id = p_business_id AND customer_id = p_customer_id AND scope_key = v_scope_key
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Loyalty profile not found for customer in this scope';
  END IF;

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

  IF v_to_redeem < v_settings.min_redemption_points THEN
    RAISE EXCEPTION 'Minimum redemption is % points', v_settings.min_redemption_points;
  END IF;

  IF v_settings.max_redemption_points_per_invoice IS NOT NULL AND v_to_redeem > v_settings.max_redemption_points_per_invoice THEN
    RAISE EXCEPTION 'Maximum % points allowed per invoice', v_settings.max_redemption_points_per_invoice;
  END IF;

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

  PERFORM public.loyalty_expire_due_points(p_business_id, p_customer_id, v_scope_key);

  SELECT * INTO v_profile
  FROM public.loyalty_customer_profiles
  WHERE id = v_profile.id
  FOR UPDATE;

  IF v_profile.current_balance < v_to_redeem THEN
    RAISE EXCEPTION 'Insufficient non-expired loyalty points balance (available: %, requested: %).',
      v_profile.current_balance, v_to_redeem;
  END IF;

  v_new_balance := v_profile.current_balance - v_to_redeem;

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
-- 6. Hardened loyalty_redeem_reward (exact 7-param signature — zero DROP FUNCTION):
--    * Validates customer belongs to p_business_id
--    * Validates sale customer & branch match
--    * Uses net pre-loyalty payable (total + loyalty_discount_amount)
--    * Deducts points_cost atomically via profile-locked FIFO allocations so
--      fixed-cost rewards are NOT blocked by min_redemption_points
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
  v_settings public.loyalty_settings;
  v_scope_key TEXT;
  v_reward public.loyalty_rewards;
  v_existing public.loyalty_reward_redemptions;
  v_profile public.loyalty_customer_profiles;
  v_cust_uses INTEGER := 0;
  v_total_uses INTEGER := 0;
  v_discount NUMERIC(14,2) := 0;
  v_sale_json JSONB;
  v_purchase_amt NUMERIC(14,2);
  v_pts_cost NUMERIC(14,2);
  v_remaining NUMERIC(14,2);
  v_allocated_total NUMERIC(14,2) := 0;
  v_batch RECORD;
  v_available NUMERIC(14,2);
  v_take NUMERIC(14,2);
  v_new_balance NUMERIC(14,2);
  v_red_tx_id UUID;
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

  IF p_customer_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.customers WHERE id = p_customer_id AND business_id = p_business_id) THEN
      RAISE EXCEPTION 'Customer does not belong to this business.';
    END IF;
  END IF;

  SELECT * INTO v_existing
  FROM public.loyalty_reward_redemptions
  WHERE business_id = p_business_id AND reference_key = BTRIM(p_reference_key);
  IF FOUND THEN
    RETURN jsonb_build_object(
      'success', TRUE, 'idempotent_replay', TRUE,
      'redemption_id', v_existing.id,
      'discount_amount', v_existing.discount_amount,
      'points_spent', v_existing.points_spent
    );
  END IF;

  v_settings := public.loyalty_get_or_init_settings(p_business_id);
  IF NOT v_settings.enabled THEN
    RAISE EXCEPTION 'Loyalty program is currently disabled.';
  END IF;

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
    IF p_customer_id IS NOT NULL AND NULLIF(v_sale_json->>'customer_id', '') IS NOT NULL
       AND (v_sale_json->>'customer_id')::UUID <> p_customer_id THEN
      RAISE EXCEPTION 'Sale belongs to a different customer.';
    END IF;
    IF p_branch_id IS NOT NULL AND NULLIF(v_sale_json->>'branch_id', '') IS NOT NULL
       AND (v_sale_json->>'branch_id')::UUID <> p_branch_id THEN
      RAISE EXCEPTION 'Sale belongs to a different branch.';
    END IF;
    v_purchase_amt := GREATEST(
      0,
      COALESCE((v_sale_json->>'total')::NUMERIC, 0)
      + COALESCE((v_sale_json->>'loyalty_discount_amount')::NUMERIC, 0)
    );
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

  v_pts_cost := FLOOR(GREATEST(0, COALESCE(v_reward.points_cost, 0)));
  IF v_pts_cost > 0 THEN
    IF p_customer_id IS NULL THEN
      RAISE EXCEPTION 'Customer is required to redeem a points-based reward.';
    END IF;

    v_scope_key := CASE
      WHEN v_settings.scope = 'branch_specific' AND p_branch_id IS NOT NULL THEN p_branch_id::text
      ELSE 'business_wide'
    END;

    SELECT * INTO v_profile
    FROM public.loyalty_customer_profiles
    WHERE business_id = p_business_id AND customer_id = p_customer_id AND scope_key = v_scope_key
    FOR UPDATE;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Loyalty profile not found for customer in this scope.';
    END IF;

    PERFORM public.loyalty_expire_due_points(p_business_id, p_customer_id, v_scope_key);

    SELECT * INTO v_profile
    FROM public.loyalty_customer_profiles
    WHERE id = v_profile.id
    FOR UPDATE;

    IF v_profile.current_balance < v_pts_cost THEN
      RAISE EXCEPTION 'Insufficient non-expired loyalty points for this reward (available: %, required: %).',
        v_profile.current_balance, v_pts_cost;
    END IF;

    v_new_balance := v_profile.current_balance - v_pts_cost;

    INSERT INTO public.loyalty_transactions (
      business_id, customer_id, branch_id, scope_key, sale_id, reward_id, coupon_code,
      transaction_type, points, remaining_points, eligible_amount,
      rule_snapshot, balance_after, reference_key, reason, created_by
    ) VALUES (
      p_business_id, p_customer_id, p_branch_id, v_scope_key, p_sale_id, v_reward.id, v_reward.coupon_code,
      'redeem', -v_pts_cost, 0, v_discount,
      jsonb_build_object(
        'scope', v_settings.scope,
        'rewardId', v_reward.id,
        'discountAmount', v_discount,
        'invoicePayable', v_purchase_amt
      ),
      v_new_balance, 'reward-pts:' || BTRIM(p_reference_key), 'Redeemed reward: ' || v_reward.title, auth.uid()
    ) RETURNING id INTO v_red_tx_id;

    v_remaining := v_pts_cost;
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
        v_batch.id, v_red_tx_id, 'redeem', v_take, auth.uid()
      );
      v_allocated_total := v_allocated_total + v_take;
      v_remaining := v_remaining - v_take;
    END LOOP;

    IF v_allocated_total <> v_pts_cost THEN
      RAISE EXCEPTION 'FIFO reward point allocation incomplete (allocated: %, required: %). Transaction rolled back.',
        v_allocated_total, v_pts_cost;
    END IF;

    UPDATE public.loyalty_customer_profiles
    SET current_balance = v_new_balance,
        lifetime_redeemed = COALESCE(lifetime_redeemed, 0) + v_pts_cost,
        updated_at = NOW()
    WHERE id = v_profile.id;
  END IF;

  INSERT INTO public.loyalty_reward_redemptions (
    business_id, reward_id, customer_id, branch_id, sale_id,
    coupon_code, discount_amount, points_spent, reference_key, created_by
  ) VALUES (
    p_business_id, v_reward.id, p_customer_id, p_branch_id, p_sale_id,
    v_reward.coupon_code, v_discount, v_pts_cost, BTRIM(p_reference_key), auth.uid()
  ) RETURNING * INTO v_rec;

  UPDATE public.loyalty_rewards
  SET usage_count = COALESCE(usage_count, 0) + 1, updated_at = NOW()
  WHERE id = v_reward.id AND business_id = p_business_id;

  RETURN jsonb_build_object(
    'success', TRUE, 'idempotent_replay', FALSE,
    'redemption_id', v_rec.id, 'discount_amount', v_discount, 'points_spent', v_pts_cost
  );
END;
$$;

REVOKE ALL ON FUNCTION public.loyalty_redeem_reward(UUID, UUID, UUID, UUID, UUID, NUMERIC, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.loyalty_redeem_reward(UUID, UUID, UUID, UUID, UUID, NUMERIC, TEXT) TO authenticated, service_role;

NOTIFY pgrst, 'reload schema';
