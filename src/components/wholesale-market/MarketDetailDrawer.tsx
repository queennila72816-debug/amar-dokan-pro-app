import React, { useEffect, useState } from 'react';
import {
  X,
  MapPin,
  Phone,
  Mail,
  Globe,
  Navigation,
  ExternalLink,
  Heart,
  Clock,
  Save,
  Package,
  Users,
  Bus,
} from 'lucide-react';
import {
  ALL_DAYS_OF_WEEK,
  MARKET_TYPE_LABELS,
  TRANSPORT_TYPE_LABELS,
  type WholesaleMarket,
  type WholesaleMarketCategory,
  type WholesaleMarketHours,
  type WholesaleMarketProduct,
  type WholesaleMarketRoute,
  type WholesaleMarketSupplier,
} from '../../types/wholesaleMarket';
import {
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsLocationUrl,
  buildTelUrl,
  formatCurrencyBDT,
  getMarketOpenStatus,
  sanitizeSafeUrl,
} from '../../utils/wholesaleMarketUtils';
import { WholesaleMarketMap } from './WholesaleMarketMap';

interface MarketDetailDrawerProps {
  market: WholesaleMarket | null;
  categories: WholesaleMarketCategory[];
  products: WholesaleMarketProduct[];
  routes: WholesaleMarketRoute[];
  suppliers: WholesaleMarketSupplier[];
  hours: WholesaleMarketHours[];
  isFavorite: boolean;
  canManage: boolean;
  currencySymbol: string;
  onClose: () => void;
  onToggleFavorite: (marketId: string) => void;
  onEditMarket: (market: WholesaleMarket) => void;
  onSaveHours: (
    marketId: string,
    days: Array<{
      dayOfWeek: number;
      openingTime: string | null;
      closingTime: string | null;
      isClosed: boolean;
      specialHolidayNote?: string | null;
    }>
  ) => Promise<void>;
}

export const MarketDetailDrawer: React.FC<MarketDetailDrawerProps> = ({
  market,
  categories,
  products,
  routes,
  suppliers,
  hours,
  isFavorite,
  canManage,
  currencySymbol,
  onClose,
  onToggleFavorite,
  onEditMarket,
  onSaveHours,
}) => {
  const [editingHours, setEditingHours] = useState(false);
  const [savingHours, setSavingHours] = useState(false);
  const [hoursDraft, setHoursDraft] = useState<
    Array<{
      dayOfWeek: number;
      openingTime: string;
      closingTime: string;
      isClosed: boolean;
      specialHolidayNote: string;
    }>
  >([]);

  useEffect(() => {
    if (!market) return;
    setEditingHours(false);
    setHoursDraft(
      ALL_DAYS_OF_WEEK.map(day => {
        const existing = hours.find(h => h.dayOfWeek === day.index);
        return {
          dayOfWeek: day.index,
          openingTime: existing?.openingTime || '',
          closingTime: existing?.closingTime || '',
          isClosed: Boolean(existing?.isClosed),
          specialHolidayNote: existing?.specialHolidayNote || '',
        };
      })
    );
  }, [market, hours]);

  if (!market) return null;

  const openStatus = getMarketOpenStatus(hours, new Date(), market.status);
  const mapsUrl = buildGoogleMapsLocationUrl(market);
  const directionsUrl = buildGoogleMapsDirectionsUrl({
    destination:
      market.latitude != null && market.longitude != null
        ? { lat: market.latitude, lng: market.longitude }
        : market.fullAddress,
    dirActionNavigate: true,
  });
  const websiteUrl = sanitizeSafeUrl(market.contactWebsite);
  const telUrl = buildTelUrl(market.contactPhone);
  const assignedCategories = categories.filter(c => (market.categoryIds || []).includes(c.id));

  const handlePersistHours = async () => {
    setSavingHours(true);
    try {
      await onSaveHours(
        market.id,
        hoursDraft.map(d => ({
          dayOfWeek: d.dayOfWeek,
          openingTime: d.openingTime || null,
          closingTime: d.closingTime || null,
          isClosed: d.isClosed,
          specialHolidayNote: d.specialHolidayNote || null,
        }))
      );
      setEditingHours(false);
    } finally {
      setSavingHours(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#0A122C]/65">
      <div className="w-full max-w-2xl bg-[var(--bg-surface,#FFFFFF)] h-full overflow-y-auto shadow-2xl border-l border-[var(--border-color,#DCE6F5)] flex flex-col">
        {/* Sticky Header */}
        <div className="sticky top-0 z-10 bg-[var(--bg-surface,#FFFFFF)] border-b border-[var(--border-color,#DCE6F5)] px-5 py-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-bold text-[var(--text-primary,#0F172A)] truncate">
                {market.name}
              </h2>
              {market.marketCode && (
                <span className="text-[11px] font-mono-num text-[var(--text-secondary,#475569)]">
                  #{market.marketCode}
                </span>
              )}
            </div>
            {market.altName && (
              <p className="text-xs text-[var(--text-secondary,#475569)]">{market.altName}</p>
            )}
            <div className="flex items-center gap-3 text-xs text-[var(--text-secondary,#475569)] mt-1 flex-wrap">
              <span>{MARKET_TYPE_LABELS[market.marketType]}</span>
              <span>·</span>
              <span
                className={
                  openStatus.state === 'open'
                    ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                    : openStatus.state === 'temp_closed'
                    ? 'text-rose-600 dark:text-rose-400 font-semibold'
                    : 'text-[var(--text-secondary,#475569)]'
                }
              >
                {openStatus.label}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => onToggleFavorite(market.id)}
              aria-label={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
              className={`w-9 h-9 rounded-lg border flex items-center justify-center cursor-pointer transition-colors ${
                isFavorite
                  ? 'border-rose-300 bg-rose-50 text-rose-600 dark:bg-rose-950/50 dark:border-rose-800 dark:text-rose-300'
                  : 'border-[var(--border-color,#DCE6F5)] text-[var(--text-secondary,#475569)] hover:bg-[var(--bg-surface-muted,#F8FAFC)]'
              }`}
            >
              <Heart className={`w-4 h-4 ${isFavorite ? 'fill-current' : ''}`} />
            </button>
            {canManage && (
              <button
                type="button"
                onClick={() => onEditMarket(market)}
                className="ptv-btn ptv-btn-outline px-3 py-1.5 text-xs"
              >
                Edit
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close market details"
              className="w-9 h-9 rounded-lg border border-[var(--border-color,#DCE6F5)] flex items-center justify-center text-[var(--text-secondary,#475569)] hover:bg-[var(--bg-surface-muted,#F8FAFC)] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 space-y-5 flex-1">
          {market.closureNotice && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 dark:bg-amber-950/40 dark:border-amber-800 px-4 py-3 text-xs text-amber-900 dark:text-amber-200">
              <strong className="font-bold">Notice: </strong>
              {market.closureNotice}
            </div>
          )}

          {/* Location & Map Actions */}
          <div className="space-y-3">
            <div className="text-xs text-[var(--text-primary,#0F172A)] space-y-1.5">
              <div className="flex items-start gap-2">
                <MapPin className="w-4 h-4 text-[#1D4ED8] shrink-0 mt-0.5" />
                <div>
                  <p className="font-semibold">{market.fullAddress}</p>
                  <p className="text-[var(--text-secondary,#475569)]">
                    {[market.areaLocality, market.district, market.division, market.postalCode]
                      .filter(Boolean)
                      .join(', ')}
                  </p>
                </div>
              </div>
              {market.latitude != null && market.longitude != null && (
                <p className="text-[11px] font-mono-num text-[var(--text-secondary,#475569)] pl-6">
                  Coordinates: {market.latitude.toFixed(6)}, {market.longitude.toFixed(6)}
                </p>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              {mapsUrl && (
                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ptv-btn ptv-btn-outline px-3 py-1.5 text-xs"
                >
                  <MapPin className="w-3.5 h-3.5" />
                  <span>Open in Google Maps</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
              <a
                href={directionsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="ptv-btn ptv-btn-primary px-3 py-1.5 text-xs"
              >
                <Navigation className="w-3.5 h-3.5" />
                <span>Start Navigation</span>
              </a>
            </div>

            <WholesaleMarketMap
              markets={[market]}
              selectedMarketId={market.id}
              heightClassName="h-[240px]"
            />
          </div>

          {/* Description & Contact */}
          {(market.description || market.transportInfo || market.contactPhone || market.contactEmail || websiteUrl) && (
            <div className="border-t border-[var(--border-color,#DCE6F5)] pt-4 space-y-2.5 text-xs">
              {market.description && (
                <p className="text-[var(--text-secondary,#475569)] leading-relaxed">
                  {market.description}
                </p>
              )}
              {market.transportInfo && (
                <p className="text-[var(--text-secondary,#475569)]">
                  <strong className="text-[var(--text-primary,#0F172A)]">Transport Info: </strong>
                  {market.transportInfo}
                </p>
              )}
              <div className="flex flex-wrap gap-4 pt-1">
                {telUrl && (
                  <a href={telUrl} className="inline-flex items-center gap-1.5 text-[#1D4ED8] hover:underline font-medium">
                    <Phone className="w-3.5 h-3.5" />
                    <span>{market.contactPhone}</span>
                  </a>
                )}
                {market.contactEmail && (
                  <a href={`mailto:${market.contactEmail}`} className="inline-flex items-center gap-1.5 text-[#1D4ED8] hover:underline font-medium">
                    <Mail className="w-3.5 h-3.5" />
                    <span>{market.contactEmail}</span>
                  </a>
                )}
                {websiteUrl && (
                  <a href={websiteUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-[#1D4ED8] hover:underline font-medium">
                    <Globe className="w-3.5 h-3.5" />
                    <span>Website</span>
                  </a>
                )}
              </div>
            </div>
          )}

          {/* Assigned Categories */}
          <div className="border-t border-[var(--border-color,#DCE6F5)] pt-4 space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[var(--text-secondary,#475569)]">
              Assigned Categories ({assignedCategories.length})
            </h3>
            {assignedCategories.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary,#475569)]">No categories assigned yet.</p>
            ) : (
              <div className="flex flex-wrap gap-2 text-xs text-[var(--text-primary,#0F172A)]">
                {assignedCategories.map(c => (
                  <span
                    key={c.id}
                    className="px-2.5 py-1 rounded-md border border-[var(--border-color,#DCE6F5)] bg-[var(--bg-surface-muted,#F8FAFC)]"
                  >
                    {c.name}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* 7-Day Opening Hours */}
          <div className="border-t border-[var(--border-color,#DCE6F5)] pt-4 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-bold uppercase tracking-wide text-[var(--text-secondary,#475569)] flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" />
                <span>Opening Hours (7 Days)</span>
              </h3>
              {canManage && !editingHours && (
                <button
                  type="button"
                  onClick={() => setEditingHours(true)}
                  className="text-xs font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
                >
                  Edit Hours
                </button>
              )}
              {editingHours && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingHours(false)}
                    className="text-xs text-[var(--text-secondary,#475569)] hover:underline cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={savingHours}
                    onClick={() => void handlePersistHours()}
                    className="ptv-btn ptv-btn-primary px-2.5 py-1 text-xs"
                  >
                    <Save className="w-3 h-3" />
                    <span>{savingHours ? 'Saving...' : 'Save Hours'}</span>
                  </button>
                </div>
              )}
            </div>

            {editingHours ? (
              <div className="space-y-2">
                {ALL_DAYS_OF_WEEK.map((day, idx) => {
                  const row = hoursDraft[idx];
                  if (!row) return null;
                  return (
                    <div
                      key={day.index}
                      className="grid grid-cols-12 gap-2 items-center text-xs"
                    >
                      <span className="col-span-3 font-medium text-[var(--text-primary,#0F172A)]">
                        {day.label}
                      </span>
                      <label className="col-span-2 flex items-center gap-1 text-[11px] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={row.isClosed}
                          onChange={e =>
                            setHoursDraft(prev =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, isClosed: e.target.checked } : item
                              )
                            )
                          }
                        />
                        <span>Closed</span>
                      </label>
                      <input
                        type="time"
                        disabled={row.isClosed}
                        value={row.openingTime}
                        onChange={e =>
                          setHoursDraft(prev =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, openingTime: e.target.value } : item
                            )
                          )
                        }
                        className="adp-input col-span-2 px-1.5 py-1 text-[11px] disabled:opacity-40"
                      />
                      <input
                        type="time"
                        disabled={row.isClosed}
                        value={row.closingTime}
                        onChange={e =>
                          setHoursDraft(prev =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, closingTime: e.target.value } : item
                            )
                          )
                        }
                        className="adp-input col-span-2 px-1.5 py-1 text-[11px] disabled:opacity-40"
                      />
                      <input
                        type="text"
                        placeholder="Holiday note"
                        value={row.specialHolidayNote}
                        onChange={e =>
                          setHoursDraft(prev =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, specialHolidayNote: e.target.value } : item
                            )
                          )
                        }
                        className="adp-input col-span-3 px-2 py-1 text-[11px]"
                      />
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="divide-y divide-[var(--border-color,#DCE6F5)] text-xs">
                {ALL_DAYS_OF_WEEK.map(day => {
                  const row = hours.find(h => h.dayOfWeek === day.index);
                  return (
                    <div key={day.index} className="py-1.5 flex items-center justify-between gap-2">
                      <span className="font-medium text-[var(--text-primary,#0F172A)]">
                        {day.label}
                      </span>
                      <span className="font-mono-num text-[var(--text-secondary,#475569)]">
                        {!row
                          ? 'Not recorded'
                          : row.isClosed
                          ? row.specialHolidayNote || 'Closed'
                          : row.openingTime && row.closingTime
                          ? `${row.openingTime} – ${row.closingTime}`
                          : 'Incomplete'}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Saved Routes */}
          <div className="border-t border-[var(--border-color,#DCE6F5)] pt-4 space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[var(--text-secondary,#475569)] flex items-center gap-1.5">
              <Bus className="w-3.5 h-3.5" />
              <span>Saved Routes ({routes.length})</span>
            </h3>
            {routes.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary,#475569)]">No routes saved for this market yet.</p>
            ) : (
              <div className="space-y-2">
                {routes.map(r => (
                  <div
                    key={r.id}
                    className="p-3 rounded-lg border border-[var(--border-color,#DCE6F5)] text-xs space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-bold text-[var(--text-primary,#0F172A)]">
                        {r.routeName}
                      </span>
                      <span className="text-[11px] font-medium text-[#0891B2]">
                        {TRANSPORT_TYPE_LABELS[r.transportType]}
                      </span>
                    </div>
                    <div className="text-[11px] text-[var(--text-secondary,#475569)]">
                      {r.startingPoint} → {r.destination}
                    </div>
                    <div className="flex flex-wrap gap-3 text-[11px] font-mono-num text-[var(--text-secondary,#475569)]">
                      {r.estimatedDistanceKm != null && <span>{r.estimatedDistanceKm} km</span>}
                      {r.travelTimeMinutes != null && <span>{r.travelTimeMinutes} min</span>}
                      {r.estimatedTransportCost != null && (
                        <span>Est. {formatCurrencyBDT(r.estimatedTransportCost, currencySymbol)}</span>
                      )}
                    </div>
                    {r.stepByStepInstructions && (
                      <p className="text-[11px] text-[var(--text-secondary,#475569)] whitespace-pre-line pt-1">
                        {r.stepByStepInstructions}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Linked Products */}
          <div className="border-t border-[var(--border-color,#DCE6F5)] pt-4 space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[var(--text-secondary,#475569)] flex items-center gap-1.5">
              <Package className="w-3.5 h-3.5" />
              <span>Recorded Market Products ({products.length})</span>
            </h3>
            {products.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary,#475569)]">No products recorded for this market yet.</p>
            ) : (
              <div className="divide-y divide-[var(--border-color,#DCE6F5)] text-xs">
                {products.map(p => (
                  <div key={p.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-[var(--text-primary,#0F172A)]">
                        {p.productName}
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary,#475569)]">
                        {p.qualityGrade || p.subcategory || 'Wholesale'} · {p.priceStatus === 'verified' ? 'Verified' : 'Indicative'}
                      </div>
                    </div>
                    <div className="font-mono-num text-right text-[var(--text-primary,#0F172A)]">
                      {p.indicativePriceMin != null || p.indicativePriceMax != null
                        ? `${formatCurrencyBDT(p.indicativePriceMin, currencySymbol)} – ${formatCurrencyBDT(p.indicativePriceMax, currencySymbol)}`
                        : '—'}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Linked Suppliers */}
          <div className="border-t border-[var(--border-color,#DCE6F5)] pt-4 space-y-2">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[var(--text-secondary,#475569)] flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5" />
              <span>Suppliers at this Market ({suppliers.length})</span>
            </h3>
            {suppliers.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary,#475569)]">No suppliers linked yet.</p>
            ) : (
              <div className="divide-y divide-[var(--border-color,#DCE6F5)] text-xs">
                {suppliers.map(s => (
                  <div key={s.id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-[var(--text-primary,#0F172A)]">
                        {s.name}
                      </div>
                      <div className="text-[11px] text-[var(--text-secondary,#475569)]">
                        {[s.shopName, s.floorOrStall, s.phone].filter(Boolean).join(' · ') || 'No contact recorded'}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {canManage && market.adminNotes && (
            <div className="border-t border-[var(--border-color,#DCE6F5)] pt-4 text-xs">
              <h3 className="font-bold uppercase tracking-wide text-[var(--text-secondary,#475569)] mb-1">
                Admin Notes
              </h3>
              <p className="text-[var(--text-secondary,#475569)] whitespace-pre-line">
                {market.adminNotes}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
