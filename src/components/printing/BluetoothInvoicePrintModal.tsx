import React, { useState } from 'react';
import {
  BluetoothCharacterEncoding,
  BluetoothPaperWidthMm,
  InstallmentAgreement,
  Sale,
} from '../../types';
import { useBluetoothPrinter } from '../../hooks/useBluetoothPrinter';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { useTranslation } from '../../i18n';
import { bluetoothPrinterService } from '../../services/bluetoothPrinterService';
import {
  AlertTriangle,
  Bluetooth,
  BluetoothConnected,
  CheckCircle2,
  Loader2,
  Printer,
  RefreshCw,
  X,
} from 'lucide-react';

interface BluetoothInvoicePrintModalProps {
  isOpen: boolean;
  sale: Sale;
  installmentAgreement?: InstallmentAgreement | null;
  onClose: () => void;
}

export const BluetoothInvoicePrintModal: React.FC<BluetoothInvoicePrintModalProps> = ({
  isOpen,
  sale,
  installmentAgreement,
  onClose,
}) => {
  const { bi, formatMoney, formatNum } = useTranslation();
  const feedback = useActionFeedback();
  const {
    snapshot,
    preferences,
    environment,
    scanAndConnect,
    reconnectSaved,
    printSaleInvoiceBluetooth,
  } = useBluetoothPrinter();

  const [paperWidthMm, setPaperWidthMm] = useState<BluetoothPaperWidthMm>(
    preferences.paperWidthMm
  );
  const [encoding, setEncoding] = useState<BluetoothCharacterEncoding>(
    preferences.characterEncoding
  );
  const [copies, setCopies] = useState<number>(Math.max(1, preferences.printCopies || 1));
  const [includeLogo, setIncludeLogo] = useState<boolean>(
    preferences.includeBusinessLogoOnInvoice
  );
  const [includeBarcode, setIncludeBarcode] = useState<boolean>(true);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [duplicateConfirmed, setDuplicateConfirmed] = useState(false);

  if (!isOpen) return null;

  const isConnected = snapshot.status === 'connected' && Boolean(snapshot.connectedPrinter);
  const invoiceRef = `invoice:${sale.id}:${sale.invoiceNumber}`;
  const uncertainPrior = bluetoothPrinterService.hasUncertainPrintForReference(invoiceRef);

  const handleConnect = async () => {
    setError(null);
    setSuccessMsg(null);
    try {
      const dev = await scanAndConnect();
      feedback.showSuccess(
        bi('Printer Connected', 'প্রিন্টার সংযুক্ত'),
        dev.name
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to connect printer.';
      setError(msg);
    }
  };

  const handleReconnect = async () => {
    setError(null);
    setSuccessMsg(null);
    try {
      const dev = await reconnectSaved(preferences.defaultInvoicePrinterId);
      feedback.showSuccess(
        bi('Printer Reconnected', 'প্রিন্টার পুনঃসংযুক্ত'),
        dev.name
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to reconnect printer.';
      setError(msg);
    }
  };

  const handleBluetoothPrint = async () => {
    if (isSending) return;
    setError(null);
    setSuccessMsg(null);
    setIsSending(true);
    try {
      const job = await printSaleInvoiceBluetooth(sale, {
        paperWidthMm,
        characterEncoding: encoding,
        copies,
        includeLogo,
        includeInvoiceBarcode: includeBarcode,
        installmentAgreement,
        confirmDuplicateRetry: duplicateConfirmed,
      });
      setDuplicateConfirmed(false);
      setSuccessMsg(
        bi(
          `Printed ${formatNum(copies)} copy(ies) on ${job.printerName} (${job.bytesTotal} bytes).`,
          `${job.printerName}-এ ${formatNum(copies)} কপি প্রিন্ট সম্পন্ন হয়েছে।`
        )
      );
      feedback.showSuccess(
        bi('Bluetooth Invoice Printed', 'ব্লুটুথ ইনভয়েস প্রিন্ট হয়েছে'),
        `${sale.invoiceNumber} · ${job.printerName}`
      );
    } catch (err: unknown) {
      const raw = err instanceof Error ? err.message : 'Bluetooth print failed.';
      const clean = raw.replace('UNCERTAIN_DUPLICATE_GUARD: ', '');
      setError(clean);
      feedback.showError(bi('Bluetooth Print Failed', 'ব্লুটুথ প্রিন্ট ব্যর্থ'), clean);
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
        className="bg-white dark:bg-[#101B35] border border-slate-200 dark:border-[#1F3158] rounded-2xl shadow-2xl w-full max-w-md max-h-[90dvh] overflow-y-auto my-auto p-5 space-y-4 text-xs"
      >
        <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-[#1F3158]">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-[#087F8C]/15 text-[#087F8C] dark:text-[#5EEAD4] flex items-center justify-center">
              <Bluetooth className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {bi('Bluetooth Thermal Invoice Print', 'ব্লুটুথ থার্মাল ইনভয়েস প্রিন্ট')}
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {sale.invoiceNumber} · {formatMoney(sale.total)}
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

        {/* Real Connection Bar */}
        <div
          className={`p-3 rounded-xl border flex flex-col gap-2.5 ${
            isConnected
              ? 'bg-emerald-50/70 dark:bg-emerald-500/10 border-emerald-300 dark:border-emerald-500/40'
              : 'bg-slate-50 dark:bg-[#0B1428] border-slate-200 dark:border-[#1F3158]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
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
                    : bi('No Bluetooth printer connected', 'কোনো ব্লুটুথ প্রিন্টার সংযুক্ত নেই')}
                </div>
                <div className="text-[10px] text-slate-500 dark:text-slate-400">
                  {isConnected
                    ? `${snapshot.connectedPrinter?.transport === 'capacitor_native_spp' ? 'Native SPP' : 'BLE GATT'} · Ready`
                    : environment?.reasonIfUnavailable ||
                      bi('Connect a thermal printer to print directly', 'প্রিন্ট করতে প্রিন্টার সংযুক্ত করুন')}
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
                {isConnected ? bi('Switch', 'বদলান') : bi('Scan & Connect', 'স্ক্যান ও সংযোগ')}
              </button>
            </div>
          </div>
        </div>

        {/* Duplicate Print Protection Warning */}
        {uncertainPrior && (
          <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-300 dark:border-amber-500/40 text-amber-900 dark:text-amber-200 space-y-2">
            <div className="flex items-start gap-2 font-bold">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <span>
                {bi(
                  'Previous print status was uncertain (connection interrupted mid-print). Check the receipt roll before reprinting to avoid duplicates.',
                  'পূর্ববর্তী প্রিন্টের অবস্থা অনিশ্চিত ছিল। ডুপ্লিকেট এড়াতে আগে রসিদ পরীক্ষা করুন।'
                )}
              </span>
            </div>
            <label className="flex items-center gap-2 cursor-pointer font-semibold">
              <input
                type="checkbox"
                checked={duplicateConfirmed}
                onChange={e => setDuplicateConfirmed(e.target.checked)}
                className="w-4 h-4 rounded text-amber-600"
              />
              <span>
                {bi(
                  'I checked the paper roll and want to reprint this invoice',
                  'আমি কাগজ দেখেছি এবং পুনরায় প্রিন্ট করতে চাই'
                )}
              </span>
            </label>
          </div>
        )}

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

        {/* Print Options */}
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {bi('Paper Roll Width', 'কাগজের প্রস্থ')}
            </label>
            <select
              value={paperWidthMm}
              onChange={e =>
                setPaperWidthMm(Number(e.target.value) === 80 ? 80 : 58)
              }
              className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white"
            >
              <option value={58}>58mm (32 cols)</option>
              <option value={80}>80mm (48 cols)</option>
            </select>
          </div>

          <div>
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {bi('Copies', 'কপি')}
            </label>
            <input
              type="number"
              min={1}
              max={10}
              value={copies}
              onChange={e => setCopies(Math.max(1, Math.min(10, Number(e.target.value) || 1)))}
              className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white font-mono-num"
            />
          </div>

          <div className="col-span-2">
            <label className="block font-semibold text-slate-700 dark:text-slate-300 mb-1">
              {bi('Print Mode / Encoding', 'প্রিন্ট মোড / এনকোডিং')}
            </label>
            <select
              value={encoding}
              onChange={e => setEncoding(e.target.value as BluetoothCharacterEncoding)}
              className="w-full p-2.5 rounded-lg border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white"
            >
              <option value="raster">Raster Graphic (Recommended — বাংলা, ৳ &amp; Logo)</option>
              <option value="utf8">UTF-8 ESC/POS Text</option>
              <option value="cp437">CP437 Fast ASCII Text</option>
              <option value="cp858">CP858 Text</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap gap-4">
          <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300 font-medium">
            <input
              type="checkbox"
              checked={includeLogo}
              onChange={e => setIncludeLogo(e.target.checked)}
              className="w-4 h-4 rounded text-[#087F8C]"
            />
            <span>{bi('Include Store Logo', 'দোকানের লোগো যুক্ত করুন')}</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300 font-medium">
            <input
              type="checkbox"
              checked={includeBarcode}
              onChange={e => setIncludeBarcode(e.target.checked)}
              className="w-4 h-4 rounded text-[#087F8C]"
            />
            <span>{bi('Invoice Barcode', 'ইনভয়েস বারকোড')}</span>
          </label>
        </div>

        {snapshot.activeJob && (
          <div className="p-2.5 rounded-lg bg-sky-50 dark:bg-sky-500/10 border border-sky-200 dark:border-sky-500/30 flex items-center justify-between text-sky-800 dark:text-sky-200 font-semibold">
            <span>{bi('Sending bytes...', 'ডেটা পাঠানো হচ্ছে...')}</span>
            <span className="font-mono-num">
              {snapshot.activeJob.bytesSent}/{snapshot.activeJob.bytesTotal}
            </span>
          </div>
        )}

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
            disabled={!isConnected || isSending || (Boolean(uncertainPrior) && !duplicateConfirmed)}
            onClick={() => void handleBluetoothPrint()}
            className="flex items-center gap-2 px-4 py-2 min-h-[40px] rounded-lg bg-[#101B3F] hover:bg-[#1A2A5E] disabled:opacity-45 text-white font-bold cursor-pointer"
          >
            {isSending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Printer className="w-4 h-4" />
            )}
            <span>
              {isSending
                ? bi('Printing...', 'প্রিন্ট হচ্ছে...')
                : bi(`Print (${paperWidthMm}mm)`, `প্রিন্ট (${paperWidthMm}mm)`)}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
