import { ext } from '../lib/sources';
import { expandProgress, fillFrom, looksSame, Matcher, titleKey } from './logic';
import { blankItem, type Kind, type MediaItem, type Season } from './types';

/*
 * Where posters and details come from: TMDB for films and TV, IGDB for games (or Steam when IGDB isn't set up).
 * Every result is turned into the same shape, so the rest of the app doesn't care which site it was.
 */
export interface Found { key: string; kind: Kind; title: string; year: number | null; date: string | null; poster_url: string | null; sub?: string; ext: MediaItem['ext'] }

const img = (p?: string | null, size = 'w342') => (p ? `https://image.tmdb.org/t/p/${size}${p}` : null);
const yr = (d?: string | null) => (d ? Number(d.slice(0, 4)) || null : null);
const igdbCover = (id?: string) => (id ? `https://images.igdb.com/igdb/image/upload/t_cover_big/${id}.jpg` : null);
const unix = (n?: number) => (n ? new Date(n * 1000).toISOString().slice(0, 10) : null);
const steamPoster = (id: number) => `https://cdn.cloudflare.steamstatic.com/steam/apps/${id}/library_600x900.jpg`;

let keys: Promise<{ tmdb: boolean; igdb: boolean }> | null = null;
export function mediaKeys(fresh = false) {
  if (!keys || fresh) keys = ext<{ tmdb: boolean; igdb: boolean }>('media', 'status', { t: Date.now() }).catch(() => { keys = null; return { tmdb: false, igdb: false }; });
  return keys;
}

interface TmdbHit { id: number; title?: string; name?: string; release_date?: string; first_air_date?: string; poster_path?: string | null; overview?: string; popularity?: number }
interface TmdbFull extends TmdbHit {
  runtime?: number; genres?: { name: string }[]; production_companies?: { name: string }[]; networks?: { name: string }[]; created_by?: { name: string }[];
  belongs_to_collection?: { name: string } | null; status?: string; last_air_date?: string; number_of_seasons?: number;
  seasons?: { season_number: number; episode_count: number; air_date?: string | null }[]; next_episode_to_air?: { air_date: string; season_number: number; episode_number: number } | null;
  credits?: { cast?: { name: string }[]; crew?: { name: string; job: string }[] }; external_ids?: { imdb_id?: string | null };
}
interface IgdbGame { id: number; name: string; slug: string; first_release_date?: number; summary?: string; cover?: { image_id: string }; genres?: { name: string }[]; platforms?: { abbreviation?: string }[]; franchises?: { name: string }[]; collections?: { name: string }[]; involved_companies?: { developer: boolean; company: { name: string } }[] }
interface SteamApp { success: boolean; data?: { name: string; short_description?: string; developers?: string[]; genres?: { description: string }[]; release_date?: { coming_soon: boolean; date: string } } }

const fromTmdb = (kind: 'movie' | 'tv') => (h: TmdbHit): Found => {
  const date = (kind === 'movie' ? h.release_date : h.first_air_date) || null;
  return { key: `tmdb:${h.id}`, kind, title: h.title ?? h.name ?? '', date, year: yr(date), poster_url: img(h.poster_path), sub: h.overview, ext: { tmdb_id: h.id } };
};
const fromIgdb = (g: IgdbGame): Found => ({ key: `igdb:${g.id}`, kind: 'game', title: g.name, date: unix(g.first_release_date), year: yr(unix(g.first_release_date)), poster_url: igdbCover(g.cover?.image_id), sub: g.summary, ext: { igdb_id: g.id, igdb_slug: g.slug } });

export async function search(kind: Kind, q: string, year?: number | null): Promise<Found[]> {
  if (kind !== 'game') {
    const r = await ext<{ results: TmdbHit[] }>('tmdb', `3/search/${kind}`, { query: q, ...(year ? { [kind === 'movie' ? 'primary_release_year' : 'first_air_date_year']: year } : {}) });
    return r.results.map(fromTmdb(kind));
  }
  if ((await mediaKeys()).igdb) return (await ext<IgdbGame[]>('igdb', 'search', { q })).map(fromIgdb);
  const r = await ext<{ items?: { id: number; name: string; type?: string }[] }>('steam', 'api/storesearch', { term: q, l: 'english', cc: 'GB' });
  return (r.items ?? []).map((g) => ({ key: `steam:${g.id}`, kind: 'game' as const, title: g.name, date: null, year: null, poster_url: steamPoster(g.id), sub: 'Steam', ext: { steam_id: g.id } }));
}

const SHOW_STATUS: Record<string, string> = { Ended: 'Complete', Canceled: 'Cancelled', 'Returning Series': 'Ongoing', 'In Production': 'Ongoing', Planned: 'Ongoing', Pilot: 'Ongoing' };
/** Full details for something already matched, as a partial item. Only the site's own facts, never your ratings or notes. */
export async function details(kind: Kind, e: MediaItem['ext']): Promise<Partial<MediaItem> | null> {
  const fetched_at = new Date().toISOString();
  if (kind !== 'game') {
    if (!e.tmdb_id) return null;
    const d = await ext<TmdbFull>('tmdb', `3/${kind}/${e.tmdb_id}`, { append_to_response: 'credits,external_ids' });
    const date = (kind === 'movie' ? d.release_date : d.first_air_date) || null; const imdb = d.external_ids?.imdb_id ?? undefined;
    const seasons: Season[] | undefined = d.seasons?.map((s) => ({ n: s.season_number, episodes: s.episode_count, year: yr(s.air_date) }));
    return {
      title: d.title ?? d.name, date, year: yr(date), poster_url: img(d.poster_path), genres: (d.genres ?? []).map((g) => g.name),
      creator: (kind === 'movie' ? (d.credits?.crew ?? []).filter((c) => c.job === 'Director').map((c) => c.name) : (d.created_by ?? []).map((c) => c.name)).join(' & ') || null,
      studio: (kind === 'movie' ? d.production_companies : d.networks)?.[0]?.name ?? null,
      links: { tmdb: `https://www.themoviedb.org/${kind}/${d.id}`, ...(imdb ? { imdb: `https://www.imdb.com/title/${imdb}/` } : {}) },
      ext: { tmdb_id: d.id, imdb_id: imdb, overview: d.overview, cast: (d.credits?.cast ?? []).slice(0, 8).map((c) => c.name), fetched_at,
        ...(kind === 'movie' ? { runtime: d.runtime, collection: d.belongs_to_collection?.name } : {
          seasons, season_count: d.number_of_seasons, last_aired: d.last_air_date ?? null, show_status: SHOW_STATUS[d.status ?? ''] ?? null,
          next_episode: d.next_episode_to_air ? { date: d.next_episode_to_air.air_date, season: d.next_episode_to_air.season_number, episode: d.next_episode_to_air.episode_number } : null }) },
    };
  }
  if (e.igdb_id && (await mediaKeys()).igdb) {
    const [g] = await ext<IgdbGame[]>('igdb', 'games', { ids: e.igdb_id }); if (!g) return null;
    const date = unix(g.first_release_date);
    return { title: g.name, date, year: yr(date), poster_url: igdbCover(g.cover?.image_id), genres: (g.genres ?? []).map((x) => x.name),
      studio: g.involved_companies?.find((c) => c.developer)?.company.name ?? null, franchise: g.franchises?.[0]?.name ?? g.collections?.[0]?.name ?? null,
      links: { igdb: `https://www.igdb.com/games/${g.slug}` }, ext: { igdb_id: g.id, igdb_slug: g.slug, overview: g.summary, platforms: (g.platforms ?? []).flatMap((p) => p.abbreviation ?? []), fetched_at } };
  }
  if (e.steam_id) {
    const r = await ext<Record<string, SteamApp>>('steam', 'api/appdetails', { appids: e.steam_id, l: 'english', cc: 'GB' }); const d = r[e.steam_id]?.data; if (!d) return null;
    const t = d.release_date && !d.release_date.coming_soon ? new Date(`${d.release_date.date} 12:00 UTC`) : null; const date = t && !Number.isNaN(t.getTime()) ? t.toISOString().slice(0, 10) : null;
    return { title: d.name, date, year: yr(date), poster_url: steamPoster(e.steam_id), genres: (d.genres ?? []).map((g) => g.description), studio: d.developers?.[0] ?? null,
      links: { steam: `https://store.steampowered.com/app/${e.steam_id}/` }, ext: { steam_id: e.steam_id, overview: d.short_description, fetched_at } };
  }
  return null;
}

export interface Episode { n: number; title: string; date: string | null }
const seasonCache = new Map<string, Promise<Episode[]>>();
/** Episode names for one season, fetched when you open it and not stored. */
export function seasonEpisodes(tmdb: number, season: number): Promise<Episode[]> {
  const k = `${tmdb}:${season}`; let p = seasonCache.get(k);
  if (!p) {
    p = ext<{ episodes?: { episode_number: number; name: string; air_date?: string | null }[] }>('tmdb', `3/tv/${tmdb}/season/${season}`).then((r) => (r.episodes ?? []).map((e) => ({ n: e.episode_number, title: e.name, date: e.air_date ?? null })));
    p.catch(() => seasonCache.delete(k)); seasonCache.set(k, p);
  }
  return p;
}

/** The one result that's certainly this title: same name, and the year within one when both are known. Otherwise null. */
export function certain(hits: Found[], title: string, year: number | null): Found | null {
  let same = hits.filter((h) => titleKey(h.title) === titleKey(title));
  // Not word for word: allow a typo or a fuller name, but then the year has to be exactly right and nothing else may fit
  if (!same.length && year) { same = hits.filter((h) => h.year === year && looksSame(h.title, title)); return same.length === 1 ? same[0] : null; }
  if (!year) return same.length === 1 ? same[0] : null;
  const exact = same.filter((h) => h.year === year); if (exact.length) return exact.length === 1 ? exact[0] : null;
  const near = same.filter((h) => h.year != null && Math.abs(h.year - year) === 1); if (near.length) return near.length === 1 ? near[0] : null;
  return same.length === 1 && same[0].year == null ? same[0] : null;
}

/** Add what a site knows to what you have. Yours is kept; only facts that change over time (seasons, next episode) are refreshed. */
export function withDetails(i: MediaItem, d: Partial<MediaItem>): MediaItem {
  const { title: _t, ext: e = {}, ...rest } = d; void _t;
  const out = fillFrom(i, { ...rest, ext: e });
  const live = ['seasons', 'season_count', 'last_aired', 'show_status', 'next_episode', 'overview', 'cast', 'runtime', 'fetched_at'] as const;
  const ex = { ...out.ext, unsure: undefined } as Record<string, unknown>;
  for (const k of live) if (k in e && (e[k] != null || k === 'next_episode')) ex[k] = e[k];
  // A refreshed picture replaces an old one from the same site, but never one you chose
  const host = (u?: string | null) => u?.split('/')[2];
  const poster = d.poster_url && !i.ext.poster_manual && (!i.poster_url || host(i.poster_url) === host(d.poster_url)) ? d.poster_url : out.poster_url;
  return expandProgress({ ...out, poster_url: poster, ext: JSON.parse(JSON.stringify(ex)) as MediaItem['ext'] });
}

/** Look one item up and return what it should become. `null` = nothing to look up with yet. */
export async function enrich(i: MediaItem): Promise<((cur: MediaItem) => MediaItem) | null> {
  const k = await mediaKeys();
  if (i.kind !== 'game' && !k.tmdb) return null;
  let e = i.ext;
  const known = i.kind === 'game' ? (k.igdb && e.igdb_id) || e.steam_id : e.tmdb_id;
  if (!known) {
    let hit: Found | null = null;
    for (const name of i.ext.also ? [i.ext.also, i.title] : [i.title]) for (const y of i.year && i.kind !== 'game' ? [i.year, null] : [i.year]) hit ??= certain(await search(i.kind, name, y), name, i.year);
    // Steam's search doesn't give years, so a remake can share a name: check the full details before trusting it
    if (hit?.ext.steam_id && i.year) { const d = await details('game', hit.ext); if (!d?.year || Math.abs(d.year - i.year) > 1) hit = null; }
    if (!hit) return (cur) => ({ ...cur, ext: { ...cur.ext, unsure: true, fetched_at: new Date().toISOString() } });
    e = { ...e, ...hit.ext };
  }
  const d = await details(i.kind, e); if (!d) return null;
  return (cur) => withDetails(cur, d);
}
export function newFrom(f: Found, status: string, taken: MediaItem[]): { item: MediaItem; have?: MediaItem } {
  const have = new Matcher(taken).find(f.kind, f.title, f.year, f.ext);
  return { have, item: blankItem(f.kind, crypto.randomUUID(), { title: f.title, date: f.date, year: f.year, poster_url: f.poster_url, status, ext: f.ext }) };
}

// ——— Filling in details in the background ———
export interface QueueState { left: number; done: number; unsure: number; failed: number; running: boolean; last: string; error: string }
let state: QueueState = { left: 0, done: 0, unsure: 0, failed: 0, running: false, last: '', error: '' };
let ids: string[] = []; const subs = new Set<() => void>();
const emit = (p: Partial<QueueState>) => { state = { ...state, ...p }; subs.forEach((f) => f()); };
export const fillQueue = {
  get: () => state, subscribe: (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; },
  stop() { ids = []; emit({ left: 0 }); },
  async start(add: string[], store: { find: (id: string) => MediaItem | undefined; save: (id: string, fn: (i: MediaItem) => MediaItem) => Promise<void> }) {
    const have = new Set(ids); ids.push(...add.filter((x) => !have.has(x)));
    if (state.running) { emit({ left: ids.length }); return; }
    emit({ left: ids.length, done: 0, unsure: 0, failed: 0, running: true, error: '' });
    let inARow = 0;
    // Three at a time, well inside every site's limits
    await Promise.all([0, 1, 2].map(async () => {
      while (ids.length) {
        const id = ids.shift()!; const i = store.find(id); if (!i) { emit({ left: ids.length }); continue; }
        try {
          const fn = await enrich(i);
          if (fn) { const unsure = !!fn(i).ext.unsure; await store.save(id, fn); emit({ unsure: state.unsure + (unsure ? 1 : 0) }); }
          inARow = 0;
        } catch (e) {
          emit({ failed: state.failed + 1, error: (e as Error).message });
          // Something's down or a limit was hit: stop rather than hammer it. Whatever's left can be started again.
          if (++inARow >= 8) ids = [];
        }
        emit({ done: state.done + 1, left: ids.length, last: i.title });
        await new Promise((r) => setTimeout(r, 250));
      }
    }));
    emit({ running: false, left: 0 });
  },
};
/** Details older than this are fetched again (the film database asks for copies to be no older than six months). */
const STALE = 150 * 86400_000, STALE_WATCHING = 5 * 86400_000;
export function dueRefresh(items: MediaItem[]): string[] {
  const age = (i: MediaItem) => Date.now() - new Date(i.ext.fetched_at ?? 0).getTime();
  return items.filter((i) => i.ext.fetched_at && !i.ext.unsure && age(i) > (i.kind === 'tv' && i.status === 'Watching' ? STALE_WATCHING : STALE)).slice(0, 80).map((i) => i.id);
}
export const needsDetails = (i: MediaItem) => !i.ext.fetched_at;
