import { supabase, isSupabaseConfigured, sanitizeUuid } from '../lib/supabase';
import {
  PurchaseOrderDraftItem,
  PurchaseOrderRecord,
  PurchaseOrderStatus,
  SmartStockAlert,
  SmartStockAlertState,
  StockAuditItemRecord,
  StockAuditSessionRecord,
  StockTransferDraftRecord,
  StockTransferDraftStatus,
} from '../types/stockIntelligence';

const PO_LOCAL_PREFIX = 'PROTIVA_SSI_DRAFT_POS_V1_';
const TF_LOCAL_PREFIX = 'PROTIVA_SSI_TRANSFER_DRAFTS_V1_';
const ALERT_LOCAL_PREFIX = 'PROTIVA_SSI_ALERT_STATES_V1_';
const AUDIT_LOCAL_PREFIX = 'PROTIVA_SSI_AUDIT_SESSIONS_V1_';

function isMissingTableError(err: unknown): boolean {
  const code = String((err as { code?: string })?.code || '');
  const msg = String((err as { message?: string })?.message || '').toLowerCase();
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    (msg.includes('relation') && msg.includes('does not exist')) ||
    msg.includes('could not find the table')
  );
}

function readLocal<T>(key: string, fallback: T): T {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeLocal<T>(key: string, value: T): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // non-fatal quota error
  }
}

function makeRefCode(prefix: string): string {
  const d = new Date();
  const stamp = `${String(d.getFullYear()).slice(-2)}${String(d.getMonth() + 1).padStart(2, '0')}${String(
    d.getDate()
  ).padStart(2, '0')}-${String(Math.floor(1000 + Math.random() * 9000))}`;
  return `${prefix}-${stamp}`;
}

export interface ServiceResult<T> {
  data: T;
  storageMode: 'supabase' | 'local_pending_migration';
}

export const stockIntelligenceService = {
  // ---------------- Draft Purchase Orders ----------------
  async fetchPurchaseOrders(businessId: string): Promise<ServiceResult<PurchaseOrderRecord[]>> {
    const localKey = `${PO_LOCAL_PREFIX}${businessId || 'default'}`;
    if (!isSupabaseConfigured || !businessId) {
      return { data: readLocal<PurchaseOrderRecord[]>(localKey, []), storageMode: 'local_pending_migration' };
    }

    const { data, error } = await supabase
      .from('purchase_orders')
      .select('*, purchase_order_items(*)')
      .eq('business_id', businessId)
      .order('created_at', { ascending: false });

    if (error) {
      if (isMissingTableError(error)) {
        return { data: readLocal<PurchaseOrderRecord[]>(localKey, []), storageMode: 'local_pending_migration' };
      }
      throw error;
    }

    const mapped: PurchaseOrderRecord[] = (data || []).map((row: any) => ({
      id: row.id,
      poNumber: row.po_number,
      businessId: row.business_id,
      branchId: row.branch_id,
      supplierId: row.supplier_id || '',
      supplierName: row.supplier_name || 'Supplier',
      status: row.status as PurchaseOrderStatus,
      expectedDeliveryDate: row.expected_delivery_date || undefined,
      notes: row.notes || undefined,
      totalAmount: Number(row.total_amount || 0),
      receivedPurchaseId: row.received_purchase_id || undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      createdBy: row.created_by || undefined,
      storageMode: 'supabase',
      items: Array.isArray(row.purchase_order_items)
        ? row.purchase_order_items.map((it: any) => ({
            productId: it.product_id || '',
            productName: it.product_name,
            variantId: it.variant_id || undefined,
            variantDetails: it.variant_details || undefined,
            sku: it.sku || '',
            quantity: Number(it.quantity || 0),
            unitPrice: Number(it.unit_price || 0),
            total: Number(it.total || 0),
            minOrderQty: it.min_order_qty != null ? Number(it.min_order_qty) : undefined,
            packSize: it.pack_size != null ? Number(it.pack_size) : undefined,
          }))
        : [],
    }));

    return { data: mapped, storageMode: 'supabase' };
  },

  async createDraftPurchaseOrder(params: {
    businessId: string;
    branchId: string;
    branchName?: string;
    supplierId: string;
    supplierName: string;
    expectedDeliveryDate?: string;
    notes?: string;
    items: PurchaseOrderDraftItem[];
  }): Promise<ServiceResult<PurchaseOrderRecord>> {
    const now = new Date().toISOString();
    const totalAmount = Math.round(params.items.reduce((s, i) => s + i.total, 0) * 100) / 100;
    const poNumber = makeRefCode('PO-DRF');
    const localKey = `${PO_LOCAL_PREFIX}${params.businessId || 'default'}`;

    const buildLocal = (): PurchaseOrderRecord => ({
      id: `po-local-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      poNumber,
      businessId: params.businessId,
      branchId: params.branchId,
      branchName: params.branchName,
      supplierId: params.supplierId,
      supplierName: params.supplierName,
      status: 'draft',
      expectedDeliveryDate: params.expectedDeliveryDate,
      notes: params.notes,
      items: params.items,
      totalAmount,
      createdAt: now,
      updatedAt: now,
      storageMode: 'local_pending_migration',
    });

    if (!isSupabaseConfigured || !params.businessId) {
      const record = buildLocal();
      const existing = readLocal<PurchaseOrderRecord[]>(localKey, []);
      writeLocal(localKey, [record, ...existing]);
      return { data: record, storageMode: 'local_pending_migration' };
    }

    const { data: poRow, error: poErr } = await supabase
      .from('purchase_orders')
      .insert({
        business_id: params.businessId,
        branch_id: sanitizeUuid(params.branchId),
        po_number: poNumber,
        supplier_id: sanitizeUuid(params.supplierId),
        supplier_name: params.supplierName,
        status: 'draft',
        expected_delivery_date: params.expectedDeliveryDate || null,
        total_amount: totalAmount,
        notes: params.notes || null,
      })
      .select('*')
      .single();

    if (poErr) {
      if (isMissingTableError(poErr)) {
        const record = buildLocal();
        const existing = readLocal<PurchaseOrderRecord[]>(localKey, []);
        writeLocal(localKey, [record, ...existing]);
        return { data: record, storageMode: 'local_pending_migration' };
      }
      throw poErr;
    }

    const itemPayload = params.items.map((it) => ({
      purchase_order_id: poRow.id,
      business_id: params.businessId,
      branch_id: sanitizeUuid(params.branchId),
      product_id: sanitizeUuid(it.productId),
      variant_id: sanitizeUuid(it.variantId),
      product_name: it.productName,
      variant_details: it.variantDetails || null,
      sku: it.sku || '',
      quantity: it.quantity,
      unit_price: it.unitPrice,
      total: it.total,
      min_order_qty: it.minOrderQty ?? null,
      pack_size: it.packSize ?? null,
    }));

    const { error: itemErr } = await supabase.from('purchase_order_items').insert(itemPayload);
    if (itemErr) throw itemErr;

    return {
      data: {
        id: poRow.id,
        poNumber: poRow.po_number,
        businessId: poRow.business_id,
        branchId: poRow.branch_id,
        branchName: params.branchName,
        supplierId: poRow.supplier_id || '',
        supplierName: poRow.supplier_name,
        status: poRow.status,
        expectedDeliveryDate: poRow.expected_delivery_date || undefined,
        notes: poRow.notes || undefined,
        items: params.items,
        totalAmount: Number(poRow.total_amount || 0),
        createdAt: poRow.created_at,
        updatedAt: poRow.updated_at,
        storageMode: 'supabase',
      },
      storageMode: 'supabase',
    };
  },

  async updatePurchaseOrderStatus(
    businessId: string,
    poId: string,
    status: PurchaseOrderStatus,
    receivedPurchaseId?: string
  ): Promise<void> {
    const localKey = `${PO_LOCAL_PREFIX}${businessId || 'default'}`;
    if (!isSupabaseConfigured || poId.startsWith('po-local-')) {
      const next = readLocal<PurchaseOrderRecord[]>(localKey, []).map((po) =>
        po.id === poId
          ? {
              ...po,
              status,
              receivedPurchaseId: receivedPurchaseId ?? po.receivedPurchaseId,
              updatedAt: new Date().toISOString(),
            }
          : po
      );
      writeLocal(localKey, next);
      return;
    }

    const { error } = await supabase
      .from('purchase_orders')
      .update({
        status,
        received_purchase_id: receivedPurchaseId ? sanitizeUuid(receivedPurchaseId) : undefined,
        updated_at: new Date().toISOString(),
      })
      .eq('id', poId)
      .eq('business_id', businessId);

    if (error && !isMissingTableError(error)) throw error;
  },

  // ---------------- Draft Branch Transfers ----------------
  async fetchTransferDrafts(businessId: string): Promise<ServiceResult<StockTransferDraftRecord[]>> {
    const localKey = `${TF_LOCAL_PREFIX}${businessId || 'default'}`;
    if (!isSupabaseConfigured || !businessId) {
      return { data: readLocal<StockTransferDraftRecord[]>(localKey, []), storageMode: 'local_pending_migration' };
    }

    const { data, error } = await supabase
      .from('stock_transfer_drafts')
      .select('*')
      .eq('business_id', businessId)
      .order('created_at', { ascending: false });

    if (error) {
      if (isMissingTableError(error)) {
        return { data: readLocal<StockTransferDraftRecord[]>(localKey, []), storageMode: 'local_pending_migration' };
      }
      throw error;
    }

    return {
      data: (data || []).map((row: any) => ({
        id: row.id,
        transferRef: row.transfer_ref,
        businessId: row.business_id,
        productId: row.product_id || '',
        productName: row.product_name,
        variantId: row.variant_id || undefined,
        variantDetails: row.variant_details || undefined,
        sku: row.sku || undefined,
        quantity: Number(row.quantity || 0),
        fromBranchId: row.from_branch_id,
        fromBranchName: row.from_branch_name,
        toBranchId: row.to_branch_id,
        toBranchName: row.to_branch_name,
        status: row.status as StockTransferDraftStatus,
        note: row.note || undefined,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        storageMode: 'supabase',
      })),
      storageMode: 'supabase',
    };
  },

  async createTransferDraft(params: Omit<StockTransferDraftRecord, 'id' | 'transferRef' | 'status' | 'createdAt' | 'updatedAt'>): Promise<ServiceResult<StockTransferDraftRecord>> {
    const now = new Date().toISOString();
    const transferRef = makeRefCode('TF-DRF');
    const localKey = `${TF_LOCAL_PREFIX}${params.businessId || 'default'}`;

    const buildLocal = (): StockTransferDraftRecord => ({
      ...params,
      id: `tf-local-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      transferRef,
      status: 'pending_approval',
      createdAt: now,
      updatedAt: now,
      storageMode: 'local_pending_migration',
    });

    if (!isSupabaseConfigured || !params.businessId) {
      const rec = buildLocal();
      writeLocal(localKey, [rec, ...readLocal<StockTransferDraftRecord[]>(localKey, [])]);
      return { data: rec, storageMode: 'local_pending_migration' };
    }

    const { data, error } = await supabase
      .from('stock_transfer_drafts')
      .insert({
        business_id: params.businessId,
        transfer_ref: transferRef,
        product_id: sanitizeUuid(params.productId),
        variant_id: sanitizeUuid(params.variantId),
        product_name: params.productName,
        variant_details: params.variantDetails || null,
        sku: params.sku || '',
        quantity: params.quantity,
        from_branch_id: sanitizeUuid(params.fromBranchId),
        from_branch_name: params.fromBranchName,
        to_branch_id: sanitizeUuid(params.toBranchId),
        to_branch_name: params.toBranchName,
        status: 'pending_approval',
        note: params.note || null,
      })
      .select('*')
      .single();

    if (error) {
      if (isMissingTableError(error)) {
        const rec = buildLocal();
        writeLocal(localKey, [rec, ...readLocal<StockTransferDraftRecord[]>(localKey, [])]);
        return { data: rec, storageMode: 'local_pending_migration' };
      }
      throw error;
    }

    return {
      data: {
        ...params,
        id: data.id,
        transferRef: data.transfer_ref,
        status: data.status,
        createdAt: data.created_at,
        updatedAt: data.updated_at,
        storageMode: 'supabase',
      },
      storageMode: 'supabase',
    };
  },

  async updateTransferDraftStatus(
    businessId: string,
    draftId: string,
    status: StockTransferDraftStatus
  ): Promise<void> {
    const localKey = `${TF_LOCAL_PREFIX}${businessId || 'default'}`;
    if (!isSupabaseConfigured || draftId.startsWith('tf-local-')) {
      const next = readLocal<StockTransferDraftRecord[]>(localKey, []).map((d) =>
        d.id === draftId ? { ...d, status, updatedAt: new Date().toISOString() } : d
      );
      writeLocal(localKey, next);
      return;
    }

    const { error } = await supabase
      .from('stock_transfer_drafts')
      .update({ status, updated_at: new Date().toISOString() })
      .eq('id', draftId)
      .eq('business_id', businessId);

    if (error && !isMissingTableError(error)) throw error;
  },

  // ---------------- Smart Alert States ----------------
  async fetchAlertStates(businessId: string): Promise<ServiceResult<Record<string, SmartStockAlertState>>> {
    const localKey = `${ALERT_LOCAL_PREFIX}${businessId || 'default'}`;
    if (!isSupabaseConfigured || !businessId) {
      return { data: readLocal<Record<string, SmartStockAlertState>>(localKey, {}), storageMode: 'local_pending_migration' };
    }

    const { data, error } = await supabase
      .from('stock_intelligence_alerts')
      .select('dedupe_key, status')
      .eq('business_id', businessId);

    if (error) {
      if (isMissingTableError(error)) {
        return { data: readLocal<Record<string, SmartStockAlertState>>(localKey, {}), storageMode: 'local_pending_migration' };
      }
      throw error;
    }

    const map: Record<string, SmartStockAlertState> = {};
    (data || []).forEach((row: any) => {
      map[row.dedupe_key] = row.status as SmartStockAlertState;
    });
    return { data: map, storageMode: 'supabase' };
  },

  async updateAlertState(
    businessId: string,
    alert: SmartStockAlert,
    status: SmartStockAlertState
  ): Promise<void> {
    const localKey = `${ALERT_LOCAL_PREFIX}${businessId || 'default'}`;
    const localMap = readLocal<Record<string, SmartStockAlertState>>(localKey, {});
    localMap[alert.dedupeKey] = status;
    writeLocal(localKey, localMap);

    if (!isSupabaseConfigured || !businessId) return;

    const { error } = await supabase
      .from('stock_intelligence_alerts')
      .upsert(
        {
          business_id: businessId,
          branch_id: sanitizeUuid(alert.branchId),
          dedupe_key: alert.dedupeKey,
          alert_type: alert.type,
          severity: alert.severity,
          status,
          product_id: sanitizeUuid(alert.productId),
          variant_id: sanitizeUuid(alert.variantId),
          title: alert.title,
          message: alert.message,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'business_id,dedupe_key' }
      );

    if (error && !isMissingTableError(error)) throw error;
  },

  // ---------------- Stock Audit Sessions ----------------
  async fetchAuditSessions(businessId: string, branchId?: string): Promise<ServiceResult<StockAuditSessionRecord[]>> {
    const localKey = `${AUDIT_LOCAL_PREFIX}${businessId || 'default'}`;
    const filterBranch = (list: StockAuditSessionRecord[]) =>
      !branchId || branchId === 'all' ? list : list.filter((s) => s.branchId === branchId);

    if (!isSupabaseConfigured || !businessId) {
      return {
        data: filterBranch(readLocal<StockAuditSessionRecord[]>(localKey, [])),
        storageMode: 'local_pending_migration',
      };
    }

    let query = supabase
      .from('stock_audit_sessions')
      .select('*, stock_audit_items(*)')
      .eq('business_id', businessId)
      .order('created_at', { ascending: false });

    if (branchId && branchId !== 'all') {
      query = query.eq('branch_id', branchId);
    }

    const { data, error } = await query;
    if (error) {
      if (isMissingTableError(error)) {
        return {
          data: filterBranch(readLocal<StockAuditSessionRecord[]>(localKey, [])),
          storageMode: 'local_pending_migration',
        };
      }
      throw error;
    }

    return {
      data: (data || []).map((row: any) => ({
        id: row.id,
        auditCode: row.audit_code,
        businessId: row.business_id,
        branchId: row.branch_id,
        status: row.status,
        notes: row.notes || undefined,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        storageMode: 'supabase',
        items: Array.isArray(row.stock_audit_items)
          ? row.stock_audit_items.map((it: any) => ({
              key: `${it.product_id}::${it.variant_id || 'main'}`,
              productId: it.product_id || '',
              productName: it.product_name,
              variantId: it.variant_id || undefined,
              variantDetails: it.variant_details || undefined,
              sku: it.sku || '',
              barcode: it.barcode || '',
              expectedQty: Number(it.expected_qty || 0),
              countedQty: Number(it.counted_qty || 0),
              varianceQty: Number(it.variance_qty || 0),
              unitCost: Number(it.unit_cost || 0),
              varianceValue: Number(it.variance_value || 0),
              reason: it.reason || 'inventory_correction',
              note: it.note || undefined,
              status: it.status,
              scannedAt: it.scanned_at,
              approvedAt: it.approved_at || undefined,
            }))
          : [],
      })),
      storageMode: 'supabase',
    };
  },

  saveLocalAuditItems(businessId: string, branchId: string, items: StockAuditItemRecord[]): void {
    const localKey = `${AUDIT_LOCAL_PREFIX}${businessId || 'default'}`;
    const existing = readLocal<StockAuditSessionRecord[]>(localKey, []);
    const activeId = `audit-local-${branchId || 'main'}`;
    const now = new Date().toISOString();
    const updated: StockAuditSessionRecord = {
      id: activeId,
      auditCode: makeRefCode('AUD'),
      businessId,
      branchId,
      status: 'in_progress',
      items,
      createdAt: existing.find((s) => s.id === activeId)?.createdAt || now,
      updatedAt: now,
      storageMode: 'local_pending_migration',
    };
    const rest = existing.filter((s) => s.id !== activeId);
    writeLocal(localKey, [updated, ...rest]);
  },
};
