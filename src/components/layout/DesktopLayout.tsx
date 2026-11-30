import { AdaptiveShellClasses } from './MobileLayout';

export const DESKTOP_LAYOUT_CONFIG: Omit<AdaptiveShellClasses, 'showBottomNav' | 'sidebarVariant'> = {
  rootClass:
    'h-screen supports-[height:100dvh]:h-dvh overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)] flex flex-col transition-colors duration-200',
  bodyClass: 'flex-1 flex min-h-0 min-w-0 overflow-hidden',
  mainClass:
    'flex-1 min-w-0 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain p-5 min-[1200px]:p-6',
  containerClass: 'max-w-[1600px] mx-auto w-full min-w-0',
};

export function resolveDesktopLayoutClasses(): AdaptiveShellClasses {
  return {
    ...DESKTOP_LAYOUT_CONFIG,
    showBottomNav: false,
    sidebarVariant: 'desktop-persistent',
  };
}
