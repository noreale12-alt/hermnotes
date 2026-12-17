// Herm Notes – service worker: l'app si apre anche senza internet.
const VERSION = 'hermnotes-v1';
const SHELL = ['./', './index.html', './style.css', './app.js', './store.js', './zip.js', './md.js', './ai.js', './extract.js',
  './visuals.js', './pdfview.js', './lscompat.js', './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png',
  './icon-maskable-512.png', './apple-touch-icon.png'];
const CDN = ['cdn.jsdelivr.net'];

self.addEventListener('install', (e) => e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('hermnotes-') && k !== VERSION && k !== 'hermnotes-cdn') await caches.delete(k);
  await self.clients.claim();
})()));

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin && url.pathname.startsWith(new URL(self.registration.scope).pathname)) {
    // prima la copia salvata (veloce e offline), aggiornata in background
    e.respondWith((async () => {
      const cache = await caches.open(VERSION);
      const cached = await cache.match(req, { ignoreSearch: true });
      const net = fetch(req).then((r) => { if (r.ok) cache.put(req, r.clone()); return r; }).catch(() => null);
      return cached || (await net) || (req.mode === 'navigate' ? cache.match('./index.html') : new Response('Offline', { status: 503 }));
    })());
    return;
  }
  if (CDN.includes(url.hostname)) {
    // librerie (lettore PDF, OCR, Excel): salvate al primo uso
    e.respondWith((async () => {
      const cache = await caches.open('hermnotes-cdn');
      const hit = await cache.match(req);
      if (hit) return hit;
      const r = await fetch(req);
      if (r.ok && (r.type === 'cors' || r.type === 'basic')) cache.put(req, r.clone());
      return r;
    })());
  }
});
