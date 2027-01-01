import { createStore, get, getMany, set, setMany } from 'idb-keyval';
import type { Track } from './types';

/*
 * Every song, kept on this device for when there is no connection. Online, the app still asks the server for an album's
 * songs as it opens it. The songs are split into 64 parts by album, so opening one album reads one part.
 */
const PARTS = 64, WEEK = 7 * 86_400_000;
const db = typeof indexedDB === 'undefined' ? undefined : createStore('archive-tracks', 'kv');
interface Meta { at: number; full: number; max: string; count: number }
export interface Source { count(): Promise<number>; since(t: string): Promise<Track[]>; all(): Promise<Track[]> }

export const partOf = (release?: string | null) => { let h = 7; for (const c of release ?? '') h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % PARTS; };
export const split = (rows: Track[]) => { const out: Track[][] = Array.from({ length: PARTS }, () => []); for (const t of rows) out[partOf(t.release_id)].push(t); return out; };
export function mergeTracks(old: Track[], changed: Track[]) { const m = new Map(old.map((t) => [t.id, t])); for (const t of changed) m.set(t.id, t); return [...m.values()]; }
const latest = (rows: Track[], from = '') => rows.reduce((m, t) => ((t.updated_at ?? '') > m ? t.updated_at! : m), from);

let memory: Track[] | null = null;
async function everything() { if (!memory) memory = db ? ((await getMany<Track[]>([...Array(PARTS).keys()], db)).flatMap((p) => p ?? [])) : []; return memory; }
export const trackCopyInfo = async () => (db ? await get<Meta>('meta', db).catch(() => undefined) : undefined);

/** Bring the copy up to date: only what changed, or everything once a week and whenever the number of songs doesn't add up. */
export async function syncTracks(src: Source) {
  if (!db) return;
  const meta = await trackCopyInfo(), now = Date.now();
  if (meta && now - meta.full < WEEK) {
    const [count, changed] = await Promise.all([src.count(), src.since(meta.max)]);
    if (changed.length) {
      const parts = split(changed);
      for (let i = 0; i < PARTS; i++) if (parts[i].length) await set(i, mergeTracks((await get<Track[]>(i, db)) ?? [], parts[i]), db);
    }
    memory = null; const have = (await everything()).length; memory = null;
    if (have === count) { await set('meta', { ...meta, at: now, max: latest(changed, meta.max), count }, db); return; }
  }
  const rows = await src.all();
  await setMany(split(rows).map((p, i) => [i, p]), db); memory = null;
  await set('meta', { at: now, full: now, max: latest(rows), count: rows.length }, db);
}

/** The same questions the server answers, from the copy. */
export const trackCopy = {
  async forReleases(ids: string[]) {
    const want = new Set(ids), parts = [...new Set(ids.map(partOf))];
    return db ? (await getMany<Track[]>(parts, db)).flatMap((p) => p ?? []).filter((t) => t.release_id && want.has(t.release_id)) : [];
  },
  async byIds(ids: string[]) { const want = new Set(ids); return (await everything()).filter((t) => want.has(t.id)); },
  async search(q: string, limit: number) { const n = q.toLowerCase(); return (await everything()).filter((t) => t.title.toLowerCase().includes(n)).slice(0, limit); },
};
