import { closestCenter, DndContext, KeyboardSensor, PointerSensor, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { arrayMove, rectSortingStrategy, SortableContext, sortableKeyboardCoordinates, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { PickTile, SelectButton, SelectionProvider } from '../../components/Select';
import { fmtDate, MoreMenu } from '../../components/ui';
import { shownRating, sortDate, titleKey } from '../logic';
import { useMedia } from '../store';
import { itemPath, KINDS, plural, type Kind, type MediaItem } from '../types';
import { MediaTile, Poster, starText } from '../ui';
import { MediaBulkBar } from './Library';

type Field = 'creator' | 'studio' | 'franchise';
const useKind = (kind: Kind) => { const { data } = useMedia(); return useMemo(() => data.md_items.filter((i) => i.kind === kind), [data.md_items, kind]); };
const average = (xs: MediaItem[]) => { const r = xs.map(shownRating).filter((x): x is number => x != null); return r.length ? r.reduce((a, b) => a + b, 0) / r.length : null; };

/** Directors, studios or franchises, with how many you have and your average rating. */
export function Browse({ kind }: { kind: Kind }) {
  const k = KINDS[kind]; const { field = 'franchise' } = useParams() as { field?: Field }; const items = useKind(kind); const [sp, setSp] = useSearchParams(); const q = sp.get('q') ?? ''; const sort = sp.get('sort') ?? 'count';
  const rows = useMemo(() => {
    const m = new Map<string, MediaItem[]>(); for (const i of items) { const v = i[field]; if (v) { const a = m.get(v); if (a) a.push(i); else m.set(v, [i]); } }
    const out = [...m].map(([name, xs]) => ({ name, xs, avg: average(xs), rated: xs.filter((x) => shownRating(x) != null).length })).filter((r) => titleKey(r.name).includes(titleKey(q)));
    return out.sort((a, b) => (sort === 'name' ? 0 : sort === 'avg' ? (b.avg ?? 0) - (a.avg ?? 0) || b.rated - a.rated : b.xs.length - a.xs.length) || a.name.localeCompare(b.name));
  }, [items, field, q, sort]);
  const label = { creator: k.creator ?? '', studio: k.studio, franchise: k.franchise }[field]; const [n, setN] = useState(200);
  const set = (a: string, b: string) => { const x = new URLSearchParams(sp); if (b) x.set(a, b); else x.delete(a); setSp(x, { replace: true }); };
  return (
    <div><div className="row" style={{ marginBottom: 14 }}><h1 className="h-page">{plural(label)}</h1><span className="muted num">{rows.length}</span><span className="spacer" /><input className="input" type="search" placeholder="Search" aria-label={`Search ${plural(label).toLowerCase()}`} value={q} onChange={(e) => set('q', e.target.value)} />
      <div className="seg">{[['count', 'Most'], ['avg', 'Best rated'], ['name', 'A–Z']].map(([v, t]) => <button key={v} className={sort === v ? 'on' : ''} onClick={() => set('sort', v === 'count' ? '' : v)}>{t}</button>)}</div></div>
      {!rows.length ? <div className="empty">Nothing here yet.</div> : <table className="table"><tbody>{rows.slice(0, n).map((r) => <tr key={r.name}><td><Link to={`${k.path}/by/${field}/${encodeURIComponent(r.name)}`} style={{ fontWeight: 600 }}>{r.name}</Link></td><td className="num muted" style={{ width: 90 }}>{r.xs.length} {r.xs.length === 1 ? k.one : k.many}</td><td className="num" style={{ width: 130 }}>{r.avg != null && <><span className="mini-star">★</span> {r.avg.toFixed(1)} <span className="muted small">({r.rated})</span></>}</td></tr>)}</tbody></table>}
      {rows.length > n && <button className="btn" style={{ marginTop: 14 }} onClick={() => setN(n + 400)}>Show more</button>}</div>
  );
}

export function ByPage({ kind }: { kind: Kind }) {
  const k = KINDS[kind]; const { field = 'franchise', name = '' } = useParams() as { field?: Field; name?: string }; const items = useKind(kind); const { change } = useMedia(); const nav = useNavigate();
  const xs = useMemo(() => items.filter((i) => i[field] === name).sort((a, b) => sortDate(a).localeCompare(sortDate(b))), [items, field, name]); const avg = average(xs);
  const picks = useMemo(() => xs.map((i) => ({ type: 'media' as const, id: i.id })), [xs]); const label = { creator: k.creator ?? '', studio: k.studio, franchise: k.franchise }[field];
  const rename = () => { const to = window.prompt(`New name for ${name}. Using a name you already have joins the two.`, name)?.trim(); if (!to || to === name) return; const t = new Date().toISOString();
    void change({ save: { md_items: xs.map((i) => ({ ...i, [field]: to, updated_at: t })) } }, `Renamed ${name} to ${to}`).then(() => nav(`${k.path}/by/${field}/${encodeURIComponent(to)}`, { replace: true }), () => undefined); };
  return (
    <SelectionProvider all={picks}><div className="kicker"><Link className="muted" to={`${k.path}/browse/${field}`}>{label}</Link></div>
      <div className="row" style={{ marginBottom: 16 }}><h1 className="h-page">{name}</h1><span className="muted num">{xs.length} {xs.length === 1 ? k.one : k.many}{avg != null && <> · <span className="mini-star">★</span> {avg.toFixed(1)}</>}</span><span className="spacer" /><button className="btn" onClick={rename} disabled={!xs.length}>Rename</button><SelectButton /></div>
      {xs.length ? <div className="grid posters">{xs.map((i, n) => <PickTile key={i.id} item={picks[n]} order={picks}><MediaTile i={i} /></PickTile>)}</div> : <div className="empty">Nothing here.</div>}<MediaBulkBar kind={kind} /></SelectionProvider>
  );
}

export function MediaLists({ kind }: { kind: Kind }) {
  const k = KINDS[kind]; const { data, items, createList } = useMedia(); const nav = useNavigate(); const [name, setName] = useState('');
  const lists = data.md_lists.filter((l) => l.kind === kind).sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div><div className="row" style={{ marginBottom: 16 }}><h1 className="h-page">Lists</h1><span className="spacer" /><form className="row" onSubmit={async (e) => { e.preventDefault(); if (!name.trim()) return; try { nav(`${k.path}/list/${await createList(kind, name.trim())}`); } catch { /* the message says why */ } }}><input className="input" placeholder="New list" aria-label="New list name" value={name} onChange={(e) => setName(e.target.value)} /><button className="btn primary" disabled={!name.trim()}>Create</button></form></div>
      {!lists.length ? <div className="empty">No lists yet.</div> : <div className="grid list-tiles">{lists.map((l) => { const on = data.md_list_items.filter((x) => x.list_id === l.id).sort((a, b) => a.position - b.position); return (
        <Link key={l.id} className="tile" to={`${k.path}/list/${l.id}`}><div className="list-strip">{on.slice(0, 4).map((x) => { const i = items.get(x.item_id); return i && <Poster key={x.id} src={i.poster_url} title={i.title} />; })}</div><div className="t">{l.name}</div><div className="s">{on.length} {on.length === 1 ? k.one : k.many}</div></Link>); })}</div>}</div>
  );
}

function SortTile({ id, children }: { id: string; children: React.ReactNode }) {
  const s = useSortable({ id });
  return <div ref={s.setNodeRef} style={{ transform: CSS.Transform.toString(s.transform), transition: s.transition, opacity: s.isDragging ? 0.6 : 1, position: 'relative', zIndex: s.isDragging ? 5 : undefined }}><span className="tile-handle always"><button type="button" className="drag-handle" aria-label="Drag to reorder" {...s.attributes} {...s.listeners}>⋮⋮</button></span>{children}</div>;
}
export function MediaListPage({ kind }: { kind: Kind }) {
  const { id = '' } = useParams(); const k = KINDS[kind]; const { data, items, change } = useMedia(); const nav = useNavigate(); const [moving, setMoving] = useState(false);
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }));
  const list = data.md_lists.find((l) => l.id === id); const rows = useMemo(() => data.md_list_items.filter((x) => x.list_id === id && items.has(x.item_id)).sort((a, b) => a.position - b.position), [data.md_list_items, id, items]);
  const picks = useMemo(() => rows.map((r) => ({ type: 'media' as const, id: r.item_id })), [rows]);
  if (!list) return <div className="empty">That list isn't there any more. <Link to={`${k.path}/lists`}>All lists</Link></div>;
  const save = (patch: Partial<typeof list>, label: string) => void change({ save: { md_lists: [{ ...list, ...patch, updated_at: new Date().toISOString() }] } }, label).catch(() => undefined);
  const drag = (e: DragEndEvent) => { if (!e.over || e.active.id === e.over.id) return; const a = rows.findIndex((r) => r.id === e.active.id), b = rows.findIndex((r) => r.id === e.over!.id);
    const next = arrayMove(rows, a, b).map((r, position) => ({ ...r, position })); const was = new Map(rows.map((r) => [r.id, r.position])); void change({ save: { md_list_items: next.filter((r) => was.get(r.id) !== r.position) } }, `Reordered ${list.name}`, { quiet: true }).catch(() => undefined); };
  const drop = (ids: string[]) => { const s = new Set(ids); void change({ drop: { md_list_items: rows.filter((r) => s.has(r.item_id)).map((r) => r.id) } }, `Removed ${ids.length === 1 ? items.get(ids[0])?.title : ids.length} from ${list.name}`).catch(() => undefined); };
  return (
    <SelectionProvider all={picks}><div className="kicker"><Link className="muted" to={`${k.path}/lists`}>Lists</Link></div>
      <div className="row" style={{ marginBottom: 6 }}><h1 className="h-page">{list.name}</h1><span className="muted num">{rows.length}</span><span className="spacer" />
        <button className={`btn${moving ? ' primary' : ''}`} onClick={() => setMoving(!moving)}>{moving ? 'Done' : 'Reorder'}</button>{!moving && <SelectButton />}
        <MoreMenu><button className="btn" onClick={() => { const n = window.prompt('Name', list.name)?.trim(); if (n) save({ name: n }, `Renamed to ${n}`); }}>Rename…</button><button className="btn" onClick={() => { const d = window.prompt('Description', list.description ?? ''); if (d !== null) save({ description: d.trim() || null }, 'Description changed'); }}>Description…</button><button className="btn" onClick={() => save({ ranked: !list.ranked }, list.ranked ? 'Numbers hidden' : 'Numbers shown')}>{list.ranked ? 'Hide' : 'Show'} numbers</button>
          <button className="btn danger" onClick={() => { void change({ drop: { md_lists: [id], md_list_items: data.md_list_items.filter((x) => x.list_id === id).map((x) => x.id) } }, `Deleted the list ${list.name}`).catch(() => undefined); nav(`${k.path}/lists`); }}>Delete list</button></MoreMenu></div>
      {list.description && <p className="muted" style={{ marginTop: 0 }}>{list.description}</p>}<ListAdd kind={kind} listId={id} on={new Set(rows.map((r) => r.item_id))} />
      {!rows.length ? <div className="empty">Nothing on this list yet. Search above to add {k.many} you have.</div> : <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={drag}><SortableContext items={rows.map((r) => r.id)} strategy={rectSortingStrategy}><div className="grid posters">{rows.map((r, n) => { const tile = <MediaTile i={items.get(r.item_id)!} rank={list.ranked ? n + 1 : undefined} />; return moving ? <SortTile key={r.id} id={r.id}>{tile}</SortTile> : <PickTile key={r.id} item={picks[n]} order={picks}>{tile}</PickTile>; })}</div></SortableContext></DndContext>}
      <MediaBulkBar kind={kind} extra={{ label: 'Take off list', run: drop }} /></SelectionProvider>
  );
}
function ListAdd({ kind, listId, on }: { kind: Kind; listId: string; on: Set<string> }) {
  const all = useKind(kind); const { addToList } = useMedia(); const [q, setQ] = useState(''); const n = titleKey(q);
  const hits = n.length > 1 ? all.filter((i) => titleKey(i.title).includes(n)).sort((a, b) => Number(titleKey(b.title).startsWith(n)) - Number(titleKey(a.title).startsWith(n)) || a.title.length - b.title.length).slice(0, 10) : [];
  return <div style={{ position: 'relative', maxWidth: 380, margin: '10px 0 16px' }}><input className="input" type="search" style={{ width: '100%' }} placeholder={`Add ${KINDS[kind].many} to this list`} aria-label={`Add ${KINDS[kind].many} to this list`} value={q} onChange={(e) => setQ(e.target.value)} />
    {hits.length > 0 && <div className="dropdown">{hits.map((i) => <button key={i.id} type="button" className="btn ghost dd-item" style={{ width: '100%', textAlign: 'left' }} disabled={on.has(i.id)} onClick={() => void addToList(listId, [i.id])}><Poster src={i.poster_url} title={i.title} size={24} /><span>{i.title} <span className="muted num">{i.year}</span></span><span className="spacer" />{on.has(i.id) && <span className="small muted">On it</span>}</button>)}</div>}</div>;
}

export function Diary({ kind }: { kind: Kind }) {
  const { data, items } = useMedia(); const k = KINDS[kind]; const [n, setN] = useState(200);
  const rows = useMemo(() => data.md_log.filter((l) => items.get(l.item_id)?.kind === kind).sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at)), [data.md_log, items, kind]);
  const months = useMemo(() => { const m = new Map<string, typeof rows>(); for (const l of rows.slice(0, n)) { const key = l.date.slice(0, 7); m.set(key, [...(m.get(key) ?? []), l]); } return [...m]; }, [rows, n]);
  return <div><h1 className="h-page">Diary</h1>{!rows.length && <div className="empty" style={{ marginTop: 16 }}>Nothing yet. Open a {k.one} and press “Add to diary” to note the day you {k.verb} it.</div>}
    {months.map(([m, ls]) => <section key={m}><h2 className="h-sec">{new Date(`${m}-15T12:00`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })} <span className="muted num">{ls.length}</span></h2>
      <table className="table"><tbody>{ls.map((l) => { const i = items.get(l.item_id)!; return <tr key={l.id}><td className="num muted" style={{ width: 90, whiteSpace: 'nowrap' }}>{fmtDate(l.date).replace(/ \d{4}$/, '')}</td><td className="thumb"><Link to={itemPath(i)}><Poster src={i.poster_url} title={i.title} size={26} /></Link></td><td><Link to={itemPath(i)} style={{ fontWeight: 600 }}>{i.title}</Link> <span className="muted num">{i.year}</span>{l.note && <div className="small muted">{l.note}</div>}</td><td className="mini-star">{l.rating ? starText(l.rating) : ''}</td><td className="small muted">{l.again ? 'Again' : ''}</td></tr>; })}</tbody></table></section>)}
    {rows.length > n && <button className="btn" onClick={() => setN(n + 400)}>Show more</button>}</div>;
}

// ——— Charts: one measure each, so one colour throughout ———
function Bars({ rows, digits = 0 }: { rows: { label: string; to?: string; value: number; sub?: string }[]; digits?: number }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <p className="muted small">Not enough yet.</p>;
  return <div role="table">{rows.map((r) => <div key={r.label} className="bar-row" role="row" title={`${r.label}: ${r.value.toFixed(digits)}${r.sub ? ` (${r.sub})` : ''}`}><span role="cell" className="clip">{r.to ? <Link to={r.to}>{r.label}</Link> : r.label}</span><span role="cell"><div className="bar" style={{ width: `${(r.value / max) * 100}%`, borderRadius: '0 4px 4px 0' }} /></span><span role="cell" className="num" style={{ textAlign: 'right' }}>{r.value.toFixed(digits)}</span></div>)}</div>;
}
export function MediaCharts({ kind }: { kind: Kind }) {
  const k = KINDS[kind]; const all = useKind(kind); const { data, items } = useMedia();
  const c = useMemo(() => {
    const seen = all.filter((i) => i.status && ![k.want, 'Never start'].includes(i.status)); const rated = seen.filter((i) => shownRating(i) != null);
    const group = (f: (i: MediaItem) => string[]) => { const m = new Map<string, MediaItem[]>(); for (const i of seen) for (const x of f(i)) m.set(x, [...(m.get(x) ?? []), i]); return [...m]; };
    const most = (g: [string, MediaItem[]][], to: (n: string) => string) => g.map(([label, xs]) => ({ label, value: xs.length, to: to(label) })).sort((a, b) => b.value - a.value || a.label.localeCompare(b.label)).slice(0, 12);
    const best = (g: [string, MediaItem[]][], to: (n: string) => string) => g.map(([label, xs]) => ({ label, xs: xs.filter((x) => shownRating(x) != null) })).filter((x) => x.xs.length >= 3).map((x) => ({ label: x.label, value: average(x.xs)!, sub: `${x.xs.length} rated`, to: to(x.label) })).sort((a, b) => b.value - a.value || b.label.localeCompare(a.label)).slice(0, 12);
    const by = (f: Field) => (n: string) => `${k.path}/by/${f}/${encodeURIComponent(n)}`; const lead: Field = k.creator && all.some((i) => i.creator) ? 'creator' : 'studio';
    const decades = group((i) => (i.year ? [`${Math.floor(i.year / 10) * 10}s`] : [])).map(([label, xs]) => ({ label, value: xs.length, to: `${k.path}?decade=${label.slice(0, 4)}` })).sort((a, b) => a.label.localeCompare(b.label));
    const people = group((i) => (i[lead] ? [i[lead]!] : [])); const genres = group((i) => i.genres); const fr = group((i) => (i.franchise ? [i.franchise] : []));
    return { seen, rated, avg: average(rated), lead, decades, ratings: [5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5, 1, 0.5].map((r) => ({ label: `${starText(r)}`, value: rated.filter((i) => shownRating(i) === r).length })).filter((r) => r.value), most: most(people, by(lead)), best: best(people, by(lead)),
      genres: most(genres, (g) => `${k.path}?genre=${encodeURIComponent(g)}`), franchises: most(fr, by('franchise')), top: [...rated].sort((a, b) => shownRating(b)! - shownRating(a)! || Number(b.favorite) - Number(a.favorite) || sortDate(b).localeCompare(sortDate(a))).slice(0, 12) };
  }, [all, k]);
  const year = String(new Date().getFullYear()); const thisYear = data.md_log.filter((l) => l.date.startsWith(year) && items.get(l.item_id)?.kind === kind).length;
  const stats: [string, string][] = [[c.seen.length.toLocaleString(), k.verb], [c.rated.length.toLocaleString(), 'rated'], [c.avg?.toFixed(2) ?? '–', 'average rating'], [String(all.filter((i) => i.status === k.want).length), `on your ${k.want.toLowerCase()}`], [String(thisYear), `in your ${year} diary`]];
  const lead = c.lead === 'creator' ? k.creator! : k.studio;
  return <div><h1 className="h-page">Charts</h1><div className="stat-row">{stats.map(([v, l]) => <div key={l}><strong className="num">{v}</strong><span className="muted small">{l}</span></div>)}</div>
    <h2 className="h-sec">Top rated</h2><div className="grid posters">{c.top.map((i) => <MediaTile key={i.id} i={i} />)}</div>
    <div className="chart-grid"><section><h2 className="h-sec">Your ratings</h2><Bars rows={c.ratings} /></section><section><h2 className="h-sec">By decade</h2><Bars rows={c.decades} /></section><section><h2 className="h-sec">Most {k.verb}: {plural(lead).toLowerCase()}</h2><Bars rows={c.most} /></section><section><h2 className="h-sec">Best rated: {plural(lead).toLowerCase()} <span className="muted">3 or more rated</span></h2><Bars rows={c.best} digits={2} /></section>
      {c.genres.length > 0 && <section><h2 className="h-sec">Genres</h2><Bars rows={c.genres} /></section>}{c.franchises.length > 0 && <section><h2 className="h-sec">{plural(k.franchise)}</h2><Bars rows={c.franchises} /></section>}</div></div>;
}
