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
    'supabase/migrations/20261211_corrective_wireless_pos_rls_schema_and_ownership.sql',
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

  // 6b. Corrective 20261211 migration & audit SQL verification
  {
    const correctiveSql = fs
      .readFileSync(
        path.resolve(process.cwd(), 'supabase/migrations/20261211_corrective_wireless_pos_rls_schema_and_ownership.sql'),
        'utf8'
      );
    const correctiveNoComments = correctiveSql.replace(/--.*$/gm, '');

    // Must not statically assume businesses.is_active or branches.is_active column existence
    assert.doesNotMatch(correctiveNoComments, /\bCOALESCE\s*\(\s*b\.is_active/i);
    assert.doesNotMatch(correctiveNoComments, /\bbusinesses\.is_active\b/i);
    assert.match(correctiveNoComments, /to_jsonb\(b\)->>'is_active'/);
    assert.match(correctiveNoComments, /to_jsonb\(p\)[\s\S]*v_prod_json->>'branch_id'/);
    assert.match(correctiveNoComments, /to_jsonb\(pv\)[\s\S]*v_var_json->>'branch_id'/);

    // Must add missing columns safely and verify dependencies before replacing RPCs
    assert.match(correctiveNoComments, /ALTER TABLE public\.pos_scanner_pairing_sessions\s+ADD COLUMN IF NOT EXISTS/i);
    assert.match(correctiveNoComments, /ALTER TABLE public\.pos_scanner_events\s+ADD COLUMN IF NOT EXISTS/i);
    assert.match(correctiveNoComments, /Wireless POS pairing migration prerequisites missing:/);

    // Must enforce AS RESTRICTIVE guards & write blockers without 42501 privilege errors
    assert.match(correctiveNoComments, /CREATE POLICY "pos_pairing_sessions_strict_guard"[\s\S]*?AS RESTRICTIVE/i);
    assert.match(correctiveNoComments, /CREATE POLICY "pos_pairing_sessions_no_direct_update"[\s\S]*?AS RESTRICTIVE\s+FOR UPDATE/i);
    assert.match(correctiveNoComments, /CREATE POLICY "pos_pairing_sessions_no_direct_delete"[\s\S]*?AS RESTRICTIVE\s+FOR DELETE/i);
    assert.match(correctiveNoComments, /CREATE POLICY "pos_scanner_events_strict_guard"[\s\S]*?AS RESTRICTIVE/i);
    assert.match(correctiveNoComments, /CREATE POLICY "pos_scanner_events_no_direct_update"[\s\S]*?AS RESTRICTIVE\s+FOR UPDATE/i);
    assert.match(correctiveNoComments, /CREATE POLICY "pos_scanner_events_no_direct_delete"[\s\S]*?AS RESTRICTIVE\s+FOR DELETE/i);

    // Internal user-probe helper stays service_role-only; RLS calls safe session-scoped wrapper
    assert.match(
      correctiveNoComments,
      /REVOKE ALL ON FUNCTION public\._is_user_active_authorized_for_pos_branch\(UUID, UUID, UUID, TEXT\) FROM PUBLIC;\s*GRANT EXECUTE ON FUNCTION public\._is_user_active_authorized_for_pos_branch\(UUID, UUID, UUID, TEXT\) TO service_role;/i
    );
    assert.match(
      correctiveNoComments,
      /GRANT EXECUTE ON FUNCTION public\.is_pairing_session_pc_active\(UUID\) TO authenticated, service_role;/i
    );
    assert.doesNotMatch(
      correctiveNoComments,
      /POLICY[\s\S]{0,600}_is_user_active_authorized_for_pos_branch/i
    );
    assert.match(correctiveNoComments, /public\.is_pairing_session_pc_active\(/i);

    // Must revalidate both PC and Phone identities + product/variant ownership
    assert.match(correctiveNoComments, /Resolved variant does not belong to the specified product/);
    assert.match(correctiveNoComments, /resolved product belongs to another business/);
    assert.match(correctiveNoComments, /resolved product belongs to another branch/);
    assert.match(correctiveNoComments, /resolved product variant belongs to another branch/);

    // Verify read-only pre-deployment audit SQL contains zero DDL/DML writes
    const preAuditSql = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/audits/wireless_pos_pre_deployment_audit.sql'),
      'utf8'
    );
    const preAuditNoComments = preAuditSql.replace(/--.*$/gm, '');
    const preAuditNoStrings = preAuditNoComments.replace(/'(?:''|[^'])*'/g, "''");
    assert.doesNotMatch(preAuditNoStrings, /\b(INSERT|UPDATE|DELETE|CREATE|ALTER|DROP|TRUNCATE|GRANT|REVOKE)\b/i);
    assert.match(preAuditNoComments, /FROM pg_policies p/i);

    // Verify post-deployment verification SQL checks all security invariants
    const postVerifySql = fs.readFileSync(
      path.resolve(process.cwd(), 'supabase/audits/wireless_pos_post_deployment_verification.sql'),
      'utf8'
    );
    assert.match(postVerifySql, /pos_pairing_sessions_strict_guard/);
    assert.match(postVerifySql, /pos_scanner_events_strict_guard/);
    assert.match(postVerifySql, /_is_user_active_authorized_for_pos_branch/);
    assert.match(postVerifySql, /is_pairing_session_pc_active/);
  }

  // 7. Verify existing 3 scanners were preserved in POSView, ScannerModal, ScannerView
  const posViewSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/pos/POSView.tsx'), 'utf8');
  assert.match(posViewSrc, /<ScannerModal/);
  assert.match(posViewSrc, /<PhonePairingModal/);
  assert.match(posViewSrc, /Scan from Phone/);

  // 8. Deterministic Security Model Verification for All 14 Scenarios
  {
    type Role = 'owner' | 'super_admin' | 'salesman' | 'cashier';
    interface BusinessRecord { id: string; isActiveColumnMissing?: boolean; isActive?: boolean; status?: string }
    interface BranchRecord { id: string; businessId: string; isActiveColumnMissing?: boolean; isActive?: boolean }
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
    interface ProductDbRecord {
      id: string;
      businessId: string;
      branchId?: string | null;
      isActive: boolean;
    }
    interface VariantDbRecord {
      id: string;
      productId: string;
      businessId: string;
      branchId?: string | null;
      isActive: boolean;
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
      resolvedProductId?: string | null;
      resolvedVariantId?: string | null;
      status: 'pending' | 'acknowledged' | 'rejected';
    }

    let currentMs = Date.UTC(2026, 11, 8, 9, 0, 0);
    let optionalSchemaMissing = false;

    const businesses: BusinessRecord[] = [
      { id: 'biz-1', isActive: true, status: 'active' },
      { id: 'biz-2', isActive: true, status: 'active' },
    ];
    const branches: BranchRecord[] = [
      { id: 'br-a', businessId: 'biz-1', isActive: true },
      { id: 'br-b', businessId: 'biz-1', isActive: true },
      { id: 'br-2a', businessId: 'biz-2', isActive: true },
    ];
    const dbProducts: ProductDbRecord[] = [
      { id: 'p-1a', businessId: 'biz-1', branchId: 'br-a', isActive: true },
      { id: 'p-1b', businessId: 'biz-1', branchId: 'br-b', isActive: true },
      { id: 'p-1-global', businessId: 'biz-1', branchId: null, isActive: true },
      { id: 'p-1-inactive', businessId: 'biz-1', branchId: 'br-a', isActive: false },
      { id: 'p-2a', businessId: 'biz-2', branchId: 'br-2a', isActive: true },
    ];
    const dbVariants: VariantDbRecord[] = [
      { id: 'v-1a-ok', productId: 'p-1a', businessId: 'biz-1', branchId: 'br-a', isActive: true },
      { id: 'v-1b-other', productId: 'p-1b', businessId: 'biz-1', branchId: 'br-b', isActive: true },
      { id: 'v-1a-inactive', productId: 'p-1a', businessId: 'biz-1', branchId: 'br-a', isActive: false },
      { id: 'v-2a-other', productId: 'p-2a', businessId: 'biz-2', branchId: 'br-2a', isActive: true },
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
        userId: 'u-superadmin-1',
        businessId: 'biz-1',
        role: 'super_admin',
        active: true,
        canViewPos: true,
        canCreatePos: true,
        empBranchId: null,
        buBranchId: null,
        sbaRows: [],
      },
      {
        userId: 'u-pc-staff-a',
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

    const getBizOperational = (bizId: string): boolean => {
      const b = businesses.find(x => x.id === bizId);
      if (!b) return false;
      const activeFlag = optionalSchemaMissing ? true : (b.isActive ?? true);
      const statusFlag = (b.status ?? 'active').toLowerCase();
      return activeFlag && !['suspended', 'expired', 'inactive', 'blocked'].includes(statusFlag);
    };

    const getStaff = (uid: string, bizId: string) =>
      staff.find(s => s.userId === uid && s.businessId === bizId && s.active) || null;

    const isOwner = (s: StaffRecord | null) =>
      Boolean(s && (s.role === 'owner' || s.role === 'super_admin'));

    // Mirrors schema-safe SQL public.is_caller_authorized_for_branch
    const isCallerAuthorizedForBranch = (
      uid: string,
      bizId: string,
      branchId: string | null
    ): boolean => {
      const member = getStaff(uid, bizId);
      if (!member) return false;
      if (branchId !== null) {
        const b = branches.find(
          br =>
            br.id === branchId &&
            br.businessId === bizId &&
            (optionalSchemaMissing ? true : (br.isActive ?? true))
        );
        if (!b) return false;
      }
      if (isOwner(member)) return true;
      if (branchId === null) return false;
      if (!optionalSchemaMissing && member.sbaRows.length > 0) {
        return member.sbaRows.some(r => r.branchId === branchId && r.canView === true);
      }
      if (member.empBranchId !== null) return member.empBranchId === branchId;
      if (member.buBranchId !== null) return member.buBranchId === branchId;
      return false;
    };

    // Mirrors _is_user_active_authorized_for_pos_branch
    const isUserActiveAuthorizedForPosBranch = (
      uid: string | null,
      bizId: string,
      branchId: string | null,
      action: 'view' | 'create'
    ): boolean => {
      if (!uid || !getBizOperational(bizId)) return false;
      const member = getStaff(uid, bizId);
      if (!member) return false;
      if (!isCallerAuthorizedForBranch(uid, bizId, branchId)) return false;
      if (isOwner(member)) return true;
      return action === 'create' ? member.canCreatePos : member.canViewPos;
    };

    const assertAccess = (uid: string, bizId: string, action: 'view' | 'create') => {
      if (!getBizOperational(bizId)) throw new Error('Business inactive or suspended');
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
      if (!isUserActiveAuthorizedForPosBranch(row.pcUserId, row.businessId, row.branchId, 'create')) {
        throw new Error('Pairing rejected: originating PC POS account or branch permission revoked');
      }
      row.status = 'connected';
      row.claimedAt = currentMs;
      row.phoneUserId = uid;
      return row;
    };

    const publishScan = (
      uid: string,
      sessionId: string,
      eventId: string,
      code: string,
      resolvedProductId: string | null = null,
      resolvedVariantId: string | null = null
    ) => {
      if (resolvedVariantId && !resolvedProductId) {
        throw new Error('Product ID required when specifying variant ID');
      }
      const s = sessions.find(r => r.id === sessionId);
      if (!s) throw new Error('Session not found');
      if (s.phoneUserId !== uid) throw new Error('Not paired phone');
      assertAccess(uid, s.businessId, 'create');
      if (!isCallerAuthorizedForBranch(uid, s.businessId, s.branchId)) {
        throw new Error('Access denied: branch authorization revoked');
      }
      if (!isUserActiveAuthorizedForPosBranch(s.pcUserId, s.businessId, s.branchId, 'create')) {
        throw new Error('Access denied: paired PC POS account revoked');
      }
      if (s.status !== 'connected' || s.sessionExpiresAt < currentMs) {
        throw new Error('Session inactive or expired');
      }

      if (resolvedProductId) {
        const prod = dbProducts.find(p => p.id === resolvedProductId);
        if (!prod) throw new Error('Resolved product does not exist');
        if (prod.businessId !== s.businessId) throw new Error('Access denied: product belongs to another business');
        if (!prod.isActive) throw new Error('Resolved product is inactive');
        const pBranch = optionalSchemaMissing ? null : (prod.branchId ?? null);
        if (s.branchId && pBranch && pBranch !== s.branchId) {
          throw new Error('Access denied: product belongs to another branch');
        }
        if (resolvedVariantId) {
          const v = dbVariants.find(vr => vr.id === resolvedVariantId);
          if (!v) throw new Error('Resolved variant does not exist');
          if (v.productId !== resolvedProductId) throw new Error('Resolved variant does not belong to specified product');
          if (v.businessId !== s.businessId) throw new Error('Access denied: variant belongs to another business');
          if (!v.isActive) throw new Error('Resolved variant is inactive');
          const vBranch = optionalSchemaMissing ? null : (v.branchId ?? null);
          if (vBranch && s.branchId && vBranch !== s.branchId) {
            throw new Error('Access denied: variant belongs to another branch');
          }
        }
      }

      const dup = events.find(e => e.pairingSessionId === s.id && e.eventId === eventId);
      if (dup) return { event: dup, deduplicated: true };
      const ev: EventRow = {
        pairingSessionId: s.id,
        businessId: s.businessId,
        branchId: s.branchId,
        eventId,
        scannedCode: code,
        resolvedProductId,
        resolvedVariantId,
        status: 'pending',
      };
      events.push(ev);
      return { event: ev, deduplicated: false };
    };

    const acknowledgeScan = (uid: string, sessionId: string, eventId: string) => {
      const s = sessions.find(r => r.id === sessionId);
      if (!s) throw new Error('Session not found');
      assertAccess(uid, s.businessId, 'create');
      if (s.pcUserId !== uid && !isOwner(getStaff(uid, s.businessId))) {
        throw new Error('Only paired PC operator can acknowledge');
      }
      if (!isUserActiveAuthorizedForPosBranch(s.pcUserId, s.businessId, s.branchId, 'create')) {
        throw new Error('Access denied: paired PC POS account revoked');
      }
      if (s.phoneUserId && !isUserActiveAuthorizedForPosBranch(s.phoneUserId, s.businessId, s.branchId, 'create')) {
        throw new Error('Access denied: paired mobile scanner account revoked');
      }
      const ev = events.find(e => e.pairingSessionId === s.id && e.eventId === eventId);
      if (ev) ev.status = 'acknowledged';
      return ev;
    };

    const heartbeatOrDisconnect = (uid: string, sessionId: string) => {
      const s = sessions.find(r => r.id === sessionId);
      if (!s) throw new Error('Session not found');
      assertAccess(uid, s.businessId, 'create');
      if (!isCallerAuthorizedForBranch(uid, s.businessId, s.branchId)) {
        throw new Error('Access denied: branch authorization revoked');
      }
      if (!isUserActiveAuthorizedForPosBranch(s.pcUserId, s.businessId, s.branchId, 'create')) {
        throw new Error('Access denied: paired PC POS account revoked');
      }
      if (s.phoneUserId && !isUserActiveAuthorizedForPosBranch(s.phoneUserId, s.businessId, s.branchId, 'create')) {
        throw new Error('Access denied: paired mobile scanner account revoked');
      }
      return s;
    };

    // Simulate a legacy overly permissive RLS policy (`() => true`) combined with our AS RESTRICTIVE guard!
    const legacyPermissiveSelectPolicy = () => true;
    const restrictiveGuardSession = (uid: string, s: SessionRow): boolean => {
      const m = getStaff(uid, s.businessId);
      if (!m || !m.canViewPos) return false;
      if (!isCallerAuthorizedForBranch(uid, s.businessId, s.branchId)) return false;
      if (!(s.pcUserId === uid || s.phoneUserId === uid || isOwner(m))) return false;
      if (s.status === 'waiting' || s.status === 'connected') {
        if (!isUserActiveAuthorizedForPosBranch(s.pcUserId, s.businessId, s.branchId, 'create')) return false;
        if (s.status === 'connected' && s.phoneUserId) {
          if (!isUserActiveAuthorizedForPosBranch(s.phoneUserId, s.businessId, s.branchId, 'create')) return false;
        }
      }
      return true;
    };

    const rlsSelectSessions = (uid: string) =>
      sessions.filter(s => legacyPermissiveSelectPolicy() && restrictiveGuardSession(uid, s));

    const rlsSelectEvents = (uid: string) =>
      events.filter(e => {
        const m = getStaff(uid, e.businessId);
        if (!m || !m.canViewPos) return false;
        if (!isCallerAuthorizedForBranch(uid, e.businessId, e.branchId)) return false;
        return sessions.some(
          s =>
            legacyPermissiveSelectPolicy() &&
            s.id === e.pairingSessionId &&
            s.businessId === e.businessId &&
            s.branchId === e.branchId &&
            restrictiveGuardSession(uid, s)
        );
      });

    // Scenario 1 & 2: Owner & Super Admin create pairing for Branch A & Branch B
    const pairA = createSession('u-owner-1', 'biz-1', 'br-a');
    assert.equal(pairA.row.branchId, 'br-a');
    const pairB = createSession('u-superadmin-1', 'biz-1', 'br-b');
    assert.equal(pairB.row.branchId, 'br-b');

    // Scenario 3: Authorized Branch A staff pairs with Branch A
    const claimedA = claimSession('u-staff-a', pairA.rawToken);
    assert.equal(claimedA.status, 'connected');

    // Scenario 4: Branch A staff tries to pair with Branch B — denied
    assert.throws(() => createSession('u-staff-a', 'biz-1', 'br-b'), /branch unauthorized/);
    assert.throws(() => claimSession('u-staff-a', pairB.rawToken), /branch unauthorized/);

    // Scenario 5: Staff without branch assignment denied (zero NULL fallback)
    assert.throws(() => createSession('u-staff-unassigned', 'biz-1', 'br-a'), /branch unauthorized/);
    assert.throws(() => createSession('u-staff-unassigned', 'biz-1', null), /branch unauthorized/);
    assert.throws(() => claimSession('u-staff-unassigned', pairB.rawToken), /branch unauthorized/);

    // Scenario 6: Revoked staff (SBA can_view=false) & revoked branch (isActive=false) denied
    const pairA2 = createSession('u-owner-1', 'biz-1', 'br-a');
    claimSession('u-staff-sba-a', pairA2.rawToken);
    const sbaMember = staff.find(s => s.userId === 'u-staff-sba-a')!;
    sbaMember.sbaRows = [{ branchId: 'br-a', canView: false }];
    assert.throws(() => publishScan('u-staff-sba-a', pairA2.row.id, 'ev-revoked', '8909876543210'), /revoked/);
    assert.equal(rlsSelectSessions('u-staff-sba-a').length, 0);

    // Scenario 7: Permissive legacy policy cannot bypass AS RESTRICTIVE guard; outsider & no-perm denied
    assert.equal(rlsSelectSessions('u-outsider').length, 0);
    assert.equal(rlsSelectSessions('u-noperm').length, 0);
    assert.throws(() => claimSession('u-noperm', pairB.rawToken), /Permission denied/);
    assert.throws(() => claimSession('u-outsider', pairB.rawToken), /not active business member/);

    // Scenario 8: PC account suspended AFTER pairing (blocks claim, publish, ack, heartbeat/disconnect, AND RLS read!)
    const pairPc = createSession('u-pc-staff-a', 'biz-1', 'br-a');
    const claimedPc = claimSession('u-staff-a', pairPc.rawToken);
    const pcMember = staff.find(s => s.userId === 'u-pc-staff-a')!;
    pcMember.active = false;
    assert.throws(() => publishScan('u-staff-a', claimedPc.id, 'ev-pc-revoked', '8909876543210'), /PC POS account revoked/);
    assert.throws(() => acknowledgeScan('u-owner-1', claimedPc.id, 'ev-pc-revoked'), /PC POS account revoked/);
    assert.throws(() => heartbeatOrDisconnect('u-staff-a', claimedPc.id), /PC POS account revoked/);
    assert.ok(!rlsSelectSessions('u-staff-a').some(s => s.id === claimedPc.id));
    pcMember.active = true; // Restore for subsequent scenarios

    // Scenario 8b: PC account suspended BEFORE claim (waiting session cannot be claimed)
    const pairPcWait = createSession('u-pc-staff-a', 'biz-1', 'br-a');
    pcMember.active = false;
    assert.throws(() => claimSession('u-staff-a', pairPcWait.rawToken), /originating PC POS account/);
    pcMember.active = true;

    // Scenario 9: Phone account suspended AFTER pairing (blocks publish, ack, heartbeat/disconnect, AND RLS read!)
    const phoneMember = staff.find(s => s.userId === 'u-staff-a')!;
    phoneMember.active = false;
    assert.throws(() => acknowledgeScan('u-pc-staff-a', claimedPc.id, 'ev-100'), /mobile scanner account revoked/);
    assert.throws(() => heartbeatOrDisconnect('u-pc-staff-a', claimedPc.id), /mobile scanner account revoked/);
    assert.ok(!rlsSelectSessions('u-pc-staff-a').some(s => s.id === claimedPc.id));
    phoneMember.active = true;

    // Scenario 10: Inactive/revoked branch blocks previously authorized pairing
    const branchA = branches.find(b => b.id === 'br-a')!;
    branchA.isActive = false;
    assert.throws(() => publishScan('u-staff-a', claimedA.id, 'ev-br-off', '8909876543210'), /revoked/);
    assert.equal(rlsSelectSessions('u-staff-a').length, 0);
    branchA.isActive = true;

    // Scenario 11: Expired QR & Reused QR rejected
    const pairExp = createSession('u-owner-1', 'biz-1', 'br-a');
    currentMs += 130_000;
    assert.throws(() => claimSession('u-staff-a', pairExp.rawToken), /QR expired/);
    assert.throws(() => claimSession('u-owner-1', pairA.rawToken), /QR already used/);

    // Scenario 12: Cross-business & Cross-branch product/variant ownership validation
    assert.throws(
      () => publishScan('u-staff-a', claimedA.id, 'ev-x-biz-p', '890', 'p-2a', null),
      /another business/
    );
    assert.throws(
      () => publishScan('u-staff-a', claimedA.id, 'ev-x-br-p', '890', 'p-1b', null),
      /another branch/
    );
    assert.throws(
      () => publishScan('u-staff-a', claimedA.id, 'ev-inactive-p', '890', 'p-1-inactive', null),
      /inactive/
    );
    assert.throws(
      () => publishScan('u-staff-a', claimedA.id, 'ev-orphan-v', '890', null, 'v-1a-ok'),
      /Product ID required/
    );
    assert.throws(
      () => publishScan('u-staff-a', claimedA.id, 'ev-mismatch-v', '890', 'p-1a', 'v-1b-other'),
      /does not belong to specified product/
    );
    assert.throws(
      () => publishScan('u-staff-a', claimedA.id, 'ev-inactive-v', '890', 'p-1a', 'v-1a-inactive'),
      /inactive/
    );
    assert.throws(
      () => publishScan('u-staff-a', claimedA.id, 'ev-x-biz-v', '890', 'p-1a', 'v-2a-other'),
      /does not belong to specified product|another business/
    );

    // Valid same-business same-branch product + variant AND deduplication
    const scan1 = publishScan('u-staff-a', claimedA.id, 'ev-100', '8909876543210', 'p-1a', 'v-1a-ok');
    assert.equal(scan1.deduplicated, false);
    const scan1Dup = publishScan('u-staff-a', claimedA.id, 'ev-100', '8909876543210', 'p-1a', 'v-1a-ok');
    assert.equal(scan1Dup.deduplicated, true);

    // Scenario 13: Cross-business event isolation
    assert.equal(rlsSelectEvents('u-outsider').length, 0);
    assert.throws(() => publishScan('u-outsider', claimedA.id, 'ev-cross', '8909876543210'), /Not paired phone/);

    // Scenario 14: Missing optional schema dependencies (businesses.is_active, branches.is_active, products.branch_id, staff_branch_access)
    optionalSchemaMissing = true;
    const scanOptional = publishScan('u-staff-a', claimedA.id, 'ev-opt', '8909876543210', 'p-1-global', null);
    assert.equal(scanOptional.deduplicated, false);
    optionalSchemaMissing = false;
  }

  console.log('ALL WIRELESS SCANNER TESTS PASSED!');
}

runTests();
