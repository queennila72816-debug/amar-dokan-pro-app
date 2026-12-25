-- ============================================================================
-- PROTIVA — Smart Stock Intelligence (Additive, Idempotent, Non-Destructive)
-- ============================================================================
-- STRICT SAFETY GUARANTEES:
--   1. ZERO destructive statements: No DROP, DELETE, or TRUNCATE.
--   2. 100% Idempotent: Safe to re-run multiple times.
--   3. Preserves all existing tables, data, RPCs, and permissions.
--   4. Does NOT fabricate historical receiving dates from products.created_at.
--   5. Enforces strict business_id + branch_id isolation via Supabase RLS.
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. Additive Procurement & Tracking Columns on Existing Tables
-- ----------------------------------------------------------------------------
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS min_order_qty NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS pack_size NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS safety_stock_days INTEGER,
  ADD COLUMN IF NOT EXISTS reorder_cycle_days INTEGER;

ALTER TABLE public.product_variants
  ADD COLUMN IF NOT EXISTS min_order_qty NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS pack_size NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS lead_time_days INTEGER,
  ADD COLUMN IF NOT EXISTS safety_stock_days INTEGER;

ALTER TABLE public.purchases
  ADD COLUMN IF NOT EXISTS expected_delivery_date DATE,
  ADD COLUMN IF NOT EXISTS received_at TIMESTAMPTZ;

ALTER TABLE public.stock_movements
  ADD COLUMN IF NOT EXISTS variant_id UUID REFERENCES public.product_variants(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(14,2),
  ADD COLUMN IF NOT EXISTS receipt_date TIMESTAMPTZ;

ALTER TABLE public.stock_transfers
  ADD COLUMN IF NOT EXISTS variant_id UUID REFERENCES public.product_variants(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'completed';

-- Safe indexes for high-performance branch-scoped analytics
CREATE INDEX IF NOT EXISTS idx_stock_movements_biz_branch_prod_created
  ON public.stock_movements(business_id, branch_id, product_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_stock_movements_biz_variant
  ON public.stock_movements(business_id, variant_id, created_at DESC)
  WHERE variant_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_sales_biz_branch_status_created
  ON public.sales(business_id, branch_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_sale_items_biz_prod_variant
  ON public.sale_items(business_id, product_id, variant_id);

CREATE INDEX IF NOT EXISTS idx_purchases_biz_branch_created
  ON public.purchases(business_id, branch_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_purchase_items_biz_prod_variant
  ON public.purchase_items(business_id, product_id, variant_id);

-- ----------------------------------------------------------------------------
-- 2. Strict Non-Recursive Branch Isolation Helper (Reuses Existing Helpers)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ssi_can_access_branch(
  p_business_id UUID,
  p_branch_id UUID
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
BEGIN
  IF v_uid IS NULL OR p_business_id IS NULL THEN
    RETURN FALSE;
  END IF;

  -- Business owners and super admins may access all branches of their business
  IF public.is_business_owner_or_admin(p_business_id) THEN
    RETURN TRUE;
  END IF;

  -- Staff must be active in this business
  IF NOT public.is_active_staff_member(p_business_id) THEN
    RETURN FALSE;
  END IF;

  -- If row is unassigned to a specific branch, allow only business members
  IF p_branch_id IS NULL THEN
    RETURN TRUE;
  END IF;

  -- Check explicit staff_branch_access when table exists
  IF to_regclass('public.staff_branch_access') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1
      FROM public.staff_branch_access sba
      WHERE sba.business_id = p_business_id
        AND sba.branch_id = p_branch_id
        AND sba.user_id = v_uid
    ) THEN
      RETURN TRUE;
    END IF;
  END IF;

  -- Fallback to primary assigned branch on business_users
  RETURN EXISTS (
    SELECT 1
    FROM public.business_users bu
    WHERE bu.business_id = p_business_id
      AND bu.user_id = v_uid
      AND bu.status = 'active'
      AND (bu.branch_id IS NULL OR bu.branch_id = p_branch_id)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.ssi_can_access_branch(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.ssi_can_access_branch(UUID, UUID) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 3. Draft Purchase Orders (NEVER Increases Inventory Automatically!)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.purchase_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  po_number TEXT NOT NULL,
  supplier_id UUID REFERENCES public.suppliers(id) ON DELETE SET NULL,
  supplier_name TEXT NOT NULL DEFAULT 'Supplier',
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'approved', 'ordered', 'partially_received', 'received', 'cancelled')),
  expected_delivery_date DATE,
  total_amount NUMERIC(14,2) NOT NULL DEFAULT 0,
  notes TEXT,
  received_purchase_id UUID REFERENCES public.purchases(id) ON DELETE SET NULL,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, po_number)
);

CREATE TABLE IF NOT EXISTS public.purchase_order_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id UUID NOT NULL REFERENCES public.purchase_orders(id) ON DELETE CASCADE,
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  variant_id UUID REFERENCES public.product_variants(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  variant_details TEXT,
  sku TEXT DEFAULT '',
  quantity NUMERIC(14,2) NOT NULL CHECK (quantity > 0),
  unit_price NUMERIC(14,2) NOT NULL DEFAULT 0,
  total NUMERIC(14,2) NOT NULL DEFAULT 0,
  min_order_qty NUMERIC(14,2),
  pack_size NUMERIC(14,2),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_purchase_orders_biz_branch_status
  ON public.purchase_orders(business_id, branch_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_purchase_order_items_po_id
  ON public.purchase_order_items(purchase_order_id);

-- ----------------------------------------------------------------------------
-- 4. Draft Branch Stock Transfers (Executed Only on Approval via RPC)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stock_transfer_drafts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  transfer_ref TEXT NOT NULL,
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  variant_id UUID REFERENCES public.product_variants(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  variant_details TEXT,
  sku TEXT DEFAULT '',
  quantity NUMERIC(14,2) NOT NULL CHECK (quantity > 0),
  from_branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  from_branch_name TEXT NOT NULL,
  to_branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  to_branch_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'pending_approval', 'completed', 'cancelled')),
  note TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, transfer_ref)
);

CREATE INDEX IF NOT EXISTS idx_stock_transfer_drafts_biz_branches
  ON public.stock_transfer_drafts(business_id, from_branch_id, to_branch_id, status);

-- ----------------------------------------------------------------------------
-- 5. Deduplicated Smart Stock Intelligence Alert States
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stock_intelligence_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES public.branches(id) ON DELETE CASCADE,
  dedupe_key TEXT NOT NULL,
  alert_type TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'warning' CHECK (severity IN ('critical', 'warning', 'info')),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'read', 'resolved')),
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  variant_id UUID REFERENCES public.product_variants(id) ON DELETE SET NULL,
  title TEXT NOT NULL DEFAULT '',
  message TEXT NOT NULL DEFAULT '',
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, dedupe_key)
);

CREATE INDEX IF NOT EXISTS idx_ssi_alerts_biz_branch_status
  ON public.stock_intelligence_alerts(business_id, branch_id, status, updated_at DESC);

-- ----------------------------------------------------------------------------
-- 6. Stock Audit & Physical Count Accuracy Sessions
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stock_audit_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  audit_code TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'submitted', 'approved')),
  notes TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (business_id, audit_code)
);

CREATE TABLE IF NOT EXISTS public.stock_audit_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES public.stock_audit_sessions(id) ON DELETE CASCADE,
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  branch_id UUID NOT NULL REFERENCES public.branches(id) ON DELETE RESTRICT,
  product_id UUID REFERENCES public.products(id) ON DELETE SET NULL,
  variant_id UUID REFERENCES public.product_variants(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  variant_details TEXT,
  sku TEXT DEFAULT '',
  barcode TEXT DEFAULT '',
  expected_qty NUMERIC(14,2) NOT NULL DEFAULT 0,
  counted_qty NUMERIC(14,2) NOT NULL DEFAULT 0,
  variance_qty NUMERIC(14,2) NOT NULL DEFAULT 0,
  unit_cost NUMERIC(14,2) NOT NULL DEFAULT 0,
  variance_value NUMERIC(14,2) NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT 'inventory_correction',
  note TEXT,
  status TEXT NOT NULL DEFAULT 'counted' CHECK (status IN ('counted', 'proposed', 'approved', 'rejected')),
  scanned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  approved_at TIMESTAMPTZ,
  approved_by UUID REFERENCES auth.users(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_stock_audit_sessions_biz_branch
  ON public.stock_audit_sessions(business_id, branch_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stock_audit_items_session
  ON public.stock_audit_items(session_id);

-- ----------------------------------------------------------------------------
-- 7. Strict Row Level Security (business_id + branch_id + RBAC permissions)
-- ----------------------------------------------------------------------------
ALTER TABLE public.purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_transfer_drafts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_intelligence_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_audit_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_audit_items ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  -- purchase_orders
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'purchase_orders' AND policyname = 'ssi_po_select') THEN
    CREATE POLICY ssi_po_select ON public.purchase_orders FOR SELECT
      USING (public.ssi_can_access_branch(business_id, branch_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'purchase_orders' AND policyname = 'ssi_po_insert') THEN
    CREATE POLICY ssi_po_insert ON public.purchase_orders FOR INSERT
      WITH CHECK (
        public.ssi_can_access_branch(business_id, branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'purchase_management', 'create'))
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'purchase_orders' AND policyname = 'ssi_po_update') THEN
    CREATE POLICY ssi_po_update ON public.purchase_orders FOR UPDATE
      USING (
        public.ssi_can_access_branch(business_id, branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'purchase_management', 'edit'))
      )
      WITH CHECK (public.ssi_can_access_branch(business_id, branch_id));
  END IF;

  -- purchase_order_items
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'purchase_order_items' AND policyname = 'ssi_po_items_select') THEN
    CREATE POLICY ssi_po_items_select ON public.purchase_order_items FOR SELECT
      USING (public.ssi_can_access_branch(business_id, branch_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'purchase_order_items' AND policyname = 'ssi_po_items_insert') THEN
    CREATE POLICY ssi_po_items_insert ON public.purchase_order_items FOR INSERT
      WITH CHECK (
        public.ssi_can_access_branch(business_id, branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'purchase_management', 'create'))
      );
  END IF;

  -- stock_transfer_drafts
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_transfer_drafts' AND policyname = 'ssi_transfer_drafts_select') THEN
    CREATE POLICY ssi_transfer_drafts_select ON public.stock_transfer_drafts FOR SELECT
      USING (
        public.ssi_can_access_branch(business_id, from_branch_id)
        OR public.ssi_can_access_branch(business_id, to_branch_id)
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_transfer_drafts' AND policyname = 'ssi_transfer_drafts_insert') THEN
    CREATE POLICY ssi_transfer_drafts_insert ON public.stock_transfer_drafts FOR INSERT
      WITH CHECK (
        public.ssi_can_access_branch(business_id, from_branch_id)
        AND public.ssi_can_access_branch(business_id, to_branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'create'))
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_transfer_drafts' AND policyname = 'ssi_transfer_drafts_update') THEN
    CREATE POLICY ssi_transfer_drafts_update ON public.stock_transfer_drafts FOR UPDATE
      USING (
        public.ssi_can_access_branch(business_id, from_branch_id)
        AND public.ssi_can_access_branch(business_id, to_branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'edit'))
      );
  END IF;

  -- stock_intelligence_alerts
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_intelligence_alerts' AND policyname = 'ssi_alerts_select') THEN
    CREATE POLICY ssi_alerts_select ON public.stock_intelligence_alerts FOR SELECT
      USING (public.ssi_can_access_branch(business_id, branch_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_intelligence_alerts' AND policyname = 'ssi_alerts_insert') THEN
    CREATE POLICY ssi_alerts_insert ON public.stock_intelligence_alerts FOR INSERT
      WITH CHECK (public.ssi_can_access_branch(business_id, branch_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_intelligence_alerts' AND policyname = 'ssi_alerts_update') THEN
    CREATE POLICY ssi_alerts_update ON public.stock_intelligence_alerts FOR UPDATE
      USING (public.ssi_can_access_branch(business_id, branch_id));
  END IF;

  -- stock_audit_sessions
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_audit_sessions' AND policyname = 'ssi_audit_sessions_select') THEN
    CREATE POLICY ssi_audit_sessions_select ON public.stock_audit_sessions FOR SELECT
      USING (public.ssi_can_access_branch(business_id, branch_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_audit_sessions' AND policyname = 'ssi_audit_sessions_insert') THEN
    CREATE POLICY ssi_audit_sessions_insert ON public.stock_audit_sessions FOR INSERT
      WITH CHECK (
        public.ssi_can_access_branch(business_id, branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'edit'))
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_audit_sessions' AND policyname = 'ssi_audit_sessions_update') THEN
    CREATE POLICY ssi_audit_sessions_update ON public.stock_audit_sessions FOR UPDATE
      USING (
        public.ssi_can_access_branch(business_id, branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'edit'))
      );
  END IF;

  -- stock_audit_items
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_audit_items' AND policyname = 'ssi_audit_items_select') THEN
    CREATE POLICY ssi_audit_items_select ON public.stock_audit_items FOR SELECT
      USING (public.ssi_can_access_branch(business_id, branch_id));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_audit_items' AND policyname = 'ssi_audit_items_insert') THEN
    CREATE POLICY ssi_audit_items_insert ON public.stock_audit_items FOR INSERT
      WITH CHECK (
        public.ssi_can_access_branch(business_id, branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'edit'))
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_audit_items' AND policyname = 'ssi_audit_items_update') THEN
    CREATE POLICY ssi_audit_items_update ON public.stock_audit_items FOR UPDATE
      USING (
        public.ssi_can_access_branch(business_id, branch_id)
        AND (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, 'stock_management', 'edit'))
      );
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 8. Non-Destructive Backfill Plan (Real Purchase Receipts Only — ZERO Fabricated Dates!)
-- ----------------------------------------------------------------------------
-- Only fills receipt_date & unit_cost where stock_movements explicitly links to a real purchase invoice.
UPDATE public.stock_movements sm
SET receipt_date = COALESCE(p.received_at, p.created_at)
FROM public.purchases p
WHERE sm.business_id = p.business_id
  AND sm.receipt_date IS NULL
  AND sm.movement_type IN ('purchase_in', 'purchase')
  AND sm.reference IS NOT NULL
  AND sm.reference = p.invoice_number;

UPDATE public.stock_movements sm
SET unit_cost = COALESCE(pi.landed_cost_per_unit, pi.purchase_price)
FROM public.purchases p
JOIN public.purchase_items pi
  ON pi.purchase_id = p.id
  AND pi.product_id = sm.product_id
WHERE sm.business_id = p.business_id
  AND sm.unit_cost IS NULL
  AND sm.movement_type IN ('purchase_in', 'purchase')
  AND sm.reference IS NOT NULL
  AND sm.reference = p.invoice_number;

-- Rows without real purchase receipt links intentionally remain NULL (shown as "Unknown" in Stock Aging UI).
