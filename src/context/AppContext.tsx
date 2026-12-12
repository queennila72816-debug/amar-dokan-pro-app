import React, { createContext, useContext, useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  Product,
  ProductVariant,
  Category,
  Customer,
  Supplier,
  Sale,
  SaleItem,
  SaleReturn,
  Purchase,
  StockMovement,
  StockAdjustment,
  StockTransfer,
  Account,
  AccountTransaction,
  Expense,
  ExpensePaymentStatus,
  Employee,
  Branch,
  ShopSettings,
  UserRole,
  PaymentMethod,
  CustomerTransaction,
  SupplierTransaction,
  AuditLog,
  Seller,
  BusinessSetupData,
  ComboOffer,
  ComboOfferUsage,
  ComboPackageSaleRecord,
  OfferStatus,
  MarketplaceComboOrder,
  MarketplaceComboOrderStatus,
  AccountStatus,
  PermissionAction,
  PermissionModuleKey,
  RoleDefinition,
  RolePermissionMatrix,
  UserActivityLog,
  ProductColor,
  ProductColorImage,
  PlatformAdmin,
  BusinessMembershipSummary,
  BusinessSubscription,
  SubscriptionPlan,
  PlatformBillingSettings,
  BusinessType,
  InvoicePaperSize,
  InstallmentAgreement,
  InstallmentDurationMonths,
  InstallmentPaymentRecord,
  InstallmentProductItem,
  BelowFloorApprovalRecord,
  OfflineSaleQueueEntry,
  NetworkSyncIndicatorState,
  SyncBannerNotice,
} from '../types';
import {
  getCurrentYearMonth,
  getTodayDateInput,
  parseYearMonth,
} from '../utils/expenseHelpers';
import {
  initialSettings,
  initialProducts,
  initialCategories,
} from '../data/initialData';
import { generateInvoiceNumber } from '../utils/formatters';
import { globalFeedback } from '../utils/feedbackStore';
import { auditService } from '../services/auditService';
import { invalidateBarcodeStudioCache, productService } from '../services/productService';
import { catalogImageService, validateImageFile } from '../services/catalogImageService';
import {
  inferColorHex,
  normalizeColorKey,
  resolveColorIdForVariant,
  resolveProductColors,
  resolveProductImage,
  sortColorImages,
} from '../utils/productImageResolver';
import { salesService } from '../services/salesService';
import { sellerService } from '../services/sellerService';
import {
  marketplaceOrderService,
  generateMarketplaceOrderNumber,
  shouldDeductStockForTransition,
} from '../services/marketplaceOrderService';
import { staffRbacService, CreateEmployeePayload, UpdateEmployeePayload } from '../services/staffRbacService';
import { platformAdminService } from '../services/platformAdminService';
import { subscriptionService } from '../services/subscriptionService';
import {
  createDefaultRolesForBusiness,
  hasMatrixPermission,
  LegacyAppModule,
  mapLegacyModuleToPermissionKeys,
  normalizeRoleKey,
  roleKeyToLegacyUserRole,
} from '../utils/rbacDefaults';
import {
  customerService,
  supplierService,
  financeService,
  purchaseService,
  inventoryService,
  branchService,
} from '../services/businessServices';
import { comboOfferService } from '../services/comboOfferService';
import { installmentService } from '../services/installmentService';
import {
  belowFloorService,
  readLocalBelowFloorApprovals,
  appendLocalBelowFloorApprovals,
} from '../services/belowFloorService';
import {
  offlineSyncDb,
  detectOfflineSaleConflicts,
  generateOfflineInvoiceNumber,
  generateOfflineTxId,
} from '../utils/offlineSyncDb';
import {
  calculateInstallmentSchedule,
  clampInstallmentDuration,
  generateAgreementCode,
  generateInstallmentReceiptNumber,
  getDefaultFirstDueDate,
  getTodayIsoDate,
  recomputeAgreementFromPayments,
  roundMoney,
} from '../utils/installmentUtils';
import { getPrinterSettings, getShopLogo, savePrinterSettings, saveShopLogo } from '../utils/printEngine';
import { generateSafeUuid } from '../utils/polyfills';
import { useLanguage } from '../i18n';
import { loadLocalUserLanguage } from '../utils/userPreferencesService';
import { appQueryCache, buildScopedCacheKey } from '../utils/queryCache';
import { resolveConcreteBranchId, resolveMainBranchId } from '../utils/dashboardMetrics';
import {
  supabase,
  isSupabaseConfigured,
  ensureSupabaseRuntimeConfigured,
  formatSupabaseError,
  sanitizeUuid,
  isValidUuid,
  ensureValidSession,
  isAuthSessionError,
  registerSessionExpiredHandler,
} from '../lib/supabase';
import { User, Session } from '@supabase/supabase-js';

export interface DataLoadErrors {
  products?: string;
  customers?: string;
  suppliers?: string;
  accounts?: string;
  expenses?: string;
  sales?: string;
  saleReturns?: string;
  purchases?: string;
  installments?: string;
}

interface AppContextType {
  // Auth & Session
  user: User | null;
  session: Session | null;
  activeBusinessId: string;
  signOut: () => Promise<void>;
  isLoading: boolean;
  isDataRefreshing: boolean;
  dataLoadErrors: DataLoadErrors;
  isMigrated: boolean;
  migrateLegacyData: () => Promise<boolean>;
  dbError: string | null;
  clearDbError: () => void;
  initError: string | null;
  retryInitialization: () => Promise<void>;
  sessionExpiredNotice: string | null;
  clearSessionExpiredNotice: () => void;

  // Business Setup State
  isBusinessConfigured: boolean;
  completeBusinessSetup: (data: BusinessSetupData) => Promise<void>;

  settings: ShopSettings;
  updateSettings: (newSettings: Partial<ShopSettings>) => Promise<void>;
  setLanguage: (lang: ShopSettings['language']) => void;
  currentUserRole: UserRole;
  setCurrentUserRole: (role: UserRole) => void;
  activeBranchId: string;
  setActiveBranchId: (branchId: string) => void;
  branches: Branch[];
  authorizedBranches: Branch[];
  addBranch: (branch: Omit<Branch, 'id'>) => Promise<Branch>;
  updateBranch: (id: string, updates: Partial<Branch>) => Promise<void>;
  deleteBranch: (id: string) => Promise<{ success: boolean; message?: string }>;

  // Categories
  categories: Category[];
  addCategory: (category: { name: string; description?: string }) => Promise<Category>;
  deleteCategory: (id: string) => Promise<void>;

  // Products & Color Photo Catalog
  products: Product[];
  addProduct: (product: Omit<Product, 'id' | 'createdAt' | 'updatedAt'>) => Promise<Product>;
  updateProduct: (id: string, product: Partial<Product>) => Promise<void>;
  deleteProduct: (id: string, permanent?: boolean) => Promise<void>;
  reloadProducts: () => Promise<void>;
  pendingCatalogProductId: string | null;
  setPendingCatalogProductId: (productId: string | null) => void;
  pendingPosSelection: { productId: string; variantId?: string; colorId?: string } | null;
  setPendingPosSelection: (selection: { productId: string; variantId?: string; colorId?: string } | null) => void;
  posCart: SaleItem[];
  setPosCart: React.Dispatch<React.SetStateAction<SaleItem[]>>;
  addProductToPosCart: (
    product: Product,
    variant?: ProductVariant
  ) => { ok: boolean; quantityInCart: number; message: string };
  pendingLabelSelection: { productId: string; variantId?: string } | null;
  setPendingLabelSelection: (selection: { productId: string; variantId?: string } | null) => void;
  pendingNewProductBarcode: string | null;
  setPendingNewProductBarcode: (barcode: string | null) => void;
  pendingEditProductId: string | null;
  setPendingEditProductId: (productId: string | null) => void;
  addProductColor: (productId: string, colorName: string, colorHex?: string) => Promise<ProductColor>;
  updateProductColor: (
    productId: string,
    colorId: string,
    colorName: string,
    colorHex?: string
  ) => Promise<ProductColor>;
  deleteProductColor: (productId: string, colorId: string) => Promise<void>;
  uploadProductColorImage: (params: {
    productId: string;
    colorId: string;
    file: File;
    makePrimary?: boolean;
    onProgress?: (pct: number) => void;
  }) => Promise<ProductColorImage>;
  replaceProductColorImage: (params: {
    productId: string;
    image: ProductColorImage;
    file: File;
    onProgress?: (pct: number) => void;
  }) => Promise<ProductColorImage>;
  setPrimaryProductColorImage: (params: {
    productId: string;
    colorId: string;
    imageId: string;
  }) => Promise<void>;
  reorderProductColorImages: (params: {
    productId: string;
    colorId: string;
    orderedImageIds: string[];
  }) => Promise<void>;
  reassignProductImageColor: (params: {
    productId: string;
    imageId: string;
    targetColorId: string;
  }) => Promise<void>;
  deleteProductColorImage: (params: {
    productId: string;
    image: ProductColorImage;
  }) => Promise<void>;

  // Sales & POS
  sales: Sale[];
  saleReturns: SaleReturn[];
  recordSale: (saleData: Omit<Sale, 'id' | 'invoiceNumber' | 'date' | 'status'>) => Promise<Sale>;
  recordSaleReturn: (
    saleId: string,
    items: {
      productId: string;
      variantId?: string;
      quantity: number;
      unitPrice: number;
      reason: string;
      condition?: 'sellable' | 'damaged';
    }[],
    refundType: 'cash' | 'adjust_due',
    returnTxId?: string
  ) => Promise<void>;
  quickRefundSale: (saleId: string, reason?: string) => Promise<boolean>;
  voidSale: (saleId: string, reason?: string) => Promise<boolean>;

  // Purchases
  purchases: Purchase[];
  recordPurchase: (
    purchaseData: Omit<Purchase, 'id' | 'invoiceNumber' | 'date'> & { invoiceNumber?: string }
  ) => Promise<Purchase>;
  updatePurchase: (
    purchaseId: string,
    purchaseData: Omit<Purchase, 'id' | 'date'>
  ) => Promise<void>;
  recordPurchaseReturn: (
    purchaseId: string,
    items: { productId: string; quantity: number; unitPrice: number; reason: string }[]
  ) => Promise<void>;

  // Stock
  stockMovements: StockMovement[];
  stockAdjustments: StockAdjustment[];
  stockTransfers: StockTransfer[];
  adjustStock: (
    productId: string,
    adjustedQty: number,
    reason: StockAdjustment['reason'],
    note?: string,
    variantId?: string
  ) => Promise<void>;
  transferStock: (
    productId: string,
    quantity: number,
    fromBranchId: string,
    toBranchId: string,
    note?: string
  ) => Promise<void>;
  recordExchangeEffects: (params: {
    exchangeNumber: string;
    branchId: string;
    restockedItems: { productId: string; productName: string; quantity: number; previousStock: number; newStock: number }[];
    replacementItems: { productId: string; productName: string; quantity: number; previousStock: number; newStock: number }[];
    differenceAmount: number;
    accountId?: string;
    accountName?: string;
    accountBalanceAfter?: number;
  }) => void;

  // Customers & Due
  customers: Customer[];
  customerTransactions: CustomerTransaction[];
  addCustomer: (
    customer: Omit<Customer, 'id' | 'createdAt' | 'currentDue' | 'totalPurchase' | 'totalPaid' | 'openingDue'> & {
      openingDue?: number;
    }
  ) => Promise<Customer>;
  updateCustomer: (id: string, customer: Partial<Customer>) => Promise<void>;
  collectCustomerDue: (
    customerId: string,
    amount: number,
    paymentMethod: PaymentMethod,
    accountId: string,
    note?: string,
    options?: { saleId?: string; clientTxId?: string }
  ) => Promise<void>;
  updateSaleDueDate: (saleId: string, dueDate: string | null) => Promise<void>;
  updateInstallmentDueDate: (agreementId: string, nextDueDate: string) => Promise<void>;

  // Installment Sales & Collections
  installmentAgreements: InstallmentAgreement[];
  installmentPayments: InstallmentPaymentRecord[];
  createInstallmentAgreement: (input: {
    customerId: string;
    saleId?: string;
    branchId?: string;
    invoiceNumber?: string;
    items: InstallmentProductItem[];
    totalPurchaseAmount: number;
    downPayment: number;
    durationMonths: InstallmentDurationMonths;
    firstDueDate?: string;
    agreementDate?: string;
    notes?: string;
  }) => Promise<InstallmentAgreement>;
  collectInstallmentPayment: (input: {
    agreementId: string;
    paymentDate: string;
    amount: number;
    paymentMethod: PaymentMethod;
    accountId: string;
    receiptNumber?: string;
    collectedBy?: string;
    remarks?: string;
    clientTxId?: string;
  }) => Promise<InstallmentPaymentRecord>;
  reverseInstallmentPayment: (
    paymentId: string,
    reason: string
  ) => Promise<void>;
  reloadInstallments: () => Promise<void>;

  // Suppliers & Due
  suppliers: Supplier[];
  supplierTransactions: SupplierTransaction[];
  addSupplier: (
    supplier: Omit<Supplier, 'id' | 'createdAt' | 'currentDue' | 'totalPurchase' | 'totalPaid' | 'openingDue'> & {
      openingDue?: number;
    }
  ) => Promise<Supplier>;
  updateSupplier: (id: string, supplier: Partial<Supplier>) => Promise<void>;
  paySupplierDue: (
    supplierId: string,
    amount: number,
    paymentMethod: PaymentMethod,
    accountId: string,
    note?: string
  ) => Promise<void>;

  // Accounts & Expenses
  accounts: Account[];
  accountTransactions: AccountTransaction[];
  expenses: Expense[];
  addAccount: (accountData: Omit<Account, 'id'>) => Promise<Account>;
  updateAccount: (id: string, updates: Partial<Account>) => Promise<void>;
  deleteAccount: (id: string) => Promise<{ success: boolean; message?: string }>;
  addExpense: (expense: Omit<Expense, 'id' | 'date'>) => Promise<void>;
  updateExpense: (expenseId: string, updates: Partial<Omit<Expense, 'id' | 'date'>>) => Promise<void>;
  transferMoney: (fromAccountId: string, toAccountId: string, amount: number, note?: string) => Promise<void>;

  // Employees & Payroll
  employees: Employee[];
  addEmployee: (employee: Omit<Employee, 'id'> & { password?: string }) => Promise<void>;
  updateEmployee: (id: string, employee: Partial<Employee>) => Promise<void>;
  disburseSalary: (
    employeeId: string,
    month: string,
    accountId: string,
    amount: number,
    options?: {
      paymentDate?: string;
      paymentMethod?: PaymentMethod;
      paymentStatus?: ExpensePaymentStatus;
      note?: string;
    }
  ) => Promise<void>;

  // Sellers & Multi-user Management
  sellers: Seller[];
  addSeller: (sellerData: {
    fullName: string;
    username: string;
    phone: string;
    email?: string;
    password: string;
    branchId?: string;
    branchName?: string;
    status: 'active' | 'inactive';
  }) => Promise<Seller>;
  updateSeller: (
    id: string,
    updates: { fullName?: string; phone?: string; branchId?: string; branchName?: string; status?: 'active' | 'inactive' }
  ) => Promise<void>;
  toggleSellerStatus: (id: string, status: 'active' | 'inactive') => Promise<void>;
  resetSellerPassword: (email: string, newPassword?: string, sellerId?: string) => Promise<{ success: boolean; message: string }>;
  reloadSellers: () => Promise<void>;

  // Audit Logs
  auditLogs: AuditLog[];
  addAuditLog: (action: string, entityType: string, entityId: string, details: string) => void;

  // RBAC, Staff Accounts & Activity Logs
  roles: RoleDefinition[];
  activeRoleDefinition?: RoleDefinition;
  authenticatedRoleKey: string;
  isAuthenticatedAdmin: boolean;
  currentEmployee: Employee | null;
  activityLogs: UserActivityLog[];
  authBlockedReason: string | null;
  clearAuthBlockedReason: () => void;
  hasPermission: (moduleKey: PermissionModuleKey, action?: PermissionAction) => boolean;
  enforcePermission: (moduleKey: PermissionModuleKey, action: PermissionAction, contextLabel?: string) => boolean;
  createStaffAccount: (payload: CreateEmployeePayload) => Promise<Employee>;
  updateStaffAccount: (employee: Employee, updates: UpdateEmployeePayload) => Promise<void>;
  changeStaffStatus: (employee: Employee, newStatus: AccountStatus) => Promise<void>;
  resetStaffAccountPassword: (
    employee: Employee,
    newPassword?: string
  ) => Promise<{
    success: boolean;
    message: string;
    repaired?: boolean;
    userId?: string;
    email?: string | null;
    username?: string | null;
    employeeCode?: string | null;
  }>;
  repairStaffAuthLinks: () => Promise<{
    success: boolean;
    alreadyValidCount: number;
    repairedCount: number;
    unlinkedRemaining: number;
    message: string;
  }>;
  createCustomRole: (name: string, description: string, permissions: RolePermissionMatrix) => Promise<RoleDefinition>;
  updateRolePermissionsMatrix: (roleId: string, permissions: RolePermissionMatrix) => Promise<void>;
  deleteCustomRole: (roleId: string) => Promise<{ success: boolean; message?: string }>;
  logUserActivity: (
    eventType: UserActivityLog['eventType'],
    moduleKey: PermissionModuleKey | string,
    action: UserActivityLog['action'],
    details: string,
    entityType?: string,
    entityId?: string
  ) => void;
  reloadRbacData: () => Promise<void>;

  // System Helpers
  isAdmin: boolean;
  deleteSale: (saleId: string) => Promise<boolean>;
  deletePurchase: (purchaseId: string) => Promise<boolean>;
  deleteCustomer: (customerId: string) => Promise<{ success: boolean; message?: string }>;
  deleteSupplier: (supplierId: string) => Promise<{ success: boolean; message?: string }>;
  deleteExpense: (expenseId: string) => Promise<boolean>;
  deleteEmployee: (employeeId: string) => Promise<boolean>;
  backupData: () => string;
  restoreData: (jsonStr: string) => boolean;
  resetToDemoData: () => void;

  // Combo & Bundle Offers
  comboOffers: ComboOffer[];
  comboUsageLogs: ComboOfferUsage[];
  addComboOffer: (offer: Omit<ComboOffer, 'id' | 'createdAt' | 'updatedAt' | 'usageCount'>) => Promise<ComboOffer>;
  updateComboOffer: (id: string, updates: Partial<ComboOffer>) => Promise<void>;
  toggleOfferStatus: (id: string, status: OfferStatus) => Promise<void>;
  archiveComboOffer: (id: string) => Promise<void>;
  deleteComboOffer: (id: string) => Promise<boolean>;
  reloadComboOffers: () => Promise<void>;

  marketplaceOrders: MarketplaceComboOrder[];
  createMarketplaceOrder: (params: {
    offer: ComboOffer;
    comboQuantity: number;
    customerName: string;
    customerPhone: string;
    customerAddress: string;
    paymentMethod?: MarketplaceComboOrder['paymentMethod'];
    notes?: string;
    orderSource?: MarketplaceComboOrder['orderSource'];
    branchId?: string;
  }) => Promise<MarketplaceComboOrder>;
  updateMarketplaceOrderStatus: (
    orderId: string,
    nextStatus: MarketplaceComboOrderStatus,
    notes?: string
  ) => Promise<MarketplaceComboOrder>;
  reloadMarketplaceOrders: () => Promise<void>;

  canAccess: (module: LegacyAppModule) => boolean;

  // Multi-Tenant SaaS, Platform Super Admin & Subscription Context
  platformAdmin: PlatformAdmin | null;
  isPlatformAdmin: boolean;
  platformViewActive: boolean;
  setPlatformViewActive: (active: boolean) => void;
  userBusinesses: BusinessMembershipSummary[];
  activeMembership: BusinessMembershipSummary | null;
  switchBusiness: (businessId: string) => Promise<void>;
  createNewBusinessModalOpen: boolean;
  setCreateNewBusinessModalOpen: (open: boolean) => void;
  activeSubscription: BusinessSubscription | null;
  availablePlans: SubscriptionPlan[];
  billingInstructions: PlatformBillingSettings | null;
  subscriptionUsage: { users: number; branches: number; products: number };
  refreshSubscription: (forceRefresh?: boolean) => Promise<void>;
  isBusinessSuspendedOrExpired: boolean;
  businessStatusBanner: { tone: 'danger' | 'warning'; title: string; message: string } | null;
  checkPlanLimit: (resource: 'users' | 'branches' | 'products') => { allowed: boolean; message?: string };

  // Store Management & Cloud Sync Controls (Relocated to Settings)
  fetchBusinessRecord: (businessId: string) => Promise<Record<string, any> | null>;
  updateBusinessStore: (
    businessId: string,
    updates: {
      name: string;
      ownerName?: string;
      tagline?: string;
      address: string;
      phone: string;
      email?: string;
      businessType: BusinessType;
      currency?: string;
      vatTaxRate?: number;
      vatRegistrationNo?: string;
      invoiceFormat?: InvoicePaperSize;
    }
  ) => Promise<void>;
  deleteBusinessStore: (businessId: string) => Promise<void>;
  isSyncing: boolean;
  lastSyncAt: string | null;
  lastSyncError: string | null;
  autoSyncEnabled: boolean;
  setAutoSyncEnabled: (enabled: boolean) => void;
  isOnline: boolean;
  syncNow: () => Promise<{ success: boolean; syncedAt: string | null; message: string }>;
  refreshAllData: () => Promise<{ success: boolean; syncedAt: string | null; message: string }>;
  belowFloorApprovals: BelowFloorApprovalRecord[];
  reloadBelowFloorApprovals: () => Promise<void>;
  offlineQueue: OfflineSaleQueueEntry[];
  pendingOfflineCount: number;
  isOfflineSyncing: boolean;
  syncIndicatorState: NetworkSyncIndicatorState;
  offlineSyncModalOpen: boolean;
  setOfflineSyncModalOpen: (open: boolean) => void;
  syncBannerNotice: SyncBannerNotice | null;
  dismissSyncBannerNotice: () => void;
  retryOfflineSale: (
    offlineTxId: string,
    options?: { force?: boolean; adminPin?: string }
  ) => Promise<{ success: boolean; message: string }>;
  flushOfflineSalesQueue: () => Promise<{ synced: number; failed: number; message: string }>;
  discardOfflineSale: (offlineTxId: string) => Promise<void>;
  clearSyncedOfflineSales: () => Promise<void>;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

const STORAGE_KEY = 'AMAR_DOKAN_PRO_STORAGE_V1';

const generateClientUuid = (): string => {
  return generateSafeUuid();
};

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Authentication & Membership State
  const [session, setSession] = useState<Session | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [activeBusinessId, setActiveBusinessId] = useState<string>('');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isDataRefreshing, setIsDataRefreshing] = useState<boolean>(false);
  const [dataLoadErrors, setDataLoadErrors] = useState<DataLoadErrors>({});
  const [isMigrated, setIsMigrated] = useState<boolean>(false);
  const [dbError, setDbError] = useState<string | null>(null);
  const [initError, setInitError] = useState<string | null>(null);
  const initializedUserIdRef = useRef<string | null>(null);

  const { language: activeUserLanguage, setLanguage: setGlobalLanguage, bindUserLanguageScope } = useLanguage();
  const activeUserLanguageRef = useRef(activeUserLanguage);
  activeUserLanguageRef.current = activeUserLanguage;

  // Business State
  const [isBusinessConfigured, setIsBusinessConfigured] = useState<boolean>(false);
  const [settings, setSettings] = useState<ShopSettings>(() => ({
    ...initialSettings,
    language: activeUserLanguage,
  }));

  useEffect(() => {
    setSettings(prev =>
      prev.language === activeUserLanguage ? prev : { ...prev, language: activeUserLanguage }
    );
  }, [activeUserLanguage]);
  const [currentUserRole, setCurrentUserRoleState] = useState<UserRole>('owner');
  const [authenticatedRoleKey, setAuthenticatedRoleKey] = useState<string>('super_admin');
  const [currentEmployee, setCurrentEmployee] = useState<Employee | null>(null);
  const [authBlockedReason, setAuthBlockedReason] = useState<string | null>(null);
  const [sessionExpiredNotice, setSessionExpiredNotice] = useState<string | null>(null);
  const handlingSessionExpiryRef = useRef<boolean>(false);
  const isAuthenticatedAdmin = authenticatedRoleKey === 'super_admin';
  const isAdmin = normalizeRoleKey(currentUserRole) === 'super_admin';
  const [activeBranchId, setActiveBranchIdState] = useState<string>('');
  const [branches, setBranches] = useState<Branch[]>([]);
  const [staffBranchAccessIds, setStaffBranchAccessIds] = useState<string[]>([]);
  const [staffDefaultBranchId, setStaffDefaultBranchId] = useState<string>('');
  const userIdRef = useRef<string | undefined>(user?.id);
  userIdRef.current = user?.id;
  const activeBusinessIdRef = useRef<string>(activeBusinessId);
  activeBusinessIdRef.current = activeBusinessId;
  const activeBranchIdRef = useRef<string>(activeBranchId);
  activeBranchIdRef.current = activeBranchId;
  const loadBusinessInFlightRef = useRef<{ bizId: string; promise: Promise<void> } | null>(null);

  const authorizedBranches = useMemo(() => {
    if (isAdmin || isAuthenticatedAdmin || authenticatedRoleKey === 'super_admin') {
      return branches;
    }
    if (staffBranchAccessIds.length > 0) {
      const allowed = new Set(staffBranchAccessIds);
      const filtered = branches.filter(b => allowed.has(b.id));
      if (filtered.length > 0) return filtered;
    }
    if (currentEmployee?.branchId) {
      const filtered = branches.filter(b => b.id === currentEmployee.branchId);
      if (filtered.length > 0) return filtered;
    }
    return branches;
  }, [
    isAdmin,
    isAuthenticatedAdmin,
    authenticatedRoleKey,
    branches,
    staffBranchAccessIds,
    currentEmployee,
  ]);

  const authorizedBranchesRef = useRef<Branch[]>(authorizedBranches);
  authorizedBranchesRef.current = authorizedBranches;

  const setActiveBranchId = useCallback((nextBranchId: string) => {
    const allowed = authorizedBranchesRef.current;
    let resolvedId = nextBranchId;
    if (allowed.length > 0) {
      if (nextBranchId === 'all') {
        resolvedId = allowed.length > 1 ? 'all' : allowed[0].id;
      } else if (nextBranchId && !allowed.some(b => b.id === nextBranchId)) {
        resolvedId = allowed[0].id;
      }
    }
    const prevBranchId = activeBranchIdRef.current;
    const bizId = activeBusinessIdRef.current;
    if (bizId && prevBranchId !== resolvedId) {
      appQueryCache.invalidateBranchScoped(bizId, resolvedId);
    }
    setActiveBranchIdState(resolvedId);
  }, []);

  useEffect(() => {
    if (authorizedBranches.length === 0) return;
    setActiveBranchIdState(prev => {
      if (prev === 'all') {
        return authorizedBranches.length > 1 ? 'all' : authorizedBranches[0].id;
      }
      if (!prev || !authorizedBranches.some(b => b.id === prev)) {
        if (staffDefaultBranchId && authorizedBranches.some(b => b.id === staffDefaultBranchId)) {
          return staffDefaultBranchId;
        }
        return authorizedBranches[0].id;
      }
      return prev;
    });
  }, [authorizedBranches, staffDefaultBranchId]);

  const [categories, setCategories] = useState<Category[]>(initialCategories);
  const [products, setProducts] = useState<Product[]>([]);
  const productsRef = useRef<Product[]>(products);
  productsRef.current = products;
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerTransactions, setCustomerTransactions] = useState<CustomerTransaction[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [supplierTransactions, setSupplierTransactions] = useState<SupplierTransaction[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [saleReturns, setSaleReturns] = useState<SaleReturn[]>([]);
  const salesRef = useRef<Sale[]>(sales);
  salesRef.current = sales;
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountTransactions, setAccountTransactions] = useState<AccountTransaction[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [roles, setRoles] = useState<RoleDefinition[]>(() => createDefaultRolesForBusiness('local'));
  const [activityLogs, setActivityLogs] = useState<UserActivityLog[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovement[]>([]);
  const [stockAdjustments, setStockAdjustments] = useState<StockAdjustment[]>([]);
  const [stockTransfers, setStockTransfers] = useState<StockTransfer[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [sellers, setSellers] = useState<Seller[]>([]);
  const [comboOffers, setComboOffers] = useState<ComboOffer[]>([]);
  const [comboUsageLogs, setComboUsageLogs] = useState<ComboOfferUsage[]>([]);
  const [marketplaceOrders, setMarketplaceOrders] = useState<MarketplaceComboOrder[]>([]);
  const [installmentAgreements, setInstallmentAgreements] = useState<InstallmentAgreement[]>([]);
  const [installmentPayments, setInstallmentPayments] = useState<InstallmentPaymentRecord[]>([]);
  const [belowFloorApprovals, setBelowFloorApprovals] = useState<BelowFloorApprovalRecord[]>([]);
  const [offlineQueue, setOfflineQueue] = useState<OfflineSaleQueueEntry[]>([]);
  const [isOfflineSyncing, setIsOfflineSyncing] = useState<boolean>(false);
  const [offlineSyncModalOpen, setOfflineSyncModalOpen] = useState<boolean>(false);
  const [syncBannerNotice, setSyncBannerNotice] = useState<SyncBannerNotice | null>(null);
  const processedClientTxIdsRef = useRef<Map<string, Sale>>(new Map());
  const inFlightClientTxIdsRef = useRef<Set<string>>(new Set());
  const processedReturnTxIdsRef = useRef<Set<string>>(new Set());
  const processedInstallmentTxIdsRef = useRef<Map<string, InstallmentPaymentRecord>>(new Map());

  // Multi-Tenant SaaS & Platform Super Admin State
  const [platformAdmin, setPlatformAdmin] = useState<PlatformAdmin | null>(null);
  const [platformViewActive, setPlatformViewActive] = useState<boolean>(false);
  const [userBusinesses, setUserBusinesses] = useState<BusinessMembershipSummary[]>([]);
  const [createNewBusinessModalOpen, setCreateNewBusinessModalOpen] = useState<boolean>(false);
  const [activeSubscription, setActiveSubscription] = useState<BusinessSubscription | null>(null);
  const [availablePlans, setAvailablePlans] = useState<SubscriptionPlan[]>([]);
  const [billingInstructions, setBillingInstructions] = useState<PlatformBillingSettings | null>(null);
  const [subscriptionUsage, setSubscriptionUsage] = useState<{ users: number; branches: number; products: number }>({
    users: 1,
    branches: 1,
    products: 0,
  });

  const isPlatformAdmin = Boolean(platformAdmin && platformAdmin.isActive);
  const activeMembership =
    userBusinesses.find(b => b.businessId === activeBusinessId) || null;

  // Cloud Sync & Connectivity State
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(() => {
    try {
      return localStorage.getItem(`${STORAGE_KEY}_LAST_SYNC`) || null;
    } catch {
      return null;
    }
  });
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [autoSyncEnabled, setAutoSyncEnabledState] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(`${STORAGE_KEY}_AUTO_SYNC`);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const syncInFlightRef = useRef<boolean>(false);
  const offlineFlushInFlightRef = useRef<boolean>(false);
  const wasOnlineRef = useRef<boolean>(typeof navigator !== 'undefined' ? navigator.onLine : true);

  const pushSyncBanner = useCallback((tone: SyncBannerNotice['tone'], message: string) => {
    setSyncBannerNotice({
      id: `sync-notice-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      tone,
      message,
      createdAt: new Date().toISOString(),
    });
  }, []);

  const dismissSyncBannerNotice = useCallback(() => {
    setSyncBannerNotice(null);
  }, []);

  const setAutoSyncEnabled = useCallback(
    (enabled: boolean) => {
      setAutoSyncEnabledState(enabled);
      try {
        localStorage.setItem(`${STORAGE_KEY}_AUTO_SYNC`, String(enabled));
        if (activeBusinessId) {
          localStorage.setItem(`${STORAGE_KEY}_AUTO_SYNC_${activeBusinessId}`, String(enabled));
        }
      } catch {}
    },
    [activeBusinessId]
  );

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => {
      setIsOnline(true);
      if (!wasOnlineRef.current) {
        wasOnlineRef.current = true;
        setSyncBannerNotice(prev => (prev?.tone === 'warning' || prev?.tone === 'info' ? null : prev));
      }
    };
    const handleOffline = () => {
      setIsOnline(false);
      if (wasOnlineRef.current) {
        wasOnlineRef.current = false;
        pushSyncBanner('warning', 'Internet Disconnected');
      }
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [pushSyncBanner]);

  useEffect(() => {
    if (!activeBusinessId) return;
    try {
      const bizLastSync = localStorage.getItem(`${STORAGE_KEY}_LAST_SYNC_${activeBusinessId}`);
      if (bizLastSync) setLastSyncAt(bizLastSync);
      const bizAutoSync = localStorage.getItem(`${STORAGE_KEY}_AUTO_SYNC_${activeBusinessId}`);
      if (bizAutoSync !== null) setAutoSyncEnabledState(bizAutoSync === 'true');
    } catch {}
  }, [activeBusinessId]);

  const isBusinessSuspendedOrExpired = (() => {
    if (activeMembership && (activeMembership.businessStatus === 'suspended' || activeMembership.isActive === false)) {
      return true;
    }
    if (!activeSubscription) return false;
    if (['suspended', 'cancelled', 'expired'].includes(activeSubscription.status)) return true;
    const graceEnd = activeSubscription.gracePeriodEndsAt
      ? new Date(activeSubscription.gracePeriodEndsAt).getTime()
      : activeSubscription.currentPeriodEnd
      ? new Date(activeSubscription.currentPeriodEnd).getTime()
      : 0;
    if (graceEnd > 0 && graceEnd < Date.now() && !['active', 'trialing'].includes(activeSubscription.status)) {
      return true;
    }
    return false;
  })();

  const businessStatusBanner = ((): { tone: 'danger' | 'warning'; title: string; message: string } | null => {
    if (activeMembership && (activeMembership.businessStatus === 'suspended' || activeMembership.isActive === false)) {
      return {
        tone: 'danger',
        title: 'Business Workspace Suspended',
        message:
          'This shop is temporarily suspended (read-only mode). Existing data is preserved safely. Renew or contact Platform Support in Plan & Support.',
      };
    }
    if (!activeSubscription) return null;
    if (activeSubscription.status === 'suspended' || activeSubscription.status === 'expired' || activeSubscription.status === 'cancelled') {
      return {
        tone: 'danger',
        title: `Subscription ${activeSubscription.status.toUpperCase()}`,
        message:
          'New writes are paused until subscription renewal is verified. Open Plan & Support to submit a renewal payment.',
      };
    }
    if (activeSubscription.status === 'grace_period' || activeSubscription.status === 'past_due') {
      return {
        tone: 'warning',
        title: 'Subscription Payment Due (Grace Period)',
        message: 'Your billing cycle has ended. Please renew in Plan & Support before grace period expiry.',
      };
    }
    if (activeSubscription.status === 'trialing' && activeSubscription.currentPeriodEnd) {
      const daysLeft = Math.ceil((new Date(activeSubscription.currentPeriodEnd).getTime() - Date.now()) / 86400_000);
      if (daysLeft <= 3) {
        return {
          tone: 'warning',
          title: daysLeft <= 0 ? 'Free Trial Ending Soon' : `Free Trial Ends in ${daysLeft} Day${daysLeft === 1 ? '' : 's'}`,
          message: 'Select a paid subscription plan in Plan & Support to keep uninterrupted access.',
        };
      }
    }
    return null;
  })();

  const refreshSubscriptionForBusiness = useCallback(async (bizId: string, forceRefresh = false) => {
    if (!bizId || !isSupabaseConfigured || !isValidUuid(bizId)) {
      const plansKey = buildScopedCacheKey({ businessId: 'global', domain: 'subscription_plans' });
      const res = await appQueryCache
        .fetch({
          key: plansKey,
          tags: ['subscription_plans'],
          staleTimeMs: 120_000,
          forceRefresh,
          fetcher: () => subscriptionService.fetchPlans(),
        })
        .catch(() => null);
      if (res?.data) {
        setAvailablePlans(res.data.plans);
        setBillingInstructions(res.data.billingInstructions);
      }
      return;
    }
    try {
      const billingKey = buildScopedCacheKey({ businessId: bizId, domain: 'subscription_billing' });
      const { data: snap } = await appQueryCache.fetch({
        key: billingKey,
        tags: [`billing:${bizId}`, `biz:${bizId}`],
        businessId: bizId,
        staleTimeMs: 30_000,
        forceRefresh,
        fetcher: () => subscriptionService.fetchBusinessBilling(bizId),
      });
      setActiveSubscription(snap.subscription);
      setAvailablePlans(snap.plans);
      setBillingInstructions(snap.billingInstructions);
      setSubscriptionUsage(snap.usage);
    } catch {
      // Keep non-blocking
    }
  }, []);

  const refreshSubscription = useCallback(async (forceRefresh = false) => {
    await refreshSubscriptionForBusiness(activeBusinessId, forceRefresh);
  }, [activeBusinessId, refreshSubscriptionForBusiness]);

  const checkPlanLimit = useCallback(
    (resource: 'users' | 'branches' | 'products'): { allowed: boolean; message?: string } => {
      if (isBusinessSuspendedOrExpired) {
        return {
          allowed: false,
          message: 'This business workspace is currently suspended or expired (read-only). Please renew your subscription in Plan & Support.',
        };
      }
      if (!activeSubscription) return { allowed: true };

      if (resource === 'branches') {
        const max = Number(activeSubscription.maxBranches || 0);
        if (max > 0 && branches.length >= max) {
          return {
            allowed: false,
            message: `Branch limit reached: your ${activeSubscription.plan?.name || activeSubscription.planCode} plan allows up to ${max} branch${max === 1 ? '' : 'es'}. Upgrade in Plan & Support to add more branches.`,
          };
        }
      } else if (resource === 'products') {
        const max = Number(activeSubscription.maxProducts || 0);
        if (max > 0 && products.length >= max) {
          return {
            allowed: false,
            message: `Product catalog limit reached (${max} products) on your ${activeSubscription.plan?.name || activeSubscription.planCode} plan. Upgrade in Plan & Support.`,
          };
        }
      } else if (resource === 'users') {
        const max = Number(activeSubscription.maxUsers || 0);
        const currentStaff = Math.max(employees.filter(e => e.accountStatus === 'active').length + 1, subscriptionUsage.users);
        if (max > 0 && currentStaff >= max) {
          return {
            allowed: false,
            message: `Staff limit reached (${max} users) on your ${activeSubscription.plan?.name || activeSubscription.planCode} plan. Upgrade in Plan & Support to invite more staff.`,
          };
        }
      }
      return { allowed: true };
    },
    [activeSubscription, branches.length, employees, isBusinessSuspendedOrExpired, products.length, subscriptionUsage.users]
  );

  const clearDbError = useCallback(() => setDbError(null), []);
  const clearAuthBlockedReason = useCallback(() => setAuthBlockedReason(null), []);
  const clearSessionExpiredNotice = useCallback(() => setSessionExpiredNotice(null), []);

  const raiseDbError = useCallback((err: any, fallback: string): Error => {
    const message = formatSupabaseError(err, fallback);
    setDbError(message);
    return new Error(message);
  }, []);

  const ensureCloudContext = useCallback(() => {
    if (isSupabaseConfigured && !activeBusinessId) {
      const msg = 'No active business session found. Please complete business setup or sign in again.';
      setDbError(msg);
      throw new Error(msg);
    }
  }, [activeBusinessId]);

  const setCurrentUserRole = useCallback(
    (role: UserRole) => {
      if (!isAuthenticatedAdmin && isSupabaseConfigured && user) {
        return;
      }
      setCurrentUserRoleState(role);
    },
    [isAuthenticatedAdmin, user]
  );

  // Helper: Selective fast reloads from Supabase so React state matches DB after atomic RPCs
  const refreshAfterSale = useCallback(async (businessId: string) => {
    appQueryCache.invalidateByBusiness(businessId);
    const [
      salesRes,
      saleReturnRes,
      prodsRes,
      custsRes,
      custTxsRes,
      accsRes,
      accTxsRes,
      movesRes,
      approvalsRes,
      instRes,
    ] = await Promise.allSettled([
      salesService.fetchSales(businessId),
      salesService.fetchSaleReturns(businessId),
      productService.fetchProducts(businessId),
      customerService.fetchCustomers(businessId),
      customerService.fetchCustomerTransactions(businessId),
      financeService.fetchAccounts(businessId),
      financeService.fetchAccountTransactions(businessId),
      inventoryService.fetchStockMovements(businessId),
      belowFloorService.fetchApprovals(businessId),
      installmentService.fetchAll(businessId),
    ]);

    if (salesRes.status === 'fulfilled') setSales(salesRes.value);
    if (saleReturnRes.status === 'fulfilled') setSaleReturns(saleReturnRes.value);
    if (prodsRes.status === 'fulfilled') setProducts(prodsRes.value);
    if (custsRes.status === 'fulfilled') setCustomers(custsRes.value);
    if (custTxsRes.status === 'fulfilled') setCustomerTransactions(custTxsRes.value);
    if (accsRes.status === 'fulfilled') setAccounts(accsRes.value);
    if (accTxsRes.status === 'fulfilled') setAccountTransactions(accTxsRes.value);
    if (movesRes.status === 'fulfilled') setStockMovements(movesRes.value);
    if (approvalsRes.status === 'fulfilled') setBelowFloorApprovals(approvalsRes.value);
    if (instRes.status === 'fulfilled') {
      setInstallmentAgreements(instRes.value.agreements);
      setInstallmentPayments(instRes.value.payments);
    }

    setDataLoadErrors(prev => {
      const next: DataLoadErrors = { ...prev };
      if (salesRes.status === 'fulfilled') delete next.sales;
      else next.sales = formatSupabaseError(salesRes.reason, 'Failed to load sales records.');

      if (saleReturnRes.status === 'fulfilled') delete next.saleReturns;
      else next.saleReturns = formatSupabaseError(saleReturnRes.reason, 'Failed to load sale returns.');

      if (prodsRes.status === 'fulfilled') delete next.products;
      else next.products = formatSupabaseError(prodsRes.reason, 'Failed to load products.');

      if (custsRes.status === 'fulfilled') delete next.customers;
      else next.customers = formatSupabaseError(custsRes.reason, 'Failed to load customers.');

      if (accsRes.status === 'fulfilled') delete next.accounts;
      else next.accounts = formatSupabaseError(accsRes.reason, 'Failed to load accounts.');

      if (instRes.status === 'fulfilled') delete next.installments;
      else next.installments = formatSupabaseError(instRes.reason, 'Failed to load installment plans.');
      return next;
    });
  }, []);

  const refreshAfterPurchase = useCallback(async (businessId: string) => {
    const [purList, prods, supps, suppTxs, accs, accTxs, moves] = await Promise.all([
      purchaseService.fetchPurchases(businessId),
      productService.fetchProducts(businessId),
      supplierService.fetchSuppliers(businessId),
      supplierService.fetchSupplierTransactions(businessId).catch(() => []),
      financeService.fetchAccounts(businessId),
      financeService.fetchAccountTransactions(businessId).catch(() => []),
      inventoryService.fetchStockMovements(businessId).catch(() => []),
    ]);
    setPurchases(purList);
    setProducts(prods);
    setSuppliers(supps);
    setSupplierTransactions(suppTxs);
    setAccounts(accs);
    setAccountTransactions(accTxs);
    setStockMovements(moves);
  }, []);

  const refreshAfterFinance = useCallback(async (businessId: string) => {
    const [accs, accTxs, exps] = await Promise.all([
      financeService.fetchAccounts(businessId),
      financeService.fetchAccountTransactions(businessId).catch(() => []),
      financeService.fetchExpenses(businessId),
    ]);
    setAccounts(accs);
    setAccountTransactions(accTxs);
    setExpenses(exps);
  }, []);

  // Helper: Load all business data from Supabase (parallel core hydration + in-flight deduplication + non-blocking secondary deferral)
  const loadBusinessData = useCallback(async (businessId: string, currentBranchId?: string, authUserId?: string) => {
    if (loadBusinessInFlightRef.current && loadBusinessInFlightRef.current.bizId === businessId) {
      return loadBusinessInFlightRef.current.promise;
    }

    const effectiveUserId = authUserId || userIdRef.current;

    const execPromise = (async () => {
    setIsDataRefreshing(true);
    try {
      setDbError(null);

      // 1-3. Fetch Business Settings, Branches, and Categories in ONE parallel round-trip
      const [bizRes, branchRes, catRes] = await Promise.all([
        supabase.from('businesses').select('*').eq('id', businessId).single(),
        supabase
          .from('branches')
          .select('*')
          .eq('business_id', businessId)
          .order('is_main', { ascending: false })
          .order('created_at', { ascending: true }),
        supabase
          .from('categories')
          .select('*')
          .eq('business_id', businessId)
          .order('name', { ascending: true }),
      ]);

      if (bizRes.error) throw bizRes.error;
      if (branchRes.error) throw branchRes.error;

      const bizData = bizRes.data;
      const branchData = branchRes.data;
      const catData = catRes.data;

      const hasBranches = Boolean(branchData && branchData.length > 0);
      if (bizData) {
        const normalizedBusinessName = String(bizData.name || '').trim().toLowerCase();
        const hasRealName = Boolean(
          normalizedBusinessName &&
          normalizedBusinessName !== 'my amar dokan' &&
          normalizedBusinessName !== 'amar dokan'
        );
        const configured = hasRealName || hasBranches;
        setIsBusinessConfigured(configured);
        let cachedBizSettings: Partial<ShopSettings> = {};
        try {
          const rawCached = localStorage.getItem(`${STORAGE_KEY}_${businessId}_SETTINGS`);
          if (rawCached) cachedBizSettings = JSON.parse(rawCached);
        } catch {
          cachedBizSettings = {};
        }
        const resolvedLogo =
          bizData.logo_url ||
          getShopLogo(cachedBizSettings.logoUrl !== undefined ? cachedBizSettings : undefined, businessId);
        setSettings({
          ...cachedBizSettings,
          shopName: bizData.name || '',
          ownerName: bizData.owner_name || cachedBizSettings.ownerName || '',
          tagline: bizData.tagline || '',
          address: bizData.address || '',
          mobile: bizData.phone || '',
          email: bizData.email || '',
          websiteUrl: bizData.website_url ?? cachedBizSettings.websiteUrl ?? '',
          marketplaceUrl: bizData.marketplace_url ?? cachedBizSettings.marketplaceUrl ?? '',
          socialMedia: bizData.social_media ?? cachedBizSettings.socialMedia ?? '',
          currency: bizData.currency || '৳',
          financialYear:
            bizData.financial_year || `${new Date().getFullYear()}-${new Date().getFullYear() + 1}`,
          vatTaxRate: Number(bizData.vat_tax_rate || 0),
          vatRegistrationNo: bizData.vat_registration_no ?? cachedBizSettings.vatRegistrationNo ?? '',
          invoiceFormat: (bizData.invoice_format as any) || 'thermal',
          businessType: (bizData.business_type as any) || 'general',
          language: activeUserLanguageRef.current || loadLocalUserLanguage(user?.id) || 'en',
          clockFormat:
            bizData.clock_format === '24h' || cachedBizSettings.clockFormat === '24h' ? '24h' : '12h',
          uiMode: cachedBizSettings.uiMode || 'advanced',
          isConfigured: configured,
          logoUrl: resolvedLogo,
          strictDiscountProtection:
            typeof bizData.strict_discount_protection === 'boolean'
              ? bizData.strict_discount_protection
              : cachedBizSettings.strictDiscountProtection ?? false,
          offlineSalesEnabled:
            typeof bizData.offline_sales_enabled === 'boolean'
              ? bizData.offline_sales_enabled
              : cachedBizSettings.offlineSalesEnabled ?? true,
          hasAdminOverridePin:
            Boolean(bizData.admin_override_pin_hash) ||
            Boolean(cachedBizSettings.hasAdminOverridePin),
          printerSettings: getPrinterSettings({
            ...cachedBizSettings,
            invoiceFormat: (bizData.invoice_format as any) || 'thermal',
          }),
        });
      }

      if (branchData && branchData.length > 0) {
        const loadedBranches: Branch[] = branchData.map((b: any) => ({
          id: b.id,
          name: b.name,
          location: b.location || '',
          mobile: b.mobile || '',
          isMain: Boolean(b.is_main),
        }));
        setBranches(loadedBranches);
        if (currentBranchId === 'all' && loadedBranches.length > 1) {
          setActiveBranchIdState('all');
        } else if (!currentBranchId || !loadedBranches.some(b => b.id === currentBranchId)) {
          setActiveBranchIdState(loadedBranches[0].id);
        }
      } else {
        setBranches([]);
        setActiveBranchIdState('');
      }

      if (catData && catData.length > 0) {
        setCategories(
          catData.map((c: any) => ({
            id: c.id,
            name: c.name,
            slug: c.slug || undefined,
            description: c.description || undefined,
          }))
        );
      } else {
        setCategories(initialCategories);
      }

      // 4. Parallel load of primary operational data required for Dashboard, POS & RBAC
      const [
        prodsRes,
        custsRes,
        suppsRes,
        accsRes,
        expsRes,
        salesRes,
        saleReturnsRes,
        purRes,
        offersRes,
        rolesRes,
        employeesRes,
        branchAccessRes,
        installmentsRes,
        protectionRes,
      ] = await Promise.allSettled([
        productService.fetchProducts(businessId),
        customerService.fetchCustomers(businessId),
        supplierService.fetchSuppliers(businessId),
        financeService.fetchAccounts(businessId),
        financeService.fetchExpenses(businessId),
        salesService.fetchSales(businessId),
        salesService.fetchSaleReturns(businessId),
        purchaseService.fetchPurchases(businessId),
        comboOfferService.fetchOffers(businessId),
        staffRbacService.fetchRolesAndPermissions(businessId),
        staffRbacService.fetchEmployees(businessId),
        staffRbacService.fetchUserBranchAccess(businessId, effectiveUserId),
        installmentService.fetchAll(businessId),
        belowFloorService.fetchProtectionStatus(businessId),
      ]);

      const loadedSales = salesRes.status === 'fulfilled' ? salesRes.value : [];
      const nextLoadErrors: DataLoadErrors = {};

      if (prodsRes.status === 'fulfilled') setProducts(prodsRes.value);
      else nextLoadErrors.products = formatSupabaseError(prodsRes.reason, 'Failed to load products.');

      if (custsRes.status === 'fulfilled') setCustomers(custsRes.value);
      else nextLoadErrors.customers = formatSupabaseError(custsRes.reason, 'Failed to load customers.');

      if (suppsRes.status === 'fulfilled') setSuppliers(suppsRes.value);
      else nextLoadErrors.suppliers = formatSupabaseError(suppsRes.reason, 'Failed to load suppliers.');

      if (accsRes.status === 'fulfilled') setAccounts(accsRes.value);
      else nextLoadErrors.accounts = formatSupabaseError(accsRes.reason, 'Failed to load accounts.');

      if (expsRes.status === 'fulfilled') setExpenses(expsRes.value);
      else nextLoadErrors.expenses = formatSupabaseError(expsRes.reason, 'Failed to load expenses.');

      if (salesRes.status === 'fulfilled') setSales(loadedSales);
      else nextLoadErrors.sales = formatSupabaseError(salesRes.reason, 'Failed to load sales records.');

      if (saleReturnsRes.status === 'fulfilled') setSaleReturns(saleReturnsRes.value);
      else nextLoadErrors.saleReturns = formatSupabaseError(saleReturnsRes.reason, 'Failed to load sale returns.');

      if (purRes.status === 'fulfilled') setPurchases(purRes.value);
      else nextLoadErrors.purchases = formatSupabaseError(purRes.reason, 'Failed to load purchases.');

      if (offersRes.status === 'fulfilled') setComboOffers(offersRes.value);
      if (rolesRes.status === 'fulfilled') setRoles(rolesRes.value);
      if (employeesRes.status === 'fulfilled') setEmployees(employeesRes.value);
      if (branchAccessRes.status === 'fulfilled') {
        const accessInfo = branchAccessRes.value;
        setStaffBranchAccessIds(accessInfo.branchIds);
        setStaffDefaultBranchId(accessInfo.defaultBranchId || accessInfo.branchIds[0] || '');
      } else {
        setStaffBranchAccessIds([]);
        setStaffDefaultBranchId('');
      }
      if (installmentsRes.status === 'fulfilled') {
        setInstallmentAgreements(installmentsRes.value.agreements);
        setInstallmentPayments(installmentsRes.value.payments);
      } else {
        nextLoadErrors.installments = formatSupabaseError(
          installmentsRes.reason,
          'Failed to load installment plans and collections.'
        );
      }
      if (protectionRes.status === 'fulfilled' && protectionRes.value) {
        const prot = protectionRes.value;
        setSettings(prev => ({
          ...prev,
          strictDiscountProtection: prot.strictDiscountProtection,
          offlineSalesEnabled: prot.offlineSalesEnabled,
          hasAdminOverridePin: prot.hasAdminOverridePin,
        }));
      }
      offlineSyncDb.listByBusiness(businessId).then(setOfflineQueue).catch(() => {});

      setDataLoadErrors(nextLoadErrors);

      // Surface critical data load failures cleanly
      const firstCriticalFailure = [
        prodsRes,
        accsRes,
        salesRes,
        purRes,
        installmentsRes,
        custsRes,
        expsRes,
      ].find(r => r.status === 'rejected');
      if (firstCriticalFailure && firstCriticalFailure.status === 'rejected') {
        const msg = formatSupabaseError(firstCriticalFailure.reason, 'Failed to sync some cloud records.');
        setDbError(msg);
        setLastSyncError(msg);
      } else {
        const syncedTimestamp = new Date().toISOString();
        setLastSyncAt(syncedTimestamp);
        setLastSyncError(null);
        try {
          localStorage.setItem(`${STORAGE_KEY}_LAST_SYNC`, syncedTimestamp);
          localStorage.setItem(`${STORAGE_KEY}_LAST_SYNC_${businessId}`, syncedTimestamp);
        } catch {}
      }

      // 5. Deferred non-blocking hydration for secondary logs, ledgers & seller metrics
      void Promise.allSettled([
        customerService.fetchCustomerTransactions(businessId),
        supplierService.fetchSupplierTransactions(businessId),
        financeService.fetchAccountTransactions(businessId),
        inventoryService.fetchStockMovements(businessId),
        inventoryService.fetchStockTransfers(businessId),
        auditService.fetchLogs(businessId),
        comboOfferService.fetchUsageLogs(businessId),
        marketplaceOrderService.fetchOrders(businessId),
        staffRbacService.fetchActivityLogs(businessId),
        belowFloorService.fetchApprovals(businessId),
        sellerService.fetchSellers(businessId, loadedSales),
      ]).then(([
        custTxRes,
        suppTxRes,
        accTxRes,
        movesRes,
        transfersRes,
        logsRes,
        offerUsageRes,
        mktOrdersRes,
        activityRes,
        belowFloorRes,
        sellerRes,
      ]) => {
        if (custTxRes.status === 'fulfilled') setCustomerTransactions(custTxRes.value);
        if (suppTxRes.status === 'fulfilled') setSupplierTransactions(suppTxRes.value);
        if (accTxRes.status === 'fulfilled') setAccountTransactions(accTxRes.value);
        if (movesRes.status === 'fulfilled') setStockMovements(movesRes.value);
        if (transfersRes.status === 'fulfilled') setStockTransfers(transfersRes.value);
        if (logsRes.status === 'fulfilled') setAuditLogs(logsRes.value);
        if (offerUsageRes.status === 'fulfilled') setComboUsageLogs(offerUsageRes.value);
        if (mktOrdersRes.status === 'fulfilled') setMarketplaceOrders(mktOrdersRes.value);
        if (activityRes.status === 'fulfilled') setActivityLogs(activityRes.value);
        if (belowFloorRes.status === 'fulfilled') setBelowFloorApprovals(belowFloorRes.value);
        if (sellerRes.status === 'fulfilled') setSellers(sellerRes.value);
      });
    } catch (err: any) {
      const msg = formatSupabaseError(err, 'Error loading business data from Supabase.');
      setDbError(msg);
      setLastSyncError(msg);
      setDataLoadErrors(prev => ({
        ...prev,
        sales: prev.sales || msg,
        installments: prev.installments || msg,
      }));
    } finally {
      setIsDataRefreshing(false);
    }
    })();

    loadBusinessInFlightRef.current = { bizId: businessId, promise: execPromise };
    try {
      await execPromise;
    } finally {
      if (loadBusinessInFlightRef.current?.promise === execPromise) {
        loadBusinessInFlightRef.current = null;
      }
    }
  }, []);

  // Fallback: Read local storage ONLY when Supabase is NOT configured
  const loadFromLocalStorageFallback = () => {
    try {
      setDataLoadErrors({});
      setIsDataRefreshing(false);
      const isConfigured = localStorage.getItem(`${STORAGE_KEY}_IS_CONFIGURED`) === 'true';
      const storedBizId = localStorage.getItem(`${STORAGE_KEY}_CURRENT_BIZ_ID`) || '';

      if (!isConfigured) {
        setIsBusinessConfigured(false);
        setBranches([]);
        setStaffBranchAccessIds([]);
        setStaffDefaultBranchId('');
        setAccounts([]);
        setProducts([]);
        setCustomers([]);
        setCustomerTransactions([]);
        setSuppliers([]);
        setSupplierTransactions([]);
        setSales([]);
        setSaleReturns([]);
        setPurchases([]);
        setExpenses([]);
        setAccountTransactions([]);
        setStockMovements([]);
        setStockAdjustments([]);
        setStockTransfers([]);
        setAuditLogs([]);
      setComboOffers([]);
      setComboUsageLogs([]);
      setMarketplaceOrders([]);
      setInstallmentAgreements([]);
      setInstallmentPayments([]);
      setEmployees([]);
      setSellers([]);
      setRoles(createDefaultRolesForBusiness('local'));
      setActivityLogs([]);
      setSettings(initialSettings);
      return;
    }

    setIsBusinessConfigured(true);
    if (storedBizId) setActiveBusinessId(storedBizId);
    staffRbacService.fetchRolesAndPermissions(storedBizId || 'local').then(setRoles);
    staffRbacService.fetchEmployees(storedBizId || 'local').then(setEmployees);
    staffRbacService.fetchActivityLogs(storedBizId || 'local').then(setActivityLogs);
    comboOfferService.fetchOffers(storedBizId || 'default-business').then(setComboOffers);
    comboOfferService.fetchUsageLogs(storedBizId || 'default-business').then(setComboUsageLogs);
    marketplaceOrderService.fetchOrders(storedBizId || 'default-business').then(setMarketplaceOrders);
    installmentService.fetchAll(storedBizId || 'default').then(res => {
      setInstallmentAgreements(res.agreements);
      setInstallmentPayments(res.payments);
    });

      const bizPrefix = storedBizId ? `${STORAGE_KEY}_${storedBizId}` : STORAGE_KEY;

      const savedSettings =
        localStorage.getItem(`${bizPrefix}_SETTINGS`) || localStorage.getItem(`${STORAGE_KEY}_SETTINGS`);
      if (savedSettings) {
        const parsed = JSON.parse(savedSettings);
        setSettings({
          ...initialSettings,
          ...parsed,
          logoUrl: getShopLogo(parsed, storedBizId || undefined),
          printerSettings: getPrinterSettings(parsed),
        });
      }

      const savedBranches =
        localStorage.getItem(`${bizPrefix}_BRANCHES`) || localStorage.getItem(`${STORAGE_KEY}_BRANCHES`);
      if (savedBranches) {
        const parsed: Branch[] = JSON.parse(savedBranches);
        setBranches(parsed);
        if (parsed.length > 0) setActiveBranchId(parsed[0].id);
      }

      const savedCats =
        localStorage.getItem(`${bizPrefix}_CATEGORIES`) || localStorage.getItem(`${STORAGE_KEY}_CATEGORIES`);
      if (savedCats) setCategories(JSON.parse(savedCats));

      const savedAccounts =
        localStorage.getItem(`${bizPrefix}_ACCOUNTS`) || localStorage.getItem(`${STORAGE_KEY}_ACCOUNTS`);
      if (savedAccounts) setAccounts(JSON.parse(savedAccounts));

      const savedProds =
        localStorage.getItem(`${bizPrefix}_PRODUCTS`) || localStorage.getItem(`${STORAGE_KEY}_PRODUCTS`);
      if (savedProds) setProducts(JSON.parse(savedProds));

      const savedCusts =
        localStorage.getItem(`${bizPrefix}_CUSTOMERS`) || localStorage.getItem(`${STORAGE_KEY}_CUSTOMERS`);
      if (savedCusts) setCustomers(JSON.parse(savedCusts));

      const savedCustTxs =
        localStorage.getItem(`${bizPrefix}_CUSTOMER_TXS`) || localStorage.getItem(`${STORAGE_KEY}_CUSTOMER_TXS`);
      if (savedCustTxs) setCustomerTransactions(JSON.parse(savedCustTxs));

      const savedSupps =
        localStorage.getItem(`${bizPrefix}_SUPPLIERS`) || localStorage.getItem(`${STORAGE_KEY}_SUPPLIERS`);
      if (savedSupps) setSuppliers(JSON.parse(savedSupps));

      const savedSuppTxs =
        localStorage.getItem(`${bizPrefix}_SUPPLIER_TXS`) || localStorage.getItem(`${STORAGE_KEY}_SUPPLIER_TXS`);
      if (savedSuppTxs) setSupplierTransactions(JSON.parse(savedSuppTxs));

      const savedSales =
        localStorage.getItem(`${bizPrefix}_SALES`) || localStorage.getItem(`${STORAGE_KEY}_SALES`);
      if (savedSales) setSales(JSON.parse(savedSales));

      const savedSaleReturns =
        localStorage.getItem(`${bizPrefix}_SALE_RETURNS`) || localStorage.getItem(`${STORAGE_KEY}_SALE_RETURNS`);
      if (savedSaleReturns) setSaleReturns(JSON.parse(savedSaleReturns));

      const savedPurchases =
        localStorage.getItem(`${bizPrefix}_PURCHASES`) || localStorage.getItem(`${STORAGE_KEY}_PURCHASES`);
      if (savedPurchases) setPurchases(JSON.parse(savedPurchases));

      const savedExpenses =
        localStorage.getItem(`${bizPrefix}_EXPENSES`) || localStorage.getItem(`${STORAGE_KEY}_EXPENSES`);
      if (savedExpenses) setExpenses(JSON.parse(savedExpenses));

      const savedAccTxs =
        localStorage.getItem(`${bizPrefix}_ACCOUNT_TXS`) || localStorage.getItem(`${STORAGE_KEY}_ACCOUNT_TXS`);
      if (savedAccTxs) setAccountTransactions(JSON.parse(savedAccTxs));

      const savedMoves =
        localStorage.getItem(`${bizPrefix}_STOCK_MOVEMENTS`) || localStorage.getItem(`${STORAGE_KEY}_STOCK_MOVEMENTS`);
      if (savedMoves) setStockMovements(JSON.parse(savedMoves));

      const savedAdj =
        localStorage.getItem(`${bizPrefix}_STOCK_ADJUSTMENTS`) || localStorage.getItem(`${STORAGE_KEY}_STOCK_ADJUSTMENTS`);
      if (savedAdj) setStockAdjustments(JSON.parse(savedAdj));

      const savedTransfers =
        localStorage.getItem(`${bizPrefix}_STOCK_TRANSFERS`) || localStorage.getItem(`${STORAGE_KEY}_STOCK_TRANSFERS`);
      if (savedTransfers) setStockTransfers(JSON.parse(savedTransfers));

      const savedAudits =
        localStorage.getItem(`${bizPrefix}_AUDIT_LOGS`) || localStorage.getItem(`${STORAGE_KEY}_AUDIT_LOGS`);
      if (savedAudits) setAuditLogs(JSON.parse(savedAudits));

      const savedSellers =
        localStorage.getItem(`${bizPrefix}_SELLERS`) || localStorage.getItem(`${STORAGE_KEY}_SELLERS`);
      if (savedSellers) setSellers(JSON.parse(savedSellers));
    } catch (e) {
      console.error('LocalStorage load error:', e);
    }
  };

  // Helper: Initialize or link user's business (supports Multi-Business + Platform Super Admin)
  const initializeUserBusiness = useCallback(
    async (authUser: User, allowAuthRetry = true, preferredBizOverride?: string): Promise<void> => {
      try {
        setInitError(null);

        // 0. Resolve Platform Admin identity + User Profile + Business Memberships in parallel
        const [platformMe, profileRes, membershipsList] = await Promise.all([
          platformAdminService.fetchMe().catch(() => ({ isPlatformAdmin: false, admin: null, serviceConfigured: false })),
          supabase.from('user_profiles').select('*').eq('id', authUser.id).maybeSingle(),
          subscriptionService.fetchMyBusinessMemberships(authUser.id).catch(() => [] as BusinessMembershipSummary[]),
        ]);

        setPlatformAdmin(platformMe.admin);

        let profile = profileRes?.data || null;
        if (!profile) {
          const { data: createdProfile, error: profileErr } = await supabase
            .from('user_profiles')
            .insert({
              id: authUser.id,
              email: authUser.email || '',
              full_name:
                authUser.user_metadata?.full_name || authUser.email?.split('@')[0] || 'Store Owner',
            })
            .select()
            .maybeSingle();

          if (profileErr) {
            console.warn('Notice user_profiles insert:', profileErr.message);
          } else {
            profile = createdProfile;
          }
        }

        const remoteUserLang =
          (profile as any)?.ui_preferences?.language ||
          (profile as any)?.preferences?.language ||
          null;
        bindUserLanguageScope(authUser.id, remoteUserLang);

        const activeMemberships = membershipsList.filter(m => !m.membershipStatus || m.membershipStatus === 'active');
        setUserBusinesses(activeMemberships);

        // Determine preferred active business
        const storedBizId = (() => {
          try {
            return localStorage.getItem(`AMAR_DOKAN_PRO_ACTIVE_BIZ_${authUser.id}`) || '';
          } catch {
            return '';
          }
        })();

        let targetBizId = '';
        if (preferredBizOverride && activeMemberships.some(m => m.businessId === preferredBizOverride)) {
          targetBizId = preferredBizOverride;
        } else if (storedBizId && activeMemberships.some(m => m.businessId === storedBizId)) {
          targetBizId = storedBizId;
        } else if (profile?.last_active_business_id && activeMemberships.some(m => m.businessId === profile.last_active_business_id)) {
          targetBizId = profile.last_active_business_id;
        } else if (activeMemberships.length > 0) {
          const configuredMem = activeMemberships.find(m => {
            const norm = String(m.businessName || '').trim().toLowerCase();
            return Boolean(norm) && norm !== 'my amar dokan' && norm !== 'amar dokan';
          });
          targetBizId = configuredMem?.businessId || activeMemberships[0].businessId;
        }

        // 1. Verify employee/staff account status against target business
        const accessCheck = await staffRbacService.verifyEmployeeAccess(authUser.id, targetBizId || null);
        if (!accessCheck.allowed && !platformMe.isPlatformAdmin) {
          setAuthBlockedReason(
            accessCheck.reason ||
              'Your employee account is deactivated or suspended. Please contact the Store Owner.'
          );
          if (isSupabaseConfigured) {
            await supabase.auth.signOut();
          }
          initializedUserIdRef.current = null;
          setSession(null);
          setUser(null);
          setActiveBusinessId('');
          setIsBusinessConfigured(false);
          return;
        }

        if (!accessCheck.allowed && activeMemberships.length === 0 && !platformMe.isPlatformAdmin) {
          setAuthBlockedReason(accessCheck.reason || 'Access suspended.');
          await supabase.auth.signOut();
          return;
        }

        setAuthBlockedReason(null);
        setCurrentEmployee(accessCheck.employee || null);

        if (activeMemberships.length > 0 && targetBizId) {
          const primary = activeMemberships.find(m => m.businessId === targetBizId) || activeMemberships[0];
          const bizId = primary.businessId;
          const branchId = accessCheck.employee?.branchId || primary.branchId || '';
          const rawRoleKey = accessCheck.roleKey || normalizeRoleKey(primary.role);
          const role = roleKeyToLegacyUserRole(rawRoleKey);

          const normalizedBusinessName = String(primary.businessName || '').trim().toLowerCase();
          const hasRealName = Boolean(
            normalizedBusinessName &&
            normalizedBusinessName !== 'my amar dokan' &&
            normalizedBusinessName !== 'amar dokan'
          );

          let hasLinkedBranch = Boolean(branchId);
          if (!hasRealName && !hasLinkedBranch) {
            const { data: branchRows } = await supabase
              .from('branches')
              .select('id')
              .eq('business_id', bizId)
              .limit(1);
            hasLinkedBranch = Boolean(branchRows && branchRows.length > 0);
          }

          const isConfigured = hasRealName || hasLinkedBranch;

          try {
            localStorage.setItem(`AMAR_DOKAN_PRO_ACTIVE_BIZ_${authUser.id}`, bizId);
          } catch {}

          setActiveBusinessId(bizId);
          setAuthenticatedRoleKey(rawRoleKey);
          setCurrentUserRoleState(role);
          setIsBusinessConfigured(isConfigured);

          if (isConfigured) {
            if (branchId) setActiveBranchIdState(branchId);
            await Promise.all([
              loadBusinessData(bizId, branchId, authUser.id),
              refreshSubscriptionForBusiness(bizId),
            ]);
            const empName =
              accessCheck.employee?.name ||
              profile?.full_name ||
              authUser.user_metadata?.full_name ||
              authUser.email ||
              'Staff';
            staffRbacService
              .logActivity(
                {
                  userId: authUser.id,
                  employeeId: accessCheck.employee?.id,
                  employeeCode: accessCheck.employee?.employeeCode,
                  employeeName: empName,
                  roleKey: rawRoleKey,
                  roleName: accessCheck.employee?.roleName || rawRoleKey,
                  eventType: 'LOGIN_SUCCESS',
                  moduleKey: 'user_management',
                  action: 'login',
                  details: `${empName} signed in (${rawRoleKey})`,
                },
                bizId
              )
              .then(item => setActivityLogs(prev => [item, ...prev.filter(x => x.id !== item.id)]))
              .catch(() => {});
          } else {
            setBranches([]);
            setStaffBranchAccessIds([]);
            setStaffDefaultBranchId('');
            setAccounts([]);
            setProducts([]);
            setSales([]);
            setSaleReturns([]);
            await refreshSubscriptionForBusiness('');
          }
        } else if (membershipsList.length > 0 && activeMemberships.length === 0 && !platformMe.isPlatformAdmin) {
          const primaryBlocked = membershipsList[0];
          setAuthBlockedReason(
            `Your staff account is currently ${primaryBlocked.membershipStatus}. Please contact the Store Owner.`
          );
          await supabase.auth.signOut();
          initializedUserIdRef.current = null;
          setSession(null);
          setUser(null);
          return;
        } else if (
          accessCheck.roleKey ||
          authUser.user_metadata?.role === 'seller' ||
          authUser.user_metadata?.role === 'salesman'
        ) {
          const rawRoleKey = accessCheck.roleKey || normalizeRoleKey(authUser.user_metadata?.role);
          setAuthenticatedRoleKey(rawRoleKey);
          setCurrentUserRoleState(roleKeyToLegacyUserRole(rawRoleKey));
          if (accessCheck.businessId) {
            setActiveBusinessId(accessCheck.businessId);
            setIsBusinessConfigured(true);
            await Promise.all([
              loadBusinessData(accessCheck.businessId, accessCheck.employee?.branchId, authUser.id),
              refreshSubscriptionForBusiness(accessCheck.businessId),
            ]);
          } else {
            setActiveBusinessId('');
            setActiveBranchIdState('');
            setIsBusinessConfigured(false);
          }
        } else if (platformMe.isPlatformAdmin) {
          // Platform Super Admin without any tenant shop goes straight to Platform Console
          setAuthenticatedRoleKey('super_admin');
          setCurrentUserRoleState('owner');
          setActiveBusinessId('');
          setActiveBranchIdState('');
          setIsBusinessConfigured(true);
          setPlatformViewActive(true);
          await refreshSubscriptionForBusiness('');
        } else {
          // Fresh Business Owner: trigger Business Setup Wizard
          setAuthenticatedRoleKey('super_admin');
          setCurrentUserRoleState('owner');
          setActiveBusinessId('');
          setActiveBranchIdState('');
          setIsBusinessConfigured(false);
          setPlatformViewActive(false);
          setBranches([]);
          setStaffBranchAccessIds([]);
          setStaffDefaultBranchId('');
          setAccounts([]);
          setProducts([]);
          setSales([]);
          setSaleReturns([]);
          setPurchases([]);
          setCustomers([]);
          setSuppliers([]);
          setExpenses([]);
          setEmployees([]);
          setSellers([]);
          setCustomerTransactions([]);
          setSupplierTransactions([]);
          setAccountTransactions([]);
          setStockMovements([]);
          setStockTransfers([]);
          await refreshSubscriptionForBusiness('');
        }
      } catch (err: any) {
        if (allowAuthRetry && isAuthSessionError(err)) {
          try {
            const refreshed = await ensureValidSession({ forceRefresh: true });
            if (refreshed?.user) {
              setSession(refreshed);
              setUser(refreshed.user);
              await initializeUserBusiness(refreshed.user, false, preferredBizOverride);
              return;
            }
          } catch {
            // Fall through to surface error
          }
        }
        const message = formatSupabaseError(err, 'Failed to initialize your business account.');
        setDbError(message);
        setInitError(message);
      } finally {
        setIsLoading(false);
      }
    },
    [loadBusinessData, refreshSubscriptionForBusiness]
  );

  const switchBusiness = useCallback(
    async (businessId: string): Promise<void> => {
      if (!user || !isSupabaseConfigured || !isValidUuid(businessId)) return;
      if (activeBusinessIdRef.current && activeBusinessIdRef.current !== businessId) {
        appQueryCache.invalidateByBusiness(activeBusinessIdRef.current);
        invalidateBarcodeStudioCache(activeBusinessIdRef.current);
      }
      setPlatformViewActive(false);
      setIsLoading(true);
      try {
        localStorage.setItem(`AMAR_DOKAN_PRO_ACTIVE_BIZ_${user.id}`, businessId);
      } catch {}
      try {
        await supabase
          .from('user_profiles')
          .update({ last_active_business_id: businessId, updated_at: new Date().toISOString() })
          .eq('id', user.id);
      } catch {}
      await initializeUserBusiness(user, true, businessId);
    },
    [user, initializeUserBusiness]
  );

  const reloadBelowFloorApprovals = useCallback(async () => {
    const biz = activeBusinessId || 'default';
    const key = buildScopedCacheKey({ businessId: biz, domain: 'below_floor_approvals' });
    const { data: list } = await appQueryCache
      .fetch({
        key,
        tags: [`biz:${biz}`],
        businessId: biz,
        staleTimeMs: 15_000,
        fetcher: () => belowFloorService.fetchApprovals(biz),
      })
      .catch(() => ({ data: [] as BelowFloorApprovalRecord[] }));
    setBelowFloorApprovals(list);
  }, [activeBusinessId]);

  const pendingOfflineCount = offlineQueue.filter(e => e.syncStatus !== 'synced').length;

  const syncIndicatorState: NetworkSyncIndicatorState = !isOnline
    ? 'offline'
    : isSyncing || isOfflineSyncing
    ? 'syncing'
    : pendingOfflineCount > 0
    ? 'pending'
    : 'online';

  const flushOfflineSalesQueue = useCallback(async (): Promise<{
    synced: number;
    failed: number;
    message: string;
  }> => {
    if (!isSupabaseConfigured || !user || !activeBusinessId) {
      return { synced: 0, failed: 0, message: 'Cloud store not connected.' };
    }
    if (!isOnline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      return { synced: 0, failed: 0, message: 'Device is offline.' };
    }
    if (offlineFlushInFlightRef.current) {
      return { synced: 0, failed: 0, message: 'Synchronization already in progress.' };
    }

    const queue = await offlineSyncDb.listByBusiness(activeBusinessId);
    const pendingEntries = queue.filter(e => e.syncStatus === 'pending' || e.syncStatus === 'failed');
    if (pendingEntries.length === 0) {
      setOfflineQueue(queue);
      return { synced: 0, failed: 0, message: 'No pending offline sales.' };
    }

    offlineFlushInFlightRef.current = true;
    setIsOfflineSyncing(true);
    let syncedCount = 0;
    let failedCount = 0;

    try {
      const liveProds = await productService.fetchProducts(activeBusinessId).catch(() => productsRef.current);

      for (const entry of pendingEntries) {
        const conflicts = detectOfflineSaleConflicts(entry, liveProds);
        if (conflicts.length > 0) {
          failedCount += 1;
          await offlineSyncDb.updateEntry({
            ...entry,
            syncStatus: 'failed',
            lastAttemptAt: new Date().toISOString(),
            retryCount: entry.retryCount + 1,
            conflicts,
            errorDetails: conflicts[0].reason,
          });
          continue;
        }

        await offlineSyncDb.updateEntry({
          ...entry,
          syncStatus: 'syncing',
          lastAttemptAt: new Date().toISOString(),
        });
        setOfflineQueue(await offlineSyncDb.listByBusiness(activeBusinessId));

        try {
          const result = await salesService.completeSale(entry.sale, activeBusinessId);
          syncedCount += 1;
          await offlineSyncDb.updateEntry({
            ...entry,
            syncStatus: 'synced',
            syncedAt: new Date().toISOString(),
            syncedSaleId: result.saleId || entry.sale.id,
            conflicts: [],
            errorDetails: undefined,
          });
        } catch (err: any) {
          failedCount += 1;
          await offlineSyncDb.updateEntry({
            ...entry,
            syncStatus: 'failed',
            lastAttemptAt: new Date().toISOString(),
            retryCount: entry.retryCount + 1,
            errorDetails: formatSupabaseError(err, 'Synchronization failed.'),
          });
        }
      }

      const updatedQueue = await offlineSyncDb.listByBusiness(activeBusinessId);
      setOfflineQueue(updatedQueue);

      if (syncedCount > 0) {
        await refreshAfterSale(activeBusinessId).catch(() => {});
      }

      if (failedCount === 0 && syncedCount > 0) {
        setSyncBannerNotice(prev => (prev?.tone === 'error' ? null : prev));
        return { synced: syncedCount, failed: 0, message: 'Synchronization completed successfully.' };
      }
      if (failedCount > 0) {
        pushSyncBanner('error', 'Synchronization failed. Please retry.');
        return {
          synced: syncedCount,
          failed: failedCount,
          message: 'Synchronization failed. Please retry.',
        };
      }
      return { synced: syncedCount, failed: failedCount, message: 'Queue updated.' };
    } finally {
      offlineFlushInFlightRef.current = false;
      setIsOfflineSyncing(false);
    }
  }, [activeBusinessId, isOnline, pushSyncBanner, refreshAfterSale, user]);

  const retryOfflineSale = useCallback(
    async (
      offlineTxId: string,
      options?: { force?: boolean; adminPin?: string }
    ): Promise<{ success: boolean; message: string }> => {
      if (!isSupabaseConfigured || !user || !activeBusinessId) {
        return { success: false, message: 'Cloud store is not available.' };
      }
      if (!isOnline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
        return { success: false, message: 'Device is still offline.' };
      }

      const list = await offlineSyncDb.listByBusiness(activeBusinessId);
      const entry = list.find(e => e.offlineTxId === offlineTxId);
      if (!entry) {
        return { success: false, message: 'Offline transaction not found.' };
      }

      setIsOfflineSyncing(true);
      try {
        const liveProds = await productService.fetchProducts(activeBusinessId).catch(() => productsRef.current);
        const conflicts = detectOfflineSaleConflicts(entry, liveProds);

        if (conflicts.length > 0 && !options?.force) {
          await offlineSyncDb.updateEntry({
            ...entry,
            syncStatus: 'failed',
            conflicts,
            errorDetails: conflicts[0].reason,
          });
          setOfflineQueue(await offlineSyncDb.listByBusiness(activeBusinessId));
          pushSyncBanner('error', 'Synchronization failed. Please retry.');
          return { success: false, message: conflicts[0].reason };
        }

        await offlineSyncDb.updateEntry({
          ...entry,
          syncStatus: 'syncing',
          lastAttemptAt: new Date().toISOString(),
        });
        setOfflineQueue(await offlineSyncDb.listByBusiness(activeBusinessId));

        let salePayload = entry.sale;
        if (options?.adminPin && entry.sale.belowFloorApprovals?.length) {
          const issued = await belowFloorService.issueApprovalTokenWithPin(
            activeBusinessId,
            options.adminPin,
            entry.createdBy
          );
          salePayload = {
            ...entry.sale,
            approvalToken: issued.approvalToken,
          };
        }

        const result = await salesService.completeSale(salePayload, activeBusinessId);
        await offlineSyncDb.updateEntry({
          ...entry,
          syncStatus: 'synced',
          syncedAt: new Date().toISOString(),
          syncedSaleId: result.saleId || entry.sale.id,
          conflicts: [],
          errorDetails: undefined,
        });
        setOfflineQueue(await offlineSyncDb.listByBusiness(activeBusinessId));
        await refreshAfterSale(activeBusinessId).catch(() => {});
        setSyncBannerNotice(prev => (prev?.tone === 'error' ? null : prev));
        return { success: true, message: 'Synchronization completed successfully.' };
      } catch (err: any) {
        const msg = formatSupabaseError(err, 'Synchronization failed. Please retry.');
        await offlineSyncDb.updateEntry({
          ...entry,
          syncStatus: 'failed',
          lastAttemptAt: new Date().toISOString(),
          retryCount: entry.retryCount + 1,
          errorDetails: msg,
        });
        setOfflineQueue(await offlineSyncDb.listByBusiness(activeBusinessId));
        pushSyncBanner('error', 'Synchronization failed. Please retry.');
        return { success: false, message: msg };
      } finally {
        setIsOfflineSyncing(false);
      }
    },
    [activeBusinessId, isOnline, pushSyncBanner, refreshAfterSale, user]
  );

  const discardOfflineSale = useCallback(
    async (offlineTxId: string) => {
      if (!activeBusinessId) return;
      await offlineSyncDb.removeEntry(offlineTxId);
      setOfflineQueue(await offlineSyncDb.listByBusiness(activeBusinessId));
      setSales(prev => prev.filter(s => s.offlineTxId !== offlineTxId));
    },
    [activeBusinessId]
  );

  const clearSyncedOfflineSales = useCallback(async () => {
    if (!activeBusinessId) return;
    await offlineSyncDb.clearSynced(activeBusinessId);
    setOfflineQueue(await offlineSyncDb.listByBusiness(activeBusinessId));
  }, [activeBusinessId]);

  const syncNow = useCallback(async (): Promise<{
    success: boolean;
    syncedAt: string | null;
    message: string;
  }> => {
    if (!isSupabaseConfigured) {
      return {
        success: false,
        syncedAt: lastSyncAt,
        message: 'Supabase cloud database is not configured. Operating in local browser mode.',
      };
    }
    if (!isOnline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      const msg = 'Internet Disconnected. Cannot refresh cloud data while offline.';
      setLastSyncError(msg);
      return { success: false, syncedAt: lastSyncAt, message: msg };
    }
    if (!user || !activeBusinessId) {
      return {
        success: false,
        syncedAt: lastSyncAt,
        message: 'No active cloud store selected for synchronization.',
      };
    }
    if (syncInFlightRef.current) {
      return {
        success: true,
        syncedAt: lastSyncAt,
        message: 'Cloud synchronization is already in progress.',
      };
    }

    syncInFlightRef.current = true;
    setIsSyncing(true);
    setLastSyncError(null);
    try {
      const validSession = await ensureValidSession({ verifyWithServer: true });
      if (!validSession?.user) {
        throw new Error('Authentication session expired. Please sign in again.');
      }

      // First flush any pending offline sales so refreshed reads include newly synced rows
      await flushOfflineSalesQueue().catch(() => {});

      await Promise.all([
        loadBusinessData(activeBusinessId, activeBranchIdRef.current),
        refreshSubscriptionForBusiness(activeBusinessId, true),
        subscriptionService
          .fetchMyBusinessMemberships(validSession.user.id)
          .then(list => {
            if (list.length > 0) setUserBusinesses(list);
          })
          .catch(() => {}),
      ]);
      const nowIso = new Date().toISOString();
      setLastSyncAt(nowIso);
      setLastSyncError(null);
      try {
        localStorage.setItem(`${STORAGE_KEY}_LAST_SYNC`, nowIso);
        localStorage.setItem(`${STORAGE_KEY}_LAST_SYNC_${activeBusinessId}`, nowIso);
      } catch {}
      return {
        success: true,
        syncedAt: nowIso,
        message: 'Data refreshed successfully without ending your session.',
      };
    } catch (err: any) {
      const msg = formatSupabaseError(err, 'Cloud synchronization failed.');
      setLastSyncError(msg);
      return { success: false, syncedAt: lastSyncAt, message: msg };
    } finally {
      syncInFlightRef.current = false;
      setIsSyncing(false);
    }
  }, [
    isOnline,
    user,
    activeBusinessId,
    lastSyncAt,
    flushOfflineSalesQueue,
    loadBusinessData,
    refreshSubscriptionForBusiness,
  ]);

  const refreshAllData = useCallback(async () => {
    const toastId = 'global_refresh_data';
    if (!isOnline || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
      globalFeedback.showWarning(
        'Offline Mode',
        'Internet disconnected. Showing cached business data.',
        toastId
      );
      pushSyncBanner('warning', 'Internet disconnected. Showing cached data.');
      return { success: false, syncedAt: lastSyncAt, message: 'Offline mode' };
    }
    if (syncInFlightRef.current) {
      return {
        success: true,
        syncedAt: lastSyncAt,
        message: 'Cloud synchronization is already in progress.',
      };
    }
    try {
      const res = await syncNow();
      if (res.success) {
        globalFeedback.dismiss(toastId);
        setSyncBannerNotice(null);
      } else {
        const warnMsg = res.message || 'Could not complete refresh.';
        pushSyncBanner('warning', warnMsg);
        globalFeedback.showWarning('Refresh incomplete', warnMsg, toastId);
      }
      return res;
    } catch (err: any) {
      const errMsg = err?.message || 'Unable to refresh data.';
      globalFeedback.showError('Refresh failed', errMsg, {
        id: toastId,
        onRetry: () => {
          void refreshAllData();
        },
      });
      return { success: false, syncedAt: lastSyncAt, message: errMsg };
    }
  }, [isOnline, lastSyncAt, syncNow, pushSyncBanner]);

  // Automatically sync pending offline sales when connectivity restores
  useEffect(() => {
    if (!isSupabaseConfigured || !isOnline || !user || !activeBusinessId || isLoading) return;
    if (pendingOfflineCount > 0 && !offlineFlushInFlightRef.current) {
      const timer = setTimeout(() => {
        flushOfflineSalesQueue().catch(() => {});
      }, 1200);
      return () => clearTimeout(timer);
    }
  }, [isOnline, user, activeBusinessId, isLoading, pendingOfflineCount, flushOfflineSalesQueue]);

  // Automatic background / reconnect synchronization when Auto-Sync is enabled
  useEffect(() => {
    if (!autoSyncEnabled || !isSupabaseConfigured || !isOnline || !user || !activeBusinessId || isLoading) {
      return;
    }
    const interval = setInterval(() => {
      syncNow().catch(() => {});
    }, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [autoSyncEnabled, isOnline, user, activeBusinessId, isLoading, syncNow]);

  // Real-time multi-user & multi-device synchronization across all operational tables
  useEffect(() => {
    if (!isSupabaseConfigured) {
      const onStorageSync = (e: StorageEvent) => {
        if (!e.key || !e.key.startsWith(STORAGE_KEY)) return;
        loadFromLocalStorageFallback();
      };
      window.addEventListener('storage', onStorageSync);
      return () => window.removeEventListener('storage', onStorageSync);
    }

    if (!isOnline || !user || !isValidUuid(activeBusinessId)) {
      return;
    }

    const timers: Record<string, ReturnType<typeof setTimeout>> = {};
    let hasSubscribedOnce = false;
    let isDisposed = false;

    const markSyncedNow = () => {
      if (isDisposed) return;
      const nowIso = new Date().toISOString();
      setLastSyncAt(nowIso);
      setLastSyncError(null);
    };

    const scheduleDomain = (domainKey: string, runner: () => Promise<void>, delayMs = 350) => {
      if (timers[domainKey]) clearTimeout(timers[domainKey]);
      timers[domainKey] = setTimeout(() => {
        if (isDisposed) return;
        runner()
          .then(markSyncedNow)
          .catch(() => {});
      }, delayMs);
    };

    const refreshSalesGroup = async () => {
      const [salesList, saleReturnList, approvals] = await Promise.all([
        salesService.fetchSales(activeBusinessId),
        salesService.fetchSaleReturns(activeBusinessId).catch(() => []),
        belowFloorService.fetchApprovals(activeBusinessId).catch(() => []),
      ]);
      if (isDisposed) return;
      setSales(salesList);
      setSaleReturns(saleReturnList);
      setBelowFloorApprovals(approvals);
    };

    const refreshInventoryGroup = async () => {
      const [prods, moves, transfers] = await Promise.all([
        productService.fetchProducts(activeBusinessId),
        inventoryService.fetchStockMovements(activeBusinessId).catch(() => []),
        inventoryService.fetchStockTransfers(activeBusinessId).catch(() => []),
      ]);
      if (isDisposed) return;
      setProducts(prods);
      setStockMovements(moves);
      setStockTransfers(transfers);
    };

    const refreshPurchaseGroup = async () => {
      const purList = await purchaseService.fetchPurchases(activeBusinessId);
      if (isDisposed) return;
      setPurchases(purList);
    };

    const refreshPartiesGroup = async () => {
      const [custs, custTxs, supps, suppTxs] = await Promise.all([
        customerService.fetchCustomers(activeBusinessId),
        customerService.fetchCustomerTransactions(activeBusinessId).catch(() => []),
        supplierService.fetchSuppliers(activeBusinessId),
        supplierService.fetchSupplierTransactions(activeBusinessId).catch(() => []),
      ]);
      if (isDisposed) return;
      setCustomers(custs);
      setCustomerTransactions(custTxs);
      setSuppliers(supps);
      setSupplierTransactions(suppTxs);
    };

    const refreshInstallmentsGroup = async () => {
      const res = await installmentService.fetchAll(activeBusinessId);
      if (isDisposed) return;
      setInstallmentAgreements(res.agreements);
      setInstallmentPayments(res.payments);
    };

    const refreshComboGroup = async () => {
      const [offers, usage, orders] = await Promise.all([
        comboOfferService.fetchOffers(activeBusinessId),
        comboOfferService.fetchUsageLogs(activeBusinessId).catch(() => []),
        marketplaceOrderService.fetchOrders(activeBusinessId).catch(() => []),
      ]);
      if (isDisposed) return;
      setComboOffers(offers);
      setComboUsageLogs(usage);
      setMarketplaceOrders(orders);
    };

    const refreshOrgGroup = async () => {
      const [{ data: bizRow }, { data: brRows }, rolesList, empsList, branchAccessRows] = await Promise.all([
        supabase.from('businesses').select('*').eq('id', activeBusinessId).maybeSingle(),
        supabase
          .from('branches')
          .select('*')
          .eq('business_id', activeBusinessId)
          .order('is_main', { ascending: false })
          .order('created_at', { ascending: true }),
        staffRbacService.fetchRolesAndPermissions(activeBusinessId).catch(() => []),
        staffRbacService.fetchEmployees(activeBusinessId).catch(() => []),
        staffRbacService.fetchUserBranchAccess(activeBusinessId, user?.id).catch(() => null),
      ]);
      if (isDisposed) return;
      if (bizRow) {
        setSettings(prev => ({
          ...prev,
          shopName: bizRow.name || prev.shopName,
          ownerName: bizRow.owner_name ?? prev.ownerName,
          tagline: bizRow.tagline ?? prev.tagline,
          address: bizRow.address ?? prev.address,
          mobile: bizRow.phone ?? prev.mobile,
          email: bizRow.email ?? prev.email,
          language: activeUserLanguageRef.current || prev.language,
          clockFormat: bizRow.clock_format === '24h' ? '24h' : bizRow.clock_format === '12h' ? '12h' : prev.clockFormat,
          logoUrl: bizRow.logo_url || prev.logoUrl,
        }));
      }
      if (brRows && brRows.length > 0) {
        setBranches(
          brRows.map((b: any) => ({
            id: b.id,
            name: b.name,
            location: b.location || '',
            mobile: b.mobile || '',
            isMain: Boolean(b.is_main),
          }))
        );
      }
      if (rolesList.length > 0) setRoles(rolesList);
      if (empsList.length > 0) setEmployees(empsList);
      if (branchAccessRows) {
        setStaffBranchAccessIds(branchAccessRows.branchIds);
        setStaffDefaultBranchId(branchAccessRows.defaultBranchId || branchAccessRows.branchIds[0] || '');
      }
    };

    const filterBiz = `business_id=eq.${activeBusinessId}`;
    const channel = supabase
      .channel(`adp-live-sync-${activeBusinessId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sales', filter: filterBiz }, () =>
        scheduleDomain('sales', refreshSalesGroup)
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sale_items', filter: filterBiz }, () =>
        scheduleDomain('sales', refreshSalesGroup)
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'sale_returns', filter: filterBiz }, () =>
        scheduleDomain('sales', refreshSalesGroup)
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'products', filter: filterBiz }, () =>
        scheduleDomain('inventory', refreshInventoryGroup)
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'product_variants', filter: filterBiz }, () =>
        scheduleDomain('inventory', refreshInventoryGroup)
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'stock_movements', filter: filterBiz }, () =>
        scheduleDomain('inventory', refreshInventoryGroup)
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'stock_transfers', filter: filterBiz }, () =>
        scheduleDomain('inventory', refreshInventoryGroup)
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'purchases', filter: filterBiz }, () =>
        scheduleDomain('purchases', refreshPurchaseGroup)
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'customers', filter: filterBiz }, () =>
        scheduleDomain('parties', refreshPartiesGroup)
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'customer_transactions', filter: filterBiz }, () =>
        scheduleDomain('parties', refreshPartiesGroup)
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'suppliers', filter: filterBiz }, () =>
        scheduleDomain('parties', refreshPartiesGroup)
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'supplier_transactions', filter: filterBiz }, () =>
        scheduleDomain('parties', refreshPartiesGroup)
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'installment_agreements', filter: filterBiz }, () =>
        scheduleDomain('installments', refreshInstallmentsGroup)
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'installment_payments', filter: filterBiz }, () =>
        scheduleDomain('installments', refreshInstallmentsGroup)
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'expenses', filter: filterBiz }, () =>
        scheduleDomain('finance', () => refreshAfterFinance(activeBusinessId))
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'accounts', filter: filterBiz }, () =>
        scheduleDomain('finance', () => refreshAfterFinance(activeBusinessId))
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'account_transactions', filter: filterBiz }, () =>
        scheduleDomain('finance', () => refreshAfterFinance(activeBusinessId))
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'combo_offers', filter: filterBiz }, () =>
        scheduleDomain('combos', refreshComboGroup)
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'marketplace_combo_orders', filter: filterBiz }, () =>
        scheduleDomain('combos', refreshComboGroup)
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'businesses', filter: `id=eq.${activeBusinessId}` },
        () => scheduleDomain('org', refreshOrgGroup)
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'branches', filter: filterBiz }, () =>
        scheduleDomain('org', refreshOrgGroup)
      )
      .on('postgres_changes', { event: '*', schema: 'public', table: 'employees', filter: filterBiz }, () =>
        scheduleDomain('org', refreshOrgGroup)
      )
      .subscribe(status => {
        if (status === 'SUBSCRIBED') {
          if (hasSubscribedOnce) {
            // Silent catch-up sync after any WebSocket reconnect
            scheduleDomain('reconnect', () => loadBusinessData(activeBusinessId, activeBranchIdRef.current), 600);
          }
          hasSubscribedOnce = true;
        }
      });

    return () => {
      isDisposed = true;
      Object.values(timers).forEach(t => clearTimeout(t));
      supabase.removeChannel(channel).catch(() => {});
    };
  }, [isOnline, user, activeBusinessId, refreshAfterFinance, loadBusinessData]);

  const fetchBusinessRecord = useCallback(
    async (businessId: string): Promise<Record<string, any> | null> => {
      if (!businessId) return null;
      if (isSupabaseConfigured && isValidUuid(businessId)) {
        const key = buildScopedCacheKey({ businessId, domain: 'business_record' });
        const { data } = await appQueryCache.fetch({
          key,
          tags: [`business_record:${businessId}`, `biz:${businessId}`],
          businessId,
          staleTimeMs: 60_000,
          fetcher: async () => {
            const { data: row, error } = await supabase
              .from('businesses')
              .select('*')
              .eq('id', businessId)
              .maybeSingle();
            if (error) {
              throw new Error(formatSupabaseError(error, 'Failed to load store details.'));
            }
            return row;
          },
        });
        return data;
      }
      return {
        id: businessId,
        name: settings.shopName,
        owner_name: settings.ownerName || '',
        tagline: settings.tagline || '',
        address: settings.address || '',
        phone: settings.mobile || '',
        email: settings.email || '',
        business_type: settings.businessType || 'general',
        currency: settings.currency || 'BDT (৳)',
        vat_tax_rate: settings.vatTaxRate || 0,
        vat_registration_no: settings.vatRegistrationNo || '',
        invoice_format: settings.invoiceFormat || 'thermal',
      };
    },
    [settings]
  );

  const updateBusinessStore = useCallback(
    async (
      businessId: string,
      updates: {
        name: string;
        ownerName?: string;
        tagline?: string;
        address: string;
        phone: string;
        email?: string;
        businessType: BusinessType;
        currency?: string;
        vatTaxRate?: number;
        vatRegistrationNo?: string;
        invoiceFormat?: InvoicePaperSize;
      }
    ): Promise<void> => {
      if (!updates.name.trim() || !updates.phone.trim() || !updates.address.trim()) {
        throw new Error('Store name, phone number, and address are required.');
      }

      if (isSupabaseConfigured && user && isValidUuid(businessId)) {
        const payload: Record<string, any> = {
          name: updates.name.trim(),
          owner_name: updates.ownerName?.trim() || null,
          tagline: updates.tagline?.trim() || '',
          address: updates.address.trim(),
          phone: updates.phone.trim(),
          email: updates.email?.trim() || '',
          business_type: updates.businessType,
          updated_at: new Date().toISOString(),
        };
        if (updates.currency !== undefined) payload.currency = updates.currency;
        if (updates.vatTaxRate !== undefined) payload.vat_tax_rate = updates.vatTaxRate;
        if (updates.vatRegistrationNo !== undefined) {
          payload.vat_registration_no = updates.vatRegistrationNo.trim();
        }
        if (updates.invoiceFormat !== undefined) payload.invoice_format = updates.invoiceFormat;

        const { error } = await supabase.from('businesses').update(payload).eq('id', businessId);
        if (error) {
          throw new Error(formatSupabaseError(error, 'Failed to update store information.'));
        }
        appQueryCache.invalidateTag(`business_record:${businessId}`);

        const refreshedMemberships = await subscriptionService
          .fetchMyBusinessMemberships(user.id)
          .catch(() => []);
        if (refreshedMemberships.length > 0) {
          setUserBusinesses(refreshedMemberships);
        }
      }

      if (businessId === activeBusinessId || !isSupabaseConfigured) {
        setSettings(prev => {
          const merged: ShopSettings = {
            ...prev,
            shopName: updates.name.trim(),
            ownerName: updates.ownerName?.trim() ?? prev.ownerName,
            tagline: updates.tagline?.trim() ?? prev.tagline,
            address: updates.address.trim(),
            mobile: updates.phone.trim(),
            email: updates.email?.trim() ?? prev.email,
            businessType: updates.businessType,
            currency: updates.currency ?? prev.currency,
            vatTaxRate: updates.vatTaxRate ?? prev.vatTaxRate,
            vatRegistrationNo: updates.vatRegistrationNo?.trim() ?? prev.vatRegistrationNo,
            invoiceFormat: updates.invoiceFormat ?? prev.invoiceFormat,
          };
          try {
            if (activeBusinessId) {
              localStorage.setItem(`${STORAGE_KEY}_${activeBusinessId}_SETTINGS`, JSON.stringify(merged));
            }
            localStorage.setItem(`${STORAGE_KEY}_SETTINGS`, JSON.stringify(merged));
          } catch {}
          return merged;
        });
      }
    },
    [user, activeBusinessId]
  );

  const deleteBusinessStore = useCallback(
    async (businessId: string): Promise<void> => {
      if (!isSupabaseConfigured || !user || !isValidUuid(businessId)) {
        throw new Error('Store deletion requires an active authenticated cloud session.');
      }

      const target = userBusinesses.find(b => b.businessId === businessId);
      if (!target) {
        throw new Error('Selected store was not found in your account.');
      }

      const canDelete =
        isPlatformAdmin ||
        target.roleLevel === 'OWNER' ||
        target.role.toLowerCase() === 'owner' ||
        target.role.toLowerCase() === 'admin';
      if (!canDelete) {
        throw new Error('Only the Store Owner or Administrator can delete a store.');
      }

      if (userBusinesses.length <= 1) {
        throw new Error(
          'You cannot delete your only remaining store. Create another store first before removing this one.'
        );
      }

      const { error } = await supabase.from('businesses').delete().eq('id', businessId);
      if (error) {
        throw new Error(formatSupabaseError(error, 'Failed to delete the selected store.'));
      }
      appQueryCache.invalidateByBusiness(businessId);

      try {
        Object.keys(localStorage).forEach(key => {
          if (key.startsWith(`${STORAGE_KEY}_${businessId}_`)) {
            localStorage.removeItem(key);
          }
        });
      } catch {}

      const remaining = (await subscriptionService.fetchMyBusinessMemberships(user.id).catch(() => [])).filter(
        b => b.businessId !== businessId
      );
      const fallbackRemaining =
        remaining.length > 0 ? remaining : userBusinesses.filter(b => b.businessId !== businessId);
      setUserBusinesses(fallbackRemaining);

      if (businessId === activeBusinessId && fallbackRemaining.length > 0) {
        await switchBusiness(fallbackRemaining[0].businessId);
      }
    },
    [user, userBusinesses, isPlatformAdmin, activeBusinessId, switchBusiness]
  );

  const retryInitialization = useCallback(async () => {
    if (!isSupabaseConfigured || !user) return;
    setIsLoading(true);
    setInitError(null);
    const validSession = await ensureValidSession({ verifyWithServer: true }).catch(() => null);
    if (!validSession?.user) {
      setIsLoading(false);
      return;
    }
    await initializeUserBusiness(validSession.user, false);
  }, [user, initializeUserBusiness]);

  // Initialize Auth & Supabase Session
  useEffect(() => {
    let isMounted = true;
    let initResolved = false;

    registerSessionExpiredHandler((reason: string) => {
      if (!isMounted || handlingSessionExpiryRef.current) return;
      handlingSessionExpiryRef.current = true;
      initializedUserIdRef.current = null;
      setSessionExpiredNotice(reason);
      setDbError(null);
      setInitError(null);
      setSession(null);
      setUser(null);
      setActiveBusinessId('');
      setActiveBranchIdState('');
      setBranches([]);
      setStaffBranchAccessIds([]);
      setStaffDefaultBranchId('');
      setSaleReturns([]);
      setIsBusinessConfigured(false);
      setIsLoading(false);
      supabase.auth
        .signOut({ scope: 'local' })
        .catch(() => {})
        .finally(() => {
          handlingSessionExpiryRef.current = false;
        });
    });

    let authSubscription: { unsubscribe: () => void } | null = null;

    async function initSession() {
      await ensureSupabaseRuntimeConfigured();
      if (!isMounted) return;

      if (!isSupabaseConfigured) {
        loadFromLocalStorageFallback();
        initResolved = true;
        if (isMounted) setIsLoading(false);
        return;
      }

      const {
        data: { subscription },
      } = supabase.auth.onAuthStateChange(async (event, newSession) => {
        if (!isMounted) return;

        // Let initSession complete the verified initial session check before reacting to initial events.
        if (!initResolved && (event === 'INITIAL_SESSION' || event === 'SIGNED_IN')) {
          return;
        }

        setSession(newSession);
        setUser(newSession?.user ?? null);

        if (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED' || event === 'INITIAL_SESSION') {
          if (newSession?.user) {
            setSessionExpiredNotice(null);
          }
          return;
        }

        if (event === 'SIGNED_IN' && newSession?.user) {
          setSessionExpiredNotice(null);
          setAuthBlockedReason(null);
          // Avoid unmounting active UI (such as BusinessSetupWizard steps) when Supabase
          // re-emits SIGNED_IN on initial hydration, tab focus, or token refresh for the same user.
          if (initializedUserIdRef.current === newSession.user.id) {
            return;
          }
          initializedUserIdRef.current = newSession.user.id;
          setIsLoading(true);
          await initializeUserBusiness(newSession.user);
          if (isMounted) setIsLoading(false);
        } else if (event === 'SIGNED_OUT') {
          initializedUserIdRef.current = null;
          appQueryCache.clear();
          invalidateBarcodeStudioCache();
          bindUserLanguageScope(null);
          setPlatformAdmin(null);
          setPlatformViewActive(false);
          setUserBusinesses([]);
          setActiveSubscription(null);
          setCreateNewBusinessModalOpen(false);
          setActiveBusinessId('');
          setActiveBranchIdState('');
          setBranches([]);
          setStaffBranchAccessIds([]);
          setStaffDefaultBranchId('');
          setProducts([]);
          setSales([]);
          setSaleReturns([]);
          setPurchases([]);
          setCustomers([]);
          setSuppliers([]);
          setExpenses([]);
          setCustomerTransactions([]);
          setSupplierTransactions([]);
          setAccountTransactions([]);
          setStockMovements([]);
          setStockTransfers([]);
          setIsBusinessConfigured(false);
          setInitError(null);
          setIsLoading(false);
        }
      });

      if (!isMounted) {
        subscription.unsubscribe();
        return;
      }
      authSubscription = subscription;

      try {
        // Ensure any cached session with an expired access token is automatically refreshed
        // using its refresh token BEFORE querying protected database tables.
        const validSession = await ensureValidSession({ verifyWithServer: true });
        if (!isMounted) return;

        setSession(validSession);
        setUser(validSession?.user ?? null);

        if (validSession?.user) {
          setSessionExpiredNotice(null);
          initializedUserIdRef.current = validSession.user.id;
          await initializeUserBusiness(validSession.user);
        } else {
          initializedUserIdRef.current = null;
          setIsLoading(false);
        }
      } catch (err: any) {
        if (!isMounted) return;
        // Preserve any locally cached session on transient network errors so the user sees Retry Connection instead of Welcome/Registration
        try {
          const { data } = await supabase.auth.getSession();
          if (data?.session?.user) {
            setSession(data.session);
            setUser(data.session.user);
            initializedUserIdRef.current = data.session.user.id;
          }
        } catch {}
        const message = formatSupabaseError(err, 'Unable to connect to Supabase authentication.');
        setDbError(message);
        setInitError(message);
        setIsLoading(false);
      } finally {
        initResolved = true;
      }
    }

    initSession();

    return () => {
      isMounted = false;
      registerSessionExpiredHandler(null);
      authSubscription?.unsubscribe();
    };
  }, [initializeUserBusiness]);

  const [pendingCatalogProductId, setPendingCatalogProductId] = useState<string | null>(null);
  const [pendingPosSelection, setPendingPosSelection] = useState<{
    productId: string;
    variantId?: string;
    colorId?: string;
  } | null>(null);
  const [posCart, setPosCart] = useState<SaleItem[]>([]);
  const posCartRef = useRef<SaleItem[]>(posCart);
  posCartRef.current = posCart;

  useEffect(() => {
    setPosCart([]);
  }, [activeBusinessId]);

  const addProductToPosCart = useCallback(
    (product: Product, variant?: ProductVariant): { ok: boolean; quantityInCart: number; message: string } => {
      const availableStock = variant ? variant.stock : product.currentStock;
      const label = `${product.name}${variant ? ` (${[variant.color, variant.size].filter(Boolean).join(' / ')})` : ''}`;
      if (availableStock <= 0) {
        return {
          ok: false,
          quantityInCart: 0,
          message: `${label} is currently out of stock.`,
        };
      }

      const currentCart = posCartRef.current;
      const existingIndex = currentCart.findIndex(
        item => item.productId === product.id && (variant ? item.variantId === variant.id : !item.variantId)
      );
      const nextQty = existingIndex > -1 ? currentCart[existingIndex].quantity + 1 : 1;

      if (nextQty > availableStock) {
        return {
          ok: false,
          quantityInCart: currentCart[existingIndex]?.quantity || 0,
          message: `Only ${availableStock} ${product.unit} available for ${label}.`,
        };
      }

      const unitPrice =
        variant?.salePrice !== undefined
          ? variant.salePrice
          : variant?.additionalPrice
          ? product.salePrice + variant.additionalPrice
          : product.salePrice;
      const purchasePrice =
        variant?.purchasePrice !== undefined ? variant.purchasePrice : product.purchasePrice;
      const variantDetails = variant
        ? [variant.color, variant.size].filter(Boolean).join(' / ')
        : undefined;
      const resolvedColorId = variant
        ? resolveColorIdForVariant(product, variant)
        : resolveProductColors(product)[0]?.id;
      const resolvedImageUrl = resolveProductImage(product, {
        colorId: resolvedColorId,
        variantId: variant?.id,
        colorName: variant?.color,
      });

      const nextCart: SaleItem[] =
        existingIndex > -1
          ? currentCart.map((item, idx) =>
              idx === existingIndex
                ? { ...item, quantity: nextQty, total: nextQty * item.unitPrice - item.discount }
                : item
            )
          : [
              ...currentCart,
              {
                productId: product.id,
                productName: product.name,
                sku: variant ? variant.sku : product.code,
                unitPrice,
                purchasePrice,
                quantity: 1,
                discount: 0,
                total: unitPrice,
                variantId: variant?.id,
                variantDetails,
                colorId: resolvedColorId,
                colorName: variant?.color,
                imageUrl: resolvedImageUrl,
                category: product.category,
              },
            ];

      posCartRef.current = nextCart;
      setPosCart(nextCart);
      return {
        ok: true,
        quantityInCart: nextQty,
        message: `Added ${label} to POS Cart (Qty: ${nextQty})`,
      };
    },
    []
  );

  const [pendingLabelSelection, setPendingLabelSelection] = useState<{
    productId: string;
    variantId?: string;
  } | null>(null);
  const [pendingNewProductBarcode, setPendingNewProductBarcode] = useState<string | null>(null);
  const [pendingEditProductId, setPendingEditProductId] = useState<string | null>(null);

  const reloadProducts = useCallback(async () => {
    if (activeBusinessId && isSupabaseConfigured) {
      const loaded = await productService.fetchProducts(activeBusinessId);
      setProducts(loaded);
      return;
    }
    try {
      const bizPrefix = activeBusinessId ? `${STORAGE_KEY}_${activeBusinessId}` : STORAGE_KEY;
      const savedProds =
        localStorage.getItem(`${bizPrefix}_PRODUCTS`) || localStorage.getItem(`${STORAGE_KEY}_PRODUCTS`);
      if (savedProds) {
        setProducts(JSON.parse(savedProds));
      }
    } catch {
      // ignore storage read errors
    }
  }, [activeBusinessId]);

  const migrateLegacyData = async (): Promise<boolean> => {
    if (!activeBusinessId || !isSupabaseConfigured) {
      globalFeedback.showWarning(
        'Migration Unavailable',
        'You must be logged in with Supabase configured to migrate data.'
      );
      return false;
    }

    const toastId = 'legacy_migration';
    globalFeedback.showLoading('Migrating business data...', 'Uploading products, customers & suppliers', toastId);
    try {
      const localProds = products.length > 0 ? products : initialProducts;
      for (const p of localProds) {
        await productService.insertProduct(p, activeBusinessId);
      }
      for (const c of customers) {
        await customerService.insertCustomer(c, activeBusinessId);
      }
      for (const s of suppliers) {
        await supplierService.insertSupplier(s, activeBusinessId);
      }

      await loadBusinessData(activeBusinessId, activeBranchId);
      setIsMigrated(true);
      localStorage.setItem(`${STORAGE_KEY}_MIGRATED_${activeBusinessId}`, 'true');
      globalFeedback.showSuccess('Migration Complete', 'Legacy business data migrated to Supabase successfully!', toastId);
      return true;
    } catch (err: any) {
      const msg = formatSupabaseError(err, 'Migration failed.');
      setDbError(msg);
      globalFeedback.showError('Migration failed', msg, {
        id: toastId,
        onRetry: () => {
          void migrateLegacyData();
        },
      });
      return false;
    }
  };

  // Sync local temporary cache ONLY in non-Supabase mode for full offline persistence
  useEffect(() => {
    if (!isLoading && !isSupabaseConfigured) {
      try {
        const entries: [string, unknown][] = [
          ['SETTINGS', settings],
          ['BRANCHES', branches],
          ['CATEGORIES', categories],
          ['PRODUCTS', products],
          ['CUSTOMERS', customers],
          ['CUSTOMER_TXS', customerTransactions],
          ['SUPPLIERS', suppliers],
          ['SUPPLIER_TXS', supplierTransactions],
          ['SALES', sales],
          ['SALE_RETURNS', saleReturns],
          ['PURCHASES', purchases],
          ['ACCOUNTS', accounts],
          ['ACCOUNT_TXS', accountTransactions],
          ['EXPENSES', expenses],
          ['STOCK_MOVEMENTS', stockMovements],
          ['STOCK_ADJUSTMENTS', stockAdjustments],
          ['STOCK_TRANSFERS', stockTransfers],
          ['AUDIT_LOGS', auditLogs],
          ['SELLERS', sellers],
        ];
        for (const [suffix, value] of entries) {
          const serialized = JSON.stringify(value);
          if (activeBusinessId) {
            localStorage.setItem(`${STORAGE_KEY}_${activeBusinessId}_${suffix}`, serialized);
          }
          localStorage.setItem(`${STORAGE_KEY}_${suffix}`, serialized);
        }
      } catch {
        // ignore storage quota errors
      }
    }
  }, [
    settings,
    branches,
    categories,
    products,
    customers,
    customerTransactions,
    suppliers,
    supplierTransactions,
    sales,
    saleReturns,
    purchases,
    accounts,
    accountTransactions,
    expenses,
    stockMovements,
    stockAdjustments,
    stockTransfers,
    auditLogs,
    sellers,
    isLoading,
    activeBusinessId,
  ]);

  const activeRoleKey = normalizeRoleKey(currentUserRole);
  const activeRoleDefinition =
    roles.find(r => r.roleKey === activeRoleKey || r.id === currentEmployee?.roleId) ||
    roles.find(r => r.roleKey === 'super_admin') ||
    roles[0];

  const logUserActivity = useCallback(
    (
      eventType: UserActivityLog['eventType'],
      moduleKey: PermissionModuleKey | string,
      action: UserActivityLog['action'],
      details: string,
      entityType?: string,
      entityId?: string
    ) => {
      const actorName =
        currentEmployee?.name ||
        user?.user_metadata?.full_name ||
        user?.email?.split('@')[0] ||
        (activeRoleKey === 'super_admin' ? 'Store Owner' : activeRoleKey);
      staffRbacService
        .logActivity(
          {
            userId: user?.id,
            employeeId: currentEmployee?.id,
            employeeCode: currentEmployee?.employeeCode,
            employeeName: actorName,
            roleKey: activeRoleKey,
            roleName: activeRoleDefinition?.name || activeRoleKey,
            eventType,
            moduleKey,
            action,
            entityType,
            entityId,
            details,
          },
          activeBusinessId || 'local'
        )
        .then(log => {
          setActivityLogs(prev => [log, ...prev.filter(x => x.id !== log.id)].slice(0, 300));
        })
        .catch(() => {});
    },
    [activeBusinessId, activeRoleDefinition, activeRoleKey, currentEmployee, user]
  );

  const hasPermission = useCallback(
    (moduleKey: PermissionModuleKey, action: PermissionAction = 'view'): boolean => {
      const roleObj =
        roles.find(
          r =>
            currentEmployee?.roleId &&
            r.id === currentEmployee.roleId &&
            activeRoleKey === normalizeRoleKey(currentEmployee.roleKey || currentEmployee.role)
        ) ||
        roles.find(r => r.roleKey === activeRoleKey) ||
        roles.find(r => r.roleKey === authenticatedRoleKey) ||
        roles.find(r => r.roleKey === currentUserRole);
      return hasMatrixPermission(roleObj?.permissions, activeRoleKey, moduleKey, action);
    },
    [roles, currentUserRole, activeRoleKey, authenticatedRoleKey, currentEmployee]
  );

  const enforcePermission = useCallback(
    (moduleKey: PermissionModuleKey, action: PermissionAction, contextLabel?: string): boolean => {
      const allowed = hasPermission(moduleKey, action);
      if (!allowed) {
        logUserActivity(
          'PERMISSION_DENIED',
          moduleKey,
          action,
          `Blocked unauthorized ${action.toUpperCase()} attempt on ${contextLabel || moduleKey}`
        );
      }
      return allowed;
    },
    [hasPermission, logUserActivity]
  );

  const canAccess = useCallback(
    (module: LegacyAppModule): boolean => {
      if (activeRoleKey === 'super_admin') return true;
      const requiredKeys = mapLegacyModuleToPermissionKeys(module);
      return requiredKeys.some(k => hasPermission(k, 'view'));
    },
    [activeRoleKey, hasPermission]
  );

  const signOut = async () => {
    logUserActivity('LOGOUT', 'user_management', 'logout', 'User signed out');
    initializedUserIdRef.current = null;
    appQueryCache.clear();
    invalidateBarcodeStudioCache();
    bindUserLanguageScope(null);
    if (isSupabaseConfigured) {
      try {
        await supabase.auth.signOut();
      } catch {
        try {
          await supabase.auth.signOut({ scope: 'local' });
        } catch {}
      }
    }
    setSession(null);
    setUser(null);
    setPlatformAdmin(null);
    setPlatformViewActive(false);
    setUserBusinesses([]);
    setActiveSubscription(null);
    setCreateNewBusinessModalOpen(false);
    setCurrentEmployee(null);
    setAuthenticatedRoleKey('super_admin');
    setCurrentUserRoleState('owner');
    setActiveBusinessId('');
    setActiveBranchIdState('');
    setBranches([]);
    setStaffBranchAccessIds([]);
    setStaffDefaultBranchId('');
    setProducts([]);
    setSales([]);
    setSaleReturns([]);
    setPurchases([]);
    setCustomers([]);
    setSuppliers([]);
    setExpenses([]);
    setCustomerTransactions([]);
    setSupplierTransactions([]);
    setAccountTransactions([]);
    setStockMovements([]);
    setStockTransfers([]);
    setIsBusinessConfigured(false);
    setAuthBlockedReason(null);
    setSessionExpiredNotice(null);
    setInitError(null);
    setDbError(null);
    setIsLoading(false);
  };

  const addAuditLog = (action: string, entityType: string, entityId: string, details: string) => {
    const newLog: AuditLog = {
      id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      date: new Date().toISOString(),
      userRole: currentUserRole,
      action,
      entityType,
      entityId,
      details,
      branchId: activeBranchId,
    };
    setAuditLogs(prev => [newLog, ...prev]);
    auditService.logAction(newLog, activeBusinessId, user?.id);
  };

  // Settings (Database-first)
  const updateSettings = async (newSettings: Partial<ShopSettings>): Promise<void> => {
    if (newSettings.language !== undefined) {
      setGlobalLanguage(newSettings.language);
      setSettings(prev => ({ ...prev, language: newSettings.language! }));
      const nonLangKeys = Object.keys(newSettings).filter(k => k !== 'language');
      if (nonLangKeys.length === 0) {
        return;
      }
    }

    if (!enforcePermission('application_settings', 'edit', 'Application Settings')) {
      throw new Error('Permission denied: You do not have permission to edit Application Settings.');
    }

    if (activeBusinessId && isSupabaseConfigured) {
      const payload: Record<string, any> = {
        updated_at: new Date().toISOString(),
      };
      if (newSettings.shopName !== undefined) payload.name = newSettings.shopName;
      if (newSettings.ownerName !== undefined) payload.owner_name = newSettings.ownerName;
      if (newSettings.tagline !== undefined) payload.tagline = newSettings.tagline;
      if (newSettings.address !== undefined) payload.address = newSettings.address;
      if (newSettings.mobile !== undefined) payload.phone = newSettings.mobile;
      if (newSettings.email !== undefined) payload.email = newSettings.email;
      if (newSettings.currency !== undefined) payload.currency = newSettings.currency;
      if (newSettings.financialYear !== undefined) payload.financial_year = newSettings.financialYear;
      if (newSettings.vatTaxRate !== undefined) payload.vat_tax_rate = newSettings.vatTaxRate;
      if (newSettings.vatRegistrationNo !== undefined) payload.vat_registration_no = newSettings.vatRegistrationNo;
      if (newSettings.invoiceFormat !== undefined) payload.invoice_format = newSettings.invoiceFormat;
      if (newSettings.businessType !== undefined) payload.business_type = newSettings.businessType;
      if (newSettings.language !== undefined) payload.language = newSettings.language;
      if (newSettings.logoUrl !== undefined) payload.logo_url = newSettings.logoUrl || null;

      const extendedPayload: Record<string, any> = { ...payload };
      if (newSettings.websiteUrl !== undefined) extendedPayload.website_url = newSettings.websiteUrl || null;
      if (newSettings.marketplaceUrl !== undefined) extendedPayload.marketplace_url = newSettings.marketplaceUrl || null;
      if (newSettings.socialMedia !== undefined) extendedPayload.social_media = newSettings.socialMedia || null;
      if (newSettings.clockFormat !== undefined) extendedPayload.clock_format = newSettings.clockFormat;

      if (Object.keys(extendedPayload).length > 1) {
        let { error } = await supabase.from('businesses').update(extendedPayload).eq('id', activeBusinessId);
        if (error && (String(error.code) === 'PGRST204' || String(error.code) === '42703' || String(error.message || '').toLowerCase().includes('column'))) {
          if (Object.keys(payload).length > 1) {
            const fallback = await supabase.from('businesses').update(payload).eq('id', activeBusinessId);
            error = fallback.error;
          } else {
            error = null;
          }
        }
        if (error) {
          throw raiseDbError(error, 'Failed to save shop settings to Supabase.');
        }
      }
    }

    if (newSettings.printerSettings) {
      savePrinterSettings(newSettings.printerSettings);
    }
    if (newSettings.logoUrl !== undefined) {
      saveShopLogo(newSettings.logoUrl, activeBusinessId || undefined);
    }

    setSettings(prev => {
      const merged = { ...prev, ...newSettings };
      try {
        if (activeBusinessId) {
          localStorage.setItem(`${STORAGE_KEY}_${activeBusinessId}_SETTINGS`, JSON.stringify(merged));
        }
        localStorage.setItem(`${STORAGE_KEY}_SETTINGS`, JSON.stringify(merged));
      } catch {}
      return merged;
    });

    addAuditLog('SETTINGS_UPDATED', 'settings', 'shop_settings', 'Business profile & shop settings updated');
    logUserActivity(
      'SETTINGS_UPDATED',
      'application_settings',
      'edit',
      'Updated business profile & store configuration',
      'settings',
      'shop_settings'
    );
  };

  // Business Setup (Do NOT toggle global isLoading so BusinessSetupWizard stays mounted on its active step)
  const completeBusinessSetup = async (setupData: BusinessSetupData) => {
    setDbError(null);
    try {
      let bizId = setupData.createNew ? '' : activeBusinessId;
      let mainBranchId = '';
      const now = new Date().toISOString();

      if (isSupabaseConfigured) {
        if (!user) {
          throw new Error('Your session has expired. Please sign in again before completing setup.');
        }

        // 0. Try atomic transactional setup RPC first (eliminates partial setup & client-side RLS races)
        let usedAtomicRpc = false;
        let savedBranch: any = null;
        const createdAccounts: Account[] = [];

        const rpcPayloadAccounts = (setupData.initialAccounts || [])
          .filter(a => a.name.trim().length > 0)
          .map(a => ({
            name: a.name.trim(),
            accountType: a.accountType,
            accountNumber: a.accountNumber || null,
            openingBalance: Number(a.openingBalance) || 0,
          }));

        let { data: rpcSetupData, error: rpcSetupErr } = await supabase.rpc(
          'complete_first_time_business_setup',
          {
            p_business_id: sanitizeUuid(bizId),
            p_shop_name: setupData.shopName,
            p_owner_name: setupData.ownerName,
            p_business_type: setupData.businessType,
            p_phone: setupData.phone,
            p_email: setupData.email || user.email || null,
            p_address: setupData.address,
            p_branch_name: setupData.branchName,
            p_currency: setupData.currency,
            p_financial_year: setupData.financialYear,
            p_vat_tax_rate: setupData.vatTaxRate,
            p_vat_registration_no: setupData.vatRegistrationNo || null,
            p_initial_accounts: rpcPayloadAccounts,
            p_create_new: Boolean(setupData.createNew),
            p_plan_code: setupData.planCode || 'free_trial',
            p_billing_cycle: setupData.billingCycle || 'trial',
          }
        );

        // Graceful backward compatibility if legacy 13-arg RPC is still live in Supabase
        if (rpcSetupErr && (rpcSetupErr.code === '42883' || rpcSetupErr.code === 'PGRST202')) {
          const legacyRpc = await supabase.rpc('complete_first_time_business_setup', {
            p_business_id: sanitizeUuid(bizId),
            p_shop_name: setupData.shopName,
            p_owner_name: setupData.ownerName,
            p_business_type: setupData.businessType,
            p_phone: setupData.phone,
            p_email: setupData.email || user.email || null,
            p_address: setupData.address,
            p_branch_name: setupData.branchName,
            p_currency: setupData.currency,
            p_financial_year: setupData.financialYear,
            p_vat_tax_rate: setupData.vatTaxRate,
            p_vat_registration_no: setupData.vatRegistrationNo || null,
            p_initial_accounts: rpcPayloadAccounts,
          });
          rpcSetupData = legacyRpc.data;
          rpcSetupErr = legacyRpc.error;
        }

        if (!rpcSetupErr && rpcSetupData?.business?.id && rpcSetupData?.branch?.id) {
          usedAtomicRpc = true;
          bizId = rpcSetupData.business.id;
          savedBranch = rpcSetupData.branch;
          mainBranchId = savedBranch.id;
          const rpcAccounts = Array.isArray(rpcSetupData.accounts) ? rpcSetupData.accounts : [];
          for (const accRes of rpcAccounts) {
            createdAccounts.push({
              id: accRes.id,
              name: accRes.name,
              accountType: accRes.account_type,
              accountNumber: accRes.account_number || undefined,
              balance: Number(accRes.balance || 0),
            });
          }
        } else if (rpcSetupErr) {
          const rpcMsg = String(rpcSetupErr.message || '').toLowerCase();
          const rpcCode = String(rpcSetupErr.code || '');
          const isMissingRpc =
            rpcCode === '42883' ||
            rpcCode === 'PGRST202' ||
            (rpcMsg.includes('complete_first_time_business_setup') &&
              (rpcMsg.includes('does not exist') || rpcMsg.includes('could not find')));
          if (!isMissingRpc) {
            throw rpcSetupErr;
          }
        }

        if (!usedAtomicRpc) {
          // Direct fallback if 20261122 migration RPC hasn't been applied yet
          // 0. Check if user already has an existing membership to prevent duplicate business rows
          const { data: existingMemberships, error: existingMemErr } = await supabase
            .from('business_users')
            .select('business_id, branch_id, role, status')
            .eq('user_id', user.id)
            .order('created_at', { ascending: false });
          if (existingMemErr) throw existingMemErr;

          const blockedMem = (existingMemberships || []).find(
            (m: any) => m.status && m.status !== 'active'
          );
          const activeMem = (existingMemberships || []).find(
            (m: any) => !m.status || m.status === 'active'
          );

          if (!activeMem && blockedMem) {
            throw new Error(`Your account is currently ${blockedMem.status}. Please contact the Store Owner.`);
          }

          if (!bizId && activeMem?.business_id) {
            bizId = activeMem.business_id;
          }

          // 1. Upsert user profile (RLS allows id = auth.uid())
          const { error: profErr } = await supabase.from('user_profiles').upsert({
            id: user.id,
            email: user.email || '',
            full_name: setupData.ownerName,
            mobile: setupData.phone,
            updated_at: now,
          });
          if (profErr) throw profErr;

          // 2. Create or update business & link owner membership in RLS-safe order
          if (!bizId) {
            const newBizId = generateClientUuid();
            const { error: bErr } = await supabase
              .from('businesses')
              .insert({
                id: newBizId,
                name: setupData.shopName,
                owner_name: setupData.ownerName,
                tagline: '',
                business_type: setupData.businessType,
                phone: setupData.phone,
                email: setupData.email || user.email || null,
                address: setupData.address,
                currency: setupData.currency,
                financial_year: setupData.financialYear,
                vat_tax_rate: setupData.vatTaxRate,
                vat_registration_no: setupData.vatRegistrationNo || null,
                language: 'en',
                is_active: true,
              });
            if (bErr) throw bErr;
            bizId = newBizId;

            const { error: memErr } = await supabase.from('business_users').insert({
              business_id: bizId,
              user_id: user.id,
              role: 'owner',
              status: 'active',
            });
            if (memErr) throw memErr;
          } else {
            if (!activeMem || activeMem.business_id !== bizId) {
              const { error: memErr } = await supabase.from('business_users').insert({
                business_id: bizId,
                user_id: user.id,
                role: 'owner',
                status: 'active',
              });
              if (memErr) throw memErr;
            }

            const { error: uBizErr } = await supabase
              .from('businesses')
              .update({
                name: setupData.shopName,
                owner_name: setupData.ownerName,
                business_type: setupData.businessType,
                phone: setupData.phone,
                email: setupData.email || user.email || null,
                address: setupData.address,
                currency: setupData.currency,
                financial_year: setupData.financialYear,
                vat_tax_rate: setupData.vatTaxRate,
                vat_registration_no: setupData.vatRegistrationNo || null,
                is_active: true,
                updated_at: now,
              })
              .eq('id', bizId);
            if (uBizErr) throw uBizErr;
          }

          // 3. Create or reuse primary branch
          const { data: existingBranches, error: existingBrErr } = await supabase
            .from('branches')
            .select('*')
            .eq('business_id', bizId)
            .order('is_main', { ascending: false })
            .order('created_at', { ascending: true });
          if (existingBrErr) throw existingBrErr;

          if (existingBranches && existingBranches.length > 0) {
            const primaryBranch = existingBranches[0];
            mainBranchId = primaryBranch.id;
            const { error: updBrErr } = await supabase
              .from('branches')
              .update({
                name: setupData.branchName,
                location: setupData.address,
                mobile: setupData.phone,
                is_main: true,
                updated_at: now,
              })
              .eq('id', mainBranchId)
              .eq('business_id', bizId);
            if (updBrErr) throw updBrErr;
          } else {
            const { data: newBranch, error: brErr } = await supabase
              .from('branches')
              .insert({
                business_id: bizId,
                name: setupData.branchName,
                location: setupData.address,
                mobile: setupData.phone,
                is_main: true,
              })
              .select()
              .single();
            if (brErr) throw brErr;
            mainBranchId = newBranch.id;
          }

          // 4. Link main branch to owner membership
          const { error: branchLinkErr } = await supabase
            .from('business_users')
            .update({ branch_id: mainBranchId, updated_at: now })
            .eq('business_id', bizId)
            .eq('user_id', user.id);
          if (branchLinkErr) throw branchLinkErr;

          // 5. Verify business, owner membership, and main branch are persisted and readable
          const [
            { data: savedBusiness, error: verifyBizErr },
            { data: savedMembership, error: verifyMemErr },
            { data: verifiedBranch, error: verifyBrErr },
          ] = await Promise.all([
            supabase.from('businesses').select('id, name').eq('id', bizId).maybeSingle(),
            supabase
              .from('business_users')
              .select('business_id, user_id, branch_id, role, status')
              .eq('business_id', bizId)
              .eq('user_id', user.id)
              .maybeSingle(),
            supabase
              .from('branches')
              .select('id, name, location, mobile, is_main')
              .eq('id', mainBranchId)
              .maybeSingle(),
          ]);
          if (verifyBizErr) throw verifyBizErr;
          if (verifyMemErr) throw verifyMemErr;
          if (verifyBrErr) throw verifyBrErr;

          if (!savedBusiness?.id || !String(savedBusiness.name || '').trim()) {
            throw new Error(
              'Business setup was saved, but the business profile could not be verified. Please check your Supabase businesses table permissions.'
            );
          }
          if (!savedMembership?.business_id || savedMembership.status === 'inactive') {
            throw new Error(
              'Business profile was saved, but the owner membership is missing or inactive. Please check business_users permissions.'
            );
          }
          if (!verifiedBranch?.id) {
            throw new Error(
              'Business profile was saved, but the primary branch could not be verified. Please check branches permissions.'
            );
          }
          savedBranch = verifiedBranch;

          // 6. Insert initial accounts (avoid duplicating on retry)
          const existingAccounts = await financeService.fetchAccounts(bizId).catch(() => [] as Account[]);
          createdAccounts.push(...existingAccounts);
          if (setupData.initialAccounts && setupData.initialAccounts.length > 0) {
            for (const acc of setupData.initialAccounts) {
              const alreadyExists = existingAccounts.some(
                e =>
                  e.name.trim().toLowerCase() === acc.name.trim().toLowerCase() &&
                  e.accountType === acc.accountType
              );
              if (alreadyExists) continue;

              const { data: accRes, error: aErr } = await supabase
                .from('accounts')
                .insert({
                  business_id: bizId,
                  name: acc.name,
                  account_type: acc.accountType,
                  account_number: acc.accountNumber || null,
                  balance: acc.openingBalance || 0,
                  is_active: true,
                })
                .select()
                .single();
              if (aErr) throw aErr;
              if (accRes) {
                createdAccounts.push({
                  id: accRes.id,
                  name: accRes.name,
                  accountType: accRes.account_type,
                  accountNumber: accRes.account_number || undefined,
                  balance: Number(accRes.balance || 0),
                });
              }
            }
          }
        }

        // 7. Seed default system roles in RBAC table
        try {
          const seededRoles = await staffRbacService.fetchRolesAndPermissions(bizId);
          setRoles(seededRoles);
        } catch {}

        setActiveBusinessId(bizId);
        setActiveBranchId(mainBranchId);
        setBranches([
          {
            id: savedBranch.id,
            name: savedBranch.name,
            location: savedBranch.location || '',
            mobile: savedBranch.mobile || '',
            isMain: Boolean(savedBranch.is_main),
          },
        ]);
        setAccounts(createdAccounts);
      } else {
        // Local mode
        bizId = `biz-${Date.now()}`;
        mainBranchId = `branch-${Date.now()}`;

        const createdAccounts: Account[] = (setupData.initialAccounts || []).map((a, idx) => ({
          id: `acc-${Date.now()}-${idx}`,
          name: a.name,
          accountType: a.accountType,
          accountNumber: a.accountNumber,
          balance: a.openingBalance || 0,
        }));

        setActiveBusinessId(bizId);
        setActiveBranchId(mainBranchId);
        setBranches([
          {
            id: mainBranchId,
            name: setupData.branchName,
            location: setupData.address,
            mobile: setupData.phone,
            isMain: true,
          },
        ]);
        setAccounts(createdAccounts);
      }

      const updatedSettings: ShopSettings = {
        shopName: setupData.shopName,
        ownerName: setupData.ownerName,
        tagline: '',
        address: setupData.address,
        mobile: setupData.phone,
        email: setupData.email || '',
        logoUrl: getShopLogo(undefined, bizId),
        vatRegistrationNo: setupData.vatRegistrationNo || '',
        currency: setupData.currency,
        financialYear: setupData.financialYear,
        vatTaxRate: setupData.vatTaxRate,
        invoiceFormat: 'thermal',
        businessType: setupData.businessType,
        language: 'en',
        uiMode: 'advanced',
        isConfigured: true,
      };

      setSettings(updatedSettings);
      setCurrentEmployee(null);
      setCurrentUserRoleState('owner');
      setAuthenticatedRoleKey('super_admin');
      setInitError(null);
      setIsBusinessConfigured(true);
      setCreateNewBusinessModalOpen(false);
      setPlatformViewActive(false);

      if (isSupabaseConfigured && user && isValidUuid(bizId)) {
        try {
          localStorage.setItem(`AMAR_DOKAN_PRO_ACTIVE_BIZ_${user.id}`, bizId);
        } catch {}
        subscriptionService
          .fetchMyBusinessMemberships(user.id)
          .then(list => setUserBusinesses(list.filter(m => !m.membershipStatus || m.membershipStatus === 'active')))
          .catch(() => {});
        refreshSubscriptionForBusiness(bizId).catch(() => {});
      }

      localStorage.setItem(`${STORAGE_KEY}_IS_CONFIGURED`, 'true');
      localStorage.setItem(`${STORAGE_KEY}_CURRENT_BIZ_ID`, bizId);
      localStorage.setItem(`${STORAGE_KEY}_${bizId}_SETTINGS`, JSON.stringify(updatedSettings));
      localStorage.setItem(
        `${STORAGE_KEY}_${bizId}_BRANCHES`,
        JSON.stringify([
          {
            id: mainBranchId,
            name: setupData.branchName,
            location: setupData.address,
            mobile: setupData.phone,
            isMain: true,
          },
        ])
      );

      setStaffBranchAccessIds([]);
      setStaffDefaultBranchId('');
      setProducts([]);
      setCustomers([]);
      setSuppliers([]);
      setSales([]);
      setSaleReturns([]);
      setPurchases([]);
      setExpenses([]);
      setEmployees([]);
      setSellers([]);
      setCustomerTransactions([]);
      setSupplierTransactions([]);
      setAccountTransactions([]);
      setStockMovements([]);
      setStockAdjustments([]);
      setStockTransfers([]);
      setComboOffers([]);
      setAuditLogs([]);
      setActivityLogs([]);
      try {
        localStorage.removeItem(`AMAR_DOKAN_COMBO_OFFERS_V1_${bizId}`);
        localStorage.removeItem(`AMAR_DOKAN_COMBO_USAGE_V1_${bizId}`);
        localStorage.removeItem(`AMAR_DOKAN_COMBO_OFFERS_V1_default-business`);
        localStorage.removeItem(`AMAR_DOKAN_COMBO_USAGE_V1_default-business`);
      } catch {}

      const setupAuditLog: AuditLog = {
        id: `log-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
        date: new Date().toISOString(),
        userRole: 'owner',
        action: 'BUSINESS_SETUP_COMPLETED',
        entityType: 'business',
        entityId: bizId,
        details: `Business setup completed for ${setupData.shopName}`,
        branchId: mainBranchId,
      };
      setAuditLogs([setupAuditLog]);
      auditService.logAction(setupAuditLog, bizId, user?.id);
    } catch (err: any) {
      throw raiseDbError(err, 'Failed to complete business setup.');
    }
  };

  // Branches (Database-first)
  const addBranch = async (branchData: Omit<Branch, 'id'>): Promise<Branch> => {
    ensureCloudContext();
    const limitCheck = checkPlanLimit('branches');
    if (!limitCheck.allowed) {
      throw raiseDbError(new Error(limitCheck.message), limitCheck.message || 'Plan limit reached.');
    }
    let newBranch: Branch;
    if (activeBusinessId && isSupabaseConfigured) {
      newBranch = await branchService.insertBranch(branchData, activeBusinessId);
    } else {
      newBranch = { ...branchData, id: `branch-${Date.now()}` };
    }
    setBranches(prev => [...prev, newBranch]);
    if (!activeBranchId) setActiveBranchId(newBranch.id);
    addAuditLog('BRANCH_CREATED', 'branch', newBranch.id, `New branch added: ${newBranch.name}`);
    return newBranch;
  };

  const updateBranch = async (id: string, updates: Partial<Branch>): Promise<void> => {
    ensureCloudContext();
    if (activeBusinessId && isSupabaseConfigured) {
      await branchService.updateBranch(id, updates, activeBusinessId);
    }
    setBranches(prev => prev.map(b => (b.id === id ? { ...b, ...updates } : b)));
    addAuditLog('BRANCH_UPDATED', 'branch', id, `Branch updated: ID ${id}`);
  };

  const deleteBranch = async (id: string): Promise<{ success: boolean; message?: string }> => {
    if (!isAdmin) {
      return { success: false, message: 'Only an Administrator can delete branches.' };
    }
    if (branches.length <= 1) {
      return { success: false, message: 'Cannot delete the only branch. A business must have at least one branch.' };
    }
    const target = branches.find(b => b.id === id);
    if (target?.isMain) {
      return {
        success: false,
        message: 'Cannot delete the primary/main branch. Please set another branch as main first.',
      };
    }
    if (activeBusinessId && isSupabaseConfigured) {
      await branchService.deleteBranch(id, activeBusinessId);
    }
    setBranches(prev => prev.filter(b => b.id !== id));
    if (activeBranchId === id) {
      const nextBranch = branches.find(b => b.id !== id);
      if (nextBranch) setActiveBranchId(nextBranch.id);
    }
    addAuditLog('BRANCH_DELETED', 'branch', id, `Branch deleted: ${target?.name || id}`);
    return { success: true };
  };

  // Categories CRUD (Database-first)
  const addCategory = async (catData: { name: string; description?: string }): Promise<Category> => {
    const trimmed = catData.name.trim();
    if (!trimmed) {
      throw new Error('Category name cannot be empty.');
    }
    const existing = categories.find(c => c.name.toLowerCase() === trimmed.toLowerCase());
    if (existing) return existing;

    const slug = trimmed.toLowerCase().replace(/\s+/g, '-');
    let newCat: Category;

    if (isSupabaseConfigured) {
      ensureCloudContext();
      const { data, error } = await supabase
        .from('categories')
        .insert({
          business_id: activeBusinessId,
          name: trimmed,
          slug,
          description: catData.description || null,
        })
        .select()
        .single();
      if (error) throw raiseDbError(error, 'Failed to create category.');
      newCat = {
        id: data.id,
        name: data.name,
        slug: data.slug || undefined,
        description: data.description || undefined,
      };
    } else {
      newCat = {
        id: `cat-${Date.now()}-${Math.floor(Math.random() * 100)}`,
        name: trimmed,
        slug,
        description: catData.description,
      };
    }

    setCategories(prev => [...prev, newCat]);
    addAuditLog('CATEGORY_CREATED', 'category', newCat.id, `Category created: ${newCat.name}`);
    return newCat;
  };

  const deleteCategory = async (id: string): Promise<void> => {
    const target = categories.find(c => c.id === id);
    if (!target) return;
    if (isSupabaseConfigured) {
      ensureCloudContext();
      const { error } = await supabase
        .from('categories')
        .delete()
        .eq('id', id)
        .eq('business_id', activeBusinessId);
      if (error) throw raiseDbError(error, 'Failed to delete category.');
    }
    setCategories(prev => prev.filter(c => c.id !== id));
    addAuditLog('CATEGORY_DELETED', 'category', id, `Category deleted: ${target.name}`);
  };

  // Products CRUD (Database-first, returns DB product with real UUID)
  const addProduct = async (
    productData: Omit<Product, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<Product> => {
    const limitCheck = checkPlanLimit('products');
    if (!limitCheck.allowed) {
      throw raiseDbError(new Error(limitCheck.message), limitCheck.message || 'Product plan limit reached.');
    }
    const now = new Date().toISOString();
    const cleanName = (productData.name || '').trim();
    let code = (productData.code || '').trim() || `PRD-${Date.now().toString().slice(-4)}`;
    if (products.some(p => (p.code || '').toLowerCase() === code.toLowerCase())) {
      code = `${code}-${Math.floor(100 + Math.random() * 900)}`;
    }

    let barcode = productData.barcode?.trim() || `894${Math.floor(100000 + Math.random() * 900000)}`;
    if (products.some(p => (p.barcode || '').toLowerCase() === barcode.toLowerCase())) {
      barcode = `${barcode}${Math.floor(10 + Math.random() * 90)}`;
    }

    let cleanCategory = (productData.category || '').trim() || 'General';
    const existingCat = categories.find(c => c.name.toLowerCase() === cleanCategory.toLowerCase());
    if (existingCat) {
      cleanCategory = existingCat.name;
    } else {
      const createdCat = await addCategory({ name: cleanCategory });
      cleanCategory = createdCat.name;
    }

    const normalizedVariants =
      productData.hasVariants && Array.isArray(productData.variants)
        ? productData.variants.map((v, idx) => ({
            ...v,
            sku: (v.sku || '').trim() || `${code}-V${idx + 1}`,
            stock: Math.max(0, Number(v.stock) || 0),
          }))
        : undefined;

    const normalizedStock =
      productData.hasVariants && normalizedVariants
        ? normalizedVariants.reduce((sum, v) => sum + v.stock, 0)
        : Math.max(0, Number(productData.currentStock) || 0);

    const normalizedPayload: Omit<Product, 'id' | 'createdAt' | 'updatedAt'> = {
      ...productData,
      name: cleanName,
      code,
      barcode,
      category: cleanCategory,
      purchasePrice: Math.max(0, Number(productData.purchasePrice) || 0),
      salePrice: Math.max(0, Number(productData.salePrice) || 0),
      currentStock: normalizedStock,
      minStockAlert: Math.max(1, Number(productData.minStockAlert) || 5),
      variants: normalizedVariants,
      isActive: productData.isActive !== false,
    };

    let createdProduct: Product;
    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        createdProduct = await productService.insertProduct(normalizedPayload, activeBusinessId);
      } catch (err) {
        throw raiseDbError(err, 'Failed to save product to Supabase.');
      }
    } else {
      createdProduct = {
        ...normalizedPayload,
        id: `prod-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        createdAt: now,
        updatedAt: now,
      };
      if (createdProduct.currentStock > 0) {
        setStockMovements(prev => [
          {
            id: `sm-${Date.now()}-${createdProduct.id}`,
            productId: createdProduct.id,
            productName: createdProduct.name,
            date: now,
            type: 'adjustment',
            quantity: createdProduct.currentStock,
            previousStock: 0,
            newStock: createdProduct.currentStock,
            reference: createdProduct.code,
            branchId: activeBranchId || branches[0]?.id || 'branch-1',
            note: 'Opening stock on product creation',
          },
          ...prev,
        ]);
      }
    }

    setProducts(prev => [createdProduct, ...prev]);
    addAuditLog('PRODUCT_CREATED', 'product', createdProduct.id, `Product created: ${createdProduct.name} (${createdProduct.code})`);
    return createdProduct;
  };

  const updateProduct = async (id: string, productData: Partial<Product>): Promise<void> => {
    const nextPatch: Partial<Product> = { ...productData };
    if (nextPatch.name !== undefined) {
      nextPatch.name = nextPatch.name.trim();
    }
    if (nextPatch.code !== undefined) {
      nextPatch.code = nextPatch.code.trim();
    }
    if (nextPatch.barcode !== undefined) {
      nextPatch.barcode = nextPatch.barcode.trim();
    }
    if (nextPatch.category !== undefined) {
      const cleanCat = nextPatch.category.trim() || 'General';
      const existingCat = categories.find(c => c.name.toLowerCase() === cleanCat.toLowerCase());
      if (existingCat) {
        nextPatch.category = existingCat.name;
      } else {
        const createdCat = await addCategory({ name: cleanCat });
        nextPatch.category = createdCat.name;
      }
    }

    if (nextPatch.hasVariants === false) {
      nextPatch.variants = [];
    } else if (Array.isArray(nextPatch.variants)) {
      const normalizedVariants = nextPatch.variants.map((v, idx) => ({
        ...v,
        sku: (v.sku || '').trim() || `${nextPatch.code || 'PRD'}-V${idx + 1}`,
        stock: Math.max(0, Number(v.stock) || 0),
      }));
      nextPatch.variants = normalizedVariants;
      nextPatch.currentStock = normalizedVariants.reduce((sum, v) => sum + v.stock, 0);
    }

    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        const updatedProd = await productService.updateProduct(id, nextPatch, activeBusinessId);
        setProducts(prev => prev.map(p => (p.id === id ? updatedProd : p)));
      } catch (err) {
        throw raiseDbError(err, 'Failed to update product in Supabase.');
      }
    } else {
      setProducts(prev =>
        prev.map(p => (p.id === id ? { ...p, ...nextPatch, updatedAt: new Date().toISOString() } : p))
      );
    }
    addAuditLog('PRODUCT_UPDATED', 'product', id, `Product updated (ID: ${id})`);
  };

  const deleteProduct = async (id: string, permanent: boolean = false): Promise<void> => {
    if (!isAdmin && !hasPermission('product_management', 'delete')) {
      addAuditLog('UNAUTHORIZED_DELETE_ATTEMPT', 'product', id, `Unauthorized delete attempt by (${currentUserRole})`);
      throw new Error('Permission denied: You do not have permission to delete products.');
    }

    const prod = products.find(p => p.id === id);
    if (!prod) return;

    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        if (permanent) {
          await productService.permanentDeleteProduct(id, activeBusinessId);
        } else {
          await productService.softDeleteProduct(id, activeBusinessId);
        }
      } catch (err) {
        throw raiseDbError(err, 'Failed to delete product in Supabase.');
      }
    }

    if (permanent) {
      setProducts(prev => prev.filter(p => p.id !== id));
      addAuditLog('PRODUCT_DELETED', 'product', id, `Product permanently deleted: ${prod.name}`);
    } else {
      setProducts(prev =>
        prev.map(p => (p.id === id ? { ...p, isActive: false, updatedAt: new Date().toISOString() } : p))
      );
      addAuditLog('PRODUCT_DEACTIVATED', 'product', id, `Product archived: ${prod.name}`);
    }
  };

  // Apparel Photo Catalog: Color & Image Management (Supabase Cloud Storage + Local fallback)
  const readFileAsCompressedPreview = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read local image file.'));
      reader.readAsDataURL(file);
    });

  const addProductColor = async (
    productId: string,
    colorName: string,
    colorHex?: string
  ): Promise<ProductColor> => {
    const cleanName = colorName.trim();
    const norm = normalizeColorKey(cleanName);
    if (!cleanName || !norm) throw new Error('Color name is required.');

    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        const created = await catalogImageService.ensureProductColor({
          businessId: activeBusinessId,
          productId,
          colorName: cleanName,
          colorHex,
        });
        await reloadProducts();
        addAuditLog('PRODUCT_COLOR_ADDED', 'product', productId, `Color added: ${cleanName}`);
        return created;
      } catch (err) {
        throw raiseDbError(err, 'Failed to save product color.');
      }
    }

    const newColor: ProductColor = {
      id: `color-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      productId,
      colorName: cleanName,
      normalizedName: norm,
      colorHex: inferColorHex(cleanName, colorHex),
      sortOrder: 0,
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    setProducts(prev =>
      prev.map(p => {
        if (p.id !== productId) return p;
        const existing = p.productColors || [];
        const dup = existing.find(c => normalizeColorKey(c.normalizedName || c.colorName) === norm);
        if (dup) return p;
        newColor.sortOrder = existing.length;
        return {
          ...p,
          productColors: [...existing, newColor],
          variants: p.variants?.map(v =>
            normalizeColorKey(v.color) === norm ? { ...v, colorId: newColor.id, colorHex: newColor.colorHex } : v
          ),
        };
      })
    );
    return newColor;
  };

  const updateProductColor = async (
    productId: string,
    colorId: string,
    colorName: string,
    colorHex?: string
  ): Promise<ProductColor> => {
    const cleanName = colorName.trim();
    const norm = normalizeColorKey(cleanName);
    if (!cleanName || !norm) throw new Error('Color name is required.');

    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        const updated = await catalogImageService.updateProductColor({
          businessId: activeBusinessId,
          productId,
          colorId,
          colorName: cleanName,
          colorHex,
        });
        await reloadProducts();
        addAuditLog('PRODUCT_COLOR_UPDATED', 'product', productId, `Color updated to ${cleanName}`);
        return updated;
      } catch (err) {
        throw raiseDbError(err, 'Failed to update product color.');
      }
    }

    const hex = inferColorHex(cleanName, colorHex);
    let resultColor: ProductColor = {
      id: colorId,
      productId,
      colorName: cleanName,
      normalizedName: norm,
      colorHex: hex,
      sortOrder: 0,
      isActive: true,
    };
    setProducts(prev =>
      prev.map(p => {
        if (p.id !== productId) return p;
        const nextColors = (p.productColors || []).map(c => {
          if (c.id !== colorId) return c;
          resultColor = { ...c, colorName: cleanName, normalizedName: norm, colorHex: hex };
          return resultColor;
        });
        return {
          ...p,
          productColors: nextColors,
          variants: p.variants?.map(v =>
            v.colorId === colorId ? { ...v, color: cleanName, colorHex: hex } : v
          ),
        };
      })
    );
    return resultColor;
  };

  const deleteProductColor = async (productId: string, colorId: string): Promise<void> => {
    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        await catalogImageService.deleteProductColor({
          businessId: activeBusinessId,
          productId,
          colorId,
        });
        await reloadProducts();
        addAuditLog('PRODUCT_COLOR_DELETED', 'product', productId, `Deleted color ID ${colorId}`);
        return;
      } catch (err) {
        throw raiseDbError(err, 'Failed to delete product color.');
      }
    }

    setProducts(prev =>
      prev.map(p => {
        if (p.id !== productId) return p;
        const nextColors = (p.productColors || []).filter(c => c.id !== colorId);
        const nextImages = (p.productImages || []).filter(i => i.colorId !== colorId);
        const primary = sortColorImages(nextImages)[0]?.imageUrl;
        return {
          ...p,
          productColors: nextColors,
          productImages: nextImages,
          image: primary,
          primaryImageUrl: primary,
          images: nextImages.map(i => i.imageUrl),
        };
      })
    );
  };

  const uploadProductColorImage = async (params: {
    productId: string;
    colorId: string;
    file: File;
    makePrimary?: boolean;
    onProgress?: (pct: number) => void;
  }): Promise<ProductColorImage> => {
    const validation = validateImageFile(params.file);
    if (!validation.valid) {
      throw new Error(validation.error || 'Invalid image file.');
    }

    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        const uploaded = await catalogImageService.uploadColorImage({
          businessId: activeBusinessId,
          ...params,
        });
        await reloadProducts();
        addAuditLog(
          'PRODUCT_IMAGE_UPLOADED',
          'product',
          params.productId,
          `Uploaded color image (${params.file.name})`
        );
        return uploaded;
      } catch (err) {
        throw raiseDbError(err, 'Failed to upload product color image.');
      }
    }

    params.onProgress?.(35);
    const dataUrl = await readFileAsCompressedPreview(params.file);
    params.onProgress?.(100);
    const newImg: ProductColorImage = {
      id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      productId: params.productId,
      colorId: params.colorId,
      imageUrl: dataUrl,
      storagePath: `local/${params.productId}/${params.colorId}/${params.file.name}`,
      fileName: params.file.name,
      fileSize: params.file.size,
      mimeType: validation.mimeType,
      isPrimary: Boolean(params.makePrimary),
      sortOrder: 0,
      createdAt: new Date().toISOString(),
    };
    setProducts(prev =>
      prev.map(p => {
        if (p.id !== params.productId) return p;
        const existing = p.productImages || [];
        const colorImgs = existing.filter(i => i.colorId === params.colorId);
        const isFirst = colorImgs.length === 0 || Boolean(params.makePrimary);
        newImg.isPrimary = isFirst;
        newImg.sortOrder = colorImgs.length;
        const updatedList = sortColorImages([
          ...existing.map(i => (isFirst && i.colorId === params.colorId ? { ...i, isPrimary: false } : i)),
          newImg,
        ]);
        const primary = updatedList.find(i => i.isPrimary)?.imageUrl || updatedList[0]?.imageUrl;
        return {
          ...p,
          productImages: updatedList,
          image: p.image || primary,
          primaryImageUrl: p.primaryImageUrl || primary,
          images: updatedList.map(i => i.imageUrl),
        };
      })
    );
    return newImg;
  };

  const replaceProductColorImage = async (params: {
    productId: string;
    image: ProductColorImage;
    file: File;
    onProgress?: (pct: number) => void;
  }): Promise<ProductColorImage> => {
    const validation = validateImageFile(params.file);
    if (!validation.valid) {
      throw new Error(validation.error || 'Invalid image file.');
    }

    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        const updated = await catalogImageService.replaceColorImage({
          businessId: activeBusinessId,
          ...params,
        });
        await reloadProducts();
        addAuditLog(
          'PRODUCT_IMAGE_REPLACED',
          'product',
          params.productId,
          `Replaced product color image (${params.file.name})`
        );
        return updated;
      } catch (err) {
        throw raiseDbError(err, 'Failed to replace product image.');
      }
    }

    params.onProgress?.(40);
    const dataUrl = await readFileAsCompressedPreview(params.file);
    params.onProgress?.(100);
    const updatedImg: ProductColorImage = {
      ...params.image,
      imageUrl: dataUrl,
      fileName: params.file.name,
      fileSize: params.file.size,
      mimeType: validation.mimeType,
      updatedAt: new Date().toISOString(),
    };
    setProducts(prev =>
      prev.map(p => {
        if (p.id !== params.productId) return p;
        const updatedList = sortColorImages(
          (p.productImages || []).map(i => (i.id === params.image.id ? updatedImg : i))
        );
        const primary = updatedList.find(i => i.isPrimary)?.imageUrl || updatedList[0]?.imageUrl;
        return {
          ...p,
          productImages: updatedList,
          image: p.image === params.image.imageUrl ? dataUrl : primary,
          primaryImageUrl: primary,
          images: updatedList.map(i => i.imageUrl),
        };
      })
    );
    return updatedImg;
  };

  const setPrimaryProductColorImage = async (params: {
    productId: string;
    colorId: string;
    imageId: string;
  }): Promise<void> => {
    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        await catalogImageService.setPrimaryColorImage({
          businessId: activeBusinessId,
          ...params,
        });
        await reloadProducts();
        return;
      } catch (err) {
        throw raiseDbError(err, 'Failed to set primary color image.');
      }
    }

    setProducts(prev =>
      prev.map(p => {
        if (p.id !== params.productId) return p;
        const updatedList = sortColorImages(
          (p.productImages || []).map(i =>
            i.colorId === params.colorId ? { ...i, isPrimary: i.id === params.imageId } : i
          )
        );
        return {
          ...p,
          productImages: updatedList,
          images: updatedList.map(i => i.imageUrl),
        };
      })
    );
  };

  const reorderProductColorImages = async (params: {
    productId: string;
    colorId: string;
    orderedImageIds: string[];
  }): Promise<void> => {
    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        await catalogImageService.reorderColorImages({
          businessId: activeBusinessId,
          ...params,
        });
        await reloadProducts();
        return;
      } catch (err) {
        throw raiseDbError(err, 'Failed to reorder color images.');
      }
    }

    const orderMap = new Map(params.orderedImageIds.map((id, idx) => [id, idx]));
    setProducts(prev =>
      prev.map(p => {
        if (p.id !== params.productId) return p;
        const updatedList = sortColorImages(
          (p.productImages || []).map(i =>
            i.colorId === params.colorId && orderMap.has(i.id)
              ? { ...i, sortOrder: orderMap.get(i.id)! }
              : i
          )
        );
        return {
          ...p,
          productImages: updatedList,
          images: updatedList.map(i => i.imageUrl),
        };
      })
    );
  };

  const reassignProductImageColor = async (params: {
    productId: string;
    imageId: string;
    targetColorId: string;
  }): Promise<void> => {
    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        await catalogImageService.reassignImageColor({
          businessId: activeBusinessId,
          ...params,
        });
        await reloadProducts();
        return;
      } catch (err) {
        throw raiseDbError(err, 'Failed to move image to target color.');
      }
    }

    setProducts(prev =>
      prev.map(p => {
        if (p.id !== params.productId) return p;
        const targetImgs = (p.productImages || []).filter(i => i.colorId === params.targetColorId);
        const hasPrimary = targetImgs.some(i => i.isPrimary);
        const updatedList = sortColorImages(
          (p.productImages || []).map(i =>
            i.id === params.imageId
              ? { ...i, colorId: params.targetColorId, isPrimary: !hasPrimary, sortOrder: targetImgs.length }
              : i
          )
        );
        return {
          ...p,
          productImages: updatedList,
          images: updatedList.map(i => i.imageUrl),
        };
      })
    );
  };

  const deleteProductColorImage = async (params: {
    productId: string;
    image: ProductColorImage;
  }): Promise<void> => {
    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        await catalogImageService.deleteColorImage({
          businessId: activeBusinessId,
          ...params,
        });
        await reloadProducts();
        addAuditLog(
          'PRODUCT_IMAGE_DELETED',
          'product',
          params.productId,
          `Deleted product image (${params.image.fileName || params.image.id})`
        );
        return;
      } catch (err) {
        throw raiseDbError(err, 'Failed to delete product image.');
      }
    }

    setProducts(prev =>
      prev.map(p => {
        if (p.id !== params.productId) return p;
        let remaining = (p.productImages || []).filter(i => i.id !== params.image.id);
        if (params.image.isPrimary) {
          const nextInColor = remaining.find(i => i.colorId === params.image.colorId);
          if (nextInColor) {
            remaining = remaining.map(i => (i.id === nextInColor.id ? { ...i, isPrimary: true } : i));
          }
        }
        const sorted = sortColorImages(remaining);
        const primary = sorted[0]?.imageUrl;
        return {
          ...p,
          productImages: sorted,
          image: primary,
          primaryImageUrl: primary,
          images: sorted.map(i => i.imageUrl),
        };
      })
    );
  };

  // Helper: Account ID lookup
  const getAccountIdForMethod = (method: PaymentMethod): string => {
    const found = accounts.find(a => {
      if (method === 'cash') return a.accountType === 'cash';
      if (method === 'bkash' || method === 'nagad' || method === 'rocket') return a.accountType === 'mobile_bank';
      if (method === 'bank' || method === 'card') return a.accountType === 'bank';
      return false;
    });
    return found ? found.id : accounts[0]?.id || '';
  };

  // Sales & POS (Database-first atomic RPC execution + clientTxId idempotency + aggregate stock validation)
  const recordSale = async (
    saleData: Omit<Sale, 'id' | 'invoiceNumber' | 'date' | 'status'>
  ): Promise<Sale> => {
    const clientTxId = saleData.clientTxId?.trim();
    if (clientTxId) {
      const existingCompleted =
        processedClientTxIdsRef.current.get(clientTxId) ||
        sales.find(s => s.clientTxId === clientTxId);
      if (existingCompleted) {
        return existingCompleted;
      }
      if (inFlightClientTxIdsRef.current.has(clientTxId)) {
        throw new Error('This checkout transaction is already being processed.');
      }
      inFlightClientTxIdsRef.current.add(clientTxId);
    }

    try {
      // Pre-validate aggregate stock across all regular + combo items for exact branch
      const stockCheck = comboOfferService.validateAggregateCartStock(
        saleData.items.map(it => ({
          productId: it.productId,
          variantId: it.variantId,
          productName: it.productName,
          variantDetails: it.variantDetails,
          quantity: it.quantity,
        })),
        products,
        saleData.branchId || activeBranchId
      );
      if (!stockCheck.valid) {
        throw new Error(stockCheck.errors[0] || 'Insufficient inventory stock for one or more items.');
      }

      const now = new Date().toISOString();
      const invoiceNumber = generateInvoiceNumber('INV');
      const status: Sale['status'] =
        saleData.due <= 0 ? 'paid' : saleData.paid > 0 ? 'partial' : 'due';

      const resolvedContextEmployee =
        (currentEmployee &&
        (!currentEmployee.userId || !user?.id || currentEmployee.userId === user.id) &&
        (employees.length === 0 || employees.some(e => e.id === currentEmployee.id))
          ? currentEmployee
          : undefined) ||
        (user?.id ? employees.find(e => e.userId === user.id) : undefined);

      const explicitValidEmployee =
        saleData.employeeId &&
        (employees.some(e => e.id === saleData.employeeId) ||
          (resolvedContextEmployee?.id === saleData.employeeId && saleData.employeeId !== user?.id))
          ? employees.find(e => e.id === saleData.employeeId) || resolvedContextEmployee
          : undefined;

      const finalEmployee = explicitValidEmployee || resolvedContextEmployee;

      const currentSellerName =
        saleData.employeeName ||
        saleData.sellerName ||
        finalEmployee?.name ||
        user?.user_metadata?.full_name ||
        user?.email?.split('@')[0] ||
        (isAdmin ? 'Admin' : 'Staff');
      const currentSellerId = saleData.sellerId || user?.id;
      const currentEmployeeId = isSupabaseConfigured
        ? finalEmployee?.id
        : saleData.employeeId || finalEmployee?.id || user?.id;
      const currentEmployeeCode = saleData.employeeCode || finalEmployee?.employeeCode;

      const concreteBranchId = resolveConcreteBranchId(
        saleData.branchId || activeBranchId,
        authorizedBranches.length > 0 ? authorizedBranches : branches
      );

      const draftSale: Sale = {
        ...saleData,
        branchId: concreteBranchId || branches[0]?.id || 'main',
        id: `sale-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        invoiceNumber,
        date: now,
        status,
        employeeId: currentEmployeeId,
        employeeCode: currentEmployeeCode,
        employeeName: currentSellerName,
        sellerId: currentSellerId,
        sellerName: currentSellerName,
        servedBy: saleData.servedBy || currentSellerName,
      };

      const isDeviceOffline =
        !isOnline || (typeof navigator !== 'undefined' && navigator.onLine === false);

      const enqueueAndApplyLocalOfflineSale = async (baseSale: Sale): Promise<Sale> => {
        if (settings.offlineSalesEnabled === false) {
          throw new Error('Offline POS sales are disabled by Administrator in Settings.');
        }
        const offTxId = baseSale.offlineTxId || baseSale.clientTxId || generateOfflineTxId();
        const offInvoice = generateOfflineInvoiceNumber(new Date(baseSale.date || now));
        const offSale: Sale = {
          ...baseSale,
          id: offTxId,
          invoiceNumber: offInvoice,
          clientTxId: offTxId,
          offlineTxId: offTxId,
          isOfflineSale: true,
        };

        const queued = await offlineSyncDb.enqueueSale({
          businessId: activeBusinessId || 'default-business',
          branchId: offSale.branchId || activeBranchId,
          sale: offSale,
          createdBy: currentSellerName,
          createdById: currentEmployeeId || currentSellerId,
        });

        setOfflineQueue(await offlineSyncDb.listByBusiness(activeBusinessId || 'default-business'));
        setProducts(prev =>
          prev.map(prod => {
            const matchedItems = offSale.items.filter(it => it.productId === prod.id);
            if (matchedItems.length === 0) return prod;
            const soldQty = matchedItems.reduce((s, it) => s + it.quantity, 0);
            const nextStock = Math.max(0, prod.currentStock - soldQty);
            let nextVariants = prod.variants;
            if (prod.hasVariants && prod.variants) {
              nextVariants = prod.variants.map(v => {
                const varSoldQty = matchedItems
                  .filter(it => it.variantId === v.id)
                  .reduce((s, it) => s + it.quantity, 0);
                return varSoldQty > 0 ? { ...v, stock: Math.max(0, v.stock - varSoldQty) } : v;
              });
            }
            return { ...prod, currentStock: nextStock, variants: nextVariants, updatedAt: now };
          })
        );
        setSales(prev => [queued.sale, ...prev]);

        if (clientTxId) {
          processedClientTxIdsRef.current.set(clientTxId, queued.sale);
        }
        pushSyncBanner('info', 'Your sale is saved locally and waiting for synchronization.');
        return queued.sale;
      };

      if (isSupabaseConfigured) {
        ensureCloudContext();
        if (isDeviceOffline) {
          return await enqueueAndApplyLocalOfflineSale(draftSale);
        }
        try {
          const result = await salesService.completeSale(draftSale, activeBusinessId);
          const persistedSaleId = result.saleId || draftSale.id;
          const persistedInvoice = result.invoiceNumber || invoiceNumber;

          if (!result.idempotentHit && draftSale.appliedOffers && draftSale.appliedOffers.length > 0) {
            for (const appOffer of draftSale.appliedOffers) {
              const pkg = draftSale.comboPackages?.find(
                p => p.offerId === appOffer.offerId && (!appOffer.comboInstanceId || p.instanceId === appOffer.comboInstanceId)
              );
              const comboItems = draftSale.items.filter(
                it =>
                  it.comboOfferId === appOffer.offerId &&
                  (!appOffer.comboInstanceId || it.comboInstanceId === appOffer.comboInstanceId)
              );
              const pkgRevenue =
                pkg?.lineTotal ??
                (comboItems.length > 0
                  ? comboItems.reduce((s, it) => s + it.total, 0)
                  : draftSale.total);
              const pkgCogs =
                comboItems.length > 0
                  ? comboItems.reduce((s, it) => s + (it.purchasePrice || 0) * it.quantity, 0)
                  : draftSale.items.reduce((sum, it) => sum + (it.purchasePrice || 0) * it.quantity, 0);

              await comboOfferService
                .recordOfferUsage(
                  appOffer.offerId,
                  persistedSaleId,
                  persistedInvoice,
                  appOffer.discountAmount,
                  pkgRevenue,
                  pkgCogs,
                  activeBusinessId,
                  draftSale.branchId,
                  draftSale.customerId,
                  draftSale.customerName,
                  {
                    comboQuantity: appOffer.comboQuantity || pkg?.quantity || 1,
                    comboInstanceId: appOffer.comboInstanceId || pkg?.instanceId,
                    sellerId: currentSellerId,
                    clientTxId,
                    offerName: appOffer.offerName,
                    components: pkg?.components.map(c => ({
                      productId: c.productId,
                      productName: c.productName,
                      variantId: c.variantId,
                      variantDetails: c.variantDetails,
                      sku: c.sku,
                      qtyPerCombo: c.qtyPerCombo,
                      totalQtyDeducted: c.totalQty,
                      allocatedUnitPrice: c.allocatedUnitPrice,
                      allocatedTotal: c.allocatedTotal,
                    })),
                  }
                )
                .catch(err => console.warn('Offer usage tracking notice:', err));
            }
            const [updatedOffers, updatedUsageLogs] = await Promise.all([
              comboOfferService.fetchOffers(activeBusinessId).catch(() => comboOffers),
              comboOfferService.fetchUsageLogs(activeBusinessId).catch(() => comboUsageLogs),
            ]);
            setComboOffers(updatedOffers);
            setComboUsageLogs(updatedUsageLogs);
          }

          await refreshAfterSale(activeBusinessId);
          const canonicalSale: Sale = {
            ...draftSale,
            id: persistedSaleId,
            invoiceNumber: persistedInvoice,
          };

          if (clientTxId) {
            processedClientTxIdsRef.current.set(clientTxId, canonicalSale);
          }

          if (!result.idempotentHit) {
            setSellers(prevSellers =>
              prevSellers.map(s =>
                s.id === currentSellerId || s.fullName === currentSellerName || s.username === currentSellerName
                  ? {
                      ...s,
                      totalSalesCount: (s.totalSalesCount || 0) + 1,
                      totalSalesAmount: (s.totalSalesAmount || 0) + canonicalSale.total,
                    }
                  : s
              )
            );

            addAuditLog(
              'SALE_CREATED',
              'sale',
              canonicalSale.id,
              `Sale completed: ${persistedInvoice}, Total: ৳${canonicalSale.total} by ${currentSellerName}`
            );
            logUserActivity(
              'SALE_CREATED',
              'pos_new_sale',
              'create',
              `Created invoice ${persistedInvoice} · Amount ৳${canonicalSale.total} · Discount ৳${canonicalSale.discount} · ${canonicalSale.paymentMethod.toUpperCase()}`,
              'sale',
              persistedInvoice
            );
          }

          return canonicalSale;
        } catch (err: any) {
          const msg = String(err?.message || '').toLowerCase();
          const isNetErr =
            (typeof navigator !== 'undefined' && navigator.onLine === false) ||
            msg.includes('failed to fetch') ||
            msg.includes('networkerror') ||
            msg.includes('network request failed') ||
            msg.includes('fetch failed') ||
            msg.includes('timed out');

          if (isNetErr && settings.offlineSalesEnabled !== false) {
            return await enqueueAndApplyLocalOfflineSale(draftSale);
          }
          throw raiseDbError(err, 'Failed to record sale transaction.');
        }
      }

      // Local mode: still record below-floor approvals for reports if present
      if (draftSale.belowFloorApprovals && draftSale.belowFloorApprovals.length > 0) {
        const localApprovals: BelowFloorApprovalRecord[] = draftSale.belowFloorApprovals.map((app, i) => ({
          id: `bfa-${Date.now()}-${i}`,
          businessId: activeBusinessId || 'default-business',
          branchId: draftSale.branchId,
          saleId: draftSale.id,
          invoiceNumber: draftSale.invoiceNumber,
          clientTxId: draftSale.clientTxId,
          productId: app.productId,
          variantId: app.variantId,
          productName: app.productName,
          originalMinSafePrice: app.originalMinSafePrice,
          actualSellingPrice: app.actualSellingPrice,
          quantity: app.quantity,
          discountAmount: app.discountAmount,
          reasonForApproval: app.reasonForApproval,
          approvedByName: draftSale.discountAuthorizedBy || 'Admin',
          approvedByRole: 'super_admin',
          approvedAt: now,
          requestedByName: currentSellerName,
          createdAt: now,
        }));
        appendLocalBelowFloorApprovals(activeBusinessId || 'default', localApprovals);
        setBelowFloorApprovals(prev => [...localApprovals, ...prev]);
      }

    // Local offline fallback mode (when Supabase is not configured)
    const saleStockMoves: StockMovement[] = [];
    setProducts(prev =>
      prev.map(prod => {
        const matchedItems = draftSale.items.filter(it => it.productId === prod.id);
        if (matchedItems.length === 0) return prod;
        const soldQty = matchedItems.reduce((s, it) => s + it.quantity, 0);
        const nextStock = Math.max(0, prod.currentStock - soldQty);
        saleStockMoves.push({
          id: `sm-${Date.now()}-${prod.id}`,
          productId: prod.id,
          productName: prod.name,
          date: now,
          type: 'sale_out',
          quantity: -soldQty,
          previousStock: prod.currentStock,
          newStock: nextStock,
          reference: invoiceNumber,
          branchId: draftSale.branchId,
          note: `POS sale ${invoiceNumber}`,
        });
        let nextVariants = prod.variants;
        if (prod.hasVariants && prod.variants) {
          nextVariants = prod.variants.map(v => {
            const varSoldQty = matchedItems
              .filter(it => it.variantId === v.id)
              .reduce((s, it) => s + it.quantity, 0);
            return varSoldQty > 0 ? { ...v, stock: Math.max(0, v.stock - varSoldQty) } : v;
          });
        }
        return { ...prod, currentStock: nextStock, variants: nextVariants, updatedAt: now };
      })
    );
    if (saleStockMoves.length > 0) {
      setStockMovements(prev => [...saleStockMoves, ...prev]);
    }
    if (draftSale.customerId) {
      const custTarget = customers.find(c => c.id === draftSale.customerId);
      setCustomers(prev =>
        prev.map(c =>
          c.id === draftSale.customerId
            ? {
                ...c,
                totalPurchase: c.totalPurchase + draftSale.total,
                totalPaid: c.totalPaid + draftSale.paid,
                currentDue: c.currentDue + draftSale.due,
              }
            : c
        )
      );
      if (custTarget && draftSale.due > 0) {
        setCustomerTransactions(prev => [
          {
            id: `ctx-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            customerId: custTarget.id,
            customerName: custTarget.name,
            date: now,
            type: 'sale_due',
            amount: draftSale.due,
            balanceAfter: custTarget.currentDue + draftSale.due,
            paymentMethod: draftSale.paymentMethod,
            referenceId: invoiceNumber,
            note: `Invoice ${invoiceNumber} due balance`,
          },
          ...prev,
        ]);
      }
    }
    if (draftSale.paid > 0) {
      const paymentMap = new Map<string, { amount: number; method: PaymentMethod }>();
      if (draftSale.payments && draftSale.payments.length > 0) {
        draftSale.payments.forEach(pmt => {
          if (pmt.amount > 0) {
            const accId = pmt.accountId || getAccountIdForMethod(pmt.method);
            if (accId) {
              const cur = paymentMap.get(accId);
              paymentMap.set(accId, { amount: (cur?.amount || 0) + pmt.amount, method: pmt.method });
            }
          }
        });
      } else {
        const targetAccId = getAccountIdForMethod(draftSale.paymentMethod);
        if (targetAccId) {
          paymentMap.set(targetAccId, { amount: draftSale.paid, method: draftSale.paymentMethod });
        }
      }
      if (paymentMap.size > 0) {
        const newAccTxs: AccountTransaction[] = [];
        accounts.forEach(a => {
          const delta = paymentMap.get(a.id);
          if (!delta) return;
          newAccTxs.push({
            id: `atx-${Date.now()}-${a.id}`,
            accountId: a.id,
            accountName: a.name,
            date: now,
            type: 'sale_payment',
            amount: delta.amount,
            balanceAfter: a.balance + delta.amount,
            referenceId: invoiceNumber,
            note: `POS Sale ${invoiceNumber} (${delta.method})`,
          });
        });
        setAccounts(prev =>
          prev.map(a => {
            const delta = paymentMap.get(a.id);
            return delta ? { ...a, balance: a.balance + delta.amount } : a;
          })
        );
        if (newAccTxs.length > 0) {
          setAccountTransactions(prev => [...newAccTxs, ...prev]);
        }
      }
    }
      if (draftSale.appliedOffers && draftSale.appliedOffers.length > 0) {
        const offerBizId = activeBusinessId || 'default-business';
        const qtyAddedMap = new Map<string, number>();

        for (const appOffer of draftSale.appliedOffers) {
          const pkg = draftSale.comboPackages?.find(
            p => p.offerId === appOffer.offerId && (!appOffer.comboInstanceId || p.instanceId === appOffer.comboInstanceId)
          );
          const comboItems = draftSale.items.filter(
            it =>
              it.comboOfferId === appOffer.offerId &&
              (!appOffer.comboInstanceId || it.comboInstanceId === appOffer.comboInstanceId)
          );
          const pkgQty = appOffer.comboQuantity || pkg?.quantity || 1;
          qtyAddedMap.set(appOffer.offerId, (qtyAddedMap.get(appOffer.offerId) || 0) + pkgQty);

          const pkgRevenue =
            pkg?.lineTotal ??
            (comboItems.length > 0
              ? comboItems.reduce((s, it) => s + it.total, 0)
              : draftSale.total);
          const pkgCogs =
            comboItems.length > 0
              ? comboItems.reduce((s, it) => s + (it.purchasePrice || 0) * it.quantity, 0)
              : draftSale.items.reduce((sum, it) => sum + (it.purchasePrice || 0) * it.quantity, 0);

          await comboOfferService
            .recordOfferUsage(
              appOffer.offerId,
              draftSale.id,
              invoiceNumber,
              appOffer.discountAmount,
              pkgRevenue,
              pkgCogs,
              offerBizId,
              draftSale.branchId,
              draftSale.customerId,
              draftSale.customerName,
              {
                comboQuantity: pkgQty,
                comboInstanceId: appOffer.comboInstanceId || pkg?.instanceId,
                sellerId: currentSellerId,
                clientTxId,
                offerName: appOffer.offerName,
                components: pkg?.components.map(c => ({
                  productId: c.productId,
                  productName: c.productName,
                  variantId: c.variantId,
                  variantDetails: c.variantDetails,
                  sku: c.sku,
                  qtyPerCombo: c.qtyPerCombo,
                  totalQtyDeducted: c.totalQty,
                  allocatedUnitPrice: c.allocatedUnitPrice,
                  allocatedTotal: c.allocatedTotal,
                })),
              }
            )
            .catch(() => {});
        }
        const [updatedOffers, updatedLogs] = await Promise.all([
          comboOfferService.fetchOffers(offerBizId),
          comboOfferService.fetchUsageLogs(offerBizId),
        ]);
        if (updatedOffers.length > 0) {
          setComboOffers(updatedOffers);
        } else {
          setComboOffers(prev =>
            prev.map(o => {
              const inc = qtyAddedMap.get(o.id);
              if (!inc) return o;
              const nextCount = (o.usageCount || 0) + inc;
              const isExpired = o.maxUsageLimit && nextCount >= o.maxUsageLimit;
              return {
                ...o,
                usageCount: nextCount,
                status: isExpired ? ('expired' as const) : o.status,
                updatedAt: now,
              };
            })
          );
        }
        setComboUsageLogs(updatedLogs);
      }

      setSellers(prevSellers =>
        prevSellers.map(s =>
          s.id === currentSellerId || s.fullName === currentSellerName || s.username === currentSellerName
            ? {
                ...s,
                totalSalesCount: (s.totalSalesCount || 0) + 1,
                totalSalesAmount: (s.totalSalesAmount || 0) + draftSale.total,
              }
            : s
        )
      );

      if (clientTxId) {
        processedClientTxIdsRef.current.set(clientTxId, draftSale);
      }
      setSales(prev => [draftSale, ...prev]);
      addAuditLog(
        'SALE_CREATED',
        'sale',
        draftSale.id,
        `Sale completed: ${invoiceNumber}, Total: ৳${draftSale.total} by ${currentSellerName}`
      );
      logUserActivity(
        'SALE_CREATED',
        'pos_new_sale',
        'create',
        `Created invoice ${invoiceNumber} · Amount ৳${draftSale.total} · Discount ৳${draftSale.discount} · ${draftSale.paymentMethod.toUpperCase()}`,
        'sale',
        invoiceNumber
      );
      return draftSale;
    } finally {
      if (clientTxId) {
        inFlightClientTxIdsRef.current.delete(clientTxId);
      }
    }
  };

  // Quick Refund Sale
  const quickRefundSale = async (saleId: string, reason?: string): Promise<boolean> => {
    const sale = sales.find(s => s.id === saleId);
    if (!sale || sale.status === 'returned' || sale.status === 'voided') {
      return false;
    }

    const now = new Date().toISOString();
    const refundReason = reason || 'Full Customer Refund';

    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        await salesService.refundSale(saleId, { amount: sale.paid, reason: refundReason }, activeBusinessId);
        await Promise.all([
          refreshAfterSale(activeBusinessId),
          reloadComboOffers(),
        ]);
      } catch (err) {
        throw raiseDbError(err, 'Failed to process sale refund in Supabase.');
      }
    } else {
      const restockMoves: StockMovement[] = [];
      setProducts(prev =>
        prev.map(prod => {
          const matched = sale.items.filter(it => it.productId === prod.id);
          if (matched.length === 0) return prod;
          const restoreQty = matched.reduce((s, it) => s + it.quantity, 0);
          const nextStock = prod.currentStock + restoreQty;
          restockMoves.push({
            id: `sm-${Date.now()}-${prod.id}`,
            productId: prod.id,
            productName: prod.name,
            date: now,
            type: 'sale_return',
            quantity: restoreQty,
            previousStock: prod.currentStock,
            newStock: nextStock,
            reference: sale.invoiceNumber,
            branchId: sale.branchId,
            note: `Refund ${sale.invoiceNumber}: ${refundReason}`,
          });
          let nextVariants = prod.variants;
          if (prod.hasVariants && prod.variants) {
            nextVariants = prod.variants.map(v => {
              const varQty = matched
                .filter(it => it.variantId === v.id)
                .reduce((s, it) => s + it.quantity, 0);
              return varQty > 0 ? { ...v, stock: v.stock + varQty } : v;
            });
          }
          return { ...prod, currentStock: nextStock, variants: nextVariants, updatedAt: now };
        })
      );
      if (restockMoves.length > 0) {
        setStockMovements(prev => [...restockMoves, ...prev]);
      }
      await comboOfferService.reverseOfferUsageForSale(saleId, activeBusinessId || 'default-business');
      await reloadComboOffers();
      if (sale.customerId) {
        const custTarget = customers.find(c => c.id === sale.customerId);
        setCustomers(prev =>
          prev.map(c =>
            c.id === sale.customerId
              ? {
                  ...c,
                  totalPurchase: Math.max(0, c.totalPurchase - sale.total),
                  totalPaid: Math.max(0, c.totalPaid - sale.paid),
                  currentDue: Math.max(0, c.currentDue - sale.due),
                }
              : c
          )
        );
        if (custTarget && sale.due > 0) {
          setCustomerTransactions(prev => [
            {
              id: `ctx-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
              customerId: custTarget.id,
              customerName: custTarget.name,
              date: now,
              type: 'return_adjustment',
              amount: sale.due,
              balanceAfter: Math.max(0, custTarget.currentDue - sale.due),
              referenceId: sale.invoiceNumber,
              note: `Refund reversal (${sale.invoiceNumber})`,
            },
            ...prev,
          ]);
        }
      }
      if (sale.paid > 0) {
        const refundMap = new Map<string, number>();
        if (sale.payments && sale.payments.length > 0) {
          sale.payments.forEach(pmt => {
            if (pmt.amount > 0) {
              const accId = pmt.accountId || getAccountIdForMethod(pmt.method);
              if (accId) refundMap.set(accId, (refundMap.get(accId) || 0) + pmt.amount);
            }
          });
        } else {
          const accId = getAccountIdForMethod(sale.paymentMethod);
          if (accId) refundMap.set(accId, sale.paid);
        }
        const refundTxs: AccountTransaction[] = [];
        accounts.forEach(a => {
          const amt = refundMap.get(a.id);
          if (!amt) return;
          refundTxs.push({
            id: `atx-${Date.now()}-${a.id}`,
            accountId: a.id,
            accountName: a.name,
            date: now,
            type: 'refund',
            amount: -amt,
            balanceAfter: Math.max(0, a.balance - amt),
            referenceId: sale.invoiceNumber,
            note: `Sale refund ${sale.invoiceNumber}`,
          });
        });
        setAccounts(prev =>
          prev.map(a => {
            const amt = refundMap.get(a.id);
            return amt ? { ...a, balance: Math.max(0, a.balance - amt) } : a;
          })
        );
        if (refundTxs.length > 0) {
          setAccountTransactions(prev => [...refundTxs, ...prev]);
        }
      }
      setSales(prev =>
        prev.map(s =>
          s.id === saleId ? { ...s, status: 'returned', refundedAmount: sale.paid, refundReason, refundedAt: now } : s
        )
      );
      if (installmentAgreements.some(a => a.saleId === saleId && !a.isCancelled)) {
        const nextAgreements = installmentAgreements.map(a =>
          a.saleId === saleId ? { ...a, isCancelled: true, remainingDue: 0, overdueAmount: 0, updatedAt: now } : a
        );
        setInstallmentAgreements(nextAgreements);
        installmentService.saveLocalSnapshot(activeBusinessId || 'default', nextAgreements, installmentPayments);
      }
    }

    addAuditLog('SALE_REFUNDED', 'sale', sale.id, `Sale refunded: ${sale.invoiceNumber}`);
    return true;
  };

  const voidSale = async (saleId: string, reason?: string): Promise<boolean> => {
    const sale = sales.find(s => s.id === saleId);
    if (!sale || sale.status === 'returned' || sale.status === 'voided') {
      return false;
    }
    const voidReason = reason || 'Void Sale';

    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        await salesService.voidSale(saleId, voidReason, activeBusinessId);
        await Promise.all([
          refreshAfterSale(activeBusinessId),
          reloadComboOffers(),
        ]);
      } catch (err) {
        throw raiseDbError(err, 'Failed to void sale invoice in Supabase.');
      }
    } else {
      const now = new Date().toISOString();
      const restockMoves: StockMovement[] = [];
      setProducts(prev =>
        prev.map(prod => {
          const matched = sale.items.filter(it => it.productId === prod.id);
          if (matched.length === 0) return prod;
          const restoreQty = matched.reduce((s, it) => s + it.quantity, 0);
          const nextStock = prod.currentStock + restoreQty;
          restockMoves.push({
            id: `sm-${Date.now()}-${prod.id}`,
            productId: prod.id,
            productName: prod.name,
            date: now,
            type: 'sale_return',
            quantity: restoreQty,
            previousStock: prod.currentStock,
            newStock: nextStock,
            reference: sale.invoiceNumber,
            branchId: sale.branchId,
            note: `Voided ${sale.invoiceNumber}: ${voidReason}`,
          });
          let nextVariants = prod.variants;
          if (prod.hasVariants && prod.variants) {
            nextVariants = prod.variants.map(v => {
              const varQty = matched
                .filter(it => it.variantId === v.id)
                .reduce((s, it) => s + it.quantity, 0);
              return varQty > 0 ? { ...v, stock: v.stock + varQty } : v;
            });
          }
          return { ...prod, currentStock: nextStock, variants: nextVariants, updatedAt: now };
        })
      );
      if (restockMoves.length > 0) {
        setStockMovements(prev => [...restockMoves, ...prev]);
      }
      await comboOfferService.reverseOfferUsageForSale(saleId, activeBusinessId || 'default-business');
      await reloadComboOffers();
      if (sale.customerId) {
        const custTarget = customers.find(c => c.id === sale.customerId);
        setCustomers(prev =>
          prev.map(c =>
            c.id === sale.customerId
              ? {
                  ...c,
                  totalPurchase: Math.max(0, c.totalPurchase - sale.total),
                  totalPaid: Math.max(0, c.totalPaid - sale.paid),
                  currentDue: Math.max(0, c.currentDue - sale.due),
                }
              : c
          )
        );
        if (custTarget && sale.due > 0) {
          setCustomerTransactions(prev => [
            {
              id: `ctx-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
              customerId: custTarget.id,
              customerName: custTarget.name,
              date: now,
              type: 'return_adjustment',
              amount: sale.due,
              balanceAfter: Math.max(0, custTarget.currentDue - sale.due),
              referenceId: sale.invoiceNumber,
              note: `Voided invoice ${sale.invoiceNumber}`,
            },
            ...prev,
          ]);
        }
      }
      if (sale.paid > 0) {
        const refundMap = new Map<string, number>();
        if (sale.payments && sale.payments.length > 0) {
          sale.payments.forEach(pmt => {
            if (pmt.amount > 0) {
              const accId = pmt.accountId || getAccountIdForMethod(pmt.method);
              if (accId) refundMap.set(accId, (refundMap.get(accId) || 0) + pmt.amount);
            }
          });
        } else {
          const accId = getAccountIdForMethod(sale.paymentMethod);
          if (accId) refundMap.set(accId, sale.paid);
        }
        const refundTxs: AccountTransaction[] = [];
        accounts.forEach(a => {
          const amt = refundMap.get(a.id);
          if (!amt) return;
          refundTxs.push({
            id: `atx-${Date.now()}-${a.id}`,
            accountId: a.id,
            accountName: a.name,
            date: now,
            type: 'refund',
            amount: -amt,
            balanceAfter: Math.max(0, a.balance - amt),
            referenceId: sale.invoiceNumber,
            note: `Void invoice ${sale.invoiceNumber}`,
          });
        });
        setAccounts(prev =>
          prev.map(a => {
            const amt = refundMap.get(a.id);
            return amt ? { ...a, balance: Math.max(0, a.balance - amt) } : a;
          })
        );
        if (refundTxs.length > 0) {
          setAccountTransactions(prev => [...refundTxs, ...prev]);
        }
      }
      setSales(prev =>
        prev.map(s =>
          s.id === saleId ? { ...s, status: 'voided', refundedAmount: sale.paid, refundReason: voidReason, refundedAt: now } : s
        )
      );
      if (installmentAgreements.some(a => a.saleId === saleId && !a.isCancelled)) {
        const nextAgreements = installmentAgreements.map(a =>
          a.saleId === saleId ? { ...a, isCancelled: true, remainingDue: 0, overdueAmount: 0, updatedAt: now } : a
        );
        setInstallmentAgreements(nextAgreements);
        installmentService.saveLocalSnapshot(activeBusinessId || 'default', nextAgreements, installmentPayments);
      }
    }

    addAuditLog('SALE_VOIDED', 'sale', sale.id, `Sale voided: ${sale.invoiceNumber}`);
    return true;
  };

  const recordSaleReturn = async (
    saleId: string,
    returnItems: {
      productId: string;
      variantId?: string;
      quantity: number;
      unitPrice: number;
      reason: string;
      condition?: 'sellable' | 'damaged';
    }[],
    refundType: 'cash' | 'adjust_due',
    returnTxId?: string
  ): Promise<void> => {
    const sale = sales.find(s => s.id === saleId);
    if (!sale) return;

    const dedupKey = returnTxId?.trim();
    if (dedupKey) {
      if (processedReturnTxIdsRef.current.has(dedupKey)) {
        return;
      }
      processedReturnTxIdsRef.current.add(dedupKey);
    }

    const totalRefund = Math.round(returnItems.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0) * 100) / 100;
    const now = new Date().toISOString();

    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        const mappedItems = returnItems.map(it => {
          const saleItem = sale.items.find(
            si => si.productId === it.productId && (!it.variantId || si.variantId === it.variantId)
          );
          return {
            productId: it.productId,
            variantId: it.variantId,
            productName: saleItem?.productName || 'Item',
            quantity: it.quantity,
            unitPrice: it.unitPrice,
            totalRefund: Math.round(it.quantity * it.unitPrice * 100) / 100,
            reason: it.reason,
            condition: it.condition || 'sellable',
          };
        });
        await salesService.recordPartialReturn(saleId, mappedItems, refundType, activeBusinessId, dedupKey);
        await refreshAfterSale(activeBusinessId);
      } catch (err) {
        if (dedupKey) processedReturnTxIdsRef.current.delete(dedupKey);
        throw raiseDbError(err, 'Failed to record sale return in Supabase.');
      }
    } else {
      const restockMoves: StockMovement[] = [];
      setProducts(prev =>
        prev.map(prod => {
          const matched = returnItems.filter(it => it.productId === prod.id);
          if (matched.length === 0) return prod;
          const sellableMatched = matched.filter(it => it.condition !== 'damaged');
          const damagedQty = matched
            .filter(it => it.condition === 'damaged')
            .reduce((s, it) => s + it.quantity, 0);
          const retQty = sellableMatched.reduce((s, it) => s + it.quantity, 0);
          const nextStock = prod.currentStock + retQty;
          if (retQty > 0) {
            restockMoves.push({
              id: `sm-${Date.now()}-${prod.id}-sellable`,
              productId: prod.id,
              productName: prod.name,
              date: now,
              type: 'sale_return',
              quantity: retQty,
              previousStock: prod.currentStock,
              newStock: nextStock,
              reference: sale.invoiceNumber,
              branchId: sale.branchId,
              note: `Partial return (${sale.invoiceNumber})`,
            });
          }
          if (damagedQty > 0) {
            restockMoves.push({
              id: `sm-${Date.now()}-${prod.id}-damaged`,
              productId: prod.id,
              productName: prod.name,
              date: now,
              type: 'adjustment',
              quantity: 0,
              previousStock: nextStock,
              newStock: nextStock,
              reference: sale.invoiceNumber,
              branchId: sale.branchId,
              note: `Damaged return quarantined (${damagedQty} pcs) from ${sale.invoiceNumber}`,
            });
          }
          let nextVariants = prod.variants;
          if (prod.hasVariants && prod.variants && retQty > 0) {
            nextVariants = prod.variants.map(v => {
              const varRetQty = sellableMatched
                .filter(it => it.variantId === v.id)
                .reduce((s, it) => s + it.quantity, 0);
              return varRetQty > 0 ? { ...v, stock: v.stock + varRetQty } : v;
            });
          }
          return { ...prod, currentStock: nextStock, variants: nextVariants, updatedAt: now };
        })
      );
      if (restockMoves.length > 0) {
        setStockMovements(prev => [...restockMoves, ...prev]);
      }

      if (refundType === 'adjust_due' && sale.customerId) {
        const custTarget = customers.find(c => c.id === sale.customerId);
        const nextCustomerDue = custTarget ? Math.max(0, custTarget.currentDue - totalRefund) : 0;
        setCustomers(prev =>
          prev.map(c =>
            c.id === sale.customerId
              ? { ...c, currentDue: Math.max(0, c.currentDue - totalRefund) }
              : c
          )
        );
        if (custTarget && totalRefund > 0) {
          setCustomerTransactions(prev => [
            {
              id: `ctx-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
              customerId: custTarget.id,
              customerName: custTarget.name,
              date: now,
              type: 'return_adjustment',
              amount: totalRefund,
              balanceAfter: nextCustomerDue,
              referenceId: sale.invoiceNumber,
              note: `Return credit adjustment for ${sale.invoiceNumber}`,
            },
            ...prev,
          ]);
        }
      } else if (refundType === 'cash' && totalRefund > 0) {
        const targetAccId = getAccountIdForMethod(sale.paymentMethod === 'due' ? 'cash' : sale.paymentMethod);
        if (targetAccId) {
          const targetAcc = accounts.find(a => a.id === targetAccId);
          setAccounts(prev =>
            prev.map(a => (a.id === targetAccId ? { ...a, balance: Math.max(0, a.balance - totalRefund) } : a))
          );
          if (targetAcc) {
            setAccountTransactions(prev => [
              {
                id: `atx-${Date.now()}-${targetAcc.id}`,
                accountId: targetAcc.id,
                accountName: targetAcc.name,
                date: now,
                type: 'refund',
                amount: -totalRefund,
                balanceAfter: Math.max(0, targetAcc.balance - totalRefund),
                referenceId: sale.invoiceNumber,
                note: `Cash refund for ${sale.invoiceNumber}`,
              },
              ...prev,
            ]);
          }
        }
      }

      const cumulativeRefund = (sale.refundedAmount || 0) + totalRefund;
      const nextDue = refundType === 'adjust_due' ? Math.max(0, sale.due - totalRefund) : sale.due;
      const nextStatus: Sale['status'] =
        cumulativeRefund >= sale.total
          ? 'returned'
          : refundType === 'adjust_due' && nextDue === 0 && (sale.status === 'due' || sale.status === 'partial')
          ? 'paid'
          : sale.status;

      setSales(prev =>
        prev.map(s =>
          s.id === saleId
            ? {
                ...s,
                refundedAmount: cumulativeRefund,
                refundReason: returnItems[0]?.reason || s.refundReason,
                refundedAt: now,
                due: nextDue,
                status: nextStatus,
              }
            : s
        )
      );
      if (nextStatus === 'returned' && installmentAgreements.some(a => a.saleId === saleId && !a.isCancelled)) {
        const nextAgreements = installmentAgreements.map(a =>
          a.saleId === saleId ? { ...a, isCancelled: true, remainingDue: 0, overdueAmount: 0, updatedAt: now } : a
        );
        setInstallmentAgreements(nextAgreements);
        installmentService.saveLocalSnapshot(activeBusinessId || 'default', nextAgreements, installmentPayments);
      }
      setSaleReturns(prev => [
        {
          id: `sret-${Date.now()}`,
          saleId,
          invoiceNumber: sale.invoiceNumber,
          date: now,
          customerId: sale.customerId,
          customerName: sale.customerName,
          items: returnItems.map(it => {
            const matchedItem = sale.items.find(
              si => si.productId === it.productId && (!it.variantId || si.variantId === it.variantId)
            );
            return {
              productId: it.productId,
              productName: matchedItem?.productName || 'Item',
              quantity: it.quantity,
              unitPrice: it.unitPrice,
              totalRefund: Math.round(it.quantity * it.unitPrice * 100) / 100,
              reason: it.reason,
            };
          }),
          totalRefundAmount: totalRefund,
          refundType,
        },
        ...prev,
      ]);
    }

    addAuditLog('SALE_PARTIAL_RETURN', 'sale', sale.id, `Sale return: ${sale.invoiceNumber}, Refund: ৳${totalRefund}`);
  };

  // Purchases (Database-first atomic RPC create, update, delete)
  const recordPurchase = async (
    purchaseData: Omit<Purchase, 'id' | 'invoiceNumber' | 'date'> & { invoiceNumber?: string }
  ): Promise<Purchase> => {
    const now = new Date().toISOString();
    const invoiceNumber =
      purchaseData.invoiceNumber && purchaseData.invoiceNumber.trim()
        ? purchaseData.invoiceNumber.trim()
        : generateInvoiceNumber('PUR');

    const newPurchase: Purchase = {
      ...purchaseData,
      id: `pur-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      invoiceNumber,
      date: now,
    };

    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        const result = await purchaseService.completePurchase(newPurchase, activeBusinessId);
        await refreshAfterPurchase(activeBusinessId);
        const canonicalPurchase = {
          ...newPurchase,
          id: result.purchaseId || newPurchase.id,
        };
        addAuditLog('PURCHASE_CREATED', 'purchase', canonicalPurchase.id, `Purchase received: ${invoiceNumber}`);
        return canonicalPurchase;
      } catch (err) {
        throw raiseDbError(err, 'Failed to record purchase in Supabase.');
      }
    }

    const purchaseMoves: StockMovement[] = [];
    setProducts(prev =>
      prev.map(prod => {
        const matched = newPurchase.items.filter(it => it.productId === prod.id);
        if (matched.length === 0) return prod;
        const addedQty = matched.reduce((s, it) => s + it.quantity, 0);
        const lastItem = matched[matched.length - 1];
        const nextStock = prod.currentStock + addedQty;
        purchaseMoves.push({
          id: `sm-${Date.now()}-${prod.id}`,
          productId: prod.id,
          productName: prod.name,
          date: now,
          type: 'purchase_in',
          quantity: addedQty,
          previousStock: prod.currentStock,
          newStock: nextStock,
          reference: invoiceNumber,
          branchId: newPurchase.branchId,
          note: `Purchase bill ${invoiceNumber}`,
        });
        let nextVariants = prod.variants;
        if (prod.hasVariants && prod.variants) {
          nextVariants = prod.variants.map(v => {
            const varAdd = matched
              .filter(it => it.variantId === v.id)
              .reduce((s, it) => s + it.quantity, 0);
            return varAdd > 0 ? { ...v, stock: v.stock + varAdd } : v;
          });
        }
        return {
          ...prod,
          currentStock: nextStock,
          purchasePrice: lastItem.purchasePrice,
          variants: nextVariants,
          updatedAt: now,
        };
      })
    );
    if (purchaseMoves.length > 0) {
      setStockMovements(prev => [...purchaseMoves, ...prev]);
    }

    const suppTarget = suppliers.find(s => s.id === newPurchase.supplierId);
    setSuppliers(prev =>
      prev.map(s =>
        s.id === newPurchase.supplierId
          ? {
              ...s,
              totalPurchase: s.totalPurchase + newPurchase.total,
              totalPaid: s.totalPaid + newPurchase.paid,
              currentDue: s.currentDue + newPurchase.due,
            }
          : s
      )
    );
    if (suppTarget && newPurchase.due > 0) {
      setSupplierTransactions(prev => [
        {
          id: `stx-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          supplierId: suppTarget.id,
          supplierName: suppTarget.company || suppTarget.name,
          date: now,
          type: 'purchase_due',
          amount: newPurchase.due,
          balanceAfter: suppTarget.currentDue + newPurchase.due,
          paymentMethod: newPurchase.paymentMethod,
          referenceId: invoiceNumber,
          note: `Purchase ${invoiceNumber} payable due`,
        },
        ...prev,
      ]);
    }
    if (newPurchase.paid > 0) {
      const targetAccId = getAccountIdForMethod(newPurchase.paymentMethod);
      const targetAcc = accounts.find(acc => acc.id === targetAccId);
      const nextBalance = targetAcc ? Math.max(0, targetAcc.balance - newPurchase.paid) : 0;
      setAccounts(prev =>
        prev.map(acc => (acc.id === targetAccId ? { ...acc, balance: Math.max(0, acc.balance - newPurchase.paid) } : acc))
      );
      if (targetAcc) {
        setAccountTransactions(prev => [
          {
            id: `atx-${Date.now()}-${targetAcc.id}`,
            accountId: targetAcc.id,
            accountName: targetAcc.name,
            date: now,
            type: 'purchase_payment',
            amount: -newPurchase.paid,
            balanceAfter: nextBalance,
            referenceId: invoiceNumber,
            note: `Purchase payment ${invoiceNumber} (${newPurchase.paymentMethod})`,
          },
          ...prev,
        ]);
      }
    }
    setPurchases(prev => [newPurchase, ...prev]);
    addAuditLog('PURCHASE_CREATED', 'purchase', newPurchase.id, `Purchase received: ${invoiceNumber}`);
    return newPurchase;
  };

  const updatePurchase = async (
    purchaseId: string,
    purchaseData: Omit<Purchase, 'id' | 'date'>
  ): Promise<void> => {
    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        await purchaseService.updatePurchase(purchaseId, purchaseData, activeBusinessId);
        await refreshAfterPurchase(activeBusinessId);
      } catch (err) {
        throw raiseDbError(err, 'Failed to update purchase bill in Supabase.');
      }
    } else {
      const existing = purchases.find(p => p.id === purchaseId);
      const now = new Date().toISOString();
      if (existing) {
        const editStockMoves: StockMovement[] = [];
        setProducts(prev =>
          prev.map(prod => {
            const oldMatched = existing.items.filter(it => it.productId === prod.id);
            const oldQty = oldMatched.reduce((s, it) => s + it.quantity, 0);
            const newMatched = purchaseData.items.filter(it => it.productId === prod.id);
            const newQty = newMatched.reduce((s, it) => s + it.quantity, 0);
            const delta = newQty - oldQty;
            if (delta === 0 && newMatched.length === 0) return prod;
            const nextStock = Math.max(0, prod.currentStock + delta);
            if (delta !== 0) {
              editStockMoves.push({
                id: `sm-${Date.now()}-${prod.id}`,
                productId: prod.id,
                productName: prod.name,
                date: now,
                type: delta > 0 ? 'purchase_in' : 'adjustment',
                quantity: delta,
                previousStock: prod.currentStock,
                newStock: nextStock,
                reference: purchaseData.invoiceNumber,
                branchId: purchaseData.branchId,
                note: `Purchase bill updated (${purchaseData.invoiceNumber})`,
              });
            }
            let nextVariants = prod.variants;
            if (prod.hasVariants && prod.variants) {
              nextVariants = prod.variants.map(v => {
                const oldVQty = oldMatched.filter(it => it.variantId === v.id).reduce((s, it) => s + it.quantity, 0);
                const newVQty = newMatched.filter(it => it.variantId === v.id).reduce((s, it) => s + it.quantity, 0);
                const vDelta = newVQty - oldVQty;
                return vDelta !== 0 ? { ...v, stock: Math.max(0, v.stock + vDelta) } : v;
              });
            }
            return {
              ...prod,
              currentStock: nextStock,
              variants: nextVariants,
              purchasePrice: newMatched.length > 0 ? newMatched[newMatched.length - 1].purchasePrice : prod.purchasePrice,
              updatedAt: now,
            };
          })
        );
        if (editStockMoves.length > 0) {
          setStockMovements(prev => [...editStockMoves, ...prev]);
        }
        setSuppliers(prev =>
          prev.map(s => {
            if (s.id === existing.supplierId && s.id === purchaseData.supplierId) {
              return {
                ...s,
                totalPurchase: Math.max(0, s.totalPurchase - existing.total + purchaseData.total),
                totalPaid: Math.max(0, s.totalPaid - existing.paid + purchaseData.paid),
                currentDue: Math.max(0, s.currentDue - existing.due + purchaseData.due),
              };
            }
            if (s.id === existing.supplierId) {
              return {
                ...s,
                totalPurchase: Math.max(0, s.totalPurchase - existing.total),
                totalPaid: Math.max(0, s.totalPaid - existing.paid),
                currentDue: Math.max(0, s.currentDue - existing.due),
              };
            }
            if (s.id === purchaseData.supplierId) {
              return {
                ...s,
                totalPurchase: s.totalPurchase + purchaseData.total,
                totalPaid: s.totalPaid + purchaseData.paid,
                currentDue: s.currentDue + purchaseData.due,
              };
            }
            return s;
          })
        );
        const oldAccId = existing.paid > 0 ? getAccountIdForMethod(existing.paymentMethod) : '';
        const newAccId = purchaseData.paid > 0 ? getAccountIdForMethod(purchaseData.paymentMethod) : '';
        if (oldAccId || newAccId) {
          const editAccTxs: AccountTransaction[] = [];
          setAccounts(prev =>
            prev.map(acc => {
              let bal = acc.balance;
              if (acc.id === oldAccId) bal += existing.paid;
              if (acc.id === newAccId) bal = Math.max(0, bal - purchaseData.paid);
              if (bal !== acc.balance) {
                const netDelta = bal - acc.balance;
                editAccTxs.push({
                  id: `atx-${Date.now()}-${acc.id}`,
                  accountId: acc.id,
                  accountName: acc.name,
                  date: now,
                  type: 'supplier_payment',
                  amount: netDelta,
                  balanceAfter: bal,
                  referenceId: purchaseData.invoiceNumber,
                  note: `Purchase ${purchaseData.invoiceNumber} payment updated`,
                });
                return { ...acc, balance: bal };
              }
              return acc;
            })
          );
          if (editAccTxs.length > 0) {
            setAccountTransactions(prev => [...editAccTxs, ...prev]);
          }
        }
      }
      setPurchases(prev => prev.map(p => (p.id === purchaseId ? { ...p, ...purchaseData } : p)));
    }
    addAuditLog('PURCHASE_UPDATED', 'purchase', purchaseId, `Purchase updated: ${purchaseData.invoiceNumber}`);
  };

  const recordPurchaseReturn = async (
    purchaseId: string,
    returnItems: { productId: string; quantity: number; unitPrice: number; reason: string }[]
  ): Promise<void> => {
    const purchase = purchases.find(p => p.id === purchaseId);
    if (!purchase) return;

    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        for (const item of returnItems) {
          await inventoryService.adjustStock(
            item.productId,
            -Math.abs(item.quantity),
            'inventory_correction',
            activeBusinessId,
            activeBranchId,
            `Purchase return (${purchase.invoiceNumber}): ${item.reason}`
          );
        }
        await refreshAfterPurchase(activeBusinessId);
      } catch (err) {
        throw raiseDbError(err, 'Failed to record purchase return in Supabase.');
      }
    } else {
      const now = new Date().toISOString();
      const totalReturnAmount = returnItems.reduce((sum, it) => sum + it.quantity * it.unitPrice, 0);
      const purRetMoves: StockMovement[] = [];
      setProducts(prev =>
        prev.map(prod => {
          const item = returnItems.find(it => it.productId === prod.id);
          if (!item) return prod;
          const nextStock = Math.max(0, prod.currentStock - item.quantity);
          purRetMoves.push({
            id: `sm-${Date.now()}-${prod.id}`,
            productId: prod.id,
            productName: prod.name,
            date: now,
            type: 'purchase_return',
            quantity: -Math.abs(item.quantity),
            previousStock: prod.currentStock,
            newStock: nextStock,
            reference: purchase.invoiceNumber,
            branchId: purchase.branchId || activeBranchId,
            note: `Purchase return (${purchase.invoiceNumber}): ${item.reason}`,
          });
          return { ...prod, currentStock: nextStock, updatedAt: now };
        })
      );
      if (purRetMoves.length > 0) {
        setStockMovements(prev => [...purRetMoves, ...prev]);
      }

      if (purchase.supplierId && totalReturnAmount > 0) {
        const suppTarget = suppliers.find(s => s.id === purchase.supplierId);
        const nextDue = suppTarget ? Math.max(0, suppTarget.currentDue - totalReturnAmount) : 0;
        setSuppliers(prev =>
          prev.map(s =>
            s.id === purchase.supplierId
              ? {
                  ...s,
                  totalPurchase: Math.max(0, s.totalPurchase - totalReturnAmount),
                  currentDue: Math.max(0, s.currentDue - totalReturnAmount),
                }
              : s
          )
        );
        if (suppTarget) {
          setSupplierTransactions(prev => [
            {
              id: `stx-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
              supplierId: suppTarget.id,
              supplierName: suppTarget.company || suppTarget.name,
              date: now,
              type: 'return_adjustment',
              amount: totalReturnAmount,
              balanceAfter: nextDue,
              referenceId: purchase.invoiceNumber,
              note: `Purchase return credit (${purchase.invoiceNumber})`,
            },
            ...prev,
          ]);
        }
      }
    }

    addAuditLog('PURCHASE_RETURN', 'purchase', purchase.id, `Purchase return recorded: ${purchase.invoiceNumber}`);
  };

  // Stock Adjustment
  const adjustStock = async (
    productId: string,
    adjustedQty: number,
    reason: StockAdjustment['reason'],
    note?: string,
    variantId?: string
  ): Promise<void> => {
    const prod = products.find(p => p.id === productId);
    if (!prod) return;

    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        await inventoryService.adjustStock(productId, adjustedQty, reason, activeBusinessId, activeBranchId, note);
        const [prods, moves] = await Promise.all([
          productService.fetchProducts(activeBusinessId),
          inventoryService.fetchStockMovements(activeBusinessId),
        ]);
        setProducts(prods);
        setStockMovements(moves);
      } catch (err) {
        throw raiseDbError(err, 'Failed to adjust stock in Supabase.');
      }
    } else {
      const now = new Date().toISOString();
      const prevStock = prod.currentStock;
      const nextStock = Math.max(0, prevStock + adjustedQty);
      setProducts(prev =>
        prev.map(p => {
          if (p.id !== productId) return p;
          let nextVariants = p.variants;
          if (variantId && p.hasVariants && p.variants) {
            nextVariants = p.variants.map(v =>
              v.id === variantId ? { ...v, stock: Math.max(0, v.stock + adjustedQty) } : v
            );
          }
          return { ...p, currentStock: nextStock, variants: nextVariants, updatedAt: now };
        })
      );
      setStockMovements(prev => [
        {
          id: `sm-${Date.now()}`,
          productId,
          productName: prod.name,
          date: now,
          type: 'adjustment',
          quantity: adjustedQty,
          previousStock: prevStock,
          newStock: nextStock,
          branchId: activeBranchId,
          note: `Manual adjustment (${reason}): ${note || ''}`,
        },
        ...prev,
      ]);
      setStockAdjustments(prev => [
        {
          id: `adj-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          productId,
          productName: prod.name,
          date: now,
          adjustedQty,
          reason,
          note: note || undefined,
          adjustedBy: currentEmployee?.name || user?.user_metadata?.full_name || currentUserRole || 'Admin',
        },
        ...prev,
      ]);
    }

    addAuditLog('STOCK_ADJUSTMENT', 'stock', productId, `Stock adjusted: ${prod.name} (${adjustedQty > 0 ? '+' : ''}${adjustedQty})`);
  };

  // Stock Transfer between branches
  const transferStock = async (
    productId: string,
    quantity: number,
    fromBranchId: string,
    toBranchId: string,
    note?: string
  ): Promise<void> => {
    const prod = products.find(p => p.id === productId);
    if (!prod) return;

    const fromBranch = branches.find(b => b.id === fromBranchId);
    const toBranch = branches.find(b => b.id === toBranchId);

    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        await inventoryService.transferBranchStock(
          productId,
          quantity,
          fromBranchId,
          toBranchId,
          activeBusinessId,
          note
        );
        const [moves, transfers] = await Promise.all([
          inventoryService.fetchStockMovements(activeBusinessId),
          inventoryService.fetchStockTransfers(activeBusinessId),
        ]);
        setStockMovements(moves);
        setStockTransfers(transfers);
      } catch (err) {
        throw raiseDbError(err, 'Failed to record stock transfer in Supabase.');
      }
    } else {
      const now = new Date().toISOString();
      const transfer: StockTransfer = {
        id: `tf-${Date.now()}`,
        date: now,
        productId,
        productName: prod.name,
        quantity,
        fromBranchId,
        fromBranchName: fromBranch?.name || fromBranchId,
        toBranchId,
        toBranchName: toBranch?.name || toBranchId,
        transferredBy: currentEmployee?.name || currentUserRole,
        note,
      };
      setStockTransfers(prev => [transfer, ...prev]);
      setStockMovements(prev => [
        {
          id: `sm-${Date.now()}-tf`,
          productId,
          productName: prod.name,
          date: now,
          type: 'transfer',
          quantity,
          previousStock: prod.currentStock,
          newStock: prod.currentStock,
          reference: transfer.id,
          branchId: fromBranchId,
          note: `Transfer: ${fromBranch?.name || fromBranchId} → ${toBranch?.name || toBranchId}${note ? ` (${note})` : ''}`,
        },
        ...prev,
      ]);
    }

    addAuditLog(
      'STOCK_TRANSFER',
      'stock',
      productId,
      `Branch transfer: ${prod.name} (${quantity} ${prod.unit}) from ${fromBranch?.name} to ${toBranch?.name}`
    );
  };

  // Customers (Database-first)
  const addCustomer = async (
    data: Omit<Customer, 'id' | 'createdAt' | 'currentDue' | 'totalPurchase' | 'totalPaid' | 'openingDue'> & {
      openingDue?: number;
    }
  ): Promise<Customer> => {
    const scopedBranchId =
      data.branchId ||
      (activeBranchId && activeBranchId !== 'all' ? activeBranchId : resolveMainBranchId(branches)) ||
      undefined;
    const customerPayload = { ...data, branchId: scopedBranchId };
    let createdCustomer: Customer;
    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        createdCustomer = await customerService.insertCustomer(customerPayload, activeBusinessId);
        const custTxs = await customerService.fetchCustomerTransactions(activeBusinessId).catch(() => customerTransactions);
        setCustomerTransactions(custTxs);
      } catch (err) {
        throw raiseDbError(err, 'Failed to create customer in Supabase.');
      }
    } else {
      const opDue = data.openingDue || 0;
      const now = new Date().toISOString();
      createdCustomer = {
        ...customerPayload,
        id: `cust-${Date.now()}`,
        openingDue: opDue,
        currentDue: opDue,
        totalPurchase: opDue,
        totalPaid: 0,
        createdAt: now,
      };
      if (opDue > 0) {
        setCustomerTransactions(prev => [
          {
            id: `ctx-open-${Date.now()}`,
            customerId: createdCustomer.id,
            customerName: createdCustomer.name,
            date: now,
            type: 'opening',
            amount: opDue,
            balanceAfter: opDue,
            note: 'Opening balance due',
          },
          ...prev,
        ]);
      }
    }

    setCustomers(prev => [createdCustomer, ...prev]);
    addAuditLog('CUSTOMER_CREATED', 'customer', createdCustomer.id, `New customer added: ${createdCustomer.name}`);
    return createdCustomer;
  };

  const updateCustomer = async (id: string, data: Partial<Customer>): Promise<void> => {
    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        await customerService.updateCustomer(id, data, activeBusinessId);
      } catch (err) {
        throw raiseDbError(err, 'Failed to update customer in Supabase.');
      }
    }
    setCustomers(prev => prev.map(c => (c.id === id ? { ...c, ...data } : c)));
    addAuditLog('CUSTOMER_UPDATED', 'customer', id, `Customer updated (ID: ${id})`);
  };

  const collectCustomerDue = async (
    customerId: string,
    amount: number,
    paymentMethod: PaymentMethod,
    accountId: string,
    note?: string,
    options?: { saleId?: string; clientTxId?: string }
  ): Promise<void> => {
    const target = customers.find(c => c.id === customerId);
    if (!target) throw new Error('Customer record not found.');
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Collection amount must be greater than zero.');
    if (amount > target.currentDue + 0.01) throw new Error(`Collection amount cannot exceed customer due (৳${target.currentDue}).`);
    const resolvedAccountId = accountId || accounts[0]?.id || '';
    if (!resolvedAccountId) throw new Error('Please create or select a deposit account first.');

    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        await customerService.collectDue(
          customerId,
          amount,
          paymentMethod,
          resolvedAccountId,
          activeBusinessId,
          note,
          options
        );
        const [custs, custTxs, accs, accTxs, updatedSales] = await Promise.all([
          customerService.fetchCustomers(activeBusinessId),
          customerService.fetchCustomerTransactions(activeBusinessId).catch(() => []),
          financeService.fetchAccounts(activeBusinessId),
          financeService.fetchAccountTransactions(activeBusinessId).catch(() => []),
          options?.saleId ? salesService.fetchSales(activeBusinessId) : Promise.resolve(null),
        ]);
        setCustomers(custs);
        setCustomerTransactions(custTxs);
        setAccounts(accs);
        setAccountTransactions(accTxs);
        if (updatedSales) setSales(updatedSales);
      } catch (err) {
        throw raiseDbError(err, 'Failed to collect customer due payment in Supabase.');
      }
    } else {
      const now = new Date().toISOString();
      const nextDue = Math.max(0, target.currentDue - amount);
      const targetAcc = accounts.find(acc => acc.id === resolvedAccountId);
      setCustomers(prev =>
        prev.map(c => (c.id === customerId ? { ...c, currentDue: nextDue, totalPaid: c.totalPaid + amount } : c))
      );
      if (options?.saleId) {
        setSales(prev =>
          prev.map(s => {
            if (s.id !== options.saleId) return s;
            const saleNextDue = Math.max(0, Number(s.due || 0) - amount);
            const saleNextPaid = Number(s.paid || 0) + Math.min(amount, Number(s.due || amount));
            const saleNextStatus: Sale['status'] =
              saleNextDue <= 0 ? 'paid' : saleNextPaid > 0 ? 'partial' : 'due';
            return { ...s, due: saleNextDue, paid: saleNextPaid, status: saleNextStatus };
          })
        );
      }
      setAccounts(prev =>
        prev.map(acc => (acc.id === resolvedAccountId ? { ...acc, balance: acc.balance + amount } : acc))
      );
      setCustomerTransactions(prev => [
        {
          id: `ctx-${Date.now()}`,
          customerId,
          customerName: target.name,
          date: now,
          type: 'due_collection',
          amount,
          balanceAfter: nextDue,
          paymentMethod,
          note: note || 'Due payment collection',
        },
        ...prev,
      ]);
      if (targetAcc) {
        setAccountTransactions(prev => [
          {
            id: `atx-${Date.now()}-${targetAcc.id}`,
            accountId: targetAcc.id,
            accountName: targetAcc.name,
            date: now,
            type: 'customer_payment',
            amount,
            balanceAfter: targetAcc.balance + amount,
            note: `Due collected from ${target.name} (${paymentMethod})${note ? `: ${note}` : ''}`,
          },
          ...prev,
        ]);
      }
    }

    addAuditLog('CUSTOMER_DUE_COLLECTED', 'customer', customerId, `Due payment collected from ${target.name}: ৳${amount}`);
  };

  const updateSaleDueDate = async (saleId: string, dueDate: string | null): Promise<void> => {
    const authorized =
      isAdmin ||
      hasPermission('due_collection', 'edit') ||
      hasPermission('customer_management', 'edit');
    if (!authorized) {
      throw new Error('Permission denied: Only authorized users can edit payment due dates.');
    }

    const cleanDate = dueDate ? dueDate.slice(0, 10) : null;
    const actorName =
      currentEmployee?.name ||
      user?.user_metadata?.full_name ||
      user?.email?.split('@')[0] ||
      'Admin';

    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        const res = await salesService.updateSaleDueDate(saleId, cleanDate, activeBusinessId);
        const nowIso = new Date().toISOString();
        setSales(prev =>
          prev.map(s =>
            s.id === saleId
              ? {
                  ...s,
                  dueDate: res.dueDate || undefined,
                  dueDateUpdatedAt: nowIso,
                  dueDateUpdatedBy: res.updatedBy || actorName,
                }
              : s
          )
        );
      } catch (err) {
        throw raiseDbError(err, 'Failed to update invoice due date.');
      }
    } else {
      const nowIso = new Date().toISOString();
      setSales(prev =>
        prev.map(s =>
          s.id === saleId
            ? {
                ...s,
                dueDate: cleanDate || undefined,
                dueDateUpdatedAt: nowIso,
                dueDateUpdatedBy: actorName,
              }
            : s
        )
      );
    }

    addAuditLog('SALE_DUE_DATE_UPDATED', 'sale', saleId, `Updated payment due date to ${cleanDate || 'unset'}`);
  };

  const updateInstallmentDueDate = async (agreementId: string, nextDueDate: string): Promise<void> => {
    const authorized =
      isAdmin ||
      hasPermission('due_collection', 'edit') ||
      hasPermission('customer_management', 'edit');
    if (!authorized) {
      throw new Error('Permission denied: Only authorized users can edit installment due dates.');
    }

    const cleanDate = nextDueDate.slice(0, 10);
    await installmentService.updateDueDate(agreementId, cleanDate, activeBusinessId || 'default');
    setInstallmentAgreements(prev =>
      prev.map(agr => {
        if (agr.id !== agreementId) return agr;
        let updatedFirst = false;
        const nextSchedule = agr.schedule.map(row => {
          if (!updatedFirst && row.status !== 'paid') {
            updatedFirst = true;
            return { ...row, dueDate: cleanDate };
          }
          return row;
        });
        return { ...agr, nextDueDate: cleanDate, schedule: nextSchedule, updatedAt: new Date().toISOString() };
      })
    );
    addAuditLog('INSTALLMENT_DUE_DATE_UPDATED', 'installment', agreementId, `Updated installment due date to ${cleanDate}`);
  };

  // ==================== INSTALLMENT SALES & COLLECTIONS ====================

  const reloadInstallments = async (): Promise<void> => {
    const biz = activeBusinessId || 'default';
    try {
      const data = await installmentService.fetchAll(biz);
      setInstallmentAgreements(data.agreements);
      setInstallmentPayments(data.payments);
      setDataLoadErrors(prev => {
        if (!prev.installments) return prev;
        const next = { ...prev };
        delete next.installments;
        return next;
      });
    } catch (err: any) {
      const msg = formatSupabaseError(err, 'Failed to load installment plans and collections.');
      setDataLoadErrors(prev => ({ ...prev, installments: msg }));
      throw new Error(msg);
    }
  };

  const createInstallmentAgreement = async (input: {
    customerId: string;
    saleId?: string;
    branchId?: string;
    invoiceNumber?: string;
    items: InstallmentProductItem[];
    totalPurchaseAmount: number;
    downPayment: number;
    durationMonths: InstallmentDurationMonths;
    firstDueDate?: string;
    agreementDate?: string;
    notes?: string;
  }): Promise<InstallmentAgreement> => {
    const biz = activeBusinessId || 'default';
    const cust = customers.find(c => c.id === input.customerId);
    if (!cust) throw new Error('Please select a valid customer for installment agreement.');

    const totalPurchase = roundMoney(Math.max(0, Number(input.totalPurchaseAmount) || 0));
    const downPay = roundMoney(Math.max(0, Math.min(totalPurchase, Number(input.downPayment) || 0)));
    const balance = roundMoney(Math.max(0, totalPurchase - downPay));
    const duration = clampInstallmentDuration(input.durationMonths);
    const agrDate = (input.agreementDate || getTodayIsoDate()).slice(0, 10);
    const firstDue = (input.firstDueDate || getDefaultFirstDueDate(agrDate)).slice(0, 10);
    const calc = calculateInstallmentSchedule(balance, duration, firstDue);
    const nowIso = new Date().toISOString();

    const codeIndex = customers.length > 0
      ? Math.max(1, customers.findIndex(c => c.id === cust.id) + 1)
      : 1;
    const resolvedCustomerCode =
      cust.customerCode || `IC-${String(codeIndex).padStart(4, '0')}`;

    const staffName =
      currentEmployee?.name ||
      user?.user_metadata?.full_name ||
      user?.email?.split('@')[0] ||
      'Admin';

    const linkedSaleBranchId =
      input.branchId ||
      (input.saleId ? sales.find(s => s.id === input.saleId)?.branchId : undefined);
    const resolvedAgreementBranchId = resolveConcreteBranchId(
      linkedSaleBranchId || activeBranchId,
      authorizedBranches.length > 0 ? authorizedBranches : branches
    );

    const draft: InstallmentAgreement = recomputeAgreementFromPayments(
      {
        id: `ins-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        businessId: biz,
        branchId: resolvedAgreementBranchId,
        agreementCode: generateAgreementCode(installmentAgreements.length),
        customerId: cust.id,
        customerCode: resolvedCustomerCode,
        customerName: cust.name,
        customerMobile: cust.mobile,
        customerAddress: cust.address,
        customerPhotoUrl: cust.photoUrl,
        customerNidNumber: cust.nidNumber,
        hasIdentityDocuments: Boolean(cust.nidNumber || cust.nidFrontUrl || cust.nidBackUrl),
        saleId: input.saleId,
        invoiceNumber: input.invoiceNumber,
        items: input.items,
        totalPurchaseAmount: totalPurchase,
        downPayment: downPay,
        installmentBalance: balance,
        durationMonths: duration,
        monthlyInstallment: calc.monthlyInstallment,
        firstDueDate: firstDue,
        agreementDate: agrDate,
        totalPaidAmount: downPay,
        installmentsPaid: 0,
        remainingDue: balance,
        overdueAmount: 0,
        status: balance <= 0 ? 'paid' : downPay > 0 ? 'partial' : 'unpaid',
        schedule: calc.schedule,
        notes: input.notes,
        createdBy: staffName,
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      []
    );

    const saved = await installmentService.createAgreement(draft, biz);
    setInstallmentAgreements(prev => [saved, ...prev.filter(a => a.id !== saved.id)]);
    addAuditLog(
      'INSTALLMENT_CREATED',
      'installment_agreement',
      saved.id,
      `Installment ${saved.agreementCode} created for ${cust.name}: Purchase ৳${totalPurchase}, Down ৳${downPay}, Balance ৳${balance} (${duration}M)`
    );
    return saved;
  };

  const collectInstallmentPayment = async (input: {
    agreementId: string;
    paymentDate: string;
    amount: number;
    paymentMethod: PaymentMethod;
    accountId: string;
    receiptNumber?: string;
    collectedBy?: string;
    remarks?: string;
    clientTxId?: string;
  }): Promise<InstallmentPaymentRecord> => {
    const biz = activeBusinessId || 'default';
    const txId =
      input.clientTxId?.trim() ||
      `ins-pay-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    const existingCached =
      processedInstallmentTxIdsRef.current.get(txId) ||
      installmentPayments.find(p => p.clientTxId === txId);
    if (existingCached) return existingCached;

    const targetAgr = installmentAgreements.find(a => a.id === input.agreementId);
    if (!targetAgr) throw new Error('Installment agreement not found.');

    const amount = roundMoney(Number(input.amount) || 0);
    if (!Number.isFinite(amount) || amount <= 0) {
      throw new Error('Payment amount must be greater than zero.');
    }
    if (amount > targetAgr.remainingDue + 0.01) {
      throw new Error(`Payment amount cannot exceed remaining due (৳${targetAgr.remainingDue}).`);
    }

    const resolvedAccount = accounts.find(a => a.id === input.accountId) || accounts[0];
    if (!resolvedAccount) {
      throw new Error('Please create or select a deposit account first.');
    }

    const receiptNumber = input.receiptNumber?.trim() || generateInstallmentReceiptNumber();
    const collectedBy =
      input.collectedBy?.trim() ||
      currentEmployee?.name ||
      user?.user_metadata?.full_name ||
      user?.email?.split('@')[0] ||
      'Staff';
    const paymentDate = (input.paymentDate || getTodayIsoDate()).slice(0, 10);

    const res = await installmentService.collectPayment(
      {
        agreement: targetAgr,
        paymentDate,
        amount,
        paymentMethod: input.paymentMethod,
        accountId: resolvedAccount.id,
        accountName: resolvedAccount.name,
        receiptNumber,
        collectedBy,
        remarks: input.remarks?.trim(),
        clientTxId: txId,
      },
      biz
    );

    if (res.usedCloudRpc) {
      const [refreshedInst, custs, custTxs, accs, accTxs] = await Promise.all([
        installmentService.fetchAll(biz),
        customerService.fetchCustomers(biz),
        customerService.fetchCustomerTransactions(biz).catch(() => customerTransactions),
        financeService.fetchAccounts(biz),
        financeService.fetchAccountTransactions(biz).catch(() => accountTransactions),
      ]);
      setInstallmentAgreements(refreshedInst.agreements);
      setInstallmentPayments(refreshedInst.payments);
      setCustomers(custs);
      setCustomerTransactions(custTxs);
      setAccounts(accs);
      setAccountTransactions(accTxs);

      const savedPay =
        refreshedInst.payments.find(p => p.clientTxId === txId) ||
        refreshedInst.payments.find(p => p.receiptNumber === receiptNumber) ||
        refreshedInst.payments[0];
      if (savedPay) {
        processedInstallmentTxIdsRef.current.set(txId, savedPay);
      }
      addAuditLog(
        'INSTALLMENT_PAYMENT_COLLECTED',
        'installment_agreement',
        targetAgr.id,
        `Collected ৳${amount} (${receiptNumber}) for ${targetAgr.agreementCode} from ${targetAgr.customerName}`
      );
      return savedPay!;
    }

    // Offline or schema-fallback atomic local ledger update
    const paymentRecord: InstallmentPaymentRecord = res.payment || {
      id: `inspay-${Date.now()}`,
      businessId: biz,
      agreementId: targetAgr.id,
      agreementCode: targetAgr.agreementCode,
      customerId: targetAgr.customerId,
      customerName: targetAgr.customerName,
      paymentDate,
      amount,
      paymentMethod: input.paymentMethod,
      accountId: resolvedAccount.id,
      accountName: resolvedAccount.name,
      receiptNumber,
      collectedBy,
      remarks: input.remarks?.trim(),
      clientTxId: txId,
      status: 'posted',
      createdAt: new Date().toISOString(),
    };

    const nextPayments = [paymentRecord, ...installmentPayments];
    const nextAgreements = installmentAgreements.map(a =>
      a.id === targetAgr.id ? recomputeAgreementFromPayments(a, nextPayments) : a
    );
    setInstallmentPayments(nextPayments);
    setInstallmentAgreements(nextAgreements);
    installmentService.saveLocalSnapshot(biz, nextAgreements, nextPayments);

    // Sync customer receivable & cash/bank account balance without double-counting sales/profit
    const custTarget = customers.find(c => c.id === targetAgr.customerId);
    if (isSupabaseConfigured && custTarget && custTarget.currentDue >= amount) {
      await customerService
        .collectDue(
          custTarget.id,
          amount,
          input.paymentMethod,
          resolvedAccount.id,
          biz,
          `Installment ${targetAgr.agreementCode} (${receiptNumber})${input.remarks ? `: ${input.remarks}` : ''}`
        )
        .then(async () => {
          const [custs, custTxs, accs, accTxs] = await Promise.all([
            customerService.fetchCustomers(biz),
            customerService.fetchCustomerTransactions(biz).catch(() => customerTransactions),
            financeService.fetchAccounts(biz),
            financeService.fetchAccountTransactions(biz).catch(() => accountTransactions),
          ]);
          setCustomers(custs);
          setCustomerTransactions(custTxs);
          setAccounts(accs);
          setAccountTransactions(accTxs);
        })
        .catch(() => {});
    } else if (!isSupabaseConfigured) {
      const now = new Date().toISOString();
      if (custTarget) {
        const nextDue = roundMoney(Math.max(0, custTarget.currentDue - amount));
        setCustomers(prev =>
          prev.map(c =>
            c.id === custTarget.id
              ? { ...c, currentDue: nextDue, totalPaid: roundMoney(c.totalPaid + amount) }
              : c
          )
        );
        setCustomerTransactions(prev => [
          {
            id: `ctx-ins-${Date.now()}`,
            customerId: custTarget.id,
            customerName: custTarget.name,
            date: now,
            type: 'due_collection',
            amount,
            balanceAfter: nextDue,
            paymentMethod: input.paymentMethod,
            referenceId: receiptNumber,
            note: `Installment ${targetAgr.agreementCode}${input.remarks ? `: ${input.remarks}` : ''}`,
          },
          ...prev,
        ]);
      }
      setAccounts(prev =>
        prev.map(acc =>
          acc.id === resolvedAccount.id
            ? { ...acc, balance: roundMoney(acc.balance + amount) }
            : acc
        )
      );
      setAccountTransactions(prev => [
        {
          id: `atx-ins-${Date.now()}`,
          accountId: resolvedAccount.id,
          accountName: resolvedAccount.name,
          date: now,
          type: 'customer_payment',
          amount,
          balanceAfter: roundMoney(resolvedAccount.balance + amount),
          referenceId: receiptNumber,
          note: `Installment collected from ${targetAgr.customerName} (${targetAgr.agreementCode})`,
        },
        ...prev,
      ]);
    }

    processedInstallmentTxIdsRef.current.set(txId, paymentRecord);
    addAuditLog(
      'INSTALLMENT_PAYMENT_COLLECTED',
      'installment_agreement',
      targetAgr.id,
      `Collected ৳${amount} (${receiptNumber}) for ${targetAgr.agreementCode} from ${targetAgr.customerName}`
    );
    return paymentRecord;
  };

  const reverseInstallmentPayment = async (
    paymentId: string,
    reason: string
  ): Promise<void> => {
    const biz = activeBusinessId || 'default';
    const payment = installmentPayments.find(p => p.id === paymentId);
    if (!payment) throw new Error('Installment payment record not found.');
    if (payment.status === 'reversed') return;

    const reversedBy =
      currentEmployee?.name ||
      user?.user_metadata?.full_name ||
      user?.email?.split('@')[0] ||
      'Admin';
    const cleanReason = reason.trim() || 'Installment payment correction / reversal';

    const res = await installmentService.reversePayment(payment, reversedBy, cleanReason, biz);

    if (res.usedCloudRpc) {
      const [refreshedInst, custs, custTxs, accs, accTxs] = await Promise.all([
        installmentService.fetchAll(biz),
        customerService.fetchCustomers(biz),
        customerService.fetchCustomerTransactions(biz).catch(() => customerTransactions),
        financeService.fetchAccounts(biz),
        financeService.fetchAccountTransactions(biz).catch(() => accountTransactions),
      ]);
      setInstallmentAgreements(refreshedInst.agreements);
      setInstallmentPayments(refreshedInst.payments);
      setCustomers(custs);
      setCustomerTransactions(custTxs);
      setAccounts(accs);
      setAccountTransactions(accTxs);
    } else {
      const now = new Date().toISOString();
      const nextPayments: InstallmentPaymentRecord[] = installmentPayments.map(p =>
        p.id === payment.id
          ? {
              ...p,
              status: 'reversed',
              reversedAt: now,
              reversedBy,
              reversalReason: cleanReason,
            }
          : p
      );
      const nextAgreements = installmentAgreements.map(a =>
        a.id === payment.agreementId ? recomputeAgreementFromPayments(a, nextPayments) : a
      );
      setInstallmentPayments(nextPayments);
      setInstallmentAgreements(nextAgreements);
      installmentService.saveLocalSnapshot(biz, nextAgreements, nextPayments);

      if (!isSupabaseConfigured) {
        const custTarget = customers.find(c => c.id === payment.customerId);
        if (custTarget) {
          const restoredDue = roundMoney(custTarget.currentDue + payment.amount);
          setCustomers(prev =>
            prev.map(c =>
              c.id === custTarget.id
                ? {
                    ...c,
                    currentDue: restoredDue,
                    totalPaid: roundMoney(Math.max(0, c.totalPaid - payment.amount)),
                  }
                : c
            )
          );
          setCustomerTransactions(prev => [
            {
              id: `ctx-rev-${Date.now()}`,
              customerId: custTarget.id,
              customerName: custTarget.name,
              date: now,
              type: 'sale_due',
              amount: payment.amount,
              balanceAfter: restoredDue,
              paymentMethod: payment.paymentMethod,
              referenceId: payment.receiptNumber,
              note: `REVERSAL of ${payment.receiptNumber} (${payment.agreementCode}): ${cleanReason}`,
            },
            ...prev,
          ]);
        }
        const accTarget = accounts.find(a => a.id === payment.accountId);
        if (accTarget) {
          const nextBal = roundMoney(accTarget.balance - payment.amount);
          setAccounts(prev =>
            prev.map(a => (a.id === accTarget.id ? { ...a, balance: nextBal } : a))
          );
          setAccountTransactions(prev => [
            {
              id: `atx-rev-${Date.now()}`,
              accountId: accTarget.id,
              accountName: accTarget.name,
              date: now,
              type: 'adjustment',
              amount: -payment.amount,
              balanceAfter: nextBal,
              referenceId: payment.receiptNumber,
              note: `REVERSAL of installment receipt ${payment.receiptNumber} (${payment.agreementCode})`,
            },
            ...prev,
          ]);
        }
      }
    }

    addAuditLog(
      'INSTALLMENT_PAYMENT_REVERSED',
      'installment_agreement',
      payment.agreementId,
      `Reversed receipt ${payment.receiptNumber} (৳${payment.amount}) for ${payment.agreementCode}: ${cleanReason}`
    );
  };

  // Suppliers (Database-first)
  const addSupplier = async (
    data: Omit<Supplier, 'id' | 'createdAt' | 'currentDue' | 'totalPurchase' | 'totalPaid' | 'openingDue'> & {
      openingDue?: number;
    }
  ): Promise<Supplier> => {
    const scopedBranchId =
      data.branchId ||
      (activeBranchId && activeBranchId !== 'all' ? activeBranchId : resolveMainBranchId(branches)) ||
      undefined;
    const supplierPayload = { ...data, branchId: scopedBranchId };
    let createdSupplier: Supplier;
    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        createdSupplier = await supplierService.insertSupplier(supplierPayload, activeBusinessId);
        const suppTxs = await supplierService.fetchSupplierTransactions(activeBusinessId).catch(() => supplierTransactions);
        setSupplierTransactions(suppTxs);
      } catch (err) {
        throw raiseDbError(err, 'Failed to create supplier in Supabase.');
      }
    } else {
      const opDue = data.openingDue || 0;
      const now = new Date().toISOString();
      createdSupplier = {
        ...supplierPayload,
        id: `supp-${Date.now()}`,
        openingDue: opDue,
        currentDue: opDue,
        totalPurchase: opDue,
        totalPaid: 0,
        createdAt: now,
      };
      if (opDue > 0) {
        setSupplierTransactions(prev => [
          {
            id: `stx-open-${Date.now()}`,
            supplierId: createdSupplier.id,
            supplierName: createdSupplier.company || createdSupplier.name,
            date: now,
            type: 'opening',
            amount: opDue,
            balanceAfter: opDue,
            note: 'Opening payable due',
          },
          ...prev,
        ]);
      }
    }

    setSuppliers(prev => [createdSupplier, ...prev]);
    addAuditLog('SUPPLIER_CREATED', 'supplier', createdSupplier.id, `Supplier created: ${createdSupplier.name}`);
    return createdSupplier;
  };

  const updateSupplier = async (id: string, data: Partial<Supplier>): Promise<void> => {
    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        await supplierService.updateSupplier(id, data, activeBusinessId);
      } catch (err) {
        throw raiseDbError(err, 'Failed to update supplier in Supabase.');
      }
    }
    setSuppliers(prev => prev.map(s => (s.id === id ? { ...s, ...data } : s)));
    addAuditLog('SUPPLIER_UPDATED', 'supplier', id, `Supplier updated (ID: ${id})`);
  };

  const paySupplierDue = async (
    supplierId: string,
    amount: number,
    paymentMethod: PaymentMethod,
    accountId: string,
    note?: string
  ): Promise<void> => {
    const target = suppliers.find(s => s.id === supplierId);
    if (!target) throw new Error('Supplier record not found.');
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Payment amount must be greater than zero.');
    if (amount > target.currentDue) throw new Error(`Payment amount cannot exceed payable due (৳${target.currentDue}).`);
    const resolvedAccountId = accountId || accounts[0]?.id || '';
    if (!resolvedAccountId) throw new Error('Please create or select a payment account first.');

    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        await supplierService.payDue(supplierId, amount, paymentMethod, resolvedAccountId, activeBusinessId, note);
        const [supps, suppTxs, accs, accTxs] = await Promise.all([
          supplierService.fetchSuppliers(activeBusinessId),
          supplierService.fetchSupplierTransactions(activeBusinessId).catch(() => []),
          financeService.fetchAccounts(activeBusinessId),
          financeService.fetchAccountTransactions(activeBusinessId).catch(() => []),
        ]);
        setSuppliers(supps);
        setSupplierTransactions(suppTxs);
        setAccounts(accs);
        setAccountTransactions(accTxs);
      } catch (err) {
        throw raiseDbError(err, 'Failed to record supplier payment in Supabase.');
      }
    } else {
      const now = new Date().toISOString();
      const nextDue = Math.max(0, target.currentDue - amount);
      const targetAcc = accounts.find(acc => acc.id === resolvedAccountId);
      setSuppliers(prev =>
        prev.map(s => (s.id === supplierId ? { ...s, currentDue: nextDue, totalPaid: s.totalPaid + amount } : s))
      );
      setAccounts(prev =>
        prev.map(acc => (acc.id === resolvedAccountId ? { ...acc, balance: Math.max(0, acc.balance - amount) } : acc))
      );
      setSupplierTransactions(prev => [
        {
          id: `stx-${Date.now()}`,
          supplierId,
          supplierName: target.company || target.name,
          date: now,
          type: 'due_payment',
          amount,
          balanceAfter: nextDue,
          paymentMethod,
          note: note || 'Supplier due payment',
        },
        ...prev,
      ]);
      if (targetAcc) {
        setAccountTransactions(prev => [
          {
            id: `atx-${Date.now()}-${targetAcc.id}`,
            accountId: targetAcc.id,
            accountName: targetAcc.name,
            date: now,
            type: 'supplier_payment',
            amount: -amount,
            balanceAfter: Math.max(0, targetAcc.balance - amount),
            note: `Paid supplier due to ${target.company || target.name} (${paymentMethod})${note ? `: ${note}` : ''}`,
          },
          ...prev,
        ]);
      }
    }

    addAuditLog('SUPPLIER_DUE_PAID', 'supplier', supplierId, `Supplier due paid: ${target.name}, ৳${amount}`);
  };

  // Accounts & Expenses Management
  const addAccount = async (accountData: Omit<Account, 'id'>): Promise<Account> => {
    const scopedBranchId =
      accountData.branchId ||
      (activeBranchId && activeBranchId !== 'all' ? activeBranchId : resolveMainBranchId(branches)) ||
      undefined;
    const accountPayload = { ...accountData, branchId: scopedBranchId };
    let newAccount: Account;
    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        newAccount = await financeService.insertAccount(accountPayload, activeBusinessId);
      } catch (err) {
        throw raiseDbError(err, 'Failed to create financial account.');
      }
    } else {
      newAccount = {
        ...accountPayload,
        id: `acc-${Date.now()}`,
        balance: Number(accountData.balance) || 0,
      };
    }
    setAccounts(prev => [...prev, newAccount]);
    addAuditLog('ACCOUNT_CREATED', 'account', newAccount.id, `Financial account added: ${newAccount.name} (${newAccount.accountType})`);
    return newAccount;
  };

  const updateAccount = async (id: string, updates: Partial<Account>): Promise<void> => {
    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        await financeService.updateAccount(id, updates, activeBusinessId);
      } catch (err) {
        throw raiseDbError(err, 'Failed to update financial account.');
      }
    }
    setAccounts(prev => prev.map(a => (a.id === id ? { ...a, ...updates } : a)));
    addAuditLog('ACCOUNT_UPDATED', 'account', id, `Account updated: ID ${id}`);
  };

  const deleteAccount = async (id: string): Promise<{ success: boolean; message?: string }> => {
    if (!enforcePermission('accounts_transactions', 'delete', 'Financial Account')) {
      return { success: false, message: 'Permission denied: You do not have permission to delete accounts.' };
    }
    const target = accounts.find(a => a.id === id);
    if (!target) {
      return { success: false, message: 'Account not found.' };
    }
    if (target.balance !== 0) {
      return {
        success: false,
        message: `Cannot delete account with an active balance (${target.balance}). Please transfer or adjust the balance to 0 first.`,
      };
    }
    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        await financeService.deleteAccount(id, activeBusinessId);
      } catch (err) {
        return { success: false, message: formatSupabaseError(err, 'Failed to delete account.') };
      }
    }
    setAccounts(prev => prev.filter(a => a.id !== id));
    addAuditLog('ACCOUNT_DELETED', 'account', id, `Account deleted: ${target.name}`);
    return { success: true };
  };

  const addExpense = async (expenseData: Omit<Expense, 'id' | 'date'>): Promise<void> => {
    const paymentStatus: ExpensePaymentStatus =
      expenseData.paymentStatus === 'unpaid' ? 'unpaid' : 'paid';
    const resolvedPaymentDate =
      paymentStatus === 'paid'
        ? expenseData.paymentDate || getTodayDateInput()
        : expenseData.paymentDate || undefined;
    const resolvedExpenseMonth =
      parseYearMonth(expenseData.expenseMonth) ||
      parseYearMonth(resolvedPaymentDate) ||
      getCurrentYearMonth();

    const normalizedExpense: Omit<Expense, 'id' | 'date'> = {
      ...expenseData,
      expenseMonth: resolvedExpenseMonth,
      paymentDate: resolvedPaymentDate,
      paymentStatus,
    };

    let createdExp: Expense;
    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        createdExp = await financeService.insertExpense(normalizedExpense, activeBusinessId, activeBranchId);
        await refreshAfterFinance(activeBusinessId);
      } catch (err) {
        throw raiseDbError(err, 'Failed to record expense in Supabase.');
      }
    } else {
      const now = new Date().toISOString();
      const targetAccId = normalizedExpense.accountId || accounts[0]?.id || '';
      if (paymentStatus === 'paid' && !targetAccId) {
        throw new Error('Please create or select an account before recording a paid expense.');
      }
      const effectiveDateIso = resolvedPaymentDate
        ? `${resolvedPaymentDate}T12:00:00.000Z`
        : now;
      createdExp = {
        ...normalizedExpense,
        accountId: targetAccId,
        id: `exp-${Date.now()}`,
        date: effectiveDateIso,
        branchId: normalizedExpense.branchId || activeBranchId || undefined,
      };
      setExpenses(prev => [createdExp, ...prev]);

      if (paymentStatus === 'paid' && targetAccId) {
        const targetAcc = accounts.find(acc => acc.id === targetAccId);
        setAccounts(prev =>
          prev.map(acc => (acc.id === targetAccId ? { ...acc, balance: acc.balance - normalizedExpense.amount } : acc))
        );
        if (targetAcc) {
          setAccountTransactions(prev => [
            {
              id: `atx-${Date.now()}-${targetAcc.id}`,
              accountId: targetAcc.id,
              accountName: targetAcc.name,
              date: effectiveDateIso,
              type: 'expense',
              amount: -normalizedExpense.amount,
              balanceAfter: targetAcc.balance - normalizedExpense.amount,
              note: `${normalizedExpense.category} (${resolvedExpenseMonth}, ${normalizedExpense.paymentMethod})${normalizedExpense.note ? `: ${normalizedExpense.note}` : ''}`,
              branchId: normalizedExpense.branchId || activeBranchId || undefined,
            },
            ...prev,
          ]);
        }
      }
    }

    addAuditLog(
      'EXPENSE_CREATED',
      'expense',
      createdExp.id,
      `Expense recorded: ${createdExp.category} (${resolvedExpenseMonth}, ${paymentStatus}), ৳${createdExp.amount}`
    );
  };

  const updateExpense = async (
    expenseId: string,
    updates: Partial<Omit<Expense, 'id' | 'date'>>
  ): Promise<void> => {
    if (!enforcePermission('expense_management', 'edit', `Expense #${expenseId}`)) {
      throw new Error('Permission denied: missing Expense Management edit permission.');
    }
    const existing = expenses.find(e => e.id === expenseId);
    if (!existing) throw new Error('Expense record not found.');

    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        await financeService.updateExpense(expenseId, updates, activeBusinessId);
        await refreshAfterFinance(activeBusinessId);
      } catch (err) {
        throw raiseDbError(err, 'Failed to update expense in Supabase.');
      }
    } else {
      const oldStatus: ExpensePaymentStatus = existing.paymentStatus === 'unpaid' ? 'unpaid' : 'paid';
      const newStatus: ExpensePaymentStatus =
        updates.paymentStatus !== undefined ? updates.paymentStatus : oldStatus;
      const newAmount = updates.amount !== undefined ? Number(updates.amount) : existing.amount;
      const newAccId = updates.accountId !== undefined ? updates.accountId : existing.accountId;
      const newPaymentDate =
        updates.paymentDate !== undefined
          ? updates.paymentDate || undefined
          : newStatus === 'paid'
          ? existing.paymentDate || getTodayDateInput()
          : undefined;
      const newMonth =
        parseYearMonth(updates.expenseMonth) ||
        existing.expenseMonth ||
        parseYearMonth(newPaymentDate) ||
        getCurrentYearMonth();

      if (newStatus === 'paid' && !newAccId) {
        throw new Error('Please select a payment account before marking this expense as Paid.');
      }

      setAccounts(prev =>
        prev.map(acc => {
          let nextBalance = acc.balance;
          if (oldStatus === 'paid' && existing.accountId === acc.id) {
            nextBalance += existing.amount;
          }
          if (newStatus === 'paid' && newAccId === acc.id) {
            nextBalance -= newAmount;
          }
          return nextBalance !== acc.balance ? { ...acc, balance: nextBalance } : acc;
        })
      );

      setExpenses(prev =>
        prev.map(exp =>
          exp.id === expenseId
            ? {
                ...exp,
                ...updates,
                employeeId:
                  updates.employeeId !== undefined
                    ? updates.employeeId || undefined
                    : exp.employeeId,
                staffName:
                  updates.staffName !== undefined
                    ? updates.staffName || undefined
                    : exp.staffName,
                amount: newAmount,
                accountId: newAccId,
                paymentStatus: newStatus,
                paymentDate: newPaymentDate,
                expenseMonth: newMonth,
                date: newPaymentDate ? `${newPaymentDate}T12:00:00.000Z` : exp.date,
              }
            : exp
        )
      );
    }

    addAuditLog(
      'EXPENSE_UPDATED',
      'expense',
      expenseId,
      `Expense updated: ${updates.category || existing.category} (${updates.paymentStatus || existing.paymentStatus || 'paid'})`
    );
  };

  const transferMoney = async (
    fromAccountId: string,
    toAccountId: string,
    amount: number,
    note?: string
  ): Promise<void> => {
    if (amount <= 0 || fromAccountId === toAccountId) {
      throw new Error('Select two different accounts and a valid positive transfer amount.');
    }

    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        await financeService.transferFunds(fromAccountId, toAccountId, amount, activeBusinessId, note);
        await refreshAfterFinance(activeBusinessId);
      } catch (err) {
        throw raiseDbError(err, 'Failed to complete account fund transfer.');
      }
    } else {
      const now = new Date().toISOString();
      const fromAcc = accounts.find(a => a.id === fromAccountId);
      const toAcc = accounts.find(a => a.id === toAccountId);
      if (!fromAcc || !toAcc) throw new Error('Source or destination account not found.');
      if (fromAcc.balance < amount) throw new Error('Insufficient balance in source account.');
      setAccounts(prev =>
        prev.map(acc => {
          if (acc.id === fromAccountId) return { ...acc, balance: acc.balance - amount };
          if (acc.id === toAccountId) return { ...acc, balance: acc.balance + amount };
          return acc;
        })
      );
      setAccountTransactions(prev => [
        {
          id: `atx-in-${Date.now()}`,
          accountId: toAcc.id,
          accountName: toAcc.name,
          date: now,
          type: 'transfer_in',
          amount,
          balanceAfter: toAcc.balance + amount,
          note: `Transfer from ${fromAcc.name}${note ? `: ${note}` : ''}`,
        },
        {
          id: `atx-out-${Date.now()}`,
          accountId: fromAcc.id,
          accountName: fromAcc.name,
          date: now,
          type: 'transfer_out',
          amount: -amount,
          balanceAfter: fromAcc.balance - amount,
          note: `Transfer to ${toAcc.name}${note ? `: ${note}` : ''}`,
        },
        ...prev,
      ]);
    }

    addAuditLog('ACCOUNT_TRANSFER', 'account', `${fromAccountId}->${toAccountId}`, `Account transfer: ৳${amount}`);
  };

  // Employees
  const addEmployee = async (empData: Omit<Employee, 'id'> & { password?: string }): Promise<void> => {
    if (isSupabaseConfigured) {
      ensureCloudContext();
      const limitCheck = checkPlanLimit('users');
      if (!limitCheck.allowed) {
        throw new Error(limitCheck.message || 'Staff user limit reached for your current plan.');
      }
      if (!enforcePermission('user_management', 'create', 'Add Employee')) {
        throw new Error('Permission denied: Only authorized Admins can create employee accounts.');
      }
      const normRoleKey = normalizeRoleKey(empData.roleKey || empData.role);
      const matchedRole =
        roles.find(r => r.id === empData.roleId) ||
        roles.find(r => r.roleKey === normRoleKey);
      const cleanUsername = (
        empData.username?.trim() ||
        empData.name
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '_')
          .replace(/^_+|_+$/g, '') ||
        `emp_${Date.now().toString(36)}`
      )
        .toLowerCase()
        .replace(/\s+/g, '_');
      const rawPass = (empData.password || '').trim();
      if (rawPass.length < 6) {
        throw new Error('Login Password (minimum 6 characters) is required so the employee gets a linked Supabase Auth login.');
      }
      let empCode = empData.employeeCode?.trim().toUpperCase() || '';
      if (!empCode) {
        const existingCodes = new Set(
          employees.map(e => (e.employeeCode || '').trim().toUpperCase()).filter(Boolean)
        );
        let seq = employees.length + 1;
        do {
          empCode = `EMP-${String(seq).padStart(3, '0')}`;
          seq += 1;
        } while (existingCodes.has(empCode));
      }
      const branchId = empData.branchId || activeBranchId || branches[0]?.id || '';
      const branchName = branches.find(b => b.id === branchId)?.name || empData.branchName;

      const created = await staffRbacService.createEmployeeAccount(
        {
          fullName: empData.name.trim(),
          employeeCode: empCode,
          phone: empData.mobile.trim(),
          email: empData.email?.trim() || `${cleanUsername}@amardokanpro.internal`,
          username: cleanUsername,
          password: rawPass,
          roleId: matchedRole?.id || empData.roleId || '',
          roleKey: normRoleKey,
          roleName: matchedRole?.name || empData.roleName || empData.position || normRoleKey,
          position: empData.position?.trim() || matchedRole?.name || normRoleKey,
          salary: Number(empData.salary) || 0,
          joiningDate: empData.joiningDate || new Date().toISOString().slice(0, 10),
          accountStatus: (empData.accountStatus || empData.status || 'active') as AccountStatus,
          branchId,
          branchName,
        },
        activeBusinessId,
        user?.id
      );

      setEmployees(prev => [created, ...prev.filter(e => e.id !== created.id)]);
      addAuditLog('EMPLOYEE_CREATED', 'employee', created.id, `Employee & Auth user created: ${created.name}`);
      if (normRoleKey === 'salesman') {
        reloadSellers().catch(() => {});
      }
      return;
    }

    const newEmp: Employee = { ...empData, id: `emp-${Date.now()}` };
    setEmployees(prev => [...prev, newEmp]);
    addAuditLog('EMPLOYEE_CREATED', 'employee', newEmp.id, `Employee added: ${newEmp.name}`);
  };

  const updateEmployee = async (id: string, empData: Partial<Employee>): Promise<void> => {
    if (isSupabaseConfigured && isValidUuid(id)) {
      ensureCloudContext();
      const { error } = await supabase
        .from('employees')
        .update({
          name: empData.name,
          mobile: empData.mobile,
          position: empData.position,
          salary: empData.salary,
          status: empData.status,
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
        .eq('business_id', activeBusinessId);
      if (error) throw raiseDbError(error, 'Failed to update employee.');
    }
    setEmployees(prev => prev.map(e => (e.id === id ? { ...e, ...empData } : e)));
    addAuditLog('EMPLOYEE_UPDATED', 'employee', id, `Employee updated (ID: ${id})`);
  };

  const disburseSalary = async (
    employeeId: string,
    month: string,
    accountId: string,
    amount: number,
    options?: {
      paymentDate?: string;
      paymentMethod?: PaymentMethod;
      paymentStatus?: ExpensePaymentStatus;
      note?: string;
    }
  ): Promise<void> => {
    const emp = employees.find(e => e.id === employeeId);
    if (!emp) return;

    const normalizedMonth = parseYearMonth(month) || getCurrentYearMonth();
    const paymentStatus: ExpensePaymentStatus =
      options?.paymentStatus === 'unpaid' ? 'unpaid' : 'paid';
    const paymentDate =
      paymentStatus === 'paid'
        ? options?.paymentDate || getTodayDateInput()
        : options?.paymentDate || undefined;
    const paymentMethod: PaymentMethod = options?.paymentMethod || 'cash';

    await addExpense({
      category: 'Staff Salary',
      amount,
      paymentMethod,
      accountId,
      employeeId: emp.id,
      staffName: emp.name,
      expenseMonth: normalizedMonth,
      paymentDate,
      paymentStatus,
      paidTo: `${emp.name}${emp.position ? ` (${emp.position})` : ''}`,
      note: options?.note?.trim() || `Salary payment for ${normalizedMonth}`,
    });

    addAuditLog(
      'SALARY_DISBURSED',
      'employee',
      employeeId,
      `Salary (${paymentStatus}) recorded for ${emp.name}, ${normalizedMonth}, ৳${amount}`
    );
  };

  // Sellers Management
  const reloadSellers = useCallback(async () => {
    if (activeBusinessId) {
      const loaded = await sellerService.fetchSellers(activeBusinessId, salesRef.current);
      setSellers(loaded);
    }
  }, [activeBusinessId]);

  const addSeller = async (sellerData: {
    fullName: string;
    username: string;
    phone: string;
    email?: string;
    password: string;
    branchId?: string;
    branchName?: string;
    status: 'active' | 'inactive';
  }): Promise<Seller> => {
    if (isSupabaseConfigured) {
      ensureCloudContext();
      if (!enforcePermission('user_management', 'create', 'Add New Seller')) {
        throw new Error('Permission denied: Only authorized Admins can create seller accounts.');
      }
    }
    const limitCheck = checkPlanLimit('users');
    if (!limitCheck.allowed) {
      throw new Error(limitCheck.message || 'Staff user limit reached for your current plan.');
    }
    const created = await sellerService.createSeller(sellerData, activeBusinessId);
    setSellers(prev => [created, ...prev.filter(s => s.id !== created.id)]);
    addAuditLog('SELLER_CREATED', 'seller', created.id, `Seller account created: ${created.fullName} (${created.username})`);
    return created;
  };

  const updateSeller = async (
    id: string,
    updates: { fullName?: string; phone?: string; branchId?: string; branchName?: string; status?: 'active' | 'inactive' }
  ) => {
    await sellerService.updateSeller(id, updates, activeBusinessId);
    setSellers(prev =>
      prev.map(s => (s.id === id ? { ...s, ...updates, updatedAt: new Date().toISOString() } : s))
    );
    addAuditLog('SELLER_UPDATED', 'seller', id, `Seller updated: ID ${id}`);
  };

  const toggleSellerStatus = async (id: string, status: 'active' | 'inactive') => {
    await sellerService.toggleSellerStatus(id, status, activeBusinessId);
    setSellers(prev =>
      prev.map(s => (s.id === id ? { ...s, status, updatedAt: new Date().toISOString() } : s))
    );
    addAuditLog('SELLER_STATUS_CHANGED', 'seller', id, `Seller status changed to ${status}`);
  };

  const resetSellerPassword = async (email: string, newPassword?: string, sellerId?: string) => {
    if (!enforcePermission('user_management', 'edit', 'Reset Seller Password')) {
      return { success: false, message: 'Permission denied: Only Admins can reset seller passwords.' };
    }
    const res = await sellerService.resetPassword(email, newPassword, sellerId, activeBusinessId || undefined);
    addAuditLog('SELLER_PASSWORD_RESET', 'seller', sellerId || email, `Password reset initiated for seller ${email}`);
    return res;
  };

  // RBAC Staff & Role Management Actions
  const reloadRbacData = useCallback(async () => {
    const bizId = activeBusinessId || 'local';
    const [loadedRoles, loadedEmployees, loadedActivity] = await Promise.all([
      staffRbacService.fetchRolesAndPermissions(bizId),
      staffRbacService.fetchEmployees(bizId),
      staffRbacService.fetchActivityLogs(bizId),
    ]);
    setRoles(loadedRoles);
    setEmployees(loadedEmployees);
    setActivityLogs(loadedActivity);
  }, [activeBusinessId]);

  const createStaffAccount = async (payload: CreateEmployeePayload): Promise<Employee> => {
    const limitCheck = checkPlanLimit('users');
    if (!limitCheck.allowed) {
      throw new Error(limitCheck.message || 'Staff user limit reached for your current plan.');
    }
    if (!enforcePermission('user_management', 'create', 'Create Employee Account')) {
      throw new Error('Permission denied: Only authorized Admins can create staff accounts.');
    }
    const created = await staffRbacService.createEmployeeAccount(
      payload,
      activeBusinessId || 'local',
      user?.id
    );
    setEmployees(prev => [created, ...prev.filter(e => e.id !== created.id)]);
    addAuditLog(
      'EMPLOYEE_CREATED',
      'employee',
      created.id,
      `Staff account created: ${created.name} (${created.employeeCode}) · Role: ${created.roleName}`
    );
    logUserActivity(
      'EMPLOYEE_CREATED',
      'user_management',
      'create',
      `Created employee ${created.name} (${created.employeeCode || created.username}) with role ${created.roleName}`,
      'employee',
      created.id
    );
    if (normalizeRoleKey(created.roleKey) === 'salesman') {
      reloadSellers().catch(() => {});
    }
    return created;
  };

  const updateStaffAccount = async (employee: Employee, updates: UpdateEmployeePayload): Promise<void> => {
    if (!enforcePermission('user_management', 'edit', 'Edit Employee Account')) {
      throw new Error('Permission denied: You do not have permission to edit staff accounts.');
    }
    await staffRbacService.updateEmployeeAccount(employee, updates, activeBusinessId || 'local');
    setEmployees(prev =>
      prev.map(e => {
        if (e.id !== employee.id) return e;
        const nextStatus = updates.accountStatus || e.accountStatus || 'active';
        return {
          ...e,
          ...updates,
          status: nextStatus === 'active' ? 'active' : 'inactive',
          accountStatus: nextStatus,
          role: updates.roleKey ? roleKeyToLegacyUserRole(updates.roleKey) : e.role,
          updatedAt: new Date().toISOString(),
        };
      })
    );
    logUserActivity(
      'EMPLOYEE_UPDATED',
      'user_management',
      'edit',
      `Updated profile/role for ${employee.name} (${employee.employeeCode || employee.id})`,
      'employee',
      employee.id
    );
  };

  const changeStaffStatus = async (employee: Employee, newStatus: AccountStatus): Promise<void> => {
    if (!enforcePermission('user_management', 'edit', 'Change Employee Account Status')) {
      throw new Error('Permission denied: You do not have permission to change employee status.');
    }
    await staffRbacService.changeEmployeeStatus(employee, newStatus, activeBusinessId || 'local');
    setEmployees(prev =>
      prev.map(e =>
        e.id === employee.id
          ? {
              ...e,
              accountStatus: newStatus,
              status: newStatus === 'active' ? 'active' : 'inactive',
              updatedAt: new Date().toISOString(),
            }
          : e
      )
    );
    logUserActivity(
      'EMPLOYEE_STATUS_CHANGED',
      'user_management',
      'edit',
      `Changed account status of ${employee.name} (${employee.employeeCode || employee.username}) to ${newStatus.toUpperCase()}`,
      'employee',
      employee.id
    );
  };

  const resetStaffAccountPassword = async (
    employee: Employee,
    newPassword?: string
  ): Promise<{
    success: boolean;
    message: string;
    repaired?: boolean;
    userId?: string;
    email?: string | null;
    username?: string | null;
    employeeCode?: string | null;
  }> => {
    if (!enforcePermission('user_management', 'edit', 'Reset Employee Password')) {
      return { success: false, message: 'Permission denied: Only Admins can reset employee passwords.' };
    }
    const res = await staffRbacService.resetEmployeePassword(
      employee,
      newPassword,
      activeBusinessId || undefined
    );
    if (res.success && res.userId) {
      setEmployees(prev =>
        prev.map(e =>
          e.id === employee.id
            ? {
                ...e,
                userId: res.userId || e.userId,
                email: res.email || e.email,
                username: res.username || e.username,
              }
            : e
        )
      );
      if (res.repaired) {
        reloadRbacData().catch(() => {});
        reloadSellers().catch(() => {});
      }
    }
    logUserActivity(
      'PASSWORD_RESET',
      'user_management',
      'edit',
      `Password reset triggered for ${employee.name} (${employee.employeeCode || employee.email || employee.username || employee.id})`,
      'employee',
      employee.id
    );
    return res;
  };

  const repairStaffAuthLinks = async () => {
    if (!enforcePermission('user_management', 'edit', 'Repair Employee Auth Links')) {
      throw new Error('Permission denied: Only Business Owners / Admins can repair employee Auth links.');
    }
    const result = await staffRbacService.repairEmployeeAuthLinks(activeBusinessId || '');
    await reloadRbacData();
    reloadSellers().catch(() => {});
    logUserActivity(
      'EMPLOYEE_UPDATED',
      'user_management',
      'edit',
      result.message,
      'business',
      activeBusinessId || undefined
    );
    return result;
  };

  const createCustomRole = async (
    name: string,
    description: string,
    permissions: RolePermissionMatrix
  ): Promise<RoleDefinition> => {
    if (!enforcePermission('user_management', 'create', 'Create Custom Role')) {
      throw new Error('Permission denied: Only Admins can create custom roles.');
    }
    const created = await staffRbacService.createCustomRole(
      { name, description, permissions },
      activeBusinessId || 'local'
    );
    setRoles(prev => [...prev, created]);
    logUserActivity('ROLE_CREATED', 'user_management', 'create', `Created custom role: ${created.name}`, 'role', created.id);
    return created;
  };

  const updateRolePermissionsMatrix = async (
    roleId: string,
    permissions: RolePermissionMatrix
  ): Promise<void> => {
    if (!enforcePermission('user_management', 'edit', 'Update Role Permissions')) {
      throw new Error('Permission denied: Only Admins can modify role permissions.');
    }
    const target = roles.find(r => r.id === roleId);
    await staffRbacService.saveRolePermissions(roleId, permissions, activeBusinessId || 'local');
    setRoles(prev =>
      prev.map(r => (r.id === roleId ? { ...r, permissions, updatedAt: new Date().toISOString() } : r))
    );
    logUserActivity(
      'ROLE_PERMISSIONS_UPDATED',
      'user_management',
      'edit',
      `Updated permission matrix for role: ${target?.name || roleId}`,
      'role',
      roleId
    );
  };

  const deleteCustomRole = async (roleId: string): Promise<{ success: boolean; message?: string }> => {
    if (!enforcePermission('user_management', 'delete', 'Delete Custom Role')) {
      return { success: false, message: 'Permission denied: You cannot delete roles.' };
    }
    const target = roles.find(r => r.id === roleId);
    if (!target) return { success: false, message: 'Role not found.' };
    if (target.isSystemRole) {
      return { success: false, message: 'Default system roles cannot be deleted.' };
    }
    const assignedCount = employees.filter(e => e.roleId === roleId || e.roleKey === target.roleKey).length;
    if (assignedCount > 0) {
      return {
        success: false,
        message: `Cannot delete role "${target.name}" while ${assignedCount} employee(s) are assigned to it.`,
      };
    }
    await staffRbacService.deleteCustomRole(roleId, activeBusinessId || 'local');
    setRoles(prev => prev.filter(r => r.id !== roleId));
    logUserActivity('ROLE_DELETED', 'user_management', 'delete', `Deleted custom role: ${target.name}`, 'role', roleId);
    return { success: true };
  };

  // Protected Financial & Record Deletions (Atomic DB-first reversal)
  const deleteSale = async (saleId: string): Promise<boolean> => {
    if (!enforcePermission('sales_history', 'delete', `Sale #${saleId}`)) return false;
    const target = sales.find(s => s.id === saleId);

    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        await salesService.deleteSale(saleId, activeBusinessId);
        await Promise.all([
          refreshAfterSale(activeBusinessId),
          reloadComboOffers(),
        ]);
      } catch (err) {
        throw raiseDbError(err, 'Failed to delete sale invoice in Supabase.');
      }
    } else {
      if (target && target.status !== 'returned' && target.status !== 'voided') {
        const now = new Date().toISOString();
        setProducts(prev =>
          prev.map(prod => {
            const matched = target.items.filter(it => it.productId === prod.id);
            if (matched.length === 0) return prod;
            const restoreQty = matched.reduce((s, it) => s + it.quantity, 0);
            let nextVariants = prod.variants;
            if (prod.hasVariants && prod.variants) {
              nextVariants = prod.variants.map(v => {
                const varQty = matched
                  .filter(it => it.variantId === v.id)
                  .reduce((s, it) => s + it.quantity, 0);
                return varQty > 0 ? { ...v, stock: v.stock + varQty } : v;
              });
            }
            return { ...prod, currentStock: prod.currentStock + restoreQty, variants: nextVariants, updatedAt: now };
          })
        );
        await comboOfferService.reverseOfferUsageForSale(saleId, activeBusinessId || 'default-business');
        await reloadComboOffers();
        if (target.customerId) {
          setCustomers(prev =>
            prev.map(c =>
              c.id === target.customerId
                ? {
                    ...c,
                    totalPurchase: Math.max(0, c.totalPurchase - target.total),
                    totalPaid: Math.max(0, c.totalPaid - target.paid),
                    currentDue: Math.max(0, c.currentDue - target.due),
                  }
                : c
            )
          );
        }
        if (target.paid > 0) {
          const revMap = new Map<string, number>();
          if (target.payments && target.payments.length > 0) {
            target.payments.forEach(pmt => {
              if (pmt.amount > 0) {
                const accId = pmt.accountId || getAccountIdForMethod(pmt.method);
                if (accId) revMap.set(accId, (revMap.get(accId) || 0) + pmt.amount);
              }
            });
          } else {
            const accId = getAccountIdForMethod(target.paymentMethod);
            if (accId) revMap.set(accId, target.paid);
          }
          setAccounts(prev =>
            prev.map(a => {
              const rev = revMap.get(a.id);
              return rev ? { ...a, balance: Math.max(0, a.balance - rev) } : a;
            })
          );
        }
      }
      setSales(prev => prev.filter(s => s.id !== saleId));
      if (installmentAgreements.some(a => a.saleId === saleId && !a.isCancelled)) {
        const now = new Date().toISOString();
        const nextAgreements = installmentAgreements.map(a =>
          a.saleId === saleId ? { ...a, isCancelled: true, remainingDue: 0, overdueAmount: 0, updatedAt: now } : a
        );
        setInstallmentAgreements(nextAgreements);
        installmentService.saveLocalSnapshot(activeBusinessId || 'default', nextAgreements, installmentPayments);
      }
    }

    logUserActivity(
      'FINANCIAL_DELETED',
      'sales_history',
      'delete',
      `Deleted sale invoice ${target?.invoiceNumber || saleId}`,
      'sale',
      saleId
    );
    return true;
  };

  const deletePurchase = async (purchaseId: string): Promise<boolean> => {
    if (!enforcePermission('purchase_management', 'delete', `Purchase #${purchaseId}`)) return false;
    const target = purchases.find(p => p.id === purchaseId);

    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        await purchaseService.deletePurchase(purchaseId, activeBusinessId);
        await refreshAfterPurchase(activeBusinessId);
      } catch (err) {
        throw raiseDbError(err, 'Failed to delete purchase in Supabase.');
      }
    } else {
      if (target) {
        const now = new Date().toISOString();
        setProducts(prev =>
          prev.map(prod => {
            const matched = target.items.filter(it => it.productId === prod.id);
            if (matched.length === 0) return prod;
            const qty = matched.reduce((s, it) => s + it.quantity, 0);
            let nextVariants = prod.variants;
            if (prod.hasVariants && prod.variants) {
              nextVariants = prod.variants.map(v => {
                const varQty = matched
                  .filter(it => it.variantId === v.id)
                  .reduce((s, it) => s + it.quantity, 0);
                return varQty > 0 ? { ...v, stock: Math.max(0, v.stock - varQty) } : v;
              });
            }
            return { ...prod, currentStock: Math.max(0, prod.currentStock - qty), variants: nextVariants, updatedAt: now };
          })
        );
        setSuppliers(prev =>
          prev.map(s =>
            s.id === target.supplierId
              ? {
                  ...s,
                  totalPurchase: Math.max(0, s.totalPurchase - target.total),
                  totalPaid: Math.max(0, s.totalPaid - target.paid),
                  currentDue: Math.max(0, s.currentDue - target.due),
                }
              : s
          )
        );
        if (target.paid > 0) {
          const targetAccId = getAccountIdForMethod(target.paymentMethod);
          if (targetAccId) {
            setAccounts(prev =>
              prev.map(a => (a.id === targetAccId ? { ...a, balance: a.balance + target.paid } : a))
            );
          }
        }
      }
      setPurchases(prev => prev.filter(p => p.id !== purchaseId));
    }

    logUserActivity(
      'FINANCIAL_DELETED',
      'purchase_management',
      'delete',
      `Deleted purchase bill ${target?.invoiceNumber || purchaseId}`,
      'purchase',
      purchaseId
    );
    return true;
  };

  const deleteCustomer = async (customerId: string): Promise<{ success: boolean; message?: string }> => {
    if (!enforcePermission('customer_management', 'delete', `Customer #${customerId}`)) {
      return { success: false, message: 'Permission denied: You do not have delete permission for Customers.' };
    }
    const cust = customers.find(c => c.id === customerId);
    if (cust && cust.currentDue > 0) {
      return {
        success: false,
        message: `Customer has outstanding due (৳${cust.currentDue}). Please settle due before deletion.`,
      };
    }

    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        await customerService.deleteCustomer(customerId, activeBusinessId);
      } catch (err) {
        return { success: false, message: formatSupabaseError(err, 'Failed to delete customer.') };
      }
    }

    setCustomers(prev => prev.filter(c => c.id !== customerId));
    logUserActivity(
      'FINANCIAL_DELETED',
      'customer_management',
      'delete',
      `Deleted customer ${cust?.name || customerId}`,
      'customer',
      customerId
    );
    return { success: true };
  };

  const deleteSupplier = async (supplierId: string): Promise<{ success: boolean; message?: string }> => {
    if (!enforcePermission('supplier_management', 'delete', `Supplier #${supplierId}`)) {
      return { success: false, message: 'Permission denied: You do not have delete permission for Suppliers.' };
    }
    const supp = suppliers.find(s => s.id === supplierId);
    if (supp && supp.currentDue > 0) {
      return {
        success: false,
        message: `Supplier has outstanding due (৳${supp.currentDue}). Please settle due before deletion.`,
      };
    }

    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        await supplierService.deleteSupplier(supplierId, activeBusinessId);
      } catch (err) {
        return { success: false, message: formatSupabaseError(err, 'Failed to delete supplier.') };
      }
    }

    setSuppliers(prev => prev.filter(s => s.id !== supplierId));
    logUserActivity(
      'FINANCIAL_DELETED',
      'supplier_management',
      'delete',
      `Deleted supplier ${supp?.name || supplierId}`,
      'supplier',
      supplierId
    );
    return { success: true };
  };

  const deleteExpense = async (expenseId: string): Promise<boolean> => {
    if (!enforcePermission('expense_management', 'delete', `Expense #${expenseId}`)) return false;
    const target = expenses.find(e => e.id === expenseId);

    if (isSupabaseConfigured) {
      ensureCloudContext();
      try {
        await financeService.deleteExpense(expenseId, activeBusinessId);
        await refreshAfterFinance(activeBusinessId);
      } catch (err) {
        throw raiseDbError(err, 'Failed to delete expense in Supabase.');
      }
    } else {
      if (target && target.paymentStatus !== 'unpaid' && target.accountId && target.amount > 0) {
        const now = new Date().toISOString();
        const targetAcc = accounts.find(a => a.id === target.accountId);
        setAccounts(prev =>
          prev.map(a => (a.id === target.accountId ? { ...a, balance: a.balance + target.amount } : a))
        );
        if (targetAcc) {
          setAccountTransactions(prev => [
            {
              id: `atx-${Date.now()}-${targetAcc.id}`,
              accountId: targetAcc.id,
              accountName: targetAcc.name,
              date: now,
              type: 'refund',
              amount: target.amount,
              balanceAfter: targetAcc.balance + target.amount,
              note: `Reversed deleted expense (${target.category})`,
            },
            ...prev,
          ]);
        }
      }
      setExpenses(prev => prev.filter(e => e.id !== expenseId));
    }

    logUserActivity(
      'FINANCIAL_DELETED',
      'expense_management',
      'delete',
      `Deleted expense ${target?.category || expenseId} (৳${target?.amount || 0})`,
      'expense',
      expenseId
    );
    return true;
  };

  const deleteEmployee = async (employeeId: string): Promise<boolean> => {
    if (!enforcePermission('user_management', 'delete', `Employee #${employeeId}`)) return false;
    const target = employees.find(e => e.id === employeeId);

    if (isSupabaseConfigured && isValidUuid(employeeId)) {
      ensureCloudContext();
      const { error } = await supabase
        .from('employees')
        .delete()
        .eq('id', employeeId)
        .eq('business_id', activeBusinessId);
      if (error) throw raiseDbError(error, 'Failed to delete employee record in Supabase.');
    }

    setEmployees(prev => prev.filter(e => e.id !== employeeId));
    logUserActivity(
      'FINANCIAL_DELETED',
      'user_management',
      'delete',
      `Removed employee record ${target?.name || employeeId}`,
      'employee',
      employeeId
    );
    return true;
  };

  // Backup & Restore
  const backupData = (): string => {
    const data = {
      settings,
      branches,
      categories,
      products,
      customers,
      customerTransactions,
      suppliers,
      supplierTransactions,
      sales,
      purchases,
      accounts,
      accountTransactions,
      expenses,
      employees,
      sellers,
      stockMovements,
      stockAdjustments,
      stockTransfers,
      comboOffers,
      roles,
      activityLogs,
      auditLogs,
      exportDate: new Date().toISOString(),
    };
    return JSON.stringify(data, null, 2);
  };

  const restoreData = (jsonStr: string): boolean => {
    try {
      const parsed = JSON.parse(jsonStr);
      if (parsed.categories) setCategories(parsed.categories);
      if (parsed.products) setProducts(parsed.products);
      if (parsed.customers) setCustomers(parsed.customers);
      if (parsed.customerTransactions) setCustomerTransactions(parsed.customerTransactions);
      if (parsed.suppliers) setSuppliers(parsed.suppliers);
      if (parsed.supplierTransactions) setSupplierTransactions(parsed.supplierTransactions);
      if (parsed.sales) setSales(parsed.sales);
      if (parsed.purchases) setPurchases(parsed.purchases);
      if (parsed.accounts) setAccounts(parsed.accounts);
      if (parsed.accountTransactions) setAccountTransactions(parsed.accountTransactions);
      if (parsed.expenses) setExpenses(parsed.expenses);
      if (parsed.settings) setSettings(parsed.settings);
      if (parsed.branches) {
        setBranches(parsed.branches);
        if (parsed.branches.length > 0 && !activeBranchId) {
          setActiveBranchId(parsed.branches[0].id);
        }
      }
      if (parsed.employees) setEmployees(parsed.employees);
      if (parsed.sellers) setSellers(parsed.sellers);
      if (parsed.stockMovements) setStockMovements(parsed.stockMovements);
      if (parsed.stockAdjustments) setStockAdjustments(parsed.stockAdjustments);
      if (parsed.stockTransfers) setStockTransfers(parsed.stockTransfers);
      if (parsed.comboOffers) {
        setComboOffers(parsed.comboOffers);
        try {
          const offerBizId = activeBusinessId || localStorage.getItem(`${STORAGE_KEY}_CURRENT_BIZ_ID`) || 'default-business';
          localStorage.setItem(`AMAR_DOKAN_COMBO_OFFERS_V1_${offerBizId}`, JSON.stringify(parsed.comboOffers));
        } catch {}
      }
      if (parsed.roles) setRoles(parsed.roles);
      if (parsed.activityLogs) setActivityLogs(parsed.activityLogs);
      if (parsed.auditLogs) setAuditLogs(parsed.auditLogs);
      setIsBusinessConfigured(true);
      try {
        localStorage.setItem(`${STORAGE_KEY}_IS_CONFIGURED`, 'true');
      } catch {}
      addAuditLog('DATA_RESTORED', 'system', 'backup', 'System backup restore completed successfully');
      return true;
    } catch {
      return false;
    }
  };

  const resetToDemoData = () => {
    setProducts([]);
    setCustomers([]);
    setCustomerTransactions([]);
    setSuppliers([]);
    setSupplierTransactions([]);
    setSales([]);
    setSaleReturns([]);
    setPurchases([]);
    setAccounts([]);
    setAccountTransactions([]);
    setExpenses([]);
    setEmployees([]);
    setSellers([]);
    setStockMovements([]);
    setStockAdjustments([]);
    setStockTransfers([]);
    setComboOffers([]);
    setAuditLogs([]);
    setActivityLogs([]);
    try {
      const offerBizId = activeBusinessId || localStorage.getItem(`${STORAGE_KEY}_CURRENT_BIZ_ID`) || 'default-business';
      localStorage.removeItem(`AMAR_DOKAN_COMBO_OFFERS_V1_${offerBizId}`);
      localStorage.removeItem(`AMAR_DOKAN_COMBO_USAGE_V1_${offerBizId}`);
    } catch {}
  };

  const recordExchangeEffects: AppContextType['recordExchangeEffects'] = ({
    exchangeNumber,
    branchId,
    restockedItems,
    replacementItems,
    differenceAmount,
    accountId,
    accountName,
    accountBalanceAfter,
  }) => {
    const now = new Date().toISOString();
    const moves: StockMovement[] = [
      ...restockedItems.map((it, idx) => ({
        id: `sm-exc-in-${Date.now()}-${idx}`,
        productId: it.productId,
        productName: it.productName,
        date: now,
        type: 'sale_return' as const,
        quantity: it.quantity,
        previousStock: it.previousStock,
        newStock: it.newStock,
        reference: exchangeNumber,
        branchId,
        note: `Exchange return restock (${exchangeNumber})`,
      })),
      ...replacementItems.map((it, idx) => ({
        id: `sm-exc-out-${Date.now()}-${idx}`,
        productId: it.productId,
        productName: it.productName,
        date: now,
        type: 'sale_out' as const,
        quantity: -Math.abs(it.quantity),
        previousStock: it.previousStock,
        newStock: it.newStock,
        reference: exchangeNumber,
        branchId,
        note: `Exchange replacement issued (${exchangeNumber})`,
      })),
    ];
    if (moves.length > 0) {
      setStockMovements(prev => [...moves, ...prev]);
    }
    if (differenceAmount !== 0 && accountId && accountBalanceAfter !== undefined) {
      setAccountTransactions(prev => [
        {
          id: `atx-exc-${Date.now()}`,
          accountId,
          accountName: accountName || 'Cash Account',
          date: now,
          type: differenceAmount > 0 ? 'sale_payment' : 'refund',
          amount: differenceAmount,
          balanceAfter: accountBalanceAfter,
          referenceId: exchangeNumber,
          note:
            differenceAmount > 0
              ? `Exchange net payment collected (${exchangeNumber})`
              : `Exchange/return refund paid (${exchangeNumber})`,
        },
        ...prev,
      ]);
    }
  };

  // Combo & Bundle Offers (RBAC-protected write mutations + full analytics sync)
  const addComboOffer = async (
    offerData: Omit<ComboOffer, 'id' | 'createdAt' | 'updatedAt' | 'usageCount'>
  ): Promise<ComboOffer> => {
    if (!isAdmin && !hasPermission('product_management', 'create')) {
      throw new Error('Unauthorized: Only Admin or Store Manager can create combo offers.');
    }
    const businessId = activeBusinessId || 'default-business';
    const now = new Date().toISOString();
    const offerPayload: ComboOffer = {
      ...offerData,
      id: `offer-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      businessId,
      usageCount: 0,
      createdAt: now,
      updatedAt: now,
    };
    try {
      const newOffer = await comboOfferService.saveOffer(offerPayload, businessId);
      setComboOffers(prev => [newOffer, ...prev]);
      addAuditLog('COMBO_OFFER_CREATED', 'combo_offer', newOffer.id, `Created combo offer: ${newOffer.name} (${newOffer.offerType})`);
      return newOffer;
    } catch (err) {
      throw raiseDbError(err, 'Failed to save combo offer.');
    }
  };

  const updateComboOffer = async (id: string, updates: Partial<ComboOffer>) => {
    if (!isAdmin && !hasPermission('product_management', 'edit')) {
      throw new Error('Unauthorized: Only Admin or Store Manager can edit combo offers.');
    }
    const businessId = activeBusinessId || 'default-business';
    const existing = comboOffers.find(o => o.id === id);
    if (!existing) return;
    const merged: ComboOffer = { ...existing, ...updates, id, businessId, updatedAt: new Date().toISOString() };
    try {
      const updated = await comboOfferService.saveOffer(merged, businessId);
      setComboOffers(prev => prev.map(o => (o.id === id ? updated : o)));
      addAuditLog('COMBO_OFFER_UPDATED', 'combo_offer', id, `Updated combo offer: ${updated.name}`);
    } catch (err) {
      throw raiseDbError(err, 'Failed to update combo offer.');
    }
  };

  const toggleOfferStatus = async (id: string, status: OfferStatus) => {
    if (!isAdmin && !hasPermission('product_management', 'edit')) {
      throw new Error('Unauthorized: Only Admin or Store Manager can change combo offer status.');
    }
    const businessId = activeBusinessId || 'default-business';
    const existing = comboOffers.find(o => o.id === id);
    if (!existing) return;
    const merged: ComboOffer = { ...existing, status, updatedAt: new Date().toISOString() };
    try {
      const updated = await comboOfferService.saveOffer(merged, businessId);
      setComboOffers(prev => prev.map(o => (o.id === id ? updated : o)));
      addAuditLog('COMBO_OFFER_STATUS_CHANGED', 'combo_offer', id, `Changed combo offer status to: ${status}`);
    } catch (err) {
      throw raiseDbError(err, 'Failed to update combo offer status.');
    }
  };

  const archiveComboOffer = async (id: string) => {
    if (!isAdmin && !hasPermission('product_management', 'edit')) {
      throw new Error('Unauthorized: Only Admin or Store Manager can archive combo offers.');
    }
    const businessId = activeBusinessId || 'default-business';
    const existing = comboOffers.find(o => o.id === id);
    if (!existing) return;
    const merged: ComboOffer = { ...existing, status: 'archived', updatedAt: new Date().toISOString() };
    try {
      const updated = await comboOfferService.saveOffer(merged, businessId);
      setComboOffers(prev => prev.map(o => (o.id === id ? updated : o)));
      addAuditLog('COMBO_OFFER_ARCHIVED', 'combo_offer', id, `Archived combo offer: ${id}`);
    } catch (err) {
      throw raiseDbError(err, 'Failed to archive combo offer.');
    }
  };

  const deleteComboOffer = async (id: string): Promise<boolean> => {
    if (!isAdmin && !hasPermission('product_management', 'delete')) {
      throw new Error('Unauthorized: Only Admin or authorized Store Manager can delete combo offers.');
    }
    const businessId = activeBusinessId || 'default-business';
    const existing = comboOffers.find(o => o.id === id);
    try {
      await comboOfferService.deleteOffer(id, businessId);
      setComboOffers(prev => prev.filter(o => o.id !== id));
      addAuditLog('COMBO_OFFER_DELETED', 'combo_offer', id, `Deleted combo offer: ${existing?.name || id}`);
      return true;
    } catch (err) {
      throw raiseDbError(err, 'Failed to delete combo offer.');
    }
  };

  const reloadComboOffers = async () => {
    const businessId = activeBusinessId || 'default-business';
    const [offers, logs] = await Promise.all([
      comboOfferService.fetchOffers(businessId),
      comboOfferService.fetchUsageLogs(businessId),
    ]);
    setComboOffers(offers);
    setComboUsageLogs(logs);
  };

  const reloadMarketplaceOrders = async () => {
    const businessId = activeBusinessId || 'default-business';
    const orders = await marketplaceOrderService.fetchOrders(businessId);
    setMarketplaceOrders(orders);
  };

  const createMarketplaceOrder = async (params: {
    offer: ComboOffer;
    comboQuantity: number;
    customerName: string;
    customerPhone: string;
    customerAddress: string;
    paymentMethod?: MarketplaceComboOrder['paymentMethod'];
    notes?: string;
    orderSource?: MarketplaceComboOrder['orderSource'];
    branchId?: string;
  }): Promise<MarketplaceComboOrder> => {
    const businessId = activeBusinessId || params.offer.businessId || 'default-business';
    const cleanQty = Math.max(1, Math.floor(params.comboQuantity || 1));
    const targetBranchId =
      params.branchId ||
      (params.offer.branchId && params.offer.branchId !== 'all' ? params.offer.branchId : activeBranchId) ||
      branches[0]?.id ||
      'all';

    const capacity = marketplaceOrderService.validateOrderCapacity(
      params.offer,
      products,
      cleanQty,
      targetBranchId
    );
    if (!capacity.valid) {
      throw new Error(capacity.error || 'Selected combo quantity exceeds available branch stock.');
    }

    const now = new Date().toISOString();
    const regularUnit = Number(params.offer.regularTotalPrice || 0);
    const comboUnit = Number(params.offer.finalComboPrice || 0);
    const totalAmount = Math.round(comboUnit * cleanQty * 100) / 100;
    const discountAmount = Math.max(0, Math.round((regularUnit - comboUnit) * cleanQty * 100) / 100);

    const newOrder: MarketplaceComboOrder = {
      id: `mkt-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      orderNumber: generateMarketplaceOrderNumber(),
      businessId,
      branchId: targetBranchId,
      comboOfferId: params.offer.id,
      comboOfferName: params.offer.name,
      comboQuantity: cleanQty,
      unitComboPrice: comboUnit,
      regularUnitTotal: regularUnit,
      discountAmount,
      totalAmount,
      customerName: params.customerName.trim(),
      customerPhone: params.customerPhone.trim(),
      customerAddress: params.customerAddress.trim(),
      paymentMethod: params.paymentMethod || 'cash_on_delivery',
      paymentStatus: 'unpaid',
      status: 'pending',
      stockDeducted: false,
      notes: params.notes?.trim() || undefined,
      orderSource: params.orderSource || 'online_storefront',
      createdAt: now,
      updatedAt: now,
    };

    const saved = await marketplaceOrderService.saveOrder(newOrder, businessId);
    setMarketplaceOrders(prev => [saved, ...prev]);
    addAuditLog(
      'MARKETPLACE_ORDER_CREATED',
      'marketplace_order',
      saved.id,
      `Online combo order ${saved.orderNumber}: ${saved.comboQuantity}x ${saved.comboOfferName}`
    );
    return saved;
  };

  const updateMarketplaceOrderStatus = async (
    orderId: string,
    nextStatus: MarketplaceComboOrderStatus,
    notes?: string
  ): Promise<MarketplaceComboOrder> => {
    if (!isAdmin && !hasPermission('product_management', 'edit') && !hasPermission('pos_new_sale', 'create')) {
      throw new Error('Unauthorized: You do not have permission to process online combo orders.');
    }
    const businessId = activeBusinessId || 'default-business';
    const existing = marketplaceOrders.find(o => o.id === orderId);
    if (!existing) {
      throw new Error('Online order not found.');
    }

    let updated: MarketplaceComboOrder = {
      ...existing,
      status: nextStatus,
      notes: notes !== undefined ? notes : existing.notes,
      updatedAt: new Date().toISOString(),
    };

    // Perform atomic, duplicate-safe stock deduction exactly once when transitioning from pending -> confirmed/processing/shipped/delivered
    if (shouldDeductStockForTransition(existing, nextStatus)) {
      const offer = comboOffers.find(o => o.id === existing.comboOfferId);
      if (!offer) {
        throw new Error('Combo offer definition no longer exists. Cannot confirm stock deduction.');
      }

      const targetBranchId =
        existing.branchId && existing.branchId !== 'all'
          ? existing.branchId
          : offer.branchId && offer.branchId !== 'all'
          ? offer.branchId
          : activeBranchId || branches[0]?.id || 'main';

      if (
        !isAdmin &&
        activeBranchId &&
        targetBranchId !== 'all' &&
        targetBranchId !== activeBranchId
      ) {
        throw new Error('Branch mismatch: switch to the order branch before confirming stock deduction.');
      }

      const capacity = marketplaceOrderService.validateOrderCapacity(
        offer,
        products,
        existing.comboQuantity,
        targetBranchId
      );
      if (!capacity.valid) {
        throw new Error(capacity.error || 'Insufficient live stock to confirm this online combo order.');
      }

      const instanceId = `mkt-pkg-${existing.id}`;
      const allocated = comboOfferService.allocateComboComponentRevenues(
        offer.items,
        products,
        offer.finalComboPrice,
        existing.comboQuantity
      );

      const saleItems = allocated.map(c => {
        const prod = products.find(p => p.id === c.productId);
        const variant = c.variantId ? prod?.variants?.find(v => v.id === c.variantId) : undefined;
        return {
          productId: c.productId,
          productName: c.productName,
          sku: variant?.sku || prod?.barcode || c.sku || '',
          barcode: variant?.barcode || prod?.barcode || '',
          category: prod?.category || c.category || 'Combo',
          variantId: c.variantId,
          variantDetails: c.variantDetails,
          quantity: c.totalQty,
          unitPrice: c.allocatedUnitPrice,
          purchasePrice: c.purchasePrice,
          discount: c.discountTotal,
          total: c.allocatedTotal,
          comboOfferId: offer.id,
          comboOfferName: offer.name,
          comboInstanceId: instanceId,
          comboQuantity: existing.comboQuantity,
          isComboFreeItem: c.isFree,
        };
      });

      const subtotal = saleItems.reduce((s, it) => s + it.total, 0);
      const comboPackage: ComboPackageSaleRecord = {
        instanceId,
        offerId: offer.id,
        offerName: offer.name,
        comboCategory: offer.comboCategory,
        quantity: existing.comboQuantity,
        regularUnitPrice: offer.regularTotalPrice,
        offerUnitPrice: offer.finalComboPrice,
        discountTotal: existing.discountAmount,
        lineTotal: existing.totalAmount,
        components: allocated.map(c => ({
          productId: c.productId,
          productName: c.productName,
          variantId: c.variantId,
          variantDetails: c.variantDetails,
          sku: c.sku,
          qtyPerCombo: c.qtyPerCombo,
          totalQty: c.totalQty,
          regularUnitPrice: c.regularUnitPrice,
          allocatedUnitPrice: c.allocatedUnitPrice,
          allocatedTotal: c.allocatedTotal,
          isFree: c.isFree,
        })),
      };

      const matchedAcc =
        accounts.find(a => a.accountType === 'cash') || accounts[0];
      const paymentMethodMapped: PaymentMethod =
        existing.paymentMethod === 'bkash'
          ? 'bkash'
          : existing.paymentMethod === 'nagad'
          ? 'nagad'
          : existing.paymentMethod === 'card'
          ? 'card'
          : existing.paymentMethod === 'bank'
          ? 'bank'
          : 'cash';

      const paidAmount =
        nextStatus === 'delivered' || existing.paymentStatus === 'paid' ? existing.totalAmount : 0;

      const recordedSale = await recordSale({
        clientTxId: `mkt-order-${existing.id}`,
        customerName: `${existing.customerName} (Online)`,
        customerMobile: existing.customerPhone,
        items: saleItems,
        comboPackages: [comboPackage],
        subtotal,
        discount: 0,
        comboDiscount: existing.discountAmount,
        appliedOffers: [
          {
            offerId: offer.id,
            offerName: offer.name,
            discountAmount: existing.discountAmount,
            offerType: offer.offerType,
            comboQuantity: existing.comboQuantity,
            comboInstanceId: instanceId,
          },
        ],
        vatTaxRate: 0,
        vatTaxAmount: 0,
        total: existing.totalAmount,
        paid: paidAmount,
        due: Math.max(0, existing.totalAmount - paidAmount),
        paymentMethod: paymentMethodMapped,
        payments:
          matchedAcc && paidAmount > 0
            ? [
                {
                  accountId: matchedAcc.id,
                  accountName: matchedAcc.name,
                  amount: paidAmount,
                  method: paymentMethodMapped,
                },
              ]
            : [],
        servedBy: 'Online Marketplace',
        branchId: targetBranchId,
        notes: `Online Combo Order ${existing.orderNumber} (${existing.customerAddress})`,
      });

      updated = {
        ...updated,
        stockDeducted: true,
        linkedSaleId: recordedSale.id,
        linkedInvoiceNumber: recordedSale.invoiceNumber,
        paymentStatus: paidAmount >= existing.totalAmount ? 'paid' : updated.paymentStatus,
      };
    } else if (nextStatus === 'delivered' && existing.paymentStatus !== 'paid') {
      updated.paymentStatus = 'paid';
    }

    const saved = await marketplaceOrderService.saveOrder(updated, businessId);
    setMarketplaceOrders(prev => prev.map(o => (o.id === orderId ? saved : o)));
    addAuditLog(
      'MARKETPLACE_ORDER_STATUS_UPDATED',
      'marketplace_order',
      orderId,
      `Order ${saved.orderNumber} updated to ${nextStatus}${saved.linkedInvoiceNumber ? ` (Invoice ${saved.linkedInvoiceNumber})` : ''}`
    );
    return saved;
  };

  const contextValue = useMemo<AppContextType>(
    () => ({
      user,
      session,
      activeBusinessId,
      signOut,
      isLoading,
      isDataRefreshing,
      dataLoadErrors,
      isMigrated,
      migrateLegacyData,
      dbError,
      clearDbError,
      initError,
      retryInitialization,
      isBusinessConfigured,
      completeBusinessSetup,
      settings,
      updateSettings,
      currentUserRole,
      setCurrentUserRole,
      activeBranchId,
      setActiveBranchId,
      branches,
      authorizedBranches,
      addBranch,
      updateBranch,
      deleteBranch,
      categories,
      addCategory,
      deleteCategory,
      products,
      addProduct,
      updateProduct,
      deleteProduct,
      reloadProducts,
      pendingCatalogProductId,
      setPendingCatalogProductId,
      pendingPosSelection,
      setPendingPosSelection,
      posCart,
      setPosCart,
      addProductToPosCart,
      pendingLabelSelection,
      setPendingLabelSelection,
      pendingNewProductBarcode,
      setPendingNewProductBarcode,
      pendingEditProductId,
      setPendingEditProductId,
      addProductColor,
      updateProductColor,
      deleteProductColor,
      uploadProductColorImage,
      replaceProductColorImage,
      setPrimaryProductColorImage,
      reorderProductColorImages,
      reassignProductImageColor,
      deleteProductColorImage,
      sales,
      saleReturns,
      recordSale,
      recordSaleReturn,
      quickRefundSale,
      voidSale,
      purchases,
      recordPurchase,
      updatePurchase,
      recordPurchaseReturn,
      stockMovements,
      stockAdjustments,
      stockTransfers,
      adjustStock,
      transferStock,
      recordExchangeEffects,
      customers,
      customerTransactions,
      addCustomer,
      updateCustomer,
      collectCustomerDue,
      installmentAgreements,
      installmentPayments,
      createInstallmentAgreement,
      collectInstallmentPayment,
      reverseInstallmentPayment,
      reloadInstallments,
      suppliers,
      supplierTransactions,
      addSupplier,
      updateSupplier,
      paySupplierDue,
      accounts,
      accountTransactions,
      addAccount,
      updateAccount,
      deleteAccount,
      expenses,
      addExpense,
      updateExpense,
      transferMoney,
      employees,
      addEmployee,
      updateEmployee,
      disburseSalary,
      sellers,
      addSeller,
      updateSeller,
      toggleSellerStatus,
      resetSellerPassword,
      reloadSellers,
      auditLogs,
      addAuditLog,
      roles,
      activeRoleDefinition,
      authenticatedRoleKey,
      isAuthenticatedAdmin,
      currentEmployee,
      activityLogs,
      authBlockedReason,
      clearAuthBlockedReason,
      sessionExpiredNotice,
      clearSessionExpiredNotice,
      hasPermission,
      enforcePermission,
      createStaffAccount,
      updateStaffAccount,
      changeStaffStatus,
      resetStaffAccountPassword,
      repairStaffAuthLinks,
      createCustomRole,
      updateRolePermissionsMatrix,
      deleteCustomRole,
      logUserActivity,
      reloadRbacData,
      isAdmin,
      deleteSale,
      deletePurchase,
      deleteCustomer,
      deleteSupplier,
      deleteExpense,
      deleteEmployee,
      backupData,
      restoreData,
      resetToDemoData,
      canAccess,
      comboOffers,
      comboUsageLogs,
      addComboOffer,
      updateComboOffer,
      toggleOfferStatus,
      archiveComboOffer,
      deleteComboOffer,
      reloadComboOffers,
      marketplaceOrders,
      createMarketplaceOrder,
      updateMarketplaceOrderStatus,
      reloadMarketplaceOrders,
      platformAdmin,
      isPlatformAdmin,
      platformViewActive,
      setPlatformViewActive,
      userBusinesses,
      activeMembership,
      switchBusiness,
      createNewBusinessModalOpen,
      setCreateNewBusinessModalOpen,
      activeSubscription,
      availablePlans,
      billingInstructions,
      subscriptionUsage,
      refreshSubscription,
      isBusinessSuspendedOrExpired,
      businessStatusBanner,
      checkPlanLimit,
      fetchBusinessRecord,
      updateBusinessStore,
      deleteBusinessStore,
      isSyncing,
      lastSyncAt,
      lastSyncError,
      autoSyncEnabled,
      setAutoSyncEnabled,
      isOnline,
      syncNow,
      refreshAllData,
      belowFloorApprovals,
      reloadBelowFloorApprovals,
      offlineQueue,
      pendingOfflineCount,
      isOfflineSyncing,
      syncIndicatorState,
      offlineSyncModalOpen,
      setOfflineSyncModalOpen,
      syncBannerNotice,
      dismissSyncBannerNotice,
      retryOfflineSale,
      flushOfflineSalesQueue,
      discardOfflineSale,
      clearSyncedOfflineSales,
      updateSaleDueDate,
      updateInstallmentDueDate,
      setLanguage: setGlobalLanguage,
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      user,
      session,
      activeBusinessId,
      isLoading,
      isDataRefreshing,
      dataLoadErrors,
      isMigrated,
      dbError,
      initError,
      isBusinessConfigured,
      settings,
      currentUserRole,
      activeBranchId,
      branches,
      authorizedBranches,
      categories,
      products,
      pendingCatalogProductId,
      pendingPosSelection,
      posCart,
      pendingLabelSelection,
      pendingNewProductBarcode,
      pendingEditProductId,
      sales,
      saleReturns,
      purchases,
      stockMovements,
      stockAdjustments,
      stockTransfers,
      customers,
      customerTransactions,
      installmentAgreements,
      installmentPayments,
      suppliers,
      supplierTransactions,
      accounts,
      accountTransactions,
      expenses,
      employees,
      sellers,
      auditLogs,
      roles,
      activeRoleDefinition,
      authenticatedRoleKey,
      isAuthenticatedAdmin,
      currentEmployee,
      activityLogs,
      authBlockedReason,
      sessionExpiredNotice,
      isAdmin,
      comboOffers,
      comboUsageLogs,
      marketplaceOrders,
      platformAdmin,
      isPlatformAdmin,
      platformViewActive,
      userBusinesses,
      activeMembership,
      createNewBusinessModalOpen,
      activeSubscription,
      availablePlans,
      billingInstructions,
      subscriptionUsage,
      isBusinessSuspendedOrExpired,
      businessStatusBanner,
      isSyncing,
      lastSyncAt,
      lastSyncError,
      autoSyncEnabled,
      isOnline,
      belowFloorApprovals,
      offlineQueue,
      pendingOfflineCount,
      isOfflineSyncing,
      syncIndicatorState,
      offlineSyncModalOpen,
      syncBannerNotice,
    ]
  );

  return (
    <AppContext.Provider value={contextValue}>
      {children}
    </AppContext.Provider>
  );
};

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
