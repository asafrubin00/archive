import { useEffect, useState } from 'react';
import type { LibraryAlbum } from '../../api/_appleLibrary';
import { supabase } from '../lib/db';
import { storeImage } from '../lib/images';
import { useStore } from '../lib/store';
import type { Release } from '../lib/types';
import { now } from '../lib/util';
import { Cover, fmtDate, fmtMs, Modal } from './ui';

async function ask<T>(query: Record<string, string>): Promise<T> {
  const token = supabase ? (await supabase.auth.getSession()).data.session?.access_token : '';
  const r = await fetch(`/api/apple?${new URLSearchParams(query)}`, { headers: { Authorization: `Bearer ${token ?? ''}` } });
  const j = (await r.json().catch(() => ({}))) as T & { error?: string }; if (!r.ok) throw new Error(j.error ?? 'Couldn’t reach your Apple Music details'); return j;
}

type Part = 'cover' | 'tracks' | 'date';

/** "Get from Apple Music": cover, songs and date from your own Music library, as last sent by the Mac. Nothing is searched for online. */
export function FromApple({ release: r, trackCount, onClose }: { release: Release; trackCount: number; onClose: () => void }) {
  const st = useStore();
  const [q, setQ] = useState(''); const [albums, setAlbums] = useState<LibraryAlbum[] | null>(null); const [error, setError] = useState('');
  const [pick, setPick] = useState<LibraryAlbum | null>(null); const [art, setArt] = useState<Record<string, string>>({});
  const [on, setOn] = useState<Record<Part, boolean>>({ cover: false, tracks: false, date: false }); const [busy, setBusy] = useState(false);

  const choose = (a: LibraryAlbum | null) => {
    setPick(a); if (!a) return;
    // Only what's missing is ticked: replacing something that's already here is up to you
    setOn({ cover: a.cover && !r.artwork_url, tracks: !trackCount && !a.partial, date: !r.date && !!(a.date || (!r.year && a.year)) });
  };
  useEffect(() => {
    let live = true; const words = q.trim();
    const t = window.setTimeout(() => {
      setError(''); setAlbums(null);
      ask<{ albums: LibraryAlbum[] }>(words ? { q: words } : { release: r.id }).then((x) => { if (!live) return; setAlbums(x.albums); choose(words ? null : x.albums[0] ?? null); }, (e: Error) => { if (live) { setAlbums([]); setPick(null); setError(e.message); } });
    }, words ? 350 : 0);
    return () => { live = false; window.clearTimeout(t); };
  }, [q, r.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let live = true;
    for (const a of albums ?? []) if (a.cover && !art[a.key]) ask<{ image: string }>({ cover: a.key }).then((x) => live && setArt((m) => ({ ...m, [a.key]: x.image })), () => undefined);
    return () => { live = false; };
  }, [albums]); // eslint-disable-line react-hooks/exhaustive-deps

  async function use() {
    if (!pick) return; setBusy(true);
    try {
      const patch: Partial<Release> = {}; const did: string[] = [];
      if (on.cover) { const image = art[pick.key] ?? (await ask<{ image: string }>({ cover: pick.key })).image; patch.artwork_url = await storeImage(image, 'covers'); patch.ext = { ...r.ext, art_manual: now() }; did.push('cover'); }
      if (on.date) { patch.date = pick.date; patch.year = pick.date ? Number(pick.date.slice(0, 4)) : pick.year; did.push('date'); }
      const next: Release = { ...r, ...patch, updated_at: now() };
      if (did.length) await st.upsert('releases', [next]);
      if (on.tracks) {
        const res = await st.replaceTracklist(next, { source: 'your Apple Music', tracks: pick.tracks.map((t) => ({ title: t.title, artist: t.artist ?? undefined, number: t.number, disc: t.disc, ms: t.ms, links: {}, ext: {} })) });
        did.push(`${pick.tracks.length} songs${res.kept ? ` (${res.kept} you’d rated or listed kept)` : ''}`);
      }
      st.say(`From your Apple Music: ${did.join(', ')}`); onClose();
    } catch (e) { st.say((e as Error).message); setBusy(false); }
  }

  const when = (a: LibraryAlbum) => (a.date ? fmtDate(a.date) : a.year ? String(a.year) : '');
  const row = (part: Part, label: string, detail: string, has: string | false) => (
    <label className="row" style={{ gap: 10, padding: '7px 0', flexWrap: 'nowrap', alignItems: 'flex-start' }}><input type="checkbox" style={{ marginTop: 3 }} checked={on[part]} onChange={(e) => setOn({ ...on, [part]: e.target.checked })} />
      <span><strong>{label}</strong> <span className="muted">{detail}</span>{has && <div className="small muted">{has}</div>}</span></label>);
  const discs = new Set(pick?.tracks.map((t) => t.disc)).size;
  return (
    <Modal title="Get from Apple Music" onClose={onClose}>
      <p className="muted" style={{ marginTop: 0 }}>Straight from your own Music library, as of the last daily update.</p>
      <input className="input" style={{ width: '100%', marginBottom: 8 }} placeholder="Not the right one? Search your Apple Music" aria-label="Search your Apple Music" value={q} onChange={(e) => setQ(e.target.value)} />
      {error && <div className="small" role="alert">{error}</div>}
      {!albums && !error && <div className="small muted">Looking…</div>}
      {albums && !albums.length && !error && <div className="small muted">{q.trim() ? 'Nothing in your Apple Music matches that.' : 'This isn’t in your Apple Music under this name. Search above, in case it’s there under another.'}</div>}
      {albums?.map((a) => <button type="button" key={a.key} className={`dd-item btn ghost deluxe-hit${pick?.key === a.key ? ' sel' : ''}`} aria-pressed={pick?.key === a.key} disabled={busy} onClick={() => choose(a)}><Cover src={art[a.key]} title={a.title} size={pick?.key === a.key ? 88 : 44} />
        <span><strong>{a.title}</strong><div className="small muted">{[a.artist, when(a), `${a.tracks.length} song${a.tracks.length === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</div></span></button>)}
      {pick && <div className="panel" style={{ marginTop: 12, padding: 12 }}>
        {pick.cover && row('cover', 'Cover', '', !!r.artwork_url && 'Replaces the cover you have')}
        {row('tracks', 'Tracklist', `${pick.tracks.length} song${pick.tracks.length === 1 ? '' : 's'}`, [pick.partial && 'Only part of this album is in your Apple Music', trackCount > 0 && `Replaces the ${trackCount} here. Songs you’ve rated or put on a list are kept`].filter(Boolean).join('. ') || false)}
        {when(pick) && (pick.date ? pick.date !== r.date : !r.date && pick.year !== r.year) && row('date', 'Release date', when(pick), !!(r.date || r.year) && `Replaces ${r.date ? fmtDate(r.date) : r.year}`)}
        <ol className="small muted" style={{ listStyle: 'none', margin: '8px 0 0', padding: 0, maxHeight: 190, overflowY: 'auto' }}>{pick.tracks.map((t, i) => <li key={i} style={{ padding: '2px 0' }}>{discs > 1 && `${t.disc}-`}{t.number}. {t.title}{t.ms ? ` · ${fmtMs(t.ms)}` : ''}</li>)}</ol>
      </div>}
      <div className="row" style={{ marginTop: 16 }}><span className="spacer" /><button type="button" className="btn" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" className="btn primary" disabled={busy || !pick || !(on.cover || on.tracks || on.date)} onClick={() => void use()}>{busy ? 'Saving…' : 'Use what’s ticked'}</button></div>
    </Modal>
  );
}
