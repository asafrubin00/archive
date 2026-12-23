import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { BackupButton } from '../../components/BackupButton';
import { useStore } from '../../lib/store';
import { exportTracker } from '../exporter';
import { fileOrder, planImport, readFile, type Parsed, type Plan } from '../importers';
import { duplicates } from '../logic';
import { fillQueue, mediaKeys, needsDetails } from '../sources';
import { useMedia } from '../store';
import { itemPath, KIND_LIST, KINDS, MEDIA_TABLES, type Kind, type MediaData, type MediaItem } from '../types';
import { Poster, starText } from '../ui';

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export default function MediaSettings({ kind }: { kind: Kind }) {
  const { data, items, change, replaceAll, latest, saveFound, needsSetup } = useMedia(); const { say } = useStore();
  const [plan, setPlan] = useState<Plan | null>(null); const [files, setFiles] = useState<Parsed[]>([]); const [sitesWin, setSitesWin] = useState(false); const [busy, setBusy] = useState(''); const [keys, setKeys] = useState<{ tmdb: boolean; igdb: boolean } | null>(null);
  const q = useSyncExternalStore(fillQueue.subscribe, fillQueue.get); useEffect(() => { void mediaKeys(true).then(setKeys); }, []);
  const read = async (picked: File[]) => {
    if (!picked.length) return; setBusy('Reading…'); setPlan(null);
    try { const parsed = []; for (const f of [...picked].sort((a, b) => fileOrder(a.name) - fileOrder(b.name))) parsed.push(await readFile(f)); setFiles(parsed); setPlan(planImport(latest(), parsed, sitesWin)); }
    catch (e) { say((e as Error).message, { label: 'OK', run: () => undefined }); } finally { setBusy(''); }
  };
  const commit = async () => {
    if (!plan) return; setBusy('Saving…');
    try { await change({ save: { md_items: plan.save, md_log: plan.log, md_lists: plan.lists, md_list_items: plan.list_items } }, `Imported ${count(plan.save.length, 'title')}`); setPlan(null); } catch { /* the message says why */ } finally { setBusy(''); }
  };
  const restore = async (f: File) => {
    try {
      const j = JSON.parse(await f.text()); const src = (j.media ?? j.tables) as Partial<MediaData> | undefined;
      if (j.app !== 'archive' || !src || !Array.isArray(src.md_items)) throw new Error('That backup has no movies, TV or games in it');
      const d = Object.fromEntries(MEDIA_TABLES.map((t) => [t, ((src[t] ?? []) as unknown as Record<string, unknown>[]).map(({ owner: _o, ...r }) => { void _o; return r; })])) as unknown as MediaData;
      if (!window.confirm(`Go back to the movies, TV and games saved on ${j.exported?.slice(0, 10)} (${count(d.md_items.length, 'title')})? You can undo this. Music and books aren't touched.`)) return;
      setBusy('Restoring…'); await replaceAll(d);
    } catch (e) { say((e as Error).message); } finally { setBusy(''); }
  };
  const todo = useMemo(() => { const can = (i: MediaItem) => (i.kind === 'game' ? true : !!keys?.tmdb); return { fill: data.md_items.filter((i) => needsDetails(i) && can(i)), waiting: data.md_items.filter((i) => needsDetails(i) && !can(i)).length, unsure: data.md_items.filter((i) => i.ext.unsure) }; }, [data.md_items, keys]);
  const start = (xs: MediaItem[]) => void fillQueue.start([...xs].sort((a, b) => Number(b.kind === kind) - Number(a.kind === kind)).map((i) => i.id), { find: (id) => latest().md_items.find((x) => x.id === id), save: saveFound });
  return (
    <div style={{ maxWidth: 860 }}>
      <h1 className="h-page" style={{ marginBottom: 20 }}>Import &amp; settings</h1>
      {needsSetup && <p className="muted">Importing starts working once the database update above has been run.</p>}
      <h2 className="h-sec">Import</h2>
      <p className="muted" style={{ marginTop: 0 }}>Your Movies, TV Series and Games trackers, your Letterboxd export (the zip as it is), or a history file. Pick several at once. You'll see what would change before anything is saved. Importing only adds titles and fills in blanks, so your ratings and edits here are never replaced, and it's safe to do again.</p>
      <input type="file" multiple accept=".xlsx,.xls,.zip,.csv,.json" aria-label="Files to import" disabled={!!busy || needsSetup} onChange={(e) => { void read([...(e.target.files ?? [])]); e.target.value = ''; }} /> {busy && <span className="muted small">{busy}</span>}
      {plan && <div className="panel" style={{ marginTop: 14 }}>
        <table className="table"><thead><tr><th>From</th><th>Read</th><th>New</th><th>Filled in</th><th>Already the same</th></tr></thead><tbody>{plan.counts.map((c) => <tr key={c.source + c.kind}><td>{c.source}{c.source !== KINDS[c.kind].label && c.source !== 'TV Series' ? ` (${KINDS[c.kind].label})` : ''}</td>{[c.read, c.added, c.filled, c.same].map((n, x) => <td key={x} className="num">{n.toLocaleString()}</td>)}</tr>)}</tbody></table>
        {(plan.lists.length > 0 || plan.log.length > 0) && <p className="small muted">{[plan.lists.length && `${count(plan.lists.length, 'list')}: ${plan.lists.map((l) => l.name).join(', ')}`, plan.log.length && count(plan.log.length, 'diary entry', 'diary entries')].filter(Boolean).join('. ')}</p>}
        {files.length > 1 && plan.differ.some((d) => d.field === 'rating') && <p className="small">{count(plan.differ.filter((d) => d.field === 'rating').length, 'rating')} differ between your files. Keep <select aria-label="Which ratings to keep" value={sitesWin ? 'sites' : 'trackers'} onChange={(e) => { const s = e.target.value === 'sites'; setSitesWin(s); setPlan(planImport(latest(), files, s)); }}><option value="trackers">my trackers' ratings</option><option value="sites">Letterboxd and Backloggd's ratings</option></select> The other one is kept as a note on each title.</p>}
        {plan.differ.length > 0 && <details style={{ marginTop: 8 }}><summary>{count(plan.differ.length, 'difference')} between your files</summary><table className="table"><thead><tr><th>Title</th><th>Yours</th><th>The other</th></tr></thead><tbody>{plan.differ.map((d, x) => <tr key={x}><td>{d.title} <span className="muted num">{d.year}</span></td><td>{d.field === 'rating' ? starText(Number(d.mine)) : d.mine}</td><td className="muted">{d.field === 'rating' ? starText(Number(d.theirs)) : d.theirs} on {d.site}</td></tr>)}</tbody></table></details>}
        {plan.paired.length > 0 && <details style={{ marginTop: 8 }}><summary>{count(plan.paired.length, 'title')} paired up although the names differ</summary><table className="table"><thead><tr><th>Yours</th><th>The site's</th><th /></tr></thead><tbody>{plan.paired.map((d, x) => <tr key={x}><td>{d.yours} <span className="muted num">{d.year}</span></td><td>{d.theirs}</td><td className="small muted">{d.renamed ? 'Spelling taken from the site' : 'Keeping your name'}</td></tr>)}</tbody></table></details>}
        {plan.notes.length > 0 && <details style={{ marginTop: 8 }}><summary>{count(plan.notes.length, 'thing')} to know</summary><ul className="small muted">{plan.notes.map((n, x) => <li key={x}>{n}</li>)}</ul></details>}
        <div className="row" style={{ marginTop: 12 }}><button className="btn primary" disabled={!!busy || (!plan.save.length && !plan.log.length && !plan.lists.length)} onClick={() => void commit()}>{plan.save.length || plan.log.length || plan.lists.length ? `Import ${count(plan.save.length, 'title')}` : 'Nothing new to import'}</button><button className="btn" onClick={() => setPlan(null)}>Cancel</button></div>
      </div>}

      <h2 className="h-sec">Posters and details</h2>
      <p className="muted" style={{ marginTop: 0 }}>Fills in posters, release dates, directors, seasons and episodes. Only blanks are filled. Anything it isn't certain about is left for you to pick.</p>
      {keys && !keys.tmdb && <div className="panel" style={{ marginBottom: 10 }}><strong>Movies and TV need a free TMDB key.</strong> Get one at <a href="https://www.themoviedb.org/settings/api" target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>themoviedb.org/settings/api</a>, add it in Vercel as <code>TMDB_TOKEN</code>, then redeploy. {todo.waiting.toLocaleString()} titles are waiting for it.</div>}
      {q.running ? <div className="panel"><div className="row"><strong className="num">{q.done.toLocaleString()} done, {q.left.toLocaleString()} to go</strong><span className="muted small">{q.last}</span><span className="spacer" /><button className="btn sm" onClick={fillQueue.stop}>Stop</button></div><div className="progress" style={{ marginTop: 8 }}><div style={{ width: `${(q.done / Math.max(1, q.done + q.left)) * 100}%` }} /></div><p className="small muted" style={{ marginBottom: 0 }}>Keep this tab open. You can carry on using the app.</p></div>
        : <div className="row"><button className="btn primary" disabled={!todo.fill.length} onClick={() => start(todo.fill)}>{todo.fill.length ? `Fill in ${count(todo.fill.length, 'title')}` : 'Everything is filled in'}</button>{todo.unsure.length > 0 && <button className="btn" onClick={() => start(todo.unsure)}>Try the {todo.unsure.length} uncertain ones again</button>}</div>}
      {!q.running && q.failed > 0 && <p className="small" style={{ color: 'var(--danger)' }}>{count(q.failed, 'lookup')} failed: {q.error}</p>}
      {todo.unsure.length > 0 && <p className="small">{KIND_LIST.filter((x) => todo.unsure.some((i) => i.kind === x)).map((x) => <Link key={x} style={{ textDecoration: 'underline', marginRight: 12 }} to={`${KINDS[x].path}?when=all&missing=unsure`}>{count(todo.unsure.filter((i) => i.kind === x).length, KINDS[x].one, KINDS[x].many)} to match by hand</Link>)}</p>}

      <Duplicates kind={kind} />

      <h2 className="h-sec">Backup</h2>
      <p className="muted" style={{ marginTop: 0 }}>One file with everything in Archive. A copy is also saved to the cloud every night.</p>
      <div className="row"><BackupButton full /><label className="btn">Restore movies, TV and games…<input type="file" accept=".json" hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void restore(f); }} /></label></div>
      <div className="row" style={{ marginTop: 10 }}>{KIND_LIST.map((x) => <button key={x} className="btn" disabled={![...items.values()].some((i) => i.kind === x)} onClick={() => exportTracker(x, data.md_items.filter((i) => i.kind === x))}>{KINDS[x].label} to Excel</button>)}</div>

      <h2 className="h-sec">Credits</h2>
      <p className="muted small" style={{ marginTop: 0 }}>Film and TV details and posters come from <a href="https://www.themoviedb.org" target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>TMDB</a>. This product uses the TMDB API but is not endorsed or certified by TMDB. Game details come from IGDB and Steam.</p>
    </div>
  );
}

function Duplicates({ kind }: { kind: Kind }) {
  const { data, merge, saveItem } = useMedia(); const pairs = useMemo(() => duplicates(data.md_items.filter((i) => i.kind === kind)), [data.md_items, kind]);
  if (!pairs.length) return null;
  const Side = ({ i }: { i: MediaItem }) => <span className="row" style={{ flexWrap: 'nowrap', minWidth: 0 }}><Poster src={i.poster_url} title={i.title} size={30} /><span style={{ minWidth: 0 }}><Link to={itemPath(i)} style={{ fontWeight: 600 }}>{i.title}</Link> <span className="muted num">{i.year}</span><span className="small muted" style={{ display: 'block' }}>{i.status ?? KINDS[i.kind].none}{i.rating ? ` · ${starText(i.rating)}` : ''}</span></span></span>;
  return <><h2 className="h-sec">Possible duplicates <span className="muted num">{pairs.length}</span></h2><table className="table"><tbody>{pairs.slice(0, 60).map(([a, b]) => <tr key={a.id + b.id}><td><Side i={a} /></td><td><Side i={b} /></td><td style={{ textAlign: 'right' }}><span className="row" style={{ justifyContent: 'flex-end' }}><button className="btn sm" onClick={() => void merge(a, b)}>Merge</button><button className="btn sm ghost" onClick={() => void saveItem({ ...a, ext: { ...a.ext, not_same: [...(a.ext.not_same ?? []), b.id] } })}>Not the same</button></span></td></tr>)}</tbody></table></>;
}
