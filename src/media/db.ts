import { createStore, get, set } from 'idb-keyval';
import { signedIn, supabase } from '../lib/db';
import { emptyMedia, MEDIA_TABLES, type MediaData, type MediaTable, type MediaTables } from './types';

/** True when the database doesn't have the Movies/TV/Games tables yet (supabase/006-media.sql hasn't been run). */
export class NotSetUp extends Error { constructor() { super('Movies, TV and Games need a one-time database update: run supabase/006-media.sql'); } }
const notThere = (e: { code?: string; message: string }) => /PGRST205|42P01|schema cache|does not exist/i.test(`${e.code} ${e.message}`);

export interface MediaAdapter {
  loadAll(): Promise<MediaData>;
  upsert<T extends MediaTable>(table: T, rows: MediaTables[T][]): Promise<void>;
  remove(table: MediaTable, ids: string[]): Promise<void>;
}
const CHUNK = 500;
const clean = <T,>(r: T & { owner?: string }): T => { const { owner: _o, ...rest } = r; void _o; return rest as T; };

export async function loadCloud(strict: boolean): Promise<MediaData> {
  await signedIn();
  const out = emptyMedia();
  await Promise.all(MEDIA_TABLES.map(async (t) => {
    const rows: unknown[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await supabase!.from(t).select('*').order('id').range(from, from + 999);
      if (error) { if (notThere(error)) { if (strict) throw new NotSetUp(); break; } throw new Error(`Loading ${t}: ${error.message}`); }
      rows.push(...data.map((r) => clean(r))); if (data.length < 1000) break;
    }
    (out as Record<string, unknown[]>)[t] = rows;
  }));
  return out;
}
const cloud: MediaAdapter = {
  loadAll: () => loadCloud(false),
  async upsert(table, rows) {
    await signedIn();
    for (let i = 0; i < rows.length; i += CHUNK) {
      const { error } = await supabase!.from(table).upsert(rows.slice(i, i + CHUNK) as never[], { onConflict: 'owner,id' });
      if (error) throw notThere(error) ? new NotSetUp() : new Error(error.message);
    }
  },
  async remove(table, ids) {
    await signedIn();
    // Ids go in the web address, so keep each request short
    for (let i = 0; i < ids.length; i += 100) {
      const { error } = await supabase!.from(table).delete().in('id', ids.slice(i, i + 100));
      if (error) throw new Error(error.message);
    }
  },
};

// No Supabase: everything lives in this browser
const kv = typeof indexedDB === 'undefined' ? undefined : createStore('archive-media', 'kv');
const readLocal = async (k: string): Promise<MediaData> => ({ ...emptyMedia(), ...((kv && (await get(k, kv))) ?? {}) });
let chain: Promise<unknown> = Promise.resolve();
const editLocal = (fn: (d: MediaData) => void) => { const p = chain.then(async () => { const d = await readLocal('local'); fn(d); if (kv) await set('local', d, kv); }); chain = p.catch(() => undefined); return p; };
const local: MediaAdapter = {
  loadAll: async () => { await chain; return readLocal('local'); },
  upsert: (table, rows) => editLocal((d) => { const m = new Map((d[table] as { id: string }[]).map((r) => [r.id, r])); for (const r of rows as { id: string }[]) m.set(r.id, r); (d as Record<string, unknown[]>)[table] = [...m.values()]; }),
  remove: (table, ids) => editLocal((d) => { const drop = new Set(ids); (d as Record<string, unknown[]>)[table] = (d[table] as { id: string }[]).filter((r) => !drop.has(r.id)); }),
};
export const mediaAdapter: MediaAdapter = supabase ? cloud : local;

// The copy kept on this device, so pages open instantly and still show without a connection
export async function loadCachedMedia(): Promise<MediaData | null> { try { return kv ? ((await get<MediaData>('cache', kv)) ?? null) : null; } catch { return null; } }
let timer: number | undefined;
export function saveCachedMedia(d: MediaData) { if (!kv || !supabase) return; window.clearTimeout(timer); timer = window.setTimeout(() => { set('cache', d, kv).catch(() => undefined); }, 1500); }
