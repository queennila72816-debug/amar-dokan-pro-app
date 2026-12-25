import React from 'react';
import {
  SmartStockDashboardSummary,
  StockAgingBucketKey,
  StockIntelligenceTab,
} from '../../../types/stockIntelligence';
import { useTranslation } from '../../../i18n';
import { KpiCard } from '../../ui';
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  Boxes,
  DollarSign,
  Flame,
  Gauge,
  PackageX,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';

interface StockOverviewTabProps {
  summary: SmartStockDashboardSummary;
  onNavigateTab: (tab: StockIntelligenceTab) => void;
  onQuickStatusFilter: (status: 'all' | 'out_of_stock' | 'critical' | 'low' | 'healthy' | 'overstocked') => void;
  onQuickMovementFilter: (cls: 'all' | 'fast' | 'slow' | 'dead' | 'new_insufficient_history') => void;
}

const AGING_LABELS: { key: StockAgingBucketKey; en: string; bn: string; barClass: string }[] = [
  { key: '0-30', en: '0–30 days', bn: '০–৩০ দিন', barClass: 'bg-emerald-500' },
  { key: '31-60', en: '31–60 days', bn: '৩১–৬০ দিন', barClass: 'bg-teal-500' },
  { key: '61-90', en: '61–90 days', bn: '৬১–৯০ দিন', barClass: 'bg-blue-500' },
  { key: '91-120', en: '91–120 days', bn: '৯১–১২০ দিন', barClass: 'bg-amber-500' },
  { key: 'above-120', en: 'Above 120 days', bn: '১২০ দিনের বেশি', barClass: 'bg-rose-500' },
  { key: 'unknown', en: 'Unknown (no receipt history)', bn: 'অজানা (রসিদ তথ্য নেই)', barClass: 'bg-slate-400' },
];

export const StockOverviewTab: React.FC<StockOverviewTabProps> = ({
  summary,
  onNavigateTab,
  onQuickStatusFilter,
  onQuickMovementFilter,
}) => {
  const { bi, formatMoney, formatNum } = useTranslation();

  const totalSkus = Math.max(1, summary.totalSkuCount);
  const totalAgingUnits = Math.max(
    1,
    Object.values(summary.agingUnitsByBucket).reduce((s, n) => s + n, 0)
  );

  const healthRows = [
    {
      id: 'out_of_stock' as const,
      label: bi('Out of Stock', 'স্টক শেষ'),
      count: summary.outOfStockCount,
      color: 'bg-rose-500',
      textColor: 'text-rose-700 dark:text-rose-400',
    },
    {
      id: 'critical' as const,
      label: bi('Critical Stock', 'জরুরি স্টক'),
      count: summary.criticalStockCount,
      color: 'bg-amber-500',
      textColor: 'text-amber-700 dark:text-amber-400',
    },
    {
      id: 'low' as const,
      label: bi('Low Stock', 'কম স্টক'),
      count: summary.lowStockCount,
      color: 'bg-[#FF9D32]',
      textColor: 'text-orange-700 dark:text-[#FF9D32]',
    },
    {
      id: 'healthy' as const,
      label: bi('Healthy Stock', 'স্বাভাবিক স্টক'),
      count: summary.healthyStockCount,
      color: 'bg-emerald-500',
      textColor: 'text-emerald-700 dark:text-emerald-400',
    },
    {
      id: 'overstocked' as const,
      label: bi('Overstocked', 'অতিরিক্ত স্টক'),
      count: summary.overstockedCount,
      color: 'bg-[#1D4ED8]',
      textColor: 'text-[#1D4ED8] dark:text-[#60A5FA]',
    },
  ];

  const movementRows = [
    {
      id: 'fast' as const,
      label: bi('Fast Moving', 'দ্রুত বিক্রি'),
      count: summary.fastMovingCount,
      color: 'bg-emerald-500',
      textColor: 'text-emerald-700 dark:text-emerald-400',
    },
    {
      id: 'slow' as const,
      label: bi('Slow Moving', 'ধীর বিক্রি'),
      count: summary.slowMovingCount,
      color: 'bg-amber-500',
      textColor: 'text-amber-700 dark:text-amber-400',
    },
    {
      id: 'dead' as const,
      label: bi('Dead / Non-Moving', 'নিষ্ক্রিয় / ডেড স্টক'),
      count: summary.deadStockCount,
      color: 'bg-rose-500',
      textColor: 'text-rose-700 dark:text-rose-400',
    },
    {
      id: 'new_insufficient_history' as const,
      label: bi('New / Insufficient History', 'নতুন / অপর্যাপ্ত ইতিহাস'),
      count: summary.newInsufficientHistoryCount,
      color: 'bg-[#06B6D4]',
      textColor: 'text-cyan-700 dark:text-[#22D3EE]',
    },
  ];

  const grossMarginPct =
    summary.currentRetailStockValue > 0
      ? Math.round((summary.potentialGrossProfit / summary.currentRetailStockValue) * 1000) / 10
      : 0;

  return (
    <div className="space-y-4">
      {/* Row 1: Financial Valuation KPIs */}
      <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        <KpiCard
          tone="navy"
          label={bi('Total Stock Units', 'মোট স্টক ইউনিট')}
          value={formatNum(summary.totalStockUnits)}
          subtext={`${formatNum(summary.totalSkuCount)} ${bi('SKUs & variants', 'টি SKU ও ভ্যারিয়েন্ট')}`}
          icon={<Boxes className="w-4 h-4" />}
        />
        <KpiCard
          tone="primary"
          label={bi('Total Stock Investment', 'মোট স্টক বিনিয়োগ')}
          value={formatMoney(summary.totalStockInvestment)}
          subtext={bi('At purchase / landed cost', 'ক্রয় / ল্যান্ডেড মূল্যে')}
          icon={<DollarSign className="w-4 h-4" />}
        />
        <KpiCard
          tone="success"
          label={bi('Current Retail Stock Value', 'বর্তমান খুচরা স্টক মূল্য')}
          value={formatMoney(summary.currentRetailStockValue)}
          subtext={bi('Expected turnover value', 'সম্ভাব্য বিক্রয় মূল্য')}
          icon={<TrendingUp className="w-4 h-4" />}
        />
        <KpiCard
          tone="cyan"
          label={bi('Potential Gross Profit', 'সম্ভাব্য মোট মুনাফা')}
          value={formatMoney(summary.potentialGrossProfit)}
          subtext={`${formatNum(grossMarginPct)}% ${bi('margin on retail', 'খুচরা মূল্যে মার্জিন')}`}
          icon={<Gauge className="w-4 h-4" />}
        />
      </div>

      {/* Row 2: Stock Risk & Movement KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-7 gap-3">
        <KpiCard
          tone="danger"
          label={bi('Out of Stock', 'স্টক শেষ')}
          value={formatNum(summary.outOfStockCount)}
          icon={<PackageX className="w-4 h-4" />}
          onClick={() => {
            onQuickStatusFilter('out_of_stock');
            onNavigateTab('reorder');
          }}
        />
        <KpiCard
          tone="danger"
          label={bi('Critical Stock', 'জরুরি স্টক')}
          value={formatNum(summary.criticalStockCount)}
          icon={<AlertTriangle className="w-4 h-4" />}
          onClick={() => {
            onQuickStatusFilter('critical');
            onNavigateTab('reorder');
          }}
        />
        <KpiCard
          tone="warning"
          label={bi('Low Stock', 'কম স্টক')}
          value={formatNum(summary.lowStockCount)}
          icon={<TrendingDown className="w-4 h-4" />}
          onClick={() => {
            onQuickStatusFilter('low');
            onNavigateTab('reorder');
          }}
        />
        <KpiCard
          tone="primary"
          label={bi('Overstocked', 'অতিরিক্ত স্টক')}
          value={formatNum(summary.overstockedCount)}
          icon={<Boxes className="w-4 h-4" />}
          onClick={() => {
            onQuickStatusFilter('overstocked');
            onNavigateTab('reorder');
          }}
        />
        <KpiCard
          tone="success"
          label={bi('Fast Moving', 'দ্রুত বিক্রি')}
          value={formatNum(summary.fastMovingCount)}
          icon={<Flame className="w-4 h-4" />}
          onClick={() => {
            onQuickMovementFilter('fast');
            onNavigateTab('movement_aging');
          }}
        />
        <KpiCard
          tone="warning"
          label={bi('Slow Moving', 'ধীর বিক্রি')}
          value={formatNum(summary.slowMovingCount)}
          subtext={formatMoney(summary.slowMovingCapital)}
          icon={<TrendingDown className="w-4 h-4" />}
          onClick={() => {
            onQuickMovementFilter('slow');
            onNavigateTab('movement_aging');
          }}
        />
        <KpiCard
          tone="danger"
          label={bi('Dead Stock', 'ডেড স্টক')}
          value={formatNum(summary.deadStockCount)}
          subtext={formatMoney(summary.deadStockCapital)}
          icon={<Archive className="w-4 h-4" />}
          onClick={() => {
            onQuickMovementFilter('dead');
            onNavigateTab('movement_aging');
          }}
        />
      </div>

      {/* Breakdowns: Stock Health & Movement Velocity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="ptv-card p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                {bi('Stock Health Distribution', 'স্টক অবস্থার বণ্টন')}
              </h2>
              <p className="text-xs text-[#64748B] dark:text-slate-400">
                {bi('Click any row to inspect SKUs in the Reorder Center.', 'রিঅর্ডার সেন্টারে দেখতে যেকোনো সারিতে ক্লিক করুন।')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('reorder')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] dark:text-[#22D3EE] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>{bi('Reorder Center', 'রিঅর্ডার সেন্টার')}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="space-y-3">
            {healthRows.map((row) => {
              const pct = Math.round((row.count / totalSkus) * 100);
              return (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => {
                    onQuickStatusFilter(row.id);
                    onNavigateTab('reorder');
                  }}
                  className="w-full text-left space-y-1 group cursor-pointer"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#334155] dark:text-slate-200 group-hover:text-[#1D4ED8] dark:group-hover:text-[#22D3EE] transition-colors">
                      {row.label}
                    </span>
                    <span className={`font-mono-num font-bold ${row.textColor}`}>
                      {formatNum(row.count)} ({formatNum(pct)}%)
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-[#0D1736] overflow-hidden">
                    <div
                      className={`h-full rounded-full ${row.color} transition-all`}
                      style={{ width: `${Math.min(100, pct)}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        <section className="ptv-card p-4 sm:p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                {bi('Sales Velocity Classification', 'বিক্রয়ের গতির শ্রেণিবিন্যাস')}
              </h2>
              <p className="text-xs text-[#64748B] dark:text-slate-400">
                {bi(
                  'New products without sales history are never marked as dead stock.',
                  'বিক্রয় ইতিহাসহীন নতুন পণ্যকে কখনোই ডেড স্টক ধরা হয় না।'
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('movement_aging')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] dark:text-[#22D3EE] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>{bi('View Details', 'বিস্তারিত দেখুন')}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="space-y-3">
            {movementRows.map((row) => {
              const pct = Math.round((row.count / totalSkus) * 100);
              return (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => {
                    onQuickMovementFilter(row.id);
                    onNavigateTab('movement_aging');
                  }}
                  className="w-full text-left space-y-1 group cursor-pointer"
                >
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-[#334155] dark:text-slate-200 group-hover:text-[#1D4ED8] dark:group-hover:text-[#22D3EE] transition-colors">
                      {row.label}
                    </span>
                    <span className={`font-mono-num font-bold ${row.textColor}`}>
                      {formatNum(row.count)} ({formatNum(pct)}%)
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-[#0D1736] overflow-hidden">
                    <div
                      className={`h-full rounded-full ${row.color} transition-all`}
                      style={{ width: `${Math.min(100, pct)}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      </div>

      {/* Capital Tied Up + Stock Aging Snapshot */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <section className="ptv-card p-4 sm:p-5 space-y-3">
          <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
            {bi('Capital Tied Up in Stock', 'মজুদে আটকে থাকা মূলধন')}
          </h2>
          <div className="divide-y divide-slate-100 dark:divide-[#243B70] text-xs">
            <div className="py-2.5 flex items-center justify-between">
              <span className="text-[#475569] dark:text-slate-300">{bi('Slow-moving capital', 'ধীর বিক্রির মূলধন')}</span>
              <span className="font-mono-num font-bold text-amber-700 dark:text-amber-400">
                {formatMoney(summary.slowMovingCapital)}
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between">
              <span className="text-[#475569] dark:text-slate-300">{bi('Dead stock capital', 'ডেড স্টকের মূলধন')}</span>
              <span className="font-mono-num font-bold text-rose-700 dark:text-rose-400">
                {formatMoney(summary.deadStockCapital)}
              </span>
            </div>
            <div className="py-2.5 flex items-center justify-between">
              <span className="text-[#475569] dark:text-slate-300">{bi('Est. reorder budget', 'আনুমানিক রিঅর্ডার বাজেট')}</span>
              <span className="font-mono-num font-bold text-[#1D4ED8] dark:text-[#60A5FA]">
                {formatMoney(summary.totalEstimatedReorderCost)}
              </span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('abc')}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] dark:text-[#22D3EE] hover:underline cursor-pointer"
          >
            <span>{bi('Open ABC & Capital Analysis', 'ABC ও মূলধন বিশ্লেষণ খুলুন')}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </section>

        <section className="ptv-card p-4 sm:p-5 lg:col-span-2 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
                {bi('Stock Aging Snapshot', 'স্টক এজিং সারাংশ')}
              </h2>
              <p className="text-xs text-[#64748B] dark:text-slate-400">
                {bi(
                  'Calculated from real purchase receipts and inbound movements only.',
                  'শুধুমাত্র প্রকৃত ক্রয় রসিদ ও ইনবাউন্ড মুভমেন্ট থেকে হিসাবকৃত।'
                )}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('movement_aging')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#1D4ED8] dark:text-[#22D3EE] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>{bi('Full Aging Report', 'পূর্ণাঙ্গ এজিং রিপোর্ট')}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {AGING_LABELS.map((b) => {
              const units = summary.agingUnitsByBucket[b.key];
              const cost = summary.agingCostByBucket[b.key];
              const pct = Math.round((units / totalAgingUnits) * 100);
              return (
                <div key={b.key} className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-[#475569] dark:text-slate-300">
                    <span className="truncate">{bi(b.en, b.bn)}</span>
                    <span className="font-mono-num shrink-0">{formatNum(pct)}%</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-[#0D1736] overflow-hidden">
                    <div className={`h-full rounded-full ${b.barClass}`} style={{ width: `${Math.min(100, pct)}%` }} />
                  </div>
                  <div className="text-[11px] font-mono-num text-[#64748B] dark:text-slate-400">
                    {formatNum(units)} {bi('pcs', 'পিস')} · {formatMoney(cost)}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
};
