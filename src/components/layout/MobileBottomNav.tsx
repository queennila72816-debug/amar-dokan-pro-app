import React, { useMemo } from 'react';
import { Menu, X } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { getMobileBottomTabs, getNavShortLabel } from '../../config/navigation';
import { useTranslation } from '../../i18n';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import { prefetchRoute } from '../../utils/routePrefetch';
import { computeBranchAlertCounts } from '../../utils/dashboardMetrics';

interface MobileBottomNavProps {
  activeTab: string;
  onSelectTab: (tab: string) => void;
  isDrawerOpen: boolean;
  onToggleDrawer: () => void;
}

export const MobileBottomNav: React.FC<MobileBottomNavProps> = React.memo(({
  activeTab,
  onSelectTab,
  isDrawerOpen,
  onToggleDrawer,
}) => {
  const {
    canAccess,
    currentUserRole,
    products,
    customers,
    sales,
    installmentAgreements,
    branches,
    authorizedBranches,
    activeBranchId,
  } = useApp();
  const { t, bi, formatNum } = useTranslation();

  const primaryTabs = useMemo(
    () => getMobileBottomTabs(canAccess, currentUserRole, 4),
    [canAccess, currentUserRole]
  );

  const authorizedBranchIds = useMemo(
    () => authorizedBranches.map(b => b.id),
    [authorizedBranches]
  );

  const { lowStockCount, dueCustomerCount, overdueInstallmentCount } = useMemo(() => {
    const counts = computeBranchAlertCounts({
      products,
      customers,
      sales,
      installmentAgreements,
      branches,
      activeBranchId,
      authorizedBranchIds,
    });
    return {
      lowStockCount: counts.outOfStockCount + counts.lowStockCount,
      dueCustomerCount: counts.dueCustomersCount,
      overdueInstallmentCount: counts.overdueInstallmentCount,
    };
  }, [
    products,
    customers,
    sales,
    installmentAgreements,
    branches,
    activeBranchId,
    authorizedBranchIds,
  ]);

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
              onMouseEnter={() => {
                void prefetchRoute(tab.id);
              }}
              onFocus={() => {
                void prefetchRoute(tab.id);
              }}
              onTouchStart={() => {
                void prefetchRoute(tab.id);
              }}
              onClick={() => {
                if (isDrawerOpen) onToggleDrawer();
                onSelectTab(tab.id);
              }}
              aria-current={isActive ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] min-w-[44px] rounded-[10px] my-1 mx-0.5 transition-all active:scale-95 cursor-pointer ${
                isActive
                  ? 'bg-[#1D4ED8] text-white shadow-sm'
                  : 'text-[#475569] dark:text-slate-300 hover:bg-[#EFF6FF] dark:hover:bg-[#172855] hover:text-[#1D4ED8] dark:hover:text-white'
              }`}
            >
              <div className="relative flex items-center justify-center">
                <Module2DIcon
                  moduleId={tab.id}
                  size={20}
                  className={isActive ? 'brightness-110' : ''}
                />
                {badge !== undefined && (
                  <span className="absolute -top-1.5 -right-2.5 min-w-[15px] h-[15px] px-1 rounded-full bg-[#FF9D32] text-[#101B3F] text-[9px] font-extrabold flex items-center justify-center leading-none shadow-2xs">
                    {badge > 99 ? `${formatNum(99)}+` : formatNum(badge)}
                  </span>
                )}
              </div>
              <span
                className={`text-[10px] leading-tight tracking-tight truncate max-w-full px-0.5 ${
                  isActive ? 'font-extrabold' : 'font-semibold'
                }`}
              >
                {getNavShortLabel(tab, t)}
              </span>
            </button>
          );
        })}

        {/* Menu Drawer Trigger */}
        <button
          type="button"
          onClick={onToggleDrawer}
          aria-expanded={isDrawerOpen}
          aria-label={isDrawerOpen ? t('header.closeMenu') : t('header.openMenu')}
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
            {isDrawerOpen ? t('common.close') : bi('Menu', 'মেনু')}
          </span>
        </button>
      </div>
    </nav>
  );
});

