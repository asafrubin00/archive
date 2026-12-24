import { appleName, artistMatch as sameArtist, cleanTitle, creditNames as namesIn, plainLetters, titleScore as scoreTitles, type AppleAlbumName } from '../src/lib/match.js';
import { norm } from '../src/lib/util.js';

/*
 * Lines up an Apple Music library with the releases and songs in the Archive. Works out numbers only: it never
 * changes a release, a rating or anything else of yours.
 */
/** [title, plays, favourite 0/1, last played (seconds since 1970, 0 = never), disc, number, length in ms, artist if not the album's] */
export type AppleSong = [string, number, number, number, number?, number?, number?, string?];
/** d: release date (or just the year) · e: that date is your own, from the album's "sort as" · l: you've marked it a single there · x: not all of the album is in your library */
export interface AppleAlbumIn { t: string; a: string; s: AppleSong[]; d?: string; e?: 1; l?: 1; x?: 1 }
export interface Rel { id: string; title: string; type: string; artist_credit?: string | null; /** albums in the Music app you've said are this release */ linked?: AppleAlbumName[] | null }
export interface Trk { id: string; release_id?: string | null; title: string }
export interface Row { id: string; release_id: string | null; title: string; artist: string; plays: number; songs: number; loved: number; last_played: string | null; tracks: Record<string, [number, number, number]> }

const ROMAN = ['', 'i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'];
/** "Hitler Wears Hermes IV" and "Hitler Wears Hermes 4" are the same thing. */
const digits = (t: string) => t.replace(/(?<=\S\s)(?:i{1,3}|iv|vi{0,3}|ix|x)(?=\s*(?:[([:]|$))/i, (r) => String(ROMAN.indexOf(r.toLowerCase())));
/** Other ways of writing the same title: "$" for S, "&" for and, "Loyal 2 the Game", and an "[EP]" on the end. */
const plain = (t: string) => digits(plainLetters(t).replace(/\s*\[(?:ep|lp)\]\s*$/i, '').replace(/&/g, ' and ').replace(/(?<!\b(?:pt|part|vol|volume)\.?)(?<=\S)\s+2\s+(?=\p{L})/giu, ' to '));
const titleScore = (x: string, y: string) => scoreTitles(plain(x), plain(y));
const creditNames = (s: string) => namesIn(plainLetters(s));
const artistMatch = (x: string, y: string) => sameArtist(plainLetters(x), plainLetters(y));
/** A title boiled down for comparing. */
const squash = (t: string) => norm(plain(cleanTitle(t))).replace(/\s+/g, '').replace(/^the(?=.)/, '') || t.trim().toLowerCase();
const isSingle = (al: AppleAlbumIn) => !!al.l || /\s-\ssingle$/i.test(al.t);
const group = <T,>(rows: T[], keys: (r: T) => string[]) => { const m = new Map<string, T[]>(); for (const r of rows) for (const k of new Set(keys(r))) { const a = m.get(k); if (a) a.push(r); else m.set(k, [r]); } return m; };

/** Reads what the Mac sent, and refuses anything that isn't the shape expected. */
const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);
/** Your own note of the exact date, in an album's "sort as": "20151231", or "L - 20150705" for a single. Anything else there is ignored. */
export function sortDate(x: unknown): { d?: string; e?: 1; l?: 1 } {
  const m = /^\s*(L\s*-\s*)?(\d{4})(\d\d)(\d\d)\s*$/i.exec(typeof x === 'string' ? x : ''); if (!m) return {};
  const d = `${m[2]}-${m[3]}-${m[4]}`; const t = Date.parse(`${d}T00:00:00Z`); const real = !Number.isNaN(t) && new Date(t).toISOString().startsWith(d) && Number(m[2]) >= 1900 && t < Date.now() + 3 * 365 * 864e5;
  return { ...(real ? { d, e: 1 as const } : {}), ...(m[1] ? { l: 1 as const } : {}) };
}
export function readAlbums(x: unknown): AppleAlbumIn[] {
  if (!Array.isArray(x)) throw new Error('Expected a list of albums');
  return x.map((a: { t?: unknown; a?: unknown; s?: unknown; d?: unknown; x?: unknown; z?: unknown }) => {
    if (typeof a?.t !== 'string' || typeof a.a !== 'string' || !Array.isArray(a.s)) throw new Error('An album is missing its title, artist or songs');
    return { t: a.t.slice(0, 500), a: a.a.slice(0, 500), s: a.s.map((s: unknown[]): AppleSong => [String(s?.[0] ?? '').slice(0, 500), n(s?.[1]), s?.[2] ? 1 : 0, n(s?.[3]), n(s?.[4]), n(s?.[5]), n(s?.[6]), String(s?.[7] ?? '').slice(0, 500)]),
      ...(/^\d{4}(-\d\d-\d\d)?$/.test(String(a.d ?? '')) ? { d: String(a.d) } : {}), ...sortDate(a.z), ...(a.x ? { x: 1 as const } : {}) };
  });
}

/** A playlist: its name, and its songs as [place of the album in the list, place of the song in that album]. */
export interface ApplePlaylistIn { n: string; s: [number, number][] }
export function readPlaylists(x: unknown, albums: AppleAlbumIn[]): ApplePlaylistIn[] {
  return (Array.isArray(x) ? x : []).slice(0, 1000).flatMap((p: { n?: unknown; s?: unknown }) => {
    if (typeof p?.n !== 'string' || !Array.isArray(p.s)) return [];
    const s = p.s.slice(0, 5000).map((y: unknown[]): [number, number] => [n(y?.[0]), n(y?.[1])]).filter(([a, i]) => albums[a]?.s[i]);
    return s.length ? [{ n: p.n.slice(0, 300), s }] : [];
  });
}

/** The albums in a library that could be this release, by name alone. */
export const namedLike = (r: Rel) => (al: AppleAlbumIn) => artistMatch(al.a, r.artist_credit ?? '') && titleScore(al.t, r.title) >= 0.85;

export function matchLibrary(albums: AppleAlbumIn[], releases: Rel[], tracks: Trk[], aliases: { name: string; aliases: string[] }[] = [], guessed?: string[], homes?: (string | null)[], within?: (string | null)[]): Row[] {
  const rels = releases.filter((r) => !/stanfield/i.test(r.type));
  const byTitle = group(rels, (r) => [squash(r.title)]);
  const byArtist = group(rels, (r) => creditNames(r.artist_credit ?? ''));
  const tracksOf = group(tracks, (t) => (t.release_id ? [t.release_id] : []));
  const alsoKnown = new Map<string, string>(); for (const a of aliases) for (const x of a.aliases) alsoKnown.set(norm(plainLetters(x)), a.name);
  const linked = new Map<string, Rel>(); for (const r of releases) if (Array.isArray(r.linked)) for (const x of r.linked) linked.set(appleName(x), r);
  const songIn = new Map<string, Map<string, { rel: Rel; id: string }>>();
  const songsBy = (artist: string) => {
    let m = songIn.get(artist); if (m) return m;
    m = new Map(); songIn.set(artist, m);
    for (const rel of byArtist.get(artist) ?? []) for (const t of tracksOf.get(rel.id) ?? []) { const k = squash(t.title); if (!m.has(k)) m.set(k, { rel, id: t.id }); }
    return m;
  };
  /** Of several possible releases, the one that is most plainly this album. */
  const best = (xs: Rel[]) => [...xs].sort((x, y) => score(y) - score(x))[0] as Rel | undefined;
  function score(this: void, r: Rel) { return (r.type === 'Guest Appearance' ? -4 : 0) + ((tracksOf.get(r.id)?.length ?? 0) > 0 ? 0.5 : 0) + titleBonus(r); }
  let wanted = ''; const titleBonus = (r: Rel) => (norm(r.title) === norm(wanted) ? 2 : 0) - (r.type === 'Deluxe' && !/deluxe|expanded|edition/i.test(wanted) ? 1 : 0);

  // Spelled differently here and there ("Vultures I" by Kanye West, "VULTURES 1" by ¥$), but the songs give it away
  const own = group(releases.filter((r) => /stanfield/i.test(r.type)), (r) => [squash(r.title)]);
  const ids = new Map(rels.map((r) => [r.id, r])); const withSong = group(tracks.filter((t) => ids.has(t.release_id ?? '')), (t) => [squash(t.title)]);
  const bySongs = (al: AppleAlbumIn, artist: string) => {
    const mine = new Set(al.s.map((s) => squash(s[0]))); if (mine.size < 4) return undefined;
    const hits = new Map<string, number>(); for (const k of mine) for (const id of new Set((withSong.get(k) ?? []).map((t) => t.release_id!))) hits.set(id, (hits.get(id) ?? 0) + 1);
    return [...hits].map(([id, n]) => { const r = ids.get(id)!; return { r, n, share: n / mine.size, like: n / Math.max(mine.size, tracksOf.get(id)!.length) }; })
      .filter((x) => x.n >= 4 && x.share >= 0.6 && ((x.share >= 0.8 && x.n >= 6 && x.like >= 0.6) || artistMatch(artist, x.r.artist_credit ?? '') || titleScore(al.t, x.r.title) >= 0.6))
      .sort((x, y) => y.like - x.like || titleScore(al.t, y.r.title) - titleScore(al.t, x.r.title))[0]?.r;
  };

  // Nothing to compare songs with (none listed here yet), but it's the only release with that name, and not a one-word name
  const byName = (al: AppleAlbumIn) => { const xs = byTitle.get(squash(al.t)) ?? []; return al.s.length > 4 && xs.length === 1 && !tracksOf.get(xs[0].id)?.length && /\S\s+\S/.test(cleanTitle(al.t)) ? xs[0] : undefined; };

  const out = new Map<string, Row>();
  const row = (id: string, release_id: string | null, title: string, artist: string) => { let r = out.get(id); if (!r) out.set(id, r = { id, release_id, title, artist, plays: 0, songs: 0, loved: 0, last_played: null, tracks: {} }); return r; };
  const count = (r: Row, s: AppleSong, trackId?: string) => {
    r.plays += s[1]; r.songs++; r.loved += s[2];
    const at = s[3] ? new Date(s[3] * 1000).toISOString() : null; if (at && (!r.last_played || at > r.last_played)) r.last_played = at;
    if (trackId && (s[1] || s[2])) { const had = r.tracks[trackId]; r.tracks[trackId] = [(had?.[0] ?? 0) + s[1], had?.[1] || s[2], Math.max(had?.[2] ?? 0, s[3])]; }
  };

  for (const al of albums) {
    const other = creditNames(al.a).map((n) => alsoKnown.get(n)).filter(Boolean);
    const artist = [al.a, ...other].join(' & '); wanted = al.t.replace(/\s-\s(single|ep)$/i, '');
    // What you've linked by hand always wins
    let rel = linked.get(appleName(al)) ?? best((byTitle.get(squash(al.t)) ?? []).filter((r) => artistMatch(artist, r.artist_credit ?? '') && titleScore(al.t, r.title) >= 0.85));
    if (!rel) rel = best([...new Set(creditNames(artist).flatMap((n) => byArtist.get(n) ?? []))].filter((r) => titleScore(al.t, r.title) >= 0.85));
    rel ??= (own.get(squash(al.t)) ?? []).find((r) => artistMatch(artist, r.artist_credit ?? ''));
    if (!rel && (rel = bySongs(al, artist) ?? byName(al))) guessed?.push(`${al.a}: ${al.t} = ${rel.artist_credit}: ${rel.title}`);
    homes?.push(rel?.id ?? null);
    if (rel) {
      within?.push(null);
      const mine = new Map((tracksOf.get(rel.id) ?? []).map((t) => [squash(t.title), t.id]));
      const r = row(rel.id, rel.id, rel.title, rel.artist_credit ?? al.a);
      for (const s of al.s) count(r, s, mine.get(squash(s[0])));
      continue;
    }
    // A single that's on an album you have counts towards that album
    const left: AppleSong[] = []; let on: string | null = null;
    for (const s of al.s) {
      const hit = isSingle(al) ? creditNames(artist).map((n) => songsBy(n).get(squash(s[0]))).find(Boolean) : undefined;
      if (hit) on ??= hit.rel.id;
      if (hit) count(row(hit.rel.id, hit.rel.id, hit.rel.title, hit.rel.artist_credit ?? al.a), s, hit.id); else left.push(s);
    }
    within?.push(left.length ? null : on);
    if (left.length) { const r = row(`new:${norm(al.a)}|${squash(al.t)}`.slice(0, 300), null, al.t, al.a); for (const s of left) count(r, s); }
  }
  return [...out.values()];
}
