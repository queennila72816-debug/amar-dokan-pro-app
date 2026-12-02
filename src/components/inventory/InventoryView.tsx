import React, { useEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { StockAdjustment, Product } from '../../types';
import { formatCurrency, formatDate, exportToCSV, toBnNumber } from '../../utils/formatters';
import { ProductThumbnail } from '../common/ProductThumbnail';
import { resolveProductImage } from '../../utils/productImageResolver';
import { ScannerModal } from '../scanner/ScannerModal';
import { ProductDetailGalleryModal } from '../catalog/ProductDetailGalleryModal';
import { isSalesmanOrCashierRole } from '../../utils/rbacDefaults';
import { Module2DIcon } from '../icons/Protiva2DIcons';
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
  const { products, branches, stockMovements, adjustStock, transferStock, settings, activeBranchId, currentUserRole } = useApp();
  const feedback = useActionFeedback();
  const isBn = false;
  const lang = settings.language;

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
  const activeProducts = products.filter(p => p.isActive !== false);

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

  const totalStockUnits = activeProducts.reduce((sum, p) => sum + p.currentStock, 0);
  const totalCostValuation = activeProducts.reduce((sum, p) => sum + (p.currentStock * p.purchasePrice), 0);
  const totalRetailValuation = activeProducts.reduce((sum, p) => sum + (p.currentStock * p.salePrice), 0);
  const potentialProfit = totalRetailValuation - totalCostValuation;

  const lowStockItems = activeProducts.filter(p => p.currentStock > 0 && p.currentStock <= p.minStockAlert);
  const outOfStockItems = activeProducts.filter(p => p.currentStock <= 0);

  const displayedProducts = activeProducts.filter(p => {
    if (filterType === 'low') return p.currentStock > 0 && p.currentStock <= p.minStockAlert;
    if (filterType === 'out') return p.currentStock <= 0;
    return true;
  });

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingAdj) return;
    if (!adjProductId || adjQty === '' || adjQty === 0) {
      feedback.showWarning('Invalid Adjustment', 'Please select a product and enter a non-zero quantity.');
      return;
    }
    const prod = activeProducts.find(p => p.id === adjProductId);
    if (!prod) {
      feedback.showWarning('Invalid Product', 'Please select a valid active product.');
      return;
    }
    if (prod.currentStock + Number(adjQty) < 0) {
      feedback.showWarning(
        'Insufficient Stock',
        `Resulting stock cannot be negative! Current stock of '${prod.name}' is ${prod.currentStock} ${prod.unit}.`
      );
      return;
    }

    setIsSubmittingAdj(true);
    const toastId = `stock_adj_${prod.id}`;
    feedback.showLoading('Updating inventory...', `Adjusting ${prod.name} (${Number(adjQty) > 0 ? `+${adjQty}` : adjQty} ${prod.unit})`, toastId);
    try {
      await adjustStock(adjProductId, Number(adjQty), adjReason, adjNote);
      setShowAdjustmentModal(false);
      setAdjQty('');
      setAdjNote('');
      feedback.showSuccess('Stock Updated!', `${prod.name} inventory adjusted cleanly.`, toastId);
    } catch (err: any) {
      feedback.showError('Stock adjustment failed', err?.message || 'Database error', { id: toastId });
    } finally {
      setIsSubmittingAdj(false);
    }
  };

  const handleTransferSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingTransfer) return;
    if (branches.length < 2) {
      feedback.showWarning('Branch Transfer Unavailable', 'At least 2 branches are required to transfer stock between locations.');
      return;
    }
    if (!tfProductId || tfQty === '' || Number(tfQty) <= 0 || !fromBranch || !toBranch || fromBranch === toBranch) {
      feedback.showWarning('Invalid Transfer', 'Please select a valid product, positive quantity, and two different branches.');
      return;
    }

    const prod = activeProducts.find(p => p.id === tfProductId);
    setIsSubmittingTransfer(true);
    const toastId = `stock_transfer_${tfProductId}`;
    feedback.showLoading('Transferring stock...', prod ? `Moving ${tfQty} ${prod.unit} of ${prod.name}` : 'Updating branch inventory', toastId);
    try {
      await transferStock(tfProductId, Number(tfQty), fromBranch, toBranch, tfNote);
      setShowTransferModal(false);
      setTfQty('');
      setTfNote('');
      feedback.showSuccess('Branch Transfer Complete', 'Inventory transferred between branches cleanly.', toastId);
    } catch (err: any) {
      feedback.showError('Branch transfer failed', err?.message || 'Database error', { id: toastId });
    } finally {
      setIsSubmittingTransfer(false);
    }
  };

  const handleExportCSV = () => {
    if (activeProducts.length === 0) {
      feedback.showWarning('Nothing to export', 'No active products found in inventory.');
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
    feedback.showSuccess('CSV Exported', `Exported stock valuation for ${activeProducts.length} products.`);
  };

  return (
    <div className="space-y-4">
      {/* Top Header & Valuation Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs flex items-start justify-between gap-2">
          <div>
            <span className="text-xs text-slate-500 block">{'Total Stock Units'}</span>
            <span className="text-xl md:text-2xl font-bold font-mono-num text-slate-900 mt-1 block">
              {toBnNumber(totalStockUnits)}
            </span>
            <span className="text-[11px] text-slate-500 mt-0.5 block">
              {toBnNumber(activeProducts.length)} {'unique products'}
            </span>
          </div>
          <Module2DIcon moduleId="inventory" size={34} />
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs flex items-start justify-between gap-2">
          <div>
            <span className="text-xs text-slate-500 block">{'Total Cost Value'}</span>
            <span className="text-xl md:text-2xl font-bold font-mono-num text-slate-900 mt-1 block">
              {formatCurrency(totalCostValuation, lang)}
            </span>
            <span className="text-[11px] text-slate-500 mt-0.5 block">
              {'Invested inventory capital'}
            </span>
          </div>
          <Module2DIcon moduleId="purchases" size={34} />
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs flex items-start justify-between gap-2">
          <div>
            <span className="text-xs text-slate-500 block">{'Total Retail Value'}</span>
            <span className="text-xl md:text-2xl font-bold font-mono-num text-emerald-700 mt-1 block">
              {formatCurrency(totalRetailValuation, lang)}
            </span>
            <span className="text-[11px] text-emerald-600 mt-0.5 block">
              {'Potential sales turnover'}
            </span>
          </div>
          <Module2DIcon moduleId="sales" size={34} />
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs flex items-start justify-between gap-2">
          <div>
            <span className="text-xs text-slate-500 block">{'Potential Margin'}</span>
            <span className="text-xl md:text-2xl font-bold font-mono-num text-emerald-600 mt-1 block">
              {formatCurrency(potentialProfit, lang)}
            </span>
            <span className="text-[11px] text-slate-500 mt-0.5 block">
              {'Gross expected margin'}
            </span>
          </div>
          <Module2DIcon moduleId="reports" size={34} />
        </div>
      </div>

      {/* Action Bar */}
      <div className="bg-white rounded-xl border border-slate-200 p-3 shadow-xs flex flex-wrap items-center justify-between gap-3 text-xs">
        {/* View Switcher */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200">
            <button
              onClick={() => setActiveTab('stock')}
              className={`px-3 py-1.5 min-h-[36px] rounded-md font-semibold border transition-colors cursor-pointer ${
                activeTab === 'stock'
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                  : 'border-transparent text-slate-600 hover:bg-emerald-50 hover:text-emerald-700'
              }`}
            >
              {'Inventory Table'}
            </button>
            <button
              onClick={() => setActiveTab('movements')}
              className={`px-3 py-1.5 min-h-[36px] rounded-md font-semibold border transition-colors cursor-pointer ${
                activeTab === 'movements'
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                  : 'border-transparent text-slate-600 hover:bg-emerald-50 hover:text-emerald-700'
              }`}
            >
              {'Stock Movements'}
            </button>
          </div>

          {activeTab === 'stock' && (
            <div className="flex flex-wrap items-center gap-1">
              <button
                onClick={() => setFilterType('all')}
                className={`px-2.5 py-1.5 min-h-[36px] rounded-md border font-semibold transition-colors cursor-pointer ${
                  filterType === 'all'
                    ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-emerald-50 hover:border-emerald-300'
                }`}
              >
                {'All'}
              </button>
              <button
                onClick={() => setFilterType('low')}
                className={`px-2.5 py-1 rounded-md border flex items-center gap-1 ${
                  filterType === 'low' ? 'bg-amber-600 text-white border-amber-600' : 'bg-white text-amber-700 border-amber-200'
                }`}
              >
                <span>{'Low Stock'}</span>
                <span className="font-bold">({toBnNumber(lowStockItems.length)})</span>
              </button>
              <button
                onClick={() => setFilterType('out')}
                className={`px-2.5 py-1 rounded-md border flex items-center gap-1 ${
                  filterType === 'out' ? 'bg-rose-600 text-white border-rose-600' : 'bg-white text-rose-700 border-rose-200'
                }`}
              >
                <span>{'Out'}</span>
                <span className="font-bold">({toBnNumber(outOfStockItems.length)})</span>
              </button>
            </div>
          )}
        </div>

        {/* Buttons: Scan Stock Check, Adjust, Transfer, Export */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setIsStockScannerOpen(true)}
            title="Scan barcode or QR to inspect product stock"
            className="flex items-center gap-1.5 px-3 py-1.5 text-white bg-[#087F8C] hover:bg-[#066974] active:scale-95 rounded-lg font-bold transition-all cursor-pointer shadow-xs"
          >
            <ScanLine className="w-3.5 h-3.5" />
            <span>{'Scan to Check Stock'}</span>
          </button>
          <button
            onClick={() => setShowAdjustmentModal(true)}
            title="Adjust stock count for damaged, lost, or audited items"
            className="flex items-center gap-1.5 px-3 py-1.5 text-slate-700 bg-slate-100 hover:bg-slate-200 active:scale-95 rounded-lg border border-slate-200 font-semibold transition-all cursor-pointer"
          >
            <ArrowDownUp className="w-3.5 h-3.5 text-slate-600" />
            <span>{'Stock Adjust'}</span>
          </button>
          <button
            onClick={() => setShowTransferModal(true)}
            title="Transfer stock between branches"
            className="flex items-center gap-1.5 px-3 py-1.5 text-slate-700 bg-slate-100 hover:bg-slate-200 active:scale-95 rounded-lg border border-slate-200 font-semibold transition-all cursor-pointer"
          >
            <GitFork className="w-3.5 h-3.5 text-slate-600" />
            <span>{'Branch Transfer'}</span>
          </button>
          <button
            onClick={handleExportCSV}
            title="Export stock valuation table to CSV"
            className="flex items-center gap-1.5 px-3 py-1.5 text-slate-700 bg-slate-100 hover:bg-slate-200 active:scale-95 rounded-lg border border-slate-200 font-semibold transition-all cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-slate-600" />
            <span>{'Export'}</span>
          </button>
        </div>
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
                      {isOut ? 'Out of Stock' : isLow ? 'Low Stock' : 'Normal'}
                    </span>
                  </div>
                  <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-100">
                    <div>
                      <span className="block text-[10px] text-slate-500">Stock</span>
                      <span className="font-mono-num font-bold text-slate-900">
                        {toBnNumber(p.currentStock)} {p.unit}
                      </span>
                    </div>
                    <div>
                      <span className="block text-[10px] text-slate-500">Unit Cost</span>
                      <span className="font-mono-num font-semibold text-slate-700">
                        {formatCurrency(p.purchasePrice, lang)}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="block text-[10px] text-slate-500">Valuation</span>
                      <span className="font-mono-num font-bold text-slate-900">
                        {formatCurrency(valuation, lang)}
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
                  <th className="px-4 py-3 font-semibold">{'Product'}</th>
                  <th className="px-4 py-3 font-semibold">{'Code'}</th>
                  <th className="px-4 py-3 font-semibold text-center">{'Current Stock'}</th>
                  <th className="px-4 py-3 font-semibold text-center">{'Min Alert'}</th>
                  <th className="px-4 py-3 font-semibold text-right">{'Cost'}</th>
                  <th className="px-4 py-3 font-semibold text-right">{'Cost Valuation'}</th>
                  <th className="px-4 py-3 font-semibold">{'Status'}</th>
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
                                {p.variants?.map(v => `${v.color} ${v.size} (${v.stock})`).join(', ')}
                              </div>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-600">{p.code}</td>
                      <td className="px-4 py-3 text-center font-mono-num font-bold text-slate-900">
                        {toBnNumber(p.currentStock)} {p.unit}
                      </td>
                      <td className="px-4 py-3 text-center font-mono-num text-slate-500">
                        {toBnNumber(p.minStockAlert)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num text-slate-600">
                        {formatCurrency(p.purchasePrice, lang)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono-num font-bold text-slate-900">
                        {formatCurrency(valuation, lang)}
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
                          {isOut ? ('Out of Stock') : isLow ? ('Low Stock') : ('Normal')}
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
                      {formatDate(sm.date, lang)} · {sm.type.replace('_', ' ')}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span className={`font-mono-num font-bold block ${sm.quantity >= 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                      {sm.quantity >= 0 ? `+${toBnNumber(sm.quantity)}` : toBnNumber(sm.quantity)}
                    </span>
                    <span className="text-[10px] text-slate-500 font-mono-num">
                      Bal: {toBnNumber(sm.newStock)}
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
                  <th className="px-4 py-3 font-semibold">{'Date'}</th>
                  <th className="px-4 py-3 font-semibold">{'Product'}</th>
                  <th className="px-4 py-3 font-semibold">{'Type'}</th>
                  <th className="px-4 py-3 font-semibold text-center">{'Quantity'}</th>
                  <th className="px-4 py-3 font-semibold text-center">{'Balance'}</th>
                  <th className="px-4 py-3 font-semibold">{'Reference & Note'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {stockMovements.map(sm => (
                  <tr key={sm.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                      {formatDate(sm.date, lang)}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-900">{sm.productName}</td>
                    <td className="px-4 py-3 capitalize">
                      <span className="font-medium text-slate-700">{sm.type.replace('_', ' ')}</span>
                    </td>
                    <td className="px-4 py-3 text-center font-mono-num font-bold">
                      <span className={sm.quantity >= 0 ? 'text-emerald-700' : 'text-rose-700'}>
                        {sm.quantity >= 0 ? `+${toBnNumber(sm.quantity)}` : toBnNumber(sm.quantity)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-center font-mono-num font-semibold text-slate-800">
                      {toBnNumber(sm.newStock)}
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
                <span>{'Stock Adjustment'}</span>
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
                <label className="block font-medium text-slate-700 mb-1">{'Select Product *'}</label>
                <select
                  aria-label={'Select Product'}
                  value={adjProductId}
                  onChange={(e) => setAdjProductId(e.target.value)}
                  className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                >
                  {activeProducts.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name} (Current Stock: {p.currentStock} {p.unit})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {'Adjustment Qty (+ or -) *'}
                </label>
                <input
                  type="number"
                  required
                  value={adjQty}
                  onChange={(e) => setAdjQty(e.target.value === '' ? '' : Number(e.target.value))}
                  placeholder="e.g. -2 or 5"
                  className="w-full p-2 border border-slate-200 rounded-lg font-mono-num"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">{'Reason *'}</label>
                <select
                  aria-label={'Reason'}
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value as any)}
                  className="w-full p-2 border border-slate-200 rounded-lg bg-white capitalize"
                >
                  <option value="damaged">{'Damaged'}</option>
                  <option value="expired">{'Expired'}</option>
                  <option value="lost">{'Lost'}</option>
                  <option value="inventory_correction">{'Inventory Correction'}</option>
                  <option value="sample">{'Sample'}</option>
                </select>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">{'Note'}</label>
                <input
                  type="text"
                  value={adjNote}
                  onChange={(e) => setAdjNote(e.target.value)}
                  placeholder="Enter reason in detail"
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
                {'Cancel'}
              </button>
              <button
                type="submit"
                disabled={isSubmittingAdj}
                className="px-4 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg cursor-pointer"
              >
                {isSubmittingAdj ? 'Saving...' : 'Confirm Adjustment'}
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
                <span>{'Branch Stock Transfer'}</span>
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
                <label className="block font-medium text-slate-700 mb-1">{'Product *'}</label>
                <select
                  aria-label={'Product'}
                  value={tfProductId}
                  onChange={(e) => setTfProductId(e.target.value)}
                  className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                >
                  {activeProducts.map(p => (
                    <option key={p.id} value={p.id}>
                      {p.name} (Stock: {p.currentStock} {p.unit})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{'From Branch'}</label>
                  <select
                    aria-label={'From Branch'}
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
                  <label className="block font-medium text-slate-700 mb-1">{'To Branch'}</label>
                  <select
                    aria-label={'To Branch'}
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
                <label className="block font-medium text-slate-700 mb-1">{'Transfer Qty *'}</label>
                <input
                  type="number"
                  required
                  min="1"
                  value={tfQty}
                  onChange={(e) => setTfQty(e.target.value === '' ? '' : Number(e.target.value))}
                  placeholder="e.g. 10"
                  className="w-full p-2 border border-slate-200 rounded-lg font-mono-num"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">{'Note'}</label>
                <input
                  type="text"
                  value={tfNote}
                  onChange={(e) => setTfNote(e.target.value)}
                  placeholder="Stock transfer per branch request"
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
                {'Cancel'}
              </button>
              <button
                type="submit"
                disabled={isSubmittingTransfer}
                className="px-4 py-1.5 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg cursor-pointer"
              >
                {isSubmittingTransfer ? 'Transferring...' : 'Confirm Transfer'}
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
        currencyLanguage={lang}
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
