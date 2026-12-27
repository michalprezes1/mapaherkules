const SHELL_CACHE = 'pzw-katowice-bathy-f0eb265ddeed';
const TILE_CACHE = 'pzw-katowice-tiles-v1';
const OTA_CACHE = 'pzw-katowice-ota-maps-v1';
const MAX_CACHED_TILES = 400;
const NETWORK_TIMEOUT_MS = 2500;

const APP_SHELL_ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './js/app.js',
  './vendor/leaflet/leaflet.css',
  './vendor/leaflet/leaflet.js',
  './icons/icon.svg',
  './icons/favicon-32.png',
  './icons/apple-touch-icon.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './data/manifest.json'
];

const TILE_HOSTS = new Set([
  'mt0.google.com',
  'mt1.google.com',
  'mt2.google.com',
  'mt3.google.com',
  'mapy.geoportal.gov.pl'
]);

const PRESERVED_CACHES = new Set([SHELL_CACHE, TILE_CACHE, OTA_CACHE]);

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      await cache.addAll(APP_SHELL_ASSETS);

      try {
        const res = await fetch('./data/manifest.json', { cache: 'no-cache' });
        if (res.ok) {
          const manifest = await res.json();
          const dataAssets = Array.isArray(manifest.offlineAssets)
            ? manifest.offlineAssets
            : [];
          const batchSize = 6;
          for (let i = 0; i < dataAssets.length; i += batchSize) {
            const batch = dataAssets.slice(i, i + batchSize);
            await Promise.all(
              batch.map((asset) =>
                cache.add(asset).catch(() => {
                  // Individual asset failure should not break SW install
                })
              )
            );
          }
        }
      } catch {
        // Offline during install; shell is still cached
      }

      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => !PRESERVED_CACHES.has(k))
          .map((k) => caches.delete(k))
      );
      await self.clients.claim();
    })()
  );
});

async function trimTileCache(cache) {
  const keys = await cache.keys();
  if (keys.length <= MAX_CACHED_TILES) return;
  const excess = keys.length - MAX_CACHED_TILES;
  await Promise.all(keys.slice(0, excess).map((req) => cache.delete(req)));
}

async function networkFirstWithTimeout(req, cache, cacheKey) {
  const cached = await cache.match(cacheKey || req);
  let timeoutId;
  const networkPromise = fetch(req)
    .then((res) => {
      if (res && res.ok) {
        cache.put(cacheKey || req, res.clone());
      }
      return res;
    })
    .catch(() => null);

  if (!cached) {
    return (await networkPromise) || new Response('Offline', { status: 503 });
  }

  const timeoutPromise = new Promise((resolve) => {
    timeoutId = setTimeout(() => resolve(null), NETWORK_TIMEOUT_MS);
  });

  const fastNet = await Promise.race([networkPromise, timeoutPromise]);
  clearTimeout(timeoutId);
  return fastNet || cached;
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Satellite / Geoportal basemap tiles: cache-first with background refresh
  if (TILE_HOSTS.has(url.hostname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(TILE_CACHE);
        const cached = await cache.match(req);
        const networkPromise = fetch(req)
          .then(async (res) => {
            if (res && (res.ok || res.type === 'opaque')) {
              await cache.put(req, res.clone());
              trimTileCache(cache).catch(() => {});
            }
            return res;
          })
          .catch(() => null);

        if (cached) {
          event.waitUntil(networkPromise);
          return cached;
        }
        const net = await networkPromise;
        return net || new Response('', { status: 504, statusText: 'Offline' });
      })()
    );
    return;
  }

  // Only handle same-origin requests beyond tile hosts
  if (url.origin !== self.location.origin) return;

  // Bypass SW cache for cache-busted OTA sync checks (?t=... or ?v=...)
  if (url.pathname.includes('/data/') && (url.searchParams.has('t') || url.searchParams.has('v'))) {
    return;
  }

  // Navigation & app shell code: network-first with 2.5s timeout fallback to cache
  // so UI/code updates appear immediately on open while still starting fast offline.
  if (
    req.mode === 'navigate' ||
    url.pathname.endsWith('/index.html') ||
    url.pathname.endsWith('/js/app.js') ||
    url.pathname.endsWith('/css/app.css') ||
    url.pathname.endsWith('/manifest.webmanifest')
  ) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(SHELL_CACHE);
        const key = req.mode === 'navigate' ? './index.html' : req;
        return networkFirstWithTimeout(req, cache, key);
      })()
    );
    return;
  }

  // Bundled data snapshot, vendor libs, and icons: cache-first matching SHELL_CACHE.
  // Live map updates are fetched directly with ?t= / ?v= and stored in OTA_CACHE by js/app.js.
  if (
    url.pathname.includes('/data/') ||
    url.pathname.includes('/vendor/') ||
    url.pathname.includes('/icons/')
  ) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(SHELL_CACHE);
        const cached = await cache.match(req);
        if (cached) return cached;
        const res = await fetch(req);
        if (res && res.ok) {
          cache.put(req, res.clone());
        }
        return res;
      })()
    );
  }
});
