/* Service Worker: salva l'app shell per l'uso offline.
   Le immagini dei manga NON passano da qui: stanno in IndexedDB.
   Strategia: risponde dalla cache e aggiorna in background (stale-while-revalidate).
   Cambia V a ogni rilascio per forzare l'aggiornamento dei file. */
const V = 'manga-pwa-v3';
const SHELL = ['./', 'index.html', 'app.js', 'manifest.json', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(V).then(c => c.addAll(SHELL)));
  self.skipWaiting();
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== V).map(k => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // API, CDN e proxy: rete diretta
  e.respondWith(caches.open(V).then(async c => {
    const hit = await c.match(e.request, { ignoreSearch: true });
    const net = fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; })
      .catch(() => hit || c.match('index.html')); // offline: ripiega sulla pagina principale
    return hit || net;
  }));
});
