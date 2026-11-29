import { Product } from '../types';
import { resolveProductImage } from './productImageResolver';

export interface StudioPrintItem {
  id: string;
  productId: string;
  variantId?: string;
  productName: string;
  category: string;
  variantDetails?: string;
  size?: string;
  color?: string;
  thumbnailUrl?: string;
  sku: string;
  barcode: string;
  price: number;
  stock: number;
  searchText: string;
}

export interface VirtualWindowBounds {
  startIndex: number;
  endIndex: number;
  topSpacerPx: number;
  bottomSpacerPx: number;
  visibleCount: number;
}

export const BARCODE_ROW_HEIGHT_PX = 58;
export const BARCODE_VIEWPORT_HEIGHT_PX = 560;
export const BARCODE_OVERSCAN_ROWS = 6;
export const BARCODE_SERVER_PAGE_SIZE = 50;
export const BARCODE_DEFAULT_INITIAL_SELECTION_CAP = 25;

/**
 * Flattens products and variants in a single O(N) pass with precomputed category
 * and normalized lowercase search index so filtering never performs nested O(N^2) lookups.
 */
export function buildStudioPrintItems(products: Product[]): StudioPrintItem[] {
  const list: StudioPrintItem[] = [];

  for (let i = 0; i < products.length; i++) {
    const p = products[i];
    if (p.isActive === false) continue;

    const category = p.category || 'General';
    if (p.hasVariants && p.variants && p.variants.length > 0) {
      for (let j = 0; j < p.variants.length; j++) {
        const v = p.variants[j];
        if (v.status === 'inactive') continue;
        const variantLabel = [v.color, v.size].filter(Boolean).join(' / ');
        const sku = v.sku || `${p.code}-${v.id}`;
        const barcode = v.barcode || p.barcode || sku;
        const price = v.salePrice !== undefined ? v.salePrice : p.salePrice;

        list.push({
          id: v.id,
          productId: p.id,
          variantId: v.id,
          productName: p.name,
          category,
          variantDetails: variantLabel || undefined,
          size: v.size,
          color: v.color,
          thumbnailUrl: resolveProductImage(p, {
            colorId: v.colorId,
            variantId: v.id,
            colorName: v.color,
          }),
          sku,
          barcode,
          price,
          stock: Number(v.stock || 0),
          searchText: `${p.name} ${sku} ${barcode} ${variantLabel} ${category}`.toLowerCase(),
        });
      }
    } else {
      const variantLabel = p.size || p.color ? [p.color, p.size].filter(Boolean).join(' / ') : undefined;
      const sku = p.code;
      const barcode = p.barcode || p.code;

      list.push({
        id: p.id,
        productId: p.id,
        productName: p.name,
        category,
        variantDetails: variantLabel,
        size: p.size,
        color: p.color,
        thumbnailUrl: resolveProductImage(p, { colorName: p.color }),
        sku,
        barcode,
        price: p.salePrice,
        stock: Number(p.currentStock || 0),
        searchText: `${p.name} ${sku} ${barcode} ${variantLabel || ''} ${category}`.toLowerCase(),
      });
    }
  }

  return list;
}

/**
 * O(N) filter using precomputed category and searchText (zero nested products.find()).
 */
export function filterStudioPrintItems(
  items: StudioPrintItem[],
  searchQuery: string,
  selectedCategory: string
): StudioPrintItem[] {
  const q = searchQuery.trim().toLowerCase();
  const filterByCategory = selectedCategory && selectedCategory !== 'all';

  if (!q && !filterByCategory) {
    return items;
  }

  const out: StudioPrintItem[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (filterByCategory && item.category !== selectedCategory) continue;
    if (q && !item.searchText.includes(q)) continue;
    out.push(item);
  }
  return out;
}

/**
 * Computes fixed-row virtual window bounds for large product/variant lists.
 */
export function computeVirtualWindow(
  totalCount: number,
  scrollTop: number,
  viewportHeight: number = BARCODE_VIEWPORT_HEIGHT_PX,
  rowHeight: number = BARCODE_ROW_HEIGHT_PX,
  overscan: number = BARCODE_OVERSCAN_ROWS
): VirtualWindowBounds {
  if (totalCount <= 0) {
    return {
      startIndex: 0,
      endIndex: 0,
      topSpacerPx: 0,
      bottomSpacerPx: 0,
      visibleCount: 0,
    };
  }

  const safeRowHeight = Math.max(24, rowHeight);
  const safeViewport = Math.max(safeRowHeight, viewportHeight);
  const safeScrollTop = Math.max(0, scrollTop);

  const firstVisible = Math.floor(safeScrollTop / safeRowHeight);
  const visibleRows = Math.ceil(safeViewport / safeRowHeight);

  const startIndex = Math.max(0, firstVisible - overscan);
  const endIndex = Math.min(totalCount, firstVisible + visibleRows + overscan);

  const topSpacerPx = startIndex * safeRowHeight;
  const bottomSpacerPx = Math.max(0, (totalCount - endIndex) * safeRowHeight);

  return {
    startIndex,
    endIndex,
    topSpacerPx,
    bottomSpacerPx,
    visibleCount: Math.max(0, endIndex - startIndex),
  };
}
