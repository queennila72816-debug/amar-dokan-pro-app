-- =============================================================================
-- PROTIVA — WHOLESALE MARKET GUIDE REPAIRED & HARDENED MIGRATION
-- File: supabase/migrations/20261221_wholesale_market_guide_module_repair.sql
--
-- COMPATIBILITY:
--   - Safe on BOTH a fresh database AND a database where
--     20261221_wholesale_market_guide_module.sql was already applied.
--   - 100% additive, idempotent, and non-destructive for business data.
--   - ZERO DROP TABLE, ZERO DROP COLUMN, ZERO DELETE FROM, ZERO TRUNCATE.
--   - Does NOT touch public.suppliers or any existing POS/ERP table.
--
-- KEY REPAIRS OVER INITIAL MIGRATION:
--   1. Adds IMMUTABLE public.wmg_safe_uuid(TEXT) to prevent UUID cast crashes
--      on non-UUID folder prefixes in Supabase Storage RLS policies.
--   2. Adds public.wmg_enforce_same_business() trigger guarding every child
--      table against cross-business FK linking (market_id, category_id,
--      product_id, supplier_id, trip_id, note_id) and cross-user trip/note
--      attachment tampering.
--   3. Adds SET search_path = public on all WMG trigger/helper functions.
--   4. Registers wholesale_market_guide in public.permissions and seeds
--      default role_permissions rows (ON CONFLICT DO NOTHING) so Store
--      Manager and Inventory Manager match src/utils/rbacDefaults.ts.
--   5. Aligns directory table RLS write policies with
--      has_module_permission(business_id, 'wholesale_market_guide', ...)
--      while keeping wholesale_market_settings writes Owner/Admin only.
--   6. Tightens Storage RLS policies (wmg_dir_img_read, wmg_private_obj_read,
--      wmg_private_obj_delete) to require active staff membership and safe
--      UUID parsing.
--   7. Keeps wholesale_market_price_history strictly append-only (no UPDATE
--      trigger exception, no UPDATE or DELETE RLS policy).
--
-- NOTE: Review and execute manually in Supabase SQL Editor. Do NOT auto-run.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 0. HARDENED HELPER FUNCTIONS
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.wmg_safe_uuid(p_text TEXT)
RETURNS UUID
LANGUAGE sql
IMMUTABLE
SET search_path = public
AS $$
  SELECT CASE
    WHEN p_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      THEN p_text::UUID
    ELSE NULL
  END;
$$;

CREATE OR REPLACE FUNCTION public.wmg_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.wmg_prevent_price_history_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  RAISE EXCEPTION 'Wholesale price history is append-only. Insert a new price record instead of modifying existing history.';
END;
$$;

-- -----------------------------------------------------------------------------
-- 1. CORE DIRECTORY TABLES (ISOLATED wholesale_* PREFIX)
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.wholesale_markets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  alt_name TEXT,
  market_code TEXT,
  division TEXT NOT NULL,
  district TEXT NOT NULL,
  area_locality TEXT,
  full_address TEXT NOT NULL,
  postal_code TEXT,
  latitude DOUBLE PRECISION CHECK (latitude IS NULL OR (latitude >= -90 AND latitude <= 90)),
  longitude DOUBLE PRECISION CHECK (longitude IS NULL OR (longitude >= -180 AND longitude <= 180)),
  google_maps_url TEXT,
  description TEXT,
  market_type TEXT NOT NULL DEFAULT 'wholesale' CHECK (market_type IN ('wholesale', 'semi_wholesale', 'clothing_hub', 'accessories_hub', 'mixed', 'other')),
  contact_phone TEXT,
  contact_email TEXT,
  contact_website TEXT,
  transport_info TEXT,
  admin_notes TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'temporarily_closed')),
  closure_notice TEXT,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_wmg_markets_unique_name_district
  ON public.wholesale_markets (business_id, lower(btrim(name)), lower(btrim(district)));

CREATE UNIQUE INDEX IF NOT EXISTS idx_wmg_markets_unique_code
  ON public.wholesale_markets (business_id, upper(btrim(market_code)))
  WHERE market_code IS NOT NULL AND btrim(market_code) <> '';

CREATE INDEX IF NOT EXISTS idx_wmg_markets_business_status
  ON public.wholesale_markets (business_id, status);
CREATE INDEX IF NOT EXISTS idx_wmg_markets_division_district
  ON public.wholesale_markets (business_id, division, district);

CREATE TABLE IF NOT EXISTS public.wholesale_market_categories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  parent_id UUID REFERENCES public.wholesale_market_categories(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  slug TEXT,
  description TEXT,
  icon_name TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_wmg_categories_unique_name
  ON public.wholesale_market_categories (business_id, COALESCE(parent_id, '00000000-0000-0000-0000-000000000000'::UUID), lower(btrim(name)));
CREATE INDEX IF NOT EXISTS idx_wmg_categories_business
  ON public.wholesale_market_categories (business_id, is_active, sort_order);

CREATE TABLE IF NOT EXISTS public.wholesale_market_category_links (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  market_id UUID NOT NULL REFERENCES public.wholesale_markets(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES public.wholesale_market_categories(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (market_id, category_id)
);

CREATE INDEX IF NOT EXISTS idx_wmg_cat_links_market ON public.wholesale_market_category_links (market_id);
CREATE INDEX IF NOT EXISTS idx_wmg_cat_links_category ON public.wholesale_market_category_links (category_id);
CREATE INDEX IF NOT EXISTS idx_wmg_cat_links_business ON public.wholesale_market_category_links (business_id);

CREATE TABLE IF NOT EXISTS public.wholesale_market_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  market_id UUID NOT NULL REFERENCES public.wholesale_markets(id) ON DELETE CASCADE,
  category_id UUID REFERENCES public.wholesale_market_categories(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  subcategory TEXT,
  unit TEXT NOT NULL DEFAULT 'pcs',
  min_order_qty INTEGER CHECK (min_order_qty IS NULL OR min_order_qty >= 0),
  quality_grade TEXT,
  indicative_price_min NUMERIC(12, 2) CHECK (indicative_price_min IS NULL OR indicative_price_min >= 0),
  indicative_price_max NUMERIC(12, 2) CHECK (indicative_price_max IS NULL OR indicative_price_max >= 0),
  price_status TEXT NOT NULL DEFAULT 'indicative' CHECK (price_status IN ('indicative', 'verified')),
  notes TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  last_verified_at TIMESTAMPTZ,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (indicative_price_max IS NULL OR indicative_price_min IS NULL OR indicative_price_max >= indicative_price_min)
);

CREATE INDEX IF NOT EXISTS idx_wmg_products_business_market ON public.wholesale_market_products (business_id, market_id);
CREATE INDEX IF NOT EXISTS idx_wmg_products_category ON public.wholesale_market_products (business_id, category_id);
CREATE INDEX IF NOT EXISTS idx_wmg_products_name ON public.wholesale_market_products (business_id, lower(product_name));

CREATE TABLE IF NOT EXISTS public.wholesale_market_routes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  market_id UUID NOT NULL REFERENCES public.wholesale_markets(id) ON DELETE CASCADE,
  route_name TEXT NOT NULL,
  starting_point TEXT NOT NULL,
  destination TEXT NOT NULL,
  transport_type TEXT NOT NULL DEFAULT 'bus' CHECK (transport_type IN ('bus', 'train', 'rickshaw', 'cng', 'car', 'walking', 'other')),
  step_by_step_instructions TEXT,
  estimated_distance_km NUMERIC(10, 2) CHECK (estimated_distance_km IS NULL OR estimated_distance_km >= 0),
  travel_time_minutes INTEGER CHECK (travel_time_minutes IS NULL OR travel_time_minutes >= 0),
  estimated_transport_cost NUMERIC(12, 2) CHECK (estimated_transport_cost IS NULL OR estimated_transport_cost >= 0),
  notes TEXT,
  source_type TEXT NOT NULL DEFAULT 'manual' CHECK (source_type IN ('manual', 'google_routes_api')),
  last_verified_date DATE,
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wmg_routes_market ON public.wholesale_market_routes (business_id, market_id);

CREATE TABLE IF NOT EXISTS public.wholesale_market_hours (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  market_id UUID NOT NULL REFERENCES public.wholesale_markets(id) ON DELETE CASCADE,
  day_of_week SMALLINT NOT NULL CHECK (day_of_week >= 0 AND day_of_week <= 6),
  opening_time TIME,
  closing_time TIME,
  is_closed BOOLEAN NOT NULL DEFAULT FALSE,
  special_holiday_note TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (market_id, day_of_week)
);

CREATE INDEX IF NOT EXISTS idx_wmg_hours_market ON public.wholesale_market_hours (business_id, market_id);

CREATE TABLE IF NOT EXISTS public.wholesale_market_suppliers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  market_id UUID REFERENCES public.wholesale_markets(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  shop_name TEXT,
  floor_or_stall TEXT,
  phone TEXT,
  whatsapp TEXT,
  email TEXT,
  address TEXT,
  specialties TEXT,
  notes TEXT,
  rating NUMERIC(2, 1) CHECK (rating IS NULL OR (rating >= 0 AND rating <= 5)),
  image_url TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  created_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wmg_suppliers_business_market ON public.wholesale_market_suppliers (business_id, market_id);
CREATE INDEX IF NOT EXISTS idx_wmg_suppliers_name ON public.wholesale_market_suppliers (business_id, lower(name));

CREATE TABLE IF NOT EXISTS public.wholesale_market_supplier_products (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  supplier_id UUID NOT NULL REFERENCES public.wholesale_market_suppliers(id) ON DELETE CASCADE,
  product_id UUID REFERENCES public.wholesale_market_products(id) ON DELETE CASCADE,
  category_id UUID REFERENCES public.wholesale_market_categories(id) ON DELETE SET NULL,
  note TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wmg_supplier_products_supplier ON public.wholesale_market_supplier_products (supplier_id);
CREATE INDEX IF NOT EXISTS idx_wmg_supplier_products_product ON public.wholesale_market_supplier_products (product_id);
CREATE INDEX IF NOT EXISTS idx_wmg_supplier_products_business ON public.wholesale_market_supplier_products (business_id);

CREATE TABLE IF NOT EXISTS public.wholesale_market_images (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  market_id UUID NOT NULL REFERENCES public.wholesale_markets(id) ON DELETE CASCADE,
  image_url TEXT NOT NULL,
  storage_path TEXT,
  caption TEXT,
  is_cover BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  uploaded_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wmg_images_market ON public.wholesale_market_images (business_id, market_id, sort_order);

CREATE TABLE IF NOT EXISTS public.wholesale_market_reviews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  market_id UUID NOT NULL REFERENCES public.wholesale_markets(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  rating SMALLINT NOT NULL CHECK (rating >= 1 AND rating <= 5),
  comment TEXT,
  visited_on DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wmg_reviews_market ON public.wholesale_market_reviews (business_id, market_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.wholesale_market_price_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  market_id UUID NOT NULL REFERENCES public.wholesale_markets(id) ON DELETE CASCADE,
  product_id UUID REFERENCES public.wholesale_market_products(id) ON DELETE SET NULL,
  supplier_id UUID REFERENCES public.wholesale_market_suppliers(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  unit TEXT NOT NULL DEFAULT 'pcs',
  recorded_price NUMERIC(12, 2) NOT NULL CHECK (recorded_price >= 0),
  min_order_qty INTEGER CHECK (min_order_qty IS NULL OR min_order_qty >= 0),
  price_type TEXT NOT NULL DEFAULT 'indicative' CHECK (price_type IN ('indicative', 'verified')),
  quality_note TEXT,
  source_note TEXT,
  recorded_date DATE NOT NULL DEFAULT CURRENT_DATE,
  recorded_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wmg_price_history_lookup
  ON public.wholesale_market_price_history (business_id, market_id, product_id, recorded_date DESC, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_wmg_price_history_product_name
  ON public.wholesale_market_price_history (business_id, lower(product_name), recorded_date DESC);

-- -----------------------------------------------------------------------------
-- 2. PRIVATE USER WORKSPACE TABLES
-- -----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.wholesale_user_favorites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('market', 'product', 'supplier')),
  entity_id UUID NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (business_id, user_id, entity_type, entity_id)
);

CREATE INDEX IF NOT EXISTS idx_wmg_favorites_user ON public.wholesale_user_favorites (business_id, user_id, entity_type);

CREATE TABLE IF NOT EXISTS public.wholesale_user_market_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  market_id UUID REFERENCES public.wholesale_markets(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  content TEXT NOT NULL,
  rating SMALLINT CHECK (rating IS NULL OR (rating >= 1 AND rating <= 5)),
  reminder_date DATE,
  attachment_paths TEXT[] NOT NULL DEFAULT '{}'::TEXT[],
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wmg_market_notes_user ON public.wholesale_user_market_notes (business_id, user_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.wholesale_user_supplier_notes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  supplier_id UUID NOT NULL REFERENCES public.wholesale_market_suppliers(id) ON DELETE CASCADE,
  note TEXT NOT NULL,
  rating SMALLINT CHECK (rating IS NULL OR (rating >= 1 AND rating <= 5)),
  reminder_date DATE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wmg_supplier_notes_user ON public.wholesale_user_supplier_notes (business_id, user_id, supplier_id);

CREATE TABLE IF NOT EXISTS public.wholesale_shopping_trips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  market_id UUID REFERENCES public.wholesale_markets(id) ON DELETE SET NULL,
  market_name_snapshot TEXT,
  trip_title TEXT NOT NULL,
  trip_date DATE NOT NULL DEFAULT CURRENT_DATE,
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('planned', 'in_progress', 'completed', 'cancelled')),
  product_total NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (product_total >= 0),
  transport_cost NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (transport_cost >= 0),
  food_cost NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (food_cost >= 0),
  other_cost NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (other_cost >= 0),
  total_expense NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (total_expense >= 0),
  notes TEXT,
  converted_purchase_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wmg_trips_user_date ON public.wholesale_shopping_trips (business_id, user_id, trip_date DESC);

CREATE TABLE IF NOT EXISTS public.wholesale_shopping_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  trip_id UUID NOT NULL REFERENCES public.wholesale_shopping_trips(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  product_id UUID REFERENCES public.wholesale_market_products(id) ON DELETE SET NULL,
  supplier_id UUID REFERENCES public.wholesale_market_suppliers(id) ON DELETE SET NULL,
  product_name TEXT NOT NULL,
  supplier_name_snapshot TEXT,
  unit TEXT NOT NULL DEFAULT 'pcs',
  quantity NUMERIC(12, 2) NOT NULL CHECK (quantity >= 0),
  purchase_price NUMERIC(12, 2) NOT NULL CHECK (purchase_price >= 0),
  item_total NUMERIC(14, 2) GENERATED ALWAYS AS (round((quantity * purchase_price)::NUMERIC, 2)) STORED,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_wmg_shopping_items_trip ON public.wholesale_shopping_items (business_id, trip_id);

CREATE TABLE IF NOT EXISTS public.wholesale_shopping_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  trip_id UUID REFERENCES public.wholesale_shopping_trips(id) ON DELETE CASCADE,
  note_id UUID REFERENCES public.wholesale_user_market_notes(id) ON DELETE CASCADE,
  bucket_name TEXT NOT NULL CHECK (bucket_name IN ('user-market-notes', 'shopping-bills', 'shopping-attachments')),
  storage_path TEXT NOT NULL,
  file_name TEXT NOT NULL,
  mime_type TEXT,
  file_size INTEGER,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (trip_id IS NOT NULL OR note_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_wmg_attachments_trip ON public.wholesale_shopping_attachments (business_id, trip_id);
CREATE INDEX IF NOT EXISTS idx_wmg_attachments_note ON public.wholesale_shopping_attachments (business_id, note_id);

CREATE TABLE IF NOT EXISTS public.wholesale_market_settings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL UNIQUE REFERENCES public.businesses(id) ON DELETE CASCADE,
  default_division TEXT,
  default_district TEXT,
  default_origin_address TEXT,
  default_transport_mode TEXT NOT NULL DEFAULT 'bus',
  currency_symbol TEXT NOT NULL DEFAULT '৳',
  default_page_size INTEGER NOT NULL DEFAULT 12 CHECK (default_page_size IN (8, 12, 24, 48)),
  show_indicative_prices BOOLEAN NOT NULL DEFAULT TRUE,
  export_include_notes BOOLEAN NOT NULL DEFAULT FALSE,
  updated_by UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 3. CROSS-BUSINESS & CROSS-USER INTEGRITY TRIGGER
-- Prevents linking a child row in Business A to parent IDs in Business B
-- or attaching shopping items/files to another user's private trip/note.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.wmg_enforce_same_business()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_row JSONB := to_jsonb(NEW);
  v_biz UUID := NEW.business_id;
  v_ref_id UUID;
  v_parent_biz UUID;
  v_parent_user UUID;
BEGIN
  -- market_id
  v_ref_id := public.wmg_safe_uuid(v_row->>'market_id');
  IF v_ref_id IS NOT NULL THEN
    SELECT business_id INTO v_parent_biz FROM public.wholesale_markets WHERE id = v_ref_id;
    IF v_parent_biz IS DISTINCT FROM v_biz THEN
      RAISE EXCEPTION 'Cross-business reference rejected: market_id does not belong to business_id %', v_biz;
    END IF;
  END IF;

  -- category_id
  v_ref_id := public.wmg_safe_uuid(v_row->>'category_id');
  IF v_ref_id IS NOT NULL THEN
    SELECT business_id INTO v_parent_biz FROM public.wholesale_market_categories WHERE id = v_ref_id;
    IF v_parent_biz IS DISTINCT FROM v_biz THEN
      RAISE EXCEPTION 'Cross-business reference rejected: category_id does not belong to business_id %', v_biz;
    END IF;
  END IF;

  -- parent_id (categories)
  IF TG_TABLE_NAME = 'wholesale_market_categories' THEN
    v_ref_id := public.wmg_safe_uuid(v_row->>'parent_id');
    IF v_ref_id IS NOT NULL THEN
      SELECT business_id INTO v_parent_biz FROM public.wholesale_market_categories WHERE id = v_ref_id;
      IF v_parent_biz IS DISTINCT FROM v_biz THEN
        RAISE EXCEPTION 'Cross-business reference rejected: parent_id does not belong to business_id %', v_biz;
      END IF;
    END IF;
  END IF;

  -- product_id
  v_ref_id := public.wmg_safe_uuid(v_row->>'product_id');
  IF v_ref_id IS NOT NULL THEN
    SELECT business_id INTO v_parent_biz FROM public.wholesale_market_products WHERE id = v_ref_id;
    IF v_parent_biz IS DISTINCT FROM v_biz THEN
      RAISE EXCEPTION 'Cross-business reference rejected: product_id does not belong to business_id %', v_biz;
    END IF;
  END IF;

  -- supplier_id
  v_ref_id := public.wmg_safe_uuid(v_row->>'supplier_id');
  IF v_ref_id IS NOT NULL THEN
    SELECT business_id INTO v_parent_biz FROM public.wholesale_market_suppliers WHERE id = v_ref_id;
    IF v_parent_biz IS DISTINCT FROM v_biz THEN
      RAISE EXCEPTION 'Cross-business reference rejected: supplier_id does not belong to business_id %', v_biz;
    END IF;
  END IF;

  -- trip_id (must match business_id AND user_id unless owner/admin)
  v_ref_id := public.wmg_safe_uuid(v_row->>'trip_id');
  IF v_ref_id IS NOT NULL THEN
    SELECT business_id, user_id INTO v_parent_biz, v_parent_user
    FROM public.wholesale_shopping_trips WHERE id = v_ref_id;
    IF v_parent_biz IS DISTINCT FROM v_biz THEN
      RAISE EXCEPTION 'Cross-business reference rejected: trip_id does not belong to business_id %', v_biz;
    END IF;
    IF (v_row ? 'user_id')
       AND v_parent_user IS DISTINCT FROM public.wmg_safe_uuid(v_row->>'user_id')
       AND NOT public.is_business_owner_or_admin(v_biz) THEN
      RAISE EXCEPTION 'Unauthorized reference rejected: trip_id belongs to another user';
    END IF;
  END IF;

  -- note_id (must match business_id AND user_id unless owner/admin)
  v_ref_id := public.wmg_safe_uuid(v_row->>'note_id');
  IF v_ref_id IS NOT NULL THEN
    SELECT business_id, user_id INTO v_parent_biz, v_parent_user
    FROM public.wholesale_user_market_notes WHERE id = v_ref_id;
    IF v_parent_biz IS DISTINCT FROM v_biz THEN
      RAISE EXCEPTION 'Cross-business reference rejected: note_id does not belong to business_id %', v_biz;
    END IF;
    IF (v_row ? 'user_id')
       AND v_parent_user IS DISTINCT FROM public.wmg_safe_uuid(v_row->>'user_id')
       AND NOT public.is_business_owner_or_admin(v_biz) THEN
      RAISE EXCEPTION 'Unauthorized reference rejected: note_id belongs to another user';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOR tbl IN
    SELECT unnest(ARRAY[
      'wholesale_market_categories',
      'wholesale_market_category_links',
      'wholesale_market_products',
      'wholesale_market_routes',
      'wholesale_market_hours',
      'wholesale_market_suppliers',
      'wholesale_market_supplier_products',
      'wholesale_market_images',
      'wholesale_market_reviews',
      'wholesale_market_price_history',
      'wholesale_user_market_notes',
      'wholesale_user_supplier_notes',
      'wholesale_shopping_trips',
      'wholesale_shopping_items',
      'wholesale_shopping_attachments'
    ])
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_wmg_same_business ON public.%I', tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_wmg_same_business BEFORE INSERT OR UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.wmg_enforce_same_business()',
      tbl
    );
  END LOOP;
END $$;

-- -----------------------------------------------------------------------------
-- 4. REGISTER RBAC PERMISSION KEY & NON-DESTRUCTIVE ROLE DEFAULTS
-- Matches src/utils/rbacDefaults.ts so Store Manager & Inventory Manager
-- do not get blocked by RLS when creating/editing directory items.
-- -----------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'permissions'
  ) THEN
    INSERT INTO public.permissions (key, name, category, description, sort_order)
    VALUES (
      'wholesale_market_guide',
      'Wholesale Market Guide',
      'Inventory & Supply',
      'Bangladesh wholesale markets, routes, supplier directory, prices & shopping plans',
      90
    )
    ON CONFLICT (key) DO NOTHING;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'role_permissions'
  ) AND EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'user_roles'
  ) THEN
    INSERT INTO public.role_permissions (
      business_id, role_id, permission_key,
      can_view, can_create, can_edit, can_delete, can_print, can_export
    )
    SELECT
      ur.business_id,
      ur.id,
      'wholesale_market_guide',
      TRUE,
      ur.role_key IN ('super_admin', 'store_manager', 'inventory_manager'),
      ur.role_key IN ('super_admin', 'store_manager', 'inventory_manager'),
      ur.role_key = 'super_admin',
      ur.role_key IN ('super_admin', 'store_manager', 'inventory_manager'),
      ur.role_key IN ('super_admin', 'store_manager', 'inventory_manager', 'accountant')
    FROM public.user_roles ur
    ON CONFLICT (role_id, permission_key) DO NOTHING;
  END IF;
END $$;

-- -----------------------------------------------------------------------------
-- 5. ENABLE ROW LEVEL SECURITY ON ALL 18 TABLES
-- -----------------------------------------------------------------------------

ALTER TABLE public.wholesale_markets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wholesale_market_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wholesale_market_category_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wholesale_market_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wholesale_market_routes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wholesale_market_hours ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wholesale_market_suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wholesale_market_supplier_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wholesale_market_images ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wholesale_market_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wholesale_market_price_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wholesale_user_favorites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wholesale_user_market_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wholesale_user_supplier_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wholesale_shopping_trips ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wholesale_shopping_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wholesale_shopping_attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wholesale_market_settings ENABLE ROW LEVEL SECURITY;

-- -----------------------------------------------------------------------------
-- 6. RLS POLICIES (BUSINESS-SCOPED + RBAC-ALIGNED)
-- -----------------------------------------------------------------------------

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOR tbl IN
    SELECT unnest(ARRAY[
      'wholesale_markets',
      'wholesale_market_categories',
      'wholesale_market_category_links',
      'wholesale_market_products',
      'wholesale_market_routes',
      'wholesale_market_hours',
      'wholesale_market_suppliers',
      'wholesale_market_supplier_products',
      'wholesale_market_images'
    ])
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS wmg_select_member ON public.%I', tbl);
    EXECUTE format(
      'CREATE POLICY wmg_select_member ON public.%I FOR SELECT TO authenticated USING (public.is_active_staff_member(business_id))',
      tbl
    );
    EXECUTE format('DROP POLICY IF EXISTS wmg_insert_admin ON public.%I', tbl);
    EXECUTE format(
      'CREATE POLICY wmg_insert_admin ON public.%I FOR INSERT TO authenticated WITH CHECK (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, ''wholesale_market_guide'', ''create''))',
      tbl
    );
    EXECUTE format('DROP POLICY IF EXISTS wmg_update_admin ON public.%I', tbl);
    EXECUTE format(
      'CREATE POLICY wmg_update_admin ON public.%I FOR UPDATE TO authenticated USING (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, ''wholesale_market_guide'', ''edit'')) WITH CHECK (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, ''wholesale_market_guide'', ''edit''))',
      tbl
    );
    EXECUTE format('DROP POLICY IF EXISTS wmg_delete_admin ON public.%I', tbl);
    EXECUTE format(
      'CREATE POLICY wmg_delete_admin ON public.%I FOR DELETE TO authenticated USING (public.is_business_owner_or_admin(business_id) OR public.has_module_permission(business_id, ''wholesale_market_guide'', ''delete''))',
      tbl
    );
  END LOOP;
END $$;

-- Append-only Price History:
-- Staff can SELECT and INSERT indicative entries (recorded_by = auth.uid()).
-- Users with create permission or Admins can INSERT verified/indicative entries.
-- NO UPDATE and NO DELETE policy via RLS (strictly immutable audit history).
DROP POLICY IF EXISTS wmg_price_select_member ON public.wholesale_market_price_history;
CREATE POLICY wmg_price_select_member ON public.wholesale_market_price_history
  FOR SELECT TO authenticated
  USING (public.is_active_staff_member(business_id));

DROP POLICY IF EXISTS wmg_price_insert_member ON public.wholesale_market_price_history;
CREATE POLICY wmg_price_insert_member ON public.wholesale_market_price_history
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_business_owner_or_admin(business_id)
    OR public.has_module_permission(business_id, 'wholesale_market_guide', 'create')
    OR (
      public.is_active_staff_member(business_id)
      AND price_type = 'indicative'
      AND recorded_by = auth.uid()
    )
  );

-- Market Reviews: business staff read; author writes own; admin may moderate delete
DROP POLICY IF EXISTS wmg_reviews_select_member ON public.wholesale_market_reviews;
CREATE POLICY wmg_reviews_select_member ON public.wholesale_market_reviews
  FOR SELECT TO authenticated
  USING (public.is_active_staff_member(business_id));

DROP POLICY IF EXISTS wmg_reviews_insert_own ON public.wholesale_market_reviews;
CREATE POLICY wmg_reviews_insert_own ON public.wholesale_market_reviews
  FOR INSERT TO authenticated
  WITH CHECK (public.is_active_staff_member(business_id) AND user_id = auth.uid());

DROP POLICY IF EXISTS wmg_reviews_update_own ON public.wholesale_market_reviews;
CREATE POLICY wmg_reviews_update_own ON public.wholesale_market_reviews
  FOR UPDATE TO authenticated
  USING (public.is_active_staff_member(business_id) AND user_id = auth.uid())
  WITH CHECK (public.is_active_staff_member(business_id) AND user_id = auth.uid());

DROP POLICY IF EXISTS wmg_reviews_delete_own_or_admin ON public.wholesale_market_reviews;
CREATE POLICY wmg_reviews_delete_own_or_admin ON public.wholesale_market_reviews
  FOR DELETE TO authenticated
  USING (
    public.is_active_staff_member(business_id)
    AND (user_id = auth.uid() OR public.is_business_owner_or_admin(business_id))
  );

-- Strictly private Favorites (ONLY owner user_id inside active business membership)
DROP POLICY IF EXISTS wmg_favorites_all_own ON public.wholesale_user_favorites;
CREATE POLICY wmg_favorites_all_own ON public.wholesale_user_favorites
  FOR ALL TO authenticated
  USING (public.is_active_staff_member(business_id) AND user_id = auth.uid())
  WITH CHECK (public.is_active_staff_member(business_id) AND user_id = auth.uid());

-- Personal Notes & Shopping Records (owner user_id + authorized business owner/admin)
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOR tbl IN
    SELECT unnest(ARRAY[
      'wholesale_user_market_notes',
      'wholesale_user_supplier_notes',
      'wholesale_shopping_trips',
      'wholesale_shopping_items',
      'wholesale_shopping_attachments'
    ])
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS wmg_private_select ON public.%I', tbl);
    EXECUTE format(
      'CREATE POLICY wmg_private_select ON public.%I FOR SELECT TO authenticated USING (public.is_active_staff_member(business_id) AND (user_id = auth.uid() OR public.is_business_owner_or_admin(business_id)))',
      tbl
    );
    EXECUTE format('DROP POLICY IF EXISTS wmg_private_insert ON public.%I', tbl);
    EXECUTE format(
      'CREATE POLICY wmg_private_insert ON public.%I FOR INSERT TO authenticated WITH CHECK (public.is_active_staff_member(business_id) AND user_id = auth.uid())',
      tbl
    );
    EXECUTE format('DROP POLICY IF EXISTS wmg_private_update ON public.%I', tbl);
    EXECUTE format(
      'CREATE POLICY wmg_private_update ON public.%I FOR UPDATE TO authenticated USING (public.is_active_staff_member(business_id) AND (user_id = auth.uid() OR public.is_business_owner_or_admin(business_id))) WITH CHECK (public.is_active_staff_member(business_id) AND (user_id = auth.uid() OR public.is_business_owner_or_admin(business_id)))',
      tbl
    );
    EXECUTE format('DROP POLICY IF EXISTS wmg_private_delete ON public.%I', tbl);
    EXECUTE format(
      'CREATE POLICY wmg_private_delete ON public.%I FOR DELETE TO authenticated USING (public.is_active_staff_member(business_id) AND (user_id = auth.uid() OR public.is_business_owner_or_admin(business_id)))',
      tbl
    );
  END LOOP;
END $$;

-- Module Settings: staff read, Owner/Admin write only
DROP POLICY IF EXISTS wmg_settings_select ON public.wholesale_market_settings;
CREATE POLICY wmg_settings_select ON public.wholesale_market_settings
  FOR SELECT TO authenticated
  USING (public.is_active_staff_member(business_id));

DROP POLICY IF EXISTS wmg_settings_upsert_admin ON public.wholesale_market_settings;
CREATE POLICY wmg_settings_upsert_admin ON public.wholesale_market_settings
  FOR ALL TO authenticated
  USING (public.is_business_owner_or_admin(business_id))
  WITH CHECK (public.is_business_owner_or_admin(business_id));

-- -----------------------------------------------------------------------------
-- 7. HARDENED SUPABASE STORAGE BUCKETS & POLICIES
-- Uses public.wmg_safe_uuid() to avoid UUID cast exceptions on unexpected paths.
-- Path convention:
--   directory buckets: <business_id>/<entity_id>/<filename>
--   private buckets:   <business_id>/<user_id>/<filename>
-- -----------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public)
VALUES
  ('market-images', 'market-images', true),
  ('supplier-images', 'supplier-images', true),
  ('user-market-notes', 'user-market-notes', false),
  ('shopping-bills', 'shopping-bills', false),
  ('shopping-attachments', 'shopping-attachments', false)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS wmg_dir_img_read ON storage.objects;
CREATE POLICY wmg_dir_img_read ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id IN ('market-images', 'supplier-images')
    AND public.is_active_staff_member(public.wmg_safe_uuid(split_part(name, '/', 1)))
  );

DROP POLICY IF EXISTS wmg_dir_img_write ON storage.objects;
CREATE POLICY wmg_dir_img_write ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id IN ('market-images', 'supplier-images')
    AND (
      public.is_business_owner_or_admin(public.wmg_safe_uuid(split_part(name, '/', 1)))
      OR public.has_module_permission(public.wmg_safe_uuid(split_part(name, '/', 1)), 'wholesale_market_guide', 'create')
    )
  );

DROP POLICY IF EXISTS wmg_dir_img_delete ON storage.objects;
CREATE POLICY wmg_dir_img_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id IN ('market-images', 'supplier-images')
    AND (
      public.is_business_owner_or_admin(public.wmg_safe_uuid(split_part(name, '/', 1)))
      OR public.has_module_permission(public.wmg_safe_uuid(split_part(name, '/', 1)), 'wholesale_market_guide', 'delete')
    )
  );

DROP POLICY IF EXISTS wmg_private_obj_read ON storage.objects;
CREATE POLICY wmg_private_obj_read ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id IN ('user-market-notes', 'shopping-bills', 'shopping-attachments')
    AND public.is_active_staff_member(public.wmg_safe_uuid(split_part(name, '/', 1)))
    AND (
      split_part(name, '/', 2) = auth.uid()::TEXT
      OR public.is_business_owner_or_admin(public.wmg_safe_uuid(split_part(name, '/', 1)))
    )
  );

DROP POLICY IF EXISTS wmg_private_obj_write ON storage.objects;
CREATE POLICY wmg_private_obj_write ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id IN ('user-market-notes', 'shopping-bills', 'shopping-attachments')
    AND split_part(name, '/', 2) = auth.uid()::TEXT
    AND public.is_active_staff_member(public.wmg_safe_uuid(split_part(name, '/', 1)))
  );

DROP POLICY IF EXISTS wmg_private_obj_delete ON storage.objects;
CREATE POLICY wmg_private_obj_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id IN ('user-market-notes', 'shopping-bills', 'shopping-attachments')
    AND public.is_active_staff_member(public.wmg_safe_uuid(split_part(name, '/', 1)))
    AND (
      split_part(name, '/', 2) = auth.uid()::TEXT
      OR public.is_business_owner_or_admin(public.wmg_safe_uuid(split_part(name, '/', 1)))
    )
  );

-- -----------------------------------------------------------------------------
-- 8. UPDATED_AT & APPEND-ONLY TRIGGERS
-- -----------------------------------------------------------------------------

DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOR tbl IN
    SELECT unnest(ARRAY[
      'wholesale_markets',
      'wholesale_market_categories',
      'wholesale_market_products',
      'wholesale_market_routes',
      'wholesale_market_hours',
      'wholesale_market_suppliers',
      'wholesale_market_reviews',
      'wholesale_user_market_notes',
      'wholesale_user_supplier_notes',
      'wholesale_shopping_trips',
      'wholesale_market_settings'
    ])
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_wmg_updated_at ON public.%I', tbl);
    EXECUTE format(
      'CREATE TRIGGER trg_wmg_updated_at BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.wmg_set_updated_at()',
      tbl
    );
  END LOOP;
END $$;

DROP TRIGGER IF EXISTS trg_wmg_price_history_immutable ON public.wholesale_market_price_history;
CREATE TRIGGER trg_wmg_price_history_immutable
  BEFORE UPDATE ON public.wholesale_market_price_history
  FOR EACH ROW
  EXECUTE FUNCTION public.wmg_prevent_price_history_update();
