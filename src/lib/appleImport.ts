import { get, set } from 'idb-keyval';
import type { LibraryAlbum, LibraryItem, LibrarySong } from '../../api/_appleLibrary';
import { linkedAlbums } from './apple';
import { adapter, supabase } from './db';
import { isStanfield, looksLikeEdition } from './editions';
import { storeImage } from './images';
import { autoSplit, parseArtistCredit } from './importSheet';
import { appleName, artistMatch, cleanTitle, creditNames, plainLetters, titleScore } from './match';
import type { Store } from './store';
import type { Artist, Credit, List, ListItem, Release, Track } from './types';
import { norm, now, uid } from './util';

/*
 * "Import from Apple Music": brings albums, details and playlists over from your own Music library, as last sent by the Mac
 * (api/_appleLibrary.ts). Only fills in what's missing, never adds something that's already here, and remembers what it did
 * so a whole import can be undone.
 */
export type { LibraryAlbum, LibraryItem, LibrarySong };
export async function askApple<T>(query: Record<string, string>): Promise<T> {
  const token = supabase ? (await supabase.auth.getSession()).data.session?.access_token : '';
  const r = await fetch(`/api/apple?${new URLSearchParams(query)}`, { headers: { Authorization: `Bearer ${token ?? ''}` } });
  const j = (await r.json().catch(() => ({}))) as T & { error?: string }; if (!r.ok) throw new Error(j.error ?? 'Couldn’t reach your Apple Music details'); return j;
}
export interface AppleLibrary { albums: LibraryItem[]; playlists: { n: string; c: number }[] }
let kept: { at: number; lib: Promise<AppleLibrary> } | null = null;
/** Every album in your Music library, in short. Asked for once, then again after ten minutes. */
export function appleLibrary(): Promise<AppleLibrary> {
  if (!kept || Date.now() - kept.at > 6e5) {
    const lib = askApple<AppleLibrary>({ list: '1' }).then((x) => {
      const seen = new Map<string, LibraryItem>(); // the same album under two capitalisations is one album
      for (const a of x.albums) { const had = seen.get(a.k); if (!had) seen.set(a.k, { ...a }); else { had.p += a.p; had.n = Math.max(had.n, a.n); had.r ??= a.r; } }
      return { ...x, albums: [...seen.values()] };
    });
    kept = { at: Date.now(), lib }; lib.catch(() => { kept = null; });
  }
  return kept.lib;
}
const covers = new Map<string, Promise<string | null>>();
export function appleCover(key: string): Promise<string | null> {
  let c = covers.get(key); if (!c) { c = askApple<{ image: string }>({ cover: key }).then((x) => x.image, () => { covers.delete(key); return null; }); covers.set(key, c); if (covers.size > 400) covers.delete(covers.keys().next().value!); }
  return c;
}
const plain = (t: string) => norm(plainLetters(cleanTitle(t)));

/** Which release here each album is, if any. What you've linked by hand wins, then the last update's match, then the name. */
export function homesOf(items: LibraryItem[], releases: Release[]): Map<string, Release> {
  const byId = new Map(releases.map((r) => [r.id, r])); const linked = new Map<string, Release>(); const named = new Map<string, Release[]>();
  for (const r of releases) {
    for (const x of linkedAlbums(r)) linked.set(appleName(x), r);
    if (isStanfield(r)) continue;
    const k = plain(r.title); const had = named.get(k); if (had) had.push(r); else named.set(k, [r]);
  }
  const out = new Map<string, Release>();
  for (const a of items) {
    const r = linked.get(appleName(a)) ?? (a.r ? byId.get(a.r) : undefined) ?? named.get(plain(a.t))?.find((x) => artistMatch(a.a, x.artist_credit ?? '') && titleScore(a.t, x.title) >= 0.85);
    if (r) out.set(a.k, r);
  }
  return out;
}

export const appleYear = (a: LibraryItem) => (a.d ? Number(a.d.slice(0, 4)) : null);
/** The day it came out, if known: your own date from "sort as", else Apple's. From Apple, 1 January means "some time that year". */
export const appleDay = (a: Pick<LibraryItem, 'd' | 'e'>) => (a.d?.length === 10 && (a.e || !a.d.endsWith('-01-01')) ? a.d : null);
/** A date here that only stands for its year. */
export const vague = (d?: string | null) => !d || d.endsWith('-01-01');
const single = (a: LibraryItem) => !!a.l || /\s-\ssingle$/i.test(a.t);
export const appleTitle = (t: string) => t.replace(/\s*-\s*(single|ep)$/i, '').replace(/\s*\[(ep|lp)\]\s*$/i, '').trim();
/** A first guess at what kind of release it is; you can change it before adding. */
export function guessType(a: LibraryItem): string {
  if (single(a)) return 'Single';
  if (/(\s-\sep|\[ep\]|\bep)\s*$/i.test(a.t)) return 'EP';
  if (/\bmix\s?tape\b/i.test(a.t)) return 'Mixtape';
  if (/soundtrack|motion picture|music from the/i.test(a.t)) return 'Soundtrack';
  if (/[([]live\b|\blive (at|from|in)\b/i.test(a.t)) return 'Live';
  if (/\bgreatest hits\b|\bbest of\b/i.test(a.t)) return 'Greatest Hits';
  if (/^various artists$/i.test(a.a)) return 'Compilation';
  if (/\b(deluxe|expanded)\b/i.test(a.t)) return 'Deluxe';
  return a.n === 1 && !a.x ? 'Single' : 'Album';
}
export const byArtist = (names: string[]) => { const mine = new Set(names.map((x) => norm(x).replace(/^the /, ''))); return (a: { a: string }) => creditNames(a.a).some((x) => mine.has(x)); };

export type Part = 'cover' | 'tracks' | 'date';
export interface Fill { item: LibraryItem; release: Release; parts: Part[]; /** the date here when this was worked out: only that one gets replaced */ was?: string | null; /** a full date here that isn't yours in Apple Music: always up to you */ differs?: true; /** why it isn't ticked for you */ unsure?: string }
/** What's missing here that your Music library has, then dates that disagree with yours. `bare` is the releases with no songs listed. */
export function findGaps(items: LibraryItem[], homes: Map<string, Release>, bare: Set<string>): Fill[] {
  const by = new Map<string, LibraryItem[]>();
  for (const a of items) { const r = homes.get(a.k); if (r) { const had = by.get(r.id); if (had) had.push(a); else by.set(r.id, [a]); } }
  const out: Fill[] = [];
  for (const xs of by.values()) {
    const r = homes.get(xs[0].k)!; const tracks = bare.has(r.id); if (isStanfield(r)) continue;
    const hand = new Set(linkedAlbums(r).map(appleName)); const same = (a: LibraryItem) => norm(plainLetters(appleTitle(a.t))) === norm(plainLetters(r.title)); // "Rich Slave" is "RICH $LAVE"
    const kind = (a: LibraryItem) => single(a) === (r.type === 'Single') || (r.type === 'Single' && a.n < 4) || !/^(Single|Album|EP|Mixtape|Deluxe|Compilation|Soundtrack|Live)$/.test(r.type); // not an album's date from its single
    const rank = (a: LibraryItem) => (hand.has(appleName(a)) ? 16 : 0) + (kind(a) ? 8 : 0) + (same(a) ? 4 : 0) + (a.x ? 0 : 2);
    const item = [...xs].sort((x, y) => rank(y) - rank(x) || y.n - x.n)[0]; const d = appleDay(item); const had = r.date ?? null;
    const wrongYear = !!d && !!(had ?? r.year) && Number(d.slice(0, 4)) !== Number(had?.slice(0, 4) ?? r.year);
    const date = item.e ? vague(had) && had !== d : !had && (r.year ? !!d && !wrongYear : !!item.d);
    const parts: Part[] = [...(r.artwork_url ? [] : ['cover' as const]), ...(tracks ? ['tracks' as const] : []), ...(date ? ['date' as const] : [])];
    const other = !hand.has(appleName(item)) && !same(item) && (titleScore(plainLetters(item.t), plainLetters(r.title)) < 0.85 || looksLikeEdition({ ...r, title: item.t, type: '' }) !== looksLikeEdition(r));
    const by = other ? `In your Apple Music it’s “${item.t}”` : !hand.has(appleName(item)) && !kind(item) ? `In your Apple Music it’s ${single(item) ? 'a single' : 'an album'}` : undefined;
    const unsure = by ?? (tracks && item.x ? 'Only some of its songs are in your Apple Music' : date && wrongYear ? `Archive says ${had?.slice(0, 4) ?? r.year}` : undefined);
    if (parts.length) out.push({ item, release: r, parts, was: had, unsure });
    if (item.e && !vague(had) && had !== d) out.push({ item, release: r, parts: ['date'], was: had, differs: true, unsure: by });
  }
  return out.sort((x, y) => y.item.p - x.item.p);
}
/** Releases that might have no songs listed: only those without a song count need checking. */
export async function withoutTracks(releases: Release[]): Promise<Set<string>> {
  const ask = releases.filter((r) => !r.ext.track_count).map((r) => r.id); if (!ask.length) return new Set();
  const have = new Set((await adapter.tracksForReleases(ask)).map((t) => t.release_id)); return new Set(ask.filter((id) => !have.has(id)));
}

/* ——— Doing it ——— */
type Kept = Pick<Release, 'artwork_url' | 'date' | 'year'> & { ext: Record<string, unknown> };
const EXT = ['track_count', 'tracks_at', 'tracks_src', 'art_manual'] as const;
export interface ImportRecord { id: string; at: string; what: string; releases: string[]; artists: string[]; tracks: string[]; filled: { id: string; before: Kept; after: Kept }[]; items: string[]; lists: string[] }
export interface Progress { done: number; of: number }
export interface Ran { rec: ImportRecord; noCover: number; stopped: boolean; error?: string }
export interface Job { live: () => Store; onProgress?: (p: Progress) => void; stop?: () => boolean }

const KEY = 'apple_imports', KEEP = 10;
export const pastImports = async () => (await get<ImportRecord[]>(KEY)) ?? [];
const remember = async (r: ImportRecord) => set(KEY, [r, ...(await pastImports()).filter((x) => x.id !== r.id)].slice(0, KEEP));
const forget = async (id: string) => set(KEY, (await pastImports()).filter((x) => x.id !== id));
export const newRecord = (): ImportRecord => ({ id: uid(), at: now(), what: '', releases: [], artists: [], tracks: [], filled: [], items: [], lists: [] });

const some = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
export function summary(r: ImportRecord): string {
  const cover = r.filled.filter((f) => f.after.artwork_url !== f.before.artwork_url).length; const lists = r.filled.filter((f) => f.after.ext.track_count !== f.before.ext.track_count).length; const dates = r.filled.filter((f) => f.after.date !== f.before.date || f.after.year !== f.before.year).length;
  return [r.releases.length && `${some(r.releases.length, 'release')} added`, r.artists.length && `${some(r.artists.length, 'new artist')}`, r.tracks.length && some(r.tracks.length, 'song'),
    cover && `${some(cover, 'cover')} filled in`, lists && `${some(lists, 'tracklist')} filled in`, dates && `${some(dates, 'release date')} set`, r.items.length && `${some(r.items.length, 'item')} put on a list`].filter(Boolean).join(', ') || 'Nothing changed';
}

const CHUNK = 20;
async function details(keys: string[]): Promise<Map<string, LibraryAlbum>> {
  const out = new Map<string, LibraryAlbum>(); if (!keys.length) return out;
  for (const a of (await askApple<{ albums: LibraryAlbum[] }>({ keys: keys.join(',') })).albums) if ((out.get(a.key)?.tracks.length ?? 0) < a.tracks.length) out.set(a.key, a);
  return out;
}
/** Saves the covers for these albums, a few at a time. */
async function saveCovers(keys: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>(); const todo = [...keys];
  await Promise.all([1, 2, 3, 4, 5].map(async () => { for (let k = todo.shift(); k; k = todo.shift()) { const img = await appleCover(k); if (img) out.set(k, await storeImage(img, 'covers')); } }));
  return out;
}
const trackRows = (r: Release, a: LibraryAlbum): Track[] => a.tracks.map((t) => ({ id: uid(), release_id: r.id, disc: t.disc, number: t.number, title: t.title, artist_credit: t.artist && norm(t.artist) !== norm(r.artist_credit ?? '') ? t.artist : null, duration_ms: t.ms, links: {}, ext: {}, created_at: now(), updated_at: now() }));
const counted = (n: number) => ({ track_count: n, tracks_at: now(), tracks_src: 'your Apple Music' });
const keep = (r: Release): Kept => ({ artwork_url: r.artwork_url ?? null, date: r.date ?? null, year: r.year ?? null, ext: Object.fromEntries(EXT.map((k) => [k, r.ext[k]])) });

/** Works through a list in batches. Each batch is remembered as soon as it's saved, so whatever got done can be undone. */
async function batches<T>(todo: T[], rec: ImportRecord, job: Job, run: (part: T[]) => Promise<number>): Promise<Ran> {
  let noCover = 0;
  for (let i = 0; i < todo.length; i += CHUNK) {
    if (job.stop?.()) return { rec, noCover, stopped: true };
    job.onProgress?.({ done: i, of: todo.length });
    try { noCover += await run(todo.slice(i, i + CHUNK)); } catch (e) { await remember(rec); return { rec, noCover, stopped: true, error: (e as Error).message }; }
    await remember(rec);
  }
  job.onProgress?.({ done: todo.length, of: todo.length });
  return { rec, noCover, stopped: false };
}

/** Adds albums that aren't here yet, with their artists, covers and songs. */
export function addAlbums(items: { item: LibraryItem; type: string }[], rec: ImportRecord, job: Job): Promise<Ran> {
  const made = new Map<string, Artist>();
  return batches(items, rec, job, async (part) => {
    // Something could have been added since the list was drawn up
    const st = job.live(); const here = homesOf(part.map((x) => x.item), st.data.releases); part = part.filter((x) => !here.has(x.item.k)); if (!part.length) return 0;
    const [info, art] = await Promise.all([details(part.map((x) => x.item.k)), saveCovers(part.map((x) => x.item.k))]);
    const releases: Release[] = [], artists: Artist[] = [], credits: Credit[] = [], tracks: Track[] = [];
    const known = (name: string) => st.ix.artistByName.has(norm(name)) || made.has(norm(name));
    for (const { item, type } of part) {
      const a = info.get(item.k); const cover = art.get(item.k);
      const r: Release = { id: uid(), title: appleTitle(item.t) || item.t, type, date: appleDay(item), year: appleYear(item), artist_credit: item.a, artwork_url: cover ?? null, source: 'apple_library', links: {}, created_at: now(), updated_at: now(),
        ext: { apple_albums: [{ a: item.a, t: item.t }], ...(a?.tracks.length ? counted(a.tracks.length) : {}), ...(cover ? { art_manual: now() } : {}) } };
      releases.push(r); if (a) tracks.push(...trackRows(r, a));
      if (/^various artists$/i.test(item.a) || !norm(item.a)) continue;
      const { names, group } = parseArtistCredit(item.a, autoSplit(item.a, type, known));
      const ids = new Set<string>();
      for (const name of [...(group ? [group] : []), ...names]) {
        let who = st.ix.artistByName.get(norm(name)) ?? made.get(norm(name));
        if (!who) { who = { id: uid(), name: name.trim(), is_producer: false, aliases: [], links: {}, ext: {}, created_at: now(), updated_at: now() }; made.set(norm(name), who); artists.push(who); }
        if (!ids.has(who.id)) { credits.push({ id: uid(), artist_id: who.id, release_id: r.id, track_id: null, role: 'primary', position: ids.size }); ids.add(who.id); }
      }
    }
    // Noted before saving: if a save fails halfway, Undo still clears up what got through
    rec.releases.push(...releases.map((r) => r.id)); rec.artists.push(...artists.map((a) => a.id)); rec.tracks.push(...tracks.map((t) => t.id));
    await st.upsert('artists', artists); await st.upsert('releases', releases); await st.upsert('credits', credits);
    if (tracks.length) await job.live().saveTracksQuiet(tracks);
    return part.length - art.size;
  });
}

/** Fills in missing covers, tracklists and dates, and replaces the dates you ticked. Looks again before saving, and leaves alone anything that's changed by now. */
export function fillGaps(fills: Fill[], rec: ImportRecord, job: Job): Promise<Ran> {
  return batches(fills, rec, job, async (part) => {
    const wantTracks = part.filter((f) => f.parts.includes('tracks')); const wantCover = part.filter((f) => f.parts.includes('cover') && !job.live().ix.releases.get(f.release.id)?.artwork_url);
    const [info, art, there] = await Promise.all([details(wantTracks.map((f) => f.item.k)), saveCovers(wantCover.map((f) => f.item.k)), wantTracks.length ? adapter.tracksForReleases(wantTracks.map((f) => f.release.id)) : []]);
    const has = new Set(there.map((t) => t.release_id)); const st = job.live(); const rows: Release[] = [], tracks: Track[] = [];
    for (const f of part) {
      const cur = st.ix.releases.get(f.release.id); if (!cur) continue;
      const next: Release = { ...cur, ext: { ...cur.ext }, updated_at: now() }; const cover = art.get(f.item.k); let changed = false;
      if (f.parts.includes('cover') && cover && !cur.artwork_url) { next.artwork_url = cover; next.ext.art_manual = now(); changed = true; }
      if (f.parts.includes('date') && (cur.date ?? null) === (f.was ?? null)) { const d = appleDay(f.item); next.date = d ?? cur.date; next.year = d ? Number(d.slice(0, 4)) : cur.year ?? appleYear(f.item); changed = true; }
      const a = info.get(f.item.k);
      if (a?.tracks.length && !has.has(cur.id)) { Object.assign(next.ext, counted(a.tracks.length)); tracks.push(...trackRows(cur, a)); changed = true; }
      if (changed) { rows.push(next); rec.filled.push({ id: cur.id, before: keep(cur), after: keep(next) }); }
    }
    rec.tracks.push(...tracks.map((t) => t.id));
    await st.upsert('releases', rows); if (tracks.length) await job.live().saveTracksQuiet(tracks);
    return wantCover.filter((f) => !art.has(f.item.k)).length;
  });
}

/* ——— Lists ——— */
export type SongRef = Omit<LibrarySong, 'al'>;
/** The song here for each song in your Music library, where its album is here and lists it. */
export async function findSongs(songs: SongRef[], items: Map<string, LibraryItem>, homes: Map<string, Release>, st: Store): Promise<(Track | undefined)[]> {
  const home = (s: SongRef) => homes.get(s.k) ?? st.ix.releases.get(items.get(s.k)?.o ?? '');
  const ids = [...new Set(songs.map((s) => home(s)?.id).filter(Boolean) as string[])];
  const by = new Map<string, Track>(); const spot = new Map<string, Track>();
  for (const t of ids.length ? await adapter.tracksForReleases(ids) : []) { const k = `${t.release_id}|${plain(t.title)}`; if (!by.has(k)) by.set(k, t); spot.set(`${t.release_id}|${t.disc ?? 1}|${t.number}`, t); }
  return songs.map((s) => {
    const r = home(s); if (!r) return undefined; const hit = by.get(`${r.id}|${plain(s.t)}`); if (hit) return hit;
    const at = s.n ? spot.get(`${r.id}|${s.d}|${s.n}`) : undefined; return at && titleScore(at.title, s.t) >= 0.6 ? at : undefined; // "Intro" against "Intro (Skit)"
  });
}
export type Entry = { type: 'release' | 'track' | 'artist'; id: string } | { type: 'text'; label: string };
/** Puts these at the end of a list, in order, leaving out what's already on it. */
export async function putOnList(list: List, entries: Entry[], rec: ImportRecord, live: () => Store): Promise<{ added: number; skipped: number }> {
  const st = live(); const items = st.ix.itemsByList.get(list.id) ?? []; const key = (e: Entry) => (e.type === 'text' ? `text:${norm(e.label)}` : `${e.type}:${e.id}`);
  const seen = new Set(items.map((i) => (i.entity_id ? `${i.entity_type}:${i.entity_id}` : `text:${norm(i.label ?? '')}`))); let pos = Math.max(0, ...items.map((i) => i.position));
  const rows: ListItem[] = [];
  for (const e of entries) { if (seen.has(key(e))) continue; seen.add(key(e)); rows.push({ id: uid(), list_id: list.id, entity_type: e.type, entity_id: e.type === 'text' ? null : e.id, label: e.type === 'text' ? e.label : null, position: ++pos }); }
  rec.items.push(...rows.map((r) => r.id)); await remember(rec);
  await st.loadTracks(entries.flatMap((e) => (e.type === 'track' ? [e.id] : [])));
  await st.upsert('list_items', rows); await st.upsert('lists', [{ ...(live().ix.lists.get(list.id) ?? list), updated_at: now() }]);
  return { added: rows.length, skipped: entries.length - rows.length };
}
export async function makeList(name: string, rec: ImportRecord, live: () => Store): Promise<List> {
  const l: List = { id: uid(), name: name.trim(), ranked: false, kind: 'list', custom_order: true, created_at: now(), updated_at: now() };
  rec.lists.push(l.id); await remember(rec); await live().upsert('lists', [l]); return l;
}

/** Takes a whole import back out. Anything you've since rated, reviewed or put on a list yourself stays. */
export async function undoImport(rec: ImportRecord, live: () => Store): Promise<{ kept: number }> {
  const st = live(); const d = st.data; const mine = new Set(rec.items);
  const used = new Set([...d.annotations.filter((a) => a.rating || a.favorite || a.review || a.notes).map((a) => a.entity_id), ...d.list_items.filter((i) => i.entity_id && !mine.has(i.id)).map((i) => i.entity_id!), ...d.critic_scores.map((s) => s.release_id)]);
  await st.remove('list_items', d.list_items.filter((i) => mine.has(i.id)).map((i) => i.id));
  // A list it made goes too, unless you've put something else on it
  await st.remove('lists', rec.lists.filter((id) => d.lists.some((l) => l.id === id) && !d.list_items.some((i) => i.list_id === id && !mine.has(i.id))));

  const all = rec.releases.length ? await adapter.tracksForReleases(rec.releases) : []; const keepRel = new Set(rec.releases.filter((id) => used.has(id)));
  for (const t of all) if (t.release_id && used.has(t.id)) keepRel.add(t.release_id);
  const gone = new Set(rec.releases.filter((id) => !keepRel.has(id) && st.ix.releases.has(id)));
  const filled = new Set(rec.filled.map((f) => f.id)); const filledTracks = filled.size && rec.tracks.length ? await adapter.tracksForReleases([...filled]) : []; const wrote = new Set(rec.tracks);
  const tracks = new Set([...all.filter((t) => gone.has(t.release_id!)), ...filledTracks.filter((t) => wrote.has(t.id) && !used.has(t.id))].map((t) => t.id));
  await st.remove('credits', d.credits.filter((c) => gone.has(c.release_id ?? '') || tracks.has(c.track_id ?? '')).map((c) => c.id));
  await st.remove('tracks', [...tracks]);
  await st.remove('release_labels', d.release_labels.filter((x) => gone.has(x.release_id)).map((x) => x.id)).catch(() => undefined);
  await st.remove('releases', [...gone]);

  // Only puts back what the import set, and only if it hasn't been changed again since
  const back = rec.filled.flatMap(({ id, before, after }) => {
    const cur = live().ix.releases.get(id); if (!cur) return [];
    const next: Release = { ...cur, ext: { ...cur.ext }, updated_at: now() };
    if (after.artwork_url !== before.artwork_url && cur.artwork_url === after.artwork_url) { next.artwork_url = before.artwork_url; next.ext.art_manual = before.ext.art_manual; }
    if ((after.date !== before.date || after.year !== before.year) && (cur.date ?? null) === after.date) { next.date = before.date; next.year = before.year; }
    if (after.ext.tracks_at !== before.ext.tracks_at && cur.ext.tracks_at === after.ext.tracks_at) for (const k of ['track_count', 'tracks_at', 'tracks_src'] as const) next.ext[k] = before.ext[k];
    return [next];
  });
  await live().upsert('releases', back);
  await new Promise((r) => setTimeout(r, 50)); await live().pruneArtists(rec.artists);
  await forget(rec.id);
  return { kept: keepRel.size };
}
