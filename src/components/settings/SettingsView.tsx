import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useTheme } from '../../context/ThemeContext';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { APP_IDENTITY } from '../../config/appIdentity';
import { isSupabaseConfigured } from '../../lib/supabase';
import {
  BusinessType,
  ExpenseAllocationMethod,
  InventoryCostingMethod,
  InvoicePaperSize,
  LabelTemplateId,
  PrinterSettings,
  Sale,
  ShopSettings,
  UserRole,
} from '../../types';
import {
  clampWatermarkOpacity,
  clampWatermarkSize,
  getPrinterSettings,
  getShopLogo,
  previewInvoice,
  PrintPreviewPayload,
  savePrinterSettings,
  saveShopLogo,
} from '../../utils/printEngine';
import { PrintPreviewModal } from '../printing/PrintPreviewModal';
import { VoiceAssistantSettingsSection } from './VoiceAssistantSettingsSection';
import { belowFloorService } from '../../services/belowFloorService';
import { isValidUuid } from '../../lib/supabase';
import { isSalesmanOrCashierRole, normalizeRoleKey, roleKeyToLegacyUserRole } from '../../utils/rbacDefaults';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import { PageHeader, AlertBanner } from '../ui';
import {
  Settings,
  Save,
  Download,
  Upload,
  RotateCcw,
  Shield,
  CheckCircle2,
  Database,
  CloudUpload,
  Printer,
  Image as ImageIcon,
  Trash2,
  Info,
  Lock,
  Store,
  Plus,
  Edit3,
  ArrowRightLeft,
  RefreshCw,
  Wifi,
  WifiOff,
  SlidersHorizontal,
  AlertTriangle,
  X,
  Clock,
  Cloud,
  HardDrive,
  Eye,
  FileText,
  Globe,
  Sun,
  Moon,
  Sparkles,
  Award,
  Code2,
  Copyright,
  Bluetooth,
} from 'lucide-react';
import { BluetoothPrinterSettingsSection } from './BluetoothPrinterSettingsSection';
import { LoyaltySettingsSection } from './LoyaltySettingsSection';

type SettingsSectionTab = 'all' | 'preferences' | 'printers' | 'stores' | 'profile' | 'advanced' | 'loyalty' | 'voice' | 'sync' | 'about';

class VoiceSettingsErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <section className="bg-white dark:bg-[#101B35] rounded-xl border border-amber-200 dark:border-amber-500/30 p-4 text-xs text-amber-800 dark:text-amber-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>Voice Assistant settings are temporarily unavailable on this browser. All other settings remain active.</span>
        </section>
      );
    }
    return this.props.children;
  }
}

interface EditStoreModalState {
  businessId: string;
  name: string;
  ownerName: string;
  tagline: string;
  address: string;
  phone: string;
  email: string;
  businessType: BusinessType;
  currency: string;
  vatTaxRate: number;
  vatRegistrationNo: string;
  invoiceFormat: InvoicePaperSize;
}

export const SettingsView: React.FC = () => {
  const {
    settings,
    updateSettings,
    backupData,
    restoreData,
    resetToDemoData,
    user,
    activeBusinessId,
    migrateLegacyData,
    isMigrated,
    isAdmin,
    isAuthenticatedAdmin,
    isPlatformAdmin,
    currentUserRole,
    setCurrentUserRole,
    roles,
    hasPermission,
    userBusinesses,
    activeMembership,
    switchBusiness,
    setCreateNewBusinessModalOpen,
    fetchBusinessRecord,
    updateBusinessStore,
    deleteBusinessStore,
    branches,
    products,
    customers,
    sales,
    activeSubscription,
    isSyncing,
    lastSyncAt,
    lastSyncError,
    autoSyncEnabled,
    setAutoSyncEnabled,
    isOnline,
    syncNow,
    pendingOfflineCount,
    setOfflineSyncModalOpen,
  } = useApp();
  const { theme, setThemeMode } = useTheme();
  const actionFeedback = useActionFeedback();

  const canEditSettings =
    (isAdmin || hasPermission('application_settings', 'edit')) &&
    !isSalesmanOrCashierRole(currentUserRole);

  const canManageStores =
    isAuthenticatedAdmin ||
    isPlatformAdmin ||
    activeMembership?.roleLevel === 'OWNER' ||
    activeMembership?.roleLevel === 'ADMIN';

  const [activeSection, setActiveSection] = useState<SettingsSectionTab>('all');

  // Active Store Profile & Invoice Form State
  const [shopName, setShopName] = useState(settings.shopName);
  const [ownerName, setOwnerName] = useState(settings.ownerName || '');
  const [tagline, setTagline] = useState(settings.tagline);
  const [address, setAddress] = useState(settings.address);
  const [mobile, setMobile] = useState(settings.mobile);
  const [email, setEmail] = useState(settings.email);
  const [websiteUrl, setWebsiteUrl] = useState(settings.websiteUrl || '');
  const [marketplaceUrl, setMarketplaceUrl] = useState(settings.marketplaceUrl || '');
  const [socialMedia, setSocialMedia] = useState(settings.socialMedia || '');
  const [logoUrl, setLogoUrl] = useState<string>(() => getShopLogo(settings, activeBusinessId));
  const [vatTaxRate, setVatTaxRate] = useState<number>(settings.vatTaxRate);
  const [vatRegistrationNo, setVatRegistrationNo] = useState<string>(settings.vatRegistrationNo || '');
  const [invoiceFormat, setInvoiceFormat] = useState<InvoicePaperSize>(settings.invoiceFormat || 'thermal');
  const [businessType, setBusinessType] = useState<BusinessType>(settings.businessType);
  const [currency, setCurrency] = useState<string>(settings.currency || 'BDT (৳)');
  const [financialYear, setFinancialYear] = useState<string>(
    settings.financialYear || `${new Date().getFullYear()}-${new Date().getFullYear() + 1}`
  );
  const [inventoryCostingMethod, setInventoryCostingMethod] = useState<InventoryCostingMethod>(
    settings.inventoryCostingMethod || 'fifo'
  );
  const [expenseAllocationMethod, setExpenseAllocationMethod] = useState<ExpenseAllocationMethod>(
    settings.expenseAllocationMethod || 'units_sold'
  );
  const [defaultExpectedMonthlyUnits, setDefaultExpectedMonthlyUnits] = useState<number>(
    settings.defaultExpectedMonthlyUnits ?? 300
  );
  const [defaultTargetMarginPercent, setDefaultTargetMarginPercent] = useState<number>(
    settings.defaultTargetMarginPercent ?? 25
  );
  const [strictDiscountProtection, setStrictDiscountProtection] = useState<boolean>(
    Boolean(settings.strictDiscountProtection)
  );
  const [offlineSalesEnabled, setOfflineSalesEnabled] = useState<boolean>(
    settings.offlineSalesEnabled !== false
  );
  const [adminAuthorizationPin, setAdminAuthorizationPin] = useState<string>('');

  const [printerSettings, setPrinterSettings] = useState<PrinterSettings>(() =>
    getPrinterSettings(settings)
  );

  // Feedback & Modal States
  const [feedback, setFeedback] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [syncNotice, setSyncNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [editingStore, setEditingStore] = useState<EditStoreModalState | null>(null);
  const [loadingStoreEdit, setLoadingStoreEdit] = useState<string | null>(null);
  const [savingStoreEdit, setSavingStoreEdit] = useState(false);
  const [deleteTargetStore, setDeleteTargetStore] = useState<{
    businessId: string;
    businessName: string;
  } | null>(null);
  const [deleteConfirmInput, setDeleteConfirmInput] = useState('');
  const [deletingStore, setDeletingStore] = useState(false);
  const [confirmDemoResetOpen, setConfirmDemoResetOpen] = useState(false);
  const [invoicePreviewPayload, setInvoicePreviewPayload] = useState<PrintPreviewPayload | null>(null);

  const showFeedback = (tone: 'success' | 'error', text: string) => {
    setFeedback({ tone, text });
    setTimeout(() => {
      setFeedback(prev => (prev?.text === text ? null : prev));
    }, 4500);
  };

  useEffect(() => {
    setShopName(settings.shopName);
    setOwnerName(settings.ownerName || '');
    setTagline(settings.tagline);
    setAddress(settings.address);
    setMobile(settings.mobile);
    setEmail(settings.email);
    setWebsiteUrl(settings.websiteUrl || '');
    setMarketplaceUrl(settings.marketplaceUrl || '');
    setSocialMedia(settings.socialMedia || '');
    setLogoUrl(getShopLogo(settings, activeBusinessId));
    setVatTaxRate(settings.vatTaxRate);
    setVatRegistrationNo(settings.vatRegistrationNo || '');
    setInvoiceFormat(settings.invoiceFormat || 'thermal');
    setBusinessType(settings.businessType);
    setCurrency(settings.currency || 'BDT (৳)');
    setFinancialYear(
      settings.financialYear || `${new Date().getFullYear()}-${new Date().getFullYear() + 1}`
    );
    setInventoryCostingMethod(settings.inventoryCostingMethod || 'fifo');
    setExpenseAllocationMethod(settings.expenseAllocationMethod || 'units_sold');
    setDefaultExpectedMonthlyUnits(settings.defaultExpectedMonthlyUnits ?? 300);
    setDefaultTargetMarginPercent(settings.defaultTargetMarginPercent ?? 25);
    setStrictDiscountProtection(Boolean(settings.strictDiscountProtection));
    setOfflineSalesEnabled(settings.offlineSalesEnabled !== false);
    setAdminAuthorizationPin('');
    setPrinterSettings(getPrinterSettings(settings));
  }, [settings, activeBusinessId]);

  const storesList = useMemo(() => {
    if (userBusinesses.length > 0) return userBusinesses;
    if (!activeBusinessId && !settings.shopName) return [];
    return [
      {
        businessId: activeBusinessId || 'local-store',
        businessName: settings.shopName || 'Current Store',
        businessType: settings.businessType || 'general',
        businessStatus: 'active',
        isActive: true,
        role: currentUserRole || 'owner',
        roleLevel: 'OWNER' as const,
        membershipStatus: 'active',
        planCode: activeSubscription?.planCode || 'free_trial',
        planName: activeSubscription?.plan?.name || 'Free Trial',
        subscriptionStatus: activeSubscription?.status || ('trialing' as const),
      },
    ];
  }, [userBusinesses, activeBusinessId, settings.shopName, settings.businessType, currentUserRole, activeSubscription]);

  const handleSaveSettings = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!canEditSettings) {
      actionFeedback.showWarning('Permission denied', 'Only authorized administrators can modify settings.');
      return;
    }
    if (!shopName.trim() || !mobile.trim() || !address.trim()) {
      const msg = 'Shop name, business phone, and address are required.';
      showFeedback('error', msg);
      actionFeedback.showWarning('Required fields missing', msg);
      return;
    }
    const cleanVat = Number(vatTaxRate);
    if (!Number.isFinite(cleanVat) || cleanVat < 0 || cleanVat > 100) {
      const msg = 'VAT / Tax rate must be between 0% and 100%.';
      showFeedback('error', msg);
      actionFeedback.showWarning('Invalid VAT rate', msg);
      return;
    }

    const cleanPin = adminAuthorizationPin.trim();
    if (cleanPin && cleanPin.length < 4) {
      const msg = 'Admin Override PIN must be at least 4 characters.';
      showFeedback('error', msg);
      actionFeedback.showWarning('Invalid Override PIN', msg);
      return;
    }

    const syncedPrinter: PrinterSettings = {
      ...printerSettings,
      invoicePaperSize: invoiceFormat,
      invoiceShowHeaderLogo: printerSettings.invoiceShowHeaderLogo !== false,
      invoiceShowWatermark: printerSettings.invoiceShowWatermark !== false,
      invoiceWatermarkSize: clampWatermarkSize(printerSettings.invoiceWatermarkSize),
      invoiceWatermarkOpacity: clampWatermarkOpacity(printerSettings.invoiceWatermarkOpacity),
    };

    const currentPrinter = getPrinterSettings(settings);
    const currentLogo = getShopLogo(settings, activeBusinessId);
    const normalizedFY = settings.financialYear || `${new Date().getFullYear()}-${new Date().getFullYear() + 1}`;
    const hasNoChanges =
      !cleanPin &&
      shopName.trim() === (settings.shopName || '').trim() &&
      ownerName.trim() === (settings.ownerName || '').trim() &&
      tagline.trim() === (settings.tagline || '').trim() &&
      address.trim() === (settings.address || '').trim() &&
      mobile.trim() === (settings.mobile || '').trim() &&
      email.trim() === (settings.email || '').trim() &&
      websiteUrl.trim() === (settings.websiteUrl || '').trim() &&
      marketplaceUrl.trim() === (settings.marketplaceUrl || '').trim() &&
      socialMedia.trim() === (settings.socialMedia || '').trim() &&
      logoUrl === currentLogo &&
      cleanVat === Number(settings.vatTaxRate) &&
      vatRegistrationNo.trim() === (settings.vatRegistrationNo || '').trim() &&
      invoiceFormat === (settings.invoiceFormat || 'thermal') &&
      businessType === settings.businessType &&
      (currency.trim() || 'BDT (৳)') === (settings.currency || 'BDT (৳)') &&
      financialYear.trim() === normalizedFY.trim() &&
      inventoryCostingMethod === (settings.inventoryCostingMethod || 'fifo') &&
      expenseAllocationMethod === (settings.expenseAllocationMethod || 'units_sold') &&
      Math.max(1, Number(defaultExpectedMonthlyUnits) || 300) === (settings.defaultExpectedMonthlyUnits ?? 300) &&
      Math.max(0, Number(defaultTargetMarginPercent) || 0) === (settings.defaultTargetMarginPercent ?? 25) &&
      strictDiscountProtection === Boolean(settings.strictDiscountProtection) &&
      offlineSalesEnabled === (settings.offlineSalesEnabled !== false) &&
      JSON.stringify(syncedPrinter) === JSON.stringify(currentPrinter);

    if (hasNoChanges) {
      showFeedback('success', 'Settings are already up to date.');
      return;
    }

    savePrinterSettings(syncedPrinter);
    saveShopLogo(logoUrl, activeBusinessId);

    const result = await actionFeedback.runAction({
      actionKey: 'settings:save',
      loadingTitle: 'Saving settings...',
      loadingMessage: 'Updating store profile, tax, and printer preferences.',
      successTitle: 'Settings Saved',
      successMessage: 'Settings saved and synchronized cleanly.',
      errorTitle: 'Failed to save settings',
      onRetry: () => handleSaveSettings(),
      action: async () => {
        let hasPinAfterSave = Boolean(settings.hasAdminOverridePin || cleanPin);
        if (isSupabaseConfigured && isValidUuid(activeBusinessId)) {
          const res = await belowFloorService.saveProtectionSettings(activeBusinessId, {
            strictDiscountProtection,
            offlineSalesEnabled,
            overridePin: cleanPin || undefined,
          });
          if (res) {
            hasPinAfterSave = res.hasAdminOverridePin;
          }
        }

        await updateSettings({
          shopName: shopName.trim(),
          ownerName: ownerName.trim(),
          tagline: tagline.trim(),
          address: address.trim(),
          mobile: mobile.trim(),
          email: email.trim(),
          websiteUrl: websiteUrl.trim(),
          marketplaceUrl: marketplaceUrl.trim(),
          socialMedia: socialMedia.trim(),
          logoUrl,
          vatTaxRate: cleanVat,
          vatRegistrationNo: vatRegistrationNo.trim(),
          invoiceFormat,
          businessType,
          currency: currency.trim() || 'BDT (৳)',
          financialYear: financialYear.trim(),
          inventoryCostingMethod,
          expenseAllocationMethod,
          defaultExpectedMonthlyUnits: Math.max(1, Number(defaultExpectedMonthlyUnits) || 300),
          defaultTargetMarginPercent: Math.max(0, Number(defaultTargetMarginPercent) || 0),
          strictDiscountProtection,
          offlineSalesEnabled,
          hasAdminOverridePin: hasPinAfterSave,
          ...(!isSupabaseConfigured && cleanPin ? { adminAuthorizationPin: cleanPin } : {}),
          printerSettings: syncedPrinter,
        });
      },
    });

    if (result.ok) {
      setAdminAuthorizationPin('');
      setPrinterSettings(syncedPrinter);
      showFeedback('success', 'Settings saved and synchronized.');
    } else if (!result.skippedDuplicate) {
      showFeedback('error', result.error || 'Failed to save settings to database.');
    }
  };

  const handleOpenInvoicePreview = () => {
    const draftPrinter: PrinterSettings = {
      ...printerSettings,
      invoicePaperSize: invoiceFormat,
      invoiceShowHeaderLogo: printerSettings.invoiceShowHeaderLogo !== false,
      invoiceShowWatermark: printerSettings.invoiceShowWatermark !== false,
      invoiceWatermarkSize: clampWatermarkSize(printerSettings.invoiceWatermarkSize),
      invoiceWatermarkOpacity: clampWatermarkOpacity(printerSettings.invoiceWatermarkOpacity),
    };

    const previewSettingsObj: ShopSettings = {
      ...settings,
      shopName: shopName.trim() || settings.shopName || 'PROTIVA Store',
      ownerName: ownerName.trim(),
      tagline: tagline.trim(),
      address: address.trim() || settings.address,
      mobile: mobile.trim() || settings.mobile,
      email: email.trim(),
      logoUrl,
      vatTaxRate: Number.isFinite(Number(vatTaxRate)) ? Number(vatTaxRate) : settings.vatTaxRate,
      vatRegistrationNo: vatRegistrationNo.trim(),
      invoiceFormat,
      printerSettings: draftPrinter,
    };

    const sampleSale: Sale = sales[0] || {
      id: 'preview-sample-sale',
      invoiceNumber: 'INV-PREVIEW-001',
      date: new Date().toISOString(),
      customerName: 'Walk-in Customer',
      customerMobile: '+880 1700-000000',
      items: [
        {
          productId: 'sample-1',
          productName: 'Premium Cotton Polo Shirt',
          sku: 'POLO-M-NVY',
          variantDetails: 'Navy / M',
          quantity: 2,
          purchasePrice: 550,
          unitPrice: 850,
          discount: 0,
          total: 1700,
        },
        {
          productId: 'sample-2',
          productName: 'Classic Chino Pant',
          sku: 'CHNO-32-KHK',
          variantDetails: 'Khaki / 32',
          quantity: 1,
          purchasePrice: 780,
          unitPrice: 1200,
          discount: 100,
          total: 1100,
        },
      ],
      subtotal: 2900,
      discount: 100,
      vatTaxRate: previewSettingsObj.vatTaxRate || 0,
      vatTaxAmount: Math.round((2800 * (previewSettingsObj.vatTaxRate || 0)) / 100),
      total: 2800 + Math.round((2800 * (previewSettingsObj.vatTaxRate || 0)) / 100),
      paid: 2800 + Math.round((2800 * (previewSettingsObj.vatTaxRate || 0)) / 100),
      due: 0,
      paymentMethod: 'cash',
      payments: [
        {
          method: 'cash',
          amount: 2800 + Math.round((2800 * (previewSettingsObj.vatTaxRate || 0)) / 100),
        },
      ],
      servedBy: ownerName.trim() || 'Cashier',
      branchId: branches[0]?.id || 'main',
      status: 'paid',
    };

    const previewBranch = branches.find((b) => b.id === sampleSale.branchId) || branches[0] || null;
    const payload = previewInvoice(sampleSale, previewSettingsObj, invoiceFormat, previewBranch);
    setInvoicePreviewPayload(payload);
    actionFeedback.showInfo('Preview ready', `${invoiceFormat.toUpperCase()} invoice preview opened.`);
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1024 * 1024 * 2) {
      const msg = 'Please select a logo image smaller than 2MB.';
      showFeedback('error', msg);
      actionFeedback.showWarning('Logo file too large', msg);
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 240;
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.width * scale));
        canvas.height = Math.max(1, Math.round(img.height * scale));
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          setLogoUrl(canvas.toDataURL('image/png', 0.9));
        } else if (typeof reader.result === 'string') {
          setLogoUrl(reader.result);
        }
      };
      if (typeof reader.result === 'string') {
        img.src = reader.result;
      }
    };
    reader.readAsDataURL(file);
  };

  const handleOpenEditStore = async (businessId: string) => {
    setLoadingStoreEdit(businessId);
    try {
      const record = await fetchBusinessRecord(businessId);
      setEditingStore({
        businessId,
        name: String(record?.name || ''),
        ownerName: String(record?.owner_name || ''),
        tagline: String(record?.tagline || ''),
        address: String(record?.address || ''),
        phone: String(record?.phone || ''),
        email: String(record?.email || ''),
        businessType: (record?.business_type as BusinessType) || 'general',
        currency: String(record?.currency || 'BDT (৳)'),
        vatTaxRate: Number(record?.vat_tax_rate || 0),
        vatRegistrationNo: String(record?.vat_registration_no || ''),
        invoiceFormat: (record?.invoice_format as InvoicePaperSize) || 'thermal',
      });
    } catch (err: any) {
      showFeedback('error', err?.message || 'Unable to load store details for editing.');
    } finally {
      setLoadingStoreEdit(null);
    }
  };

  const handleSaveEditedStore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStore) return;
    setSavingStoreEdit(true);
    try {
      await updateBusinessStore(editingStore.businessId, {
        name: editingStore.name,
        ownerName: editingStore.ownerName,
        tagline: editingStore.tagline,
        address: editingStore.address,
        phone: editingStore.phone,
        email: editingStore.email,
        businessType: editingStore.businessType,
        currency: editingStore.currency,
        vatTaxRate: editingStore.vatTaxRate,
        vatRegistrationNo: editingStore.vatRegistrationNo,
        invoiceFormat: editingStore.invoiceFormat,
      });
      setEditingStore(null);
      showFeedback('success', `Store "${editingStore.name.trim()}" updated successfully.`);
      actionFeedback.showSuccess('Store Updated', `Updated "${editingStore.name.trim()}".`);
    } catch (err: any) {
      const msg = err?.message || 'Failed to update store.';
      showFeedback('error', msg);
      actionFeedback.showError('Store update failed', msg);
    } finally {
      setSavingStoreEdit(false);
    }
  };

  const handleConfirmDeleteStore = async () => {
    if (!deleteTargetStore) return;
    if (deleteConfirmInput.trim() !== deleteTargetStore.businessName.trim()) {
      const msg = 'Store name did not match. Deletion cancelled.';
      showFeedback('error', msg);
      actionFeedback.showWarning('Confirmation mismatch', msg);
      return;
    }
    setDeletingStore(true);
    const loadingId = actionFeedback.showLoading('Deleting store...', deleteTargetStore.businessName);
    try {
      const removedName = deleteTargetStore.businessName;
      await deleteBusinessStore(deleteTargetStore.businessId);
      setDeleteTargetStore(null);
      setDeleteConfirmInput('');
      showFeedback('success', `Store "${removedName}" has been removed.`);
      actionFeedback.showSuccess('Store Deleted', `Removed "${removedName}".`, loadingId);
    } catch (err: any) {
      const msg = err?.message || 'Unable to delete store.';
      showFeedback('error', msg);
      actionFeedback.showError('Delete store failed', msg, { id: loadingId });
    } finally {
      setDeletingStore(false);
    }
  };

  const handleDownloadBackup = () => {
    const jsonStr = backupData();
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `amar-dokan-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showFeedback('success', 'JSON backup downloaded.');
    actionFeedback.showSuccess('Backup Exported', 'Full store JSON backup downloaded.');
  };

  const handleRestoreFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (event) => {
      const content = event.target?.result as string;
      if (content) {
        const success = restoreData(content);
        if (success) {
          showFeedback('success', 'Backup restored successfully.');
          actionFeedback.showSuccess('Backup Restored', 'Store records imported from JSON backup.');
        } else {
          showFeedback('error', 'Invalid backup JSON file.');
          actionFeedback.showError('Invalid backup file', 'Selected JSON file is corrupted or unsupported.');
        }
      }
    };
    reader.readAsText(file);
  };

  const handleSyncNow = async () => {
    if (!isOnline) {
      actionFeedback.showWarning('Offline', 'Connect to internet before running cloud sync.');
      return;
    }
    setSyncNotice(null);
    const loadingId = actionFeedback.showLoading('Syncing cloud data...', 'Synchronizing multi-device records with Supabase.');
    const res = await syncNow();
    setSyncNotice({
      tone: res.success ? 'success' : 'error',
      text: res.message,
    });
    if (res.success) {
      actionFeedback.dismiss(loadingId);
    } else {
      actionFeedback.showError('Cloud Sync Failed', res.message, { id: loadingId, onRetry: handleSyncNow });
    }
  };

  const formattedLastSync = useMemo(() => {
    if (!lastSyncAt) return 'Not synced yet in this session';
    try {
      return new Date(lastSyncAt).toLocaleString();
    } catch {
      return lastSyncAt;
    }
  }, [lastSyncAt]);

  const showPreferencesSection = activeSection === 'all' || activeSection === 'preferences';
  const showPrintersSection = activeSection === 'all' || activeSection === 'printers';
  const showStoresSection = activeSection === 'all' || activeSection === 'stores';
  const showProfileSection = activeSection === 'all' || activeSection === 'profile';
  const showAdvancedSection = activeSection === 'all' || activeSection === 'advanced';
  const showLoyaltySection = activeSection === 'all' || activeSection === 'loyalty';
  const showVoiceSection = activeSection === 'all' || activeSection === 'voice';
  const showSyncSection = activeSection === 'all' || activeSection === 'sync';
  const showAboutSection = activeSection === 'all' || activeSection === 'about';

  const normalizedRole = normalizeRoleKey(currentUserRole);

  const settingsTabs: {
    id: SettingsSectionTab;
    label: string;
    icon: React.ReactNode;
  }[] = [
    {
      id: 'all',
      label: 'All Settings',
      icon: <Module2DIcon moduleId="settings" size={18} />,
    },
    {
      id: 'preferences',
      label: 'Preferences & Access',
      icon: (
        <SlidersHorizontal
          className={`w-4 h-4 ${activeSection === 'preferences' ? 'text-white' : 'text-sky-500'}`}
        />
      ),
    },
    {
      id: 'printers',
      label: 'Printer Settings',
      icon: (
        <Bluetooth
          className={`w-4 h-4 ${activeSection === 'printers' ? 'text-white' : 'text-[#087F8C] dark:text-[#5EEAD4]'}`}
        />
      ),
    },
    {
      id: 'stores',
      label: 'Business & Stores',
      icon: <Module2DIcon moduleId="store-info" size={18} />,
    },
    {
      id: 'profile',
      label: 'Store Profile & Invoice',
      icon: <Module2DIcon moduleId="invoice" size={18} />,
    },
    {
      id: 'advanced',
      label: 'Advanced Settings',
      icon: <Module2DIcon moduleId="pricing-calculator" size={18} />,
    },
    {
      id: 'loyalty',
      label: 'Customer Loyalty',
      icon: <Module2DIcon moduleId="loyalty" size={18} />,
    },
    {
      id: 'voice',
      label: 'Voice Assistant',
      icon: <Module2DIcon moduleId="voice-assistant" size={18} />,
    },
    {
      id: 'sync',
      label: 'Cloud Sync & Backup',
      icon: <Module2DIcon moduleId="activity-center" size={18} />,
    },
    {
      id: 'about',
      label: 'About PROTIVA',
      icon: (
        <Info
          className={`w-4 h-4 ${activeSection === 'about' ? 'text-white' : 'text-[#087F8C] dark:text-[#D6AD60]'}`}
        />
      ),
    },
  ];

  return (
    <div className="space-y-6 max-w-5xl mx-auto">
      <PageHeader
        moduleId="settings"
        breadcrumbs={[
          { label: 'System' },
          { label: 'Settings & Control Center' },
        ]}
        title="Settings & Store Control Center"
        subtitle="Manage appearance, language, user access roles, multi-store accounts, invoice headers, and cloud sync."
        actions={
          feedback ? (
            <AlertBanner
              tone={feedback.tone === 'success' ? 'success' : 'danger'}
              message={feedback.text}
              className="py-2 px-3"
            />
          ) : undefined
        }
      >
        <div
          data-testid="settings-tabs-bar"
          className="flex flex-wrap items-center gap-2 p-1.5 bg-[#EFF6FF]/75 dark:bg-[#0B1428] rounded-[12px] border border-[#DCE6F5] dark:border-[#243B70]"
        >
          {settingsTabs.map(tab => {
            const isActive = activeSection === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveSection(tab.id)}
                aria-pressed={isActive}
                className={`inline-flex items-center gap-2 px-3.5 py-2 min-h-[40px] text-xs font-bold rounded-[10px] border transition-all whitespace-nowrap cursor-pointer ${
                  isActive
                    ? 'bg-[#1D4ED8] text-white border-[#1D4ED8] shadow-xs'
                    : 'bg-white dark:bg-[#101B3F] text-[#475569] dark:text-slate-200 border-[#DCE6F5] dark:border-[#243B70] hover:bg-[#EFF6FF] dark:hover:bg-[#172855] hover:border-[#BFDBFE]'
                }`}
              >
                <span className={`shrink-0 flex items-center justify-center ${isActive ? 'brightness-110' : ''}`}>
                  {tab.icon}
                </span>
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </PageHeader>

      {/* SECTION 0: PREFERENCES, LOCALIZATION, APPEARANCE & ACCESS MANAGEMENT */}
      {showPreferencesSection && (
        <section
          data-testid="settings-preferences-section"
          className="ptv-card p-5 space-y-5 text-xs"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-[#DCE6F5] dark:border-[#243B70]">
            <div>
              <h3 className="text-sm font-bold text-[#0F172A] dark:text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#1D4ED8] dark:text-[#22D3EE]" />
                <span>Preferences, Language, Appearance &amp; Access Control</span>
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Configure display language, theme mode, and active access role.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* 1. Language & Localization */}
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B1428] border border-slate-200 dark:border-[#1F3158] space-y-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0">
                  <Globe className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="font-bold text-slate-900 dark:text-white text-xs">
                    Language &amp; Localization
                  </h4>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Choose English or বাংলা interface
                  </p>
                </div>
              </div>

              <div className="space-y-2">
                <span className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  Display Language
                </span>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => updateSettings({ language: 'en' })}
                    className={`min-h-[40px] px-3 py-2 rounded-lg text-xs font-bold border transition-all cursor-pointer ${
                      (settings.language || 'en') === 'en'
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                        : 'bg-white dark:bg-[#101B35] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-[#1F3158] hover:bg-emerald-50 hover:border-emerald-300'
                    }`}
                  >
                    English
                  </button>
                  <button
                    type="button"
                    onClick={() => updateSettings({ language: 'bn' })}
                    className={`min-h-[40px] px-3 py-2 rounded-lg text-xs font-bold border transition-all cursor-pointer ${
                      settings.language === 'bn'
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                        : 'bg-white dark:bg-[#101B35] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-[#1F3158] hover:bg-emerald-50 hover:border-emerald-300'
                    }`}
                  >
                    বাংলা
                  </button>
                </div>
              </div>
            </div>

            {/* 2. Appearance & Theme */}
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B1428] border border-slate-200 dark:border-[#1F3158] space-y-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                  {theme === 'dark' ? <Moon className="w-4 h-4" /> : <Sun className="w-4 h-4" />}
                </div>
                <div>
                  <h4 className="font-bold text-slate-900 dark:text-white text-xs">
                    Appearance &amp; Theme
                  </h4>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Choose Light or Dark interface mode
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setThemeMode('light')}
                  className={`min-h-[44px] flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold border transition-all cursor-pointer ${
                    theme === 'light'
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                      : 'bg-white dark:bg-[#101B35] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-[#1F3158] hover:bg-emerald-50 hover:border-emerald-300'
                  }`}
                >
                  <Sun className="w-4 h-4" />
                  <span>Light Mode</span>
                </button>
                <button
                  type="button"
                  onClick={() => setThemeMode('dark')}
                  className={`min-h-[44px] flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold border transition-all cursor-pointer ${
                    theme === 'dark'
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                      : 'bg-white dark:bg-[#101B35] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-[#1F3158] hover:bg-emerald-50 hover:border-emerald-300'
                  }`}
                >
                  <Moon className="w-4 h-4" />
                  <span>Dark Mode</span>
                </button>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                Theme preference is saved automatically on this device without refreshing your workspace.
              </p>
            </div>

            {/* 3. User & Access Management */}
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B1428] border border-slate-200 dark:border-[#1F3158] space-y-3">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                  <Shield className="w-4 h-4" />
                </div>
                <div>
                  <h4 className="font-bold text-slate-900 dark:text-white text-xs">
                    User &amp; Access Role
                  </h4>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Active workspace permissions
                  </p>
                </div>
              </div>

              {isAuthenticatedAdmin ? (
                <div className="space-y-1.5">
                  <label
                    htmlFor="settings-role-selector"
                    className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                  >
                    Active Access Role / Preview
                  </label>
                  <select
                    id="settings-role-selector"
                    aria-label="Select User Role in Settings"
                    value={normalizedRole}
                    onChange={(e) => {
                      const nextRole = roleKeyToLegacyUserRole(e.target.value) as UserRole;
                      setCurrentUserRole(nextRole);
                    }}
                    className="w-full min-h-[42px] px-3 py-2 rounded-lg border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#101B35] text-slate-900 dark:text-white font-semibold cursor-pointer"
                  >
                    {roles.map(r => (
                      <option key={r.id} value={r.roleKey}>
                        {r.name}
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Switch role view safely to test staff permissions.
                  </p>
                </div>
              ) : (
                <div className="p-3 rounded-lg bg-white dark:bg-[#101B35] border border-slate-200 dark:border-[#1F3158] flex items-center gap-2 text-slate-700 dark:text-slate-200">
                  <Lock className="w-4 h-4 text-[#FF9D32] shrink-0" />
                  <div className="min-w-0">
                    <div className="font-bold truncate">
                      {roles.find(r => r.roleKey === normalizedRole)?.name || currentUserRole}
                    </div>
                    <div className="text-[10.5px] text-slate-500 dark:text-slate-400">
                      Role is enforced by Store Administrator
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* SECTION A: BUSINESS & STORE MANAGEMENT */}
      {showStoresSection && (
        <section className="bg-white dark:bg-[#101B35] rounded-xl border border-slate-200 dark:border-[#1F3158] p-5 space-y-5 text-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-[#1F3158]">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Store className="w-4 h-4 text-[#D6AD60]" />
                <span>A. Business &amp; Store Management</span>
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Switch active store, create additional shops, edit store details, or remove unused stores.
              </p>
            </div>

            {canManageStores && (
              <button
                type="button"
                onClick={() => setCreateNewBusinessModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#087F8C] hover:bg-[#066974] text-white font-bold text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Add New Store</span>
              </button>
            )}
          </div>

          {/* Active Store Information Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 min-[1200px]:grid-cols-4 gap-4 py-3 border-b border-slate-200 dark:border-[#1F3158]">
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Active Store</div>
              <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5 truncate">
                {settings.shopName || 'Unconfigured Store'}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 capitalize">
                {settings.businessType} · {branches.length} branch{branches.length === 1 ? '' : 'es'}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Owner &amp; Contact</div>
              <div className="text-sm font-semibold text-slate-900 dark:text-white mt-0.5 truncate">
                {settings.ownerName || user?.user_metadata?.full_name || 'Store Owner'}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono-num truncate">
                {settings.mobile || 'No phone'}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Store Location &amp; Currency</div>
              <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 mt-0.5 truncate">
                {settings.address || 'No address set'}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono-num">
                {settings.currency || 'BDT (৳)'} · FY {settings.financialYear || `${new Date().getFullYear()}-${new Date().getFullYear() + 1}`}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Plan &amp; Business ID</div>
              <div className="text-sm font-bold text-[#087F8C] dark:text-[#D6AD60] mt-0.5">
                {activeSubscription?.plan?.name || activeMembership?.planName || 'Free Trial'}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono truncate">
                {activeBusinessId || 'local-session'}
              </div>
            </div>
          </div>

          {/* Manage Stores Table */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h4 className="text-xs font-bold text-slate-800 dark:text-slate-200">
                Manage Stores ({storesList.length})
              </h4>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Active store switches workspace data immediately
              </span>
            </div>

            {storesList.length === 0 ? (
              <div className="py-8 text-center text-slate-500 dark:text-slate-400 border border-dashed border-slate-200 dark:border-[#1F3158] rounded-xl">
                <p className="font-semibold">No stores found in this account yet.</p>
                {canManageStores && (
                  <button
                    type="button"
                    onClick={() => setCreateNewBusinessModalOpen(true)}
                    className="mt-3 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#087F8C] text-white font-semibold cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Create Your First Store</span>
                  </button>
                )}
              </div>
            ) : (
              <>
                {/* Mobile Store Cards (<768px) */}
                <div className="md:hidden space-y-2.5">
                  {storesList.map(store => {
                    const isCurrent = store.businessId === activeBusinessId || (!activeBusinessId && storesList.length === 1);
                    const ownerOrAdmin =
                      isPlatformAdmin ||
                      store.roleLevel === 'OWNER' ||
                      store.roleLevel === 'ADMIN' ||
                      store.role.toLowerCase() === 'owner' ||
                      store.role.toLowerCase() === 'admin';
                    const canDeleteThis = isSupabaseConfigured && ownerOrAdmin && storesList.length > 1;

                    return (
                      <div
                        key={store.businessId}
                        className={`p-3.5 rounded-xl border space-y-2.5 text-xs ${
                          isCurrent
                            ? 'bg-[#087F8C]/5 dark:bg-[#087F8C]/10 border-[#087F8C]/40'
                            : 'bg-slate-50/70 dark:bg-[#0B1428] border-slate-200 dark:border-[#1F3158]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="font-bold text-slate-900 dark:text-white">{store.businessName}</span>
                              {isCurrent && (
                                <span className="text-[10px] font-bold text-[#087F8C] dark:text-[#5EEAD4]">· Active</span>
                              )}
                            </div>
                            <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate">
                              {store.businessId}
                            </div>
                          </div>
                          <span
                            className={`capitalize font-bold text-[11px] shrink-0 ${
                              store.businessStatus === 'suspended'
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-emerald-600 dark:text-emerald-400'
                            }`}
                          >
                            {store.businessStatus || 'active'}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-300">
                          <span className="capitalize">
                            {store.businessType} · <strong>{store.roleLevel || store.role}</strong>
                          </span>
                          <span className="font-semibold text-slate-800 dark:text-slate-200">
                            {store.planName || store.planCode || 'Free Trial'}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          {isCurrent ? (
                            <span className="px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30 font-semibold text-[11px]">
                              Active Store
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => switchBusiness(store.businessId)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#101B35] hover:bg-[#1B2C52] text-white border border-slate-700 font-semibold text-[11px] cursor-pointer"
                            >
                              <ArrowRightLeft className="w-3 h-3 text-[#D6AD60]" />
                              <span>Switch Active Store</span>
                            </button>
                          )}
                          {ownerOrAdmin && (
                            <button
                              type="button"
                              onClick={() => handleOpenEditStore(store.businessId)}
                              disabled={loadingStoreEdit === store.businessId}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#162344] text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-[#2A3F6D] font-semibold text-[11px] cursor-pointer disabled:opacity-60"
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>{loadingStoreEdit === store.businessId ? 'Loading...' : 'Edit Store'}</span>
                            </button>
                          )}
                          {ownerOrAdmin && (
                            <button
                              type="button"
                              disabled={!canDeleteThis}
                              onClick={() => {
                                setDeleteTargetStore({
                                  businessId: store.businessId,
                                  businessName: store.businessName,
                                });
                                setDeleteConfirmInput('');
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-500/30 font-semibold text-[11px] cursor-pointer disabled:opacity-45"
                            >
                              <Trash2 className="w-3 h-3" />
                              <span>Delete</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="hidden md:block overflow-x-auto border border-slate-200 dark:border-[#1F3158] rounded-xl">
                  <table className="w-full text-left border-collapse min-w-[640px]">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-[#0B1428] border-b border-slate-200 dark:border-[#1F3158] text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                      <th className="py-2.5 px-3.5">Store Name</th>
                      <th className="py-2.5 px-3.5">Category &amp; Role</th>
                      <th className="py-2.5 px-3.5">Subscription &amp; Status</th>
                      <th className="py-2.5 px-3.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-[#1F3158]">
                    {storesList.map(store => {
                      const isCurrent = store.businessId === activeBusinessId || (!activeBusinessId && storesList.length === 1);
                      const ownerOrAdmin =
                        isPlatformAdmin ||
                        store.roleLevel === 'OWNER' ||
                        store.roleLevel === 'ADMIN' ||
                        store.role.toLowerCase() === 'owner' ||
                        store.role.toLowerCase() === 'admin';
                      const canDeleteThis = isSupabaseConfigured && ownerOrAdmin && storesList.length > 1;

                      return (
                        <tr
                          key={store.businessId}
                          className={`transition-colors ${
                            isCurrent
                              ? 'bg-[#087F8C]/5 dark:bg-[#087F8C]/10'
                              : 'hover:bg-slate-50 dark:hover:bg-[#162344]/60'
                          }`}
                        >
                          <td className="py-3 px-3.5">
                            <div className="flex items-center gap-2">
                              <span className="font-bold text-slate-900 dark:text-white">
                                {store.businessName}
                              </span>
                              {isCurrent && (
                                <span className="text-[11px] font-bold text-[#087F8C] dark:text-[#5EEAD4]">
                                  · Active
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate max-w-[230px]">
                              {store.businessId}
                            </div>
                          </td>

                          <td className="py-3 px-3.5 text-slate-700 dark:text-slate-300">
                            <span className="capitalize font-medium">{store.businessType}</span>
                            <span className="mx-1.5 text-slate-400">·</span>
                            <span className="font-semibold">{store.roleLevel || store.role}</span>
                          </td>

                          <td className="py-3 px-3.5 text-slate-700 dark:text-slate-300">
                            <span className="font-semibold">{store.planName || store.planCode || 'Free Trial'}</span>
                            <span className="mx-1.5 text-slate-400">·</span>
                            <span
                              className={`capitalize font-semibold ${
                                store.businessStatus === 'suspended'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-emerald-600 dark:text-emerald-400'
                              }`}
                            >
                              {store.businessStatus || 'active'}
                            </span>
                          </td>

                          <td className="py-3 px-3.5">
                            <div className="flex items-center justify-end gap-2">
                              {isCurrent ? (
                                <span className="px-2.5 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-500/30 font-semibold text-[11px] whitespace-nowrap">
                                  Active Store
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => switchBusiness(store.businessId)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#101B35] hover:bg-[#1B2C52] text-white border border-slate-700 font-semibold text-[11px] transition-colors whitespace-nowrap cursor-pointer"
                                >
                                  <ArrowRightLeft className="w-3 h-3 text-[#D6AD60]" />
                                  <span>Switch Active Store</span>
                                </button>
                              )}

                              {ownerOrAdmin && (
                                <button
                                  type="button"
                                  onClick={() => handleOpenEditStore(store.businessId)}
                                  disabled={loadingStoreEdit === store.businessId}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-[#162344] hover:bg-slate-200 dark:hover:bg-[#1F3158] text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-[#2A3F6D] font-semibold text-[11px] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
                                >
                                  <Edit3 className="w-3 h-3" />
                                  <span>{loadingStoreEdit === store.businessId ? 'Loading...' : 'Edit Store'}</span>
                                </button>
                              )}

                              {ownerOrAdmin && (
                                <button
                                  type="button"
                                  disabled={!canDeleteThis}
                                  title={
                                    !isSupabaseConfigured
                                      ? 'Store deletion requires Supabase cloud mode'
                                      : storesList.length <= 1
                                      ? 'At least one store must remain active'
                                      : `Delete ${store.businessName}`
                                  }
                                  onClick={() => {
                                    setDeleteTargetStore({
                                      businessId: store.businessId,
                                      businessName: store.businessName,
                                    });
                                    setDeleteConfirmInput('');
                                  }}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 dark:hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 border border-rose-200 dark:border-rose-500/30 font-semibold text-[11px] transition-colors whitespace-nowrap cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>Delete</span>
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
              </>
            )}
          </div>
        </section>
      )}

      {/* STORE PROFILE + ADVANCED CONFIGURATION FORM */}
      {(showProfileSection || showAdvancedSection) && (
        <form
          onSubmit={handleSaveSettings}
          className="bg-white dark:bg-[#101B35] rounded-xl border border-slate-200 dark:border-[#1F3158] p-5 space-y-6 text-xs"
        >
          {showProfileSection && (
            <div className="space-y-4">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white pb-2 border-b border-slate-200 dark:border-[#1F3158]">
                1. Active Store Profile &amp; Invoice Header
              </h3>

              {/* Fixed Software / Application Identity (Read-Only) */}
              <div className="p-3 bg-slate-50 dark:bg-[#0B1428] border border-slate-200 dark:border-[#1F3158] rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  <div className="w-8 h-8 rounded-lg bg-emerald-100 dark:bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0 mt-0.5">
                    <Lock className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        Application Identity (Fixed Software Brand · Read-Only)
                      </span>
                    </div>
                    <div className="text-sm font-bold text-slate-900 dark:text-white mt-0.5">
                      {APP_IDENTITY.name}
                      <span className="text-xs font-medium text-slate-500 dark:text-slate-400 ml-2">
                        · {APP_IDENTITY.subtitle}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Software branding stays permanently fixed and independent from your editable shop profile below.
                    </p>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Shop / Business Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={shopName}
                    onChange={(e) => setShopName(e.target.value)}
                    placeholder="e.g. Style Zone & Accessories"
                    className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg font-medium"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Owner / Contact Person
                  </label>
                  <input
                    type="text"
                    value={ownerName}
                    onChange={(e) => setOwnerName(e.target.value)}
                    placeholder="e.g. Md. Rahman"
                    className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Business Tagline
                  </label>
                  <input
                    type="text"
                    value={tagline}
                    onChange={(e) => setTagline(e.target.value)}
                    placeholder="e.g. Quality Fashion & Lifestyle Store"
                    className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Business Phone *
                  </label>
                  <input
                    type="text"
                    required
                    value={mobile}
                    onChange={(e) => setMobile(e.target.value)}
                    className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg font-mono"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Business Email / Gmail
                  </label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="shop@gmail.com"
                    className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Business Address *
                  </label>
                  <input
                    type="text"
                    required
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Website URL (Optional · Posters)
                  </label>
                  <input
                    type="url"
                    value={websiteUrl}
                    onChange={(e) => setWebsiteUrl(e.target.value)}
                    placeholder="https://yourshop.com"
                    className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Marketplace URL (Optional · Combo QR Codes &amp; Links)
                  </label>
                  <input
                    type="url"
                    value={marketplaceUrl}
                    onChange={(e) => setMarketplaceUrl(e.target.value)}
                    placeholder="https://shop.yourbrand.com"
                    className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
                  />
                </div>

                <div className="md:col-span-2">
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Social Media Page / Handle (Optional · Posters)
                  </label>
                  <input
                    type="text"
                    value={socialMedia}
                    onChange={(e) => setSocialMedia(e.target.value)}
                    placeholder="e.g. fb.com/yourshop or @yourshop"
                    className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
                  />
                </div>

                {/* Business Logo Upload / URL */}
                <div className="md:col-span-2 p-3.5 bg-slate-50 dark:bg-[#0B1428] border border-slate-200 dark:border-[#1F3158] rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-14 h-14 rounded-lg bg-white dark:bg-[#101B35] border border-slate-200 dark:border-[#1F3158] flex items-center justify-center overflow-hidden shrink-0">
                      {logoUrl ? (
                        <img src={logoUrl} alt="Business Logo" className="max-w-full max-h-full object-contain" />
                      ) : (
                        <ImageIcon className="w-6 h-6 text-slate-300 dark:text-slate-600" />
                      )}
                    </div>
                    <div>
                      <div className="font-bold text-slate-800 dark:text-slate-100">
                        Business Logo (Dashboard, Invoices, Statements &amp; Labels)
                      </div>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400">
                        Upload your shop logo (PNG/JPG/WEBP) or clear for text-only business headers.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <label className="px-3 py-1.5 bg-white dark:bg-[#162344] hover:bg-slate-100 dark:hover:bg-[#1F3158] border border-slate-300 dark:border-[#2A3F6D] rounded-lg font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                      Upload Logo
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/svg+xml"
                        onChange={handleLogoUpload}
                        className="hidden"
                      />
                    </label>
                    {logoUrl && (
                      <button
                        type="button"
                        onClick={() => setLogoUrl('')}
                        className="p-1.5 text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 rounded-lg cursor-pointer"
                        title="Remove Logo"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Invoice Design Settings (Logo & Watermark) */}
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B1428] border border-slate-200 dark:border-[#1F3158] space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-[#1F3158]">
                  <div>
                    <h4 className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <FileText className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                      <span>Invoice Design Settings</span>
                    </h4>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      Control header logo visibility and the centered body watermark for invoice preview, print, and PDF exports using your saved Business Logo above.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleOpenInvoicePreview}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white dark:bg-[#162344] hover:bg-slate-100 dark:hover:bg-[#1F3158] border border-slate-300 dark:border-[#2A3F6D] text-slate-800 dark:text-slate-100 font-semibold text-xs transition-colors cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5 text-[#087F8C]" />
                      <span>Invoice Preview</span>
                    </button>
                    {canEditSettings && (
                      <button
                        type="submit"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs transition-colors cursor-pointer"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>Save Settings</span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 min-[1200px]:grid-cols-12 gap-4 items-start">
                  <fieldset
                    disabled={!canEditSettings}
                    className="min-[1200px]:col-span-7 min-w-0 space-y-3.5 disabled:opacity-60"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <label className="flex items-center justify-between gap-3 p-3 rounded-lg bg-white dark:bg-[#101B35] border border-slate-200 dark:border-[#1F3158] cursor-pointer">
                        <div>
                          <div className="font-semibold text-slate-800 dark:text-slate-100">
                            Header Logo
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {printerSettings.invoiceShowHeaderLogo !== false ? 'Shown at top of invoice' : 'Hidden in invoice header'}
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={printerSettings.invoiceShowHeaderLogo !== false}
                          onChange={(e) =>
                            setPrinterSettings({
                              ...printerSettings,
                              invoiceShowHeaderLogo: e.target.checked,
                            })
                          }
                          className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 shrink-0"
                        />
                      </label>

                      <label className="flex items-center justify-between gap-3 p-3 rounded-lg bg-white dark:bg-[#101B35] border border-slate-200 dark:border-[#1F3158] cursor-pointer">
                        <div>
                          <div className="font-semibold text-slate-800 dark:text-slate-100">
                            Body Watermark
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {printerSettings.invoiceShowWatermark !== false ? 'Centered behind invoice body' : 'Hidden from invoice body'}
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={printerSettings.invoiceShowWatermark !== false}
                          onChange={(e) =>
                            setPrinterSettings({
                              ...printerSettings,
                              invoiceShowWatermark: e.target.checked,
                            })
                          }
                          className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 shrink-0"
                        />
                      </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="p-3 rounded-lg bg-white dark:bg-[#101B35] border border-slate-200 dark:border-[#1F3158] space-y-2">
                        <div className="flex items-center justify-between">
                          <label
                            htmlFor="invoice-watermark-size"
                            className="font-semibold text-slate-800 dark:text-slate-100"
                          >
                            Watermark Size
                          </label>
                          <span className="font-mono font-bold text-[#087F8C] dark:text-[#D6AD60]">
                            {clampWatermarkSize(printerSettings.invoiceWatermarkSize)}%
                          </span>
                        </div>
                        <input
                          id="invoice-watermark-size"
                          type="range"
                          min={20}
                          max={100}
                          step={1}
                          disabled={!canEditSettings || printerSettings.invoiceShowWatermark === false}
                          value={clampWatermarkSize(printerSettings.invoiceWatermarkSize)}
                          onChange={(e) =>
                            setPrinterSettings({
                              ...printerSettings,
                              invoiceWatermarkSize: clampWatermarkSize(e.target.value),
                            })
                          }
                          className="w-full accent-emerald-600 cursor-pointer"
                        />
                        <div className="flex justify-between text-[10px] text-slate-400">
                          <span>20%</span>
                          <span>Default 70%</span>
                          <span>100%</span>
                        </div>
                      </div>

                      <div className="p-3 rounded-lg bg-white dark:bg-[#101B35] border border-slate-200 dark:border-[#1F3158] space-y-2">
                        <div className="flex items-center justify-between">
                          <label
                            htmlFor="invoice-watermark-opacity"
                            className="font-semibold text-slate-800 dark:text-slate-100"
                          >
                            Watermark Transparency
                          </label>
                          <span className="font-mono font-bold text-[#087F8C] dark:text-[#D6AD60]">
                            {clampWatermarkOpacity(printerSettings.invoiceWatermarkOpacity)}%
                          </span>
                        </div>
                        <input
                          id="invoice-watermark-opacity"
                          type="range"
                          min={2}
                          max={30}
                          step={1}
                          disabled={!canEditSettings || printerSettings.invoiceShowWatermark === false}
                          value={clampWatermarkOpacity(printerSettings.invoiceWatermarkOpacity)}
                          onChange={(e) =>
                            setPrinterSettings({
                              ...printerSettings,
                              invoiceWatermarkOpacity: clampWatermarkOpacity(e.target.value),
                            })
                          }
                          className="w-full accent-emerald-600 cursor-pointer"
                        />
                        <div className="flex justify-between text-[10px] text-slate-400">
                          <span>2% (Faint)</span>
                          <span>Default 8%</span>
                          <span>30%</span>
                        </div>
                      </div>
                    </div>
                  </fieldset>

                  {/* Live Mini Invoice Preview */}
                  <div className="min-[1200px]:col-span-5 min-w-0">
                    <div className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5 flex items-center justify-between">
                      <span>Live Watermark Preview</span>
                      <span className="uppercase font-mono text-[10px] text-slate-400">
                        {invoiceFormat}
                      </span>
                    </div>
                    <div className="relative overflow-hidden rounded-lg border border-slate-200 dark:border-[#1F3158] bg-white text-slate-900 p-3.5 shadow-xs min-h-[152px]">
                      {printerSettings.invoiceShowWatermark !== false && (
                        <div
                          aria-hidden="true"
                          className="pointer-events-none select-none absolute inset-0 flex items-center justify-center z-0 overflow-hidden"
                        >
                          <img
                            src={logoUrl || APP_IDENTITY.symbolPath}
                            alt=""
                            className="object-contain grayscale contrast-105"
                            style={{
                              width: `${clampWatermarkSize(printerSettings.invoiceWatermarkSize)}%`,
                              maxWidth: `${clampWatermarkSize(printerSettings.invoiceWatermarkSize)}%`,
                              maxHeight: `${clampWatermarkSize(printerSettings.invoiceWatermarkSize)}%`,
                              opacity: clampWatermarkOpacity(printerSettings.invoiceWatermarkOpacity) / 100,
                            }}
                          />
                        </div>
                      )}
                      <div className="relative z-10 space-y-2 text-[10px]">
                        <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-200">
                          <div className="flex items-center gap-2 min-w-0">
                            {printerSettings.invoiceShowHeaderLogo !== false && (
                              <img
                                src={logoUrl || APP_IDENTITY.symbolPath}
                                alt="Header Logo"
                                className="h-6 max-w-[52px] object-contain shrink-0"
                              />
                            )}
                            <div className="min-w-0">
                              <div className="font-bold text-[11px] text-slate-900 truncate">
                                {shopName || settings.shopName || 'PROTIVA Store'}
                              </div>
                              <div className="text-[9px] text-slate-500 truncate">
                                {mobile || settings.mobile || '+880 1700-000000'}
                              </div>
                            </div>
                          </div>
                          <span className="px-1.5 py-0.5 rounded bg-[#101B3F] text-white font-mono text-[9px] font-bold shrink-0">
                            INVOICE
                          </span>
                        </div>
                        <div className="space-y-1 text-[9.5px]">
                          <div className="flex justify-between font-semibold text-slate-600 border-b border-slate-200 pb-0.5">
                            <span>Item · SKU</span>
                            <span>Amount</span>
                          </div>
                          <div className="flex justify-between text-slate-800">
                            <span>Premium Cotton Polo × 2</span>
                            <span className="font-mono font-semibold">৳1,700</span>
                          </div>
                          <div className="flex justify-between text-slate-800">
                            <span>Classic Chino Pant × 1</span>
                            <span className="font-mono font-semibold">৳1,100</span>
                          </div>
                        </div>
                        <div className="pt-1.5 border-t border-slate-200 flex items-center justify-between text-[10px] font-bold text-slate-900">
                          <span>Grand Total</span>
                          <span className="font-mono">৳2,800</span>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* SECTION B: ADVANCED SETTINGS */}
          {showAdvancedSection && (
            <div className="space-y-5 pt-2">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-[#1F3158]">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <SlidersHorizontal className="w-4 h-4 text-[#D6AD60]" />
                  <span>B. Advanced Settings &amp; Operational Controls</span>
                </h3>
                <span className="text-[11px] text-slate-500 dark:text-slate-400">
                  Interface mode, VAT, inventory costing, discount guardrails &amp; print calibration
                </span>
              </div>

              {/* Relocated Interface Mode Toggle (Easy Mode vs Advanced) */}
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-[#0B1428] border border-slate-200 dark:border-[#1F3158] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="font-bold text-slate-900 dark:text-white text-xs">
                    Workspace Interface Mode
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 max-w-xl">
                    Switch between <strong>Easy Mode</strong> (streamlined daily billing, stock &amp; customer dues) and <strong>Advanced</strong> (full inventory costing, multi-branch transfers, pricing calculator, combos &amp; audit analytics).
                  </p>
                </div>

                <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-white dark:bg-[#101B35] border border-slate-200 dark:border-[#1F3158] shrink-0">
                  <button
                    type="button"
                    onClick={() => updateSettings({ uiMode: 'easy' })}
                    className={`px-3.5 py-1.5 min-h-[36px] rounded-lg text-xs font-bold border transition-colors whitespace-nowrap cursor-pointer ${
                      settings.uiMode === 'easy'
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                        : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-emerald-50 hover:text-emerald-700'
                    }`}
                  >
                    Easy Mode
                  </button>
                  <button
                    type="button"
                    onClick={() => updateSettings({ uiMode: 'advanced' })}
                    className={`px-3.5 py-1.5 min-h-[36px] rounded-lg text-xs font-bold border transition-colors whitespace-nowrap cursor-pointer ${
                      settings.uiMode !== 'easy'
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                        : 'border-transparent text-slate-600 dark:text-slate-300 hover:bg-emerald-50 hover:text-emerald-700'
                    }`}
                  >
                    Advanced
                  </button>
                </div>
              </div>

              {/* POS, Tax & Category Configuration */}
              <div className="grid grid-cols-1 sm:grid-cols-2 min-[1200px]:grid-cols-4 gap-3.5">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    VAT / Tax Rate (%)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    value={vatTaxRate}
                    onChange={(e) => setVatTaxRate(Number(e.target.value) || 0)}
                    className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg font-mono-num"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    VAT / Tax / BIN No.
                  </label>
                  <input
                    type="text"
                    value={vatRegistrationNo}
                    onChange={(e) => setVatRegistrationNo(e.target.value)}
                    placeholder="e.g. BIN-001234567-0101"
                    className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg font-mono"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Default Invoice Paper Size
                  </label>
                  <select
                    aria-label="Invoice Format"
                    value={invoiceFormat}
                    onChange={(e) => {
                      const nextFmt = e.target.value as InvoicePaperSize;
                      setInvoiceFormat(nextFmt);
                      setPrinterSettings(prev => ({ ...prev, invoicePaperSize: nextFmt }));
                    }}
                    className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
                  >
                    <option value="thermal">Thermal Receipt (80mm)</option>
                    <option value="a5">A5 Half Page</option>
                    <option value="a4">A4 Full Invoice</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Business Category
                  </label>
                  <select
                    aria-label="Business Category"
                    value={businessType}
                    onChange={(e) => setBusinessType(e.target.value as BusinessType)}
                    className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
                  >
                    <option value="clothing">Clothing</option>
                    <option value="grocery">Grocery</option>
                    <option value="electronics">Electronics</option>
                    <option value="pharmacy">Pharmacy</option>
                    <option value="restaurant">Food &amp; Restaurant</option>
                    <option value="general">General</option>
                  </select>
                </div>
              </div>

              {/* Costing, Margin & Authorization Rules */}
              <div className="grid grid-cols-1 sm:grid-cols-2 min-[1200px]:grid-cols-4 gap-3.5">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Currency Format
                  </label>
                  <input
                    type="text"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                    placeholder="BDT (৳)"
                    className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Financial Year
                  </label>
                  <input
                    type="text"
                    value={financialYear}
                    onChange={(e) => setFinancialYear(e.target.value)}
                    placeholder="2026-2027"
                    className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg font-mono-num"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Inventory Costing Method
                  </label>
                  <select
                    value={inventoryCostingMethod}
                    onChange={(e) => setInventoryCostingMethod(e.target.value as InventoryCostingMethod)}
                    className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
                  >
                    <option value="fifo">FIFO (First-In, First-Out)</option>
                    <option value="weighted_average">Weighted Average Cost</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Expense Allocation Rule
                  </label>
                  <select
                    value={expenseAllocationMethod}
                    onChange={(e) => setExpenseAllocationMethod(e.target.value as ExpenseAllocationMethod)}
                    className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
                  >
                    <option value="units_sold">By Units Sold</option>
                    <option value="revenue_percent">By Revenue Percentage</option>
                    <option value="category">By Category</option>
                    <option value="manual">Manual Allocation</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Expected Monthly Units
                  </label>
                  <input
                    type="number"
                    min="1"
                    value={defaultExpectedMonthlyUnits}
                    onChange={(e) => setDefaultExpectedMonthlyUnits(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg font-mono-num"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Default Target Margin (%)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="200"
                    value={defaultTargetMarginPercent}
                    onChange={(e) => setDefaultTargetMarginPercent(Math.max(0, Number(e.target.value) || 0))}
                    className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg font-mono-num"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1 flex items-center justify-between gap-1">
                    <span>Admin Override PIN (POS)</span>
                    {settings.hasAdminOverridePin && (
                      <span className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300">
                        Configured ✓
                      </span>
                    )}
                  </label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={adminAuthorizationPin}
                    onChange={(e) => setAdminAuthorizationPin(e.target.value)}
                    placeholder={
                      settings.hasAdminOverridePin
                        ? 'Configured (enter new PIN to rotate)'
                        : 'Set min 4-digit PIN (hashed server-side)'
                    }
                    className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg font-mono"
                  />
                </div>

                <div className="flex flex-col justify-end gap-2 pb-1">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={strictDiscountProtection}
                      onChange={(e) => setStrictDiscountProtection(e.target.checked)}
                      className="w-4 h-4 rounded text-[#087F8C]"
                    />
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      Strict Min Safe Price Protection
                    </span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={offlineSalesEnabled}
                      onChange={(e) => setOfflineSalesEnabled(e.target.checked)}
                      className="w-4 h-4 rounded text-[#087F8C]"
                    />
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      Enable Offline POS Sales Queue
                    </span>
                  </label>
                </div>
              </div>

              {/* Printer & Barcode Label Layout Settings */}
              <div className="pt-3 space-y-4">
                <div className="flex items-center justify-between pb-2 border-b border-slate-200 dark:border-[#1F3158]">
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Printer className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                    <span>Printer &amp; Barcode Label Layout Settings</span>
                  </h4>
                  {!canEditSettings && (
                    <span className="text-[11px] text-amber-700 dark:text-amber-300 font-semibold">
                      Admin Only
                    </span>
                  )}
                </div>

                <fieldset disabled={!canEditSettings} className="space-y-4 disabled:opacity-60">
                  <div className="grid grid-cols-1 sm:grid-cols-2 min-[1200px]:grid-cols-4 gap-3.5">
                    <div>
                      <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Invoice Orientation
                      </label>
                      <select
                        value={printerSettings.invoiceOrientation}
                        onChange={(e) =>
                          setPrinterSettings({
                            ...printerSettings,
                            invoiceOrientation: e.target.value as 'portrait' | 'landscape',
                          })
                        }
                        className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
                      >
                        <option value="portrait">Portrait</option>
                        <option value="landscape">Landscape</option>
                      </select>
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Invoice Margin (mm)
                      </label>
                      <input
                        type="number"
                        min="0"
                        max="25"
                        value={printerSettings.invoiceMarginMm}
                        onChange={(e) =>
                          setPrinterSettings({
                            ...printerSettings,
                            invoiceMarginMm: Math.max(0, Math.min(25, Number(e.target.value) || 0)),
                          })
                        }
                        className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg font-mono-num"
                      />
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Invoice Font Size
                      </label>
                      <select
                        value={printerSettings.invoiceFontSize}
                        onChange={(e) =>
                          setPrinterSettings({
                            ...printerSettings,
                            invoiceFontSize: e.target.value as 'small' | 'medium' | 'large',
                          })
                        }
                        className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
                      >
                        <option value="small">Small (Compact)</option>
                        <option value="medium">Medium (Standard)</option>
                        <option value="large">Large (Readable)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Default Label Template
                      </label>
                      <select
                        value={printerSettings.labelTemplate}
                        onChange={(e) =>
                          setPrinterSettings({
                            ...printerSettings,
                            labelTemplate: e.target.value as LabelTemplateId,
                          })
                        }
                        className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
                      >
                        <option value="30x20">30 × 20 mm Roll</option>
                        <option value="40x30">40 × 30 mm Roll</option>
                        <option value="50x25">50 × 25 mm Roll</option>
                        <option value="50x30">50 × 30 mm Roll</option>
                        <option value="a4_sheet">A4 Multi-Label Sheet</option>
                        <option value="custom">Custom Size</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
                    <div>
                      <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Custom Label Width (mm)
                      </label>
                      <input
                        type="number"
                        min="20"
                        max="120"
                        value={printerSettings.labelWidthMm}
                        onChange={(e) =>
                          setPrinterSettings({
                            ...printerSettings,
                            labelWidthMm: Math.max(20, Math.min(120, Number(e.target.value) || 40)),
                          })
                        }
                        className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg font-mono-num"
                      />
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Custom Label Height (mm)
                      </label>
                      <input
                        type="number"
                        min="15"
                        max="120"
                        value={printerSettings.labelHeightMm}
                        onChange={(e) =>
                          setPrinterSettings({
                            ...printerSettings,
                            labelHeightMm: Math.max(15, Math.min(120, Number(e.target.value) || 30)),
                          })
                        }
                        className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg font-mono-num"
                      />
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Label Orientation
                      </label>
                      <select
                        value={printerSettings.labelOrientation}
                        onChange={(e) =>
                          setPrinterSettings({
                            ...printerSettings,
                            labelOrientation: e.target.value as 'portrait' | 'landscape',
                          })
                        }
                        className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
                      >
                        <option value="portrait">Portrait (Standard Roll)</option>
                        <option value="landscape">Landscape</option>
                      </select>
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Label Margin (mm)
                      </label>
                      <input
                        type="number"
                        min="0"
                        max="20"
                        step="0.5"
                        value={printerSettings.labelMarginMm}
                        onChange={(e) =>
                          setPrinterSettings({
                            ...printerSettings,
                            labelMarginMm: Math.max(0, Math.min(20, Number(e.target.value) || 0)),
                          })
                        }
                        className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg font-mono-num"
                      />
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                        A4 Labels Per Row
                      </label>
                      <input
                        type="number"
                        min="1"
                        max="6"
                        value={printerSettings.labelsPerRow}
                        onChange={(e) =>
                          setPrinterSettings({
                            ...printerSettings,
                            labelsPerRow: Math.max(1, Math.min(6, Number(e.target.value) || 3)),
                          })
                        }
                        className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg font-mono-num"
                      />
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Gap Horizontal / Vertical (mm)
                      </label>
                      <div className="flex gap-1.5">
                        <input
                          type="number"
                          min="0"
                          max="15"
                          value={printerSettings.labelGapXMm}
                          onChange={(e) =>
                            setPrinterSettings({
                              ...printerSettings,
                              labelGapXMm: Number(e.target.value) || 0,
                            })
                          }
                          className="w-1/2 p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg font-mono-num"
                          title="Horizontal gap (mm)"
                        />
                        <input
                          type="number"
                          min="0"
                          max="15"
                          value={printerSettings.labelGapYMm}
                          onChange={(e) =>
                            setPrinterSettings({
                              ...printerSettings,
                              labelGapYMm: Number(e.target.value) || 0,
                            })
                          }
                          className="w-1/2 p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg font-mono-num"
                          title="Vertical gap (mm)"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Barcode Height (px)
                      </label>
                      <input
                        type="number"
                        min="14"
                        max="55"
                        value={printerSettings.barcodeHeightPx}
                        onChange={(e) =>
                          setPrinterSettings({
                            ...printerSettings,
                            barcodeHeightPx: Math.max(14, Math.min(55, Number(e.target.value) || 28)),
                          })
                        }
                        className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg font-mono-num"
                      />
                    </div>

                    <div>
                      <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Label Font Size
                      </label>
                      <select
                        value={printerSettings.labelFontSize}
                        onChange={(e) =>
                          setPrinterSettings({
                            ...printerSettings,
                            labelFontSize: e.target.value as 'small' | 'medium' | 'large',
                          })
                        }
                        className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
                      >
                        <option value="small">Small</option>
                        <option value="medium">Medium</option>
                        <option value="large">Large</option>
                      </select>
                    </div>
                  </div>

                  <label className="flex items-center gap-2 cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={printerSettings.showScaleGuidance}
                      onChange={(e) =>
                        setPrinterSettings({ ...printerSettings, showScaleGuidance: e.target.checked })
                      }
                      className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500"
                    />
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      Show 100% Actual-Size / Margins: None / Save-as-PDF calibration guidance in Print Preview
                    </span>
                  </label>

                  <div className="p-3 bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 rounded-xl text-blue-900 dark:text-blue-200 text-[11px] flex items-start gap-2">
                    <Info className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0 mt-0.5" />
                    <span>
                      Thermal printers (80mm POS receipt or 30×20 / 40×30 / 50×25 / 50×30mm label printers) require matching paper dimensions configured in your OS printer driver preferences and <strong>Scale: 100%</strong> in the browser print dialog.
                    </span>
                  </div>
                </fieldset>
              </div>
            </div>
          )}

          <div className="flex justify-end pt-3 border-t border-slate-200 dark:border-[#1F3158]">
            <button
              type="submit"
              className="flex items-center gap-2 px-5 py-2.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg transition-colors cursor-pointer"
            >
              <Save className="w-4 h-4" />
              <span>Save Changes</span>
            </button>
          </div>
        </form>
      )}

      {/* SECTION C: CLOUD SYNC & BACKUP */}
      {showSyncSection && (
        <section className="bg-white dark:bg-[#101B35] rounded-xl border border-slate-200 dark:border-[#1F3158] p-5 space-y-5 text-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-[#1F3158]">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Database className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <span>C. Cloud Sync &amp; Backup</span>
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Monitor Supabase connection status, run manual cloud synchronization, toggle automatic sync, and manage JSON backups.
              </p>
            </div>

            {isSupabaseConfigured && (
              <button
                type="button"
                onClick={handleSyncNow}
                disabled={isSyncing || !isOnline}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#087F8C] hover:bg-[#066974] text-white font-bold text-xs transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <RefreshCw className={`w-4 h-4 ${isSyncing ? 'animate-spin' : ''}`} />
                <span>{isSyncing ? 'Syncing Cloud...' : 'Sync Now'}</span>
              </button>
            )}
          </div>

          {syncNotice && (
            <div
              className={`p-3 rounded-xl border text-xs font-semibold flex items-center gap-2 ${
                syncNotice.tone === 'success'
                  ? 'bg-emerald-50 dark:bg-emerald-500/10 border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-200'
                  : 'bg-rose-50 dark:bg-rose-500/10 border-rose-200 dark:border-rose-500/30 text-rose-800 dark:text-rose-200'
              }`}
            >
              {syncNotice.tone === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span>{syncNotice.text}</span>
            </div>
          )}

          {/* Connection, Sync Status & Last Sync Info */}
          <div className="grid grid-cols-1 sm:grid-cols-2 min-[1200px]:grid-cols-4 gap-4 py-3 border-b border-slate-200 dark:border-[#1F3158]">
            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Connection Status</div>
              <div className="flex items-center gap-1.5 font-bold text-sm mt-1">
                {isOnline ? (
                  <>
                    <Wifi className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span className="text-emerald-700 dark:text-emerald-300">Online</span>
                  </>
                ) : (
                  <>
                    <WifiOff className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
                    <span className="text-rose-700 dark:text-rose-300">Offline</span>
                  </>
                )}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {isSupabaseConfigured ? 'Supabase Cloud Connected' : 'Local Browser Storage'}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Cloud Sync Status</div>
              <div className="flex items-center gap-1.5 font-bold text-sm mt-1">
                {isSupabaseConfigured ? (
                  <>
                    <Cloud className="w-4 h-4 text-[#087F8C] dark:text-[#5EEAD4] shrink-0" />
                    <span className="text-slate-900 dark:text-white">
                      {isSyncing ? 'Syncing Now...' : lastSyncError ? 'Sync Warning' : 'Cloud Synced'}
                    </span>
                  </>
                ) : (
                  <>
                    <HardDrive className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span className="text-amber-700 dark:text-amber-300">Local Mode Only</span>
                  </>
                )}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                {lastSyncError ? lastSyncError : user ? user.email : 'Local Browser Session'}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Last Sync Information</div>
              <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white mt-1 font-mono-num">
                <Clock className="w-3.5 h-3.5 text-[#D6AD60] shrink-0" />
                <span className="truncate">{formattedLastSync}</span>
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 font-mono-num">
                {products.length} products · {sales.length} sales · {customers.length} customers
              </div>
            </div>

            <div>
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Automatic Sync</div>
              <div className="flex items-center justify-between gap-2 mt-1">
                <span className="font-bold text-slate-900 dark:text-white">
                  {autoSyncEnabled ? 'Enabled (Every 5m)' : 'Manual Only'}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoSyncEnabled}
                  aria-label="Toggle automatic cloud sync"
                  onClick={() => setAutoSyncEnabled(!autoSyncEnabled)}
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
                    autoSyncEnabled ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
                  }`}
                >
                  <span
                    className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                      autoSyncEnabled ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Auto-refresh multi-device changes
              </div>
            </div>
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0B1428] border border-slate-200 dark:border-[#1F3158] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <div className="font-bold text-slate-900 dark:text-white">
                Offline POS Sales Queue ({pendingOfflineCount} Pending)
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {offlineSalesEnabled
                  ? 'Offline POS checkout is enabled. Invoices created offline are stored in IndexedDB and auto-synced on reconnect.'
                  : 'Offline POS checkout is disabled in Advanced Settings.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setOfflineSyncModalOpen(true)}
              className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs whitespace-nowrap cursor-pointer"
            >
              View Sync Pending List ({pendingOfflineCount})
            </button>
          </div>

          {!isSupabaseConfigured && (
            <div className="p-3 bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 rounded-xl text-amber-900 dark:text-amber-200 space-y-1">
              <div className="font-bold">Temporary Local Browser Storage Mode Active</div>
              <p className="text-[11px] leading-relaxed">
                Supabase environment variables (<code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code>) are not configured. Data entered now is saved temporarily in this browser&apos;s localStorage until Supabase is connected.
              </p>
            </div>
          )}

          {/* Cloud Migration + Backup & Restore Actions */}
          <div className="space-y-3">
            <div>
              <h4 className="text-xs font-bold text-slate-900 dark:text-white">Backup, Restore &amp; Cloud Migration</h4>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Download a full JSON backup of products, stock, sales, and accounts, restore from JSON, or migrate local records into Supabase.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={handleDownloadBackup}
                className="flex items-center gap-2 px-4 py-2 bg-slate-800 hover:bg-slate-900 dark:bg-[#162344] dark:hover:bg-[#1F3158] text-white rounded-lg font-semibold transition-colors cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Download Backup</span>
              </button>

              <label className="flex items-center gap-2 px-4 py-2 bg-slate-100 dark:bg-[#0B1428] hover:bg-slate-200 dark:hover:bg-[#162344] text-slate-800 dark:text-slate-200 rounded-lg font-semibold transition-colors border border-slate-200 dark:border-[#1F3158] cursor-pointer">
                <Upload className="w-4 h-4" />
                <span>Restore from JSON</span>
                <input
                  type="file"
                  accept=".json"
                  onChange={handleRestoreFile}
                  className="hidden"
                />
              </label>

              <button
                type="button"
                onClick={() => migrateLegacyData()}
                disabled={!isSupabaseConfigured || isMigrated}
                className="flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold transition-colors disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
              >
                <CloudUpload className="w-4 h-4" />
                <span>
                  {!isSupabaseConfigured
                    ? 'Connect Supabase to Enable Cloud Sync'
                    : isMigrated
                    ? 'Local Store Migrated'
                    : 'Sync Local Store to Cloud Database'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setConfirmDemoResetOpen(true)}
                className="flex items-center gap-2 px-4 py-2 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 dark:hover:bg-rose-500/20 text-rose-700 dark:text-rose-300 rounded-lg font-semibold transition-colors border border-rose-200 dark:border-rose-500/30 sm:ml-auto cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Reset to Demo Data</span>
              </button>
            </div>
          </div>
        </section>
      )}

      {/* MOBILE BLUETOOTH THERMAL & LABEL PRINTER SETTINGS */}
      {showPrintersSection && <BluetoothPrinterSettingsSection />}

      {/* CUSTOMER LOYALTY PROGRAM SETTINGS */}
      {showLoyaltySection && <LoyaltySettingsSection />}

      {/* VOICE ASSISTANT SETTINGS */}
      {showVoiceSection && (
        <VoiceSettingsErrorBoundary>
          <VoiceAssistantSettingsSection />
        </VoiceSettingsErrorBoundary>
      )}

      {/* Role & Permissions Guide */}
      {(activeSection === 'all' || activeSection === 'advanced') && (
        <div className="bg-white dark:bg-[#101B35] rounded-xl border border-slate-200 dark:border-[#1F3158] p-5 space-y-4 text-xs">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-200 dark:border-[#1F3158]">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Shield className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span>Role &amp; Permissions Guide</span>
            </h3>
            {isAuthenticatedAdmin && (
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-500 dark:text-slate-400">Preview Role:</span>
                <select
                  aria-label="Preview Role in Settings"
                  value={normalizedRole}
                  onChange={(e) => setCurrentUserRole(roleKeyToLegacyUserRole(e.target.value) as UserRole)}
                  className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white font-semibold"
                >
                  {roles.map(r => (
                    <option key={r.id} value={r.roleKey}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div className="p-3.5 bg-slate-50 dark:bg-[#0B1428] rounded-lg border border-slate-200 dark:border-[#1F3158]">
              <span className="font-bold text-slate-900 dark:text-white block">Owner / Admin</span>
              <p className="text-slate-600 dark:text-slate-400 mt-1">
                Full access to all modules (Dashboard, Sales, Purchases, Profits, Store Management &amp; Backup).
              </p>
            </div>
            <div className="p-3.5 bg-slate-50 dark:bg-[#0B1428] rounded-lg border border-slate-200 dark:border-[#1F3158]">
              <span className="font-bold text-slate-900 dark:text-white block">Salesman / Cashier</span>
              <p className="text-slate-600 dark:text-slate-400 mt-1">
                Access to POS, Customers, and Invoices. Sensitive financial and report data is hidden.
              </p>
            </div>
            <div className="p-3.5 bg-slate-50 dark:bg-[#0B1428] rounded-lg border border-slate-200 dark:border-[#1F3158]">
              <span className="font-bold text-slate-900 dark:text-white block">Storekeeper / Inventory</span>
              <p className="text-slate-600 dark:text-slate-400 mt-1">
                Manage product catalog, stock adjustments, and inter-branch inventory transfers.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* SECTION D: ABOUT PROTIVA */}
      {showAboutSection && (
        <section
          data-testid="settings-about-protiva-section"
          aria-labelledby="about-protiva-heading"
          className="bg-white dark:bg-[#101B35] rounded-xl border border-slate-200 dark:border-[#1F3158] p-5 space-y-4 text-xs shadow-xs"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-[#1F3158]">
            <div>
              <h3
                id="about-protiva-heading"
                className="text-sm font-bold text-[#101B3F] dark:text-white flex items-center gap-2"
              >
                <Info className="w-4 h-4 text-[#087F8C] dark:text-[#D6AD60]" />
                <span>About PROTIVA</span>
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Application identity, release version, and developer information.
              </p>
            </div>
          </div>

          <div className="rounded-xl bg-gradient-to-r from-[#101B3F] via-[#172855] to-[#101B3F] border border-[#243B70] p-4 sm:p-5 text-white">
            <div className="flex flex-col sm:flex-row sm:items-center gap-4">
              <div className="inline-flex items-center justify-center self-start sm:self-center bg-white rounded-xl px-3.5 py-2 shadow-sm border border-white/85 shrink-0">
                <img
                  src={APP_IDENTITY.logoPath}
                  alt={`${APP_IDENTITY.name} — ${APP_IDENTITY.tagline}`}
                  className="h-10 sm:h-12 w-auto object-contain select-none"
                />
              </div>

              <div className="min-w-0 space-y-1">
                <div className="text-base sm:text-lg font-extrabold tracking-tight text-white">
                  {APP_IDENTITY.name}
                </div>
                <p className="text-xs sm:text-sm font-medium text-[#5EEAD4]">
                  {APP_IDENTITY.tagline}
                </p>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0B1428] border border-slate-200 dark:border-[#1F3158] flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-[#087F8C]/12 dark:bg-[#087F8C]/20 text-[#087F8C] dark:text-[#5EEAD4] flex items-center justify-center shrink-0">
                <Award className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Application Version
                </div>
                <div className="text-xs font-bold text-[#101B3F] dark:text-white mt-0.5 font-mono-num">
                  Version {APP_IDENTITY.version}
                </div>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0B1428] border border-slate-200 dark:border-[#1F3158] flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-[#D6AD60]/18 text-[#9A6B16] dark:text-[#D6AD60] flex items-center justify-center shrink-0">
                <Code2 className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Developer
                </div>
                <div className="text-xs font-bold text-[#101B3F] dark:text-white mt-0.5">
                  {APP_IDENTITY.developerCredit}
                </div>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0B1428] border border-slate-200 dark:border-[#1F3158] flex items-start gap-3">
              <div className="w-8 h-8 rounded-lg bg-[#101B3F]/10 dark:bg-[#1D4ED8]/20 text-[#101B3F] dark:text-[#93C5FD] flex items-center justify-center shrink-0">
                <Copyright className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                  Copyright
                </div>
                <div className="text-xs font-semibold text-[#101B3F] dark:text-slate-200 mt-0.5">
                  {APP_IDENTITY.copyright}
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* EDIT STORE MODAL */}
      {editingStore && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-[#101B35] border border-slate-200 dark:border-[#1F3158] rounded-2xl w-full max-w-xl max-h-[90dvh] overflow-y-auto my-auto shadow-2xl">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-[#1F3158] flex items-center justify-between">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">Edit Store Information</h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                  {editingStore.businessId}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingStore(null)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-[#162344] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEditedStore} className="p-5 space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Store Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={editingStore.name}
                    onChange={(e) => setEditingStore({ ...editingStore, name: e.target.value })}
                    className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Owner Name
                  </label>
                  <input
                    type="text"
                    value={editingStore.ownerName}
                    onChange={(e) => setEditingStore({ ...editingStore, ownerName: e.target.value })}
                    className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Store Phone *
                  </label>
                  <input
                    type="text"
                    required
                    value={editingStore.phone}
                    onChange={(e) => setEditingStore({ ...editingStore, phone: e.target.value })}
                    className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white font-mono"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Store Email
                  </label>
                  <input
                    type="email"
                    value={editingStore.email}
                    onChange={(e) => setEditingStore({ ...editingStore, email: e.target.value })}
                    className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Store Address *
                  </label>
                  <input
                    type="text"
                    required
                    value={editingStore.address}
                    onChange={(e) => setEditingStore({ ...editingStore, address: e.target.value })}
                    className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Business Category
                  </label>
                  <select
                    value={editingStore.businessType}
                    onChange={(e) =>
                      setEditingStore({ ...editingStore, businessType: e.target.value as BusinessType })
                    }
                    className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white"
                  >
                    <option value="clothing">Clothing</option>
                    <option value="grocery">Grocery</option>
                    <option value="electronics">Electronics</option>
                    <option value="pharmacy">Pharmacy</option>
                    <option value="restaurant">Food &amp; Restaurant</option>
                    <option value="general">General</option>
                  </select>
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Currency
                  </label>
                  <input
                    type="text"
                    value={editingStore.currency}
                    onChange={(e) => setEditingStore({ ...editingStore, currency: e.target.value })}
                    className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    VAT Rate (%)
                  </label>
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="0.01"
                    value={editingStore.vatTaxRate}
                    onChange={(e) =>
                      setEditingStore({ ...editingStore, vatTaxRate: Number(e.target.value) || 0 })
                    }
                    className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white font-mono-num"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Invoice Format
                  </label>
                  <select
                    value={editingStore.invoiceFormat}
                    onChange={(e) =>
                      setEditingStore({
                        ...editingStore,
                        invoiceFormat: e.target.value as InvoicePaperSize,
                      })
                    }
                    className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white"
                  >
                    <option value="thermal">Thermal Receipt (80mm)</option>
                    <option value="a5">A5 Half Page</option>
                    <option value="a4">A4 Full Invoice</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200 dark:border-[#1F3158]">
                <button
                  type="button"
                  onClick={() => setEditingStore(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 dark:border-[#1F3158] text-slate-700 dark:text-slate-300 font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingStoreEdit}
                  className="px-4 py-2 rounded-lg bg-[#087F8C] hover:bg-[#066974] text-white font-bold cursor-pointer disabled:opacity-60"
                >
                  {savingStoreEdit ? 'Saving...' : 'Save Store Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* DELETE STORE CONFIRMATION MODAL */}
      {deleteTargetStore && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-[#101B35] border border-slate-200 dark:border-[#1F3158] rounded-2xl w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto shadow-2xl p-5 space-y-4 text-xs">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-500/15 text-rose-600 dark:text-rose-400 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  Delete Store Permanently?
                </h4>
                <p className="text-slate-600 dark:text-slate-400 mt-1">
                  This will remove <strong>{deleteTargetStore.businessName}</strong> and its branches, inventory, sales, and records. Type the exact store name below to confirm.
                </p>
              </div>
            </div>

            <input
              type="text"
              value={deleteConfirmInput}
              onChange={(e) => setDeleteConfirmInput(e.target.value)}
              placeholder={deleteTargetStore.businessName}
              className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white font-medium"
            />

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setDeleteTargetStore(null);
                  setDeleteConfirmInput('');
                }}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-[#1F3158] text-slate-700 dark:text-slate-300 font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  deletingStore ||
                  deleteConfirmInput.trim() !== deleteTargetStore.businessName.trim()
                }
                onClick={handleConfirmDeleteStore}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {deletingStore ? 'Deleting...' : 'Delete Store'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* RESET DEMO DATA CONFIRMATION MODAL */}
      {confirmDemoResetOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white dark:bg-[#101B35] border border-slate-200 dark:border-[#1F3158] rounded-2xl w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto shadow-2xl p-5 space-y-4 text-xs">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-600 dark:text-amber-400 flex items-center justify-center shrink-0">
                <RotateCcw className="w-5 h-5" />
              </div>
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  Reset Local Workspace to Demo Data?
                </h4>
                <p className="text-slate-600 dark:text-slate-400 mt-1">
                  This restores the initial sample catalog and demo figures in local state. Export a JSON backup first if needed.
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDemoResetOpen(false)}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-[#1F3158] text-slate-700 dark:text-slate-300 font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  resetToDemoData();
                  setConfirmDemoResetOpen(false);
                  showFeedback('success', 'Demo data reset successfully.');
                  actionFeedback.showSuccess('Demo Data Restored', 'Local workspace reset to initial sample data.');
                }}
                className="px-4 py-2 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold active:scale-95 transition-all cursor-pointer"
              >
                Confirm Reset
              </button>
            </div>
          </div>
        </div>
      )}

      {invoicePreviewPayload && (
        <PrintPreviewModal
          isOpen={true}
          title={invoicePreviewPayload.title}
          html={invoicePreviewPayload.html}
          paperInfo={invoicePreviewPayload.paperInfo}
          showScaleGuidance={invoicePreviewPayload.showScaleGuidance}
          onClose={() => setInvoicePreviewPayload(null)}
        />
      )}
    </div>
  );
};
