import React, { useMemo, useState } from 'react';
import {
  Building2,
  FolderTree,
  Users,
  Package,
  Heart,
  Clock,
  Search,
  Plus,
  CalendarClock,
  ArrowRight,
  TrendingUp,
  MapPin,
  StickyNote,
} from 'lucide-react';
import type {
  WholesaleMarket,
  WholesaleMarketSnapshot,
  WholesaleSubPageId,
} from '../../types/wholesaleMarket';
import { formatCurrencyBDT, getRecentlyViewedMarketIds } from '../../utils/wholesaleMarketUtils';

interface MarketDashboardPageProps {
  snapshot: WholesaleMarketSnapshot;
  scopeKey: string;
  currencySymbol: string;
  onNavigateSubPage: (sub: WholesaleSubPageId, options?: { searchQuery?: string; marketId?: string }) => void;
  onOpenMarket: (market: WholesaleMarket) => void;
}

export const MarketDashboardPage: React.FC<MarketDashboardPageProps> = ({
  snapshot,
  scopeKey,
  currencySymbol,
  onNavigateSubPage,
  onOpenMarket,
}) => {
  const [quickMarketQuery, setQuickMarketQuery] = useState('');
  const [quickProductQuery, setQuickProductQuery] = useState('');

  const favoriteMarketIds = useMemo(
    () =>
      new Set(
        snapshot.favorites.filter(f => f.entityType === 'market').map(f => f.entityId)
      ),
    [snapshot.favorites]
  );

  const recentViewedMarkets = useMemo(() => {
    const ids = getRecentlyViewedMarketIds(scopeKey);
    const lookup = new Map(snapshot.markets.map(m => [m.id, m]));
    return ids.map(id => lookup.get(id)).filter((m): m is WholesaleMarket => Boolean(m));
  }, [scopeKey, snapshot.markets]);

  const recentlyAddedMarkets = useMemo(
    () => [...snapshot.markets].slice(0, 5),
    [snapshot.markets]
  );

  const recentlyUpdatedPrices = useMemo(
    () => [...snapshot.priceHistory].slice(0, 6),
    [snapshot.priceHistory]
  );

  const upcomingPlans = useMemo(
    () =>
      snapshot.shoppingTrips
        .filter(t => t.status === 'planned' || t.status === 'in_progress')
        .sort((a, b) => a.tripDate.localeCompare(b.tripDate))
        .slice(0, 5),
    [snapshot.shoppingTrips]
  );

  const recentActivities = useMemo(
    () => snapshot.shoppingTrips.slice(0, 5),
    [snapshot.shoppingTrips]
  );

  const popularCategories = useMemo(() => {
    const countMap = new Map<string, number>();
    for (const p of snapshot.products) {
      if (p.categoryId) {
        countMap.set(p.categoryId, (countMap.get(p.categoryId) || 0) + 1);
      }
    }
    for (const link of snapshot.categoryLinks) {
      countMap.set(link.categoryId, (countMap.get(link.categoryId) || 0) + 1);
    }
    return [...snapshot.categories]
      .map(cat => ({ category: cat, count: countMap.get(cat.id) || 0 }))
      .sort((a, b) => b.count - a.count)
      .slice(0, 8);
  }, [snapshot.categories, snapshot.products, snapshot.categoryLinks]);

  const marketNameById = useMemo(
    () => new Map(snapshot.markets.map(m => [m.id, m.name])),
    [snapshot.markets]
  );

  const metrics = [
    {
      label: 'Total Markets',
      value: snapshot.markets.length,
      icon: Building2,
      color: 'text-[#1D4ED8] bg-blue-500/10',
      target: 'wmg-markets' as WholesaleSubPageId,
    },
    {
      label: 'Product Categories',
      value: snapshot.categories.length,
      icon: FolderTree,
      color: 'text-[#0891B2] bg-cyan-500/10',
      target: 'wmg-settings' as WholesaleSubPageId,
    },
    {
      label: 'Wholesale Suppliers',
      value: snapshot.suppliers.length,
      icon: Users,
      color: 'text-indigo-600 dark:text-indigo-300 bg-indigo-500/10',
      target: 'wmg-suppliers' as WholesaleSubPageId,
    },
    {
      label: 'Market Products',
      value: snapshot.products.length,
      icon: Package,
      color: 'text-emerald-600 dark:text-emerald-300 bg-emerald-500/10',
      target: 'wmg-products' as WholesaleSubPageId,
    },
    {
      label: 'Favorite Markets',
      value: favoriteMarketIds.size,
      icon: Heart,
      color: 'text-rose-600 dark:text-rose-300 bg-rose-500/10',
      target: 'wmg-favorites' as WholesaleSubPageId,
    },
    {
      label: 'Recently Viewed',
      value: recentViewedMarkets.length,
      icon: Clock,
      color: 'text-amber-600 dark:text-amber-300 bg-amber-500/10',
      target: 'wmg-markets' as WholesaleSubPageId,
    },
  ];

  const handleMarketSearch = (e: React.FormEvent) => {
    e.preventDefault();
    onNavigateSubPage('wmg-markets', { searchQuery: quickMarketQuery.trim() });
  };

  const handleProductSearch = (e: React.FormEvent) => {
    e.preventDefault();
    onNavigateSubPage('wmg-products', { searchQuery: quickProductQuery.trim() });
  };

  return (
    <div className="space-y-5">
      {/* KPI Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {metrics.map(item => {
          const Icon = item.icon;
          return (
            <button
              key={item.label}
              type="button"
              onClick={() => onNavigateSubPage(item.target)}
              className="adp-card p-4 text-left hover:border-[#1D4ED8]/45 transition-colors cursor-pointer group"
            >
              <div className={`w-9 h-9 rounded-lg flex items-center justify-center mb-2.5 ${item.color}`}>
                <Icon className="w-4 h-4" />
              </div>
              <div className="text-2xl font-bold font-mono-num text-[var(--text-primary,#0F172A)] leading-none">
                {item.value}
              </div>
              <div className="text-xs text-[var(--text-secondary,#475569)] mt-1.5 truncate">
                {item.label}
              </div>
            </button>
          );
        })}
      </div>

      {/* Quick Search & Action Bar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <form
          onSubmit={handleMarketSearch}
          className="adp-card p-4 lg:col-span-4 flex flex-col gap-2.5"
        >
          <label className="text-xs font-bold uppercase tracking-wide text-[var(--text-secondary,#475569)]">
            Search Wholesale Market
          </label>
          <div className="flex gap-2">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={quickMarketQuery}
                onChange={e => setQuickMarketQuery(e.target.value)}
                placeholder="Market name, district, area..."
                className="adp-input w-full pl-9 pr-3 py-2 text-xs"
              />
            </div>
            <button type="submit" className="ptv-btn ptv-btn-primary px-3.5 py-2 text-xs">
              Find
            </button>
          </div>
        </form>

        <form
          onSubmit={handleProductSearch}
          className="adp-card p-4 lg:col-span-4 flex flex-col gap-2.5"
        >
          <label className="text-xs font-bold uppercase tracking-wide text-[var(--text-secondary,#475569)]">
            Search Wholesale Product
          </label>
          <div className="flex gap-2">
            <div className="relative flex-1 min-w-0">
              <Package className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={quickProductQuery}
                onChange={e => setQuickProductQuery(e.target.value)}
                placeholder="T-Shirt, Three-Piece, Jeans..."
                className="adp-input w-full pl-9 pr-3 py-2 text-xs"
              />
            </div>
            <button type="submit" className="ptv-btn ptv-btn-secondary px-3.5 py-2 text-xs">
              Search
            </button>
          </div>
        </form>

        <div className="adp-card p-4 lg:col-span-4 flex flex-col justify-between gap-2.5">
          <div className="text-xs font-bold uppercase tracking-wide text-[var(--text-secondary,#475569)]">
            Quick Actions
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onNavigateSubPage('wmg-notes')}
              className="ptv-btn ptv-btn-outline px-3 py-2 text-xs flex-1"
            >
              <StickyNote className="w-3.5 h-3.5" />
              <span>Add Note</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateSubPage('wmg-history')}
              className="ptv-btn ptv-btn-primary px-3 py-2 text-xs flex-1"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Shopping Plan</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Content Sections */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Recently Added Markets */}
        <section className="adp-card p-5 xl:col-span-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[var(--text-primary,#0F172A)]">
              Recently Added Markets
            </h3>
            <button
              type="button"
              onClick={() => onNavigateSubPage('wmg-markets')}
              className="text-xs font-semibold text-[#1D4ED8] hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              <span>View all</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {recentlyAddedMarkets.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--text-secondary,#475569)] border border-dashed border-[var(--border-color,#DCE6F5)] rounded-xl">
              No markets saved yet. Add your first verified wholesale market to build your directory.
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-color,#DCE6F5)]">
              {recentlyAddedMarkets.map(m => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onOpenMarket(m)}
                  className="w-full py-2.5 flex items-center justify-between gap-3 text-left hover:bg-[var(--bg-surface-muted,#F8FAFC)] px-2 -mx-2 rounded-lg transition-colors cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--text-primary,#0F172A)] truncate">
                      {m.name}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary,#475569)] truncate flex items-center gap-1 mt-0.5">
                      <MapPin className="w-3 h-3 shrink-0" />
                      <span>
                        {[m.areaLocality, m.district, m.division].filter(Boolean).join(', ')}
                      </span>
                    </div>
                  </div>
                  <span className="text-[11px] font-medium text-[var(--text-secondary,#475569)] shrink-0">
                    {m.status === 'active'
                      ? 'Active'
                      : m.status === 'temporarily_closed'
                      ? 'Temp Closed'
                      : 'Inactive'}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Recently Updated Prices */}
        <section className="adp-card p-5 xl:col-span-6 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[var(--text-primary,#0F172A)] flex items-center gap-1.5">
              <TrendingUp className="w-4 h-4 text-[#0891B2]" />
              <span>Recently Updated Prices</span>
            </h3>
            <button
              type="button"
              onClick={() => onNavigateSubPage('wmg-prices')}
              className="text-xs font-semibold text-[#1D4ED8] hover:underline inline-flex items-center gap-1 cursor-pointer"
            >
              <span>Price List</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {recentlyUpdatedPrices.length === 0 ? (
            <div className="py-8 text-center text-xs text-[var(--text-secondary,#475569)] border border-dashed border-[var(--border-color,#DCE6F5)] rounded-xl">
              No wholesale prices recorded yet. Record verified or indicative prices to track changes over time.
            </div>
          ) : (
            <div className="divide-y divide-[var(--border-color,#DCE6F5)]">
              {recentlyUpdatedPrices.map(entry => (
                <div
                  key={entry.id}
                  className="py-2.5 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--text-primary,#0F172A)] truncate">
                      {entry.productName}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary,#475569)] truncate">
                      {marketNameById.get(entry.marketId) || 'Market'} · {entry.recordedDate} ·{' '}
                      <span className={entry.priceType === 'verified' ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-amber-600 dark:text-amber-400'}>
                        {entry.priceType === 'verified' ? 'Verified' : 'Indicative'}
                      </span>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-xs font-bold font-mono-num text-[var(--text-primary,#0F172A)]">
                      {formatCurrencyBDT(entry.recordedPrice, currencySymbol)}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary,#475569)]">
                      per {entry.unit}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Upcoming Shopping Plans */}
        <section className="adp-card p-5 xl:col-span-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[var(--text-primary,#0F172A)] flex items-center gap-1.5">
              <CalendarClock className="w-4 h-4 text-[#1D4ED8]" />
              <span>Upcoming Shopping Plans</span>
            </h3>
            <button
              type="button"
              onClick={() => onNavigateSubPage('wmg-history')}
              className="text-xs font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
            >
              Manage
            </button>
          </div>
          {upcomingPlans.length === 0 ? (
            <div className="py-6 text-center text-xs text-[var(--text-secondary,#475569)] border border-dashed border-[var(--border-color,#DCE6F5)] rounded-xl">
              No upcoming shopping plans.
            </div>
          ) : (
            <div className="space-y-2">
              {upcomingPlans.map(trip => (
                <div
                  key={trip.id}
                  className="p-2.5 rounded-lg border border-[var(--border-color,#DCE6F5)] flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[var(--text-primary,#0F172A)] truncate">
                      {trip.tripTitle}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary,#475569)] truncate">
                      {trip.marketNameSnapshot || 'Any market'} · {trip.tripDate}
                    </div>
                  </div>
                  <span className="text-[11px] font-mono-num font-semibold text-[var(--text-primary,#0F172A)] shrink-0">
                    {formatCurrencyBDT(trip.totalExpense, currencySymbol)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Recently Visited Markets */}
        <section className="adp-card p-5 xl:col-span-4 space-y-3">
          <h3 className="text-sm font-bold text-[var(--text-primary,#0F172A)]">
            Recently Visited Markets
          </h3>
          {recentViewedMarkets.length === 0 ? (
            <div className="py-6 text-center text-xs text-[var(--text-secondary,#475569)] border border-dashed border-[var(--border-color,#DCE6F5)] rounded-xl">
              Markets you open will appear here for quick access.
            </div>
          ) : (
            <div className="space-y-1.5">
              {recentViewedMarkets.slice(0, 5).map(m => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onOpenMarket(m)}
                  className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-[var(--bg-surface-muted,#F8FAFC)] transition-colors cursor-pointer flex items-center justify-between gap-2"
                >
                  <span className="text-xs font-medium text-[var(--text-primary,#0F172A)] truncate">
                    {m.name}
                  </span>
                  <span className="text-[11px] text-[var(--text-secondary,#475569)] shrink-0">
                    {m.district}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        {/* Recent Shopping Activities */}
        <section className="adp-card p-5 xl:col-span-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-[var(--text-primary,#0F172A)]">
              Recent Shopping Activities
            </h3>
            <button
              type="button"
              onClick={() => onNavigateSubPage('wmg-history')}
              className="text-xs font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
            >
              History
            </button>
          </div>
          {recentActivities.length === 0 ? (
            <div className="py-6 text-center text-xs text-[var(--text-secondary,#475569)] border border-dashed border-[var(--border-color,#DCE6F5)] rounded-xl">
              No shopping trips recorded yet.
            </div>
          ) : (
            <div className="space-y-2">
              {recentActivities.map(trip => (
                <div
                  key={trip.id}
                  className="flex items-center justify-between gap-2 text-xs py-1 border-b border-[var(--border-color,#DCE6F5)] last:border-b-0"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-[var(--text-primary,#0F172A)] truncate">
                      {trip.tripTitle}
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary,#475569)]">
                      {trip.tripDate} · {trip.status.replace('_', ' ')}
                    </div>
                  </div>
                  <span className="font-mono-num font-bold text-[var(--text-primary,#0F172A)] shrink-0">
                    {formatCurrencyBDT(trip.totalExpense, currencySymbol)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Popular Product Categories */}
      <section className="adp-card p-5 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[var(--text-primary,#0F172A)]">
            Product Categories
          </h3>
          <button
            type="button"
            onClick={() => onNavigateSubPage('wmg-settings')}
            className="text-xs font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
          >
            Manage categories
          </button>
        </div>
        {popularCategories.length === 0 ? (
          <div className="py-6 text-center text-xs text-[var(--text-secondary,#475569)] border border-dashed border-[var(--border-color,#DCE6F5)] rounded-xl">
            No categories created yet. Administrators can add product categories in Market Settings.
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {popularCategories.map(({ category, count }) => (
              <button
                key={category.id}
                type="button"
                onClick={() => onNavigateSubPage('wmg-products', { searchQuery: category.name })}
                className="text-left p-3 rounded-xl border border-[var(--border-color,#DCE6F5)] hover:border-[#1D4ED8]/50 transition-colors cursor-pointer"
              >
                <div className="text-xs font-semibold text-[var(--text-primary,#0F172A)] truncate">
                  {category.name}
                </div>
                <div className="text-[11px] font-mono-num text-[var(--text-secondary,#475569)] mt-0.5">
                  {count} linked records
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
