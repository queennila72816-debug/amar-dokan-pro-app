-- ============================================================================
-- PROTIVA ERP: Hardened Installment Reconciliation, Branch Security & Audit Migration
-- Strictly Additive & Idempotent Corrective Migration (Zero Destructive SQL)
--
-- Security & Data Integrity Guarantees:
-- 1. Zero destructive SQL: never drops tables/policies/functions/indexes, never removes
--    or truncates historical business, sales, combo usage, or payment records.
-- 2. Protects multiple installment agreements per sale: eliminates DISTINCT ON guessing,
--    reconciles public.sales (due, paid, status — never total) ONLY for unambiguous 1:1
--    links, and logs ambiguities to public.installment_reconciliation_anomalies.
-- 3. Strict multi-branch & multi-tenant security: enforces is_caller_authorized_for_branch
--    even when branch_id IS NULL (owners/super_admins retain full business access while
--    restricted staff cannot bypass), verifies module permissions & operational status,
--    and layers AS RESTRICTIVE RLS policies over existing permissive policies.
-- 4. Concurrency-safe payment idempotency via advisory transaction lock + pre/post checks
--    + unique_violation handling on normalized client_tx_id.
-- 5. Full audit ledger preservation: refund_or_void_sale_transaction soft-reverses
--    combo_offer_usage (is_reversed = TRUE) and delete_sale_transaction soft-deletes
--    sales (is_deleted = TRUE) with full customer/account/stock ledger entries and
--    double-reversal protection.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. Additive Schema Extensions, Soft-Lifecycle Flags & Reconciliation Audit Table
-- ----------------------------------------------------------------------------
ALTER TABLE public.installment_agreements
  ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS is_cancelled BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS cancel_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_installment_agreements_business_branch
  ON public.installment_agreements (business_id, branch_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_installment_agreements_invoice
  ON public.installment_agreements (business_id, invoice_number);

ALTER TABLE public.sales
  ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS deleted_by UUID,
  ADD COLUMN IF NOT EXISTS delete_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_sales_business_active_created
  ON public.sales (business_id, created_at DESC)
  WHERE COALESCE(is_deleted, FALSE) = FALSE;

ALTER TABLE public.combo_offer_usage
  ADD COLUMN IF NOT EXISTS is_reversed BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS reversed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reversal_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_combo_offer_usage_active
  ON public.combo_offer_usage (business_id, sale_id)
  WHERE COALESCE(is_reversed, FALSE) = FALSE;

CREATE TABLE IF NOT EXISTS public.installment_reconciliation_anomalies (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL,
  anomaly_type TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_key TEXT NOT NULL,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'ignored')),
  detected_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ,
  UNIQUE (business_id, anomaly_type, entity_key)
);

CREATE INDEX IF NOT EXISTS idx_inst_recon_anomalies_biz_status
  ON public.installment_reconciliation_anomalies (business_id, status, detected_at DESC);

ALTER TABLE public.installment_reconciliation_anomalies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.installment_reconciliation_anomalies NO FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'installment_reconciliation_anomalies'
      AND policyname = 'inst_recon_anomalies_select'
  ) THEN
    ALTER POLICY "inst_recon_anomalies_select"
      ON public.installment_reconciliation_anomalies
      TO authenticated
      USING (
        public.is_active_staff_member(business_id)
        AND (
          public.is_business_owner_or_admin(business_id)
          OR (
            (
              public.has_module_permission(business_id, 'due_collection', 'view')
              OR public.has_module_permission(business_id, 'sales_history', 'view')
            )
            AND public.is_caller_authorized_for_branch(business_id, branch_id)
          )
        )
      );
  ELSE
    CREATE POLICY "inst_recon_anomalies_select"
      ON public.installment_reconciliation_anomalies
      FOR SELECT
      TO authenticated
      USING (
        public.is_active_staff_member(business_id)
        AND (
          public.is_business_owner_or_admin(business_id)
          OR (
            (
              public.has_module_permission(business_id, 'due_collection', 'view')
              OR public.has_module_permission(business_id, 'sales_history', 'view')
            )
            AND public.is_caller_authorized_for_branch(business_id, branch_id)
          )
        )
      );
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'installment_reconciliation_anomalies'
      AND policyname = 'inst_recon_anomalies_no_direct_insert'
  ) THEN
    ALTER POLICY "inst_recon_anomalies_no_direct_insert"
      ON public.installment_reconciliation_anomalies
      TO authenticated
      WITH CHECK (FALSE);
  ELSE
    CREATE POLICY "inst_recon_anomalies_no_direct_insert"
      ON public.installment_reconciliation_anomalies
      AS RESTRICTIVE
      FOR INSERT
      TO authenticated
      WITH CHECK (FALSE);
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'installment_reconciliation_anomalies'
      AND policyname = 'inst_recon_anomalies_no_direct_update'
  ) THEN
    ALTER POLICY "inst_recon_anomalies_no_direct_update"
      ON public.installment_reconciliation_anomalies
      TO authenticated
      USING (FALSE)
      WITH CHECK (FALSE);
  ELSE
    CREATE POLICY "inst_recon_anomalies_no_direct_update"
      ON public.installment_reconciliation_anomalies
      AS RESTRICTIVE
      FOR UPDATE
      TO authenticated
      USING (FALSE)
      WITH CHECK (FALSE);
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'installment_reconciliation_anomalies'
      AND policyname = 'inst_recon_anomalies_no_direct_delete'
  ) THEN
    ALTER POLICY "inst_recon_anomalies_no_direct_delete"
      ON public.installment_reconciliation_anomalies
      TO authenticated
      USING (FALSE);
  ELSE
    CREATE POLICY "inst_recon_anomalies_no_direct_delete"
      ON public.installment_reconciliation_anomalies
      AS RESTRICTIVE
      FOR DELETE
      TO authenticated
      USING (FALSE);
  END IF;
END $$;

-- Safely inspect normalized client_tx_id duplicates before adding partial unique index
DO $$
DECLARE
  v_dup_count INTEGER := 0;
BEGIN
  INSERT INTO public.installment_reconciliation_anomalies (
    business_id, branch_id, anomaly_type, entity_type, entity_key, details
  )
  SELECT
    ip.business_id,
    NULL,
    'DUPLICATE_CLIENT_TX_ID',
    'installment_payment',
    BTRIM(ip.client_tx_id),
    jsonb_build_object(
      'normalized_client_tx_id', BTRIM(ip.client_tx_id),
      'duplicate_row_count', COUNT(*),
      'payment_ids', jsonb_agg(ip.id ORDER BY ip.created_at ASC)
    )
  FROM public.installment_payments ip
  WHERE NULLIF(BTRIM(ip.client_tx_id), '') IS NOT NULL
  GROUP BY ip.business_id, BTRIM(ip.client_tx_id)
  HAVING COUNT(*) > 1
  ON CONFLICT (business_id, anomaly_type, entity_key) DO NOTHING;

  SELECT COUNT(*)
    INTO v_dup_count
  FROM (
    SELECT business_id, BTRIM(client_tx_id)
    FROM public.installment_payments
    WHERE NULLIF(BTRIM(client_tx_id), '') IS NOT NULL
    GROUP BY business_id, BTRIM(client_tx_id)
    HAVING COUNT(*) > 1
  ) d;

  IF v_dup_count = 0 THEN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_indexes
      WHERE schemaname = 'public'
        AND tablename = 'installment_payments'
        AND indexname = 'idx_installment_payments_business_client_tx_unique'
    ) THEN
      CREATE UNIQUE INDEX idx_installment_payments_business_client_tx_unique
        ON public.installment_payments (business_id, BTRIM(client_tx_id))
        WHERE NULLIF(BTRIM(client_tx_id), '') IS NOT NULL;
    END IF;
  ELSE
    RAISE NOTICE 'Skipped creating partial unique index idx_installment_payments_business_client_tx_unique because % existing normalized client_tx_id duplicate group(s) were logged in installment_reconciliation_anomalies.', v_dup_count;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. Safe Ambiguity-Guarded Backfill & Anomaly Logging (No Silent Guessing)
-- ----------------------------------------------------------------------------

-- 2A. Log ambiguous invoice-number matches (multiple active sales OR multiple unlinked agreements)
INSERT INTO public.installment_reconciliation_anomalies (
  business_id, branch_id, anomaly_type, entity_type, entity_key, details
)
SELECT
  ia.business_id,
  ia.branch_id,
  'AMBIGUOUS_INVOICE_BACKFILL',
  'installment_agreement',
  ia.id::TEXT,
  jsonb_build_object(
    'agreement_code', ia.agreement_code,
    'invoice_number', ia.invoice_number,
    'matching_active_sales', (
      SELECT COUNT(*)
      FROM public.sales s
      WHERE s.business_id = ia.business_id
        AND COALESCE(s.is_deleted, FALSE) = FALSE
        AND s.status NOT IN ('returned', 'voided', 'cancelled')
        AND LOWER(BTRIM(s.invoice_number)) = LOWER(BTRIM(ia.invoice_number))
    ),
    'matching_unlinked_agreements', (
      SELECT COUNT(*)
      FROM public.installment_agreements ia2
      WHERE ia2.business_id = ia.business_id
        AND ia2.sale_id IS NULL
        AND COALESCE(ia2.is_cancelled, FALSE) = FALSE
        AND LOWER(BTRIM(ia2.invoice_number)) = LOWER(BTRIM(ia.invoice_number))
    )
  )
FROM public.installment_agreements ia
WHERE ia.sale_id IS NULL
  AND COALESCE(ia.is_cancelled, FALSE) = FALSE
  AND NULLIF(BTRIM(ia.invoice_number), '') IS NOT NULL
  AND (
    (
      SELECT COUNT(*)
      FROM public.sales s
      WHERE s.business_id = ia.business_id
        AND COALESCE(s.is_deleted, FALSE) = FALSE
        AND s.status NOT IN ('returned', 'voided', 'cancelled')
        AND LOWER(BTRIM(s.invoice_number)) = LOWER(BTRIM(ia.invoice_number))
    ) > 1
    OR (
      SELECT COUNT(*)
      FROM public.installment_agreements ia2
      WHERE ia2.business_id = ia.business_id
        AND ia2.sale_id IS NULL
        AND COALESCE(ia2.is_cancelled, FALSE) = FALSE
        AND LOWER(BTRIM(ia2.invoice_number)) = LOWER(BTRIM(ia.invoice_number))
    ) > 1
  )
ON CONFLICT (business_id, anomaly_type, entity_key) DO NOTHING;

-- 2B. Safe Backfill: Link missing sale_id strictly for exact 1:1 active invoice_number matches
--     and compatible branch ownership
UPDATE public.installment_agreements AS ia
SET
  sale_id = s.id,
  branch_id = COALESCE(ia.branch_id, s.branch_id),
  updated_at = NOW()
FROM public.sales AS s
WHERE ia.sale_id IS NULL
  AND COALESCE(ia.is_cancelled, FALSE) = FALSE
  AND NULLIF(BTRIM(ia.invoice_number), '') IS NOT NULL
  AND s.business_id = ia.business_id
  AND COALESCE(s.is_deleted, FALSE) = FALSE
  AND s.status NOT IN ('returned', 'voided', 'cancelled')
  AND LOWER(BTRIM(s.invoice_number)) = LOWER(BTRIM(ia.invoice_number))
  AND (ia.branch_id IS NULL OR s.branch_id IS NULL OR ia.branch_id = s.branch_id)
  AND NOT EXISTS (
    SELECT 1
    FROM public.sales AS s_dup
    WHERE s_dup.business_id = ia.business_id
      AND s_dup.id <> s.id
      AND COALESCE(s_dup.is_deleted, FALSE) = FALSE
      AND s_dup.status NOT IN ('returned', 'voided', 'cancelled')
      AND LOWER(BTRIM(s_dup.invoice_number)) = LOWER(BTRIM(ia.invoice_number))
  )
  AND NOT EXISTS (
    SELECT 1
    FROM public.installment_agreements AS ia_dup
    WHERE ia_dup.business_id = ia.business_id
      AND ia_dup.id <> ia.id
      AND ia_dup.sale_id IS NULL
      AND COALESCE(ia_dup.is_cancelled, FALSE) = FALSE
      AND LOWER(BTRIM(ia_dup.invoice_number)) = LOWER(BTRIM(ia.invoice_number))
  );

-- 2C. Log cross-branch mismatches without overwriting either branch_id
INSERT INTO public.installment_reconciliation_anomalies (
  business_id, branch_id, anomaly_type, entity_type, entity_key, details
)
SELECT
  ia.business_id,
  ia.branch_id,
  'CROSS_BRANCH_AGREEMENT_SALE_MISMATCH',
  'installment_agreement',
  ia.id::TEXT,
  jsonb_build_object(
    'agreement_code', ia.agreement_code,
    'agreement_branch_id', ia.branch_id,
    'sale_id', s.id,
    'sale_invoice_number', s.invoice_number,
    'sale_branch_id', s.branch_id
  )
FROM public.installment_agreements ia
INNER JOIN public.sales s
  ON s.id = ia.sale_id
 AND s.business_id = ia.business_id
WHERE ia.branch_id IS NOT NULL
  AND s.branch_id IS NOT NULL
  AND ia.branch_id <> s.branch_id
ON CONFLICT (business_id, anomaly_type, entity_key) DO NOTHING;

-- 2D. Inherit branch_id from linked sale where NULL
UPDATE public.installment_agreements AS ia
SET
  branch_id = s.branch_id,
  updated_at = NOW()
FROM public.sales AS s
WHERE ia.branch_id IS NULL
  AND ia.sale_id = s.id
  AND ia.business_id = s.business_id
  AND s.branch_id IS NOT NULL;

-- 2E. For agreements still missing branch_id: auto-assign ONLY in single-branch businesses;
--     in multi-branch businesses, log anomaly instead of guessing Main Branch
UPDATE public.installment_agreements AS ia
SET
  branch_id = single_br.branch_id,
  updated_at = NOW()
FROM (
  SELECT business_id, MIN(id::TEXT)::UUID AS branch_id
  FROM public.branches
  GROUP BY business_id
  HAVING COUNT(*) = 1
) AS single_br
WHERE ia.business_id = single_br.business_id
  AND ia.branch_id IS NULL;

INSERT INTO public.installment_reconciliation_anomalies (
  business_id, branch_id, anomaly_type, entity_type, entity_key, details
)
SELECT
  ia.business_id,
  NULL,
  'MISSING_AGREEMENT_BRANCH_MULTI_BRANCH',
  'installment_agreement',
  ia.id::TEXT,
  jsonb_build_object(
    'agreement_code', ia.agreement_code,
    'sale_id', ia.sale_id,
    'invoice_number', ia.invoice_number
  )
FROM public.installment_agreements ia
WHERE ia.branch_id IS NULL
  AND COALESCE(ia.is_cancelled, FALSE) = FALSE
  AND (
    SELECT COUNT(*)
    FROM public.branches b
    WHERE b.business_id = ia.business_id
  ) > 1
ON CONFLICT (business_id, anomaly_type, entity_key) DO NOTHING;

-- 2F. Mark agreements whose linked sale was already returned, voided, cancelled, or soft-deleted
UPDATE public.installment_agreements AS ia
SET
  is_cancelled = TRUE,
  cancelled_at = COALESCE(ia.cancelled_at, NOW()),
  cancel_reason = COALESCE(
    ia.cancel_reason,
    CASE WHEN COALESCE(s.is_deleted, FALSE) THEN 'Linked sale deleted' ELSE 'Linked sale ' || s.status END
  ),
  updated_at = NOW()
FROM public.sales AS s
WHERE ia.sale_id = s.id
  AND ia.business_id = s.business_id
  AND COALESCE(ia.is_cancelled, FALSE) = FALSE
  AND (COALESCE(s.is_deleted, FALSE) = TRUE OR s.status IN ('returned', 'voided', 'cancelled'));

-- ----------------------------------------------------------------------------
-- 3. Multiple-Agreement-Protected Sales Reconciliation
--    - Never uses DISTINCT ON
--    - Logs any sale_id with >1 active agreement and skips modifying public.sales
--    - Reconciles sales.due, sales.paid, sales.status (never total) only for 1:1 links
-- ----------------------------------------------------------------------------
INSERT INTO public.installment_reconciliation_anomalies (
  business_id, branch_id, anomaly_type, entity_type, entity_key, details
)
SELECT
  ia.business_id,
  MAX(ia.branch_id::TEXT)::UUID,
  'MULTIPLE_ACTIVE_AGREEMENTS_FOR_SALE',
  'sale',
  ia.sale_id::TEXT,
  jsonb_build_object(
    'sale_id', ia.sale_id,
    'active_agreement_count', COUNT(*),
    'agreement_ids', jsonb_agg(ia.id ORDER BY ia.created_at ASC),
    'agreement_codes', jsonb_agg(ia.agreement_code ORDER BY ia.created_at ASC),
    'sum_remaining_due', ROUND(COALESCE(SUM(ia.remaining_due), 0)::numeric, 2)
  )
FROM public.installment_agreements ia
WHERE ia.sale_id IS NOT NULL
  AND COALESCE(ia.is_cancelled, FALSE) = FALSE
GROUP BY ia.business_id, ia.sale_id
HAVING COUNT(*) > 1
ON CONFLICT (business_id, anomaly_type, entity_key) DO NOTHING;

UPDATE public.sales AS s
SET
  due = v.synced_due,
  paid = v.synced_paid,
  status = v.expected_status,
  updated_at = NOW()
FROM (
  SELECT
    ia.sale_id,
    ia.business_id,
    COUNT(*) AS agreement_count,
    GREATEST(0, LEAST(COALESCE(MAX(s_inner.total), 0), ROUND(COALESCE(MAX(ia.remaining_due), 0)::numeric, 2))) AS synced_due,
    GREATEST(
      0,
      LEAST(
        COALESCE(MAX(s_inner.total), 0),
        ROUND(
          (
            COALESCE(MAX(s_inner.total), 0)
            - GREATEST(0, LEAST(COALESCE(MAX(s_inner.total), 0), ROUND(COALESCE(MAX(ia.remaining_due), 0)::numeric, 2)))
          )::numeric,
          2
        )
      )
    ) AS synced_paid,
    CASE
      WHEN GREATEST(0, LEAST(COALESCE(MAX(s_inner.total), 0), ROUND(COALESCE(MAX(ia.remaining_due), 0)::numeric, 2))) <= 0.009 THEN 'paid'
      WHEN GREATEST(
        0,
        LEAST(
          COALESCE(MAX(s_inner.total), 0),
          ROUND(
            (
              COALESCE(MAX(s_inner.total), 0)
              - GREATEST(0, LEAST(COALESCE(MAX(s_inner.total), 0), ROUND(COALESCE(MAX(ia.remaining_due), 0)::numeric, 2)))
            )::numeric,
            2
          )
        )
      ) > 0.009 THEN 'partial'
      ELSE 'due'
    END AS expected_status
  FROM public.installment_agreements ia
  INNER JOIN public.sales s_inner
    ON s_inner.id = ia.sale_id
   AND s_inner.business_id = ia.business_id
  WHERE ia.sale_id IS NOT NULL
    AND COALESCE(ia.is_cancelled, FALSE) = FALSE
    AND COALESCE(s_inner.is_deleted, FALSE) = FALSE
    AND s_inner.status NOT IN ('returned', 'voided', 'cancelled')
    AND (ia.branch_id IS NULL OR s_inner.branch_id IS NULL OR ia.branch_id = s_inner.branch_id)
  GROUP BY ia.sale_id, ia.business_id
  HAVING COUNT(*) = 1
) AS v
WHERE s.id = v.sale_id
  AND s.business_id = v.business_id
  AND COALESCE(s.is_deleted, FALSE) = FALSE
  AND s.status NOT IN ('returned', 'voided', 'cancelled')
  AND (
    ABS(COALESCE(s.due, 0) - v.synced_due) >= 0.01
    OR ABS(COALESCE(s.paid, 0) - v.synced_paid) >= 0.01
    OR s.status IS DISTINCT FROM v.expected_status
  );

-- ----------------------------------------------------------------------------
-- 4. Hardened AS RESTRICTIVE RLS Policies on Installment Tables (Zero Policy Removal)
--    Layers strict active-staff, module-permission, cross-branch/cross-business
--    sale checks, and direct payment-ledger write locks over existing policies.
-- ----------------------------------------------------------------------------
ALTER TABLE public.installment_agreements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.installment_agreements NO FORCE ROW LEVEL SECURITY;

ALTER TABLE public.installment_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.installment_payments NO FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  -- 4A. installment_agreements RESTRICTIVE SELECT guard
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'installment_agreements'
      AND policyname = 'installment_agreements_strict_read_guard'
  ) THEN
    ALTER POLICY "installment_agreements_strict_read_guard"
      ON public.installment_agreements
      TO authenticated
      USING (
        public.is_active_staff_member(business_id)
        AND (
          public.is_business_owner_or_admin(business_id)
          OR (
            (
              public.has_module_permission(business_id, 'due_collection', 'view')
              OR public.has_module_permission(business_id, 'pos_new_sale', 'view')
              OR public.has_module_permission(business_id, 'sales_history', 'view')
              OR public.has_module_permission(business_id, 'customer_management', 'view')
            )
            AND public.is_caller_authorized_for_branch(business_id, branch_id)
          )
        )
      );
  ELSE
    CREATE POLICY "installment_agreements_strict_read_guard"
      ON public.installment_agreements
      AS RESTRICTIVE
      FOR SELECT
      TO authenticated
      USING (
        public.is_active_staff_member(business_id)
        AND (
          public.is_business_owner_or_admin(business_id)
          OR (
            (
              public.has_module_permission(business_id, 'due_collection', 'view')
              OR public.has_module_permission(business_id, 'pos_new_sale', 'view')
              OR public.has_module_permission(business_id, 'sales_history', 'view')
              OR public.has_module_permission(business_id, 'customer_management', 'view')
            )
            AND public.is_caller_authorized_for_branch(business_id, branch_id)
          )
        )
      );
  END IF;

  -- 4B. installment_agreements RESTRICTIVE INSERT guard
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'installment_agreements'
      AND policyname = 'installment_agreements_strict_insert_guard'
  ) THEN
    ALTER POLICY "installment_agreements_strict_insert_guard"
      ON public.installment_agreements
      TO authenticated
      WITH CHECK (
        public.is_active_staff_member(business_id)
        AND public.is_caller_authorized_for_branch(business_id, branch_id)
        AND (
          public.is_business_owner_or_admin(business_id)
          OR public.has_module_permission(business_id, 'pos_new_sale', 'create')
          OR public.has_module_permission(business_id, 'due_collection', 'create')
        )
        AND (
          sale_id IS NULL
          OR EXISTS (
            SELECT 1
            FROM public.sales s
            WHERE s.id = sale_id
              AND s.business_id = business_id
              AND COALESCE(s.is_deleted, FALSE) = FALSE
              AND (branch_id IS NULL OR s.branch_id IS NULL OR s.branch_id = branch_id)
          )
        )
      );
  ELSE
    CREATE POLICY "installment_agreements_strict_insert_guard"
      ON public.installment_agreements
      AS RESTRICTIVE
      FOR INSERT
      TO authenticated
      WITH CHECK (
        public.is_active_staff_member(business_id)
        AND public.is_caller_authorized_for_branch(business_id, branch_id)
        AND (
          public.is_business_owner_or_admin(business_id)
          OR public.has_module_permission(business_id, 'pos_new_sale', 'create')
          OR public.has_module_permission(business_id, 'due_collection', 'create')
        )
        AND (
          sale_id IS NULL
          OR EXISTS (
            SELECT 1
            FROM public.sales s
            WHERE s.id = sale_id
              AND s.business_id = business_id
              AND COALESCE(s.is_deleted, FALSE) = FALSE
              AND (branch_id IS NULL OR s.branch_id IS NULL OR s.branch_id = branch_id)
          )
        )
      );
  END IF;

  -- 4C. installment_agreements RESTRICTIVE UPDATE guard
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'installment_agreements'
      AND policyname = 'installment_agreements_strict_update_guard'
  ) THEN
    ALTER POLICY "installment_agreements_strict_update_guard"
      ON public.installment_agreements
      TO authenticated
      USING (
        public.is_active_staff_member(business_id)
        AND public.is_caller_authorized_for_branch(business_id, branch_id)
        AND (
          public.is_business_owner_or_admin(business_id)
          OR public.has_module_permission(business_id, 'due_collection', 'edit')
        )
      )
      WITH CHECK (
        public.is_active_staff_member(business_id)
        AND public.is_caller_authorized_for_branch(business_id, branch_id)
        AND (
          public.is_business_owner_or_admin(business_id)
          OR public.has_module_permission(business_id, 'due_collection', 'edit')
        )
      );
  ELSE
    CREATE POLICY "installment_agreements_strict_update_guard"
      ON public.installment_agreements
      AS RESTRICTIVE
      FOR UPDATE
      TO authenticated
      USING (
        public.is_active_staff_member(business_id)
        AND public.is_caller_authorized_for_branch(business_id, branch_id)
        AND (
          public.is_business_owner_or_admin(business_id)
          OR public.has_module_permission(business_id, 'due_collection', 'edit')
        )
      )
      WITH CHECK (
        public.is_active_staff_member(business_id)
        AND public.is_caller_authorized_for_branch(business_id, branch_id)
        AND (
          public.is_business_owner_or_admin(business_id)
          OR public.has_module_permission(business_id, 'due_collection', 'edit')
        )
      );
  END IF;

  -- 4D. Block direct client DELETE on installment_agreements
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'installment_agreements'
      AND policyname = 'installment_agreements_no_direct_delete'
  ) THEN
    ALTER POLICY "installment_agreements_no_direct_delete"
      ON public.installment_agreements
      TO authenticated
      USING (FALSE);
  ELSE
    CREATE POLICY "installment_agreements_no_direct_delete"
      ON public.installment_agreements
      AS RESTRICTIVE
      FOR DELETE
      TO authenticated
      USING (FALSE);
  END IF;

  -- 4E. installment_payments RESTRICTIVE SELECT guard (enforces parent agreement branch auth)
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'installment_payments'
      AND policyname = 'installment_payments_strict_read_guard'
  ) THEN
    ALTER POLICY "installment_payments_strict_read_guard"
      ON public.installment_payments
      TO authenticated
      USING (
        public.is_active_staff_member(business_id)
        AND (
          public.is_business_owner_or_admin(business_id)
          OR (
            (
              public.has_module_permission(business_id, 'due_collection', 'view')
              OR public.has_module_permission(business_id, 'pos_new_sale', 'view')
              OR public.has_module_permission(business_id, 'sales_history', 'view')
              OR public.has_module_permission(business_id, 'customer_management', 'view')
            )
            AND EXISTS (
              SELECT 1
              FROM public.installment_agreements ia
              WHERE ia.id = agreement_id
                AND ia.business_id = business_id
                AND public.is_caller_authorized_for_branch(business_id, ia.branch_id)
            )
          )
        )
      );
  ELSE
    CREATE POLICY "installment_payments_strict_read_guard"
      ON public.installment_payments
      AS RESTRICTIVE
      FOR SELECT
      TO authenticated
      USING (
        public.is_active_staff_member(business_id)
        AND (
          public.is_business_owner_or_admin(business_id)
          OR (
            (
              public.has_module_permission(business_id, 'due_collection', 'view')
              OR public.has_module_permission(business_id, 'pos_new_sale', 'view')
              OR public.has_module_permission(business_id, 'sales_history', 'view')
              OR public.has_module_permission(business_id, 'customer_management', 'view')
            )
            AND EXISTS (
              SELECT 1
              FROM public.installment_agreements ia
              WHERE ia.id = agreement_id
                AND ia.business_id = business_id
                AND public.is_caller_authorized_for_branch(business_id, ia.branch_id)
            )
          )
        )
      );
  END IF;

  -- 4F. Seal installment_payments against direct client INSERT / UPDATE / DELETE
  --     (All collections and reversals execute atomically through SECURITY DEFINER RPCs)
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'installment_payments'
      AND policyname = 'installment_payments_no_direct_insert'
  ) THEN
    ALTER POLICY "installment_payments_no_direct_insert"
      ON public.installment_payments
      TO authenticated
      WITH CHECK (FALSE);
  ELSE
    CREATE POLICY "installment_payments_no_direct_insert"
      ON public.installment_payments
      AS RESTRICTIVE
      FOR INSERT
      TO authenticated
      WITH CHECK (FALSE);
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'installment_payments'
      AND policyname = 'installment_payments_no_direct_update'
  ) THEN
    ALTER POLICY "installment_payments_no_direct_update"
      ON public.installment_payments
      TO authenticated
      USING (FALSE)
      WITH CHECK (FALSE);
  ELSE
    CREATE POLICY "installment_payments_no_direct_update"
      ON public.installment_payments
      AS RESTRICTIVE
      FOR UPDATE
      TO authenticated
      USING (FALSE)
      WITH CHECK (FALSE);
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'installment_payments'
      AND policyname = 'installment_payments_no_direct_delete'
  ) THEN
    ALTER POLICY "installment_payments_no_direct_delete"
      ON public.installment_payments
      TO authenticated
      USING (FALSE);
  ELSE
    CREATE POLICY "installment_payments_no_direct_delete"
      ON public.installment_payments
      AS RESTRICTIVE
      FOR DELETE
      TO authenticated
      USING (FALSE);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 5. Hardened Atomic Payment Collection RPC
--    - Enforces active staff, operational business, module permission & branch RBAC
--    - Concurrency-safe client_tx_id idempotency (advisory lock + unique_violation)
--    - Cross-branch validation + unambiguous 1:1 sale reconciliation
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.collect_installment_payment(
  p_business_id UUID,
  p_agreement_id UUID,
  p_payment_date DATE,
  p_amount NUMERIC,
  p_payment_method TEXT,
  p_account_id UUID,
  p_receipt_number TEXT,
  p_collected_by TEXT,
  p_remarks TEXT DEFAULT NULL,
  p_client_tx_id TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_client_tx_id TEXT := NULLIF(BTRIM(COALESCE(p_client_tx_id, '')), '');
  v_amount NUMERIC(14, 2);
  v_agreement public.installment_agreements%ROWTYPE;
  v_existing public.installment_payments%ROWTYPE;
  v_customer public.customers%ROWTYPE;
  v_account public.accounts%ROWTYPE;
  v_sale public.sales%ROWTYPE;
  v_has_sale BOOLEAN := FALSE;
  v_effective_branch_id UUID;
  v_active_agr_count INTEGER := 0;
  v_payment_id UUID;
  v_new_installments_paid NUMERIC(14, 2);
  v_new_remaining_due NUMERIC(14, 2);
  v_new_total_paid NUMERIC(14, 2);
  v_new_cust_due NUMERIC(14, 2);
  v_new_acc_balance NUMERIC(14, 2);
  v_sale_due NUMERIC(14, 2);
  v_sale_paid NUMERIC(14, 2);
  v_status TEXT;
BEGIN
  IF p_business_id IS NULL THEN
    RAISE EXCEPTION 'Missing business_id';
  END IF;

  IF v_jwt_role <> 'service_role' THEN
    IF auth.uid() IS NULL THEN
      RAISE EXCEPTION 'Authentication required';
    END IF;

    IF to_regprocedure('public.is_active_staff_member(uuid)') IS NOT NULL THEN
      IF NOT public.is_active_staff_member(p_business_id) THEN
        RAISE EXCEPTION 'Unauthorized business access';
      END IF;
    ELSIF NOT public.is_business_member(p_business_id) THEN
      RAISE EXCEPTION 'Unauthorized business access';
    END IF;

    IF to_regprocedure('public.is_business_operational(uuid)') IS NOT NULL THEN
      IF NOT public.is_business_operational(p_business_id) THEN
        RAISE EXCEPTION 'Business workspace is currently suspended or expired';
      END IF;
    END IF;

    IF NOT (
      public.is_business_owner_or_admin(p_business_id)
      OR public.has_module_permission(p_business_id, 'due_collection', 'create')
      OR public.has_module_permission(p_business_id, 'due_collection', 'edit')
      OR public.has_module_permission(p_business_id, 'customer_management', 'edit')
    ) THEN
      RAISE EXCEPTION 'Permission denied: you are not authorized to collect installment payments';
    END IF;
  END IF;

  v_amount := ROUND(COALESCE(p_amount, 0)::numeric, 2);
  IF v_amount <= 0 THEN
    RAISE EXCEPTION 'Payment amount must be greater than zero';
  END IF;

  -- Concurrency-safe idempotency serialization on normalized client_tx_id
  IF v_client_tx_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext(p_business_id::TEXT), hashtext(v_client_tx_id));

    SELECT * INTO v_existing
    FROM public.installment_payments
    WHERE business_id = p_business_id
      AND NULLIF(BTRIM(client_tx_id), '') = v_client_tx_id
    LIMIT 1;
    IF FOUND THEN
      RETURN jsonb_build_object('payment_id', v_existing.id, 'idempotent_hit', true);
    END IF;
  END IF;

  SELECT * INTO v_agreement
  FROM public.installment_agreements
  WHERE id = p_agreement_id AND business_id = p_business_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Installment agreement not found';
  END IF;

  IF COALESCE(v_agreement.is_cancelled, FALSE) THEN
    RAISE EXCEPTION 'Cannot collect payment on a cancelled installment agreement';
  END IF;

  -- Inspect linked sale for cancellation, cross-branch ownership & fallback branch resolution
  IF v_agreement.sale_id IS NOT NULL THEN
    SELECT * INTO v_sale
    FROM public.sales
    WHERE id = v_agreement.sale_id AND business_id = p_business_id
    FOR UPDATE;

    IF FOUND THEN
      v_has_sale := TRUE;
      IF COALESCE(v_sale.is_deleted, FALSE) OR v_sale.status IN ('returned', 'voided', 'cancelled') THEN
        RAISE EXCEPTION 'Cannot collect installment payment for a % sale', CASE WHEN COALESCE(v_sale.is_deleted, FALSE) THEN 'deleted' ELSE v_sale.status END;
      END IF;

      IF v_agreement.branch_id IS NOT NULL AND v_sale.branch_id IS NOT NULL AND v_agreement.branch_id <> v_sale.branch_id THEN
        RAISE EXCEPTION 'Cross-branch integrity mismatch between installment agreement and linked sale';
      END IF;
    END IF;
  END IF;

  v_effective_branch_id := COALESCE(v_agreement.branch_id, CASE WHEN v_has_sale THEN v_sale.branch_id ELSE NULL END);

  IF v_effective_branch_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.branches b
    WHERE b.id = v_effective_branch_id
      AND b.business_id = p_business_id
  ) THEN
    RAISE EXCEPTION 'Installment branch does not belong to active business';
  END IF;

  IF v_jwt_role <> 'service_role'
     AND to_regprocedure('public.is_caller_authorized_for_branch(uuid,uuid)') IS NOT NULL THEN
    -- Enforced unconditionally even when v_effective_branch_id IS NULL:
    -- Owners/Super Admins pass; branch-restricted staff fail on NULL or foreign branch.
    IF NOT public.is_caller_authorized_for_branch(p_business_id, v_effective_branch_id) THEN
      RAISE EXCEPTION 'Access denied: you are not authorized for this branch';
    END IF;
  END IF;

  IF v_amount > ROUND((COALESCE(v_agreement.remaining_due, 0) + 0.01)::numeric, 2) THEN
    RAISE EXCEPTION 'Payment amount exceeds remaining installment due';
  END IF;

  SELECT * INTO v_customer
  FROM public.customers
  WHERE id = v_agreement.customer_id AND business_id = p_business_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Customer record not found';
  END IF;

  SELECT * INTO v_account
  FROM public.accounts
  WHERE id = p_account_id AND business_id = p_business_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Deposit account not found';
  END IF;

  BEGIN
    INSERT INTO public.installment_payments (
      business_id, agreement_id, agreement_code, customer_id, customer_name,
      payment_date, amount, payment_method, account_id, account_name,
      receipt_number, collected_by, remarks, client_tx_id, status
    ) VALUES (
      p_business_id, v_agreement.id, v_agreement.agreement_code, v_agreement.customer_id, v_agreement.customer_name,
      COALESCE(p_payment_date, CURRENT_DATE), v_amount, p_payment_method, v_account.id, v_account.name,
      p_receipt_number, p_collected_by, p_remarks, v_client_tx_id, 'posted'
    )
    RETURNING id INTO v_payment_id;
  EXCEPTION
    WHEN unique_violation THEN
      IF v_client_tx_id IS NOT NULL THEN
        SELECT * INTO v_existing
        FROM public.installment_payments
        WHERE business_id = p_business_id
          AND NULLIF(BTRIM(client_tx_id), '') = v_client_tx_id
        LIMIT 1;
        IF FOUND THEN
          RETURN jsonb_build_object('payment_id', v_existing.id, 'idempotent_hit', true);
        END IF;
      END IF;
      RAISE;
  END;

  SELECT COALESCE(SUM(amount), 0) INTO v_new_installments_paid
  FROM public.installment_payments
  WHERE agreement_id = v_agreement.id AND business_id = p_business_id AND status = 'posted';

  v_new_remaining_due := GREATEST(0, ROUND((v_agreement.installment_balance - v_new_installments_paid)::numeric, 2));
  v_new_total_paid := ROUND((v_agreement.down_payment + v_new_installments_paid)::numeric, 2);
  v_status := CASE
    WHEN v_new_remaining_due <= 0.009 THEN 'paid'
    WHEN v_new_total_paid > 0.009 THEN 'partial'
    ELSE 'unpaid'
  END;

  UPDATE public.installment_agreements
  SET
    branch_id = COALESCE(branch_id, v_effective_branch_id),
    installments_paid = v_new_installments_paid,
    total_paid_amount = v_new_total_paid,
    remaining_due = v_new_remaining_due,
    last_payment_date = GREATEST(COALESCE(last_payment_date, p_payment_date), p_payment_date),
    status = v_status,
    updated_at = NOW()
  WHERE id = v_agreement.id;

  -- Sync linked sale due/paid/status ONLY if exactly 1 active agreement references this sale
  IF v_has_sale AND NOT COALESCE(v_sale.is_deleted, FALSE) AND v_sale.status NOT IN ('returned', 'voided', 'cancelled') THEN
    SELECT COUNT(*)
      INTO v_active_agr_count
    FROM public.installment_agreements ia_cnt
    WHERE ia_cnt.business_id = p_business_id
      AND ia_cnt.sale_id = v_sale.id
      AND COALESCE(ia_cnt.is_cancelled, FALSE) = FALSE;

    IF v_active_agr_count = 1 THEN
      v_sale_due := GREATEST(0, LEAST(COALESCE(v_sale.total, 0), v_new_remaining_due));
      v_sale_paid := GREATEST(0, LEAST(COALESCE(v_sale.total, 0), ROUND((COALESCE(v_sale.total, 0) - v_sale_due)::numeric, 2)));
      UPDATE public.sales
      SET
        due = v_sale_due,
        paid = v_sale_paid,
        status = CASE
          WHEN v_sale_due <= 0.009 THEN 'paid'
          WHEN v_sale_paid > 0.009 THEN 'partial'
          ELSE 'due'
        END,
        updated_at = NOW()
      WHERE id = v_sale.id;
    ELSIF v_active_agr_count > 1 THEN
      INSERT INTO public.installment_reconciliation_anomalies (
        business_id, branch_id, anomaly_type, entity_type, entity_key, details
      ) VALUES (
        p_business_id,
        v_effective_branch_id,
        'MULTIPLE_ACTIVE_AGREEMENTS_FOR_SALE',
        'sale',
        v_sale.id::TEXT,
        jsonb_build_object(
          'sale_id', v_sale.id,
          'active_agreement_count', v_active_agr_count,
          'trigger_rpc', 'collect_installment_payment'
        )
      )
      ON CONFLICT (business_id, anomaly_type, entity_key) DO NOTHING;
    END IF;
  END IF;

  -- Update customer receivable & ledger
  v_new_cust_due := GREATEST(0, ROUND((COALESCE(v_customer.current_due, 0) - v_amount)::numeric, 2));
  UPDATE public.customers
  SET
    current_due = v_new_cust_due,
    total_paid = COALESCE(total_paid, 0) + v_amount,
    updated_at = NOW()
  WHERE id = v_customer.id;

  INSERT INTO public.customer_transactions (
    business_id, customer_id, customer_name, transaction_type, amount,
    balance_after, payment_method, reference_id, note
  ) VALUES (
    p_business_id, v_customer.id, v_customer.name, 'due_collection', v_amount,
    v_new_cust_due, p_payment_method, p_receipt_number,
    CONCAT('Installment payment (', v_agreement.agreement_code, ')', CASE WHEN p_remarks IS NOT NULL AND LENGTH(p_remarks) > 0 THEN CONCAT(': ', p_remarks) ELSE '' END)
  );

  -- Update deposit account & ledger (receivable conversion only, zero sales revenue inflation)
  v_new_acc_balance := COALESCE(v_account.balance, 0) + v_amount;
  UPDATE public.accounts
  SET balance = v_new_acc_balance, updated_at = NOW()
  WHERE id = v_account.id;

  INSERT INTO public.account_transactions (
    business_id, account_id, account_name, transaction_type, amount,
    balance_after, reference_id, note
  ) VALUES (
    p_business_id, v_account.id, v_account.name, 'customer_payment', v_amount,
    v_new_acc_balance, p_receipt_number,
    CONCAT('Installment collected from ', v_customer.name, ' (', v_agreement.agreement_code, ')')
  );

  RETURN jsonb_build_object(
    'payment_id', v_payment_id,
    'idempotent_hit', false,
    'remaining_due', v_new_remaining_due
  );
END;
$$;

REVOKE ALL ON FUNCTION public.collect_installment_payment(UUID, UUID, DATE, NUMERIC, TEXT, UUID, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.collect_installment_payment(UUID, UUID, DATE, NUMERIC, TEXT, UUID, TEXT, TEXT, TEXT, TEXT) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 6. Hardened Atomic Payment Reversal RPC
--    - Enforces active staff, operational business, module permission & branch RBAC
--    - Verifies agreement FOUND, blocks double reversal, keeps 1:1 sale in sync
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.reverse_installment_payment(
  p_business_id UUID,
  p_payment_id UUID,
  p_reversed_by TEXT,
  p_reason TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_payment public.installment_payments%ROWTYPE;
  v_agreement public.installment_agreements%ROWTYPE;
  v_customer public.customers%ROWTYPE;
  v_account public.accounts%ROWTYPE;
  v_sale public.sales%ROWTYPE;
  v_has_sale BOOLEAN := FALSE;
  v_effective_branch_id UUID;
  v_active_agr_count INTEGER := 0;
  v_new_installments_paid NUMERIC(14, 2);
  v_new_remaining_due NUMERIC(14, 2);
  v_new_total_paid NUMERIC(14, 2);
  v_new_cust_due NUMERIC(14, 2);
  v_new_acc_balance NUMERIC(14, 2);
  v_sale_due NUMERIC(14, 2);
  v_sale_paid NUMERIC(14, 2);
  v_last_date DATE;
  v_status TEXT;
BEGIN
  IF p_business_id IS NULL THEN
    RAISE EXCEPTION 'Missing business_id';
  END IF;

  IF v_jwt_role <> 'service_role' THEN
    IF auth.uid() IS NULL THEN
      RAISE EXCEPTION 'Authentication required';
    END IF;

    IF to_regprocedure('public.is_active_staff_member(uuid)') IS NOT NULL THEN
      IF NOT public.is_active_staff_member(p_business_id) THEN
        RAISE EXCEPTION 'Unauthorized business access';
      END IF;
    ELSIF NOT public.is_business_member(p_business_id) THEN
      RAISE EXCEPTION 'Unauthorized business access';
    END IF;

    IF to_regprocedure('public.is_business_operational(uuid)') IS NOT NULL THEN
      IF NOT public.is_business_operational(p_business_id) THEN
        RAISE EXCEPTION 'Business workspace is currently suspended or expired';
      END IF;
    END IF;

    IF NOT (
      public.is_business_owner_or_admin(p_business_id)
      OR public.has_module_permission(p_business_id, 'due_collection', 'delete')
      OR public.has_module_permission(p_business_id, 'due_collection', 'edit')
      OR public.has_module_permission(p_business_id, 'sales_history', 'edit')
    ) THEN
      RAISE EXCEPTION 'Permission denied: you are not authorized to reverse installment payments';
    END IF;
  END IF;

  SELECT * INTO v_payment
  FROM public.installment_payments
  WHERE id = p_payment_id AND business_id = p_business_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Installment payment record not found';
  END IF;

  IF v_payment.status = 'reversed' THEN
    RETURN jsonb_build_object('already_reversed', true);
  END IF;

  SELECT * INTO v_agreement
  FROM public.installment_agreements
  WHERE id = v_payment.agreement_id AND business_id = p_business_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Installment agreement not found';
  END IF;

  IF v_agreement.sale_id IS NOT NULL THEN
    SELECT * INTO v_sale
    FROM public.sales
    WHERE id = v_agreement.sale_id AND business_id = p_business_id
    FOR UPDATE;
    IF FOUND THEN
      v_has_sale := TRUE;
      IF v_agreement.branch_id IS NOT NULL AND v_sale.branch_id IS NOT NULL AND v_agreement.branch_id <> v_sale.branch_id THEN
        RAISE EXCEPTION 'Cross-branch integrity mismatch between installment agreement and linked sale';
      END IF;
    END IF;
  END IF;

  v_effective_branch_id := COALESCE(v_agreement.branch_id, CASE WHEN v_has_sale THEN v_sale.branch_id ELSE NULL END);

  IF v_jwt_role <> 'service_role'
     AND to_regprocedure('public.is_caller_authorized_for_branch(uuid,uuid)') IS NOT NULL THEN
    IF NOT public.is_caller_authorized_for_branch(p_business_id, v_effective_branch_id) THEN
      RAISE EXCEPTION 'Access denied: you are not authorized for this branch';
    END IF;
  END IF;

  UPDATE public.installment_payments
  SET
    status = 'reversed',
    reversed_at = NOW(),
    reversed_by = COALESCE(NULLIF(BTRIM(p_reversed_by), ''), 'Admin'),
    reversal_reason = COALESCE(NULLIF(BTRIM(p_reason), ''), 'Payment correction/reversal')
  WHERE id = v_payment.id;

  SELECT COALESCE(SUM(amount), 0), MAX(payment_date)
  INTO v_new_installments_paid, v_last_date
  FROM public.installment_payments
  WHERE agreement_id = v_agreement.id AND business_id = p_business_id AND status = 'posted';

  v_new_remaining_due := GREATEST(0, ROUND((v_agreement.installment_balance - v_new_installments_paid)::numeric, 2));
  v_new_total_paid := ROUND((v_agreement.down_payment + v_new_installments_paid)::numeric, 2);
  v_status := CASE
    WHEN v_new_remaining_due <= 0.009 THEN 'paid'
    WHEN v_new_total_paid > 0.009 THEN 'partial'
    ELSE 'unpaid'
  END;

  UPDATE public.installment_agreements
  SET
    branch_id = COALESCE(branch_id, v_effective_branch_id),
    installments_paid = v_new_installments_paid,
    total_paid_amount = v_new_total_paid,
    remaining_due = v_new_remaining_due,
    last_payment_date = v_last_date,
    status = v_status,
    updated_at = NOW()
  WHERE id = v_agreement.id;

  -- Sync linked sale due/paid/status ONLY if 1:1 unambiguous active agreement
  IF v_has_sale AND NOT COALESCE(v_sale.is_deleted, FALSE) AND v_sale.status NOT IN ('returned', 'voided', 'cancelled') THEN
    SELECT COUNT(*)
      INTO v_active_agr_count
    FROM public.installment_agreements ia_cnt
    WHERE ia_cnt.business_id = p_business_id
      AND ia_cnt.sale_id = v_sale.id
      AND COALESCE(ia_cnt.is_cancelled, FALSE) = FALSE;

    IF v_active_agr_count = 1 THEN
      v_sale_due := GREATEST(0, LEAST(COALESCE(v_sale.total, 0), v_new_remaining_due));
      v_sale_paid := GREATEST(0, LEAST(COALESCE(v_sale.total, 0), ROUND((COALESCE(v_sale.total, 0) - v_sale_due)::numeric, 2)));
      UPDATE public.sales
      SET
        due = v_sale_due,
        paid = v_sale_paid,
        status = CASE
          WHEN v_sale_due <= 0.009 THEN 'paid'
          WHEN v_sale_paid > 0.009 THEN 'partial'
          ELSE 'due'
        END,
        updated_at = NOW()
      WHERE id = v_sale.id;
    ELSIF v_active_agr_count > 1 THEN
      INSERT INTO public.installment_reconciliation_anomalies (
        business_id, branch_id, anomaly_type, entity_type, entity_key, details
      ) VALUES (
        p_business_id,
        v_effective_branch_id,
        'MULTIPLE_ACTIVE_AGREEMENTS_FOR_SALE',
        'sale',
        v_sale.id::TEXT,
        jsonb_build_object(
          'sale_id', v_sale.id,
          'active_agreement_count', v_active_agr_count,
          'trigger_rpc', 'reverse_installment_payment'
        )
      )
      ON CONFLICT (business_id, anomaly_type, entity_key) DO NOTHING;
    END IF;
  END IF;

  -- Restore customer due balance via reversing ledger entry
  SELECT * INTO v_customer
  FROM public.customers
  WHERE id = v_payment.customer_id AND business_id = p_business_id
  FOR UPDATE;

  IF FOUND THEN
    v_new_cust_due := ROUND((COALESCE(v_customer.current_due, 0) + v_payment.amount)::numeric, 2);
    UPDATE public.customers
    SET
      current_due = v_new_cust_due,
      total_paid = GREATEST(0, COALESCE(total_paid, 0) - v_payment.amount),
      updated_at = NOW()
    WHERE id = v_customer.id;

    INSERT INTO public.customer_transactions (
      business_id, customer_id, customer_name, transaction_type, amount,
      balance_after, payment_method, reference_id, note
    ) VALUES (
      p_business_id, v_customer.id, v_customer.name, 'sale_due', v_payment.amount,
      v_new_cust_due, v_payment.payment_method, v_payment.receipt_number,
      CONCAT('REVERSAL of ', v_payment.receipt_number, ' (', v_agreement.agreement_code, '): ', COALESCE(p_reason, 'Correction'))
    );
  END IF;

  -- Restore account balance via reversing adjustment entry
  IF v_payment.account_id IS NOT NULL THEN
    SELECT * INTO v_account
    FROM public.accounts
    WHERE id = v_payment.account_id AND business_id = p_business_id
    FOR UPDATE;

    IF FOUND THEN
      v_new_acc_balance := COALESCE(v_account.balance, 0) - v_payment.amount;
      UPDATE public.accounts
      SET balance = v_new_acc_balance, updated_at = NOW()
      WHERE id = v_account.id;

      INSERT INTO public.account_transactions (
        business_id, account_id, account_name, transaction_type, amount,
        balance_after, reference_id, note
      ) VALUES (
        p_business_id, v_account.id, v_account.name, 'adjustment', -v_payment.amount,
        v_new_acc_balance, v_payment.receipt_number,
        CONCAT('REVERSAL of installment receipt ', v_payment.receipt_number, ' (', v_agreement.agreement_code, ')')
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'already_reversed', false,
    'remaining_due', v_new_remaining_due
  );
END;
$$;

REVOKE ALL ON FUNCTION public.reverse_installment_payment(UUID, UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.reverse_installment_payment(UUID, UUID, TEXT, TEXT) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 7. Non-Destructive Hardened refund_or_void_sale_transaction
--    - Enforces branch authorization on target sale
--    - Soft-reverses combo_offer_usage (is_reversed = TRUE) with zero row removal
--    - Safely soft-cancels linked installment_agreements without guessing ambiguous invoices
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.refund_or_void_sale_transaction(
  p_business_id UUID,
  p_sale_id UUID,
  p_status TEXT,
  p_reason TEXT DEFAULT 'Full Refund'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_sale RECORD;
  v_item RECORD;
  v_usage RECORD;
  v_prod_stock NUMERIC(14,2);
  v_acc_id UUID;
  v_acc_bal NUMERIC(14,2);
  v_acc_name TEXT;
  v_cust RECORD;
BEGIN
  PERFORM public.assert_caller_business_permission(p_business_id, 'sales_history', 'edit', TRUE);

  IF p_status NOT IN ('returned', 'voided') THEN
    RAISE EXCEPTION 'Invalid refund/void status: %', p_status;
  END IF;

  SELECT * INTO v_sale
  FROM public.sales
  WHERE id = p_sale_id AND business_id = p_business_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sale invoice not found';
  END IF;

  IF v_jwt_role <> 'service_role'
     AND to_regprocedure('public.is_caller_authorized_for_branch(uuid,uuid)') IS NOT NULL THEN
    IF NOT public.is_caller_authorized_for_branch(p_business_id, v_sale.branch_id) THEN
      RAISE EXCEPTION 'Access denied: you are not authorized for this branch';
    END IF;
  END IF;

  IF COALESCE(v_sale.is_deleted, FALSE) THEN
    RAISE EXCEPTION 'Sale % is already deleted', v_sale.invoice_number;
  END IF;

  IF v_sale.status IN ('returned', 'voided') THEN
    RAISE EXCEPTION 'Sale % is already %', v_sale.invoice_number, v_sale.status;
  END IF;

  FOR v_item IN SELECT * FROM public.sale_items WHERE sale_id = p_sale_id
  LOOP
    IF v_item.product_id IS NOT NULL THEN
      SELECT current_stock INTO v_prod_stock
      FROM public.products WHERE id = v_item.product_id AND business_id = p_business_id FOR UPDATE;
      IF FOUND THEN
        UPDATE public.products
        SET current_stock = COALESCE(v_prod_stock, 0) + v_item.quantity, updated_at = NOW()
        WHERE id = v_item.product_id;

        IF v_item.variant_id IS NOT NULL THEN
          UPDATE public.product_variants
          SET stock = COALESCE(stock, 0) + v_item.quantity, updated_at = NOW()
          WHERE id = v_item.variant_id AND product_id = v_item.product_id;
        END IF;

        INSERT INTO public.stock_movements (
          business_id, branch_id, product_id, product_name,
          movement_type, quantity, previous_stock, new_stock, reference, note
        ) VALUES (
          p_business_id, v_sale.branch_id, v_item.product_id, v_item.product_name,
          'sale_return', v_item.quantity, v_prod_stock, COALESCE(v_prod_stock, 0) + v_item.quantity,
          v_sale.invoice_number, UPPER(p_status) || ': ' || COALESCE(p_reason, 'Refund')
        );
      END IF;
    END IF;
  END LOOP;

  -- Reverse active combo offer usage counts non-destructively (mark is_reversed = TRUE)
  FOR v_usage IN
    SELECT offer_id, SUM(GREATEST(1, COALESCE(combo_quantity, 1))) AS qty_sum
    FROM public.combo_offer_usage
    WHERE business_id = p_business_id
      AND sale_id::TEXT = p_sale_id::TEXT
      AND COALESCE(is_reversed, FALSE) = FALSE
    GROUP BY offer_id
  LOOP
    UPDATE public.combo_offers
    SET usage_count = GREATEST(0, COALESCE(usage_count, 0) - v_usage.qty_sum),
        status = CASE
          WHEN status = 'expired' AND max_usage_limit IS NOT NULL AND GREATEST(0, COALESCE(usage_count, 0) - v_usage.qty_sum) < max_usage_limit THEN 'active'
          ELSE status
        END,
        updated_at = NOW()
    WHERE id = v_usage.offer_id AND business_id = p_business_id;
  END LOOP;

  UPDATE public.combo_offer_usage
  SET
    is_reversed = TRUE,
    reversed_at = COALESCE(reversed_at, NOW()),
    reversal_reason = COALESCE(reversal_reason, UPPER(p_status) || ': ' || COALESCE(p_reason, 'Refund'))
  WHERE business_id = p_business_id
    AND sale_id::TEXT = p_sale_id::TEXT
    AND COALESCE(is_reversed, FALSE) = FALSE;

  IF v_sale.customer_id IS NOT NULL AND COALESCE(v_sale.due, 0) > 0 THEN
    SELECT * INTO v_cust FROM public.customers WHERE id = v_sale.customer_id AND business_id = p_business_id FOR UPDATE;
    IF FOUND THEN
      UPDATE public.customers
      SET current_due = GREATEST(0, COALESCE(current_due, 0) - v_sale.due), updated_at = NOW()
      WHERE id = v_sale.customer_id;

      INSERT INTO public.customer_transactions (
        business_id, customer_id, customer_name, transaction_type,
        amount, balance_after, payment_method, reference_id, note
      ) VALUES (
        p_business_id, v_sale.customer_id, v_cust.name, 'return_adjustment',
        v_sale.due, GREATEST(0, COALESCE(v_cust.current_due, 0) - v_sale.due),
        v_sale.payment_method, v_sale.invoice_number,
        'Due reversed on ' || p_status || ' (' || v_sale.invoice_number || ')'
      );
    END IF;
  END IF;

  IF COALESCE(v_sale.paid, 0) > 0 THEN
    v_acc_id := public.resolve_business_account(p_business_id, NULL, v_sale.payment_method);
    IF v_acc_id IS NOT NULL THEN
      SELECT balance, name INTO v_acc_bal, v_acc_name
      FROM public.accounts WHERE id = v_acc_id AND business_id = p_business_id FOR UPDATE;
      IF FOUND THEN
        UPDATE public.accounts
        SET balance = COALESCE(v_acc_bal, 0) - v_sale.paid, updated_at = NOW()
        WHERE id = v_acc_id;

        INSERT INTO public.account_transactions (
          business_id, account_id, account_name, transaction_type,
          amount, balance_after, reference_id, note
        ) VALUES (
          p_business_id, v_acc_id, v_acc_name, 'refund',
          -v_sale.paid, COALESCE(v_acc_bal, 0) - v_sale.paid, v_sale.invoice_number,
          'Refund for ' || v_sale.invoice_number || ': ' || COALESCE(p_reason, '')
        );
      END IF;
    END IF;
  END IF;

  UPDATE public.sales
  SET status = p_status,
      refunded_amount = v_sale.paid,
      refund_reason = COALESCE(p_reason, 'Refund'),
      refunded_at = NOW(),
      notes = COALESCE(p_reason, notes),
      updated_at = NOW()
  WHERE id = p_sale_id;

  -- Soft-cancel linked installment agreement(s) safely (by exact sale_id or unambiguous invoice_number)
  UPDATE public.installment_agreements ia
  SET is_cancelled = TRUE,
      cancelled_at = COALESCE(ia.cancelled_at, NOW()),
      cancel_reason = COALESCE(ia.cancel_reason, 'Sale ' || p_status || ': ' || COALESCE(p_reason, 'Refund')),
      updated_at = NOW()
  WHERE ia.business_id = p_business_id
    AND COALESCE(ia.is_cancelled, FALSE) = FALSE
    AND (
      ia.sale_id = p_sale_id
      OR (
        ia.sale_id IS NULL
        AND NULLIF(BTRIM(v_sale.invoice_number), '') IS NOT NULL
        AND LOWER(BTRIM(ia.invoice_number)) = LOWER(BTRIM(v_sale.invoice_number))
        AND (ia.branch_id IS NULL OR v_sale.branch_id IS NULL OR ia.branch_id = v_sale.branch_id)
        AND NOT EXISTS (
          SELECT 1
          FROM public.sales s_other
          WHERE s_other.business_id = p_business_id
            AND s_other.id <> p_sale_id
            AND COALESCE(s_other.is_deleted, FALSE) = FALSE
            AND s_other.status NOT IN ('returned', 'voided', 'cancelled')
            AND LOWER(BTRIM(s_other.invoice_number)) = LOWER(BTRIM(v_sale.invoice_number))
        )
      )
    );

  RETURN jsonb_build_object('success', TRUE, 'sale_id', p_sale_id, 'status', p_status);
END;
$$;

REVOKE ALL ON FUNCTION public.refund_or_void_sale_transaction(UUID, UUID, TEXT, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.refund_or_void_sale_transaction(UUID, UUID, TEXT, TEXT) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 8. Non-Destructive Hardened delete_sale_transaction (Zero Physical Row Removal)
--    - Enforces branch authorization on target sale
--    - Idempotent double-reversal protection via sales.is_deleted
--    - Preserves full audit trail across sales, combo_offer_usage,
--      customer_transactions, account_transactions, stock_movements & installments
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.delete_sale_transaction(
  p_business_id UUID,
  p_sale_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_sale RECORD;
  v_item RECORD;
  v_usage RECORD;
  v_prod_stock NUMERIC(14,2);
  v_acc_id UUID;
  v_acc_bal NUMERIC(14,2);
  v_acc_name TEXT;
  v_cust RECORD;
  v_new_cust_due NUMERIC(14,2);
BEGIN
  PERFORM public.assert_caller_business_permission(p_business_id, 'sales_history', 'delete', TRUE);

  SELECT * INTO v_sale
  FROM public.sales
  WHERE id = p_sale_id AND business_id = p_business_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sale invoice not found';
  END IF;

  IF v_jwt_role <> 'service_role'
     AND to_regprocedure('public.is_caller_authorized_for_branch(uuid,uuid)') IS NOT NULL THEN
    IF NOT public.is_caller_authorized_for_branch(p_business_id, v_sale.branch_id) THEN
      RAISE EXCEPTION 'Access denied: you are not authorized for this branch';
    END IF;
  END IF;

  IF COALESCE(v_sale.is_deleted, FALSE) THEN
    RETURN jsonb_build_object('success', TRUE, 'already_deleted', TRUE);
  END IF;

  IF v_sale.status NOT IN ('returned', 'voided') THEN
    FOR v_item IN SELECT * FROM public.sale_items WHERE sale_id = p_sale_id
    LOOP
      IF v_item.product_id IS NOT NULL THEN
        SELECT current_stock INTO v_prod_stock
        FROM public.products
        WHERE id = v_item.product_id AND business_id = p_business_id
        FOR UPDATE;

        IF FOUND THEN
          UPDATE public.products
          SET current_stock = COALESCE(v_prod_stock, 0) + v_item.quantity, updated_at = NOW()
          WHERE id = v_item.product_id;

          IF v_item.variant_id IS NOT NULL THEN
            UPDATE public.product_variants
            SET stock = COALESCE(stock, 0) + v_item.quantity, updated_at = NOW()
            WHERE id = v_item.variant_id AND product_id = v_item.product_id;
          END IF;

          INSERT INTO public.stock_movements (
            business_id, branch_id, product_id, product_name,
            movement_type, quantity, previous_stock, new_stock, reference, note
          ) VALUES (
            p_business_id, v_sale.branch_id, v_item.product_id, v_item.product_name,
            'adjustment', v_item.quantity, v_prod_stock, COALESCE(v_prod_stock, 0) + v_item.quantity,
            v_sale.invoice_number, 'Stock restored after soft-deleting sale ' || v_sale.invoice_number
          );
        END IF;
      END IF;
    END LOOP;

    -- Non-destructive reversal of combo_offer_usage counts
    FOR v_usage IN
      SELECT offer_id, SUM(GREATEST(1, COALESCE(combo_quantity, 1))) AS qty_sum
      FROM public.combo_offer_usage
      WHERE business_id = p_business_id
        AND sale_id::TEXT = p_sale_id::TEXT
        AND COALESCE(is_reversed, FALSE) = FALSE
      GROUP BY offer_id
    LOOP
      UPDATE public.combo_offers
      SET usage_count = GREATEST(0, COALESCE(usage_count, 0) - v_usage.qty_sum),
          status = CASE
            WHEN status = 'expired' AND max_usage_limit IS NOT NULL AND GREATEST(0, COALESCE(usage_count, 0) - v_usage.qty_sum) < max_usage_limit THEN 'active'
            ELSE status
          END,
          updated_at = NOW()
      WHERE id = v_usage.offer_id AND business_id = p_business_id;
    END LOOP;

    UPDATE public.combo_offer_usage
    SET
      is_reversed = TRUE,
      reversed_at = COALESCE(reversed_at, NOW()),
      reversal_reason = COALESCE(reversal_reason, 'Sale soft-deleted (' || v_sale.invoice_number || ')')
    WHERE business_id = p_business_id
      AND sale_id::TEXT = p_sale_id::TEXT
      AND COALESCE(is_reversed, FALSE) = FALSE;

    IF v_sale.customer_id IS NOT NULL THEN
      SELECT * INTO v_cust
      FROM public.customers
      WHERE id = v_sale.customer_id AND business_id = p_business_id
      FOR UPDATE;

      IF FOUND THEN
        v_new_cust_due := GREATEST(0, COALESCE(v_cust.current_due, 0) - COALESCE(v_sale.due, 0));
        UPDATE public.customers
        SET total_purchase = GREATEST(0, COALESCE(total_purchase, 0) - COALESCE(v_sale.total, 0)),
            total_paid = GREATEST(0, COALESCE(total_paid, 0) - COALESCE(v_sale.paid, 0)),
            current_due = v_new_cust_due,
            updated_at = NOW()
        WHERE id = v_sale.customer_id;

        IF COALESCE(v_sale.due, 0) > 0 THEN
          INSERT INTO public.customer_transactions (
            business_id, customer_id, customer_name, transaction_type,
            amount, balance_after, payment_method, reference_id, note
          ) VALUES (
            p_business_id, v_sale.customer_id, v_cust.name, 'return_adjustment',
            v_sale.due, v_new_cust_due, v_sale.payment_method, v_sale.invoice_number,
            'Due reversed after soft-deleting sale (' || v_sale.invoice_number || ')'
          );
        END IF;
      END IF;
    END IF;

    IF COALESCE(v_sale.paid, 0) > 0 THEN
      v_acc_id := public.resolve_business_account(p_business_id, NULL, v_sale.payment_method);
      IF v_acc_id IS NOT NULL THEN
        SELECT balance, name INTO v_acc_bal, v_acc_name
        FROM public.accounts
        WHERE id = v_acc_id AND business_id = p_business_id
        FOR UPDATE;

        IF FOUND THEN
          UPDATE public.accounts
          SET balance = COALESCE(v_acc_bal, 0) - v_sale.paid, updated_at = NOW()
          WHERE id = v_acc_id;

          INSERT INTO public.account_transactions (
            business_id, account_id, account_name, transaction_type,
            amount, balance_after, reference_id, note
          ) VALUES (
            p_business_id, v_acc_id, v_acc_name, 'refund',
            -v_sale.paid, COALESCE(v_acc_bal, 0) - v_sale.paid, v_sale.invoice_number,
            'Refund recorded on soft-deleted sale ' || v_sale.invoice_number
          );
        END IF;
      END IF;
    END IF;
  END IF;

  -- Soft-cancel linked installment agreement(s) safely
  UPDATE public.installment_agreements ia
  SET is_cancelled = TRUE,
      cancelled_at = COALESCE(ia.cancelled_at, NOW()),
      cancel_reason = COALESCE(ia.cancel_reason, 'Linked sale soft-deleted (' || v_sale.invoice_number || ')'),
      updated_at = NOW()
  WHERE ia.business_id = p_business_id
    AND COALESCE(ia.is_cancelled, FALSE) = FALSE
    AND (
      ia.sale_id = p_sale_id
      OR (
        ia.sale_id IS NULL
        AND NULLIF(BTRIM(v_sale.invoice_number), '') IS NOT NULL
        AND LOWER(BTRIM(ia.invoice_number)) = LOWER(BTRIM(v_sale.invoice_number))
        AND (ia.branch_id IS NULL OR v_sale.branch_id IS NULL OR ia.branch_id = v_sale.branch_id)
        AND NOT EXISTS (
          SELECT 1
          FROM public.sales s_other
          WHERE s_other.business_id = p_business_id
            AND s_other.id <> p_sale_id
            AND COALESCE(s_other.is_deleted, FALSE) = FALSE
            AND s_other.status NOT IN ('returned', 'voided', 'cancelled')
            AND LOWER(BTRIM(s_other.invoice_number)) = LOWER(BTRIM(v_sale.invoice_number))
        )
      )
    );

  -- Non-destructive soft-delete preserves sales, sale_items, sale_payments & audit lineage
  UPDATE public.sales
  SET
    is_deleted = TRUE,
    deleted_at = COALESCE(deleted_at, NOW()),
    deleted_by = COALESCE(deleted_by, auth.uid()),
    delete_reason = COALESCE(delete_reason, 'Soft-deleted via delete_sale_transaction'),
    status = CASE WHEN status = 'returned' THEN 'returned' ELSE 'voided' END,
    updated_at = NOW()
  WHERE id = p_sale_id AND business_id = p_business_id;

  RETURN jsonb_build_object('success', TRUE, 'soft_deleted', TRUE);
END;
$$;

REVOKE ALL ON FUNCTION public.delete_sale_transaction(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.delete_sale_transaction(UUID, UUID) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 9. Publish installment tables to supabase_realtime (Additive & Idempotent)
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'installment_agreements'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.installment_agreements;
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'installment_payments'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.installment_payments;
    END IF;
  END IF;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END;
$$;

-- ----------------------------------------------------------------------------
-- 10. Reload PostgREST schema cache
-- ----------------------------------------------------------------------------
NOTIFY pgrst, 'reload schema';
