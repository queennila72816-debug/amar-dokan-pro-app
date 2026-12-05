import {
  AppLanguage,
  TranslationDictionary,
  TranslationParams,
  getLanguageMeta,
  normalizeAppLanguage,
} from './types';
import { enDictionary } from './dictionaries/en';
import { bnDictionary } from './dictionaries/bn';

const DICTIONARIES: Partial<Record<AppLanguage, TranslationDictionary>> = {
  en: enDictionary,
  bn: bnDictionary,
};

export function registerLanguageDictionary(
  lang: AppLanguage,
  dictionary: TranslationDictionary
): void {
  DICTIONARIES[lang] = dictionary;
}

export function getDictionary(lang: AppLanguage | string | undefined): TranslationDictionary {
  const normalized = normalizeAppLanguage(lang);
  return DICTIONARIES[normalized] || enDictionary;
}

export function formatLocalizedNumber(
  value: number | string,
  lang: AppLanguage | string = 'en'
): string {
  const normalized = normalizeAppLanguage(lang);
  const str = String(value);
  if (normalized === 'bn') {
    const bnDigits: Record<string, string> = {
      '0': '০',
      '1': '১',
      '2': '২',
      '3': '৩',
      '4': '৪',
      '5': '৫',
      '6': '৬',
      '7': '৭',
      '8': '৮',
      '9': '৯',
    };
    return str.replace(/\d/g, d => bnDigits[d] || d);
  }
  return str;
}

function interpolate(
  template: string,
  params: TranslationParams | undefined,
  lang: AppLanguage
): string {
  if (!params) return template;
  return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, token: string) => {
    const raw = params[token];
    if (raw === null || raw === undefined) return '';
    if (typeof raw === 'number') {
      return formatLocalizedNumber(raw, lang);
    }
    return String(raw);
  });
}

/**
 * Resolves a translation key cleanly with:
 * 1. Pluralization (`${key}_one` when `params.count === 1`, `${key}_other` otherwise)
 * 2. Active language lookup -> English fallback -> `params.defaultValue` -> key
 * 3. Dynamic interpolation (`{{var}}`) with automatic Bangla numeral formatting for numbers
 */
export function translate(
  lang: AppLanguage | string | undefined,
  key: string,
  params?: TranslationParams
): string {
  const activeLang = normalizeAppLanguage(lang);
  const activeDict = getDictionary(activeLang);

  let resolved: string | undefined;

  if (typeof params?.count === 'number') {
    const pluralKey = params.count === 1 ? `${key}_one` : `${key}_other`;
    resolved = activeDict[pluralKey] ?? enDictionary[pluralKey];
  }

  if (resolved === undefined) {
    resolved = activeDict[key] ?? enDictionary[key];
  }

  if (resolved === undefined) {
    resolved = params?.defaultValue ?? key;
  }

  return interpolate(resolved, params, activeLang);
}

/**
 * Convenience bilingual selector that accepts an already-translated English/Bangla pair
 * while respecting future language fallback cleanly.
 */
export function pickLocalizedText(
  lang: AppLanguage | string | undefined,
  enText: string,
  bnText: string
): string {
  const activeLang = normalizeAppLanguage(lang);
  if (activeLang === 'bn') return bnText;
  return enText;
}

export function translatePaymentMethod(
  method: string | undefined | null,
  lang: AppLanguage | string | undefined
): string {
  const key = String(method || '').trim().toLowerCase();
  const isBn = normalizeAppLanguage(lang) === 'bn';
  const map: Record<string, [string, string]> = {
    cash: ['Cash', 'নগদ'],
    bkash: ['bKash', 'বিকাশ'],
    nagad: ['Nagad', 'নগদ (Nagad)'],
    rocket: ['Rocket', 'রকেট'],
    bank: ['Bank', 'ব্যাংক'],
    card: ['Card', 'কার্ড'],
    bank_card: ['Bank / Card', 'ব্যাংক / কার্ড'],
    mobile_bank: ['Mobile Banking', 'মোবাইল ব্যাংকিং'],
    due: ['Due', 'বাকি'],
    mixed: ['Mixed', 'মিশ্র'],
    installment: ['Installment', 'কিস্তি'],
    other: ['Other', 'অন্যান্য'],
  };
  const pair = map[key];
  if (!pair) return String(method || (isBn ? 'নগদ' : 'Cash'));
  return isBn ? pair[1] : pair[0];
}

export function translateStatusLabel(
  status: string | undefined | null,
  lang: AppLanguage | string | undefined
): string {
  const key = String(status || '').trim().toLowerCase();
  const isBn = normalizeAppLanguage(lang) === 'bn';
  const map: Record<string, [string, string]> = {
    paid: ['Paid', 'পরিশোধিত'],
    partial: ['Partial', 'আংশিক'],
    due: ['Due', 'বাকি'],
    unpaid: ['Unpaid', 'অপরিশোধিত'],
    voided: ['Voided', 'বাতিলকৃত'],
    returned: ['Returned', 'ফেরত'],
    overdue: ['Overdue', 'মেয়াদোত্তীর্ণ'],
    posted: ['Posted', 'পোস্টেড'],
    reversed: ['Reversed', 'রিভার্সড'],
    pending: ['Pending', 'অপেক্ষমাণ'],
    active: ['Active', 'সক্রিয়'],
    inactive: ['Inactive', 'নিষ্ক্রিয়'],
    completed: ['Completed', 'সম্পন্ন'],
    cancelled: ['Cancelled', 'বাতিল'],
    canceled: ['Cancelled', 'বাতিল'],
    draft: ['Draft', 'খসড়া'],
    upcoming: ['Upcoming', 'আসন্ন'],
    missed: ['Missed', 'বকেয়া/মিসড'],
    approved: ['Approved', 'অনুমোদিত'],
    rejected: ['Rejected', 'প্রত্যাখ্যাত'],
    suspended: ['Suspended', 'স্থগিত'],
    synced: ['Synced', 'সিঙ্ক সম্পন্ন'],
    failed: ['Failed', 'ব্যর্থ'],
    in_stock: ['In Stock', 'স্টকে আছে'],
    low_stock: ['Low Stock', 'কম স্টক'],
    out_of_stock: ['Out of Stock', 'স্টক শেষ'],
  };
  const pair = map[key];
  if (!pair) return String(status || '');
  return isBn ? pair[1] : pair[0];
}

export function createTranslator(lang: AppLanguage | string | undefined) {
  const activeLang = normalizeAppLanguage(lang);
  const meta = getLanguageMeta(activeLang);
  return {
    language: activeLang,
    meta,
    t: (key: string, params?: TranslationParams) => translate(activeLang, key, params),
    bi: (enText: string, bnText: string) => pickLocalizedText(activeLang, enText, bnText),
    paymentLabel: (method: string | undefined | null) => translatePaymentMethod(method, activeLang),
    statusLabel: (status: string | undefined | null) => translateStatusLabel(status, activeLang),
  };
}
