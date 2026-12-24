import { useState, type DragEvent, type ReactNode } from 'react';
import { Sortable, SortableItem } from './ListBits';

/** Put `ids` in your order. Anything your order doesn't mention stays next to whatever it usually follows. */
export function arrange(ids: string[], order: string[] | null): string[] {
  if (!order) return ids;
  const out = order.filter((x) => ids.includes(x));
  ids.forEach((id, i) => {
    if (out.includes(id)) return;
    const before = ids.slice(0, i).reverse().find((x) => out.includes(x));
    out.splice(before ? out.indexOf(before) + 1 : 0, 0, id);
  });
  return out;
}
/** `id` taken out and put back just before or after `at`. */
export function moveBeside(ids: string[], id: string, at: string, after: boolean): string[] {
  if (id === at) return ids;
  const out = ids.filter((x) => x !== id);
  out.splice(out.indexOf(at) + (after ? 1 : 0), 0, id);
  return out;
}

const domId = (id: string) => `sec-${id.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
type Drag = { from: string | null; over: { id: string; after: boolean } | null; set: (from: string | null, over: Drag['over']) => void };
export function useSectionDrag(): Drag {
  const [s, setS] = useState<{ from: string | null; over: Drag['over'] }>({ from: null, over: null });
  return { ...s, set: (from, over) => { if (from !== s.from || over?.id !== s.over?.id || over?.after !== s.over?.after) setS({ from, over }); } };
}

/** A section you can drag up or down the page by the grip beside its heading. */
export function SectionWrap({ id, name, ids, drag, onOrder, children }: { id: string; name: string; ids: string[]; drag: Drag; onOrder: (ids: string[]) => void; children: ReactNode }) {
  const over = drag.over?.id === id && drag.from !== id ? (drag.over.after ? ' drop-after' : ' drop-before') : '';
  const half = (e: DragEvent<HTMLElement>) => { const b = e.currentTarget.getBoundingClientRect(); return e.clientY > b.top + b.height / 2; };
  return (
    <section id={domId(id)} className={`page-sec${over}${drag.from === id ? ' dragging' : ''}`}
      onDragOver={(e) => { if (!drag.from) return; e.preventDefault(); drag.set(drag.from, { id, after: half(e) }); }}
      onDrop={(e) => { if (!drag.from) return; e.preventDefault(); onOrder(moveBeside(ids, drag.from, id, half(e))); drag.set(null, null); }}>
      {ids.length > 1 && <span className="sec-grip" draggable aria-roledescription="sortable" title={`Drag to move ${name}`}
        onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', name); drag.set(id, null); }} onDragEnd={() => drag.set(null, null)}>⋮⋮</span>}
      {children}
    </section>
  );
}

/** "On this page": every heading, to jump to or drag into a different order. */
export function SectionNav({ sections, onOrder, onReset }: { sections: { id: string; name: string }[]; onOrder: (ids: string[]) => void; onReset?: () => void }) {
  const [open, setOpen] = useState(false); // small screens only; always open beside the page on wide ones
  return (
    <nav className={`sec-nav${open ? ' open' : ''}`} aria-label="On this page">
      <button type="button" className="sec-nav-head label" aria-expanded={open} onClick={() => setOpen(!open)}>On this page</button>
      <div className="sec-nav-list">
        <Sortable ids={sections.map((s) => s.id)} onReorder={onOrder}>
          {sections.map((s) => <SortableItem key={s.id} id={s.id}>{({ ref, style, handle }) => (
            <div ref={ref} style={style} className="sec-nav-row">{handle}<button type="button" onClick={() => document.getElementById(domId(s.id))?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>{s.name}</button></div>)}</SortableItem>)}
        </Sortable>
      </div>
      {onReset && <button type="button" className="btn sm" onClick={onReset}>Snap back</button>}
    </nav>
  );
}
