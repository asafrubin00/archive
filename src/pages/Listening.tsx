import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { usePref } from '../components/controls';
import { fmtDate, ReleaseTile } from '../components/ui';
import { AppleLinker } from '../components/AppleLinker';
import { playsByArtist, playsOf, useApple, type AppleRow } from '../lib/apple';
import { hasOwnTile } from '../lib/editions';
import { useStore } from '../lib/store';

const plural = (n: number, w: string) => `${n.toLocaleString()} ${w}${n === 1 ? '' : 's'}`;

/** What you've played in Apple Music, and what you play that isn't in the Archive yet. */
export default function Listening() {
  const { data, ix } = useStore();
  const { rows, of, loaded } = useApple();
  const [view, setView] = usePref<'most' | 'recent' | 'artists' | 'missing'>('listening.view', 'most');
  const [shown, setShown] = useState(60);
  const [linking, setLinking] = useState<AppleRow | null>(null);
  const albums = useMemo(() => data.releases.filter((r) => hasOwnTile(ix, r)).map((r) => ({ r, ...playsOf(ix, of, r) })).filter((x) => x.plays), [data.releases, ix, of]);
  const most = useMemo(() => [...albums].sort((a, b) => b.plays - a.plays), [albums]);
  const recent = useMemo(() => albums.filter((x) => x.last).sort((a, b) => b.last!.localeCompare(a.last!)), [albums]);
  const artists = useMemo(() => playsByArtist(ix, rows), [ix, rows]);
  const missing = useMemo(() => rows.filter((r) => !r.release_id && r.plays).sort((a, b) => b.plays - a.plays), [rows]);
  const total = useMemo(() => rows.reduce((n, r) => n + r.plays, 0), [rows]);
  const list = { most, recent, artists, missing }[view];
  const synced = rows.reduce((d, r) => ((r.synced_at ?? '') > d ? r.synced_at! : d), '');
  return (
    <div>
      <div className="row" style={{ marginBottom: 6 }}><h1 className="h-page">Listening</h1></div>
      {!loaded ? <div className="muted">Loading…</div> : !rows.length ? <div className="empty">No play counts from Apple Music yet.</div> : <>
        <p className="muted" style={{ marginTop: 0 }}>{plural(total, 'play')} in Apple Music{synced && `, updated ${fmtDate(new Date(synced).toLocaleDateString('en-CA'))}`}</p>
        <div className="row" style={{ marginBottom: 18 }}><div className="seg" role="group" aria-label="Show">
          {([['most', 'Most played'], ['recent', 'Recently played'], ['artists', 'Artists'], ['missing', 'Not in Archive']] as const).map(([v, t]) => <button key={v} className={view === v ? 'on' : ''} aria-pressed={view === v} onClick={() => { setView(v); setShown(60); }}>{t}</button>)}</div></div>
        {(view === 'most' || view === 'recent') && <div className="grid">{(view === 'most' ? most : recent).slice(0, shown).map(({ r, plays, last }) => (
          <div key={r.id}><ReleaseTile r={r} /><div className="small muted num">{plural(plays, 'play')}{view === 'recent' && ` · ${fmtDate(last!.slice(0, 10))}`}</div></div>))}</div>}
        {view === 'artists' && <div style={{ maxWidth: 720 }}>{artists.slice(0, shown).map((a) => (
          <div key={a.id ?? a.name} className="bar-row"><span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.id ? <Link to={`/artist/${a.id}`}>{a.name}</Link> : a.name}</span>
            <span><div className="bar" style={{ width: `${(a.plays / artists[0].plays) * 100}%`, borderRadius: '0 4px 4px 0' }} /></span><span className="num" style={{ textAlign: 'right' }}>{a.plays.toLocaleString()}</span></div>))}</div>}
        {view === 'missing' && <div className="table-wrap"><table className="table fit plain">
          <thead><tr><th>Album</th><th>Artist</th><th style={{ textAlign: 'right' }}>Plays</th><th>Last played</th><th /></tr></thead>
          <tbody>{missing.slice(0, shown).map((r) => <tr key={r.id}><td className="main" style={{ fontWeight: 600 }}>{r.title}</td><td className="line">{r.artist}</td><td className="num" data-unit={r.plays === 1 ? 'play' : 'plays'} style={{ textAlign: 'right' }}>{r.plays}</td>
            <td className="num muted" style={{ whiteSpace: 'nowrap' }}>{r.last_played ? fmtDate(r.last_played.slice(0, 10)) : ''}</td>
            <td className="line"><div className="row" style={{ gap: 6 }}><button type="button" className="btn sm" title="It’s already here, under another name" aria-label={`Link ${r.title} to an album in your library`} onClick={() => setLinking(r)}>Link to library</button><Link className="btn sm" to={`/find?q=${encodeURIComponent(`${r.artist} ${r.title.replace(/\s-\s(single|ep)$/i, '')}`)}`}>Find &amp; add</Link></div></td></tr>)}</tbody></table></div>}
        {list.length > shown && <div style={{ marginTop: 20 }}><button className="btn" onClick={() => setShown(shown + 120)}>Show more ({(list.length - shown).toLocaleString()} left)</button></div>}
      </>}
      {linking && <AppleLinker row={linking} onClose={() => setLinking(null)} />}
    </div>
  );
}
