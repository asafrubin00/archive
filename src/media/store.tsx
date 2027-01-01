import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { mode, supabase } from '../lib/db';
import { overlay, SENT, write, type Row } from '../lib/outbox';
import { remote } from '../lib/remote';
import { useStore } from '../lib/store';
import { uid } from '../lib/util';
import { loadCachedMedia, loadCloud, mediaAdapter, NotSetUp, saveCachedMedia } from './db';
import { fillFrom } from './logic';
import { emptyMedia, KINDS, MEDIA_TABLES, type Kind, type MediaData, type MediaItem, type MediaTable, type MediaTables } from './types';

export type Change = { save?: { [T in MediaTable]?: MediaTables[T][] }; drop?: { [T in MediaTable]?: string[] } };
interface UndoStep { label: string; back: Change }

function applyTo(d: MediaData, c: Change): MediaData {
  const out = { ...d } as Record<MediaTable, { id: string }[]>;
  for (const t of MEDIA_TABLES) {
    const drop = c.drop?.[t]; const save = c.save?.[t] as { id: string }[] | undefined;
    if (drop?.length) { const s = new Set(drop); out[t] = out[t].filter((r) => !s.has(r.id)); }
    if (save?.length) {
      const list = [...out[t]]; const pos = new Map(list.map((r, i) => [r.id, i]));
      for (const r of save) { const i = pos.get(r.id); if (i === undefined) { pos.set(r.id, list.length); list.push(r); } else list[i] = r; }
      out[t] = list;
    }
  }
  return out as unknown as MediaData;
}
/** The change that would put everything back. */
export function inverse(d: MediaData, c: Change): Change {
  const save: Record<string, unknown[]> = {}; const drop: Record<string, string[]> = {};
  for (const t of MEDIA_TABLES) {
    const now = new Map((d[t] as { id: string }[]).map((r) => [r.id, r]));
    for (const id of new Set([...(c.drop?.[t] ?? []), ...((c.save?.[t] ?? []) as { id: string }[]).map((r) => r.id)])) {
      const old = now.get(id); if (old) (save[t] ??= []).push(old); else (drop[t] ??= []).push(id);
    }
  }
  return { save, drop } as Change;
}
async function send(c: Change, d: MediaData) {
  const before = (t: MediaTable) => new Map((d[t] as { id: string }[]).map((r) => [r.id, r as Row]));
  // Add before removing, so a dropped connection can leave something extra but never lose anything
  for (const t of MEDIA_TABLES) if (c.save?.[t]?.length) await (supabase ? write(remote, t, { save: c.save[t] as unknown as Row[] }, before(t)) : mediaAdapter.upsert(t, c.save[t] as never[]));
  for (const t of MEDIA_TABLES) if (c.drop?.[t]?.length) await (supabase ? write(remote, t, { drop: c.drop[t] }, before(t)) : mediaAdapter.remove(t, c.drop[t]!));
}

export interface MediaStore {
  data: MediaData; items: Map<string, MediaItem>; loading: boolean; error: string | null; needsSetup: boolean;
  /** Makes a change everywhere at once. With a label it can be undone, from the message or the Undo button. */
  change(c: Change, label?: string, opts?: { quiet?: boolean }): Promise<void>;
  saveItem(i: MediaItem, label?: string): Promise<void>;
  /** Save details found online. Can't be undone on its own, and never touches an edit made in the meantime. */
  saveFound(id: string, fn: (i: MediaItem) => MediaItem): Promise<void>;
  removeItems(ids: string[]): Promise<void>;
  merge(keep: MediaItem, lose: MediaItem): Promise<void>;
  addToList(listId: string, itemIds: string[]): Promise<number>;
  createList(kind: Kind, name: string): Promise<string>;
  undoStep: UndoStep | null; undo(): Promise<void>;
  replaceAll(d: MediaData): Promise<void>;
  latest(): MediaData;
  open(): void;
}
const Ctx = createContext<MediaStore | null>(null);
export function useMedia() { const s = useContext(Ctx); if (!s) throw new Error('useMedia outside MediaProvider'); return s; }

const REFRESH_AFTER = 10 * 60_000;
export function MediaProvider({ children }: { children: ReactNode }) {
  const { say } = useStore();
  const [data, setData] = useState<MediaData>(emptyMedia);
  const [loading, setLoading] = useState(true); const [error, setError] = useState<string | null>(null); const [needsSetup, setNeedsSetup] = useState(false);
  const [opened, setOpened] = useState(false); const [undos, setUndos] = useState<UndoStep[]>([]);
  const ref = useRef(data); const loadedAt = useRef(0);
  // Changes still on their way to the database: a refresh that started earlier must not wipe them off the screen
  const recent = useRef<{ c: Change; done: number }[]>([]);
  const put = useCallback((d: MediaData) => { ref.current = d; setData(d); }, []);

  const load = useCallback(async () => {
    const started = Date.now();
    try {
      let d = supabase ? await loadCloud(true).then(overlay) : await mediaAdapter.loadAll();
      recent.current = recent.current.filter((r) => !r.done || r.done >= started);
      for (const r of recent.current) d = applyTo(d, r.c);
      put(d); setError(null); setNeedsSetup(false); loadedAt.current = Date.now();
    } catch (e) {
      if (e instanceof NotSetUp) setNeedsSetup(true); else if (!ref.current.md_items.length) setError((e as Error).message);
    } finally { setLoading(false); }
  }, [put]);
  const open = useCallback(() => setOpened(true), []);
  useEffect(() => {
    if (!opened) return;
    if (mode === 'cloud') void loadCachedMedia().then((c) => c && overlay(c)).then((c) => { if (c && !loadedAt.current && !ref.current.md_items.length) { put(c); setLoading(false); setError(null); } });
    void load();
    // Coming back to the tab after a while picks up changes made on your other devices
    const online = () => { if (!loadedAt.current) void load(); }; window.addEventListener('online', online); const sent = () => void load(); window.addEventListener(SENT, sent);
    const back = () => { if (document.visibilityState === 'visible' && loadedAt.current && Date.now() - loadedAt.current > REFRESH_AFTER) void load(); };
    document.addEventListener('visibilitychange', back); return () => { document.removeEventListener('visibilitychange', back); window.removeEventListener('online', online); window.removeEventListener(SENT, sent); };
  }, [opened, load, put]);
  useEffect(() => { if (loadedAt.current) saveCachedMedia(data); }, [data]);

  const run = useCallback(async (c: Change) => {
    const d = ref.current; const back = inverse(d, c); const entry = { c, done: 0 }; recent.current.push(entry);
    put(applyTo(ref.current, c));
    try { await send(c, d); entry.done = Date.now(); }
    catch (e) {
      recent.current = recent.current.filter((r) => r !== entry);
      put(applyTo(ref.current, back)); // don't show changes the database didn't keep
      say(`Not saved: ${(e as Error).message}`, { label: 'OK', run: () => undefined }); throw e;
    }
    return back;
  }, [put, say]);

  const undosRef = useRef(undos); undosRef.current = undos;
  const undoOne = useCallback(async (step: UndoStep) => {
    if (!undosRef.current.includes(step)) return;
    setUndos((u) => u.filter((x) => x !== step));
    try { await run(step.back); } catch { setUndos((u) => [...u, step]); }
  }, [run]);
  const change = useCallback<MediaStore['change']>(async (c, label, opts) => {
    let back: Change; try { back = await run(c); } catch { return Promise.reject(new Error('Not saved')); }
    if (!label) return;
    const step = { label, back }; setUndos((u) => [...u.slice(-29), step]);
    if (!opts?.quiet) say(label, { label: 'Undo', run: () => void undoOne(step) });
  }, [run, say, undoOne]);

  const items = useMemo(() => new Map(data.md_items.map((i) => [i.id, i])), [data.md_items]);
  const value = useMemo<MediaStore>(() => {
    const stamp = (i: MediaItem) => ({ ...i, updated_at: new Date().toISOString() });
    return {
      data, items, loading, error, needsSetup, change, open, latest: () => ref.current,
      // Small edits don't pop up a message each time, but the Undo button in the sidebar still takes them back
      saveItem: (i, label) => change({ save: { md_items: [stamp(i)] } }, label ?? `Changed ${i.title}`, { quiet: !label }).catch(() => undefined),
      saveFound: async (id, fn) => { const i = ref.current.md_items.find((x) => x.id === id); if (i) await run({ save: { md_items: [stamp(fn(i))] } }); },
      removeItems: async (ids) => {
        const s = new Set(ids); const d = ref.current; const one = d.md_items.find((i) => i.id === ids[0]);
        await change({ drop: { md_items: ids, md_log: d.md_log.filter((l) => s.has(l.item_id)).map((l) => l.id), md_list_items: d.md_list_items.filter((l) => s.has(l.item_id)).map((l) => l.id) } },
          ids.length === 1 ? `Deleted ${one?.title}` : `Deleted ${ids.length} ${one ? KINDS[one.kind].many : 'items'}`).catch(() => undefined);
      },
      merge: async (keep, lose) => {
        const d = ref.current; const onList = new Set(d.md_list_items.filter((l) => l.item_id === keep.id).map((l) => l.list_id));
        const mine = d.md_list_items.filter((l) => l.item_id === lose.id);
        await change({
          save: { md_items: [stamp(fillFrom(keep, lose))], md_log: d.md_log.filter((l) => l.item_id === lose.id).map((l) => ({ ...l, item_id: keep.id })), md_list_items: mine.filter((l) => !onList.has(l.list_id)).map((l) => ({ ...l, item_id: keep.id })) },
          drop: { md_items: [lose.id], md_list_items: mine.filter((l) => onList.has(l.list_id)).map((l) => l.id) },
        }, `Merged ${lose.title} into ${keep.title}`).catch(() => undefined);
      },
      addToList: async (listId, ids) => {
        const on = ref.current.md_list_items.filter((l) => l.list_id === listId); const has = new Set(on.map((l) => l.item_id));
        const add = ids.filter((i) => !has.has(i)); let p = Math.max(-1, ...on.map((l) => l.position));
        const name = ref.current.md_lists.find((l) => l.id === listId)?.name;
        if (add.length) await change({ save: { md_list_items: add.map((item_id) => ({ id: uid(), list_id: listId, item_id, position: ++p })) } }, `Added ${add.length === 1 ? ref.current.md_items.find((i) => i.id === add[0])?.title : add.length} to ${name}`).catch(() => undefined);
        else say(`Already on ${name}`);
        return add.length;
      },
      createList: async (kind, name) => { const id = uid(); const t = new Date().toISOString(); await change({ save: { md_lists: [{ id, kind, name, description: null, ranked: false, created_at: t, updated_at: t }] } }, `Made the list ${name}`, { quiet: true }); return id; },
      undoStep: undos.at(-1) ?? null,
      undo: async () => { const s = undosRef.current.at(-1); if (s) { await undoOne(s); say(`Undone: ${s.label}`); } },
      replaceAll: async (d) => {
        const cur = ref.current; const save: Record<string, unknown[]> = {}; const drop: Record<string, string[]> = {};
        for (const t of MEDIA_TABLES) { const keep = new Set((d[t] as { id: string }[]).map((r) => r.id)); save[t] = d[t]; drop[t] = (cur[t] as { id: string }[]).filter((r) => !keep.has(r.id)).map((r) => r.id); }
        await change({ save, drop } as Change, 'Restored the backup');
      },
    };
  }, [data, items, loading, error, needsSetup, change, open, run, undos, undoOne, say]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
