import React from 'react';
import { Inbox } from 'lucide-react';
import { Module2DIcon, ProtivaIconModuleId } from '../icons/Protiva2DIcons';

export interface EmptyStateProps {
  title: string;
  description?: string;
  moduleId?: ProtivaIconModuleId;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  title,
  description,
  moduleId,
  icon,
  action,
  className = '',
}) => {
  return (
    <div
      className={`py-10 px-4 text-center flex flex-col items-center justify-center gap-3 ${className}`}
    >
      {icon ? (
        <div className="w-12 h-12 rounded-[14px] bg-[#EFF6FF] dark:bg-[#172855] border border-[#BFDBFE] dark:border-[#243B70] text-[#1D4ED8] dark:text-[#22D3EE] flex items-center justify-center">
          {icon}
        </div>
      ) : moduleId ? (
        <Module2DIcon moduleId={moduleId} size="empty" />
      ) : (
        <div className="w-12 h-12 rounded-[14px] bg-[#EFF6FF] dark:bg-[#172855] border border-[#BFDBFE] dark:border-[#243B70] text-[#1D4ED8] dark:text-[#22D3EE] flex items-center justify-center">
          <Inbox className="w-6 h-6" />
        </div>
      )}

      <div className="max-w-md space-y-1">
        <h3 className="text-sm font-bold text-[#0F172A] dark:text-white">{title}</h3>
        {description && (
          <p className="text-xs text-[#64748B] dark:text-slate-400 leading-relaxed">
            {description}
          </p>
        )}
      </div>

      {action && <div className="pt-1">{action}</div>}
    </div>
  );
};
