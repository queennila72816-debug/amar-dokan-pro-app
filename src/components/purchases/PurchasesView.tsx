import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { resolveBusinessProfile } from '../../config/appIdentity';
import { Purchase, PurchaseItem, PaymentMethod } from '../../types';
import { useTranslation } from '../../i18n';
import { formatCurrency, formatDate } from '../../utils/formatters';
import { getShopLogo, printPurchaseOrder } from '../../utils/printEngine';
import { ComboboxOption, SearchableCombobox } from '../common/SearchableCombobox';
import { ProductThumbnail } from '../common/ProductThumbnail';
import { resolveProductImage } from '../../utils/productImageResolver';
import { speakVoiceEvent } from '../../utils/voiceAssistant';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import {
  Truck,
  Plus,
  Search,
  Trash2,
  X,
  Eye,
  Printer,
  Edit2,
} from 'lucide-react';

interface PurchasesViewProps {
  isAddModalOpen?: boolean;
  onCloseAddModal?: () => void;
}

export const PurchasesView: React.FC<PurchasesViewProps> = ({ isAddModalOpen: propIsAddModalOpen, onCloseAddModal: propOnCloseAddModal }) => {
  const { purchases, suppliers, products, recordPurchase, updatePurchase, deletePurchase, isAdmin, settings, branches, activeBranchId, hasPermission } = useApp();
  const feedback = useActionFeedback();
  const { language: lang, bi, formatNum, formatMoney, paymentLabel } = useTranslation();
  const canEditPurchase = isAdmin || hasPermission('purchase_management', 'edit');
  const canDeletePurchase = isAdmin || hasPermission('purchase_management', 'delete');
  const activeBranch = branches.find(b => b.id === activeBranchId) || branches[0];
  const biz = resolveBusinessProfile(settings, activeBranch);
  const shopLogo = getShopLogo(settings);

  const [searchQuery, setSearchQuery] = useState('');
  const [isModalOpen, setIsModalOpen] = useState(propIsAddModalOpen || false);
  const [editingPurchase, setEditingPurchase] = useState<Purchase | null>(null);
  const [isSubmittingPurchase, setIsSubmittingPurchase] = useState(false);
  const [selectedPurchase, setSelectedPurchase] = useState<Purchase | null>(null);
  const [purchaseToDelete, setPurchaseToDelete] = useState<Purchase | null>(null);
  const [isDeletingPurchase, setIsDeletingPurchase] = useState(false);

  React.useEffect(() => {
    if (propIsAddModalOpen === true) {
      handleOpenAdd();
    } else if (propIsAddModalOpen === false) {
      setIsModalOpen(false);
    }
  }, [propIsAddModalOpen]);

  const closeModal = () => {
    setIsModalOpen(false);
    setEditingPurchase(null);
    if (propOnCloseAddModal) propOnCloseAddModal();
  };

  // Purchase Form State
  const activeProducts = useMemo(
    () => products.filter(p => p.isActive !== false),
    [products]
  );
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id || '');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [items, setItems] = useState<PurchaseItem[]>([
    {
      productId: activeProducts[0]?.id || '',
      productName: activeProducts[0]?.name || '',
      quantity: 10,
      purchasePrice: activeProducts[0]?.purchasePrice || 500,
      total: (activeProducts[0]?.purchasePrice || 500) * 10,
    },
  ]);

  useEffect(() => {
    if (!supplierId && suppliers.length > 0) {
      setSupplierId(suppliers[0].id);
    }
  }, [suppliers, supplierId]);

  useEffect(() => {
    if (activeProducts.length > 0 && items.length === 1 && !items[0].productId) {
      const first = activeProducts[0];
      setItems([
        {
          productId: first.id,
          productName: first.name,
          quantity: 10,
          purchasePrice: first.purchasePrice,
          total: first.purchasePrice * 10,
        },
      ]);
    }
  }, [activeProducts, items]);

  const supplierOptions = useMemo<ComboboxOption[]>(
    () =>
      suppliers.map(s => ({
        id: s.id,
        label: s.company
          ? s.name && s.name !== s.company
            ? `${s.company} (${s.name})`
            : s.company
          : s.name,
        sublabel: s.mobile ? `${bi('Phone', 'মোবাইল')}: ${s.mobile}` : undefined,
        badge: `${bi('Due', 'বকেয়া')}: ${formatMoney(s.currentDue)}`,
        searchText: [s.company, s.name, s.mobile, s.email].filter(Boolean).join(' '),
      })),
    [suppliers, bi, formatMoney]
  );

  const productOptions = useMemo<ComboboxOption[]>(
    () =>
      activeProducts.map(p => ({
        id: p.id,
        label: p.name,
        sublabel: [p.code ? `SKU: ${p.code}` : '', p.category || '', p.brand || '']
          .filter(Boolean)
          .join(' · '),
        badge: `${bi('Stock', 'স্টক')}: ${formatNum(p.currentStock)} | ${formatMoney(p.purchasePrice)}`,
        searchText: [p.name, p.code, p.barcode, p.category, p.brand]
          .filter(Boolean)
          .join(' '),
      })),
    [activeProducts, bi, formatNum, formatMoney]
  );

  const [discount, setDiscount] = useState<number>(0);
  const [transportCost, setTransportCost] = useState<number>(0);
  const [loadingCost, setLoadingCost] = useState<number>(0);
  const [packagingCost, setPackagingCost] = useState<number>(0);
  const [otherCost, setOtherCost] = useState<number>(0);
  const [paidAmount, setPaidAmount] = useState<number | ''>('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [notes, setNotes] = useState('');

  // Landed Cost & Total Calculations
  const totalDirectCosts = Math.max(0, transportCost || 0) + Math.max(0, loadingCost || 0) + Math.max(0, packagingCost || 0) + Math.max(0, otherCost || 0);
  const totalQuantity = items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
  const subtotal = items.reduce((sum, item) => sum + item.total, 0);
  const total = Math.max(0, subtotal - Math.max(0, discount || 0) + totalDirectCosts);
  const landedCost = subtotal + totalDirectCosts;
  const landedCostPerUnit = totalQuantity > 0 ? (landedCost / totalQuantity) : 0;
  const effectivePaid = paidAmount === '' ? total : Math.max(0, Number(paidAmount) || 0);
  const due = Math.max(0, total - effectivePaid);

  const handleOpenAdd = () => {
    setEditingPurchase(null);
    setSupplierId(suppliers[0]?.id || '');
    setInvoiceNumber(`BILL-${Math.floor(1000 + Math.random() * 9000)}`);
    if (activeProducts.length > 0) {
      setItems([
        {
          productId: activeProducts[0].id,
          productName: activeProducts[0].name,
          quantity: 10,
          purchasePrice: activeProducts[0].purchasePrice,
          total: activeProducts[0].purchasePrice * 10,
        },
      ]);
    }
    setDiscount(0);
    setTransportCost(0);
    setLoadingCost(0);
    setPackagingCost(0);
    setOtherCost(0);
    setPaidAmount('');
    setPaymentMethod('cash');
    setNotes('');
    setIsModalOpen(true);
  };

  const handleOpenEdit = (purchase: Purchase) => {
    setEditingPurchase(purchase);
    setSupplierId(purchase.supplierId || suppliers[0]?.id || '');
    setInvoiceNumber(purchase.invoiceNumber);
    setItems(
      purchase.items.map(it => ({
        ...it,
      }))
    );
    setDiscount(purchase.discount || 0);
    setTransportCost(purchase.transportCost || 0);
    setLoadingCost(purchase.loadingCost || 0);
    setPackagingCost(purchase.packagingCost || 0);
    setOtherCost(purchase.otherCost || 0);
    setPaidAmount(purchase.paid);
    setPaymentMethod(purchase.paymentMethod);
    setNotes(purchase.notes || '');
    setIsModalOpen(true);
  };

  const handleItemChange = (index: number, field: 'productId' | 'quantity' | 'purchasePrice', value: any) => {
    setItems(prev => {
      const updated = [...prev];
      const item = { ...updated[index] };

      if (field === 'productId') {
        const prod = products.find(p => p.id === value);
        if (prod) {
          item.productId = prod.id;
          item.productName = prod.name;
          item.purchasePrice = prod.purchasePrice;
          item.total = prod.purchasePrice * item.quantity;
        }
      } else if (field === 'quantity') {
        item.quantity = Number(value) || 0;
        item.total = item.quantity * item.purchasePrice;
      } else if (field === 'purchasePrice') {
        item.purchasePrice = Number(value) || 0;
        item.total = item.quantity * item.purchasePrice;
      }

      updated[index] = item;
      return updated;
    });
  };

  const addItemRow = () => {
    const firstProd = activeProducts[0] || products[0];
    if (!firstProd) return;
    setItems(prev => [
      ...prev,
      {
        productId: firstProd.id,
        productName: firstProd.name,
        quantity: 5,
        purchasePrice: firstProd.purchasePrice,
        total: firstProd.purchasePrice * 5,
      },
    ]);
  };

  const removeItemRow = (index: number) => {
    if (items.length <= 1) return;
    setItems(prev => prev.filter((_, idx) => idx !== index));
  };

  const handleSubmitPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmittingPurchase || !supplierId || items.length === 0) {
      if (!supplierId) feedback.showWarning(bi('Supplier Required', 'সরবরাহকারী নির্বাচন করুন'), bi('Please select a supplier!', 'দয়া করে একজন সরবরাহকারী নির্বাচন করুন!'));
      return;
    }

    const supp = suppliers.find(s => s.id === supplierId);
    if (!supp) {
      feedback.showWarning(bi('Invalid Supplier', 'অবৈধ সরবরাহকারী'), bi('Selected supplier was not found.', 'নির্বাচিত সরবরাহকারী খুঁজে পাওয়া যায়নি।'));
      return;
    }

    const invalidItem = items.find(it => !it.productId || Number(it.quantity) <= 0 || Number(it.purchasePrice) < 0);
    if (invalidItem) {
      feedback.showWarning(
        bi('Invalid Purchase Line', 'ক্রয় লাইন সঠিক নয়'),
        bi('Each purchase item must have a valid product, quantity >= 1, and non-negative unit price.', 'প্রতিটি ক্রয় আইটেমে সঠিক পণ্য, পরিমাণ কমপক্ষে ১ এবং বৈধ মূল্য থাকতে হবে।')
      );
      return;
    }

    setIsSubmittingPurchase(true);
    const toastId = editingPurchase ? `purchase_update_${editingPurchase.id}` : 'purchase_create';
    feedback.showLoading(
      editingPurchase ? bi('Updating purchase...', 'ক্রয় আপডেট হচ্ছে...') : bi('Saving purchase...', 'ক্রয় সংরক্ষণ হচ্ছে...'),
      bi(
        `Updating stock & supplier ledger for ${supp.company || supp.name}`,
        `${supp.company || supp.name}-এর স্টক ও লেজার আপডেট হচ্ছে`
      ),
      toastId
    );
    const payload = {
      invoiceNumber: invoiceNumber.trim() || undefined,
      supplierId: supp.id,
      supplierName: supp.company || supp.name,
      items: items.map(it => ({
        ...it,
        landedCostPerUnit:
          totalQuantity > 0
            ? Math.round((((it.quantity * it.purchasePrice) + ((it.quantity / totalQuantity) * totalDirectCosts)) / it.quantity) * 100) / 100
            : it.purchasePrice,
      })),
      subtotal,
      discount: discount || 0,
      transportCost: transportCost || 0,
      loadingCost: loadingCost || 0,
      packagingCost: packagingCost || 0,
      otherCost: otherCost || 0,
      total,
      paid: effectivePaid,
      due,
      paymentMethod,
      branchId: editingPurchase?.branchId || activeBranchId,
      notes,
    };

    try {
      if (editingPurchase) {
        await updatePurchase(editingPurchase.id, {
          ...payload,
          invoiceNumber: payload.invoiceNumber || editingPurchase.invoiceNumber,
        });
        feedback.showSuccess(
          bi('Purchase Updated', 'ক্রয় আপডেট সম্পন্ন'),
          bi(
            `Purchase order for ${supp.company || supp.name} updated cleanly.`,
            `${supp.company || supp.name}-এর ক্রয় অর্ডার সফলভাবে আপডেট হয়েছে।`
          ),
          toastId
        );
      } else {
        await recordPurchase(payload);
        feedback.showSuccess(
          bi('Purchase Recorded!', 'ক্রয় সংরক্ষিত হয়েছে!'),
          bi('Inventory stock & supplier balance updated.', 'স্টক এবং সরবরাহকারীর ব্যালেন্স আপডেট হয়েছে।'),
          toastId
        );
      }
      speakVoiceEvent('purchase_success', { followUpEvent: 'stock_updated' });
      closeModal();
    } catch (err: any) {
      const msg = err?.message || bi('Database transaction error', 'ডাটাবেস ট্রানজেকশন ত্রুটি');
      feedback.showError(bi('Failed to save purchase', 'ক্রয় সংরক্ষণ ব্যর্থ'), msg, { id: toastId });
    } finally {
      setIsSubmittingPurchase(false);
    }
  };

  const filteredPurchases = purchases.filter(p =>
    p.invoiceNumber.toLowerCase().includes(searchQuery.toLowerCase()) ||
    p.supplierName.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="space-y-4">
      {/* Top Header */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Module2DIcon moduleId="purchases" size="header" />
          <div>
            <h2 className="text-lg font-bold text-slate-900 tracking-tight">
              {bi('Purchase Invoices', 'ক্রয় ইনভয়েস')}
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              {bi(
                'Receiving purchases automatically increments stock & logs supplier dues',
                'ক্রয় গ্রহণ করলে স্বয়ংক্রিয়ভাবে স্টক বাড়ে এবং সরবরাহকারীর বকেয়া হিসাব যুক্ত হয়'
              )}
            </p>
          </div>
        </div>

        <button
          onClick={handleOpenAdd}
          className="flex items-center gap-2 px-3.5 py-2 text-xs md:text-sm font-semibold text-white bg-[#4169E1] hover:brightness-110 rounded-[10px] shadow-xs transition-all self-start md:self-auto cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>{bi('New Purchase', 'নতুন ক্রয়')}</span>
        </button>
      </div>

      {/* Filter Bar */}
      <div className="bg-white rounded-xl border border-slate-200 p-3 shadow-xs flex items-center gap-2 text-xs">
        <div className="relative flex-1">
          <Search className="w-4 h-4 absolute left-3 top-2 text-slate-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={bi('Search invoice or supplier...', 'ইনভয়েস বা সরবরাহকারী খুঁজুন...')}
            className="w-full pl-9 pr-3 py-1.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-1 focus:ring-emerald-500 bg-slate-50/50"
          />
        </div>
      </div>

      {/* Purchases: Mobile Cards + Tablet/Desktop Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-xs overflow-hidden">
        {/* Mobile Card View */}
        <div className="md:hidden divide-y divide-slate-100">
          {filteredPurchases.map(purchase => (
            <div key={`mob-${purchase.id}`} className="p-3.5 space-y-2.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-mono font-bold text-slate-900">{purchase.invoiceNumber}</div>
                  <div className="font-semibold text-slate-800 truncate mt-0.5">{purchase.supplierName}</div>
                  <div className="text-[11px] text-slate-500">
                    {formatDate(purchase.date, lang)} · {formatNum(purchase.items.length)} {bi('items', 'আইটেম')} · <span>{paymentLabel(purchase.paymentMethod)}</span>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <span className="font-mono-num font-bold text-sm text-slate-900 block">
                    {formatCurrency(purchase.total, lang)}
                  </span>
                  {purchase.due > 0 && (
                    <span className="font-mono-num text-[11px] font-bold text-rose-700">
                      {bi('Due', 'বকেয়া')}: {formatCurrency(purchase.due, lang)}
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center justify-end gap-1.5 pt-2 border-t border-slate-100">
                <button
                  onClick={() => setSelectedPurchase(purchase)}
                  className="min-h-[38px] px-3 inline-flex items-center gap-1 text-slate-700 bg-slate-100 rounded-lg font-semibold cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>{bi('View', 'দেখুন')}</span>
                </button>
                {canEditPurchase && (
                  <button
                    onClick={() => handleOpenEdit(purchase)}
                    className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center text-slate-700 bg-slate-100 rounded-lg cursor-pointer"
                    aria-label={`${bi('Edit purchase', 'ক্রয় সম্পাদনা')} ${purchase.invoiceNumber}`}
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                )}
                {canDeletePurchase && (
                  <button
                    onClick={() => setPurchaseToDelete(purchase)}
                    className="min-w-[38px] min-h-[38px] inline-flex items-center justify-center text-rose-600 bg-rose-50 border border-rose-200 rounded-lg cursor-pointer"
                    aria-label={`${bi('Delete purchase', 'ক্রয় মুছুন')} ${purchase.invoiceNumber}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
          {filteredPurchases.length === 0 && (
            <div className="py-10 text-center text-slate-400 text-xs">
              {bi('No purchase records found.', 'কোনো ক্রয় রেকর্ড পাওয়া যায়নি।')}
            </div>
          )}
        </div>

        {/* Tablet & Desktop Table View */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-semibold">{bi('Invoice #', 'ইনভয়েস নং')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Date', 'তারিখ')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Supplier', 'সরবরাহকারী')}</th>
                <th className="px-4 py-3 font-semibold text-center">{bi('Items', 'আইটেম')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Total', 'মোট')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Paid', 'পরিশোধিত')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Due', 'বকেয়া')}</th>
                <th className="px-4 py-3 font-semibold">{bi('Method', 'মাধ্যম')}</th>
                <th className="px-4 py-3 font-semibold text-right">{bi('Actions', 'কার্যক্রম')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredPurchases.map(purchase => (
                <tr key={purchase.id} className="hover:bg-slate-50/80 transition-colors">
                  <td className="px-4 py-3 font-mono font-bold text-slate-900">
                    {purchase.invoiceNumber}
                  </td>
                  <td className="px-4 py-3 text-slate-600 whitespace-nowrap">
                    {formatDate(purchase.date, lang)}
                  </td>
                  <td className="px-4 py-3 font-medium text-slate-900">
                    {purchase.supplierName}
                  </td>
                  <td className="px-4 py-3 text-center font-mono-num text-slate-700">
                    {formatNum(purchase.items.length)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num font-bold text-slate-900">
                    {formatCurrency(purchase.total, lang)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num text-emerald-700 font-semibold">
                    {formatCurrency(purchase.paid, lang)}
                  </td>
                  <td className="px-4 py-3 text-right font-mono-num font-bold">
                    <span className={purchase.due > 0 ? 'text-rose-700' : 'text-slate-400'}>
                      {purchase.due > 0 ? formatCurrency(purchase.due, lang) : '—'}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-slate-700">
                    {paymentLabel(purchase.paymentMethod)}
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        onClick={() => setSelectedPurchase(purchase)}
                        className="flex items-center gap-1 px-2 py-1 text-slate-700 bg-slate-100 hover:bg-slate-200 active:scale-95 rounded font-medium transition-all cursor-pointer"
                        title={bi('View Bill Details', 'বিলের বিস্তারিত দেখুন')}
                        aria-label={`${bi('View purchase', 'ক্রয় দেখুন')} ${purchase.invoiceNumber}`}
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>{bi('View', 'দেখুন')}</span>
                      </button>

                      {canEditPurchase && (
                        <button
                          onClick={() => handleOpenEdit(purchase)}
                          className="p-1 text-slate-500 hover:text-[#4169E1] hover:bg-indigo-50 active:scale-95 rounded transition-all cursor-pointer"
                          title={bi('Edit Purchase Bill', 'ক্রয় বিল সম্পাদনা করুন')}
                          aria-label={`${bi('Edit purchase', 'ক্রয় সম্পাদনা')} ${purchase.invoiceNumber}`}
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {canDeletePurchase && (
                        <button
                          onClick={() => setPurchaseToDelete(purchase)}
                          className="p-1 text-rose-500 hover:text-rose-700 hover:bg-rose-50 active:scale-95 rounded transition-all cursor-pointer"
                          title={bi('Delete Purchase (Authorized Only)', 'ক্রয় মুছুন (অনুমোদিত মাত্র)')}
                          aria-label={`${bi('Delete purchase', 'ক্রয় মুছুন')} ${purchase.invoiceNumber}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}

              {filteredPurchases.length === 0 && (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-slate-400 text-xs">
                    {bi('No purchase records found.', 'কোনো ক্রয় রেকর্ড পাওয়া যায়নি।')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* New Purchase Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-2xl overflow-hidden my-auto">
            <div className="p-4 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
              <h3 className="font-bold text-sm md:text-base text-slate-900 flex items-center gap-2">
                <Truck className="w-5 h-5 text-[#4169E1]" />
                <span>{editingPurchase ? bi('Edit Purchase Order', 'ক্রয় অর্ডার সম্পাদনা') : bi('New Purchase Order', 'নতুন ক্রয় অর্ডার')}</span>
              </h3>
              <button
                onClick={closeModal}
                className="text-slate-400 hover:text-slate-600 p-1 rounded-md cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSubmitPurchase} className="p-5 space-y-4 max-h-[75vh] overflow-y-auto text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">{bi('Supplier *', 'সরবরাহকারী *')}</label>
                  <SearchableCombobox
                    ariaLabel={bi('Select Supplier', 'সরবরাহকারী নির্বাচন')}
                    options={supplierOptions}
                    value={supplierId}
                    onChange={setSupplierId}
                    placeholder={bi('Type to search supplier...', 'সরবরাহকারী খুঁজতে লিখুন...')}
                    emptyMessage={bi('No matching suppliers found', 'কোনো মিল থাকা সরবরাহকারী পাওয়া যায়নি')}
                    size="md"
                  />
                </div>

                <div>
                  <label className="block font-medium text-slate-700 mb-1">{bi('Bill / Invoice #', 'বিল / ইনভয়েস নং')}</label>
                  <input
                    type="text"
                    value={invoiceNumber}
                    onChange={(e) => setInvoiceNumber(e.target.value)}
                    placeholder="BILL-001"
                    className="w-full p-2 border border-slate-200 rounded-lg font-mono"
                  />
                </div>
              </div>

              {/* Items Table */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                <div className="flex items-center justify-between pb-1 border-b">
                  <span className="font-bold text-slate-800">{bi('Purchase Items', 'ক্রয়ের পণ্যসমূহ')}</span>
                  <button
                    type="button"
                    onClick={addItemRow}
                    className="text-xs font-semibold text-emerald-700 hover:underline flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{bi('+ Add Item', '+ আইটেম যোগ করুন')}</span>
                  </button>
                </div>

                <div className="space-y-2">
                  {items.map((item, idx) => {
                    const matchedProd = products.find(p => p.id === item.productId);
                    const thumbSrc =
                      item.imageUrl ||
                      resolveProductImage(matchedProd, {
                        colorId: item.colorId,
                        variantId: item.variantId,
                        colorName: item.colorName,
                      });
                    return (
                      <div key={idx} className="grid grid-cols-12 gap-2 items-center bg-white p-2 rounded-lg border border-slate-200">
                        <div className="col-span-12 sm:col-span-5 flex items-center gap-2 min-w-0">
                          <ProductThumbnail
                            src={thumbSrc}
                            alt={item.productName || 'Product'}
                            size="xs"
                          />
                          <div className="flex-1 min-w-0">
                            <SearchableCombobox
                              ariaLabel={bi('Select Product', 'পণ্য নির্বাচন')}
                              options={productOptions}
                              value={item.productId}
                              onChange={(selectedProdId) => handleItemChange(idx, 'productId', selectedProdId)}
                              placeholder={bi('Type to search product...', 'পণ্য খুঁজতে লিখুন...')}
                              emptyMessage={bi('No matching products found', 'কোনো মিল থাকা পণ্য পাওয়া যায়নি')}
                              size="sm"
                            />
                          </div>
                        </div>

                      <div className="col-span-4 sm:col-span-2">
                        <input
                          type="number"
                          min="1"
                          placeholder={bi('Qty', 'পরিমাণ')}
                          value={item.quantity}
                          onChange={(e) => handleItemChange(idx, 'quantity', e.target.value)}
                          className="w-full p-1.5 border border-slate-200 rounded text-xs font-mono-num text-center"
                        />
                      </div>

                      <div className="col-span-4 sm:col-span-2">
                        <input
                          type="number"
                          min="0"
                          placeholder={bi('Rate', 'দর')}
                          value={item.purchasePrice}
                          onChange={(e) => handleItemChange(idx, 'purchasePrice', e.target.value)}
                          className="w-full p-1.5 border border-slate-200 rounded text-xs font-mono-num text-right"
                        />
                      </div>

                      <div className="col-span-3 sm:col-span-2 text-right font-mono-num font-bold text-slate-900">
                        {formatCurrency(item.total, lang)}
                      </div>

                      <div className="col-span-1 text-right sm:text-center">
                        {items.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeItemRow(idx)}
                            className="text-rose-500 hover:text-rose-700"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    );
                  })}
                </div>
              </div>

              {/* Direct Purchase Costs Breakdown & Discount */}
              <div className="space-y-2">
                <span className="text-[11px] font-bold text-slate-800 block">
                  {bi('Direct Purchase Costs (Landed Cost Allocation)', 'সরাসরি ক্রয় খরচ (ল্যান্ডেড কস্ট বিভাজন)')}
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2">
                  <div>
                    <label className="block text-[10px] font-medium text-slate-600 mb-1">{bi('Discount (৳)', 'ছাড় (৳)')}</label>
                    <input
                      type="number"
                      min="0"
                      value={discount || ''}
                      onChange={(e) => setDiscount(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full p-1.5 border border-slate-200 rounded font-mono-num text-right"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-medium text-slate-600 mb-1">{bi('Transport Cost (৳)', 'পরিবহন খরচ (৳)')}</label>
                    <input
                      type="number"
                      min="0"
                      value={transportCost || ''}
                      onChange={(e) => setTransportCost(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full p-1.5 border border-slate-200 rounded font-mono-num text-right"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-medium text-slate-600 mb-1">{bi('Loading/Unloading (৳)', 'লোডিং/আনলোডিং (৳)')}</label>
                    <input
                      type="number"
                      min="0"
                      value={loadingCost || ''}
                      onChange={(e) => setLoadingCost(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full p-1.5 border border-slate-200 rounded font-mono-num text-right"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-medium text-slate-600 mb-1">{bi('Packaging/Tags (৳)', 'প্যাকেজিং/ট্যাগ (৳)')}</label>
                    <input
                      type="number"
                      min="0"
                      value={packagingCost || ''}
                      onChange={(e) => setPackagingCost(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full p-1.5 border border-slate-200 rounded font-mono-num text-right"
                    />
                  </div>
                  <div>
                    <label className="block text-[10px] font-medium text-slate-600 mb-1">{bi('Other Costs (৳)', 'অন্যান্য খরচ (৳)')}</label>
                    <input
                      type="number"
                      min="0"
                      value={otherCost || ''}
                      onChange={(e) => setOtherCost(Math.max(0, Number(e.target.value) || 0))}
                      className="w-full p-1.5 border border-slate-200 rounded font-mono-num text-right"
                    />
                  </div>
                </div>

                {/* Landed Cost Breakdown Alert Box */}
                <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div>
                    <span className="font-bold text-emerald-900 block">
                      {bi('Total Landed Batch Cost', 'মোট ল্যান্ডেড ব্যাচ খরচ')}: {formatCurrency(landedCost, lang)}
                    </span>
                    <span className="text-[10px] text-emerald-700">
                      {bi('Base items', 'মূল পণ্য')} ({formatMoney(subtotal)}) + {bi('Direct costs', 'সরাসরি খরচ')} ({formatMoney(totalDirectCosts)})
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] text-slate-500 uppercase block font-semibold">{bi('Landed Cost / Piece', 'প্রতি পিস ল্যান্ডেড খরচ')}</span>
                    <span className="font-mono-num font-bold text-sm text-emerald-800">
                      ৳{formatNum(landedCostPerUnit.toFixed(2))}
                    </span>
                  </div>
                </div>
              </div>

              {/* Payment Row */}
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
                <div className="flex justify-between items-center text-sm font-bold text-slate-900">
                  <span>{bi('Total Payable:', 'মোট প্রদেয়:')}</span>
                  <span className="font-mono-num text-emerald-800 text-base">{formatCurrency(total, lang)}</span>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-200">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">{bi('Paid Amount *', 'পরিশোধিত টাকা *')}</label>
                    <input
                      type="number"
                      min="0"
                      value={paidAmount}
                      onChange={(e) => setPaidAmount(e.target.value === '' ? '' : Math.max(0, Number(e.target.value) || 0))}
                      placeholder={total.toString()}
                      className="w-full p-2 border border-slate-200 rounded-lg font-mono-num font-bold bg-white"
                    />
                  </div>

                  <div>
                    <label className="block font-medium text-slate-700 mb-1">{bi('Payment Method', 'পেমেন্ট মাধ্যম')}</label>
                    <select
                      aria-label={bi('Payment Method', 'পেমেন্ট মাধ্যম')}
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value as any)}
                      className="w-full p-2 border border-slate-200 rounded-lg bg-white"
                    >
                      <option value="cash">{paymentLabel('cash')}</option>
                      <option value="bank">{paymentLabel('bank')}</option>
                      <option value="bkash">{paymentLabel('bkash')}</option>
                    </select>
                  </div>
                </div>

                {due > 0 && (
                  <div className="flex justify-between text-xs font-bold text-rose-700 bg-rose-50 p-2 rounded-lg">
                    <span>{bi('Pending Due:', 'বাকি বকেয়া:')}</span>
                    <span className="font-mono-num">{formatCurrency(due, lang)}</span>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t">
                <button
                  type="button"
                  onClick={closeModal}
                  className="px-4 py-2 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-lg"
                >
                  {bi('Cancel', 'বাতিল')}
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingPurchase}
                  className="px-5 py-2 text-xs font-bold text-white bg-[#4169E1] hover:brightness-110 disabled:opacity-50 rounded-[10px] shadow-xs transition-all cursor-pointer"
                >
                  {isSubmittingPurchase
                    ? bi('Saving...', 'সংরক্ষণ হচ্ছে...')
                    : editingPurchase
                    ? bi('Update Purchase', 'ক্রয় আপডেট করুন')
                    : bi('Confirm Purchase', 'ক্রয় নিশ্চিত করুন')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* View Purchase Modal */}
      {selectedPurchase && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-xl border border-slate-200 w-full max-w-lg max-h-[90dvh] overflow-y-auto my-auto p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between border-b pb-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-emerald-100 flex items-center justify-center text-emerald-600">
                  <Truck className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">
                    {bi('Purchase Bill Details', 'ক্রয় বিলের বিস্তারিত')}
                  </h3>
                  <span className="text-[11px] text-slate-500 font-mono">
                    {selectedPurchase.invoiceNumber} · {selectedPurchase.supplierName}
                  </span>
                </div>
              </div>
              <button
                onClick={() => setSelectedPurchase(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Business Identity Header */}
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-start gap-3 text-xs">
              {shopLogo && (
                <img
                  src={shopLogo}
                  alt={biz.shopName}
                  className="h-10 max-w-[80px] object-contain shrink-0"
                />
              )}
              <div className="min-w-0">
                <div className="font-bold text-slate-900 text-sm">{biz.shopName}</div>
                {biz.branchName && (
                  <div className="text-[11px] font-semibold text-emerald-700">{bi('Branch', 'শাখা')}: {biz.branchName}</div>
                )}
                {biz.address && <div className="text-[11px] text-slate-600">{biz.address}</div>}
                <div className="text-[11px] text-slate-600">
                  {bi('Phone', 'ফোন')}: {biz.mobile || '-'}
                  {biz.vatRegistrationNo ? ` · BIN: ${biz.vatRegistrationNo}` : ''}
                </div>
              </div>
            </div>

            <div className="space-y-3 text-xs">
              <div className="flex justify-between text-slate-600">
                <span>{bi('Date', 'তারিখ')}:</span>
                <span className="font-medium text-slate-900">{formatDate(selectedPurchase.date, lang)}</span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>{bi('Payment Method', 'পেমেন্ট মাধ্যম')}:</span>
                <span className="font-medium text-slate-900">{paymentLabel(selectedPurchase.paymentMethod)}</span>
              </div>

              <div className="border rounded-lg overflow-x-auto">
                <table className="w-full min-w-[420px] text-left text-xs">
                  <thead className="bg-slate-50 border-b text-slate-600">
                    <tr>
                      <th className="p-2 font-semibold">{bi('Item', 'পণ্য')}</th>
                      <th className="p-2 font-semibold text-center">{bi('Qty', 'পরিমাণ')}</th>
                      <th className="p-2 font-semibold text-right">{bi('Price', 'দর')}</th>
                      <th className="p-2 font-semibold text-right">{bi('Total', 'মোট')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {selectedPurchase.items.map((item, idx) => {
                      const matchedProd = products.find(p => p.id === item.productId);
                      const thumbSrc =
                        item.imageUrl ||
                        resolveProductImage(matchedProd, {
                          colorId: item.colorId,
                          variantId: item.variantId,
                          colorName: item.colorName,
                        });
                      return (
                        <tr key={idx}>
                          <td className="p-2 font-medium text-slate-900">
                            <div className="flex items-center gap-2">
                              <ProductThumbnail src={thumbSrc} alt={item.productName} size="xs" />
                              <div>
                                <span className="block">{item.productName}</span>
                                {item.variantDetails && (
                                  <span className="text-[10px] text-slate-500">{item.variantDetails}</span>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="p-2 text-center font-mono-num">{formatNum(item.quantity)}</td>
                          <td className="p-2 text-right font-mono-num">{formatCurrency(item.purchasePrice, lang)}</td>
                          <td className="p-2 text-right font-mono-num font-bold">{formatCurrency(item.total, lang)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {(() => {
                const viewDirectCosts =
                  (selectedPurchase.transportCost || 0) +
                  (selectedPurchase.loadingCost || 0) +
                  (selectedPurchase.packagingCost || 0) +
                  (selectedPurchase.otherCost || 0);
                return (
                  <div className="bg-slate-50 p-3 rounded-xl space-y-1.5 border border-slate-200">
                    <div className="flex justify-between text-slate-600">
                      <span>{bi('Items Subtotal', 'পণ্যের উপমোট')}:</span>
                      <span className="font-mono-num">{formatCurrency(selectedPurchase.subtotal, lang)}</span>
                    </div>
                    {selectedPurchase.discount > 0 && (
                      <div className="flex justify-between text-emerald-700">
                        <span>{bi('Discount', 'ছাড়')}:</span>
                        <span className="font-mono-num">-{formatCurrency(selectedPurchase.discount, lang)}</span>
                      </div>
                    )}
                    {viewDirectCosts > 0 && (
                      <div className="flex justify-between text-slate-600">
                        <span>{bi('Direct Costs (Transport/Loading/Packaging)', 'সরাসরি খরচ (পরিবহন/লোডিং/প্যাকেজিং)')}:</span>
                        <span className="font-mono-num">+{formatCurrency(viewDirectCosts, lang)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-slate-900 font-bold pt-1 border-t border-slate-200">
                      <span>{bi('Total Bill', 'মোট বিল')}:</span>
                      <span className="font-mono-num">{formatCurrency(selectedPurchase.total, lang)}</span>
                    </div>
                    <div className="flex justify-between text-emerald-700">
                      <span>{bi('Paid', 'পরিশোধিত')}:</span>
                      <span className="font-mono-num font-bold">{formatCurrency(selectedPurchase.paid, lang)}</span>
                    </div>
                    {selectedPurchase.due > 0 && (
                      <div className="flex justify-between text-rose-700 font-bold">
                        <span>{bi('Due', 'বকেয়া')}:</span>
                        <span className="font-mono-num">{formatCurrency(selectedPurchase.due, lang)}</span>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                onClick={() => {
                  const res = printPurchaseOrder(selectedPurchase, { ...settings, language: lang }, activeBranch);
                  if (res?.opened) {
                    feedback.showInfo(
                      bi('Print dialog opened', 'প্রিন্ট ডায়ালগ খোলা হয়েছে'),
                      `${bi('Purchase Order', 'ক্রয় অর্ডার')} ${selectedPurchase.invoiceNumber}`,
                      'po_print'
                    );
                  } else if (res && !res.cancelled) {
                    feedback.showError(
                      bi('Print failed', 'প্রিন্ট ব্যর্থ হয়েছে'),
                      res.error || bi('Could not open system print dialog.', 'সিস্টেম প্রিন্ট ডায়ালগ খোলা যায়নি।')
                    );
                  }
                }}
                className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 active:scale-95 rounded-lg transition-all cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{bi('Print Purchase Order', 'ক্রয় অর্ডার প্রিন্ট করুন')}</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedPurchase(null)}
                className="px-4 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg"
              >
                {bi('Close', 'বন্ধ করুন')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Purchase Confirmation Modal */}
      {purchaseToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
          <div className="bg-white rounded-2xl shadow-xl border border-rose-200 w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between border-b pb-2">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-rose-100 flex items-center justify-center text-rose-600">
                  <Trash2 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-bold text-sm text-slate-900">
                    {bi('Delete Purchase?', 'ক্রয় মুছে ফেলবেন?')}
                  </h3>
                  <span className="text-[11px] text-slate-500 font-mono">
                    {purchaseToDelete.invoiceNumber} · {purchaseToDelete.supplierName}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPurchaseToDelete(null)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2 text-xs text-slate-700">
              <p className="font-medium text-slate-800">
                {bi(
                  'Are you sure you want to delete this purchase? Related stock, supplier balance and account transactions may be affected.',
                  'আপনি কি নিশ্চিত এই ক্রয়টি মুছে ফেলতে চান? এর ফলে সংশ্লিষ্ট স্টক, সরবরাহকারীর ব্যালেন্স ও অ্যাকাউন্ট লেনদেন প্রভাবিত হতে পারে।'
                )}
              </p>
              <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl space-y-1 text-rose-900 text-[11px]">
                <div className="flex justify-between font-semibold">
                  <span>{bi('Total Amount', 'মোট টাকা')}:</span>
                  <span className="font-mono-num">{formatCurrency(purchaseToDelete.total, lang)}</span>
                </div>
                <div className="flex justify-between text-emerald-800">
                  <span>{bi('Paid to restore to account', 'অ্যাকাউন্টে ফেরতযোগ্য পরিশোধিত অর্থ')}:</span>
                  <span className="font-mono-num">{formatCurrency(purchaseToDelete.paid, lang)}</span>
                </div>
                {purchaseToDelete.due > 0 && (
                  <div className="flex justify-between text-rose-800">
                    <span>{bi('Supplier due reduced', 'সরবরাহকারীর বকেয়া কমবে')}:</span>
                    <span className="font-mono-num">{formatCurrency(purchaseToDelete.due, lang)}</span>
                  </div>
                )}
                <p className="pt-1 text-rose-700 text-[10px]">
                  {bi(
                    '⚠ Purchased items will be deducted from product stock inventory.',
                    '⚠ ক্রয়কৃত পণ্যসমূহ স্টক ইনভেন্টরি থেকে বিয়োগ করা হবে।'
                  )}
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t">
              <button
                type="button"
                disabled={isDeletingPurchase}
                onClick={() => setPurchaseToDelete(null)}
                className="px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg font-medium"
              >
                {bi('Cancel', 'বাতিল')}
              </button>
              <button
                type="button"
                disabled={isDeletingPurchase}
                onClick={async () => {
                  const target = purchaseToDelete;
                  setIsDeletingPurchase(true);
                  const toastId = `delete_purchase_${target.id}`;
                  feedback.showLoading(
                    bi('Deleting purchase...', 'ক্রয় মুছে ফেলা হচ্ছে...'),
                    bi(
                      `Reversing stock & ledger for ${target.invoiceNumber}`,
                      `${target.invoiceNumber}-এর স্টক ও লেজার সমন্বয় হচ্ছে`
                    ),
                    toastId
                  );
                  try {
                    await deletePurchase(target.id);
                    setPurchaseToDelete(null);
                    feedback.showSuccess(
                      bi('Purchase Deleted', 'ক্রয় মুছে ফেলা হয়েছে'),
                      bi(`${target.invoiceNumber} deleted cleanly.`, `${target.invoiceNumber} সফলভাবে মুছে ফেলা হয়েছে।`),
                      toastId
                    );
                  } catch (err: any) {
                    feedback.showError(
                      bi('Failed to delete purchase', 'ক্রয় মুছে ফেলতে ব্যর্থ'),
                      err?.message || bi('Database error', 'ডাটাবেস ত্রুটি'),
                      { id: toastId }
                    );
                  } finally {
                    setIsDeletingPurchase(false);
                  }
                }}
                className="px-4 py-1.5 text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 active:scale-95 disabled:opacity-60 rounded-lg flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{isDeletingPurchase ? bi('Deleting...', 'মুছে ফেলা হচ্ছে...') : bi('Delete Purchase', 'ক্রয় মুছুন')}</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
