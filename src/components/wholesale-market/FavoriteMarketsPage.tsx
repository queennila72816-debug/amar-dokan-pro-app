import React, { useMemo, useState } from 'react';
import { Heart, MapPin, Package, Store, Trash2, ExternalLink } from 'lucide-react';
import type {
  WholesaleFavoriteEntityType,
  WholesaleMarket,
  WholesaleMarketSnapshot,
} from '../../types/wholesaleMarket';
import { toggleWholesaleFavorite } from '../../services/wholesaleMarketService';
import { buildGoogleMapsLocationUrl, formatCurrencyBDT } from '../../utils/wholesaleMarketUtils';

interface FavoriteMarketsPageProps {
  snapshot: WholesaleMarketSnapshot;
  businessId: string;
  userId?: string | null;
  currencySymbol: string;
  onRefresh: () => Promise<void>;
  onOpenMarket: (market: WholesaleMarket) => void;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

export const FavoriteMarketsPage: React.FC<FavoriteMarketsPageProps> = ({
  snapshot,
  businessId,
  userId,
  currencySymbol,
  onRefresh,
  onOpenMarket,
  onNotify,
}) => {
  const [tab, setTab] = useState<WholesaleFavoriteEntityType>('market');

  const marketById = useMemo(
    () => new Map(snapshot.markets.map(m => [m.id, m])),
    [snapshot.markets]
  );

  const favMarkets = useMemo(() => {
    const ids = new Set(snapshot.favorites.filter(f => f.entityType === 'market').map(f => f.entityId));
    return snapshot.markets.filter(m => ids.has(m.id));
  }, [snapshot.favorites, snapshot.markets]);

  const favProducts = useMemo(() => {
    const ids = new Set(snapshot.favorites.filter(f => f.entityType === 'product').map(f => f.entityId));
    return snapshot.products.filter(p => ids.has(p.id));
  }, [snapshot.favorites, snapshot.products]);

  const favSuppliers = useMemo(() => {
    const ids = new Set(snapshot.favorites.filter(f => f.entityType === 'supplier').map(f => f.entityId));
    return snapshot.suppliers.filter(s => ids.has(s.id));
  }, [snapshot.favorites, snapshot.suppliers]);

  const handleRemove = async (entityType: WholesaleFavoriteEntityType, entityId: string) => {
    if (!userId) return;
    try {
      await toggleWholesaleFavorite({
        businessId,
        userId,
        entityType,
        entityId,
        currentlyFavorited: true,
      });
      await onRefresh();
      onNotify('Removed from favorites.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to remove favorite.', 'error');
    }
  };

  return (
    <div className="space-y-5">
      <div className="adp-card p-5 space-y-4">
        <div>
          <h2 className="text-lg font-semibold text-[var(--text-primary,#0F172A)]">
            Favorites
          </h2>
          <p className="text-xs text-[var(--text-secondary,#475569)] mt-0.5">
            Your private bookmarked markets, wholesale products, and trusted suppliers.
          </p>
        </div>

        <div className="flex flex-wrap gap-2 border-b border-[var(--border-color,#E2E8F0)] pb-3">
          {[
            { id: 'market' as const, label: 'Markets', count: favMarkets.length, icon: MapPin },
            { id: 'product' as const, label: 'Products', count: favProducts.length, icon: Package },
            { id: 'supplier' as const, label: 'Suppliers', count: favSuppliers.length, icon: Store },
          ].map(item => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`px-3.5 py-2 rounded-lg text-xs font-medium inline-flex items-center gap-2 transition-colors ${
                  active
                    ? 'bg-[#1D4ED8] text-white'
                    : 'bg-[var(--bg-surface-muted,#F1F5F9)] text-[var(--text-secondary,#475569)] hover:text-[var(--text-primary,#0F172A)]'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
                <span className="font-mono-num opacity-80">({item.count})</span>
              </button>
            );
          })}
        </div>
      </div>

      {tab === 'market' &&
        (favMarkets.length === 0 ? (
          <div className="adp-card p-10 text-center space-y-2">
            <Heart className="w-8 h-8 text-[var(--text-tertiary,#64748B)] mx-auto" />
            <p className="text-sm font-medium">No favorite markets yet</p>
            <p className="text-xs text-[var(--text-secondary,#475569)]">
              Click the heart icon on any market to bookmark it here.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {favMarkets.map(m => {
              const mapUrl = buildGoogleMapsLocationUrl(m);
              return (
                <div key={m.id} className="adp-card p-5 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <button
                        type="button"
                        onClick={() => onOpenMarket(m)}
                        className="text-sm font-semibold text-[#1D4ED8] hover:underline text-left"
                      >
                        {m.name}
                      </button>
                      <div className="text-xs text-[var(--text-secondary,#475569)] mt-0.5">
                        {m.district}, {m.division}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemove('market', m.id)}
                      className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-500/10"
                      title="Remove favorite"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  <p className="text-xs text-[var(--text-secondary,#475569)] line-clamp-2">
                    {m.fullAddress}
                  </p>
                  <div className="flex items-center gap-3 pt-2 border-t border-[var(--border-color,#E2E8F0)]">
                    <button
                      type="button"
                      onClick={() => onOpenMarket(m)}
                      className="text-xs font-medium text-[#1D4ED8] hover:underline"
                    >
                      View Details
                    </button>
                    {mapUrl && (
                      <a
                        href={mapUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs font-medium text-teal-700 hover:underline inline-flex items-center gap-1 ml-auto"
                      >
                        <span>Google Maps</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ))}

      {tab === 'product' &&
        (favProducts.length === 0 ? (
          <div className="adp-card p-10 text-center space-y-2">
            <Package className="w-8 h-8 text-[var(--text-tertiary,#64748B)] mx-auto" />
            <p className="text-sm font-medium">No favorite products yet</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {favProducts.map(p => {
              const market = marketById.get(p.marketId);
              return (
                <div key={p.id} className="adp-card p-5 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold">{p.productName}</div>
                      <div className="text-xs text-[var(--text-secondary,#475569)]">
                        {market?.name || 'Unknown market'} · per {p.unit}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemove('product', p.id)}
                      className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-500/10"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="text-xs font-mono-num text-[var(--text-primary,#0F172A)]">
                    {p.indicativePriceMin !== null && p.indicativePriceMin !== undefined
                      ? formatCurrencyBDT(p.indicativePriceMin, currencySymbol)
                      : '—'}
                    {p.indicativePriceMax !== null && p.indicativePriceMax !== undefined
                      ? ` – ${formatCurrencyBDT(p.indicativePriceMax, currencySymbol)}`
                      : ''}
                  </div>
                </div>
              );
            })}
          </div>
        ))}

      {tab === 'supplier' &&
        (favSuppliers.length === 0 ? (
          <div className="adp-card p-10 text-center space-y-2">
            <Store className="w-8 h-8 text-[var(--text-tertiary,#64748B)] mx-auto" />
            <p className="text-sm font-medium">No favorite suppliers yet</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {favSuppliers.map(s => {
              const market = s.marketId ? marketById.get(s.marketId) : null;
              return (
                <div key={s.id} className="adp-card p-5 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold">{s.shopName || s.name}</div>
                      <div className="text-xs text-[var(--text-secondary,#475569)]">
                        {market?.name || 'Independent'}
                        {s.phone ? ` · ${s.phone}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemove('supplier', s.id)}
                      className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-500/10"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                  {s.specialties && (
                    <p className="text-xs text-[var(--text-secondary,#475569)]">{s.specialties}</p>
                  )}
                </div>
              );
            })}
          </div>
        ))}
    </div>
  );
};
