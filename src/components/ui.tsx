import { plainNote } from '../lib/noteFormat';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { coversOf } from '../lib/editions';
import { LINK_META, searchLinks } from '../lib/links';
import { releaseArtists, useStore } from '../lib/store';
import type { Artist, EntityType, LinkKey, Links, Release } from '../lib/types';

export function hue(s: string) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }

export function Cover({ src, title, round, size, eager }: { src?: string | null; title: string; round?: boolean; size?: number; eager?: boolean }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [src]);
  const style = size ? { width: size, height: size, flex: `0 0 ${size}px` } : undefined;
  const h = hue(title);
  return (
    <div className={`cover${round ? ' avatar' : ''}`} style={style}>
      {src && !broken
        ? <img src={src} alt="" loading={eager ? 'eager' : 'lazy'} referrerPolicy="no-referrer" onError={() => setBroken(true)} />
        : <div className="ph" style={{ background: `linear-gradient(160deg, hsl(${h} 32% 42%), hsl(${(h + 40) % 360} 38% 22%))`, fontSize: size && size < 60 ? 10 : undefined }}>{size && size < 60 ? '' : title}</div>}
    </div>
  );
}

/**
 * An album's cover. When it has a deluxe edition with different art, arrows (or a swipe) go back and forth between them.
 * `wrap` puts the picture inside a link or button (it's told whose cover is showing); the arrows stay outside it.
 */
export function AlbumCover({ r, src, title, eager, wrap }: { r?: Release; src?: string | null; title: string; eager?: boolean; wrap?: (cover: ReactNode, shownId?: string) => ReactNode }) {
  const { ix } = useStore();
  const all = r ? coversOf(ix, r) : [];
  const [i, setI] = useState(0);
  const from = useRef<{ x: number; y: number } | null>(null); const swiped = useRef(false);
  const at = i < all.length ? i : 0;
  const many = all.length > 1;
  const cover = <Cover src={many ? all[at].url : src ?? r?.artwork_url} title={title} eager={eager} />;
  if (!many) return <>{wrap ? wrap(cover, r?.id) : cover}</>;
  const step = (n: number) => setI((at + n + all.length) % all.length);
  return (
    <div className="flip" onTouchStart={(e) => { swiped.current = false; from.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; }}
      onTouchEnd={(e) => {
        const f = from.current; from.current = null; if (!f) return;
        const dx = e.changedTouches[0].clientX - f.x, dy = e.changedTouches[0].clientY - f.y;
        if (Math.abs(dx) > 28 && Math.abs(dx) > Math.abs(dy) * 1.4) { swiped.current = true; step(dx < 0 ? 1 : -1); window.setTimeout(() => { swiped.current = false; }, 400); }
      }}
      onClickCapture={(e) => { if (swiped.current) { e.preventDefault(); e.stopPropagation(); swiped.current = false; } }}>
      {wrap ? wrap(cover, all[at].id) : cover}
      <button type="button" className="flip-btn prev" aria-label="Previous cover" title={all[(at - 1 + all.length) % all.length].title} onClick={() => step(-1)}>‹</button>
      <button type="button" className="flip-btn next" aria-label="Next cover" title={all[(at + 1) % all.length].title} onClick={() => step(1)}>›</button>
      <span className="flip-dots" aria-hidden>{all.map((c, n) => <i key={c.url} className={n === at ? 'on' : ''} />)}</span>
    </div>
  );
}

export function Stars({ value, onChange, small }: { value?: number | null; onChange?: (v: number | null) => void; small?: boolean }) {
  const v = value ?? 0;
  return (
    <span className={`stars${small ? ' sm' : ''}${onChange ? '' : ' ro'}`} role={onChange ? 'radiogroup' : undefined} aria-label={`Rating ${v || 'none'} of 5`}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} type="button" className={n <= v ? 'on' : ''} tabIndex={onChange ? 0 : -1}
          aria-label={`${n} star${n > 1 ? 's' : ''}`} disabled={!onChange}
          onClick={() => onChange?.(v === n ? null : n)}>★</button>
      ))}
    </span>
  );
}

export function Fav({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return <button type="button" className={`fav${on ? ' on' : ''}`} aria-pressed={on} aria-label={on ? 'Remove favourite' : 'Add favourite'} title={on ? 'Favourite' : 'Mark as favourite'} onClick={onToggle}>♥</button>;
}

/** Rating + favourite for any entity, compact. */
export function QuickRate({ type, id }: { type: EntityType; id: string }) {
  const { annotation, annotate } = useStore();
  const a = annotation(type, id);
  return (
    <span className="row" style={{ gap: 4, flexWrap: 'nowrap' }}>
      <Stars value={a?.rating} onChange={(rating) => annotate(type, id, { rating })} />
      <Fav on={!!a?.favorite} onToggle={() => annotate(type, id, { favorite: !a?.favorite })} />
    </span>
  );
}

/** Pinned links are solid; links we haven't pinned yet fall back to a search on that site (dashed). */
/** Small round icons for the links you've saved (artist and label pages). Missing ones aren't shown; Edit links adds them. */
export function LinkIcons({ links, onEdit }: { links: Links; onEdit?: () => void }) {
  const shown = LINK_META.filter((m) => links[m.key]);
  const host = (u: string) => { try { return new URL(u).hostname; } catch { return ''; } };
  return (
    <div className="link-icons">
      {shown.map((m) => <a key={m.key} className="link-ico" href={links[m.key]} target="_blank" rel="noreferrer" title={m.label} aria-label={m.label}>
        <img src={`https://icons.duckduckgo.com/ip3/${host(links[m.key]!)}.ico`} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { (e.currentTarget as HTMLImageElement).replaceWith(document.createTextNode(m.label.slice(0, 2))); }} /></a>)}
      {onEdit && <button className="link-ico" onClick={onEdit} title="Edit links" aria-label="Edit links">✎</button>}
    </div>
  );
}

/** Closes a small menu when you click anywhere else or press Escape. */
function useMenu() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);
  return { open, setOpen, ref };
}

/** A ⋯ button that opens a short menu of less-used actions. Closes when you click anywhere else. */
export function MoreMenu({ children, label = '⋯' }: { children: ReactNode; label?: ReactNode }) {
  const { open, setOpen, ref } = useMenu();
  return (
    <div className="more-menu" ref={ref}>
      <button className="btn" aria-label="More actions" aria-expanded={open} onClick={() => setOpen(!open)}>{label}</button>
      {open && <div className="more-pop" onClick={(e) => { if ((e.target as HTMLElement).closest('button')) setOpen(false); }}>{children}</div>}
    </div>
  );
}

/** A drop-down that stays open while you tick things in it. */
export function Popover({ children, label, on }: { children: ReactNode; label: string; on?: boolean }) {
  const { open, setOpen, ref } = useMenu();
  return (
    <div className="more-menu" ref={ref}>
      <button type="button" className={`btn${on ? ' on' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}>{label} <span aria-hidden>▾</span></button>
      {open && <div className="more-pop tall">{children}</div>}
    </div>
  );
}

export function LinkBar({ links, kind, name, artist, onEdit, extra }: { links: Links; kind: 'artist' | 'release' | 'track' | 'label'; name: string; artist?: string; onEdit?: () => void; extra?: ReactNode }) {
  const fallback = searchLinks(kind, name, artist);
  const shown = LINK_META.filter((m) => links[m.key] || fallback[m.key]);
  return (
    <div className="links">
      {shown.map((m) => {
        const pinned = links[m.key];
        return <a key={m.key} className={`link${pinned ? '' : ' search'}`} href={pinned ?? fallback[m.key]} target="_blank" rel="noreferrer" title={pinned ? `Open on ${m.label}` : `Search ${m.label}`}>{m.label}</a>;
      })}
      {extra}
      {onEdit && <button className="btn sm ghost" onClick={onEdit}>Edit links</button>}
    </div>
  );
}

export function LinksEditor({ links, onSave, onClose }: { links: Links; onSave: (l: Links) => void; onClose: () => void }) {
  const [v, setV] = useState<Links>({ ...links });
  return (
    <Modal title="Edit links" onClose={onClose}>
      <p className="small muted" style={{ marginTop: -8 }}>Paste the exact page for each site. Leave blank to fall back to a search.</p>
      <div className="form-grid">
        {LINK_META.map((m) => (
          <label key={m.key}><span className="label">{m.label}</span>
            <input className="input" style={{ width: '100%' }} value={v[m.key] ?? ''} placeholder="https://…"
              onChange={(e) => setV({ ...v, [m.key]: e.target.value.trim() || undefined })} /></label>
        ))}
      </div>
      <div className="row" style={{ marginTop: 18 }}><span className="spacer" /><button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" onClick={() => { const clean = Object.fromEntries(Object.entries(v).filter(([, x]) => x)) as Links; onSave(clean); onClose(); }}>Save links</button></div>
    </Modal>
  );
}

export function Modal({ title, onClose, children, wide, big }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; /** Most of the window, for writing in. */ big?: boolean }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, [onClose]);
  return (
    <div className="modal-bg" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} style={big ? { width: '80vw', minHeight: '80vh', display: 'flex', flexDirection: 'column' } : wide ? { width: 'min(980px, 100%)' } : undefined}>
        <div className="row" style={{ marginBottom: 4 }}><h2 style={{ margin: 0 }}>{title}</h2><span className="spacer" /><button className="btn ghost sm" onClick={onClose} aria-label="Close">Close</button></div>
        <div style={big ? { marginTop: 14, flex: 1, display: 'flex', flexDirection: 'column' } : { marginTop: 14 }}>{children}</div>
      </div>
    </div>
  );
}

export function AddToList({ type, id }: { type: EntityType; id: string }) {
  const { data, addToList, upsert } = useStore();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  if (!open) return <button className="btn" onClick={() => setOpen(true)}>Add to list</button>;
  return (
    <span className="row">
      <select className="select" autoFocus defaultValue="" onChange={async (e) => { if (e.target.value) { await addToList(e.target.value, type, id); setOpen(false); } }}>
        <option value="" disabled>Choose a list…</option>
        {[...data.lists].filter((l) => l.kind !== 'folder' && (type === 'artist' ? l.kind !== 'playlist' : l.kind !== 'artists')).sort((a, b) => a.name.localeCompare(b.name)).map((l) => <option key={l.id} value={l.id}>{l.name}{l.kind === 'artists' ? ' (artists)' : ''}</option>)}
      </select>
      <input className="input" placeholder="or new list name" value={name} onChange={(e) => setName(e.target.value)} style={{ width: 160 }} />
      <button className="btn" disabled={!name.trim()} onClick={async () => {
        const id2 = crypto.randomUUID();
        await upsert('lists', [{ id: id2, name: name.trim(), ranked: false, kind: type === 'artist' ? 'artists' : 'list', created_at: new Date().toISOString(), updated_at: new Date().toISOString() }]);
        await addToList(id2, type, id); setOpen(false); setName('');
      }}>Create</button>
      <button className="btn ghost" onClick={() => setOpen(false)}>Cancel</button>
    </span>
  );
}

/** Artist credit text with each credited artist linked. */
export function Credits({ release }: { release: Release }) {
  const { ix } = useStore();
  const artists = releaseArtists(ix, release.id);
  if (!artists.length) return <span>{release.artist_credit}</span>;
  const credit = release.artist_credit ?? artists.map((a) => a.name).join(' & ');
  // Link names in place where they appear in the credit string; otherwise list them.
  const parts: ReactNode[] = []; let rest = credit; let k = 0;
  for (const a of artists) {
    const i = rest.toLowerCase().indexOf(a.name.toLowerCase());
    if (i < 0) continue;
    if (i > 0) parts.push(<span key={k++}>{rest.slice(0, i)}</span>);
    parts.push(<Link key={k++} to={`/artist/${a.id}`}>{rest.slice(i, i + a.name.length)}</Link>);
    rest = rest.slice(i + a.name.length);
  }
  if (rest) parts.push(<span key={k++}>{rest}</span>);
  return <span>{parts}</span>;
}

/** Stars and heart over the bottom of a cover: shown on hover (always on touch screens). */
export function TileRate({ type, id, inline }: { type: EntityType; id: string; inline?: boolean }) {
  const { annotation, annotate } = useStore();
  const a = annotation(type, id);
  return (
    <div className={inline ? 'tile-rate-inline' : 'tile-rate'}>
      <Stars small value={a?.rating} onChange={(rating) => annotate(type, id, { rating })} />
      <Fav on={!!a?.favorite} onToggle={() => annotate(type, id, { favorite: !a?.favorite })} />
    </div>
  );
}

export function ReleaseTile({ r, showArtist = true }: { r: Release; showArtist?: boolean }) {
  const { annotation } = useStore();
  const a = annotation('release', r.id);
  return (
    <div className="tile">
      <div className="tile-cover">
        <AlbumCover r={r} title={r.title} wrap={(c) => <Link to={`/release/${r.id}`} aria-label={`${r.title} by ${r.artist_credit}`}>{c}</Link>} />
        <TileRate type="release" id={r.id} />
      </div>
      <div className="t"><Link to={`/release/${r.id}`}>{r.title}</Link></div>
      {showArtist && <div className="s"><Credits release={r} /></div>}
      <div className="meta"><span className="num">{r.year ?? '—'}</span><span>{r.type}</span>
        {a?.rating ? <span className="mini-star">{'★'.repeat(a.rating)}</span> : null}
        {a?.favorite && <span style={{ color: 'var(--fav)' }}>♥</span>}</div>
    </div>
  );
}

export function ArtistTile({ a, sub }: { a: Artist; sub?: string }) {
  const { annotation } = useStore();
  const an = annotation('artist', a.id);
  return (
    <div className="tile">
      <Link to={`/artist/${a.id}`}><Cover src={a.image_url} title={a.name} round /></Link>
      <div className="t" style={{ textAlign: 'center' }}><Link to={`/artist/${a.id}`}>{a.name}</Link>{an?.favorite && <span style={{ color: 'var(--fav)' }}> ♥</span>}</div>
      {sub && <div className="s" style={{ textAlign: 'center' }}>{sub}</div>}
    </div>
  );
}

export const LINK_KEYS = LINK_META.map((m) => m.key) as LinkKey[];
export const fmtDate = (d?: string | null) => d ? new Date(d + 'T12:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
export const fmtMs = (ms?: number | null) => ms ? `${Math.floor(ms / 60000)}:${String(Math.round((ms % 60000) / 1000)).padStart(2, '0')}` : '';

/** Top-left of an artist / producer / label page: what it is, a heart to favourite it, and Edit. */
export function PageKicker({ type, id, label, onEdit }: { type: EntityType; id: string; label: ReactNode; onEdit: () => void }) {
  const { annotation, annotate } = useStore();
  const a = annotation(type, id);
  return (
    <div className="kicker">
      <span className="muted">{label}</span>
      <Fav on={!!a?.favorite} onToggle={() => annotate(type, id, { favorite: !a?.favorite })} />
      <button type="button" className="btn sm" onClick={onEdit}>Edit</button>
    </div>
  );
}

/** Reviews or notes written on a person or label before those boxes were removed — shown so nothing is hidden. */
export function OldNotes({ type, id }: { type: EntityType; id: string }) {
  const { annotation } = useStore();
  const a = annotation(type, id);
  if (!a?.review && !a?.notes) return null;
  return <div className="small muted" style={{ maxWidth: '68ch', whiteSpace: 'pre-wrap', margin: '0 0 16px' }}>{plainNote(a.review)}{a.review && a.notes ? '\n\n' : ''}{a.notes}</div>;
}
