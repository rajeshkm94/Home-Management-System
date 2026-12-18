/* HomeHub service worker.
 *
 * - App shell (index.html, hashed /assets/*, icons, manifest) is cached so the installed app opens offline.
 * - Page navigations: network first, fall back to the cached shell.
 * - /api/*: network first and NEVER stored. Every API response is household-private (amounts, documents,
 *   people), so nothing from /api is written to any cache; /api/v1/attachments/* downloads are not even
 *   intercepted. When offline, API GETs get a JSON 503 so the UI can say "You are offline".
 * - Nothing private is cached, so sign-out has nothing to wipe; it still asks us to drop old shells.
 * Bump VERSION to force clients onto a fresh cache.
 */
const VERSION = 'v2';
const SHELL_CACHE = `homehub-shell-${VERSION}`;
const SHELL = ['/', '/manifest.webmanifest', '/icon.svg', '/icons/icon-192.png', '/icons/icon-512.png', '/icons/maskable-192.png', '/icons/apple-touch-icon.png'];

/** Precache the shell plus the JS/CSS that index.html references, so the very first install works offline. */
async function precache() {
  const cache = await caches.open(SHELL_CACHE);
  await cache.addAll(SHELL);
  try {
    const html = await (await cache.match('/')).text();
    const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
    if (assets.length) await cache.addAll(assets);
  } catch { /* shell still works online; assets get cached on first use */ }
}

self.addEventListener('install', (e) => { e.waitUntil(precache().then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith('homehub-') && k !== SHELL_CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('message', (e) => {
  if (e.data === 'SKIP_WAITING') self.skipWaiting();
  if (e.data === 'CLEAR_PRIVATE') e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith('homehub-') && k !== SHELL_CACHE).map((k) => caches.delete(k)))));
});

const offlineJson = () => new Response(JSON.stringify({ error: 'Offline', message: 'You are offline. Connect to your home network to load this.' }), {
  status: 503, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Private file downloads and every non-GET go straight to the network, untouched.
  if (url.pathname.startsWith('/api/v1/attachments') || req.method !== 'GET') return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/health') {
    e.respondWith(fetch(req).catch(offlineJson));   // network first, never cached
    return;
  }
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then((res) => {
      if (res.ok && res.headers.get('content-type')?.includes('text/html')) {
        const copy = res.clone();
        caches.open(SHELL_CACHE).then((c) => c.put('/', copy));
      }
      return res;
    }).catch(async () => (await caches.match('/')) ?? Response.error()));
    return;
  }
  // Static files: hashed /assets/* never change, so cache first; other public files get refreshed in the background.
  e.respondWith(caches.match(req).then((hit) => {
    if (hit && url.pathname.startsWith('/assets/')) return hit;
    const net = fetch(req).then((res) => {
      if (res.ok && res.type === 'basic') { const copy = res.clone(); caches.open(SHELL_CACHE).then((c) => c.put(req, copy)); }
      return res;
    });
    if (hit) { net.catch(() => {}); return hit; }   // stale-while-revalidate
    return net;
  }));
});
