export type PairingSessionStatus =
  | 'waiting'
  | 'connected'
  | 'disconnected'
  | 'expired'
  | 'revoked';

export type PairingUiState =
  | 'waiting'
  | 'connecting'
  | 'connected'
  | 'product_received'
  | 'disconnected'
  | 'expired';

export interface WirelessPairingSession {
  id: string;
  businessId: string;
  businessName?: string | null;
  branchId: string | null;
  branchName: string;
  posSessionId: string;
  pcUserId: string;
  pcDeviceLabel: string;
  status: PairingSessionStatus;
  claimedAt: string | null;
  phoneUserId: string | null;
  phoneDeviceLabel: string | null;
  qrExpiresAt: string;
  sessionExpiresAt: string;
  expiresAt: string;
  lastHeartbeatAt: string;
  lastActivityAt: string;
  revokedReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export type ScanEventAckStatus = 'pending' | 'acknowledged' | 'rejected';

export interface WirelessScanEvent {
  id?: string;
  pairingSessionId: string;
  businessId: string;
  branchId: string | null;
  eventId: string;
  senderUserId: string;
  scannedCode: string;
  resolvedProductId?: string | null;
  resolvedVariantId?: string | null;
  status: ScanEventAckStatus;
  ackProductName?: string | null;
  ackVariantLabel?: string | null;
  ackQuantityInCart?: number | null;
  ackMessage?: string | null;
  ackAt?: string | null;
  createdAt: string;
}

export type ParsedPairingQrResult =
  | {
      valid: true;
      token: string;
      format: 'protiva_prefix' | 'url_param' | 'raw_hex';
    }
  | {
      valid: false;
      reason: string;
    };

const HEX_TOKEN_REGEX = /^[0-9a-f]{32,128}$/i;

/**
 * Generates a cryptographically secure random ID using Web Crypto when available.
 */
export function generateCryptographicHex(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    throw new Error('Cryptographically secure random generator is unavailable in this environment.');
  }
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

export function createPairingEventId(): string {
  if (typeof globalThis !== 'undefined' && typeof globalThis.crypto?.randomUUID === 'function') {
    return `evt-${globalThis.crypto.randomUUID()}`;
  }
  return `evt-${generateCryptographicHex(16)}`;
}

export function createPosSessionInstanceId(): string {
  return `POS-${generateCryptographicHex(4).toUpperCase()}`;
}

/**
 * Encodes a pairing token into a compact QR payload.
 * Uses deep-link URL when a valid http(s) origin is provided so both the in-app scanner
 * and native mobile camera work seamlessly after authentication; falls back to PROTIVA:PAIR:.
 */
export function buildPairingQrPayload(rawToken: string, appOrigin?: string): string {
  const cleanToken = (rawToken || '').trim().toLowerCase();
  if (!HEX_TOKEN_REGEX.test(cleanToken)) {
    throw new Error('Invalid pairing token format.');
  }
  const cleanOrigin = (appOrigin || '').trim().replace(/\/+$/, '');
  if (cleanOrigin && /^https?:\/\//i.test(cleanOrigin)) {
    return `${cleanOrigin}/?pair=${cleanToken}`;
  }
  return `PROTIVA:PAIR:${cleanToken}`;
}

/**
 * Parses and validates any scanned pairing QR payload or manually entered pairing token.
 */
export function parsePairingQrPayload(rawInput: string): ParsedPairingQrResult {
  const trimmed = (rawInput || '').trim();
  if (!trimmed) {
    return { valid: false, reason: 'Empty pairing QR payload.' };
  }

  // 1. PROTIVA:PAIR:<token>
  if (/^PROTIVA:PAIR:/i.test(trimmed)) {
    const token = trimmed.slice('PROTIVA:PAIR:'.length).trim().toLowerCase();
    if (!HEX_TOKEN_REGEX.test(token)) {
      return { valid: false, reason: 'Malformed PROTIVA pairing token.' };
    }
    return { valid: true, token, format: 'protiva_prefix' };
  }

  // 2. URL with ?pair=<token>
  if (/^https?:\/\//i.test(trimmed) || trimmed.includes('pair=')) {
    try {
      const normalizedUrl = /^https?:\/\//i.test(trimmed)
        ? trimmed
        : `https://protiva.local/${trimmed.replace(/^\/*/, '')}`;
      const parsed = new URL(normalizedUrl);
      const pairParam = (parsed.searchParams.get('pair') || '').trim().toLowerCase();
      if (!HEX_TOKEN_REGEX.test(pairParam)) {
        return { valid: false, reason: 'Pairing link does not contain a valid token.' };
      }
      return { valid: true, token: pairParam, format: 'url_param' };
    } catch {
      return { valid: false, reason: 'Invalid pairing URL format.' };
    }
  }

  // 3. Raw cryptographic hex token pasted manually
  const lower = trimmed.toLowerCase();
  if (HEX_TOKEN_REGEX.test(lower)) {
    return { valid: true, token: lower, format: 'raw_hex' };
  }

  return {
    valid: false,
    reason: 'Scanned code is not a valid PROTIVA PC POS pairing QR.',
  };
}

export function isPairingSessionExpired(
  session: Pick<WirelessPairingSession, 'status' | 'qrExpiresAt' | 'sessionExpiresAt'>,
  nowMs: number = Date.now()
): boolean {
  if (session.status === 'expired') return true;
  if (session.status === 'waiting') {
    const qrExpMs = Date.parse(session.qrExpiresAt);
    return Number.isFinite(qrExpMs) && nowMs >= qrExpMs;
  }
  if (session.status === 'connected') {
    const sessExpMs = Date.parse(session.sessionExpiresAt);
    return Number.isFinite(sessExpMs) && nowMs >= sessExpMs;
  }
  return false;
}

export function getPairingCountdownSeconds(
  session: Pick<WirelessPairingSession, 'status' | 'qrExpiresAt' | 'expiresAt'>,
  nowMs: number = Date.now()
): number {
  const deadline = session.status === 'waiting' ? session.qrExpiresAt : session.expiresAt;
  const deadlineMs = Date.parse(deadline);
  if (!Number.isFinite(deadlineMs)) return 0;
  return Math.max(0, Math.ceil((deadlineMs - nowMs) / 1000));
}

export function formatCountdownClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Bounded event ID deduplicator ensuring each scan event is processed at most once
 * across dual Broadcast + Postgres Changes + reconnect catch-up streams.
 */
export function createScanEventDeduplicator(maxEntries = 500) {
  const seen = new Set<string>();

  return {
    has(eventId: string): boolean {
      const clean = (eventId || '').trim();
      return clean ? seen.has(clean) : false;
    },
    markIfNew(eventId: string): boolean {
      const clean = (eventId || '').trim();
      if (!clean || seen.has(clean)) {
        return false;
      }
      if (seen.size >= maxEntries) {
        const oldest = seen.values().next().value;
        if (oldest !== undefined) {
          seen.delete(oldest);
        }
      }
      seen.add(clean);
      return true;
    },
    clear(): void {
      seen.clear();
    },
    size(): number {
      return seen.size;
    },
  };
}

export function getPairingStatusLabel(
  state: PairingUiState,
  bi: (en: string, bn: string) => string
): string {
  switch (state) {
    case 'waiting':
      return bi('Waiting for Phone', 'ফোনের অপেক্ষায়');
    case 'connecting':
      return bi('Connecting', 'সংযুক্ত হচ্ছে');
    case 'connected':
      return bi('Phone Connected', 'ফোন সংযুক্ত');
    case 'product_received':
      return bi('Product Received', 'পণ্য পাওয়া গেছে');
    case 'disconnected':
      return bi('Phone Disconnected', 'ফোন বিচ্ছিন্ন');
    case 'expired':
      return bi('Session Expired', 'সেশনের মেয়াদ শেষ');
    default:
      return bi('Waiting for Phone', 'ফোনের অপেক্ষায়');
  }
}

export function resolveDeviceLabel(kind: 'pc' | 'phone'): string {
  if (typeof navigator === 'undefined') {
    return kind === 'pc' ? 'PC POS' : 'Mobile Phone';
  }
  const ua = navigator.userAgent || '';
  if (kind === 'phone') {
    if (/iPhone/i.test(ua)) return 'iPhone Scanner';
    if (/iPad/i.test(ua)) return 'iPad Scanner';
    if (/Android/i.test(ua)) return 'Android Phone';
    return 'Mobile Phone';
  }
  if (/Windows/i.test(ua)) return 'Windows PC POS';
  if (/Macintosh|Mac OS/i.test(ua)) return 'Mac POS';
  if (/Linux/i.test(ua)) return 'Linux PC POS';
  return 'Desktop PC POS';
}
