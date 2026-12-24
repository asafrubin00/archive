import { get } from 'idb-keyval';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { mode, supabase } from './db';
import { editionsOf, hasOwnTile } from './editions';
import { appleName, type AppleAlbumName } from './match';
import { norm, releaseArtists, useStore, type Index } from './store';
import type { Release } from './types';
import { now } from './util';

/*
 * What you've played in Apple Music, as last sent by the Mac (api/apple.ts). Read only: nothing here is ever edited.
 * Links you make by hand are kept on the release (ext.apple_albums), so every update from the Mac follows them.
 * If the table isn't there, or nothing has been sent yet, there are simply no play counts.
 */
export interface AppleRow { id: string; release_id: string | null; title: string; artist: string; plays: number; songs: number; loved: number; last_played: string | null; synced_at?: string }
/** Song id → [plays, favourite 0/1, last played in seconds since 1970] */
export type AppleSongs = Record<string, [number, number, number]>;

const COLS = 'id,release_id,title,artist,plays,songs,loved,last_played,synced_at';
async function readAll(): Promise<AppleRow[]> {
  if (mode === 'local') return (await get<AppleRow[]>('apple_music')) ?? [];
  const rows: AppleRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase!.from('apple_music').select(COLS).order('id').range(from, from + 999);
    if (error) throw new Error(error.message);
    rows.push(...(data as AppleRow[])); if (data.length < 1000) return rows;
  }
}
let loading: Promise<AppleRow[]> | null = null; let ready: AppleRow[] | null = null;
const NONE: AppleRow[] = [];

/** The albums in the Music app you've linked to this release by hand. */
export const linkedAlbums = (r: Release) => (Array.isArray(r.ext.apple_albums) ? r.ext.apple_albums as AppleAlbumName[] : []);

/** Counts a linked album towards its release straight away, instead of from the next update. */
export function withLinks(rows: AppleRow[], releases: Release[]): AppleRow[] {
  const to = new Map<string, Release>(); for (const r of releases) for (const x of linkedAlbums(r)) to.set(appleName(x), r);
  if (!to.size) return rows;
  const out: AppleRow[] = []; const extra = new Map<string, AppleRow[]>(); const byId = new Map(releases.map((r) => [r.id, r]));
  for (const row of rows) {
    const r = row.release_id ? undefined : to.get(appleName({ a: row.artist, t: row.title }));
    if (r) extra.set(r.id, [...(extra.get(r.id) ?? []), row]); else out.push(row);
  }
  const add = (x: AppleRow, y: AppleRow): AppleRow => ({ ...x, plays: x.plays + y.plays, songs: x.songs + y.songs, loved: x.loved + y.loved, last_played: [x.last_played, y.last_played].filter(Boolean).sort().pop() ?? null });
  const done = out.map((x) => { const more = x.release_id && extra.get(x.release_id); if (!more) return x; extra.delete(x.release_id!); return more.reduce(add, x); });
  for (const [id, more] of extra) { const r = byId.get(id)!; const sum = more.reduce(add); done.push({ ...sum, id, release_id: id, title: r.title, artist: r.artist_credit ?? sum.artist }); }
  return done;
}

/** Link an album in the Music app to a release here, or take the link away again. Gives back the releases as they were, for Undo. */
export function useAppleLink() {
  const { data, upsert } = useStore();
  return useCallback(async (album: AppleAlbumName, to: Release | null) => {
    const k = appleName(album); const changed: Release[] = [];
    for (const r of data.releases) {
      const had = linkedAlbums(r); const rest = had.filter((x) => appleName(x) !== k);
      const next = r.id === to?.id ? [...rest, { a: album.a, t: album.t }] : rest;
      if (next.length !== had.length) changed.push({ ...r, ext: { ...r.ext, apple_albums: next.length ? next : undefined }, updated_at: now() });
    }
    if (changed.length) await upsert('releases', changed);
    const ids = new Set(changed.map((r) => r.id)); return data.releases.filter((r) => ids.has(r.id));
  }, [data.releases, upsert]);
}

export function useApple(): { rows: AppleRow[]; loaded: boolean; of: Map<string, AppleRow> } {
  const { data: { releases } } = useStore();
  const [sent, setRows] = useState(ready);
  useEffect(() => {
    if (ready) return;
    let live = true;
    loading ??= readAll().catch(() => { loading = null; return NONE; });
    void loading.then((x) => { if (loading) ready = x; if (live) setRows(x); });
    return () => { live = false; };
  }, []);
  const rows = useMemo(() => sent && withLinks(sent, releases), [sent, releases]);
  const of = useMemo(() => new Map((rows ?? NONE).filter((r) => r.release_id).map((r) => [r.release_id!, r])), [rows]);
  return { rows: rows ?? NONE, loaded: !!rows, of };
}

/** Plays per song on these releases. */
export function useAppleSongs(releaseIds: string[]): AppleSongs {
  const key = releaseIds.join(',');
  const [songs, setSongs] = useState<AppleSongs>({});
  useEffect(() => {
    let live = true;
    const ids = key.split(',').filter(Boolean);
    const read = async () => (mode === 'local' ? ((await get<(AppleRow & { tracks?: AppleSongs })[]>('apple_music')) ?? []).filter((r) => ids.includes(r.id))
      : ((await supabase!.from('apple_music').select('tracks').in('id', ids)).data as { tracks?: AppleSongs }[] | null) ?? []);
    void read().then((rs) => live && setSongs(Object.assign({}, ...rs.map((r) => r.tracks ?? {})) as AppleSongs)).catch(() => undefined);
    return () => { live = false; };
  }, [key]);
  return songs;
}

/** An album's plays, with those of any deluxe edition that lives inside its page. */
export function playsOf(ix: Index, of: Map<string, AppleRow>, r: Release): { plays: number; last: string | null } {
  let plays = 0; let last: string | null = null;
  for (const x of [r, ...editionsOf(ix, r.id).filter((e) => !hasOwnTile(ix, e))]) {
    const row = of.get(x.id); if (!row) continue;
    plays += row.plays; if (row.last_played && (!last || row.last_played > last)) last = row.last_played;
  }
  return { plays, last };
}

/** Plays per artist: an album by two people counts for both. */
export function playsByArtist(ix: Index, rows: AppleRow[]): { name: string; id?: string; plays: number }[] {
  const out = new Map<string, { name: string; id?: string; plays: number }>();
  for (const row of rows) {
    if (!row.plays) continue;
    const credited = row.release_id ? releaseArtists(ix, row.release_id).map((a) => ({ name: a.name, id: a.id as string | undefined })) : [];
    const known = ix.artistByName.get(norm(row.artist));
    for (const a of credited.length ? credited : [{ name: known?.name ?? row.artist, id: known?.id }]) {
      if (!a.name || /^various artists$/i.test(a.name)) continue;
      const k = a.id ?? norm(a.name); const e = out.get(k) ?? { ...a, plays: 0 }; e.plays += row.plays; out.set(k, e);
    }
  }
  return [...out.values()].sort((x, y) => y.plays - x.plays);
}
