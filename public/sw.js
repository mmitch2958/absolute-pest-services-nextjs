/*
 * Absolute Pest field-portal service worker (STE-561).
 *
 * The field pages are client-rendered screens that keep the technician's job
 * log on the device (STE-540 P9). That queue only helps if the page can open.
 * This worker caches a small app shell for the field routes and their build
 * assets, so a reload or a fresh open in a dead zone still renders the form.
 *
 * Scope rules:
 * - Only same-origin GET requests are considered.
 * - Only /field/* navigations and /_next/static/* assets are cached.
 * - /api/* is never cached or intercepted: the offline queue owns retries, and
 *   a cached API answer would hide a real server failure.
 * - /admin/* and every public marketing page are never cached.
 * - Cached pages contain no customer data: the field screens read their data
 *   from the API (never cached) and from IndexedDB.
 *
 * Bump VERSION after a change to the shell policy. Activation deletes every
 * older aps-field-* cache.
 */
const VERSION = 'v1';
const CACHE_PREFIX = 'aps-field-';
const SHELL_CACHE = `${CACHE_PREFIX}${VERSION}-shell`;
const ASSET_CACHE = `${CACHE_PREFIX}${VERSION}-assets`;

const SHELL_ROUTES = ['/field', '/field/log', '/field/history', '/field/schedule'];
const SHELL_FALLBACK = '/field/log';
const ASSET_PREFIXES = ['/_next/static/'];
const MAX_CACHED_ASSETS = 200;

self.addEventListener('install', (event) => {
  event.waitUntil(
    precacheShell()
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    cleanOldCaches()
      .catch(() => {})
      .then(() => self.clients.claim())
  );
});

function isFieldRoute(pathname) {
  return pathname === '/field' || pathname === '/field/' || pathname.startsWith('/field/');
}

function isShellAsset(pathname) {
  return ASSET_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

function isHtml(response) {
  const type = response.headers.get('content-type') || '';
  return type.includes('text/html');
}

function shellKey(pathname) {
  return new URL(pathname, self.location.origin).href;
}

async function cleanOldCaches() {
  const names = await caches.keys();
  await Promise.all(
    names
      .filter((name) => name.startsWith(CACHE_PREFIX) && name !== SHELL_CACHE && name !== ASSET_CACHE)
      .map((name) => caches.delete(name))
  );
}

/** Fetch each field route once and remember the build assets it references. */
async function precacheShell() {
  const shell = await caches.open(SHELL_CACHE);
  const assetUrls = new Set();

  await Promise.all(
    SHELL_ROUTES.map(async (route) => {
      const key = shellKey(route);
      try {
        const response = await fetch(
          new Request(key, { cache: 'reload', credentials: 'same-origin', headers: { accept: 'text/html' } })
        );
        if (!response.ok || !isHtml(response)) return;
        const html = await response.clone().text();
        for (const url of extractAssetUrls(html)) assetUrls.add(url);
        await shell.put(key, response);
      } catch {
        // Offline or a failed route: keep whatever the cache already holds.
      }
    })
  );

  if (assetUrls.size > 0) await cacheAssets([...assetUrls]);
}

/** Pull /_next/static URLs out of the rendered HTML (scripts, styles, preloads). */
function extractAssetUrls(html) {
  const urls = new Set();
  const pattern = /(?:src|href)="(\/_next\/static\/[^"]+)"/g;
  let match;
  while ((match = pattern.exec(html)) !== null) urls.add(shellKey(match[1]));
  return urls;
}

async function cacheAssets(urls) {
  const cache = await caches.open(ASSET_CACHE);
  await Promise.all(
    urls.map(async (url) => {
      try {
        const response = await fetch(new Request(url, { cache: 'reload', credentials: 'same-origin' }));
        if (response.ok) await cache.put(url, response);
      } catch {
        // A missing asset keeps the rest of the shell usable; skip it.
      }
    })
  );
  await trimAssetCache(cache);
}

/** Keep the device cache bounded when a deployment brings new chunk names. */
async function trimAssetCache(cache) {
  const keys = await cache.keys();
  if (keys.length <= MAX_CACHED_ASSETS) return;
  const stale = keys.slice(0, keys.length - MAX_CACHED_ASSETS);
  await Promise.all(stale.map((request) => cache.delete(request)));
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  if (request.mode === 'navigate') {
    if (!isFieldRoute(url.pathname)) return;
    event.respondWith(handleFieldNavigation(event, url));
    return;
  }

  if (isShellAsset(url.pathname)) {
    event.respondWith(handleShellAsset(event, request));
  }
});

/**
 * Network first so an online technician always gets the current form. The
 * device copy is the fallback. A redirect (for example to sign-in) is never
 * stored, because it would pin the shell to the wrong screen.
 */
async function handleFieldNavigation(event, url) {
  const key = shellKey(url.pathname);
  try {
    const response = await fetch(event.request);
    const finalPath = response.url ? new URL(response.url).pathname : url.pathname;
    if (response.ok && isHtml(response) && finalPath === url.pathname) {
      const copy = response.clone();
      event.waitUntil(
        caches
          .open(SHELL_CACHE)
          .then((cache) => cache.put(key, copy))
          .catch(() => {})
      );
    }
    return response;
  } catch (error) {
    const cached = await caches.match(key);
    if (cached) return cached;
    const fallback = await caches.match(shellKey(SHELL_FALLBACK));
    if (fallback) return fallback;
    throw error;
  }
}

/** Cache first: build assets are content-addressed and immutable. */
async function handleShellAsset(event, request) {
  const cached = await caches.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response.ok) {
    const copy = response.clone();
    event.waitUntil(
      caches
        .open(ASSET_CACHE)
        .then((cache) => cache.put(request, copy).then(() => trimAssetCache(cache)))
        .catch(() => {})
    );
  }
  return response;
}
