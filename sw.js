/*! © 2026-2027 American Dirt™ (American Dirt Media). All Rights Reserved. */
const CACHE_NAME = 'american-dirt-2027-v12';
const CORE_ASSETS = [
  './',
  './index.html',
  './races.json',
  './manifest.json',
  './manifest.json?v=12',
  './logo.png',
  './icon-192.png',
  './icon-512.png',
  './og-banner-1200x630.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  const isDynamicCore =
    req.mode === 'navigate' ||
    url.pathname.endsWith('/') ||
    url.pathname.endsWith('/index.html') ||
    url.pathname.endsWith('/races.json') ||
    url.pathname.endsWith('/manifest.json');

  if (isDynamicCore) {
    event.respondWith(
      fetch(req, { cache: 'no-cache' })
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            let key = './index.html';
            if (url.pathname.endsWith('/races.json')) key = './races.json';
            else if (url.pathname.endsWith('/manifest.json')) key = './manifest.json';
            caches.open(CACHE_NAME).then((cache) => cache.put(key, copy));
          }
          return res;
        })
        .catch(() => {
          if (url.pathname.endsWith('/races.json')) return caches.match('./races.json');
          if (url.pathname.endsWith('/manifest.json')) return caches.match('./manifest.json');
          return caches.match('./index.html').then((cached) => cached || caches.match('./'));
        })
    );
    return;
  }

  event.respondWith(
    caches.match(req).then((cached) => {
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
