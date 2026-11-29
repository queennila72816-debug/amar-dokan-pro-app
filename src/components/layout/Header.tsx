import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useTheme } from '../../context/ThemeContext';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { UserRole } from '../../types';
import { normalizeRoleKey, roleKeyToLegacyUserRole } from '../../utils/rbacDefaults';
import { APP_IDENTITY } from '../../config/appIdentity';
import { PWAInstallButton } from '../common/PWAInstallButton';
import {
  Store,
  ShoppingCart,
  Globe,
  Shield,
  Building2,
  LogOut,
  Lock,
  Bell,
  Sun,
  Moon,
  AlertTriangle,
  Boxes,
  Users,
  Menu,
  X,
  ChevronRight,
  Crown,
  Plus,
  RefreshCw,
  Wifi,
  WifiOff,
  CloudUpload,
} from 'lucide-react';

interface HeaderProps {
  onOpenPOS: () => void;
  onNavigateTab: (tab: string) => void;
  activeTab: string;
  isSidebarOpen?: boolean;
  onToggleSidebar?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  onOpenPOS,
  onNavigateTab,
  activeTab,
  isSidebarOpen = false,
  onToggleSidebar,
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

  const { theme, toggleTheme } = useTheme();
  const feedback = useActionFeedback();
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);

  const normalizedRole = normalizeRoleKey(currentUserRole);
  const canOpenPOS = hasPermission('pos_new_sale', 'view');
  const displayName =
    currentEmployee?.name ||
    user?.user_metadata?.full_name ||
    user?.email?.split('@')[0] ||
    (normalizedRole === 'super_admin' ? 'Store Admin' : activeRoleDefinition?.name || 'Staff');
  const displayRoleLabel =
    activeRoleDefinition?.name || (normalizedRole === 'super_admin' ? 'Super Admin' : currentUserRole);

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
    if (!notificationsOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (notifRef.current && !notifRef.current.contains(e.target as Node)) {
        setNotificationsOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutside);
    return () => document.removeEventListener('mousedown', onOutside);
  }, [notificationsOpen]);

  return (
    <header className="h-14 sm:h-16 shrink-0 bg-[#101B3F] text-white border-b border-[#FF9D32]/30 px-3 sm:px-4 md:px-6 flex items-center justify-between gap-2 sticky top-0 z-40 select-none shadow-sm">
      {/* Zone 1: Fixed Application Identity & Mobile Menu Trigger */}
      <div className="flex items-center gap-2 sm:gap-3 min-w-0 shrink-0">
        {onToggleSidebar && (
          <button
            type="button"
            onClick={onToggleSidebar}
            title={isSidebarOpen ? 'Close navigation menu' : 'Open navigation menu'}
            aria-label={isSidebarOpen ? 'Close navigation menu' : 'Open navigation menu'}
            className="lg:hidden p-2 rounded-[10px] bg-white/10 hover:bg-white/15 active:scale-95 border border-white/15 text-white transition-all cursor-pointer"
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
          className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer group"
        >
          <div className="w-9 h-9 rounded-[11px] bg-white p-1 flex items-center justify-center shadow-md shadow-black/25 shrink-0 border border-white/80 transition-transform duration-150 group-hover:scale-[1.03]">
            {platformViewActive ? (
              <Crown className="w-5 h-5 text-[#101B3F] stroke-[2.2]" />
            ) : (
              <img
                src={APP_IDENTITY.symbolPath}
                alt={APP_IDENTITY.name}
                className="w-full h-full object-contain"
              />
            )}
          </div>
          <div className="flex flex-col min-w-0">
            <span className="text-sm sm:text-base font-extrabold tracking-tight text-white leading-tight truncate whitespace-nowrap">
              {APP_IDENTITY.name}
            </span>
            <span className="text-[10.5px] font-medium text-[#FF9D32] hidden sm:inline truncate tracking-wide">
              {platformViewActive ? 'Platform Super Admin Console' : APP_IDENTITY.subtitle}
            </span>
          </div>
        </button>
      </div>

      {/* Zone 2: Branch, Active Plan, Role Preview & Language */}
      <div className="hidden lg:flex items-center gap-1.5 xl:gap-2 min-w-0">
        {!platformViewActive ? (
          <>
            {/* Branch Selector */}
            <div className="flex items-center gap-1.5 px-2 xl:px-2.5 py-1.5 bg-[#243B70]/55 rounded-[10px] border border-white/15 text-xs text-slate-200 hover:border-[#FF9D32]/50 transition-colors">
              <Building2 className="w-3.5 h-3.5 text-[#FF9D32] shrink-0" />
              <span className="hidden xl:inline text-slate-300 text-[11px]">Branch:</span>
              <select
                aria-label="Select Branch"
                value={activeBranchId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setActiveBranchId(nextId);
                  const branchName = branches.find(b => b.id === nextId)?.name;
                  if (branchName) {
                    feedback.showInfo('Branch Switched', `Active branch: ${branchName}`, 'header_branch');
                  }
                }}
                className="bg-transparent font-semibold text-white focus:outline-none cursor-pointer pr-1 max-w-[105px] xl:max-w-[120px] [&>option]:bg-[#101B3F] [&>option]:text-white"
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

            {/* Active SaaS Plan Trigger */}
            {activeSubscription && (
              <button
                type="button"
                onClick={() => onNavigateTab('billing')}
                title="View SaaS Plan, Quota & Support"
                className="hidden xl:flex items-center gap-1.5 px-2.5 py-1.5 rounded-[10px] border border-[#FF9D32]/40 bg-[#FF9D32]/15 hover:bg-[#FF9D32]/25 text-white text-[11px] font-semibold whitespace-nowrap transition-colors cursor-pointer"
              >
                <Crown className="w-3.5 h-3.5 text-[#FF9D32]" />
                <span>{activeSubscription.plan?.name || activeSubscription.planCode}</span>
              </button>
            )}

            {/* Role Preview (Admin only) */}
            {isAuthenticatedAdmin ? (
              <div className="flex items-center gap-1.5 px-2 xl:px-2.5 py-1.5 bg-[#243B70]/55 rounded-[10px] border border-white/15 text-xs hover:border-[#FF9D32]/50 transition-colors">
                <Shield className="w-3.5 h-3.5 text-[#10B981] shrink-0" />
                <span className="hidden xl:inline text-slate-300 text-[11px]">Role:</span>
                <select
                  aria-label="Select User Role"
                  value={normalizedRole}
                  onChange={(e) => setCurrentUserRole(roleKeyToLegacyUserRole(e.target.value) as UserRole)}
                  className="bg-transparent font-semibold text-white focus:outline-none cursor-pointer pr-1 max-w-[105px] xl:max-w-none [&>option]:bg-[#101B3F] [&>option]:text-white"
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
                className="flex items-center gap-1.5 px-2.5 py-1.5 bg-[#243B70]/55 rounded-[10px] border border-white/15 text-xs text-slate-200"
                title="Role is enforced by Store Administrator"
              >
                <Lock className="w-3.5 h-3.5 text-[#FF9D32]" />
                <span className="font-semibold whitespace-nowrap">{displayRoleLabel}</span>
              </div>
            )}
          </>
        ) : (
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-[10px] bg-[#FF9D32]/15 border border-[#FF9D32]/40 text-xs font-semibold text-white">
            <Crown className="w-3.5 h-3.5 text-[#FF9D32]" />
            <span>Multi-Tenant Platform Governance Mode</span>
          </div>
        )}

        {/* Language Selector */}
        <div className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-[10px] text-slate-200 bg-[#243B70]/55 border border-white/15 hover:border-[#FF9D32]/50 transition-colors">
          <Globe className="w-3.5 h-3.5 text-[#FF9D32] shrink-0" />
          <select
            aria-label="Select Language"
            value={settings.language || 'en'}
            onChange={(e) => {
              const langCode = e.target.value as 'en' | 'bn';
              updateSettings({ language: langCode });
              feedback.showInfo('Language Updated', langCode === 'bn' ? 'Switched to বাংলা' : 'Switched to English', 'header_lang');
            }}
            className="bg-transparent font-medium text-white focus:outline-none cursor-pointer [&>option]:bg-[#101B3F] [&>option]:text-white"
          >
            <option value="en">English</option>
            <option value="bn">বাংলা</option>
          </select>
        </div>
      </div>

      {/* Zone 3: Connectivity Status, Smart Refresh, PWA Install, Platform Toggle, Theme, Notifications, New Sale CTA, Profile & Logout */}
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
                ? 'Synchronizing data with Supabase...'
                : `Sync Pending: ${pendingOfflineCount} offline transaction${pendingOfflineCount === 1 ? '' : 's'} waiting`
            }
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-[10px] border text-[11px] font-bold transition-colors whitespace-nowrap cursor-pointer ${
              syncIndicatorState === 'online'
                ? 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300 hover:bg-emerald-500/25'
                : syncIndicatorState === 'offline'
                ? 'bg-rose-500/20 border-rose-400/50 text-rose-200 hover:bg-rose-500/30'
                : syncIndicatorState === 'syncing'
                ? 'bg-amber-400/20 border-amber-300/50 text-amber-200'
                : 'bg-orange-500/20 border-orange-400/50 text-orange-200 hover:bg-orange-500/30'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                syncIndicatorState === 'online'
                  ? 'bg-emerald-400'
                  : syncIndicatorState === 'offline'
                  ? 'bg-rose-400 animate-pulse'
                  : syncIndicatorState === 'syncing'
                  ? 'bg-amber-300 animate-ping'
                  : 'bg-orange-400 animate-pulse'
              }`}
            />
            {syncIndicatorState === 'online' && <Wifi className="w-3.5 h-3.5 hidden sm:inline" />}
            {syncIndicatorState === 'offline' && <WifiOff className="w-3.5 h-3.5 hidden sm:inline" />}
            {syncIndicatorState === 'syncing' && <RefreshCw className="w-3.5 h-3.5 animate-spin hidden sm:inline" />}
            {syncIndicatorState === 'pending' && <CloudUpload className="w-3.5 h-3.5 hidden sm:inline" />}
            <span>
              {syncIndicatorState === 'online'
                ? 'Online'
                : syncIndicatorState === 'offline'
                ? pendingOfflineCount > 0
                  ? `Offline (${pendingOfflineCount})`
                  : 'Offline'
                : syncIndicatorState === 'syncing'
                ? 'Syncing...'
                : `Sync Pending (${pendingOfflineCount})`}
            </span>
          </button>
        )}

        {/* Smart Refresh Button (No Logout) */}
        {!platformViewActive && (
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
            className="flex items-center gap-1.5 px-2.5 py-2 rounded-[10px] bg-[#243B70]/65 hover:bg-[#243B70] active:scale-95 border border-white/15 hover:border-[#FF9D32]/50 text-slate-100 text-[11px] font-bold transition-all disabled:opacity-50 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-[#FF9D32] ${isSyncing || isOfflineSyncing ? 'animate-spin' : ''}`} />
            <span className="hidden xl:inline">{isSyncing ? 'Refreshing...' : 'Refresh'}</span>
          </button>
        )}

        <PWAInstallButton />

        {isPlatformAdmin && (
          platformViewActive ? (
            userBusinesses.length > 0 ? (
              <button
                type="button"
                onClick={() => setPlatformViewActive(false)}
                className="flex items-center gap-1.5 px-2.5 sm:px-3 py-2 text-xs font-bold rounded-[10px] bg-[#243B70] hover:brightness-110 text-white border border-[#FF9D32]/45 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Store className="w-3.5 h-3.5 text-[#FF9D32]" />
                <span className="hidden sm:inline">My Shop</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setCreateNewBusinessModalOpen(true)}
                className="flex items-center gap-1.5 px-2.5 sm:px-3 py-2 text-xs font-bold rounded-[10px] bg-[#243B70] hover:brightness-110 text-white border border-[#FF9D32]/45 transition-colors whitespace-nowrap cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-[#FF9D32]" />
                <span className="hidden sm:inline">Create Shop</span>
              </button>
            )
          ) : (
            <button
              type="button"
              onClick={() => setPlatformViewActive(true)}
              className="flex items-center gap-1.5 px-2.5 sm:px-3 py-2 text-xs font-bold rounded-[10px] bg-[#FF9D32] hover:brightness-105 text-[#101B3F] transition-all whitespace-nowrap cursor-pointer"
            >
              <Crown className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Platform Console</span>
            </button>
          )
        )}

        {/* Light / Dark Theme Switcher */}
        <button
          type="button"
          onClick={() => {
            const nextMode = theme === 'dark' ? 'Light Mode' : 'Dark Mode';
            toggleTheme();
            feedback.showInfo('Theme Updated', `Switched to ${nextMode}`, 'header_theme');
          }}
          aria-label={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          title={theme === 'dark' ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
          className="p-2 rounded-[10px] bg-[#243B70]/55 hover:bg-[#243B70] active:scale-95 border border-white/15 hover:border-[#FF9D32]/50 text-[#FF9D32] transition-all cursor-pointer"
        >
          {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
        </button>

        {/* Notifications Bell (Real Database Alerts) */}
        {!platformViewActive && (
          <div className="relative" ref={notifRef}>
            <button
              type="button"
              onClick={() => setNotificationsOpen(v => !v)}
              aria-label="Notifications"
              title="Operational Notifications"
              className="relative p-2 rounded-[10px] bg-[#243B70]/55 hover:bg-[#243B70] active:scale-95 border border-white/15 hover:border-[#FF9D32]/50 text-slate-200 transition-all cursor-pointer"
            >
              <Bell className="w-4 h-4" />
              {alerts.length > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#FF9D32] text-[#101B3F] text-[9.5px] font-bold flex items-center justify-center shadow-xs">
                  {alerts.length}
                </span>
              )}
            </button>

            {notificationsOpen && (
              <div className="adp-dropdown-enter absolute right-0 mt-2 w-80 bg-white dark:bg-[#101B3F] text-[#172033] dark:text-white rounded-[14px] border border-[#E2E8F0] dark:border-[#243B70] shadow-xl z-50 overflow-hidden">
                <div className="px-4 py-3 bg-[#101B3F] text-white border-b border-[#FF9D32]/30 flex items-center justify-between">
                  <span className="text-xs font-bold tracking-wide">Business Alerts</span>
                  <span className="text-[10px] font-semibold text-[#FF9D32]">
                    {alerts.length} active
                  </span>
                </div>
                <div className="divide-y divide-[#E2E8F0] dark:divide-[#243B70] max-h-72 overflow-y-auto">
                  {alerts.length === 0 ? (
                    <div className="p-6 text-center text-xs text-[#64748B] dark:text-slate-400">
                      All inventory, pricing, and accounts look healthy.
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
                        className="w-full p-3 text-left flex items-start justify-between gap-2.5 hover:bg-slate-50 dark:hover:bg-[#182954] transition-colors cursor-pointer"
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <div
                            className={`w-7 h-7 rounded-[8px] flex items-center justify-center shrink-0 mt-0.5 ${
                              al.tone === 'coral'
                                ? 'bg-[#F06464]/15 text-[#F06464]'
                                : 'bg-[#FF9D32]/15 text-[#FF9D32]'
                            }`}
                          >
                            {al.id === 'stock' ? (
                              <Boxes className="w-3.5 h-3.5" />
                            ) : al.id === 'dues' ? (
                              <Users className="w-3.5 h-3.5" />
                            ) : (
                              <AlertTriangle className="w-3.5 h-3.5" />
                            )}
                          </div>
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
        {!platformViewActive && canOpenPOS && (
          activeTab !== 'pos' ? (
            <button
              type="button"
              onClick={onOpenPOS}
              className="flex items-center gap-1.5 sm:gap-2 px-3 sm:px-3.5 py-2 text-xs font-bold text-[#101B3F] bg-[#FF9D32] hover:brightness-105 active:scale-[0.98] transition-all rounded-[10px] shadow-md shadow-black/25 whitespace-nowrap cursor-pointer"
            >
              <ShoppingCart className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
              <span className="hidden sm:inline">New Sale (POS)</span>
              <span className="sm:hidden">POS</span>
            </button>
          ) : (
            <span className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#243B70] text-[#FF9D32] border border-[#FF9D32]/50 rounded-[10px] text-xs font-semibold whitespace-nowrap">
              <ShoppingCart className="w-3.5 h-3.5" />
              <span>POS Active</span>
            </span>
          )
        )}

        {/* User Profile */}
        <div className="flex items-center gap-2 px-2 py-1 rounded-[10px] bg-[#243B70]/55 border border-white/15">
          <div className="w-7 h-7 rounded-[8px] bg-[#FF9D32] text-[#101B3F] font-extrabold text-xs flex items-center justify-center shrink-0">
            {displayName.slice(0, 1).toUpperCase()}
          </div>
          <div className="hidden md:flex flex-col min-w-0 text-left">
            <span className="text-xs font-semibold text-white truncate max-w-[110px] leading-tight">
              {displayName}
            </span>
            <span className="text-[10px] text-[#FF9D32] truncate max-w-[110px] leading-tight">
              {normalizedRole === 'super_admin' ? 'Admin' : displayRoleLabel}
            </span>
          </div>
        </div>

        {/* Logout */}
        <button
          type="button"
          onClick={() => signOut()}
          aria-label="Logout"
          title={user ? `Signed in as ${user.email}. Click to Logout` : 'Logout'}
          className="flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold text-slate-300 hover:text-white hover:bg-[#F06464]/20 hover:border-[#F06464]/50 active:scale-95 rounded-[10px] border border-white/15 bg-[#243B70]/45 transition-all cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          <span className="hidden xl:inline">Logout</span>
        </button>
      </div>
    </header>
  );
};
