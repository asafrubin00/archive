import { useEffect, useMemo, useState } from 'react';
import { adapter } from '../lib/db';
import { isStanfield } from '../lib/editions';
import { parseWhen, useEdits } from '../lib/edits';
import { norm, useStore } from '../lib/store';
import type { Artist, Release, Track } from '../lib/types';
import { now, uid } from '../lib/util';
import { bareTitle } from './CreditTable';
import { Cover, Modal } from './ui';

type Role = 'featured' | 'producer';
const wide = { width: '100%' };
const hitRow = { width: '100%', justifyContent: 'flex-start', textAlign: 'left' } as const;

/** A song by someone else that this artist is on (or produced): pick one you have, or type in a new one. */
export function AddSong({ artist, role, onClose }: { artist: Artist; role: Role; onClose: () => void }) {
  const st = useStore(); const { ix } = st; const E = useEdits();
  const [f, setF] = useState({ title: '', by: '', album: '', when: '' });
  const [hits, setHits] = useState<Track[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const up = (k: keyof typeof f) => (e: { target: { value: string } }) => { setError(''); setF({ ...f, [k]: e.target.value }); };
  const q = f.title.trim();
  useEffect(() => {
    if (q.length < 2) { setHits([]); return; }
    let live = true;
    const t = window.setTimeout(() => { void st.searchTracks(q, 20).then((x) => live && setHits(x)).catch(() => live && setHits([])); }, 250);
    return () => { live = false; window.clearTimeout(t); };
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  const relOf = (t: Track) => (t.release_id ? ix.releases.get(t.release_id) : undefined);
  const has = (t: Track) => (ix.creditsByTrack.get(t.id) ?? []).some((c) => c.artist_id === artist.id && c.role === role);
  const own = (r?: Release) => !!r && (ix.creditsByRelease.get(r.id) ?? []).some((c) => c.artist_id === artist.id && c.role === 'primary');
  // Their own songs aren't appearances, and Stanfield projects have a section of their own
  const shown = hits.filter((t) => { const r = relOf(t); return !(r && isStanfield(r)) && (role === 'producer' || !own(r)); }).slice(0, 6);

  const credit = (trackId: string) => st.creditArtist(artist.id, { track_id: trackId }, role, (ix.creditsByTrack.get(trackId) ?? []).filter((c) => c.role === role).length);
  const done = (title: string) => { st.say(role === 'featured' ? `Added “${title}” to ${artist.name}’s appearances` : `Added “${title}” to what ${artist.name} produced`); onClose(); };

  async function add() {
    const title = q, by = f.by.trim(), album = f.album.trim();
    if (!title || !by) return;
    const when = parseWhen(f.when);
    if (!when) { setError('That date can’t be read. Try 2017, or 27 Nov 2017.'); return; }
    if (role === 'featured' && norm(by) === norm(artist.name)) { setError(`Put the main artist here. ${artist.name} is added as the feature.`); return; }
    setBusy(true);
    try {
      const have = [...ix.releases.values()].find((r) => norm(r.title) === norm(album || title) && norm(r.artist_credit ?? '') === norm(by) && !isStanfield(r));
      if (have) {
        await st.loadReleaseTracks([have.id]); // so the page can show whichever song gets the credit
        const tracks = await adapter.tracksForReleases([have.id]);
        const same = tracks.find((t) => norm(bareTitle(t.title)) === norm(bareTitle(title)));
        if (same) { credit(same.id); done(same.title); return; }
      }
      const r: Release = have ?? { id: uid(), title: album || title, type: album ? 'Album' : 'Single', artist_credit: null, ...when, artwork_url: null, label: null, source: 'manual', links: {}, ext: {}, created_at: now(), updated_at: now() };
      if (!have) { await st.upsert('releases', [r]); await E.setReleaseArtist(r, by); }
      const t: Track = { id: uid(), release_id: r.id, disc: null, number: album ? null : 1, title, artist_credit: null, duration_ms: null, links: {}, ext: { manual: true }, created_at: now(), updated_at: now() };
      await st.upsert('tracks', [t]);
      credit(t.id); done(title);
    } catch (e) { setError((e as Error).message); setBusy(false); }
  }

  return (
    <Modal title={role === 'featured' ? `Add a song ${artist.name} is on` : `Add a song ${artist.name} produced`} onClose={onClose}>
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); void add(); }}>
        <label className="full"><span className="label">Song</span><input className="input" style={wide} required autoFocus value={f.title} onChange={up('title')} /></label>
        {shown.length > 0 && <div className="full"><span className="label">Already in your library: click one to add it</span>
          {shown.map((t) => { const r = relOf(t); const on = has(t); return (
            <button type="button" key={t.id} className="dd-item btn ghost" style={hitRow} disabled={on} onClick={() => { credit(t.id); done(t.title); }}>
              <Cover src={r?.artwork_url} title={r?.title ?? t.title} size={32} />
              <span><strong>{t.title}</strong><br /><span className="small muted">{[t.artist_credit ?? r?.artist_credit, r?.title, r?.year].filter(Boolean).join(' · ')}{on ? ' · already there' : ''}</span></span></button>); })}</div>}
        <label className="full"><span className="label">Main artist</span><input className="input" style={wide} required value={f.by} onChange={up('by')} list="add-song-artists" /></label>
        <ArtistNames q={f.by} />
        <label><span className="label">Album (blank for a single)</span><input className="input" style={wide} value={f.album} onChange={up('album')} /></label>
        <label><span className="label">Date or year</span><input className="input" style={wide} value={f.when} placeholder="2017 or 27 Nov 2017" onChange={up('when')} /></label>
        {error && <div className="full small" role="alert">{error}</div>}
        <div className="full row"><span className="spacer" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy}>Add song</button></div>
      </form>
    </Modal>
  );
}

function ArtistNames({ q }: { q: string }) {
  const { data } = useStore(); const n = norm(q);
  const names = useMemo(() => (n.length < 2 ? [] : data.artists.filter((a) => norm(a.name).includes(n)).sort((a, b) => Number(norm(b.name).startsWith(n)) - Number(norm(a.name).startsWith(n)) || a.name.length - b.name.length).slice(0, 8)), [n, data.artists]);
  return <datalist id="add-song-artists">{names.map((a) => <option key={a.id} value={a.name} />)}</datalist>;
}

/** A release this artist executive produced: pick one you have, or carry on to the full form. */
export function AddExec({ artist, onClose, onNew }: { artist: Artist; onClose: () => void; onNew: (title: string) => void }) {
  const st = useStore(); const { data, ix } = st;
  const [q, setQ] = useState('');
  const n = norm(q);
  const shown = useMemo(() => (n.length < 2 ? [] : data.releases.filter((r) => !isStanfield(r) && norm(`${r.artist_credit} ${r.title}`).includes(n))
    .sort((a, b) => Number(norm(b.title).startsWith(n)) - Number(norm(a.title).startsWith(n)) || (b.year ?? 0) - (a.year ?? 0)).slice(0, 8)), [n, data.releases]);
  return (
    <Modal title={`Add a release ${artist.name} executive produced`} onClose={onClose}>
      <input className="input" style={wide} autoFocus placeholder="Search your releases" aria-label="Search your releases" value={q} onChange={(e) => setQ(e.target.value)} />
      <div style={{ margin: '10px 0' }}>{shown.map((r) => { const execs = (ix.creditsByRelease.get(r.id) ?? []).filter((c) => c.role === 'exec_producer'); const on = execs.some((c) => c.artist_id === artist.id); return (
        <button type="button" key={r.id} className="dd-item btn ghost" style={hitRow} disabled={on} onClick={() => { st.creditArtist(artist.id, { release_id: r.id }, 'exec_producer', execs.length); st.say(`Added ${r.title}`); onClose(); }}>
          <Cover src={r.artwork_url} title={r.title} size={32} /><span><strong>{r.title}</strong><br /><span className="small muted">{[r.artist_credit, r.type, r.year].filter(Boolean).join(' · ')}{on ? ' · already there' : ''}</span></span></button>); })}
        {n.length >= 2 && !shown.length && <div className="small muted">Nothing in your library matches.</div>}</div>
      <div className="row"><span className="spacer" /><button type="button" className="btn" onClick={() => onNew(q.trim())}>Not there? Add a new release</button></div>
    </Modal>
  );
}

/** A gig, with the artist already known. */
export function AddConcert({ artist, onClose }: { artist: Artist; onClose: () => void }) {
  const st = useStore();
  const [f, setF] = useState({ date: '', tour: '', venue: '', location: '', support: '' });
  const field = (k: keyof typeof f, label: string, type?: string) => <label><span className="label">{label}</span><input className="input" style={wide} type={type} autoFocus={k === 'date'} value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>;
  return (
    <Modal title={`Add a time you saw ${artist.name}`} onClose={onClose}>
      <form className="form-grid" onSubmit={async (e) => {
        e.preventDefault(); if (!Object.values(f).some((x) => x.trim())) return;
        await st.upsert('concerts', [{ id: uid(), date: f.date || null, artist_id: artist.id, artist_credit: artist.name, tour: f.tour.trim() || null, venue: f.venue.trim() || null, location: f.location.trim() || null, support: f.support.trim() || null, rating: null, review: null }]);
        st.say('Concert added'); onClose();
      }}>
        {field('date', 'Date', 'date')}{field('tour', 'Tour')}{field('venue', 'Venue')}{field('location', 'City')}{field('support', 'Support')}
        <div className="full row"><span className="spacer" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary">Add concert</button></div>
      </form>
    </Modal>
  );
}
