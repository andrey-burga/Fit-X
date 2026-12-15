const CACHE_PREFIX = 'vigorcore-';
const STATIC_CACHE = 'vigorcore-static-v2';
const SHELL_CACHE = 'vigorcore-shell-v2';

const PRECACHE_STATIC_URLS = [
  '/manifest.webmanifest',
  '/icons/icon.svg',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/icons/apple-touch-icon.png',
];

const SHELL_URLS = ['/', '/index.html'];

function extractBuiltAssetUrls(htmlText) {
  const urls = new Set();
  const attrRegex = /(?:src|href)=["'](\/assets\/[^"']+\.(?:js|css|woff2?|svg|png|jpg|jpeg|webp))["']/gi;
  let match = attrRegex.exec(htmlText);
  while (match) {
    if (match[1]) {
      urls.add(match[1]);
    }
    match = attrRegex.exec(htmlText);
  }
  return Array.from(urls);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const staticCache = await caches.open(STATIC_CACHE);
      const shellCache = await caches.open(SHELL_CACHE);

      await Promise.allSettled(
        PRECACHE_STATIC_URLS.map((assetUrl) =>
          fetch(assetUrl, { cache: 'reload' }).then((response) => {
            if (response.ok) {
              return staticCache.put(assetUrl, response);
            }
            return undefined;
          })
        )
      );

      try {
        const rootResp = await fetch('/', { cache: 'reload' });
        if (rootResp.ok && rootResp.type === 'basic') {
          const htmlClone = rootResp.clone();
          const htmlText = await htmlClone.text();

          await Promise.allSettled(
            SHELL_URLS.map((shellUrl) => shellCache.put(shellUrl, rootResp.clone()))
          );

          const assetUrls = extractBuiltAssetUrls(htmlText);
          await Promise.allSettled(
            assetUrls.map((assetUrl) =>
              fetch(assetUrl).then((assetResp) => {
                if (assetResp.ok) {
                  return staticCache.put(assetUrl, assetResp);
                }
                return undefined;
              })
            )
          );
        }
      } catch {
        // Ignore precache network failure on restricted/offline install
      }
    })().finally(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  const allowedCaches = new Set([STATIC_CACHE, SHELL_CACHE]);
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith(CACHE_PREFIX) && !allowedCaches.has(key))
            .map((staleKey) => caches.delete(staleKey))
        )
      )
      .then(() => self.clients.claim())
  );
});

function isExcludedPath(url) {
  const { pathname } = url;
  // Strictly exclude all API routes (including cross-origin API calls) from SW HTTP cache
  if (pathname.startsWith('/api/v1/') || pathname === '/api/v1') {
    return true;
  }
  if (url.origin !== self.location.origin) return false;
  return (
    pathname.startsWith('/api/') ||
    pathname.startsWith('/auth/') ||
    pathname.startsWith('/@') ||
    pathname.startsWith('/src/') ||
    pathname.startsWith('/node_modules/')
  );
}

function isStaticAssetRequest(url) {
  if (
    url.origin === 'https://fonts.googleapis.com' ||
    url.origin === 'https://fonts.gstatic.com'
  ) {
    return true;
  }

  if (url.origin !== self.location.origin) {
    return false;
  }

  const { pathname } = url;
  return (
    pathname.startsWith('/assets/') ||
    pathname.startsWith('/icons/') ||
    pathname === '/manifest.webmanifest' ||
    /\.(?:js|css|png|jpg|jpeg|webp|svg|woff2?|ico)$/i.test(pathname)
  );
}

async function networkFirstNavigation(request, url) {
  try {
    const networkResponse = await fetch(request);
    if (
      networkResponse &&
      networkResponse.ok &&
      networkResponse.type === 'basic' &&
      url.search === '' &&
      !url.pathname.startsWith('/auth')
    ) {
      const shellCache = await caches.open(SHELL_CACHE);
      await shellCache.put('/', networkResponse.clone());
      await shellCache.put('/index.html', networkResponse.clone());
    }
    return networkResponse;
  } catch {
    const cachedShell = (await caches.match('/')) || (await caches.match('/index.html'));
    if (cachedShell) {
      return cachedShell;
    }
    return new Response(
      '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>VigorCore — Sin conexión</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#09090b;color:#f8fafc;font-family:system-ui,sans-serif;padding:24px;text-align:center}main{max-width:360px}h1{font-size:1.25rem;margin:0 0 8px}p{font-size:.9rem;color:#94a3b8;line-height:1.5;margin:0}</style></head><body><main><h1>Sin conexión a internet</h1><p>Abre VigorCore al menos una vez con conexión para guardar la shell local y tus datos offline.</p></main></body></html>',
      {
        status: 503,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }
    );
  }
}

async function cacheFirstAsset(request) {
  const cached = await caches.match(request);
  if (cached) {
    return cached;
  }
  const response = await fetch(request);
  if (response && (response.ok || response.type === 'opaque')) {
    const cache = await caches.open(STATIC_CACHE);
    cache.put(request, response.clone());
  }
  return response;
}

async function staleWhileRevalidateAsset(request) {
  const cache = await caches.open(STATIC_CACHE);
  const cached = await cache.match(request);

  const networkPromise = fetch(request)
    .then((response) => {
      if (response && (response.ok || response.type === 'opaque')) {
        cache.put(request, response.clone());
      }
      return response;
    })
    .catch(() => undefined);

  if (cached) {
    return cached;
  }

  const fresh = await networkPromise;
  return fresh || Response.error();
}

self.addEventListener('fetch', (event) => {
  const { request } = event;

  // Never intercept non-GET mutations (keeps CSRF headers & session writes untouched)
  if (request.method !== 'GET') {
    return;
  }

  const url = new URL(request.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return;
  }

  // Never cache or intercept API calls, auth callbacks, or Vite dev internals
  if (isExcludedPath(url)) {
    return;
  }

  const acceptHeader = request.headers.get('accept') || '';
  const isNavigation = request.mode === 'navigate' || acceptHeader.includes('text/html');

  if (isNavigation && url.origin === self.location.origin) {
    event.respondWith(networkFirstNavigation(request, url));
    return;
  }

  if (isStaticAssetRequest(url)) {
    // Immutable Vite hashed bundles use Cache-First; icons, fonts & manifest use Stale-While-Revalidate
    if (url.origin === self.location.origin && url.pathname.startsWith('/assets/')) {
      event.respondWith(cacheFirstAsset(request));
    } else {
      event.respondWith(staleWhileRevalidateAsset(request));
    }
  }
});
