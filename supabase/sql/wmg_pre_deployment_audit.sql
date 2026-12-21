-- =============================================================================
-- PROTIVA — WHOLESALE MARKET GUIDE PRE-DEPLOYMENT AUDIT (READ-ONLY)
-- File: supabase/sql/wmg_pre_deployment_audit.sql
--
-- PURPOSE:
--   Inspect the live Supabase database BEFORE applying
--   supabase/migrations/20261221_wholesale_market_guide_module_repair.sql.
--   Contains SELECT statements only. Zero data or schema mutations.
-- =============================================================================

-- 1. Verify prerequisite core tables exist (must NOT touch public.suppliers)
SELECT
  t.table_name,
  CASE WHEN c.table_name IS NOT NULL THEN 'EXISTS' ELSE 'MISSING' END AS status
FROM (
  VALUES
    ('businesses'),
    ('business_users'),
    ('employees'),
    ('user_roles'),
    ('permissions'),
    ('role_permissions'),
    ('suppliers')
) AS t(table_name)
LEFT JOIN information_schema.tables c
  ON c.table_schema = 'public'
 AND c.table_name = t.table_name
ORDER BY t.table_name;

-- 2. Verify prerequisite RLS helper functions exist with expected signatures
SELECT
  f.func_name,
  CASE WHEN p.proname IS NOT NULL THEN pg_get_function_identity_arguments(p.oid) ELSE 'MISSING' END AS signature_or_status
FROM (
  VALUES
    ('is_active_staff_member'),
    ('is_business_owner_or_admin'),
    ('has_module_permission'),
    ('normalize_rbac_role_key')
) AS f(func_name)
LEFT JOIN pg_proc p
  ON p.pronamespace = 'public'::regnamespace
 AND p.proname = f.func_name
ORDER BY f.func_name;

-- 3. Check which of the 18 wholesale_* tables already exist & RLS state
SELECT
  req.table_name,
  CASE WHEN cls.oid IS NOT NULL THEN 'EXISTS' ELSE 'MISSING' END AS table_status,
  COALESCE(cls.relrowsecurity, FALSE) AS rls_enabled
FROM (
  VALUES
    ('wholesale_markets'),
    ('wholesale_market_categories'),
    ('wholesale_market_category_links'),
    ('wholesale_market_products'),
    ('wholesale_market_routes'),
    ('wholesale_market_hours'),
    ('wholesale_market_suppliers'),
    ('wholesale_market_supplier_products'),
    ('wholesale_market_images'),
    ('wholesale_market_reviews'),
    ('wholesale_market_price_history'),
    ('wholesale_user_favorites'),
    ('wholesale_user_market_notes'),
    ('wholesale_user_supplier_notes'),
    ('wholesale_shopping_trips'),
    ('wholesale_shopping_items'),
    ('wholesale_shopping_attachments'),
    ('wholesale_market_settings')
) AS req(table_name)
LEFT JOIN pg_class cls
  ON cls.relnamespace = 'public'::regnamespace
 AND cls.relname = req.table_name
 AND cls.relkind = 'r'
ORDER BY req.table_name;

-- 4. Check existing wholesale_* indexes
SELECT tablename, indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename LIKE 'wholesale_%'
ORDER BY tablename, indexname;

-- 5. Check existing wholesale_* triggers
SELECT
  event_object_table AS table_name,
  trigger_name,
  event_manipulation,
  action_timing
FROM information_schema.triggers
WHERE trigger_schema = 'public'
  AND event_object_table LIKE 'wholesale_%'
ORDER BY event_object_table, trigger_name;

-- 6. Check existing wholesale_* RLS policies
SELECT
  tablename,
  policyname,
  cmd,
  roles
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename LIKE 'wholesale_%'
ORDER BY tablename, policyname;

-- 7. Check RBAC permission registration for wholesale_market_guide
SELECT key, name, category, sort_order
FROM public.permissions
WHERE key = 'wholesale_market_guide';

SELECT
  ur.business_id,
  ur.role_key,
  rp.can_view,
  rp.can_create,
  rp.can_edit,
  rp.can_delete,
  rp.can_print,
  rp.can_export
FROM public.user_roles ur
LEFT JOIN public.role_permissions rp
  ON rp.role_id = ur.id
 AND rp.permission_key = 'wholesale_market_guide'
ORDER BY ur.business_id, ur.role_key;

-- 8. Check required Supabase Storage buckets and policies
SELECT id, name, public, created_at
FROM storage.buckets
WHERE id IN (
  'market-images',
  'supplier-images',
  'user-market-notes',
  'shopping-bills',
  'shopping-attachments'
)
ORDER BY id;

SELECT policyname, cmd, roles
FROM pg_policies
WHERE schemaname = 'storage'
  AND tablename = 'objects'
  AND policyname LIKE 'wmg_%'
ORDER BY policyname;
