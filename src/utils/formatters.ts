import { AppLanguage, getLanguageMeta, normalizeAppLanguage } from '../i18n/types';
import { formatLocalizedNumber } from '../i18n/translator';

export const formatCurrency = (
  amount: number,
  lang: AppLanguage | string = 'en',
  currencySymbol: string = '৳'
): string => {
  const activeLang = normalizeAppLanguage(lang);
  const safeVal = Number.isFinite(Number(amount)) ? Number(amount) : 0;
  const rounded = Math.round(safeVal);
  const isNegative = rounded < 0;
  const absVal = Math.abs(rounded);

  const formattedNum = new Intl.NumberFormat('en-BD', {
    maximumFractionDigits: 0,
  }).format(absVal);

  const localizedNum =
    activeLang === 'bn' ? formatLocalizedNumber(formattedNum, 'bn') : formattedNum;

  return `${isNegative ? '-' : ''}${currencySymbol}${localizedNum}`;
};

export const formatNumber = (
  num: number | string,
  lang: AppLanguage | string = 'en'
): string => {
  const activeLang = normalizeAppLanguage(lang);
  if (typeof num === 'number' && Number.isFinite(num)) {
    const formatted = new Intl.NumberFormat('en-BD', {
      maximumFractionDigits: 2,
    }).format(num);
    return formatLocalizedNumber(formatted, activeLang);
  }
  return formatLocalizedNumber(num, activeLang);
};

export const toBnNumber = (
  num: number | string,
  lang: AppLanguage | string = 'en'
): string => {
  const activeLang = normalizeAppLanguage(lang);
  return formatLocalizedNumber(num, activeLang);
};

export const formatDate = (
  isoString: string,
  lang: AppLanguage | string = 'en'
): string => {
  const activeLang = normalizeAppLanguage(lang);
  try {
    const trimmed = String(isoString || '').trim();
    if (!trimmed) return '';
    // Keep pure YYYY-MM-DD strings in local calendar space to prevent UTC day shift
    const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    const date = dateOnlyMatch
      ? new Date(Number(dateOnlyMatch[1]), Number(dateOnlyMatch[2]) - 1, Number(dateOnlyMatch[3]))
      : new Date(trimmed);

    if (isNaN(date.getTime())) return isoString;

    const day = date.getDate();
    const monthIndex = date.getMonth();
    const year = date.getFullYear();

    const bnMonths = [
      'জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন',
      'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'
    ];
    const enMonths = [
      'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
      'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
    ];

    if (activeLang === 'bn') {
      return `${toBnNumber(day, 'bn')} ${bnMonths[monthIndex]}, ${toBnNumber(year, 'bn')}`;
    }
    if (activeLang !== 'en') {
      const meta = getLanguageMeta(activeLang);
      return new Intl.DateTimeFormat(meta.localeTag, {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
      }).format(date);
    }
    return `${day} ${enMonths[monthIndex]} ${year}`;
  } catch {
    return isoString;
  }
};

export const formatTime = (
  isoString: string,
  lang: AppLanguage | string = 'en'
): string => {
  const activeLang = normalizeAppLanguage(lang);
  try {
    const date = new Date(isoString);
    if (isNaN(date.getTime())) return '';
    const meta = getLanguageMeta(activeLang);
    const formatted = date.toLocaleTimeString(activeLang === 'bn' ? 'en-US' : meta.localeTag, {
      hour: '2-digit',
      minute: '2-digit',
    });
    if (activeLang === 'bn') {
      return toBnNumber(formatted, 'bn')
        .replace(/\bAM\b/i, 'সকাল/পূর্বাহ্ণ')
        .replace(/\bPM\b/i, 'অপরাহ্ণ');
    }
    return formatted;
  } catch {
    return '';
  }
};

export const formatDateTime = (
  isoString: string,
  lang: AppLanguage | string = 'en'
): string => {
  const d = formatDate(isoString, lang);
  const tm = formatTime(isoString, lang);
  return tm ? `${d} · ${tm}` : d;
};

export const generateInvoiceNumber = (prefix: string = 'INV'): string => {
  const now = new Date();
  const year = now.getFullYear().toString().slice(-2);
  const month = (now.getMonth() + 1).toString().padStart(2, '0');
  const day = now.getDate().toString().padStart(2, '0');
  const randomSuffix = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${year}${month}${day}-${randomSuffix}`;
};

export const sanitizeCsvCell = (val: string | number | null | undefined): string => {
  if (val === null || val === undefined) return '';
  if (typeof val === 'number') {
    return Number.isFinite(val) ? String(val) : '';
  }
  const raw = String(val);
  const trimmedLeading = raw.replace(/^[\t\r\n ]+/, '');
  const startsWithDanger = /^[=+\-@\t\r]/.test(raw) || /^[=+\-@]/.test(trimmedLeading);
  const isPlainNegativeNumber = /^-\d+(\.\d+)?$/.test(raw.trim());
  const safe = startsWithDanger && !isPlainNegativeNumber ? `'${raw}` : raw;
  if (safe.includes('"') || safe.includes(',') || safe.includes('\n') || safe.includes('\r')) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
};

export const exportToCSV = (filename: string, rows: (string | number)[][]) => {
  const processRow = (row: (string | number)[]) => {
    return row.map(val => sanitizeCsvCell(val)).join(',');
  };

  const csvContent = '\uFEFF' + rows.map(processRow).join('\r\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `${filename}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  if (typeof window !== 'undefined') {
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
};
