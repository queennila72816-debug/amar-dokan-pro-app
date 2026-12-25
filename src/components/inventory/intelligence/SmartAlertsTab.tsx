import React, { useMemo, useState } from 'react';
import {
  SmartStockAlert,
  SmartStockAlertSeverity,
  SmartStockAlertState,
  SmartStockAlertType,
} from '../../../types/stockIntelligence';
import { useTranslation } from '../../../i18n';
import { ActionButton, EmptyState } from '../../ui';
import { Bell, CheckCircle2, Eye, RotateCcw } from 'lucide-react';

interface SmartAlertsTabProps {
  alerts: SmartStockAlert[];
  onUpdateAlertStatus: (alert: SmartStockAlert, status: SmartStockAlertState) => Promise<void>;
  canManageStock: boolean;
}

const ALERT_TYPE_LABELS: Record<SmartStockAlertType, { en: string; bn: string }> = {
  out_of_stock: { en: 'Out of Stock', bn: 'স্টক শেষ' },
  imminent_stockout: { en: 'Imminent Stockout', bn: 'শীঘ্রই শেষ হবে' },
  below_reorder_point: { en: 'Below Reorder Point', bn: 'ROP-এর নিচে' },
  overstocked: { en: 'Overstocked', bn: 'অতিরিক্ত স্টক' },
  dead_stock: { en: 'Dead Stock', bn: 'অচল স্টক' },
  overdue_delivery: { en: 'Overdue Delivery', bn: 'বিলম্বিত ডেলিভারি' },
  branch_imbalance: { en: 'Branch Imbalance', bn: 'শাখা অসমতা' },
  audit_mismatch: { en: 'Audit Mismatch', bn: 'অডিট গরমিল' },
};

const SEVERITY_CLASS: Record<SmartStockAlertSeverity, string> = {
  critical: 'text-rose-700 dark:text-rose-400 font-bold',
  warning: 'text-amber-700 dark:text-amber-400 font-bold',
  info: 'text-[#1D4ED8] dark:text-[#60A5FA] font-semibold',
};

export const SmartAlertsTab: React.FC<SmartAlertsTabProps> = ({
  alerts,
  onUpdateAlertStatus,
  canManageStock,
}) => {
  const { bi, formatNum } = useTranslation();
  const [statusFilter, setStatusFilter] = useState<'all' | SmartStockAlertState>('open');
  const [severityFilter, setSeverityFilter] = useState<'all' | SmartStockAlertSeverity>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | SmartStockAlertType>('all');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const counts = useMemo(() => {
    return {
      open: alerts.filter((a) => a.status === 'open').length,
      read: alerts.filter((a) => a.status === 'read').length,
      resolved: alerts.filter((a) => a.status === 'resolved').length,
      critical: alerts.filter((a) => a.severity === 'critical' && a.status !== 'resolved').length,
    };
  }, [alerts]);

  const filtered = useMemo(() => {
    return alerts.filter((a) => {
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (severityFilter !== 'all' && a.severity !== severityFilter) return false;
      if (typeFilter !== 'all' && a.type !== typeFilter) return false;
      return true;
    });
  }, [alerts, statusFilter, severityFilter, typeFilter]);

  const handleUpdate = async (alert: SmartStockAlert, nextStatus: SmartStockAlertState) => {
    setBusyKey(alert.dedupeKey);
    try {
      await onUpdateAlertStatus(alert, nextStatus);
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="space-y-4">
      <section className="ptv-card p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-white flex items-center gap-2">
              <Bell className="w-4 h-4 text-[#1D4ED8] dark:text-[#22D3EE]" />
              <span>{bi('Smart Stock Alerts', 'স্মার্ট স্টক সতর্কতা')}</span>
            </h2>
            <p className="text-[11px] text-[#64748B] dark:text-slate-400 mt-0.5">
              {bi(
                'Deduplicated alerts across all 8 risk categories. Showing',
                '৮টি ঝুঁকি বিভাগের ডুপ্লিকেটমুক্ত সতর্কতা।'
              )}{' '}
              <span className="font-mono-num font-semibold text-[#0F172A] dark:text-white">
                {formatNum(counts.open)} {bi('open', 'টি সক্রিয়')} · {formatNum(counts.critical)} {bi('critical', 'টি জরুরি')}
              </span>
            </p>
          </div>
          <div className="text-[11px] text-[#64748B] dark:text-slate-400 font-mono-num">
            {bi('Read', 'পঠিত')}: {formatNum(counts.read)} · {bi('Resolved', 'সমাধানকৃত')}: {formatNum(counts.resolved)}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | SmartStockAlertState)}
            aria-label={bi('Filter alert status', 'সতর্কতার অবস্থা ফিল্টার')}
            className="px-3 py-2 rounded-[10px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
          >
            <option value="all">{bi('All States', 'সব অবস্থা')}</option>
            <option value="open">{bi('Open', 'সক্রিয়')} ({formatNum(counts.open)})</option>
            <option value="read">{bi('Read', 'পঠিত')} ({formatNum(counts.read)})</option>
            <option value="resolved">{bi('Resolved', 'সমাধানকৃত')} ({formatNum(counts.resolved)})</option>
          </select>

          <select
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value as 'all' | SmartStockAlertSeverity)}
            aria-label={bi('Filter severity', 'গুরুত্ব ফিল্টার')}
            className="px-3 py-2 rounded-[10px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
          >
            <option value="all">{bi('All Severities', 'সব গুরুত্ব')}</option>
            <option value="critical">{bi('Critical', 'জরুরি')}</option>
            <option value="warning">{bi('Warning', 'সতর্কতা')}</option>
            <option value="info">{bi('Info', 'তথ্য')}</option>
          </select>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'all' | SmartStockAlertType)}
            aria-label={bi('Filter alert type', 'সতর্কতার ধরন ফিল্টার')}
            className="px-3 py-2 rounded-[10px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
          >
            <option value="all">{bi('All 8 Alert Types', 'সব ৮ ধরনের সতর্কতা')}</option>
            {(Object.keys(ALERT_TYPE_LABELS) as SmartStockAlertType[]).map((key) => (
              <option key={key} value={key}>
                {bi(ALERT_TYPE_LABELS[key].en, ALERT_TYPE_LABELS[key].bn)}
              </option>
            ))}
          </select>
        </div>
      </section>

      <section className="ptv-card overflow-hidden">
        {filtered.length === 0 ? (
          <EmptyState
            title={bi('No alerts match this view', 'এই ফিল্টারে কোনো সতর্কতা নেই')}
            description={bi(
              'Switch the state filter to view read or resolved alerts.',
              'পঠিত বা সমাধানকৃত সতর্কতা দেখতে ফিল্টার পরিবর্তন করুন।'
            )}
          />
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-[#243B70]">
            {filtered.map((alert) => {
              const typeMeta = ALERT_TYPE_LABELS[alert.type];
              const isBusy = busyKey === alert.dedupeKey;
              return (
                <div
                  key={alert.dedupeKey}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs hover:bg-slate-50/70 dark:hover:bg-[#172855]/40 transition-colors"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                      <span className={SEVERITY_CLASS[alert.severity]}>
                        {alert.severity === 'critical'
                          ? bi('CRITICAL', 'জরুরি')
                          : alert.severity === 'warning'
                          ? bi('WARNING', 'সতর্কতা')
                          : bi('INFO', 'তথ্য')}
                      </span>
                      <span className="text-slate-300 dark:text-[#2F4A87]">·</span>
                      <span className="font-semibold text-[#334155] dark:text-slate-200">
                        {bi(typeMeta.en, typeMeta.bn)}
                      </span>
                      <span className="text-slate-300 dark:text-[#2F4A87]">·</span>
                      <span className="text-[#64748B] dark:text-slate-400">{alert.branchName}</span>
                      {alert.sku && (
                        <>
                          <span className="text-slate-300 dark:text-[#2F4A87]">·</span>
                          <span className="font-mono-num text-[#64748B] dark:text-slate-400">{alert.sku}</span>
                        </>
                      )}
                    </div>
                    <div className="font-bold text-[#0F172A] dark:text-white">
                      {bi(alert.title, alert.titleBn)}
                    </div>
                    <p className="text-[11.5px] text-[#475569] dark:text-slate-300">
                      {bi(alert.message, alert.messageBn)}
                    </p>
                  </div>

                  {canManageStock && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {alert.status === 'open' && (
                        <ActionButton
                          variant="outline"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => handleUpdate(alert, 'read')}
                          icon={<Eye className="w-3.5 h-3.5" />}
                        >
                          {bi('Mark Read', 'পঠিত')}
                        </ActionButton>
                      )}
                      {alert.status !== 'resolved' ? (
                        <ActionButton
                          variant="secondary"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => handleUpdate(alert, 'resolved')}
                          icon={<CheckCircle2 className="w-3.5 h-3.5" />}
                        >
                          {bi('Resolve', 'সমাধান')}
                        </ActionButton>
                      ) : (
                        <ActionButton
                          variant="ghost"
                          size="sm"
                          disabled={isBusy}
                          onClick={() => handleUpdate(alert, 'open')}
                          icon={<RotateCcw className="w-3.5 h-3.5" />}
                        >
                          {bi('Reopen', 'পুনরায় খুলুন')}
                        </ActionButton>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
