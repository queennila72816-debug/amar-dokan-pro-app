import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { DeviceType, useDeviceLayout } from '../../hooks/useDeviceLayout';
import { getNavItemById, getNavLabel, getNavShortLabel } from '../../config/navigation';
import { normalizeRoleKey } from '../../utils/rbacDefaults';
import { APP_IDENTITY } from '../../config/appIdentity';
import { useTranslation } from '../../i18n';
import { PWAInstallButton } from '../common/PWAInstallButton';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import { prefetchRoute } from '../../utils/routePrefetch';
import {
  computeBranchAlertCounts,
  resolveBranchScope,
} from '../../utils/dashboardMetrics';
import {
  Store,
  LogOut,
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
  Globe,
} from 'lucide-react';

interface HeaderProps {
  onOpenPOS: () => void;
  onNavigateTab: (tab: string) => void;
  activeTab: string;
  isSidebarOpen?: boolean;
  onToggleSidebar?: () => void;
  layoutMode?: DeviceType;
}

export const Header: React.FC<HeaderProps> = React.memo(({
  onOpenPOS,
  onNavigateTab,
  activeTab,
  isSidebarOpen = false,
  onToggleSidebar,
  layoutMode,
}) => {
  const {
    currentUserRole,
    activeRoleDefinition,
    currentEmployee,
    hasPermission,
    branches,
    authorizedBranches,
    activeBranchId,
    setActiveBranchId,
    products,
    customers,
    sales,
    installmentAgreements,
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
  const { language, setLanguage, availableLanguages, t, bi, formatNum } = useTranslation();
  const mode: DeviceType = layoutMode || deviceLayout.deviceType;
  const isMobile = mode === 'mobile';
  const isTablet = mode === 'tablet';
  const isDesktop = mode === 'desktop';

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
    (normalizedRole === 'super_admin'
      ? bi('Store Admin', 'স্টোর অ্যাডমিন')
      : activeRoleDefinition?.name || t('common.staff'));
  const displayRoleLabel =
    activeRoleDefinition?.name ||
    (normalizedRole === 'super_admin' ? t('common.admin') : currentUserRole);

  const authorizedBranchIds = useMemo(
    () => authorizedBranches.map(b => b.id),
    [authorizedBranches]
  );

  const branchScope = useMemo(
    () => resolveBranchScope({ branches, activeBranchId, authorizedBranchIds }),
    [branches, activeBranchId, authorizedBranchIds]
  );
  const activeBranch = branchScope.activeBranch;

  // Real database alert notifications (branch-scoped via shared single source of truth)
  const alerts = useMemo(() => {
    const counts = computeBranchAlertCounts({
      products,
      customers,
      sales,
      installmentAgreements,
      branches,
      activeBranchId,
      authorizedBranchIds,
    });
    const outOfStock = counts.outOfStockCount;
    const lowStock = counts.lowStockCount;
    const dueCustomers = counts.dueCustomersCount;
    const lossMaking = counts.lossMakingCount;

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
        title: t('header.stockAlertTitle', { count: outOfStock + lowStock }),
        detail: t('header.stockAlertDetail', { out: outOfStock, low: lowStock }),
        tab: 'reorder',
        tone: outOfStock > 0 ? 'coral' : 'amber',
      });
    }
    if (lossMaking > 0) {
      list.push({
        id: 'pricing',
        title: t('header.lossAlertTitle', { count: lossMaking }),
        detail: t('header.lossAlertDetail'),
        tab: 'pricing-calculator',
        tone: 'coral',
      });
    }
    if (dueCustomers > 0) {
      list.push({
        id: 'dues',
        title: t('header.dueAlertTitle', { count: dueCustomers }),
        detail: t('header.dueAlertDetail'),
        tab: 'customers',
        tone: 'amber',
      });
    }
    return list;
  }, [
    products,
    customers,
    sales,
    installmentAgreements,
    branches,
    activeBranchId,
    authorizedBranchIds,
    t,
  ]);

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
  };

  const syncLabel =
    syncIndicatorState === 'online'
      ? t('header.online')
      : syncIndicatorState === 'offline'
      ? pendingOfflineCount > 0
        ? t('header.offlineCount', { count: pendingOfflineCount })
        : t('header.offline')
      : syncIndicatorState === 'syncing'
      ? t('header.syncing')
      : t('header.syncPending', { count: pendingOfflineCount });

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
      } w-full max-w-full min-w-0 shrink-0 bg-[#101B3F] text-white border-b border-[#FF9D32]/30 flex flex-nowrap items-center justify-between sticky top-0 z-40 select-none shadow-sm no-print`}
    >
      {/* Zone 1: Navigation Drawer Trigger (Mobile/Tablet), Brand Identity & Branch */}
      <div className="flex items-center gap-1.5 sm:gap-2 flex-1 min-w-0 overflow-hidden">
        {onToggleSidebar && !isDesktop && (
          <button
            type="button"
            onClick={onToggleSidebar}
            title={isSidebarOpen ? t('header.closeMenu') : t('header.openMenu')}
            aria-label={isSidebarOpen ? t('header.closeMenu') : t('header.openMenu')}
            className="min-w-[36px] min-h-[36px] sm:min-w-[40px] sm:min-h-[40px] flex items-center justify-center rounded-[10px] bg-white/10 hover:bg-white/15 active:scale-95 border border-white/15 text-white transition-all cursor-pointer shrink-0"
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
          className="flex items-center gap-1.5 sm:gap-2 min-w-0 shrink-0 text-left cursor-pointer group"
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
              <span className="text-[10px] font-semibold text-[#FF9D32] truncate max-w-[74px] sm:max-w-[92px] leading-tight">
                {platformViewActive ? bi('Platform', 'প্ল্যাটফর্ম') : getNavShortLabel(getNavItemById(activeTab), t)}
              </span>
            ) : isTablet ? (
              <span className="text-[10px] font-semibold text-[#FF9D32] truncate max-w-[125px] lg:max-w-[140px] leading-tight">
                {platformViewActive ? t('header.platformConsole') : getNavLabel(getNavItemById(activeTab), t)}
              </span>
            ) : (
              <span className="text-[10.5px] font-medium text-[#FF9D32] truncate tracking-wide max-w-[165px] 2xl:max-w-[220px]">
                {platformViewActive
                  ? bi('Platform Super Admin Console', 'প্ল্যাটফর্ম সুপার অ্যাডমিন কনসোল')
                  : t('common.tagline')}
              </span>
            )}
          </div>
        </button>

        {/* Single Branch Selector Dropdown & Plan Trigger */}
        {!platformViewActive ? (
          <>
            {(isDesktop || isTablet) && (
              <>
                <div
                  aria-hidden="true"
                  className="flex-1 min-w-[12px] md:min-w-[20px] lg:min-w-[40px] xl:min-w-[64px] max-w-[176px]"
                />
                <div className="min-w-0 flex items-center overflow-hidden">
                  <div className="inline-flex items-center gap-1.5 sm:gap-2 px-2.5 xl:px-3 py-1.5 min-h-[34px] max-w-full min-w-0 overflow-hidden bg-[#243B70]/65 rounded-[10px] border border-[#FF9D32]/45 hover:border-[#FF9D32]/75 text-xs text-slate-200 transition-colors shadow-xs">
                    <span className="shrink-0 flex items-center">
                      <Module2DIcon moduleId="branches" size={16} />
                    </span>
                    {isDesktop && (
                      <span className="hidden 2xl:inline text-slate-300 text-[11px] shrink-0 whitespace-nowrap">
                        {t('header.branchLabel')}
                      </span>
                    )}
                    <select
                      data-testid="header-branch-selector"
                      aria-label={t('header.selectBranch')}
                      title={
                        branchScope.isAllBranches
                          ? t('common.allBranches')
                          : activeBranch?.name || t('header.selectBranch')
                      }
                      value={branchScope.isAllBranches ? 'all' : branchScope.effectiveBranchId || ''}
                      onChange={(e) => handleBranchChange(e.target.value)}
                      className="bg-transparent font-bold text-white text-xs xl:text-[13px] focus:outline-none cursor-pointer pr-1 flex-1 min-w-0 max-w-full truncate [&>option]:bg-[#101B3F] [&>option]:text-white"
                    >
                      {authorizedBranches.length === 0 ? (
                        <option value="">{t('header.noBranch')}</option>
                      ) : (
                        <>
                          {authorizedBranches.length > 1 && (
                            <option value="all">{t('common.allBranches')}</option>
                          )}
                          {authorizedBranches.map(b => (
                            <option key={b.id} value={b.id}>
                              {b.name}
                            </option>
                          ))}
                        </>
                      )}
                    </select>
                  </div>
                </div>
              </>
            )}

            {activeSubscription && showDesktopFull && (
              <button
                type="button"
                onMouseEnter={() => { void prefetchRoute('billing'); }}
                onFocus={() => { void prefetchRoute('billing'); }}
                onClick={() => onNavigateTab('billing')}
                title={t('header.planAndSupport')}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-[10px] border border-[#FF9D32]/40 bg-[#FF9D32]/15 hover:bg-[#FF9D32]/25 text-white text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer shrink-0"
              >
                <Crown className="w-3.5 h-3.5 text-[#FF9D32]" />
                <span>{activeSubscription.plan?.name || activeSubscription.planCode}</span>
              </button>
            )}
          </>
        ) : (
          !isMobile && (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-[10px] bg-[#FF9D32]/15 border border-[#FF9D32]/40 text-xs font-semibold text-white whitespace-nowrap">
              <Crown className="w-3.5 h-3.5 text-[#FF9D32]" />
              <span>{t('header.platformGovernance')}</span>
            </div>
          )
        )}
      </div>

      {/* Zone 2: Connectivity Status, Refresh, Language Switcher, PWA Install, Platform, Notifications, POS CTA, User Profile, Logout & More Menu */}
      <div className="flex items-center gap-1 sm:gap-1.5 md:gap-2 shrink-0">
        {!platformViewActive && (
          <button
            type="button"
            onClick={() => setOfflineSyncModalOpen(true)}
            title={
              syncIndicatorState === 'online'
                ? bi('Internet Connected — All sales synced', 'ইন্টারনেট সংযুক্ত — সব বিক্রয় সিঙ্ক হয়েছে')
                : syncIndicatorState === 'offline'
                ? bi(
                    `Internet Disconnected${pendingOfflineCount > 0 ? ` (${pendingOfflineCount} offline sale queued)` : ''}`,
                    `ইন্টারনেট সংযোগ নেই${pendingOfflineCount > 0 ? ` (${formatNum(pendingOfflineCount)}টি অফলাইন বিক্রয় জমা)` : ''}`
                  )
                : syncIndicatorState === 'syncing'
                ? bi('Synchronizing data with cloud...', 'ক্লাউডের সাথে তথ্য সিঙ্ক হচ্ছে...')
                : bi(
                    `Sync Pending: ${pendingOfflineCount} offline transactions waiting`,
                    `সিঙ্ক বাকি: ${formatNum(pendingOfflineCount)}টি অফলাইন লেনদেন অপেক্ষমাণ`
                  )
            }
            aria-label={`${t('header.syncAndConnectivity')}: ${syncLabel}`}
            className={`flex items-center gap-1.5 ${
              isMobile ? 'px-1.5 min-w-[34px] min-h-[36px] justify-center' : 'px-2.5 min-h-[36px]'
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

        {/* Global Instant Language Selector (Desktop & Tablet Top Bar) */}
        {!isMobile && (
          <div
            className="flex items-center gap-1 px-2 py-1 min-h-[36px] min-w-[88px] bg-[#243B70]/60 rounded-[10px] border border-white/15 hover:border-[#FF9D32]/55 text-xs text-white transition-colors shrink-0"
            title={t('common.language')}
          >
            <Globe className="w-3.5 h-3.5 text-[#FF9D32] shrink-0" />
            <select
              data-testid="header-language-selector"
              aria-label={t('common.language')}
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="bg-transparent font-bold text-white text-[11px] focus:outline-none cursor-pointer pr-0.5 [&>option]:bg-[#101B3F] [&>option]:text-white"
            >
              {availableLanguages.map(lang => (
                <option key={lang.code} value={lang.code}>
                  {lang.nativeLabel}
                </option>
              ))}
            </select>
          </div>
        )}

        {!platformViewActive && isDesktop && (
          <button
            type="button"
            onClick={() => refreshAllData()}
            disabled={isSyncing || isOfflineSyncing}
            aria-label={t('header.refreshData')}
            title={
              lastSyncAt
                ? `${t('header.refreshData')} · ${new Date(lastSyncAt).toLocaleTimeString(
                    language === 'bn' ? 'bn-BD' : 'en-US'
                  )}`
                : t('header.refreshData')
            }
            className="flex items-center justify-center gap-1.5 min-w-[36px] min-h-[36px] px-2.5 py-1.5 rounded-[10px] bg-[#243B70]/65 hover:bg-[#243B70] active:scale-95 border border-white/15 hover:border-[#FF9D32]/50 text-slate-100 text-[11px] font-bold transition-all disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#FF9D32] ${isSyncing || isOfflineSyncing ? 'animate-spin' : ''}`} />
            {showDesktopXL && <span>{isSyncing ? t('common.refreshing') : t('common.refresh')}</span>}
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
                  <span>{t('header.myShop')}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setCreateNewBusinessModalOpen(true)}
                  className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-[10px] bg-[#243B70] hover:brightness-110 text-white border border-[#FF9D32]/45 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-[#FF9D32]" />
                  <span>{t('header.createShop')}</span>
                </button>
              )
            ) : (
              <button
                type="button"
                onMouseEnter={() => { void prefetchRoute('platform'); }}
                onFocus={() => { void prefetchRoute('platform'); }}
                onClick={() => setPlatformViewActive(true)}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-bold rounded-[10px] bg-[#FF9D32] hover:brightness-105 text-[#101B3F] transition-all whitespace-nowrap cursor-pointer"
              >
                <Crown className="w-3.5 h-3.5" />
                <span>{t('header.platformConsole')}</span>
              </button>
            )}
          </div>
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
              aria-label={t('header.notifications')}
              title={t('header.businessAlerts')}
              className={`group relative ${
                isMobile ? 'min-w-[34px] min-h-[36px]' : 'min-w-[36px] min-h-[36px]'
              } p-1.5 rounded-[10px] bg-[#243B70]/55 hover:bg-[#243B70] active:scale-95 border border-white/15 hover:border-[#FF9D32]/50 text-slate-200 transition-all cursor-pointer flex items-center justify-center`}
            >
              <Module2DIcon moduleId="notifications" size={19} />
              {alerts.length > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#FF9D32] text-[#101B3F] text-[9.5px] font-bold flex items-center justify-center shadow-xs">
                  {formatNum(alerts.length)}
                </span>
              )}
            </button>

            {notificationsOpen && (
              <div className="adp-dropdown-enter absolute right-0 mt-2 w-[calc(100vw-1rem)] max-w-[330px] sm:w-80 bg-white dark:bg-[#101B3F] text-[#172033] dark:text-white rounded-[14px] border border-[#E2E8F0] dark:border-[#243B70] shadow-xl z-50 overflow-hidden">
                <div className="px-4 py-3 bg-[#101B3F] text-white border-b border-[#FF9D32]/30 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Module2DIcon moduleId="notifications" size={20} />
                    <span className="text-xs font-bold tracking-wide">{t('header.businessAlerts')}</span>
                  </div>
                  <span className="text-[10px] font-semibold text-[#FF9D32]">
                    {t('header.activeAlerts', { count: alerts.length })}
                  </span>
                </div>
                <div className="divide-y divide-[#E2E8F0] dark:divide-[#243B70] max-h-72 overflow-y-auto">
                  {alerts.length === 0 ? (
                    <div className="p-6 text-center text-xs text-[#64748B] dark:text-slate-400 flex flex-col items-center gap-2">
                      <Module2DIcon moduleId="notifications" size="empty" />
                      <span>{t('header.noAlerts')}</span>
                    </div>
                  ) : (
                    alerts.map(al => (
                      <button
                        key={al.id}
                        type="button"
                        onMouseEnter={() => { void prefetchRoute(al.tab); }}
                        onFocus={() => { void prefetchRoute(al.tab); }}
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

        {/* Primary POS CTA */}
        {!platformViewActive && canOpenPOS && !isMobile && (
          activeTab !== 'pos' ? (
            <button
              type="button"
              onMouseEnter={() => { void prefetchRoute('pos'); }}
              onFocus={() => { void prefetchRoute('pos'); }}
              onTouchStart={() => { void prefetchRoute('pos'); }}
              onClick={onOpenPOS}
              title={t('header.newSalePos')}
              className="group flex items-center justify-center gap-1.5 px-3 min-h-[36px] text-xs font-bold text-[#101B3F] bg-[#FF9D32] hover:brightness-105 active:scale-[0.98] transition-all rounded-[10px] shadow-md shadow-black/25 whitespace-nowrap cursor-pointer"
            >
              <Module2DIcon moduleId="pos" size={18} />
              <span>{isTablet ? t('header.posShort') : t('header.newSalePos')}</span>
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 min-h-[36px] bg-[#1D4ED8] text-white border border-[#3B82F6] rounded-[10px] text-xs font-semibold whitespace-nowrap">
              <Module2DIcon moduleId="pos" size={17} />
              <span>{t('header.posActive')}</span>
            </span>
          )
        )}

        {/* Single Primary User Profile */}
        <div
          data-testid="header-user-profile"
          className={`flex items-center gap-2 ${
            isMobile ? 'px-1.5 py-1 min-h-[36px]' : 'px-2 py-1 min-h-[36px]'
          } rounded-[10px] bg-[#243B70]/55 border border-white/15 shrink-0`}
          title={`${displayName} (${displayRoleLabel})`}
        >
          <div className="w-6 h-6 rounded-[7px] bg-[#FF9D32] text-[#101B3F] font-extrabold text-xs flex items-center justify-center shrink-0">
            {displayName.slice(0, 1).toUpperCase()}
          </div>
          {!isMobile && showDesktopXL && (
            <div className="flex flex-col min-w-0 text-left">
              <span className="text-xs font-semibold text-white truncate max-w-[100px] leading-tight">
                {displayName}
              </span>
              <span className="text-[10px] text-[#FF9D32] truncate max-w-[100px] leading-tight">
                {displayRoleLabel}
              </span>
            </div>
          )}
        </div>

        {/* Logout (Desktop inline, Tablet wide inline) */}
        {(isDesktop || showTabletWide) && (
          <button
            type="button"
            onClick={() => signOut()}
            aria-label={t('header.logout')}
            title={user ? `${user.email} · ${t('header.logout')}` : t('header.logout')}
            className="flex items-center justify-center gap-1.5 min-w-[36px] min-h-[36px] px-2.5 py-1.5 text-xs font-semibold text-slate-300 hover:text-white hover:bg-[#F06464]/20 hover:border-[#F06464]/50 active:scale-95 rounded-[10px] border border-white/15 bg-[#243B70]/45 transition-all cursor-pointer whitespace-nowrap"
          >
            <LogOut className="w-4 h-4" />
            {showDesktopFull && <span>{t('header.logout')}</span>}
          </button>
        )}

        {/* Responsive Overflow "More" Menu */}
        {!showDesktopFull && (
          <div className="relative" ref={moreRef}>
            <button
              type="button"
              onClick={() => {
                setMoreMenuOpen(v => !v);
                setNotificationsOpen(false);
              }}
              aria-label={t('header.more')}
              aria-expanded={moreMenuOpen}
              title={t('header.more')}
              className={`${
                isMobile ? 'min-w-[34px] min-h-[36px] px-1.5' : 'min-w-[36px] min-h-[36px] px-2.5'
              } flex items-center justify-center gap-1 rounded-[10px] border text-xs font-semibold transition-all cursor-pointer ${
                moreMenuOpen
                  ? 'bg-[#1D4ED8] text-white border-[#3B82F6]'
                  : 'bg-[#243B70]/70 hover:bg-[#243B70] text-white border-white/20 hover:border-[#06B6D4]/55'
              }`}
            >
              <MoreVertical className="w-4 h-4 shrink-0" />
              {isTablet && <span className="text-[11px] font-bold">{t('header.more')}</span>}
            </button>

            {moreMenuOpen && (
              <div
                data-testid="header-more-dropdown"
                className="adp-dropdown-enter absolute right-0 mt-2 w-[calc(100vw-1rem)] max-w-[300px] max-h-[calc(100dvh-4.5rem)] overflow-y-auto bg-white dark:bg-[#101B3F] text-[#172033] dark:text-white rounded-[14px] border border-[#E2E8F0] dark:border-[#243B70] shadow-2xl z-50 p-3 space-y-2.5"
              >
                {!platformViewActive && isMobile && (
                  <div className="space-y-1">
                    <label className="block text-[10.5px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {t('header.activeBranch')}
                    </label>
                    <div className="flex items-center gap-2 px-2.5 py-2 min-h-[42px] rounded-[10px] bg-slate-50 dark:bg-[#0D1736] border border-slate-200 dark:border-[#243B70] text-xs">
                      <Module2DIcon moduleId="branches" size={18} />
                      <select
                        data-testid="header-branch-selector-mobile"
                        aria-label={t('header.selectBranch')}
                        value={branchScope.isAllBranches ? 'all' : branchScope.effectiveBranchId || ''}
                        onChange={(e) => handleBranchChange(e.target.value)}
                        className="bg-transparent font-semibold w-full min-w-0 focus:outline-none cursor-pointer"
                      >
                        {authorizedBranches.length === 0 ? (
                          <option value="">{t('header.noBranch')}</option>
                        ) : (
                          <>
                            {authorizedBranches.length > 1 && (
                              <option value="all">{t('common.allBranches')}</option>
                            )}
                            {authorizedBranches.map(b => (
                              <option key={b.id} value={b.id}>
                                {b.name}
                              </option>
                            ))}
                          </>
                        )}
                      </select>
                    </div>
                  </div>
                )}

                {isMobile && (
                  <div className="space-y-1">
                    <label className="block text-[10.5px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      {t('common.language')}
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      {availableLanguages.map(langOpt => (
                        <button
                          key={langOpt.code}
                          type="button"
                          data-testid={`header-language-mobile-${langOpt.code}`}
                          onClick={() => {
                            setLanguage(langOpt.code);
                            setMoreMenuOpen(false);
                          }}
                          className={`min-h-[40px] px-2.5 py-1.5 rounded-[10px] text-xs font-bold border transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                            language === langOpt.code
                              ? 'bg-[#101B3F] text-[#FF9D32] border-[#FF9D32]/60 dark:bg-[#FF9D32] dark:text-[#101B3F]'
                              : 'bg-slate-50 dark:bg-[#0D1736] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-[#243B70]'
                          }`}
                        >
                          <Globe className="w-3.5 h-3.5 shrink-0" />
                          <span>{langOpt.nativeLabel}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-1.5">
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
                        <span>{t('header.syncAndConnectivity')}</span>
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
                        <span>{isSyncing ? t('header.refreshingData') : t('header.refreshData')}</span>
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
                        <span>{t('header.planAndSupport')}</span>
                      </span>
                      <span className="text-[11px] font-bold text-emerald-600 dark:text-[#FF9D32]">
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
                          <span>{t('header.returnToShop')}</span>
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
                          <span>{t('header.createShop')}</span>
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
                        <span>{t('header.platformConsole')}</span>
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
                      <span>{t('header.logout')}</span>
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
});
