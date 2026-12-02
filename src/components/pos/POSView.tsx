import React, { useState, useMemo, useRef, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import {
  Product,
  ProductVariant,
  SaleItem,
  PaymentMethod,
  Sale,
  SalePayment,
  ComboOffer,
  ComboPackageSaleRecord,
  InstallmentAgreement,
  InstallmentDurationMonths,
} from '../../types';
import { formatCurrency, toBnNumber } from '../../utils/formatters';
import { InvoiceModal } from './InvoiceModal';
import { SearchableCombobox, ComboboxOption } from '../common/SearchableCombobox';
import { ProductThumbnail } from '../common/ProductThumbnail';
import {
  inferColorHex,
  normalizeColorKey,
  resolveColorIdForVariant,
  resolveProductColors,
  resolveProductImage,
} from '../../utils/productImageResolver';
import {
  buildInstallmentItemsFromSaleItems,
  calculateInstallmentSchedule,
  getDefaultFirstDueDate,
  getTodayIsoDate,
} from '../../utils/installmentUtils';
import { InstallmentSlipPreviewModal } from '../installments/InstallmentSlipPreviewModal';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import {
  Search,
  Barcode,
  ShoppingCart,
  Trash2,
  Plus,
  Minus,
  UserPlus,
  CreditCard,
  X,
  Layers,
  Banknote,
  Smartphone,
  Landmark,
  ArrowRight,
  ArrowLeft,
  Check,
  Receipt,
  ShoppingBag,
  AlertTriangle,
  ShieldCheck,
  Lock,
  Gift,
  Sparkles,
  Percent,
  Camera,
  CheckCircle2,
  Package,
  ChevronDown,
  ChevronUp,
  CalendarClock,
} from 'lucide-react';
import { comboOfferService, DetectedOfferMatch } from '../../services/comboOfferService';
import { ScannerModal } from '../scanner/ScannerModal';
import { useHardwareScanner } from '../../hooks/useHardwareScanner';
import {
  getScannerHidPreferences,
  lookupProductByScannedCode,
  playScanBeep,
  ScannedProductMatch,
} from '../../utils/scannerLookup';
import {
  detectBelowFloorItems,
  resetViolatedItemsToSafePrice,
  buildApprovalPayloads,
} from '../../utils/minPriceUtils';
import { addDaysToIsoDate } from '../../utils/dueManagementUtils';
import { belowFloorService } from '../../services/belowFloorService';
import { speakVoiceEvent } from '../../utils/voiceAssistant';
import { isSupabaseConfigured } from '../../lib/supabase';

export const POSView: React.FC = () => {
  const {
    products,
    categories: appCategories,
    customers,
    accounts,
    addCustomer,
    recordSale,
    settings,
    branches,
    activeBranchId,
    activeBusinessId,
    currentUserRole,
    user,
    isAdmin,
    currentEmployee,
    employees,
    addAuditLog,
    comboOffers,
    posCart: cart,
    setPosCart: setCart,
    pendingPosSelection,
    setPendingPosSelection,
    createInstallmentAgreement,
    isOnline,
    reloadBelowFloorApprovals,
  } = useApp();
  const feedback = useActionFeedback();
  const isBn = false;
  const lang = settings.language;

  // Active products only (excluding soft-deleted)
  const activeProducts = useMemo(() => {
    return products.filter(p => p.isActive !== false);
  }, [products]);

  // Search & Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [barcodeInput, setBarcodeInput] = useState('');

  // Catalog view tab (Products vs Combo Offers)
  const [catalogViewTab, setCatalogViewTab] = useState<'products' | 'combos'>('products');

  // Cart (shared with ScannerView) & Combo Package Cart
  const cartRef = useRef<SaleItem[]>(cart);
  cartRef.current = cart;
  const [comboCart, setComboCart] = useState<{
    instanceId: string;
    offer: ComboOffer;
    quantity: number;
    expanded: boolean;
  }[]>([]);
  const [isMobileCartOpen, setIsMobileCartOpen] = useState(false);
  const [mobileCheckoutTab, setMobileCheckoutTab] = useState<'cart' | 'checkout'>('cart');
  const [isClearCartConfirmOpen, setIsClearCartConfirmOpen] = useState(false);
  const [isAdminLossConfirmOpen, setIsAdminLossConfirmOpen] = useState(false);

  // Customer
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [showAddCustomerModal, setShowAddCustomerModal] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustMobile, setNewCustMobile] = useState('');

  const customerOptions = useMemo<ComboboxOption[]>(() => {
    const walkIn: ComboboxOption = {
      id: '',
      label: 'Walk-in Customer (Cash)',
      sublabel: 'Default retail cash counter',
      searchText: 'walk in cash default retail',
    };
    const list = customers.map(c => ({
      id: c.id,
      label: c.name,
      sublabel: [c.mobile, c.address].filter(Boolean).join(' · ') || 'Registered customer',
      badge: c.currentDue > 0 ? `Due: ৳${c.currentDue}` : undefined,
      searchText: `${c.name} ${c.mobile || ''} ${c.address || ''}`,
    }));
    return [walkIn, ...list];
  }, [customers]);

  // Bill & Payment
  const [orderDiscount, setOrderDiscount] = useState<number>(0);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [tenderedAmount, setTenderedAmount] = useState<number | ''>('');
  const [notes, setNotes] = useState('');
  const [isSubmittingSale, setIsSubmittingSale] = useState(false);

  // Mixed Payment Split Inputs
  const [mixedCash, setMixedCash] = useState<number | ''>('');
  const [mixedBkash, setMixedBkash] = useState<number | ''>('');
  const [mixedNagad, setMixedNagad] = useState<number | ''>('');
  const [mixedBank, setMixedBank] = useState<number | ''>('');

  // Variant Modal & Color Filter inside Variant Modal
  const [variantProduct, setVariantProduct] = useState<Product | null>(null);
  const [variantModalColorFilter, setVariantModalColorFilter] = useState<string>('all');

  // Completed Invoice Modal, Credit Due Date & Optional Installment Plan
  const [completedSale, setCompletedSale] = useState<Sale | null>(null);
  const [creditDueDate, setCreditDueDate] = useState<string>(() => addDaysToIsoDate(getTodayIsoDate(), 7));
  const [isInstallmentPlan, setIsInstallmentPlan] = useState(false);
  const [installmentDurationMonths, setInstallmentDurationMonths] = useState<InstallmentDurationMonths>(6);
  const [installmentFirstDueDate, setInstallmentFirstDueDate] = useState<string>(getDefaultFirstDueDate());
  const [completedInstallmentAgreement, setCompletedInstallmentAgreement] = useState<InstallmentAgreement | null>(null);
  const [isInstallmentSlipModalOpen, setIsInstallmentSlipModalOpen] = useState(false);

  // Min Safe Price Protection & Server-Verified Admin Auth Modal
  const [isAdminAuthModalOpen, setIsAdminAuthModalOpen] = useState(false);
  const [adminAuthMode, setAdminAuthMode] = useState<'pin' | 'credentials'>('pin');
  const [adminAuthPin, setAdminAuthPin] = useState('');
  const [adminAuthEmail, setAdminAuthEmail] = useState('');
  const [adminAuthPassword, setAdminAuthPassword] = useState('');
  const [belowFloorReason, setBelowFloorReason] = useState('');
  const [adminAuthLoading, setAdminAuthLoading] = useState(false);
  const [adminAuthError, setAdminAuthError] = useState<string | null>(null);
  const [approvedAdminName, setApprovedAdminName] = useState<string | null>(null);
  const [approvedToken, setApprovedToken] = useState<string | null>(null);
  const [approvedReasonText, setApprovedReasonText] = useState<string>('');

  // Applied Combo / Bundle Offers
  const [appliedOffers, setAppliedOffers] = useState<{ offerId: string; offerName: string; discountAmount: number; offerType: string }[]>([]);

  // Scanner Modal & Non-blocking Status Notice
  const [isScannerModalOpen, setIsScannerModalOpen] = useState(false);
  const [posNotice, setPosNotice] = useState<{ tone: 'success' | 'warning' | 'error'; text: string } | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

  const barcodeInputRef = useRef<HTMLInputElement>(null);
  const inFlightSubmitRef = useRef(false);
  const pendingClientTxIdRef = useRef<string | null>(null);

  const showPosNotice = (tone: 'success' | 'warning' | 'error', text: string) => {
    setPosNotice({ tone, text });
    if (tone === 'warning') {
      feedback.showWarning('POS Notice', text, 'pos_inline_notice');
    } else if (tone === 'error') {
      feedback.showError('POS Error', text, { id: 'pos_inline_notice' });
    }
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setPosNotice(null);
      noticeTimerRef.current = null;
    }, 3200);
  };

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
      feedback.dismiss('pos_checkout');
      feedback.dismiss('pos_inline_notice');
    };
  }, [feedback]);

  // Categories extraction (unified from appCategories and active products)
  const allCategories = useMemo(() => {
    const set = new Set<string>();
    appCategories.forEach(c => c.name && set.add(c.name));
    activeProducts.forEach(p => {
      if (p.category) set.add(p.category);
    });
    return Array.from(set);
  }, [appCategories, activeProducts]);

  // Filtered Products
  const filteredProducts = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return activeProducts.filter(p => {
      const matchSearch =
        !q ||
        (p.name || '').toLowerCase().includes(q) ||
        (p.code || '').toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q) ||
        (p.brand && p.brand.toLowerCase().includes(q)) ||
        (Array.isArray(p.variants) &&
          p.variants.some(
            v =>
              (v.sku || '').toLowerCase().includes(q) ||
              (v.barcode || '').toLowerCase().includes(q) ||
              [v.color, v.size].filter(Boolean).join(' ').toLowerCase().includes(q)
          ));

      const matchCategory = selectedCategory === 'all' || p.category === selectedCategory;

      return matchSearch && matchCategory;
    });
  }, [activeProducts, searchQuery, selectedCategory]);

  // Eligible Custom Combo Offers for POS (active, valid schedule/limit, branch-compatible)
  const posComboOffers = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    const now = new Date();
    return comboOffers
      .filter(offer => {
        if (!offer.items || offer.items.length === 0) return false;
        const validity = comboOfferService.isOfferCurrentlyValid(offer, now);
        if (!validity.valid) return false;
        const fulfillment = comboOfferService.checkOfferFulfillment(offer, activeProducts, 1, activeBranchId);
        if (!fulfillment.branchCompatible) return false;
        if (!q) return true;
        return (
          offer.name.toLowerCase().includes(q) ||
          (offer.comboCategory || '').toLowerCase().includes(q) ||
          (offer.description || '').toLowerCase().includes(q) ||
          offer.items.some(it => (it.productName || '').toLowerCase().includes(q))
        );
      })
      .sort((a, b) => (b.priorityRank || 0) - (a.priorityRank || 0));
  }, [comboOffers, activeProducts, activeBranchId, searchQuery]);

  // Build combined SaleItems from regular cart + comboCart for unified stock & financial validation
  const buildAllocatedComboSaleItems = (
    targetComboCart: typeof comboCart,
    approverName?: string
  ): SaleItem[] => {
    const result: SaleItem[] = [];
    targetComboCart.forEach(entry => {
      const allocated = comboOfferService.allocateComboComponentRevenues(
        entry.offer.items,
        activeProducts,
        entry.offer.finalComboPrice,
        entry.quantity
      );
      allocated.forEach(comp => {
        result.push({
          productId: comp.productId,
          productName: comp.productName,
          sku: comp.sku,
          unitPrice: comp.allocatedUnitPrice,
          regularUnitPrice: comp.regularUnitPrice,
          purchasePrice: comp.purchasePrice,
          quantity: comp.totalQty,
          discount: comp.discountTotal,
          total: comp.allocatedTotal,
          variantId: comp.variantId,
          variantDetails: comp.variantDetails,
          imageUrl: comp.imageUrl,
          category: comp.category,
          isFreeItem: comp.isFree,
          comboOfferId: entry.offer.id,
          comboOfferName: entry.offer.name,
          comboInstanceId: entry.instanceId,
          comboQuantity: entry.quantity,
          approvedDiscountBy: approverName || undefined,
        });
      });
    });
    return result;
  };

  // Add Custom Combo Package to Cart with aggregate stock check
  const addComboToCart = (offer: ComboOffer): { ok: boolean; message: string } => {
    const existingIdx = comboCart.findIndex(c => c.offer.id === offer.id);
    const nextComboCart = existingIdx > -1
      ? comboCart.map((c, idx) => (idx === existingIdx ? { ...c, quantity: c.quantity + 1 } : c))
      : [
          ...comboCart,
          {
            instanceId: `cmb-${offer.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            offer,
            quantity: 1,
            expanded: false,
          },
        ];

    const newQty = existingIdx > -1 ? comboCart[existingIdx].quantity + 1 : 1;
    if (offer.maxUsageLimit && offer.usageCount + newQty > offer.maxUsageLimit) {
      const msg = `Usage limit reached for "${offer.name}" (max ${offer.maxUsageLimit}).`;
      showPosNotice('warning', msg);
      return { ok: false, message: msg };
    }

    const combinedItems = [...cart, ...buildAllocatedComboSaleItems(nextComboCart)];
    const validation = comboOfferService.validateAggregateCartStock(combinedItems, activeProducts, activeBranchId);
    if (!validation.valid) {
      const msg = validation.errors[0] || `Insufficient stock for combo "${offer.name}".`;
      showPosNotice('warning', msg);
      speakVoiceEvent('stock_out');
      return { ok: false, message: msg };
    }

    pendingClientTxIdRef.current = null;
    setComboCart(nextComboCart);
    const msg = `Added combo "${offer.name}" (Qty: ${newQty})`;
    showPosNotice('success', msg);
    speakVoiceEvent('product_added');
    return { ok: true, message: msg };
  };

  const updateComboCartQuantity = (instanceId: string, newQty: number) => {
    if (newQty <= 0) {
      pendingClientTxIdRef.current = null;
      setComboCart(prev => prev.filter(c => c.instanceId !== instanceId));
      return;
    }

    const target = comboCart.find(c => c.instanceId === instanceId);
    if (!target) return;
    if (target.offer.maxUsageLimit && target.offer.usageCount + newQty > target.offer.maxUsageLimit) {
      showPosNotice('warning', `Max usage limit (${target.offer.maxUsageLimit}) reached for "${target.offer.name}".`);
      return;
    }

    const nextComboCart = comboCart.map(c =>
      c.instanceId === instanceId ? { ...c, quantity: newQty } : c
    );
    const combinedItems = [...cart, ...buildAllocatedComboSaleItems(nextComboCart)];
    const validation = comboOfferService.validateAggregateCartStock(combinedItems, activeProducts, activeBranchId);
    if (!validation.valid) {
      showPosNotice('warning', validation.errors[0] || 'Insufficient stock to increase combo quantity.');
      return;
    }

    pendingClientTxIdRef.current = null;
    setComboCart(nextComboCart);
  };

  const toggleComboCartExpanded = (instanceId: string) => {
    setComboCart(prev =>
      prev.map(c => (c.instanceId === instanceId ? { ...c, expanded: !c.expanded } : c))
    );
  };

  const removeComboFromCart = (instanceId: string) => {
    pendingClientTxIdRef.current = null;
    setComboCart(prev => prev.filter(c => c.instanceId !== instanceId));
  };

  // Add Product to Cart with synchronous aggregate stock check & non-blocking feedback
  const addToCart = (product: Product, variant?: ProductVariant): { ok: boolean; message: string } => {
    const availableStock = variant ? variant.stock : product.currentStock;
    const label = `${product.name}${variant ? ` (${[variant.color, variant.size].filter(Boolean).join(' / ')})` : ''}`;

    if (availableStock <= 0) {
      const msg = `${label} is currently out of stock!`;
      showPosNotice('warning', msg);
      speakVoiceEvent('stock_out');
      return { ok: false, message: msg };
    }

    const currentCart = cartRef.current;
    const existingIndex = currentCart.findIndex(
      item => item.productId === product.id && (variant ? item.variantId === variant.id : !item.variantId)
    );

    const unitPrice =
      variant?.salePrice !== undefined
        ? variant.salePrice
        : variant?.additionalPrice
        ? product.salePrice + variant.additionalPrice
        : product.salePrice;

    const purchasePrice =
      variant?.purchasePrice !== undefined
        ? variant.purchasePrice
        : product.purchasePrice;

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

    const candidateRegular: SaleItem[] =
      existingIndex > -1
        ? currentCart.map((item, idx) => {
            if (idx !== existingIndex) return item;
            const newQty = item.quantity + 1;
            return {
              ...item,
              quantity: newQty,
              total: newQty * item.unitPrice - item.discount,
            };
          })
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

    const aggregateCheck = comboOfferService.validateAggregateCartStock(
      [...candidateRegular, ...buildAllocatedComboSaleItems(comboCart)],
      activeProducts,
      activeBranchId
    );
    if (!aggregateCheck.valid) {
      const msg = aggregateCheck.errors[0] || `Only ${availableStock} ${product.unit} available for ${label}!`;
      showPosNotice('warning', msg);
      speakVoiceEvent('stock_out');
      return { ok: false, message: msg };
    }

    pendingClientTxIdRef.current = null;
    const nextQty = existingIndex > -1 ? currentCart[existingIndex].quantity + 1 : 1;

    cartRef.current = candidateRegular;
    setCart(candidateRegular);

    setVariantProduct(null);
    const msg = `Added ${label} (Qty: ${nextQty})`;
    showPosNotice('success', msg);
    const lowThreshold = variant?.minStockAlert ?? product.minStockAlert ?? 5;
    const remainingAfterAdd = Math.max(0, availableStock - nextQty);
    if (remainingAfterAdd <= lowThreshold) {
      speakVoiceEvent('product_added', { followUpEvent: 'stock_low' });
    } else {
      speakVoiceEvent('product_added');
    }
    return { ok: true, message: msg };
  };

  const applyScannedMatchToPos = (match: ScannedProductMatch): { ok: boolean; message: string } => {
    if (!match.found || !match.product) {
      const msg = `Product Not Found: No active product matched "${match.rawCode}".`;
      showPosNotice('error', msg);
      return { ok: false, message: msg };
    }

    if (match.requiresVariantSelection && !match.variant) {
      setVariantModalColorFilter('all');
      setVariantProduct(match.product);
      setIsScannerModalOpen(false);
      const msg = `Select color/size variant for ${match.product.name}.`;
      showPosNotice('warning', msg);
      return { ok: true, message: msg };
    }

    return addToCart(match.product, match.variant);
  };

  const isAnyPosModalOpen = Boolean(
    isScannerModalOpen ||
      variantProduct ||
      isAdminAuthModalOpen ||
      isClearCartConfirmOpen ||
      isAdminLossConfirmOpen ||
      showAddCustomerModal ||
      completedSale
  );

  const hidPrefs = getScannerHidPreferences();
  const { emitScan: emitHidScan, isTerminatorKey } = useHardwareScanner({
    enabled: !isAnyPosModalOpen,
    terminator: hidPrefs.terminator,
    duplicateCooldownMs: Math.min(250, hidPrefs.duplicateCooldownMs),
    onScan: code => {
      const match = lookupProductByScannedCode(code, activeProducts, activeBranchId);
      const result = applyScannedMatchToPos(match);
      if (hidPrefs.beepOnScan) {
        playScanBeep(result.ok ? 'success' : 'error');
      }
      window.requestAnimationFrame(() => {
        barcodeInputRef.current?.focus();
      });
    },
    captureUnfocusedWedge: true,
  });

  // Handle Barcode Scan & SKU direct search
  const handleBarcodeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const query = barcodeInput.trim();
    if (!query) return;
    const match = lookupProductByScannedCode(query, activeProducts, activeBranchId);
    const result = applyScannedMatchToPos(match);
    if (hidPrefs.beepOnScan) {
      playScanBeep(result.ok ? 'success' : 'error');
    }
    setBarcodeInput('');
    window.requestAnimationFrame(() => {
      barcodeInputRef.current?.focus();
    });
  };

  // Handle item handoff from Apparel Photo Catalog
  useEffect(() => {
    if (!pendingPosSelection) return;
    const prod = activeProducts.find(p => p.id === pendingPosSelection.productId);
    setPendingPosSelection(null);
    if (!prod || prod.currentStock <= 0) return;

    if (pendingPosSelection.variantId && prod.variants) {
      const matchedVariant = prod.variants.find(v => v.id === pendingPosSelection.variantId);
      if (matchedVariant && matchedVariant.stock > 0) {
        addToCart(prod, matchedVariant);
        return;
      }
    }

    if (prod.hasVariants && prod.variants && prod.variants.length > 0) {
      setVariantModalColorFilter(pendingPosSelection.colorId || 'all');
      setVariantProduct(prod);
    } else {
      addToCart(prod);
    }
  }, [pendingPosSelection, activeProducts]);

  // Update Cart Item Quantity (aggregate stock aware across regular + combo cart)
  const updateQuantity = (index: number, newQty: number) => {
    if (newQty <= 0) {
      removeFromCart(index);
      return;
    }

    const currentCart = cartRef.current;
    const item = currentCart[index];
    if (!item) return;

    const candidateRegular = currentCart.map((c, i) =>
      i === index ? { ...c, quantity: newQty, total: newQty * c.unitPrice - c.discount } : c
    );
    const aggregateCheck = comboOfferService.validateAggregateCartStock(
      [...candidateRegular, ...buildAllocatedComboSaleItems(comboCart)],
      activeProducts,
      activeBranchId
    );
    if (!aggregateCheck.valid) {
      showPosNotice('warning', aggregateCheck.errors[0] || `Insufficient stock for ${item.productName}!`);
      return;
    }

    pendingClientTxIdRef.current = null;
    cartRef.current = candidateRegular;
    setCart(candidateRegular);
    setApprovedAdminName(null);
    setApprovedToken(null);
  };

  // Inline Cart Unit Price & Discount Editors (per-product independent floor protection)
  const updateCartItemPrice = (index: number, nextUnitPrice: number) => {
    const cleanPrice = Math.max(0, Number.isFinite(nextUnitPrice) ? Math.round(nextUnitPrice * 100) / 100 : 0);
    const next = cartRef.current.map((item, i) => {
      if (i !== index) return item;
      const lineTotal = Math.max(0, Math.round((cleanPrice * item.quantity - (item.discount || 0)) * 100) / 100);
      return { ...item, unitPrice: cleanPrice, total: lineTotal };
    });
    pendingClientTxIdRef.current = null;
    cartRef.current = next;
    setCart(next);
    setApprovedAdminName(null);
    setApprovedToken(null);
  };

  const updateCartItemDiscount = (index: number, nextDiscount: number) => {
    const cleanDisc = Math.max(0, Number.isFinite(nextDiscount) ? Math.round(nextDiscount * 100) / 100 : 0);
    const next = cartRef.current.map((item, i) => {
      if (i !== index) return item;
      const maxLineGross = item.unitPrice * item.quantity;
      const boundedDisc = Math.min(cleanDisc, maxLineGross);
      const lineTotal = Math.max(0, Math.round((maxLineGross - boundedDisc) * 100) / 100);
      return { ...item, discount: boundedDisc, total: lineTotal };
    });
    pendingClientTxIdRef.current = null;
    cartRef.current = next;
    setCart(next);
    setApprovedAdminName(null);
    setApprovedToken(null);
  };

  const handleAdjustSellingPricesToSafeFloor = () => {
    const adjusted = resetViolatedItemsToSafePrice(cartRef.current, activeProducts);
    pendingClientTxIdRef.current = null;
    cartRef.current = adjusted;
    setCart(adjusted);
    setApprovedAdminName(null);
    setApprovedToken(null);
    setAdminAuthError(null);
    showPosNotice('success', 'Selling prices adjusted to minimum safe floor.');
  };

  // Remove Item
  const removeFromCart = (index: number) => {
    pendingClientTxIdRef.current = null;
    const next = cartRef.current.filter((_, i) => i !== index);
    cartRef.current = next;
    setCart(next);
    setApprovedAdminName(null);
    setApprovedToken(null);
  };

  // Clear Cart
  const executeClearCart = () => {
    pendingClientTxIdRef.current = null;
    cartRef.current = [];
    setCart([]);
    setComboCart([]);
    setOrderDiscount(0);
    setTenderedAmount('');
    setMixedCash('');
    setMixedBkash('');
    setMixedNagad('');
    setMixedBank('');
    setAppliedOffers([]);
    setApprovedAdminName(null);
    setApprovedToken(null);
    setApprovedReasonText('');
    setBelowFloorReason('');
    setIsClearCartConfirmOpen(false);
  };

  const clearCart = () => {
    if (cart.length === 0 && comboCart.length === 0) return;
    setIsClearCartConfirmOpen(true);
  };

  // Auto-detect applicable combo offers for current cart
  const detectedComboOffers = useMemo(() => {
    return comboOfferService.detectApplicableOffers(
      cart,
      comboOffers,
      activeBranchId,
      selectedCustomerId,
      products
    );
  }, [cart, comboOffers, activeBranchId, selectedCustomerId, products]);

  // Re-validate applied combo offers whenever cart/branch/customer eligibility changes
  useEffect(() => {
    setAppliedOffers(prev => {
      if (prev.length === 0) return prev;
      const eligibleMap = new Map<string, DetectedOfferMatch>();
      detectedComboOffers.forEach(d => {
        if (!d.isPartialMatch && d.discountAmount > 0) {
          eligibleMap.set(d.offer.id, d);
        }
      });
      let changed = false;
      const next: NonNullable<Sale['appliedOffers']> = [];
      for (const applied of prev) {
        const match = eligibleMap.get(applied.offerId);
        if (!match) {
          changed = true;
          continue;
        }
        if (match.discountAmount !== applied.discountAmount) {
          changed = true;
        }
        next.push({
          ...applied,
          discountAmount: match.discountAmount,
        });
      }
      return changed ? next : prev;
    });
  }, [detectedComboOffers]);

  // Combined discount from applied combo offers
  const comboDiscountTotal = useMemo(() => {
    return appliedOffers.reduce((sum, o) => sum + (o.discountAmount || 0), 0);
  }, [appliedOffers]);

  const handleApplyComboOffer = (detected: DetectedOfferMatch) => {
    if (detected.isPartialMatch || detected.discountAmount <= 0) return;
    if (appliedOffers.some(o => o.offerId === detected.offer.id)) return;
    setAppliedOffers(prev => [
      ...prev,
      {
        offerId: detected.offer.id,
        offerName: detected.offer.name,
        discountAmount: detected.discountAmount,
        offerType: detected.offer.offerType,
      },
    ]);
  };

  const handleRemoveComboOffer = (offerId: string) => {
    setAppliedOffers(prev => prev.filter(o => o.offerId !== offerId));
  };

  // Bill Calculations (Combo packages contribute finalComboPrice * qty cleanly with zero double-counting)
  const regularItemCount = cart.reduce((sum, item) => sum + item.quantity, 0);
  const comboPackageCount = comboCart.reduce((sum, c) => sum + c.quantity, 0);
  const cartItemCount = regularItemCount + comboPackageCount;
  const hasAnyCartItems = cart.length > 0 || comboCart.length > 0;

  const regularSubtotal = cart.reduce((sum, item) => sum + (item.quantity * item.unitPrice), 0);
  const comboPackageSubtotal = comboCart.reduce((sum, c) => sum + (c.offer.finalComboPrice * c.quantity), 0);
  const comboIncludedSavings = comboCart.reduce(
    (sum, c) => sum + Math.max(0, c.offer.regularTotalPrice - c.offer.finalComboPrice) * c.quantity,
    0
  );

  const subtotal = Math.round((regularSubtotal + comboPackageSubtotal) * 100) / 100;
  const itemsDiscount = cart.reduce((sum, item) => sum + item.discount, 0);
  const totalDiscount = Math.round((itemsDiscount + (orderDiscount || 0) + comboDiscountTotal) * 100) / 100;
  const taxableAmount = Math.max(0, Math.round((subtotal - totalDiscount) * 100) / 100);
  const vatTaxRate = settings.vatTaxRate || 0;
  const vatTaxAmount = Math.round((taxableAmount * vatTaxRate) / 100);
  const grandTotal = Math.max(0, Math.round((taxableAmount + vatTaxAmount) * 100) / 100);

  // Mixed Payment Total
  const mixedTotal = (Number(mixedCash) || 0) + (Number(mixedBkash) || 0) + (Number(mixedNagad) || 0) + (Number(mixedBank) || 0);

  // Paid & Due amounts
  let effectivePaid = 0;
  if (paymentMethod === 'due') {
    effectivePaid = 0;
  } else if (paymentMethod === 'mixed') {
    effectivePaid = mixedTotal;
  } else {
    effectivePaid = tenderedAmount === '' ? grandTotal : Math.max(0, Number(tenderedAmount) || 0);
  }

  const changeReturn = effectivePaid > grandTotal ? effectivePaid - grandTotal : 0;
  const dueAmount = effectivePaid < grandTotal ? grandTotal - effectivePaid : 0;

  // Selected Customer details
  const selectedCustomer = customers.find(c => c.id === selectedCustomerId);

  // Total Landed / Break-even Cost across regular items + combo components
  const allocatedComboItemsPreview = useMemo(
    () => buildAllocatedComboSaleItems(comboCart),
    [comboCart, activeProducts]
  );

  const cartTotalCost = useMemo(() => {
    const regCost = cart.reduce((sum, item) => sum + (item.purchasePrice * item.quantity), 0);
    const cmbCost = allocatedComboItemsPreview.reduce((sum, item) => sum + (item.purchasePrice * item.quantity), 0);
    return regCost + cmbCost;
  }, [cart, allocatedComboItemsPreview]);

  const cartMinSafeFloor = useMemo(() => {
    const regFloor = cart.reduce((sum, item) => {
      const prod = activeProducts.find(p => p.id === item.productId);
      const minP = prod?.minSalePrice || prod?.totalUnitCost || prod?.purchasePrice || item.purchasePrice;
      return sum + (minP * item.quantity);
    }, 0);
    const cmbFloor = comboCart.reduce((sum, c) => {
      const minFloor = c.offer.minSafeSellingPrice || c.offer.totalCostOfGoods || 0;
      return sum + minFloor * c.quantity;
    }, 0);
    return Math.round((regFloor + cmbFloor) * 100) / 100;
  }, [cart, comboCart, activeProducts]);

  // Per-product independent Min Safe Price validation (Module 2)
  const belowFloorViolations = useMemo(
    () => detectBelowFloorItems(cart, activeProducts),
    [cart, activeProducts]
  );

  const isBelowSafeFloor =
    hasAnyCartItems && (belowFloorViolations.length > 0 || grandTotal < cartMinSafeFloor);

  // Complete Sale
  const handleCompleteSale = async (
    adminNameOverride?: string,
    overrideToken?: string,
    overrideReason?: string
  ) => {
    if (isSubmittingSale || inFlightSubmitRef.current) return;
    if (!hasAnyCartItems) {
      showPosNotice('warning', 'Cart is empty!');
      return;
    }

    if (dueAmount > 0 && !selectedCustomerId) {
      showPosNotice('warning', 'Customer selection required for due/credit sales!');
      speakVoiceEvent('customer_required');
      return;
    }

    if (!isOnline && isSupabaseConfigured && settings.offlineSalesEnabled === false) {
      showPosNotice('error', 'Offline POS sales are disabled by Administrator in Settings.');
      return;
    }

    // Re-validate aggregate branch inventory across regular + combo items right before checkout
    const preCheckItems = [...cart, ...buildAllocatedComboSaleItems(comboCart)];
    const stockValidation = comboOfferService.validateAggregateCartStock(
      preCheckItems,
      activeProducts,
      activeBranchId
    );
    if (!stockValidation.valid) {
      showPosNotice('error', stockValidation.errors[0] || 'Insufficient stock for one or more items in cart.');
      speakVoiceEvent('stock_out');
      return;
    }

    // Min Safe Price & Break-Even Protection Check
    const effectiveAdminApprover = adminNameOverride || approvedAdminName;
    const effectiveToken = overrideToken || approvedToken;
    const effectiveReason = (overrideReason ?? approvedReasonText ?? belowFloorReason).trim();

    if (belowFloorViolations.length > 0) {
      if (!effectiveAdminApprover || (!effectiveToken && isSupabaseConfigured && !isAdmin) || effectiveReason.length < 3) {
        if (isAdmin) {
          setAdminAuthError(null);
          setIsAdminLossConfirmOpen(true);
        } else {
          setAdminAuthError(null);
          setIsAdminAuthModalOpen(true);
        }
        return;
      }
    } else if (isBelowSafeFloor && !effectiveAdminApprover) {
      if (!isAdmin) {
        setAdminAuthError(null);
        setIsAdminAuthModalOpen(true);
        return;
      } else {
        setAdminAuthError(null);
        setIsAdminLossConfirmOpen(true);
        return;
      }
    }

    if (!pendingClientTxIdRef.current) {
      pendingClientTxIdRef.current = `pos-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    }
    const clientTxId = pendingClientTxIdRef.current;

    inFlightSubmitRef.current = true;
    setIsSubmittingSale(true);
    setPosNotice(null);
    feedback.dismiss('pos_checkout');
    feedback.dismiss('pos_inline_notice');

    try {
      // Build Payments array dynamically from user's configured accounts
      const payments: SalePayment[] = [];
      const actualPaid = Math.min(effectivePaid, grandTotal);

      const cashAcc = accounts.find(a => a.accountType === 'cash') || accounts[0];
      const bkashAcc = accounts.find(a => a.accountType === 'mobile_bank' && a.name.toLowerCase().includes('bkash')) || accounts.find(a => a.accountType === 'mobile_bank');
      const nagadAcc = accounts.find(a => a.accountType === 'mobile_bank' && a.name.toLowerCase().includes('nagad')) || accounts.find(a => a.accountType === 'mobile_bank');
      const bankAcc = accounts.find(a => a.accountType === 'bank') || accounts[0];

      if (paymentMethod === 'mixed') {
        let cashAmt = Math.max(0, Number(mixedCash) || 0);
        let bkashAmt = Math.max(0, Number(mixedBkash) || 0);
        let nagadAmt = Math.max(0, Number(mixedNagad) || 0);
        let bankAmt = Math.max(0, Number(mixedBank) || 0);

        // If customer over-tendered in mixed mode, deduct returned change from cash first, then remaining methods
        let excess = cashAmt + bkashAmt + nagadAmt + bankAmt - actualPaid;
        if (excess > 0) {
          const deductCash = Math.min(cashAmt, excess);
          cashAmt -= deductCash;
          excess -= deductCash;
        }
        if (excess > 0) {
          const deductBkash = Math.min(bkashAmt, excess);
          bkashAmt -= deductBkash;
          excess -= deductBkash;
        }
        if (excess > 0) {
          const deductNagad = Math.min(nagadAmt, excess);
          nagadAmt -= deductNagad;
          excess -= deductNagad;
        }
        if (excess > 0) {
          bankAmt = Math.max(0, bankAmt - excess);
        }

        if (cashAmt > 0) payments.push({ method: 'cash', amount: cashAmt, accountId: cashAcc?.id, accountName: cashAcc?.name || 'Cash in Hand' });
        if (bkashAmt > 0) payments.push({ method: 'bkash', amount: bkashAmt, accountId: bkashAcc?.id, accountName: bkashAcc?.name || 'bKash' });
        if (nagadAmt > 0) payments.push({ method: 'nagad', amount: nagadAmt, accountId: nagadAcc?.id, accountName: nagadAcc?.name || 'Nagad' });
        if (bankAmt > 0) payments.push({ method: 'bank', amount: bankAmt, accountId: bankAcc?.id, accountName: bankAcc?.name || 'Bank' });
      } else if (paymentMethod !== 'due' && actualPaid > 0) {
        const targetAcc =
          paymentMethod === 'cash'
            ? cashAcc
            : paymentMethod === 'bkash'
            ? bkashAcc
            : paymentMethod === 'nagad'
            ? nagadAcc
            : bankAcc;
        payments.push({
          method: paymentMethod,
          amount: actualPaid,
          accountId: targetAcc?.id,
          accountName: targetAcc?.name,
        });
      }

      const firstAppliedOffer = appliedOffers[0];
      const matchedEmployee =
        (currentEmployee &&
        (!currentEmployee.userId || !user?.id || currentEmployee.userId === user.id) &&
        (employees.length === 0 || employees.some(e => e.id === currentEmployee.id))
          ? currentEmployee
          : undefined) ||
        (user?.id ? employees.find(e => e.userId === user.id) : undefined);
      const staffDisplayName =
        matchedEmployee?.name ||
        user?.user_metadata?.full_name ||
        user?.email?.split('@')[0] ||
        (currentUserRole === 'seller' || currentUserRole === 'salesman' ? 'Seller' : 'Admin');

      const comboAllocatedSaleItems = buildAllocatedComboSaleItems(comboCart, effectiveAdminApprover || undefined);
      const regularSaleItems: SaleItem[] = cart.map(item => ({
        ...item,
        comboOfferId: item.comboOfferId || firstAppliedOffer?.offerId,
        comboOfferName: item.comboOfferName || firstAppliedOffer?.offerName,
        approvedDiscountBy: effectiveAdminApprover || undefined,
      }));
      const combinedSaleItems = [...regularSaleItems, ...comboAllocatedSaleItems];

      const serializedComboPackages: ComboPackageSaleRecord[] = comboCart.map(entry => {
        const allocated = comboOfferService.allocateComboComponentRevenues(
          entry.offer.items,
          activeProducts,
          entry.offer.finalComboPrice,
          entry.quantity
        );
        const lineTotal = Math.round(entry.offer.finalComboPrice * entry.quantity * 100) / 100;
        const regTotal = Math.round(entry.offer.regularTotalPrice * entry.quantity * 100) / 100;
        return {
          instanceId: entry.instanceId,
          offerId: entry.offer.id,
          offerName: entry.offer.name,
          comboCategory: entry.offer.comboCategory,
          quantity: entry.quantity,
          regularUnitPrice: entry.offer.regularTotalPrice,
          offerUnitPrice: entry.offer.finalComboPrice,
          discountTotal: Math.max(0, Math.round((regTotal - lineTotal) * 100) / 100),
          lineTotal,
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
      });

      const mergedAppliedOffers: NonNullable<Sale['appliedOffers']> = [
        ...appliedOffers,
        ...comboCart.map(entry => ({
          offerId: entry.offer.id,
          offerName: entry.offer.name,
          discountAmount: Math.max(
            0,
            Math.round((entry.offer.regularTotalPrice - entry.offer.finalComboPrice) * entry.quantity * 100) / 100
          ),
          offerType: entry.offer.offerType,
          comboQuantity: entry.quantity,
          comboInstanceId: entry.instanceId,
        })),
      ];

      const totalRecordedComboDiscount =
        Math.round((comboDiscountTotal + comboIncludedSavings) * 100) / 100;

      const belowFloorPayloads =
        belowFloorViolations.length > 0 && effectiveReason
          ? buildApprovalPayloads(belowFloorViolations, effectiveReason)
          : undefined;

      const saleRecord = await recordSale({
        clientTxId,
        customerId: selectedCustomer?.id,
        customerName: selectedCustomer ? selectedCustomer.name : ('Walk-in Customer'),
        customerMobile: selectedCustomer?.mobile || '',
        items: combinedSaleItems,
        comboPackages: serializedComboPackages.length > 0 ? serializedComboPackages : undefined,
        subtotal,
        discount: totalDiscount,
        comboDiscount: totalRecordedComboDiscount > 0 ? totalRecordedComboDiscount : undefined,
        appliedOffers: mergedAppliedOffers.length > 0 ? mergedAppliedOffers : undefined,
        vatTaxRate,
        vatTaxAmount,
        total: grandTotal,
        paid: actualPaid,
        due: dueAmount,
        dueDate: dueAmount > 0 && !isInstallmentPlan ? creditDueDate || undefined : undefined,
        discountAuthorizedBy: effectiveAdminApprover || undefined,
        approvalToken: effectiveToken || undefined,
        belowFloorReason: effectiveReason || undefined,
        belowFloorApprovals: belowFloorPayloads,
        paymentMethod,
        payments,
        servedBy: staffDisplayName,
        sellerId: user?.id,
        sellerName: staffDisplayName,
        employeeId: matchedEmployee?.id,
        employeeCode: matchedEmployee?.employeeCode,
        employeeName: staffDisplayName,
        branchId: activeBranchId,
        notes: effectiveAdminApprover
          ? `${notes ? notes + ' | ' : ''}Below-floor approved by ${effectiveAdminApprover}${effectiveReason ? ` (${effectiveReason})` : ''}`
          : notes,
      });

      if (effectiveAdminApprover) {
        addAuditLog('DISCOUNT_AUTHORIZED', 'sale', saleRecord.id, `Below-floor sale authorized by Admin (${effectiveAdminApprover}) for Invoice ${saleRecord.invoiceNumber}`);
        reloadBelowFloorApprovals().catch(() => {});
      }

      // If Installment Plan enabled for a due sale with a registered customer, create the agreement
      let createdAgreement: InstallmentAgreement | null = null;
      if (isInstallmentPlan && dueAmount > 0 && selectedCustomer) {
        try {
          createdAgreement = await createInstallmentAgreement({
            customerId: selectedCustomer.id,
            saleId: saleRecord.id,
            invoiceNumber: saleRecord.invoiceNumber,
            items: buildInstallmentItemsFromSaleItems(combinedSaleItems),
            totalPurchaseAmount: grandTotal,
            downPayment: actualPaid,
            durationMonths: installmentDurationMonths,
            firstDueDate: installmentFirstDueDate,
            agreementDate: getTodayIsoDate(),
            notes: notes.trim() || undefined,
          });
        } catch (instErr: any) {
          showPosNotice('warning', `Sale saved, but installment plan creation failed: ${instErr?.message || 'Error'}`);
        }
      }

      // Reset Form
      pendingClientTxIdRef.current = null;
      cartRef.current = [];
      setCart([]);
      setComboCart([]);
      setOrderDiscount(0);
      setTenderedAmount('');
      setMixedCash('');
      setMixedBkash('');
      setMixedNagad('');
      setMixedBank('');
      setSelectedCustomerId('');
      setNotes('');
      setApprovedAdminName(null);
      setApprovedToken(null);
      setApprovedReasonText('');
      setBelowFloorReason('');
      setAppliedOffers([]);
      setIsInstallmentPlan(false);
      setCreditDueDate(addDaysToIsoDate(getTodayIsoDate(), 7));

      // Open Invoice & Close mobile drawer (no intrusive Sale Completed popup)
      setCompletedInstallmentAgreement(createdAgreement);
      setCompletedSale(saleRecord);
      setIsMobileCartOpen(false);
      setPosNotice(null);
      feedback.dismiss('pos_checkout');
      feedback.dismiss('pos_inline_notice');
      speakVoiceEvent('sale_success', { followUpEvent: 'invoice_created' });
    } catch (err: any) {
      const errMsg = err?.message || 'Database transaction error';
      setPosNotice({ tone: 'error', text: `Sale checkout failed: ${errMsg}` });
      feedback.showError('Sale checkout failed', errMsg, {
        id: 'pos_checkout',
        onRetry: () => {
          void handleCompleteSale(adminNameOverride, overrideToken, overrideReason);
        },
      });
    } finally {
      inFlightSubmitRef.current = false;
      setIsSubmittingSale(false);
    }
  };

  // Quick Customer Creation
  const handleQuickAddCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCustName.trim()) {
      feedback.showWarning('Invalid Input', 'Please enter customer name.');
      return;
    }

    const res = await feedback.runAction({
      actionKey: 'pos_quick_add_customer',
      loadingTitle: 'Adding customer...',
      successTitle: 'Customer added!',
      successMessage: created => `${created.name} selected for checkout`,
      errorTitle: 'Failed to add customer',
      fn: async () => {
        const created = await addCustomer({
          name: newCustName.trim(),
          mobile: newCustMobile.trim(),
          customerType: 'retail',
          creditLimit: 10000,
        });
        setSelectedCustomerId(created.id);
        setNewCustName('');
        setNewCustMobile('');
        setShowAddCustomerModal(false);
        speakVoiceEvent('customer_saved');
        return created;
      },
    });
    if (!res.ok && res.error) {
      setPosNotice({ tone: 'error', text: `Failed to add customer: ${res.error}` });
    }
  };

  return (
    <div className="grid grid-cols-1 min-[900px]:grid-cols-12 gap-3 sm:gap-4 min-h-[calc(100dvh-9rem)] min-[900px]:h-[calc(100dvh-6.75rem)] min-[900px]:min-h-[460px] pb-20 min-[900px]:pb-0">
      {/* Left Column: Product Search, Category Filters, & Product Grid */}
      <div className="min-[900px]:col-span-7 min-w-0 flex flex-col bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden min-h-[420px] min-[900px]:min-h-0">
        {/* Search & Barcode Header */}
        <div className="p-2.5 sm:p-3 border-b border-slate-200 bg-slate-50/70 space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {/* Product Name Search */}
            <div className="relative">
              <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={'Search by name, SKU or brand...'}
                className="w-full pl-9 pr-8 py-2 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Direct Barcode Scanner Input + Camera Scan Button */}
            <div className="flex items-center gap-1.5">
              <form onSubmit={handleBarcodeSubmit} className="relative flex flex-1 min-w-0">
                <Barcode className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
                <input
                  ref={barcodeInputRef}
                  type="text"
                  value={barcodeInput}
                  onChange={(e) => setBarcodeInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (isTerminatorKey(e.key) && barcodeInput.trim()) {
                      e.preventDefault();
                      const val = barcodeInput.trim();
                      setBarcodeInput('');
                      emitHidScan(val);
                    }
                  }}
                  placeholder={'Scan USB / enter barcode or QR...'}
                  className="w-full pl-9 pr-14 py-2 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-1 focus:ring-emerald-500 font-mono"
                />
                <button
                  type="submit"
                  className="absolute right-1 top-1 bottom-1 px-2.5 bg-slate-800 text-white text-[10px] font-semibold rounded-md hover:bg-slate-900 transition-colors cursor-pointer"
                >
                  {'Add'}
                </button>
              </form>
              <button
                type="button"
                onClick={() => setIsScannerModalOpen(true)}
                className="group inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#087F8C] hover:bg-[#066974] text-white text-xs font-bold shadow-xs transition-colors shrink-0 cursor-pointer"
                title="Open Camera & USB Scanner Modal"
              >
                <Module2DIcon moduleId="scanner" size={18} />
                <span className="sm:hidden">Scanner</span>
                <span className="hidden sm:inline">Scan Product</span>
              </button>
            </div>
          </div>

          {posNotice && (
            <div
              className={`px-3 py-2 rounded-lg border text-xs font-semibold flex items-center justify-between gap-2 ${
                posNotice.tone === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                  : posNotice.tone === 'warning'
                  ? 'bg-amber-50 border-amber-200 text-amber-800'
                  : 'bg-rose-50 border-rose-200 text-rose-800'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {posNotice.tone === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                )}
                <span className="truncate">{posNotice.text}</span>
              </div>
              <button
                type="button"
                onClick={() => setPosNotice(null)}
                className="p-0.5 rounded hover:bg-black/5 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Catalog Mode Switch + Category Filter Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs no-scrollbar select-none">
            <button
              type="button"
              onClick={() => {
                setCatalogViewTab('products');
                setSelectedCategory('all');
              }}
              className={`px-3 py-1.5 min-h-[36px] rounded-[9px] whitespace-nowrap transition-colors font-semibold text-xs shrink-0 cursor-pointer border ${
                catalogViewTab === 'products' && selectedCategory === 'all'
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-700'
              }`}
            >
              {'All Items'} ({activeProducts.length})
            </button>

            <button
              type="button"
              onClick={() => setCatalogViewTab('combos')}
              className={`group inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] rounded-[9px] whitespace-nowrap transition-colors font-semibold text-xs shrink-0 cursor-pointer border ${
                catalogViewTab === 'combos'
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-700'
              }`}
            >
              <Module2DIcon moduleId="combos" size={18} />
              <span>Combo Offers ({posComboOffers.length})</span>
            </button>

            {allCategories.map(cat => {
              const count = activeProducts.filter(p => p.category === cat).length;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setCatalogViewTab('products');
                    setSelectedCategory(cat);
                  }}
                  className={`px-3 py-1.5 min-h-[36px] rounded-[9px] whitespace-nowrap transition-colors font-semibold text-xs shrink-0 cursor-pointer border ${
                    catalogViewTab === 'products' && selectedCategory === cat
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-700'
                  }`}
                >
                  {cat} ({count})
                </button>
              );
            })}
          </div>
        </div>

        {/* Product Cards Grid OR Custom Combo Offers Grid */}
        <div className="flex-1 overflow-y-auto p-2 sm:p-3 pb-24 min-[900px]:pb-3 grid grid-cols-2 sm:grid-cols-3 min-[1200px]:grid-cols-4 gap-2 sm:gap-2.5 content-start">
          {catalogViewTab === 'combos' ? (
            <>
              {posComboOffers.map(offer => {
                const fulfillment = comboOfferService.checkOfferFulfillment(offer, activeProducts, 1, activeBranchId);
                const inComboCartQty = comboCart
                  .filter(c => c.offer.id === offer.id)
                  .reduce((s, c) => s + c.quantity, 0);
                const savings = Math.max(0, offer.regularTotalPrice - offer.finalComboPrice);
                const discountPct = comboOfferService.calculateEquivalentDiscountPercent(
                  offer.regularTotalPrice,
                  offer.finalComboPrice
                );

                return (
                  <div
                    key={offer.id}
                    onClick={() => {
                      if (!fulfillment.canFulfill) return;
                      addComboToCart(offer);
                    }}
                    className={`col-span-2 sm:col-span-3 xl:col-span-2 relative flex flex-col justify-between p-3 rounded-xl border text-left transition-all ${
                      !fulfillment.canFulfill
                        ? 'bg-slate-50 border-slate-200 opacity-65 cursor-not-allowed'
                        : inComboCartQty > 0
                        ? 'bg-emerald-50/35 border-emerald-500 shadow-xs cursor-pointer active:scale-[0.99]'
                        : 'bg-white border-slate-200 hover:border-emerald-500 hover:shadow-xs cursor-pointer active:scale-[0.99]'
                    }`}
                  >
                    {inComboCartQty > 0 && (
                      <span className="absolute -top-1.5 -right-1.5 z-10 bg-emerald-600 text-white font-bold text-[10px] w-5 h-5 rounded-full flex items-center justify-center shadow-xs">
                        {inComboCartQty}
                      </span>
                    )}

                    <div className="space-y-2">
                      <div className="flex items-start gap-2.5">
                        <ProductThumbnail
                          src={
                            offer.image ||
                            activeProducts.find(p => p.id === offer.items[0]?.productId)?.primaryImageUrl ||
                            activeProducts.find(p => p.id === offer.items[0]?.productId)?.image
                          }
                          alt={offer.name}
                          size="sm"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-1.5 flex-wrap">
                            <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                              {offer.comboCategory || 'Combo Bundle'}
                            </span>
                            <span
                              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                fulfillment.canFulfill
                                  ? 'bg-slate-100 text-slate-700'
                                  : 'bg-rose-100 text-rose-700'
                              }`}
                            >
                              {fulfillment.canFulfill ? `Max ${fulfillment.maxCombos}` : 'Out of Stock'}
                            </span>
                          </div>
                          <h4 className="text-xs font-bold text-slate-900 mt-1 line-clamp-1">
                            {offer.name}
                          </h4>
                          <p className="text-[10px] text-slate-500 line-clamp-2 mt-0.5">
                            {offer.items
                              .map(it => `${it.quantity}× ${it.productName}${it.variantDetails ? ` (${it.variantDetails})` : ''}`)
                              .join(' + ')}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="mt-2.5 pt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                      <div className="flex items-baseline gap-1.5 flex-wrap">
                        <span className="text-sm font-bold text-emerald-700 font-mono-num">
                          {formatCurrency(offer.finalComboPrice, lang)}
                        </span>
                        {savings > 0 && (
                          <span className="text-[10px] text-slate-400 line-through font-mono-num">
                            {formatCurrency(offer.regularTotalPrice, lang)}
                          </span>
                        )}
                        {discountPct > 0 && (
                          <span className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-1 py-0.5 rounded font-mono-num">
                            -{discountPct}%
                          </span>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={!fulfillment.canFulfill}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-colors shrink-0 ${
                          fulfillment.canFulfill
                            ? 'bg-emerald-600 text-white hover:bg-emerald-700 shadow-xs'
                            : 'bg-slate-200 text-slate-400'
                        }`}
                      >
                        <Plus className="w-3 h-3" />
                        <span>Add Combo</span>
                      </button>
                    </div>
                  </div>
                );
              })}

              {posComboOffers.length === 0 && (
                <div className="col-span-full py-12 text-center text-slate-400 text-xs flex flex-col items-center gap-2">
                  <Package className="w-8 h-8 text-slate-300" />
                  <span>No active combo offers available for this branch.</span>
                </div>
              )}
            </>
          ) : (
            <>
              {filteredProducts.map(product => {
                const isOutOfStock = product.currentStock <= 0;
                const isLowStock = product.currentStock > 0 && product.currentStock <= product.minStockAlert;
                const inCartQty = cart
                  .filter(item => item.productId === product.id)
                  .reduce((sum, item) => sum + item.quantity, 0);

                return (
                  <div
                    key={product.id}
                    onClick={() => {
                      if (isOutOfStock) return;
                      if (product.hasVariants && product.variants && product.variants.length > 0) {
                        setVariantModalColorFilter('all');
                        setVariantProduct(product);
                      } else {
                        addToCart(product);
                      }
                    }}
                    className={`relative flex flex-col justify-between p-2.5 sm:p-3 rounded-xl border text-left transition-all ${
                      isOutOfStock
                        ? 'bg-slate-50 border-slate-200 opacity-60 cursor-not-allowed'
                        : inCartQty > 0
                        ? 'bg-emerald-50/25 border-emerald-500 shadow-xs cursor-pointer active:scale-[0.98]'
                        : 'bg-white border-slate-200 hover:border-emerald-500 hover:shadow-xs cursor-pointer active:scale-[0.98]'
                    }`}
                  >
                    {/* In Cart Indicator Badge */}
                    {inCartQty > 0 && (
                      <span className="absolute -top-1.5 -right-1.5 z-10 bg-emerald-600 text-white font-bold text-[10px] w-5 h-5 rounded-full flex items-center justify-center shadow-xs">
                        {inCartQty}
                      </span>
                    )}

                    <div>
                      <div className="flex items-start gap-2 mb-1.5">
                        <ProductThumbnail
                          src={resolveProductImage(product)}
                          alt={product.name}
                          size="sm"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-start justify-between gap-1 mb-0.5">
                            <span className="text-[10px] text-slate-500 font-mono truncate max-w-[70px]">
                              {product.code}
                            </span>
                            {product.hasVariants ? (
                              <span className="text-[9px] font-semibold text-blue-700 bg-blue-50 px-1 py-0.5 rounded shrink-0">
                                {'Variants'}
                              </span>
                            ) : (
                              <span
                                className={`text-[9px] font-medium px-1 py-0.5 rounded shrink-0 ${
                                  isOutOfStock
                                    ? 'bg-rose-100 text-rose-800'
                                    : isLowStock
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-slate-100 text-slate-700'
                                }`}
                              >
                                {isOutOfStock
                                  ? ('Out')
                                  : `${'Stock:'} ${toBnNumber(product.currentStock)}`}
                              </span>
                            )}
                          </div>
                          <h4 className="text-xs font-semibold text-slate-900 line-clamp-2 leading-tight min-h-[2rem]">
                            {product.name}
                          </h4>
                        </div>
                      </div>
                    </div>

                    <div className="mt-2 pt-2 border-t border-slate-100 flex items-center justify-between">
                      <div>
                        <span className="text-xs sm:text-sm font-bold text-emerald-700 font-mono-num block">
                          {formatCurrency(product.salePrice, lang)}
                        </span>
                      </div>

                      <button
                        type="button"
                        disabled={isOutOfStock}
                        className={`w-6 h-6 rounded-lg flex items-center justify-center transition-colors ${
                          isOutOfStock
                            ? 'bg-slate-100 text-slate-400'
                            : 'bg-emerald-600 text-white hover:bg-emerald-700 shadow-xs'
                        }`}
                        title="Add to cart"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}

              {filteredProducts.length === 0 && (
                <div className="col-span-full py-12 text-center text-slate-400 text-xs">
                  {'No products match your search.'}
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Right Column: Active Cart, Customer Selection & Checkout Summary (Tablet Landscape & Desktop: min-[900px]:flex) */}
      <div className="hidden min-[900px]:flex min-[900px]:col-span-5 min-w-0 flex-col bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        {/* Cart Header & Customer Selector */}
        <div className="p-3 border-b border-slate-200 bg-slate-50/70 space-y-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShoppingCart className="w-4 h-4 text-[#087F8C]" />
              <h3 className="text-sm font-bold text-slate-900">
                {'Active Cart'} ({toBnNumber(cart.length + comboCart.length)})
              </h3>
            </div>
            {hasAnyCartItems && (
              <button
                type="button"
                onClick={clearCart}
                className="text-[11px] font-medium text-[#F06464] hover:brightness-110 transition-colors cursor-pointer"
              >
                {'Clear'}
              </button>
            )}
          </div>

          {/* Searchable Customer Selection Row */}
          <div className="flex items-center gap-1.5">
            <div className="flex-1 min-w-0">
              <SearchableCombobox
                ariaLabel="Select Customer"
                options={customerOptions}
                value={selectedCustomerId}
                onChange={setSelectedCustomerId}
                placeholder="Search customer by name or mobile..."
                emptyMessage="No matching customers found"
                size="sm"
              />
            </div>
            <button
              onClick={() => setShowAddCustomerModal(true)}
              className="p-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-[8px] border border-slate-200 transition-colors cursor-pointer shrink-0"
              title={'Add new customer'}
            >
              <UserPlus className="w-4 h-4" />
            </button>
          </div>

          {/* Customer Due Alert if customer has past due */}
          {selectedCustomer && selectedCustomer.currentDue > 0 && (
            <div className="text-[11px] bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1 text-amber-800 flex items-center justify-between">
              <span>{'Previous Due:'}</span>
              <span className="font-bold font-mono-num">{formatCurrency(selectedCustomer.currentDue, lang)}</span>
            </div>
          )}
        </div>

        {/* Cart Item Table */}
        <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
          {/* Applied Combo Offers Banner */}
          {appliedOffers.map(applied => (
            <div
              key={`applied-${applied.offerId}`}
              className="p-2 bg-purple-50 border border-purple-200 rounded-lg flex items-center justify-between text-xs animate-in fade-in"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <Gift className="w-4 h-4 text-purple-600 shrink-0" />
                <div className="truncate">
                  <span className="font-bold text-purple-900 block truncate">{applied.offerName}</span>
                  <span className="text-[10px] text-purple-700">Applied Bundle Discount</span>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="font-bold text-purple-800 bg-purple-100 px-2 py-0.5 rounded text-xs font-mono">
                  -৳{applied.discountAmount}
                </span>
                <button
                  type="button"
                  onClick={() => handleRemoveComboOffer(applied.offerId)}
                  className="text-purple-400 hover:text-rose-600 p-1 rounded hover:bg-purple-100 transition-colors"
                  title="Remove combo offer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}

          {/* Detected Eligible Combo Offers Banner */}
          {detectedComboOffers
            .filter(det => !appliedOffers.some(a => a.offerId === det.offer.id))
            .map(det => (
              <div
                key={`detected-${det.offer.id}`}
                className="p-2.5 bg-emerald-50 bg-gradient-to-r from-emerald-50 via-teal-50 to-emerald-50 border border-emerald-300 rounded-lg flex items-center justify-between gap-2 text-xs shadow-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 font-bold text-emerald-900 truncate">
                    <Sparkles className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span className="truncate">{det.offer.name}</span>
                  </div>
                  <p className="text-[11px] text-emerald-700 mt-0.5">
                    {det.isPartialMatch ? (
                      <span>{det.description}</span>
                    ) : (
                      <>Save <strong className="font-mono">৳{det.discountAmount}</strong> with this bundle!</>
                    )}
                  </p>
                </div>
                {!det.isPartialMatch && (
                  <button
                    type="button"
                    onClick={() => handleApplyComboOffer(det)}
                    className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded-lg text-xs shrink-0 shadow-xs transition-colors flex items-center gap-1"
                  >
                    <Gift className="w-3.5 h-3.5" />
                    <span>Apply Offer</span>
                  </button>
                )}
              </div>
            ))
          }

          {/* Custom Combo Package Lines (1 Clean Row + Expandable Components) */}
          {comboCart.map(entry => {
            const lineTotal = Math.round(entry.offer.finalComboPrice * entry.quantity * 100) / 100;
            const regLineTotal = Math.round(entry.offer.regularTotalPrice * entry.quantity * 100) / 100;
            const savings = Math.max(0, Math.round((regLineTotal - lineTotal) * 100) / 100);
            return (
              <div
                key={entry.instanceId}
                className="p-2.5 bg-emerald-50/50 border border-emerald-200 rounded-lg text-xs space-y-1.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <ProductThumbnail
                    src={
                      entry.offer.image ||
                      activeProducts.find(p => p.id === entry.offer.items[0]?.productId)?.primaryImageUrl ||
                      activeProducts.find(p => p.id === entry.offer.items[0]?.productId)?.image
                    }
                    alt={entry.offer.name}
                    size="xs"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[9px] font-bold uppercase px-1 py-0.5 rounded bg-emerald-600 text-white shrink-0">
                        Combo
                      </span>
                      <h5 className="font-bold text-slate-900 truncate leading-tight">
                        {entry.offer.name}
                      </h5>
                    </div>
                    <div className="text-[10px] text-slate-600 flex items-center gap-2 mt-0.5 flex-wrap">
                      <span className="font-mono-num">@{formatCurrency(entry.offer.finalComboPrice, lang)}</span>
                      {savings > 0 && (
                        <span className="text-emerald-700 font-semibold font-mono-num">
                          Save {formatCurrency(savings, lang)}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => toggleComboCartExpanded(entry.instanceId)}
                        className="inline-flex items-center gap-0.5 text-[10px] text-slate-600 hover:text-slate-900 underline cursor-pointer"
                      >
                        <span>{entry.offer.items.length} items</span>
                        {entry.expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                      </button>
                    </div>
                  </div>

                  {/* Quantity Controls */}
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => updateComboCartQuantity(entry.instanceId, entry.quantity - 1)}
                      title="Decrease combo quantity"
                      aria-label="Decrease combo quantity"
                      className="w-5 h-5 rounded bg-white border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-100 active:scale-95 transition-all cursor-pointer"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <span className="w-6 text-center font-bold font-mono-num text-xs">
                      {toBnNumber(entry.quantity)}
                    </span>
                    <button
                      type="button"
                      onClick={() => updateComboCartQuantity(entry.instanceId, entry.quantity + 1)}
                      title="Increase combo quantity"
                      aria-label="Increase combo quantity"
                      className="w-5 h-5 rounded bg-white border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-100 active:scale-95 transition-all cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>

                  {/* Line Total & Remove */}
                  <div className="text-right pl-2">
                    <span className="font-bold font-mono-num text-emerald-800 block">
                      {formatCurrency(lineTotal, lang)}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeComboFromCart(entry.instanceId)}
                      title="Remove combo from cart"
                      aria-label="Remove combo from cart"
                      className="text-rose-500 hover:text-rose-700 p-0.5 active:scale-95 transition-all cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {entry.expanded && (
                  <div className="pl-2 pt-1.5 border-t border-emerald-200/70 space-y-0.5 text-[10px] text-slate-600">
                    {entry.offer.items.map((comp, ci) => (
                      <div key={ci} className="flex items-center justify-between gap-2">
                        <span className="truncate">
                          • {comp.quantity * entry.quantity}× {comp.productName}
                          {comp.variantDetails ? ` (${comp.variantDetails})` : ''}
                          {comp.isFree ? ' [FREE]' : ''}
                        </span>
                        <span className="font-mono text-slate-400 shrink-0">{comp.sku}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}

          {cart.map((item, idx) => {
            const matchedProd = products.find(p => p.id === item.productId);
            const itemImg =
              item.imageUrl ||
              resolveProductImage(matchedProd, {
                colorId: item.colorId,
                variantId: item.variantId,
                colorName: item.colorName,
              });
            const itemFloor = Number(matchedProd?.minSalePrice || 0);
            const itemViolation = belowFloorViolations.find(v => v.productId === item.productId && v.variantId === item.variantId);
            return (
            <div
              key={`${item.productId}-${item.variantId || 'base'}-${idx}`}
              className={`p-2 rounded-lg text-xs space-y-1.5 border ${
                itemViolation
                  ? 'bg-rose-50/70 border-rose-300'
                  : 'bg-slate-50/70 border-slate-200'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <ProductThumbnail
                  src={itemImg}
                  alt={item.productName}
                  colorHex={item.colorName ? inferColorHex(item.colorName) : undefined}
                  colorName={item.colorName}
                  size="xs"
                />
                <div className="flex-1 min-w-0">
                  <h5 className="font-semibold text-slate-900 truncate leading-tight">
                    {item.productName}
                  </h5>
                  <div className="text-[10px] text-slate-600 flex items-center flex-wrap gap-1.5 mt-0.5">
                    {item.variantDetails && (
                      <span className="text-blue-700 font-medium">{item.variantDetails}</span>
                    )}
                    {itemFloor > 0 && (
                      <span className="text-slate-500">Min Safe: ৳{itemFloor}</span>
                    )}
                    {itemViolation && (
                      <span className="text-rose-700 font-bold">
                        Below Safe (-৳{itemViolation.shortfallTotal})
                      </span>
                    )}
                  </div>
                </div>

                {/* Quantity Controls */}
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => updateQuantity(idx, item.quantity - 1)}
                    title="Decrease item quantity"
                    aria-label="Decrease item quantity"
                    className="w-5 h-5 rounded bg-white border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-100 active:scale-95 transition-all cursor-pointer"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <span className="w-6 text-center font-bold font-mono-num text-xs">
                    {toBnNumber(item.quantity)}
                  </span>
                  <button
                    type="button"
                    onClick={() => updateQuantity(idx, item.quantity + 1)}
                    title="Increase item quantity"
                    aria-label="Increase item quantity"
                    className="w-5 h-5 rounded bg-white border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-100 active:scale-95 transition-all cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>

                {/* Line Total & Remove */}
                <div className="text-right pl-1">
                  <span className="font-bold font-mono-num text-slate-900 block">
                    {formatCurrency(item.total, lang)}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeFromCart(idx)}
                    title="Remove item from cart"
                    aria-label="Remove item from cart"
                    className="text-rose-500 hover:text-rose-700 p-0.5 active:scale-95 transition-all cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Inline Price & Item Discount Editor */}
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200/70 text-[10px]">
                <label className="flex items-center gap-1 text-slate-600">
                  <span>Price:</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={item.unitPrice}
                    onChange={e => updateCartItemPrice(idx, Number(e.target.value) || 0)}
                    className="w-16 px-1.5 py-0.5 rounded border border-slate-200 bg-white font-mono-num font-semibold text-right text-slate-800 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </label>
                <label className="flex items-center gap-1 text-slate-600">
                  <span>Disc (৳):</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={item.discount || ''}
                    placeholder="0"
                    onChange={e => updateCartItemDiscount(idx, Number(e.target.value) || 0)}
                    className="w-14 px-1.5 py-0.5 rounded border border-slate-200 bg-white font-mono-num font-semibold text-right text-slate-800 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  />
                </label>
                {itemViolation && (
                  <button
                    type="button"
                    onClick={handleAdjustSellingPricesToSafeFloor}
                    className="px-1.5 py-0.5 rounded bg-rose-600 text-white font-bold hover:bg-rose-700"
                  >
                    Fix Floor
                  </button>
                )}
              </div>
            </div>
            );
          })}

          {!hasAnyCartItems && (
            <div className="py-16 text-center text-slate-400 text-xs flex flex-col items-center justify-center gap-2">
              <ShoppingCart className="w-8 h-8 text-slate-300" />
              <span>{'Cart is empty. Select products or combo offers.'}</span>
            </div>
          )}
        </div>

        {/* Bill Summary & Payment Section */}
        <div className="p-3 border-t border-slate-200 bg-slate-50 space-y-2 text-xs">
          {/* Subtotal, Discount & Tax */}
          <div className="space-y-1 text-slate-600 pb-2 border-b border-slate-200">
            <div className="flex justify-between">
              <span>{'Subtotal'}:</span>
              <span className="font-mono-num font-semibold text-slate-800">{formatCurrency(subtotal, lang)}</span>
            </div>

            <div className="flex items-center justify-between">
              <span>{'Manual Discount (৳)'}:</span>
              <input
                type="number"
                min="0"
                value={orderDiscount || ''}
                onChange={(e) => setOrderDiscount(Math.max(0, Number(e.target.value) || 0))}
                placeholder="0"
                className="w-20 text-right py-0.5 px-1.5 border border-slate-200 rounded bg-white font-mono-num text-xs focus:outline-none focus:ring-1 focus:ring-emerald-500"
              />
            </div>

            {comboIncludedSavings > 0 && (
              <div className="flex justify-between text-emerald-700 font-medium">
                <span>Combo Savings Included:</span>
                <span className="font-mono-num">{formatCurrency(comboIncludedSavings, lang)}</span>
              </div>
            )}

            {comboDiscountTotal > 0 && (
              <div className="flex justify-between text-purple-700 font-semibold">
                <span className="flex items-center gap-1">
                  <Gift className="w-3.5 h-3.5" />
                  <span>Cart Offer Discount:</span>
                </span>
                <span className="font-mono-num">-৳{comboDiscountTotal}</span>
              </div>
            )}

            {vatTaxRate > 0 && (
              <div className="flex justify-between text-slate-600">
                <span>{`VAT/Tax (${vatTaxRate}%)`}:</span>
                <span className="font-mono-num">+{formatCurrency(vatTaxAmount, lang)}</span>
              </div>
            )}

            <div className="flex justify-between text-sm font-bold text-slate-900 pt-1 border-t border-slate-200">
              <span>{'Grand Total'}:</span>
              <span className="font-mono-num text-emerald-700 text-base">{formatCurrency(grandTotal, lang)}</span>
            </div>

            {!isOnline && (
              <div className="p-2 bg-amber-50 border border-amber-300 rounded-lg text-amber-900 text-[11px] font-semibold flex items-start gap-1.5 mt-1">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                <span>
                  {settings.offlineSalesEnabled === false
                    ? 'Offline Mode — Offline sales are disabled by Administrator in Settings.'
                    : 'Offline Mode — Stock quantities are locally cached and may differ from other counters until synchronized.'}
                </span>
              </div>
            )}

            {belowFloorViolations.length > 0 && (
              <div className="p-2.5 bg-rose-50 border border-rose-300 rounded-lg text-rose-900 text-[11px] space-y-2 mt-1">
                <div className="flex items-start gap-1.5 font-bold text-rose-800">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <span>WARNING: Selling price is below the minimum safe price.</span>
                </div>
                <div className="space-y-1 pl-5 text-[10.5px]">
                  {belowFloorViolations.map(v => (
                    <div key={v.lineKey} className="flex justify-between gap-2 text-rose-800">
                      <span className="truncate font-semibold">{v.productName}</span>
                      <span className="font-mono-num shrink-0">
                        ৳{v.actualUnitPrice} &lt; Safe ৳{v.minSafePrice}
                      </span>
                    </div>
                  ))}
                </div>
                {approvedAdminName ? (
                  <div className="pl-5 text-emerald-700 font-bold flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Approved by {approvedAdminName}</span>
                  </div>
                ) : (
                  <div className="flex flex-wrap gap-1.5 pl-5">
                    <button
                      type="button"
                      onClick={clearCart}
                      className="px-2 py-1 rounded bg-white border border-rose-300 text-rose-700 font-bold hover:bg-rose-100"
                    >
                      Cancel Sale
                    </button>
                    <button
                      type="button"
                      onClick={handleAdjustSellingPricesToSafeFloor}
                      className="px-2 py-1 rounded bg-amber-500 text-slate-950 font-bold hover:bg-amber-400"
                    >
                      Adjust Selling Price
                    </button>
                    <button
                      type="button"
                      onClick={() => (isAdmin ? setIsAdminLossConfirmOpen(true) : setIsAdminAuthModalOpen(true))}
                      className="px-2 py-1 rounded bg-rose-600 text-white font-bold hover:bg-rose-700"
                    >
                      Request Admin Approval
                    </button>
                  </div>
                )}
              </div>
            )}

            {belowFloorViolations.length === 0 && isBelowSafeFloor && (
              <div className="p-2 bg-rose-50 border border-rose-200 rounded-lg text-rose-800 text-[11px] font-semibold flex items-center gap-1.5 mt-1">
                <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                <span>
                  Below Safe Break-even Floor ({formatCurrency(cartMinSafeFloor, lang)}). {approvedAdminName ? `Approved by ${approvedAdminName}.` : 'Admin authorization required.'}
                </span>
              </div>
            )}
            {approvedAdminName && !isBelowSafeFloor && (
              <div className="p-1.5 bg-emerald-50 border border-emerald-200 rounded-lg text-emerald-800 text-[11px] font-semibold flex items-center gap-1 mt-1">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>Discount Approved by Admin ({approvedAdminName})</span>
              </div>
            )}
          </div>

          {/* Payment Method Selector */}
          <div>
            <span className="text-[11px] font-semibold text-slate-700 block mb-1">
              {'Payment Method'}
            </span>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-1">
              {(['cash', 'bkash', 'nagad', 'bank', 'due', 'mixed'] as PaymentMethod[]).map(method => (
                <button
                  key={method}
                  onClick={() => setPaymentMethod(method)}
                  className={`py-1 text-[11px] font-medium rounded-md border capitalize transition-colors ${
                    paymentMethod === method
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {method === 'due'
                    ? ('Due')
                    : method === 'mixed'
                    ? ('Mixed')
                    : method}
                </button>
              ))}
            </div>
          </div>

          {/* Payment Inputs for Single vs Mixed */}
          {paymentMethod === 'mixed' ? (
            /* Mixed Split Payment Inputs */
            <div className="bg-emerald-50/70 border border-emerald-200 rounded-lg p-2.5 space-y-2 text-xs">
              <span className="text-[11px] font-bold text-emerald-900 block">
                {'Split / Mixed Payment Breakdown:'}
              </span>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] text-slate-600 font-medium block">
                    {'Cash (৳)'}
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={mixedCash}
                    onChange={(e) => setMixedCash(e.target.value === '' ? '' : Math.max(0, Number(e.target.value) || 0))}
                    placeholder="0"
                    className="w-full py-1 px-2 border border-slate-200 rounded bg-white font-mono-num font-semibold text-xs"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-slate-600 font-medium block">
                    {'bKash (৳)'}
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={mixedBkash}
                    onChange={(e) => setMixedBkash(e.target.value === '' ? '' : Math.max(0, Number(e.target.value) || 0))}
                    placeholder="0"
                    className="w-full py-1 px-2 border border-slate-200 rounded bg-white font-mono-num font-semibold text-xs"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-slate-600 font-medium block">
                    {'Nagad (৳)'}
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={mixedNagad}
                    onChange={(e) => setMixedNagad(e.target.value === '' ? '' : Math.max(0, Number(e.target.value) || 0))}
                    placeholder="0"
                    className="w-full py-1 px-2 border border-slate-200 rounded bg-white font-mono-num font-semibold text-xs"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-slate-600 font-medium block">
                    {'Bank / Card (৳)'}
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={mixedBank}
                    onChange={(e) => setMixedBank(e.target.value === '' ? '' : Math.max(0, Number(e.target.value) || 0))}
                    placeholder="0"
                    className="w-full py-1 px-2 border border-slate-200 rounded bg-white font-mono-num font-semibold text-xs"
                  />
                </div>
              </div>

              <div className="flex justify-between font-bold pt-1 border-t border-emerald-200 text-xs">
                <span>{'Total Received:'}</span>
                <span className="font-mono-num text-emerald-800">{formatCurrency(mixedTotal, lang)}</span>
              </div>
            </div>
          ) : paymentMethod !== 'due' ? (
            /* Single Tendered Input & Quick Cash Buttons */
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate-700">
                  {'Tendered'}:
                </span>
                <input
                  type="number"
                  min="0"
                  value={tenderedAmount}
                  onChange={(e) => setTenderedAmount(e.target.value === '' ? '' : Math.max(0, Number(e.target.value) || 0))}
                  placeholder={grandTotal.toString()}
                  className="w-28 text-right py-1 px-2 border border-slate-200 rounded-md bg-white font-mono-num font-bold text-xs focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>

              {/* Quick Cash Buttons */}
              <div className="flex items-center gap-1 justify-end">
                {[500, 1000, 2000, 5000].map(amt => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setTenderedAmount(amt)}
                    className="px-1.5 py-0.5 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded text-[10px] font-mono-num font-medium transition-colors"
                  >
                    ৳{amt}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {/* Change & Due Display */}
          {changeReturn > 0 && (
            <div className="flex justify-between text-xs font-bold text-blue-700 bg-blue-50 px-2 py-1 rounded">
              <span>{'Change Return:'}</span>
              <span className="font-mono-num">{formatCurrency(changeReturn, lang)}</span>
            </div>
          )}
          {dueAmount > 0 && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs font-bold text-rose-700 bg-rose-50 px-2 py-1 rounded">
                <span>{'Pending Due:'}</span>
                <span className="font-mono-num">{formatCurrency(dueAmount, lang)}</span>
              </div>

              {selectedCustomerId && !isInstallmentPlan && (
                <div className="flex flex-wrap items-center justify-between gap-2 px-2 py-1.5 rounded-lg border border-amber-200 bg-amber-50/70">
                  <label className="text-[11px] font-bold text-amber-900 flex items-center gap-1">
                    <CalendarClock className="w-3.5 h-3.5 text-amber-700" />
                    <span>Payment Due Date:</span>
                  </label>
                  <input
                    type="date"
                    value={creditDueDate}
                    onChange={e => setCreditDueDate(e.target.value)}
                    className="px-2 py-0.5 text-[11px] border border-amber-300 rounded bg-white font-semibold text-slate-800"
                  />
                </div>
              )}

              {selectedCustomerId && (
                <div className="p-2 rounded-lg border border-blue-200 bg-blue-50/70 space-y-1.5">
                  <label className="flex items-center justify-between gap-2 text-[11px] font-bold text-[#0B2A6B] cursor-pointer">
                    <span className="flex items-center gap-1.5">
                      <CalendarClock className="w-3.5 h-3.5" />
                      <span>Installment Plan (1–6 Months)</span>
                    </span>
                    <input
                      type="checkbox"
                      checked={isInstallmentPlan}
                      onChange={e => setIsInstallmentPlan(e.target.checked)}
                    />
                  </label>
                  {isInstallmentPlan && (
                    <div className="grid grid-cols-2 gap-1.5 pt-1 text-[11px]">
                      <select
                        value={installmentDurationMonths}
                        onChange={e => setInstallmentDurationMonths(Number(e.target.value) as InstallmentDurationMonths)}
                        className="p-1 border border-blue-200 rounded bg-white font-semibold text-[#0B2A6B]"
                      >
                        {[1, 2, 3, 4, 5, 6].map(m => (
                          <option key={m} value={m}>{m} Month{m > 1 ? 's' : ''}</option>
                        ))}
                      </select>
                      <input
                        type="date"
                        value={installmentFirstDueDate}
                        onChange={e => setInstallmentFirstDueDate(e.target.value)}
                        className="p-1 border border-blue-200 rounded bg-white"
                      />
                      <div className="col-span-2 text-[10px] font-semibold text-blue-900 flex justify-between">
                        <span>Monthly Installment:</span>
                        <span className="font-mono-num">
                          {formatCurrency(
                            calculateInstallmentSchedule(
                              dueAmount,
                              installmentDurationMonths,
                              installmentFirstDueDate
                            ).monthlyInstallment,
                            lang
                          )}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Checkout Button with Double-Submission Prevention */}
          <button
            type="button"
            onClick={() => handleCompleteSale()}
            disabled={!hasAnyCartItems || isSubmittingSale}
            className={`w-full py-2.5 rounded-lg text-xs md:text-sm font-bold text-white shadow-xs transition-all flex items-center justify-center gap-2 ${
              !hasAnyCartItems || isSubmittingSale
                ? 'bg-slate-300 cursor-not-allowed'
                : 'bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99]'
            }`}
          >
            <CreditCard className="w-4 h-4" />
            <span>
              {isSubmittingSale
                ? ('Processing...')
                : 'Complete Sale & Print'}
              {grandTotal > 0 && ` (${formatCurrency(grandTotal, lang)})`}
            </span>
          </button>
        </div>
      </div>

      {/* Mobile & Portrait-Tablet Floating Cart Bar (positioned above MobileBottomNav on mobile, docked on tablet) */}
      <div className="min-[900px]:hidden fixed bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] md:bottom-4 left-2 right-2 md:left-4 md:right-4 z-30 bg-white/95 dark:bg-[#101B35]/95 backdrop-blur-md border border-slate-200 dark:border-[#1F3158] rounded-2xl px-3.5 py-2 shadow-xl flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => {
            setMobileCheckoutTab('cart');
            setIsMobileCartOpen(true);
          }}
          className="flex items-center gap-2.5 min-w-0 min-h-[44px] text-left focus:outline-none cursor-pointer"
        >
          <div className="relative w-10 h-10 rounded-xl bg-slate-900 dark:bg-[#162344] text-white flex items-center justify-center shrink-0 shadow-sm">
            <ShoppingCart className="w-5 h-5 text-emerald-400" />
            {cartItemCount > 0 && (
              <span className="absolute -top-1.5 -right-1.5 bg-emerald-500 text-white text-[10px] font-bold w-5 h-5 rounded-full flex items-center justify-center shadow-xs border-2 border-white dark:border-[#101B35]">
                {cartItemCount}
              </span>
            )}
          </div>
          <div className="min-w-0">
            <span className="text-[10px] uppercase font-bold tracking-wider text-slate-500 dark:text-slate-400 block leading-tight">
              {cartItemCount} Item{cartItemCount === 1 ? '' : 's'}
            </span>
            <span className="text-sm font-extrabold text-slate-900 dark:text-white font-mono-num truncate block leading-tight">
              {formatCurrency(grandTotal, lang)}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => {
            if (!hasAnyCartItems) {
              setMobileCheckoutTab('cart');
            } else {
              setMobileCheckoutTab('checkout');
            }
            setIsMobileCartOpen(true);
          }}
          disabled={!hasAnyCartItems}
          className={`px-4 min-h-[44px] rounded-xl font-bold text-xs sm:text-sm text-white flex items-center gap-1.5 shadow-sm active:scale-[0.98] transition-all whitespace-nowrap cursor-pointer ${
            !hasAnyCartItems
              ? 'bg-slate-200 text-slate-400 cursor-not-allowed'
              : 'bg-emerald-600 hover:bg-emerald-700 shadow-emerald-700/20'
          }`}
        >
          <span>{!hasAnyCartItems ? 'View Cart' : 'Checkout'}</span>
          <ArrowRight className="w-4 h-4" />
        </button>
      </div>

      {/* Mobile & Portrait-Tablet Cart & Checkout Full-Height Bottom Sheet / Drawer */}
      {isMobileCartOpen && (
        <div className="fixed inset-0 z-50 min-[900px]:hidden flex flex-col justify-end bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="w-full max-w-lg mx-auto h-[92dvh] sm:h-[88dvh] bg-white rounded-t-2xl sm:rounded-2xl shadow-2xl flex flex-col overflow-hidden animate-in slide-in-from-bottom duration-200 border-t sm:border border-slate-200 adp-safe-bottom">
            {/* Drawer Header */}
            <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0 shadow-xs">
                  <ShoppingBag className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 truncate">
                    {mobileCheckoutTab === 'cart' ? 'Shopping Cart' : 'Payment & Checkout'}
                  </h3>
                  <span className="text-[11px] text-slate-500 block truncate">
                    {cartItemCount} item{cartItemCount === 1 ? '' : 's'} · Total: <strong className="text-emerald-700 font-mono-num">{formatCurrency(grandTotal, lang)}</strong>
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                {hasAnyCartItems && mobileCheckoutTab === 'cart' && (
                  <button
                    type="button"
                    onClick={clearCart}
                    className="text-[11px] font-semibold text-rose-600 hover:text-rose-700 px-2 py-1 rounded hover:bg-rose-50 transition-colors"
                  >
                    Clear All
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setIsMobileCartOpen(false)}
                  className="p-1.5 text-slate-500 hover:text-slate-800 hover:bg-slate-200 rounded-lg transition-colors"
                  aria-label="Close cart"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Mobile Tab Switcher */}
            <div className="grid grid-cols-2 border-b border-slate-200 bg-white shrink-0 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setMobileCheckoutTab('cart')}
                className={`py-2.5 text-center flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                  mobileCheckoutTab === 'cart'
                    ? 'border-emerald-600 text-emerald-700 bg-emerald-50/40'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <ShoppingCart className="w-3.5 h-3.5" />
                <span>Cart Items ({cartItemCount})</span>
              </button>
              <button
                type="button"
                onClick={() => setMobileCheckoutTab('checkout')}
                className={`py-2.5 text-center flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                  mobileCheckoutTab === 'checkout'
                    ? 'border-emerald-600 text-emerald-700 bg-emerald-50/40'
                    : 'border-transparent text-slate-500 hover:text-slate-800'
                }`}
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>Payment &amp; Finalize</span>
              </button>
            </div>

            {/* Mobile Content Area - Tab 1: Cart Items */}
            {mobileCheckoutTab === 'cart' ? (
              <div className="flex-1 overflow-y-auto p-3 space-y-3">
                {/* Customer Selection Row */}
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                  <span className="text-[11px] font-semibold text-slate-700 block">
                    Customer Details
                  </span>
                  <div className="flex items-center gap-1.5">
                    <div className="flex-1 min-w-0">
                      <SearchableCombobox
                        ariaLabel="Select Customer"
                        options={customerOptions}
                        value={selectedCustomerId}
                        onChange={setSelectedCustomerId}
                        placeholder="Search customer by name or mobile..."
                        emptyMessage="No matching customers found"
                        size="md"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowAddCustomerModal(true)}
                      className="p-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded-lg border border-emerald-200 transition-colors shrink-0"
                      title="Add new customer"
                    >
                      <UserPlus className="w-4 h-4" />
                    </button>
                  </div>
                  {selectedCustomer && selectedCustomer.currentDue > 0 && (
                    <div className="text-[11px] bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1 text-amber-800 flex items-center justify-between">
                      <span>Previous Due:</span>
                      <span className="font-bold font-mono-num">{formatCurrency(selectedCustomer.currentDue, lang)}</span>
                    </div>
                  )}
                </div>

                {/* Cart Items List */}
                <div className="space-y-2">
                  {/* Mobile Applied Combo Offers */}
                  {appliedOffers.map(applied => (
                    <div
                      key={`mob-applied-${applied.offerId}`}
                      className="p-2 bg-purple-50 border border-purple-200 rounded-xl flex items-center justify-between text-xs"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Gift className="w-4 h-4 text-purple-600 shrink-0" />
                        <span className="font-bold text-purple-900 truncate">{applied.offerName}</span>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span className="font-bold text-purple-800 bg-purple-100 px-1.5 py-0.5 rounded text-[11px] font-mono">
                          -৳{applied.discountAmount}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveComboOffer(applied.offerId)}
                          className="text-purple-400 hover:text-rose-600 p-1"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}

                  {/* Mobile Detected Combo Offers */}
                  {detectedComboOffers
                    .filter(det => !appliedOffers.some(a => a.offerId === det.offer.id))
                    .map(det => (
                      <div
                        key={`mob-detected-${det.offer.id}`}
                        className="p-2.5 bg-emerald-50 bg-gradient-to-r from-emerald-50 to-teal-50 border border-emerald-300 rounded-xl flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1 font-bold text-emerald-900 truncate">
                            <Sparkles className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            <span className="truncate">{det.offer.name}</span>
                          </div>
                          <p className="text-[10px] text-emerald-700">
                            {det.isPartialMatch ? det.description : `Save ৳${det.discountAmount} with bundle`}
                          </p>
                        </div>
                        {!det.isPartialMatch && (
                          <button
                            type="button"
                            onClick={() => handleApplyComboOffer(det)}
                            className="px-2.5 py-1 bg-emerald-600 text-white font-bold rounded-lg text-xs shrink-0"
                          >
                            Apply
                          </button>
                        )}
                      </div>
                    ))
                  }

                  {/* Mobile Custom Combo Packages */}
                  {comboCart.map(entry => {
                    const lineTotal = Math.round(entry.offer.finalComboPrice * entry.quantity * 100) / 100;
                    const savings = Math.max(0, Math.round((entry.offer.regularTotalPrice - entry.offer.finalComboPrice) * entry.quantity * 100) / 100);
                    return (
                      <div
                        key={`mobile-${entry.instanceId}`}
                        className="p-2.5 bg-emerald-50/50 border border-emerald-200 rounded-xl text-xs flex flex-col gap-2 shadow-2xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <ProductThumbnail
                            src={
                              entry.offer.image ||
                              activeProducts.find(p => p.id === entry.offer.items[0]?.productId)?.primaryImageUrl ||
                              activeProducts.find(p => p.id === entry.offer.items[0]?.productId)?.image
                            }
                            alt={entry.offer.name}
                            size="xs"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[9px] font-bold uppercase px-1 py-0.5 rounded bg-emerald-600 text-white shrink-0">
                                Combo
                              </span>
                              <h5 className="font-bold text-slate-900 truncate leading-snug">
                                {entry.offer.name}
                              </h5>
                            </div>
                            <div className="text-[11px] text-slate-600 flex items-center gap-2 mt-0.5 flex-wrap">
                              <span className="font-mono-num">@{formatCurrency(entry.offer.finalComboPrice, lang)}</span>
                              {savings > 0 && (
                                <span className="text-emerald-700 font-semibold font-mono-num">
                                  Save {formatCurrency(savings, lang)}
                                </span>
                              )}
                              <button
                                type="button"
                                onClick={() => toggleComboCartExpanded(entry.instanceId)}
                                className="text-[10px] underline text-slate-600"
                              >
                                {entry.expanded ? 'Hide items' : `View ${entry.offer.items.length} items`}
                              </button>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => removeComboFromCart(entry.instanceId)}
                            className="text-slate-400 hover:text-rose-600 p-1 rounded-lg hover:bg-rose-50 transition-colors shrink-0"
                            title="Remove combo"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>

                        {entry.expanded && (
                          <div className="px-2 py-1.5 bg-white/80 rounded-lg border border-emerald-100 space-y-0.5 text-[10px] text-slate-600">
                            {entry.offer.items.map((comp, ci) => (
                              <div key={ci} className="flex justify-between gap-2">
                                <span className="truncate">
                                  • {comp.quantity * entry.quantity}× {comp.productName}
                                  {comp.variantDetails ? ` (${comp.variantDetails})` : ''}
                                  {comp.isFree ? ' [FREE]' : ''}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="flex items-center justify-between pt-1.5 border-t border-emerald-200/70">
                          <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-lg p-0.5">
                            <button
                              type="button"
                              onClick={() => updateComboCartQuantity(entry.instanceId, entry.quantity - 1)}
                              className="w-7 h-7 rounded-md bg-white border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-100"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="w-8 text-center font-bold font-mono-num text-xs text-slate-900">
                              {toBnNumber(entry.quantity)}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateComboCartQuantity(entry.instanceId, entry.quantity + 1)}
                              className="w-7 h-7 rounded-md bg-white border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-100"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <div className="text-right">
                            <span className="text-[10px] text-slate-400 block uppercase">Combo Total</span>
                            <span className="font-extrabold text-sm font-mono-num text-emerald-700">
                              {formatCurrency(lineTotal, lang)}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {cart.map((item, idx) => {
                    const matchedProd = products.find(p => p.id === item.productId);
                    const itemImg =
                      item.imageUrl ||
                      resolveProductImage(matchedProd, {
                        colorId: item.colorId,
                        variantId: item.variantId,
                        colorName: item.colorName,
                      });
                    const itemFloor = Number(matchedProd?.minSalePrice || 0);
                    const itemViolation = belowFloorViolations.find(v => v.productId === item.productId && v.variantId === item.variantId);
                    return (
                    <div
                      key={`mobile-${item.productId}-${item.variantId || 'base'}-${idx}`}
                      className={`p-2.5 bg-white border rounded-xl text-xs flex flex-col gap-2 shadow-2xs ${
                        itemViolation ? 'border-rose-300 bg-rose-50/40' : 'border-slate-200'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <ProductThumbnail
                          src={itemImg}
                          alt={item.productName}
                          colorHex={item.colorName ? inferColorHex(item.colorName) : undefined}
                          colorName={item.colorName}
                          size="xs"
                        />
                        <div className="min-w-0 flex-1">
                          <h5 className="font-semibold text-slate-900 leading-snug">
                            {item.productName}
                          </h5>
                          <div className="text-[11px] text-slate-500 flex items-center flex-wrap gap-1.5 mt-0.5">
                            {item.variantDetails && (
                              <span className="text-blue-700 bg-blue-50 px-1.5 py-0.5 rounded font-medium text-[10px]">
                                {item.variantDetails}
                              </span>
                            )}
                            {itemFloor > 0 && <span>Min Safe: ৳{itemFloor}</span>}
                            {itemViolation && (
                              <span className="text-rose-700 font-bold">
                                Below Safe Floor!
                              </span>
                            )}
                          </div>
                        </div>

                        <button
                          type="button"
                          onClick={() => removeFromCart(idx)}
                          className="text-slate-400 hover:text-rose-600 p-1 rounded-lg hover:bg-rose-50 transition-colors shrink-0"
                          title="Remove item"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>

                      {/* Inline Unit Price & Discount Editors (Mobile) */}
                      <div className="grid grid-cols-2 gap-2 text-[11px] pt-1 border-t border-slate-100">
                        <label className="flex flex-col gap-0.5 text-slate-600">
                          <span className="text-[10px]">Unit Price (৳)</span>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={item.unitPrice}
                            onChange={e => updateCartItemPrice(idx, Number(e.target.value) || 0)}
                            className="w-full py-1 px-2 border border-slate-200 rounded-lg bg-slate-50 font-mono-num font-bold text-slate-900"
                          />
                        </label>
                        <label className="flex flex-col gap-0.5 text-slate-600">
                          <span className="text-[10px]">Discount (৳)</span>
                          <input
                            type="number"
                            min="0"
                            step="any"
                            value={item.discount || ''}
                            placeholder="0"
                            onChange={e => updateCartItemDiscount(idx, Number(e.target.value) || 0)}
                            className="w-full py-1 px-2 border border-slate-200 rounded-lg bg-slate-50 font-mono-num font-bold text-slate-900"
                          />
                        </label>
                      </div>

                      {/* Quantity & Item Total Row */}
                      <div className="flex items-center justify-between pt-1.5 border-t border-slate-100">
                        <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg p-0.5">
                          <button
                            type="button"
                            onClick={() => updateQuantity(idx, item.quantity - 1)}
                            className="w-7 h-7 rounded-md bg-white border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-100 active:scale-95 transition-all"
                            aria-label="Decrease quantity"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="w-8 text-center font-bold font-mono-num text-xs text-slate-900">
                            {toBnNumber(item.quantity)}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateQuantity(idx, item.quantity + 1)}
                            className="w-7 h-7 rounded-md bg-white border border-slate-200 flex items-center justify-center text-slate-700 hover:bg-slate-100 active:scale-95 transition-all"
                            aria-label="Increase quantity"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <div className="text-right">
                          <span className="text-[10px] text-slate-400 block uppercase">Subtotal</span>
                          <span className="font-extrabold text-sm font-mono-num text-emerald-700">
                            {formatCurrency(item.total, lang)}
                          </span>
                        </div>
                      </div>
                    </div>
                    );
                  })}

                  {!hasAnyCartItems && (
                    <div className="py-12 text-center text-slate-400 text-xs flex flex-col items-center justify-center gap-3">
                      <div className="w-12 h-12 rounded-full bg-slate-100 flex items-center justify-center text-slate-400">
                        <ShoppingCart className="w-6 h-6" />
                      </div>
                      <p className="font-medium text-slate-600">Your shopping cart is empty.</p>
                      <button
                        type="button"
                        onClick={() => setIsMobileCartOpen(false)}
                        className="px-4 py-2 bg-emerald-600 text-white font-semibold rounded-xl text-xs hover:bg-emerald-700 transition-colors shadow-xs"
                      >
                        Browse Products
                      </button>
                    </div>
                  )}
                </div>

                {/* Order Summary Card */}
                {hasAnyCartItems && (
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5 text-xs text-slate-600">
                    <div className="flex justify-between">
                      <span>Subtotal:</span>
                      <span className="font-mono-num font-semibold text-slate-800">{formatCurrency(subtotal, lang)}</span>
                    </div>

                    <div className="flex items-center justify-between">
                      <span>Manual Discount (৳):</span>
                      <input
                        type="number"
                        min="0"
                        value={orderDiscount || ''}
                        onChange={(e) => setOrderDiscount(Math.max(0, Number(e.target.value) || 0))}
                        placeholder="0"
                        className="w-24 text-right py-1 px-2 border border-slate-200 rounded-md bg-white font-mono-num text-xs focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                    </div>

                    {comboIncludedSavings > 0 && (
                      <div className="flex justify-between text-emerald-700 font-medium">
                        <span>Combo Savings Included:</span>
                        <span className="font-mono-num">{formatCurrency(comboIncludedSavings, lang)}</span>
                      </div>
                    )}

                    {comboDiscountTotal > 0 && (
                      <div className="flex justify-between text-purple-700 font-semibold">
                        <span className="flex items-center gap-1">
                          <Gift className="w-3.5 h-3.5" />
                          <span>Cart Offer Discount:</span>
                        </span>
                        <span className="font-mono-num">-৳{comboDiscountTotal}</span>
                      </div>
                    )}

                    {vatTaxRate > 0 && (
                      <div className="flex justify-between">
                        <span>VAT/Tax ({vatTaxRate}%):</span>
                        <span className="font-mono-num">+{formatCurrency(vatTaxAmount, lang)}</span>
                      </div>
                    )}

                    <div className="flex justify-between text-sm font-bold text-slate-900 pt-1.5 border-t border-slate-200">
                      <span>Grand Total:</span>
                      <span className="font-mono-num text-emerald-700 text-base">{formatCurrency(grandTotal, lang)}</span>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              /* Mobile Content Area - Tab 2: Checkout & Payment */
              <div className="flex-1 overflow-y-auto p-3 space-y-3 text-xs">
                {/* Order Summary Snapshot */}
                <div className="p-3 bg-emerald-50/70 border border-emerald-200 rounded-xl space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-emerald-900 uppercase tracking-wide">
                      Order Summary ({cartItemCount} items)
                    </span>
                    <button
                      type="button"
                      onClick={() => setMobileCheckoutTab('cart')}
                      className="text-[11px] text-emerald-700 underline font-semibold"
                    >
                      Edit Items
                    </button>
                  </div>
                  <div className="flex items-baseline justify-between pt-1">
                    <span className="text-xs text-slate-600">Grand Total Payable:</span>
                    <span className="text-lg font-extrabold font-mono-num text-emerald-800">
                      {formatCurrency(grandTotal, lang)}
                    </span>
                  </div>
                  <div className="text-[10px] text-slate-500 flex justify-between">
                    <span>Subtotal: {formatCurrency(subtotal, lang)}</span>
                    {totalDiscount > 0 && <span className="text-rose-600">Discount: -{formatCurrency(totalDiscount, lang)}</span>}
                    {vatTaxRate > 0 && <span>Tax: +{formatCurrency(vatTaxAmount, lang)}</span>}
                  </div>
                </div>

                {/* Customer Details */}
                <div className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                  <span className="text-[11px] font-semibold text-slate-700 block">
                    Customer Selection
                  </span>
                  <div className="flex items-center gap-1.5">
                    <div className="flex-1 min-w-0">
                      <SearchableCombobox
                        ariaLabel="Select Customer"
                        options={customerOptions}
                        value={selectedCustomerId}
                        onChange={setSelectedCustomerId}
                        placeholder="Search customer by name or mobile..."
                        emptyMessage="No matching customers found"
                        size="md"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowAddCustomerModal(true)}
                      className="p-2 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-[10px] transition-colors shrink-0 cursor-pointer"
                      title="Add new customer"
                    >
                      <UserPlus className="w-4 h-4" />
                    </button>
                  </div>
                  {selectedCustomer && selectedCustomer.currentDue > 0 && (
                    <div className="text-[11px] bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1 text-amber-800 flex items-center justify-between">
                      <span>Previous Customer Due:</span>
                      <span className="font-bold font-mono-num">{formatCurrency(selectedCustomer.currentDue, lang)}</span>
                    </div>
                  )}
                </div>

                {/* Payment Method Selector Grid */}
                <div className="space-y-1.5">
                  <label className="text-[11px] font-semibold text-slate-700 block">
                    Payment Method *
                  </label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'cash', label: 'Cash', icon: Banknote },
                        { id: 'bkash', label: 'bKash', icon: Smartphone },
                        { id: 'nagad', label: 'Nagad', icon: Smartphone },
                        { id: 'bank', label: 'Bank', icon: Landmark },
                        { id: 'due', label: 'Due / Credit', icon: Receipt },
                        { id: 'mixed', label: 'Mixed', icon: Layers },
                      ] as const
                    ).map(m => {
                      const Icon = m.icon;
                      const isSelected = paymentMethod === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setPaymentMethod(m.id as PaymentMethod)}
                          className={`py-2 px-1.5 rounded-xl border flex flex-col items-center justify-center gap-1 transition-all ${
                            isSelected
                              ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs font-bold'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50 font-medium'
                          }`}
                        >
                          <Icon className={`w-4 h-4 ${isSelected ? 'text-white' : 'text-slate-500'}`} />
                          <span className="text-[11px] truncate">{m.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Payment Input Details */}
                {paymentMethod === 'mixed' ? (
                  <div className="bg-emerald-50/70 border border-emerald-200 rounded-xl p-3 space-y-2.5">
                    <span className="text-[11px] font-bold text-emerald-900 block">
                      Mixed Payment Breakdown (৳)
                    </span>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="text-[10px] text-slate-600 font-medium block mb-0.5">Cash</label>
                        <input
                          type="number"
                          min="0"
                          value={mixedCash}
                          onChange={(e) => setMixedCash(e.target.value === '' ? '' : Math.max(0, Number(e.target.value) || 0))}
                          placeholder="0"
                          className="w-full py-1.5 px-2 border border-slate-200 rounded-lg bg-white font-mono-num font-semibold text-xs focus:ring-1 focus:ring-emerald-500"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-slate-600 font-medium block mb-0.5">bKash</label>
                        <input
                          type="number"
                          min="0"
                          value={mixedBkash}
                          onChange={(e) => setMixedBkash(e.target.value === '' ? '' : Math.max(0, Number(e.target.value) || 0))}
                          placeholder="0"
                          className="w-full py-1.5 px-2 border border-slate-200 rounded-lg bg-white font-mono-num font-semibold text-xs focus:ring-1 focus:ring-emerald-500"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-slate-600 font-medium block mb-0.5">Nagad</label>
                        <input
                          type="number"
                          min="0"
                          value={mixedNagad}
                          onChange={(e) => setMixedNagad(e.target.value === '' ? '' : Math.max(0, Number(e.target.value) || 0))}
                          placeholder="0"
                          className="w-full py-1.5 px-2 border border-slate-200 rounded-lg bg-white font-mono-num font-semibold text-xs focus:ring-1 focus:ring-emerald-500"
                        />
                      </div>
                      <div>
                        <label className="text-[10px] text-slate-600 font-medium block mb-0.5">Bank / Card</label>
                        <input
                          type="number"
                          min="0"
                          value={mixedBank}
                          onChange={(e) => setMixedBank(e.target.value === '' ? '' : Math.max(0, Number(e.target.value) || 0))}
                          placeholder="0"
                          className="w-full py-1.5 px-2 border border-slate-200 rounded-lg bg-white font-mono-num font-semibold text-xs focus:ring-1 focus:ring-emerald-500"
                        />
                      </div>
                    </div>

                    <div className="flex justify-between font-bold pt-1.5 border-t border-emerald-200 text-xs">
                      <span>Total Received:</span>
                      <span className="font-mono-num text-emerald-800">{formatCurrency(mixedTotal, lang)}</span>
                    </div>
                  </div>
                ) : paymentMethod !== 'due' ? (
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-xs font-semibold text-slate-700">
                        Tendered Amount:
                      </label>
                      <input
                        type="number"
                        min="0"
                        value={tenderedAmount}
                        onChange={(e) => setTenderedAmount(e.target.value === '' ? '' : Math.max(0, Number(e.target.value) || 0))}
                        placeholder={grandTotal.toString()}
                        className="w-32 text-right py-1.5 px-2.5 border border-slate-200 rounded-lg bg-white font-mono-num font-bold text-xs focus:outline-none focus:ring-1 focus:ring-emerald-500"
                      />
                    </div>

                    {/* Quick Amount Buttons */}
                    <div className="flex items-center gap-1.5 flex-wrap justify-end pt-1">
                      <button
                        type="button"
                        onClick={() => setTenderedAmount(grandTotal)}
                        className="px-2 py-1 bg-emerald-100 hover:bg-emerald-200 text-emerald-800 rounded-md text-[11px] font-semibold transition-colors"
                      >
                        Exact (৳{grandTotal})
                      </button>
                      {[500, 1000, 2000, 5000].map(amt => (
                        <button
                          key={amt}
                          type="button"
                          onClick={() => setTenderedAmount(amt)}
                          className="px-2 py-1 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-md text-[11px] font-mono-num font-medium transition-colors"
                        >
                          ৳{amt}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-800 space-y-1">
                    <p className="font-semibold text-xs">Due / Credit Sale Selected</p>
                    <p className="text-[11px]">
                      The full invoice total ({formatCurrency(grandTotal, lang)}) will be recorded as pending customer due.
                    </p>
                    {!selectedCustomerId && (
                      <p className="text-[11px] font-bold text-rose-700 mt-1">
                        * Please select a registered customer to enable Due sale.
                      </p>
                    )}
                  </div>
                )}

                {/* Change Return / Pending Due Feedback */}
                {changeReturn > 0 && (
                  <div className="flex justify-between text-xs font-bold text-blue-700 bg-blue-50 border border-blue-200 px-3 py-2 rounded-xl">
                    <span>Change to Return:</span>
                    <span className="font-mono-num">{formatCurrency(changeReturn, lang)}</span>
                  </div>
                )}
                {dueAmount > 0 && paymentMethod !== 'due' && (
                  <div className="flex justify-between text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 px-3 py-2 rounded-xl">
                    <span>Pending Due Amount:</span>
                    <span className="font-mono-num">{formatCurrency(dueAmount, lang)}</span>
                  </div>
                )}

                {dueAmount > 0 && selectedCustomerId && !isInstallmentPlan && (
                  <div className="p-3 rounded-xl border border-amber-200 bg-amber-50/70 flex items-center justify-between gap-2">
                    <label className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                      <CalendarClock className="w-4 h-4 text-amber-700" />
                      <span>Payment Due Date</span>
                    </label>
                    <input
                      type="date"
                      value={creditDueDate}
                      onChange={e => setCreditDueDate(e.target.value)}
                      className="p-1.5 border border-amber-300 rounded-lg bg-white text-xs font-semibold"
                    />
                  </div>
                )}

                {belowFloorViolations.length > 0 && (
                  <div className="p-3 rounded-xl border border-rose-300 bg-rose-50 space-y-2 text-rose-900">
                    <div className="flex items-start gap-1.5 text-xs font-bold text-rose-800">
                      <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                      <span>WARNING: Selling price is below the minimum safe price.</span>
                    </div>
                    <div className="space-y-1 text-[11px]">
                      {belowFloorViolations.map(v => (
                        <div key={v.lineKey} className="flex justify-between gap-2">
                          <span className="font-semibold truncate">{v.productName}</span>
                          <span className="font-mono-num shrink-0">৳{v.actualUnitPrice} &lt; Safe ৳{v.minSafePrice}</span>
                        </div>
                      ))}
                    </div>
                    {!approvedAdminName && (
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={clearCart}
                          className="px-2.5 py-1.5 rounded-lg bg-white border border-rose-300 text-rose-700 font-bold text-[11px]"
                        >
                          Cancel Sale
                        </button>
                        <button
                          type="button"
                          onClick={handleAdjustSellingPricesToSafeFloor}
                          className="px-2.5 py-1.5 rounded-lg bg-amber-500 text-slate-950 font-bold text-[11px]"
                        >
                          Adjust Selling Price
                        </button>
                        <button
                          type="button"
                          onClick={() => (isAdmin ? setIsAdminLossConfirmOpen(true) : setIsAdminAuthModalOpen(true))}
                          className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white font-bold text-[11px]"
                        >
                          Request Admin Approval
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {dueAmount > 0 && selectedCustomerId && (
                  <div className="p-3 rounded-xl border border-blue-200 bg-blue-50/70 space-y-2">
                    <label className="flex items-center justify-between gap-2 text-xs font-bold text-[#0B2A6B] cursor-pointer">
                      <span className="flex items-center gap-1.5">
                        <CalendarClock className="w-4 h-4" />
                        <span>Convert Due to Installment Plan (1–6M)</span>
                      </span>
                      <input
                        type="checkbox"
                        checked={isInstallmentPlan}
                        onChange={e => setIsInstallmentPlan(e.target.checked)}
                      />
                    </label>
                    {isInstallmentPlan && (
                      <div className="grid grid-cols-2 gap-2 text-xs">
                        <div>
                          <label className="block text-[10px] text-slate-600 mb-0.5">Duration</label>
                          <select
                            value={installmentDurationMonths}
                            onChange={e => setInstallmentDurationMonths(Number(e.target.value) as InstallmentDurationMonths)}
                            className="w-full p-1.5 border border-blue-200 rounded-lg bg-white font-semibold"
                          >
                            {[1, 2, 3, 4, 5, 6].map(m => (
                              <option key={m} value={m}>{m} Month{m > 1 ? 's' : ''}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-600 mb-0.5">First Due Date</label>
                          <input
                            type="date"
                            value={installmentFirstDueDate}
                            onChange={e => setInstallmentFirstDueDate(e.target.value)}
                            className="w-full p-1.5 border border-blue-200 rounded-lg bg-white"
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Order Notes */}
                <div>
                  <label className="text-[11px] font-semibold text-slate-700 block mb-1">
                    Sale Notes (Optional)
                  </label>
                  <input
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="e.g. Delivered to home, special packaging..."
                    className="w-full py-1.5 px-2.5 border border-slate-200 rounded-lg bg-white text-xs focus:ring-1 focus:ring-emerald-500"
                  />
                </div>
              </div>
            )}

            {/* Bottom Actions Footer */}
            <div className="p-3 border-t border-slate-200 bg-slate-50 shrink-0 space-y-2">
              {mobileCheckoutTab === 'cart' ? (
                <button
                  type="button"
                  onClick={() => setMobileCheckoutTab('checkout')}
                  disabled={!hasAnyCartItems}
                  className={`w-full py-3 rounded-xl text-xs sm:text-sm font-bold text-white shadow-xs transition-all flex items-center justify-center gap-2 ${
                    !hasAnyCartItems
                      ? 'bg-slate-300 cursor-not-allowed'
                      : 'bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] shadow-emerald-700/20'
                  }`}
                >
                  <span>Proceed to Payment ({formatCurrency(grandTotal, lang)})</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              ) : (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => handleCompleteSale()}
                    disabled={!hasAnyCartItems || isSubmittingSale || (dueAmount > 0 && !selectedCustomerId)}
                    className={`w-full py-3 rounded-xl text-xs sm:text-sm font-bold text-white shadow-xs transition-all flex items-center justify-center gap-2 ${
                      !hasAnyCartItems || isSubmittingSale || (dueAmount > 0 && !selectedCustomerId)
                        ? 'bg-slate-300 text-slate-500 cursor-not-allowed'
                        : 'bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] shadow-emerald-700/20'
                    }`}
                  >
                    <CreditCard className="w-4 h-4" />
                    <span>
                      {isSubmittingSale ? 'Processing...' : 'Complete Sale & Print'}
                      {grandTotal > 0 && ` (${formatCurrency(grandTotal, lang)})`}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setMobileCheckoutTab('cart')}
                    className="w-full py-1.5 text-slate-600 hover:text-slate-900 text-xs font-semibold flex items-center justify-center gap-1 transition-colors"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back to Cart Items</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Clothing Variant Selector Modal */}
      {variantProduct && (() => {
        const modalColors = resolveProductColors(variantProduct);
        const activeFilterColor = modalColors.find(c => c.id === variantModalColorFilter);
        const modalVariants = (variantProduct.variants || []).filter(v => {
          if (!activeFilterColor) return true;
          if (v.colorId && !activeFilterColor.id.startsWith('local-color-')) {
            return v.colorId === activeFilterColor.id;
          }
          return normalizeColorKey(v.color) === normalizeColorKey(activeFilterColor.colorName);
        });
        const headerPreviewUrl = resolveProductImage(variantProduct, {
          colorId: activeFilterColor?.id,
          colorName: activeFilterColor?.colorName,
        });

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50 backdrop-blur-xs overflow-y-auto">
            <div className="bg-white rounded-xl shadow-xl border border-slate-200 w-full max-w-lg max-h-[90dvh] overflow-y-auto my-auto p-4 sm:p-5 space-y-3.5">
              <div className="flex items-center justify-between border-b pb-2.5 gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <ProductThumbnail
                    src={headerPreviewUrl}
                    alt={variantProduct.name}
                    colorHex={activeFilterColor?.colorHex}
                    colorName={activeFilterColor?.colorName}
                    size="md"
                  />
                  <div className="min-w-0">
                    <h3 className="font-bold text-sm text-slate-900 truncate">{variantProduct.name}</h3>
                    <span className="text-xs text-slate-500">
                      {activeFilterColor ? `Showing Color: ${activeFilterColor.colorName}` : 'Select Color & Size Variant'}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setVariantProduct(null)}
                  className="p-1 text-slate-400 hover:text-slate-600 rounded cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {modalColors.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setVariantModalColorFilter('all')}
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                      variantModalColorFilter === 'all'
                        ? 'border-[#087F8C] bg-[#087F8C]/10 text-[#087F8C]'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    All Colors
                  </button>
                  {modalColors.map(c => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setVariantModalColorFilter(c.id)}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                        variantModalColorFilter === c.id
                          ? 'border-[#087F8C] bg-[#087F8C]/10 text-[#087F8C]'
                          : 'border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full border border-slate-300"
                        style={{ backgroundColor: c.colorHex }}
                      />
                      <span>{c.colorName}</span>
                    </button>
                  ))}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-72 overflow-y-auto pr-1">
                {modalVariants.map(v => {
                  const isOut = v.stock <= 0;
                  const price =
                    v.salePrice !== undefined
                      ? v.salePrice
                      : v.additionalPrice
                      ? variantProduct.salePrice + v.additionalPrice
                      : variantProduct.salePrice;
                  const variantImg = resolveProductImage(variantProduct, {
                    colorId: v.colorId,
                    variantId: v.id,
                    colorName: v.color,
                  });

                  return (
                    <button
                      key={v.id}
                      disabled={isOut}
                      onClick={() => addToCart(variantProduct, v)}
                      className={`p-3 rounded-xl border text-left flex flex-col justify-between space-y-2 transition-all cursor-pointer ${
                        isOut
                          ? 'bg-slate-50 border-slate-200 text-slate-400 cursor-not-allowed opacity-60'
                          : 'bg-white hover:border-purple-500 hover:bg-purple-50/40 border-slate-200 shadow-xs'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 w-full">
                        <ProductThumbnail
                          src={variantImg}
                          alt={`${variantProduct.name} ${v.color || ''}`}
                          colorHex={v.color ? inferColorHex(v.color, v.colorHex) : undefined}
                          colorName={v.color}
                          size="sm"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-bold text-slate-900 text-xs truncate">
                              {v.color || 'Standard'}
                            </span>
                            <span className="px-2 py-0.5 rounded-md bg-purple-100 text-purple-800 text-[10px] font-mono font-bold shrink-0">
                              {v.size || 'Free'}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-500 font-mono truncate mt-0.5">
                            SKU: {v.sku}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between w-full pt-1.5 border-t border-slate-100 text-xs">
                        <span className="font-extrabold text-slate-900 font-mono-num">
                          {formatCurrency(price, lang)}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                            isOut
                              ? 'bg-rose-100 text-rose-700'
                              : v.stock <= (v.minStockAlert || 5)
                              ? 'bg-amber-100 text-amber-700'
                              : 'bg-emerald-100 text-emerald-800'
                          }`}
                        >
                          {isOut ? 'Out of Stock' : `${v.stock} in stock`}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Quick Add Customer Modal */}
      {showAddCustomerModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50 backdrop-blur-xs overflow-y-auto">
          <form
            onSubmit={handleQuickAddCustomer}
            className="bg-white rounded-xl shadow-xl border border-slate-200 w-full max-w-sm max-h-[90dvh] overflow-y-auto my-auto p-4 sm:p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b pb-2">
              <h3 className="font-bold text-sm text-slate-900">
                {'Quick Add Customer'}
              </h3>
              <button
                type="button"
                onClick={() => setShowAddCustomerModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">{'Name *'}</label>
                <input
                  type="text"
                  required
                  value={newCustName}
                  onChange={(e) => setNewCustName(e.target.value)}
                  placeholder="e.g. John Doe / Customer Name"
                  className="w-full p-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">{'Mobile'}</label>
                <input
                  type="text"
                  value={newCustMobile}
                  onChange={(e) => setNewCustMobile(e.target.value)}
                  placeholder="017xxxxxxxx"
                  className="w-full p-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={() => setShowAddCustomerModal(false)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                {'Cancel'}
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg"
              >
                {'Save'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Completed Invoice Modal */}
      {completedSale && (
        <InvoiceModal
          sale={completedSale}
          onClose={() => {
            setCompletedSale(null);
            setCompletedInstallmentAgreement(null);
            setPosNotice(null);
            feedback.dismiss('pos_checkout');
            feedback.dismiss('pos_inline_notice');
            feedback.dismiss('invoice_print_dialog');
            feedback.dismiss('invoice_preview');
          }}
          settings={settings}
          installmentAgreement={completedInstallmentAgreement}
          onOpenInstallmentSlip={() => setIsInstallmentSlipModalOpen(true)}
        />
      )}

      {/* Post-Sale Installment Slip Preview / Print / PDF Modal */}
      <InstallmentSlipPreviewModal
        isOpen={isInstallmentSlipModalOpen && Boolean(completedInstallmentAgreement)}
        agreement={completedInstallmentAgreement}
        customer={
          completedInstallmentAgreement
            ? customers.find(c => c.id === completedInstallmentAgreement.customerId) || null
            : null
        }
        settings={settings}
        activeBranch={branches.find(b => b.id === activeBranchId) || branches[0]}
        onClose={() => setIsInstallmentSlipModalOpen(false)}
      />

      {/* Server-Verified Admin Authorization Modal for Below-Floor Selling Protection */}
      {isAdminAuthModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-xl border border-rose-200 w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between border-b pb-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-rose-100 flex items-center justify-center text-rose-600">
                  <Lock className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">
                    Admin Authorization Required
                  </h3>
                  <span className="text-[11px] text-rose-600 font-semibold">
                    WARNING: Selling price is below the minimum safe price.
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsAdminAuthModalOpen(false);
                  setAdminAuthError(null);
                  setAdminAuthPin('');
                  setAdminAuthPassword('');
                }}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl space-y-1.5 text-rose-900">
                {belowFloorViolations.length > 0 ? (
                  belowFloorViolations.map(v => (
                    <div key={v.lineKey} className="flex justify-between font-semibold">
                      <span className="truncate">{v.productName} ({v.quantity}×):</span>
                      <span className="font-mono-num text-rose-700">
                        ৳{v.actualUnitPrice} &lt; Safe ৳{v.minSafePrice}
                      </span>
                    </div>
                  ))
                ) : (
                  <>
                    <div className="flex justify-between font-semibold">
                      <span>Grand Total Offered:</span>
                      <span className="font-mono-num font-bold text-rose-700">{formatCurrency(grandTotal, lang)}</span>
                    </div>
                    <div className="flex justify-between text-slate-700">
                      <span>Break-even Safe Floor:</span>
                      <span className="font-mono-num font-bold">{formatCurrency(cartMinSafeFloor, lang)}</span>
                    </div>
                  </>
                )}
              </div>

              {adminAuthError && (
                <div className="p-2 bg-rose-100 text-rose-800 rounded-lg text-xs font-semibold">
                  {adminAuthError}
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Reason for Below-Floor Approval *
                </label>
                <input
                  type="text"
                  value={belowFloorReason}
                  onChange={e => {
                    setBelowFloorReason(e.target.value);
                    setAdminAuthError(null);
                  }}
                  placeholder="e.g. Damaged packaging, VIP customer match, clearance..."
                  className="w-full p-2 border border-slate-200 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-lg">
                <button
                  type="button"
                  onClick={() => {
                    setAdminAuthMode('pin');
                    setAdminAuthError(null);
                  }}
                  className={`py-1.5 rounded-md text-xs font-bold transition-colors ${
                    adminAuthMode === 'pin' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Admin Override PIN
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAdminAuthMode('credentials');
                    setAdminAuthError(null);
                  }}
                  className={`py-1.5 rounded-md text-xs font-bold transition-colors ${
                    adminAuthMode === 'credentials' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                  }`}
                >
                  Admin Login
                </button>
              </div>

              {adminAuthMode === 'pin' ? (
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">
                    Server-Verified Admin PIN
                  </label>
                  <input
                    type="password"
                    value={adminAuthPin}
                    onChange={e => {
                      setAdminAuthPin(e.target.value);
                      setAdminAuthError(null);
                    }}
                    placeholder="Enter configured Admin Override PIN"
                    className="w-full p-2.5 border border-slate-200 rounded-lg font-mono text-center tracking-widest text-sm focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-500"
                  />
                </div>
              ) : (
                <div className="space-y-2">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Admin Email</label>
                    <input
                      type="email"
                      value={adminAuthEmail}
                      onChange={e => {
                        setAdminAuthEmail(e.target.value);
                        setAdminAuthError(null);
                      }}
                      placeholder="admin@store.com"
                      className="w-full p-2 border border-slate-200 rounded-lg text-xs"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Admin Password</label>
                    <input
                      type="password"
                      value={adminAuthPassword}
                      onChange={e => {
                        setAdminAuthPassword(e.target.value);
                        setAdminAuthError(null);
                      }}
                      placeholder="Enter Super Admin password"
                      className="w-full p-2 border border-slate-200 rounded-lg text-xs"
                    />
                  </div>
                </div>
              )}
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={() => {
                  setIsAdminAuthModalOpen(false);
                  setAdminAuthError(null);
                  setAdminAuthPin('');
                  setAdminAuthPassword('');
                  handleAdjustSellingPricesToSafeFloor();
                }}
                className="px-3 py-1.5 text-xs bg-amber-100 text-amber-900 hover:bg-amber-200 rounded-lg font-bold"
              >
                Adjust Selling Price
              </button>
              <button
                type="button"
                onClick={() => {
                  setIsAdminAuthModalOpen(false);
                  setAdminAuthError(null);
                  setAdminAuthPin('');
                  setAdminAuthPassword('');
                }}
                className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg font-medium"
              >
                Cancel Sale
              </button>
              <button
                type="button"
                disabled={adminAuthLoading}
                onClick={async () => {
                  const cleanReason = belowFloorReason.trim();
                  if (cleanReason.length < 3) {
                    setAdminAuthError('Please enter a valid approval reason (at least 3 characters).');
                    return;
                  }
                  if (isSupabaseConfigured && !isOnline) {
                    setAdminAuthError('Server connection required to verify Admin PIN/credentials for below-floor sales.');
                    return;
                  }
                  setAdminAuthLoading(true);
                  setAdminAuthError(null);
                  try {
                    const requesterName = currentEmployee?.name || user?.email?.split('@')[0] || 'Staff';
                    if (isSupabaseConfigured) {
                      const issued =
                        adminAuthMode === 'pin'
                          ? await belowFloorService.issueApprovalTokenWithPin(
                              activeBusinessId,
                              adminAuthPin,
                              requesterName
                            )
                          : await belowFloorService.issueApprovalTokenWithAdminCredentials(
                              activeBusinessId,
                              adminAuthEmail,
                              adminAuthPassword,
                              requesterName
                            );
                      setApprovedAdminName(issued.approvedByName);
                      setApprovedToken(issued.approvalToken || null);
                      setApprovedReasonText(cleanReason);
                      setIsAdminAuthModalOpen(false);
                      setAdminAuthPin('');
                      setAdminAuthPassword('');
                      handleCompleteSale(issued.approvedByName, issued.approvalToken, cleanReason);
                    } else {
                      // Local/demo mode fallback only when Supabase is unconfigured
                      const configuredPin = settings.adminAuthorizationPin?.trim();
                      if (!configuredPin || adminAuthPin.trim() !== configuredPin) {
                        setAdminAuthError('Invalid Admin Authorization PIN configured in Settings.');
                        return;
                      }
                      const approverName = user?.user_metadata?.full_name || 'Admin Authorized';
                      setApprovedAdminName(approverName);
                      setApprovedReasonText(cleanReason);
                      setIsAdminAuthModalOpen(false);
                      setAdminAuthPin('');
                      handleCompleteSale(approverName, undefined, cleanReason);
                    }
                  } catch (err: any) {
                    setAdminAuthError(err?.message || 'Admin authorization failed.');
                  } finally {
                    setAdminAuthLoading(false);
                  }
                }}
                className="px-4 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg shadow-xs transition-colors flex items-center gap-1.5 disabled:opacity-50"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>{adminAuthLoading ? 'Verifying...' : 'Approve & Complete Sale'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clear Cart Confirmation Modal */}
      {isClearCartConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-sm max-h-[90dvh] overflow-y-auto my-auto p-4 sm:p-5 space-y-4">
            <h3 className="font-bold text-sm text-slate-900">Clear Shopping Cart?</h3>
            <p className="text-xs text-slate-600">
              All selected products and combo packages in the active cart will be cleared.
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setIsClearCartConfirmOpen(false)}
                className="px-3.5 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={executeClearCart}
                className="px-4 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer"
              >
                Clear Cart
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Admin Loss-Making / Below-Floor Override Confirmation Modal */}
      {isAdminLossConfirmOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-xl border border-rose-200 w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto p-4 sm:p-5 space-y-4">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-full bg-rose-100 flex items-center justify-center text-rose-600">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div>
                <h3 className="font-bold text-sm text-slate-900">
                  WARNING: Selling price is below the minimum safe price.
                </h3>
                <span className="text-[11px] text-rose-600 font-semibold">Admin Approval &amp; Audit Reason</span>
              </div>
            </div>
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl space-y-1 text-xs text-rose-900">
              {belowFloorViolations.map(v => (
                <div key={v.lineKey} className="flex justify-between font-semibold">
                  <span className="truncate">{v.productName}:</span>
                  <span className="font-mono-num">৳{v.actualUnitPrice} &lt; Safe ৳{v.minSafePrice}</span>
                </div>
              ))}
              <div className="flex justify-between pt-1 border-t border-rose-200">
                <span>Grand Total:</span>
                <span className="font-mono-num font-bold">{formatCurrency(grandTotal, lang)}</span>
              </div>
            </div>

            {adminAuthError && (
              <div className="p-2 bg-rose-100 text-rose-800 rounded-lg text-xs font-semibold">
                {adminAuthError}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Reason for Approval *
              </label>
              <input
                type="text"
                value={belowFloorReason}
                onChange={e => {
                  setBelowFloorReason(e.target.value);
                  setAdminAuthError(null);
                }}
                placeholder="Enter reason for selling below minimum safe price..."
                className="w-full p-2 border border-slate-200 rounded-lg text-xs"
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => {
                  setIsAdminLossConfirmOpen(false);
                  handleAdjustSellingPricesToSafeFloor();
                }}
                className="px-3 py-1.5 text-xs bg-amber-100 text-amber-900 hover:bg-amber-200 rounded-lg font-bold"
              >
                Adjust Selling Price
              </button>
              <button
                type="button"
                onClick={() => setIsAdminLossConfirmOpen(false)}
                className="px-3.5 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg font-medium"
              >
                Cancel Sale
              </button>
              <button
                type="button"
                disabled={adminAuthLoading}
                onClick={async () => {
                  const cleanReason = belowFloorReason.trim();
                  if (cleanReason.length < 3) {
                    setAdminAuthError('Please enter a valid approval reason (at least 3 characters).');
                    return;
                  }
                  const approver = currentEmployee?.name || user?.user_metadata?.full_name || 'Admin';
                  setAdminAuthLoading(true);
                  try {
                    let token: string | undefined;
                    if (isSupabaseConfigured && isOnline) {
                      const issued = await belowFloorService.issueApprovalTokenWithPin(
                        activeBusinessId,
                        undefined,
                        approver
                      );
                      token = issued.approvalToken;
                    }
                    setApprovedAdminName(approver);
                    setApprovedToken(token || null);
                    setApprovedReasonText(cleanReason);
                    setIsAdminLossConfirmOpen(false);
                    handleCompleteSale(approver, token, cleanReason);
                  } catch (err: any) {
                    setAdminAuthError(err?.message || 'Failed to authorize below-floor sale.');
                  } finally {
                    setAdminAuthLoading(false);
                  }
                }}
                className="px-4 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 rounded-lg cursor-pointer disabled:opacity-50"
              >
                {adminAuthLoading ? 'Authorizing...' : 'Approve & Complete Sale'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Embedded Camera & HID Scanner Modal for POS */}
      <ScannerModal
        isOpen={isScannerModalOpen}
        mode="pos"
        products={activeProducts}
        activeBranchId={activeBranchId}
        currencyLanguage={lang}
        onClose={() => setIsScannerModalOpen(false)}
        onResultForPos={applyScannedMatchToPos}
      />
    </div>
  );
};
