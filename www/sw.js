const CACHE = 'fursan-almarifa-v1.16.0';
const ASSETS = ['./', './index.html', './styles.css', './mobile.css', './campaign.css', './game-ui.css', './light-theme.css', './app-pages.css', './modern-ui.css', './show-ui.css', './arena-game.css', './arena-momentum.css', './arena-rebirth.css', './arena-world.css', './arena-rebuild.css', './arena-season16.css', './gameplay.js', './app.js', './questions.js', './progression.js', './manifest.webmanifest', './icon.svg'];
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith(caches.match(request).then(cached => cached || fetch(request).then(response => {
    if (response.ok) { const copy = response.clone(); caches.open(CACHE).then(cache => cache.put(request, copy)); }
    return response;
  }).catch(() => caches.match('./index.html'))));
});
