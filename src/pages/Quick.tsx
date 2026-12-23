import { useCallback, useEffect, useRef, useState } from 'react';
import type { Added, Hit } from '../../api/_quick';
import { supabase } from '../lib/db';

/*
 * The small window the Chrome extension opens (/quick?q=highlighted&t=page title&u=page address):
 * what you've just read about, found across music, books, movies, TV and games, with one click to add.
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

  const search = useCallback(async (text: string) => {
    const n = ++run.current; setErr(''); setHits(null); setDone({}); if (!text.trim()) { setHits([]); return; }
    setBusy('search');
    try { const r = await call<{ results: Hit[]; failed: string[] }>(`?${new URLSearchParams({ q: text, u: page })}`); if (n === run.current) { setHits(r.results); setFailed(r.failed); } }
    catch (e) { if (n === run.current) setErr((e as Error).message); }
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
  const undo = async (h: Hit) => {
    const u = done[h.key].undo; if (!u) return; setErr(''); setBusy(h.key);
    try {
      for (const [table, ids] of Object.entries(u.drop ?? {})) { const { error } = await supabase!.from(table).delete().in('id', ids); if (error) throw new Error(error.message); }
      if (u.restore) { const { error } = await supabase!.from(u.restore.table).update(u.restore.patch).eq('id', u.restore.id); if (error) throw new Error(error.message); }
      setDone((d) => { const { [h.key]: _gone, ...rest } = d; void _gone; return rest; });
    } catch (e) { setErr(`Not undone: ${(e as Error).message}`); } finally { setBusy(''); }
  };

  if (!supabase) return <div className="empty">Adding from other sites needs the online version of your Archive.</div>;
  return (
    <main className="quick">
      <div className="brand"><img src="/logo.svg" alt="" /><span className="brand-name">Add to Archive</span></div>
      <form className="row" onSubmit={(e) => { e.preventDefault(); void search(q); }}>
        <input className="input" type="search" style={{ flex: 1 }} autoFocus aria-label="Artist, album, song, book, movie, show or game" placeholder="Artist, album, song, book, movie, show or game" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="btn primary" disabled={busy === 'search'}>Search</button>
      </form>
      <div role="status">
        {err && <p className="small" style={{ color: 'var(--danger)' }}>{err}</p>}
        {busy === 'search' && <p className="muted">Searching…</p>}
        {hits && !hits.length && !err && q && <p className="muted">Nothing found. Try just the name, or the name and who made it.</p>}
      </div>
      {hits?.map((h) => { const d = done[h.key]; return (
        <div key={h.key} className="quick-hit">
          {h.image ? <img src={h.image} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} /> : <span className="quick-blank">{h.title.slice(0, 1)}</span>}
          <span style={{ minWidth: 0 }}><strong>{h.title}</strong>{h.year && <span className="muted num"> {h.year}</span>}<span className="small muted" style={{ display: 'block' }}>{h.type}{h.by && ` · ${h.by}`}</span>
            {d && <span className="small" style={{ display: 'block', color: 'var(--accent)' }}>{d.message}. {d.path && <a href={d.path} target="_blank" rel="noreferrer" style={{ textDecoration: 'underline' }}>Open</a>}</span>}</span>
          {d ? (d.undo ? <button className="btn sm" disabled={!!busy} onClick={() => void undo(h)}>Undo</button> : <span className="small muted">✓</span>)
            : <button className={`btn sm${h.have ? '' : ' primary'}`} disabled={!!busy} title={h.have ? `Already there: ${h.have}` : undefined} onClick={() => void add(h)}>{busy === h.key ? 'Adding…' : h.have ? `✓ ${h.have}` : 'Add'}</button>}
        </div>); })}
      {failed.length > 0 && <p className="small muted">Couldn’t search {failed.join(', ')} just now.</p>}
    </main>
  );
}
