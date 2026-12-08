import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CameraBarcodeScanner } from './CameraBarcodeScanner';
import { useApp } from '../../context/AppContext';
import { useTranslation } from '../../i18n/LanguageContext';
import { APP_IDENTITY } from '../../config/appIdentity';
import { wirelessScannerService } from '../../services/wirelessScannerService';
import { getScannerHidPreferences, lookupProductByScannedCode, playScanBeep } from '../../utils/scannerLookup';
import {
  createPairingEventId,
  isPairingSessionExpired,
  parsePairingQrPayload,
  resolveDeviceLabel,
  WirelessPairingSession,
  WirelessScanEvent,
} from '../../utils/wirelessPairingProtocol';
import {
  ArrowLeft,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  QrCode,
  Store,
  Unlink,
  Wifi,
  WifiOff,
  Send,
  ShieldCheck,
  Monitor,
} from 'lucide-react';

interface MobileWirelessScannerViewProps {
  initialPairToken?: string | null;
  onConsumeInitialToken?: () => void;
  onExit: () => void;
}

interface ScanFeedbackEntry {
  eventId: string;
  code: string;
  status: 'sending' | 'acknowledged' | 'rejected';
  productName?: string | null;
  variantLabel?: string | null;
  quantityInCart?: number | null;
  message: string;
  timestamp: string;
}

export const MobileWirelessScannerView: React.FC<MobileWirelessScannerViewProps> = ({
  initialPairToken,
  onConsumeInitialToken,
  onExit,
}) => {
  const { products, user } = useApp();
  const { bi, formatNum, formatTime } = useTranslation();

  const [session, setSession] = useState<WirelessPairingSession | null>(null);
  const [pairingBusy, setPairingBusy] = useState(false);
  const [pairingError, setPairingError] = useState<string | null>(null);
  const [manualPairInput, setManualPairInput] = useState('');
  const [channelStatus, setChannelStatus] = useState<string>('IDLE');
  const [lastFeedback, setLastFeedback] = useState<ScanFeedbackEntry | null>(null);
  const [recentScans, setRecentScans] = useState<ScanFeedbackEntry[]>([]);
  const [sentCount, setSentCount] = useState(0);

  const channelControlsRef = useRef<ReturnType<
    typeof wirelessScannerService.subscribeToPairingChannel
  > | null>(null);
  const consumedTokenRef = useRef<string | null>(null);
  const productsRef = useRef(products);
  productsRef.current = products;

  const sessionRef = useRef<WirelessPairingSession | null>(null);
  sessionRef.current = session;

  const claimPairingToken = useCallback(
    async (rawQrOrToken: string) => {
      const parsed = parsePairingQrPayload(rawQrOrToken);
      if (!parsed.valid) {
        setPairingError(parsed.reason);
        playScanBeep('error');
        return;
      }

      setPairingBusy(true);
      setPairingError(null);
      try {
        const claimed = await wirelessScannerService.claimPairingSession({
          rawToken: parsed.token,
          deviceLabel: resolveDeviceLabel('phone'),
        });
        setSession(claimed);
        setLastFeedback(null);
        setRecentScans([]);
        setSentCount(0);
        playScanBeep('success');
      } catch (err: any) {
        setPairingError(
          err?.message ||
            bi(
              'Unable to pair with PC POS. Verify QR code and permissions.',
              'PC POS-এর সাথে পেয়ার করা যায়নি। QR কোড ও অনুমতি যাচাই করুন।'
            )
        );
        playScanBeep('error');
      } finally {
        setPairingBusy(false);
      }
    },
    [bi]
  );

  // Auto-claim when launched via QR deep-link (?pair=<token>)
  useEffect(() => {
    const clean = (initialPairToken || '').trim();
    if (!clean || consumedTokenRef.current === clean) return;
    consumedTokenRef.current = clean;
    onConsumeInitialToken?.();
    void claimPairingToken(clean);
  }, [initialPairToken, onConsumeInitialToken, claimPairingToken]);

  const ackNotifiedRef = useRef<Set<string>>(new Set());

  const handleAckEventUpdate = useCallback(
    (event: WirelessScanEvent) => {
      if (event.status === 'pending') return;
      const isAck = event.status === 'acknowledged';
      const resolvedMessage =
        event.ackMessage ||
        (isAck
          ? bi('Added to PC POS cart', 'PC POS কার্টে যোগ হয়েছে')
          : bi('Rejected by PC POS', 'PC POS থেকে বাতিল হয়েছে'));

      const entry: ScanFeedbackEntry = {
        eventId: event.eventId,
        code: event.scannedCode,
        status: event.status,
        productName: event.ackProductName,
        variantLabel: event.ackVariantLabel,
        quantityInCart: event.ackQuantityInCart,
        message: resolvedMessage,
        timestamp: event.ackAt || event.createdAt,
      };

      const notifyKey = `${event.eventId}:${event.status}`;
      if (!ackNotifiedRef.current.has(notifyKey)) {
        ackNotifiedRef.current.add(notifyKey);
        if (isAck) {
          if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            navigator.vibrate(50);
          }
        } else {
          playScanBeep('error');
        }
      }

      setLastFeedback(prev =>
        prev && prev.eventId === entry.eventId && prev.status === entry.status ? prev : entry
      );

      setRecentScans(prev => {
        const idx = prev.findIndex(item => item.eventId === event.eventId);
        if (idx > -1) {
          const next = [...prev];
          next[idx] = entry;
          return next;
        }
        return [entry, ...prev].slice(0, 12);
      });
    },
    [bi]
  );

  // Subscribe to Realtime channel & heartbeat while session is active
  useEffect(() => {
    if (!session?.id) return;

    const sub = wirelessScannerService.subscribeToPairingChannel({
      pairingSessionId: session.id,
      onSessionUpdate: updated => {
        setSession(prev =>
          prev ? { ...updated, businessName: updated.businessName ?? prev.businessName } : updated
        );
      },
      onScanEvent: ev => {
        handleAckEventUpdate(ev);
      },
      onChannelStatus: status => {
        setChannelStatus(status);
      },
    });
    channelControlsRef.current = sub;

    const heartbeatTimer = window.setInterval(() => {
      const curr = sessionRef.current;
      if (!curr || curr.status !== 'connected') return;
      if (isPairingSessionExpired(curr, Date.now())) {
        setSession(prev => (prev ? { ...prev, status: 'expired' } : prev));
        return;
      }
      void wirelessScannerService.heartbeatSession(curr.id).then(refreshed => {
        if (refreshed) {
          setSession(prev =>
            prev
              ? { ...refreshed, businessName: refreshed.businessName ?? prev.businessName }
              : refreshed
          );
        }
      });
    }, 25000);

    const handleVisibilityRecovery = () => {
      if (document.visibilityState !== 'visible') return;
      const curr = sessionRef.current;
      if (!curr) return;
      void wirelessScannerService.fetchSessionSnapshot(curr.id).then(snap => {
        if (snap.session) {
          setSession(prev =>
            prev
              ? { ...snap.session!, businessName: snap.session!.businessName ?? prev.businessName }
              : snap.session
          );
        }
        snap.events.forEach(handleAckEventUpdate);
      });
    };

    document.addEventListener('visibilitychange', handleVisibilityRecovery);

    return () => {
      window.clearInterval(heartbeatTimer);
      document.removeEventListener('visibilitychange', handleVisibilityRecovery);
      sub.unsubscribe();
      channelControlsRef.current = null;
    };
  }, [session?.id, handleAckEventUpdate]);

  const handleBarcodeScannedForPc = useCallback(
    async (rawCode: string) => {
      const curr = sessionRef.current;
      if (!curr || curr.status !== 'connected') return;
      const clean = (rawCode || '').trim();
      if (!clean) return;

      const eventId = createPairingEventId();
      const branchScopeId = curr.branchId || 'all';
      const localHint = lookupProductByScannedCode(clean, productsRef.current, branchScopeId);

      const prefs = getScannerHidPreferences();
      if (prefs.beepOnScan) {
        playScanBeep('success');
      }

      const optimisticEntry: ScanFeedbackEntry = {
        eventId,
        code: clean,
        status: 'sending',
        productName: localHint.found ? localHint.product?.name : undefined,
        variantLabel: localHint.variant
          ? [localHint.variant.color, localHint.variant.size].filter(Boolean).join(' / ')
          : undefined,
        message: bi('Sending to PC POS...', 'PC POS-এ পাঠানো হচ্ছে...'),
        timestamp: new Date().toISOString(),
      };
      setLastFeedback(optimisticEntry);
      setRecentScans(prev => [optimisticEntry, ...prev].slice(0, 12));
      setSentCount(prev => prev + 1);

      try {
        const { event } = await wirelessScannerService.publishScanEvent({
          pairingSessionId: curr.id,
          eventId,
          scannedCode: clean,
          resolvedProductId: localHint.product?.id ?? null,
          resolvedVariantId: localHint.variant?.id ?? null,
        });

        // Broadcast fast path for sub-100ms delivery alongside Postgres Changes
        await channelControlsRef.current?.sendBroadcastScan({
          ...event,
          senderUserId: user?.id || event.senderUserId,
        });
      } catch (err: any) {
        const errMsg = err?.message || bi('Failed to deliver scan to PC POS.', 'PC POS-এ স্ক্যান পাঠানো যায়নি।');
        const failedEntry: ScanFeedbackEntry = {
          eventId,
          code: clean,
          status: 'rejected',
          message: errMsg,
          timestamp: new Date().toISOString(),
        };
        setLastFeedback(failedEntry);
        setRecentScans(prev =>
          prev.map(item => (item.eventId === eventId ? failedEntry : item))
        );
        playScanBeep('error');
      }
    },
    [bi, user?.id]
  );

  const handleDisconnect = async () => {
    const curr = sessionRef.current;
    if (curr && (curr.status === 'connected' || curr.status === 'waiting')) {
      const updated = await wirelessScannerService.disconnectSession(curr.id, 'user_disconnected');
      if (updated) {
        await channelControlsRef.current?.sendBroadcastSessionState(updated);
      }
    }
    setSession(null);
    setLastFeedback(null);
    setRecentScans([]);
  };

  const handleManualPairSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualPairInput.trim() || pairingBusy) return;
    void claimPairingToken(manualPairInput);
  };

  const isConnected = session?.status === 'connected';
  const isSessionEnded =
    Boolean(session) &&
    (session?.status === 'disconnected' ||
      session?.status === 'expired' ||
      session?.status === 'revoked');

  return (
    <div className="max-w-xl mx-auto space-y-4 pb-6">
      {/* Top Brand Header */}
      <div className="adp-card p-3.5 sm:p-4 bg-[#101B3F] text-white border-[#1E3363] flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-[12px] bg-white p-1.5 flex items-center justify-center shrink-0">
            <img
              src={APP_IDENTITY.symbolPath}
              alt={APP_IDENTITY.name}
              className="w-full h-full object-contain"
            />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-sm sm:text-base font-extrabold tracking-tight truncate">
                {APP_IDENTITY.name}
              </h1>
              <span className="text-[11px] font-semibold text-[#FF9D32] truncate">
                {bi('Wireless Scanner', 'ওয়্যারলেস স্ক্যানার')}
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] mt-0.5">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  isConnected
                    ? 'bg-emerald-400 animate-pulse'
                    : isSessionEnded
                    ? 'bg-rose-400'
                    : 'bg-[#FF9D32]'
                }`}
              />
              <span className="text-slate-200 font-medium truncate">
                {isConnected
                  ? bi('Connected to PC POS', 'PC POS-এর সাথে সংযুক্ত')
                  : isSessionEnded
                  ? bi('Disconnected from PC POS', 'PC POS থেকে বিচ্ছিন্ন')
                  : bi('Scan PC POS Pairing QR', 'PC POS পেয়ারিং QR স্ক্যান করুন')}
              </span>
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={async () => {
            await handleDisconnect();
            onExit();
          }}
          className="min-h-[40px] inline-flex items-center gap-1.5 px-3 py-2 rounded-[10px] bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition-colors cursor-pointer shrink-0"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>{bi('Back', 'ফিরুন')}</span>
        </button>
      </div>

      {/* Mode A: Pairing Step (Scan PC QR) */}
      {!session && (
        <div className="adp-card p-4 sm:p-5 space-y-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-[#101B3F] dark:text-white flex items-center gap-2">
                <QrCode className="w-4 h-4 text-[#087F8C]" />
                <span>{bi('Pair Phone to PC POS', 'ফোনকে PC POS-এর সাথে যুক্ত করুন')}</span>
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">
                {bi(
                  'On your PC POS, click "Scan from Phone" and point this camera at the pairing QR code.',
                  'আপনার PC POS-এ "Scan from Phone" চাপুন এবং ফোনের ক্যামেরা দিয়ে পেয়ারিং QR কোড স্ক্যান করুন।'
                )}
              </p>
            </div>
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{bi('Verified Auth', 'যাচাইকৃত')}</span>
            </span>
          </div>

          {pairingBusy && (
            <div className="p-3 rounded-[10px] border border-sky-200 bg-sky-50 dark:border-sky-800 dark:bg-sky-950/40 text-xs text-sky-900 dark:text-sky-200 flex items-center gap-2 font-semibold">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>{bi('Connecting & verifying branch permissions...', 'সংযোগ ও শাখার অনুমতি যাচাই হচ্ছে...')}</span>
            </div>
          )}

          {pairingError && (
            <div className="p-3 rounded-[10px] border border-rose-200 bg-rose-50 dark:border-rose-800 dark:bg-rose-950/40 text-xs text-rose-800 dark:text-rose-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 mt-0.5" />
              <span>{pairingError}</span>
            </div>
          )}

          <CameraBarcodeScanner
            active={!session && !pairingBusy}
            autoStart={true}
            cooldownMs={1500}
            showManualFallback={false}
            onScan={code => {
              if (!pairingBusy) {
                void claimPairingToken(code);
              }
            }}
          />

          <form onSubmit={handleManualPairSubmit} className="pt-2 border-t border-slate-200 dark:border-[#243B70] space-y-2">
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              {bi('Or paste pairing key / link manually', 'অথবা ম্যানুয়ালি পেয়ারিং কী / লিংক দিন')}
            </label>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={manualPairInput}
                onChange={e => setManualPairInput(e.target.value)}
                placeholder="PROTIVA:PAIR:..."
                className="flex-1 min-h-[40px] px-3 py-2 rounded-[10px] border border-slate-200 dark:border-[#243B70] bg-white dark:bg-[#0E182E] text-xs font-mono focus:outline-none focus:ring-2 focus:ring-[#087F8C]/30"
              />
              <button
                type="submit"
                disabled={pairingBusy || !manualPairInput.trim()}
                className="min-h-[40px] px-4 py-2 rounded-[10px] bg-[#087F8C] hover:bg-[#066974] text-white text-xs font-bold cursor-pointer disabled:opacity-50"
              >
                {bi('Connect', 'সংযুক্ত করুন')}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Mode B: Dedicated Mobile Wireless Scanner Screen (Connected to PC POS) */}
      {session && (
        <div className="space-y-4">
          {/* Session Info Bar */}
          <div className="adp-card p-3.5 sm:p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <div
                  className={`w-9 h-9 rounded-[10px] flex items-center justify-center shrink-0 ${
                    isConnected
                      ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {isConnected ? <Wifi className="w-4 h-4" /> : <WifiOff className="w-4 h-4" />}
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-extrabold text-[#101B3F] dark:text-white truncate">
                    {isConnected
                      ? bi('Connected to PC POS', 'PC POS-এর সাথে সংযুক্ত')
                      : session.status === 'expired'
                      ? bi('Pairing Session Expired', 'পেয়ারিং সেশনের মেয়াদ শেষ')
                      : bi('Session Disconnected', 'সেশন বিচ্ছিন্ন হয়েছে')}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-600 dark:text-slate-300">
                    <span className="inline-flex items-center gap-1">
                      <Monitor className="w-3 h-3 text-[#087F8C]" />
                      <span>{session.pcDeviceLabel}</span>
                    </span>
                    <span className="font-mono">{session.posSessionId}</span>
                  </div>
                </div>
              </div>

              <div className="text-right">
                <span className="inline-flex items-center gap-1 text-xs font-bold text-[#101B3F] dark:text-white">
                  <Store className="w-3.5 h-3.5 text-[#FF9D32]" />
                  <span>{session.branchName}</span>
                </span>
                <p className="text-[10px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {bi('Sent', 'পাঠানো হয়েছে')}: {formatNum(sentCount)}
                  {channelStatus === 'SUBSCRIBED' ? ' · Live' : ''}
                </p>
              </div>
            </div>

            {isConnected ? (
              <button
                type="button"
                onClick={handleDisconnect}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2 rounded-[10px] border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-200 text-xs font-bold hover:bg-rose-100 transition-colors cursor-pointer"
              >
                <Unlink className="w-4 h-4" />
                <span>{bi('Disconnect from PC POS', 'PC POS থেকে বিচ্ছিন্ন করুন')}</span>
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSession(null);
                    setPairingError(null);
                  }}
                  className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-[10px] bg-[#087F8C] hover:bg-[#066974] text-white text-xs font-bold cursor-pointer"
                >
                  <QrCode className="w-4 h-4" />
                  <span>{bi('Pair New PC POS', 'নতুন PC POS যুক্ত করুন')}</span>
                </button>
              </div>
            )}
          </div>

          {/* Live Camera Window (only active while connected) */}
          {isConnected && (
            <div className="adp-card p-3.5 sm:p-4 space-y-3">
              <CameraBarcodeScanner
                active={isConnected}
                autoStart={true}
                cooldownMs={1000}
                showManualFallback={true}
                onScan={code => {
                  void handleBarcodeScannedForPc(code);
                }}
              />
            </div>
          )}

          {/* Last Scanned Product & PC Feedback */}
          {lastFeedback && (
            <div
              className={`adp-card p-3.5 sm:p-4 border ${
                lastFeedback.status === 'acknowledged'
                  ? 'border-emerald-300 bg-emerald-50/80 dark:border-emerald-800 dark:bg-emerald-950/30'
                  : lastFeedback.status === 'rejected'
                  ? 'border-rose-300 bg-rose-50/80 dark:border-rose-800 dark:bg-rose-950/30'
                  : 'border-sky-300 bg-sky-50/80 dark:border-sky-800 dark:bg-sky-950/30'
              }`}
            >
              <div className="flex items-start gap-3">
                <div className="mt-0.5 shrink-0">
                  {lastFeedback.status === 'acknowledged' ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                  ) : lastFeedback.status === 'rejected' ? (
                    <AlertTriangle className="w-5 h-5 text-rose-600" />
                  ) : (
                    <Send className="w-5 h-5 text-sky-600 animate-pulse" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-extrabold text-slate-900 dark:text-white truncate">
                      {lastFeedback.productName || lastFeedback.code}
                    </p>
                    {typeof lastFeedback.quantityInCart === 'number' && (
                      <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300 tabular-nums shrink-0">
                        {bi('PC Cart Qty', 'কার্ট পরিমাণ')}: {formatNum(lastFeedback.quantityInCart)}
                      </span>
                    )}
                  </div>
                  {lastFeedback.variantLabel && (
                    <p className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 mt-0.5">
                      {bi('Variant', 'ভ্যারিয়েন্ট')}: {lastFeedback.variantLabel}
                    </p>
                  )}
                  <p className="text-xs font-medium text-slate-700 dark:text-slate-200 mt-1">
                    {lastFeedback.message}
                  </p>
                  <p className="text-[10px] font-mono text-slate-500 dark:text-slate-400 mt-1">
                    {lastFeedback.code} · {formatTime(lastFeedback.timestamp)}
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Compact Recent Wireless Scans */}
          {recentScans.length > 1 && (
            <div className="adp-card p-3.5 space-y-2">
              <h3 className="text-xs font-bold text-slate-700 dark:text-slate-200">
                {bi('Recent Scans Sent to PC', 'PC-তে পাঠানো সাম্প্রতিক স্ক্যান')}
              </h3>
              <div className="divide-y divide-slate-100 dark:divide-[#1F3158]">
                {recentScans.slice(1, 6).map(item => (
                  <div
                    key={item.eventId}
                    className="py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold truncate">
                        {item.productName || item.code}
                        {item.variantLabel ? ` (${item.variantLabel})` : ''}
                      </p>
                      <p className="text-[10px] text-slate-500 dark:text-slate-400 truncate">
                        {item.message}
                      </p>
                    </div>
                    <span
                      className={`text-[10px] font-bold shrink-0 ${
                        item.status === 'acknowledged'
                          ? 'text-emerald-600'
                          : item.status === 'rejected'
                          ? 'text-rose-600'
                          : 'text-sky-600'
                      }`}
                    >
                      {item.status === 'acknowledged'
                        ? bi('Added', 'যোগ')
                        : item.status === 'rejected'
                        ? bi('Error', 'ত্রুটি')
                        : bi('Sending', 'যাচ্ছে')}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
