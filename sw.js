/* Doom dashboard service worker (v4) — offline ENTRY, nothing else.
 *
 * v4: version bump only. The worker still serves the WEB dashboard
 * (anu-ai.vercel.app). The Android app (v4) bundles the dashboard as
 * local files and SKIPS registration entirely (registerDoomSW returns
 * early in local mode) — the worker caches nothing useful there, and
 * offline entry reads Ready from the local files instead.
 *
 * What it does: caches ONLY the dashboard document (council.html) so the
 * app opens from cache on a cold start with no network — home view plus
 * the localStorage history/outbox stay visible offline, exactly like Muse.
 *
 * What it never does:
 *  - Never caches API responses or POSTs. ALL /api/* requests and every
 *    non-GET / non-document request pass straight through to the network.
 *  - Serves the cached page first when one is saved on the phone
 *    (stale-while-revalidate since v3.5 — see below); the network only
 *    refreshes the cache in the background. A deploy reaches the phone
 *    on the next open, never later than one open behind.
 *  - Never caches anything else (no fonts, no images, no other pages).
 *
 * v3.5 changes (the 4 Dec 20:03 black-screen failure):
 *  - The document is now STALE-WHILE-REVALIDATE, not network-first.
 *    Network-first was the black screen: every cold open waited for the
 *    full 405 KB document over the network before ANY paint — even with
 *    a warm cache sitting on the phone — so slow 4G read as a black
 *    hang, and the user rightly asked why opening needs the internet
 *    at all. Now the cached copy paints immediately and the network
 *    only refreshes the cache in the background; the fresh copy applies
 *    on the next open (at most one open behind a deploy — the same rule
 *    every PWA uses). Measured in the lab: warm-cache slow-4G first
 *    paint 1374 ms (network-first) → ~90 ms (cache-first, same as
 *    offline). A cold cache still needs the network once — unavoidable,
 *    and the shell's branded splash covers that first download.
 *  - Install/activate verification now reads the NEW cache object,
 *    not the global caches.match(). The global match also finds the
 *    OLD cache's copy, so a failed add could still "verify" and the
 *    new worker could take over — and delete — the only offline entry
 *    while its own cache was cold. The v3.2 intent is now real.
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
const SW_VERSION = 'doom-v4';
const CACHE_NAME = 'doom-shell-' + SW_VERSION;
const SHELL_URL = '/council.html';

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      // v3.5: verify against the NEW cache object, not the global match.
      // The global caches.match() also finds the OLD cache's copy, so a
      // failed add could still "verify" — and the new worker would take
      // over with a cold cache. The v3.2 intent (never take over cold)
      // is only real when the check reads the new cache itself.
      .then((cache) => cache.add(SHELL_URL).then(() => cache))
      .then((cache) => cache.match(SHELL_URL))
      .then((matched) => {
        if (matched) return self.skipWaiting();
        return Promise.resolve();
      })
      .catch(() => Promise.resolve())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    // v3.5: same scoping fix as install — the old-cache protection must
    // read the NEW cache, not the global match (which finds the old
    // copy and would delete the only offline entry while the new cache
    // is still cold, e.g. a waiting worker activating after all clients
    // closed). Only when the new cache is verified warm do old caches go.
    caches.open(CACHE_NAME)
      .then((cache) => cache.match(SHELL_URL))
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
  // Document: STALE-WHILE-REVALIDATE (v3.5). The 4 Dec black-screen
  // failure was network-first: every cold open waited for the full
  // 405 KB document over the network before ANY paint — even with a
  // warm cache on the phone — so slow 4G read as a black hang, and the
  // user rightly asked why opening needs the internet at all. Now the
  // cached copy paints immediately and the network only refreshes the
  // cache in the background; the fresh copy applies on the next open
  // (at most one open behind a deploy — the same rule every PWA uses).
  event.respondWith(
    caches.match(SHELL_URL).then((cached) => {
      const network = fetch(req).then((res) => {
        // v3.2 rule kept: only cache a GOOD response — a 500/404 body
        // must never be cached and served offline as if it were the
        // dashboard.
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE_NAME)
            .then((cache) => cache.put(SHELL_URL, copy))
            .catch(() => {});
        }
        return res;
      }).catch(() => null);
      if (cached) {
        // Paint NOW from the phone; refresh the cache behind it.
        event.waitUntil(network);
        return cached;
      }
      // Cold cache: the network is the only copy. If it fails too,
      // the navigation fails and the shell's offline page answers
      // (same honest wall as v3.2 — the dashboard was never saved).
      return network.then((res) => res || Response.error());
    })
  );
});
