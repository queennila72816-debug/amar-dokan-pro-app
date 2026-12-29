# PROTIVA — Customer Loyalty Program Production Deployment Runbook

> **Status:** Prepared & verified in code. **NOT YET APPLIED to live production Supabase.**  
> Execute these steps manually in a staging environment first, then in production.

---

## 1. Prerequisite Core Migrations (Verify Already Applied)

Before running any Loyalty Program migration, verify these prerequisite migrations are active in your target Supabase project:

1. `supabase/migrations/20261114_core_schema.sql` (`businesses`, `branches`, `business_users`, `customers`, `sales`, `sale_returns`, `products`)
2. `supabase/migrations/20261115_rbac_staff_management.sql` (`employees`)
3. `supabase/migrations/20261122_permanent_rls_recursion_and_setup_fix.sql` (`is_business_owner_or_admin`, `is_active_staff_member`, `has_module_permission`)
4. `supabase/migrations/20261227_multi_branch_schema_and_backfill.sql` (`staff_branch_access`)

---

## 2. Step 1 — Run Read-Only Pre-Deployment Audit

Open **Supabase Dashboard → SQL Editor** and run the full contents of:

```
supabase/audits/customer_loyalty_pre_deployment_audit.sql
```

This script is strictly read-only (`SELECT` only). Verify:
- All prerequisite core tables exist (`exists_in_public = true`).
- `is_business_owner_or_admin`, `is_active_staff_member`, and `has_module_permission` exist with `search_path` pinned.
- If loyalty tables already exist: **all cross-business ownership counts and duplicate counts are `0`**.
- Note any `legacy_debt_offset_without_allocation` count (if `> 0`, inspect those rows before enabling new redemptions).
- Note any `non_owner_null_branch_count` (those staff members fail closed in `branch_specific` mode until assigned a branch).

Do **not** proceed to Step 2 if any prerequisite core table/function is missing or cross-business anomalies exist.

---

## 3. Step 2 — Take a Database Backup / Snapshot

In **Supabase Dashboard → Database → Backups**, confirm a fresh point-in-time recovery snapshot or manual backup exists before applying migrations.

---

## 4. Step 3 — Apply Loyalty Migrations in Strict Order

Run each migration file in exact chronological order via Supabase SQL Editor (or `supabase db push` if using CLI):

1. `supabase/migrations/20261225_customer_loyalty_program.sql`
   - Base tables, default rules (`৳100 = 1 point`, `12 months` expiry, `business_wide` default scope), initial indexes.
2. `supabase/migrations/20261226_corrective_customer_loyalty_program.sql`
   - Strict business/branch ownership triggers, append-only ledger & `loyalty_point_allocations`, profile-locked FIFO RPCs, restrictive write/delete RLS guards.
3. `supabase/migrations/20261229_customer_loyalty_production_hardening.sql`
   - Scoped `business_wide` SELECT RLS access for active staff (keeps `loyalty_can_access_branch(biz, NULL)` fail-closed).
   - Restrictive SELECT policies on `loyalty_rewards` and `loyalty_reward_redemptions`.
   - Complete default `vip_tiers` JSONB for non-owner staff in `loyalty_get_or_init_settings`.
   - `adjustment_debit` allocation row on debt offset inside `loyalty_earn_points` (prevents double-spend).
   - Server-side `carry_forward` + VIP tier bonus multiplier calculation inside `loyalty_earn_points`.
   - Net pre-loyalty payable (`total + loyalty_discount_amount`) inside `loyalty_redeem_points`.
   - Exact 7-parameter `loyalty_redeem_reward` signature matching app code, with customer/sale validation and atomic FIFO point deduction.
   - Automatically sends `NOTIFY pgrst, 'reload schema';`.

> All three migrations are non-destructive (zero `DROP`, `DELETE FROM`, or `TRUNCATE` statements).

---

## 5. Step 4 — Run Read-Only Post-Deployment Verification

In **Supabase Dashboard → SQL Editor**, run:

```
supabase/audits/customer_loyalty_post_deployment_verify.sql
```

Confirm:
1. All **6** loyalty tables exist with `rls_enabled = true`.
2. All `trg_loyalty_*` immutability & ownership triggers are active.
3. Restrictive policies exist for SELECT (scoped) and INSERT/UPDATE/DELETE (locked to RPCs / Owner).
4. All loyalty RPCs have `search_path = {public}`, `anon_can_exec = false`, and `authenticated_can_exec = true` (internal helpers remain service-only).
5. `loyalty_redeem_reward_overload_count = 1`.
6. Every accounting reconciliation check (`negative_profile_balances`, `over_allocated_earn_batches`, `debt_offset_missing_adjustment_debit_alloc`, `settings_missing_vip_tiers`) returns `0`.
7. Default rules match `earn_spend_unit = 100`, `earn_points_per_unit = 1`, `expiry_months = 12`, `scope = business_wide`.

---

## 6. Step 5 — Deploy Frontend & Verify Smoke Flows

Deploy the updated application build, then verify with real accounts:

1. **Owner Account:**
   - Open **Loyalty Program** → confirm no migration banner appears.
   - Confirm business-wide metrics across all branches and **Settings** editability.
   - Change branch filter between `All Branches` and each branch.
2. **Branch Staff Account:**
   - In `business_wide` scope: verify customer points balance and redemption work across branches.
   - Switch to `branch_specific` scope in Settings (Owner): verify staff can only view/redeem within assigned branch.
3. **POS Checkout & Returns:**
   - Complete a sale ≥ ৳100 for a customer → confirm 1 point earned (`12 months` expiry) in cloud DB.
   - Redeem points on next invoice → confirm server enforces min/max points and max `%` discount.
   - Apply a points-based coupon reward → confirm atomic deduction & usage limit increment.
   - Return/void the sale → confirm reversal entry and shortfall handling.
4. **Mobile & Desktop Consistency:**
   - Open the same customer profile on Mobile and Desktop → confirm identical balance, tier, and history.

---

## 7. Step 6 — Safe Local-to-Cloud Sync (If Prior Local Records Exist)

On any device that previously created Loyalty records before migrations were applied:

1. Log in as an **Owner or Admin**.
2. Open **Loyalty Program**.
3. If legacy records exist in `localStorage`, a teal banner appears showing counts (`transactions`, `rewards`, `redemptions`).
4. Click **Sync Local Records to Cloud**:
   - Replays rewards, transactions (earn → redeem → reversal), and redemptions using idempotent `reference_key`s.
   - Re-running sync safely skips already-synced records without creating duplicates.
   - **Never deletes local backup records.**

---

## 8. Non-Destructive Rollback / Mitigation

Because migrations are additive and never modify/delete existing POS or customer records:
- If an issue is discovered after deployment, **temporarily pause Loyalty** via **Settings → Loyalty Program → Disable Loyalty** (`loyalty_settings.enabled = false`). Core POS, Sales, Inventory, and Returns continue working normally.
- Inspect errors via PostgREST logs and `customer_loyalty_post_deployment_verify.sql` before applying a forward corrective migration.
- Never run destructive `DROP` or `TRUNCATE` commands against live loyalty ledger tables.
