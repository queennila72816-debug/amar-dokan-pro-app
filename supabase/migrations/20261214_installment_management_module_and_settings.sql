-- ============================================================================
-- PROTIVA — INSTALLMENT MANAGEMENT MODULE & PERSISTENT SETTINGS MIGRATION
-- Date: 2026-12-14
-- Policy: Strictly Additive & Idempotent Only (Zero destructive statements).
-- Security: Multi-tenant isolation, active membership & operational business
--           restrictive RLS guards, and RBAC permission checks in RPCs.
-- IMPORTANT: Review and apply via Supabase SQL Editor / CLI manually.
-- ============================================================================

-- 1. Safe additive column compatibility checks on installment tables
ALTER TABLE public.installment_agreements
  ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL;

ALTER TABLE public.installment_agreements
  ADD COLUMN IF NOT EXISTS is_cancelled BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE public.installment_agreements
  ADD COLUMN IF NOT EXISTS cancelled_at TIMESTAMPTZ;

ALTER TABLE public.installment_agreements
  ADD COLUMN IF NOT EXISTS cancel_reason TEXT;

ALTER TABLE public.installment_payments
  ADD COLUMN IF NOT EXISTS branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL;

ALTER TABLE public.installment_payments
  ADD COLUMN IF NOT EXISTS payment_reference TEXT;

-- Non-destructive backfill of payment branch_id where missing
UPDATE public.installment_payments ip
SET branch_id = ia.branch_id
FROM public.installment_agreements ia
WHERE ip.agreement_id = ia.id
  AND ip.business_id = ia.business_id
  AND ip.branch_id IS NULL
  AND ia.branch_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_installment_agreements_branch
  ON public.installment_agreements (business_id, branch_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_installment_payments_branch_date
  ON public.installment_payments (business_id, branch_id, payment_date DESC);

CREATE OR REPLACE FUNCTION public.sync_installment_payment_branch_id()
RETURNS TRIGGER
LANGUAGE plpgsql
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
END;
$$;

-- 2. Persistent Business-Level Installment Settings Table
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

-- 3. Enable Row Level Security & Restrictive Multi-Tenant Policies (Idempotent)
ALTER TABLE public.installment_settings ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'installment_settings'
      AND policyname = 'restrictive_installment_settings_active_member'
  ) THEN
    CREATE POLICY "restrictive_installment_settings_active_member"
      ON public.installment_settings AS RESTRICTIVE
      FOR ALL TO authenticated
      USING (public.is_active_staff_member(business_id))
      WITH CHECK (public.is_active_staff_member(business_id));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'installment_settings'
      AND policyname = 'restrictive_installment_settings_operational_business'
  ) THEN
    CREATE POLICY "restrictive_installment_settings_operational_business"
      ON public.installment_settings AS RESTRICTIVE
      FOR ALL TO authenticated
      USING (public.is_business_operational(business_id))
      WITH CHECK (public.is_business_operational(business_id));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'installment_settings'
      AND policyname = 'installment_settings_member_select'
  ) THEN
    CREATE POLICY "installment_settings_member_select"
      ON public.installment_settings
      FOR SELECT TO authenticated
      USING (
        public.is_business_owner_or_admin(business_id)
        OR (
          public.is_active_staff_member(business_id)
          AND (
            public.has_module_permission(business_id, 'application_settings', 'view')
            OR public.has_module_permission(business_id, 'customer_management', 'view')
            OR public.has_module_permission(business_id, 'due_collection', 'view')
          )
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'installment_settings'
      AND policyname = 'installment_settings_admin_insert'
  ) THEN
    CREATE POLICY "installment_settings_admin_insert"
      ON public.installment_settings
      FOR INSERT TO authenticated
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
    WHERE schemaname = 'public'
      AND tablename = 'installment_settings'
      AND policyname = 'installment_settings_admin_update'
  ) THEN
    CREATE POLICY "installment_settings_admin_update"
      ON public.installment_settings
      FOR UPDATE TO authenticated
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
END;
$$;

-- 4. RBAC-Protected Settings Upsert RPC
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

-- 5. Safe non-destructive realtime publication & schema cache reload
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = 'installment_settings'
    ) THEN
      ALTER PUBLICATION supabase_realtime ADD TABLE public.installment_settings;
    END IF;
  END IF;
EXCEPTION
  WHEN duplicate_object THEN NULL;
END;
$$;

NOTIFY pgrst, 'reload schema';
