import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  RotateCcw,
  X,
  XCircle,
} from 'lucide-react';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { FeedbackTone } from '../../utils/feedbackStore';
import { useTranslation } from '../../i18n';

const CONTAINER_STYLES: Record<FeedbackTone, string> = {
  loading:
    'bg-white dark:bg-[#101B3F] border-[#243B70]/35 dark:border-[#FF9D32]/50 text-[#172033] dark:text-white',
  success:
    'bg-emerald-50/95 dark:bg-[#0D2B28] border-emerald-400/70 dark:border-emerald-500/50 text-emerald-950 dark:text-emerald-50',
  error:
    'bg-rose-50/95 dark:bg-[#331420] border-rose-400/80 dark:border-rose-500/60 text-rose-950 dark:text-rose-50',
  warning:
    'bg-amber-50/95 dark:bg-[#2F2410] border-amber-400/80 dark:border-amber-500/60 text-amber-950 dark:text-amber-50',
  info:
    'bg-sky-50/95 dark:bg-[#102542] border-sky-400/70 dark:border-sky-500/50 text-slate-900 dark:text-sky-50',
};

const ICON_STYLES: Record<FeedbackTone, string> = {
  loading: 'text-[#101B3F] dark:text-[#FF9D32] animate-spin',
  success: 'text-emerald-600 dark:text-emerald-400',
  error: 'text-rose-600 dark:text-rose-400',
  warning: 'text-amber-600 dark:text-amber-400',
  info: 'text-sky-600 dark:text-sky-400',
};

export const GlobalFeedbackToast: React.FC = () => {
  const { messages, dismiss } = useActionFeedback();
  const { t } = useTranslation();

  if (messages.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="fixed bottom-4 right-4 left-4 sm:left-auto z-[120] flex flex-col gap-2 sm:w-[390px] pointer-events-none no-print"
    >
      {messages.map(item => {
        const Icon =
          item.tone === 'loading'
            ? Loader2
            : item.tone === 'success'
            ? CheckCircle2
            : item.tone === 'error'
            ? XCircle
            : item.tone === 'warning'
            ? AlertTriangle
            : Info;

        return (
          <div
            key={item.id}
            role={item.tone === 'error' || item.tone === 'warning' ? 'alert' : 'status'}
            className={`pointer-events-auto flex items-start justify-between gap-2.5 rounded-xl border px-3.5 py-3 shadow-xl backdrop-blur-xs transition-all adp-modal-enter ${CONTAINER_STYLES[item.tone]}`}
          >
            <div className="flex items-start gap-2.5 min-w-0 flex-1">
              <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${ICON_STYLES[item.tone]}`} />
              <div className="min-w-0 flex-1">
                <p className="text-xs font-bold leading-snug">{item.title}</p>
                {item.message && (
                  <p className="text-[11px] opacity-85 mt-0.5 leading-snug break-words">
                    {item.message}
                  </p>
                )}
                {item.tone === 'error' && item.onRetry && (
                  <button
                    type="button"
                    onClick={() => {
                      const retry = item.onRetry;
                      dismiss(item.id);
                      if (retry) void retry();
                    }}
                    title={t('common.retry')}
                    aria-label={t('common.retry')}
                    className="mt-2 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 active:scale-95 text-white text-[11px] font-bold transition-all cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>{item.retryLabel || t('common.retry')}</span>
                  </button>
                )}
              </div>
            </div>

            {item.tone !== 'loading' && (
              <button
                type="button"
                onClick={() => dismiss(item.id)}
                title={t('common.dismiss')}
                aria-label={t('common.dismiss')}
                className="p-1 -mr-1 -mt-0.5 rounded-lg opacity-65 hover:opacity-100 hover:bg-black/5 dark:hover:bg-white/10 active:scale-95 transition-all shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
};
