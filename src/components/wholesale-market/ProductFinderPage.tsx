import React, { useMemo, useState } from 'react';
import {
  Search,
  Plus,
  Edit3,
  Trash2,
  Package,
  MapPin,
  TrendingUp,
  Heart,
  X,
  AlertCircle,
} from 'lucide-react';
import type {
  WholesaleMarket,
  WholesaleMarketProduct,
  WholesaleMarketSnapshot,
  WholesalePriceType,
} from '../../types/wholesaleMarket';
import { COMMON_PRODUCT_SUGGESTIONS } from '../../types/wholesaleMarket';
import {
  deleteWholesaleProduct,
  saveWholesaleProduct,
  toggleWholesaleFavorite,
} from '../../services/wholesaleMarketService';
import { formatCurrencyBDT, normalizeCompareText } from '../../utils/wholesaleMarketUtils';

interface ProductFinderPageProps {
  snapshot: WholesaleMarketSnapshot;
  businessId: string;
  userId?: string | null;
  currencySymbol: string;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  initialSearchQuery?: string;
  onRefresh: () => Promise<void>;
  onOpenMarket: (market: WholesaleMarket) => void;
  onRecordPriceForProduct: (product: WholesaleMarketProduct) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

interface ProductFormState {
  id?: string;
  marketId: string;
  categoryId: string;
  productName: string;
  subcategory: string;
  unit: string;
  minOrderQty: string;
  qualityGrade: string;
  indicativePriceMin: string;
  indicativePriceMax: string;
  priceStatus: WholesalePriceType;
  notes: string;
  isActive: boolean;
}

const EMPTY_FORM: ProductFormState = {
  marketId: '',
  categoryId: '',
  productName: '',
  subcategory: '',
  unit: 'pcs',
  minOrderQty: '',
  qualityGrade: '',
  indicativePriceMin: '',
  indicativePriceMax: '',
  priceStatus: 'indicative',
  notes: '',
  isActive: true,
};

export const ProductFinderPage: React.FC<ProductFinderPageProps> = ({
  snapshot,
  businessId,
  userId,
  currencySymbol,
  canCreate,
  canEdit,
  canDelete,
  initialSearchQuery = '',
  onRefresh,
  onOpenMarket,
  onRecordPriceForProduct,
  onNotify,
}) => {
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery);
  const [categoryFilter, setCategoryFilter] = useState('');
  const [districtFilter, setDistrictFilter] = useState('');
  const [marketFilter, setMarketFilter] = useState('');
  const [priceTypeFilter, setPriceTypeFilter] = useState<'all' | WholesalePriceType>('all');
  const [minPrice, setMinPrice] = useState('');
  const [maxPrice, setMaxPrice] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<ProductFormState>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WholesaleMarketProduct | null>(null);
  const [deleting, setDeleting] = useState(false);

  const marketById = useMemo(
    () => new Map(snapshot.markets.map(m => [m.id, m])),
    [snapshot.markets]
  );

  const categoryById = useMemo(
    () => new Map(snapshot.categories.map(c => [c.id, c])),
    [snapshot.categories]
  );

  const favoriteProductIds = useMemo(
    () =>
      new Set(
        snapshot.favorites.filter(f => f.entityType === 'product').map(f => f.entityId)
      ),
    [snapshot.favorites]
  );

  const districts = useMemo(() => {
    const set = new Set<string>();
    snapshot.markets.forEach(m => {
      if (m.district) set.add(m.district);
    });
    return Array.from(set).sort();
  }, [snapshot.markets]);

  const filteredProducts = useMemo(() => {
    const q = normalizeCompareText(searchQuery);
    const minP = minPrice.trim() !== '' ? Number(minPrice) : null;
    const maxP = maxPrice.trim() !== '' ? Number(maxPrice) : null;

    return snapshot.products.filter(p => {
      const market = marketById.get(p.marketId);
      if (categoryFilter && p.categoryId !== categoryFilter) return false;
      if (marketFilter && p.marketId !== marketFilter) return false;
      if (districtFilter && market?.district !== districtFilter) return false;
      if (priceTypeFilter !== 'all' && p.priceStatus !== priceTypeFilter) return false;

      if (minP !== null && Number.isFinite(minP)) {
        const compareVal = p.indicativePriceMax ?? p.indicativePriceMin;
        if (compareVal === null || compareVal === undefined || compareVal < minP) return false;
      }
      if (maxP !== null && Number.isFinite(maxP)) {
        const compareVal = p.indicativePriceMin ?? p.indicativePriceMax;
        if (compareVal === null || compareVal === undefined || compareVal > maxP) return false;
      }

      if (q) {
        const catName = p.categoryId ? categoryById.get(p.categoryId)?.name || '' : '';
        const haystack = [
          p.productName,
          p.subcategory,
          p.qualityGrade,
          p.notes,
          catName,
          market?.name,
          market?.district,
          market?.areaLocality,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
  }, [
    snapshot.products,
    marketById,
    categoryById,
    searchQuery,
    categoryFilter,
    districtFilter,
    marketFilter,
    priceTypeFilter,
    minPrice,
    maxPrice,
  ]);

  const openCreateModal = () => {
    setForm({
      ...EMPTY_FORM,
      marketId: snapshot.markets[0]?.id || '',
    });
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (product: WholesaleMarketProduct) => {
    setForm({
      id: product.id,
      marketId: product.marketId,
      categoryId: product.categoryId || '',
      productName: product.productName,
      subcategory: product.subcategory || '',
      unit: product.unit || 'pcs',
      minOrderQty: product.minOrderQty !== null && product.minOrderQty !== undefined ? String(product.minOrderQty) : '',
      qualityGrade: product.qualityGrade || '',
      indicativePriceMin:
        product.indicativePriceMin !== null && product.indicativePriceMin !== undefined
          ? String(product.indicativePriceMin)
          : '',
      indicativePriceMax:
        product.indicativePriceMax !== null && product.indicativePriceMax !== undefined
          ? String(product.indicativePriceMax)
          : '',
      priceStatus: product.priceStatus,
      notes: product.notes || '',
      isActive: product.isActive,
    });
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.marketId) {
      setFormError('Select a wholesale market first.');
      return;
    }
    if (!form.productName.trim()) {
      setFormError('Product name is required.');
      return;
    }
    const minVal = form.indicativePriceMin.trim() ? Number(form.indicativePriceMin) : null;
    const maxVal = form.indicativePriceMax.trim() ? Number(form.indicativePriceMax) : null;
    if (minVal !== null && (!Number.isFinite(minVal) || minVal < 0)) {
      setFormError('Minimum price must be a non-negative number.');
      return;
    }
    if (maxVal !== null && (!Number.isFinite(maxVal) || maxVal < 0)) {
      setFormError('Maximum price must be a non-negative number.');
      return;
    }
    if (minVal !== null && maxVal !== null && maxVal < minVal) {
      setFormError('Maximum price cannot be less than minimum price.');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      await saveWholesaleProduct({
        id: form.id,
        businessId,
        marketId: form.marketId,
        categoryId: form.categoryId || null,
        productName: form.productName.trim(),
        subcategory: form.subcategory,
        unit: form.unit.trim() || 'pcs',
        minOrderQty: form.minOrderQty.trim() ? Number(form.minOrderQty) : null,
        qualityGrade: form.qualityGrade,
        indicativePriceMin: minVal,
        indicativePriceMax: maxVal,
        priceStatus: form.priceStatus,
        notes: form.notes,
        isActive: form.isActive,
        createdBy: userId || null,
      });
      await onRefresh();
      setModalOpen(false);
      onNotify(form.id ? 'Product listing updated.' : 'Product added to market catalog.', 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save product.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await deleteWholesaleProduct(businessId, deleteTarget.id);
      await onRefresh();
      setDeleteTarget(null);
      onNotify('Product listing deleted.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete product.', 'error');
    } finally {
      setDeleting(false);
    }
  };

  const handleToggleFavorite = async (productId: string) => {
    if (!userId) {
      onNotify('Sign in to save favorite products.', 'error');
      return;
    }
    try {
      const added = await toggleWholesaleFavorite({
        businessId,
        userId,
        entityType: 'product',
        entityId: productId,
        currentlyFavorited: favoriteProductIds.has(productId),
      });
      await onRefresh();
      onNotify(added ? 'Added to favorites.' : 'Removed from favorites.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update favorite.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Search */}
      <div className="adp-card p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-[var(--text-primary,#0F172A)]">
              Product Finder
            </h2>
            <p className="text-xs text-[var(--text-secondary,#475569)] mt-0.5">
              Search verified and saved wholesale product listings across your recorded markets.
            </p>
          </div>
          {canCreate && (
            <button
              type="button"
              onClick={openCreateModal}
              disabled={snapshot.markets.length === 0}
              className="ptv-btn ptv-btn-primary px-3.5 py-2 text-xs self-start sm:self-auto disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Product Listing</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <div className="relative lg:col-span-2">
            <Search className="w-4 h-4 text-[var(--text-tertiary,#64748B)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              list="wmg-product-suggestions"
              placeholder="Search T-Shirts, Panjabi, Bags, Hijab..."
              className="adp-input pl-9 w-full text-sm"
            />
            <datalist id="wmg-product-suggestions">
              {COMMON_PRODUCT_SUGGESTIONS.map(s => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </div>

          <select
            value={categoryFilter}
            onChange={e => setCategoryFilter(e.target.value)}
            className="adp-input text-sm"
          >
            <option value="">All Categories</option>
            {snapshot.categories.map(c => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            value={districtFilter}
            onChange={e => setDistrictFilter(e.target.value)}
            className="adp-input text-sm"
          >
            <option value="">All Districts</option>
            {districts.map(d => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <select
            value={marketFilter}
            onChange={e => setMarketFilter(e.target.value)}
            className="adp-input text-sm"
          >
            <option value="">All Markets</option>
            {snapshot.markets.map(m => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>

          <select
            value={priceTypeFilter}
            onChange={e => setPriceTypeFilter(e.target.value as 'all' | WholesalePriceType)}
            className="adp-input text-sm"
          >
            <option value="all">All Price Types</option>
            <option value="verified">Verified Only</option>
            <option value="indicative">Indicative Only</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs text-[var(--text-secondary,#475569)]">Price Range ({currencySymbol}):</span>
            <input
              type="number"
              min="0"
              value={minPrice}
              onChange={e => setMinPrice(e.target.value)}
              placeholder="Min"
              className="adp-input w-24 text-xs py-1.5 font-mono-num"
            />
            <span className="text-xs text-[var(--text-tertiary,#64748B)]">to</span>
            <input
              type="number"
              min="0"
              value={maxPrice}
              onChange={e => setMaxPrice(e.target.value)}
              placeholder="Max"
              className="adp-input w-24 text-xs py-1.5 font-mono-num"
            />
          </div>
          {(searchQuery || categoryFilter || districtFilter || marketFilter || priceTypeFilter !== 'all' || minPrice || maxPrice) && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setCategoryFilter('');
                setDistrictFilter('');
                setMarketFilter('');
                setPriceTypeFilter('all');
                setMinPrice('');
                setMaxPrice('');
              }}
              className="text-xs font-medium text-[#1D4ED8] hover:underline"
            >
              Reset filters
            </button>
          )}
          <span className="text-xs text-[var(--text-tertiary,#64748B)] ml-auto font-mono-num">
            {filteredProducts.length} listing{filteredProducts.length === 1 ? '' : 's'}
          </span>
        </div>
      </div>

      {/* Results Table */}
      <div className="adp-card overflow-hidden">
        {snapshot.markets.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Package className="w-8 h-8 text-[var(--text-tertiary,#64748B)] mx-auto" />
            <p className="text-sm font-medium text-[var(--text-primary,#0F172A)]">
              No markets recorded yet
            </p>
            <p className="text-xs text-[var(--text-secondary,#475569)]">
              Add a wholesale market in All Markets before linking product availability listings.
            </p>
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Search className="w-8 h-8 text-[var(--text-tertiary,#64748B)] mx-auto" />
            <p className="text-sm font-medium text-[var(--text-primary,#0F172A)]">
              No matching product listings found
            </p>
            <p className="text-xs text-[var(--text-secondary,#475569)]">
              Only products explicitly saved to a market appear here. Add a listing when verified.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="ptv-table w-full text-left border-collapse">
              <thead>
                <tr>
                  <th className="px-4 py-3 text-xs font-semibold">Product</th>
                  <th className="px-4 py-3 text-xs font-semibold">Market</th>
                  <th className="px-4 py-3 text-xs font-semibold">Category</th>
                  <th className="px-4 py-3 text-xs font-semibold">Unit / MOQ</th>
                  <th className="px-4 py-3 text-xs font-semibold text-right">Price Range</th>
                  <th className="px-4 py-3 text-xs font-semibold">Status</th>
                  <th className="px-4 py-3 text-xs font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-color,#E2E8F0)]">
                {filteredProducts.map(p => {
                  const market = marketById.get(p.marketId);
                  const category = p.categoryId ? categoryById.get(p.categoryId) : null;
                  const isFav = favoriteProductIds.has(p.id);
                  const hasMin = p.indicativePriceMin !== null && p.indicativePriceMin !== undefined;
                  const hasMax = p.indicativePriceMax !== null && p.indicativePriceMax !== undefined;

                  return (
                    <tr key={p.id} className="hover:bg-[var(--bg-surface-muted,#F8FAFC)]">
                      <td className="px-4 py-3">
                        <div className="font-medium text-sm text-[var(--text-primary,#0F172A)]">
                          {p.productName}
                        </div>
                        {(p.subcategory || p.qualityGrade) && (
                          <div className="text-xs text-[var(--text-secondary,#475569)]">
                            {[p.subcategory, p.qualityGrade].filter(Boolean).join(' · ')}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {market ? (
                          <button
                            type="button"
                            onClick={() => onOpenMarket(market)}
                            className="inline-flex items-center gap-1 text-sm font-medium text-[#1D4ED8] hover:underline text-left"
                          >
                            <MapPin className="w-3.5 h-3.5 shrink-0" />
                            <span>{market.name}</span>
                          </button>
                        ) : (
                          <span className="text-xs text-[var(--text-tertiary,#64748B)]">—</span>
                        )}
                        {market && (
                          <div className="text-xs text-[var(--text-secondary,#475569)]">
                            {market.district}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--text-secondary,#475569)]">
                        {category?.name || '—'}
                      </td>
                      <td className="px-4 py-3 text-xs font-mono-num text-[var(--text-secondary,#475569)]">
                        {p.unit}
                        {p.minOrderQty ? ` · MOQ ${p.minOrderQty}` : ''}
                      </td>
                      <td className="px-4 py-3 text-right text-sm font-mono-num text-[var(--text-primary,#0F172A)]">
                        {hasMin && hasMax
                          ? `${formatCurrencyBDT(p.indicativePriceMin, currencySymbol)} – ${formatCurrencyBDT(p.indicativePriceMax, currencySymbol)}`
                          : hasMin
                          ? formatCurrencyBDT(p.indicativePriceMin, currencySymbol)
                          : hasMax
                          ? formatCurrencyBDT(p.indicativePriceMax, currencySymbol)
                          : 'Not recorded'}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`text-xs font-medium ${
                            p.priceStatus === 'verified'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }`}
                        >
                          {p.priceStatus === 'verified' ? 'Verified' : 'Indicative'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => handleToggleFavorite(p.id)}
                            title={isFav ? 'Remove from favorites' : 'Save to favorites'}
                            className={`p-1.5 rounded-lg hover:bg-[var(--bg-surface-muted,#F1F5F9)] ${
                              isFav ? 'text-rose-500' : 'text-[var(--text-tertiary,#64748B)]'
                            }`}
                          >
                            <Heart className={`w-4 h-4 ${isFav ? 'fill-current' : ''}`} />
                          </button>
                          <button
                            type="button"
                            onClick={() => onRecordPriceForProduct(p)}
                            title="Record new price entry"
                            className="p-1.5 rounded-lg text-[#0891B2] hover:bg-cyan-500/10"
                          >
                            <TrendingUp className="w-4 h-4" />
                          </button>
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => openEditModal(p)}
                              title="Edit product"
                              className="p-1.5 rounded-lg text-[var(--text-secondary,#475569)] hover:bg-[var(--bg-surface-muted,#F1F5F9)]"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setDeleteTarget(p)}
                              title="Delete product"
                              className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-500/10"
                            >
                              <Trash2 className="w-4 h-4" />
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
        )}
      </div>

      {/* Add/Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-center justify-center p-4">
          <div className="adp-card w-full max-w-xl max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[var(--text-primary,#0F172A)]">
                {form.id ? 'Edit Product Listing' : 'Add Product Listing'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-[var(--bg-surface-muted,#F1F5F9)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="flex items-start gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 text-xs font-medium">
                  <span>Wholesale Market *</span>
                  <select
                    required
                    value={form.marketId}
                    onChange={e => setForm(f => ({ ...f, marketId: e.target.value }))}
                    className="adp-input w-full text-sm"
                  >
                    <option value="">Select market...</option>
                    {snapshot.markets.map(m => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.district})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-xs font-medium">
                  <span>Category</span>
                  <select
                    value={form.categoryId}
                    onChange={e => setForm(f => ({ ...f, categoryId: e.target.value }))}
                    className="adp-input w-full text-sm"
                  >
                    <option value="">Uncategorized</option>
                    {snapshot.categories.map(c => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1 text-xs font-medium sm:col-span-2">
                  <span>Product Name *</span>
                  <input
                    type="text"
                    required
                    list="wmg-product-suggestions-modal"
                    value={form.productName}
                    onChange={e => setForm(f => ({ ...f, productName: e.target.value }))}
                    placeholder="e.g., Cotton Polo Shirts"
                    className="adp-input w-full text-sm"
                  />
                  <datalist id="wmg-product-suggestions-modal">
                    {COMMON_PRODUCT_SUGGESTIONS.map(s => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>
                </label>

                <label className="space-y-1 text-xs font-medium">
                  <span>Subcategory</span>
                  <input
                    type="text"
                    value={form.subcategory}
                    onChange={e => setForm(f => ({ ...f, subcategory: e.target.value }))}
                    placeholder="Optional"
                    className="adp-input w-full text-sm"
                  />
                </label>

                <label className="space-y-1 text-xs font-medium">
                  <span>Quality Grade</span>
                  <input
                    type="text"
                    value={form.qualityGrade}
                    onChange={e => setForm(f => ({ ...f, qualityGrade: e.target.value }))}
                    placeholder="e.g., Export / Local"
                    className="adp-input w-full text-sm"
                  />
                </label>

                <label className="space-y-1 text-xs font-medium">
                  <span>Unit *</span>
                  <input
                    type="text"
                    required
                    value={form.unit}
                    onChange={e => setForm(f => ({ ...f, unit: e.target.value }))}
                    placeholder="pcs, dozen, kg, set"
                    className="adp-input w-full text-sm"
                  />
                </label>

                <label className="space-y-1 text-xs font-medium">
                  <span>Min Order Qty (MOQ)</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={form.minOrderQty}
                    onChange={e => setForm(f => ({ ...f, minOrderQty: e.target.value }))}
                    placeholder="Optional"
                    className="adp-input w-full text-sm font-mono-num"
                  />
                </label>

                <label className="space-y-1 text-xs font-medium">
                  <span>Min Price ({currencySymbol})</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={form.indicativePriceMin}
                    onChange={e => setForm(f => ({ ...f, indicativePriceMin: e.target.value }))}
                    placeholder="Optional"
                    className="adp-input w-full text-sm font-mono-num"
                  />
                </label>

                <label className="space-y-1 text-xs font-medium">
                  <span>Max Price ({currencySymbol})</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={form.indicativePriceMax}
                    onChange={e => setForm(f => ({ ...f, indicativePriceMax: e.target.value }))}
                    placeholder="Optional"
                    className="adp-input w-full text-sm font-mono-num"
                  />
                </label>

                <label className="space-y-1 text-xs font-medium sm:col-span-2">
                  <span>Price Label</span>
                  <select
                    value={form.priceStatus}
                    onChange={e =>
                      setForm(f => ({ ...f, priceStatus: e.target.value as WholesalePriceType }))
                    }
                    className="adp-input w-full text-sm"
                  >
                    <option value="indicative">Indicative (estimate only)</option>
                    <option value="verified">Verified (confirmed in market)</option>
                  </select>
                </label>

                <label className="space-y-1 text-xs font-medium sm:col-span-2">
                  <span>Notes</span>
                  <textarea
                    rows={2}
                    value={form.notes}
                    onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
                    placeholder="Availability details, lane/building info..."
                    className="adp-input w-full text-sm"
                  />
                </label>
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-color,#E2E8F0)]">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="ptv-btn ptv-btn-outline px-4 py-2 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="ptv-btn ptv-btn-primary px-4 py-2 text-xs disabled:opacity-60"
                >
                  {saving ? 'Saving...' : form.id ? 'Update Listing' : 'Save Listing'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirm */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="adp-card w-full max-w-md p-6 space-y-4">
            <h3 className="text-base font-semibold text-[var(--text-primary,#0F172A)]">
              Delete Product Listing?
            </h3>
            <p className="text-xs text-[var(--text-secondary,#475569)]">
              Remove <strong>{deleteTarget.productName}</strong> from this market catalog? Existing append-only price history records will be preserved.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="ptv-btn ptv-btn-outline px-3.5 py-2 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deleting}
                className="ptv-btn bg-rose-600 text-white hover:bg-rose-700 px-3.5 py-2 text-xs rounded-lg disabled:opacity-60"
              >
                {deleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
