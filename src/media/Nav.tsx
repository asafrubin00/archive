import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { shownRating, titleKey } from './logic';
import { fillQueue } from './sources';
import { useMedia } from './store';
import { browseLinks, itemPath, KIND_LIST, KINDS, type Kind, type MediaItem } from './types';
import { Poster, starText } from './ui';

export function MediaNav({ kind }: { kind: Kind }) {
  const k = KINDS[kind]; const { data, undoStep, undo } = useMedia(); const items = data.md_items.filter((i) => i.kind === kind);
  const n = (x: number) => <span className="count">{x.toLocaleString()}</span>; const unsure = items.filter((i) => i.ext.unsure).length;
  return (
    <nav className="nav">
      <NavLink to={k.path} end>{k.label}{n(items.length)}</NavLink>{browseLinks(kind).map(([to, label]) => <NavLink key={to} to={to}>{label}</NavLink>)}
      <NavLink to={`${k.path}/lists`}>Lists{n(data.md_lists.filter((l) => l.kind === kind).length)}</NavLink><NavLink to={`${k.path}/diary`}>Diary</NavLink><NavLink to={`${k.path}/charts`}>Charts</NavLink>
      <div className="nav-sep" /><NavLink to={`${k.path}/find`}>Find &amp; add</NavLink>{unsure > 0 && <Link to={`${k.path}?when=all&missing=unsure`}>Match by hand{n(unsure)}</Link>}<NavLink to={`${k.path}/settings`}>Import &amp; settings</NavLink>
      <div className="nav-sep" /><button type="button" className="nav-btn" disabled={!undoStep} onClick={() => void undo()} title={undoStep?.label}>Undo{undoStep && <span className="count clip">{undoStep.label}</span>}</button>
    </nav>
  );
}

/** Search across movies, TV and games at once, with the section you're in first. */
export function MediaSearch({ kind }: { kind: Kind }) {
  const { data } = useMedia(); const nav = useNavigate(); const [q, setQ] = useState(''); const [open, setOpen] = useState(false); const [sel, setSel] = useState(0); const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.key === '/' && !(e.target as HTMLElement).closest('input,textarea,select')) { e.preventDefault(); box.current?.querySelector('input')?.focus(); } }; window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f); }, []);
  const groups = useMemo(() => {
    const n = titleKey(q); if (n.length < 2) return [];
    const hit = (i: MediaItem) => titleKey(i.title).includes(n) || titleKey(i.creator ?? '').includes(n) || titleKey(i.franchise ?? '').includes(n); const rank = (i: MediaItem) => { const t = titleKey(i.title); return t === n ? 0 : t.startsWith(n) ? 1 : t.includes(n) ? 2 : 3; };
    const found = data.md_items.filter(hit).map((i) => ({ i, r: rank(i) })).sort((a, b) => a.r - b.r || (shownRating(b.i) ?? 0) - (shownRating(a.i) ?? 0)).map((x) => x.i);
    return [kind, ...KIND_LIST.filter((x) => x !== kind)].map((x) => ({ k: x, items: found.filter((i) => i.kind === x).slice(0, x === kind ? 8 : 4) })).filter((g) => g.items.length);
  }, [q, data.md_items, kind]);
  const flat = groups.flatMap((g) => g.items); const go = (to: string) => { nav(to); setOpen(false); setQ(''); (document.activeElement as HTMLElement)?.blur(); }; const online = `${KINDS[kind].path}/find?q=${encodeURIComponent(q.trim())}`;
  return (
    <div className="search" ref={box} onBlur={(e) => { if (!box.current?.contains(e.relatedTarget as Node)) setOpen(false); }}>
      <input className="input" placeholder="Search movies, TV and games  ( / )" aria-label="Search movies, TV and games" value={q} onFocus={() => setOpen(true)} onChange={(e) => { setQ(e.target.value); setOpen(true); setSel(0); }}
        onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); setSel(Math.min(sel + 1, flat.length)); } if (e.key === 'ArrowUp') { e.preventDefault(); setSel(Math.max(0, sel - 1)); } if (e.key === 'Enter' && q.trim()) go(flat[sel] ? itemPath(flat[sel]) : online); if (e.key === 'Escape') setOpen(false); }} />
      {open && q.trim().length > 1 && <div className="dropdown">{groups.map((g) => <div key={g.k}><div className="dd-group">{KINDS[g.k].label}</div>{g.items.map((i) => <Link key={i.id} to={itemPath(i)} className={`dd-item${flat[sel] === i ? ' sel' : ''}`} onClick={() => go(itemPath(i))}><Poster src={i.poster_url} title={i.title} size={26} /><span style={{ minWidth: 0 }}><strong>{i.title}</strong> <span className="muted num">{i.year}</span><div className="small muted">{[i.status, shownRating(i) && starText(shownRating(i)!), i.creator].filter(Boolean).join(' · ')}</div></span></Link>)}</div>)}
        <Link to={online} className={`dd-item${sel === flat.length ? ' sel' : ''}`} onClick={() => go(online)}><strong>Find “{q.trim()}” online</strong></Link></div>}
    </div>
  );
}

export function FillStatus({ kind }: { kind: Kind }) {
  const q = useSyncExternalStore(fillQueue.subscribe, fillQueue.get); if (!q.running) return null;
  return <Link to={`${KINDS[kind].path}/settings`} className="small muted num" style={{ minWidth: 130 }}>Filling in {q.done.toLocaleString()} / {(q.done + q.left).toLocaleString()}<div className="progress" style={{ marginTop: 3 }}><div style={{ width: `${(q.done / Math.max(1, q.done + q.left)) * 100}%` }} /></div></Link>;
}
