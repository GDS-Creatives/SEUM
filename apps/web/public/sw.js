/* global self, caches, fetch, Request, Response */
/* SEUM driver PWA service worker: app shell + offline driver schedule. */
const VERSION = 'v1';
const SHELL_CACHE = `seum-shell-${VERSION}`;
const DRIVER_PREFIX = `seum-driver-legs-${VERSION}`;
const APP_SHELL = [
  '/',
  '/dashboard/schedules',
  '/offline.html',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
];

function tokenHash(request) {
  const token = request.headers.get('Authorization') || '';
  let hash = 0;
  for (let index = 0; index < token.length; index += 1) {
    hash = (hash * 31 + token.charCodeAt(index)) | 0;
  }
  return (hash >>> 0).toString(36);
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response && response.ok) {
    const cache = await caches.open(SHELL_CACHE);
    await cache.put(request, response.clone());
  }
  return response;
}

async function networkFirstDriverLegs(request) {
  // Cache per signed-in user so one driver's schedule is never served to another.
  const cacheName = `${DRIVER_PREFIX}-${tokenHash(request)}`;
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response && response.ok) await cache.put(request, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(request);
    if (cached) return cached;
    const offline = await caches.match('/offline.html');
    return offline || Response.error();
  }
}

async function navigate(request) {
  try {
    const response = await fetch(request);
    if (response && response.ok) {
      const cache = await caches.open(SHELL_CACHE);
      await cache.put(request, response.clone());
    }
    return response;
  } catch (error) {
    const cached = await caches.match(request);
    if (cached) return cached;
    const schedule = await caches.match('/dashboard/schedules');
    if (schedule) return schedule;
    const offline = await caches.match('/offline.html');
    return offline || Response.error();
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then((cache) => Promise.allSettled(
        APP_SHELL.map((url) => cache.add(new Request(url, { cache: 'reload' }))),
      ))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key.startsWith('seum-shell-') || key.startsWith('seum-driver-legs-'))
          .filter((key) => key !== SHELL_CACHE && !key.startsWith(DRIVER_PREFIX))
          .map((key) => caches.delete(key)),
      ))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (!event.data || event.data.type !== 'CLEAR_DRIVER_CACHE') return;
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((key) => key.startsWith(DRIVER_PREFIX)).map((key) => caches.delete(key)),
      )),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  // The driver API may be on a different origin; the service worker still sees
  // requests made by pages it controls.
  if (url.pathname.endsWith('/operations/drivers/me/legs')) {
    event.respondWith(networkFirstDriverLegs(request));
    return;
  }
  if (url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(navigate(request));
    return;
  }
  if (
    url.pathname.startsWith('/_next/static/')
    || url.pathname.startsWith('/icons/')
    || url.pathname === '/manifest.webmanifest'
  ) {
    event.respondWith(cacheFirst(request));
  }
});
