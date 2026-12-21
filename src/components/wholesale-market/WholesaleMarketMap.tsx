import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  APIProvider,
  Map as GoogleMap,
  AdvancedMarker,
  Pin,
  InfoWindow,
  useAdvancedMarkerRef,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { ExternalLink, MapPin, Navigation, AlertTriangle } from 'lucide-react';
import type { WholesaleMarket, WholesaleTransportType } from '../../types/wholesaleMarket';
import {
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsLocationUrl,
  isValidCoordinates,
  mapTransportToSdkTravelMode,
} from '../../utils/wholesaleMarketUtils';

// Default center for Bangladesh overview when no market coordinates are saved yet
const BANGLADESH_DEFAULT_CENTER = { lat: 23.685, lng: 90.3563 };

function getBrowserMapsApiKey(): string {
  const key = String((import.meta as any).env?.VITE_GOOGLE_MAPS_API_KEY || '').trim();
  return key;
}

interface LatLngLiteral {
  lat: number;
  lng: number;
}

interface PolylineLike {
  getMap: () => unknown;
  setMap: (map: unknown | null) => void;
  setOptions: (opts: { strokeColor?: string; strokeWeight?: number }) => void;
}

interface RouteOverlayProps {
  origin: string | LatLngLiteral;
  destination: string | LatLngLiteral;
  travelMode: 'DRIVING' | 'TRANSIT' | 'WALKING';
  onRouteSummary?: (summary: { distanceKm: number; durationMin: number } | null) => void;
  onError?: (msg: string | null) => void;
}

function serializeEndpoint(ep: string | LatLngLiteral): string {
  if (typeof ep === 'string') return ep.trim();
  if (ep && typeof ep.lat === 'number' && typeof ep.lng === 'number') {
    return `${ep.lat},${ep.lng}`;
  }
  return '';
}

const ModernRouteOverlay: React.FC<RouteOverlayProps> = ({
  origin,
  destination,
  travelMode,
  onRouteSummary,
  onError,
}) => {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<PolylineLike[]>([]);
  const lastFetchedKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef<{ key: string; promise: Promise<any> } | null>(null);
  const originRef = useRef(origin);
  const destinationRef = useRef(destination);
  const onSummaryRef = useRef(onRouteSummary);
  const onErrorRef = useRef(onError);

  useEffect(() => {
    originRef.current = origin;
    destinationRef.current = destination;
    onSummaryRef.current = onRouteSummary;
    onErrorRef.current = onError;
  });

  const originKey = serializeEndpoint(origin);
  const destinationKey = serializeEndpoint(destination);

  useEffect(() => {
    if (!originKey || !destinationKey) {
      polylinesRef.current.forEach(p => p.setMap(null));
      polylinesRef.current = [];
      lastFetchedKeyRef.current = null;
      inFlightRef.current = null;
      onSummaryRef.current?.(null);
      onErrorRef.current?.(null);
      return;
    }

    if (!routesLib || !map) return;

    const requestKey = `${originKey}->${destinationKey}:${travelMode}`;
    if (lastFetchedKeyRef.current === requestKey) {
      polylinesRef.current.forEach(p => {
        if (p.getMap() !== map) p.setMap(map);
      });
      return;
    }

    let cancelled = false;
    let activePromise: Promise<any>;

    if (inFlightRef.current?.key === requestKey) {
      activePromise = inFlightRef.current.promise;
    } else {
      polylinesRef.current.forEach(p => p.setMap(null));
      polylinesRef.current = [];
      lastFetchedKeyRef.current = null;

      const request = {
        origin: originRef.current,
        destination: destinationRef.current,
        travelMode,
        fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
      };

      activePromise = (routesLib as any).Route.computeRoutes(request);
      inFlightRef.current = { key: requestKey, promise: activePromise };
    }

    onErrorRef.current?.(null);

    activePromise
      .then(({ routes }: { routes?: any[] }) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;

        if (!routes || routes.length === 0) {
          onSummaryRef.current?.(null);
          onErrorRef.current?.('No route found between the selected locations.');
          return;
        }

        const primaryRoute = routes[0];
        if (typeof primaryRoute.createPolylines === 'function') {
          const newPolylines: PolylineLike[] = primaryRoute.createPolylines();
          newPolylines.forEach((polyline: PolylineLike) => {
            polyline.setOptions({
              strokeColor: '#1D4ED8',
              strokeWeight: 5,
            });
            polyline.setMap(map);
          });
          polylinesRef.current = newPolylines;
        }

        if (primaryRoute.viewport) {
          map.fitBounds(primaryRoute.viewport);
        }

        const distMeters = Number(primaryRoute.distanceMeters || 0);
        const durMillis = Number(primaryRoute.durationMillis || 0);
        if (distMeters > 0 || durMillis > 0) {
          onSummaryRef.current?.({
            distanceKm: Math.round((distMeters / 1000) * 10) / 10,
            durationMin: Math.max(1, Math.round(durMillis / 60000)),
          });
        } else {
          onSummaryRef.current?.(null);
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;
        const msg = err instanceof Error ? err.message : String(err || '');
        if (
          msg.includes('RESOURCE_EXHAUSTED') ||
          msg.includes('OVER_QUERY_LIMIT') ||
          msg.includes('Quota') ||
          msg.includes('429')
        ) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        onSummaryRef.current?.(null);
        onErrorRef.current?.(
          'Live route preview unavailable. Use the Google Maps Directions link below.'
        );
      });

    return () => {
      cancelled = true;
    };
  }, [routesLib, map, originKey, destinationKey, travelMode]);

  useEffect(() => {
    return () => {
      polylinesRef.current.forEach(p => p.setMap(null));
      polylinesRef.current = [];
    };
  }, []);

  return null;
};

interface MarketPinMarkerProps {
  market: WholesaleMarket;
  selected?: boolean;
  onSelect?: (market: WholesaleMarket) => void;
}

const MarketPinMarker: React.FC<MarketPinMarkerProps> = ({ market, selected, onSelect }) => {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const [open, setOpen] = useState(Boolean(selected));

  useEffect(() => {
    if (selected) setOpen(true);
  }, [selected]);

  if (!isValidCoordinates(market.latitude, market.longitude)) return null;
  const position = { lat: market.latitude as number, lng: market.longitude as number };
  const mapsUrl = buildGoogleMapsLocationUrl(market);
  const dirUrl = buildGoogleMapsDirectionsUrl({ destination: position });

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={position}
        title={market.name}
        onClick={() => {
          setOpen(true);
          onSelect?.(market);
        }}
      >
        <Pin
          background={selected ? '#1D4ED8' : '#087F8C'}
          borderColor="#FFFFFF"
          glyphColor="#FFFFFF"
          scale={selected ? 1.2 : 1.0}
        />
      </AdvancedMarker>
      {open && marker && (
        <InfoWindow
          anchor={marker}
          maxWidth={260}
          onCloseClick={() => setOpen(false)}
        >
          <div className="text-slate-900 space-y-1.5 p-0.5">
            <div className="font-bold text-sm leading-tight">{market.name}</div>
            <div className="text-xs text-slate-600">{market.fullAddress}</div>
            <div className="text-[11px] text-slate-500">
              {market.district}, {market.division}
            </div>
            <div className="flex items-center gap-3 pt-1">
              {mapsUrl && (
                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs font-semibold text-blue-700 hover:underline inline-flex items-center gap-1"
                >
                  Open Map
                </a>
              )}
              <a
                href={dirUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-semibold text-teal-700 hover:underline inline-flex items-center gap-1"
              >
                Directions
              </a>
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
};

export interface WholesaleMarketMapProps {
  markets: WholesaleMarket[];
  selectedMarketId?: string | null;
  onSelectMarket?: (market: WholesaleMarket) => void;
  routeOrigin?: string | { lat: number; lng: number } | null;
  routeDestination?: string | { lat: number; lng: number } | null;
  routeTransportType?: WholesaleTransportType;
  heightClassName?: string;
  onRouteSummary?: (summary: { distanceKm: number; durationMin: number } | null) => void;
  onRouteError?: (err: string | null) => void;
}

export const WholesaleMarketMap: React.FC<WholesaleMarketMapProps> = ({
  markets,
  selectedMarketId,
  onSelectMarket,
  routeOrigin,
  routeDestination,
  routeTransportType = 'car',
  heightClassName = 'h-[360px]',
  onRouteSummary,
  onRouteError,
}) => {
  const apiKey = getBrowserMapsApiKey();
  const mappedMarkets = useMemo(
    () => markets.filter(m => isValidCoordinates(m.latitude, m.longitude)),
    [markets]
  );

  const selectedMarket = useMemo(
    () => mappedMarkets.find(m => m.id === selectedMarketId) || mappedMarkets[0] || null,
    [mappedMarkets, selectedMarketId]
  );

  const defaultCenter = selectedMarket
    ? { lat: selectedMarket.latitude as number, lng: selectedMarket.longitude as number }
    : BANGLADESH_DEFAULT_CENTER;

  const defaultZoom = selectedMarket ? 13 : 7;

  if (!apiKey) {
    return (
      <div
        className={`${heightClassName} w-full rounded-xl border border-[var(--border-color,#DCE6F5)] bg-[var(--bg-surface-muted,#F8FAFC)] flex flex-col items-center justify-center p-6 text-center gap-3`}
      >
        <div className="w-11 h-11 rounded-xl bg-amber-500/15 text-amber-600 flex items-center justify-center">
          <AlertTriangle className="w-5 h-5" />
        </div>
        <div className="space-y-1 max-w-md">
          <p className="text-sm font-semibold text-[var(--text-primary,#0F172A)]">
            Interactive Google Map Not Configured
          </p>
          <p className="text-xs text-[var(--text-secondary,#475569)]">
            Set <code className="font-mono-num">VITE_GOOGLE_MAPS_API_KEY</code> in your environment to display the live interactive map. External Google Maps links remain available below.
          </p>
        </div>
        {selectedMarket && (
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {buildGoogleMapsLocationUrl(selectedMarket) && (
              <a
                href={buildGoogleMapsLocationUrl(selectedMarket)!}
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
              href={buildGoogleMapsDirectionsUrl({
                origin: routeOrigin || undefined,
                destination: {
                  lat: selectedMarket.latitude as number,
                  lng: selectedMarket.longitude as number,
                },
                transportType: routeTransportType,
              })}
              target="_blank"
              rel="noopener noreferrer"
              className="ptv-btn ptv-btn-primary px-3 py-1.5 text-xs"
            >
              <Navigation className="w-3.5 h-3.5" />
              <span>Get Directions</span>
            </a>
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className={`${heightClassName} w-full rounded-xl overflow-hidden border border-[var(--border-color,#DCE6F5)] bg-[var(--bg-surface-muted,#F8FAFC)] relative`}
    >
      <APIProvider
        apiKey={apiKey}
        libraries={['marker', 'routes']}
        language="en"
        region="BD"
      >
        <GoogleMap
          mapId="DEMO_MAP_ID"
          internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
          defaultCenter={defaultCenter}
          defaultZoom={defaultZoom}
          gestureHandling="greedy"
          streetViewControl={false}
          mapTypeControl={false}
          className="w-full h-full"
        >
          {mappedMarkets.map(market => (
            <MarketPinMarker
              key={market.id}
              market={market}
              selected={market.id === selectedMarketId}
              onSelect={onSelectMarket}
            />
          ))}
          {routeOrigin && routeDestination && (
            <ModernRouteOverlay
              origin={routeOrigin}
              destination={routeDestination}
              travelMode={mapTransportToSdkTravelMode(routeTransportType)}
              onRouteSummary={onRouteSummary}
              onError={onRouteError}
            />
          )}
        </GoogleMap>
      </APIProvider>
    </div>
  );
};
