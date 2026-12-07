import React from 'react';
import { APP_IDENTITY } from '../../config/appIdentity';
import { useTranslation } from '../../i18n';

export interface AppFooterProps {
  variant?: 'shell' | 'auth';
  className?: string;
  fixedStyle?: React.CSSProperties;
  hasBottomNav?: boolean;
}

export const AppFooter: React.FC<AppFooterProps> = ({
  variant = 'shell',
  className = '',
  fixedStyle,
  hasBottomNav = false,
}) => {
  const { t } = useTranslation();

  if (variant === 'auth') {
    return (
      <footer
        data-testid="app-footer-auth"
        className={`w-full border-t border-white/10 bg-[#0A122C]/90 text-slate-300 px-4 py-3 text-[11px] no-print ${className}`}
      >
        <div className="max-w-[1120px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-2 text-center sm:text-left">
          <div className="flex items-center flex-wrap justify-center sm:justify-start gap-x-2 gap-y-0.5">
            <span className="font-extrabold tracking-wide text-white">{APP_IDENTITY.name}</span>
            <span aria-hidden="true" className="text-[#06B6D4]">·</span>
            <span className="text-[#22D3EE] font-medium">{t('common.tagline')}</span>
          </div>
          <div className="flex items-center flex-wrap justify-center sm:justify-end gap-x-2.5 gap-y-0.5 text-slate-300/90">
            <span className="font-semibold text-[#FF9D32]">{t('footer.developerCredit')}</span>
            <span aria-hidden="true" className="text-white/25">·</span>
            <span>{t('footer.version')}</span>
            <span aria-hidden="true" className="text-white/25">·</span>
            <span>{t('footer.rights')}</span>
          </div>
        </div>
      </footer>
    );
  }

  return (
    <footer
      data-testid="app-footer"
      style={fixedStyle}
      className={`adp-shell-footer-fixed ${
        hasBottomNav ? 'adp-shell-footer-above-nav' : ''
      } pt-3.5 pb-1 border-t border-[#DCE6F5] dark:border-[#243B70] text-[11px] text-[#475569] dark:text-slate-400 flex flex-col sm:flex-row items-center justify-between gap-2 no-print ${className}`}
    >
      <div className="flex items-center flex-wrap justify-center sm:justify-start gap-x-2 gap-y-0.5">
        <span className="font-extrabold text-[#101B3F] dark:text-white tracking-tight">
          {APP_IDENTITY.name}
        </span>
        <span aria-hidden="true" className="text-[#06B6D4]">·</span>
        <span className="font-medium text-[#1D4ED8] dark:text-[#22D3EE]">
          {t('common.tagline')}
        </span>
      </div>

      <div className="flex items-center flex-wrap justify-center sm:justify-end gap-x-2.5 gap-y-0.5 text-center sm:text-right">
        <span className="font-semibold text-[#101B3F] dark:text-slate-200">
          {t('footer.developerCredit')}
        </span>
        <span aria-hidden="true" className="text-[#CBD5E1] dark:text-slate-600">·</span>
        <span className="font-mono-num">{t('footer.version')}</span>
        <span aria-hidden="true" className="text-[#CBD5E1] dark:text-slate-600">·</span>
        <span>{t('footer.rights')}</span>
      </div>
    </footer>
  );
};
