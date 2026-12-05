import React from 'react';
import { Module2DIcon, ProtivaIconModuleId } from '../icons/Protiva2DIcons';
import { BreadcrumbItem, Breadcrumbs } from './Breadcrumbs';

export interface PageHeaderProps {
  title: string;
  subtitle?: string;
  moduleId?: ProtivaIconModuleId;
  icon?: React.ReactNode;
  breadcrumbs?: BreadcrumbItem[];
  badge?: React.ReactNode;
  actions?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
}

export const PageHeader: React.FC<PageHeaderProps> = ({
  title,
  subtitle,
  moduleId,
  icon,
  breadcrumbs,
  badge,
  actions,
  children,
  className = '',
}) => {
  return (
    <section
      className={`ptv-card p-4 sm:p-5 space-y-3.5 ${className}`}
    >
      {breadcrumbs && breadcrumbs.length > 0 && <Breadcrumbs items={breadcrumbs} />}

      <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-3 min-w-0">
          {icon ? (
            <div className="w-10 h-10 rounded-[10px] bg-[#EFF6FF] dark:bg-[#1D4ED8]/20 border border-[#BFDBFE] dark:border-[#1D4ED8]/40 text-[#1D4ED8] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
              {icon}
            </div>
          ) : moduleId ? (
            <div className="shrink-0">
              <Module2DIcon moduleId={moduleId} size="header" />
            </div>
          ) : null}

          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-base sm:text-lg font-extrabold text-[#0F172A] dark:text-white tracking-tight">
                {title}
              </h1>
              {badge}
            </div>
            {subtitle && (
              <p className="text-xs text-[#475569] dark:text-slate-400 mt-0.5 leading-relaxed">
                {subtitle}
              </p>
            )}
          </div>
        </div>

        {actions && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {actions}
          </div>
        )}
      </div>

      {children}
    </section>
  );
};
