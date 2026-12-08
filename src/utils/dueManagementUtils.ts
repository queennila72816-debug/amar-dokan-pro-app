import {
  Customer,
  DueCategoryStatus,
  DueOverdueDurationFilter,
  DueReceivableRecord,
  DueSummaryMetrics,
  InstallmentAgreement,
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
 * Builds unified receivable records combining standard credit sales and installment agreements
 * WITHOUT double-counting POS sales that spawned an installment agreement (`agreement.saleId`).
 */
export function buildUnifiedDueReceivables(params: {
  sales: Sale[];
  installmentAgreements: InstallmentAgreement[];
  customers: Customer[];
  todayIso?: string;
  excludeSaleIds?: Set<string>;
}): DueReceivableRecord[] {
  const todayIso = params.todayIso || getLocalIsoDate();
  const customerMap = new Map<string, Customer>();
  params.customers.forEach(c => customerMap.set(c.id, c));

  // Track saleIds linked to active installment agreements (and any caller-supplied cross-branch links)
  // so they are never double-counted, and track voided/returned sales cleanly.
  const installmentLinkedSaleIds = new Set<string>(params.excludeSaleIds || []);
  params.installmentAgreements.forEach(agr => {
    if (!agr.isCancelled && agr.saleId) installmentLinkedSaleIds.add(agr.saleId);
  });
  const invalidSaleIds = new Set<string>(
    params.sales
      .filter(s => s.status === 'voided' || s.status === 'returned')
      .map(s => s.id)
  );

  const records: DueReceivableRecord[] = [];

  // 1. Standard Credit / Due Sales (excluding voided, returned, and installment-linked POS sales)
  params.sales.forEach(sale => {
    if (sale.status === 'voided' || sale.status === 'returned') return;
    if (installmentLinkedSaleIds.has(sale.id)) return;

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

  // 2. Installment Agreements
  params.installmentAgreements.forEach(agr => {
    if (agr.isCancelled) return;
    if (agr.saleId && invalidSaleIds.has(agr.saleId)) return;
    const remaining = Math.max(0, Number(agr.remainingDue || 0));
    const paid = Math.max(0, Number(agr.totalPaidAmount || 0));
    const original = Math.max(0, Number(agr.totalPurchaseAmount || 0));
    const activeDueDate =
      agr.nextDueDate?.slice(0, 10) ||
      agr.schedule.find(s => s.status !== 'paid')?.dueDate?.slice(0, 10) ||
      agr.firstDueDate?.slice(0, 10);

    const overdueDays = computeOverdueDays(activeDueDate, remaining, todayIso);
    const status = classifyDueStatus({
      originalAmount: original,
      paidAmount: paid,
      remainingDue: remaining,
      dueDate: activeDueDate,
      todayIso,
    });

    const cust = agr.customerId ? customerMap.get(agr.customerId) : undefined;

    records.push({
      id: `installment:${agr.id}`,
      sourceType: 'installment',
      sourceId: agr.id,
      referenceCode: agr.agreementCode,
      customerId: agr.customerId,
      customerCode: agr.customerCode || cust?.customerCode,
      customerName: agr.customerName,
      customerMobile: agr.customerMobile || cust?.mobile,
      originalAmount: original,
      paidAmount: paid,
      remainingDue: remaining,
      saleDate: String(agr.agreementDate || agr.createdAt || '').slice(0, 10),
      dueDate: activeDueDate,
      overdueDays,
      status,
      linkedSaleId: agr.saleId,
      branchId: agr.branchId,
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

export interface InstallmentScheduledReceivableBreakdown {
  scheduledReceivableTotal: number;
  overdueScheduledReceivable: number;
  todayDueScheduledReceivable: number;
  futureScheduledReceivable: number;
  overdueInstallmentCount: number;
  todayInstallmentCount: number;
  futureInstallmentCount: number;
  overdueAgreementCount: number;
  todayAgreementCount: number;
  activeAgreementCount: number;
}

/**
 * Single Source of Truth for Installment Scheduled Receivable Breakdown.
 * Excludes cancelled plans, agreements linked to voided/returned sales, paid rows,
 * duplicate agreement IDs, and duplicate installment schedule numbers.
 * Cleanly separates Overdue, Today's Due, and Future Receivable, reconciled to agr.remainingDue.
 */
export function computeInstallmentScheduledReceivableBreakdown(params: {
  installmentAgreements: InstallmentAgreement[];
  sales?: Sale[];
  todayIso?: string;
}): InstallmentScheduledReceivableBreakdown {
  const todayIso = params.todayIso || getLocalIsoDate();
  const invalidSaleIds = new Set<string>(
    (params.sales || [])
      .filter(s => s.status === 'voided' || s.status === 'returned')
      .map(s => s.id)
  );

  let scheduledReceivableTotal = 0;
  let overdueScheduledReceivable = 0;
  let todayDueScheduledReceivable = 0;
  let futureScheduledReceivable = 0;
  let overdueInstallmentCount = 0;
  let todayInstallmentCount = 0;
  let futureInstallmentCount = 0;
  let overdueAgreementCount = 0;
  let todayAgreementCount = 0;
  let activeAgreementCount = 0;

  const seenAgreementIds = new Set<string>();

  for (const agr of params.installmentAgreements) {
    if (!agr || (agr.id && seenAgreementIds.has(agr.id))) continue;
    if (agr.id) seenAgreementIds.add(agr.id);
    if (agr.isCancelled) continue;
    if (agr.saleId && invalidSaleIds.has(agr.saleId)) continue;
    const remaining = Math.round(Math.max(0, Number(agr.remainingDue || 0)) * 100) / 100;
    if (remaining <= 0.009 || agr.status === 'paid') continue;

    activeAgreementCount += 1;
    scheduledReceivableTotal += remaining;

    const rawRows = Array.isArray(agr.schedule) ? agr.schedule : [];
    const dedupedRowsMap = new Map<
      string,
      { dueDate: string; unpaid: number; paid: boolean; order: number }
    >();
    rawRows.forEach((r, idx) => {
      const key =
        r.installmentNumber != null
          ? `num:${r.installmentNumber}`
          : `idx:${idx}:${String(r.dueDate || '').slice(0, 10)}`;
      const candidate = {
        dueDate: String(r.dueDate || '').slice(0, 10),
        unpaid:
          Math.round(Math.max(0, Number(r.amount || 0) - Number(r.paidAmount || 0)) * 100) /
          100,
        paid: r.status === 'paid',
        order: Number(r.installmentNumber ?? idx + 1),
      };
      dedupedRowsMap.set(key, candidate);
    });

    const unpaidRows = Array.from(dedupedRowsMap.values())
      .sort((a, b) => a.order - b.order)
      .filter(r => !r.paid && r.unpaid > 0.009);

    if (unpaidRows.length === 0) {
      const dueDate = (agr.nextDueDate || agr.firstDueDate || '').slice(0, 10);
      if (dueDate && dueDate < todayIso) {
        overdueScheduledReceivable += remaining;
        overdueInstallmentCount += 1;
        overdueAgreementCount += 1;
      } else if (dueDate && dueDate === todayIso) {
        todayDueScheduledReceivable += remaining;
        todayInstallmentCount += 1;
        todayAgreementCount += 1;
      } else {
        futureScheduledReceivable += remaining;
        futureInstallmentCount += 1;
      }
      continue;
    }

    const rawRowSum = Math.round(unpaidRows.reduce((s, r) => s + r.unpaid, 0) * 100) / 100;
    const reconciledRows = unpaidRows.map(r => ({ ...r }));

    if (rawRowSum > remaining + 0.009) {
      let excessToTrim = Math.round((rawRowSum - remaining) * 100) / 100;
      for (let i = 0; i < reconciledRows.length && excessToTrim > 0.009; i++) {
        const trim = Math.min(reconciledRows[i].unpaid, excessToTrim);
        reconciledRows[i].unpaid = Math.round((reconciledRows[i].unpaid - trim) * 100) / 100;
        excessToTrim = Math.round((excessToTrim - trim) * 100) / 100;
      }
    } else if (remaining > rawRowSum + 0.009) {
      const shortfall = Math.round((remaining - rawRowSum) * 100) / 100;
      reconciledRows[reconciledRows.length - 1].unpaid =
        Math.round((reconciledRows[reconciledRows.length - 1].unpaid + shortfall) * 100) / 100;
    }

    let agrHasOverdue = false;
    let agrHasToday = false;

    reconciledRows.forEach(row => {
      if (row.unpaid <= 0.009) return;
      const rowDueDate = row.dueDate;
      if (rowDueDate && rowDueDate < todayIso) {
        overdueScheduledReceivable += row.unpaid;
        overdueInstallmentCount += 1;
        agrHasOverdue = true;
      } else if (rowDueDate && rowDueDate === todayIso) {
        todayDueScheduledReceivable += row.unpaid;
        todayInstallmentCount += 1;
        agrHasToday = true;
      } else {
        futureScheduledReceivable += row.unpaid;
        futureInstallmentCount += 1;
      }
    });

    if (agrHasOverdue) overdueAgreementCount += 1;
    if (agrHasToday) todayAgreementCount += 1;
  }

  const r2 = (n: number) => Math.round(n * 100) / 100;

  return {
    scheduledReceivableTotal: r2(scheduledReceivableTotal),
    overdueScheduledReceivable: r2(overdueScheduledReceivable),
    todayDueScheduledReceivable: r2(todayDueScheduledReceivable),
    futureScheduledReceivable: r2(futureScheduledReceivable),
    overdueInstallmentCount,
    todayInstallmentCount,
    futureInstallmentCount,
    overdueAgreementCount,
    todayAgreementCount,
    activeAgreementCount,
  };
}

/**
 * Dashboard-accurate due & installment receivable summary:
 * Evaluates standard credit sales (excluding installment-linked saleIds) PLUS
 * per-schedule installment rows so Today Due and Overdue amounts & installment
 * counts reflect exact due dates even when an agreement spans multiple installments.
 */
export function computeDashboardDueSummary(params: {
  sales: Sale[];
  installmentAgreements: InstallmentAgreement[];
  customers: Customer[];
  todayIso?: string;
  excludeSaleIds?: Set<string>;
}): DueSummaryMetrics {
  const todayIso = params.todayIso || getLocalIsoDate();
  const unified = buildUnifiedDueReceivables({
    sales: params.sales,
    installmentAgreements: params.installmentAgreements,
    customers: params.customers,
    todayIso,
    excludeSaleIds: params.excludeSaleIds,
  });

  let totalReceivable = 0;
  let todaysDue = 0;
  let upcomingDue = 0;
  let totalOverdue = 0;
  let overdueCount = 0;
  let todayCount = 0;
  let upcomingCount = 0;

  // 1. Standard credit sales from unified receivables (never duplicates installment sales)
  unified.forEach(rec => {
    if (rec.sourceType !== 'credit_sale') return;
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

  // 2. Installment scheduled receivable from Single Source of Truth breakdown
  const instBreakdown = computeInstallmentScheduledReceivableBreakdown({
    installmentAgreements: params.installmentAgreements,
    sales: params.sales,
    todayIso,
  });

  totalReceivable += instBreakdown.scheduledReceivableTotal;
  totalOverdue += instBreakdown.overdueScheduledReceivable;
  todaysDue += instBreakdown.todayDueScheduledReceivable;
  upcomingDue += instBreakdown.futureScheduledReceivable;
  overdueCount += instBreakdown.overdueAgreementCount;
  todayCount += instBreakdown.todayAgreementCount;
  upcomingCount += Math.max(
    0,
    instBreakdown.activeAgreementCount -
      Math.max(instBreakdown.overdueAgreementCount, instBreakdown.todayAgreementCount)
  );

  const r2 = (n: number) => Math.round(n * 100) / 100;

  return {
    totalReceivable: r2(totalReceivable),
    todaysDue: r2(todaysDue),
    upcomingDue: r2(upcomingDue),
    totalOverdue: r2(totalOverdue),
    overdueCount,
    todayCount,
    upcomingCount,
    overdueInstallmentCount: instBreakdown.overdueInstallmentCount,
    todayInstallmentCount: instBreakdown.todayInstallmentCount,
    overdueInstallmentsAmount: instBreakdown.overdueScheduledReceivable,
    todaysInstallmentsDueAmount: instBreakdown.todayDueScheduledReceivable,
  };
}
