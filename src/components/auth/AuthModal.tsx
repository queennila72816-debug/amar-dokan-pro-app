import React, { useEffect, useState } from 'react';
import {
  supabase,
  isSupabaseConfigured,
  ensureSupabaseRuntimeConfigured,
} from '../../lib/supabase';
import { useApp } from '../../context/AppContext';
import { useTranslation } from '../../i18n';
import { staffRbacService } from '../../services/staffRbacService';
import { APP_IDENTITY } from '../../config/appIdentity';
import { evaluateBrowserCompatibility } from '../../utils/browserCompat';
import { AppFooter } from '../layout/AppFooter';
import { PWAInstallButton } from '../common/PWAInstallButton';
import {
  Store,
  Mail,
  Lock,
  User,
  ArrowRight,
  ArrowLeft,
  Loader2,
  AlertCircle,
  CheckCircle2,
  ShieldAlert,
  Eye,
  EyeOff,
  AlertTriangle,
  LogIn,
  UserPlus,
  ShoppingBag,
  Layers,
  Receipt,
  ShieldCheck,
  Globe,
} from 'lucide-react';

export type AuthModalMode = 'welcome' | 'login' | 'register' | 'forgot' | 'recovery';

interface AuthModalProps {
  onSuccess: () => void;
  initialMode?: AuthModalMode;
  onRecoveryComplete?: () => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({
  onSuccess,
  initialMode = 'welcome',
  onRecoveryComplete,
}) => {
  const {
    authBlockedReason,
    clearAuthBlockedReason,
    sessionExpiredNotice,
    clearSessionExpiredNotice,
  } = useApp();
  const { language, setLanguage, availableLanguages, t, bi } = useTranslation();

  const [mode, setMode] = useState<AuthModalMode>(initialMode);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [shopName, setShopName] = useState('');
  const [loading, setLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [compatReport] = useState(() => evaluateBrowserCompatibility());

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    void ensureSupabaseRuntimeConfigured();
  }, []);

  const switchMode = (nextMode: AuthModalMode) => {
    if (loading) return;
    setMode(nextMode);
    setErrorMsg(null);
    setSuccessMsg(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSuccessMsg(null);
    clearAuthBlockedReason();
    clearSessionExpiredNotice();
    setLoading(true);

    const configured = isSupabaseConfigured || (await ensureSupabaseRuntimeConfigured());

    if (!configured) {
      setErrorMsg(t('auth.errorSupabaseMissing'));
      setLoading(false);
      return;
    }

    try {
      if (mode === 'recovery') {
        const { error } = await supabase.auth.updateUser({
          password,
        });

        if (error) {
          throw error;
        }

        setSuccessMsg(t('auth.successPasswordUpdated'));
        setTimeout(() => {
          if (onRecoveryComplete) {
            onRecoveryComplete();
          } else {
            setMode('login');
          }
        }, 1500);
      } else if (mode === 'login') {
        const loginEmail = await staffRbacService.resolveLoginIdentifier(email);

        const { data, error } = await supabase.auth.signInWithPassword({
          email: loginEmail,
          password,
        });

        if (error) {
          throw error;
        }

        if (data.session) {
          onSuccess();
        }
      } else if (mode === 'register') {
        if (!fullName.trim()) {
          setErrorMsg(t('auth.errorFullNameRequired'));
          setLoading(false);
          return;
        }

        const { data, error } = await supabase.auth.signUp({
          email: email.trim(),
          password,
          options: {
            data: {
              full_name: fullName.trim(),
              shop_name: shopName.trim() || undefined,
            },
          },
        });

        if (error) {
          throw error;
        }

        if (data.session) {
          onSuccess();
        } else if (data.user) {
          setSuccessMsg(t('auth.successRegistered'));
          setMode('login');
        }
      } else if (mode === 'forgot') {
        const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
          redirectTo: window.location.origin,
        });

        if (error) {
          throw error;
        }

        setSuccessMsg(t('auth.successResetSent'));
        setTimeout(() => setMode('login'), 3000);
      }
    } catch (err: any) {
      setErrorMsg(err.message || bi('An error occurred during authentication.', 'লগইন প্রক্রিয়ায় ত্রুটি হয়েছে।'));
    } finally {
      setLoading(false);
    }
  };

  const desktopHighlights = [
    {
      icon: ShoppingBag,
      title: t('auth.highlight1Title'),
      description: t('auth.highlight1Desc'),
    },
    {
      icon: Layers,
      title: t('auth.highlight2Title'),
      description: t('auth.highlight2Desc'),
    },
    {
      icon: Receipt,
      title: t('auth.highlight3Title'),
      description: t('auth.highlight3Desc'),
    },
    {
      icon: ShieldCheck,
      title: t('auth.highlight4Title'),
      description: t('auth.highlight4Desc'),
    },
  ];

  const modeHeading =
    mode === 'welcome'
      ? t('auth.welcomeTitle', { name: APP_IDENTITY.name })
      : mode === 'login'
      ? t('auth.signInTitle')
      : mode === 'register'
      ? t('auth.registerTitle')
      : mode === 'recovery'
      ? t('auth.recoveryTitle')
      : t('auth.forgotTitle');

  const modeContextLabel =
    mode === 'login'
      ? t('auth.signInContext')
      : mode === 'register'
      ? t('auth.registerContext')
      : mode === 'recovery'
      ? t('auth.recoveryContext')
      : t('auth.forgotContext');

  return (
    <div className="min-h-screen supports-[min-height:100dvh]:min-h-dvh w-full overflow-x-hidden bg-[#0A122C] relative flex flex-col justify-between">
      {/* Subtle Non-Interactive Ambient Brand Layers */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-32 -right-24 w-72 h-72 sm:w-[28rem] sm:h-[28rem] rounded-full bg-[#1D4ED8]/28 blur-3xl" />
        <div className="absolute -bottom-32 -left-24 w-72 h-72 sm:w-[26rem] sm:h-[26rem] rounded-full bg-[#06B6D4]/16 blur-3xl" />
        <div className="hidden lg:block absolute inset-0 bg-[radial-gradient(ellipse_at_top_left,rgba(29,78,216,0.22),transparent_55%)]" />
      </div>

      {/* Main Centered Workspace */}
      <div className="relative z-10 flex-1 flex items-center justify-center px-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 sm:py-8 lg:px-10 lg:py-6 xl:py-8">
      {/* Responsive Container: Single-Column (Mobile/Tablet) -> Two-Column (Desktop >= 1024px) */}
      <div className="w-full max-w-[440px] sm:max-w-[500px] lg:max-w-[1120px] mx-auto grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-10 xl:gap-14 items-center">
        {/* Desktop Left Showcase Column (1024px+) */}
        <aside className="hidden lg:flex lg:col-span-6 xl:col-span-7 flex-col justify-center min-w-0 text-white pr-2 xl:pr-4">
          <div className="flex items-center gap-4 self-start mb-5">
            <div className="inline-flex items-center justify-center bg-white rounded-[14px] px-4 py-2.5 shadow-lg shadow-black/25 border border-white/85">
              <img
                src={APP_IDENTITY.logoPath}
                alt={`${APP_IDENTITY.name} — ${t('common.tagline')}`}
                className="h-12 xl:h-14 w-auto object-contain select-none"
              />
            </div>
            <div className="border-l border-white/20 pl-4">
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-[#22D3EE]">
                {t('common.solutionLabel')}
              </p>
              <p className="text-sm font-bold text-white mt-0.5">
                {t('common.tagline')}
              </p>
            </div>
          </div>

          <div className="inline-flex items-center gap-2 self-start px-3 py-1 rounded-full bg-[#06B6D4]/15 border border-[#06B6D4]/35 text-xs font-bold text-[#67E8F9] mb-3.5">
            <span>{APP_IDENTITY.name} - {t('common.motto')}</span>
          </div>

          <h1 className="text-[clamp(1.85rem,2.7vw,2.65rem)] font-extrabold leading-[1.15] tracking-tight text-white mb-4">
            {t('auth.heroHeadline')}
          </h1>

          <p className="text-sm xl:text-[15px] leading-relaxed text-slate-300 max-w-xl mb-7">
            {t('auth.heroSubtext')}
          </p>

          <div className="grid grid-cols-2 gap-3.5 max-w-xl">
            {desktopHighlights.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="rounded-[12px] bg-[#101B3F]/85 border border-[#243B70]/85 p-4 transition-colors hover:border-[#06B6D4]/45"
                >
                  <div className="flex items-center gap-2.5 mb-1.5">
                    <div className="w-8 h-8 rounded-[8px] bg-[#1D4ED8]/30 border border-[#60A5FA]/25 flex items-center justify-center shrink-0">
                      <Icon className="w-4 h-4 text-[#22D3EE]" />
                    </div>
                    <h2 className="text-[13px] font-bold text-white leading-snug">
                      {item.title}
                    </h2>
                  </div>
                  <p className="text-xs leading-relaxed text-slate-300/90">
                    {item.description}
                  </p>
                </div>
              );
            })}
          </div>

          <div className="mt-7 pt-4 border-t border-white/10 text-xs text-slate-300/80 flex items-center gap-2 max-w-xl">
            <ShieldCheck className="w-4 h-4 text-[#22D3EE] shrink-0" />
            <span>{t('auth.securityFooter')}</span>
          </div>
        </aside>

        {/* Right / Primary Auth Card Column */}
        <main className="lg:col-span-6 xl:col-span-5 w-full min-w-0 flex justify-center">
          <div className="w-full max-w-[440px] sm:max-w-[480px] lg:max-w-[460px] bg-white dark:bg-[#101B3F] rounded-[14px] shadow-2xl border border-[#E2E8F0] dark:border-[#243B70] overflow-hidden adp-modal-enter min-w-0">
            {/* Mobile & Tablet Official Brand Header (< 1024px) */}
            <div className="lg:hidden relative px-4 py-4 min-[375px]:px-6 sm:py-5 bg-[#101B3F] bg-gradient-to-br from-[#101B3F] via-[#172855] to-[#1D4ED8] text-white text-center border-b border-[#06B6D4]/35">
              <div className="flex items-center justify-end gap-2 mb-2">
                <PWAInstallButton variant="auth" />
                <div className="inline-flex items-center gap-1 px-2 py-1 rounded-[8px] bg-white/10 border border-white/20 text-[11px] font-semibold">
                  <Globe className="w-3.5 h-3.5 text-[#22D3EE]" />
                  <select
                    data-testid="auth-language-selector-mobile"
                    aria-label={t('common.language')}
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    className="bg-transparent text-white font-bold focus:outline-none cursor-pointer [&>option]:bg-[#101B3F] [&>option]:text-white"
                  >
                    {availableLanguages.map(lang => (
                      <option key={lang.code} value={lang.code}>
                        {lang.nativeLabel}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="inline-flex items-center justify-center bg-white rounded-[12px] px-3.5 py-2 shadow-lg shadow-black/25 border border-white/80 mb-2">
                <img
                  src={APP_IDENTITY.logoPath}
                  alt={`${APP_IDENTITY.name} — ${t('common.tagline')}`}
                  className="h-12 min-[375px]:h-14 sm:h-16 w-auto object-contain select-none"
                />
              </div>
              <h1 className="text-base sm:text-lg font-extrabold tracking-[0.18em] text-white uppercase">
                {APP_IDENTITY.name}
              </h1>
              <p className="text-[11px] sm:text-xs font-medium tracking-wide text-[#A5F3FC] mt-0.5">
                {t('common.tagline')}
              </p>
            </div>

            {/* Desktop Compact Card Header (>= 1024px) */}
            <div className="hidden lg:flex items-center justify-between gap-3 px-6 py-4 bg-[#101B3F] bg-gradient-to-r from-[#101B3F] via-[#172855] to-[#1D4ED8] text-white border-b border-[#06B6D4]/35">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-[9px] bg-white p-1.5 flex items-center justify-center shrink-0 shadow-sm">
                  <img
                    src={APP_IDENTITY.symbolPath}
                    alt={APP_IDENTITY.name}
                    className="w-full h-full object-contain select-none"
                  />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-extrabold tracking-[0.16em] text-white uppercase truncate">
                    {APP_IDENTITY.name}
                  </p>
                  <p className="text-[11px] text-[#A5F3FC] truncate">
                    {modeHeading}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <PWAInstallButton variant="auth" />
                <div className="inline-flex items-center gap-1 px-2 py-1 rounded-[8px] bg-white/10 border border-white/20 text-[11px] font-semibold shrink-0">
                  <Globe className="w-3.5 h-3.5 text-[#22D3EE]" />
                  <select
                    data-testid="auth-language-selector"
                    aria-label={t('common.language')}
                    value={language}
                    onChange={(e) => setLanguage(e.target.value)}
                    className="bg-transparent text-white font-bold focus:outline-none cursor-pointer [&>option]:bg-[#101B3F] [&>option]:text-white"
                  >
                    {availableLanguages.map(lang => (
                      <option key={lang.code} value={lang.code}>
                        {lang.nativeLabel}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {!compatReport.supported && (
              <div className="mx-4 min-[375px]:mx-5 sm:mx-7 mt-4 p-3 rounded-[10px] bg-amber-50 border border-amber-300 text-amber-950 text-xs flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="font-bold">{bi('Browser Compatibility Notice', 'ব্রাউজার সামঞ্জস্য সতর্কতা')}</p>
                  <p className="mt-0.5 leading-relaxed">{compatReport.recommendedAction}</p>
                </div>
              </div>
            )}

            {mode === 'welcome' ? (
              <div className="p-4 min-[375px]:p-5 sm:p-7 space-y-5">
                {authBlockedReason && (
                  <div className="p-3 rounded-[10px] bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-700/60 text-rose-800 dark:text-rose-200 text-xs flex items-start gap-2.5">
                    <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-[#F06464]" />
                    <div className="min-w-0">
                      <div className="font-bold">{bi('Access Restricted', 'প্রবেশাধিকার সীমিত')}</div>
                      <p className="mt-0.5 leading-relaxed">{authBlockedReason}</p>
                    </div>
                  </div>
                )}

                {!authBlockedReason && sessionExpiredNotice && (
                  <div className="p-3 rounded-[10px] bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700/60 text-amber-800 dark:text-amber-200 text-xs flex items-start gap-2.5">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#F59E0B]" />
                    <div className="min-w-0">
                      <div className="font-bold">{bi('Session Expired', 'সেশন মেয়াদোত্তীর্ণ')}</div>
                      <p className="mt-0.5 leading-relaxed">{sessionExpiredNotice}</p>
                    </div>
                  </div>
                )}

                <div className="text-center lg:text-left space-y-2 pt-0.5">
                  <h2 className="text-xl sm:text-[22px] font-bold tracking-tight text-[#101B3F] dark:text-white">
                    {t('auth.welcomeTitle', { name: APP_IDENTITY.name })}
                  </h2>
                  <p className="text-[13px] sm:text-sm leading-relaxed text-[#475569] dark:text-slate-300">
                    {t('auth.welcomeSubtitle')}
                  </p>
                </div>

                <div className="space-y-3 pt-1">
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="w-full min-h-[48px] py-3 px-4 bg-[#1D4ED8] bg-gradient-to-r from-[#1D4ED8] to-[#2563EB] hover:brightness-110 active:scale-[0.99] text-white font-semibold rounded-[10px] text-sm flex items-center justify-between shadow-md shadow-[#1D4ED8]/25 border border-[#1D4ED8] transition-all cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <LogIn className="w-4 h-4 text-[#A5F3FC] shrink-0" />
                      <span>{t('auth.signInBtn')}</span>
                    </span>
                    <ArrowRight className="w-4 h-4 text-[#A5F3FC] shrink-0" />
                  </button>

                  <button
                    type="button"
                    onClick={() => switchMode('register')}
                    className="w-full min-h-[48px] py-3 px-4 bg-[#F3F7FD] dark:bg-[#0D1736] hover:bg-[#EFF6FF] dark:hover:bg-[#16254E] active:scale-[0.99] text-[#101B3F] dark:text-white font-semibold rounded-[10px] text-sm flex items-center justify-between border border-[#DCE6F5] dark:border-[#243B70] transition-all cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      <UserPlus className="w-4 h-4 text-[#1D4ED8] dark:text-[#22D3EE] shrink-0" />
                      <span>{t('auth.switchToRegister')}</span>
                    </span>
                    <ArrowRight className="w-4 h-4 text-[#64748B] dark:text-slate-400 shrink-0" />
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* Navigation / Mode Header */}
                {mode === 'recovery' ? (
                  <div className="py-3 px-4 sm:px-6 bg-[#F5F7FC] dark:bg-[#0A122C]/70 border-b border-[#E2E8F0] dark:border-[#243B70] text-xs font-semibold text-[#243B70] dark:text-[#FF9D32] flex items-center justify-center gap-2">
                    <Lock className="w-3.5 h-3.5 shrink-0" />
                    <span>{t('auth.recoveryTitle')}</span>
                  </div>
                ) : (
                  <div>
                    <div className="px-4 min-[375px]:px-5 sm:px-6 py-1.5 bg-[#F8FAFC] dark:bg-[#0A122C]/80 border-b border-[#E2E8F0] dark:border-[#243B70] flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => switchMode('welcome')}
                        disabled={loading}
                        className="min-h-[44px] inline-flex items-center gap-1.5 px-1.5 -ml-1.5 text-xs font-semibold text-[#475569] dark:text-slate-300 hover:text-[#101B3F] dark:hover:text-white transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
                        <span>{t('auth.backToWelcome')}</span>
                      </button>
                      <span className="text-[11px] font-medium text-[#64748B] dark:text-slate-400 truncate">
                        {modeContextLabel}
                      </span>
                    </div>

                    {mode !== 'forgot' && (
                      <div className="grid grid-cols-2 border-b border-[#E2E8F0] dark:border-[#243B70] bg-[#F3F7FD] dark:bg-[#0A122C]/60 text-xs sm:text-[13px] font-semibold">
                        <button
                          type="button"
                          onClick={() => switchMode('login')}
                          className={`min-h-[46px] px-2 py-3 text-center whitespace-nowrap transition-colors cursor-pointer ${
                            mode === 'login'
                              ? 'text-[#1D4ED8] dark:text-[#22D3EE] border-b-2 border-[#1D4ED8] dark:border-[#22D3EE] bg-white dark:bg-[#101B3F]'
                              : 'text-[#64748B] dark:text-slate-400 hover:text-[#101B3F] dark:hover:text-white'
                          }`}
                        >
                          {t('auth.signInBtn')}
                        </button>
                        <button
                          type="button"
                          onClick={() => switchMode('register')}
                          className={`min-h-[46px] px-2 py-3 text-center whitespace-nowrap transition-colors cursor-pointer ${
                            mode === 'register'
                              ? 'text-[#1D4ED8] dark:text-[#22D3EE] border-b-2 border-[#1D4ED8] dark:border-[#22D3EE] bg-white dark:bg-[#101B3F]'
                              : 'text-[#64748B] dark:text-slate-400 hover:text-[#101B3F] dark:hover:text-white'
                          }`}
                        >
                          {t('auth.createAccountBtn')}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Form Body */}
                <form onSubmit={handleSubmit} className="p-4 min-[375px]:p-5 sm:p-7 space-y-4">
                  {authBlockedReason && (
                    <div className="p-3 rounded-[10px] bg-rose-50 dark:bg-rose-950/40 border border-rose-300 dark:border-rose-700/60 text-rose-800 dark:text-rose-200 text-xs flex items-start gap-2.5">
                      <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-[#F06464]" />
                      <div className="min-w-0">
                        <div className="font-bold">{bi('Access Restricted', 'প্রবেশাধিকার সীমিত')}</div>
                        <p className="mt-0.5 leading-relaxed">{authBlockedReason}</p>
                      </div>
                    </div>
                  )}

                  {!authBlockedReason && sessionExpiredNotice && (
                    <div className="p-3 rounded-[10px] bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-700/60 text-amber-800 dark:text-amber-200 text-xs flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#F59E0B]" />
                      <div className="min-w-0">
                        <div className="font-bold">{bi('Session Expired', 'সেশন মেয়াদোত্তীর্ণ')}</div>
                        <p className="mt-0.5 leading-relaxed">{sessionExpiredNotice}</p>
                      </div>
                    </div>
                  )}

                  {errorMsg && (
                    <div className="p-3 rounded-[10px] bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-700/60 text-rose-700 dark:text-rose-200 text-xs flex items-start gap-2.5">
                      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#F06464]" />
                      <span className="leading-relaxed min-w-0">{errorMsg}</span>
                    </div>
                  )}

                  {successMsg && (
                    <div className="p-3 rounded-[10px] bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-700/60 text-emerald-800 dark:text-emerald-200 text-xs flex items-start gap-2.5">
                      <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#10B981]" />
                      <span className="leading-relaxed min-w-0">{successMsg}</span>
                    </div>
                  )}

                  {mode === 'register' && (
                    <>
                      <div className="p-3 rounded-[10px] bg-[#087F8C]/10 border border-[#087F8C]/25 text-xs leading-relaxed text-[#087F8C] dark:text-[#5EEAD4]">
                        {bi(
                          'Every registered owner receives an isolated multi-branch shop workspace with a 14-day Free Trial. Staff accounts are created internally by your Shop Owner.',
                          'প্রতিটি নিবন্ধিত মালিকের জন্য ১৪ দিনের ফ্রি ট্রায়ালসহ আলাদা মাল্টি-ব্রাঞ্চ শপ ওয়ার্কস্পেস তৈরি হয়। স্টাফ অ্যাকাউন্ট মালিক নিজেই তৈরি করে দিতে পারবেন।'
                        )}
                      </div>

                      <div>
                        <label
                          htmlFor="auth-full-name"
                          className="block text-xs sm:text-[13px] font-semibold text-[#172033] dark:text-slate-200 mb-1.5"
                        >
                          {t('auth.fullNameLabel')} *
                        </label>
                        <div className="relative">
                          <User className="w-4 h-4 text-[#64748B] dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="auth-full-name"
                            type="text"
                            required
                            autoComplete="name"
                            value={fullName}
                            onChange={(e) => setFullName(e.target.value)}
                            placeholder={bi('e.g. Tanvir Ahmed', 'যেমন: তানভীর আহমেদ')}
                            className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 text-sm bg-[#F8FAFC] dark:bg-[#0E182E] border border-[#E2E8F0] dark:border-[#1F3158] rounded-[10px] text-[#172033] dark:text-white placeholder:text-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#087F8C]/25 focus:border-[#087F8C]"
                          />
                        </div>
                      </div>

                      <div>
                        <label
                          htmlFor="auth-shop-name"
                          className="block text-xs sm:text-[13px] font-semibold text-[#172033] dark:text-slate-200 mb-1.5"
                        >
                          {t('auth.shopNameOptional')}
                        </label>
                        <div className="relative">
                          <Store className="w-4 h-4 text-[#64748B] dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            id="auth-shop-name"
                            type="text"
                            autoComplete="organization"
                            value={shopName}
                            onChange={(e) => setShopName(e.target.value)}
                            placeholder={bi('e.g. Dhaka Fashion Store', 'যেমন: ঢাকা ফ্যাশন হাউস')}
                            className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 text-sm bg-[#F8FAFC] dark:bg-[#0E182E] border border-[#E2E8F0] dark:border-[#1F3158] rounded-[10px] text-[#172033] dark:text-white placeholder:text-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#087F8C]/25 focus:border-[#087F8C]"
                          />
                        </div>
                      </div>
                    </>
                  )}

                  {mode !== 'recovery' && (
                    <div>
                      <label
                        htmlFor="auth-email"
                        className="block text-xs sm:text-[13px] font-semibold text-[#172033] dark:text-slate-200 mb-1.5"
                      >
                        {mode === 'login' ? t('auth.emailOrUsername') : t('auth.emailLabel')} *
                      </label>
                      <div className="relative">
                        <Mail className="w-4 h-4 text-[#64748B] dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="auth-email"
                          type={mode === 'login' ? 'text' : 'email'}
                          required
                          autoComplete={mode === 'login' ? 'username' : 'email'}
                          value={email}
                          onChange={(e) => setEmail(e.target.value)}
                          placeholder={mode === 'login' ? 'admin@example.com / EMP-001' : 'you@business.com'}
                          className="w-full min-h-[44px] pl-10 pr-3.5 py-2.5 text-sm bg-[#F8FAFC] dark:bg-[#0E182E] border border-[#E2E8F0] dark:border-[#1F3158] rounded-[10px] text-[#172033] dark:text-white placeholder:text-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#087F8C]/25 focus:border-[#087F8C]"
                        />
                      </div>
                    </div>
                  )}

                  {mode !== 'forgot' && (
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1.5">
                        <label
                          htmlFor="auth-password"
                          className="block text-xs sm:text-[13px] font-semibold text-[#172033] dark:text-slate-200"
                        >
                          {mode === 'recovery' ? t('auth.newPasswordLabel') : t('auth.passwordLabel')} *
                        </label>
                        {mode === 'login' && (
                          <button
                            type="button"
                            onClick={() => {
                              setMode('forgot');
                              setErrorMsg(null);
                              setSuccessMsg(null);
                            }}
                            className="min-h-[36px] inline-flex items-center text-xs text-[#243B70] dark:text-[#FF9D32] hover:underline font-medium cursor-pointer"
                          >
                            {t('auth.forgotPasswordLink')}
                          </button>
                        )}
                      </div>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-[#64748B] dark:text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="auth-password"
                          type={showPassword ? 'text' : 'password'}
                          required
                          minLength={6}
                          autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder={bi('Minimum 6 characters', 'কমপক্ষে ৬ অক্ষরের পাসওয়ার্ড')}
                          className="w-full min-h-[44px] pl-10 pr-12 py-2.5 text-sm bg-[#F5F7FC] dark:bg-[#0D1736] border border-[#E2E8F0] dark:border-[#243B70] rounded-[10px] text-[#172033] dark:text-white placeholder:text-[#94A3B8] focus:outline-none focus:ring-2 focus:ring-[#243B70]/25 focus:border-[#243B70]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword(prev => !prev)}
                          aria-label={
                            showPassword
                              ? bi('Hide password', 'পাসওয়ার্ড লুকান')
                              : bi('Show password', 'পাসওয়ার্ড দেখুন')
                          }
                          title={
                            showPassword
                              ? bi('Hide password', 'পাসওয়ার্ড লুকান')
                              : bi('Show password', 'পাসওয়ার্ড দেখুন')
                          }
                          className="absolute right-0 inset-y-0 min-w-[44px] flex items-center justify-center text-[#64748B] dark:text-slate-400 hover:text-[#101B3F] dark:hover:text-white transition-colors cursor-pointer"
                        >
                          {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full min-h-[48px] py-3 px-4 bg-[#1D4ED8] bg-gradient-to-r from-[#1D4ED8] to-[#2563EB] hover:brightness-110 active:scale-[0.99] text-white font-semibold rounded-[10px] text-sm flex items-center justify-center gap-2 shadow-md shadow-[#1D4ED8]/25 border border-[#1D4ED8] transition-all disabled:opacity-60 cursor-pointer"
                  >
                    {loading ? (
                      <Loader2 className="w-4 h-4 animate-spin text-[#A5F3FC]" />
                    ) : (
                      <>
                        <span>
                          {mode === 'login'
                            ? t('auth.signInBtn')
                            : mode === 'register'
                            ? t('auth.createAccountBtn')
                            : mode === 'recovery'
                            ? t('auth.updatePassword')
                            : t('auth.sendResetLink')}
                        </span>
                        <ArrowRight className="w-4 h-4 text-[#A5F3FC]" />
                      </>
                    )}
                  </button>

                  {mode === 'forgot' && (
                    <div className="text-center pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setMode('login');
                          setErrorMsg(null);
                        }}
                        className="min-h-[40px] inline-flex items-center justify-center px-3 text-xs sm:text-[13px] text-[#64748B] dark:text-slate-300 hover:text-[#101B3F] dark:hover:text-white underline font-medium cursor-pointer"
                      >
                        {t('auth.switchToLogin')}
                      </button>
                    </div>
                  )}
                </form>
              </>
            )}

            {/* Footer info */}
            <div className="px-4 py-3 sm:px-6 bg-[#F3F7FD] dark:bg-[#0A122C]/70 border-t border-[#DCE6F5] dark:border-[#243B70] text-center text-[11px] leading-relaxed text-[#475569] dark:text-slate-400">
              <span>{APP_IDENTITY.name} · {t('auth.securityFooter')}</span>
            </div>
          </div>
        </main>
      </div>
      </div>

      <AppFooter variant="auth" className="relative z-10" />
    </div>
  );
};
