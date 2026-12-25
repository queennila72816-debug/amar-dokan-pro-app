import React, { useMemo, useState } from 'react';
import { Supplier } from '../../../types';
import {
  PurchaseOrderDraftItem,
  PurchaseOrderRecord,
  PurchaseOrderStatus,
  ReorderStatus,
  SkuIntelligenceItem,
} from '../../../types/stockIntelligence';
import { useTranslation } from '../../../i18n';
import { exportToCSV } from '../../../utils/formatters';
import { ProductThumbnail } from '../../common/ProductThumbnail';
import { ComboboxOption, SearchableCombobox } from '../../common/SearchableCombobox';
import { ActionButton, EmptyState } from '../../ui';
import {
  CheckSquare,
  Download,
  FileSpreadsheet,
  PackagePlus,
  Search,
  ShoppingCart,
  Square,
  X,
} from 'lucide-react';

interface ReorderCenterTabProps {
  items: SkuIntelligenceItem[];
  suppliers: Supplier[];
  availableCategories: string[];
  availableSuppliers: { id: string; name: string }[];
  purchaseOrders: PurchaseOrderRecord[];
  statusFilter: 'all' | ReorderStatus;
  onStatusFilterChange: (s: 'all' | ReorderStatus) => void;
  onCreateDraftPO: (params: {
    supplierId: string;
    supplierName: string;
    expectedDeliveryDate?: string;
    notes?: string;
    items: PurchaseOrderDraftItem[];
  }) => Promise<void>;
  onUpdatePOStatus: (poId: string, status: PurchaseOrderStatus) => Promise<void>;
  onReceivePOIntoPurchase: (po: PurchaseOrderRecord) => Promise<void>;
  canCreatePurchase: boolean;
  storageNotice?: string | null;
}

const PAGE_SIZE = 25;

const STATUS_TEXT_CLASS: Record<ReorderStatus, string> = {
  out_of_stock: 'text-rose-700 dark:text-rose-400 font-bold',
  critical: 'text-amber-700 dark:text-amber-400 font-bold',
  low: 'text-orange-700 dark:text-[#FF9D32] font-bold',
  healthy: 'text-emerald-700 dark:text-emerald-400 font-semibold',
  overstocked: 'text-[#1D4ED8] dark:text-[#60A5FA] font-semibold',
};

export const ReorderCenterTab: React.FC<ReorderCenterTabProps> = ({
  items,
  suppliers,
  availableCategories,
  availableSuppliers,
  purchaseOrders,
  statusFilter,
  onStatusFilterChange,
  onCreateDraftPO,
  onUpdatePOStatus,
  onReceivePOIntoPurchase,
  canCreatePurchase,
  storageNotice,
}) => {
  const { bi, formatMoney, formatNum, formatDate } = useTranslation();

  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [supplierFilter, setSupplierFilter] = useState('all');
  const [sortBy, setSortBy] = useState<'urgency' | 'stockout' | 'cost' | 'velocity'>('urgency');
  const [page, setPage] = useState(1);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());

  // Draft PO modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [draftItems, setDraftItems] = useState<PurchaseOrderDraftItem[]>([]);
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poExpectedDate, setPoExpectedDate] = useState('');
  const [poNotes, setPoNotes] = useState('');
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [receivingPoId, setReceivingPoId] = useState<string | null>(null);

  const statusLabel = (status: ReorderStatus) => {
    switch (status) {
      case 'out_of_stock': return bi('Out of Stock', 'স্টক শেষ');
      case 'critical': return bi('Critical', 'জরুরি');
      case 'low': return bi('Low', 'কম');
      case 'overstocked': return bi('Overstocked', 'অতিরিক্ত');
      default: return bi('Healthy', 'স্বাভাবিক');
    }
  };

  const poStatusLabel = (status: PurchaseOrderStatus) => {
    switch (status) {
      case 'draft': return bi('Draft', 'খসড়া');
      case 'approved': return bi('Approved', 'অনুমোদিত');
      case 'ordered': return bi('Ordered', 'অর্ডারকৃত');
      case 'partially_received': return bi('Partially Received', 'আংশিক প্রাপ্ত');
      case 'received': return bi('Received', 'প্রাপ্ত');
      case 'cancelled': return bi('Cancelled', 'বাতিল');
    }
  };

  const supplierOptions: ComboboxOption[] = useMemo(
    () =>
      suppliers.map((s) => ({
        id: s.id,
        label: s.company ? `${s.company} (${s.name})` : s.name,
        sublabel: s.mobile || s.address || undefined,
        searchText: `${s.name} ${s.company || ''} ${s.mobile || ''}`,
      })),
    [suppliers]
  );

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = items.filter((it) => {
      if (statusFilter !== 'all' && it.status !== statusFilter) return false;
      if (categoryFilter !== 'all' && it.category !== categoryFilter) return false;
      if (supplierFilter !== 'all' && it.preferredSupplierId !== supplierFilter) return false;
      if (!q) return true;
      return (
        it.productName.toLowerCase().includes(q) ||
        it.sku.toLowerCase().includes(q) ||
        it.barcode.toLowerCase().includes(q) ||
        (it.variantDetails && it.variantDetails.toLowerCase().includes(q)) ||
        it.preferredSupplierName.toLowerCase().includes(q)
      );
    });

    list.sort((a, b) => {
      switch (sortBy) {
        case 'cost':
          return b.estimatedPurchaseCost - a.estimatedPurchaseCost;
        case 'velocity':
          return b.averageDailySales - a.averageDailySales;
        case 'stockout': {
          const da = a.daysOfSupply ?? Number.POSITIVE_INFINITY;
          const db = b.daysOfSupply ?? Number.POSITIVE_INFINITY;
          return da - db;
        }
        case 'urgency':
        default:
          return b.urgencyScore - a.urgencyScore;
      }
    });

    return list;
  }, [items, searchQuery, statusFilter, categoryFilter, supplierFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedItems = useMemo(
    () => filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filtered, safePage]
  );

  const toggleSelect = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSelectPage = () => {
    const allSelected = pagedItems.length > 0 && pagedItems.every((it) => selectedKeys.has(it.key));
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      pagedItems.forEach((it) => {
        if (allSelected) next.delete(it.key);
        else next.add(it.key);
      });
      return next;
    });
  };

  const openDraftModalFromSelection = () => {
    const chosen =
      selectedKeys.size > 0
        ? items.filter((it) => selectedKeys.has(it.key))
        : filtered.filter(
            (it) => it.status === 'out_of_stock' || it.status === 'critical' || it.status === 'low'
          );

    if (chosen.length === 0) return;

    const draftRows: PurchaseOrderDraftItem[] = chosen.map((it) => {
      const qty = Math.max(1, it.suggestedOrderQty || it.minOrderQty || it.packSize || 5);
      return {
        productId: it.productId,
        productName: it.productName,
        variantId: it.variantId,
        variantDetails: it.variantDetails,
        sku: it.sku,
        quantity: qty,
        unitPrice: it.unitCost,
        total: Math.round(qty * it.unitCost * 100) / 100,
        minOrderQty: it.minOrderQty,
        packSize: it.packSize,
      };
    });

    const firstSupplierId =
      chosen.find((c) => c.preferredSupplierId)?.preferredSupplierId || suppliers[0]?.id || '';
    setDraftItems(draftRows);
    setPoSupplierId(firstSupplierId);
    setPoExpectedDate('');
    setPoNotes(
      bi(
        'Draft PO generated from Smart Stock Intelligence. Inventory updates only after receiving.',
        'স্মার্ট স্টক ইন্টেলিজেন্স থেকে তৈরি খসড়া ক্রয় আদেশ। পণ্য গ্রহণ করার পরই স্টক আপডেট হবে।'
      )
    );
    setIsModalOpen(true);
  };

  const handleSaveDraft = async () => {
    if (draftItems.length === 0 || isSavingDraft) return;
    const supplier = suppliers.find((s) => s.id === poSupplierId) || suppliers[0];
    setIsSavingDraft(true);
    try {
      await onCreateDraftPO({
        supplierId: supplier?.id || '',
        supplierName: supplier?.company || supplier?.name || 'Supplier',
        expectedDeliveryDate: poExpectedDate || undefined,
        notes: poNotes || undefined,
        items: draftItems,
      });
      setIsModalOpen(false);
      setSelectedKeys(new Set());
    } finally {
      setIsSavingDraft(false);
    }
  };

  const handleExportCsv = () => {
    const rows: (string | number)[][] = [
      [
        'Product',
        'Variant',
        'SKU',
        'Barcode',
        'Branch',
        'Category',
        'Status',
        'Current Stock',
        'Avg Daily Sales',
        'Reorder Point',
        'Safety Stock',
        'Lead Time (Days)',
        'Incoming PO',
        'Pending Transfer',
        'Suggested Order Qty',
        'Unit Cost',
        'Est Purchase Cost',
        'Preferred Supplier',
        'Expected Stockout Date',
      ],
      ...filtered.map((it) => [
        it.productName,
        it.variantDetails || '',
        it.sku,
        it.barcode,
        it.branchName,
        it.category,
        it.status,
        it.currentStock,
        it.averageDailySales,
        it.reorderPoint,
        it.safetyStock,
        it.leadTimeDays,
        it.confirmedIncomingPoQty,
        it.pendingTransferInQty,
        it.suggestedOrderQty,
        it.unitCost,
        it.estimatedPurchaseCost,
        it.preferredSupplierName,
        it.expectedStockoutDate || 'Insufficient data',
      ]),
    ];
    exportToCSV(`protiva-smart-reorder-${new Date().toISOString().slice(0, 10)}`, rows);
  };

  const actionableCount = filtered.filter(
    (it) => it.status === 'out_of_stock' || it.status === 'critical' || it.status === 'low'
  ).length;

  return (
    <div className="space-y-4">
      {/* Filter & Action Toolbar */}
      <section className="ptv-card p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              placeholder={bi('Search product, variant, SKU, barcode, supplier...', 'পণ্য, ভ্যারিয়েন্ট, SKU, বারকোড বা সরবরাহকারী খুঁজুন...')}
              className="w-full pl-9 pr-3 py-2 text-xs rounded-[10px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <ActionButton
              variant="secondary"
              size="sm"
              onClick={handleExportCsv}
              disabled={filtered.length === 0}
              icon={<Download className="w-3.5 h-3.5" />}
            >
              {bi('Export CSV', 'CSV এক্সপোর্ট')}
            </ActionButton>
            {canCreatePurchase && (
              <ActionButton
                variant="primary"
                size="sm"
                onClick={openDraftModalFromSelection}
                disabled={selectedKeys.size === 0 && actionableCount === 0}
                icon={<ShoppingCart className="w-3.5 h-3.5" />}
              >
                {selectedKeys.size > 0
                  ? bi(`Draft PO (${selectedKeys.size} selected)`, `খসড়া PO (${formatNum(selectedKeys.size)}টি নির্বাচিত)`)
                  : bi(`Create Draft PO (${actionableCount})`, `খসড়া PO তৈরি (${formatNum(actionableCount)})`)}
              </ActionButton>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
          <select
            value={statusFilter}
            onChange={(e) => {
              onStatusFilterChange(e.target.value as 'all' | ReorderStatus);
              setPage(1);
            }}
            aria-label={bi('Filter by status', 'অবস্থা অনুযায়ী ফিল্টার')}
            className="px-3 py-2 rounded-[10px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
          >
            <option value="all">{bi('All Statuses', 'সব অবস্থা')}</option>
            <option value="out_of_stock">{bi('Out of Stock', 'স্টক শেষ')}</option>
            <option value="critical">{bi('Critical', 'জরুরি')}</option>
            <option value="low">{bi('Low', 'কম')}</option>
            <option value="healthy">{bi('Healthy', 'স্বাভাবিক')}</option>
            <option value="overstocked">{bi('Overstocked', 'অতিরিক্ত স্টক')}</option>
          </select>

          <select
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setPage(1);
            }}
            aria-label={bi('Filter by category', 'ক্যাটাগরি অনুযায়ী ফিল্টার')}
            className="px-3 py-2 rounded-[10px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
          >
            <option value="all">{bi('All Categories', 'সব ক্যাটাগরি')}</option>
            {availableCategories.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>

          <select
            value={supplierFilter}
            onChange={(e) => {
              setSupplierFilter(e.target.value);
              setPage(1);
            }}
            aria-label={bi('Filter by supplier', 'সরবরাহকারী অনুযায়ী ফিল্টার')}
            className="px-3 py-2 rounded-[10px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
          >
            <option value="all">{bi('All Suppliers', 'সব সরবরাহকারী')}</option>
            {availableSuppliers.map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>

          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
            aria-label={bi('Sort rows', 'তালিকা সাজান')}
            className="px-3 py-2 rounded-[10px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
          >
            <option value="urgency">{bi('Sort: Urgency', 'সাজান: জরুরি অবস্থা')}</option>
            <option value="stockout">{bi('Sort: Soonest Stockout', 'সাজান: দ্রুত শেষ হবে')}</option>
            <option value="velocity">{bi('Sort: Sales Velocity', 'সাজান: বিক্রয়ের গতি')}</option>
            <option value="cost">{bi('Sort: Est. Order Cost', 'সাজান: আনুমানিক খরচ')}</option>
          </select>
        </div>

        <p className="text-[11px] text-[#64748B] dark:text-slate-400">
          {bi(
            'Draft Purchase Orders never increase stock automatically. Inventory updates only when a purchase is formally received.',
            'খসড়া ক্রয় আদেশ তৈরি করলে স্টক স্বয়ংক্রিয়ভাবে বাড়ে না। পণ্য আনুষ্ঠানিকভাবে গ্রহণ করলেই কেবল স্টক আপডেট হবে।'
          )}
        </p>
      </section>

      {/* Main SKU Reorder List */}
      <section className="ptv-card overflow-hidden">
        {filtered.length === 0 ? (
          <EmptyState
            title={bi('No matching SKUs found', 'কোনো মিল পাওয়া যায়নি')}
            description={bi(
              'Adjust your filters or search query to inspect inventory replenishment recommendations.',
              'রিঅর্ডার পরামর্শ দেখতে ফিল্টার বা অনুসন্ধান পরিবর্তন করুন।'
            )}
          />
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-slate-100 dark:divide-[#243B70]">
              {pagedItems.map((it) => {
                const isSelected = selectedKeys.has(it.key);
                return (
                  <div key={`mob-${it.key}`} className="p-3.5 space-y-2.5 text-xs">
                    <div className="flex items-start gap-2.5">
                      {canCreatePurchase && (
                        <button
                          type="button"
                          onClick={() => toggleSelect(it.key)}
                          className="mt-1 text-slate-400 hover:text-[#1D4ED8] cursor-pointer"
                          aria-label={bi('Select SKU', 'SKU নির্বাচন')}
                        >
                          {isSelected ? (
                            <CheckSquare className="w-4 h-4 text-[#1D4ED8] dark:text-[#22D3EE]" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      )}
                      <ProductThumbnail src={it.productImage} alt={it.productName} size="sm" />
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-[#0F172A] dark:text-white truncate">{it.productName}</div>
                        <div className="text-[11px] text-[#64748B] dark:text-slate-400 truncate">
                          {it.sku}
                          {it.variantDetails ? ` · ${it.variantDetails}` : ''}
                          {` · ${it.branchName}`}
                        </div>
                        <div className={`text-[11px] mt-0.5 ${STATUS_TEXT_CLASS[it.status]}`}>
                          {statusLabel(it.status)}
                          {it.expectedStockoutDate ? ` · ${bi('Stockout', 'শেষ')}: ${formatDate(it.expectedStockoutDate)}` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-[11px] pt-1 border-t border-slate-100 dark:border-[#1E315F]">
                      <div>
                        <span className="text-[#64748B] dark:text-slate-400 block">{bi('Stock / ROP', 'স্টক / ROP')}</span>
                        <span className="font-mono-num font-bold text-[#0F172A] dark:text-white">
                          {formatNum(it.currentStock)} / {formatNum(it.reorderPoint)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#64748B] dark:text-slate-400 block">{bi('Avg/day', 'গড়/দিন')}</span>
                        <span className="font-mono-num font-semibold text-[#334155] dark:text-slate-200">
                          {formatNum(it.averageDailySales)}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-[#64748B] dark:text-slate-400 block">{bi('Order Qty', 'অর্ডার')}</span>
                        <span className="font-mono-num font-bold text-[#1D4ED8] dark:text-[#22D3EE]">
                          +{formatNum(it.suggestedOrderQty)}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-[#64748B] dark:text-slate-400">
                      <span>{it.preferredSupplierName} · {bi('Lead', 'লিড')} {formatNum(it.leadTimeDays)}{bi('d', 'দিন')}</span>
                      <span className="font-mono-num font-bold text-[#0F172A] dark:text-white">
                        {formatMoney(it.estimatedPurchaseCost)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-50 dark:bg-[#0D1736] border-b border-[#DCE6F5] dark:border-[#243B70] text-[#475569] dark:text-slate-300 font-semibold">
                  <tr>
                    {canCreatePurchase && (
                      <th className="py-2.5 px-3 w-9">
                        <button
                          type="button"
                          onClick={toggleSelectPage}
                          className="text-slate-400 hover:text-[#1D4ED8] cursor-pointer"
                          aria-label={bi('Select page', 'সব নির্বাচন করুন')}
                        >
                          {pagedItems.length > 0 && pagedItems.every((it) => selectedKeys.has(it.key)) ? (
                            <CheckSquare className="w-4 h-4 text-[#1D4ED8] dark:text-[#22D3EE]" />
                          ) : (
                            <Square className="w-4 h-4" />
                          )}
                        </button>
                      </th>
                    )}
                    <th className="py-2.5 px-3">{bi('Product / Variant', 'পণ্য / ভ্যারিয়েন্ট')}</th>
                    <th className="py-2.5 px-3 text-right">{bi('Stock', 'স্টক')}</th>
                    <th className="py-2.5 px-3 text-right">{bi('Avg/Day', 'গড়/দিন')}</th>
                    <th className="py-2.5 px-3 text-right">{bi('ROP / Safety', 'ROP / সেফটি')}</th>
                    <th className="py-2.5 px-3 text-right">{bi('Lead', 'লিড')}</th>
                    <th className="py-2.5 px-3">{bi('Status / Stockout', 'অবস্থা / শেষ তারিখ')}</th>
                    <th className="py-2.5 px-3 text-right">{bi('Suggested Qty', 'প্রস্তাবিত অর্ডার')}</th>
                    <th className="py-2.5 px-3 text-right">{bi('Unit Cost', 'একক খরচ')}</th>
                    <th className="py-2.5 px-3 text-right">{bi('Est. Total', 'আনুমানিক মোট')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#1E315F]">
                  {pagedItems.map((it) => {
                    const isSelected = selectedKeys.has(it.key);
                    return (
                      <tr key={it.key} className="hover:bg-slate-50/80 dark:hover:bg-[#172855]/50 transition-colors">
                        {canCreatePurchase && (
                          <td className="py-2.5 px-3">
                            <button
                              type="button"
                              onClick={() => toggleSelect(it.key)}
                              className="text-slate-400 hover:text-[#1D4ED8] cursor-pointer"
                              aria-label={bi('Select SKU', 'SKU নির্বাচন')}
                            >
                              {isSelected ? (
                                <CheckSquare className="w-4 h-4 text-[#1D4ED8] dark:text-[#22D3EE]" />
                              ) : (
                                <Square className="w-4 h-4" />
                              )}
                            </button>
                          </td>
                        )}
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <ProductThumbnail src={it.productImage} alt={it.productName} size="xs" />
                            <div className="min-w-0">
                              <div className="font-semibold text-[#0F172A] dark:text-white truncate max-w-[240px]">
                                {it.productName}
                              </div>
                              <div className="text-[11px] text-[#64748B] dark:text-slate-400 truncate max-w-[240px]">
                                {it.sku}
                                {it.variantDetails ? ` · ${it.variantDetails}` : ''}
                                {` · ${it.preferredSupplierName}`}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num font-bold text-[#0F172A] dark:text-white">
                          {formatNum(it.currentStock)}
                          {(it.confirmedIncomingPoQty > 0 || it.pendingTransferInQty > 0) && (
                            <span className="block text-[10px] font-normal text-[#1D4ED8] dark:text-[#60A5FA]">
                              +{formatNum(it.confirmedIncomingPoQty + it.pendingTransferInQty)} {bi('in', 'আসছে')}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num text-[#334155] dark:text-slate-200">
                          {formatNum(it.averageDailySales)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num text-[#475569] dark:text-slate-300">
                          {formatNum(it.reorderPoint)} / {formatNum(it.safetyStock)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num text-[#475569] dark:text-slate-300">
                          {formatNum(it.leadTimeDays)}{bi('d', 'দিন')}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className={`block text-[11px] ${STATUS_TEXT_CLASS[it.status]}`}>
                            {statusLabel(it.status)}
                          </span>
                          <span className="text-[10.5px] text-[#64748B] dark:text-slate-400">
                            {it.expectedStockoutDate
                              ? `${bi('Out ~', 'শেষ ~')}${formatDate(it.expectedStockoutDate)}`
                              : bi('Insufficient forecast data', 'অপর্যাপ্ত পূর্বাভাস তথ্য')}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num font-bold text-[#1D4ED8] dark:text-[#22D3EE]">
                          +{formatNum(it.suggestedOrderQty)}
                          {it.moqOrPackApplied && (
                            <span className="block text-[10px] font-normal text-[#64748B] dark:text-slate-400">
                              {bi('MOQ/Pack', 'MOQ/প্যাক')}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num text-[#334155] dark:text-slate-200">
                          {formatMoney(it.unitCost)}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num font-bold text-[#0F172A] dark:text-white">
                          {formatMoney(it.estimatedPurchaseCost)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="px-4 py-3 border-t border-[#DCE6F5] dark:border-[#243B70] flex items-center justify-between text-xs text-[#475569] dark:text-slate-300">
                <span className="font-mono-num">
                  {bi('Page', 'পৃষ্ঠা')} {formatNum(safePage)} / {formatNum(totalPages)} · {formatNum(filtered.length)} {bi('SKUs', 'SKU')}
                </span>
                <div className="flex items-center gap-2">
                  <ActionButton variant="outline" size="sm" disabled={safePage <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))}>
                    {bi('Prev', 'আগে')}
                  </ActionButton>
                  <ActionButton variant="outline" size="sm" disabled={safePage >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))}>
                    {bi('Next', 'পরে')}
                  </ActionButton>
                </div>
              </div>
            )}
          </>
        )}
      </section>

      {/* Saved Draft Purchase Orders */}
      <section className="ptv-card p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold text-[#0F172A] dark:text-white">
              {bi('Purchase Orders (Drafts & Incoming)', 'ক্রয় আদেশ (খসড়া ও আগত)')}
            </h2>
            {storageNotice && (
              <p className="text-[11px] text-amber-700 dark:text-amber-400 mt-0.5">{storageNotice}</p>
            )}
          </div>
          <span className="text-xs font-mono-num text-[#64748B] dark:text-slate-400">
            {formatNum(purchaseOrders.length)} {bi('records', 'টি রেকর্ড')}
          </span>
        </div>

        {purchaseOrders.length === 0 ? (
          <p className="text-xs text-[#64748B] dark:text-slate-400 py-2">
            {bi(
              'No draft purchase orders yet. Select SKUs above and click "Create Draft PO" to prepare an order safely without altering stock.',
              'এখনো কোনো খসড়া ক্রয় আদেশ নেই। স্টক পরিবর্তন না করেই অর্ডার প্রস্তুত করতে উপরের SKU নির্বাচন করুন।'
            )}
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-[#243B70]">
            {purchaseOrders.map((po) => (
              <div key={po.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-bold text-[#0F172A] dark:text-white">
                    {po.poNumber} · {po.supplierName}
                  </div>
                  <div className="text-[11px] text-[#64748B] dark:text-slate-400 mt-0.5">
                    {poStatusLabel(po.status)} · {formatNum(po.items.length)} {bi('items', 'টি আইটেম')} ·{' '}
                    <span className="font-mono-num font-semibold text-[#0F172A] dark:text-white">{formatMoney(po.totalAmount)}</span>
                    {po.expectedDeliveryDate ? ` · ${bi('ETA', 'সম্ভাব্য')}: ${formatDate(po.expectedDeliveryDate)}` : ''}
                  </div>
                </div>

                {canCreatePurchase && po.status !== 'received' && po.status !== 'cancelled' && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {po.status === 'draft' && (
                      <ActionButton variant="outline" size="sm" onClick={() => onUpdatePOStatus(po.id, 'ordered')}>
                        {bi('Mark Ordered', 'অর্ডার নিশ্চিত')}
                      </ActionButton>
                    )}
                    <ActionButton
                      variant="primary"
                      size="sm"
                      disabled={receivingPoId === po.id}
                      onClick={async () => {
                        setReceivingPoId(po.id);
                        try {
                          await onReceivePOIntoPurchase(po);
                        } finally {
                          setReceivingPoId(null);
                        }
                      }}
                      icon={<PackagePlus className="w-3.5 h-3.5" />}
                    >
                      {receivingPoId === po.id
                        ? bi('Receiving...', 'গ্রহণ হচ্ছে...')
                        : bi('Receive Purchase', 'পণ্য গ্রহণ করুন')}
                    </ActionButton>
                    <ActionButton variant="ghost" size="sm" onClick={() => onUpdatePOStatus(po.id, 'cancelled')}>
                      {bi('Cancel', 'বাতিল')}
                    </ActionButton>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Draft PO Modal */}
      {isModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-[#101B3F]/70 backdrop-blur-xs overflow-y-auto"
          onClick={() => setIsModalOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={bi('Create Draft Purchase Order', 'খসড়া ক্রয় আদেশ তৈরি')}
            className="bg-white dark:bg-[#101B3F] rounded-[16px] shadow-2xl border border-[#DCE6F5] dark:border-[#243B70] max-w-2xl w-full p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto my-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100 dark:border-[#243B70]">
              <div>
                <h3 className="font-bold text-sm text-[#0F172A] dark:text-white flex items-center gap-2">
                  <FileSpreadsheet className="w-4 h-4 text-[#1D4ED8] dark:text-[#22D3EE]" />
                  <span>{bi('Create Draft Purchase Order', 'খসড়া ক্রয় আদেশ তৈরি')}</span>
                </h3>
                <p className="text-xs text-[#64748B] dark:text-slate-400 mt-0.5">
                  {bi(
                    'Saving a draft will NOT change current inventory until you receive the purchase.',
                    'খসড়া সংরক্ষণ করলে পণ্য গ্রহণ করার আগ পর্যন্ত বর্তমান স্টক পরিবর্তিত হবে না।'
                  )}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
                aria-label={bi('Close', 'বন্ধ করুন')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="text-[11px] font-semibold text-[#334155] dark:text-slate-300 block mb-1">
                  {bi('Preferred Supplier', 'সরবরাহকারী')}
                </label>
                <SearchableCombobox
                  ariaLabel={bi('Select Supplier', 'সরবরাহকারী নির্বাচন')}
                  options={supplierOptions}
                  value={poSupplierId}
                  onChange={setPoSupplierId}
                  placeholder={bi('Search supplier...', 'সরবরাহকারী খুঁজুন...')}
                  emptyMessage={bi('No matching suppliers', 'কোনো মিল পাওয়া যায়নি')}
                  size="sm"
                />
              </div>

              <div>
                <label className="text-[11px] font-semibold text-[#334155] dark:text-slate-300 block mb-1">
                  {bi('Expected Delivery Date', 'সম্ভাব্য ডেলিভারি তারিখ')}
                </label>
                <input
                  type="date"
                  value={poExpectedDate}
                  onChange={(e) => setPoExpectedDate(e.target.value)}
                  className="w-full px-3 py-1.5 rounded-[8px] bg-white dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
                />
              </div>
            </div>

            <div className="text-xs">
              <label className="text-[11px] font-semibold text-[#334155] dark:text-slate-300 block mb-1">
                {bi('Notes / Reference', 'নোট / রেফারেন্স')}
              </label>
              <input
                type="text"
                value={poNotes}
                onChange={(e) => setPoNotes(e.target.value)}
                className="w-full px-3 py-2 rounded-[8px] bg-white dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
              />
            </div>

            <div className="border border-[#DCE6F5] dark:border-[#243B70] rounded-[12px] overflow-x-auto">
              <table className="w-full min-w-[460px] text-left text-xs border-collapse">
                <thead className="bg-slate-50 dark:bg-[#0D1736] border-b border-[#DCE6F5] dark:border-[#243B70] text-[#475569] dark:text-slate-300 font-semibold">
                  <tr>
                    <th className="py-2 px-3">{bi('Item / Variant', 'পণ্য / ভ্যারিয়েন্ট')}</th>
                    <th className="py-2 px-3 text-center w-24">{bi('Qty', 'পরিমাণ')}</th>
                    <th className="py-2 px-3 text-right">{bi('Unit Cost', 'একক খরচ')}</th>
                    <th className="py-2 px-3 text-right">{bi('Total', 'মোট')}</th>
                    <th className="py-2 px-3 w-8"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-[#1E315F]">
                  {draftItems.map((item, idx) => (
                    <tr key={`${item.productId}-${item.variantId || idx}`}>
                      <td className="py-2 px-3">
                        <div className="font-semibold text-[#0F172A] dark:text-white">{item.productName}</div>
                        <div className="text-[10.5px] text-[#64748B] dark:text-slate-400">
                          {item.sku}
                          {item.variantDetails ? ` · ${item.variantDetails}` : ''}
                          {item.minOrderQty ? ` · MOQ ${formatNum(item.minOrderQty)}` : ''}
                          {item.packSize && item.packSize > 1 ? ` · Pack ${formatNum(item.packSize)}` : ''}
                        </div>
                      </td>
                      <td className="py-2 px-3 text-center">
                        <input
                          type="number"
                          min={1}
                          value={item.quantity}
                          onChange={(e) => {
                            const nextQty = Math.max(1, parseInt(e.target.value, 10) || 1);
                            setDraftItems((prev) =>
                              prev.map((row, i) =>
                                i === idx
                                  ? { ...row, quantity: nextQty, total: Math.round(nextQty * row.unitPrice * 100) / 100 }
                                  : row
                              )
                            );
                          }}
                          className="w-16 px-2 py-1 text-center font-mono-num font-bold rounded-md bg-white dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
                        />
                      </td>
                      <td className="py-2 px-3 text-right font-mono-num text-[#334155] dark:text-slate-200">
                        {formatMoney(item.unitPrice)}
                      </td>
                      <td className="py-2 px-3 text-right font-mono-num font-bold text-[#0F172A] dark:text-white">
                        {formatMoney(item.total)}
                      </td>
                      <td className="py-2 px-3 text-center">
                        <button
                          type="button"
                          onClick={() => setDraftItems((prev) => prev.filter((_, i) => i !== idx))}
                          className="text-rose-500 hover:text-rose-700 cursor-pointer"
                          aria-label={bi('Remove item', 'আইটেম সরান')}
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-[#243B70]">
              <div className="text-xs text-[#475569] dark:text-slate-300">
                {bi('Estimated Total', 'আনুমানিক মোট')}:{' '}
                <strong className="font-mono-num text-sm text-[#0F172A] dark:text-white">
                  {formatMoney(draftItems.reduce((s, r) => s + r.total, 0))}
                </strong>
              </div>
              <div className="flex items-center gap-2 justify-end">
                <ActionButton variant="ghost" size="sm" onClick={() => setIsModalOpen(false)}>
                  {bi('Cancel', 'বাতিল')}
                </ActionButton>
                <ActionButton
                  variant="primary"
                  size="sm"
                  disabled={draftItems.length === 0 || isSavingDraft}
                  onClick={handleSaveDraft}
                >
                  {isSavingDraft ? bi('Saving Draft...', 'সংরক্ষণ হচ্ছে...') : bi('Save Draft PO', 'খসড়া PO সংরক্ষণ করুন')}
                </ActionButton>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
