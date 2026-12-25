// PROTIVA PWA Service Worker — safe network-first navigation & immutable static asset caching
const CACHE_PREFIX = 'protiva-pwa-';
const CACHE_NAME = `${CACHE_PREFIX}v4`;

const PRECACHE_ASSETS = [
  './',
  './protiva-logo.png',
  './protiva-symbol.png',
  './pwa-192x192.png',
  './pwa-512x512.png',
  './pwa-maskable-192x192.png',
  './pwa-maskable-512x512.png',
  './apple-touch-icon.png',
  './favicon.ico',
];

const BYPASS_PATH_PREFIXES = [
  '/api/',
  '/auth/',
  '/rest/v1/',
  '/functions/v1/',
  '/storage/v1/',
  '/realtime/v1/',
];

function getScopeUrl() {
  return self.registration?.scope || `${self.location.origin}/`;
}

function getAppShellUrl() {
  return new URL('./', getScopeUrl()).href;
}

function shouldBypassRequest(request, url) {
  if (request.method !== 'GET') return true;
  if (url.origin !== self.location.origin) return true;
  if (request.headers.has('Authorization')) return true;
  if (request.cache === 'no-store') return true;

  const pathname = url.pathname;
  if (pathname.endsWith('/sw.js') || pathname.endsWith('/manifest.webmanifest')) {
    return true;
  }

  // Never cache API calls, auth endpoints, or Supabase proxy/data routes
  for (const prefix of BYPASS_PATH_PREFIXES) {
    if (pathname.startsWith(prefix) || pathname.includes(prefix)) {
      return true;
    }
  }

  return false;
}

self.addEventListener('install', (event) => {
  const scopeUrl = getScopeUrl();
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(
        PRECACHE_ASSETS.map(async (asset) => {
          const url = new URL(asset, scopeUrl).href;
          try {
            const response = await fetch(url, {
              cache: asset === './' ? 'no-cache' : 'default',
              credentials: 'same-origin',
            });
            if (response && response.status === 200 && response.type === 'basic') {
              await cache.put(url, response.clone());
            }
          } catch {
            // Skip individual transient failures so install still succeeds
          }
        })
      );
    })
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  if (shouldBypassRequest(request, url)) return;

  // Network-first for HTML navigations so users always receive fresh app state
  if (request.mode === 'navigate') {
    const shellUrl = getAppShellUrl();
    event.respondWith(
      fetch(request)
        .then((response) => {
          const contentType = response.headers.get('content-type') || '';
          if (
            response &&
            response.status === 200 &&
            response.type === 'basic' &&
            contentType.includes('text/html')
          ) {
            const clone = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(shellUrl, clone));
          }
          return response;
        })
        .catch(async () => {
          const cached =
            (await caches.match(shellUrl)) ||
            (await caches.match(request));
          return (
            cached ||
            new Response('Offline — please reconnect to load PROTIVA.', {
              status: 503,
              statusText: 'Service Unavailable',
              headers: { 'Content-Type': 'text/plain; charset=utf-8' },
            })
          );
        })
    );
    return;
  }

  // Stale-while-revalidate for immutable hashed Vite bundles and static brand icons
  if (
    (url.pathname.includes('/assets/') && !url.pathname.includes('/assets/aistudio/')) ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.ico')
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const networkFetch = fetch(request)
          .then((response) => {
            if (response && response.status === 200 && response.type === 'basic') {
              const clone = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
            }
            return response;
          })
          .catch(() => cached);
        return cached || networkFetch;
      })
    );
  }
});
