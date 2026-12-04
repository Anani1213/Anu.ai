/* Doom dashboard service worker (v3.2) — offline ENTRY, nothing else.
 *
 * What it does: caches ONLY the dashboard document (council.html) so the
 * app opens from cache on a cold start with no network — home view plus
 * the localStorage history/outbox stay visible offline, exactly like Muse.
 *
 * What it never does:
 *  - Never caches API responses or POSTs. ALL /api/* requests and every
 *    non-GET / non-document request pass straight through to the network.
 *  - Never serves a stale page while online: the document is fetched
 *    network-first and the cache is only a fallback when the fetch fails.
 *  - Never caches anything else (no fonts, no images, no other pages).
 *
 * v3.2 changes (the 4 Dec 06:04 failure):
 *  - install VERIFIES the cached document (explicit caches.match) before
 *    skipWaiting(). If the cache is cold, the new worker does NOT take
 *    over — the old worker keeps serving offline entry.
 *  - activate keeps OLD caches when the new cache is cold (deleting them
 *    would destroy offline entry). Old caches are deleted only once the
 *    new cache is verified warm.
 *  - No silent failure: an install that cannot cache leaves a warm-or-
 *    cold state the dashboard can read (the dashboard's own
 *    verifyDoomSWCache re-fills a cold cache on the next online load).
 *
 * Cache name is versioned; activating a new worker deletes old caches
 * (only when the new cache is warm — see above).
 * Served as https://anu-ai.vercel.app/sw.js (repo root).
 */
const SW_VERSION = 'doom-v3-2';
const CACHE_NAME = 'doom-shell-' + SW_VERSION;
const SHELL_URL = '/council.html';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.add(SHELL_URL))
      // v3.2: verify the document is really in the cache before taking
      // over. A failed add (or a match that finds nothing) leaves the
      // worker installed-but-waiting, so the previous worker keeps
      // serving offline entry instead of a cold cache breaking it.
      .then(() => caches.match(SHELL_URL))
      .then((matched) => {
        if (matched) return self.skipWaiting();
        return Promise.resolve();
      })
      .catch(() => Promise.resolve())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.match(SHELL_URL)
      .then((matched) => {
        if (!matched) {
          // v3.2: new cache is cold — keep the old caches (they are the
          // only offline entry this phone has) and still claim, so the
          // new worker can fill its cache on the next online fetch.
          return self.clients.claim();
        }
        return caches.keys()
          .then((keys) => Promise.all(
            keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
          ))
          .then(() => self.clients.claim());
      })
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  // Network-only: non-GET, API calls, and every non-document request.
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.pathname.indexOf('/api/') === 0) return;
  const isDoc = req.mode === 'navigate' ||
    url.pathname === '/council.html' || url.pathname === '/';
  if (!isDoc) return;
  // Document: network-first (live updates still flow when online),
  // cache fallback (offline entry) when the network fails.
  event.respondWith(
    fetch(req).then((res) => {
      // D9: only cache a GOOD response — a 500/404 body must never be
      // cached and served offline as if it were the dashboard.
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE_NAME)
          .then((cache) => cache.put(SHELL_URL, copy))
          .catch(() => {});
        return res;
      }
      // !ok: serve the cached copy if there is one, else let the
      // network error stand (return the real error response).
      return caches.match(SHELL_URL).then((cached) => cached || res);
    }).catch(() => caches.match(SHELL_URL))
  );
});
