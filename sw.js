const CACHE = 'mass-builder-v881';
const ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './app.js?v=8.8.1',
  './data.js?v=8.8.1',
  './icon-192.png',
  './body-carbon.webp',
  './icon-512.png'
];

// Установка: кешируем файлы
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE).then(c => c.addAll(ASSETS))
  );
  self.skipWaiting();
});

// Активация: удаляем старые кеши
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k.startsWith("mass-builder-") && k !== CACHE).map(k => caches.delete(k)))
    )
  );
  self.clients.claim();
});

// Запросы: сначала кеш, потом сеть
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith(
    caches.open(CACHE).then(c => c.match(e.request)).then(r => {
      if (r) return r;
      return fetch(e.request).then(resp => {
        if (!resp.ok) return resp;
        const copy = resp.clone();
        caches.open(CACHE).then(c => c.put(e.request, copy)).catch(() => {});
        return resp;
      }).catch(() => e.request.mode === 'navigate' ? caches.match('./index.html') : Response.error());
    })
  );
});
