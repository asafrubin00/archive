import { lazy, Suspense, useState, type ReactNode } from 'react';
import { plainNote } from '../lib/noteFormat';
import { useStore } from '../lib/store';
import type { EntityType } from '../lib/types';
import { Modal, QuickRate } from './ui';

// The editor is a good size, so it's only fetched on pages that have a review to write
const ReviewEditor = lazy(() => import('./ReviewEditor').catch(() => ({ default: Unavailable })));
/** No connection, or this tab was open from before an update: your review still shows, and a reload brings the editor back. */
const Unavailable: typeof import('./ReviewEditor').default = ({ value }) => (
  <div><div style={{ whiteSpace: 'pre-wrap', marginBottom: 8 }}>{plainNote(value)}</div><button type="button" className="btn sm" onClick={() => window.location.reload()}>Reload to write</button></div>
);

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
      <Suspense fallback={<div className="rv-box" style={{ whiteSpace: 'pre-wrap' }}>{plainNote(a?.review)}</div>}>
      {!big && <ReviewEditor key={id} id={`${type}:${id}`} value={a?.review ?? ''} onSave={save} action={<button type="button" className="btn sm" onClick={() => setBig(true)}>Pop out</button>} />}
      </Suspense>
      {a?.notes && <div><span className="label">Older notes</span><div style={{ whiteSpace: 'pre-wrap' }}>{a.notes}</div></div>}
      {a?.updated_at && <div className="small muted">Last changed {new Date(a.updated_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</div>}
      {big && <Modal title={title} big onClose={() => setBig(false)}>
        <div className="row" style={{ marginBottom: 14 }}><span className="label" style={{ margin: 0 }}>Your rating</span><QuickRate type={type} id={id} /></div>
        <Suspense fallback={null}><ReviewEditor id={`${type}:${id}`} value={a?.review ?? ''} onSave={save} big /></Suspense>
      </Modal>}
    </div>
  );
}
