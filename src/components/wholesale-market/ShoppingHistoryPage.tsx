import React, { useMemo, useState } from 'react';
import {
  Plus,
  Edit3,
  Trash2,
  Receipt,
  Download,
  X,
  CalendarDays,
} from 'lucide-react';
import type {
  WholesaleMarketSnapshot,
  WholesaleShoppingTrip,
  WholesaleTripStatus,
} from '../../types/wholesaleMarket';
import {
  deleteShoppingTrip,
  saveShoppingTrip,
} from '../../services/wholesaleMarketService';
import {
  calculateShoppingItemTotal,
  calculateTripExpenseTotals,
  formatCurrencyBDT,
} from '../../utils/wholesaleMarketUtils';
import {
  exportReportToPdf,
  exportRowsToCsv,
  exportRowsToExcel,
} from '../../utils/wholesaleMarketExport';

interface ShoppingHistoryPageProps {
  snapshot: WholesaleMarketSnapshot;
  businessId: string;
  userId?: string | null;
  currencySymbol: string;
  canExport: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

interface EditableItem {
  productName: string;
  supplierId: string;
  unit: string;
  quantity: string;
  purchasePrice: string;
  notes: string;
}

export const ShoppingHistoryPage: React.FC<ShoppingHistoryPageProps> = ({
  snapshot,
  businessId,
  userId,
  currencySymbol,
  canExport,
  onRefresh,
  onNotify,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | WholesaleTripStatus>('all');
  const [marketFilter, setMarketFilter] = useState('');
  const [summaryMode, setSummaryMode] = useState<'daily' | 'monthly' | 'market'>('monthly');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>();
  const [tripTitle, setTripTitle] = useState('');
  const [tripDate, setTripDate] = useState(new Date().toISOString().slice(0, 10));
  const [marketId, setMarketId] = useState('');
  const [status, setStatus] = useState<WholesaleTripStatus>('planned');
  const [transportCost, setTransportCost] = useState('0');
  const [foodCost, setFoodCost] = useState('0');
  const [otherCost, setOtherCost] = useState('0');
  const [notes, setNotes] = useState('');
  const [items, setItems] = useState<EditableItem[]>([]);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WholesaleShoppingTrip | null>(null);

  const marketById = useMemo(
    () => new Map(snapshot.markets.map(m => [m.id, m])),
    [snapshot.markets]
  );

  const supplierById = useMemo(
    () => new Map(snapshot.suppliers.map(s => [s.id, s])),
    [snapshot.suppliers]
  );

  const filteredTrips = useMemo(
    () =>
      snapshot.shoppingTrips.filter(t => {
        if (statusFilter !== 'all' && t.status !== statusFilter) return false;
        if (marketFilter && t.marketId !== marketFilter) return false;
        return true;
      }),
    [snapshot.shoppingTrips, statusFilter, marketFilter]
  );

  const totalSpend = useMemo(
    () => filteredTrips.reduce((s, t) => s + t.totalExpense, 0),
    [filteredTrips]
  );
  const totalProductCost = useMemo(
    () => filteredTrips.reduce((s, t) => s + t.productTotal, 0),
    [filteredTrips]
  );
  const totalTransportCost = useMemo(
    () => filteredTrips.reduce((s, t) => s + t.transportCost, 0),
    [filteredTrips]
  );

  const summaryRows = useMemo(() => {
    const buckets = new Map<string, { label: string; count: number; total: number }>();
    for (const trip of filteredTrips) {
      const key =
        summaryMode === 'daily'
          ? trip.tripDate
          : summaryMode === 'monthly'
          ? trip.tripDate.slice(0, 7)
          : trip.marketNameSnapshot ||
            (trip.marketId ? marketById.get(trip.marketId)?.name : '') ||
            'Unassigned Market';
      const cur = buckets.get(key) || { label: key, count: 0, total: 0 };
      cur.count += 1;
      cur.total += trip.totalExpense;
      buckets.set(key, cur);
    }
    return Array.from(buckets.values()).sort((a, b) => b.label.localeCompare(a.label)).slice(0, 8);
  }, [filteredTrips, summaryMode, marketById]);

  const liveTotals = useMemo(
    () =>
      calculateTripExpenseTotals({
        items: items.map(i => ({
          quantity: Number(i.quantity) || 0,
          purchasePrice: Number(i.purchasePrice) || 0,
        })),
        transportCost: Number(transportCost) || 0,
        foodCost: Number(foodCost) || 0,
        otherCost: Number(otherCost) || 0,
      }),
    [items, transportCost, foodCost, otherCost]
  );

  const openCreate = () => {
    setEditingId(undefined);
    setTripTitle('');
    setTripDate(new Date().toISOString().slice(0, 10));
    setMarketId(snapshot.markets[0]?.id || '');
    setStatus('planned');
    setTransportCost('0');
    setFoodCost('0');
    setOtherCost('0');
    setNotes('');
    setItems([
      { productName: '', supplierId: '', unit: 'pcs', quantity: '1', purchasePrice: '0', notes: '' },
    ]);
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (trip: WholesaleShoppingTrip) => {
    setEditingId(trip.id);
    setTripTitle(trip.tripTitle);
    setTripDate(trip.tripDate);
    setMarketId(trip.marketId || '');
    setStatus(trip.status);
    setTransportCost(String(trip.transportCost));
    setFoodCost(String(trip.foodCost));
    setOtherCost(String(trip.otherCost));
    setNotes(trip.notes || '');
    setItems(
      (trip.items || []).map(it => ({
        productName: it.productName,
        supplierId: it.supplierId || '',
        unit: it.unit,
        quantity: String(it.quantity),
        purchasePrice: String(it.purchasePrice),
        notes: it.notes || '',
      }))
    );
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userId) {
      setFormError('Sign in to save personal shopping trips.');
      return;
    }
    if (!tripTitle.trim()) {
      setFormError('Trip title is required.');
      return;
    }
    const cleanItems = items
      .filter(i => i.productName.trim().length > 0)
      .map(i => ({
        productName: i.productName.trim(),
        supplierId: i.supplierId || null,
        supplierNameSnapshot: i.supplierId
          ? supplierById.get(i.supplierId)?.shopName || supplierById.get(i.supplierId)?.name || null
          : null,
        unit: i.unit.trim() || 'pcs',
        quantity: Number(i.quantity) || 0,
        purchasePrice: Number(i.purchasePrice) || 0,
        notes: i.notes,
      }));

    setSaving(true);
    setFormError(null);
    try {
      const selectedMarket = marketId ? marketById.get(marketId) : null;
      await saveShoppingTrip({
        id: editingId,
        businessId,
        userId,
        marketId: marketId || null,
        marketNameSnapshot: selectedMarket?.name || null,
        tripTitle: tripTitle.trim(),
        tripDate,
        status,
        transportCost: Number(transportCost) || 0,
        foodCost: Number(foodCost) || 0,
        otherCost: Number(otherCost) || 0,
        notes,
        items: cleanItems,
      });
      await onRefresh();
      setModalOpen(false);
      onNotify(editingId ? 'Shopping trip updated.' : 'Shopping trip saved.', 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save shopping trip.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteShoppingTrip(businessId, deleteTarget.id);
      await onRefresh();
      setDeleteTarget(null);
      onNotify('Shopping trip deleted.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete trip.', 'error');
    }
  };

  const exportHeaders = ['Date', 'Title', 'Market', 'Status', 'Products', 'Transport', 'Food', 'Other', 'Total'];
  const buildRows = () =>
    filteredTrips.map(t => [
      t.tripDate,
      t.tripTitle,
      t.marketNameSnapshot || (t.marketId ? marketById.get(t.marketId)?.name : '') || '',
      t.status,
      t.productTotal,
      t.transportCost,
      t.foodCost,
      t.otherCost,
      t.totalExpense,
    ]);

  return (
    <div className="space-y-5">
      <div className="adp-card p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-[var(--text-primary,#0F172A)]">
              Shopping History & Plans
            </h2>
            <p className="text-xs text-[var(--text-secondary,#475569)] mt-0.5">
              Personal market visit ledger. Kept strictly separate from PROTIVA Purchases and Inventory stock.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canExport && filteredTrips.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => exportRowsToCsv('shopping-history.csv', exportHeaders, buildRows())}
                  className="ptv-btn ptv-btn-outline px-3 py-2 text-xs"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => exportRowsToExcel('shopping-history.xlsx', 'Shopping History', exportHeaders, buildRows())}
                  className="ptv-btn ptv-btn-outline px-3 py-2 text-xs"
                >
                  <span>Excel</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportReportToPdf({
                      filename: 'shopping-history.pdf',
                      title: 'Wholesale Shopping History',
                      headers: exportHeaders,
                      rows: buildRows(),
                    })
                  }
                  className="ptv-btn ptv-btn-outline px-3 py-2 text-xs"
                >
                  <span>PDF</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={openCreate}
              disabled={!userId}
              className="ptv-btn ptv-btn-primary px-3.5 py-2 text-xs disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Trip / Plan</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-1">
          <div className="rounded-xl border border-[var(--border-color,#E2E8F0)] p-3.5">
            <div className="text-xs text-[var(--text-secondary,#475569)]">Total Trip Spend</div>
            <div className="text-xl font-bold font-mono-num text-[var(--text-primary,#0F172A)] mt-1">
              {formatCurrencyBDT(totalSpend, currencySymbol)}
            </div>
          </div>
          <div className="rounded-xl border border-[var(--border-color,#E2E8F0)] p-3.5">
            <div className="text-xs text-[var(--text-secondary,#475569)]">Products Subtotal</div>
            <div className="text-xl font-bold font-mono-num text-[#1D4ED8] mt-1">
              {formatCurrencyBDT(totalProductCost, currencySymbol)}
            </div>
          </div>
          <div className="rounded-xl border border-[var(--border-color,#E2E8F0)] p-3.5">
            <div className="text-xs text-[var(--text-secondary,#475569)]">Transport Cost</div>
            <div className="text-xl font-bold font-mono-num text-[#0891B2] mt-1">
              {formatCurrencyBDT(totalTransportCost, currencySymbol)}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value as 'all' | WholesaleTripStatus)}
            className="adp-input text-xs py-1.5"
          >
            <option value="all">All Statuses</option>
            <option value="planned">Planned</option>
            <option value="in_progress">In Progress</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
          </select>
          <select
            value={marketFilter}
            onChange={e => setMarketFilter(e.target.value)}
            className="adp-input text-xs py-1.5"
          >
            <option value="">All Markets</option>
            {snapshot.markets.map(m => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Summary Breakdown */}
      {summaryRows.length > 0 && (
        <div className="adp-card p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <CalendarDays className="w-4 h-4 text-[#1D4ED8]" />
              <span>Expense Summary</span>
            </h3>
            <div className="flex items-center gap-1">
              {(['daily', 'monthly', 'market'] as const).map(m => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setSummaryMode(m)}
                  className={`px-2.5 py-1 rounded text-xs font-medium capitalize ${
                    summaryMode === m
                      ? 'bg-[#1D4ED8] text-white'
                      : 'text-[var(--text-secondary,#475569)] hover:bg-[var(--bg-surface-muted,#F1F5F9)]'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {summaryRows.map(row => (
              <div
                key={row.label}
                className="rounded-lg border border-[var(--border-color,#E2E8F0)] p-3 space-y-0.5"
              >
                <div className="text-xs text-[var(--text-secondary,#475569)] truncate">{row.label}</div>
                <div className="text-sm font-semibold font-mono-num">
                  {formatCurrencyBDT(row.total, currencySymbol)}
                </div>
                <div className="text-[11px] text-[var(--text-tertiary,#64748B)] font-mono-num">
                  {row.count} trip{row.count === 1 ? '' : 's'}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Trips Table */}
      <div className="adp-card overflow-hidden">
        {filteredTrips.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Receipt className="w-8 h-8 text-[var(--text-tertiary,#64748B)] mx-auto" />
            <p className="text-sm font-medium">No shopping trips recorded</p>
            <p className="text-xs text-[var(--text-secondary,#475569)]">
              Create a planned shopping list or record expenses from a completed wholesale visit.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="ptv-table w-full text-left border-collapse">
              <thead>
                <tr>
                  <th className="px-4 py-3 text-xs font-semibold">Date</th>
                  <th className="px-4 py-3 text-xs font-semibold">Trip</th>
                  <th className="px-4 py-3 text-xs font-semibold">Market</th>
                  <th className="px-4 py-3 text-xs font-semibold">Status</th>
                  <th className="px-4 py-3 text-xs font-semibold text-right">Items</th>
                  <th className="px-4 py-3 text-xs font-semibold text-right">Other Costs</th>
                  <th className="px-4 py-3 text-xs font-semibold text-right">Total Expense</th>
                  <th className="px-4 py-3 text-xs font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-color,#E2E8F0)]">
                {filteredTrips.map(t => (
                  <tr key={t.id} className="hover:bg-[var(--bg-surface-muted,#F8FAFC)]">
                    <td className="px-4 py-3 text-xs font-mono-num">{t.tripDate}</td>
                    <td className="px-4 py-3">
                      <div className="text-sm font-medium">{t.tripTitle}</div>
                      <div className="text-[11px] text-[var(--text-tertiary,#64748B)] font-mono-num">
                        {t.items?.length || 0} item{(t.items?.length || 0) === 1 ? '' : 's'}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs text-[var(--text-secondary,#475569)]">
                      {t.marketNameSnapshot || (t.marketId ? marketById.get(t.marketId)?.name : '') || '—'}
                    </td>
                    <td className="px-4 py-3 text-xs capitalize font-medium text-[#1D4ED8]">
                      {t.status.replace('_', ' ')}
                    </td>
                    <td className="px-4 py-3 text-right text-xs font-mono-num">
                      {formatCurrencyBDT(t.productTotal, currencySymbol)}
                    </td>
                    <td className="px-4 py-3 text-right text-xs font-mono-num">
                      {formatCurrencyBDT(t.transportCost + t.foodCost + t.otherCost, currencySymbol)}
                    </td>
                    <td className="px-4 py-3 text-right text-sm font-semibold font-mono-num">
                      {formatCurrencyBDT(t.totalExpense, currencySymbol)}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-1">
                        <button
                          type="button"
                          onClick={() => openEdit(t)}
                          className="p-1.5 rounded hover:bg-[var(--bg-surface-muted,#F1F5F9)]"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(t)}
                          className="p-1.5 rounded text-rose-600 hover:bg-rose-500/10"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add/Edit Trip Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="adp-card w-full max-w-2xl max-h-[92vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">
                {editingId ? 'Edit Shopping Trip' : 'New Shopping Trip / Plan'}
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
              <div className="text-xs text-rose-700 bg-rose-500/10 border border-rose-500/30 rounded-lg p-3">
                {formError}
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1 text-xs font-medium sm:col-span-2">
                  <span>Trip Title *</span>
                  <input
                    type="text"
                    required
                    value={tripTitle}
                    onChange={e => setTripTitle(e.target.value)}
                    placeholder="e.g., Restock Winter Hoodies & Pants"
                    className="adp-input w-full text-sm"
                  />
                </label>
                <label className="block space-y-1 text-xs font-medium">
                  <span>Trip Date *</span>
                  <input
                    type="date"
                    required
                    value={tripDate}
                    onChange={e => setTripDate(e.target.value)}
                    className="adp-input w-full text-sm font-mono-num"
                  />
                </label>
                <label className="block space-y-1 text-xs font-medium">
                  <span>Status</span>
                  <select
                    value={status}
                    onChange={e => setStatus(e.target.value as WholesaleTripStatus)}
                    className="adp-input w-full text-sm"
                  >
                    <option value="planned">Planned</option>
                    <option value="in_progress">In Progress</option>
                    <option value="completed">Completed</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </label>
                <label className="block space-y-1 text-xs font-medium sm:col-span-2">
                  <span>Market</span>
                  <select
                    value={marketId}
                    onChange={e => setMarketId(e.target.value)}
                    className="adp-input w-full text-sm"
                  >
                    <option value="">General / Multiple markets</option>
                    {snapshot.markets.map(m => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {/* Dynamic Line Items */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold">Line Items</span>
                  <button
                    type="button"
                    onClick={() =>
                      setItems(prev => [
                        ...prev,
                        { productName: '', supplierId: '', unit: 'pcs', quantity: '1', purchasePrice: '0', notes: '' },
                      ])
                    }
                    className="text-xs font-medium text-[#1D4ED8] hover:underline"
                  >
                    + Add Row
                  </button>
                </div>
                <div className="space-y-2">
                  {items.map((it, idx) => (
                    <div
                      key={idx}
                      className="grid grid-cols-12 gap-2 items-center rounded-lg border border-[var(--border-color,#E2E8F0)] p-2"
                    >
                      <input
                        type="text"
                        placeholder="Product"
                        value={it.productName}
                        onChange={e =>
                          setItems(prev => prev.map((x, i) => (i === idx ? { ...x, productName: e.target.value } : x)))
                        }
                        className="adp-input col-span-4 text-xs py-1.5"
                      />
                      <input
                        type="text"
                        placeholder="Unit"
                        value={it.unit}
                        onChange={e =>
                          setItems(prev => prev.map((x, i) => (i === idx ? { ...x, unit: e.target.value } : x)))
                        }
                        className="adp-input col-span-2 text-xs py-1.5"
                      />
                      <input
                        type="number"
                        min="0"
                        step="any"
                        placeholder="Qty"
                        value={it.quantity}
                        onChange={e =>
                          setItems(prev => prev.map((x, i) => (i === idx ? { ...x, quantity: e.target.value } : x)))
                        }
                        className="adp-input col-span-2 text-xs py-1.5 font-mono-num"
                      />
                      <input
                        type="number"
                        min="0"
                        step="any"
                        placeholder="Rate"
                        value={it.purchasePrice}
                        onChange={e =>
                          setItems(prev => prev.map((x, i) => (i === idx ? { ...x, purchasePrice: e.target.value } : x)))
                        }
                        className="adp-input col-span-2 text-xs py-1.5 font-mono-num"
                      />
                      <div className="col-span-2 flex items-center justify-end gap-1">
                        <span className="text-[11px] font-mono-num">
                          {formatCurrencyBDT(
                            calculateShoppingItemTotal(Number(it.quantity) || 0, Number(it.purchasePrice) || 0),
                            currencySymbol
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={() => setItems(prev => prev.filter((_, i) => i !== idx))}
                          className="p-1 text-rose-600 hover:bg-rose-500/10 rounded"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <label className="block space-y-1 text-xs font-medium">
                  <span>Transport ({currencySymbol})</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={transportCost}
                    onChange={e => setTransportCost(e.target.value)}
                    className="adp-input w-full text-sm font-mono-num"
                  />
                </label>
                <label className="block space-y-1 text-xs font-medium">
                  <span>Food ({currencySymbol})</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={foodCost}
                    onChange={e => setFoodCost(e.target.value)}
                    className="adp-input w-full text-sm font-mono-num"
                  />
                </label>
                <label className="block space-y-1 text-xs font-medium">
                  <span>Other ({currencySymbol})</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={otherCost}
                    onChange={e => setOtherCost(e.target.value)}
                    className="adp-input w-full text-sm font-mono-num"
                  />
                </label>
              </div>

              <div className="rounded-lg bg-[var(--bg-surface-muted,#F8FAFC)] border border-[var(--border-color,#E2E8F0)] px-4 py-2.5 flex items-center justify-between text-xs">
                <span>Products: <strong className="font-mono-num">{formatCurrencyBDT(liveTotals.productTotal, currencySymbol)}</strong></span>
                <span className="text-sm font-semibold">
                  Grand Total: <span className="font-mono-num text-[#1D4ED8]">{formatCurrencyBDT(liveTotals.totalExpense, currencySymbol)}</span>
                </span>
              </div>

              <label className="block space-y-1 text-xs font-medium">
                <span>Trip Notes</span>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  className="adp-input w-full text-sm"
                />
              </label>

              <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-color,#E2E8F0)]">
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
                  {saving ? 'Saving...' : 'Save Trip'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="adp-card w-full max-w-sm p-6 space-y-4">
            <h3 className="text-base font-semibold">Delete Shopping Trip?</h3>
            <p className="text-xs text-[var(--text-secondary,#475569)]">
              Remove <strong>{deleteTarget.tripTitle}</strong> permanently?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="ptv-btn ptv-btn-outline px-3.5 py-2 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDelete}
                className="ptv-btn bg-rose-600 text-white hover:bg-rose-700 px-3.5 py-2 text-xs rounded-lg"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
