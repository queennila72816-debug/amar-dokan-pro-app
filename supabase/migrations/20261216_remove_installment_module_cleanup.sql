-- ============================================================================
-- PROTIVA — INSTALLMENT MODULE CLEANUP MIGRATION (DO NOT AUTO-EXECUTE)
-- File: supabase/migrations/20261216_remove_installment_module_cleanup.sql
--
-- IMPORTANT SAFETY NOTICE:
--   1. This SQL file is prepared for MANUAL REVIEW AND EXPLICIT EXECUTION ONLY.
--      Do NOT run blindly against a live production Supabase database without
--      first taking a full database snapshot / pg_dump backup.
--   2. All historical migrations in supabase/migrations/ (20261201, 20261202,
--      20261203, 20261212, 20261214, 20261215) are intentionally preserved for
--      migration ledger integrity.
--   3. Uses RESTRICT (never CASCADE) on every DROP statement so shared objects
--      can never be dropped silently by accident.
--   4. Shared tables (customers + KYC columns, sales + due_date, accounts,
--      account_transactions, customer_transactions, user_activity_logs) and
--      shared RBAC/branch/POS/Due RPCs remain 100% intact.
-- ============================================================================

-- ============================================================================
-- SECTION 1: PRE-CLEANUP READ-ONLY AUDIT QUERIES (SAFE TO RUN FIRST)
-- Inspect existing row counts and dependent references before running Section 2.
-- ============================================================================
/*
SELECT
  to_regclass('public.installment_agreements')              AS tbl_agreements,
  to_regclass('public.installment_payments')                AS tbl_payments,
  to_regclass('public.installment_settings')                AS tbl_settings,
  to_regclass('public.installment_reconciliation_anomalies') AS tbl_anomalies;

SELECT
  (SELECT COUNT(*) FROM public.installment_agreements)               AS agreements_count,
  (SELECT COUNT(*) FROM public.installment_payments)                 AS payments_count,
  (SELECT COUNT(*) FROM public.installment_settings)                 AS settings_count,
  (SELECT COUNT(*) FROM public.installment_reconciliation_anomalies) AS anomalies_count;

SELECT
  (SELECT COUNT(*) FROM public.account_transactions
   WHERE reference_type IN ('installment_payment', 'installment_reversal')
      OR category ILIKE '%Installment%')                            AS shared_account_tx_refs,
  (SELECT COUNT(*) FROM public.customer_transactions
   WHERE note ILIKE '%Installment%' OR note ILIKE '%INS-%')          AS shared_customer_tx_refs,
  (SELECT COUNT(*) FROM public.user_activity_logs
   WHERE entity_type IN ('installment_agreement', 'installment_payment', 'installment_settings')) AS shared_audit_log_refs;
*/

-- ============================================================================
-- SECTION 2: SAFE TO REMOVE — INSTALLMENT-EXCLUSIVE DATABASE OBJECTS
-- Run inside an explicit transaction only after backup & Section 1 review.
-- ============================================================================
BEGIN;

-- ----------------------------------------------------------------------------
-- 2A. Detach installment-exclusive tables from supabase_realtime publication
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'installment_reconciliation_anomalies'
    ) THEN
      ALTER PUBLICATION supabase_realtime DROP TABLE public.installment_reconciliation_anomalies;
    END IF;

    IF EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'installment_payments'
    ) THEN
      ALTER PUBLICATION supabase_realtime DROP TABLE public.installment_payments;
    END IF;

    IF EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'installment_settings'
    ) THEN
      ALTER PUBLICATION supabase_realtime DROP TABLE public.installment_settings;
    END IF;

    IF EXISTS (
      SELECT 1 FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'installment_agreements'
    ) THEN
      ALTER PUBLICATION supabase_realtime DROP TABLE public.installment_agreements;
    END IF;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2B. Drop RLS policies on installment-exclusive tables (guarded by to_regclass)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.installment_reconciliation_anomalies') IS NOT NULL THEN
    DROP POLICY IF EXISTS "inst_recon_anomalies_select" ON public.installment_reconciliation_anomalies;
    DROP POLICY IF EXISTS "inst_recon_anomalies_no_direct_insert" ON public.installment_reconciliation_anomalies;
    DROP POLICY IF EXISTS "inst_recon_anomalies_no_direct_update" ON public.installment_reconciliation_anomalies;
    DROP POLICY IF EXISTS "inst_recon_anomalies_no_direct_delete" ON public.installment_reconciliation_anomalies;
  END IF;

  IF to_regclass('public.installment_settings') IS NOT NULL THEN
    DROP POLICY IF EXISTS "restrictive_installment_settings_active_member" ON public.installment_settings;
    DROP POLICY IF EXISTS "restrictive_installment_settings_operational_business" ON public.installment_settings;
    DROP POLICY IF EXISTS "installment_settings_member_select" ON public.installment_settings;
    DROP POLICY IF EXISTS "installment_settings_admin_insert" ON public.installment_settings;
    DROP POLICY IF EXISTS "installment_settings_admin_update" ON public.installment_settings;
    DROP POLICY IF EXISTS "installment_settings_no_direct_delete" ON public.installment_settings;
  END IF;

  IF to_regclass('public.installment_payments') IS NOT NULL THEN
    DROP POLICY IF EXISTS "business_members_select_installment_payments" ON public.installment_payments;
    DROP POLICY IF EXISTS "business_members_insert_installment_payments" ON public.installment_payments;
    DROP POLICY IF EXISTS "business_members_update_installment_payments" ON public.installment_payments;
    DROP POLICY IF EXISTS "installment_payments_strict_read_guard" ON public.installment_payments;
    DROP POLICY IF EXISTS "installment_payments_no_direct_insert" ON public.installment_payments;
    DROP POLICY IF EXISTS "installment_payments_no_direct_update" ON public.installment_payments;
    DROP POLICY IF EXISTS "installment_payments_no_direct_delete" ON public.installment_payments;
  END IF;

  IF to_regclass('public.installment_agreements') IS NOT NULL THEN
    DROP POLICY IF EXISTS "business_members_select_installment_agreements" ON public.installment_agreements;
    DROP POLICY IF EXISTS "business_members_insert_installment_agreements" ON public.installment_agreements;
    DROP POLICY IF EXISTS "business_members_update_installment_agreements" ON public.installment_agreements;
    DROP POLICY IF EXISTS "installment_agreements_strict_read_guard" ON public.installment_agreements;
    DROP POLICY IF EXISTS "installment_agreements_strict_insert_guard" ON public.installment_agreements;
    DROP POLICY IF EXISTS "installment_agreements_strict_update_guard" ON public.installment_agreements;
    DROP POLICY IF EXISTS "installment_agreements_no_direct_delete" ON public.installment_agreements;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2C. Drop installment-exclusive trigger and trigger function
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('public.installment_payments') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS trg_installment_payments_sync_branch_id ON public.installment_payments;
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.sync_installment_payment_branch_id() RESTRICT;

-- ----------------------------------------------------------------------------
-- 2D. Drop installment-exclusive RPC functions (exact signatures, RESTRICT)
-- ----------------------------------------------------------------------------
DROP FUNCTION IF EXISTS public.collect_installment_payment(
  UUID, UUID, DATE, NUMERIC, TEXT, UUID, TEXT, TEXT, TEXT, TEXT
) RESTRICT;

DROP FUNCTION IF EXISTS public.reverse_installment_payment(
  UUID, UUID, TEXT, TEXT
) RESTRICT;

DROP FUNCTION IF EXISTS public.update_installment_due_date(
  UUID, UUID, DATE
) RESTRICT;

DROP FUNCTION IF EXISTS public.upsert_installment_settings(
  UUID, INTEGER[], INTEGER, NUMERIC, INTEGER, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN, TEXT
) RESTRICT;

-- ----------------------------------------------------------------------------
-- 2E. Drop installment-exclusive indexes
-- ----------------------------------------------------------------------------
DROP INDEX IF EXISTS public.idx_inst_recon_anomalies_biz_status;
DROP INDEX IF EXISTS public.idx_installment_payments_business_client_tx_unique;
DROP INDEX IF EXISTS public.idx_installment_payments_branch_date;
DROP INDEX IF EXISTS public.idx_installment_payments_agreement;
DROP INDEX IF EXISTS public.idx_installment_agreements_invoice;
DROP INDEX IF EXISTS public.idx_installment_agreements_branch;
DROP INDEX IF EXISTS public.idx_installment_agreements_business_branch;
DROP INDEX IF EXISTS public.idx_installment_agreements_sale;
DROP INDEX IF EXISTS public.idx_installment_agreements_customer;
DROP INDEX IF EXISTS public.idx_installment_agreements_business;

-- ----------------------------------------------------------------------------
-- 2F. Drop installment-exclusive tables (child-to-parent order, RESTRICT)
-- ----------------------------------------------------------------------------
DROP TABLE IF EXISTS public.installment_reconciliation_anomalies RESTRICT;
DROP TABLE IF EXISTS public.installment_payments RESTRICT;
DROP TABLE IF EXISTS public.installment_settings RESTRICT;
DROP TABLE IF EXISTS public.installment_agreements RESTRICT;

COMMIT;

-- ============================================================================
-- SECTION 3: SHARED DEPENDENCIES THAT MUST REMAIN UNTOUCHED
-- Do NOT drop or alter these objects during installment removal:
--   * Tables & Columns:
--     - public.customers (including customer_code, photo_url, nid_number,
--       nid_front_url, nid_back_url, kyc_consent, kyc_consent_at — used by
--       Customer Management & KYC)
--     - public.sales (including due_date, due_date_updated_at,
--       due_date_updated_by, is_deleted, deleted_at, deleted_by, client_tx_id,
--       is_offline_sale, synced_at — used by POS, Sales History, Smart Due
--       Management, Offline Sync)
--     - public.accounts, public.account_transactions, public.customer_transactions
--     - public.user_activity_logs, public.below_floor_approvals, public.combo_offer_usage
--   * Shared Indexes:
--     - idx_sales_business_due_date, idx_sales_business_active_created,
--       idx_combo_offer_usage_active, etc.
--   * Shared Functions & RPCs:
--     - public.is_business_member(UUID)
--     - public.is_business_operational(UUID)
--     - public.is_caller_authorized_for_branch(UUID, UUID)
--     - public.assert_caller_business_permission(UUID, TEXT, TEXT, BOOLEAN)
--     - public.is_active_staff_member(UUID)
--     - public.is_business_owner_or_admin(UUID)
--     - public.has_module_permission(UUID, TEXT, TEXT)
--     - public.update_sale_due_date(UUID, UUID, DATE)
--     - public.collect_customer_due_payment(...)
--     - public.complete_sale_transaction(...)
--     - public.refund_or_void_sale_transaction(...)
--     - public.delete_sale_transaction(...)
-- ============================================================================

-- ============================================================================
-- SECTION 4: OBJECTS REQUIRING EXPLICIT MANUAL APPROVAL BEFORE ANY MUTATION
-- Commented out intentionally. Historical financial & audit ledger entries and
-- Customer KYC columns are shared across PROTIVA and must NOT be purged unless
-- an administrator explicitly approves archiving or retention cleanup.
-- ============================================================================
/*
-- 4A. Optional archive snapshot of installment tables BEFORE running Section 2F:
CREATE SCHEMA IF NOT EXISTS archive_installment_legacy;
CREATE TABLE archive_installment_legacy.installment_agreements_bak AS
  SELECT *, NOW() AS archived_at FROM public.installment_agreements;
CREATE TABLE archive_installment_legacy.installment_payments_bak AS
  SELECT *, NOW() AS archived_at FROM public.installment_payments;
CREATE TABLE archive_installment_legacy.installment_settings_bak AS
  SELECT *, NOW() AS archived_at FROM public.installment_settings;
CREATE TABLE archive_installment_legacy.installment_reconciliation_anomalies_bak AS
  SELECT *, NOW() AS archived_at FROM public.installment_reconciliation_anomalies;

-- 4B. Inspect historical ledger entries on shared tables (DO NOT DELETE blindly
--     as deleting account_transactions alters historical cashbook balances!):
SELECT id, business_id, account_id, date, type, amount, category, reference_type, reference_id
FROM public.account_transactions
WHERE reference_type IN ('installment_payment', 'installment_reversal')
ORDER BY date DESC;

SELECT id, business_id, customer_id, date, type, amount, note
FROM public.customer_transactions
WHERE note ILIKE '%Installment%' OR note ILIKE '%INS-%'
ORDER BY date DESC;

SELECT id, business_id, actor_name, action_type, entity_type, entity_id, created_at
FROM public.user_activity_logs
WHERE entity_type IN ('installment_agreement', 'installment_payment', 'installment_settings')
ORDER BY created_at DESC;

-- 4C. Customer KYC columns in public.customers:
--     Keep photo_url, nid_number, nid_front_url, nid_back_url, kyc_consent,
--     kyc_consent_at because CustomersView still uses them. Only drop them if
--     Customer KYC itself is ever removed in the future.
*/
