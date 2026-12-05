import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { StockAdjustment, Product } from '../../types';
import { exportToCSV } from '../../utils/formatters';
import { useTranslation } from '../../i18n';
import { ProductThumbnail } from '../common/ProductThumbnail';
import { resolveProductImage } from '../../utils/productImageResolver';
import { ScannerModal } from '../scanner/ScannerModal';
import { ProductDetailGalleryModal } from '../catalog/ProductDetailGalleryModal';
import { isSalesmanOrCashierRole } from '../../utils/rbacDefaults';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import { PageHeader, KpiCard, ActionButton, FilterChipGroup } from '../ui';
import {
  Boxes,
  AlertTriangle,
  ArrowDownUp,
  Download,
  PlusCircle,
  GitFork,
  X,
  History,
  ScanLine,
} from 'lucide-react';

export const InventoryView: React.FC = () => {
  const { products, branches, stockMovements, adjustStock, transferStock, activeBranchId, currentUserRole } = useApp();
  const feedback = useActionFeedback();
  const { bi, formatMoney, formatNum, formatDate, language } = useTranslation();

  const formatMovementType = (type: string) => {
    switch (type) {
      case 'sale':
        return bi('Sale', 'বিক্রয়');
      case 'purchase':
        return bi('Purchase', 'ক্রয়');
      case 'adjustment':
        return bi('Adjustment', 'সমন্বয়');
      case 'transfer':
      case 'branch_transfer':
        return bi('Branch Transfer', 'শাখা স্থানান্তর');
      case 'return':
      case 'sale_return':
        return bi('Return', 'ফেরত');
      case 'exchange':
        return bi('Exchange', 'এক্সচেঞ্জ');
      case 'opening':
        return bi('Opening Stock', 'প্রারম্ভিক স্টক');
      default:
        return type.replace(/_/g, ' ');
    }
  };

  const [activeTab, setActiveTab] = useState<'stock' | 'movements'>('stock');
  const [filterType, setFilterType] = useState<'all' | 'low' | 'out'>('all');
  const [isStockScannerOpen, setIsStockScannerOpen] = useState(false);
  const [scannedDetailProduct, setScannedDetailProduct] = useState<Product | null>(null);

  // Modal States
  const [showAdjustmentModal, setShowAdjustmentModal] = useState(false);
  const [adjProductId, setAdjProductId] = useState(products[0]?.id || '');
  const [adjQty, setAdjQty] = useState<number | ''>('');
  const [adjReason, setAdjReason] = useState<StockAdjustment['reason']>('damaged');
  const [adjNote, setAdjNote] = useState('');

  const [showTransferModal, setShowTransferModal] = useState(false);
  const [tfProductId, setTfProductId] = useState(products[0]?.id || '');
  const [tfQty, setTfQty] = useState<number | ''>('');
  const [fromBranch, setFromBranch] = useState(branches[0]?.id || '');
  const [toBranch, setToBranch] = useState(branches[1]?.id || branches[0]?.id || '');
  const [tfNote, setTfNote] = useState('');
  const [isSubmittingAdj, setIsSubmittingAdj] = useState(false);
  const [isSubmittingTransfer, setIsSubmittingTransfer] = useState(false);

  // Calculations
  const activeProducts = useMemo(() => products.filter(p => p.isActive !== false), [products]);

  useEffect(() => {
    if ((!adjProductId || !activeProducts.some(p => p.id === adjProductId)) && activeProducts.length > 0) {
      setAdjProductId(activeProducts[0].id);
    }
    if ((!tfProductId || !activeProducts.some(p => p.id === tfProductId)) && activeProducts.length > 0) {
      setTfProductId(activeProducts[0].id);
    }
  }, [activeProducts, adjProductId, tfProductId]);

  useEffect(() => {
    if ((!fromBranch || !branches.some(b => b.id === fromBranch)) && branches.length > 0) {
      setFromBranch(branches[0].id);
    }
    if ((!toBranch || !branches.some(b => b.id === toBranch)) && branches.length > 0) {
      setToBranch(branches[1]?.id || branches[0].id);
    }
  }, [branches, fromBranch, toBranch]);

  const {
    totalStockUnits,
    totalCostValuation,
    totalRetailValuation,
    potentialProfit,
    lowStockItems,
    outOfStockItems,
  } = useMemo(() => {
    let units = 0;
    let cost = 0;
    let retail = 0;
    const low: Product[] = [];
    const out: Product[] = [];
    for (let i = 0; i < activeProducts.length; i++) {
      const p = activeProducts[i];
      units += p.currentStock;
      cost += p.currentStock * p.purchasePrice;
      retail += p.currentStock * p.salePrice;
      if (p.currentStock <= 0) out.push(p);
      else if (p.currentStock <= p.minStockAlert) low.push(p);
    }
    return {
      totalStockUnits: units,
      totalCostValuation: cost,
      totalRetailValuation: retail,
      potentialProfit: retail - cost,
      lowStockItems: low,
      outOfStockItems: out,
    };
  }, [activeProducts]);

  const displayedProducts = useMemo(() => {
    if (filterType === 'low') return lowStockItems;
    if (filterType === 'out') return outOfStockItems;
    return activeProducts;
  }, [filterType, activeProducts, lowStockItems, outOfStockItems]);

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingAdj) return;
    if (!adjProductId || adjQty === '' || adjQty === 0) {
      feedback.showWarning(bi('Invalid Adjustment', 'অবৈধ সমন্বয়'), bi('Please select a product and enter a non-zero quantity.', 'একটি পণ্য নির্বাচন করুন এবং শূন্য বাদে সঠিক পরিমাণ লিখুন।'));
      return;
    }
    const prod = activeProducts.find(p => p.id === adjProductId);
    if (!prod) {
      feedback.showWarning(bi('Invalid Product', 'অবৈধ পণ্য'), bi('Please select a valid active product.', 'একটি বৈধ সক্রিয় পণ্য নির্বাচন করুন।'));
      return;
    }
    if (prod.currentStock + Number(adjQty) < 0) {
      feedback.showWarning(
        bi('Insufficient Stock', 'অপর্যাপ্ত স্টক'),
        bi(
          `Resulting stock cannot be negative! Current stock of '${prod.name}' is ${prod.currentStock} ${prod.unit}.`,
          `সমন্বয়ের পর স্টক ঋণাত্মক হতে পারবে না! '${prod.name}'-এর বর্তমান স্টক ${formatNum(prod.currentStock)} ${prod.unit}।`
        )
      );
      return;
    }

    setIsSubmittingAdj(true);
    const toastId = `stock_adj_${prod.id}`;
    feedback.showLoading(
      bi('Updating inventory...', 'মজুদ আপডেট হচ্ছে...'),
      bi(
        `Adjusting ${prod.name} (${Number(adjQty) > 0 ? `+${adjQty}` : adjQty} ${prod.unit})`,
        `${prod.name} সমন্বয় হচ্ছে (${Number(adjQty) > 0 ? `+${formatNum(Number(adjQty))}` : formatNum(Number(adjQty))} ${prod.unit})`
      ),
      toastId
    );
    try {
      await adjustStock(adjProductId, Number(adjQty), adjReason, adjNote);
      setShowAdjustmentModal(false);
      setAdjQty('');
      setAdjNote('');
      feedback.showSuccess(bi('Stock Updated!', 'স্টক আপডেট হয়েছে!'), bi(`${prod.name} inventory adjusted cleanly.`, `${prod.name}-এর মজুদ সফলভাবে সমন্বয় হয়েছে।`), toastId);
    } catch (err: any) {
      feedback.showError(bi('Stock adjustment failed', 'স্টক সমন্বয় ব্যর্থ'), err?.message || bi('Database error', 'ডাটাবেজ ত্রুটি'), { id: toastId });
    } finally {
      setIsSubmittingAdj(false);
    }
  };

  const handleTransferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingTransfer) return;
    if (branches.length < 2) {
      feedback.showWarning(bi('Branch Transfer Unavailable', 'শাখা স্থানান্তর অনুপলব্ধ'), bi('At least 2 branches are required to transfer stock between locations.', 'দুটি শাখার মধ্যে স্টক স্থানান্তরের জন্য কমপক্ষে ২টি শাখা প্রয়োজন।'));
      return;
    }
    if (!tfProductId || tfQty === '' || Number(tfQty) <= 0 || !fromBranch || !toBranch || fromBranch === toBranch) {
      feedback.showWarning(bi('Invalid Transfer', 'অবৈধ স্থানান্তর'), bi('Please select a valid product, positive quantity, and two different branches.', 'বৈধ পণ্য, ধনাত্মক পরিমাণ এবং দুটি ভিন্ন শাখা নির্বাচন করুন।'));
      return;
    }

    const prod = activeProducts.find(p => p.id === tfProductId);
    setIsSubmittingTransfer(true);
    const toastId = `stock_transfer_${tfProductId}`;
    feedback.showLoading(
      bi('Transferring stock...', 'স্টক স্থানান্তর হচ্ছে...'),
      prod
        ? bi(`Moving ${tfQty} ${prod.unit} of ${prod.name}`, `${prod.name}-এর ${formatNum(Number(tfQty))} ${prod.unit} স্থানান্তর হচ্ছে`)
        : bi('Updating branch inventory', 'শাখার মজুদ আপডেট হচ্ছে'),
      toastId
    );
    try {
      await transferStock(tfProductId, Number(tfQty), fromBranch, toBranch, tfNote);
      setShowTransferModal(false);
      setTfQty('');
      setTfNote('');
      feedback.showSuccess(bi('Branch Transfer Complete', 'শাখা স্থানান্তর সম্পন্ন'), bi('Inventory transferred between branches cleanly.', 'শাখাসমূহের মধ্যে মজুদ সফলভাবে স্থানান্তর হয়েছে।'), toastId);
    } catch (err: any) {
      feedback.showError(bi('Branch transfer failed', 'শাখা স্থানান্তর ব্যর্থ'), err?.message || bi('Database error', 'ডাটাবেজ ত্রুটি'), { id: toastId });
    } finally {
      setIsSubmittingTransfer(false);
    }
  };

  const handleExportCSV = () => {
    if (activeProducts.length === 0) {
      feedback.showWarning(bi('Nothing to export', 'এক্সপোর্ট করার কিছু নেই'), bi('No active products found in inventory.', 'মজুদে কোনো সক্রিয় পণ্য পাওয়া যায়নি।'));
      return;
    }
    const rows: (string | number)[][] = [
      ['Product Name', 'SKU', 'Category', 'Unit', 'Stock Qty', 'Purchase Price', 'Total Cost Valuation', 'Sale Price', 'Total Retail Value'],
      ...activeProducts.map(p => [
        p.name,
        p.code,
        p.category,
        p.unit,
        p.currentStock,
        p.purchasePrice,
        p.currentStock * p.purchasePrice,
        p.salePrice,
        p.currentStock * p.salePrice,
      ]),
    ];
    exportToCSV(`amar-dokan-stock-valuation-${Date.now()}`, rows);
    feedback.showSuccess(bi('CSV Exported', 'CSV এক্সপোর্ট সম্পন্ন'), bi(`Exported stock valuation for ${activeProducts.length} products.`, `${formatNum(activeProducts.length)}টি পণ্যের স্টক মূল্যায়ন এক্সপোর্ট হয়েছে।`));
  };

  return (
    <div className="space-y-4">
      <PageHeader
        moduleId="inventory"
        breadcrumbs={[
          { label: bi('Overview', 'ওভারভিউ') },
          { label: bi('Inventory & Valuation', 'মজুদ ও মূল্যায়ন') },
        ]}
        title={bi('Inventory & Stock Valuation', 'মজুদ ও স্টক মূল্যায়ন')}
        subtitle={bi(
          'Real-time branch stock balances, valuation, adjustments, and transfers',
          'শাখাভিত্তিক তাৎক্ষণিক স্টক ব্যালেন্স, মূল্যায়ন, সমন্বয় ও স্থানান্তর'
        )}
        actions={
          <>
            <ActionButton
              variant="accent"
              size="sm"
              onClick={() => setIsStockScannerOpen(true)}
              title={bi('Scan barcode or QR to inspect product stock', 'স্টক দেখতে বারকোড বা QR স্ক্যান করুন')}
              icon={<ScanLine className="w-3.5 h-3.5" />}
            >
              {bi('Scan to Check Stock', 'স্টক স্ক্যান করুন')}
            </ActionButton>
            <ActionButton
              variant="outline"
              size="sm"
              onClick={() => setShowAdjustmentModal(true)}
              title={bi('Adjust stock count for damaged, lost, or audited items', 'নষ্ট, হারানো বা অডিটকৃত পণ্যের স্টক সমন্বয় করুন')}
              icon={<ArrowDownUp className="w-3.5 h-3.5" />}
            >
              {bi('Stock Adjust', 'স্টক সমন্বয়')}
            </ActionButton>
            <ActionButton
              variant="outline"
              size="sm"
              onClick={() => setShowTransferModal(true)}
              title={bi('Transfer stock between branches', 'শাখাসমূহের মধ্যে স্টক স্থানান্তর করুন')}
              icon={<GitFork className="w-3.5 h-3.5" />}
            >
              {bi('Branch Transfer', 'শাখা স্থানান্তর')}
            </ActionButton>
            <ActionButton
              variant="secondary"
              size="sm"
              onClick={handleExportCSV}
              title={bi('Export stock valuation table to CSV', 'স্টক মূল্যায়ন তালিকা CSV-তে এক্সপোর্ট করুন')}
              icon={<Download className="w-3.5 h-3.5" />}
            >
              {bi('Export', 'এক্সপোর্ট')}
            </ActionButton>
          </>
        }
      />

      {/* Valuation KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiCard
          tone="navy"
          moduleId="inventory"
          label={bi('Total Stock Units', 'মোট স্টক ইউনিট')}
          value={formatNum(totalStockUnits)}
          subtext={`${formatNum(activeProducts.length)} ${bi('unique products', 'টি একক পণ্য')}`}
        />
        <KpiCard
          tone="primary"
          moduleId="purchases"
          label={bi('Total Cost Value', 'মোট ক্রয় মূল্য')}
          value={formatMoney(totalCostValuation)}
          subtext={bi('Invested inventory capital', 'মজুদে বিনিয়োগকৃত মূলধন')}
        />
        <KpiCard
          tone="success"
          moduleId="sales"
          label={bi('Total Retail Value', 'মোট খুচরা মূল্য')}
          value={formatMoney(totalRetailValuation)}
          subtext={bi('Potential sales turnover', 'সম্ভাব্য বিক্রয় মূল্য')}
        />
        <KpiCard
          tone="cyan"
          moduleId="reports"
          label={bi('Potential Margin', 'সম্ভাব্য মুনাফা')}
          value={formatMoney(potentialProfit)}
          subtext={bi('Gross expected margin', 'প্রত্যাশিত মোট মুনাফা')}
        />
      </div>

      {/* View Switcher & Stock Status Filters */}
      <div className="ptv-card p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <FilterChipGroup
          value={activeTab}
          onChange={setActiveTab}
          options={[
            { id: 'stock', label: bi('Inventory Table', 'মজুদ তালিকা') },
            { id: 'movements', label: bi('Stock Movements', 'স্টক চলাচল') },
          ]}
        />

        {activeTab === 'stock' && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setFilterType('all')}
              className={`px-3 py-1.5 min-h-[34px] rounded-[8px] border font-semibold transition-colors cursor-pointer ${
                filterType === 'all'
                  ? 'bg-[#1D4ED8] text-white border-[#1D4ED8] shadow-xs'
                  : 'bg-white dark:bg-[#101B3F] text-[#475569] dark:text-slate-300 border-[#DCE6F5] dark:border-[#243B70] hover:bg-[#EFF6FF] hover:border-[#BFDBFE]'
              }`}
            >
              {bi('All', 'সব')}
            </button>
            <button
              type="button"
              onClick={() => setFilterType('low')}
              className={`px-3 py-1.5 min-h-[34px] rounded-[8px] border font-semibold flex items-center gap-1 transition-colors cursor-pointer ${
                filterType === 'low'
                  ? 'bg-amber-600 text-white border-amber-600 shadow-xs'
                  : 'bg-white dark:bg-[#101B3F] text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-700/50 hover:bg-amber-50'
              }`}
            >
              <span>{bi('Low Stock', 'কম স্টক')}</span>
              <span className="font-bold font-mono-num">({formatNum(lowStockItems.length)})</span>
            </button>
            <button
              type="button"
              onClick={() => setFilterType('out')}
              className={`px-3 py-1.5 min-h-[34px] rounded-[8px] border font-semibold flex items-center gap-1 transition-colors cursor-pointer ${
                filterType === 'out'
                  ? 'bg-rose-600 text-white border-rose-600 shadow-xs'
                  : 'bg-white dark:bg-[#101B3F] text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-700/50 hover:bg-rose-50'
              }`}
            >
              <span>{bi('Out', 'শেষ')}</span>
              <span className="font-bold font-mono-num">({formatNum(outOfStockItems.length)})</span>
            </button>
          </div>
        )}
      </div>

      {/* Main Stock View: Mobile Cards + Tablet/Desktop Table */}
      {activeTab === 'stock' ? (
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          {/* Mobile Card View */}
          <div className="md:hidden divide-y divide-slate-100">
            {displayedProducts.map(p => {
              const isOut = p.currentStock <= 0;
              const isLow = p.currentStock > 0 && p.currentStock <= p.minStockAlert;
              const valuation = p.currentStock * p.purchasePrice;
              return (
                <div key={`mob-${p.id}`} className="p-3.5 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2.5">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ProductThumbnail src={resolveProductImage(p)} alt={p.name} size="xs" />
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 truncate">{p.name}</div>
                        <div className="text-[11px] font-mono text-slate-500">{p.code}</div>
                      </div>
                    </div>
                    <span
                      className={`shrink-0 text-[10px] font-semibold px-2 py-0.5 rounded-md ${
                        isOut ? 'bg-rose-50 text-rose-700' : isLow ? 'bg-amber-50 text-amber-700' : 'bg-emerald-50 text-emerald-700'
                      }`}
                    >
                      {isOut ? bi('Out of Stock', 'স্টক শেষ') : isLow ? bi('Low Stock', 'কম স্টক') : bi('Normal', 'স্বাভাবিক')}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100">
                    <div>
                      <span className="block text-[10px] text-slate-500">{bi('Stock', 'স্টক')}</span>
                      <span className="font-mono-num font-bold text-slate-900">
                        {formatNum(p.currentStock)} {p.unit}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[10px] text-slate-500">{bi('Unit Cost', 'একক ক্রয়')}</span>
                      <span className="font-mono-num font-semibold text-slate-700">
                        {formatMoney(p.purchasePrice)}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="block text-[10px] text-slate-500">{bi('Valuation', 'মূল্যায়ন')}</span>
                      <span className="font-mono-num font-bold text-slate-900">
                        {formatMoney(valuation)}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Tablet & Desktop Table View */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-semibold">{bi('Product', 'পণ্য')}</th>
                  <th className="px-4 py-3 font-semibold">{bi('Code', 'কোড')}</th>
                  <th className="px-4 py-3 font-semibold text-center">{bi('Current Stock', 'বর্তমান স্টক')}</th>
                  <th className="px-4 py-3 font-semibold text-center">{bi('Min Alert', 'সতর্কতা সীমা')}</th>
                  <th className="px-4 py-3 font-semibold text-right">{bi('Cost', 'ক্রয়মূল্য')}</th>
                  <th className="px-4 py-3 font-semibold text-right">{bi('Cost Valuation', 'ক্রয় মূল্যায়ন')}</th>
                  <th className="px-4 py-3 font-semibold">{bi('Status', 'অবস্থা')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {displayedProducts.map(p => {
                  const isOut = p.currentStock <= 0;
                  const isLow = p.currentStock > 0 && p.currentStock <= p.minStockAlert;
                  const valuation = p.currentStock * p.purchasePrice;

                  return (
                    <tr key={p.id} className="hover:bg-slate-50/80 transition-colors">
                      <td className="px-4 py-3 font-semibold text-slate-900">
                        <div className="flex items-center gap-2.5">
                          <ProductThumbnail
                            src={resolveProductImage(p)}
                            alt={p.name}
                            size="xs"
                          />
                          <div className="min-w-0">
                            <span className="block truncate">{p.name}</span>
                            {p.hasVariants && (
                              <div className="text-[10px] text-slate-500 font-normal">
                                {p.variants?.map(v => `${v.color} ${v.size} (${formatNum(v.stock)})`).join(', ')}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-600">{p.code}</td>
                      <td className="px-4 py-3 text-center font-mono-num font-bold text-slate-900">
                        {formatNum(p.currentStock)} {p.unit}
                      </td>
                      <td className="px-4 py-3 text-center font-mono-num text-slate-500">
                        {formatNum(p.minStockAlert)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num text-slate-600">
                        {formatMoney(p.purchasePrice)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num font-bold text-slate-900">
                        {formatMoney(valuation)}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${
                            isOut
                              ? 'bg-rose-50 text-rose-700'
                              : isLow
                              ? 'bg-amber-50 text-amber-700'
                              : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {isOut ? bi('Out of Stock', 'স্টক শেষ') : isLow ? bi('Low Stock', 'কম স্টক') : bi('Normal', 'স্বাভাবিক')}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* Stock Movements Audit Log: Mobile Cards + Tablet/Desktop Table */
        <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="md:hidden divide-y divide-slate-100">
            {stockMovements.map(sm => (
              <div key={`mob-${sm.id}`} className="p-3.5 space-y-1.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 truncate">{sm.productName}</div>
                    <div className="text-[11px] text-slate-500 capitalize">
                      {formatDate(sm.date)} · {formatMovementType(sm.type)}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span className={`font-mono-num font-bold block ${sm.quantity >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {sm.quantity >= 0 ? `+${formatNum(sm.quantity)}` : formatNum(sm.quantity)}
                    </span>
                    <span className="text-[10px] text-slate-500 font-mono-num">
                      {bi('Bal', 'ব্যালেন্স')}: {formatNum(sm.newStock)}
                    </span>
                  </div>
                </div>
                {(sm.reference || sm.note) && (
                  <p className="text-[11px] text-slate-600 truncate">
                    {sm.reference ? `${sm.reference} · ` : ''}{sm.note}
                  </p>
                )}
              </div>
            ))}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="px-4 py-3 font-semibold">{bi('Date', 'তারিখ')}</th>
                  <th className="px-4 py-3 font-semibold">{bi('Product', 'পণ্য')}</th>
                  <th className="px-4 py-3 font-semibold">{bi('Type', 'ধরন')}</th>
                  <th className="px-4 py-3 font-semibold text-center">{bi('Quantity', 'পরিমাণ')}</th>
                  <th className="px-4 py-3 font-semibold text-center">{bi('Balance', 'ব্যালেন্স')}</th>
                  <th className="px-4 py-3 font-semibold">{bi('Reference & Note', 'রেফারেন্স ও নোট')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {stockMovements.map(sm => (
                  <tr key={sm.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                      {formatDate(sm.date)}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-900">{sm.productName}</td>
                    <td className="px-4 py-3 capitalize">
                      <span className="font-medium text-slate-700">{formatMovementType(sm.type)}</span>
                    </td>
                    <td className="px-4 py-3 text-center font-mono-num font-bold">
                      <span className={sm.quantity >= 0 ? 'text-emerald-700' : 'text-rose-700'}>
                        {sm.quantity >= 0 ? `+${formatNum(sm.quantity)}` : formatNum(sm.quantity)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center font-mono-num font-semibold text-slate-800">
                      {formatNum(sm.newStock)}
                    </td>
                    <td className="px-4 py-3 text-slate-600">
                      {sm.reference && <span className="font-mono text-[11px] font-semibold text-slate-800 block">{sm.reference}</span>}
                      <span className="text-[11px]">{sm.note}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Stock Adjustment Modal */}
      {showAdjustmentModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <form
            onSubmit={handleAdjustSubmit}
            className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b pb-2">
              <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                <ArrowDownUp className="w-4 h-4 text-emerald-600" />
                <span>{bi('Stock Adjustment', 'স্টক সমন্বয়')}</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowAdjustmentModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">{bi('Select Product *', 'পণ্য নির্বাচন করুন *')}</label>
                <select
                  aria-label={bi('Select Product', 'পণ্য নির্বাচন')}
                  value={adjProductId}
                  onChange={(e) => setAdjProductId(e.target.value)}
                  className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                >
                  {activeProducts.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({bi('Current Stock', 'বর্তমান স্টক')}: {formatNum(p.currentStock)} {p.unit})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {bi('Adjustment Qty (+ or -) *', 'সমন্বয় পরিমাণ (+ বা -) *')}
                </label>
                <input
                  type="number"
                  required
                  value={adjQty}
                  onChange={(e) => setAdjQty(e.target.value === '' ? '' : Number(e.target.value))}
                  placeholder={bi('e.g. -2 or 5', 'যেমন: -২ বা ৫')}
                  className="w-full p-2 border border-slate-200 rounded-lg font-mono-num"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">{bi('Reason *', 'কারণ *')}</label>
                <select
                  aria-label={bi('Reason', 'কারণ')}
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value as any)}
                  className="w-full p-2 border border-slate-200 rounded-lg bg-white capitalize"
                >
                  <option value="damaged">{bi('Damaged', 'নষ্ট/ক্ষতিগ্রস্ত')}</option>
                  <option value="expired">{bi('Expired', 'মেয়াদোত্তীর্ণ')}</option>
                  <option value="lost">{bi('Lost', 'হারানো')}</option>
                  <option value="inventory_correction">{bi('Inventory Correction', 'মজুদ সংশোধন')}</option>
                  <option value="sample">{bi('Sample', 'নমুনা')}</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">{bi('Note', 'নোট')}</label>
                <input
                  type="text"
                  value={adjNote}
                  onChange={(e) => setAdjNote(e.target.value)}
                  placeholder={bi('Enter reason in detail', 'বিস্তারিত কারণ লিখুন')}
                  className="w-full p-2 border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={() => setShowAdjustmentModal(false)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                {bi('Cancel', 'বাতিল')}
              </button>
              <button
                type="submit"
                disabled={isSubmittingAdj}
                className="px-4 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg cursor-pointer"
              >
                {isSubmittingAdj ? bi('Saving...', 'সংরক্ষণ হচ্ছে...') : bi('Confirm Adjustment', 'সমন্বয় নিশ্চিত করুন')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Stock Transfer Modal */}
      {showTransferModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <form
            onSubmit={handleTransferSubmit}
            className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b pb-2">
              <h3 className="font-bold text-sm text-slate-900 flex items-center gap-2">
                <GitFork className="w-4 h-4 text-emerald-600" />
                <span>{bi('Branch Stock Transfer', 'শাখা স্টক স্থানান্তর')}</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowTransferModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">{bi('Product *', 'পণ্য *')}</label>
                <select
                  aria-label={bi('Product', 'পণ্য')}
                  value={tfProductId}
                  onChange={(e) => setTfProductId(e.target.value)}
                  className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                >
                  {activeProducts.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({bi('Stock', 'স্টক')}: {formatNum(p.currentStock)} {p.unit})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{bi('From Branch', 'প্রেরক শাখা')}</label>
                  <select
                    aria-label={bi('From Branch', 'প্রেরক শাখা')}
                    value={fromBranch}
                    onChange={(e) => setFromBranch(e.target.value)}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {branches.map(b => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{bi('To Branch', 'গ্রাহক শাখা')}</label>
                  <select
                    aria-label={bi('To Branch', 'গ্রাহক শাখা')}
                    value={toBranch}
                    onChange={(e) => setToBranch(e.target.value)}
                    className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                  >
                    {branches.map(b => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">{bi('Transfer Qty *', 'স্থানান্তর পরিমাণ *')}</label>
                <input
                  type="number"
                  required
                  min="1"
                  value={tfQty}
                  onChange={(e) => setTfQty(e.target.value === '' ? '' : Number(e.target.value))}
                  placeholder={bi('e.g. 10', 'যেমন: ১০')}
                  className="w-full p-2 border border-slate-200 rounded-lg font-mono-num"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">{bi('Note', 'নোট')}</label>
                <input
                  type="text"
                  value={tfNote}
                  onChange={(e) => setTfNote(e.target.value)}
                  placeholder={bi('Stock transfer per branch request', 'শাখার চাহিদা অনুযায়ী স্টক স্থানান্তর')}
                  className="w-full p-2 border border-slate-200 rounded-lg"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={() => setShowTransferModal(false)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                {bi('Cancel', 'বাতিল')}
              </button>
              <button
                type="submit"
                disabled={isSubmittingTransfer}
                className="px-4 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg cursor-pointer"
              >
                {isSubmittingTransfer ? bi('Transferring...', 'স্থানান্তর হচ্ছে...') : bi('Confirm Transfer', 'স্থানান্তর নিশ্চিত করুন')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Read-Only Stock Verification Scanner Modal */}
      <ScannerModal
        isOpen={isStockScannerOpen}
        mode="stock_check"
        products={activeProducts}
        activeBranchId={activeBranchId}
        currencyLanguage={language}
        onClose={() => setIsStockScannerOpen(false)}
        onOpenProductDetails={prod => setScannedDetailProduct(prod)}
      />

      <ProductDetailGalleryModal
        product={scannedDetailProduct}
        showcaseMode={isSalesmanOrCashierRole(currentUserRole)}
        canManagePhotos={false}
        onClose={() => setScannedDetailProduct(null)}
        onManagePhotos={() => {}}
      />
    </div>
  );
};
