export type AppLanguage = 'en' | 'bn' | 'hi' | 'ar' | 'es' | 'fr';

export type ActiveAppLanguage = 'en' | 'bn';

export interface LanguageOptionMeta {
  code: AppLanguage;
  label: string;
  nativeLabel: string;
  shortCode: string;
  dir: 'ltr' | 'rtl';
  localeTag: string;
  enabled: boolean;
}

export const SUPPORTED_LANGUAGES: LanguageOptionMeta[] = [
  {
    code: 'en',
    label: 'English',
    nativeLabel: 'English',
    shortCode: 'EN',
    dir: 'ltr',
    localeTag: 'en-BD',
    enabled: true,
  },
  {
    code: 'bn',
    label: 'Bangla',
    nativeLabel: 'বাংলা',
    shortCode: 'বাং',
    dir: 'ltr',
    localeTag: 'bn-BD',
    enabled: true,
  },
  {
    code: 'hi',
    label: 'Hindi',
    nativeLabel: 'हिन्दी',
    shortCode: 'HI',
    dir: 'ltr',
    localeTag: 'hi-IN',
    enabled: false,
  },
  {
    code: 'ar',
    label: 'Arabic',
    nativeLabel: 'العربية',
    shortCode: 'AR',
    dir: 'rtl',
    localeTag: 'ar-SA',
    enabled: false,
  },
  {
    code: 'es',
    label: 'Spanish',
    nativeLabel: 'Español',
    shortCode: 'ES',
    dir: 'ltr',
    localeTag: 'es-ES',
    enabled: false,
  },
  {
    code: 'fr',
    label: 'French',
    nativeLabel: 'Français',
    shortCode: 'FR',
    dir: 'ltr',
    localeTag: 'fr-FR',
    enabled: false,
  },
];

export const ACTIVE_LANGUAGES = SUPPORTED_LANGUAGES.filter(l => l.enabled);

export type TranslationDictionary = Record<string, string>;

export type TranslationParams = Record<string, string | number | boolean | null | undefined> & {
  count?: number;
  defaultValue?: string;
};

export function normalizeAppLanguage(raw: unknown): AppLanguage {
  if (typeof raw !== 'string') return 'en';
  const normalized = raw.trim().toLowerCase();
  const match = SUPPORTED_LANGUAGES.find(l => l.code === normalized && l.enabled);
  return match ? match.code : 'en';
}

export function getLanguageMeta(lang: AppLanguage | string | undefined): LanguageOptionMeta {
  const normalized = normalizeAppLanguage(lang);
  return SUPPORTED_LANGUAGES.find(l => l.code === normalized) || SUPPORTED_LANGUAGES[0];
}
