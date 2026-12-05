/* ==========================================================================
   BSEBWALA.IN — FAST & SLOW-NETWORK SERVICE WORKER (v5)
   --------------------------------------------------------------------------
   - Network-First (2s timeout -> cache fallback) for HTML, CSS, and JS so
     updates appear immediately without stale styling or broken scripts.
   - Stale-While-Revalidate for images, fonts, PDFs, and search index JSON.
   - Never caches live /api/chat, /api/search, or /api/assistant/status.
   ========================================================================== */
'use strict';

const CACHE_VERSION = 'bsebwala-v6';
const CORE_ASSETS = [
  '/',
  '/style.css?v=6',
  '/js/site-common.js?v=6',
  '/js/bseb-assistant.js?v=6',
  '/api/search-index.json',
];

const STATIC_MEDIA_RE = /\.(jpg|jpeg|png|webp|svg|woff2|pdf)$/i;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.addAll(CORE_ASSETS).catch(() => undefined))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE_VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/**
 * Fetches fresh response from network with a timeout fallback to cache
 * so 2G/offline users still load smoothly while normal users always get fresh updates.
 */
function networkFirst(req, timeoutMs, fallbackUrl) {
  return caches.open(CACHE_VERSION).then((cache) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    return fetch(req, { signal: controller.signal })
      .then((res) => {
        clearTimeout(timer);
        if (res && res.ok) cache.put(req, res.clone());
        return res;
      })
      .catch(() => {
        clearTimeout(timer);
        return cache.match(req).then((cached) => cached || (fallbackUrl ? cache.match(fallbackUrl) : undefined));
      });
  });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never cache live API responses
  if (
    url.pathname === '/api/assistant/status' ||
    url.pathname === '/api/chat' ||
    url.pathname === '/api/search' ||
    url.pathname === '/api/firebase-config' ||
    url.pathname.startsWith('/api/ip-logs')
  ) {
    return;
  }

  // Network-First for CSS & JS so style/script fixes apply immediately
  if (url.pathname.endsWith('.js') || url.pathname.endsWith('.css')) {
    event.respondWith(networkFirst(req, 2200, null));
    return;
  }

  // Stale-While-Revalidate for media, PDFs, and search index JSON
  if (
    STATIC_MEDIA_RE.test(url.pathname) ||
    url.pathname === '/api/search-index.json' ||
    url.pathname === '/js/search-index-static.json'
  ) {
    event.respondWith(
      caches.open(CACHE_VERSION).then((cache) =>
        cache.match(req).then((cached) => {
          const fresh = fetch(req)
            .then((res) => {
              if (res && res.ok) cache.put(req, res.clone());
              return res;
            })
            .catch(() => cached);
          return cached || fresh;
        })
      )
    );
    return;
  }

  // Network-First with cache fallback for HTML pages
  if (req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html')) {
    event.respondWith(networkFirst(req, 4000, '/'));
  }
});
