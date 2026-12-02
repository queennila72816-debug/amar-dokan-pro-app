export type DhakaClockFormat = '12h' | '24h';

export interface DhakaClockSnapshot {
  dateLabel: string;
  timeLabel: string;
  shortDateLabel: string;
  isoDateDhaka: string;
}

const DHAKA_TIMEZONE = 'Asia/Dhaka';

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

    const isoParts = new Intl.DateTimeFormat('en-CA', {
      timeZone: DHAKA_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(safeDate);
    const isoYear = isoParts.find(p => p.type === 'year')?.value || String(safeDate.getUTCFullYear());
    const isoMonth = isoParts.find(p => p.type === 'month')?.value || '01';
    const isoDay = isoParts.find(p => p.type === 'day')?.value || '01';

    return {
      dateLabel,
      timeLabel,
      shortDateLabel,
      isoDateDhaka: `${isoYear}-${isoMonth}-${isoDay}`,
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
