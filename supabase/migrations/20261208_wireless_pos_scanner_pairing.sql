-- ============================================================================
-- PROTIVA ERP: Wireless Phone-to-PC POS Barcode Scanner Pairing & Realtime Sync
-- Additive Migration (Preserves all existing tables, RPCs, and POS workflows)
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- 1. Pairing Sessions Table (Server-Authoritative Short-Lived Single-Use QR)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pos_scanner_pairing_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES public.branches(id) ON DELETE CASCADE,
  branch_name TEXT NOT NULL DEFAULT '',
  pos_session_id TEXT NOT NULL,
  pc_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  pc_device_label TEXT NOT NULL DEFAULT 'PC POS',
  pairing_token_hash TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'waiting'
    CHECK (status IN ('waiting', 'connected', 'disconnected', 'expired', 'revoked')),
  claimed_at TIMESTAMPTZ,
  phone_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  phone_device_label TEXT,
  qr_expires_at TIMESTAMPTZ NOT NULL,
  session_expires_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_activity_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_pos_pairing_biz_status
  ON public.pos_scanner_pairing_sessions(business_id, status, expires_at DESC);

CREATE INDEX IF NOT EXISTS idx_pos_pairing_pc_user
  ON public.pos_scanner_pairing_sessions(pc_user_id, pos_session_id, status);

CREATE INDEX IF NOT EXISTS idx_pos_pairing_phone_user
  ON public.pos_scanner_pairing_sessions(phone_user_id, status);

-- ----------------------------------------------------------------------------
-- 2. Scan Events Table (Idempotent Event Stream + PC Acknowledgements)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.pos_scanner_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  pairing_session_id UUID NOT NULL REFERENCES public.pos_scanner_pairing_sessions(id) ON DELETE CASCADE,
  business_id UUID NOT NULL REFERENCES public.businesses(id) ON DELETE CASCADE,
  branch_id UUID REFERENCES public.branches(id) ON DELETE SET NULL,
  event_id TEXT NOT NULL,
  sender_user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  scanned_code TEXT NOT NULL,
  resolved_product_id UUID,
  resolved_variant_id UUID,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'acknowledged', 'rejected')),
  ack_product_name TEXT,
  ack_variant_label TEXT,
  ack_quantity_in_cart NUMERIC(14,2),
  ack_message TEXT,
  ack_by_user_id UUID REFERENCES auth.users(id) ON DELETE SET NULL,
  ack_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (pairing_session_id, event_id)
);

CREATE INDEX IF NOT EXISTS idx_pos_scanner_events_session_created
  ON public.pos_scanner_events(pairing_session_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_pos_scanner_events_biz_status
  ON public.pos_scanner_events(business_id, status, created_at DESC);

-- ----------------------------------------------------------------------------
-- 3. Row-Level Security (Strict Select-Only for Authorized Members; RPC-Only Writes)
-- ----------------------------------------------------------------------------
ALTER TABLE public.pos_scanner_pairing_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_scanner_pairing_sessions NO FORCE ROW LEVEL SECURITY;

ALTER TABLE public.pos_scanner_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pos_scanner_events NO FORCE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'pos_scanner_pairing_sessions'
      AND policyname = 'pos_pairing_sessions_select'
  ) THEN
    CREATE POLICY "pos_pairing_sessions_select"
      ON public.pos_scanner_pairing_sessions
      FOR SELECT
      TO authenticated
      USING (
        public.is_active_staff_member(business_id)
        AND (
          pc_user_id = auth.uid()
          OR phone_user_id = auth.uid()
          OR public.is_business_owner_or_admin(business_id)
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'pos_scanner_events'
      AND policyname = 'pos_scanner_events_select'
  ) THEN
    CREATE POLICY "pos_scanner_events_select"
      ON public.pos_scanner_events
      FOR SELECT
      TO authenticated
      USING (
        EXISTS (
          SELECT 1
          FROM public.pos_scanner_pairing_sessions s
          WHERE s.id = pairing_session_id
            AND public.is_active_staff_member(s.business_id)
            AND (
              s.pc_user_id = auth.uid()
              OR s.phone_user_id = auth.uid()
              OR public.is_business_owner_or_admin(s.business_id)
            )
        )
      );
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- 4. Branch Authorization Helper
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_caller_authorized_for_branch(
  p_business_id UUID,
  p_branch_id UUID DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_has_explicit_access BOOLEAN := FALSE;
  v_assigned_branch UUID;
  v_branch_count INTEGER := 0;
BEGIN
  IF v_uid IS NULL OR p_business_id IS NULL THEN
    RETURN FALSE;
  END IF;

  IF NOT public.is_active_staff_member(p_business_id) THEN
    RETURN FALSE;
  END IF;

  IF public.is_business_owner_or_admin(p_business_id) THEN
    IF p_branch_id IS NULL THEN
      RETURN TRUE;
    END IF;
    RETURN EXISTS (
      SELECT 1 FROM public.branches b
      WHERE b.id = p_branch_id AND b.business_id = p_business_id
    );
  END IF;

  IF p_branch_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.branches b
    WHERE b.id = p_branch_id AND b.business_id = p_business_id
  ) THEN
    RETURN FALSE;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.staff_branch_access sba
    WHERE sba.business_id = p_business_id
      AND sba.user_id = v_uid
      AND sba.can_view = TRUE
  ) INTO v_has_explicit_access;

  IF v_has_explicit_access THEN
    IF p_branch_id IS NULL THEN
      SELECT COUNT(*) INTO v_branch_count
      FROM public.staff_branch_access sba
      WHERE sba.business_id = p_business_id
        AND sba.user_id = v_uid
        AND sba.can_view = TRUE;
      RETURN v_branch_count > 1;
    END IF;
    RETURN EXISTS (
      SELECT 1 FROM public.staff_branch_access sba
      WHERE sba.business_id = p_business_id
        AND sba.user_id = v_uid
        AND sba.branch_id = p_branch_id
        AND sba.can_view = TRUE
    );
  END IF;

  SELECT e.branch_id INTO v_assigned_branch
  FROM public.employees e
  WHERE e.business_id = p_business_id
    AND e.user_id = v_uid
    AND e.account_status = 'active'
  LIMIT 1;

  IF v_assigned_branch IS NULL THEN
    SELECT bu.branch_id INTO v_assigned_branch
    FROM public.business_users bu
    WHERE bu.business_id = p_business_id
      AND bu.user_id = v_uid
      AND COALESCE(bu.status, 'active') = 'active'
    LIMIT 1;
  END IF;

  IF v_assigned_branch IS NULL THEN
    RETURN TRUE;
  END IF;

  RETURN p_branch_id IS NOT NULL AND v_assigned_branch = p_branch_id;
END;
$$;

REVOKE ALL ON FUNCTION public.is_caller_authorized_for_branch(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_caller_authorized_for_branch(UUID, UUID) TO authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 5. Sanitized Session JSON Helper (Never leaks token hashes)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public._serialize_pos_pairing_session(
  p_session public.pos_scanner_pairing_sessions,
  p_business_name TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE sql
STABLE
AS $$
  SELECT jsonb_build_object(
    'id', p_session.id,
    'business_id', p_session.business_id,
    'business_name', p_business_name,
    'branch_id', p_session.branch_id,
    'branch_name', p_session.branch_name,
    'pos_session_id', p_session.pos_session_id,
    'pc_user_id', p_session.pc_user_id,
    'pc_device_label', p_session.pc_device_label,
    'status', p_session.status,
    'claimed_at', p_session.claimed_at,
    'phone_user_id', p_session.phone_user_id,
    'phone_device_label', p_session.phone_device_label,
    'qr_expires_at', p_session.qr_expires_at,
    'session_expires_at', p_session.session_expires_at,
    'expires_at', p_session.expires_at,
    'last_heartbeat_at', p_session.last_heartbeat_at,
    'last_activity_at', p_session.last_activity_at,
    'revoked_reason', p_session.revoked_reason,
    'created_at', p_session.created_at,
    'updated_at', p_session.updated_at
  );
$$;

-- ----------------------------------------------------------------------------
-- 6. RPC: Create Cryptographic Single-Use Short-Lived Pairing Session (PC POS)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_pos_pairing_session(
  p_business_id UUID,
  p_branch_id UUID DEFAULT NULL,
  p_pos_session_id TEXT DEFAULT NULL,
  p_device_label TEXT DEFAULT 'PC POS',
  p_ttl_seconds INTEGER DEFAULT 120
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_biz_name TEXT := '';
  v_branch_name TEXT := 'All Branches';
  v_pos_session TEXT;
  v_ttl INTEGER;
  v_raw_token TEXT;
  v_token_hash TEXT;
  v_qr_expires TIMESTAMPTZ;
  v_session_expires TIMESTAMPTZ;
  v_row public.pos_scanner_pairing_sessions;
BEGIN
  PERFORM public.assert_caller_business_permission(p_business_id, 'pos_new_sale', 'create', TRUE);

  IF NOT public.is_caller_authorized_for_branch(p_business_id, p_branch_id) THEN
    RAISE EXCEPTION 'Access denied: you are not authorized to pair a scanner for this branch.';
  END IF;

  SELECT name INTO v_biz_name
  FROM public.businesses
  WHERE id = p_business_id;

  IF p_branch_id IS NOT NULL THEN
    SELECT name INTO v_branch_name
    FROM public.branches
    WHERE id = p_branch_id AND business_id = p_business_id;
    IF v_branch_name IS NULL THEN
      RAISE EXCEPTION 'Selected branch does not belong to this business.';
    END IF;
  END IF;

  v_pos_session := COALESCE(NULLIF(BTRIM(p_pos_session_id), ''), 'POS-' || SUBSTRING(gen_random_uuid()::TEXT, 1, 8));
  v_ttl := LEAST(300, GREATEST(60, COALESCE(p_ttl_seconds, 120)));

  -- Revoke any prior active pairing sessions for this PC user + POS session
  UPDATE public.pos_scanner_pairing_sessions
  SET
    status = 'revoked',
    revoked_reason = 'superseded',
    updated_at = NOW()
  WHERE business_id = p_business_id
    AND pc_user_id = v_uid
    AND status IN ('waiting', 'connected')
    AND (pos_session_id = v_pos_session OR status = 'waiting');

  -- 192-bit cryptographic random token (never stored in plaintext)
  v_raw_token := encode(gen_random_bytes(24), 'hex');
  v_token_hash := encode(digest(v_raw_token, 'sha256'), 'hex');
  v_qr_expires := NOW() + make_interval(secs => v_ttl);
  v_session_expires := NOW() + INTERVAL '4 hours';

  INSERT INTO public.pos_scanner_pairing_sessions (
    business_id,
    branch_id,
    branch_name,
    pos_session_id,
    pc_user_id,
    pc_device_label,
    pairing_token_hash,
    status,
    qr_expires_at,
    session_expires_at,
    expires_at
  ) VALUES (
    p_business_id,
    p_branch_id,
    COALESCE(v_branch_name, 'Main Branch'),
    v_pos_session,
    v_uid,
    COALESCE(NULLIF(BTRIM(p_device_label), ''), 'PC POS'),
    v_token_hash,
    'waiting',
    v_qr_expires,
    v_session_expires,
    v_qr_expires
  )
  RETURNING * INTO v_row;

  RETURN jsonb_build_object(
    'session', public._serialize_pos_pairing_session(v_row, v_biz_name),
    'raw_token', v_raw_token,
    'qr_payload', 'PROTIVA:PAIR:' || v_raw_token
  );
END;
$$;

REVOKE ALL ON FUNCTION public.create_pos_pairing_session(UUID, UUID, TEXT, TEXT, INTEGER) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_pos_pairing_session(UUID, UUID, TEXT, TEXT, INTEGER) TO authenticated;

-- ----------------------------------------------------------------------------
-- 7. RPC: Claim Single-Use Pairing Session (Mobile Device — Server-Authoritative)
--    Notice: Does NOT trust client-supplied business_id or branch_id!
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.claim_pos_pairing_session(
  p_raw_token TEXT,
  p_device_label TEXT DEFAULT 'Mobile Phone'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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

  -- Single-use / Replay protection
  IF v_row.claimed_at IS NOT NULL OR v_row.status <> 'waiting' THEN
    RAISE EXCEPTION 'This pairing QR code has already been used or closed. Generate a new QR code on PC POS.';
  END IF;

  -- Expiration validation
  IF v_row.qr_expires_at < NOW() THEN
    UPDATE public.pos_scanner_pairing_sessions
    SET status = 'expired',
        revoked_reason = 'qr_expired',
        updated_at = NOW()
    WHERE id = v_row.id;
    RAISE EXCEPTION 'Pairing QR code has expired. Please generate a new QR code on PC POS.';
  END IF;

  -- Server-side tenant, RBAC & branch authorization checks for the mobile user
  PERFORM public.assert_caller_business_permission(v_row.business_id, 'pos_new_sale', 'create', TRUE);

  IF NOT public.is_caller_authorized_for_branch(v_row.business_id, v_row.branch_id) THEN
    RAISE EXCEPTION 'Access denied: your account is not authorized for the PC POS branch (%).', v_row.branch_name;
  END IF;

  v_new_session_exp := NOW() + INTERVAL '4 hours';

  UPDATE public.pos_scanner_pairing_sessions
  SET status = 'connected',
      claimed_at = NOW(),
      phone_user_id = v_uid,
      phone_device_label = COALESCE(NULLIF(BTRIM(p_device_label), ''), 'Mobile Phone'),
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
GRANT EXECUTE ON FUNCTION public.claim_pos_pairing_session(TEXT, TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- 8. RPC: Publish Idempotent Scan Event (Mobile -> PC POS)
-- ----------------------------------------------------------------------------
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
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session public.pos_scanner_pairing_sessions;
  v_event public.pos_scanner_events;
  v_clean_event_id TEXT := BTRIM(COALESCE(p_event_id, ''));
  v_clean_code TEXT := BTRIM(COALESCE(p_scanned_code, ''));
  v_dedup BOOLEAN := FALSE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF v_clean_event_id = '' OR v_clean_code = '' THEN
    RAISE EXCEPTION 'Event ID and scanned barcode are required.';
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

  PERFORM public.assert_caller_business_permission(v_session.business_id, 'pos_new_sale', 'create', TRUE);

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
GRANT EXECUTE ON FUNCTION public.publish_pos_scan_event(UUID, TEXT, TEXT, UUID, UUID) TO authenticated;

-- ----------------------------------------------------------------------------
-- 9. RPC: Acknowledge / Reject Scan Event (PC POS -> Mobile)
-- ----------------------------------------------------------------------------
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
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session public.pos_scanner_pairing_sessions;
  v_event public.pos_scanner_events;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  IF p_status NOT IN ('acknowledged', 'rejected') THEN
    RAISE EXCEPTION 'Invalid acknowledgement status.';
  END IF;

  SELECT * INTO v_session
  FROM public.pos_scanner_pairing_sessions
  WHERE id = p_pairing_session_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pairing session not found.';
  END IF;

  IF v_session.pc_user_id IS DISTINCT FROM v_uid AND NOT public.is_business_owner_or_admin(v_session.business_id) THEN
    RAISE EXCEPTION 'Access denied: only the paired PC POS operator can acknowledge events.';
  END IF;

  PERFORM public.assert_caller_business_permission(v_session.business_id, 'pos_new_sale', 'create', TRUE);

  UPDATE public.pos_scanner_events
  SET status = p_status,
      ack_product_name = p_product_name,
      ack_variant_label = p_variant_label,
      ack_quantity_in_cart = p_quantity_in_cart,
      ack_message = p_message,
      ack_by_user_id = v_uid,
      ack_at = NOW()
  WHERE pairing_session_id = p_pairing_session_id
    AND event_id = p_event_id
  RETURNING * INTO v_event;

  UPDATE public.pos_scanner_pairing_sessions
  SET last_heartbeat_at = NOW(),
      last_activity_at = NOW(),
      updated_at = NOW()
  WHERE id = v_session.id;

  RETURN jsonb_build_object('event', CASE WHEN v_event.id IS NOT NULL THEN to_jsonb(v_event) ELSE NULL END);
END;
$$;

REVOKE ALL ON FUNCTION public.acknowledge_pos_scan_event(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.acknowledge_pos_scan_event(UUID, TEXT, TEXT, TEXT, TEXT, NUMERIC, TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- 10. RPC: Heartbeat, State Sync & Disconnect / Revoke
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.heartbeat_pos_pairing_session(
  p_pairing_session_id UUID
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session public.pos_scanner_pairing_sessions;
  v_biz_name TEXT := '';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT * INTO v_session
  FROM public.pos_scanner_pairing_sessions
  WHERE id = p_pairing_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pairing session not found.';
  END IF;

  IF v_session.pc_user_id IS DISTINCT FROM v_uid
     AND v_session.phone_user_id IS DISTINCT FROM v_uid
     AND NOT public.is_business_owner_or_admin(v_session.business_id) THEN
    RAISE EXCEPTION 'Access denied.';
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
GRANT EXECUTE ON FUNCTION public.heartbeat_pos_pairing_session(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.disconnect_pos_pairing_session(
  p_pairing_session_id UUID,
  p_reason TEXT DEFAULT 'user_disconnected'
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_uid UUID := auth.uid();
  v_session public.pos_scanner_pairing_sessions;
  v_next_status TEXT;
  v_biz_name TEXT := '';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Authentication required.';
  END IF;

  SELECT * INTO v_session
  FROM public.pos_scanner_pairing_sessions
  WHERE id = p_pairing_session_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('session', NULL);
  END IF;

  IF v_session.pc_user_id IS DISTINCT FROM v_uid
     AND v_session.phone_user_id IS DISTINCT FROM v_uid
     AND NOT public.is_business_owner_or_admin(v_session.business_id) THEN
    RAISE EXCEPTION 'Access denied.';
  END IF;

  v_next_status := CASE
    WHEN p_reason IN ('qr_expired', 'session_expired', 'expired') THEN 'expired'
    WHEN p_reason IN ('branch_changed', 'pos_closed', 'cancelled', 'revoked') THEN 'revoked'
    ELSE 'disconnected'
  END;

  IF v_session.status IN ('waiting', 'connected') THEN
    UPDATE public.pos_scanner_pairing_sessions
    SET status = v_next_status,
        revoked_reason = COALESCE(NULLIF(BTRIM(p_reason), ''), 'user_disconnected'),
        updated_at = NOW()
    WHERE id = v_session.id
    RETURNING * INTO v_session;
  END IF;

  SELECT name INTO v_biz_name FROM public.businesses WHERE id = v_session.business_id;
  RETURN jsonb_build_object('session', public._serialize_pos_pairing_session(v_session, v_biz_name));
END;
$$;

REVOKE ALL ON FUNCTION public.disconnect_pos_pairing_session(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.disconnect_pos_pairing_session(UUID, TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- 11. Add New Tables to Supabase Realtime Publication
-- ----------------------------------------------------------------------------
ALTER TABLE public.pos_scanner_pairing_sessions REPLICA IDENTITY FULL;
ALTER TABLE public.pos_scanner_events REPLICA IDENTITY FULL;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'pos_scanner_pairing_sessions'
      ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.pos_scanner_pairing_sessions;
      END IF;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;

    BEGIN
      IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'pos_scanner_events'
      ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.pos_scanner_events;
      END IF;
    EXCEPTION WHEN duplicate_object THEN NULL;
    END;
  END IF;
END $$;
