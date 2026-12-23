import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ImagePicker } from '../../components/ListBits';
import { Fav, fmtDate, Modal, MoreMenu } from '../../components/ui';
import { useStore } from '../../lib/store';
import { episodeCounts, hasAired, position, rate, ratingField, titleKey, toggleEpisode, toggleSeason, watchedTo, fmtAt } from '../logic';
import { certain, details, search, seasonEpisodes, withDetails, type Episode, type Found } from '../sources';
import { useMedia } from '../store';
import { KINDS, type MediaItem, type MediaLog } from '../types';
import { HalfStars, ListPicker, NextUp, Poster, SavedText, starText, StatusSelect } from '../ui';
import { ItemForm, LINK_NAMES } from './ItemForm';

const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export default function ItemPage() {
  const { id = '' } = useParams(); const { items, data, saveItem, removeItems, change } = useMedia(); const nav = useNavigate(); const i = items.get(id);
  const [modal, setModal] = useState<'edit' | 'poster' | 'match' | 'merge' | 'log' | null>(null);
  const log = useMemo(() => data.md_log.filter((l) => l.item_id === id).sort((a, b) => b.date.localeCompare(a.date)), [data.md_log, id]);
  const lists = useMemo(() => { const on = new Set(data.md_list_items.filter((l) => l.item_id === id).map((l) => l.list_id)); return data.md_lists.filter((l) => on.has(l.id)); }, [data.md_list_items, data.md_lists, id]);
  if (!i) return <div className="empty">That isn't in your archive any more.</div>;
  const k = KINDS[i.kind]; const by = (f: string, v: string) => <Link to={`${k.path}/by/${f}/${encodeURIComponent(v)}`}>{v}</Link>;
  const soFar = i.kind === 'tv' && ratingField(i) === 'rating_so_far'; const close = () => setModal(null);
  const facts: [string, React.ReactNode][] = [
    [k.creator ?? '', k.creator && i.creator && by('creator', i.creator)], [k.studio, i.studio && by('studio', i.studio)], [k.franchise, i.franchise && by('franchise', i.franchise)],
    ['Genres', i.genres.length > 0 && i.genres.map((g, n) => <span key={g}>{n > 0 && ', '}<Link to={`${k.path}?when=all&genre=${encodeURIComponent(g)}`}>{g}</Link></span>)],
    ['Length', i.ext.runtime ? `${Math.floor(i.ext.runtime / 60)}h ${i.ext.runtime % 60}m` : null], ['Seasons', i.kind === 'tv' && i.ext.season_count], ['Show', i.kind === 'tv' && i.ext.show_status],
    ['Last aired', i.kind === 'tv' && i.ext.last_aired && fmtDate(i.ext.last_aired)], ['Next episode', i.ext.next_episode && i.ext.next_episode.date >= today() && `${fmtAt(i.ext.next_episode.season, i.ext.next_episode.episode)}, ${fmtDate(i.ext.next_episode.date)}`],
    ['Platforms', i.ext.platforms?.join(', ')], ['Cast', i.ext.cast?.join(', ')]];
  return (
    <div>
      <div className="media-hero">
        <button type="button" className="poster-btn" onClick={() => setModal('poster')} aria-label="Change poster"><Poster src={i.poster_url} title={i.title} eager /></button>
        <div style={{ minWidth: 0 }}>
          <div className="kicker"><Link className="muted" to={k.path}>{k.label}</Link><Fav on={i.favorite} onToggle={() => void saveItem({ ...i, favorite: !i.favorite })} /><button className="btn sm" onClick={() => setModal('edit')}>Edit</button>
            <MoreMenu><button className="btn" onClick={() => setModal('match')}>{i.ext.tmdb_id || i.ext.igdb_id || i.ext.steam_id ? 'Wrong details? Match again…' : 'Find details online…'}</button><button className="btn" onClick={() => setModal('merge')}>Merge with another…</button>
              <button className="btn danger" onClick={() => { void removeItems([i.id]); nav(k.path); }}>Delete</button></MoreMenu></div>
          <h1 className="hero-title">{i.title} <span className="muted num" style={{ fontWeight: 400 }}>{i.year}</span></h1>
          <div className="row" style={{ marginTop: 12, gap: 14 }}><StatusSelect i={i} />
            <span className="row" style={{ gap: 6 }}><HalfStars value={i[ratingField(i)]} dim={soFar} onChange={(v) => void saveItem(rate(i, v))} />{soFar ? <span className="small muted">so far</span> : i.kind === 'tv' && i.rating_so_far != null && i.rating_so_far !== i.rating && <span className="small muted">was {starText(i.rating_so_far)} along the way</span>}</span>
            <NextUp i={i} />
            <button className="btn" onClick={() => setModal('log')}>{log.length ? `${i.kind === 'game' ? 'Played' : 'Watched'} again…` : 'Add to diary…'}</button></div>
          {i.ext.unsure && <div className="panel" style={{ marginTop: 12, padding: '8px 12px' }}><span className="row">Couldn't tell for certain which {k.one} this is online.<button className="btn sm" onClick={() => setModal('match')}>Pick it</button></span></div>}
          {i.ext.other_rating && i.ext.other_rating.rating !== i.rating && <div className="small muted row" style={{ marginTop: 10 }}>{i.ext.other_rating.site} has {starText(i.ext.other_rating.rating)}
            <button className="btn sm" onClick={() => void saveItem({ ...i, rating: i.ext.other_rating!.rating, ext: { ...i.ext, other_rating: undefined } }, 'Rating changed')}>Use that</button><button className="btn sm ghost" onClick={() => void saveItem({ ...i, ext: { ...i.ext, other_rating: undefined } })}>Keep mine</button></div>}
          {i.ext.overview && <p className="overview">{i.ext.overview}</p>}
          <dl className="facts">{facts.filter(([, v]) => v).map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>)}</dl>
          {Object.keys(i.links).length > 0 && <div className="links" style={{ marginTop: 12 }}>{Object.entries(i.links).map(([a, u]) => <a key={a} className="link" href={u} target="_blank" rel="noreferrer">{LINK_NAMES[a] ?? a}</a>)}</div>}
        </div>
      </div>
      <div className="two" style={{ marginTop: 24 }}>
        <div>{i.kind === 'tv' && <Episodes i={i} />}
          {log.length > 0 && <><h2 className="h-sec">Diary</h2><table className="table"><tbody>{log.map((l) => <tr key={l.id}><td className="num" style={{ whiteSpace: 'nowrap' }}>{fmtDate(l.date)}</td><td className="mini-star">{l.rating ? starText(l.rating) : ''}</td><td>{l.again && <span className="muted">Again. </span>}{l.note}</td>
            <td style={{ textAlign: 'right' }}><button className="btn sm ghost" aria-label={`Remove ${fmtDate(l.date)}`} onClick={() => void change({ drop: { md_log: [l.id] } }, 'Removed from diary').catch(() => undefined)}>×</button></td></tr>)}</tbody></table></>}</div>
        <div className="panel stack">
          <SavedText label="Review" value={i.review ?? ''} placeholder="What you think of it" onSave={(v) => void saveItem({ ...i, review: v || null })} />
          <SavedText label="Notes" value={i.notes ?? ''} placeholder="Anything to remember" onSave={(v) => void saveItem({ ...i, notes: v || null })} />
          <div><span className="label">Lists</span>{lists.length > 0 && <div className="row" style={{ marginBottom: 8 }}>{lists.map((l) => <Link key={l.id} className="chip" to={`${k.path}/list/${l.id}`}>{l.name}</Link>)}</div>}<ListPicker kind={i.kind} ids={[i.id]} /></div>
        </div>
      </div>
      {modal === 'edit' && <ItemForm kind={i.kind} item={i} onClose={close} />}
      {modal === 'log' && <LogForm i={i} again={log.length > 0} onClose={close} />}
      {modal === 'match' && <MatchDialog i={i} onClose={close} />}
      {modal === 'merge' && <MergeDialog i={i} onClose={close} />}
      {modal === 'poster' && <ImagePicker title={`Poster for ${i.title}`} onClose={close} resetLabel={i.poster_url ? 'Remove poster' : undefined} onSet={async (u) => { await saveItem({ ...i, poster_url: u, ext: { ...i.ext, poster_manual: u ? true : undefined } }, u ? 'Poster updated' : 'Poster removed'); }} />}
    </div>
  );
}

function Episodes({ i }: { i: MediaItem }) {
  const seasons = (i.ext.seasons ?? []).filter((s) => s.episodes > 0).sort((a, b) => (a.n || 999) - (b.n || 999)); const at = position(i);
  const [open, setOpen] = useState<number | null>(at?.s ?? (i.status === 'Watching' ? 1 : null)); const { saveItem } = useMedia(); const c = episodeCounts(i);
  if (!seasons.length) return at ? <><h2 className="h-sec">Episodes</h2><p className="muted">Up to {fmtAt(at.s, at.e)}. Episode ticks appear once this show's details are filled in.</p></> : null;
  return (
    <><h2 className="h-sec">Episodes <span className="muted num">{c.seen} of {c.total}</span></h2>
      {i.ext.at && at && c.seen === 0 && <p className="small muted" style={{ marginTop: 0 }}>You're at {fmtAt(at.s, at.e)}, but the seasons are numbered differently here, so nothing is ticked yet.</p>}
      {seasons.map((s) => { const seen = i.progress[s.n] ?? []; const isOpen = open === s.n; return (
        <div key={s.n} className="season">
          <div className="season-head"><button type="button" className="sec-toggle" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : s.n)}><span className="caret">{isOpen ? '▾' : '▸'}</span><strong>{s.n === 0 ? 'Specials' : `Season ${s.n}`}</strong><span className="muted num small">{s.year}</span></button>
            <div className="progress" style={{ flex: 1, maxWidth: 160 }}><div style={{ width: `${Math.min(100, (seen.length / s.episodes) * 100)}%` }} /></div><span className="small muted num">{seen.length}/{s.episodes}</span>
            <button type="button" className="btn sm" onClick={() => void saveItem(toggleSeason(i, s.n), `${i.title}: season ${s.n} changed`)}>{seen.length >= s.episodes ? 'Untick all' : 'All watched'}</button></div>
          {isOpen && <EpisodeList i={i} season={s.n} count={s.episodes} />}
        </div>); })}</>
  );
}
function EpisodeList({ i, season, count }: { i: MediaItem; season: number; count: number }) {
  const { saveItem } = useMedia(); const [eps, setEps] = useState<Episode[]>([]); const tmdb = i.ext.tmdb_id;
  useEffect(() => { let on = true; if (tmdb) seasonEpisodes(tmdb, season).then((e) => { if (on) setEps(e); }).catch(() => undefined); return () => { on = false; }; }, [tmdb, season]);
  const names = new Map(eps.map((e) => [e.n, e])); const seen = i.progress[season] ?? []; const last = Math.max(0, ...seen);
  return <div className="episodes">{Array.from({ length: count }, (_, x) => x + 1).map((e) => { const on = seen.includes(e); const n = names.get(e); const out = n?.date ? n.date <= today() : hasAired(i, season, e); return (
    <div key={e} className={`episode${on ? ' on' : ''}${out ? '' : ' future'}`}>
      <label><input type="checkbox" checked={on} onChange={() => void saveItem(toggleEpisode(i, season, e))} /><span className="num muted">{e}</span><span className="clip">{n?.title ?? `Episode ${e}`}</span></label>
      <span className="small muted num">{n?.date ? fmtDate(n.date) : ''}</span>
      {!on && e > last + 1 && out && season > 0 && <button type="button" className="btn sm ghost" onClick={() => void saveItem(watchedTo(i, season, e), `${i.title}: watched up to ${fmtAt(season, e)}`)}>Up to here</button>}
    </div>); })}</div>;
}

function LogForm({ i, again, onClose }: { i: MediaItem; again: boolean; onClose: () => void }) {
  const { change } = useMedia(); const k = KINDS[i.kind]; const [v, setV] = useState({ date: today(), rating: i.rating, note: '', again });
  return (
    <Modal title={`${i.title}: add to diary`} onClose={onClose}><form className="stack" onSubmit={async (e) => {
      e.preventDefault(); const row: MediaLog = { id: crypto.randomUUID(), item_id: i.id, date: v.date, rating: v.rating, note: v.note.trim() || null, again: v.again, created_at: new Date().toISOString() };
      const seen = i.status && i.status !== k.want && i.status !== 'Never start' ? i.status : i.kind === 'movie' ? 'Watched' : i.kind === 'game' ? 'Played' : 'Watching';
      try { await change({ save: { md_log: [row], md_items: [{ ...i, status: seen, rating: i.rating ?? (i.kind === 'tv' ? null : v.rating), updated_at: new Date().toISOString() }] } }, 'Added to diary'); onClose(); } catch { /* the message says why */ }
    }}>
      <label><span className="label">Date</span><input className="input" type="date" required max={today()} value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} /></label>
      <div><span className="label">Rating that time</span><HalfStars value={v.rating} onChange={(rating) => setV({ ...v, rating })} /></div>
      <label><span className="label">Note</span><textarea className="textarea" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} /></label>
      <label className="row"><input type="checkbox" checked={v.again} onChange={(e) => setV({ ...v, again: e.target.checked })} /> I'd {k.verb} it before</label>
      <div className="row"><span className="spacer" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary">Add</button></div></form></Modal>
  );
}

function MatchDialog({ i, onClose }: { i: MediaItem; onClose: () => void }) {
  const { saveItem } = useMedia(); const { say } = useStore(); const [q, setQ] = useState(i.title); const [hits, setHits] = useState<Found[] | null>(null); const [busy, setBusy] = useState(''); const [err, setErr] = useState('');
  const go = async (t: string) => { setErr(''); setHits(null); try { setHits(await search(i.kind, t)); } catch (e) { setErr((e as Error).message); } };
  useEffect(() => { void go(i.title); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const sure = hits && certain(hits, i.title, i.year);
  const use = async (h: Found) => {
    setBusy(h.key);
    try {
      const d = await details(i.kind, h.ext); if (!d) throw new Error('No details found for that one');
      // A different match replaces everything that came from the old one; what you wrote yourself stays
      const { tmdb_id: _a, igdb_id: _b, steam_id: _c, imdb_id: _d, igdb_slug: _e, overview: _f, cast: _g, seasons: _h, collection: _i, runtime: _j, platforms: _k, next_episode: _l, ...ext } = i.ext; void [_a, _b, _c, _d, _e, _f, _g, _h, _i, _j, _k, _l];
      const links = Object.fromEntries(Object.entries(i.links).filter(([x]) => !['tmdb', 'imdb', 'igdb', 'steam'].includes(x)));
      await saveItem(withDetails({ ...i, ext, links, poster_url: i.ext.poster_manual ? i.poster_url : null }, d), `Matched to ${h.title}`); onClose();
    } catch (e) { say((e as Error).message); setBusy(''); }
  };
  return (
    <Modal title="Which one is it?" onClose={onClose}>
      <form className="row" style={{ marginBottom: 12 }} onSubmit={(e) => { e.preventDefault(); void go(q); }}><input className="input" style={{ flex: 1 }} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" /><button className="btn">Search</button></form>
      {err ? <p style={{ color: 'var(--danger)' }}>{err}</p> : !hits ? <p className="muted">Searching…</p> : !hits.length ? <p className="muted">Nothing found.</p> : hits.map((h) => (
        <button key={h.key} type="button" className={`cand media-cand${sure?.key === h.key ? ' on' : ''}`} disabled={!!busy} onClick={() => void use(h)}><Poster src={h.poster_url} title={h.title} size={40} /><span><strong>{h.title}</strong> <span className="muted num">{h.year}</span><span className="small muted two-lines">{h.sub}</span></span><span className="small muted">{busy === h.key ? 'Saving…' : ''}</span></button>))}
    </Modal>
  );
}

function MergeDialog({ i, onClose }: { i: MediaItem; onClose: () => void }) {
  const { data, merge } = useMedia(); const [q, setQ] = useState(titleKey(i.title).split(' ')[0]); const n = titleKey(q);
  const hits = data.md_items.filter((x) => x.kind === i.kind && x.id !== i.id && n && titleKey(x.title).includes(n)).slice(0, 20);
  return (
    <Modal title={`Merge into ${i.title}`} onClose={onClose}>
      <p className="muted" style={{ marginTop: 0 }}>The one you pick is folded into this one: its diary, lists and anything missing here are kept, then it's removed.</p>
      <input className="input" style={{ width: '100%', marginBottom: 10 }} autoFocus value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
      {hits.map((h) => <button key={h.id} type="button" className="cand media-cand" onClick={() => { void merge(i, h); onClose(); }}><Poster src={h.poster_url} title={h.title} size={32} /><span><strong>{h.title}</strong> <span className="muted num">{h.year}</span><span className="small muted" style={{ display: 'block' }}>{h.status ?? KINDS[h.kind].none}{h.rating ? ` · ${starText(h.rating)}` : ''}</span></span></button>)}
    </Modal>
  );
}
