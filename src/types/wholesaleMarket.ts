export type WholesaleMarketType =
  | 'wholesale'
  | 'semi_wholesale'
  | 'clothing_hub'
  | 'accessories_hub'
  | 'mixed'
  | 'other';

export type WholesaleMarketStatus = 'active' | 'inactive' | 'temporarily_closed';

export type WholesaleTransportType =
  | 'bus'
  | 'train'
  | 'rickshaw'
  | 'cng'
  | 'car'
  | 'walking'
  | 'other';

export type WholesalePriceType = 'indicative' | 'verified';

export type WholesaleFavoriteEntityType = 'market' | 'product' | 'supplier';

export type WholesaleTripStatus = 'planned' | 'in_progress' | 'completed' | 'cancelled';

export type WholesaleSubPageId =
  | 'wmg-dashboard'
  | 'wmg-markets'
  | 'wmg-products'
  | 'wmg-routes'
  | 'wmg-suppliers'
  | 'wmg-prices'
  | 'wmg-favorites'
  | 'wmg-notes'
  | 'wmg-history'
  | 'wmg-reports'
  | 'wmg-settings';

export const BANGLADESH_DIVISIONS_DISTRICTS: Record<string, string[]> = {
  Dhaka: [
    'Dhaka', 'Gazipur', 'Narayanganj', 'Tangail', 'Narsingdi', 'Manikganj',
    'Munshiganj', 'Faridpur', 'Gopalganj', 'Madaripur', 'Rajbari', 'Shariatpur', 'Kishoreganj',
  ],
  Chattogram: [
    'Chattogram', "Cox's Bazar", 'Cumilla', 'Feni', 'Brahmanbaria', 'Noakhali',
    'Lakshmipur', 'Chandpur', 'Rangamati', 'Khagrachhari', 'Bandarban',
  ],
  Rajshahi: [
    'Rajshahi', 'Bogura', 'Pabna', 'Sirajganj', 'Naogaon', 'Natore',
    'Chapainawabganj', 'Joypurhat',
  ],
  Khulna: [
    'Khulna', 'Jashore', 'Satkhira', 'Bagerhat', 'Kushtia', 'Jhenaidah',
    'Magura', 'Chuadanga', 'Meherpur', 'Narail',
  ],
  Barishal: [
    'Barishal', 'Patuakhali', 'Bhola', 'Pirojpur', 'Jhalokati', 'Barguna',
  ],
  Sylhet: ['Sylhet', 'Moulvibazar', 'Habiganj', 'Sunamganj'],
  Rangpur: [
    'Rangpur', 'Dinajpur', 'Gaibandha', 'Kurigram', 'Lalmonirhat',
    'Nilphamari', 'Panchagarh', 'Thakurgaon',
  ],
  Mymensingh: ['Mymensingh', 'Jamalpur', 'Netrokona', 'Sherpur'],
};

export const BANGLADESH_DIVISIONS = Object.keys(BANGLADESH_DIVISIONS_DISTRICTS);

export const ALL_DAYS_OF_WEEK: Array<{ index: number; label: string; short: string }> = [
  { index: 0, label: 'Sunday', short: 'Sun' },
  { index: 1, label: 'Monday', short: 'Mon' },
  { index: 2, label: 'Tuesday', short: 'Tue' },
  { index: 3, label: 'Wednesday', short: 'Wed' },
  { index: 4, label: 'Thursday', short: 'Thu' },
  { index: 5, label: 'Friday', short: 'Fri' },
  { index: 6, label: 'Saturday', short: 'Sat' },
];

export const COMMON_PRODUCT_SUGGESTIONS: string[] = [
  'T-Shirts',
  'Polo Shirts',
  'Full Sleeve T-Shirts',
  'Shirts',
  'Jeans Pants',
  'Gabardine Pants',
  'Formal Pants',
  'Three-Piece',
  'Two-Piece',
  'Orna',
  'Hijab',
  'Ladies Shawls',
  'Palazzo',
  'Panjabi',
  'Cosmetics',
  'Sunglasses',
  'Watches',
  'Bags',
  'Belts',
  'Wallets',
  'Fashion Accessories',
  "Children's Clothing",
];

export const MARKET_TYPE_LABELS: Record<WholesaleMarketType, string> = {
  wholesale: 'Wholesale Market',
  semi_wholesale: 'Semi-Wholesale',
  clothing_hub: 'Clothing Hub',
  accessories_hub: 'Accessories Hub',
  mixed: 'Mixed Wholesale',
  other: 'Other',
};

export const TRANSPORT_TYPE_LABELS: Record<WholesaleTransportType, string> = {
  bus: 'Bus',
  train: 'Train',
  rickshaw: 'Rickshaw',
  cng: 'CNG',
  car: 'Car',
  walking: 'Walking',
  other: 'Other',
};

export interface WholesaleMarket {
  id: string;
  businessId: string;
  name: string;
  altName?: string | null;
  marketCode?: string | null;
  division: string;
  district: string;
  areaLocality?: string | null;
  fullAddress: string;
  postalCode?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  googleMapsUrl?: string | null;
  description?: string | null;
  marketType: WholesaleMarketType;
  contactPhone?: string | null;
  contactEmail?: string | null;
  contactWebsite?: string | null;
  transportInfo?: string | null;
  adminNotes?: string | null;
  status: WholesaleMarketStatus;
  closureNotice?: string | null;
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
  categoryIds?: string[];
  images?: WholesaleMarketImage[];
  hours?: WholesaleMarketHours[];
}

export interface WholesaleMarketCategory {
  id: string;
  businessId: string;
  parentId?: string | null;
  name: string;
  slug?: string | null;
  description?: string | null;
  iconName?: string | null;
  sortOrder: number;
  isActive: boolean;
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WholesaleMarketProduct {
  id: string;
  businessId: string;
  marketId: string;
  categoryId?: string | null;
  productName: string;
  subcategory?: string | null;
  unit: string;
  minOrderQty?: number | null;
  qualityGrade?: string | null;
  indicativePriceMin?: number | null;
  indicativePriceMax?: number | null;
  priceStatus: WholesalePriceType;
  notes?: string | null;
  isActive: boolean;
  lastVerifiedAt?: string | null;
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WholesaleMarketRoute {
  id: string;
  businessId: string;
  marketId: string;
  routeName: string;
  startingPoint: string;
  destination: string;
  transportType: WholesaleTransportType;
  stepByStepInstructions?: string | null;
  estimatedDistanceKm?: number | null;
  travelTimeMinutes?: number | null;
  estimatedTransportCost?: number | null;
  notes?: string | null;
  sourceType: 'manual' | 'google_routes_api';
  lastVerifiedDate?: string | null;
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WholesaleMarketHours {
  id: string;
  businessId: string;
  marketId: string;
  dayOfWeek: number; // 0=Sunday ... 6=Saturday
  openingTime?: string | null; // HH:MM
  closingTime?: string | null; // HH:MM
  isClosed: boolean;
  specialHolidayNote?: string | null;
  updatedAt: string;
}

export interface WholesaleMarketSupplier {
  id: string;
  businessId: string;
  marketId?: string | null;
  name: string;
  shopName?: string | null;
  floorOrStall?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  email?: string | null;
  address?: string | null;
  specialties?: string | null;
  notes?: string | null;
  rating?: number | null;
  imageUrl?: string | null;
  status: 'active' | 'inactive';
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WholesaleMarketImage {
  id: string;
  businessId: string;
  marketId: string;
  imageUrl: string;
  storagePath?: string | null;
  caption?: string | null;
  isCover: boolean;
  sortOrder: number;
  uploadedBy?: string | null;
  createdAt: string;
}

export interface WholesaleMarketReview {
  id: string;
  businessId: string;
  marketId: string;
  userId: string;
  rating: number;
  comment?: string | null;
  visitedOn?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WholesalePriceHistoryEntry {
  id: string;
  businessId: string;
  marketId: string;
  productId?: string | null;
  supplierId?: string | null;
  productName: string;
  unit: string;
  recordedPrice: number;
  minOrderQty?: number | null;
  priceType: WholesalePriceType;
  qualityNote?: string | null;
  sourceNote?: string | null;
  recordedDate: string;
  recordedBy?: string | null;
  createdAt: string;
}

export interface WholesaleUserFavorite {
  id: string;
  businessId: string;
  userId: string;
  entityType: WholesaleFavoriteEntityType;
  entityId: string;
  createdAt: string;
}

export interface WholesaleUserMarketNote {
  id: string;
  businessId: string;
  userId: string;
  marketId?: string | null;
  title: string;
  content: string;
  rating?: number | null;
  reminderDate?: string | null;
  attachmentPaths: string[];
  createdAt: string;
  updatedAt: string;
}

export interface WholesaleUserSupplierNote {
  id: string;
  businessId: string;
  userId: string;
  supplierId: string;
  note: string;
  rating?: number | null;
  reminderDate?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface WholesaleShoppingTrip {
  id: string;
  businessId: string;
  userId: string;
  marketId?: string | null;
  marketNameSnapshot?: string | null;
  tripTitle: string;
  tripDate: string;
  status: WholesaleTripStatus;
  productTotal: number;
  transportCost: number;
  foodCost: number;
  otherCost: number;
  totalExpense: number;
  notes?: string | null;
  convertedPurchaseId?: string | null;
  createdAt: string;
  updatedAt: string;
  items?: WholesaleShoppingItem[];
}

export interface WholesaleShoppingItem {
  id: string;
  businessId: string;
  tripId: string;
  userId: string;
  productId?: string | null;
  supplierId?: string | null;
  productName: string;
  supplierNameSnapshot?: string | null;
  unit: string;
  quantity: number;
  purchasePrice: number;
  itemTotal: number;
  notes?: string | null;
  createdAt: string;
}

export interface WholesaleMarketSettings {
  id?: string;
  businessId: string;
  defaultDivision?: string | null;
  defaultDistrict?: string | null;
  defaultOriginAddress?: string | null;
  defaultTransportMode: WholesaleTransportType;
  currencySymbol: string;
  defaultPageSize: 8 | 12 | 24 | 48;
  showIndicativePrices: boolean;
  exportIncludeNotes: boolean;
  updatedAt?: string;
}

export interface WholesaleMarketSnapshot {
  markets: WholesaleMarket[];
  categories: WholesaleMarketCategory[];
  categoryLinks: Array<{ marketId: string; categoryId: string }>;
  products: WholesaleMarketProduct[];
  routes: WholesaleMarketRoute[];
  hours: WholesaleMarketHours[];
  suppliers: WholesaleMarketSupplier[];
  images: WholesaleMarketImage[];
  priceHistory: WholesalePriceHistoryEntry[];
  favorites: WholesaleUserFavorite[];
  marketNotes: WholesaleUserMarketNote[];
  supplierNotes: WholesaleUserSupplierNote[];
  shoppingTrips: WholesaleShoppingTrip[];
  settings: WholesaleMarketSettings | null;
  schemaMissing?: boolean;
  schemaErrorMessage?: string;
}

export interface WholesaleMapsStatus {
  browserMapsConfigured: boolean;
  serverRoutesProxyConfigured: boolean;
}

export interface ComputedPriceComparison {
  key: string;
  productName: string;
  marketId: string;
  unit: string;
  currentPrice: number;
  currentDate: string;
  currentType: WholesalePriceType;
  previousPrice: number | null;
  previousDate: string | null;
  deltaAmount: number | null;
  deltaPercent: number | null;
  entryCount: number;
  history: WholesalePriceHistoryEntry[];
}
