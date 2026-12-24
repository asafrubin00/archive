import { norm } from '../src/lib/util.js';
import { alike, isMusic, readQuery, sectionOf, typeOf, type Manual, type Section } from '../src/lib/quickText.js';
import { callSource, type Env } from './ext.js';

/*
 * Quick add: search music, books, movies, TV and games at once for something you've just read about, and add one.
 * Used by the /quick window (signed in) and by the "Add to Archive" shortcut (a code, see quick.ts).
 * For something found, the caller only sends back a key like "movie:949", and everything saved is looked up again here.
 * Something no site knows is saved as typed (addManual).
 */
export interface Hit { key: string; section: Section; type: string; title: string; by?: string; year: number | null; image: string | null; label: string; /** Set when it's already in the Archive */ have?: string }
interface Raw extends Omit<Hit, 'label'> { pop: number }
type Row = Record<string, unknown> & { id: string };
/** The Archive's database, already limited to one person. */
export interface Db {
  find(table: string, query: Record<string, string>): Promise<Row[]>;
  insert(table: string, rows: Record<string, unknown>[]): Promise<void>;
  update(table: string, id: string, patch: Record<string, unknown>): Promise<void>;
}
interface Restore { table: string; id: string; patch: Record<string, unknown> }
export interface Added { ok: true; message: string; already?: boolean; path?: string; undo?: { drop?: Record<string, string[]>; restore?: Restore | Restore[] } }

const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const yr = (d?: string | null) => (d ? Number(d.slice(0, 4)) || null : null);
const WAIT = 6000;

async function get<T>(env: Env, src: string, path: string, params: Record<string, string | number> = {}): Promise<T> {
  const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, no) => { timer = setTimeout(() => no(new Error(`${src} took too long`)), WAIT); });
  const r = await Promise.race([callSource(src, path, qs, env), late]).finally(() => clearTimeout(timer));
  if (r.status !== 200) throw new Error(`${src} returned ${r.status}`);
  return JSON.parse(r.body) as T;
}

export { readQuery, sectionOf };
/** How well a result fits what was highlighted. */
export function fit(q: ReturnType<typeof readQuery>, h: { title: string; by?: string; year: number | null; pop: number; section: Section }, about?: Section): number {
  const t = norm(h.title), by = norm(h.by ?? ''), all = norm(q.text), title = norm(q.title);
  if (!t) return 0;
  const words = (s: string) => s.split(' ').filter(Boolean); const has = new Set([...words(t), ...words(by)]);
  let s = t === all || t === title ? 3 : by && (all === `${by} ${t}` || all === `${t} ${by}`) ? 3.6
    : ` ${all} `.includes(` ${t} `) && by && words(by).some((w) => w.length > 2 && ` ${all} `.includes(` ${w} `)) ? 2.7
    : t.startsWith(`${title} `) ? 1.8 : ` ${t} `.includes(` ${title} `) ? 1.2 : 0;
  if (!s) { const w = words(all); s = w.length ? (w.filter((x) => has.has(x)).length / w.length) * 1.1 : 0; }
  if (q.by && by && words(norm(q.by)).some((w) => w.length > 2 && ` ${by} `.includes(` ${w} `))) s += 0.8;
  if (q.year && h.year) s += h.year === q.year ? 1 : Math.abs(h.year - q.year) === 1 ? 0.3 : -0.4;
  if (about === h.section || (about === 'movie' && h.section === 'tv') || (about === 'tv' && h.section === 'movie')) s += about === h.section ? 1.5 : 0.7;
  return s + 1.5 * Math.min(1, Math.max(0, h.pop));
}

// ——— Where each kind is looked up ———
interface DzArtist { id: number; name: string; link?: string; picture_medium?: string; picture_xl?: string; nb_fan?: number }
interface DzAlbum { id: number; title: string; link?: string; cover_medium?: string; cover_xl?: string; release_date?: string; record_type?: string; fans?: number; explicit_lyrics?: boolean; explicit_content_lyrics?: number; artist: DzArtist; contributors?: DzArtist[] }
interface DzTrack { id: number; title: string; rank?: number; explicit_lyrics?: boolean; artist: DzArtist; album?: Omit<DzAlbum, 'artist'> }
interface MBGroup { id: string; title: string; 'primary-type'?: string; 'secondary-types'?: string[]; 'first-release-date'?: string; 'artist-credit'?: { name: string; joinphrase?: string }[]; score?: number }
interface Tmdb {
  id: number; media_type?: string; title?: string; name?: string; release_date?: string; first_air_date?: string; poster_path?: string | null; overview?: string; popularity?: number; vote_count?: number;
  runtime?: number; genres?: { name: string }[]; production_companies?: { name: string }[]; networks?: { name: string }[]; created_by?: { name: string }[]; belongs_to_collection?: { name: string } | null;
  status?: string; last_air_date?: string; number_of_seasons?: number; seasons?: { season_number: number; episode_count: number; air_date?: string | null }[];
  next_episode_to_air?: { air_date: string; season_number: number; episode_number: number } | null;
  credits?: { cast?: { name: string }[]; crew?: { name: string; job: string }[] }; external_ids?: { imdb_id?: string | null };
}
interface Igdb { id: number; name: string; slug: string; first_release_date?: number; summary?: string; cover?: { image_id: string }; genres?: { name: string }[]; platforms?: { abbreviation?: string }[]; franchises?: { name: string }[]; collections?: { name: string }[]; involved_companies?: { developer: boolean; company: { name: string } }[] }
interface SteamApp { success: boolean; data?: { name: string; short_description?: string; developers?: string[]; genres?: { description: string }[]; release_date?: { coming_soon: boolean; date: string } } }
interface OLDoc { key: string; title: string; subtitle?: string; author_name?: string[]; author_key?: string[]; first_publish_year?: number; cover_i?: number; number_of_pages_median?: number; language?: string[]; edition_count?: number }
const OL_FIELDS = 'key,title,subtitle,author_name,author_key,first_publish_year,cover_i,number_of_pages_median,language,edition_count';

const CLEAN = /[([]\s*(clean|edited)(\s+(version|edition))?\s*[)\]]/i;
const dzType = (a: { record_type?: string }) => ({ single: 'Single', ep: 'EP', compile: 'Compilation' }[a.record_type ?? ''] ?? 'Album');
const asHit = (a: { title: string; artist: { name: string } }) => ({ title: a.title, by: a.artist.name, year: null, pop: 0, section: 'music' as const });
const credit = (g: MBGroup) => (g['artist-credit'] ?? []).map((c) => c.name + (c.joinphrase ?? '')).join('');
const mbType = (g: MBGroup) => (g['secondary-types']?.includes('Mixtape/Street') ? 'Mixtape' : g['primary-type'] ?? 'Other');
const poster = (p?: string | null) => (p ? `https://image.tmdb.org/t/p/w342${p}` : null);
const steamPoster = (id: string | number) => `https://cdn.cloudflare.steamstatic.com/steam/apps/${id}/library_600x900.jpg`;
const unix = (n?: number) => (n ? new Date(n * 1000).toISOString().slice(0, 10) : null);
const igdbCover = (g: Igdb) => (g.cover ? `https://images.igdb.com/igdb/image/upload/t_cover_big/${g.cover.image_id}.jpg` : null);
const igdbOn = (env: Env) => !!(env.TWITCH_CLIENT_ID && env.TWITCH_CLIENT_SECRET);
const cover = (d: OLDoc) => (d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg?default=false` : null);

type Q = ReturnType<typeof readQuery>;
const SOURCES: { section: Section; name: string; find: (q: Q, env: Env) => Promise<Raw[]> }[] = [
  // Deezer, because it knows what's popular: Apple's search puts covers and namesakes first. The app finds the Apple page afterwards.
  { section: 'music', name: 'Music', find: async (q, env) => {
    const ask = <T,>(what: string, limit: number) => get<{ data?: T[] }>(env, 'deezer', `search/${what}`, { q: q.text, limit }).then((r) => r.data ?? []);
    const [artists, albums, songs] = await Promise.all([ask<DzArtist>('artist', 5), ask<DzAlbum>('album', 20), ask<DzTrack>('track', 20)]);
    const once = <T,>(rows: T[], key: (r: T) => string) => [...new Map([...rows].reverse().map((r) => [key(r), r])).values()].reverse();
    const by = (x: { title: string; artist: { name: string } }) => norm(`${x.title} ${x.artist.name}`);
    const explicitFirst = <T extends { explicit_lyrics?: boolean }>(rows: T[]) => [...rows].sort((a, b) => Number(!!b.explicit_lyrics) - Number(!!a.explicit_lyrics));
    // The albums behind the best-known songs count too: Deezer's album search can miss them
    const fromSongs = songs.filter((t) => t.album && norm(t.album.title) && ` ${norm(q.text)} `.includes(` ${norm(t.album.title)} `)).map((t) => ({ ...t.album!, artist: t.artist, explicit_lyrics: t.explicit_lyrics }));
    const pick = once(explicitFirst([...albums, ...fromSongs]).filter((a) => !CLEAN.test(a.title)), by).sort((a, b) => fit(q, asHit(b), 'music') - fit(q, asHit(a), 'music')).slice(0, 8);
    const full = await Promise.all(pick.map((a) => get<DzAlbum>(env, 'deezer', `album/${a.id}`).catch(() => a)));
    return [
      ...artists.map((a): Raw => ({ key: `artist:${a.id}`, section: 'music', type: 'Artist', title: a.name, year: null, image: a.picture_medium ?? null, pop: Math.log10(1 + (a.nb_fan ?? 0)) / 6.5 })),
      ...full.filter((a) => a.title && a.explicit_content_lyrics !== 3).map((a): Raw => ({ key: `album:${a.id}`, section: 'music', type: dzType(a), title: a.title, by: a.artist.name, year: yr(a.release_date), image: a.cover_medium ?? null, pop: Math.log10(1 + (a.fans ?? 0)) / 5.5 - (dzType(a) === 'Single' ? 0.15 : 0) })),
      ...once(explicitFirst(songs).filter((t) => !CLEAN.test(t.title)), by).map((t): Raw => ({ key: `song:${t.id}`, section: 'music', type: 'Song', title: t.title, by: t.artist.name, year: null, image: t.album?.cover_medium ?? null, pop: ((t.rank ?? 0) / 1e6) * 0.85 })),
    ];
  } },
  // Mixtapes and anything else that isn't on streaming
  { section: 'music', name: 'MusicBrainz', find: async (q, env) => {
    const words = q.text.replace(/[^\p{L}\p{N}\s]/gu, ' ').trim(); if (!words) return [];
    const title = q.title.replace(/["\\]/g, ' ');
    const ask = () => get<{ 'release-groups': MBGroup[] }>(env, 'mb', 'release-group', { query: `releasegroup:"${title}"${q.by ? ` AND artist:"${q.by.replace(/["\\]/g, ' ')}"` : ''}`, limit: 6 });
    // It turns people away for a second when it's busy
    const r = await ask().catch(async () => { await new Promise((ok) => setTimeout(ok, 1200)); return ask(); });
    return r['release-groups'].map((g, i): Raw => ({ key: `mb:${g.id}`, section: 'music', type: mbType(g), title: g.title, by: credit(g), year: yr(g['first-release-date']), image: null, pop: 0.3 - i * 0.05 }));
  } },
  { section: 'movie', name: 'Movies and TV', find: async (q, env) => {
    const ask = (query: string) => get<{ results: Tmdb[] }>(env, 'tmdb', '3/search/multi', { query });
    const r = await ask(q.title);
    return r.results.filter((h) => h.media_type === 'movie' || h.media_type === 'tv').map((h): Raw => {
      const tv = h.media_type === 'tv';
      return { key: `${h.media_type}:${h.id}`, section: tv ? 'tv' : 'movie', type: tv ? 'TV' : 'Movie', title: h.title ?? h.name ?? '', year: yr(tv ? h.first_air_date : h.release_date), image: poster(h.poster_path), pop: Math.log10(1 + (h.vote_count ?? 0)) / 4 };
    });
  } },
  { section: 'game', name: 'Games', find: async (q, env) => {
    if (igdbOn(env)) return (await get<Igdb[]>(env, 'igdb', 'search', { q: q.title })).map((g, i): Raw => ({ key: `igdb:${g.id}`, section: 'game', type: 'Game', title: g.name, year: yr(unix(g.first_release_date)), image: igdbCover(g), pop: 0.6 - i * 0.06 }));
    const r = await get<{ items?: { id: number; name: string; type?: string }[] }>(env, 'steam', 'api/storesearch', { term: q.title, l: 'english', cc: 'GB' });
    return (r.items ?? []).filter((g) => !/\b(soundtrack|ost|demo|dlc|artbook|season pass)\b/i.test(g.name)).map((g, i): Raw => ({ key: `steam:${g.id}`, section: 'game', type: 'Game', title: g.name.replace(/[™®©]/g, '').trim(), year: null, image: steamPoster(g.id), pop: 0.5 - i * 0.06 }));
  } },
  { section: 'book', name: 'Books', find: async (q, env) => {
    const r = await get<{ docs: OLDoc[] }>(env, 'openlibrary', 'search.json', { q: q.text, limit: 10, fields: OL_FIELDS });
    const seen = new Set<string>();
    return r.docs.filter((d) => { const k = norm(`${d.title} ${d.author_name?.[0] ?? ''}`); return !seen.has(k) && !!seen.add(k); })
      .map((d): Raw => ({ key: `book:${d.key.split('/').pop()}`, section: 'book', type: 'Book', title: d.title, by: d.author_name?.[0], year: d.first_publish_year ?? null, image: cover(d), pop: Math.log10(1 + (d.edition_count ?? 0)) / 2.6 }));
  } },
];

// ——— What's already in the Archive ———
/** A loose pattern for the database to narrow by; the exact comparison is done here with norm(). */
export function pattern(s: string): string | null {
  const p = s.toLowerCase().replace(/[^a-z0-9]+/g, '*').replace(/\*+/g, '*');
  return /[a-z0-9]/.test(p) ? p : null;
}
const quote = (s: string) => `"${s.replace(/["\\]/g, '')}"`;
const like = (col: string, titles: string[]) => [...new Set(titles.map(pattern).filter((p): p is string => !!p))].map((p) => `${col}.ilike.${quote(p)}`);
const anyOf = (parts: string[]) => (parts.length ? `(${parts.join(',')})` : null);
const names = (s: string) => [s, ...s.split(/\s*(?:&|,|\+|\/|\bx\b|\bwith\b|\bfeat\.?|\bft\.?|\bfeaturing\b)\s*/i)].map(norm).filter(Boolean);
const sameArtist = (a: string, b: string) => { const B = names(b); return names(a).some((x) => B.includes(x)); };
const extOf = (r: Row) => (r.ext ?? {}) as Record<string, unknown>;

const findReleases = async (db: Db, titles: string[], deezerIds: number[]) => {
  const or = anyOf([...like('title', titles), ...(deezerIds.length ? [`ext->>deezer_id.in.(${deezerIds.join(',')})`] : [])]);
  return or ? db.find('releases', { select: 'id,title,type,artist_credit,year,ext', or }) : [];
};
const findArtists = async (db: Db, list: string[]) => {
  const or = anyOf([...like('name', list), ...[...new Set(list)].map((n) => `aliases.cs.{${JSON.stringify(n.replace(/["\\{}(),]/g, ''))}}`)]);
  return or ? db.find('artists', { select: 'id,name,aliases,links,ext,is_producer', or }) : [];
};
const findMedia = async (db: Db, titles: string[], ids: { tmdb: string[]; steam: string[]; igdb: string[] }) => {
  const id = (col: string, xs: string[]) => (xs.length ? [`ext->>${col}.in.(${xs.join(',')})`] : []);
  const or = anyOf([...like('title', titles), ...id('tmdb_id', ids.tmdb), ...id('steam_id', ids.steam), ...id('igdb_id', ids.igdb)]);
  return or ? db.find('md_items', { select: 'id,kind,title,year,status,ext', or }) : [];
};
const findBooks = async (db: Db, titles: string[], works: string[]) => {
  const or = anyOf([...like('title', titles), ...(works.length ? [`ol_work_id.in.(${works.map((w) => quote(`/works/${w}`)).join(',')})`] : [])]);
  return or ? db.find('bk_books', { select: 'id,title,pub_year,status,ol_work_id', or }) : [];
};
const findRelease = (rows: Row[], title: string, by: string, deezerId?: number) =>
  rows.find((r) => deezerId && Number(extOf(r).deezer_id) === deezerId) ?? rows.find((r) => norm(String(r.title)) === norm(title) && sameArtist(String(r.artist_credit ?? ''), by));
const findArtist = (rows: Row[], name: string) => rows.find((a) => norm(String(a.name)) === norm(name)) ?? rows.find((a) => ((a.aliases as string[] | null) ?? []).some((x) => norm(x) === norm(name)));
const MEDIA_ID: Record<string, string> = { movie: 'tmdb_id', tv: 'tmdb_id', steam: 'steam_id', igdb: 'igdb_id' };
function findItem(rows: Row[], kind: string, src: string, id: string, title: string, year: number | null) {
  const col = MEDIA_ID[src]; const mine = rows.filter((r) => r.kind === kind);
  return mine.find((r) => String(extOf(r)[col] ?? '') === id)
    // Same name and year; not when it's known to be a different one from the same site
    ?? mine.find((r) => !extOf(r)[col] && norm(String(r.title)) === norm(title) && (!year || !r.year || Math.abs(Number(r.year) - year) <= 1));
}
const findBook = (rows: Row[], work: string, title: string, sameAuthor: (r: Row) => boolean) => rows.find((r) => r.ol_work_id === `/works/${work}`) ?? rows.find((r) => norm(String(r.title)) === norm(title) && sameAuthor(r));

/** The names already on these books, so another book with the same title isn't mistaken for this one. */
async function bookAuthors(db: Db, books: Row[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>(); if (!books.length) return out;
  const ids = books.slice(0, 60).map((b) => quote(b.id)).join(',');
  const links = await db.find('bk_book_authors', { select: 'id,book_id,author_id', book_id: `in.(${ids})` }); if (!links.length) return out;
  const people = new Map((await db.find('bk_authors', { select: 'id,name', id: `in.(${[...new Set(links.map((l) => quote(String(l.author_id))))].join(',')})` })).map((a) => [a.id, String(a.name)]));
  for (const l of links) { const n = people.get(String(l.author_id)); if (n) out.set(String(l.book_id), [...(out.get(String(l.book_id)) ?? []), n]); }
  return out;
}
const lastName = (n: string) => norm(n).split(' ').pop();
const writtenBy = (people: Map<string, string[]>, by: string[]) => (r: Row) => { const p = people.get(r.id); return !p?.length || !by.length || p.some((a) => by.some((b) => lastName(a) === lastName(b))); };

const statusName = (s: unknown, none = 'in your Archive') => (s ? String(s) : none);

/** The last line of the shortcut's menu, which it knows by these exact words. */
const AGAIN = '✎ Search for something else';
export interface Found { query: string; results: Hit[]; failed: string[]; /** The shortcut shows these lines */ menu: string[] }
const LIMIT = 12, PER_TYPE = 3;
export async function search(raw: string, db: Db, env: Env, url?: string): Promise<Found> {
  const q = readQuery(raw); const about = sectionOf(url);
  if (!norm(q.text) && !q.text) return { query: '', results: [], failed: [], menu: [AGAIN] };
  const failed: string[] = [];
  const look = async (ask: typeof q) => {
    failed.length = 0;
    const found = (await Promise.all(SOURCES.map((s) => s.find(ask, env).catch((e) => { console.error(`Quick add, ${s.name}:`, (e as Error).message); failed.push(s.name); return [] as Raw[]; })))).flat();
    // An album on both sites is one result: the one with a cover
    const streaming = found.filter((h) => h.key.startsWith('album:'));
    return found.filter((h) => !h.key.startsWith('mb:') || !streaming.some((a) => norm(a.title) === norm(h.title) && sameArtist(a.by ?? '', h.by ?? '')))
      .map((h) => ({ h, s: fit(ask, h, about) })).sort((a, b) => b.s - a.s).filter((x, _i, all) => x.s >= Math.max(1.1, all[0].s - 2.6));
  };
  let ranked = await look(q);
  // "Kurupt & Hus KingPin - Caviar Kings": the sites may only know it under the first name
  const first = splitNames(q.by)[0];
  if (!ranked.length && first && norm(first) !== norm(q.by)) ranked = (await look({ ...q, text: `${first} ${q.title}`, by: first })).filter((x) => alike(x.h.title, q.title));
  const count = new Map<string, number>(); const top: Raw[] = [];
  for (const { h } of ranked) {
    const t = h.section === 'music' && !['Artist', 'Song'].includes(h.type) ? 'album' : h.type; const n = count.get(t) ?? 0;
    if (n >= PER_TYPE || top.length >= LIMIT) continue; count.set(t, n + 1); top.push(h);
  }
  const id = (h: Raw) => h.key.slice(h.key.indexOf(':') + 1); const of = (...src: string[]) => top.filter((h) => src.includes(h.key.split(':')[0]));
  // If this check fails, the results still show: adding checks again
  const [rel, ppl, med, bks] = await Promise.all([
    findReleases(db, of('album', 'mb').map((h) => h.title), of('album').map((h) => Number(id(h)))), findArtists(db, of('artist').map((h) => h.title)),
    findMedia(db, of('movie', 'tv', 'steam', 'igdb').map((h) => h.title), { tmdb: of('movie', 'tv').map(id), steam: of('steam').map(id), igdb: of('igdb').map(id) }), findBooks(db, of('book').map((h) => h.title), of('book').map(id)),
  ].map((p) => (p as Promise<Row[]>).catch(() => [] as Row[])));
  const people = await bookAuthors(db, bks).catch(() => new Map<string, string[]>());
  const results = top.map(({ pop: _p, ...h }): Hit => {
    void _p; const src = h.key.split(':')[0]; const i = h.key.slice(src.length + 1); let have: string | undefined;
    if (src === 'album' || src === 'mb') have = findRelease(rel, h.title, h.by ?? '', src === 'album' ? Number(i) : undefined) && 'in your library';
    else if (src === 'artist') have = findArtist(ppl, h.title) && 'in your library';
    else if (src === 'book') { const b = findBook(bks, i, h.title, writtenBy(people, h.by ? [h.by] : [])); have = b && statusName(b.status); }
    else if (src !== 'song') { const m = findItem(med, h.section, src, i, h.title, h.year); have = m && statusName(m.status); }
    return { ...h, have, label: `${h.type} · ${h.title}${h.by ? ` · ${h.by}` : ''}${h.year ? ` (${h.year})` : ''}${have ? ` ✓ ${have}` : ''}` };
  });
  // The shortcut's menu goes by the words, so no two lines may be the same
  const used = new Map<string, number>();
  for (const r of results) { const n = (used.get(r.label) ?? 0) + 1; used.set(r.label, n); if (n > 1) r.label += ` #${n}`; }
  return { query: q.text, results, failed, menu: [...results.map((r) => r.label), AGAIN] };
}

// ——— Adding ———
export class NotFound extends Error {}
export class Invalid extends Error {}
const splitNames = (s: string) => s.split(/\s*(?:&|,|\bx\b)\s*/i).map((x) => x.trim()).filter(Boolean);

/** Puts something on your "Albums to check out" or "Artists to check out" list, if you have it. */
async function toCheckOut(db: Db, what: 'Albums' | 'Artists', entity_type: string, entity_id: string): Promise<{ name: string; id: string } | null> {
  const [list] = await db.find('lists', { select: 'id,name', name: `ilike.${what} to check out`, limit: '1' }); if (!list) return null;
  const [last] = await db.find('list_items', { select: 'id,position', list_id: `eq.${list.id}`, order: 'position.desc', limit: '1' });
  const id = uid(); await db.insert('list_items', [{ id, list_id: list.id, entity_type, entity_id, position: Number(last?.position ?? -1) + 1 }]);
  return { name: String(list.name), id };
}

async function addRelease(db: Db, r: { title: string; type: string; date: string | null; year: number | null; by: string; art: string | null; links: Record<string, string>; ext: Record<string, unknown> }, song?: string, byHand?: { producers: string[]; track: boolean }): Promise<Added> {
  const via = song && norm(song) !== norm(r.title) ? `, the ${r.type === 'Single' ? 'single' : r.type === 'EP' ? 'EP' : 'album'} with “${song}”,` : '';
  // A song typed by hand isn't the album it shares a name with, nor the other way round
  const same = (await findReleases(db, [r.title], r.ext.deezer_id ? [Number(r.ext.deezer_id)] : [])).filter((x) => !byHand || (x.type === 'Single') === (r.type === 'Single'));
  const have = findRelease(same, r.title, r.by, r.ext.deezer_id as number | undefined);
  if (have) return { ok: true, already: true, message: `“${have.title}”${via} is already in your library`, path: `/release/${have.id}` };
  // "A & B" is two artists only when you already have one of them and not the pair, as in the app
  const parts = splitNames(r.by); const makers = byHand?.producers ?? []; const pair = byHand ? together(parts) || r.by : r.by;
  const known = await findArtists(db, [r.by, pair, ...parts, ...makers]);
  // Typed by hand, commas mean several people, unless you already have them as one act ("Tyler, The Creator")
  const one = findArtist(known, r.by) ?? findArtist(known, pair); const several = parts.length > 1 && !one && (/,/.test(r.by) && !!byHand || parts.some((p) => findArtist(known, p)));
  const people = several ? parts : [one ? String(one.name) : r.by]; const credit = several ? pair : r.by;
  const fresh: Row[] = []; const flag: string[] = [];
  const idsOf = (list: string[], producer: boolean) => [...new Set(list.map((name) => {
    let a = findArtist([...known, ...fresh], name);
    if (!a) { a = { id: uid(), name, is_producer: producer, aliases: [], links: {}, ext: { quick_at: now() } }; fresh.push(a); }
    else if (producer && !a.is_producer) { a.is_producer = true; if (!fresh.includes(a)) flag.push(a.id); }
    return a.id;
  }))];
  const ids = idsOf(people, false), makerIds = idsOf(makers, true);
  const id = uid(); const track = byHand?.track ? uid() : null;
  if (fresh.length) await db.insert('artists', fresh);
  await db.insert('releases', [{ id, title: r.title, type: r.type, date: r.date, year: r.year, artist_credit: credit, artwork_url: r.art, source: byHand ? 'manual' : 'search', links: r.links, ext: { ...r.ext, quick_at: now() } }]);
  const credits = ids.map((artist_id, position) => ({ id: uid(), artist_id, release_id: id, track_id: null, role: 'primary', position }));
  // As in the app: a song's producers go on the song, an album's on the album
  if (track) await db.insert('tracks', [{ id: track, release_id: id, disc: null, number: 1, title: r.title, artist_credit: null, duration_ms: null, links: {}, ext: { manual: true } }]);
  credits.push(...makerIds.map((artist_id, position) => ({ id: uid(), artist_id, release_id: track ? null : id, track_id: track, role: track ? 'producer' : 'exec_producer', position })) as typeof credits);
  await db.insert('credits', credits);
  for (const a of flag) await db.update('artists', a, { is_producer: true, updated_at: now() });
  const list = await toCheckOut(db, 'Albums', 'release', id).catch(() => null);
  return { ok: true, message: `Added “${r.title}”${via} by ${credit} to your library${list ? ` and ${list.name}` : ''}`, path: `/release/${id}`,
    undo: { drop: { ...(list ? { list_items: [list.id] } : {}), credits: credits.map((c) => c.id), ...(track ? { tracks: [track] } : {}), releases: [id], ...(fresh.length ? { artists: fresh.map((a) => a.id) } : {}) },
      ...(flag.length ? { restore: flag.map((a) => ({ table: 'artists', id: a, patch: { is_producer: false } })) } : {}) } };
}

async function addArtist(db: Db, name: string, image_url: string | null, links: Record<string, string>, ext: Record<string, unknown>): Promise<Added> {
  const have = findArtist(await findArtists(db, [name]), name);
  if (have) return { ok: true, already: true, message: `${have.name} is already in your library`, path: `/artist/${have.id}` };
  const row = { id: uid(), name, is_producer: false, aliases: [], image_url, links, ext: { ...ext, quick_at: now() } };
  await db.insert('artists', [row]); const list = await toCheckOut(db, 'Artists', 'artist', row.id).catch(() => null);
  return { ok: true, message: `Added ${row.name} to your artists${list ? ` and ${list.name}` : ''}`, path: `/artist/${row.id}`, undo: { drop: { ...(list ? { list_items: [list.id] } : {}), artists: [row.id] } } };
}

/** Deezer answers a missing id with 200 and an error inside. */
async function deezer<T extends { id: number }>(env: Env, path: string): Promise<T> { const r = await get<T & { error?: unknown }>(env, 'deezer', path); if (!r.id) throw new NotFound('That one has gone from the music database'); return r; }
async function dzAlbum(env: Env, id: string | number) {
  const a = await deezer<DzAlbum>(env, `album/${id}`); const date = a.release_date && /^[12]\d{3}-(?!00)/.test(a.release_date) ? a.release_date : null;
  return { title: a.title, type: dzType(a), date, year: yr(date), by: a.artist.name, art: a.cover_xl ?? null, links: (a.link ? { deezer: a.link } : {}) as Record<string, string>, ext: { deezer_id: a.id } };
}

const KINDS = { movie: { path: '/movies', want: 'Watchlist' }, tv: { path: '/tv', want: 'Watchlist' }, game: { path: '/games', want: 'Wishlist' } } as const;
const SHOW: Record<string, string> = { Ended: 'Complete', Canceled: 'Cancelled', 'Returning Series': 'Ongoing', 'In Production': 'Ongoing', Planned: 'Ongoing', Pilot: 'Ongoing' };
/** The same details the app fills in itself (src/media/sources.ts), so nothing is left to look up later. */
async function mediaDetails(env: Env, src: string, id: string) {
  const fetched_at = now();
  if (src === 'movie' || src === 'tv') {
    const d = await get<Tmdb>(env, 'tmdb', `3/${src}/${id}`, { append_to_response: 'credits,external_ids' }); const movie = src === 'movie';
    const date = (movie ? d.release_date : d.first_air_date) || null; const imdb = d.external_ids?.imdb_id ?? undefined; const n = d.next_episode_to_air;
    return { title: d.title ?? d.name ?? '', date, poster_url: poster(d.poster_path), genres: (d.genres ?? []).map((g) => g.name), franchise: null,
      creator: (movie ? (d.credits?.crew ?? []).filter((c) => c.job === 'Director') : d.created_by ?? []).map((c) => c.name).join(' & ') || null, studio: (movie ? d.production_companies : d.networks)?.[0]?.name ?? null,
      links: { tmdb: `https://www.themoviedb.org/${src}/${d.id}`, ...(imdb ? { imdb: `https://www.imdb.com/title/${imdb}/` } : {}) },
      ext: { tmdb_id: d.id, imdb_id: imdb, overview: d.overview, cast: (d.credits?.cast ?? []).slice(0, 8).map((c) => c.name), fetched_at,
        ...(movie ? { runtime: d.runtime, collection: d.belongs_to_collection?.name } : {
          seasons: d.seasons?.map((s) => ({ n: s.season_number, episodes: s.episode_count, year: yr(s.air_date) })), season_count: d.number_of_seasons, last_aired: d.last_air_date ?? null,
          show_status: SHOW[d.status ?? ''] ?? null, next_episode: n ? { date: n.air_date, season: n.season_number, episode: n.episode_number } : null }) } };
  }
  if (src === 'igdb') {
    const [g] = await get<Igdb[]>(env, 'igdb', 'games', { ids: id }); if (!g) throw new NotFound('That game has gone from the games database');
    return { title: g.name, date: unix(g.first_release_date), poster_url: igdbCover(g), genres: (g.genres ?? []).map((x) => x.name), creator: null, franchise: g.franchises?.[0]?.name ?? g.collections?.[0]?.name ?? null,
      studio: g.involved_companies?.find((c) => c.developer)?.company.name ?? null, links: { igdb: `https://www.igdb.com/games/${g.slug}` },
      ext: { igdb_id: g.id, igdb_slug: g.slug, overview: g.summary, platforms: (g.platforms ?? []).flatMap((p) => p.abbreviation ?? []), fetched_at } };
  }
  const d = (await get<Record<string, SteamApp>>(env, 'steam', 'api/appdetails', { appids: id, l: 'english', cc: 'GB' }))[id]?.data; if (!d) throw new NotFound('Steam no longer has that game');
  const t = d.release_date && !d.release_date.coming_soon ? new Date(`${d.release_date.date} 12:00 UTC`) : null;
  return { title: d.name.replace(/[™®©]/g, '').trim(), date: t && !Number.isNaN(t.getTime()) ? t.toISOString().slice(0, 10) : null, poster_url: steamPoster(id), genres: (d.genres ?? []).map((g) => g.description), creator: null, franchise: null,
    studio: d.developers?.[0] ?? null, links: { steam: `https://store.steampowered.com/app/${id}/` }, ext: { steam_id: Number(id), overview: d.short_description, fetched_at } };
}

async function haveMedia(db: Db, have: Row, want: string, path: string): Promise<Added> {
  if (have.status) return { ok: true, already: true, message: `“${have.title}”${have.year ? ` (${have.year})` : ''} is already in your Archive: ${have.status}`, path };
  await db.update('md_items', have.id, { status: want, updated_at: now() });
  return { ok: true, message: `“${have.title}” was in your Archive with no status. Now on your ${want}`, path, undo: { restore: { table: 'md_items', id: have.id, patch: { status: null } } } };
}
async function addMedia(db: Db, env: Env, src: string, id: string): Promise<Added> {
  const kind = src === 'movie' || src === 'tv' ? src : 'game'; const k = KINDS[kind];
  const d = await mediaDetails(env, src, id); const year = yr(d.date);
  const have = findItem(await findMedia(db, [d.title], { tmdb: kind === 'game' ? [] : [id], steam: src === 'steam' ? [id] : [], igdb: src === 'igdb' ? [id] : [] }), kind, src, id, d.title, year);
  const path = (x: string) => `${k.path}/item/${encodeURIComponent(x)}`;
  if (have) return haveMedia(db, have, k.want, path(have.id));
  const item = { id: uid(), kind, ...d, year, status: k.want, ext: { ...JSON.parse(JSON.stringify(d.ext)), quick_at: now() } };
  await db.insert('md_items', [item]);
  return { ok: true, message: `Added “${d.title}”${year ? ` (${year})` : ''} to your ${k.want}`, path: path(item.id), undo: { drop: { md_items: [item.id] } } };
}

async function addBook(db: Db, env: Env, work: string): Promise<Added> {
  const d = (await get<{ docs: OLDoc[] }>(env, 'openlibrary', 'search.json', { q: `key:/works/${work}`, limit: 1, fields: OL_FIELDS })).docs[0]; if (!d) throw new NotFound('Open Library no longer has that book');
  const authors = (d.author_name ?? []).slice(0, 4); const rows = await findBooks(db, [d.title], [work]);
  const have = findBook(rows, work, d.title, writtenBy(await bookAuthors(db, rows), authors));
  if (have) return { ok: true, already: true, message: `“${have.title}” is already in your books: ${have.status}` };
  const year = d.first_publish_year ?? null;
  return saveBook(db, { title: d.title, pub_year: year, pub_year_source: year ? 'openlibrary' : null, ol_work_id: `/works/${work}`, cover_url: cover(d), pages: d.number_of_pages_median ?? null, language: d.language?.includes('eng') ? 'English' : null, source: 'openlibrary' }, authors, d.author_key ?? [], `/works/${work}`);
}
/** `key`: the Open Library page it came from, if it did. */
async function saveBook(db: Db, facts: Record<string, unknown> & { title: string }, authors: string[], authorKeys: string[], key?: string): Promise<Added> {
  const or = anyOf(like('name', authors)); const known = authors.length && or ? await db.find('bk_authors', { select: 'id,name', or }) : [];
  const fresh: Row[] = []; const ids: string[] = [];
  authors.forEach((name, i) => {
    let a = [...known, ...fresh].find((x) => norm(String(x.name)) === norm(name));
    if (!a) { const p = name.trim().split(/\s+/); a = { id: uid(), name: name.trim(), sort_name: p.length > 1 ? `${p.at(-1)}, ${p.slice(0, -1).join(' ')}` : name.trim(), ol_author_id: authorKeys[i] ?? null, imported: { name: name.trim() } }; fresh.push(a); }
    if (!ids.includes(a.id)) ids.push(a.id);
  });
  const id = uid();
  if (fresh.length) await db.insert('bk_authors', fresh);
  await db.insert('bk_books', [{ id, ...facts, sort_title: facts.title.trim().replace(/^(the|a|an)\s+/i, ''), status: 'unread', imported: facts }]);
  const links = ids.map((author_id, position) => ({ id: uid(), book_id: id, author_id, role: 'author', position }));
  if (links.length) await db.insert('bk_book_authors', links);
  // Tells the Books app this one has been looked up already
  if (key) await db.insert('bk_cache', [{ id: `match:${id}`, source: 'match', query: `match:${id}`, payload: { status: 'applied', key }, fetched_at: now() }]).catch(() => undefined);
  return { ok: true, message: `Added “${facts.title}”${authors[0] ? ` by ${authors[0]}` : ''} to your books, unread`,
    undo: { drop: { ...(key ? { bk_cache: [`match:${id}`] } : {}), ...(links.length ? { bk_book_authors: links.map((l) => l.id) } : {}), bk_books: [id], ...(fresh.length ? { bk_authors: fresh.map((a) => a.id) } : {}) } } };
}

export async function add(key: string, db: Db, env: Env): Promise<Added> {
  const m = key.match(/^(?:(artist|album|song|movie|tv|steam|igdb):(\d{1,15})|(mb):([0-9a-f-]{36})|(book):(OL\d{1,12}W))$/); if (!m) throw new NotFound('Pick something from the results first');
  const src = m[1] ?? m[3] ?? m[5]; const id = m[2] ?? m[4] ?? m[6];
  if (src === 'book') return addBook(db, env, id);
  if (src === 'album') return addRelease(db, await dzAlbum(env, id));
  if (src === 'song') { const s = await deezer<DzTrack>(env, `track/${id}`); if (!s.album) throw new NotFound('That song has no album to add'); return addRelease(db, await dzAlbum(env, s.album.id), s.title); }
  if (src === 'mb') {
    const g = await get<MBGroup>(env, 'mb', `release-group/${id}`, { inc: 'artist-credits' }); const d = g['first-release-date'] || '';
    return addRelease(db, { title: g.title, type: mbType(g), date: d.length === 10 ? d : null, year: yr(d), by: credit(g), art: null, links: { musicbrainz: `https://musicbrainz.org/release-group/${g.id}` }, ext: { mbid: g.id } });
  }
  if (src === 'artist') {
    const a = await deezer<DzArtist>(env, `artist/${id}`);
    return addArtist(db, a.name, a.picture_xl ?? null, a.link ? { deezer: a.link } : {}, { deezer_id: a.id });
  }
  return addMedia(db, env, src, id);
}

// ——— Adding by hand ———
const together = (n: string[]) => (n.length > 1 ? `${n.slice(0, -1).join(', ')} & ${n.at(-1)}` : n[0]);

export async function addManual(raw: Partial<Record<keyof Manual, unknown>>, db: Db): Promise<Added> {
  const str = (v: unknown) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const type = typeOf(str(raw.type)), title = str(raw.title), by = str(raw.by), producer = str(raw.producer); const y = str(raw.year); const year = y ? Number(y) : null;
  if (!type) throw new Invalid('Pick what it is first');
  if (!title) throw new Invalid(type === 'Artist' ? 'It needs a name' : 'It needs a title');
  if (year !== null && !(Number.isInteger(year) && year >= 1000 && year <= 2100)) throw new Invalid('That year can’t be read. Try 2024, or leave it out');
  if (type === 'Artist') return addArtist(db, title, null, {}, {});
  if (isMusic(type)) {
    if (!by) throw new Invalid('Who is it by?');
    return addRelease(db, { title, type: type === 'Song' ? 'Single' : type, date: null, year, by, art: null, links: {}, ext: {} }, undefined, { producers: splitNames(producer), track: type === 'Song' });
  }
  if (type === 'Book') {
    const authors = splitNames(by); const rows = await findBooks(db, [title], []);
    const have = findBook(rows, '', title, writtenBy(await bookAuthors(db, rows), authors));
    if (have) return { ok: true, already: true, message: `“${have.title}” is already in your books: ${have.status}` };
    return saveBook(db, { title, pub_year: year, pub_year_source: null, source: 'manual' }, authors, []);
  }
  const kind = type === 'Movie' ? 'movie' : type === 'TV' ? 'tv' : 'game'; const k = KINDS[kind]; const path = (x: string) => `${k.path}/item/${encodeURIComponent(x)}`;
  const have = (await findMedia(db, [title], { tmdb: [], steam: [], igdb: [] })).find((r) => r.kind === kind && norm(String(r.title)) === norm(title) && (!year || !r.year || Number(r.year) === year));
  if (have) return haveMedia(db, have, k.want, path(have.id));
  const item = { id: uid(), kind, title, date: null, year, poster_url: null, genres: [], creator: kind === 'game' ? null : by || null, studio: kind === 'game' ? by || null : null, franchise: null, links: {}, status: k.want, ext: { quick_at: now() } };
  await db.insert('md_items', [item]);
  return { ok: true, message: `Added “${title}”${year ? ` (${year})` : ''} to your ${k.want}`, path: path(item.id), undo: { drop: { md_items: [item.id] } } };
}
