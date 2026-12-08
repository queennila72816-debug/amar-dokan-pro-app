import {
  BluetoothCharacterEncoding,
  BluetoothLabelCalibration,
  BluetoothPaperWidthMm,
  BluetoothPrintJobRecord,
  BluetoothPrinterDevice,
  BluetoothPrinterProtocol,
  BranchBluetoothPrinterPreferences,
} from '../types';

export const KNOWN_BLE_PRINTER_SERVICES: string[] = [
  '000018f0-0000-1000-8000-00805f9b34fb', // Standard BLE thermal printer service
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2', // Common Xprinter / Rongta / Gprinter BLE UART
  '49535343-fe7d-4ae5-8fa9-9fafd205e455', // Microchip/ISSC Transparent UART
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e', // Nordic UART Service (NUS)
  '0000ff00-0000-1000-8000-00805f9b34fb', // Generic thermal printer BLE service
  '0000ae30-0000-1000-8000-00805f9b34fb', // Portable mini thermal BLE service
  '0000ffe0-0000-1000-8000-00805f9b34fb', // HM-10 / JDY serial BLE bridge
  '0000fee7-0000-1000-8000-00805f9b34fb', // WeChat/thermal BLE vendor service
];

const PREFERRED_CHAR_UUIDS = new Set([
  '00002af1-0000-1000-8000-00805f9b34fb',
  'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f',
  '49535343-8841-43f4-a8d4-ecbe34729bb3',
  '6e400002-b5a3-f393-e0a9-e50e24dcca9e',
  '0000ff02-0000-1000-8000-00805f9b34fb',
  '0000ae01-0000-1000-8000-00805f9b34fb',
  '0000ffe1-0000-1000-8000-00805f9b34fb',
]);

export type BluetoothConnectionStatus =
  | 'disconnected'
  | 'scanning'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

export interface BluetoothPrinterScope {
  userId?: string | null;
  businessId?: string | null;
  branchId?: string | null;
}

export interface BluetoothEnvironmentCapabilities {
  hasWebBluetooth: boolean;
  hasNativeAndroidBridge: boolean;
  isSecureContext: boolean;
  isIosSafari: boolean;
  bluetoothAdapterAvailable: boolean | null; // null = browser does not expose getAvailability()
  canScan: boolean;
  reasonIfUnavailable?: string;
}

export interface ProtivaNativePrinterBridge {
  isBluetoothEnabled: () => Promise<{ enabled: boolean }>;
  scanPrinters: () => Promise<{
    printers: Array<{
      id: string;
      name: string;
      protocol?: BluetoothPrinterProtocol;
      paperWidthMm?: BluetoothPaperWidthMm;
    }>;
  }>;
  connectPrinter: (args: { id: string }) => Promise<{
    connected: boolean;
    name?: string;
    error?: string;
  }>;
  disconnectPrinter: (args?: { id?: string }) => Promise<{ disconnected: boolean }>;
  writeBytes: (args: { id: string; base64: string }) => Promise<{
    bytesWritten: number;
    error?: string;
  }>;
}

interface WebBluetoothCharacteristicLike {
  uuid: string;
  properties?: {
    write?: boolean;
    writeWithoutResponse?: boolean;
  };
  writeValueWithResponse?: (data: BufferSource) => Promise<void>;
  writeValueWithoutResponse?: (data: BufferSource) => Promise<void>;
  writeValue?: (data: BufferSource) => Promise<void>;
}

interface WebBluetoothServiceLike {
  uuid: string;
  getCharacteristics: () => Promise<WebBluetoothCharacteristicLike[]>;
}

interface WebBluetoothGattServerLike {
  connected: boolean;
  connect: () => Promise<WebBluetoothGattServerLike>;
  disconnect: () => void;
  getPrimaryService: (uuid: string) => Promise<WebBluetoothServiceLike>;
  getPrimaryServices?: () => Promise<WebBluetoothServiceLike[]>;
}

interface WebBluetoothDeviceLike {
  id: string;
  name?: string;
  gatt?: WebBluetoothGattServerLike;
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
}

interface WebBluetoothNavigatorLike {
  requestDevice: (options: {
    acceptAllDevices?: boolean;
    filters?: Array<{ namePrefix?: string; services?: string[] }>;
    optionalServices?: string[];
  }) => Promise<WebBluetoothDeviceLike>;
  getDevices?: () => Promise<WebBluetoothDeviceLike[]>;
  getAvailability?: () => Promise<boolean>;
}

export interface BluetoothServiceSnapshot {
  status: BluetoothConnectionStatus;
  connectedPrinter: BluetoothPrinterDevice | null;
  discoveredPrinters: BluetoothPrinterDevice[];
  lastError: string | null;
  activeJob: BluetoothPrintJobRecord | null;
  recentJobs: BluetoothPrintJobRecord[];
}

const STORAGE_PREFIX = 'PROTIVA_BT_PRINTER_PREFS_V1';

export function buildBluetoothScopeKey(scope: BluetoothPrinterScope): string {
  const u = (scope.userId || 'anon').trim() || 'anon';
  const biz = (scope.businessId || 'default-biz').trim() || 'default-biz';
  const br = (scope.branchId || 'default-branch').trim() || 'default-branch';
  return `${u}::${biz}::${br}`;
}

export function createDefaultBluetoothPreferences(
  scope: BluetoothPrinterScope
): BranchBluetoothPrinterPreferences {
  const userId = (scope.userId || 'anon').trim() || 'anon';
  const businessId = (scope.businessId || 'default-biz').trim() || 'default-biz';
  const branchId = (scope.branchId || 'default-branch').trim() || 'default-branch';
  return {
    scopeKey: buildBluetoothScopeKey(scope),
    userId,
    businessId,
    branchId,
    defaultInvoicePrinterId: null,
    defaultLabelPrinterId: null,
    paperWidthMm: 58,
    protocol: 'escpos',
    labelProtocol: 'tspl',
    printDensity: 8,
    printSpeed: 4,
    printCopies: 1,
    characterEncoding: 'raster',
    autoCut: true,
    includeBusinessLogoOnInvoice: true,
    calibration: {
      offsetXMm: 0,
      offsetYMm: 0,
      gapMm: 2,
    },
    savedPrinters: [],
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Strips any sensitive fields and normalizes printer device descriptors before local persistence.
 * Never persists PINs, passkeys, pairing tokens, or auth credentials.
 */
export function sanitizePrinterDescriptor(
  raw: Partial<BluetoothPrinterDevice>
): BluetoothPrinterDevice | null {
  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!id) return null;
  const name = (typeof raw.name === 'string' ? raw.name.trim() : '') || 'Bluetooth Printer';
  const transport =
    raw.transport === 'capacitor_native_spp' ? 'capacitor_native_spp' : 'web_bluetooth_ble';
  const protocol: BluetoothPrinterProtocol =
    raw.protocol === 'escpos' ||
    raw.protocol === 'tspl' ||
    raw.protocol === 'cpcl' ||
    raw.protocol === 'auto'
      ? raw.protocol
      : 'auto';
  const paperWidthMm: BluetoothPaperWidthMm = raw.paperWidthMm === 80 ? 80 : 58;

  return {
    id,
    name: name.slice(0, 80),
    transport,
    protocol,
    paperWidthMm,
    serviceUuid: typeof raw.serviceUuid === 'string' ? raw.serviceUuid.slice(0, 64) : undefined,
    characteristicUuid:
      typeof raw.characteristicUuid === 'string' ? raw.characteristicUuid.slice(0, 64) : undefined,
    lastConnectedAt:
      typeof raw.lastConnectedAt === 'string' ? raw.lastConnectedAt : undefined,
  };
}

function getSafeStorage(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>): Pick<
  Storage,
  'getItem' | 'setItem' | 'removeItem'
> | null {
  if (storage) return storage;
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export function loadScopedPrinterPreferences(
  scope: BluetoothPrinterScope,
  storageOverride?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
): BranchBluetoothPrinterPreferences {
  const defaults = createDefaultBluetoothPreferences(scope);
  const store = getSafeStorage(storageOverride);
  if (!store) return defaults;

  const storageKey = `${STORAGE_PREFIX}::${defaults.scopeKey}`;
  try {
    const raw = store.getItem(storageKey);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<BranchBluetoothPrinterPreferences>;
    if (!parsed || typeof parsed !== 'object') return defaults;

    // Strict tenant/branch/user ownership check — never mix across businesses/branches/users
    if (
      parsed.scopeKey !== defaults.scopeKey ||
      parsed.userId !== defaults.userId ||
      parsed.businessId !== defaults.businessId ||
      parsed.branchId !== defaults.branchId
    ) {
      return defaults;
    }

    const sanitizedPrinters: BluetoothPrinterDevice[] = Array.isArray(parsed.savedPrinters)
      ? parsed.savedPrinters
          .map(p => sanitizePrinterDescriptor(p))
          .filter((p): p is BluetoothPrinterDevice => Boolean(p))
      : [];

    const validEncodings: BluetoothCharacterEncoding[] = [
      'raster',
      'utf8',
      'cp437',
      'cp858',
      'iso88591',
    ];

    return {
      ...defaults,
      defaultInvoicePrinterId:
        typeof parsed.defaultInvoicePrinterId === 'string'
          ? parsed.defaultInvoicePrinterId
          : null,
      defaultLabelPrinterId:
        typeof parsed.defaultLabelPrinterId === 'string' ? parsed.defaultLabelPrinterId : null,
      paperWidthMm: parsed.paperWidthMm === 80 ? 80 : 58,
      protocol:
        parsed.protocol === 'escpos' ||
        parsed.protocol === 'tspl' ||
        parsed.protocol === 'cpcl' ||
        parsed.protocol === 'auto'
          ? parsed.protocol
          : defaults.protocol,
      labelProtocol:
        parsed.labelProtocol === 'escpos' ||
        parsed.labelProtocol === 'tspl' ||
        parsed.labelProtocol === 'cpcl' ||
        parsed.labelProtocol === 'auto'
          ? parsed.labelProtocol
          : defaults.labelProtocol,
      printDensity: Math.max(1, Math.min(15, Number(parsed.printDensity) || defaults.printDensity)),
      printSpeed: Math.max(1, Math.min(8, Number(parsed.printSpeed) || defaults.printSpeed)),
      printCopies: Math.max(1, Math.min(10, Number(parsed.printCopies) || defaults.printCopies)),
      characterEncoding: validEncodings.includes(
        parsed.characterEncoding as BluetoothCharacterEncoding
      )
        ? (parsed.characterEncoding as BluetoothCharacterEncoding)
        : defaults.characterEncoding,
      autoCut: typeof parsed.autoCut === 'boolean' ? parsed.autoCut : defaults.autoCut,
      includeBusinessLogoOnInvoice:
        typeof parsed.includeBusinessLogoOnInvoice === 'boolean'
          ? parsed.includeBusinessLogoOnInvoice
          : defaults.includeBusinessLogoOnInvoice,
      calibration: {
        offsetXMm: Math.max(-15, Math.min(15, Number(parsed.calibration?.offsetXMm) || 0)),
        offsetYMm: Math.max(-15, Math.min(15, Number(parsed.calibration?.offsetYMm) || 0)),
        gapMm: Math.max(0, Math.min(10, Number(parsed.calibration?.gapMm ?? 2))),
      },
      savedPrinters: sanitizedPrinters.slice(0, 12),
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : defaults.updatedAt,
    };
  } catch {
    return defaults;
  }
}

export function saveScopedPrinterPreferences(
  scope: BluetoothPrinterScope,
  next: Partial<BranchBluetoothPrinterPreferences>,
  storageOverride?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
): BranchBluetoothPrinterPreferences {
  const current = loadScopedPrinterPreferences(scope, storageOverride);
  const sanitizedPrinters = Array.isArray(next.savedPrinters)
    ? next.savedPrinters
        .map(p => sanitizePrinterDescriptor(p))
        .filter((p): p is BluetoothPrinterDevice => Boolean(p))
    : current.savedPrinters;

  const merged: BranchBluetoothPrinterPreferences = {
    ...current,
    ...next,
    scopeKey: current.scopeKey,
    userId: current.userId,
    businessId: current.businessId,
    branchId: current.branchId,
    calibration: {
      offsetXMm: Math.max(
        -15,
        Math.min(15, Number(next.calibration?.offsetXMm ?? current.calibration.offsetXMm) || 0)
      ),
      offsetYMm: Math.max(
        -15,
        Math.min(15, Number(next.calibration?.offsetYMm ?? current.calibration.offsetYMm) || 0)
      ),
      gapMm: Math.max(
        0,
        Math.min(10, Number(next.calibration?.gapMm ?? current.calibration.gapMm) || 0)
      ),
    },
    savedPrinters: sanitizedPrinters.slice(0, 12),
    updatedAt: new Date().toISOString(),
  };

  const store = getSafeStorage(storageOverride);
  if (store) {
    try {
      store.setItem(`${STORAGE_PREFIX}::${merged.scopeKey}`, JSON.stringify(merged));
    } catch {
      // Ignore storage quota errors gracefully
    }
  }
  return merged;
}

export function rememberPrinterInScope(
  scope: BluetoothPrinterScope,
  printer: BluetoothPrinterDevice,
  storageOverride?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
): BranchBluetoothPrinterPreferences {
  const current = loadScopedPrinterPreferences(scope, storageOverride);
  const clean = sanitizePrinterDescriptor({
    ...printer,
    lastConnectedAt: new Date().toISOString(),
  });
  if (!clean) return current;
  const remaining = current.savedPrinters.filter(p => p.id !== clean.id);
  return saveScopedPrinterPreferences(
    scope,
    { savedPrinters: [clean, ...remaining].slice(0, 12) },
    storageOverride
  );
}

// ==================== HARDWARE & BRIDGE HELPERS ====================

function getNativeAndroidBridge(): ProtivaNativePrinterBridge | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    ProtivaAndroidPrinter?: ProtivaNativePrinterBridge;
    Capacitor?: { Plugins?: { ProtivaPrinter?: ProtivaNativePrinterBridge } };
  };
  if (win.ProtivaAndroidPrinter && typeof win.ProtivaAndroidPrinter.scanPrinters === 'function') {
    return win.ProtivaAndroidPrinter;
  }
  if (
    win.Capacitor?.Plugins?.ProtivaPrinter &&
    typeof win.Capacitor.Plugins.ProtivaPrinter.scanPrinters === 'function'
  ) {
    return win.Capacitor.Plugins.ProtivaPrinter;
  }
  return null;
}

function getWebBluetoothApi(): WebBluetoothNavigatorLike | null {
  if (typeof navigator === 'undefined') return null;
  const nav = navigator as unknown as { bluetooth?: WebBluetoothNavigatorLike };
  if (nav.bluetooth && typeof nav.bluetooth.requestDevice === 'function') {
    return nav.bluetooth;
  }
  return null;
}

export async function detectBluetoothEnvironment(): Promise<BluetoothEnvironmentCapabilities> {
  const nativeBridge = getNativeAndroidBridge();
  const webBt = getWebBluetoothApi();
  const isSecureContext =
    typeof window !== 'undefined' ? Boolean(window.isSecureContext) : false;
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  const isIosSafari = /iPad|iPhone|iPod/i.test(ua) && !nativeBridge;

  if (nativeBridge) {
    let adapterOn = true;
    try {
      const res = await nativeBridge.isBluetoothEnabled();
      adapterOn = Boolean(res?.enabled);
    } catch {
      adapterOn = false;
    }
    return {
      hasWebBluetooth: Boolean(webBt),
      hasNativeAndroidBridge: true,
      isSecureContext: true,
      isIosSafari: false,
      bluetoothAdapterAvailable: adapterOn,
      canScan: adapterOn,
      reasonIfUnavailable: adapterOn
        ? undefined
        : 'Bluetooth is turned off on this Android device. Turn on Bluetooth in device settings.',
    };
  }

  if (!isSecureContext) {
    return {
      hasWebBluetooth: Boolean(webBt),
      hasNativeAndroidBridge: false,
      isSecureContext: false,
      isIosSafari,
      bluetoothAdapterAvailable: false,
      canScan: false,
      reasonIfUnavailable:
        'Web Bluetooth requires HTTPS (or localhost). Open PROTIVA over HTTPS or use the Capacitor Android app.',
    };
  }

  if (!webBt) {
    return {
      hasWebBluetooth: false,
      hasNativeAndroidBridge: false,
      isSecureContext,
      isIosSafari,
      bluetoothAdapterAvailable: false,
      canScan: false,
      reasonIfUnavailable: isIosSafari
        ? 'iOS Safari does not support Web Bluetooth. Use Browser Print / AirPrint or a native app wrapper.'
        : 'This browser does not support Web Bluetooth (use Chrome/Edge on Android or Desktop, or the Capacitor Android build for Classic SPP printers).',
    };
  }

  let available: boolean | null = null;
  if (typeof webBt.getAvailability === 'function') {
    try {
      available = await webBt.getAvailability();
    } catch {
      available = null;
    }
  }

  return {
    hasWebBluetooth: true,
    hasNativeAndroidBridge: false,
    isSecureContext,
    isIosSafari: false,
    bluetoothAdapterAvailable: available,
    canScan: available !== false,
    reasonIfUnavailable:
      available === false
        ? 'Bluetooth adapter is turned off or unavailable on this device. Enable Bluetooth and Location permissions.'
        : undefined,
  };
}

export function mapBluetoothError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  const name = err instanceof Error ? err.name : '';

  if (name === 'NotFoundError' || /cancelled|canceled|No device selected/i.test(raw)) {
    return 'Printer scan cancelled — no Bluetooth printer was selected.';
  }
  if (name === 'NotAllowedError' || /permission|denied|User denied/i.test(raw)) {
    return 'Bluetooth permission was denied. Allow Bluetooth & Nearby Devices permission in browser or Android settings.';
  }
  if (name === 'NetworkError' || /GATT Server is disconnected|connection|out of range/i.test(raw)) {
    return 'Printer is powered off, out of Bluetooth range, or disconnected. Move closer and reconnect.';
  }
  if (name === 'SecurityError') {
    return 'Bluetooth access blocked by browser security context (requires HTTPS or user tap).';
  }
  if (/disabled|adapter|turned off/i.test(raw)) {
    return 'Bluetooth is turned off on this device. Enable Bluetooth and try again.';
  }
  if (/out of paper|cover open|head overheating/i.test(raw)) {
    return raw;
  }
  return raw || 'Bluetooth printer communication failed.';
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const slice = bytes.subarray(i, i + chunk);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

// ==================== SINGLETON CONNECTION & PRINT JOB MANAGER ====================

class BluetoothPrinterManager {
  private status: BluetoothConnectionStatus = 'disconnected';
  private connectedPrinter: BluetoothPrinterDevice | null = null;
  private discoveredPrinters: BluetoothPrinterDevice[] = [];
  private lastError: string | null = null;
  private activeJob: BluetoothPrintJobRecord | null = null;
  private recentJobs: BluetoothPrintJobRecord[] = [];
  private uncertainReferences = new Map<string, BluetoothPrintJobRecord>();

  private activeBleDevice: WebBluetoothDeviceLike | null = null;
  private activeBleCharacteristic: WebBluetoothCharacteristicLike | null = null;
  private disconnectListener: (() => void) | null = null;
  private listeners = new Set<(snap: BluetoothServiceSnapshot) => void>();

  subscribe(listener: (snap: BluetoothServiceSnapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const l of this.listeners) {
      try {
        l(snap);
      } catch {
        // Ignore subscriber error
      }
    }
  }

  getSnapshot(): BluetoothServiceSnapshot {
    // Verify real BLE connection liveness honestly before reporting
    if (
      this.connectedPrinter?.transport === 'web_bluetooth_ble' &&
      (!this.activeBleDevice?.gatt?.connected || !this.activeBleCharacteristic)
    ) {
      if (this.status === 'connected') {
        this.status = 'disconnected';
        this.connectedPrinter = null;
      }
    }

    return {
      status: this.status,
      connectedPrinter: this.connectedPrinter ? { ...this.connectedPrinter } : null,
      discoveredPrinters: [...this.discoveredPrinters],
      lastError: this.lastError,
      activeJob: this.activeJob ? { ...this.activeJob } : null,
      recentJobs: [...this.recentJobs],
    };
  }

  hasUncertainPrintForReference(referenceId: string): BluetoothPrintJobRecord | null {
    return this.uncertainReferences.get(referenceId) || null;
  }

  clearUncertainReference(referenceId: string): void {
    this.uncertainReferences.delete(referenceId);
  }

  private inferProtocolFromName(name: string): BluetoothPrinterProtocol {
    const upper = (name || '').toUpperCase();
    if (/TSPL|TSC|LP|LABEL|BARCODE|XP-3|XP-4|GP-/.test(upper)) return 'tspl';
    if (/CPCL|ZEBRA|ZQ/.test(upper)) return 'cpcl';
    return 'escpos';
  }

  private inferPaperWidthFromName(name: string): BluetoothPaperWidthMm {
    return /80|3INCH|380|XP-80|RPP3/.test((name || '').toUpperCase()) ? 80 : 58;
  }

  private async resolveWritableBleCharacteristic(
    gattServer: WebBluetoothGattServerLike
  ): Promise<{ serviceUuid: string; characteristic: WebBluetoothCharacteristicLike } | null> {
    const candidateServices: WebBluetoothServiceLike[] = [];

    if (typeof gattServer.getPrimaryServices === 'function') {
      try {
        const all = await gattServer.getPrimaryServices();
        candidateServices.push(...all);
      } catch {
        // Fall through to explicit service probing
      }
    }

    if (candidateServices.length === 0) {
      for (const uuid of KNOWN_BLE_PRINTER_SERVICES) {
        try {
          const svc = await gattServer.getPrimaryService(uuid);
          candidateServices.push(svc);
        } catch {
          // Service not present on this printer
        }
      }
    }

    const candidates: Array<{ serviceUuid: string; char: WebBluetoothCharacteristicLike; score: number }> = [];

    for (const svc of candidateServices) {
      try {
        const chars = await svc.getCharacteristics();
        for (const ch of chars) {
          const canWriteNoResp = Boolean(ch.properties?.writeWithoutResponse);
          const canWrite = Boolean(ch.properties?.write);
          if (!canWriteNoResp && !canWrite) continue;

          let score = 0;
          if (PREFERRED_CHAR_UUIDS.has(ch.uuid.toLowerCase())) score += 100;
          if (KNOWN_BLE_PRINTER_SERVICES.includes(svc.uuid.toLowerCase())) score += 50;
          if (canWriteNoResp) score += 20;
          if (canWrite) score += 10;
          candidates.push({ serviceUuid: svc.uuid, char: ch, score });
        }
      } catch {
        // Skip unreadable service
      }
    }

    candidates.sort((a, b) => b.score - a.score);
    if (candidates.length === 0) return null;
    return {
      serviceUuid: candidates[0].serviceUuid,
      characteristic: candidates[0].char,
    };
  }

  private detachBleDisconnectListener(): void {
    if (this.activeBleDevice && this.disconnectListener && this.activeBleDevice.removeEventListener) {
      try {
        this.activeBleDevice.removeEventListener('gattserverdisconnected', this.disconnectListener);
      } catch {
        // Ignore cleanup failure
      }
    }
    this.disconnectListener = null;
  }

  private async establishBleConnection(
    device: WebBluetoothDeviceLike,
    scope?: BluetoothPrinterScope
  ): Promise<BluetoothPrinterDevice> {
    this.detachBleDisconnectListener();
    this.status = 'connecting';
    this.lastError = null;
    this.emit();

    if (!device.gatt) {
      this.status = 'error';
      this.lastError = 'Selected Bluetooth device does not expose GATT services.';
      this.emit();
      throw new Error(this.lastError);
    }

    const server = await device.gatt.connect();
    const resolved = await this.resolveWritableBleCharacteristic(server);
    if (!resolved) {
      try {
        server.disconnect();
      } catch {
        // ignore
      }
      this.status = 'error';
      this.lastError =
        'No writable BLE print characteristic found on this device. Many low-cost 58mm printers only support Bluetooth Classic SPP (which requires the Android Capacitor native bridge).';
      this.emit();
      throw new Error(this.lastError);
    }

    const name = (device.name || 'BLE Thermal Printer').trim();
    const descriptor: BluetoothPrinterDevice = {
      id: device.id,
      name,
      transport: 'web_bluetooth_ble',
      protocol: this.inferProtocolFromName(name),
      paperWidthMm: this.inferPaperWidthFromName(name),
      serviceUuid: resolved.serviceUuid,
      characteristicUuid: resolved.characteristic.uuid,
      lastConnectedAt: new Date().toISOString(),
    };

    this.activeBleDevice = device;
    this.activeBleCharacteristic = resolved.characteristic;
    this.connectedPrinter = descriptor;
    this.status = 'connected';
    this.lastError = null;

    const onDisconnect = () => {
      this.activeBleCharacteristic = null;
      this.connectedPrinter = null;
      if (this.activeJob && this.activeJob.status === 'sending') {
        const failedJob: BluetoothPrintJobRecord = {
          ...this.activeJob,
          status:
            this.activeJob.bytesSent > 0 ? 'uncertain_timeout' : 'failed',
          finishedAt: new Date().toISOString(),
          errorMessage: 'Bluetooth printer disconnected mid-print.',
        };
        if (failedJob.status === 'uncertain_timeout' && failedJob.kind === 'invoice') {
          this.uncertainReferences.set(failedJob.referenceId, failedJob);
        }
        this.activeJob = null;
        this.recentJobs = [failedJob, ...this.recentJobs].slice(0, 15);
      }
      this.status = 'disconnected';
      this.lastError = 'Printer disconnected (out of range or powered off).';
      this.emit();
    };
    this.disconnectListener = onDisconnect;
    device.addEventListener?.('gattserverdisconnected', onDisconnect);

    this.discoveredPrinters = [
      descriptor,
      ...this.discoveredPrinters.filter(p => p.id !== descriptor.id),
    ];
    if (scope) {
      rememberPrinterInScope(scope, descriptor);
    }
    this.emit();
    return descriptor;
  }

  async scanAndConnectPrinter(
    scope?: BluetoothPrinterScope
  ): Promise<BluetoothPrinterDevice> {
    const env = await detectBluetoothEnvironment();
    if (!env.canScan) {
      this.status = 'error';
      this.lastError = env.reasonIfUnavailable || 'Bluetooth is unavailable on this device.';
      this.emit();
      throw new Error(this.lastError);
    }

    const nativeBridge = getNativeAndroidBridge();
    if (nativeBridge) {
      this.status = 'scanning';
      this.lastError = null;
      this.emit();
      try {
        const scanRes = await nativeBridge.scanPrinters();
        const list: BluetoothPrinterDevice[] = (scanRes.printers || []).map(p => ({
          id: p.id,
          name: p.name || 'Bluetooth Printer',
          transport: 'capacitor_native_spp',
          protocol: p.protocol || this.inferProtocolFromName(p.name),
          paperWidthMm: p.paperWidthMm || this.inferPaperWidthFromName(p.name),
        }));
        this.discoveredPrinters = list;
        this.status = this.connectedPrinter ? 'connected' : 'disconnected';
        if (list.length === 0) {
          this.lastError =
            'No paired/nearby Bluetooth printers found. Pair your thermal printer in Android Bluetooth settings first.';
        }
        this.emit();
        if (list.length === 1) {
          return await this.connectByDescriptor(list[0], scope);
        }
        if (list.length === 0) {
          throw new Error(this.lastError || 'No Bluetooth printers found.');
        }
        return list[0];
      } catch (err) {
        this.status = 'error';
        this.lastError = mapBluetoothError(err);
        this.emit();
        throw new Error(this.lastError);
      }
    }

    // Web Bluetooth BLE picker
    const webBt = getWebBluetoothApi();
    if (!webBt) {
      this.status = 'error';
      this.lastError = 'Web Bluetooth API is not supported in this browser.';
      this.emit();
      throw new Error(this.lastError);
    }

    this.status = 'scanning';
    this.lastError = null;
    this.emit();

    try {
      const device = await webBt.requestDevice({
        acceptAllDevices: true,
        optionalServices: KNOWN_BLE_PRINTER_SERVICES,
      });
      return await this.establishBleConnection(device, scope);
    } catch (err) {
      const msg = mapBluetoothError(err);
      this.status = 'error';
      this.lastError = msg;
      this.emit();
      throw new Error(msg);
    }
  }

  async connectByDescriptor(
    printer: BluetoothPrinterDevice,
    scope?: BluetoothPrinterScope
  ): Promise<BluetoothPrinterDevice> {
    const nativeBridge = getNativeAndroidBridge();
    if (printer.transport === 'capacitor_native_spp' && nativeBridge) {
      this.status = 'connecting';
      this.lastError = null;
      this.emit();
      try {
        const res = await nativeBridge.connectPrinter({ id: printer.id });
        if (!res.connected) {
          throw new Error(res.error || 'Could not establish SPP RFCOMM connection.');
        }
        const connectedDesc: BluetoothPrinterDevice = {
          ...printer,
          name: res.name || printer.name,
          lastConnectedAt: new Date().toISOString(),
        };
        this.connectedPrinter = connectedDesc;
        this.status = 'connected';
        if (scope) rememberPrinterInScope(scope, connectedDesc);
        this.emit();
        return connectedDesc;
      } catch (err) {
        this.status = 'error';
        this.lastError = mapBluetoothError(err);
        this.emit();
        throw new Error(this.lastError);
      }
    }

    // Web Bluetooth: reuse cached activeBleDevice or navigator.bluetooth.getDevices()
    if (this.activeBleDevice && this.activeBleDevice.id === printer.id) {
      try {
        return await this.establishBleConnection(this.activeBleDevice, scope);
      } catch (err) {
        this.status = 'error';
        this.lastError = mapBluetoothError(err);
        this.emit();
        throw new Error(this.lastError);
      }
    }

    const webBt = getWebBluetoothApi();
    if (webBt?.getDevices) {
      this.status = 'reconnecting';
      this.lastError = null;
      this.emit();
      try {
        const permitted = await webBt.getDevices();
        const match = permitted.find(d => d.id === printer.id);
        if (match) {
          return await this.establishBleConnection(match, scope);
        }
      } catch (err) {
        this.status = 'error';
        this.lastError = mapBluetoothError(err);
        this.emit();
        throw new Error(this.lastError);
      }
    }

    // Browser did not persist GATT device grant across reload -> require explicit scan/picker
    return await this.scanAndConnectPrinter(scope);
  }

  async reconnectSavedPrinter(
    scope: BluetoothPrinterScope,
    preferredPrinterId?: string | null
  ): Promise<BluetoothPrinterDevice> {
    const prefs = loadScopedPrinterPreferences(scope);
    const targetId =
      preferredPrinterId ||
      prefs.defaultInvoicePrinterId ||
      prefs.defaultLabelPrinterId ||
      prefs.savedPrinters[0]?.id;
    const saved = prefs.savedPrinters.find(p => p.id === targetId) || prefs.savedPrinters[0];
    if (!saved) {
      return await this.scanAndConnectPrinter(scope);
    }
    return await this.connectByDescriptor(saved, scope);
  }

  async disconnect(): Promise<void> {
    const nativeBridge = getNativeAndroidBridge();
    if (this.connectedPrinter?.transport === 'capacitor_native_spp' && nativeBridge) {
      try {
        await nativeBridge.disconnectPrinter({ id: this.connectedPrinter.id });
      } catch {
        // ignore
      }
    }
    this.detachBleDisconnectListener();
    if (this.activeBleDevice?.gatt?.connected) {
      try {
        this.activeBleDevice.gatt.disconnect();
      } catch {
        // ignore
      }
    }
    this.activeBleCharacteristic = null;
    this.connectedPrinter = null;
    this.status = 'disconnected';
    this.lastError = null;
    this.emit();
  }

  /**
   * Executes a byte payload print job over the active verified Bluetooth connection.
   * Enforces duplicate-print protection for invoices when a prior attempt ended in uncertain_timeout.
   */
  async executePrintJob(params: {
    kind: 'invoice' | 'label' | 'calibration';
    referenceId: string;
    bytes: Uint8Array;
    chunkSize?: number;
    chunkDelayMs?: number;
    confirmDuplicateRetry?: boolean;
  }): Promise<BluetoothPrintJobRecord> {
    if (params.bytes.length === 0) {
      throw new Error('Print payload is empty.');
    }

    if (params.kind === 'invoice' && !params.confirmDuplicateRetry) {
      const priorUncertain = this.uncertainReferences.get(params.referenceId);
      if (priorUncertain) {
        throw new Error(
          `UNCERTAIN_DUPLICATE_GUARD: Previous print for ${params.referenceId} timed out or disconnected after sending ${priorUncertain.bytesSent}/${priorUncertain.bytesTotal} bytes. Check your paper roll before confirming a reprint.`
        );
      }
    }

    const snap = this.getSnapshot();
    if (snap.status !== 'connected' || !snap.connectedPrinter) {
      throw new Error('No Bluetooth thermal printer is connected. Connect a printer first.');
    }

    const job: BluetoothPrintJobRecord = {
      jobId: `btjob-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      kind: params.kind,
      referenceId: params.referenceId,
      printerId: snap.connectedPrinter.id,
      printerName: snap.connectedPrinter.name,
      status: 'sending',
      bytesTotal: params.bytes.length,
      bytesSent: 0,
      startedAt: new Date().toISOString(),
    };
    this.activeJob = job;
    this.lastError = null;
    this.emit();

    try {
      const nativeBridge = getNativeAndroidBridge();
      if (snap.connectedPrinter.transport === 'capacitor_native_spp' && nativeBridge) {
        const res = await nativeBridge.writeBytes({
          id: snap.connectedPrinter.id,
          base64: uint8ToBase64(params.bytes),
        });
        if (res.error || (res.bytesWritten ?? 0) < params.bytes.length) {
          throw new Error(res.error || 'Incomplete write over Android Bluetooth SPP.');
        }
        job.bytesSent = params.bytes.length;
      } else {
        const ch = this.activeBleCharacteristic;
        if (!ch || !this.activeBleDevice?.gatt?.connected) {
          throw new Error('Bluetooth printer connection was lost before transmission started.');
        }
        const chunkSize = Math.max(20, Math.min(180, params.chunkSize ?? 80));
        const delayMs = Math.max(8, Math.min(80, params.chunkDelayMs ?? 24));
        const useNoResponse = Boolean(ch.properties?.writeWithoutResponse && ch.writeValueWithoutResponse);

        for (let offset = 0; offset < params.bytes.length; offset += chunkSize) {
          if (!this.activeBleDevice?.gatt?.connected) {
            throw new Error('Printer disconnected mid-print. Paper status may be incomplete.');
          }
          const slice = params.bytes.slice(offset, Math.min(offset + chunkSize, params.bytes.length));
          const writePromise = useNoResponse
            ? ch.writeValueWithoutResponse!(slice)
            : ch.writeValueWithResponse
            ? ch.writeValueWithResponse(slice)
            : ch.writeValue!(slice);

          await Promise.race([
            writePromise,
            new Promise<never>((_, reject) =>
              setTimeout(() => reject(new Error('Bluetooth write timeout — printer unresponsive.')), 8000)
            ),
          ]);

          job.bytesSent = Math.min(params.bytes.length, offset + slice.length);
          this.activeJob = { ...job };
          this.emit();

          if (offset + chunkSize < params.bytes.length) {
            await new Promise(resolve => setTimeout(resolve, delayMs));
          }
        }
      }

      job.status = 'completed';
      job.finishedAt = new Date().toISOString();
      this.uncertainReferences.delete(params.referenceId);
      this.activeJob = null;
      this.recentJobs = [job, ...this.recentJobs].slice(0, 15);
      this.emit();
      return job;
    } catch (err) {
      const msg = mapBluetoothError(err);
      const partial = job.bytesSent > 0;
      job.status = partial ? 'uncertain_timeout' : 'failed';
      job.finishedAt = new Date().toISOString();
      job.errorMessage = msg;
      if (job.status === 'uncertain_timeout' && params.kind === 'invoice') {
        this.uncertainReferences.set(params.referenceId, job);
      }
      this.activeJob = null;
      this.recentJobs = [job, ...this.recentJobs].slice(0, 15);
      this.lastError = msg;
      this.emit();
      throw new Error(msg);
    }
  }
}

export const bluetoothPrinterService = new BluetoothPrinterManager();
