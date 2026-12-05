/**
 * Centralized Multi-Tenant & Multi-Branch Scoped Query Cache
 * - In-flight request deduplication (prevents duplicate concurrent Supabase/API calls)
 * - Stale-While-Revalidate (SWR) instant cached responses on repeat navigation
 * - Strict businessId + branchId + userId key scoping to prevent cross-branch or cross-tenant leaks
 * - Selective tag/prefix invalidation after mutations
 */

export interface ScopedCacheKeyParts {
  businessId?: string | null;
  branchId?: string | null;
  userId?: string | null;
  domain: string;
  params?: Record<string, string | number | boolean | null | undefined>;
}

interface CacheEntry<T> {
  key: string;
  data: T;
  updatedAt: number;
  tags: string[];
  businessId: string;
  branchId: string;
}

export interface CacheStats {
  entries: number;
  inFlight: number;
  hits: number;
  misses: number;
  deduped: number;
  invalidations: number;
}

const DEFAULT_STALE_TIME_MS = 30_000; // 30s fresh window
const DEFAULT_MAX_AGE_MS = 10 * 60_000; // 10m SWR retention
const MAX_CACHE_ENTRIES = 250;

export function buildScopedCacheKey(parts: ScopedCacheKeyParts): string {
  const biz = (parts.businessId || 'local').trim() || 'local';
  const branch = (parts.branchId || 'all').trim() || 'all';
  const user = parts.userId ? `u:${parts.userId.trim()}` : 'u:any';
  const paramStr = parts.params
    ? Object.keys(parts.params)
        .sort()
        .map(k => `${k}=${String(parts.params?.[k] ?? '')}`)
        .join('&')
    : '';
  return `biz:${biz}|branch:${branch}|${user}|d:${parts.domain}${paramStr ? `|p:${paramStr}` : ''}`;
}

export class ScopedQueryCache {
  private store = new Map<string, CacheEntry<unknown>>();
  private inFlight = new Map<string, Promise<unknown>>();
  private stats: Omit<CacheStats, 'entries' | 'inFlight'> = {
    hits: 0,
    misses: 0,
    deduped: 0,
    invalidations: 0,
  };

  get<T>(
    key: string,
    options?: { staleTimeMs?: number; maxAgeMs?: number }
  ): { data: T; updatedAt: number; isStale: boolean } | null {
    const entry = this.store.get(key) as CacheEntry<T> | undefined;
    if (!entry) return null;

    const age = Date.now() - entry.updatedAt;
    const maxAge = options?.maxAgeMs ?? DEFAULT_MAX_AGE_MS;
    if (age > maxAge) {
      this.store.delete(key);
      return null;
    }

    const staleTime = options?.staleTimeMs ?? DEFAULT_STALE_TIME_MS;
    // Refresh LRU insertion order
    this.store.delete(key);
    this.store.set(key, entry);

    return {
      data: entry.data,
      updatedAt: entry.updatedAt,
      isStale: age > staleTime,
    };
  }

  set<T>(
    key: string,
    data: T,
    meta?: { tags?: string[]; businessId?: string | null; branchId?: string | null }
  ): void {
    if (this.store.has(key)) {
      this.store.delete(key);
    }
    this.store.set(key, {
      key,
      data,
      updatedAt: Date.now(),
      tags: meta?.tags || [],
      businessId: meta?.businessId || 'local',
      branchId: meta?.branchId || 'all',
    });

    while (this.store.size > MAX_CACHE_ENTRIES) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) break;
      this.store.delete(oldestKey);
    }
  }

  async fetch<T>(options: {
    key: string;
    fetcher: () => Promise<T>;
    tags?: string[];
    businessId?: string | null;
    branchId?: string | null;
    staleTimeMs?: number;
    maxAgeMs?: number;
    forceRefresh?: boolean;
  }): Promise<{ data: T; fromCache: boolean; deduped: boolean }> {
    const {
      key,
      fetcher,
      tags = [],
      businessId,
      branchId,
      staleTimeMs = DEFAULT_STALE_TIME_MS,
      maxAgeMs = DEFAULT_MAX_AGE_MS,
      forceRefresh = false,
    } = options;

    if (!forceRefresh) {
      const cached = this.get<T>(key, { staleTimeMs, maxAgeMs });
      if (cached && !cached.isStale) {
        this.stats.hits += 1;
        return { data: cached.data, fromCache: true, deduped: false };
      }
    }

    const existingFlight = this.inFlight.get(key) as Promise<T> | undefined;
    if (existingFlight) {
      this.stats.deduped += 1;
      const data = await existingFlight;
      return { data, fromCache: false, deduped: true };
    }

    this.stats.misses += 1;
    const promise = (async () => {
      try {
        const result = await fetcher();
        this.set(key, result, { tags, businessId, branchId });
        return result;
      } finally {
        this.inFlight.delete(key);
      }
    })();

    this.inFlight.set(key, promise);
    const data = await promise;
    return { data, fromCache: false, deduped: false };
  }

  /**
   * Stale-While-Revalidate helper:
   * - Immediately returns cached data (if within maxAgeMs) so UI renders with 0ms wait.
   * - If cache is stale or missing, triggers deduplicated background fetch and invokes `onFresh`.
   */
  async swr<T>(options: {
    key: string;
    fetcher: () => Promise<T>;
    tags?: string[];
    businessId?: string | null;
    branchId?: string | null;
    staleTimeMs?: number;
    maxAgeMs?: number;
    forceRefresh?: boolean;
    onCached?: (data: T, isStale: boolean) => void;
    onFresh?: (data: T) => void;
    onError?: (err: unknown, hadCached: boolean) => void;
  }): Promise<T | null> {
    const cached = options.forceRefresh
      ? null
      : this.get<T>(options.key, {
          staleTimeMs: options.staleTimeMs,
          maxAgeMs: options.maxAgeMs,
        });

    if (cached) {
      this.stats.hits += 1;
      options.onCached?.(cached.data, cached.isStale);
      if (!cached.isStale) {
        return cached.data;
      }
      // Background revalidation (non-blocking for already-rendered cached view)
      this.fetch({
        key: options.key,
        fetcher: options.fetcher,
        tags: options.tags,
        businessId: options.businessId,
        branchId: options.branchId,
        staleTimeMs: options.staleTimeMs,
        maxAgeMs: options.maxAgeMs,
        forceRefresh: true,
      })
        .then(res => options.onFresh?.(res.data))
        .catch(err => options.onError?.(err, true));
      return cached.data;
    }

    try {
      const res = await this.fetch({
        key: options.key,
        fetcher: options.fetcher,
        tags: options.tags,
        businessId: options.businessId,
        branchId: options.branchId,
        staleTimeMs: options.staleTimeMs,
        maxAgeMs: options.maxAgeMs,
        forceRefresh: options.forceRefresh,
      });
      options.onFresh?.(res.data);
      return res.data;
    } catch (err) {
      options.onError?.(err, false);
      return null;
    }
  }

  invalidateTag(tag: string): number {
    let removed = 0;
    for (const [k, entry] of this.store.entries()) {
      if (entry.tags.includes(tag)) {
        this.store.delete(k);
        removed += 1;
      }
    }
    if (removed > 0) this.stats.invalidations += removed;
    return removed;
  }

  invalidateTags(tags: string[]): number {
    if (tags.length === 0) return 0;
    const tagSet = new Set(tags);
    let removed = 0;
    for (const [k, entry] of this.store.entries()) {
      if (entry.tags.some(t => tagSet.has(t))) {
        this.store.delete(k);
        removed += 1;
      }
    }
    if (removed > 0) this.stats.invalidations += removed;
    return removed;
  }

  invalidateByBusiness(businessId: string): number {
    let removed = 0;
    for (const [k, entry] of this.store.entries()) {
      if (entry.businessId === businessId || k.startsWith(`biz:${businessId}|`)) {
        this.store.delete(k);
        removed += 1;
      }
    }
    if (removed > 0) this.stats.invalidations += removed;
    return removed;
  }

  invalidateBranchScoped(businessId: string, branchId?: string | null): number {
    let removed = 0;
    for (const [k, entry] of this.store.entries()) {
      const sameBiz = entry.businessId === businessId || k.startsWith(`biz:${businessId}|`);
      if (!sameBiz) continue;
      if (entry.branchId !== 'all' && (!branchId || entry.branchId !== branchId)) {
        this.store.delete(k);
        removed += 1;
      }
    }
    if (removed > 0) this.stats.invalidations += removed;
    return removed;
  }

  clear(): void {
    this.store.clear();
    this.inFlight.clear();
  }

  getStats(): CacheStats {
    return {
      ...this.stats,
      entries: this.store.size,
      inFlight: this.inFlight.size,
    };
  }
}

export const appQueryCache = new ScopedQueryCache();
