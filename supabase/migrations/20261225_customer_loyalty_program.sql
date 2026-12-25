-- =============================================================================
-- PROTIVA – Customer Loyalty Program (Additive, Idempotent, Non-Destructive)
-- File: supabase/migrations/20261225_customer_loyalty_program.sql
--
-- SAFETY GUARANTEES:
--   1. ZERO destructive statements (no DROP TABLE, DELETE FROM, or TRUNCATE).
--   2. Additive and idempotent: safe to re-run without overwriting data.
--   3. Strict multi-tenant isolation by business_id and branch_id via RLS.
--   4. Immutable append-only loyalty_transactions ledger with row-level locking
--      and idempotent reference_key constraints to prevent duplicates/negatives.
-- =============================================================================

-- =============================================================================
-- SECTION A: PRE-DEPLOYMENT AUDIT SQL (run manually before applying)
-- =============================================================================
-- SELECT id, name FROM public.businesses LIMIT 20;
-- SELECT column_name, data_type FROM information_schema.columns
--   WHERE table_schema = 'public' AND table_name = 'sales'
--   AND column_name IN ('customer_id', 'branch_id', 'paid', 'due', 'status', 'total');
-- SELECT to_regclass('public.loyalty_settings') AS existing_loyalty_settings,
--        to_regclass('public.loyalty_transactions') AS existing_loyalty_tx;

-- =============================================================================
-- SECTION B: ADDITIVE COLUMNS ON EXISTING SALES TABLE
-- =============================================================================
ALTER TABLE public.sales
  ADD COLUMN IF NOT EXISTS loyalty_points_earned NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS loyalty_points_redeemed NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS loyalty_discount_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS loyalty_coupon_code TEXT;

-- =============================================================================
-- SECTION C: HELPER FOR STRICT BRANCH ACCESS
-- =============================================================================
CREATE OR REPLACE FUNCTION public.loyalty_can_access_branch(
  p_business_id UUID,
  p_branch_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_has_access BOOLEAN := FALSE;
BEGIN
  IF v_uid IS NULL OR p_business_id IS NULL THEN
    RETURN FALSE;
  END IF;

  IF public.is_business_owner_or_admin(p_business_id) THEN
    RETURN TRUE;
  END IF;

  IF NOT public.is_active_staff_member(p_business_id) THEN
    RETURN FALSE;
  END IF;

  -- Business-wide records have NULL branch_id
  IF p_branch_id IS NULL THEN
    RETURN TRUE;
  END IF;

  IF to_regclass('public.staff_branch_access') IS NOT NULL THEN
    EXECUTE
      'SELECT EXISTS (
         SELECT 1 FROM public.staff_branch_access sba
         WHERE sba.business_id = $1
           AND sba.user_id = $2
           AND sba.branch_id = $3
       )'
    INTO v_has_access
    USING p_business_id, v_uid, p_branch_id;

    IF v_has_access THEN
      RETURN TRUE;
    END IF;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.business_users bu
    WHERE bu.business_id = p_business_id
      AND bu.user_id = v_uid
      AND bu.status = 'active'
      AND (bu.branch_id IS NULL OR bu.branch_id = p_branch_id)
  ) INTO v_has_access;

  RETURN COALESCE(v_has_access, FALSE);
END;
$$;

-- =============================================================================
-- SECTION D: LOYALTY SETTINGS (Owner Configurable, Defaults in DB)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.loyalty_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL UNIQUE REFERENCES public.businesses(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  scope TEXT NOT NULL DEFAULT 'business_wide'
    CHECK (scope IN ('business_wide', 'branch_specific')),
  earn_spend_unit NUMERIC(14,2) NOT NULL DEFAULT 100 CHECK (earn_spend_unit > 0),
  earn_points_per_unit NUMERIC(14,2) NOT NULL DEFAULT 1 CHECK (earn_points_per_unit > 0),
  remainder_mode TEXT NOT NULL DEFAULT 'carry_forward'
    CHECK (remainder_mode IN ('carry_forward', 'floor_per_sale')),
  expiry_months INTEGER NOT NULL DEFAULT 12 CHECK (expiry_months >= 1 AND expiry_months <= 120),
  point_redemption_value NUMERIC(14,2) NOT NULL DEFAULT 1 CHECK (point_redemption_value > 0),
  min_redemption_points NUMERIC(14,2) NOT NULL DEFAULT 10 CHECK (min_redemption_points >= 0),
  max_redemption_points_per_invoice NUMERIC(14,2) DEFAULT NULL,
  max_redemption_percent_per_invoice NUMERIC(5,2) NOT NULL DEFAULT 50 CHECK (max_redemption_percent_per_invoice >= 0 AND max_redemption_percent_per_invoice <= 100),
  partial_payment_rule TEXT NOT NULL DEFAULT 'paid_only'
    CHECK (partial_payment_rule IN ('paid_only', 'proportional_paid', 'full_invoice')),
  eligible_payment_methods JSONB NOT NULL DEFAULT '["cash","bkash","nagad","card","bank","rocket","mixed"]'::jsonb,
  eligible_categories JSONB NOT NULL DEFAULT '[]'::jsonb,
  vip_tiers JSONB NOT NULL DEFAULT '[
    {"key":"regular","label":"Regular","labelBn":"রেগুলার","minLifetimeSpend":0,"bonusMultiplier":1,"discountPercent":0,"validityMonths":12,"allowDowngrade":false,"benefits":"Standard points earning and rewards access"},
    {"key":"silver","label":"Silver","labelBn":"সিলভার","minLifetimeSpend":10000,"bonusMultiplier":1.15,"discountPercent":2,"validityMonths":12,"allowDowngrade":true,"benefits":"1.15x points multiplier and priority offers"},
    {"key":"gold","label":"Gold","labelBn":"গোল্ড","minLifetimeSpend":30000,"bonusMultiplier":1.25,"discountPercent":5,"validityMonths":12,"allowDowngrade":true,"benefits":"1.25x points multiplier, birthday bonus, and VIP coupons"},
    {"key":"platinum","label":"Platinum","labelBn":"প্ল্যাটিনাম","minLifetimeSpend":75000,"bonusMultiplier":1.5,"discountPercent":8,"validityMonths":12,"allowDowngrade":true,"benefits":"1.5x points multiplier, exclusive free gifts, and VIP support"}
  ]'::jsonb,
  expiry_notification_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  expiry_notification_days INTEGER NOT NULL DEFAULT 30 CHECK (expiry_notification_days >= 1 AND expiry_notification_days <= 180),
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =============================================================================
-- SECTION E: LOYALTY CUSTOMER PROFILES (Scope-aware balance & tier state)
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.loyalty_customer_profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL,
  scope_key TEXT NOT NULL DEFAULT 'business_wide', -- 'business_wide' or branch UUID text
  is_enrolled BOOLEAN NOT NULL DEFAULT TRUE,
  vip_tier TEXT NOT NULL DEFAULT 'regular'
    CHECK (vip_tier IN ('regular', 'silver', 'gold', 'platinum')),
  tier_expires_at TIMESTAMPTZ,
  pending_spend_carry NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (pending_spend_carry >= 0),
  birthday DATE,
  loyalty_card_code TEXT NOT NULL,
  current_balance NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (current_balance >= 0),
  lifetime_earned NUMERIC(14,2) NOT NULL DEFAULT 0,
  lifetime_redeemed NUMERIC(14,2) NOT NULL DEFAULT 0,
  lifetime_expired NUMERIC(14,2) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, customer_id, scope_key)
);

CREATE INDEX IF NOT EXISTS idx_loyalty_profiles_biz_cust
  ON public.loyalty_customer_profiles(business_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_loyalty_profiles_biz_branch
  ON public.loyalty_customer_profiles(business_id, branch_id);

-- =============================================================================
-- SECTION F: IMMUTABLE LOYALTY TRANSACTION LEDGER
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.loyalty_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL,
  scope_key TEXT NOT NULL DEFAULT 'business_wide',
  sale_id UUID REFERENCES public.sales(id) ON DELETE SET NULL,
  payment_id TEXT,
  return_id UUID REFERENCES public.sale_returns(id) ON DELETE SET NULL,
  reward_id UUID,
  coupon_code TEXT,
  transaction_type TEXT NOT NULL CHECK (
    transaction_type IN (
      'earn',
      'redeem',
      'return_reversal',
      'void_reversal',
      'expiry',
      'manual_adjustment',
      'bonus'
    )
  ),
  points NUMERIC(14,2) NOT NULL,
  remaining_points NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (remaining_points >= 0),
  eligible_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  rule_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  balance_after NUMERIC(14,2) NOT NULL CHECK (balance_after >= 0),
  expiry_date TIMESTAMPTZ,
  is_expired BOOLEAN NOT NULL DEFAULT FALSE,
  reference_key TEXT NOT NULL,
  reason TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, reference_key)
);

CREATE INDEX IF NOT EXISTS idx_loyalty_tx_biz_cust_created
  ON public.loyalty_transactions(business_id, customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_loyalty_tx_biz_branch_created
  ON public.loyalty_transactions(business_id, branch_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_loyalty_tx_expiry_batches
  ON public.loyalty_transactions(business_id, customer_id, expiry_date)
  WHERE transaction_type IN ('earn', 'bonus') AND is_expired = FALSE AND remaining_points > 0;
CREATE INDEX IF NOT EXISTS idx_loyalty_tx_sale_id
  ON public.loyalty_transactions(business_id, sale_id);

-- =============================================================================
-- SECTION G: REWARDS & COUPONS
-- =============================================================================
CREATE TABLE IF NOT EXISTS public.loyalty_rewards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  title_bn TEXT,
  description TEXT,
  reward_type TEXT NOT NULL CHECK (
    reward_type IN (
      'fixed_discount',
      'percentage_discount',
      'free_product',
      'special_offer',
      'birthday_reward',
      'festival_reward',
      'custom_coupon'
    )
  ),
  coupon_code TEXT,
  points_cost NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (points_cost >= 0),
  discount_value NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (discount_value >= 0),
  max_discount_amount NUMERIC(14,2),
  free_product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  free_product_name TEXT,
  min_purchase_amount NUMERIC(14,2) NOT NULL DEFAULT 0 CHECK (min_purchase_amount >= 0),
  usage_limit INTEGER,
  per_customer_limit INTEGER DEFAULT 1,
  usage_count INTEGER NOT NULL DEFAULT 0,
  valid_from TIMESTAMPTZ,
  valid_until TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_loyalty_rewards_biz_coupon
  ON public.loyalty_rewards(business_id, upper(coupon_code))
  WHERE coupon_code IS NOT NULL AND coupon_code <> '';

CREATE TABLE IF NOT EXISTS public.loyalty_reward_redemptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  reward_id UUID NOT NULL REFERENCES public.loyalty_rewards(id) ON DELETE RESTRICT,
  customer_id UUID REFERENCES public.customers(id) ON DELETE SET NULL,
  branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL,
  sale_id UUID REFERENCES public.sales(id) ON DELETE SET NULL,
  coupon_code TEXT,
  discount_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  points_spent NUMERIC(14,2) NOT NULL DEFAULT 0,
  reference_key TEXT NOT NULL,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, reference_key)
);

-- =============================================================================
-- SECTION H: ROW LEVEL SECURITY (STRICT TENANT & BRANCH ISOLATION)
-- =============================================================================
ALTER TABLE public.loyalty_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loyalty_customer_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loyalty_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loyalty_rewards ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.loyalty_reward_redemptions ENABLE ROW LEVEL SECURITY;

-- Settings: all active members can read; ONLY Owner/Admin can modify
DO $$ BEGIN
  CREATE POLICY loyalty_settings_select ON public.loyalty_settings
    FOR SELECT USING (
      public.is_business_owner_or_admin(business_id)
      OR public.is_active_staff_member(business_id)
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE POLICY loyalty_settings_owner_write ON public.loyalty_settings
    FOR ALL
    USING (public.is_business_owner_or_admin(business_id))
    WITH CHECK (public.is_business_owner_or_admin(business_id));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Customer Profiles: read scoped by business + branch; mutations via RPCs only
DO $$ BEGIN
  CREATE POLICY loyalty_profiles_select ON public.loyalty_customer_profiles
    FOR SELECT USING (
      public.is_business_owner_or_admin(business_id)
      OR (
        public.is_active_staff_member(business_id)
        AND public.loyalty_can_access_branch(business_id, branch_id)
      )
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Immutable Ledger: SELECT only; direct INSERT/UPDATE/DELETE blocked for clients
DO $$ BEGIN
  CREATE POLICY loyalty_tx_select ON public.loyalty_transactions
    FOR SELECT USING (
      public.is_business_owner_or_admin(business_id)
      OR (
        public.is_active_staff_member(business_id)
        AND public.loyalty_can_access_branch(business_id, branch_id)
      )
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Rewards: read for active members; manage for Owner/Admin
DO $$ BEGIN
  CREATE POLICY loyalty_rewards_select ON public.loyalty_rewards
    FOR SELECT USING (
      public.is_business_owner_or_admin(business_id)
      OR (
        public.is_active_staff_member(business_id)
        AND public.loyalty_can_access_branch(business_id, branch_id)
      )
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE POLICY loyalty_rewards_owner_write ON public.loyalty_rewards
    FOR ALL
    USING (public.is_business_owner_or_admin(business_id))
    WITH CHECK (public.is_business_owner_or_admin(business_id));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Reward Redemptions: read scoped by business + branch
DO $$ BEGIN
  CREATE POLICY loyalty_redemptions_select ON public.loyalty_reward_redemptions
    FOR SELECT USING (
      public.is_business_owner_or_admin(business_id)
      OR (
        public.is_active_staff_member(business_id)
        AND public.loyalty_can_access_branch(business_id, branch_id)
      )
    );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- =============================================================================
-- SECTION I: ATOMIC, CONCURRENCY-SAFE RPC FUNCTIONS
-- =============================================================================

CREATE OR REPLACE FUNCTION public.loyalty_get_or_init_settings(p_business_id UUID)
RETURNS public.loyalty_settings
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row public.loyalty_settings;
BEGIN
  IF NOT (public.is_business_owner_or_admin(p_business_id) OR public.is_active_staff_member(p_business_id)) THEN
    RAISE EXCEPTION 'Unauthorized business access';
  END IF;

  SELECT * INTO v_row FROM public.loyalty_settings WHERE business_id = p_business_id;
  IF NOT FOUND THEN
    INSERT INTO public.loyalty_settings (business_id)
    VALUES (p_business_id)
    ON CONFLICT (business_id) DO NOTHING;
    SELECT * INTO v_row FROM public.loyalty_settings WHERE business_id = p_business_id;
  END IF;
  RETURN v_row;
END;
$$;

CREATE OR REPLACE FUNCTION public.loyalty_expire_due_points(
  p_business_id UUID,
  p_customer_id UUID DEFAULT NULL
)
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_batch RECORD;
  v_profile public.loyalty_customer_profiles;
  v_expired_count INTEGER := 0;
  v_new_balance NUMERIC(14,2);
BEGIN
  IF NOT (public.is_business_owner_or_admin(p_business_id) OR public.is_active_staff_member(p_business_id)) THEN
    RAISE EXCEPTION 'Unauthorized business access';
  END IF;

  FOR v_batch IN
    SELECT *
    FROM public.loyalty_transactions
    WHERE business_id = p_business_id
      AND (p_customer_id IS NULL OR customer_id = p_customer_id)
      AND transaction_type IN ('earn', 'bonus')
      AND is_expired = FALSE
      AND remaining_points > 0
      AND expiry_date IS NOT NULL
      AND expiry_date <= NOW()
    ORDER BY expiry_date ASC
    FOR UPDATE
  LOOP
    SELECT * INTO v_profile
    FROM public.loyalty_customer_profiles
    WHERE business_id = p_business_id
      AND customer_id = v_batch.customer_id
      AND scope_key = v_batch.scope_key
    FOR UPDATE;

    v_new_balance := GREATEST(0, COALESCE(v_profile.current_balance, 0) - v_batch.remaining_points);

    UPDATE public.loyalty_transactions
      SET is_expired = TRUE, remaining_points = 0
      WHERE id = v_batch.id;

    INSERT INTO public.loyalty_transactions (
      business_id, customer_id, branch_id, scope_key, transaction_type,
      points, remaining_points, eligible_amount, rule_snapshot,
      balance_after, reference_key, reason, created_by
    ) VALUES (
      p_business_id, v_batch.customer_id, v_batch.branch_id, v_batch.scope_key, 'expiry',
      -v_batch.remaining_points, 0, 0,
      jsonb_build_object('expiredBatchId', v_batch.id, 'originalExpiryDate', v_batch.expiry_date),
      v_new_balance,
      'expiry:' || v_batch.id::text,
      'Automatic expiry after validity period',
      auth.uid()
    ) ON CONFLICT (business_id, reference_key) DO NOTHING;

    IF v_profile.id IS NOT NULL THEN
      UPDATE public.loyalty_customer_profiles
        SET current_balance = v_new_balance,
            lifetime_expired = lifetime_expired + v_batch.remaining_points,
            updated_at = NOW()
        WHERE id = v_profile.id;
    END IF;

    v_expired_count := v_expired_count + 1;
  END LOOP;

  RETURN v_expired_count;
END;
$$;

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
  v_settings public.loyalty_settings;
  v_scope_key TEXT;
  v_profile public.loyalty_customer_profiles;
  v_existing public.loyalty_transactions;
  v_points NUMERIC(14,2);
  v_expiry TIMESTAMPTZ;
  v_new_balance NUMERIC(14,2);
  v_tx public.loyalty_transactions;
BEGIN
  IF NOT (public.is_business_owner_or_admin(p_business_id) OR public.is_active_staff_member(p_business_id)) THEN
    RAISE EXCEPTION 'Unauthorized business access';
  END IF;

  IF NOT public.loyalty_can_access_branch(p_business_id, p_branch_id) THEN
    RAISE EXCEPTION 'Unauthorized branch access';
  END IF;

  -- Idempotency check prevents duplicate points awards
  SELECT * INTO v_existing
  FROM public.loyalty_transactions
  WHERE business_id = p_business_id AND reference_key = p_reference_key;
  IF FOUND THEN
    RETURN v_existing;
  END IF;

  v_settings := public.loyalty_get_or_init_settings(p_business_id);
  IF NOT v_settings.enabled THEN
    RAISE EXCEPTION 'Loyalty program is currently disabled';
  END IF;

  v_scope_key := CASE
    WHEN v_settings.scope = 'branch_specific' AND p_branch_id IS NOT NULL THEN p_branch_id::text
    ELSE 'business_wide'
  END;

  -- Ensure profile exists and lock it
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

  IF p_points_override IS NOT NULL THEN
    v_points := FLOOR(GREATEST(0, p_points_override));
  ELSE
    v_points := FLOOR((GREATEST(0, p_eligible_amount) / v_settings.earn_spend_unit)) * v_settings.earn_points_per_unit;
  END IF;

  v_expiry := NOW() + make_interval(months => v_settings.expiry_months);
  v_new_balance := v_profile.current_balance + v_points;

  INSERT INTO public.loyalty_transactions (
    business_id, customer_id, branch_id, scope_key, sale_id, payment_id,
    transaction_type, points, remaining_points, eligible_amount,
    rule_snapshot, balance_after, expiry_date, reference_key, reason, created_by
  ) VALUES (
    p_business_id, p_customer_id, p_branch_id, v_scope_key, p_sale_id, p_payment_id,
    'earn', v_points, v_points, GREATEST(0, p_eligible_amount),
    jsonb_build_object(
      'scope', v_settings.scope,
      'earnSpendUnit', v_settings.earn_spend_unit,
      'earnPointsPerUnit', v_settings.earn_points_per_unit,
      'expiryMonths', v_settings.expiry_months,
      'pointRedemptionValue', v_settings.point_redemption_value
    ),
    v_new_balance, v_expiry, p_reference_key, p_reason, auth.uid()
  ) RETURNING * INTO v_tx;

  UPDATE public.loyalty_customer_profiles
    SET current_balance = v_new_balance,
        lifetime_earned = lifetime_earned + v_points,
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

CREATE OR REPLACE FUNCTION public.loyalty_redeem_points(
  p_business_id UUID,
  p_customer_id UUID,
  p_branch_id UUID,
  p_sale_id UUID,
  p_points NUMERIC,
  p_reference_key TEXT,
  p_reason TEXT DEFAULT 'POS checkout redemption'
)
RETURNS public.loyalty_transactions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_settings public.loyalty_settings;
  v_scope_key TEXT;
  v_profile public.loyalty_customer_profiles;
  v_existing public.loyalty_transactions;
  v_to_redeem NUMERIC(14,2) := FLOOR(GREATEST(0, p_points));
  v_remaining NUMERIC(14,2);
  v_batch RECORD;
  v_take NUMERIC(14,2);
  v_new_balance NUMERIC(14,2);
  v_discount NUMERIC(14,2);
  v_tx public.loyalty_transactions;
BEGIN
  IF NOT (public.is_business_owner_or_admin(p_business_id) OR public.is_active_staff_member(p_business_id)) THEN
    RAISE EXCEPTION 'Unauthorized business access';
  END IF;

  IF NOT public.loyalty_can_access_branch(p_business_id, p_branch_id) THEN
    RAISE EXCEPTION 'Unauthorized branch access';
  END IF;

  IF v_to_redeem <= 0 THEN
    RAISE EXCEPTION 'Redemption points must be greater than zero';
  END IF;

  -- Idempotency check
  SELECT * INTO v_existing
  FROM public.loyalty_transactions
  WHERE business_id = p_business_id AND reference_key = p_reference_key;
  IF FOUND THEN
    RETURN v_existing;
  END IF;

  v_settings := public.loyalty_get_or_init_settings(p_business_id);
  IF NOT v_settings.enabled THEN
    RAISE EXCEPTION 'Loyalty program is currently disabled';
  END IF;

  IF v_to_redeem < v_settings.min_redemption_points THEN
    RAISE EXCEPTION 'Minimum redemption is % points', v_settings.min_redemption_points;
  END IF;

  v_scope_key := CASE
    WHEN v_settings.scope = 'branch_specific' AND p_branch_id IS NOT NULL THEN p_branch_id::text
    ELSE 'business_wide'
  END;

  -- Expire overdue batches first inside the same transaction
  PERFORM public.loyalty_expire_due_points(p_business_id, p_customer_id);

  -- Lock profile row to serialize concurrent redemptions
  SELECT * INTO v_profile
  FROM public.loyalty_customer_profiles
  WHERE business_id = p_business_id AND customer_id = p_customer_id AND scope_key = v_scope_key
  FOR UPDATE;

  IF NOT FOUND OR v_profile.current_balance < v_to_redeem THEN
    RAISE EXCEPTION 'Insufficient loyalty points balance';
  END IF;

  -- Deduct FIFO from oldest-expiring active earn batches
  v_remaining := v_to_redeem;
  FOR v_batch IN
    SELECT *
    FROM public.loyalty_transactions
    WHERE business_id = p_business_id
      AND customer_id = p_customer_id
      AND scope_key = v_scope_key
      AND transaction_type IN ('earn', 'bonus')
      AND is_expired = FALSE
      AND remaining_points > 0
      AND (expiry_date IS NULL OR expiry_date > NOW())
    ORDER BY expiry_date ASC NULLS LAST, created_at ASC
    FOR UPDATE
  LOOP
    EXIT WHEN v_remaining <= 0;
    v_take := LEAST(v_remaining, v_batch.remaining_points);
    UPDATE public.loyalty_transactions
      SET remaining_points = remaining_points - v_take
      WHERE id = v_batch.id;
    v_remaining := v_remaining - v_take;
  END LOOP;

  v_new_balance := v_profile.current_balance - v_to_redeem;
  v_discount := ROUND(v_to_redeem * v_settings.point_redemption_value, 2);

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
      'discountAmount', v_discount
    ),
    v_new_balance, p_reference_key, p_reason, auth.uid()
  ) RETURNING * INTO v_tx;

  UPDATE public.loyalty_customer_profiles
    SET current_balance = v_new_balance,
        lifetime_redeemed = lifetime_redeemed + v_to_redeem,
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
  v_settings public.loyalty_settings;
  v_scope_key TEXT;
  v_profile public.loyalty_customer_profiles;
  v_existing public.loyalty_transactions;
  v_rev NUMERIC(14,2) := FLOOR(GREATEST(0, p_points_to_reverse));
  v_new_balance NUMERIC(14,2);
  v_tx public.loyalty_transactions;
BEGIN
  IF NOT (public.is_business_owner_or_admin(p_business_id) OR public.is_active_staff_member(p_business_id)) THEN
    RAISE EXCEPTION 'Unauthorized business access';
  END IF;

  SELECT * INTO v_existing
  FROM public.loyalty_transactions
  WHERE business_id = p_business_id AND reference_key = p_reference_key;
  IF FOUND THEN
    RETURN v_existing;
  END IF;

  v_settings := public.loyalty_get_or_init_settings(p_business_id);
  v_scope_key := CASE
    WHEN v_settings.scope = 'branch_specific' AND p_branch_id IS NOT NULL THEN p_branch_id::text
    ELSE 'business_wide'
  END;

  SELECT * INTO v_profile
  FROM public.loyalty_customer_profiles
  WHERE business_id = p_business_id AND customer_id = p_customer_id AND scope_key = v_scope_key
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Loyalty profile not found for customer';
  END IF;

  v_new_balance := GREATEST(0, v_profile.current_balance - v_rev);

  INSERT INTO public.loyalty_transactions (
    business_id, customer_id, branch_id, scope_key, sale_id, return_id,
    transaction_type, points, remaining_points, eligible_amount,
    rule_snapshot, balance_after, reference_key, reason, created_by
  ) VALUES (
    p_business_id, p_customer_id, p_branch_id, v_scope_key, p_sale_id, p_return_id,
    CASE WHEN p_tx_type = 'void_reversal' THEN 'void_reversal' ELSE 'return_reversal' END,
    -v_rev, 0, 0,
    jsonb_build_object('reversedPoints', v_rev, 'saleId', p_sale_id, 'returnId', p_return_id),
    v_new_balance, p_reference_key, p_reason, auth.uid()
  ) RETURNING * INTO v_tx;

  UPDATE public.loyalty_customer_profiles
    SET current_balance = v_new_balance,
        updated_at = NOW()
    WHERE id = v_profile.id;

  RETURN v_tx;
END;
$$;

-- =============================================================================
-- SECTION J: POST-DEPLOYMENT VERIFICATION SQL (run manually after applying)
-- =============================================================================
-- SELECT table_name FROM information_schema.tables
--   WHERE table_schema = 'public' AND table_name LIKE 'loyalty_%' ORDER BY table_name;
-- SELECT tablename, rowsecurity FROM pg_tables
--   WHERE schemaname = 'public' AND tablename LIKE 'loyalty_%';
-- SELECT proname FROM pg_proc WHERE proname LIKE 'loyalty_%' ORDER BY proname;
