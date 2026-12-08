import React, { useEffect, useState } from 'react';
import { QrCodeSvg } from '../barcodes/QrCodeSvg';
import { useTranslation } from '../../i18n/LanguageContext';
import { APP_IDENTITY } from '../../config/appIdentity';
import {
  formatCountdownClock,
  getPairingCountdownSeconds,
  getPairingStatusLabel,
  PairingUiState,
  WirelessPairingSession,
  WirelessScanEvent,
} from '../../utils/wirelessPairingProtocol';
import {
  Smartphone,
  Wifi,
  WifiOff,
  CheckCircle2,
  AlertTriangle,
  Clock,
  RefreshCw,
  X,
  Unlink,
  ShieldCheck,
  Store,
  Loader2,
  Copy,
  Check,
  Minimize2,
} from 'lucide-react';

interface PhonePairingModalProps {
  isOpen: boolean;
  session: WirelessPairingSession | null;
  qrPayload: string;
  rawToken: string;
  uiState: PairingUiState;
  isCreating: boolean;
  errorMessage: string | null;
  lastReceivedEvent: WirelessScanEvent | null;
  scanCount: number;
  activeBranchName: string;
  onCloseKeepConnected: () => void;
  onRegenerateQr: () => void;
  onDisconnect: () => void;
}

export const PhonePairingModal: React.FC<PhonePairingModalProps> = ({
  isOpen,
  session,
  qrPayload,
  rawToken,
  uiState,
  isCreating,
  errorMessage,
  lastReceivedEvent,
  scanCount,
  activeBranchName,
  onCloseKeepConnected,
  onRegenerateQr,
  onDisconnect,
}) => {
  const { bi, formatNum } = useTranslation();
  const [countdownSec, setCountdownSec] = useState<number>(120);
  const [copiedCode, setCopiedCode] = useState(false);

  useEffect(() => {
    if (!isOpen || !session) return;
    const syncClock = () => {
      setCountdownSec(getPairingCountdownSeconds(session, Date.now()));
    };
    syncClock();
    const timer = window.setInterval(syncClock, 1000);
    return () => window.clearInterval(timer);
  }, [isOpen, session]);

  if (!isOpen) return null;

  const isWaiting = uiState === 'waiting';
  const isConnected = uiState === 'connected' || uiState === 'product_received';
  const isExpired = uiState === 'expired' || (isWaiting && countdownSec <= 0 && Boolean(session));
  const isDisconnected = uiState === 'disconnected';
  const statusLabel = getPairingStatusLabel(isExpired ? 'expired' : uiState, bi);

  const handleCopyToken = async () => {
    if (!rawToken || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(rawToken);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-[2px] p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="wireless-pairing-modal-title"
    >
      <div className="w-full max-w-lg rounded-[16px] border border-slate-200 dark:border-[#243B70] bg-white dark:bg-[#101B3F] text-slate-900 dark:text-white shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-5 py-4 bg-[#101B3F] text-white flex items-center justify-between gap-3 border-b border-white/10">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-[12px] bg-white p-1.5 flex items-center justify-center shrink-0">
              <img
                src={APP_IDENTITY.symbolPath}
                alt={APP_IDENTITY.name}
                className="w-full h-full object-contain"
              />
            </div>
            <div className="min-w-0">
              <h2
                id="wireless-pairing-modal-title"
                className="text-sm sm:text-base font-bold tracking-tight truncate"
              >
                {bi('Scan from Phone — Wireless PC POS', 'ফোন থেকে স্ক্যান — ওয়্যারলেস PC POS')}
              </h2>
              <p className="text-[11px] text-slate-300 truncate">
                {bi(
                  'Pair an authorized phone camera directly to this PC POS cart',
                  'অনুমোদিত ফোনের ক্যামেরা সরাসরি এই PC POS কার্টের সাথে যুক্ত করুন'
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={isConnected ? onCloseKeepConnected : onDisconnect}
            aria-label={isConnected ? bi('Minimize pairing window', 'উইন্ডো ছোট করুন') : bi('Cancel pairing', 'বাতিল করুন')}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-[10px] text-slate-300 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          >
            {isConnected ? <Minimize2 className="w-4 h-4" /> : <X className="w-4 h-4" />}
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Live Status & Session Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-[#243B70]">
            <div className="flex items-center gap-2">
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  isConnected
                    ? 'bg-emerald-500 animate-pulse'
                    : isExpired || isDisconnected
                    ? 'bg-rose-500'
                    : 'bg-[#FF9D32] animate-pulse'
                }`}
              />
              <span className="text-xs font-bold tracking-tight">
                {statusLabel}
              </span>
            </div>

            <div className="flex items-center gap-3 text-[11px] font-medium text-slate-600 dark:text-slate-300 tabular-nums">
              <span className="inline-flex items-center gap-1">
                <Store className="w-3.5 h-3.5 text-[#087F8C]" />
                <span>{session?.branchName || activeBranchName}</span>
              </span>
              {session?.posSessionId && (
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                  {session.posSessionId}
                </span>
              )}
            </div>
          </div>

          {errorMessage && (
            <div className="p-3 rounded-[10px] border border-rose-200 dark:border-rose-800/70 bg-rose-50 dark:bg-rose-950/40 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
              <span>{errorMessage}</span>
            </div>
          )}

          {/* State 1: Generating / Waiting for Phone QR */}
          {isCreating && (
            <div className="py-12 flex flex-col items-center justify-center text-center gap-3">
              <Loader2 className="w-8 h-8 animate-spin text-[#087F8C]" />
              <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">
                {bi(
                  'Creating encrypted single-use pairing QR...',
                  'নিরাপদ এককালীন পেয়ারিং QR তৈরি হচ্ছে...'
                )}
              </p>
            </div>
          )}

          {!isCreating && (isWaiting || uiState === 'connecting') && !isExpired && qrPayload && (
            <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-5 items-center">
              <div className="mx-auto sm:mx-0 p-3 rounded-[14px] border border-slate-200 dark:border-[#243B70] bg-white shadow-xs">
                <QrCodeSvg value={qrPayload} size={196} />
              </div>

              <div className="space-y-3 min-w-0">
                <div className="space-y-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-[#101B3F] dark:text-white">
                    <Smartphone className="w-4 h-4 text-[#087F8C]" />
                    <span>
                      {bi('Scan this QR with your phone', 'আপনার ফোন দিয়ে এই QR কোড স্ক্যান করুন')}
                    </span>
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                    {bi(
                      'Open PROTIVA on your phone and tap "Pair PC" inside POS or Barcode Scanner, or scan directly with your phone camera while signed in.',
                      'ফোনে PROTIVA খুলে POS বা বারকোড স্ক্যানারের "Pair PC" চাপুন, অথবা লগইন থাকা অবস্থায় সরাসরি ফোনের ক্যামেরায় স্ক্যান করুন।'
                    )}
                  </p>
                </div>

                {/* Expiry Countdown */}
                <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-[10px] bg-slate-50 dark:bg-[#172855] border border-slate-200 dark:border-[#243B70]">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                    <Clock className="w-3.5 h-3.5 text-[#FF9D32]" />
                    <span>{bi('QR Expires In', 'QR মেয়াদ শেষ হবে')}</span>
                  </span>
                  <span className="font-mono text-sm font-extrabold text-[#101B3F] dark:text-[#FF9D32] tabular-nums">
                    {formatCountdownClock(countdownSec)}
                  </span>
                </div>

                {/* Single-Use Security Note & Copy Pairing Token Fallback */}
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                  <span className="inline-flex items-center gap-1 min-w-0">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span className="truncate">
                      {bi('Single-use · Branch-locked', 'এককালীন · শাখা-নির্ধারিত')}
                    </span>
                  </span>
                  {rawToken && (
                    <button
                      type="button"
                      onClick={handleCopyToken}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#087F8C] hover:underline cursor-pointer shrink-0"
                    >
                      {copiedCode ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedCode ? bi('Copied', 'কপি হয়েছে') : bi('Copy Key', 'কী কপি')}</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* State 2: Connected & Live Receiving */}
          {!isCreating && isConnected && session && (
            <div className="space-y-3">
              <div className="p-4 rounded-[12px] border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/70 dark:bg-emerald-950/30 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-10 h-10 rounded-[10px] bg-emerald-600 text-white flex items-center justify-center shrink-0">
                    <Wifi className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-emerald-900 dark:text-emerald-200 truncate">
                      {session.phoneDeviceLabel || bi('Authorized Phone Scanner', 'অনুমোদিত ফোন স্ক্যানার')}
                    </p>
                    <p className="text-[11px] text-emerald-700 dark:text-emerald-300 truncate">
                      {bi(
                        `Connected to ${session.branchName} · Scans go straight to PC POS cart`,
                        `${session.branchName}-এ সংযুক্ত · স্ক্যান সরাসরি PC POS কার্টে যোগ হবে`
                      )}
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0 tabular-nums">
                  <span className="block text-[10px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-300">
                    {bi('Scans', 'স্ক্যান')}
                  </span>
                  <span className="text-lg font-extrabold text-emerald-900 dark:text-white">
                    {formatNum(scanCount)}
                  </span>
                </div>
              </div>

              {lastReceivedEvent && (
                <div
                  className={`p-3 rounded-[10px] border text-xs flex items-start gap-2.5 ${
                    lastReceivedEvent.status === 'rejected'
                      ? 'border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200'
                      : 'border-slate-200 bg-slate-50 text-slate-800 dark:border-[#243B70] dark:bg-[#172855] dark:text-slate-100'
                  }`}
                >
                  {lastReceivedEvent.status === 'rejected' ? (
                    <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600 mt-0.5" />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="font-bold truncate">
                      {lastReceivedEvent.ackProductName || lastReceivedEvent.scannedCode}
                      {lastReceivedEvent.ackVariantLabel
                        ? ` (${lastReceivedEvent.ackVariantLabel})`
                        : ''}
                    </p>
                    <p className="text-[11px] opacity-85 mt-0.5">
                      {lastReceivedEvent.ackMessage ||
                        bi('Received from phone scanner', 'ফোন স্ক্যানার থেকে পাওয়া গেছে')}
                    </p>
                  </div>
                </div>
              )}

              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                {bi(
                  'You can minimize this window to view the live PC POS cart while continuing to scan items from your phone.',
                  'আপনি এই উইন্ডোটি ছোট করে PC POS কার্ট দেখতে দেখতে ফোন থেকে পণ্য স্ক্যান চালিয়ে যেতে পারবেন।'
                )}
              </p>
            </div>
          )}

          {/* State 3: Expired or Disconnected */}
          {!isCreating && (isExpired || isDisconnected) && (
            <div className="py-6 px-4 rounded-[12px] border border-slate-200 dark:border-[#243B70] bg-slate-50 dark:bg-[#172855]/60 text-center space-y-2.5">
              <div className="w-11 h-11 rounded-[12px] bg-slate-200/80 dark:bg-[#243B70] text-slate-700 dark:text-slate-200 flex items-center justify-center mx-auto">
                <WifiOff className="w-5 h-5" />
              </div>
              <p className="text-sm font-bold">
                {isExpired
                  ? bi('Pairing QR Session Expired', 'পেয়ারিং QR সেশনের মেয়াদ শেষ')
                  : bi('Phone Scanner Disconnected', 'ফোন স্ক্যানার বিচ্ছিন্ন হয়েছে')}
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-300 max-w-sm mx-auto">
                {bi(
                  'Your existing PC POS cart is untouched. Generate a new single-use QR code whenever you want to pair a phone again.',
                  'আপনার PC POS কার্ট অক্ষত আছে। পুনরায় ফোন যুক্ত করতে চাইলে নতুন এককালীন QR কোড তৈরি করুন।'
                )}
              </p>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 bg-slate-50 dark:bg-[#0D1633] border-t border-slate-200 dark:border-[#243B70] flex flex-wrap items-center justify-between gap-2">
          {isWaiting && !isExpired ? (
            <>
              <button
                type="button"
                onClick={onRegenerateQr}
                disabled={isCreating}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] border border-slate-200 dark:border-[#243B70] bg-white dark:bg-[#172855] text-xs font-semibold hover:bg-slate-100 dark:hover:bg-[#1F356E] transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{bi('Refresh QR', 'নতুন QR')}</span>
              </button>
              <button
                type="button"
                onClick={onDisconnect}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-slate-800 hover:bg-slate-900 text-white text-xs font-bold transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>{bi('Cancel', 'বাতিল')}</span>
              </button>
            </>
          ) : isConnected ? (
            <>
              <button
                type="button"
                onClick={onDisconnect}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-3.5 py-2 rounded-[10px] border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-200 text-xs font-bold hover:bg-rose-100 transition-colors cursor-pointer"
              >
                <Unlink className="w-3.5 h-3.5" />
                <span>{bi('Disconnect Phone', 'ফোন বিচ্ছিন্ন করুন')}</span>
              </button>
              <button
                type="button"
                onClick={onCloseKeepConnected}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-[#087F8C] hover:bg-[#066974] text-white text-xs font-bold transition-colors cursor-pointer"
              >
                <Minimize2 className="w-3.5 h-3.5" />
                <span>{bi('Keep Connected & View POS', 'সংযুক্ত রেখে POS দেখুন')}</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onDisconnect}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] border border-slate-200 dark:border-[#243B70] bg-white dark:bg-[#172855] text-xs font-semibold hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <span>{bi('Close', 'বন্ধ করুন')}</span>
              </button>
              <button
                type="button"
                onClick={onRegenerateQr}
                disabled={isCreating}
                className="min-h-[40px] inline-flex items-center gap-1.5 px-4 py-2 rounded-[10px] bg-[#101B3F] hover:bg-[#1D2F6A] text-white text-xs font-bold transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{bi('Generate New QR', 'নতুন QR তৈরি করুন')}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
