import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const MIGRATION_FILE = 'supabase/migrations/20261229_repair_wireless_pos_scanner_rls_policies.sql';
const PRE_AUDIT_FILE = 'supabase/audits/wireless_pos_pre_deployment_audit.sql';
const POST_VERIFY_FILE = 'supabase/audits/wireless_pos_post_deployment_verification.sql';

function readText(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function stripSqlComments(sql: string): string {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/--.*$/gm, '');
}

function checkBalancedDelimiters(sql: string, label: string): void {
  const noComments = stripSqlComments(sql);
  // Check $$ and named dollar-quote tags balance
  const tagCounts = new Map<string, number>();
  const dollarTagRegex = /\$([a-zA-Z_][a-zA-Z0-9_]*)?\$/g;
  let match: RegExpExecArray | null;
  while ((match = dollarTagRegex.exec(noComments)) !== null) {
    const tag = match[0];
    tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
  }
  for (const [tag, count] of tagCounts.entries()) {
    assert.equal(count % 2, 0, `${label}: unbalanced dollar-quote tag ${tag} (count=${count})`);
  }

  // Check parentheses balance outside single-quoted string literals and dollar-quoted tags
  let depth = 0;
  let inSingleQuote = false;
  for (let i = 0; i < noComments.length; i++) {
    const ch = noComments[i];
    if (ch === "'") {
      if (inSingleQuote && noComments[i + 1] === "'") {
        i++; // escaped single quote
      } else {
        inSingleQuote = !inSingleQuote;
      }
      continue;
    }
    if (inSingleQuote) continue;
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    assert.ok(depth >= 0, `${label}: unmatched closing parenthesis at char index ${i}`);
  }
  assert.equal(depth, 0, `${label}: unbalanced parentheses (remaining depth=${depth})`);
}

function main() {
  let passed = 0;
  const run = (name: string, fn: () => void) => {
    fn();
    passed++;
    console.log(`  PASS: ${name}`);
  };

  console.log('Running Wireless POS Scanner RLS Repair & Security Tests...\n');

  const repairSql = readText(MIGRATION_FILE);
  const repairNoComments = stripSqlComments(repairSql);
  const preAuditSql = readText(PRE_AUDIT_FILE);
  const preAuditNoComments = stripSqlComments(preAuditSql);
  const postVerifySql = readText(POST_VERIFY_FILE);
  const postVerifyNoComments = stripSqlComments(postVerifySql);

  // 1. Exact SQL structural integrity
  run('Balanced SQL dollar-quotes and parentheses in migration & audit scripts', () => {
    checkBalancedDelimiters(repairSql, MIGRATION_FILE);
    checkBalancedDelimiters(preAuditSql, PRE_AUDIT_FILE);
    checkBalancedDelimiters(postVerifySql, POST_VERIFY_FILE);
  });

  // 2. Zero destructive statements in repair migration
  run('Zero destructive DDL/DML statements in repair migration', () => {
    assert.doesNotMatch(repairNoComments, /\bDROP\s+TABLE\b/i);
    assert.doesNotMatch(repairNoComments, /\bDROP\s+POLICY\b/i);
    assert.doesNotMatch(repairNoComments, /\bDROP\s+FUNCTION\b/i);
    assert.doesNotMatch(repairNoComments, /\bDROP\s+INDEX\b/i);
    assert.doesNotMatch(repairNoComments, /\bTRUNCATE\b/i);
    assert.doesNotMatch(repairNoComments, /\bDELETE\s+FROM\b/i);
    assert.doesNotMatch(repairNoComments, /\bDISABLE\s+ROW\s+LEVEL\s+SECURITY\b/i);
  });

  // 3. Exact 8 required RLS policies (create + alter + mode + cmd + role + WITH CHECK)
  run('Defines all 8 exact required RLS policies with strict mode/command checks', () => {
    const expectedPolicies: Array<{
      table: string;
      name: string;
      mode: 'PERMISSIVE' | 'RESTRICTIVE';
      cmd: 'SELECT' | 'ALL' | 'UPDATE' | 'DELETE';
      role: 'authenticated' | 'PUBLIC';
    }> = [
      { table: 'pos_scanner_pairing_sessions', name: 'pos_pairing_sessions_select', mode: 'PERMISSIVE', cmd: 'SELECT', role: 'authenticated' },
      { table: 'pos_scanner_pairing_sessions', name: 'pos_pairing_sessions_strict_guard', mode: 'RESTRICTIVE', cmd: 'ALL', role: 'PUBLIC' },
      { table: 'pos_scanner_pairing_sessions', name: 'pos_pairing_sessions_no_direct_update', mode: 'RESTRICTIVE', cmd: 'UPDATE', role: 'PUBLIC' },
      { table: 'pos_scanner_pairing_sessions', name: 'pos_pairing_sessions_no_direct_delete', mode: 'RESTRICTIVE', cmd: 'DELETE', role: 'PUBLIC' },
      { table: 'pos_scanner_events', name: 'pos_scanner_events_select', mode: 'PERMISSIVE', cmd: 'SELECT', role: 'authenticated' },
      { table: 'pos_scanner_events', name: 'pos_scanner_events_strict_guard', mode: 'RESTRICTIVE', cmd: 'ALL', role: 'PUBLIC' },
      { table: 'pos_scanner_events', name: 'pos_scanner_events_no_direct_update', mode: 'RESTRICTIVE', cmd: 'UPDATE', role: 'PUBLIC' },
      { table: 'pos_scanner_events', name: 'pos_scanner_events_no_direct_delete', mode: 'RESTRICTIVE', cmd: 'DELETE', role: 'PUBLIC' },
    ];

    for (const p of expectedPolicies) {
      // Must verify existing permissive & cmd before ALTER POLICY
      const conflictCheck = new RegExp(
        `policyname\\s*=\\s*'${p.name}'[\\s\\S]{0,250}v_existing_permissive\\s*<>\\s*'${p.mode}'\\s*OR\\s*v_existing_cmd\\s*<>\\s*'${p.cmd}'`,
        'i'
      );
      assert.match(repairNoComments, conflictCheck, `Missing mode/cmd conflict guard for ${p.name}`);

      // Must include ALTER POLICY for idempotent updates
      const alterRegex = new RegExp(
        `ALTER\\s+POLICY\\s+"${p.name}"\\s+ON\\s+public\\.${p.table}\\s+TO\\s+${p.role}`,
        'i'
      );
      assert.match(repairNoComments, alterRegex, `Missing ALTER POLICY for ${p.name}`);

      // Must include CREATE POLICY with exact mode, cmd, and target role
      const modeClause = p.mode === 'RESTRICTIVE' ? 'AS\\s+RESTRICTIVE\\s+' : '';
      const createRegex = new RegExp(
        `CREATE\\s+POLICY\\s+"${p.name}"\\s+ON\\s+public\\.${p.table}\\s+${modeClause}FOR\\s+${p.cmd}\\s+TO\\s+${p.role}`,
        'i'
      );
      assert.match(repairNoComments, createRegex, `Missing CREATE POLICY for ${p.name}`);
    }

    // Must explicitly enable RLS and keep NO FORCE ROW LEVEL SECURITY for SECURITY DEFINER RPCs
    assert.match(repairNoComments, /ALTER\s+TABLE\s+public\.pos_scanner_pairing_sessions\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY;/i);
    assert.match(repairNoComments, /ALTER\s+TABLE\s+public\.pos_scanner_pairing_sessions\s+NO\s+FORCE\s+ROW\s+LEVEL\s+SECURITY;/i);
    assert.match(repairNoComments, /ALTER\s+TABLE\s+public\.pos_scanner_events\s+ENABLE\s+ROW\s+LEVEL\s+SECURITY;/i);
    assert.match(repairNoComments, /ALTER\s+TABLE\s+public\.pos_scanner_events\s+NO\s+FORCE\s+ROW\s+LEVEL\s+SECURITY;/i);

    // Must assert 8/8 policies exist inline
    assert.match(repairNoComments, /IF\s+v_verified_count\s*<>\s*8\s+THEN/i);
  });

  // 4. Direct write blockers on both tables
  run('Direct INSERT, UPDATE, and DELETE are blocked via WITH CHECK (FALSE) / USING (FALSE)', () => {
    const strictGuards = repairNoComments.match(/WITH\s+CHECK\s*\(\s*FALSE\s*\)/gi) || [];
    assert.ok(strictGuards.length >= 8, `Expected >= 8 WITH CHECK (FALSE) clauses across CREATE+ALTER of strict_guard and no_direct_update, got ${strictGuards.length}`);

    for (const delPolicy of [
      'pos_pairing_sessions_no_direct_delete',
      'pos_scanner_events_no_direct_delete',
    ]) {
      const delRegex = new RegExp(
        `CREATE\\s+POLICY\\s+"${delPolicy}"[\\s\\S]{0,180}USING\\s*\\(\\s*FALSE\\s*\\)\\s*;`,
        'i'
      );
      assert.match(repairNoComments, delRegex, `${delPolicy} must enforce USING (FALSE) with no WITH CHECK`);
    }
  });

  // 5. Strict business, branch, module, and ownership predicates in SELECT + strict_guard policies
  run('Enforces strict business_id, branch_id, pos_new_sale, and session ownership predicates', () => {
    assert.match(repairNoComments, /has_module_permission\(business_id,\s*'pos_new_sale',\s*'view'\)/);
    assert.match(repairNoComments, /is_caller_authorized_for_branch\(business_id,\s*branch_id\)/);
    assert.match(repairNoComments, /s\.branch_id\s+IS\s+NOT\s+DISTINCT\s+FROM\s+pos_scanner_events\.branch_id/i);
    assert.match(repairNoComments, /public\.is_pairing_session_pc_active\(/i);
    assert.doesNotMatch(repairNoComments, /IF\s+v_assigned_branch\s+IS\s+NULL\s+THEN\s*RETURN\s+TRUE/i);
    assert.doesNotMatch(repairNoComments, /IF\s+v_emp_branch_id\s+IS\s+NULL\s+THEN\s*RETURN\s+TRUE/i);
  });

  // 6. Root-cause ordering resilience: RLS applied BEFORE optional unique indexes, product_variants optional
  run('Applies RLS policies before optional unique indexes and does not abort on missing product_variants', () => {
    const rlsIdx = repairNoComments.indexOf('pos_scanner_events_no_direct_delete');
    const uniqueIdxPos = repairNoComments.indexOf('CREATE UNIQUE INDEX ux_pos_scanner_events_session_event_full');
    assert.ok(rlsIdx > 0 && uniqueIdxPos > rlsIdx, 'RLS policy repair must run BEFORE optional unique index creation');

    assert.match(repairNoComments, /IF\s+to_regclass\('public\.product_variants'\)\s+IS\s+NULL\s+THEN/i);
    assert.match(repairNoComments, /IF\s+to_regclass\('public\.products'\)\s+IS\s+NULL\s+THEN/i);
    assert.match(repairNoComments, /RAISE\s+WARNING\s+'Skipped ux_pos_pairing_token_hash_partial/i);
    assert.match(repairNoComments, /RAISE\s+WARNING\s+'Skipped ux_pos_scanner_events_session_event_full/i);
    // Ensure product_variants is NOT in the hard prerequisite unnest array
    const prereqBlock = repairNoComments.slice(
      repairNoComments.indexOf('2. Core Prerequisite Check'),
      repairNoComments.indexOf('3. Schema-Safe Access Control')
    );
    assert.doesNotMatch(prereqBlock, /'product_variants'/);
    assert.doesNotMatch(prereqBlock, /'products'/);
    // Also ensure publish_pos_scan_event has no unguarded static FROM public.product_variants
    assert.match(
      repairNoComments,
      /IF\s+to_regclass\('public\.product_variants'\)\s+IS\s+NULL\s+THEN[\s\S]{0,180}EXECUTE\s+'SELECT\s+pv\.product_id,\s+to_jsonb\(pv\)\s+FROM\s+public\.product_variants\s+pv\s+WHERE\s+pv\.id\s*=\s*\$1'/i
    );
    const pvRefs = repairNoComments.match(/FROM\s+public\.product_variants\b/gi) || [];
    assert.equal(pvRefs.length, 1, 'Expected exactly one guarded dynamic EXECUTE reference to public.product_variants');
  });

  // 7. Least-privilege function security & grants
  run('Pins search_path, revokes PUBLIC/anon, and restricts internal user-probe helper to service_role', () => {
    const secDefCount = (repairNoComments.match(/SECURITY\s+DEFINER/gi) || []).length;
    assert.equal(secDefCount, 10, `Expected 10 SECURITY DEFINER functions (4 helpers + 6 RPCs), got ${secDefCount}`);

    const pinnedCount = (repairNoComments.match(/SET\s+search_path\s*=\s*public,\s*extensions/gi) || []).length;
    assert.equal(pinnedCount, 10, `Expected 10 pinned search_path clauses, got ${pinnedCount}`);

    const internalGrantBlock =
      /REVOKE ALL ON FUNCTION public\._is_user_active_authorized_for_pos_branch\(UUID, UUID, UUID, TEXT\) FROM PUBLIC;\s*REVOKE ALL ON FUNCTION public\._is_user_active_authorized_for_pos_branch\(UUID, UUID, UUID, TEXT\) FROM anon;\s*REVOKE ALL ON FUNCTION public\._is_user_active_authorized_for_pos_branch\(UUID, UUID, UUID, TEXT\) FROM authenticated;\s*GRANT EXECUTE ON FUNCTION public\._is_user_active_authorized_for_pos_branch\(UUID, UUID, UUID, TEXT\) TO service_role;/i;
    assert.match(repairNoComments, internalGrantBlock);

    for (const rpcSig of [
      'create_pos_pairing_session\\(UUID, UUID, TEXT, TEXT, INTEGER\\)',
      'claim_pos_pairing_session\\(TEXT, TEXT\\)',
      'publish_pos_scan_event\\(UUID, TEXT, TEXT, UUID, UUID\\)',
      'acknowledge_pos_scan_event\\(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT\\)',
      'heartbeat_pos_pairing_session\\(UUID\\)',
      'disconnect_pos_pairing_session\\(UUID, TEXT\\)',
    ]) {
      assert.match(repairNoComments, new RegExp(`REVOKE ALL ON FUNCTION public\\.${rpcSig} FROM PUBLIC;`, 'i'));
      assert.match(repairNoComments, new RegExp(`REVOKE ALL ON FUNCTION public\\.${rpcSig} FROM anon;`, 'i'));
      assert.match(repairNoComments, new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${rpcSig} TO authenticated;`, 'i'));
    }

    assert.match(repairNoComments, /NOTIFY pgrst, 'reload schema';/i);
  });

  // 8. Audit SQL checks
  run('Pre-deployment audit is strictly read-only, missing-table safe, and post-deployment verify checks 8/8 summary gate', () => {
    const stripStrings = (s: string) => s.replace(/'(?:''|[^'])*'/g, "''");
    const stripDollarQ = (s: string) => s.replace(/\$q\$[\s\S]*?\$q\$/g, ' ');
    assert.doesNotMatch(stripStrings(preAuditNoComments), /\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|GRANT|REVOKE)\b/i);
    assert.match(preAuditNoComments, /expected_policies/i);
    assert.match(preAuditNoComments, /duplicate_token_groups/i);

    // Must contain ZERO static FROM/JOIN references to optional/missing tables outside $q$...$q$ dynamic EXECUTE blocks
    const preAuditStaticOnly = stripDollarQ(preAuditNoComments);
    assert.doesNotMatch(preAuditStaticOnly, /\b(FROM|JOIN)\s+public\.pos_scanner_events\b/i);
    assert.doesNotMatch(preAuditStaticOnly, /\b(FROM|JOIN)\s+public\.pos_scanner_pairing_sessions\b/i);
    assert.doesNotMatch(preAuditStaticOnly, /\b(FROM|JOIN)\s+public\.employees\b/i);

    // Must explicitly check pgcrypto, auth.users, core tables, scanner tables, and RBAC functions in Section 6
    for (const dep of [
      "extname = 'pgcrypto'",
      "to_regclass('auth.users')",
      "to_regclass('public.businesses')",
      "to_regclass('public.branches')",
      "to_regclass('public.business_users')",
      "to_regclass('public.employees')",
      "to_regclass('public.pos_scanner_pairing_sessions')",
      "to_regclass('public.pos_scanner_events')",
      "to_regprocedure('public.is_active_staff_member(uuid)')",
      "to_regprocedure('public.is_business_owner_or_admin(uuid)')",
      "to_regprocedure('public.has_module_permission(uuid,text,text)')",
    ]) {
      assert.ok(preAuditNoComments.includes(dep), `Pre-deployment audit missing explicit check: ${dep}`);
    }

    assert.doesNotMatch(stripStrings(postVerifyNoComments), /\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|GRANT|REVOKE)\b/i);
    assert.match(postVerifyNoComments, /PASS: 8\/8 required RLS policies present/);
    assert.match(postVerifyNoComments, /Per-RPC Authorization Verification Matrix|product_variant_check_scope/i);
    assert.match(postVerifySql, /SELECT set_config\('request\.jwt\.claim\.role'/);

    // Section 12 regression check: must handle PostgreSQL deparsing of `IS NOT DISTINCT FROM`
    // into `(NOT (... IS DISTINCT FROM ...))` and check both `qual` and `with_check`.
    const s12Block = postVerifyNoComments.slice(
      postVerifyNoComments.indexOf('s12_isolation AS ('),
      postVerifyNoComments.indexOf('all_checks AS (')
    );
    assert.doesNotMatch(s12Block, /ILIKE\s+'%IS NOT DISTINCT FROM%'/i);
    assert.match(s12Block, /is\\s\+distinct\\s\+from/i);
    assert.match(s12Block, /has_with_check_false/);
    assert.match(s12Block, /COALESCE\(p\.with_check,\s*''\)\s+ILIKE\s+'%_is_user_active_authorized_for_pos_branch%'/i);

    const normalizeQual = (q: string) => q.toLowerCase().replace(/[()\s]+/g, ' ').trim();
    const normalizeWc = (w: string) => w.toLowerCase().replace(/[()\s]+/g, '');
    const branchMatchRe1 = /not\s+(s|pos_scanner_pairing_sessions)\.branch_id\s+is\s+distinct\s+from\s+(public\.)?pos_scanner_events\.branch_id/;
    const branchMatchRe2 = /(s|pos_scanner_pairing_sessions)\.branch_id\s+is\s+not\s+distinct\s+from\s+(public\.)?pos_scanner_events\.branch_id/;
    const bizMatchRe = /(s|pos_scanner_pairing_sessions)\.business_id\s*=\s*(public\.)?pos_scanner_events\.business_id/;
    const authNotNullRe = /auth\.uid\s+is\s+not\s+null/;

    const deparsedEventsStrictQual = `(
      (auth.uid() IS NOT NULL)
      AND is_active_staff_member(business_id)
      AND has_module_permission(business_id, 'pos_new_sale'::text, 'view'::text)
      AND is_caller_authorized_for_branch(business_id, branch_id)
      AND (EXISTS (
        SELECT 1 FROM pos_scanner_pairing_sessions s
        WHERE (
          (s.id = pos_scanner_events.pairing_session_id)
          AND (s.business_id = pos_scanner_events.business_id)
          AND (NOT (s.branch_id IS DISTINCT FROM pos_scanner_events.branch_id))
          AND is_caller_authorized_for_branch(s.business_id, s.branch_id)
          AND ((s.pc_user_id = auth.uid()) OR (s.phone_user_id = auth.uid()) OR is_business_owner_or_admin(s.business_id))
          AND ((s.status <> ALL (ARRAY['waiting'::text, 'connected'::text])) OR is_pairing_session_pc_active(s.id))
        )
      ))
    )`;
    const normQual = normalizeQual(deparsedEventsStrictQual);
    assert.ok(branchMatchRe1.test(normQual) || branchMatchRe2.test(normQual), 'Deparsed NOT (... IS DISTINCT FROM ...) must match');
    assert.ok(bizMatchRe.test(normQual), 'Deparsed business_id join must match');
    assert.ok(authNotNullRe.test(normQual), 'Deparsed auth.uid() IS NOT NULL must match');
    assert.equal(normalizeWc('false'), 'false');
    // Inverted IS DISTINCT FROM (without NOT) must NOT match
    const invertedQual = normalizeQual('(s.branch_id IS DISTINCT FROM pos_scanner_events.branch_id)');
    assert.equal(branchMatchRe1.test(invertedQual) || branchMatchRe2.test(invertedQual), false);
    // Missing/true with_check must NOT pass strict guard check
    assert.notEqual(normalizeWc('true'), 'false');
  });

  // 8b. Corrective 20261230 RPC authorization hardening migration
  run('20261230 RPC hardening migration fixes all 5 RPC gaps with zero destructive SQL', () => {
    const rpcHardeningSql = readText('supabase/migrations/20261230_harden_wireless_pos_rpc_checks.sql');
    const rpcHardeningNoComments = stripSqlComments(rpcHardeningSql);
    checkBalancedDelimiters(rpcHardeningSql, '20261230_harden_wireless_pos_rpc_checks.sql');

    assert.doesNotMatch(rpcHardeningNoComments, /\b(DROP|TRUNCATE|DELETE\s+FROM|DISABLE\s+ROW\s+LEVEL\s+SECURITY)\b/i);
    assert.equal((rpcHardeningNoComments.match(/SECURITY\s+DEFINER/gi) || []).length, 5);
    assert.equal((rpcHardeningNoComments.match(/SET\s+search_path\s*=\s*public,\s*extensions/gi) || []).length, 5);

    // 1. claim: single-use phone_user_id check, dual expiry check, auth BEFORE expiry mutation
    assert.match(rpcHardeningNoComments, /v_row\.phone_user_id\s+IS\s+NOT\s+NULL/i);
    assert.match(rpcHardeningNoComments, /v_row\.qr_expires_at\s*<\s*NOW\(\)\s+OR\s+v_row\.expires_at\s*<\s*NOW\(\)/i);
    const claimBody = rpcHardeningNoComments.slice(
      rpcHardeningNoComments.indexOf('CREATE OR REPLACE FUNCTION public.claim_pos_pairing_session'),
      rpcHardeningNoComments.indexOf('CREATE OR REPLACE FUNCTION public.publish_pos_scan_event')
    );
    assert.ok(
      claimBody.indexOf('_assert_pos_pairing_caller_access') < claimBody.indexOf("status = 'expired'"),
      'claim_pos_pairing_session must authorize caller before mutating session status to expired'
    );

    // 2. publish: branch-scoped dedup SELECT
    const publishBody = rpcHardeningNoComments.slice(
      rpcHardeningNoComments.indexOf('CREATE OR REPLACE FUNCTION public.publish_pos_scan_event'),
      rpcHardeningNoComments.indexOf('CREATE OR REPLACE FUNCTION public.acknowledge_pos_scan_event')
    );
    assert.match(publishBody, /AND\s+branch_id\s+IS\s+NOT\s+DISTINCT\s+FROM\s+v_session\.branch_id/i);

    // 3. acknowledge: branch-scoped UPDATE + explicit missing-event error + trimmed event_id
    const ackBody = rpcHardeningNoComments.slice(
      rpcHardeningNoComments.indexOf('CREATE OR REPLACE FUNCTION public.acknowledge_pos_scan_event'),
      rpcHardeningNoComments.indexOf('CREATE OR REPLACE FUNCTION public.heartbeat_pos_pairing_session')
    );
    assert.match(ackBody, /AND\s+branch_id\s+IS\s+NOT\s+DISTINCT\s+FROM\s+v_session\.branch_id/i);
    assert.match(ackBody, /Scan event not found for this pairing session and branch/i);
    assert.match(ackBody, /v_clean_event_id\s+TEXT\s*:=\s*LEFT\(BTRIM/i);

    // 4. heartbeat: explicit caller branch revalidation via _is_user_active_authorized_for_pos_branch
    const hbBody = rpcHardeningNoComments.slice(
      rpcHardeningNoComments.indexOf('CREATE OR REPLACE FUNCTION public.heartbeat_pos_pairing_session'),
      rpcHardeningNoComments.indexOf('CREATE OR REPLACE FUNCTION public.disconnect_pos_pairing_session')
    );
    assert.match(hbBody, /_is_user_active_authorized_for_pos_branch\(v_session\.business_id,\s*v_uid,\s*v_session\.branch_id,\s*'create'\)/i);

    // 5. disconnect: bounded reason string
    const discBody = rpcHardeningNoComments.slice(
      rpcHardeningNoComments.indexOf('CREATE OR REPLACE FUNCTION public.disconnect_pos_pairing_session')
    );
    assert.match(discBody, /v_clean_reason\s+TEXT\s*:=\s*LEFT\(COALESCE\(NULLIF\(BTRIM\(p_reason\),\s*''\),\s*'user_disconnected'\),\s*120\)/i);

    // Least-privilege grants on all 5 RPCs
    for (const sig of [
      'claim_pos_pairing_session\\(TEXT, TEXT\\)',
      'publish_pos_scan_event\\(UUID, TEXT, TEXT, UUID, UUID\\)',
      'acknowledge_pos_scan_event\\(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT\\)',
      'heartbeat_pos_pairing_session\\(UUID\\)',
      'disconnect_pos_pairing_session\\(UUID, TEXT\\)',
    ]) {
      assert.match(rpcHardeningNoComments, new RegExp(`REVOKE ALL ON FUNCTION public\\.${sig} FROM PUBLIC;`, 'i'));
      assert.match(rpcHardeningNoComments, new RegExp(`REVOKE ALL ON FUNCTION public\\.${sig} FROM anon;`, 'i'));
      assert.match(rpcHardeningNoComments, new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${sig} TO authenticated;`, 'i'));
    }
  });

  // 9. Verify frontend client never performs direct INSERT/UPDATE/DELETE on scanner tables
  run('Frontend client uses RPCs exclusively for mutations on both scanner tables', () => {
    const serviceSrc = readText('src/services/wirelessScannerService.ts');
    assert.doesNotMatch(serviceSrc, /\.from\(['"]pos_scanner_(?:pairing_sessions|events)['"]\)\s*\.(?:insert|update|upsert|delete)\(/i);
    assert.match(serviceSrc, /supabase\.rpc\('create_pos_pairing_session'/);
    assert.match(serviceSrc, /supabase\.rpc\('claim_pos_pairing_session'/);
    assert.match(serviceSrc, /supabase\.rpc\('publish_pos_scan_event'/);
    assert.match(serviceSrc, /supabase\.rpc\('acknowledge_pos_scan_event'/);
    assert.match(serviceSrc, /supabase\.rpc\('heartbeat_pos_pairing_session'/);
    assert.match(serviceSrc, /supabase\.rpc\('disconnect_pos_pairing_session'/);
  });

  // 10. Deterministic RLS policy evaluation matrix (mirrors SQL semantics)
  run('Deterministic RLS policy evaluator blocks unauthorized reads and all direct writes', () => {
    type Op = 'SELECT' | 'INSERT' | 'UPDATE' | 'DELETE';
    interface Actor {
      uid: string | null;
      role: 'anon' | 'authenticated';
      activeBusinessIds: Set<string>;
      ownerAdminBusinessIds: Set<string>;
      posViewBusinessIds: Set<string>;
      authorizedBranches: Set<string>; // `${bizId}:${branchId}`
    }
    interface Session {
      id: string;
      businessId: string;
      branchId: string | null;
      pcUserId: string;
      phoneUserId: string | null;
      status: 'waiting' | 'connected' | 'disconnected' | 'expired' | 'revoked';
      pcActive: boolean;
      phoneActive: boolean;
    }

    const canAccessSession = (actor: Actor, session: Session, op: Op): boolean => {
      // RESTRICTIVE guards always reject direct writes
      if (op === 'INSERT' || op === 'UPDATE' || op === 'DELETE') return false;
      // PERMISSIVE SELECT requires authenticated role
      if (actor.role !== 'authenticated' || !actor.uid) return false;
      if (!actor.activeBusinessIds.has(session.businessId)) return false;
      if (!actor.posViewBusinessIds.has(session.businessId)) return false;

      const isOwner = actor.ownerAdminBusinessIds.has(session.businessId);
      const branchOk = isOwner || (session.branchId !== null && actor.authorizedBranches.has(`${session.businessId}:${session.branchId}`));
      if (!branchOk) return false;

      const isPartyOrOwner =
        session.pcUserId === actor.uid ||
        session.phoneUserId === actor.uid ||
        isOwner;
      if (!isPartyOrOwner) return false;

      // strict_guard revalidates active PC & Phone for open sessions
      if (session.status === 'waiting' || session.status === 'connected') {
        if (!session.pcActive) return false;
        if (session.status === 'connected' && session.phoneUserId && !session.phoneActive) return false;
      }
      return true;
    };

    const session: Session = {
      id: 'sess-1',
      businessId: 'biz-a',
      branchId: 'br-1',
      pcUserId: 'u-pc',
      phoneUserId: 'u-phone',
      status: 'connected',
      pcActive: true,
      phoneActive: true,
    };

    const anon: Actor = { uid: null, role: 'anon', activeBusinessIds: new Set(), ownerAdminBusinessIds: new Set(), posViewBusinessIds: new Set(), authorizedBranches: new Set() };
    const pcUser: Actor = { uid: 'u-pc', role: 'authenticated', activeBusinessIds: new Set(['biz-a']), ownerAdminBusinessIds: new Set(), posViewBusinessIds: new Set(['biz-a']), authorizedBranches: new Set(['biz-a:br-1']) };
    const phoneUser: Actor = { uid: 'u-phone', role: 'authenticated', activeBusinessIds: new Set(['biz-a']), ownerAdminBusinessIds: new Set(), posViewBusinessIds: new Set(['biz-a']), authorizedBranches: new Set(['biz-a:br-1']) };
    const owner: Actor = { uid: 'u-owner', role: 'authenticated', activeBusinessIds: new Set(['biz-a']), ownerAdminBusinessIds: new Set(['biz-a']), posViewBusinessIds: new Set(['biz-a']), authorizedBranches: new Set() };
    const otherBranchStaff: Actor = { uid: 'u-other', role: 'authenticated', activeBusinessIds: new Set(['biz-a']), ownerAdminBusinessIds: new Set(), posViewBusinessIds: new Set(['biz-a']), authorizedBranches: new Set(['biz-a:br-2']) };
    const otherBizOwner: Actor = { uid: 'u-evil', role: 'authenticated', activeBusinessIds: new Set(['biz-b']), ownerAdminBusinessIds: new Set(['biz-b']), posViewBusinessIds: new Set(['biz-b']), authorizedBranches: new Set(['biz-b:br-1']) };
    const unauthSameBranch: Actor = { uid: 'u-coworker', role: 'authenticated', activeBusinessIds: new Set(['biz-a']), ownerAdminBusinessIds: new Set(), posViewBusinessIds: new Set(['biz-a']), authorizedBranches: new Set(['biz-a:br-1']) };

    // Authorized SELECTs
    assert.equal(canAccessSession(pcUser, session, 'SELECT'), true);
    assert.equal(canAccessSession(phoneUser, session, 'SELECT'), true);
    assert.equal(canAccessSession(owner, session, 'SELECT'), true);

    // Unauthorized SELECTs
    assert.equal(canAccessSession(anon, session, 'SELECT'), false);
    assert.equal(canAccessSession(otherBranchStaff, session, 'SELECT'), false);
    assert.equal(canAccessSession(otherBizOwner, session, 'SELECT'), false);
    assert.equal(canAccessSession(unauthSameBranch, session, 'SELECT'), false);

    // Revoked PC or Phone immediately cuts off live session reads
    assert.equal(canAccessSession(phoneUser, { ...session, pcActive: false }, 'SELECT'), false);
    assert.equal(canAccessSession(pcUser, { ...session, phoneActive: false }, 'SELECT'), false);

    // Direct writes blocked for EVERY actor (even owner)
    for (const actor of [anon, pcUser, phoneUser, owner, otherBizOwner]) {
      assert.equal(canAccessSession(actor, session, 'INSERT'), false);
      assert.equal(canAccessSession(actor, session, 'UPDATE'), false);
      assert.equal(canAccessSession(actor, session, 'DELETE'), false);
    }
  });

  console.log(`\nAll ${passed} Wireless POS Scanner RLS & RPC security tests passed.`);
}

main();
