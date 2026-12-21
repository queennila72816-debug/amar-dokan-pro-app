import React, { useMemo, useState } from 'react';
import {
  Navigation,
  MapPin,
  LocateFixed,
  ExternalLink,
  Plus,
  Edit3,
  Trash2,
  Route,
  AlertCircle,
  X,
  Clock,
  RefreshCw,
} from 'lucide-react';
import type {
  WholesaleMarketRoute,
  WholesaleMarketSnapshot,
  WholesaleTransportType,
} from '../../types/wholesaleMarket';
import { TRANSPORT_TYPE_LABELS } from '../../types/wholesaleMarket';
import {
  computeServerRoute,
  deleteWholesaleRoute,
  saveWholesaleRoute,
} from '../../services/wholesaleMarketService';
import {
  buildGoogleMapsDirectionsUrl,
  formatCurrencyBDT,
  isValidCoordinates,
} from '../../utils/wholesaleMarketUtils';
import { WholesaleMarketMap } from './WholesaleMarketMap';

interface RouteNavigationPageProps {
  snapshot: WholesaleMarketSnapshot;
  businessId: string;
  userId?: string | null;
  currencySymbol: string;
  canCreate: boolean;
  canEdit: boolean;
  canDelete: boolean;
  initialMarketId?: string | null;
  defaultOrigin?: string | null;
  defaultTransport?: WholesaleTransportType;
  serverRoutesProxyConfigured: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}

interface RouteFormState {
  id?: string;
  marketId: string;
  routeName: string;
  startingPoint: string;
  destination: string;
  transportType: WholesaleTransportType;
  stepByStepInstructions: string;
  estimatedDistanceKm: string;
  travelTimeMinutes: string;
  estimatedTransportCost: string;
  notes: string;
  sourceType: 'manual' | 'google_routes_api';
}

const EMPTY_ROUTE_FORM: RouteFormState = {
  marketId: '',
  routeName: '',
  startingPoint: '',
  destination: '',
  transportType: 'bus',
  stepByStepInstructions: '',
  estimatedDistanceKm: '',
  travelTimeMinutes: '',
  estimatedTransportCost: '',
  notes: '',
  sourceType: 'manual',
};

function parseDurationSeconds(duration?: string): number | null {
  if (!duration) return null;
  const match = duration.match(/^(\d+(?:\.\d+)?)s$/);
  if (!match) return null;
  return Math.max(1, Math.round(Number(match[1]) / 60));
}

export const RouteNavigationPage: React.FC<RouteNavigationPageProps> = ({
  snapshot,
  businessId,
  userId,
  currencySymbol,
  canCreate,
  canEdit,
  canDelete,
  initialMarketId,
  defaultOrigin,
  defaultTransport = 'bus',
  serverRoutesProxyConfigured,
  onRefresh,
  onNotify,
}) => {
  const [selectedMarketId, setSelectedMarketId] = useState<string>(
    initialMarketId || snapshot.markets[0]?.id || ''
  );
  const [originText, setOriginText] = useState(defaultOrigin || '');
  const [originCoords, setOriginCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [transportMode, setTransportMode] = useState<WholesaleTransportType>(defaultTransport);
  const [activeRouteOrigin, setActiveRouteOrigin] = useState<string | { lat: number; lng: number } | null>(null);
  const [liveSummary, setLiveSummary] = useState<{ distanceKm: number; durationMin: number } | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [geoLoading, setGeoLoading] = useState(false);

  const [serverSteps, setServerSteps] = useState<
    Array<{ distanceMeters?: number; staticDuration?: string; instruction: string }>
  >([]);
  const [serverRouteLoading, setServerRouteLoading] = useState(false);

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState<RouteFormState>(EMPTY_ROUTE_FORM);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<WholesaleMarketRoute | null>(null);

  const selectedMarket = useMemo(
    () => snapshot.markets.find(m => m.id === selectedMarketId) || null,
    [snapshot.markets, selectedMarketId]
  );

  const marketDestination = useMemo<string | { lat: number; lng: number } | null>(() => {
    if (!selectedMarket) return null;
    if (isValidCoordinates(selectedMarket.latitude, selectedMarket.longitude)) {
      return {
        lat: selectedMarket.latitude as number,
        lng: selectedMarket.longitude as number,
      };
    }
    return [selectedMarket.name, selectedMarket.fullAddress].filter(Boolean).join(', ');
  }, [selectedMarket]);

  const savedRoutes = useMemo(
    () =>
      selectedMarketId
        ? snapshot.routes.filter(r => r.marketId === selectedMarketId)
        : snapshot.routes,
    [snapshot.routes, selectedMarketId]
  );

  const handleUseCurrentLocation = () => {
    if (!navigator.geolocation) {
      onNotify('Geolocation is not supported in this browser. Enter starting point manually.', 'error');
      return;
    }
    setGeoLoading(true);
    navigator.geolocation.getCurrentPosition(
      pos => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setOriginCoords(coords);
        setOriginText(`${coords.lat.toFixed(5)}, ${coords.lng.toFixed(5)}`);
        setActiveRouteOrigin(coords);
        setGeoLoading(false);
        onNotify('Current location captured as starting point.', 'success');
      },
      () => {
        setGeoLoading(false);
        onNotify('Location permission denied. Enter your starting point manually.', 'error');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handlePreviewRoute = () => {
    setRouteError(null);
    setLiveSummary(null);
    setServerSteps([]);
    if (!selectedMarket) {
      setRouteError('Please select a destination market.');
      return;
    }
    if (originCoords && originText.includes(',')) {
      setActiveRouteOrigin(originCoords);
      return;
    }
    if (!originText.trim()) {
      setRouteError('Enter a starting point or click "Use My Location".');
      return;
    }
    setActiveRouteOrigin(originText.trim());
  };

  const handleComputeServerProxyRoute = async () => {
    if (!selectedMarket || !marketDestination) {
      setRouteError('Select a destination market first.');
      return;
    }
    const originPayload = originCoords
      ? { lat: originCoords.lat, lng: originCoords.lng }
      : originText.trim()
      ? { address: originText.trim() }
      : null;
    if (!originPayload) {
      setRouteError('Enter a starting point or use your current location first.');
      return;
    }
    const destinationPayload =
      typeof marketDestination === 'string'
        ? { address: marketDestination }
        : { lat: marketDestination.lat, lng: marketDestination.lng };

    setServerRouteLoading(true);
    setRouteError(null);
    try {
      const route = await computeServerRoute({
        origin: originPayload,
        destination: destinationPayload,
        transportType: transportMode,
      });
      const distKm =
        typeof route.distanceMeters === 'number'
          ? Math.round((route.distanceMeters / 1000) * 100) / 100
          : null;
      const durMin = parseDurationSeconds(route.duration);
      if (distKm !== null && durMin !== null) {
        setLiveSummary({ distanceKm: distKm, durationMin: durMin });
      }
      const steps: Array<{ distanceMeters?: number; staticDuration?: string; instruction: string }> = [];
      for (const leg of route.legs || []) {
        for (const step of leg.steps || []) {
          const text = step.navigationInstruction?.instructions;
          if (text) {
            steps.push({
              distanceMeters: step.distanceMeters,
              staticDuration: step.staticDuration,
              instruction: text,
            });
          }
        }
      }
      setServerSteps(steps);
      setActiveRouteOrigin(originCoords || originText.trim());
      onNotify('Route computed via server Routes API.', 'success');
    } catch (err) {
      setRouteError(err instanceof Error ? err.message : 'Server route calculation failed.');
    } finally {
      setServerRouteLoading(false);
    }
  };

  const openSaveRouteModal = (existing?: WholesaleMarketRoute, prefillFromLive?: boolean) => {
    if (existing) {
      setForm({
        id: existing.id,
        marketId: existing.marketId,
        routeName: existing.routeName,
        startingPoint: existing.startingPoint,
        destination: existing.destination,
        transportType: existing.transportType,
        stepByStepInstructions: existing.stepByStepInstructions || '',
        estimatedDistanceKm:
          existing.estimatedDistanceKm !== null && existing.estimatedDistanceKm !== undefined
            ? String(existing.estimatedDistanceKm)
            : '',
        travelTimeMinutes:
          existing.travelTimeMinutes !== null && existing.travelTimeMinutes !== undefined
            ? String(existing.travelTimeMinutes)
            : '',
        estimatedTransportCost:
          existing.estimatedTransportCost !== null && existing.estimatedTransportCost !== undefined
            ? String(existing.estimatedTransportCost)
            : '',
        notes: existing.notes || '',
        sourceType: existing.sourceType,
      });
    } else {
      setForm({
        ...EMPTY_ROUTE_FORM,
        marketId: selectedMarket?.id || snapshot.markets[0]?.id || '',
        startingPoint: originText.trim(),
        destination: selectedMarket?.name || '',
        transportType: transportMode,
        estimatedDistanceKm: prefillFromLive && liveSummary ? String(liveSummary.distanceKm) : '',
        travelTimeMinutes: prefillFromLive && liveSummary ? String(liveSummary.durationMin) : '',
        stepByStepInstructions:
          prefillFromLive && serverSteps.length > 0
            ? serverSteps.map((s, i) => `${i + 1}. ${s.instruction}`).join('\n')
            : '',
        sourceType: prefillFromLive && liveSummary ? 'google_routes_api' : 'manual',
      });
    }
    setFormError(null);
    setModalOpen(true);
  };

  const handleSaveRoute = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.marketId || !form.routeName.trim() || !form.startingPoint.trim() || !form.destination.trim()) {
      setFormError('Market, route name, starting point, and destination are required.');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      await saveWholesaleRoute({
        id: form.id,
        businessId,
        marketId: form.marketId,
        routeName: form.routeName,
        startingPoint: form.startingPoint,
        destination: form.destination,
        transportType: form.transportType,
        stepByStepInstructions: form.stepByStepInstructions,
        estimatedDistanceKm: form.estimatedDistanceKm.trim() ? Number(form.estimatedDistanceKm) : null,
        travelTimeMinutes: form.travelTimeMinutes.trim() ? Number(form.travelTimeMinutes) : null,
        estimatedTransportCost: form.estimatedTransportCost.trim() ? Number(form.estimatedTransportCost) : null,
        notes: form.notes,
        sourceType: form.sourceType,
        lastVerifiedDate: new Date().toISOString().slice(0, 10),
        createdBy: userId || null,
      });
      await onRefresh();
      setModalOpen(false);
      onNotify(form.id ? 'Saved route updated.' : 'Route saved.', 'success');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save route.');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteRoute = async () => {
    if (!deleteTarget) return;
    try {
      await deleteWholesaleRoute(businessId, deleteTarget.id);
      await onRefresh();
      setDeleteTarget(null);
      onNotify('Saved route deleted.', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Failed to delete route.', 'error');
    }
  };

  const externalDirectionsUrl = marketDestination
    ? buildGoogleMapsDirectionsUrl({
        origin: originCoords || originText.trim() || undefined,
        destination: marketDestination,
        transportType: transportMode,
      })
    : null;

  const externalNavUrl = marketDestination
    ? buildGoogleMapsDirectionsUrl({
        origin: originCoords || originText.trim() || undefined,
        destination: marketDestination,
        transportType: transportMode,
        dirActionNavigate: true,
      })
    : null;

  return (
    <div className="space-y-5">
      {/* Planner Card */}
      <div className="adp-card p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-[var(--text-primary,#0F172A)]">
              Route & Navigation
            </h2>
            <p className="text-xs text-[var(--text-secondary,#475569)] mt-0.5">
              Plan transport routes to recorded wholesale markets using live Google Maps previews or saved manual directions.
            </p>
          </div>
          {canCreate && (
            <button
              type="button"
              onClick={() => openSaveRouteModal(undefined, Boolean(liveSummary))}
              disabled={snapshot.markets.length === 0}
              className="ptv-btn ptv-btn-outline px-3.5 py-2 text-xs self-start sm:self-auto disabled:opacity-50"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Save Route</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <label className="space-y-1 text-xs font-medium">
            <span>Destination Market</span>
            <select
              value={selectedMarketId}
              onChange={e => {
                setSelectedMarketId(e.target.value);
                setLiveSummary(null);
                setServerSteps([]);
                setRouteError(null);
              }}
              className="adp-input w-full text-sm"
            >
              <option value="">All markets on map</option>
              {snapshot.markets.map(m => (
                <option key={m.id} value={m.id}>
                  {m.name} ({m.district})
                </option>
              ))}
            </select>
          </label>

          <label className="space-y-1 text-xs font-medium md:col-span-2">
            <span>Starting Point</span>
            <div className="flex gap-2">
              <input
                type="text"
                value={originText}
                onChange={e => {
                  setOriginText(e.target.value);
                  setOriginCoords(null);
                }}
                placeholder="Enter landmark, area, or address in Bangladesh"
                className="adp-input w-full text-sm"
              />
              <button
                type="button"
                onClick={handleUseCurrentLocation}
                disabled={geoLoading}
                className="ptv-btn ptv-btn-outline px-3 text-xs whitespace-nowrap shrink-0"
                title="Use current GPS location"
              >
                <LocateFixed className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">{geoLoading ? 'Locating...' : 'My Location'}</span>
              </button>
            </div>
          </label>

          <label className="space-y-1 text-xs font-medium">
            <span>Transport Mode</span>
            <select
              value={transportMode}
              onChange={e => setTransportMode(e.target.value as WholesaleTransportType)}
              className="adp-input w-full text-sm"
            >
              {Object.entries(TRANSPORT_TYPE_LABELS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handlePreviewRoute}
            className="ptv-btn ptv-btn-primary px-4 py-2 text-xs"
          >
            <Route className="w-3.5 h-3.5" />
            <span>Preview Route on Map</span>
          </button>

          {serverRoutesProxyConfigured && (
            <button
              type="button"
              onClick={handleComputeServerProxyRoute}
              disabled={serverRouteLoading}
              className="ptv-btn ptv-btn-outline px-3.5 py-2 text-xs disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${serverRouteLoading ? 'animate-spin' : ''}`} />
              <span>Get Step-by-Step (Routes API)</span>
            </button>
          )}

          {externalDirectionsUrl && (
            <a
              href={externalDirectionsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="ptv-btn ptv-btn-outline px-3.5 py-2 text-xs"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Open Google Maps Directions</span>
            </a>
          )}

          {externalNavUrl && (
            <a
              href={externalNavUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="ptv-btn ptv-btn-outline px-3.5 py-2 text-xs text-teal-700 dark:text-teal-300"
            >
              <Navigation className="w-3.5 h-3.5" />
              <span>Start Navigation</span>
            </a>
          )}
        </div>

        {routeError && (
          <div className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{routeError}</span>
          </div>
        )}

        {liveSummary && (
          <div className="flex flex-wrap items-center gap-6 rounded-lg border border-[#0891B2]/25 bg-cyan-500/5 px-4 py-3 text-xs">
            <div className="flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-[#0891B2]" />
              <span className="text-[var(--text-secondary,#475569)]">Estimated Distance:</span>
              <strong className="font-mono-num text-[var(--text-primary,#0F172A)]">
                {liveSummary.distanceKm} km
              </strong>
            </div>
            <div className="flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-[#1D4ED8]" />
              <span className="text-[var(--text-secondary,#475569)]">Estimated Time:</span>
              <strong className="font-mono-num text-[var(--text-primary,#0F172A)]">
                {liveSummary.durationMin} min
              </strong>
            </div>
            <span className="text-[11px] text-[var(--text-tertiary,#64748B)]">
              Live estimate via Google Maps Routes. Actual fare/rickshaw/CNG costs are never guessed.
            </span>
          </div>
        )}

        <WholesaleMarketMap
          markets={snapshot.markets}
          selectedMarketId={selectedMarketId || null}
          onSelectMarket={m => setSelectedMarketId(m.id)}
          routeOrigin={activeRouteOrigin}
          routeDestination={activeRouteOrigin ? marketDestination : null}
          routeTransportType={transportMode}
          heightClassName="h-[380px]"
          onRouteSummary={setLiveSummary}
          onRouteError={setRouteError}
        />

        {serverSteps.length > 0 && (
          <div className="rounded-xl border border-[var(--border-color,#E2E8F0)] p-4 space-y-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary,#475569)]">
              Turn-by-Turn Steps
            </h3>
            <ol className="space-y-1.5 list-decimal list-inside text-xs text-[var(--text-primary,#0F172A)]">
              {serverSteps.map((step, idx) => (
                <li key={idx} className="leading-relaxed">
                  <span>{step.instruction}</span>
                  {typeof step.distanceMeters === 'number' && (
                    <span className="ml-1.5 text-[var(--text-tertiary,#64748B)] font-mono-num">
                      ({step.distanceMeters >= 1000 ? `${(step.distanceMeters / 1000).toFixed(1)} km` : `${step.distanceMeters} m`})
                    </span>
                  )}
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>

      {/* Saved Routes */}
      <div className="adp-card p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[var(--text-primary,#0F172A)]">
            Saved Routes {selectedMarket ? `to ${selectedMarket.name}` : '(All Markets)'}
          </h3>
          <span className="text-xs text-[var(--text-tertiary,#64748B)] font-mono-num">
            {savedRoutes.length} route{savedRoutes.length === 1 ? '' : 's'}
          </span>
        </div>

        {savedRoutes.length === 0 ? (
          <div className="text-center py-8 text-xs text-[var(--text-secondary,#475569)]">
            No saved routes yet. Add local bus, CNG, rickshaw, or train directions once verified.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {savedRoutes.map(r => (
              <div
                key={r.id}
                className="rounded-xl border border-[var(--border-color,#E2E8F0)] p-4 space-y-2.5 bg-[var(--bg-surface,#FFFFFF)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold text-sm text-[var(--text-primary,#0F172A)]">
                      {r.routeName}
                    </div>
                    <div className="text-xs text-[var(--text-secondary,#475569)] mt-0.5">
                      {r.startingPoint} → {r.destination}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <span className="text-[11px] font-medium text-[#1D4ED8]">
                      {TRANSPORT_TYPE_LABELS[r.transportType]}
                    </span>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={() => openSaveRouteModal(r)}
                        className="p-1 rounded hover:bg-[var(--bg-surface-muted,#F1F5F9)]"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {canDelete && (
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(r)}
                        className="p-1 rounded text-rose-600 hover:bg-rose-500/10"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-4 text-xs text-[var(--text-secondary,#475569)] font-mono-num">
                  {r.estimatedDistanceKm !== null && r.estimatedDistanceKm !== undefined && (
                    <span>Distance: {r.estimatedDistanceKm} km</span>
                  )}
                  {r.travelTimeMinutes !== null && r.travelTimeMinutes !== undefined && (
                    <span>Time: {r.travelTimeMinutes} min</span>
                  )}
                  {r.estimatedTransportCost !== null && r.estimatedTransportCost !== undefined && (
                    <span>Est. Fare: {formatCurrencyBDT(r.estimatedTransportCost, currencySymbol)}</span>
                  )}
                </div>

                {r.stepByStepInstructions && (
                  <p className="text-xs text-[var(--text-secondary,#475569)] whitespace-pre-line">
                    {r.stepByStepInstructions}
                  </p>
                )}

                <div className="flex items-center justify-between pt-2 border-t border-[var(--border-color,#E2E8F0)] text-[11px] text-[var(--text-tertiary,#64748B)]">
                  <span>
                    Source: {r.sourceType === 'google_routes_api' ? 'Google Routes API' : 'Manual Entry'}
                    {r.lastVerifiedDate ? ` · Verified ${r.lastVerifiedDate}` : ''}
                  </span>
                  <a
                    href={buildGoogleMapsDirectionsUrl({
                      origin: r.startingPoint,
                      destination: r.destination,
                      transportType: r.transportType,
                    })}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#1D4ED8] font-medium hover:underline inline-flex items-center gap-1"
                  >
                    <span>Google Maps</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Save/Edit Route Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="adp-card w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[var(--text-primary,#0F172A)]">
                {form.id ? 'Edit Saved Route' : 'Save Route'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg hover:bg-[var(--bg-surface-muted,#F1F5F9)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {formError && (
              <div className="text-xs text-rose-700 bg-rose-500/10 border border-rose-500/30 rounded-lg p-3">
                {formError}
              </div>
            )}

            <form onSubmit={handleSaveRoute} className="space-y-3">
              <label className="block space-y-1 text-xs font-medium">
                <span>Market *</span>
                <select
                  required
                  value={form.marketId}
                  onChange={e => setForm(f => ({ ...f, marketId: e.target.value }))}
                  className="adp-input w-full text-sm"
                >
                  <option value="">Select market...</option>
                  {snapshot.markets.map(m => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1 text-xs font-medium">
                <span>Route Name *</span>
                <input
                  type="text"
                  required
                  value={form.routeName}
                  onChange={e => setForm(f => ({ ...f, routeName: e.target.value }))}
                  placeholder="e.g., Mirpur to Gulistan Morning Bus"
                  className="adp-input w-full text-sm"
                />
              </label>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="block space-y-1 text-xs font-medium">
                  <span>Starting Point *</span>
                  <input
                    type="text"
                    required
                    value={form.startingPoint}
                    onChange={e => setForm(f => ({ ...f, startingPoint: e.target.value }))}
                    className="adp-input w-full text-sm"
                  />
                </label>
                <label className="block space-y-1 text-xs font-medium">
                  <span>Destination *</span>
                  <input
                    type="text"
                    required
                    value={form.destination}
                    onChange={e => setForm(f => ({ ...f, destination: e.target.value }))}
                    className="adp-input w-full text-sm"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <label className="block space-y-1 text-xs font-medium">
                  <span>Transport</span>
                  <select
                    value={form.transportType}
                    onChange={e =>
                      setForm(f => ({ ...f, transportType: e.target.value as WholesaleTransportType }))
                    }
                    className="adp-input w-full text-xs"
                  >
                    {Object.entries(TRANSPORT_TYPE_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block space-y-1 text-xs font-medium">
                  <span>Distance (km)</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={form.estimatedDistanceKm}
                    onChange={e => setForm(f => ({ ...f, estimatedDistanceKm: e.target.value }))}
                    className="adp-input w-full text-xs font-mono-num"
                  />
                </label>
                <label className="block space-y-1 text-xs font-medium">
                  <span>Time (min)</span>
                  <input
                    type="number"
                    min="0"
                    value={form.travelTimeMinutes}
                    onChange={e => setForm(f => ({ ...f, travelTimeMinutes: e.target.value }))}
                    className="adp-input w-full text-xs font-mono-num"
                  />
                </label>
                <label className="block space-y-1 text-xs font-medium">
                  <span>Est. Fare ({currencySymbol})</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={form.estimatedTransportCost}
                    onChange={e => setForm(f => ({ ...f, estimatedTransportCost: e.target.value }))}
                    className="adp-input w-full text-xs font-mono-num"
                  />
                </label>
              </div>

              <label className="block space-y-1 text-xs font-medium">
                <span>Step-by-Step Instructions</span>
                <textarea
                  rows={3}
                  value={form.stepByStepInstructions}
                  onChange={e => setForm(f => ({ ...f, stepByStepInstructions: e.target.value }))}
                  placeholder="Optional local transfer stops and directions..."
                  className="adp-input w-full text-sm"
                />
              </label>

              <label className="block space-y-1 text-xs font-medium">
                <span>Notes</span>
                <textarea
                  rows={2}
                  value={form.notes}
                  onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
                  placeholder="Traffic tips, best departure hours..."
                  className="adp-input w-full text-sm"
                />
              </label>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--border-color,#E2E8F0)]">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="ptv-btn ptv-btn-outline px-4 py-2 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="ptv-btn ptv-btn-primary px-4 py-2 text-xs disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save Route'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="adp-card w-full max-w-sm p-6 space-y-4">
            <h3 className="text-base font-semibold">Delete Route?</h3>
            <p className="text-xs text-[var(--text-secondary,#475569)]">
              Remove <strong>{deleteTarget.routeName}</strong> permanently?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="ptv-btn ptv-btn-outline px-3.5 py-2 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleDeleteRoute}
                className="ptv-btn bg-rose-600 text-white hover:bg-rose-700 px-3.5 py-2 text-xs rounded-lg"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
