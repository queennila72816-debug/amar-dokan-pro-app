export type StockIntelligenceTab =
  | 'overview'
  | 'reorder'
  | 'movement_aging'
  | 'abc'
  | 'branches'
  | 'alerts'
  | 'audit';

export type ReorderStatus = 'out_of_stock' | 'critical' | 'low' | 'healthy' | 'overstocked';

export type StockMovementClass = 'fast' | 'slow' | 'dead' | 'new_insufficient_history';

export type StockAgingBucketKey =
  | '0-30'
  | '31-60'
  | '61-90'
  | '91-120'
  | 'above-120'
  | 'unknown';

export type AbcClass = 'A' | 'B' | 'C';

export type AbcSortMetric =
  | 'stock_investment'
  | 'sales_contribution'
  | 'gross_profit'
  | 'turnover';

export type PurchaseOrderStatus =
  | 'draft'
  | 'approved'
  | 'ordered'
  | 'partially_received'
  | 'received'
  | 'cancelled';

export type StockTransferDraftStatus =
  | 'draft'
  | 'pending_approval'
  | 'completed'
  | 'cancelled';

export type SmartStockAlertType =
  | 'out_of_stock'
  | 'imminent_stockout'
  | 'below_reorder_point'
  | 'overstocked'
  | 'dead_stock'
  | 'overdue_delivery'
  | 'branch_imbalance'
  | 'audit_mismatch';

export type SmartStockAlertSeverity = 'critical' | 'warning' | 'info';

export type SmartStockAlertState = 'open' | 'read' | 'resolved';

export interface SkuAgingBreakdown {
  bucketUnits: Record<StockAgingBucketKey, number>;
  bucketCost: Record<StockAgingBucketKey, number>;
  receiptAgeKnown: boolean;
  oldestKnownReceiptDate?: string;
}

export interface SkuIntelligenceItem {
  key: string; // `${productId}::${variantId || 'main'}::${branchId || 'unassigned'}`
  productId: string;
  productName: string;
  productImage?: string;
  category: string;
  variantId?: string;
  variantDetails?: string;
  sku: string;
  barcode: string;
  unit: string;
  branchId: string;
  branchName: string;
  isVariant: boolean;
  productCreatedAt?: string;

  // Stock & Valuation
  currentStock: number;
  minStockAlert: number;
  unitCost: number;
  unitSalePrice: number;
  stockInvestmentValue: number;
  retailStockValue: number;
  potentialGrossProfit: number;

  // Demand & Forecasting
  validAnalysisDays: number;
  netUnitsSold: number;
  grossUnitsSold: number;
  returnedUnits: number;
  salesRevenue: number;
  salesGrossProfit: number;
  averageDailySales: number;
  seasonalFactor: number;
  expectedDemandDuringLeadTime: number;
  daysOfSupply: number | null;
  expectedStockoutDate: string | null;

  // Reorder & Procurement
  leadTimeDays: number;
  safetyStockDays: number;
  safetyStock: number;
  reorderPoint: number;
  targetStock: number;
  confirmedIncomingPoQty: number;
  pendingTransferInQty: number;
  rawSuggestedOrderQty: number;
  suggestedOrderQty: number;
  minOrderQty?: number;
  packSize?: number;
  moqOrPackApplied: boolean;
  estimatedPurchaseCost: number;
  preferredSupplierId?: string;
  preferredSupplierName: string;
  status: ReorderStatus;
  urgencyScore: number;

  // Velocity & Inactivity
  lastSoldDate: string | null;
  daysSinceLastSale: number | null;
  movementClass: StockMovementClass;
  movementSuggestedAction: 'reorder_now' | 'promote_or_bundle' | 'markdown_or_liquidate' | 'transfer_out' | 'monitor_new' | 'maintain';

  // Aging
  aging: SkuAgingBreakdown;

  // ABC & Turnover
  inventoryTurnover: number | null;
  abcClass: AbcClass;
  abcMetricSharePct: number;
  abcCumulativePct: number;
  abcExplanation: string;
  abcExplanationBn: string;
}

export interface SmartStockDashboardSummary {
  totalSkuCount: number;
  totalStockUnits: number;
  totalStockInvestment: number;
  currentRetailStockValue: number;
  potentialGrossProfit: number;
  outOfStockCount: number;
  criticalStockCount: number;
  lowStockCount: number;
  healthyStockCount: number;
  overstockedCount: number;
  fastMovingCount: number;
  slowMovingCount: number;
  deadStockCount: number;
  newInsufficientHistoryCount: number;
  slowMovingCapital: number;
  deadStockCapital: number;
  unknownAgingUnits: number;
  unknownAgingInvestment: number;
  agingUnitsByBucket: Record<StockAgingBucketKey, number>;
  agingCostByBucket: Record<StockAgingBucketKey, number>;
  totalEstimatedReorderCost: number;
}

export interface BranchStockComparisonRow {
  matchKey: string;
  productName: string;
  sku: string;
  barcode: string;
  category: string;
  variantDetails?: string;
  unitCost: number;
  totalStockAllBranches: number;
  branches: {
    branchId: string;
    branchName: string;
    productId: string;
    variantId?: string;
    currentStock: number;
    reorderPoint: number;
    safetyStock: number;
    status: ReorderStatus;
  }[];
}

export interface BranchTransferRecommendation {
  id: string;
  matchKey: string;
  productId: string;
  productName: string;
  variantId?: string;
  variantDetails?: string;
  sku: string;
  fromBranchId: string;
  fromBranchName: string;
  toBranchId: string;
  toBranchName: string;
  sourceStock: number;
  sourceSurplus: number;
  destStock: number;
  destNeeded: number;
  recommendedTransferQty: number;
  unitCost: number;
  estimatedValueSaved: number;
  reason: string;
  reasonBn: string;
}

export interface SmartStockAlert {
  id: string;
  dedupeKey: string;
  type: SmartStockAlertType;
  severity: SmartStockAlertSeverity;
  status: SmartStockAlertState;
  branchId: string;
  branchName: string;
  productId?: string;
  variantId?: string;
  sku?: string;
  productName?: string;
  title: string;
  titleBn: string;
  message: string;
  messageBn: string;
  createdAt: string;
  updatedAt?: string;
}

export interface PurchaseOrderDraftItem {
  productId: string;
  productName: string;
  variantId?: string;
  variantDetails?: string;
  sku: string;
  quantity: number;
  unitPrice: number;
  total: number;
  minOrderQty?: number;
  packSize?: number;
}

export interface PurchaseOrderRecord {
  id: string;
  poNumber: string;
  businessId: string;
  branchId: string;
  branchName?: string;
  supplierId: string;
  supplierName: string;
  status: PurchaseOrderStatus;
  expectedDeliveryDate?: string;
  notes?: string;
  items: PurchaseOrderDraftItem[];
  totalAmount: number;
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
  receivedPurchaseId?: string;
  storageMode?: 'supabase' | 'local_pending_migration';
}

export interface StockTransferDraftRecord {
  id: string;
  transferRef: string;
  businessId: string;
  productId: string;
  productName: string;
  variantId?: string;
  variantDetails?: string;
  sku?: string;
  quantity: number;
  fromBranchId: string;
  fromBranchName: string;
  toBranchId: string;
  toBranchName: string;
  status: StockTransferDraftStatus;
  note?: string;
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
  storageMode?: 'supabase' | 'local_pending_migration';
}

export interface StockAuditItemRecord {
  key: string;
  productId: string;
  productName: string;
  variantId?: string;
  variantDetails?: string;
  sku: string;
  barcode: string;
  expectedQty: number;
  countedQty: number;
  varianceQty: number; // countedQty - expectedQty (negative = shortage, positive = excess)
  unitCost: number;
  varianceValue: number;
  reason: 'inventory_correction' | 'damaged' | 'expired' | 'lost' | 'sample';
  note?: string;
  status: 'counted' | 'proposed' | 'approved' | 'rejected';
  scannedAt: string;
  approvedAt?: string;
  approvedBy?: string;
}

export interface StockAuditSessionRecord {
  id: string;
  auditCode: string;
  businessId: string;
  branchId: string;
  branchName?: string;
  status: 'in_progress' | 'submitted' | 'approved';
  notes?: string;
  items: StockAuditItemRecord[];
  createdAt: string;
  updatedAt: string;
  createdBy?: string;
  storageMode?: 'supabase' | 'local_pending_migration';
}

export interface SmartStockIntelligenceResult {
  items: SkuIntelligenceItem[];
  summary: SmartStockDashboardSummary;
  branchComparisons: BranchStockComparisonRow[];
  transferRecommendations: BranchTransferRecommendation[];
  alerts: SmartStockAlert[];
  availableCategories: string[];
  availableSuppliers: { id: string; name: string }[];
  effectiveBranchIds: string[];
}
