/**
 * PROTIVA Master Design System — Global Design Tokens
 * Single source of truth for colors, typography, spacing, radii, shadows,
 * icon sizes, animations, and responsive breakpoints across all modules.
 */

export const DESIGN_TOKENS = Object.freeze({
  colors: {
    primary: '#1D4ED8', // Royal Blue
    primaryHover: '#1E40AF',
    primarySoft: '#EFF6FF',
    primaryBorder: '#BFDBFE',

    secondary: '#101B3F', // Navy Blue
    secondaryDeep: '#0A122C',
    secondaryElevated: '#172756',
    secondaryBorder: '#243B70',

    accent: '#06B6D4', // Cyan
    accentHover: '#0891B2',
    accentSoft: '#ECFEFF',
    accentBorder: '#A5F3FC',

    brandGold: '#FF9D32',

    background: '#F3F7FD', // Soft White / Light Blue
    backgroundDark: '#0A122C',

    surface: '#FFFFFF',
    surfaceMuted: '#F8FAFC',
    surfaceTint: '#EFF6FF',
    surfaceDark: '#101B3F',
    surfaceMutedDark: '#172855',

    text: '#0F172A', // Dark Navy
    textSecondary: '#475569',
    textMuted: '#64748B',
    textDark: '#F8FAFC',
    textSecondaryDark: '#CBD5E1',

    border: '#DCE6F5',
    borderDark: '#243B70',

    success: '#16A34A',
    successSoft: '#DCFCE7',
    warning: '#F59E0B',
    warningSoft: '#FEF3C7',
    danger: '#DC2626',
    dangerSoft: '#FEE2E2',
    info: '#2563EB',
    infoSoft: '#DBEAFE',
  },

  typography: {
    fontFamilySans:
      "'Plus Jakarta Sans', 'Hind Siliguri', 'Noto Sans Bengali', 'Segoe UI', Tahoma, Arial, system-ui, -apple-system, sans-serif",
    fontFamilyBangla:
      "'Noto Sans Bengali', 'Hind Siliguri', 'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
    fontFamilyMono:
      "'JetBrains Mono', 'Noto Sans Bengali', 'Hind Siliguri', 'Consolas', monospace",
    scale: {
      display: 'clamp(1.75rem, 2.5vw, 2.5rem)',
      h1: '1.375rem', // 22px
      h2: '1.125rem', // 18px
      h3: '0.9375rem', // 15px
      body: '0.875rem', // 14px
      sm: '0.8125rem', // 13px
      xs: '0.75rem', // 12px
      caption: '0.6875rem', // 11px
    },
    weights: {
      regular: 400,
      medium: 500,
      semibold: 600,
      bold: 700,
      extrabold: 800,
    },
  },

  spacing: {
    1: '0.25rem', // 4px
    2: '0.5rem', // 8px
    3: '0.75rem', // 12px
    4: '1rem', // 16px
    5: '1.25rem', // 20px
    6: '1.5rem', // 24px
    8: '2rem', // 32px
    10: '2.5rem', // 40px
    12: '3rem', // 48px
  },

  radii: {
    sm: '8px',
    md: '10px',
    lg: '14px',
    xl: '18px',
    full: '9999px',
  },

  shadows: {
    xs: '0 1px 2px rgba(16, 27, 63, 0.04)',
    card: '0 1px 3px rgba(16, 27, 63, 0.06), 0 1px 2px rgba(29, 78, 216, 0.04)',
    elevated: '0 10px 25px -5px rgba(16, 27, 63, 0.10), 0 4px 10px -2px rgba(29, 78, 216, 0.06)',
    modal: '0 24px 48px -12px rgba(10, 18, 44, 0.28)',
  },

  iconSizes: {
    xs: 14,
    sm: 16,
    md: 18,
    lg: 20,
    xl: 24,
    header: 38,
    card: 42,
    empty: 52,
  },

  animation: {
    easeStandard: 'cubic-bezier(0.16, 1, 0.3, 1)',
    durationFast: '140ms',
    durationNormal: '200ms',
    durationSlow: '280ms',
  },

  breakpoints: {
    mobileMax: 767,
    tabletMin: 768,
    tabletMax: 1199,
    desktopMin: 1200,
    desktopXL: 1366,
    desktopFull: 1440,
  },
} as const);

export type DesignTone =
  | 'primary'
  | 'navy'
  | 'cyan'
  | 'success'
  | 'warning'
  | 'danger'
  | 'info'
  | 'neutral';

export const TONE_CLASSES: Record<
  DesignTone,
  {
    surface: string;
    border: string;
    text: string;
    mutedText: string;
    iconBg: string;
    badge: string;
  }
> = {
  primary: {
    surface: 'bg-white dark:bg-[#101B3F]',
    border: 'border-[#BFDBFE] dark:border-[#1D4ED8]/45',
    text: 'text-[#1D4ED8] dark:text-[#60A5FA]',
    mutedText: 'text-[#1E40AF]/80 dark:text-[#93C5FD]',
    iconBg: 'bg-[#EFF6FF] dark:bg-[#1D4ED8]/20 text-[#1D4ED8] dark:text-[#60A5FA]',
    badge: 'bg-[#EFF6FF] text-[#1D4ED8] border-[#BFDBFE] dark:bg-[#1D4ED8]/25 dark:text-[#93C5FD] dark:border-[#1D4ED8]/50',
  },
  navy: {
    surface: 'bg-white dark:bg-[#101B3F]',
    border: 'border-[#DCE6F5] dark:border-[#243B70]',
    text: 'text-[#101B3F] dark:text-white',
    mutedText: 'text-[#475569] dark:text-slate-300',
    iconBg: 'bg-[#101B3F]/8 dark:bg-[#243B70]/60 text-[#101B3F] dark:text-white',
    badge: 'bg-[#101B3F]/10 text-[#101B3F] border-[#101B3F]/20 dark:bg-[#243B70]/60 dark:text-slate-100 dark:border-[#243B70]',
  },
  cyan: {
    surface: 'bg-white dark:bg-[#101B3F]',
    border: 'border-[#A5F3FC] dark:border-[#06B6D4]/40',
    text: 'text-[#0891B2] dark:text-[#22D3EE]',
    mutedText: 'text-[#0E7490]/85 dark:text-[#67E8F9]',
    iconBg: 'bg-[#ECFEFF] dark:bg-[#06B6D4]/20 text-[#0891B2] dark:text-[#22D3EE]',
    badge: 'bg-[#ECFEFF] text-[#0E7490] border-[#A5F3FC] dark:bg-[#06B6D4]/20 dark:text-[#67E8F9] dark:border-[#06B6D4]/40',
  },
  success: {
    surface: 'bg-white dark:bg-[#101B3F]',
    border: 'border-emerald-200 dark:border-emerald-500/40',
    text: 'text-[#16A34A] dark:text-emerald-400',
    mutedText: 'text-emerald-700/85 dark:text-emerald-300',
    iconBg: 'bg-emerald-50 dark:bg-emerald-500/20 text-[#16A34A] dark:text-emerald-400',
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-700/50',
  },
  warning: {
    surface: 'bg-white dark:bg-[#101B3F]',
    border: 'border-amber-200 dark:border-amber-500/40',
    text: 'text-[#D97706] dark:text-amber-400',
    mutedText: 'text-amber-800/85 dark:text-amber-300',
    iconBg: 'bg-amber-50 dark:bg-amber-500/20 text-[#D97706] dark:text-amber-400',
    badge: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-700/50',
  },
  danger: {
    surface: 'bg-white dark:bg-[#101B3F]',
    border: 'border-rose-200 dark:border-rose-500/40',
    text: 'text-[#DC2626] dark:text-rose-400',
    mutedText: 'text-rose-700/85 dark:text-rose-300',
    iconBg: 'bg-rose-50 dark:bg-rose-500/20 text-[#DC2626] dark:text-rose-400',
    badge: 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/60 dark:text-rose-300 dark:border-rose-700/50',
  },
  info: {
    surface: 'bg-white dark:bg-[#101B3F]',
    border: 'border-blue-200 dark:border-blue-500/40',
    text: 'text-[#2563EB] dark:text-sky-400',
    mutedText: 'text-blue-700/85 dark:text-sky-300',
    iconBg: 'bg-blue-50 dark:bg-blue-500/20 text-[#2563EB] dark:text-sky-400',
    badge: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/60 dark:text-sky-300 dark:border-blue-700/50',
  },
  neutral: {
    surface: 'bg-white dark:bg-[#101B3F]',
    border: 'border-[#DCE6F5] dark:border-[#243B70]',
    text: 'text-[#0F172A] dark:text-white',
    mutedText: 'text-[#475569] dark:text-slate-400',
    iconBg: 'bg-slate-100 dark:bg-[#172855] text-[#475569] dark:text-slate-300',
    badge: 'bg-slate-100 text-slate-700 border-slate-200 dark:bg-[#172855] dark:text-slate-300 dark:border-[#243B70]',
  },
};
