import React from 'react';
import { EmptyState } from './EmptyState';
import { TableSkeleton } from './LoadingState';

export interface DataTableColumn<T> {
  key: string;
  header: React.ReactNode;
  align?: 'left' | 'center' | 'right';
  width?: string;
  numeric?: boolean;
  className?: string;
  render: (row: T, index: number) => React.ReactNode;
}

export interface DataTableProps<T> {
  columns: DataTableColumn<T>[];
  data: T[];
  keyExtractor: (row: T, index: number) => string;
  loading?: boolean;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyAction?: React.ReactNode;
  onRowClick?: (row: T, index: number) => void;
  stickyHeader?: boolean;
  compact?: boolean;
  className?: string;
}

export function DataTable<T>({
  columns,
  data,
  keyExtractor,
  loading = false,
  emptyTitle = 'No records found',
  emptyDescription,
  emptyAction,
  onRowClick,
  stickyHeader = false,
  compact = false,
  className = '',
}: DataTableProps<T>) {
  if (loading) {
    return <TableSkeleton rows={5} columns={Math.max(columns.length, 3)} className={className} />;
  }

  if (data.length === 0) {
    return (
      <div className={`ptv-card ${className}`}>
        <EmptyState title={emptyTitle} description={emptyDescription} action={emptyAction} />
      </div>
    );
  }

  return (
    <div className={`ptv-table-wrap ${className}`}>
      <div className="overflow-x-auto">
        <table className="ptv-table">
          <thead>
            <tr>
              {columns.map(col => (
                <th
                  key={col.key}
                  style={col.width ? { width: col.width } : undefined}
                  className={`ptv-th ${
                    stickyHeader ? 'sticky top-0 z-10' : ''
                  } ${
                    col.align === 'right'
                      ? 'text-right'
                      : col.align === 'center'
                      ? 'text-center'
                      : 'text-left'
                  } ${col.className || ''}`}
                >
                  {col.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-[#DCE6F5] dark:divide-[#243B70]">
            {data.map((row, idx) => (
              <tr
                key={keyExtractor(row, idx)}
                onClick={onRowClick ? () => onRowClick(row, idx) : undefined}
                className={`transition-colors hover:bg-[#EFF6FF]/60 dark:hover:bg-[#172855]/80 ${
                  onRowClick ? 'cursor-pointer' : ''
                }`}
              >
                {columns.map(col => (
                  <td
                    key={col.key}
                    className={`ptv-td ${compact ? 'py-2 px-3' : 'py-3 px-4'} ${
                      col.align === 'right'
                        ? 'text-right'
                        : col.align === 'center'
                        ? 'text-center'
                        : 'text-left'
                    } ${col.numeric ? 'font-mono-num' : ''} ${col.className || ''}`}
                  >
                    {col.render(row, idx)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
