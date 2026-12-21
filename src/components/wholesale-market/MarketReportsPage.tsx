import React, { useMemo, useState } from 'react';
import { FileBarChart2, Download, Printer } from 'lucide-react';
import type { WholesaleMarketSnapshot } from '../../types/wholesaleMarket';
import { buildPriceComparisons, formatCurrencyBDT } from '../../utils/wholesaleMarketUtils';
import {
  exportReportToPdf,
  exportRowsToCsv,
  exportRowsToExcel,
} from '../../utils/wholesaleMarketExport';

type ReportTab = 'markets' | 'suppliers' | 'prices' | 'favorites' | 'expenses';

interface MarketReportsPageProps {
  snapshot: WholesaleMarketSnapshot;
  currencySymbol: string;
  canExport: boolean;
}

export const MarketReportsPage: React.FC<MarketReportsPageProps> = ({
  snapshot,
  currencySymbol,
  canExport,
}) => {
  const [reportTab, setReportTab] = useState<ReportTab>('markets');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [marketFilter, setMarketFilter] = useState('');

  const marketById = useMemo(
    () => new Map(snapshot.markets.map(m => [m.id, m])),
    [snapshot.markets]
  );

  const reportPayload = useMemo<{
    title: string;
    headers: string[];
    rows: Array<Array<string | number>>;
  }>(() => {
    if (reportTab === 'markets') {
      const counts = new Map<string, { division: string; district: string; active: number; total: number }>();
      for (const m of snapshot.markets) {
        if (marketFilter && m.id !== marketFilter) continue;
        const key = `${m.division}::${m.district}`;
        const cur = counts.get(key) || { division: m.division, district: m.district, active: 0, total: 0 };
        cur.total += 1;
        if (m.status === 'active') cur.active += 1;
        counts.set(key, cur);
      }
      return {
        title: 'Markets by Division & District',
        headers: ['Division', 'District', 'Active Markets', 'Total Markets'],
        rows: Array.from(counts.values()).map(c => [c.division, c.district, c.active, c.total]),
      };
    }

    if (reportTab === 'suppliers') {
      const rows = snapshot.suppliers
        .filter(s => !marketFilter || s.marketId === marketFilter)
        .map(s => [
          s.shopName || s.name,
          s.name,
          s.marketId ? marketById.get(s.marketId)?.name || '' : 'Independent',
          s.phone || '',
          s.specialties || '',
          s.status,
        ]);
      return {
        title: 'Wholesale Supplier Directory Report',
        headers: ['Shop', 'Contact', 'Market', 'Phone', 'Specialties', 'Status'],
        rows,
      };
    }

    if (reportTab === 'prices') {
      const filteredHistory = snapshot.priceHistory.filter(p => {
        if (marketFilter && p.marketId !== marketFilter) return false;
        if (dateFrom && p.recordedDate < dateFrom) return false;
        if (dateTo && p.recordedDate > dateTo) return false;
        return true;
      });
      const comps = buildPriceComparisons(filteredHistory);
      return {
        title: 'Wholesale Price Comparison Report',
        headers: ['Product', 'Market', 'Unit', 'Current', 'Previous', 'Delta', 'Type', 'Last Date'],
        rows: comps.map(c => [
          c.productName,
          marketById.get(c.marketId)?.name || '',
          c.unit,
          c.currentPrice,
          c.previousPrice ?? '',
          c.deltaAmount ?? '',
          c.currentType,
          c.currentDate,
        ]),
      };
    }

    if (reportTab === 'favorites') {
      const rows = snapshot.favorites.map(f => {
        const label =
          f.entityType === 'market'
            ? marketById.get(f.entityId)?.name || f.entityId
            : f.entityType === 'product'
            ? snapshot.products.find(p => p.id === f.entityId)?.productName || f.entityId
            : snapshot.suppliers.find(s => s.id === f.entityId)?.shopName ||
              snapshot.suppliers.find(s => s.id === f.entityId)?.name ||
              f.entityId;
        return [f.entityType, label, f.createdAt.slice(0, 10)];
      });
      return {
        title: 'My Saved Favorites Report',
        headers: ['Entity Type', 'Name', 'Saved Date'],
        rows,
      };
    }

    const monthly = new Map<string, { month: string; trips: number; products: number; transport: number; other: number; total: number }>();
    for (const t of snapshot.shoppingTrips) {
      if (marketFilter && t.marketId !== marketFilter) continue;
      if (dateFrom && t.tripDate < dateFrom) continue;
      if (dateTo && t.tripDate > dateTo) continue;
      const month = t.tripDate.slice(0, 7);
      const cur = monthly.get(month) || { month, trips: 0, products: 0, transport: 0, other: 0, total: 0 };
      cur.trips += 1;
      cur.products += t.productTotal;
      cur.transport += t.transportCost;
      cur.other += t.foodCost + t.otherCost;
      cur.total += t.totalExpense;
      monthly.set(month, cur);
    }
    return {
      title: 'Monthly Wholesale Shopping Expenses',
      headers: ['Month', 'Trips', 'Products', 'Transport', 'Food & Other', 'Total Expense'],
      rows: Array.from(monthly.values())
        .sort((a, b) => b.month.localeCompare(a.month))
        .map(m => [
          m.month,
          m.trips,
          formatCurrencyBDT(m.products, currencySymbol),
          formatCurrencyBDT(m.transport, currencySymbol),
          formatCurrencyBDT(m.other, currencySymbol),
          formatCurrencyBDT(m.total, currencySymbol),
        ]),
    };
  }, [reportTab, snapshot, marketFilter, dateFrom, dateTo, marketById, currencySymbol]);

  return (
    <div className="space-y-5">
      <div className="adp-card p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-[var(--text-primary,#0F172A)]">
              Market Reports
            </h2>
            <p className="text-xs text-[var(--text-secondary,#475569)] mt-0.5">
              Exportable summaries built strictly from recorded Wholesale Market Guide data.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {canExport && (
              <>
                <button
                  type="button"
                  onClick={() => exportRowsToCsv(`wmg-${reportTab}.csv`, reportPayload.headers, reportPayload.rows)}
                  className="ptv-btn ptv-btn-outline px-3 py-2 text-xs"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportRowsToExcel(`wmg-${reportTab}.xlsx`, reportPayload.title, reportPayload.headers, reportPayload.rows)
                  }
                  className="ptv-btn ptv-btn-outline px-3 py-2 text-xs"
                >
                  <span>Excel</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    exportReportToPdf({
                      filename: `wmg-${reportTab}.pdf`,
                      title: reportPayload.title,
                      headers: reportPayload.headers,
                      rows: reportPayload.rows,
                    })
                  }
                  className="ptv-btn ptv-btn-primary px-3 py-2 text-xs"
                >
                  <span>PDF</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => window.print()}
              className="ptv-btn ptv-btn-outline px-3 py-2 text-xs"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {[
            { id: 'markets' as const, label: 'Markets Overview' },
            { id: 'suppliers' as const, label: 'Suppliers' },
            { id: 'prices' as const, label: 'Price Comparisons' },
            { id: 'favorites' as const, label: 'Favorites' },
            { id: 'expenses' as const, label: 'Monthly Expenses' },
          ].map(t => (
            <button
              key={t.id}
              type="button"
              onClick={() => setReportTab(t.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium ${
                reportTab === t.id
                  ? 'bg-[#1D4ED8] text-white'
                  : 'bg-[var(--bg-surface-muted,#F1F5F9)] text-[var(--text-secondary,#475569)]'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <select
            value={marketFilter}
            onChange={e => setMarketFilter(e.target.value)}
            className="adp-input text-xs"
          >
            <option value="">All Markets</option>
            {snapshot.markets.map(m => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
          <input
            type="date"
            value={dateFrom}
            onChange={e => setDateFrom(e.target.value)}
            className="adp-input text-xs font-mono-num"
            aria-label="Date from"
          />
          <input
            type="date"
            value={dateTo}
            onChange={e => setDateTo(e.target.value)}
            className="adp-input text-xs font-mono-num"
            aria-label="Date to"
          />
        </div>
      </div>

      <div className="adp-card overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[var(--border-color,#E2E8F0)] flex items-center justify-between">
          <h3 className="text-sm font-semibold">{reportPayload.title}</h3>
          <span className="text-xs font-mono-num text-[var(--text-tertiary,#64748B)]">
            {reportPayload.rows.length} row{reportPayload.rows.length === 1 ? '' : 's'}
          </span>
        </div>
        {reportPayload.rows.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <FileBarChart2 className="w-8 h-8 text-[var(--text-tertiary,#64748B)] mx-auto" />
            <p className="text-sm font-medium">No data for this report yet</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="ptv-table w-full text-left border-collapse">
              <thead>
                <tr>
                  {reportPayload.headers.map(h => (
                    <th key={h} className="px-4 py-3 text-xs font-semibold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-color,#E2E8F0)]">
                {reportPayload.rows.map((row, rIdx) => (
                  <tr key={rIdx} className="hover:bg-[var(--bg-surface-muted,#F8FAFC)]">
                    {row.map((cell, cIdx) => (
                      <td key={cIdx} className="px-4 py-3 text-xs font-mono-num">
                        {cell === '' ? '—' : cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
