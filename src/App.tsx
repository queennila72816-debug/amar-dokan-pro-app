import React, { Suspense, useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback, useTransition } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { ThemeProvider } from './context/ThemeContext';
import { ActionFeedbackProvider } from './context/ActionFeedbackContext';
import { LanguageProvider, useTranslation } from './i18n';
import { GlobalFeedbackToast } from './components/common/GlobalFeedbackToast';
import { Header } from './components/layout/Header';
import { Sidebar } from './components/layout/Sidebar';
import { MobileBottomNav } from './components/layout/MobileBottomNav';
import { AppFooter } from './components/layout/AppFooter';
import { resolveMobileLayoutClasses } from './components/layout/MobileLayout';
import { resolveTabletLayoutClasses } from './components/layout/TabletLayout';
import { resolveDesktopLayoutClasses } from './components/layout/DesktopLayout';
import { DeviceLayoutProvider, useDeviceLayout } from './hooks/useDeviceLayout';
import { DashboardView } from './components/dashboard/DashboardView';
import { SellerDashboardView } from './components/dashboard/SellerDashboardView';
import { AuthModal } from './components/auth/AuthModal';
import { OfflineSyncModal } from './components/sync/OfflineSyncModal';
import {
  getLazyRouteComponent,
  getResolvedRouteComponent,
  prefetchRoute,
  scheduleIdleRoutePrefetch,
} from './utils/routePrefetch';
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
import { Loader2, LogOut, ShieldAlert, AlertTriangle, X, CheckCircle2, Info, RotateCcw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  title?: string;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class AppErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected rendering error occurred.',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[PROTIVA ErrorBoundary]', error, info?.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-[320px] flex flex-col items-center justify-center p-6 text-center bg-[var(--bg-app,#F3F7FD)] text-[var(--text-primary,#0F172A)]">
          <div className="max-w-md w-full adp-card p-6 space-y-3 border border-rose-200 dark:border-rose-900/50">
            <div className="w-12 h-12 rounded-[12px] bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center mx-auto">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <h2 className="text-base font-bold">{this.props.title || 'Unable to display this view'}</h2>
            <p className="text-xs text-[var(--text-secondary,#475569)] break-words">
              {this.state.errorMessage}
            </p>
            <div className="flex items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  this.setState({ hasError: false, errorMessage: '' });
                  this.props.onReset?.();
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-[#1D4ED8] hover:bg-[#1E40AF] text-white text-xs font-bold cursor-pointer transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Retry View</span>
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-4 py-2 rounded-[10px] border border-[var(--border-color,#DCE6F5)] text-xs font-semibold cursor-pointer hover:bg-slate-100 dark:hover:bg-[#172855] transition-colors"
              >
                Reload App
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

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
  billing: 'billing',
  'wireless-scanner': 'pos',
  'wmg-dashboard': 'wholesale-markets',
  'wmg-markets': 'wholesale-markets',
  'wmg-products': 'wholesale-markets',
  'wmg-routes': 'wholesale-markets',
  'wmg-suppliers': 'wholesale-markets',
  'wmg-prices': 'wholesale-markets',
  'wmg-favorites': 'wholesale-markets',
  'wmg-notes': 'wholesale-markets',
  'wmg-history': 'wholesale-markets',
  'wmg-reports': 'wholesale-markets',
  'wmg-settings': 'wholesale-markets',
  loyalty: 'loyalty',
};

const RouteModuleFallback: React.FC = () => {
  return (
    <div className="space-y-4 animate-pulse" aria-busy="true" aria-label="Loading module">
      <div className="adp-card p-5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-[12px] bg-slate-200 dark:bg-[#1F3158]" />
          <div className="space-y-2">
            <div className="h-4 w-44 rounded bg-slate-200 dark:bg-[#1F3158]" />
            <div className="h-3 w-64 rounded bg-slate-100 dark:bg-[#162544]" />
          </div>
        </div>
        <div className="h-9 w-28 rounded-[10px] bg-slate-200 dark:bg-[#1F3158]" />
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[0, 1, 2, 3].map(idx => (
          <div key={idx} className="adp-card p-4 space-y-2">
            <div className="h-3 w-20 rounded bg-slate-200 dark:bg-[#1F3158]" />
            <div className="h-6 w-28 rounded bg-slate-200 dark:bg-[#1F3158]" />
          </div>
        ))}
      </div>
      <div className="adp-card p-5 space-y-3">
        <div className="h-9 w-full rounded-[10px] bg-slate-100 dark:bg-[#162544]" />
        <div className="h-12 w-full rounded-[10px] bg-slate-100 dark:bg-[#162544]" />
        <div className="h-12 w-full rounded-[10px] bg-slate-100 dark:bg-[#162544]" />
      </div>
    </div>
  );
};

const RouteComponentHost: React.FC<{ routeId: string; componentProps?: Record<string, any> }> = ({
  routeId,
  componentProps,
}) => {
  const Component = useMemo(
    () => getResolvedRouteComponent(routeId) || getLazyRouteComponent(routeId),
    [routeId]
  );
  if (!Component) return null;
  return <Component {...(componentProps || {})} />;
};

function renderRouteElement(routeId: string, props?: Record<string, any>): React.ReactNode {
  return <RouteComponentHost routeId={routeId} componentProps={props} />;
}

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
  const { bi } = useTranslation();

  const [pendingPairToken, setPendingPairToken] = useState<string | null>(() => {
    if (typeof window !== 'undefined') {
      const q = new URLSearchParams(window.location.search);
      const raw = (q.get('pair') || '').trim();
      if (raw) {
        q.delete('pair');
        const nextSearch = q.toString();
        const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash}`;
        window.history.replaceState({}, '', nextUrl);
        return raw;
      }
    }
    return null;
  });

  const [activeTab, setActiveTab] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const q = new URLSearchParams(window.location.search);
      if (q.get('marketplace_combo')) return 'combos';
      if (q.get('pair')) return 'wireless-scanner';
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
  const contentContainerRef = useRef<HTMLDivElement>(null);
  const [footerBounds, setFooterBounds] = useState<{ left: number; width: number } | null>(null);
  const [footerClearance, setFooterClearance] = useState<number>(52);
  const deviceLayout = useDeviceLayout();

  useEffect(() => {
    if (deviceLayout.isDesktop && isSidebarOpen) {
      setIsSidebarOpen(false);
    }
  }, [deviceLayout.isDesktop, isSidebarOpen]);

  useEffect(() => {
    mainScrollRef.current?.scrollTo({ top: 0, behavior: 'auto' });
  }, [activeTab]);

  useLayoutEffect(() => {
    const containerEl = contentContainerRef.current;
    if (!containerEl || typeof window === 'undefined') return;

    if (deviceLayout.deviceType === 'mobile') {
      setFooterBounds(null);
      setFooterClearance(0);
      return;
    }

    const syncFooterGeometry = () => {
      const rect = containerEl.getBoundingClientRect();
      if (rect.width > 0) {
        setFooterBounds(prev =>
          prev && Math.abs(prev.left - rect.left) < 0.5 && Math.abs(prev.width - rect.width) < 0.5
            ? prev
            : { left: rect.left, width: rect.width }
        );
      }
      const footerEl = containerEl.querySelector<HTMLElement>('[data-testid="app-footer"]');
      if (footerEl) {
        const h = Math.ceil(footerEl.getBoundingClientRect().height);
        if (h > 0) {
          setFooterClearance(prev => (prev === h + 16 ? prev : h + 16));
        }
      }
    };

    syncFooterGeometry();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(syncFooterGeometry) : null;
    ro?.observe(containerEl);
    if (containerEl.parentElement) ro?.observe(containerEl.parentElement);
    const footerEl = containerEl.querySelector<HTMLElement>('[data-testid="app-footer"]');
    if (footerEl) ro?.observe(footerEl);
    window.addEventListener('resize', syncFooterGeometry);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', syncFooterGeometry);
    };
  }, [deviceLayout.deviceType, deviceLayout.orientation, platformViewActive, isLoading, isBusinessConfigured]);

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

  // Google Maps Demo Key Quota Defense banner
  const [mapsQuotaExceeded, setMapsQuotaExceeded] = useState(false);
  useEffect(() => {
    const onQuotaExceeded = () => setMapsQuotaExceeded(true);
    window.addEventListener('gmp-quota-exceeded', onQuotaExceeded);
    return () => window.removeEventListener('gmp-quota-exceeded', onQuotaExceeded);
  }, []);

  // Quick Action Modal Triggers
  const [isAddProductOpen, setIsAddProductOpen] = useState(false);
  const [isAddCustomerOpen, setIsAddCustomerOpen] = useState(false);
  const [isNewPurchaseOpen, setIsNewPurchaseOpen] = useState(false);
  const [isAddExpenseOpen, setIsAddExpenseOpen] = useState(false);
  const [isRoutePending, startRouteTransition] = useTransition();

  const handleTabChange = useCallback((nextTab: string) => {
    void prefetchRoute(nextTab);
    if (nextTab !== 'products') setIsAddProductOpen(false);
    if (nextTab !== 'customers') setIsAddCustomerOpen(false);
    if (nextTab !== 'purchases') setIsNewPurchaseOpen(false);
    if (nextTab !== 'accounts') setIsAddExpenseOpen(false);
    startRouteTransition(() => {
      setActiveTab(nextTab);
    });
  }, []);

  // Idle-prefetch primary accessible routes right after workspace finishes loading
  useEffect(() => {
    if (isLoading || !isBusinessConfigured) return;
    return scheduleIdleRoutePrefetch(canAccess);
  }, [isLoading, isBusinessConfigured, canAccess]);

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

  const loadedCloudPrefsUserRef = useRef<string | null>(null);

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

    if (user?.id && isSupabaseConfigured && loadedCloudPrefsUserRef.current !== user.id) {
      loadedCloudPrefsUserRef.current = user.id;
      loadUserPreferencesFromSupabase(user.id)
        .then(res => {
          if (!active || !res.prefs?.voiceAssistant) return;
          const currentVoiceScope = `${user.id}_${activeBusinessId || 'default'}`;
          const currentStorageKey = `PROTIVA_VOICE_ASSISTANT_V1_${currentVoiceScope}`;
          if (typeof localStorage !== 'undefined' && !localStorage.getItem(currentStorageKey)) {
            saveVoiceSettings(res.prefs.voiceAssistant, currentVoiceScope);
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
    if (pendingPairToken && !isLoading && isBusinessConfigured && canAccess('pos') && activeTab !== 'wireless-scanner') {
      setActiveTab('wireless-scanner');
      return;
    }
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
  }, [currentUserRole, activeTab, canAccess, platformViewActive, pendingPairToken, isLoading, isBusinessConfigured]);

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
          <span>
            {bi(
              `Loading your ${APP_IDENTITY.name} workspace...`,
              `আপনার ${APP_IDENTITY.name} ওয়ার্কস্পেস লোড হচ্ছে...`
            )}
          </span>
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
        <h2 className="text-xl font-bold mb-2">
          {bi('Unable to Load Business Workspace', 'ব্যবসায়িক ওয়ার্কস্পেস লোড করা যায়নি')}
        </h2>
        <p className="text-sm text-slate-300 max-w-md mb-6">{initError}</p>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => retryInitialization()}
            className="px-5 py-2.5 bg-[#FF9D32] hover:brightness-105 text-[#101B3F] text-xs font-bold rounded-[10px] transition-all cursor-pointer"
          >
            {bi('Retry Connection', 'পুনরায় সংযোগ দিন')}
          </button>
          <button
            type="button"
            onClick={() => signOut()}
            className="flex items-center gap-2 px-4 py-2.5 bg-[#101B3F] hover:bg-[#243B70] text-white text-xs font-semibold rounded-[10px] border border-white/15 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{bi('Sign Out', 'সাইন আউট')}</span>
          </button>
        </div>
      </div>
    );
  }

  // Create additional business flow triggered from Header, Billing, or Platform Console
  if (createNewBusinessModalOpen && (isAuthenticatedAdmin || isPlatformAdmin)) {
    return (
      <Suspense fallback={<RouteModuleFallback />}>
        {renderRouteElement('setup', {
          mode: 'additional',
          onCompleted: () => {
            setCreateNewBusinessModalOpen(false);
            handleTabChange('dashboard');
          },
          onCancel: () => setCreateNewBusinessModalOpen(false),
        })}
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
          <h2 className="text-xl font-bold mb-2">
            {bi('Store Setup Pending', 'দোকানের সেটআপ বাকি রয়েছে')}
          </h2>
          <p className="text-sm text-slate-300 max-w-md">
            {bi(
              'Please ask your store administrator or owner to log in and complete the first-time business setup.',
              'অনুগ্রহ করে দোকানের অ্যাডমিন বা মালিককে লগইন করে প্রথমবারের মতো ব্যবসার সেটআপ সম্পন্ন করতে বলুন।'
            )}
          </p>
          <button
            onClick={() => signOut()}
            className="mt-6 flex items-center gap-2 px-4 py-2 bg-[#101B3F] hover:bg-[#243B70] text-white text-xs font-semibold rounded-[10px] border border-white/15 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{bi('Sign Out', 'সাইন আউট')}</span>
          </button>
        </div>
      );
    }
    return (
      <Suspense fallback={<RouteModuleFallback />}>
        {renderRouteElement('setup', { onCompleted: () => handleTabChange('dashboard') })}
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
          <h3 className="text-base font-bold text-[#172033] dark:text-white">
            {bi('Access Denied', 'প্রবেশাধিকার নেই')}
          </h3>
          <p className="text-xs text-[#64748B] dark:text-slate-400 mt-1">
            {bi(
              'Your assigned role does not have permission to view this module. Contact the Store Owner to request access.',
              'আপনার নির্ধারিত ভূমিকায় এই মডিউল দেখার অনুমতি নেই। অ্যাক্সেসের জন্য দোকানের মালিকের সাথে যোগাযোগ করুন।'
            )}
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
        return renderRouteElement('pos', {
          onOpenMobileWirelessScanner: () => handleTabChange('wireless-scanner'),
        });

      case 'sales':
        return renderRouteElement('sales');

      case 'products':
        return renderRouteElement('products', {
          isAddModalOpen: isAddProductOpen,
          onCloseAddModal: () => setIsAddProductOpen(false),
          onOpenCatalogForProduct: (productId: string) => {
            setPendingCatalogProductId(productId);
            handleTabChange('catalog');
          },
        });

      case 'inventory':
        return renderRouteElement('inventory');

      case 'purchases':
        return renderRouteElement('purchases', {
          isAddModalOpen: isNewPurchaseOpen,
          onCloseAddModal: () => setIsNewPurchaseOpen(false),
        });

      case 'customers':
        return renderRouteElement('customers', {
          isAddModalOpen: isAddCustomerOpen,
          onCloseAddModal: () => setIsAddCustomerOpen(false),
        });

      case 'suppliers':
        return renderRouteElement('suppliers');

      case 'accounts':
        return renderRouteElement('accounts', {
          isExpenseModalOpen: isAddExpenseOpen,
          onCloseExpenseModal: () => setIsAddExpenseOpen(false),
        });

      case 'reports':
        return renderRouteElement('reports');

      case 'users':
        return renderRouteElement('users');

      case 'employees':
        return renderRouteElement('employees');

      case 'sellers':
        return renderRouteElement('sellers');

      case 'branches':
        return renderRouteElement('branches');

      case 'settings':
        return renderRouteElement('settings');

      case 'pricing-calculator':
        return renderRouteElement('pricing-calculator');

      case 'returns':
        return renderRouteElement('returns');

      case 'catalog':
        return renderRouteElement('catalog', {
          onSelectForPOS: (product: any, variant: any, colorId: any) => {
            setPendingPosSelection({
              productId: product.id,
              variantId: variant?.id,
              colorId: colorId || variant?.colorId,
            });
            handleTabChange('pos');
          },
        });

      case 'barcodes':
        return renderRouteElement('barcodes');

      case 'scanner':
        return renderRouteElement('scanner', {
          onNavigateTab: handleTabChange,
          onOpenMobileWirelessScanner: () => handleTabChange('wireless-scanner'),
        });

      case 'wireless-scanner':
        return renderRouteElement('wireless-scanner', {
          initialPairToken: pendingPairToken,
          onConsumeInitialToken: () => setPendingPairToken(null),
          onExit: () => handleTabChange('pos'),
        });

      case 'reorder':
        return renderRouteElement('reorder');

      case 'combos':
        return renderRouteElement('combos', {
          onOpenSettings: () => handleTabChange('settings'),
          initialMarketplaceComboId: marketplaceComboParamId,
          onConsumeMarketplaceComboId: () => setMarketplaceComboParamId(null),
        });

      case 'billing':
        return renderRouteElement('billing');

      case 'loyalty':
        return renderRouteElement('loyalty');

      case 'wmg-dashboard':
      case 'wmg-markets':
      case 'wmg-products':
      case 'wmg-routes':
      case 'wmg-suppliers':
      case 'wmg-prices':
      case 'wmg-favorites':
      case 'wmg-notes':
      case 'wmg-history':
      case 'wmg-reports':
      case 'wmg-settings':
        return renderRouteElement('wholesale-markets', {
          activeSubPage: activeTab,
          onNavigateSubPage: (sub: string) => handleTabChange(sub),
        });

      default:
        if (isSalesmanOrCashierRole(currentUserRole)) {
          return <SellerDashboardView onOpenPOS={() => handleTabChange('pos')} />;
        }
        return <DashboardView onNavigate={handleTabChange} />;
    }
  };

  const isMobileViewport = deviceLayout.deviceType === 'mobile';

  const adaptiveShell =
    isMobileViewport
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
      {/* Google Maps Demo Key Quota Exceeded Banner */}
      {mapsQuotaExceeded && (
        <div
          role="alert"
          className="sticky top-0 z-50 bg-amber-50 border-b border-amber-300 text-amber-950 px-4 py-2 text-xs flex items-center justify-between gap-3"
        >
          <span>
            This app&apos;s Google Maps key has hit its quota limit.{' '}
            <a
              href="https://developers.google.com/maps/ai/ai-studio?utm_campaign=gmp_mcp_codeassist_v1_aistudio#quota_exceeded_errors"
              target="_blank"
              rel="noopener noreferrer"
              className="underline font-semibold"
            >
              See how to fix quota exceeded errors
            </a>
          </span>
          <button
            type="button"
            onClick={() => setMapsQuotaExceeded(false)}
            className="text-amber-900 hover:underline font-medium shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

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
          <div
            ref={contentContainerRef}
            className={adaptiveShell.containerClass}
            style={
              isMobileViewport
                ? undefined
                : {
                    paddingBottom: `${
                      adaptiveShell.showBottomNav ? footerClearance + 56 : footerClearance
                    }px`,
                  }
            }
          >
            {platformViewActive && isPlatformAdmin ? (
              <AppErrorBoundary key="platform" title="Unable to load Platform Console">
                <Suspense fallback={<RouteModuleFallback />}>
                  {renderRouteElement('platform')}
                </Suspense>
              </AppErrorBoundary>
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
                    {bi('Manage Plan', 'প্ল্যান পরিচালনা')} &rarr;
                  </button>
                </div>
              )}

              {!compatReport.supported && !compatBannerDismissed && (
                <div className="mb-4 flex items-start justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 shadow-xs no-print">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <AlertTriangle className="w-4 h-4 shrink-0 text-amber-700 mt-0.5" />
                    <div className="min-w-0">
                      <p className="font-bold">
                        {bi('Browser Compatibility Notice', 'ব্রাউজার সামঞ্জস্য সতর্কতা')}
                      </p>
                      <p className="mt-0.5">
                        {compatReport.recommendedAction}{' '}
                        {compatReport.missingFeatures.length > 0 && (
                          <span className="font-semibold">
                            ({bi('Missing', 'অনুপস্থিত')}: {compatReport.missingFeatures.join(', ')})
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
              {isRoutePending && (
                <div
                  aria-hidden="true"
                  className="mb-2 h-0.5 w-full overflow-hidden rounded-full bg-blue-100 dark:bg-[#1E3363]"
                >
                  <div className="h-full w-1/3 rounded-full bg-[#1D4ED8] animate-pulse" />
                </div>
              )}
              <AppErrorBoundary
                key={activeTab}
                title="Unable to load module"
                onReset={() => handleTabChange('dashboard')}
              >
                <Suspense fallback={<RouteModuleFallback />}>
                  {renderContent()}
                </Suspense>
              </AppErrorBoundary>
              </>
            )}
            {!isMobileViewport && (
              <AppFooter
                variant="shell"
                hasBottomNav={adaptiveShell.showBottomNav}
                fixedStyle={
                  footerBounds
                    ? { left: `${footerBounds.left}px`, width: `${footerBounds.width}px` }
                    : undefined
                }
              />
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
    <AppErrorBoundary title="PROTIVA encountered a display error">
      <DeviceLayoutProvider>
        <LanguageProvider>
          <ThemeProvider>
            <ActionFeedbackProvider>
              <AppProvider>
                <MainLayout />
              </AppProvider>
              <GlobalFeedbackToast />
            </ActionFeedbackProvider>
          </ThemeProvider>
        </LanguageProvider>
      </DeviceLayoutProvider>
    </AppErrorBoundary>
  );
}
