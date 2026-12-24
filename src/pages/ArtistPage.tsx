import { hasOwnTile, isDeluxe, isStanfield } from '../lib/editions';
import { artistPhotos, type Photo } from '../lib/photos';
import { playsOf, useApple } from '../lib/apple';
import { arrange, SectionNav, SectionWrap, useSectionDrag } from '../components/Sections';
import { ImagePicker } from '../components/ListBits';
import { usePageState } from '../lib/nav';
import { fetchMembers, groupMembers, groupsOf, linkMembers, years } from '../lib/members';
import PeopleInput from '../components/PeopleInput';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { AddToList, OldNotes, PageKicker, Cover, fmtDate, LinkIcons, LinksEditor, Modal, MoreMenu, Popover, ReleaseTile } from '../components/ui';
import { autoLinkArtist } from '../lib/enrich';
import { parseArtistCredit } from '../lib/importSheet';
import { appleArtistAlbums, appleSearchArtists, mbArtistGroups, mbSearchArtists, type AppleAlbum, type MBGroup } from '../lib/sources';
import { artistLabels, norm, shownInArtists, trackArtists, useStore } from '../lib/store';
import { ReleaseTable, ViewSwitch } from '../components/ReleaseTable';
import { useEdits } from '../lib/edits';
import { ReleaseForm } from './ReleasePage';
import { CreditSection, releaseRow, rowItem, trackRow, type CreditRow } from '../components/CreditTable';
import { AddConcert, AddExec, AddSong } from '../components/AddCredit';
import BulkBar from '../components/BulkBar';
import { PickTile, SelectButton, SelectionProvider, type Item } from '../components/Select';
import { SortSelect, usePref, flip } from '../components/controls';
import { customTypes, RELEASE_TYPES, type Artist, type Release, type Track } from '../lib/types';
import { now, uid } from '../lib/util';
import { linkQueue } from '../lib/queue';

/** Artist page sections, in order. A type that isn't listed here gets a heading of its own if you made it up, or goes in "Other". */
const COVERS: [string, string[]][] = [
  ['Albums', ['Album']], ['Collaborations', ['Collaboration']], ['Mixtapes', ['Mixtape']], ['EPs', ['EP']],
  ['Compilations', ['Compilation', 'Greatest Hits']], ['Soundtracks', ['Soundtrack']], ['Leak compilations', ['Leak Compilation', 'Unreleased Album']],
];
/** Shown as lists of songs instead. */
const LISTS: Record<'singles' | 'leaks' | 'guest', string> = { singles: 'Single', leaks: 'Leak', guest: 'Guest Appearance' };

/** A heading of covers (Albums, Mixtapes…) you can fold away; open unless you've closed it, remembered across artists. */
function GridSection({ name, count, add, children }: { name: string; count?: number; add?: React.ReactNode; children: React.ReactNode }) {
  const [open, setOpen] = usePref(`artist.grid.${name}`, true);
  return (
    <section>
      <div className="sec-head">
      <button type="button" className="sec-toggle grid-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span className="caret" aria-hidden>{open ? '▾' : '▸'}</span><span className="h-sec">{name}</span>{count !== undefined && <span className="muted">{count}</span>}
      </button>{add}</div>
      {open && children}
    </section>
  );
}

/** The + beside a heading: adds something to that section. */
const Plus = ({ name, onClick }: { name: string; onClick: () => void }) => <button type="button" className="sec-add" title={`Add to ${name}`} aria-label={`Add to ${name}`} onClick={onClick}>+</button>;

/** Which headings to show. Everything is ticked until you say otherwise. */
function TypePicker({ names, hidden, onChange }: { names: { id: string; name: string; n?: number }[]; hidden: string[]; onChange: (hidden: string[]) => void }) {
  const on = names.filter((x) => !hidden.includes(x.id));
  const label = on.length === names.length ? 'All types' : !on.length ? 'No types' : on.length <= 2 ? on.map((x) => x.name).join(', ') : `${on.length} of ${names.length} types`;
  return (
    <Popover label={label} on={on.length < names.length}>
      <div role="group" aria-label="Types to show">
        {names.map((x) => (
          <div key={x.id} className="type-row">
            <label className="dd-item"><input type="checkbox" checked={!hidden.includes(x.id)} onChange={() => onChange(hidden.includes(x.id) ? hidden.filter((h) => h !== x.id) : [...hidden, x.id])} /><span>{x.name}</span>{x.n !== undefined && <span className="small muted num">{x.n}</span>}</label>
            <button type="button" className="btn sm ghost" aria-label={`Only ${x.name}`} onClick={() => onChange(names.filter((y) => y.id !== x.id).map((y) => y.id))}>Only</button>
          </div>))}
      </div>
      <button type="button" className="btn sm" style={{ margin: 6 }} disabled={on.length === names.length} onClick={() => onChange([])}>Show all</button>
    </Popover>
  );
}

/** Keyed by artist, so Details, Deluxe view and any reordering start fresh on each artist. */
export default function ArtistPage() { const { id } = useParams(); return <ArtistView key={id} id={id!} />; }

function ArtistView({ id }: { id: string }) {
  const st = useStore();
  const { ix, data, upsert, say } = st;
  const nav = useNavigate();
  const a = ix.artists.get(id!);
  const [busy, setBusy] = useState('');
  const [editLinks, setEditLinks] = useState(false);
  const [editing, setEditing] = useState(false);
  const [sp, setSp] = useSearchParams(); const disco = sp.has('discography'); // in the address, so other pages can open it
  const setDisco = (on: boolean) => setSp(on ? { discography: '1' } : {}, { replace: true });
  const [addingRel, setAddingRel] = useState(false);
  const [addTo, setAddTo] = useState<{ id: string; title?: string } | null>(null); // the section whose + was pressed
  const [featBusy, setFeatBusy] = useState(false);
  const apple = useApple();
  const cur = ix.artists.get(id!);
  const members = cur ? linkMembers(ix, groupMembers(cur)) : [];
  const memberOf = cur ? groupsOf(ix, cur.id) : [];
  const splitNames = (ix.artists.get(id!)?.name ?? '').split(/\s*(?:&|,|\bx\b|\band\b|\bfeat\.?|\bft\.?|\bwith\b)\s*/i).map((s) => s.trim()).filter(Boolean);
  const [merging, setMerging] = useState(false);
  const [bioOpen, setBioOpen] = useState(false);
  const [discSort, setDiscSort] = usePref('artist.discSort', 'newest');
  const [discRev, setDiscRev] = usePref('artist.discRev', false);
  const [details, setDetails] = useState(false);
  const [deluxe, setDeluxe] = usePageState('deluxe', false);
  const [order, setOrder] = usePageState<string[] | null>('order', null); // back to the usual order next time you open the page
  const [hidden, setHidden] = usePageState<string[]>('hiddenTypes', []); // every artist starts with everything showing
  const drag = useSectionDrag();
  const [photo, setPhoto] = useState(false);
  const [grouped, setGrouped] = usePref('artist.grouped', true);
  const [showCounts, setShowCounts] = usePref('artists.showCounts', false);
  const [view, setView] = usePref<string>('artist.view', 'grid');

  const credits = useMemo(() => ix.creditsByArtist.get(id!) ?? [], [ix, id]);
  const { discog, deluxes, stanfield, produced, exec, appearances } = useMemo(() => {
    const own = new Map<string, Release>(); const fantasy = new Map<string, Release>(); const exec = new Map<string, Release>();
    const produced: { r?: Release; t: Track }[] = []; const appearances: { r?: Release; t: Track }[] = [];
    for (const c of credits) {
      const r = c.release_id ? ix.releases.get(c.release_id) : undefined; if (!r) continue;
      if (isStanfield(r)) fantasy.set(r.id, r); else if (c.role === 'primary') own.set(r.id, r); else if (c.role === 'exec_producer') exec.set(r.id, r);
    }
    for (const c of credits) {
      const t = c.track_id ? ix.tracks.get(c.track_id) : undefined; if (!t) continue;
      const r = t.release_id ? ix.releases.get(t.release_id) : undefined;
      if (r && isStanfield(r)) { fantasy.set(r.id, r); continue; }
      if (c.role === 'producer') produced.push({ r, t });
      else if (!(r && own.has(r.id)) && !appearances.some((x) => x.t.id === t.id)) appearances.push({ r, t });
    }
    const when = (r?: Release) => r?.date ?? `${r?.year ?? ''}`;
    const newest = (x: { r?: Release }, y: { r?: Release }) => when(y.r).localeCompare(when(x.r));
    const all = [...own.values()].sort((x, y) => when(x).localeCompare(when(y)));
    return { discog: all.filter((r) => hasOwnTile(ix, r)), deluxes: all.filter((r) => isDeluxe(ix, r)), stanfield: [...fantasy.values()], produced: produced.sort(newest), exec: [...exec.values()], appearances: appearances.sort(newest) };
  }, [credits, ix]);

  if (!a) return <div className="empty">This artist isn't in your library. <Link to="/artists">All artists</Link></div>;
  const day = (r: Release) => r.date ?? `${r.year ?? 0}`;
  const rt = (r: Release) => ix.ann.get(`release:${r.id}`)?.rating ?? 0;
  const sorter: Record<string, (x: Release, y: Release) => number> = {
    newest: (x, y) => day(y).localeCompare(day(x)), oldest: (x, y) => day(x).localeCompare(day(y)),
    rating: (x, y) => rt(y) - rt(x) || day(y).localeCompare(day(x)), title: (x, y) => x.title.localeCompare(y.title), type: (x, y) => x.type.localeCompare(y.type) || day(y).localeCompare(day(x)), artist: (x, y) => (x.artist_credit ?? '').localeCompare(y.artist_credit ?? '') || day(y).localeCompare(day(x)),
  };
  const inOrder = (rs: Release[]) => flip([...rs].sort(sorter[discSort] ?? sorter.newest), discRev, (r) => (discSort === 'rating' ? rt(r) > 0 : true));
  const sorted = inOrder(discog);
  // Deluxe editions stay out of the way until Deluxe view is on; singles, leaks and guest appearances are lists further down
  const headingOf = (t: string) => COVERS.find(([, ts]) => ts.includes(t))?.[0] ?? (RELEASE_TYPES.includes(t) ? 'Other' : t);
  const byHeading = new Map<string, Release[]>();
  for (const r of sorted) {
    if (r.type === 'Deluxe' || Object.values(LISTS).includes(r.type)) continue;
    const k = headingOf(r.type);
    (byHeading.get(k) ?? byHeading.set(k, []).get(k)!).push(r);
  }
  const listed = (type: string) => sorted.filter((r) => r.type === type);
  const labelsHere = artistLabels(ix, a.id);
  const rated = discog.map((r) => ix.ann.get(`release:${r.id}`)?.rating).filter(Boolean) as number[];
  const avg = rated.length ? rated.reduce((s, x) => s + x, 0) / rated.length : null;
  const plays = discog.reduce((n, r) => n + playsOf(ix, apple.of, r).plays, 0);
  const concerts = data.concerts.filter((c) => c.artist_id === a.id);
  const save = (patch: Partial<Artist>) => upsert('artists', [{ ...a, ...patch, updated_at: now() }]);

  const singles = listed(LISTS.singles); const leaks = listed(LISTS.leaks); const guest = listed(LISTS.guest);
  const load = (rs: Release[]) => () => void st.loadReleaseTracks(rs.map((r) => r.id));
  const prodRows = produced.map(({ t, r }) => trackRow(ix, t, r));
  const apRows = [...guest.map((r) => releaseRow(ix, r)), ...appearances.map(({ r, t }) => trackRow(ix, t, r,
    trackArtists(ix, t.id, 'featured').some((x) => x.id === a.id) ? { onRemove: { label: `Not ${a.name} — remove this appearance`, run: () => void st.setTrackCredits(t.id, 'featured', trackArtists(ix, t.id, 'featured').filter((x) => x.id !== a.id).map((x) => x.name)) } } : {}))];

  // Every section on the page, in its usual order. Dragging changes the order only until you next open the page.
  type Sec = { id: string; name: string; covers?: Release[]; list?: { id: string; rows: CreditRow[]; onOpen?: () => void }; node?: React.ReactNode };
  const headings = [...COVERS.map(([n]) => n), ...customTypes(discog), 'Other'];
  const types = headings.filter((n) => byHeading.has(n)); // what the types drop-down can hide, besides the sections further down
  const usual: Sec[] = [
    ...(grouped ? headings.map((n): Sec => ({ id: n, name: n, covers: byHeading.get(n) }))
      : [{ id: 'All releases', name: 'All releases', covers: inOrder(types.filter((n) => !hidden.includes(n)).flatMap((n) => byHeading.get(n)!)) }]),
    { id: 'Stanfield', name: 'Stanfield', covers: inOrder(stanfield) },
    { id: 'Production', name: 'Production', list: { id: 'production', rows: prodRows } },
    { id: 'Executive producer', name: 'Executive producer', covers: inOrder(exec) },
    { id: 'Singles', name: 'Singles', list: { id: 'singles', rows: singles.map((r) => releaseRow(ix, r)), onOpen: load(singles) } },
    { id: 'Leaks', name: 'Leaks', list: { id: 'leaks', rows: leaks.map((r) => releaseRow(ix, r)), onOpen: load(leaks) } },
    { id: 'Appearances', name: 'Appearances', list: { id: 'appearances', rows: apRows, onOpen: load(guest) } },
    { id: 'Seen live', name: 'Seen live', node: concerts.length > 0 && <><div className="sec-head"><h2 className="h-sec">Seen live</h2><Plus name="Seen live" onClick={() => setAddTo({ id: 'Seen live' })} /></div>
      {concerts.map((c) => <div key={c.id} className="row" style={{ padding: '4px 0' }}><span className="num muted">{fmtDate(c.date)}</span><strong>{c.tour}</strong><span className="muted">{[c.venue, c.location].filter(Boolean).join(', ')}</span></div>)}</> },
  ];
  // Deluxe view: every deluxe they have in one place, wherever else it's shown
  if (deluxe) usual.splice(grouped ? 2 : 1, 0, { id: 'Deluxe editions', name: 'Deluxe editions', covers: inOrder(deluxes) });
  const there = usual.filter((s) => s.covers?.length || s.list?.rows.length || s.node);
  const empty = usual.filter((s) => !there.includes(s) && s.id !== 'All releases');
  // What a new release in a section is. Sections of your own types are named after the type.
  const typeFor = (sec: string) => COVERS.find(([n]) => n === sec)?.[1][0] ?? ({ Singles: LISTS.singles, Leaks: LISTS.leaks, 'Deluxe editions': 'Deluxe', 'All releases': 'Album' } as Record<string, string>)[sec] ?? sec;
  const usualIds = there.map((s) => s.id);
  const ids = arrange(usualIds, order);
  const everySection = ids.map((x) => there.find((s) => s.id === x)!);
  const sections = everySection.filter((s) => !hidden.includes(s.id));
  // The same choices whether or not the page is grouped, so ticking Group by type never changes what you see
  const choices = [...types.map((n) => ({ id: n, name: n, n: byHeading.get(n)!.length })), ...there.filter((s) => !headings.includes(s.id) && s.id !== 'All releases').map((s) => ({ id: s.id, name: s.name, n: s.covers?.length ?? s.list?.rows.length }))];
  const moved = ids.join('|') !== usualIds.join('|');
  const pickAll: Item[] = sections.flatMap((s) => [...(s.covers ?? []).map((r) => ({ type: 'release' as const, id: r.id })), ...(s.list?.rows ?? []).map(rowItem)])
    .filter((x, i, arr) => arr.findIndex((y) => y.type === x.type && y.id === x.id) === i);

  async function quickLink() {
    setBusy('Looking up…');
    try {
      const res = await autoLinkArtist(a!); await save(res.patch);
      const failed = [...new Set(res.errors.map((e) => e.split(':')[0]))];
      say(`${res.found.length ? `Found: ${res.found.join(', ')}.` : 'No confident matches — add links by hand.'}${failed.length ? ` Couldn't reach ${failed.join(', ')}.` : ''}`);
    }
    catch (e) { say((e as Error).message); } finally { setBusy(''); }
  }

  return (
    <SelectionProvider all={pickAll}>
    <div>
      <div className="hero person">
        <button type="button" className="list-cover photo-btn" title="Change picture, or find one online" aria-label={`Change ${a.name}'s picture`} onClick={() => setPhoto(true)}>
          <Cover src={a.image_url} title={a.name} eager round /><span className="list-cover-edit">Change</span></button>
        <div>
          {details && <PageKicker type="artist" id={a.id} label={<>{a.is_producer ? 'Artist and producer' : 'Artist'}{a.aliases.length ? ` · also ${a.aliases.join(', ')}` : ''}</>} onEdit={() => setEditing(true)} />}
          <h1 className="hero-name">{a.name}</h1>
          {details && <>
          {members.length > 0 && <div className="hero-people"><span className="muted">Members </span>{members.map((m, i) => { const ma = m.id ? ix.artists.get(m.id) : undefined; return (
            <span key={`${m.name}${i}`} style={m.end ? { opacity: 0.75 } : undefined}>{i ? ', ' : ''}{ma ? <Link to={`/artist/${ma.id}`} style={{ fontWeight: 600 }}>{ma.name}</Link> : <span>{m.name}</span>}
              {years(m) && <span className="muted small"> ({years(m)})</span>}
              {!ma && <button className="btn sm ghost" title={`Add ${m.name} to your library`} aria-label={`Add ${m.name} to library`} onClick={async () => {
                const { artist: na } = st.ensureArtist(m.name, { ext: m.mbid ? { mbid: m.mbid } : {} });
                await st.upsert('artists', [{ ...a, ext: { ...a.ext, members: members.map((x, j) => (j === i ? { ...x, id: na.id } : x)) }, updated_at: now() }]);
                void st.findFeaturesFor(na); st.say(`Added ${m.name}`);
              }}>+</button>}</span>); })}</div>}
          {memberOf.length > 0 && <div className="hero-people"><span className="muted">Member of </span>{memberOf.map(({ group, m }, i) => <span key={group.id}>{i ? ', ' : ''}<Link to={`/artist/${group.id}`} style={{ fontWeight: 600 }}>{group.name}</Link>{years(m) && <span className="muted small"> ({years(m)})</span>}</span>)}</div>}
          <div className="hero-meta">
            {showCounts && <span>{discog.length} release{discog.length === 1 ? '' : 's'}</span>}
            {showCounts && produced.length > 0 && <span>{produced.length} song{produced.length === 1 ? '' : 's'} produced</span>}
            {plays > 0 && <span className="num" title="Their releases, in Apple Music">{plays.toLocaleString()} play{plays === 1 ? '' : 's'}</span>}
            {ix.lastByArtist.get(a.id) && <span>Latest release {fmtDate(ix.lastByArtist.get(a.id))}</span>}
            {avg !== null && <span className="num">Your average {avg.toFixed(1)} ★ across {rated.length}</span>}
          </div>
          <LinkIcons links={a.links} onEdit={() => setEditLinks(true)} />
          {labelsHere.length > 0 && <div className="row" style={{ marginTop: 8, gap: 5 }}>
            {labelsHere.slice(0, 8).map(({ label, manual, n }) => <Link key={label.id} className="chip" to={`/label/${label.id}`} title={manual ? 'Set by you' : `${n} release${n === 1 ? '' : 's'}`}>{label.name}</Link>)}
          </div>}
          </>}
        </div>
      </div>
      <div className="row">
        <button className="btn" onClick={() => setAddingRel(true)}>Add a release</button>
        <SelectButton />
        <AddToList type="artist" id={a.id} />
        <button className="btn" onClick={() => setDisco(true)} title="Searches Apple Music’s catalogue and MusicBrainz online">Import discography</button>
        <button className={`btn${deluxe ? ' on' : ''}`} aria-pressed={deluxe} disabled={!deluxes.length} title={deluxes.length ? 'Show every deluxe edition they have under its own heading' : 'No deluxe editions yet'} onClick={() => setDeluxe(!deluxe)}>Deluxe view</button>
        <button className={`btn${details ? ' on' : ''}`} aria-expanded={details} onClick={() => setDetails(!details)}>Details</button>
        {choices.length > 0 && <label className="row group-type"><input type="checkbox" checked={grouped} onChange={(e) => setGrouped(e.target.checked)} /> Group by type</label>}
        {choices.length > 0 && <TypePicker names={showCounts ? choices : choices.map((c) => ({ ...c, n: undefined }))} hidden={hidden.filter((h) => choices.some((c) => c.id === h))} onChange={setHidden} />}
        {choices.length > 0 && <ViewSwitch value={view} onChange={setView} />}
        {details && <MoreMenu>
        <button className="btn" disabled={!!busy} onClick={quickLink}>Find links &amp; photo</button>
        <button className="btn" disabled={!discog.some((r) => !r.links.apple)} onClick={() => { linkQueue.add('release', discog.filter((r) => !r.links.apple || !r.artwork_url).map((r) => r.id)); say('Linking releases in the background'); }}>Link all releases</button>
        <button className="btn" onClick={() => setMerging(true)}>Merge…</button>
        <button className="btn" disabled={!!busy} title="Looks up band members on MusicBrainz" onClick={async () => {
          if (a.ext.members_manual && !confirm('You’ve edited the members by hand. Replace them with what MusicBrainz has?')) return;
          setBusy('Looking up members…');
          try {
            const res = await fetchMembers(ix, a);
            await save({ ext: { ...a.ext, mbid: a.ext.mbid ?? res.mbid, mb_type: res.type ?? a.ext.mb_type, members_at: now(), ...(res.members ? { members: res.members, members_manual: false } : {}) } });
            say(res.members ? `${res.members.length} members found` : res.type && res.type !== 'Group' ? `MusicBrainz lists ${a.name} as a ${res.type.toLowerCase()}, not a group` : 'No members found on MusicBrainz');
          } catch (e) { say((e as Error).message); } finally { setBusy(''); }
        }}>Find members</button>
        {splitNames.length > 1 && <button className="btn" title={`Credit everything to ${splitNames.join(' and ')} separately`} onClick={async () => {
          if (!confirm(`Split “${a.name}” into ${splitNames.join(' + ')}? Everything credited to it goes to each of them, and this joint entry is removed.`)) return;
          const parts = splitNames.map((n) => st.ensureArtist(n).artist);
          await st.splitArtist(a, parts); st.say(`Split into ${splitNames.join(' + ')}`); nav(`/artist/${parts[0].id}`);
        }}>Split…</button>}
        <select className="select" value={(a.ext.show_in_artists as string) ?? ''} onChange={(e) => void save({ ext: { ...a.ext, show_in_artists: e.target.value || undefined } })} aria-label="Show in Artists" title="Whether this person appears on the Artists page">
          <option value="">Artists page: auto ({shownInArtists(ix, { ...a, ext: { ...a.ext, show_in_artists: undefined } }) ? 'shown' : 'hidden'})</option><option value="always">Artists page: always</option><option value="never">Artists page: never</option></select>
        <button className="btn" disabled={featBusy} title="Looks for “feat. / ft. / with …” this artist in every song title" onClick={async () => { setFeatBusy(true); try { const n = await st.findFeaturesFor(a); st.say(n ? `Found ${n} new feature${n > 1 ? 's' : ''}` : 'No new features found'); } catch (e) { st.say((e as Error).message); } finally { setFeatBusy(false); } }}>{featBusy ? 'Searching…' : 'Find features'}</button>
        </MoreMenu>}
        {busy && <span className="small muted">{busy}</span>}
      </div>

      <div style={{ marginTop: 18 }}>
        <div>
          {details && <>
          <OldNotes type="artist" id={a.id} />
          {a.bio && <p style={{ marginTop: 0 }}>{bioOpen || a.bio.length < 420 ? a.bio : `${a.bio.slice(0, 420)}… `}{a.bio.length >= 420 && <button className="btn sm ghost" onClick={() => setBioOpen(!bioOpen)}>{bioOpen ? 'Less' : 'More'}</button>}</p>}
          {discog.length > 0 && <div className="row" style={{ marginTop: 8 }}>
            <SortSelect value={discSort} onChange={(v) => { setDiscSort(v); setDiscRev(false); }} rev={discRev} onRev={setDiscRev} options={[['newest', 'Release date'], ['rating', 'Your rating'], ['title', 'Title A–Z'], ...(discSort === 'type' ? [['type', 'Type A–Z'] as [string, string]] : []), ...(discSort === 'artist' ? [['artist', 'Artist A–Z'] as [string, string]] : [])]} />
            <label className="row"><input type="checkbox" checked={showCounts} onChange={(e) => setShowCounts(e.target.checked)} /> Show counts</label>
          </div>}
          </>}
          {!discog.length && <div className="empty">No releases yet. <br /><button className="btn" onClick={() => setDisco(true)}>Import discography</button></div>}
          {discog.length > 0 && !deluxe && discog.every((r) => r.type === 'Deluxe') && <div className="empty">Only deluxe editions here. <button className="btn" onClick={() => setDeluxe(true)}>Deluxe view</button></div>}
          {choices.length > 0 && !sections.length && <div className="empty">Every type is hidden. <button className="btn" onClick={() => setHidden([])}>Show all</button></div>}
          <div className={sections.length > 1 ? 'artist-body' : undefined}>
            {sections.length > 1 && <SectionNav sections={sections} onOrder={setOrder} onReset={moved ? () => setOrder(null) : undefined} />}
            <div className="artist-secs">{sections.map((s) => { const picks = s.covers?.map((r) => ({ type: 'release' as const, id: r.id })) ?? []; return (
              <SectionWrap key={s.id} id={s.id} name={s.name} ids={ids} drag={drag} onOrder={setOrder}>
                {s.covers ? <GridSection name={s.name} count={showCounts ? s.covers.length : undefined} add={<Plus name={s.name} onClick={() => setAddTo({ id: s.id })} />}>
                  {view === 'table' ? <ReleaseTable rows={s.covers} order={picks} artist={s.covers.some((r) => r.artist_credit !== a.name)} sort={{ newest: 'date-desc' }[discSort] ?? discSort} rev={discRev}
                    onSort={(c) => { const k = c === 'date-desc' ? 'newest' : c; if (!(k in sorter)) return; setDiscRev(discSort === k && !discRev); setDiscSort(k); }} />
                  : <div className="grid tight">{s.covers.map((r, i) => <PickTile key={r.id} item={picks[i]} order={picks}><ReleaseTile r={r} showArtist={r.artist_credit !== a.name} /></PickTile>)}</div>}
                </GridSection> : s.list ? <CreditSection id={s.list.id} title={s.name} rows={s.list.rows} onOpen={s.list.onOpen} add={<Plus name={s.name} onClick={() => setAddTo({ id: s.id })} />} /> : s.node}
              </SectionWrap>); })}
              {empty.length > 0 && <select className="select bare muted sec-more" aria-label="Add to a section that's empty" value="" onChange={(e) => setAddTo({ id: e.target.value })}>
                <option value="" disabled>+ Add to another section</option>{empty.map((s) => <option key={s.id}>{s.name}</option>)}</select>}</div>
          </div>
          <div style={{ marginTop: 40 }}><button className="btn danger" onClick={async () => { if (confirm(`Delete ${a.name}? Their releases stay in your library.`)) { await st.deleteArtist(a.id); nav('/artists'); } }}>Delete artist</button></div>
        </div>
      </div>

      {editLinks && <LinksEditor links={a.links} onClose={() => setEditLinks(false)} onSave={(links) => save({ links })} />}
      {photo && <PhotoPicker artist={a} onClose={() => setPhoto(false)} onSave={(patch) => save(patch)} />}
      {editing && <ArtistForm artist={a} onClose={() => setEditing(false)} />}
      {addingRel && <ReleaseForm defaults={{ artist_credit: a.name }} onClose={() => setAddingRel(false)} />}
      {addTo && (() => {
        const close = () => setAddTo(null);
        if (addTo.id === 'Appearances' || addTo.id === 'Production') return <AddSong artist={a} role={addTo.id === 'Production' ? 'producer' : 'featured'} onClose={close} />;
        if (addTo.id === 'Seen live') return <AddConcert artist={a} onClose={close} />;
        if (addTo.id === 'Executive producer') return addTo.title === undefined ? <AddExec artist={a} onClose={close} onNew={(title) => setAddTo({ id: addTo.id, title })} />
          : <ReleaseForm stay execs={a.name} defaults={{ title: addTo.title }} onClose={close} />;
        return <ReleaseForm stay defaults={{ artist_credit: a.name, type: typeFor(addTo.id) }} onClose={close} />;
      })()}
      {disco && <DiscographyImporter artist={a} onClose={() => setDisco(false)} />}
      {merging && <MergeArtist artist={a} onClose={() => setMerging(false)} />}
      <BulkBar />
    </div>
    </SelectionProvider>
  );
}

/** Change an artist's picture. Looks them up on Spotify, Apple Music and Deezer straight away, so there's usually one to pick. */
function PhotoPicker({ artist: a, onClose, onSave }: { artist: Artist; onClose: () => void; onSave: (p: Partial<Artist>) => Promise<unknown> }) {
  const { say } = useStore();
  const [found, setFound] = useState<{ photos: Photo[]; links: Artist['links'] } | null>(null);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { let live = true; void artistPhotos(a).then((r) => live && setFound(r), () => live && setFound({ photos: [], links: {} })); return () => { live = false; }; }, [a.id]);
  return <ImagePicker title={`Picture of ${a.name}`} onClose={onClose} resetLabel={a.image_url ? 'Remove picture' : undefined}
    onSet={async (u) => { await onSave({ image_url: u, links: { ...(u && found?.links), ...a.links } }); say(u ? 'Picture updated' : 'Picture removed'); }}
    top={(pick) => <div style={{ marginBottom: 18 }}><div className="label">Found online</div>
      {!found ? <div className="small muted">Looking on Spotify, Apple Music and Deezer…</div> : !found.photos.length ? <div className="small muted">Nothing found for {a.name}. Upload or paste one instead.</div>
        : <div className="photo-choices">{found.photos.map((p) => <button type="button" key={p.url} onClick={() => pick(p.url)}><img src={p.url} alt={`${a.name} on ${p.from}`} /><span className="small">{p.from}</span></button>)}</div>}</div>} />;
}

export function ArtistForm({ artist, onClose }: { artist?: Artist; onClose: () => void }) {
  const { upsert, ix, setArtistLabels, findFeaturesFor, say } = useStore();
  const edits = useEdits();
  const nav = useNavigate();
  const manualLabels = artist ? (ix.artistLabelsByArtist.get(artist.id) ?? []).map((x) => ix.labels.get(x.label_id)?.name).filter(Boolean).join(', ') : '';
  const [labels, setLabels] = useState(manualLabels);
  const [f, setF] = useState({ name: artist?.name ?? '', aliases: artist?.aliases.join(', ') ?? '', image_url: artist?.image_url ?? '', bio: artist?.bio ?? '', is_producer: artist?.is_producer ?? false });
  const oldMembers = artist ? groupMembers(artist) : [];
  const [members, setMembers] = useState(() => oldMembers.map((m) => (m.id ? ix.artists.get(m.id)?.name ?? m.name : m.name)));
  return (
    <Modal title={artist ? 'Edit artist' : 'Add an artist'} onClose={onClose}>
      <form className="form-grid" onSubmit={async (e) => {
        e.preventDefault(); if (!f.name.trim()) return;
        const before = oldMembers.map((m) => (m.id ? ix.artists.get(m.id)?.name ?? m.name : m.name));
        const membersChanged = members.join('|') !== before.join('|');
        // Keep the years we already had for anyone still listed; anything typed by hand is never overwritten by a lookup
        const nextMembers = membersChanged ? linkMembers(ix, members.map((n) => oldMembers.find((m) => norm(m.name) === norm(n) || (m.id && norm(ix.artists.get(m.id)?.name ?? '') === norm(n))) ?? { name: n })) : oldMembers;
        const baseExt = (artist?.ext ?? {}) as Artist['ext'];
        const ext = membersChanged ? { ...baseExt, members: nextMembers, members_manual: true } as Artist['ext'] : baseExt;
        const a: Artist = { ...(artist ?? { id: uid(), links: {}, ext: {}, created_at: now() }), ext, name: f.name.trim(), aliases: f.aliases.split(',').map((s) => s.trim()).filter(Boolean), image_url: f.image_url || null, bio: f.bio || null, is_producer: f.is_producer, updated_at: now() } as Artist;
        // Renamed: keep the old name as another name, and change it on their releases and songs too
        const renamed = artist && norm(artist.name) !== norm(a.name);
        if (renamed && !a.aliases.some((x) => norm(x) === norm(artist.name))) a.aliases = [...a.aliases, artist.name];
        await upsert('artists', [a]);
        if (renamed) void edits.renameArtist(a, artist.name).then((n) => say(`Renamed to ${a.name}${n ? ` on ${n} release${n === 1 ? '' : 's'} and song${n === 1 ? '' : 's'}` : ''} — “${artist.name}” kept as another name`));
        if (labels !== manualLabels) await setArtistLabels(a.id, labels.split(','));
        onClose(); if (!artist) { nav(`/artist/${a.id}`); void findFeaturesFor(a).then((n) => n && say(`Found ${n} feature${n > 1 ? 's' : ''} for ${a.name}`)).catch(() => undefined); }
      }}>
        <label className="full"><span className="label">Name</span><input className="input" style={{ width: '100%' }} required autoFocus value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="full"><span className="label">Other names, comma-separated (helps matching)</span><input className="input" style={{ width: '100%' }} value={f.aliases} onChange={(e) => setF({ ...f, aliases: e.target.value })} /></label>
        <label className="full"><span className="label">Labels they're signed to, comma-separated (labels from their releases show up automatically)</span><input className="input" style={{ width: '100%' }} value={labels} onChange={(e) => setLabels(e.target.value)} /></label>
        <div className="full"><span className="label">Members (for groups) — type a name and press Enter</span><PeopleInput value={members} onChange={setMembers} placeholder="Add a member" /></div>
        <label className="full"><span className="label">Photo URL</span><input className="input" style={{ width: '100%' }} value={f.image_url} onChange={(e) => setF({ ...f, image_url: e.target.value })} /></label>
        <label className="full"><span className="label">Bio</span><textarea className="textarea" value={f.bio} onChange={(e) => setF({ ...f, bio: e.target.value })} /></label>
        <label className="row full"><input type="checkbox" checked={f.is_producer} onChange={(e) => setF({ ...f, is_producer: e.target.checked })} /> Show under producers</label>
        <div className="full row"><span className="spacer" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary">{artist ? 'Save changes' : 'Add artist'}</button></div>
      </form>
    </Modal>
  );
}

function MergeArtist({ artist, onClose }: { artist: Artist; onClose: () => void }) {
  const { data, mergeArtists, say } = useStore();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const opts = q.length < 2 ? [] : data.artists.filter((x) => x.id !== artist.id && norm(x.name).includes(norm(q))).slice(0, 10);
  async function merge(into: Artist) {
    await mergeArtists(artist, into);
    say(`Merged ${artist.name} into ${into.name}`); onClose(); nav(`/artist/${into.id}`);
  }
  return (
    <Modal title={`Merge ${artist.name} into…`} onClose={onClose}>
      <p className="small muted" style={{ marginTop: -8 }}>Use this for duplicates. Everything credited to {artist.name} moves to the artist you pick, and “{artist.name}” becomes one of their other names.</p>
      <input className="input" style={{ width: '100%' }} autoFocus placeholder="Search artists" value={q} onChange={(e) => setQ(e.target.value)} />
      <div style={{ marginTop: 10 }}>{opts.map((o) => <button key={o.id} className="dd-item btn ghost" style={{ width: '100%', justifyContent: 'flex-start' }} onClick={() => merge(o)}><Cover src={o.image_url} title={o.name} size={32} round />{o.name}</button>)}</div>
    </Modal>
  );
}

// ——— Discography import from Apple Music + MusicBrainz ———
interface Row { key: string; title: string; credit: string; date?: string; type: string; artwork?: string; apple?: AppleAlbum; mb?: MBGroup; have?: Release }
/** An album and a single can share a name ("Money in the Bank"), so they're kept apart; repeats of the same thing are merged. */
const importKey = (title: string, type: string) => `${norm(title)}|${type === 'Single' ? 'single' : ''}`;
function mbType(g: MBGroup) {
  if (g.secondary.includes('Mixtape/Street')) return 'Mixtape';
  if (g.secondary.includes('Compilation')) return 'Compilation';
  if (g.secondary.includes('Live')) return 'Live';
  if (g.secondary.includes('Soundtrack')) return 'Soundtrack';
  if (g.secondary.includes('Remix')) return 'Other';
  return g.type === 'Album' ? 'Album' : g.type === 'EP' ? 'EP' : g.type === 'Single' ? 'Single' : 'Other';
}

/** Tries a few times, further apart each time: MusicBrainz turns people away for a moment when it's busy. */
async function stubborn<T>(f: () => Promise<T>, waits = [1500, 4000, 8000]): Promise<T> {
  for (let i = 0; ; i++) try { return await f(); } catch (e) { if (i >= waits.length) throw e; await new Promise((ok) => setTimeout(ok, waits[i])); }
}

function DiscographyImporter({ artist, onClose }: { artist: Artist; onClose: () => void }) {
  const st = useStore();
  const { ix, upsert, say } = st;
  const [rows, setRows] = useState<Row[] | null>(null);
  const [status, setStatus] = useState('');
  const [impSort, setImpSort] = usePref<{ col: string; asc: boolean }>('import.sort', { col: 'date', asc: true });
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [impQ, setImpQ] = useState('');
  const [types, setTypes] = useState<Set<string>>(new Set()); // nothing shown or ticked until you choose
  const [mbChoices, setMbChoices] = useState<{ id: string; name: string; disambiguation?: string; country?: string }[] | null>(null);

  const [noMb, setNoMb] = useState(false);
  async function load(mbidOverride?: string) {
    setNoMb(false); setStatus('Finding the artist on Apple Music and MusicBrainz…'); setMbChoices(null);
    const ext = { ...artist.ext }; const links = { ...artist.links };
    try {
      if (!ext.apple_id) { const m = (await appleSearchArtists(artist.name)).find((x) => norm(x.name) === norm(artist.name)); if (m) { ext.apple_id = m.id; links.apple ??= m.url; } }
      if (mbidOverride) ext.mbid = mbidOverride;
      if (!ext.mbid) {
        const c = (await mbSearchArtists(artist.name)).filter((x) => norm(x.name) === norm(artist.name));
        if (c.length === 1) ext.mbid = c[0].id; else if (c.length > 1) setMbChoices(c);
      }
      if (ext.apple_id !== artist.ext.apple_id || ext.mbid !== artist.ext.mbid) await upsert('artists', [{ ...artist, ext, links, updated_at: now() }]);
      setStatus('Loading releases…');
      const mine = (ix.creditsByArtist.get(artist.id) ?? []).filter((c) => c.role === 'primary' && c.release_id).map((c) => ix.releases.get(c.release_id!)!).filter(Boolean);
      const haveBy = new Map(mine.map((r) => [importKey(r.title, r.type), r]));
      let apple: AppleAlbum[] | null = null, mb: MBGroup[] | null = null; const missing: string[] = [];
      // Each source shows as soon as it answers. MusicBrainz is the only one that knows a mixtape from an album, and it's often busy.
      const show = () => {
        const map = new Map<string, Row>();
        for (const g of mb ?? []) {
          const type = mbType(g); const k = importKey(g.title, type);
          if (!map.has(k)) map.set(k, { key: k, title: g.title, credit: g.artist || artist.name, date: g.date, type, mb: g, have: haveBy.get(k) });
        }
        for (const al of apple ?? []) {
          const k = importKey(al.title, al.kind); const e = map.get(k);
          if (e) { e.apple ??= al; e.artwork ??= al.artwork; e.date ??= al.date; if (e.type === 'Other') e.type = al.kind; }
          else map.set(k, { key: k, title: al.title, credit: al.artist, date: al.date, type: al.kind, artwork: al.artwork, apple: al, have: haveBy.get(k) });
        }
        setRows([...map.values()].sort((x, y) => (x.date ?? '9').localeCompare(y.date ?? '9')));
        const say = (n: unknown[] | null, name: string) => (n ? `${n.length} from ${name}` : missing.includes(name) ? `${name} didn’t answer` : `still waiting for ${name}…`);
        const parts = [ext.apple_id ? say(apple, 'Apple Music') : 'not found on Apple Music', ext.mbid ? say(mb, 'MusicBrainz') : 'not found on MusicBrainz'];
        const repeats = (apple?.length ?? 0) + (mb?.length ?? 0) - map.size;
        setStatus(apple && mb && !apple.length && !mb.length ? 'Nothing found. Check the artist name, or add releases by hand.' : `${parts.join(', ')}${apple && mb && repeats > 0 ? `. ${map.size} different releases once repeats are merged` : ''}`);
        setNoMb(missing.includes('MusicBrainz'));
      };
      const failed = (name: string) => () => { missing.push(name); show(); };
      await Promise.all([
        ext.apple_id ? appleArtistAlbums(ext.apple_id as number).then((x) => { apple = x; show(); }, failed('Apple Music')) : null,
        ext.mbid ? stubborn(() => mbArtistGroups(ext.mbid!)).then((x) => { mb = x; show(); }, failed('MusicBrainz')) : null,
      ]);
      if (!ext.apple_id && !ext.mbid) show();
    } catch (e) { setStatus((e as Error).message); }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, []);

  async function importSel() {
    const chosen = rows!.filter((r) => sel.has(r.key) && !r.have);
    const rels: Release[] = chosen.map((r) => ({
      id: uid(), title: r.title, type: r.type, date: r.date && r.date.length === 10 ? r.date : null, year: r.date ? Number(r.date.slice(0, 4)) : null,
      artist_credit: r.credit, artwork_url: r.artwork ?? null, source: 'import', created_at: now(), updated_at: now(),
      links: { ...(r.apple ? { apple: r.apple.url } : {}), ...(r.mb ? { musicbrainz: `https://musicbrainz.org/release-group/${r.mb.id}` } : {}) },
      ext: { ...(r.apple ? { apple_id: r.apple.id } : {}), ...(r.mb ? { mbid: r.mb.id } : {}) },
    }));
    await upsert('releases', rels);
    rels.forEach((r) => {
      st.creditArtist(artist.id, { release_id: r.id }, 'primary', 0);
      if (norm(r.artist_credit!) !== norm(artist.name)) {
        const { names } = parseArtistCredit(r.artist_credit!, true);
        names.filter((n) => norm(n) !== norm(artist.name)).forEach((n, i) => st.creditArtist(st.ensureArtist(n).artist.id, { release_id: r.id }, 'primary', i + 1));
      }
    });
    linkQueue.add('release', rels.map((r) => r.id));
    say(`Added ${rels.length} releases — fetching links in the background`); onClose();
  }

  const sortVal = (r: NonNullable<typeof rows>[number], c: string) => c === 'title' ? r.title : c === 'type' ? r.type : c === 'source' ? [r.apple && 'Apple', r.mb && 'MB'].filter(Boolean).join(' + ') : r.date ?? '';
  const qn = norm(impQ);
  const visible = (rows?.filter((r) => (qn ? norm(`${r.title} ${r.credit ?? ''}`).includes(qn) : types.has(r.type))) ?? [])
    .slice().sort((x, y) => { const a = sortVal(x, impSort.col), b = sortVal(y, impSort.col); if (!a !== !b) return a ? -1 : 1; const c = a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }); return impSort.asc ? c : -c; });
  const impTh = (c: string, label: string) => <th style={{ cursor: 'pointer' }} onClick={() => setImpSort(impSort.col === c ? { col: c, asc: !impSort.asc } : { col: c, asc: true })} aria-sort={impSort.col === c ? (impSort.asc ? 'ascending' : 'descending') : undefined}>{label}{impSort.col === c ? (impSort.asc ? ' ↑' : ' ↓') : ''}</th>;
  const allTypes = [...new Set(rows?.map((r) => r.type) ?? [])];
  return (
    <Modal title={`Import ${artist.name}'s discography`} onClose={onClose} wide>
      <div className="small muted" role="status" style={{ marginBottom: 12 }}>{status}</div>
      {noMb && <div className="panel row" style={{ marginBottom: 12 }}><span>Mixtapes and most EPs are missing: only MusicBrainz lists them separately, and it’s busy right now.</span><button className="btn sm" onClick={() => void load()}>Try again</button></div>}
      {mbChoices && <div className="panel" style={{ marginBottom: 12 }}>
        <div className="label">More than one “{artist.name}” on MusicBrainz — which one?</div>
        {mbChoices.map((c) => <button key={c.id} className="btn sm" style={{ margin: 3 }} onClick={() => load(c.id)}>{c.name}{c.disambiguation ? ` (${c.disambiguation})` : ''}{c.country ? ` · ${c.country}` : ''}</button>)}
      </div>}
      {rows && <>
        <div className="row" style={{ marginBottom: 10 }}>
          <input className="input" style={{ width: 200 }} placeholder="Search all releases…" aria-label="Search releases" value={impQ} onChange={(e) => setImpQ(e.target.value)} />
          {allTypes.map((t) => <button key={t} className={`chip${types.has(t) ? ' on' : ''}`} onClick={() => { const n = new Set(types); if (n.has(t)) { n.delete(t); setSel(new Set([...sel].filter((k) => rows.find((r) => r.key === k)?.type !== t))); } else n.add(t); setTypes(n); }}>{t} {rows.filter((r) => r.type === t).length}</button>)}
          <span className="spacer" />
          <button className="btn sm" disabled={!visible.length} onClick={() => setSel(new Set(visible.filter((r) => !r.have).map((r) => r.key)))}>Select all shown</button>
          <button className="btn sm" onClick={() => setSel(new Set())}>Select none</button>
        </div>
        {!qn && !types.size ? <div className="empty">Pick the types you want to see, or search.</div> : <div style={{ maxHeight: '55vh', overflowY: 'auto' }}><table className="table">
          <thead><tr><th /><th />{impTh('title', 'Name')}{impTh('type', 'Type')}{impTh('date', 'Date')}{impTh('source', 'Source')}<th /></tr></thead><tbody>{visible.map((r) => (
          <tr key={r.key} style={{ opacity: r.have ? .55 : 1 }}>
            <td style={{ width: 30 }}><input type="checkbox" disabled={!!r.have} checked={sel.has(r.key)} aria-label={`Select ${r.title}`} onChange={(e) => { const n = new Set(sel); if (e.target.checked) n.add(r.key); else n.delete(r.key); setSel(n); }} /></td>
            <td className="thumb"><Cover src={r.artwork} title={r.title} size={36} /></td>
            <td><strong>{r.title}</strong>{r.credit !== artist.name && <div className="small muted">{r.credit}</div>}</td>
            <td className="muted">{r.type}</td><td className="num muted">{r.date}</td>
            <td className="small muted">{[r.apple && 'Apple', r.mb && 'MB'].filter(Boolean).join(' + ')}</td>
            <td className="small">{r.have ? <Link to={`/release/${r.have.id}`}>In library</Link> : ''}</td>
          </tr>))}</tbody></table></div>}
        <div className="row" style={{ marginTop: 14 }}><span className="spacer" /><button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!sel.size} onClick={importSel}>Add {sel.size} to library</button></div>
      </>}
    </Modal>
  );
}
