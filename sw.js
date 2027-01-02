/*! © 2026-2027 American Dirt™ (American Dirt Media). All Rights Reserved. */
const CACHE_NAME = 'american-dirt-2027-v31';
const VENDOR_CACHE = 'american-dirt-vendor-v1';
const VENDOR_HOSTS = new Set([
  'fonts.googleapis.com',
  'fonts.gstatic.com',
  'unpkg.com'
]);

const REQUIRED_ASSETS = [
  './index.html',
  './app.css',
  './app.js',
  './garage.js',
  './races.json',
  './manifest.json'
];
const OPTIONAL_ASSETS = [
  './logo.png',
  './icon-192.png',
  './404.html'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(REQUIRED_ASSETS);
      await Promise.allSettled(OPTIONAL_ASSETS.map((url) => cache.add(url)));
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME && k !== VENDOR_CACHE)
          .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// Installed-PWA Web Push notifications (activated when CONFIG.push is configured)
self.addEventListener('push', (event) => {
  let payload = { title: 'American Dirt™ Alert', body: 'New 2027 schedule or track update available.', url: './' };
  try {
    if (event.data) {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') payload = { ...payload, ...parsed };
    }
  } catch (e) {
    if (event.data) payload.body = event.data.text() || payload.body;
  }
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: './icon-192.png',
      badge: './icon-192.png',
      data: { url: payload.url || './' }
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (event.notification.data && event.notification.data.url) || './';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((winClients) => {
      for (const client of winClients) {
        if ('focus' in client) {
          client.focus();
          if (client.navigate) client.navigate(targetUrl).catch(() => {});
          return;
        }
      }
      if (clients.openWindow) return clients.openWindow(targetUrl);
    })
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // Stale-while-revalidate for Google Fonts & Leaflet CDN only
  if (url.origin !== self.location.origin) {
    if (!VENDOR_HOSTS.has(url.hostname)) return;
    event.respondWith(
      caches.open(VENDOR_CACHE).then((cache) =>
        cache.match(req).then((cached) => {
          const net = fetch(req).then((res) => {
            if (res && (res.ok || res.type === 'opaque')) {
              cache.put(req, res.clone());
            }
            return res;
          }).catch(() => cached);
          return cached || net;
        })
      )
    );
    return;
  }

  // Scope-aware matching so SEO subpages (/races/, /divisions/, /tracks/, /tools/) & /calendars/*.ics never overwrite ./index.html!
  const scopePath = new URL(self.registration.scope).pathname;
  const relPath = url.pathname.startsWith(scopePath) ? url.pathname.slice(scopePath.length) : url.pathname.replace(/^\/+/, '');
  const rootCoreMap = {
    '': './index.html',
    'index.html': './index.html',
    'app.css': './app.css',
    'app.js': './app.js',
    'garage.js': './garage.js',
    'races.json': './races.json',
    'manifest.json': './manifest.json'
  };
  const matchedKey = Object.prototype.hasOwnProperty.call(rootCoreMap, relPath) ? rootCoreMap[relPath] : null;
  const isSubPage = relPath.startsWith('races/') || relPath.startsWith('divisions/') || relPath.startsWith('tracks/') || relPath.startsWith('tools/') || relPath.startsWith('calendars/');

  if (matchedKey !== null) {
    event.respondWith(
      fetch(req, { cache: 'no-cache' })
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(matchedKey, copy));
          }
          return res;
        })
        .catch(() => caches.match(matchedKey, { ignoreSearch: true }))
    );
    return;
  }

  if (isSubPage || req.mode === 'navigate') {
    event.respondWith(
      fetch(req, { cache: 'no-cache' })
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: true }).then((c) => c || caches.match('./index.html', { ignoreSearch: true })))
    );
    return;
  }

  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((cached) => {
      const networkFetch = fetch(req).then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      }).catch(() => cached);
      return cached || networkFetch;
    })
  );
});
