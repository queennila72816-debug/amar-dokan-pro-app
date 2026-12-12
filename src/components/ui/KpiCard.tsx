import React from 'react';
import { DesignTone, TONE_CLASSES } from '../../design-system/tokens';
import { Module2DIcon, ProtivaIconModuleId } from '../icons/Protiva2DIcons';

export interface KpiCardProps {
  label: string;
  value: React.ReactNode;
  subtext?: React.ReactNode;
  tone?: DesignTone;
  moduleId?: ProtivaIconModuleId;
  icon?: React.ReactNode;
  trend?: React.ReactNode;
  onClick?: () => void;
  className?: string;
}

export const KpiCard: React.FC<KpiCardProps> = ({
  label,
  value,
  subtext,
  tone = 'navy',
  moduleId,
  icon,
  trend,
  onClick,
  className = '',
}) => {
  const toneStyle = TONE_CLASSES[tone];
  const interactiveClasses = onClick
    ? 'ptv-card-hover cursor-pointer text-left w-full focus-visible:outline-2 focus-visible:outline-[#1D4ED8]'
    : '';

  const content = (
    <div className="flex items-start justify-between gap-2.5 min-w-0 h-full">
      <div className="min-w-0 flex-1 flex flex-col justify-between">
        <div>
          <span className="text-[11px] sm:text-xs font-semibold text-[#475569] dark:text-slate-300 block leading-snug">
            {label}
          </span>
          <span
            className={`text-base sm:text-xl md:text-2xl font-extrabold font-mono-num tracking-tight mt-1 block break-words leading-tight ${toneStyle.text}`}
          >
            {value}
          </span>
        </div>
        {(subtext || trend) && (
          <div className="mt-1.5 flex items-center gap-2 flex-wrap text-[11px]">
            {subtext && (
              <span className="text-[#64748B] dark:text-slate-400 leading-snug break-words">
                {subtext}
              </span>
            )}
            {trend}
          </div>
        )}
      </div>

      {icon ? (
        <div
          className={`w-9 h-9 rounded-[10px] flex items-center justify-center shrink-0 ${toneStyle.iconBg}`}
        >
          {icon}
        </div>
      ) : moduleId ? (
        <div className="shrink-0">
          <Module2DIcon moduleId={moduleId} size={34} />
        </div>
      ) : null}
    </div>
  );

  const baseClasses = `ptv-card h-full p-3.5 sm:p-4 border ${toneStyle.border} ${interactiveClasses} ${className}`;

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={baseClasses}>
        {content}
      </button>
    );
  }

  return <div className={baseClasses}>{content}</div>;
};
