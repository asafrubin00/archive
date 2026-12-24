import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, matchPath, useLocation, useNavigate } from 'react-router-dom';
import { addAlbums, appleCover, appleDay, appleLibrary, appleYear, askApple, byArtist, fillGaps, findGaps, findSongs, guessType, homesOf, makeList, newRecord, pastImports, putOnList, summary, undoImport, withoutTracks,
  type AppleLibrary, type Entry, type Fill, type ImportRecord, type LibraryItem, type LibrarySong, type Progress, type SongRef } from '../lib/appleImport';
import { plainLetters } from '../lib/match';
import { linkQueue } from '../lib/queue';
import { norm, useStore } from '../lib/store';
import { customTypes, RELEASE_TYPES, type Artist, type List, type Release } from '../lib/types';
import { FromApple } from './FromApple';
import { Cover, fmtDate, Modal } from './ui';

/** The button at the top of every Music page. What it opens depends on the page: this release, this artist, this list, or everything. */
export function ImportApple() {
  const { ix } = useStore(); const { pathname } = useLocation();
  const [open, setOpen] = useState(false); const [wide, setWide] = useState(false);
  useEffect(() => { setOpen(false); setWide(false); }, [pathname]);
  const at = (path: string) => matchPath(path, pathname)?.params.id ?? '';
  const release = wide ? undefined : ix.releases.get(at('/release/:id') || (ix.tracks.get(at('/track/:id'))?.release_id ?? ''));
  const l = ix.lists.get(at('/list/:id')); const close = () => { setOpen(false); setWide(false); };
  return (
    <>
      <button type="button" className="btn apple-import" title="From your own Music library" onClick={() => setOpen(true)}><span className="ai-long">Import from Apple Music</span><span className="ai-short">Import</span></button>
      {/* Outside the top bar, whose blur would trap it */}
      {open && createPortal(release ? <FromApple release={release} trackCount={ix.tracksByRelease.get(release.id)?.length ?? 0} onClose={close} onMore={() => setWide(true)} />
        : <Importer artist={ix.artists.get(at('/artist/:id'))} list={l?.kind === 'folder' ? undefined : l} onClose={close} />, document.body)}
    </>);
}

/** A cover that's only fetched once its row is on screen. */
function LazyCover({ k, title }: { k: string; title: string }) {
  const box = useRef<HTMLSpanElement>(null); const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let live = true; setSrc(null);
    const o = new IntersectionObserver((e) => { if (e.some((x) => x.isIntersecting)) { o.disconnect(); void appleCover(k).then((x) => live && setSrc(x)); } }, { rootMargin: '80px' });
    if (box.current) o.observe(box.current); return () => { live = false; o.disconnect(); };
  }, [k]);
  return <span ref={box} style={{ flex: '0 0 40px' }}><Cover src={src} title={title} size={40} /></span>;
}

type Tab = 'add' | 'fill' | 'dates' | 'playlists';
const PAGE = 60;
const PART = { cover: 'cover', tracks: 'tracklist', date: 'release date' };
/** The date as it'll be saved: the day if it's known, else the year. */
const when = (a: LibraryItem) => { const d = appleDay(a); return d ? fmtDate(d) : appleYear(a); };
const words = (q: string) => norm(plainLetters(q)).split(' ').filter(Boolean);
const s = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;

function Importer({ artist, list, onClose }: { artist?: Artist; list?: List; onClose: () => void }) {
  const st = useStore(); const live = useRef(st); live.current = st; const now = () => live.current; const nav = useNavigate();
  const { data: { releases } } = st;
  const [lib, setLib] = useState<AppleLibrary | null>(null); const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('add'); const [q, setQ] = useState(''); const [shown, setShown] = useState(PAGE);
  const [by, setBy] = useState<string[] | null>(artist ? [artist.name, ...artist.aliases] : null); // only this artist
  const [sort, setSort] = useState('plays');
  const [on, setOn] = useState<Set<string>>(new Set()); const [types, setTypes] = useState<Record<string, string>>({});
  const [bare, setBare] = useState<Set<string> | null>(null);
  const [songs, setSongs] = useState<LibrarySong[]>([]); const [picked, setPicked] = useState<Map<string, LibrarySong>>(new Map());
  const [playlist, setPlaylist] = useState<{ i: number; n: string; s: SongRef[] } | null>(null); const [alsoAdd, setAlsoAdd] = useState(false);
  const [run, setRun] = useState<Progress | null>(null); const stop = useRef(false);
  const [done, setDone] = useState<{ rec: ImportRecord; note: string; to?: { path: string; label: string }; online?: { path: string; label: string } } | null>(null);
  const [past, setPast] = useState<ImportRecord | null>(null);
  const artistList = list?.kind === 'artists'; const forList = list && !artistList ? list : undefined;

  useEffect(() => { let ok = true; appleLibrary().then((x) => ok && setLib(x), (e: Error) => ok && setError(e.message)); void pastImports().then((x) => ok && setPast(x[0] ?? null)); return () => { ok = false; }; }, []);
  useEffect(() => setShown(PAGE), [q, by, tab]);
  const items = useMemo(() => new Map((lib?.albums ?? []).map((a) => [a.k, a])), [lib]);
  const homes = useMemo(() => (lib ? homesOf(lib.albums, releases) : new Map<string, Release>()), [lib, releases]);
  useEffect(() => {
    if (!lib || run) return; let ok = true; const rs = [...new Set(homes.values())];
    withoutTracks(rs).then((x) => ok && setBare(x), () => ok && setBare(new Set())); return () => { ok = false; };
  }, [lib, homes, !run]); // eslint-disable-line react-hooks/exhaustive-deps

  const mine = useMemo(() => { const theirs = by && byArtist(by); return (lib?.albums ?? []).filter((a) => !theirs || theirs(a)); }, [lib, by]);
  const ws = words(q); const hit = (...t: (string | null | undefined)[]) => { const name = norm(plainLetters(t.join(' '))); return ws.every((w) => name.includes(w)); };
  const order: Record<string, (a: LibraryItem, b: LibraryItem) => number> = { plays: (a, b) => b.p - a.p, newest: (a, b) => (b.d ?? '').localeCompare(a.d ?? ''), az: (a, b) => a.t.localeCompare(b.t), artist: (a, b) => a.a.localeCompare(b.a) || (a.d ?? '').localeCompare(b.d ?? '') };
  // Without a search: what isn't in Archive. With one: everything that matches, so you can see what's here already
  const albums = mine.filter((a) => (ws.length ? hit(a.t, a.a) : forList && !by ? false : !homes.has(a.k))).sort((a, b) => Number(homes.has(a.k)) - Number(homes.has(b.k)) || order[sort](a, b));
  /** Fits on its own: not already here, not a single off an album that is, and not one stray song from an album. */
  const easy = (a: LibraryItem) => !homes.has(a.k) && !(a.o && st.ix.releases.has(a.o)) && !(a.x && a.n < 3);
  const addable = albums.filter(forList ? () => true : (a) => !homes.has(a.k)); const allEasy = addable.filter((a) => forList || easy(a));
  const found = useMemo(() => (bare ? findGaps(mine, homes, bare) : null), [mine, homes, bare]);
  const gaps = useMemo(() => found?.filter((f) => !f.differs) ?? null, [found]);
  // Just imported from Apple Music first: those dates were Apple's, not yours
  const differ = useMemo(() => (found ?? []).filter((f) => f.differs).sort((x, y) => Number(y.release.source === 'apple_library') - Number(x.release.source === 'apple_library')), [found]);
  const fills = (tab === 'dates' ? differ : gaps ?? []).filter((f) => hit(f.release.title, f.release.artist_credit, f.item.t));
  const sure = tab === 'dates' ? fills.filter((f) => !f.unsure) : fills; // a deluxe's date isn't the original's: those you tick one by one
  const artists = useMemo(() => {
    const w = words(q); if (!lib || !w.length || by) return [];
    const m = new Map<string, { name: string; n: number; out: number }>();
    for (const a of lib.albums) { const name = norm(plainLetters(a.a)); if (!w.every((x) => name.includes(x))) continue; const k = norm(a.a); const e = m.get(k) ?? { name: a.a, n: 0, out: 0 }; e.n++; if (!homes.has(a.k)) e.out++; m.set(k, e); }
    return [...m.values()].sort((x, y) => Number(norm(y.name) === norm(q)) - Number(norm(x.name) === norm(q)) || y.n - x.n).slice(0, artistList ? 20 : 5);
  }, [lib, q, by, homes, artistList]);
  useEffect(() => {
    if (!forList || tab !== 'add' || q.trim().length < 2) { setSongs([]); return; } let ok = true;
    const t = window.setTimeout(() => void askApple<{ songs: LibrarySong[] }>({ songs: q.trim() }).then((x) => ok && setSongs(x.songs), () => ok && setSongs([])), 350);
    return () => { ok = false; window.clearTimeout(t); };
  }, [q, tab, forList?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fill in: the safe ones start ticked
  const key = (f: Fill) => `${f.differs ? 'date' : 'fill'}:${f.release.id}`; const ticked = useRef(new Set<string>());
  useEffect(() => { if (!gaps) return; const fresh = gaps.filter((f) => !f.unsure && !ticked.current.has(key(f))); if (!fresh.length) return; fresh.forEach((f) => ticked.current.add(key(f))); setOn((x) => new Set([...x, ...fresh.map(key)])); }, [gaps]);
  const toggle = (ids: string[], to: boolean) => setOn((x) => { const y = new Set(x); for (const i of ids) if (to) y.add(i); else y.delete(i); return y; });
  /** So nothing stays ticked out of sight when you switch artist. */
  const untickAlbums = () => setOn((x) => new Set([...x].filter((i) => i.startsWith('fill:'))));
  const typeOf = (a: LibraryItem) => types[a.k] ?? guessType(a); const typeList = useMemo(() => [...RELEASE_TYPES, ...customTypes(releases)], [releases]);
  const chosen = [...items.values()].filter((a) => on.has(a.k) && (forList || !homes.has(a.k))); const chosenFills = (tab === 'dates' ? differ : gaps ?? []).filter((f) => on.has(key(f)));
  const job = { live: now, onProgress: setRun, stop: () => stop.current };

  function finish(rec: ImportRecord, notes: (string | false | undefined)[], more: Pick<NonNullable<typeof done>, 'to' | 'online'> = {}) {
    // Links, artist photos and labels come from the usual background lookup, as for anything else you add
    if (rec.releases.length) linkQueue.add('release', rec.releases); if (rec.artists.length) linkQueue.add('artist', rec.artists);
    setRun(null); stop.current = false; untickAlbums(); setPicked(new Map()); setPlaylist(null); const any = rec.releases.length + rec.filled.length + rec.items.length + rec.lists.length > 0;
    if (any) setPast(rec); setDone({ rec, note: notes.filter(Boolean).join(' '), ...more });
  }
  const problems = (r: { noCover: number; stopped: boolean; error?: string }) => [r.error && `Stopped early: ${r.error}. What’s listed here was saved.`, r.stopped && !r.error && 'Stopped when you asked.', r.noCover > 0 && `${s(r.noCover, 'cover')} couldn’t be fetched.`];
  const guard = async (f: () => Promise<void>) => { stop.current = false; setRun({ done: 0, of: 0 }); try { await f(); } catch (e) { setRun(null); st.say((e as Error).message); void pastImports().then((x) => setPast(x[0] ?? null)); } };

  const add = () => guard(async () => {
    const rec = newRecord(); rec.what = by ? by[0] : 'albums'; const res = await addAlbums(chosen.map((item) => ({ item, type: typeOf(item) })), rec, job);
    const who = by ? now().ix.artistByName.get(norm(by[0])) : undefined;
    finish(rec, problems(res), { to: who && who.id !== artist?.id ? { path: `/artist/${who.id}`, label: `Open ${who.name}` } : undefined, online: who ? { path: `/artist/${who.id}?discography=1`, label: 'Find the rest online' } : undefined });
  });
  const fill = () => guard(async () => { const rec = newRecord(); rec.what = tab === 'dates' ? 'release dates' : 'missing details'; const res = await fillGaps(chosenFills, rec, job); finish(rec, problems(res)); });
  /** Albums here with no songs listed get their tracklist first, or there'd be no song to put on the list. */
  const listSongs = (refs: SongRef[], rec: ImportRecord) => {
    const ids = new Set(refs.map((x) => homes.get(x.k)?.id)); const need = (gaps ?? []).filter((f) => ids.has(f.release.id) && f.parts.includes('tracks') && !f.unsure);
    return fillGaps(need.map((f) => ({ ...f, parts: ['tracks' as const] })), rec, job);
  };
  /** Ticked albums and songs go on the list. Anything not in Archive yet is added to it first. */
  const toList = (l: List) => guard(async () => {
    const rec = newRecord(); rec.what = l.name; const need = new Map(chosen.filter((a) => !homes.has(a.k)).map((a) => [a.k, a])); const refs = [...picked.values()];
    for (const x of refs) { const a = items.get(x.k); if (a && !homes.has(x.k) && !(a.o && st.ix.releases.has(a.o))) need.set(a.k, a); }
    const res = await addAlbums([...need.values()].map((item) => ({ item, type: typeOf(item) })), rec, job); if (res.error) return finish(rec, problems(res)); await listSongs(refs, rec);
    const at = homesOf([...items.values()], now().data.releases); const found = await findSongs(refs, items, at, now());
    const entries: Entry[] = [...chosen.flatMap((a): Entry[] => { const r = at.get(a.k); return r ? [{ type: 'release', id: r.id }] : []; }), ...refs.map((x, i): Entry => (found[i] ? { type: 'track', id: found[i]!.id } : { type: 'text', label: `${x.a} – ${x.t}` }))];
    const put = await putOnList(l, entries, rec, now); const text = found.filter((x) => !x).length;
    finish(rec, [...problems(res), put.skipped > 0 && `${put.skipped} already on the list.`, text > 0 && `${s(text, 'song')} went on as plain text: the album is in Archive but doesn’t list ${text === 1 ? 'it' : 'them'}.`]);
  });
  const fromPlaylist = (into?: List) => guard(async () => {
    const p = playlist!; const rec = newRecord(); rec.what = p.n;
    const res = alsoAdd ? await addAlbums(outside.map((item) => ({ item, type: typeOf(item) })), rec, job) : { noCover: 0, stopped: false }; if ('error' in res && res.error) return finish(rec, problems(res)); await listSongs(p.s, rec);
    const found = await findSongs(p.s, items, homesOf([...items.values()], now().data.releases), now()); const l = into ?? await makeList(p.n, rec, now);
    const put = await putOnList(l, p.s.map((x, i): Entry => (found[i] ? { type: 'track', id: found[i]!.id } : { type: 'text', label: `${x.a} – ${x.t}` })), rec, now);
    const text = found.filter((x) => !x).length;
    finish(rec, [...problems(res), into && put.skipped > 0 && `${put.skipped} already on the list.`, text > 0 && `${s(text, 'song')} went on as plain text, because Archive doesn’t have ${text === 1 ? 'it' : 'them'} yet.`], { to: into ? undefined : { path: `/list/${l.id}`, label: `Open ${l.name}` } });
  });
  const undo = (rec: ImportRecord) => guard(async () => {
    const { kept } = await undoImport(rec, now); setRun(null); setDone(null); setPast((await pastImports())[0] ?? null);
    st.say(kept ? `Undone, except ${s(kept, 'release')} you’ve since rated, reviewed or listed` : 'Import undone');
  });
  const addArtist = (name: string) => guard(async () => { const rec = newRecord(); rec.what = name; const { artist: a, created } = st.ensureArtist(name); if (created) rec.artists.push(a.id); await putOnList(list!, [{ type: 'artist', id: a.id }], rec, now); finish(rec, []); });

  async function openPlaylist(i: number) {
    const p = lib!.playlists[i]; setError('');
    try { const x = await askApple<{ n: string; s: SongRef[] }>({ playlist: String(i) }); if (x.n !== p.n) throw new Error('Your playlists have changed since this opened. Refresh the page and try again.'); setAlsoAdd(false); setPlaylist({ i, ...x }); } catch (e) { setError((e as Error).message); }
  }
  const outside = useMemo(() => { const m = new Map<string, LibraryItem>(); for (const x of playlist?.s ?? []) { const a = items.get(x.k); if (a && !homes.has(x.k) && !(a.o && st.ix.releases.has(a.o))) m.set(x.k, a); } return [...m.values()]; }, [playlist, items, homes, st.ix.releases]);
  const close = () => { if (!run) onClose(); };
  const go = (path: string) => { onClose(); nav(path); };

  const albumRow = (a: LibraryItem) => {
    const home = homes.get(a.k); const free = forList || !home; const single = !home && a.o ? st.ix.releases.get(a.o) : undefined;
    return (
      <div key={a.k} className={`ai-row${on.has(a.k) ? ' on' : ''}`}>
        <label><input type="checkbox" disabled={!free} checked={free ? on.has(a.k) : false} onChange={(e) => toggle([a.k], e.target.checked)} aria-label={`${a.t} by ${a.a}`} /><LazyCover k={a.k} title={a.t} />
          <span className="ai-text"><strong>{a.t}</strong><span className="small muted">{[a.a, when(a), s(a.n, 'song'), a.p > 0 && s(a.p, 'play')].filter(Boolean).join(' · ')}{single ? ` · on ${single.title}, already in Archive` : a.x ? ' · only part of it is in your Apple Music' : ''}</span></span></label>
        {home ? <Link className="small" to={`/release/${home.id}`}>In Archive</Link> : <select className="select bare small" aria-label={`Type of ${a.t}`} value={typeOf(a)} onChange={(e) => setTypes({ ...types, [a.k]: e.target.value })}>{typeList.map((t) => <option key={t}>{t}</option>)}</select>}
      </div>);
  };
  const more = (n: number) => n > shown && <button type="button" className="btn sm" style={{ margin: 8 }} onClick={() => setShown(shown + PAGE * 2)}>Show more ({(n - shown).toLocaleString()} left)</button>;
  const pickAll = (ids: string[], label: string) => { const all = ids.length > 0 && ids.every((i) => on.has(i)); return <button type="button" className="btn sm" disabled={!ids.length} onClick={() => toggle(ids, !all)}>{all ? 'Untick all' : `Tick ${label && `${label} `}${ids.length.toLocaleString()}`}</button>; };
  const n = forList ? chosen.length + picked.size : chosen.length;

  return (
    <Modal title="Import from Apple Music" onClose={close} wide>
      {run ? <div role="status"><p style={{ marginTop: 0 }}>{run.of ? `Importing ${run.done.toLocaleString()} of ${run.of.toLocaleString()}…` : 'Working…'}</p><div className="progress"><div style={{ width: `${run.of ? (run.done / run.of) * 100 : 5}%` }} /></div>
        <p className="small muted">Keep this page open.</p>{run.of > 0 && <button type="button" className="btn" onClick={() => { stop.current = true; }}>Stop after this batch</button>}</div>
      : done ? <div role="status"><p style={{ marginTop: 0 }}><strong>{summary(done.rec)}.</strong> {done.note}</p>
        {done.rec.releases.length > 0 && <p className="small muted">Links and artist pictures fill in by themselves over the next while.</p>}
        <div className="row">{done.to && <button type="button" className="btn primary" onClick={() => go(done.to!.path)}>{done.to.label}</button>}{done.online && <button type="button" className="btn" title="For releases that aren’t in your own Apple Music library" onClick={() => go(done.online!.path)}>{done.online.label}</button>}
          <button type="button" className="btn" onClick={() => setDone(null)}>Import more</button><span className="spacer" />{done.rec.id === past?.id && <button type="button" className="btn" onClick={() => void undo(done.rec)}>Undo this import</button>}<button type="button" className="btn" onClick={onClose}>Done</button></div></div>
      : <>
        <div className="row" style={{ marginBottom: 10 }}>
          <div className="seg" role="group" aria-label="What to import">{([['add', forList ? 'Add to this list' : 'Add music'], ['fill', `Fill in missing details${gaps?.length ? ` · ${gaps.length}` : ''}`], ['dates', `Different dates · ${differ.length}`], ['playlists', 'Playlists']] as [Tab, string][]).filter(([t]) => !(artist && t === 'playlists') && !(list && (t === 'fill' || t === 'dates')) && !(t === 'dates' && !differ.length && tab !== 'dates') && !(artistList && t === 'playlists')).map(([t, label]) => <button type="button" key={t} className={tab === t ? 'on' : ''} aria-pressed={tab === t} onClick={() => { setTab(t); setPlaylist(null); setError(''); }}>{label}</button>)}</div>
          {by && <span className="chip">{by[0]} <button type="button" className="btn ghost sm" aria-label="Show every artist" onClick={() => { setBy(null); untickAlbums(); }}>✕</button></span>}
        </div>
        {!playlist && <div className="row" style={{ marginBottom: 8, flexWrap: 'nowrap' }}><input className="input" style={{ flex: 1 }} autoFocus value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search your Apple Music" placeholder={tab === 'playlists' ? 'Search your playlists' : tab === 'fill' || tab === 'dates' ? 'Search these' : forList ? 'Search your Apple Music for albums and songs' : by ? `Search ${by[0]} in your Apple Music` : 'Search your Apple Music: an artist, album, mixtape, single…'} />
          {tab === 'add' && !artistList && <select className="select" aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value)}><option value="plays">Most played</option><option value="newest">Newest</option><option value="az">Title A–Z</option><option value="artist">Artist A–Z</option></select>}</div>}
        {error ? <div role="alert">{error}</div> : !lib ? <div className="muted">Opening your Apple Music library…</div> : !lib.albums.length ? <div className="muted">Nothing has come over from your Mac yet. It sends your library once a day.</div>
        : tab === 'add' ? <>
          <div className="ai-list">
            {artists.length > 0 && <><div className="dd-group">Artists</div>{artists.map((a) => { const known = st.ix.artistByName.has(norm(a.name)); return (
              <div key={a.name} className="ai-row"><span className="ai-text"><strong>{a.name}</strong><span className="small muted">{s(a.n, 'release')} in your Apple Music, {a.out ? `${a.out.toLocaleString()} not in Archive` : 'all in Archive'}{known ? '' : ' · new artist'}</span></span>
                {artistList ? <button type="button" className="btn sm" onClick={() => void addArtist(a.name)}>Add to list</button> : <button type="button" className="btn sm" onClick={() => { setBy([a.name, ...(st.ix.artistByName.get(norm(a.name))?.aliases ?? [])]); setQ(''); const theirs = byArtist([a.name]); untickAlbums(); if (!forList) toggle(lib.albums.filter((x) => theirs(x) && easy(x)).map((x) => x.k), true); }}>Whole discography</button>}</div>); })}</>}
            {forList && songs.length > 0 && <><div className="dd-group">Songs</div>{songs.slice(0, 15).map((x) => { const k = `${x.k}|${x.d}|${x.n}|${x.t}`; return (
              <div key={k} className={`ai-row${picked.has(k) ? ' on' : ''}`}><label><input type="checkbox" checked={picked.has(k)} onChange={() => { const m = new Map(picked); if (!m.delete(k)) m.set(k, x); setPicked(m); }} /><LazyCover k={x.k} title={x.t} /><span className="ai-text"><strong>{x.t}</strong><span className="small muted">{x.a} · {x.al}</span></span></label></div>); })}</>}
            {!artistList && albums.length > 0 && <div className="dd-group ai-head"><span>{ws.length ? 'Albums, singles and the rest' : `${albums.length.toLocaleString()} not in Archive${by ? '' : ' yet'}`}</span>{pickAll(allEasy.map((a) => a.k), allEasy.length === addable.length ? 'all' : '')}</div>}
            {!artistList && albums.slice(0, shown).map(albumRow)}{!artistList && more(albums.length)}
            {!artists.length && !songs.length && (artistList || !albums.length) && <div className="muted" style={{ padding: 12 }}>{ws.length ? 'Nothing in your Apple Music matches that.' : list ? `Search for ${artistList ? 'an artist' : 'an album or a song'} above.` : by ? `Everything by ${by[0]} in your Apple Music is in Archive.` : 'Everything in your Apple Music is in Archive.'}</div>}
          </div>
          {by && !forList && <p className="small muted">This is what’s in your own Apple Music library. {st.ix.artistByName.has(norm(by[0])) ? <button type="button" className="btn ghost sm" onClick={() => go(`/artist/${st.ix.artistByName.get(norm(by[0]))!.id}?discography=1`)}>Look for the rest online</button> : 'Once these are in, you can look for the rest online.'}</p>}
        </> : tab === 'fill' || tab === 'dates' ? <>
          {!gaps ? <div className="muted">Checking what’s missing…</div> : <div className="ai-list">
            {fills.length > 0 && <div className="dd-group ai-head"><span>{tab === 'dates' ? 'Archive has another date than your Apple Music' : 'In Archive, but missing something your Apple Music has'}</span>{pickAll(sure.map(key), sure.length === fills.length ? 'all' : '')}</div>}
            {fills.slice(0, shown).map((f) => <div key={key(f)} className={`ai-row${on.has(key(f)) ? ' on' : ''}`}><label><input type="checkbox" checked={on.has(key(f))} onChange={(e) => toggle([key(f)], e.target.checked)} /><LazyCover k={f.item.k} title={f.item.t} />
              <span className="ai-text"><strong>{f.release.title}</strong><span className="small muted">{f.release.artist_credit} · {f.differs ? `${fmtDate(f.was)} becomes ${when(f.item)}` : 'adds '}{!f.differs && f.parts.map((p) => (p === 'tracks' ? `${PART.tracks} (${s(f.item.n, 'song')})` : p === 'date' ? `${PART.date} (${when(f.item)})` : PART[p])).join(', ')}{f.unsure ? ` · ${f.unsure}` : ''}</span></span></label><Link className="small" to={`/release/${f.release.id}`}>Open</Link></div>)}
            {more(fills.length)}{!fills.length && <div className="muted" style={{ padding: 12 }}>{ws.length ? 'Nothing here matches that.' : tab === 'dates' ? 'Every date matches your Apple Music.' : 'Nothing’s missing that your Apple Music could fill in.'}</div>}</div>}
          <p className="small muted">{tab === 'dates' ? 'Your dates come from the album’s “sort as” in Music. Nothing changes unless you tick it.' : 'Nothing you already have is replaced, except a date that’s only a year or 1 January.'}</p>
        </> : playlist ? <>
          <div className="row"><button type="button" className="btn sm" onClick={() => setPlaylist(null)}>← Playlists</button><strong>{playlist.n}</strong><span className="muted">{s(playlist.s.length, 'song')}</span></div>
          <ol className="ai-list small" style={{ padding: '6px 12px 6px 40px', margin: '10px 0' }}>{playlist.s.slice(0, 300).map((x, i) => <li key={i}>{x.t} <span className="muted">· {x.a}</span></li>)}{playlist.s.length > 300 && <li style={{ listStyle: 'none' }} className="muted">and {playlist.s.length - 300} more</li>}</ol>
          {outside.length > 0 && <label className="row" style={{ flexWrap: 'nowrap', alignItems: 'flex-start' }}><input type="checkbox" checked={alsoAdd} onChange={(e) => setAlsoAdd(e.target.checked)} /><span>Also add the {s(outside.length, 'album')} these songs are on that {outside.length === 1 ? 'isn’t' : 'aren’t'} in Archive yet. <span className="muted">Otherwise those songs go on as plain text.</span></span></label>}
        </> : <div className="ai-list">{lib.playlists.map((p, i) => ({ p, i })).filter(({ p }) => hit(p.n)).slice(0, 300).map(({ p, i }) => <button type="button" key={i} className="btn ghost ai-row" onClick={() => void openPlaylist(i)}><span className="ai-text"><strong>{p.n}</strong><span className="small muted">{s(p.c, 'song')}</span></span><span aria-hidden>›</span></button>)}
          {!lib.playlists.some((p) => hit(p.n)) && <div className="muted" style={{ padding: 12 }}>{lib.playlists.length ? 'No playlist matches that.' : 'Your playlists come over with the next daily update.'}</div>}</div>}

        <div className="row" style={{ marginTop: 14 }}>
          {past && <button type="button" className="btn ghost" title={`${summary(past)}, ${new Date(past.at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}`} onClick={() => { if (window.confirm(`Undo the last import (${past.what}: ${summary(past)})?`)) void undo(past); }}>Undo last import</button>}
          <span className="spacer" /><button type="button" className="btn" onClick={onClose}>Cancel</button>
          {tab === 'add' && !artistList && <button type="button" className="btn primary" disabled={!n} onClick={() => void (forList ? toList(forList) : add())}>{forList ? `Add ${n || ''} to ${forList.name}` : `Add ${n ? s(n, 'release') : ''} to Archive`.replace(/\s+/g, ' ')}</button>}
          {(tab === 'fill' || tab === 'dates') && <button type="button" className="btn primary" disabled={!chosenFills.length} onClick={() => void fill()}>{tab === 'dates' ? 'Use my date for' : 'Fill in'} {chosenFills.length ? s(chosenFills.length, 'release') : ''}</button>}
          {tab === 'playlists' && playlist && <button type="button" className="btn primary" onClick={() => void fromPlaylist(forList)}>{forList ? `Add to ${forList.name}` : 'Make it a list'}</button>}
        </div>
      </>}
    </Modal>
  );
}
