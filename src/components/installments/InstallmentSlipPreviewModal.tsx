import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Branch,
  Customer,
  InstallmentAgreement,
  InstallmentSlipLanguage,
  ShopSettings,
} from '../../types';
import {
  buildInstallmentSlipHtml,
  downloadInstallmentSlipPdf,
  printInstallmentSlip,
} from '../../utils/installmentSlipExport';
import {
  computeSlipPreviewLayoutMetrics,
  INSTALLMENT_SLIP_A4_HEIGHT_PX,
  INSTALLMENT_SLIP_MAX_ZOOM,
  INSTALLMENT_SLIP_MIN_ZOOM,
} from '../../utils/installmentUtils';
import { cancelActivePrintJob } from '../../utils/printEngine';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { useDeviceLayout } from '../../hooks/useDeviceLayout';
import { useTranslation } from '../../i18n';
import {
  Download,
  Eye,
  Languages,
  Loader2,
  Maximize2,
  Printer,
  ShieldCheck,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';

interface InstallmentSlipPreviewModalProps {
  isOpen: boolean;
  agreement: InstallmentAgreement | null;
  customer?: Customer | null;
  settings: ShopSettings;
  activeBranch?: Branch | null;
  initialLanguage?: InstallmentSlipLanguage;
  onClose: () => void;
}

const LANGUAGE_OPTIONS: { id: InstallmentSlipLanguage; label: string; shortLabel: string }[] = [
  { id: 'bn', label: 'বাংলা (Default)', shortLabel: 'বাংলা' },
  { id: 'en', label: 'English', shortLabel: 'English' },
  { id: 'both', label: 'বাংলা + English', shortLabel: 'বাংলা + EN' },
];

export const InstallmentSlipPreviewModal: React.FC<InstallmentSlipPreviewModalProps> = ({
  isOpen,
  agreement,
  customer,
  settings,
  activeBranch,
  initialLanguage = 'bn',
  onClose,
}) => {
  const feedback = useActionFeedback();
  const { bi, formatNum } = useTranslation();
  const deviceLayout = useDeviceLayout();
  const previewViewportRef = useRef<HTMLDivElement | null>(null);
  const previewIframeRef = useRef<HTMLIFrameElement | null>(null);

  const [slipLanguage, setSlipLanguage] = useState<InstallmentSlipLanguage>(initialLanguage);
  const [fitToScreen, setFitToScreen] = useState<boolean>(true);
  const [manualZoom, setManualZoom] = useState<number | null>(null);
  const [containerWidthPx, setContainerWidthPx] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1024
  );
  const [docHeightPx, setDocHeightPx] = useState<number>(INSTALLMENT_SLIP_A4_HEIGHT_PX);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [isPrinting, setIsPrinting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      cancelActivePrintJob();
    };
  }, []);

  useEffect(() => {
    if (!isOpen) {
      cancelActivePrintJob();
      setIsPrinting(false);
      return;
    }
    // Automatically reset to proportional Fit-to-Screen whenever slip preview opens
    setFitToScreen(true);
    setManualZoom(null);
    setDocHeightPx(INSTALLMENT_SLIP_A4_HEIGHT_PX);
  }, [isOpen, agreement?.id]);

  useEffect(() => {
    setSlipLanguage(initialLanguage);
  }, [initialLanguage, agreement?.id]);

  // Measure preview viewport width dynamically across device sizes, orientations, and resizes
  useEffect(() => {
    if (!isOpen) return;
    const node = previewViewportRef.current;
    const updateWidth = () => {
      const measured = node?.clientWidth || deviceLayout.viewport.width || window.innerWidth;
      if (measured > 0) {
        setContainerWidthPx(measured);
      }
    };
    updateWidth();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && node) {
      observer = new ResizeObserver(entries => {
        for (const entry of entries) {
          const w = entry.contentRect?.width || node.clientWidth;
          if (w > 0) setContainerWidthPx(Math.round(w));
        }
      });
      observer.observe(node);
    }

    window.addEventListener('resize', updateWidth);
    window.addEventListener('orientationchange', updateWidth);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updateWidth);
      window.removeEventListener('orientationchange', updateWidth);
    };
  }, [isOpen, deviceLayout.viewport.width]);

  const slipHtml = useMemo(() => {
    if (!agreement) return '';
    return buildInstallmentSlipHtml({
      agreement,
      settings,
      activeBranch,
      customer,
      language: slipLanguage,
    });
  }, [agreement, settings, activeBranch, customer, slipLanguage]);

  const syncIframeHeight = useCallback(() => {
    try {
      const doc = previewIframeRef.current?.contentDocument;
      if (!doc) return;
      const sheet = doc.querySelector('.slip-sheet') as HTMLElement | null;
      const measured = Math.max(
        sheet?.scrollHeight || 0,
        doc.body?.scrollHeight || 0,
        doc.documentElement?.scrollHeight || 0
      );
      if (measured > 0) {
        setDocHeightPx(Math.max(INSTALLMENT_SLIP_A4_HEIGHT_PX, measured));
      }
    } catch {
      // ignore sandbox access edge cases
    }
  }, []);

  useEffect(() => {
    if (!isOpen || !slipHtml) return;
    const t1 = window.setTimeout(syncIframeHeight, 120);
    const t2 = window.setTimeout(syncIframeHeight, 450);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [isOpen, slipHtml, syncIframeHeight]);

  const layoutMetrics = useMemo(
    () =>
      computeSlipPreviewLayoutMetrics({
        containerWidthPx,
        horizontalPaddingPx: deviceLayout.isMobile ? 20 : 40,
        docHeightPx,
        manualZoom,
        fitToScreen,
        maxFitScale: deviceLayout.isDesktop ? 0.9 : 0.98,
      }),
    [containerWidthPx, deviceLayout.isMobile, deviceLayout.isDesktop, docHeightPx, manualZoom, fitToScreen]
  );

  if (!isOpen || !agreement) return null;

  const handleClose = () => {
    cancelActivePrintJob();
    setIsPrinting(false);
    onClose();
  };

  const handleFitToScreen = () => {
    setFitToScreen(true);
    setManualZoom(null);
  };

  const handleZoomOut = () => {
    const base = layoutMetrics.effectiveScale;
    const next = Math.max(
      INSTALLMENT_SLIP_MIN_ZOOM,
      Number((base - 0.1).toFixed(2))
    );
    setFitToScreen(false);
    setManualZoom(next);
  };

  const handleZoomIn = () => {
    const base = layoutMetrics.effectiveScale;
    const next = Math.min(
      INSTALLMENT_SLIP_MAX_ZOOM,
      Number((base + 0.1).toFixed(2))
    );
    setFitToScreen(false);
    setManualZoom(next);
  };

  const handlePrint = () => {
    if (isPrinting) return;
    setActionError(null);
    setIsPrinting(true);
    try {
      const res = printInstallmentSlip({
        agreement,
        settings,
        activeBranch,
        customer,
        language: slipLanguage,
      });
      if (res.opened) {
        feedback.showInfo(
          bi('Print dialog opened', 'প্রিন্ট ডায়ালগ খোলা হয়েছে'),
          bi(`Customer slip ${agreement.agreementCode} ready for printing.`, `ক্রেতার স্লিপ ${agreement.agreementCode} প্রিন্টের জন্য প্রস্তুত।`)
        );
      } else if (!res.cancelled) {
        const msg = res.error || bi('Could not open system print dialog.', 'প্রিন্ট ডায়ালগ খোলা যায়নি।');
        setActionError(msg);
        feedback.showError(bi('Print failed', 'প্রিন্ট ব্যর্থ'), msg, { onRetry: handlePrint });
      }
    } catch (err: any) {
      const msg = err?.message || bi('Could not open system print dialog.', 'প্রিন্ট ডায়ালগ খোলা যায়নি।');
      setActionError(msg);
      feedback.showError(bi('Print failed', 'প্রিন্ট ব্যর্থ'), msg, { onRetry: handlePrint });
    } finally {
      setIsPrinting(false);
    }
  };

  const handleDownloadPdf = async () => {
    if (isDownloadingPdf) return;
    setActionError(null);
    setIsDownloadingPdf(true);
    const loadingId = feedback.showLoading(bi('Generating A4 PDF...', 'A4 পিডিএফ তৈরি হচ্ছে...'), agreement.agreementCode);
    try {
      await downloadInstallmentSlipPdf({
        agreement,
        settings,
        activeBranch,
        customer,
        language: slipLanguage,
      });
      feedback.showSuccess(
        bi('Slip PDF Downloaded', 'স্লিপ পিডিএফ ডাউনলোড হয়েছে'),
        bi(`Saved ${agreement.agreementCode} as A4 PDF.`, `${agreement.agreementCode} A4 পিডিএফ হিসেবে সংরক্ষিত হয়েছে।`),
        loadingId
      );
    } catch (err: any) {
      const msg = err?.message || bi('Failed to generate A4 PDF. Please try printing to PDF.', 'A4 পিডিএফ তৈরি করা যায়নি। প্রিন্ট থেকে পিডিএফ চেষ্টা করুন।');
      setActionError(msg);
      feedback.showError(bi('PDF download failed', 'পিডিএফ ডাউনলোড ব্যর্থ'), msg, { id: loadingId, onRetry: handleDownloadPdf });
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  const zoomPercent = Math.round(layoutMetrics.effectiveScale * 100);

  return (
    <div
      data-testid="installment-slip-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-slate-950/70 backdrop-blur-xs overflow-hidden no-print"
    >
      <div className="bg-white dark:bg-[#101B3F] rounded-none sm:rounded-2xl shadow-2xl border border-slate-200 dark:border-[#243B70] w-full max-w-5xl h-[100dvh] sm:h-auto sm:max-h-[94vh] flex flex-col overflow-hidden">
        {/* Top Toolbar */}
        <div className="px-3 py-2.5 sm:px-4 sm:py-3 border-b border-slate-200 dark:border-[#243B70] bg-slate-50 dark:bg-[#0D1736] flex flex-col gap-2 shrink-0">
          {/* Header Row */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-lg bg-[#0B2A6B] text-white flex items-center justify-center shrink-0">
                <Eye className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white truncate">
                  {bi('Customer Installment Slip', 'ক্রেতার কিস্তি স্লিপ')} · {agreement.agreementCode}
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {agreement.customerName} ({agreement.customerMobile || bi('No phone', 'ফোন নেই')}) · {bi('A4 Portrait', 'A4 পোর্ট্রেট')}
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleClose}
              aria-label={bi('Close Preview', 'প্রিভিউ বন্ধ করুন')}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center text-slate-500 hover:text-slate-800 dark:text-slate-300 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-white/10 rounded-lg transition-colors cursor-pointer shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Language & Responsive Zoom Controls Row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Language Switcher */}
            <div className="flex items-center gap-1 bg-slate-200/80 dark:bg-[#182954] p-1 rounded-lg max-w-full overflow-x-auto no-scrollbar">
              <Languages className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300 ml-1 mr-0.5 hidden sm:block shrink-0" />
              {LANGUAGE_OPTIONS.map(opt => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSlipLanguage(opt.id)}
                  className={`px-2.5 py-1.5 sm:py-1 min-h-[34px] sm:min-h-0 rounded-md text-[11px] font-semibold whitespace-nowrap shrink-0 transition-all cursor-pointer ${
                    slipLanguage === opt.id
                      ? 'bg-[#0B2A6B] text-white shadow-xs'
                      : 'text-slate-700 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <span className="sm:hidden">{opt.shortLabel}</span>
                  <span className="hidden sm:inline">{opt.label}</span>
                </button>
              ))}
            </div>

            {/* Responsive Zoom Controls (Visible on Mobile, Tablet & Desktop; does NOT affect Print/PDF) */}
            <div
              data-testid="slip-zoom-controls"
              className="flex items-center gap-1 bg-white dark:bg-[#101B3F] border border-slate-200 dark:border-[#243B70] rounded-lg p-0.5 shrink-0"
            >
              <button
                type="button"
                data-testid="slip-zoom-fit"
                onClick={handleFitToScreen}
                aria-pressed={fitToScreen}
                title={bi('Fit A4 Slip to Screen Width', 'স্ক্রিন অনুযায়ী ফিট করুন')}
                className={`inline-flex items-center gap-1 px-2 py-1 min-h-[32px] rounded-md text-[11px] font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  fitToScreen
                    ? 'bg-emerald-600 text-white shadow-xs'
                    : 'text-slate-700 dark:text-slate-200 hover:bg-emerald-50 dark:hover:bg-emerald-950/40'
                }`}
              >
                <Maximize2 className="w-3 h-3" />
                <span>{bi('Fit', 'ফিট')}</span>
              </button>

              <button
                type="button"
                data-testid="slip-zoom-out"
                onClick={handleZoomOut}
                disabled={!fitToScreen && layoutMetrics.effectiveScale <= INSTALLMENT_SLIP_MIN_ZOOM}
                title={bi('Zoom Out', 'ছোট করুন')}
                aria-label={bi('Zoom Out', 'ছোট করুন')}
                className="min-w-[32px] min-h-[32px] flex items-center justify-center text-slate-600 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 disabled:opacity-40 rounded-md cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>

              <span
                data-testid="slip-zoom-percent"
                className="text-[11px] font-mono font-semibold tabular-nums text-slate-700 dark:text-slate-200 w-10 text-center select-none"
              >
                {formatNum(zoomPercent)}%
              </span>

              <button
                type="button"
                data-testid="slip-zoom-in"
                onClick={handleZoomIn}
                disabled={!fitToScreen && layoutMetrics.effectiveScale >= INSTALLMENT_SLIP_MAX_ZOOM}
                title={bi('Zoom In', 'বড় করুন')}
                aria-label={bi('Zoom In', 'বড় করুন')}
                className="min-w-[32px] min-h-[32px] flex items-center justify-center text-slate-600 dark:text-slate-200 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/10 disabled:opacity-40 rounded-md cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>

        {/* Privacy Notice */}
        <div className="px-3 sm:px-4 py-1.5 bg-sky-50 dark:bg-sky-950/40 border-b border-sky-200 dark:border-sky-800/60 text-sky-900 dark:text-sky-200 text-[11px] flex items-center gap-1.5 shrink-0">
          <ShieldCheck className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400 shrink-0" />
          <span className="leading-snug">
            {bi(
              'Customer Copy preserves privacy: NID numbers are masked, raw NID photos are omitted, and internal Last Payment Date / Remaining Due are hidden from printed copies.',
              'ক্রেতার কপিতে গোপনীয়তা সংরক্ষিত থাকে: এনআইডি নম্বর মাস্ক করা থাকে, এনআইডি ছবি প্রিন্ট হয় না এবং অভ্যন্তরীণ বকেয়া তথ্য গোপন থাকে।'
            )}
          </span>
        </div>

        {actionError && (
          <div className="px-4 py-2 bg-rose-50 border-b border-rose-200 text-rose-800 text-xs font-medium shrink-0">
            {actionError}
          </div>
        )}

        {/* Scrollable A4 Preview Canvas (Block scroll container + mx-auto avoids negative left flex-crop on mobile) */}
        <div
          ref={previewViewportRef}
          data-testid="slip-preview-viewport"
          className="flex-1 overflow-auto bg-slate-200/80 dark:bg-[#081024] px-2.5 py-3 sm:p-5"
        >
          <div
            data-testid="slip-preview-paper"
            style={{
              width: `${layoutMetrics.scaledWidthPx}px`,
              height: `${layoutMetrics.scaledHeightPx}px`,
            }}
            className="mx-auto relative bg-white print-paper-white shadow-xl border border-slate-300 rounded-md overflow-hidden"
          >
            <iframe
              ref={previewIframeRef}
              data-testid="slip-preview-iframe"
              title={`${bi('Installment Slip Preview', 'কিস্তি স্লিপ প্রিভিউ')} - ${agreement.agreementCode}`}
              srcDoc={slipHtml}
              scrolling="no"
              onLoad={syncIframeHeight}
              style={{
                width: `${layoutMetrics.docWidthPx}px`,
                height: `${layoutMetrics.docHeightPx}px`,
                transform: `scale(${layoutMetrics.effectiveScale})`,
                transformOrigin: 'top left',
                border: 'none',
              }}
              className="block bg-white"
            />
          </div>
        </div>

        {/* Bottom Action Bar */}
        <div className="px-3 py-2.5 sm:px-4 sm:py-3 bg-white dark:bg-[#0D1736] border-t border-slate-200 dark:border-[#243B70] flex flex-wrap items-center justify-between gap-2 shrink-0 adp-safe-bottom">
          <span className="text-[11px] text-slate-500 dark:text-slate-400 hidden sm:inline">
            {bi('Duration:', 'মেয়াদ:')} <strong className="text-slate-800 dark:text-slate-200">{formatNum(agreement.durationMonths)} {bi('Month(s)', 'মাস')}</strong> · {bi('Schedule rows auto-synced', 'সময়সূচি স্বয়ংক্রিয়ভাবে সিঙ্ক হয়েছে')}
          </span>

          <div className="flex flex-wrap items-center justify-end gap-2 w-full sm:w-auto sm:ml-auto">
            <button
              type="button"
              onClick={handleClose}
              className="px-3 py-2 min-h-[40px] sm:min-h-0 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-[#182954] hover:bg-slate-200 dark:hover:bg-[#243B70] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {bi('Close', 'বন্ধ করুন')}
            </button>
            <button
              type="button"
              onClick={handleDownloadPdf}
              disabled={isDownloadingPdf}
              className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3.5 sm:px-4 py-2 min-h-[40px] sm:min-h-0 text-xs font-bold text-white bg-[#0B2A6B] hover:brightness-110 disabled:opacity-60 rounded-lg shadow-xs transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isDownloadingPdf ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Download className="w-4 h-4" />
              )}
              <span>{isDownloadingPdf ? bi('Generating PDF...', 'পিডিএফ তৈরি হচ্ছে...') : bi('Download A4 PDF', 'A4 পিডিএফ ডাউনলোড')}</span>
            </button>
            <button
              type="button"
              onClick={handlePrint}
              disabled={isPrinting}
              className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3.5 sm:px-4 py-2 min-h-[40px] sm:min-h-0 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 rounded-lg shadow-xs transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isPrinting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Printer className="w-4 h-4" />
              )}
              <span>{isPrinting ? bi('Opening Print...', 'প্রিন্ট খুলছে...') : bi('Print Slip', 'স্লিপ প্রিন্ট করুন')}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
