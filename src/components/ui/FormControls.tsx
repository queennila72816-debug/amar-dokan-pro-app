import React from 'react';

export interface FormFieldProps {
  label: string;
  htmlFor?: string;
  required?: boolean;
  hint?: string;
  error?: string;
  children: React.ReactNode;
  className?: string;
}

export const FormField: React.FC<FormFieldProps> = ({
  label,
  htmlFor,
  required = false,
  hint,
  error,
  children,
  className = '',
}) => {
  return (
    <div className={`space-y-1.5 ${className}`}>
      <label
        htmlFor={htmlFor}
        className="block text-xs font-semibold text-[#0F172A] dark:text-slate-200"
      >
        <span>{label}</span>
        {required && <span className="text-[#DC2626] ml-0.5">*</span>}
      </label>
      {children}
      {error ? (
        <p className="text-[11px] font-medium text-[#DC2626] dark:text-rose-400">{error}</p>
      ) : hint ? (
        <p className="text-[11px] text-[#64748B] dark:text-slate-400">{hint}</p>
      ) : null}
    </div>
  );
};

export interface FormInputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  hasError?: boolean;
}

export const FormInput: React.FC<FormInputProps> = ({
  hasError = false,
  className = '',
  ...rest
}) => {
  return (
    <input
      className={`ptv-input w-full min-h-[40px] px-3 py-2 text-xs sm:text-sm ${
        hasError ? 'border-[#DC2626] focus:border-[#DC2626]' : ''
      } ${className}`}
      {...rest}
    />
  );
};

export interface FormSelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  hasError?: boolean;
}

export const FormSelect: React.FC<FormSelectProps> = ({
  hasError = false,
  className = '',
  children,
  ...rest
}) => {
  return (
    <select
      className={`ptv-input w-full min-h-[40px] px-3 py-2 text-xs sm:text-sm cursor-pointer ${
        hasError ? 'border-[#DC2626] focus:border-[#DC2626]' : ''
      } ${className}`}
      {...rest}
    >
      {children}
    </select>
  );
};

export interface FormTextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  hasError?: boolean;
}

export const FormTextarea: React.FC<FormTextareaProps> = ({
  hasError = false,
  className = '',
  ...rest
}) => {
  return (
    <textarea
      className={`ptv-input w-full px-3 py-2 text-xs sm:text-sm ${
        hasError ? 'border-[#DC2626] focus:border-[#DC2626]' : ''
      } ${className}`}
      {...rest}
    />
  );
};
