// The app's helper in the background. It does ONE thing: when there is no internet, it shows a
// friendly page instead of the browser's error. It never keeps old copies of the app or of your
// account data, so a phone can never be stuck on an old version or show stale balances.
const OFFLINE = '/offline.html', KEEP = 'ayiti-offline-1';
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(KEEP).then((c) => c.addAll([OFFLINE, '/img/brand/icon-192.png'])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== KEEP).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;              // scripts, pictures, the API: straight to the network
  e.respondWith(fetch(e.request).catch(() => caches.match(OFFLINE)));
});
