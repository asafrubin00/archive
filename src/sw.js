/* Opens Archive without a connection. vite.config.ts fills in the build and its files, so every release brings its own copy. */
const BUILD = '__BUILD__', FILES = __FILES__;
const APP = `app-${BUILD}`, SEEN = 'covers-seen', SMALL = 'covers-small', KEEP = 500;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(APP).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    // The release before this one stays too: a tab still open on it may need its files
    const old = (await caches.keys()).filter((k) => k.startsWith('app-') && k !== APP);
    await Promise.all(old.slice(0, -1).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

const timed = (req, ms) => { const a = new AbortController(), t = setTimeout(() => a.abort(), ms); return fetch(req, { signal: a.signal }).finally(() => clearTimeout(t)); };
async function page(req) {
  const saved = async () => (await caches.open(APP)).match('/index.html');
  try { const r = await timed(req, 6000); return r.ok || r.type === 'opaqueredirect' ? r : (await saved()) ?? r; }
  catch { return (await saved()) ?? Response.error(); }
}
const file = async (req) => (await (await caches.open(APP)).match(req, { ignoreSearch: true })) ?? (await caches.match(req, { ignoreSearch: true })) ?? fetch(req);

/** Hosts that don't let a page keep their pictures: those are only shown, never saved. */
const closed = new Set();
let puts = 0;
async function picture(req) {
  const seen = await caches.open(SEEN), had = await seen.match(req.url); if (had) return had;
  const host = new URL(req.url).host;
  const small = async () => (await caches.open(SMALL)).match(req.url);
  if (!closed.has(host)) {
    try {
      const r = await fetch(req.url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' });
      if (r.ok) {
        const copy = r.clone();
        void seen.put(req.url, copy).then(async () => { if (++puts % 25) return; const all = await seen.keys(); await Promise.all(all.slice(0, Math.max(0, all.length - KEEP)).map((k) => seen.delete(k))); }).catch(() => undefined);
      }
      return r;
    } catch { const s = await small(); if (s) return s; if (navigator.onLine) closed.add(host); }
  }
  try { return await fetch(req); } catch (e) { const s = await small(); if (s) return s; throw e; }
}

self.addEventListener('fetch', (e) => {
  const req = e.request; if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === self.location.origin) {
    if (url.pathname.startsWith('/api/') || url.pathname === '/version.json') return;
    if (req.mode === 'navigate') e.respondWith(page(req));
    else if (FILES.includes(url.pathname) || url.pathname.startsWith('/assets/')) e.respondWith(file(req));
  } else if (req.destination === 'image' && url.protocol === 'https:') e.respondWith(picture(req));
});
