/* Bayu service worker - cache app shell for offline use.
   Update CACHE_NAME when shipping a new shell. */
const CACHE_NAME = 'bayu-shell-v16';
const SHELL = [
  './',
  './index.html',
  './manifest.json',
  './css/style.css',
  './js/app.js',
  './js/camera.js',
  './js/capture.js',
  './js/device.js',
  './js/disc.js',
  './js/gestures.js',
  './js/hands.js',
  './js/overlay.js',
  './js/panels.js',
  './js/pwa.js',
  './js/scene.js',
  './js/storage.js',
  './js/ui.js',
  './js/wallpapers.js',
  './wasm/bayu_gestures.js',
  './wasm/bayu_gestures_bg.wasm',
  './js/utils.js',
  './assets/icons/favicon-32.png',
  './assets/icons/icon-64.png',
  './assets/icons/icon-180.png',
  './assets/icons/icon-192.png',
  './assets/icons/icon-512.png',
  './assets/icons/icon-maskable-512.png',
  './assets/icons/apple-touch-icon.png',
  './assets/icons/logo-96.png',
  './assets/icons/logo-light.png',
  './assets/icons/logo-darkbg.png',
  './assets/mediapipe/vision_bundle.mjs'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Only handle same-origin requests.
  if (url.origin !== self.location.origin) return;

  const isShellAsset = req.mode === 'navigate'
    || url.pathname.endsWith('.html')
    || url.pathname.endsWith('.js')
    || url.pathname.endsWith('.css')
    || url.pathname.endsWith('.json')
    || url.pathname.endsWith('.mjs');

  // App shell / code: network-first so new deployments reach devices, fallback to cache offline.
  if (isShellAsset) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.status === 200 && res.type === 'basic') {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req.mode === 'navigate' ? './index.html' : req, copy)).catch(() => {});
          }
          return res;
        })
        .catch(() => caches.match(req).then((c) => c || (req.mode === 'navigate' ? caches.match('./index.html') : undefined)))
    );
    return;
  }

  // Media/assets: cache-first, then network.
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        if (!res || res.status !== 200 || res.type !== 'basic') return res;
        const copy = res.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        return res;
      });
    })
  );
});
