import React from 'react';

export interface TabItem<T extends string = string> {
  id: T;
  label: string;
  icon?: React.ReactNode;
  badge?: number | string;
}

export interface TabsProps<T extends string = string> {
  items: TabItem<T>[];
  activeId: T;
  onChange: (id: T) => void;
  variant?: 'pills' | 'underline';
  className?: string;
}

export function Tabs<T extends string = string>({
  items,
  activeId,
  onChange,
  variant = 'pills',
  className = '',
}: TabsProps<T>) {
  if (variant === 'underline') {
    return (
      <div
        role="tablist"
        className={`flex items-center gap-1 overflow-x-auto no-scrollbar border-b border-[#DCE6F5] dark:border-[#243B70] ${className}`}
      >
        {items.map(item => {
          const isActive = item.id === activeId;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onChange(item.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isActive
                  ? 'border-[#1D4ED8] text-[#1D4ED8] dark:border-[#22D3EE] dark:text-[#22D3EE]'
                  : 'border-transparent text-[#475569] dark:text-slate-400 hover:text-[#0F172A] dark:hover:text-white'
              }`}
            >
              {item.icon && <span className="shrink-0 flex items-center">{item.icon}</span>}
              <span>{item.label}</span>
              {item.badge !== undefined && (
                <span className="px-1.5 py-0.5 rounded-md text-[10px] font-bold font-mono-num bg-[#EFF6FF] text-[#1D4ED8] dark:bg-[#172855] dark:text-[#60A5FA]">
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div
      role="tablist"
      className={`flex flex-wrap items-center gap-1.5 p-1.5 bg-[#EFF6FF]/75 dark:bg-[#0D1736] rounded-[12px] border border-[#DCE6F5] dark:border-[#243B70] ${className}`}
    >
      {items.map(item => {
        const isActive = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={isActive}
            onClick={() => onChange(item.id)}
            className={`inline-flex items-center gap-2 px-3.5 py-2 min-h-[38px] text-xs font-bold rounded-[9px] border transition-all whitespace-nowrap shrink-0 cursor-pointer ${
              isActive
                ? 'bg-[#1D4ED8] text-white border-[#1D4ED8] shadow-xs'
                : 'bg-white dark:bg-[#101B3F] text-[#475569] dark:text-slate-200 border-[#DCE6F5] dark:border-[#243B70] hover:bg-[#EFF6FF] dark:hover:bg-[#172855] hover:border-[#BFDBFE]'
            }`}
          >
            {item.icon && <span className="shrink-0 flex items-center">{item.icon}</span>}
            <span>{item.label}</span>
            {item.badge !== undefined && (
              <span
                className={`px-1.5 py-0.5 rounded-md text-[10px] font-bold font-mono-num ${
                  isActive
                    ? 'bg-white/20 text-white'
                    : 'bg-[#EFF6FF] text-[#1D4ED8] dark:bg-[#172855] dark:text-[#93C5FD]'
                }`}
              >
                {item.badge}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
