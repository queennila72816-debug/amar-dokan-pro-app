import React, { useState } from 'react';
import { InstallmentAgreement, InvoicePaperSize, Sale, ShopSettings } from '../../types';
import { useApp } from '../../context/AppContext';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { APP_IDENTITY, resolveBusinessProfile } from '../../config/appIdentity';
import { formatCurrency, formatDate, formatTime } from '../../utils/formatters';
import {
  getPrinterSettings,
  getShopLogo,
  previewInvoice,
  printInvoice,
  PrintPreviewPayload,
} from '../../utils/printEngine';
import { PrintPreviewModal } from '../printing/PrintPreviewModal';
import { BarcodeSvg } from '../barcodes/BarcodeSvg';
import { ProductThumbnail } from '../common/ProductThumbnail';
import { inferColorHex, resolveProductImage } from '../../utils/productImageResolver';
import { copyTextSafely } from '../../utils/polyfills';
import { speakVoiceEvent } from '../../utils/voiceAssistant';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import {
  Printer,
  Share2,
  X,
  CheckCircle2,
  MessageSquare,
  Eye,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  CalendarClock,
} from 'lucide-react';

interface InvoiceModalProps {
  sale: Sale | null;
  onClose: () => void;
  settings: ShopSettings;
  installmentAgreement?: InstallmentAgreement | null;
  onOpenInstallmentSlip?: () => void;
}

export const InvoiceModal: React.FC<InvoiceModalProps> = ({
  sale,
  onClose,
  settings,
  installmentAgreement,
  onOpenInstallmentSlip,
}) => {
  const { hasPermission, branches, activeBranchId, products } = useApp();
  const feedback = useActionFeedback();
  const canPrintInvoice = hasPermission('invoice_printing', 'print');
  const printerCfg = getPrinterSettings(settings);
  const defaultPaper = printerCfg.invoicePaperSize || settings.invoiceFormat || 'thermal';
  const [format, setFormat] = useState<InvoicePaperSize>(defaultPaper);
  const [copied, setCopied] = useState(false);
  const [isPrinting, setIsPrinting] = useState(false);
  const [printError, setPrintError] = useState<string | null>(null);
  const [previewPayload, setPreviewPayload] = useState<PrintPreviewPayload | null>(null);
  const [expandedComboIds, setExpandedComboIds] = useState<Record<string, boolean>>({});

  if (!sale) return null;

  const toggleComboExpand = (id: string) => {
    setExpandedComboIds(prev => ({ ...prev, [id]: !prev[id] }));
  };

  // Build unified customer-facing display rows (combo packages as single line + regular items)
  const comboInstanceSet = new Set((sale.comboPackages || []).map(p => p.instanceId));
  const regularItems = sale.items.filter(
    it => !it.comboInstanceId || !comboInstanceSet.has(it.comboInstanceId)
  );
  const comboPackages = sale.comboPackages || [];

  const lang = settings.language;
  const activeBranch = branches.find(b => b.id === activeBranchId) || branches[0];
  const biz = resolveBusinessProfile(settings, activeBranch);
  const shopLogo = getShopLogo(settings);
  const effectiveLogo = shopLogo || APP_IDENTITY.symbolPath;
  const showHeaderLogo = printerCfg.invoiceShowHeaderLogo !== false;
  const showBodyWatermark = printerCfg.invoiceShowWatermark !== false;
  const watermarkSize = Math.max(20, Math.min(100, Number(printerCfg.invoiceWatermarkSize ?? 70)));
  const watermarkOpacity = Math.max(2, Math.min(30, Number(printerCfg.invoiceWatermarkOpacity ?? 8)));

  const handlePrint = () => {
    if (!canPrintInvoice) {
      const msg = 'Your role does not have Invoice Printing permission.';
      setPrintError(msg);
      feedback.showWarning('Permission Denied', msg);
      return;
    }
    if (isPrinting) return;
    setPrintError(null);
    setIsPrinting(true);
    try {
      const res = printInvoice(sale, settings, format, activeBranch);
      if (!res.opened && !res.cancelled) {
        const msg = res.error || 'Could not open system print dialog.';
        setPrintError(msg);
        feedback.showError('Invoice Print Failed', msg, { onRetry: handlePrint });
      } else if (res.opened) {
        feedback.showInfo('Print dialog opened', `Invoice ${sale.invoiceNumber}`, 'invoice_print_dialog');
        speakVoiceEvent('invoice_created');
      }
    } catch (err: any) {
      const msg = err?.message || 'Unexpected error while preparing invoice print.';
      setPrintError(msg);
      feedback.showError('Invoice Print Failed', msg, { onRetry: handlePrint });
    } finally {
      setIsPrinting(false);
    }
  };

  const handleOpenPreview = () => {
    setPrintError(null);
    const payload = previewInvoice(sale, settings, format, activeBranch);
    setPreviewPayload(payload);
    feedback.showInfo('Preview ready', `Invoice ${sale.invoiceNumber} (${format.toUpperCase()})`, 'invoice_preview');
    speakVoiceEvent('invoice_created');
  };

  const generateWhatsAppMessage = () => {
    const comboLines = comboPackages.map(
      (pkg, idx) =>
        `${idx + 1}. [Combo] ${pkg.offerName} - ${pkg.quantity} x ৳${pkg.offerUnitPrice} = ৳${pkg.lineTotal} (${pkg.components.map(c => `${c.totalQty}x ${c.productName}`).join(', ')})`
    );
    const regularLines = regularItems.map(
      (item, idx) =>
        `${comboPackages.length + idx + 1}. ${item.productName}${item.variantDetails ? ` (${item.variantDetails})` : ''} - ${item.quantity} x ৳${item.unitPrice} = ৳${item.total}`
    );
    const itemsText = [...comboLines, ...regularLines].join('%0A');

    const message =
      `*${encodeURIComponent(biz.shopName)}*%0A` +
      `Invoice No: ${sale.invoiceNumber}%0A` +
      `Date: ${formatDate(sale.date, 'en')}%0A` +
      `Customer: ${encodeURIComponent(sale.customerName)}%0A` +
      `--------------------------------%0A` +
      `*Items:*%0A${itemsText}%0A` +
      `--------------------------------%0A` +
      `Total: ৳${sale.total}%0A` +
      `Paid: ৳${sale.paid}%0A` +
      `Due: ৳${sale.due}%0A` +
      (sale.due > 0 && sale.dueDate ? `Payment Due Date: ${formatDate(sale.dueDate, 'en')}%0A` : '') +
      `%0AThank you for shopping with us!`;

    const mobileClean = sale.customerMobile?.replace(/[^0-9]/g, '') || '';
    const phoneParam = mobileClean ? `phone=${mobileClean}&` : '';
    window.open(`https://api.whatsapp.com/send?${phoneParam}text=${message}`, '_blank');
  };

  const handleCopySummary = async () => {
    const text = `${biz.shopName} | Invoice: ${sale.invoiceNumber}\nTotal: ৳${sale.total} | Paid: ৳${sale.paid} | Due: ৳${sale.due}\nThank you for shopping with us!`;
    const ok = await copyTextSafely(text);
    if (ok) {
      setCopied(true);
      feedback.showSuccess('Invoice summary copied', `Copied ${sale.invoiceNumber} to clipboard`);
      setTimeout(() => setCopied(false), 2000);
    } else {
      feedback.showWarning('Copy failed', 'Unable to access clipboard. Please copy manually.');
    }
  };

  const packageSavings = comboPackages.reduce((s, p) => s + (Number(p.discountTotal ?? p.discountAmount) || 0), 0);
  const comboDiscount = Math.max(0, Number(sale.comboDiscount || 0) - packageSavings);
  const additionalDiscount = Math.max(0, Number(sale.discount || 0) - comboDiscount);

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 md:p-6 bg-slate-900/60 backdrop-blur-xs overflow-y-auto">
        <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl overflow-hidden my-auto border border-slate-200">
          {/* Header with format switcher & close */}
          <div className="p-3 sm:p-4 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 no-print">
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              <Module2DIcon moduleId="invoice" size={22} />
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <h3 className="text-sm sm:text-base font-bold text-slate-900 truncate">
                Invoice Details · {sale.invoiceNumber}
              </h3>
              {sale.isOfflineSale && !sale.syncedAt && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                  Saved Offline (Pending Sync)
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2">
              {/* Format Toggle (80mm Thermal / A5 / A4) */}
              <div className="flex bg-slate-200/80 p-0.5 rounded-lg text-xs font-medium">
                {(
                  [
                    { id: 'thermal', label: '80mm' },
                    { id: 'a5', label: 'A5' },
                    { id: 'a4', label: 'A4' },
                  ] as { id: InvoicePaperSize; label: string }[]
                ).map(opt => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setFormat(opt.id)}
                    className={`px-2.5 py-1 rounded-md transition-colors text-[11px] sm:text-xs cursor-pointer ${
                      format === opt.id
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={onClose}
                title="Close invoice modal"
                aria-label="Close invoice modal"
                className="p-1.5 text-slate-400 hover:text-slate-600 active:scale-95 rounded-lg hover:bg-slate-200/60 transition-all cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {printError && (
            <div className="px-4 py-2 bg-rose-50 border-b border-rose-200 text-rose-800 text-xs flex items-center gap-2 no-print">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{printError}</span>
            </div>
          )}

          {/* Invoice Content Viewport */}
          <div className="p-4 sm:p-6 max-h-[68vh] overflow-y-auto bg-slate-100/60 flex justify-center">
            {format === 'thermal' ? (
              /* Thermal POS Receipt Format (80mm standard) */
              <div
                id="printable-receipt"
                className="print-paper-white relative overflow-hidden bg-white p-5 rounded-lg shadow-sm border border-slate-200 w-full max-w-[340px] text-slate-900 text-xs font-mono"
              >
                {showBodyWatermark && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none select-none absolute inset-0 z-0 flex items-center justify-center overflow-hidden"
                  >
                    <img
                      src={effectiveLogo}
                      alt=""
                      style={{
                        width: `${watermarkSize}%`,
                        maxWidth: `${watermarkSize}%`,
                        maxHeight: `${watermarkSize}%`,
                        opacity: watermarkOpacity / 100,
                        filter: 'grayscale(100%) contrast(105%)',
                      }}
                      className="object-contain"
                    />
                  </div>
                )}

                {/* Shop Info */}
                <div className="relative z-10 text-center space-y-1 pb-3 border-b border-dashed border-slate-300">
                  {showHeaderLogo && (
                    <img
                      src={effectiveLogo}
                      alt={shopLogo ? biz.shopName : APP_IDENTITY.name}
                      className="h-9 max-w-[120px] object-contain mx-auto mb-1"
                    />
                  )}
                  <h2 className="text-sm font-bold tracking-tight text-[#101B3F] font-sans">
                    {biz.shopName}
                  </h2>
                  {biz.tagline && (
                    <p className="text-[10px] text-slate-600 font-sans">{biz.tagline}</p>
                  )}
                  {biz.branchName && (
                    <p className="text-[10px] text-slate-600 font-sans font-semibold">
                      Branch: {biz.branchName}
                    </p>
                  )}
                  {biz.address && (
                    <p className="text-[10px] text-slate-600 font-sans">{biz.address}</p>
                  )}
                  <p className="text-[10px] text-slate-600 font-sans">Mobile: {biz.mobile || '-'}</p>
                  {biz.vatRegistrationNo && (
                    <p className="text-[10px] text-slate-600 font-sans">VAT/BIN: {biz.vatRegistrationNo}</p>
                  )}
                </div>

                {/* Invoice Meta */}
                <div className="relative z-10 py-2 border-b border-dashed border-slate-300 text-[11px] space-y-0.5">
                  <div className="flex justify-between">
                    <span>Invoice No:</span>
                    <span className="font-bold">{sale.invoiceNumber}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Date &amp; Time:</span>
                    <span>
                      {formatDate(sale.date, 'en')} {formatTime(sale.date)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Customer:</span>
                    <span className="font-medium truncate max-w-[170px]">{sale.customerName}</span>
                  </div>
                  {sale.customerMobile && (
                    <div className="flex justify-between">
                      <span>Phone:</span>
                      <span>{sale.customerMobile}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-slate-600">
                    <span>Served By:</span>
                    <span>
                      {sale.employeeCode ? `${sale.employeeCode} · ` : ''}
                      {sale.employeeName || sale.sellerName || sale.servedBy}
                    </span>
                  </div>
                  {sale.dueDate && (
                    <div className="flex justify-between font-bold text-rose-700">
                      <span>Payment Due Date:</span>
                      <span>{formatDate(sale.dueDate, 'en')}</span>
                    </div>
                  )}
                </div>

                {/* Items List */}
                <div className="relative z-10 py-2 border-b border-dashed border-slate-300">
                  <div className="flex justify-between font-bold text-[11px] pb-1">
                    <span>Item &amp; Qty</span>
                    <span>Amount</span>
                  </div>
                  <div className="space-y-1.5 pt-1">
                    {comboPackages.map(pkg => {
                      const isExpanded = Boolean(expandedComboIds[pkg.instanceId]);
                      return (
                        <div key={pkg.instanceId} className="text-[11px] bg-emerald-50/40 p-1.5 rounded border border-emerald-200/70">
                          <div className="font-sans font-bold text-slate-900 leading-tight flex items-center justify-between gap-1">
                            <span>[COMBO] {pkg.offerName}</span>
                            <button
                              type="button"
                              onClick={() => toggleComboExpand(pkg.instanceId)}
                              className="text-[9.5px] font-normal text-emerald-700 underline inline-flex items-center gap-0.5 cursor-pointer no-print"
                            >
                              {isExpanded ? 'Hide' : `${pkg.components.length} items`}
                              {isExpanded ? <ChevronUp className="w-2.5 h-2.5" /> : <ChevronDown className="w-2.5 h-2.5" />}
                            </button>
                          </div>
                          <div className="text-[9.5px] text-slate-500 font-sans">
                            Includes: {pkg.components.map(c => `${c.totalQty}× ${c.productName}${c.variantDetails ? ` (${c.variantDetails})` : ''}`).join(', ')}
                          </div>
                          {isExpanded && (
                            <div className="mt-1 pl-2 border-l border-emerald-300 space-y-0.5 text-[9.5px] text-slate-600">
                              {pkg.components.map((c, ci) => (
                                <div key={ci} className="flex justify-between">
                                  <span>{c.totalQty}× {c.productName}{c.isFree ? ' [FREE]' : ''}</span>
                                  <span className="font-mono-num">{formatCurrency(c.allocatedTotal, 'en')}</span>
                                </div>
                              ))}
                            </div>
                          )}
                          <div className="flex justify-between text-slate-600 text-[10px] pt-0.5">
                            <span>
                              {pkg.quantity} x {formatCurrency(pkg.offerUnitPrice, 'en')}
                              {Number(pkg.discountTotal ?? pkg.discountAmount ?? 0) > 0 &&
                                ` (Saved ৳${Number(pkg.discountTotal ?? pkg.discountAmount ?? 0)})`}
                            </span>
                            <span className="font-semibold text-slate-900 font-mono-num">
                              {formatCurrency(pkg.lineTotal, 'en')}
                            </span>
                          </div>
                        </div>
                      );
                    })}

                    {regularItems.map((item, idx) => (
                      <div key={idx} className="text-[11px]">
                        <div className="font-sans font-semibold text-slate-800 leading-tight">
                          {item.productName}
                        </div>
                        {(item.sku || item.variantDetails) && (
                          <div className="text-[9.5px] text-slate-500 font-mono">
                            {item.sku ? `SKU: ${item.sku}` : ''}
                            {item.variantDetails ? `${item.sku ? ' · ' : ''}${item.variantDetails}` : ''}
                          </div>
                        )}
                        <div className="flex justify-between text-slate-600 text-[10px] pt-0.5">
                          <span>
                            {item.quantity} x {formatCurrency(item.unitPrice, 'en')}
                            {item.discount > 0 && ` (-৳${item.discount})`}
                          </span>
                          <span className="font-semibold text-slate-900 font-mono-num">
                            {formatCurrency(item.total, 'en')}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Bill Calculation */}
                <div className="relative z-10 py-2 border-b border-dashed border-slate-300 space-y-1 text-[11px]">
                  <div className="flex justify-between text-slate-600">
                    <span>Subtotal:</span>
                    <span className="font-mono-num">{formatCurrency(sale.subtotal, 'en')}</span>
                  </div>
                  {packageSavings > 0 && (
                    <div className="flex justify-between text-emerald-700 font-semibold">
                      <span>Combo Savings Included:</span>
                      <span className="font-mono-num">{formatCurrency(packageSavings, 'en')}</span>
                    </div>
                  )}
                  {comboDiscount > 0 && (
                    <div className="flex justify-between text-purple-700 font-semibold">
                      <span>Bundle/Combo Savings:</span>
                      <span className="font-mono-num">-{formatCurrency(comboDiscount, 'en')}</span>
                    </div>
                  )}
                  {sale.appliedOffers && sale.appliedOffers.length > 0 && (
                    <div className="text-[10px] text-purple-700 bg-purple-50/70 p-1 rounded font-sans">
                      Offer: {sale.appliedOffers.map(o => o.offerName).join(', ')}
                    </div>
                  )}
                  {additionalDiscount > 0 && (
                    <div className="flex justify-between text-emerald-700">
                      <span>Discount:</span>
                      <span className="font-mono-num">-{formatCurrency(additionalDiscount, 'en')}</span>
                    </div>
                  )}
                  {sale.vatTaxAmount > 0 && (
                    <div className="flex justify-between text-slate-600">
                      <span>VAT/Tax ({sale.vatTaxRate}%):</span>
                      <span className="font-mono-num">+{formatCurrency(sale.vatTaxAmount, 'en')}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-xs font-bold text-slate-900 pt-1 border-t border-slate-200">
                    <span>Grand Total:</span>
                    <span className="font-mono-num">{formatCurrency(sale.total, 'en')}</span>
                  </div>
                  <div className="flex justify-between text-slate-800 pt-0.5">
                    <span>Paid ({sale.paymentMethod}):</span>
                    <span className="font-mono-num font-semibold">{formatCurrency(sale.paid, 'en')}</span>
                  </div>
                  {sale.due > 0 && (
                    <div className="flex justify-between text-rose-700 font-bold">
                      <span>Due:</span>
                      <span className="font-mono-num">{formatCurrency(sale.due, 'en')}</span>
                    </div>
                  )}
                </div>

                {/* Barcode & Footer */}
                <div className="relative z-10 pt-3 text-center space-y-1.5">
                  <div className="flex justify-center items-center py-1">
                    <BarcodeSvg value={sale.invoiceNumber} width={180} height={32} showText={true} />
                  </div>
                  <p className="text-[10px] text-slate-600 font-sans font-medium">
                    Thank you for shopping with us!
                  </p>
                  <div className="pt-3 mx-auto w-36 border-t border-dashed border-slate-400 text-[9px] text-slate-500 font-sans">
                    Authorized Signature
                  </div>
                  <p className="text-[8.5px] text-slate-400 font-sans pt-1">
                    Powered by <span className="font-bold text-[#101B3F]">{APP_IDENTITY.name}</span> · {APP_IDENTITY.subtitle}
                  </p>
                </div>
              </div>
            ) : (
              /* A4 or A5 Invoice Layout */
              <div
                id="printable-receipt"
                className={`print-paper-white relative overflow-hidden bg-white p-6 sm:p-8 rounded-lg shadow-sm border border-slate-200 w-full text-slate-900 text-xs ${
                  format === 'a5' ? 'max-w-md' : 'max-w-xl'
                }`}
              >
                {showBodyWatermark && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none select-none absolute inset-0 z-0 flex items-center justify-center overflow-hidden"
                  >
                    <img
                      src={effectiveLogo}
                      alt=""
                      style={{
                        width: `${watermarkSize}%`,
                        maxWidth: `${watermarkSize}%`,
                        maxHeight: `${watermarkSize}%`,
                        opacity: watermarkOpacity / 100,
                        filter: 'grayscale(100%) contrast(105%)',
                      }}
                      className="object-contain"
                    />
                  </div>
                )}

                {/* Header */}
                <div className="relative z-10 flex justify-between items-start pb-5 border-b-2 border-[#101B3F] gap-4">
                  <div className="flex items-start gap-3">
                    {showHeaderLogo && (
                      <img
                        src={effectiveLogo}
                        alt={shopLogo ? biz.shopName : APP_IDENTITY.name}
                        className="h-12 max-w-[110px] object-contain shrink-0"
                      />
                    )}
                    <div>
                      <h1 className="text-lg sm:text-xl font-bold text-[#101B3F]">{biz.shopName}</h1>
                      {biz.tagline && <p className="text-xs text-slate-500 mt-0.5">{biz.tagline}</p>}
                      {biz.branchName && (
                        <p className="text-xs font-semibold text-slate-600 mt-0.5">
                          Branch: {biz.branchName}
                        </p>
                      )}
                      {biz.address && <p className="text-xs text-slate-500 mt-0.5">{biz.address}</p>}
                      <p className="text-xs text-slate-500">
                        Phone: {biz.mobile || '-'}
                        {biz.email ? ` | Email: ${biz.email}` : ''}
                      </p>
                      {biz.vatRegistrationNo && (
                        <p className="text-xs text-slate-500">VAT / BIN: {biz.vatRegistrationNo}</p>
                      )}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="text-[11px] font-bold px-2.5 py-1 bg-[#101B3F] text-white border border-[#243B70] rounded-md">
                      INVOICE ({format.toUpperCase()})
                    </span>
                    <p className="text-xs font-mono font-bold text-[#101B3F] mt-2">{sale.invoiceNumber}</p>
                    <p className="text-[11px] text-slate-500">
                      {formatDate(sale.date, 'en')} · {formatTime(sale.date)}
                    </p>
                  </div>
                </div>

                {/* Bill To */}
                <div className="relative z-10 py-4 border-b border-slate-200 grid grid-cols-2 gap-4">
                  <div>
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                      BILL TO (CUSTOMER)
                    </span>
                    <p className="text-sm font-bold text-slate-900 mt-1">{sale.customerName}</p>
                    {sale.customerMobile && <p className="text-xs text-slate-600">Mobile: {sale.customerMobile}</p>}
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                      Payment Method &amp; Status
                    </span>
                    <p className="text-sm font-semibold capitalize mt-1 text-slate-800">
                      {sale.paymentMethod} ({sale.status === 'paid' ? 'Paid' : sale.status === 'due' ? 'Due' : 'Partial'})
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Served By: {sale.employeeCode ? `${sale.employeeCode} · ` : ''}{sale.employeeName || sale.sellerName || sale.servedBy}
                    </p>
                    {sale.dueDate && (
                      <p className="text-xs font-bold text-rose-700 mt-0.5">
                        Payment Due Date: {formatDate(sale.dueDate, 'en')}
                      </p>
                    )}
                  </div>
                </div>

                {/* Items Table */}
                <div className="relative z-10 py-4 overflow-x-auto">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 text-[11px]">
                        <th className="pb-2">SL</th>
                        <th className="pb-2">Product / SKU / Variant</th>
                        <th className="pb-2 text-center">Qty</th>
                        <th className="pb-2 text-right">Unit Price</th>
                        <th className="pb-2 text-right">Disc.</th>
                        <th className="pb-2 text-right">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {comboPackages.map((pkg, pIdx) => {
                        const isExpanded = Boolean(expandedComboIds[pkg.instanceId]);
                        return (
                          <React.Fragment key={pkg.instanceId}>
                            <tr className="text-slate-900 bg-emerald-50/25">
                              <td className="py-2 text-slate-500 font-mono">{pIdx + 1}</td>
                              <td className="py-2">
                                <div>
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-emerald-600 text-white">
                                      Combo
                                    </span>
                                    <span className="font-bold">{pkg.offerName}</span>
                                    <button
                                      type="button"
                                      onClick={() => toggleComboExpand(pkg.instanceId)}
                                      className="text-[10px] text-emerald-700 underline inline-flex items-center gap-0.5 cursor-pointer no-print"
                                    >
                                      {isExpanded ? 'Hide breakdown' : 'Details'}
                                      {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                                    </button>
                                  </div>
                                  <div className="text-[10px] text-slate-500 mt-0.5">
                                    Includes: {pkg.components.map(c => `${c.totalQty}× ${c.productName}${c.variantDetails ? ` (${c.variantDetails})` : ''}`).join(', ')}
                                  </div>
                                  {isExpanded && (
                                    <div className="mt-1.5 pl-2.5 border-l-2 border-emerald-200 space-y-0.5 text-[10px] text-slate-600">
                                      {pkg.components.map((c, ci) => (
                                        <div key={ci} className="flex items-center justify-between gap-3">
                                          <span>
                                            {c.totalQty}× {c.productName}{c.variantDetails ? ` (${c.variantDetails})` : ''}{c.isFree ? ' [FREE]' : ''}
                                          </span>
                                          <span className="font-mono-num text-slate-500">{formatCurrency(c.allocatedTotal, lang)}</span>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              </td>
                              <td className="py-2 text-center font-mono-num font-bold">{pkg.quantity}</td>
                              <td className="py-2 text-right font-mono-num">{formatCurrency(pkg.offerUnitPrice, lang)}</td>
                              <td className="py-2 text-right font-mono-num text-emerald-700">
                                {Number(pkg.discountTotal ?? pkg.discountAmount ?? 0) > 0
                                  ? `Saved ${formatCurrency(Number(pkg.discountTotal ?? pkg.discountAmount ?? 0), lang)}`
                                  : '—'}
                              </td>
                              <td className="py-2 text-right font-mono-num font-bold text-emerald-800">
                                {formatCurrency(pkg.lineTotal, lang)}
                              </td>
                            </tr>
                          </React.Fragment>
                        );
                      })}

                      {regularItems.map((item, idx) => {
                        const matchedProd = products.find(p => p.id === item.productId);
                        const thumbUrl =
                          item.imageUrl ||
                          resolveProductImage(matchedProd, {
                            colorId: item.colorId,
                            variantId: item.variantId,
                            colorName: item.colorName,
                          });
                        return (
                        <tr key={idx} className="text-slate-800">
                          <td className="py-2 text-slate-400">{comboPackages.length + idx + 1}</td>
                          <td className="py-2">
                            <div className="flex items-center gap-2">
                              <ProductThumbnail
                                src={thumbUrl}
                                alt={item.productName}
                                colorHex={item.colorName ? inferColorHex(item.colorName) : undefined}
                                colorName={item.colorName}
                                size="xs"
                              />
                              <div>
                                <span className="font-semibold block">{item.productName}</span>
                                <span className="text-[10px] text-slate-500 font-mono">
                                  {item.sku ? `SKU: ${item.sku}` : ''}
                                  {item.variantDetails ? `${item.sku ? ' · ' : ''}${item.variantDetails}` : ''}
                                </span>
                              </div>
                            </div>
                          </td>
                          <td className="py-2 text-center font-mono-num">{item.quantity}</td>
                          <td className="py-2 text-right font-mono-num">{formatCurrency(item.unitPrice, lang)}</td>
                          <td className="py-2 text-right font-mono-num text-emerald-700">
                            {item.discount > 0 ? `-${formatCurrency(item.discount, lang)}` : '—'}
                          </td>
                          <td className="py-2 text-right font-mono-num font-semibold">
                            {formatCurrency(item.total, lang)}
                          </td>
                        </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Total Summary */}
                <div className="relative z-10 pt-3 border-t border-slate-200 flex flex-col sm:flex-row justify-between items-start gap-4">
                  <div className="pt-1">
                    <BarcodeSvg value={sale.invoiceNumber} width={150} height={30} showText={true} />
                  </div>
                  <div className="w-full sm:w-64 space-y-1.5 text-xs ml-auto">
                    <div className="flex justify-between text-slate-600">
                      <span>Subtotal:</span>
                      <span className="font-mono-num">{formatCurrency(sale.subtotal, lang)}</span>
                    </div>
                    {packageSavings > 0 && (
                      <div className="flex justify-between text-emerald-700 font-semibold">
                        <span>Combo Savings Included:</span>
                        <span className="font-mono-num">{formatCurrency(packageSavings, lang)}</span>
                      </div>
                    )}
                    {comboDiscount > 0 && (
                      <div className="flex justify-between text-purple-700 font-semibold">
                        <span>Bundle/Combo Savings:</span>
                        <span className="font-mono-num">-{formatCurrency(comboDiscount, lang)}</span>
                      </div>
                    )}
                    {sale.appliedOffers && sale.appliedOffers.length > 0 && (
                      <div className="text-[10px] text-purple-700 bg-purple-50/70 p-1 rounded">
                        Offer: {sale.appliedOffers.map(o => o.offerName).join(', ')}
                      </div>
                    )}
                    {additionalDiscount > 0 && (
                      <div className="flex justify-between text-emerald-700">
                        <span>Additional Discount:</span>
                        <span className="font-mono-num">-{formatCurrency(additionalDiscount, lang)}</span>
                      </div>
                    )}
                    {sale.vatTaxAmount > 0 && (
                      <div className="flex justify-between text-slate-600">
                        <span>VAT/Tax ({sale.vatTaxRate}%):</span>
                        <span className="font-mono-num">+{formatCurrency(sale.vatTaxAmount, lang)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-sm font-bold text-slate-900 pt-1 border-t border-slate-200">
                      <span>Grand Total:</span>
                      <span className="font-mono-num">{formatCurrency(sale.total, lang)}</span>
                    </div>
                    <div className="flex justify-between text-slate-800 font-medium">
                      <span>Paid:</span>
                      <span className="font-mono-num">{formatCurrency(sale.paid, lang)}</span>
                    </div>
                    {sale.due > 0 && (
                      <div className="flex justify-between text-rose-700 font-bold">
                        <span>Due:</span>
                        <span className="font-mono-num">{formatCurrency(sale.due, lang)}</span>
                      </div>
                    )}
                  </div>
                </div>

                {/* Signature & Note */}
                <div className="relative z-10 pt-10 flex justify-between items-end text-slate-500 text-[11px]">
                  <div>
                    <p>For exchange or return, please bring this invoice within 3 days.</p>
                    <p className="font-semibold text-slate-700 mt-1">Thank you!</p>
                  </div>
                  <div className="text-center border-t border-slate-300 pt-1 w-36">
                    <p>Authorized Signature</p>
                  </div>
                </div>
                <div className="relative z-10 mt-5 pt-2.5 border-t border-slate-200 flex items-center justify-between text-[10px] text-slate-400">
                  <span>Powered by <strong className="text-[#101B3F]">{APP_IDENTITY.name}</strong></span>
                  <span>{APP_IDENTITY.subtitle}</span>
                </div>
              </div>
            )}
          </div>

          {/* Footer Actions */}
          <div className="p-3 sm:p-4 bg-white border-t border-slate-200 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 no-print">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={generateWhatsAppMessage}
                className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-lg border border-emerald-200 transition-colors cursor-pointer"
              >
                <MessageSquare className="w-4 h-4 text-emerald-600" />
                <span>Share WhatsApp</span>
              </button>
              <button
                type="button"
                onClick={handleCopySummary}
                className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg border border-slate-200 transition-colors cursor-pointer"
              >
                <Share2 className="w-4 h-4 text-slate-600" />
                <span>{copied ? 'Copied!' : 'Copy Text'}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {installmentAgreement && onOpenInstallmentSlip && (
                <button
                  type="button"
                  onClick={onOpenInstallmentSlip}
                  className="flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs md:text-sm font-bold text-white bg-[#0B2A6B] hover:brightness-110 rounded-[10px] shadow-xs transition-all cursor-pointer"
                >
                  <CalendarClock className="w-4 h-4" />
                  <span>Installment Slip ({installmentAgreement.durationMonths}M)</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 text-xs md:text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg transition-colors border border-slate-200 cursor-pointer"
              >
                Close
              </button>
              {canPrintInvoice && (
                <>
                  <button
                    type="button"
                    onClick={handleOpenPreview}
                    title="Preview formatted invoice before printing"
                    className="flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs md:text-sm font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 active:scale-95 rounded-lg border border-slate-300 transition-all cursor-pointer"
                  >
                    <Eye className="w-4 h-4 text-slate-700" />
                    <span>Print Preview</span>
                  </button>
                  <button
                    type="button"
                    onClick={handlePrint}
                    disabled={isPrinting}
                    title="Open browser print dialog for invoice"
                    className="flex items-center justify-center gap-2 px-4 py-2 text-xs md:text-sm font-semibold text-white bg-[#087F8C] bg-gradient-to-r from-[#087F8C] to-[#10B981] hover:brightness-110 active:scale-95 disabled:opacity-60 rounded-[10px] shadow-xs transition-all cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    <span>{isPrinting ? 'Opening Print...' : 'Print Invoice'}</span>
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </div>

      {previewPayload && (
        <PrintPreviewModal
          isOpen={Boolean(previewPayload)}
          title={previewPayload.title}
          html={previewPayload.html}
          paperInfo={previewPayload.paperInfo}
          showScaleGuidance={previewPayload.showScaleGuidance}
          onClose={() => setPreviewPayload(null)}
        />
      )}
    </>
  );
};
