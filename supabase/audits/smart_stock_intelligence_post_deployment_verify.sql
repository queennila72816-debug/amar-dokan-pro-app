-- ============================================================================
-- PROTIVA — Smart Stock Intelligence: READ-ONLY Post-Deployment Verification
-- ============================================================================
-- Run AFTER applying supabase/migrations/20261225_smart_stock_intelligence.sql
-- Strictly READ-ONLY (SELECT statements only — zero DDL/DML mutations).
-- ============================================================================

-- 1. Confirm All 7 SSI Tables Exist with RLS Enabled
SELECT
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS force_rls
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN (
    'purchase_orders',
    'purchase_order_items',
    'purchase_order_receipts',
    'stock_transfer_drafts',
    'stock_intelligence_alerts',
    'stock_audit_sessions',
    'stock_audit_items'
  )
ORDER BY c.relname;

-- 2. Confirm Composite Unique Keys & Foreign Keys on SSI Tables
SELECT
  conrelid::regclass AS table_name,
  conname AS constraint_name,
  contype AS constraint_type,
  convalidated AS is_validated,
  pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid IN (
  'public.purchase_orders'::regclass,
  'public.purchase_order_items'::regclass,
  'public.purchase_order_receipts'::regclass,
  'public.stock_transfer_drafts'::regclass,
  'public.stock_intelligence_alerts'::regclass,
  'public.stock_audit_sessions'::regclass,
  'public.stock_audit_items'::regclass
)
AND contype IN ('u', 'f')
ORDER BY table_name::TEXT, constraint_type, constraint_name;

-- 3. Confirm Integrity & Status-Transition Triggers Are Attached
SELECT
  event_object_table AS table_name,
  trigger_name,
  action_timing,
  string_agg(event_manipulation, ', ' ORDER BY event_manipulation) AS events
FROM information_schema.triggers
WHERE trigger_schema = 'public'
  AND trigger_name LIKE 'trg_ssi_guard_%'
GROUP BY event_object_table, trigger_name, action_timing
ORDER BY event_object_table, trigger_name;

-- 4. Verify NO Fabricated receipt_date Values (receipt_date MUST NOT equal purchases.created_at when received_at IS NULL)
SELECT
  'fabricated_receipt_dates_detected' AS check_name,
  COUNT(*)::BIGINT AS issue_count
FROM public.stock_movements sm
JOIN public.purchases p
  ON p.business_id = sm.business_id
 AND p.branch_id = sm.branch_id
 AND p.invoice_number = sm.reference
WHERE sm.movement_type IN ('purchase_in', 'purchase')
  AND sm.receipt_date IS NOT NULL
  AND p.received_at IS NULL
  AND sm.receipt_date = p.created_at;

-- 5. Stock Aging Summary: Verified vs Unknown Receipt Dates
SELECT
  movement_type,
  COUNT(*)::BIGINT AS total_rows,
  COUNT(*) FILTER (WHERE receipt_date IS NOT NULL)::BIGINT AS verified_receipt_date_rows,
  COUNT(*) FILTER (WHERE receipt_date IS NULL)::BIGINT AS unknown_receipt_date_rows,
  COUNT(*) FILTER (WHERE unit_cost IS NOT NULL)::BIGINT AS populated_unit_cost_rows,
  COUNT(*) FILTER (WHERE unit_cost IS NULL)::BIGINT AS null_unit_cost_rows
FROM public.stock_movements
WHERE movement_type IN ('purchase_in', 'purchase', 'adjustment', 'transfer_in', 'transfer_out')
GROUP BY movement_type
ORDER BY movement_type;

-- 6. Verify Cross-Business & Cross-Branch Integrity Across All New Tables (Expect 0 for every row)
SELECT 'po_branch_cross_business' AS check_name, COUNT(*)::BIGINT AS violation_count
FROM public.purchase_orders po
WHERE NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = po.branch_id AND b.business_id = po.business_id)
UNION ALL
SELECT 'po_supplier_cross_business', COUNT(*)::BIGINT
FROM public.purchase_orders po
WHERE po.supplier_id IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM public.suppliers s WHERE s.id = po.supplier_id AND s.business_id = po.business_id)
UNION ALL
SELECT 'po_items_parent_mismatch', COUNT(*)::BIGINT
FROM public.purchase_order_items poi
WHERE NOT EXISTS (
  SELECT 1 FROM public.purchase_orders po
  WHERE po.id = poi.purchase_order_id
    AND po.business_id = poi.business_id
    AND po.branch_id = poi.branch_id
)
UNION ALL
SELECT 'po_items_variant_mismatch', COUNT(*)::BIGINT
FROM public.purchase_order_items poi
WHERE poi.variant_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM public.product_variants pv
    WHERE pv.id = poi.variant_id
      AND pv.business_id = poi.business_id
      AND (poi.product_id IS NULL OR pv.product_id = poi.product_id)
  )
UNION ALL
SELECT 'transfer_draft_cross_business_branch', COUNT(*)::BIGINT
FROM public.stock_transfer_drafts td
WHERE td.from_branch_id = td.to_branch_id
   OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = td.from_branch_id AND b.business_id = td.business_id)
   OR NOT EXISTS (SELECT 1 FROM public.branches b WHERE b.id = td.to_branch_id AND b.business_id = td.business_id)
UNION ALL
SELECT 'audit_items_session_mismatch', COUNT(*)::BIGINT
FROM public.stock_audit_items ai
WHERE NOT EXISTS (
  SELECT 1 FROM public.stock_audit_sessions s
  WHERE s.id = ai.session_id
    AND s.business_id = ai.business_id
    AND s.branch_id = ai.branch_id
);

-- 7. Check stock_transfers.status Distribution (Confirm Historical Rows Were Not Overwritten)
SELECT
  COALESCE(status, '<NULL / unverified>') AS status_bucket,
  COUNT(*)::BIGINT AS transfer_count
FROM public.stock_transfers
GROUP BY COALESCE(status, '<NULL / unverified>')
ORDER BY status_bucket;
