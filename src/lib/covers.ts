/** Saves every cover and poster on this device, small, for when there is no connection. The worker in src/sw.js shows them. */
const SMALL = 'covers-small';
/** The same picture at about 400 pixels, where its host offers that size in the address. */
export const smaller = (url: string) => url
  .replace(/(mzstatic\.com\/.*\/)\d+x\d+((?:bb|cc|sr)?[^/]*)$/, '$1400x400$2')
  .replace(/(dzcdn\.net\/images\/[^/]+\/[^/]+\/)\d+x\d+(-)/, '$1400x400$2');
export const canSaveCovers = () => typeof caches !== 'undefined' && __BUILD__ !== 'dev';
const wanted = (urls: (string | null | undefined)[]) => [...new Set(urls.filter((u): u is string => !!u && u.startsWith('https://')))];

export async function savedCovers(urls: (string | null | undefined)[]) {
  const have = new Set((await (await caches.open(SMALL)).keys()).map((r) => r.url)), all = wanted(urls);
  return { all: all.length, left: all.filter((u) => !have.has(new URL(u).href)) };
}
export async function saveCovers(urls: string[], step: (done: number, failed: number) => void, stop: () => boolean) {
  const c = await caches.open(SMALL), todo = [...urls]; let done = 0, failed = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    for (let u = todo.shift(); u && !stop(); u = todo.shift()) {
      try { const r = await fetch(smaller(u), { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' }); if (!r.ok) throw new Error(String(r.status)); await c.put(u, r); done++; }
      catch (e) { if ((e as Error).name === 'QuotaExceededError') { todo.length = 0; throw new Error('There is no more room on this device.'); } if (!navigator.onLine) { todo.length = 0; } failed++; }
      step(done, failed);
    }
  }));
  return { done, failed };
}
