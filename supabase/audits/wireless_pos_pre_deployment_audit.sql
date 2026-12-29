-- ============================================================================
-- PROTIVA ERP: Wireless POS Scanner Pre-Deployment Read-Only Security Audit
-- ============================================================================
-- IMPORTANT:
--   1. This script is 100% READ-ONLY (SELECT / catalog checks / read-only
--      dynamic EXECUTE inside DO blocks; zero DDL/DML writes).
--   2. Safe to run even when public.pos_scanner_pairing_sessions and/or
--      public.pos_scanner_events do NOT exist yet — zero static references to
--      missing relations (all table-data inspections use to_regclass() +
--      dynamic EXECUTE).
--   3. Run this BEFORE applying:
--      supabase/migrations/20261229_repair_wireless_pos_scanner_rls_policies.sql
--   4. Review every section's `audit_status` / `risk_flag` column and Notices
--      tab before deploying.
-- ============================================================================

-- 1. Scanner Table Existence, RLS Status & Replica Identity
SELECT
  t.table_name,
  (to_regclass('public.' || t.table_name) IS NOT NULL) AS table_exists,
  COALESCE(c.relrowsecurity, FALSE) AS rls_enabled,
  COALESCE(c.relforcerowsecurity, FALSE) AS force_rls_enabled,
  CASE c.relreplident
    WHEN 'f' THEN 'FULL'
    WHEN 'd' THEN 'DEFAULT'
    WHEN 'n' THEN 'NOTHING'
    WHEN 'i' THEN 'INDEX'
    ELSE 'MISSING'
  END AS replica_identity,
  CASE
    WHEN to_regclass('public.' || t.table_name) IS NULL THEN
      'MISSING: Table does not exist yet (will be created by 20261229 repair migration)'
    WHEN NOT COALESCE(c.relrowsecurity, FALSE) THEN
      'CRITICAL: RLS IS DISABLED'
    WHEN c.relreplident <> 'f' THEN
      'WARN: REPLICA IDENTITY is not FULL'
    ELSE 'OK'
  END AS audit_status
FROM (VALUES
  ('pos_scanner_pairing_sessions'),
  ('pos_scanner_events')
) AS t(table_name)
LEFT JOIN pg_namespace n ON n.nspname = 'public'
LEFT JOIN pg_class c
  ON c.relnamespace = n.oid
 AND c.relname = t.table_name
 AND c.relkind = 'r'
ORDER BY t.table_name;

-- 2. Inspect ALL Existing RLS Policies (Detect Permissive Bypass Risks)
--    Queries pg_policies catalog only; safe when both tables are absent.
SELECT
  p.tablename,
  p.policyname,
  p.permissive,
  p.roles,
  p.cmd,
  p.qual AS using_expression,
  p.with_check AS with_check_expression,
  CASE
    WHEN p.permissive = 'PERMISSIVE' AND p.cmd <> 'SELECT' THEN
      'CRITICAL: Permissive non-SELECT policy can allow direct client writes unless blocked by AS RESTRICTIVE'
    WHEN p.permissive = 'PERMISSIVE' AND p.tablename = 'pos_scanner_pairing_sessions' AND p.policyname <> 'pos_pairing_sessions_select' THEN
      'HIGH: Additional permissive SELECT/ALL policy may bypass pos_pairing_sessions_select unless AS RESTRICTIVE guard is present'
    WHEN p.permissive = 'PERMISSIVE' AND p.tablename = 'pos_scanner_events' AND p.policyname <> 'pos_scanner_events_select' THEN
      'HIGH: Additional permissive SELECT/ALL policy may bypass pos_scanner_events_select unless AS RESTRICTIVE guard is present'
    WHEN p.permissive = 'PERMISSIVE' AND COALESCE(p.qual, '') NOT ILIKE '%is_caller_authorized_for_branch%' THEN
      'HIGH: Existing permissive SELECT policy lacks branch authorization filter'
    WHEN p.permissive = 'RESTRICTIVE' THEN
      'OK: Restrictive guard policy'
    ELSE
      'INFO: Verify against restrictive guard'
  END AS risk_flag
FROM pg_policies p
WHERE p.schemaname = 'public'
  AND p.tablename IN ('pos_scanner_pairing_sessions', 'pos_scanner_events')
ORDER BY p.tablename, p.permissive DESC, p.cmd, p.policyname;

-- 2b. Expected 8 Required RLS Policies Gap Check
WITH expected_policies AS (
  SELECT * FROM (VALUES
    ('pos_scanner_pairing_sessions', 'pos_pairing_sessions_select', 'PERMISSIVE', 'SELECT'),
    ('pos_scanner_pairing_sessions', 'pos_pairing_sessions_strict_guard', 'RESTRICTIVE', 'ALL'),
    ('pos_scanner_pairing_sessions', 'pos_pairing_sessions_no_direct_update', 'RESTRICTIVE', 'UPDATE'),
    ('pos_scanner_pairing_sessions', 'pos_pairing_sessions_no_direct_delete', 'RESTRICTIVE', 'DELETE'),
    ('pos_scanner_events', 'pos_scanner_events_select', 'PERMISSIVE', 'SELECT'),
    ('pos_scanner_events', 'pos_scanner_events_strict_guard', 'RESTRICTIVE', 'ALL'),
    ('pos_scanner_events', 'pos_scanner_events_no_direct_update', 'RESTRICTIVE', 'UPDATE'),
    ('pos_scanner_events', 'pos_scanner_events_no_direct_delete', 'RESTRICTIVE', 'DELETE')
  ) AS e(tablename, policyname, expected_permissive, expected_cmd)
)
SELECT
  e.tablename,
  e.policyname,
  e.expected_permissive,
  e.expected_cmd,
  (to_regclass('public.' || e.tablename) IS NOT NULL) AS table_exists,
  p.permissive AS actual_permissive,
  p.cmd AS actual_cmd,
  CASE
    WHEN to_regclass('public.' || e.tablename) IS NULL THEN
      'MISSING: Table does not exist yet (table + policy will be created by 20261229)'
    WHEN p.policyname IS NULL THEN
      'MISSING: Policy will be created by 20261229'
    WHEN p.permissive <> e.expected_permissive OR p.cmd <> e.expected_cmd THEN
      'CONFLICT: Wrong mode/command — inspect manually before 20261229'
    ELSE 'OK'
  END AS audit_status
FROM expected_policies e
LEFT JOIN pg_policies p
  ON p.schemaname = 'public'
 AND p.tablename = e.tablename
 AND p.policyname = e.policyname
ORDER BY e.tablename, e.expected_permissive, e.policyname;

-- 3. Duplicate Event / Token Check (Dynamic & Safe When Tables Are Missing)
--    Reports MISSING via NOTICE instead of raising 42P01.
--    Uses read-only dynamic EXECUTE strictly gated by to_regclass().
DO $$
DECLARE
  v_dup_event_groups BIGINT := 0;
  v_dup_token_groups BIGINT := 0;
BEGIN
  IF to_regclass('public.pos_scanner_events') IS NULL THEN
    RAISE NOTICE 'MISSING: public.pos_scanner_events does not exist — skipped duplicate (pairing_session_id, event_id) check.';
  ELSE
    EXECUTE $q$
      SELECT COUNT(*)
      FROM (
        SELECT pairing_session_id, event_id
        FROM public.pos_scanner_events
        GROUP BY pairing_session_id, event_id
        HAVING COUNT(*) > 1
      ) dup
    $q$ INTO v_dup_event_groups;

    IF v_dup_event_groups > 0 THEN
      RAISE WARNING 'public.pos_scanner_events: duplicate_key_groups=% (unique index will be skipped with WARNING by 20261229; inspect manually).', v_dup_event_groups;
    ELSE
      RAISE NOTICE 'OK: public.pos_scanner_events duplicate_key_groups=0';
    END IF;
  END IF;

  IF to_regclass('public.pos_scanner_pairing_sessions') IS NULL THEN
    RAISE NOTICE 'MISSING: public.pos_scanner_pairing_sessions does not exist — skipped duplicate pairing_token_hash check.';
  ELSE
    EXECUTE $q$
      SELECT COUNT(*)
      FROM (
        SELECT pairing_token_hash
        FROM public.pos_scanner_pairing_sessions
        WHERE pairing_token_hash IS NOT NULL
        GROUP BY pairing_token_hash
        HAVING COUNT(*) > 1
      ) dup
    $q$ INTO v_dup_token_groups;

    IF v_dup_token_groups > 0 THEN
      RAISE WARNING 'public.pos_scanner_pairing_sessions: duplicate_token_groups=% (unique index will be skipped with WARNING by 20261229; inspect manually).', v_dup_token_groups;
    ELSE
      RAISE NOTICE 'OK: public.pos_scanner_pairing_sessions duplicate_token_groups=0';
    END IF;
  END IF;
END $$;

-- 4. Schema Compatibility & Optional Column Audit (Catalog-Only, Zero Static Table Refs)
SELECT
  req.table_name,
  req.column_name,
  req.requirement_level,
  (to_regclass('public.' || req.table_name) IS NOT NULL) AS table_exists,
  EXISTS (
    SELECT 1
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.table_name = req.table_name
      AND c.column_name = req.column_name
  ) AS column_exists,
  CASE
    WHEN to_regclass('public.' || req.table_name) IS NULL AND req.requirement_level = 'REQUIRED' THEN
      'MISSING: Required table absent'
    WHEN to_regclass('public.' || req.table_name) IS NULL THEN
      'INFO: Optional table absent (safe fallback enabled)'
    WHEN NOT EXISTS (
      SELECT 1
      FROM information_schema.columns c
      WHERE c.table_schema = 'public'
        AND c.table_name = req.table_name
        AND c.column_name = req.column_name
    ) AND req.requirement_level = 'REQUIRED' THEN
      'CRITICAL: Missing required column'
    WHEN NOT EXISTS (
      SELECT 1
      FROM information_schema.columns c
      WHERE c.table_schema = 'public'
        AND c.table_name = req.table_name
        AND c.column_name = req.column_name
    ) THEN
      'INFO: Optional column absent (safe fallback enabled)'
    ELSE 'OK'
  END AS audit_status
FROM (VALUES
  ('businesses', 'id', 'REQUIRED'),
  ('businesses', 'is_active', 'OPTIONAL_SCHEMA_SAFE'),
  ('businesses', 'status', 'OPTIONAL_SCHEMA_SAFE'),
  ('branches', 'id', 'REQUIRED'),
  ('branches', 'business_id', 'REQUIRED'),
  ('branches', 'is_active', 'OPTIONAL_SCHEMA_SAFE'),
  ('employees', 'role_key', 'OPTIONAL_SCHEMA_SAFE'),
  ('employees', 'role_id', 'REQUIRED'),
  ('employees', 'branch_id', 'REQUIRED'),
  ('employees', 'account_status', 'REQUIRED'),
  ('business_users', 'status', 'OPTIONAL_SCHEMA_SAFE'),
  ('business_users', 'branch_id', 'REQUIRED'),
  ('products', 'business_id', 'OPTIONAL_SCHEMA_SAFE'),
  ('products', 'is_active', 'OPTIONAL_SCHEMA_SAFE'),
  ('products', 'branch_id', 'OPTIONAL_SCHEMA_SAFE'),
  ('product_variants', 'product_id', 'OPTIONAL_SCHEMA_SAFE'),
  ('product_variants', 'business_id', 'OPTIONAL_SCHEMA_SAFE'),
  ('product_variants', 'is_active', 'OPTIONAL_SCHEMA_SAFE'),
  ('product_variants', 'branch_id', 'OPTIONAL_SCHEMA_SAFE')
) AS req(table_name, column_name, requirement_level)
ORDER BY req.requirement_level, req.table_name, req.column_name;

-- 5. Scanner Table Column Completeness Audit (Catalog-Only, Safe When Tables Missing)
SELECT
  exp.table_name,
  exp.column_name,
  (to_regclass('public.' || exp.table_name) IS NOT NULL) AS table_exists,
  EXISTS (
    SELECT 1
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.table_name = exp.table_name
      AND c.column_name = exp.column_name
  ) AS column_exists,
  CASE
    WHEN to_regclass('public.' || exp.table_name) IS NULL THEN 'MISSING: Table does not exist yet'
    WHEN NOT EXISTS (
      SELECT 1
      FROM information_schema.columns c
      WHERE c.table_schema = 'public'
        AND c.table_name = exp.table_name
        AND c.column_name = exp.column_name
    ) THEN 'MISSING: Column will be added by 20261229'
    ELSE 'OK'
  END AS audit_status
FROM (
  SELECT 'pos_scanner_pairing_sessions' AS table_name, unnest(ARRAY[
    'id', 'business_id', 'branch_id', 'branch_name', 'pos_session_id',
    'pc_user_id', 'pc_device_label', 'pairing_token_hash', 'status',
    'claimed_at', 'phone_user_id', 'phone_device_label', 'qr_expires_at',
    'session_expires_at', 'expires_at', 'last_heartbeat_at',
    'last_activity_at', 'revoked_reason', 'created_at', 'updated_at'
  ]) AS column_name
  UNION ALL
  SELECT 'pos_scanner_events' AS table_name, unnest(ARRAY[
    'id', 'pairing_session_id', 'business_id', 'branch_id', 'event_id',
    'sender_user_id', 'scanned_code', 'resolved_product_id',
    'resolved_variant_id', 'status', 'ack_product_name',
    'ack_variant_label', 'ack_quantity_in_cart', 'ack_message',
    'ack_by_user_id', 'ack_at', 'created_at'
  ]) AS column_name
) exp
ORDER BY exp.table_name, table_exists ASC, column_exists ASC, exp.column_name;

-- 6. Required Extensions, Core Tables, Scanner Tables, RBAC Functions & RPCs
SELECT
  dep.kind,
  dep.object_name,
  dep.required,
  dep.present,
  CASE
    WHEN dep.kind = 'scanner_table' AND NOT dep.present THEN
      'MISSING: Scanner table absent (will be created by 20261229)'
    WHEN dep.required AND NOT dep.present THEN
      'CRITICAL: Missing required prerequisite'
    WHEN NOT dep.required AND NOT dep.present THEN
      'INFO: Optional dependency absent (safe fallback enabled)'
    ELSE 'OK'
  END AS audit_status
FROM (
  -- Extensions
  SELECT 'extension' AS kind, 'pgcrypto' AS object_name, TRUE AS required,
    EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pgcrypto') AS present
  UNION ALL
  SELECT 'extension_fn', 'pgcrypto gen_random_bytes(integer)', TRUE,
    (to_regprocedure('extensions.gen_random_bytes(integer)') IS NOT NULL OR to_regprocedure('public.gen_random_bytes(integer)') IS NOT NULL)
  UNION ALL
  SELECT 'extension_fn', 'pgcrypto digest(text,text)', TRUE,
    (to_regprocedure('extensions.digest(text,text)') IS NOT NULL OR to_regprocedure('public.digest(text,text)') IS NOT NULL)
  -- Required Core Tables
  UNION ALL
  SELECT 'core_table', 'auth.users', TRUE, to_regclass('auth.users') IS NOT NULL
  UNION ALL
  SELECT 'core_table', 'public.businesses', TRUE, to_regclass('public.businesses') IS NOT NULL
  UNION ALL
  SELECT 'core_table', 'public.branches', TRUE, to_regclass('public.branches') IS NOT NULL
  UNION ALL
  SELECT 'core_table', 'public.business_users', TRUE, to_regclass('public.business_users') IS NOT NULL
  UNION ALL
  SELECT 'core_table', 'public.employees', TRUE, to_regclass('public.employees') IS NOT NULL
  -- Wireless POS Scanner Target Tables (created by 20261229 if absent)
  UNION ALL
  SELECT 'scanner_table', 'public.pos_scanner_pairing_sessions', FALSE, to_regclass('public.pos_scanner_pairing_sessions') IS NOT NULL
  UNION ALL
  SELECT 'scanner_table', 'public.pos_scanner_events', FALSE, to_regclass('public.pos_scanner_events') IS NOT NULL
  -- Optional Tables
  UNION ALL
  SELECT 'table', 'public.products', FALSE, to_regclass('public.products') IS NOT NULL
  UNION ALL
  SELECT 'table', 'public.product_variants', FALSE, to_regclass('public.product_variants') IS NOT NULL
  UNION ALL
  SELECT 'table', 'public.staff_branch_access', FALSE, to_regclass('public.staff_branch_access') IS NOT NULL
  UNION ALL
  SELECT 'table', 'public.role_permissions', FALSE, to_regclass('public.role_permissions') IS NOT NULL
  UNION ALL
  SELECT 'table', 'public.user_roles', FALSE, to_regclass('public.user_roles') IS NOT NULL
  -- Required Core RBAC Functions
  UNION ALL
  SELECT 'function', 'public.is_active_staff_member(uuid)', TRUE, to_regprocedure('public.is_active_staff_member(uuid)') IS NOT NULL
  UNION ALL
  SELECT 'function', 'public.is_business_owner_or_admin(uuid)', TRUE, to_regprocedure('public.is_business_owner_or_admin(uuid)') IS NOT NULL
  UNION ALL
  SELECT 'function', 'public.has_module_permission(uuid,text,text)', TRUE, to_regprocedure('public.has_module_permission(uuid,text,text)') IS NOT NULL
  -- Optional / Scanner Helper Functions
  UNION ALL
  SELECT 'function', 'public.assert_caller_business_permission(uuid,text,text,boolean)', FALSE, to_regprocedure('public.assert_caller_business_permission(uuid,text,text,boolean)') IS NOT NULL
  UNION ALL
  SELECT 'function', 'public.is_business_operational(uuid)', FALSE, to_regprocedure('public.is_business_operational(uuid)') IS NOT NULL
  UNION ALL
  SELECT 'function', 'public.is_caller_authorized_for_branch(uuid,uuid)', FALSE, to_regprocedure('public.is_caller_authorized_for_branch(uuid,uuid)') IS NOT NULL
  UNION ALL
  SELECT 'function', 'public.is_pairing_session_pc_active(uuid)', FALSE, to_regprocedure('public.is_pairing_session_pc_active(uuid)') IS NOT NULL
  -- Wireless POS RPCs (created/hardened by 20261229)
  UNION ALL
  SELECT 'rpc', 'public.create_pos_pairing_session(uuid,uuid,text,text,integer)', FALSE, to_regprocedure('public.create_pos_pairing_session(uuid,uuid,text,text,integer)') IS NOT NULL
  UNION ALL
  SELECT 'rpc', 'public.claim_pos_pairing_session(text,text)', FALSE, to_regprocedure('public.claim_pos_pairing_session(text,text)') IS NOT NULL
  UNION ALL
  SELECT 'rpc', 'public.publish_pos_scan_event(uuid,text,text,uuid,uuid)', FALSE, to_regprocedure('public.publish_pos_scan_event(uuid,text,text,uuid,uuid)') IS NOT NULL
  UNION ALL
  SELECT 'rpc', 'public.acknowledge_pos_scan_event(uuid,text,text,text,text,numeric,text)', FALSE, to_regprocedure('public.acknowledge_pos_scan_event(uuid,text,text,text,text,numeric,text)') IS NOT NULL
  UNION ALL
  SELECT 'rpc', 'public.heartbeat_pos_pairing_session(uuid)', FALSE, to_regprocedure('public.heartbeat_pos_pairing_session(uuid)') IS NOT NULL
  UNION ALL
  SELECT 'rpc', 'public.disconnect_pos_pairing_session(uuid,text)', FALSE, to_regprocedure('public.disconnect_pos_pairing_session(uuid,text)') IS NOT NULL
) dep
ORDER BY dep.required DESC, dep.kind, dep.object_name;

-- 7. Inspect Existing Function Security Attributes & Grants (Catalog-Only)
SELECT
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS args,
  p.prosecdef AS is_security_definer,
  p.proconfig AS function_config,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_can_execute,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_can_execute,
  has_function_privilege('public', p.oid, 'EXECUTE') AS public_can_execute
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'is_caller_authorized_for_branch',
    '_assert_pos_pairing_caller_access',
    '_is_user_active_authorized_for_pos_branch',
    'is_pairing_session_pc_active',
    'create_pos_pairing_session',
    'claim_pos_pairing_session',
    'publish_pos_scan_event',
    'acknowledge_pos_scan_event',
    'heartbeat_pos_pairing_session',
    'disconnect_pos_pairing_session'
  )
ORDER BY p.proname;

-- 8. Check Active Pairing Sessions With Inactive/Suspended PC or Phone Members
--    (Dynamic & Safe When pairing sessions or employees table is absent)
DO $$
DECLARE
  v_rec RECORD;
  v_flagged_count INTEGER := 0;
BEGIN
  IF to_regclass('public.pos_scanner_pairing_sessions') IS NULL THEN
    RAISE NOTICE 'MISSING: public.pos_scanner_pairing_sessions does not exist — skipped active session member check.';
    RETURN;
  END IF;

  IF to_regclass('public.employees') IS NULL THEN
    RAISE NOTICE 'MISSING: public.employees does not exist — skipped active session member status join.';
    RETURN;
  END IF;

  FOR v_rec IN EXECUTE $q$
    SELECT
      s.id AS pairing_session_id,
      s.business_id,
      s.branch_id,
      s.status,
      s.pc_user_id,
      s.phone_user_id,
      e_pc.account_status AS pc_employee_status,
      e_phone.account_status AS phone_employee_status
    FROM public.pos_scanner_pairing_sessions s
    LEFT JOIN public.employees e_pc
      ON e_pc.business_id = s.business_id AND e_pc.user_id = s.pc_user_id
    LEFT JOIN public.employees e_phone
      ON e_phone.business_id = s.business_id AND e_phone.user_id = s.phone_user_id
    WHERE s.status IN ('waiting', 'connected')
      AND (
        COALESCE(e_pc.account_status, 'active') <> 'active'
        OR (s.phone_user_id IS NOT NULL AND COALESCE(e_phone.account_status, 'active') <> 'active')
      )
  $q$
  LOOP
    v_flagged_count := v_flagged_count + 1;
    RAISE WARNING 'Active pairing session % (biz=%, branch=%, status=%) has non-active member: pc_status=%, phone_status=%',
      v_rec.pairing_session_id,
      v_rec.business_id,
      v_rec.branch_id,
      v_rec.status,
      v_rec.pc_employee_status,
      v_rec.phone_employee_status;
  END LOOP;

  IF v_flagged_count = 0 THEN
    RAISE NOTICE 'OK: 0 active pairing sessions with inactive/suspended members.';
  END IF;
END $$;
