-- ============================================================================
-- PROTIVA — Smart Stock Intelligence: READ-ONLY Pre-Deployment Schema Audit
-- ============================================================================
-- Run BEFORE applying supabase/migrations/20261225_smart_stock_intelligence.sql
-- Strictly READ-ONLY (SELECT statements only — zero DDL/DML mutations).
-- ============================================================================

-- 1. Required Core Tables & Optional Branch Access Table
SELECT
  t.table_name,
  (to_regclass('public.' || t.table_name) IS NOT NULL) AS exists_in_public
FROM (VALUES
  ('businesses'),
  ('branches'),
  ('business_users'),
  ('employees'),
  ('staff_branch_access'),
  ('suppliers'),
  ('products'),
  ('product_variants'),
  ('purchases'),
  ('purchase_items'),
  ('stock_movements'),
  ('stock_transfers'),
  ('purchase_orders'),
  ('purchase_order_items'),
  ('purchase_order_receipts'),
  ('stock_transfer_drafts'),
  ('stock_intelligence_alerts'),
  ('stock_audit_sessions'),
  ('stock_audit_items')
) AS t(table_name)
ORDER BY t.table_name;

-- 2. Required Columns & Exact Types on Core + SSI-Extended Tables
SELECT
  table_name,
  column_name,
  data_type,
  is_nullable,
  column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN (
    'businesses', 'branches', 'business_users', 'employees',
    'staff_branch_access', 'products', 'product_variants',
    'purchases', 'purchase_items', 'stock_movements', 'stock_transfers'
  )
  AND column_name IN (
    'id', 'business_id', 'branch_id', 'user_id', 'role', 'role_key',
    'status', 'account_status', 'is_active', 'can_view', 'can_manage',
    'revoked_at', 'invoice_number', 'received_at', 'expected_delivery_date',
    'variant_id', 'unit_cost', 'receipt_date', 'target_product_id',
    'target_variant_id', 'approved_by', 'approved_at', 'reference'
  )
ORDER BY table_name, column_name;

-- 3. Inspect Existing Authorization Helper Signatures & SECURITY DEFINER Flags
SELECT
  n.nspname AS schema_name,
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS args,
  p.prosecdef AS is_security_definer,
  p.proconfig AS function_config
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'is_business_owner_or_admin',
    'is_active_staff_member',
    'has_module_permission',
    'assert_caller_business_permission',
    'is_business_operational',
    'is_platform_admin',
    'ssi_can_access_branch',
    'ssi_can_manage_branch'
  )
ORDER BY p.proname, args;

-- 4. Inspect Actual Source of Existing Authorization Helpers (Review Manually!)
SELECT
  p.proname,
  pg_get_functiondef(p.oid) AS definition
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'is_business_owner_or_admin',
    'is_active_staff_member',
    'has_module_permission'
  )
ORDER BY p.proname;

-- 5. Audit Non-Owner Staff with NULL branch_id (Must NOT get implicit all-branch access!)
SELECT
  'business_users_null_branch_non_admin' AS audit_check,
  COUNT(*)::BIGINT AS row_count
FROM public.business_users bu
WHERE bu.branch_id IS NULL
  AND LOWER(COALESCE(bu.role, '')) NOT IN ('owner', 'admin', 'super_admin')
UNION ALL
SELECT
  'business_users_null_branch_total',
  COUNT(*)::BIGINT
FROM public.business_users bu
WHERE bu.branch_id IS NULL;

-- 6. Audit Purchases: NULL received_at, NULL branch_id, & Duplicate/Ambiguous invoice_number
SELECT
  'purchases_total' AS audit_check,
  COUNT(*)::BIGINT AS row_count
FROM public.purchases
UNION ALL
SELECT
  'purchases_null_received_at_will_stay_null_in_aging',
  COUNT(*)::BIGINT
FROM public.purchases
WHERE received_at IS NULL
UNION ALL
SELECT
  'purchases_null_branch_id_skipped_by_backfill',
  COUNT(*)::BIGINT
FROM public.purchases
WHERE branch_id IS NULL
UNION ALL
SELECT
  'purchases_duplicate_invoice_per_business',
  COUNT(*)::BIGINT
FROM (
  SELECT business_id, invoice_number
  FROM public.purchases
  WHERE NULLIF(BTRIM(COALESCE(invoice_number, '')), '') IS NOT NULL
  GROUP BY business_id, invoice_number
  HAVING COUNT(*) > 1
) dup;

-- 7. Audit Existing stock_movements Eligible for Backfill vs Preserved NULL
SELECT
  'stock_movements_purchase_rows_total' AS audit_check,
  COUNT(*)::BIGINT AS row_count
FROM public.stock_movements
WHERE movement_type IN ('purchase_in', 'purchase')
UNION ALL
SELECT
  'stock_movements_purchase_rows_null_branch',
  COUNT(*)::BIGINT
FROM public.stock_movements
WHERE movement_type IN ('purchase_in', 'purchase')
  AND branch_id IS NULL
UNION ALL
SELECT
  'stock_movements_purchase_rows_blank_reference',
  COUNT(*)::BIGINT
FROM public.stock_movements
WHERE movement_type IN ('purchase_in', 'purchase')
  AND NULLIF(BTRIM(COALESCE(reference, '')), '') IS NULL;

-- 8. Audit Ambiguous Duplicate purchase_items Lines (Same Purchase/Product/Variant with Multiple Rows)
SELECT
  p.business_id,
  p.invoice_number,
  pi.product_id,
  pi.variant_id,
  COUNT(*) AS line_count,
  COUNT(DISTINCT COALESCE(pi.landed_cost_per_unit, pi.purchase_price)) AS distinct_costs
FROM public.purchases p
JOIN public.purchase_items pi ON pi.purchase_id = p.id
GROUP BY p.business_id, p.invoice_number, pi.product_id, pi.variant_id
HAVING COUNT(*) > 1
ORDER BY line_count DESC, distinct_costs DESC
LIMIT 50;

-- 9. Audit Existing Cross-Business Data Anomalies Before Adding Constraints/Triggers
SELECT 'purchases_branch_mismatch' AS anomaly, COUNT(*)::BIGINT AS cnt
FROM public.purchases p
WHERE p.branch_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = p.branch_id AND b.business_id = p.business_id)
UNION ALL
SELECT 'purchases_supplier_mismatch', COUNT(*)::BIGINT
FROM public.purchases p
WHERE p.supplier_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.suppliers s WHERE s.id = p.supplier_id AND s.business_id = p.business_id)
UNION ALL
SELECT 'purchase_items_business_mismatch', COUNT(*)::BIGINT
FROM public.purchase_items pi
JOIN public.purchases p ON p.id = pi.purchase_id
WHERE pi.business_id IS DISTINCT FROM p.business_id
UNION ALL
SELECT 'stock_transfers_cross_business_from_branch', COUNT(*)::BIGINT
FROM public.stock_transfers st
WHERE st.from_branch_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = st.from_branch_id AND b.business_id = st.business_id)
UNION ALL
SELECT 'stock_transfers_cross_business_to_branch', COUNT(*)::BIGINT
FROM public.stock_transfers st
WHERE st.to_branch_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = st.to_branch_id AND b.business_id = st.business_id)
UNION ALL
SELECT 'stock_movements_cross_business_product', COUNT(*)::BIGINT
FROM public.stock_movements sm
WHERE sm.product_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.products p WHERE p.id = sm.product_id AND p.business_id = sm.business_id);

-- 10. Inspect Existing stock_transfers.status Column & Check Constraint (Pre-Migration)
SELECT
  column_name,
  data_type,
  is_nullable,
  column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name = 'stock_transfers'
  AND column_name = 'status';

SELECT
  conname,
  pg_get_constraintdef(oid) AS constraint_def
FROM pg_constraint
WHERE conrelid = 'public.stock_transfers'::regclass
  AND contype = 'c';
