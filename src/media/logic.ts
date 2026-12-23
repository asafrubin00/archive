import { KINDS, type Kind, type MediaItem, type Season } from './types';

/** Matching key for titles: ignores case, accents, punctuation, "&"/"and", a leading "The", and roman numerals. */
const ROMAN: Record<string, string> = { ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10' };
export function titleKey(s: string): string {
  const words = s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/['’`]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ');
  if (words.length > 1 && words[0] === 'the') words.shift();
  return words.map((w, i) => (i > 0 && ROMAN[w] ? ROMAN[w] : w)).join(' ');
}
const NUMBERS: Record<string, string> = { one: '1', two: '2', three: '3', four: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9', ten: '10' };
const SMALL = new Set(['a', 'an', 'the', 'and', 'of', 'in', 'to', 'part', 'episode', 'chapter', 'vol', 'volume']);
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next; }
  return row[b.length];
}
const nearWord = (a: string, b: string) => a === b || (!/\d/.test(a + b) && Math.min(a.length, b.length) > 2 && distance(a, b) <= (Math.max(a.length, b.length) > 7 ? 2 : 1));
/**
 * Are these two names for one thing? 'spelling' = the same words, give or take a typo ("Bohemian Rapsody"); 'longer' = one
 * is a fuller version of the other ("Star Wars" / "Star Wars Episode IV: A New Hope"). Only a hint: callers also check the year.
 */
export function looksSame(a: string, b: string): 'spelling' | 'longer' | null {
  const words = (s: string) => titleKey(s).split(' ').map((w) => NUMBERS[w] ?? w); const x = words(a), y = words(b);
  const jx = x.join(''), jy = y.join(''); const digits = (s: string) => s.replace(/\D/g, '');
  if (jx === jy || (digits(jx) === digits(jy) && Math.min(jx.length, jy.length) >= 6 && distance(jx, jy) <= Math.floor(Math.min(jx.length, jy.length) / 12) + 1)) return 'spelling';
  const main = (w: string[]) => w.filter((t) => !SMALL.has(t)); const mx = main(x), my = main(y); if (!mx.length || !my.length) return null;
  const [s, l] = mx.length <= my.length ? [mx, my] : [my, mx]; const rest = [...l]; let hits = 0;
  for (const w of s) { const i = rest.findIndex((t) => nearWord(w, t)); if (i >= 0) { rest.splice(i, 1); hits++; } }
  if (hits === s.length && !rest.length) return 'spelling';
  if (hits === s.length && (s.length >= 2 || s[0].length >= 8)) return 'longer';
  return s.length >= 4 && s.length === l.length && hits === s.length - 1 && !rest.some((t) => /\d/.test(t)) ? 'spelling' : null;
}
export const slug = (s: string) => titleKey(s).replace(/ /g, '-').slice(0, 80) || 'untitled';

/** "S02E06" → { s: 2, e: 6 } */
export function parseAt(s?: string | null): { s: number; e: number } | null {
  const m = /^\s*S(\d{1,3})\s*E(\d{1,4})\s*$/i.exec(s ?? '');
  return m ? { s: Number(m[1]), e: Number(m[2]) } : null;
}
export const fmtAt = (s: number, e: number) => `S${String(s).padStart(2, '0')}E${String(e).padStart(2, '0')}`;

const range = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
/** Every episode up to and including a point, using the show's season lengths. */
export function progressUpTo(seasons: Season[], at: { s: number; e: number }): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  for (const x of seasons) {
    if (x.n < 1) continue;
    if (x.n < at.s) out[x.n] = range(x.episodes);
    else if (x.n === at.s) out[x.n] = range(Math.min(at.e, x.episodes));
  }
  return out;
}
const hasTicks = (i: MediaItem) => Object.values(i.progress).some((e) => e.length > 0);
/** The furthest episode watched. */
export function position(i: MediaItem): { s: number; e: number } | null {
  let best: { s: number; e: number } | null = null;
  for (const [s, eps] of Object.entries(i.progress)) {
    if (!eps.length || Number(s) < 1) continue;
    const c = { s: Number(s), e: Math.max(...eps) };
    if (!best || c.s > best.s) best = c;
  }
  return best ?? parseAt(i.ext.at);
}
/** The first unwatched episode after where you are, or null when there's nothing after it (or season lengths aren't known). */
export function nextEpisode(i: MediaItem): { s: number; e: number } | null {
  const seasons = (i.ext.seasons ?? []).filter((x) => x.n > 0 && x.episodes > 0).sort((a, b) => a.n - b.n);
  const at = position(i);
  if (!seasons.length) return null;
  if (!at) return { s: seasons[0].n, e: 1 };
  const cur = seasons.find((x) => x.n === at.s);
  if (cur && at.e < cur.episodes) return { s: at.s, e: at.e + 1 };
  const nx = seasons.find((x) => x.n > at.s);
  return nx ? { s: nx.n, e: 1 } : null;
}
/** Has this episode gone out yet? Season totals include episodes still to come. */
export function hasAired(i: MediaItem, s: number, e: number, today = new Date().toISOString().slice(0, 10)): boolean {
  const n = i.ext.next_episode;
  if (!n) return true;
  if (n.date <= today) return true;
  return s < n.season || (s === n.season && e < n.episode);
}
export function episodeCounts(i: MediaItem): { seen: number; total: number } {
  const seasons = (i.ext.seasons ?? []).filter((x) => x.n > 0);
  const total = seasons.reduce((n, x) => n + x.episodes, 0);
  const seen = Object.entries(i.progress).reduce((n, [s, e]) => n + (Number(s) > 0 ? new Set(e).size : 0), 0);
  return { seen, total };
}
/** Once season lengths are known, turn "S02E06" (or Complete) into ticked episodes. Leaves existing ticks alone. */
export function expandProgress(i: MediaItem): MediaItem {
  const seasons = i.ext.seasons;
  if (i.kind !== 'tv' || !seasons?.length || hasTicks(i)) return i;
  const at = parseAt(i.ext.at);
  if (at) {
    // Only when the position fits the season lengths; otherwise (sources number seasons differently) keep it as written
    const cur = seasons.find((x) => x.n === at.s);
    if (!cur || cur.episodes < at.e) return i;
    return { ...i, progress: progressUpTo(seasons, at) };
  }
  if (i.status === 'Complete' && !i.ext.at) return { ...i, progress: Object.fromEntries(seasons.filter((x) => x.n > 0).map((x) => [x.n, range(x.episodes)])) };
  return i;
}
export function toggleEpisode(i: MediaItem, s: number, e: number): MediaItem {
  const cur = new Set(i.progress[s] ?? []);
  if (cur.has(e)) cur.delete(e); else cur.add(e);
  const progress: Record<string, number[]> = { ...i.progress, [s]: [...cur].sort((a, b) => a - b) };
  if (!progress[s].length) delete progress[s];
  return afterProgress(i, progress);
}
export function toggleSeason(i: MediaItem, s: number): MediaItem {
  const n = i.ext.seasons?.find((x) => x.n === s)?.episodes ?? 0;
  const aired = range(n).filter((e) => hasAired(i, s, e));
  const full = aired.length > 0 && aired.every((e) => i.progress[s]?.includes(e));
  const progress = { ...i.progress }; if (full) delete progress[s]; else progress[s] = aired;
  return afterProgress(i, progress);
}
/** Mark everything up to here as watched. */
export function watchedTo(i: MediaItem, s: number, e: number): MediaItem {
  const upTo = progressUpTo(i.ext.seasons ?? [], { s, e });
  const progress = { ...i.progress };
  for (const [k, v] of Object.entries(upTo)) progress[k] = [...new Set([...(progress[k] ?? []), ...v])].sort((a, b) => a - b);
  return afterProgress(i, progress);
}
function afterProgress(i: MediaItem, progress: Record<string, number[]>): MediaItem {
  const next: MediaItem = { ...i, progress, ext: { ...i.ext, at: null } };
  // Watching an episode of something you hadn't started moves it to Watching
  if (hasTicks(next) && (!i.status || i.status === 'Watchlist' || i.status === 'Never start')) next.status = 'Watching';
  return next;
}

/** The rating to show: final if there is one, otherwise the one so far. */
export const shownRating = (i: MediaItem) => i.rating ?? i.rating_so_far ?? null;
/** Which rating a click on the stars sets: a show still in progress is rated "so far", everything else is final. */
export const ratingField = (i: MediaItem): 'rating' | 'rating_so_far' => (i.kind === 'tv' && i.rating == null && !['Complete', 'DNF'].includes(i.status ?? '') ? 'rating_so_far' : 'rating');
export function rate(i: MediaItem, v: number | null): MediaItem {
  const next = { ...i, [ratingField(i)]: v };
  // Rating a film or game you hadn't marked means you've seen or played it
  if (v && i.kind !== 'tv' && (!i.status || i.status === KINDS[i.kind].want)) next.status = i.kind === 'movie' ? 'Watched' : 'Played';
  return next;
}
export function setStatus(i: MediaItem, status: string | null): MediaItem {
  const next = { ...i, status };
  if (i.kind === 'tv' && status === 'Complete' && i.rating == null && i.rating_so_far != null) next.rating = i.rating_so_far;
  // Finishing a show ticks everything that has gone out so far
  if (i.kind === 'tv' && status === 'Complete' && i.ext.seasons?.length) {
    next.progress = Object.fromEntries(i.ext.seasons.filter((x) => x.n > 0).map((x): [string, number[]] => [String(x.n), range(x.episodes).filter((e) => hasAired(i, x.n, e))]).filter(([, e]) => e.length));
    next.ext = { ...i.ext, at: null };
  }
  return next;
}
export const isUpcoming = (i: MediaItem, today = new Date().toISOString().slice(0, 10)) => (i.date ? i.date > today : !!i.year && i.year > Number(today.slice(0, 4)));
export const sortDate = (i: MediaItem) => i.date ?? (i.year ? String(i.year) : '');

/** Finds what you already have for a title: same site id first, then same title with the year within one. */
export class Matcher {
  private byExt = new Map<string, MediaItem>();
  private byTitle = new Map<string, MediaItem[]>();
  constructor(items: MediaItem[]) { items.forEach((i) => this.add(i)); }
  add(i: MediaItem) {
    for (const k of ['tmdb_id', 'igdb_id', 'steam_id'] as const) if (i.ext[k]) this.byExt.set(`${i.kind}:${k}:${i.ext[k]}`, i);
    this.alias(i, i.title); if (i.ext.also) this.alias(i, i.ext.also); if (i.ext.was) this.alias(i, i.ext.was);
  }
  /** Also find this one under another name. */
  alias(i: MediaItem, title: string) { const key = `${i.kind}:${titleKey(title)}`; this.byTitle.set(key, [...(this.byTitle.get(key) ?? []).filter((x) => x.id !== i.id), i]); }
  find(kind: Kind, title: string, year: number | null, ext: MediaItem['ext'] = {}): MediaItem | undefined {
    for (const k of ['tmdb_id', 'igdb_id', 'steam_id'] as const) { const hit = ext[k] && this.byExt.get(`${kind}:${k}:${ext[k]}`); if (hit) return hit; }
    const c = (this.byTitle.get(`${kind}:${titleKey(title)}`) ?? [])
      // Two different ids from the same site are two different things, even with the same name
      .filter((x) => !(['tmdb_id', 'igdb_id'] as const).some((k) => ext[k] && x.ext[k] && ext[k] !== x.ext[k]));
    if (!year) return c.length === 1 ? c[0] : undefined;
    return c.find((x) => x.year === year) ?? c.find((x) => x.year != null && Math.abs(x.year - year) === 1) ?? (c.length === 1 && c[0].year == null ? c[0] : undefined);
  }
}

/** Pairs that are probably the same thing twice. */
export function duplicates(items: MediaItem[]): [MediaItem, MediaItem][] {
  const out: [MediaItem, MediaItem][] = []; const seen = new Set<string>();
  const add = (a: MediaItem, b: MediaItem) => {
    const k = [a.id, b.id].sort().join('|');
    if (a.id === b.id || seen.has(k) || a.ext.not_same?.includes(b.id) || b.ext.not_same?.includes(a.id)) return;
    seen.add(k); out.push([a, b]);
  };
  const groups = new Map<string, MediaItem[]>();
  const put = (k: string, i: MediaItem) => { const g = groups.get(k); if (g) g.push(i); else groups.set(k, [i]); };
  for (const i of items) {
    for (const k of ['tmdb_id', 'igdb_id'] as const) if (i.ext[k]) put(`${i.kind}:${k}:${i.ext[k]}`, i);
    put(`${i.kind}:${titleKey(i.title)}:${i.year}`, i);
  }
  for (const g of groups.values()) for (let a = 0; a < g.length; a++) for (let b = a + 1; b < g.length; b++) add(g[a], g[b]);
  // Same year and one title contains the whole of the other ("Star Wars" / "Star Wars: Episode IV - A New Hope")
  const byYear = new Map<string, { i: MediaItem; k: string }[]>();
  for (const i of items) if (i.year) { const k = `${i.kind}:${i.year}`; const e = { i, k: titleKey(i.title) }; const g = byYear.get(k); if (g) g.push(e); else byYear.set(k, [e]); }
  const sameSite = (a: MediaItem, b: MediaItem) => (['tmdb_id', 'igdb_id'] as const).some((k) => a.ext[k] && b.ext[k]);
  for (const g of byYear.values()) for (let a = 0; a < g.length; a++) for (let b = a + 1; b < g.length; b++) {
    const [s, l] = g[a].k.length < g[b].k.length ? [g[a], g[b]] : [g[b], g[a]];
    if (s.k.length >= 4 && !sameSite(s.i, l.i) && (l.k.startsWith(`${s.k} `) || l.k.endsWith(` ${s.k}`))) add(l.i, s.i);
  }
  // Something with no year yet, next to a longer or shorter version of its name ("The Office" / "The Office (US)")
  const none = items.filter((i) => !i.year).map((i) => ({ i, k: titleKey(i.title) })); const all = none.length ? items.map((i) => ({ i, k: titleKey(i.title) })) : [];
  for (const n of none) for (const x of all) {
    if (x.i.kind !== n.i.kind || x.i === n.i || sameSite(x.i, n.i)) continue;
    const [s, l] = n.k.length <= x.k.length ? [n.k, x.k] : [x.k, n.k];
    if (s === l || (s.length >= 4 && l.startsWith(`${s} `) && !/\d/.test(l.slice(s.length)))) add(x.i, n.i);
  }
  return out;
}

const blank = (v: unknown) => v == null || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v as object).length);
/** Fill in what `into` is missing from `from`; nothing already there is changed. */
export function fillFrom(into: MediaItem, from: Partial<MediaItem>): MediaItem {
  const next = { ...into } as Record<string, unknown>;
  for (const k of ['date', 'year', 'status', 'rating', 'rating_so_far', 'review', 'notes', 'poster_url', 'creator', 'studio', 'franchise', 'genres', 'progress'] as const) {
    if (blank(next[k]) && !blank(from[k])) next[k] = from[k];
  }
  // A year on its own shouldn't pick up a full date from a different year
  if (into.year && from.date && !into.date && Number(from.date.slice(0, 4)) !== into.year) next.date = into.date;
  next.favorite = into.favorite || !!from.favorite;
  next.links = { ...(from.links ?? {}), ...into.links };
  const ext = { ...into.ext } as Record<string, unknown>;
  for (const [k, v] of Object.entries(from.ext ?? {})) if (blank(ext[k]) && !blank(v)) ext[k] = v;
  next.ext = ext;
  return next as unknown as MediaItem;
}
export const sameItem = (a: MediaItem, b: MediaItem) => JSON.stringify({ ...a, updated_at: 0 }) === JSON.stringify({ ...b, updated_at: 0 });
