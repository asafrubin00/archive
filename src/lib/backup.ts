import { createStore, get, set } from 'idb-keyval';
import { adapter, supabase } from './db';
import type { DataSet } from './types';
import { mediaAdapter } from '../media/db';

// Backups: one file with everything (music, books, movies, TV and games). In Chrome on a computer it saves straight into a folder you
// pick once; elsewhere it downloads as usual. A separate copy is also saved to the cloud every night (api/backup.ts).

export const BOOK_TABLES = ['bk_books', 'bk_authors', 'bk_book_authors', 'bk_series', 'bk_tags', 'bk_book_tags', 'bk_lists', 'bk_list_items',
  'bk_reading_state', 'bk_annotations', 'bk_fields', 'bk_settings', 'bk_cache'];
const LAST = 'archive.lastBackup';
const store = typeof indexedDB === 'undefined' ? undefined : createStore('archive-backup', 'kv');

type Dir = FileSystemDirectoryHandle & {
  queryPermission(o: { mode: 'readwrite' }): Promise<PermissionState>;
  requestPermission(o: { mode: 'readwrite' }): Promise<PermissionState>;
};
type PickerWindow = Window & { showDirectoryPicker?: (o?: { id?: string; mode?: 'readwrite' }) => Promise<Dir> };

export const canSaveToFolder = () => typeof (window as PickerWindow).showDirectoryPicker === 'function';
export function lastBackup(): string | null { try { return localStorage.getItem(LAST); } catch { return null; } }
export async function backupFolderName(): Promise<string | null> { try { return store ? ((await get<Dir>('dir', store))?.name ?? null) : null; } catch { return null; } }

async function bookTables() {
  if (!supabase) return {};
  const out: Record<string, unknown[]> = {};
  await Promise.all(BOOK_TABLES.map(async (t) => {
    const rows: unknown[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase!.from(t).select('*').order('id').range(from, from + 999);
      if (error || !data) break;
      rows.push(...data); if (data.length < 1000) break;
    }
    out[t] = rows;
  }));
  return out;
}

export async function buildBackup(data: DataSet): Promise<Blob> {
  const [tracks, books, media] = await Promise.all([adapter.allTracks().catch(() => data.tracks), bookTables(), mediaAdapter.loadAll()]);
  return new Blob([JSON.stringify({ app: 'archive', version: 2, exported: new Date().toISOString(), data: { ...data, tracks }, books, media })], { type: 'application/json' });
}

export async function chooseFolder(): Promise<string | null> {
  const w = window as PickerWindow;
  if (!w.showDirectoryPicker || !store) return null;
  const dir = await w.showDirectoryPicker({ id: 'archive-backups', mode: 'readwrite' });
  await set('dir', dir, store);
  return dir.name;
}

/** Makes a backup. Returns where it went. */
export async function backupNow(data: DataSet): Promise<string> {
  // Chrome only allows the folder picker and permission prompt straight after a click, so sort the folder out FIRST,
  // before the slow part (gathering every table)
  let dir: Dir | undefined;
  if (canSaveToFolder() && store) {
    dir = await get<Dir>('dir', store).catch(() => undefined);
    try {
      if (!dir) { await chooseFolder(); dir = await get<Dir>('dir', store); }
      if (dir && (await dir.queryPermission({ mode: 'readwrite' })) !== 'granted' && (await dir.requestPermission({ mode: 'readwrite' })) !== 'granted') dir = undefined;
    } catch (e) { if ((e as Error).name === 'AbortError') throw e; dir = undefined; }
  }
  const blob = await buildBackup(data);
  const name = `archive-backup-${new Date().toISOString().slice(0, 10)}.json`;
  let where = 'Downloads';
  if (dir) {
    const fh = await dir.getFileHandle(name, { create: true });
    const w = await fh.createWritable(); await w.write(blob); await w.close();
    where = dir.name;
  } else {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  try { localStorage.setItem(LAST, new Date().toISOString()); } catch { /* private mode */ }
  return where;
}
