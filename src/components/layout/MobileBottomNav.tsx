import React from 'react';
import { Menu, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { getMobileBottomTabs } from '../../config/navigation';
import { Module2DIcon } from '../icons/Protiva2DIcons';

interface MobileBottomNavProps {
  activeTab: string;
  onSelectTab: (tab: string) => void;
  isDrawerOpen: boolean;
  onToggleDrawer: () => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = ({
  activeTab,
  onSelectTab,
  isDrawerOpen,
  onToggleDrawer,
}) => {
  const { canAccess, currentUserRole, products, customers, installmentAgreements } = useApp();

  const primaryTabs = getMobileBottomTabs(canAccess, currentUserRole, 4);
  const lowStockCount = products.filter(p => p.isActive !== false && p.currentStock <= p.minStockAlert).length;
  const dueCustomerCount = customers.filter(c => c.currentDue > 0).length;
  const overdueInstallmentCount = installmentAgreements.filter(
    a => a.status !== 'paid' && a.overdueAmount > 0
  ).length;

  const getTabBadge = (tabId: string): number | undefined => {
    if (tabId === 'customers' && dueCustomerCount > 0) return dueCustomerCount;
    if (tabId === 'products' && lowStockCount > 0) return lowStockCount;
    if (tabId === 'installments' && overdueInstallmentCount > 0) return overdueInstallmentCount;
    return undefined;
  };

  const totalAlerts = lowStockCount + overdueInstallmentCount;
  const isMoreModuleActive = !isDrawerOpen && !primaryTabs.some(t => t.id === activeTab);

  return (
    <nav
      aria-label="Mobile Primary Navigation"
      data-testid="mobile-bottom-nav"
      className="adp-mobile-bottom-nav md:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-[#101B3F]/95 backdrop-blur-md border-t border-[#E2E8F0] dark:border-[#243B70] adp-safe-bottom shadow-[0_-4px_18px_rgba(16,27,63,0.08)] no-print"
    >
      <div className="grid grid-cols-5 items-stretch h-[56px] max-w-screen-sm mx-auto px-1">
        {primaryTabs.map(tab => {
          const isActive = !isDrawerOpen && activeTab === tab.id;
          const badge = getTabBadge(tab.id);
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                if (isDrawerOpen) onToggleDrawer();
                onSelectTab(tab.id);
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] min-w-[44px] rounded-[10px] my-1 mx-0.5 transition-all active:scale-95 cursor-pointer ${
                isActive
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'text-[#64748B] dark:text-slate-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/35 hover:text-emerald-700 dark:hover:text-emerald-300'
              }`}
            >
              {isActive && (
                <span className="absolute top-0.5 w-6 h-0.5 rounded-full bg-white/80" />
              )}
              <div className="relative flex items-center justify-center">
                <Module2DIcon
                  moduleId={tab.id}
                  size={20}
                  className={isActive ? 'scale-105' : 'opacity-90'}
                />
                {badge !== undefined && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[15px] h-[15px] px-1 rounded-full bg-[#FF9D32] text-[#101B3F] text-[9px] font-extrabold flex items-center justify-center leading-none shadow-2xs">
                    {badge > 99 ? '99+' : badge}
                  </span>
                )}
              </div>
              <span
                className={`text-[10px] leading-tight tracking-tight truncate max-w-full px-0.5 ${
                  isActive ? 'font-extrabold' : 'font-semibold'
                }`}
              >
                {tab.shortLabel}
              </span>
            </button>
          );
        })}

        {/* Menu Drawer Trigger */}
        <button
          type="button"
          onClick={onToggleDrawer}
          aria-expanded={isDrawerOpen}
          aria-label={isDrawerOpen ? 'Close full menu' : 'Open full menu'}
          className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] min-w-[44px] rounded-[10px] my-1 mx-0.5 transition-all active:scale-95 cursor-pointer ${
            isDrawerOpen || isMoreModuleActive
              ? 'bg-[#101B3F] text-[#FF9D32] dark:bg-[#FF9D32] dark:text-[#101B3F]'
              : 'text-[#64748B] dark:text-slate-300 hover:text-[#101B3F] dark:hover:text-white'
          }`}
        >
          <div className="relative flex items-center justify-center">
            {isDrawerOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            {!isDrawerOpen && totalAlerts > 0 && (
              <span className="absolute -top-1 -right-1.5 w-2 h-2 rounded-full bg-[#F06464] ring-2 ring-white dark:ring-[#101B3F]" />
            )}
          </div>
          <span className="text-[10px] font-bold leading-tight tracking-tight">
            {isDrawerOpen ? 'Close' : 'Menu'}
          </span>
        </button>
      </div>
    </nav>
  );
};
