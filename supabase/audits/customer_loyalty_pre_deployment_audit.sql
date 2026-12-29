-- =============================================================================
-- PROTIVA — Customer Loyalty: READ-ONLY Pre-Deployment Security & Data Audit SQL
-- =============================================================================
-- Run BEFORE applying:
--   1. supabase/migrations/20261225_customer_loyalty_program.sql
--   2. supabase/migrations/20261226_corrective_customer_loyalty_program.sql
--   3. supabase/migrations/20261229_customer_loyalty_production_hardening.sql
-- Strictly READ-ONLY (SELECT statements only — zero DDL/DML mutations).
-- =============================================================================

-- 1. Verify Existing Core & Loyalty Tables
SELECT
  t.table_name,
  (to_regclass('public.' || t.table_name) IS NOT NULL) AS exists_in_public
FROM (VALUES
  ('businesses'), ('branches'), ('business_users'), ('employees'),
  ('staff_branch_access'), ('customers'), ('sales'), ('sale_returns'),
  ('products'), ('loyalty_settings'), ('loyalty_customer_profiles'),
  ('loyalty_transactions'), ('loyalty_rewards'),
  ('loyalty_reward_redemptions'), ('loyalty_point_allocations')
) AS t(table_name)
ORDER BY t.table_name;

-- 2. Inspect Live Helper Definitions & search_path Pinning
SELECT
  p.proname,
  pg_get_function_identity_arguments(p.oid) AS args,
  p.prosecdef AS is_security_definer,
  p.proconfig AS search_path_config
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'is_business_owner_or_admin',
    'is_active_staff_member',
    'has_module_permission',
    'loyalty_can_access_branch'
  )
ORDER BY p.proname;

-- 3. Audit Cross-Business & Ownership Anomalies in Existing Loyalty Data (if tables exist)
SELECT 'profiles_cross_biz_customer' AS check_name, COUNT(*)::BIGINT AS cnt
FROM public.loyalty_customer_profiles lp
WHERE NOT EXISTS (SELECT 1 FROM public.customers c WHERE c.id = lp.customer_id AND c.business_id = lp.business_id)
UNION ALL
SELECT 'tx_cross_biz_customer', COUNT(*)::BIGINT
FROM public.loyalty_transactions lt
WHERE NOT EXISTS (SELECT 1 FROM public.customers c WHERE c.id = lt.customer_id AND c.business_id = lt.business_id)
UNION ALL
SELECT 'tx_cross_biz_sale', COUNT(*)::BIGINT
FROM public.loyalty_transactions lt
WHERE lt.sale_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.sales s WHERE s.id = lt.sale_id AND s.business_id = lt.business_id)
UNION ALL
SELECT 'tx_cross_biz_return', COUNT(*)::BIGINT
FROM public.loyalty_transactions lt
WHERE lt.return_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.sale_returns r WHERE r.id = lt.return_id AND r.business_id = lt.business_id)
UNION ALL
SELECT 'rewards_cross_biz_free_product', COUNT(*)::BIGINT
FROM public.loyalty_rewards rw
WHERE rw.free_product_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.products p WHERE p.id = rw.free_product_id AND p.business_id = rw.business_id)
UNION ALL
SELECT 'redemptions_cross_biz_customer', COUNT(*)::BIGINT
FROM public.loyalty_reward_redemptions rr
WHERE rr.customer_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.customers c WHERE c.id = rr.customer_id AND c.business_id = rr.business_id)
UNION ALL
SELECT 'redemptions_cross_biz_reward', COUNT(*)::BIGINT
FROM public.loyalty_reward_redemptions rr
WHERE NOT EXISTS (SELECT 1 FROM public.loyalty_rewards rw WHERE rw.id = rr.reward_id AND rw.business_id = rr.business_id);

-- 4. Audit Duplicate Earn Awards, Return Reversals, and Reference Keys
SELECT 'duplicate_earn_sale_payment' AS check_name, COUNT(*)::BIGINT AS cnt
FROM (
  SELECT business_id, sale_id, payment_id
  FROM public.loyalty_transactions
  WHERE transaction_type = 'earn' AND sale_id IS NOT NULL AND payment_id IS NOT NULL AND payment_id <> ''
  GROUP BY business_id, sale_id, payment_id
  HAVING COUNT(*) > 1
) d1
UNION ALL
SELECT 'duplicate_return_reversal', COUNT(*)::BIGINT
FROM (
  SELECT business_id, return_id
  FROM public.loyalty_transactions
  WHERE transaction_type IN ('return_reversal', 'void_reversal') AND return_id IS NOT NULL
  GROUP BY business_id, return_id
  HAVING COUNT(*) > 1
) d2
UNION ALL
SELECT 'duplicate_void_sale_reversal', COUNT(*)::BIGINT
FROM (
  SELECT business_id, sale_id
  FROM public.loyalty_transactions
  WHERE transaction_type = 'void_reversal' AND sale_id IS NOT NULL
  GROUP BY business_id, sale_id
  HAVING COUNT(*) > 1
) d3
UNION ALL
SELECT 'duplicate_reference_key_per_business', COUNT(*)::BIGINT
FROM (
  SELECT business_id, reference_key
  FROM public.loyalty_transactions
  GROUP BY business_id, reference_key
  HAVING COUNT(*) > 1
) d4;

-- 5. Audit Pre-20261229 Debt-Offset Rows Missing 'adjustment_debit' Allocation
SELECT
  COUNT(*)::BIGINT AS legacy_debt_offset_without_allocation
FROM public.loyalty_transactions lt
WHERE lt.transaction_type = 'earn'
  AND COALESCE((lt.rule_snapshot->>'debtOffset')::NUMERIC, 0) > 0
  AND NOT EXISTS (
    SELECT 1 FROM public.loyalty_point_allocations a
    WHERE a.business_id = lt.business_id
      AND a.source_tx_id = lt.id
      AND a.allocation_type = 'adjustment_debit'
  );

-- 6. Audit business_wide Profiles With NULL branch_id (Must Be Scoped Correctly via RLS)
SELECT
  COUNT(*)::BIGINT AS business_wide_null_branch_profiles
FROM public.loyalty_customer_profiles
WHERE scope_key = 'business_wide' AND branch_id IS NULL;

-- 7. Audit Non-Owner Staff With NULL branch_id (Fail-Closed Under Branch-Specific Mode)
SELECT
  COUNT(*)::BIGINT AS non_owner_null_branch_count
FROM public.business_users bu
WHERE bu.branch_id IS NULL
  AND LOWER(COALESCE(bu.role, '')) NOT IN ('owner', 'admin', 'super_admin');
