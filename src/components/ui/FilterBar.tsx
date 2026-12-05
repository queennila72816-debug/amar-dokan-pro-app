import React from 'react';

export interface FilterBarProps {
  children: React.ReactNode;
  className?: string;
}

export const FilterBar: React.FC<FilterBarProps> = ({ children, className = '' }) => {
  return (
    <div
      className={`ptv-card p-3 flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 text-xs ${className}`}
    >
      {children}
    </div>
  );
};

export interface FilterSelectOption {
  value: string;
  label: string;
}

export interface FilterSelectProps
  extends Omit<React.SelectHTMLAttributes<HTMLSelectElement>, 'onChange' | 'value'> {
  value: string;
  onChange: (value: string) => void;
  options: FilterSelectOption[];
}

export const FilterSelect: React.FC<FilterSelectProps> = ({
  value,
  onChange,
  options,
  className = '',
  ...rest
}) => {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      className={`ptv-input min-h-[38px] px-3 py-1.5 text-xs font-semibold cursor-pointer ${className}`}
      {...rest}
    >
      {options.map(opt => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  );
};

export interface FilterChipOption<T extends string = string> {
  id: T;
  label: string;
  count?: number;
}

export interface FilterChipGroupProps<T extends string = string> {
  options: FilterChipOption<T>[];
  value: T;
  onChange: (id: T) => void;
  className?: string;
}

export function FilterChipGroup<T extends string = string>({
  options,
  value,
  onChange,
  className = '',
}: FilterChipGroupProps<T>) {
  return (
    <div
      className={`inline-flex flex-wrap items-center gap-1 p-1 rounded-[10px] bg-[#EFF6FF]/80 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] ${className}`}
    >
      {options.map(opt => {
        const isActive = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            onClick={() => onChange(opt.id)}
            aria-pressed={isActive}
            className={`px-3 py-1.5 min-h-[30px] rounded-[8px] text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
              isActive
                ? 'bg-[#1D4ED8] text-white shadow-xs'
                : 'text-[#475569] dark:text-slate-300 hover:text-[#1D4ED8] dark:hover:text-white hover:bg-white/80 dark:hover:bg-[#172855]'
            }`}
          >
            <span>{opt.label}</span>
            {opt.count !== undefined && (
              <span
                className={`ml-1.5 text-[10px] font-mono-num ${
                  isActive ? 'text-white/90' : 'text-[#64748B] dark:text-slate-400'
                }`}
              >
                ({opt.count})
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
