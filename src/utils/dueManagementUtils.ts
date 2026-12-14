import {
  Customer,
  DueCategoryStatus,
  DueOverdueDurationFilter,
  DueReceivableRecord,
  DueSummaryMetrics,
  Sale,
} from '../types';
import { getDhakaIsoDate } from './clockUtils';

export function getLocalIsoDate(ref: Date = new Date()): string {
  return getDhakaIsoDate(ref);
}

export function addDaysToIsoDate(isoDate: string, days: number): string {
  const base = isoDate ? new Date(`${isoDate.slice(0, 10)}T00:00:00Z`) : new Date();
  if (Number.isNaN(base.getTime())) return getLocalIsoDate();
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

/**
 * Computes positive calendar days overdue relative to `todayIso` (YYYY-MM-DD).
 * Returns 0 if `dueDate` is missing, today, or in the future, OR if `remainingDue <= 0`.
 */
export function computeOverdueDays(
  dueDate: string | undefined,
  remainingDue: number,
  todayIso: string = getLocalIsoDate()
): number {
  if (!dueDate || remainingDue <= 0.009) return 0;
  const dueMs = Date.parse(`${dueDate.slice(0, 10)}T00:00:00Z`);
  const todayMs = Date.parse(`${todayIso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(dueMs) || Number.isNaN(todayMs)) return 0;
  const diffDays = Math.floor((todayMs - dueMs) / 86_400_000);
  return diffDays > 0 ? diffDays : 0;
}

/**
 * Classifies a receivable into one of the five required statuses:
 * - Fully Paid
 * - Overdue (when dueDate < todayIso and remainingDue > 0)
 * - Today Due (when dueDate === todayIso and remainingDue > 0)
 * - Partially Paid (when paidAmount > 0 and remainingDue > 0, and not overdue/today due)
 * - Upcoming Due (default active future or unscheduled receivable)
 */
export function classifyDueStatus(params: {
  originalAmount: number;
  paidAmount: number;
  remainingDue: number;
  dueDate?: string;
  todayIso?: string;
}): DueCategoryStatus {
  const todayIso = params.todayIso || getLocalIsoDate();
  const remaining = Math.max(0, Number(params.remainingDue || 0));
  const paid = Math.max(0, Number(params.paidAmount || 0));
  const cleanDueDate = params.dueDate ? params.dueDate.slice(0, 10) : '';

  if (remaining <= 0.009) {
    return 'Fully Paid';
  }

  if (cleanDueDate) {
    if (cleanDueDate < todayIso) {
      return 'Overdue';
    }
    if (cleanDueDate === todayIso) {
      return 'Today Due';
    }
  }

  if (paid > 0.009) {
    return 'Partially Paid';
  }

  return 'Upcoming Due';
}

/**
 * Builds unified receivable records for standard credit / due sales.
 */
export function buildUnifiedDueReceivables(params: {
  sales: Sale[];
  customers: Customer[];
  todayIso?: string;
  excludeSaleIds?: Set<string>;
}): DueReceivableRecord[] {
  const todayIso = params.todayIso || getLocalIsoDate();
  const customerMap = new Map<string, Customer>();
  params.customers.forEach(c => customerMap.set(c.id, c));

  const excludedSaleIds = params.excludeSaleIds || new Set<string>();
  const records: DueReceivableRecord[] = [];

  // Standard Credit / Due Sales (excluding voided, returned, and excluded IDs)
  params.sales.forEach(sale => {
    if (sale.status === 'voided' || sale.status === 'returned') return;
    if (excludedSaleIds.has(sale.id)) return;

    const total = Number(sale.total || 0);
    const remaining = Math.max(0, Number(sale.due || 0));
    const paid = Math.max(0, Number(sale.paid || 0));

    // Include any sale that currently has due > 0 OR was explicitly created with a dueDate (even if now paid)
    if (remaining <= 0.009 && !sale.dueDate && sale.paymentMethod !== 'due' && sale.status !== 'partial') {
      return;
    }

    const cust = sale.customerId ? customerMap.get(sale.customerId) : undefined;
    const dueDate = sale.dueDate ? sale.dueDate.slice(0, 10) : undefined;
    const overdueDays = computeOverdueDays(dueDate, remaining, todayIso);
    const status = classifyDueStatus({
      originalAmount: total,
      paidAmount: paid,
      remainingDue: remaining,
      dueDate,
      todayIso,
    });

    records.push({
      id: `sale:${sale.id}`,
      sourceType: 'credit_sale',
      sourceId: sale.id,
      referenceCode: sale.invoiceNumber,
      customerId: sale.customerId,
      customerCode: cust?.customerCode,
      customerName: sale.customerName || cust?.name || 'Walk-in Customer',
      customerMobile: sale.customerMobile || cust?.mobile,
      originalAmount: total,
      paidAmount: paid,
      remainingDue: remaining,
      saleDate: String(sale.date || '').slice(0, 10),
      dueDate,
      overdueDays,
      status,
      dueDateUpdatedAt: sale.dueDateUpdatedAt,
      dueDateUpdatedBy: sale.dueDateUpdatedBy,
      branchId: sale.branchId,
    });
  });

  // Sort Overdue (most overdue first) -> Today Due -> Upcoming/Partial -> Fully Paid
  const priority: Record<DueCategoryStatus, number> = {
    Overdue: 0,
    'Today Due': 1,
    'Partially Paid': 2,
    'Upcoming Due': 3,
    'Fully Paid': 4,
  };

  return records.sort((a, b) => {
    const pDiff = priority[a.status] - priority[b.status];
    if (pDiff !== 0) return pDiff;
    if (a.status === 'Overdue' && b.status === 'Overdue') {
      return b.overdueDays - a.overdueDays;
    }
    return (a.dueDate || '9999-12-31').localeCompare(b.dueDate || '9999-12-31');
  });
}

export interface DueFilterOptions {
  search?: string;
  customerId?: string;
  statusFilter?: 'active' | 'all' | DueCategoryStatus;
  overdueDuration?: DueOverdueDurationFilter;
  dateFrom?: string;
  dateTo?: string;
}

export function filterDueReceivables(
  records: DueReceivableRecord[],
  filters: DueFilterOptions
): DueReceivableRecord[] {
  const q = (filters.search || '').trim().toLowerCase();
  const statusFilter = filters.statusFilter || 'active';
  const duration = filters.overdueDuration || 'all';

  return records.filter(rec => {
    if (statusFilter === 'active') {
      if (rec.status === 'Fully Paid' || rec.remainingDue <= 0.009) return false;
    } else if (statusFilter !== 'all') {
      if (rec.status !== statusFilter) return false;
    }

    if (filters.customerId && filters.customerId !== 'all') {
      if (rec.customerId !== filters.customerId) return false;
    }

    if (duration !== 'all') {
      if (rec.overdueDays <= 0) return false;
      if (duration === '1-7' && (rec.overdueDays < 1 || rec.overdueDays > 7)) return false;
      if (duration === '8-30' && (rec.overdueDays < 8 || rec.overdueDays > 30)) return false;
      if (duration === '30+' && rec.overdueDays <= 30) return false;
    }

    const compareDate = rec.dueDate || rec.saleDate;
    if (filters.dateFrom && compareDate && compareDate < filters.dateFrom) return false;
    if (filters.dateTo && compareDate && compareDate > filters.dateTo) return false;

    if (q) {
      const hay = [
        rec.customerName,
        rec.customerCode,
        rec.customerMobile,
        rec.referenceCode,
        rec.sourceId,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });
}

export function computeDueSummaryMetrics(records: DueReceivableRecord[]): DueSummaryMetrics {
  let totalReceivable = 0;
  let todaysDue = 0;
  let upcomingDue = 0;
  let totalOverdue = 0;
  let overdueCount = 0;
  let todayCount = 0;
  let upcomingCount = 0;

  records.forEach(rec => {
    if (rec.remainingDue <= 0.009 || rec.status === 'Fully Paid') return;
    totalReceivable += rec.remainingDue;
    if (rec.status === 'Overdue') {
      totalOverdue += rec.remainingDue;
      overdueCount += 1;
    } else if (rec.status === 'Today Due') {
      todaysDue += rec.remainingDue;
      todayCount += 1;
    } else {
      upcomingDue += rec.remainingDue;
      upcomingCount += 1;
    }
  });

  return {
    totalReceivable: Math.round(totalReceivable * 100) / 100,
    todaysDue: Math.round(todaysDue * 100) / 100,
    upcomingDue: Math.round(upcomingDue * 100) / 100,
    totalOverdue: Math.round(totalOverdue * 100) / 100,
    overdueCount,
    todayCount,
    upcomingCount,
  };
}

/**
 * Dashboard-accurate due receivable summary across credit sales.
 */
export function computeDashboardDueSummary(params: {
  sales: Sale[];
  customers: Customer[];
  todayIso?: string;
  excludeSaleIds?: Set<string>;
}): DueSummaryMetrics {
  const todayIso = params.todayIso || getLocalIsoDate();
  const unified = buildUnifiedDueReceivables({
    sales: params.sales,
    customers: params.customers,
    todayIso,
    excludeSaleIds: params.excludeSaleIds,
  });

  return computeDueSummaryMetrics(unified);
}
