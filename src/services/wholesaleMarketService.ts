import {
  formatSupabaseError,
  getFreshAccessToken,
  isSupabaseConfigured,
  supabase,
} from '../lib/supabase';
import type {
  WholesaleFavoriteEntityType,
  WholesaleMapsStatus,
  WholesaleMarket,
  WholesaleMarketCategory,
  WholesaleMarketHours,
  WholesaleMarketImage,
  WholesaleMarketProduct,
  WholesaleMarketRoute,
  WholesaleMarketSettings,
  WholesaleMarketSnapshot,
  WholesaleMarketSupplier,
  WholesalePriceHistoryEntry,
  WholesaleShoppingItem,
  WholesaleShoppingTrip,
  WholesaleTransportType,
  WholesaleUserFavorite,
  WholesaleUserMarketNote,
  WholesaleUserSupplierNote,
} from '../types/wholesaleMarket';
import { calculateTripExpenseTotals, mapTransportToRestTravelMode } from '../utils/wholesaleMarketUtils';

const EMPTY_SNAPSHOT: WholesaleMarketSnapshot = {
  markets: [],
  categories: [],
  categoryLinks: [],
  products: [],
  routes: [],
  hours: [],
  suppliers: [],
  images: [],
  priceHistory: [],
  favorites: [],
  marketNotes: [],
  supplierNotes: [],
  shoppingTrips: [],
  settings: null,
};

function isMissingSchemaError(err: unknown): boolean {
  const msg = String((err as { message?: string; code?: string })?.message || err || '').toLowerCase();
  const code = String((err as { code?: string })?.code || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache')
  );
}

// ============================================================
// MAPPERS (snake_case DB -> camelCase TS)
// ============================================================

function mapMarket(r: any): WholesaleMarket {
  return {
    id: r.id,
    businessId: r.business_id,
    name: r.name,
    altName: r.alt_name,
    marketCode: r.market_code,
    division: r.division,
    district: r.district,
    areaLocality: r.area_locality,
    fullAddress: r.full_address,
    postalCode: r.postal_code,
    latitude: r.latitude !== null && r.latitude !== undefined ? Number(r.latitude) : null,
    longitude: r.longitude !== null && r.longitude !== undefined ? Number(r.longitude) : null,
    googleMapsUrl: r.google_maps_url,
    description: r.description,
    marketType: r.market_type || 'wholesale',
    contactPhone: r.contact_phone,
    contactEmail: r.contact_email,
    contactWebsite: r.contact_website,
    transportInfo: r.transport_info,
    adminNotes: r.admin_notes,
    status: r.status || 'active',
    closureNotice: r.closure_notice,
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapCategory(r: any): WholesaleMarketCategory {
  return {
    id: r.id,
    businessId: r.business_id,
    parentId: r.parent_id,
    name: r.name,
    slug: r.slug,
    description: r.description,
    iconName: r.icon_name,
    sortOrder: Number(r.sort_order || 0),
    isActive: r.is_active !== false,
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapProduct(r: any): WholesaleMarketProduct {
  return {
    id: r.id,
    businessId: r.business_id,
    marketId: r.market_id,
    categoryId: r.category_id,
    productName: r.product_name,
    subcategory: r.subcategory,
    unit: r.unit || 'pcs',
    minOrderQty: r.min_order_qty !== null && r.min_order_qty !== undefined ? Number(r.min_order_qty) : null,
    qualityGrade: r.quality_grade,
    indicativePriceMin:
      r.indicative_price_min !== null && r.indicative_price_min !== undefined
        ? Number(r.indicative_price_min)
        : null,
    indicativePriceMax:
      r.indicative_price_max !== null && r.indicative_price_max !== undefined
        ? Number(r.indicative_price_max)
        : null,
    priceStatus: r.price_status === 'verified' ? 'verified' : 'indicative',
    notes: r.notes,
    isActive: r.is_active !== false,
    lastVerifiedAt: r.last_verified_at,
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapRoute(r: any): WholesaleMarketRoute {
  return {
    id: r.id,
    businessId: r.business_id,
    marketId: r.market_id,
    routeName: r.route_name,
    startingPoint: r.starting_point,
    destination: r.destination,
    transportType: r.transport_type || 'bus',
    stepByStepInstructions: r.step_by_step_instructions,
    estimatedDistanceKm:
      r.estimated_distance_km !== null && r.estimated_distance_km !== undefined
        ? Number(r.estimated_distance_km)
        : null,
    travelTimeMinutes:
      r.travel_time_minutes !== null && r.travel_time_minutes !== undefined
        ? Number(r.travel_time_minutes)
        : null,
    estimatedTransportCost:
      r.estimated_transport_cost !== null && r.estimated_transport_cost !== undefined
        ? Number(r.estimated_transport_cost)
        : null,
    notes: r.notes,
    sourceType: r.source_type === 'google_routes_api' ? 'google_routes_api' : 'manual',
    lastVerifiedDate: r.last_verified_date,
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapHours(r: any): WholesaleMarketHours {
  return {
    id: r.id,
    businessId: r.business_id,
    marketId: r.market_id,
    dayOfWeek: Number(r.day_of_week),
    openingTime: r.opening_time ? String(r.opening_time).slice(0, 5) : null,
    closingTime: r.closing_time ? String(r.closing_time).slice(0, 5) : null,
    isClosed: Boolean(r.is_closed),
    specialHolidayNote: r.special_holiday_note,
    updatedAt: r.updated_at,
  };
}

function mapSupplier(r: any): WholesaleMarketSupplier {
  return {
    id: r.id,
    businessId: r.business_id,
    marketId: r.market_id,
    name: r.name,
    shopName: r.shop_name,
    floorOrStall: r.floor_or_stall,
    phone: r.phone,
    whatsapp: r.whatsapp,
    email: r.email,
    address: r.address,
    specialties: r.specialties,
    notes: r.notes,
    rating: r.rating !== null && r.rating !== undefined ? Number(r.rating) : null,
    imageUrl: r.image_url,
    status: r.status === 'inactive' ? 'inactive' : 'active',
    createdBy: r.created_by,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapImage(r: any): WholesaleMarketImage {
  return {
    id: r.id,
    businessId: r.business_id,
    marketId: r.market_id,
    imageUrl: r.image_url,
    storagePath: r.storage_path,
    caption: r.caption,
    isCover: Boolean(r.is_cover),
    sortOrder: Number(r.sort_order || 0),
    uploadedBy: r.uploaded_by,
    createdAt: r.created_at,
  };
}

function mapPriceEntry(r: any): WholesalePriceHistoryEntry {
  return {
    id: r.id,
    businessId: r.business_id,
    marketId: r.market_id,
    productId: r.product_id,
    supplierId: r.supplier_id,
    productName: r.product_name,
    unit: r.unit || 'pcs',
    recordedPrice: Number(r.recorded_price || 0),
    minOrderQty: r.min_order_qty !== null && r.min_order_qty !== undefined ? Number(r.min_order_qty) : null,
    priceType: r.price_type === 'verified' ? 'verified' : 'indicative',
    qualityNote: r.quality_note,
    sourceNote: r.source_note,
    recordedDate: r.recorded_date,
    recordedBy: r.recorded_by,
    createdAt: r.created_at,
  };
}

function mapFavorite(r: any): WholesaleUserFavorite {
  return {
    id: r.id,
    businessId: r.business_id,
    userId: r.user_id,
    entityType: r.entity_type,
    entityId: r.entity_id,
    createdAt: r.created_at,
  };
}

function mapMarketNote(r: any): WholesaleUserMarketNote {
  return {
    id: r.id,
    businessId: r.business_id,
    userId: r.user_id,
    marketId: r.market_id,
    title: r.title,
    content: r.content,
    rating: r.rating !== null && r.rating !== undefined ? Number(r.rating) : null,
    reminderDate: r.reminder_date,
    attachmentPaths: Array.isArray(r.attachment_paths) ? r.attachment_paths : [],
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapSupplierNote(r: any): WholesaleUserSupplierNote {
  return {
    id: r.id,
    businessId: r.business_id,
    userId: r.user_id,
    supplierId: r.supplier_id,
    note: r.note,
    rating: r.rating !== null && r.rating !== undefined ? Number(r.rating) : null,
    reminderDate: r.reminder_date,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function mapShoppingItem(r: any): WholesaleShoppingItem {
  const quantity = Number(r.quantity || 0);
  const purchasePrice = Number(r.purchase_price || 0);
  return {
    id: r.id,
    businessId: r.business_id,
    tripId: r.trip_id,
    userId: r.user_id,
    productId: r.product_id,
    supplierId: r.supplier_id,
    productName: r.product_name,
    supplierNameSnapshot: r.supplier_name_snapshot,
    unit: r.unit || 'pcs',
    quantity,
    purchasePrice,
    itemTotal:
      r.item_total !== null && r.item_total !== undefined
        ? Number(r.item_total)
        : Math.round(quantity * purchasePrice * 100) / 100,
    notes: r.notes,
    createdAt: r.created_at,
  };
}

function mapShoppingTrip(r: any, itemsByTrip: Map<string, WholesaleShoppingItem[]>): WholesaleShoppingTrip {
  return {
    id: r.id,
    businessId: r.business_id,
    userId: r.user_id,
    marketId: r.market_id,
    marketNameSnapshot: r.market_name_snapshot,
    tripTitle: r.trip_title,
    tripDate: r.trip_date,
    status: r.status || 'completed',
    productTotal: Number(r.product_total || 0),
    transportCost: Number(r.transport_cost || 0),
    foodCost: Number(r.food_cost || 0),
    otherCost: Number(r.other_cost || 0),
    totalExpense: Number(r.total_expense || 0),
    notes: r.notes,
    convertedPurchaseId: r.converted_purchase_id,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    items: itemsByTrip.get(r.id) || [],
  };
}

function mapSettings(r: any): WholesaleMarketSettings {
  return {
    id: r.id,
    businessId: r.business_id,
    defaultDivision: r.default_division,
    defaultDistrict: r.default_district,
    defaultOriginAddress: r.default_origin_address,
    defaultTransportMode: r.default_transport_mode || 'bus',
    currencySymbol: r.currency_symbol || '৳',
    defaultPageSize: ([8, 12, 24, 48].includes(Number(r.default_page_size))
      ? Number(r.default_page_size)
      : 12) as 8 | 12 | 24 | 48,
    showIndicativePrices: r.show_indicative_prices !== false,
    exportIncludeNotes: Boolean(r.export_include_notes),
    updatedAt: r.updated_at,
  };
}

// ============================================================
// FULL SNAPSHOT LOADER
// ============================================================

export async function fetchWholesaleMarketSnapshot(
  businessId: string,
  userId?: string | null
): Promise<WholesaleMarketSnapshot> {
  if (!isSupabaseConfigured || !businessId) {
    return { ...EMPTY_SNAPSHOT };
  }

  try {
    const [
      marketsRes,
      catsRes,
      linksRes,
      prodsRes,
      routesRes,
      hoursRes,
      suppliersRes,
      imagesRes,
      priceRes,
      favRes,
      notesRes,
      supNotesRes,
      tripsRes,
      itemsRes,
      settingsRes,
    ] = await Promise.all([
      supabase
        .from('wholesale_markets')
        .select('*')
        .eq('business_id', businessId)
        .order('created_at', { ascending: false }),
      supabase
        .from('wholesale_market_categories')
        .select('*')
        .eq('business_id', businessId)
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true }),
      supabase
        .from('wholesale_market_category_links')
        .select('market_id, category_id')
        .eq('business_id', businessId),
      supabase
        .from('wholesale_market_products')
        .select('*')
        .eq('business_id', businessId)
        .order('created_at', { ascending: false }),
      supabase
        .from('wholesale_market_routes')
        .select('*')
        .eq('business_id', businessId)
        .order('created_at', { ascending: false }),
      supabase
        .from('wholesale_market_hours')
        .select('*')
        .eq('business_id', businessId)
        .order('day_of_week', { ascending: true }),
      supabase
        .from('wholesale_market_suppliers')
        .select('*')
        .eq('business_id', businessId)
        .order('created_at', { ascending: false }),
      supabase
        .from('wholesale_market_images')
        .select('*')
        .eq('business_id', businessId)
        .order('sort_order', { ascending: true }),
      supabase
        .from('wholesale_market_price_history')
        .select('*')
        .eq('business_id', businessId)
        .order('recorded_date', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(1000),
      userId
        ? supabase
            .from('wholesale_user_favorites')
            .select('*')
            .eq('business_id', businessId)
            .eq('user_id', userId)
        : Promise.resolve({ data: [], error: null }),
      supabase
        .from('wholesale_user_market_notes')
        .select('*')
        .eq('business_id', businessId)
        .order('created_at', { ascending: false }),
      supabase
        .from('wholesale_user_supplier_notes')
        .select('*')
        .eq('business_id', businessId)
        .order('created_at', { ascending: false }),
      supabase
        .from('wholesale_shopping_trips')
        .select('*')
        .eq('business_id', businessId)
        .order('trip_date', { ascending: false })
        .order('created_at', { ascending: false }),
      supabase
        .from('wholesale_shopping_items')
        .select('*')
        .eq('business_id', businessId)
        .order('created_at', { ascending: true }),
      supabase
        .from('wholesale_market_settings')
        .select('*')
        .eq('business_id', businessId)
        .maybeSingle(),
    ]);

    const firstError = [
      marketsRes.error,
      catsRes.error,
      linksRes.error,
      prodsRes.error,
      routesRes.error,
      hoursRes.error,
      suppliersRes.error,
      imagesRes.error,
      priceRes.error,
      favRes.error,
      notesRes.error,
      supNotesRes.error,
      tripsRes.error,
      itemsRes.error,
      settingsRes.error,
    ].find(Boolean);

    if (firstError && isMissingSchemaError(firstError)) {
      return {
        ...EMPTY_SNAPSHOT,
        schemaMissing: true,
        schemaErrorMessage:
          'Wholesale Market Guide database tables are not applied yet in Supabase. Apply migration 20261221_wholesale_market_guide_module.sql to enable cloud persistence.',
      };
    }

    if (firstError) {
      throw new Error(formatSupabaseError(firstError, 'Failed to load Wholesale Market Guide data.'));
    }

    const categoryLinks = (linksRes.data || []).map((l: any) => ({
      marketId: l.market_id as string,
      categoryId: l.category_id as string,
    }));
    const catIdsByMarket = new Map<string, string[]>();
    for (const link of categoryLinks) {
      const list = catIdsByMarket.get(link.marketId) || [];
      list.push(link.categoryId);
      catIdsByMarket.set(link.marketId, list);
    }

    const images = (imagesRes.data || []).map(mapImage);
    const imagesByMarket = new Map<string, WholesaleMarketImage[]>();
    for (const img of images) {
      const list = imagesByMarket.get(img.marketId) || [];
      list.push(img);
      imagesByMarket.set(img.marketId, list);
    }

    const hours = (hoursRes.data || []).map(mapHours);
    const hoursByMarket = new Map<string, WholesaleMarketHours[]>();
    for (const h of hours) {
      const list = hoursByMarket.get(h.marketId) || [];
      list.push(h);
      hoursByMarket.set(h.marketId, list);
    }

    const markets = (marketsRes.data || []).map((r: any) => ({
      ...mapMarket(r),
      categoryIds: catIdsByMarket.get(r.id) || [],
      images: imagesByMarket.get(r.id) || [],
      hours: hoursByMarket.get(r.id) || [],
    }));

    const itemsByTrip = new Map<string, WholesaleShoppingItem[]>();
    for (const r of itemsRes.data || []) {
      const mapped = mapShoppingItem(r);
      const list = itemsByTrip.get(mapped.tripId) || [];
      list.push(mapped);
      itemsByTrip.set(mapped.tripId, list);
    }

    return {
      markets,
      categories: (catsRes.data || []).map(mapCategory),
      categoryLinks,
      products: (prodsRes.data || []).map(mapProduct),
      routes: (routesRes.data || []).map(mapRoute),
      hours,
      suppliers: (suppliersRes.data || []).map(mapSupplier),
      images,
      priceHistory: (priceRes.data || []).map(mapPriceEntry),
      favorites: (favRes.data || []).map(mapFavorite),
      marketNotes: (notesRes.data || []).map(mapMarketNote),
      supplierNotes: (supNotesRes.data || []).map(mapSupplierNote),
      shoppingTrips: (tripsRes.data || []).map((t: any) => mapShoppingTrip(t, itemsByTrip)),
      settings: settingsRes.data ? mapSettings(settingsRes.data) : null,
    };
  } catch (err) {
    if (isMissingSchemaError(err)) {
      return {
        ...EMPTY_SNAPSHOT,
        schemaMissing: true,
        schemaErrorMessage:
          'Wholesale Market Guide database tables are not applied yet in Supabase. Apply migration 20261221_wholesale_market_guide_module.sql to enable cloud persistence.',
      };
    }
    throw err;
  }
}

// ============================================================
// MARKETS CRUD
// ============================================================

export interface SaveMarketInput {
  id?: string;
  businessId: string;
  createdBy?: string | null;
  name: string;
  altName?: string;
  marketCode?: string;
  division: string;
  district: string;
  areaLocality?: string;
  fullAddress: string;
  postalCode?: string;
  latitude?: number | null;
  longitude?: number | null;
  googleMapsUrl?: string;
  description?: string;
  marketType: WholesaleMarket['marketType'];
  contactPhone?: string;
  contactEmail?: string;
  contactWebsite?: string;
  transportInfo?: string;
  adminNotes?: string;
  status: WholesaleMarket['status'];
  closureNotice?: string;
  categoryIds?: string[];
}

export async function saveWholesaleMarket(input: SaveMarketInput): Promise<WholesaleMarket> {
  const payload = {
    business_id: input.businessId,
    name: input.name.trim(),
    alt_name: input.altName?.trim() || null,
    market_code: input.marketCode?.trim() ? input.marketCode.trim().toUpperCase() : null,
    division: input.division.trim(),
    district: input.district.trim(),
    area_locality: input.areaLocality?.trim() || null,
    full_address: input.fullAddress.trim(),
    postal_code: input.postalCode?.trim() || null,
    latitude: input.latitude !== undefined && input.latitude !== null ? Number(input.latitude) : null,
    longitude: input.longitude !== undefined && input.longitude !== null ? Number(input.longitude) : null,
    google_maps_url: input.googleMapsUrl?.trim() || null,
    description: input.description?.trim() || null,
    market_type: input.marketType,
    contact_phone: input.contactPhone?.trim() || null,
    contact_email: input.contactEmail?.trim() || null,
    contact_website: input.contactWebsite?.trim() || null,
    transport_info: input.transportInfo?.trim() || null,
    admin_notes: input.adminNotes?.trim() || null,
    status: input.status,
    closure_notice: input.closureNotice?.trim() || null,
    ...(input.id ? {} : { created_by: input.createdBy || null }),
  };

  const query = input.id
    ? supabase.from('wholesale_markets').update(payload).eq('id', input.id).eq('business_id', input.businessId)
    : supabase.from('wholesale_markets').insert(payload);

  const { data, error } = await query.select().single();
  if (error) {
    throw new Error(formatSupabaseError(error, 'Failed to save wholesale market.'));
  }

  const saved = mapMarket(data);

  if (Array.isArray(input.categoryIds)) {
    await supabase
      .from('wholesale_market_category_links')
      .delete()
      .eq('market_id', saved.id)
      .eq('business_id', input.businessId);
    if (input.categoryIds.length > 0) {
      const links = input.categoryIds.map(categoryId => ({
        business_id: input.businessId,
        market_id: saved.id,
        category_id: categoryId,
      }));
      const { error: linkErr } = await supabase.from('wholesale_market_category_links').insert(links);
      if (linkErr) {
        throw new Error(formatSupabaseError(linkErr, 'Saved market, but failed to assign categories.'));
      }
    }
    saved.categoryIds = input.categoryIds;
  }

  return saved;
}

export async function toggleWholesaleMarketStatus(
  businessId: string,
  marketId: string,
  status: WholesaleMarket['status']
): Promise<void> {
  const { error } = await supabase
    .from('wholesale_markets')
    .update({ status })
    .eq('id', marketId)
    .eq('business_id', businessId);
  if (error) throw new Error(formatSupabaseError(error, 'Failed to update market status.'));
}

export async function deleteWholesaleMarket(businessId: string, marketId: string): Promise<void> {
  const { error } = await supabase
    .from('wholesale_markets')
    .delete()
    .eq('id', marketId)
    .eq('business_id', businessId);
  if (error) throw new Error(formatSupabaseError(error, 'Failed to delete market.'));
}

// ============================================================
// OPENING HOURS
// ============================================================

export async function saveMarketHours(
  businessId: string,
  marketId: string,
  days: Array<{
    dayOfWeek: number;
    openingTime: string | null;
    closingTime: string | null;
    isClosed: boolean;
    specialHolidayNote?: string | null;
  }>
): Promise<WholesaleMarketHours[]> {
  const rows = days.map(d => ({
    business_id: businessId,
    market_id: marketId,
    day_of_week: d.dayOfWeek,
    opening_time: d.isClosed ? null : d.openingTime || null,
    closing_time: d.isClosed ? null : d.closingTime || null,
    is_closed: d.isClosed,
    special_holiday_note: d.specialHolidayNote?.trim() || null,
  }));

  const { data, error } = await supabase
    .from('wholesale_market_hours')
    .upsert(rows, { onConflict: 'market_id,day_of_week' })
    .select();
  if (error) throw new Error(formatSupabaseError(error, 'Failed to save opening hours.'));
  return (data || []).map(mapHours);
}

// ============================================================
// CATEGORIES CRUD
// ============================================================

export async function saveWholesaleCategory(input: {
  id?: string;
  businessId: string;
  parentId?: string | null;
  name: string;
  description?: string;
  sortOrder?: number;
  isActive?: boolean;
  createdBy?: string | null;
}): Promise<WholesaleMarketCategory> {
  const payload = {
    business_id: input.businessId,
    parent_id: input.parentId || null,
    name: input.name.trim(),
    slug: input.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''),
    description: input.description?.trim() || null,
    sort_order: Number(input.sortOrder || 0),
    is_active: input.isActive !== false,
    ...(input.id ? {} : { created_by: input.createdBy || null }),
  };

  const query = input.id
    ? supabase
        .from('wholesale_market_categories')
        .update(payload)
        .eq('id', input.id)
        .eq('business_id', input.businessId)
    : supabase.from('wholesale_market_categories').insert(payload);

  const { data, error } = await query.select().single();
  if (error) throw new Error(formatSupabaseError(error, 'Failed to save product category.'));
  return mapCategory(data);
}

export async function deleteWholesaleCategory(businessId: string, categoryId: string): Promise<void> {
  const { error } = await supabase
    .from('wholesale_market_categories')
    .delete()
    .eq('id', categoryId)
    .eq('business_id', businessId);
  if (error) throw new Error(formatSupabaseError(error, 'Failed to delete category.'));
}

// ============================================================
// MARKET PRODUCTS CRUD
// ============================================================

export async function saveWholesaleProduct(input: {
  id?: string;
  businessId: string;
  marketId: string;
  categoryId?: string | null;
  productName: string;
  subcategory?: string;
  unit: string;
  minOrderQty?: number | null;
  qualityGrade?: string;
  indicativePriceMin?: number | null;
  indicativePriceMax?: number | null;
  priceStatus: 'indicative' | 'verified';
  notes?: string;
  isActive?: boolean;
  createdBy?: string | null;
}): Promise<WholesaleMarketProduct> {
  const payload = {
    business_id: input.businessId,
    market_id: input.marketId,
    category_id: input.categoryId || null,
    product_name: input.productName.trim(),
    subcategory: input.subcategory?.trim() || null,
    unit: input.unit.trim() || 'pcs',
    min_order_qty: input.minOrderQty ?? null,
    quality_grade: input.qualityGrade?.trim() || null,
    indicative_price_min: input.indicativePriceMin ?? null,
    indicative_price_max: input.indicativePriceMax ?? null,
    price_status: input.priceStatus,
    notes: input.notes?.trim() || null,
    is_active: input.isActive !== false,
    last_verified_at: input.priceStatus === 'verified' ? new Date().toISOString() : null,
    ...(input.id ? {} : { created_by: input.createdBy || null }),
  };

  const query = input.id
    ? supabase
        .from('wholesale_market_products')
        .update(payload)
        .eq('id', input.id)
        .eq('business_id', input.businessId)
    : supabase.from('wholesale_market_products').insert(payload);

  const { data, error } = await query.select().single();
  if (error) throw new Error(formatSupabaseError(error, 'Failed to save market product.'));
  return mapProduct(data);
}

export async function deleteWholesaleProduct(businessId: string, productId: string): Promise<void> {
  const { error } = await supabase
    .from('wholesale_market_products')
    .delete()
    .eq('id', productId)
    .eq('business_id', businessId);
  if (error) throw new Error(formatSupabaseError(error, 'Failed to delete product.'));
}

// ============================================================
// ROUTES CRUD
// ============================================================

export async function saveWholesaleRoute(input: {
  id?: string;
  businessId: string;
  marketId: string;
  routeName: string;
  startingPoint: string;
  destination: string;
  transportType: WholesaleTransportType;
  stepByStepInstructions?: string;
  estimatedDistanceKm?: number | null;
  travelTimeMinutes?: number | null;
  estimatedTransportCost?: number | null;
  notes?: string;
  sourceType?: 'manual' | 'google_routes_api';
  lastVerifiedDate?: string | null;
  createdBy?: string | null;
}): Promise<WholesaleMarketRoute> {
  const payload = {
    business_id: input.businessId,
    market_id: input.marketId,
    route_name: input.routeName.trim(),
    starting_point: input.startingPoint.trim(),
    destination: input.destination.trim(),
    transport_type: input.transportType,
    step_by_step_instructions: input.stepByStepInstructions?.trim() || null,
    estimated_distance_km: input.estimatedDistanceKm ?? null,
    travel_time_minutes: input.travelTimeMinutes ?? null,
    estimated_transport_cost: input.estimatedTransportCost ?? null,
    notes: input.notes?.trim() || null,
    source_type: input.sourceType || 'manual',
    last_verified_date: input.lastVerifiedDate || null,
    ...(input.id ? {} : { created_by: input.createdBy || null }),
  };

  const query = input.id
    ? supabase
        .from('wholesale_market_routes')
        .update(payload)
        .eq('id', input.id)
        .eq('business_id', input.businessId)
    : supabase.from('wholesale_market_routes').insert(payload);

  const { data, error } = await query.select().single();
  if (error) throw new Error(formatSupabaseError(error, 'Failed to save route.'));
  return mapRoute(data);
}

export async function deleteWholesaleRoute(businessId: string, routeId: string): Promise<void> {
  const { error } = await supabase
    .from('wholesale_market_routes')
    .delete()
    .eq('id', routeId)
    .eq('business_id', businessId);
  if (error) throw new Error(formatSupabaseError(error, 'Failed to delete route.'));
}

// ============================================================
// SUPPLIERS CRUD (isolated from public.suppliers)
// ============================================================

export async function saveWholesaleSupplier(input: {
  id?: string;
  businessId: string;
  marketId?: string | null;
  name: string;
  shopName?: string;
  floorOrStall?: string;
  phone?: string;
  whatsapp?: string;
  email?: string;
  address?: string;
  specialties?: string;
  notes?: string;
  rating?: number | null;
  status?: 'active' | 'inactive';
  createdBy?: string | null;
}): Promise<WholesaleMarketSupplier> {
  const payload = {
    business_id: input.businessId,
    market_id: input.marketId || null,
    name: input.name.trim(),
    shop_name: input.shopName?.trim() || null,
    floor_or_stall: input.floorOrStall?.trim() || null,
    phone: input.phone?.trim() || null,
    whatsapp: input.whatsapp?.trim() || null,
    email: input.email?.trim() || null,
    address: input.address?.trim() || null,
    specialties: input.specialties?.trim() || null,
    notes: input.notes?.trim() || null,
    rating: input.rating ?? null,
    status: input.status || 'active',
    ...(input.id ? {} : { created_by: input.createdBy || null }),
  };

  const query = input.id
    ? supabase
        .from('wholesale_market_suppliers')
        .update(payload)
        .eq('id', input.id)
        .eq('business_id', input.businessId)
    : supabase.from('wholesale_market_suppliers').insert(payload);

  const { data, error } = await query.select().single();
  if (error) throw new Error(formatSupabaseError(error, 'Failed to save wholesale supplier.'));
  return mapSupplier(data);
}

export async function deleteWholesaleSupplier(businessId: string, supplierId: string): Promise<void> {
  const { error } = await supabase
    .from('wholesale_market_suppliers')
    .delete()
    .eq('id', supplierId)
    .eq('business_id', businessId);
  if (error) throw new Error(formatSupabaseError(error, 'Failed to delete supplier.'));
}

// ============================================================
// APPEND-ONLY PRICE HISTORY
// ============================================================

export async function recordWholesalePrice(input: {
  businessId: string;
  marketId: string;
  productId?: string | null;
  supplierId?: string | null;
  productName: string;
  unit: string;
  recordedPrice: number;
  minOrderQty?: number | null;
  priceType: 'indicative' | 'verified';
  qualityNote?: string;
  sourceNote?: string;
  recordedDate: string;
  recordedBy?: string | null;
}): Promise<WholesalePriceHistoryEntry> {
  const { data, error } = await supabase
    .from('wholesale_market_price_history')
    .insert({
      business_id: input.businessId,
      market_id: input.marketId,
      product_id: input.productId || null,
      supplier_id: input.supplierId || null,
      product_name: input.productName.trim(),
      unit: input.unit.trim() || 'pcs',
      recorded_price: Number(input.recordedPrice),
      min_order_qty: input.minOrderQty ?? null,
      price_type: input.priceType,
      quality_note: input.qualityNote?.trim() || null,
      source_note: input.sourceNote?.trim() || null,
      recorded_date: input.recordedDate,
      recorded_by: input.recordedBy || null,
    })
    .select()
    .single();
  if (error) throw new Error(formatSupabaseError(error, 'Failed to record wholesale price.'));
  return mapPriceEntry(data);
}

// ============================================================
// FAVORITES
// ============================================================

export async function toggleWholesaleFavorite(input: {
  businessId: string;
  userId: string;
  entityType: WholesaleFavoriteEntityType;
  entityId: string;
  currentlyFavorited: boolean;
}): Promise<boolean> {
  if (input.currentlyFavorited) {
    const { error } = await supabase
      .from('wholesale_user_favorites')
      .delete()
      .eq('business_id', input.businessId)
      .eq('user_id', input.userId)
      .eq('entity_type', input.entityType)
      .eq('entity_id', input.entityId);
    if (error) throw new Error(formatSupabaseError(error, 'Failed to remove favorite.'));
    return false;
  }

  const { error } = await supabase.from('wholesale_user_favorites').upsert(
    {
      business_id: input.businessId,
      user_id: input.userId,
      entity_type: input.entityType,
      entity_id: input.entityId,
    },
    { onConflict: 'business_id,user_id,entity_type,entity_id' }
  );
  if (error) throw new Error(formatSupabaseError(error, 'Failed to add favorite.'));
  return true;
}

// ============================================================
// PERSONAL NOTES
// ============================================================

export async function saveMarketNote(input: {
  id?: string;
  businessId: string;
  userId: string;
  marketId?: string | null;
  title: string;
  content: string;
  rating?: number | null;
  reminderDate?: string | null;
  attachmentPaths?: string[];
}): Promise<WholesaleUserMarketNote> {
  const payload = {
    business_id: input.businessId,
    user_id: input.userId,
    market_id: input.marketId || null,
    title: input.title.trim(),
    content: input.content.trim(),
    rating: input.rating ?? null,
    reminder_date: input.reminderDate || null,
    ...(input.attachmentPaths ? { attachment_paths: input.attachmentPaths } : {}),
  };

  const query = input.id
    ? supabase
        .from('wholesale_user_market_notes')
        .update(payload)
        .eq('id', input.id)
        .eq('business_id', input.businessId)
    : supabase.from('wholesale_user_market_notes').insert(payload);

  const { data, error } = await query.select().single();
  if (error) throw new Error(formatSupabaseError(error, 'Failed to save shopping note.'));
  return mapMarketNote(data);
}

export async function deleteMarketNote(businessId: string, noteId: string): Promise<void> {
  const { error } = await supabase
    .from('wholesale_user_market_notes')
    .delete()
    .eq('id', noteId)
    .eq('business_id', businessId);
  if (error) throw new Error(formatSupabaseError(error, 'Failed to delete shopping note.'));
}

export async function saveSupplierNote(input: {
  businessId: string;
  userId: string;
  supplierId: string;
  note: string;
  rating?: number | null;
  reminderDate?: string | null;
}): Promise<WholesaleUserSupplierNote> {
  const { data, error } = await supabase
    .from('wholesale_user_supplier_notes')
    .insert({
      business_id: input.businessId,
      user_id: input.userId,
      supplier_id: input.supplierId,
      note: input.note.trim(),
      rating: input.rating ?? null,
      reminder_date: input.reminderDate || null,
    })
    .select()
    .single();
  if (error) throw new Error(formatSupabaseError(error, 'Failed to save supplier note.'));
  return mapSupplierNote(data);
}

// ============================================================
// SHOPPING TRIPS & ITEMS
// ============================================================

export async function saveShoppingTrip(input: {
  id?: string;
  businessId: string;
  userId: string;
  marketId?: string | null;
  marketNameSnapshot?: string | null;
  tripTitle: string;
  tripDate: string;
  status: WholesaleShoppingTrip['status'];
  transportCost: number;
  foodCost: number;
  otherCost: number;
  notes?: string;
  items: Array<{
    productId?: string | null;
    supplierId?: string | null;
    productName: string;
    supplierNameSnapshot?: string | null;
    unit: string;
    quantity: number;
    purchasePrice: number;
    notes?: string;
  }>;
}): Promise<WholesaleShoppingTrip> {
  const totals = calculateTripExpenseTotals({
    items: input.items,
    transportCost: input.transportCost,
    foodCost: input.foodCost,
    otherCost: input.otherCost,
  });

  const payload = {
    business_id: input.businessId,
    user_id: input.userId,
    market_id: input.marketId || null,
    market_name_snapshot: input.marketNameSnapshot || null,
    trip_title: input.tripTitle.trim(),
    trip_date: input.tripDate,
    status: input.status,
    product_total: totals.productTotal,
    transport_cost: totals.transportCost,
    food_cost: totals.foodCost,
    other_cost: totals.otherCost,
    total_expense: totals.totalExpense,
    notes: input.notes?.trim() || null,
  };

  const query = input.id
    ? supabase
        .from('wholesale_shopping_trips')
        .update(payload)
        .eq('id', input.id)
        .eq('business_id', input.businessId)
    : supabase.from('wholesale_shopping_trips').insert(payload);

  const { data: tripRow, error: tripErr } = await query.select().single();
  if (tripErr) throw new Error(formatSupabaseError(tripErr, 'Failed to save shopping trip.'));

  if (input.id) {
    await supabase
      .from('wholesale_shopping_items')
      .delete()
      .eq('trip_id', tripRow.id)
      .eq('business_id', input.businessId);
  }

  let savedItems: WholesaleShoppingItem[] = [];
  if (input.items.length > 0) {
    const itemRows = input.items.map(it => ({
      business_id: input.businessId,
      trip_id: tripRow.id,
      user_id: input.userId,
      product_id: it.productId || null,
      supplier_id: it.supplierId || null,
      product_name: it.productName.trim(),
      supplier_name_snapshot: it.supplierNameSnapshot || null,
      unit: it.unit.trim() || 'pcs',
      quantity: Number(it.quantity),
      purchase_price: Number(it.purchasePrice),
      notes: it.notes?.trim() || null,
    }));
    const { data: itemsData, error: itemsErr } = await supabase
      .from('wholesale_shopping_items')
      .insert(itemRows)
      .select();
    if (itemsErr) throw new Error(formatSupabaseError(itemsErr, 'Saved trip, but failed to save line items.'));
    savedItems = (itemsData || []).map(mapShoppingItem);
  }

  const m = new Map<string, WholesaleShoppingItem[]>();
  m.set(tripRow.id, savedItems);
  return mapShoppingTrip(tripRow, m);
}

export async function deleteShoppingTrip(businessId: string, tripId: string): Promise<void> {
  const { error } = await supabase
    .from('wholesale_shopping_trips')
    .delete()
    .eq('id', tripId)
    .eq('business_id', businessId);
  if (error) throw new Error(formatSupabaseError(error, 'Failed to delete shopping trip.'));
}

// ============================================================
// SETTINGS
// ============================================================

export async function saveWholesaleMarketSettings(
  input: WholesaleMarketSettings & { updatedBy?: string | null }
): Promise<WholesaleMarketSettings> {
  const { data, error } = await supabase
    .from('wholesale_market_settings')
    .upsert(
      {
        business_id: input.businessId,
        default_division: input.defaultDivision || null,
        default_district: input.defaultDistrict || null,
        default_origin_address: input.defaultOriginAddress?.trim() || null,
        default_transport_mode: input.defaultTransportMode,
        currency_symbol: input.currencySymbol || '৳',
        default_page_size: input.defaultPageSize,
        show_indicative_prices: input.showIndicativePrices,
        export_include_notes: input.exportIncludeNotes,
        updated_by: input.updatedBy || null,
      },
      { onConflict: 'business_id' }
    )
    .select()
    .single();
  if (error) throw new Error(formatSupabaseError(error, 'Failed to save market settings.'));
  return mapSettings(data);
}

// ============================================================
// PRIVATE STORAGE UPLOAD HELPER
// ============================================================

export async function uploadPrivateNoteAttachment(params: {
  businessId: string;
  userId: string;
  bucket: 'user-market-notes' | 'shopping-bills' | 'shopping-attachments';
  file: File;
}): Promise<string> {
  const safeName = params.file.name.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80);
  const path = `${params.businessId}/${params.userId}/${Date.now()}_${safeName}`;
  const { error } = await supabase.storage.from(params.bucket).upload(path, params.file, {
    upsert: false,
    contentType: params.file.type || undefined,
  });
  if (error) throw new Error(formatSupabaseError(error, 'Failed to upload attachment.'));
  return path;
}

export async function getPrivateAttachmentSignedUrl(
  bucket: 'user-market-notes' | 'shopping-bills' | 'shopping-attachments',
  path: string
): Promise<string | null> {
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 300);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

// ============================================================
// GOOGLE MAPS SERVER PROXY HELPERS
// ============================================================

export async function fetchMapsConfigStatus(): Promise<WholesaleMapsStatus> {
  const browserMapsConfigured = Boolean(
    String((import.meta as any).env?.VITE_GOOGLE_MAPS_API_KEY || '').trim()
  );
  try {
    const token = await getFreshAccessToken();
    const res = await fetch('/api/wholesale-markets/maps-status', {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      return { browserMapsConfigured, serverRoutesProxyConfigured: false };
    }
    const data = await res.json();
    return {
      browserMapsConfigured: Boolean(data.browserMapsConfigured || browserMapsConfigured),
      serverRoutesProxyConfigured: Boolean(data.serverRoutesProxyConfigured),
    };
  } catch {
    return { browserMapsConfigured, serverRoutesProxyConfigured: false };
  }
}

export async function computeServerRoute(params: {
  origin: { address: string } | { lat: number; lng: number };
  destination: { address: string } | { lat: number; lng: number };
  transportType: WholesaleTransportType;
}): Promise<{
  distanceMeters?: number;
  duration?: string;
  legs?: Array<{
    steps?: Array<{
      distanceMeters?: number;
      staticDuration?: string;
      navigationInstruction?: { instructions?: string; maneuver?: string };
    }>;
  }>;
}> {
  const token = await getFreshAccessToken();
  const res = await fetch('/api/wholesale-markets/compute-route', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({
      origin: params.origin,
      destination: params.destination,
      travelMode: mapTransportToRestTravelMode(params.transportType),
    }),
  });
  const payload = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 429 || payload.code === 'RESOURCE_EXHAUSTED') {
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    }
    throw new Error(payload.error || 'Unable to compute route from server proxy.');
  }
  return payload.route;
}
