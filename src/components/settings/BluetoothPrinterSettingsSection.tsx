import React, { useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { useBluetoothPrinter } from '../../hooks/useBluetoothPrinter';
import {
  BluetoothCharacterEncoding,
  BluetoothPaperWidthMm,
  BluetoothPrinterProtocol,
} from '../../types';
import {
  AlertTriangle,
  Barcode,
  Bluetooth,
  BluetoothConnected,
  BluetoothOff,
  CheckCircle2,
  Loader2,
  Printer,
  RefreshCw,
  Ruler,
  Sliders,
  Smartphone,
  Trash2,
  Unplug,
  Zap,
} from 'lucide-react';

export const BluetoothPrinterSettingsSection: React.FC = () => {
  const { branches, activeBranchId } = useApp();
  const actionFeedback = useActionFeedback();
  const {
    snapshot,
    preferences,
    environment,
    isRefreshingEnv,
    refreshEnvironment,
    updatePreferences,
    scanAndConnect,
    connectPrinter,
    reconnectSaved,
    disconnectPrinter,
    removeSavedPrinter,
    runConnectionTest,
    runPaperWidthTest,
    runBarcodeReadabilityTest,
    runTestInvoice,
    runTestLabel,
  } = useBluetoothPrinter();

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [showAndroidGuide, setShowAndroidGuide] = useState(false);

  const activeBranch = branches.find(b => b.id === activeBranchId) || branches[0];
  const isConnected = snapshot.status === 'connected' && Boolean(snapshot.connectedPrinter);
  const isScanningOrConnecting =
    snapshot.status === 'scanning' ||
    snapshot.status === 'connecting' ||
    snapshot.status === 'reconnecting';

  const handleScan = async () => {
    if (busyAction || isScanningOrConnecting) return;
    setLocalError(null);
    setBusyAction('scan');
    try {
      const dev = await scanAndConnect();
      actionFeedback.showSuccess('Bluetooth Printer Connected', `Connected to ${dev.name}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to scan or connect printer.';
      setLocalError(msg);
      actionFeedback.showError('Bluetooth Scan Failed', msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleReconnect = async (printerId?: string | null) => {
    if (busyAction || isScanningOrConnecting) return;
    setLocalError(null);
    setBusyAction('reconnect');
    try {
      const dev = await reconnectSaved(printerId);
      actionFeedback.showSuccess('Printer Reconnected', `Connected to ${dev.name}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Unable to reconnect saved printer.';
      setLocalError(msg);
      actionFeedback.showError('Reconnect Failed', msg);
    } finally {
      setBusyAction(null);
    }
  };

  const handleDisconnect = async () => {
    setLocalError(null);
    setBusyAction('disconnect');
    try {
      await disconnectPrinter();
      actionFeedback.showInfo('Printer Disconnected', 'Bluetooth printer session closed.');
    } finally {
      setBusyAction(null);
    }
  };

  const runCalAction = async (
    key: string,
    title: string,
    fn: () => Promise<unknown>
  ) => {
    if (busyAction) return;
    setLocalError(null);
    setBusyAction(key);
    try {
      await fn();
      actionFeedback.showSuccess(`${title} Sent`, `Printed on ${snapshot.connectedPrinter?.name || 'Bluetooth printer'}`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : `${title} failed.`;
      setLocalError(msg);
      actionFeedback.showError(`${title} Failed`, msg);
    } finally {
      setBusyAction(null);
    }
  };

  const combinedPrinters = (() => {
    const map = new Map<string, (typeof preferences.savedPrinters)[number]>();
    for (const p of preferences.savedPrinters) map.set(p.id, p);
    for (const p of snapshot.discoveredPrinters) map.set(p.id, p);
    if (snapshot.connectedPrinter) map.set(snapshot.connectedPrinter.id, snapshot.connectedPrinter);
    return Array.from(map.values());
  })();

  const bluetoothTurnedOn = environment?.bluetoothAdapterAvailable !== false && Boolean(environment?.canScan);

  return (
    <section
      data-testid="settings-bluetooth-printer-section"
      aria-labelledby="bluetooth-printer-settings-heading"
      className="bg-white dark:bg-[#101B35] rounded-xl border border-slate-200 dark:border-[#1F3158] p-5 space-y-5 text-xs shadow-xs"
    >
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-[#1F3158]">
        <div>
          <h3
            id="bluetooth-printer-settings-heading"
            className="text-sm font-bold text-[#101B3F] dark:text-white flex items-center gap-2"
          >
            <Bluetooth className="w-4 h-4 text-[#087F8C] dark:text-[#5EEAD4]" />
            <span>Printer Settings — Mobile Bluetooth Thermal &amp; Label Printing</span>
          </h3>
          <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
            Connect ESC/POS receipt printers and TSPL/CPCL barcode label printers for branch{' '}
            <strong className="text-slate-700 dark:text-slate-200">
              {activeBranch?.name || 'Active Branch'}
            </strong>
            . Existing PC/browser printing remains unchanged.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void refreshEnvironment()}
          disabled={isRefreshingEnv}
          className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-slate-200 dark:border-[#1F3158] bg-slate-50 dark:bg-[#0B1428] hover:bg-slate-100 dark:hover:bg-[#142240] text-slate-700 dark:text-slate-200 font-semibold cursor-pointer self-start"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingEnv ? 'animate-spin' : ''}`} />
          <span>Check Bluetooth</span>
        </button>
      </div>

      {/* Capability / Adapter Warning */}
      {environment && !environment.canScan && (
        <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-500/10 border border-amber-200 dark:border-amber-500/30 text-amber-900 dark:text-amber-200 flex items-start gap-2.5">
          <BluetoothOff className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-1">
            <div className="font-bold">Bluetooth Unavailable in Current Browser Context</div>
            <p className="text-[11px] leading-relaxed">
              {environment.reasonIfUnavailable ||
                'Enable Bluetooth and open PROTIVA over HTTPS in Android Chrome/Edge or the Capacitor Android app.'}
            </p>
          </div>
        </div>
      )}

      {(localError || snapshot.lastError) && (
        <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-500/10 border border-rose-200 dark:border-rose-500/30 text-rose-800 dark:text-rose-200 flex items-start justify-between gap-2">
          <div className="flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
            <span>{localError || snapshot.lastError}</span>
          </div>
          <button
            type="button"
            onClick={() => setLocalError(null)}
            className="text-[11px] font-bold underline shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* 1. CONNECTION SETTINGS */}
      <div className="rounded-xl border border-slate-200 dark:border-[#1F3158] bg-slate-50/70 dark:bg-[#0B1428]/70 p-4 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                isConnected
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : bluetoothTurnedOn
                  ? 'bg-[#087F8C]/15 text-[#087F8C] dark:text-[#5EEAD4]'
                  : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
              }`}
            >
              {isConnected ? (
                <BluetoothConnected className="w-5 h-5" />
              ) : bluetoothTurnedOn ? (
                <Bluetooth className="w-5 h-5" />
              ) : (
                <BluetoothOff className="w-5 h-5" />
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-bold text-slate-900 dark:text-white text-xs sm:text-sm">
                  {isConnected
                    ? `Connected: ${snapshot.connectedPrinter?.name}`
                    : isScanningOrConnecting
                    ? 'Scanning / Connecting...'
                    : 'No Bluetooth Printer Connected'}
                </span>
                <span
                  className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                    environment?.hasNativeAndroidBridge
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300'
                      : bluetoothTurnedOn
                      ? 'bg-sky-100 text-sky-800 dark:bg-sky-500/20 dark:text-sky-300'
                      : 'bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-300'
                  }`}
                >
                  {environment?.hasNativeAndroidBridge
                    ? 'Android Native Bridge (SPP + BLE)'
                    : bluetoothTurnedOn
                    ? 'Bluetooth ON (Web BLE GATT)'
                    : 'Bluetooth OFF / Unsupported'}
                </span>
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {isConnected
                  ? `Transport: ${
                      snapshot.connectedPrinter?.transport === 'capacitor_native_spp'
                        ? 'Android Classic SPP / Native'
                        : 'Web Bluetooth BLE GATT'
                    } · Paper: ${preferences.paperWidthMm}mm`
                  : 'Tap "Scan for Printers" to pair a BLE thermal printer or select a saved printer below.'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleScan}
              disabled={Boolean(busyAction) || isScanningOrConnecting || environment?.canScan === false}
              className="flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] rounded-lg bg-[#087F8C] hover:bg-[#066974] disabled:opacity-50 text-white font-bold cursor-pointer"
            >
              {busyAction === 'scan' || isScanningOrConnecting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Bluetooth className="w-3.5 h-3.5" />
              )}
              <span>Scan for Printers</span>
            </button>

            {!isConnected && preferences.savedPrinters.length > 0 && (
              <button
                type="button"
                onClick={() => void handleReconnect()}
                disabled={Boolean(busyAction) || isScanningOrConnecting}
                className="flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-slate-300 dark:border-[#1F3158] bg-white dark:bg-[#101B35] hover:bg-slate-100 dark:hover:bg-[#16264B] text-slate-800 dark:text-slate-100 font-semibold cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Reconnect Saved</span>
              </button>
            )}

            {isConnected && (
              <>
                <button
                  type="button"
                  onClick={() => void runCalAction('quick-test', 'Connection Test', runConnectionTest)}
                  disabled={Boolean(busyAction)}
                  className="flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white font-bold cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Test Print</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleDisconnect()}
                  disabled={Boolean(busyAction)}
                  className="flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-rose-300 dark:border-rose-500/40 bg-rose-50 dark:bg-rose-500/10 hover:bg-rose-100 text-rose-700 dark:text-rose-300 font-semibold cursor-pointer"
                >
                  <Unplug className="w-3.5 h-3.5" />
                  <span>Disconnect</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Active Print Job Progress */}
        {snapshot.activeJob && (
          <div className="p-3 rounded-lg bg-sky-50 dark:bg-sky-500/10 border border-sky-200 dark:border-sky-500/30 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sky-900 dark:text-sky-200 font-semibold">
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>
                Sending to {snapshot.activeJob.printerName} ({snapshot.activeJob.bytesSent}/
                {snapshot.activeJob.bytesTotal} bytes)
              </span>
            </div>
            <span className="font-mono-num font-bold text-sky-700 dark:text-sky-300">
              {Math.round(
                (snapshot.activeJob.bytesSent / Math.max(1, snapshot.activeJob.bytesTotal)) * 100
              )}
              %
            </span>
          </div>
        )}

        {/* Saved & Available Printers List */}
        <div className="space-y-2">
          <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Saved &amp; Discovered Printers ({combinedPrinters.length})
          </div>
          {combinedPrinters.length === 0 ? (
            <div className="p-3 rounded-lg border border-dashed border-slate-300 dark:border-[#1F3158] text-slate-500 dark:text-slate-400 text-center">
              No printers paired in this branch yet. Power on your thermal printer and tap{' '}
              <strong>Scan for Printers</strong>.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {combinedPrinters.map(printer => {
                const active = snapshot.connectedPrinter?.id === printer.id && isConnected;
                return (
                  <div
                    key={printer.id}
                    className={`p-3 rounded-xl border flex items-center justify-between gap-2 ${
                      active
                        ? 'border-emerald-400 bg-emerald-50/70 dark:bg-emerald-500/10 dark:border-emerald-500/40'
                        : 'border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#101B35]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 dark:text-white truncate flex items-center gap-1.5">
                        {active && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                        <span className="truncate">{printer.name}</span>
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                        {printer.transport === 'capacitor_native_spp' ? 'Native SPP' : 'BLE GATT'} ·{' '}
                        {printer.protocol.toUpperCase()} · {printer.paperWidthMm}mm
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {!active ? (
                        <button
                          type="button"
                          onClick={() => void connectPrinter(printer)}
                          disabled={Boolean(busyAction) || isScanningOrConnecting}
                          className="px-2.5 py-1.5 min-h-[36px] rounded-lg bg-[#101B3F] hover:bg-[#1A2A5E] text-white font-semibold text-[11px] cursor-pointer"
                        >
                          Connect
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleDisconnect()}
                          className="px-2.5 py-1.5 min-h-[36px] rounded-lg border border-rose-300 text-rose-700 dark:text-rose-300 font-semibold text-[11px] cursor-pointer"
                        >
                          Disconnect
                        </button>
                      )}
                      <button
                        type="button"
                        title="Forget saved printer"
                        onClick={() => removeSavedPrinter(printer.id)}
                        className="p-2 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 2. PRINTER CONFIGURATION */}
      <div className="rounded-xl border border-slate-200 dark:border-[#1F3158] p-4 space-y-4">
        <div className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <Sliders className="w-4 h-4 text-[#087F8C] dark:text-[#5EEAD4]" />
          <span>Printer Configuration (Scoped to User + Business + Branch)</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Default Invoice Printer
            </label>
            <select
              value={preferences.defaultInvoicePrinterId || ''}
              onChange={e =>
                updatePreferences({ defaultInvoicePrinterId: e.target.value || null })
              }
              className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
            >
              <option value="">Active Connected Printer</option>
              {combinedPrinters.map(p => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.paperWidthMm}mm)
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Default Label Printer
            </label>
            <select
              value={preferences.defaultLabelPrinterId || ''}
              onChange={e =>
                updatePreferences({ defaultLabelPrinterId: e.target.value || null })
              }
              className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
            >
              <option value="">Active Connected Printer</option>
              {combinedPrinters.map(p => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.protocol.toUpperCase()})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Thermal Paper Width
            </label>
            <select
              value={preferences.paperWidthMm}
              onChange={e =>
                updatePreferences({
                  paperWidthMm: Number(e.target.value) === 80 ? 80 : (58 as BluetoothPaperWidthMm),
                })
              }
              className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
            >
              <option value={58}>58mm Receipt Roll (32 cols / 384px)</option>
              <option value={80}>80mm Receipt Roll (48 cols / 576px)</option>
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Invoice Printer Protocol
            </label>
            <select
              value={preferences.protocol}
              onChange={e =>
                updatePreferences({ protocol: e.target.value as BluetoothPrinterProtocol })
              }
              className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
            >
              <option value="escpos">ESC/POS (Standard Thermal Receipt)</option>
              <option value="auto">Auto Detect from Printer</option>
              <option value="cpcl">CPCL Mode</option>
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Barcode Label Protocol
            </label>
            <select
              value={preferences.labelProtocol}
              onChange={e =>
                updatePreferences({ labelProtocol: e.target.value as BluetoothPrinterProtocol })
              }
              className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
            >
              <option value="tspl">TSPL (TSC / Xprinter / Rongta Label)</option>
              <option value="cpcl">CPCL (Zebra / Portable Label)</option>
              <option value="escpos">ESC/POS Graphics / Line Mode</option>
              <option value="auto">Auto Detect</option>
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Character Encoding / Mode
            </label>
            <select
              value={preferences.characterEncoding}
              onChange={e =>
                updatePreferences({
                  characterEncoding: e.target.value as BluetoothCharacterEncoding,
                })
              }
              className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
            >
              <option value="raster">Raster Graphic Mode (Best for বাংলা, ৳ &amp; Logo)</option>
              <option value="utf8">UTF-8 Direct Text</option>
              <option value="cp437">CP437 Fast Text (Tk fallback)</option>
              <option value="cp858">CP858 Western Text (Tk fallback)</option>
              <option value="iso88591">ISO-8859-1 Text</option>
            </select>
          </div>

          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Print Density (1–15)
            </label>
            <input
              type="number"
              min={1}
              max={15}
              value={preferences.printDensity}
              onChange={e =>
                updatePreferences({
                  printDensity: Math.max(1, Math.min(15, Number(e.target.value) || 8)),
                })
              }
              className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg font-mono-num"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Print Speed (1–8)
            </label>
            <input
              type="number"
              min={1}
              max={8}
              value={preferences.printSpeed}
              onChange={e =>
                updatePreferences({
                  printSpeed: Math.max(1, Math.min(8, Number(e.target.value) || 4)),
                })
              }
              className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg font-mono-num"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Default Print Copies
            </label>
            <input
              type="number"
              min={1}
              max={10}
              value={preferences.printCopies}
              onChange={e =>
                updatePreferences({
                  printCopies: Math.max(1, Math.min(10, Number(e.target.value) || 1)),
                })
              }
              className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg font-mono-num"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-5 pt-1">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={preferences.autoCut}
              onChange={e => updatePreferences({ autoCut: e.target.checked })}
              className="w-4 h-4 rounded text-[#087F8C] focus:ring-[#087F8C]"
            />
            <span className="font-medium text-slate-700 dark:text-slate-300">
              Auto-cut paper after invoice (GS V 66)
            </span>
          </label>

          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={preferences.includeBusinessLogoOnInvoice}
              onChange={e =>
                updatePreferences({ includeBusinessLogoOnInvoice: e.target.checked })
              }
              className="w-4 h-4 rounded text-[#087F8C] focus:ring-[#087F8C]"
            />
            <span className="font-medium text-slate-700 dark:text-slate-300">
              Print Store Logo Bitmap on Bluetooth Invoices
            </span>
          </label>
        </div>
      </div>

      {/* 3. TEST & CALIBRATION */}
      <div className="rounded-xl border border-slate-200 dark:border-[#1F3158] p-4 space-y-4">
        <div className="font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <Ruler className="w-4 h-4 text-[#087F8C] dark:text-[#5EEAD4]" />
          <span>Test &amp; Label Calibration</span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Label X Offset (mm)
            </label>
            <input
              type="number"
              step="0.5"
              min={-15}
              max={15}
              value={preferences.calibration.offsetXMm}
              onChange={e =>
                updatePreferences({
                  calibration: {
                    ...preferences.calibration,
                    offsetXMm: Number(e.target.value) || 0,
                  },
                })
              }
              className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg font-mono-num"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Label Y Offset (mm)
            </label>
            <input
              type="number"
              step="0.5"
              min={-15}
              max={15}
              value={preferences.calibration.offsetYMm}
              onChange={e =>
                updatePreferences({
                  calibration: {
                    ...preferences.calibration,
                    offsetYMm: Number(e.target.value) || 0,
                  },
                })
              }
              className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg font-mono-num"
            />
          </div>

          <div>
            <label className="block font-medium text-slate-700 dark:text-slate-300 mb-1">
              Sticker Gap Size (mm)
            </label>
            <input
              type="number"
              step="0.5"
              min={0}
              max={10}
              value={preferences.calibration.gapMm}
              onChange={e =>
                updatePreferences({
                  calibration: {
                    ...preferences.calibration,
                    gapMm: Number(e.target.value) || 0,
                  },
                })
              }
              className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg font-mono-num"
            />
          </div>
        </div>

        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            disabled={!isConnected || Boolean(busyAction)}
            onClick={() => void runCalAction('test-inv', 'Test Invoice', runTestInvoice)}
            className="flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg bg-[#101B3F] hover:bg-[#192B63] disabled:opacity-45 text-white font-semibold cursor-pointer"
          >
            {busyAction === 'test-inv' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Printer className="w-3.5 h-3.5" />
            )}
            <span>Test Invoice</span>
          </button>

          <button
            type="button"
            disabled={!isConnected || Boolean(busyAction)}
            onClick={() => void runCalAction('test-lbl', 'Test Barcode Label', runTestLabel)}
            className="flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg bg-purple-600 hover:bg-purple-700 disabled:opacity-45 text-white font-semibold cursor-pointer"
          >
            {busyAction === 'test-lbl' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Barcode className="w-3.5 h-3.5" />
            )}
            <span>Test Barcode Label</span>
          </button>

          <button
            type="button"
            disabled={!isConnected || Boolean(busyAction)}
            onClick={() => void runCalAction('cal-conn', 'Connection Test', runConnectionTest)}
            className="flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-slate-300 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] hover:bg-slate-100 disabled:opacity-45 text-slate-800 dark:text-slate-100 font-semibold cursor-pointer"
          >
            <Zap className="w-3.5 h-3.5 text-emerald-600" />
            <span>Connection Test</span>
          </button>

          <button
            type="button"
            disabled={!isConnected || Boolean(busyAction)}
            onClick={() => void runCalAction('cal-width', 'Paper Width Test', runPaperWidthTest)}
            className="flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-slate-300 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] hover:bg-slate-100 disabled:opacity-45 text-slate-800 dark:text-slate-100 font-semibold cursor-pointer"
          >
            <Ruler className="w-3.5 h-3.5 text-[#087F8C]" />
            <span>Paper Width Test ({preferences.paperWidthMm}mm)</span>
          </button>

          <button
            type="button"
            disabled={!isConnected || Boolean(busyAction)}
            onClick={() =>
              void runCalAction('cal-barcode', 'Barcode Readability Test', runBarcodeReadabilityTest)
            }
            className="flex items-center gap-1.5 px-3 py-2 min-h-[40px] rounded-lg border border-slate-300 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] hover:bg-slate-100 disabled:opacity-45 text-slate-800 dark:text-slate-100 font-semibold cursor-pointer"
          >
            <Barcode className="w-3.5 h-3.5 text-purple-600" />
            <span>Barcode Readability Test</span>
          </button>
        </div>
      </div>

      {/* 4. HARDWARE COMPATIBILITY & CAPACITOR ANDROID NATIVE SPP NOTE */}
      <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-[#0B1428] border border-slate-200 dark:border-[#1F3158] space-y-2">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div className="flex items-center gap-2 font-bold text-slate-800 dark:text-slate-200">
            <Smartphone className="w-4 h-4 text-[#087F8C]" />
            <span>Android Browser vs. Bluetooth Classic SPP Printer Compatibility</span>
          </div>
          <button
            type="button"
            onClick={() => setShowAndroidGuide(v => !v)}
            className="text-[11px] font-bold text-[#087F8C] dark:text-[#5EEAD4] underline self-start sm:self-auto cursor-pointer"
          >
            {showAndroidGuide ? 'Hide Native Bridge Details' : 'Show Capacitor Android Bridge Setup'}
          </button>
        </div>
        <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
          Mobile browsers (Chrome/Edge on Android) support <strong>BLE (Bluetooth Low Energy GATT)</strong> thermal
          printers directly over HTTPS. Many affordable 58mm/80mm thermal printers only advertise{' '}
          <strong>Bluetooth Classic SPP (RFCOMM)</strong>, which browsers cannot access due to Web Bluetooth
          standards — those require wrapping PROTIVA with Capacitor Android and our native bridge plugin.
        </p>
        {showAndroidGuide && (
          <div className="p-3 rounded-lg bg-white dark:bg-[#101B35] border border-slate-200 dark:border-[#1F3158] text-[11px] text-slate-700 dark:text-slate-300 space-y-1.5">
            <div className="font-bold">Native Bridge Interface: window.ProtivaAndroidPrinter / Capacitor.Plugins.ProtivaPrinter</div>
            <div>
              Required Android Permissions: <code>BLUETOOTH_SCAN</code>, <code>BLUETOOTH_CONNECT</code> (Android 12+),{' '}
              <code>BLUETOOTH</code>, <code>ACCESS_FINE_LOCATION</code> (Android &le;11).
            </div>
            <div>
              RFCOMM SPP UUID: <code>00001101-0000-1000-8000-00805F9B34FB</code>. Implemented methods:{' '}
              <code>isBluetoothEnabled</code>, <code>scanPrinters</code>, <code>connectPrinter</code>,{' '}
              <code>disconnectPrinter</code>, <code>writeBytes(id, base64)</code>.
            </div>
          </div>
        )}
      </div>
    </section>
  );
};
