/* Service worker minimal : l'application s'ouvre même hors connexion (page déjà visitée).
   Réseau d'abord, copie locale en secours : une mise à jour du site est prise en compte tout de suite. */
const CACHE = 'scope-sim-v2';
const ASSETS = [
  './', 'index.html', 'scope.html', 'pilot.html', 'editor.html',
  'css/base.css', 'css/pilot.css', 'css/scope.css',
  'js/config.js', 'vendor/peerjs.min.js', 'js/common.js', 'js/engine.js', 'js/link.js', 'js/ui.js', 'js/scenarios.js', 'js/scope.js', 'js/pilot.js', 'js/editor.js',
  'assets/icon-192.png', 'assets/icon-512.png',
  'manifest-scope.json', 'manifest-pilot.json',
];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => Promise.allSettled(ASSETS.map((a) => c.add(a)))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || url.pathname.indexOf('/api/') >= 0) return;
  e.respondWith(
    fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req).then((r) => r || caches.match('index.html')))
  );
});
