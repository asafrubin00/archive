import { useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useStore } from '../../lib/store';
import { details, mediaKeys, newFrom, search, withDetails, type Found } from '../sources';
import { useMedia } from '../store';
import { itemPath, KINDS, type Kind } from '../types';
import { Poster } from '../ui';

/** Search online and add straight to the watchlist, or as already seen. */
export default function Find({ kind }: { kind: Kind }) {
  const k = KINDS[kind]; const [sp, setSp] = useSearchParams(); const q = sp.get('q') ?? ''; const [text, setText] = useState(q);
  const [hits, setHits] = useState<Found[] | null>(null); const [err, setErr] = useState(''); const [keys, setKeys] = useState<{ tmdb: boolean; igdb: boolean } | null>(null); const run = useRef(0);
  const { data, change, saveFound } = useMedia(); const { say } = useStore();
  useEffect(() => { void mediaKeys().then(setKeys); }, []);
  useEffect(() => { setText(q); }, [q]);
  useEffect(() => {
    const n = ++run.current; setErr(''); setHits(null); if (!q.trim()) return;
    search(kind, q.trim()).then((h) => { if (run.current === n) setHits(h); }).catch((e) => { if (run.current === n) setErr((e as Error).message); });
  }, [q, kind]);
  const add = async (h: Found, status: string) => {
    const { item, have } = newFrom(h, status, data.md_items); if (have) { say(`You already have ${have.title}`); return; }
    try { await change({ save: { md_items: [item] } }, `Added ${item.title} as ${status}`); } catch { return; }
    details(kind, item.ext).then((d) => { if (d) return saveFound(item.id, (cur) => withDetails(cur, d)); }).catch(() => undefined); // details can be filled in later
  };
  const seen = kind === 'game' ? 'Played' : k.done;
  return (
    <div style={{ maxWidth: 820 }}>
      <h1 className="h-page" style={{ marginBottom: 14 }}>Find &amp; add {k.many}</h1>
      <form className="row" style={{ marginBottom: 16 }} onSubmit={(e) => { e.preventDefault(); setSp(text.trim() ? { q: text.trim() } : {}); }}><input className="input" type="search" autoFocus style={{ flex: 1 }} placeholder={`Search for a ${k.one}`} aria-label={`Search for a ${k.one}`} value={text} onChange={(e) => setText(e.target.value)} /><button className="btn primary">Search</button></form>
      {kind !== 'game' && keys && !keys.tmdb && <div className="panel">Searching online needs the free TMDB key. See <Link to={`${k.path}/settings`} style={{ textDecoration: 'underline' }}>Import &amp; settings</Link>. You can still add {k.many} by hand.</div>}
      {err && !(kind !== 'game' && keys && !keys.tmdb) && <div className="empty">{err}</div>}
      {q && !hits && !err && <p className="muted">Searching…</p>}{hits && !hits.length && <div className="empty">Nothing found for “{q}”.</div>}
      {hits?.map((h) => { const have = newFrom(h, k.want, data.md_items).have; return (
        <div key={h.key} className="cand media-cand" style={{ cursor: 'default' }}><Poster src={h.poster_url} title={h.title} size={46} /><span><strong>{h.title}</strong> <span className="muted num">{h.year}</span><span className="small muted two-lines">{h.sub}</span></span>
          {have ? <Link className="btn sm" to={itemPath(have)}>In your archive</Link> : <span className="row" style={{ gap: 4 }}><button className="btn sm" onClick={() => void add(h, k.want)}>+ {k.want}</button><button className="btn sm" onClick={() => void add(h, seen)}>+ {seen}</button></span>}</div>); })}
    </div>
  );
}
