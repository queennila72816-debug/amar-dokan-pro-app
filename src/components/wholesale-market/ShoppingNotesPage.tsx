import React, { useMemo, useState } from 'react';
import {
  Plus,
  Search,
  Edit3,
  Trash2,
  StickyNote,
  Paperclip,
  CalendarClock,
  Star,
  X,
  ExternalLink,
} from 'lucide-react';
import type {
  WholesaleMarketSnapshot,
  WholesaleUserMarketNote,
} from '../../types/wholesaleMarket';
import {
  deleteMarketNote,
  getPrivateAttachmentSignedUrl,
  saveMarketNote,
  uploadPrivateNoteAttachment,
} from '../../services/wholesaleMarketService';
import { normalizeCompareText } from '../../utils/wholesaleMarketUtils';

interface ShoppingNotesPageProps {
  snapshot: WholesaleMarketSnapshot;
  businessId: string;
  userId?: string | null;
  initialMarketId?: string | null;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export const ShoppingNotesPage: React.FC<ShoppingNotesPageProps> = ({
  snapshot,
  businessId,
  userId,
  initialMarketId,
  onRefresh,
  onNotify,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [marketFilter, setMarketFilter] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>();
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [marketId, setMarketId] = useState(initialMarketId || '');
  const [rating, setRating] = useState('');
  const [reminderDate, setReminderDate] = useState('');
  const [attachmentPaths, setAttachmentPaths] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WholesaleUserMarketNote | null>(null);

  const marketById = useMemo(
    () => new Map(snapshot.markets.map(m => [m.id, m])),
    [snapshot.markets]
  );

  const filteredNotes = useMemo(() => {
    const q = normalizeCompareText(searchQuery);
    return snapshot.marketNotes.filter(n => {
      if (marketFilter && n.marketId !== marketFilter) return false;
      if (q) {
        const marketName = n.marketId ? marketById.get(n.marketId)?.name || '' : '';
        if (!`${n.title} ${n.content} ${marketName}`.toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [snapshot.marketNotes, marketFilter, searchQuery, marketById]);

  const openCreate = () => {
    setEditingId(undefined);
    setTitle('');
    setContent('');
    setMarketId(initialMarketId || '');
    setRating('');
    setReminderDate('');
    setAttachmentPaths([]);
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (note: WholesaleUserMarketNote) => {
    setEditingId(note.id);
    setTitle(note.title);
    setContent(note.content);
    setMarketId(note.marketId || '');
    setRating(note.rating !== null && note.rating !== undefined ? String(note.rating) : '');
    setReminderDate(note.reminderDate || '');
    setAttachmentPaths(note.attachmentPaths || []);
    setFormError(null);
    setModalOpen(true);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !userId) return;
    if (file.size > 10 * 1024 * 1024) {
      setFormError('Attachment must be 10 MB or smaller.');
      return;
    }
    setUploading(true);
    setFormError(null);
    try {
      const path = await uploadPrivateNoteAttachment({
        businessId,
        userId,
        bucket: 'user-market-notes',
        file,
      });
      setAttachmentPaths(prev => [...prev, path]);
      onNotify('Private attachment uploaded.', 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to upload attachment.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleViewAttachment = async (path: string) => {
    const url = await getPrivateAttachmentSignedUrl('user-market-notes', path);
    if (!url) {
      onNotify('Unable to generate signed link for this attachment.', 'error');
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userId) {
      setFormError('Sign in to save personal shopping notes.');
      return;
    }
    if (!title.trim() || !content.trim()) {
      setFormError('Title and note content are required.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      await saveMarketNote({
        id: editingId,
        businessId,
        userId,
        marketId: marketId || null,
        title: title.trim(),
        content: content.trim(),
        rating: rating.trim() ? Number(rating) : null,
        reminderDate: reminderDate || null,
        attachmentPaths,
      });
      await onRefresh();
      setModalOpen(false);
      onNotify(editingId ? 'Shopping note updated.' : 'Private shopping note saved.', 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save note.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      await deleteMarketNote(businessId, deleteTarget.id);
      await onRefresh();
      setDeleteTarget(null);
      onNotify('Shopping note deleted.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete note.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="adp-card p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-[var(--text-primary,#0F172A)]">
              My Shopping Notes
            </h2>
            <p className="text-xs text-[var(--text-secondary,#475569)] mt-0.5">
              Private reminders, bargaining notes, stall observations, and encrypted receipt attachments.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreate}
            disabled={!userId}
            className="ptv-btn ptv-btn-primary px-3.5 py-2 text-xs self-start sm:self-auto disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Note</span>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="relative sm:col-span-2">
            <Search className="w-4 h-4 text-[var(--text-tertiary,#64748B)] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => setSearchQuery(e.target.value)}
              placeholder="Search notes..."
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
        </div>
      </div>

      {filteredNotes.length === 0 ? (
        <div className="adp-card p-10 text-center space-y-2">
          <StickyNote className="w-8 h-8 text-[var(--text-tertiary,#64748B)] mx-auto" />
          <p className="text-sm font-medium">No shopping notes yet</p>
          <p className="text-xs text-[var(--text-secondary,#475569)]">
            Keep your market visit checklists, price tips, and photo bills organized here.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {filteredNotes.map(note => {
            const market = note.marketId ? marketById.get(note.marketId) : null;
            return (
              <div key={note.id} className="adp-card p-5 flex flex-col justify-between gap-3">
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[var(--text-primary,#0F172A)]">
                      {note.title}
                    </h3>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEdit(note)}
                        className="p-1 rounded hover:bg-[var(--bg-surface-muted,#F1F5F9)]"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(note)}
                        className="p-1 rounded text-rose-600 hover:bg-rose-500/10"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  {market && (
                    <div className="text-xs font-medium text-[#1D4ED8]">{market.name}</div>
                  )}
                  <p className="text-xs text-[var(--text-secondary,#475569)] whitespace-pre-line">
                    {note.content}
                  </p>
                </div>

                <div className="space-y-2 pt-2 border-t border-[var(--border-color,#E2E8F0)]">
                  <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--text-tertiary,#64748B)]">
                    {note.rating !== null && note.rating !== undefined && (
                      <span className="inline-flex items-center gap-1 text-amber-600 font-mono-num">
                        <Star className="w-3 h-3 fill-current" />
                        {note.rating}/5
                      </span>
                    )}
                    {note.reminderDate && (
                      <span className="inline-flex items-center gap-1 font-mono-num">
                        <CalendarClock className="w-3 h-3" />
                        Reminder: {note.reminderDate}
                      </span>
                    )}
                  </div>
                  {note.attachmentPaths.length > 0 && (
                    <div className="flex flex-wrap gap-2">
                      {note.attachmentPaths.map((p, idx) => (
                        <button
                          key={p}
                          type="button"
                          onClick={() => handleViewAttachment(p)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#0891B2] hover:underline"
                        >
                          <Paperclip className="w-3 h-3" />
                          <span>Attachment {idx + 1}</span>
                          <ExternalLink className="w-2.5 h-2.5" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="adp-card w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">
                {editingId ? 'Edit Shopping Note' : 'New Private Note'}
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
            <form onSubmit={handleSave} className="space-y-3">
              <label className="block space-y-1 text-xs font-medium">
                <span>Title *</span>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={e => setTitle(e.target.value)}
                  className="adp-input w-full text-sm"
                />
              </label>

              <label className="block space-y-1 text-xs font-medium">
                <span>Linked Market (Optional)</span>
                <select
                  value={marketId}
                  onChange={e => setMarketId(e.target.value)}
                  className="adp-input w-full text-sm"
                >
                  <option value="">General note</option>
                  {snapshot.markets.map(m => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1 text-xs font-medium">
                <span>Note Content *</span>
                <textarea
                  rows={4}
                  required
                  value={content}
                  onChange={e => setContent(e.target.value)}
                  className="adp-input w-full text-sm"
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="block space-y-1 text-xs font-medium">
                  <span>Rating (1–5)</span>
                  <input
                    type="number"
                    min="1"
                    max="5"
                    value={rating}
                    onChange={e => setRating(e.target.value)}
                    className="adp-input w-full text-sm font-mono-num"
                  />
                </label>
                <label className="block space-y-1 text-xs font-medium">
                  <span>Reminder Date</span>
                  <input
                    type="date"
                    value={reminderDate}
                    onChange={e => setReminderDate(e.target.value)}
                    className="adp-input w-full text-sm font-mono-num"
                  />
                </label>
              </div>

              <div className="space-y-2">
                <label className="block text-xs font-medium">
                  Private Attachment (Bill / Photo, max 10MB)
                </label>
                <input
                  type="file"
                  accept="image/*,.pdf"
                  disabled={uploading}
                  onChange={handleFileUpload}
                  className="text-xs block w-full"
                />
                {uploading && <p className="text-[11px] text-[#0891B2]">Uploading securely...</p>}
                {attachmentPaths.length > 0 && (
                  <p className="text-[11px] text-[var(--text-secondary,#475569)] font-mono-num">
                    {attachmentPaths.length} attachment(s) ready
                  </p>
                )}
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
                  disabled={saving || uploading}
                  className="ptv-btn ptv-btn-primary px-4 py-2 text-xs disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save Note'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="adp-card w-full max-w-sm p-6 space-y-4">
            <h3 className="text-base font-semibold">Delete Note?</h3>
            <p className="text-xs text-[var(--text-secondary,#475569)]">
              Remove <strong>{deleteTarget.title}</strong> permanently?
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
