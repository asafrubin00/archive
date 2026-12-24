import { norm } from './util.js';

/* Deciding whether two titles or artists are the same. No browser or network here: the server (api/) uses it too. */
export function dice(a: string, b: string) {
  if (a === b) return 1;
  if (a.length < 2 || b.length < 2) return 0;
  const grams = new Map<string, number>();
  for (let i = 0; i < a.length - 1; i++) { const g = a.slice(i, i + 2); grams.set(g, (grams.get(g) ?? 0) + 1); }
  let hit = 0;
  for (let i = 0; i < b.length - 1; i++) { const g = b.slice(i, i + 2); const n = grams.get(g) ?? 0; if (n) { hit++; grams.set(g, n - 1); } }
  return (2 * hit) / (a.length + b.length - 2);
}
const LETTER: Record<string, string> = { $: 's', '!': 'i', '@': 'a', '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't' };
/** Letters written as signs or numbers, read as the letters: "RICH $LAVE" → "RICH sLAVE", "A$AP" → "AsAP", "TRIF3CTA" → "TRIFeCTA". */
export const plainLetters = (t: string) => {
  let out = ''; const letter = (c = '') => /\p{L}/u.test(c);
  for (let i = 0; i < t.length; i++) { const before = letter(out.slice(-1)), after = letter(t[i + 1]); out += t[i] in LETTER && (t[i] === '$' ? before || after : before && after) ? LETTER[t[i]] : t[i]; }
  return out;
};
/** An album exactly as the Music app names it: how a link you make by hand is remembered (releases.ext.apple_albums). */
export interface AppleAlbumName { a: string; t: string }
export const appleName = (x: AppleAlbumName) => `${x.a}|${x.t}`.trim().toLowerCase();
export const stripSuffix = (t: string) => t.replace(/\s*-\s*(single|ep)$/i, '').replace(/\s*[([](deluxe|explicit|remaster(ed)?|expanded)[^)\]]*[)\]]/gi, '').trim();
// Edition tags that don't change which album it is…
const EDITION = /\b(deluxe|expanded|remaster(ed)?|anniversary|special|bonus|explicit|collector'?s?|platinum|reissue|edition|super|complete|uncut|bonus tracks?)\b/i;
// …and versions that are a different thing from the album itself
const VARIANT = /\b(instrumentals?|acapellas?|a cappella|clean|edited|radio|live|remix(es)?|remixed|mixed|screwed|chopped|slowed|reverb|sped up|karaoke|demos?|tribute|covers?|commentary|interview|lo-?fi|piano|orchestral|unplugged|8-?bit|lullaby|reimagined)\b/i;
const ROMAN = /\b(ii|iii|iv|vi|vii|viii|ix|xi|xii|xx)\b/g;
/** Drop " - Single/EP", "(feat. …)" and edition-only brackets/suffixes; keep anything that makes it a different release. */
export function cleanTitle(t: string) {
  let s = t.replace(/\s*-\s*(single|ep)$/i, '');
  s = s.replace(/\s*[([]([^)\]]*)[)\]]/g, (m, inner: string) => ((EDITION.test(inner) && !VARIANT.test(inner)) || /^\s*(feat|ft|with)\b/i.test(inner) ? '' : m));
  s = s.replace(/\s+[-–—]\s+([^-–—]+)$/, (m, inner: string) => (EDITION.test(inner) && !VARIANT.test(inner) ? '' : m));
  return s.trim();
}
/** True when two titles can't be the same release: a sequel number, a "Vol. 2", or an instrumental/live/clean version. */
export function incompatible(cand: string, ours: string) {
  const a = norm(cleanTitle(cand)), b = norm(cleanTitle(ours));
  if (VARIANT.test(a) !== VARIANT.test(b)) return true;
  const nums = (s: string) => [...(s.match(/\d+/g) ?? []), ...(s.match(ROMAN) ?? [])].join(',');
  return nums(a) !== nums(b);
}
/** 1 = same title, 0.9 = same apart from a small typo; anything else is below the 0.85 bar. */
export function titleScore(cand: string, ours: string) {
  const x = norm(cleanTitle(cand)), y = norm(cleanTitle(ours));
  if (!x || !y) return 0;
  if (incompatible(cand, ours)) return 0;
  const cx = x.replace(/\s+/g, '').replace(/^the/, ''), cy = y.replace(/\s+/g, '').replace(/^the/, '');
  if (cx === cy) return 1;
  if (cx.startsWith(cy) || cy.startsWith(cx)) return 0.6; // one title is the other plus extra words ("Tha Carter" vs "Tha Carter V")
  const d = dice(cx, cy);
  if (d >= 0.88 && Math.abs(cx.length - cy.length) <= 2) return 0.9; // typo-level difference, no extra words
  return Math.min(d, 0.6);
}
/** Each name in a credit ("Future & Lil Uzi Vert" → future, lil uzi vert), plus the whole credit. */
export const creditNames = (s: string) => [s, ...s.split(/\s*(?:&|,|\+|\/|\bx\b|\bwith\b|\bfeat\.?|\bft\.?|\bfeaturing\b)\s*/i)].map((p) => norm(p).replace(/^the /, '')).filter(Boolean);
/** Same artist, or one of the names in a joint credit. Whole names only — "Future" is not "Future Hunger". */
export const artistMatch = (a: string, b: string) => { const B = creditNames(b); return creditNames(a).some((x) => B.includes(x)); };
