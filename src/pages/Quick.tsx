import { useCallback, useEffect, useRef, useState } from 'react';
import type { Added, Hit } from '../../api/_quick';
import { supabase } from '../lib/db';
import { alike, guess, isMusic, MAKER, TYPES, type Manual, type ManualType } from '../lib/quickText';

/*
 * The small window the Chrome extension opens (/quick?q=highlighted&t=page title&u=page address):
 * what you've just read about, found across music, books, movies, TV and games, with one click to add,
 * or a short form to add it yourself when no site knows it.
 */
async function call<T>(query: string, body?: unknown): Promise<T> {
  const { data } = await supabase!.auth.getSession();
  const r = await fetch(`/api/quick${query}`, { method: body ? 'POST' : 'GET', headers: { Authorization: `Bearer ${data.session?.access_token ?? ''}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => null) as (T & { error?: string }) | null;
  if (!r.ok || !j) throw new Error(j?.error ?? 'Couldn’t reach your Archive');
  return j;
}
/** Page titles usually end with the site's name, and review sites start or end with "review". */
const fromTitle = (t: string) => t.replace(/\s+[|·•–—-]\s+[^|·•–—-]{2,40}$/, '').replace(/\b(album |movie |film |book |game )?review\b:?/gi, ' ').replace(/\s+/g, ' ').trim();

type Done = Added & { undone?: boolean };
export default function Quick() {
  const [sp] = useState(() => new URLSearchParams(window.location.search)); const page = sp.get('u') ?? '';
  const [q, setQ] = useState(() => (sp.get('q')?.trim() || fromTitle(sp.get('t') ?? '')).slice(0, 140));
  const [hits, setHits] = useState<Hit[] | null>(null); const [failed, setFailed] = useState<string[]>([]);
  const [done, setDone] = useState<Record<string, Done>>({}); const [busy, setBusy] = useState(''); const [err, setErr] = useState(''); const run = useRef(0);
  const [form, setForm] = useState<Manual | null>(null); const [open, setOpen] = useState(false); const [mine, setMine] = useState<{ id: string; what: Manual }[]>([]);

  const search = useCallback(async (text: string) => {
    const n = ++run.current; setErr(''); setHits(null); setForm(text.trim() ? guess(text, page) : null); setOpen(false); if (!text.trim()) { setHits([]); return; }
    setBusy('search');
    try { const r = await call<{ results: Hit[]; failed: string[] }>(`?${new URLSearchParams({ q: text, u: page })}`); if (n === run.current) { setHits(r.results); setFailed(r.failed); const want = guess(text, page).title; setOpen(!r.results.some((h) => alike(h.title, want) || alike(h.by ?? '', want))); } }
    catch (e) { if (n === run.current) { setErr((e as Error).message); setOpen(true); } }
    finally { if (n === run.current) setBusy(''); }
  }, [page]);
  const first = useRef(q); const started = useRef(false);
  useEffect(() => {
    document.title = 'Add to Archive';
    if (!started.current && supabase && first.current) { started.current = true; void search(first.current); }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') window.close(); };
    window.addEventListener('keydown', esc); return () => window.removeEventListener('keydown', esc);
  }, [search]);

  const add = async (h: Hit) => {
    setErr(''); setBusy(h.key);
    try { const r = await call<Added>('', { key: h.key }); setDone((d) => ({ ...d, [h.key]: r })); } catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  };
  const addMine = async () => {
    if (!form) return; setErr(''); setBusy('mine');
    try { const r = await call<Added>('', form); const id = `mine:${crypto.randomUUID()}`; setMine((m) => [...m, { id, what: form }]); setDone((d) => ({ ...d, [id]: r })); setOpen(false); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(''); }
  };
  const undo = async (key: string) => {
    const u = done[key].undo; if (!u) return; setErr(''); setBusy(key);
    try {
      for (const [table, ids] of Object.entries(u.drop ?? {})) { const { error } = await supabase!.from(table).delete().in('id', ids); if (error) throw new Error(error.message); }
      for (const r of [u.restore ?? []].flat()) { const { error } = await supabase!.from(r.table).update(r.patch).eq('id', r.id); if (error) throw new Error(error.message); }
      setDone((d) => { const { [key]: _gone, ...rest } = d; void _gone; return rest; });
      if (mine.some((m) => m.id === key)) { setMine((m) => m.filter((x) => x.id !== key)); setOpen(true); }
    } catch (e) { setErr(`Not undone: ${(e as Error).message}`); } finally { setBusy(''); }
  };

  if (!supabase) return <div className="empty">Adding from other sites needs the online version of your Archive.</div>;
  return (
    <main className="quick">
      <div className="brand"><img src="/icons/archives.png" alt="" /><span className="brand-name">Add to Archive</span></div>
      <form className="row" onSubmit={(e) => { e.preventDefault(); void search(q); }}>
        <input className="input" type="search" style={{ flex: 1 }} autoFocus aria-label="Artist, album, song, book, movie, show or game" placeholder="Artist, album, song, book, movie, show or game" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn primary" disabled={busy === 'search'}>Search</button>
      </form>
      <div role="status">
        {err && <p className="small" style={{ color: 'var(--danger)' }}>{err}</p>}
        {busy === 'search' && <p className="muted">Searching…</p>}
        {hits && !hits.length && !err && q && <p className="muted">Nothing found. Search with fewer words, or add it yourself below.</p>}
      </div>
      {hits?.map((h) => { const d = done[h.key]; return (
        <div key={h.key} className="quick-hit">
          {h.image ? <img src={h.image} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} /> : <span className="quick-blank">{h.title.slice(0, 1)}</span>}
          <span style={{ minWidth: 0 }}><strong>{h.title}</strong>{h.year && <span className="muted num"> {h.year}</span>}<span className="small muted" style={{ display: 'block' }}>{h.type}{h.by && ` · ${h.by}`}</span>
            {d && <Said d={d} />}</span>
          {d ? (d.undo ? <button className="btn sm" disabled={!!busy} onClick={() => void undo(h.key)}>Undo</button> : <span className="small muted">✓</span>)
            : <button className={`btn sm${h.have ? '' : ' primary'}`} disabled={!!busy} title={h.have ? `Already there: ${h.have}` : undefined} onClick={() => void add(h)}>{busy === h.key ? 'Adding…' : h.have ? `✓ ${h.have}` : 'Add'}</button>}
        </div>); })}
      {mine.map(({ id, what }) => { const d = done[id]; return d && (
        <div key={id} className="quick-hit"><span className="quick-blank">{what.title.slice(0, 1)}</span>
          <span style={{ minWidth: 0 }}><strong>{what.title}</strong><span className="small muted" style={{ display: 'block' }}>{what.type}{what.by && MAKER[what.type] && ` · ${what.by}`}</span><Said d={d} /></span>
          {d.undo ? <button className="btn sm" disabled={!!busy} onClick={() => void undo(id)}>Undo</button> : <span className="small muted">✓</span>}</div>); })}
      {failed.length > 0 && <p className="small muted">Couldn’t search {failed.join(', ')} just now.</p>}
      {busy !== 'search' && (open ? <AddYourself f={form ?? guess('', page)} set={setForm} busy={!!busy} adding={busy === 'mine'} onAdd={() => void addMine()} />
        : <button className="btn quick-own" onClick={() => setOpen(true)}>{mine.length ? '+ Add another yourself' : hits?.length ? 'Not here? Add it yourself' : '+ Add it yourself'}</button>)}
    </main>
  );
}

function Said({ d }: { d: Added }) {
  return <span className="small" style={{ display: 'block', color: 'var(--accent)' }}>{d.message}. {d.path && <a href={d.path} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>Open</a>}</span>;
}

/** Filled in from what you highlighted; everything can be changed first. */
function AddYourself({ f, set, busy, adding, onAdd }: { f: Manual; set: (m: Manual) => void; busy: boolean; adding: boolean; onAdd: () => void }) {
  const up = (k: keyof Manual) => (e: React.ChangeEvent<HTMLInputElement>) => set({ ...f, [k]: e.target.value }); const maker = MAKER[f.type], music = isMusic(f.type);
  return (
    <form className="form-grid quick-form" onSubmit={(e) => { e.preventDefault(); onAdd(); }}>
      <strong className="full">Add it yourself</strong>
      <div className="full quick-types" role="group" aria-label="What is it?">{TYPES.map((t: ManualType) => <button type="button" key={t} className={`btn sm${t === f.type ? ' primary' : ''}`} aria-pressed={t === f.type} onClick={() => set({ ...f, type: t })}>{t}</button>)}</div>
      <label className="full"><span className="label">{f.type === 'Artist' ? 'Name' : 'Title'}</span><input className="input" required maxLength={300} value={f.title} onChange={up('title')} /></label>
      {maker && <label className="full"><span className="label">{maker}{music || f.type === 'Book' ? ' (commas between them)' : ' (optional)'}</span><input className="input" required={music} maxLength={300} value={f.by} onChange={up('by')} /></label>}
      {music && <label><span className="label">Producers (optional)</span><input className="input" maxLength={300} value={f.producer} onChange={up('producer')} /></label>}
      {maker && <label><span className="label">Year (optional)</span><input className="input" inputMode="numeric" pattern="\s*\d{4}\s*" title="Four digits, such as 2024" value={f.year} onChange={up('year')} /></label>}
      <div className="full row"><span className="spacer" /><button className="btn primary" disabled={busy}>{adding ? 'Adding…' : 'Add to Archive'}</button></div>
    </form>
  );
}
