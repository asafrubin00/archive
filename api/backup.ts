import type { VercelRequest, VercelResponse } from '@vercel/node';
import { AwsClient } from 'aws4fetch';

/*
 * Nightly backup (Vercel cron, see vercel.json): every table, music and books, saved as one gzipped JSON file to R2
 * under backups/. Keeps the last 30.
 * Env (Vercel → Settings → Environment Variables): SUPABASE_URL (or VITE_SUPABASE_URL), SUPABASE_SERVICE_ROLE_KEY,
 * R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET, CRON_SECRET.
 */
const TABLES = ['artists', 'releases', 'tracks', 'credits', 'annotations', 'critic_scores', 'lists', 'list_items', 'concerts', 'labels', 'release_labels', 'artist_labels',
  'bk_books', 'bk_authors', 'bk_book_authors', 'bk_series', 'bk_tags', 'bk_book_tags', 'bk_lists', 'bk_list_items', 'bk_reading_state', 'bk_annotations', 'bk_fields', 'bk_settings', 'bk_cache'];
const KEEP = 30;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const env = process.env;
  if (!env.CRON_SECRET || req.headers.authorization !== `Bearer ${env.CRON_SECRET}`) return res.status(401).json({ error: 'Not allowed' });
  const url = env.SUPABASE_URL ?? env.VITE_SUPABASE_URL; const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key || !env.R2_ACCOUNT_ID || !env.R2_ACCESS_KEY_ID || !env.R2_SECRET_ACCESS_KEY || !env.R2_BUCKET) return res.status(500).json({ error: 'Backup settings missing' });

  const data: Record<string, unknown[]> = {};
  for (const t of TABLES) {
    const rows: unknown[] = [];
    for (let from = 0; ; from += 1000) {
      const r = await fetch(`${url}/rest/v1/${t}?select=*&order=id`, { headers: { apikey: key, Authorization: `Bearer ${key}`, Range: `${from}-${from + 999}` } });
      if (!r.ok) { if (r.status === 404) break; return res.status(502).json({ error: `Reading ${t}: ${r.status}` }); }
      const page = (await r.json()) as unknown[];
      rows.push(...page); if (page.length < 1000) break;
    }
    data[t] = rows;
  }

  const body = new Blob([JSON.stringify({ app: 'archive', version: 2, exported: new Date().toISOString(), tables: data })]).stream().pipeThrough(new CompressionStream('gzip'));
  const gz = new Uint8Array(await new Response(body).arrayBuffer());
  const aws = new AwsClient({ accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY, service: 's3', region: 'auto' });
  const base = `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${env.R2_BUCKET}`;
  const name = `backups/archive-${new Date().toISOString().slice(0, 10)}.json.gz`;
  const put = await aws.fetch(`${base}/${name}`, { method: 'PUT', body: gz, headers: { 'Content-Type': 'application/gzip' } });
  if (!put.ok) return res.status(502).json({ error: `Saving: ${put.status}` });

  // Keep only the newest 30
  const list = await aws.fetch(`${base}?list-type=2&prefix=backups/archive-`);
  const keys = [...(await list.text()).matchAll(/<Key>([^<]+)<\/Key>/g)].map((m) => m[1]).sort();
  for (const k of keys.slice(0, Math.max(0, keys.length - KEEP))) await aws.fetch(`${base}/${k}`, { method: 'DELETE' });

  res.status(200).json({ saved: name, bytes: gz.length, rows: Object.fromEntries(Object.entries(data).map(([t, r]) => [t, r.length])), kept: Math.min(keys.length, KEEP) });
}
