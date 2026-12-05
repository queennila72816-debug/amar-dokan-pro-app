import React from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';

export type AlertTone = 'success' | 'warning' | 'danger' | 'info';

export interface AlertBannerProps {
  tone?: AlertTone;
  title?: string;
  message: React.ReactNode;
  action?: React.ReactNode;
  onDismiss?: () => void;
  className?: string;
}

const ALERT_STYLES: Record<AlertTone, string> = {
  success:
    'bg-emerald-50 border-emerald-200 text-emerald-900 dark:bg-emerald-950/50 dark:border-emerald-700/50 dark:text-emerald-100',
  warning:
    'bg-amber-50 border-amber-200 text-amber-950 dark:bg-amber-950/50 dark:border-amber-700/50 dark:text-amber-100',
  danger:
    'bg-rose-50 border-rose-200 text-rose-900 dark:bg-rose-950/50 dark:border-rose-700/50 dark:text-rose-100',
  info:
    'bg-[#EFF6FF] border-[#BFDBFE] text-[#1E3A8A] dark:bg-[#172855] dark:border-[#1D4ED8]/50 dark:text-sky-100',
};

const ALERT_ICON_COLOR: Record<AlertTone, string> = {
  success: 'text-[#16A34A] dark:text-emerald-400',
  warning: 'text-[#F59E0B] dark:text-amber-400',
  danger: 'text-[#DC2626] dark:text-rose-400',
  info: 'text-[#2563EB] dark:text-[#22D3EE]',
};

export const AlertBanner: React.FC<AlertBannerProps> = ({
  tone = 'info',
  title,
  message,
  action,
  onDismiss,
  className = '',
}) => {
  const Icon =
    tone === 'success'
      ? CheckCircle2
      : tone === 'warning'
      ? AlertTriangle
      : tone === 'danger'
      ? XCircle
      : Info;

  return (
    <div
      role={tone === 'danger' || tone === 'warning' ? 'alert' : 'status'}
      className={`rounded-[12px] border px-4 py-3 text-xs flex items-start justify-between gap-3 ${ALERT_STYLES[tone]} ${className}`}
    >
      <div className="flex items-start gap-2.5 min-w-0 flex-1">
        <Icon className={`w-4 h-4 shrink-0 mt-0.5 ${ALERT_ICON_COLOR[tone]}`} />
        <div className="min-w-0 space-y-0.5">
          {title && <p className="font-bold leading-snug">{title}</p>}
          <div className="opacity-95 leading-relaxed">{message}</div>
        </div>
      </div>

      {(action || onDismiss) && (
        <div className="flex items-center gap-2 shrink-0">
          {action}
          {onDismiss && (
            <button
              type="button"
              onClick={onDismiss}
              aria-label="Dismiss alert"
              className="p-1 rounded-md hover:bg-black/10 dark:hover:bg-white/10 transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}
    </div>
  );
};
