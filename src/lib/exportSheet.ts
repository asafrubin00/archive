import * as XLSX from 'xlsx';
import { criticScore } from './critics';
import { adapter } from './db';
import { plainNote } from './noteFormat';
import { releaseArtists, trackArtists, type Index } from './store';
import type { DataSet, Release, Track } from './types';

/*
 * Export to Excel. A preset is a set of sheets; each sheet has a source (albums, upcoming, songs from some types,
 * concerts, lists) and the columns you want, in your order. The default copies the layout of the old Music.xlsx.
 */
export type SheetKind = 'albums' | 'upcoming' | 'leaks' | 'songs' | 'concerts' | 'lists';
export interface SheetConf { kind: SheetKind; on: boolean; name: string; columns: string[] }
export interface Preset { name: string; sheets: SheetConf[] }

const RELEASE_COLS = ['Date', 'Year', 'Decade', 'Type', 'Title', 'Artist', 'Executive Producer', 'Label', 'Rating', 'Favourite', 'Pitchfork', 'Fantano', 'Review', 'Notes', 'Apple Music'];
const TRACK_COLS = ['Disc Number', 'Track Number', 'Track Title', 'Artist', 'Featuring', 'Producers', 'Album Artist', 'Album Title', 'Release Date', 'Year', 'Type', 'Length', 'Rating', 'Favourite'];
const CONCERT_COLS = ['Date', 'Artist', 'Venue', 'Location', 'Tour', 'Support', 'Rating', 'Review'];
const LIST_COLS = ['List', 'Position', 'Item', 'Artist', 'Year', 'Type', 'Rating', 'Note'];
export const COLUMNS: Record<SheetKind, string[]> = { albums: RELEASE_COLS, upcoming: RELEASE_COLS, leaks: TRACK_COLS, songs: TRACK_COLS, concerts: CONCERT_COLS, lists: LIST_COLS };
export const KIND_LABEL: Record<SheetKind, string> = { albums: 'Released albums, EPs, mixtapes…', upcoming: 'Upcoming releases', leaks: 'Songs on leaks and compilations', songs: 'Every song', concerts: 'Concerts', lists: 'Your lists' };
const LEAK_TYPES = ['Leak', 'Leak Compilation', 'Compilation'];

export const DEFAULT_PRESET: Preset = { name: 'Music.xlsx layout', sheets: [
  { kind: 'albums', on: true, name: 'ALBUMS', columns: ['Date', 'Year', 'Decade', 'Type', 'Title', 'Artist', 'Executive Producer', 'Rating'] },
  { kind: 'upcoming', on: true, name: 'UPCOMING', columns: ['Date', 'Year', 'Decade', 'Type', 'Title', 'Artist', 'Executive Producer', 'Rating'] },
  { kind: 'concerts', on: true, name: 'Concerts', columns: CONCERT_COLS },
  { kind: 'leaks', on: true, name: 'Leaks & Compilations', columns: ['Disc Number', 'Track Number', 'Track Title', 'Artist', 'Album Artist', 'Album Title', 'Release Date', 'Year', 'Type'] },
  { kind: 'lists', on: false, name: 'Lists', columns: LIST_COLS },
  { kind: 'songs', on: false, name: 'Songs', columns: ['Track Title', 'Artist', 'Featuring', 'Producers', 'Album Title', 'Year', 'Length', 'Rating'] },
] };

const KEY = 'archive.exportPresets';
export function loadPresets(): Preset[] { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') as Preset[]; } catch { return []; } }
export function savePresets(p: Preset[]) { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* storage full or private */ } }

const asDate = (d?: string | null) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T12:00:00Z`) : d ?? null);
const len = (ms?: number | null) => (ms ? `${Math.floor(ms / 60000)}:${String(Math.round(ms / 1000) % 60).padStart(2, '0')}` : null);
const names = (xs: { name: string }[]) => xs.map((x) => x.name).join('; ') || null;

function releaseRow(ix: Index, r: Release): Record<string, unknown> {
  const a = ix.ann.get(`release:${r.id}`);
  return {
    Date: asDate(r.date), Year: r.year ?? null, Decade: r.year ? `${Math.floor(r.year / 10) * 10}s` : null, Type: r.type, Title: r.title, Artist: r.artist_credit ?? null,
    'Executive Producer': names(releaseArtists(ix, r.id, 'exec_producer')), Label: r.label ?? null, Rating: a?.rating ?? null, Favourite: a?.favorite ? 'Yes' : null,
    Pitchfork: criticScore(ix.scoresByRelease.get(r.id), 'p4k')?.score ?? null, Fantano: criticScore(ix.scoresByRelease.get(r.id), 'drop')?.score ?? null,
    Review: plainNote(a?.review) || null, Notes: a?.notes ?? null, 'Apple Music': r.links.apple ?? null,
  };
}
function trackRow(ix: Index, t: Track): Record<string, unknown> {
  const r = t.release_id ? ix.releases.get(t.release_id) : undefined; const a = ix.ann.get(`track:${t.id}`);
  return {
    'Disc Number': t.disc ?? null, 'Track Number': t.number ?? null, 'Track Title': t.title, Artist: t.artist_credit ?? r?.artist_credit ?? null,
    Featuring: names(trackArtists(ix, t.id, 'featured')), Producers: names(trackArtists(ix, t.id, 'producer')), 'Album Artist': r?.artist_credit ?? null, 'Album Title': r?.title ?? null,
    'Release Date': asDate(r?.date), Year: r?.year ?? null, Type: r?.type ?? null, Length: len(t.duration_ms), Rating: a?.rating ?? null, Favourite: a?.favorite ? 'Yes' : null,
  };
}
const order = (t: Track) => [t.release_id ?? '', String(t.disc ?? 1).padStart(3, '0'), String(t.number ?? 0).padStart(4, '0')].join('|');
const byDate = (x: Release, y: Release) => (x.date ?? `${x.year ?? 0}`).localeCompare(y.date ?? `${y.year ?? 0}`);

export async function buildWorkbook(data: DataSet, ix: Index, preset: Preset, status?: (s: string) => void) {
  const today = new Date().toISOString().slice(0, 10); const thisYear = new Date().getFullYear();
  const upcoming = (r: Release) => (r.date ? r.date > today : !!r.year && r.year > thisYear);
  const wb = XLSX.utils.book_new();
  const on = preset.sheets.filter((s) => s.on && s.columns.length);
  let all: Track[] | null = null;
  for (const sh of on) {
    let rows: Record<string, unknown>[] = [];
    if (sh.kind === 'albums') rows = data.releases.filter((r) => !upcoming(r)).sort(byDate).map((r) => releaseRow(ix, r));
    else if (sh.kind === 'upcoming') rows = data.releases.filter(upcoming).sort(byDate).map((r) => releaseRow(ix, r));
    else if (sh.kind === 'concerts') rows = [...data.concerts].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '')).map((c) => ({ Date: asDate(c.date), Artist: c.artist_credit ?? (c.artist_id ? ix.artists.get(c.artist_id)?.name : null) ?? null, Venue: c.venue ?? null, Location: c.location ?? null, Tour: c.tour ?? null, Support: c.support ?? null, Rating: c.rating ?? null, Review: c.review ?? null }));
    else if (sh.kind === 'lists') rows = data.lists.filter((l) => l.kind !== 'folder').flatMap((l) => (ix.itemsByList.get(l.id) ?? []).slice().sort((a, b) => a.position - b.position).map((it, i) => {
      const r = it.entity_type === 'release' ? ix.releases.get(it.entity_id ?? '') : it.entity_type === 'track' ? ix.releases.get(ix.tracks.get(it.entity_id ?? '')?.release_id ?? '') : undefined;
      const item = it.entity_type === 'release' ? r?.title : it.entity_type === 'track' ? ix.tracks.get(it.entity_id ?? '')?.title : it.entity_type === 'artist' ? ix.artists.get(it.entity_id ?? '')?.name : it.label;
      return { List: l.name, Position: i + 1, Item: item ?? null, Artist: it.entity_type === 'artist' ? null : r?.artist_credit ?? null, Year: r?.year ?? null, Type: it.entity_type === 'release' ? r?.type ?? null : it.entity_type, Rating: it.entity_id ? ix.ann.get(`${it.entity_type}:${it.entity_id}`)?.rating ?? null : null, Note: it.note ?? null };
    }));
    else {
      status?.('Gathering songs…');
      const tracks = sh.kind === 'leaks'
        ? await adapter.tracksForReleases(data.releases.filter((r) => LEAK_TYPES.includes(r.type)).map((r) => r.id))
        : (all ??= await adapter.allTracks());
      const rel = (t: Track) => ix.releases.get(t.release_id ?? '');
      rows = tracks.slice().sort((a, b) => ((rel(a)?.date ?? '') + order(a)).localeCompare((rel(b)?.date ?? '') + order(b))).map((t) => trackRow(ix, t));
    }
    const ws = XLSX.utils.json_to_sheet(rows.map((r) => Object.fromEntries(sh.columns.map((c) => [c, r[c] ?? null]))), { header: sh.columns, cellDates: true, dateNF: 'yyyy-mm-dd' });
    ws['!cols'] = sh.columns.map((c) => ({ wch: Math.min(48, Math.max(c.length + 2, ...rows.slice(0, 300).map((r) => String(r[c] ?? '').length + 1))) }));
    ws['!autofilter'] = { ref: ws['!ref'] ?? 'A1' };
    XLSX.utils.book_append_sheet(wb, ws, sh.name.slice(0, 31).replace(/[\\/?*[\]:]/g, ' ') || sh.kind);
  }
  return wb;
}

export async function exportWorkbook(data: DataSet, ix: Index, preset: Preset, status?: (s: string) => void) {
  const wb = await buildWorkbook(data, ix, preset, status);
  XLSX.writeFile(wb, `archive-music-${new Date().toISOString().slice(0, 10)}.xlsx`, { cellDates: true });
}
