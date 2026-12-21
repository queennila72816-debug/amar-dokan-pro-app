import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { RefreshCw, AlertTriangle, CheckCircle2, X, Database } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import type {
  WholesaleMapsStatus,
  WholesaleMarket,
  WholesaleMarketProduct,
  WholesaleMarketSnapshot,
  WholesaleMarketStatus,
  WholesaleSubPageId,
} from '../../types/wholesaleMarket';
import {
  deleteWholesaleMarket,
  fetchMapsConfigStatus,
  fetchWholesaleMarketSnapshot,
  saveMarketHours,
  saveWholesaleMarket,
  toggleWholesaleFavorite,
  toggleWholesaleMarketStatus,
  type SaveMarketInput,
} from '../../services/wholesaleMarketService';
import { recordRecentlyViewedMarketId } from '../../utils/wholesaleMarketUtils';
import { MarketDashboardPage } from './MarketDashboardPage';
import { AllMarketsPage } from './AllMarketsPage';
import { ProductFinderPage } from './ProductFinderPage';
import { RouteNavigationPage } from './RouteNavigationPage';
import { SupplierDirectoryPage } from './SupplierDirectoryPage';
import { PriceListPage } from './PriceListPage';
import { FavoriteMarketsPage } from './FavoriteMarketsPage';
import { ShoppingNotesPage } from './ShoppingNotesPage';
import { ShoppingHistoryPage } from './ShoppingHistoryPage';
import { MarketReportsPage } from './MarketReportsPage';
import { MarketSettingsPage } from './MarketSettingsPage';
import { MarketDetailDrawer } from './MarketDetailDrawer';

interface WholesaleMarketGuideViewProps {
  activeSubPage: WholesaleSubPageId;
  onNavigateSubPage: (sub: WholesaleSubPageId) => void;
}

const EMPTY_SNAPSHOT: WholesaleMarketSnapshot = {
  markets: [],
  categories: [],
  categoryLinks: [],
  products: [],
  routes: [],
  hours: [],
  suppliers: [],
  images: [],
  priceHistory: [],
  favorites: [],
  marketNotes: [],
  supplierNotes: [],
  shoppingTrips: [],
  settings: null,
};

const SUBPAGE_TITLES: Record<WholesaleSubPageId, string> = {
  'wmg-dashboard': 'Market Dashboard',
  'wmg-markets': 'All Markets',
  'wmg-products': 'Product Finder',
  'wmg-routes': 'Route & Navigation',
  'wmg-suppliers': 'Supplier Directory',
  'wmg-prices': 'Wholesale Price List',
  'wmg-favorites': 'Favorite Markets',
  'wmg-notes': 'My Shopping Notes',
  'wmg-history': 'Shopping History',
  'wmg-reports': 'Market Reports',
  'wmg-settings': 'Market Settings',
};

export const WholesaleMarketGuideView: React.FC<WholesaleMarketGuideViewProps> = ({
  activeSubPage,
  onNavigateSubPage,
}) => {
  const { activeBusinessId, user, hasPermission, isAuthenticatedAdmin } = useApp();

  const [snapshot, setSnapshot] = useState<WholesaleMarketSnapshot>(EMPTY_SNAPSHOT);
  const [mapsStatus, setMapsStatus] = useState<WholesaleMapsStatus>({
    browserMapsConfigured: Boolean(String((import.meta as any).env?.VITE_GOOGLE_MAPS_API_KEY || '').trim()),
    serverRoutesProxyConfigured: false,
  });
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedMarketId, setSelectedMarketId] = useState<string | null>(null);
  const [editingMarketExternal, setEditingMarketExternal] = useState<WholesaleMarket | null>(null);
  const [prefillSearch, setPrefillSearch] = useState('');
  const [prefillMarketId, setPrefillMarketId] = useState<string | null>(null);
  const [prefillPriceProduct, setPrefillPriceProduct] = useState<WholesaleMarketProduct | null>(null);

  const [notice, setNotice] = useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  const notify = useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    setNotice({ msg, type });
    window.setTimeout(() => {
      setNotice(prev => (prev?.msg === msg ? null : prev));
    }, 4500);
  }, []);

  const canCreate = isAuthenticatedAdmin || hasPermission('wholesale_market_guide', 'create');
  const canEdit = isAuthenticatedAdmin || hasPermission('wholesale_market_guide', 'edit');
  const canDelete = isAuthenticatedAdmin || hasPermission('wholesale_market_guide', 'delete');
  const canExport = isAuthenticatedAdmin || hasPermission('wholesale_market_guide', 'export');
  const canManage = canCreate || canEdit;

  const scopeKey = `${activeBusinessId || 'default'}_${user?.id || 'anon'}`;
  const currencySymbol = snapshot.settings?.currencySymbol || '৳';

  const loadSnapshot = useCallback(
    async (silent = false) => {
      if (!activeBusinessId) {
        setLoading(false);
        return;
      }
      if (silent) setRefreshing(true);
      else setLoading(true);
      setLoadError(null);
      try {
        const data = await fetchWholesaleMarketSnapshot(activeBusinessId, user?.id);
        setSnapshot(data);
      } catch (err) {
        setLoadError(
          err instanceof Error ? err.message : 'Unable to load Wholesale Market Guide data.'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [activeBusinessId, user?.id]
  );

  useEffect(() => {
    setSelectedMarketId(null);
    setEditingMarketExternal(null);
    setPrefillSearch('');
    setPrefillMarketId(null);
    setPrefillPriceProduct(null);
    void loadSnapshot(false);
  }, [loadSnapshot]);

  useEffect(() => {
    let active = true;
    fetchMapsConfigStatus().then(status => {
      if (active) setMapsStatus(status);
    });
    return () => {
      active = false;
    };
  }, []);

  const selectedMarket = useMemo(
    () => snapshot.markets.find(m => m.id === selectedMarketId) || null,
    [snapshot.markets, selectedMarketId]
  );

  const favoriteMarketIds = useMemo(
    () => new Set(snapshot.favorites.filter(f => f.entityType === 'market').map(f => f.entityId)),
    [snapshot.favorites]
  );

  const handleOpenMarket = useCallback(
    (market: WholesaleMarket) => {
      recordRecentlyViewedMarketId(scopeKey, market.id);
      setSelectedMarketId(market.id);
    },
    [scopeKey]
  );

  const handleToggleMarketFavorite = useCallback(
    async (marketId: string) => {
      if (!user?.id || !activeBusinessId) {
        notify('Sign in to save favorite markets.', 'error');
        return;
      }
      try {
        const added = await toggleWholesaleFavorite({
          businessId: activeBusinessId,
          userId: user.id,
          entityType: 'market',
          entityId: marketId,
          currentlyFavorited: favoriteMarketIds.has(marketId),
        });
        await loadSnapshot(true);
        notify(added ? 'Market added to favorites.' : 'Market removed from favorites.', 'success');
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Failed to update favorite.', 'error');
      }
    },
    [user?.id, activeBusinessId, favoriteMarketIds, loadSnapshot, notify]
  );

  const handleSaveMarket = useCallback(
    async (input: SaveMarketInput) => {
      await saveWholesaleMarket(input);
      await loadSnapshot(true);
      notify(input.id ? 'Wholesale market updated.' : 'Wholesale market added.', 'success');
    },
    [loadSnapshot, notify]
  );

  const handleToggleStatus = useCallback(
    async (marketId: string, status: WholesaleMarketStatus) => {
      if (!activeBusinessId) return;
      await toggleWholesaleMarketStatus(activeBusinessId, marketId, status);
      await loadSnapshot(true);
      notify('Market status updated.', 'success');
    },
    [activeBusinessId, loadSnapshot, notify]
  );

  const handleDeleteMarket = useCallback(
    async (marketId: string) => {
      if (!activeBusinessId) return;
      await deleteWholesaleMarket(activeBusinessId, marketId);
      if (selectedMarketId === marketId) setSelectedMarketId(null);
      await loadSnapshot(true);
      notify('Wholesale market deleted.', 'success');
    },
    [activeBusinessId, selectedMarketId, loadSnapshot, notify]
  );

  const handleSaveHours = useCallback(
    async (
      marketId: string,
      days: Array<{
        dayOfWeek: number;
        openingTime: string | null;
        closingTime: string | null;
        isClosed: boolean;
        specialHolidayNote?: string | null;
      }>
    ) => {
      if (!activeBusinessId) return;
      await saveMarketHours(activeBusinessId, marketId, days);
      await loadSnapshot(true);
      notify('Opening hours saved.', 'success');
    },
    [activeBusinessId, loadSnapshot, notify]
  );

  const handleDashboardNavigate = useCallback(
    (sub: WholesaleSubPageId, options?: { searchQuery?: string; marketId?: string }) => {
      setPrefillSearch(options?.searchQuery || '');
      setPrefillMarketId(options?.marketId || null);
      onNavigateSubPage(sub);
    },
    [onNavigateSubPage]
  );

  const handleRecordPriceForProduct = useCallback(
    (product: WholesaleMarketProduct) => {
      setPrefillPriceProduct(product);
      onNavigateSubPage('wmg-prices');
    },
    [onNavigateSubPage]
  );

  const handleEditMarketFromDrawer = useCallback(
    (market: WholesaleMarket) => {
      setSelectedMarketId(null);
      setEditingMarketExternal(market);
      onNavigateSubPage('wmg-markets');
    },
    [onNavigateSubPage]
  );

  return (
    <div className="space-y-4">
      {/* Module Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-1">
        <div>
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#0891B2]">
            Wholesale Market Guide
          </div>
          <h1 className="text-xl font-bold text-[var(--text-primary,#0F172A)]">
            {SUBPAGE_TITLES[activeSubPage]}
          </h1>
        </div>
        <button
          type="button"
          onClick={() => void loadSnapshot(true)}
          disabled={refreshing || loading}
          className="ptv-btn ptv-btn-outline px-3 py-1.5 text-xs self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
        </button>
      </div>

      {/* Inline Feedback Notice */}
      {notice && (
        <div
          className={`flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs font-medium ${
            notice.type === 'success'
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-800 dark:text-rose-300'
          }`}
        >
          <div className="flex items-center gap-2">
            {notice.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{notice.msg}</span>
          </div>
          <button type="button" onClick={() => setNotice(null)} className="p-0.5 hover:opacity-70">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Missing Schema Banner */}
      {snapshot.schemaMissing && (
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-xs text-amber-900 dark:text-amber-200">
          <Database className="w-5 h-5 shrink-0 mt-0.5 text-amber-600" />
          <div className="space-y-1">
            <p className="font-semibold">Database Migration Required</p>
            <p>
              {snapshot.schemaErrorMessage ||
                'Apply supabase/migrations/20261221_wholesale_market_guide_module.sql in your Supabase SQL Editor to enable Wholesale Market Guide tables and storage buckets.'}
            </p>
          </div>
        </div>
      )}

      {/* Error State */}
      {loadError && (
        <div className="flex items-start gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-800 dark:text-rose-300">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Loading State */}
      {loading ? (
        <div className="adp-card p-10 text-center text-sm text-[var(--text-secondary,#475569)]">
          Loading Wholesale Market Guide...
        </div>
      ) : (
        <>
          {activeSubPage === 'wmg-dashboard' && (
            <MarketDashboardPage
              snapshot={snapshot}
              scopeKey={scopeKey}
              currencySymbol={currencySymbol}
              onNavigateSubPage={handleDashboardNavigate}
              onOpenMarket={handleOpenMarket}
            />
          )}

          {activeSubPage === 'wmg-markets' && (
            <AllMarketsPage
              snapshot={snapshot}
              businessId={activeBusinessId}
              userId={user?.id}
              canManage={canManage}
              initialSearch={prefillSearch}
              pageSize={snapshot.settings?.defaultPageSize || 12}
              onOpenMarket={handleOpenMarket}
              onToggleFavorite={handleToggleMarketFavorite}
              onSaveMarket={handleSaveMarket}
              onToggleStatus={handleToggleStatus}
              onDeleteMarket={handleDeleteMarket}
              editingMarketExternal={editingMarketExternal}
              onClearEditingExternal={() => setEditingMarketExternal(null)}
            />
          )}

          {activeSubPage === 'wmg-products' && (
            <ProductFinderPage
              snapshot={snapshot}
              businessId={activeBusinessId}
              userId={user?.id}
              currencySymbol={currencySymbol}
              canCreate={canCreate}
              canEdit={canEdit}
              canDelete={canDelete}
              initialSearchQuery={prefillSearch}
              onRefresh={() => loadSnapshot(true)}
              onOpenMarket={handleOpenMarket}
              onRecordPriceForProduct={handleRecordPriceForProduct}
              onNotify={notify}
            />
          )}

          {activeSubPage === 'wmg-routes' && (
            <RouteNavigationPage
              snapshot={snapshot}
              businessId={activeBusinessId}
              userId={user?.id}
              currencySymbol={currencySymbol}
              canCreate={canCreate}
              canEdit={canEdit}
              canDelete={canDelete}
              initialMarketId={prefillMarketId}
              defaultOrigin={snapshot.settings?.defaultOriginAddress}
              defaultTransport={snapshot.settings?.defaultTransportMode}
              serverRoutesProxyConfigured={mapsStatus.serverRoutesProxyConfigured}
              onRefresh={() => loadSnapshot(true)}
              onNotify={notify}
            />
          )}

          {activeSubPage === 'wmg-suppliers' && (
            <SupplierDirectoryPage
              snapshot={snapshot}
              businessId={activeBusinessId}
              userId={user?.id}
              canCreate={canCreate}
              canEdit={canEdit}
              canDelete={canDelete}
              onRefresh={() => loadSnapshot(true)}
              onOpenMarket={handleOpenMarket}
              onNotify={notify}
            />
          )}

          {activeSubPage === 'wmg-prices' && (
            <PriceListPage
              snapshot={snapshot}
              businessId={activeBusinessId}
              userId={user?.id}
              currencySymbol={currencySymbol}
              canCreate={canCreate}
              canExport={canExport}
              prefillProduct={prefillPriceProduct}
              onClearPrefill={() => setPrefillPriceProduct(null)}
              onRefresh={() => loadSnapshot(true)}
              onNotify={notify}
            />
          )}

          {activeSubPage === 'wmg-favorites' && (
            <FavoriteMarketsPage
              snapshot={snapshot}
              businessId={activeBusinessId}
              userId={user?.id}
              currencySymbol={currencySymbol}
              onRefresh={() => loadSnapshot(true)}
              onOpenMarket={handleOpenMarket}
              onNotify={notify}
            />
          )}

          {activeSubPage === 'wmg-notes' && (
            <ShoppingNotesPage
              snapshot={snapshot}
              businessId={activeBusinessId}
              userId={user?.id}
              initialMarketId={prefillMarketId}
              onRefresh={() => loadSnapshot(true)}
              onNotify={notify}
            />
          )}

          {activeSubPage === 'wmg-history' && (
            <ShoppingHistoryPage
              snapshot={snapshot}
              businessId={activeBusinessId}
              userId={user?.id}
              currencySymbol={currencySymbol}
              canExport={canExport}
              onRefresh={() => loadSnapshot(true)}
              onNotify={notify}
            />
          )}

          {activeSubPage === 'wmg-reports' && (
            <MarketReportsPage
              snapshot={snapshot}
              currencySymbol={currencySymbol}
              canExport={canExport}
            />
          )}

          {activeSubPage === 'wmg-settings' && (
            <MarketSettingsPage
              snapshot={snapshot}
              businessId={activeBusinessId}
              userId={user?.id}
              mapsStatus={mapsStatus}
              canEdit={canEdit}
              canEditSettings={isAuthenticatedAdmin}
              canDelete={canDelete}
              onRefresh={() => loadSnapshot(true)}
              onNotify={notify}
            />
          )}
        </>
      )}

      {/* Detail Slide-Over Drawer */}
      <MarketDetailDrawer
        market={selectedMarket}
        categories={snapshot.categories}
        products={
          selectedMarket
            ? snapshot.products.filter(p => p.marketId === selectedMarket.id)
            : []
        }
        routes={
          selectedMarket
            ? snapshot.routes.filter(r => r.marketId === selectedMarket.id)
            : []
        }
        suppliers={
          selectedMarket
            ? snapshot.suppliers.filter(s => s.marketId === selectedMarket.id)
            : []
        }
        hours={
          selectedMarket
            ? snapshot.hours.filter(h => h.marketId === selectedMarket.id)
            : []
        }
        isFavorite={selectedMarket ? favoriteMarketIds.has(selectedMarket.id) : false}
        canManage={canManage}
        currencySymbol={currencySymbol}
        onClose={() => setSelectedMarketId(null)}
        onToggleFavorite={handleToggleMarketFavorite}
        onEditMarket={handleEditMarketFromDrawer}
        onSaveHours={handleSaveHours}
      />
    </div>
  );
};
export default WholesaleMarketGuideView;
