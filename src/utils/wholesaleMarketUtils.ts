import type {
  ComputedPriceComparison,
  WholesaleMarket,
  WholesaleMarketHours,
  WholesalePriceHistoryEntry,
  WholesaleShoppingItem,
  WholesaleTransportType,
} from '../types/wholesaleMarket';

const ALLOWED_WEB_PROTOCOLS = new Set(['https:', 'http:']);

/**
 * Validates that an external URL uses http/https only (blocks javascript:, data:, vbscript:).
 */
export function sanitizeSafeUrl(raw?: string | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (!ALLOWED_WEB_PROTOCOLS.has(parsed.protocol)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function isValidCoordinates(lat?: number | null, lng?: number | null): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export function buildGoogleMapsLocationUrl(market: {
  name?: string;
  fullAddress?: string;
  latitude?: number | null;
  longitude?: number | null;
  googleMapsUrl?: string | null;
}): string | null {
  const saved = sanitizeSafeUrl(market.googleMapsUrl);
  if (saved) return saved;
  if (isValidCoordinates(market.latitude, market.longitude)) {
    return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      `${market.latitude},${market.longitude}`
    )}`;
  }
  const query = [market.name, market.fullAddress].filter(Boolean).join(', ').trim();
  if (!query) return null;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

export function mapTransportToGoogleTravelMode(
  transport: WholesaleTransportType
): 'driving' | 'transit' | 'walking' {
  if (transport === 'bus' || transport === 'train') return 'transit';
  if (transport === 'walking') return 'walking';
  return 'driving';
}

export function mapTransportToSdkTravelMode(
  transport: WholesaleTransportType
): 'DRIVING' | 'TRANSIT' | 'WALKING' {
  if (transport === 'bus' || transport === 'train') return 'TRANSIT';
  if (transport === 'walking') return 'WALKING';
  return 'DRIVING';
}

export function mapTransportToRestTravelMode(
  transport: WholesaleTransportType
): 'DRIVE' | 'TRANSIT' | 'WALK' {
  if (transport === 'bus' || transport === 'train') return 'TRANSIT';
  if (transport === 'walking') return 'WALK';
  return 'DRIVE';
}

export function buildGoogleMapsDirectionsUrl(params: {
  origin?: string | { lat: number; lng: number } | null;
  destination: string | { lat: number; lng: number };
  transportType?: WholesaleTransportType;
  dirActionNavigate?: boolean;
}): string {
  const formatPoint = (pt: string | { lat: number; lng: number }) =>
    typeof pt === 'string' ? pt.trim() : `${pt.lat},${pt.lng}`;

  const url = new URL('https://www.google.com/maps/dir/');
  url.searchParams.set('api', '1');
  if (params.origin) {
    const formattedOrigin = formatPoint(params.origin);
    if (formattedOrigin) {
      url.searchParams.set('origin', formattedOrigin);
    }
  }
  url.searchParams.set('destination', formatPoint(params.destination));
  url.searchParams.set(
    'travelmode',
    mapTransportToGoogleTravelMode(params.transportType || 'car')
  );
  if (params.dirActionNavigate) {
    url.searchParams.set('dir_action', 'navigate');
  }
  return url.toString();
}

export function buildTelUrl(phone?: string | null): string | null {
  if (!phone) return null;
  const cleaned = phone.replace(/[^\d+]/g, '');
  return cleaned.length >= 6 ? `tel:${cleaned}` : null;
}

export function buildWhatsAppUrl(phone?: string | null): string | null {
  if (!phone) return null;
  let digits = phone.replace(/\D/g, '');
  if (!digits || digits.length < 7) return null;
  // Normalize local Bangladesh mobile numbers (01XXXXXXXXX -> 8801XXXXXXXXX)
  if (digits.length === 11 && digits.startsWith('01')) {
    digits = `88${digits}`;
  }
  return `https://wa.me/${digits}`;
}

export function normalizeCompareText(value?: string | null): string {
  return (value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function findDuplicateMarket(
  markets: WholesaleMarket[],
  candidate: { name: string; district: string; marketCode?: string | null },
  excludeId?: string
): WholesaleMarket | null {
  const targetName = normalizeCompareText(candidate.name);
  const targetDistrict = normalizeCompareText(candidate.district);
  const targetCode = normalizeCompareText(candidate.marketCode);

  for (const m of markets) {
    if (excludeId && m.id === excludeId) continue;
    if (
      targetCode &&
      m.marketCode &&
      normalizeCompareText(m.marketCode) === targetCode
    ) {
      return m;
    }
    if (
      targetName &&
      targetDistrict &&
      normalizeCompareText(m.name) === targetName &&
      normalizeCompareText(m.district) === targetDistrict
    ) {
      return m;
    }
  }
  return null;
}

export function roundMoney(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round((amount + Number.EPSILON) * 100) / 100;
}

export function calculateShoppingItemTotal(quantity: number, purchasePrice: number): number {
  const q = Number.isFinite(quantity) && quantity > 0 ? quantity : 0;
  const p = Number.isFinite(purchasePrice) && purchasePrice > 0 ? purchasePrice : 0;
  return roundMoney(q * p);
}

export function calculateTripExpenseTotals(params: {
  items: Array<Pick<WholesaleShoppingItem, 'quantity' | 'purchasePrice'>>;
  transportCost: number;
  foodCost: number;
  otherCost: number;
}): {
  productTotal: number;
  transportCost: number;
  foodCost: number;
  otherCost: number;
  totalExpense: number;
} {
  const productTotal = roundMoney(
    params.items.reduce(
      (sum, item) => sum + calculateShoppingItemTotal(item.quantity, item.purchasePrice),
      0
    )
  );
  const transportCost = roundMoney(Math.max(0, Number(params.transportCost) || 0));
  const foodCost = roundMoney(Math.max(0, Number(params.foodCost) || 0));
  const otherCost = roundMoney(Math.max(0, Number(params.otherCost) || 0));
  const totalExpense = roundMoney(productTotal + transportCost + foodCost + otherCost);

  return { productTotal, transportCost, foodCost, otherCost, totalExpense };
}

export function buildPriceComparisons(
  entries: WholesalePriceHistoryEntry[]
): ComputedPriceComparison[] {
  const groups = new Map<string, WholesalePriceHistoryEntry[]>();

  for (const entry of entries) {
    const prodKey = normalizeCompareText(entry.productName);
    const key = `${entry.marketId}::${prodKey}::${normalizeCompareText(entry.unit || 'pcs')}`;
    const bucket = groups.get(key) || [];
    bucket.push(entry);
    groups.set(key, bucket);
  }

  const comparisons: ComputedPriceComparison[] = [];
  for (const [key, list] of groups.entries()) {
    const sorted = [...list].sort((a, b) => {
      const dateCmp = b.recordedDate.localeCompare(a.recordedDate);
      if (dateCmp !== 0) return dateCmp;
      return b.createdAt.localeCompare(a.createdAt);
    });
    const current = sorted[0];
    const previous = sorted.length > 1 ? sorted[1] : null;
    const deltaAmount = previous
      ? roundMoney(current.recordedPrice - previous.recordedPrice)
      : null;
    const deltaPercent =
      previous && previous.recordedPrice > 0
        ? roundMoney(((current.recordedPrice - previous.recordedPrice) / previous.recordedPrice) * 100)
        : null;

    comparisons.push({
      key,
      productName: current.productName,
      marketId: current.marketId,
      unit: current.unit,
      currentPrice: current.recordedPrice,
      currentDate: current.recordedDate,
      currentType: current.priceType,
      previousPrice: previous ? previous.recordedPrice : null,
      previousDate: previous ? previous.recordedDate : null,
      deltaAmount,
      deltaPercent,
      entryCount: sorted.length,
      history: sorted,
    });
  }

  return comparisons.sort((a, b) => b.currentDate.localeCompare(a.currentDate));
}

export function getMarketOpenStatus(
  hours: WholesaleMarketHours[],
  now: Date = new Date(),
  marketStatus?: WholesaleMarket['status']
): { state: 'open' | 'closed' | 'temp_closed' | 'unknown'; label: string } {
  if (marketStatus === 'temporarily_closed') {
    return { state: 'temp_closed', label: 'Temporarily Closed' };
  }
  if (marketStatus === 'inactive') {
    return { state: 'closed', label: 'Inactive' };
  }
  if (!hours || hours.length === 0) {
    return { state: 'unknown', label: 'Hours not recorded' };
  }
  const day = now.getDay();
  const today = hours.find(h => h.dayOfWeek === day);
  if (!today) {
    return { state: 'unknown', label: 'Hours not set today' };
  }
  if (today.isClosed) {
    return { state: 'closed', label: today.specialHolidayNote || 'Closed today' };
  }
  if (!today.openingTime || !today.closingTime) {
    return { state: 'unknown', label: 'Open hours incomplete' };
  }

  const toMinutes = (hhmm: string) => {
    const [h, m] = hhmm.split(':').map(Number);
    return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
  };
  const currentMin = now.getHours() * 60 + now.getMinutes();
  const openMin = toMinutes(today.openingTime);
  const closeMin = toMinutes(today.closingTime);

  const isOpen =
    closeMin >= openMin
      ? currentMin >= openMin && currentMin <= closeMin
      : currentMin >= openMin || currentMin <= closeMin;

  if (isOpen) {
    return { state: 'open', label: `Open until ${today.closingTime.slice(0, 5)}` };
  }
  return { state: 'closed', label: `Opens at ${today.openingTime.slice(0, 5)}` };
}

export function formatCurrencyBDT(amount: number | null | undefined, symbol = '৳'): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return '—';
  return `${symbol}${amount.toLocaleString('en-US', {
    minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function isValidUuidString(val?: string | null): boolean {
  if (!val) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    val.trim()
  );
}

const RECENTLY_VIEWED_PREFIX = 'PROTIVA_WMG_RECENT_VIEWED_';

export function getRecentlyViewedMarketIds(scopeKey: string): string[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(`${RECENTLY_VIEWED_PREFIX}${scopeKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function recordRecentlyViewedMarketId(scopeKey: string, marketId: string, limit = 8): string[] {
  const existing = getRecentlyViewedMarketIds(scopeKey).filter(id => id !== marketId);
  const next = [marketId, ...existing].slice(0, limit);
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(`${RECENTLY_VIEWED_PREFIX}${scopeKey}`, JSON.stringify(next));
    } catch {
      // ignore quota failures
    }
  }
  return next;
}
