import React, { Suspense, useState, useEffect, useRef } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { ThemeProvider } from './context/ThemeContext';
import { ActionFeedbackProvider } from './context/ActionFeedbackContext';
import { GlobalFeedbackToast } from './components/common/GlobalFeedbackToast';
import { Header } from './components/layout/Header';
import { Sidebar } from './components/layout/Sidebar';
import { MobileBottomNav } from './components/layout/MobileBottomNav';
import { resolveMobileLayoutClasses } from './components/layout/MobileLayout';
import { resolveTabletLayoutClasses } from './components/layout/TabletLayout';
import { resolveDesktopLayoutClasses } from './components/layout/DesktopLayout';
import { DeviceLayoutProvider, useDeviceLayout } from './hooks/useDeviceLayout';
import { DashboardView } from './components/dashboard/DashboardView';
import { SellerDashboardView } from './components/dashboard/SellerDashboardView';
import { AuthModal } from './components/auth/AuthModal';
import { OfflineSyncModal } from './components/sync/OfflineSyncModal';

const POSView = React.lazy(() => import('./components/pos/POSView').then(m => ({ default: m.POSView })));
const SalesHistoryView = React.lazy(() => import('./components/sales/SalesHistoryView').then(m => ({ default: m.SalesHistoryView })));
const ProductsView = React.lazy(() => import('./components/products/ProductsView').then(m => ({ default: m.ProductsView })));
const InventoryView = React.lazy(() => import('./components/inventory/InventoryView').then(m => ({ default: m.InventoryView })));
const PurchasesView = React.lazy(() => import('./components/purchases/PurchasesView').then(m => ({ default: m.PurchasesView })));
const CustomersView = React.lazy(() => import('./components/customers/CustomersView').then(m => ({ default: m.CustomersView })));
const SuppliersView = React.lazy(() => import('./components/suppliers/SuppliersView').then(m => ({ default: m.SuppliersView })));
const AccountsView = React.lazy(() => import('./components/accounts/AccountsView').then(m => ({ default: m.AccountsView })));
const ReportsView = React.lazy(() => import('./components/reports/ReportsView').then(m => ({ default: m.ReportsView })));
const EmployeesView = React.lazy(() => import('./components/employees/EmployeesView').then(m => ({ default: m.EmployeesView })));
const BranchesView = React.lazy(() => import('./components/branches/BranchesView').then(m => ({ default: m.BranchesView })));
const SettingsView = React.lazy(() => import('./components/settings/SettingsView').then(m => ({ default: m.SettingsView })));
const SellerManagementView = React.lazy(() => import('./components/sellers/SellerManagementView').then(m => ({ default: m.SellerManagementView })));
const BusinessSetupWizard = React.lazy(() => import('./components/setup/BusinessSetupWizard').then(m => ({ default: m.BusinessSetupWizard })));
const SmartPricingCalculatorView = React.lazy(() => import('./components/pricing/SmartPricingCalculatorView').then(m => ({ default: m.SmartPricingCalculatorView })));
const BarcodeLabelStudio = React.lazy(() => import('./components/barcodes/BarcodeLabelStudio').then(m => ({ default: m.BarcodeLabelStudio })));
const ScannerView = React.lazy(() => import('./components/scanner/ScannerView').then(m => ({ default: m.ScannerView })));
const ProductCatalogView = React.lazy(() => import('./components/catalog/ProductCatalogView').then(m => ({ default: m.ProductCatalogView })));
const ExchangeReturnView = React.lazy(() => import('./components/returns/ExchangeReturnView').then(m => ({ default: m.ExchangeReturnView })));
const SmartReorderView = React.lazy(() => import('./components/inventory/SmartReorderView').then(m => ({ default: m.SmartReorderView })));
const ComboOffersView = React.lazy(() => import('./components/combos/ComboOffersView').then(m => ({ default: m.ComboOffersView })));
const UserStaffManagementView = React.lazy(() => import('./components/users/UserStaffManagementView').then(m => ({ default: m.UserStaffManagementView })));
const SuperAdminDashboardView = React.lazy(() => import('./components/platform/SuperAdminDashboardView').then(m => ({ default: m.SuperAdminDashboardView })));
const BillingSubscriptionView = React.lazy(() => import('./components/billing/BillingSubscriptionView').then(m => ({ default: m.BillingSubscriptionView })));
const InstallmentsView = React.lazy(() => import('./components/installments/InstallmentsView').then(m => ({ default: m.InstallmentsView })));
import { isSupabaseConfigured, supabase } from './lib/supabase';
import { APP_IDENTITY } from './config/appIdentity';
import { isSalesmanOrCashierRole, LegacyAppModule, normalizeRoleKey } from './utils/rbacDefaults';
import { evaluateBrowserCompatibility } from './utils/browserCompat';
import {
  attachVoiceInteractionUnlockers,
  saveVoiceSettings,
  setVoiceRuntimeScope,
} from './utils/voiceAssistant';
import {
  loadLocalUserPreferences,
  loadUserPreferencesFromSupabase,
} from './utils/userPreferencesService';
import { Loader2, LogOut, ShieldAlert, AlertTriangle, X, CheckCircle2, Info } from 'lucide-react';

const TAB_TO_MODULE_MAP: Record<string, LegacyAppModule> = {
  dashboard: 'dashboard',
  pos: 'pos',
  sales: 'sales',
  products: 'products',
  inventory: 'stock',
  purchases: 'purchases',
  customers: 'customers',
  suppliers: 'suppliers',
  accounts: 'accounts',
  reports: 'reports',
  users: 'users',
  employees: 'employees',
  sellers: 'sellers',
  branches: 'branches',
  settings: 'settings',
  'pricing-calculator': 'pricing',
  returns: 'returns',
  catalog: 'catalog',
  barcodes: 'barcodes',
  scanner: 'scanner',
  reorder: 'reorder',
  combos: 'combos',
  installments: 'installments',
  billing: 'billing',
};

const RouteModuleFallback: React.FC = () => (
  <div className="adp-card p-8 flex flex-col items-center justify-center min-h-[260px] gap-2.5 text-slate-600 dark:text-slate-300">
    <Loader2 className="w-6 h-6 animate-spin text-emerald-600" />
    <span className="text-xs font-semibold">Loading module...</span>
  </div>
);

const MainLayout: React.FC = () => {
  const {
    canAccess,
    currentUserRole,
    user,
    activeBusinessId,
    isLoading,
    isBusinessConfigured,
    isAuthenticatedAdmin,
    signOut,
    dbError,
    clearDbError,
    initError,
    retryInitialization,
    setPendingPosSelection,
    setPendingCatalogProductId,
    isPlatformAdmin,
    platformViewActive,
    businessStatusBanner,
    createNewBusinessModalOpen,
    setCreateNewBusinessModalOpen,
    syncBannerNotice,
    dismissSyncBannerNotice,
  } = useApp();

  const [activeTab, setActiveTab] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const q = new URLSearchParams(window.location.search);
      if (q.get('marketplace_combo')) return 'combos';
    }
    return 'dashboard';
  });
  const [marketplaceComboParamId, setMarketplaceComboParamId] = useState<string | null>(() => {
    if (typeof window !== 'undefined') {
      const q = new URLSearchParams(window.location.search);
      return q.get('marketplace_combo');
    }
    return null;
  });
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(false);
  const [compatReport] = useState(() => evaluateBrowserCompatibility());
  const [compatBannerDismissed, setCompatBannerDismissed] = useState<boolean>(false);
  const mainScrollRef = useRef<HTMLElement>(null);
  const deviceLayout = useDeviceLayout();

  useEffect(() => {
    if (deviceLayout.isDesktop && isSidebarOpen) {
      setIsSidebarOpen(false);
    }
  }, [deviceLayout.isDesktop, isSidebarOpen]);

  useEffect(() => {
    mainScrollRef.current?.scrollTo({ top: 0, behavior: 'auto' });
  }, [activeTab]);

  // Password recovery state.
  const [isRecovery, setIsRecovery] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;

    const hashParams = new URLSearchParams(
      window.location.hash.replace(/^#/, '')
    );

    const queryParams = new URLSearchParams(window.location.search);

    return (
      hashParams.get('type') === 'recovery' ||
      queryParams.get('type') === 'recovery'
    );
  });

  // Quick Action Modal Triggers
  const [isAddProductOpen, setIsAddProductOpen] = useState(false);
  const [isAddCustomerOpen, setIsAddCustomerOpen] = useState(false);
  const [isNewPurchaseOpen, setIsNewPurchaseOpen] = useState(false);
  const [isAddExpenseOpen, setIsAddExpenseOpen] = useState(false);

  const handleTabChange = (nextTab: string) => {
    setActiveTab(nextTab);
    if (nextTab !== 'products') setIsAddProductOpen(false);
    if (nextTab !== 'customers') setIsAddCustomerOpen(false);
    if (nextTab !== 'purchases') setIsNewPurchaseOpen(false);
    if (nextTab !== 'accounts') setIsAddExpenseOpen(false);
  };

  // Listen for Supabase password recovery events.
  useEffect(() => {
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event) => {
      if (event === 'PASSWORD_RECOVERY') {
        setIsRecovery(true);
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  // Keep browser tab title permanently set to Application Identity
  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = APP_IDENTITY.fullTitle;
    }
  }, []);

  // Initialize free browser SpeechSynthesis unlockers & sync scoped voice settings
  useEffect(() => {
    let active = true;
    attachVoiceInteractionUnlockers();
    const voiceScope = `${user?.id || 'guest'}_${activeBusinessId || 'default'}`;
    setVoiceRuntimeScope(voiceScope);
    const storageKey = `PROTIVA_VOICE_ASSISTANT_V1_${voiceScope}`;
    const hasExplicitLocalVoice =
      typeof localStorage !== 'undefined' && Boolean(localStorage.getItem(storageKey));
    const localPrefs = loadLocalUserPreferences(user?.id);
    if (localPrefs.voiceAssistant && !hasExplicitLocalVoice) {
      saveVoiceSettings(localPrefs.voiceAssistant, voiceScope);
    }

    if (user?.id && isSupabaseConfigured) {
      loadUserPreferencesFromSupabase(user.id)
        .then(res => {
          if (!active || !res.prefs?.voiceAssistant) return;
          // Only hydrate from cloud if local explicit voice settings were not already saved for this scope
          const storageKey = `PROTIVA_VOICE_ASSISTANT_V1_${voiceScope}`;
          if (typeof localStorage !== 'undefined' && !localStorage.getItem(storageKey)) {
            saveVoiceSettings(res.prefs.voiceAssistant, voiceScope);
          }
        })
        .catch(() => {});
    }

    return () => {
      active = false;
    };
  }, [user?.id, activeBusinessId]);

  // Validate active tab with current user RBAC permissions & safely redirect if unauthorized
  useEffect(() => {
    if (platformViewActive) return;
    const targetModule = TAB_TO_MODULE_MAP[activeTab] || 'dashboard';
    if (!canAccess(targetModule)) {
      const preferredOrder = isSalesmanOrCashierRole(currentUserRole)
        ? ['pos', 'sales', 'dashboard', 'customers', 'products']
        : ['dashboard', 'pos', 'sales', 'products', 'inventory', 'purchases', 'accounts', 'reports'];
      const fallbackTab = preferredOrder.find(tab => canAccess(TAB_TO_MODULE_MAP[tab]));
      if (fallbackTab && fallbackTab !== activeTab) {
        setActiveTab(fallbackTab);
      }
    }
  }, [currentUserRole, activeTab, canAccess, platformViewActive]);

  // Loading screen while the session and initial data are loading.
  if (isLoading && !isRecovery) {
    return (
      <div className="min-h-screen bg-[#0A122C] flex flex-col items-center justify-center p-4 text-white">
        <div className="inline-flex items-center justify-center bg-white rounded-[16px] px-5 py-3 shadow-2xl shadow-black/40 border border-white/80 mb-5">
          <img
            src={APP_IDENTITY.logoPath}
            alt={`${APP_IDENTITY.name} — ${APP_IDENTITY.subtitle}`}
            className="h-16 sm:h-20 w-auto object-contain select-none"
          />
        </div>

        <div className="w-56 space-y-2 mb-4">
          <div className="h-2.5 bg-white/10 rounded-full overflow-hidden">
            <div className="h-full w-2/3 bg-[#FF9D32] bg-gradient-to-r from-[#243B70] via-[#FF9D32] to-[#FFFFFF] animate-pulse rounded-full" />
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-300 font-medium">
          <Loader2 className="w-4 h-4 animate-spin text-[#FF9D32]" />
          <span>Loading your {APP_IDENTITY.name} workspace...</span>
        </div>
      </div>
    );
  }

  // Show the password form when the user opens a recovery link.
  if (isSupabaseConfigured && isRecovery) {
    return (
      <AuthModal
        key="password-recovery"
        initialMode="recovery"
        onSuccess={() => {}}
        onRecoveryComplete={() => {
          setIsRecovery(false);
        }}
      />
    );
  }

  // If the user is not authenticated, show the Protiva Welcome Screen first.
  if (!user && (isSupabaseConfigured || !isBusinessConfigured)) {
    return <AuthModal key="auth-welcome" initialMode="welcome" onSuccess={() => {}} />;
  }

  // If initialization failed while checking existing business membership, show retry screen instead of forcing setup
  if (isSupabaseConfigured && user && !isBusinessConfigured && initError) {
    return (
      <div className="min-h-screen bg-[#0A122C] flex flex-col items-center justify-center p-4 text-white text-center">
        <div className="w-16 h-16 rounded-[14px] bg-rose-500/15 text-[#F06464] border border-rose-500/30 flex items-center justify-center mb-4">
          <AlertTriangle className="w-8 h-8" />
        </div>
        <h2 className="text-xl font-bold mb-2">Unable to Load Business Workspace</h2>
        <p className="text-sm text-slate-300 max-w-md mb-6">{initError}</p>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => retryInitialization()}
            className="px-5 py-2.5 bg-[#FF9D32] hover:brightness-105 text-[#101B3F] text-xs font-bold rounded-[10px] transition-all cursor-pointer"
          >
            Retry Connection
          </button>
          <button
            type="button"
            onClick={() => signOut()}
            className="flex items-center gap-2 px-4 py-2.5 bg-[#101B3F] hover:bg-[#243B70] text-white text-xs font-semibold rounded-[10px] border border-white/15 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      </div>
    );
  }

  // Create additional business flow triggered from Header, Billing, or Platform Console
  if (createNewBusinessModalOpen && (isAuthenticatedAdmin || isPlatformAdmin)) {
    return (
      <Suspense fallback={<RouteModuleFallback />}>
        <BusinessSetupWizard
          mode="additional"
          onCompleted={() => {
            setCreateNewBusinessModalOpen(false);
            setActiveTab('dashboard');
          }}
          onCancel={() => setCreateNewBusinessModalOpen(false)}
        />
      </Suspense>
    );
  }

  // If business is not yet configured, show First-Time Business Setup Wizard only to Store Admin
  if (!isBusinessConfigured) {
    if (!isAuthenticatedAdmin || normalizeRoleKey(currentUserRole) !== 'super_admin') {
      return (
        <div className="min-h-screen bg-[#0A122C] flex flex-col items-center justify-center p-4 text-white text-center">
          <div className="w-16 h-16 rounded-[14px] bg-white p-2 border border-[#FF9D32]/40 flex items-center justify-center mb-4 shadow-lg">
            <img
              src={APP_IDENTITY.symbolPath}
              alt={APP_IDENTITY.name}
              className="w-full h-full object-contain"
            />
          </div>
          <h2 className="text-xl font-bold mb-2">Store Setup Pending</h2>
          <p className="text-sm text-slate-300 max-w-md">
            Please ask your store administrator or owner to log in and complete the first-time business setup.
          </p>
          <button
            onClick={() => signOut()}
            className="mt-6 flex items-center gap-2 px-4 py-2 bg-[#101B3F] hover:bg-[#243B70] text-white text-xs font-semibold rounded-[10px] border border-white/15 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>
      );
    }
    return (
      <Suspense fallback={<RouteModuleFallback />}>
        <BusinessSetupWizard onCompleted={() => setActiveTab('dashboard')} />
      </Suspense>
    );
  }

  const renderContent = () => {
    const activeModule = TAB_TO_MODULE_MAP[activeTab] || 'dashboard';
    if (!canAccess(activeModule)) {
      return (
        <div className="adp-card p-8 text-center max-w-md mx-auto mt-10">
          <div className="w-12 h-12 rounded-[12px] bg-[#F06464]/15 text-[#F06464] flex items-center justify-center mx-auto mb-3">
            <ShieldAlert className="w-6 h-6" />
          </div>
          <h3 className="text-base font-bold text-[#172033] dark:text-white">Access Denied</h3>
          <p className="text-xs text-[#64748B] dark:text-slate-400 mt-1">
            Your assigned role does not have permission to view this module. Contact the Store Owner to request access.
          </p>
        </div>
      );
    }

    switch (activeTab) {
      case 'dashboard':
        if (isSalesmanOrCashierRole(currentUserRole)) {
          return <SellerDashboardView onOpenPOS={() => handleTabChange('pos')} />;
        }
        return <DashboardView onNavigate={handleTabChange} />;

      case 'pos':
        return <POSView />;

      case 'sales':
        return <SalesHistoryView />;

      case 'installments':
        return <InstallmentsView />;

      case 'products':
        return (
          <ProductsView
            isAddModalOpen={isAddProductOpen}
            onCloseAddModal={() => setIsAddProductOpen(false)}
            onOpenCatalogForProduct={(productId: string) => {
              setPendingCatalogProductId(productId);
              handleTabChange('catalog');
            }}
          />
        );

      case 'inventory':
        return <InventoryView />;

      case 'purchases':
        return (
          <PurchasesView
            isAddModalOpen={isNewPurchaseOpen}
            onCloseAddModal={() => setIsNewPurchaseOpen(false)}
          />
        );

      case 'customers':
        return (
          <CustomersView
            isAddModalOpen={isAddCustomerOpen}
            onCloseAddModal={() => setIsAddCustomerOpen(false)}
          />
        );

      case 'suppliers':
        return <SuppliersView />;

      case 'accounts':
        return (
          <AccountsView
            isExpenseModalOpen={isAddExpenseOpen}
            onCloseExpenseModal={() => setIsAddExpenseOpen(false)}
          />
        );

      case 'reports':
        return <ReportsView />;

      case 'users':
        return <UserStaffManagementView />;

      case 'employees':
        return <EmployeesView />;

      case 'sellers':
        return <SellerManagementView />;

      case 'branches':
        return <BranchesView />;

      case 'settings':
        return <SettingsView />;

      case 'pricing-calculator':
        return <SmartPricingCalculatorView />;

      case 'returns':
        return <ExchangeReturnView />;

      case 'catalog':
        return (
          <ProductCatalogView
            onSelectForPOS={(product, variant, colorId) => {
              setPendingPosSelection({
                productId: product.id,
                variantId: variant?.id,
                colorId: colorId || variant?.colorId,
              });
              handleTabChange('pos');
            }}
          />
        );

      case 'barcodes':
        return <BarcodeLabelStudio />;

      case 'scanner':
        return <ScannerView onNavigateTab={handleTabChange} />;

      case 'reorder':
        return <SmartReorderView />;

      case 'combos':
        return (
          <ComboOffersView
            onOpenSettings={() => handleTabChange('settings')}
            initialMarketplaceComboId={marketplaceComboParamId}
            onConsumeMarketplaceComboId={() => setMarketplaceComboParamId(null)}
          />
        );

      case 'billing':
        return <BillingSubscriptionView />;

      default:
        if (isSalesmanOrCashierRole(currentUserRole)) {
          return <SellerDashboardView onOpenPOS={() => handleTabChange('pos')} />;
        }
        return <DashboardView onNavigate={handleTabChange} />;
    }
  };

  const adaptiveShell =
    deviceLayout.deviceType === 'mobile'
      ? resolveMobileLayoutClasses(Boolean(platformViewActive && isPlatformAdmin))
      : deviceLayout.deviceType === 'tablet'
      ? resolveTabletLayoutClasses(deviceLayout, Boolean(platformViewActive && isPlatformAdmin))
      : resolveDesktopLayoutClasses();

  return (
    <div
      data-device-shell={deviceLayout.deviceType}
      data-orientation={deviceLayout.orientation}
      className={adaptiveShell.rootClass}
    >
      {/* Adaptive Top Header (Mobile / Tablet / Desktop) */}
      <Header
        layoutMode={deviceLayout.deviceType}
        onOpenPOS={() => handleTabChange('pos')}
        onNavigateTab={handleTabChange}
        activeTab={activeTab}
        isSidebarOpen={isSidebarOpen}
        onToggleSidebar={
          platformViewActive && isPlatformAdmin ? undefined : () => setIsSidebarOpen(prev => !prev)
        }
      />

      <div className={adaptiveShell.bodyClass}>
        {/* Sidebar / Tablet Rail / Mobile Drawer */}
        {!(platformViewActive && isPlatformAdmin) && (
          <Sidebar
            activeTab={activeTab}
            setActiveTab={handleTabChange}
            isOpen={isSidebarOpen}
            setIsOpen={setIsSidebarOpen}
            variant={adaptiveShell.sidebarVariant}
          />
        )}

        {/* Main Content Viewport (stable single fiber across resize/orientation changes) */}
        <main
          ref={mainScrollRef}
          className={adaptiveShell.mainClass}
        >
          <div className={adaptiveShell.containerClass}>
            {platformViewActive && isPlatformAdmin ? (
              <Suspense fallback={<RouteModuleFallback />}>
                <SuperAdminDashboardView />
              </Suspense>
            ) : (
              <>
              {businessStatusBanner && (
                <div
                  className={`mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-xs ${
                    businessStatusBanner.tone === 'danger'
                      ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-200'
                      : 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200'
                  }`}
                >
                  <div className="flex items-start gap-2.5 min-w-0">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="font-bold">{businessStatusBanner.title}</p>
                      <p className="opacity-90 mt-0.5">{businessStatusBanner.message}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleTabChange('billing')}
                    className="px-3 py-1.5 rounded-lg bg-[#101B3F] text-[#FF9D32] border border-[#FF9D32]/40 text-xs font-semibold hover:brightness-110 transition-all cursor-pointer shrink-0"
                  >
                    Manage Plan &rarr;
                  </button>
                </div>
              )}

              {!compatReport.supported && !compatBannerDismissed && (
                <div className="mb-4 flex items-start justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 shadow-xs no-print">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700 mt-0.5" />
                    <div className="min-w-0">
                      <p className="font-bold">Browser Compatibility Notice</p>
                      <p className="mt-0.5">
                        {compatReport.recommendedAction}{' '}
                        {compatReport.missingFeatures.length > 0 && (
                          <span className="font-semibold">
                            (Missing: {compatReport.missingFeatures.join(', ')})
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setCompatBannerDismissed(true)}
                    aria-label="Dismiss browser compatibility notice"
                    className="p-1 rounded-md text-amber-800 hover:bg-amber-200/70 transition-colors cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {syncBannerNotice && (
                <div
                  className={`mb-4 flex items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs shadow-xs no-print ${
                    syncBannerNotice.tone === 'success'
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-900 dark:bg-emerald-950/50 dark:border-emerald-800 dark:text-emerald-200'
                      : syncBannerNotice.tone === 'warning'
                      ? 'border-amber-300 bg-amber-50 text-amber-900 dark:bg-amber-950/50 dark:border-amber-800 dark:text-amber-200'
                      : syncBannerNotice.tone === 'error'
                      ? 'border-rose-300 bg-rose-50 text-rose-900 dark:bg-rose-950/50 dark:border-rose-800 dark:text-rose-200'
                      : 'border-sky-300 bg-sky-50 text-sky-900 dark:bg-sky-950/50 dark:border-sky-800 dark:text-sky-200'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0 font-semibold">
                    {syncBannerNotice.tone === 'success' ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : syncBannerNotice.tone === 'info' ? (
                      <Info className="w-4 h-4 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                    )}
                    <span className="truncate">{syncBannerNotice.message}</span>
                  </div>
                  <button
                    type="button"
                    onClick={dismissSyncBannerNotice}
                    aria-label="Dismiss sync notification"
                    className="p-1 rounded-md hover:bg-black/10 transition-colors cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {dbError && (
                <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800 shadow-xs">
                  <div className="flex items-center gap-2 min-w-0">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                    <span className="font-medium truncate">{dbError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={clearDbError}
                    aria-label="Dismiss database error"
                    className="p-1 rounded-md text-rose-600 hover:bg-rose-100 transition-colors cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
              <Suspense fallback={<RouteModuleFallback />}>
                {renderContent()}
              </Suspense>
              </>
            )}
          </div>
        </main>
      </div>

      {/* Fixed Thumb-Zone Bottom Navigation Bar (Mobile 0-767px) */}
      {adaptiveShell.showBottomNav && (
        <MobileBottomNav
          activeTab={activeTab}
          onSelectTab={handleTabChange}
          isDrawerOpen={isSidebarOpen}
          onToggleDrawer={() => setIsSidebarOpen(prev => !prev)}
        />
      )}

      <OfflineSyncModal />
    </div>
  );
};

export default function App() {
  return (
    <DeviceLayoutProvider>
      <ThemeProvider>
        <ActionFeedbackProvider>
          <AppProvider>
            <MainLayout />
          </AppProvider>
          <GlobalFeedbackToast />
        </ActionFeedbackProvider>
      </ThemeProvider>
    </DeviceLayoutProvider>
  );
}
