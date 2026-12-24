import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { baseTitle, editionOf, editionShow, editionsOf, extraSongs, isEditionTitle, isInstrumental, isStanfield, looksLikeEdition, setEditionShow, unlinkEdition, type EditionShow } from '../lib/editions';
import { player } from '../lib/player';
import { appleCatalogueMatches, appleSearchAlbums, artistMatch, type AppleAlbum } from '../lib/sources';
import { norm, releaseArtists, useStore } from '../lib/store';
import type { Release, Track } from '../lib/types';
import { now, uid } from '../lib/util';
import { ReleaseForm, TracklistChooser } from '../pages/ReleasePage';
import { Cover, fmtDate, fmtMs, Modal, QuickRate } from './ui';

/** The three ways to show a deluxe edition. */
export function ShowAs({ edition, original }: { edition: Release; original: Release }) {
  const { upsert } = useStore();
  const own = original.type === 'Deluxe' ? 'album' : /^(EP|Mixtape)$/.test(original.type) ? original.type : original.type.toLowerCase();
  return (
    <select className="select" value={editionShow(edition)} aria-label={`How ${edition.title} shows`} onChange={(e) => void upsert('releases', [setEditionShow(edition, original, e.target.value as EditionShow)])}>
      <option value="within">Within the original</option><option value="deluxe">In the Deluxe category</option><option value="own">As its own {own}</option></select>
  );
}

const inOrder = (ts: Track[]) => [...ts].sort((a, b) => (a.disc ?? 1) - (b.disc ?? 1) || (a.number ?? 0) - (b.number ?? 0));

/** On an original album: a second box for each deluxe (or other) edition, with its date, cover and songs. */
export function DeluxePanels({ release, tracks }: { release: Release; tracks: Track[] }) {
  const { ix, loadReleaseTracks } = useStore();
  const eds = editionsOf(ix, release.id);
  const ids = eds.map((e) => e.id).join();
  useEffect(() => { if (ids) void loadReleaseTracks(ids.split(',')); }, [ids, loadReleaseTracks]);
  return <>{eds.map((e) => <DeluxePanel key={e.id} edition={e} original={release} tracks={tracks} />)}</>;
}

function DeluxePanel({ edition: e, original, tracks }: { edition: Release; original: Release; tracks: Track[] }) {
  const { ix, upsert } = useStore();
  const [full, setFull] = useState(false); const [choosing, setChoosing] = useState(false); const [editing, setEditing] = useState(false);
  const all = inOrder(ix.tracksByRelease.get(e.id) ?? []);
  const extra = extraSongs(all, tracks);
  const instr = isInstrumental(e);
  const songs = full || instr || !extra.length ? all : extra;
  return (
    <section className="panel deluxe" aria-label={e.title}>
      <div className="deluxe-head">
        <Link to={`/release/${e.id}`}><Cover src={e.artwork_url} title={e.title} /></Link>
        <div>
          <h2><Link to={`/release/${e.id}`}>{e.title}</Link></h2>
          <div className="muted" style={{ marginTop: 5 }}>{[e.date ? fmtDate(e.date) : e.year, instr ? 'instrumental version' : all.length > 0 && `${extra.length} new song${extra.length === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</div>
          <div className="row" style={{ marginTop: 9 }}>
            <ShowAs edition={e} original={original} />
            <button className="btn sm ghost" onClick={() => setChoosing(true)}>{all.length ? 'Replace tracklist' : 'Get tracklist'}</button>
            <button className="btn sm ghost" onClick={() => setEditing(true)}>Edit</button>
            <button className="btn sm ghost" title="Keeps both, but no longer connects them" onClick={() => void upsert('releases', [unlinkEdition(e)])}>Unlink</button>
          </div>
        </div>
      </div>
      {!instr && extra.length > 0 && extra.length < all.length && <div className="seg" role="group" aria-label="Songs to show" style={{ marginTop: 14 }}>
        <button type="button" className={full ? '' : 'on'} onClick={() => setFull(false)}>New songs</button><button type="button" className={full ? 'on' : ''} onClick={() => setFull(true)}>Full tracklist</button></div>}
      {songs.length > 0 && <ol className="tracklist">{songs.map((t, i) => <li key={t.id}>
        <button className="n btn ghost sm" style={{ padding: '2px 4px' }} aria-label={`Play ${t.title}`} title="Play" onClick={() => player.play(songs.map((x) => x.id), i, e.title)}>{t.number ?? i + 1}</button>
        <span style={{ minWidth: 0 }}><Link to={`/track/${t.id}`} style={{ fontWeight: 500 }}>{t.title}</Link>{t.artist_credit && <span className="muted small"> — {t.artist_credit}</span>}</span>
        <span className="small muted num">{fmtMs(t.duration_ms)}</span><QuickRate type="track" id={t.id} /></li>)}</ol>}
      {choosing && <TracklistChooser release={e} hasTracks={all.length > 0} onClose={() => setChoosing(false)} />}
      {editing && <ReleaseForm release={e} onClose={() => setEditing(false)} />}
    </section>
  );
}

/** "Add Deluxe": find it online, connect one that's already in the library, or type it in. */
export function DeluxeAdder({ original: o, artistName, onClose }: { original: Release; artistName: string; onClose: () => void }) {
  const st = useStore(); const { ix, data, say } = st;
  const [show, setShow] = useState<EditionShow>('within');
  const [hits, setHits] = useState<AppleAlbum[]>([]); const [searching, setSearching] = useState(true);
  const [busy, setBusy] = useState(false); const [byHand, setByHand] = useState(false); const [q, setQ] = useState('');

  useEffect(() => {
    let live = true;
    // Each search is shown as it comes back: Apple only allows them a few seconds apart
    const add = (xs: AppleAlbum[]) => { if (live) setHits((have) => { const all = have ?? []; return [...all, ...xs.filter((x, i) => xs.findIndex((y) => y.id === x.id) === i && !all.some((y) => y.id === x.id) && x.id !== o.ext.apple_id && artistMatch(x.artist, artistName) && isEditionTitle(x.title, o.title))]; }); };
    void Promise.allSettled([appleCatalogueMatches(o.title, artistName).then(add), appleSearchAlbums(`${artistName} ${o.title} deluxe`, 20).then(add), appleCatalogueMatches(o.title, artistName, 'US').then(add)]).then(() => live && setSearching(false));
    return () => { live = false; };
  }, [o.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Anything by the same artist that isn't already an edition; the likeliest first. */
  const mine = useMemo(() => {
    const artists = new Set(releaseArtists(ix, o.id).map((a) => a.id)); const base = baseTitle(o.title); const n = norm(q);
    const likely = (r: Release) => Number(baseTitle(r.title) === base) * 2 + Number(looksLikeEdition(r));
    return data.releases.filter((r) => r.id !== o.id && !editionOf(r) && !ix.editionsByRelease.has(r.id) && !isStanfield(r) && releaseArtists(ix, r.id).some((a) => artists.has(a.id)) && (n ? norm(r.title).includes(n) : likely(r) > 0))
      .sort((a, b) => likely(b) - likely(a) || a.title.localeCompare(b.title)).slice(0, 8);
  }, [data.releases, ix, o, q]);

  const link = async (r: Release) => { await st.upsert('releases', [setEditionShow({ ...r, ext: { ...r.ext, edition_of: o.id, edition_checked: now() } }, o, show)]); };
  async function pick(r: Release) { setBusy(true); try { await link(r); say(`Added ${r.title}`); onClose(); } catch (e) { say((e as Error).message); setBusy(false); } }
  async function add(al: AppleAlbum) {
    const have = data.releases.find((r) => r.ext.apple_id === al.id);
    if (have) { await pick(have); return; }
    setBusy(true);
    try {
      const r = setEditionShow({ id: uid(), title: al.title, type: 'Deluxe', artist_credit: o.artist_credit, date: al.date ?? null, year: al.date ? Number(al.date.slice(0, 4)) : null, artwork_url: al.artwork ?? null, label: o.label ?? null,
        source: 'import', links: { apple: al.url }, ext: { apple_id: al.id, edition_of: o.id, edition_checked: now(), ...(o.ext.credit_split !== undefined ? { credit_split: o.ext.credit_split } : {}) }, created_at: now() }, o, show);
      await st.upsert('releases', [r]);
      releaseArtists(ix, o.id).forEach((a, i) => st.creditArtist(a.id, { release_id: r.id }, 'primary', i));
      const got = await st.replaceTracklist(r).catch(() => null);
      say(`Added ${r.title}${got?.added ? ` · ${got.added} songs` : ' · no tracklist found yet'}`); onClose();
    } catch (e) { say((e as Error).message); setBusy(false); }
  }

  if (byHand) return <ReleaseForm stay onClose={onClose} defaults={{ title: `${o.title} (Deluxe)`, artist_credit: o.artist_credit, ...(({ type, ext }) => ({ type, ext }))(setEditionShow({ ...o, type: 'Deluxe', ext: { edition_of: o.id, edition_checked: now() } }, o, show)) }} />;
  return (
    <Modal title={`Add a deluxe edition of ${o.title}`} onClose={onClose}>
      <div className="label">Show it</div>
      <div className="seg" role="group" aria-label="Show it" style={{ marginBottom: 18 }}>{([['within', 'Within this page'], ['deluxe', 'In the Deluxe category'], ['own', `As its own release`]] as [EditionShow, string][]).map(([v, t]) => <button type="button" key={v} className={show === v ? 'on' : ''} onClick={() => setShow(v)}>{t}</button>)}</div>
      <div className="label">Found on Apple Music</div>
      {!hits.length && !searching && <div className="small muted">No deluxe edition found there.</div>}
      {hits.map((h) => (
        <button type="button" key={h.id} className="dd-item btn ghost deluxe-hit" disabled={busy} onClick={() => void add(h)}><Cover src={h.artwork} title={h.title} size={44} />
          <span><strong>{h.title}</strong><div className="small muted">{[h.artist, h.date && fmtDate(h.date), h.tracks && `${h.tracks} songs`].filter(Boolean).join(' · ')}</div></span></button>))}
      {searching && <div className="small muted">{hits.length ? 'Still looking…' : 'Searching…'}</div>}
      <div className="label" style={{ marginTop: 18 }}>Already in your library</div>
      <input className="input" style={{ width: '100%', marginBottom: 6 }} placeholder={`Search ${artistName}'s releases`} aria-label="Search your library" value={q} onChange={(e) => setQ(e.target.value)} />
      {mine.map((r) => <button type="button" key={r.id} className="dd-item btn ghost deluxe-hit" disabled={busy} onClick={() => void pick(r)}><Cover src={r.artwork_url} title={r.title} size={44} />
        <span><strong>{r.title}</strong><div className="small muted">{[r.type, r.date ? fmtDate(r.date) : r.year].filter(Boolean).join(' · ')}</div></span></button>)}
      <div className="row" style={{ marginTop: 18 }}><button type="button" className="btn" disabled={busy} onClick={() => setByHand(true)}>Add by hand</button><span className="spacer" />{busy && <span className="small muted">Adding…</span>}<button type="button" className="btn" onClick={onClose}>Cancel</button></div>
    </Modal>
  );
}
