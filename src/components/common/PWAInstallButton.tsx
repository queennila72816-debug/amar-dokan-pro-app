import React, { useState } from 'react';
import { Download, Monitor, MoreVertical, Share, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../../hooks/usePWAInstall';
import { APP_IDENTITY } from '../../config/appIdentity';
import { useTranslation } from '../../i18n';

interface PWAInstallButtonProps {
  forceShowLabel?: boolean;
  variant?: 'header' | 'menu' | 'auth';
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({
  forceShowLabel = false,
  variant = 'header',
}) => {
  const { canInstall, isInstalled, browserPlatform, promptInstall } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const { t, bi } = useTranslation();

  // Never show the Install App control once running as an installed standalone PWA
  if (isInstalled) return null;

  const handleClick = async () => {
    if (canInstall) {
      const accepted = await promptInstall();
      if (accepted) return;
      // If dismissed, do not nag with a fallback modal
      return;
    }
    setShowGuide(true);
  };

  const installLabel = bi(`Install ${APP_IDENTITY.name}`, `${APP_IDENTITY.name} ইনস্টল করুন`);

  const buttonClass =
    variant === 'auth'
      ? 'inline-flex items-center gap-1.5 px-2.5 py-1 rounded-[8px] bg-white/10 hover:bg-white/20 border border-[#FF9D32]/50 text-white text-[11px] font-bold transition-colors whitespace-nowrap cursor-pointer'
      : variant === 'menu' || forceShowLabel
        ? 'w-full min-h-[42px] flex items-center justify-center gap-2 px-3 py-2 text-xs font-bold rounded-[10px] bg-[#101B3F] hover:bg-[#243B70] text-white border border-[#FF9D32]/50 transition-colors whitespace-nowrap cursor-pointer'
        : 'flex items-center gap-1.5 min-h-[36px] px-2.5 py-1.5 text-xs font-semibold rounded-[10px] bg-[#243B70]/70 hover:bg-[#243B70] text-white border border-[#FF9D32]/40 transition-colors whitespace-nowrap cursor-pointer';

  const isIOS = browserPlatform === 'ios';
  const isAndroidChrome = browserPlatform === 'android-chrome';
  const isDesktopChrome = browserPlatform === 'desktop-chrome';

  return (
    <>
      <button
        type="button"
        data-testid={`pwa-install-button-${variant}`}
        onClick={handleClick}
        title={installLabel}
        aria-label={installLabel}
        className={buttonClass}
      >
        <Download className="w-3.5 h-3.5 text-[#FF9D32] shrink-0" />
        <span className={forceShowLabel || variant === 'menu' || variant === 'auth' ? 'inline' : 'hidden xl:inline'}>
          {bi('Install App', 'অ্যাপ ইনস্টল')}
        </span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-[80] bg-[#101B3F]/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={installLabel}
            className="w-full max-w-sm bg-white dark:bg-[#101B3F] text-[#172033] dark:text-white rounded-[16px] border border-[#E2E8F0] dark:border-[#243B70] p-5 shadow-2xl space-y-3 text-left"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-[10px] bg-white border border-[#E2E8F0] p-1 flex items-center justify-center shrink-0">
                  <img
                    src={APP_IDENTITY.symbolPath}
                    alt={APP_IDENTITY.name}
                    className="w-full h-full object-contain"
                  />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold truncate">{installLabel}</h3>
                  <p className="text-[11px] text-[#64748B] dark:text-slate-300 truncate">
                    {bi('Business Management & POS', 'বিজনেস ম্যানেজমেন্ট ও পিওএস')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-1.5 rounded-[8px] text-slate-400 hover:text-[#101B3F] dark:hover:text-white cursor-pointer shrink-0"
                aria-label={t('common.close')}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isIOS ? (
              <>
                <p className="text-xs text-[#475569] dark:text-slate-300 leading-relaxed">
                  {bi(
                    `Add ${APP_IDENTITY.name} to your iPhone or iPad Home Screen for fast full-screen access:`,
                    `দ্রুত ফুল-স্ক্রিন ব্যবহারের জন্য আপনার আইফোন বা আইপ্যাডের হোম স্ক্রিনে ${APP_IDENTITY.name} যোগ করুন:`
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
              </>
            ) : isAndroidChrome ? (
              <>
                <p className="text-xs text-[#475569] dark:text-slate-300 leading-relaxed flex items-start gap-2">
                  <Smartphone className="w-4 h-4 text-[#FF9D32] shrink-0 mt-0.5" />
                  <span>
                    {bi(
                      `Install ${APP_IDENTITY.name} directly from Android Chrome to launch it like a native app:`,
                      `অ্যান্ড্রয়েড ক্রোম থেকে সরাসরি ${APP_IDENTITY.name} ইনস্টল করে অ্যাপের মতো ব্যবহার করুন:`
                    )}
                  </span>
                </p>
                <ol className="space-y-1.5 text-xs text-[#172033] dark:text-slate-200 list-decimal pl-4">
                  <li>
                    {bi('Tap the', 'উপরে ডানদিকে')}{' '}
                    <MoreVertical className="w-3.5 h-3.5 inline-block mx-0.5 text-[#243B70] dark:text-[#FF9D32]" />{' '}
                    <strong>{bi('menu button (top-right in Chrome).', 'মেনু বাটনে (⋮) ট্যাপ করুন।')}</strong>
                  </li>
                  <li>
                    {bi('Select Install app or Add to Home screen.', 'Install app অথবা Add to Home screen বেছে নিন।')}
                  </li>
                  <li>
                    {bi('Tap Install to confirm.', 'নিশ্চিত করতে Install ট্যাপ করুন।')}
                  </li>
                </ol>
                <p className="text-[11px] text-[#64748B] dark:text-slate-400">
                  {bi(
                    'Tip: Make sure you opened PROTIVA directly in Chrome over HTTPS (not inside another app’s built-in browser).',
                    'পরামর্শ: অন্য অ্যাপের ব্রাউজার নয়, সরাসরি HTTPS দিয়ে Chrome-এ PROTIVA খুলুন।'
                  )}
                </p>
              </>
            ) : isDesktopChrome ? (
              <>
                <p className="text-xs text-[#475569] dark:text-slate-300 leading-relaxed flex items-start gap-2">
                  <Monitor className="w-4 h-4 text-[#FF9D32] shrink-0 mt-0.5" />
                  <span>
                    {bi(
                      `Install ${APP_IDENTITY.name} from Chrome or Edge for a dedicated desktop window:`,
                      `ডেডিকেটেড ডেস্কটপ উইন্ডোতে ব্যবহার করতে Chrome বা Edge থেকে ${APP_IDENTITY.name} ইনস্টল করুন:`
                    )}
                  </span>
                </p>
                <ol className="space-y-1.5 text-xs text-[#172033] dark:text-slate-200 list-decimal pl-4">
                  <li>
                    {bi('Click the', 'অ্যাড্রেস বারের ডানদিকে')}{' '}
                    <Download className="w-3.5 h-3.5 inline-block mx-0.5 text-[#243B70] dark:text-[#FF9D32]" />{' '}
                    <strong>{bi('Install icon in the address bar', 'ইনস্টল আইকনে ক্লিক করুন')}</strong>{' '}
                    {bi('(or open the ⋮ browser menu).', '(অথবা ⋮ মেনু খুলুন)।')}
                  </li>
                  <li>
                    {bi(
                      `Choose Install ${APP_IDENTITY.name} (or Cast, save, and share → Install page as app).`,
                      `Install ${APP_IDENTITY.name} (অথবা Cast, save, and share → Install page as app) বেছে নিন।`
                    )}
                  </li>
                  <li>
                    {bi('Click Install to finish.', 'সম্পন্ন করতে Install ক্লিক করুন।')}
                  </li>
                </ol>
              </>
            ) : (
              <p className="text-xs text-[#475569] dark:text-slate-300 leading-relaxed">
                {bi(
                  `For the best app installation experience, open ${APP_IDENTITY.name} in Google Chrome, Microsoft Edge, or Safari on iOS and choose "Install app" or "Add to Home Screen".`,
                  `সেরা অভিজ্ঞতার জন্য Google Chrome, Microsoft Edge অথবা iOS Safari-তে ${APP_IDENTITY.name} খুলে "Install app" বা "Add to Home Screen" বেছে নিন।`
                )}
              </p>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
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
