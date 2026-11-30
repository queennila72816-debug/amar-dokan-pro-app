import { DeviceLayoutState } from '../../hooks/useDeviceLayout';

export interface AdaptiveShellClasses {
  rootClass: string;
  bodyClass: string;
  mainClass: string;
  containerClass: string;
  showBottomNav: boolean;
  sidebarVariant: 'mobile-drawer' | 'tablet-drawer' | 'tablet-rail' | 'desktop-persistent';
}

export const MOBILE_LAYOUT_CONFIG: Omit<AdaptiveShellClasses, 'showBottomNav' | 'sidebarVariant'> = {
  rootClass:
    'h-screen supports-[height:100dvh]:h-dvh overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)] flex flex-col transition-colors duration-200',
  bodyClass: 'flex-1 flex min-h-0 min-w-0 overflow-hidden relative',
  mainClass:
    'flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain px-3 pt-3 adp-main-mobile-pad',
  containerClass: 'w-full min-w-0 mx-auto',
};

export function resolveMobileLayoutClasses(platformViewActive: boolean): AdaptiveShellClasses {
  return {
    ...MOBILE_LAYOUT_CONFIG,
    mainClass: platformViewActive
      ? 'flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain p-3 adp-safe-bottom'
      : MOBILE_LAYOUT_CONFIG.mainClass,
    showBottomNav: !platformViewActive,
    sidebarVariant: 'mobile-drawer',
  };
}

export function isMobileDevice(layout: DeviceLayoutState): boolean {
  return layout.deviceType === 'mobile';
}
