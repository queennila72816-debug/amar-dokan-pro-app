import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { NAV_ITEMS } from '../../config/navigation';
import { getBusinessDisplayName } from '../../config/appIdentity';
import { getModuleTheme } from '../../config/moduleTheme';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import { AdaptiveShellClasses } from './MobileLayout';

interface SidebarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  variant?: AdaptiveShellClasses['sidebarVariant'];
}

export const Sidebar: React.FC<SidebarProps> = ({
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
    installmentAgreements,
    canAccess,
    currentUserRole,
    activeRoleDefinition,
    branches,
    activeBranchId,
  } = useApp();
  const [collapsed, setCollapsed] = useState(false);

  const activeBranch = branches.find(b => b.id === activeBranchId) || branches[0];
  const lowStockCount = products.filter(p => p.isActive !== false && p.currentStock <= p.minStockAlert).length;
  const dueCustomerCount = customers.filter(c => c.currentDue > 0).length;
  const overdueInstallmentCount = installmentAgreements.filter(
    a => a.status !== 'paid' && a.overdueAmount > 0
  ).length;

  const visibleItems = NAV_ITEMS.filter(item => canAccess(item.moduleKey)).map(item => {
    let badge: number | undefined;
    if (item.id === 'installments' && overdueInstallmentCount > 0) badge = overdueInstallmentCount;
    else if (item.id === 'reorder' && lowStockCount > 0) badge = lowStockCount;
    else if (item.id === 'customers' && dueCustomerCount > 0) badge = dueCustomerCount;
    return { ...item, badge };
  });

  const groups = Array.from(new Set(visibleItems.map(i => i.group)));

  const isDrawerOnly = variant === 'mobile-drawer' || variant === 'tablet-drawer';
  const isTabletRail = variant === 'tablet-rail';
  const isDesktop = variant === 'desktop-persistent';

  // In tablet-rail mode, sidebar sits statically as a 76px icon rail unless `isOpen` expands it as an overlay drawer
  const isRailVisual = isTabletRail && !isOpen;
  const isDesktopCollapsed = isDesktop && collapsed;
  const showLabels = isDrawerOnly || (isTabletRail && isOpen) || (isDesktop && !collapsed);

  return (
    <>
      {/* Mobile / Tablet Drawer Backdrop */}
      {isOpen && !isDesktop && (
        <div
          className="fixed inset-0 bg-[#0A122C]/70 z-40 backdrop-blur-xs"
          onClick={() => setIsOpen(false)}
        />
      )}

      {/* Deep Navy Adaptive Sidebar / Rail / Drawer */}
      <aside
        aria-label="Primary Sidebar Navigation"
        data-sidebar-variant={variant}
        className={`${
          isDesktop
            ? `static h-full min-h-0 ${isDesktopCollapsed ? 'w-[76px]' : 'w-64'}`
            : isTabletRail
            ? isOpen
              ? 'fixed inset-y-0 left-0 z-50 w-64 max-w-[85vw] shadow-2xl translate-x-0'
              : 'static h-full min-h-0 w-[76px]'
            : `fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] ${
                isOpen ? 'translate-x-0 shadow-2xl' : '-translate-x-full pointer-events-none'
              }`
        } overflow-hidden overscroll-contain bg-[#101B3F] border-r border-[#243B70]/70 text-[#E2E8F0] flex flex-col transition-all duration-200 ease-in-out shrink-0 no-print`}
      >
        {/* Mobile & Tablet Drawer Header */}
        {(isDrawerOnly || (isTabletRail && isOpen)) && (
          <div className="shrink-0 px-3.5 py-3 adp-safe-top border-b border-[#243B70]/70 bg-[#0B1536] flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-extrabold text-white tracking-tight truncate">
                {getBusinessDisplayName(settings)}
              </div>
              <div className="text-[10px] font-semibold text-[#FF9D32] truncate">
                {variant === 'mobile-drawer' ? 'Mobile Navigation' : 'Tablet Navigation'}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              aria-label="Close navigation drawer"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-[10px] bg-white/10 hover:bg-white/20 text-white cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Navigation List */}
        <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain adp-navy-scroll pt-3 pb-3 px-2.5 space-y-4">
          {groups.map(groupName => {
            const groupItems = visibleItems.filter(i => i.group === groupName);
            return (
              <div key={groupName} className="space-y-1">
                {showLabels && (
                  <div className="px-2.5 pb-1 text-[10px] font-semibold tracking-wider uppercase text-[#94A3B8]">
                    {groupName}
                  </div>
                )}
                {groupItems.map(item => {
                  const isActive = activeTab === item.id;
                  const modTheme = getModuleTheme(item.id);
                  const compactIconsOnly = isDesktopCollapsed || isRailVisual;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      title={compactIconsOnly ? item.label : undefined}
                      onClick={() => {
                        setActiveTab(item.id);
                        setIsOpen(false);
                      }}
                      className={`group w-full flex items-center ${
                        compactIconsOnly ? 'justify-center px-2' : 'justify-between px-2.5'
                      } ${
                        !isDesktop ? 'min-h-[44px]' : 'py-2'
                      } rounded-[11px] text-xs md:text-[13px] font-medium transition-all duration-150 cursor-pointer border ${
                        isActive
                          ? `bg-[#243B70] ${modTheme.sidebarActiveBg} ${modTheme.sidebarActiveBorder} text-white font-semibold shadow-sm`
                          : 'border-transparent text-[#CBD5E1] hover:text-white hover:bg-[#192A56]'
                      }`}
                    >
                      <div
                        className={`flex items-center ${
                          compactIconsOnly ? 'justify-center' : 'gap-2.5'
                        } min-w-0`}
                      >
                        <Module2DIcon
                          moduleId={item.id}
                          size="sidebar"
                          className={`rounded-[7px] shadow-xs shrink-0 ${
                            isActive ? 'ring-1 ring-white/40 scale-105' : 'opacity-90 group-hover:opacity-100'
                          }`}
                        />
                        {showLabels && (
                          <span className="truncate whitespace-nowrap">{item.label}</span>
                        )}
                      </div>

                      {showLabels && item.badge !== undefined && (
                        <span
                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded-[6px] shrink-0 font-mono-num ${modTheme.sidebarBadgeBg}`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>

        {/* Bottom Active Business & Role Info */}
        <div
          className={`shrink-0 p-3 border-t border-[#243B70]/70 bg-[#0B1536] ${
            variant === 'mobile-drawer' ? 'adp-safe-bottom' : ''
          }`}
        >
          {isDesktopCollapsed || isRailVisual ? (
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => (isTabletRail ? setIsOpen(true) : setCollapsed(false))}
                aria-label="Expand sidebar"
                title="Expand sidebar"
                className="flex w-9 h-9 rounded-[9px] items-center justify-center text-[#94A3B8] hover:text-[#FF9D32] hover:bg-[#243B70] transition-colors cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
              <div
                className="w-9 h-9 mx-auto rounded-[10px] bg-[#243B70] border border-[#FF9D32]/35 flex items-center justify-center text-[#FF9D32] font-bold text-xs"
                title={`${getBusinessDisplayName(settings)} (${activeBranch?.name || 'Main'})`}
              >
                {getBusinessDisplayName(settings).slice(0, 1).toUpperCase()}
              </div>
            </div>
          ) : (
            <div>
              <div className="flex items-center justify-between gap-2 mb-0.5">
                <div className="text-[10px] font-semibold tracking-wider text-[#FF9D32]">
                  Active Business
                </div>
                {isDesktop && (
                  <button
                    type="button"
                    onClick={() => setCollapsed(true)}
                    aria-label="Collapse sidebar"
                    title="Collapse sidebar"
                    className="flex w-7 h-7 rounded-[7px] items-center justify-center text-[#94A3B8] hover:text-[#FF9D32] hover:bg-[#243B70] transition-colors cursor-pointer shrink-0"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                )}
              </div>
              <div className="text-xs text-white font-semibold truncate">
                {getBusinessDisplayName(settings)}
              </div>
              {activeBranch && (
                <div className="mt-0.5 text-[11px] text-[#94A3B8] truncate">
                  Branch: {activeBranch.name}
                </div>
              )}
              <div className="mt-2 pt-2 border-t border-[#243B70]/70 text-[11px] text-[#94A3B8] flex items-center justify-between gap-2">
                <span className="shrink-0">Role:</span>
                <span className="font-semibold text-white truncate">
                  {activeRoleDefinition?.name || currentUserRole}
                </span>
              </div>
            </div>
          )}
        </div>
      </aside>
    </>
  );
};
