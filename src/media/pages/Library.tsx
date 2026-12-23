import { useDeferredValue, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import EditCell from '../../components/EditCell';
import { MultiSelect, RatingSelect, SortSelect, usePref } from '../../components/controls';
import { ImagePicker } from '../../components/ListBits';
import { PickAllCell, PickRow, PickTile, SelectButton, SelectionProvider, useSelection } from '../../components/Select';
import { fmtDate, MoreMenu } from '../../components/ui';
import { parseWhen } from '../../lib/edits';
import { usePageState } from '../../lib/nav';
import { useStore } from '../../lib/store';
import { exportTracker } from '../exporter';
import { fmtAt, isUpcoming, position, rate, setStatus, shownRating, sortDate, titleKey } from '../logic';
import { useMedia } from '../store';
import { itemPath, KINDS, type Kind, type MediaItem } from '../types';
import { ListPicker, MediaTile, NextUp, Poster, RateItem, StatusSelect } from '../ui';
import { ItemForm } from './ItemForm';

const PAGE = 120;
const ratingOk = (f: string, r: number | null) => (!f ? true : f === 'rated' ? r != null : f === 'unrated' ? r == null : r == null ? false : f.startsWith('eq') ? Math.floor(r) === Number(f.slice(2)) : r >= Number(f.slice(2)));

export default function MediaLibrary({ kind }: { kind: Kind }) {
  const k = KINDS[kind]; const { data, saveItem } = useMedia(); const { say } = useStore();
  const [sp, setSp] = useSearchParams(); const [shown, setShown] = usePageState('shown', PAGE);
  const [panel, setPanel] = usePref(`media.${kind}.panel`, false); const [adding, setAdding] = useState(false); const [posterFor, setPosterFor] = useState<MediaItem | null>(null);
  const [prefView, setPrefView] = usePref<'grid' | 'table'>(`media.${kind}.view`, 'grid');
  const get = (x: string) => sp.get(x) ?? '';
  const set = (patch: Record<string, string | null>) => { const n = new URLSearchParams(sp); for (const [a, b] of Object.entries(patch)) if (b) n.set(a, b); else n.delete(a); setSp(n, { replace: true }); setShown(PAGE); };
  const view = get('view') || prefView; const sort = get('sort') || 'date'; const rev = get('rev') === '1'; const when = get('when') || 'released';
  const q = useDeferredValue(get('q'));
  const all = useMemo(() => data.md_items.filter((i) => i.kind === kind), [data.md_items, kind]);
  const opts = useMemo(() => {
    const count = (f: (i: MediaItem) => string[]) => { const c: Record<string, number> = {}; for (const i of all) for (const x of f(i)) c[x] = (c[x] ?? 0) + 1; return c; };
    const az = (c: Record<string, number>) => Object.keys(c).sort((a, b) => a.localeCompare(b));
    const g = count((i) => i.genres), f = count((i) => (i.franchise ? [i.franchise] : [])), s = count((i) => (i.studio ? [i.studio] : []));
    return { genres: az(g), genreN: g, franchises: az(f), studios: az(s), decades: az(count((i) => (i.year ? [String(Math.floor(i.year / 10) * 10)] : []))) };
  }, [all]);

  const matching = useMemo(() => {
    const words = titleKey(q).split(' ').filter(Boolean); const genres = get('genre') ? get('genre').split('|') : [];
    const from = Number(get('from')) || 0, to = Number(get('to')) || 9999; const today = new Date().toISOString().slice(0, 10);
    return all.filter((i) => {
      if (words.length) { const hay = titleKey(`${i.title} ${i.creator ?? ''} ${i.franchise ?? ''} ${i.studio ?? ''} ${i.year ?? ''}`); if (!words.every((w) => hay.includes(w))) return false; }
      if (when === 'released' && isUpcoming(i, today)) return false;
      if (when === 'upcoming' && !isUpcoming(i, today)) return false;
      if (genres.length && !genres.some((g) => i.genres.includes(g))) return false;
      if (get('decade') && Math.floor((i.year ?? 0) / 10) * 10 !== Number(get('decade'))) return false;
      if ((i.year ?? 0) < from || (i.year ?? 0) > to) return false;
      if (!ratingOk(get('rating'), shownRating(i))) return false;
      if (get('franchise') && i.franchise !== get('franchise')) return false;
      if (get('studio') && i.studio !== get('studio')) return false;
      if (get('fav') && !i.favorite) return false;
      if (get('reviewed') && !i.review && !i.notes) return false;
      if (get('missing') === 'poster' && i.poster_url) return false;
      if (get('missing') === 'unsure' && !i.ext.unsure) return false;
      return true;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [all, sp, q, when]);
  const byStatus = useMemo(() => { const c: Record<string, number> = {}; for (const i of matching) c[i.status ?? '-'] = (c[i.status ?? '-'] ?? 0) + 1; return c; }, [matching]);
  const status = get('status');
  const rows = useMemo(() => {
    const out = status ? matching.filter((i) => (i.status ?? '-') === status) : [...matching];
    const str = (f: (i: MediaItem) => string | null) => (a: MediaItem, b: MediaItem) => (f(a) ?? '').localeCompare(f(b) ?? '');
    const newest = (a: MediaItem, b: MediaItem) => sortDate(b).localeCompare(sortDate(a)) || a.title.localeCompare(b.title);
    const [cmp, has]: [(a: MediaItem, b: MediaItem) => number, (i: MediaItem) => boolean] = ({
      date: [newest, (i: MediaItem) => !!sortDate(i)], rating: [(a: MediaItem, b: MediaItem) => (shownRating(b) ?? 0) - (shownRating(a) ?? 0) || newest(a, b), (i: MediaItem) => shownRating(i) != null],
      title: [str((i) => titleKey(i.title)), () => true], creator: [str((i) => i.creator), (i: MediaItem) => !!i.creator], studio: [str((i) => i.studio), (i: MediaItem) => !!i.studio], franchise: [str((i) => i.franchise), (i: MediaItem) => !!i.franchise],
      added: [(a: MediaItem, b: MediaItem) => b.created_at.localeCompare(a.created_at) || newest(a, b), () => true], changed: [(a: MediaItem, b: MediaItem) => b.updated_at.localeCompare(a.updated_at), () => true], status: [str((i) => i.status), (i: MediaItem) => !!i.status],
    } as Record<string, [(a: MediaItem, b: MediaItem) => number, (i: MediaItem) => boolean]>)[sort] ?? [newest, () => true];
    const yes = out.filter(has).sort(cmp); if (rev) yes.reverse();
    return [...yes, ...out.filter((i) => !has(i)).sort(newest)]; // nothing to sort by: always last
  }, [matching, status, sort, rev]);
  const picks = useMemo(() => rows.map((r) => ({ type: 'media' as const, id: r.id })), [rows]);

  const filterKeys = ['genre', 'decade', 'from', 'to', 'rating', 'franchise', 'studio', 'fav', 'reviewed', 'missing']; const active = filterKeys.filter((x) => get(x)).length;
  const head = (key: string, label: string) => <th onClick={() => (sort === key ? set({ rev: rev ? null : '1' }) : set({ sort: key === 'date' ? null : key, rev: null }))} aria-sort={sort === key ? (rev ? 'ascending' : 'descending') : undefined}>{label}{sort === key ? (['date', 'rating', 'added'].includes(key) !== rev ? ' ↓' : ' ↑') : ''}</th>;
  const text = (i: MediaItem, f: 'title' | 'creator' | 'studio' | 'franchise', label: string, node?: React.ReactNode) => (
    <EditCell kind="text" label={label} value={i[f] ?? ''} onSave={(v) => { if (f === 'title' && !v) return; void saveItem({ ...i, [f]: v || null }); }}>{node ?? (i[f] ? <Link to={`${k.path}/by/${f}/${encodeURIComponent(i[f]!)}`}>{i[f]}</Link> : '\u00a0')}</EditCell>);

  if (!all.length) return <Empty kind={kind} onAdd={() => setAdding(true)}>{adding && <ItemForm kind={kind} onClose={() => setAdding(false)} />}</Empty>;
  return (
    <SelectionProvider all={picks}>
      <div className="row" style={{ marginBottom: 14 }}>
        <h1 className="h-page">{k.label}</h1><span className="spacer" />
        <Link className="btn primary" to={`${k.path}/find`}>Find &amp; add</Link>
        <MoreMenu><button className="btn" onClick={() => setAdding(true)}>Add by hand…</button><button className="btn" onClick={() => { exportTracker(kind, all); say(`Exported ${all.length.toLocaleString()} ${k.many}`); }}>Export to Excel</button></MoreMenu>
      </div>
      <div className="row status-tabs" role="group" aria-label="Status">
        <button className={`chip${status ? '' : ' on'}`} onClick={() => set({ status: null })}>All <span className="num">{matching.length.toLocaleString()}</span></button>
        {[...new Set([...k.statuses, ...Object.keys(byStatus).filter((s) => s !== '-')])].filter((s) => byStatus[s] || status === s).map((s) => <button key={s} className={`chip${status === s ? ' on' : ''}`} onClick={() => set({ status: status === s ? null : s })}>{s} <span className="num">{(byStatus[s] ?? 0).toLocaleString()}</span></button>)}
        {(byStatus['-'] || status === '-') && <button className={`chip${status === '-' ? ' on' : ''}`} onClick={() => set({ status: status === '-' ? null : '-' })}>{k.none} <span className="num">{(byStatus['-'] ?? 0).toLocaleString()}</span></button>}
      </div>
      <div className="row" style={{ margin: '12px 0' }}>
        <input className="input" type="search" style={{ width: 220 }} placeholder="Search" aria-label={`Search ${k.many}`} value={get('q')} onChange={(e) => set({ q: e.target.value || null })} />
        <button className={`btn${active ? ' on-accent' : ''}`} aria-expanded={panel} onClick={() => setPanel(!panel)}>Filter{active ? ` (${active})` : ''}</button>
        <div className="seg" role="group" aria-label="Release date">{[['', 'Released'], ['upcoming', 'Upcoming'], ['all', 'All']].map(([v, t]) => <button key={t} className={get('when') === v ? 'on' : ''} onClick={() => set({ when: v || null })}>{t}</button>)}</div>
        <span className="spacer" />
        <SortSelect value={sort} rev={rev} onRev={(r) => set({ rev: r ? '1' : null })} onChange={(v) => set({ sort: v === 'date' ? null : v, rev: null })}
          options={[['date', 'Release date'], ['rating', 'Your rating'], ['title', 'Title A–Z'], ...(k.creator ? [['creator', `${k.creator} A–Z`] as [string, string]] : []), ['added', 'Recently added'], ['changed', 'Recently changed']]} />
        <div className="seg" role="group" aria-label="View">{([['grid', 'Posters'], ['table', 'Table']] as const).map(([v, t]) => <button key={v} className={view === v ? 'on' : ''} onClick={() => { setPrefView(v); set({ view: null }); }}>{t}</button>)}</div>
        <SelectButton />
      </div>
      {panel && <div className="filter-bar panel" aria-label="Filters">
        <div><span className="label">Genre</span><MultiSelect label="Genres" options={opts.genres} counts={opts.genreN} value={get('genre') ? get('genre').split('|') : []} onChange={(v) => set({ genre: v.join('|') || null })} /></div>
        <label className="full-select"><span className="label">Your rating</span><RatingSelect value={get('rating')} onChange={(v) => set({ rating: v || null })} /></label>
        <Pick label="Decade" value={get('decade')} options={opts.decades.map((d) => [d, `${d}s`])} onChange={(v) => set({ decade: v })} />
        <div><span className="label">Years</span><div className="row" style={{ flexWrap: 'nowrap' }}>{(['from', 'to'] as const).map((x) => <input key={x} className="input num" style={{ width: '100%' }} inputMode="numeric" placeholder={x === 'from' ? 'From' : 'To'} aria-label={x === 'from' ? 'From year' : 'To year'} value={get(x)} onChange={(e) => set({ [x]: e.target.value || null })} />)}</div></div>
        <Pick label={k.franchise} value={get('franchise')} options={opts.franchises.map((x) => [x, x])} onChange={(v) => set({ franchise: v })} />
        <Pick label={k.studio} value={get('studio')} options={opts.studios.map((x) => [x, x])} onChange={(v) => set({ studio: v })} />
        <Pick label="Details" value={get('missing')} options={[['poster', 'No poster'], ['unsure', 'Needs matching by hand']]} onChange={(v) => set({ missing: v })} />
        <div className="fb-checks"><label className="row"><input type="checkbox" checked={!!get('fav')} onChange={(e) => set({ fav: e.target.checked ? '1' : null })} /> Favourites only</label>
          <label className="row"><input type="checkbox" checked={!!get('reviewed')} onChange={(e) => set({ reviewed: e.target.checked ? '1' : null })} /> Has a review or notes</label></div>
        {active > 0 && <button className="btn" onClick={() => set(Object.fromEntries(filterKeys.map((x) => [x, null])))}>Clear filters</button>}
      </div>}
      {!rows.length ? <div className="empty">Nothing matches.</div> : view === 'grid' ? (
        <div className="grid posters">{rows.slice(0, shown).map((i, n) => <PickTile key={i.id} item={picks[n]} order={picks}><MediaTile i={i} next={i.status === k.active} /></PickTile>)}</div>
      ) : (
        <div className="table-wrap"><table className="table media-table">
          <thead><tr><PickAllCell order={picks} /><th className="thumb" />{head('title', 'Title')}{k.creator && head('creator', k.creator)}{head('date', kind === 'tv' ? 'First aired' : 'Released')}{head('status', 'Status')}{kind === 'tv' && <th>Progress</th>}{head('rating', 'Rating')}{head('franchise', k.franchise)}{head('studio', k.studio)}</tr></thead>
          <tbody>{rows.slice(0, shown).map((i, n) => (
            <PickRow key={i.id} item={picks[n]} order={picks}>
              <td className="thumb"><EditCell kind="action" label="Poster" onEdit={() => setPosterFor(i)}><Link to={itemPath(i)}><Poster src={i.poster_url} title={i.title} size={26} /></Link></EditCell></td>
              <td>{text(i, 'title', 'Title', <Link to={itemPath(i)} style={{ fontWeight: 600 }}>{i.title}</Link>)}</td>
              {k.creator && <td>{text(i, 'creator', k.creator)}</td>}
              <td className="num muted" style={{ whiteSpace: 'nowrap' }}><EditCell kind="text" label="Date" placeholder="27 Nov 2017 or 2017" value={i.date ?? (i.year ? String(i.year) : '')} onSave={(v) => { const w = parseWhen(v); if (w) void saveItem({ ...i, ...w }); else say(`Couldn't read “${v}” as a date. Try 27 Nov 2017 or 2017`); }}>{i.date ? fmtDate(i.date) : i.year ?? '\u00a0'}</EditCell></td>
              <td><StatusSelect i={i} className="select bare" /></td>
              {kind === 'tv' && <td style={{ whiteSpace: 'nowrap' }}>{i.status === 'Watching' ? <NextUp i={i} /> : <span className="muted num">{(() => { const p = position(i); return p ? fmtAt(p.s, p.e) : ''; })()}</span>}</td>}
              <td><RateItem i={i} /></td>
              <td>{text(i, 'franchise', k.franchise)}</td><td>{text(i, 'studio', k.studio)}</td>
            </PickRow>))}</tbody>
        </table></div>)}
      {rows.length > shown && <div style={{ textAlign: 'center', marginTop: 24 }}><button className="btn" onClick={() => setShown((s) => s + PAGE * 2)}>Show more ({(rows.length - shown).toLocaleString()} left)</button></div>}
      <MediaBulkBar kind={kind} />
      {adding && <ItemForm kind={kind} onClose={() => setAdding(false)} />}
      {posterFor && <ImagePicker title={`Poster for ${posterFor.title}`} onClose={() => setPosterFor(null)} resetLabel={posterFor.poster_url ? 'Remove poster' : undefined} onSet={async (u) => { await saveItem({ ...posterFor, poster_url: u, ext: { ...posterFor.ext, poster_manual: u ? true : undefined } }, u ? 'Poster updated' : 'Poster removed'); }} />}
    </SelectionProvider>
  );
}

function Pick({ label, value, options, onChange }: { label: string; value: string; options: string[][]; onChange: (v: string | null) => void }) {
  return <label className="full-select"><span className="label">{label}</span><select className="select" value={value} onChange={(e) => onChange(e.target.value || null)}><option value="">Any</option>{options.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select></label>;
}
function Empty({ kind, onAdd, children }: { kind: Kind; onAdd: () => void; children?: React.ReactNode }) {
  const k = KINDS[kind];
  return <><h1 className="h-page" style={{ marginBottom: 16 }}>{k.label}</h1><div className="empty">No {k.many} yet.<div className="row" style={{ justifyContent: 'center' }}>
    <Link className="btn primary" to={`${k.path}/settings`}>Import your trackers</Link><Link className="btn" to={`${k.path}/find`}>Find &amp; add</Link><button className="btn" onClick={onAdd}>Add by hand</button></div></div>{children}</>;
}

/** Acting on several at once. Every action here can be undone in one go. */
export function MediaBulkBar({ kind, extra }: { kind: Kind; extra?: { label: string; run: (ids: string[]) => void } }) {
  const sel = useSelection(); const { items, change, removeItems } = useMedia(); const k = KINDS[kind];
  if (!sel?.selecting) return null;
  const picked = sel.items.map((x) => items.get(x.id)).filter((x): x is MediaItem => !!x); const n = picked.length;
  const all = (label: string, fn: (i: MediaItem) => MediaItem) => { const t = new Date().toISOString(); void change({ save: { md_items: picked.map((i) => ({ ...fn(i), updated_at: t })) } }, `${label}: ${n} ${n === 1 ? k.one : k.many}`).then(() => sel.setSelecting(false), () => undefined); };
  const field = (f: 'franchise' | 'studio' | 'creator', label: string) => <option key={f} value={f}>{label}…</option>;
  return (
    <div className="bulk-bar" role="toolbar" aria-label="Change selected">
      <strong className="num">{n} selected</strong>
      <button className="btn sm ghost" onClick={() => sel.set(sel.all)}>All {sel.all.length.toLocaleString()}</button>{n > 0 && <button className="btn sm ghost" onClick={sel.clear}>None</button>}
      {n > 0 && <><span className="bulk-sep" />
        <select className="select" value="" aria-label="Set status" onChange={(e) => { const s = e.target.value; all(`Status set to ${s === '-' ? k.none : s}`, (i) => setStatus(i, s === '-' ? null : s)); }}><option value="" disabled>Status…</option>{k.statuses.map((s) => <option key={s}>{s}</option>)}<option value="-">{k.none}</option></select>
        <select className="select" value="" aria-label="Set rating" onChange={(e) => { const v = Number(e.target.value); all(v ? `Rated ${v}` : 'Rating cleared', (i) => (v ? rate(i, v) : { ...i, rating: null, rating_so_far: null })); }}><option value="" disabled>Rating…</option>{[5, 4.5, 4, 3.5, 3, 2.5, 2, 1.5, 1, 0.5].map((r) => <option key={r} value={r}>{r}</option>)}<option value="0">Clear rating</option></select>
        <BulkField options={[...(k.creator ? [field('creator', k.creator)] : []), field('franchise', k.franchise), field('studio', k.studio)]} onSet={(f, v) => all(v ? `Set to ${v}` : 'Cleared', (i) => ({ ...i, [f]: v || null }))} />
        <ListPicker kind={kind} ids={picked.map((i) => i.id)} onDone={() => sel.setSelecting(false)} />
        {extra && <button className="btn" onClick={() => { extra.run(picked.map((i) => i.id)); sel.setSelecting(false); }}>{extra.label}</button>}
        <button className="btn danger" onClick={() => { void removeItems(picked.map((i) => i.id)); sel.setSelecting(false); }}>Delete</button></>}
      <button className="btn" onClick={() => sel.setSelecting(false)}>Done</button>
    </div>
  );
}
function BulkField({ options, onSet }: { options: React.ReactNode; onSet: (field: string, v: string) => void }) {
  const [f, setF] = useState(''); const [v, setV] = useState('');
  return <form className="row" style={{ gap: 6 }} onSubmit={(e) => { e.preventDefault(); onSet(f, v.trim()); setF(''); setV(''); }}>
    <select className="select" value={f} aria-label="Set another detail" onChange={(e) => setF(e.target.value)}><option value="">Set…</option>{options}</select>
    {f && <><input className="input" autoFocus style={{ width: 150 }} placeholder="Leave empty to clear" value={v} onChange={(e) => setV(e.target.value)} /><button className="btn">Set</button></>}</form>;
}
