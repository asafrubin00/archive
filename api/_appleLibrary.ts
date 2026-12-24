import { createHash } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { appleName, plainLetters, type AppleAlbumName } from '../src/lib/match.js';
import { norm } from '../src/lib/util.js';
import { namedLike, type AppleAlbumIn, type ApplePlaylistIn, type Rel } from './_apple.js';
import { listSupabase } from './_offsite.js';
import { whoIs } from './quick.js';

/*
 * A copy of your Apple Music library (songs, lengths, dates and small covers) for "Get from Apple Music" on a release.
 * It sits in a private Storage bucket called "apple" that only this server can open. Not in the nightly backup: the Mac refills it.
 */
type Env = Record<string, string | undefined>;
type Kept = AppleAlbumIn & { /** the release it was matched to */ r?: string; /** or, for a single, the album here that has the song */ o?: string };
interface KeptSong { k: string; d: number; n: number; t: string; a: string }
type KeptList = { n: string; s: KeptSong[] };
/** One line per album, for "Import from Apple Music": key, title, artist, date (e: exact, your own), marked a single, songs, plays, incomplete, its release here, the album here a single is on. */
export interface LibraryItem { k: string; t: string; a: string; d?: string; e?: 1; l?: 1; n: number; p: number; x?: 1; r?: string; o?: string }
export interface LibrarySong { k: string; t: string; a: string; al: string; d: number; n: number }
/** What the app gets to see of an album. */
export interface LibraryAlbum { key: string; title: string; artist: string; date: string | null; /** the date is your own, from "sort as" */ exact?: boolean; year: number | null; partial: boolean; cover: boolean; tracks: { disc: number; number: number; title: string; artist: string | null; ms: number | null }[] }

const BUCKET = 'apple', MOST_COVERS = 7000; // about 400 MB of the free 1 GB
const KEY = /^[0-9a-f]{32}$/;
export const albumKey = (x: AppleAlbumName) => createHash('sha256').update(appleName(x)).digest('hex').slice(0, 32);

const songOf = (al: AppleAlbumIn, s: AppleAlbumIn['s'][number]): KeptSong => ({ k: albumKey(al), d: s[4] || 1, n: s[5] || 0, t: s[0].trim(), a: (s[7] || al.a).trim() });
const wordsOf = (q: string | null) => norm(plainLetters(q ?? '')).split(' ').filter(Boolean);
const MOST_ALBUMS = 40;

export function vault(env: Env, owner: string) {
  const url = env.SUPABASE_URL ?? env.VITE_SUPABASE_URL, key = env.SUPABASE_SERVICE_ROLE_KEY; if (!url || !key || !/^[\w-]+$/.test(owner)) return null;
  const h: Record<string, string> = key.startsWith('eyJ') ? { apikey: key, Authorization: `Bearer ${key}` } : { apikey: key };
  const at = (path: string) => `${url}/storage/v1/object/${BUCKET}/${owner}/${path}`;
  const put = async (path: string, body: Uint8Array, type: string) => {
    const r = await fetch(at(path), { method: 'POST', headers: { ...h, 'Content-Type': type, 'x-upsert': 'true' }, body: body as unknown as string });
    if (!r.ok) throw new Error(`Saving ${path}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  };
  const get = async (path: string) => { const r = await fetch(at(path), { headers: h }); if (r.status === 400 || r.status === 404) return null; if (!r.ok) throw new Error(`Reading ${path}: ${r.status}`); return Buffer.from(await r.arrayBuffer()); };
  const have = async () => new Set((await listSupabase(url, h, BUCKET, `${owner}/covers`)).map((p) => p.split('/').pop()!.replace('.jpg', '')));
  return {
    /** Keeps the library, and says which covers aren't here yet: [place in the list, key]. */
    async saveLibrary(albums: AppleAlbumIn[], homes: (string | null)[], within: (string | null)[] = [], playlists: ApplePlaylistIn[] | null = null): Promise<[number, string][]> {
      const kept: Kept[] = albums.map((a, i) => (homes[i] ? { ...a, r: homes[i]! } : within[i] ? { ...a, o: within[i]! } : a));
      await put('library.json.gz', gzipSync(JSON.stringify(kept)), 'application/gzip');
      if (playlists) {
        const lists: KeptList[] = playlists.map((p) => ({ n: p.n, s: p.s.map(([a, i]) => songOf(albums[a], albums[a].s[i])) }));
        await put('playlists.json.gz', gzipSync(JSON.stringify(lists)), 'application/gzip');
      }
      const got = await have(); const want: [number, string][] = [];
      albums.forEach((a, i) => { const k = albumKey(a); if (!got.has(k) && got.size < MOST_COVERS) { got.add(k); want.push([i, k]); } });
      return want;
    },
    async saveCovers(x: unknown): Promise<number> {
      const ok = (Array.isArray(x) ? x : []).slice(0, 50).flatMap((c: unknown) => {
        const [k, b64] = Array.isArray(c) ? c : []; if (typeof k !== 'string' || !KEY.test(k) || typeof b64 !== 'string') return [];
        const img = Buffer.from(b64, 'base64'); return img.length < 1e6 && img[0] === 0xff && img[1] === 0xd8 ? [[k, img] as const] : [];
      });
      await Promise.all(ok.map(([k, img]) => put(`covers/${k}.jpg`, img, 'image/jpeg')));
      return ok.length;
    },
    async library(): Promise<Kept[] | null> { const b = await get('library.json.gz'); return b && JSON.parse(gunzipSync(b).toString('utf8')) as Kept[]; },
    async playlists(): Promise<KeptList[]> { const b = await get('playlists.json.gz'); return b ? JSON.parse(gunzipSync(b).toString('utf8')) as KeptList[] : []; },
    cover: (k: string) => get(`covers/${k}.jpg`),
    hasCover: async (k: string) => (await fetch(at(`covers/${k}.jpg`), { method: 'HEAD', headers: h })).ok,
  };
}

export function describe(al: AppleAlbumIn, cover: boolean): LibraryAlbum {
  const seen = new Set<string>();
  const songs = [...al.s].sort((x, y) => (x[4] || 1) - (y[4] || 1) || (x[5] || 999) - (y[5] || 999))
    .filter((s) => { const k = `${s[4] || 1}|${s[5] || ''}|${norm(s[0])}`; return !seen.has(k) && !!seen.add(k); });
  // Files of your own often have no track numbers: then it's simply their place in the list
  const numbered = songs.every((s) => s[5]);
  const day = al.d && al.d.length > 4 && (al.e || !al.d.endsWith('-01-01')) ? al.d : null; // from Apple, 1 January means "some time that year"
  return { key: albumKey(al), title: al.t.trim(), artist: al.a.trim(), date: day, exact: !!al.e, year: al.d ? Number(al.d.slice(0, 4)) : null, partial: !!al.x, cover,
    tracks: songs.map((s, i) => ({ disc: s[4] || 1, number: numbered ? s[5]! : i + 1, title: s[0].trim(), artist: s[7]?.trim() || null, ms: s[6] || null })) };
}

export async function readLibrary(query: URLSearchParams, auth: string | undefined, env: Env): Promise<{ status: number; json: unknown }> {
  try {
    // The Mac's code can send, not read
    const who = /^Bearer\s+arc_/i.test(auth ?? '') ? null : await whoIs(auth, env); if (!who) return { status: 401, json: { error: 'Sign in first' } };
    const box = vault(env, who.owner); if (!box) return { status: 501, json: { error: 'The server key isn’t set' } };
    const cover = query.get('cover');
    if (cover) { const img = KEY.test(cover) ? await box.cover(cover) : null; return img ? { status: 200, json: { image: `data:image/jpeg;base64,${img.toString('base64')}` } } : { status: 404, json: { error: 'No cover kept for that album' } }; }
    const playlist = query.get('playlist');
    if (playlist) { const p = (await box.playlists())[Number(playlist)]; return p ? { status: 200, json: p } : { status: 404, json: { error: 'That playlist isn’t here any more. Close this and open it again.' } }; }
    if (query.get('list')) {
      const [kept, lists] = await Promise.all([box.library(), box.playlists()]);
      const albums = (kept ?? []).map((a): LibraryItem => ({ k: albumKey(a), t: a.t.trim(), a: a.a.trim(), n: a.s.length, p: a.s.reduce((x, s) => x + s[1], 0), ...(a.d && { d: a.d }), ...(a.e && { e: a.e }), ...(a.l && { l: a.l }), ...(a.x && { x: a.x }), ...(a.r && { r: a.r }), ...(a.o && { o: a.o }) }));
      return { status: 200, json: { albums, playlists: lists.map((p) => ({ n: p.n, c: p.s.length })) } };
    }
    const all = await box.library(); if (!all) return { status: 200, json: { albums: [], songs: [] } };
    const keys = query.get('keys');
    if (keys) { const ks = new Set(keys.split(',').slice(0, MOST_ALBUMS)); return { status: 200, json: { albums: all.filter((a) => ks.has(albumKey(a))).map((a) => describe(a, true)) } }; }
    if (query.get('songs')) {
      const ws = wordsOf(query.get('songs')); const songs: [number, LibrarySong][] = [];
      if (ws.length) for (const al of all) for (const s of al.s) { const name = norm(plainLetters(`${s[0]} ${s[7] || al.a}`)); if (ws.every((w) => name.includes(w))) songs.push([s[1], { ...songOf(al, s), al: al.t.trim() }]); }
      return { status: 200, json: { songs: songs.sort((x, y) => y[0] - x[0]).slice(0, 40).map(([, s]) => s) } };
    }
    const words = wordsOf(query.get('q')); let found: Kept[] = [];
    if (words.length) found = all.filter((a) => { const name = norm(plainLetters(`${a.t} ${a.a}`)); return words.every((w) => name.includes(w)); });
    else if (query.get('release')) {
      const r = await fetch(`${who.url}/rest/v1/releases?${new URLSearchParams({ select: 'id,title,type,artist_credit,linked:ext->apple_albums', owner: `eq.${who.owner}`, id: `eq.${query.get('release')}` })}`, { headers: who.headers });
      if (!r.ok) throw new Error(`Reading the release: ${r.status}`);
      const [rel] = (await r.json()) as Rel[]; if (!rel) return { status: 404, json: { error: 'That release isn’t in your library' } };
      const linked = new Set((Array.isArray(rel.linked) ? rel.linked : []).map(appleName));
      found = all.filter((a) => a.r === rel.id || linked.has(appleName(a))); if (!found.length) found = all.filter(namedLike(rel));
    }
    found = found.sort((x, y) => y.s.length - x.s.length).slice(0, 12);
    return { status: 200, json: { albums: await Promise.all(found.map(async (a) => describe(a, await box.hasCover(albumKey(a))))) } };
  } catch (e) {
    console.error('Reading the Apple Music copy failed:', (e as Error).message);
    return { status: 502, json: { error: 'Couldn’t reach your Apple Music details. Try again.' } };
  }
}
