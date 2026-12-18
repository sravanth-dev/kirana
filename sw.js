// sw.js: serves the app's files from cache first, so the app opens and works offline.
// Like a CPU cache in front of slow memory: a hit is served instantly, even offline.
// A new VERSION makes a new cache. The new worker installs in the background and takes
// over on the next launch (no skipWaiting), so an update never lands in the middle of a bill.
// Keep VERSION equal to VERSION in js/app.js (a test checks it).

const VERSION = '0.6.0';
const CACHE = 'kirana-v' + VERSION;
const FILES = [
  './',
  'index.html',
  'scan-test.html',
  'manifest.json',
  'css/app.css',
  'js/app.js',
  'js/core.js',
  'js/db.js',
  'js/scanner.js',
  'js/detector.js',
  'js/drive.js',
  'js/sync.js',
  'js/config.js',
  'vendor/barcode-detector-ponyfill.js',
  'vendor/zxing_reader.wasm',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/maskable-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.indexOf('kirana-') === 0 && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(
    caches.open(CACHE).then((cache) =>
      cache.match(req, { ignoreSearch: true }).then((hit) => {
        if (hit) return hit;
        // Not cached: go to the network; an offline navigation falls back to the app.
        return fetch(req).catch((err) => {
          if (req.mode === 'navigate') return cache.match('index.html').then((index) => index || Promise.reject(err));
          throw err;
        });
      })
    )
  );
});
