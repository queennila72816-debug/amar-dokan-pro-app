-- =============================================================================
-- PROTIVA — Customer Loyalty: READ-ONLY Post-Deployment Verification SQL
-- =============================================================================
-- Run AFTER applying supabase/migrations/20261226_corrective_customer_loyalty_program.sql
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

-- 3. Confirm RESTRICTIVE Write/Delete Guards on Immutable Tables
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

-- 4. Confirm All Loyalty RPCs Pin search_path = public and Block anon Execution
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

-- 5. Verify Unique Idempotency & Duplicate Prevention Indexes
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

-- 6. Accounting Reconciliation Check: Profile Balance & Negative Balance Check (Expect 0 negatives)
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
) over_alloc;
