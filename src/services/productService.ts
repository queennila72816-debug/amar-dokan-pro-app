import { supabase, isSupabaseConfigured, sanitizeUuid, isValidUuid } from '../lib/supabase';
import { Product, ProductColor, ProductColorImage, ProductVariant } from '../types';
import { catalogImageService } from './catalogImageService';
import { normalizeColorKey, sortColorImages } from '../utils/productImageResolver';

const mapDbProductToProduct = (
  p: any,
  colorsByProduct?: Map<string, ProductColor[]>,
  imagesByProduct?: Map<string, ProductColorImage[]>
): Product => {
  const colors = colorsByProduct?.get(p.id) || [];
  const images = sortColorImages(imagesByProduct?.get(p.id) || []);
  const colorByNorm = new Map(colors.map(c => [normalizeColorKey(c.normalizedName || c.colorName), c.id]));

  const primaryImg =
    images.find(i => i.isPrimary)?.imageUrl ||
    images[0]?.imageUrl ||
    p.image_url ||
    undefined;

  return {
    id: p.id,
    name: p.name,
    code: p.sku,
    barcode: p.barcode || '',
    category: p.category_name || 'General',
    subcategory: p.subcategory || undefined,
    brand: p.brand || undefined,
    description: p.description || undefined,
    image: primaryImg,
    primaryImageUrl: primaryImg,
    images: images.length > 0 ? images.map(i => i.imageUrl) : p.image_url ? [p.image_url] : undefined,
    productColors: colors,
    productImages: images,
    purchasePrice: Number(p.purchase_price || 0),
    salePrice: Number(p.sale_price || 0),
    wholesalePrice: p.wholesale_price != null ? Number(p.wholesale_price) : undefined,
    minSalePrice: p.min_sale_price != null ? Number(p.min_sale_price) : undefined,
    currentStock: Number(p.current_stock || 0),
    minStockAlert: Number(p.min_stock_alert || 5),
    unit: p.unit || 'pcs',
    businessType: p.business_type,
    hasVariants: Boolean(p.has_variants),
    variants: Array.isArray(p.product_variants)
      ? p.product_variants.map((v: any): ProductVariant => ({
          id: v.id,
          colorId: v.color_id || (v.color ? colorByNorm.get(normalizeColorKey(v.color)) : undefined),
          color: v.color || undefined,
          colorHex: v.color_hex || undefined,
          size: v.size || undefined,
          sku: v.sku,
          barcode: v.barcode || undefined,
          stock: Number(v.stock || 0),
          additionalPrice: Number(v.additional_price || 0),
          purchasePrice: v.purchase_price != null ? Number(v.purchase_price) : undefined,
          salePrice: v.sale_price != null ? Number(v.sale_price) : undefined,
          minStockAlert: v.min_stock_alert != null ? Number(v.min_stock_alert) : undefined,
          minOrderQty: v.min_order_qty != null ? Number(v.min_order_qty) : undefined,
          packSize: v.pack_size != null ? Number(v.pack_size) : undefined,
          leadTimeDays: v.lead_time_days != null ? Number(v.lead_time_days) : undefined,
          safetyStockDays: v.safety_stock_days != null ? Number(v.safety_stock_days) : undefined,
          status: v.is_active === false ? 'inactive' : 'active',
        }))
      : undefined,
  landedCostPerUnit: p.landed_cost_per_unit != null ? Number(p.landed_cost_per_unit) : undefined,
  allocatedOpExPerUnit: p.allocated_opex_per_unit != null ? Number(p.allocated_opex_per_unit) : undefined,
  totalUnitCost: p.total_unit_cost != null ? Number(p.total_unit_cost) : undefined,
  recommendedSellingPrice: p.recommended_selling_price != null ? Number(p.recommended_selling_price) : undefined,
  qualityTier: p.quality_tier || undefined,
  supplierId: p.supplier_id || undefined,
  supplierName: p.supplier_name || undefined,
  leadTimeDays: p.lead_time_days != null ? Number(p.lead_time_days) : undefined,
  minOrderQty: p.min_order_qty != null ? Number(p.min_order_qty) : undefined,
  packSize: p.pack_size != null ? Number(p.pack_size) : undefined,
  safetyStockDays: p.safety_stock_days != null ? Number(p.safety_stock_days) : undefined,
  reorderCycleDays: p.reorder_cycle_days != null ? Number(p.reorder_cycle_days) : undefined,
  model: p.model || undefined,
  serialNumber: p.serial_number || undefined,
  warrantyPeriod: p.warranty_period || undefined,
  expiryDate: p.expiry_date || undefined,
  batchNumber: p.batch_number || undefined,
  createdAt: p.created_at,
  updatedAt: p.updated_at,
  isActive: p.is_active !== false,
  branchId: p.branch_id || undefined,
  };
};

async function syncVariantColorsSafely(
  businessId: string,
  productId: string,
  variants: ProductVariant[]
): Promise<Map<string, string>> {
  const colorIdByNorm = new Map<string, string>();
  const seen = new Set<string>();

  for (const v of variants) {
    const cleanColor = (v.color || '').trim();
    const key = normalizeColorKey(cleanColor);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    try {
      const ensured = await catalogImageService.ensureProductColor({
        businessId,
        productId,
        colorName: cleanColor,
        colorHex: v.colorHex,
      });
      colorIdByNorm.set(key, ensured.id);
    } catch {
      // Non-fatal if product_colors migration hasn't been applied yet
      break;
    }
  }
  return colorIdByNorm;
}

export interface BarcodeStudioPageQuery {
  businessId: string;
  page?: number;
  pageSize?: number;
  searchQuery?: string;
  category?: string;
  forceRefresh?: boolean;
}

export interface BarcodeStudioPageResult {
  products: Product[];
  totalProducts: number;
  page: number;
  pageSize: number;
  totalPages: number;
  categories: string[];
  fromCache: boolean;
}

const BARCODE_STUDIO_CACHE_TTL_MS = 30_000;
const BARCODE_STUDIO_MAX_CACHE_ENTRIES = 30;
const barcodePageCache = new Map<string, { expiresAt: number; data: BarcodeStudioPageResult }>();
const barcodeCategoryCache = new Map<string, { expiresAt: number; categories: string[] }>();
const barcodePageInFlight = new Map<string, Promise<BarcodeStudioPageResult>>();

export function invalidateBarcodeStudioCache(businessId?: string): void {
  if (!businessId) {
    barcodePageCache.clear();
    barcodeCategoryCache.clear();
    barcodePageInFlight.clear();
    return;
  }
  const prefix = `${businessId}|`;
  for (const key of barcodePageCache.keys()) {
    if (key.startsWith(prefix)) {
      barcodePageCache.delete(key);
    }
  }
  for (const key of barcodePageInFlight.keys()) {
    if (key.startsWith(prefix)) {
      barcodePageInFlight.delete(key);
    }
  }
  barcodeCategoryCache.delete(businessId);
}

export const productService = {
  async fetchBarcodeStudioPage(params: BarcodeStudioPageQuery): Promise<BarcodeStudioPageResult> {
    if (!isSupabaseConfigured) {
      throw new Error('Supabase client is not configured.');
    }

    const page = Math.max(1, Math.floor(params.page || 1));
    const pageSize = Math.max(10, Math.min(100, Math.floor(params.pageSize || 50)));
    const search = (params.searchQuery || '').trim();
    const category = (params.category || 'all').trim() || 'all';
    const cacheKey = `${params.businessId}|${page}|${pageSize}|${search.toLowerCase()}|${category}`;

    if (!params.forceRefresh) {
      const cached = barcodePageCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return { ...cached.data, fromCache: true };
      }
      const pending = barcodePageInFlight.get(cacheKey);
      if (pending) {
        return pending;
      }
    }

    const requestPromise = (async (): Promise<BarcodeStudioPageResult> => {
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    // If search query is provided, find any matching product_ids via variant SKU/barcode too
    let matchedVariantProductIds: string[] = [];
    if (search) {
      const safePattern = search.replace(/[%_(),]/g, ' ').trim();
      if (safePattern) {
        const { data: varMatches } = await supabase
          .from('product_variants')
          .select('product_id')
          .eq('business_id', params.businessId)
          .or(`sku.ilike.%${safePattern}%,barcode.ilike.%${safePattern}%,color.ilike.%${safePattern}%,size.ilike.%${safePattern}%`)
          .limit(60);
        if (Array.isArray(varMatches)) {
          matchedVariantProductIds = Array.from(
            new Set(varMatches.map((r: any) => r.product_id).filter(Boolean))
          );
        }
      }
    }

    let query = supabase
      .from('products')
      .select(
        'id, name, sku, barcode, category_name, image_url, purchase_price, sale_price, current_stock, min_stock_alert, unit, has_variants, is_active, branch_id, created_at, updated_at, product_variants(id, color_id, color, color_hex, size, sku, barcode, stock, additional_price, sale_price, min_stock_alert, is_active)',
        { count: 'exact' }
      )
      .eq('business_id', params.businessId)
      .neq('is_active', false)
      .order('created_at', { ascending: false });

    if (category !== 'all') {
      query = query.eq('category_name', category);
    }

    if (search) {
      const safePattern = search.replace(/[%_(),]/g, ' ').trim();
      if (safePattern) {
        const orClauses = [
          `name.ilike.%${safePattern}%`,
          `sku.ilike.%${safePattern}%`,
          `barcode.ilike.%${safePattern}%`,
        ];
        if (matchedVariantProductIds.length > 0) {
          orClauses.push(`id.in.(${matchedVariantProductIds.join(',')})`);
        }
        query = query.or(orClauses.join(','));
      }
    }

    query = query.range(from, to);

    let categories: string[] = [];
    const cachedCats = barcodeCategoryCache.get(params.businessId);
    const shouldFetchCats = !cachedCats || cachedCats.expiresAt <= Date.now() || params.forceRefresh;

    const [{ data, count, error }, catRes] = await Promise.all([
      query,
      shouldFetchCats
        ? supabase
            .from('products')
            .select('category_name')
            .eq('business_id', params.businessId)
            .neq('is_active', false)
            .limit(1000)
        : Promise.resolve({ data: null, error: null }),
    ]);

    if (error) throw error;

    if (shouldFetchCats && Array.isArray(catRes?.data)) {
      const catSet = new Set<string>();
      catRes.data.forEach((row: any) => {
        if (row?.category_name) catSet.add(String(row.category_name));
      });
      categories = Array.from(catSet).sort((a, b) => a.localeCompare(b));
      barcodeCategoryCache.set(params.businessId, {
        expiresAt: Date.now() + BARCODE_STUDIO_CACHE_TTL_MS,
        categories,
      });
    } else if (cachedCats) {
      categories = cachedCats.categories;
    }

    const mapped = (data || []).map(p => mapDbProductToProduct(p));
    const totalProducts = typeof count === 'number' ? count : mapped.length;
    const totalPages = Math.max(1, Math.ceil(totalProducts / pageSize));

    const result: BarcodeStudioPageResult = {
      products: mapped,
      totalProducts,
      page,
      pageSize,
      totalPages,
      categories,
      fromCache: false,
    };

    if (barcodePageCache.size >= BARCODE_STUDIO_MAX_CACHE_ENTRIES) {
      const oldestKey = barcodePageCache.keys().next().value;
      if (oldestKey !== undefined) {
        barcodePageCache.delete(oldestKey);
      }
    }
    barcodePageCache.set(cacheKey, {
      expiresAt: Date.now() + BARCODE_STUDIO_CACHE_TTL_MS,
      data: result,
    });

    return result;
    })();

    barcodePageInFlight.set(cacheKey, requestPromise);
    try {
      return await requestPromise;
    } finally {
      barcodePageInFlight.delete(cacheKey);
    }
  },

  async fetchProducts(businessId?: string): Promise<Product[]> {
    if (!isSupabaseConfigured) {
      throw new Error('Supabase client is not configured.');
    }

    let query = supabase
      .from('products')
      .select('*, product_variants(*)')
      .order('created_at', { ascending: false });

    if (businessId) {
      query = query.eq('business_id', businessId);
    }

    const [{ data, error }, media] = await Promise.all([
      query,
      businessId
        ? catalogImageService.fetchCatalogMedia(businessId).catch(() => ({
            colors: [] as ProductColor[],
            images: [] as ProductColorImage[],
            schemaReady: false,
          }))
        : Promise.resolve({
            colors: [] as ProductColor[],
            images: [] as ProductColorImage[],
            schemaReady: false,
          }),
    ]);

    if (error) throw error;

    const colorsByProduct = new Map<string, ProductColor[]>();
    media.colors.forEach(c => {
      const list = colorsByProduct.get(c.productId) || [];
      list.push(c);
      colorsByProduct.set(c.productId, list);
    });

    const imagesByProduct = new Map<string, ProductColorImage[]>();
    media.images.forEach(img => {
      const list = imagesByProduct.get(img.productId) || [];
      list.push(img);
      imagesByProduct.set(img.productId, list);
    });

    return (data || []).map(p => mapDbProductToProduct(p, colorsByProduct, imagesByProduct));
  },

  async insertProduct(
    product: Omit<Product, 'id' | 'createdAt' | 'updatedAt'>,
    businessId: string
  ): Promise<Product> {
    if (!isSupabaseConfigured) {
      throw new Error('Supabase client is not configured.');
    }

    const payload: any = {
      business_id: businessId,
      name: product.name,
      sku: product.code,
      barcode: product.barcode || '',
      category_name: product.category || 'General',
      subcategory: product.subcategory || null,
      brand: product.brand || null,
      description: product.description || null,
      image_url: product.image || null,
      purchase_price: product.purchasePrice,
      sale_price: product.salePrice,
      wholesale_price: product.wholesalePrice ?? null,
      min_sale_price: product.minSalePrice ?? null,
      current_stock: product.currentStock,
      min_stock_alert: product.minStockAlert,
      unit: product.unit || 'pcs',
      business_type: product.businessType || 'general',
      has_variants: Boolean(product.hasVariants),
      landed_cost_per_unit: product.landedCostPerUnit ?? null,
      allocated_opex_per_unit: product.allocatedOpExPerUnit ?? null,
      total_unit_cost: product.totalUnitCost ?? null,
      recommended_selling_price: product.recommendedSellingPrice ?? null,
      quality_tier: product.qualityTier || null,
      supplier_id: sanitizeUuid(product.supplierId),
      supplier_name: product.supplierName || null,
      lead_time_days: product.leadTimeDays ?? null,
      model: product.model || null,
      serial_number: product.serialNumber || null,
      warranty_period: product.warrantyPeriod || null,
      expiry_date: product.expiryDate || null,
      batch_number: product.batchNumber || null,
      is_active: product.isActive !== false,
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await supabase
      .from('products')
      .insert(payload)
      .select('*, product_variants(*)')
      .single();

    if (error) throw error;

    if (product.hasVariants && product.variants && product.variants.length > 0) {
      const colorIdMap = await syncVariantColorsSafely(businessId, data.id, product.variants);
      const variantPayloads = product.variants.map((v, idx) => {
        const syncedColorId =
          v.colorId && isValidUuid(v.colorId)
            ? v.colorId
            : v.color
            ? colorIdMap.get(normalizeColorKey(v.color))
            : undefined;
        return {
          product_id: data.id,
          business_id: businessId,
          color: v.color || null,
          color_hex: v.colorHex || null,
          ...(syncedColorId ? { color_id: syncedColorId } : {}),
          size: v.size || null,
          sku: v.sku || `${product.code}-V${idx + 1}`,
          barcode: v.barcode || null,
          stock: Number(v.stock || 0),
          additional_price: Number(v.additionalPrice || 0),
          purchase_price: v.purchasePrice ?? null,
          sale_price: v.salePrice ?? null,
          min_stock_alert: v.minStockAlert ?? null,
          is_active: v.status !== 'inactive',
        };
      });

      const { data: insertedVariants, error: variantErr } = await supabase
        .from('product_variants')
        .insert(variantPayloads)
        .select('*');

      if (variantErr) {
        // Clean up orphan product row if variant insertion fails
        await supabase.from('products').delete().eq('id', data.id);
        throw variantErr;
      }
      data.product_variants = insertedVariants || [];
    }

    const media = await catalogImageService
      .fetchCatalogMedia(businessId)
      .catch(() => ({ colors: [] as ProductColor[], images: [] as ProductColorImage[] }));
    const cMap = new Map<string, ProductColor[]>([
      [data.id, media.colors.filter(c => c.productId === data.id)],
    ]);
    const iMap = new Map<string, ProductColorImage[]>([
      [data.id, media.images.filter(i => i.productId === data.id)],
    ]);
    invalidateBarcodeStudioCache(businessId);
    return mapDbProductToProduct(data, cMap, iMap);
  },

  async updateProduct(
    id: string,
    productData: Partial<Product>,
    businessId?: string
  ): Promise<Product> {
    if (!isSupabaseConfigured) {
      throw new Error('Supabase client is not configured.');
    }

    const payload: any = {
      updated_at: new Date().toISOString(),
    };

    if ('name' in productData && productData.name !== undefined) payload.name = productData.name;
    if ('code' in productData && productData.code !== undefined) payload.sku = productData.code;
    if ('barcode' in productData && productData.barcode !== undefined) payload.barcode = productData.barcode;
    if ('category' in productData && productData.category !== undefined) payload.category_name = productData.category;
    if ('subcategory' in productData) payload.subcategory = productData.subcategory || null;
    if ('brand' in productData) payload.brand = productData.brand || null;
    if ('description' in productData) payload.description = productData.description || null;
    if ('image' in productData) payload.image_url = productData.image || null;
    if ('purchasePrice' in productData && productData.purchasePrice !== undefined) payload.purchase_price = productData.purchasePrice;
    if ('salePrice' in productData && productData.salePrice !== undefined) payload.sale_price = productData.salePrice;
    if ('wholesalePrice' in productData) payload.wholesale_price = productData.wholesalePrice ?? null;
    if ('minSalePrice' in productData) payload.min_sale_price = productData.minSalePrice ?? null;
    if ('currentStock' in productData && productData.currentStock !== undefined) payload.current_stock = productData.currentStock;
    if ('minStockAlert' in productData && productData.minStockAlert !== undefined) payload.min_stock_alert = productData.minStockAlert;
    if ('unit' in productData && productData.unit !== undefined) payload.unit = productData.unit;
    if ('businessType' in productData && productData.businessType !== undefined) payload.business_type = productData.businessType;
    if ('hasVariants' in productData && productData.hasVariants !== undefined) payload.has_variants = productData.hasVariants;
    if ('landedCostPerUnit' in productData) payload.landed_cost_per_unit = productData.landedCostPerUnit ?? null;
    if ('allocatedOpExPerUnit' in productData) payload.allocated_opex_per_unit = productData.allocatedOpExPerUnit ?? null;
    if ('totalUnitCost' in productData) payload.total_unit_cost = productData.totalUnitCost ?? null;
    if ('recommendedSellingPrice' in productData) payload.recommended_selling_price = productData.recommendedSellingPrice ?? null;
    if ('qualityTier' in productData) payload.quality_tier = productData.qualityTier || null;
    if ('supplierId' in productData) payload.supplier_id = sanitizeUuid(productData.supplierId);
    if ('supplierName' in productData) payload.supplier_name = productData.supplierName || null;
    if ('leadTimeDays' in productData) payload.lead_time_days = productData.leadTimeDays ?? null;
    if ('model' in productData) payload.model = productData.model || null;
    if ('serialNumber' in productData) payload.serial_number = productData.serialNumber || null;
    if ('warrantyPeriod' in productData) payload.warranty_period = productData.warrantyPeriod || null;
    if ('expiryDate' in productData) payload.expiry_date = productData.expiryDate || null;
    if ('batchNumber' in productData) payload.batch_number = productData.batchNumber || null;
    if ('isActive' in productData && productData.isActive !== undefined) payload.is_active = productData.isActive;

    let query = supabase.from('products').update(payload).eq('id', id);
    if (businessId) {
      query = query.eq('business_id', businessId);
    }

    const { data, error } = await query.select('*, product_variants(*)').single();
    if (error) throw error;

    // Sync variants if caller provided variants array or explicitly disabled hasVariants
    if (productData.variants !== undefined || productData.hasVariants === false) {
      const targetBizId = businessId || data.business_id;
      const incoming = productData.hasVariants === false ? [] : (productData.variants || []);
      const existingIds: string[] = (data.product_variants || []).map((v: any) => v.id);
      const keepUuidIds = incoming.map(v => v.id).filter(isValidUuid);
      const removedIds = existingIds.filter(eid => !keepUuidIds.includes(eid));

      if (removedIds.length > 0) {
        const { error: delErr } = await supabase
          .from('product_variants')
          .delete()
          .in('id', removedIds)
          .eq('product_id', id);
        if (delErr) throw delErr;
      }

      const colorIdMap = await syncVariantColorsSafely(targetBizId, id, incoming);

      for (let i = 0; i < incoming.length; i++) {
        const v = incoming[i];
        const syncedColorId =
          v.colorId && isValidUuid(v.colorId)
            ? v.colorId
            : v.color
            ? colorIdMap.get(normalizeColorKey(v.color))
            : undefined;
        const vPayload: any = {
          product_id: id,
          business_id: targetBizId,
          color: v.color || null,
          color_hex: v.colorHex || null,
          size: v.size || null,
          sku: v.sku || `${data.sku}-V${i + 1}`,
          barcode: v.barcode || null,
          stock: Number(v.stock || 0),
          additional_price: Number(v.additionalPrice || 0),
          purchase_price: v.purchasePrice ?? null,
          sale_price: v.salePrice ?? null,
          min_stock_alert: v.minStockAlert ?? null,
          is_active: v.status !== 'inactive',
          updated_at: new Date().toISOString(),
        };
        if (syncedColorId) {
          vPayload.color_id = syncedColorId;
        }

        if (isValidUuid(v.id) && existingIds.includes(v.id)) {
          const { error: updVErr } = await supabase
            .from('product_variants')
            .update(vPayload)
            .eq('id', v.id);
          if (updVErr) throw updVErr;
        } else {
          const { error: insVErr } = await supabase
            .from('product_variants')
            .insert(vPayload);
          if (insVErr) throw insVErr;
        }
      }

      const { data: refreshed, error: refErr } = await supabase
        .from('products')
        .select('*, product_variants(*)')
        .eq('id', id)
        .single();
      if (refErr) throw refErr;
      const media = await catalogImageService
        .fetchCatalogMedia(targetBizId)
        .catch(() => ({ colors: [] as ProductColor[], images: [] as ProductColorImage[] }));
      const cMap = new Map<string, ProductColor[]>([
        [id, media.colors.filter(c => c.productId === id)],
      ]);
      const iMap = new Map<string, ProductColorImage[]>([
        [id, media.images.filter(i => i.productId === id)],
      ]);
      return mapDbProductToProduct(refreshed, cMap, iMap);
    }

    const media = await catalogImageService
      .fetchCatalogMedia(businessId || data.business_id)
      .catch(() => ({ colors: [] as ProductColor[], images: [] as ProductColorImage[] }));
    const cMap = new Map<string, ProductColor[]>([
      [id, media.colors.filter(c => c.productId === id)],
    ]);
    const iMap = new Map<string, ProductColorImage[]>([
      [id, media.images.filter(i => i.productId === id)],
    ]);
    invalidateBarcodeStudioCache(businessId || data.business_id);
    return mapDbProductToProduct(data, cMap, iMap);
  },

  async softDeleteProduct(productId: string, businessId?: string): Promise<boolean> {
    if (!isSupabaseConfigured) {
      throw new Error('Supabase client is not configured.');
    }

    let query = supabase
      .from('products')
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq('id', productId);

    if (businessId) {
      query = query.eq('business_id', businessId);
    }

    const { error } = await query;
    if (error) throw error;
    invalidateBarcodeStudioCache(businessId);
    return true;
  },

  async permanentDeleteProduct(productId: string, businessId?: string): Promise<boolean> {
    if (!isSupabaseConfigured) {
      throw new Error('Supabase client is not configured.');
    }

    let query = supabase.from('products').delete().eq('id', productId);
    if (businessId) {
      query = query.eq('business_id', businessId);
    }

    const { error } = await query;
    if (error) throw error;
    invalidateBarcodeStudioCache(businessId);
    return true;
  },
};
