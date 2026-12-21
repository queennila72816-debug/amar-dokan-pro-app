import React, { useMemo, useState } from 'react';
import {
  Plus,
  Search,
  LayoutGrid,
  List,
  MapPin,
  Heart,
  Eye,
  Edit2,
  Trash2,
  Power,
  ExternalLink,
  X,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import {
  ALL_DAYS_OF_WEEK,
  BANGLADESH_DIVISIONS,
  BANGLADESH_DIVISIONS_DISTRICTS,
  MARKET_TYPE_LABELS,
  type WholesaleMarket,
  type WholesaleMarketSnapshot,
  type WholesaleMarketStatus,
  type WholesaleMarketType,
} from '../../types/wholesaleMarket';
import {
  buildGoogleMapsLocationUrl,
  findDuplicateMarket,
  getMarketOpenStatus,
  isValidCoordinates,
  sanitizeSafeUrl,
} from '../../utils/wholesaleMarketUtils';
import type { SaveMarketInput } from '../../services/wholesaleMarketService';

interface AllMarketsPageProps {
  snapshot: WholesaleMarketSnapshot;
  businessId: string;
  userId?: string;
  canManage: boolean;
  initialSearch?: string;
  pageSize: number;
  onOpenMarket: (market: WholesaleMarket) => void;
  onToggleFavorite: (marketId: string) => void;
  onSaveMarket: (input: SaveMarketInput) => Promise<void>;
  onToggleStatus: (marketId: string, status: WholesaleMarketStatus) => Promise<void>;
  onDeleteMarket: (marketId: string) => Promise<void>;
  editingMarketExternal?: WholesaleMarket | null;
  onClearEditingExternal?: () => void;
}

const EMPTY_FORM = {
  id: '' as string,
  name: '',
  altName: '',
  marketCode: '',
  division: 'Dhaka',
  district: 'Dhaka',
  areaLocality: '',
  fullAddress: '',
  postalCode: '',
  latitude: '',
  longitude: '',
  googleMapsUrl: '',
  description: '',
  marketType: 'wholesale' as WholesaleMarketType,
  contactPhone: '',
  contactEmail: '',
  contactWebsite: '',
  transportInfo: '',
  adminNotes: '',
  status: 'active' as WholesaleMarketStatus,
  closureNotice: '',
  categoryIds: [] as string[],
};

export const AllMarketsPage: React.FC<AllMarketsPageProps> = ({
  snapshot,
  businessId,
  userId,
  canManage,
  initialSearch = '',
  pageSize,
  onOpenMarket,
  onToggleFavorite,
  onSaveMarket,
  onToggleStatus,
  onDeleteMarket,
  editingMarketExternal,
  onClearEditingExternal,
}) => {
  const [search, setSearch] = useState(initialSearch);
  const [divisionFilter, setDivisionFilter] = useState('');
  const [districtFilter, setDistrictFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [dayFilter, setDayFilter] = useState('');
  const [sortBy, setSortBy] = useState<'recent' | 'name'>('recent');
  const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');
  const [page, setPage] = useState(1);

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<WholesaleMarket | null>(null);

  React.useEffect(() => {
    if (editingMarketExternal) {
      openEditModal(editingMarketExternal);
      onClearEditingExternal?.();
    }
  }, [editingMarketExternal]);

  const favoriteMarketIds = useMemo(
    () =>
      new Set(
        snapshot.favorites.filter(f => f.entityType === 'market').map(f => f.entityId)
      ),
    [snapshot.favorites]
  );

  const filterDistrictOptions = useMemo(() => {
    if (divisionFilter && BANGLADESH_DIVISIONS_DISTRICTS[divisionFilter]) {
      return BANGLADESH_DIVISIONS_DISTRICTS[divisionFilter];
    }
    return Array.from(new Set(snapshot.markets.map(m => m.district))).sort();
  }, [divisionFilter, snapshot.markets]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = snapshot.markets.filter(m => {
      if (divisionFilter && m.division !== divisionFilter) return false;
      if (districtFilter && m.district !== districtFilter) return false;
      if (categoryFilter && !(m.categoryIds || []).includes(categoryFilter)) return false;
      if (dayFilter !== '') {
        const dayIdx = Number(dayFilter);
        const dayRow = (m.hours || []).find(h => h.dayOfWeek === dayIdx);
        if (!dayRow || dayRow.isClosed) return false;
      }
      if (q) {
        const hay = [
          m.name,
          m.altName,
          m.marketCode,
          m.division,
          m.district,
          m.areaLocality,
          m.fullAddress,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (sortBy === 'name') {
      list = [...list].sort((a, b) => a.name.localeCompare(b.name));
    } else {
      list = [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }
    return list;
  }, [snapshot.markets, search, divisionFilter, districtFilter, categoryFilter, dayFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / Math.max(1, pageSize)));
  const currentPage = Math.min(page, totalPages);
  const paginated = filtered.slice((currentPage - 1) * pageSize, currentPage * pageSize);

  const openCreateModal = () => {
    setForm({
      ...EMPTY_FORM,
      division: snapshot.settings?.defaultDivision || 'Dhaka',
      district: snapshot.settings?.defaultDistrict || 'Dhaka',
    });
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (m: WholesaleMarket) => {
    setForm({
      id: m.id,
      name: m.name,
      altName: m.altName || '',
      marketCode: m.marketCode || '',
      division: m.division,
      district: m.district,
      areaLocality: m.areaLocality || '',
      fullAddress: m.fullAddress,
      postalCode: m.postalCode || '',
      latitude: m.latitude != null ? String(m.latitude) : '',
      longitude: m.longitude != null ? String(m.longitude) : '',
      googleMapsUrl: m.googleMapsUrl || '',
      description: m.description || '',
      marketType: m.marketType,
      contactPhone: m.contactPhone || '',
      contactEmail: m.contactEmail || '',
      contactWebsite: m.contactWebsite || '',
      transportInfo: m.transportInfo || '',
      adminNotes: m.adminNotes || '',
      status: m.status,
      closureNotice: m.closureNotice || '',
      categoryIds: m.categoryIds || [],
    });
    setFormError(null);
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!form.name.trim() || !form.division.trim() || !form.district.trim() || !form.fullAddress.trim()) {
      setFormError('Market Name, Division, District, and Full Address are required.');
      return;
    }

    const dup = findDuplicateMarket(
      snapshot.markets,
      { name: form.name, district: form.district, marketCode: form.marketCode },
      form.id || undefined
    );
    if (dup) {
      setFormError(`Duplicate detected: "${dup.name}" already exists in ${dup.district}${dup.marketCode ? ` (#${dup.marketCode})` : ''}.`);
      return;
    }

    const lat = form.latitude.trim() ? Number(form.latitude.trim()) : null;
    const lng = form.longitude.trim() ? Number(form.longitude.trim()) : null;
    if ((lat !== null || lng !== null) && !isValidCoordinates(lat, lng)) {
      setFormError('Latitude must be between -90 and 90, and Longitude between -180 and 180.');
      return;
    }

    if (form.googleMapsUrl.trim() && !sanitizeSafeUrl(form.googleMapsUrl)) {
      setFormError('Google Maps URL must start with https:// or http://.');
      return;
    }

    if (form.contactWebsite.trim() && !sanitizeSafeUrl(form.contactWebsite)) {
      setFormError('Website URL must start with https:// or http://.');
      return;
    }

    setSaving(true);
    try {
      await onSaveMarket({
        id: form.id || undefined,
        businessId,
        createdBy: userId || null,
        name: form.name,
        altName: form.altName,
        marketCode: form.marketCode,
        division: form.division,
        district: form.district,
        areaLocality: form.areaLocality,
        fullAddress: form.fullAddress,
        postalCode: form.postalCode,
        latitude: lat,
        longitude: lng,
        googleMapsUrl: form.googleMapsUrl,
        description: form.description,
        marketType: form.marketType,
        contactPhone: form.contactPhone,
        contactEmail: form.contactEmail,
        contactWebsite: form.contactWebsite,
        transportInfo: form.transportInfo,
        adminNotes: form.adminNotes,
        status: form.status,
        closureNotice: form.closureNotice,
        categoryIds: form.categoryIds,
      });
      setModalOpen(false);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save market.');
    } finally {
      setSaving(false);
    }
  };

  const formDistricts = BANGLADESH_DIVISIONS_DISTRICTS[form.division] || [];

  return (
    <div className="space-y-4">
      {/* Toolbar & Filters */}
      <div className="adp-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px] max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={e => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Search market name, code, area, district..."
              className="adp-input w-full pl-9 pr-3 py-2 text-xs"
            />
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-lg border border-[var(--border-color,#DCE6F5)] overflow-hidden">
              <button
                type="button"
                onClick={() => setViewMode('grid')}
                aria-label="Grid view"
                className={`p-2 cursor-pointer ${
                  viewMode === 'grid'
                    ? 'bg-[#1D4ED8] text-white'
                    : 'text-[var(--text-secondary,#475569)] hover:bg-[var(--bg-surface-muted,#F8FAFC)]'
                }`}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode('list')}
                aria-label="List view"
                className={`p-2 cursor-pointer ${
                  viewMode === 'list'
                    ? 'bg-[#1D4ED8] text-white'
                    : 'text-[var(--text-secondary,#475569)] hover:bg-[var(--bg-surface-muted,#F8FAFC)]'
                }`}
              >
                <List className="w-4 h-4" />
              </button>
            </div>
            {canManage && (
              <button
                type="button"
                onClick={openCreateModal}
                className="ptv-btn ptv-btn-primary px-3.5 py-2 text-xs"
              >
                <Plus className="w-4 h-4" />
                <span>Add Market</span>
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
          <select
            value={divisionFilter}
            onChange={e => {
              setDivisionFilter(e.target.value);
              setDistrictFilter('');
              setPage(1);
            }}
            className="adp-input px-2.5 py-2 text-xs"
          >
            <option value="">All Divisions</option>
            {BANGLADESH_DIVISIONS.map(d => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <select
            value={districtFilter}
            onChange={e => {
              setDistrictFilter(e.target.value);
              setPage(1);
            }}
            className="adp-input px-2.5 py-2 text-xs"
          >
            <option value="">All Districts</option>
            {filterDistrictOptions.map(d => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <select
            value={categoryFilter}
            onChange={e => {
              setCategoryFilter(e.target.value);
              setPage(1);
            }}
            className="adp-input px-2.5 py-2 text-xs"
          >
            <option value="">All Categories</option>
            {snapshot.categories.map(c => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>

          <select
            value={dayFilter}
            onChange={e => {
              setDayFilter(e.target.value);
              setPage(1);
            }}
            className="adp-input px-2.5 py-2 text-xs"
          >
            <option value="">Any Open Day</option>
            {ALL_DAYS_OF_WEEK.map(day => (
              <option key={day.index} value={String(day.index)}>
                Open {day.label}
              </option>
            ))}
          </select>

          <select
            value={sortBy}
            onChange={e => setSortBy(e.target.value as 'recent' | 'name')}
            className="adp-input px-2.5 py-2 text-xs"
          >
            <option value="recent">Sort: Recently Added</option>
            <option value="name">Sort: Name (A–Z)</option>
          </select>
        </div>
      </div>

      {/* Results */}
      {paginated.length === 0 ? (
        <div className="adp-card p-10 text-center space-y-3">
          <div className="w-12 h-12 rounded-xl bg-blue-500/10 text-[#1D4ED8] flex items-center justify-center mx-auto">
            <MapPin className="w-6 h-6" />
          </div>
          <h3 className="text-sm font-bold text-[var(--text-primary,#0F172A)]">
            No wholesale markets match your filters
          </h3>
          <p className="text-xs text-[var(--text-secondary,#475569)] max-w-md mx-auto">
            Add verified wholesale market details including exact addresses, opening days, product categories, and map coordinates.
          </p>
          {canManage && (
            <button
              type="button"
              onClick={openCreateModal}
              className="ptv-btn ptv-btn-primary px-4 py-2 text-xs"
            >
              <Plus className="w-4 h-4" />
              <span>Add First Market</span>
            </button>
          )}
        </div>
      ) : viewMode === 'grid' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {paginated.map(market => {
            const isFav = favoriteMarketIds.has(market.id);
            const openStatus = getMarketOpenStatus(market.hours || [], new Date(), market.status);
            const mapsUrl = buildGoogleMapsLocationUrl(market);
            return (
              <div key={market.id} className="adp-card p-4 flex flex-col justify-between gap-3">
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onOpenMarket(market)}
                        className="text-sm font-bold text-[var(--text-primary,#0F172A)] hover:text-[#1D4ED8] text-left truncate block w-full cursor-pointer"
                      >
                        {market.name}
                      </button>
                      <div className="text-[11px] text-[var(--text-secondary,#475569)] mt-0.5">
                        {MARKET_TYPE_LABELS[market.marketType]}
                        {market.marketCode ? ` · #${market.marketCode}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onToggleFavorite(market.id)}
                      aria-label="Toggle favorite"
                      className={`p-1.5 rounded-lg cursor-pointer ${
                        isFav ? 'text-rose-500' : 'text-slate-400 hover:text-rose-500'
                      }`}
                    >
                      <Heart className={`w-4 h-4 ${isFav ? 'fill-current' : ''}`} />
                    </button>
                  </div>

                  <p className="text-xs text-[var(--text-secondary,#475569)] line-clamp-2">
                    {market.fullAddress}
                  </p>
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-[var(--text-secondary,#475569)]">
                      {market.district}, {market.division}
                    </span>
                    <span
                      className={
                        openStatus.state === 'open'
                          ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                          : openStatus.state === 'temp_closed'
                          ? 'text-rose-600 dark:text-rose-400 font-semibold'
                          : 'text-[var(--text-secondary,#475569)]'
                      }
                    >
                      {openStatus.label}
                    </span>
                  </div>
                </div>

                <div className="pt-3 border-t border-[var(--border-color,#DCE6F5)] flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onOpenMarket(market)}
                      className="ptv-btn ptv-btn-outline px-2.5 py-1.5 text-xs"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Details</span>
                    </button>
                    {mapsUrl && (
                      <a
                        href={mapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="p-1.5 rounded-lg border border-[var(--border-color,#DCE6F5)] text-[var(--text-secondary,#475569)] hover:text-[#1D4ED8]"
                        title="Open in Google Maps"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                  {canManage && (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() =>
                          void onToggleStatus(
                            market.id,
                            market.status === 'active' ? 'inactive' : 'active'
                          )
                        }
                        title={market.status === 'active' ? 'Deactivate' : 'Activate'}
                        className="p-1.5 rounded-lg text-[var(--text-secondary,#475569)] hover:bg-[var(--bg-surface-muted,#F8FAFC)] cursor-pointer"
                      >
                        <Power className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(market)}
                        title="Edit market"
                        className="p-1.5 rounded-lg text-[var(--text-secondary,#475569)] hover:text-[#1D4ED8] hover:bg-[var(--bg-surface-muted,#F8FAFC)] cursor-pointer"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(market)}
                        title="Delete market"
                        className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="ptv-table-wrap overflow-x-auto">
          <table className="ptv-table">
            <thead>
              <tr>
                <th className="ptv-th">Market</th>
                <th className="ptv-th">District / Division</th>
                <th className="ptv-th">Type</th>
                <th className="ptv-th">Status</th>
                <th className="ptv-th text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {paginated.map(market => (
                <tr key={market.id} className="hover:bg-[var(--bg-surface-muted,#F8FAFC)]">
                  <td className="ptv-td">
                    <button
                      type="button"
                      onClick={() => onOpenMarket(market)}
                      className="font-semibold text-[var(--text-primary,#0F172A)] hover:text-[#1D4ED8] cursor-pointer text-left"
                    >
                      {market.name}
                    </button>
                    <div className="text-[11px] text-[var(--text-secondary,#475569)] truncate max-w-xs">
                      {market.fullAddress}
                    </div>
                  </td>
                  <td className="ptv-td text-xs">
                    {market.district}, {market.division}
                  </td>
                  <td className="ptv-td text-xs">{MARKET_TYPE_LABELS[market.marketType]}</td>
                  <td className="ptv-td text-xs capitalize">{market.status.replace('_', ' ')}</td>
                  <td className="ptv-td text-right whitespace-nowrap">
                    <button
                      type="button"
                      onClick={() => onOpenMarket(market)}
                      className="text-xs font-semibold text-[#1D4ED8] hover:underline mr-3 cursor-pointer"
                    >
                      View
                    </button>
                    {canManage && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditModal(market)}
                          className="text-xs font-semibold text-[var(--text-secondary,#475569)] hover:text-[#1D4ED8] mr-3 cursor-pointer"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(market)}
                          className="text-xs font-semibold text-rose-600 hover:underline cursor-pointer"
                        >
                          Delete
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-[var(--text-secondary,#475569)]">
          <span className="font-mono-num">
            Showing {(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, filtered.length)} of {filtered.length}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage(p => Math.max(1, p - 1))}
              className="ptv-btn ptv-btn-outline p-1.5"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="font-mono-num px-2">
              {currentPage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => setPage(p => Math.min(totalPages, p + 1))}
              className="ptv-btn ptv-btn-outline p-1.5"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Add/Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0A122C]/70 p-4">
          <form
            onSubmit={handleSubmit}
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl bg-[var(--bg-surface,#FFFFFF)] border border-[var(--border-color,#DCE6F5)] shadow-2xl"
          >
            <div className="sticky top-0 bg-[var(--bg-surface,#FFFFFF)] border-b border-[var(--border-color,#DCE6F5)] px-5 py-3.5 flex items-center justify-between">
              <h3 className="text-sm font-bold text-[var(--text-primary,#0F172A)]">
                {form.id ? 'Edit Wholesale Market' : 'Add Wholesale Market'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-[var(--bg-surface-muted,#F8FAFC)] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              {formError && (
                <div className="rounded-lg border border-rose-300 bg-rose-50 dark:bg-rose-950/40 dark:border-rose-800 px-3 py-2 text-rose-700 dark:text-rose-200">
                  {formError}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Market Name *</label>
                  <input
                    required
                    type="text"
                    value={form.name}
                    onChange={e => setForm({ ...form, name: e.target.value })}
                    className="adp-input w-full px-3 py-2"
                    placeholder="Official market name"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Alternative / Local Name</label>
                  <input
                    type="text"
                    value={form.altName}
                    onChange={e => setForm({ ...form, altName: e.target.value })}
                    className="adp-input w-full px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Market Code</label>
                  <input
                    type="text"
                    value={form.marketCode}
                    onChange={e => setForm({ ...form, marketCode: e.target.value })}
                    className="adp-input w-full px-3 py-2 font-mono-num"
                    placeholder="e.g. DHK-ISL-01"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Market Type</label>
                  <select
                    value={form.marketType}
                    onChange={e =>
                      setForm({ ...form, marketType: e.target.value as WholesaleMarketType })
                    }
                    className="adp-input w-full px-3 py-2"
                  >
                    {Object.entries(MARKET_TYPE_LABELS).map(([val, label]) => (
                      <option key={val} value={val}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Division *</label>
                  <select
                    required
                    value={form.division}
                    onChange={e => {
                      const nextDiv = e.target.value;
                      setForm({
                        ...form,
                        division: nextDiv,
                        district: BANGLADESH_DIVISIONS_DISTRICTS[nextDiv]?.[0] || '',
                      });
                    }}
                    className="adp-input w-full px-3 py-2"
                  >
                    {BANGLADESH_DIVISIONS.map(d => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">District *</label>
                  <select
                    required
                    value={form.district}
                    onChange={e => setForm({ ...form, district: e.target.value })}
                    className="adp-input w-full px-3 py-2"
                  >
                    {formDistricts.map(d => (
                      <option key={d} value={d}>
                        {d}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Area / Locality</label>
                  <input
                    type="text"
                    value={form.areaLocality}
                    onChange={e => setForm({ ...form, areaLocality: e.target.value })}
                    className="adp-input w-full px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Postal Code</label>
                  <input
                    type="text"
                    value={form.postalCode}
                    onChange={e => setForm({ ...form, postalCode: e.target.value })}
                    className="adp-input w-full px-3 py-2 font-mono-num"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1">Full Address *</label>
                <input
                  required
                  type="text"
                  value={form.fullAddress}
                  onChange={e => setForm({ ...form, fullAddress: e.target.value })}
                  className="adp-input w-full px-3 py-2"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Latitude</label>
                  <input
                    type="number"
                    step="any"
                    value={form.latitude}
                    onChange={e => setForm({ ...form, latitude: e.target.value })}
                    className="adp-input w-full px-3 py-2 font-mono-num"
                    placeholder="e.g. 23.7104"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Longitude</label>
                  <input
                    type="number"
                    step="any"
                    value={form.longitude}
                    onChange={e => setForm({ ...form, longitude: e.target.value })}
                    className="adp-input w-full px-3 py-2 font-mono-num"
                    placeholder="e.g. 90.4074"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Status</label>
                  <select
                    value={form.status}
                    onChange={e =>
                      setForm({ ...form, status: e.target.value as WholesaleMarketStatus })
                    }
                    className="adp-input w-full px-3 py-2"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                    <option value="temporarily_closed">Temporarily Closed</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1">Google Maps URL (Optional)</label>
                <input
                  type="url"
                  value={form.googleMapsUrl}
                  onChange={e => setForm({ ...form, googleMapsUrl: e.target.value })}
                  className="adp-input w-full px-3 py-2"
                  placeholder="https://maps.google.com/..."
                />
              </div>

              {snapshot.categories.length > 0 && (
                <div>
                  <label className="block font-semibold mb-1.5">Product Categories</label>
                  <div className="flex flex-wrap gap-2">
                    {snapshot.categories.map(cat => {
                      const checked = form.categoryIds.includes(cat.id);
                      return (
                        <label
                          key={cat.id}
                          className={`px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer inline-flex items-center gap-1.5 ${
                            checked
                              ? 'border-[#1D4ED8] bg-blue-50 text-[#1D4ED8] dark:bg-blue-950/50 dark:text-blue-200'
                              : 'border-[var(--border-color,#DCE6F5)]'
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={e =>
                              setForm(prev => ({
                                ...prev,
                                categoryIds: e.target.checked
                                  ? [...prev.categoryIds, cat.id]
                                  : prev.categoryIds.filter(id => id !== cat.id),
                              }))
                            }
                          />
                          <span>{cat.name}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Contact Phone</label>
                  <input
                    type="text"
                    value={form.contactPhone}
                    onChange={e => setForm({ ...form, contactPhone: e.target.value })}
                    className="adp-input w-full px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Contact Email</label>
                  <input
                    type="email"
                    value={form.contactEmail}
                    onChange={e => setForm({ ...form, contactEmail: e.target.value })}
                    className="adp-input w-full px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Website</label>
                  <input
                    type="url"
                    value={form.contactWebsite}
                    onChange={e => setForm({ ...form, contactWebsite: e.target.value })}
                    className="adp-input w-full px-3 py-2"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold mb-1">Description</label>
                <textarea
                  rows={2}
                  value={form.description}
                  onChange={e => setForm({ ...form, description: e.target.value })}
                  className="adp-input w-full px-3 py-2"
                />
              </div>

              <div>
                <label className="block font-semibold mb-1">Transport Info</label>
                <textarea
                  rows={2}
                  value={form.transportInfo}
                  onChange={e => setForm({ ...form, transportInfo: e.target.value })}
                  className="adp-input w-full px-3 py-2"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Closure Notice (if applicable)</label>
                  <input
                    type="text"
                    value={form.closureNotice}
                    onChange={e => setForm({ ...form, closureNotice: e.target.value })}
                    className="adp-input w-full px-3 py-2"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Admin Notes</label>
                  <input
                    type="text"
                    value={form.adminNotes}
                    onChange={e => setForm({ ...form, adminNotes: e.target.value })}
                    className="adp-input w-full px-3 py-2"
                  />
                </div>
              </div>
            </div>

            <div className="sticky bottom-0 bg-[var(--bg-surface,#FFFFFF)] border-t border-[var(--border-color,#DCE6F5)] px-5 py-3 flex justify-end gap-2">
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
                className="ptv-btn ptv-btn-primary px-4 py-2 text-xs"
              >
                {saving ? 'Saving...' : form.id ? 'Update Market' : 'Save Market'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0A122C]/70 p-4">
          <div className="adp-card p-5 max-w-sm w-full space-y-3">
            <h3 className="text-sm font-bold text-[var(--text-primary,#0F172A)]">
              Delete Market?
            </h3>
            <p className="text-xs text-[var(--text-secondary,#475569)]">
              This will remove <strong>{deleteTarget.name}</strong> and its linked routes, hours, and market products. Existing shopping history snapshots remain preserved.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="ptv-btn ptv-btn-outline px-3 py-1.5 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={async () => {
                  await onDeleteMarket(deleteTarget.id);
                  setDeleteTarget(null);
                }}
                className="ptv-btn ptv-btn-danger px-3 py-1.5 text-xs"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
