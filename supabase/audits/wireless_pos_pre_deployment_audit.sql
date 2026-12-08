-- ============================================================================
-- PROTIVA ERP: Wireless POS Scanner Pre-Deployment Read-Only Security Audit
-- ============================================================================
-- IMPORTANT:
--   1. This script is 100% READ-ONLY (SELECT statements only; zero DDL/DML).
--   2. Run this BEFORE applying:
--      supabase/migrations/20261211_corrective_wireless_pos_rls_schema_and_ownership.sql
--   3. Review every section's `audit_status` / `risk_flag` column before deploy.
-- ============================================================================

-- 1. Table Existence, RLS Status & Replica Identity
SELECT
  t.table_name,
  (c.oid IS NOT NULL) AS table_exists,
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
    WHEN c.oid IS NULL THEN 'INFO: Table does not exist yet (will be created by 20261211)'
    WHEN NOT COALESCE(c.relrowsecurity, FALSE) THEN 'CRITICAL: RLS IS DISABLED'
    WHEN c.relreplident <> 'f' THEN 'WARN: REPLICA IDENTITY is not FULL'
    ELSE 'OK'
  END AS audit_status
FROM (VALUES
  ('pos_scanner_pairing_sessions'),
  ('pos_scanner_events')
) AS t(table_name)
LEFT JOIN pg_namespace n ON n.nspname = 'public'
LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = t.table_name AND c.relkind = 'r'
ORDER BY t.table_name;

-- 2. Inspect ALL Existing RLS Policies (Detect Permissive Bypass Risks)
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

-- 3. Detect Duplicate Event / Token Rows Before Unique Indexes
DO $$
BEGIN
  IF to_regclass('public.pos_scanner_events') IS NOT NULL THEN
    RAISE NOTICE 'pos_scanner_events exists: checking duplicate (pairing_session_id, event_id) in next query.';
  END IF;
END $$;

SELECT
  'pos_scanner_events' AS source_table,
  COUNT(*) AS duplicate_key_groups
FROM (
  SELECT pairing_session_id, event_id
  FROM public.pos_scanner_events
  GROUP BY pairing_session_id, event_id
  HAVING COUNT(*) > 1
) dup
WHERE to_regclass('public.pos_scanner_events') IS NOT NULL;

-- 4. Schema Compatibility & Optional Column Audit (Zero Static Assumptions)
SELECT
  req.table_name,
  req.column_name,
  req.requirement_level,
  EXISTS (
    SELECT 1
    FROM information_schema.columns c
    WHERE c.table_schema = 'public'
      AND c.table_name = req.table_name
      AND c.column_name = req.column_name
  ) AS column_exists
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
  ('products', 'business_id', 'REQUIRED'),
  ('products', 'is_active', 'OPTIONAL_SCHEMA_SAFE'),
  ('products', 'branch_id', 'OPTIONAL_SCHEMA_SAFE'),
  ('product_variants', 'product_id', 'REQUIRED'),
  ('product_variants', 'business_id', 'OPTIONAL_SCHEMA_SAFE'),
  ('product_variants', 'is_active', 'OPTIONAL_SCHEMA_SAFE'),
  ('product_variants', 'branch_id', 'OPTIONAL_SCHEMA_SAFE')
) AS req(table_name, column_name, requirement_level)
ORDER BY req.requirement_level, req.table_name, req.column_name;

-- 5. Scanner Table Column Completeness Audit (When Tables Already Exist)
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
  ) AS column_exists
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
ORDER BY exp.table_name, column_exists ASC, exp.column_name;

-- 6. Required Extensions, Tables, Functions & RPC Signatures
SELECT
  dep.kind,
  dep.object_name,
  dep.present,
  CASE
    WHEN dep.required AND NOT dep.present THEN 'CRITICAL: Missing required dependency'
    WHEN NOT dep.required AND NOT dep.present THEN 'INFO: Optional dependency absent (safe fallback enabled)'
    ELSE 'OK'
  END AS audit_status
FROM (
  SELECT 'extension_fn' AS kind, 'pgcrypto gen_random_bytes(integer)' AS object_name, TRUE AS required,
    (to_regprocedure('extensions.gen_random_bytes(integer)') IS NOT NULL OR to_regprocedure('public.gen_random_bytes(integer)') IS NOT NULL) AS present
  UNION ALL
  SELECT 'extension_fn', 'pgcrypto digest(text,text)', TRUE,
    (to_regprocedure('extensions.digest(text,text)') IS NOT NULL OR to_regprocedure('public.digest(text,text)') IS NOT NULL)
  UNION ALL
  SELECT 'table', 'public.staff_branch_access', FALSE, to_regclass('public.staff_branch_access') IS NOT NULL
  UNION ALL
  SELECT 'table', 'public.role_permissions', FALSE, to_regclass('public.role_permissions') IS NOT NULL
  UNION ALL
  SELECT 'table', 'public.user_roles', FALSE, to_regclass('public.user_roles') IS NOT NULL
  UNION ALL
  SELECT 'function', 'public.is_active_staff_member(uuid)', TRUE, to_regprocedure('public.is_active_staff_member(uuid)') IS NOT NULL
  UNION ALL
  SELECT 'function', 'public.is_business_owner_or_admin(uuid)', TRUE, to_regprocedure('public.is_business_owner_or_admin(uuid)') IS NOT NULL
  UNION ALL
  SELECT 'function', 'public.has_module_permission(uuid,text,text)', TRUE, to_regprocedure('public.has_module_permission(uuid,text,text)') IS NOT NULL
  UNION ALL
  SELECT 'function', 'public.assert_caller_business_permission(uuid,text,text,boolean)', FALSE, to_regprocedure('public.assert_caller_business_permission(uuid,text,text,boolean)') IS NOT NULL
  UNION ALL
  SELECT 'function', 'public.is_business_operational(uuid)', FALSE, to_regprocedure('public.is_business_operational(uuid)') IS NOT NULL
  UNION ALL
  SELECT 'function', 'public.is_caller_authorized_for_branch(uuid,uuid)', FALSE, to_regprocedure('public.is_caller_authorized_for_branch(uuid,uuid)') IS NOT NULL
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
ORDER BY dep.kind, dep.object_name;

-- 7. Inspect Existing Function Security Attributes & Grants (Before Replacement)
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

-- 8. Check Current Active Pairing Sessions Whose PC or Phone Member Is Inactive/Suspended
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
WHERE to_regclass('public.pos_scanner_pairing_sessions') IS NOT NULL
  AND s.status IN ('waiting', 'connected')
  AND (
    COALESCE(e_pc.account_status, 'active') <> 'active'
    OR (s.phone_user_id IS NOT NULL AND COALESCE(e_phone.account_status, 'active') <> 'active')
  );
