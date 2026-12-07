export type DhakaClockFormat = '12h' | '24h';

export interface DhakaClockSnapshot {
  dateLabel: string;
  timeLabel: string;
  shortDateLabel: string;
  isoDateDhaka: string;
}

export interface DhakaDateParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
}

export const DHAKA_TIMEZONE = 'Asia/Dhaka';

const MONTH_SHORT_NAMES = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
] as const;

const dhakaIsoPartsFormatter = (() => {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: DHAKA_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
  } catch {
    return null;
  }
})();

export function getDhakaDateParts(date: Date = new Date()): DhakaDateParts {
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;

  if (dhakaIsoPartsFormatter) {
    try {
      const parts = dhakaIsoPartsFormatter.formatToParts(safeDate);
      const year = Number(parts.find(p => p.type === 'year')?.value);
      const month = Number(parts.find(p => p.type === 'month')?.value);
      const day = Number(parts.find(p => p.type === 'day')?.value);
      if (Number.isFinite(year) && Number.isFinite(month) && Number.isFinite(day)) {
        return { year, month, day };
      }
    } catch {
      // fall through to UTC+6 arithmetic
    }
  }

  const d = new Date(safeDate.getTime() + 6 * 60 * 60 * 1000);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  };
}

export function getDhakaIsoDate(date: Date = new Date()): string {
  const { year, month, day } = getDhakaDateParts(date);
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function getDhakaReceiptDateStamp(date: Date = new Date()): string {
  const { year, month, day } = getDhakaDateParts(date);
  return `${String(year).slice(-2)}${String(month).padStart(2, '0')}${String(day).padStart(2, '0')}`;
}

/**
 * Normalizes either a calendar date string (`YYYY-MM-DD`) or ISO timestamp
 * into an authoritative `Asia/Dhaka` `YYYY-MM-DD` date key.
 */
export function toDhakaDateKey(isoOrDate: string | Date): string {
  if (isoOrDate instanceof Date) {
    if (Number.isNaN(isoOrDate.getTime())) return '';
    return getDhakaIsoDate(isoOrDate);
  }

  const trimmed = String(isoOrDate || '').trim();
  if (!trimmed) return '';

  // Pure YYYY-MM-DD calendar date strings remain exact calendar dates
  const dateOnlyMatch = /^(\d{4}-\d{2}-\d{2})$/.exec(trimmed);
  if (dateOnlyMatch) {
    return dateOnlyMatch[1];
  }

  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) {
    return /^\d{4}-\d{2}-\d{2}/.test(trimmed) ? trimmed.slice(0, 10) : '';
  }

  return getDhakaIsoDate(d);
}

export function shiftDhakaIsoDate(isoDate: string, deltaDays: number): string {
  const clean = toDhakaDateKey(isoDate) || getDhakaIsoDate();
  const baseMs = Date.parse(`${clean}T00:00:00Z`);
  if (Number.isNaN(baseMs)) return getDhakaIsoDate();
  const shifted = new Date(baseMs + deltaDays * 86_400_000);
  return shifted.toISOString().slice(0, 10);
}

export function formatDhakaMonthDayLabel(isoDate: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(isoDate || '').slice(0, 10));
  if (!m) return isoDate;
  const monthIdx = Number(m[2]) - 1;
  const day = Number(m[3]);
  return `${MONTH_SHORT_NAMES[monthIdx] || m[2]} ${day}`;
}

export function formatDhakaClock(
  now: Date = new Date(),
  clockFormat: DhakaClockFormat = '12h'
): DhakaClockSnapshot {
  const safeDate = Number.isNaN(now.getTime()) ? new Date() : now;

  try {
    const dateFormatter = new Intl.DateTimeFormat('en-GB', {
      timeZone: DHAKA_TIMEZONE,
      weekday: 'long',
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    });

    const parts = dateFormatter.formatToParts(safeDate);
    const weekday = parts.find(p => p.type === 'weekday')?.value || '';
    const day = parts.find(p => p.type === 'day')?.value || '';
    const month = parts.find(p => p.type === 'month')?.value || '';
    const year = parts.find(p => p.type === 'year')?.value || '';
    const dateLabel = [weekday ? `${weekday},` : '', day, month, year].filter(Boolean).join(' ');

    const shortDateLabel = new Intl.DateTimeFormat('en-GB', {
      timeZone: DHAKA_TIMEZONE,
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(safeDate);

    const timeLabel = new Intl.DateTimeFormat('en-US', {
      timeZone: DHAKA_TIMEZONE,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: clockFormat !== '24h',
    }).format(safeDate);

    return {
      dateLabel,
      timeLabel,
      shortDateLabel,
      isoDateDhaka: getDhakaIsoDate(safeDate),
    };
  } catch {
    // UTC+6 fallback if Intl timezone database is unavailable
    const dhakaMs = safeDate.getTime() + 6 * 60 * 60 * 1000;
    const d = new Date(dhakaMs);
    const yyyy = d.getUTCFullYear();
    const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(d.getUTCDate()).padStart(2, '0');
    const hh24 = d.getUTCHours();
    const min = String(d.getUTCMinutes()).padStart(2, '0');
    const sec = String(d.getUTCSeconds()).padStart(2, '0');
    const timeLabel =
      clockFormat === '24h'
        ? `${String(hh24).padStart(2, '0')}:${min}:${sec}`
        : `${String(hh24 % 12 || 12).padStart(2, '0')}:${min}:${sec} ${hh24 >= 12 ? 'PM' : 'AM'}`;

    return {
      dateLabel: `${yyyy}-${mm}-${dd}`,
      timeLabel,
      shortDateLabel: `${dd}/${mm}/${yyyy}`,
      isoDateDhaka: `${yyyy}-${mm}-${dd}`,
    };
  }
}
