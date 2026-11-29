import {
  OfflineSaleConflict,
  OfflineSaleQueueEntry,
  Product,
  Sale,
} from '../types';

const DB_NAME = 'protiva_offline_db';
const DB_VERSION = 1;
const STORE_NAME = 'offline_sales_queue';

export interface OfflineQueueStorageAdapter {
  getAll(): Promise<OfflineSaleQueueEntry[]>;
  put(entry: OfflineSaleQueueEntry): Promise<void>;
  remove(offlineTxId: string): Promise<void>;
  clearBusiness(businessId: string): Promise<void>;
}

function createMemoryFallbackAdapter(): OfflineQueueStorageAdapter {
  const map = new Map<string, OfflineSaleQueueEntry>();
  return {
    async getAll() {
      return Array.from(map.values()).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    },
    async put(entry) {
      map.set(entry.offlineTxId, sanitizeEntryForStorage(entry));
    },
    async remove(offlineTxId) {
      map.delete(offlineTxId);
    },
    async clearBusiness(businessId) {
      for (const [k, v] of map.entries()) {
        if (v.businessId === businessId) map.delete(k);
      }
    },
  };
}

let customAdapter: OfflineQueueStorageAdapter | null = null;
const memoryFallback = createMemoryFallbackAdapter();

export function setOfflineQueueStorageAdapterForTests(adapter: OfflineQueueStorageAdapter | null): void {
  customAdapter = adapter;
}

function sanitizeEntryForStorage(entry: OfflineSaleQueueEntry): OfflineSaleQueueEntry {
  // Never store Admin passwords or raw PINs in browser IndexedDB storage
  const { adminOverridePinForSync: _omit, ...safeEntry } = entry;
  return {
    ...safeEntry,
    sale: {
      ...safeEntry.sale,
      isOfflineSale: true,
      offlineTxId: safeEntry.offlineTxId,
      clientTxId: safeEntry.sale.clientTxId || safeEntry.offlineTxId,
    },
  };
}

function openOfflineDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'offlineTxId' });
        store.createIndex('businessId', 'businessId', { unique: false });
        store.createIndex('syncStatus', 'syncStatus', { unique: false });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

async function getBrowserIdbAdapter(): Promise<OfflineQueueStorageAdapter> {
  if (customAdapter) return customAdapter;
  if (typeof indexedDB === 'undefined') return memoryFallback;

  try {
    await openOfflineDb();
    const getAllEntries = async (): Promise<OfflineSaleQueueEntry[]> => {
      const db = await openOfflineDb();
      return new Promise<OfflineSaleQueueEntry[]>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.getAll();
        req.onsuccess = () => {
          const list = (req.result || []) as OfflineSaleQueueEntry[];
          resolve(list.sort((a, b) => a.createdAt.localeCompare(b.createdAt)));
        };
        req.onerror = () => reject(req.error);
      });
    };

    return {
      getAll: getAllEntries,
      async put(entry) {
        const safe = sanitizeEntryForStorage(entry);
        const db = await openOfflineDb();
        return new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).put(safe);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      },
      async remove(offlineTxId) {
        const db = await openOfflineDb();
        return new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          tx.objectStore(STORE_NAME).delete(offlineTxId);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      },
      async clearBusiness(businessId) {
        const db = await openOfflineDb();
        const all = await getAllEntries();
        return new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_NAME, 'readwrite');
          const store = tx.objectStore(STORE_NAME);
          all.filter(e => e.businessId === businessId).forEach(e => store.delete(e.offlineTxId));
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      },
    };
  } catch {
    return memoryFallback;
  }
}

export function generateOfflineTxId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `offtx-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function generateOfflineInvoiceNumber(date: Date = new Date()): string {
  const yy = String(date.getFullYear()).slice(-2);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const suffix = Math.random().toString(36).substring(2, 8).toUpperCase();
  return `OFF-${yy}${mm}${dd}-${suffix}`;
}

export const offlineSyncDb = {
  async listByBusiness(businessId: string): Promise<OfflineSaleQueueEntry[]> {
    const adapter = await getBrowserIdbAdapter();
    const all = await adapter.getAll();
    return all
      .filter(e => !businessId || e.businessId === businessId)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  },

  async enqueueSale(params: {
    businessId: string;
    branchId: string;
    sale: Sale;
    createdBy: string;
    createdById?: string;
  }): Promise<OfflineSaleQueueEntry> {
    const offlineTxId = params.sale.offlineTxId || params.sale.clientTxId || generateOfflineTxId();
    const nowIso = params.sale.date || new Date().toISOString();
    const invoiceNumber =
      params.sale.invoiceNumber && params.sale.invoiceNumber.startsWith('OFF-')
        ? params.sale.invoiceNumber
        : generateOfflineInvoiceNumber(new Date(nowIso));

    const queuedSale: Sale = {
      ...params.sale,
      id: params.sale.id || offlineTxId,
      invoiceNumber,
      clientTxId: offlineTxId,
      offlineTxId,
      isOfflineSale: true,
      date: nowIso,
    };

    const entry: OfflineSaleQueueEntry = {
      offlineTxId,
      businessId: params.businessId,
      branchId: params.branchId,
      invoiceNumber,
      createdAt: nowIso,
      createdBy: params.createdBy || 'Staff',
      createdById: params.createdById,
      totalAmount: Number(queuedSale.total || 0),
      sale: queuedSale,
      syncStatus: 'pending',
      retryCount: 0,
    };

    const adapter = await getBrowserIdbAdapter();
    await adapter.put(entry);
    return entry;
  },

  async updateEntry(entry: OfflineSaleQueueEntry): Promise<OfflineSaleQueueEntry> {
    const adapter = await getBrowserIdbAdapter();
    await adapter.put(entry);
    return entry;
  },

  async removeEntry(offlineTxId: string): Promise<void> {
    const adapter = await getBrowserIdbAdapter();
    await adapter.remove(offlineTxId);
  },

  async clearSynced(businessId: string): Promise<void> {
    const adapter = await getBrowserIdbAdapter();
    const all = await adapter.getAll();
    const synced = all.filter(e => e.businessId === businessId && e.syncStatus === 'synced');
    for (const item of synced) {
      await adapter.remove(item.offlineTxId);
    }
  },
};

/**
 * Inspects queued offline sales against latest live products to detect stock shortages
 * or price changes before syncing so Admins can review and resolve conflicts safely.
 */
export function detectOfflineSaleConflicts(
  entry: OfflineSaleQueueEntry,
  liveProducts: Product[]
): OfflineSaleConflict[] {
  const prodMap = new Map<string, Product>();
  liveProducts.forEach(p => prodMap.set(p.id, p));

  // Aggregate total required quantity per product across cart lines
  const reqByProduct = new Map<string, { qty: number; productName: string }>();
  entry.sale.items.forEach(item => {
    const prev = reqByProduct.get(item.productId) || { qty: 0, productName: item.productName };
    reqByProduct.set(item.productId, {
      qty: prev.qty + Number(item.quantity || 0),
      productName: item.productName,
    });
  });

  const conflicts: OfflineSaleConflict[] = [];

  for (const [productId, agg] of reqByProduct.entries()) {
    const live = prodMap.get(productId);
    if (!live) {
      conflicts.push({
        productId,
        productName: agg.productName,
        requiredQty: agg.qty,
        availableStock: 0,
        reason: 'Product no longer exists in active inventory.',
      });
      continue;
    }

    if (Number(live.currentStock || 0) < agg.qty) {
      conflicts.push({
        productId,
        productName: live.name || agg.productName,
        requiredQty: agg.qty,
        availableStock: Number(live.currentStock || 0),
        reason: `Insufficient live stock (Required: ${agg.qty}, Available: ${Number(live.currentStock || 0)})`,
      });
    }
  }

  // Also check variant stock and unit price changes per line
  entry.sale.items.forEach(item => {
    const live = prodMap.get(item.productId);
    if (!live) return;

    if (item.variantId && Array.isArray(live.variants)) {
      const variant = live.variants.find(v => v.id === item.variantId);
      if (variant && Number(variant.stock || 0) < Number(item.quantity || 0)) {
        conflicts.push({
          productId: item.productId,
          variantId: item.variantId,
          productName: live.name,
          variantDetails: item.variantDetails,
          requiredQty: Number(item.quantity || 0),
          availableStock: Number(variant.stock || 0),
          reason: `Insufficient variant stock (${item.variantDetails || item.variantId}): Required ${item.quantity}, Available ${variant.stock}`,
        });
      }
    }

    if (!item.comboOfferId && !item.isFreeItem && Math.abs(Number(live.salePrice || 0) - Number(item.unitPrice || 0)) > 0.01) {
      const existing = conflicts.find(c => c.productId === item.productId && !c.variantId);
      if (existing) {
        existing.priceChanged = true;
        existing.offlineUnitPrice = item.unitPrice;
        existing.liveUnitPrice = live.salePrice;
      }
    }
  });

  return conflicts;
}
