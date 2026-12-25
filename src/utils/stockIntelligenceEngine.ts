import {
  Branch,
  Product,
  Purchase,
  Sale,
  SaleReturn,
  StockMovement,
  StockTransfer,
  Supplier,
} from '../types';
import {
  AbcClass,
  AbcSortMetric,
  BranchStockComparisonRow,
  BranchTransferRecommendation,
  PurchaseOrderRecord,
  ReorderStatus,
  SkuAgingBreakdown,
  SkuIntelligenceItem,
  SmartStockAlert,
  SmartStockAlertState,
  SmartStockDashboardSummary,
  SmartStockIntelligenceResult,
  StockAgingBucketKey,
  StockAuditItemRecord,
  StockMovementClass,
  StockTransferDraftRecord,
} from '../types/stockIntelligence';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface SmartStockEngineInput {
  products: Product[];
  sales: Sale[];
  saleReturns: SaleReturn[];
  purchases: Purchase[];
  stockMovements: StockMovement[];
  stockTransfers: StockTransfer[];
  suppliers: Supplier[];
  branches: Branch[];
  authorizedBranchIds?: string[];
  activeBranchId?: string;
  purchaseOrders?: PurchaseOrderRecord[];
  transferDrafts?: StockTransferDraftRecord[];
  alertStateByKey?: Record<string, SmartStockAlertState>;
  auditMismatchItems?: StockAuditItemRecord[];
  velocityWindowDays?: number;
  inactivityDays?: number;
  defaultLeadTimeDays?: number;
  defaultSafetyStockDays?: number;
  orderCycleDays?: number;
  dateFilterStart?: string;
  dateFilterEnd?: string;
  abcSortMetric?: AbcSortMetric;
  now?: Date;
}

const round2 = (n: number): number => Math.round((Number(n) || 0) * 100) / 100;

function parseValidDate(raw?: string | null): Date | null {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  const d = dateOnly
    ? new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]), 0, 0, 0, 0)
    : new Date(trimmed);
  return Number.isNaN(d.getTime()) ? null : d;
}

function addDaysIso(baseDate: Date, days: number): string {
  const target = new Date(baseDate.getTime() + days * DAY_MS);
  const y = target.getFullYear();
  const m = String(target.getMonth() + 1).padStart(2, '0');
  const d = String(target.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function diffDaysFloor(later: Date, earlier: Date): number {
  return Math.max(0, Math.floor((later.getTime() - earlier.getTime()) / DAY_MS));
}

function createEmptyBucketRecord(): Record<StockAgingBucketKey, number> {
  return {
    '0-30': 0,
    '31-60': 0,
    '61-90': 0,
    '91-120': 0,
    'above-120': 0,
    unknown: 0,
  };
}

function bucketForAgeDays(ageDays: number): StockAgingBucketKey {
  if (ageDays <= 30) return '0-30';
  if (ageDays <= 60) return '31-60';
  if (ageDays <= 90) return '61-90';
  if (ageDays <= 120) return '91-120';
  return 'above-120';
}

function applyMoqAndPackSize(
  rawQty: number,
  minOrderQty?: number,
  packSize?: number
): { finalQty: number; applied: boolean } {
  if (rawQty <= 0) return { finalQty: 0, applied: false };
  let qty = Math.ceil(rawQty);
  let applied = false;

  if (minOrderQty && minOrderQty > 0 && qty < minOrderQty) {
    qty = Math.ceil(minOrderQty);
    applied = true;
  }

  if (packSize && packSize > 1) {
    const rounded = Math.ceil(qty / packSize) * packSize;
    if (rounded !== qty) {
      qty = rounded;
      applied = true;
    }
  }

  return { finalQty: qty, applied };
}

function resolveAuthorizedSet(
  branches: Branch[],
  authorizedBranchIds?: string[]
): Set<string> | null {
  if (authorizedBranchIds && authorizedBranchIds.length > 0) {
    return new Set(authorizedBranchIds.filter(Boolean));
  }
  if (branches.length > 0) {
    return new Set(branches.map((b) => b.id).filter(Boolean));
  }
  return null;
}

function getEffectiveBranchIds(
  branches: Branch[],
  authorizedSet: Set<string> | null,
  activeBranchId?: string
): string[] {
  const cleanActive = (activeBranchId || '').trim();
  if (cleanActive && cleanActive !== 'all') {
    if (authorizedSet && !authorizedSet.has(cleanActive)) {
      return [];
    }
    return [cleanActive];
  }
  if (authorizedSet) {
    return Array.from(authorizedSet);
  }
  return branches.map((b) => b.id);
}

function skuMatchKey(product: Product, variantId?: string): string {
  const v = variantId && product.variants ? product.variants.find((x) => x.id === variantId) : undefined;
  const rawBarcode = (v?.barcode || product.barcode || '').trim().toLowerCase();
  const rawSku = (v?.sku || product.code || '').trim().toLowerCase();
  if (rawBarcode) return `bc:${rawBarcode}`;
  if (rawSku) return `sku:${rawSku}`;
  return `name:${product.name.trim().toLowerCase()}|${[v?.color, v?.size].filter(Boolean).join('|').toLowerCase()}`;
}

interface SalesAggEntry {
  grossUnits: number;
  returnedUnits: number;
  netUnits: number;
  revenue: number;
  cost: number;
  lastSoldDate: Date | null;
  priorWindowUnits: number;
}

interface ReceiptLayer {
  date: Date;
  qty: number;
  unitCost: number;
}

/**
 * Pure, deterministic Smart Stock Intelligence engine shared across Desktop,
 * Tablet, Mobile, and automated unit tests.
 */
export function computeSmartStockIntelligence(
  input: SmartStockEngineInput
): SmartStockIntelligenceResult {
  const now = input.now || new Date();
  const velocityWindowDays = Math.max(1, Math.min(365, Number(input.velocityWindowDays || 30)));
  const inactivityDays = Math.max(7, Math.min(365, Number(input.inactivityDays || 90)));
  const defaultLeadTimeDays = Math.max(1, Math.min(180, Number(input.defaultLeadTimeDays || 7)));
  const defaultSafetyStockDays = Math.max(0, Math.min(90, Number(input.defaultSafetyStockDays ?? 5)));
  const orderCycleDays = Math.max(1, Math.min(180, Number(input.orderCycleDays || 14)));
  const abcSortMetric: AbcSortMetric = input.abcSortMetric || 'stock_investment';

  const branchById = new Map(input.branches.map((b) => [b.id, b]));
  const supplierById = new Map(input.suppliers.map((s) => [s.id, s]));
  const authorizedSet = resolveAuthorizedSet(input.branches, input.authorizedBranchIds);
  const effectiveBranchIds = getEffectiveBranchIds(input.branches, authorizedSet, input.activeBranchId);
  const effectiveBranchSet = new Set(effectiveBranchIds);

  const mainBranchId = (input.branches.find((b) => b.isMain) || input.branches[0])?.id || '';

  const normalizeBranch = (branchId?: string | null): string => {
    const clean = (branchId || '').trim();
    if (clean) return clean;
    return mainBranchId;
  };

  const isInAuthorizedBranches = (branchId?: string | null): boolean => {
    const resolved = normalizeBranch(branchId);
    if (!authorizedSet) return true;
    return resolved ? authorizedSet.has(resolved) : true;
  };

  const isInEffectiveBranch = (branchId?: string | null): boolean => {
    const resolved = normalizeBranch(branchId);
    if (effectiveBranchSet.size === 0) return false;
    return resolved ? effectiveBranchSet.has(resolved) : effectiveBranchSet.has(mainBranchId);
  };

  // Optional dashboard date filter window
  const customStart = parseValidDate(input.dateFilterStart);
  const customEnd = parseValidDate(input.dateFilterEnd);
  if (customEnd) {
    customEnd.setHours(23, 59, 59, 999);
  }
  const windowCutoff = new Date(now.getTime() - velocityWindowDays * DAY_MS);
  const priorWindowCutoff = new Date(now.getTime() - velocityWindowDays * 2 * DAY_MS);
  const inactivityCutoff = new Date(now.getTime() - inactivityDays * DAY_MS);

  // Build map of saleId -> Sale for return matching (branch isolation & void/return dedupe)
  const saleById = new Map<string, Sale>();
  input.sales.forEach((s) => {
    saleById.set(s.id, s);
  });

  // Aggregate partial returns by `${saleId}::${productId}::${variantId || 'any'}` ONLY for non-voided, non-fully-returned sales
  const partialReturnQtyBySaleItem = new Map<string, number>();
  const partialReturnQtyBySaleProd = new Map<string, number>();

  input.saleReturns.forEach((ret) => {
    const parentSale = saleById.get(ret.saleId);
    if (!parentSale) return;
    // Skip voided or already fully returned sales to avoid double counting
    if (parentSale.status === 'voided' || parentSale.status === 'returned') return;
    const retBranch = ret.branchId || parentSale.branchId;
    if (!isInAuthorizedBranches(retBranch)) return;

    ret.items.forEach((ri) => {
      const qty = Math.max(0, Number(ri.quantity || 0));
      if (qty <= 0) return;
      if (ri.variantId) {
        const key = `${ret.saleId}::${ri.productId}::${ri.variantId}`;
        partialReturnQtyBySaleItem.set(key, (partialReturnQtyBySaleItem.get(key) || 0) + qty);
      } else {
        const key = `${ret.saleId}::${ri.productId}`;
        partialReturnQtyBySaleProd.set(key, (partialReturnQtyBySaleProd.get(key) || 0) + qty);
      }
    });
  });

  // Track sales aggregation strictly per `${productId}::${variantId || 'main'}::${branchId}`
  // AND product-level fallback lookup for lastSoldDate on ALL valid historical sales
  const salesAgg = new Map<string, SalesAggEntry>();
  const lastValidSaleBySkuBranch = new Map<string, Date>();

  const getOrCreateAgg = (key: string): SalesAggEntry => {
    let entry = salesAgg.get(key);
    if (!entry) {
      entry = {
        grossUnits: 0,
        returnedUnits: 0,
        netUnits: 0,
        revenue: 0,
        cost: 0,
        lastSoldDate: null,
        priorWindowUnits: 0,
      };
      salesAgg.set(key, entry);
    }
    return entry;
  };

  input.sales.forEach((sale) => {
    // CRITICAL: Never count voided or fully returned sales as demand!
    if (sale.status === 'voided' || sale.status === 'returned') return;

    const saleDate = parseValidDate(sale.date);
    if (!saleDate) return;

    const branchId = normalizeBranch(sale.branchId);
    if (!isInAuthorizedBranches(branchId)) return;

    // Copy remaining unallocated product-level partial returns for this sale
    const prodReturnPool = new Map<string, number>();

    sale.items.forEach((item) => {
      const grossQty = Math.max(0, Number(item.quantity || 0));
      if (grossQty <= 0) return;

      const variantKey = item.variantId || 'main';
      const skuKey = `${item.productId}::${variantKey}::${branchId}`;

      // Match exact variant partial return first, then product-level fallback without double counting
      let returnedQty = 0;
      if (item.variantId) {
        const exactKey = `${sale.id}::${item.productId}::${item.variantId}`;
        const exactRet = partialReturnQtyBySaleItem.get(exactKey) || 0;
        if (exactRet > 0) {
          returnedQty = Math.min(grossQty, exactRet);
          partialReturnQtyBySaleItem.set(exactKey, Math.max(0, exactRet - returnedQty));
        }
      }
      if (returnedQty < grossQty) {
        const pKey = `${sale.id}::${item.productId}`;
        if (!prodReturnPool.has(pKey)) {
          prodReturnPool.set(pKey, partialReturnQtyBySaleProd.get(pKey) || 0);
        }
        const availPool = prodReturnPool.get(pKey) || 0;
        if (availPool > 0) {
          const take = Math.min(grossQty - returnedQty, availPool);
          returnedQty += take;
          prodReturnPool.set(pKey, availPool - take);
        }
      }

      const netQty = Math.max(0, grossQty - returnedQty);
      if (netQty > 0) {
        const prevLast = lastValidSaleBySkuBranch.get(skuKey);
        if (!prevLast || saleDate > prevLast) {
          lastValidSaleBySkuBranch.set(skuKey, saleDate);
        }
      }

      // Check whether this sale belongs to the velocity/dashboard window
      const inCustomRange =
        (!customStart || saleDate >= customStart) && (!customEnd || saleDate <= customEnd);
      const inVelocityWindow =
        customStart || customEnd ? inCustomRange : saleDate >= windowCutoff && saleDate <= now;
      const inPriorWindow =
        !customStart &&
        !customEnd &&
        saleDate >= priorWindowCutoff &&
        saleDate < windowCutoff;

      if (!inVelocityWindow && !inPriorWindow) return;

      const entry = getOrCreateAgg(skuKey);
      const ratio = grossQty > 0 ? netQty / grossQty : 0;
      const unitRev = Number(item.total || item.unitPrice * grossQty) * ratio;
      const unitCostTotal = Number(item.purchasePrice || 0) * netQty;

      if (inVelocityWindow) {
        entry.grossUnits += grossQty;
        entry.returnedUnits += returnedQty;
        entry.netUnits += netQty;
        entry.revenue += unitRev;
        entry.cost += unitCostTotal;
        if (netQty > 0 && (!entry.lastSoldDate || saleDate > entry.lastSoldDate)) {
          entry.lastSoldDate = saleDate;
        }
      } else if (inPriorWindow) {
        entry.priorWindowUnits += netQty;
      }
    });
  });

  // Confirmed incoming Purchase Orders (approved/ordered/partially_received — NEVER unapproved draft!)
  const incomingPoByKey = new Map<string, number>();
  const overduePoAlerts: SmartStockAlert[] = [];

  (input.purchaseOrders || []).forEach((po) => {
    const branchId = normalizeBranch(po.branchId);
    if (!isInAuthorizedBranches(branchId)) return;
    if (po.status === 'draft' || po.status === 'received' || po.status === 'cancelled') return;

    po.items.forEach((it) => {
      const key = `${it.productId}::${it.variantId || 'main'}::${branchId}`;
      incomingPoByKey.set(key, (incomingPoByKey.get(key) || 0) + Math.max(0, Number(it.quantity || 0)));
    });

    if (po.expectedDeliveryDate && isInEffectiveBranch(branchId)) {
      const due = parseValidDate(po.expectedDeliveryDate);
      if (due && due.getTime() < now.getTime() - DAY_MS * 0.5) {
        const branchName = branchById.get(branchId)?.name || 'Branch';
        const dedupeKey = `overdue_delivery:${branchId}:${po.id}`;
        overduePoAlerts.push({
          id: dedupeKey,
          dedupeKey,
          type: 'overdue_delivery',
          severity: 'warning',
          status: input.alertStateByKey?.[dedupeKey] || 'open',
          branchId,
          branchName,
          title: `Overdue Supplier Delivery: ${po.poNumber}`,
          titleBn: `সরবরাহকারীর ডেলিভারি বিলম্বিত: ${po.poNumber}`,
          message: `PO from ${po.supplierName} was expected on ${po.expectedDeliveryDate}.`,
          messageBn: `${po.supplierName}-এর অর্ডারটি ${po.expectedDeliveryDate} তারিখে পৌঁছানোর কথা ছিল।`,
          createdAt: now.toISOString(),
        });
      }
    }
  });

  // Pending incoming branch stock transfers (status pending/in_transit on stockTransfers + pending_approval drafts)
  const pendingTransferInByKey = new Map<string, number>();
  input.stockTransfers.forEach((tf) => {
    if (tf.status !== 'pending' && tf.status !== 'in_transit') return;
    const destBranch = normalizeBranch(tf.toBranchId);
    if (!isInAuthorizedBranches(destBranch)) return;
    const key = `${tf.productId}::${tf.variantId || 'main'}::${destBranch}`;
    pendingTransferInByKey.set(key, (pendingTransferInByKey.get(key) || 0) + Math.max(0, Number(tf.quantity || 0)));
  });
  (input.transferDrafts || []).forEach((td) => {
    if (td.status !== 'pending_approval') return;
    const destBranch = normalizeBranch(td.toBranchId);
    if (!isInAuthorizedBranches(destBranch)) return;
    const key = `${td.productId}::${td.variantId || 'main'}::${destBranch}`;
    pendingTransferInByKey.set(key, (pendingTransferInByKey.get(key) || 0) + Math.max(0, Number(td.quantity || 0)));
  });

  // Build REAL receipt layers for Stock Aging strictly from purchase receipts & stock_movements
  // NEVER fabricate receipt dates from product.createdAt!
  const receiptLayersByKey = new Map<string, ReceiptLayer[]>();
  const addReceiptLayer = (key: string, date: Date, qty: number, unitCost: number) => {
    if (qty <= 0) return;
    const list = receiptLayersByKey.get(key) || [];
    list.push({ date, qty, unitCost });
    receiptLayersByKey.set(key, list);
  };

  input.purchases.forEach((purchase) => {
    const pDate = parseValidDate(purchase.receivedAt || purchase.date);
    if (!pDate) return;
    const branchId = normalizeBranch(purchase.branchId);
    if (!isInAuthorizedBranches(branchId)) return;
    purchase.items.forEach((item) => {
      const key = `${item.productId}::${item.variantId || 'main'}::${branchId}`;
      const unitCost = Number(item.landedCostPerUnit ?? item.purchasePrice ?? 0);
      addReceiptLayer(key, pDate, Math.max(0, Number(item.quantity || 0)), unitCost);
    });
  });

  const inboundMovementTypes = new Set(['purchase_in', 'purchase', 'transfer_in', 'opening']);
  input.stockMovements.forEach((mv) => {
    if (!inboundMovementTypes.has(mv.type)) return;
    const qty = Number(mv.quantity || 0);
    if (qty <= 0) return;
    const mvDate = parseValidDate(mv.receiptDate || mv.date);
    if (!mvDate) return;
    const branchId = normalizeBranch(mv.branchId);
    if (!isInAuthorizedBranches(branchId)) return;
    // Skip duplicate purchase_in entries already captured from purchases table when reference matches invoice
    if ((mv.type === 'purchase_in' || mv.type === 'purchase') && mv.reference) {
      const alreadyHasPurchase = input.purchases.some(
        (p) => p.invoiceNumber === mv.reference && normalizeBranch(p.branchId) === branchId
      );
      if (alreadyHasPurchase) return;
    }
    const key = `${mv.productId}::${mv.variantId || 'main'}::${branchId}`;
    addReceiptLayer(key, mvDate, qty, Number(mv.unitCost || 0));
  });

  const buildAgingBreakdown = (
    skuKey: string,
    productOnlyKey: string,
    onHandStock: number,
    fallbackUnitCost: number
  ): SkuAgingBreakdown => {
    const bucketUnits = createEmptyBucketRecord();
    const bucketCost = createEmptyBucketRecord();

    if (onHandStock <= 0) {
      return {
        bucketUnits,
        bucketCost,
        receiptAgeKnown: false,
      };
    }

    const rawLayers = receiptLayersByKey.get(skuKey) || receiptLayersByKey.get(productOnlyKey) || [];
    if (rawLayers.length === 0) {
      bucketUnits.unknown = onHandStock;
      bucketCost.unknown = round2(onHandStock * fallbackUnitCost);
      return {
        bucketUnits,
        bucketCost,
        receiptAgeKnown: false,
      };
    }

    // Match most-recent inbound receipts first (LIFO remaining layer assumption = FIFO sold)
    const sorted = [...rawLayers].sort((a, b) => b.date.getTime() - a.date.getTime());
    let remaining = onHandStock;
    let oldestDate: Date | undefined;

    for (const layer of sorted) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, layer.qty);
      const ageDays = diffDaysFloor(now, layer.date);
      const bucket = bucketForAgeDays(ageDays);
      const costRate = layer.unitCost > 0 ? layer.unitCost : fallbackUnitCost;
      bucketUnits[bucket] += take;
      bucketCost[bucket] = round2(bucketCost[bucket] + take * costRate);
      if (!oldestDate || layer.date < oldestDate) {
        oldestDate = layer.date;
      }
      remaining -= take;
    }

    // Any residual stock exceeding documented receipts is honestly flagged as unknown
    if (remaining > 0) {
      bucketUnits.unknown += remaining;
      bucketCost.unknown = round2(bucketCost.unknown + remaining * fallbackUnitCost);
    }

    return {
      bucketUnits,
      bucketCost,
      receiptAgeKnown: true,
      oldestKnownReceiptDate: oldestDate ? oldestDate.toISOString() : undefined,
    };
  };

  // Build ALL authorized branch SKU records first (needed for Branch Stock Intelligence!)
  const allAuthorizedItems: SkuIntelligenceItem[] = [];

  input.products.forEach((p) => {
    if (p.isActive === false) return;
    const branchId = normalizeBranch(p.branchId);
    if (!isInAuthorizedBranches(branchId)) return;

    const branchName = branchById.get(branchId)?.name || 'Main Branch';
    const createdDate = parseValidDate(p.createdAt);
    const productAgeDays = createdDate ? diffDaysFloor(now, createdDate) : null;
    const preferredSupplier = p.supplierId ? supplierById.get(p.supplierId) : undefined;
    const supplierName = preferredSupplier?.company || preferredSupplier?.name || p.supplierName || 'Unassigned';

    const buildSkuItem = (params: {
      variantId?: string;
      variantDetails?: string;
      sku: string;
      barcode: string;
      stock: number;
      minAlert: number;
      unitCost: number;
      unitSalePrice: number;
      leadDays: number;
      safetyDays: number;
      minOrderQty?: number;
      packSize?: number;
      isVariant: boolean;
    }) => {
      const key = `${p.id}::${params.variantId || 'main'}::${branchId}`;
      const productOnlyKey = `${p.id}::main::${branchId}`;
      const agg = salesAgg.get(key) || {
        grossUnits: 0,
        returnedUnits: 0,
        netUnits: 0,
        revenue: 0,
        cost: 0,
        lastSoldDate: null,
        priorWindowUnits: 0,
      };

      const historicalLastSold = lastValidSaleBySkuBranch.get(key) || agg.lastSoldDate;
      const daysSinceLastSale = historicalLastSold ? diffDaysFloor(now, historicalLastSold) : null;

      // Valid analysis days respects custom range or caps at velocity window (and uses >= 1)
      let validDays = velocityWindowDays;
      if (customStart && customEnd) {
        validDays = Math.max(1, diffDaysFloor(customEnd, customStart) + 1);
      } else if (productAgeDays !== null && productAgeDays >= 1 && productAgeDays < velocityWindowDays) {
        validDays = productAgeDays;
      }

      const baseAvgDailySales = agg.netUnits / Math.max(1, validDays);

      // Gentle seasonal adjustment ONLY when sufficient prior-window history exists
      let seasonalFactor = 1;
      if (
        !customStart &&
        !customEnd &&
        productAgeDays !== null &&
        productAgeDays >= velocityWindowDays * 2 &&
        agg.priorWindowUnits >= 5
      ) {
        const priorDaily = agg.priorWindowUnits / velocityWindowDays;
        if (priorDaily > 0) {
          const ratio = baseAvgDailySales / priorDaily;
          seasonalFactor = round2(Math.max(0.7, Math.min(1.5, 0.7 + 0.3 * ratio)));
        }
      }

      const avgDailySales = round2(baseAvgDailySales);
      const forecastDaily = baseAvgDailySales * seasonalFactor;
      const expectedDemandLeadTime = round2(forecastDaily * params.leadDays);

      const calculatedSafetyStock =
        avgDailySales > 0 ? Math.ceil(forecastDaily * params.safetyDays) : 0;
      const safetyStock = Math.max(
        params.minAlert > 0 ? params.minAlert : 0,
        calculatedSafetyStock
      );
      const reorderPoint = Math.ceil(expectedDemandLeadTime) + safetyStock;
      const targetStock =
        Math.ceil(forecastDaily * (params.leadDays + orderCycleDays)) + safetyStock;

      const incomingPoQty = incomingPoByKey.get(key) || 0;
      const pendingTransferInQty = pendingTransferInByKey.get(key) || 0;
      const confirmedIncoming = incomingPoQty + pendingTransferInQty;

      const rawSuggestedOrder = Math.max(0, targetStock - params.stock - confirmedIncoming);
      const { finalQty: suggestedOrderQty, applied: moqOrPackApplied } = applyMoqAndPackSize(
        rawSuggestedOrder,
        params.minOrderQty,
        params.packSize
      );

      const daysOfSupply =
        avgDailySales > 0 ? round2(Math.max(0, params.stock) / avgDailySales) : null;
      const expectedStockoutDate =
        params.stock > 0 && avgDailySales > 0
          ? addDaysIso(now, Math.max(0, Math.floor(params.stock / avgDailySales)))
          : null;

      // Status classification
      let status: ReorderStatus = 'healthy';
      if (params.stock <= 0) {
        status = 'out_of_stock';
      } else if (
        params.stock <= safetyStock ||
        (daysOfSupply !== null && daysOfSupply <= Math.max(2, Math.ceil(params.leadDays * 0.5)))
      ) {
        status = 'critical';
      } else if (params.stock <= reorderPoint) {
        status = 'low';
      } else if (
        params.stock > Math.max(20, targetStock * 1.8) ||
        (daysOfSupply !== null && daysOfSupply > 120 && params.stock > 10)
      ) {
        status = 'overstocked';
      }

      const urgencyScore =
        status === 'out_of_stock'
          ? 1000 + avgDailySales * 10
          : status === 'critical'
          ? 700 + (reorderPoint - params.stock) + avgDailySales * 5
          : status === 'low'
          ? 400 + (reorderPoint - params.stock)
          : status === 'overstocked'
          ? 100
          : 200;

      // Movement classification — NEVER label a newly created product as dead stock!
      const isNewProduct =
        productAgeDays === null
          ? agg.netUnits === 0 && !historicalLastSold
          : productAgeDays < inactivityDays && !historicalLastSold;

      let movementClass: StockMovementClass = 'slow';
      if (isNewProduct && (productAgeDays === null || productAgeDays < inactivityDays)) {
        movementClass = 'new_insufficient_history';
      } else if (
        !historicalLastSold ||
        historicalLastSold < inactivityCutoff ||
        (daysSinceLastSale !== null && daysSinceLastSale >= inactivityDays)
      ) {
        // Product must be at least inactivityDays old to be dead stock
        if (productAgeDays !== null && productAgeDays < inactivityDays) {
          movementClass = 'new_insufficient_history';
        } else {
          movementClass = 'dead';
        }
      } else {
        // Temporarily mark fast/slow; refined below using catalog velocity threshold
        movementClass = avgDailySales > 0 ? 'slow' : 'dead';
      }

      const stockInvestmentValue = round2(Math.max(0, params.stock) * params.unitCost);
      const retailStockValue = round2(Math.max(0, params.stock) * params.unitSalePrice);
      const potentialGrossProfit = round2(retailStockValue - stockInvestmentValue);
      const salesGrossProfit = round2(agg.revenue - agg.cost);
      const inventoryTurnover =
        params.stock > 0 && validDays > 0
          ? round2(((agg.netUnits / validDays) * 365) / params.stock)
          : null;

      const aging = buildAgingBreakdown(key, productOnlyKey, params.stock, params.unitCost);

      allAuthorizedItems.push({
        key,
        productId: p.id,
        productName: p.name,
        productImage: p.primaryImageUrl || p.image || p.images?.[0],
        category: p.category || 'General',
        variantId: params.variantId,
        variantDetails: params.variantDetails,
        sku: params.sku,
        barcode: params.barcode,
        unit: p.unit || 'pcs',
        branchId,
        branchName,
        isVariant: params.isVariant,
        productCreatedAt: p.createdAt,
        currentStock: params.stock,
        minStockAlert: params.minAlert,
        unitCost: params.unitCost,
        unitSalePrice: params.unitSalePrice,
        stockInvestmentValue,
        retailStockValue,
        potentialGrossProfit,
        validAnalysisDays: validDays,
        netUnitsSold: agg.netUnits,
        grossUnitsSold: agg.grossUnits,
        returnedUnits: agg.returnedUnits,
        salesRevenue: round2(agg.revenue),
        salesGrossProfit,
        averageDailySales: avgDailySales,
        seasonalFactor,
        expectedDemandDuringLeadTime: expectedDemandLeadTime,
        daysOfSupply,
        expectedStockoutDate,
        leadTimeDays: params.leadDays,
        safetyStockDays: params.safetyDays,
        safetyStock,
        reorderPoint,
        targetStock,
        confirmedIncomingPoQty: incomingPoQty,
        pendingTransferInQty,
        rawSuggestedOrderQty: rawSuggestedOrder,
        suggestedOrderQty,
        minOrderQty: params.minOrderQty,
        packSize: params.packSize,
        moqOrPackApplied,
        estimatedPurchaseCost: round2(suggestedOrderQty * params.unitCost),
        preferredSupplierId: p.supplierId || preferredSupplier?.id,
        preferredSupplierName: supplierName,
        status,
        urgencyScore: round2(urgencyScore),
        lastSoldDate: historicalLastSold ? historicalLastSold.toISOString() : null,
        daysSinceLastSale,
        movementClass,
        movementSuggestedAction: 'maintain',
        aging,
        inventoryTurnover,
        abcClass: 'C',
        abcMetricSharePct: 0,
        abcCumulativePct: 0,
        abcExplanation: '',
        abcExplanationBn: '',
      });
    };

    if (p.hasVariants && p.variants && p.variants.length > 0) {
      p.variants.forEach((v) => {
        if (v.status === 'inactive') return;
        const unitCost =
          v.purchasePrice != null ? Number(v.purchasePrice) : Number(p.landedCostPerUnit ?? p.purchasePrice ?? 0);
        const unitSalePrice =
          v.salePrice != null
            ? Number(v.salePrice)
            : Number(p.salePrice ?? 0) + Number(v.additionalPrice ?? 0);
        buildSkuItem({
          variantId: v.id,
          variantDetails: [v.color, v.size].filter(Boolean).join(' / ') || undefined,
          sku: v.sku || `${p.code}-${v.id}`,
          barcode: v.barcode || p.barcode || '',
          stock: Number(v.stock || 0),
          minAlert: v.minStockAlert != null ? Number(v.minStockAlert) : Number(p.minStockAlert ?? 5),
          unitCost,
          unitSalePrice,
          leadDays: v.leadTimeDays ?? p.leadTimeDays ?? defaultLeadTimeDays,
          safetyDays: v.safetyStockDays ?? p.safetyStockDays ?? defaultSafetyStockDays,
          minOrderQty: v.minOrderQty ?? p.minOrderQty,
          packSize: v.packSize ?? p.packSize,
          isVariant: true,
        });
      });
    } else {
      const unitCost = Number(p.landedCostPerUnit ?? p.purchasePrice ?? 0);
      buildSkuItem({
        variantDetails: [p.color, p.size].filter(Boolean).join(' / ') || undefined,
        sku: p.code || p.id,
        barcode: p.barcode || '',
        stock: Number(p.currentStock || 0),
        minAlert: Number(p.minStockAlert ?? 5),
        unitCost,
        unitSalePrice: Number(p.salePrice || 0),
        leadDays: p.leadTimeDays ?? defaultLeadTimeDays,
        safetyDays: p.safetyStockDays ?? defaultSafetyStockDays,
        minOrderQty: p.minOrderQty,
        packSize: p.packSize,
        isVariant: false,
      });
    }
  });

  // Refine Fast / Slow classification relative to active moving items in the selected scope
  const items = allAuthorizedItems.filter((it) => isInEffectiveBranch(it.branchId));

  const movingVelocities = items
    .filter((it) => it.averageDailySales > 0 && it.movementClass !== 'dead' && it.movementClass !== 'new_insufficient_history')
    .map((it) => it.averageDailySales)
    .sort((a, b) => a - b);

  const medianVelocity =
    movingVelocities.length > 0
      ? movingVelocities[Math.floor(movingVelocities.length / 2)]
      : 0;
  const fastThreshold = movingVelocities.length > 0 ? Math.max(0.5, medianVelocity * 1.15) : 0.5;

  items.forEach((it) => {
    if (it.movementClass === 'slow') {
      if (it.averageDailySales >= fastThreshold && it.netUnitsSold >= 2) {
        it.movementClass = 'fast';
      } else {
        it.movementClass = 'slow';
      }
    }

    if (it.status === 'out_of_stock' || it.status === 'critical') {
      it.movementSuggestedAction = 'reorder_now';
    } else if (it.movementClass === 'dead') {
      it.movementSuggestedAction = 'markdown_or_liquidate';
    } else if (it.movementClass === 'new_insufficient_history') {
      it.movementSuggestedAction = 'monitor_new';
    } else if (it.status === 'overstocked') {
      it.movementSuggestedAction = 'transfer_out';
    } else if (it.movementClass === 'slow') {
      it.movementSuggestedAction = 'promote_or_bundle';
    } else if (it.status === 'low') {
      it.movementSuggestedAction = 'reorder_now';
    } else {
      it.movementSuggestedAction = 'maintain';
    }
  });

  // ABC Analysis (Pareto cumulative share on chosen metric)
  const metricValue = (it: SkuIntelligenceItem): number => {
    switch (abcSortMetric) {
      case 'sales_contribution':
        return Math.max(0, it.salesRevenue);
      case 'gross_profit':
        return Math.max(0, it.salesGrossProfit);
      case 'turnover':
        return Math.max(0, it.inventoryTurnover ?? 0);
      case 'stock_investment':
      default:
        return Math.max(0, it.stockInvestmentValue);
    }
  };

  const metricLabelEn: Record<AbcSortMetric, string> = {
    stock_investment: 'stock investment value',
    sales_contribution: 'sales revenue contribution',
    gross_profit: 'gross profit contribution',
    turnover: 'inventory turnover rate',
  };
  const metricLabelBn: Record<AbcSortMetric, string> = {
    stock_investment: 'স্টক বিনিয়োগ মূল্য',
    sales_contribution: 'বিক্রয় অবদান',
    gross_profit: 'গ্রস প্রফিট অবদান',
    turnover: 'ইনভেন্টরি টার্নওভার হার',
  };

  const totalMetric = items.reduce((sum, it) => sum + metricValue(it), 0);
  const abcRanked = [...items].sort((a, b) => metricValue(b) - metricValue(a));
  let cumulative = 0;

  abcRanked.forEach((it) => {
    const val = metricValue(it);
    const share = totalMetric > 0 ? (val / totalMetric) * 100 : 0;
    const prevCum = cumulative;
    cumulative += share;

    let cls: AbcClass = 'C';
    if (totalMetric <= 0 || val <= 0) {
      cls = 'C';
    } else if (prevCum < 80) {
      cls = 'A';
    } else if (prevCum < 95) {
      cls = 'B';
    } else {
      cls = 'C';
    }

    it.abcClass = cls;
    it.abcMetricSharePct = round2(share);
    it.abcCumulativePct = round2(Math.min(100, cumulative));
    if (cls === 'A') {
      it.abcExplanation = `High-priority item in the top 80% of ${metricLabelEn[abcSortMetric]} (${it.abcMetricSharePct}% share).`;
      it.abcExplanationBn = `${metricLabelBn[abcSortMetric]}-এর শীর্ষ ৮০%-এ থাকা উচ্চ গুরুত্বের পণ্য (${it.abcMetricSharePct}% অংশ)।`;
    } else if (cls === 'B') {
      it.abcExplanation = `Moderate-priority item within 80–95% of ${metricLabelEn[abcSortMetric]} (${it.abcMetricSharePct}% share).`;
      it.abcExplanationBn = `${metricLabelBn[abcSortMetric]}-এর ৮০–৯৫%-এ থাকা মাঝারি গুরুত্বের পণ্য (${it.abcMetricSharePct}% অংশ)।`;
    } else {
      it.abcExplanation = `Lower-impact item in the remaining 5% (or zero activity) of ${metricLabelEn[abcSortMetric]}.`;
      it.abcExplanationBn = `${metricLabelBn[abcSortMetric]}-এর শেষ ৫%-এ (অথবা কম কার্যক্রমে) থাকা কম প্রভাবের পণ্য।`;
    }
  });

  // Dashboard summary
  const agingUnitsByBucket = createEmptyBucketRecord();
  const agingCostByBucket = createEmptyBucketRecord();

  const summary: SmartStockDashboardSummary = {
    totalSkuCount: items.length,
    totalStockUnits: 0,
    totalStockInvestment: 0,
    currentRetailStockValue: 0,
    potentialGrossProfit: 0,
    outOfStockCount: 0,
    criticalStockCount: 0,
    lowStockCount: 0,
    healthyStockCount: 0,
    overstockedCount: 0,
    fastMovingCount: 0,
    slowMovingCount: 0,
    deadStockCount: 0,
    newInsufficientHistoryCount: 0,
    slowMovingCapital: 0,
    deadStockCapital: 0,
    unknownAgingUnits: 0,
    unknownAgingInvestment: 0,
    agingUnitsByBucket,
    agingCostByBucket,
    totalEstimatedReorderCost: 0,
  };

  const categorySet = new Set<string>();
  const supplierMap = new Map<string, string>();

  items.forEach((it) => {
    summary.totalStockUnits += it.currentStock;
    summary.totalStockInvestment += it.stockInvestmentValue;
    summary.currentRetailStockValue += it.retailStockValue;
    summary.potentialGrossProfit += it.potentialGrossProfit;
    summary.totalEstimatedReorderCost += it.estimatedPurchaseCost;

    if (it.status === 'out_of_stock') summary.outOfStockCount++;
    else if (it.status === 'critical') summary.criticalStockCount++;
    else if (it.status === 'low') summary.lowStockCount++;
    else if (it.status === 'overstocked') summary.overstockedCount++;
    else summary.healthyStockCount++;

    if (it.movementClass === 'fast') summary.fastMovingCount++;
    else if (it.movementClass === 'slow') {
      summary.slowMovingCount++;
      summary.slowMovingCapital += it.stockInvestmentValue;
    } else if (it.movementClass === 'dead') {
      summary.deadStockCount++;
      summary.deadStockCapital += it.stockInvestmentValue;
    } else {
      summary.newInsufficientHistoryCount++;
    }

    (Object.keys(agingUnitsByBucket) as StockAgingBucketKey[]).forEach((bKey) => {
      agingUnitsByBucket[bKey] += it.aging.bucketUnits[bKey];
      agingCostByBucket[bKey] += it.aging.bucketCost[bKey];
    });
    summary.unknownAgingUnits += it.aging.bucketUnits.unknown;
    summary.unknownAgingInvestment += it.aging.bucketCost.unknown;

    if (it.category) categorySet.add(it.category);
    if (it.preferredSupplierId) {
      supplierMap.set(it.preferredSupplierId, it.preferredSupplierName);
    }
  });

  summary.totalStockInvestment = round2(summary.totalStockInvestment);
  summary.currentRetailStockValue = round2(summary.currentRetailStockValue);
  summary.potentialGrossProfit = round2(summary.potentialGrossProfit);
  summary.slowMovingCapital = round2(summary.slowMovingCapital);
  summary.deadStockCapital = round2(summary.deadStockCapital);
  summary.unknownAgingInvestment = round2(summary.unknownAgingInvestment);
  summary.totalEstimatedReorderCost = round2(summary.totalEstimatedReorderCost);
  (Object.keys(agingCostByBucket) as StockAgingBucketKey[]).forEach((bKey) => {
    agingCostByBucket[bKey] = round2(agingCostByBucket[bKey]);
  });

  // Branch Stock Intelligence (cross-branch comparison strictly among authorized branches)
  const prodById = new Map(input.products.map((p) => [p.id, p]));
  const comparisonMap = new Map<string, BranchStockComparisonRow>();

  allAuthorizedItems.forEach((it) => {
    const prod = prodById.get(it.productId);
    if (!prod) return;
    const matchKey = skuMatchKey(prod, it.variantId);
    let row = comparisonMap.get(matchKey);
    if (!row) {
      row = {
        matchKey,
        productName: it.productName,
        sku: it.sku,
        barcode: it.barcode,
        category: it.category,
        variantDetails: it.variantDetails,
        unitCost: it.unitCost,
        totalStockAllBranches: 0,
        branches: [],
      };
      comparisonMap.set(matchKey, row);
    }
    row.totalStockAllBranches += it.currentStock;
    row.branches.push({
      branchId: it.branchId,
      branchName: it.branchName,
      productId: it.productId,
      variantId: it.variantId,
      currentStock: it.currentStock,
      reorderPoint: it.reorderPoint,
      safetyStock: it.safetyStock,
      status: it.status,
    });
  });

  const branchComparisons = Array.from(comparisonMap.values()).filter(
    (row) => row.branches.length > 1
  );

  const transferRecommendations: BranchTransferRecommendation[] = [];
  branchComparisons.forEach((row) => {
    const needy = row.branches.filter(
      (b) => b.status === 'out_of_stock' || b.status === 'critical' || b.status === 'low'
    );
    const surplusSources = row.branches
      .map((b) => ({
        ...b,
        surplus: Math.max(0, b.currentStock - Math.max(b.reorderPoint, b.safetyStock + 1)),
      }))
      .filter((b) => b.surplus > 0 && (b.status === 'overstocked' || b.status === 'healthy'))
      .sort((a, b) => b.surplus - a.surplus);

    if (needy.length === 0 || surplusSources.length === 0) return;

    needy.forEach((dest) => {
      const needed = Math.max(1, dest.reorderPoint - dest.currentStock);
      let remainingNeed = needed;
      for (const src of surplusSources) {
        if (src.branchId === dest.branchId || src.surplus <= 0 || remainingNeed <= 0) continue;
        const qty = Math.min(remainingNeed, src.surplus);
        if (qty <= 0) continue;
        const id = `tf-rec:${row.matchKey}:${src.branchId}:${dest.branchId}`;
        transferRecommendations.push({
          id,
          matchKey: row.matchKey,
          productId: src.productId,
          productName: row.productName,
          variantId: src.variantId,
          variantDetails: row.variantDetails,
          sku: row.sku,
          fromBranchId: src.branchId,
          fromBranchName: src.branchName,
          toBranchId: dest.branchId,
          toBranchName: dest.branchName,
          sourceStock: src.currentStock,
          sourceSurplus: src.surplus,
          destStock: dest.currentStock,
          destNeeded: needed,
          recommendedTransferQty: qty,
          unitCost: row.unitCost,
          estimatedValueSaved: round2(qty * row.unitCost),
          reason: `Transfer ${qty} units from ${src.branchName} (${src.currentStock} in stock) to ${dest.branchName} (${dest.currentStock} in stock) before purchasing externally.`,
          reasonBn: `বাইরে থেকে ক্রয়ের আগে ${src.branchName} (স্টক ${src.currentStock}) থেকে ${dest.branchName} (স্টক ${dest.currentStock})-এ ${qty} ইউনিট স্থানান্তর করুন।`,
        });
        src.surplus -= qty;
        remainingNeed -= qty;
      }
    });
  });

  // Deduplicated Smart Alerts
  const alertMap = new Map<string, SmartStockAlert>();
  const pushAlert = (alert: SmartStockAlert) => {
    if (!alertMap.has(alert.dedupeKey)) {
      alertMap.set(alert.dedupeKey, {
        ...alert,
        status: input.alertStateByKey?.[alert.dedupeKey] || alert.status,
      });
    }
  };

  items.forEach((it) => {
    const label = it.variantDetails ? `${it.productName} (${it.variantDetails})` : it.productName;
    if (it.status === 'out_of_stock') {
      pushAlert({
        id: `out_of_stock:${it.branchId}:${it.productId}:${it.variantId || 'main'}`,
        dedupeKey: `out_of_stock:${it.branchId}:${it.productId}:${it.variantId || 'main'}`,
        type: 'out_of_stock',
        severity: 'critical',
        status: 'open',
        branchId: it.branchId,
        branchName: it.branchName,
        productId: it.productId,
        variantId: it.variantId,
        sku: it.sku,
        productName: label,
        title: `Out of Stock: ${label}`,
        titleBn: `স্টক শেষ: ${label}`,
        message: `${it.branchName} has 0 units available. Suggested order: ${it.suggestedOrderQty} ${it.unit}.`,
        messageBn: `${it.branchName}-এ কোনো স্টক নেই। প্রস্তাবিত অর্ডার: ${it.suggestedOrderQty} ${it.unit}।`,
        createdAt: now.toISOString(),
      });
    } else if (
      it.daysOfSupply !== null &&
      it.daysOfSupply <= Math.max(3, Math.ceil(it.leadTimeDays * 0.5))
    ) {
      pushAlert({
        id: `imminent_stockout:${it.branchId}:${it.productId}:${it.variantId || 'main'}`,
        dedupeKey: `imminent_stockout:${it.branchId}:${it.productId}:${it.variantId || 'main'}`,
        type: 'imminent_stockout',
        severity: 'critical',
        status: 'open',
        branchId: it.branchId,
        branchName: it.branchName,
        productId: it.productId,
        variantId: it.variantId,
        sku: it.sku,
        productName: label,
        title: `Imminent Stockout: ${label}`,
        titleBn: `দ্রুত স্টক শেষ হওয়ার ঝুঁকি: ${label}`,
        message: `Estimated ${it.daysOfSupply} day(s) of stock left${it.expectedStockoutDate ? ` (stockout ~${it.expectedStockoutDate})` : ''}.`,
        messageBn: `আনুমানিক ${it.daysOfSupply} দিনের স্টক অবশিষ্ট আছে${it.expectedStockoutDate ? ` (~${it.expectedStockoutDate})` : ''}।`,
        createdAt: now.toISOString(),
      });
    } else if (it.status === 'low' || it.status === 'critical') {
      pushAlert({
        id: `below_reorder_point:${it.branchId}:${it.productId}:${it.variantId || 'main'}`,
        dedupeKey: `below_reorder_point:${it.branchId}:${it.productId}:${it.variantId || 'main'}`,
        type: 'below_reorder_point',
        severity: 'warning',
        status: 'open',
        branchId: it.branchId,
        branchName: it.branchName,
        productId: it.productId,
        variantId: it.variantId,
        sku: it.sku,
        productName: label,
        title: `Below Reorder Point: ${label}`,
        titleBn: `রিঅর্ডার সীমার নিচে: ${label}`,
        message: `${it.currentStock} ${it.unit} left (ROP: ${it.reorderPoint}). Suggested order: ${it.suggestedOrderQty}.`,
        messageBn: `${it.currentStock} ${it.unit} বাকি আছে (রিঅর্ডার পয়েন্ট: ${it.reorderPoint})। প্রস্তাবিত অর্ডার: ${it.suggestedOrderQty}।`,
        createdAt: now.toISOString(),
      });
    }

    if (it.status === 'overstocked') {
      pushAlert({
        id: `overstocked:${it.branchId}:${it.productId}:${it.variantId || 'main'}`,
        dedupeKey: `overstocked:${it.branchId}:${it.productId}:${it.variantId || 'main'}`,
        type: 'overstocked',
        severity: 'info',
        status: 'open',
        branchId: it.branchId,
        branchName: it.branchName,
        productId: it.productId,
        variantId: it.variantId,
        sku: it.sku,
        productName: label,
        title: `Excess Inventory: ${label}`,
        titleBn: `অতিরিক্ত মজুদ: ${label}`,
        message: `${it.currentStock} ${it.unit} on hand (${it.branchName}), well above target stock (${it.targetStock}).`,
        messageBn: `${it.branchName}-এ ${it.currentStock} ${it.unit} আছে, যা লক্ষ্যমাত্রার (${it.targetStock}) চেয়ে বেশি।`,
        createdAt: now.toISOString(),
      });
    }

    if (it.movementClass === 'dead' && it.currentStock > 0) {
      pushAlert({
        id: `dead_stock:${it.branchId}:${it.productId}:${it.variantId || 'main'}`,
        dedupeKey: `dead_stock:${it.branchId}:${it.productId}:${it.variantId || 'main'}`,
        type: 'dead_stock',
        severity: 'warning',
        status: 'open',
        branchId: it.branchId,
        branchName: it.branchName,
        productId: it.productId,
        variantId: it.variantId,
        sku: it.sku,
        productName: label,
        title: `Inactive / Dead Stock: ${label}`,
        titleBn: `নিষ্ক্রিয় / ডেড স্টক: ${label}`,
        message: `No valid sales in the last ${inactivityDays} days (${it.currentStock} ${it.unit} tying up capital).`,
        messageBn: `গত ${inactivityDays} দিনে কোনো বিক্রয় নেই (${it.currentStock} ${it.unit} মজুদে মূলধন আটকে আছে)।`,
        createdAt: now.toISOString(),
      });
    }
  });

  overduePoAlerts.forEach(pushAlert);

  transferRecommendations.forEach((rec) => {
    const dedupeKey = `branch_imbalance:${rec.matchKey}:${rec.fromBranchId}:${rec.toBranchId}`;
    pushAlert({
      id: dedupeKey,
      dedupeKey,
      type: 'branch_imbalance',
      severity: 'info',
      status: 'open',
      branchId: rec.toBranchId,
      branchName: rec.toBranchName,
      productId: rec.productId,
      variantId: rec.variantId,
      sku: rec.sku,
      productName: rec.variantDetails ? `${rec.productName} (${rec.variantDetails})` : rec.productName,
      title: `Branch Stock Imbalance: ${rec.productName}`,
      titleBn: `শাখা স্টক ভারসাম্যহীনতা: ${rec.productName}`,
      message: rec.reason,
      messageBn: rec.reasonBn,
      createdAt: now.toISOString(),
    });
  });

  (input.auditMismatchItems || []).forEach((item) => {
    if (item.varianceQty === 0 || item.status === 'approved' || item.status === 'rejected') return;
    const dedupeKey = `audit_mismatch:${input.activeBranchId || 'all'}:${item.productId}:${item.variantId || 'main'}`;
    pushAlert({
      id: dedupeKey,
      dedupeKey,
      type: 'audit_mismatch',
      severity: 'warning',
      status: 'open',
      branchId: input.activeBranchId || mainBranchId,
      branchName: branchById.get(input.activeBranchId || mainBranchId)?.name || 'Branch',
      productId: item.productId,
      variantId: item.variantId,
      sku: item.sku,
      productName: item.variantDetails ? `${item.productName} (${item.variantDetails})` : item.productName,
      title: `Count Mismatch: ${item.productName}`,
      titleBn: `স্টক গণনায় অমিল: ${item.productName}`,
      message: `Expected ${item.expectedQty}, counted ${item.countedQty} (variance ${item.varianceQty > 0 ? '+' : ''}${item.varianceQty}).`,
      messageBn: `প্রত্যাশিত ${item.expectedQty}, গণনাকৃত ${item.countedQty} (পার্থক্য ${item.varianceQty > 0 ? '+' : ''}${item.varianceQty})।`,
      createdAt: item.scannedAt,
    });
  });

  const severityOrder = { critical: 0, warning: 1, info: 2 };
  const alerts = Array.from(alertMap.values()).sort(
    (a, b) => severityOrder[a.severity] - severityOrder[b.severity]
  );

  return {
    items,
    summary,
    branchComparisons,
    transferRecommendations,
    alerts,
    availableCategories: Array.from(categorySet).sort((a, b) => a.localeCompare(b)),
    availableSuppliers: Array.from(supplierMap.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    effectiveBranchIds,
  };
}
