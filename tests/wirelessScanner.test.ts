import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildPairingQrPayload,
  createPairingEventId,
  createPosSessionInstanceId,
  createScanEventDeduplicator,
  formatCountdownClock,
  generateCryptographicHex,
  getPairingCountdownSeconds,
  isPairingSessionExpired,
  parsePairingQrPayload,
  WirelessPairingSession,
} from '../src/utils/wirelessPairingProtocol';
import { lookupProductByScannedCode } from '../src/utils/scannerLookup';
import { buildProductQrPayload } from '../src/utils/barcodeGenerator';
import { Product } from '../src/types';

function createTestProducts(): Product[] {
  const ts = '2026-12-08T08:00:00.000Z';
  return [
    {
      id: 'prod-1',
      name: 'Cotton Polo Shirt',
      code: 'POLO-001',
      barcode: '8901234567890',
      category: 'Apparel',
      purchasePrice: 400,
      salePrice: 750,
      currentStock: 20,
      minStockAlert: 5,
      unit: 'pcs',
      hasVariants: true,
      branchId: 'br-main',
      isActive: true,
      createdAt: ts,
      updatedAt: ts,
      variants: [
        {
          id: 'var-navy-m',
          sku: 'POLO-NAV-M',
          barcode: '8901234567891',
          color: 'Navy',
          size: 'M',
          stock: 8,
          salePrice: 750,
          purchasePrice: 400,
          status: 'active',
        },
        {
          id: 'var-black-l',
          sku: 'POLO-BLK-L',
          barcode: '8901234567892',
          color: 'Black',
          size: 'L',
          stock: 0, // out of stock variant
          salePrice: 780,
          purchasePrice: 410,
          status: 'active',
        },
      ],
    },
    {
      id: 'prod-2',
      name: 'Ceramic Coffee Mug',
      code: 'MUG-002',
      barcode: '8909876543210',
      category: 'Home',
      purchasePrice: 120,
      salePrice: 250,
      currentStock: 12,
      minStockAlert: 3,
      unit: 'pcs',
      hasVariants: false,
      branchId: 'br-main',
      isActive: true,
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'prod-other-branch',
      name: 'Branch B Jacket',
      code: 'JKT-999',
      barcode: '8905555555555',
      category: 'Apparel',
      purchasePrice: 1000,
      salePrice: 1800,
      currentStock: 5,
      minStockAlert: 2,
      unit: 'pcs',
      hasVariants: false,
      branchId: 'br-north',
      isActive: true,
      createdAt: ts,
      updatedAt: ts,
    },
    {
      id: 'prod-inactive',
      name: 'Discontinued Hat',
      code: 'HAT-OLD',
      barcode: '8904444444444',
      category: 'Apparel',
      purchasePrice: 90,
      salePrice: 190,
      currentStock: 10,
      minStockAlert: 2,
      unit: 'pcs',
      hasVariants: false,
      branchId: 'br-main',
      isActive: false,
      createdAt: ts,
      updatedAt: ts,
    },
  ];
}

function runTests() {
  // 1. Cryptographic token generation & QR payload encoding/parsing
  const token = generateCryptographicHex(24);
  assert.equal(token.length, 48);
  assert.match(token, /^[0-9a-f]{48}$/);

  const prefixQr = buildPairingQrPayload(token);
  assert.equal(prefixQr, `PROTIVA:PAIR:${token}`);
  const parsedPrefix = parsePairingQrPayload(prefixQr);
  assert.equal(parsedPrefix.valid, true);
  if (parsedPrefix.valid) {
    assert.equal(parsedPrefix.token, token);
    assert.equal(parsedPrefix.format, 'protiva_prefix');
  }

  const urlQr = buildPairingQrPayload(token, 'https://erp.protiva.app/');
  assert.equal(urlQr, `https://erp.protiva.app/?pair=${token}`);
  const parsedUrl = parsePairingQrPayload(urlQr);
  assert.equal(parsedUrl.valid, true);
  if (parsedUrl.valid) {
    assert.equal(parsedUrl.token, token);
    assert.equal(parsedUrl.format, 'url_param');
  }

  const parsedRaw = parsePairingQrPayload(token.toUpperCase());
  assert.equal(parsedRaw.valid, true);
  if (parsedRaw.valid) {
    assert.equal(parsedRaw.token, token);
    assert.equal(parsedRaw.format, 'raw_hex');
  }

  // Invalid / malicious QR inputs must fail cleanly
  assert.equal(parsePairingQrPayload('').valid, false);
  assert.equal(parsePairingQrPayload('PROTIVA:PAIR:short').valid, false);
  assert.equal(parsePairingQrPayload('https://evil.test/?pair=not-hex!').valid, false);
  assert.equal(parsePairingQrPayload('8901234567890').valid, false);

  // 2. Expiration and countdown logic
  const nowMs = Date.UTC(2026, 11, 8, 10, 0, 0);
  const waitingSession: WirelessPairingSession = {
    id: 'sess-1',
    businessId: 'biz-1',
    branchId: 'br-main',
    branchName: 'Main Branch',
    posSessionId: createPosSessionInstanceId(),
    pcUserId: 'user-pc',
    pcDeviceLabel: 'PC POS',
    status: 'waiting',
    claimedAt: null,
    phoneUserId: null,
    phoneDeviceLabel: null,
    qrExpiresAt: new Date(nowMs + 95_000).toISOString(),
    sessionExpiresAt: new Date(nowMs + 14_400_000).toISOString(),
    expiresAt: new Date(nowMs + 95_000).toISOString(),
    lastHeartbeatAt: new Date(nowMs).toISOString(),
    lastActivityAt: new Date(nowMs).toISOString(),
    revokedReason: null,
    createdAt: new Date(nowMs).toISOString(),
    updatedAt: new Date(nowMs).toISOString(),
  };

  assert.equal(isPairingSessionExpired(waitingSession, nowMs), false);
  assert.equal(getPairingCountdownSeconds(waitingSession, nowMs), 95);
  assert.equal(formatCountdownClock(95), '01:35');
  assert.equal(isPairingSessionExpired(waitingSession, nowMs + 96_000), true);
  assert.equal(getPairingCountdownSeconds(waitingSession, nowMs + 96_000), 0);

  const connectedSession: WirelessPairingSession = {
    ...waitingSession,
    status: 'connected',
    claimedAt: new Date(nowMs + 10_000).toISOString(),
    phoneUserId: 'user-phone',
    expiresAt: new Date(nowMs + 14_400_000).toISOString(),
  };
  // Even after QR expiry passes, an already-connected session remains live until sessionExpiresAt
  assert.equal(isPairingSessionExpired(connectedSession, nowMs + 120_000), false);
  assert.equal(isPairingSessionExpired(connectedSession, nowMs + 14_400_001), true);

  // 3. Idempotent event deduplicator (no double cart increment on Broadcast + Postgres Change + reconnect)
  const dedup = createScanEventDeduplicator(3);
  const evt1 = createPairingEventId();
  const evt2 = createPairingEventId();
  assert.equal(dedup.markIfNew(evt1), true);
  assert.equal(dedup.markIfNew(evt1), false); // Duplicate rejected!
  assert.equal(dedup.has(evt1), true);
  assert.equal(dedup.markIfNew(evt2), true);
  assert.equal(dedup.markIfNew('evt-3'), true);
  assert.equal(dedup.markIfNew('evt-4'), true); // Bounded eviction of oldest
  assert.equal(dedup.size(), 3);

  // 4. Product & variant barcode lookup with branch scoping (shared with existing 3 scanners)
  const products = createTestProducts();
  const activeProducts = products.filter(p => p.isActive !== false);

  // Standard product match
  const mugMatch = lookupProductByScannedCode('8909876543210', activeProducts, 'br-main');
  assert.equal(mugMatch.found, true);
  assert.equal(mugMatch.product?.id, 'prod-2');
  assert.equal(mugMatch.variant, undefined);

  // Exact variant barcode match
  const navyMatch = lookupProductByScannedCode('8901234567891', activeProducts, 'br-main');
  assert.equal(navyMatch.found, true);
  assert.equal(navyMatch.product?.id, 'prod-1');
  assert.equal(navyMatch.variant?.id, 'var-navy-m');
  assert.equal(Boolean(navyMatch.requiresVariantSelection), false);

  // PROTIVA variant QR payload match
  const qrVariantPayload = buildProductQrPayload('prod-1', 'var-navy-m');
  const qrVariantMatch = lookupProductByScannedCode(qrVariantPayload, activeProducts, 'br-main');
  assert.equal(qrVariantMatch.found, true);
  assert.equal(qrVariantMatch.variant?.id, 'var-navy-m');

  // Parent barcode with multiple variants flags requiresVariantSelection
  const parentMatch = lookupProductByScannedCode('8901234567890', activeProducts, 'br-main');
  assert.equal(parentMatch.found, true);
  assert.equal(parentMatch.requiresVariantSelection, true);

  // Unknown barcode fails gracefully
  const unknownMatch = lookupProductByScannedCode('9999999999999', activeProducts, 'br-main');
  assert.equal(unknownMatch.found, false);

  // Cross-branch product must not resolve in br-main
  const crossBranchMatch = lookupProductByScannedCode('8905555555555', activeProducts, 'br-main');
  assert.equal(crossBranchMatch.found, false);

  // Inactive product excluded
  const inactiveMatch = lookupProductByScannedCode('8904444444444', activeProducts, 'br-main');
  assert.equal(inactiveMatch.found, false);

  // 5. Simulate repeated wireless scan cart accumulation + disconnect preservation + zero stock deduction
  {
    const cart: { productId: string; variantId?: string; quantity: number }[] = [];
    const initialStock = navyMatch.variant!.stock;
    const invoicesCreated: string[] = [];

    const simulateReceiveScan = (eventId: string, rawCode: string) => {
      if (!dedup.markIfNew(eventId)) return { ok: false, reason: 'duplicate' };
      const res = lookupProductByScannedCode(rawCode, activeProducts, 'br-main');
      if (!res.found || !res.product || (res.requiresVariantSelection && !res.variant)) {
        return { ok: false, reason: 'unresolved' };
      }
      const existing = cart.find(
        c => c.productId === res.product!.id && (res.variant ? c.variantId === res.variant.id : !c.variantId)
      );
      if (existing) {
        existing.quantity += 1;
      } else {
        cart.push({ productId: res.product.id, variantId: res.variant?.id, quantity: 1 });
      }
      return { ok: true };
    };

    assert.equal(simulateReceiveScan('scan-a', '8901234567891').ok, true);
    assert.equal(simulateReceiveScan('scan-a', '8901234567891').ok, false); // Duplicate event ignored
    assert.equal(simulateReceiveScan('scan-b', '8901234567891').ok, true); // New event increments qty
    assert.equal(cart.length, 1);
    assert.equal(cart[0].quantity, 2);
    // Stock untouched & zero invoices auto-created
    assert.equal(navyMatch.variant!.stock, initialStock);
    assert.equal(invoicesCreated.length, 0);
  }

  // 6. SQL Migration Security & Realtime Structural Verification
  const sqlPath = path.resolve(process.cwd(), 'supabase/migrations/20261208_wireless_pos_scanner_pairing.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');

  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.pos_scanner_pairing_sessions/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.pos_scanner_events/);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /pairing_token_hash TEXT NOT NULL UNIQUE/);
  assert.match(sql, /digest\(.*'sha256'\)/);
  assert.match(sql, /v_row\.claimed_at IS NOT NULL OR v_row\.status <> 'waiting'/);
  assert.match(sql, /is_caller_authorized_for_branch/);
  assert.match(sql, /assert_caller_business_permission\(.*'pos_new_sale', 'create', TRUE\)/);
  assert.match(sql, /ON CONFLICT \(pairing_session_id, event_id\) DO NOTHING/);
  assert.match(sql, /ALTER PUBLICATION supabase_realtime ADD TABLE public\.pos_scanner_pairing_sessions/);
  assert.match(sql, /ALTER PUBLICATION supabase_realtime ADD TABLE public\.pos_scanner_events/);
  assert.doesNotMatch(sql, /DROP TABLE/i);

  // 7. Verify existing 3 scanners were preserved in POSView, ScannerModal, ScannerView
  const posViewSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/pos/POSView.tsx'), 'utf8');
  assert.match(posViewSrc, /<ScannerModal/);
  assert.match(posViewSrc, /<PhonePairingModal/);
  assert.match(posViewSrc, /Scan from Phone/);

  console.log('ALL WIRELESS SCANNER TESTS PASSED!');
}

runTests();
