// Ortak Defter — çevrimdışı açılabilsin diye uygulama dosyalarını önbelleğe alır
const CACHE = 'ortak-defter-v1795873982';
const SHELL = [
  './', './index.html', './app.css', './fonts.css', './config.js', './chrome-shim.js',
  './js/web.js', './js/app.js', './js/model.js', './js/drive.js', './js/sync.js',
  './manifest.webmanifest', './icons/icon192.png', './icons/icon512.png', './icons/icon32.png',
];
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return; // Google/Drive istekleri doğrudan ağa
  if (e.request.mode === 'navigate') {
    // Sayfa: önce ağ (güncel sürüm), yoksa önbellek
    e.respondWith(fetch(e.request).then((r) => { caches.open(CACHE).then((c) => c.put('./index.html', r.clone())); return r; })
      .catch(() => caches.match('./index.html')));
    return;
  }
  // Diğer dosyalar: önbellekten hızlı aç, arkada güncelle
  e.respondWith(caches.match(e.request).then((hit) => {
    const net = fetch(e.request).then((r) => { if (r.ok) caches.open(CACHE).then((c) => c.put(e.request, r.clone())); return r; }).catch(() => hit);
    return hit || net;
  }));
});
