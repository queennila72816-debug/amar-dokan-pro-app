import React, { useMemo, useState } from 'react';
import {
  Plus,
  Search,
  History,
  TrendingUp,
  TrendingDown,
  Minus,
  X,
  Download,
} from 'lucide-react';
import type {
  ComputedPriceComparison,
  WholesaleMarketProduct,
  WholesaleMarketSnapshot,
  WholesalePriceType,
} from '../../types/wholesaleMarket';
import { COMMON_PRODUCT_SUGGESTIONS } from '../../types/wholesaleMarket';
import { recordWholesalePrice } from '../../services/wholesaleMarketService';
import {
  buildPriceComparisons,
  formatCurrencyBDT,
  normalizeCompareText,
} from '../../utils/wholesaleMarketUtils';
import { exportRowsToCsv } from '../../utils/wholesaleMarketExport';

interface PriceListPageProps {
  snapshot: WholesaleMarketSnapshot;
  businessId: string;
  userId?: string | null;
  currencySymbol: string;
  canCreate: boolean;
  canExport: boolean;
  prefillProduct?: WholesaleMarketProduct | null;
  onClearPrefill?: () => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export const PriceListPage: React.FC<PriceListPageProps> = ({
  snapshot,
  businessId,
  userId,
  currencySymbol,
  canCreate,
  canExport,
  prefillProduct,
  onClearPrefill,
  onRefresh,
  onNotify,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [marketFilter, setMarketFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | WholesalePriceType>('all');
  const [historyTarget, setHistoryTarget] = useState<ComputedPriceComparison | null>(null);

  const [modalOpen, setModalOpen] = useState(Boolean(prefillProduct));
  const [marketId, setMarketId] = useState(prefillProduct?.marketId || snapshot.markets[0]?.id || '');
  const [productName, setProductName] = useState(prefillProduct?.productName || '');
  const [supplierId, setSupplierId] = useState('');
  const [unit, setUnit] = useState(prefillProduct?.unit || 'pcs');
  const [recordedPrice, setRecordedPrice] = useState('');
  const [minOrderQty, setMinOrderQty] = useState(
    prefillProduct?.minOrderQty ? String(prefillProduct.minOrderQty) : ''
  );
  const [priceType, setPriceType] = useState<WholesalePriceType>('verified');
  const [recordedDate, setRecordedDate] = useState(new Date().toISOString().slice(0, 10));
  const [qualityNote, setQualityNote] = useState('');
  const [sourceNote, setSourceNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const marketById = useMemo(
    () => new Map(snapshot.markets.map(m => [m.id, m])),
    [snapshot.markets]
  );

  const comparisons = useMemo(
    () => buildPriceComparisons(snapshot.priceHistory),
    [snapshot.priceHistory]
  );

  const filtered = useMemo(() => {
    const q = normalizeCompareText(searchQuery);
    return comparisons.filter(c => {
      if (marketFilter && c.marketId !== marketFilter) return false;
      if (typeFilter !== 'all' && c.currentType !== typeFilter) return false;
      if (q) {
        const marketName = marketById.get(c.marketId)?.name || '';
        const hay = `${c.productName} ${c.unit} ${marketName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [comparisons, marketFilter, typeFilter, searchQuery, marketById]);

  const openNewEntry = () => {
    setMarketId(snapshot.markets[0]?.id || '');
    setProductName('');
    setSupplierId('');
    setUnit('pcs');
    setRecordedPrice('');
    setMinOrderQty('');
    setPriceType('verified');
    setRecordedDate(new Date().toISOString().slice(0, 10));
    setQualityNote('');
    setSourceNote('');
    setFormError(null);
    setModalOpen(true);
  };

  const handleRecordPrice = async (e: React.FormEvent) => {
    e.preventDefault();
    const priceNum = Number(recordedPrice);
    if (!marketId || !productName.trim() || !Number.isFinite(priceNum) || priceNum < 0) {
      setFormError('Market, product name, and valid non-negative price are required.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      await recordWholesalePrice({
        businessId,
        marketId,
        productId: prefillProduct?.id || null,
        supplierId: supplierId || null,
        productName: productName.trim(),
        unit: unit.trim() || 'pcs',
        recordedPrice: priceNum,
        minOrderQty: minOrderQty.trim() ? Number(minOrderQty) : null,
        priceType,
        qualityNote,
        sourceNote,
        recordedDate,
        recordedBy: userId || null,
      });
      await onRefresh();
      setModalOpen(false);
      onClearPrefill?.();
      onNotify('New price entry appended to history.', 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to record price.');
    } finally {
      setSaving(false);
    }
  };

  const handleExport = () => {
    exportRowsToCsv(
      `wholesale-price-comparison-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Product', 'Market', 'Unit', 'Current Price', 'Previous Price', 'Delta', 'Type', 'Entries', 'Last Recorded'],
      filtered.map(c => [
        c.productName,
        marketById.get(c.marketId)?.name || '',
        c.unit,
        c.currentPrice,
        c.previousPrice ?? '',
        c.deltaAmount ?? '',
        c.currentType,
        c.entryCount,
        c.currentDate,
      ])
    );
  };

  return (
    <div className="space-y-5">
      <div className="adp-card p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-[var(--text-primary,#0F172A)]">
              Wholesale Price List & History
            </h2>
            <p className="text-xs text-[var(--text-secondary,#475569)] mt-0.5">
              Append-only price ledger — previous entries are never overwritten so you can track real market trends.
            </p>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-auto">
            {canExport && filtered.length > 0 && (
              <button
                type="button"
                onClick={handleExport}
                className="ptv-btn ptv-btn-outline px-3 py-2 text-xs"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            )}
            {canCreate && (
              <button
                type="button"
                onClick={openNewEntry}
                disabled={snapshot.markets.length === 0}
                className="ptv-btn ptv-btn-primary px-3.5 py-2 text-xs disabled:opacity-50"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Record Price</span>
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div className="relative sm:col-span-2">
            <Search className="w-4 h-4 text-[var(--text-tertiary,#64748B)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search product or market..."
              className="adp-input pl-9 w-full text-sm"
            />
          </div>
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
            value={typeFilter}
            onChange={e => setTypeFilter(e.target.value as 'all' | WholesalePriceType)}
            className="adp-input text-sm"
          >
            <option value="all">All Types</option>
            <option value="verified">Verified</option>
            <option value="indicative">Indicative</option>
          </select>
        </div>
      </div>

      <div className="adp-card overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <History className="w-8 h-8 text-[var(--text-tertiary,#64748B)] mx-auto" />
            <p className="text-sm font-medium text-[var(--text-primary,#0F172A)]">
              No wholesale prices recorded yet
            </p>
            <p className="text-xs text-[var(--text-secondary,#475569)]">
              Record observed wholesale rates with date and source note to build accurate trend comparisons.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="ptv-table w-full text-left border-collapse">
              <thead>
                <tr>
                  <th className="px-4 py-3 text-xs font-semibold">Product</th>
                  <th className="px-4 py-3 text-xs font-semibold">Market</th>
                  <th className="px-4 py-3 text-xs font-semibold text-right">Current</th>
                  <th className="px-4 py-3 text-xs font-semibold text-right">Previous</th>
                  <th className="px-4 py-3 text-xs font-semibold text-right">Change</th>
                  <th className="px-4 py-3 text-xs font-semibold">Type</th>
                  <th className="px-4 py-3 text-xs font-semibold">Last Date</th>
                  <th className="px-4 py-3 text-xs font-semibold text-right">History</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-color,#E2E8F0)]">
                {filtered.map(row => {
                  const market = marketById.get(row.marketId);
                  return (
                    <tr key={row.key} className="hover:bg-[var(--bg-surface-muted,#F8FAFC)]">
                      <td className="px-4 py-3">
                        <div className="text-sm font-medium text-[var(--text-primary,#0F172A)]">
                          {row.productName}
                        </div>
                        <div className="text-xs text-[var(--text-tertiary,#64748B)]">per {row.unit}</div>
                      </td>
                      <td className="px-4 py-3 text-xs text-[var(--text-secondary,#475569)]">
                        {market?.name || '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num text-sm font-semibold text-[var(--text-primary,#0F172A)]">
                        {formatCurrencyBDT(row.currentPrice, currencySymbol)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num text-xs text-[var(--text-secondary,#475569)]">
                        {row.previousPrice !== null
                          ? formatCurrencyBDT(row.previousPrice, currencySymbol)
                          : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num text-xs">
                        {row.deltaAmount === null ? (
                          <span className="text-[var(--text-tertiary,#64748B)]">—</span>
                        ) : row.deltaAmount > 0 ? (
                          <span className="inline-flex items-center gap-1 text-rose-600">
                            <TrendingUp className="w-3.5 h-3.5" />
                            +{formatCurrencyBDT(row.deltaAmount, currencySymbol)}
                            {row.deltaPercent !== null ? ` (${row.deltaPercent > 0 ? '+' : ''}${row.deltaPercent}%)` : ''}
                          </span>
                        ) : row.deltaAmount < 0 ? (
                          <span className="inline-flex items-center gap-1 text-emerald-600">
                            <TrendingDown className="w-3.5 h-3.5" />
                            {formatCurrencyBDT(row.deltaAmount, currencySymbol)}
                            {row.deltaPercent !== null ? ` (${row.deltaPercent}%)` : ''}
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[var(--text-tertiary,#64748B)]">
                            <Minus className="w-3.5 h-3.5" />
                            Unchanged
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs font-medium">
                        <span
                          className={
                            row.currentType === 'verified'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-amber-700 dark:text-amber-400'
                          }
                        >
                          {row.currentType === 'verified' ? 'Verified' : 'Indicative'}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-xs font-mono-num text-[var(--text-secondary,#475569)]">
                        {row.currentDate}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setHistoryTarget(row)}
                          className="text-xs font-medium text-[#1D4ED8] hover:underline font-mono-num"
                        >
                          {row.entryCount} entr{row.entryCount === 1 ? 'y' : 'ies'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Record Price Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="adp-card w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">Record Wholesale Price (Append-Only)</h3>
              <button
                type="button"
                onClick={() => {
                  setModalOpen(false);
                  onClearPrefill?.();
                }}
                className="p-1.5 rounded-lg hover:bg-[var(--bg-surface-muted,#F1F5F9)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {formError && (
              <div className="text-xs text-rose-700 bg-rose-500/10 border border-rose-500/30 rounded-lg p-3">
                {formError}
              </div>
            )}
            <form onSubmit={handleRecordPrice} className="space-y-3">
              <label className="block space-y-1 text-xs font-medium">
                <span>Market *</span>
                <select
                  required
                  value={marketId}
                  onChange={e => setMarketId(e.target.value)}
                  className="adp-input w-full text-sm"
                >
                  <option value="">Select market...</option>
                  {snapshot.markets.map(m => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1 text-xs font-medium sm:col-span-2">
                  <span>Product Name *</span>
                  <input
                    type="text"
                    required
                    list="wmg-price-product-suggestions"
                    value={productName}
                    onChange={e => setProductName(e.target.value)}
                    className="adp-input w-full text-sm"
                  />
                  <datalist id="wmg-price-product-suggestions">
                    {COMMON_PRODUCT_SUGGESTIONS.map(s => (
                      <option key={s} value={s} />
                    ))}
                  </datalist>
                </label>

                <label className="block space-y-1 text-xs font-medium">
                  <span>Recorded Price ({currencySymbol}) *</span>
                  <input
                    type="number"
                    required
                    min="0"
                    step="any"
                    value={recordedPrice}
                    onChange={e => setRecordedPrice(e.target.value)}
                    className="adp-input w-full text-sm font-mono-num"
                  />
                </label>

                <label className="block space-y-1 text-xs font-medium">
                  <span>Unit *</span>
                  <input
                    type="text"
                    required
                    value={unit}
                    onChange={e => setUnit(e.target.value)}
                    placeholder="pcs, dozen, kg"
                    className="adp-input w-full text-sm"
                  />
                </label>

                <label className="block space-y-1 text-xs font-medium">
                  <span>Observed Date *</span>
                  <input
                    type="date"
                    required
                    value={recordedDate}
                    onChange={e => setRecordedDate(e.target.value)}
                    className="adp-input w-full text-sm font-mono-num"
                  />
                </label>

                <label className="block space-y-1 text-xs font-medium">
                  <span>Price Type</span>
                  <select
                    value={priceType}
                    onChange={e => setPriceType(e.target.value as WholesalePriceType)}
                    className="adp-input w-full text-sm"
                  >
                    <option value="verified">Verified</option>
                    <option value="indicative">Indicative</option>
                  </select>
                </label>

                <label className="block space-y-1 text-xs font-medium">
                  <span>Supplier (Optional)</span>
                  <select
                    value={supplierId}
                    onChange={e => setSupplierId(e.target.value)}
                    className="adp-input w-full text-sm"
                  >
                    <option value="">Not specified</option>
                    {snapshot.suppliers.map(s => (
                      <option key={s.id} value={s.id}>
                        {s.shopName || s.name}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1 text-xs font-medium">
                  <span>MOQ (Optional)</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={minOrderQty}
                    onChange={e => setMinOrderQty(e.target.value)}
                    className="adp-input w-full text-sm font-mono-num"
                  />
                </label>
              </div>

              <label className="block space-y-1 text-xs font-medium">
                <span>Quality / Fabric Note</span>
                <input
                  type="text"
                  value={qualityNote}
                  onChange={e => setQualityNote(e.target.value)}
                  className="adp-input w-full text-sm"
                />
              </label>

              <label className="block space-y-1 text-xs font-medium">
                <span>Source Note</span>
                <input
                  type="text"
                  value={sourceNote}
                  onChange={e => setSourceNote(e.target.value)}
                  placeholder="e.g., Quoted directly in person at Stall 12"
                  className="adp-input w-full text-sm"
                />
              </label>

              <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-color,#E2E8F0)]">
                <button
                  type="button"
                  onClick={() => {
                    setModalOpen(false);
                    onClearPrefill?.();
                  }}
                  className="ptv-btn ptv-btn-outline px-4 py-2 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="ptv-btn ptv-btn-primary px-4 py-2 text-xs disabled:opacity-60"
                >
                  {saving ? 'Recording...' : 'Append Price'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* History Modal */}
      {historyTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="adp-card w-full max-w-lg max-h-[85vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold">{historyTarget.productName}</h3>
                <p className="text-xs text-[var(--text-secondary,#475569)]">
                  {marketById.get(historyTarget.marketId)?.name || ''} · per {historyTarget.unit}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryTarget(null)}
                className="p-1.5 rounded-lg hover:bg-[var(--bg-surface-muted,#F1F5F9)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="divide-y divide-[var(--border-color,#E2E8F0)]">
              {historyTarget.history.map(entry => (
                <div key={entry.id} className="py-3 flex items-start justify-between gap-3">
                  <div>
                    <div className="text-xs font-mono-num font-medium text-[var(--text-primary,#0F172A)]">
                      {entry.recordedDate}
                    </div>
                    <div className="text-xs text-[var(--text-secondary,#475569)] mt-0.5">
                      {entry.qualityNote || entry.sourceNote || (entry.priceType === 'verified' ? 'Verified entry' : 'Indicative entry')}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-mono-num font-semibold text-[var(--text-primary,#0F172A)]">
                      {formatCurrencyBDT(entry.recordedPrice, currencySymbol)}
                    </div>
                    <div className="text-[11px] text-[var(--text-tertiary,#64748B)] capitalize">
                      {entry.priceType}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
