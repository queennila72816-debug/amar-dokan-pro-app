import { DeviceLayoutState } from '../../hooks/useDeviceLayout';
import { AdaptiveShellClasses } from './MobileLayout';

export const TABLET_LAYOUT_CONFIG: Omit<AdaptiveShellClasses, 'showBottomNav' | 'sidebarVariant'> = {
  rootClass:
    'h-screen supports-[height:100dvh]:h-dvh overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)] flex flex-col transition-colors duration-200',
  bodyClass: 'flex-1 flex min-h-0 min-w-0 overflow-hidden relative',
  mainClass:
    'flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain p-4 md:p-5',
  containerClass: 'max-w-[1160px] mx-auto w-full min-w-0',
};

/**
 * Tablet layout spans 768px-1199px:
 * - Portrait or narrow tablets (<1024px): slide-over drawer so the full tablet width belongs to content
 * - Landscape tablets (1024px-1199px landscape): persistent compact 76px icon rail + expandable drawer
 */
export function resolveTabletLayoutClasses(
  layout: DeviceLayoutState,
  platformViewActive: boolean
): AdaptiveShellClasses {
  const useLandscapeRail =
    !platformViewActive && layout.orientation === 'landscape' && layout.viewport.width >= 1024;

  return {
    ...TABLET_LAYOUT_CONFIG,
    showBottomNav: false,
    sidebarVariant: useLandscapeRail ? 'tablet-rail' : 'tablet-drawer',
  };
}
