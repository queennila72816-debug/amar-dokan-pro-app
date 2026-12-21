import React, { useMemo, useState } from 'react';
import {
  Search,
  Plus,
  Edit3,
  Trash2,
  Phone,
  MessageCircle,
  Heart,
  StickyNote,
  Store,
  X,
  Star,
} from 'lucide-react';
import type {
  WholesaleMarket,
  WholesaleMarketSnapshot,
  WholesaleMarketSupplier,
} from '../../types/wholesaleMarket';
import {
  deleteWholesaleSupplier,
  saveSupplierNote,
  saveWholesaleSupplier,
  toggleWholesaleFavorite,
} from '../../services/wholesaleMarketService';
import {
  buildTelUrl,
  buildWhatsAppUrl,
  normalizeCompareText,
} from '../../utils/wholesaleMarketUtils';

interface SupplierDirectoryPageProps {
  snapshot: WholesaleMarketSnapshot;
  businessId: string;
  userId?: string | null;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  onRefresh: () => Promise<void>;
  onOpenMarket: (market: WholesaleMarket) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

interface SupplierFormState {
  id?: string;
  marketId: string;
  name: string;
  shopName: string;
  floorOrStall: string;
  phone: string;
  whatsapp: string;
  email: string;
  address: string;
  specialties: string;
  notes: string;
  rating: string;
  status: 'active' | 'inactive';
}

const EMPTY_SUPPLIER: SupplierFormState = {
  marketId: '',
  name: '',
  shopName: '',
  floorOrStall: '',
  phone: '',
  whatsapp: '',
  email: '',
  address: '',
  specialties: '',
  notes: '',
  rating: '',
  status: 'active',
};

export const SupplierDirectoryPage: React.FC<SupplierDirectoryPageProps> = ({
  snapshot,
  businessId,
  userId,
  canCreate,
  canEdit,
  canDelete,
  onRefresh,
  onOpenMarket,
  onNotify,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [marketFilter, setMarketFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<SupplierFormState>(EMPTY_SUPPLIER);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WholesaleMarketSupplier | null>(null);

  const [noteTarget, setNoteTarget] = useState<WholesaleMarketSupplier | null>(null);
  const [noteText, setNoteText] = useState('');
  const [noteRating, setNoteRating] = useState('');
  const [noteSaving, setNoteSaving] = useState(false);

  const marketById = useMemo(
    () => new Map(snapshot.markets.map(m => [m.id, m])),
    [snapshot.markets]
  );

  const favSupplierIds = useMemo(
    () =>
      new Set(
        snapshot.favorites.filter(f => f.entityType === 'supplier').map(f => f.entityId)
      ),
    [snapshot.favorites]
  );

  const notesBySupplier = useMemo(() => {
    const map = new Map<string, number>();
    for (const n of snapshot.supplierNotes) {
      map.set(n.supplierId, (map.get(n.supplierId) || 0) + 1);
    }
    return map;
  }, [snapshot.supplierNotes]);

  const filteredSuppliers = useMemo(() => {
    const q = normalizeCompareText(searchQuery);
    return snapshot.suppliers.filter(s => {
      if (marketFilter && s.marketId !== marketFilter) return false;
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;
      if (q) {
        const market = s.marketId ? marketById.get(s.marketId) : null;
        const hay = [
          s.name,
          s.shopName,
          s.floorOrStall,
          s.phone,
          s.whatsapp,
          s.specialties,
          market?.name,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [snapshot.suppliers, marketById, searchQuery, marketFilter, statusFilter]);

  const openCreateModal = () => {
    setForm({ ...EMPTY_SUPPLIER, marketId: snapshot.markets[0]?.id || '' });
    setFormError(null);
    setModalOpen(true);
  };

  const openEditModal = (s: WholesaleMarketSupplier) => {
    setForm({
      id: s.id,
      marketId: s.marketId || '',
      name: s.name,
      shopName: s.shopName || '',
      floorOrStall: s.floorOrStall || '',
      phone: s.phone || '',
      whatsapp: s.whatsapp || '',
      email: s.email || '',
      address: s.address || '',
      specialties: s.specialties || '',
      notes: s.notes || '',
      rating: s.rating !== null && s.rating !== undefined ? String(s.rating) : '',
      status: s.status,
    });
    setFormError(null);
    setModalOpen(true);
  };

  const handleSaveSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.name.trim()) {
      setFormError('Supplier contact name is required.');
      return;
    }
    const ratingNum = form.rating.trim() ? Number(form.rating) : null;
    if (ratingNum !== null && (ratingNum < 1 || ratingNum > 5)) {
      setFormError('Rating must be between 1 and 5.');
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      await saveWholesaleSupplier({
        id: form.id,
        businessId,
        marketId: form.marketId || null,
        name: form.name,
        shopName: form.shopName,
        floorOrStall: form.floorOrStall,
        phone: form.phone,
        whatsapp: form.whatsapp,
        email: form.email,
        address: form.address,
        specialties: form.specialties,
        notes: form.notes,
        rating: ratingNum,
        status: form.status,
        createdBy: userId || null,
      });
      await onRefresh();
      setModalOpen(false);
      onNotify(form.id ? 'Supplier updated.' : 'Wholesale supplier added.', 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save supplier.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteWholesaleSupplier(businessId, deleteTarget.id);
      await onRefresh();
      setDeleteTarget(null);
      onNotify('Supplier removed.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete supplier.', 'error');
    }
  };

  const handleToggleFavorite = async (id: string) => {
    if (!userId) {
      onNotify('Sign in to save favorite suppliers.', 'error');
      return;
    }
    try {
      const added = await toggleWholesaleFavorite({
        businessId,
        userId,
        entityType: 'supplier',
        entityId: id,
        currentlyFavorited: favSupplierIds.has(id),
      });
      await onRefresh();
      onNotify(added ? 'Supplier saved to favorites.' : 'Supplier removed from favorites.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to update favorite.', 'error');
    }
  };

  const handleSaveNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTarget || !userId || !noteText.trim()) return;
    setNoteSaving(true);
    try {
      await saveSupplierNote({
        businessId,
        userId,
        supplierId: noteTarget.id,
        note: noteText.trim(),
        rating: noteRating.trim() ? Number(noteRating) : null,
      });
      await onRefresh();
      setNoteTarget(null);
      setNoteText('');
      setNoteRating('');
      onNotify('Private supplier note saved.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to save note.', 'error');
    } finally {
      setNoteSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="adp-card p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-[var(--text-primary,#0F172A)]">
              Wholesale Supplier Directory
            </h2>
            <p className="text-xs text-[var(--text-secondary,#475569)] mt-0.5">
              Dedicated market contact directory isolated from PROTIVA Purchase Suppliers.
            </p>
          </div>
          {canCreate && (
            <button
              type="button"
              onClick={openCreateModal}
              className="ptv-btn ptv-btn-primary px-3.5 py-2 text-xs self-start sm:self-auto"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Supplier</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div className="relative sm:col-span-2">
            <Search className="w-4 h-4 text-[var(--text-tertiary,#64748B)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search name, shop, phone, specialties..."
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
            value={statusFilter}
            onChange={e => setStatusFilter(e.target.value as 'all' | 'active' | 'inactive')}
            className="adp-input text-sm"
          >
            <option value="all">All Statuses</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
          </select>
        </div>
      </div>

      {filteredSuppliers.length === 0 ? (
        <div className="adp-card p-10 text-center space-y-2">
          <Store className="w-8 h-8 text-[var(--text-tertiary,#64748B)] mx-auto" />
          <p className="text-sm font-medium text-[var(--text-primary,#0F172A)]">
            No wholesale suppliers recorded
          </p>
          <p className="text-xs text-[var(--text-secondary,#475569)]">
            Add real shop contacts, phone numbers, and stall locations as you verify them.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredSuppliers.map(s => {
            const market = s.marketId ? marketById.get(s.marketId) : null;
            const telHref = buildTelUrl(s.phone);
            const waHref = buildWhatsAppUrl(s.whatsapp || s.phone);
            const isFav = favSupplierIds.has(s.id);
            const noteCount = notesBySupplier.get(s.id) || 0;

            return (
              <div key={s.id} className="adp-card p-5 flex flex-col justify-between gap-4">
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold text-[var(--text-primary,#0F172A)]">
                        {s.shopName || s.name}
                      </h3>
                      {s.shopName && (
                        <div className="text-xs text-[var(--text-secondary,#475569)]">{s.name}</div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleToggleFavorite(s.id)}
                      className={`p-1.5 rounded-lg hover:bg-[var(--bg-surface-muted,#F1F5F9)] ${
                        isFav ? 'text-rose-500' : 'text-[var(--text-tertiary,#64748B)]'
                      }`}
                    >
                      <Heart className={`w-4 h-4 ${isFav ? 'fill-current' : ''}`} />
                    </button>
                  </div>

                  {market && (
                    <button
                      type="button"
                      onClick={() => onOpenMarket(market)}
                      className="text-xs font-medium text-[#1D4ED8] hover:underline block text-left"
                    >
                      {market.name}
                      {s.floorOrStall ? ` · ${s.floorOrStall}` : ''}
                    </button>
                  )}

                  {s.specialties && (
                    <p className="text-xs text-[var(--text-secondary,#475569)] line-clamp-2">
                      {s.specialties}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-3 text-xs text-[var(--text-tertiary,#64748B)]">
                    <span className={s.status === 'active' ? 'text-emerald-700 dark:text-emerald-400 font-medium' : ''}>
                      {s.status === 'active' ? 'Active' : 'Inactive'}
                    </span>
                    {s.rating !== null && s.rating !== undefined && (
                      <span className="inline-flex items-center gap-1 font-mono-num text-amber-600">
                        <Star className="w-3 h-3 fill-current" />
                        {s.rating}/5
                      </span>
                    )}
                    {noteCount > 0 && <span className="font-mono-num">{noteCount} note{noteCount === 1 ? '' : 's'}</span>}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-[var(--border-color,#E2E8F0)]">
                  {telHref && (
                    <a
                      href={telHref}
                      className="ptv-btn ptv-btn-outline px-2.5 py-1.5 text-xs"
                    >
                      <Phone className="w-3.5 h-3.5" />
                      <span>Call</span>
                    </a>
                  )}
                  {waHref && (
                    <a
                      href={waHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ptv-btn ptv-btn-outline px-2.5 py-1.5 text-xs text-emerald-700 dark:text-emerald-400"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      <span>WhatsApp</span>
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setNoteTarget(s);
                      setNoteText('');
                      setNoteRating(s.rating ? String(s.rating) : '');
                    }}
                    className="ptv-btn ptv-btn-outline px-2.5 py-1.5 text-xs"
                    title="Add private note"
                  >
                    <StickyNote className="w-3.5 h-3.5" />
                    <span>Note</span>
                  </button>
                  <div className="flex items-center gap-1 ml-auto">
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => openEditModal(s)}
                        className="p-1.5 rounded-lg text-[var(--text-secondary,#475569)] hover:bg-[var(--bg-surface-muted,#F1F5F9)]"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(s)}
                        className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-500/10"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Supplier Add/Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="adp-card w-full max-w-xl max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">
                {form.id ? 'Edit Wholesale Supplier' : 'Add Wholesale Supplier'}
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
            <form onSubmit={handleSaveSupplier} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 text-xs font-medium">
                  <span>Contact Name *</span>
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                    className="adp-input w-full text-sm"
                  />
                </label>
                <label className="space-y-1 text-xs font-medium">
                  <span>Shop / Showroom Name</span>
                  <input
                    type="text"
                    value={form.shopName}
                    onChange={e => setForm(f => ({ ...f, shopName: e.target.value }))}
                    className="adp-input w-full text-sm"
                  />
                </label>
                <label className="space-y-1 text-xs font-medium">
                  <span>Wholesale Market</span>
                  <select
                    value={form.marketId}
                    onChange={e => setForm(f => ({ ...f, marketId: e.target.value }))}
                    className="adp-input w-full text-sm"
                  >
                    <option value="">Independent / Unlinked</option>
                    {snapshot.markets.map(m => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1 text-xs font-medium">
                  <span>Floor / Stall / Room</span>
                  <input
                    type="text"
                    value={form.floorOrStall}
                    onChange={e => setForm(f => ({ ...f, floorOrStall: e.target.value }))}
                    className="adp-input w-full text-sm"
                  />
                </label>
                <label className="space-y-1 text-xs font-medium">
                  <span>Phone</span>
                  <input
                    type="tel"
                    value={form.phone}
                    onChange={e => setForm(f => ({ ...f, phone: e.target.value }))}
                    placeholder="01XXXXXXXXX"
                    className="adp-input w-full text-sm font-mono-num"
                  />
                </label>
                <label className="space-y-1 text-xs font-medium">
                  <span>WhatsApp</span>
                  <input
                    type="tel"
                    value={form.whatsapp}
                    onChange={e => setForm(f => ({ ...f, whatsapp: e.target.value }))}
                    placeholder="Same as phone if blank"
                    className="adp-input w-full text-sm font-mono-num"
                  />
                </label>
                <label className="space-y-1 text-xs font-medium">
                  <span>Rating (1–5)</span>
                  <input
                    type="number"
                    min="1"
                    max="5"
                    step="0.5"
                    value={form.rating}
                    onChange={e => setForm(f => ({ ...f, rating: e.target.value }))}
                    className="adp-input w-full text-sm font-mono-num"
                  />
                </label>
                <label className="space-y-1 text-xs font-medium">
                  <span>Status</span>
                  <select
                    value={form.status}
                    onChange={e => setForm(f => ({ ...f, status: e.target.value as 'active' | 'inactive' }))}
                    className="adp-input w-full text-sm"
                  >
                    <option value="active">Active</option>
                    <option value="inactive">Inactive</option>
                  </select>
                </label>
                <label className="space-y-1 text-xs font-medium sm:col-span-2">
                  <span>Product Specialties</span>
                  <input
                    type="text"
                    value={form.specialties}
                    onChange={e => setForm(f => ({ ...f, specialties: e.target.value }))}
                    placeholder="e.g., Export Polo, Denim Jeans, Hijab"
                    className="adp-input w-full text-sm"
                  />
                </label>
                <label className="space-y-1 text-xs font-medium sm:col-span-2">
                  <span>Address / Landmark</span>
                  <input
                    type="text"
                    value={form.address}
                    onChange={e => setForm(f => ({ ...f, address: e.target.value }))}
                    className="adp-input w-full text-sm"
                  />
                </label>
                <label className="space-y-1 text-xs font-medium sm:col-span-2">
                  <span>Shared Directory Notes</span>
                  <textarea
                    rows={2}
                    value={form.notes}
                    onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
                    className="adp-input w-full text-sm"
                  />
                </label>
              </div>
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
                  {saving ? 'Saving...' : 'Save Supplier'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick Private Note Modal */}
      {noteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="adp-card w-full max-w-md p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">
                Private Note: {noteTarget.shopName || noteTarget.name}
              </h3>
              <button
                type="button"
                onClick={() => setNoteTarget(null)}
                className="p-1.5 rounded-lg hover:bg-[var(--bg-surface-muted,#F1F5F9)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveNote} className="space-y-3">
              <label className="block space-y-1 text-xs font-medium">
                <span>Private Note *</span>
                <textarea
                  rows={3}
                  required
                  value={noteText}
                  onChange={e => setNoteText(e.target.value)}
                  placeholder="Bargaining tip, MOQ experience, delivery reliability..."
                  className="adp-input w-full text-sm"
                />
              </label>
              <label className="block space-y-1 text-xs font-medium">
                <span>Rating (1–5)</span>
                <input
                  type="number"
                  min="1"
                  max="5"
                  value={noteRating}
                  onChange={e => setNoteRating(e.target.value)}
                  className="adp-input w-full text-sm font-mono-num"
                />
              </label>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setNoteTarget(null)}
                  className="ptv-btn ptv-btn-outline px-3.5 py-2 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={noteSaving}
                  className="ptv-btn ptv-btn-primary px-3.5 py-2 text-xs"
                >
                  {noteSaving ? 'Saving...' : 'Save Note'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="adp-card w-full max-w-sm p-6 space-y-4">
            <h3 className="text-base font-semibold">Delete Supplier?</h3>
            <p className="text-xs text-[var(--text-secondary,#475569)]">
              Remove <strong>{deleteTarget.shopName || deleteTarget.name}</strong> from the Wholesale Supplier Directory?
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
