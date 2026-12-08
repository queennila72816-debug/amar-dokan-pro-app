-- ============================================================================
-- PROTIVA ERP: Wireless POS Scanner Post-Deployment Verification SQL
-- ============================================================================
-- Run this AFTER applying:
--   supabase/migrations/20261211_corrective_wireless_pos_rls_schema_and_ownership.sql
--
-- Checks 1–6 are 100% read-only catalog verifications.
-- Check 7 provides rollback-safe verification queries you can run inside
-- BEGIN; ... ROLLBACK; with real UUIDs from your Supabase project.
-- ============================================================================

-- 1. Verify RLS Enabled & REPLICA IDENTITY FULL
SELECT
  c.relname AS table_name,
  c.relrowsecurity AS rls_enabled,
  c.relforcerowsecurity AS force_rls_enabled,
  (c.relreplident = 'f') AS replica_identity_full,
  EXISTS (
    SELECT 1
    FROM pg_publication_tables pt
    WHERE pt.pubname = 'supabase_realtime'
      AND pt.schemaname = 'public'
      AND pt.tablename = c.relname
  ) AS in_supabase_realtime,
  CASE
    WHEN c.relrowsecurity AND NOT c.relforcerowsecurity AND c.relreplident = 'f' THEN 'PASS'
    ELSE 'FAIL'
  END AS verification_status
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('pos_scanner_pairing_sessions', 'pos_scanner_events')
ORDER BY c.relname;

-- 2. Verify Unbypassable AS RESTRICTIVE Policies & Zero Direct Write Bypass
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
  p.permissive AS actual_permissive,
  p.cmd AS actual_cmd,
  p.roles AS actual_roles,
  CASE
    WHEN p.policyname IS NULL THEN 'FAIL: Missing required policy'
    WHEN p.permissive <> e.expected_permissive THEN 'FAIL: Wrong permissive/restrictive mode'
    WHEN p.cmd <> e.expected_cmd THEN 'FAIL: Wrong command scope'
    ELSE 'PASS'
  END AS verification_status
FROM expected_policies e
LEFT JOIN pg_policies p
  ON p.schemaname = 'public'
 AND p.tablename = e.tablename
 AND p.policyname = e.policyname
ORDER BY e.tablename, e.expected_permissive, e.policyname;

-- Verify no permissive write policies remain unblocked, and list ALL active policies
SELECT
  tablename,
  policyname,
  permissive,
  roles,
  cmd,
  qual,
  with_check
FROM pg_policies
WHERE schemaname = 'public'
  AND tablename IN ('pos_scanner_pairing_sessions', 'pos_scanner_events')
ORDER BY tablename, permissive DESC, cmd, policyname;

-- 3. Verify Required Unique Indexes Exist
SELECT
  tablename,
  indexname,
  indexdef
FROM pg_indexes
WHERE schemaname = 'public'
  AND tablename IN ('pos_scanner_pairing_sessions', 'pos_scanner_events')
  AND indexdef ILIKE '%UNIQUE%'
ORDER BY tablename, indexname;

-- 4. Verify SECURITY DEFINER, search_path & Least-Privilege Function Grants
SELECT
  p.proname AS function_name,
  pg_get_function_identity_arguments(p.oid) AS args,
  p.prosecdef AS is_security_definer,
  p.proconfig AS search_path_config,
  has_function_privilege('public', p.oid, 'EXECUTE') AS public_exec,
  has_function_privilege('anon', p.oid, 'EXECUTE') AS anon_exec,
  has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated_exec,
  CASE
    WHEN NOT p.prosecdef AND p.proname <> '_serialize_pos_pairing_session' THEN 'FAIL: Missing SECURITY DEFINER'
    WHEN has_function_privilege('public', p.oid, 'EXECUTE') THEN 'FAIL: PUBLIC has EXECUTE'
    WHEN has_function_privilege('anon', p.oid, 'EXECUTE') THEN 'FAIL: anon has EXECUTE'
    WHEN p.proname = '_is_user_active_authorized_for_pos_branch'
         AND has_function_privilege('authenticated', p.oid, 'EXECUTE') THEN 'FAIL: Internal user-probe helper exposed to authenticated'
    WHEN p.proname IN (
      'is_caller_authorized_for_branch',
      'is_pairing_session_pc_active',
      '_assert_pos_pairing_caller_access',
      'create_pos_pairing_session',
      'claim_pos_pairing_session',
      'publish_pos_scan_event',
      'acknowledge_pos_scan_event',
      'heartbeat_pos_pairing_session',
      'disconnect_pos_pairing_session'
    ) AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE') THEN 'FAIL: authenticated missing EXECUTE'
    WHEN NOT COALESCE(p.proconfig::TEXT, '') ILIKE '%search_path=public%' THEN 'FAIL: search_path not pinned'
    ELSE 'PASS'
  END AS verification_status
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN (
    'is_caller_authorized_for_branch',
    'is_pairing_session_pc_active',
    '_assert_pos_pairing_caller_access',
    '_is_user_active_authorized_for_pos_branch',
    '_serialize_pos_pairing_session',
    'create_pos_pairing_session',
    'claim_pos_pairing_session',
    'publish_pos_scan_event',
    'acknowledge_pos_scan_event',
    'heartbeat_pos_pairing_session',
    'disconnect_pos_pairing_session'
  )
ORDER BY p.proname;

-- 5. Verify Function Bodies Contain Zero Permissive Fallback & Zero Direct businesses.is_active Assumption
SELECT
  p.proname AS function_name,
  (pg_get_functiondef(p.oid) ILIKE '%v_assigned_branch IS NULL THEN%RETURN TRUE%') AS has_legacy_null_fallback,
  (pg_get_functiondef(p.oid) ~* '\mFROM\s+public\.businesses\s+b\b[\s\S]*\bb\.is_active\b') AS has_unsafe_biz_is_active_ref,
  CASE
    WHEN pg_get_functiondef(p.oid) ILIKE '%v_assigned_branch IS NULL THEN%RETURN TRUE%' THEN 'FAIL: Permissive fallback detected'
    WHEN pg_get_functiondef(p.oid) ~* '\mFROM\s+public\.businesses\s+b\b[\s\S]*\bb\.is_active\b' THEN 'FAIL: Direct businesses.is_active assumption'
    ELSE 'PASS'
  END AS verification_status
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

-- 6. Verify publish_pos_scan_event Enforces Cross-Business & Cross-Branch Product/Variant Ownership
SELECT
  p.proname,
  (pg_get_functiondef(p.oid) ILIKE '%resolved product belongs to another business%') AS checks_product_business,
  (pg_get_functiondef(p.oid) ILIKE '%resolved product belongs to another branch%') AS checks_product_branch,
  (pg_get_functiondef(p.oid) ILIKE '%Resolved variant does not belong to the specified product%') AS checks_variant_parent,
  (pg_get_functiondef(p.oid) ILIKE '%resolved product variant belongs to another branch%') AS checks_variant_branch,
  (pg_get_functiondef(p.oid) ILIKE '%originating PC POS%' OR pg_get_functiondef(p.oid) ILIKE '%paired PC POS account%') AS revalidates_pc_user
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('claim_pos_pairing_session', 'publish_pos_scan_event', 'acknowledge_pos_scan_event', 'heartbeat_pos_pairing_session', 'disconnect_pos_pairing_session')
ORDER BY p.proname;

-- ============================================================================
-- 7. TRANSACTION-SAFE LIVE SIMULATION HARNESS (MANUAL RUN — ALWAYS ROLLS BACK)
-- Replace the placeholder UUIDs below with real IDs from your workspace and
-- uncomment the DO $$ ... $$ block inside a manual BEGIN / ROLLBACK session.
-- ============================================================================
/*
BEGIN;
  SET LOCAL ROLE authenticated;

  -- Simulate an authorized branch staff or owner JWT:
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  PERFORM set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);

  -- A) Test Owner / Authorized Staff branch check:
  SELECT public.is_caller_authorized_for_branch(
    '00000000-0000-0000-0000-000000000010'::UUID, -- p_business_id
    '00000000-0000-0000-0000-000000000020'::UUID  -- p_branch_id
  ) AS branch_authorized;

  -- B) Test RLS visibility for current simulated JWT:
  SELECT COUNT(*) AS visible_sessions FROM public.pos_scanner_pairing_sessions;
  SELECT COUNT(*) AS visible_events FROM public.pos_scanner_events;

  -- C) Test direct write denial (must fail with RLS violation 42501):
  -- DELETE FROM public.pos_scanner_pairing_sessions WHERE FALSE;
ROLLBACK;
*/
