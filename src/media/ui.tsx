import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Fav, hue } from '../components/ui';
import { hasAired, nextEpisode, position, fmtAt, rate, ratingField, setStatus, shownRating, watchedTo } from './logic';
import { useMedia } from './store';
import { itemPath, KINDS, type Kind, type MediaItem } from './types';

/** A 2:3 poster, or a coloured card with the title when there isn't one. */
export function Poster({ src, title, size, eager }: { src?: string | null; title: string; size?: number; eager?: boolean }) {
  const [broken, setBroken] = useState(false); useEffect(() => setBroken(false), [src]);
  const h = hue(title);
  return (
    <div className="cover poster" style={size ? { width: size, height: size * 1.5, flex: `0 0 ${size}px` } : undefined}>
      {src && !broken ? <img src={src} alt="" loading={eager ? 'eager' : 'lazy'} referrerPolicy="no-referrer" onError={() => setBroken(true)} />
        : <div className="ph" style={{ background: `linear-gradient(160deg, hsl(${h} 30% 34%), hsl(${(h + 40) % 360} 36% 17%))` }}>{size && size < 60 ? '' : title}</div>}
    </div>
  );
}

/** Stars in halves: click the left side of a star for a half, the right side for a whole one, the same again to clear. */
export function HalfStars({ value, onChange, dim, label = 'Rating' }: { value: number | null; onChange?: (v: number | null) => void; dim?: boolean; label?: string }) {
  const [hover, setHover] = useState<number | null>(null); const v = hover ?? value ?? 0;
  const at = (e: React.MouseEvent<HTMLElement>, n: number) => { const r = e.currentTarget.getBoundingClientRect(); return e.clientX - r.left < r.width / 2 ? n - 0.5 : n; };
  return (
    <span className={`stars hstars${dim ? ' dim' : ''}${onChange ? '' : ' ro'}`} role={onChange ? 'slider' : 'img'} tabIndex={onChange ? 0 : undefined} aria-label={onChange ? label : `${value ?? 'Not'} ${value ? 'stars' : 'rated'}`}
      aria-valuemin={onChange ? 0 : undefined} aria-valuemax={onChange ? 5 : undefined} aria-valuenow={onChange ? value ?? 0 : undefined} aria-valuetext={onChange ? (value ? `${value} stars` : 'Not rated') : undefined}
      onMouseLeave={() => setHover(null)}
      onKeyDown={onChange && ((e) => {
        const step = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? 0.5 : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? -0.5 : 0;
        if (step) { e.preventDefault(); onChange(Math.min(5, (value ?? 0) + step) > 0 ? Math.max(0.5, Math.min(5, (value ?? 0) + step)) : null); }
        else if (/^[1-5]$/.test(e.key)) onChange(Number(e.key)); else if (e.key === 'Backspace' || e.key === '0') onChange(null);
      })}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" tabIndex={-1} aria-hidden disabled={!onChange} className={v >= n ? 'on' : v >= n - 0.5 ? 'half' : ''}
          onMouseMove={onChange && ((e) => { if (window.matchMedia('(hover: hover)').matches) setHover(at(e, n)); })}
          onClick={onChange && ((e) => { e.preventDefault(); const x = at(e, n); setHover(null); onChange(value === x ? null : x); })}>★</button>))}
    </span>
  );
}
export const starText = (r: number) => '★'.repeat(Math.floor(r)) + (r % 1 ? '½' : '');

/** The stars and heart for one item. A show you're still watching gets a rating "so far" (shown dimmer). */
export function RateItem({ i, heart = true }: { i: MediaItem; heart?: boolean }) {
  const { saveItem } = useMedia();
  const soFar = i.kind === 'tv' && ratingField(i) === 'rating_so_far';
  return (
    <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }} title={soFar ? 'Your rating so far' : undefined}>
      <HalfStars value={shownRating(i)} dim={soFar} onChange={(v) => void saveItem(rate(i, v))} />
      {heart && <Fav on={i.favorite} onToggle={() => void saveItem({ ...i, favorite: !i.favorite })} />}
    </span>
  );
}

export function StatusSelect({ i, className = 'select' }: { i: MediaItem; className?: string }) {
  const { saveItem } = useMedia(); const k = KINDS[i.kind];
  return (
    <select className={className} aria-label="Status" value={i.status ?? ''} onChange={(e) => void saveItem(setStatus(i, e.target.value || null))}>
      <option value="">{k.none}</option>{[...new Set([...k.statuses, ...(i.status ? [i.status] : [])])].map((s) => <option key={s}>{s}</option>)}
    </select>
  );
}

/** "Next: S02E07" with a button that ticks it. */
export function NextUp({ i }: { i: MediaItem }) {
  const { saveItem } = useMedia(); if (i.kind !== 'tv') return null;
  const n = nextEpisode(i);
  if (!n) { const at = position(i); return at ? <span className="small muted num">Up to {fmtAt(at.s, at.e)}</span> : null; }
  if (!hasAired(i, n.s, n.e)) return <span className="small muted num">{fmtAt(n.s, n.e)} on {i.ext.next_episode ? new Date(`${i.ext.next_episode.date}T12:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : 'its way'}</span>;
  return <button type="button" className="btn sm nextup num" title={`Mark ${fmtAt(n.s, n.e)} as watched`} onClick={(e) => { e.preventDefault(); void saveItem(watchedTo(i, n.s, n.e), `${i.title}: watched ${fmtAt(n.s, n.e)}`); }}>✓ {fmtAt(n.s, n.e)}</button>;
}

export function MediaTile({ i, rank, next }: { i: MediaItem; rank?: number; next?: boolean }) {
  const r = shownRating(i); const k = KINDS[i.kind];
  return (
    <div className="tile">
      <div className="tile-cover">
        <Link to={itemPath(i)} aria-label={`${i.title}${i.year ? ` (${i.year})` : ''}`}><Poster src={i.poster_url} title={i.title} /></Link>
        {rank != null && <span className="tile-rank num">{rank}</span>}
        <div className="tile-rate"><RateItem i={i} /></div>
      </div>
      <div className="t"><Link to={itemPath(i)}>{i.title}</Link></div>
      <div className="meta"><span className="num">{i.year ?? ''}</span>
        {r ? <span className="mini-star" style={i.rating == null ? { opacity: 0.65 } : undefined}>{starText(r)}</span> : i.status && i.status !== k.done ? <span>{i.status}</span> : null}
        {i.favorite && <span style={{ color: 'var(--fav)' }}>♥</span>}</div>
      {next && <div style={{ marginTop: 4 }}><NextUp i={i} /></div>}
    </div>
  );
}

/** A text box that saves as you type (after a pause) and when you leave it. */
export function SavedText({ label, value, placeholder, onSave }: { label: string; value: string; placeholder: string; onSave: (v: string) => void }) {
  const [v, setV] = useState(value); const t = useRef<number>(); const latest = useRef({ v: value, value, onSave }); latest.current = { v, value, onSave };
  useEffect(() => setV(value), [value]);
  const flush = () => { window.clearTimeout(t.current); const l = latest.current; if (l.v !== l.value) l.onSave(l.v); };
  // Leaving the page straight after typing still saves
  useEffect(() => () => { window.clearTimeout(t.current); const l = latest.current; if (l.v !== l.value) l.onSave(l.v); }, []);
  return <label style={{ display: 'block' }}><span className="label">{label}</span>
    <textarea className="textarea" value={v} placeholder={placeholder} onChange={(e) => { setV(e.target.value); window.clearTimeout(t.current); t.current = window.setTimeout(flush, 1200); }} onBlur={flush} /></label>;
}

export function ListPicker({ kind, ids, onDone, children }: { kind: Kind; ids: string[]; onDone?: () => void; children?: ReactNode }) {
  const { data, addToList, createList } = useMedia(); const [name, setName] = useState('');
  const lists = data.md_lists.filter((l) => l.kind === kind).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <span className="row" style={{ gap: 6 }}>
      <select className="select" value="" aria-label="Add to list" onChange={(e) => { if (e.target.value) void addToList(e.target.value, ids).then(onDone); }}>
        <option value="">Add to list…</option>{lists.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
      <form className="row" style={{ gap: 6 }} onSubmit={async (e) => { e.preventDefault(); const n = name.trim(); if (!n) return; setName(''); const id = lists.find((l) => l.name.toLowerCase() === n.toLowerCase())?.id ?? await createList(kind, n).catch(() => null); if (id) { await addToList(id, ids); onDone?.(); } }}>
        <input className="input" style={{ width: 120 }} placeholder="or a new list" value={name} onChange={(e) => setName(e.target.value)} />{name.trim() && <button className="btn">Add</button>}</form>{children}
    </span>
  );
}
