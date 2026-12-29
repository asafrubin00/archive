import type { VercelRequest, VercelResponse } from '@vercel/node';
import { copyOffsite } from './_offsite.js';

/*
 * Nightly backup (Vercel cron, see vercel.json): every table (music, books, movies, TV and games, plus Mission Control's), saved as one gzipped JSON file to the
 * private "backups" folder in Supabase Storage. Keeps the last 30. Then a second copy, with the images, goes to Google (see _offsite.ts).
 * Env (Vercel → Settings → Environment Variables): VITE_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, CRON_SECRET.
 */
const TABLES = ['artists', 'releases', 'tracks', 'credits', 'annotations', 'critic_scores', 'lists', 'list_items', 'concerts', 'labels', 'release_labels', 'artist_labels',
  'bk_books', 'bk_authors', 'bk_book_authors', 'bk_series', 'bk_tags', 'bk_book_tags', 'bk_lists', 'bk_list_items', 'bk_reading_state', 'bk_annotations', 'bk_fields', 'bk_settings', 'bk_cache',
  'md_items', 'md_log', 'md_lists', 'md_list_items',
  'apple_music', // Apple Music play counts
  'mc_rows', 'mc_history', 'mc_calendar']; // Mission Control, a separate app that shares this database
/** Tables without an id that is unique on its own. */
const ORDER: Record<string, string> = { apple_music: 'owner,id', mc_rows: 'owner,id', mc_history: 'n', mc_calendar: 'owner' };
/** Newer tables: left out, rather than stopping the whole backup, until their setup SQL has been run. */
const OPTIONAL = new Set(['md_items', 'md_log', 'md_lists', 'md_list_items', 'apple_music', 'mc_rows', 'mc_history', 'mc_calendar']);
const KEEP = 30;
/** The free database gives up on slow reads after 8 seconds, so only a few tables are read at a time and a failed read is tried again. */
const AT_ONCE = 3; const TRIES = 4;
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const env = process.env;
  if (!env.CRON_SECRET || req.headers.authorization !== `Bearer ${env.CRON_SECRET}`) return res.status(401).json({ error: 'Not allowed' });
  const url = env.SUPABASE_URL ?? env.VITE_SUPABASE_URL; const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return res.status(500).json({ error: 'Backup settings missing' });
  // New-style secret keys (sb_secret_…) go in the apikey header only; old service_role keys are JWTs and go in both
  const h: Record<string, string> = key.startsWith('eyJ') ? { apikey: key, Authorization: `Bearer ${key}` } : { apikey: key };

  const data: Record<string, unknown[]> = {};
  const read = async (t: string) => {
    const rows: unknown[] = [];
    for (let from = 0; ; from += 1000) {
      const get = () => fetch(`${url}/rest/v1/${t}?select=*&order=${ORDER[t] ?? 'id'}`, { headers: { ...h, Range: `${from}-${from + 999}` } });
      let r = await get();
      for (let n = 1; r.status >= 500 && n < TRIES; n++) { await wait(1000 * n); r = await get(); }
      if (r.status === 404 && OPTIONAL.has(t)) return;
      if (!r.ok) throw new Error(`Reading ${t}: ${r.status}`);
      const page = (await r.json()) as unknown[];
      rows.push(...page); if (page.length < 1000) break;
    }
    data[t] = rows;
  };
  const left = [...TABLES];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => { for (let t = left.shift(); t; t = left.shift()) await read(t); })).catch((e) => { console.error('Backup failed:', (e as Error).message); res.status(502).json({ error: (e as Error).message }); });
  if (res.headersSent) return;
  if (!data.releases?.length) return res.status(500).json({ error: 'Read 0 releases: the key is not a server key' });

  const body = new Blob([JSON.stringify({ app: 'archive', version: 2, exported: new Date().toISOString(), tables: data })]).stream().pipeThrough(new CompressionStream('gzip'));
  const gz = new Uint8Array(await new Response(body).arrayBuffer());
  const name = `archive-${new Date().toISOString().slice(0, 10)}.json.gz`;
  const put = await fetch(`${url}/storage/v1/object/backups/${name}`, { method: 'POST', body: gz, headers: { ...h, 'Content-Type': 'application/gzip', 'x-upsert': 'true' } });
  if (!put.ok) return res.status(502).json({ error: `Saving: ${put.status} ${await put.text()}` });

  // Keep only the newest 30
  const list = await fetch(`${url}/storage/v1/object/list/backups`, { method: 'POST', headers: { ...h, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix: '', limit: 1000, sortBy: { column: 'name', order: 'asc' } }) });
  const names = ((await list.json()) as { name: string }[]).map((o) => o.name).filter((n) => n.startsWith('archive-')).sort();
  const old = names.slice(0, Math.max(0, names.length - KEEP));
  if (old.length) await fetch(`${url}/storage/v1/object/backups`, { method: 'DELETE', headers: { ...h, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: old }) });

  const done = { saved: name, bytes: gz.length, rows: Object.fromEntries(Object.entries(data).map(([t, r]) => [t, r.length])), kept: Math.min(names.length, KEEP) };
  const { BACKUP_BUCKET: bucket, BACKUP_IDENTITY: identity } = env;
  if (!bucket || !identity) return res.status(200).json({ ...done, offsite: 'not set up' });
  try {
    const oidc = req.headers['x-vercel-oidc-token'];
    res.status(200).json({ ...done, offsite: await copyOffsite({ url, h, gz, bucket, identity, oidc: Array.isArray(oidc) ? oidc[0] : oidc }) });
  } catch (e) {
    console.error('Second backup copy failed:', (e as Error).message);
    res.status(502).json({ ...done, offsite: (e as Error).message });
  }
}
