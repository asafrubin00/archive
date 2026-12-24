import { describe, expect, it } from 'vitest';
import { fromDoc, noteFromText, plainNote, toDoc, type Node } from './noteFormat';

const same = (s: string) => expect(fromDoc(toDoc(s))).toBe(s);
const t = (text: string, ...marks: string[]): Node => ({ type: 'text', text, ...(marks.length ? { marks: marks.map((type) => ({ type })) } : {}) });
const p = (...content: Node[]): Node => ({ type: 'paragraph', ...(content.length ? { content } : {}) });
const doc = (...content: Node[]): Node => ({ type: 'doc', content });
const back = (d: Node) => expect(toDoc(fromDoc(d))).toEqual(d);

describe('formatted reviews', () => {
  it('leaves an ordinary review exactly as it was', () => {
    for (const s of ['Great [live] album (2010).\n\n9/10 @ home', 'Pt. 1 - better. A/B & C; 50% "off"\n\n\nEnd - 2/5', 'With [Kid Cudi](/artist/a1), see https://example.com/x here', '  two spaces', 'a = b, #1 <3', '']) { same(s); }
    expect(plainNote('Great [live] album (2010).\n\n9/10 @ home')).toBe('Great [live] album (2010).\n\n9/10 @ home');
  });
  it('keeps every kind of formatting', () => {
    for (const s of ['# Title\n## Heading\n### Sub', '**bold** *it* ~~no~~ ==hi== <u>un</u>', '***both*** then *it***bold**', '- a\n  - b\n    1. c\n    2. d\n- e', '3. three\n4. four', '- [ ] to do\n- [x] done\n  - [ ] inner', '> one\n> two\n\nafter', '```\nx  = 1\n# not a title\n```',
      '| a | b |\n| **c** | d<br>e |', '![cover](https://x.test/a.jpg)', '**[Kid Cudi](/artist/a1)** rest', 'line<br>break', '- a\n1. b\n- c']) same(s);
  });
  it('keeps characters that look like formatting', () => {
    for (const s of ['5* hotel, 4* food', '- not a list', '1. not a list', '  - nor this', '# no', '> no', '| no |', '```', 'a \\ b \\\\', '~~~ === == =', '<u>x</u><br>', '**', '![a](https://x.test/a.jpg)', '***', '\\- x']) {
      const d = doc(p(t(s))); expect(plainNote(fromDoc(d)), s).toBe(plainNote(noteFromText(s))); if (!s.includes('http')) { back(d); expect(plainNote(noteFromText(s))).toBe(s); }
    }
  });
  it('survives any mix of styles', () => {
    let seed = 7; const r = (n: number) => (seed = (seed * 16807) % 2147483647) % n;
    const bits = ['a', ' ', '*', '~', '=', 'word', '\\', '<u>', '|', '[x]', '#', '- ', '1. ', '<br>', '_', '`', '>', '**']; const styles = ['bold', 'italic', 'strike', 'highlight', 'underline'];
    const line = (): Node[] => { const out: Node[] = []; let was = '?'; for (let i = r(5); i > 0; i--) { const m = styles.filter(() => r(3) === 0); if (m.join() === was) continue; was = m.join(); out.push(t(Array.from({ length: 1 + r(4) }, () => bits[r(bits.length)]).join(''), ...m)); } return out; };
    const tidy = (d: Node) => JSON.stringify(d, (k, v) => (k === 'marks' ? (v as { type: string }[]).map((m) => m.type).sort() : v));
    for (let i = 0; i < 4000; i++) {
      const c = () => ({ type: 'tableCell', content: [p(...line().map((x) => ({ ...x, text: `x${x.text}x` })))] });
      const d = doc(p(...line()), { type: 'heading', attrs: { level: 1 + r(3) }, content: [t('h'), t('i', 'bold'), t('j')] }, p(...line()), { type: 'bulletList', content: [{ type: 'listItem', content: [p(...line())] }] }, { type: 'blockquote', content: [p(...line())] }, { type: 'table', content: [{ type: 'tableRow', content: [c(), c()] }] }, p(t('end')));
      expect(tidy(toDoc(fromDoc(d))), fromDoc(d)).toBe(tidy(d));
    }
  });
  it('gives plain words for Excel and previews', () => { expect(plainNote('# Hi\n- **a**\n  - [x] b\n1. c\n| x | y |\n![p](https://x.test/a.jpg)\n5\\* [Cudi](/artist/1)')).toBe('Hi\n• a\n  ☑ b\n1. c\nx | y\n5* Cudi'); });
  it('takes no pictures or links from script addresses', () => { const j = JSON.stringify(toDoc('![x](javascript:alert) [y](javascript:alert(1))')); expect(j).not.toContain('"href"'); expect(j).not.toContain('"src"'); });
});
