-- =============================================================================
-- PROTIVA — WHOLESALE MARKET GUIDE MODULE MIGRATION (NON-DESTRUCTIVE / ADDITIVE)
-- Migration: 20261221_wholesale_market_guide_module.sql
--
-- SAFETY GUARANTEES:
--   - Zero DROP, DELETE, TRUNCATE, or destructive alteration of existing tables.
--   - Does NOT touch public.suppliers (used by POS/Purchases) or any ERP table.
--   - All new tables are prefixed with wholesale_* for clean isolation.
--   - Strict Row Level Security (RLS) enabled on every table.
--   - Storage buckets configured with private owner-scoped policies for notes/bills.
--   - Do NOT seed fabricated market addresses, prices, phone numbers, or coordinates.
--
-- NOTE: Review and execute in Supabase SQL Editor. Do not run automatically.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. CORE DIRECTORY TABLES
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

-- Duplicate prevention within a business (name + district case-insensitive)
CREATE UNIQUE INDEX IF NOT EXISTS idx_wmg_markets_unique_name_district
  ON public.wholesale_markets (business_id, lower(btrim(name)), lower(btrim(district)));

CREATE UNIQUE INDEX IF NOT EXISTS idx_wmg_markets_unique_code
  ON public.wholesale_markets (business_id, upper(btrim(market_code)))
  WHERE market_code IS NOT NULL AND btrim(market_code) <> '';

CREATE INDEX IF NOT EXISTS idx_wmg_markets_business_status
  ON public.wholesale_markets (business_id, status);
CREATE INDEX IF NOT EXISTS idx_wmg_markets_division_district
  ON public.wholesale_markets (business_id, division, district);

-- Unlimited Admin-managed product categories / subcategories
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

-- Many-to-many link: markets <-> product categories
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

-- Market Products (explicitly saved market-product records)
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

-- Multiple saved transport routes per market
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

-- Opening hours (all 7 days + holiday/closure notes)
CREATE TABLE IF NOT EXISTS public.wholesale_market_hours (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  market_id UUID NOT NULL REFERENCES public.wholesale_markets(id) ON DELETE CASCADE,
  day_of_week SMALLINT NOT NULL CHECK (day_of_week >= 0 AND day_of_week <= 6), -- 0=Sunday ... 6=Saturday
  opening_time TIME,
  closing_time TIME,
  is_closed BOOLEAN NOT NULL DEFAULT FALSE,
  special_holiday_note TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (market_id, day_of_week)
);

CREATE INDEX IF NOT EXISTS idx_wmg_hours_market ON public.wholesale_market_hours (market_id);

-- Wholesale Market Suppliers (isolated from POS/Purchases public.suppliers)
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

-- Many-to-many: suppliers <-> market products / categories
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

-- Market images gallery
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

CREATE INDEX IF NOT EXISTS idx_wmg_images_market ON public.wholesale_market_images (market_id, sort_order);

-- Market reviews (private per business, user-authored)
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

CREATE INDEX IF NOT EXISTS idx_wmg_reviews_market ON public.wholesale_market_reviews (market_id, created_at DESC);

-- Append-only Wholesale Price History (NEVER overwrite previous verified records)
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

-- Private favorites (markets, products, suppliers)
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

-- Personal market notes (private to owner + authorized business admins)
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

-- Personal supplier notes (private to owner + authorized business admins)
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

-- Shopping trips / plans (separate from PROTIVA Purchases & Inventory)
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

-- Shopping trip line items (Item Total = Quantity * Purchase Price)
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

CREATE INDEX IF NOT EXISTS idx_wmg_shopping_items_trip ON public.wholesale_shopping_items (trip_id);

-- Private attachments for shopping bills / notes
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

CREATE INDEX IF NOT EXISTS idx_wmg_attachments_trip ON public.wholesale_shopping_attachments (trip_id);
CREATE INDEX IF NOT EXISTS idx_wmg_attachments_note ON public.wholesale_shopping_attachments (note_id);

-- Per-business non-secret module preferences (NO API keys stored here)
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
-- 3. ENABLE ROW LEVEL SECURITY ON ALL TABLES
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
-- 4. RLS POLICIES (BUSINESS-SCOPED + STRICT ADMIN/OWNER ENFORCEMENT)
-- -----------------------------------------------------------------------------

-- Shared directory tables: Active business staff can READ; Owner/Admin can INSERT/UPDATE/DELETE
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
      'CREATE POLICY wmg_insert_admin ON public.%I FOR INSERT TO authenticated WITH CHECK (public.is_business_owner_or_admin(business_id))',
      tbl
    );
    EXECUTE format('DROP POLICY IF EXISTS wmg_update_admin ON public.%I', tbl);
    EXECUTE format(
      'CREATE POLICY wmg_update_admin ON public.%I FOR UPDATE TO authenticated USING (public.is_business_owner_or_admin(business_id)) WITH CHECK (public.is_business_owner_or_admin(business_id))',
      tbl
    );
    EXECUTE format('DROP POLICY IF EXISTS wmg_delete_admin ON public.%I', tbl);
    EXECUTE format(
      'CREATE POLICY wmg_delete_admin ON public.%I FOR DELETE TO authenticated USING (public.is_business_owner_or_admin(business_id))',
      tbl
    );
  END LOOP;
END $$;

-- Append-only Price History: Active staff can SELECT and INSERT; NO UPDATE; only Admin may DELETE if needed
DROP POLICY IF EXISTS wmg_price_select_member ON public.wholesale_market_price_history;
CREATE POLICY wmg_price_select_member ON public.wholesale_market_price_history
  FOR SELECT TO authenticated
  USING (public.is_active_staff_member(business_id));

DROP POLICY IF EXISTS wmg_price_insert_member ON public.wholesale_market_price_history;
CREATE POLICY wmg_price_insert_member ON public.wholesale_market_price_history
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_business_owner_or_admin(business_id)
    OR (
      public.is_active_staff_member(business_id)
      AND price_type = 'indicative'
      AND recorded_by = auth.uid()
    )
  );

-- Market Reviews: Staff read; author inserts/updates/deletes own; Admin may delete moderation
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

-- Strictly private favorites (ONLY owner user_id)
DROP POLICY IF EXISTS wmg_favorites_all_own ON public.wholesale_user_favorites;
CREATE POLICY wmg_favorites_all_own ON public.wholesale_user_favorites
  FOR ALL TO authenticated
  USING (public.is_active_staff_member(business_id) AND user_id = auth.uid())
  WITH CHECK (public.is_active_staff_member(business_id) AND user_id = auth.uid());

-- Personal Notes & Shopping Records: owner user_id + authorized business admins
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

-- Module Settings: staff read, Owner/Admin manage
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
-- 5. SUPABASE STORAGE BUCKETS & POLICIES
-- Public read for directory photos; strictly private owner-scoped for notes/bills
-- Folder convention: <business_id>/<user_id>/<filename> for private buckets
--                    <business_id>/<entity_id>/<filename> for directory buckets
-- -----------------------------------------------------------------------------

INSERT INTO storage.buckets (id, name, public)
VALUES
  ('market-images', 'market-images', true),
  ('supplier-images', 'supplier-images', true),
  ('user-market-notes', 'user-market-notes', false),
  ('shopping-bills', 'shopping-bills', false),
  ('shopping-attachments', 'shopping-attachments', false)
ON CONFLICT (id) DO NOTHING;

-- Public directory images: authenticated read, business admin write/delete
DROP POLICY IF EXISTS wmg_dir_img_read ON storage.objects;
CREATE POLICY wmg_dir_img_read ON storage.objects
  FOR SELECT TO authenticated
  USING (bucket_id IN ('market-images', 'supplier-images'));

DROP POLICY IF EXISTS wmg_dir_img_write ON storage.objects;
CREATE POLICY wmg_dir_img_write ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id IN ('market-images', 'supplier-images')
    AND public.is_business_owner_or_admin(NULLIF(split_part(name, '/', 1), '')::UUID)
  );

DROP POLICY IF EXISTS wmg_dir_img_delete ON storage.objects;
CREATE POLICY wmg_dir_img_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id IN ('market-images', 'supplier-images')
    AND public.is_business_owner_or_admin(NULLIF(split_part(name, '/', 1), '')::UUID)
  );

-- Private user notes/bills/attachments: path format <business_id>/<user_id>/<file>
DROP POLICY IF EXISTS wmg_private_obj_read ON storage.objects;
CREATE POLICY wmg_private_obj_read ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id IN ('user-market-notes', 'shopping-bills', 'shopping-attachments')
    AND (
      split_part(name, '/', 2) = auth.uid()::TEXT
      OR public.is_business_owner_or_admin(NULLIF(split_part(name, '/', 1), '')::UUID)
    )
  );

DROP POLICY IF EXISTS wmg_private_obj_write ON storage.objects;
CREATE POLICY wmg_private_obj_write ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id IN ('user-market-notes', 'shopping-bills', 'shopping-attachments')
    AND split_part(name, '/', 2) = auth.uid()::TEXT
    AND public.is_active_staff_member(NULLIF(split_part(name, '/', 1), '')::UUID)
  );

DROP POLICY IF EXISTS wmg_private_obj_delete ON storage.objects;
CREATE POLICY wmg_private_obj_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id IN ('user-market-notes', 'shopping-bills', 'shopping-attachments')
    AND (
      split_part(name, '/', 2) = auth.uid()::TEXT
      OR public.is_business_owner_or_admin(NULLIF(split_part(name, '/', 1), '')::UUID)
    )
  );

-- -----------------------------------------------------------------------------
-- 6. TRIGGER: AUTO-UPDATE updated_at & PROTECT APPEND-ONLY PRICE HISTORY
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.wmg_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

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

-- Prevent silent overwriting of recorded wholesale prices
CREATE OR REPLACE FUNCTION public.wmg_prevent_price_history_update()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Wholesale price history is append-only. Insert a new price record instead of modifying existing history.';
END;
$$;

DROP TRIGGER IF EXISTS trg_wmg_price_history_immutable ON public.wholesale_market_price_history;
CREATE TRIGGER trg_wmg_price_history_immutable
  BEFORE UPDATE ON public.wholesale_market_price_history
  FOR EACH ROW
  EXECUTE FUNCTION public.wmg_prevent_price_history_update();
