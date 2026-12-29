-- =============================================================================
-- PROTIVA — Customer Loyalty: READ-ONLY Post-Deployment Verification SQL
-- =============================================================================
-- Run AFTER applying:
--   1. supabase/migrations/20261225_customer_loyalty_program.sql
--   2. supabase/migrations/20261226_corrective_customer_loyalty_program.sql
--   3. supabase/migrations/20261229_customer_loyalty_production_hardening.sql
-- Strictly READ-ONLY (SELECT statements only — zero DDL/DML mutations).
-- =============================================================================

-- 1. Confirm All 6 Loyalty Tables Exist with RLS Enabled
SELECT
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN (
    'loyalty_settings',
    'loyalty_customer_profiles',
    'loyalty_transactions',
    'loyalty_point_allocations',
    'loyalty_rewards',
    'loyalty_reward_redemptions'
  )
ORDER BY c.relname;

-- 2. Confirm Immutability & Cross-Entity Ownership Triggers Exist
SELECT
  event_object_table AS table_name,
  trigger_name,
  action_timing,
  string_agg(event_manipulation, ', ' ORDER BY event_manipulation) AS events
FROM information_schema.triggers
WHERE trigger_schema = 'public'
  AND trigger_name LIKE 'trg_loyalty_%'
GROUP BY event_object_table, trigger_name, action_timing
ORDER BY event_object_table, trigger_name;

-- 3. Confirm RESTRICTIVE Policies Include SELECT Guards for Scoped Access & Write/Delete Guards
SELECT
  tablename,
  policyname,
  permissive,
  cmd,
  qual,
  with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename LIKE 'loyalty_%'
  AND permissive = 'RESTRICTIVE'
ORDER BY tablename, cmd, policyname;

-- 4. Confirm All Loyalty RPCs Pin search_path = public, Block anon, and Match Expected Signatures
SELECT
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS args,
  p.prosecdef AS is_security_definer,
  p.proconfig AS search_path_config,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_exec,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_can_exec
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    '_loyalty_check_branch_access',
    'loyalty_can_access_branch',
    'loyalty_can_manage_branch',
    'loyalty_get_or_init_settings',
    '_loyalty_batch_available_points',
    'loyalty_expire_due_points',
    'loyalty_earn_points',
    'loyalty_redeem_points',
    'loyalty_reverse_points',
    'loyalty_redeem_reward'
  )
ORDER BY p.proname;

-- 5. Confirm Zero Overloaded Duplicate loyalty_redeem_reward Signatures
--    (Expect count = 1, args = p_business_id uuid, p_reward_id uuid, p_customer_id uuid,
--     p_branch_id uuid, p_sale_id uuid, p_purchase_total numeric, p_reference_key text)
SELECT
  COUNT(*)::BIGINT AS loyalty_redeem_reward_overload_count
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname = 'loyalty_redeem_reward';

-- 6. Verify Unique Idempotency & Duplicate Prevention Indexes
SELECT
  t.relname AS table_name,
  i.relname AS index_name,
  pg_get_indexdef(i.oid) AS index_def
FROM pg_index ix
JOIN pg_class t ON t.oid = ix.indrelid
JOIN pg_class i ON i.oid = ix.indexrelid
JOIN pg_namespace n ON n.oid = t.relnamespace
WHERE n.nspname = 'public'
  AND ix.indisunique = TRUE
  AND t.relname IN ('loyalty_transactions', 'loyalty_point_allocations', 'loyalty_customer_profiles', 'loyalty_reward_redemptions')
ORDER BY t.relname, i.relname;

-- 7. Accounting Reconciliation Checks (Expect 0 for every row)
SELECT
  'negative_profile_balances' AS check_name,
  COUNT(*)::BIGINT AS issue_count
FROM public.loyalty_customer_profiles
WHERE current_balance < 0
UNION ALL
SELECT
  'over_allocated_earn_batches',
  COUNT(*)::BIGINT
FROM (
  SELECT src.id, src.points, COALESCE(SUM(a.points_consumed), 0) AS total_consumed
  FROM public.loyalty_transactions src
  LEFT JOIN public.loyalty_point_allocations a ON a.source_tx_id = src.id
  WHERE src.transaction_type IN ('earn', 'bonus')
  GROUP BY src.id, src.points
  HAVING COALESCE(SUM(a.points_consumed), 0) > src.points
) over_alloc
UNION ALL
SELECT
  'debt_offset_missing_adjustment_debit_alloc',
  COUNT(*)::BIGINT
FROM public.loyalty_transactions lt
WHERE lt.transaction_type = 'earn'
  AND COALESCE((lt.rule_snapshot->>'debtOffset')::NUMERIC, 0) > 0
  AND NOT EXISTS (
    SELECT 1 FROM public.loyalty_point_allocations a
    WHERE a.business_id = lt.business_id
      AND a.source_tx_id = lt.id
      AND a.allocation_type = 'adjustment_debit'
  )
UNION ALL
SELECT
  'settings_missing_vip_tiers',
  COUNT(*)::BIGINT
FROM public.loyalty_settings
WHERE vip_tiers IS NULL OR jsonb_typeof(vip_tiers) <> 'array' OR jsonb_array_length(vip_tiers) = 0;

-- 8. Verify Default Business Configuration Rules (BDT 100 = 1 pt, 12 months expiry)
SELECT
  business_id,
  enabled,
  scope,
  earn_spend_unit,
  earn_points_per_unit,
  remainder_mode,
  expiry_months,
  point_redemption_value,
  min_redemption_points,
  max_redemption_percent_per_invoice,
  reversal_shortfall_policy,
  jsonb_array_length(COALESCE(vip_tiers, '[]'::jsonb)) AS vip_tier_count
FROM public.loyalty_settings
ORDER BY updated_at DESC
LIMIT 20;
