import React from 'react';
import { ChevronRight } from 'lucide-react';

export interface BreadcrumbItem {
  label: string;
  onClick?: () => void;
  active?: boolean;
}

export interface BreadcrumbsProps {
  items: BreadcrumbItem[];
  className?: string;
}

export const Breadcrumbs: React.FC<BreadcrumbsProps> = ({ items, className = '' }) => {
  if (!items || items.length === 0) return null;

  return (
    <nav aria-label="Breadcrumb" className={`flex items-center flex-wrap gap-1.5 text-[11px] ${className}`}>
      {items.map((item, idx) => {
        const isLast = idx === items.length - 1 || item.active;
        return (
          <React.Fragment key={`${item.label}-${idx}`}>
            {idx > 0 && (
              <ChevronRight
                className="w-3 h-3 text-[#64748B] dark:text-slate-500 shrink-0"
                aria-hidden="true"
              />
            )}
            {item.onClick && !isLast ? (
              <button
                type="button"
                onClick={item.onClick}
                className="font-medium text-[#475569] dark:text-slate-400 hover:text-[#1D4ED8] dark:hover:text-[#22D3EE] transition-colors cursor-pointer whitespace-nowrap"
              >
                {item.label}
              </button>
            ) : (
              <span
                aria-current={isLast ? 'page' : undefined}
                className={`whitespace-nowrap ${
                  isLast
                    ? 'font-semibold text-[#1D4ED8] dark:text-[#22D3EE]'
                    : 'font-medium text-[#64748B] dark:text-slate-400'
                }`}
              >
                {item.label}
              </span>
            )}
          </React.Fragment>
        );
      })}
    </nav>
  );
};
