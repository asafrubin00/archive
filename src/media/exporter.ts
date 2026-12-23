import * as XLSX from 'xlsx';
import { fmtAt, position } from './logic';
import { type Kind, type MediaItem } from './types';

/** Your own trackers' columns, in the same order, with the extra things kept here added on the end. */
export function trackerRows(kind: Kind, items: MediaItem[]): (string | number | Date | null)[][] {
  const d = (s?: string | null) => (s ? new Date(`${s}T00:00:00Z`) : null);
  const sorted = [...items].sort((a, b) => (a.date ?? `${a.year ?? 9999}`).localeCompare(b.date ?? `${b.year ?? 9999}`) || a.title.localeCompare(b.title));
  const extra = ['Favourite', 'Review'], more = (i: MediaItem) => [i.favorite ? 'Yes' : null, i.review];
  if (kind === 'movie') return [['Release Date', 'Year', 'Title', 'Rating', 'Director', 'Franchise', 'Studio', 'Status', 'Notes', ...extra],
    ...sorted.map((i) => [d(i.date), i.year, i.title, i.rating, i.creator, i.franchise, i.studio, i.status, i.notes, ...more(i)])];
  if (kind === 'tv') return [['Year', 'Title', 'Progress', 'Watching Status', 'First Aired', 'Last Aired', 'No. of Seasons', 'Show Status', 'Network', 'Genre', 'Universe', 'Rating (As Of)', 'Rating (Final)', 'Notes', ...extra],
    ...sorted.map((i) => { const p = position(i); return [i.year, i.title, p ? fmtAt(p.s, p.e) : i.status === 'Intermittent' ? 'Intermittent' : null, i.status, d(i.date), d(i.ext.last_aired), i.ext.season_count ?? null, i.ext.show_status ?? null, i.studio, i.genres[0] ?? null, i.franchise, i.rating_so_far, i.rating, i.notes, ...more(i)]; })];
  return [['Release Date', 'Year', 'Title', 'Studio', 'Status', 'Rating', 'Notes', 'Series', ...extra], ...sorted.map((i) => [d(i.date), i.year, i.title, i.studio, i.status, i.rating, i.notes, i.franchise, ...more(i)])];
}
export function exportTracker(kind: Kind, items: MediaItem[]) {
  const ws = XLSX.utils.aoa_to_sheet(trackerRows(kind, items), { cellDates: true, dateNF: 'dd mmm yyyy', UTC: true } as XLSX.AOA2SheetOpts);
  ws['!cols'] = (trackerRows(kind, [])[0] as string[]).map((h) => ({ wch: h === 'Title' ? 36 : h === 'Review' || h === 'Notes' ? 40 : Math.max(12, h.length + 2) }));
  if (ws['!ref']) ws['!autofilter'] = { ref: ws['!ref'] };
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, { movie: 'MOVIES', tv: 'TV Series', game: 'Campaign' }[kind]);
  XLSX.writeFile(wb, `${{ movie: 'Movies', tv: 'TV Series', game: 'Games' }[kind]} ${new Date().toISOString().slice(0, 10)}.xlsx`);
}
