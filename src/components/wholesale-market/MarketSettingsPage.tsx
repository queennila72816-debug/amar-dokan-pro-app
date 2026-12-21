import React, { useEffect, useState } from 'react';
import {
  Settings,
  Plus,
  Edit3,
  Trash2,
  Map,
  CheckCircle2,
  AlertCircle,
  X,
} from 'lucide-react';
import type {
  WholesaleMapsStatus,
  WholesaleMarketCategory,
  WholesaleMarketSettings,
  WholesaleMarketSnapshot,
  WholesaleTransportType,
} from '../../types/wholesaleMarket';
import {
  BANGLADESH_DIVISIONS,
  BANGLADESH_DIVISIONS_DISTRICTS,
  TRANSPORT_TYPE_LABELS,
} from '../../types/wholesaleMarket';
import {
  deleteWholesaleCategory,
  saveWholesaleCategory,
  saveWholesaleMarketSettings,
} from '../../services/wholesaleMarketService';

interface MarketSettingsPageProps {
  snapshot: WholesaleMarketSnapshot;
  businessId: string;
  userId?: string | null;
  mapsStatus: WholesaleMapsStatus;
  canEdit: boolean;
  canEditSettings: boolean;
  canDelete: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export const MarketSettingsPage: React.FC<MarketSettingsPageProps> = ({
  snapshot,
  businessId,
  userId,
  mapsStatus,
  canEdit,
  canEditSettings,
  canDelete,
  onRefresh,
  onNotify,
}) => {
  const existing = snapshot.settings;
  const [defaultDivision, setDefaultDivision] = useState(existing?.defaultDivision || 'Dhaka');
  const [defaultDistrict, setDefaultDistrict] = useState(existing?.defaultDistrict || 'Dhaka');
  const [defaultOriginAddress, setDefaultOriginAddress] = useState(existing?.defaultOriginAddress || '');
  const [defaultTransportMode, setDefaultTransportMode] = useState<WholesaleTransportType>(
    existing?.defaultTransportMode || 'bus'
  );
  const [currencySymbol, setCurrencySymbol] = useState(existing?.currencySymbol || '৳');
  const [defaultPageSize, setDefaultPageSize] = useState<8 | 12 | 24 | 48>(existing?.defaultPageSize || 12);
  const [showIndicativePrices, setShowIndicativePrices] = useState(
    existing?.showIndicativePrices !== false
  );
  const [exportIncludeNotes, setExportIncludeNotes] = useState(Boolean(existing?.exportIncludeNotes));
  const [savingSettings, setSavingSettings] = useState(false);

  const [catModalOpen, setCatModalOpen] = useState(false);
  const [editingCat, setEditingCat] = useState<WholesaleMarketCategory | null>(null);
  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');
  const [catParentId, setCatParentId] = useState('');
  const [catSortOrder, setCatSortOrder] = useState('0');
  const [savingCat, setSavingCat] = useState(false);

  useEffect(() => {
    setDefaultDivision(existing?.defaultDivision || 'Dhaka');
    setDefaultDistrict(existing?.defaultDistrict || 'Dhaka');
    setDefaultOriginAddress(existing?.defaultOriginAddress || '');
    setDefaultTransportMode(existing?.defaultTransportMode || 'bus');
    setCurrencySymbol(existing?.currencySymbol || '৳');
    setDefaultPageSize(existing?.defaultPageSize || 12);
    setShowIndicativePrices(existing?.showIndicativePrices !== false);
    setExportIncludeNotes(Boolean(existing?.exportIncludeNotes));
  }, [businessId, existing]);

  const districts = BANGLADESH_DIVISIONS_DISTRICTS[defaultDivision] || [];

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const payload: WholesaleMarketSettings & { updatedBy?: string | null } = {
        businessId,
        defaultDivision,
        defaultDistrict,
        defaultOriginAddress,
        defaultTransportMode,
        currencySymbol: currencySymbol.trim() || '৳',
        defaultPageSize,
        showIndicativePrices,
        exportIncludeNotes,
        updatedBy: userId || null,
      };
      await saveWholesaleMarketSettings(payload);
      await onRefresh();
      onNotify('Wholesale Market Guide preferences saved.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save settings.', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const openCatCreate = () => {
    setEditingCat(null);
    setCatName('');
    setCatDesc('');
    setCatParentId('');
    setCatSortOrder(String(snapshot.categories.length * 10));
    setCatModalOpen(true);
  };

  const openCatEdit = (cat: WholesaleMarketCategory) => {
    setEditingCat(cat);
    setCatName(cat.name);
    setCatDesc(cat.description || '');
    setCatParentId(cat.parentId || '');
    setCatSortOrder(String(cat.sortOrder));
    setCatModalOpen(true);
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catName.trim()) return;
    setSavingCat(true);
    try {
      await saveWholesaleCategory({
        id: editingCat?.id,
        businessId,
        name: catName.trim(),
        description: catDesc,
        parentId: catParentId || null,
        sortOrder: Number(catSortOrder) || 0,
        createdBy: userId || null,
      });
      await onRefresh();
      setCatModalOpen(false);
      onNotify(editingCat ? 'Category updated.' : 'Category created.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save category.', 'error');
    } finally {
      setSavingCat(false);
    }
  };

  const handleDeleteCategory = async (cat: WholesaleMarketCategory) => {
    try {
      await deleteWholesaleCategory(businessId, cat.id);
      await onRefresh();
      onNotify('Category deleted.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete category.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      {/* Preferences */}
      <form onSubmit={handleSaveSettings} className="adp-card p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Settings className="w-5 h-5 text-[#1D4ED8]" />
          <div>
            <h2 className="text-lg font-semibold text-[var(--text-primary,#0F172A)]">
              Market Settings
            </h2>
            <p className="text-xs text-[var(--text-secondary,#475569)]">
              Default regional filters, transport preferences, and category management.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <label className="block space-y-1 text-xs font-medium">
            <span>Default Division</span>
            <select
              value={defaultDivision}
              disabled={!canEditSettings}
              onChange={e => {
                const nextDiv = e.target.value;
                setDefaultDivision(nextDiv);
                setDefaultDistrict(BANGLADESH_DIVISIONS_DISTRICTS[nextDiv]?.[0] || '');
              }}
              className="adp-input w-full text-sm"
            >
              {BANGLADESH_DIVISIONS.map(d => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1 text-xs font-medium">
            <span>Default District</span>
            <select
              value={defaultDistrict}
              disabled={!canEditSettings}
              onChange={e => setDefaultDistrict(e.target.value)}
              className="adp-input w-full text-sm"
            >
              {districts.map(d => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1 text-xs font-medium">
            <span>Default Transport Mode</span>
            <select
              value={defaultTransportMode}
              disabled={!canEditSettings}
              onChange={e => setDefaultTransportMode(e.target.value as WholesaleTransportType)}
              className="adp-input w-full text-sm"
            >
              {Object.entries(TRANSPORT_TYPE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>

          <label className="block space-y-1 text-xs font-medium sm:col-span-2">
            <span>Default Starting Address (for Route Planner)</span>
            <input
              type="text"
              disabled={!canEditSettings}
              value={defaultOriginAddress}
              onChange={e => setDefaultOriginAddress(e.target.value)}
              placeholder="e.g., Mirpur-10 Roundabout, Dhaka"
              className="adp-input w-full text-sm"
            />
          </label>

          <label className="block space-y-1 text-xs font-medium">
            <span>Currency Symbol</span>
            <input
              type="text"
              maxLength={4}
              disabled={!canEditSettings}
              value={currencySymbol}
              onChange={e => setCurrencySymbol(e.target.value)}
              className="adp-input w-full text-sm font-mono-num"
            />
          </label>

          <label className="block space-y-1 text-xs font-medium">
            <span>Markets Per Page</span>
            <select
              value={defaultPageSize}
              disabled={!canEditSettings}
              onChange={e => setDefaultPageSize(Number(e.target.value) as 8 | 12 | 24 | 48)}
              className="adp-input w-full text-sm font-mono-num"
            >
              <option value={8}>8</option>
              <option value={12}>12</option>
              <option value={24}>24</option>
              <option value={48}>48</option>
            </select>
          </label>

          <label className="flex items-center gap-2 text-xs pt-5">
            <input
              type="checkbox"
              disabled={!canEditSettings}
              checked={showIndicativePrices}
              onChange={e => setShowIndicativePrices(e.target.checked)}
            />
            <span>Show indicative (unverified) prices</span>
          </label>

          <label className="flex items-center gap-2 text-xs pt-5">
            <input
              type="checkbox"
              disabled={!canEditSettings}
              checked={exportIncludeNotes}
              onChange={e => setExportIncludeNotes(e.target.checked)}
            />
            <span>Include notes in exports</span>
          </label>
        </div>

        {canEditSettings && (
          <div className="flex justify-end pt-2 border-t border-[var(--border-color,#E2E8F0)]">
            <button
              type="submit"
              disabled={savingSettings}
              className="ptv-btn ptv-btn-primary px-4 py-2 text-xs disabled:opacity-60"
            >
              {savingSettings ? 'Saving...' : 'Save Preferences'}
            </button>
          </div>
        )}
      </form>

      {/* Google Maps Read-Only Status */}
      <div className="adp-card p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Map className="w-5 h-5 text-[#0891B2]" />
          <h3 className="text-sm font-semibold">Google Maps Integration Status</h3>
        </div>
        <p className="text-xs text-[var(--text-secondary,#475569)]">
          API keys are managed strictly through server environment variables and are never entered or stored in this UI.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="rounded-lg border border-[var(--border-color,#E2E8F0)] p-3 flex items-center justify-between">
            <span>Browser Maps JavaScript SDK</span>
            {mapsStatus.browserMapsConfigured ? (
              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                <CheckCircle2 className="w-4 h-4" /> Configured
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 font-medium">
                <AlertCircle className="w-4 h-4" /> Missing Env
              </span>
            )}
          </div>
          <div className="rounded-lg border border-[var(--border-color,#E2E8F0)] p-3 flex items-center justify-between">
            <span>Server Routes API Proxy</span>
            {mapsStatus.serverRoutesProxyConfigured ? (
              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400 font-medium">
                <CheckCircle2 className="w-4 h-4" /> Configured
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-[var(--text-secondary,#475569)] font-medium">
                <AlertCircle className="w-4 h-4" /> Optional
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Category Management */}
      <div className="adp-card p-5 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold">Wholesale Product Categories</h3>
            <p className="text-xs text-[var(--text-secondary,#475569)]">
              Organize clothing, fashion accessories, footwear, bags, and custom market categories.
            </p>
          </div>
          {canEdit && (
            <button
              type="button"
              onClick={openCatCreate}
              className="ptv-btn ptv-btn-outline px-3 py-1.5 text-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Category</span>
            </button>
          )}
        </div>

        {snapshot.categories.length === 0 ? (
          <p className="text-xs text-[var(--text-secondary,#475569)] py-4 text-center">
            No custom categories created yet.
          </p>
        ) : (
          <div className="divide-y divide-[var(--border-color,#E2E8F0)]">
            {snapshot.categories.map(cat => (
              <div key={cat.id} className="py-2.5 flex items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-medium">{cat.name}</div>
                  {cat.description && (
                    <div className="text-xs text-[var(--text-secondary,#475569)]">{cat.description}</div>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => openCatEdit(cat)}
                      className="p-1.5 rounded hover:bg-[var(--bg-surface-muted,#F1F5F9)]"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {canDelete && (
                    <button
                      type="button"
                      onClick={() => handleDeleteCategory(cat)}
                      className="p-1.5 rounded text-rose-600 hover:bg-rose-500/10"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {catModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="adp-card w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">
                {editingCat ? 'Edit Category' : 'Add Product Category'}
              </h3>
              <button
                type="button"
                onClick={() => setCatModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-[var(--bg-surface-muted,#F1F5F9)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveCategory} className="space-y-3">
              <label className="block space-y-1 text-xs font-medium">
                <span>Category Name *</span>
                <input
                  type="text"
                  required
                  value={catName}
                  onChange={e => setCatName(e.target.value)}
                  className="adp-input w-full text-sm"
                />
              </label>
              <label className="block space-y-1 text-xs font-medium">
                <span>Parent Category</span>
                <select
                  value={catParentId}
                  onChange={e => setCatParentId(e.target.value)}
                  className="adp-input w-full text-sm"
                >
                  <option value="">None (Top level)</option>
                  {snapshot.categories
                    .filter(c => c.id !== editingCat?.id)
                    .map(c => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                </select>
              </label>
              <label className="block space-y-1 text-xs font-medium">
                <span>Description</span>
                <input
                  type="text"
                  value={catDesc}
                  onChange={e => setCatDesc(e.target.value)}
                  className="adp-input w-full text-sm"
                />
              </label>
              <label className="block space-y-1 text-xs font-medium">
                <span>Sort Order</span>
                <input
                  type="number"
                  value={catSortOrder}
                  onChange={e => setCatSortOrder(e.target.value)}
                  className="adp-input w-full text-sm font-mono-num"
                />
              </label>
              <div className="flex justify-end gap-2 pt-2 border-t border-[var(--border-color,#E2E8F0)]">
                <button
                  type="button"
                  onClick={() => setCatModalOpen(false)}
                  className="ptv-btn ptv-btn-outline px-4 py-2 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingCat}
                  className="ptv-btn ptv-btn-primary px-4 py-2 text-xs disabled:opacity-60"
                >
                  {savingCat ? 'Saving...' : 'Save'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
