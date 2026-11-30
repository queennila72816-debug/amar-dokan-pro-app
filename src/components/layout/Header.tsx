import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useTheme } from '../../context/ThemeContext';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { DeviceType, useDeviceLayout } from '../../hooks/useDeviceLayout';
import { getNavItemById } from '../../config/navigation';
import { UserRole } from '../../types';
import { normalizeRoleKey, roleKeyToLegacyUserRole } from '../../utils/rbacDefaults';
import { APP_IDENTITY } from '../../config/appIdentity';
import { PWAInstallButton } from '../common/PWAInstallButton';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import {
  Store,
  Globe,
  Shield,
  LogOut,
  Lock,
  Sun,
  Moon,
  Menu,
  X,
  ChevronRight,
  Crown,
  Plus,
  RefreshCw,
  Wifi,
  WifiOff,
  CloudUpload,
  MoreVertical,
} from 'lucide-react';

interface HeaderProps {
  onOpenPOS: () => void;
  onNavigateTab: (tab: string) => void;
  activeTab: string;
  isSidebarOpen?: boolean;
  onToggleSidebar?: () => void;
  layoutMode?: DeviceType;
}

export const Header: React.FC<HeaderProps> = ({
  onOpenPOS,
  onNavigateTab,
  activeTab,
  isSidebarOpen = false,
  onToggleSidebar,
  layoutMode,
}) => {
  const {
    settings,
    updateSettings,
    currentUserRole,
    setCurrentUserRole,
    isAuthenticatedAdmin,
    roles,
    activeRoleDefinition,
    currentEmployee,
    hasPermission,
    branches,
    activeBranchId,
    setActiveBranchId,
    products,
    customers,
    user,
    signOut,
    isPlatformAdmin,
    platformViewActive,
    setPlatformViewActive,
    userBusinesses,
    setCreateNewBusinessModalOpen,
    activeSubscription,
    isSyncing,
    isOfflineSyncing,
    lastSyncAt,
    syncIndicatorState,
    pendingOfflineCount,
    setOfflineSyncModalOpen,
    refreshAllData,
  } = useApp();

  const deviceLayout = useDeviceLayout();
  const mode: DeviceType = layoutMode || deviceLayout.deviceType;
  const isMobile = mode === 'mobile';
  const isTablet = mode === 'tablet';
  const isDesktop = mode === 'desktop';

  const { theme, toggleTheme } = useTheme();
  const feedback = useActionFeedback();
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);

  const normalizedRole = normalizeRoleKey(currentUserRole);
  const canOpenPOS = hasPermission('pos_new_sale', 'view');
  const displayName =
    currentEmployee?.name ||
    user?.user_metadata?.full_name ||
    user?.email?.split('@')[0] ||
    (normalizedRole === 'super_admin' ? 'Store Admin' : activeRoleDefinition?.name || 'Staff');
  const displayRoleLabel =
    activeRoleDefinition?.name || (normalizedRole === 'super_admin' ? 'Super Admin' : currentUserRole);

  const activeNavMeta = getNavItemById(activeTab);

  // Real database alert notifications
  const alerts = useMemo(() => {
    const outOfStock = products.filter(p => p.isActive !== false && p.currentStock <= 0).length;
    const lowStock = products.filter(p => p.isActive !== false && p.currentStock > 0 && p.currentStock <= p.minStockAlert).length;
    const dueCustomers = customers.filter(c => c.currentDue > 0).length;
    const lossMaking = products.filter(
      p => p.isActive !== false && p.salePrice > 0 && p.salePrice < (p.totalUnitCost || p.purchasePrice)
    ).length;

    const list: {
      id: string;
      title: string;
      detail: string;
      tab: string;
      tone: 'coral' | 'amber' | 'purple';
    }[] = [];

    if (outOfStock > 0 || lowStock > 0) {
      list.push({
        id: 'stock',
        title: `${outOfStock + lowStock} Inventory Stock Alert${outOfStock + lowStock === 1 ? '' : 's'}`,
        detail: `${outOfStock} out of stock, ${lowStock} low stock`,
        tab: 'reorder',
        tone: outOfStock > 0 ? 'coral' : 'amber',
      });
    }
    if (lossMaking > 0) {
      list.push({
        id: 'pricing',
        title: `${lossMaking} Below Break-Even Product${lossMaking === 1 ? '' : 's'}`,
        detail: 'Review pricing in Smart Price Calculator',
        tab: 'pricing-calculator',
        tone: 'coral',
      });
    }
    if (dueCustomers > 0) {
      list.push({
        id: 'dues',
        title: `${dueCustomers} Customer Due Account${dueCustomers === 1 ? '' : 's'}`,
        detail: 'Pending receivable balances ready for collection',
        tab: 'customers',
        tone: 'amber',
      });
    }
    return list;
  }, [products, customers]);

  useEffect(() => {
    if (!notificationsOpen && !moreMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (notificationsOpen && notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotificationsOpen(false);
      }
      if (moreMenuOpen && moreRef.current && !moreRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    const onEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setNotificationsOpen(false);
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    document.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('mousedown', onOutside);
      document.removeEventListener('keydown', onEscape);
    };
  }, [notificationsOpen, moreMenuOpen]);

  const handleBranchChange = (nextId: string) => {
    setActiveBranchId(nextId);
    const branchName = branches.find(b => b.id === nextId)?.name;
    if (branchName) {
      feedback.showInfo('Branch Switched', `Active branch: ${branchName}`, 'header_branch');
    }
  };

  const handleLanguageChange = (langCode: 'en' | 'bn') => {
    updateSettings({ language: langCode });
    feedback.showInfo('Language Updated', langCode === 'bn' ? 'Switched to বাংলা' : 'Switched to English', 'header_lang');
  };

  const handleThemeToggle = () => {
    const nextMode = theme === 'dark' ? 'Light Mode' : 'Dark Mode';
    toggleTheme();
    feedback.showInfo('Theme Updated', `Switched to ${nextMode}`, 'header_theme');
  };

  const syncLabel =
    syncIndicatorState === 'online'
      ? 'Online'
      : syncIndicatorState === 'offline'
      ? pendingOfflineCount > 0
        ? `Offline (${pendingOfflineCount})`
        : 'Offline'
      : syncIndicatorState === 'syncing'
      ? 'Syncing...'
      : `Sync (${pendingOfflineCount})`;

  const syncToneClass =
    syncIndicatorState === 'online'
      ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300 hover:bg-emerald-500/25'
      : syncIndicatorState === 'offline'
      ? 'bg-rose-500/20 border-rose-400/50 text-rose-200 hover:bg-rose-500/30'
      : syncIndicatorState === 'syncing'
      ? 'bg-amber-400/20 border-amber-300/50 text-amber-200'
      : 'bg-orange-500/20 border-orange-400/50 text-orange-200 hover:bg-orange-500/30';

  const syncDotClass =
    syncIndicatorState === 'online'
      ? 'bg-emerald-400'
      : syncIndicatorState === 'offline'
      ? 'bg-rose-400 animate-pulse'
      : syncIndicatorState === 'syncing'
      ? 'bg-amber-300 animate-ping'
      : 'bg-orange-400 animate-pulse';

  const showTabletWide = isTablet && deviceLayout.viewport.width >= 900;
  const showDesktopXL = isDesktop && deviceLayout.viewport.width >= 1366;
  const showDesktopFull = isDesktop && deviceLayout.viewport.width >= 1440;

  return (
    <header
      data-header-mode={mode}
      className={`${
        isMobile
          ? 'min-h-[52px] px-2 py-1 gap-1.5 adp-safe-top'
          : isTablet
          ? 'min-h-14 px-3.5 md:px-5 py-1.5 gap-2'
          : 'min-h-16 px-5 py-1.5 gap-2.5'
      } shrink-0 bg-[#101B3F] text-white border-b border-[#FF9D32]/30 flex flex-nowrap items-center justify-between sticky top-0 z-40 select-none shadow-sm no-print`}
    >
      {/* Zone 1: Navigation Drawer Trigger (Mobile/Tablet) & Brand Identity */}
      <div className="flex items-center gap-2 min-w-0 shrink">
        {onToggleSidebar && !isDesktop && (
          <button
            type="button"
            onClick={onToggleSidebar}
            title={isSidebarOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-label={isSidebarOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="min-w-[40px] min-h-[40px] flex items-center justify-center rounded-[10px] bg-white/10 hover:bg-white/15 active:scale-95 border border-white/15 text-white transition-all cursor-pointer shrink-0"
          >
            {isSidebarOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
          </button>
        )}

        <button
          type="button"
          onClick={() => {
            if (platformViewActive && userBusinesses.length > 0) {
              setPlatformViewActive(false);
            }
            onNavigateTab('dashboard');
          }}
          className="flex items-center gap-2 min-w-0 text-left cursor-pointer group"
        >
          <div
            className={`${
              isMobile ? 'w-8 h-8 rounded-[9px]' : 'w-9 h-9 rounded-[10px]'
            } bg-white p-1 flex items-center justify-center shadow-md shadow-black/25 shrink-0 border border-white/80 transition-transform duration-150 group-hover:scale-[1.03]`}
          >
            {platformViewActive ? (
              <Crown className="w-4 h-4 sm:w-5 sm:h-5 text-[#101B3F] stroke-[2.2]" />
            ) : (
              <img
                src={APP_IDENTITY.symbolPath}
                alt={APP_IDENTITY.name}
                className="w-full h-full object-contain"
              />
            )}
          </div>
          <div className="flex flex-col min-w-0">
            <span className="text-xs sm:text-sm md:text-base font-extrabold tracking-tight text-white leading-tight truncate whitespace-nowrap">
              {APP_IDENTITY.name}
            </span>
            {isMobile ? (
              <span className="text-[10px] font-semibold text-[#FF9D32] truncate max-w-[100px] leading-tight">
                {platformViewActive ? 'Platform' : activeNavMeta?.shortLabel || 'Home'}
              </span>
            ) : isTablet ? (
              <span className="text-[10px] font-semibold text-[#FF9D32] truncate max-w-[150px] leading-tight">
                {platformViewActive ? 'Platform Console' : activeNavMeta?.label || APP_IDENTITY.subtitle}
              </span>
            ) : (
              <span className="text-[10.5px] font-medium text-[#FF9D32] truncate tracking-wide max-w-[180px] xl:max-w-none">
                {platformViewActive ? 'Platform Super Admin Console' : APP_IDENTITY.subtitle}
              </span>
            )}
          </div>
        </button>
      </div>

      {/* Zone 2: Branch, Active Plan, Role & Always-Accessible Language Selector */}
      <div className="flex items-center gap-1.5 xl:gap-2 min-w-0 shrink-0">
        {!platformViewActive ? (
          <>
            {/* Branch Selector (Desktop always, Tablet >=900px, otherwise inside More menu) */}
            {(isDesktop || showTabletWide) && (
              <div className="flex items-center gap-1.5 px-2 xl:px-2.5 py-1.5 min-w-[118px] max-w-[165px] 2xl:max-w-[190px] bg-[#243B70]/55 rounded-[10px] border border-white/15 text-xs text-slate-200 hover:border-[#FF9D32]/50 transition-colors">
                <Module2DIcon moduleId="branches" size={16} />
                {isDesktop && <span className="hidden 2xl:inline text-slate-300 text-[11px] shrink-0">Branch:</span>}
                <select
                  aria-label="Select Branch"
                  value={activeBranchId}
                  onChange={(e) => handleBranchChange(e.target.value)}
                  className="bg-transparent font-semibold text-white focus:outline-none cursor-pointer pr-1 min-w-0 w-full truncate [&>option]:bg-[#101B3F] [&>option]:text-white"
                >
                  {branches.length === 0 ? (
                    <option value="">No Branch</option>
                  ) : (
                    branches.map(b => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))
                  )}
                </select>
              </div>
            )}

            {/* Active SaaS Plan Trigger (Desktop 1440px+ inline, smaller viewports in More menu) */}
            {activeSubscription && showDesktopFull && (
              <button
                type="button"
                onClick={() => onNavigateTab('billing')}
                title="View SaaS Plan, Quota & Support"
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-[10px] border border-[#FF9D32]/40 bg-[#FF9D32]/15 hover:bg-[#FF9D32]/25 text-white text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer shrink-0"
              >
                <Crown className="w-3.5 h-3.5 text-[#FF9D32]" />
                <span>{activeSubscription.plan?.name || activeSubscription.planCode}</span>
              </button>
            )}

            {/* Role Selector (Desktop 1200px+ inline, Tablet/Mobile in More menu) */}
            {isDesktop && (
              isAuthenticatedAdmin ? (
                <div className="flex items-center gap-1.5 px-2.5 py-1.5 min-w-[120px] max-w-[165px] bg-[#243B70]/55 rounded-[10px] border border-white/15 text-xs hover:border-[#FF9D32]/50 transition-colors">
                  <Shield className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                  <span className="hidden 2xl:inline text-slate-300 text-[11px] shrink-0">Role:</span>
                  <select
                    aria-label="Select User Role"
                    value={normalizedRole}
                    onChange={(e) => setCurrentUserRole(roleKeyToLegacyUserRole(e.target.value) as UserRole)}
                    className="bg-transparent font-semibold text-white focus:outline-none cursor-pointer pr-1 min-w-0 w-full truncate [&>option]:bg-[#101B3F] [&>option]:text-white"
                  >
                    {roles.map(r => (
                      <option key={r.id} value={r.roleKey}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div
                  className="flex items-center gap-1.5 px-2.5 py-1.5 bg-[#243B70]/55 rounded-[10px] border border-white/15 text-xs text-slate-200 shrink-0"
                  title="Role is enforced by Store Administrator"
                >
                  <Lock className="w-3.5 h-3.5 text-[#FF9D32]" />
                  <span className="font-semibold whitespace-nowrap">{displayRoleLabel}</span>
                </div>
              )
            )}
          </>
        ) : (
          !isMobile && (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-[10px] bg-[#FF9D32]/15 border border-[#FF9D32]/40 text-xs font-semibold text-white whitespace-nowrap">
              <Crown className="w-3.5 h-3.5 text-[#FF9D32]" />
              <span>Platform Governance Mode</span>
            </div>
          )
        )}

        {/* Language Selector — Always visible, readable & clickable at every viewport */}
        <div
          className={`flex items-center gap-1 ${
            isMobile ? 'px-2 min-w-[74px] min-h-[38px]' : 'px-2.5 min-w-[96px] min-h-[36px]'
          } py-1 text-xs font-medium rounded-[10px] text-slate-200 bg-[#243B70]/70 border border-white/20 hover:border-[#FF9D32]/60 transition-colors shrink-0`}
        >
          <Globe className="w-3.5 h-3.5 text-[#FF9D32] shrink-0" />
          <select
            aria-label="Select Language"
            value={settings.language || 'en'}
            onChange={(e) => handleLanguageChange(e.target.value as 'en' | 'bn')}
            className="bg-transparent font-semibold text-white focus:outline-none cursor-pointer min-w-0 flex-1 [&>option]:bg-[#101B3F] [&>option]:text-white"
          >
            <option value="en">{isMobile ? 'EN' : 'English'}</option>
            <option value="bn">বাংলা</option>
          </select>
        </div>
      </div>

      {/* Zone 3: Connectivity Status, Refresh, PWA Install, Platform, Theme, Notifications, POS CTA, Profile, Logout & More Menu */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {/* Persistent Connectivity & Offline Queue Indicator */}
        {!platformViewActive && (
          <button
            type="button"
            onClick={() => setOfflineSyncModalOpen(true)}
            title={
              syncIndicatorState === 'online'
                ? 'Internet Connected — All sales synced'
                : syncIndicatorState === 'offline'
                ? `Internet Disconnected${pendingOfflineCount > 0 ? ` (${pendingOfflineCount} offline sale${pendingOfflineCount === 1 ? '' : 's'} queued)` : ''}`
                : syncIndicatorState === 'syncing'
                ? 'Synchronizing data with cloud...'
                : `Sync Pending: ${pendingOfflineCount} offline transaction${pendingOfflineCount === 1 ? '' : 's'} waiting`
            }
            aria-label={`Connectivity status: ${syncLabel}`}
            className={`flex items-center gap-1.5 ${
              isMobile ? 'px-2 min-w-[38px] min-h-[38px] justify-center' : 'px-2.5 min-h-[36px]'
            } py-1 rounded-[10px] border text-[11px] font-bold transition-colors whitespace-nowrap cursor-pointer ${syncToneClass}`}
          >
            <span className={`w-2 h-2 rounded-full shrink-0 ${syncDotClass}`} />
            {!isMobile && (
              <>
                {syncIndicatorState === 'online' && <Wifi className="w-3.5 h-3.5" />}
                {syncIndicatorState === 'offline' && <WifiOff className="w-3.5 h-3.5" />}
                {syncIndicatorState === 'syncing' && <RefreshCw className="w-3.5 h-3.5 animate-spin" />}
                {syncIndicatorState === 'pending' && <CloudUpload className="w-3.5 h-3.5" />}
                <span>{syncLabel}</span>
              </>
            )}
          </button>
        )}

        {/* Smart Refresh Button (Desktop inline, Tablet/Mobile in More menu) */}
        {!platformViewActive && isDesktop && (
          <button
            type="button"
            onClick={() => refreshAllData()}
            disabled={isSyncing || isOfflineSyncing}
            aria-label="Refresh Data"
            title={
              lastSyncAt
                ? `Refresh Data without logout · Last refreshed: ${new Date(lastSyncAt).toLocaleTimeString()}`
                : 'Refresh Data without logout'
            }
            className="flex items-center justify-center gap-1.5 min-w-[36px] min-h-[36px] px-2.5 py-1.5 rounded-[10px] bg-[#243B70]/65 hover:bg-[#243B70] active:scale-95 border border-white/15 hover:border-[#FF9D32]/50 text-slate-100 text-[11px] font-bold transition-all disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#FF9D32] ${isSyncing || isOfflineSyncing ? 'animate-spin' : ''}`} />
            {showDesktopXL && <span>{isSyncing ? 'Refreshing...' : 'Refresh'}</span>}
          </button>
        )}

        {showDesktopFull && <PWAInstallButton />}

        {isPlatformAdmin && showDesktopFull && (
          <div>
            {platformViewActive ? (
              userBusinesses.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setPlatformViewActive(false)}
                  className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-[10px] bg-[#243B70] hover:brightness-110 text-white border border-[#FF9D32]/45 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Store className="w-3.5 h-3.5 text-[#FF9D32]" />
                  <span>My Shop</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setCreateNewBusinessModalOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-[10px] bg-[#243B70] hover:brightness-110 text-white border border-[#FF9D32]/45 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-[#FF9D32]" />
                  <span>Create Shop</span>
                </button>
              )
            ) : (
              <button
                type="button"
                onClick={() => setPlatformViewActive(true)}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-[10px] bg-[#FF9D32] hover:brightness-105 text-[#101B3F] transition-all whitespace-nowrap cursor-pointer"
              >
                <Crown className="w-3.5 h-3.5" />
                <span>Platform Console</span>
              </button>
            )}
          </div>
        )}

        {/* Light / Dark Theme Switcher (Desktop & Wide Tablet inline, Mobile inside More) */}
        {(isDesktop || showTabletWide) && (
          <button
            type="button"
            onClick={handleThemeToggle}
            aria-label={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
            className="flex items-center justify-center min-w-[36px] min-h-[36px] p-2 rounded-[10px] bg-[#243B70]/55 hover:bg-[#243B70] active:scale-95 border border-white/15 hover:border-[#FF9D32]/50 text-[#FF9D32] transition-all cursor-pointer"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        )}

        {/* Notifications Bell (Real Database Alerts) */}
        {!platformViewActive && (
          <div className="relative" ref={notifRef}>
            <button
              type="button"
              onClick={() => {
                setNotificationsOpen(v => !v);
                setMoreMenuOpen(false);
              }}
              aria-label="Notifications"
              title="Operational Notifications"
              className={`group relative ${
                isMobile ? 'min-w-[38px] min-h-[38px]' : 'min-w-[36px] min-h-[36px]'
              } p-1.5 rounded-[10px] bg-[#243B70]/55 hover:bg-[#243B70] active:scale-95 border border-white/15 hover:border-[#FF9D32]/50 text-slate-200 transition-all cursor-pointer flex items-center justify-center`}
            >
              <Module2DIcon moduleId="notifications" size={19} />
              {alerts.length > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#FF9D32] text-[#101B3F] text-[9.5px] font-bold flex items-center justify-center shadow-xs">
                  {alerts.length}
                </span>
              )}
            </button>

            {notificationsOpen && (
              <div className="adp-dropdown-enter absolute right-0 mt-2 w-[calc(100vw-1rem)] max-w-[330px] sm:w-80 bg-white dark:bg-[#101B3F] text-[#172033] dark:text-white rounded-[14px] border border-[#E2E8F0] dark:border-[#243B70] shadow-xl z-50 overflow-hidden">
                <div className="px-4 py-3 bg-[#101B3F] text-white border-b border-[#FF9D32]/30 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Module2DIcon moduleId="notifications" size={20} />
                    <span className="text-xs font-bold tracking-wide">Business Alerts</span>
                  </div>
                  <span className="text-[10px] font-semibold text-[#FF9D32]">
                    {alerts.length} active
                  </span>
                </div>
                <div className="divide-y divide-[#E2E8F0] dark:divide-[#243B70] max-h-72 overflow-y-auto">
                  {alerts.length === 0 ? (
                    <div className="p-6 text-center text-xs text-[#64748B] dark:text-slate-400 flex flex-col items-center gap-2">
                      <Module2DIcon moduleId="notifications" size="empty" />
                      <span>All inventory, pricing, and accounts look healthy.</span>
                    </div>
                  ) : (
                    alerts.map(al => (
                      <button
                        key={al.id}
                        type="button"
                        onClick={() => {
                          onNavigateTab(al.tab);
                          setNotificationsOpen(false);
                        }}
                        className="group w-full p-3 text-left flex items-start justify-between gap-2.5 hover:bg-slate-50 dark:hover:bg-[#182954] transition-colors cursor-pointer"
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <Module2DIcon
                            moduleId={
                              al.id === 'stock'
                                ? 'reorder'
                                : al.id === 'dues'
                                ? 'due-management'
                                : 'pricing-calculator'
                            }
                            size={28}
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-semibold truncate">{al.title}</div>
                            <div className="text-[11px] text-[#64748B] dark:text-slate-400 truncate">
                              {al.detail}
                            </div>
                          </div>
                        </div>
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-1" />
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Primary POS CTA (Desktop & Tablet top header; on Mobile POS lives in Bottom Nav + Drawer) */}
        {!platformViewActive && canOpenPOS && !isMobile && (
          activeTab !== 'pos' ? (
            <button
              type="button"
              onClick={onOpenPOS}
              title="Open Sales POS Terminal"
              className="group flex items-center justify-center gap-1.5 px-3 min-h-[36px] text-xs font-bold text-[#101B3F] bg-[#FF9D32] hover:brightness-105 active:scale-[0.98] transition-all rounded-[10px] shadow-md shadow-black/25 whitespace-nowrap cursor-pointer"
            >
              <Module2DIcon moduleId="pos" size={18} />
              <span>{isTablet ? 'POS' : 'New Sale (POS)'}</span>
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 min-h-[36px] bg-[#243B70] text-[#FF9D32] border border-[#FF9D32]/50 rounded-[10px] text-xs font-semibold whitespace-nowrap">
              <Module2DIcon moduleId="pos" size={17} />
              <span>POS Active</span>
            </span>
          )
        )}

        {/* User Profile (Desktop inline, Mobile/Tablet inside More menu) */}
        {isDesktop && (
          <div
            className="flex items-center gap-2 px-2 py-1 min-h-[36px] rounded-[10px] bg-[#243B70]/55 border border-white/15"
            title={`${displayName} (${normalizedRole === 'super_admin' ? 'Admin' : displayRoleLabel})`}
          >
            <div className="w-6 h-6 rounded-[7px] bg-[#FF9D32] text-[#101B3F] font-extrabold text-xs flex items-center justify-center shrink-0">
              {displayName.slice(0, 1).toUpperCase()}
            </div>
            {showDesktopXL && (
              <div className="flex flex-col min-w-0 text-left">
                <span className="text-xs font-semibold text-white truncate max-w-[105px] leading-tight">
                  {displayName}
                </span>
                <span className="text-[10px] text-[#FF9D32] truncate max-w-[105px] leading-tight">
                  {normalizedRole === 'super_admin' ? 'Admin' : displayRoleLabel}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Logout (Desktop inline, Tablet wide inline, Mobile/Narrow Tablet inside More menu) */}
        {(isDesktop || showTabletWide) && (
          <button
            type="button"
            onClick={() => signOut()}
            aria-label="Logout"
            title={user ? `Signed in as ${user.email}. Click to Logout` : 'Logout'}
            className="flex items-center justify-center gap-1.5 min-w-[36px] min-h-[36px] px-2.5 py-1.5 text-xs font-semibold text-slate-300 hover:text-white hover:bg-[#F06464]/20 hover:border-[#F06464]/50 active:scale-95 rounded-[10px] border border-white/15 bg-[#243B70]/45 transition-all cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-4 h-4" />
            {showDesktopFull && <span>Logout</span>}
          </button>
        )}

        {/* Responsive Overflow "More" Menu (always available on Mobile/Tablet, or Desktop <1440px) */}
        {!showDesktopFull && (
          <div className="relative" ref={moreRef}>
            <button
              type="button"
              onClick={() => {
                setMoreMenuOpen(v => !v);
                setNotificationsOpen(false);
              }}
              aria-label="More header controls"
              aria-expanded={moreMenuOpen}
              title="More options (Branch, Role, Sync, Theme, Profile & Logout)"
              className={`${
                isMobile ? 'min-w-[38px] min-h-[38px] px-2' : 'min-w-[36px] min-h-[36px] px-2.5'
              } flex items-center justify-center gap-1 rounded-[10px] border text-xs font-semibold transition-all cursor-pointer ${
                moreMenuOpen
                  ? 'bg-[#FF9D32] text-[#101B3F] border-[#FF9D32]'
                  : 'bg-[#243B70]/70 hover:bg-[#243B70] text-white border-white/20 hover:border-[#FF9D32]/50'
              }`}
            >
              <MoreVertical className="w-4 h-4 shrink-0" />
              {isTablet && <span className="text-[11px] font-bold">More</span>}
            </button>

            {moreMenuOpen && (
              <div className="adp-dropdown-enter absolute right-0 mt-2 w-[calc(100vw-1rem)] max-w-[320px] max-h-[calc(100dvh-4.5rem)] overflow-y-auto bg-white dark:bg-[#101B3F] text-[#172033] dark:text-white rounded-[14px] border border-[#E2E8F0] dark:border-[#243B70] shadow-2xl z-50 p-3 space-y-3">
                {/* User Profile Card inside More Menu */}
                <div className="flex items-center gap-2.5 p-2.5 rounded-[10px] bg-slate-50 dark:bg-[#182954] border border-slate-200 dark:border-[#243B70]">
                  <div className="w-8 h-8 rounded-[9px] bg-[#FF9D32] text-[#101B3F] font-extrabold text-sm flex items-center justify-center shrink-0">
                    {displayName.slice(0, 1).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold truncate">{displayName}</div>
                    <div className="text-[11px] text-[#087F8C] dark:text-[#FF9D32] font-semibold truncate">
                      {normalizedRole === 'super_admin' ? 'Admin' : displayRoleLabel}
                    </div>
                  </div>
                  {activeSubscription && (
                    <button
                      type="button"
                      onClick={() => {
                        onNavigateTab('billing');
                        setMoreMenuOpen(false);
                      }}
                      className="px-2 py-1 rounded-[7px] bg-[#101B3F] text-[#FF9D32] border border-[#FF9D32]/40 text-[10px] font-bold shrink-0 cursor-pointer"
                    >
                      {activeSubscription.plan?.name || activeSubscription.planCode}
                    </button>
                  )}
                </div>

                {!platformViewActive && (
                  <div className="space-y-2.5">
                    {/* Branch Selector inside More Menu (Mobile & narrow Tablet) */}
                    {!isDesktop && !showTabletWide && (
                      <div className="space-y-1">
                        <label className="block text-[10.5px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          Active Branch
                        </label>
                        <div className="flex items-center gap-2 px-2.5 py-2 min-h-[42px] rounded-[10px] bg-slate-50 dark:bg-[#0D1736] border border-slate-200 dark:border-[#243B70] text-xs">
                          <Module2DIcon moduleId="branches" size={18} />
                          <select
                            aria-label="Select Branch (Menu)"
                            value={activeBranchId}
                            onChange={(e) => handleBranchChange(e.target.value)}
                            className="bg-transparent font-semibold w-full min-w-0 focus:outline-none cursor-pointer"
                          >
                            {branches.length === 0 ? (
                              <option value="">No Branch</option>
                            ) : (
                              branches.map(b => (
                                <option key={b.id} value={b.id}>
                                  {b.name}
                                </option>
                              ))
                            )}
                          </select>
                        </div>
                      </div>
                    )}

                    {/* Role Selector inside More Menu (Mobile & Tablet) */}
                    {!isDesktop && (
                      <div className="space-y-1">
                        <label className="block text-[10.5px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                          Access Role
                        </label>
                        {isAuthenticatedAdmin ? (
                          <div className="flex items-center gap-2 px-2.5 py-2 min-h-[42px] rounded-[10px] bg-slate-50 dark:bg-[#0D1736] border border-slate-200 dark:border-[#243B70] text-xs">
                            <Shield className="w-4 h-4 text-[#10B981] shrink-0" />
                            <select
                              aria-label="Select User Role (Menu)"
                              value={normalizedRole}
                              onChange={(e) => setCurrentUserRole(roleKeyToLegacyUserRole(e.target.value) as UserRole)}
                              className="bg-transparent font-semibold w-full min-w-0 focus:outline-none cursor-pointer"
                            >
                              {roles.map(r => (
                                <option key={r.id} value={r.roleKey}>
                                  {r.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        ) : (
                          <div className="flex items-center gap-2 px-2.5 py-2 min-h-[42px] rounded-[10px] bg-slate-50 dark:bg-[#0D1736] border border-slate-200 dark:border-[#243B70] text-xs">
                            <Lock className="w-4 h-4 text-[#FF9D32]" />
                            <span className="font-semibold">{displayRoleLabel}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Quick Utility Grid inside More Menu */}
                <div className="grid grid-cols-1 gap-1.5 pt-1 border-t border-slate-200 dark:border-[#243B70]">
                  {!platformViewActive && isMobile && (
                    <button
                      type="button"
                      onClick={() => {
                        setOfflineSyncModalOpen(true);
                        setMoreMenuOpen(false);
                      }}
                      className="w-full min-h-[42px] flex items-center justify-between px-3 py-2 rounded-[10px] bg-slate-50 dark:bg-[#182954] hover:bg-slate-100 dark:hover:bg-[#1F3568] text-xs font-semibold cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        {syncIndicatorState === 'offline' ? (
                          <WifiOff className="w-4 h-4 text-rose-500" />
                        ) : (
                          <Wifi className="w-4 h-4 text-emerald-500" />
                        )}
                        <span>Sync &amp; Connectivity</span>
                      </span>
                      <span className="font-bold text-[11px]">{syncLabel}</span>
                    </button>
                  )}

                  {!platformViewActive && !isDesktop && (
                    <button
                      type="button"
                      onClick={() => {
                        refreshAllData();
                        setMoreMenuOpen(false);
                      }}
                      disabled={isSyncing || isOfflineSyncing}
                      className="w-full min-h-[42px] flex items-center justify-between px-3 py-2 rounded-[10px] bg-slate-50 dark:bg-[#182954] hover:bg-slate-100 dark:hover:bg-[#1F3568] text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <span className="flex items-center gap-2">
                        <RefreshCw className={`w-4 h-4 text-[#FF9D32] ${isSyncing || isOfflineSyncing ? 'animate-spin' : ''}`} />
                        <span>{isSyncing ? 'Refreshing Data...' : 'Refresh Data'}</span>
                      </span>
                    </button>
                  )}

                  {!isDesktop && !showTabletWide && (
                    <button
                      type="button"
                      onClick={() => {
                        handleThemeToggle();
                        setMoreMenuOpen(false);
                      }}
                      className="w-full min-h-[42px] flex items-center justify-between px-3 py-2 rounded-[10px] bg-slate-50 dark:bg-[#182954] hover:bg-slate-100 dark:hover:bg-[#1F3568] text-xs font-semibold cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        {theme === 'dark' ? <Sun className="w-4 h-4 text-[#FF9D32]" /> : <Moon className="w-4 h-4 text-[#243B70]" />}
                        <span>{theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}</span>
                      </span>
                    </button>
                  )}

                  {activeSubscription && (
                    <button
                      type="button"
                      onClick={() => {
                        onNavigateTab('billing');
                        setMoreMenuOpen(false);
                      }}
                      className="w-full min-h-[42px] flex items-center justify-between px-3 py-2 rounded-[10px] bg-slate-50 dark:bg-[#182954] hover:bg-slate-100 dark:hover:bg-[#1F3568] text-xs font-semibold cursor-pointer"
                    >
                      <span className="flex items-center gap-2">
                        <Crown className="w-4 h-4 text-[#FF9D32]" />
                        <span>Plan &amp; Support</span>
                      </span>
                      <span className="text-[11px] font-bold text-[#087F8C] dark:text-[#FF9D32]">
                        {activeSubscription.plan?.name || activeSubscription.planCode}
                      </span>
                    </button>
                  )}

                  {isPlatformAdmin && (
                    platformViewActive ? (
                      userBusinesses.length > 0 ? (
                        <button
                          type="button"
                          onClick={() => {
                            setPlatformViewActive(false);
                            setMoreMenuOpen(false);
                          }}
                          className="w-full min-h-[42px] flex items-center gap-2 px-3 py-2 rounded-[10px] bg-[#243B70] text-white text-xs font-bold cursor-pointer"
                        >
                          <Store className="w-4 h-4 text-[#FF9D32]" />
                          <span>Return to My Shop</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setCreateNewBusinessModalOpen(true);
                            setMoreMenuOpen(false);
                          }}
                          className="w-full min-h-[42px] flex items-center gap-2 px-3 py-2 rounded-[10px] bg-[#243B70] text-white text-xs font-bold cursor-pointer"
                        >
                          <Plus className="w-4 h-4 text-[#FF9D32]" />
                          <span>Create Shop</span>
                        </button>
                      )
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setPlatformViewActive(true);
                          setMoreMenuOpen(false);
                        }}
                        className="w-full min-h-[42px] flex items-center gap-2 px-3 py-2 rounded-[10px] bg-[#FF9D32] text-[#101B3F] text-xs font-bold cursor-pointer"
                      >
                        <Crown className="w-4 h-4" />
                        <span>Platform Console</span>
                      </button>
                    )
                  )}

                  <div className="pt-1">
                    <PWAInstallButton forceShowLabel />
                  </div>

                  {!isDesktop && !showTabletWide && (
                    <button
                      type="button"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        signOut();
                      }}
                      className="w-full min-h-[42px] flex items-center gap-2 px-3 py-2 rounded-[10px] bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-800/50 text-xs font-bold cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>Logout</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
};
