import type { RealtimeChannel } from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import {
  buildPairingQrPayload,
  ScanEventAckStatus,
  WirelessPairingSession,
  WirelessScanEvent,
} from '../utils/wirelessPairingProtocol';

function mapDbSession(row: any): WirelessPairingSession {
  return {
    id: String(row.id),
    businessId: String(row.business_id),
    businessName: row.business_name ?? null,
    branchId: row.branch_id ? String(row.branch_id) : null,
    branchName: String(row.branch_name || 'Main Branch'),
    posSessionId: String(row.pos_session_id || ''),
    pcUserId: String(row.pc_user_id),
    pcDeviceLabel: String(row.pc_device_label || 'PC POS'),
    status: row.status,
    claimedAt: row.claimed_at || null,
    phoneUserId: row.phone_user_id ? String(row.phone_user_id) : null,
    phoneDeviceLabel: row.phone_device_label || null,
    qrExpiresAt: String(row.qr_expires_at),
    sessionExpiresAt: String(row.session_expires_at),
    expiresAt: String(row.expires_at),
    lastHeartbeatAt: String(row.last_heartbeat_at || row.updated_at || row.created_at),
    lastActivityAt: String(row.last_activity_at || row.updated_at || row.created_at),
    revokedReason: row.revoked_reason || null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at || row.created_at),
  };
}

function mapDbEvent(row: any): WirelessScanEvent {
  return {
    id: row.id ? String(row.id) : undefined,
    pairingSessionId: String(row.pairing_session_id),
    businessId: String(row.business_id),
    branchId: row.branch_id ? String(row.branch_id) : null,
    eventId: String(row.event_id),
    senderUserId: String(row.sender_user_id),
    scannedCode: String(row.scanned_code),
    resolvedProductId: row.resolved_product_id ? String(row.resolved_product_id) : null,
    resolvedVariantId: row.resolved_variant_id ? String(row.resolved_variant_id) : null,
    status: (row.status || 'pending') as ScanEventAckStatus,
    ackProductName: row.ack_product_name || null,
    ackVariantLabel: row.ack_variant_label || null,
    ackQuantityInCart:
      row.ack_quantity_in_cart !== null && row.ack_quantity_in_cart !== undefined
        ? Number(row.ack_quantity_in_cart)
        : null,
    ackMessage: row.ack_message || null,
    ackAt: row.ack_at || null,
    createdAt: String(row.created_at || new Date().toISOString()),
  };
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isValidUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

function formatWirelessRpcError(error: { code?: string; message?: string } | null | undefined, fallback: string): Error {
  const rawMessage = String(error?.message || fallback).trim();
  const code = String(error?.code || '').trim().toUpperCase();
  const isMissingSchemaObject =
    code === 'PGRST202' ||
    code === 'PGRST205' ||
    rawMessage.includes('schema cache') ||
    rawMessage.includes('Could not find the function public.create_pos_pairing_session');

  if (isMissingSchemaObject) {
    return new Error(
      `${rawMessage} — Database migration required: run supabase/migrations/20261211_corrective_wireless_pos_rls_schema_and_ownership.sql in your Supabase SQL Editor and reload the schema cache.`
    );
  }
  return new Error(rawMessage || fallback);
}

function assertCloudReady(): void {
  if (!isSupabaseConfigured) {
    throw new Error(
      'Wireless Phone-to-PC scanning requires an active cloud workspace connection.'
    );
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error('You appear to be offline. Connect to the internet to pair devices.');
  }
}

export interface CreatedPairingSessionResult {
  session: WirelessPairingSession;
  rawToken: string;
  qrPayload: string;
}

export const wirelessScannerService = {
  async createPairingSession(params: {
    businessId: string;
    branchId: string | null;
    posSessionId: string;
    deviceLabel: string;
    ttlSeconds?: number;
  }): Promise<CreatedPairingSessionResult> {
    assertCloudReady();

    const cleanBusinessId = String(params.businessId || '').trim();
    if (!isValidUuid(cleanBusinessId)) {
      throw new Error('Invalid or missing business workspace ID for wireless scanner pairing.');
    }

    const rawBranch = params.branchId ? String(params.branchId).trim() : '';
    let cleanBranchId: string | null = null;
    if (rawBranch && rawBranch !== 'all') {
      if (!isValidUuid(rawBranch)) {
        throw new Error('Invalid branch ID selected for wireless scanner pairing.');
      }
      cleanBranchId = rawBranch;
    }

    const cleanPosSessionId = String(params.posSessionId || '').trim() || null;
    const cleanDeviceLabel = String(params.deviceLabel || '').trim() || 'PC POS';
    const rawTtl = Number(params.ttlSeconds ?? 120);
    const cleanTtlSeconds = Number.isFinite(rawTtl)
      ? Math.max(60, Math.min(300, Math.round(rawTtl)))
      : 120;

    const { data, error } = await supabase.rpc('create_pos_pairing_session', {
      p_business_id: cleanBusinessId,
      p_branch_id: cleanBranchId,
      p_pos_session_id: cleanPosSessionId,
      p_device_label: cleanDeviceLabel,
      p_ttl_seconds: cleanTtlSeconds,
    });

    if (error) {
      throw formatWirelessRpcError(error, 'Failed to create wireless pairing session.');
    }

    const sessionRow = data?.session;
    const rawToken = String(data?.raw_token || '');
    if (!sessionRow || !rawToken) {
      throw new Error('Server returned an incomplete pairing session.');
    }

    const origin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : undefined;

    return {
      session: mapDbSession(sessionRow),
      rawToken,
      qrPayload: buildPairingQrPayload(rawToken, origin),
    };
  },

  async claimPairingSession(params: {
    rawToken: string;
    deviceLabel: string;
  }): Promise<WirelessPairingSession> {
    assertCloudReady();

    const cleanToken = String(params.rawToken || '').trim();
    if (!cleanToken) {
      throw new Error('Pairing QR token is required.');
    }

    const { data, error } = await supabase.rpc('claim_pos_pairing_session', {
      p_raw_token: cleanToken,
      p_device_label: String(params.deviceLabel || '').trim() || 'Mobile Phone',
    });

    if (error) {
      throw formatWirelessRpcError(error, 'Failed to pair with PC POS.');
    }

    if (!data?.session) {
      throw new Error('Pairing failed: session details were not returned.');
    }

    return mapDbSession(data.session);
  },

  async publishScanEvent(params: {
    pairingSessionId: string;
    eventId: string;
    scannedCode: string;
    resolvedProductId?: string | null;
    resolvedVariantId?: string | null;
  }): Promise<{ event: WirelessScanEvent; deduplicated: boolean }> {
    assertCloudReady();

    if (!isValidUuid(params.pairingSessionId)) {
      throw new Error('Invalid pairing session ID.');
    }

    const { data, error } = await supabase.rpc('publish_pos_scan_event', {
      p_pairing_session_id: params.pairingSessionId.trim(),
      p_event_id: String(params.eventId || '').trim(),
      p_scanned_code: String(params.scannedCode || '').trim(),
      p_resolved_product_id: isValidUuid(params.resolvedProductId)
        ? params.resolvedProductId.trim()
        : null,
      p_resolved_variant_id: isValidUuid(params.resolvedVariantId)
        ? params.resolvedVariantId.trim()
        : null,
    });

    if (error) {
      throw formatWirelessRpcError(error, 'Failed to send scanned barcode to PC POS.');
    }

    if (!data?.event) {
      throw new Error('Server did not confirm scan event creation.');
    }

    return {
      event: mapDbEvent(data.event),
      deduplicated: Boolean(data.deduplicated),
    };
  },

  async acknowledgeScanEvent(params: {
    pairingSessionId: string;
    eventId: string;
    status: 'acknowledged' | 'rejected';
    productName?: string | null;
    variantLabel?: string | null;
    quantityInCart?: number | null;
    message?: string | null;
  }): Promise<WirelessScanEvent | null> {
    if (!isSupabaseConfigured || !isValidUuid(params.pairingSessionId)) return null;

    const { data, error } = await supabase.rpc('acknowledge_pos_scan_event', {
      p_pairing_session_id: params.pairingSessionId.trim(),
      p_event_id: String(params.eventId || '').trim(),
      p_status: params.status,
      p_product_name: params.productName ?? null,
      p_variant_label: params.variantLabel ?? null,
      p_quantity_in_cart: params.quantityInCart ?? null,
      p_message: params.message ?? null,
    });

    if (error) {
      console.warn('[WirelessScanner] Acknowledge RPC failed:', error.message);
      return null;
    }

    return data?.event ? mapDbEvent(data.event) : null;
  },

  async heartbeatSession(pairingSessionId: string): Promise<WirelessPairingSession | null> {
    if (!isSupabaseConfigured || !isValidUuid(pairingSessionId)) return null;

    const { data, error } = await supabase.rpc('heartbeat_pos_pairing_session', {
      p_pairing_session_id: pairingSessionId.trim(),
    });

    if (error) {
      return null;
    }

    return data?.session ? mapDbSession(data.session) : null;
  },

  async disconnectSession(
    pairingSessionId: string,
    reason: string = 'user_disconnected'
  ): Promise<WirelessPairingSession | null> {
    if (!isSupabaseConfigured || !isValidUuid(pairingSessionId)) return null;

    const { data, error } = await supabase.rpc('disconnect_pos_pairing_session', {
      p_pairing_session_id: pairingSessionId.trim(),
      p_reason: reason,
    });

    if (error) {
      console.warn('[WirelessScanner] Disconnect RPC failed:', error.message);
      return null;
    }

    return data?.session ? mapDbSession(data.session) : null;
  },

  async fetchSessionSnapshot(pairingSessionId: string): Promise<{
    session: WirelessPairingSession | null;
    events: WirelessScanEvent[];
  }> {
    if (!isSupabaseConfigured || !pairingSessionId) {
      return { session: null, events: [] };
    }

    const [sessionRes, eventsRes] = await Promise.all([
      supabase
        .from('pos_scanner_pairing_sessions')
        .select('*')
        .eq('id', pairingSessionId)
        .maybeSingle(),
      supabase
        .from('pos_scanner_events')
        .select('*')
        .eq('pairing_session_id', pairingSessionId)
        .order('created_at', { ascending: true })
        .limit(100),
    ]);

    return {
      session: sessionRes.data ? mapDbSession(sessionRes.data) : null,
      events: Array.isArray(eventsRes.data) ? eventsRes.data.map(mapDbEvent) : [],
    };
  },

  /**
   * Opens a dual-path Realtime channel combining low-latency Broadcast messages
   * with durable Postgres Changes + automatic catch-up snapshot fetch on subscribe/reconnect.
   */
  subscribeToPairingChannel(params: {
    pairingSessionId: string;
    onSessionUpdate: (session: WirelessPairingSession) => void;
    onScanEvent: (event: WirelessScanEvent) => void;
    onChannelStatus?: (status: string) => void;
  }): {
    sendBroadcastScan: (event: WirelessScanEvent) => Promise<void>;
    sendBroadcastAck: (event: WirelessScanEvent) => Promise<void>;
    sendBroadcastSessionState: (session: WirelessPairingSession) => Promise<void>;
    unsubscribe: () => void;
  } {
    const channelName = `pos-wireless-pairing:${params.pairingSessionId}`;
    let disposed = false;
    let channel: RealtimeChannel | null = null;

    const runCatchupSnapshot = async () => {
      try {
        const snapshot = await wirelessScannerService.fetchSessionSnapshot(params.pairingSessionId);
        if (disposed) return;
        if (snapshot.session) {
          params.onSessionUpdate(snapshot.session);
        }
        snapshot.events.forEach(ev => {
          params.onScanEvent(ev);
        });
      } catch {
        // Silent recovery guard
      }
    };

    channel = supabase
      .channel(channelName, {
        config: {
          broadcast: { self: false },
        },
      })
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'pos_scanner_pairing_sessions',
          filter: `id=eq.${params.pairingSessionId}`,
        },
        payload => {
          if (disposed) return;
          if (payload.new) {
            params.onSessionUpdate(mapDbSession(payload.new));
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'pos_scanner_events',
          filter: `pairing_session_id=eq.${params.pairingSessionId}`,
        },
        payload => {
          if (disposed) return;
          if (payload.new) {
            params.onScanEvent(mapDbEvent(payload.new));
          }
        }
      )
      .on('broadcast', { event: 'scan_event' }, ({ payload }) => {
        if (disposed || !payload) return;
        params.onScanEvent(payload as WirelessScanEvent);
      })
      .on('broadcast', { event: 'scan_ack' }, ({ payload }) => {
        if (disposed || !payload) return;
        params.onScanEvent(payload as WirelessScanEvent);
      })
      .on('broadcast', { event: 'session_state' }, ({ payload }) => {
        if (disposed || !payload) return;
        params.onSessionUpdate(payload as WirelessPairingSession);
      })
      .subscribe(status => {
        if (disposed) return;
        params.onChannelStatus?.(status);
        if (status === 'SUBSCRIBED') {
          void runCatchupSnapshot();
        }
      });

    return {
      async sendBroadcastScan(event: WirelessScanEvent) {
        if (!channel || disposed) return;
        await channel
          .send({
            type: 'broadcast',
            event: 'scan_event',
            payload: event,
          })
          .catch(() => {});
      },
      async sendBroadcastAck(event: WirelessScanEvent) {
        if (!channel || disposed) return;
        await channel
          .send({
            type: 'broadcast',
            event: 'scan_ack',
            payload: event,
          })
          .catch(() => {});
      },
      async sendBroadcastSessionState(session: WirelessPairingSession) {
        if (!channel || disposed) return;
        await channel
          .send({
            type: 'broadcast',
            event: 'session_state',
            payload: session,
          })
          .catch(() => {});
      },
      unsubscribe() {
        disposed = true;
        if (channel) {
          supabase.removeChannel(channel).catch(() => {});
          channel = null;
        }
      },
    };
  },
};
