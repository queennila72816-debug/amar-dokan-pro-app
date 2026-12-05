import { LegacyAppModule, isSalesmanOrCashierRole } from '../utils/rbacDefaults';

export interface NavItemConfig {
  id: string;
  label: string;
  shortLabel: string;
  moduleKey: LegacyAppModule;
  group: string;
}

export const NAV_ITEMS: NavItemConfig[] = [
  { id: 'dashboard', label: 'Dashboard', shortLabel: 'Home', moduleKey: 'dashboard', group: 'Overview' },
  { id: 'pos', label: 'POS / New Sale', shortLabel: 'POS', moduleKey: 'pos', group: 'Sales & POS' },
  { id: 'scanner', label: 'Barcode & QR Scanner', shortLabel: 'Scan', moduleKey: 'scanner', group: 'Sales & POS' },
  { id: 'sales', label: 'Sales & Invoices', shortLabel: 'Sales', moduleKey: 'sales', group: 'Sales & POS' },
  { id: 'installments', label: 'Installment Sales', shortLabel: 'Install.', moduleKey: 'installments', group: 'Sales & POS' },
  { id: 'returns', label: 'Exchange & Returns', shortLabel: 'Returns', moduleKey: 'returns', group: 'Sales & POS' },
  { id: 'products', label: 'Products & Variants', shortLabel: 'Products', moduleKey: 'products', group: 'Catalog & Pricing' },
  { id: 'catalog', label: 'Apparel Photo Catalog', shortLabel: 'Catalog', moduleKey: 'catalog', group: 'Catalog & Pricing' },
  { id: 'barcodes', label: 'Barcode Label Studio', shortLabel: 'Barcodes', moduleKey: 'barcodes', group: 'Catalog & Pricing' },
  { id: 'reorder', label: 'Smart Reorder Alerts', shortLabel: 'Reorder', moduleKey: 'reorder', group: 'Inventory & Stock' },
  { id: 'pricing-calculator', label: 'Smart Price Calculator', shortLabel: 'Pricing', moduleKey: 'pricing', group: 'Catalog & Pricing' },
  { id: 'combos', label: 'Combo & Bundle Offers', shortLabel: 'Combos', moduleKey: 'combos', group: 'Catalog & Pricing' },
  { id: 'inventory', label: 'Stock & Inventory', shortLabel: 'Stock', moduleKey: 'stock', group: 'Inventory & Stock' },
  { id: 'purchases', label: 'Purchases', shortLabel: 'Purchase', moduleKey: 'purchases', group: 'Supply & Parties' },
  { id: 'customers', label: 'Customers & Due Ledger', shortLabel: 'Customers', moduleKey: 'customers', group: 'Supply & Parties' },
  { id: 'suppliers', label: 'Suppliers', shortLabel: 'Suppliers', moduleKey: 'suppliers', group: 'Supply & Parties' },
  { id: 'accounts', label: 'Expenses & Accounts', shortLabel: 'Accounts', moduleKey: 'accounts', group: 'Finance & Reports' },
  { id: 'reports', label: 'Reports & Analytics', shortLabel: 'Reports', moduleKey: 'reports', group: 'Finance & Reports' },
  { id: 'users', label: 'User Roles & Permissions', shortLabel: 'Roles', moduleKey: 'users', group: 'Team & Settings' },
  { id: 'employees', label: 'Employees & Staff', shortLabel: 'Staff', moduleKey: 'employees', group: 'Team & Settings' },
  { id: 'sellers', label: 'Seller Management', shortLabel: 'Sellers', moduleKey: 'sellers', group: 'Team & Settings' },
  { id: 'branches', label: 'Branches & Transfer', shortLabel: 'Branches', moduleKey: 'branches', group: 'Team & Settings' },
  { id: 'settings', label: 'Shop Settings', shortLabel: 'Settings', moduleKey: 'settings', group: 'Team & Settings' },
  { id: 'billing', label: 'Plan & Support', shortLabel: 'Plan', moduleKey: 'billing', group: 'Team & Settings' },
];

export function getNavItemById(id: string): NavItemConfig | undefined {
  return NAV_ITEMS.find(item => item.id === id);
}

export function getNavLabel(
  item: NavItemConfig | undefined,
  t: (key: string, params?: { defaultValue?: string }) => string
): string {
  if (!item) return '';
  return t(`nav.${item.id}.label`, { defaultValue: item.label });
}

export function getNavShortLabel(
  item: NavItemConfig | undefined,
  t: (key: string, params?: { defaultValue?: string }) => string
): string {
  if (!item) return '';
  return t(`nav.${item.id}.short`, { defaultValue: item.shortLabel });
}

export function getNavGroupLabel(
  group: string,
  t: (key: string, params?: { defaultValue?: string }) => string
): string {
  return t(`nav.group.${group}`, { defaultValue: group });
}

/**
 * Selects up to 4 thumb-friendly primary destinations for the Mobile Bottom Navigation Bar,
 * strictly respecting the current user's RBAC permissions.
 */
export function getMobileBottomTabs(
  canAccess: (mod: LegacyAppModule) => boolean,
  currentUserRole: string,
  maxTabs = 4
): NavItemConfig[] {
  const isCashier = isSalesmanOrCashierRole(currentUserRole);
  const preferredOrder = isCashier
    ? ['dashboard', 'pos', 'sales', 'customers', 'products', 'installments', 'inventory']
    : ['dashboard', 'pos', 'products', 'customers', 'sales', 'inventory', 'accounts'];

  const selected: NavItemConfig[] = [];
  for (const id of preferredOrder) {
    if (selected.length >= maxTabs) break;
    const item = NAV_ITEMS.find(n => n.id === id);
    if (item && canAccess(item.moduleKey)) {
      selected.push(item);
    }
  }

  if (selected.length < maxTabs) {
    for (const item of NAV_ITEMS) {
      if (selected.length >= maxTabs) break;
      if (canAccess(item.moduleKey) && !selected.some(s => s.id === item.id)) {
        selected.push(item);
      }
    }
  }

  return selected;
}
