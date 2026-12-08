import React, { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { getBusinessDisplayName } from '../../config/appIdentity';
import { LabelCodeFormat, LabelConfig, LabelTemplateId, PrinterSettings, Product } from '../../types';
import { BarcodeSvg } from './BarcodeSvg';
import { QrCodeSvg } from './QrCodeSvg';
import { useTranslation } from '../../i18n';
import { buildProductQrPayload } from '../../utils/barcodeGenerator';
import {
  cancelActivePrintJob,
  getPrinterSettings,
  getShopLogo,
  previewProductLabelAsync,
  printProductLabel,
  PrintLabelItem,
  PrintPreviewPayload,
} from '../../utils/printEngine';
import { PrintPreviewModal } from '../printing/PrintPreviewModal';
import { ProductThumbnail } from '../common/ProductThumbnail';
import { inferColorHex } from '../../utils/productImageResolver';
import { isSupabaseConfigured, isValidUuid } from '../../lib/supabase';
import { productService } from '../../services/productService';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import {
  BARCODE_DEFAULT_INITIAL_SELECTION_CAP,
  BARCODE_OVERSCAN_ROWS,
  BARCODE_ROW_HEIGHT_PX,
  BARCODE_SERVER_PAGE_SIZE,
  BARCODE_VIEWPORT_HEIGHT_PX,
  buildStudioPrintItems,
  computeVirtualWindow,
  filterStudioPrintItems,
  StudioPrintItem,
} from '../../utils/barcodeStudioUtils';
import {
  Printer,
  Barcode,
  Layers,
  Sliders,
  CheckSquare,
  Square,
  Sparkles,
  Tag,
  Eye,
  AlertTriangle,
  Loader2,
  X,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Bluetooth,
} from 'lucide-react';
import { BluetoothLabelPrintModal } from '../printing/BluetoothLabelPrintModal';

interface LabelQueueRowProps {
  item: StudioPrintItem;
  isChecked: boolean;
  copies: number;
  onToggle: (id: string, checked: boolean) => void;
  onChangeCopies: (id: string, nextCopies: number) => void;
}

const LabelQueueRow: React.FC<LabelQueueRowProps> = React.memo(
  ({ item, isChecked, copies, onToggle, onChangeCopies }) => {
    const { bi, formatMoney, formatNum } = useTranslation();
    return (
      <tr
        style={{ height: `${BARCODE_ROW_HEIGHT_PX}px` }}
        className={`hover:bg-purple-50/30 transition-colors ${
          isChecked ? 'bg-white' : 'bg-slate-50/50 opacity-60'
        }`}
      >
        <td className="py-2 px-3 text-center">
          <input
            type="checkbox"
            checked={isChecked}
            aria-label={`${bi('Select', 'নির্বাচন')} ${item.productName}${item.variantDetails ? ` (${item.variantDetails})` : ''}`}
            onChange={e => onToggle(item.id, e.target.checked)}
            className="w-4 h-4 rounded text-purple-600 focus:ring-purple-500 cursor-pointer"
          />
        </td>
        <td className="py-2 px-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <ProductThumbnail
              src={item.thumbnailUrl}
              alt={item.productName}
              colorHex={item.color ? inferColorHex(item.color) : undefined}
              colorName={item.color}
              size="xs"
            />
            <div className="min-w-0">
              <div className="font-bold text-slate-900 truncate max-w-[200px] sm:max-w-[240px]">
                {item.productName}
              </div>
              {item.variantDetails ? (
                <span className="inline-block mt-0.5 px-2 py-0.5 rounded bg-purple-100 text-purple-800 font-medium text-[10px] truncate max-w-[180px]">
                  {item.variantDetails}
                </span>
              ) : (
                <span className="text-[10px] text-slate-400">{bi('Standard Product', 'স্ট্যান্ডার্ড পণ্য')}</span>
              )}
            </div>
          </div>
        </td>
        <td className="py-2 px-3 font-mono">
          <div className="font-semibold text-slate-800 truncate max-w-[150px]">{item.sku}</div>
          <div className="text-[10px] text-slate-400 truncate max-w-[150px]">{item.barcode}</div>
        </td>
        <td className="py-2 px-3 font-bold text-slate-900 font-mono-num whitespace-nowrap">
          {formatMoney(item.price)}
        </td>
        <td className="py-2 px-3 font-mono text-slate-600 whitespace-nowrap">
          <span
            className={`px-1.5 py-0.5 rounded text-[11px] font-bold ${
              item.stock <= 0
                ? 'bg-rose-100 text-rose-700'
                : item.stock <= 5
                ? 'bg-amber-100 text-amber-700'
                : 'bg-emerald-100 text-emerald-800'
            }`}
          >
            {formatNum(item.stock)} {bi('pcs', 'পিস')}
          </span>
        </td>
        <td className="py-2 px-3 text-center">
          <div className="inline-flex items-center border border-slate-300 rounded-lg overflow-hidden bg-white">
            <button
              type="button"
              onClick={() => onChangeCopies(item.id, Math.max(1, copies - 1))}
              title={bi('Decrease label copies', 'লেবেল কপি কমান')}
              aria-label={`${bi('Decrease copies for', 'কপি কমান')} ${item.productName}`}
              className="px-2 py-1 hover:bg-slate-100 active:scale-95 text-slate-600 font-bold cursor-pointer"
            >
              -
            </button>
            <input
              type="number"
              min="1"
              max="500"
              aria-label={`${bi('Print copies for', 'প্রিন্ট কপি')} ${item.productName}`}
              value={copies}
              onChange={e => onChangeCopies(item.id, Math.max(1, parseInt(e.target.value, 10) || 1))}
              className="w-12 text-center text-xs font-bold border-x border-slate-300 py-1"
            />
            <button
              type="button"
              onClick={() => onChangeCopies(item.id, copies + 1)}
              title={bi('Increase label copies', 'লেবেল কপি বাড়ান')}
              aria-label={`${bi('Increase copies for', 'কপি বাড়ান')} ${item.productName}`}
              className="px-2 py-1 hover:bg-slate-100 active:scale-95 text-slate-600 font-bold cursor-pointer"
            >
              +
            </button>
          </div>
        </td>
      </tr>
    );
  }
);

LabelQueueRow.displayName = 'LabelQueueRow';

export const BarcodeLabelStudio: React.FC = () => {
  const {
    products,
    settings,
    activeBusinessId,
    isOnline,
    pendingLabelSelection,
    setPendingLabelSelection,
  } = useApp();
  const feedback = useActionFeedback();
  const { bi, formatMoney, formatNum } = useTranslation();
  const savedPrinter = useMemo(() => getPrinterSettings(settings), [settings]);
  const shopLogo = getShopLogo(settings);

  // Search, Debounced Search & Pagination
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('all');
  const [currentPage, setCurrentPage] = useState(1);

  // Debounce search input by 300ms to prevent per-keystroke filtering/DB requests
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearchQuery(searchQuery);
      setCurrentPage(1);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchQuery]);

  // Server-side pagination state (used when Supabase is configured & online)
  const useServerPagination =
    isSupabaseConfigured && isOnline && isValidUuid(activeBusinessId);
  const [serverProducts, setServerProducts] = useState<Product[] | null>(null);
  const [serverCategories, setServerCategories] = useState<string[]>([]);
  const [serverTotalProducts, setServerTotalProducts] = useState(0);
  const [serverTotalPages, setServerTotalPages] = useState(1);
  const [isLoadingPage, setIsLoadingPage] = useState(false);
  const [pageFetchError, setPageFetchError] = useState<string | null>(null);
  const fetchCounterRef = useRef(0);

  // Build O(1) lookup map from AppContext products so we preserve branch stock & color media
  const contextProductMap = useMemo(() => {
    const map = new Map<string, Product>();
    for (let i = 0; i < products.length; i++) {
      map.set(products[i].id, products[i]);
    }
    return map;
  }, [products]);

  const loadServerPage = useCallback(
    async (pageToLoad: number, searchVal: string, categoryVal: string, forceRefresh = false) => {
      if (!useServerPagination || !activeBusinessId) return;
      const reqId = ++fetchCounterRef.current;
      setIsLoadingPage(true);
      setPageFetchError(null);

      try {
        const res = await productService.fetchBarcodeStudioPage({
          businessId: activeBusinessId,
          page: pageToLoad,
          pageSize: BARCODE_SERVER_PAGE_SIZE,
          searchQuery: searchVal,
          category: categoryVal,
          forceRefresh,
        });
        if (fetchCounterRef.current !== reqId) return;

        setServerProducts(res.products);
        setServerTotalProducts(res.totalProducts);
        setServerTotalPages(res.totalPages);
        if (res.categories.length > 0) {
          setServerCategories(res.categories);
        }
      } catch (err: any) {
        if (fetchCounterRef.current !== reqId) return;
        const msg = err?.message || bi('Failed to load products for Barcode Studio.', 'বারকোড স্টুডিওর জন্য পণ্য লোড ব্যর্থ হয়েছে।');
        setPageFetchError(msg);
        setServerProducts(null); // graceful fallback to cached context products
        feedback.showError(bi('Unable to sync latest product page', 'সর্বশেষ পণ্য তালিকা সিঙ্ক করা যায়নি'), msg, {
          id: 'barcode-page-fetch-error',
          onRetry: () => loadServerPage(pageToLoad, searchVal, categoryVal, true),
        });
      } finally {
        if (fetchCounterRef.current === reqId) {
          setIsLoadingPage(false);
        }
      }
    },
    [useServerPagination, activeBusinessId, feedback, bi]
  );

  useEffect(() => {
    if (!useServerPagination) {
      setServerProducts(null);
      setPageFetchError(null);
      return;
    }
    void loadServerPage(currentPage, debouncedSearchQuery, selectedCategory, false);
  }, [useServerPagination, currentPage, debouncedSearchQuery, selectedCategory, loadServerPage]);

  // Label Configuration
  const [config, setConfig] = useState<LabelConfig>(() => ({
    template: savedPrinter.labelTemplate || '40x30',
    customWidthMm: savedPrinter.labelWidthMm || 40,
    customHeightMm: savedPrinter.labelHeightMm || 30,
    showShopName: true,
    showShopLogo: Boolean(shopLogo),
    showProductName: true,
    showVariantDetails: true,
    showPrice: true,
    showSku: true,
    showBarcodeNumber: true,
    barcodeFormat: 'CODE128',
    showQrCode: false,
    qrContentMode: 'product_ref',
    copiesPerItem: 1,
    customFooterText: '',
  }));

  // Studio-level print spacing adjustments (defaults from Admin PrinterSettings)
  const [layoutOverrides, setLayoutOverrides] = useState<Partial<PrinterSettings>>({
    labelMarginMm: savedPrinter.labelMarginMm,
    labelsPerRow: savedPrinter.labelsPerRow,
    labelGapXMm: savedPrinter.labelGapXMm,
    labelGapYMm: savedPrinter.labelGapYMm,
    barcodeHeightPx: savedPrinter.barcodeHeightPx,
  });

  // Preview & Print async job states
  const [isPrinting, setIsPrinting] = useState(false);
  const [isGeneratingPreview, setIsGeneratingPreview] = useState(false);
  const [previewProgress, setPreviewProgress] = useState<{ done: number; total: number } | null>(null);
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [bluetoothModalOpen, setBluetoothModalOpen] = useState(false);
  const [previewPayload, setPreviewPayload] = useState<PrintPreviewPayload | null>(null);
  const [jobError, setJobError] = useState<string | null>(null);
  const [lastFailedAction, setLastFailedAction] = useState<'preview' | 'print' | null>(null);

  const previewAbortRef = useRef<AbortController | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);

  useEffect(() => {
    return () => {
      previewAbortRef.current?.abort();
      cancelActivePrintJob();
    };
  }, []);

  // Source products: server-paginated page enriched with live context media/stock, otherwise context products
  const sourceProducts = useMemo(() => {
    if (useServerPagination && serverProducts !== null) {
      return serverProducts.map(sp => {
        const ctxProd = contextProductMap.get(sp.id);
        if (!ctxProd) return sp;
        return {
          ...sp,
          currentStock: ctxProd.currentStock,
          variants: ctxProd.variants || sp.variants,
          productColors: ctxProd.productColors,
          productImages: ctxProd.productImages,
          primaryImageUrl: ctxProd.primaryImageUrl || sp.primaryImageUrl,
          image: ctxProd.image || sp.image,
        };
      });
    }
    return products;
  }, [useServerPagination, serverProducts, products, contextProductMap]);

  // O(N) flattening with precomputed category and lowercase search index
  const allPrintItems: StudioPrintItem[] = useMemo(
    () => buildStudioPrintItems(sourceProducts),
    [sourceProducts]
  );

  const [itemCopies, setItemCopies] = useState<Record<string, number>>({});
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const initializedSelectionRef = useRef(false);

  // Initialize copies lazily and cap default initial selection so 2,000+ item stores never stall
  useEffect(() => {
    if (allPrintItems.length === 0) return;

    setItemCopies(prev => {
      let changed = false;
      const next: Record<string, number> = { ...prev };
      for (let i = 0; i < allPrintItems.length; i++) {
        const item = allPrintItems[i];
        if (next[item.id] === undefined) {
          next[item.id] = Math.max(1, Math.min(item.stock || 1, 5));
          changed = true;
        }
      }
      return changed ? next : prev;
    });

    if (!initializedSelectionRef.current) {
      initializedSelectionRef.current = true;
      setSelectedIds(prev => {
        const next: Record<string, boolean> = { ...prev };
        const cap = Math.min(allPrintItems.length, BARCODE_DEFAULT_INITIAL_SELECTION_CAP);
        for (let i = 0; i < cap; i++) {
          const item = allPrintItems[i];
          if (next[item.id] === undefined) {
            next[item.id] = true;
          }
        }
        return next;
      });
    }
  }, [allPrintItems]);

  useEffect(() => {
    if (!pendingLabelSelection) return;
    const { productId, variantId } = pendingLabelSelection;
    const targetProduct = contextProductMap.get(productId);
    setPendingLabelSelection(null);
    if (!targetProduct) return;

    const queryVal = targetProduct.code || targetProduct.name;
    setSelectedCategory('all');
    setSearchQuery(queryVal);
    setDebouncedSearchQuery(queryVal);
    setCurrentPage(1);

    const matchingIds = new Set<string>();
    if (variantId) {
      matchingIds.add(variantId);
    } else if (targetProduct.hasVariants && targetProduct.variants?.length) {
      targetProduct.variants.forEach(v => matchingIds.add(v.id));
    } else {
      matchingIds.add(targetProduct.id);
    }

    if (matchingIds.size > 0) {
      setSelectedIds(() => {
        const next: Record<string, boolean> = {};
        matchingIds.forEach(id => {
          next[id] = true;
        });
        return next;
      });
      setItemCopies(prev => {
        const next = { ...prev };
        matchingIds.forEach(id => {
          if (!next[id] || next[id] < 1) next[id] = 1;
        });
        return next;
      });
      feedback.showInfo(bi('Item queued for label printing', 'লেবেল প্রিন্ট তালিকায় যুক্ত'), targetProduct.name);
    }
  }, [pendingLabelSelection, setPendingLabelSelection, contextProductMap, feedback, bi]);

  const categories = useMemo(() => {
    if (serverCategories.length > 0) {
      return ['all', ...serverCategories];
    }
    const set = new Set<string>();
    for (let i = 0; i < products.length; i++) {
      const cat = products[i].category;
      if (cat) set.add(cat);
    }
    return ['all', ...Array.from(set).sort((a, b) => a.localeCompare(b))];
  }, [products, serverCategories]);

  // O(N) filtering using precomputed category & debounced search query
  const filteredItems = useMemo(() => {
    return filterStudioPrintItems(allPrintItems, debouncedSearchQuery, selectedCategory);
  }, [allPrintItems, debouncedSearchQuery, selectedCategory]);

  // Reset scroll to top when filter/page changes
  useEffect(() => {
    setScrollTop(0);
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [debouncedSearchQuery, selectedCategory, currentPage]);

  // Virtual window bounds — renders only ~15-22 visible DOM rows regardless of total item count
  const virtualWindow = useMemo(
    () =>
      computeVirtualWindow(
        filteredItems.length,
        scrollTop,
        BARCODE_VIEWPORT_HEIGHT_PX,
        BARCODE_ROW_HEIGHT_PX,
        BARCODE_OVERSCAN_ROWS
      ),
    [filteredItems.length, scrollTop]
  );

  const visibleItems = useMemo(
    () => filteredItems.slice(virtualWindow.startIndex, virtualWindow.endIndex),
    [filteredItems, virtualWindow.startIndex, virtualWindow.endIndex]
  );

  const handleTableScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
    setScrollTop(e.currentTarget.scrollTop);
  }, []);

  const queuedPrintItems: PrintLabelItem[] = useMemo(() => {
    const queued: PrintLabelItem[] = [];
    for (let i = 0; i < filteredItems.length; i++) {
      const item = filteredItems[i];
      if (!selectedIds[item.id]) continue;
      queued.push({
        productId: item.productId,
        variantId: item.variantId,
        productName: item.productName,
        variantDetails: item.variantDetails,
        sku: item.sku,
        barcode: item.barcode || item.sku,
        price: item.price,
        copies: Math.max(1, itemCopies[item.id] || 1),
      });
    }
    return queued;
  }, [filteredItems, selectedIds, itemCopies]);

  const totalLabelsQueued = useMemo(() => {
    let sum = 0;
    for (let i = 0; i < queuedPrintItems.length; i++) {
      sum += queuedPrintItems[i].copies;
    }
    return sum;
  }, [queuedPrintItems]);

  const handleToggleItem = useCallback((id: string, checked: boolean) => {
    setSelectedIds(prev => (prev[id] === checked ? prev : { ...prev, [id]: checked }));
  }, []);

  const handleChangeCopies = useCallback((id: string, nextCopies: number) => {
    const safeCopies = Math.max(1, Math.min(500, nextCopies));
    setItemCopies(prev => (prev[id] === safeCopies ? prev : { ...prev, [id]: safeCopies }));
  }, []);

  const handleSelectAll = useCallback(
    (select: boolean) => {
      if (filteredItems.length === 0) {
        feedback.showWarning(bi('No matching items', 'কোনো মিল পাওয়া যায়নি'), bi('Adjust your search or category filter first.', 'প্রথমে অনুসন্ধান বা ক্যাটাগরি ফিল্টার পরিবর্তন করুন।'));
        return;
      }
      setSelectedIds(prev => {
        const updated: Record<string, boolean> = { ...prev };
        for (let i = 0; i < filteredItems.length; i++) {
          updated[filteredItems[i].id] = select;
        }
        return updated;
      });
      if (select) {
        feedback.showInfo(bi('Labels added to print queue', 'প্রিন্ট কিউতে লেবেল যুক্ত হয়েছে'), bi(`Selected ${filteredItems.length} visible item(s).`, `${formatNum(filteredItems.length)}টি পণ্য নির্বাচন করা হয়েছে।`));
      } else {
        feedback.showInfo(bi('Print selection cleared', 'প্রিন্ট নির্বাচন বাতিল হয়েছে'), bi('No items are currently selected.', 'বর্তমানে কোনো পণ্য নির্বাচিত নেই।'));
      }
    },
    [filteredItems, feedback, bi, formatNum]
  );

  const handleMatchStock = useCallback(() => {
    if (filteredItems.length === 0) {
      feedback.showWarning(bi('No items available', 'কোনো পণ্য পাওয়া যায়নি'), bi('Load or filter products before matching stock quantities.', 'স্টক মিলানোর আগে পণ্য লোড বা ফিল্টার করুন।'));
      return;
    }
    setItemCopies(prev => {
      const updatedCopies: Record<string, number> = { ...prev };
      for (let i = 0; i < filteredItems.length; i++) {
        const item = filteredItems[i];
        updatedCopies[item.id] = Math.max(1, item.stock);
      }
      return updatedCopies;
    });
    feedback.showSuccess(bi('Quantities matched to stock', 'স্টকের সাথে কপি মিলানো হয়েছে'), bi(`Updated label counts for ${filteredItems.length} item(s).`, `${formatNum(filteredItems.length)}টি আইটেমের লেবেল সংখ্যা আপডেট হয়েছে।`));
  }, [filteredItems, feedback, bi, formatNum]);

  const dimensions = useMemo(() => {
    switch (config.template) {
      case '30x20':
        return { widthMm: 30, heightMm: 20, widthPx: 148, heightPx: 98 };
      case '40x30':
        return { widthMm: 40, heightMm: 30, widthPx: 188, heightPx: 140 };
      case '50x25':
        return { widthMm: 50, heightMm: 25, widthPx: 224, heightPx: 116 };
      case '50x30':
        return { widthMm: 50, heightMm: 30, widthPx: 224, heightPx: 140 };
      case 'a4_sheet':
        return {
          widthMm: config.customWidthMm || 62,
          heightMm: config.customHeightMm || 34,
          widthPx: 240,
          heightPx: 132,
          isA4: true,
        };
      case 'custom':
      default:
        return {
          widthMm: config.customWidthMm || 40,
          heightMm: config.customHeightMm || 30,
          widthPx: Math.round((config.customWidthMm || 40) * 4.5),
          heightPx: Math.round((config.customHeightMm || 30) * 4.5),
        };
    }
  }, [config.template, config.customWidthMm, config.customHeightMm]);

  const previewPriceClass = useMemo(() => {
    const isCompact = dimensions.heightMm <= 22 || dimensions.widthMm <= 34;
    if (isCompact) {
      if (savedPrinter.labelFontSize === 'small') return 'text-[13px]';
      if (savedPrinter.labelFontSize === 'large') return 'text-[15px]';
      return 'text-[14px]';
    }
    if (savedPrinter.labelFontSize === 'small') return 'text-[18px]';
    if (savedPrinter.labelFontSize === 'large') return 'text-[20px]';
    return 'text-[19px]';
  }, [dimensions.heightMm, dimensions.widthMm, savedPrinter.labelFontSize]);

  const effectiveSettings = useMemo(() => {
    return {
      ...settings,
      printerSettings: {
        ...savedPrinter,
        ...layoutOverrides,
      },
    };
  }, [settings, savedPrinter, layoutOverrides]);

  const handleCancelPreview = useCallback(() => {
    if (previewAbortRef.current) {
      previewAbortRef.current.abort();
      previewAbortRef.current = null;
    }
    setIsGeneratingPreview(false);
    setPreviewProgress(null);
    feedback.dismiss('barcode-preview-job');
  }, [feedback]);

  const handlePreviewSheet = useCallback(async () => {
    setJobError(null);
    setLastFailedAction(null);

    if (queuedPrintItems.length === 0) {
      const msg = bi('Please select at least one item to preview labels.', 'প্রিভিউ দেখতে কমপক্ষে একটি পণ্য নির্বাচন করুন।');
      setJobError(msg);
      setLastFailedAction('preview');
      feedback.showWarning(bi('No products selected', 'কোনো পণ্য নির্বাচিত নয়'), msg);
      return;
    }

    if (previewAbortRef.current) {
      previewAbortRef.current.abort();
    }
    const controller = new AbortController();
    previewAbortRef.current = controller;

    setIsGeneratingPreview(true);
    setPreviewProgress({ done: 0, total: totalLabelsQueued });
    setPreviewModalOpen(true);
    feedback.showLoading(
      bi('Generating barcodes...', 'বারকোড তৈরি হচ্ছে...'),
      bi(`Preparing ${totalLabelsQueued} label(s) for sheet preview`, `প্রিভিউয়ের জন্য ${formatNum(totalLabelsQueued)}টি লেবেল প্রস্তুত হচ্ছে`),
      'barcode-preview-job'
    );

    try {
      const payload = await previewProductLabelAsync(queuedPrintItems, config, effectiveSettings, {
        signal: controller.signal,
        onProgress: (done, total) => {
          if (!controller.signal.aborted) {
            setPreviewProgress({ done, total });
          }
        },
      });
      if (!controller.signal.aborted) {
        setPreviewPayload(payload);
        feedback.showSuccess(
          bi('Label sheet preview ready', 'লেবেল শীট প্রিভিউ প্রস্তুত'),
          bi(`Prepared ${totalLabelsQueued} label(s) cleanly.`, `${formatNum(totalLabelsQueued)}টি লেবেল সফলভাবে প্রস্তুত হয়েছে।`),
          'barcode-preview-job'
        );
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return;
      }
      const msg = err?.message || bi('Failed to generate label preview.', 'লেবেল প্রিভিউ তৈরি ব্যর্থ হয়েছে।');
      setJobError(msg);
      setLastFailedAction('preview');
      feedback.showError(bi('Label preview failed', 'লেবেল প্রিভিউ ব্যর্থ'), msg, {
        id: 'barcode-preview-job',
        onRetry: () => {
          void handlePreviewSheet();
        },
      });
    } finally {
      if (previewAbortRef.current === controller) {
        previewAbortRef.current = null;
      }
      setIsGeneratingPreview(false);
      setPreviewProgress(null);
    }
  }, [queuedPrintItems, totalLabelsQueued, config, effectiveSettings, feedback, bi, formatNum]);

  const handlePrint = useCallback(() => {
    if (isPrinting) return;
    setJobError(null);
    setLastFailedAction(null);

    if (queuedPrintItems.length === 0) {
      const msg = bi('Please select at least one item to print labels.', 'লেবেল প্রিন্ট করতে কমপক্ষে একটি পণ্য নির্বাচন করুন।');
      setJobError(msg);
      setLastFailedAction('print');
      feedback.showWarning(bi('No products selected', 'কোনো পণ্য নির্বাচিত নয়'), msg);
      return;
    }

    setIsPrinting(true);
    feedback.showLoading(
      bi('Preparing print...', 'প্রিন্ট প্রস্তুত হচ্ছে...'),
      bi(`Generating ${totalLabelsQueued} barcode label(s)`, `${formatNum(totalLabelsQueued)}টি বারকোড লেবেল তৈরি হচ্ছে`),
      'barcode-print-job'
    );
    try {
      const res = printProductLabel(queuedPrintItems, config, effectiveSettings);
      if (res.opened) {
        feedback.showInfo(
          bi('Print dialog opened', 'প্রিন্ট ডায়ালগ খোলা হয়েছে'),
          bi(`Prepared ${totalLabelsQueued} label(s). Confirm printing in your browser dialog.`, `${formatNum(totalLabelsQueued)}টি লেবেল প্রস্তুত। ব্রাউজার ডায়ালগে প্রিন্ট নিশ্চিত করুন।`),
          'barcode-print-job'
        );
      } else if (res.cancelled) {
        feedback.dismiss('barcode-print-job');
      } else {
        const errMsg = res.error || bi('Unable to open browser print dialog.', 'ব্রাউজার প্রিন্ট ডায়ালগ খোলা যায়নি।');
        setJobError(errMsg);
        setLastFailedAction('print');
        feedback.showError(bi('Print preparation failed', 'প্রিন্ট প্রস্তুতি ব্যর্থ'), errMsg, {
          id: 'barcode-print-job',
          onRetry: () => handlePrint(),
        });
      }
    } catch (err: any) {
      const errMsg = err?.message || bi('Unexpected error while preparing print job.', 'প্রিন্ট প্রস্তুত করার সময় অপ্রত্যাশিত ত্রুটি হয়েছে।');
      setJobError(errMsg);
      setLastFailedAction('print');
      feedback.showError(bi('Print preparation failed', 'প্রিন্ট প্রস্তুতি ব্যর্থ'), errMsg, {
        id: 'barcode-print-job',
        onRetry: () => handlePrint(),
      });
    } finally {
      setIsPrinting(false);
    }
  }, [isPrinting, queuedPrintItems, totalLabelsQueued, config, effectiveSettings, feedback, bi, formatNum]);

  const previewItem = useMemo(
    () => filteredItems.find(i => selectedIds[i.id]) || filteredItems[0],
    [filteredItems, selectedIds]
  );

  const handleTestPrint = useCallback(() => {
    if (isPrinting) return;
    setJobError(null);
    setLastFailedAction(null);

    const target =
      queuedPrintItems[0] ||
      (previewItem
        ? {
            productId: previewItem.productId,
            variantId: previewItem.variantId,
            productName: previewItem.productName,
            variantDetails: previewItem.variantDetails,
            sku: previewItem.sku,
            barcode: previewItem.barcode || previewItem.sku,
            price: previewItem.price,
            copies: 1,
          }
        : null);

    if (!target) {
      const msg = bi('Select at least one product to run a 1-label test print.', '১টি টেস্ট লেবেল প্রিন্ট করতে কমপক্ষে একটি পণ্য নির্বাচন করুন।');
      setJobError(msg);
      setLastFailedAction('print');
      feedback.showWarning(bi('No products selected', 'কোনো পণ্য নির্বাচিত নয়'), msg);
      return;
    }

    setIsPrinting(true);
    feedback.showLoading(bi('Preparing test label...', 'টেস্ট লেবেল প্রস্তুত হচ্ছে...'), target.productName, 'barcode-test-print');
    try {
      const res = printProductLabel([{ ...target, copies: 1 }], config, effectiveSettings);
      if (res.opened) {
        feedback.showInfo(
          bi('Print dialog opened', 'প্রিন্ট ডায়ালগ খোলা হয়েছে'),
          bi(`1 test label prepared for ${target.productName}.`, `${target.productName}-এর জন্য ১টি টেস্ট লেবেল প্রস্তুত হয়েছে।`),
          'barcode-test-print'
        );
      } else if (res.cancelled) {
        feedback.dismiss('barcode-test-print');
      } else {
        const errMsg = res.error || bi('Unable to open browser print dialog.', 'ব্রাউজার প্রিন্ট ডায়ালগ খোলা যায়নি।');
        setJobError(errMsg);
        setLastFailedAction('print');
        feedback.showError(bi('Test print failed', 'টেস্ট প্রিন্ট ব্যর্থ'), errMsg, {
          id: 'barcode-test-print',
          onRetry: () => handleTestPrint(),
        });
      }
    } catch (err: any) {
      const errMsg = err?.message || bi('Unexpected error while preparing test print.', 'টেস্ট প্রিন্ট প্রস্তুত করার সময় অপ্রত্যাশিত ত্রুটি হয়েছে।');
      setJobError(errMsg);
      setLastFailedAction('print');
      feedback.showError(bi('Test print failed', 'টেস্ট প্রিন্ট ব্যর্থ'), errMsg, {
        id: 'barcode-test-print',
        onRetry: () => handleTestPrint(),
      });
    } finally {
      setIsPrinting(false);
    }
  }, [isPrinting, queuedPrintItems, previewItem, config, effectiveSettings, feedback, bi]);

  const previewQrPayload = useMemo(() => {
    if (!previewItem) return '';
    const code = previewItem.barcode || previewItem.sku;
    return config.qrContentMode === 'barcode'
      ? code
      : buildProductQrPayload(previewItem.productId, previewItem.variantId, code);
  }, [previewItem, config.qrContentMode]);

  return (
    <>
      <div className="space-y-6">
        {/* Screen Header */}
        <div className="bg-white rounded-2xl p-5 sm:p-6 border border-slate-200 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-3">
              <Module2DIcon moduleId="barcodes" size="header" />
              <div>
                <h1 className="text-xl font-bold text-slate-900">{bi('Barcode & QR Label Studio', 'বারকোড ও QR লেবেল স্টুডিও')}</h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  {bi(
                    'Print Code 128, EAN-13, QR, or combined Barcode + QR labels on thermal rolls or A4 sheets via your browser print dialog.',
                    'থার্মাল রোল বা A4 শীটে কোড ১২৮, EAN-13, QR অথবা সম্মিলিত বারকোড + QR লেবেল প্রিন্ট করুন।'
                  )}
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="text-left sm:text-right mr-1">
              <span className="text-xs text-slate-500 block">{bi('Total Labels Queued', 'মোট কিউকৃত লেবেল')}</span>
              <span className="text-lg font-bold text-emerald-700 font-mono-num">
                {formatNum(totalLabelsQueued)} {bi('pcs', 'পিস')}
              </span>
            </div>

            {isGeneratingPreview ? (
              <button
                type="button"
                onClick={handleCancelPreview}
                title={bi('Cancel preview generation', 'প্রিভিউ তৈরি বাতিল করুন')}
                aria-label={bi('Cancel preview generation', 'প্রিভিউ তৈরি বাতিল করুন')}
                className="flex items-center gap-2 px-4 py-2.5 bg-rose-50 hover:bg-rose-100 active:scale-95 border border-rose-200 text-rose-700 text-xs font-bold rounded-xl transition-all cursor-pointer"
              >
                <X className="w-4 h-4" />
                <span>{bi('Cancel Preview', 'প্রিভিউ বাতিল')}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handlePreviewSheet}
                disabled={totalLabelsQueued === 0}
                title={bi('Preview selected barcode labels before printing', 'প্রিন্ট করার আগে নির্বাচিত লেবেল প্রিভিউ দেখুন')}
                aria-label={bi('Preview label sheet', 'লেবেল শীট প্রিভিউ')}
                className="flex items-center gap-2 px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 active:scale-95 border border-slate-300 disabled:opacity-50 text-slate-800 text-xs font-bold rounded-xl transition-all cursor-pointer"
              >
                <Eye className="w-4 h-4" />
                <span>{bi('Preview Sheet', 'শীট প্রিভিউ')}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleTestPrint}
              disabled={!previewItem || isPrinting}
              title={bi('Open browser print dialog for 1 test label to verify thermal or A4 alignment', 'থার্মাল বা A4 অ্যালাইনমেন্ট যাচাই করতে ১টি টেস্ট লেবেল প্রিন্ট করুন')}
              aria-label={bi('Test print 1 label', '১টি টেস্ট লেবেল প্রিন্ট')}
              className="flex items-center gap-1.5 px-3.5 py-2.5 bg-white hover:bg-slate-50 active:scale-95 border border-purple-300 disabled:opacity-50 text-purple-700 text-xs font-bold rounded-xl transition-all cursor-pointer"
            >
              {isPrinting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Printer className="w-3.5 h-3.5" />}
              <span>{bi('Test Print (1)', 'টেস্ট প্রিন্ট (১)')}</span>
            </button>

            <button
              type="button"
              onClick={handlePrint}
              disabled={totalLabelsQueued === 0 || isPrinting}
              title={bi('Open browser print dialog for all selected barcode labels', 'নির্বাচিত সব বারকোড লেবেল প্রিন্ট করুন')}
              aria-label={bi('Print selected barcode labels', 'নির্বাচিত বারকোড লেবেল প্রিন্ট করুন')}
              className="flex items-center gap-2 px-5 py-2.5 bg-purple-600 hover:bg-purple-700 active:scale-95 disabled:opacity-50 text-white text-xs font-bold rounded-xl shadow-xs transition-all cursor-pointer"
            >
              {isPrinting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Printer className="w-4 h-4" />
              )}
              <span>{isPrinting ? bi('Opening Print...', 'প্রিন্ট খোলা হচ্ছে...') : bi('Print Labels Now', 'এখনই লেবেল প্রিন্ট করুন')}</span>
            </button>

            <button
              type="button"
              onClick={() => setBluetoothModalOpen(true)}
              disabled={totalLabelsQueued === 0}
              title={bi('Print queued barcode labels via Mobile Bluetooth Printer (TSPL / CPCL / ESC/POS)', 'ব্লুটুথ প্রিন্টারের মাধ্যমে নির্বাচিত বারকোড লেবেল প্রিন্ট করুন')}
              aria-label={bi('Bluetooth print selected labels', 'ব্লুটুথে লেবেল প্রিন্ট')}
              className="flex items-center gap-2 px-4 py-2.5 bg-[#101B3F] hover:bg-[#1A2A5E] active:scale-95 disabled:opacity-50 text-white text-xs font-bold rounded-xl shadow-xs transition-all cursor-pointer"
            >
              <Bluetooth className="w-4 h-4 text-[#5EEAD4]" />
              <span>{bi('Bluetooth Print', 'ব্লুটুথ প্রিন্ট')}</span>
            </button>
          </div>
        </div>

        {jobError && (
          <div className="bg-rose-50 border border-rose-200 text-rose-800 px-4 py-3 rounded-xl text-xs flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{jobError}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {lastFailedAction && (
                <button
                  type="button"
                  onClick={lastFailedAction === 'preview' ? handlePreviewSheet : handlePrint}
                  className="flex items-center gap-1 px-2.5 py-1 bg-rose-600 hover:bg-rose-700 active:scale-95 text-white rounded-lg font-bold cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{bi('Retry', 'পুনরায় চেষ্টা')}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setJobError(null);
                  setLastFailedAction(null);
                }}
                className="font-bold text-rose-600 hover:text-rose-800 px-2 py-1 cursor-pointer"
              >
                {bi('Dismiss', 'বন্ধ করুন')}
              </button>
            </div>
          </div>
        )}

        {/* Main Studio Grid */}
        <div className="grid grid-cols-1 min-[1200px]:grid-cols-12 gap-6">
          {/* Left: Template & Appearance Configuration */}
          <div className="min-[1200px]:col-span-4 min-w-0 space-y-6">
            <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-xs space-y-5">
              <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2 pb-3 border-b">
                <Sliders className="w-4 h-4 text-purple-600" />
                <span>{bi('Label Format & Paper Size', 'লেবেল ফরম্যাট ও কাগজের মাপ')}</span>
              </h2>

              {/* Template Selector */}
              <div className="space-y-2">
                <label className="text-xs font-semibold text-slate-700">{bi('Label Dimensions', 'লেবেলের মাপ')}</label>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { id: '30x20', label: bi('30 × 20 mm', '৩০ × ২০ মি.মি.'), desc: bi('Compact collar tag', 'ছোট কলার ট্যাগ') },
                    { id: '40x30', label: bi('40 × 30 mm', '৪০ × ৩০ মি.মি.'), desc: bi('Standard apparel', 'স্ট্যান্ডার্ড পোশাক') },
                    { id: '50x25', label: bi('50 × 25 mm', '৫০ × ২৫ মি.মি.'), desc: bi('Wide slim sticker', 'প্রশস্ত পাতলা স্টিকার') },
                    { id: '50x30', label: bi('50 × 30 mm', '৫০ × ৩০ মি.মি.'), desc: bi('Branded price tag', 'ব্র্যান্ডেড মূল্য ট্যাগ') },
                    { id: 'a4_sheet', label: bi('A4 Label Sheet', 'A4 লেবেল শীট'), desc: bi('Multi-column sheet', 'একাধিক কলামের শীট') },
                    { id: 'custom', label: bi('Custom Size', 'কাস্টম মাপ'), desc: bi('Enter exact mm', 'সঠিক মি.মি. লিখুন') },
                  ].map(t => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setConfig(prev => ({ ...prev, template: t.id as LabelTemplateId }))}
                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                        config.template === t.id
                          ? 'border-purple-600 bg-purple-50 text-purple-900 ring-2 ring-purple-600/20'
                          : 'border-slate-200 hover:bg-slate-50 text-slate-700'
                      }`}
                    >
                      <div className="font-bold text-xs">{t.label}</div>
                      <div className="text-[10px] text-slate-500 mt-0.5">{t.desc}</div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Barcode & QR Standard Selector */}
              <div className="space-y-2.5 pt-2 border-t">
                <label className="text-xs font-semibold text-slate-700">{bi('Code Format', 'কোড ফরম্যাট')}</label>
                <div className="grid grid-cols-3 gap-2">
                  {(['CODE128', 'EAN13', 'QR'] as LabelCodeFormat[]).map(fmt => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => setConfig(prev => ({ ...prev, barcodeFormat: fmt }))}
                      className={`py-2 px-2 rounded-lg border text-xs font-bold transition-colors cursor-pointer ${
                        config.barcodeFormat === fmt
                          ? 'bg-purple-600 text-white border-purple-600'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {fmt === 'CODE128' ? bi('Code 128', 'কোড ১২৮') : fmt === 'EAN13' ? 'EAN-13' : bi('QR Code', 'QR কোড')}
                    </button>
                  ))}
                </div>

                {config.barcodeFormat !== 'QR' && (
                  <label className="flex items-center justify-between p-2 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer text-xs text-slate-700">
                    <span className="font-medium">{bi('Include QR Code beside Barcode', 'বারকোডের পাশে QR কোড যুক্ত করুন')}</span>
                    <input
                      type="checkbox"
                      checked={Boolean(config.showQrCode)}
                      onChange={e => setConfig(prev => ({ ...prev, showQrCode: e.target.checked }))}
                      className="w-4 h-4 rounded text-purple-600 focus:ring-purple-500"
                    />
                  </label>
                )}

                {(config.barcodeFormat === 'QR' || config.showQrCode) && (
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-600">{bi('QR Code Payload', 'QR কোড ডেটা')}</label>
                    <select
                      value={config.qrContentMode || 'product_ref'}
                      onChange={e =>
                        setConfig(prev => ({
                          ...prev,
                          qrContentMode: e.target.value as 'product_ref' | 'barcode',
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg"
                    >
                      <option value="product_ref">{bi('PROTIVA Product/Variant Reference (Recommended)', 'PROTIVA পণ্য/ভ্যারিয়েন্ট রেফারেন্স (প্রস্তাবিত)')}</option>
                      <option value="barcode">{bi('Barcode Value Only', 'শুধুমাত্র বারকোড মান')}</option>
                    </select>
                  </div>
                )}
              </div>

              {/* Custom Dimensions or A4 Grid Settings */}
              {(config.template === 'custom' || config.template === 'a4_sheet') && (
                <div className="grid grid-cols-2 gap-3 p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <div>
                    <label className="text-[11px] font-semibold text-slate-600">{bi('Label Width (mm)', 'লেবেল প্রস্থ (মি.মি.)')}</label>
                    <input
                      type="number"
                      min="20"
                      max="120"
                      value={config.customWidthMm || (config.template === 'a4_sheet' ? 62 : 40)}
                      onChange={e =>
                        setConfig(prev => ({ ...prev, customWidthMm: Number(e.target.value) || 40 }))
                      }
                      className="w-full mt-1 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg font-mono-num"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-slate-600">{bi('Label Height (mm)', 'লেবেল উচ্চতা (মি.মি.)')}</label>
                    <input
                      type="number"
                      min="15"
                      max="120"
                      value={config.customHeightMm || (config.template === 'a4_sheet' ? 34 : 30)}
                      onChange={e =>
                        setConfig(prev => ({ ...prev, customHeightMm: Number(e.target.value) || 30 }))
                      }
                      className="w-full mt-1 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg font-mono-num"
                    />
                  </div>

                  {config.template === 'a4_sheet' && (
                    <>
                      <div>
                        <label className="text-[11px] font-semibold text-slate-600">{bi('Labels / Row', 'প্রতি সারিতে লেবেল')}</label>
                        <input
                          type="number"
                          min="1"
                          max="6"
                          value={layoutOverrides.labelsPerRow || 3}
                          onChange={e =>
                            setLayoutOverrides(prev => ({
                              ...prev,
                              labelsPerRow: Math.max(1, Math.min(6, Number(e.target.value) || 3)),
                            }))
                          }
                          className="w-full mt-1 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg font-mono-num"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-semibold text-slate-600">{bi('Gap X / Y (mm)', 'ফাঁকা X / Y (মি.মি.)')}</label>
                        <div className="flex gap-1 mt-1">
                          <input
                            type="number"
                            min="0"
                            max="15"
                            value={layoutOverrides.labelGapXMm ?? 3}
                            onChange={e =>
                              setLayoutOverrides(prev => ({
                                ...prev,
                                labelGapXMm: Number(e.target.value) || 0,
                              }))
                            }
                            className="w-1/2 px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-lg font-mono-num"
                            title={bi('Horizontal gap (mm)', 'অনুভূমিক ফাঁকা (মি.মি.)')}
                          />
                          <input
                            type="number"
                            min="0"
                            max="15"
                            value={layoutOverrides.labelGapYMm ?? 3}
                            onChange={e =>
                              setLayoutOverrides(prev => ({
                                ...prev,
                                labelGapYMm: Number(e.target.value) || 0,
                              }))
                            }
                            className="w-1/2 px-2 py-1.5 text-xs bg-white border border-slate-300 rounded-lg font-mono-num"
                            title={bi('Vertical gap (mm)', 'উল্লম্ব ফাঁকা (মি.মি.)')}
                          />
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Content Toggles */}
              <div className="space-y-3 pt-3 border-t">
                <label className="text-xs font-semibold text-slate-700">{bi('Display Fields on Label', 'লেবেলে প্রদর্শিত তথ্য')}</label>

                <div className="space-y-1.5">
                  {[
                    { key: 'showShopName', label: bi('Shop Name / Brand Header', 'দোকানের নাম / ব্র্যান্ড শিরোনাম') },
                    { key: 'showShopLogo', label: bi('Shop Logo (if uploaded)', 'দোকানের লোগো (আপলোড থাকলে)') },
                    { key: 'showProductName', label: bi('Product Name', 'পণ্যের নাম') },
                    { key: 'showVariantDetails', label: bi('Size & Color Badge', 'সাইজ ও রঙ ব্যাজ') },
                    { key: 'showPrice', label: bi('Retail Price', 'খুচরা মূল্য') },
                    { key: 'showSku', label: bi('SKU Code', 'SKU কোড') },
                    { key: 'showBarcodeNumber', label: bi('Human-Readable Number', 'পাঠযোগ্য বারকোড নম্বর') },
                  ].map(opt => (
                    <label
                      key={opt.key}
                      className="flex items-center justify-between p-2 rounded-lg hover:bg-slate-50 cursor-pointer text-xs text-slate-700"
                    >
                      <span>{opt.label}</span>
                      <input
                        type="checkbox"
                        checked={Boolean((config as any)[opt.key])}
                        onChange={e =>
                          setConfig(prev => ({ ...prev, [opt.key]: e.target.checked }))
                        }
                        className="w-4 h-4 rounded text-purple-600 focus:ring-purple-500"
                      />
                    </label>
                  ))}
                </div>
              </div>

              {/* Footer Policy text */}
              <div className="pt-3 border-t space-y-1.5">
                <label className="text-xs font-semibold text-slate-700">{bi('Footer Tagline / Return Policy', 'ফুটার ট্যাগলাইন / রিটার্ন নীতি')}</label>
                <input
                  type="text"
                  value={config.customFooterText || ''}
                  onChange={e =>
                    setConfig(prev => ({ ...prev, customFooterText: e.target.value }))
                  }
                  placeholder={bi('e.g. No exchange without tag', 'যেমন: ট্যাগ ছাড়া এক্সচেঞ্জ নয়')}
                  className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:ring-1 focus:ring-purple-500"
                />
              </div>
            </div>

            {/* Live Preview Box (renders only the single active preview item) */}
            <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Eye className="w-3.5 h-3.5 text-purple-600" />
                  <span>{bi('Single Label Preview', 'একক লেবেল প্রিভিউ')}</span>
                </h3>
                <span className="text-[10px] font-mono text-slate-500">{config.barcodeFormat}</span>
              </div>

              <div className="p-4 bg-slate-100 rounded-xl flex items-center justify-center border border-slate-200 overflow-hidden">
                {previewItem ? (
                  <div
                    style={{
                      width: `${dimensions.widthPx}px`,
                      minHeight: `${dimensions.heightPx}px`,
                    }}
                    className="print-paper-white max-w-full bg-white border-2 border-dashed border-slate-400 p-2 rounded-sm flex flex-col justify-between items-center text-center shadow-md select-none transition-all overflow-hidden"
                  >
                    {config.showShopName && (
                      <div className="flex items-center justify-center gap-1 text-[10px] font-black uppercase tracking-wider text-slate-900 leading-tight max-w-full truncate">
                        {config.showShopLogo && shopLogo && (
                          <img src={shopLogo} alt="" loading="lazy" decoding="async" className="h-3 max-w-[20px] object-contain" />
                        )}
                        <span className="truncate">{getBusinessDisplayName(settings)}</span>
                      </div>
                    )}

                    {config.showProductName && (
                      <div className="text-[11px] font-bold text-slate-800 line-clamp-1 mt-0.5 max-w-full">
                        {previewItem.productName}
                      </div>
                    )}

                    {config.showVariantDetails && previewItem.variantDetails && (
                      <div className="inline-block mt-0.5 px-1.5 py-0.5 bg-slate-100 border border-slate-300 rounded text-[9px] font-bold font-mono text-slate-700 max-w-full truncate">
                        {previewItem.variantDetails}
                      </div>
                    )}

                    {/* Vector Barcode / QR */}
                    <div className="my-1 w-full flex items-center justify-center gap-1.5 overflow-hidden">
                      {config.barcodeFormat === 'QR' ? (
                        <BarcodeSvg
                          value={previewItem.barcode || previewItem.sku}
                          qrValue={previewQrPayload}
                          width={dimensions.widthPx - 24}
                          height={dimensions.heightPx > 110 ? 44 : 32}
                          showText={config.showBarcodeNumber}
                          format="QR"
                        />
                      ) : config.showQrCode ? (
                        <>
                          <div className="flex-1 min-w-0 flex justify-center overflow-hidden">
                            <BarcodeSvg
                              value={previewItem.barcode || previewItem.sku}
                              width={Math.max(96, dimensions.widthPx - 68)}
                              height={dimensions.heightPx > 110 ? 32 : 22}
                              showText={config.showBarcodeNumber}
                              format={config.barcodeFormat}
                            />
                          </div>
                          <QrCodeSvg
                            value={previewQrPayload}
                            size={dimensions.heightPx > 110 ? 40 : 30}
                            className="shrink-0"
                          />
                        </>
                      ) : (
                        <BarcodeSvg
                          value={previewItem.barcode || previewItem.sku}
                          width={dimensions.widthPx - 24}
                          height={dimensions.heightPx > 110 ? 34 : 24}
                          showText={config.showBarcodeNumber}
                          format={config.barcodeFormat}
                        />
                      )}
                    </div>

                    <div className="w-full flex items-end justify-between font-mono px-1 gap-1.5 shrink-0 pt-0.5">
                      {config.showSku ? (
                        <span className="text-slate-500 text-[9px] truncate min-w-0 flex-1 text-left leading-tight">
                          {previewItem.sku}
                        </span>
                      ) : (
                        <span />
                      )}
                      {config.showPrice && (
                        <span
                          className={`${previewPriceClass} font-black text-black leading-[0.95] tracking-[-0.02em] shrink-0 text-right whitespace-nowrap`}
                        >
                          {formatMoney(previewItem.price)}
                        </span>
                      )}
                    </div>

                    {config.customFooterText && (
                      <div className="text-[7px] text-slate-400 tracking-tighter mt-0.5 leading-none truncate max-w-full">
                        {config.customFooterText}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="text-xs text-slate-400 py-6">{bi('No item selected for preview', 'প্রিভিউয়ের জন্য কোনো আইটেম নির্বাচিত নয়')}</div>
                )}
              </div>

              <p className="text-[11px] text-slate-500 text-center">
                {bi('Target Print Size', 'প্রিন্ট মাপ')}: {formatNum(dimensions.widthMm)}{bi('mm', 'মি.মি.')} × {formatNum(dimensions.heightMm)}{bi('mm', 'মি.মি.')}
              </p>
            </div>
          </div>

          {/* Right: Product & Variant Queue Selection */}
          <div className="min-[1200px]:col-span-8 min-w-0 space-y-4">
            <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-xs space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                    <Layers className="w-4 h-4 text-purple-600" />
                    <span>{bi('Select Items & Print Quantities', 'আইটেম নির্বাচন ও প্রিন্ট সংখ্যা')}</span>
                    {isLoadingPage && (
                      <Loader2 className="w-3.5 h-3.5 text-purple-600 animate-spin" />
                    )}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {bi(
                      'Check items to print and set label count for each clothing size & color.',
                      'প্রিন্ট করতে আইটেম নির্বাচন করুন এবং প্রতিটি সাইজ ও রঙের লেবেল সংখ্যা নির্ধারণ করুন।'
                    )}
                  </p>
                </div>

                {/* Bulk Quick Actions */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleSelectAll(true)}
                    title={bi('Select all visible items for printing', 'দৃশ্যমান সব আইটেম প্রিন্টের জন্য নির্বাচন করুন')}
                    aria-label={bi('Select all visible items', 'সব দৃশ্যমান আইটেম নির্বাচন')}
                    className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 active:scale-95 rounded-lg flex items-center gap-1.5 transition-all cursor-pointer"
                  >
                    <CheckSquare className="w-3.5 h-3.5 text-purple-600" />
                    <span>{bi('Select All', 'সব নির্বাচন')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectAll(false)}
                    title={bi('Clear all selected items', 'সব নির্বাচন বাতিল করুন')}
                    aria-label={bi('Clear selection', 'নির্বাচন বাতিল')}
                    className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 active:scale-95 rounded-lg flex items-center gap-1.5 transition-all cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5 text-slate-400" />
                    <span>{bi('Clear', 'মুছুন')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleMatchStock}
                    className="px-2.5 py-1.5 text-xs font-bold text-purple-700 bg-purple-50 hover:bg-purple-100 active:scale-95 border border-purple-200 rounded-lg flex items-center gap-1.5 transition-all cursor-pointer"
                    title={bi("Set label quantity equal to each variant's current stock", 'প্রতিটি ভ্যারিয়েন্টের বর্তমান স্টকের সমান লেবেল সংখ্যা সেট করুন')}
                    aria-label={bi('Match label quantities to stock', 'স্টকের সাথে লেবেল সংখ্যা মিলান')}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{bi('Match Stock Qty', 'স্টক অনুযায়ী কপি')}</span>
                  </button>
                  {useServerPagination && (
                    <button
                      type="button"
                      onClick={() =>
                        void loadServerPage(currentPage, debouncedSearchQuery, selectedCategory, true)
                      }
                      disabled={isLoadingPage}
                      title={bi('Refresh product list', 'পণ্য তালিকা রিফ্রেশ করুন')}
                      aria-label={bi('Refresh product list', 'পণ্য তালিকা রিফ্রেশ করুন')}
                      className="p-1.5 text-slate-600 hover:text-purple-700 bg-slate-100 hover:bg-purple-50 active:scale-95 rounded-lg transition-all disabled:opacity-50 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isLoadingPage ? 'animate-spin' : ''}`} />
                    </button>
                  )}
                </div>
              </div>

              {/* Filter toolbar */}
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 pt-3 border-t">
                <div className="sm:col-span-8 relative">
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={e => setSearchQuery(e.target.value)}
                    placeholder={bi('Search by product name, SKU, or barcode...', 'পণ্যের নাম, SKU বা বারকোড দিয়ে খুঁজুন...')}
                    aria-label={bi('Search products for barcode labels', 'বারকোড লেবেলের জন্য পণ্য খুঁজুন')}
                    className="w-full pl-9 pr-8 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-purple-500/20"
                  />
                  <Tag className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setDebouncedSearchQuery('');
                        setCurrentPage(1);
                      }}
                      title={bi('Clear search', 'অনুসন্ধান মুছুন')}
                      aria-label={bi('Clear search', 'অনুসন্ধান মুছুন')}
                      className="absolute right-2.5 top-2 text-slate-400 hover:text-slate-700 p-0.5 rounded cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                <div className="sm:col-span-4">
                  <select
                    value={selectedCategory}
                    onChange={e => {
                      setSelectedCategory(e.target.value);
                      setCurrentPage(1);
                    }}
                    aria-label={bi('Filter by product category', 'ক্যাটাগরি অনুযায়ী ফিল্টার')}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:bg-white"
                  >
                    {categories.map(c => (
                      <option key={c} value={c}>
                        {c === 'all' ? bi('All Categories', 'সব ক্যাটাগরি') : c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {pageFetchError && (
                <div className="bg-amber-50 border border-amber-200 text-amber-900 px-3 py-2 rounded-xl text-xs flex items-center justify-between gap-2">
                  <span>{bi('Showing cached inventory', 'সংরক্ষিত মজুদ দেখানো হচ্ছে')} ({pageFetchError})</span>
                  <button
                    type="button"
                    onClick={() =>
                      void loadServerPage(currentPage, debouncedSearchQuery, selectedCategory, true)
                    }
                    className="px-2 py-1 bg-amber-600 text-white rounded-lg font-bold text-[11px] cursor-pointer"
                  >
                    {bi('Retry', 'পুনরায় চেষ্টা')}
                  </button>
                </div>
              )}

              {/* Virtualized Items Table */}
              <div
                ref={scrollContainerRef}
                onScroll={handleTableScroll}
                style={{ maxHeight: `${BARCODE_VIEWPORT_HEIGHT_PX}px` }}
                className="overflow-x-auto overflow-y-auto border border-slate-200 rounded-xl"
              >
                <table className="w-full min-w-[600px] text-left border-collapse text-xs">
                  <thead className="bg-slate-50 sticky top-0 z-10 border-b border-slate-200 text-slate-600 font-semibold">
                    <tr>
                      <th className="py-2.5 px-3 w-10 text-center">{bi('Print', 'প্রিন্ট')}</th>
                      <th className="py-2.5 px-3">{bi('Product & Variant', 'পণ্য ও ভ্যারিয়েন্ট')}</th>
                      <th className="py-2.5 px-3">{bi('SKU / Barcode', 'SKU / বারকোড')}</th>
                      <th className="py-2.5 px-3">{bi('Price', 'মূল্য')}</th>
                      <th className="py-2.5 px-3">{bi('Stock', 'স্টক')}</th>
                      <th className="py-2.5 px-3 w-32 text-center">{bi('Print Copies', 'প্রিন্ট কপি')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {virtualWindow.topSpacerPx > 0 && (
                      <tr aria-hidden="true">
                        <td colSpan={6} style={{ height: `${virtualWindow.topSpacerPx}px`, padding: 0 }} />
                      </tr>
                    )}

                    {visibleItems.map(item => (
                      <LabelQueueRow
                        key={item.id}
                        item={item}
                        isChecked={Boolean(selectedIds[item.id])}
                        copies={itemCopies[item.id] || 1}
                        onToggle={handleToggleItem}
                        onChangeCopies={handleChangeCopies}
                      />
                    ))}

                    {virtualWindow.bottomSpacerPx > 0 && (
                      <tr aria-hidden="true">
                        <td colSpan={6} style={{ height: `${virtualWindow.bottomSpacerPx}px`, padding: 0 }} />
                      </tr>
                    )}
                  </tbody>
                </table>

                {filteredItems.length === 0 && !isLoadingPage && (
                  <div className="p-8 text-center text-slate-400 text-xs">
                    {bi('No products or variants found matching your search.', 'আপনার অনুসন্ধানের সাথে মিল রয়েছে এমন কোনো পণ্য বা ভ্যারিয়েন্ট পাওয়া যায়নি।')}
                  </div>
                )}

                {filteredItems.length === 0 && isLoadingPage && (
                  <div className="p-8 text-center text-slate-500 text-xs flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin text-purple-600" />
                    <span>{bi('Loading products...', 'পণ্য লোড হচ্ছে...')}</span>
                  </div>
                )}
              </div>

              {/* Subtle Server-Side Pagination Bar (only rendered when multi-page catalog exists) */}
              {useServerPagination && serverProducts !== null && serverTotalPages > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-600">
                  <span>
                    {bi('Page', 'পৃষ্ঠা')} <strong>{formatNum(currentPage)}</strong> {bi('of', 'এর')} <strong>{formatNum(serverTotalPages)}</strong> ·{' '}
                    {formatNum(serverTotalProducts)} {bi('products', 'টি পণ্য')}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={currentPage <= 1 || isLoadingPage}
                      onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                      title={bi('Previous product page', 'আগের পণ্যের পৃষ্ঠা')}
                      aria-label={bi('Previous product page', 'আগের পণ্যের পৃষ্ঠা')}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 flex items-center gap-1 font-semibold cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>{bi('Prev', 'পূর্ববর্তী')}</span>
                    </button>
                    <button
                      type="button"
                      disabled={currentPage >= serverTotalPages || isLoadingPage}
                      onClick={() => setCurrentPage(p => Math.min(serverTotalPages, p + 1))}
                      title={bi('Next product page', 'পরের পণ্যের পৃষ্ঠা')}
                      aria-label={bi('Next product page', 'পরের পণ্যের পৃষ্ঠা')}
                      className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 flex items-center gap-1 font-semibold cursor-pointer"
                    >
                      <span>{bi('Next', 'পরবর্তী')}</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <PrintPreviewModal
        isOpen={previewModalOpen}
        title={previewPayload?.title || bi('Label Sheet Print Preview', 'লেবেল শীট প্রিন্ট প্রিভিউ')}
        html={previewPayload?.html || ''}
        paperInfo={previewPayload?.paperInfo}
        showScaleGuidance={previewPayload?.showScaleGuidance ?? true}
        isGenerating={isGeneratingPreview}
        generationProgress={previewProgress}
        generationError={lastFailedAction === 'preview' ? jobError : null}
        onCancelGeneration={handleCancelPreview}
        onRetryGeneration={handlePreviewSheet}
        onClose={() => {
          handleCancelPreview();
          setPreviewModalOpen(false);
        }}
      />

      {bluetoothModalOpen && (
        <BluetoothLabelPrintModal
          isOpen={bluetoothModalOpen}
          items={queuedPrintItems.map(item => ({
            productId: item.productId,
            variantId: item.variantId,
            productName: item.productName,
            variantDetails: item.variantDetails,
            sku: item.sku,
            barcode: item.barcode,
            price: item.price,
            copies: item.copies,
          }))}
          initialConfig={config}
          onClose={() => setBluetoothModalOpen(false)}
        />
      )}
    </>
  );
};
