import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { useTranslation } from '../../i18n';
import { computeSmartStockIntelligence } from '../../utils/stockIntelligenceEngine';
import { stockIntelligenceService } from '../../services/stockIntelligenceService';
import {
  AbcSortMetric,
  BranchTransferRecommendation,
  PurchaseOrderDraftItem,
  PurchaseOrderRecord,
  PurchaseOrderStatus,
  ReorderStatus,
  SmartStockAlert,
  SmartStockAlertState,
  StockAuditItemRecord,
  StockIntelligenceTab,
  StockMovementClass,
  StockTransferDraftRecord,
} from '../../types/stockIntelligence';
import { PageHeader, TabItem, Tabs } from '../ui';
import { StockOverviewTab } from './intelligence/StockOverviewTab';
import { ReorderCenterTab } from './intelligence/ReorderCenterTab';
import { MovementAgingTab } from './intelligence/MovementAgingTab';
import { AbcAnalysisTab } from './intelligence/AbcAnalysisTab';
import { BranchIntelTab } from './intelligence/BranchIntelTab';
import { SmartAlertsTab } from './intelligence/SmartAlertsTab';
import { StockAuditTab } from './intelligence/StockAuditTab';
import {
  Activity,
  BarChart3,
  Bell,
  ClipboardCheck,
  GitCompareArrows,
  LayoutDashboard,
  RefreshCw,
  ShoppingCart,
} from 'lucide-react';

export const SmartReorderView: React.FC = () => {
  const {
    activeBusinessId,
    products,
    sales,
    saleReturns,
    purchases,
    stockMovements,
    stockTransfers,
    suppliers,
    branches,
    authorizedBranches,
    activeBranchId,
    currentUserRole,
    recordPurchase,
    adjustStock,
    transferStock,
    hasPermission,
  } = useApp();
  const feedback = useActionFeedback();
  const { bi, formatNum } = useTranslation();

  const isOwnerOrAdmin = currentUserRole === 'owner' || currentUserRole === 'admin';
  const availableBranches = useMemo(
    () => (isOwnerOrAdmin ? branches : authorizedBranches.length > 0 ? authorizedBranches : branches),
    [isOwnerOrAdmin, branches, authorizedBranches]
  );

  // Local view branch selection respects authorization strictly
  const [selectedBranchId, setSelectedBranchId] = useState<string>(() => {
    if (activeBranchId && activeBranchId !== 'all') return activeBranchId;
    return isOwnerOrAdmin ? 'all' : availableBranches[0]?.id || 'all';
  });

  useEffect(() => {
    if (activeBranchId && activeBranchId !== 'all') {
      setSelectedBranchId(activeBranchId);
    } else if (!isOwnerOrAdmin && availableBranches.length > 0 && selectedBranchId === 'all') {
      setSelectedBranchId(availableBranches[0].id);
    }
  }, [activeBranchId, isOwnerOrAdmin, availableBranches, selectedBranchId]);

  const effectiveActiveBranchId = useMemo(() => {
    if (selectedBranchId === 'all') {
      return isOwnerOrAdmin ? 'all' : availableBranches[0]?.id || 'all';
    }
    const allowed = availableBranches.some((b) => b.id === selectedBranchId);
    return allowed ? selectedBranchId : availableBranches[0]?.id || 'all';
  }, [selectedBranchId, isOwnerOrAdmin, availableBranches]);

  const concreteBranchIdForWrites = useMemo(() => {
    if (effectiveActiveBranchId && effectiveActiveBranchId !== 'all') return effectiveActiveBranchId;
    return availableBranches[0]?.id || branches[0]?.id || '';
  }, [effectiveActiveBranchId, availableBranches, branches]);

  const currentBranchName = useMemo(() => {
    if (effectiveActiveBranchId === 'all') return bi('All Branches', 'সকল শাখা');
    return availableBranches.find((b) => b.id === effectiveActiveBranchId)?.name || bi('Selected Branch', 'নির্বাচিত শাখা');
  }, [effectiveActiveBranchId, availableBranches, bi]);

  // Permissions
  const canCreatePurchase = isOwnerOrAdmin || hasPermission('purchase_management', 'create');
  const canManageStock = isOwnerOrAdmin || hasPermission('stock_management', 'edit') || hasPermission('product_management', 'edit');

  // Navigation & Filters
  const [activeTab, setActiveTab] = useState<StockIntelligenceTab>('overview');
  const [velocityWindowDays, setVelocityWindowDays] = useState<number>(30);
  const [inactivityDays, setInactivityDays] = useState<number>(60);
  const [leadTimeDays, setLeadTimeDays] = useState<number>(7);
  const [safetyStockDays, setSafetyStockDays] = useState<number>(3);
  const [orderCycleDays, setOrderCycleDays] = useState<number>(14);
  const [dateFilterStart, setDateFilterStart] = useState<string>('');
  const [dateFilterEnd, setDateFilterEnd] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'all' | ReorderStatus>('all');
  const [movementFilter, setMovementFilter] = useState<'all' | StockMovementClass>('all');
  const [abcSortMetric, setAbcSortMetric] = useState<AbcSortMetric>('stock_investment');
  const [showParameters, setShowParameters] = useState<boolean>(false);

  // Persisted Intelligence State
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrderRecord[]>([]);
  const [transferDrafts, setTransferDrafts] = useState<StockTransferDraftRecord[]>([]);
  const [alertStateByKey, setAlertStateByKey] = useState<Record<string, SmartStockAlertState>>({});
  const [auditItems, setAuditItems] = useState<StockAuditItemRecord[]>([]);
  const [storageMode, setStorageMode] = useState<'supabase' | 'local_pending_migration'>('supabase');
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);

  const loadIntelligenceRecords = useCallback(async () => {
    if (!activeBusinessId) return;
    setIsRefreshing(true);
    try {
      const [poRes, tfRes, alRes, audRes] = await Promise.all([
        stockIntelligenceService.fetchPurchaseOrders(activeBusinessId),
        stockIntelligenceService.fetchTransferDrafts(activeBusinessId),
        stockIntelligenceService.fetchAlertStates(activeBusinessId),
        stockIntelligenceService.fetchAuditSessions(
          activeBusinessId,
          effectiveActiveBranchId === 'all' ? undefined : effectiveActiveBranchId
        ),
      ]);
      setPurchaseOrders(poRes.data);
      setTransferDrafts(tfRes.data);
      setAlertStateByKey(alRes.data);
      const anyLocal =
        poRes.storageMode === 'local_pending_migration' ||
        tfRes.storageMode === 'local_pending_migration' ||
        alRes.storageMode === 'local_pending_migration' ||
        audRes.storageMode === 'local_pending_migration';
      setStorageMode(anyLocal ? 'local_pending_migration' : 'supabase');

      if (audRes.data.length > 0 && auditItems.length === 0) {
        setAuditItems(audRes.data[0].items || []);
      }
    } catch (err: any) {
      feedback.showError(
        bi('Could not load saved intelligence records', 'সংরক্ষিত তথ্য লোড করা যায়নি'),
        err?.message || bi('Please check your connection and retry.', 'সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।')
      );
    } finally {
      setIsRefreshing(false);
    }
  }, [activeBusinessId, effectiveActiveBranchId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void loadIntelligenceRecords();
  }, [loadIntelligenceRecords]);

  const storageNotice =
    storageMode === 'local_pending_migration'
      ? bi(
          'Pending Supabase migration (supabase/migrations/20261225_smart_stock_intelligence.sql). Drafts, alert states, and audits are saved locally on this device until the migration is applied.',
          'সুপাবেজ মাইগ্রেশন (supabase/migrations/20261225_smart_stock_intelligence.sql) অপেক্ষমান। মাইগ্রেশন প্রয়োগ না হওয়া পর্যন্ত খসড়া, সতর্কতা ও অডিট এই ডিভাইসে সংরক্ষিত থাকবে।'
        )
      : null;

  // Single deterministic engine powering desktop, tablet, and mobile identically
  const authorizedBranchIds = useMemo(() => availableBranches.map((b) => b.id), [availableBranches]);

  const intelligence = useMemo(
    () =>
      computeSmartStockIntelligence({
        products,
        sales,
        saleReturns,
        purchases,
        stockMovements,
        stockTransfers,
        suppliers,
        branches,
        authorizedBranchIds: isOwnerOrAdmin ? undefined : authorizedBranchIds,
        activeBranchId: effectiveActiveBranchId,
        purchaseOrders,
        transferDrafts,
        alertStateByKey,
        auditMismatchItems: auditItems,
        velocityWindowDays,
        inactivityDays,
        defaultLeadTimeDays: leadTimeDays,
        defaultSafetyStockDays: safetyStockDays,
        orderCycleDays,
        dateFilterStart: dateFilterStart || undefined,
        dateFilterEnd: dateFilterEnd || undefined,
        abcSortMetric,
      }),
    [
      products,
      sales,
      saleReturns,
      purchases,
      stockMovements,
      stockTransfers,
      suppliers,
      branches,
      isOwnerOrAdmin,
      authorizedBranchIds,
      effectiveActiveBranchId,
      purchaseOrders,
      transferDrafts,
      alertStateByKey,
      auditItems,
      velocityWindowDays,
      inactivityDays,
      leadTimeDays,
      safetyStockDays,
      orderCycleDays,
      dateFilterStart,
      dateFilterEnd,
      abcSortMetric,
    ]
  );

  // ---------------- Handlers ----------------
  const handleCreateDraftPO = async (params: {
    supplierId: string;
    supplierName: string;
    expectedDeliveryDate?: string;
    notes?: string;
    items: PurchaseOrderDraftItem[];
  }) => {
    if (!activeBusinessId) return;
    if (!concreteBranchIdForWrites) {
      feedback.showWarning(
        bi('Branch Required', 'শাখা নির্বাচন করুন'),
        bi('Please select a branch before creating a draft PO.', 'খসড়া PO তৈরির আগে একটি শাখা নির্বাচন করুন।')
      );
      return;
    }

    const res = await stockIntelligenceService.createDraftPurchaseOrder({
      businessId: activeBusinessId,
      branchId: concreteBranchIdForWrites,
      branchName: availableBranches.find((b) => b.id === concreteBranchIdForWrites)?.name,
      supplierId: params.supplierId,
      supplierName: params.supplierName,
      expectedDeliveryDate: params.expectedDeliveryDate,
      notes: params.notes,
      items: params.items,
    });
    setPurchaseOrders((prev) => [res.data, ...prev]);
    if (res.storageMode === 'local_pending_migration') {
      setStorageMode('local_pending_migration');
    }
    feedback.showSuccess(
      bi('Draft PO Saved', 'খসড়া PO সংরক্ষিত হয়েছে'),
      bi(
        `${res.data.poNumber} saved. Current stock was NOT changed.`,
        `${res.data.poNumber} সংরক্ষিত হয়েছে। বর্তমান স্টক অপরিবর্তিত রয়েছে।`
      )
    );
  };

  const handleUpdatePOStatus = async (poId: string, nextStatus: PurchaseOrderStatus) => {
    if (!activeBusinessId) return;
    await stockIntelligenceService.updatePurchaseOrderStatus(activeBusinessId, poId, nextStatus);
    setPurchaseOrders((prev) =>
      prev.map((po) => (po.id === poId ? { ...po, status: nextStatus, updatedAt: new Date().toISOString() } : po))
    );
    feedback.showSuccess(
      bi('Purchase Order Updated', 'ক্রয় আদেশ আপডেট হয়েছে'),
      bi(`Status updated to ${nextStatus}.`, `অবস্থা আপডেট করা হয়েছে: ${nextStatus}।`)
    );
  };

  const handleReceivePOIntoPurchase = async (po: PurchaseOrderRecord) => {
    if (!activeBusinessId) return;
    const subtotal = po.items.reduce((sum, i) => sum + i.total, 0);
    const toastId = `ssi_receive_po_${po.id}`;
    feedback.showLoading(
      bi('Receiving Purchase...', 'পণ্য গ্রহণ করা হচ্ছে...'),
      bi(`Posting ${po.poNumber} into inventory`, `${po.poNumber} ইনভেন্টরিতে যুক্ত হচ্ছে`),
      toastId
    );
    try {
      const created = await recordPurchase({
        supplierId: po.supplierId || suppliers[0]?.id || '',
        supplierName: po.supplierName,
        items: po.items.map((item) => ({
          productId: item.productId,
          productName: item.productName,
          variantId: item.variantId,
          variantDetails: item.variantDetails,
          quantity: item.quantity,
          purchasePrice: item.unitPrice,
          total: item.total,
        })),
        subtotal,
        discount: 0,
        transportCost: 0,
        otherCost: 0,
        total: subtotal,
        paid: subtotal,
        due: 0,
        paymentMethod: 'cash',
        branchId: po.branchId || concreteBranchIdForWrites,
        expectedDeliveryDate: po.expectedDeliveryDate,
        receivedAt: new Date().toISOString(),
        notes: `${po.poNumber}${po.notes ? ` · ${po.notes}` : ''}`,
      });
      await stockIntelligenceService.updatePurchaseOrderStatus(activeBusinessId, po.id, 'received', created.id);
      setPurchaseOrders((prev) =>
        prev.map((row) =>
          row.id === po.id
            ? { ...row, status: 'received', receivedPurchaseId: created.id, updatedAt: new Date().toISOString() }
            : row
        )
      );
      feedback.showSuccess(
        bi('Purchase Received!', 'পণ্য গ্রহণ সম্পন্ন!'),
        bi(
          `Stock has been updated for ${po.poNumber}.`,
          `${po.poNumber}-এর স্টক সফলভাবে আপডেট হয়েছে।`
        ),
        toastId
      );
    } catch (err: any) {
      feedback.showError(
        bi('Failed to receive purchase', 'পণ্য গ্রহণ ব্যর্থ'),
        err?.message || bi('Could not post purchase transaction.', 'ক্রয় লেনদেন সম্পন্ন করা যায়নি।'),
        { id: toastId }
      );
    }
  };

  const handleCreateTransferDraft = async (rec: BranchTransferRecommendation) => {
    if (!activeBusinessId) return;
    const res = await stockIntelligenceService.createTransferDraft({
      businessId: activeBusinessId,
      productId: rec.productId,
      productName: rec.productName,
      variantId: rec.variantId,
      variantDetails: rec.variantDetails,
      sku: rec.sku,
      quantity: rec.recommendedTransferQty,
      fromBranchId: rec.fromBranchId,
      fromBranchName: rec.fromBranchName,
      toBranchId: rec.toBranchId,
      toBranchName: rec.toBranchName,
      note: rec.reason,
    });
    setTransferDrafts((prev) => [res.data, ...prev]);
    if (res.storageMode === 'local_pending_migration') {
      setStorageMode('local_pending_migration');
    }
    feedback.showSuccess(
      bi('Draft Transfer Created', 'খসড়া স্থানান্তর তৈরি হয়েছে'),
      bi(
        `${res.data.transferRef} awaits approval before any stock moves.`,
        `${res.data.transferRef} অনুমোদনের অপেক্ষায় রয়েছে। এখনো স্টক পরিবর্তিত হয়নি।`
      )
    );
  };

  const handleApproveAndTransfer = async (draft: StockTransferDraftRecord) => {
    if (!activeBusinessId) return;
    try {
      await transferStock(
        draft.productId,
        draft.quantity,
        draft.fromBranchId,
        draft.toBranchId,
        `${draft.transferRef}${draft.note ? ` · ${draft.note}` : ''}`
      );
      await stockIntelligenceService.updateTransferDraftStatus(activeBusinessId, draft.id, 'completed');
      setTransferDrafts((prev) =>
        prev.map((d) => (d.id === draft.id ? { ...d, status: 'completed', updatedAt: new Date().toISOString() } : d))
      );
      feedback.showSuccess(
        bi('Transfer Completed', 'স্থানান্তর সম্পন্ন হয়েছে'),
        bi(
          `Moved ${formatNum(draft.quantity)} units from ${draft.fromBranchName} to ${draft.toBranchName}.`,
          `${draft.fromBranchName} থেকে ${draft.toBranchName}-এ ${formatNum(draft.quantity)}টি পণ্য স্থানান্তর হয়েছে।`
        )
      );
    } catch (err: any) {
      feedback.showError(
        bi('Transfer Failed', 'স্থানান্তর ব্যর্থ'),
        err?.message || bi('Could not complete branch transfer.', 'শাখা স্থানান্তর সম্পন্ন করা যায়নি।')
      );
    }
  };

  const handleCancelTransferDraft = async (draftId: string) => {
    if (!activeBusinessId) return;
    await stockIntelligenceService.updateTransferDraftStatus(activeBusinessId, draftId, 'cancelled');
    setTransferDrafts((prev) =>
      prev.map((d) => (d.id === draftId ? { ...d, status: 'cancelled', updatedAt: new Date().toISOString() } : d))
    );
  };

  const handleUpdateAlertStatus = async (alert: SmartStockAlert, status: SmartStockAlertState) => {
    if (!activeBusinessId) return;
    setAlertStateByKey((prev) => ({ ...prev, [alert.dedupeKey]: status }));
    await stockIntelligenceService.updateAlertState(activeBusinessId, alert, status);
  };

  const handleAuditItemsChange = (next: StockAuditItemRecord[]) => {
    setAuditItems(next);
    if (activeBusinessId && concreteBranchIdForWrites) {
      stockIntelligenceService.saveLocalAuditItems(activeBusinessId, concreteBranchIdForWrites, next);
    }
  };

  const handleApproveAuditAdjustment = async (item: StockAuditItemRecord) => {
    await adjustStock(
      item.productId,
      item.varianceQty,
      item.reason,
      item.note || `Smart Stock Audit (${currentBranchName})`,
      item.variantId
    );
    feedback.showSuccess(
      bi('Audit Adjustment Applied', 'অডিট সমন্বয় প্রয়োগ হয়েছে'),
      bi(
        `${item.productName} adjusted by ${item.varianceQty > 0 ? `+${item.varianceQty}` : item.varianceQty} units.`,
        `${item.productName} এর স্টক ${item.varianceQty > 0 ? `+${item.varianceQty}` : item.varianceQty} একক সমন্বয় হয়েছে।`
      )
    );
  };

  const openAlertsCount = intelligence.alerts.filter((a) => a.status === 'open').length;
  const urgentReorderCount =
    intelligence.summary.outOfStockCount +
    intelligence.summary.criticalStockCount +
    intelligence.summary.lowStockCount;

  const tabs: TabItem<StockIntelligenceTab>[] = [
    { id: 'overview', label: bi('Overview', 'সারাংশ'), icon: <LayoutDashboard className="w-3.5 h-3.5" /> },
    {
      id: 'reorder',
      label: bi('Reorder Center', 'রিঅর্ডার'),
      icon: <ShoppingCart className="w-3.5 h-3.5" />,
      badge: urgentReorderCount > 0 ? formatNum(urgentReorderCount) : undefined,
    },
    { id: 'movement_aging', label: bi('Movement & Aging', 'মুভমেন্ট ও বয়স'), icon: <Activity className="w-3.5 h-3.5" /> },
    { id: 'abc', label: bi('ABC Analysis', 'ABC বিশ্লেষণ'), icon: <BarChart3 className="w-3.5 h-3.5" /> },
    {
      id: 'branches',
      label: bi('Branches', 'শাখা'),
      icon: <GitCompareArrows className="w-3.5 h-3.5" />,
      badge: intelligence.transferRecommendations.length > 0 ? formatNum(intelligence.transferRecommendations.length) : undefined,
    },
    {
      id: 'alerts',
      label: bi('Alerts', 'সতর্কতা'),
      icon: <Bell className="w-3.5 h-3.5" />,
      badge: openAlertsCount > 0 ? formatNum(openAlertsCount) : undefined,
    },
    { id: 'audit', label: bi('Stock Audit', 'স্টক অডিট'), icon: <ClipboardCheck className="w-3.5 h-3.5" /> },
  ];

  return (
    <div className="space-y-4 sm:space-y-5">
      <PageHeader
        moduleId="reorder"
        title={bi('Smart Stock Intelligence', 'স্মার্ট স্টক ইন্টেলিজেন্স')}
        subtitle={bi(
          'Real-time inventory valuation, demand forecasting, reorder automation, stock aging, ABC capital analysis, branch transfers, alerts, and physical audits.',
          'রিয়েল-টাইম স্টক মূল্যায়ন, চাহিদার পূর্বাভাস, রিঅর্ডার পরামর্শ, স্টক বয়স, ABC মূলধন বিশ্লেষণ, শাখা স্থানান্তর, সতর্কতা এবং স্টক অডিট।'
        )}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={effectiveActiveBranchId}
              onChange={(e) => setSelectedBranchId(e.target.value)}
              aria-label={bi('Select branch', 'শাখা নির্বাচন করুন')}
              className="px-3 py-1.5 text-xs font-semibold rounded-[10px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
            >
              {isOwnerOrAdmin && <option value="all">{bi('All Branches', 'সকল শাখা')}</option>}
              {availableBranches.map((br) => (
                <option key={br.id} value={br.id}>
                  {br.name}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setShowParameters((v) => !v)}
              className="px-3 py-1.5 text-xs font-semibold rounded-[10px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#334155] dark:text-slate-200 hover:border-[#1D4ED8] cursor-pointer"
            >
              {showParameters ? bi('Hide Parameters', 'সেটিংস লুকান') : bi('Forecast Settings', 'পূর্বাভাস সেটিংস')}
            </button>

            <button
              type="button"
              onClick={() => void loadIntelligenceRecords()}
              disabled={isRefreshing}
              className="p-2 rounded-[10px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#334155] dark:text-slate-200 hover:border-[#1D4ED8] disabled:opacity-60 cursor-pointer"
              aria-label={bi('Refresh intelligence data', 'তথ্য রিফ্রেশ করুন')}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            </button>
          </div>
        }
      >
        {showParameters && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 pt-3 border-t border-slate-100 dark:border-[#243B70] text-xs">
            <div>
              <label className="block text-[10.5px] font-semibold text-[#64748B] dark:text-slate-400 mb-1">
                {bi('Sales Window (Days)', 'বিক্রয় সময়কাল')}
              </label>
              <select
                value={velocityWindowDays}
                onChange={(e) => setVelocityWindowDays(Number(e.target.value))}
                className="w-full px-2.5 py-1.5 rounded-[8px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
              >
                {[7, 14, 30, 60, 90].map((d) => (
                  <option key={d} value={d}>{formatNum(d)} {bi('days', 'দিন')}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10.5px] font-semibold text-[#64748B] dark:text-slate-400 mb-1">
                {bi('Lead Time (Days)', 'লিড টাইম (দিন)')}
              </label>
              <input
                type="number"
                min={1}
                max={120}
                value={leadTimeDays}
                onChange={(e) => setLeadTimeDays(Math.max(1, Number(e.target.value) || 1))}
                className="w-full px-2.5 py-1.5 rounded-[8px] font-mono-num bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
              />
            </div>
            <div>
              <label className="block text-[10.5px] font-semibold text-[#64748B] dark:text-slate-400 mb-1">
                {bi('Safety Stock (Days)', 'সেফটি স্টক (দিন)')}
              </label>
              <input
                type="number"
                min={0}
                max={90}
                value={safetyStockDays}
                onChange={(e) => setSafetyStockDays(Math.max(0, Number(e.target.value) || 0))}
                className="w-full px-2.5 py-1.5 rounded-[8px] font-mono-num bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
              />
            </div>
            <div>
              <label className="block text-[10.5px] font-semibold text-[#64748B] dark:text-slate-400 mb-1">
                {bi('Order Cycle (Days)', 'অর্ডার চক্র (দিন)')}
              </label>
              <input
                type="number"
                min={1}
                max={180}
                value={orderCycleDays}
                onChange={(e) => setOrderCycleDays(Math.max(1, Number(e.target.value) || 1))}
                className="w-full px-2.5 py-1.5 rounded-[8px] font-mono-num bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
              />
            </div>
            <div>
              <label className="block text-[10.5px] font-semibold text-[#64748B] dark:text-slate-400 mb-1">
                {bi('From Date', 'শুরুর তারিখ')}
              </label>
              <input
                type="date"
                value={dateFilterStart}
                onChange={(e) => setDateFilterStart(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-[8px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
              />
            </div>
            <div>
              <label className="block text-[10.5px] font-semibold text-[#64748B] dark:text-slate-400 mb-1">
                {bi('To Date', 'শেষ তারিখ')}
              </label>
              <input
                type="date"
                value={dateFilterEnd}
                onChange={(e) => setDateFilterEnd(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-[8px] bg-slate-50 dark:bg-[#0D1736] border border-[#DCE6F5] dark:border-[#243B70] text-[#0F172A] dark:text-white"
              />
            </div>
          </div>
        )}

        <Tabs
          items={tabs}
          activeId={activeTab}
          onChange={setActiveTab}
          variant="underline"
        />
      </PageHeader>

      {activeTab === 'overview' && (
        <StockOverviewTab
          summary={intelligence.summary}
          onNavigateTab={setActiveTab}
          onQuickStatusFilter={(status) => {
            setStatusFilter(status);
            setActiveTab('reorder');
          }}
          onQuickMovementFilter={(cls) => {
            setMovementFilter(cls);
            setActiveTab('movement_aging');
          }}
        />
      )}

      {activeTab === 'reorder' && (
        <ReorderCenterTab
          items={intelligence.items}
          suppliers={suppliers}
          availableCategories={intelligence.availableCategories}
          availableSuppliers={intelligence.availableSuppliers}
          purchaseOrders={purchaseOrders}
          statusFilter={statusFilter}
          onStatusFilterChange={setStatusFilter}
          onCreateDraftPO={handleCreateDraftPO}
          onUpdatePOStatus={handleUpdatePOStatus}
          onReceivePOIntoPurchase={handleReceivePOIntoPurchase}
          canCreatePurchase={canCreatePurchase}
          storageNotice={storageNotice}
        />
      )}

      {activeTab === 'movement_aging' && (
        <MovementAgingTab
          items={intelligence.items}
          summary={intelligence.summary}
          inactivityDays={inactivityDays}
          onInactivityDaysChange={setInactivityDays}
          movementFilter={movementFilter}
          onMovementFilterChange={setMovementFilter}
        />
      )}

      {activeTab === 'abc' && (
        <AbcAnalysisTab
          items={intelligence.items}
          summary={intelligence.summary}
          abcSortMetric={abcSortMetric}
          onAbcSortMetricChange={setAbcSortMetric}
        />
      )}

      {activeTab === 'branches' && (
        <BranchIntelTab
          branchComparisons={intelligence.branchComparisons}
          transferRecommendations={intelligence.transferRecommendations}
          transferDrafts={transferDrafts}
          branches={availableBranches}
          onCreateTransferDraft={handleCreateTransferDraft}
          onApproveAndTransfer={handleApproveAndTransfer}
          onCancelTransferDraft={handleCancelTransferDraft}
          canManageStock={canManageStock}
          storageNotice={storageNotice}
        />
      )}

      {activeTab === 'alerts' && (
        <SmartAlertsTab
          alerts={intelligence.alerts}
          onUpdateAlertStatus={handleUpdateAlertStatus}
          canManageStock={canManageStock}
        />
      )}

      {activeTab === 'audit' && (
        <StockAuditTab
          products={products}
          activeBranchId={effectiveActiveBranchId}
          branchName={currentBranchName}
          auditItems={auditItems}
          onAuditItemsChange={handleAuditItemsChange}
          onApproveAdjustment={handleApproveAuditAdjustment}
          canManageStock={canManageStock}
        />
      )}
    </div>
  );
};
