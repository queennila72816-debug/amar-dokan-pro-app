import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';
import { APP_IDENTITY } from '../../config/appIdentity';
import { useTranslation } from '../../i18n';

interface PWAInstallButtonProps {
  forceShowLabel?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ forceShowLabel = false }) => {
  const { canInstall, isIOSDevice, promptInstall } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);
  const { t, bi } = useTranslation();

  if (!canInstall && !isIOSDevice) return null;

  const handleClick = async () => {
    if (canInstall) {
      await promptInstall();
    } else if (isIOSDevice) {
      setShowIOSGuide(true);
    }
  };

  const installLabel = bi(`Install ${APP_IDENTITY.name}`, `${APP_IDENTITY.name} ইনস্টল করুন`);

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        title={installLabel}
        aria-label={installLabel}
        className={`flex items-center gap-1.5 px-2.5 py-2 text-xs font-semibold rounded-[10px] bg-[#243B70]/70 hover:bg-[#243B70] text-white border border-[#FF9D32]/40 transition-colors whitespace-nowrap cursor-pointer ${
          forceShowLabel ? 'w-full justify-center' : ''
        }`}
      >
        <Download className="w-3.5 h-3.5 text-[#FF9D32]" />
        <span className={forceShowLabel ? 'inline' : 'hidden 2xl:inline'}>
          {bi('Install App', 'অ্যাপ ইনস্টল')}
        </span>
      </button>

      {showIOSGuide && (
        <div
          className="fixed inset-0 z-[80] bg-[#101B3F]/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-4"
          onClick={() => setShowIOSGuide(false)}
        >
          <div
            className="w-full max-w-sm bg-white dark:bg-[#101B3F] text-[#172033] dark:text-white rounded-[16px] border border-[#E2E8F0] dark:border-[#243B70] p-5 shadow-2xl space-y-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-[10px] bg-white border border-[#E2E8F0] p-1 flex items-center justify-center shrink-0">
                  <img
                    src={APP_IDENTITY.symbolPath}
                    alt={APP_IDENTITY.name}
                    className="w-full h-full object-contain"
                  />
                </div>
                <div>
                  <h3 className="text-sm font-bold">{installLabel}</h3>
                  <p className="text-[11px] text-[#64748B] dark:text-slate-300">
                    {t('common.tagline')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="p-1.5 rounded-[8px] text-slate-400 hover:text-[#101B3F] dark:hover:text-white cursor-pointer"
                aria-label={t('common.close')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-[#475569] dark:text-slate-300 leading-relaxed">
              {bi(
                `Add ${APP_IDENTITY.name} to your iPhone or iPad Home Screen for fast full-screen access:`,
                `দ্রুত ব্যবহারের জন্য আপনার আইফোন বা আইপ্যাডের হোম স্ক্রিনে ${APP_IDENTITY.name} যোগ করুন:`
              )}
            </p>
            <ol className="space-y-1.5 text-xs text-[#172033] dark:text-slate-200 list-decimal pl-4">
              <li>
                {bi('Tap the', 'ট্যাপ করুন')}{' '}
                <Share className="w-3.5 h-3.5 inline-block mx-0.5 text-[#243B70] dark:text-[#FF9D32]" />{' '}
                <strong>{bi('Share button in Safari.', 'সাফারিতে শেয়ার বাটন।')}</strong>
              </li>
              <li>
                {bi('Scroll down and select Add to Home Screen.', 'নিচে স্ক্রল করে Add to Home Screen বেছে নিন।')}
              </li>
              <li>
                {bi('Tap Add in the top-right corner.', 'উপরে ডানদিকে Add ট্যাপ করুন।')}
              </li>
            </ol>
            <button
              type="button"
              onClick={() => setShowIOSGuide(false)}
              className="w-full py-2.5 rounded-[10px] bg-[#101B3F] hover:bg-[#243B70] text-white text-xs font-bold cursor-pointer transition-colors"
            >
              {bi('Got It', 'বুঝেছি')}
            </button>
          </div>
        </div>
      )}
    </>
  );
};
