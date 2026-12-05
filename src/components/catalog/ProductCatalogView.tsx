import React, { useEffect, useMemo, useState } from 'react';
import {
  Camera,
  Eye,
  EyeOff,
  Grid as GridIcon,
  Images,
  List,
  Palette,
  Search,
  Shirt,
  ShoppingBag,
  Sparkles,
  Tag,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { Product, ProductVariant } from '../../types';
import { useTranslation } from '../../i18n';
import { MODULE_THEMES } from '../../config/moduleTheme';
import { ColorImageWorkspace } from './ColorImageWorkspace';
import { ProductDetailGalleryModal } from './ProductDetailGalleryModal';
import { ProductThumbnail } from '../common/ProductThumbnail';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import {
  getColorUploadCoverage,
  normalizeColorKey,
  resolveProductColors,
  resolveProductImage,
} from '../../utils/productImageResolver';

interface ProductCatalogViewProps {
  onSelectForPOS?: (product: Product, variant?: ProductVariant, colorId?: string) => void;
}

export const ProductCatalogView: React.FC<ProductCatalogViewProps> = ({ onSelectForPOS }) => {
  const {
    products,
    categories,
    hasPermission,
    isAdmin,
    pendingCatalogProductId,
    setPendingCatalogProductId,
  } = useApp();
  const { bi, formatMoney, formatNum } = useTranslation();

  const canManageCatalog =
    isAdmin ||
    hasPermission('product_management', 'create') ||
    hasPermission('product_management', 'edit');

  const [activeSubTab, setActiveSubTab] = useState<'gallery' | 'studio'>('gallery');
  const [studioProductId, setStudioProductId] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [selectedColorFilter, setSelectedColorFilter] = useState<string>('All');
  const [selectedSizeFilter, setSelectedSizeFilter] = useState<string>('All');
  const [stockFilter, setStockFilter] = useState<'all' | 'in_stock' | 'low_stock' | 'out_of_stock'>('all');
  const [photoFilter, setPhotoFilter] = useState<'all' | 'has_photos' | 'missing_photos'>('all');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [showcaseMode, setShowcaseMode] = useState(false);

  // Per-card active color selection so users can switch color swatches live on any gallery card
  const [cardSelectedColor, setCardSelectedColor] = useState<Record<string, string>>({});
  const [detailModalTarget, setDetailModalTarget] = useState<{
    product: Product;
    colorId?: string;
  } | null>(null);

  // Handle handoff from Products & Variants ("Manage Color Photos")
  useEffect(() => {
    if (pendingCatalogProductId) {
      setStudioProductId(pendingCatalogProductId);
      setActiveSubTab('studio');
      setPendingCatalogProductId(null);
    }
  }, [pendingCatalogProductId, setPendingCatalogProductId]);

  const activeProducts = useMemo(
    () => products.filter(p => p.isActive !== false),
    [products]
  );

  // Aggregate unique colors & sizes across active products for filters
  const availableColors = useMemo(() => {
    const map = new Map<string, { name: string; hex: string }>();
    activeProducts.forEach(p => {
      resolveProductColors(p).forEach(c => {
        const key = normalizeColorKey(c.colorName);
        if (key && !map.has(key)) {
          map.set(key, { name: c.colorName, hex: c.colorHex });
        }
      });
    });
    return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name));
  }, [activeProducts]);

  const availableSizes = useMemo(() => {
    const set = new Set<string>();
    activeProducts.forEach(p => {
      if (p.size) set.add(p.size.trim());
      (p.variants || []).forEach(v => {
        if (v.size?.trim()) set.add(v.size.trim());
      });
    });
    return Array.from(set).sort();
  }, [activeProducts]);

  // Catalog KPI Summary
  const summary = useMemo(() => {
    let totalColors = 0;
    let uploadedColors = 0;
    let totalPhotos = 0;
    let productsWithPhotos = 0;

    activeProducts.forEach(p => {
      const cov = getColorUploadCoverage(p);
      totalColors += cov.totalColors;
      uploadedColors += cov.colorsWithImages;
      totalPhotos += cov.totalImages;
      if (cov.totalImages > 0) productsWithPhotos += 1;
    });

    const missingPhotoProducts = Math.max(0, activeProducts.length - productsWithPhotos);
    const coveragePct =
      activeProducts.length > 0
        ? Math.round((productsWithPhotos / activeProducts.length) * 100)
        : 0;

    return {
      totalProducts: activeProducts.length,
      totalColors,
      uploadedColors,
      totalPhotos,
      missingPhotoProducts,
      coveragePct,
    };
  }, [activeProducts]);

  const filteredProducts = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return activeProducts.filter(p => {
      const colors = resolveProductColors(p);
      const coverage = getColorUploadCoverage(p);

      const matchesSearch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.code.toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        colors.some(c => c.colorName.toLowerCase().includes(q)) ||
        (p.variants || []).some(
          v =>
            v.sku.toLowerCase().includes(q) ||
            (v.color || '').toLowerCase().includes(q) ||
            (v.size || '').toLowerCase().includes(q)
        );

      const matchesCategory =
        selectedCategory === 'All' || p.category === selectedCategory;

      const matchesColor =
        selectedColorFilter === 'All' ||
        colors.some(
          c => normalizeColorKey(c.colorName) === normalizeColorKey(selectedColorFilter)
        );

      const matchesSize =
        selectedSizeFilter === 'All' ||
        p.size?.trim() === selectedSizeFilter ||
        (p.variants || []).some(v => v.size?.trim() === selectedSizeFilter);

      const matchesStock =
        stockFilter === 'all' ||
        (stockFilter === 'in_stock' && p.currentStock > p.minStockAlert) ||
        (stockFilter === 'low_stock' &&
          p.currentStock > 0 &&
          p.currentStock <= p.minStockAlert) ||
        (stockFilter === 'out_of_stock' && p.currentStock <= 0);

      const matchesPhoto =
        photoFilter === 'all' ||
        (photoFilter === 'has_photos' && coverage.totalImages > 0) ||
        (photoFilter === 'missing_photos' &&
          (coverage.totalImages === 0 || coverage.missingColors > 0));

      return (
        matchesSearch &&
        matchesCategory &&
        matchesColor &&
        matchesSize &&
        matchesStock &&
        matchesPhoto
      );
    });
  }, [
    activeProducts,
    searchTerm,
    selectedCategory,
    selectedColorFilter,
    selectedSizeFilter,
    stockFilter,
    photoFilter,
  ]);

  const openColorStudioForProduct = (productId: string) => {
    setStudioProductId(productId);
    setActiveSubTab('studio');
  };

  return (
    <div className="space-y-4">
      {/* Header & Mode Controls */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Module2DIcon moduleId="catalog" size="header" />
          <div>
            <h1
              className={`text-xl md:text-2xl font-bold ${MODULE_THEMES.catalog.headerAccentText}`}
            >
              {bi('Apparel Photo Catalog', 'পোশাকের ফটো ক্যাটালগ')}
            </h1>
            <p className="text-xs text-[#64748B] dark:text-slate-400 mt-0.5">
              {bi(
                'Color-linked visual lookbook & manual photo management synced across POS, Inventory & Invoices',
                'রঙ-ভিত্তিক ভিজ্যুয়াল ক্যাটালগ ও ফটো ম্যানেজমেন্ট যা POS, স্টক ও ইনভয়েসে সিঙ্ক থাকে'
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Sub-tab Switcher */}
          <div className="inline-flex bg-white dark:bg-[#101B35] border border-[#E2E8F0] dark:border-[#1F3158] rounded-[10px] p-1">
            <button
              type="button"
              onClick={() => setActiveSubTab('gallery')}
              className={`px-3 py-1.5 rounded-[7px] text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                activeSubTab === 'gallery'
                  ? 'bg-[#087F8C] text-white'
                  : 'text-[#64748B] dark:text-slate-300 hover:text-[#172033] dark:hover:text-white'
              }`}
            >
              <GridIcon className="w-3.5 h-3.5" />
              <span>{bi('Catalog Gallery', 'ক্যাটালগ গ্যালারি')}</span>
            </button>
            {canManageCatalog && (
              <button
                type="button"
                onClick={() => setActiveSubTab('studio')}
                className={`px-3 py-1.5 rounded-[7px] text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                  activeSubTab === 'studio'
                    ? 'bg-[#087F8C] text-white'
                    : 'text-[#64748B] dark:text-slate-300 hover:text-[#172033] dark:hover:text-white'
                }`}
              >
                <Camera className="w-3.5 h-3.5" />
                <span>{bi('Color Photo Studio', 'রঙ ফটো স্টুডিও')}</span>
              </button>
            )}
          </div>

          {activeSubTab === 'gallery' && (
            <button
              type="button"
              onClick={() => setShowcaseMode(prev => !prev)}
              className={`flex items-center gap-1.5 px-3 py-2 rounded-[10px] text-xs font-bold border transition-all cursor-pointer ${
                showcaseMode
                  ? 'bg-[#0B1428] border-[#0B1428] text-white shadow-xs'
                  : 'bg-white dark:bg-[#101B35] border-[#E2E8F0] dark:border-[#1F3158] text-[#172033] dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#162344]'
              }`}
            >
              {showcaseMode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span>
                {showcaseMode
                  ? bi('Customer Showcase (Active)', 'গ্রাহক শোকেস (সক্রিয়)')
                  : bi('Showcase Mode', 'শোকেস মোড')}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* KPI Metrics Row */}
      <div className="grid grid-cols-2 min-[1200px]:grid-cols-4 gap-3">
        <div className="adp-card p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
            {bi('Catalog Styles', 'ক্যাটালগ স্টাইল')}
          </div>
          <div className="text-xl font-black font-mono-num text-[#172033] dark:text-white mt-1">
            {formatNum(summary.totalProducts)}
          </div>
          <div className="text-[11px] text-[#64748B] dark:text-slate-400 mt-0.5 font-mono-num">
            {bi(`${formatNum(summary.coveragePct)}% with photos`, `${formatNum(summary.coveragePct)}% ছবিযুক্ত`)}
          </div>
        </div>

        <div className="adp-card p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
            {bi('Color Swatches', 'রঙের সোয়াচ')}
          </div>
          <div className="text-xl font-black font-mono-num text-[#087F8C] dark:text-[#5EEAD4] mt-1">
            {formatNum(summary.uploadedColors)} / {formatNum(summary.totalColors)}
          </div>
          <div className="text-[11px] text-[#64748B] dark:text-slate-400 mt-0.5">
            {bi('Colors linked to images', 'ছবির সাথে যুক্ত রঙ')}
          </div>
        </div>

        <div className="adp-card p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
            {bi('Cloud Photos', 'ক্লাউড ফটো')}
          </div>
          <div className="text-xl font-black font-mono-num text-[#172033] dark:text-white mt-1">
            {formatNum(summary.totalPhotos)}
          </div>
          <div className="text-[11px] text-emerald-700 dark:text-emerald-400 mt-0.5">
            {bi('Permanent product + color IDs', 'স্থায়ী পণ্য ও রঙ আইডি')}
          </div>
        </div>

        <div className="adp-card p-3.5">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#64748B] dark:text-slate-400">
            {bi('Needs Photos', 'ছবি প্রয়োজন')}
          </div>
          <div className="text-xl font-black font-mono-num text-amber-700 dark:text-amber-400 mt-1">
            {formatNum(summary.missingPhotoProducts)}
          </div>
          <div className="text-[11px] text-[#64748B] dark:text-slate-400 mt-0.5">
            {bi('Products awaiting upload', 'ছবি আপলোডের অপেক্ষায়')}
          </div>
        </div>
      </div>

      {activeSubTab === 'studio' ? (
        <ColorImageWorkspace initialProductId={studioProductId} />
      ) : (
        <>
          {showcaseMode && (
            <div className="px-4 py-2.5 rounded-xl bg-[#0B1428] text-white text-xs font-medium flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#D6AD60] shrink-0" />
                <span>
                  {bi(
                    'Customer Showcase Mode active — wholesale costs and profit margins are hidden for safe customer browsing.',
                    'গ্রাহক শোকেস মোড চালু — গ্রাহকদের দেখানোর সুবিধার্থে ক্রয়মূল্য ও লাভের হিসাব লুকানো রয়েছে।'
                  )}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowcaseMode(false)}
                className="text-[11px] font-bold text-[#D6AD60] hover:underline cursor-pointer shrink-0"
              >
                {bi('Exit', 'বের হন')}
              </button>
            </div>
          )}

          {/* Filter & Search Toolbar */}
          <div className="adp-card p-3.5 space-y-3">
            <div className="flex flex-col min-[1200px]:flex-row gap-2.5">
              <div className="relative flex-1 min-w-0">
                <Search className="w-4 h-4 text-[#64748B] dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder={bi('Search by product name, code, SKU, barcode, or color...', 'পণ্যের নাম, কোড, SKU, বারকোড বা রঙ দিয়ে খুঁজুন...')}
                  value={searchTerm}
                  onChange={e => setSearchTerm(e.target.value)}
                  className="w-full pl-9 pr-3 py-2 border border-[#E2E8F0] dark:border-[#1F3158] rounded-[10px] text-xs bg-white dark:bg-[#0E182E] text-[#172033] dark:text-white focus:outline-none focus:ring-2 focus:ring-[#087F8C]/25 focus:border-[#087F8C]"
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 min-[1200px]:grid-cols-5 gap-2">
                <select
                  aria-label={bi('Filter by category', 'ক্যাটাগরি অনুযায়ী ফিল্টার')}
                  value={selectedCategory}
                  onChange={e => setSelectedCategory(e.target.value)}
                  className="px-2.5 py-2 border border-[#E2E8F0] dark:border-[#1F3158] rounded-[10px] text-xs bg-white dark:bg-[#0E182E] text-[#172033] dark:text-white"
                >
                  <option value="All">{bi('All Categories', 'সকল ক্যাটাগরি')}</option>
                  {categories.map(c => (
                    <option key={c.id} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>

                <select
                  aria-label={bi('Filter by color', 'রঙ অনুযায়ী ফিল্টার')}
                  value={selectedColorFilter}
                  onChange={e => setSelectedColorFilter(e.target.value)}
                  className="px-2.5 py-2 border border-[#E2E8F0] dark:border-[#1F3158] rounded-[10px] text-xs bg-white dark:bg-[#0E182E] text-[#172033] dark:text-white"
                >
                  <option value="All">{bi('All Colors', 'সকল রঙ')}</option>
                  {availableColors.map(c => (
                    <option key={c.name} value={c.name}>
                      {c.name}
                    </option>
                  ))}
                </select>

                <select
                  aria-label={bi('Filter by size', 'সাইজ অনুযায়ী ফিল্টার')}
                  value={selectedSizeFilter}
                  onChange={e => setSelectedSizeFilter(e.target.value)}
                  className="px-2.5 py-2 border border-[#E2E8F0] dark:border-[#1F3158] rounded-[10px] text-xs bg-white dark:bg-[#0E182E] text-[#172033] dark:text-white"
                >
                  <option value="All">{bi('All Sizes', 'সকল সাইজ')}</option>
                  {availableSizes.map(sz => (
                    <option key={sz} value={sz}>
                      {bi(`Size: ${sz}`, `সাইজ: ${sz}`)}
                    </option>
                  ))}
                </select>

                <select
                  aria-label={bi('Filter by stock status', 'স্টক অবস্থা অনুযায়ী ফিল্টার')}
                  value={stockFilter}
                  onChange={e => setStockFilter(e.target.value as any)}
                  className="px-2.5 py-2 border border-[#E2E8F0] dark:border-[#1F3158] rounded-[10px] text-xs bg-white dark:bg-[#0E182E] text-[#172033] dark:text-white"
                >
                  <option value="all">{bi('All Stock', 'সকল স্টক')}</option>
                  <option value="in_stock">{bi('In Stock', 'স্টকে আছে')}</option>
                  <option value="low_stock">{bi('Low Stock', 'কম স্টক')}</option>
                  <option value="out_of_stock">{bi('Out of Stock', 'স্টক শেষ')}</option>
                </select>

                <div className="col-span-2 sm:col-span-1 flex items-center gap-1.5 min-w-0">
                  <select
                    aria-label={bi('Filter by photo status', 'ছবির অবস্থা অনুযায়ী ফিল্টার')}
                    value={photoFilter}
                    onChange={e => setPhotoFilter(e.target.value as any)}
                    className="flex-1 min-w-0 px-2.5 py-2 border border-[#E2E8F0] dark:border-[#1F3158] rounded-[10px] text-xs bg-white dark:bg-[#0E182E] text-[#172033] dark:text-white"
                  >
                    <option value="all">{bi('All Photos', 'সকল ছবি')}</option>
                    <option value="has_photos">{bi('Has Photos', 'ছবি আছে')}</option>
                    <option value="missing_photos">{bi('Missing Photos', 'ছবি নেই')}</option>
                  </select>

                  <div className="inline-flex border border-[#E2E8F0] dark:border-[#1F3158] rounded-[10px] p-0.5 bg-slate-50 dark:bg-[#0E182E] shrink-0">
                    <button
                      type="button"
                      aria-label={bi('Grid view', 'গ্রিড ভিউ')}
                      onClick={() => setViewMode('grid')}
                      className={`p-1.5 rounded-[7px] cursor-pointer ${
                        viewMode === 'grid'
                          ? 'bg-white dark:bg-[#162344] text-[#087F8C] shadow-xs'
                          : 'text-slate-400'
                      }`}
                    >
                      <GridIcon className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={bi('List view', 'তালিকা ভিউ')}
                      onClick={() => setViewMode('list')}
                      className={`p-1.5 rounded-[7px] cursor-pointer ${
                        viewMode === 'list'
                          ? 'bg-white dark:bg-[#162344] text-[#087F8C] shadow-xs'
                          : 'text-slate-400'
                      }`}
                    >
                      <List className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Empty State */}
          {filteredProducts.length === 0 ? (
            <div className="adp-card p-12 text-center space-y-2">
              <Shirt className="w-10 h-10 text-slate-300 dark:text-slate-600 mx-auto" />
              <div className="text-sm font-bold text-[#172033] dark:text-white">
                {bi('No matching products in catalog', 'ক্যাটালগে কোনো মিল পাওয়া যায়নি')}
              </div>
              <p className="text-xs text-[#64748B] dark:text-slate-400">
                {bi('Try clearing search or filter criteria, or add products in Products & Variants.', 'সার্চ বা ফিল্টার পরিষ্কার করে আবার চেষ্টা করুন, অথবা পণ্য ও ভ্যারিয়েন্ট থেকে নতুন পণ্য যোগ করুন।')}
              </p>
            </div>
          ) : viewMode === 'grid' ? (
            /* Grid Gallery View */
            <div className="grid grid-cols-1 sm:grid-cols-2 min-[1200px]:grid-cols-3 2xl:grid-cols-4 gap-4">
              {filteredProducts.map(prod => {
                const colors = resolveProductColors(prod);
                const selectedColorId =
                  cardSelectedColor[prod.id] &&
                  colors.some(c => c.id === cardSelectedColor[prod.id])
                    ? cardSelectedColor[prod.id]
                    : colors[0]?.id;
                const activeColor = colors.find(c => c.id === selectedColorId);
                const previewUrl = resolveProductImage(prod, {
                  colorId: activeColor?.id,
                  colorName: activeColor?.colorName,
                });
                const cov = getColorUploadCoverage(prod);

                const effectiveCost = prod.totalUnitCost || prod.purchasePrice;
                const marginPct =
                  prod.salePrice > 0
                    ? Math.round(((prod.salePrice - effectiveCost) / prod.salePrice) * 100)
                    : 0;

                const matchingVariantForPos =
                  activeColor && prod.variants
                    ? prod.variants.find(
                        v =>
                          v.colorId === activeColor.id ||
                          normalizeColorKey(v.color) === normalizeColorKey(activeColor.colorName)
                      )
                    : undefined;

                return (
                  <div
                    key={prod.id}
                    className="adp-card overflow-hidden flex flex-col justify-between transition-all hover:shadow-md"
                  >
                    {/* Card Image Stage */}
                    <div
                      onClick={() =>
                        setDetailModalTarget({ product: prod, colorId: activeColor?.id })
                      }
                      className="relative aspect-[4/3] bg-[#F8FAFC] dark:bg-[#0E182E] border-b border-slate-100 dark:border-[#1F3158] overflow-hidden cursor-pointer group"
                    >
                      {previewUrl ? (
                        <img
                          src={previewUrl}
                          alt={`${prod.name}${activeColor ? ` - ${activeColor.colorName}` : ''}`}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                      ) : (
                        <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 text-slate-400 dark:text-slate-500 p-4 text-center">
                          <Shirt className="w-10 h-10" strokeWidth={1.4} />
                          <span className="text-[11px] font-medium">{bi('No photo uploaded', 'কোনো ছবি আপলোড হয়নি')}</span>
                        </div>
                      )}

                      {/* Top Overlay Metadata */}
                      <div className="absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 pointer-events-none">
                        <span className="px-2 py-0.5 rounded-md bg-slate-950/75 text-white text-[10px] font-semibold">
                          {prod.category}
                        </span>
                        <span className="px-2 py-0.5 rounded-md bg-slate-950/75 text-white text-[10px] font-mono-num font-bold">
                          {bi(`${formatNum(cov.totalImages)} photo${cov.totalImages === 1 ? '' : 's'}`, `${formatNum(cov.totalImages)}টি ছবি`)}
                        </span>
                      </div>

                      {activeColor && (
                        <div className="absolute bottom-2.5 left-2.5 inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-slate-950/75 text-white text-[10px] font-semibold pointer-events-none">
                          <span
                            className="w-2.5 h-2.5 rounded-full border border-white/60"
                            style={{ backgroundColor: activeColor.colorHex }}
                          />
                          <span>{activeColor.colorName}</span>
                        </div>
                      )}
                    </div>

                    {/* Card Details */}
                    <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <h3
                            onClick={() =>
                              setDetailModalTarget({ product: prod, colorId: activeColor?.id })
                            }
                            className="text-sm font-bold text-[#172033] dark:text-white leading-snug line-clamp-2 cursor-pointer hover:text-[#087F8C]"
                          >
                            {prod.name}
                          </h3>
                        </div>

                        <div className="text-[11px] text-[#64748B] dark:text-slate-400 font-mono flex items-center justify-between gap-2">
                          <span>{prod.code}</span>
                          <span
                            className={`font-semibold ${
                              prod.currentStock <= 0
                                ? 'text-rose-600 dark:text-rose-400'
                                : prod.currentStock <= prod.minStockAlert
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-emerald-700 dark:text-emerald-400'
                            }`}
                          >
                            {bi(`Stock: ${formatNum(prod.currentStock)}`, `স্টক: ${formatNum(prod.currentStock)}`)}
                          </span>
                        </div>

                        {/* Interactive Color Swatches */}
                        {colors.length > 0 && (
                          <div className="pt-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              {colors.map(c => {
                                const isSel = activeColor?.id === c.id;
                                const colorImg = resolveProductImage(prod, {
                                  colorId: c.id,
                                  colorName: c.colorName,
                                  fallbackToProductPrimary: false,
                                });
                                return (
                                  <button
                                    key={c.id}
                                    type="button"
                                    title={`${c.colorName}${colorImg ? bi(' (Photo linked)', ' (ছবি যুক্ত)') : bi(' (No photo)', ' (ছবি নেই)')}`}
                                    onClick={() =>
                                      setCardSelectedColor(prev => ({ ...prev, [prod.id]: c.id }))
                                    }
                                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[10px] font-medium cursor-pointer transition-all ${
                                      isSel
                                        ? 'border-[#087F8C] bg-[#087F8C]/10 text-[#087F8C] dark:text-[#5EEAD4]'
                                        : 'border-slate-200 dark:border-[#1F3158] text-[#64748B] dark:text-slate-300 hover:border-slate-300'
                                    }`}
                                  >
                                    <span
                                      className="w-2.5 h-2.5 rounded-full border border-slate-300 dark:border-slate-600 shrink-0"
                                      style={{ backgroundColor: c.colorHex }}
                                    />
                                    <span className="truncate max-w-[68px]">{c.colorName}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-[#1F3158]">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-base font-black font-mono-num text-[#172033] dark:text-white">
                            {formatMoney(prod.salePrice)}
                          </span>
                          {!showcaseMode && (
                            <span className="text-[11px] text-[#64748B] dark:text-slate-400 font-mono-num">
                              {bi('Cost', 'ক্রয়মূল্য')} {formatMoney(effectiveCost)} · {formatNum(marginPct)}%
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setDetailModalTarget({ product: prod, colorId: activeColor?.id })
                            }
                            className="flex-1 py-1.5 px-2 rounded-[8px] border border-[#E2E8F0] dark:border-[#1F3158] bg-slate-50 dark:bg-[#0E182E] hover:bg-slate-100 dark:hover:bg-[#162344] text-[11px] font-bold text-[#172033] dark:text-white cursor-pointer flex items-center justify-center gap-1"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>{bi('View', 'দেখুন')}</span>
                          </button>

                          {canManageCatalog && (
                            <button
                              type="button"
                              onClick={() => openColorStudioForProduct(prod.id)}
                              title={bi('Upload & manage color photos', 'রঙের ছবি আপলোড ও পরিচালনা করুন')}
                              className="py-1.5 px-2.5 rounded-[8px] border border-[#E2E8F0] dark:border-[#1F3158] bg-white dark:bg-[#101B35] hover:border-[#087F8C] text-[11px] font-bold text-[#087F8C] dark:text-[#5EEAD4] cursor-pointer flex items-center gap-1"
                            >
                              <Camera className="w-3.5 h-3.5" />
                              <span>{bi('Photos', 'ছবি')}</span>
                            </button>
                          )}

                          {onSelectForPOS && (
                            <button
                              type="button"
                              disabled={prod.currentStock <= 0}
                              onClick={() =>
                                onSelectForPOS(prod, matchingVariantForPos, activeColor?.id)
                              }
                              title={bi('Send selected product & color to POS', 'নির্বাচিত পণ্য ও রঙ POS-এ পাঠান')}
                              className="py-1.5 px-2.5 rounded-[8px] bg-[#087F8C] hover:bg-[#066974] text-white text-[11px] font-bold cursor-pointer disabled:opacity-45 flex items-center gap-1"
                            >
                              <ShoppingBag className="w-3.5 h-3.5" />
                              <span>POS</span>
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            /* List View */
            <div className="adp-card overflow-hidden">
              {/* Mobile Cards (<768px) */}
              <div className="md:hidden divide-y divide-slate-100 dark:divide-[#1F3158]">
                {filteredProducts.map(prod => {
                  const colors = resolveProductColors(prod);
                  const selectedColorId =
                    cardSelectedColor[prod.id] &&
                    colors.some(c => c.id === cardSelectedColor[prod.id])
                      ? cardSelectedColor[prod.id]
                      : colors[0]?.id;
                  const activeColor = colors.find(c => c.id === selectedColorId);
                  const thumbUrl = resolveProductImage(prod, {
                    colorId: activeColor?.id,
                    colorName: activeColor?.colorName,
                  });
                  const cov = getColorUploadCoverage(prod);

                  return (
                    <div key={prod.id} className="p-3.5 space-y-2.5 text-xs">
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <ProductThumbnail
                            src={thumbUrl}
                            alt={prod.name}
                            colorHex={activeColor?.colorHex}
                            colorName={activeColor?.colorName}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <div className="font-bold text-[#172033] dark:text-white truncate">
                              {prod.name}
                            </div>
                            <div className="text-[11px] font-mono text-[#64748B] dark:text-slate-400 truncate">
                              {prod.code} · {prod.category}
                            </div>
                          </div>
                        </div>
                        <div className="text-right shrink-0 font-mono-num">
                          <div className="font-extrabold text-[#172033] dark:text-white">
                            {formatMoney(prod.salePrice)}
                          </div>
                          {!showcaseMode && (
                            <div className="text-[10px] text-[#64748B] dark:text-slate-400">
                              {bi('Cost', 'ক্রয়মূল্য')} {formatMoney(prod.totalUnitCost || prod.purchasePrice)}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span className="font-mono-num text-slate-600 dark:text-slate-300">
                          {bi('Stock:', 'স্টক:')} <strong>{formatNum(prod.currentStock)} {prod.unit}</strong>
                        </span>
                        <span
                          className={`font-mono-num font-bold ${
                            cov.totalImages > 0
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-600 dark:text-amber-400'
                          }`}
                        >
                          {bi(
                            `${formatNum(cov.totalImages)} photos (${formatNum(cov.colorsWithImages)}/${formatNum(cov.totalColors)} colors)`,
                            `${formatNum(cov.totalImages)}টি ছবি (${formatNum(cov.colorsWithImages)}/${formatNum(cov.totalColors)} রঙ)`
                          )}
                        </span>
                      </div>

                      {colors.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {colors.map(c => (
                            <button
                              key={c.id}
                              type="button"
                              onClick={() =>
                                setCardSelectedColor(prev => ({ ...prev, [prod.id]: c.id }))
                              }
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] cursor-pointer ${
                                activeColor?.id === c.id
                                  ? 'border-[#087F8C] bg-[#087F8C]/10 text-[#087F8C] font-bold'
                                  : 'border-slate-200 dark:border-[#1F3158] text-slate-600 dark:text-slate-300'
                              }`}
                            >
                              <span
                                className="w-2 h-2 rounded-full border border-slate-300"
                                style={{ backgroundColor: c.colorHex }}
                              />
                              <span>{c.colorName}</span>
                            </button>
                          ))}
                        </div>
                      )}

                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() =>
                            setDetailModalTarget({ product: prod, colorId: activeColor?.id })
                          }
                          className="flex-1 py-2 px-2.5 rounded-lg border border-slate-200 dark:border-[#1F3158] text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-[#162344] cursor-pointer"
                        >
                          {bi('Details', 'বিস্তারিত')}
                        </button>
                        {canManageCatalog && (
                          <button
                            type="button"
                            onClick={() => openColorStudioForProduct(prod.id)}
                            className="flex-1 py-2 px-2.5 rounded-lg bg-[#087F8C] text-white text-[11px] font-bold hover:bg-[#066974] cursor-pointer"
                          >
                            {bi('Manage Photos', 'ছবি পরিচালনা')}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Tablet & Desktop Table (768px+) */}
              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#F8FAFC] dark:bg-[#0E182E] border-b border-[#E2E8F0] dark:border-[#1F3158] text-[#64748B] dark:text-slate-400">
                      <th className="py-3 px-4 font-bold uppercase text-[11px]">{bi('Product', 'পণ্য')}</th>
                      <th className="py-3 px-3 font-bold uppercase text-[11px]">{bi('Available Colors', 'উপলব্ধ রঙ')}</th>
                      <th className="py-3 px-3 font-bold uppercase text-[11px] text-center">{bi('Photos', 'ছবি')}</th>
                      <th className="py-3 px-3 font-bold uppercase text-[11px] text-right">{bi('Stock', 'স্টক')}</th>
                      <th className="py-3 px-3 font-bold uppercase text-[11px] text-right">{bi('Price', 'মূল্য')}</th>
                      {!showcaseMode && (
                        <th className="py-3 px-3 font-bold uppercase text-[11px] text-right">{bi('Cost', 'ক্রয়মূল্য')}</th>
                      )}
                      <th className="py-3 px-4 font-bold uppercase text-[11px] text-right">{bi('Actions', 'অ্যাকশন')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#1F3158]">
                    {filteredProducts.map(prod => {
                      const colors = resolveProductColors(prod);
                      const selectedColorId =
                        cardSelectedColor[prod.id] &&
                        colors.some(c => c.id === cardSelectedColor[prod.id])
                          ? cardSelectedColor[prod.id]
                          : colors[0]?.id;
                      const activeColor = colors.find(c => c.id === selectedColorId);
                      const thumbUrl = resolveProductImage(prod, {
                        colorId: activeColor?.id,
                        colorName: activeColor?.colorName,
                      });
                      const cov = getColorUploadCoverage(prod);

                      return (
                        <tr
                          key={prod.id}
                          className="hover:bg-[#F8FAFC] dark:hover:bg-[#162344]/60 transition-colors"
                        >
                          <td className="py-2.5 px-4">
                            <div className="flex items-center gap-3">
                              <ProductThumbnail
                                src={thumbUrl}
                                alt={prod.name}
                                colorHex={activeColor?.colorHex}
                                colorName={activeColor?.colorName}
                                size="sm"
                              />
                              <div>
                                <div className="font-bold text-[#172033] dark:text-white">
                                  {prod.name}
                                </div>
                                <div className="text-[11px] font-mono text-[#64748B] dark:text-slate-400">
                                  {prod.code} · {prod.category}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="flex flex-wrap gap-1">
                              {colors.length === 0 ? (
                                <span className="text-slate-400">—</span>
                              ) : (
                                colors.map(c => (
                                  <button
                                    key={c.id}
                                    type="button"
                                    onClick={() =>
                                      setCardSelectedColor(prev => ({ ...prev, [prod.id]: c.id }))
                                    }
                                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] cursor-pointer ${
                                      activeColor?.id === c.id
                                        ? 'border-[#087F8C] bg-[#087F8C]/10 text-[#087F8C] font-bold'
                                        : 'border-slate-200 dark:border-[#1F3158] text-slate-600 dark:text-slate-300'
                                    }`}
                                  >
                                    <span
                                      className="w-2 h-2 rounded-full border border-slate-300"
                                      style={{ backgroundColor: c.colorHex }}
                                    />
                                    <span>{c.colorName}</span>
                                  </button>
                                ))
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-center font-mono-num">
                            <span
                              className={`font-bold ${
                                cov.totalImages > 0
                                  ? 'text-emerald-700 dark:text-emerald-400'
                                  : 'text-amber-600 dark:text-amber-400'
                              }`}
                            >
                              {formatNum(cov.totalImages)}
                            </span>
                            {cov.totalColors > 0 && (
                              <span className="text-[10px] text-slate-400 block">
                                {bi(`${formatNum(cov.colorsWithImages)}/${formatNum(cov.totalColors)} colors`, `${formatNum(cov.colorsWithImages)}/${formatNum(cov.totalColors)} রঙ`)}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-num font-bold text-[#172033] dark:text-white">
                            {formatNum(prod.currentStock)} {prod.unit}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-num font-bold text-[#172033] dark:text-white">
                            {formatMoney(prod.salePrice)}
                          </td>
                          {!showcaseMode && (
                            <td className="py-2.5 px-3 text-right font-mono-num text-[#64748B] dark:text-slate-400">
                              {formatMoney(prod.totalUnitCost || prod.purchasePrice)}
                            </td>
                          )}
                          <td className="py-2.5 px-4 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  setDetailModalTarget({ product: prod, colorId: activeColor?.id })
                                }
                                className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#1F3158] text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-[#162344] cursor-pointer"
                              >
                                {bi('Details', 'বিস্তারিত')}
                              </button>
                              {canManageCatalog && (
                                <button
                                  type="button"
                                  onClick={() => openColorStudioForProduct(prod.id)}
                                  className="px-2.5 py-1 rounded-lg bg-[#087F8C] text-white text-[11px] font-bold hover:bg-[#066974] cursor-pointer"
                                >
                                  {bi('Manage Photos', 'ছবি পরিচালনা')}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* Product Gallery Detail Modal */}
      <ProductDetailGalleryModal
        product={detailModalTarget?.product || null}
        initialColorId={detailModalTarget?.colorId}
        showcaseMode={showcaseMode}
        canManagePhotos={canManageCatalog}
        onClose={() => setDetailModalTarget(null)}
        onManagePhotos={productId => openColorStudioForProduct(productId)}
        onAddToPOS={onSelectForPOS}
      />
    </div>
  );
};
