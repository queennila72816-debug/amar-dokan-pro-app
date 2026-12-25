import React, { useMemo, useState } from 'react';
import {
  SkuIntelligenceItem,
  SmartStockDashboardSummary,
  StockAgingBucketKey,
  StockMovementClass,
} from '../../../types/stockIntelligence';
import { useTranslation } from '../../../i18n';
import { ProductThumbnail } from '../../common/ProductThumbnail';
import { EmptyState } from '../../ui';
import { Search } from 'lucide-react';

interface MovementAgingTabProps {
  items: SkuIntelligenceItem[];
  summary: SmartStockDashboardSummary;
  inactivityDays: number;
  onInactivityDaysChange: (days: number) => void;
  movementFilter: 'all' | StockMovementClass;
  onMovementFilterChange: (cls: 'all' | StockMovementClass) => void;
}

const AGING_META: { key: StockAgingBucketKey; en: string; bn: string; bar: string }[] = [
  { key: '0-30', en: '0–30 days', bn: '০–৩০ দিন', bar: 'bg-emerald-500' },
  { key: '31-60', en: '31–60 days', bn: '৩১–৬০ দিন', bar: 'bg-teal-500' },
  { key: '61-90', en: '61–90 days', bn: '৬১–৯০ দিন', bar: 'bg-blue-500' },
  { key: '91-120', en: '91–120 days', bn: '৯১–১২০ দিন', bar: 'bg-amber-500' },
  { key: 'above-120', en: 'Above 120 days', bn: '১২০ দিনের বেশি', bar: 'bg-rose-500' },
  { key: 'unknown', en: 'Unknown', bn: 'অজানা', bar: 'bg-slate-400' },
];

export const MovementAgingTab: React.FC<MovementAgingTabProps> = ({
  items,
  summary,
  inactivityDays,
  onInactivityDaysChange,
  movementFilter,
  onMovementFilterChange,
}) => {
  const { bi, formatMoney, formatNum, formatDate } = useTranslation();
  const [subView, setSubView] = useState<'movement' | 'aging'>('movement');
  const [searchQuery, setSearchQuery] = useState('');
  const [bucketFilter, setBucketFilter] = useState<'all' | StockAgingBucketKey>('all');

  const movementLabel = (cls: StockMovementClass) => {
    switch (cls) {
      case 'fast': return bi('Fast Moving', 'দ্রুত বিক্রি');
      case 'slow': return bi('Slow Moving', 'ধীর বিক্রি');
      case 'dead': return bi('Dead Stock', 'ডেড স্টক');
      case 'new_insufficient_history': return bi('New / Insufficient History', 'নতুন / অপর্যাপ্ত ইতিহাস');
    }
  };

  const movementTextClass = (cls: StockMovementClass) => {
    switch (cls) {
      case 'fast': return 'text-emerald-700 dark:text-emerald-400 font-bold';
      case 'slow': return 'text-amber-700 dark:text-amber-400 font-bold';
      case 'dead': return 'text-rose-700 dark:text-rose-400 font-bold';
      default: return 'text-cyan-700 dark:text-[#22D3EE] font-semibold';
    }
  };

  const actionLabel = (action: SkuIntelligenceItem['movementSuggestedAction']) => {
    switch (action) {
      case 'reorder_now': return bi('Reorder soon', 'শীঘ্রই রিঅর্ডার');
      case 'promote_or_bundle': return bi('Promote or bundle', 'প্রমোশন বা বান্ডেল');
      case 'markdown_or_liquidate': return bi('Discount / clear out', 'ছাড় দিয়ে বিক্রি করুন');
      case 'transfer_out': return bi('Transfer surplus', 'অতিরিক্ত স্টক স্থানান্তর');
      case 'monitor_new': return bi('Monitor initial sales', 'প্রাথমিক বিক্রি পর্যবেক্ষণ');
      default: return bi('Maintain stock', 'মজুদ বজায় রাখুন');
    }
  };

  const filteredMovement = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items
      .filter((it) => {
        if (movementFilter !== 'all' && it.movementClass !== movementFilter) return false;
        if (!q) return true;
        return (
          it.productName.toLowerCase().includes(q) ||
          it.sku.toLowerCase().includes(q) ||
          it.barcode.toLowerCase().includes(q) ||
          (it.variantDetails && it.variantDetails.toLowerCase().includes(q))
        );
      })
      .sort((a, b) => b.stockInvestmentValue - a.stockInvestmentValue);
  }, [items, movementFilter, searchQuery]);

  const filteredAging = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items
      .filter((it) => {
        if (it.currentStock <= 0) return false;
        if (bucketFilter !== 'all' && it.aging.bucketUnits[bucketFilter] <= 0) return false;
        if (!q) return true;
        return (
          it.productName.toLowerCase().includes(q) ||
          it.sku.toLowerCase().includes(q) ||
          it.barcode.toLowerCase().includes(q) ||
          it.branchName.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => b.stockInvestmentValue - a.stockInvestmentValue);
  }, [items, bucketFilter, searchQuery]);

  const totalAgingUnits = Math.max(
    1,
    Object.values(summary.agingUnitsByBucket).reduce((s, v) => s + v, 0)
  );

  return (
    <div className="space-y-4">
      <section className="ptv-card p-4 space-y-3">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 p-1 rounded-[10px] bg-slate-100 dark:bg-[#0D1736] w-fit">
            <button
              type="button"
              onClick={() => setSubView('movement')}
              className={`px-3 py-1.5 rounded-[8px] text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                subView === 'movement'
                  ? 'bg-white dark:bg-[#1D4ED8] text-[#0F172A] dark:text-white shadow-xs'
                  : 'text-[#475569] dark:text-slate-300'
              }`}
            >
              {bi('Fast / Slow / Dead', 'দ্রুত / ধীর / ডেড')}
            </button>
            <button
              type="button"
              onClick={() => setSubView('aging')}
              className={`px-3 py-1.5 rounded-[8px] text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                subView === 'aging'
                  ? 'bg-white dark:bg-[#1D4ED8] text-[#0F172A] dark:text-white shadow-xs'
                  : 'text-[#475569] dark:text-slate-300'
              }`}
            >
              {bi('Stock Aging', 'স্টক এজিং')}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="relative flex-1 sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={bi('Search product, SKU, barcode...', 'পণ্য, SKU বা বারকোড খুঁজুন...')}
                className="w-full pl-8 pr-3 py-1.5 rounded-[8px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
              />
            </div>

            {subView === 'movement' ? (
              <>
                <select
                  value={inactivityDays}
                  onChange={(e) => onInactivityDaysChange(Number(e.target.value))}
                  aria-label={bi('Inactivity period', 'নিষ্ক্রিয়তা সময়কাল')}
                  className="px-2.5 py-1.5 rounded-[8px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
                >
                  {[30, 60, 90, 120, 180].map((d) => (
                    <option key={d} value={d}>
                      {bi(`Inactive: ${d} days`, `নিষ্ক্রিয়: ${formatNum(d)} দিন`)}
                    </option>
                  ))}
                </select>

                <select
                  value={movementFilter}
                  onChange={(e) => onMovementFilterChange(e.target.value as 'all' | StockMovementClass)}
                  aria-label={bi('Movement filter', 'গতির ফিল্টার')}
                  className="px-2.5 py-1.5 rounded-[8px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
                >
                  <option value="all">{bi('All Classes', 'সব শ্রেণি')}</option>
                  <option value="fast">{bi('Fast Moving', 'দ্রুত বিক্রি')}</option>
                  <option value="slow">{bi('Slow Moving', 'ধীর বিক্রি')}</option>
                  <option value="dead">{bi('Dead Stock', 'ডেড স্টক')}</option>
                  <option value="new_insufficient_history">{bi('New / Insufficient History', 'নতুন / অপর্যাপ্ত ইতিহাস')}</option>
                </select>
              </>
            ) : (
              <select
                value={bucketFilter}
                onChange={(e) => setBucketFilter(e.target.value as 'all' | StockAgingBucketKey)}
                aria-label={bi('Aging bucket', 'এজিং গ্রুপ')}
                className="px-2.5 py-1.5 rounded-[8px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
              >
                <option value="all">{bi('All Age Groups', 'সব বয়স গ্রুপ')}</option>
                {AGING_META.map((b) => (
                  <option key={b.key} value={b.key}>
                    {bi(b.en, b.bn)}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {subView === 'aging' && (
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-2.5 pt-2 border-t border-slate-100 dark:border-[#243B70]">
            {AGING_META.map((b) => {
              const units = summary.agingUnitsByBucket[b.key];
              const cost = summary.agingCostByBucket[b.key];
              const pct = Math.round((units / totalAgingUnits) * 100);
              return (
                <button
                  key={b.key}
                  type="button"
                  onClick={() => setBucketFilter(bucketFilter === b.key ? 'all' : b.key)}
                  className={`p-2.5 rounded-[10px] border text-left transition-colors cursor-pointer ${
                    bucketFilter === b.key
                      ? 'border-[#1D4ED8] bg-[#EFF6FF] dark:bg-[#172855]'
                      : 'border-[#DCE6F5] dark:border-[#243B70] bg-slate-50/50 dark:bg-[#0D1736]/60'
                  }`}
                >
                  <div className="text-[11px] font-semibold text-[#475569] dark:text-slate-300">
                    {bi(b.en, b.bn)}
                  </div>
                  <div className="text-sm font-extrabold font-mono-num text-[#0F172A] dark:text-white mt-0.5">
                    {formatNum(units)} <span className="text-[10px] font-normal text-[#64748B] dark:text-slate-400">({formatNum(pct)}%)</span>
                  </div>
                  <div className="text-[11px] font-mono-num text-[#64748B] dark:text-slate-400">{formatMoney(cost)}</div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {subView === 'movement' ? (
        <section className="ptv-card overflow-hidden">
          {filteredMovement.length === 0 ? (
            <EmptyState
              title={bi('No SKUs match this movement filter', 'কোনো SKU পাওয়া যায়নি')}
              description={bi('Try changing the inactivity period or movement filter.', 'নিষ্ক্রিয়তা সময়কাল বা ফিল্টার পরিবর্তন করে দেখুন।')}
            />
          ) : (
            <>
              <div className="md:hidden divide-y divide-slate-100 dark:divide-[#243B70]">
                {filteredMovement.map((it) => (
                  <div key={`mv-m-${it.key}`} className="p-3.5 space-y-2 text-xs">
                    <div className="flex items-start gap-2.5">
                      <ProductThumbnail src={it.productImage} alt={it.productName} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-[#0F172A] dark:text-white truncate">{it.productName}</div>
                        <div className="text-[11px] text-[#64748B] dark:text-slate-400 truncate">
                          {it.sku}
                          {it.variantDetails ? ` · ${it.variantDetails}` : ''}
                          {` · ${it.category}`}
                        </div>
                        <div className={`text-[11px] mt-0.5 ${movementTextClass(it.movementClass)}`}>
                          {movementLabel(it.movementClass)}
                        </div>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-[11px] pt-1 border-t border-slate-100 dark:border-[#1E315F]">
                      <div>
                        <span className="text-[#64748B] dark:text-slate-400 block">{bi('Stock', 'স্টক')}</span>
                        <span className="font-mono-num font-bold text-[#0F172A] dark:text-white">{formatNum(it.currentStock)}</span>
                      </div>
                      <div>
                        <span className="text-[#64748B] dark:text-slate-400 block">{bi('Last Sold', 'শেষ বিক্রয়')}</span>
                        <span className="text-[#334155] dark:text-slate-200">
                          {it.daysSinceLastSale !== null ? `${formatNum(it.daysSinceLastSale)} ${bi('d ago', 'দিন আগে')}` : bi('Never', 'কখনো না')}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-[#64748B] dark:text-slate-400 block">{bi('Investment', 'বিনিয়োগ')}</span>
                        <span className="font-mono-num font-bold text-[#0F172A] dark:text-white">{formatMoney(it.stockInvestmentValue)}</span>
                      </div>
                    </div>
                    <div className="text-[11px] text-[#475569] dark:text-slate-300">
                      {bi('Action', 'করণীয়')}: <strong>{actionLabel(it.movementSuggestedAction)}</strong>
                    </div>
                  </div>
                ))}
              </div>

              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50 dark:bg-[#0D1736] border-b border-[#DCE6F5] dark:border-[#243B70] text-[#475569] dark:text-slate-300 font-semibold">
                    <tr>
                      <th className="py-2.5 px-3">{bi('Product / Variant', 'পণ্য / ভ্যারিয়েন্ট')}</th>
                      <th className="py-2.5 px-3">{bi('Category', 'ক্যাটাগরি')}</th>
                      <th className="py-2.5 px-3">{bi('Class', 'শ্রেণি')}</th>
                      <th className="py-2.5 px-3 text-right">{bi('Stock', 'স্টক')}</th>
                      <th className="py-2.5 px-3">{bi('Last Sold', 'শেষ বিক্রয়')}</th>
                      <th className="py-2.5 px-3 text-right">{bi('Days Inactive', 'নিষ্ক্রিয় দিন')}</th>
                      <th className="py-2.5 px-3 text-right">{bi('Investment', 'বিনিয়োগ')}</th>
                      <th className="py-2.5 px-3">{bi('Suggested Action', 'প্রস্তাবিত করণীয়')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#1E315F]">
                    {filteredMovement.map((it) => (
                      <tr key={it.key} className="hover:bg-slate-50/80 dark:hover:bg-[#172855]/50">
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <ProductThumbnail src={it.productImage} alt={it.productName} size="xs" />
                            <div className="min-w-0">
                              <div className="font-semibold text-[#0F172A] dark:text-white truncate max-w-[220px]">{it.productName}</div>
                              <div className="text-[11px] text-[#64748B] dark:text-slate-400">
                                {it.sku}
                                {it.variantDetails ? ` · ${it.variantDetails}` : ''}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-[#475569] dark:text-slate-300">{it.category}</td>
                        <td className={`py-2.5 px-3 text-[11px] ${movementTextClass(it.movementClass)}`}>
                          {movementLabel(it.movementClass)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num font-bold text-[#0F172A] dark:text-white">
                          {formatNum(it.currentStock)}
                        </td>
                        <td className="py-2.5 px-3 text-[#475569] dark:text-slate-300">
                          {it.lastSoldDate ? formatDate(it.lastSoldDate) : bi('No sales yet', 'কোনো বিক্রয় নেই')}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num text-[#334155] dark:text-slate-200">
                          {it.daysSinceLastSale !== null ? formatNum(it.daysSinceLastSale) : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num font-bold text-[#0F172A] dark:text-white">
                          {formatMoney(it.stockInvestmentValue)}
                        </td>
                        <td className="py-2.5 px-3 text-[#334155] dark:text-slate-200">
                          {actionLabel(it.movementSuggestedAction)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </section>
      ) : (
        <section className="ptv-card overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 dark:border-[#243B70] text-[11px] text-[#64748B] dark:text-slate-400">
            {bi(
              'Ages are derived strictly from real purchase receipts and inbound stock movements. Products without recorded receipt dates appear honestly under "Unknown".',
              'স্টকের বয়স শুধুমাত্র প্রকৃত ক্রয় রসিদ ও ইনবাউন্ড মুভমেন্ট থেকে হিসাব করা হয়। রসিদের তারিখ না থাকলে স্পষ্টভাবে "অজানা" দেখানো হয়।'
            )}
          </div>
          {filteredAging.length === 0 ? (
            <EmptyState
              title={bi('No stocked items in this age group', 'এই বয়স গ্রুপে কোনো স্টক নেই')}
              description={bi('Select another age group or clear the search input.', 'অন্য বয়স গ্রুপ নির্বাচন করুন বা অনুসন্ধান মুছুন।')}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[780px] text-left text-xs border-collapse">
                <thead className="bg-slate-50 dark:bg-[#0D1736] border-b border-[#DCE6F5] dark:border-[#243B70] text-[#475569] dark:text-slate-300 font-semibold">
                  <tr>
                    <th className="py-2.5 px-3">{bi('Product / Branch', 'পণ্য / শাখা')}</th>
                    <th className="py-2.5 px-3 text-right">{bi('0–30d', '০–৩০')}</th>
                    <th className="py-2.5 px-3 text-right">{bi('31–60d', '৩১–৬০')}</th>
                    <th className="py-2.5 px-3 text-right">{bi('61–90d', '৬১–৯০')}</th>
                    <th className="py-2.5 px-3 text-right">{bi('91–120d', '৯১–১২০')}</th>
                    <th className="py-2.5 px-3 text-right">{bi('>120d', '>১২০')}</th>
                    <th className="py-2.5 px-3 text-right">{bi('Unknown', 'অজানা')}</th>
                    <th className="py-2.5 px-3 text-right">{bi('Total Cost', 'মোট মূল্য')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#1E315F]">
                  {filteredAging.map((it) => (
                    <tr key={`ag-${it.key}`} className="hover:bg-slate-50/80 dark:hover:bg-[#172855]/50">
                      <td className="py-2.5 px-3">
                        <div className="font-semibold text-[#0F172A] dark:text-white">{it.productName}</div>
                        <div className="text-[11px] text-[#64748B] dark:text-slate-400">
                          {it.sku}
                          {it.variantDetails ? ` · ${it.variantDetails}` : ''}
                          {` · ${it.branchName}`}
                        </div>
                      </td>
                      {AGING_META.map((b) => {
                        const units = it.aging.bucketUnits[b.key];
                        return (
                          <td key={b.key} className="py-2.5 px-3 text-right font-mono-num text-[#334155] dark:text-slate-200">
                            {units > 0 ? formatNum(units) : '—'}
                          </td>
                        );
                      })}
                      <td className="py-2.5 px-3 text-right font-mono-num font-bold text-[#0F172A] dark:text-white">
                        {formatMoney(it.stockInvestmentValue)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
};
