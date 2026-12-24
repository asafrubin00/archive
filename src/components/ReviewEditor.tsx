import { Extension, Mark, mergeAttributes, type Editor } from '@tiptap/core';
import Highlight from '@tiptap/extension-highlight';
import Image from '@tiptap/extension-image';
import { ListItem, TaskItem, TaskList } from '@tiptap/extension-list';
import { Table, TableCell, TableRow } from '@tiptap/extension-table';
import { Fragment, Slice } from '@tiptap/pm/model';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { fromDoc, toDoc, type Node as NoteNode } from '../lib/noteFormat';
import { isPlace } from '../lib/richText';
import { norm, useStore } from '../lib/store';
import { useMedia } from '../media/store';
import { itemPath, KINDS } from '../media/types';
import { shrink } from './ListBits';
import { Cover } from './ui';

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
const unsaved = new Map<string, { v: string; done: Promise<unknown> }>();

const okHref = (h: unknown): h is string => typeof h === 'string' && (/^https?:\/\//i.test(h) || isPlace(h));
const Link = Mark.create({
  name: 'link', priority: 1000, inclusive: false,
  addAttributes() { return { href: { default: null, parseHTML: (el) => el.getAttribute('href') } }; },
  parseHTML() { return [{ tag: 'a[href]', getAttrs: (el) => (okHref((el as HTMLElement).getAttribute('href')) ? null : false) }]; },
  renderHTML({ mark, HTMLAttributes }) {
    const href = okHref(mark.attrs.href) ? mark.attrs.href : '#';
    return ['a', mergeAttributes(HTMLAttributes, { href, class: 'rv-link', ...(isPlace(href) ? {} : { target: '_blank', rel: 'noreferrer' }) }), 0];
  },
});
/** The same keys as Apple Notes. */
const Keys = Extension.create({
  name: 'noteKeys',
  addKeyboardShortcuts() {
    const e = this.editor;
    return {
      'Mod-Shift-t': () => e.commands.toggleHeading({ level: 1 }), 'Mod-Shift-h': () => e.commands.toggleHeading({ level: 2 }), 'Mod-Shift-j': () => e.commands.toggleHeading({ level: 3 }),
      'Mod-Shift-b': () => e.commands.setParagraph(), 'Mod-Shift-m': () => e.commands.toggleCodeBlock(), 'Mod-Shift-l': () => e.commands.toggleTaskList(), 'Mod-Shift-x': () => e.commands.toggleStrike(),
      'Mod-Shift-7': () => e.commands.toggleBulletList(), 'Mod-Shift-9': () => e.commands.toggleOrderedList(),
    };
  },
});
const LISTS = '(bulletList | orderedList | taskList)*';
const extensions = [
  StarterKit.configure({ heading: { levels: [1, 2, 3] }, code: false, horizontalRule: false, link: false, listItem: false }),
  ListItem.extend({ content: `paragraph ${LISTS}` }), TaskList, TaskItem.extend({ content: `paragraph ${LISTS}` }).configure({ nested: true }),
  Highlight, Image.extend({ parseHTML: () => [{ tag: 'img[src^="https://"]' }] }), Link, Keys,
  Table.configure({ resizable: false }), TableRow.extend({ content: 'tableCell*' }), TableCell.extend({ content: 'paragraph+', parseHTML: () => [{ tag: 'td' }, { tag: 'th' }] }),
];

/** Text from elsewhere, exactly as it is: one paragraph per line. */
const asLines = (e: Editor, text: string) => {
  const { paragraph } = e.schema.nodes;
  return new Slice(Fragment.from(text.replace(/\r\n?/g, '\n').split('\n').map((l) => paragraph.create(null, l ? e.schema.text(l) : null))), 1, 1);
};

export default function ReviewEditor({ id, value, onSave, action, big }: { id: string; value: string; onSave: (v: string) => Promise<unknown>; action?: ReactNode; big?: boolean }) {
  const nav = useNavigate(); const { say } = useStore();
  const [state, setState] = useState<'' | 'saved' | 'failed'>('');
  const [at, setAt] = useState<{ q: string; from: number; to: number; x: number; y: number; up: boolean } | null>(null);
  const [sel, setSel] = useState(0);
  const [link, setLink] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const timer = useRef<number>(); const saveRef = useRef(onSave); saveRef.current = onSave;
  const start = unsaved.get(id)?.v ?? value;
  const last = useRef(value); const text = useRef<string | null>(null); // null until you change something, so opening a review never rewrites it
  const hits = useMentions(at?.q ?? null);

  const commit = useCallback(() => {
    window.clearTimeout(timer.current);
    const v = text.current; if (v === null || v === last.current) return;
    last.current = v; const done = saveRef.current(v); unsaved.set(id, { v, done });
    done.then(() => { if (unsaved.get(id)?.done === done) unsaved.delete(id); setState('saved'); window.setTimeout(() => setState((x) => (x === 'saved' ? '' : x)), 1500); }, () => { if (last.current === v) last.current = '\0'; setState('failed'); });
  }, [id]);
  // Leaving the page (or closing the window) mid-sentence still saves
  useLayoutEffect(() => commit, [commit]);

  const look = (e: Editor) => {
    const { $from, empty } = e.state.selection;
    const before = empty && $from.parent.isTextblock && !$from.parent.type.spec.code ? $from.parent.textBetween(Math.max(0, $from.parentOffset - 60), $from.parentOffset, undefined, '\n') : '';
    const m = before.match(/(?:^|[\s(“"'])@([^@\n]{1,40})$/);
    if (!m) { setAt(null); return; }
    const from = $from.pos - m[1].length - 1; const b = e.view.coordsAtPos(from); const up = b.bottom > window.innerHeight - 320 && b.top > 320;
    if (m[1] !== at?.q) setSel(0);
    setAt({ q: m[1], from, to: $from.pos, x: Math.max(8, Math.min(b.left, window.innerWidth - 330)), y: up ? window.innerHeight - b.top + 4 : b.bottom + 4, up });
  };
  const live = useRef({ look, keys: (() => false) as (e: KeyboardEvent) => boolean, files: (() => undefined) as (f: File[]) => void }); // the editor is made once; these are always the latest

  const editor = useEditor({
    extensions, content: toDoc(start), shouldRerenderOnTransaction: false,
    coreExtensionOptions: { clipboardTextSerializer: { blockSeparator: '\n' } },
    editorProps: {
      attributes: { class: 'textarea rv-box', role: 'textbox', 'aria-multiline': 'true', 'aria-label': 'Review', spellcheck: 'true' },
      clipboardTextParser: (t) => asLines(ed.current!, t),
      handleKeyDown: (_v, e) => live.current.keys(e),
      handlePaste: (_v, e) => {
        const files = [...(e.clipboardData?.files ?? [])].filter((f) => f.type.startsWith('image/')); const t = e.clipboardData?.getData('text/plain').trim() ?? '';
        if (files.length && !t) { live.current.files(files); return true; }
        if (/^https?:\/\/\S+$/.test(t) && !ed.current!.isActive('codeBlock')) { setHref(ed.current!, t); return true; }
        return false;
      },
      handleDrop: (_v, e) => { const files = [...(e.dataTransfer?.files ?? [])]; if (!files.length) return false; e.preventDefault(); live.current.files(files.filter((f) => f.type.startsWith('image/'))); return true; },
      handleClick: (_v, _p, e) => {
        const h = (e.target as HTMLElement).closest('a')?.getAttribute('href'); if (!okHref(h)) return false;
        if (isPlace(h) && !e.metaKey && !e.ctrlKey) { commit(); nav(h); } else window.open(h, '_blank', 'noreferrer');
        return true;
      },
    },
    onUpdate: ({ editor: e }) => {
      const v = fromDoc(e.getJSON() as NoteNode);
      if (text.current === null && v === fromDoc(toDoc(start))) return; // only tidied up while opening
      text.current = v; window.clearTimeout(timer.current); timer.current = window.setTimeout(commit, 1200);
    },
    onSelectionUpdate: ({ editor: e }) => live.current.look(e),
    onTransaction: ({ editor: e, transaction }) => { if (transaction.docChanged) live.current.look(e); },
    onBlur: () => { setAt(null); commit(); },
  }, []);
  const ed = useRef<Editor | null>(null); ed.current = editor;

  // Rewritten only when the review changed somewhere else, never under your cursor
  useEffect(() => {
    if (!editor || value === last.current) return;
    const mine = unsaved.get(id); if (mine && mine.v !== value) return; // yours is newer
    const typing = text.current !== null && text.current !== last.current;
    last.current = value; if (typing || text.current === value) return;
    text.current = null; editor.commands.setContent(toDoc(value), { emitUpdate: false });
  }, [value, id, editor]);
  // Opened while the other box (pop-out or small) is still saving, or after a save that failed: carry on from those words
  useLayoutEffect(() => {
    const mine = unsaved.get(id); if (!editor || !mine) return;
    if (fromDoc(editor.getJSON() as NoteNode) !== mine.v) editor.commands.setContent(toDoc(mine.v), { emitUpdate: false });
    text.current = mine.v; last.current = mine.v;
    mine.done.catch(() => { if (last.current === mine.v) last.current = '\0'; setState('failed'); });
  }, [id, editor]);

  const pick = (h?: Hit) => { if (!h || !at || !editor) return; setAt(null); editor.chain().focus().insertContentAt({ from: at.from, to: at.to }, [{ type: 'text', text: h.title, marks: [{ type: 'link', attrs: { href: h.to } }] }, { type: 'text', text: ' ' }]).run(); };
  const place = (url: string) => {
    if (!editor) return;
    if (!url) { editor.chain().focus().extendMarkRange('link').unsetMark('link').run(); setLink(null); return; }
    const u = isPlace(url) || /^https?:\/\//i.test(url) ? url : `https://${url}`;
    if (!isPlace(u)) try { new URL(u); } catch { say('That doesn’t look like a web address'); return; }
    setHref(editor, u); setLink(null);
  };
  const addPictures = async (files: File[]) => {
    if (!files.length || !editor) { if (!files.length) say('Only pictures can be added'); return; }
    setAdding(true);
    try {
      for (const f of files) {
        const src = await shrink(f, 1400, 'reviews'); const image = { type: 'image', attrs: { src, alt: f.name.replace(/\.\w+$/, '') } };
        const { $from } = editor.state.selection; const depth = Array.from({ length: $from.depth }, (_, i) => i + 1).find((d) => $from.node(d).type.name === 'table');
        // In a table it goes underneath: a picture inside a cell would cut the table in two
        if (depth) editor.chain().focus().insertContentAt($from.after(depth), image).run(); else editor.chain().focus().insertContent(image).run();
      }
    } catch { say('That picture couldn’t be added'); } finally { setAdding(false); }
  };
  live.current = {
    look,
    files: (f) => void addPictures(f),
    keys: (e) => {
      if (!at || !hits.length) return false;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { setSel((sel + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length); return true; }
      if (e.key === 'Enter' || e.key === 'Tab') { pick(hits[sel]); return true; }
      if (e.key === 'Escape') { e.stopPropagation(); setAt(null); return true; }
      return false;
    },
  };

  return (
    <div className={`rv${big ? ' big' : ''}`}>
      <div className="row" style={{ marginBottom: 6 }}>
        <span className="label" style={{ margin: 0 }}>Review {state === 'saved' && <span style={{ color: 'var(--accent)' }}>· saved</span>}</span>{state === 'failed' && <span className="small" style={{ color: 'var(--danger)' }}>Not saved yet <button type="button" className="btn sm" onClick={commit}>Try again</button></span>}<span className="spacer" />{action}
      </div>
      {editor && <Toolbar editor={editor} adding={adding} onPictures={(f) => void addPictures(f)} onLink={() => setLink(link === null ? String(editor.getAttributes('link').href ?? '') : null)} />}
      {link !== null && <form className="row" style={{ marginBottom: 6, flexWrap: 'nowrap' }} onSubmit={(e) => { e.preventDefault(); place(link.trim()); }}>
        <input className="input" style={{ flex: 1 }} autoFocus placeholder="Paste a web address" aria-label="Web address" value={link} onChange={(e) => setLink(e.target.value)} /><button className="btn">{editor?.isActive('link') ? (link.trim() ? 'Change link' : 'Remove link') : 'Add link'}</button></form>}
      <div className="rv-wrap"><EditorContent editor={editor} className="rv-content" />{editor && <Placeholder editor={editor} />}</div>
      {at && hits.length > 0 && createPortal(
        <div className="dropdown rv-pop" role="listbox" style={{ left: at.x, right: 'auto', ...(at.up ? { top: 'auto', bottom: at.y } : { top: at.y }) }}>
          {hits.map((h, i) => <button type="button" key={h.to} role="option" aria-selected={i === sel} className={`dd-item btn ghost${i === sel ? ' sel' : ''}`} onMouseDown={(e) => { e.preventDefault(); pick(h); }}>
            <Cover src={h.img} title={h.title} size={30} round={h.round} /><span style={{ minWidth: 0 }}><div className="rv-name">{h.title}</div><div className="small muted rv-name">{h.sub}</div></span></button>)}
        </div>, document.body)}
    </div>
  );
}

/** Links the selected words, or puts the address in as a link when nothing is selected. */
function setHref(e: Editor, href: string) {
  const c = e.chain().focus();
  if (e.state.selection.empty && !e.isActive('link')) c.insertContent([{ type: 'text', text: href, marks: [{ type: 'link', attrs: { href } }] }, { type: 'text', text: ' ' }]).run();
  else c.extendMarkRange('link').setMark('link', { href }).run();
}
function Placeholder({ editor }: { editor: Editor }) {
  const empty = useEditorState({ editor, selector: ({ editor: e }) => e.isEmpty && e.state.doc.firstChild?.type.name === 'paragraph' });
  return empty ? <div className="rv-empty">What you think of it. Type @ to link to an artist, album, film…</div> : null;
}

const STYLES: [string, string, (e: Editor) => boolean, (e: Editor) => void][] = [
  ['Title', 'rv-h1', (e) => e.isActive('heading', { level: 1 }), (e) => e.chain().focus().toggleHeading({ level: 1 }).run()],
  ['Heading', 'rv-h2', (e) => e.isActive('heading', { level: 2 }), (e) => e.chain().focus().toggleHeading({ level: 2 }).run()],
  ['Subheading', 'rv-h3', (e) => e.isActive('heading', { level: 3 }), (e) => e.chain().focus().toggleHeading({ level: 3 }).run()],
  ['Body', '', (e) => e.isActive('paragraph') && !['bulletList', 'orderedList', 'taskList', 'blockquote', 'table'].some((x) => e.isActive(x)), (e) => e.chain().focus().clearNodes().run()],
  ['Monostyled', 'rv-mono', (e) => e.isActive('codeBlock'), (e) => e.chain().focus().toggleCodeBlock().run()],
  ['• Bulleted list', '', (e) => e.isActive('bulletList'), (e) => e.chain().focus().toggleBulletList().run()],
  ['1. Numbered list', '', (e) => e.isActive('orderedList'), (e) => e.chain().focus().toggleOrderedList().run()],
  ['Block quote', 'rv-quote', (e) => e.isActive('blockquote'), (e) => e.chain().focus().toggleBlockquote().run()],
];
const INLINE: [string, string, ReactNode][] = [['bold', 'Bold', <b>B</b>], ['italic', 'Italic', <i>I</i>], ['underline', 'Underline', <u>U</u>], ['strike', 'Strikethrough', <s>S</s>], ['highlight', 'Highlight', <mark>H</mark>]];
const icon = (d: ReactNode) => <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>{d}</svg>;

function Toolbar({ editor, adding, onPictures, onLink }: { editor: Editor; adding: boolean; onPictures: (f: File[]) => void; onLink: () => void }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const now = useEditorState({ editor, selector: ({ editor: e }) => ({ marks: INLINE.map(([m]) => e.isActive(m)), styles: STYLES.map((s) => s[2](e)), table: e.isActive('table'), tasks: e.isActive('taskList'), link: e.isActive('link') }) });
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => { if (!box.current?.contains(e.target as globalThis.Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); } };
    document.addEventListener('mousedown', close); document.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc, true); };
  }, [open]);
  const btn = (label: string, on: boolean, run: () => void, face: ReactNode) => <button type="button" key={label} className={on ? 'on' : ''} aria-pressed={on} aria-label={label} title={label} onClick={run}>{face}</button>;
  const table = (label: string, run: (e: Editor) => void) => <button type="button" key={label} className="btn sm" onClick={() => run(editor)}>{label}</button>;
  return (
    // Pressing a button never takes the cursor (or the selected words) away from the review
    <div className="rv-tools" role="toolbar" aria-label="Formatting" ref={box} onMouseDown={(e) => { if (!(e.target as HTMLElement).closest('input')) e.preventDefault(); }}>
      <div className="rv-bar">
        <button type="button" className={open ? 'on' : ''} aria-label="Text styles" title="Text styles" aria-expanded={open} onClick={() => setOpen(!open)}>Aa</button>
        {btn('Checklist', now.tasks, () => editor.chain().focus().toggleTaskList().run(), icon(<><circle cx="4" cy="5.5" r="2.3" /><path d="M9.5 5.5H18M9.5 14.5H18" /><circle cx="4" cy="14.5" r="2.3" /><path d="m3 5.5.8.8 1.4-1.6" /></>))}
        {btn('Table', now.table, () => { if (!now.table) editor.chain().focus().insertTable({ rows: 2, cols: 2, withHeaderRow: false }).run(); }, icon(<><rect x="2" y="3.5" width="16" height="13" rx="1.5" /><path d="M10 3.5v13M2 10h16" /></>))}
        <label className={adding ? 'busy' : ''} title="Add a picture">{icon(<><rect x="2" y="3.5" width="16" height="13" rx="1.5" /><circle cx="7" cy="8" r="1.4" /><path d="m3 15 4.5-4 3 2.5L14 9.5l4 4" /></>)}<input type="file" accept="image/*" multiple aria-label="Add a picture" disabled={adding} onChange={(e) => { onPictures([...(e.target.files ?? [])]); e.target.value = ''; }} /></label>
        {btn('Link', now.link, onLink, icon(<><path d="M8.5 11.5a3 3 0 0 0 4.2 0l3-3a3 3 0 0 0-4.2-4.2l-1 1" /><path d="M11.5 8.5a3 3 0 0 0-4.2 0l-3 3a3 3 0 0 0 4.2 4.2l1-1" /></>))}
        {adding && <span className="small muted">Adding…</span>}
      </div>
      {open && <div className="rv-styles">
        <div className="rv-bar">{INLINE.map(([m, label, face], i) => btn(label, now.marks[i], () => editor.chain().focus().toggleMark(m).run(), face))}</div>
        {STYLES.map(([label, cls, , run], i) => <button type="button" key={label} className={`rv-style ${cls}`} aria-pressed={now.styles[i]} onClick={() => { run(editor); setOpen(false); }}><span className="tick" aria-hidden>{now.styles[i] ? '✓' : ''}</span>{label}</button>)}
      </div>}
      {now.table && <div className="row rv-table-tools">
        {table('+ Row', (e) => e.chain().focus().addRowAfter().run())}{table('+ Column', (e) => e.chain().focus().addColumnAfter().run())}
        {table('− Row', (e) => e.chain().focus().deleteRow().run())}{table('− Column', (e) => e.chain().focus().deleteColumn().run())}{table('Delete table', (e) => e.chain().focus().deleteTable().run())}</div>}
    </div>
  );
}
