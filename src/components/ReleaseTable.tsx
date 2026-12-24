import { useState } from 'react';
import { Link } from 'react-router-dom';
import { criticScore } from '../lib/critics';
import { useEdits } from '../lib/edits';
import { useStore } from '../lib/store';
import type { CriticScore, Release } from '../lib/types';
import { fmtScore } from './Critics';
import EditCell from './EditCell';
import { ImagePicker } from './ListBits';
import { PickAllCell, PickRow, type Item } from './Select';
import { Cover, Credits, fmtDate, QuickRate } from './ui';

const ScoreCell = ({ s, bnm }: { s?: CriticScore; bnm?: boolean }) => (s?.score == null ? <span className="muted">—</span>
  : <>{s.url ? <a href={s.url} target="_blank" rel="noreferrer">{fmtScore(s.score)}</a> : fmtScore(s.score)}{bnm && <span className="bnm" style={{ marginLeft: 5 }}>BNM</span>}</>);

/** Covers or a table, wherever releases are shown. */
export const ViewSwitch = ({ value, onChange }: { value: string; onChange: (v: 'grid' | 'table') => void }) => (
  <div className="seg" role="group" aria-label="View">{([['grid', 'Covers'], ['table', 'Table']] as const).map(([v, t]) => <button type="button" key={v} className={value === v ? 'on' : ''} aria-pressed={value === v} onClick={() => onChange(v)}>{t}</button>)}</div>);

/** Releases as a table you can edit in place. On a phone each row folds to fit the screen (`.table.fit` in styles.css). */
export function ReleaseTable({ rows, order, sort, rev = false, onSort, artist = true, critics = false }: {
  rows: Release[]; order: Item[]; /** the column it's sorted by */ sort?: string; rev?: boolean; onSort?: (col: string) => void; artist?: boolean; critics?: boolean;
}) {
  const { ix, say } = useStore(); const E = useEdits(); const [coverFor, setCoverFor] = useState<Release | null>(null);
  const head = (k: string, label: string, up: boolean, width?: number | string, right?: boolean) => <th style={{ width, cursor: onSort ? 'pointer' : 'default', textAlign: right ? 'right' : undefined }} onClick={() => onSort?.(k)}>{label}{sort === k ? (up !== rev ? ' ↑' : ' ↓') : ''}</th>;
  return (<>
    <div className="table-wrap"><table className="table fit">
      <thead><tr><PickAllCell order={order} /><th className="thumb" />{/* the same widths everywhere, so an artist's sections line up */}{head('title', 'Title', true)}{artist && head('artist', 'Artist', true, '24%')}{head('type', 'Type', true, 150)}{head('date-desc', 'Date', false, 120)}{head('rating', 'Rating', false, 160)}{critics && <>{head('p4k', 'P4K', false, undefined, true)}{head('drop', 'Fantano', false, undefined, true)}</>}</tr></thead>
      <tbody>{rows.map((r, i) => (
        <PickRow key={r.id} item={order[i]} order={order}><td className="thumb"><EditCell kind="action" label="Cover" onEdit={() => setCoverFor(r)}><Link to={`/release/${r.id}`}><Cover src={r.artwork_url} title={r.title} size={36} /></Link></EditCell></td>
          <td className="main"><EditCell kind="text" label="Title" value={r.title} onSave={(v) => E.renameRelease(r, v)}><Link to={`/release/${r.id}`} style={{ fontWeight: 600 }}>{r.title}</Link></EditCell></td>
          {artist && <td className="line"><EditCell kind="text" label="Artist" value={r.artist_credit ?? ''} onSave={(v) => E.setReleaseArtist(r, v)}><span><Credits release={r} /></span></EditCell></td>}
          <td className="muted"><EditCell kind="type" label="Type" value={r.type} onSave={(v) => E.setReleaseType(r, v)}>{r.type}</EditCell></td>
          <td className="num muted" style={{ whiteSpace: 'nowrap' }}><EditCell kind="text" label="Release date" placeholder="27 Nov 2017, 2017-11-27 or 2017" value={r.date ?? (r.year ? String(r.year) : '')} onSave={(v) => E.setReleaseWhen(r, v)}>{r.date ? fmtDate(r.date) : r.year ?? '\u00a0'}</EditCell></td>
          <td className="end"><QuickRate type="release" id={r.id} /></td>
          {critics && <><td className={`num score${sort === 'p4k' ? '' : ' hide-s'}`} data-label="Pitchfork"><ScoreCell s={criticScore(ix.scoresByRelease.get(r.id), 'p4k')} bnm={!!(r.ext as Record<string, unknown>).p4k_bnm} /></td>
            <td className={`num score${sort === 'drop' ? '' : ' hide-s'}`} data-label="Fantano"><ScoreCell s={criticScore(ix.scoresByRelease.get(r.id), 'drop')} /></td></>}</PickRow>))}</tbody>
    </table></div>
    {coverFor && <ImagePicker title={`Cover for ${coverFor.title}`} onClose={() => setCoverFor(null)} resetLabel={coverFor.artwork_url ? 'Remove cover' : undefined}
      onSet={async (u) => { await E.setReleaseCover(coverFor, u); say(u ? 'Cover updated' : 'Cover removed'); }} />}
  </>);
}
