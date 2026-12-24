import { useMemo, useState } from 'react';
import { linkedAlbums, useAppleLink, type AppleRow } from '../lib/apple';
import { appleName, artistMatch, cleanTitle, dice, plainLetters } from '../lib/match';
import { norm, useStore } from '../lib/store';
import type { Release } from '../lib/types';
import { Cover, fmtDate, Modal } from './ui';

const plain = (s: string) => norm(plainLetters(s));

/** "Link to library": says an album you play in Apple Music is one that's already here under another name. */
export function AppleLinker({ row, onClose }: { row: AppleRow; onClose: () => void }) {
  const { data, say, upsert } = useStore(); const link = useAppleLink();
  const [q, setQ] = useState(''); const [busy, setBusy] = useState(false);
  const title = row.title.replace(/\s-\s(single|ep|compilation)$/i, ''); const album = { a: row.artist, t: row.title };

  /** Before you type: that artist's releases, the most alike first. */
  const found = useMemo(() => {
    const want = plain(cleanTitle(title)); const words = plain(q).split(' ').filter(Boolean); const by = plainLetters(row.artist);
    return data.releases.map((r) => ({ r, name: plain(r.title), mine: artistMatch(by, plainLetters(r.artist_credit ?? '')) }))
      .filter((x) => (words.length ? words.every((w) => `${x.name} ${plain(x.r.artist_credit ?? '')}`.includes(w)) : x.mine))
      .map((x) => ({ ...x, like: dice(x.name, want) + Number(x.mine) })).sort((x, y) => y.like - x.like || x.r.title.localeCompare(y.r.title)).slice(0, 12).map((x) => x.r);
  }, [data.releases, q, row.artist, title]);

  async function pick(r: Release) {
    setBusy(true);
    try { const before = await link(album, r); say(`Linked to ${r.title}`, { label: 'Undo', run: () => void upsert('releases', before).catch(() => undefined) }); onClose(); }
    catch { setBusy(false); } // the store has already said what went wrong
  }
  return (
    <Modal title={`Link “${title}” to an album in your library`} onClose={onClose}>
      <p className="muted" style={{ marginTop: 0 }}>Its {row.plays.toLocaleString()} play{row.plays === 1 ? '' : 's'} will count towards the one you pick, now and in every update.</p>
      <input className="input" style={{ width: '100%', marginBottom: 8 }} placeholder="Search your library by title or artist" aria-label="Find the album to link to" autoFocus value={q} onChange={(e) => setQ(e.target.value)} />
      {found.map((r) => <button type="button" key={r.id} className="dd-item btn ghost deluxe-hit" disabled={busy} onClick={() => void pick(r)}><Cover src={r.artwork_url} title={r.title} size={44} />
        <span><strong>{r.title}</strong><div className="small muted">{[r.artist_credit, r.type, r.date ? fmtDate(r.date) : r.year].filter(Boolean).join(' · ')}</div></span></button>)}
      {!found.length && <div className="small muted">{q.trim() ? 'Nothing in your library matches that.' : `Nothing by ${row.artist} in your library. Search above for something else.`}</div>}
    </Modal>
  );
}

/** On a release: the albums linked to it by hand, each with a way to undo it. */
export function LinkedAlbums({ release }: { release: Release }) {
  const { say } = useStore(); const link = useAppleLink();
  const all = linkedAlbums(release); if (!all.length) return null;
  return <div className="edition-note" style={{ marginBottom: 12 }}>{all.map((x) => <div key={appleName(x)}>Counts plays of “{x.t}” by {x.a} in Apple Music <button type="button" className="btn sm ghost" onClick={() => void link(x, null).then(() => say('Unlinked. Play counts catch up at the next daily update'), () => undefined)}>Unlink</button></div>)}</div>;
}
