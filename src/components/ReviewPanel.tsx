import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { isPlace, linkToken, parseRich } from '../lib/richText';
import { norm, useStore } from '../lib/store';
import type { EntityType } from '../lib/types';
import { useMedia } from '../media/store';
import { itemPath, KINDS } from '../media/types';
import { Cover, Modal, QuickRate } from './ui';

/** Your rating and review. Pop out opens the review in a big window to write in. */
export default function ReviewPanel({ type, id, title, extra }: { type: EntityType; id: string; title: string; extra?: ReactNode }) {
  const { annotation, annotate } = useStore();
  const [big, setBig] = useState(false);
  const a = annotation(type, id);
  const save = (review: string) => annotate(type, id, { review });
  return (
    <div className="panel stack">
      <div className="row"><span className="label" style={{ margin: 0 }}>Your rating</span><span className="spacer" /><QuickRate type={type} id={id} /></div>
      {extra}
      {/* One editor at a time: while the big window is open, this one steps aside */}
      {!big && <ReviewEditor key={id} id={`${type}:${id}`} value={a?.review ?? ''} onSave={save} action={<button type="button" className="btn sm" onClick={() => setBig(true)}>Pop out</button>} />}
      {a?.notes && <div><span className="label">Older notes</span><div style={{ whiteSpace: 'pre-wrap' }}>{a.notes}</div></div>}
      {a?.updated_at && <div className="small muted">Last changed {new Date(a.updated_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</div>}
      {big && <Modal title={title} big onClose={() => setBig(false)}>
        <div className="row" style={{ marginBottom: 14 }}><span className="label" style={{ margin: 0 }}>Your rating</span><QuickRate type={type} id={id} /></div>
        <ReviewEditor id={`${type}:${id}`} value={a?.review ?? ''} onSave={save} big />
      </Modal>}
    </div>
  );
}

function linkNode(text: string, href: string) {
  const el = document.createElement('a');
  el.textContent = text; el.setAttribute('href', href); el.contentEditable = 'false'; el.className = 'rv-link';
  if (!isPlace(href)) { el.target = '_blank'; el.rel = 'noreferrer'; }
  return el;
}
function fill(root: HTMLElement, value: string) {
  root.replaceChildren(...parseRich(value).map((s) => (s.href ? linkNode(s.text, s.href) : document.createTextNode(s.text))));
}
/** What's in the box, back to the text that's saved. */
function read(root: HTMLElement): string {
  let out = '';
  const walk = (n: Node) => {
    if (n.nodeType === Node.TEXT_NODE) { out += (n.textContent ?? '').replace(/\u00a0/g, ' '); return; }
    if (!(n instanceof HTMLElement)) return;
    if (n.tagName === 'BR') { out += '\n'; return; }
    if (n.tagName === 'A') { const h = n.getAttribute('href') ?? ''; const t = n.textContent ?? ''; out += !h || !t ? t : t === h ? h : linkToken(t, h); return; }
    if (/^(DIV|P)$/.test(n.tagName) && out && !out.endsWith('\n')) out += '\n';
    n.childNodes.forEach(walk);
  };
  root.childNodes.forEach(walk);
  return out.replace(/\s+$/, '');
}

interface Hit { to: string; title: string; sub: string; img?: string | null; round?: boolean }
/** Pages to link to with @: artists, releases, songs, lists and labels, plus your movies, shows and games. */
function useMentions(q: string | null): Hit[] {
  const { data, ix, searchTracks } = useStore();
  const { data: media, open } = useMedia();
  const on = q !== null;
  useEffect(() => { if (on) open(); }, [on, open]);
  useEffect(() => {
    if (!q || q.trim().length < 3) return;
    const t = window.setTimeout(() => void searchTracks(q.trim(), 8).catch(() => undefined), 250);
    return () => window.clearTimeout(t);
  }, [q, searchTracks]);
  return useMemo(() => {
    const n = norm(q ?? ''); if (!n) return [];
    const best = <T,>(rows: T[], name: (t: T) => string, max: number, also: (t: T) => string = name) => rows.filter((r) => norm(also(r)).includes(n))
      .map((r) => { const t = norm(name(r)); return { r, s: t === n ? 0 : t.startsWith(n) ? 1 : 2, l: t.length }; }).sort((a, b) => a.s - b.s || a.l - b.l).slice(0, max);
    return [
      ...best(data.artists, (a) => a.name, 4, (a) => [a.name, ...a.aliases].join(' ')).map(({ r: a, s }) => ({ s, to: `/artist/${a.id}`, title: a.name, sub: a.is_producer ? 'Artist · producer' : 'Artist', img: a.image_url, round: true })),
      ...best(data.releases, (r) => r.title, 5, (r) => `${r.artist_credit ?? ''} ${r.title}`).map(({ r, s }) => ({ s, to: `/release/${r.id}`, title: r.title, sub: [r.artist_credit, r.type, r.year].filter(Boolean).join(' · '), img: r.artwork_url })),
      ...best(data.tracks, (t) => t.title, 3).map(({ r: t, s }) => { const r = ix.releases.get(t.release_id ?? ''); return { s, to: `/track/${t.id}`, title: t.title, sub: ['Song', t.artist_credit ?? r?.artist_credit, r?.title].filter(Boolean).join(' · '), img: r?.artwork_url }; }),
      ...best(media.md_items, (m) => m.title, 4).map(({ r: m, s }) => ({ s, to: itemPath(m), title: m.title, sub: KINDS[m.kind].label, img: m.poster_url })),
      ...best(data.lists.filter((l) => l.kind !== 'folder'), (l) => l.name, 2).map(({ r: l, s }) => ({ s, to: `/list/${l.id}`, title: l.name, sub: 'List', img: l.cover_url })),
      ...best(data.labels, (l) => l.name, 2).map(({ r: l, s }) => ({ s, to: `/label/${l.id}`, title: l.name, sub: 'Label', img: l.image_url })),
    ].sort((a, b) => a.s - b.s).slice(0, 10);
  }, [q, data, ix, media]);
}

/** Reviews that couldn't be saved (no connection, say), kept so the words are never lost while the app is open. */
const unsaved = new Map<string, string>();

function ReviewEditor({ id, value, onSave, action, big }: { id: string; value: string; onSave: (v: string) => Promise<unknown>; action?: ReactNode; big?: boolean }) {
  const box = useRef<HTMLDivElement | null>(null);
  const nav = useNavigate(); const { say } = useStore();
  const [state, setState] = useState<'' | 'saved' | 'failed'>(''); const [empty, setEmpty] = useState(!value);
  const [at, setAt] = useState<{ q: string; x: number; y: number; up: boolean } | null>(null);
  const [sel, setSel] = useState(0);
  const [link, setLink] = useState<string | null>(null);
  const spot = useRef<Range | null>(null);
  const timer = useRef<number>(); const last = useRef(value); const saveRef = useRef(onSave); saveRef.current = onSave;
  const hits = useMentions(at?.q ?? null);

  // The box is only rewritten when the review changed somewhere else, never under your cursor
  useEffect(() => {
    const el = box.current!; const draft = unsaved.get(id); const want = draft ?? value;
    if (!el.hasChildNodes() || (value !== last.current && read(el) !== want)) { fill(el, want); setEmpty(!want); }
    last.current = value; if (draft !== undefined && draft !== value) setState('failed');
  }, [value, id]);

  const commit = useCallback(() => {
    window.clearTimeout(timer.current);
    const el = box.current; if (!el) return;
    const v = read(el); if (v === last.current) return;
    last.current = v; unsaved.set(id, v);
    saveRef.current(v).then(() => { if (unsaved.get(id) === v) unsaved.delete(id); setState('saved'); window.setTimeout(() => setState((x) => (x === 'saved' ? '' : x)), 1500); }, () => setState('failed'));
  }, [id]);
  // Leaving the page (or closing the window) mid-sentence still saves
  useLayoutEffect(() => { const el = box.current!; return () => { box.current = el as HTMLDivElement; commit(); }; }, [commit]);

  const look = () => {
    const s = window.getSelection(); const n = s?.anchorNode;
    if (!s?.isCollapsed || !n || n.nodeType !== Node.TEXT_NODE || !box.current?.contains(n)) { setAt(null); return; }
    const m = (n.textContent ?? '').slice(0, s.anchorOffset).match(/(?:^|[\s(“"'])@([^@\n]{1,40})$/);
    if (!m) { setAt(null); return; }
    const r = document.createRange(); r.setStart(n, s.anchorOffset - m[1].length - 1); r.setEnd(n, s.anchorOffset);
    spot.current = r; const b = r.getBoundingClientRect(); const up = b.bottom > window.innerHeight - 320 && b.top > 320;
    if (m[1] !== at?.q) setSel(0);
    setAt({ q: m[1], x: Math.max(8, Math.min(b.left, window.innerWidth - 330)), y: up ? window.innerHeight - b.top + 4 : b.bottom + 4, up });
  };
  const changed = () => {
    setEmpty(!read(box.current!)); look();
    window.clearTimeout(timer.current); timer.current = window.setTimeout(commit, 1200);
  };
  const insert = (range: Range, text: string, href: string) => {
    range.deleteContents();
    const a = linkNode(text, href); const gap = document.createTextNode(' ');
    range.insertNode(gap); range.insertNode(a);
    box.current!.focus();
    const s = window.getSelection()!; s.collapse(gap, 1);
    setAt(null); changed();
  };
  const pick = (h?: Hit) => { if (h && spot.current) insert(spot.current, h.title, h.to); };
  const here = () => { const s = window.getSelection(); return s?.rangeCount && box.current?.contains(s.anchorNode) ? s.getRangeAt(0).cloneRange() : null; };
  const place = (url: string) => {
    const u = /^https?:\/\//i.test(url) ? url : `https://${url}`;
    try { new URL(u); } catch { say('That doesn’t look like a web address'); return; }
    let r = spot.current; if (!r || !box.current!.contains(r.startContainer)) { r = document.createRange(); r.selectNodeContents(box.current!); r.collapse(false); }
    insert(r, r.toString().trim() || u, u); setLink(null);
  };

  return (
    <div className={`rv${big ? ' big' : ''}`}>
      <div className="row" style={{ marginBottom: 6 }}>
        <span className="label" style={{ margin: 0 }}>Review {state === 'saved' && <span style={{ color: 'var(--accent)' }}>· saved</span>}</span>{state === 'failed' && <span className="small" style={{ color: 'var(--danger)' }}>Not saved yet <button type="button" className="btn sm" onClick={commit}>Try again</button></span>}<span className="spacer" />
        <button type="button" className="btn sm ghost" title="Turn the selected words into a link" onMouseDown={(e) => e.preventDefault()} onClick={() => { spot.current = here(); setLink(link === null ? '' : null); }}>Link</button>{action}
      </div>
      {link !== null && <form className="row" style={{ marginBottom: 6, flexWrap: 'nowrap' }} onSubmit={(e) => { e.preventDefault(); if (link.trim()) place(link.trim()); }}>
        <input className="input" style={{ flex: 1 }} autoFocus placeholder="Paste a web address" aria-label="Web address" value={link} onChange={(e) => setLink(e.target.value)} /><button className="btn">Add link</button></form>}
      <div ref={box} className="textarea rv-box" contentEditable suppressContentEditableWarning role="textbox" aria-multiline aria-label="Review" data-empty={empty || undefined}
        data-placeholder="What you think of it. Type @ to link to an artist, album, film…" onInput={changed} onKeyUp={(e) => { if (/^(Arrow(Left|Right)|Home|End)$/.test(e.key)) look(); }} onMouseUp={look}
        onBlur={() => { setAt(null); commit(); }}
        onPaste={(e) => {
          e.preventDefault(); const t = e.clipboardData.getData('text/plain'); const r = here();
          if (r && /^https?:\/\/\S+$/.test(t.trim())) { insert(r, r.toString().trim() || t.trim(), t.trim()); return; }
          document.execCommand('insertText', false, t);
        }}
        onDrop={(e) => e.preventDefault()}
        onClick={(e) => { const a = (e.target as HTMLElement).closest('a'); const h = a?.getAttribute('href'); if (!h) return; if (isPlace(h) && !e.metaKey && !e.ctrlKey) { e.preventDefault(); commit(); nav(h); } }}
        onKeyDown={(e) => {
          if (at && hits.length) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setSel((sel + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length); return; }
            if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(hits[sel]); return; }
            if (e.key === 'Escape') { e.stopPropagation(); setAt(null); return; }
          }
          if (e.key === 'Enter') { e.preventDefault(); document.execCommand('insertLineBreak'); }
          if ((e.metaKey || e.ctrlKey) && /^[biu]$/i.test(e.key)) e.preventDefault(); // plain text only
        }} />
      {at && hits.length > 0 && createPortal(
        <div className="dropdown rv-pop" role="listbox" style={{ left: at.x, right: 'auto', ...(at.up ? { top: 'auto', bottom: at.y } : { top: at.y }) }}>
          {hits.map((h, i) => <button type="button" key={h.to} role="option" aria-selected={i === sel} className={`dd-item btn ghost${i === sel ? ' sel' : ''}`} onMouseDown={(e) => { e.preventDefault(); pick(h); }}>
            <Cover src={h.img} title={h.title} size={30} round={h.round} /><span style={{ minWidth: 0 }}><div className="rv-name">{h.title}</div><div className="small muted rv-name">{h.sub}</div></span></button>)}
        </div>, document.body)}
    </div>
  );
}
