-- ============================================================================
-- PROTIVA ERP: Wireless POS Scanner RPC Authorization Hardening
-- Migration: supabase/migrations/20261230_harden_wireless_pos_rpc_checks.sql
--
-- Purely additive & idempotent corrective migration (follows 20261229).
-- ZERO DROP, DELETE FROM, TRUNCATE, or DISABLE ROW LEVEL SECURITY statements.
-- Preserves all existing data, table schemas, 8 RLS policies, and exact RPC
-- signatures / return shapes.
--
-- Real Security & Authorization Gaps Fixed:
--   1. acknowledge_pos_scan_event:
--      - Adds strict `branch_id IS NOT DISTINCT FROM v_session.branch_id`
--        filter to the event UPDATE (blocks cross-branch event ack even on
--        legacy rows with mismatched branch_id).
--      - Trims/bounds p_event_id and metadata fields consistently.
--      - Raises explicit error when no matching event exists for the session,
--        business, and branch (instead of silently succeeding & updating
--        heartbeat).
--   2. claim_pos_pairing_session:
--      - Blocks re-claim if `phone_user_id IS NOT NULL` in addition to
--        `claimed_at IS NOT NULL OR status <> 'waiting'`.
--      - Checks both `qr_expires_at < NOW()` and `expires_at < NOW()`.
--      - Performs caller auth/permission/branch authorization BEFORE writing
--        `status = 'expired'` so unauthorized callers cannot mutate session
--        state.
--   3. publish_pos_scan_event:
--      - Adds `branch_id IS NOT DISTINCT FROM v_session.branch_id` to the
--        idempotent deduplication SELECT.
--      - Preserves all product/variant parent, business, branch, and active
--        status checks (schema-safe via to_regclass + dynamic EXECUTE).
--   4. heartbeat_pos_pairing_session:
--      - Explicitly revalidates caller (`v_uid`) branch authorization via
--        both `is_caller_authorized_for_branch` and
--        `_is_user_active_authorized_for_pos_branch`.
--      - Preserves device/owner, active status, expiry, PC, and phone checks.
--   5. disconnect_pos_pairing_session:
--      - Bounds `p_reason` length (`LEFT(..., 120)`).
--      - Preserves device/owner, business, branch, active status, PC, and
--        phone checks.
-- ============================================================================

-- 1. Hardened claim_pos_pairing_session
CREATE OR REPLACE FUNCTION public.claim_pos_pairing_session(
  p_raw_token TEXT,
  p_device_label TEXT DEFAULT 'Mobile Phone'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_clean TEXT;
  v_hash TEXT;
  v_row public.pos_scanner_pairing_sessions;
  v_biz_name TEXT := '';
  v_new_session_exp TIMESTAMPTZ;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required to pair a mobile scanner.';
  END IF;

  v_clean := BTRIM(COALESCE(p_raw_token, ''));
  IF v_clean ILIKE 'PROTIVA:PAIR:%' THEN
    v_clean := SUBSTRING(v_clean FROM 14);
  END IF;
  v_clean := LOWER(BTRIM(v_clean));

  IF LENGTH(v_clean) < 32 OR v_clean !~ '^[0-9a-f]+$' THEN
    RAISE EXCEPTION 'Invalid pairing QR code format.';
  END IF;

  v_hash := encode(digest(v_clean, 'sha256'), 'hex');

  SELECT * INTO v_row
  FROM public.pos_scanner_pairing_sessions
  WHERE pairing_token_hash = v_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Invalid or unrecognized pairing QR code.';
  END IF;

  IF v_row.claimed_at IS NOT NULL OR v_row.phone_user_id IS NOT NULL OR v_row.status <> 'waiting' THEN
    RAISE EXCEPTION 'This pairing QR code has already been used or closed. Generate a new QR code on PC POS.';
  END IF;

  -- Authorize caller BEFORE mutating session state (prevents unauthorized state flips)
  PERFORM public._assert_pos_pairing_caller_access(v_row.business_id, 'pos_new_sale', 'create', TRUE);

  IF NOT public.is_caller_authorized_for_branch(v_row.business_id, v_row.branch_id)
     OR NOT public._is_user_active_authorized_for_pos_branch(v_row.business_id, v_uid, v_row.branch_id, 'create') THEN
    RAISE EXCEPTION 'Access denied: your account is not authorized for the PC POS branch (%).', v_row.branch_name;
  END IF;

  IF NOT public._is_user_active_authorized_for_pos_branch(v_row.business_id, v_row.pc_user_id, v_row.branch_id, 'create') THEN
    RAISE EXCEPTION 'Pairing rejected: the originating PC POS user account or branch permission is no longer active.';
  END IF;

  IF v_row.qr_expires_at < NOW() OR v_row.expires_at < NOW() THEN
    UPDATE public.pos_scanner_pairing_sessions
    SET status = 'expired',
        revoked_reason = 'qr_expired',
        updated_at = NOW()
    WHERE id = v_row.id;
    RAISE EXCEPTION 'Pairing QR code has expired. Please generate a new QR code on PC POS.';
  END IF;

  v_new_session_exp := NOW() + INTERVAL '4 hours';

  UPDATE public.pos_scanner_pairing_sessions
  SET status = 'connected',
      claimed_at = NOW(),
      phone_user_id = v_uid,
      phone_device_label = LEFT(COALESCE(NULLIF(BTRIM(p_device_label), ''), 'Mobile Phone'), 120),
      session_expires_at = v_new_session_exp,
      expires_at = v_new_session_exp,
      last_heartbeat_at = NOW(),
      last_activity_at = NOW(),
      updated_at = NOW()
  WHERE id = v_row.id
  RETURNING * INTO v_row;

  SELECT name INTO v_biz_name
  FROM public.businesses
  WHERE id = v_row.business_id;

  RETURN jsonb_build_object(
    'session', public._serialize_pos_pairing_session(v_row, v_biz_name)
  );
END;
$$;

REVOKE ALL ON FUNCTION public.claim_pos_pairing_session(TEXT, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.claim_pos_pairing_session(TEXT, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION public.claim_pos_pairing_session(TEXT, TEXT) TO authenticated;

-- 2. Hardened publish_pos_scan_event
CREATE OR REPLACE FUNCTION public.publish_pos_scan_event(
  p_pairing_session_id UUID,
  p_event_id TEXT,
  p_scanned_code TEXT,
  p_resolved_product_id UUID DEFAULT NULL,
  p_resolved_variant_id UUID DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session public.pos_scanner_pairing_sessions;
  v_event public.pos_scanner_events;
  v_clean_event_id TEXT := LEFT(BTRIM(COALESCE(p_event_id, '')), 128);
  v_clean_code TEXT := LEFT(BTRIM(COALESCE(p_scanned_code, '')), 512);
  v_dedup BOOLEAN := FALSE;
  v_prod_biz UUID;
  v_prod_json JSONB;
  v_prod_branch UUID;
  v_var_prod UUID;
  v_var_biz UUID;
  v_var_json JSONB;
  v_var_branch UUID;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF p_pairing_session_id IS NULL THEN
    RAISE EXCEPTION 'Pairing session ID is required.';
  END IF;

  IF v_clean_event_id = '' OR v_clean_code = '' THEN
    RAISE EXCEPTION 'Event ID and scanned barcode are required.';
  END IF;

  IF p_resolved_variant_id IS NOT NULL AND p_resolved_product_id IS NULL THEN
    RAISE EXCEPTION 'Product ID is required when specifying a variant ID.';
  END IF;

  SELECT * INTO v_session
  FROM public.pos_scanner_pairing_sessions
  WHERE id = p_pairing_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pairing session not found.';
  END IF;

  IF v_session.phone_user_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'Access denied: this device is not paired to this PC POS session.';
  END IF;

  PERFORM public._assert_pos_pairing_caller_access(v_session.business_id, 'pos_new_sale', 'create', TRUE);

  IF NOT public.is_caller_authorized_for_branch(v_session.business_id, v_session.branch_id)
     OR NOT public._is_user_active_authorized_for_pos_branch(v_session.business_id, v_uid, v_session.branch_id, 'create') THEN
    RAISE EXCEPTION 'Access denied: your branch authorization for (%) has been revoked.', v_session.branch_name;
  END IF;

  IF NOT public._is_user_active_authorized_for_pos_branch(v_session.business_id, v_session.pc_user_id, v_session.branch_id, 'create') THEN
    RAISE EXCEPTION 'Access denied: the paired PC POS account or branch authorization has been revoked.';
  END IF;

  IF v_session.status <> 'connected' THEN
    RAISE EXCEPTION 'Pairing session is no longer connected (status: %).', v_session.status;
  END IF;

  IF v_session.session_expires_at < NOW() THEN
    UPDATE public.pos_scanner_pairing_sessions
    SET status = 'expired',
        revoked_reason = 'session_expired',
        updated_at = NOW()
    WHERE id = v_session.id;
    RAISE EXCEPTION 'Pairing session expired. Please reconnect.';
  END IF;

  -- Schema-safe ownership checks for optional resolved product & variant IDs
  IF p_resolved_product_id IS NOT NULL THEN
    IF to_regclass('public.products') IS NULL THEN
      RAISE EXCEPTION 'Product catalog table is unavailable to validate resolved product ID.';
    END IF;

    EXECUTE 'SELECT p.business_id, to_jsonb(p) FROM public.products p WHERE p.id = $1'
      INTO v_prod_biz, v_prod_json
      USING p_resolved_product_id;

    IF v_prod_json IS NULL THEN
      RAISE EXCEPTION 'Resolved product does not exist.';
    END IF;

    IF v_prod_biz IS DISTINCT FROM v_session.business_id THEN
      RAISE EXCEPTION 'Access denied: resolved product belongs to another business.';
    END IF;

    IF COALESCE((v_prod_json->>'is_active')::BOOLEAN, TRUE) = FALSE THEN
      RAISE EXCEPTION 'Resolved product is inactive.';
    END IF;

    v_prod_branch := CASE
      WHEN COALESCE(v_prod_json->>'branch_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      THEN (v_prod_json->>'branch_id')::UUID
      ELSE NULL
    END;

    IF v_prod_branch IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.branches b
      WHERE b.id = v_prod_branch AND b.business_id = v_session.business_id
    ) THEN
      RAISE EXCEPTION 'Access denied: resolved product branch does not belong to this business.';
    END IF;

    IF v_session.branch_id IS NOT NULL
       AND v_prod_branch IS NOT NULL
       AND v_prod_branch IS DISTINCT FROM v_session.branch_id THEN
      RAISE EXCEPTION 'Access denied: resolved product belongs to another branch.';
    END IF;

    IF p_resolved_variant_id IS NOT NULL THEN
      IF to_regclass('public.product_variants') IS NULL THEN
        RAISE EXCEPTION 'Product variants table is unavailable to validate resolved variant ID.';
      END IF;

      EXECUTE 'SELECT pv.product_id, to_jsonb(pv) FROM public.product_variants pv WHERE pv.id = $1'
        INTO v_var_prod, v_var_json
        USING p_resolved_variant_id;

      IF v_var_json IS NULL THEN
        RAISE EXCEPTION 'Resolved product variant does not exist.';
      END IF;

      IF v_var_prod IS DISTINCT FROM p_resolved_product_id THEN
        RAISE EXCEPTION 'Resolved variant does not belong to the specified product.';
      END IF;

      v_var_biz := CASE
        WHEN COALESCE(v_var_json->>'business_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (v_var_json->>'business_id')::UUID
        ELSE v_prod_biz
      END;

      IF v_var_biz IS DISTINCT FROM v_session.business_id THEN
        RAISE EXCEPTION 'Access denied: resolved product variant belongs to another business.';
      END IF;

      IF COALESCE((v_var_json->>'is_active')::BOOLEAN, TRUE) = FALSE
         OR LOWER(COALESCE(v_var_json->>'status', 'active')) IN ('inactive', 'disabled', 'archived') THEN
        RAISE EXCEPTION 'Resolved product variant is inactive.';
      END IF;

      v_var_branch := CASE
        WHEN COALESCE(v_var_json->>'branch_id', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN (v_var_json->>'branch_id')::UUID
        ELSE NULL
      END;

      IF v_var_branch IS NOT NULL AND (
        (v_session.branch_id IS NOT NULL AND v_var_branch IS DISTINCT FROM v_session.branch_id)
        OR (v_prod_branch IS NOT NULL AND v_var_branch IS DISTINCT FROM v_prod_branch)
        OR NOT EXISTS (
          SELECT 1 FROM public.branches b
          WHERE b.id = v_var_branch AND b.business_id = v_session.business_id
        )
      ) THEN
        RAISE EXCEPTION 'Access denied: resolved product variant belongs to another branch.';
      END IF;
    END IF;
  END IF;

  INSERT INTO public.pos_scanner_events (
    pairing_session_id,
    business_id,
    branch_id,
    event_id,
    sender_user_id,
    scanned_code,
    resolved_product_id,
    resolved_variant_id,
    status
  ) VALUES (
    v_session.id,
    v_session.business_id,
    v_session.branch_id,
    v_clean_event_id,
    v_uid,
    v_clean_code,
    p_resolved_product_id,
    p_resolved_variant_id,
    'pending'
  )
  ON CONFLICT (pairing_session_id, event_id) DO NOTHING
  RETURNING * INTO v_event;

  IF v_event.id IS NULL THEN
    v_dedup := TRUE;
    SELECT * INTO v_event
    FROM public.pos_scanner_events
    WHERE pairing_session_id = v_session.id
      AND business_id = v_session.business_id
      AND branch_id IS NOT DISTINCT FROM v_session.branch_id
      AND event_id = v_clean_event_id;
  END IF;

  UPDATE public.pos_scanner_pairing_sessions
  SET last_heartbeat_at = NOW(),
      last_activity_at = NOW(),
      updated_at = NOW()
  WHERE id = v_session.id;

  RETURN jsonb_build_object(
    'event', to_jsonb(v_event),
    'deduplicated', v_dedup
  );
END;
$$;

REVOKE ALL ON FUNCTION public.publish_pos_scan_event(UUID, TEXT, TEXT, UUID, UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.publish_pos_scan_event(UUID, TEXT, TEXT, UUID, UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.publish_pos_scan_event(UUID, TEXT, TEXT, UUID, UUID) TO authenticated;

-- 3. Hardened acknowledge_pos_scan_event
CREATE OR REPLACE FUNCTION public.acknowledge_pos_scan_event(
  p_pairing_session_id UUID,
  p_event_id TEXT,
  p_status TEXT,
  p_product_name TEXT DEFAULT NULL,
  p_variant_label TEXT DEFAULT NULL,
  p_quantity_in_cart NUMERIC DEFAULT NULL,
  p_message TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session public.pos_scanner_pairing_sessions;
  v_event public.pos_scanner_events;
  v_clean_event_id TEXT := LEFT(BTRIM(COALESCE(p_event_id, '')), 128);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF p_pairing_session_id IS NULL OR v_clean_event_id = '' THEN
    RAISE EXCEPTION 'Pairing session ID and event ID are required.';
  END IF;

  IF p_status NOT IN ('acknowledged', 'rejected') THEN
    RAISE EXCEPTION 'Invalid acknowledgement status.';
  END IF;

  SELECT * INTO v_session
  FROM public.pos_scanner_pairing_sessions
  WHERE id = p_pairing_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pairing session not found.';
  END IF;

  PERFORM public._assert_pos_pairing_caller_access(v_session.business_id, 'pos_new_sale', 'create', TRUE);

  IF v_session.pc_user_id IS DISTINCT FROM v_uid AND NOT public.is_business_owner_or_admin(v_session.business_id) THEN
    RAISE EXCEPTION 'Access denied: only the paired PC POS operator can acknowledge events.';
  END IF;

  IF NOT public.is_caller_authorized_for_branch(v_session.business_id, v_session.branch_id) THEN
    RAISE EXCEPTION 'Access denied: your branch authorization for (%) has been revoked.', v_session.branch_name;
  END IF;

  IF NOT public._is_user_active_authorized_for_pos_branch(v_session.business_id, v_session.pc_user_id, v_session.branch_id, 'create') THEN
    RAISE EXCEPTION 'Access denied: the paired PC POS account or branch authorization has been revoked.';
  END IF;

  IF v_session.phone_user_id IS NOT NULL
     AND NOT public._is_user_active_authorized_for_pos_branch(v_session.business_id, v_session.phone_user_id, v_session.branch_id, 'create') THEN
    RAISE EXCEPTION 'Access denied: the paired mobile scanner account or branch authorization has been revoked.';
  END IF;

  IF v_session.status <> 'connected' THEN
    RAISE EXCEPTION 'Pairing session is no longer connected (status: %).', v_session.status;
  END IF;

  IF v_session.session_expires_at < NOW() THEN
    UPDATE public.pos_scanner_pairing_sessions
    SET status = 'expired',
        revoked_reason = 'session_expired',
        updated_at = NOW()
    WHERE id = v_session.id;
    RAISE EXCEPTION 'Pairing session expired. Please reconnect.';
  END IF;

  -- Strictly scope event acknowledgement to the session, business, and branch
  UPDATE public.pos_scanner_events
  SET status = p_status,
      ack_product_name = LEFT(p_product_name, 255),
      ack_variant_label = LEFT(p_variant_label, 255),
      ack_quantity_in_cart = p_quantity_in_cart,
      ack_message = LEFT(p_message, 500),
      ack_by_user_id = v_uid,
      ack_at = NOW()
  WHERE pairing_session_id = v_session.id
    AND business_id = v_session.business_id
    AND branch_id IS NOT DISTINCT FROM v_session.branch_id
    AND event_id = v_clean_event_id
  RETURNING * INTO v_event;

  IF v_event.id IS NULL THEN
    RAISE EXCEPTION 'Scan event not found for this pairing session and branch.';
  END IF;

  UPDATE public.pos_scanner_pairing_sessions
  SET last_heartbeat_at = NOW(),
      last_activity_at = NOW(),
      updated_at = NOW()
  WHERE id = v_session.id;

  RETURN jsonb_build_object('event', to_jsonb(v_event));
END;
$$;

REVOKE ALL ON FUNCTION public.acknowledge_pos_scan_event(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.acknowledge_pos_scan_event(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION public.acknowledge_pos_scan_event(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT) TO authenticated;

-- 4. Hardened heartbeat_pos_pairing_session
CREATE OR REPLACE FUNCTION public.heartbeat_pos_pairing_session(
  p_pairing_session_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session public.pos_scanner_pairing_sessions;
  v_biz_name TEXT := '';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF p_pairing_session_id IS NULL THEN
    RAISE EXCEPTION 'Pairing session ID is required.';
  END IF;

  SELECT * INTO v_session
  FROM public.pos_scanner_pairing_sessions
  WHERE id = p_pairing_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pairing session not found.';
  END IF;

  PERFORM public._assert_pos_pairing_caller_access(v_session.business_id, 'pos_new_sale', 'create', TRUE);

  IF v_session.pc_user_id IS DISTINCT FROM v_uid
     AND v_session.phone_user_id IS DISTINCT FROM v_uid
     AND NOT public.is_business_owner_or_admin(v_session.business_id) THEN
    RAISE EXCEPTION 'Access denied.';
  END IF;

  IF NOT public.is_caller_authorized_for_branch(v_session.business_id, v_session.branch_id)
     OR NOT public._is_user_active_authorized_for_pos_branch(v_session.business_id, v_uid, v_session.branch_id, 'create') THEN
    RAISE EXCEPTION 'Access denied: your branch authorization for (%) has been revoked.', v_session.branch_name;
  END IF;

  IF NOT public._is_user_active_authorized_for_pos_branch(v_session.business_id, v_session.pc_user_id, v_session.branch_id, 'create') THEN
    RAISE EXCEPTION 'Access denied: the paired PC POS account or branch authorization has been revoked.';
  END IF;

  IF v_session.phone_user_id IS NOT NULL
     AND NOT public._is_user_active_authorized_for_pos_branch(v_session.business_id, v_session.phone_user_id, v_session.branch_id, 'create') THEN
    RAISE EXCEPTION 'Access denied: the paired mobile scanner account or branch authorization has been revoked.';
  END IF;

  IF v_session.status = 'waiting' AND v_session.qr_expires_at < NOW() THEN
    UPDATE public.pos_scanner_pairing_sessions
    SET status = 'expired',
        revoked_reason = 'qr_expired',
        updated_at = NOW()
    WHERE id = v_session.id
    RETURNING * INTO v_session;
  ELSIF v_session.status = 'connected' AND v_session.session_expires_at < NOW() THEN
    UPDATE public.pos_scanner_pairing_sessions
    SET status = 'expired',
        revoked_reason = 'session_expired',
        updated_at = NOW()
    WHERE id = v_session.id
    RETURNING * INTO v_session;
  ELSIF v_session.status IN ('waiting', 'connected') THEN
    UPDATE public.pos_scanner_pairing_sessions
    SET last_heartbeat_at = NOW(),
        session_expires_at = CASE
          WHEN status = 'connected' THEN GREATEST(session_expires_at, NOW() + INTERVAL '2 hours')
          ELSE session_expires_at
        END,
        expires_at = CASE
          WHEN status = 'connected' THEN GREATEST(session_expires_at, NOW() + INTERVAL '2 hours')
          ELSE qr_expires_at
        END,
        updated_at = NOW()
    WHERE id = v_session.id
    RETURNING * INTO v_session;
  END IF;

  SELECT name INTO v_biz_name FROM public.businesses WHERE id = v_session.business_id;
  RETURN jsonb_build_object('session', public._serialize_pos_pairing_session(v_session, v_biz_name));
END;
$$;

REVOKE ALL ON FUNCTION public.heartbeat_pos_pairing_session(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.heartbeat_pos_pairing_session(UUID) FROM anon;
GRANT EXECUTE ON FUNCTION public.heartbeat_pos_pairing_session(UUID) TO authenticated;

-- 5. Hardened disconnect_pos_pairing_session
CREATE OR REPLACE FUNCTION public.disconnect_pos_pairing_session(
  p_pairing_session_id UUID,
  p_reason TEXT DEFAULT 'user_disconnected'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, extensions
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session public.pos_scanner_pairing_sessions;
  v_next_status TEXT;
  v_clean_reason TEXT := LEFT(COALESCE(NULLIF(BTRIM(p_reason), ''), 'user_disconnected'), 120);
  v_biz_name TEXT := '';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF p_pairing_session_id IS NULL THEN
    RETURN jsonb_build_object('session', NULL);
  END IF;

  SELECT * INTO v_session
  FROM public.pos_scanner_pairing_sessions
  WHERE id = p_pairing_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('session', NULL);
  END IF;

  PERFORM public._assert_pos_pairing_caller_access(v_session.business_id, 'pos_new_sale', 'create', TRUE);

  IF v_session.pc_user_id IS DISTINCT FROM v_uid
     AND v_session.phone_user_id IS DISTINCT FROM v_uid
     AND NOT public.is_business_owner_or_admin(v_session.business_id) THEN
    RAISE EXCEPTION 'Access denied.';
  END IF;

  IF NOT public.is_caller_authorized_for_branch(v_session.business_id, v_session.branch_id) THEN
    RAISE EXCEPTION 'Access denied: your branch authorization for (%) has been revoked.', v_session.branch_name;
  END IF;

  IF NOT public._is_user_active_authorized_for_pos_branch(v_session.business_id, v_session.pc_user_id, v_session.branch_id, 'create') THEN
    RAISE EXCEPTION 'Access denied: the paired PC POS account or branch authorization has been revoked.';
  END IF;

  IF v_session.phone_user_id IS NOT NULL
     AND NOT public._is_user_active_authorized_for_pos_branch(v_session.business_id, v_session.phone_user_id, v_session.branch_id, 'create') THEN
    RAISE EXCEPTION 'Access denied: the paired mobile scanner account or branch authorization has been revoked.';
  END IF;

  v_next_status := CASE
    WHEN v_clean_reason IN ('qr_expired', 'session_expired', 'expired') THEN 'expired'
    WHEN v_clean_reason IN ('branch_changed', 'pos_closed', 'cancelled', 'revoked') THEN 'revoked'
    ELSE 'disconnected'
  END;

  IF v_session.status IN ('waiting', 'connected') THEN
    UPDATE public.pos_scanner_pairing_sessions
    SET status = v_next_status,
        revoked_reason = v_clean_reason,
        updated_at = NOW()
    WHERE id = v_session.id
    RETURNING * INTO v_session;
  END IF;

  SELECT name INTO v_biz_name FROM public.businesses WHERE id = v_session.business_id;
  RETURN jsonb_build_object('session', public._serialize_pos_pairing_session(v_session, v_biz_name));
END;
$$;

REVOKE ALL ON FUNCTION public.disconnect_pos_pairing_session(UUID, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.disconnect_pos_pairing_session(UUID, TEXT) FROM anon;
GRANT EXECUTE ON FUNCTION public.disconnect_pos_pairing_session(UUID, TEXT) TO authenticated;

NOTIFY pgrst, 'reload schema';
