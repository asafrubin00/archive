import * as XLSX from 'xlsx';
import { Matcher, fillFrom, looksSame, parseAt, sameItem, slug, titleKey } from './logic';
import { blankItem, KINDS, type Kind, type MediaData, type MediaItem, type MediaList, type MediaListItem, type MediaLog } from './types';

/*
 * Reads your own files: the Movies, TV Series and Games trackers, a Letterboxd export (zip or its CSVs), and a prepared
 * history file (JSON) from Serializd and Backloggd. Nothing here saves anything: it works out what would change.
 */
type Row = Record<string, unknown>;
export interface Incoming { item: MediaItem; source: string }
export interface Parsed {
  items: Incoming[];
  log: { kind: Kind; title: string; year: number | null; date: string; rating: number | null; note: string | null; again: boolean }[];
  lists: { kind: Kind; name: string; description: string | null; ranked: boolean; entries: { title: string; year: number | null }[] }[];
  notes: string[];
}
export const emptyParsed = (): Parsed => ({ items: [], log: [], lists: [], notes: [] });

const text = (v: unknown): string | null => { const s = v == null ? '' : String(v).trim(); return s || null; };
const num = (v: unknown): number | null => { if (v == null || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
const stars = (v: unknown): number | null => { const n = num(v); return n && n >= 0.5 && n <= 5 ? Math.round(n * 2) / 2 : null; };
const yearOf = (v: unknown): number | null => { const n = num(v); return n && n > 1850 && n < 2200 ? Math.trunc(n) : null; };
export function sheetDate(v: unknown): string | null {
  if (typeof v === 'number') {
    const p = XLSX.SSF.parse_date_code(v);
    return p && p.y > 1850 ? `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}` : null;
  }
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v ?? '')); return m ? m[1] : null;
}

function movieRow(r: Row): MediaItem | null {
  const title = text(r.Title); if (!title) return null;
  const rating = stars(r.Rating); const date = sheetDate(r['Release Date']);
  return blankItem('movie', '', { title, date, year: yearOf(r.Year) ?? (date ? Number(date.slice(0, 4)) : null), rating, status: text(r.Status) ?? (rating ? 'Watched' : null),
    creator: text(r.Director), franchise: text(r.Franchise), studio: text(r.Studio) });
}
function showRow(r: Row): MediaItem | null {
  const title = text(r.Title); if (!title) return null;
  const date = sheetDate(r['First Aired']); const at = parseAt(text(r.Progress));
  return blankItem('tv', '', { title, date, year: yearOf(r.Year) ?? (date ? Number(date.slice(0, 4)) : null), status: text(r['Watching Status']),
    rating: stars(r['Rating (Final)']), rating_so_far: stars(r['Rating (As Of)']), studio: text(r.Network), franchise: text(r.Universe), genres: text(r.Genre) ? [text(r.Genre)!] : [],
    ext: { ...(at ? { at: text(r.Progress)!.toUpperCase() } : {}), ...(num(r['No. of Seasons']) ? { season_count: num(r['No. of Seasons']) } : {}),
      ...(text(r['Show Status']) ? { show_status: text(r['Show Status']) } : {}), ...(sheetDate(r['Last Aired']) ? { last_aired: sheetDate(r['Last Aired']) } : {}) } });
}
function gameRow(r: Row): MediaItem | null {
  const title = text(r.Title); if (!title) return null;
  const date = sheetDate(r['Release Date']); const rating = stars(r.Rating);
  return blankItem('game', '', { title, date, year: yearOf(r.Year) ?? (date ? Number(date.slice(0, 4)) : null), status: text(r.Status) ?? (rating ? 'Played' : null), rating, studio: text(r.Studio), franchise: text(r.Series), notes: text(r.Notes) });
}

export function parseWorkbook(buf: ArrayBuffer | Uint8Array, name: string): Parsed {
  const wb = XLSX.read(buf, { type: 'array', cellDates: false }); const out = emptyParsed();
  for (const sn of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<Row>(wb.Sheets[sn], { raw: true, defval: null }); if (!rows.length) continue;
    const has = (...k: string[]) => k.every((x) => x in rows[0]);
    const make = !has('Title') ? null : has('Watching Status') ? showRow : has('Director') ? movieRow : has('Studio') && has('Status') ? gameRow : null;
    if (!make) { if (!/pivot|watchlist/i.test(sn)) out.notes.push(`${name}: sheet “${sn}” isn't one of your trackers, so it was skipped`); continue; }
    for (const r of rows) { const item = make(r); if (item) out.items.push({ item, source: name }); }
  }
  return out;
}

/** A small CSV reader that copes with quotes, commas and line breaks inside fields. */
export function parseCsv(s: string): string[][] {
  const rows: string[][] = []; let row: string[] = []; let cell = ''; let q = false;
  s = s.replace(/^\uFEFF/, '');
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
const table = (rows: string[][]) => rows.slice(1).filter((r) => r.some(Boolean)).map((r) => Object.fromEntries(rows[0].map((h, i) => [h.trim(), r[i] ?? ''])) as Record<string, string>);

/** Letterboxd: the CSV files inside its export, keyed by path ("ratings.csv", "lists/hood.csv"…). */
export function parseLetterboxd(files: Record<string, string>): Parsed {
  const out = emptyParsed(); const films = new Map<string, MediaItem>();
  const film = (r: Record<string, string>) => {
    const title = r.Name?.trim(); if (!title) return null;
    const year = yearOf(r.Year); const k = `${titleKey(title)}|${year}`;
    let f = films.get(k);
    if (!f) { f = blankItem('movie', '', { title, year }); films.set(k, f); }
    return f;
  };
  const read = (name: string) => { const k = Object.keys(files).find((f) => f.toLowerCase() === name || f.toLowerCase().endsWith(`/${name}`) && !/(^|\/)(deleted|orphaned)\//i.test(f)); return k ? table(parseCsv(files[k])) : []; };
  // The film's own page on Letterboxd: only from files where the link is to the film, not to a diary entry
  for (const [name, status] of [['watched.csv', 'Watched'], ['ratings.csv', 'Watched'], ['watchlist.csv', 'Watchlist']] as const) for (const r of read(name)) {
    const f = film(r); if (!f) continue;
    if (r['Letterboxd URI']) f.links = { letterboxd: r['Letterboxd URI'] };
    if (f.status !== 'Watched') f.status = status;
    if (name === 'ratings.csv') f.rating = stars(r.Rating);
  }
  for (const r of read('reviews.csv')) { const f = film(r); if (f && r.Review?.trim()) { f.review = r.Review.trim(); f.status = 'Watched'; } }
  for (const r of read('films.csv')) { const f = film(r); if (f) f.favorite = true; } // likes/films.csv
  for (const r of read('diary.csv')) {
    const f = film(r); const date = r['Watched Date'] || r.Date; if (!f || !date) continue;
    f.status = 'Watched';
    out.log.push({ kind: 'movie', title: f.title, year: f.year, date, rating: stars(r.Rating), note: null, again: /yes/i.test(r.Rewatch ?? '') });
  }
  for (const [path, body] of Object.entries(files)) {
    if (!/(^|\/)lists\/[^/]+\.csv$/i.test(path) || /(^|\/)(deleted|orphaned)\//i.test(path)) continue;
    // A list file opens with a line of its own details, then a blank line, then the films
    const rows = parseCsv(body); const h = rows.findIndex((r) => r[0] === 'Position'); if (h < 0) continue;
    const mh = rows.findIndex((r) => r.includes('Name') && r.includes('Tags')); const meta = mh >= 0 && mh < h ? Object.fromEntries(rows[mh].map((k, i) => [k, rows[mh + 1]?.[i] ?? ''])) : {};
    out.lists.push({ kind: 'movie', name: meta.Name || path.split('/').pop()!.replace(/\.csv$/i, '').replace(/-/g, ' '), description: meta.Description || null, ranked: false,
      entries: table(rows.slice(h)).filter((r) => r.Name).map((r) => { film(r); return { title: r.Name.trim(), year: yearOf(r.Year) }; }) });
  }
  out.items = [...films.values()].map((item) => ({ item, source: 'Letterboxd' }));
  return out;
}

export function unzipText(buf: ArrayBuffer | Uint8Array): Record<string, string> {
  const zip = XLSX.CFB.read(new Uint8Array(buf), { type: 'array' }); const out: Record<string, string> = {};
  zip.FullPaths.forEach((p: string, i: number) => { const f = zip.FileIndex[i]; if (/\.csv$/i.test(p) && f?.content) out[p.replace(/^Root Entry\//, '').replace(/^\//, '')] = new TextDecoder().decode(new Uint8Array(f.content as unknown as ArrayLike<number>)); });
  return out;
}

export interface HistoryFile {
  source: 'history';
  shows: { title: string; tmdb: number; shelf: 'watching' | 'paused' | 'watchlist' | 'dropped' | 'watched'; match?: string }[];
  games: { title: string; cover: string; slug: string; rating: number | null; igdb: number; shelf: 'played' | 'playing' | 'wishlist'; match?: string }[];
  games_dnf: string[];
  // `match`: what your tracker calls it, where the names differ too much to pair up on their own
}
export function parseHistory(j: HistoryFile): Parsed {
  const out = emptyParsed();
  const tv = { watching: 'Watching', paused: 'Intermittent', watchlist: 'Watchlist', dropped: 'DNF', watched: 'Complete' } as const;
  for (const s of j.shows ?? []) out.items.push({ source: 'Serializd', item: blankItem('tv', '', { title: s.match ?? s.title, status: tv[s.shelf], ext: { tmdb_id: s.tmdb } }) });
  const dnf = new Set((j.games_dnf ?? []).map(titleKey)); const seen = new Set<string>();
  for (const g0 of j.games ?? []) {
    // "Doom (2016)": the year is part of the name there
    const m = /^(.*\S)\s*\(((?:19|20)\d{2})\)$/.exec(g0.title); const g = g0.match ? { ...g0, title: g0.match } : m ? { ...g0, title: m[1] } : g0; const year = m ? Number(m[2]) : null;
    const k = titleKey(g.title); seen.add(k); const rating = g.rating ? stars(g.rating / 2) : null;
    out.items.push({ source: 'Backloggd', item: blankItem('game', '', { title: g.title, year, rating, poster_url: `https://images.igdb.com/igdb/image/upload/t_cover_big/${g.cover}.jpg`,
      status: dnf.has(k) ? 'DNF' : g.shelf === 'playing' ? 'Playing' : g.shelf === 'played' || rating ? 'Played' : 'Wishlist',
      links: { backloggd: `https://backloggd.com/games/${g.slug}/` }, ext: { igdb_id: g.igdb, igdb_slug: g.slug } }) });
  }
  for (const t of j.games_dnf ?? []) if (!seen.has(titleKey(t))) out.items.push({ source: 'Backloggd', item: blankItem('game', '', { title: t, status: 'DNF' }) });
  return out;
}

export interface Plan {
  save: MediaItem[]; log: MediaLog[]; lists: MediaList[]; list_items: MediaListItem[];
  counts: { source: string; kind: Kind; read: number; added: number; filled: number; same: number }[];
  differ: { title: string; kind: Kind; year: number | null; field: 'rating' | 'status'; mine: string; theirs: string; site: string }[];
  /** Paired up although the names differ: worth a glance */
  paired: { yours: string; theirs: string; year: number | null; site: string; renamed: boolean }[];
  notes: string[];
}
const SITES = ['Letterboxd', 'Serializd', 'Backloggd'];
/** Works out what importing would do. What you already have always wins: files only add titles and fill in blanks. */
export function planImport(have: MediaData, parsed: Parsed[], sitesWin = false): Plan {
  const plan: Plan = { save: [], log: [], lists: [], list_items: [], counts: [], differ: [], paired: [], notes: parsed.flatMap((p) => p.notes) };
  const before = new Map(have.md_items.map((i) => [i.id, i])); const cur = new Map(before);
  const m = new Matcher(have.md_items); const fromFile = new Map<string, string>();
  const now = new Date().toISOString();
  const place = (item: MediaItem, source: string, known?: MediaItem): MediaItem => {
    let c = plan.counts.find((x) => x.source === source && x.kind === item.kind);
    if (!c) { c = { source, kind: item.kind, read: 0, added: 0, filled: 0, same: 0 }; plan.counts.push(c); }
    c.read++;
    const old = known ? cur.get(known.id)! : m.find(item.kind, item.title, item.year, item.ext);
    if (!old) {
      const base = `${item.kind}-${slug(item.title)}${item.year ? `-${item.year}` : ''}`; let id = base;
      for (let n = 2; cur.has(id); n++) id = `${base}-${n}`;
      const made = { ...item, id, created_at: now, updated_at: now }; cur.set(id, made); m.add(made); fromFile.set(id, source); c.added++;
      return made;
    }
    if (fromFile.get(old.id) === source && source !== 'Letterboxd') plan.notes.push(`${source}: “${item.title}”${item.year ? ` (${item.year})` : ''} is in there twice, so it was kept once`);
    // Watchlist, or no status, gives way to a site that says you've seen it
    const softer = [null, KINDS[item.kind].want, 'Never start']; const patch: Partial<MediaItem> = {};
    if (softer.includes(old.status) && item.status && !softer.includes(item.status) && !before.has(old.id)) patch.status = item.status;
    let next = fillFrom({ ...old, ...patch }, item);
    const mine = old.rating ?? old.rating_so_far; const label = { title: old.title, kind: old.kind, year: old.year, site: source };
    if (mine && item.rating && mine !== item.rating) { plan.differ.push({ ...label, field: 'rating', mine: String(mine), theirs: String(item.rating) }); 
      // `sitesWin` only settles files against each other: a rating already saved here is never replaced
      next = sitesWin && old.rating && !before.has(old.id) ? { ...next, rating: item.rating, ext: { ...next.ext, other_rating: { site: 'Your tracker', rating: mine } } } : { ...next, ext: { ...next.ext, other_rating: { site: SITES.includes(source) ? source : 'Your tracker', rating: item.rating } } };
    }
    if (next.status && item.status && next.status !== item.status && !(item.kind === 'game' && next.status === 'Complete' && item.status === 'Played')) plan.differ.push({ ...label, field: 'status', mine: next.status, theirs: item.status });
    if (known) m.alias(next, item.title);
    if (sameItem(next, old)) c.same++; else { next.updated_at = now; cur.set(old.id, next); m.add(next); c.filled++; }
    return next;
  };
  for (const p of parsed) {
    const loose: Incoming[] = []; const used = new Set<string>();
    for (const x of p.items) {
      const hit = m.find(x.item.kind, x.item.title, x.item.year, x.item.ext);
      if (!hit && x.item.year && SITES.includes(x.source)) loose.push(x); else used.add(place(x.item, x.source).id);
    }
    // Second look at what's left over: a typo or a fuller name, the same year, and only one candidate each way
    const free = loose.length ? [...cur.values()].filter((i) => i.year && !used.has(i.id)) : [];
    const near = (a: MediaItem, b: MediaItem) => (a.kind !== b.kind || Math.abs(a.year! - b.year!) > 1 ? null : looksSame(a.title, b.title));
    const fits = (a: MediaItem, b: MediaItem) => { const n = near(a, b); return n === 'spelling' || (n === 'longer' && a.year === b.year); };
    for (const x of loose) {
      const c = free.filter((f) => fits(f, x.item)); const only = c.length === 1 && loose.filter((o) => fits(c[0], o.item)).length === 1 ? c[0] : undefined;
      if (!only) { place(x.item, x.source); continue; }
      const renamed = near(only, x.item) === 'spelling' && !before.has(only.id);
      plan.paired.push({ yours: only.title, theirs: x.item.title, year: only.year, site: x.source, renamed });
      cur.set(only.id, { ...only, title: renamed ? x.item.title : only.title, ext: { ...only.ext, ...(renamed ? { was: only.title } : { also: x.item.title }) } });
      place(x.item, x.source, only);
    }
    const logs = new Set([...have.md_log, ...plan.log].map((l) => l.id));
    for (const l of p.log) {
      const it = m.find(l.kind, l.title, l.year); if (!it) continue;
      const id = `${it.id}@${l.date}`; if (logs.has(id)) continue; logs.add(id);
      plan.log.push({ id, item_id: it.id, date: l.date, rating: l.rating, note: l.note, again: l.again, created_at: now });
    }
    for (const l of p.lists) {
      if ([...have.md_lists, ...plan.lists].some((x) => x.kind === l.kind && titleKey(x.name) === titleKey(l.name))) { plan.notes.push(`You already have a list called “${l.name}”, so it was left alone`); continue; }
      const id = `list-${l.kind}-${slug(l.name)}`;
      plan.lists.push({ id, kind: l.kind, name: l.name, description: l.description, ranked: l.ranked, created_at: now, updated_at: now });
      l.entries.forEach((e, n) => { const it = m.find(l.kind, e.title, e.year); if (it) plan.list_items.push({ id: `${id}:${it.id}`, list_id: id, item_id: it.id, position: n }); });
    }
  }
  plan.save = [...cur.values()].filter((i) => before.get(i.id) !== i);
  return plan;
}

/** One uploaded file → what's in it. */
export async function readFile(f: { name: string; arrayBuffer(): Promise<ArrayBuffer> }): Promise<Parsed> {
  const buf = await f.arrayBuffer(); const str = () => new TextDecoder().decode(buf);
  if (/\.xlsx?$/i.test(f.name)) return parseWorkbook(buf, f.name.replace(/\.xlsx?$/i, ''));
  if (/\.zip$/i.test(f.name)) { const p = parseLetterboxd(unzipText(buf)); if (!p.items.length) throw new Error(`${f.name} doesn't look like a Letterboxd export`); return p; }
  if (/\.csv$/i.test(f.name)) return parseLetterboxd({ [f.name.toLowerCase()]: str() });
  if (/\.json$/i.test(f.name)) { const j = JSON.parse(str()); if (j.source === 'history') return parseHistory(j); throw new Error(`${f.name} isn't an import file. To restore a backup, use Restore below.`); }
  throw new Error(`Can't read ${f.name}. Use .xlsx, .zip, .csv or .json`);
}
/** Trackers first: they're yours, so they win over the sites. */
export const fileOrder = (name: string) => (/\.xlsx?$/i.test(name) ? 0 : /\.(zip|csv)$/i.test(name) ? 1 : 2);
