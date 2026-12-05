import React from 'react';
import { Loader2 } from 'lucide-react';

export interface LoadingStateProps {
  label?: string;
  mode?: 'inline' | 'page';
  className?: string;
}

export const LoadingState: React.FC<LoadingStateProps> = ({
  label = 'Loading...',
  mode = 'inline',
  className = '',
}) => {
  if (mode === 'page') {
    return (
      <div
        role="status"
        className={`ptv-card p-8 flex flex-col items-center justify-center gap-3 text-center ${className}`}
      >
        <div className="w-10 h-10 rounded-[12px] bg-[#EFF6FF] dark:bg-[#172855] border border-[#BFDBFE] dark:border-[#243B70] flex items-center justify-center">
          <Loader2 className="w-5 h-5 text-[#1D4ED8] dark:text-[#22D3EE] animate-spin" />
        </div>
        <p className="text-xs font-semibold text-[#475569] dark:text-slate-300">{label}</p>
      </div>
    );
  }

  return (
    <div
      role="status"
      className={`inline-flex items-center gap-2 text-xs font-semibold text-[#475569] dark:text-slate-300 ${className}`}
    >
      <Loader2 className="w-4 h-4 text-[#1D4ED8] dark:text-[#22D3EE] animate-spin shrink-0" />
      <span>{label}</span>
    </div>
  );
};

export const SkeletonBox: React.FC<{ className?: string }> = ({ className = 'h-4 w-full' }) => (
  <div aria-hidden="true" className={`adp-skeleton ${className}`} />
);

export const TableSkeleton: React.FC<{
  rows?: number;
  columns?: number;
  className?: string;
}> = ({ rows = 5, columns = 4, className = '' }) => {
  return (
    <div className={`ptv-card p-4 space-y-3 ${className}`} role="status" aria-label="Loading table">
      <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        {Array.from({ length: columns }).map((_, idx) => (
          <SkeletonBox key={`head-${idx}`} className="h-4 w-2/3" />
        ))}
      </div>
      <div className="space-y-2.5 pt-2 border-t border-[#DCE6F5] dark:border-[#243B70]">
        {Array.from({ length: rows }).map((_, rIdx) => (
          <div
            key={`row-${rIdx}`}
            className="grid gap-3"
            style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
          >
            {Array.from({ length: columns }).map((__, cIdx) => (
              <SkeletonBox key={`cell-${rIdx}-${cIdx}`} className="h-4 w-full" />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
};
