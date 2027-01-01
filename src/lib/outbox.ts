import { useSyncExternalStore } from 'react';
import { createStore, del, delMany, entries, promisifyRequest, set } from 'idb-keyval';
import { unreachable } from './online';
import { editedSince, mergeRow, withField, type Clash, type Row } from './joinRows';
export type { Row };

/*
 * Changes made without a connection. They stay on this device, one per row, and go to the database once it can be
 * reached. Each remembers the row as it was before the first change, so edits made elsewhere meanwhile are kept.
 */
export interface Waiting { key: string; table: string; id: string; row: Row | null; base: Row | null; at: number; problem?: string }
export interface Remote { read(table: string, ids: string[]): Promise<Row[]>; save(table: string, rows: Row[]): Promise<void>; remove(table: string, ids: string[]): Promise<void> }

const box = typeof indexedDB === 'undefined' ? undefined : createStore('archive-outbox', 'kv');
const clashBox = typeof indexedDB === 'undefined' ? undefined : createStore('archive-clashes', 'kv');
const all = async () => (box ? (await entries<string, Waiting>(box)).map(([, v]) => v).sort((a, b) => a.at - b.at) : []);

/** Change one entry in a single step, so nothing can slip in between reading and writing. Returning null removes it. */
const edit = (key: string, fn: (had: Waiting | undefined) => Waiting | null | undefined) => box!('readwrite', (s) => {
  const ask = s.get(key); ask.onsuccess = () => { const next = fn(ask.result as Waiting | undefined); if (next) s.put(next, key); else s.delete(key); };
  return promisifyRequest(s.transaction);
});

let state: { waiting: number; clashes: Clash[]; refused: Waiting[] } = { waiting: 0, clashes: [], refused: [] };
const heard = new Set<() => void>();
async function tell() { const w = await all(); state = { waiting: w.length, clashes: clashBox ? (await entries<string, Clash>(clashBox)).map(([, v]) => v).sort((a, b) => a.at - b.at) : [], refused: w.filter((x) => x.problem) }; heard.forEach((f) => f()); }
export const useOutbox = () => useSyncExternalStore((f) => { heard.add(f); if (heard.size === 1) void tell(); return () => { heard.delete(f); }; }, () => state);
export const waitingCount = async () => (await all()).length;

/** What a row's entry becomes when it is changed again before it was sent; null means nothing is left to send. */
export function combine(had: Waiting | undefined, next: Waiting): Waiting | null {
  const base = had ? had.base : next.base;
  return !next.row && !base ? null : { ...next, base };
}
async function keep(list: Waiting[]) {
  for (const w of list) await edit(w.key, (had) => combine(had, w));
  await tell();
}
const entry = (table: string, id: string, row: Row | null, base: Row | null): Waiting => ({ key: `${table} ${id}`, table, id, row, base, at: Date.now() });

/** Save or delete rows: in the database when it can be reached, otherwise here until it can. `before` is the rows as they were. */
export async function write(remote: Remote, table: string, change: { save?: Row[]; drop?: string[] }, before: Map<string, Row>) {
  const queue = () => keep([...(change.save ?? []).map((r) => entry(table, r.id, r, before.get(r.id) ?? null)), ...(change.drop ?? []).map((id) => entry(table, id, null, before.get(id) ?? { id }))]);
  // Something is still waiting: join the queue, so changes arrive in the order they were made
  if (box && (await waitingCount())) { await queue(); void flush(remote); return; }
  try { if (change.save?.length) await remote.save(table, change.save); if (change.drop?.length) await remote.remove(table, change.drop); }
  catch (e) { if (box && unreachable(e)) await queue(); else throw e; }
}

/** Lay the changes still waiting over rows that came from the database or the copy on this device. */
export async function overlay<T extends object>(data: T): Promise<T> {
  const w = await all(); if (!w.length) return data;
  const out = { ...data } as Record<string, Row[]>;
  for (const t of new Set(w.map((x) => x.table))) if (out[t]) out[t] = lay(out[t], w.filter((x) => x.table === t));
  return out as T;
}
export function lay(rows: Row[], waiting: Waiting[], add: (r: Row) => boolean = () => true): Row[] {
  const m = new Map(rows.map((r) => [r.id, r]));
  for (const w of waiting) { if (!w.row) m.delete(w.id); else if (m.has(w.id) || add(w.row)) m.set(w.id, w.row); }
  return [...m.values()];
}
export const overlayRows = async <T extends object>(table: string, rows: T[], add: (r: T) => boolean) => lay(rows as unknown as Row[], (await all()).filter((w) => w.table === table), add as unknown as (r: Row) => boolean) as unknown as T[];

/** Fired after waiting changes reached the database, so the pages fetch the joined result. */
export const SENT = 'archive-sent';
export interface Sent { sent: number; clashes: number; kept: number }
/** Send one table's waiting changes. Returns the clashes found and how many deletions were not carried out. */
export async function settle(remote: Remote, table: string, list: Waiting[]) {
  const now = new Map((await remote.read(table, list.map((w) => w.id))).map((r) => [r.id, r]));
  const save: Row[] = [], remove: string[] = [], clashes: Clash[] = []; let kept = 0;
  for (const w of list) {
    const theirs = now.get(w.id) ?? null;
    if (w.row) { const r = mergeRow(w.base, w.row, theirs); save.push('updated_at' in r.row ? { ...r.row, updated_at: new Date().toISOString() } : r.row); for (const c of r.clashes) clashes.push({ ...c, key: `${w.key} ${c.path.join('.')}`, table, id: w.id, at: Date.now() }); }
    else if (theirs) { if (w.base && Object.keys(w.base).length > 1 && editedSince(w.base, theirs)) kept++; else remove.push(w.id); }
  }
  return { save, remove, clashes, kept };
}

let going: Promise<Sent> | null = null;
export const flush = (remote: Remote) => (going ??= (navigator.locks ? navigator.locks.request('archive-outbox', () => send(remote)) as Promise<Sent> : send(remote)).finally(() => { going = null; }));
async function send(remote: Remote): Promise<Sent> {
  const total: Sent = { sent: 0, clashes: 0, kept: 0 }; if (!box || !navigator.onLine) return total;
  const list = await all(); if (!list.length) return total;
  const part = async (table: string, some: Waiting[]) => {
    const s = await settle(remote, table, some);
    // Your version of a clash is written down before the row is sent, so it can't be lost in between
    for (const c of s.clashes) await set(c.key, c, clashBox!);
    if (s.save.length) await remote.save(table, s.save);
    if (s.remove.length) await remote.remove(table, s.remove);
    const saved = new Map(s.save.map((r) => [r.id, r]));
    for (const w of some) {
      // Changed again while it was being sent: that newer change stays, starting from what was just saved
      await edit(w.key, (cur) => (!cur || unchanged(cur, w) ? null : combine(undefined, { ...cur, base: saved.get(w.id) ?? null })));
    }
    total.sent += some.length; total.clashes += s.clashes.length; total.kept += s.kept;
  };
  try {
    for (const table of new Set(list.map((w) => w.table))) {
      const mine = list.filter((w) => w.table === table);
      for (let i = 0; i < mine.length; i += 100) {
        const some = mine.slice(i, i + 100);
        try { await part(table, some); }
        catch (e) {
          if (unreachable(e)) throw e;
          // The database refused something: send them one by one, and keep only the ones it refuses
          for (const w of some) try { await part(table, [w]); } catch (e2) { if (unreachable(e2)) throw e2; await edit(w.key, (cur) => cur && { ...cur, problem: (e2 as Error).message }); }
        }
      }
    }
  } catch (e) { if (!unreachable(e)) throw e; } finally { await tell(); }
  if (total.sent) window.dispatchEvent(new CustomEvent<Sent>(SENT, { detail: total }));
  return total;
}
const unchanged = (a: Waiting, b: Waiting) => a.at === b.at && JSON.stringify(a.row) === JSON.stringify(b.row);

/** Settle a clash: keep the version in the database, or put this device's one there. */
export async function choose(remote: Remote, c: Clash, mine: boolean) {
  if (mine) {
    const row = (await remote.read(c.table, [c.id]))[0]; if (!row) throw new Error('It has been deleted since.');
    const next = withField(row, c.path, c.mine); if ('updated_at' in row) next.updated_at = new Date().toISOString();
    await remote.save(c.table, [next]);
  }
  await del(c.key, clashBox!); await tell(); window.dispatchEvent(new CustomEvent(SENT));
}
/** Give up on a change the database refuses. */
export const giveUp = async (w: Waiting) => { await del(w.key, box!); await tell(); window.dispatchEvent(new CustomEvent(SENT)); };
export const forgetWaiting = async () => { if (box) { await delMany((await all()).map((w) => w.key), box); await tell(); } };
