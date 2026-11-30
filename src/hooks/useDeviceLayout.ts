import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';

export type DeviceType = 'mobile' | 'tablet' | 'desktop';
export type OrientationType = 'portrait' | 'landscape';

export interface DeviceLayoutState {
  deviceType: DeviceType;
  isMobile: boolean;
  isTablet: boolean;
  isDesktop: boolean;
  orientation: OrientationType;
  isPortrait: boolean;
  isLandscape: boolean;
  isTouch: boolean;
  isStandalone: boolean;
  viewport: {
    width: number;
    height: number;
  };
}

export const DEVICE_BREAKPOINTS = {
  mobileMax: 767,
  tabletMin: 768,
  tabletMax: 1199,
  desktopMin: 1200,
} as const;

export function classifyDeviceType(width: number): DeviceType {
  if (width < DEVICE_BREAKPOINTS.tabletMin) return 'mobile';
  if (width < DEVICE_BREAKPOINTS.desktopMin) return 'tablet';
  return 'desktop';
}

function readDeviceMetrics(): DeviceLayoutState {
  if (typeof window === 'undefined') {
    return {
      deviceType: 'desktop',
      isMobile: false,
      isTablet: false,
      isDesktop: true,
      orientation: 'landscape',
      isPortrait: false,
      isLandscape: true,
      isTouch: false,
      isStandalone: false,
      viewport: { width: 1280, height: 800 },
    };
  }

  const width = window.innerWidth || document.documentElement?.clientWidth || 1280;
  const height = window.innerHeight || document.documentElement?.clientHeight || 800;
  const deviceType = classifyDeviceType(width);
  const orientation: OrientationType = height >= width ? 'portrait' : 'landscape';

  const coarsePointer =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)').matches || window.matchMedia('(any-pointer: coarse)').matches
      : false;
  const isTouch = coarsePointer || (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0);

  const isStandalone =
    (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches) ||
    Boolean((navigator as { standalone?: boolean } | undefined)?.standalone);

  return {
    deviceType,
    isMobile: deviceType === 'mobile',
    isTablet: deviceType === 'tablet',
    isDesktop: deviceType === 'desktop',
    orientation,
    isPortrait: orientation === 'portrait',
    isLandscape: orientation === 'landscape',
    isTouch,
    isStandalone,
    viewport: { width, height },
  };
}

const DeviceLayoutContext = createContext<DeviceLayoutState | null>(null);

export const DeviceLayoutProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<DeviceLayoutState>(() => readDeviceMetrics());

  useEffect(() => {
    if (typeof window === 'undefined') return;

    let rafId: number | null = null;

    const syncMetrics = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
      rafId = window.requestAnimationFrame(() => {
        const next = readDeviceMetrics();
        setState(prev => {
          if (
            prev.deviceType === next.deviceType &&
            prev.orientation === next.orientation &&
            prev.isTouch === next.isTouch &&
            prev.isStandalone === next.isStandalone &&
            prev.viewport.width === next.viewport.width &&
            prev.viewport.height === next.viewport.height
          ) {
            return prev;
          }
          return next;
        });
      });
    };

    const mqlMobile = window.matchMedia(`(max-width: ${DEVICE_BREAKPOINTS.mobileMax}px)`);
    const mqlTablet = window.matchMedia(
      `(min-width: ${DEVICE_BREAKPOINTS.tabletMin}px) and (max-width: ${DEVICE_BREAKPOINTS.tabletMax}px)`
    );
    const mqlOrientation = window.matchMedia('(orientation: portrait)');
    const mqlPointer = window.matchMedia('(pointer: coarse)');
    const mqlStandalone = window.matchMedia('(display-mode: standalone)');

    const attachMql = (mql: MediaQueryList) => {
      if (typeof mql.addEventListener === 'function') {
        mql.addEventListener('change', syncMetrics);
        return () => mql.removeEventListener('change', syncMetrics);
      }
      // Fallback for older browsers
      mql.addListener?.(syncMetrics);
      return () => mql.removeListener?.(syncMetrics);
    };

    const detachList = [
      attachMql(mqlMobile),
      attachMql(mqlTablet),
      attachMql(mqlOrientation),
      attachMql(mqlPointer),
      attachMql(mqlStandalone),
    ];

    window.addEventListener('resize', syncMetrics, { passive: true });
    window.addEventListener('orientationchange', syncMetrics, { passive: true });

    syncMetrics();

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      detachList.forEach(fn => fn());
      window.removeEventListener('resize', syncMetrics);
      window.removeEventListener('orientationchange', syncMetrics);
    };
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.dataset.deviceLayout = state.deviceType;
    root.dataset.orientation = state.orientation;
    root.dataset.touch = state.isTouch ? 'true' : 'false';
    root.dataset.standalone = state.isStandalone ? 'true' : 'false';
  }, [state.deviceType, state.orientation, state.isTouch, state.isStandalone]);

  const memoized = useMemo(() => state, [state]);

  return React.createElement(DeviceLayoutContext.Provider, { value: memoized }, children);
};

export function useDeviceLayout(): DeviceLayoutState {
  const ctx = useContext(DeviceLayoutContext);
  const [fallbackState, setFallbackState] = useState<DeviceLayoutState>(() => readDeviceMetrics());

  useEffect(() => {
    if (ctx || typeof window === 'undefined') return;
    const onResize = () => setFallbackState(readDeviceMetrics());
    window.addEventListener('resize', onResize, { passive: true });
    window.addEventListener('orientationchange', onResize, { passive: true });
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('orientationchange', onResize);
    };
  }, [ctx]);

  return ctx || fallbackState;
}
