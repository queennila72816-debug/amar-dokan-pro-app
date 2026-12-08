import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import { Product, ProductVariant, RecentScanEntry } from '../../types';
import { CameraBarcodeScanner } from './CameraBarcodeScanner';
import { HardwareScannerInput } from './HardwareScannerInput';
import { QrCodeSvg } from '../barcodes/QrCodeSvg';
import { ProductThumbnail } from '../common/ProductThumbnail';
import { ProductDetailGalleryModal } from '../catalog/ProductDetailGalleryModal';
import { buildProductQrPayload } from '../../utils/barcodeGenerator';
import {
  clearRecentScans,
  getScannerHidPreferences,
  loadRecentScans,
  lookupProductByScannedCode,
  playScanBeep,
  saveRecentScan,
  ScannedProductMatch,
} from '../../utils/scannerLookup';
import { useTranslation } from '../../i18n/LanguageContext';
import { isSalesmanOrCashierRole } from '../../utils/rbacDefaults';
import { inferColorHex, resolveProductImage } from '../../utils/productImageResolver';
import {
  ScanLine,
  Camera,
  Usb,
  Search,
  ShoppingCart,
  Boxes,
  Printer,
  PackagePlus,
  ExternalLink,
  Trash2,
  History,
  CheckCircle2,
  AlertTriangle,
  X,
  Layers,
  Tag,
  Smartphone,
} from 'lucide-react';

type ScannerWorkspaceMode = 'lookup' | 'pos' | 'stock_check' | 'label';

interface ScannerViewProps {
  onNavigateTab: (tab: string) => void;
  onOpenMobileWirelessScanner?: () => void;
}

export const ScannerView: React.FC<ScannerViewProps> = ({
  onNavigateTab,
  onOpenMobileWirelessScanner,
}) => {
  const {
    products,
    activeBusinessId,
    activeBranchId,
    branches,
    settings,
    hasPermission,
    currentUserRole,
    posCart,
    addProductToPosCart,
    setPendingPosSelection,
    setPendingLabelSelection,
    setPendingNewProductBarcode,
    setPendingEditProductId,
  } = useApp();

  const { bi, formatMoney, formatNum, formatTime } = useTranslation();
  const canCreatePos = hasPermission('pos_new_sale', 'create');
  const canCreateProduct = hasPermission('product_management', 'create');
  const canEditProduct = hasPermission('product_management', 'edit');
  const canPrintLabel =
    hasPermission('barcode_label_printing', 'view') ||
    hasPermission('barcode_label_printing', 'print');
  const canViewCost =
    !isSalesmanOrCashierRole(currentUserRole) &&
    (hasPermission('product_management', 'edit') ||
      hasPermission('purchase_management', 'view'));

  const [scanMode, setScanMode] = useState<ScannerWorkspaceMode>(() =>
    canCreatePos ? 'pos' : 'lookup'
  );
  const [inputChannel, setInputChannel] = useState<'camera' | 'hid'>('camera');
  const [manualQuery, setManualQuery] = useState('');
  const [lastMatch, setLastMatch] = useState<ScannedProductMatch | null>(null);
  const [selectedVariantId, setSelectedVariantId] = useState<string>('');
  const [posScanStatus, setPosScanStatus] = useState<{
    tone: 'added' | 'warning';
    text: string;
    cartQty?: number;
  } | null>(null);
  const [recentScans, setRecentScans] = useState<RecentScanEntry[]>(() =>
    loadRecentScans(activeBusinessId, activeBranchId)
  );
  const [detailModalProduct, setDetailModalProduct] = useState<Product | null>(null);

  useEffect(() => {
    setRecentScans(loadRecentScans(activeBusinessId, activeBranchId));
  }, [activeBusinessId, activeBranchId]);

  const activeBranchName = useMemo(() => {
    return branches.find(b => b.id === activeBranchId)?.name || bi('Main Branch', 'মূল শাখা');
  }, [branches, activeBranchId, bi]);

  const handleScanDetected = (rawCode: string, source: 'camera' | 'hid' | 'manual' = 'camera') => {
    const clean = (rawCode || '').trim();
    if (!clean) return;

    const match = lookupProductByScannedCode(clean, products, activeBranchId);
    setLastMatch(match);

    let resolvedVariant: ProductVariant | undefined = match.variant;
    if (match.variant) {
      setSelectedVariantId(match.variant.id);
    } else if (match.product?.hasVariants && match.product.variants?.length) {
      const firstActive = match.product.variants.find(v => v.status !== 'inactive');
      setSelectedVariantId(firstActive?.id || '');
      if (!match.requiresVariantSelection) {
        resolvedVariant = firstActive;
      }
    } else {
      setSelectedVariantId('');
    }

    if (scanMode === 'pos' && canCreatePos) {
      if (match.found && match.product && (!match.requiresVariantSelection || resolvedVariant)) {
        const addResult = addProductToPosCart(match.product, resolvedVariant);
        setPosScanStatus({
          tone: addResult.ok ? 'added' : 'warning',
          text: addResult.message,
          cartQty: addResult.quantityInCart,
        });
      } else if (match.found && match.product && match.requiresVariantSelection) {
        setPosScanStatus({
          tone: 'warning',
          text: bi(
            `Select a size/color variant for ${match.product.name} to add to POS Cart.`,
            `POS কার্টে যোগ করতে ${match.product.name}-এর একটি সাইজ/রঙের ভ্যারিয়েন্ট নির্বাচন করুন।`
          ),
        });
      } else {
        setPosScanStatus(null);
      }
    } else {
      setPosScanStatus(null);
    }

    const prefs = getScannerHidPreferences();
    if (prefs.beepOnScan) {
      playScanBeep(match.found ? 'success' : 'error');
    }

    const entry: RecentScanEntry = {
      id: `scan-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      code: clean,
      scannedAt: new Date().toISOString(),
      source,
      mode: scanMode,
      found: match.found,
      productId: match.product?.id,
      productName: match.product?.name,
      variantId: match.variant?.id,
      sku: match.variant?.sku || match.product?.code,
      variantLabel: match.variant
        ? [match.variant.color, match.variant.size].filter(Boolean).join(' / ')
        : undefined,
      stockAtScan: match.variant ? match.variant.stock : match.product?.currentStock,
      salePrice: match.variant?.salePrice ?? match.product?.salePrice,
    };
    setRecentScans(saveRecentScan(entry, activeBusinessId, activeBranchId));
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualQuery.trim()) return;
    handleScanDetected(manualQuery, 'manual');
    setManualQuery('');
  };

  const handleClearResult = () => {
    setLastMatch(null);
    setSelectedVariantId('');
    setPosScanStatus(null);
  };

  const handleClearRecent = () => {
    clearRecentScans(activeBusinessId, activeBranchId);
    setRecentScans([]);
  };

  const matchedProduct = lastMatch?.product;
  const activeVariant: ProductVariant | undefined = useMemo(() => {
    if (!matchedProduct) return undefined;
    if (lastMatch?.variant && (!selectedVariantId || selectedVariantId === lastMatch.variant.id)) {
      return lastMatch.variant;
    }
    if (selectedVariantId && Array.isArray(matchedProduct.variants)) {
      return matchedProduct.variants.find(v => v.id === selectedVariantId);
    }
    return lastMatch?.variant;
  }, [matchedProduct, lastMatch, selectedVariantId]);

  const activeBarcode =
    activeVariant?.barcode ||
    matchedProduct?.barcode ||
    activeVariant?.sku ||
    matchedProduct?.code ||
    '';
  const activeSku = activeVariant?.sku || matchedProduct?.code || '';
  const activePrice =
    activeVariant?.salePrice !== undefined
      ? activeVariant.salePrice
      : activeVariant?.additionalPrice && matchedProduct
      ? matchedProduct.salePrice + activeVariant.additionalPrice
      : matchedProduct?.salePrice ?? 0;
  const activeCost =
    activeVariant?.purchasePrice !== undefined
      ? activeVariant.purchasePrice
      : matchedProduct?.purchasePrice ?? 0;
  const activeStock = activeVariant ? activeVariant.stock : matchedProduct?.currentStock ?? 0;
  const activeMinAlert = activeVariant?.minStockAlert ?? matchedProduct?.minStockAlert ?? 5;

  const isOutOfStock = activeStock <= 0;
  const isLowStock = activeStock > 0 && activeStock <= activeMinAlert;

  const inCartQtyForMatched = useMemo(() => {
    if (!matchedProduct) return 0;
    const item = posCart.find(
      c => c.productId === matchedProduct.id && (activeVariant ? c.variantId === activeVariant.id : !c.variantId)
    );
    return item?.quantity || 0;
  }, [posCart, matchedProduct, activeVariant]);

  const totalPosCartUnits = useMemo(
    () => posCart.reduce((sum, item) => sum + item.quantity, 0),
    [posCart]
  );

  const handleAddScannedToPos = () => {
    if (!matchedProduct || !canCreatePos || isOutOfStock) return;
    const addResult = addProductToPosCart(matchedProduct, activeVariant);
    setPosScanStatus({
      tone: addResult.ok ? 'added' : 'warning',
      text: addResult.message,
      cartQty: addResult.quantityInCart,
    });
  };

  const handlePrintScannedLabel = () => {
    if (!matchedProduct || !canPrintLabel) return;
    setPendingLabelSelection({
      productId: matchedProduct.id,
      variantId: activeVariant?.id,
    });
    onNavigateTab('barcodes');
  };

  const handleOpenProduct = () => {
    if (!matchedProduct) return;
    if (canEditProduct) {
      setPendingEditProductId(matchedProduct.id);
      onNavigateTab('products');
    } else {
      setDetailModalProduct(matchedProduct);
    }
  };

  const handleAddNewWithBarcode = () => {
    if (!lastMatch || !canCreateProduct) return;
    setPendingNewProductBarcode(lastMatch.normalizedCode || lastMatch.rawCode);
    onNavigateTab('products');
  };

  const modeTabs: {
    id: ScannerWorkspaceMode;
    label: string;
    icon: React.FC<{ className?: string }>;
    visible: boolean;
  }[] = [
    { id: 'pos', label: bi('Add to Sales', 'বিক্রয়ে যোগ করুন'), icon: ShoppingCart, visible: canCreatePos },
    { id: 'lookup', label: bi('Product Lookup', 'পণ্য অনুসন্ধান'), icon: Search, visible: true },
    { id: 'stock_check', label: bi('Check Stock', 'স্টক যাচাই'), icon: Boxes, visible: true },
    { id: 'label', label: bi('Print Label', 'লেবেল প্রিন্ট'), icon: Printer, visible: canPrintLabel },
  ];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="bg-white dark:bg-[#101B35] rounded-2xl p-4 sm:p-5 border border-slate-200 dark:border-[#1F3158] shadow-xs flex flex-col min-[1200px]:flex-row min-[1200px]:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <Module2DIcon moduleId="scanner" size="header" />
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-lg sm:text-xl font-bold text-[#172033] dark:text-white tracking-tight">
                {bi('Barcode & QR Code Scanner', 'বারকোড ও QR কোড স্ক্যানার')}
              </h1>
              <span className="px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#162344] border border-slate-200 dark:border-[#1F3158] text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                {bi('Branch:', 'শাখা:')} {activeBranchName}
              </span>
              {canCreatePos && totalPosCartUnits > 0 && (
                <button
                  type="button"
                  onClick={() => onNavigateTab('pos')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer transition-colors"
                >
                  <ShoppingCart className="w-3 h-3" />
                  <span>{bi('POS Cart', 'POS কার্ট')} ({formatNum(totalPosCartUnits)})</span>
                </button>
              )}
              {canCreatePos && onOpenMobileWirelessScanner && (
                <button
                  type="button"
                  onClick={onOpenMobileWirelessScanner}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-[#101B3F] hover:bg-[#1D2F6A] text-white text-[11px] font-bold cursor-pointer transition-colors"
                >
                  <Smartphone className="w-3 h-3 text-[#FF9D32]" />
                  <span>{bi('Pair Phone to PC POS', 'ফোন দিয়ে PC POS স্ক্যান')}</span>
                </button>
              )}
            </div>
            <p className="text-xs text-[#64748B] dark:text-slate-400 mt-1">
              {bi(
                'Scan EAN-13, Code 128, UPC, or QR labels via mobile camera or USB/Bluetooth HID scanner.',
                'মোবাইল ক্যামেরা বা USB/ব্লুটুথ HID স্ক্যানারের মাধ্যমে EAN-13, Code 128, UPC বা QR লেবেল স্ক্যান করুন।'
              )}
            </p>
          </div>
        </div>

        {/* Mode Selector Tabs */}
        <div className="flex flex-wrap gap-1.5">
          {modeTabs
            .filter(t => t.visible)
            .map(tab => {
              const Icon = tab.icon;
              const active = scanMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setScanMode(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-[10px] text-xs font-bold border transition-colors cursor-pointer ${
                    active
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                      : 'bg-white dark:bg-[#0E182E] text-slate-700 dark:text-slate-200 border-slate-200 dark:border-[#1F3158] hover:bg-emerald-50 dark:hover:bg-emerald-950/30 hover:border-emerald-300'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
        </div>
      </div>

      {/* Main Responsive Grid */}
      <div className="grid grid-cols-1 min-[1200px]:grid-cols-12 gap-5">
        {/* Left: Scanner Input & Quick Search */}
        <div className="min-[1200px]:col-span-6 min-w-0 space-y-5">
          <div className="bg-white dark:bg-[#101B35] rounded-2xl p-4 sm:p-5 border border-slate-200 dark:border-[#1F3158] shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex p-1 gap-1 rounded-xl bg-slate-100 dark:bg-[#0B1428] border border-slate-200 dark:border-[#1F3158]">
                <button
                  type="button"
                  onClick={() => setInputChannel('camera')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    inputChannel === 'camera'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                  }`}
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>{bi('Camera Scan', 'ক্যামেরা স্ক্যান')}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setInputChannel('hid')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                    inputChannel === 'hid'
                      ? 'bg-emerald-600 text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                  }`}
                >
                  <Usb className="w-3.5 h-3.5" />
                  <span>{bi('USB / Bluetooth HID', 'USB / ব্লুটুথ HID')}</span>
                </button>
              </div>

              <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                {scanMode === 'pos'
                  ? bi('Mode: Add to Sales', 'মোড: বিক্রয়ে যোগ')
                  : scanMode === 'stock_check'
                  ? bi('Mode: Read-Only Stock Check', 'মোড: শুধুমাত্র স্টক যাচাই')
                  : scanMode === 'label'
                  ? bi('Mode: Print Tag', 'মোড: ট্যাগ প্রিন্ট')
                  : bi('Mode: Product Lookup', 'মোড: পণ্য অনুসন্ধান')}
              </span>
            </div>

            {inputChannel === 'camera' ? (
              <CameraBarcodeScanner
                active={inputChannel === 'camera'}
                autoStart={false}
                showManualFallback={false}
                onScan={code => handleScanDetected(code, 'camera')}
              />
            ) : (
              <HardwareScannerInput
                autoFocus={true}
                onScan={(code, src) => handleScanDetected(code, src)}
                label={bi('USB / Bluetooth HID Keyboard-Wedge Input', 'USB / ব্লুটুথ HID স্ক্যানার ইনপুট')}
              />
            )}

            {/* Always-available Manual Search Box */}
            <form onSubmit={handleManualSubmit} className="pt-3 border-t border-slate-100 dark:border-[#1F3158] flex items-center gap-2">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={manualQuery}
                  onChange={e => setManualQuery(e.target.value)}
                  placeholder={bi('Type barcode, SKU, or PROTIVA QR payload...', 'বারকোড, SKU বা PROTIVA QR কোড লিখুন...')}
                  aria-label={bi('Manual barcode or SKU lookup', 'ম্যানুয়াল বারকোড বা SKU অনুসন্ধান')}
                  className="w-full pl-9 pr-3 py-2 text-xs font-mono rounded-[10px] border border-slate-200 dark:border-[#1F3158] bg-slate-50 dark:bg-[#0E182E] text-slate-900 dark:text-white focus:bg-white focus:outline-none focus:ring-2 focus:ring-[#087F8C]/20 focus:border-[#087F8C]"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-[10px] bg-[#101B3F] hover:bg-[#1C2E63] text-white text-xs font-bold cursor-pointer shrink-0"
              >
                {bi('Lookup', 'খুঁজুন')}
              </button>
            </form>
          </div>

          {/* Recent Scans History */}
          <div className="bg-white dark:bg-[#101B35] rounded-2xl p-4 sm:p-5 border border-slate-200 dark:border-[#1F3158] shadow-xs space-y-3">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-[#1F3158]">
              <h2 className="text-xs font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-[#087F8C]" />
                <span>{bi('Recent Scans', 'সাম্প্রতিক স্ক্যান')} ({formatNum(recentScans.length)})</span>
              </h2>
              {recentScans.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearRecent}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-600 hover:text-rose-700 cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>{bi('Clear History', 'ইতিহাস মুছুন')}</span>
                </button>
              )}
            </div>

            {recentScans.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400 py-4 text-center">
                {bi(
                  `No recent scans yet in ${activeBranchName}. Scan any barcode or QR tag to start.`,
                  `${activeBranchName}-এ এখনও কোনো স্ক্যান নেই। শুরু করতে যেকোনো বারকোড বা QR ট্যাগ স্ক্যান করুন।`
                )}
              </p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-[#1F3158] max-h-64 overflow-y-auto">
                {recentScans.slice(0, 12).map(item => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleScanDetected(item.code, 'manual')}
                    className="w-full py-2 px-1.5 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-[#162344]/60 rounded-lg transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        {item.found ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        )}
                        <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {item.productName || bi('Unknown Barcode', 'অজানা বারকোড')}
                        </span>
                        {item.variantLabel && (
                          <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#162344] text-slate-600 dark:text-slate-300 shrink-0">
                            {item.variantLabel}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate pl-5">
                        {item.code}
                      </div>
                    </div>
                    <span className="text-[10px] font-mono text-slate-400 shrink-0">
                      {formatTime(item.scannedAt)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right: Scanned Product Result & Action Workspace */}
        <div className="min-[1200px]:col-span-6 min-w-0">
          {!lastMatch ? (
            <div className="bg-white dark:bg-[#101B35] rounded-2xl p-8 border border-slate-200 dark:border-[#1F3158] shadow-xs flex flex-col items-center justify-center text-center min-h-[340px]">
              <div className="w-14 h-14 rounded-2xl bg-[#087F8C]/10 text-[#087F8C] flex items-center justify-center mb-3">
                <ScanLine className="w-7 h-7" />
              </div>
              <h2 className="text-base font-bold text-[#172033] dark:text-white">
                {bi('Ready to Scan Product', 'পণ্য স্ক্যান করার জন্য প্রস্তুত')}
              </h2>
              <p className="text-xs text-[#64748B] dark:text-slate-400 max-w-sm mt-1.5 leading-relaxed">
                {bi(
                  'Start the mobile camera, scan with a USB/Bluetooth barcode reader, or type a code on the left to inspect product details, check stock, add to POS invoice, or print tags.',
                  'মোবাইল ক্যামেরা চালু করুন, USB/ব্লুটুথ স্ক্যানার দিয়ে স্ক্যান করুন, অথবা বাম পাশে কোড লিখে পণ্যের বিবরণ, স্টক যাচাই, POS ইনভয়েসে যোগ ও ট্যাগ প্রিন্ট করুন।'
                )}
              </p>
            </div>
          ) : !lastMatch.found || !matchedProduct ? (
            <div className="bg-white dark:bg-[#101B35] rounded-2xl p-6 border border-amber-300 dark:border-amber-500/40 shadow-xs space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className="p-2.5 rounded-xl bg-amber-100 dark:bg-amber-500/15 text-amber-700 dark:text-amber-300 shrink-0">
                    <AlertTriangle className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-bold text-slate-900 dark:text-white">
                      {bi('Product Not Found', 'পণ্য পাওয়া যায়নি')}
                    </h2>
                    <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                      {bi(
                        `No active product or variant in ${activeBranchName} matched scanned code:`,
                        `${activeBranchName}-এ স্ক্যান করা কোডের সাথে মিল রয়েছে এমন কোনো সক্রিয় পণ্য বা ভ্যারিয়েন্ট পাওয়া যায়নি:`
                      )}
                    </p>
                    <p className="mt-2 inline-block px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-[#0E182E] border border-slate-200 dark:border-[#1F3158] font-mono text-xs font-bold text-slate-900 dark:text-white break-all">
                      {lastMatch.rawCode}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleClearResult}
                  aria-label={bi('Clear scan result', 'স্ক্যান ফলাফল মুছুন')}
                  className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-[#162344] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="pt-3 border-t border-slate-100 dark:border-[#1F3158] flex flex-wrap items-center gap-2">
                {canCreateProduct ? (
                  <button
                    type="button"
                    onClick={handleAddNewWithBarcode}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-[#087F8C] hover:bg-[#066974] text-white text-xs font-bold cursor-pointer"
                  >
                    <PackagePlus className="w-4 h-4" />
                    <span>{bi('Add New Product with This Barcode', 'এই বারকোড দিয়ে নতুন পণ্য যোগ করুন')}</span>
                  </button>
                ) : (
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    {bi(
                      'Ask a store manager or inventory admin to register this barcode.',
                      'এই বারকোডটি নিবন্ধন করতে স্টোর ম্যানেজার বা ইনভেন্টরি অ্যাডমিনের সাথে যোগাযোগ করুন।'
                    )}
                  </span>
                )}
                <button
                  type="button"
                  onClick={handleClearResult}
                  className="px-3.5 py-2 rounded-[10px] border border-slate-200 dark:border-[#1F3158] bg-slate-50 dark:bg-[#0E182E] text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  {bi('Clear', 'মুছুন')}
                </button>
              </div>
            </div>
          ) : (
            <div className="bg-white dark:bg-[#101B35] rounded-2xl p-5 border border-slate-200 dark:border-[#1F3158] shadow-xs space-y-4">
              {/* Top Result Header */}
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-100 dark:border-[#1F3158]">
                <div className="flex items-start gap-3 min-w-0">
                  <ProductThumbnail
                    src={resolveProductImage(matchedProduct, {
                      colorId: activeVariant?.colorId,
                      variantId: activeVariant?.id,
                      colorName: activeVariant?.color,
                    })}
                    alt={matchedProduct.name}
                    colorHex={
                      activeVariant?.color
                        ? inferColorHex(activeVariant.color, activeVariant.colorHex)
                        : undefined
                    }
                    colorName={activeVariant?.color}
                    size="lg"
                  />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 text-[10px] font-bold uppercase tracking-wider">
                        {bi('Matched', 'মিলেছে')} ({lastMatch.matchType.replace('_', ' ')})
                      </span>
                      <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400">
                        {matchedProduct.category}
                      </span>
                    </div>
                    <h2 className="text-base sm:text-lg font-bold text-[#172033] dark:text-white mt-1 leading-snug">
                      {matchedProduct.name}
                    </h2>
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600 dark:text-slate-300 mt-1">
                      {matchedProduct.brand && <span>{bi('Brand:', 'ব্র্যান্ড:')} <strong>{matchedProduct.brand}</strong></span>}
                      <span className="font-mono">{bi('SKU:', 'SKU:')} <strong>{activeSku}</strong></span>
                      {activeBarcode && (
                        <span className="font-mono">{bi('Barcode:', 'বারকোড:')} <strong>{activeBarcode}</strong></span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-col items-end gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleClearResult}
                    aria-label={bi('Clear scan result', 'স্ক্যান ফলাফল মুছুন')}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 dark:hover:bg-[#162344] cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                  <div className="p-1.5 rounded-lg border border-slate-200 dark:border-[#1F3158] bg-white">
                    <QrCodeSvg
                      value={buildProductQrPayload(
                        matchedProduct.id,
                        activeVariant?.id,
                        activeBarcode
                      )}
                      size={68}
                    />
                  </div>
                </div>
              </div>

              {/* Variant Picker when product has variants */}
              {matchedProduct.hasVariants &&
                Array.isArray(matchedProduct.variants) &&
                matchedProduct.variants.length > 0 && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                        <Layers className="w-3.5 h-3.5 text-[#087F8C]" />
                        <span>
                          {lastMatch.requiresVariantSelection && !activeVariant
                            ? bi('Select Variant (Size / Color):', 'ভ্যারিয়েন্ট নির্বাচন করুন (সাইজ / রঙ):')
                            : bi('Selected Variant & Stock:', 'নির্বাচিত ভ্যারিয়েন্ট ও স্টক:')}
                        </span>
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {bi('Total All Variants:', 'সব ভ্যারিয়েন্ট মিলিয়ে:')} {formatNum(matchedProduct.currentStock)} {matchedProduct.unit}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-40 overflow-y-auto pr-0.5">
                      {matchedProduct.variants
                        .filter(v => v.status !== 'inactive')
                        .map(v => {
                          const isSelected = activeVariant?.id === v.id;
                          return (
                            <button
                              key={v.id}
                              type="button"
                              onClick={() => setSelectedVariantId(v.id)}
                              className={`p-2 rounded-xl border text-left transition-all cursor-pointer ${
                                isSelected
                                  ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/35 ring-1 ring-emerald-600'
                                  : 'border-slate-200 dark:border-[#1F3158] bg-slate-50 dark:bg-[#0E182E] hover:border-emerald-300'
                              }`}
                            >
                              <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                                {[v.color, v.size].filter(Boolean).join(' / ') || bi('Standard', 'সাধারণ')}
                              </div>
                              <div className="flex items-center justify-between mt-1 text-[11px] font-mono-num">
                                <span className="text-slate-600 dark:text-slate-300">
                                  {formatMoney(v.salePrice !== undefined ? v.salePrice : matchedProduct.salePrice)}
                                </span>
                                <span
                                  className={`font-bold ${
                                    v.stock <= 0
                                      ? 'text-rose-600'
                                      : v.stock <= (v.minStockAlert || 5)
                                      ? 'text-amber-600'
                                      : 'text-emerald-600'
                                  }`}
                                >
                                  {formatNum(v.stock)} {matchedProduct.unit}
                                </span>
                              </div>
                            </button>
                          );
                        })}
                    </div>
                  </div>
                )}

              {/* Metrics Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0E182E] border border-slate-200 dark:border-[#1F3158]">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                    {bi('Retail Sale Price', 'খুচরা বিক্রয়মূল্য')}
                  </span>
                  <span className="text-lg font-extrabold font-mono-num text-[#172033] dark:text-white mt-0.5 block">
                    {formatMoney(activePrice)}
                  </span>
                  {matchedProduct.wholesalePrice !== undefined && (
                    <span className="text-[10px] text-slate-500 font-mono-num">
                      {bi('Wholesale:', 'পাইকারি:')} {formatMoney(matchedProduct.wholesalePrice)}
                    </span>
                  )}
                </div>

                <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0E182E] border border-slate-200 dark:border-[#1F3158]">
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                    {bi('Current Stock', 'বর্তমান স্টক')} ({activeBranchName})
                  </span>
                  <span
                    className={`text-lg font-extrabold font-mono-num mt-0.5 block ${
                      isOutOfStock
                        ? 'text-rose-600 dark:text-rose-400'
                        : isLowStock
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }`}
                  >
                    {formatNum(activeStock)} {matchedProduct.unit}
                  </span>
                  <span className="text-[10px] font-semibold text-slate-500">
                    {isOutOfStock
                      ? bi('Out of stock', 'স্টক শেষ')
                      : isLowStock
                      ? bi(`Low stock (Alert ≤ ${activeMinAlert})`, `স্টক কম (সতর্কতা ≤ ${formatNum(activeMinAlert)})`)
                      : bi('In stock & ready', 'স্টকে পর্যাপ্ত আছে')}
                  </span>
                </div>

                {canViewCost && (
                  <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#0E182E] border border-slate-200 dark:border-[#1F3158] col-span-2 sm:col-span-1">
                    <span className="text-[11px] text-slate-500 dark:text-slate-400 block">
                      {bi('Cost & Min Safe Price', 'ক্রয়মূল্য ও সর্বনিম্ন বিক্রয়সীমা')}
                    </span>
                    <span className="text-sm font-bold font-mono-num text-slate-800 dark:text-slate-200 mt-1 block">
                      {bi('Cost:', 'ক্রয়:')} {formatMoney(activeCost)}
                    </span>
                    {matchedProduct.minSalePrice !== undefined && (
                      <span className="text-[10px] text-rose-600 dark:text-rose-400 font-mono-num font-semibold">
                        {bi('Floor:', 'সর্বনিম্ন:')} {formatMoney(matchedProduct.minSalePrice)}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {posScanStatus && (
                <div
                  data-testid="scanner-pos-status"
                  className={`px-3.5 py-2.5 rounded-xl border text-xs font-semibold flex flex-wrap items-center justify-between gap-2 ${
                    posScanStatus.tone === 'added'
                      ? 'bg-emerald-50 dark:bg-emerald-950/35 border-emerald-300 dark:border-emerald-700 text-emerald-900 dark:text-emerald-200'
                      : 'bg-amber-50 dark:bg-amber-950/35 border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {posScanStatus.tone === 'added' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                    )}
                    <span>{posScanStatus.text}</span>
                  </div>
                  {canCreatePos && totalPosCartUnits > 0 && (
                    <button
                      type="button"
                      onClick={() => onNavigateTab('pos')}
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer shrink-0"
                    >
                      {bi('Open POS', 'POS খুলুন')} ({formatNum(totalPosCartUnits)})
                    </button>
                  )}
                </div>
              )}

              {/* Action Buttons (RBAC-Gated) */}
              <div className="pt-3 border-t border-slate-100 dark:border-[#1F3158] flex flex-wrap items-center gap-2">
                {canCreatePos && (
                  <button
                    type="button"
                    disabled={isOutOfStock}
                    onClick={handleAddScannedToPos}
                    className="inline-flex items-center gap-1.5 px-4 py-2 min-h-[40px] rounded-[10px] bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                  >
                    <ShoppingCart className="w-3.5 h-3.5" />
                    <span>
                      {isOutOfStock
                        ? bi('Out of Stock', 'স্টক শেষ')
                        : inCartQtyForMatched > 0
                        ? bi(`Add +1 to POS Cart (${inCartQtyForMatched} in cart)`, `POS কার্টে +১ যোগ (${formatNum(inCartQtyForMatched)}টি কার্টে)`)
                        : bi('Add to POS Cart', 'POS কার্টে যোগ করুন')}
                    </span>
                  </button>
                )}

                {canCreatePos && totalPosCartUnits > 0 && (
                  <button
                    type="button"
                    onClick={() => onNavigateTab('pos')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-[10px] border border-emerald-300 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-bold cursor-pointer"
                  >
                    <span>{bi('Checkout POS', 'POS চেকআউট')} ({formatNum(totalPosCartUnits)})</span>
                  </button>
                )}

                {canPrintLabel && (
                  <button
                    type="button"
                    onClick={handlePrintScannedLabel}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-[10px] bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold cursor-pointer"
                  >
                    <Tag className="w-3.5 h-3.5" />
                    <span>{bi('Print Label', 'লেবেল প্রিন্ট')}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setScanMode('stock_check')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-[10px] border border-slate-200 dark:border-[#1F3158] bg-slate-50 dark:bg-[#0E182E] hover:bg-slate-100 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <Boxes className="w-3.5 h-3.5 text-emerald-600" />
                  <span>{bi('Check Stock', 'স্টক যাচাই')}</span>
                </button>

                <button
                  type="button"
                  onClick={handleOpenProduct}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-[10px] border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#162344] hover:bg-slate-50 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>{bi('Open Product', 'পণ্য দেখুন')}</span>
                </button>

                <button
                  type="button"
                  onClick={handleClearResult}
                  className="ml-auto px-3 py-2 min-h-[40px] rounded-[10px] text-xs font-semibold text-slate-500 hover:text-slate-800 dark:hover:text-white cursor-pointer"
                >
                  {bi('Clear Scan Result', 'ফলাফল মুছুন')}
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Read-only Detail Modal for roles without product_management edit */}
      <ProductDetailGalleryModal
        product={detailModalProduct}
        showcaseMode={!canViewCost}
        canManagePhotos={false}
        onClose={() => setDetailModalProduct(null)}
        onManagePhotos={() => {}}
        onAddToPOS={
          canCreatePos
            ? (prod, variant, colorId) => {
                setPendingPosSelection({
                  productId: prod.id,
                  variantId: variant?.id,
                  colorId: colorId || variant?.colorId,
                });
                onNavigateTab('pos');
              }
            : undefined
        }
      />
    </div>
  );
};
