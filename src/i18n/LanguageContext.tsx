import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  ACTIVE_LANGUAGES,
  AppLanguage,
  LanguageOptionMeta,
  SUPPORTED_LANGUAGES,
  TranslationParams,
  getLanguageMeta,
  normalizeAppLanguage,
} from './types';
import {
  createTranslator,
  formatLocalizedNumber,
  pickLocalizedText,
  translate,
  translatePaymentMethod,
  translateStatusLabel,
} from './translator';
import {
  loadLocalUserLanguage,
  saveLocalUserLanguage,
  saveUserLanguageToSupabase,
} from '../utils/userPreferencesService';
import {
  formatCurrency,
  formatDate,
  formatDateTime,
  formatNumber,
  formatTime,
} from '../utils/formatters';

interface LanguageContextValue {
  language: AppLanguage;
  languageMeta: LanguageOptionMeta;
  availableLanguages: LanguageOptionMeta[];
  allSupportedLanguages: LanguageOptionMeta[];
  activeUserId: string | null;
  setLanguage: (lang: AppLanguage | string) => void;
  bindUserLanguageScope: (
    userId: string | null,
    remoteUserLanguage?: AppLanguage | string | null
  ) => AppLanguage;
  t: (key: string, params?: TranslationParams) => string;
  bi: (enText: string, bnText: string) => string;
  formatMoney: (amount: number, currencySymbol?: string) => string;
  formatNum: (value: number | string) => string;
  formatDate: (isoOrDate: string) => string;
  formatTime: (iso: string) => string;
  formatDateTime: (iso: string) => string;
  paymentLabel: (method: string | undefined | null) => string;
  statusLabel: (status: string | undefined | null) => string;
  isBangla: boolean;
}

const LanguageContext = createContext<LanguageContextValue | undefined>(undefined);

function applyDocumentLanguageAttributes(lang: AppLanguage): void {
  if (typeof document === 'undefined') return;
  const meta = getLanguageMeta(lang);
  document.documentElement.lang = meta.code;
  document.documentElement.dir = meta.dir;
}

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [activeUserId, setActiveUserId] = useState<string | null>(null);
  const [language, setLanguageState] = useState<AppLanguage>(() => {
    const guestLang = loadLocalUserLanguage(null);
    return guestLang || 'en';
  });

  useEffect(() => {
    applyDocumentLanguageAttributes(language);
  }, [language]);

  const setLanguage = useCallback(
    (nextLang: AppLanguage | string) => {
      const normalized = normalizeAppLanguage(nextLang);
      setLanguageState(normalized);
      applyDocumentLanguageAttributes(normalized);
      saveLocalUserLanguage(normalized, activeUserId);
      if (activeUserId) {
        void saveUserLanguageToSupabase(activeUserId, normalized);
      }
    },
    [activeUserId]
  );

  /**
   * Called on sign-in / user switch / sign-out so every authenticated user gets their own
   * personal saved language (defaulting new users to 'en') without cross-user leakage.
   */
  const bindUserLanguageScope = useCallback(
    (userId: string | null, remoteUserLanguage?: AppLanguage | string | null): AppLanguage => {
      setActiveUserId(userId);
      if (!userId) {
        const guestLang = loadLocalUserLanguage(null) || 'en';
        setLanguageState(guestLang);
        applyDocumentLanguageAttributes(guestLang);
        return guestLang;
      }

      const localUserLang = loadLocalUserLanguage(userId);
      const resolved = remoteUserLanguage
        ? normalizeAppLanguage(remoteUserLanguage)
        : localUserLang || 'en';

      setLanguageState(resolved);
      applyDocumentLanguageAttributes(resolved);
      if (remoteUserLanguage || localUserLang) {
        saveLocalUserLanguage(resolved, userId);
      }
      return resolved;
    },
    []
  );

  const value = useMemo<LanguageContextValue>(() => {
    const meta = getLanguageMeta(language);
    const translator = createTranslator(language);
    return {
      language,
      languageMeta: meta,
      availableLanguages: ACTIVE_LANGUAGES,
      allSupportedLanguages: SUPPORTED_LANGUAGES,
      activeUserId,
      setLanguage,
      bindUserLanguageScope,
      t: translator.t,
      bi: (enText: string, bnText: string) => pickLocalizedText(language, enText, bnText),
      formatMoney: (amount: number, currencySymbol?: string) =>
        formatCurrency(amount, language, currencySymbol),
      formatNum: (val: number | string) => formatNumber(val, language),
      formatDate: (isoOrDate: string) => formatDate(isoOrDate, language),
      formatTime: (iso: string) => formatTime(iso, language),
      formatDateTime: (iso: string) => formatDateTime(iso, language),
      paymentLabel: (method: string | undefined | null) => translatePaymentMethod(method, language),
      statusLabel: (status: string | undefined | null) => translateStatusLabel(status, language),
      isBangla: language === 'bn',
    };
  }, [language, activeUserId, setLanguage, bindUserLanguageScope]);

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
};

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    // Graceful fallback so standalone renders or unit tests outside LanguageProvider never crash
    return {
      language: 'en',
      languageMeta: getLanguageMeta('en'),
      availableLanguages: ACTIVE_LANGUAGES,
      allSupportedLanguages: SUPPORTED_LANGUAGES,
      activeUserId: null,
      setLanguage: () => {},
      bindUserLanguageScope: () => 'en',
      t: (key, params) => translate('en', key, params),
      bi: (enText: string) => enText,
      formatMoney: (amount: number, currencySymbol?: string) =>
        formatCurrency(amount, 'en', currencySymbol),
      formatNum: (val: number | string) => formatLocalizedNumber(val, 'en'),
      formatDate: (isoOrDate: string) => formatDate(isoOrDate, 'en'),
      formatTime: (iso: string) => formatTime(iso, 'en'),
      formatDateTime: (iso: string) => formatDateTime(iso, 'en'),
      paymentLabel: (method: string | undefined | null) => translatePaymentMethod(method, 'en'),
      statusLabel: (status: string | undefined | null) => translateStatusLabel(status, 'en'),
      isBangla: false,
    };
  }
  return ctx;
}

export function useTranslation() {
  return useLanguage();
}
