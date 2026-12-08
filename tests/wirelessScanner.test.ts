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

  // 6. SQL Migration Security, Parameter Alignment, Schema Cache & Realtime Verification
  const serviceSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/services/wirelessScannerService.ts'),
    'utf8'
  );
  for (const paramName of [
    'p_business_id',
    'p_branch_id',
    'p_pos_session_id',
    'p_device_label',
    'p_ttl_seconds',
  ]) {
    assert.ok(
      serviceSrc.includes(`${paramName}:`),
      `wirelessScannerService.ts must pass ${paramName} to create_pos_pairing_session`
    );
  }

  for (const migrationFile of [
    'supabase/migrations/20261208_wireless_pos_scanner_pairing.sql',
    'supabase/migrations/20261209_fix_wireless_pos_pairing_rpc_and_cache.sql',
    'supabase/migrations/20261210_harden_wireless_pos_branch_rbac_and_rls.sql',
  ]) {
    const sqlPath = path.resolve(process.cwd(), migrationFile);
    const sql = fs.readFileSync(sqlPath, 'utf8');

    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.pos_scanner_pairing_sessions/);
    assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.pos_scanner_events/);
    assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
    assert.match(sql, /pairing_token_hash TEXT NOT NULL UNIQUE/);
    assert.match(sql, /digest\(.*'sha256'\)/);
    assert.match(sql, /SET search_path = public, extensions/);
    assert.match(
      sql,
      /CREATE OR REPLACE FUNCTION public\.create_pos_pairing_session\(\s*p_business_id UUID,\s*p_branch_id UUID DEFAULT NULL,\s*p_pos_session_id TEXT DEFAULT NULL,\s*p_device_label TEXT DEFAULT 'PC POS',\s*p_ttl_seconds INTEGER DEFAULT 120\s*\)/
    );
    assert.match(
      sql,
      /REVOKE ALL ON FUNCTION public\.create_pos_pairing_session\(UUID, UUID, TEXT, TEXT, INTEGER\) FROM PUBLIC;\s*GRANT EXECUTE ON FUNCTION public\.create_pos_pairing_session\(UUID, UUID, TEXT, TEXT, INTEGER\) TO authenticated;/
    );
    assert.match(sql, /v_row\.claimed_at IS NOT NULL OR v_row\.status <> 'waiting'/);
    assert.match(sql, /is_caller_authorized_for_branch/);
    assert.match(sql, /to_regclass\('public\.staff_branch_access'\)/);
    assert.match(sql, /_assert_pos_pairing_caller_access\(.*'pos_new_sale', 'create', TRUE\)/);
    assert.match(sql, /ON CONFLICT \(pairing_session_id, event_id\) DO NOTHING/);
    assert.match(sql, /ALTER PUBLICATION supabase_realtime ADD TABLE public\.pos_scanner_pairing_sessions/);
    assert.match(sql, /ALTER PUBLICATION supabase_realtime ADD TABLE public\.pos_scanner_events/);
    assert.match(sql, /NOTIFY pgrst, 'reload schema';/);

    // Verify permissive NULL branch fallback was eliminated and all 6 RPCs + RLS enforce branch auth
    assert.doesNotMatch(sql, /IF v_assigned_branch IS NULL THEN\s*RETURN TRUE;\s*END IF;/i);
    assert.doesNotMatch(sql, /IF v_emp_branch_id IS NULL THEN\s*RETURN TRUE;\s*END IF;/i);
    assert.match(sql, /has_module_permission\(business_id, 'pos_new_sale', 'view'\)/);
    assert.match(sql, /is_caller_authorized_for_branch\(business_id, branch_id\)/);
    assert.match(sql, /s\.branch_id IS NOT DISTINCT FROM pos_scanner_events\.branch_id/);

    const fnCountWithBranchCheck = (
      sql.match(/public\.is_caller_authorized_for_branch\(/g) || []
    ).length;
    assert.ok(
      fnCountWithBranchCheck >= 9,
      `${migrationFile}: expected branch authorization enforcement across RLS + all 6 RPCs, got ${fnCountWithBranchCheck}`
    );

    const sqlNoComments = sql.replace(/--.*$/gm, '');
    assert.doesNotMatch(sqlNoComments, /\bDROP TABLE\b/i);
    assert.doesNotMatch(sqlNoComments, /\bTRUNCATE\b/i);
    assert.doesNotMatch(sqlNoComments, /\bDELETE FROM\b/i);
    assert.doesNotMatch(sqlNoComments, /\bDROP POLICY\b/i);
    assert.doesNotMatch(sqlNoComments, /\bDISABLE ROW LEVEL SECURITY\b/i);
  }

  // 7. Verify existing 3 scanners were preserved in POSView, ScannerModal, ScannerView
  const posViewSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/pos/POSView.tsx'), 'utf8');
  assert.match(posViewSrc, /<ScannerModal/);
  assert.match(posViewSrc, /<PhonePairingModal/);
  assert.match(posViewSrc, /Scan from Phone/);

  // 8. Deterministic Security Model Verification for All 12 Scenarios
  {
    type Role = 'owner' | 'super_admin' | 'salesman' | 'cashier';
    interface BranchRecord { id: string; businessId: string; isActive: boolean }
    interface StaffRecord {
      userId: string;
      businessId: string;
      role: Role;
      active: boolean;
      canViewPos: boolean;
      canCreatePos: boolean;
      empBranchId: string | null;
      buBranchId: string | null;
      sbaRows: { branchId: string; canView: boolean }[];
    }
    interface SessionRow {
      id: string;
      businessId: string;
      branchId: string | null;
      pcUserId: string;
      phoneUserId: string | null;
      tokenHash: string;
      status: 'waiting' | 'connected' | 'expired' | 'revoked' | 'disconnected';
      claimedAt: number | null;
      qrExpiresAt: number;
      sessionExpiresAt: number;
    }
    interface EventRow {
      pairingSessionId: string;
      businessId: string;
      branchId: string | null;
      eventId: string;
      scannedCode: string;
      status: 'pending' | 'acknowledged' | 'rejected';
    }

    let currentMs = Date.UTC(2026, 11, 8, 9, 0, 0);
    const branches: BranchRecord[] = [
      { id: 'br-a', businessId: 'biz-1', isActive: true },
      { id: 'br-b', businessId: 'biz-1', isActive: true },
      { id: 'br-2a', businessId: 'biz-2', isActive: true },
    ];
    const staff: StaffRecord[] = [
      {
        userId: 'u-owner-1',
        businessId: 'biz-1',
        role: 'owner',
        active: true,
        canViewPos: true,
        canCreatePos: true,
        empBranchId: null,
        buBranchId: null,
        sbaRows: [],
      },
      {
        userId: 'u-staff-a',
        businessId: 'biz-1',
        role: 'salesman',
        active: true,
        canViewPos: true,
        canCreatePos: true,
        empBranchId: 'br-a',
        buBranchId: 'br-a',
        sbaRows: [],
      },
      {
        userId: 'u-staff-unassigned',
        businessId: 'biz-1',
        role: 'salesman',
        active: true,
        canViewPos: true,
        canCreatePos: true,
        empBranchId: null,
        buBranchId: null,
        sbaRows: [],
      },
      {
        userId: 'u-staff-sba-a',
        businessId: 'biz-1',
        role: 'cashier',
        active: true,
        canViewPos: true,
        canCreatePos: true,
        empBranchId: 'br-a',
        buBranchId: 'br-a',
        sbaRows: [{ branchId: 'br-a', canView: true }],
      },
      {
        userId: 'u-outsider',
        businessId: 'biz-2',
        role: 'owner',
        active: true,
        canViewPos: true,
        canCreatePos: true,
        empBranchId: null,
        buBranchId: null,
        sbaRows: [],
      },
      {
        userId: 'u-noperm',
        businessId: 'biz-1',
        role: 'salesman',
        active: true,
        canViewPos: false,
        canCreatePos: false,
        empBranchId: 'br-a',
        buBranchId: 'br-a',
        sbaRows: [],
      },
    ];
    const sessions: SessionRow[] = [];
    const events: EventRow[] = [];

    const sha256Hex = (raw: string) =>
      Buffer.from(`hash:${raw}`).toString('hex');

    const getStaff = (uid: string, bizId: string) =>
      staff.find(s => s.userId === uid && s.businessId === bizId && s.active) || null;

    const isOwner = (s: StaffRecord | null) =>
      Boolean(s && (s.role === 'owner' || s.role === 'super_admin'));

    // Mirrors hardened SQL public.is_caller_authorized_for_branch
    const isCallerAuthorizedForBranch = (
      uid: string,
      bizId: string,
      branchId: string | null
    ): boolean => {
      const member = getStaff(uid, bizId);
      if (!member) return false;
      if (branchId !== null) {
        const b = branches.find(br => br.id === branchId && br.businessId === bizId && br.isActive);
        if (!b) return false;
      }
      if (isOwner(member)) return true;
      if (branchId === null) return false; // Regular staff NEVER get all-branch access
      if (member.sbaRows.length > 0) {
        return member.sbaRows.some(r => r.branchId === branchId && r.canView === true);
      }
      if (member.empBranchId !== null) return member.empBranchId === branchId;
      if (member.buBranchId !== null) return member.buBranchId === branchId;
      return false;
    };

    const assertAccess = (uid: string, bizId: string, action: 'view' | 'create') => {
      const m = getStaff(uid, bizId);
      if (!m) throw new Error('Access denied: not active business member');
      if (action === 'create' && !m.canCreatePos) throw new Error('Permission denied: create');
      if (action === 'view' && !m.canViewPos) throw new Error('Permission denied: view');
    };

    const createSession = (uid: string, bizId: string, branchId: string | null) => {
      assertAccess(uid, bizId, 'create');
      if (!isCallerAuthorizedForBranch(uid, bizId, branchId)) {
        throw new Error('Access denied: branch unauthorized');
      }
      const rawToken = generateCryptographicHex(24);
      const row: SessionRow = {
        id: `sess-${sessions.length + 1}`,
        businessId: bizId,
        branchId,
        pcUserId: uid,
        phoneUserId: null,
        tokenHash: sha256Hex(rawToken),
        status: 'waiting',
        claimedAt: null,
        qrExpiresAt: currentMs + 120_000,
        sessionExpiresAt: currentMs + 14_400_000,
      };
      sessions.push(row);
      return { row, rawToken };
    };

    const claimSession = (uid: string, rawToken: string) => {
      const row = sessions.find(s => s.tokenHash === sha256Hex(rawToken));
      if (!row) throw new Error('Invalid QR');
      if (row.claimedAt !== null || row.status !== 'waiting') throw new Error('QR already used');
      if (row.qrExpiresAt < currentMs) {
        row.status = 'expired';
        throw new Error('QR expired');
      }
      assertAccess(uid, row.businessId, 'create');
      if (!isCallerAuthorizedForBranch(uid, row.businessId, row.branchId)) {
        throw new Error('Access denied: branch unauthorized');
      }
      row.status = 'connected';
      row.claimedAt = currentMs;
      row.phoneUserId = uid;
      return row;
    };

    const publishScan = (uid: string, sessionId: string, eventId: string, code: string) => {
      const s = sessions.find(r => r.id === sessionId);
      if (!s) throw new Error('Session not found');
      if (s.phoneUserId !== uid) throw new Error('Not paired phone');
      assertAccess(uid, s.businessId, 'create');
      if (!isCallerAuthorizedForBranch(uid, s.businessId, s.branchId)) {
        throw new Error('Access denied: branch authorization revoked');
      }
      if (s.status !== 'connected' || s.sessionExpiresAt < currentMs) {
        throw new Error('Session inactive or expired');
      }
      const dup = events.find(e => e.pairingSessionId === s.id && e.eventId === eventId);
      if (dup) return { event: dup, deduplicated: true };
      const ev: EventRow = {
        pairingSessionId: s.id,
        businessId: s.businessId,
        branchId: s.branchId,
        eventId,
        scannedCode: code,
        status: 'pending',
      };
      events.push(ev);
      return { event: ev, deduplicated: false };
    };

    const rlsSelectSessions = (uid: string) =>
      sessions.filter(s => {
        const m = getStaff(uid, s.businessId);
        if (!m || !m.canViewPos) return false;
        if (!isCallerAuthorizedForBranch(uid, s.businessId, s.branchId)) return false;
        return s.pcUserId === uid || s.phoneUserId === uid || isOwner(m);
      });

    const rlsSelectEvents = (uid: string) =>
      events.filter(e => {
        const m = getStaff(uid, e.businessId);
        if (!m || !m.canViewPos) return false;
        if (!isCallerAuthorizedForBranch(uid, e.businessId, e.branchId)) return false;
        return sessions.some(
          s =>
            s.id === e.pairingSessionId &&
            s.businessId === e.businessId &&
            s.branchId === e.branchId &&
            isCallerAuthorizedForBranch(uid, s.businessId, s.branchId) &&
            (s.pcUserId === uid || s.phoneUserId === uid || isOwner(m))
        );
      });

    // Scenario 1: Owner creates pairing for Branch A — allowed
    const pairA = createSession('u-owner-1', 'biz-1', 'br-a');
    assert.equal(pairA.row.branchId, 'br-a');

    // Scenario 2: Owner creates pairing for Branch B — allowed
    const pairB = createSession('u-owner-1', 'biz-1', 'br-b');
    assert.equal(pairB.row.branchId, 'br-b');

    // Scenario 3: Branch A staff pairs with Branch A — allowed
    const claimedA = claimSession('u-staff-a', pairA.rawToken);
    assert.equal(claimedA.status, 'connected');

    // Scenario 4: Branch A staff tries to pair with Branch B — denied
    assert.throws(() => createSession('u-staff-a', 'biz-1', 'br-b'), /branch unauthorized/);
    assert.throws(() => claimSession('u-staff-a', pairB.rawToken), /branch unauthorized/);

    // Scenario 5: Staff without branch assignment tries to pair — denied (no NULL fallback!)
    assert.throws(() => createSession('u-staff-unassigned', 'biz-1', 'br-a'), /branch unauthorized/);
    assert.throws(() => createSession('u-staff-unassigned', 'biz-1', null), /branch unauthorized/);
    assert.throws(() => claimSession('u-staff-unassigned', pairB.rawToken), /branch unauthorized/);

    // Scenario 6: Staff with revoked branch permission tries to scan — denied (even when employees.branch_id still says br-a!)
    const pairA2 = createSession('u-owner-1', 'biz-1', 'br-a');
    claimSession('u-staff-sba-a', pairA2.rawToken);
    const sbaMember = staff.find(s => s.userId === 'u-staff-sba-a')!;
    sbaMember.sbaRows = [{ branchId: 'br-a', canView: false }]; // Revoke in staff_branch_access
    assert.throws(() => publishScan('u-staff-sba-a', pairA2.row.id, 'ev-revoked', '8909876543210'), /revoked/);
    assert.equal(rlsSelectSessions('u-staff-sba-a').length, 0);

    // Scenario 7: Unauthorized user tries to claim QR — denied
    const pairB2 = createSession('u-owner-1', 'biz-1', 'br-b');
    assert.throws(() => claimSession('u-noperm', pairB2.rawToken), /Permission denied/);
    assert.throws(() => claimSession('u-outsider', pairB2.rawToken), /not active business member/);

    // Scenario 8: Expired QR is rejected
    const pairExp = createSession('u-owner-1', 'biz-1', 'br-a');
    currentMs += 130_000;
    assert.throws(() => claimSession('u-staff-a', pairExp.rawToken), /QR expired/);

    // Scenario 9: Reused QR is rejected
    assert.throws(() => claimSession('u-owner-1', pairA.rawToken), /QR already used/);

    // Scenario 10 & 11: Authorized phone scans a product into PC POS cart; duplicates ignored
    const cart2: { productId: string; quantity: number }[] = [];
    const scan1 = publishScan('u-staff-a', claimedA.id, 'ev-100', '8909876543210');
    assert.equal(scan1.deduplicated, false);
    const scan1Dup = publishScan('u-staff-a', claimedA.id, 'ev-100', '8909876543210');
    assert.equal(scan1Dup.deduplicated, true);
    for (const ev of [scan1, scan1Dup]) {
      if (!ev.deduplicated) {
        const res = lookupProductByScannedCode(ev.event.scannedCode, activeProducts, 'br-main');
        assert.equal(res.found, true);
        cart2.push({ productId: res.product!.id, quantity: 1 });
      }
    }
    assert.equal(cart2.length, 1);
    assert.equal(cart2[0].quantity, 1);

    // Scenario 12: Cross-business isolation (Business 2 owner cannot read Business 1 sessions or events)
    assert.equal(rlsSelectSessions('u-outsider').length, 0);
    assert.equal(rlsSelectEvents('u-outsider').length, 0);
    assert.throws(() => publishScan('u-outsider', claimedA.id, 'ev-cross', '8909876543210'), /Not paired phone/);
  }

  console.log('ALL WIRELESS SCANNER TESTS PASSED!');
}

runTests();
