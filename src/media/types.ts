export type Kind = 'movie' | 'tv' | 'game';
export interface Season { n: number; episodes: number; year?: number | null }
export interface Ext {
  tmdb_id?: number; igdb_id?: number; steam_id?: number; imdb_id?: string; igdb_slug?: string;
  overview?: string; runtime?: number | null; cast?: string[]; collection?: string; platforms?: string[];
  /** TV */
  seasons?: Season[]; season_count?: number | null; last_aired?: string | null; show_status?: string | null;
  next_episode?: { date: string; season: number; episode: number } | null;
  /** Where you were up to ("S02E06"), until the season lengths are known and it turns into ticks */
  at?: string | null;
  fetched_at?: string;
  /** Looked up but not certain which one it is: pick by hand */
  unsure?: boolean;
  poster_manual?: boolean;
  /** What another site had as your rating, when it differs from yours here */
  other_rating?: { site: string; rating: number };
  /** What another site calls it, when that differs from your title: used to look it up */
  also?: string;
  /** How your tracker spelt it before the spelling was corrected, so importing the tracker again still finds it */
  was?: string;
  /** Ids of items you've said are not the same as this one */
  not_same?: string[];
}
export interface MediaItem {
  id: string; kind: Kind; title: string; date: string | null; year: number | null; status: string | null;
  rating: number | null; rating_so_far: number | null; favorite: boolean; review: string | null; notes: string | null;
  poster_url: string | null; creator: string | null; studio: string | null; franchise: string | null; genres: string[];
  progress: Record<string, number[]>; links: Record<string, string>; ext: Ext; created_at: string; updated_at: string;
}
export interface MediaLog { id: string; item_id: string; date: string; rating: number | null; note: string | null; again: boolean; created_at: string }
export interface MediaList { id: string; kind: Kind; name: string; description: string | null; ranked: boolean; created_at: string; updated_at: string }
export interface MediaListItem { id: string; list_id: string; item_id: string; position: number }

export interface MediaTables { md_items: MediaItem; md_log: MediaLog; md_lists: MediaList; md_list_items: MediaListItem }
export type MediaTable = keyof MediaTables;
export type MediaData = { [T in MediaTable]: MediaTables[T][] };
export const MEDIA_TABLES: MediaTable[] = ['md_items', 'md_log', 'md_lists', 'md_list_items'];
export const emptyMedia = (): MediaData => ({ md_items: [], md_log: [], md_lists: [], md_list_items: [] });

/** Everything that differs between the three sections, in one place. */
export interface KindInfo {
  kind: Kind; path: string; label: string; one: string; many: string;
  statuses: string[]; done: string; want: string; active?: string; none: string;
  creator: string | null; studio: string; franchise: string;
  /** "watched" / "played" */
  verb: string;
}
export const KINDS: Record<Kind, KindInfo> = {
  movie: { kind: 'movie', path: '/movies', label: 'Movies', one: 'movie', many: 'movies', statuses: ['Watched', 'Watchlist', 'DNF'], done: 'Watched', want: 'Watchlist', none: 'Not seen',
    creator: 'Director', studio: 'Studio', franchise: 'Franchise', verb: 'watched' },
  tv: { kind: 'tv', path: '/tv', label: 'TV', one: 'show', many: 'shows', statuses: ['Watching', 'Complete', 'Watchlist', 'Intermittent', 'DNF', 'Never start'], done: 'Complete', want: 'Watchlist', active: 'Watching', none: 'No status',
    creator: 'Creator', studio: 'Network', franchise: 'Universe', verb: 'watched' },
  game: { kind: 'game', path: '/games', label: 'Games', one: 'game', many: 'games', statuses: ['Playing', 'Complete', 'Played', 'Wishlist', 'DNF'], done: 'Complete', want: 'Wishlist', active: 'Playing', none: 'Not played',
    creator: null, studio: 'Studio', franchise: 'Series', verb: 'played' },
};
export const KIND_LIST: Kind[] = ['movie', 'tv', 'game'];
export const kindFromPath = (p: string): Kind | null => KIND_LIST.find((k) => p === KINDS[k].path || p.startsWith(`${KINDS[k].path}/`)) ?? null;
export const itemPath = (i: Pick<MediaItem, 'kind' | 'id'>) => `${KINDS[i.kind].path}/item/${encodeURIComponent(i.id)}`;

export function blankItem(kind: Kind, id: string, patch: Partial<MediaItem> = {}): MediaItem {
  const t = new Date().toISOString();
  return { id, kind, title: '', date: null, year: null, status: null, rating: null, rating_so_far: null, favorite: false, review: null, notes: null,
    poster_url: null, creator: null, studio: null, franchise: null, genres: [], progress: {}, links: {}, ext: {}, created_at: t, updated_at: t, ...patch };
}

export const plural = (s: string) => (s === 'Series' ? s : /[^aeiou]y$/.test(s) ? `${s.slice(0, -1)}ies` : `${s}s`);
export const browseLinks = (kind: Kind): [string, string][] => { const k = KINDS[kind]; return [...(k.creator ? [[`${k.path}/browse/creator`, plural(k.creator)] as [string, string]] : []), [`${k.path}/browse/franchise`, plural(k.franchise)], [`${k.path}/browse/studio`, plural(k.studio)]]; };
