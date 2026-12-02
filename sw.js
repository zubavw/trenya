'use strict';

const cacheName = 'zubavw-trenya-3.1.0';
const cachePrefix = 'zubavw-trenya-';
const home = new URL('./', self.registration.scope);
const assets = ['index.html', 'app.css?v=3.1', 'mass-plan.js?v=3.1', 'journal.js?v=3.1',
  'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
const assetURLs = new Set(assets.map(path => new URL(path, home).href));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName)
    .then(cache => cache.addAll([home.href, ...assetURLs].map(url => new Request(url, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(names => Promise.all(names.filter(name => name.startsWith(cachePrefix) && name !== cacheName)
      .map(name => caches.delete(name))))
    .then(() => self.clients.claim()));
});

async function respond(request, fallback) {
  const cache = await caches.open(cacheName);
  try {
    const response = await fetch(request);
    if (response.ok) return response;
    const saved = await cache.match(fallback);
    return saved || response;
  } catch {
    return await cache.match(fallback) || Response.error();
  }
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== home.origin) return;
  if (request.mode === 'navigate' && (url.pathname === home.pathname || url.pathname === home.pathname + 'index.html')) {
    event.respondWith(respond(request, home.href));
  } else if (assetURLs.has(url.href)) {
    event.respondWith(respond(request, url.href));
  }
});
