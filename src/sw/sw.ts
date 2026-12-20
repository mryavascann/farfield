/// <reference lib="webworker" />
import { route } from './route';

// Supplied by the static site build.
declare const FARFIELD_CACHE: string;
declare const FARFIELD_PRECACHE: readonly string[];

const worker = self as unknown as ServiceWorkerGlobalScope;
const scope = new URL(worker.registration.scope);
const assets = new Set(FARFIELD_PRECACHE);

worker.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(FARFIELD_CACHE);
    await cache.addAll(FARFIELD_PRECACHE.map((asset) => new Request(new URL(asset, scope), {
      cache: 'reload', mode: 'same-origin', redirect: 'error',
    })));
    await worker.skipWaiting();
  })());
});

worker.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const versions = await caches.keys();
    await Promise.all(versions
      .filter((name) => /^farfield-[0-9a-f]{8}$/.test(name) && name !== FARFIELD_CACHE)
      .map((name) => caches.delete(name)));
    await worker.clients.claim();
  })());
});

function cached(key: string): Promise<Response | undefined> {
  return caches.match(key, { cacheName: FARFIELD_CACHE });
}

async function networkFirst(request: Request, key: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3_000);
  let response: Response | undefined;
  try {
    response = await fetch(request, { signal: controller.signal });
    if (response.ok || response.type === 'opaqueredirect') return response;
  } catch {
    // The installed copy also covers a lost connection or a timeout.
  } finally {
    clearTimeout(timer);
  }
  return await cached(key) ?? response ?? Response.error();
}

worker.addEventListener('fetch', (event) => {
  const decision = route(event.request, scope, assets);
  if (!decision) return;
  event.respondWith(decision.strategy === 'network-first'
    ? networkFirst(event.request, decision.key)
    : cached(decision.key).then((response) => response ?? fetch(event.request)));
});
