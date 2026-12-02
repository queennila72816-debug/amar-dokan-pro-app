import React, { useEffect, useState } from 'react';
import { CalendarClock } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { formatDhakaClock } from '../../utils/clockUtils';

interface DhakaClockProps {
  compact?: boolean;
}

export const DhakaClock: React.FC<DhakaClockProps> = React.memo(({ compact = false }) => {
  const { settings } = useApp();
  const clockFormat = settings.clockFormat === '24h' ? '24h' : '12h';
  const [now, setNow] = useState<Date>(() => new Date());

  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const formatted = formatDhakaClock(now, clockFormat);

  if (compact) {
    return (
      <div
        data-testid="dhaka-live-clock"
        title={`Bangladesh Time (Asia/Dhaka): ${formatted.dateLabel} · ${formatted.timeLabel}`}
        className="inline-flex items-center gap-1.5 px-2 py-1 min-h-[34px] rounded-[9px] bg-[#243B70]/65 border border-white/15 text-white shrink-0"
      >
        <CalendarClock className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
        <div className="flex flex-col leading-none text-left min-w-0">
          <span className="text-[11px] font-bold font-mono-num tracking-tight whitespace-nowrap">
            {formatted.timeLabel}
          </span>
          <span className="text-[9px] text-slate-300 font-medium whitespace-nowrap">
            {formatted.shortDateLabel}
          </span>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="dhaka-live-clock"
      title={`Bangladesh Standard Time (Asia/Dhaka) · ${clockFormat === '24h' ? '24-hour' : '12-hour'} format (changeable in Settings)`}
      className="inline-flex items-center gap-2 px-3 py-1.5 rounded-[10px] bg-[#243B70]/65 border border-white/15 text-white shadow-2xs shrink-0"
    >
      <CalendarClock className="w-4 h-4 text-emerald-400 shrink-0" />
      <div className="flex items-center gap-2 text-xs leading-none whitespace-nowrap">
        <span className="font-semibold text-slate-200 hidden lg:inline">
          {formatted.dateLabel}
        </span>
        <span className="font-semibold text-slate-200 lg:hidden">
          {formatted.shortDateLabel}
        </span>
        <span className="text-white/25" aria-hidden="true">|</span>
        <span className="font-extrabold font-mono-num text-emerald-300 tracking-tight">
          {formatted.timeLabel}
        </span>
        <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-300 hidden xl:inline">
          BDT
        </span>
      </div>
    </div>
  );
});

DhakaClock.displayName = 'DhakaClock';
