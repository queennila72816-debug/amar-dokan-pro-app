import React, { useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { ChevronDown, ChevronLeft, ChevronRight, X } from 'lucide-react';
import {
  NAV_ITEMS,
  WHOLESALE_MARKET_SUBPAGES,
  getNavGroupLabel,
  getNavLabel,
} from '../../config/navigation';
import { useTranslation } from '../../i18n';
import { getBusinessDisplayName } from '../../config/appIdentity';
import { getModuleTheme } from '../../config/moduleTheme';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import { AdaptiveShellClasses } from './MobileLayout';
import { prefetchRoute } from '../../utils/routePrefetch';
import {
  computeBranchAlertCounts,
  resolveBranchScope,
} from '../../utils/dashboardMetrics';

interface SidebarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  variant?: AdaptiveShellClasses['sidebarVariant'];
}

export const Sidebar: React.FC<SidebarProps> = React.memo(({
  activeTab,
  setActiveTab,
  isOpen,
  setIsOpen,
  variant = 'desktop-persistent',
}) => {
  const {
    settings,
    products,
    customers,
    sales,
    canAccess,
    currentUserRole,
    activeRoleDefinition,
    branches,
    authorizedBranches,
    activeBranchId,
    userBusinesses,
    activeBusinessId,
    switchBusiness,
  } = useApp();
  const { t, formatNum } = useTranslation();
  const [collapsed, setCollapsed] = useState(false);
  const isWmgActive = activeTab.startsWith('wmg-');
  const [wmgExpanded, setWmgExpanded] = useState<boolean>(isWmgActive);
  React.useEffect(() => {
    if (isWmgActive) setWmgExpanded(true);
  }, [isWmgActive]);

  const authorizedBranchIds = useMemo(
    () => authorizedBranches.map(b => b.id),
    [authorizedBranches]
  );

  const branchScope = useMemo(
    () => resolveBranchScope({ branches, activeBranchId, authorizedBranchIds }),
    [branches, activeBranchId, authorizedBranchIds]
  );
  const activeBranch = branchScope.activeBranch;
  const activeBranchDisplayName = branchScope.isAllBranches
    ? t('common.allBranches')
    : activeBranch?.name || '';

  const { lowStockCount, dueCustomerCount } = useMemo(() => {
    const counts = computeBranchAlertCounts({
      products,
      customers,
      sales,
      branches,
      activeBranchId,
      authorizedBranchIds,
    });
    return {
      lowStockCount: counts.outOfStockCount + counts.lowStockCount,
      dueCustomerCount: counts.dueCustomersCount,
    };
  }, [
    products,
    customers,
    sales,
    branches,
    activeBranchId,
    authorizedBranchIds,
  ]);

  const visibleItems = useMemo(
    () =>
      NAV_ITEMS.filter(item => canAccess(item.moduleKey)).map(item => {
        let badge: number | undefined;
        if (item.id === 'reorder' && lowStockCount > 0) badge = lowStockCount;
        else if (item.id === 'customers' && dueCustomerCount > 0) badge = dueCustomerCount;
        return { ...item, badge };
      }),
    [canAccess, lowStockCount, dueCustomerCount]
  );

  const groups = useMemo(() => Array.from(new Set(visibleItems.map(i => i.group))), [visibleItems]);

  const isDrawerOnly = variant === 'mobile-drawer' || variant === 'tablet-drawer';
  const isTabletRail = variant === 'tablet-rail';
  const isDesktop = variant === 'desktop-persistent';

  // In tablet-rail mode, sidebar sits statically as a 76px icon rail unless `isOpen` expands it as an overlay drawer
  const isRailVisual = isTabletRail && !isOpen;
  const isDesktopCollapsed = isDesktop && collapsed;
  const compactIconsOnly = isDesktopCollapsed || isRailVisual;
  const showLabels = isDrawerOnly || (isTabletRail && isOpen) || (isDesktop && !collapsed);

  return (
    <>
      {/* Mobile / Tablet Drawer Backdrop */}
      {isOpen && !isDesktop && (
        <div
          className="fixed inset-0 bg-[#0A122C]/75 z-40"
          onClick={() => setIsOpen(false)}
        />
      )}

      {/* Premium Navy Blue Adaptive Sidebar / Rail / Drawer */}
      <aside
        aria-label="Primary Sidebar Navigation"
        data-sidebar-variant={variant}
        className={`${
          isDesktop
            ? `static h-full min-h-0 ${isDesktopCollapsed ? 'w-[78px]' : 'w-[264px]'}`
            : isTabletRail
            ? isOpen
              ? 'fixed inset-y-0 left-0 z-50 w-[264px] max-w-[85vw] shadow-2xl translate-x-0'
              : 'static h-full min-h-0 w-[78px]'
            : `fixed inset-y-0 left-0 z-50 w-[284px] max-w-[86vw] ${
                isOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full pointer-events-none'
              }`
        } overflow-hidden overscroll-contain bg-[#101B3F] dark:bg-[#0D1736] border-r border-[#243B70]/80 text-[#CBD5E1] flex flex-col transition-all duration-200 ease-out shrink-0 no-print`}
      >
        {/* Navigation List starting directly from the top (Preserves Exact Categories & Item Order) */}
        <nav
          className={`flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain adp-navy-scroll pb-3 px-2.5 space-y-4 ${
            variant === 'mobile-drawer' ? 'pt-[max(0.875rem,env(safe-area-inset-top))]' : 'pt-3.5'
          }`}
        >
          {groups.length === 0 && (isDrawerOnly || (isTabletRail && isOpen)) && (
            <div className="flex justify-end px-1">
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                aria-label={t('header.closeMenu')}
                className="min-w-[36px] min-h-[36px] flex items-center justify-center rounded-[10px] bg-white/10 hover:bg-white/20 text-white cursor-pointer transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}
          {groups.map((groupName, groupIdx) => {
            const groupItems = visibleItems.filter(i => i.group === groupName);
            return (
              <div key={groupName} className="space-y-1">
                {showLabels && (
                  <div className="px-2.5 pb-1 flex items-center justify-between gap-2">
                    <span className="text-[10px] font-bold tracking-[0.09em] uppercase text-[#8CA2CC]">
                      {getNavGroupLabel(groupName, t)}
                    </span>
                    {groupIdx === 0 && (isDrawerOnly || (isTabletRail && isOpen)) && (
                      <button
                        type="button"
                        onClick={() => setIsOpen(false)}
                        aria-label={t('header.closeMenu')}
                        className="w-7 h-7 flex items-center justify-center rounded-[8px] bg-white/10 hover:bg-white/20 text-white cursor-pointer shrink-0 transition-colors"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    )}
                    {groupIdx === 0 && isDesktop && !isDesktopCollapsed && (
                      <button
                        type="button"
                        onClick={() => setCollapsed(true)}
                        aria-label={t('sidebar.collapse')}
                        title={t('sidebar.collapse')}
                        className="flex w-6 h-6 rounded-[7px] items-center justify-center text-[#94A3B8] hover:text-[#FF9D32] hover:bg-[#243B70]/80 transition-colors cursor-pointer shrink-0"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
                {groupItems.map(item => {
                  const localizedLabel = getNavLabel(item, t);
                  const isActive = activeTab === item.id;
                  const modTheme = getModuleTheme(item.id);
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={compactIconsOnly ? localizedLabel : undefined}
                      aria-current={isActive ? 'page' : undefined}
                      onMouseEnter={() => {
                        void prefetchRoute(item.id);
                      }}
                      onFocus={() => {
                        void prefetchRoute(item.id);
                      }}
                      onTouchStart={() => {
                        void prefetchRoute(item.id);
                      }}
                      onClick={() => {
                        setActiveTab(item.id);
                        setIsOpen(false);
                      }}
                      className={`group w-full flex items-center ${
                        compactIconsOnly ? 'justify-center px-1.5' : 'justify-between px-2.5'
                      } ${
                        !isDesktop ? 'min-h-[44px]' : 'py-2'
                      } rounded-[10px] text-xs md:text-[13px] transition-all duration-150 cursor-pointer border ${
                        isActive
                          ? `${modTheme.sidebarActiveBg} ${modTheme.sidebarActiveBorder} font-semibold shadow-sm`
                          : 'border-transparent text-[#CBD5E1] font-medium hover:text-white hover:bg-[#243B70]/65'
                      }`}
                    >
                      <div
                        className={`flex items-center ${
                          compactIconsOnly ? 'justify-center' : 'gap-2.5'
                        } min-w-0`}
                      >
                        <Module2DIcon moduleId={item.id} size={22} />
                        {showLabels && (
                          <span className="truncate whitespace-nowrap">{localizedLabel}</span>
                        )}
                      </div>

                      {showLabels && item.badge !== undefined && (
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded-[6px] font-mono-num shrink-0 ${modTheme.sidebarBadgeBg}`}
                        >
                          {formatNum(item.badge)}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}

          {canAccess('wholesale-markets') && (
            <div className="space-y-1 pt-1 border-t border-[#243B70]/60">
              {showLabels && (
                <div className="px-2.5 pb-1 pt-1">
                  <span className="text-[10px] font-bold tracking-[0.09em] uppercase text-[#8CA2CC]">
                    {t('nav.group.Market Guide', { defaultValue: 'Market Guide' })}
                  </span>
                </div>
              )}
              <button
                type="button"
                title={compactIconsOnly ? t('nav.wholesale-markets.label', { defaultValue: 'Wholesale Market Guide' }) : undefined}
                onMouseEnter={() => {
                  void prefetchRoute('wholesale-markets');
                }}
                onFocus={() => {
                  void prefetchRoute('wholesale-markets');
                }}
                onClick={() => {
                  void prefetchRoute('wholesale-markets');
                  if (compactIconsOnly) {
                    setActiveTab('wmg-dashboard');
                    setIsOpen(false);
                  } else {
                    setWmgExpanded(prev => !prev);
                  }
                }}
                aria-expanded={showLabels ? wmgExpanded : undefined}
                className={`group w-full flex items-center ${
                  compactIconsOnly ? 'justify-center px-1.5' : 'justify-between px-2.5'
                } ${
                  !isDesktop ? 'min-h-[44px]' : 'py-2'
                } rounded-[10px] text-xs md:text-[13px] transition-all duration-150 cursor-pointer border ${
                  isWmgActive
                    ? 'bg-[#0891B2] border-cyan-300/60 text-white font-semibold shadow-sm'
                    : 'border-transparent text-[#CBD5E1] font-medium hover:text-white hover:bg-[#243B70]/65'
                }`}
              >
                <div
                  className={`flex items-center ${
                    compactIconsOnly ? 'justify-center' : 'gap-2.5'
                  } min-w-0`}
                >
                  <Module2DIcon moduleId="wholesale-markets" size={22} />
                  {showLabels && (
                    <span className="truncate whitespace-nowrap">
                      {t('nav.wholesale-markets.label', { defaultValue: 'Wholesale Market Guide' })}
                    </span>
                  )}
                </div>
                {showLabels && (
                  wmgExpanded ? (
                    <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-85" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-85" />
                  )
                )}
              </button>

              {showLabels && wmgExpanded && (
                <div className="ml-3 pl-2.5 border-l border-[#243B70] space-y-0.5 pt-0.5">
                  {WHOLESALE_MARKET_SUBPAGES.map(sub => {
                    const subActive = activeTab === sub.id;
                    const subLabel = t(`nav.${sub.id}.label`, { defaultValue: sub.label });
                    return (
                      <button
                        key={sub.id}
                        type="button"
                        aria-current={subActive ? 'page' : undefined}
                        onMouseEnter={() => {
                          void prefetchRoute('wholesale-markets');
                        }}
                        onClick={() => {
                          setActiveTab(sub.id);
                          setIsOpen(false);
                        }}
                        className={`w-full flex items-center gap-2 px-2.5 ${
                          !isDesktop ? 'min-h-[38px]' : 'py-1.5'
                        } rounded-[8px] text-xs transition-colors cursor-pointer ${
                          subActive
                            ? 'bg-[#243B70] text-[#22D3EE] font-semibold'
                            : 'text-[#CBD5E1]/90 hover:text-white hover:bg-[#243B70]/50 font-medium'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            subActive ? 'bg-[#22D3EE]' : 'bg-[#64748B]'
                          }`}
                        />
                        <span className="truncate whitespace-nowrap">{subLabel}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </nav>

        {/* Sticky Bottom Active Business Profile */}
        <div
          className={`shrink-0 border-t border-[#243B70]/80 bg-[#0D1736]/95 ${
            variant === 'mobile-drawer' ? 'adp-safe-bottom' : ''
          }`}
        >
          {compactIconsOnly ? (
            <div className="p-2.5 flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => (isTabletRail ? setIsOpen(true) : setCollapsed(false))}
                aria-label={t('sidebar.expand')}
                title={t('sidebar.expand')}
                className="flex w-9 h-9 rounded-[9px] items-center justify-center text-[#94A3B8] hover:text-[#FF9D32] hover:bg-[#243B70] transition-colors cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <div
                className="w-9 h-9 mx-auto rounded-[10px] bg-[#243B70] flex items-center justify-center text-[#FF9D32] font-bold text-xs"
                title={`${getBusinessDisplayName(settings)} (${activeBranchDisplayName || t('common.mainBranch')})`}
              >
                {getBusinessDisplayName(settings).slice(0, 1).toUpperCase()}
              </div>
            </div>
          ) : (
            <div className="p-3">
              <div className="rounded-[10px] bg-[#243B70]/55 border border-[#243B70] p-2.5">
                <div className="flex items-center justify-between gap-2 mb-0.5">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-[#22D3EE]">
                    {t('sidebar.activeBusiness')}
                  </span>
                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-[5px] bg-[#101B3F] text-white truncate max-w-[110px]">
                    {activeRoleDefinition?.name || currentUserRole}
                  </span>
                </div>
                {userBusinesses.length > 1 ? (
                  <select
                    aria-label={t('sidebar.switchBusiness')}
                    data-testid="sidebar-business-selector"
                    value={activeBusinessId}
                    onChange={(e) => {
                      if (e.target.value && e.target.value !== activeBusinessId) {
                        void switchBusiness(e.target.value);
                      }
                    }}
                    className="w-full mt-0.5 bg-[#101B3F] text-white text-xs font-bold rounded-[7px] px-2 py-1 border border-white/15 focus:outline-none focus:border-[#06B6D4] cursor-pointer truncate [&>option]:bg-[#101B3F] [&>option]:text-white"
                  >
                    {userBusinesses.map(bizItem => (
                      <option key={bizItem.businessId} value={bizItem.businessId}>
                        {bizItem.businessName}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className="text-xs text-white font-bold truncate">
                    {getBusinessDisplayName(settings)}
                  </div>
                )}
                {activeBranchDisplayName && (
                  <div className="mt-1 text-[10.5px] text-[#CBD5E1] truncate">
                    {t('sidebar.branchLabel', { name: activeBranchDisplayName })}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </aside>
    </>
  );
});

