export interface BeforeInstallPromptEvent extends Event {
  readonly platforms?: string[];
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform?: string }>;
}

export type PWABrowserPlatform = 'ios' | 'android-chrome' | 'desktop-chrome' | 'other';

export interface PWAInstallSnapshot {
  canInstall: boolean;
  isInstalled: boolean;
  isIOSDevice: boolean;
  browserPlatform: PWABrowserPlatform;
}

type Listener = () => void;

let deferredPrompt: BeforeInstallPromptEvent | null = null;
let isInstalledState = false;
let initialized = false;
let lastSwUpdateCheckAt = 0;
const listeners = new Set<Listener>();

function emitChange(): void {
  listeners.forEach((listener) => listener());
}

export function detectStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  if (nav.standalone === true) return true;
  if (typeof window.matchMedia === 'function') {
    if (window.matchMedia('(display-mode: standalone)').matches) return true;
    if (window.matchMedia('(display-mode: window-controls-overlay)').matches) return true;
  }
  return false;
}

export function detectBrowserPlatform(): PWABrowserPlatform {
  if (typeof window === 'undefined') return 'other';
  const nav = window.navigator;
  const ua = nav.userAgent || '';
  const win = window as Window & { MSStream?: unknown };

  const isIOS =
    (/iPad|iPhone|iPod/.test(ua) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1)) &&
    !win.MSStream;
  if (isIOS) return 'ios';

  const isAndroid = /Android/i.test(ua);
  const isChromium = /Chrome|Chromium|Edg\//i.test(ua) && !/OPR|Opera|Firefox|FxiOS/i.test(ua);

  if (isAndroid && isChromium) return 'android-chrome';
  if (!isAndroid && isChromium) return 'desktop-chrome';
  return 'other';
}

export function getPWAInstallSnapshot(): PWAInstallSnapshot {
  const browserPlatform = detectBrowserPlatform();
  const isInstalled = isInstalledState || detectStandaloneMode();
  return {
    canInstall: Boolean(deferredPrompt) && !isInstalled,
    isInstalled,
    isIOSDevice: browserPlatform === 'ios' && !isInstalled,
    browserPlatform,
  };
}

export function subscribePWAInstall(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Captures `beforeinstallprompt` and `appinstalled` before React mounts
 * so early Chromium install events are never lost.
 */
export function initPWAInstallCapture(): void {
  if (typeof window === 'undefined' || initialized) return;
  initialized = true;

  isInstalledState = detectStandaloneMode();

  window.addEventListener('beforeinstallprompt', (event: Event) => {
    event.preventDefault();
    deferredPrompt = event as BeforeInstallPromptEvent;
    emitChange();
  });

  window.addEventListener('appinstalled', () => {
    isInstalledState = true;
    deferredPrompt = null;
    emitChange();
  });

  if (typeof window.matchMedia === 'function') {
    const mq = window.matchMedia('(display-mode: standalone)');
    const handleDisplayModeChange = (e: MediaQueryListEvent) => {
      isInstalledState = e.matches || detectStandaloneMode();
      if (isInstalledState) {
        deferredPrompt = null;
      }
      emitChange();
    };
    if (typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', handleDisplayModeChange);
    }
  }
}

export async function promptNativeInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferredPrompt) return 'unavailable';
  const promptEvent = deferredPrompt;
  deferredPrompt = null;
  emitChange();

  try {
    await promptEvent.prompt();
    const { outcome } = await promptEvent.userChoice;
    if (outcome === 'accepted') {
      isInstalledState = true;
      emitChange();
    }
    return outcome;
  } catch {
    return 'unavailable';
  }
}

/**
 * Registers the service worker in production over HTTPS / localhost with explicit scope
 * and safe background update checks (never forces mid-session reloads).
 */
export function registerPWAServiceWorker(): void {
  if (typeof window === 'undefined') return;
  if (!import.meta.env.PROD) return;
  if (!('serviceWorker' in navigator)) return;
  if (!window.isSecureContext) return;

  const baseUrl = import.meta.env.BASE_URL || '/';
  const swUrl = `${baseUrl}sw.js`;

  const doRegister = () => {
    navigator.serviceWorker
      .register(swUrl, { scope: baseUrl, updateViaCache: 'none' })
      .then((registration) => {
        const triggerUpdateCheck = () => {
          const now = Date.now();
          if (now - lastSwUpdateCheckAt < 60_000) return;
          lastSwUpdateCheckAt = now;
          registration.update().catch(() => undefined);
        };

        triggerUpdateCheck();

        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') {
            triggerUpdateCheck();
          }
        });
      })
      .catch(() => undefined);
  };

  if (document.readyState === 'complete') {
    doRegister();
  } else {
    window.addEventListener('load', doRegister, { once: true });
  }
}
