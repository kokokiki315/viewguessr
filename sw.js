// ViewGuessr service worker: lets the game open offline and load faster.
// Bump VERSION when you change files, so players get the new copy.
const VERSION = 'vg-v5';
const SHELL = ['./', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'config.js', 'data/videos.json'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== VERSION && k !== 'vg-thumbs').map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Video data and the page itself: try the network first so players see fresh counts, fall back to cache offline
  if (url.origin === location.origin && ((/\/(videos|daily)\.json$|\/creators\/|config\.js$/.test(url.pathname)) || req.mode === 'navigate')) {
    e.respondWith(fetch(req).then(res => {
      const copy = res.clone();
      caches.open(VERSION).then(c => c.put(req, copy));
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
    return;
  }

  // Thumbnails: cache-first, kept in their own cache
  if (url.hostname === 'i.ytimg.com') {
    e.respondWith(caches.open('vg-thumbs').then(c => c.match(req).then(hit => hit || fetch(req).then(res => {
      c.put(req, res.clone()).then(() => c.keys()).then(k => Promise.all(k.slice(0, Math.max(0, k.length - 80)).map(r => c.delete(r))));
      return res;
    }))));
    return;
  }

  // Other files from this site: serve from cache, refresh in the background
  if (url.origin === location.origin) {
    e.respondWith(caches.match(req).then(hit => {
      const net = fetch(req).then(res => {
        const copy = res.clone();
        caches.open(VERSION).then(c => c.put(req, copy));
        return res;
      }).catch(() => hit);
      return hit || net;
    }));
  }
});
