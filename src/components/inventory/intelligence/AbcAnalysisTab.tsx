import React, { useMemo } from 'react';
import {
  AbcSortMetric,
  SkuIntelligenceItem,
  SmartStockDashboardSummary,
} from '../../../types/stockIntelligence';
import { useTranslation } from '../../../i18n';
import { ProductThumbnail } from '../../common/ProductThumbnail';
import { KpiCard } from '../../ui';

interface AbcAnalysisTabProps {
  items: SkuIntelligenceItem[];
  summary: SmartStockDashboardSummary;
  abcSortMetric: AbcSortMetric;
  onAbcSortMetricChange: (metric: AbcSortMetric) => void;
}

export const AbcAnalysisTab: React.FC<AbcAnalysisTabProps> = ({
  items,
  summary,
  abcSortMetric,
  onAbcSortMetricChange,
}) => {
  const { bi, formatMoney, formatNum } = useTranslation();

  const grouped = useMemo(() => {
    const a = items.filter((i) => i.abcClass === 'A');
    const b = items.filter((i) => i.abcClass === 'B');
    const c = items.filter((i) => i.abcClass === 'C');
    return {
      A: { count: a.length, investment: a.reduce((s, x) => s + x.stockInvestmentValue, 0) },
      B: { count: b.length, investment: b.reduce((s, x) => s + x.stockInvestmentValue, 0) },
      C: { count: c.length, investment: c.reduce((s, x) => s + x.stockInvestmentValue, 0) },
    };
  }, [items]);

  const sorted = useMemo(() => {
    return [...items].sort((a, b) => {
      switch (abcSortMetric) {
        case 'sales_contribution':
          return b.salesRevenue - a.salesRevenue;
        case 'gross_profit':
          return b.salesGrossProfit - a.salesGrossProfit;
        case 'turnover':
          return (b.inventoryTurnover ?? -1) - (a.inventoryTurnover ?? -1);
        case 'stock_investment':
        default:
          return b.stockInvestmentValue - a.stockInvestmentValue;
      }
    });
  }, [items, abcSortMetric]);

  const metricLabel = (m: AbcSortMetric) => {
    switch (m) {
      case 'sales_contribution': return bi('Sales Contribution', 'বিক্রয় অবদান');
      case 'gross_profit': return bi('Gross Profit Contribution', 'গ্রস প্রফিট অবদান');
      case 'turnover': return bi('Inventory Turnover', 'ইনভেন্টরি টার্নওভার');
      default: return bi('Stock Investment', 'স্টক বিনিয়োগ');
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <KpiCard
          tone="success"
          label={bi('Category A (High Value)', 'A ক্যাটাগরি (উচ্চ গুরুত্ব)')}
          value={`${formatNum(grouped.A.count)} SKUs`}
          subtext={formatMoney(grouped.A.investment)}
        />
        <KpiCard
          tone="primary"
          label={bi('Category B (Medium)', 'B ক্যাটাগরি (মাঝারি)')}
          value={`${formatNum(grouped.B.count)} SKUs`}
          subtext={formatMoney(grouped.B.investment)}
        />
        <KpiCard
          tone="navy"
          label={bi('Category C (Lower)', 'C ক্যাটাগরি (কম গুরুত্ব)')}
          value={`${formatNum(grouped.C.count)} SKUs`}
          subtext={formatMoney(grouped.C.investment)}
        />
        <KpiCard
          tone="warning"
          label={bi('Slow-Moving Capital', 'ধীর বিক্রির মূলধন')}
          value={formatMoney(summary.slowMovingCapital)}
          subtext={`${formatNum(summary.slowMovingCount)} SKUs`}
        />
        <KpiCard
          tone="danger"
          label={bi('Dead Stock Capital', 'ডেড স্টকের মূলধন')}
          value={formatMoney(summary.deadStockCapital)}
          subtext={`${formatNum(summary.deadStockCount)} SKUs`}
        />
      </div>

      <section className="ptv-card p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
        <p className="text-[#475569] dark:text-slate-300">
          {bi(
            'A = top 80% cumulative contribution · B = next 15% (80–95%) · C = remaining 5% or zero activity.',
            'A = শীর্ষ ৮০% অবদান · B = পরবর্তী ১৫% (৮০–৯৫%) · C = শেষ ৫% বা শূন্য কার্যক্রম।'
          )}
        </p>
        <select
          value={abcSortMetric}
          onChange={(e) => onAbcSortMetricChange(e.target.value as AbcSortMetric)}
          aria-label={bi('Rank ABC by', 'ABC র‍্যাংকিং ভিত্তি')}
          className="px-3 py-2 rounded-[10px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white shrink-0"
        >
          {(['stock_investment', 'sales_contribution', 'gross_profit', 'turnover'] as AbcSortMetric[]).map((m) => (
            <option key={m} value={m}>
              {bi('Rank by:', 'র‍্যাংক ভিত্তি:')} {metricLabel(m)}
            </option>
          ))}
        </select>
      </section>

      <section className="ptv-card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-xs border-collapse">
            <thead className="bg-slate-50 dark:bg-[#0D1736] border-b border-[#DCE6F5] dark:border-[#243B70] text-[#475569] dark:text-slate-300 font-semibold">
              <tr>
                <th className="py-2.5 px-3">{bi('Class', 'শ্রেণি')}</th>
                <th className="py-2.5 px-3">{bi('Product / Variant', 'পণ্য / ভ্যারিয়েন্ট')}</th>
                <th className="py-2.5 px-3 text-right">{bi('Investment', 'বিনিয়োগ')}</th>
                <th className="py-2.5 px-3 text-right">{bi('Sales Rev.', 'বিক্রয়')}</th>
                <th className="py-2.5 px-3 text-right">{bi('Gross Profit', 'গ্রস প্রফিট')}</th>
                <th className="py-2.5 px-3 text-right">{bi('Turnover/yr', 'টার্নওভার/বছর')}</th>
                <th className="py-2.5 px-3 text-right">{bi('Share %', 'অংশ %')}</th>
                <th className="py-2.5 px-3">{bi('Explanation', 'ব্যাখ্যা')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-[#1E315F]">
              {sorted.map((it) => (
                <tr key={`abc-${it.key}`} className="hover:bg-slate-50/80 dark:hover:bg-[#172855]/50">
                  <td className="py-2.5 px-3 font-extrabold text-sm">
                    <span
                      className={
                        it.abcClass === 'A'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : it.abcClass === 'B'
                          ? 'text-[#1D4ED8] dark:text-[#60A5FA]'
                          : 'text-[#64748B] dark:text-slate-400'
                      }
                    >
                      {it.abcClass}
                    </span>
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="flex items-center gap-2">
                      <ProductThumbnail src={it.productImage} alt={it.productName} size="xs" />
                      <div className="min-w-0">
                        <div className="font-semibold text-[#0F172A] dark:text-white truncate max-w-[200px]">{it.productName}</div>
                        <div className="text-[11px] text-[#64748B] dark:text-slate-400">{it.sku}{it.variantDetails ? ` · ${it.variantDetails}` : ''}</div>
                      </div>
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono-num text-[#0F172A] dark:text-white">{formatMoney(it.stockInvestmentValue)}</td>
                  <td className="py-2.5 px-3 text-right font-mono-num text-[#334155] dark:text-slate-200">{formatMoney(it.salesRevenue)}</td>
                  <td className="py-2.5 px-3 text-right font-mono-num text-emerald-700 dark:text-emerald-400">{formatMoney(it.salesGrossProfit)}</td>
                  <td className="py-2.5 px-3 text-right font-mono-num text-[#475569] dark:text-slate-300">
                    {it.inventoryTurnover !== null ? `${formatNum(it.inventoryTurnover)}x` : '—'}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono-num font-bold text-[#0F172A] dark:text-white">
                    {formatNum(it.abcMetricSharePct)}%
                  </td>
                  <td className="py-2.5 px-3 text-[11px] text-[#64748B] dark:text-slate-400 max-w-[240px]">
                    {bi(it.abcExplanation, it.abcExplanationBn)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
