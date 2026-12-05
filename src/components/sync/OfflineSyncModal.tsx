import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useTranslation } from '../../i18n';
import {
  Cloud,
  CloudOff,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Trash2,
  X,
  Clock,
  ShieldAlert,
} from 'lucide-react';

export const OfflineSyncModal: React.FC = () => {
  const {
    offlineSyncModalOpen,
    setOfflineSyncModalOpen,
    offlineQueue,
    isOnline,
    isOfflineSyncing,
    flushOfflineSalesQueue,
    retryOfflineSale,
    discardOfflineSale,
    clearSyncedOfflineSales,
    isAdmin,
  } = useApp();
  const { t, bi, formatMoney, formatDate, formatNum } = useTranslation();

  const [busyId, setBusyId] = useState<string | null>(null);
  const [statusFeedback, setStatusFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);

  if (!offlineSyncModalOpen) return null;

  const pendingCount = offlineQueue.filter(e => e.syncStatus === 'pending').length;
  const failedCount = offlineQueue.filter(e => e.syncStatus === 'failed').length;
  const syncedCount = offlineQueue.filter(e => e.syncStatus === 'synced').length;

  const handleSyncAll = async () => {
    setStatusFeedback(null);
    const res = await flushOfflineSalesQueue();
    setStatusFeedback({
      tone: res.failed === 0 ? 'success' : 'error',
      text: res.message,
    });
  };

  const handleRetrySingle = async (offlineTxId: string, force = false) => {
    setBusyId(offlineTxId);
    setStatusFeedback(null);
    try {
      const res = await retryOfflineSale(offlineTxId, { force });
      setStatusFeedback({
        tone: res.success ? 'success' : 'error',
        text: res.message,
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4">
      <div className="w-full max-w-5xl max-h-[92dvh] bg-white dark:bg-[#101B3F] text-slate-900 dark:text-white rounded-2xl border border-slate-200 dark:border-[#243B70] shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 bg-[#101B3F] text-white border-b border-[#FF9D32]/30 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center border ${
                isOnline
                  ? 'bg-emerald-500/20 border-emerald-400/40 text-emerald-300'
                  : 'bg-rose-500/20 border-rose-400/40 text-rose-300'
              }`}
            >
              {isOnline ? <Cloud className="w-5 h-5" /> : <CloudOff className="w-5 h-5" />}
            </div>
            <div>
              <h2 className="text-base font-extrabold tracking-tight">
                {t('sync.title')}
              </h2>
              <p className="text-xs text-slate-300">
                {isOnline ? t('sync.onlineDesc') : t('sync.offlineDesc')}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleSyncAll}
              disabled={!isOnline || isOfflineSyncing || pendingCount + failedCount === 0}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FF9D32] text-[#101B3F] text-xs font-extrabold hover:brightness-105 disabled:opacity-45 cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isOfflineSyncing ? 'animate-spin' : ''}`} />
              <span>{isOfflineSyncing ? t('header.syncing') : t('sync.syncAll')}</span>
            </button>
            {syncedCount > 0 && (
              <button
                type="button"
                onClick={() => clearSyncedOfflineSales()}
                className="px-3 py-2 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer"
              >
                {t('sync.clearSynced')}
              </button>
            )}
            <button
              type="button"
              onClick={() => setOfflineSyncModalOpen(false)}
              aria-label={t('common.close')}
              className="p-2 rounded-xl bg-white/10 hover:bg-white/20 text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Summary Strip */}
        <div className="px-5 py-3 bg-slate-50 dark:bg-[#0B1430] border-b border-slate-200 dark:border-[#243B70] flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200 font-bold">
              {t('sync.pendingCount', { count: pendingCount })}
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-rose-100 text-rose-800 dark:bg-rose-900/40 dark:text-rose-200 font-bold">
              {t('sync.failedCount', { count: failedCount })}
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200 font-bold">
              {t('sync.syncedCount', { count: syncedCount })}
            </span>
          </div>
          {statusFeedback && (
            <span
              className={`font-semibold ${
                statusFeedback.tone === 'success'
                  ? 'text-emerald-600 dark:text-emerald-300'
                  : 'text-rose-600 dark:text-rose-300'
              }`}
            >
              {statusFeedback.text}
            </span>
          )}
        </div>

        {/* Queue Table */}
        <div className="flex-1 overflow-auto p-4 sm:p-5">
          {offlineQueue.length === 0 ? (
            <div className="py-16 text-center text-slate-500 dark:text-slate-400">
              <CheckCircle2 className="w-10 h-10 mx-auto mb-2 text-emerald-500 opacity-80" />
              <p className="text-sm font-bold text-slate-700 dark:text-slate-200">
                {t('sync.emptyQueue')}
              </p>
              <p className="text-xs mt-1">
                {bi(
                  'Any POS sale created while disconnected will appear here automatically.',
                  'ইন্টারনেট ছাড়া তৈরি হওয়া যেকোনো পস বিক্রয় এখানে স্বয়ংক্রিয়ভাবে তালিকাভুক্ত হবে।'
                )}
              </p>
            </div>
          ) : (
            <>
              {/* Mobile Cards (<768px) */}
              <div className="md:hidden space-y-2.5">
                {offlineQueue.map(entry => {
                  const hasConflicts = Array.isArray(entry.conflicts) && entry.conflicts.length > 0;
                  return (
                    <div
                      key={entry.offlineTxId}
                      className="p-3.5 rounded-xl border border-slate-200 dark:border-[#243B70] bg-slate-50/50 dark:bg-[#0B1430] space-y-2 text-xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-[#101B3F] dark:text-[#FF9D32]">{entry.invoiceNumber}</div>
                          <div className="font-mono text-[10px] text-slate-500 truncate">{entry.offlineTxId}</div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-extrabold font-mono-num">{formatMoney(entry.totalAmount)}</div>
                          {entry.syncStatus === 'synced' && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-600 dark:text-emerald-300">
                              <CheckCircle2 className="w-3 h-3" /> {bi('Synced', 'সিঙ্ক সম্পন্ন')}
                            </span>
                          )}
                          {entry.syncStatus === 'pending' && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-orange-600 dark:text-orange-300">
                              <Clock className="w-3 h-3" /> {bi('Pending', 'অপেক্ষমাণ')}
                            </span>
                          )}
                          {entry.syncStatus === 'syncing' && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-600 dark:text-amber-300">
                              <RefreshCw className="w-3 h-3 animate-spin" /> {bi('Syncing', 'সিঙ্ক হচ্ছে')}
                            </span>
                          )}
                          {entry.syncStatus === 'failed' && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-bold text-rose-600 dark:text-rose-300">
                              <AlertTriangle className="w-3 h-3" /> {bi('Failed', 'ব্যর্থ')}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-300">
                        {formatDate(entry.createdAt)} · {entry.createdBy}
                      </div>
                      {entry.errorDetails && (
                        <div className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/50 text-[11px] text-rose-700 dark:text-rose-300 break-words">
                          {entry.errorDetails}
                        </div>
                      )}
                      <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1">
                        {entry.syncStatus !== 'synced' && (
                          <button
                            type="button"
                            disabled={!isOnline || isOfflineSyncing || busyId === entry.offlineTxId}
                            onClick={() => handleRetrySingle(entry.offlineTxId, false)}
                            className="px-3 py-1.5 rounded-lg bg-[#087F8C] text-white font-bold disabled:opacity-40 cursor-pointer"
                          >
                            {busyId === entry.offlineTxId ? bi('Retrying...', 'চেষ্টা চলছে...') : t('common.retry')}
                          </button>
                        )}
                        {hasConflicts && isAdmin && entry.syncStatus !== 'synced' && (
                          <button
                            type="button"
                            disabled={!isOnline || isOfflineSyncing || busyId === entry.offlineTxId}
                            onClick={() => handleRetrySingle(entry.offlineTxId, true)}
                            className="px-2.5 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-bold disabled:opacity-40 cursor-pointer"
                          >
                            {bi('Force Sync', 'জোরপূর্বক সিঙ্ক')}
                          </button>
                        )}
                        {isAdmin && entry.syncStatus !== 'syncing' && (
                          <button
                            type="button"
                            onClick={() => discardOfflineSale(entry.offlineTxId)}
                            title={bi('Remove queued item', 'তালিকা থেকে সরান')}
                            className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Tablet & Desktop Queue Table */}
              <div className="hidden md:block overflow-x-auto rounded-xl border border-slate-200 dark:border-[#243B70]">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-100 dark:bg-[#162552] text-slate-600 dark:text-slate-300 uppercase tracking-wider text-[10.5px]">
                      <th className="py-2.5 px-3 font-bold">{bi('Offline Transaction ID', 'অফলাইন লেনদেন আইডি')}</th>
                      <th className="py-2.5 px-3 font-bold">{bi('Invoice Number', 'ইনভয়েস নং')}</th>
                      <th className="py-2.5 px-3 font-bold">{t('common.date')}</th>
                      <th className="py-2.5 px-3 font-bold text-right">{t('common.total')}</th>
                      <th className="py-2.5 px-3 font-bold">{bi('Created By', 'তৈরিকারী')}</th>
                      <th className="py-2.5 px-3 font-bold">{t('common.status')}</th>
                      <th className="py-2.5 px-3 font-bold">{bi('Error / Conflict Details', 'ত্রুটি / সমস্যার বিবরণ')}</th>
                      <th className="py-2.5 px-3 font-bold text-right">{t('common.actions')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-[#243B70]">
                    {offlineQueue.map(entry => {
                      const hasConflicts = Array.isArray(entry.conflicts) && entry.conflicts.length > 0;
                      return (
                        <tr key={entry.offlineTxId} className="hover:bg-slate-50/70 dark:hover:bg-[#172756]/60">
                          <td className="py-3 px-3 font-mono text-[11px] text-slate-700 dark:text-slate-200 max-w-[160px] truncate" title={entry.offlineTxId}>
                            {entry.offlineTxId}
                          </td>
                          <td className="py-3 px-3 font-bold text-[#101B3F] dark:text-[#FF9D32] whitespace-nowrap">
                            {entry.invoiceNumber}
                          </td>
                          <td className="py-3 px-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {formatDate(entry.createdAt)}
                          </td>
                          <td className="py-3 px-3 text-right font-extrabold whitespace-nowrap">
                            {formatMoney(entry.totalAmount)}
                          </td>
                          <td className="py-3 px-3 text-slate-700 dark:text-slate-200">
                            {entry.createdBy}
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap">
                            {entry.syncStatus === 'synced' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300 font-bold">
                                <CheckCircle2 className="w-3 h-3" /> {bi('Synced', 'সিঙ্ক সম্পন্ন')}
                              </span>
                            )}
                            {entry.syncStatus === 'pending' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-orange-100 text-orange-800 dark:bg-orange-900/40 dark:text-orange-300 font-bold">
                                <Clock className="w-3 h-3" /> {bi('Pending', 'অপেক্ষমাণ')}
                              </span>
                            )}
                            {entry.syncStatus === 'syncing' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300 font-bold">
                                <RefreshCw className="w-3 h-3 animate-spin" /> {bi('Syncing', 'সিঙ্ক হচ্ছে')}
                              </span>
                            )}
                            {entry.syncStatus === 'failed' && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-100 text-rose-700 dark:bg-rose-900/40 dark:text-rose-300 font-bold">
                                <AlertTriangle className="w-3 h-3" /> {bi('Failed', 'ব্যর্থ')}
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-3 max-w-xs">
                            {entry.errorDetails ? (
                              <div className="space-y-1">
                                <p className="text-rose-600 dark:text-rose-300 font-medium break-words">
                                  {entry.errorDetails}
                                </p>
                                {hasConflicts && (
                                  <div className="p-2 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/50 text-[11px] space-y-0.5">
                                    <div className="font-bold flex items-center gap-1 text-rose-700 dark:text-rose-300">
                                      <ShieldAlert className="w-3 h-3" /> {bi('Stock / Price Conflict Review', 'স্টক / মূল্য সমস্যা পর্যালোচনা')}
                                    </div>
                                    {entry.conflicts!.map((c, idx) => (
                                      <div key={idx} className="text-slate-700 dark:text-slate-300">
                                        • {c.productName}: {bi('Req', 'চাহিদা')} {formatNum(c.requiredQty)}, {bi('Live Stock', 'বর্তমান স্টক')} {formatNum(c.availableStock)}
                                        {c.priceChanged
                                          ? ` (${bi('Price', 'মূল্য')} ${formatMoney(c.offlineUnitPrice ?? 0)} vs ${formatMoney(c.liveUnitPrice ?? 0)})`
                                          : ''}
                                      </div>
                                    ))}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <span className="text-slate-400">—</span>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              {entry.syncStatus !== 'synced' && (
                                <button
                                  type="button"
                                  disabled={!isOnline || isOfflineSyncing || busyId === entry.offlineTxId}
                                  onClick={() => handleRetrySingle(entry.offlineTxId, false)}
                                  className="px-2.5 py-1 rounded-lg bg-[#087F8C] text-white font-bold hover:brightness-110 disabled:opacity-40 cursor-pointer"
                                >
                                  {busyId === entry.offlineTxId ? bi('Retrying...', 'চেষ্টা চলছে...') : t('common.retry')}
                                </button>
                              )}
                              {hasConflicts && isAdmin && entry.syncStatus !== 'synced' && (
                                <button
                                  type="button"
                                  disabled={!isOnline || isOfflineSyncing || busyId === entry.offlineTxId}
                                  onClick={() => handleRetrySingle(entry.offlineTxId, true)}
                                  title={bi('Send directly to server transaction check after reviewing conflict', 'সমস্যা দেখে সরাসরি সার্ভারে পাঠান')}
                                  className="px-2 py-1 rounded-lg bg-amber-500 text-slate-950 font-bold hover:brightness-105 disabled:opacity-40 cursor-pointer"
                                >
                                  {bi('Force Sync', 'জোরপূর্বক সিঙ্ক')}
                                </button>
                              )}
                              {isAdmin && entry.syncStatus !== 'syncing' && (
                                <button
                                  type="button"
                                  onClick={() => discardOfflineSale(entry.offlineTxId)}
                                  title={bi('Remove queued item', 'তালিকা থেকে সরান')}
                                  className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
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
            </>
          )}
        </div>
      </div>
    </div>
  );
};
