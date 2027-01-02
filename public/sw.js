// public/sw.js — Stability-first, strictly scoped app-shell Service Worker.
// Unconditionally bypasses /api/*, /models/*, /wasm/*, /sw.js, *.map, Range
// requests, non-GET methods, and cross-origin traffic so COOP/COEP, live TMDB
// proxies, and SHA-256 AI integrity receipts are never intercepted.

const CACHE_PREFIX = 'moodsift-shell-v';
const CACHE_NAME = `${CACHE_PREFIX}1.15.0`;
const SHELL_PRECACHE = ['/', '/manifest.webmanifest', '/logo-96.png', '/apple-touch-icon.png'];

function shouldBypass(request) {
  if (!request || request.method !== 'GET') return true;
  if (request.headers && request.headers.has('range')) return true;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return true;
  }

  if (url.origin !== self.location.origin) return true;
  const p = url.pathname;
  if (
    p === '/sw.js' ||
    p.startsWith('/api/') ||
    p.startsWith('/models/') ||
    p === '/models' ||
    p.startsWith('/wasm/') ||
    p.toLowerCase().endsWith('.map')
  ) {
    return true;
  }
  return false;
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_PRECACHE))
      .catch(() => {})
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (shouldBypass(req)) return;

  const url = new URL(req.url);
  const isHashedAsset = url.pathname.startsWith('/assets/');

  if (isHashedAsset) {
    event.respondWith(
      caches.match(req).then((cached) => {
        if (cached) return cached;
        return fetch(req).then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          }
          return res;
        });
      }),
    );
    return;
  }

  // App-shell HTML / manifest / icons: network-first, falling back to cached copy offline.
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const direct = await caches.match(req);
        if (direct) return direct;
        if (req.mode === 'navigate') {
          const shell = await caches.match('/');
          if (shell) return shell;
        }
        return new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }),
  );
});
