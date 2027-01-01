import { createPortal } from 'react-dom';
import { useCallback, useEffect, useState } from 'react';
import { useOnline } from '../lib/online';
import { choose, giveUp, SENT, useOutbox, type Sent } from '../lib/outbox';
import type { Clash } from '../lib/joinRows';
import { remote } from '../lib/remote';
import { useStore } from '../lib/store';
import { loadCachedMedia } from '../media/db';
import { useMedia } from '../media/store';
import type { MediaData } from '../media/types';
import { Modal } from './ui';

const TABLE: Record<string, string> = { artists: 'Artist', releases: 'Release', tracks: 'Song', credits: 'Credit', annotations: 'Rating and notes', critic_scores: 'Critic score', lists: 'List', list_items: 'List entry', concerts: 'Concert', labels: 'Label', md_items: 'Title', md_log: 'Diary entry', md_lists: 'List', md_list_items: 'List entry' };
const say = (v: unknown) => (v === null || v === undefined || v === '' ? 'Empty' : v === true ? 'Yes' : v === false ? 'No' : typeof v === 'object' ? JSON.stringify(v) : String(v));
const field = (c: Clash) => { const s = c.path.join(', ').replace(/_/g, ' '); return s[0].toUpperCase() + s.slice(1); };

/** The line at the foot of the sidebar: connection, changes waiting to be sent, and changes made in two places. */
export function Waiting() {
  const online = useOnline(); const { waiting, clashes, refused } = useOutbox(); const store = useStore(); const media = useMedia();
  const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const [kept, setKept] = useState<MediaData | null>(null);
  const toast = store.say; const close = useCallback(() => setOpen(false), []);
  useEffect(() => {
    const f = (e: Event) => {
      const d = (e as CustomEvent<Sent | null>).detail; if (!d) return;
      if (d.clashes) toast(`${d.clashes} changed in two places`, { label: 'Choose', run: () => setOpen(true) });
      else toast(d.kept ? `Changes sent. ${d.kept} not deleted, because of newer edits elsewhere` : 'Offline changes sent');
    };
    window.addEventListener(SENT, f); return () => window.removeEventListener(SENT, f);
  }, [toast]);
  useEffect(() => { if (open) void loadCachedMedia().then(setKept); }, [open]);
  const name = (table: string, id: string) => {
    const row = (t: string, i: string) => ((store.data as unknown as Record<string, { id: string; title?: string; name?: string }[]>)[t] ?? (media.data as unknown as Record<string, { id: string; title?: string; name?: string }[]>)[t])?.find((r) => r.id === i) ?? (kept as unknown as Record<string, { id: string; title?: string; name?: string }[]> | null)?.[t]?.find((r) => r.id === i);
    const a = table === 'annotations' ? store.data.annotations.find((x) => x.id === id) : undefined;
    const r = a ? row(`${a.entity_type}s`, a.entity_id) : row(table, id);
    return r?.title ?? r?.name ?? TABLE[table] ?? table;
  };
  const pick = async (c: Clash, mine: boolean) => { setBusy(true); try { await choose(remote, c, mine); } catch (e) { toast(`Not saved: ${(e as Error).message}`); } finally { setBusy(false); } };
  const todo = clashes.length + refused.length;
  return <>
    {!online ? 'Offline: the copy on this device' : waiting > refused.length ? 'Sending changes' : 'Synced to your account'}
    {waiting > 0 && <div className="num">{waiting.toLocaleString()} {waiting === 1 ? 'change' : 'changes'} waiting</div>}
    {todo > 0 && <button className="btn sm" style={{ marginTop: 6 }} onClick={() => setOpen(true)}>Choose ({todo})</button>}
    {open && createPortal(<Modal title="Changed in two places" onClose={close} wide>
      {!todo && <p className="muted">Nothing left to choose.</p>}
      {!online && clashes.length > 0 && <p className="muted" style={{ marginTop: 0 }}>Choosing needs a connection.</p>}
      {clashes.map((c) => <section key={c.key} className="clash">
        <h3>{name(c.table, c.id)}<span className="muted"> {field(c)}</span></h3>
        <div className="clash-two">{([['This device', c.mine, true], ['Other device', c.theirs, false]] as const).map(([label, v, mine]) => <div key={label} className="panel">
          <div className="small muted">{label}</div><div className="clash-text">{say(v)}</div><button className="btn sm" disabled={busy || !online} onClick={() => void pick(c, mine)}>Use this</button>
        </div>)}</div>
      </section>)}
      {refused.map((w) => <section key={w.key} className="clash"><h3>{name(w.table, w.id)}</h3><p className="small">Not accepted: {w.problem}</p><button className="btn sm" onClick={() => void giveUp(w)}>Discard this change</button></section>)}
    </Modal>, document.body)}
  </>;
}
