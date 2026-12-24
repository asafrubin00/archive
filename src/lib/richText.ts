/*
 * Reviews are saved as plain text. A link inside one is written [name](address), where the address is a web page or
 * another page here (/artist/…, /release/…). Older reviews are just text and read exactly as before.
 */
export type Seg = { text: string; href?: string };

const PLACE = '\\/(?:artist|release|track|label|list|movies|tv|games)\\/[^\\s)]+';
const TOKEN = new RegExp(`\\[((?:\\\\.|[^\\]\\\\\\n])+)\\]\\((https?:\\/\\/[^\\s)]+|${PLACE})\\)|(https?:\\/\\/[^\\s<>"]+)`, 'g');

export function parseRich(s: string): Seg[] {
  const out: Seg[] = []; let at = 0;
  const text = (t: string) => { if (!t) return; const last = out.at(-1); if (last && !last.href) last.text += t; else out.push({ text: t }); };
  for (const m of s.matchAll(TOKEN)) {
    text(s.slice(at, m.index));
    at = m.index! + m[0].length;
    if (m[1]) out.push({ text: m[1].replace(/\\(.)/g, '$1'), href: m[2] });
    else {
      // A pasted address: full stops, commas and a closing bracket after it belong to the sentence, not the link
      let u = m[3]; const tail = u.match(/[.,;:!?'’]+$/)?.[0] ?? ''; u = u.slice(0, u.length - tail.length);
      let close = ''; while (u.endsWith(')') && (u.match(/\(/g)?.length ?? 0) < (u.match(/\)/g)?.length ?? 0)) { u = u.slice(0, -1); close += ')'; }
      out.push({ text: u, href: u }); text(close + tail);
    }
  }
  text(s.slice(at));
  return out;
}

export function linkToken(label: string, href: string) {
  const safe = href.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\s/g, '%20');
  return `[${label.replace(/\s*\n\s*/g, ' ').replace(/([\\\]])/g, '\\$1')}](${safe})`;
}
/** The words only, for places that can't show links (Excel, short previews). */
export const plainRich = (s?: string | null) => (s ? parseRich(s).map((x) => x.text).join('') : '');
export const isPlace = (href: string) => href.startsWith('/') && !href.startsWith('//');
