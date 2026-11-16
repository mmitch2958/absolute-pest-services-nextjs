import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

/**
 * Behavioural checks for the field-portal service worker (STE-561).
 *
 * The worker is a plain public/sw.js file, so these tests load it in a small
 * simulated service-worker scope: real Request/Response objects, an in-memory
 * CacheStorage, and explicit install/activate/fetch dispatches. Nothing here
 * reaches the network.
 */

const ORIGIN = 'https://absolutepestservices.com';
const SOURCE = readFileSync(path.join(process.cwd(), 'public/sw.js'), 'utf8');

const SHELL_ROUTES = ['/field', '/field/log', '/field/history', '/field/schedule'];
const SHELL_CACHE = 'aps-field-v1-shell';
const ASSET_CACHE = 'aps-field-v1-assets';

type FetchImpl = (request: Request) => Promise<Response>;
type Listener = (event: Record<string, unknown>) => void;

function toKey(request: Request | string): string {
  return typeof request === 'string' ? request : request.url;
}

class MemoryCache {
  entries = new Map<string, Response>();

  async put(request: Request | string, response: Response) {
    this.entries.set(toKey(request), response.clone());
  }

  async match(request: Request | string) {
    const hit = this.entries.get(toKey(request));
    return hit ? hit.clone() : undefined;
  }

  async delete(request: Request | string) {
    return this.entries.delete(toKey(request));
  }

  async keys() {
    return [...this.entries.keys()].map((url) => new Request(url));
  }
}

class MemoryCaches {
  store = new Map<string, MemoryCache>();

  async open(name: string) {
    let cache = this.store.get(name);
    if (!cache) {
      cache = new MemoryCache();
      this.store.set(name, cache);
    }
    return cache;
  }

  async keys() {
    return [...this.store.keys()];
  }

  async delete(name: string) {
    return this.store.delete(name);
  }

  async match(request: Request | string) {
    for (const cache of this.store.values()) {
      const hit = await cache.match(request);
      if (hit) return hit;
    }
    return undefined;
  }
}

function htmlResponse(body: string, url?: string) {
  const response = new Response(body, {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
  if (url) Object.defineProperty(response, 'url', { value: url });
  return response;
}

function navigationRequest(pathname: string) {
  const request = new Request(ORIGIN + pathname, { headers: { accept: 'text/html' } });
  Object.defineProperty(request, 'mode', { value: 'navigate' });
  return request;
}

function loadWorker(fetchImpl: FetchImpl) {
  const listeners = new Map<string, Listener[]>();
  const cachesApi = new MemoryCaches();

  const sandbox: Record<string, unknown> = {
    self: {
      location: { origin: ORIGIN },
      addEventListener(type: string, listener: Listener) {
        const list = listeners.get(type) ?? [];
        list.push(listener);
        listeners.set(type, list);
      },
      skipWaiting: async () => {},
      clients: { claim: async () => {} },
    },
    caches: cachesApi,
    fetch: (input: Request) => fetchImpl(input),
    Request,
    Response,
    Headers,
    URL,
    console,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SOURCE, sandbox, { filename: 'public/sw.js' });

  function dispatch(type: string, init: Record<string, unknown>) {
    const waits: Promise<unknown>[] = [];
    let response: Promise<Response> | undefined;
    const event = {
      ...init,
      waitUntil: (promise: Promise<unknown>) => waits.push(promise),
      respondWith: (promise: Promise<Response>) => {
        response = promise;
      },
    };
    for (const listener of listeners.get(type) ?? []) listener(event);

    return {
      responded: () => response !== undefined,
      settle: async () => {
        await Promise.allSettled(waits);
        return response ? await response : undefined;
      },
    };
  }

  return { caches: cachesApi, dispatch };
}

function shellHtml(route: string): string {
  return (
    `<!doctype html><html><head>` +
    `<link rel="stylesheet" href="/_next/static/css${route}.css">` +
    `</head><body data-route="${route}">` +
    `<script src="/_next/static/chunks${route}.js"></script>` +
    `</body></html>`
  );
}

async function installedWorker(options: { offline?: boolean } = {}) {
  const state = { offline: options.offline ?? false };
  const requests: string[] = [];

  const worker = loadWorker(async (request) => {
    if (state.offline) throw new TypeError('Failed to fetch');
    const url = new URL(request.url);
    requests.push(url.pathname);
    if (SHELL_ROUTES.includes(url.pathname)) return htmlResponse(shellHtml(url.pathname), request.url);
    if (url.pathname.startsWith('/_next/static/')) {
      return new Response('asset-body', { headers: { 'content-type': 'application/javascript' } });
    }
    return new Response('not found', { status: 404 });
  });

  await worker.dispatch('install', {}).settle();
  return { worker, state, requests };
}

test('install caches the four field routes and the build assets they use', async () => {
  const { worker, requests } = await installedWorker();

  const shell = await worker.caches.open(SHELL_CACHE);
  const shellKeys = (await shell.keys()).map((request) => new URL(request.url).pathname).sort();
  assert.deepEqual(shellKeys, [...SHELL_ROUTES].sort());

  const assets = await worker.caches.open(ASSET_CACHE);
  const assetKeys = (await assets.keys()).map((request) => new URL(request.url).pathname).sort();
  assert.deepEqual(assetKeys, [
    '/_next/static/chunks/field.js',
    '/_next/static/chunks/field/history.js',
    '/_next/static/chunks/field/log.js',
    '/_next/static/chunks/field/schedule.js',
    '/_next/static/css/field.css',
    '/_next/static/css/field/history.css',
    '/_next/static/css/field/log.css',
    '/_next/static/css/field/schedule.css',
  ].sort());

  assert.ok(requests.includes('/field/log'));
});

test('a reload with no connection serves the cached field shell', async () => {
  const { worker, state } = await installedWorker();
  state.offline = true;

  const navigation = worker.dispatch('fetch', { request: navigationRequest('/field/log') });
  const response = await navigation.settle();

  assert.ok(response, 'the worker must answer the navigation');
  assert.equal(response.status, 200);
  assert.match(await response.text(), /data-route="\/field\/log"/);
});

test('an uncached field route falls back to the Log Job shell instead of an error page', async () => {
  const { worker, state } = await installedWorker();
  state.offline = true;

  const navigation = worker.dispatch('fetch', { request: navigationRequest('/field/photos') });
  const response = await navigation.settle();

  assert.ok(response);
  assert.match(await response.text(), /data-route="\/field\/log"/);
});

test('online navigation returns the fresh page and replaces the stored copy', async () => {
  let build = 1;
  const worker = loadWorker(async (request) => {
    const url = new URL(request.url);
    if (SHELL_ROUTES.includes(url.pathname)) {
      return htmlResponse(
        `<html><body data-build="${build}" data-route="${url.pathname}"></body></html>`,
        request.url
      );
    }
    if (url.pathname.startsWith('/_next/static/')) return new Response('asset-body');
    return new Response('not found', { status: 404 });
  });
  await worker.dispatch('install', {}).settle();

  build = 2;
  const response = await worker.dispatch('fetch', { request: navigationRequest('/field/log') }).settle();
  assert.ok(response);
  assert.match(await response.text(), /data-build="2"/);

  const cached = await worker.caches.open(SHELL_CACHE).then((cache) => cache.match(ORIGIN + '/field/log'));
  assert.ok(cached);
  assert.match(await (cached as Response).text(), /data-build="2"/);
});

test('a sign-in redirect is never stored as the field shell', async () => {
  const worker = loadWorker(async (request) => {
    const url = new URL(request.url);
    if (url.pathname === '/field/log') {
      const redirect = new Response(null, {
        status: 302,
        headers: { location: '/sign-in', 'content-type': 'text/html' },
      });
      Object.defineProperty(redirect, 'url', { value: ORIGIN + '/sign-in' });
      return redirect;
    }
    return new Response('not found', { status: 404 });
  });

  const navigation = worker.dispatch('fetch', { request: navigationRequest('/field/log') });
  const response = await navigation.settle();
  assert.equal(response?.status, 302);

  const shell = await worker.caches.open(SHELL_CACHE);
  assert.equal((await shell.keys()).length, 0);
});

test('API, admin and third-party requests are left alone', async () => {
  const { worker } = await installedWorker();

  const api = worker.dispatch('fetch', {
    request: new Request(ORIGIN + '/api/field/sync', { method: 'POST' }),
  });
  assert.equal(api.responded(), false);

  const apiRead = worker.dispatch('fetch', { request: new Request(ORIGIN + '/api/field/suggestions') });
  assert.equal(apiRead.responded(), false);

  const admin = worker.dispatch('fetch', { request: navigationRequest('/admin/job-logs') });
  assert.equal(admin.responded(), false);

  const signage = worker.dispatch('fetch', { request: navigationRequest('/services') });
  assert.equal(signage.responded(), false);

  const thirdParty = worker.dispatch('fetch', {
    request: new Request('https://www.googletagmanager.com/gtm.js'),
  });
  assert.equal(thirdParty.responded(), false);
});

test('build assets are served from the device cache while offline', async () => {
  const { worker, state } = await installedWorker();
  state.offline = true;

  const cachedAsset = worker.dispatch('fetch', {
    request: new Request(ORIGIN + '/_next/static/chunks/field/log.js'),
  });
  const response = await cachedAsset.settle();
  assert.equal(await response?.text(), 'asset-body');

  const missingAsset = worker.dispatch('fetch', {
    request: new Request(ORIGIN + '/_next/static/chunks/not-cached.js'),
  });
  await assert.rejects(async () => {
    await missingAsset.settle();
  });
});

test('activation deletes older shell caches and keeps the current one', async () => {
  const { worker } = await installedWorker();
  const stale = await worker.caches.open('aps-field-v0-shell');
  await stale.put(ORIGIN + '/field/log', htmlResponse('stale'));
  const unrelated = await worker.caches.open('other-app-cache');

  await worker.dispatch('activate', {}).settle();

  const names = await worker.caches.keys();
  assert.deepEqual(names.sort(), [ASSET_CACHE, SHELL_CACHE, 'other-app-cache'].sort());
  assert.ok(unrelated);
});
