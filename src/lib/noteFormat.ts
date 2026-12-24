import { linkToken, parseRich, TOKEN } from './richText.js';

/*
 * How a formatted review is saved: still plain text, one line per paragraph, with small marks for the formatting.
 *   # Title   ## Heading   ### Subheading   > quote   - bullet   1. numbered   - [ ] to do   - [x] done
 *   ``` fixed-width ```   | table | row |   ![picture](address)
 *   **bold**  *italic*  <u>underline</u>  ~~struck~~  ==highlight==  [link](address)  <br> line break inside a paragraph
 * A \ in front of any of these means the character itself. A review with none of them reads exactly as it was typed.
 */
export interface Mark { type: string; attrs?: Record<string, unknown> }
export interface Node { type: string; attrs?: Record<string, unknown>; content?: Node[]; text?: string; marks?: Mark[] }

const TOGGLES: [string, string][] = [['bold', '**'], ['italic', '*'], ['strike', '~~'], ['highlight', '==']];
const LIST = /^( *)(?:- \[([ xX])\] |- |(\d{1,6})\. )(.*)$/;
const PICTURE = /^!\[((?:\\.|[^\]\\])*)\]\((https:\/\/[^\s)]+|data:image\/[^\s)]+)\)$/;
const ROW = /^\|(.*)\|$/;
const BLOCK = /^\s*(?:#{1,3} |> |- |\d{1,6}\. |```|\||!\[)/;
const sticky = new RegExp(TOKEN.source, 'y');

// ——— Reading ———
function parseInline(s: string): Node[] {
  const out: Node[] = []; const on = new Set<string>(); let buf = '';
  const marks = (href?: string): Mark[] => [...[...on].map((type) => ({ type })), ...(href ? [{ type: 'link', attrs: { href } }] : [])];
  const put = (text: string, href?: string) => { if (!text) return; const m = marks(href); out.push({ type: 'text', text, ...(m.length ? { marks: m } : {}) }); };
  const flush = () => { put(buf); buf = ''; };
  for (let i = 0; i < s.length;) {
    if (s[i] === '\\' && i + 1 < s.length) { buf += s[i + 1]; i += 2; continue; }
    if (s[i] === '[' || s[i] === 'h') {
      sticky.lastIndex = i; const m = sticky.exec(s);
      if (m) { flush(); for (const seg of parseRich(m[0])) put(seg.text, seg.href); i += m[0].length; continue; }
    }
    if (s.startsWith('<br>', i)) { flush(); out.push({ type: 'hardBreak' }); i += 4; continue; }
    const tag = s.startsWith('<u>', i) ? '<u>' : s.startsWith('</u>', i) ? '</u>' : '';
    if (tag && (tag === '<u>' ? !on.has('underline') && s.includes('</u>', i) : on.has('underline'))) { flush(); if (tag === '<u>') on.add('underline'); else on.delete('underline'); i += tag.length; continue; }
    const t = TOGGLES.find(([, d]) => s.startsWith(d, i));
    // One that never closes is just that character
    if (t && (on.has(t[0]) || s.includes(t[1], i + t[1].length))) { flush(); if (!on.delete(t[0])) on.add(t[0]); i += t[1].length; continue; }
    buf += s[i++];
  }
  flush();
  return out;
}
const para = (s: string): Node => { const content = parseInline(s); return content.length ? { type: 'paragraph', content } : { type: 'paragraph' }; };
const cells = (row: string) => [...row.matchAll(/((?:\\.|[^|\\])*)(?:\||$)/g)].slice(0, -1).map((m) => m[1].trim());

function parseList(lines: string[], from: number, depth: number): [Node, number] {
  const kind = (m: RegExpMatchArray) => (m[2] ? 'taskList' : m[3] ? 'orderedList' : 'bulletList');
  const first = lines[from].match(LIST)!; const type = kind(first); const items: Node[] = [];
  let i = from;
  while (i < lines.length) {
    const m = lines[i].match(LIST); if (!m) break;
    const d = Math.floor(m[1].length / 2);
    if (d < depth) break;
    if (d > depth && items.length) { const [sub, next] = parseList(lines, i, depth + 1); items.at(-1)!.content!.push(sub); i = next; continue; }
    if (kind(m) !== type) break;
    items.push({ type: type === 'taskList' ? 'taskItem' : 'listItem', ...(type === 'taskList' ? { attrs: { checked: m[2] !== ' ' } } : {}), content: [para(m[4])] }); i++;
  }
  return [{ type, ...(type === 'orderedList' ? { attrs: { start: Number(first[3]) } } : {}), content: items }, i];
}

export function toDoc(s: string): Node {
  const lines = s.replace(/\r\n?/g, '\n').split('\n'); const out: Node[] = [];
  for (let i = 0; i < lines.length;) {
    const l = lines[i]; let m: RegExpMatchArray | null;
    if (l === '```') {
      const end = lines.indexOf('```', i + 1);
      if (end > 0) { const text = lines.slice(i + 1, end).map((x) => x.replace(/^\\(\\*```)/, '$1')).join('\n'); out.push({ type: 'codeBlock', ...(text ? { content: [{ type: 'text', text }] } : {}) }); i = end + 1; continue; }
    }
    if ((m = l.match(/^(#{1,3}) (.*)$/))) { const content = parseInline(m[2]); out.push({ type: 'heading', attrs: { level: m[1].length }, ...(content.length ? { content } : {}) }); i++; continue; }
    if (l.startsWith('> ')) { const content: Node[] = []; while (lines[i]?.startsWith('> ')) content.push(para(lines[i++].slice(2))); out.push({ type: 'blockquote', content }); continue; }
    if ((m = l.match(LIST)) && !m[1]) { const [list, next] = parseList(lines, i, 0); out.push(list); i = next; continue; }
    if ((m = l.match(PICTURE))) { out.push({ type: 'image', attrs: { src: m[2], alt: m[1].replace(/\\(.)/g, '$1') || null } }); i++; continue; }
    if (ROW.test(l) && l.length > 2) {
      const rows: string[][] = []; while (i < lines.length && ROW.test(lines[i]) && lines[i].length > 2) rows.push(cells(lines[i++].slice(1)));
      const wide = Math.max(1, ...rows.map((r) => r.length));
      out.push({ type: 'table', content: rows.map((r) => ({ type: 'tableRow', content: Array.from({ length: wide }, (_, c) => ({ type: 'tableCell', content: [para(r[c] ?? '')] })) })) }); continue;
    }
    out.push(para(l)); i++;
  }
  return { type: 'doc', content: out };
}

// ——— Writing ———
const esc = (t: string) => t.replace(/\\|\*|~|=(?==)|(?<==)=|^=|=$|<(?=\/?u>|br>)/g, '\\$&');
function inline(nodes: Node[] = []): string {
  // Typed web addresses become links, the same as when the review is next opened
  const runs = nodes.flatMap((n) => {
    if (n.type === 'hardBreak') return [{ text: '', href: '', on: [] as string[], br: true }];
    const href = String(n.marks?.find((m) => m.type === 'link')?.attrs?.href ?? ''); const on = (n.marks ?? []).map((m) => m.type).filter((t) => t !== 'link');
    return (href ? [{ text: n.text ?? '', href }] : parseRich(n.text ?? '')).map((x) => ({ text: x.text, href: x.href ?? '', on, br: false }));
  });
  let out = ''; let on = new Set<string>();
  const turn = (want: string[]) => {
    if (on.has('underline') && !want.includes('underline')) out += '</u>';
    for (const [t, d] of TOGGLES) if (on.has(t) !== want.includes(t)) out += d;
    if (!on.has('underline') && want.includes('underline')) out += '<u>';
    on = new Set(want);
  };
  runs.forEach((r, i) => {
    if (r.br) { out += '<br>'; return; }
    turn(r.on);
    const next = runs[i + 1];
    const bare = r.text === r.href && !r.on.length && (!next || (!next.on.length && !next.br && /^\s/.test(next.text))) && parseRich(r.href).length === 1 && parseRich(r.href)[0].href === r.href;
    out += !r.href ? esc(r.text) : bare ? r.href : linkToken(r.text, r.href).replace(/\|(?=[^\]]*\)$)/g, '%7C');
  });
  turn([]);
  return out;
}
function writeList(list: Node, depth: number, out: string[]) {
  let n = Number(list.attrs?.start ?? 1) || 1;
  for (const item of list.content ?? []) {
    const mark = item.type === 'taskItem' ? `- [${item.attrs?.checked ? 'x' : ' '}] ` : list.type === 'orderedList' ? `${n++}. ` : '- ';
    const [head, ...rest] = item.content ?? [];
    out.push('  '.repeat(depth) + mark + inline(head?.content));
    for (const x of rest) if (/List$/.test(x.type)) writeList(x, depth + 1, out);
  }
}
export function fromDoc(doc: Node): string {
  const out: string[] = []; let before = '';
  for (const b of doc.content ?? []) {
    if (b.type === before && (b.type === 'table' || b.type === 'blockquote')) out.push('');
    before = b.type;
    if (b.type === 'heading') out.push(`${'#'.repeat(Number(b.attrs?.level) || 1)} ${inline(b.content)}`);
    else if (b.type === 'blockquote') for (const p of b.content ?? []) out.push(`> ${inline(p.content)}`);
    else if (/List$/.test(b.type)) writeList(b, 0, out);
    else if (b.type === 'codeBlock') out.push('```', ...(b.content ?? []).map((t) => t.text ?? '').join('').split('\n').map((l) => (/^\\*```/.test(l) ? `\\${l}` : l)), '```');
    else if (b.type === 'image') out.push(`![${String(b.attrs?.alt ?? '').replace(/\s+/g, ' ').replace(/[\\\]]/g, '\\$&')}](${String(b.attrs?.src ?? '').replace(/\(/g, '%28').replace(/\)/g, '%29')})`);
    else if (b.type === 'table') for (const r of b.content ?? []) out.push(`| ${(r.content ?? []).map((c) => (c.content ?? []).map((p) => inline(p.content)).join('<br>').replace(/\\.|\|/g, (x) => (x === '|' ? '\\|' : x))).join(' | ')} |`);
    else { const t = inline(b.content); out.push(BLOCK.test(t) ? `\\${t}` : t); }
  }
  return out.join('\n').replace(/\n+$/, '');
}

/** Makes text from somewhere else safe to save as a review: whatever it contains, it reads back as the same words. */
export const noteFromText = (s: string) => fromDoc({ type: 'doc', content: s.split(/\r\n?|\n/).map((text) => ({ type: 'paragraph', content: text ? [{ type: 'text', text }] : [] })) });

/** The words only, for places that can't show formatting (Excel, short previews). */
export function plainNote(s?: string | null): string {
  if (!s) return '';
  const words = (n: Node): string => (n.type === 'hardBreak' ? '\n' : n.text ?? (n.content ?? []).map(words).join(''));
  const list = (l: Node, depth: number): string[] => { let n = Number(l.attrs?.start ?? 1); return (l.content ?? []).flatMap((it) => [`${'  '.repeat(depth)}${it.type === 'taskItem' ? (it.attrs?.checked ? '☑' : '☐') : l.type === 'orderedList' ? `${n++}.` : '•'} ${words(it.content![0])}`, ...it.content!.slice(1).flatMap((x) => list(x, depth + 1))]); };
  return toDoc(s).content!.flatMap((b) => (/List$/.test(b.type) ? list(b, 0) : b.type === 'image' ? [] : b.type === 'blockquote' ? b.content!.map(words)
    : b.type === 'table' ? b.content!.map((r) => r.content!.map(words).join(' | ')) : [words(b)])).join('\n');
}
