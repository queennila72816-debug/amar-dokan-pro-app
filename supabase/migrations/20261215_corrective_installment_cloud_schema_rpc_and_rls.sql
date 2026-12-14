-- ============================================================================
-- PROTIVA ERP — CORRECTIVE INSTALLMENT CLOUD SCHEMA, RPC & RLS MIGRATION
-- File: supabase/migrations/20261215_corrective_installment_cloud_schema_rpc_and_rls.sql
--
-- Purpose:
--   Unifies and repairs all installment cloud tables, additive columns,
--   triggers, indexes, RLS policies, SECURITY DEFINER RPC functions,
--   Realtime publications, and PostgREST schema cache in ONE self-contained,
--   strictly additive, idempotent migration.
--
-- Safety Guarantees:
--   1. ZERO destructive SQL: no removal of tables, policies, functions,
--      indexes, triggers, or historical rows; zero truncation.
--   2. Safe whether 20261201, 20261202, 20261212, or 20261214 were previously
--      applied, partially applied, or completely missing.
--   3. Preserves all existing agreements, payment collections, schedules,
--      invoice relationships, customer KYC metadata, business_id & branch_id.
--   4. Multi-tenant & multi-branch isolation enforced via AS RESTRICTIVE RLS
--      and branch-verified SECURITY DEFINER RPCs.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. Schema-Safe Security Helper Safeguards (Created ONLY If Missing)
--    Never overwrites existing hardened helpers from prior migrations.
-- ----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regprocedure('public.is_business_member(uuid)') IS NULL THEN
    EXECUTE $fn$
      CREATE FUNCTION public.is_business_member(p_business_id UUID)
      RETURNS BOOLEAN
      LANGUAGE plpgsql
      STABLE
      SECURITY DEFINER
      SET search_path = public
      AS $body$
      DECLARE
        v_uid UUID := auth.uid();
      BEGIN
        IF v_uid IS NULL OR p_business_id IS NULL THEN
          RETURN FALSE;
        END IF;
        IF to_regprocedure('public.is_active_staff_member(uuid)') IS NOT NULL THEN
          RETURN public.is_active_staff_member(p_business_id);
        END IF;
        RETURN EXISTS (
          SELECT 1
          FROM public.business_users bu
          WHERE bu.business_id = p_business_id
            AND bu.user_id = v_uid
            AND COALESCE(bu.status, 'active') = 'active'
        ) OR EXISTS (
          SELECT 1
          FROM public.employees e
          WHERE e.business_id = p_business_id
            AND e.user_id = v_uid
            AND e.account_status = 'active'
        );
      END;
      $body$;
    $fn$;
    REVOKE ALL ON FUNCTION public.is_business_member(UUID) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.is_business_member(UUID) TO authenticated, service_role;
  END IF;

  IF to_regprocedure('public.is_business_operational(uuid)') IS NULL THEN
    EXECUTE $fn$
      CREATE FUNCTION public.is_business_operational(p_business_id UUID)
      RETURNS BOOLEAN
      LANGUAGE plpgsql
      STABLE
      SECURITY DEFINER
      SET search_path = public
      AS $body$
      DECLARE
        v_biz_json JSONB;
        v_sub_status TEXT;
        v_grace_cutoff TIMESTAMPTZ;
        v_plan_code TEXT;
      BEGIN
        IF p_business_id IS NULL THEN
          RETURN FALSE;
        END IF;

        SELECT to_jsonb(b) INTO v_biz_json
        FROM public.businesses b
        WHERE b.id = p_business_id;

        IF v_biz_json IS NULL THEN
          RETURN FALSE;
        END IF;

        IF COALESCE((v_biz_json->>'is_active')::BOOLEAN, TRUE) = FALSE
           OR COALESCE(v_biz_json->>'status', 'active') = 'suspended' THEN
          RETURN FALSE;
        END IF;

        IF to_regclass('public.business_subscriptions') IS NOT NULL THEN
          EXECUTE $subq$
            SELECT s.status,
                   COALESCE(s.grace_period_ends_at, s.current_period_end + INTERVAL '7 days'),
                   COALESCE(s.plan_code, '')
            FROM public.business_subscriptions s
            WHERE s.business_id = $1
            LIMIT 1
          $subq$
            INTO v_sub_status, v_grace_cutoff, v_plan_code
            USING p_business_id;

          IF v_sub_status IN ('suspended', 'cancelled', 'expired') THEN
            RETURN FALSE;
          END IF;

          IF v_sub_status IN ('active', 'trialing', 'grace_period', 'past_due')
             AND v_grace_cutoff IS NOT NULL
             AND NOW() > v_grace_cutoff
             AND v_plan_code <> 'enterprise' THEN
            RETURN FALSE;
          END IF;
        END IF;

        RETURN TRUE;
      END;
      $body$;
    $fn$;
    REVOKE ALL ON FUNCTION public.is_business_operational(UUID) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.is_business_operational(UUID) TO authenticated, service_role;
  END IF;

  IF to_regprocedure('public.is_caller_authorized_for_branch(uuid,uuid)') IS NULL THEN
    EXECUTE $fn$
      CREATE FUNCTION public.is_caller_authorized_for_branch(
        p_business_id UUID,
        p_branch_id UUID DEFAULT NULL
      )
      RETURNS BOOLEAN
      LANGUAGE plpgsql
      STABLE
      SECURITY DEFINER
      SET search_path = public, extensions
      AS $body$
      DECLARE
        v_uid UUID := auth.uid();
        v_has_sba_rows BOOLEAN := FALSE;
        v_has_sba_branch BOOLEAN := FALSE;
        v_emp_branch_id UUID;
        v_bu_branch_id UUID;
      BEGIN
        IF v_uid IS NULL OR p_business_id IS NULL THEN
          RETURN FALSE;
        END IF;

        IF NOT public.is_active_staff_member(p_business_id) THEN
          RETURN FALSE;
        END IF;

        IF p_branch_id IS NOT NULL AND NOT EXISTS (
          SELECT 1
          FROM public.branches b
          WHERE b.id = p_branch_id
            AND b.business_id = p_business_id
            AND COALESCE((to_jsonb(b)->>'is_active')::BOOLEAN, TRUE) = TRUE
        ) THEN
          RETURN FALSE;
        END IF;

        IF public.is_business_owner_or_admin(p_business_id) THEN
          RETURN TRUE;
        END IF;

        IF p_branch_id IS NULL THEN
          RETURN FALSE;
        END IF;

        IF to_regclass('public.staff_branch_access') IS NOT NULL THEN
          EXECUTE $sba_exists$
            SELECT EXISTS (
              SELECT 1
              FROM public.staff_branch_access sba
              WHERE sba.business_id = $1
                AND sba.user_id = $2
            )
          $sba_exists$
            INTO v_has_sba_rows
            USING p_business_id, v_uid;

          IF COALESCE(v_has_sba_rows, FALSE) THEN
            EXECUTE $sba_match$
              SELECT EXISTS (
                SELECT 1
                FROM public.staff_branch_access sba
                WHERE sba.business_id = $1
                  AND sba.user_id = $2
                  AND sba.branch_id = $3
                  AND sba.can_view = TRUE
              )
            $sba_match$
              INTO v_has_sba_branch
              USING p_business_id, v_uid, p_branch_id;

            RETURN COALESCE(v_has_sba_branch, FALSE);
          END IF;
        END IF;

        SELECT e.branch_id
          INTO v_emp_branch_id
        FROM public.employees e
        WHERE e.business_id = p_business_id
          AND e.user_id = v_uid
          AND e.account_status = 'active'
        LIMIT 1;

        IF v_emp_branch_id IS NOT NULL THEN
          RETURN v_emp_branch_id = p_branch_id;
        END IF;

        SELECT bu.branch_id
          INTO v_bu_branch_id
        FROM public.business_users bu
        WHERE bu.business_id = p_business_id
          AND bu.user_id = v_uid
          AND COALESCE(bu.status, 'active') = 'active'
        LIMIT 1;

        IF v_bu_branch_id IS NOT NULL THEN
          RETURN v_bu_branch_id = p_branch_id;
        END IF;

        RETURN FALSE;
      END;
      $body$;
    $fn$;
    REVOKE ALL ON FUNCTION public.is_caller_authorized_for_branch(UUID, UUID) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.is_caller_authorized_for_branch(UUID, UUID) TO authenticated, service_role;
  END IF;

  IF to_regprocedure('public.assert_caller_business_permission(uuid,text,text,boolean)') IS NULL THEN
    EXECUTE $fn$
      CREATE FUNCTION public.assert_caller_business_permission(
        p_business_id UUID,
        p_module_key TEXT,
        p_action TEXT DEFAULT 'edit',
        p_require_operational BOOLEAN DEFAULT TRUE
      )
      RETURNS VOID
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = public
      AS $body$
      DECLARE
        v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
      BEGIN
        IF v_jwt_role = 'service_role' THEN
          RETURN;
        END IF;

        IF auth.uid() IS NULL THEN
          RAISE EXCEPTION 'Authentication required.';
        END IF;

        IF p_business_id IS NULL THEN
          RAISE EXCEPTION 'Missing business_id.';
        END IF;

        IF NOT public.is_active_staff_member(p_business_id) THEN
          RAISE EXCEPTION 'Access denied: you are not an active member of this business.';
        END IF;

        IF p_require_operational AND NOT public.is_business_operational(p_business_id) THEN
          RAISE EXCEPTION 'Business workspace is currently suspended or expired. Please renew your subscription or contact support.';
        END IF;

        IF p_module_key IS NOT NULL AND NOT public.has_module_permission(p_business_id, p_module_key, p_action) THEN
          RAISE EXCEPTION 'Permission denied: missing % % permission.', p_module_key, p_action;
        END IF;
      END;
      $body$;
    $fn$;
    REVOKE ALL ON FUNCTION public.assert_caller_business_permission(UUID, TEXT, TEXT, BOOLEAN) FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.assert_caller_business_permission(UUID, TEXT, TEXT, BOOLEAN) TO authenticated, service_role;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 2. Additive Supporting Columns on Customers, Sales & Combo Usage
-- ----------------------------------------------------------------------------
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS customer_code TEXT;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS photo_url TEXT;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS nid_number TEXT;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS nid_front_url TEXT;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS nid_back_url TEXT;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS kyc_consent BOOLEAN DEFAULT FALSE;
ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS kyc_consent_at TIMESTAMPTZ;

ALTER TABLE public.sales ADD COLUMN IF NOT EXISTS due_date DATE;
ALTER TABLE public.sales ADD COLUMN IF NOT EXISTS due_date_updated_at TIMESTAMPTZ;
ALTER TABLE public.sales ADD COLUMN IF NOT EXISTS due_date_updated_by TEXT;
ALTER TABLE public.sales ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.sales ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
ALTER TABLE public.sales ADD COLUMN IF NOT EXISTS deleted_by UUID;
ALTER TABLE public.sales ADD COLUMN IF NOT EXISTS delete_reason TEXT;

CREATE INDEX IF NOT EXISTS idx_sales_business_due_date
  ON public.sales (business_id, due_date)
  WHERE due > 0;

CREATE INDEX IF NOT EXISTS idx_sales_business_active_created
  ON public.sales (business_id, created_at DESC)
  WHERE COALESCE(is_deleted, FALSE) = FALSE;

DO $$
BEGIN
  IF to_regclass('public.combo_offer_usage') IS NOT NULL THEN
    ALTER TABLE public.combo_offer_usage
      ADD COLUMN IF NOT EXISTS is_reversed BOOLEAN NOT NULL DEFAULT FALSE,
      ADD COLUMN IF NOT EXISTS reversed_at TIMESTAMPTZ,
      ADD COLUMN IF NOT EXISTS reversal_reason TEXT;

    CREATE INDEX IF NOT EXISTS idx_combo_offer_usage_active
      ON public.combo_offer_usage (business_id, sale_id)
      WHERE COALESCE(is_reversed, FALSE) = FALSE;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 3. Self-Contained Additive Creation & Schema Completeness for Installment Tables
-- ----------------------------------------------------------------------------

-- 3A. public.installment_agreements
CREATE TABLE IF NOT EXISTS public.installment_agreements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL,
  agreement_code TEXT NOT NULL,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  customer_code TEXT,
  customer_name TEXT NOT NULL,
  customer_mobile TEXT NOT NULL,
  customer_address TEXT,
  customer_photo_url TEXT,
  customer_nid_number TEXT,
  has_identity_documents BOOLEAN DEFAULT FALSE,
  sale_id UUID REFERENCES public.sales(id) ON DELETE SET NULL,
  invoice_number TEXT,
  items JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_purchase_amount NUMERIC(14, 2) NOT NULL CHECK (total_purchase_amount >= 0),
  down_payment NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (down_payment >= 0),
  installment_balance NUMERIC(14, 2) NOT NULL CHECK (installment_balance >= 0),
  duration_months INTEGER NOT NULL CHECK (duration_months BETWEEN 1 AND 6),
  monthly_installment NUMERIC(14, 2) NOT NULL CHECK (monthly_installment >= 0),
  first_due_date DATE NOT NULL,
  agreement_date DATE NOT NULL DEFAULT CURRENT_DATE,
  installments_paid NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (installments_paid >= 0),
  total_paid_amount NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (total_paid_amount >= 0),
  remaining_due NUMERIC(14, 2) NOT NULL CHECK (remaining_due >= 0),
  last_payment_date DATE,
  next_due_date DATE,
  status TEXT NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'partial', 'paid')),
  schedule JSONB NOT NULL DEFAULT '[]'::jsonb,
  notes TEXT,
  is_cancelled BOOLEAN NOT NULL DEFAULT FALSE,
  cancelled_at TIMESTAMPTZ,
  cancel_reason TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, agreement_code)
);

-- Additive column guarantees if an earlier partial installment_agreements table already existed
ALTER TABLE public.installment_agreements ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL;
ALTER TABLE public.installment_agreements ADD COLUMN IF NOT EXISTS customer_code TEXT;
ALTER TABLE public.installment_agreements ADD COLUMN IF NOT EXISTS customer_address TEXT;
ALTER TABLE public.installment_agreements ADD COLUMN IF NOT EXISTS customer_photo_url TEXT;
ALTER TABLE public.installment_agreements ADD COLUMN IF NOT EXISTS customer_nid_number TEXT;
ALTER TABLE public.installment_agreements ADD COLUMN IF NOT EXISTS has_identity_documents BOOLEAN DEFAULT FALSE;
ALTER TABLE public.installment_agreements ADD COLUMN IF NOT EXISTS sale_id UUID REFERENCES public.sales(id) ON DELETE SET NULL;
ALTER TABLE public.installment_agreements ADD COLUMN IF NOT EXISTS invoice_number TEXT;
ALTER TABLE public.installment_agreements ADD COLUMN IF NOT EXISTS items JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.installment_agreements ADD COLUMN IF NOT EXISTS last_payment_date DATE;
ALTER TABLE public.installment_agreements ADD COLUMN IF NOT EXISTS next_due_date DATE;
ALTER TABLE public.installment_agreements ADD COLUMN IF NOT EXISTS schedule JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE public.installment_agreements ADD COLUMN IF NOT EXISTS notes TEXT;
ALTER TABLE public.installment_agreements ADD COLUMN IF NOT EXISTS is_cancelled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE public.installment_agreements ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;
ALTER TABLE public.installment_agreements ADD COLUMN IF NOT EXISTS cancel_reason TEXT;
ALTER TABLE public.installment_agreements ADD COLUMN IF NOT EXISTS created_by TEXT;
ALTER TABLE public.installment_agreements ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_installment_agreements_business
  ON public.installment_agreements (business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_installment_agreements_customer
  ON public.installment_agreements (business_id, customer_id);
CREATE INDEX IF NOT EXISTS idx_installment_agreements_sale
  ON public.installment_agreements (business_id, sale_id);
CREATE INDEX IF NOT EXISTS idx_installment_agreements_business_branch
  ON public.installment_agreements (business_id, branch_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_installment_agreements_invoice
  ON public.installment_agreements (business_id, invoice_number);

-- 3B. public.installment_payments
CREATE TABLE IF NOT EXISTS public.installment_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL,
  agreement_id UUID NOT NULL REFERENCES public.installment_agreements(id) ON DELETE CASCADE,
  agreement_code TEXT NOT NULL,
  customer_id UUID NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
  customer_name TEXT NOT NULL,
  payment_date DATE NOT NULL DEFAULT CURRENT_DATE,
  amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  payment_method TEXT NOT NULL,
  account_id UUID REFERENCES public.accounts(id) ON DELETE SET NULL,
  account_name TEXT,
  receipt_number TEXT NOT NULL,
  collected_by TEXT NOT NULL,
  payment_reference TEXT,
  remarks TEXT,
  client_tx_id TEXT,
  status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'reversed')),
  reversed_at TIMESTAMPTZ,
  reversed_by TEXT,
  reversal_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, client_tx_id)
);

ALTER TABLE public.installment_payments ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL;
ALTER TABLE public.installment_payments ADD COLUMN IF NOT EXISTS account_name TEXT;
ALTER TABLE public.installment_payments ADD COLUMN IF NOT EXISTS payment_reference TEXT;
ALTER TABLE public.installment_payments ADD COLUMN IF NOT EXISTS remarks TEXT;
ALTER TABLE public.installment_payments ADD COLUMN IF NOT EXISTS client_tx_id TEXT;
ALTER TABLE public.installment_payments ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'posted';
ALTER TABLE public.installment_payments ADD COLUMN IF NOT EXISTS reversed_at TIMESTAMPTZ;
ALTER TABLE public.installment_payments ADD COLUMN IF NOT EXISTS reversed_by TEXT;
ALTER TABLE public.installment_payments ADD COLUMN IF NOT EXISTS reversal_reason TEXT;

-- Non-destructive backfill of missing branch_id from parent agreement
UPDATE public.installment_payments ip
SET branch_id = ia.branch_id
FROM public.installment_agreements ia
WHERE ip.agreement_id = ia.id
  AND ip.business_id = ia.business_id
  AND ip.branch_id IS NULL
  AND ia.branch_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_installment_payments_agreement
  ON public.installment_payments (business_id, agreement_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_installment_payments_branch_date
  ON public.installment_payments (business_id, branch_id, payment_date DESC);

CREATE OR REPLACE FUNCTION public.sync_installment_payment_branch_id()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.branch_id IS NULL AND NEW.agreement_id IS NOT NULL THEN
    SELECT ia.branch_id
      INTO NEW.branch_id
    FROM public.installment_agreements ia
    WHERE ia.id = NEW.agreement_id
      AND ia.business_id = NEW.business_id
    LIMIT 1;
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_trigger
    WHERE tgname = 'trg_installment_payments_sync_branch_id'
      AND tgrelid = 'public.installment_payments'::regclass
  ) THEN
    CREATE TRIGGER trg_installment_payments_sync_branch_id
      BEFORE INSERT ON public.installment_payments
      FOR EACH ROW
      EXECUTE FUNCTION public.sync_installment_payment_branch_id();
  END IF;
END $$;

-- 3C. public.installment_settings
CREATE TABLE IF NOT EXISTS public.installment_settings (
  business_id UUID PRIMARY KEY REFERENCES public.businesses(id) ON DELETE CASCADE,
  allowed_durations INTEGER[] NOT NULL DEFAULT ARRAY[1, 2, 3, 4, 5, 6]
    CHECK (
      COALESCE(array_length(allowed_durations, 1), 0) >= 1
      AND allowed_durations <@ ARRAY[1, 2, 3, 4, 5, 6]
    ),
  default_duration INTEGER NOT NULL DEFAULT 6
    CHECK (default_duration BETWEEN 1 AND 6),
  min_down_payment_percent NUMERIC(5, 2) NOT NULL DEFAULT 0
    CHECK (min_down_payment_percent >= 0 AND min_down_payment_percent <= 100),
  overdue_grace_days INTEGER NOT NULL DEFAULT 0
    CHECK (overdue_grace_days >= 0 AND overdue_grace_days <= 90),
  receipt_prefix TEXT NOT NULL DEFAULT 'RCP'
    CHECK (LENGTH(BTRIM(receipt_prefix)) BETWEEN 1 AND 12),
  receipt_footer_note TEXT,
  slip_default_language TEXT NOT NULL DEFAULT 'bn'
    CHECK (slip_default_language IN ('bn', 'en', 'both')),
  auto_overdue_highlight BOOLEAN NOT NULL DEFAULT TRUE,
  strict_prevent_overpayment BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.installment_settings ADD COLUMN IF NOT EXISTS allowed_durations INTEGER[] NOT NULL DEFAULT ARRAY[1, 2, 3, 4, 5, 6];
ALTER TABLE public.installment_settings ADD COLUMN IF NOT EXISTS default_duration INTEGER NOT NULL DEFAULT 6;
ALTER TABLE public.installment_settings ADD COLUMN IF NOT EXISTS min_down_payment_percent NUMERIC(5, 2) NOT NULL DEFAULT 0;
ALTER TABLE public.installment_settings ADD COLUMN IF NOT EXISTS overdue_grace_days INTEGER NOT NULL DEFAULT 0;
ALTER TABLE public.installment_settings ADD COLUMN IF NOT EXISTS receipt_prefix TEXT NOT NULL DEFAULT 'RCP';
ALTER TABLE public.installment_settings ADD COLUMN IF NOT EXISTS receipt_footer_note TEXT;
ALTER TABLE public.installment_settings ADD COLUMN IF NOT EXISTS slip_default_language TEXT NOT NULL DEFAULT 'bn';
ALTER TABLE public.installment_settings ADD COLUMN IF NOT EXISTS auto_overdue_highlight BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.installment_settings ADD COLUMN IF NOT EXISTS strict_prevent_overpayment BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE public.installment_settings ADD COLUMN IF NOT EXISTS updated_by TEXT;
ALTER TABLE public.installment_settings ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE public.installment_settings ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- 3D. public.installment_reconciliation_anomalies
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

-- Safe duplicate client_tx_id check before adding normalized unique index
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
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 4. Non-Destructive RLS Enablement & Both Permissive + Restrictive Policies
--    Guarantees base permissive visibility AND unbypassable AS RESTRICTIVE
--    branch/RBAC/operational guards on every installment table.
-- ----------------------------------------------------------------------------
ALTER TABLE public.installment_agreements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.installment_agreements NO FORCE ROW LEVEL SECURITY;

ALTER TABLE public.installment_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.installment_payments NO FORCE ROW LEVEL SECURITY;

ALTER TABLE public.installment_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.installment_settings NO FORCE ROW LEVEL SECURITY;

ALTER TABLE public.installment_reconciliation_anomalies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.installment_reconciliation_anomalies NO FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  -- 4A. public.installment_agreements permissive policies (ensure present if 20261201 skipped)
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'installment_agreements'
      AND policyname = 'business_members_select_installment_agreements'
  ) THEN
    CREATE POLICY "business_members_select_installment_agreements"
      ON public.installment_agreements FOR SELECT TO authenticated
      USING (public.is_active_staff_member(business_id));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'installment_agreements'
      AND policyname = 'business_members_insert_installment_agreements'
  ) THEN
    CREATE POLICY "business_members_insert_installment_agreements"
      ON public.installment_agreements FOR INSERT TO authenticated
      WITH CHECK (public.is_active_staff_member(business_id));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'installment_agreements'
      AND policyname = 'business_members_update_installment_agreements'
  ) THEN
    CREATE POLICY "business_members_update_installment_agreements"
      ON public.installment_agreements FOR UPDATE TO authenticated
      USING (public.is_active_staff_member(business_id))
      WITH CHECK (public.is_active_staff_member(business_id));
  END IF;

  -- 4B. public.installment_agreements AS RESTRICTIVE guards
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'installment_agreements'
      AND policyname = 'installment_agreements_strict_read_guard'
  ) THEN
    ALTER POLICY "installment_agreements_strict_read_guard"
      ON public.installment_agreements TO authenticated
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
      ON public.installment_agreements AS RESTRICTIVE
      FOR SELECT TO authenticated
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

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'installment_agreements'
      AND policyname = 'installment_agreements_strict_insert_guard'
  ) THEN
    ALTER POLICY "installment_agreements_strict_insert_guard"
      ON public.installment_agreements TO authenticated
      WITH CHECK (
        public.is_active_staff_member(business_id)
        AND public.is_business_operational(business_id)
        AND public.is_caller_authorized_for_branch(business_id, branch_id)
        AND (
          public.is_business_owner_or_admin(business_id)
          OR public.has_module_permission(business_id, 'pos_new_sale', 'create')
          OR public.has_module_permission(business_id, 'due_collection', 'create')
          OR public.has_module_permission(business_id, 'customer_management', 'edit')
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
      ON public.installment_agreements AS RESTRICTIVE
      FOR INSERT TO authenticated
      WITH CHECK (
        public.is_active_staff_member(business_id)
        AND public.is_business_operational(business_id)
        AND public.is_caller_authorized_for_branch(business_id, branch_id)
        AND (
          public.is_business_owner_or_admin(business_id)
          OR public.has_module_permission(business_id, 'pos_new_sale', 'create')
          OR public.has_module_permission(business_id, 'due_collection', 'create')
          OR public.has_module_permission(business_id, 'customer_management', 'edit')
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

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'installment_agreements'
      AND policyname = 'installment_agreements_strict_update_guard'
  ) THEN
    ALTER POLICY "installment_agreements_strict_update_guard"
      ON public.installment_agreements TO authenticated
      USING (
        public.is_active_staff_member(business_id)
        AND public.is_business_operational(business_id)
        AND public.is_caller_authorized_for_branch(business_id, branch_id)
        AND (
          public.is_business_owner_or_admin(business_id)
          OR public.has_module_permission(business_id, 'due_collection', 'edit')
        )
      )
      WITH CHECK (
        public.is_active_staff_member(business_id)
        AND public.is_business_operational(business_id)
        AND public.is_caller_authorized_for_branch(business_id, branch_id)
        AND (
          public.is_business_owner_or_admin(business_id)
          OR public.has_module_permission(business_id, 'due_collection', 'edit')
        )
      );
  ELSE
    CREATE POLICY "installment_agreements_strict_update_guard"
      ON public.installment_agreements AS RESTRICTIVE
      FOR UPDATE TO authenticated
      USING (
        public.is_active_staff_member(business_id)
        AND public.is_business_operational(business_id)
        AND public.is_caller_authorized_for_branch(business_id, branch_id)
        AND (
          public.is_business_owner_or_admin(business_id)
          OR public.has_module_permission(business_id, 'due_collection', 'edit')
        )
      )
      WITH CHECK (
        public.is_active_staff_member(business_id)
        AND public.is_business_operational(business_id)
        AND public.is_caller_authorized_for_branch(business_id, branch_id)
        AND (
          public.is_business_owner_or_admin(business_id)
          OR public.has_module_permission(business_id, 'due_collection', 'edit')
        )
      );
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'installment_agreements'
      AND policyname = 'installment_agreements_no_direct_delete'
  ) THEN
    ALTER POLICY "installment_agreements_no_direct_delete"
      ON public.installment_agreements TO authenticated
      USING (FALSE);
  ELSE
    CREATE POLICY "installment_agreements_no_direct_delete"
      ON public.installment_agreements AS RESTRICTIVE
      FOR DELETE TO authenticated
      USING (FALSE);
  END IF;

  -- 4C. public.installment_payments permissive & restrictive policies
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'installment_payments'
      AND policyname = 'business_members_select_installment_payments'
  ) THEN
    CREATE POLICY "business_members_select_installment_payments"
      ON public.installment_payments FOR SELECT TO authenticated
      USING (public.is_active_staff_member(business_id));
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'installment_payments'
      AND policyname = 'installment_payments_strict_read_guard'
  ) THEN
    ALTER POLICY "installment_payments_strict_read_guard"
      ON public.installment_payments TO authenticated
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
                AND public.is_caller_authorized_for_branch(business_id, COALESCE(installment_payments.branch_id, ia.branch_id))
            )
          )
        )
      );
  ELSE
    CREATE POLICY "installment_payments_strict_read_guard"
      ON public.installment_payments AS RESTRICTIVE
      FOR SELECT TO authenticated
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
                AND public.is_caller_authorized_for_branch(business_id, COALESCE(installment_payments.branch_id, ia.branch_id))
            )
          )
        )
      );
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'installment_payments'
      AND policyname = 'installment_payments_no_direct_insert'
  ) THEN
    ALTER POLICY "installment_payments_no_direct_insert"
      ON public.installment_payments TO authenticated
      WITH CHECK (FALSE);
  ELSE
    CREATE POLICY "installment_payments_no_direct_insert"
      ON public.installment_payments AS RESTRICTIVE
      FOR INSERT TO authenticated
      WITH CHECK (FALSE);
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'installment_payments'
      AND policyname = 'installment_payments_no_direct_update'
  ) THEN
    ALTER POLICY "installment_payments_no_direct_update"
      ON public.installment_payments TO authenticated
      USING (FALSE) WITH CHECK (FALSE);
  ELSE
    CREATE POLICY "installment_payments_no_direct_update"
      ON public.installment_payments AS RESTRICTIVE
      FOR UPDATE TO authenticated
      USING (FALSE) WITH CHECK (FALSE);
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'installment_payments'
      AND policyname = 'installment_payments_no_direct_delete'
  ) THEN
    ALTER POLICY "installment_payments_no_direct_delete"
      ON public.installment_payments TO authenticated
      USING (FALSE);
  ELSE
    CREATE POLICY "installment_payments_no_direct_delete"
      ON public.installment_payments AS RESTRICTIVE
      FOR DELETE TO authenticated
      USING (FALSE);
  END IF;

  -- 4D. public.installment_settings permissive & restrictive policies
  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'installment_settings'
      AND policyname = 'restrictive_installment_settings_active_member'
  ) THEN
    ALTER POLICY "restrictive_installment_settings_active_member"
      ON public.installment_settings TO authenticated
      USING (public.is_active_staff_member(business_id))
      WITH CHECK (public.is_active_staff_member(business_id));
  ELSE
    CREATE POLICY "restrictive_installment_settings_active_member"
      ON public.installment_settings AS RESTRICTIVE
      FOR ALL TO authenticated
      USING (public.is_active_staff_member(business_id))
      WITH CHECK (public.is_active_staff_member(business_id));
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'installment_settings'
      AND policyname = 'restrictive_installment_settings_operational_business'
  ) THEN
    ALTER POLICY "restrictive_installment_settings_operational_business"
      ON public.installment_settings TO authenticated
      USING (public.is_active_staff_member(business_id))
      WITH CHECK (public.is_business_operational(business_id));
  ELSE
    CREATE POLICY "restrictive_installment_settings_operational_business"
      ON public.installment_settings AS RESTRICTIVE
      FOR ALL TO authenticated
      USING (public.is_active_staff_member(business_id))
      WITH CHECK (public.is_business_operational(business_id));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'installment_settings'
      AND policyname = 'installment_settings_no_direct_delete'
  ) THEN
    CREATE POLICY "installment_settings_no_direct_delete"
      ON public.installment_settings AS RESTRICTIVE
      FOR DELETE TO authenticated
      USING (FALSE);
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'installment_settings'
      AND policyname = 'installment_settings_member_select'
  ) THEN
    ALTER POLICY "installment_settings_member_select"
      ON public.installment_settings TO authenticated
      USING (
        public.is_business_owner_or_admin(business_id)
        OR (
          public.is_active_staff_member(business_id)
          AND (
            public.has_module_permission(business_id, 'application_settings', 'view')
            OR public.has_module_permission(business_id, 'customer_management', 'view')
            OR public.has_module_permission(business_id, 'due_collection', 'view')
            OR public.has_module_permission(business_id, 'pos_new_sale', 'view')
            OR public.has_module_permission(business_id, 'sales_history', 'view')
          )
        )
      );
  ELSE
    CREATE POLICY "installment_settings_member_select"
      ON public.installment_settings FOR SELECT TO authenticated
      USING (
        public.is_business_owner_or_admin(business_id)
        OR (
          public.is_active_staff_member(business_id)
          AND (
            public.has_module_permission(business_id, 'application_settings', 'view')
            OR public.has_module_permission(business_id, 'customer_management', 'view')
            OR public.has_module_permission(business_id, 'due_collection', 'view')
            OR public.has_module_permission(business_id, 'pos_new_sale', 'view')
            OR public.has_module_permission(business_id, 'sales_history', 'view')
          )
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'installment_settings'
      AND policyname = 'installment_settings_admin_insert'
  ) THEN
    CREATE POLICY "installment_settings_admin_insert"
      ON public.installment_settings FOR INSERT TO authenticated
      WITH CHECK (
        public.is_business_owner_or_admin(business_id)
        OR (
          public.is_active_staff_member(business_id)
          AND public.has_module_permission(business_id, 'application_settings', 'edit')
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'installment_settings'
      AND policyname = 'installment_settings_admin_update'
  ) THEN
    CREATE POLICY "installment_settings_admin_update"
      ON public.installment_settings FOR UPDATE TO authenticated
      USING (
        public.is_business_owner_or_admin(business_id)
        OR (
          public.is_active_staff_member(business_id)
          AND public.has_module_permission(business_id, 'application_settings', 'edit')
        )
      )
      WITH CHECK (
        public.is_business_owner_or_admin(business_id)
        OR (
          public.is_active_staff_member(business_id)
          AND public.has_module_permission(business_id, 'application_settings', 'edit')
        )
      );
  END IF;

  -- 4E. public.installment_reconciliation_anomalies policies
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'installment_reconciliation_anomalies'
      AND policyname = 'inst_recon_anomalies_select'
  ) THEN
    CREATE POLICY "inst_recon_anomalies_select"
      ON public.installment_reconciliation_anomalies FOR SELECT TO authenticated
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

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'installment_reconciliation_anomalies'
      AND policyname = 'inst_recon_anomalies_no_direct_insert'
  ) THEN
    CREATE POLICY "inst_recon_anomalies_no_direct_insert"
      ON public.installment_reconciliation_anomalies AS RESTRICTIVE
      FOR INSERT TO authenticated
      WITH CHECK (FALSE);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'installment_reconciliation_anomalies'
      AND policyname = 'inst_recon_anomalies_no_direct_update'
  ) THEN
    CREATE POLICY "inst_recon_anomalies_no_direct_update"
      ON public.installment_reconciliation_anomalies AS RESTRICTIVE
      FOR UPDATE TO authenticated
      USING (FALSE) WITH CHECK (FALSE);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'installment_reconciliation_anomalies'
      AND policyname = 'inst_recon_anomalies_no_direct_delete'
  ) THEN
    CREATE POLICY "inst_recon_anomalies_no_direct_delete"
      ON public.installment_reconciliation_anomalies AS RESTRICTIVE
      FOR DELETE TO authenticated
      USING (FALSE);
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 5. Hardened Atomic Payment Collection RPC
--    Exact frontend signature + branch_id propagation + advisory idempotency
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

    IF NOT public.is_active_staff_member(p_business_id) THEN
      RAISE EXCEPTION 'Unauthorized business access';
    END IF;

    IF NOT public.is_business_operational(p_business_id) THEN
      RAISE EXCEPTION 'Business workspace is currently suspended or expired';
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

  IF v_jwt_role <> 'service_role' THEN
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
      business_id, branch_id, agreement_id, agreement_code, customer_id, customer_name,
      payment_date, amount, payment_method, account_id, account_name,
      receipt_number, collected_by, remarks, client_tx_id, status
    ) VALUES (
      p_business_id, v_effective_branch_id, v_agreement.id, v_agreement.agreement_code, v_agreement.customer_id, v_agreement.customer_name,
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

    IF NOT public.is_active_staff_member(p_business_id) THEN
      RAISE EXCEPTION 'Unauthorized business access';
    END IF;

    IF NOT public.is_business_operational(p_business_id) THEN
      RAISE EXCEPTION 'Business workspace is currently suspended or expired';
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

  IF v_jwt_role <> 'service_role' THEN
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
-- 7. Hardened update_installment_due_date RPC
--    Enforces active membership, operational business, RBAC, branch isolation,
--    and non-cancelled check; schema-safe activity log insertion.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_installment_due_date(
  p_business_id UUID,
  p_agreement_id UUID,
  p_due_date DATE
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_jwt_role TEXT := COALESCE(current_setting('request.jwt.claim.role', true), '');
  v_agr public.installment_agreements%ROWTYPE;
  v_actor_name TEXT := 'Staff';
  v_actor_role TEXT := 'staff';
  v_new_schedule JSONB := '[]'::jsonb;
  v_elem JSONB;
  v_updated_first BOOLEAN := FALSE;
BEGIN
  IF p_business_id IS NULL OR p_agreement_id IS NULL THEN
    RAISE EXCEPTION 'Missing required business or agreement identifier';
  END IF;

  IF v_jwt_role <> 'service_role' THEN
    IF auth.uid() IS NULL THEN
      RAISE EXCEPTION 'Authentication required';
    END IF;

    IF NOT public.is_active_staff_member(p_business_id) THEN
      RAISE EXCEPTION 'Unauthorized business access';
    END IF;

    IF NOT public.is_business_operational(p_business_id) THEN
      RAISE EXCEPTION 'Business workspace is currently suspended or expired';
    END IF;

    IF NOT (
      public.is_business_owner_or_admin(p_business_id)
      OR public.has_module_permission(p_business_id, 'due_collection', 'edit')
      OR public.has_module_permission(p_business_id, 'customer_management', 'edit')
    ) THEN
      RAISE EXCEPTION 'Permission denied: you are not authorized to edit installment due dates';
    END IF;
  END IF;

  SELECT * INTO v_agr
  FROM public.installment_agreements
  WHERE id = p_agreement_id AND business_id = p_business_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Installment agreement not found';
  END IF;

  IF COALESCE(v_agr.is_cancelled, FALSE) THEN
    RAISE EXCEPTION 'Cannot update due date for a cancelled installment agreement';
  END IF;

  IF v_jwt_role <> 'service_role' THEN
    IF NOT public.is_caller_authorized_for_branch(p_business_id, v_agr.branch_id) THEN
      RAISE EXCEPTION 'Access denied: you are not authorized for this branch';
    END IF;
  END IF;

  FOR v_elem IN SELECT * FROM jsonb_array_elements(COALESCE(v_agr.schedule, '[]'::jsonb))
  LOOP
    IF NOT v_updated_first AND COALESCE(v_elem->>'status', 'due') <> 'paid' THEN
      v_elem := jsonb_set(v_elem, '{dueDate}', to_jsonb(p_due_date::TEXT), TRUE);
      v_updated_first := TRUE;
    END IF;
    v_new_schedule := v_new_schedule || jsonb_build_array(v_elem);
  END LOOP;

  UPDATE public.installment_agreements
  SET
    next_due_date = p_due_date,
    schedule = v_new_schedule,
    updated_at = NOW()
  WHERE id = p_agreement_id;

  IF auth.uid() IS NOT NULL AND to_regclass('public.user_activity_logs') IS NOT NULL THEN
    SELECT
      COALESCE(NULLIF(BTRIM(e.name), ''), NULLIF(BTRIM(up.full_name), ''), 'Admin'),
      COALESCE(public.normalize_rbac_role_key(COALESCE(e.role_key, e.role)), 'staff')
    INTO v_actor_name, v_actor_role
    FROM auth.users u
    LEFT JOIN public.employees e ON e.user_id = u.id AND e.business_id = p_business_id
    LEFT JOIN public.user_profiles up ON up.id = u.id
    WHERE u.id = auth.uid()
    LIMIT 1;

    INSERT INTO public.user_activity_logs (
      business_id, user_id, employee_name, role_key, role_name,
      event_type, module_key, action, entity_type, entity_id, details, metadata
    ) VALUES (
      p_business_id,
      auth.uid(),
      COALESCE(v_actor_name, 'Staff'),
      COALESCE(v_actor_role, 'staff'),
      COALESCE(v_actor_role, 'Staff'),
      'SALE_UPDATED',
      'due_collection',
      'edit',
      'installment_due_date',
      p_agreement_id::TEXT,
      'Updated next installment due date for ' || v_agr.agreement_code || ' to ' || COALESCE(p_due_date::TEXT, 'none'),
      jsonb_build_object(
        'agreement_code', v_agr.agreement_code,
        'previous_due_date', v_agr.next_due_date,
        'new_due_date', p_due_date
      )
    );
  END IF;

  RETURN jsonb_build_object(
    'agreement_id', p_agreement_id,
    'next_due_date', p_due_date
  );
END;
$$;

REVOKE ALL ON FUNCTION public.update_installment_due_date(UUID, UUID, DATE) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.update_installment_due_date(UUID, UUID, DATE) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 8. RBAC-Protected Installment Settings Upsert RPC
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.upsert_installment_settings(
  p_business_id UUID,
  p_allowed_durations INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5, 6],
  p_default_duration INTEGER DEFAULT 6,
  p_min_down_payment_percent NUMERIC DEFAULT 0,
  p_overdue_grace_days INTEGER DEFAULT 0,
  p_receipt_prefix TEXT DEFAULT 'RCP',
  p_receipt_footer_note TEXT DEFAULT NULL,
  p_slip_default_language TEXT DEFAULT 'bn',
  p_auto_overdue_highlight BOOLEAN DEFAULT TRUE,
  p_strict_prevent_overpayment BOOLEAN DEFAULT TRUE,
  p_updated_by TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_allowed INTEGER[];
  v_default_dur INTEGER;
  v_min_dp NUMERIC(5, 2);
  v_grace INTEGER;
  v_prefix TEXT;
  v_lang TEXT;
  v_row public.installment_settings%ROWTYPE;
BEGIN
  PERFORM public.assert_caller_business_permission(p_business_id, 'application_settings', 'edit', TRUE);

  SELECT ARRAY(
    SELECT DISTINCT d
    FROM UNNEST(COALESCE(p_allowed_durations, ARRAY[1, 2, 3, 4, 5, 6])) AS d
    WHERE d BETWEEN 1 AND 6
    ORDER BY d
  ) INTO v_allowed;

  IF COALESCE(array_length(v_allowed, 1), 0) = 0 THEN
    v_allowed := ARRAY[1, 2, 3, 4, 5, 6];
  END IF;

  v_default_dur := COALESCE(p_default_duration, 6);
  IF NOT (v_default_dur = ANY(v_allowed)) THEN
    v_default_dur := v_allowed[array_length(v_allowed, 1)];
  END IF;

  v_min_dp := LEAST(100, GREATEST(0, ROUND(COALESCE(p_min_down_payment_percent, 0)::numeric, 2)));
  v_grace := LEAST(90, GREATEST(0, COALESCE(p_overdue_grace_days, 0)));

  v_prefix := UPPER(REGEXP_REPLACE(COALESCE(NULLIF(BTRIM(p_receipt_prefix), ''), 'RCP'), '[^A-Za-z0-9_-]', '', 'g'));
  IF LENGTH(v_prefix) = 0 THEN
    v_prefix := 'RCP';
  ELSIF LENGTH(v_prefix) > 12 THEN
    v_prefix := SUBSTRING(v_prefix FROM 1 FOR 12);
  END IF;

  v_lang := LOWER(COALESCE(NULLIF(BTRIM(p_slip_default_language), ''), 'bn'));
  IF v_lang NOT IN ('bn', 'en', 'both') THEN
    v_lang := 'bn';
  END IF;

  INSERT INTO public.installment_settings (
    business_id,
    allowed_durations,
    default_duration,
    min_down_payment_percent,
    overdue_grace_days,
    receipt_prefix,
    receipt_footer_note,
    slip_default_language,
    auto_overdue_highlight,
    strict_prevent_overpayment,
    updated_by,
    updated_at
  ) VALUES (
    p_business_id,
    v_allowed,
    v_default_dur,
    v_min_dp,
    v_grace,
    v_prefix,
    NULLIF(BTRIM(COALESCE(p_receipt_footer_note, '')), ''),
    v_lang,
    COALESCE(p_auto_overdue_highlight, TRUE),
    COALESCE(p_strict_prevent_overpayment, TRUE),
    COALESCE(NULLIF(BTRIM(p_updated_by), ''), 'Admin'),
    NOW()
  )
  ON CONFLICT (business_id) DO UPDATE SET
    allowed_durations = EXCLUDED.allowed_durations,
    default_duration = EXCLUDED.default_duration,
    min_down_payment_percent = EXCLUDED.min_down_payment_percent,
    overdue_grace_days = EXCLUDED.overdue_grace_days,
    receipt_prefix = EXCLUDED.receipt_prefix,
    receipt_footer_note = EXCLUDED.receipt_footer_note,
    slip_default_language = EXCLUDED.slip_default_language,
    auto_overdue_highlight = EXCLUDED.auto_overdue_highlight,
    strict_prevent_overpayment = EXCLUDED.strict_prevent_overpayment,
    updated_by = EXCLUDED.updated_by,
    updated_at = NOW()
  RETURNING * INTO v_row;

  RETURN to_jsonb(v_row);
END;
$$;

REVOKE ALL ON FUNCTION public.upsert_installment_settings(
  UUID, INTEGER[], INTEGER, NUMERIC, INTEGER, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN, TEXT
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.upsert_installment_settings(
  UUID, INTEGER[], INTEGER, NUMERIC, INTEGER, TEXT, TEXT, TEXT, BOOLEAN, BOOLEAN, TEXT
) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 9. Safe Non-Destructive Realtime Publication & PostgREST Schema Cache Reload
-- ----------------------------------------------------------------------------
DO $$
DECLARE
  v_tbl TEXT;
  v_tables TEXT[] := ARRAY[
    'installment_agreements',
    'installment_payments',
    'installment_settings'
  ];
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH v_tbl IN ARRAY v_tables LOOP
      IF NOT EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = v_tbl
      ) THEN
        BEGIN
          EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_tbl);
        EXCEPTION
          WHEN duplicate_object THEN NULL;
          WHEN insufficient_privilege THEN NULL;
        END;
      END IF;
    END LOOP;
  END IF;
END $$;

NOTIFY pgrst, 'reload schema';
