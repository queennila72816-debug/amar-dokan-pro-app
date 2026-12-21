import assert from 'node:assert/strict';
import {
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsLocationUrl,
  buildPriceComparisons,
  buildTelUrl,
  buildWhatsAppUrl,
  calculateShoppingItemTotal,
  calculateTripExpenseTotals,
  findDuplicateMarket,
  getMarketOpenStatus,
  isValidCoordinates,
  sanitizeSafeUrl,
} from '../src/utils/wholesaleMarketUtils';
import type {
  WholesaleMarket,
  WholesaleMarketHours,
  WholesalePriceHistoryEntry,
} from '../src/types/wholesaleMarket';

function runTests() {
  // 1. URL sanitization blocks dangerous schemes
  assert.equal(sanitizeSafeUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeSafeUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(sanitizeSafeUrl('https://maps.google.com/?q=Dhaka'), 'https://maps.google.com/?q=Dhaka');

  // 2. Coordinate validation
  assert.equal(isValidCoordinates(23.7272, 90.4093), true);
  assert.equal(isValidCoordinates(95, 90), false);
  assert.equal(isValidCoordinates(null, 90), false);
  assert.equal(isValidCoordinates(NaN, 90), false);

  // 3. Google Maps URL builders
  const locByCoords = buildGoogleMapsLocationUrl({
    name: 'Test Market',
    latitude: 23.7272,
    longitude: 90.4093,
  });
  assert.ok(locByCoords?.includes('23.7272%2C90.4093'));

  const locByQuery = buildGoogleMapsLocationUrl({
    name: 'Bazar Hub',
    fullAddress: 'Gulistan, Dhaka',
  });
  assert.ok(locByQuery?.includes('Bazar+Hub') || locByQuery?.includes('Bazar%20Hub'));

  const dirUrl = buildGoogleMapsDirectionsUrl({
    origin: 'Mirpur 10',
    destination: { lat: 23.7272, lng: 90.4093 },
    transportType: 'bus',
    dirActionNavigate: true,
  });
  assert.ok(dirUrl.includes('travelmode=transit'));
  assert.ok(dirUrl.includes('dir_action=navigate'));

  // 4. Phone & WhatsApp helpers
  assert.equal(buildTelUrl('+880 1711-000000'), 'tel:+8801711000000');
  assert.equal(buildTelUrl('12'), null);
  assert.equal(buildWhatsAppUrl('01711000000'), 'https://wa.me/8801711000000');
  assert.equal(buildWhatsAppUrl('8801812345678'), 'https://wa.me/8801812345678');

  // 5. Duplicate market detection
  const markets: WholesaleMarket[] = [
    {
      id: 'm1',
      businessId: 'b1',
      name: 'Sample Plaza',
      marketCode: 'DH-01',
      division: 'Dhaka',
      district: 'Dhaka',
      fullAddress: 'Old Dhaka',
      marketType: 'wholesale',
      status: 'active',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
  ];
  assert.equal(
    findDuplicateMarket(markets, { name: 'sample   plaza', district: 'dhaka' })?.id,
    'm1'
  );
  assert.equal(
    findDuplicateMarket(markets, { name: 'Other', district: 'Sylhet', marketCode: 'dh-01' })?.id,
    'm1'
  );
  assert.equal(
    findDuplicateMarket(markets, { name: 'Sample Plaza', district: 'Dhaka' }, 'm1'),
    null
  );

  // 6. Shopping item & trip total math
  assert.equal(calculateShoppingItemTotal(12, 150.5), 1806);
  assert.equal(calculateShoppingItemTotal(-5, 100), 0);
  const totals = calculateTripExpenseTotals({
    items: [
      { quantity: 10, purchasePrice: 200 },
      { quantity: 5, purchasePrice: 120.5 },
    ],
    transportCost: 150,
    foodCost: 100,
    otherCost: 50,
  });
  assert.equal(totals.productTotal, 2602.5);
  assert.equal(totals.totalExpense, 2902.5);

  // 7. Append-only price history comparison deltas
  const history: WholesalePriceHistoryEntry[] = [
    {
      id: 'p1',
      businessId: 'b1',
      marketId: 'm1',
      productName: 'Cotton Polo',
      unit: 'pcs',
      recordedPrice: 250,
      priceType: 'verified',
      recordedDate: '2026-05-01',
      createdAt: '2026-05-01T10:00:00Z',
    },
    {
      id: 'p2',
      businessId: 'b1',
      marketId: 'm1',
      productName: 'cotton polo',
      unit: 'pcs',
      recordedPrice: 275,
      priceType: 'verified',
      recordedDate: '2026-05-15',
      createdAt: '2026-05-15T10:00:00Z',
    },
  ];
  const comps = buildPriceComparisons(history);
  assert.equal(comps.length, 1);
  assert.equal(comps[0].currentPrice, 275);
  assert.equal(comps[0].previousPrice, 250);
  assert.equal(comps[0].deltaAmount, 25);
  assert.equal(comps[0].deltaPercent, 10);
  assert.equal(comps[0].entryCount, 2);

  // 8. Market open status calculation
  const monday = new Date('2026-05-18T11:30:00'); // Monday = 1
  const hours: WholesaleMarketHours[] = [
    {
      id: 'h1',
      businessId: 'b1',
      marketId: 'm1',
      dayOfWeek: 1,
      openingTime: '09:00',
      closingTime: '20:00',
      isClosed: false,
      updatedAt: '2026-05-01T00:00:00Z',
    },
  ];
  assert.equal(getMarketOpenStatus(hours, monday, 'active').state, 'open');
  assert.equal(
    getMarketOpenStatus(hours, new Date('2026-05-18T22:00:00'), 'active').state,
    'closed'
  );
  assert.equal(getMarketOpenStatus(hours, monday, 'temporarily_closed').state, 'temp_closed');

  console.log('PASS: Wholesale Market Guide utilities verified successfully.');
}

runTests();
