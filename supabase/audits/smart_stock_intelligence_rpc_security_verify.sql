-- ============================================================================
-- PROTIVA — Smart Stock Intelligence: READ-ONLY RPC Security Verification
-- ============================================================================
-- Strictly READ-ONLY catalog inspection verifying SECURITY DEFINER hardening,
-- fixed search_path, privilege boundaries, locking, idempotency, and guards.
-- ============================================================================

-- 1. Verify Presence, SECURITY DEFINER, search_path & Execution Privileges of All SSI RPCs
SELECT
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS args,
  p.prosecdef AS is_security_definer,
  p.proconfig AS function_config,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_exec,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_can_exec,
  has_function_privilege('service_role', p.oid, 'EXECUTE') AS service_role_can_exec
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'ssi_receive_purchase_order',
    'ssi_approve_stock_transfer_draft',
    'ssi_approve_stock_audit_item',
    '_ssi_assert_rpc_access',
    '_ssi_assert_product_and_variant',
    'ssi_guard_purchase_orders',
    'ssi_guard_purchase_order_items',
    'ssi_guard_transfer_drafts',
    'ssi_guard_alerts',
    'ssi_guard_audit_sessions',
    'ssi_guard_audit_items'
  )
ORDER BY p.proname;

-- 2. Inspect Key Security Markers Inside SSI Mutation RPC Definitions
SELECT
  p.proname AS function_name,
  (pg_get_functiondef(p.oid) ILIKE '%_ssi_assert_rpc_access%') AS enforces_permission_and_branch_guard,
  (pg_get_functiondef(p.oid) ILIKE '%FOR UPDATE%') AS uses_row_level_locking,
  (pg_get_functiondef(p.oid) ILIKE '%protiva.ssi_rpc%') AS sets_trusted_rpc_session_flag,
  (pg_get_functiondef(p.oid) ILIKE '%idempotent_replay%') AS supports_idempotent_replay,
  (pg_get_functiondef(p.oid) ILIKE '%_ssi_assert_product_and_variant%') AS validates_product_variant_ownership,
  (array_to_string(p.proconfig, ',') ILIKE '%search_path=public%') AS pins_search_path_public
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'ssi_receive_purchase_order',
    'ssi_approve_stock_transfer_draft',
    'ssi_approve_stock_audit_item'
  )
ORDER BY p.proname;

-- 3. Confirm Pre-Existing Legacy Inventory RPCs Remain Intact & Unaltered
SELECT
  p.proname AS legacy_rpc_name,
  pg_get_function_identity_arguments(p.oid) AS args,
  p.prosecdef AS is_security_definer,
  (pg_get_functiondef(p.oid) ILIKE '%assert_caller_business_permission%') AS checks_business_permission,
  (pg_get_functiondef(p.oid) ILIKE '%ssi_can_manage_branch%' OR pg_get_functiondef(p.oid) ILIKE '%is_caller_authorized_for_branch%') AS checks_branch_access,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_exec
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'adjust_product_stock',
    'transfer_branch_stock',
    'complete_purchase_transaction',
    'update_purchase_transaction'
  )
ORDER BY p.proname;

-- 4. Verify Idempotency Constraints Exist on Receipt Ledger & Transfer Drafts
SELECT
  n.nspname AS schema_name,
  t.relname AS table_name,
  i.relname AS index_name,
  pg_get_indexdef(i.oid) AS index_def
FROM pg_index ix
JOIN pg_class t ON t.oid = ix.indrelid
JOIN pg_class i ON i.oid = ix.indexrelid
JOIN pg_namespace n ON n.oid = t.relnamespace
WHERE n.nspname = 'public'
  AND ix.indisunique = TRUE
  AND t.relname IN ('purchase_order_receipts', 'stock_transfer_drafts')
  AND (
    pg_get_indexdef(i.oid) ILIKE '%reference_key%'
    OR pg_get_indexdef(i.oid) ILIKE '%approval_reference_key%'
  )
ORDER BY t.relname, i.relname;
