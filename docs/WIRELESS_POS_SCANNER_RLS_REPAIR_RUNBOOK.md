# PROTIVA — Wireless POS Scanner RLS Policy Repair Runbook

> **Live Database Status**: Not yet executed against production Supabase. The 8 missing RLS policies are **not fixed on live Supabase** until the migration below is executed and `supabase/audits/wireless_pos_post_deployment_verification.sql` returns `PASS: 8/8 required RLS policies present`.

## 1. Root Cause Diagnosis

Supabase security verification reported **8 missing RLS policies** across `public.pos_scanner_pairing_sessions` and `public.pos_scanner_events`:

- `public.pos_scanner_pairing_sessions`
  - `pos_pairing_sessions_select` (`PERMISSIVE`, `SELECT`)
  - `pos_pairing_sessions_strict_guard` (`RESTRICTIVE`, `ALL`)
  - `pos_pairing_sessions_no_direct_update` (`RESTRICTIVE`, `UPDATE`)
  - `pos_pairing_sessions_no_direct_delete` (`RESTRICTIVE`, `DELETE`)
- `public.pos_scanner_events`
  - `pos_scanner_events_select` (`PERMISSIVE`, `SELECT`)
  - `pos_scanner_events_strict_guard` (`RESTRICTIVE`, `ALL`)
  - `pos_scanner_events_no_direct_update` (`RESTRICTIVE`, `UPDATE`)
  - `pos_scanner_events_no_direct_delete` (`RESTRICTIVE`, `DELETE`)

Why all 8 are missing:
1. Migrations `20261208`, `20261209`, and `20261210` only create the **2** `PERMISSIVE SELECT` policies — none of them create the **6** `RESTRICTIVE` policies.
2. Only `20261211_corrective_wireless_pos_rls_schema_and_ownership.sql` creates all **8** policies.
3. Because **even the 2 `SELECT` policies** are missing, either `20261208`–`20261211` were not applied on live Supabase, or `20261211` aborted and rolled back before reaching its RLS policy section due to:
   - Unique index creation running before RLS policies (any duplicate `pairing_token_hash` or `(pairing_session_id, event_id)` rolls back the transaction).
   - Hard pre-flight failure when optional `public.product_variants` or `public.products` is absent.
   - Missing `pgcrypto` or core RBAC helper functions (`is_active_staff_member`, `is_business_owner_or_admin`, `has_module_permission`).
   - Unchecked `ALTER POLICY` calls if a same-named policy already exists with a mismatched `permissive` mode or `cmd`.

## 2. Exact Repair Migration Filename

```text
supabase/migrations/20261229_repair_wireless_pos_scanner_rls_policies.sql
```

- Purely additive and idempotent (zero `DROP`, `DELETE FROM`, `TRUNCATE`, or `DISABLE ROW LEVEL SECURITY`).
- Does not rewrite historical migrations `20261208`–`20261211`.
- Preserves all 6 authorized RPC signatures (`create_pos_pairing_session`, `claim_pos_pairing_session`, `publish_pos_scan_event`, `acknowledge_pos_scan_event`, `heartbeat_pos_pairing_session`, `disconnect_pos_pairing_session`), strict `business_id` / `branch_id` / `pos_new_sale` / ownership enforcement, and Realtime publication.
- Asserts `8/8` policies exist with exact `permissive` and `cmd` values before completing.

## 3. Exact Deployment Order & Instructions

### Step 1 — Take a Database Backup (Recommended)
In Supabase Dashboard → **Database → Backups** (or via `pg_dump` schema-only backup of `public.pos_scanner_pairing_sessions` and `public.pos_scanner_events`).

### Step 2 — Run Read-Only Pre-Deployment Audit
Open Supabase Dashboard → **SQL Editor** and run:
```text
supabase/audits/wireless_pos_pre_deployment_audit.sql
```
Verify:
- Section 2b confirms which of the 8 policies are `MISSING` vs `CONFLICT`.
  - If any row shows `CONFLICT`, inspect that policy manually before proceeding (do not blindly drop policies).
- Section 3 checks for duplicate `(pairing_session_id, event_id)` and `pairing_token_hash` groups (duplicates no longer block RLS repair; they emit a `WARNING` for manual review).
- Section 6 confirms all `REQUIRED` dependencies show `OK`:
  - `pgcrypto` (`gen_random_bytes(integer)` and `digest(text,text)`)
  - `public.is_active_staff_member(uuid)`
  - `public.is_business_owner_or_admin(uuid)`
  - `public.has_module_permission(uuid,text,text)`
  - If any core RBAC helper is missing, deploy the RBAC migration that creates it first (do not bypass it).

### Step 3 — Run the Additive Repair Migration
In Supabase Dashboard → **SQL Editor** (or `supabase db push` / `psql` against your target project), execute:
```text
supabase/migrations/20261229_repair_wireless_pos_scanner_rls_policies.sql
```
Confirm the SQL Editor output includes:
```text
NOTICE: Verified 8/8 required RLS policies on pos_scanner_pairing_sessions and pos_scanner_events.
```
(If `WARNING: Skipped ux_pos_...` appears, RLS policies are still safely restored — review the duplicate rows separately without deleting audit history.)

### Step 4 — Run Read-Only Post-Deployment Verification
Open Supabase Dashboard → **SQL Editor** and run:
```text
supabase/audits/wireless_pos_post_deployment_verification.sql
```
Confirm **all** checks pass:
- **Check 1**: `rls_enabled = true`, `force_rls_enabled = false`, `replica_identity_full = true`, `verification_status = PASS` for both tables.
- **Check 2**: All 8 rows return `verification_status = PASS`.
- **Check 2b**: Returns `verified_policy_count = 8`, `expected_policy_count = 8`, `summary_status = PASS: 8/8 required RLS policies present`.
- **Check 4**: `public_exec = false`, `anon_exec = false`, `_is_user_active_authorized_for_pos_branch` has `authenticated_exec = false`, and all 6 RPCs have `verification_status = PASS`.
- **Check 5 & 6**: Zero legacy NULL branch fallbacks, zero unsafe `businesses.is_active` assumptions, and all product/variant/PC revalidation checks return `true`.

### Step 5 — Functional & Security Smoke Tests
1. **Direct write denial**: Uncomment Check 7 in `wireless_pos_post_deployment_verification.sql` with real IDs inside `BEGIN; ... ROLLBACK;` and confirm direct `DELETE` / `UPDATE` / `INSERT` fails with RLS violation (`42501`).
2. **PC QR Pairing & Mobile Claim**: From an authorized PC POS account, generate a QR pairing session, scan and claim it from an authorized mobile device in the same business and branch, scan a barcode, and verify cart add + acknowledgement succeed via RPC.
3. **Cross-branch isolation**: Verify a user assigned only to Branch B cannot read pairing sessions or events belonging to Branch A.
4. **Re-run Supabase security verification**: Confirm all 8 missing-policy alerts are cleared.

## 4. Rollback / Mitigation Notes
- Because this migration is purely additive (`CREATE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `CREATE OR REPLACE FUNCTION`, `CREATE POLICY` / `ALTER POLICY`) and performs zero `DROP`/`DELETE`/`TRUNCATE`, existing data is never modified or removed.
- If an authorized RPC unexpectedly denies a legitimate user after deployment, check `employees.account_status`, `business_users.status`, `staff_branch_access`, and `role_permissions` (`pos_new_sale` `view` + `create`) for that user and branch — do **not** disable RLS or widen the `RESTRICTIVE` policies.
