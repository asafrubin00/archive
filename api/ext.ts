import type { VercelRequest, VercelResponse } from '@vercel/node';

// Server-side proxy for the music APIs. Keeps API keys off the browser and gets around CORS.
// Runs as a Vercel function in production; vite.config.ts reuses proxy() in local dev.

const UA = 'SavStanfield/0.1 ( https://github.com/asafrubin00/savstanfield )';

export type Env = Record<string, string | undefined>;

const SOURCES: Record<string, (path: string, qs: URLSearchParams, env: Env) => { url: string; headers?: Record<string, string> } | string> = {
  itunes: (p, qs) => {
    if (!/^(search|lookup)$/.test(p)) return 'bad path';
    if (!qs.has('country')) qs.set('country', 'GB');
    return { url: `https://itunes.apple.com/${p}?${qs}` };
  },
  mb: (p, qs) => { qs.set('fmt', 'json'); return { url: `https://musicbrainz.org/ws/2/${p}?${qs}`, headers: { 'User-Agent': UA } }; },
  deezer: (p, qs) => ({ url: `https://api.deezer.com/${p}?${qs}`, headers: { 'User-Agent': UA } }),
  genius: (p, qs, env) => env.GENIUS_TOKEN
    ? { url: `https://api.genius.com/${p}?${qs}`, headers: { Authorization: `Bearer ${env.GENIUS_TOKEN}` } }
    : 'Genius token not set (GENIUS_TOKEN)',
  youtube: (p, qs, env) => {
    if (!env.YOUTUBE_KEY) return 'YouTube key not set (YOUTUBE_KEY)';
    qs.set('key', env.YOUTUBE_KEY);
    return { url: `https://www.googleapis.com/youtube/v3/${p}?${qs}` };
  },
  wiki: (p, qs) => ({ url: `https://en.wikipedia.org/${p}?${qs}`, headers: { 'User-Agent': UA } }),
  wikidata: (p, qs) => ({ url: `https://www.wikidata.org/${p}?${qs}`, headers: { 'User-Agent': UA } }),
  scoembed: (_p, qs) => { qs.set('format', 'json'); return { url: `https://soundcloud.com/oembed?${qs}` }; },
  soundcloud: () => 'handled separately',
  // Films and TV. Only looking things up; accepts either kind of key TMDB gives you (the long token or the short API key)
  tmdb: (p, qs, env) => {
    if (!/^3\/(search\/(movie|tv|person|multi)|(movie|tv|person|collection)\/\d+(\/[a-z0-9_/]+)?)$/.test(p)) return 'bad path';
    const key = env.TMDB_TOKEN?.trim(); if (!key) return 'TMDB key not set (TMDB_TOKEN)';
    if (key.startsWith('eyJ')) return { url: `https://api.themoviedb.org/${p}?${qs}`, headers: { Authorization: `Bearer ${key}` } };
    qs.set('api_key', key); return { url: `https://api.themoviedb.org/${p}?${qs}` };
  },
  openlibrary: (p, qs) => (/^(search\.json|works\/OL\d+W\.json)$/.test(p) ? { url: `https://openlibrary.org/${p}?${qs}`, headers: { 'User-Agent': UA } } : 'bad path'),
  steam: (p, qs) => (/^api\/(storesearch|appdetails)$/.test(p) ? { url: `https://store.steampowered.com/${p}?${qs}` } : 'bad path'),
  igdb: () => 'handled separately',
  spotifyart: () => 'handled separately',
  appleart: () => 'handled separately',
  caa: (p) => ({ url: `https://coverartarchive.org/${p}`, headers: { 'User-Agent': UA } }),
};

// SoundCloud: app credentials → short-lived token, cached per server instance.
let scToken: { token: string; exp: number } | null = null;
async function soundcloudToken(env: Env): Promise<string | null> {
  if (!env.SOUNDCLOUD_CLIENT_ID || !env.SOUNDCLOUD_CLIENT_SECRET) return null;
  if (scToken && scToken.exp > Date.now()) return scToken.token;
  const r = await fetch('https://secure.soundcloud.com/oauth/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json; charset=utf-8', Authorization: `Basic ${btoa(`${env.SOUNDCLOUD_CLIENT_ID}:${env.SOUNDCLOUD_CLIENT_SECRET}`)}` },
    body: 'grant_type=client_credentials',
  });
  if (!r.ok) throw new Error(`SoundCloud sign-in failed (${r.status})`);
  const j = await r.json() as { access_token: string; expires_in?: number };
  scToken = { token: j.access_token, exp: Date.now() + Math.max(60, (j.expires_in ?? 3600) - 120) * 1000 };
  return scToken.token;
}

// IGDB (games) signs in through Twitch: app credentials → token that lasts weeks, cached per server instance.
let igdbToken: { token: string; exp: number } | null = null;
async function igdb(path: string, qs: URLSearchParams, env: Env): Promise<{ status: number; body: string }> {
  const id = env.TWITCH_CLIENT_ID?.trim(), secret = env.TWITCH_CLIENT_SECRET?.trim();
  if (!id || !secret) return { status: 501, body: JSON.stringify({ error: 'IGDB not set up (TWITCH_CLIENT_ID / TWITCH_CLIENT_SECRET)' }) };
  // The query is built here, never taken from the browser: a search, or a list of ids
  const fields = 'fields name,slug,first_release_date,summary,cover.image_id,genres.name,platforms.abbreviation,franchises.name,collections.name,involved_companies.developer,involved_companies.company.name,websites.url;';
  let body: string;
  if (path === 'search') body = `search "${(qs.get('q') ?? '').replace(/["\\;\n]/g, ' ').slice(0, 100)}"; ${fields} limit 12;`;
  else if (path === 'games') {
    const ids = (qs.get('ids') ?? '').split(',').filter((x) => /^\d+$/.test(x)).slice(0, 100);
    if (!ids.length) return { status: 400, body: JSON.stringify({ error: 'No ids' }) };
    body = `${fields} where id = (${ids.join(',')}); limit 100;`;
  } else return { status: 400, body: JSON.stringify({ error: 'Bad path' }) };
  if (!igdbToken || igdbToken.exp < Date.now()) {
    const r = await fetch('https://id.twitch.tv/oauth2/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: id, client_secret: secret, grant_type: 'client_credentials' }) });
    if (!r.ok) throw new Error(`Twitch sign-in failed (${r.status})`);
    const j = await r.json() as { access_token: string; expires_in: number };
    igdbToken = { token: j.access_token, exp: Date.now() + Math.max(60, j.expires_in - 3600) * 1000 };
  }
  const r = await fetch('https://api.igdb.com/v4/games', { method: 'POST', headers: { 'Client-ID': id, Authorization: `Bearer ${igdbToken.token}`, Accept: 'application/json' }, body });
  if (r.status === 401) igdbToken = null;
  return { status: r.status, body: await r.text() };
}

/** An artist's picture from their public Spotify or Apple Music page: no key needed. Only ever asks for an artist page on those two sites. */
export async function artistPicture(src: string, qs: URLSearchParams): Promise<{ status: number; body: string }> {
  const out = (image: string | null) => ({ status: 200, body: JSON.stringify({ image }) });
  if (src === 'spotifyart') {
    const id = (qs.get('url') ?? '').match(/^https:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?artist\/([A-Za-z0-9]{10,40})(?:[/?#]|$)/)?.[1];
    if (!id) return { status: 400, body: JSON.stringify({ error: 'Not a Spotify artist page' }) };
    const r = await fetch(`https://open.spotify.com/oembed?url=${encodeURIComponent(`https://open.spotify.com/artist/${id}`)}`, { headers: { Accept: 'application/json', 'User-Agent': UA } });
    if (!r.ok) return { status: r.status, body: JSON.stringify({ error: `Spotify returned ${r.status}` }) };
    return out((await r.json() as { thumbnail_url?: string }).thumbnail_url ?? null);
  }
  const id = qs.get('id') ?? '';
  if (!/^\d{1,15}$/.test(id)) return { status: 400, body: JSON.stringify({ error: 'Bad Apple Music id' }) };
  const r = await fetch(`https://music.apple.com/gb/artist/${id}`, { headers: { Accept: 'text/html', 'User-Agent': UA } });
  if (!r.ok) return { status: r.status, body: JSON.stringify({ error: `Apple Music returned ${r.status}` }) };
  return out(applePicture(await r.text()));
}
/** The picture an Apple Music page offers for sharing, as a square. Artists with no picture of their own get Apple's logo there: that's skipped. */
export function applePicture(html: string): string | null {
  const u = html.match(/<meta[^>]+property="og:image"[^>]*>/)?.[0].match(/content="([^"]+)"/)?.[1]?.replace(/&amp;/g, '&');
  return u && /^https:\/\/[a-z0-9-]+\.mzstatic\.com\/image\/thumb\//.test(u) ? u.replace(/\/[^/]+$/, '/1000x1000cc.jpg') : null;
}

const verified = new Map<string, number>();

async function authorised(authHeader: string | undefined, env: Env): Promise<boolean> {
  const base = env.SUPABASE_URL ?? env.VITE_SUPABASE_URL;
  const anon = env.SUPABASE_ANON_KEY ?? env.VITE_SUPABASE_ANON_KEY;
  if (!base || !anon) return true; // local mode: no accounts, nothing to check
  const token = authHeader?.replace(/^Bearer\s+/i, '');
  if (!token) return false;
  const exp = verified.get(token);
  if (exp && exp > Date.now()) return true;
  const r = await fetch(`${base}/auth/v1/user`, { headers: { apikey: anon, Authorization: `Bearer ${token}` } });
  if (!r.ok) return false;
  verified.set(token, Date.now() + 10 * 60_000);
  return true;
}

export async function proxy(rawQuery: string, authHeader: string | undefined, env: Env): Promise<{ status: number; body: string; type: string }> {
  const qs = new URLSearchParams(rawQuery);
  const src = qs.get('src') ?? ''; const path = (qs.get('path') ?? '').replace(/^\/+/, '');
  qs.delete('src'); qs.delete('path');
  // Which optional keys are set (never the keys themselves), so the app can say what's missing
  if (src === 'media') {
    if (!(await authorised(authHeader, env))) return { status: 401, body: JSON.stringify({ error: 'Sign in first' }), type: 'application/json' };
    return { status: 200, body: JSON.stringify({ tmdb: !!env.TMDB_TOKEN, igdb: !!(env.TWITCH_CLIENT_ID && env.TWITCH_CLIENT_SECRET) }), type: 'application/json' };
  }
  if (!SOURCES[src]) return { status: 400, body: JSON.stringify({ error: `Unknown source "${src}"` }), type: 'application/json' };
  if (path.includes('..')) return { status: 400, body: JSON.stringify({ error: 'Bad path' }), type: 'application/json' };
  if (!(await authorised(authHeader, env))) return { status: 401, body: JSON.stringify({ error: 'Sign in first' }), type: 'application/json' };
  if (src === 'soundcloud') {
    try {
      const token = await soundcloudToken(env);
      if (!token) return { status: 501, body: JSON.stringify({ error: 'SoundCloud not set up (SOUNDCLOUD_CLIENT_ID / SOUNDCLOUD_CLIENT_SECRET)' }), type: 'application/json' };
      const r = await fetch(`https://api.soundcloud.com/${path}?${qs}`, { headers: { Accept: 'application/json; charset=utf-8', Authorization: `OAuth ${token}` } });
      if (r.status === 401) scToken = null;
      return { status: r.status, body: await r.text(), type: 'application/json' };
    } catch (e) { return { status: 502, body: JSON.stringify({ error: (e as Error).message }), type: 'application/json' }; }
  }
  return callSource(src, path, qs, env);
}

/** Calls one source with our keys. Only after the caller has been checked: used by proxy() above and by quick add. */
export async function callSource(src: string, path: string, qs: URLSearchParams, env: Env): Promise<{ status: number; body: string; type: string }> {
  if (src === 'igdb') {
    try { return { ...(await igdb(path, qs, env)), type: 'application/json' }; }
    catch (e) { return { status: 502, body: JSON.stringify({ error: (e as Error).message }), type: 'application/json' }; }
  }
  if (src === 'spotifyart' || src === 'appleart') {
    try { return { ...(await artistPicture(src, qs)), type: 'application/json' }; }
    catch (e) { return { status: 502, body: JSON.stringify({ error: (e as Error).message }), type: 'application/json' }; }
  }
  const target = SOURCES[src]?.(path, qs, env) ?? `Unknown source "${src}"`;
  if (typeof target === 'string') return { status: 501, body: JSON.stringify({ error: target }), type: 'application/json' };
  try {
    const r = await fetch(target.url, { headers: { Accept: 'application/json', ...target.headers } });
    return { status: r.status, body: await r.text(), type: r.headers.get('content-type') ?? 'application/json' };
  } catch (e) {
    return { status: 502, body: JSON.stringify({ error: `Couldn't reach ${src}: ${(e as Error).message}` }), type: 'application/json' };
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const q = req.url?.split('?')[1] ?? '';
  const out = await proxy(q, req.headers.authorization, process.env);
  res.setHeader('Content-Type', out.type);
  if (out.status === 200) res.setHeader('Cache-Control', 'private, max-age=3600');
  res.status(out.status).send(out.body);
}
