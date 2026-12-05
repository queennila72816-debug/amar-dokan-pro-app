import React from 'react';
import { Loader2 } from 'lucide-react';

export type ActionButtonVariant =
  | 'primary'
  | 'secondary'
  | 'accent'
  | 'outline'
  | 'ghost'
  | 'danger'
  | 'success';

export type ActionButtonSize = 'sm' | 'md' | 'lg';

export interface ActionButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ActionButtonVariant;
  size?: ActionButtonSize;
  loading?: boolean;
  icon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  fullWidth?: boolean;
}

const VARIANT_CLASS: Record<ActionButtonVariant, string> = {
  primary: 'ptv-btn-primary',
  secondary: 'ptv-btn-secondary',
  accent: 'ptv-btn-accent',
  outline: 'ptv-btn-outline',
  ghost:
    'bg-transparent text-[#475569] dark:text-slate-300 hover:bg-[#EFF6FF] dark:hover:bg-[#172855] hover:text-[#1D4ED8] dark:hover:text-white border border-transparent',
  danger: 'ptv-btn-danger',
  success: 'ptv-btn-success',
};

const SIZE_CLASS: Record<ActionButtonSize, string> = {
  sm: 'min-h-[34px] px-3 py-1.5 text-xs',
  md: 'min-h-[40px] px-4 py-2 text-xs sm:text-[13px]',
  lg: 'min-h-[46px] px-5 py-2.5 text-sm',
};

export const ActionButton: React.FC<ActionButtonProps> = ({
  variant = 'primary',
  size = 'md',
  loading = false,
  icon,
  rightIcon,
  fullWidth = false,
  disabled,
  className = '',
  children,
  type = 'button',
  ...rest
}) => {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`ptv-btn ${VARIANT_CLASS[variant]} ${SIZE_CLASS[size]} ${
        fullWidth ? 'w-full' : ''
      } ${className}`}
      {...rest}
    >
      {loading ? (
        <Loader2 className="w-4 h-4 animate-spin shrink-0" />
      ) : icon ? (
        <span className="shrink-0 flex items-center">{icon}</span>
      ) : null}
      {children && <span className="truncate">{children}</span>}
      {!loading && rightIcon && (
        <span className="shrink-0 flex items-center">{rightIcon}</span>
      )}
    </button>
  );
};
