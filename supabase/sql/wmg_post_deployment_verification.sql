-- =============================================================================
-- PROTIVA — WHOLESALE MARKET GUIDE POST-DEPLOYMENT VERIFICATION (READ-ONLY)
-- File: supabase/sql/wmg_post_deployment_verification.sql
--
-- Run AFTER manually executing:
--   supabase/migrations/20261221_wholesale_market_guide_module_repair.sql
-- Every check returns PASS/FAIL or expected row counts.
-- =============================================================================

-- 1. Confirm all 18 tables exist with RLS enabled
WITH expected(tbl) AS (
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
)
SELECT
  e.tbl AS table_name,
  CASE WHEN c.oid IS NOT NULL AND c.relrowsecurity THEN 'PASS' ELSE 'FAIL' END AS status,
  CASE WHEN c.oid IS NULL THEN 'MISSING TABLE' WHEN NOT c.relrowsecurity THEN 'RLS DISABLED' ELSE 'OK' END AS detail
FROM expected e
LEFT JOIN pg_class c
  ON c.relnamespace = 'public'::regnamespace
 AND c.relname = e.tbl
 AND c.relkind = 'r'
ORDER BY e.tbl;

-- 2. Confirm hardened helper functions exist
SELECT
  f.name AS function_name,
  CASE WHEN p.oid IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS status
FROM (
  VALUES
    ('wmg_safe_uuid'),
    ('wmg_set_updated_at'),
    ('wmg_prevent_price_history_update'),
    ('wmg_enforce_same_business')
) AS f(name)
LEFT JOIN pg_proc p
  ON p.pronamespace = 'public'::regnamespace
 AND p.proname = f.name
ORDER BY f.name;

-- 3. Confirm safe UUID parser behaves properly (returns NULL on non-UUID)
SELECT
  public.wmg_safe_uuid('not-a-uuid') IS NULL AS invalid_returns_null,
  public.wmg_safe_uuid('11111111-1111-4111-8111-111111111111') IS NOT NULL AS valid_parses_uuid;

-- 4. Confirm append-only trigger on wholesale_market_price_history + same-business triggers count
SELECT
  COUNT(*) FILTER (WHERE trigger_name = 'trg_wmg_price_history_immutable') AS immutable_price_triggers,
  COUNT(*) FILTER (WHERE trigger_name = 'trg_wmg_same_business') AS same_business_triggers,
  COUNT(*) FILTER (WHERE trigger_name = 'trg_wmg_updated_at') AS updated_at_triggers
FROM information_schema.triggers
WHERE trigger_schema = 'public'
  AND event_object_table LIKE 'wholesale_%';

-- 5. Confirm NO UPDATE or DELETE RLS policy exists on wholesale_market_price_history
SELECT policyname, cmd
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename = 'wholesale_market_price_history'
ORDER BY cmd, policyname;

-- 6. Confirm all 5 storage buckets exist with correct visibility flags
SELECT
  e.bucket_id,
  e.expected_public,
  b.public AS actual_public,
  CASE WHEN b.id IS NOT NULL AND b.public = e.expected_public THEN 'PASS' ELSE 'FAIL' END AS status
FROM (
  VALUES
    ('market-images', true),
    ('supplier-images', true),
    ('user-market-notes', false),
    ('shopping-bills', false),
    ('shopping-attachments', false)
) AS e(bucket_id, expected_public)
LEFT JOIN storage.buckets b ON b.id = e.bucket_id
ORDER BY e.bucket_id;

-- 7. Confirm storage policies exist (expect 6 wmg_* policies on storage.objects)
SELECT policyname, cmd
FROM pg_policies
WHERE schemaname = 'storage'
  AND tablename = 'objects'
  AND policyname LIKE 'wmg_%'
ORDER BY policyname;

-- 8. Confirm RBAC permission key registered
SELECT
  CASE WHEN EXISTS (
    SELECT 1 FROM public.permissions WHERE key = 'wholesale_market_guide'
  ) THEN 'PASS' ELSE 'FAIL' END AS permission_registered;

-- 9. Cross-business integrity scan (expect 0 rows on every check)
SELECT 'products_mismatch' AS check_name, COUNT(*) AS bad_rows
FROM public.wholesale_market_products p
JOIN public.wholesale_markets m ON m.id = p.market_id
WHERE p.business_id <> m.business_id
UNION ALL
SELECT 'routes_mismatch', COUNT(*)
FROM public.wholesale_market_routes r
JOIN public.wholesale_markets m ON m.id = r.market_id
WHERE r.business_id <> m.business_id
UNION ALL
SELECT 'suppliers_mismatch', COUNT(*)
FROM public.wholesale_market_suppliers s
JOIN public.wholesale_markets m ON m.id = s.market_id
WHERE s.business_id <> m.business_id
UNION ALL
SELECT 'price_history_mismatch', COUNT(*)
FROM public.wholesale_market_price_history h
JOIN public.wholesale_markets m ON m.id = h.market_id
WHERE h.business_id <> m.business_id
UNION ALL
SELECT 'shopping_items_mismatch', COUNT(*)
FROM public.wholesale_shopping_items i
JOIN public.wholesale_shopping_trips t ON t.id = i.trip_id
WHERE i.business_id <> t.business_id OR i.user_id <> t.user_id;

-- 10. Confirm public.suppliers (existing POS/Purchases table) is untouched
SELECT COUNT(*) AS pos_suppliers_row_count FROM public.suppliers;
