import React, { useMemo, useState } from 'react';
import {
  BluetoothPrinterProtocol,
  LabelCodeFormat,
  LabelConfig,
  LabelTemplateId,
} from '../../types';
import { useBluetoothPrinter } from '../../hooks/useBluetoothPrinter';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { useTranslation } from '../../i18n';
import { ThermalLabelPrintItem } from '../../utils/thermalCommandBuilder';
import {
  AlertTriangle,
  Barcode,
  Bluetooth,
  BluetoothConnected,
  CheckCircle2,
  Loader2,
  RefreshCw,
  X,
} from 'lucide-react';

interface BluetoothLabelPrintModalProps {
  isOpen: boolean;
  items: ThermalLabelPrintItem[];
  initialConfig: LabelConfig;
  onClose: () => void;
}

export const BluetoothLabelPrintModal: React.FC<BluetoothLabelPrintModalProps> = ({
  isOpen,
  items,
  initialConfig,
  onClose,
}) => {
  const { bi, formatNum } = useTranslation();
  const feedback = useActionFeedback();
  const {
    snapshot,
    preferences,
    environment,
    scanAndConnect,
    reconnectSaved,
    printBarcodeLabelsBluetooth,
  } = useBluetoothPrinter();

  const [protocol, setProtocol] = useState<BluetoothPrinterProtocol>(
    preferences.labelProtocol || 'tspl'
  );
  const [template, setTemplate] = useState<LabelTemplateId>(
    initialConfig.template === 'a4_sheet' ? '40x30' : initialConfig.template
  );
  const [customWidthMm, setCustomWidthMm] = useState<number>(
    initialConfig.customWidthMm || 40
  );
  const [customHeightMm, setCustomHeightMm] = useState<number>(
    initialConfig.customHeightMm || 30
  );
  const [barcodeFormat, setBarcodeFormat] = useState<LabelCodeFormat>(
    initialConfig.barcodeFormat || 'CODE128'
  );
  const [copiesMultiplier, setCopiesMultiplier] = useState<number>(1);
  const [showShopName, setShowShopName] = useState<boolean>(initialConfig.showShopName);
  const [showProductName, setShowProductName] = useState<boolean>(initialConfig.showProductName);
  const [showVariantDetails, setShowVariantDetails] = useState<boolean>(
    initialConfig.showVariantDetails
  );
  const [showPrice, setShowPrice] = useState<boolean>(initialConfig.showPrice);
  const [showSku, setShowSku] = useState<boolean>(initialConfig.showSku);
  const [showBarcodeNumber, setShowBarcodeNumber] = useState<boolean>(
    initialConfig.showBarcodeNumber
  );

  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const totalTags = useMemo(
    () =>
      items.reduce(
        (sum, item) => sum + Math.max(1, item.copies) * Math.max(1, copiesMultiplier),
        0
      ),
    [items, copiesMultiplier]
  );

  if (!isOpen) return null;

  const isConnected = snapshot.status === 'connected' && Boolean(snapshot.connectedPrinter);

  const handleConnect = async () => {
    setError(null);
    setSuccessMsg(null);
    try {
      const dev = await scanAndConnect();
      feedback.showSuccess(bi('Printer Connected', 'প্রিন্টার সংযুক্ত'), dev.name);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to connect Bluetooth printer.');
    }
  };

  const handleReconnect = async () => {
    setError(null);
    setSuccessMsg(null);
    try {
      const dev = await reconnectSaved(preferences.defaultLabelPrinterId);
      feedback.showSuccess(bi('Printer Reconnected', 'প্রিন্টার পুনঃসংযুক্ত'), dev.name);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Unable to reconnect label printer.');
    }
  };

  const handlePrintLabels = async () => {
    if (isSending || items.length === 0) return;
    setError(null);
    setSuccessMsg(null);
    setIsSending(true);
    try {
      const effectiveItems: ThermalLabelPrintItem[] = items.map(it => ({
        ...it,
        copies: Math.max(1, it.copies) * Math.max(1, copiesMultiplier),
      }));
      const effectiveConfig: LabelConfig = {
        ...initialConfig,
        template,
        customWidthMm,
        customHeightMm,
        barcodeFormat,
        showShopName,
        showProductName,
        showVariantDetails,
        showPrice,
        showSku,
        showBarcodeNumber,
      };
      const job = await printBarcodeLabelsBluetooth(effectiveItems, effectiveConfig, {
        protocol,
      });
      setSuccessMsg(
        bi(
          `Printed ${formatNum(totalTags)} label(s) on ${job.printerName}.`,
          `${job.printerName}-এ ${formatNum(totalTags)}টি লেবেল প্রিন্ট হয়েছে।`
        )
      );
      feedback.showSuccess(
        bi('Bluetooth Labels Printed', 'ব্লুটুথ লেবেল প্রিন্ট হয়েছে'),
        `${formatNum(totalTags)} tag(s) · ${job.printerName}`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Bluetooth label print failed.';
      setError(msg);
      feedback.showError(bi('Label Print Failed', 'লেবেল প্রিন্ট ব্যর্থ'), msg);
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-[60] bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
    >
      <div
        onClick={e => e.stopPropagation()}
        className="bg-white dark:bg-[#101B35] border border-slate-200 dark:border-[#1F3158] rounded-2xl shadow-2xl w-full max-w-lg max-h-[90dvh] overflow-y-auto my-auto p-5 space-y-4 text-xs"
      >
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-[#1F3158]">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-purple-500/15 text-purple-600 dark:text-purple-400 flex items-center justify-center">
              <Barcode className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {bi('Bluetooth Barcode Label Print', 'ব্লুটুথ বারকোড লেবেল প্রিন্ট')}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {formatNum(items.length)} {bi('product(s)', 'পণ্য')} · {formatNum(totalTags)}{' '}
                {bi('total sticker(s)', 'মোট স্টিকার')}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Connection Bar */}
        <div
          className={`p-3 rounded-xl border flex items-center justify-between gap-2 ${
            isConnected
              ? 'bg-emerald-50/70 dark:bg-emerald-500/10 border-emerald-300 dark:border-emerald-500/40'
              : 'bg-slate-50 dark:bg-[#0B1428] border-slate-200 dark:border-[#1F3158]'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {isConnected ? (
              <BluetoothConnected className="w-4 h-4 text-emerald-600 shrink-0" />
            ) : (
              <Bluetooth className="w-4 h-4 text-slate-500 shrink-0" />
            )}
            <div className="min-w-0">
              <div className="font-bold text-slate-900 dark:text-white truncate">
                {isConnected
                  ? snapshot.connectedPrinter?.name
                  : bi('No Bluetooth label printer connected', 'কোনো লেবেল প্রিন্টার সংযুক্ত নেই')}
              </div>
              <div className="text-[10px] text-slate-500 dark:text-slate-400">
                {isConnected
                  ? `Protocol: ${protocol.toUpperCase()} · Calibration X:${preferences.calibration.offsetXMm}mm Y:${preferences.calibration.offsetYMm}mm`
                  : environment?.reasonIfUnavailable ||
                    bi('Connect your Bluetooth thermal label printer', 'ব্লুটুথ লেবেল প্রিন্টার সংযুক্ত করুন')}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {!isConnected && preferences.savedPrinters.length > 0 && (
              <button
                type="button"
                onClick={() => void handleReconnect()}
                className="px-2.5 py-1.5 min-h-[36px] rounded-lg border border-slate-300 dark:border-[#1F3158] bg-white dark:bg-[#101B35] text-slate-700 dark:text-slate-200 font-semibold cursor-pointer flex items-center gap-1"
              >
                <RefreshCw className="w-3 h-3" />
                <span>{bi('Reconnect', 'পুনঃসংযোগ')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleConnect()}
              disabled={environment?.canScan === false}
              className="px-2.5 py-1.5 min-h-[36px] rounded-lg bg-[#087F8C] hover:bg-[#066974] disabled:opacity-50 text-white font-bold cursor-pointer"
            >
              {isConnected ? bi('Switch', 'বদলান') : bi('Connect', 'সংযোগ')}
            </button>
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-800 dark:text-rose-200 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {successMsg && (
          <div className="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-500/10 border border-emerald-200 dark:border-emerald-500/30 text-emerald-800 dark:text-emerald-200 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
            <span>{successMsg}</span>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {bi('Label Printer Protocol', 'লেবেল প্রোটোকল')}
            </label>
            <select
              value={protocol}
              onChange={e => setProtocol(e.target.value as BluetoothPrinterProtocol)}
              className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white"
            >
              <option value="tspl">TSPL (Label Printer)</option>
              <option value="cpcl">CPCL (Mobile Label)</option>
              <option value="escpos">ESC/POS Graphics / Line</option>
              <option value="auto">Auto</option>
            </select>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {bi('Label Dimensions', 'লেবেলের মাপ')}
            </label>
            <select
              value={template}
              onChange={e => setTemplate(e.target.value as LabelTemplateId)}
              className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white"
            >
              <option value="40x30">40 × 30 mm</option>
              <option value="50x30">50 × 30 mm</option>
              <option value="50x25">50 × 25 mm</option>
              <option value="30x20">30 × 20 mm</option>
              <option value="custom">Custom Dimensions</option>
            </select>
          </div>

          {template === 'custom' && (
            <>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Width (mm)
                </label>
                <input
                  type="number"
                  min={20}
                  max={100}
                  value={customWidthMm}
                  onChange={e => setCustomWidthMm(Math.max(20, Number(e.target.value) || 40))}
                  className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white font-mono-num"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Height (mm)
                </label>
                <input
                  type="number"
                  min={15}
                  max={100}
                  value={customHeightMm}
                  onChange={e => setCustomHeightMm(Math.max(15, Number(e.target.value) || 30))}
                  className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white font-mono-num"
                />
              </div>
            </>
          )}

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {bi('Barcode Format', 'বারকোড ফরম্যাট')}
            </label>
            <select
              value={barcodeFormat}
              onChange={e => setBarcodeFormat(e.target.value as LabelCodeFormat)}
              className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white"
            >
              <option value="CODE128">CODE128</option>
              <option value="EAN13">EAN-13</option>
              <option value="QR">QR Code</option>
            </select>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {bi('Copies Multiplier', 'কপি গুণক')}
            </label>
            <input
              type="number"
              min={1}
              max={20}
              value={copiesMultiplier}
              onChange={e => setCopiesMultiplier(Math.max(1, Math.min(20, Number(e.target.value) || 1)))}
              className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white font-mono-num"
            />
          </div>
        </div>

        {/* Field Visibility Toggles */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-1">
          {[
            { label: bi('Product Name', 'পণ্যের নাম'), checked: showProductName, set: setShowProductName },
            { label: bi('Price', 'মূল্য'), checked: showPrice, set: setShowPrice },
            { label: bi('Business Name', 'দোকানের নাম'), checked: showShopName, set: setShowShopName },
            { label: bi('Variant (Size/Color)', 'ভ্যারিয়েন্ট'), checked: showVariantDetails, set: setShowVariantDetails },
            { label: bi('SKU Code', 'SKU কোড'), checked: showSku, set: setShowSku },
            { label: bi('Barcode Text', 'বারকোড নম্বর'), checked: showBarcodeNumber, set: setShowBarcodeNumber },
          ].map(opt => (
            <label
              key={opt.label}
              className="flex items-center gap-1.5 p-2 rounded-lg bg-slate-50 dark:bg-[#0B1428] border border-slate-200 dark:border-[#1F3158] cursor-pointer text-[11px] font-medium text-slate-700 dark:text-slate-300"
            >
              <input
                type="checkbox"
                checked={opt.checked}
                onChange={e => opt.set(e.target.checked)}
                className="w-3.5 h-3.5 rounded text-purple-600"
              />
              <span className="truncate">{opt.label}</span>
            </label>
          ))}
        </div>

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200 dark:border-[#1F3158]">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 min-h-[40px] rounded-lg border border-slate-200 dark:border-[#1F3158] text-slate-700 dark:text-slate-300 font-semibold cursor-pointer"
          >
            {bi('Close', 'বন্ধ করুন')}
          </button>
          <button
            type="button"
            disabled={!isConnected || isSending || items.length === 0}
            onClick={() => void handlePrintLabels()}
            className="flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-purple-600 hover:bg-purple-700 disabled:opacity-45 text-white font-bold cursor-pointer"
          >
            {isSending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Bluetooth className="w-4 h-4" />
            )}
            <span>
              {isSending
                ? bi('Printing Labels...', 'লেবেল প্রিন্ট হচ্ছে...')
                : bi(`Print ${formatNum(totalTags)} Label(s)`, `${formatNum(totalTags)}টি লেবেল প্রিন্ট`)}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
