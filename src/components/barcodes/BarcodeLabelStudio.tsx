import React, { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { getBusinessDisplayName } from '../../config/appIdentity';
import { LabelCodeFormat, LabelConfig, LabelTemplateId, PrinterSettings, Product } from '../../types';
import { BarcodeSvg } from './BarcodeSvg';
import { QrCodeSvg } from './QrCodeSvg';
import { formatCurrency } from '../../utils/formatters';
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
} from 'lucide-react';

interface LabelQueueRowProps {
  item: StudioPrintItem;
  isChecked: boolean;
  copies: number;
  onToggle: (id: string, checked: boolean) => void;
  onChangeCopies: (id: string, nextCopies: number) => void;
}

const LabelQueueRow: React.FC<LabelQueueRowProps> = React.memo(
  ({ item, isChecked, copies, onToggle, onChangeCopies }) => {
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
            aria-label={`Select ${item.productName}${item.variantDetails ? ` (${item.variantDetails})` : ''}`}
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
                <span className="text-[10px] text-slate-400">Standard Product</span>
              )}
            </div>
          </div>
        </td>
        <td className="py-2 px-3 font-mono">
          <div className="font-semibold text-slate-800 truncate max-w-[150px]">{item.sku}</div>
          <div className="text-[10px] text-slate-400 truncate max-w-[150px]">{item.barcode}</div>
        </td>
        <td className="py-2 px-3 font-bold text-slate-900 font-mono-num whitespace-nowrap">
          {formatCurrency(item.price, 'en')}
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
            {item.stock} pcs
          </span>
        </td>
        <td className="py-2 px-3 text-center">
          <div className="inline-flex items-center border border-slate-300 rounded-lg overflow-hidden bg-white">
            <button
              type="button"
              onClick={() => onChangeCopies(item.id, Math.max(1, copies - 1))}
              title="Decrease label copies"
              aria-label={`Decrease copies for ${item.productName}`}
              className="px-2 py-1 hover:bg-slate-100 active:scale-95 text-slate-600 font-bold cursor-pointer"
            >
              -
            </button>
            <input
              type="number"
              min="1"
              max="500"
              aria-label={`Print copies for ${item.productName}`}
              value={copies}
              onChange={e => onChangeCopies(item.id, Math.max(1, parseInt(e.target.value, 10) || 1))}
              className="w-12 text-center text-xs font-bold border-x border-slate-300 py-1"
            />
            <button
              type="button"
              onClick={() => onChangeCopies(item.id, copies + 1)}
              title="Increase label copies"
              aria-label={`Increase copies for ${item.productName}`}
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

        // Merge with context product media / branch stock where available
        const enriched = res.products.map(sp => {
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

        setServerProducts(enriched);
        setServerTotalProducts(res.totalProducts);
        setServerTotalPages(res.totalPages);
        if (res.categories.length > 0) {
          setServerCategories(res.categories);
        }
      } catch (err: any) {
        if (fetchCounterRef.current !== reqId) return;
        const msg = err?.message || 'Failed to load products for Barcode Studio.';
        setPageFetchError(msg);
        setServerProducts(null); // graceful fallback to cached context products
        feedback.showError('Unable to sync latest product page', msg, {
          id: 'barcode-page-fetch-error',
          onRetry: () => loadServerPage(pageToLoad, searchVal, categoryVal, true),
        });
      } finally {
        if (fetchCounterRef.current === reqId) {
          setIsLoadingPage(false);
        }
      }
    },
    [useServerPagination, activeBusinessId, contextProductMap, feedback]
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

  // Source products: server-paginated page when online & ready, otherwise context products
  const sourceProducts = useMemo(() => {
    if (useServerPagination && serverProducts !== null) {
      return serverProducts;
    }
    return products;
  }, [useServerPagination, serverProducts, products]);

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
      feedback.showInfo('Item queued for label printing', targetProduct.name);
    }
  }, [pendingLabelSelection, setPendingLabelSelection, contextProductMap, feedback]);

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
        feedback.showWarning('No matching items', 'Adjust your search or category filter first.');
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
        feedback.showInfo('Labels added to print queue', `Selected ${filteredItems.length} visible item(s).`);
      } else {
        feedback.showInfo('Print selection cleared', 'No items are currently selected.');
      }
    },
    [filteredItems, feedback]
  );

  const handleMatchStock = useCallback(() => {
    if (filteredItems.length === 0) {
      feedback.showWarning('No items available', 'Load or filter products before matching stock quantities.');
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
    feedback.showSuccess('Quantities matched to stock', `Updated label counts for ${filteredItems.length} item(s).`);
  }, [filteredItems, feedback]);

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
      const msg = 'Please select at least one item to preview labels.';
      setJobError(msg);
      setLastFailedAction('preview');
      feedback.showWarning('No products selected', msg);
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
      'Generating barcodes...',
      `Preparing ${totalLabelsQueued} label(s) for sheet preview`,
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
          'Label sheet preview ready',
          `Prepared ${totalLabelsQueued} label(s) cleanly.`,
          'barcode-preview-job'
        );
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return;
      }
      const msg = err?.message || 'Failed to generate label preview.';
      setJobError(msg);
      setLastFailedAction('preview');
      feedback.showError('Label preview failed', msg, {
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
  }, [queuedPrintItems, totalLabelsQueued, config, effectiveSettings, feedback]);

  const handlePrint = useCallback(() => {
    if (isPrinting) return;
    setJobError(null);
    setLastFailedAction(null);

    if (queuedPrintItems.length === 0) {
      const msg = 'Please select at least one item to print labels.';
      setJobError(msg);
      setLastFailedAction('print');
      feedback.showWarning('No products selected', msg);
      return;
    }

    setIsPrinting(true);
    feedback.showLoading('Preparing print...', `Generating ${totalLabelsQueued} barcode label(s)`, 'barcode-print-job');
    try {
      const res = printProductLabel(queuedPrintItems, config, effectiveSettings);
      if (res.opened) {
        feedback.showInfo(
          'Print dialog opened',
          `Prepared ${totalLabelsQueued} label(s). Confirm printing in your browser dialog.`,
          'barcode-print-job'
        );
      } else if (res.cancelled) {
        feedback.dismiss('barcode-print-job');
      } else {
        const errMsg = res.error || 'Unable to open browser print dialog.';
        setJobError(errMsg);
        setLastFailedAction('print');
        feedback.showError('Print preparation failed', errMsg, {
          id: 'barcode-print-job',
          onRetry: () => handlePrint(),
        });
      }
    } catch (err: any) {
      const errMsg = err?.message || 'Unexpected error while preparing print job.';
      setJobError(errMsg);
      setLastFailedAction('print');
      feedback.showError('Print preparation failed', errMsg, {
        id: 'barcode-print-job',
        onRetry: () => handlePrint(),
      });
    } finally {
      setIsPrinting(false);
    }
  }, [isPrinting, queuedPrintItems, totalLabelsQueued, config, effectiveSettings, feedback]);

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
      const msg = 'Select at least one product to run a 1-label test print.';
      setJobError(msg);
      setLastFailedAction('print');
      feedback.showWarning('No products selected', msg);
      return;
    }

    setIsPrinting(true);
    feedback.showLoading('Preparing test label...', target.productName, 'barcode-test-print');
    try {
      const res = printProductLabel([{ ...target, copies: 1 }], config, effectiveSettings);
      if (res.opened) {
        feedback.showInfo(
          'Print dialog opened',
          `1 test label prepared for ${target.productName}.`,
          'barcode-test-print'
        );
      } else if (res.cancelled) {
        feedback.dismiss('barcode-test-print');
      } else {
        const errMsg = res.error || 'Unable to open browser print dialog.';
        setJobError(errMsg);
        setLastFailedAction('print');
        feedback.showError('Test print failed', errMsg, {
          id: 'barcode-test-print',
          onRetry: () => handleTestPrint(),
        });
      }
    } catch (err: any) {
      const errMsg = err?.message || 'Unexpected error while preparing test print.';
      setJobError(errMsg);
      setLastFailedAction('print');
      feedback.showError('Test print failed', errMsg, {
        id: 'barcode-test-print',
        onRetry: () => handleTestPrint(),
      });
    } finally {
      setIsPrinting(false);
    }
  }, [isPrinting, queuedPrintItems, previewItem, config, effectiveSettings, feedback]);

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
                <h1 className="text-xl font-bold text-slate-900">Barcode &amp; QR Label Studio</h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  Print Code 128, EAN-13, QR, or combined Barcode + QR labels on thermal rolls or A4 sheets via your browser print dialog.
                </p>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="text-left sm:text-right mr-1">
              <span className="text-xs text-slate-500 block">Total Labels Queued</span>
              <span className="text-lg font-bold text-emerald-700 font-mono-num">
                {totalLabelsQueued} pcs
              </span>
            </div>

            {isGeneratingPreview ? (
              <button
                type="button"
                onClick={handleCancelPreview}
                title="Cancel preview generation"
                aria-label="Cancel preview generation"
                className="flex items-center gap-2 px-4 py-2.5 bg-rose-50 hover:bg-rose-100 active:scale-95 border border-rose-200 text-rose-700 text-xs font-bold rounded-xl transition-all cursor-pointer"
              >
                <X className="w-4 h-4" />
                <span>Cancel Preview</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handlePreviewSheet}
                disabled={totalLabelsQueued === 0}
                title="Preview selected barcode labels before printing"
                aria-label="Preview label sheet"
                className="flex items-center gap-2 px-3.5 py-2.5 bg-slate-100 hover:bg-slate-200 active:scale-95 border border-slate-300 disabled:opacity-50 text-slate-800 text-xs font-bold rounded-xl transition-all cursor-pointer"
              >
                <Eye className="w-4 h-4" />
                <span>Preview Sheet</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleTestPrint}
              disabled={!previewItem || isPrinting}
              title="Open browser print dialog for 1 test label to verify thermal or A4 alignment"
              aria-label="Test print 1 label"
              className="flex items-center gap-1.5 px-3.5 py-2.5 bg-white hover:bg-slate-50 active:scale-95 border border-purple-300 disabled:opacity-50 text-purple-700 text-xs font-bold rounded-xl transition-all cursor-pointer"
            >
              {isPrinting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Printer className="w-3.5 h-3.5" />}
              <span>Test Print (1)</span>
            </button>

            <button
              type="button"
              onClick={handlePrint}
              disabled={totalLabelsQueued === 0 || isPrinting}
              title="Open browser print dialog for all selected barcode labels"
              aria-label="Print selected barcode labels"
              className="flex items-center gap-2 px-5 py-2.5 bg-purple-600 hover:bg-purple-700 active:scale-95 disabled:opacity-50 text-white text-xs font-bold rounded-xl shadow-xs transition-all cursor-pointer"
            >
              {isPrinting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Printer className="w-4 h-4" />
              )}
              <span>{isPrinting ? 'Opening Print...' : 'Print Labels Now'}</span>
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
                  <span>Retry</span>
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
                Dismiss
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
                <span>Label Format &amp; Paper Size</span>
              </h2>

              {/* Template Selector */}
              <div className="space-y-2">
                <label className="text-xs font-semibold text-slate-700">Label Dimensions</label>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { id: '30x20', label: '30 × 20 mm', desc: 'Compact collar tag' },
                    { id: '40x30', label: '40 × 30 mm', desc: 'Standard apparel' },
                    { id: '50x25', label: '50 × 25 mm', desc: 'Wide slim sticker' },
                    { id: '50x30', label: '50 × 30 mm', desc: 'Branded price tag' },
                    { id: 'a4_sheet', label: 'A4 Label Sheet', desc: 'Multi-column sheet' },
                    { id: 'custom', label: 'Custom Size', desc: 'Enter exact mm' },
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
                <label className="text-xs font-semibold text-slate-700">Code Format</label>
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
                      {fmt === 'CODE128' ? 'Code 128' : fmt === 'EAN13' ? 'EAN-13' : 'QR Code'}
                    </button>
                  ))}
                </div>

                {config.barcodeFormat !== 'QR' && (
                  <label className="flex items-center justify-between p-2 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer text-xs text-slate-700">
                    <span className="font-medium">Include QR Code beside Barcode</span>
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
                    <label className="text-[11px] font-semibold text-slate-600">QR Code Payload</label>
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
                      <option value="product_ref">PROTIVA Product/Variant Reference (Recommended)</option>
                      <option value="barcode">Barcode Value Only</option>
                    </select>
                  </div>
                )}
              </div>

              {/* Custom Dimensions or A4 Grid Settings */}
              {(config.template === 'custom' || config.template === 'a4_sheet') && (
                <div className="grid grid-cols-2 gap-3 p-3 bg-slate-50 rounded-xl border border-slate-200">
                  <div>
                    <label className="text-[11px] font-semibold text-slate-600">Label Width (mm)</label>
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
                    <label className="text-[11px] font-semibold text-slate-600">Label Height (mm)</label>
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
                        <label className="text-[11px] font-semibold text-slate-600">Labels / Row</label>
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
                        <label className="text-[11px] font-semibold text-slate-600">Gap X / Y (mm)</label>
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
                            title="Horizontal gap (mm)"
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
                            title="Vertical gap (mm)"
                          />
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}

              {/* Content Toggles */}
              <div className="space-y-3 pt-3 border-t">
                <label className="text-xs font-semibold text-slate-700">Display Fields on Label</label>

                <div className="space-y-1.5">
                  {[
                    { key: 'showShopName', label: 'Shop Name / Brand Header' },
                    { key: 'showShopLogo', label: 'Shop Logo (if uploaded)' },
                    { key: 'showProductName', label: 'Product Name' },
                    { key: 'showVariantDetails', label: 'Size & Color Badge' },
                    { key: 'showPrice', label: 'Retail Price' },
                    { key: 'showSku', label: 'SKU Code' },
                    { key: 'showBarcodeNumber', label: 'Human-Readable Number' },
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
                <label className="text-xs font-semibold text-slate-700">Footer Tagline / Return Policy</label>
                <input
                  type="text"
                  value={config.customFooterText || ''}
                  onChange={e =>
                    setConfig(prev => ({ ...prev, customFooterText: e.target.value }))
                  }
                  placeholder="e.g. No exchange without tag"
                  className="w-full px-3 py-1.5 text-xs border border-slate-300 rounded-lg focus:ring-1 focus:ring-purple-500"
                />
              </div>
            </div>

            {/* Live Preview Box (renders only the single active preview item) */}
            <div className="bg-white rounded-2xl p-5 border border-slate-200 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                  <Eye className="w-3.5 h-3.5 text-purple-600" />
                  <span>Single Label Preview</span>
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
                          {formatCurrency(previewItem.price, 'en')}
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
                  <div className="text-xs text-slate-400 py-6">No item selected for preview</div>
                )}
              </div>

              <p className="text-[11px] text-slate-500 text-center">
                Target Print Size: {dimensions.widthMm}mm × {dimensions.heightMm}mm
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
                    <span>Select Items &amp; Print Quantities</span>
                    {isLoadingPage && (
                      <Loader2 className="w-3.5 h-3.5 text-purple-600 animate-spin" />
                    )}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Check items to print and set label count for each clothing size &amp; color.
                  </p>
                </div>

                {/* Bulk Quick Actions */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleSelectAll(true)}
                    title="Select all visible items for printing"
                    aria-label="Select all visible items"
                    className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 active:scale-95 rounded-lg flex items-center gap-1.5 transition-all cursor-pointer"
                  >
                    <CheckSquare className="w-3.5 h-3.5 text-purple-600" />
                    <span>Select All</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectAll(false)}
                    title="Clear all selected items"
                    aria-label="Clear selection"
                    className="px-2.5 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 active:scale-95 rounded-lg flex items-center gap-1.5 transition-all cursor-pointer"
                  >
                    <Square className="w-3.5 h-3.5 text-slate-400" />
                    <span>Clear</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleMatchStock}
                    className="px-2.5 py-1.5 text-xs font-bold text-purple-700 bg-purple-50 hover:bg-purple-100 active:scale-95 border border-purple-200 rounded-lg flex items-center gap-1.5 transition-all cursor-pointer"
                    title="Set label quantity equal to each variant's current stock"
                    aria-label="Match label quantities to stock"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Match Stock Qty</span>
                  </button>
                  {useServerPagination && (
                    <button
                      type="button"
                      onClick={() =>
                        void loadServerPage(currentPage, debouncedSearchQuery, selectedCategory, true)
                      }
                      disabled={isLoadingPage}
                      title="Refresh product list"
                      aria-label="Refresh product list"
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
                    placeholder="Search by product name, SKU, or barcode..."
                    aria-label="Search products for barcode labels"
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
                      title="Clear search"
                      aria-label="Clear search"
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
                    aria-label="Filter by product category"
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 focus:bg-white"
                  >
                    {categories.map(c => (
                      <option key={c} value={c}>
                        {c === 'all' ? 'All Categories' : c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {pageFetchError && (
                <div className="bg-amber-50 border border-amber-200 text-amber-900 px-3 py-2 rounded-xl text-xs flex items-center justify-between gap-2">
                  <span>Showing cached inventory ({pageFetchError})</span>
                  <button
                    type="button"
                    onClick={() =>
                      void loadServerPage(currentPage, debouncedSearchQuery, selectedCategory, true)
                    }
                    className="px-2 py-1 bg-amber-600 text-white rounded-lg font-bold text-[11px] cursor-pointer"
                  >
                    Retry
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
                      <th className="py-2.5 px-3 w-10 text-center">Print</th>
                      <th className="py-2.5 px-3">Product &amp; Variant</th>
                      <th className="py-2.5 px-3">SKU / Barcode</th>
                      <th className="py-2.5 px-3">Price</th>
                      <th className="py-2.5 px-3">Stock</th>
                      <th className="py-2.5 px-3 w-32 text-center">Print Copies</th>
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
                    No products or variants found matching your search.
                  </div>
                )}

                {filteredItems.length === 0 && isLoadingPage && (
                  <div className="p-8 text-center text-slate-500 text-xs flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin text-purple-600" />
                    <span>Loading products...</span>
                  </div>
                )}
              </div>

              {/* Subtle Server-Side Pagination Bar (only rendered when multi-page catalog exists) */}
              {useServerPagination && serverProducts !== null && serverTotalPages > 1 && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs text-slate-600">
                  <span>
                    Page <strong>{currentPage}</strong> of <strong>{serverTotalPages}</strong> ·{' '}
                    {serverTotalProducts} products
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={currentPage <= 1 || isLoadingPage}
                      onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                      title="Previous product page"
                      aria-label="Previous product page"
                      className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 flex items-center gap-1 font-semibold cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>Prev</span>
                    </button>
                    <button
                      type="button"
                      disabled={currentPage >= serverTotalPages || isLoadingPage}
                      onClick={() => setCurrentPage(p => Math.min(serverTotalPages, p + 1))}
                      title="Next product page"
                      aria-label="Next product page"
                      className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 disabled:opacity-40 flex items-center gap-1 font-semibold cursor-pointer"
                    >
                      <span>Next</span>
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
        title={previewPayload?.title || 'Label Sheet Print Preview'}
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
    </>
  );
};
