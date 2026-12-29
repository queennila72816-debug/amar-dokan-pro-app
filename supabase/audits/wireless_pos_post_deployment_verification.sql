-- ============================================================================
-- PROTIVA ERP: Wireless POS Scanner Complete Post-Deployment Verification
-- File: supabase/audits/wireless_pos_post_deployment_verification.sql
--
-- WHY A SINGLE UNIFIED RESULT TABLE?
--   Supabase SQL Editor only displays the result grid of the LAST SELECT
--   statement in a multi-statement script. Running this script returns ALL 12
--   verification sections together in ONE complete, clearly labeled result set
--   (plus row 00: OVERALL SUMMARY with exact PASS/FAIL/INFO counts).
--
-- GUARANTEES:
--   1. 100% READ-ONLY (zero INSERT, UPDATE, DELETE, DROP, ALTER, CREATE,
--      GRANT, or REVOKE statements).
--   2. Safe even if scanner tables, functions, or realtime publication are
--      missing (uses to_regclass / to_regprocedure / pg_catalog only).
--   3. Role-appropriate per-RPC checks (product/variant checks are ONLY
--      applied to publish_pos_scan_event — N/A on the other 5 RPCs).
--   4. Verifies migrations 20261229 + 20261230 end-to-end.
-- ============================================================================

WITH
-- ----------------------------------------------------------------------------
-- Expected Catalog Definitions
-- ----------------------------------------------------------------------------
expected_tables(table_name) AS (
  VALUES
    ('pos_scanner_pairing_sessions'),
    ('pos_scanner_events')
),
expected_policies(table_name, policy_name, expected_permissive, expected_cmd) AS (
  VALUES
    ('pos_scanner_pairing_sessions', 'pos_pairing_sessions_select', 'PERMISSIVE', 'SELECT'),
    ('pos_scanner_pairing_sessions', 'pos_pairing_sessions_strict_guard', 'RESTRICTIVE', 'ALL'),
    ('pos_scanner_pairing_sessions', 'pos_pairing_sessions_no_direct_update', 'RESTRICTIVE', 'UPDATE'),
    ('pos_scanner_pairing_sessions', 'pos_pairing_sessions_no_direct_delete', 'RESTRICTIVE', 'DELETE'),
    ('pos_scanner_events', 'pos_scanner_events_select', 'PERMISSIVE', 'SELECT'),
    ('pos_scanner_events', 'pos_scanner_events_strict_guard', 'RESTRICTIVE', 'ALL'),
    ('pos_scanner_events', 'pos_scanner_events_no_direct_update', 'RESTRICTIVE', 'UPDATE'),
    ('pos_scanner_events', 'pos_scanner_events_no_direct_delete', 'RESTRICTIVE', 'DELETE')
),
expected_functions(fn_kind, fn_name, sig, expect_secdef, expect_search_path, expect_auth_exec) AS (
  VALUES
    ('rpc', 'create_pos_pairing_session', 'public.create_pos_pairing_session(uuid,uuid,text,text,integer)', TRUE, 'public, extensions', TRUE),
    ('rpc', 'claim_pos_pairing_session', 'public.claim_pos_pairing_session(text,text)', TRUE, 'public, extensions', TRUE),
    ('rpc', 'publish_pos_scan_event', 'public.publish_pos_scan_event(uuid,text,text,uuid,uuid)', TRUE, 'public, extensions', TRUE),
    ('rpc', 'acknowledge_pos_scan_event', 'public.acknowledge_pos_scan_event(uuid,text,text,text,text,numeric,text)', TRUE, 'public, extensions', TRUE),
    ('rpc', 'heartbeat_pos_pairing_session', 'public.heartbeat_pos_pairing_session(uuid)', TRUE, 'public, extensions', TRUE),
    ('rpc', 'disconnect_pos_pairing_session', 'public.disconnect_pos_pairing_session(uuid,text)', TRUE, 'public, extensions', TRUE),
    ('helper', '_assert_pos_pairing_caller_access', 'public._assert_pos_pairing_caller_access(uuid,text,text,boolean)', TRUE, 'public, extensions', TRUE),
    ('helper', '_is_user_active_authorized_for_pos_branch', 'public._is_user_active_authorized_for_pos_branch(uuid,uuid,uuid,text)', TRUE, 'public, extensions', FALSE),
    ('helper', 'is_caller_authorized_for_branch', 'public.is_caller_authorized_for_branch(uuid,uuid)', TRUE, 'public, extensions', TRUE),
    ('helper', 'is_pairing_session_pc_active', 'public.is_pairing_session_pc_active(uuid)', TRUE, 'public, extensions', TRUE),
    ('helper', '_serialize_pos_pairing_session', 'public._serialize_pos_pairing_session(public.pos_scanner_pairing_sessions,text)', FALSE, 'public', TRUE)
),
expected_columns(table_name, column_name) AS (
  SELECT 'pos_scanner_pairing_sessions', unnest(ARRAY[
    'id', 'business_id', 'branch_id', 'branch_name', 'pos_session_id',
    'pc_user_id', 'pc_device_label', 'pairing_token_hash', 'status',
    'claimed_at', 'phone_user_id', 'phone_device_label', 'qr_expires_at',
    'session_expires_at', 'expires_at', 'last_heartbeat_at',
    'last_activity_at', 'revoked_reason', 'created_at', 'updated_at'
  ])
  UNION ALL
  SELECT 'pos_scanner_events', unnest(ARRAY[
    'id', 'pairing_session_id', 'business_id', 'branch_id', 'event_id',
    'sender_user_id', 'scanned_code', 'resolved_product_id',
    'resolved_variant_id', 'status', 'ack_product_name',
    'ack_variant_label', 'ack_quantity_in_cart', 'ack_message',
    'ack_by_user_id', 'ack_at', 'created_at'
  ])
),
expected_fks(table_name, col_name, target_table) AS (
  VALUES
    ('pos_scanner_pairing_sessions', 'business_id', 'businesses'),
    ('pos_scanner_pairing_sessions', 'branch_id', 'branches'),
    ('pos_scanner_pairing_sessions', 'pc_user_id', 'users'),
    ('pos_scanner_pairing_sessions', 'phone_user_id', 'users'),
    ('pos_scanner_events', 'pairing_session_id', 'pos_scanner_pairing_sessions'),
    ('pos_scanner_events', 'business_id', 'businesses'),
    ('pos_scanner_events', 'branch_id', 'branches'),
    ('pos_scanner_events', 'sender_user_id', 'users'),
    ('pos_scanner_events', 'ack_by_user_id', 'users')
),

-- ----------------------------------------------------------------------------
-- Section 01: Both Scanner Tables Exist (Expected: 2/2)
-- ----------------------------------------------------------------------------
s01_tables AS (
  SELECT
    '01'::TEXT AS check_no,
    '01. Table Existence'::TEXT AS section,
    'public.' || et.table_name AS item,
    'EXISTS'::TEXT AS expected,
    CASE WHEN to_regclass('public.' || et.table_name) IS NOT NULL THEN 'EXISTS' ELSE 'MISSING' END AS actual,
    CASE WHEN to_regclass('public.' || et.table_name) IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS status,
    CASE WHEN to_regclass('public.' || et.table_name) IS NOT NULL THEN 'Table present' ELSE 'Missing — run 20261229 migration' END AS details
  FROM expected_tables et
),

-- ----------------------------------------------------------------------------
-- Section 02: RLS Enabled & NO FORCE RLS (Expected: 2/2)
-- ----------------------------------------------------------------------------
s02_rls_enabled AS (
  SELECT
    '02'::TEXT AS check_no,
    '02. RLS Status'::TEXT AS section,
    'public.' || et.table_name AS item,
    'rls=true, force_rls=false'::TEXT AS expected,
    CASE
      WHEN c.oid IS NULL THEN 'TABLE MISSING'
      ELSE 'rls=' || c.relrowsecurity::TEXT || ', force_rls=' || c.relforcerowsecurity::TEXT
    END AS actual,
    CASE
      WHEN c.oid IS NOT NULL AND c.relrowsecurity AND NOT c.relforcerowsecurity THEN 'PASS'
      ELSE 'FAIL'
    END AS status,
    CASE
      WHEN c.oid IS NULL THEN 'Table does not exist'
      WHEN NOT c.relrowsecurity THEN 'CRITICAL: RLS disabled'
      WHEN c.relforcerowsecurity THEN 'FORCE RLS enabled — may block SECURITY DEFINER RPCs'
      ELSE 'RLS enabled; SECURITY DEFINER RPCs operate cleanly'
    END AS details
  FROM expected_tables et
  LEFT JOIN pg_namespace n ON n.nspname = 'public'
  LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = et.table_name AND c.relkind = 'r'
),

-- ----------------------------------------------------------------------------
-- Section 03: All 8 Expected RLS Policies (Mode & Command) + Summary Gate
-- ----------------------------------------------------------------------------
s03_policies_detail AS (
  SELECT
    '03'::TEXT AS check_no,
    '03. RLS Policies (8/8)'::TEXT AS section,
    ep.table_name || '.' || ep.policy_name AS item,
    ep.expected_permissive || ' ' || ep.expected_cmd AS expected,
    CASE
      WHEN p.policyname IS NULL THEN 'MISSING'
      ELSE p.permissive || ' ' || p.cmd
    END AS actual,
    CASE
      WHEN p.policyname IS NOT NULL
       AND p.permissive = ep.expected_permissive
       AND p.cmd = ep.expected_cmd THEN 'PASS'
      ELSE 'FAIL'
    END AS status,
    CASE
      WHEN p.policyname IS NULL THEN 'Policy missing — run 20261229 migration'
      WHEN p.permissive <> ep.expected_permissive THEN 'Wrong permissive/restrictive mode'
      WHEN p.cmd <> ep.expected_cmd THEN 'Wrong command scope'
      ELSE 'Roles: ' || array_to_string(p.roles, ', ')
    END AS details
  FROM expected_policies ep
  LEFT JOIN pg_policies p
    ON p.schemaname = 'public'
   AND p.tablename = ep.table_name
   AND p.policyname = ep.policy_name
),
s03_policies_summary AS (
  SELECT
    '03S'::TEXT AS check_no,
    '03. RLS Policies (8/8)'::TEXT AS section,
    'Summary Gate'::TEXT AS item,
    '8/8 policies'::TEXT AS expected,
    COUNT(*) FILTER (WHERE status = 'PASS')::TEXT || '/8 policies' AS actual,
    CASE WHEN COUNT(*) FILTER (WHERE status = 'PASS') = 8 THEN 'PASS' ELSE 'FAIL' END AS status,
    CASE
      WHEN COUNT(*) FILTER (WHERE status = 'PASS') = 8 THEN 'PASS: 8/8 required RLS policies present'
      ELSE 'FAIL: ' || (8 - COUNT(*) FILTER (WHERE status = 'PASS'))::TEXT || '/8 required RLS policies missing or misconfigured'
    END AS details
  FROM s03_policies_detail
),

-- ----------------------------------------------------------------------------
-- Section 04: All 6 RPC Functions + 5 Helpers Exist With Exact Signatures
-- ----------------------------------------------------------------------------
s04_functions AS (
  SELECT
    '04'::TEXT AS check_no,
    '04. Function Signatures'::TEXT AS section,
    ef.fn_kind || ': ' || ef.fn_name AS item,
    ef.sig AS expected,
    CASE WHEN to_regprocedure(ef.sig) IS NOT NULL THEN 'EXISTS' ELSE 'MISSING' END AS actual,
    CASE WHEN to_regprocedure(ef.sig) IS NOT NULL THEN 'PASS' ELSE 'FAIL' END AS status,
    CASE
      WHEN to_regprocedure(ef.sig) IS NOT NULL THEN 'Exact signature present'
      ELSE 'Missing signature — run 20261229 & 20261230 migrations'
    END AS details
  FROM expected_functions ef
),

-- ----------------------------------------------------------------------------
-- Section 05: Per-RPC Authorization Verification Matrix (Role-Appropriate)
-- ----------------------------------------------------------------------------
s05_rpc_auth AS (
  SELECT
    '05'::TEXT AS check_no,
    '05. RPC Authorization'::TEXT AS section,
    ef.fn_name AS item,
    CASE ef.fn_name
      WHEN 'create_pos_pairing_session' THEN 'auth + biz/branch + active branch + sha256 token + PC reval'
      WHEN 'claim_pos_pairing_session' THEN 'token sha256 + single-use + dual expiry + auth-before-mutate + biz/branch + PC reval (product: N/A)'
      WHEN 'publish_pos_scan_event' THEN 'phone owner + biz/branch + PC reval + session active + product/variant checks + branch-scoped dedup'
      WHEN 'acknowledge_pos_scan_event' THEN 'PC/owner + biz/branch + PC/phone reval + branch-scoped event update + missing-event error (product: N/A)'
      WHEN 'heartbeat_pos_pairing_session' THEN 'device/owner + caller/PC/phone branch reval + expiry + active-only extend (product: N/A)'
      WHEN 'disconnect_pos_pairing_session' THEN 'device/owner + biz/branch + PC/phone reval + active-only close + bounded reason (product: N/A)'
    END AS expected,
    CASE
      WHEN p.oid IS NULL THEN 'MISSING'
      WHEN (
        pg_get_functiondef(p.oid) ILIKE '%_assert_pos_pairing_caller_access%'
        AND pg_get_functiondef(p.oid) ILIKE '%is_caller_authorized_for_branch%'
        AND (
          (ef.fn_name = 'create_pos_pairing_session'
            AND pg_get_functiondef(p.oid) ILIKE '%digest(%''sha256''%'
            AND pg_get_functiondef(p.oid) ILIKE '%gen_random_bytes%'
            AND pg_get_functiondef(p.oid) ILIKE '%_is_user_active_authorized_for_pos_branch(p_business_id, v_uid,%')
          OR (ef.fn_name = 'claim_pos_pairing_session'
            AND pg_get_functiondef(p.oid) ILIKE '%digest(%''sha256''%'
            AND pg_get_functiondef(p.oid) ILIKE '%v_row.phone_user_id IS NOT NULL%'
            AND pg_get_functiondef(p.oid) ILIKE '%v_row.qr_expires_at < NOW()%'
            AND pg_get_functiondef(p.oid) ILIKE '%originating PC POS%')
          OR (ef.fn_name = 'publish_pos_scan_event'
            AND pg_get_functiondef(p.oid) ILIKE '%v_session.phone_user_id IS DISTINCT FROM v_uid%'
            AND pg_get_functiondef(p.oid) ILIKE '%resolved product belongs to another business%'
            AND pg_get_functiondef(p.oid) ILIKE '%resolved product belongs to another branch%'
            AND pg_get_functiondef(p.oid) ILIKE '%Resolved variant does not belong to the specified product%'
            AND pg_get_functiondef(p.oid) ILIKE '%resolved product variant belongs to another branch%'
            AND pg_get_functiondef(p.oid) ILIKE '%branch_id IS NOT DISTINCT FROM v_session.branch_id%'
            AND pg_get_functiondef(p.oid) ILIKE '%paired PC POS account%')
          OR (ef.fn_name = 'acknowledge_pos_scan_event'
            AND pg_get_functiondef(p.oid) ILIKE '%only the paired PC POS operator can acknowledge events%'
            AND pg_get_functiondef(p.oid) ILIKE '%branch_id IS NOT DISTINCT FROM v_session.branch_id%'
            AND pg_get_functiondef(p.oid) ILIKE '%Scan event not found for this pairing session and branch%'
            AND pg_get_functiondef(p.oid) ILIKE '%paired PC POS account%')
          OR (ef.fn_name = 'heartbeat_pos_pairing_session'
            AND pg_get_functiondef(p.oid) ILIKE '%v_session.phone_user_id IS DISTINCT FROM v_uid%'
            AND pg_get_functiondef(p.oid) ILIKE '%_is_user_active_authorized_for_pos_branch(v_session.business_id, v_uid,%'
            AND pg_get_functiondef(p.oid) ILIKE '%v_session.status IN (''waiting'', ''connected'')%'
            AND pg_get_functiondef(p.oid) ILIKE '%paired PC POS account%')
          OR (ef.fn_name = 'disconnect_pos_pairing_session'
            AND pg_get_functiondef(p.oid) ILIKE '%v_session.phone_user_id IS DISTINCT FROM v_uid%'
            AND pg_get_functiondef(p.oid) ILIKE '%v_session.status IN (''waiting'', ''connected'')%'
            AND pg_get_functiondef(p.oid) ILIKE '%LEFT(COALESCE(NULLIF(BTRIM(p_reason)%'
            AND pg_get_functiondef(p.oid) ILIKE '%paired PC POS account%')
        )
      ) THEN 'VERIFIED'
      ELSE 'MISSING GUARD'
    END AS actual,
    CASE
      WHEN p.oid IS NULL THEN 'FAIL'
      WHEN (
        pg_get_functiondef(p.oid) ILIKE '%_assert_pos_pairing_caller_access%'
        AND pg_get_functiondef(p.oid) ILIKE '%is_caller_authorized_for_branch%'
        AND (
          (ef.fn_name = 'create_pos_pairing_session'
            AND pg_get_functiondef(p.oid) ILIKE '%digest(%''sha256''%'
            AND pg_get_functiondef(p.oid) ILIKE '%gen_random_bytes%'
            AND pg_get_functiondef(p.oid) ILIKE '%_is_user_active_authorized_for_pos_branch(p_business_id, v_uid,%')
          OR (ef.fn_name = 'claim_pos_pairing_session'
            AND pg_get_functiondef(p.oid) ILIKE '%digest(%''sha256''%'
            AND pg_get_functiondef(p.oid) ILIKE '%v_row.phone_user_id IS NOT NULL%'
            AND pg_get_functiondef(p.oid) ILIKE '%v_row.qr_expires_at < NOW()%'
            AND pg_get_functiondef(p.oid) ILIKE '%originating PC POS%')
          OR (ef.fn_name = 'publish_pos_scan_event'
            AND pg_get_functiondef(p.oid) ILIKE '%v_session.phone_user_id IS DISTINCT FROM v_uid%'
            AND pg_get_functiondef(p.oid) ILIKE '%resolved product belongs to another business%'
            AND pg_get_functiondef(p.oid) ILIKE '%resolved product belongs to another branch%'
            AND pg_get_functiondef(p.oid) ILIKE '%Resolved variant does not belong to the specified product%'
            AND pg_get_functiondef(p.oid) ILIKE '%resolved product variant belongs to another branch%'
            AND pg_get_functiondef(p.oid) ILIKE '%branch_id IS NOT DISTINCT FROM v_session.branch_id%'
            AND pg_get_functiondef(p.oid) ILIKE '%paired PC POS account%')
          OR (ef.fn_name = 'acknowledge_pos_scan_event'
            AND pg_get_functiondef(p.oid) ILIKE '%only the paired PC POS operator can acknowledge events%'
            AND pg_get_functiondef(p.oid) ILIKE '%branch_id IS NOT DISTINCT FROM v_session.branch_id%'
            AND pg_get_functiondef(p.oid) ILIKE '%Scan event not found for this pairing session and branch%'
            AND pg_get_functiondef(p.oid) ILIKE '%paired PC POS account%')
          OR (ef.fn_name = 'heartbeat_pos_pairing_session'
            AND pg_get_functiondef(p.oid) ILIKE '%v_session.phone_user_id IS DISTINCT FROM v_uid%'
            AND pg_get_functiondef(p.oid) ILIKE '%_is_user_active_authorized_for_pos_branch(v_session.business_id, v_uid,%'
            AND pg_get_functiondef(p.oid) ILIKE '%v_session.status IN (''waiting'', ''connected'')%'
            AND pg_get_functiondef(p.oid) ILIKE '%paired PC POS account%')
          OR (ef.fn_name = 'disconnect_pos_pairing_session'
            AND pg_get_functiondef(p.oid) ILIKE '%v_session.phone_user_id IS DISTINCT FROM v_uid%'
            AND pg_get_functiondef(p.oid) ILIKE '%v_session.status IN (''waiting'', ''connected'')%'
            AND pg_get_functiondef(p.oid) ILIKE '%LEFT(COALESCE(NULLIF(BTRIM(p_reason)%'
            AND pg_get_functiondef(p.oid) ILIKE '%paired PC POS account%')
        )
      ) THEN 'PASS'
      ELSE 'FAIL'
    END AS status,
    CASE
      WHEN p.oid IS NULL THEN 'Function missing'
      WHEN ef.fn_name = 'publish_pos_scan_event' THEN 'product_variant_check_scope=REQUIRED'
      ELSE 'product_variant_check_scope=N/A (no product/variant params)'
    END AS details
  FROM expected_functions ef
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure(ef.sig)
  WHERE ef.fn_kind = 'rpc'
),

-- ----------------------------------------------------------------------------
-- Section 06: Function EXECUTE Grants (PUBLIC=false, anon=false, auth least-priv)
-- ----------------------------------------------------------------------------
s06_grants AS (
  SELECT
    '06'::TEXT AS check_no,
    '06. EXECUTE Grants'::TEXT AS section,
    ef.fn_kind || ': ' || ef.fn_name AS item,
    'public=false, anon=false, auth=' || ef.expect_auth_exec::TEXT AS expected,
    CASE
      WHEN p.oid IS NULL THEN 'MISSING'
      ELSE 'public=' || has_function_privilege('public', p.oid, 'EXECUTE')::TEXT
           || ', anon=' || has_function_privilege('anon', p.oid, 'EXECUTE')::TEXT
           || ', auth=' || has_function_privilege('authenticated', p.oid, 'EXECUTE')::TEXT
    END AS actual,
    CASE
      WHEN p.oid IS NOT NULL
       AND NOT has_function_privilege('public', p.oid, 'EXECUTE')
       AND NOT has_function_privilege('anon', p.oid, 'EXECUTE')
       AND has_function_privilege('authenticated', p.oid, 'EXECUTE') = ef.expect_auth_exec
      THEN 'PASS'
      ELSE 'FAIL'
    END AS status,
    CASE
      WHEN p.oid IS NULL THEN 'Function missing'
      WHEN has_function_privilege('public', p.oid, 'EXECUTE') THEN 'CRITICAL: PUBLIC has EXECUTE'
      WHEN has_function_privilege('anon', p.oid, 'EXECUTE') THEN 'CRITICAL: anon has EXECUTE'
      WHEN NOT ef.expect_auth_exec AND has_function_privilege('authenticated', p.oid, 'EXECUTE') THEN 'CRITICAL: Internal user-probe helper exposed to authenticated'
      WHEN ef.expect_auth_exec AND NOT has_function_privilege('authenticated', p.oid, 'EXECUTE') THEN 'authenticated missing EXECUTE'
      WHEN NOT ef.expect_auth_exec THEN 'Least-privilege OK (service_role only)'
      ELSE 'Least-privilege OK (authenticated)'
    END AS details
  FROM expected_functions ef
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure(ef.sig)
),

-- ----------------------------------------------------------------------------
-- Section 07: SECURITY DEFINER & Pinned search_path
-- ----------------------------------------------------------------------------
s07_secdef AS (
  SELECT
    '07'::TEXT AS check_no,
    '07. SECURITY DEFINER & search_path'::TEXT AS section,
    ef.fn_kind || ': ' || ef.fn_name AS item,
    'secdef=' || ef.expect_secdef::TEXT || ', search_path=' || ef.expect_search_path AS expected,
    CASE
      WHEN p.oid IS NULL THEN 'MISSING'
      ELSE 'secdef=' || p.prosecdef::TEXT || ', config=' || COALESCE(array_to_string(p.proconfig, '; '), 'NONE')
    END AS actual,
    CASE
      WHEN p.oid IS NOT NULL
       AND p.prosecdef = ef.expect_secdef
       AND REGEXP_REPLACE(COALESCE(array_to_string(p.proconfig, ';'), ''), '["\s]+', '', 'g')
           ILIKE '%search_path=' || REGEXP_REPLACE(ef.expect_search_path, '\s+', '', 'g') || '%'
      THEN 'PASS'
      ELSE 'FAIL'
    END AS status,
    CASE
      WHEN p.oid IS NULL THEN 'Function missing'
      WHEN p.prosecdef <> ef.expect_secdef THEN 'Unexpected SECURITY DEFINER setting'
      WHEN NOT (REGEXP_REPLACE(COALESCE(array_to_string(p.proconfig, ';'), ''), '["\s]+', '', 'g')
                ILIKE '%search_path=' || REGEXP_REPLACE(ef.expect_search_path, '\s+', '', 'g') || '%') THEN 'search_path not pinned securely'
      ELSE 'Hardened'
    END AS details
  FROM expected_functions ef
  LEFT JOIN pg_proc p ON p.oid = to_regprocedure(ef.sig)
),

-- ----------------------------------------------------------------------------
-- Section 08: Realtime Publication Membership & REPLICA IDENTITY FULL
-- ----------------------------------------------------------------------------
s08_realtime AS (
  SELECT
    '08'::TEXT AS check_no,
    '08. Realtime Publication'::TEXT AS section,
    'public.' || et.table_name AS item,
    'in_realtime=true, replica_identity=FULL'::TEXT AS expected,
    CASE
      WHEN c.oid IS NULL THEN 'TABLE MISSING'
      ELSE 'in_realtime=' || EXISTS (
        SELECT 1 FROM pg_publication_tables pt
        WHERE pt.pubname = 'supabase_realtime'
          AND pt.schemaname = 'public'
          AND pt.tablename = et.table_name
      )::TEXT || ', replica_identity=' || CASE c.relreplident WHEN 'f' THEN 'FULL' WHEN 'd' THEN 'DEFAULT' WHEN 'n' THEN 'NOTHING' ELSE c.relreplident::TEXT END
    END AS actual,
    CASE
      WHEN c.oid IS NOT NULL
       AND c.relreplident = 'f'
       AND EXISTS (
         SELECT 1 FROM pg_publication_tables pt
         WHERE pt.pubname = 'supabase_realtime'
           AND pt.schemaname = 'public'
           AND pt.tablename = et.table_name
       ) THEN 'PASS'
      ELSE 'FAIL'
    END AS status,
    CASE
      WHEN c.oid IS NULL THEN 'Table missing'
      WHEN NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN 'Publication supabase_realtime not found'
      WHEN c.relreplident <> 'f' THEN 'REPLICA IDENTITY is not FULL'
      ELSE 'Subscribed to supabase_realtime'
    END AS details
  FROM expected_tables et
  LEFT JOIN pg_namespace n ON n.nspname = 'public'
  LEFT JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = et.table_name AND c.relkind = 'r'
),

-- ----------------------------------------------------------------------------
-- Section 09: Required Indexes Exist (Expected: 7/7)
-- ----------------------------------------------------------------------------
s09_indexes AS (
  SELECT
    '09'::TEXT AS check_no,
    '09. Required Indexes'::TEXT AS section,
    idx.label AS item,
    idx.expected_desc AS expected,
    CASE WHEN idx.present THEN 'EXISTS' ELSE 'MISSING' END AS actual,
    CASE WHEN idx.present THEN 'PASS' ELSE 'FAIL' END AS status,
    idx.note AS details
  FROM (
    SELECT 'idx_pos_pairing_biz_status' AS label, 'btree on (business_id, status, expires_at)' AS expected_desc,
      EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'pos_scanner_pairing_sessions' AND indexname = 'idx_pos_pairing_biz_status') AS present,
      'Session lookup index' AS note
    UNION ALL
    SELECT 'idx_pos_pairing_pc_user', 'btree on (pc_user_id, pos_session_id, status)',
      EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'pos_scanner_pairing_sessions' AND indexname = 'idx_pos_pairing_pc_user'),
      'PC session index'
    UNION ALL
    SELECT 'idx_pos_pairing_phone_user', 'btree on (phone_user_id, status)',
      EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'pos_scanner_pairing_sessions' AND indexname = 'idx_pos_pairing_phone_user'),
      'Phone session index'
    UNION ALL
    SELECT 'unique(pairing_token_hash)', 'UNIQUE index on pos_scanner_pairing_sessions(pairing_token_hash)',
      EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'pos_scanner_pairing_sessions' AND indexdef ILIKE '%UNIQUE%' AND indexdef ~* '\(pairing_token_hash\)'),
      'Prevents duplicate pairing token hashes'
    UNION ALL
    SELECT 'idx_pos_scanner_events_session_created', 'btree on (pairing_session_id, created_at)',
      EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'pos_scanner_events' AND indexname = 'idx_pos_scanner_events_session_created'),
      'Event feed index'
    UNION ALL
    SELECT 'idx_pos_scanner_events_biz_status', 'btree on (business_id, status, created_at)',
      EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'pos_scanner_events' AND indexname = 'idx_pos_scanner_events_biz_status'),
      'Event status index'
    UNION ALL
    SELECT 'unique(pairing_session_id, event_id)', 'UNIQUE index on pos_scanner_events(pairing_session_id, event_id)',
      EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND tablename = 'pos_scanner_events' AND indexdef ILIKE '%UNIQUE%' AND indexdef ~* '\(pairing_session_id,\s*event_id\)'),
      'Ensures idempotent scan event deduplication'
  ) idx
),

-- ----------------------------------------------------------------------------
-- Section 10: Direct Client INSERT, UPDATE & DELETE Protection
-- ----------------------------------------------------------------------------
s10_write_protection AS (
  SELECT
    '10'::TEXT AS check_no,
    '10. Direct Write Blockers'::TEXT AS section,
    wp.table_name || ' (' || wp.op || ')' AS item,
    'BLOCKED by RESTRICTIVE false'::TEXT AS expected,
    CASE WHEN wp.blocked THEN 'BLOCKED' ELSE 'UNPROTECTED' END AS actual,
    CASE WHEN wp.blocked THEN 'PASS' ELSE 'FAIL' END AS status,
    wp.note AS details
  FROM (
    SELECT 'pos_scanner_pairing_sessions' AS table_name, 'INSERT' AS op,
      EXISTS (
        SELECT 1 FROM pg_policies p
        WHERE p.schemaname = 'public' AND p.tablename = 'pos_scanner_pairing_sessions'
          AND p.policyname = 'pos_pairing_sessions_strict_guard' AND p.permissive = 'RESTRICTIVE' AND p.cmd = 'ALL'
          AND LOWER(REGEXP_REPLACE(COALESCE(p.with_check, ''), '[()\s]+', '', 'g')) = 'false'
      ) AS blocked,
      'Blocked by pos_pairing_sessions_strict_guard WITH CHECK (FALSE)' AS note
    UNION ALL
    SELECT 'pos_scanner_pairing_sessions', 'UPDATE',
      EXISTS (
        SELECT 1 FROM pg_policies p
        WHERE p.schemaname = 'public' AND p.tablename = 'pos_scanner_pairing_sessions'
          AND p.policyname = 'pos_pairing_sessions_no_direct_update' AND p.permissive = 'RESTRICTIVE' AND p.cmd = 'UPDATE'
          AND LOWER(REGEXP_REPLACE(COALESCE(p.qual, ''), '[()\s]+', '', 'g')) = 'false'
          AND LOWER(REGEXP_REPLACE(COALESCE(p.with_check, ''), '[()\s]+', '', 'g')) = 'false'
      ),
      'Blocked by pos_pairing_sessions_no_direct_update USING/WITH CHECK (FALSE)'
    UNION ALL
    SELECT 'pos_scanner_pairing_sessions', 'DELETE',
      EXISTS (
        SELECT 1 FROM pg_policies p
        WHERE p.schemaname = 'public' AND p.tablename = 'pos_scanner_pairing_sessions'
          AND p.policyname = 'pos_pairing_sessions_no_direct_delete' AND p.permissive = 'RESTRICTIVE' AND p.cmd = 'DELETE'
          AND LOWER(REGEXP_REPLACE(COALESCE(p.qual, ''), '[()\s]+', '', 'g')) = 'false'
      ),
      'Blocked by pos_pairing_sessions_no_direct_delete USING (FALSE)'
    UNION ALL
    SELECT 'pos_scanner_events', 'INSERT',
      EXISTS (
        SELECT 1 FROM pg_policies p
        WHERE p.schemaname = 'public' AND p.tablename = 'pos_scanner_events'
          AND p.policyname = 'pos_scanner_events_strict_guard' AND p.permissive = 'RESTRICTIVE' AND p.cmd = 'ALL'
          AND LOWER(REGEXP_REPLACE(COALESCE(p.with_check, ''), '[()\s]+', '', 'g')) = 'false'
      ),
      'Blocked by pos_scanner_events_strict_guard WITH CHECK (FALSE)'
    UNION ALL
    SELECT 'pos_scanner_events', 'UPDATE',
      EXISTS (
        SELECT 1 FROM pg_policies p
        WHERE p.schemaname = 'public' AND p.tablename = 'pos_scanner_events'
          AND p.policyname = 'pos_scanner_events_no_direct_update' AND p.permissive = 'RESTRICTIVE' AND p.cmd = 'UPDATE'
          AND LOWER(REGEXP_REPLACE(COALESCE(p.qual, ''), '[()\s]+', '', 'g')) = 'false'
          AND LOWER(REGEXP_REPLACE(COALESCE(p.with_check, ''), '[()\s]+', '', 'g')) = 'false'
      ),
      'Blocked by pos_scanner_events_no_direct_update USING/WITH CHECK (FALSE)'
    UNION ALL
    SELECT 'pos_scanner_events', 'DELETE',
      EXISTS (
        SELECT 1 FROM pg_policies p
        WHERE p.schemaname = 'public' AND p.tablename = 'pos_scanner_events'
          AND p.policyname = 'pos_scanner_events_no_direct_delete' AND p.permissive = 'RESTRICTIVE' AND p.cmd = 'DELETE'
          AND LOWER(REGEXP_REPLACE(COALESCE(p.qual, ''), '[()\s]+', '', 'g')) = 'false'
      ),
      'Blocked by pos_scanner_events_no_direct_delete USING (FALSE)'
  ) wp
  UNION ALL
  -- Check for any unexpected permissive non-SELECT policies (INFO if blocked, FAIL if unexpected count)
  SELECT
    '10I'::TEXT,
    '10. Direct Write Blockers'::TEXT,
    'Legacy permissive non-SELECT policies'::TEXT,
    '0 policies'::TEXT,
    COUNT(*)::TEXT || ' policies',
    CASE WHEN COUNT(*) = 0 THEN 'PASS' ELSE 'INFO' END,
    CASE WHEN COUNT(*) = 0 THEN 'No permissive write policies present' ELSE 'Blocked by AS RESTRICTIVE guards — review manually' END
  FROM pg_policies p
  WHERE p.schemaname = 'public'
    AND p.tablename IN ('pos_scanner_pairing_sessions', 'pos_scanner_events')
    AND p.permissive = 'PERMISSIVE'
    AND p.cmd <> 'SELECT'
),

-- ----------------------------------------------------------------------------
-- Section 11: Scanner Table Columns (37/37), Primary Keys, FKs & Status CHECKs
-- ----------------------------------------------------------------------------
s11_schema AS (
  SELECT
    '11'::TEXT AS check_no,
    '11. Columns & Constraints'::TEXT AS section,
    'columns: ' || ec.table_name AS item,
    COUNT(*)::TEXT || ' columns' AS expected,
    COUNT(ic.column_name)::TEXT || '/' || COUNT(*)::TEXT || ' columns' AS actual,
    CASE WHEN COUNT(ic.column_name) = COUNT(*) THEN 'PASS' ELSE 'FAIL' END AS status,
    CASE
      WHEN COUNT(ic.column_name) = COUNT(*) THEN 'All required columns present'
      ELSE 'Missing: ' || string_agg(ec.column_name, ', ' ORDER BY ec.column_name) FILTER (WHERE ic.column_name IS NULL)
    END AS details
  FROM expected_columns ec
  LEFT JOIN information_schema.columns ic
    ON ic.table_schema = 'public'
   AND ic.table_name = ec.table_name
   AND ic.column_name = ec.column_name
  GROUP BY ec.table_name

  UNION ALL

  SELECT
    '11'::TEXT,
    '11. Columns & Constraints'::TEXT,
    'PK & CHECK: ' || et.table_name,
    'pk=true, check_status=true',
    'pk=' || EXISTS (
      SELECT 1 FROM pg_constraint con
      JOIN pg_class cl ON cl.oid = con.conrelid
      JOIN pg_namespace ns ON ns.oid = cl.relnamespace
      WHERE ns.nspname = 'public' AND cl.relname = et.table_name AND con.contype = 'p'
    )::TEXT || ', check_status=' || EXISTS (
      SELECT 1 FROM pg_constraint con
      JOIN pg_class cl ON cl.oid = con.conrelid
      JOIN pg_namespace ns ON ns.oid = cl.relnamespace
      WHERE ns.nspname = 'public' AND cl.relname = et.table_name AND con.contype = 'c'
        AND pg_get_constraintdef(con.oid) ILIKE '%status%'
    )::TEXT,
    CASE
      WHEN EXISTS (
        SELECT 1 FROM pg_constraint con
        JOIN pg_class cl ON cl.oid = con.conrelid
        JOIN pg_namespace ns ON ns.oid = cl.relnamespace
        WHERE ns.nspname = 'public' AND cl.relname = et.table_name AND con.contype = 'p'
      ) AND EXISTS (
        SELECT 1 FROM pg_constraint con
        JOIN pg_class cl ON cl.oid = con.conrelid
        JOIN pg_namespace ns ON ns.oid = cl.relnamespace
        WHERE ns.nspname = 'public' AND cl.relname = et.table_name AND con.contype = 'c'
          AND pg_get_constraintdef(con.oid) ILIKE '%status%'
      ) THEN 'PASS'
      ELSE 'FAIL'
    END,
    'Primary key and status CHECK constraint'
  FROM expected_tables et

  UNION ALL

  SELECT
    '11'::TEXT,
    '11. Columns & Constraints'::TEXT,
    'FK: ' || efk.table_name || '.' || efk.col_name || ' -> ' || efk.target_table,
    'EXISTS',
    CASE WHEN EXISTS (
      SELECT 1
      FROM pg_constraint con
      JOIN pg_class src ON src.oid = con.conrelid
      JOIN pg_namespace sns ON sns.oid = src.relnamespace
      JOIN pg_attribute att ON att.attrelid = src.oid AND att.attnum = ANY(con.conkey)
      JOIN pg_class tgt ON tgt.oid = con.confrelid
      WHERE con.contype = 'f'
        AND sns.nspname = 'public'
        AND src.relname = efk.table_name
        AND att.attname = efk.col_name
        AND tgt.relname = efk.target_table
    ) THEN 'EXISTS' ELSE 'MISSING' END,
    CASE WHEN EXISTS (
      SELECT 1
      FROM pg_constraint con
      JOIN pg_class src ON src.oid = con.conrelid
      JOIN pg_namespace sns ON sns.oid = src.relnamespace
      JOIN pg_attribute att ON att.attrelid = src.oid AND att.attnum = ANY(con.conkey)
      JOIN pg_class tgt ON tgt.oid = con.confrelid
      WHERE con.contype = 'f'
        AND sns.nspname = 'public'
        AND src.relname = efk.table_name
        AND att.attname = efk.col_name
        AND tgt.relname = efk.target_table
    ) THEN 'PASS' ELSE 'FAIL' END,
    'Foreign key integrity constraint'
  FROM expected_fks efk
),

-- ----------------------------------------------------------------------------
-- Section 12: Cross-Business & Cross-Branch Isolation Gap Checks
-- ----------------------------------------------------------------------------
s12_isolation AS (
  SELECT
    '12'::TEXT AS check_no,
    '12. Isolation & Gap Checks'::TEXT AS section,
    'No legacy NULL branch fallback / unsafe is_active ref'::TEXT AS item,
    '0 unsafe functions'::TEXT AS expected,
    COUNT(*) FILTER (
      WHERE pg_get_functiondef(p.oid) ILIKE '%v_assigned_branch IS NULL THEN%RETURN TRUE%'
         OR pg_get_functiondef(p.oid) ILIKE '%v_emp_branch_id IS NULL THEN%RETURN TRUE%'
         OR pg_get_functiondef(p.oid) ~* '\mFROM\s+public\.businesses\s+b\b[\s\S]*\bb\.is_active\b'
    )::TEXT || ' unsafe functions' AS actual,
    CASE
      WHEN COUNT(*) = 0 THEN 'FAIL'
      WHEN COUNT(*) FILTER (
        WHERE pg_get_functiondef(p.oid) ILIKE '%v_assigned_branch IS NULL THEN%RETURN TRUE%'
           OR pg_get_functiondef(p.oid) ILIKE '%v_emp_branch_id IS NULL THEN%RETURN TRUE%'
           OR pg_get_functiondef(p.oid) ~* '\mFROM\s+public\.businesses\s+b\b[\s\S]*\bb\.is_active\b'
      ) = 0 THEN 'PASS'
      ELSE 'FAIL'
    END AS status,
    'Scanned ' || COUNT(*)::TEXT || ' scanner functions' AS details
  FROM expected_functions ef
  JOIN pg_proc p ON p.oid = to_regprocedure(ef.sig)
  WHERE ef.expect_secdef = TRUE

  UNION ALL

  SELECT
    '12'::TEXT,
    '12. Isolation & Gap Checks'::TEXT,
    'RLS branch + module + business scope: ' || ev.policy_name,
    CASE
      WHEN ev.policy_name IN ('pos_pairing_sessions_strict_guard', 'pos_scanner_events_strict_guard')
        THEN 'qual isolation + status/pc_active + with_check=false'
      ELSE 'branch + pos_new_sale + business + owner/device predicates'
    END,
    CASE
      WHEN NOT ev.exists_policy THEN 'MISSING'
      WHEN ev.all_ok THEN 'ISOLATED'
      ELSE 'GAP DETECTED'
    END,
    CASE
      WHEN ev.exists_policy AND ev.all_ok THEN 'PASS'
      ELSE 'FAIL'
    END,
    CASE
      WHEN NOT ev.exists_policy THEN 'Policy missing — review Section 03'
      WHEN ev.all_ok THEN
        CASE
          WHEN ev.policy_name IN ('pos_pairing_sessions_strict_guard', 'pos_scanner_events_strict_guard')
            THEN 'Verified qual (tenant, branch, module, owner/device, status/pc_active) + with_check=false'
          ELSE 'Verified qual (tenant, branch, module, owner/device)'
        END
      ELSE 'Missing predicate(s): ' || ARRAY_TO_STRING(ARRAY_REMOVE(ARRAY[
        CASE WHEN NOT ev.has_active_staff THEN 'is_active_staff_member' END,
        CASE WHEN NOT ev.has_pos_module THEN 'pos_new_sale' END,
        CASE WHEN NOT ev.has_branch_auth THEN 'is_caller_authorized_for_branch' END,
        CASE WHEN NOT ev.has_owner_or_device THEN 'pc_user_id/phone_user_id/owner_admin' END,
        CASE WHEN ev.needs_event_join AND NOT ev.has_event_biz_match THEN 'session_business_id_match' END,
        CASE WHEN ev.needs_event_join AND NOT ev.has_event_branch_match THEN 'session_branch_id_null_safe_match' END,
        CASE WHEN ev.needs_strict_guard AND NOT ev.has_auth_uid_not_null THEN 'auth.uid_not_null' END,
        CASE WHEN ev.needs_strict_guard AND NOT ev.has_session_status_guard THEN 'status_pc_active_guard' END,
        CASE WHEN ev.needs_strict_guard AND NOT ev.has_with_check_false THEN 'with_check=false' END
      ], NULL), ', ')
    END
  FROM (
    SELECT
      ep.policy_name,
      (p.policyname IS NOT NULL) AS exists_policy,
      ep.policy_name IN ('pos_scanner_events_select', 'pos_scanner_events_strict_guard') AS needs_event_join,
      ep.policy_name IN ('pos_pairing_sessions_strict_guard', 'pos_scanner_events_strict_guard') AS needs_strict_guard,
      c.has_active_staff,
      c.has_pos_module,
      c.has_branch_auth,
      c.has_owner_or_device,
      c.has_event_biz_match,
      c.has_event_branch_match,
      c.has_auth_uid_not_null,
      c.has_session_status_guard,
      c.has_with_check_false,
      (
        c.has_active_staff
        AND c.has_pos_module
        AND c.has_branch_auth
        AND c.has_owner_or_device
        AND (
          ep.policy_name NOT IN ('pos_scanner_events_select', 'pos_scanner_events_strict_guard')
          OR (c.has_event_biz_match AND c.has_event_branch_match)
        )
        AND (
          ep.policy_name NOT IN ('pos_pairing_sessions_strict_guard', 'pos_scanner_events_strict_guard')
          OR (c.has_auth_uid_not_null AND c.has_session_status_guard AND c.has_with_check_false)
        )
      ) AS all_ok
    FROM expected_policies ep
    LEFT JOIN pg_policies p
      ON p.schemaname = 'public'
     AND p.tablename = ep.table_name
     AND p.policyname = ep.policy_name
    CROSS JOIN LATERAL (
      SELECT
        BTRIM(REGEXP_REPLACE(LOWER(COALESCE(p.qual, '')), '[()\s]+', ' ', 'g')) AS norm_qual,
        LOWER(REGEXP_REPLACE(COALESCE(p.with_check, ''), '[()\s]+', '', 'g')) AS norm_wc
    ) n
    CROSS JOIN LATERAL (
      SELECT
        (n.norm_qual LIKE '%is_active_staff_member%') AS has_active_staff,
        (n.norm_qual LIKE '%pos_new_sale%') AS has_pos_module,
        (n.norm_qual LIKE '%is_caller_authorized_for_branch%') AS has_branch_auth,
        (
          n.norm_qual LIKE '%pc_user_id%'
          AND n.norm_qual LIKE '%phone_user_id%'
          AND n.norm_qual LIKE '%is_business_owner_or_admin%'
        ) AS has_owner_or_device,
        (
          n.norm_qual ~ '(s|pos_scanner_pairing_sessions)\.business_id\s*=\s*(public\.)?pos_scanner_events\.business_id'
          OR n.norm_qual ~ '(public\.)?pos_scanner_events\.business_id\s*=\s*(s|pos_scanner_pairing_sessions)\.business_id'
        ) AS has_event_biz_match,
        -- PostgreSQL deparses `a IS NOT DISTINCT FROM b` as `(NOT (a IS DISTINCT FROM b))`
        -- in pg_policies.qual; match both the deparsed and raw SQL forms in either operand order.
        (
          n.norm_qual ~ 'not\s+(s|pos_scanner_pairing_sessions)\.branch_id\s+is\s+distinct\s+from\s+(public\.)?pos_scanner_events\.branch_id'
          OR n.norm_qual ~ 'not\s+(public\.)?pos_scanner_events\.branch_id\s+is\s+distinct\s+from\s+(s|pos_scanner_pairing_sessions)\.branch_id'
          OR n.norm_qual ~ '(s|pos_scanner_pairing_sessions)\.branch_id\s+is\s+not\s+distinct\s+from\s+(public\.)?pos_scanner_events\.branch_id'
          OR n.norm_qual ~ '(public\.)?pos_scanner_events\.branch_id\s+is\s+not\s+distinct\s+from\s+(s|pos_scanner_pairing_sessions)\.branch_id'
        ) AS has_event_branch_match,
        (n.norm_qual ~ 'auth\.uid\s+is\s+not\s+null') AS has_auth_uid_not_null,
        -- PostgreSQL deparses `NOT IN ('waiting', 'connected')` as `<> ALL (ARRAY['waiting'::text, 'connected'::text])`.
        (
          n.norm_qual LIKE '%status%'
          AND n.norm_qual LIKE '%waiting%'
          AND n.norm_qual LIKE '%connected%'
          AND n.norm_qual LIKE '%is_pairing_session_pc_active%'
        ) AS has_session_status_guard,
        (n.norm_wc = 'false') AS has_with_check_false
    ) c
    WHERE ep.policy_name IN (
      'pos_pairing_sessions_select',
      'pos_pairing_sessions_strict_guard',
      'pos_scanner_events_select',
      'pos_scanner_events_strict_guard'
    )
  ) ev

  UNION ALL

  SELECT
    '12'::TEXT,
    '12. Isolation & Gap Checks'::TEXT,
    'Internal user-probe helper blocked from RLS/authenticated',
    'service_role only',
    CASE
      WHEN to_regprocedure('public._is_user_active_authorized_for_pos_branch(uuid,uuid,uuid,text)') IS NULL THEN 'MISSING'
      WHEN NOT has_function_privilege('authenticated', to_regprocedure('public._is_user_active_authorized_for_pos_branch(uuid,uuid,uuid,text)'), 'EXECUTE')
       AND NOT EXISTS (
         SELECT 1 FROM pg_policies p
         WHERE p.schemaname = 'public'
           AND p.tablename IN ('pos_scanner_pairing_sessions', 'pos_scanner_events')
           AND (
             COALESCE(p.qual, '') ILIKE '%_is_user_active_authorized_for_pos_branch%'
             OR COALESCE(p.with_check, '') ILIKE '%_is_user_active_authorized_for_pos_branch%'
           )
       ) THEN 'PROTECTED'
      ELSE 'EXPOSED'
    END,
    CASE
      WHEN to_regprocedure('public._is_user_active_authorized_for_pos_branch(uuid,uuid,uuid,text)') IS NOT NULL
       AND NOT has_function_privilege('authenticated', to_regprocedure('public._is_user_active_authorized_for_pos_branch(uuid,uuid,uuid,text)'), 'EXECUTE')
       AND NOT EXISTS (
         SELECT 1 FROM pg_policies p
         WHERE p.schemaname = 'public'
           AND p.tablename IN ('pos_scanner_pairing_sessions', 'pos_scanner_events')
           AND (
             COALESCE(p.qual, '') ILIKE '%_is_user_active_authorized_for_pos_branch%'
             OR COALESCE(p.with_check, '') ILIKE '%_is_user_active_authorized_for_pos_branch%'
           )
       ) THEN 'PASS'
      ELSE 'FAIL'
    END,
    'RLS uses is_pairing_session_pc_active() wrapper only'
),

-- ----------------------------------------------------------------------------
-- Combine All 12 Sections + Overall Executive Summary Row (00)
-- ----------------------------------------------------------------------------
all_checks AS (
  SELECT * FROM s01_tables
  UNION ALL SELECT * FROM s02_rls_enabled
  UNION ALL SELECT * FROM s03_policies_detail
  UNION ALL SELECT * FROM s03_policies_summary
  UNION ALL SELECT * FROM s04_functions
  UNION ALL SELECT * FROM s05_rpc_auth
  UNION ALL SELECT * FROM s06_grants
  UNION ALL SELECT * FROM s07_secdef
  UNION ALL SELECT * FROM s08_realtime
  UNION ALL SELECT * FROM s09_indexes
  UNION ALL SELECT * FROM s10_write_protection
  UNION ALL SELECT * FROM s11_schema
  UNION ALL SELECT * FROM s12_isolation
),
overall_summary AS (
  SELECT
    '00'::TEXT AS check_no,
    '00. OVERALL SUMMARY'::TEXT AS section,
    'All Required Checks'::TEXT AS item,
    COUNT(*) FILTER (WHERE status IN ('PASS', 'FAIL'))::TEXT || ' PASS, 0 FAIL' AS expected,
    COUNT(*) FILTER (WHERE status = 'PASS')::TEXT || ' PASS, '
      || COUNT(*) FILTER (WHERE status = 'FAIL')::TEXT || ' FAIL, '
      || COUNT(*) FILTER (WHERE status = 'INFO')::TEXT || ' INFO' AS actual,
    CASE WHEN COUNT(*) FILTER (WHERE status = 'FAIL') = 0 THEN 'PASS' ELSE 'FAIL' END AS status,
    CASE
      WHEN COUNT(*) FILTER (WHERE status = 'FAIL') = 0 THEN
        'All required Wireless POS checks passed (' || COUNT(*) FILTER (WHERE status = 'PASS')::TEXT || '/' || COUNT(*) FILTER (WHERE status IN ('PASS', 'FAIL'))::TEXT || ')'
      ELSE
        'ACTION REQUIRED: ' || COUNT(*) FILTER (WHERE status = 'FAIL')::TEXT || ' check(s) FAILED — scroll below for FAIL rows'
    END AS details
  FROM all_checks
)
SELECT
  check_no,
  section,
  item,
  expected,
  actual,
  status,
  details
FROM (
  SELECT * FROM overall_summary
  UNION ALL
  SELECT * FROM all_checks
) report
ORDER BY
  CASE WHEN check_no = '00' THEN 0 ELSE 1 END,
  check_no,
  CASE status WHEN 'FAIL' THEN 0 WHEN 'INFO' THEN 1 ELSE 2 END,
  item;

-- ============================================================================
-- OPTIONAL MANUAL SMOKE TEST (COMMENTED OUT — RUN SEPARATELY INSIDE ROLLBACK)
-- Replace UUIDs with real workspace IDs and uncomment to test live RLS denial.
-- ============================================================================
/*
BEGIN;
  SET LOCAL ROLE authenticated;
  SELECT set_config('request.jwt.claim.role', 'authenticated', true);
  SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000001', true);

  SELECT public.is_caller_authorized_for_branch(
    '00000000-0000-0000-0000-000000000010'::UUID,
    '00000000-0000-0000-0000-000000000020'::UUID
  ) AS branch_authorized;

  SELECT COUNT(*) AS visible_sessions FROM public.pos_scanner_pairing_sessions;
  SELECT COUNT(*) AS visible_events FROM public.pos_scanner_events;

  -- Must fail with RLS violation (42501):
  -- DELETE FROM public.pos_scanner_pairing_sessions WHERE FALSE;
ROLLBACK;
*/
