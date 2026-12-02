-- ============================================================================
-- PROTIVA / AMAR DOKAN PRO
-- Additive Migration: Complete Realtime Publication & Store Clock Format
-- Safe, idempotent, zero destructive operations.
-- ============================================================================

-- 1. Optional 12h/24h header clock display preference per store
ALTER TABLE public.businesses
  ADD COLUMN IF NOT EXISTS clock_format TEXT NOT NULL DEFAULT '12h';

-- 2. Ensure supabase_realtime publication exists and publishes all core operational tables
DO $$
DECLARE
  v_table TEXT;
  v_tables TEXT[] := ARRAY[
    'businesses',
    'branches',
    'categories',
    'products',
    'product_variants',
    'product_colors',
    'product_images',
    'customers',
    'customer_transactions',
    'suppliers',
    'supplier_transactions',
    'accounts',
    'account_transactions',
    'expenses',
    'sales',
    'sale_items',
    'sale_payments',
    'sale_returns',
    'purchases',
    'purchase_items',
    'stock_movements',
    'stock_transfers',
    'combo_offers',
    'combo_offer_items',
    'combo_offer_usage',
    'marketplace_combo_orders',
    'installment_agreements',
    'installment_payments',
    'employees',
    'user_roles',
    'role_permissions',
    'below_floor_sale_approvals'
  ];
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    CREATE PUBLICATION supabase_realtime;
  END IF;

  FOREACH v_table IN ARRAY v_tables LOOP
    IF EXISTS (
      SELECT 1
      FROM information_schema.tables
      WHERE table_schema = 'public'
        AND table_name = v_table
    ) THEN
      IF NOT EXISTS (
        SELECT 1
        FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = v_table
      ) THEN
        BEGIN
          EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', v_table);
        EXCEPTION
          WHEN duplicate_object THEN NULL;
          WHEN insufficient_privilege THEN NULL;
        END;
      END IF;
    END IF;
  END LOOP;
END $$;
