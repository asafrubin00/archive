import { gunzipSync } from 'node:zlib';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { matchLibrary, readAlbums, readPlaylists, type Rel, type Trk } from './_apple.js';
import type { Env } from './ext.js';
import { whoIs } from './quick.js';
import { readLibrary, vault } from './_appleLibrary.js';

/*
 * POST /api/apple {gz}   the Mac's Music library (albums → songs, plays, favourites), gzipped and base64'd
 *      a list of albums, or {albums, playlists}
 *      add ?try=1        works everything out and says how it went, but saves nothing
 * Replaces the apple_music table, and keeps a private copy of the library for "Get from Apple Music" (_appleLibrary.ts).
 * Who's asking is your sign-in, or a code made for this job.
 * POST /api/apple {covers}   covers the last update said were missing
 * GET  /api/apple?release= | ?q= | ?keys= | ?cover=   albums' details, or a cover, for you when signed in (a code can't read)
 *                 ?list=1 every album in short, and your playlists' names | ?songs= | ?playlist=
 */
type Json = { status: number; json: unknown };
const MAX = 60e6;

export async function apple(method: string, query: URLSearchParams, body: unknown, auth: string | undefined, env: Env): Promise<Json> {
  if (method === 'GET') return readLibrary(query, auth, env);
  if (method !== 'POST') return { status: 405, json: { error: 'Not allowed' } };
  try {
    const who = await whoIs(auth, env, 'apple'); if (!who) return { status: 401, json: { error: 'Not allowed: this code is wrong or has been switched off' } };
    const box = vault(env, who.owner); const covers = (body as { covers?: unknown } | null)?.covers;
    if (covers) return box ? { status: 200, json: { saved: await box.saveCovers(covers) } } : { status: 501, json: { error: 'Covers need the server key' } };
    let albums, playlists = null;
    try {
      const sent = JSON.parse(gunzipSync(Buffer.from(String((body as { gz?: unknown } | null)?.gz ?? ''), 'base64'), { maxOutputLength: MAX }).toString('utf8')) as unknown;
      const both = !!sent && !Array.isArray(sent) && typeof sent === 'object' ? sent as { albums?: unknown; playlists?: unknown } : null;
      albums = readAlbums(both ? both.albums : sent); if (both?.playlists) playlists = readPlaylists(both.playlists, albums);
    } catch (e) { return { status: 400, json: { error: `Couldn't read that library: ${(e as Error).message}` } }; }

    const owner = `eq.${who.owner}`;
    const call = async (table: string, params: Record<string, string>, init: RequestInit = {}) => {
      const r = await fetch(`${who.url}/rest/v1/${table}?${new URLSearchParams(params)}`, { ...init, headers: { ...who.headers, 'Content-Type': 'application/json', ...(init.headers as Record<string, string>) } });
      if (!r.ok) throw new Error(`${table}: ${r.status} ${(await r.text()).slice(0, 200)}`);
      return r;
    };
    const page = async <T,>(table: string, select: string, from: number) => (await call(table, { select, owner, order: 'id', limit: '1000', offset: String(from) })).json() as Promise<T[]>;
    /** Eight pages at a time until one comes back short. */
    const all = async <T,>(table: string, select: string) => {
      const rows: T[] = [];
      for (let from = 0; ; from += 8000) {
        const got = await Promise.all(Array.from({ length: 8 }, (_, i) => page<T>(table, select, from + i * 1000)));
        rows.push(...got.flat()); if (got.some((g) => g.length < 1000)) return rows;
      }
    };
    const before = await all<{ id: string; songs: number }>('apple_music', 'id,songs');
    const songs = albums.reduce((n, a) => n + a.s.length, 0), had = before.reduce((n, r) => n + r.songs, 0);
    // The Music app can hand over next to nothing while it's still opening or signed out: keep what's here
    if (!songs || songs < had / 2) return { status: 409, json: { error: `Only ${songs} songs came through (there were ${had}), so nothing was changed` } };

    const [releases, tracks, artists] = await Promise.all([all<Rel>('releases', 'id,title,type,artist_credit,linked:ext->apple_albums'), all<Trk>('tracks', 'id,release_id,title'), all<{ name: string; aliases: string[] }>('artists', 'name,aliases')]);
    const guessed: string[] = [], homes: (string | null)[] = [], within: (string | null)[] = []; const rows = matchLibrary(albums, releases, tracks, artists, guessed, homes, within);
    const inArchive = rows.filter((r) => r.release_id), sum = (xs: typeof rows) => xs.reduce((n, r) => n + r.plays, 0);
    const missing = rows.filter((r) => !r.release_id).sort((a, b) => b.plays - a.plays);
    const result = { songs, plays: sum(rows), matched: inArchive.length, matchedPlays: sum(inArchive), missing: missing.length };
    if (query.get('try')) return { status: 200, json: { ...result, saved: false, guessed, top: missing.slice(0, 40).map((r) => `${r.artist}: ${r.title} (${r.plays})`) } };

    const synced_at = new Date().toISOString();
    for (let i = 0; i < rows.length; i += 500) await call('apple_music', { on_conflict: 'owner,id' }, { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify(rows.slice(i, i + 500).map((r) => ({ ...r, owner: who.owner, synced_at }))) });
    // Albums that have left the library
    await call('apple_music', { owner, synced_at: `lt.${synced_at}` }, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
    // The play counts are in by now: trouble with the copy shouldn't look like trouble with them
    const want = box ? await box.saveLibrary(albums, homes, within, playlists).catch((e: Error) => { console.error('Keeping the library failed:', e.message); return null; }) : null;
    return { status: 200, json: { ...result, saved: true, details: !!want, want: want ?? [] } };
  } catch (e) {
    console.error('Apple Music update failed:', (e as Error).message);
    return { status: 502, json: { error: 'Something went wrong, so your play counts may not be up to date. It tries again next time.' } };
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const out = await apple(req.method ?? 'GET', new URLSearchParams(req.url?.split('?')[1] ?? ''), req.body, req.headers.authorization, process.env);
  res.setHeader('Cache-Control', 'no-store');
  res.status(out.status).json(out.json);
}
