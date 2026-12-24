/* Service worker: app shell cache-first, forecast data network-first with offline fallback. */
const VERSION = 'v1.12.0';
const SHELL_CACHE = 'sf-shell-' + VERSION;
const DATA_CACHE = 'sf-data-v1';
const SHELL = ['./', './index.html', './styles.css', './app.js', './grid.js', './accuracy.js', './report.js', './parking.js', './manifest.webmanifest',
  './icons/icon-180.png', './icons/icon-192.png', './icons/icon-512.png'];
const DATA_HOSTS = ['api.open-meteo.com', 'ensemble-api.open-meteo.com', 'api.weather.gov', 'wcc.sc.egov.usda.gov'];

self.addEventListener('install', (e) => {
  // cache: 'reload' skips the browser's HTTP cache (GitHub Pages sends max-age=600), so a new version caches new files
  e.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((k) => k.startsWith('sf-shell-') && k !== SHELL_CACHE).map((k) => caches.delete(k))
  )).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (DATA_HOSTS.includes(url.hostname)) {
    e.respondWith((async () => {
      const cache = await caches.open(DATA_CACHE);
      try {
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
        return res;
      } catch (err) {
        const hit = await cache.match(req, { ignoreSearch: false });
        if (hit) return hit;
        throw err;
      }
    })());
    return;
  }
  // Snow stake still: always try the camera, fall back to the last image seen (opaque responses are fine to cache)
  if (url.hostname.endsWith('hdrelay.com')) {
    e.respondWith((async () => {
      const cache = await caches.open(DATA_CACHE);
      try { const res = await fetch(req); cache.put('snowstake-last', res.clone()); return res; }
      catch (err) { const hit = await cache.match('snowstake-last'); if (hit) return hit; throw err; }
    })());
    return;
  }
  // Report narration MP3: leave it to the browser. iOS fetches media in byte ranges, which a cache can't serve well.
  if (url.origin === self.location.origin && url.pathname.endsWith('.mp3')) return;
  // Daily data files (mountain report, accuracy audit): network first so a new morning report shows at once
  if (url.origin === self.location.origin && url.pathname.includes('/data/')) {
    e.respondWith((async () => {
      const cache = await caches.open(DATA_CACHE);
      try { const res = await fetch(req, { cache: 'no-cache' }); if (res.ok) cache.put(req, res.clone()); return res; }
      catch (err) { const hit = await cache.match(req, { ignoreSearch: true }); if (hit) return hit; throw err; }
    })());
    return;
  }
  if (url.origin === self.location.origin) {
    // Stale-while-revalidate for the app shell
    e.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      const hit = await cache.match(req, { ignoreSearch: true });
      const net = fetch(req, { cache: 'no-cache' }).then((res) => { if (res.ok) cache.put(req, res.clone()); return res; }).catch(() => null);
      return hit || (await net) || (await cache.match('./index.html'));
    })());
  }
});
