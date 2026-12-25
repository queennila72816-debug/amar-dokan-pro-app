-- ============================================================================
-- PROTIVA — Smart Stock Intelligence: READ-ONLY RLS & Isolation Verification
-- ============================================================================
-- Strictly READ-ONLY catalog inspection (plus commented staging rollback test).
-- ============================================================================

-- 1. List All Policies on SSI Tables (Confirm permissive + RESTRICTIVE guards & WITH CHECK)
SELECT
  tablename,
  policyname,
  permissive,
  cmd,
  roles,
  qual AS using_expr,
  with_check AS with_check_expr
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'purchase_orders',
    'purchase_order_items',
    'purchase_order_receipts',
    'stock_transfer_drafts',
    'stock_intelligence_alerts',
    'stock_audit_sessions',
    'stock_audit_items'
  )
ORDER BY tablename, cmd, permissive, policyname;

-- 2. Flag Any UPDATE Policy Missing WITH CHECK (Expect 0 rows!)
SELECT
  tablename,
  policyname,
  cmd,
  permissive
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'purchase_orders',
    'purchase_order_items',
    'purchase_order_receipts',
    'stock_transfer_drafts',
    'stock_intelligence_alerts',
    'stock_audit_sessions',
    'stock_audit_items'
  )
  AND cmd = 'UPDATE'
  AND (with_check IS NULL OR BTRIM(with_check) = '');

-- 3. Confirm Explicit RESTRICTIVE DELETE Deny Policies Exist on All 7 Tables (Expect 7 rows!)
SELECT
  tablename,
  policyname,
  permissive,
  cmd,
  qual
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'purchase_orders',
    'purchase_order_items',
    'purchase_order_receipts',
    'stock_transfer_drafts',
    'stock_intelligence_alerts',
    'stock_audit_sessions',
    'stock_audit_items'
  )
  AND cmd = 'DELETE'
  AND permissive = 'RESTRICTIVE'
ORDER BY tablename;

-- 4. Flag Any Permissive DELETE Policy on SSI Tables (Expect 0 rows!)
SELECT
  tablename,
  policyname,
  roles,
  qual
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN (
    'purchase_orders',
    'purchase_order_items',
    'purchase_order_receipts',
    'stock_transfer_drafts',
    'stock_intelligence_alerts',
    'stock_audit_sessions',
    'stock_audit_items'
  )
  AND cmd IN ('DELETE', 'ALL')
  AND permissive = 'PERMISSIVE';

-- 5. Confirm Branch Authorization Helper Grants (Must NOT be executable by anon/PUBLIC)
SELECT
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS args,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_exec,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_can_exec,
  has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_can_exec,
  p.prosecdef AS is_security_definer,
  p.proconfig AS search_path_config
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    '_ssi_check_branch_access',
    'ssi_can_access_branch',
    'ssi_can_manage_branch',
    '_ssi_assert_rpc_access'
  )
ORDER BY p.proname;

-- 6. Confirm Non-Owner NULL branch_id Users Do Not Receive Implicit Branch Access
--    (Inspect count of staff users who have ZERO staff_branch_access rows AND NULL branch_id
--     in both employees and business_users — they will be DENIED fail-closed until assigned!)
SELECT
  bu.business_id,
  bu.user_id,
  bu.role,
  bu.status
FROM public.business_users bu
WHERE bu.branch_id IS NULL
  AND LOWER(COALESCE(bu.role, '')) NOT IN ('owner', 'admin', 'super_admin')
  AND NOT EXISTS (
    SELECT 1 FROM public.employees e
    WHERE e.business_id = bu.business_id
      AND e.user_id = bu.user_id
      AND e.branch_id IS NOT NULL
  )
  AND (
    to_regclass('public.staff_branch_access') IS NULL
    OR NOT EXISTS (
      SELECT 1 FROM public.staff_branch_access sba
      WHERE sba.business_id = bu.business_id
        AND sba.user_id = bu.user_id
    )
  );

-- ============================================================================
-- 7. OPTIONAL STAGING-ONLY TRANSACTIONAL TEST HARNESS (Commented Out)
--    Replace placeholder UUIDs on a staging DB; always ends with ROLLBACK.
-- ============================================================================
/*
BEGIN;
  -- Test as Branch-A-only staff member
  SET LOCAL ROLE authenticated;
  SELECT set_config('request.jwt.claims', json_build_object(
    'sub', '<STAFF_BRANCH_A_USER_UUID>',
    'role', 'authenticated'
  )::TEXT, TRUE);

  -- Expect TRUE for assigned Branch A, FALSE for Branch B, FALSE for Business B's branch
  SELECT
    public.ssi_can_access_branch('<BIZ_A_UUID>', '<BRANCH_A_UUID>') AS own_branch_read,
    public.ssi_can_access_branch('<BIZ_A_UUID>', '<BRANCH_B_UUID>') AS other_branch_read,
    public.ssi_can_access_branch('<BIZ_B_UUID>', '<BRANCH_OTHER_BIZ_UUID>') AS cross_biz_read,
    public.ssi_can_access_branch('<BIZ_A_UUID>', NULL) AS null_branch_read;
ROLLBACK;
*/
