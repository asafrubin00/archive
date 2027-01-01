import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { canSaveCovers, savedCovers, saveCovers } from '../lib/covers';
import { useStore } from '../lib/store';
import { trackCopyInfo } from '../lib/trackCopy';
import { loadCachedMedia } from '../media/db';

/** Settings: what is on this device for when there is no connection, and a button to add every cover. */
export function OfflineCopy() {
  const { data, say } = useStore();
  const [posters, setPosters] = useState<(string | null | undefined)[]>([]); const [songs, setSongs] = useState<{ at: number; count: number } | null>();
  const [covers, setCovers] = useState<{ all: number; left: string[] } | null>(null);
  const [busy, setBusy] = useState<{ done: number; of: number } | null>(null); const stop = useRef(false);
  useEffect(() => { void loadCachedMedia().then((m) => setPosters(m?.md_items.map((i) => i.poster_url) ?? [])); void trackCopyInfo().then((i) => setSongs(i ?? null)); return () => { stop.current = true; }; }, []);
  const urls = useMemo(() => [...data.releases.map((r) => r.artwork_url), ...data.artists.map((a) => a.image_url), ...data.lists.map((l) => l.cover_url), ...posters], [data.releases, data.artists, data.lists, posters]);
  const count = useCallback(async () => { if (canSaveCovers()) setCovers(await savedCovers(urls)); }, [urls]);
  useEffect(() => { void count(); }, [count]);
  const run = async () => {
    if (!covers) return; stop.current = false; setBusy({ done: 0, of: covers.left.length });
    void navigator.storage?.persist?.();
    try { const r = await saveCovers(covers.left, (d, f) => setBusy({ done: d + f, of: covers.left.length }), () => stop.current); say(r.failed ? `Saved ${r.done.toLocaleString()} covers, ${r.failed.toLocaleString()} could not be fetched` : 'All covers saved'); }
    catch (e) { say((e as Error).message); } finally { setBusy(null); void count(); }
  };
  return <>
    <h2 className="h-sec">Offline copy</h2>
    <p className="muted" style={{ marginTop: 0 }}>Your library, lists, reviews and notes are kept on this device each time you open Archive. {songs ? `Songs: ${songs.count.toLocaleString()}, updated ${new Date(songs.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}.` : 'Songs are added a little after the app opens.'} Changes made without a connection are sent when it returns. Covers are kept as you see them, or save them all here. Music and video files stay online.</p>
    {covers && <div className="row">
      {busy ? <><span className="small num">{busy.done.toLocaleString()} of {busy.of.toLocaleString()}</span><button className="btn sm" onClick={() => { stop.current = true; }}>Stop</button></>
        : covers.left.length ? <button className="btn" onClick={() => void run()}>Save {covers.left.length.toLocaleString()} covers (about {Math.max(1, Math.round(covers.left.length * 0.045)).toLocaleString()} MB)</button> : <span className="small muted">All {covers.all.toLocaleString()} covers are on this device.</span>}
    </div>}
  </>;
}
