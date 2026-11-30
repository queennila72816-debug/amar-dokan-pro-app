import React, { useId } from 'react';

export type ProtivaIconModuleId =
  | 'dashboard'
  | 'products'
  | 'pos'
  | 'barcodes'
  | 'customers'
  | 'purchases'
  | 'inventory'
  | 'reports'
  | 'employees'
  | 'settings'
  | 'combos'
  | 'pricing-calculator'
  | 'accounts'
  | 'suppliers'
  | 'store-info'
  | 'branches'
  | 'invoice'
  | 'sales'
  | 'due-management'
  | 'installments'
  | 'returns'
  | 'notifications'
  | 'activity-center'
  | 'voice-assistant'
  | 'scanner'
  | 'catalog'
  | 'reorder'
  | 'users'
  | 'sellers'
  | 'billing'
  | 'platform-console';

export type ProtivaIconSizePreset = 'action' | 'sidebar' | 'header' | 'card' | 'empty';

export interface ProtivaIconMeta {
  id: ProtivaIconModuleId;
  label: string;
  accentHex: string;
  pastelBgLight: string;
  pastelBgDark: string;
  borderLight: string;
  borderDark: string;
}

const SIZE_MAP: Record<ProtivaIconSizePreset, number> = {
  action: 19,   // 18-20px action icons
  sidebar: 22,  // 20-24px sidebar icons
  header: 36,   // module headers
  card: 40,     // 32-44px dashboard card icons
  empty: 52,    // empty state illustrations
};

export const PROTIVA_2D_ICON_META: Record<ProtivaIconModuleId, ProtivaIconMeta> = {
  dashboard: {
    id: 'dashboard',
    label: 'Dashboard',
    accentHex: '#4F46E5',
    pastelBgLight: '#EEF2FF',
    pastelBgDark: 'rgba(79, 70, 229, 0.22)',
    borderLight: '#C7D2FE',
    borderDark: 'rgba(129, 140, 248, 0.35)',
  },
  products: {
    id: 'products',
    label: 'Products',
    accentHex: '#6366F1',
    pastelBgLight: '#EEF2FF',
    pastelBgDark: 'rgba(99, 102, 241, 0.22)',
    borderLight: '#C7D2FE',
    borderDark: 'rgba(165, 180, 252, 0.35)',
  },
  pos: {
    id: 'pos',
    label: 'Sales POS',
    accentHex: '#0D9488',
    pastelBgLight: '#CCFBF1',
    pastelBgDark: 'rgba(13, 148, 136, 0.24)',
    borderLight: '#99F6E4',
    borderDark: 'rgba(45, 212, 191, 0.38)',
  },
  barcodes: {
    id: 'barcodes',
    label: 'Barcode & Label Studio',
    accentHex: '#0284C7',
    pastelBgLight: '#E0F2FE',
    pastelBgDark: 'rgba(2, 132, 199, 0.22)',
    borderLight: '#BAE6FD',
    borderDark: 'rgba(56, 189, 248, 0.35)',
  },
  customers: {
    id: 'customers',
    label: 'Customers',
    accentHex: '#0891B2',
    pastelBgLight: '#CFFAFE',
    pastelBgDark: 'rgba(8, 145, 178, 0.22)',
    borderLight: '#A5F3FC',
    borderDark: 'rgba(34, 211, 238, 0.35)',
  },
  purchases: {
    id: 'purchases',
    label: 'Purchase',
    accentHex: '#2563EB',
    pastelBgLight: '#DBEAFE',
    pastelBgDark: 'rgba(37, 99, 235, 0.22)',
    borderLight: '#BFDBFE',
    borderDark: 'rgba(96, 165, 250, 0.35)',
  },
  inventory: {
    id: 'inventory',
    label: 'Stock & Inventory',
    accentHex: '#7C3AED',
    pastelBgLight: '#EDE9FE',
    pastelBgDark: 'rgba(124, 58, 237, 0.22)',
    borderLight: '#DDD6FE',
    borderDark: 'rgba(167, 139, 250, 0.35)',
  },
  reports: {
    id: 'reports',
    label: 'Reports & Analytics',
    accentHex: '#059669',
    pastelBgLight: '#D1FAE5',
    pastelBgDark: 'rgba(5, 150, 105, 0.22)',
    borderLight: '#A7F3D0',
    borderDark: 'rgba(52, 211, 153, 0.35)',
  },
  employees: {
    id: 'employees',
    label: 'Employees & Payroll',
    accentHex: '#0D9488',
    pastelBgLight: '#CCFBF1',
    pastelBgDark: 'rgba(13, 148, 136, 0.22)',
    borderLight: '#99F6E4',
    borderDark: 'rgba(45, 212, 191, 0.35)',
  },
  settings: {
    id: 'settings',
    label: 'Settings',
    accentHex: '#475569',
    pastelBgLight: '#F1F5F9',
    pastelBgDark: 'rgba(100, 116, 139, 0.26)',
    borderLight: '#CBD5E1',
    borderDark: 'rgba(148, 163, 184, 0.35)',
  },
  combos: {
    id: 'combos',
    label: 'Combo & Bundle Offers',
    accentHex: '#DB2777',
    pastelBgLight: '#FCE7F3',
    pastelBgDark: 'rgba(219, 39, 119, 0.22)',
    borderLight: '#FBCFE8',
    borderDark: 'rgba(244, 114, 182, 0.35)',
  },
  'pricing-calculator': {
    id: 'pricing-calculator',
    label: 'Smart Price Calculator',
    accentHex: '#087F8C',
    pastelBgLight: '#CCFBF1',
    pastelBgDark: 'rgba(8, 127, 140, 0.24)',
    borderLight: '#99F6E4',
    borderDark: 'rgba(94, 234, 212, 0.35)',
  },
  accounts: {
    id: 'accounts',
    label: 'Expense Records',
    accentHex: '#E11D48',
    pastelBgLight: '#FFE4E6',
    pastelBgDark: 'rgba(225, 29, 72, 0.22)',
    borderLight: '#FECDD3',
    borderDark: 'rgba(251, 113, 133, 0.35)',
  },
  suppliers: {
    id: 'suppliers',
    label: 'Suppliers',
    accentHex: '#4338CA',
    pastelBgLight: '#E0E7FF',
    pastelBgDark: 'rgba(67, 56, 202, 0.24)',
    borderLight: '#C7D2FE',
    borderDark: 'rgba(129, 140, 248, 0.35)',
  },
  'store-info': {
    id: 'store-info',
    label: 'Store Information',
    accentHex: '#EA580C',
    pastelBgLight: '#FFEDD5',
    pastelBgDark: 'rgba(234, 88, 12, 0.22)',
    borderLight: '#FED7AA',
    borderDark: 'rgba(251, 146, 60, 0.35)',
  },
  branches: {
    id: 'branches',
    label: 'Branches & Transfer',
    accentHex: '#D97706',
    pastelBgLight: '#FEF3C7',
    pastelBgDark: 'rgba(217, 119, 6, 0.22)',
    borderLight: '#FDE68A',
    borderDark: 'rgba(251, 191, 36, 0.35)',
  },
  invoice: {
    id: 'invoice',
    label: 'Invoice',
    accentHex: '#10B981',
    pastelBgLight: '#D1FAE5',
    pastelBgDark: 'rgba(16, 185, 129, 0.22)',
    borderLight: '#A7F3D0',
    borderDark: 'rgba(52, 211, 153, 0.35)',
  },
  sales: {
    id: 'sales',
    label: 'Sales & Invoices',
    accentHex: '#10B981',
    pastelBgLight: '#D1FAE5',
    pastelBgDark: 'rgba(16, 185, 129, 0.22)',
    borderLight: '#A7F3D0',
    borderDark: 'rgba(52, 211, 153, 0.35)',
  },
  'due-management': {
    id: 'due-management',
    label: 'Due Management',
    accentHex: '#D97706',
    pastelBgLight: '#FEF3C7',
    pastelBgDark: 'rgba(217, 119, 6, 0.24)',
    borderLight: '#FDE68A',
    borderDark: 'rgba(251, 191, 36, 0.38)',
  },
  installments: {
    id: 'installments',
    label: 'Installment Sales',
    accentHex: '#D97706',
    pastelBgLight: '#FEF3C7',
    pastelBgDark: 'rgba(217, 119, 6, 0.24)',
    borderLight: '#FDE68A',
    borderDark: 'rgba(251, 191, 36, 0.38)',
  },
  returns: {
    id: 'returns',
    label: 'Returns & Exchange',
    accentHex: '#E11D48',
    pastelBgLight: '#FFE4E6',
    pastelBgDark: 'rgba(225, 29, 72, 0.22)',
    borderLight: '#FECDD3',
    borderDark: 'rgba(251, 113, 133, 0.35)',
  },
  notifications: {
    id: 'notifications',
    label: 'Notifications',
    accentHex: '#F59E0B',
    pastelBgLight: '#FEF3C7',
    pastelBgDark: 'rgba(245, 158, 11, 0.22)',
    borderLight: '#FDE68A',
    borderDark: 'rgba(251, 191, 36, 0.38)',
  },
  'activity-center': {
    id: 'activity-center',
    label: 'Activity Center',
    accentHex: '#4F46E5',
    pastelBgLight: '#E0E7FF',
    pastelBgDark: 'rgba(79, 70, 229, 0.22)',
    borderLight: '#C7D2FE',
    borderDark: 'rgba(129, 140, 248, 0.35)',
  },
  'voice-assistant': {
    id: 'voice-assistant',
    label: 'Voice Assistant',
    accentHex: '#087F8C',
    pastelBgLight: '#CCFBF1',
    pastelBgDark: 'rgba(8, 127, 140, 0.24)',
    borderLight: '#99F6E4',
    borderDark: 'rgba(45, 212, 191, 0.38)',
  },
  scanner: {
    id: 'scanner',
    label: 'Barcode & QR Scanner',
    accentHex: '#0284C7',
    pastelBgLight: '#E0F2FE',
    pastelBgDark: 'rgba(2, 132, 199, 0.22)',
    borderLight: '#BAE6FD',
    borderDark: 'rgba(56, 189, 248, 0.35)',
  },
  catalog: {
    id: 'catalog',
    label: 'Apparel Photo Catalog',
    accentHex: '#9333EA',
    pastelBgLight: '#F3E8FF',
    pastelBgDark: 'rgba(147, 51, 234, 0.22)',
    borderLight: '#E9D5FF',
    borderDark: 'rgba(192, 132, 252, 0.35)',
  },
  reorder: {
    id: 'reorder',
    label: 'Smart Reorder Alerts',
    accentHex: '#EA580C',
    pastelBgLight: '#FFEDD5',
    pastelBgDark: 'rgba(234, 88, 12, 0.22)',
    borderLight: '#FED7AA',
    borderDark: 'rgba(251, 146, 60, 0.35)',
  },
  users: {
    id: 'users',
    label: 'User Roles & Permissions',
    accentHex: '#7C3AED',
    pastelBgLight: '#EDE9FE',
    pastelBgDark: 'rgba(124, 58, 237, 0.22)',
    borderLight: '#DDD6FE',
    borderDark: 'rgba(167, 139, 250, 0.35)',
  },
  sellers: {
    id: 'sellers',
    label: 'Seller Management',
    accentHex: '#0891B2',
    pastelBgLight: '#CFFAFE',
    pastelBgDark: 'rgba(8, 145, 178, 0.22)',
    borderLight: '#A5F3FC',
    borderDark: 'rgba(34, 211, 238, 0.35)',
  },
  billing: {
    id: 'billing',
    label: 'Plan & Support',
    accentHex: '#D97706',
    pastelBgLight: '#FEF3C7',
    pastelBgDark: 'rgba(217, 119, 6, 0.22)',
    borderLight: '#FDE68A',
    borderDark: 'rgba(251, 191, 36, 0.35)',
  },
  'platform-console': {
    id: 'platform-console',
    label: 'Platform Console',
    accentHex: '#4F46E5',
    pastelBgLight: '#E0E7FF',
    pastelBgDark: 'rgba(79, 70, 229, 0.24)',
    borderLight: '#C7D2FE',
    borderDark: 'rgba(129, 140, 248, 0.38)',
  },
};

export const ALL_PROTIVA_2D_MODULE_IDS = Object.keys(
  PROTIVA_2D_ICON_META
) as ProtivaIconModuleId[];

export function normalizeProtivaIconId(tabOrModule: string): ProtivaIconModuleId {
  const key = String(tabOrModule || '').trim().toLowerCase();
  if (key in PROTIVA_2D_ICON_META) {
    return key as ProtivaIconModuleId;
  }
  const aliases: Record<string, ProtivaIconModuleId> = {
    stock: 'inventory',
    pricing: 'pricing-calculator',
    due: 'due-management',
    dues: 'due-management',
    expense: 'accounts',
    expenses: 'accounts',
    store: 'store-info',
    shop: 'store-info',
    voice: 'voice-assistant',
    activity: 'activity-center',
    notification: 'notifications',
    barcode: 'barcodes',
    product: 'products',
    purchase: 'purchases',
    customer: 'customers',
    supplier: 'suppliers',
    employee: 'employees',
    report: 'reports',
    combo: 'combos',
    return: 'returns',
  };
  return aliases[key] || 'dashboard';
}

interface Module2DIconProps {
  moduleId: ProtivaIconModuleId | string;
  size?: ProtivaIconSizePreset | number;
  variant?: 'badge' | 'glass' | 'inline';
  className?: string;
  title?: string;
}

/**
 * Clean, modern, rounded 2D vector illustration icons for PROTIVA Retail ERP.
 * Designed for crisp WCAG readability across Light Mode & Dark Mode without external images.
 */
export const Module2DIcon: React.FC<Module2DIconProps> = ({
  moduleId,
  size = 'sidebar',
  variant = 'badge',
  className = '',
  title,
}) => {
  const uid = useId().replace(/:/g, '');
  const id = normalizeProtivaIconId(moduleId);
  const px = typeof size === 'number' ? size : SIZE_MAP[size] || 22;

  const showPlate = variant === 'badge';
  const showGlass = variant === 'glass';

  const gA = `p2d_a_${uid}`;
  const gB = `p2d_b_${uid}`;
  const gBg = `p2d_bg_${uid}`;

  const renderGlyph = () => {
    switch (id) {
      case 'dashboard':
        return (
          <>
            <defs>
              <linearGradient id={gBg} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#EEF2FF" />
                <stop offset="100%" stopColor="#E0E7FF" />
              </linearGradient>
              <linearGradient id={gA} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#6366F1" />
                <stop offset="100%" stopColor="#4338CA" />
              </linearGradient>
              <linearGradient id={gB} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#34D399" />
                <stop offset="100%" stopColor="#059669" />
              </linearGradient>
            </defs>
            {showPlate && <rect x="2" y="2" width="36" height="36" rx="11" fill={`url(#${gBg})`} />}
            <rect x="8" y="8" width="11" height="13" rx="3.2" fill={`url(#${gA})`} />
            <rect x="21" y="8" width="11" height="9" rx="3" fill="#F59E0B" />
            <rect x="21" y="19" width="11" height="13" rx="3.2" fill={`url(#${gB})`} />
            <rect x="8" y="23" width="11" height="9" rx="3" fill="#38BDF8" />
            <circle cx="13.5" cy="13" r="1.7" fill="#FFFFFF" fillOpacity="0.9" />
          </>
        );

      case 'products':
      case 'catalog':
        return (
          <>
            <defs>
              <linearGradient id={gBg} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#EEF2FF" />
                <stop offset="100%" stopColor="#F3E8FF" />
              </linearGradient>
              <linearGradient id={gA} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#818CF8" />
                <stop offset="100%" stopColor="#4F46E5" />
              </linearGradient>
            </defs>
            {showPlate && <rect x="2" y="2" width="36" height="36" rx="11" fill={`url(#${gBg})`} />}
            <rect x="8" y="13" width="24" height="19" rx="4" fill={`url(#${gA})`} />
            <path d="M10.5 8.5h19l3 5.5H7.5l3-5.5z" fill="#A5B4FC" />
            <rect x="17" y="8.5" width="6" height="13.5" rx="1.5" fill="#FBBF24" />
            <circle cx="27" cy="25" r="4.5" fill="#FB7185" stroke="#FFFFFF" strokeWidth="1.5" />
          </>
        );

      case 'pos':
        return (
          <>
            <defs>
              <linearGradient id={gBg} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#CCFBF1" />
                <stop offset="100%" stopColor="#D1FAE5" />
              </linearGradient>
              <linearGradient id={gA} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#14B8A6" />
                <stop offset="100%" stopColor="#0F766E" />
              </linearGradient>
            </defs>
            {showPlate && <rect x="2" y="2" width="36" height="36" rx="11" fill={`url(#${gBg})`} />}
            <rect x="8" y="13" width="24" height="18" rx="4" fill={`url(#${gA})`} />
            <rect x="11" y="7" width="18" height="9" rx="2.2" fill="#FFFFFF" stroke="#0D9488" strokeWidth="1.5" />
            <rect x="13.5" y="10" width="9" height="2" rx="1" fill="#10B981" />
            <rect x="11" y="18" width="10" height="6" rx="1.8" fill="#99F6E4" />
            <rect x="23" y="18" width="6" height="9.5" rx="1.8" fill="#FF9D32" />
            <circle cx="14" cy="27.5" r="1.4" fill="#FFFFFF" />
            <circle cx="18.5" cy="27.5" r="1.4" fill="#FFFFFF" />
          </>
        );

      case 'barcodes':
      case 'scanner':
        return (
          <>
            <defs>
              <linearGradient id={gBg} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#E0F2FE" />
                <stop offset="100%" stopColor="#BAE6FD" />
              </linearGradient>
              <linearGradient id={gA} x1="0" y1="0" x2="1" y2="0">
                <stop offset="0%" stopColor="#0EA5E9" />
                <stop offset="100%" stopColor="#0284C7" />
              </linearGradient>
            </defs>
            {showPlate && <rect x="2" y="2" width="36" height="36" rx="11" fill={`url(#${gBg})`} />}
            <rect x="7" y="9" width="26" height="22" rx="4" fill="#FFFFFF" stroke="#38BDF8" strokeWidth="1.6" />
            <rect x="10.5" y="13" width="2.2" height="13" rx="0.8" fill="#0F172A" />
            <rect x="14.2" y="13" width="3.5" height="13" rx="0.8" fill={`url(#${gA})`} />
            <rect x="19.2" y="13" width="1.8" height="13" rx="0.8" fill="#0F172A" />
            <rect x="22.6" y="13" width="3.2" height="13" rx="0.8" fill="#0F172A" />
            <rect x="27.3" y="13" width="2.2" height="13" rx="0.8" fill={`url(#${gA})`} />
            <rect x="8.5" y="19" width="23" height="2.4" rx="1.2" fill="#F43F5E" />
          </>
        );

      case 'customers':
        return (
          <>
            <defs>
              <linearGradient id={gBg} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#ECFEFF" />
                <stop offset="100%" stopColor="#CFFAFE" />
              </linearGradient>
              <linearGradient id={gA} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#06B6D4" />
                <stop offset="100%" stopColor="#0E7490" />
              </linearGradient>
            </defs>
            {showPlate && <rect x="2" y="2" width="36" height="36" rx="11" fill={`url(#${gBg})`} />}
            <circle cx="16.5" cy="14" r="5" fill={`url(#${gA})`} />
            <path d="M8 29c0-4.4 3.8-7.5 8.5-7.5S25 24.6 25 29v2H8v-2z" fill={`url(#${gA})`} />
            <circle cx="27" cy="15.5" r="3.6" fill="#F59E0B" />
            <path d="M23.5 29c0-2.6 2.1-4.8 4.8-4.8 2.1 0 3.7 1.3 4.3 3.3V31h-9.1v-2z" fill="#FB923C" />
          </>
        );

      case 'purchases':
        return (
          <>
            <defs>
              <linearGradient id={gBg} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#EFF6FF" />
                <stop offset="100%" stopColor="#DBEAFE" />
              </linearGradient>
              <linearGradient id={gA} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#3B82F6" />
                <stop offset="100%" stopColor="#1D4ED8" />
              </linearGradient>
            </defs>
            {showPlate && <rect x="2" y="2" width="36" height="36" rx="11" fill={`url(#${gBg})`} />}
            <rect x="7" y="11" width="17" height="14" rx="3" fill={`url(#${gA})`} />
            <path d="M24 15h5.5l3.5 4.5V25h-9V15z" fill="#F59E0B" />
            <rect x="26" y="17" width="4" height="3.2" rx="1" fill="#FEF3C7" />
            <circle cx="13" cy="27.5" r="3.2" fill="#1E293B" stroke="#FFFFFF" strokeWidth="1.4" />
            <circle cx="27.5" cy="27.5" r="3.2" fill="#1E293B" stroke="#FFFFFF" strokeWidth="1.4" />
          </>
        );

      case 'inventory':
      case 'reorder':
        return (
          <>
            <defs>
              <linearGradient id={gBg} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#F5F3FF" />
                <stop offset="100%" stopColor="#EDE9FE" />
              </linearGradient>
              <linearGradient id={gA} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#8B5CF6" />
                <stop offset="100%" stopColor="#6D28D9" />
              </linearGradient>
            </defs>
            {showPlate && <rect x="2" y="2" width="36" height="36" rx="11" fill={`url(#${gBg})`} />}
            <rect x="13.5" y="7.5" width="13" height="11" rx="2.8" fill="#A78BFA" />
            <rect x="7.5" y="19.5" width="12" height="11.5" rx="2.8" fill={`url(#${gA})`} />
            <rect x="20.5" y="19.5" width="12" height="11.5" rx="2.8" fill={id === 'reorder' ? '#F97316' : '#10B981'} />
            <path d="M24 25.2l1.8 1.8 3.6-3.6" stroke="#FFFFFF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </>
        );

      case 'reports':
        return (
          <>
            <defs>
              <linearGradient id={gBg} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#ECFDF5" />
                <stop offset="100%" stopColor="#D1FAE5" />
              </linearGradient>
            </defs>
            {showPlate && <rect x="2" y="2" width="36" height="36" rx="11" fill={`url(#${gBg})`} />}
            <rect x="8.5" y="20" width="5.5" height="11" rx="2" fill="#3B82F6" />
            <rect x="17" y="15" width="5.5" height="16" rx="2" fill="#10B981" />
            <rect x="25.5" y="10" width="5.5" height="21" rx="2" fill="#F59E0B" />
            <path d="M9.5 14.5l7.5-4.5 6 2.5 7-5" stroke="#047857" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" fill="none" />
            <circle cx="30" cy="7.5" r="2.2" fill="#10B981" />
          </>
        );

      case 'employees':
      case 'sellers':
      case 'users':
        return (
          <>
            <defs>
              <linearGradient id={gBg} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#CCFBF1" />
                <stop offset="100%" stopColor="#E0E7FF" />
              </linearGradient>
              <linearGradient id={gA} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#0D9488" />
                <stop offset="100%" stopColor="#0F766E" />
              </linearGradient>
            </defs>
            {showPlate && <rect x="2" y="2" width="36" height="36" rx="11" fill={`url(#${gBg})`} />}
            <rect x="8" y="11" width="24" height="20" rx="4" fill="#FFFFFF" stroke="#14B8A6" strokeWidth="1.6" />
            <rect x="16" y="7" width="8" height="5" rx="2" fill="#4F46E5" />
            <circle cx="15.5" cy="19" r="3.2" fill={`url(#${gA})`} />
            <path d="M10.5 27.5c0-2.4 2.2-4 5-4s5 1.6 5 4" fill={`url(#${gA})`} />
            <rect x="22" y="17.5" width="7" height="2.4" rx="1.2" fill="#F59E0B" />
            <rect x="22" y="22" width="6" height="2.4" rx="1.2" fill="#94A3B8" />
          </>
        );

      case 'settings':
        return (
          <>
            <defs>
              <linearGradient id={gBg} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#F1F5F9" />
                <stop offset="100%" stopColor="#E2E8F0" />
              </linearGradient>
              <linearGradient id={gA} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#475569" />
                <stop offset="100%" stopColor="#1E293B" />
              </linearGradient>
            </defs>
            {showPlate && <rect x="2" y="2" width="36" height="36" rx="11" fill={`url(#${gBg})`} />}
            <path
              d="M20 7.5l2.1 2.7 3.4-.5 1 3.3 3.2 1.2-.5 3.4 2.5 2.4-2.5 2.4.5 3.4-3.2 1.2-1 3.3-3.4-.5-2.1 2.7-2.1-2.7-3.4.5-1-3.3-3.2-1.2.5-3.4L8.3 20l2.5-2.4-.5-3.4 3.2-1.2 1-3.3 3.4.5L20 7.5z"
              fill={`url(#${gA})`}
            />
            <circle cx="20" cy="20" r="5.5" fill="#FF9D32" stroke="#FFFFFF" strokeWidth="1.8" />
          </>
        );

      case 'combos':
        return (
          <>
            <defs>
              <linearGradient id={gBg} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#FDF2F8" />
                <stop offset="100%" stopColor="#FCE7F3" />
              </linearGradient>
              <linearGradient id={gA} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#EC4899" />
                <stop offset="100%" stopColor="#BE185D" />
              </linearGradient>
            </defs>
            {showPlate && <rect x="2" y="2" width="36" height="36" rx="11" fill={`url(#${gBg})`} />}
            <rect x="8.5" y="16" width="23" height="15.5" rx="3.5" fill={`url(#${gA})`} />
            <rect x="7" y="12.5" width="26" height="5" rx="2" fill="#F472B6" />
            <rect x="18" y="12.5" width="4" height="19" fill="#FDE047" />
            <path d="M20 12.5c-2.8-3.8-7.5-3.5-7.5-.7 0 1.8 2.8 2 7.5.7zm0 0c2.8-3.8 7.5-3.5 7.5-.7 0 1.8-2.8 2-7.5.7z" fill="#FACC15" />
          </>
        );

      case 'pricing-calculator':
        return (
          <>
            <defs>
              <linearGradient id={gBg} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#ECFEFF" />
                <stop offset="100%" stopColor="#CCFBF1" />
              </linearGradient>
              <linearGradient id={gA} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#0891B2" />
                <stop offset="100%" stopColor="#0F766E" />
              </linearGradient>
            </defs>
            {showPlate && <rect x="2" y="2" width="36" height="36" rx="11" fill={`url(#${gBg})`} />}
            <rect x="9.5" y="7" width="21" height="26" rx="4" fill={`url(#${gA})`} />
            <rect x="12.5" y="10" width="15" height="5.5" rx="1.6" fill="#CCFBF1" />
            <circle cx="14.5" cy="19.5" r="1.9" fill="#FFFFFF" />
            <circle cx="20" cy="19.5" r="1.9" fill="#FFFFFF" />
            <circle cx="25.5" cy="19.5" r="1.9" fill="#FBBF24" />
            <circle cx="14.5" cy="24.5" r="1.9" fill="#FFFFFF" />
            <circle cx="20" cy="24.5" r="1.9" fill="#FFFFFF" />
            <rect x="23.6" y="22.8" width="3.8" height="6.8" rx="1.6" fill="#FF9D32" />
            <circle cx="14.5" cy="29" r="1.9" fill="#FFFFFF" />
            <circle cx="20" cy="29" r="1.9" fill="#FFFFFF" />
          </>
        );

      case 'accounts':
        return (
          <>
            <defs>
              <linearGradient id={gBg} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#FFF1F2" />
                <stop offset="100%" stopColor="#FFE4E6" />
              </linearGradient>
              <linearGradient id={gA} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#F43F5E" />
                <stop offset="100%" stopColor="#BE123C" />
              </linearGradient>
            </defs>
            {showPlate && <rect x="2" y="2" width="36" height="36" rx="11" fill={`url(#${gBg})`} />}
            <rect x="7.5" y="11" width="25" height="19.5" rx="4.2" fill={`url(#${gA})`} />
            <path d="M10.5 11l14-3.5a2 2 0 012.5 1.9V11H10.5z" fill="#FBBF24" />
            <rect x="22" y="17.5" width="11" height="6.5" rx="2.5" fill="#FFF1F2" />
            <circle cx="25.5" cy="20.7" r="1.7" fill="#E11D48" />
          </>
        );

      case 'suppliers':
        return (
          <>
            <defs>
              <linearGradient id={gBg} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#EEF2FF" />
                <stop offset="100%" stopColor="#E0E7FF" />
              </linearGradient>
              <linearGradient id={gA} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#6366F1" />
                <stop offset="100%" stopColor="#3730A3" />
              </linearGradient>
            </defs>
            {showPlate && <rect x="2" y="2" width="36" height="36" rx="11" fill={`url(#${gBg})`} />}
            <path d="M7.5 16L20 8.5 32.5 16v15.5h-25V16z" fill={`url(#${gA})`} />
            <rect x="12" y="18.5" width="16" height="13" rx="2" fill="#E0E7FF" />
            <rect x="14" y="22.5" width="5.5" height="5.5" rx="1.2" fill="#F59E0B" />
            <rect x="20.5" y="22.5" width="5.5" height="5.5" rx="1.2" fill="#10B981" />
          </>
        );

      case 'store-info':
      case 'branches':
        return (
          <>
            <defs>
              <linearGradient id={gBg} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#FFF7ED" />
                <stop offset="100%" stopColor="#FFEDD5" />
              </linearGradient>
              <linearGradient id={gA} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#FB923C" />
                <stop offset="100%" stopColor="#EA580C" />
              </linearGradient>
            </defs>
            {showPlate && <rect x="2" y="2" width="36" height="36" rx="11" fill={`url(#${gBg})`} />}
            <rect x="9" y="16" width="22" height="15" rx="2.5" fill="#FFFFFF" stroke="#F97316" strokeWidth="1.6" />
            <path d="M7 10.5c0-1.4 1.1-2.5 2.5-2.5h21c1.4 0 2.5 1.1 2.5 2.5l1.2 5.5a3.2 3.2 0 01-6.4 0 3.2 3.2 0 01-6.4 0 3.2 3.2 0 01-6.4 0 3.2 3.2 0 01-6.4 0L7 10.5z" fill={`url(#${gA})`} />
            <rect x="16.5" y="22" width="7" height="9" rx="1.5" fill="#101B3F" />
          </>
        );

      case 'invoice':
      case 'sales':
        return (
          <>
            <defs>
              <linearGradient id={gBg} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#ECFDF5" />
                <stop offset="100%" stopColor="#D1FAE5" />
              </linearGradient>
              <linearGradient id={gA} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#10B981" />
                <stop offset="100%" stopColor="#059669" />
              </linearGradient>
            </defs>
            {showPlate && <rect x="2" y="2" width="36" height="36" rx="11" fill={`url(#${gBg})`} />}
            <path d="M10 8.5a2 2 0 012-2h16a2 2 0 012 2v23.5l-3.3-2.2-3.3 2.2-3.4-2.2-3.4 2.2-3.3-2.2L10 32V8.5z" fill="#FFFFFF" stroke="#10B981" strokeWidth="1.6" />
            <rect x="13.5" y="11" width="13" height="2.6" rx="1.3" fill={`url(#${gA})`} />
            <rect x="13.5" y="16" width="9" height="2.2" rx="1.1" fill="#94A3B8" />
            <rect x="13.5" y="20.5" width="12" height="2.2" rx="1.1" fill="#CBD5E1" />
            <circle cx="28" cy="24" r="5" fill="#4F46E5" stroke="#FFFFFF" strokeWidth="1.5" />
            <path d="M26 24l1.4 1.4 2.8-2.8" stroke="#FFFFFF" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </>
        );

      case 'due-management':
      case 'installments':
        return (
          <>
            <defs>
              <linearGradient id={gBg} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#FFFBEB" />
                <stop offset="100%" stopColor="#FEF3C7" />
              </linearGradient>
              <linearGradient id={gA} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#F59E0B" />
                <stop offset="100%" stopColor="#D97706" />
              </linearGradient>
            </defs>
            {showPlate && <rect x="2" y="2" width="36" height="36" rx="11" fill={`url(#${gBg})`} />}
            <rect x="8" y="10" width="21" height="20" rx="3.8" fill="#FFFFFF" stroke="#F59E0B" strokeWidth="1.6" />
            <rect x="8" y="10" width="21" height="6.5" rx="2.5" fill={`url(#${gA})`} />
            <rect x="12.5" y="7.5" width="2.4" height="4.5" rx="1.2" fill="#B45309" />
            <rect x="22.5" y="7.5" width="2.4" height="4.5" rx="1.2" fill="#B45309" />
            <circle cx="26.5" cy="25.5" r="6" fill="#F43F5E" stroke="#FFFFFF" strokeWidth="1.5" />
            <path d="M26.5 22.8v2.9l2 1.2" stroke="#FFFFFF" strokeWidth="1.6" strokeLinecap="round" fill="none" />
          </>
        );

      case 'returns':
        return (
          <>
            <defs>
              <linearGradient id={gBg} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#FFF1F2" />
                <stop offset="100%" stopColor="#FFE4E6" />
              </linearGradient>
            </defs>
            {showPlate && <rect x="2" y="2" width="36" height="36" rx="11" fill={`url(#${gBg})`} />}
            <rect x="12.5" y="14" width="15" height="13" rx="3" fill="#FB923C" />
            <path d="M12.5 17.5h15" stroke="#FFF7ED" strokeWidth="1.8" />
            <path d="M9.5 15.5A11 11 0 0129 12.5" stroke="#E11D48" strokeWidth="2.4" strokeLinecap="round" fill="none" />
            <path d="M26.5 9.5l3.3 3.2-4 .8z" fill="#E11D48" />
            <path d="M30.5 24.5A11 11 0 0111 27.5" stroke="#0EA5E9" strokeWidth="2.4" strokeLinecap="round" fill="none" />
            <path d="M13.5 30.5l-3.3-3.2 4-.8z" fill="#0EA5E9" />
          </>
        );

      case 'notifications':
        return (
          <>
            <defs>
              <linearGradient id={gBg} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#FEF3C7" />
                <stop offset="100%" stopColor="#FDE68A" />
              </linearGradient>
              <linearGradient id={gA} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="#FBBF24" />
                <stop offset="100%" stopColor="#D97706" />
              </linearGradient>
            </defs>
            {showPlate && <rect x="2" y="2" width="36" height="36" rx="11" fill={`url(#${gBg})`} />}
            <path d="M20 8.5a7.5 7.5 0 00-7.5 7.5v4.5l-2 3.2h19l-2-3.2V16A7.5 7.5 0 0020 8.5z" fill={`url(#${gA})`} />
            <path d="M17.2 26.2a3 3 0 005.6 0" stroke="#B45309" strokeWidth="2.2" strokeLinecap="round" fill="none" />
            <circle cx="27.5" cy="11.5" r="4.2" fill="#EF4444" stroke="#FFFFFF" strokeWidth="1.6" />
          </>
        );

      case 'activity-center':
        return (
          <>
            <defs>
              <linearGradient id={gBg} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#EEF2FF" />
                <stop offset="100%" stopColor="#E0E7FF" />
              </linearGradient>
            </defs>
            {showPlate && <rect x="2" y="2" width="36" height="36" rx="11" fill={`url(#${gBg})`} />}
            <circle cx="20" cy="20" r="11.5" fill="#4F46E5" />
            <circle cx="20" cy="20" r="8.2" fill="#FFFFFF" />
            <path d="M13.5 20.5h3.2l1.8-4 3 7.5 1.9-3.5h3.1" stroke="#10B981" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </>
        );

      case 'voice-assistant':
        return (
          <>
            <defs>
              <linearGradient id={gBg} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#CCFBF1" />
                <stop offset="100%" stopColor="#E0E7FF" />
              </linearGradient>
              <linearGradient id={gA} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#087F8C" />
                <stop offset="100%" stopColor="#4F46E5" />
              </linearGradient>
            </defs>
            {showPlate && <rect x="2" y="2" width="36" height="36" rx="11" fill={`url(#${gBg})`} />}
            <rect x="15.5" y="8" width="9" height="14.5" rx="4.5" fill={`url(#${gA})`} />
            <path d="M12 18.5a8 8 0 0016 0" stroke="#087F8C" strokeWidth="2.2" strokeLinecap="round" fill="none" />
            <path d="M20 26.5v4.5M16 31h8" stroke="#0F766E" strokeWidth="2.2" strokeLinecap="round" />
            <path d="M9.5 14c-1 1.8-1 4.2 0 6M30.5 14c1 1.8 1 4.2 0 6" stroke="#FF9D32" strokeWidth="2.1" strokeLinecap="round" fill="none" />
          </>
        );

      case 'billing':
      case 'platform-console':
        return (
          <>
            <defs>
              <linearGradient id={gBg} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#FEF3C7" />
                <stop offset="100%" stopColor="#FDE68A" />
              </linearGradient>
              <linearGradient id={gA} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#F59E0B" />
                <stop offset="100%" stopColor="#D97706" />
              </linearGradient>
            </defs>
            {showPlate && <rect x="2" y="2" width="36" height="36" rx="11" fill={`url(#${gBg})`} />}
            <path d="M8.5 27.5L10.5 14l5.5 4.5L20 10.5l4 8 5.5-4.5 2 13.5h-23z" fill={`url(#${gA})`} />
            <circle cx="20" cy="10" r="2.2" fill="#4F46E5" />
            <circle cx="10.5" cy="13.5" r="2" fill="#10B981" />
            <circle cx="29.5" cy="13.5" r="2" fill="#F43F5E" />
            <rect x="9.5" y="28.5" width="21" height="2.8" rx="1.4" fill="#B45309" />
          </>
        );
    }
  };

  const wrapperClass = showGlass
    ? 'inline-flex items-center justify-center rounded-[11px] bg-white/22 backdrop-blur-xs border border-white/30 shadow-xs shrink-0 transition-transform duration-150 group-hover:scale-105'
    : 'inline-flex items-center justify-center shrink-0 transition-transform duration-150 group-hover:scale-105';

  return (
    <span
      className={`${wrapperClass} ${className}`}
      style={{
        width: showGlass ? px + 6 : px,
        height: showGlass ? px + 6 : px,
      }}
      title={title}
      aria-hidden={title ? undefined : true}
    >
      <svg
        width={px}
        height={px}
        viewBox="0 0 40 40"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        className="block select-none"
      >
        {renderGlyph()}
      </svg>
    </span>
  );
};
