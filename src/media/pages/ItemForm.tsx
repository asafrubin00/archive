import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Modal } from '../../components/ui';
import { parseWhen } from '../../lib/edits';
import { Matcher, parseAt } from '../logic';
import { useMedia } from '../store';
import { blankItem, itemPath, KINDS, type Kind, type MediaItem } from '../types';

const LINKS: Record<Kind, [string, string][]> = {
  movie: [['imdb', 'IMDb'], ['letterboxd', 'Letterboxd'], ['tmdb', 'TMDB']], tv: [['imdb', 'IMDb'], ['serializd', 'Serializd'], ['tmdb', 'TMDB']], game: [['backloggd', 'Backloggd'], ['igdb', 'IGDB'], ['steam', 'Steam']],
};
export const LINK_NAMES = Object.fromEntries(Object.values(LINKS).flat()) as Record<string, string>;

/** Add something by hand, or edit every detail of something you have. */
export function ItemForm({ kind, item, onClose }: { kind: Kind; item?: MediaItem; onClose: () => void }) {
  const k = KINDS[kind]; const { data, change } = useMedia(); const nav = useNavigate(); const [err, setErr] = useState('');
  const [v, setV] = useState(() => { const i = item ?? blankItem(kind, crypto.randomUUID(), { status: k.want }); return { ...i, when: i.date ?? (i.year ? String(i.year) : ''), genre: i.genres.join(', '), at: i.ext.at ?? '' }; });
  const f = (key: 'title' | 'when' | 'creator' | 'studio' | 'franchise' | 'genre' | 'at', label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className={key === 'title' ? 'full' : undefined}><span className="label">{label}</span><input className="input" style={{ width: '100%' }} value={v[key] ?? ''} onChange={(e) => setV({ ...v, [key]: e.target.value })} {...props} /></label>);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); const title = v.title.trim(); if (!title) return setErr('It needs a title.');
    const w = parseWhen(v.when); if (!w) return setErr(`Couldn't read “${v.when}” as a date. Try 27 Nov 2017 or 2017.`);
    if (v.at && !parseAt(v.at)) return setErr('Write progress like S02E06.');
    if (!item) { const have = new Matcher(data.md_items).find(kind, title, w.year); if (have) return setErr(`You already have ${have.title}${have.year ? ` (${have.year})` : ''}.`); }
    const { when: _w, genre, at, ...rest } = v; void _w; const s = (x: string | null) => x?.trim() || null;
    const links = Object.fromEntries(Object.entries(v.links).filter(([, u]) => /^https?:\/\//.test(u)));
    const next: MediaItem = { ...rest, title, ...w, creator: s(v.creator), studio: s(v.studio), franchise: s(v.franchise), genres: genre.split(',').map((x) => x.trim()).filter(Boolean), links, ext: { ...rest.ext, at: at ? at.trim().toUpperCase() : rest.ext.at ? null : rest.ext.at }, updated_at: new Date().toISOString() };
    try { await change({ save: { md_items: [next] } }, item ? `Changed ${title}` : `Added ${title}`); onClose(); if (!item) nav(itemPath(next)); } catch { /* the message says why */ }
  };
  return (
    <Modal title={item ? `Edit ${item.title}` : `Add a ${k.one}`} onClose={onClose}>
      <form onSubmit={save}><div className="form-grid">
        {f('title', 'Title', { autoFocus: !item, required: true })}
        {f('when', kind === 'tv' ? 'First aired' : 'Release date', { placeholder: '27 Nov 2017 or 2017' })}
        <label><span className="label">Status</span><select className="select" style={{ width: '100%' }} value={v.status ?? ''} onChange={(e) => setV({ ...v, status: e.target.value || null })}><option value="">{k.none}</option>{k.statuses.map((s) => <option key={s}>{s}</option>)}</select></label>
        {k.creator && f('creator', k.creator)}{f('studio', k.studio)}{f('franchise', k.franchise)}{f('genre', 'Genres', { placeholder: 'Drama, Comedy' })}
        {kind === 'tv' && !Object.keys(v.progress).length && f('at', 'Up to', { placeholder: 'S02E06' })}
        {LINKS[kind].map(([key, label]) => <label key={key}><span className="label">{label} link</span><input className="input" type="url" style={{ width: '100%' }} placeholder="https://…" value={v.links[key] ?? ''} onChange={(e) => setV({ ...v, links: { ...v.links, [key]: e.target.value.trim() } })} /></label>)}
      </div>
      {err && <p className="small" role="alert" style={{ color: 'var(--danger)' }}>{err}</p>}
      <div className="row" style={{ marginTop: 18 }}><span className="spacer" /><button type="button" className="btn" onClick={onClose}>Cancel</button><button className="btn primary">{item ? 'Save' : 'Add'}</button></div></form>
    </Modal>
  );
}
