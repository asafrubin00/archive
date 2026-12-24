import { get } from 'idb-keyval';
import { useEffect, useMemo, useState } from 'react';
import { mode, supabase } from './db';
import { editionsOf, hasOwnTile } from './editions';
import { norm, releaseArtists, type Index } from './store';
import type { Release } from './types';

/*
 * What you've played in Apple Music, as last sent by the Mac (api/apple.ts). Read only: nothing here is ever edited.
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

export function useApple(): { rows: AppleRow[]; loaded: boolean; of: Map<string, AppleRow> } {
  const [rows, setRows] = useState(ready);
  useEffect(() => {
    if (ready) return;
    let live = true;
    loading ??= readAll().catch(() => { loading = null; return NONE; });
    void loading.then((x) => { if (loading) ready = x; if (live) setRows(x); });
    return () => { live = false; };
  }, []);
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
