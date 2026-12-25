import React, { useMemo, useState } from 'react';
import { Branch } from '../../../types';
import {
  BranchStockComparisonRow,
  BranchTransferRecommendation,
  ReorderStatus,
  StockTransferDraftRecord,
  StockTransferDraftStatus,
} from '../../../types/stockIntelligence';
import { useTranslation } from '../../../i18n';
import { ActionButton, EmptyState } from '../../ui';
import { ArrowRight, Check, GitCompareArrows, Search, Send, X } from 'lucide-react';

interface BranchIntelTabProps {
  branchComparisons: BranchStockComparisonRow[];
  transferRecommendations: BranchTransferRecommendation[];
  transferDrafts: StockTransferDraftRecord[];
  branches: Branch[];
  onCreateTransferDraft: (rec: BranchTransferRecommendation) => Promise<void>;
  onApproveAndTransfer: (draft: StockTransferDraftRecord) => Promise<void>;
  onCancelTransferDraft: (draftId: string) => Promise<void>;
  canManageStock: boolean;
  storageNotice?: string | null;
}

const STATUS_TEXT_CLASS: Record<ReorderStatus, string> = {
  out_of_stock: 'text-rose-700 dark:text-rose-400 font-bold',
  critical: 'text-amber-700 dark:text-amber-400 font-bold',
  low: 'text-orange-700 dark:text-[#FF9D32] font-semibold',
  healthy: 'text-emerald-700 dark:text-emerald-400 font-semibold',
  overstocked: 'text-[#1D4ED8] dark:text-[#60A5FA] font-semibold',
};

export const BranchIntelTab: React.FC<BranchIntelTabProps> = ({
  branchComparisons,
  transferRecommendations,
  transferDrafts,
  branches,
  onCreateTransferDraft,
  onApproveAndTransfer,
  onCancelTransferDraft,
  canManageStock,
  storageNotice,
}) => {
  const { bi, formatMoney, formatNum, formatDate } = useTranslation();
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyImbalanced, setOnlyImbalanced] = useState(false);
  const [busyDraftKey, setBusyDraftKey] = useState<string | null>(null);
  const [busyTransferId, setBusyTransferId] = useState<string | null>(null);

  const visibleBranches = useMemo(() => {
    const ids = new Set<string>();
    branchComparisons.forEach((row) => row.branches.forEach((b) => ids.add(b.branchId)));
    const matched = branches.filter((b) => ids.has(b.id));
    return matched.length > 0 ? matched : branches;
  }, [branches, branchComparisons]);

  const filteredComparisons = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return branchComparisons.filter((row) => {
      if (onlyImbalanced) {
        const hasLow = row.branches.some(
          (b) => b.status === 'out_of_stock' || b.status === 'critical' || b.status === 'low'
        );
        const hasSurplus = row.branches.some((b) => b.currentStock > b.reorderPoint);
        if (!hasLow || !hasSurplus) return false;
      }
      if (!q) return true;
      return (
        row.productName.toLowerCase().includes(q) ||
        row.sku.toLowerCase().includes(q) ||
        row.barcode.toLowerCase().includes(q) ||
        row.category.toLowerCase().includes(q) ||
        (row.variantDetails && row.variantDetails.toLowerCase().includes(q))
      );
    });
  }, [branchComparisons, searchQuery, onlyImbalanced]);

  const statusLabel = (status: ReorderStatus) => {
    switch (status) {
      case 'out_of_stock': return bi('Out', 'শেষ');
      case 'critical': return bi('Critical', 'জরুরি');
      case 'low': return bi('Low', 'কম');
      case 'overstocked': return bi('Surplus', 'অতিরিক্ত');
      default: return bi('OK', 'স্বাভাবিক');
    }
  };

  const draftStatusLabel = (status: StockTransferDraftStatus) => {
    switch (status) {
      case 'draft': return bi('Draft', 'খসড়া');
      case 'pending_approval': return bi('Pending Approval', 'অনুমোদনের অপেক্ষায়');
      case 'completed': return bi('Completed', 'সম্পন্ন');
      case 'cancelled': return bi('Cancelled', 'বাতিল');
    }
  };

  const totalSavedValue = transferRecommendations.reduce((s, r) => s + r.estimatedValueSaved, 0);

  return (
    <div className="space-y-4">
      {/* Transfer-Before-Purchase Recommendations */}
      <section className="ptv-card p-4 sm:p-5 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-white flex items-center gap-2">
              <GitCompareArrows className="w-4 h-4 text-[#1D4ED8] dark:text-[#22D3EE]" />
              <span>{bi('Transfer-Before-Purchase Recommendations', 'ক্রয়ের আগে শাখা স্থানান্তরের পরামর্শ')}</span>
            </h2>
            <p className="text-xs text-[#64748B] dark:text-slate-400 mt-0.5">
              {bi(
                'Move surplus units from well-stocked branches to needy branches before placing new supplier orders. Source safety stock is always protected.',
                'নতুন অর্ডার দেওয়ার আগে অতিরিক্ত স্টক থাকা শাখা থেকে প্রয়োজনীয় শাখায় স্থানান্তর করুন। উৎস শাখার সেফটি স্টক সবসময় সংরক্ষিত থাকে।'
              )}
            </p>
          </div>
          <div className="text-xs text-right shrink-0">
            <span className="text-[#64748B] dark:text-slate-400 block">{bi('Potential Purchase Avoided', 'সম্ভাব্য সাশ্রয়')}</span>
            <span className="font-mono-num text-sm font-bold text-emerald-700 dark:text-emerald-400">
              {formatMoney(totalSavedValue)}
            </span>
          </div>
        </div>

        {transferRecommendations.length === 0 ? (
          <div className="py-4 text-xs text-[#64748B] dark:text-slate-400 border-t border-slate-100 dark:border-[#243B70]">
            {visibleBranches.length < 2
              ? bi(
                  'At least two authorized branches are required to detect cross-branch transfer opportunities.',
                  'শাখা স্থানান্তরের সুযোগ নির্ণয় করতে কমপক্ষে দুটি অনুমোদিত শাখা প্রয়োজন।'
                )
              : bi(
                  'No transfer-before-purchase opportunities detected right now. Stock distribution is balanced across authorized branches.',
                  'বর্তমানে কোনো শাখা স্থানান্তরের প্রয়োজন নেই। অনুমোদিত শাখাগুলোর মধ্যে স্টক ভারসাম্যপূর্ণ রয়েছে।'
                )}
          </div>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-[#243B70] border-t border-slate-100 dark:border-[#243B70]">
            {transferRecommendations.map((rec) => {
              const existingPending = transferDrafts.some(
                (d) =>
                  (d.status === 'draft' || d.status === 'pending_approval') &&
                  d.productId === rec.productId &&
                  (d.variantId || '') === (rec.variantId || '') &&
                  d.fromBranchId === rec.fromBranchId &&
                  d.toBranchId === rec.toBranchId
              );
              return (
                <div
                  key={rec.id}
                  className="py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="font-bold text-[#0F172A] dark:text-white">
                      {rec.productName}
                      {rec.variantDetails ? ` · ${rec.variantDetails}` : ''}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#475569] dark:text-slate-300">
                      <span className="font-semibold text-[#1D4ED8] dark:text-[#60A5FA]">{rec.fromBranchName}</span>
                      <span className="font-mono-num text-[#64748B] dark:text-slate-400">
                        ({bi('Stock', 'স্টক')} {formatNum(rec.sourceStock)}, {bi('Surplus', 'অতিরিক্ত')} {formatNum(rec.sourceSurplus)})
                      </span>
                      <ArrowRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      <span className="font-semibold text-rose-700 dark:text-rose-400">{rec.toBranchName}</span>
                      <span className="font-mono-num text-[#64748B] dark:text-slate-400">
                        ({bi('Stock', 'স্টক')} {formatNum(rec.destStock)}, {bi('Need', 'প্রয়োজন')} {formatNum(rec.destNeeded)})
                      </span>
                    </div>
                    <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                      {bi(rec.reason, rec.reasonBn)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 shrink-0">
                    <div className="text-right">
                      <span className="font-mono-num font-bold text-[#0F172A] dark:text-white block">
                        {formatNum(rec.recommendedTransferQty)} {bi('units', 'টি')}
                      </span>
                      <span className="font-mono-num text-[11px] text-emerald-700 dark:text-emerald-400">
                        {bi('Saves', 'সাশ্রয়')} {formatMoney(rec.estimatedValueSaved)}
                      </span>
                    </div>
                    {canManageStock && (
                      <ActionButton
                        variant={existingPending ? 'outline' : 'primary'}
                        size="sm"
                        disabled={existingPending || busyDraftKey === rec.id}
                        onClick={async () => {
                          setBusyDraftKey(rec.id);
                          try {
                            await onCreateTransferDraft(rec);
                          } finally {
                            setBusyDraftKey(null);
                          }
                        }}
                        icon={<Send className="w-3.5 h-3.5" />}
                      >
                        {existingPending
                          ? bi('Draft Created', 'খসড়া তৈরি হয়েছে')
                          : busyDraftKey === rec.id
                          ? bi('Saving...', 'সংরক্ষণ হচ্ছে...')
                          : bi('Create Draft Transfer', 'খসড়া স্থানান্তর তৈরি')}
                      </ActionButton>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Saved Transfer Drafts */}
      <section className="ptv-card p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
              {bi('Draft & Pending Branch Transfers', 'খসড়া ও অপেক্ষমান শাখা স্থানান্তর')}
            </h2>
            {storageNotice && (
              <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-0.5">{storageNotice}</p>
            )}
          </div>
          <span className="text-xs font-mono-num text-[#64748B] dark:text-slate-400">
            {formatNum(transferDrafts.length)} {bi('records', 'টি রেকর্ড')}
          </span>
        </div>

        {transferDrafts.length === 0 ? (
          <p className="text-xs text-[#64748B] dark:text-slate-400 py-1">
            {bi(
              'No draft transfers yet. Drafts never move inventory until explicitly approved.',
              'এখনো কোনো খসড়া স্থানান্তর নেই। অনুমোদন না দেওয়া পর্যন্ত খসড়ায় স্টক পরিবর্তিত হয় না।'
            )}
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-[#243B70]">
            {transferDrafts.map((draft) => {
              const isActionable = draft.status === 'draft' || draft.status === 'pending_approval';
              return (
                <div
                  key={draft.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold text-[#0F172A] dark:text-white">
                      {draft.transferRef} · {draft.productName}
                      {draft.variantDetails ? ` · ${draft.variantDetails}` : ''}
                    </div>
                    <div className="text-[11px] text-[#64748B] dark:text-slate-400 mt-0.5">
                      {draft.fromBranchName} → {draft.toBranchName} ·{' '}
                      <span className="font-mono-num font-semibold text-[#0F172A] dark:text-white">
                        {formatNum(draft.quantity)} {bi('units', 'টি')}
                      </span>{' '}
                      · {draftStatusLabel(draft.status)} · {formatDate(draft.createdAt)}
                    </div>
                  </div>
                  {canManageStock && isActionable && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <ActionButton
                        variant="primary"
                        size="sm"
                        disabled={busyTransferId === draft.id}
                        onClick={async () => {
                          setBusyTransferId(draft.id);
                          try {
                            await onApproveAndTransfer(draft);
                          } finally {
                            setBusyTransferId(null);
                          }
                        }}
                        icon={<Check className="w-3.5 h-3.5" />}
                      >
                        {busyTransferId === draft.id
                          ? bi('Transferring...', 'স্থানান্তর হচ্ছে...')
                          : bi('Approve & Transfer', 'অনুমোদন ও স্থানান্তর')}
                      </ActionButton>
                      <ActionButton
                        variant="ghost"
                        size="sm"
                        onClick={() => onCancelTransferDraft(draft.id)}
                        icon={<X className="w-3.5 h-3.5" />}
                      >
                        {bi('Cancel', 'বাতিল')}
                      </ActionButton>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Cross-Branch Stock Comparison Matrix */}
      <section className="ptv-card overflow-hidden">
        <div className="p-4 border-b border-[#DCE6F5] dark:border-[#243B70] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
              {bi('Cross-Branch Stock Comparison', 'শাখাভিত্তিক স্টক তুলনা')}
            </h2>
            <p className="text-[11px] text-[#64748B] dark:text-slate-400">
              {bi(
                'Stock figures strictly respect your authorized branch access.',
                'এখানে কেবল আপনার অনুমোদিত শাখাগুলোর স্টক প্রদর্শিত হচ্ছে।'
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={bi('Search SKU or product...', 'SKU বা পণ্য খুঁজুন...')}
                className="pl-8 pr-3 py-1.5 rounded-[8px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white focus:outline-none focus:border-[#1D4ED8]"
              />
            </div>
            <label className="inline-flex items-center gap-1.5 text-[11px] text-[#475569] dark:text-slate-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={onlyImbalanced}
                onChange={(e) => setOnlyImbalanced(e.target.checked)}
                className="rounded border-slate-300"
              />
              <span>{bi('Only imbalanced', 'শুধু অসমতা')}</span>
            </label>
          </div>
        </div>

        {filteredComparisons.length === 0 ? (
          <EmptyState
            title={bi('No branch comparison rows found', 'কোনো তুলনামূলক তথ্য পাওয়া যায়নি')}
            description={bi(
              'Try clearing your search or disabling the imbalance filter.',
              'অনুসন্ধান মুছে দিন অথবা ফিল্টার পরিবর্তন করুন।'
            )}
          />
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-100 dark:divide-[#243B70]">
              {filteredComparisons.slice(0, 60).map((row) => (
                <div key={`bmob-${row.matchKey}`} className="p-3.5 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-[#0F172A] dark:text-white truncate">{row.productName}</div>
                      <div className="text-[11px] text-[#64748B] dark:text-slate-400">
                        {row.sku}
                        {row.variantDetails ? ` · ${row.variantDetails}` : ''}
                      </div>
                    </div>
                    <span className="font-mono-num font-bold text-[#0F172A] dark:text-white shrink-0">
                      {formatNum(row.totalStockAllBranches)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-slate-100 dark:border-[#1E315F]">
                    {row.branches.map((b) => (
                      <div key={`${row.matchKey}-${b.branchId}`} className="flex items-center justify-between text-[11px]">
                        <span className="text-[#475569] dark:text-slate-300 truncate pr-2">{b.branchName}</span>
                        <span className={`font-mono-num shrink-0 ${STATUS_TEXT_CLASS[b.status]}`}>
                          {formatNum(b.currentStock)} ({statusLabel(b.status)})
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 dark:bg-[#0D1736] border-b border-[#DCE6F5] dark:border-[#243B70] text-[#475569] dark:text-slate-300 font-semibold">
                  <tr>
                    <th className="py-2.5 px-3">{bi('Product / Variant', 'পণ্য / ভ্যারিয়েন্ট')}</th>
                    {visibleBranches.map((br) => (
                      <th key={br.id} className="py-2.5 px-3 text-right whitespace-nowrap">
                        {br.name}
                      </th>
                    ))}
                    <th className="py-2.5 px-3 text-right">{bi('Total', 'মোট')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#1E315F]">
                  {filteredComparisons.slice(0, 100).map((row) => (
                    <tr key={row.matchKey} className="hover:bg-slate-50/80 dark:hover:bg-[#172855]/50">
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-[#0F172A] dark:text-white">{row.productName}</div>
                        <div className="text-[11px] text-[#64748B] dark:text-slate-400">
                          {row.sku}
                          {row.variantDetails ? ` · ${row.variantDetails}` : ''}
                        </div>
                      </td>
                      {visibleBranches.map((br) => {
                        const cell = row.branches.find((b) => b.branchId === br.id);
                        return (
                          <td key={`${row.matchKey}-${br.id}`} className="py-2.5 px-3 text-right">
                            {cell ? (
                              <>
                                <span className={`font-mono-num font-bold block ${STATUS_TEXT_CLASS[cell.status]}`}>
                                  {formatNum(cell.currentStock)}
                                </span>
                                <span className="text-[10px] text-[#64748B] dark:text-slate-400 font-mono-num">
                                  ROP {formatNum(cell.reorderPoint)}
                                </span>
                              </>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                        );
                      })}
                      <td className="py-2.5 px-3 text-right font-mono-num font-bold text-[#0F172A] dark:text-white">
                        {formatNum(row.totalStockAllBranches)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
};
