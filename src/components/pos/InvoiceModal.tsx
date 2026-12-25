import React, { useState } from 'react';
import { InvoicePaperSize, Sale, ShopSettings } from '../../types';
import { useApp } from '../../context/AppContext';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { useTranslation } from '../../i18n';
import { APP_IDENTITY, resolveBusinessProfile } from '../../config/appIdentity';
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
  Bluetooth,
} from 'lucide-react';
import { BluetoothInvoicePrintModal } from '../printing/BluetoothInvoicePrintModal';

interface InvoiceModalProps {
  sale: Sale | null;
  onClose: () => void;
  settings: ShopSettings;
}

export const InvoiceModal: React.FC<InvoiceModalProps> = ({
  sale,
  onClose,
  settings,
}) => {
  const { hasPermission, branches, activeBranchId, products } = useApp();
  const feedback = useActionFeedback();
  const { bi, formatMoney, formatNum, formatDate: fmtDate, formatTime: fmtTime, paymentLabel, statusLabel } = useTranslation();
  const canPrintInvoice = hasPermission('invoice_printing', 'print');
  const printerCfg = getPrinterSettings(settings);
  const defaultPaper = printerCfg.invoicePaperSize || settings.invoiceFormat || 'thermal';
  const [format, setFormat] = useState<InvoicePaperSize>(defaultPaper);
  const [copied, setCopied] = useState(false);
  const [isPrinting, setIsPrinting] = useState(false);
  const [printError, setPrintError] = useState<string | null>(null);
  const [previewPayload, setPreviewPayload] = useState<PrintPreviewPayload | null>(null);
  const [expandedComboIds, setExpandedComboIds] = useState<Record<string, boolean>>({});
  const [showBluetoothPrintModal, setShowBluetoothPrintModal] = useState(false);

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
      const msg = bi('Your role does not have Invoice Printing permission.', 'আপনার ভূমিকার জন্য ইনভয়েস প্রিন্টের অনুমতি নেই।');
      setPrintError(msg);
      feedback.showWarning(bi('Permission Denied', 'অনুমতি নেই'), msg);
      return;
    }
    if (isPrinting) return;
    setPrintError(null);
    setIsPrinting(true);
    try {
      const res = printInvoice(sale, settings, format, activeBranch);
      if (!res.opened && !res.cancelled) {
        const msg = res.error || bi('Could not open system print dialog.', 'প্রিন্ট ডায়ালগ খোলা যায়নি।');
        setPrintError(msg);
        feedback.showError(bi('Invoice Print Failed', 'ইনভয়েস প্রিন্ট ব্যর্থ'), msg, { onRetry: handlePrint });
      } else if (res.opened) {
        speakVoiceEvent('invoice_created');
      }
    } catch (err: any) {
      const msg = err?.message || bi('Unexpected error while preparing invoice print.', 'ইনভয়েস প্রিন্ট প্রস্তুত করার সময় অপ্রত্যাশিত ত্রুটি হয়েছে।');
      setPrintError(msg);
      feedback.showError(bi('Invoice Print Failed', 'ইনভয়েস প্রিন্ট ব্যর্থ'), msg, { onRetry: handlePrint });
    } finally {
      setIsPrinting(false);
    }
  };

  const handleOpenPreview = () => {
    setPrintError(null);
    const payload = previewInvoice(sale, settings, format, activeBranch);
    setPreviewPayload(payload);
    speakVoiceEvent('invoice_created');
  };

  const generateWhatsAppMessage = () => {
    const comboLines = comboPackages.map(
      (pkg, idx) =>
        `${formatNum(idx + 1)}. [${bi('Combo', 'কম্বো')}] ${pkg.offerName} - ${formatNum(pkg.quantity)} x ${formatMoney(pkg.offerUnitPrice)} = ${formatMoney(pkg.lineTotal)} (${pkg.components.map(c => `${formatNum(c.totalQty)}x ${c.productName}`).join(', ')})`
    );
    const regularLines = regularItems.map(
      (item, idx) =>
        `${formatNum(comboPackages.length + idx + 1)}. ${item.productName}${item.variantDetails ? ` (${item.variantDetails})` : ''} - ${formatNum(item.quantity)} x ${formatMoney(item.unitPrice)} = ${formatMoney(item.total)}`
    );
    const itemsText = [...comboLines, ...regularLines].join('%0A');

    const message =
      `*${encodeURIComponent(biz.shopName)}*%0A` +
      `${bi('Invoice No', 'ইনভয়েস নং')}: ${sale.invoiceNumber}%0A` +
      `${bi('Date', 'তারিখ')}: ${fmtDate(sale.date)}%0A` +
      `${bi('Customer', 'ক্রেতা')}: ${encodeURIComponent(sale.customerName)}%0A` +
      `--------------------------------%0A` +
      `*${bi('Items', 'পণ্যসমূহ')}:*%0A${itemsText}%0A` +
      `--------------------------------%0A` +
      `${bi('Total', 'মোট')}: ${formatMoney(sale.total)}%0A` +
      `${bi('Paid', 'পরিশোধিত')}: ${formatMoney(sale.paid)}%0A` +
      `${bi('Due', 'বাকি')}: ${formatMoney(sale.due)}%0A` +
      (sale.due > 0 && sale.dueDate ? `${bi('Payment Due Date', 'বাকি পরিশোধের তারিখ')}: ${fmtDate(sale.dueDate)}%0A` : '') +
      `%0A${bi('Thank you for shopping with us!', 'আমাদের সাথে কেনাকাটা করার জন্য ধন্যবাদ!')}`;

    const mobileClean = sale.customerMobile?.replace(/[^0-9]/g, '') || '';
    const phoneParam = mobileClean ? `phone=${mobileClean}&` : '';
    window.open(`https://api.whatsapp.com/send?${phoneParam}text=${message}`, '_blank');
  };

  const handleCopySummary = async () => {
    const text = `${biz.shopName} | ${bi('Invoice', 'ইনভয়েস')}: ${sale.invoiceNumber}\n${bi('Total', 'মোট')}: ${formatMoney(sale.total)} | ${bi('Paid', 'পরিশোধিত')}: ${formatMoney(sale.paid)} | ${bi('Due', 'বাকি')}: ${formatMoney(sale.due)}\n${bi('Thank you for shopping with us!', 'আমাদের সাথে কেনাকাটা করার জন্য ধন্যবাদ!')}`;
    const ok = await copyTextSafely(text);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } else {
      feedback.showWarning(bi('Copy failed', 'কপি ব্যর্থ'), bi('Unable to access clipboard. Please copy manually.', 'ক্লিপবোর্ড ব্যবহার করা যাচ্ছে না। অনুগ্রহ করে হাতে কপি করুন।'));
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
                {bi('Invoice Details', 'ইনভয়েস বিস্তারিত')} · {sale.invoiceNumber}
              </h3>
              {sale.isOfflineSale && !sale.syncedAt && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300">
                  {bi('Saved Offline (Pending Sync)', 'অফলাইনে সংরক্ষিত (সিঙ্ক বাকি)')}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2">
              {/* Format Toggle (80mm Thermal / A5 / A4) */}
              <div className="flex bg-slate-200/80 p-0.5 rounded-lg text-xs font-medium">
                {(
                  [
                    { id: 'thermal', label: bi('80mm', '৮০ মি.মি.') },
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
                title={bi('Close invoice modal', 'ইনভয়েস বন্ধ করুন')}
                aria-label={bi('Close invoice modal', 'ইনভয়েস বন্ধ করুন')}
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
                      {bi('Branch:', 'শাখা:')} {biz.branchName}
                    </p>
                  )}
                  {biz.address && (
                    <p className="text-[10px] text-slate-600 font-sans">{biz.address}</p>
                  )}
                  <p className="text-[10px] text-slate-600 font-sans">{bi('Mobile:', 'মোবাইল:')} {biz.mobile || '-'}</p>
                  {biz.vatRegistrationNo && (
                    <p className="text-[10px] text-slate-600 font-sans">{bi('VAT/BIN:', 'ভ্যাট/বিন:')} {biz.vatRegistrationNo}</p>
                  )}
                </div>

                {/* Invoice Meta */}
                <div className="relative z-10 py-2 border-b border-dashed border-slate-300 text-[11px] space-y-0.5">
                  <div className="flex justify-between">
                    <span>{bi('Invoice No:', 'ইনভয়েস নং:')}</span>
                    <span className="font-bold">{sale.invoiceNumber}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>{bi('Date & Time:', 'তারিখ ও সময়:')}</span>
                    <span>
                      {fmtDate(sale.date)} {fmtTime(sale.date)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>{bi('Customer:', 'ক্রেতা:')}</span>
                    <span className="font-medium truncate max-w-[170px]">{sale.customerName}</span>
                  </div>
                  {sale.customerMobile && (
                    <div className="flex justify-between">
                      <span>{bi('Phone:', 'ফোন:')}</span>
                      <span>{sale.customerMobile}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-slate-600">
                    <span>{bi('Served By:', 'বিক্রয়কারী:')}</span>
                    <span>
                      {sale.employeeCode ? `${sale.employeeCode} · ` : ''}
                      {sale.employeeName || sale.sellerName || sale.servedBy}
                    </span>
                  </div>
                  {sale.dueDate && (
                    <div className="flex justify-between font-bold text-rose-700">
                      <span>{bi('Payment Due Date:', 'বাকি পরিশোধের তারিখ:')}</span>
                      <span>{fmtDate(sale.dueDate)}</span>
                    </div>
                  )}
                </div>

                {/* Items List */}
                <div className="relative z-10 py-2 border-b border-dashed border-slate-300">
                  <div className="flex justify-between font-bold text-[11px] pb-1">
                    <span>{bi('Item & Qty', 'পণ্য ও পরিমাণ')}</span>
                    <span>{bi('Amount', 'টাকা')}</span>
                  </div>
                  <div className="space-y-1.5 pt-1">
                    {comboPackages.map(pkg => {
                      const isExpanded = Boolean(expandedComboIds[pkg.instanceId]);
                      return (
                        <div key={pkg.instanceId} className="text-[11px] bg-emerald-50/40 p-1.5 rounded border border-emerald-200/70">
                          <div className="font-sans font-bold text-slate-900 leading-tight flex items-center justify-between gap-1">
                            <span>[{bi('COMBO', 'কম্বো')}] {pkg.offerName}</span>
                            <button
                              type="button"
                              onClick={() => toggleComboExpand(pkg.instanceId)}
                              className="text-[9.5px] font-normal text-emerald-700 underline inline-flex items-center gap-0.5 cursor-pointer no-print"
                            >
                              {isExpanded ? bi('Hide', 'লুকান') : `${formatNum(pkg.components.length)} ${bi('items', 'টি পণ্য')}`}
                              {isExpanded ? <ChevronUp className="w-2.5 h-2.5" /> : <ChevronDown className="w-2.5 h-2.5" />}
                            </button>
                          </div>
                          <div className="text-[9.5px] text-slate-500 font-sans">
                            {bi('Includes:', 'অন্তর্ভুক্ত:')} {pkg.components.map(c => `${formatNum(c.totalQty)}× ${c.productName}${c.variantDetails ? ` (${c.variantDetails})` : ''}`).join(', ')}
                          </div>
                          {isExpanded && (
                            <div className="mt-1 pl-2 border-l border-emerald-300 space-y-0.5 text-[9.5px] text-slate-600">
                              {pkg.components.map((c, ci) => (
                                <div key={ci} className="flex justify-between">
                                  <span>{formatNum(c.totalQty)}× {c.productName}{c.isFree ? ` [${bi('FREE', 'ফ্রি')}]` : ''}</span>
                                  <span className="font-mono-num">{formatMoney(c.allocatedTotal)}</span>
                                </div>
                              ))}
                            </div>
                          )}
                          <div className="flex justify-between text-slate-600 text-[10px] pt-0.5">
                            <span>
                              {formatNum(pkg.quantity)} x {formatMoney(pkg.offerUnitPrice)}
                              {Number(pkg.discountTotal ?? pkg.discountAmount ?? 0) > 0 &&
                                ` (${bi('Saved', 'সাশ্রয়')} ${formatMoney(Number(pkg.discountTotal ?? pkg.discountAmount ?? 0))})`}
                            </span>
                            <span className="font-semibold text-slate-900 font-mono-num">
                              {formatMoney(pkg.lineTotal)}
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
                            {formatNum(item.quantity)} x {formatMoney(item.unitPrice)}
                            {item.discount > 0 && ` (-${formatMoney(item.discount)})`}
                          </span>
                          <span className="font-semibold text-slate-900 font-mono-num">
                            {formatMoney(item.total)}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                {/* Bill Calculation */}
                <div className="relative z-10 py-2 border-b border-dashed border-slate-300 space-y-1 text-[11px]">
                  <div className="flex justify-between text-slate-600">
                    <span>{bi('Subtotal:', 'উপ-মোট:')}</span>
                    <span className="font-mono-num">{formatMoney(sale.subtotal)}</span>
                  </div>
                  {packageSavings > 0 && (
                    <div className="flex justify-between text-emerald-700 font-semibold">
                      <span>{bi('Combo Savings Included:', 'কম্বো সাশ্রয় অন্তর্ভুক্ত:')}</span>
                      <span className="font-mono-num">{formatMoney(packageSavings)}</span>
                    </div>
                  )}
                  {comboDiscount > 0 && (
                    <div className="flex justify-between text-purple-700 font-semibold">
                      <span>{bi('Bundle/Combo Savings:', 'বান্ডেল/কম্বো ছাড়:')}</span>
                      <span className="font-mono-num">-{formatMoney(comboDiscount)}</span>
                    </div>
                  )}
                  {sale.appliedOffers && sale.appliedOffers.length > 0 && (
                    <div className="text-[10px] text-purple-700 bg-purple-50/70 p-1 rounded font-sans">
                      {bi('Offer:', 'অফার:')} {sale.appliedOffers.map(o => o.offerName).join(', ')}
                    </div>
                  )}
                  {additionalDiscount > 0 && (
                    <div className="flex justify-between text-emerald-700">
                      <span>{bi('Discount:', 'ছাড়:')}</span>
                      <span className="font-mono-num">-{formatMoney(additionalDiscount)}</span>
                    </div>
                  )}
                  {sale.vatTaxAmount > 0 && (
                    <div className="flex justify-between text-slate-600">
                      <span>{bi('VAT/Tax', 'ভ্যাট/কর')} ({formatNum(sale.vatTaxRate)}%):</span>
                      <span className="font-mono-num">+{formatMoney(sale.vatTaxAmount)}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-xs font-bold text-slate-900 pt-1 border-t border-slate-200">
                    <span>{bi('Grand Total:', 'সর্বমোট:')}</span>
                    <span className="font-mono-num">{formatMoney(sale.total)}</span>
                  </div>
                  <div className="flex justify-between text-slate-800 pt-0.5">
                    <span>{bi('Paid', 'পরিশোধিত')} ({paymentLabel(sale.paymentMethod)}):</span>
                    <span className="font-mono-num font-semibold">{formatMoney(sale.paid)}</span>
                  </div>
                  {sale.due > 0 && (
                    <div className="flex justify-between text-rose-700 font-bold">
                      <span>{bi('Due:', 'বাকি:')}</span>
                      <span className="font-mono-num">{formatMoney(sale.due)}</span>
                    </div>
                  )}
                  {((sale.loyaltyPointsEarned || 0) > 0 || (sale.loyaltyPointsRedeemed || 0) > 0 || sale.loyaltyCouponCode) && (
                    <div className="pt-1 mt-1 border-t border-dashed border-slate-300 text-[10px] text-teal-800 space-y-0.5">
                      {(sale.loyaltyPointsEarned || 0) > 0 && (
                        <div className="flex justify-between">
                          <span>{bi('Points Earned:', 'অর্জিত পয়েন্ট:')}</span>
                          <span className="font-mono-num font-bold">+{formatNum(sale.loyaltyPointsEarned || 0)}</span>
                        </div>
                      )}
                      {(sale.loyaltyPointsRedeemed || 0) > 0 && (
                        <div className="flex justify-between">
                          <span>{bi('Points Redeemed:', 'ব্যবহৃত পয়েন্ট:')}</span>
                          <span className="font-mono-num font-bold">-{formatNum(sale.loyaltyPointsRedeemed || 0)}</span>
                        </div>
                      )}
                      {sale.loyaltyCouponCode && (
                        <div className="flex justify-between">
                          <span>{bi('Coupon:', 'কুপন:')}</span>
                          <span className="font-mono font-bold">{sale.loyaltyCouponCode}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                {/* Barcode & Footer */}
                <div className="relative z-10 pt-3 text-center space-y-1.5">
                  <div className="flex justify-center items-center py-1">
                    <BarcodeSvg value={sale.invoiceNumber} width={180} height={32} showText={true} />
                  </div>
                  <p className="text-[10px] text-slate-600 font-sans font-medium">
                    {bi('Thank you for shopping with us!', 'আমাদের সাথে কেনাকাটা করার জন্য ধন্যবাদ!')}
                  </p>
                  <div className="pt-3 mx-auto w-36 border-t border-dashed border-slate-400 text-[9px] text-slate-500 font-sans">
                    {bi('Authorized Signature', 'অনুমোদিত স্বাক্ষর')}
                  </div>
                  <p className="text-[8.5px] text-slate-400 font-sans pt-1">
                    {bi('Powered by', 'পরিচালনায়')} <span className="font-bold text-[#101B3F]">{APP_IDENTITY.name}</span> · {APP_IDENTITY.subtitle}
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
                          {bi('Branch:', 'শাখা:')} {biz.branchName}
                        </p>
                      )}
                      {biz.address && <p className="text-xs text-slate-500 mt-0.5">{biz.address}</p>}
                      <p className="text-xs text-slate-500">
                        {bi('Phone:', 'ফোন:')} {biz.mobile || '-'}
                        {biz.email ? ` | ${bi('Email:', 'ইমেইল:')} ${biz.email}` : ''}
                      </p>
                      {biz.vatRegistrationNo && (
                        <p className="text-xs text-slate-500">{bi('VAT / BIN:', 'ভ্যাট / বিন:')} {biz.vatRegistrationNo}</p>
                      )}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="text-[11px] font-bold px-2.5 py-1 bg-[#101B3F] text-white border border-[#243B70] rounded-md">
                      {bi('INVOICE', 'ইনভয়েস')} ({format.toUpperCase()})
                    </span>
                    <p className="text-xs font-mono font-bold text-[#101B3F] mt-2">{sale.invoiceNumber}</p>
                    <p className="text-[11px] text-slate-500">
                      {fmtDate(sale.date)} · {fmtTime(sale.date)}
                    </p>
                  </div>
                </div>

                {/* Bill To */}
                <div className="relative z-10 py-4 border-b border-slate-200 grid grid-cols-2 gap-4">
                  <div>
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                      {bi('BILL TO (CUSTOMER)', 'বিল গ্রহণকারী (ক্রেতা)')}
                    </span>
                    <p className="text-sm font-bold text-slate-900 mt-1">{sale.customerName}</p>
                    {sale.customerMobile && <p className="text-xs text-slate-600">{bi('Mobile:', 'মোবাইল:')} {sale.customerMobile}</p>}
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                      {bi('Payment Method & Status', 'পেমেন্ট মাধ্যম ও অবস্থা')}
                    </span>
                    <p className="text-sm font-semibold capitalize mt-1 text-slate-800">
                      {paymentLabel(sale.paymentMethod)} ({statusLabel(sale.status)})
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {bi('Served By:', 'বিক্রয়কারী:')} {sale.employeeCode ? `${sale.employeeCode} · ` : ''}{sale.employeeName || sale.sellerName || sale.servedBy}
                    </p>
                    {sale.dueDate && (
                      <p className="text-xs font-bold text-rose-700 mt-0.5">
                        {bi('Payment Due Date:', 'বাকি পরিশোধের তারিখ:')} {fmtDate(sale.dueDate)}
                      </p>
                    )}
                  </div>
                </div>

                {/* Items Table */}
                <div className="relative z-10 py-4 overflow-x-auto">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 text-[11px]">
                        <th className="pb-2">{bi('SL', 'ক্রমিক')}</th>
                        <th className="pb-2">{bi('Product / SKU / Variant', 'পণ্য / কোড / ভ্যারিয়েন্ট')}</th>
                        <th className="pb-2 text-center">{bi('Qty', 'পরিমাণ')}</th>
                        <th className="pb-2 text-right">{bi('Unit Price', 'একক মূল্য')}</th>
                        <th className="pb-2 text-right">{bi('Disc.', 'ছাড়')}</th>
                        <th className="pb-2 text-right">{bi('Total', 'মোট')}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {comboPackages.map((pkg, pIdx) => {
                        const isExpanded = Boolean(expandedComboIds[pkg.instanceId]);
                        return (
                          <React.Fragment key={pkg.instanceId}>
                            <tr className="text-slate-900 bg-emerald-50/25">
                              <td className="py-2 text-slate-500 font-mono">{formatNum(pIdx + 1)}</td>
                              <td className="py-2">
                                <div>
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-emerald-600 text-white">
                                      {bi('Combo', 'কম্বো')}
                                    </span>
                                    <span className="font-bold">{pkg.offerName}</span>
                                    <button
                                      type="button"
                                      onClick={() => toggleComboExpand(pkg.instanceId)}
                                      className="text-[10px] text-emerald-700 underline inline-flex items-center gap-0.5 cursor-pointer no-print"
                                    >
                                      {isExpanded ? bi('Hide breakdown', 'বিস্তারিত লুকান') : bi('Details', 'বিস্তারিত')}
                                      {isExpanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                                    </button>
                                  </div>
                                  <div className="text-[10px] text-slate-500 mt-0.5">
                                    {bi('Includes:', 'অন্তর্ভুক্ত:')} {pkg.components.map(c => `${formatNum(c.totalQty)}× ${c.productName}${c.variantDetails ? ` (${c.variantDetails})` : ''}`).join(', ')}
                                  </div>
                                  {isExpanded && (
                                    <div className="mt-1.5 pl-2.5 border-l-2 border-emerald-200 space-y-0.5 text-[10px] text-slate-600">
                                      {pkg.components.map((c, ci) => (
                                        <div key={ci} className="flex items-center justify-between gap-3">
                                          <span>
                                            {formatNum(c.totalQty)}× {c.productName}{c.variantDetails ? ` (${c.variantDetails})` : ''}{c.isFree ? ` [${bi('FREE', 'ফ্রি')}]` : ''}
                                          </span>
                                          <span className="font-mono-num text-slate-500">{formatMoney(c.allocatedTotal)}</span>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </div>
                              </td>
                              <td className="py-2 text-center font-mono-num font-bold">{formatNum(pkg.quantity)}</td>
                              <td className="py-2 text-right font-mono-num">{formatMoney(pkg.offerUnitPrice)}</td>
                              <td className="py-2 text-right font-mono-num text-emerald-700">
                                {Number(pkg.discountTotal ?? pkg.discountAmount ?? 0) > 0
                                  ? `${bi('Saved', 'সাশ্রয়')} ${formatMoney(Number(pkg.discountTotal ?? pkg.discountAmount ?? 0))}`
                                  : '—'}
                              </td>
                              <td className="py-2 text-right font-mono-num font-bold text-emerald-800">
                                {formatMoney(pkg.lineTotal)}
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
                          <td className="py-2 text-slate-400">{formatNum(comboPackages.length + idx + 1)}</td>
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
                          <td className="py-2 text-center font-mono-num">{formatNum(item.quantity)}</td>
                          <td className="py-2 text-right font-mono-num">{formatMoney(item.unitPrice)}</td>
                          <td className="py-2 text-right font-mono-num text-emerald-700">
                            {item.discount > 0 ? `-${formatMoney(item.discount)}` : '—'}
                          </td>
                          <td className="py-2 text-right font-mono-num font-semibold">
                            {formatMoney(item.total)}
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
                      <span>{bi('Subtotal:', 'উপ-মোট:')}</span>
                      <span className="font-mono-num">{formatMoney(sale.subtotal)}</span>
                    </div>
                    {packageSavings > 0 && (
                      <div className="flex justify-between text-emerald-700 font-semibold">
                        <span>{bi('Combo Savings Included:', 'কম্বো সাশ্রয় অন্তর্ভুক্ত:')}</span>
                        <span className="font-mono-num">{formatMoney(packageSavings)}</span>
                      </div>
                    )}
                    {comboDiscount > 0 && (
                      <div className="flex justify-between text-purple-700 font-semibold">
                        <span>{bi('Bundle/Combo Savings:', 'বান্ডেল/কম্বো ছাড়:')}</span>
                        <span className="font-mono-num">-{formatMoney(comboDiscount)}</span>
                      </div>
                    )}
                    {sale.appliedOffers && sale.appliedOffers.length > 0 && (
                      <div className="text-[10px] text-purple-700 bg-purple-50/70 p-1 rounded">
                        {bi('Offer:', 'অফার:')} {sale.appliedOffers.map(o => o.offerName).join(', ')}
                      </div>
                    )}
                    {additionalDiscount > 0 && (
                      <div className="flex justify-between text-emerald-700">
                        <span>{bi('Additional Discount:', 'অতিরিক্ত ছাড়:')}</span>
                        <span className="font-mono-num">-{formatMoney(additionalDiscount)}</span>
                      </div>
                    )}
                    {sale.vatTaxAmount > 0 && (
                      <div className="flex justify-between text-slate-600">
                        <span>{bi('VAT/Tax', 'ভ্যাট/কর')} ({formatNum(sale.vatTaxRate)}%):</span>
                        <span className="font-mono-num">+{formatMoney(sale.vatTaxAmount)}</span>
                      </div>
                    )}
                    <div className="flex justify-between text-sm font-bold text-slate-900 pt-1 border-t border-slate-200">
                      <span>{bi('Grand Total:', 'সর্বমোট:')}</span>
                      <span className="font-mono-num">{formatMoney(sale.total)}</span>
                    </div>
                    <div className="flex justify-between text-slate-800 font-medium">
                      <span>{bi('Paid:', 'পরিশোধিত:')}</span>
                      <span className="font-mono-num">{formatMoney(sale.paid)}</span>
                    </div>
                    {sale.due > 0 && (
                      <div className="flex justify-between text-rose-700 font-bold">
                        <span>{bi('Due:', 'বাকি:')}</span>
                        <span className="font-mono-num">{formatMoney(sale.due)}</span>
                      </div>
                    )}
                    {((sale.loyaltyPointsEarned || 0) > 0 || (sale.loyaltyPointsRedeemed || 0) > 0 || sale.loyaltyCouponCode) && (
                      <div className="pt-1 mt-1 border-t border-dashed border-slate-300 text-[10.5px] text-teal-800 space-y-0.5">
                        {(sale.loyaltyPointsEarned || 0) > 0 && (
                          <div className="flex justify-between">
                            <span>{bi('Loyalty Points Earned:', 'অর্জিত লয়্যালটি পয়েন্ট:')}</span>
                            <span className="font-mono-num font-bold">+{formatNum(sale.loyaltyPointsEarned || 0)}</span>
                          </div>
                        )}
                        {(sale.loyaltyPointsRedeemed || 0) > 0 && (
                          <div className="flex justify-between">
                            <span>{bi('Points Redeemed:', 'ব্যবহৃত পয়েন্ট:')}</span>
                            <span className="font-mono-num font-bold">-{formatNum(sale.loyaltyPointsRedeemed || 0)}</span>
                          </div>
                        )}
                        {sale.loyaltyCouponCode && (
                          <div className="flex justify-between">
                            <span>{bi('Applied Coupon:', 'ব্যবহৃত কুপন:')}</span>
                            <span className="font-mono font-bold">{sale.loyaltyCouponCode}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>

                {/* Signature & Note */}
                <div className="relative z-10 pt-10 flex justify-between items-end text-slate-500 text-[11px]">
                  <div>
                    <p>{bi('For exchange or return, please bring this invoice within 3 days.', 'পণ্য পরিবর্তন বা ফেরতের জন্য ৩ দিনের মধ্যে এই ইনভয়েস সাথে আনুন।')}</p>
                    <p className="font-semibold text-slate-700 mt-1">{bi('Thank you!', 'ধন্যবাদ!')}</p>
                  </div>
                  <div className="text-center border-t border-slate-300 pt-1 w-36">
                    <p>{bi('Authorized Signature', 'অনুমোদিত স্বাক্ষর')}</p>
                  </div>
                </div>
                <div className="relative z-10 mt-5 pt-2.5 border-t border-slate-200 flex items-center justify-between text-[10px] text-slate-400">
                  <span>{bi('Powered by', 'পরিচালনায়')} <strong className="text-[#101B3F]">{APP_IDENTITY.name}</strong></span>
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
                <span>{bi('Share WhatsApp', 'হোয়াটসঅ্যাপে শেয়ার')}</span>
              </button>
              <button
                type="button"
                onClick={handleCopySummary}
                className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg border border-slate-200 transition-colors cursor-pointer"
              >
                <Share2 className="w-4 h-4 text-slate-600" />
                <span>{copied ? bi('Copied!', 'কপি হয়েছে!') : bi('Copy Text', 'টেক্সট কপি')}</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 text-xs md:text-sm font-medium text-slate-700 hover:bg-slate-100 rounded-lg transition-colors border border-slate-200 cursor-pointer"
              >
                {bi('Close', 'বন্ধ করুন')}
              </button>
              {canPrintInvoice && (
                <>
                  <button
                    type="button"
                    onClick={handleOpenPreview}
                    title={bi('Preview formatted invoice before printing', 'প্রিন্টের আগে ইনভয়েস প্রিভিউ দেখুন')}
                    className="flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs md:text-sm font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 active:scale-95 rounded-lg border border-slate-300 transition-all cursor-pointer"
                  >
                    <Eye className="w-4 h-4 text-slate-700" />
                    <span>{bi('Print Preview', 'প্রিন্ট প্রিভিউ')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowBluetoothPrintModal(true)}
                    title={bi('Print invoice directly via Mobile Bluetooth Thermal Printer', 'মোবাইল ব্লুটুথ থার্মাল প্রিন্টারে সরাসরি ইনভয়েস প্রিন্ট করুন')}
                    className="flex items-center justify-center gap-1.5 px-3.5 py-2 text-xs md:text-sm font-semibold text-white bg-[#101B3F] hover:bg-[#1A2A5E] active:scale-95 rounded-[10px] shadow-xs transition-all cursor-pointer"
                  >
                    <Bluetooth className="w-4 h-4 text-[#5EEAD4]" />
                    <span>{bi('Bluetooth Print', 'ব্লুটুথ প্রিন্ট')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handlePrint}
                    disabled={isPrinting}
                    title={bi('Open browser print dialog for invoice', 'ইনভয়েস প্রিন্ট ডায়ালগ খুলুন')}
                    className="flex items-center justify-center gap-2 px-4 py-2 text-xs md:text-sm font-semibold text-white bg-[#087F8C] bg-gradient-to-r from-[#087F8C] to-[#10B981] hover:brightness-110 active:scale-95 disabled:opacity-60 rounded-[10px] shadow-xs transition-all cursor-pointer"
                  >
                    <Printer className="w-4 h-4" />
                    <span>{isPrinting ? bi('Opening Print...', 'প্রিন্ট খুলছে...') : bi('Print Invoice', 'ইনভয়েস প্রিন্ট')}</span>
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

      {showBluetoothPrintModal && (
        <BluetoothInvoicePrintModal
          isOpen={showBluetoothPrintModal}
          sale={sale}
          onClose={() => setShowBluetoothPrintModal(false)}
        />
      )}
    </>
  );
};
