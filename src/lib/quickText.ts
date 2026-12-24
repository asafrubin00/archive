// Reading what was highlighted, for "Add to Archive". Used by the window and by api/_quick.ts.
import { norm } from './util.js';

export type Section = 'music' | 'movie' | 'tv' | 'game' | 'book';
/** What you can add by hand. The first word of each menu line in the shortcut, too. */
export const TYPES = ['Song', 'Album', 'EP', 'Mixtape', 'Collaboration', 'Artist', 'Book', 'Movie', 'TV', 'Game'] as const;
export type ManualType = (typeof TYPES)[number];
export interface Manual { type: ManualType; title: string; by: string; producer: string; year: string }
export const typeOf = (s: string) => TYPES.find((t) => t.toLowerCase() === s.trim().toLowerCase());
/** Who a thing is by, in its own word; null when there's nobody to name. */
export const MAKER: Record<ManualType, string | null> = { Song: 'Artists', Album: 'Artists', EP: 'Artists', Mixtape: 'Artists', Collaboration: 'Artists', Artist: null, Book: 'Authors', Movie: 'Director', TV: 'Creator', Game: 'Developer' };
export const isMusic = (t: ManualType) => MAKER[t] === 'Artists';

/** One title holds the other: a remix, a longer edition, or a name with its maker still on it. */
export const alike = (a: string, b: string) => { const x = norm(a), y = norm(b); return !!x && !!y && (x.includes(y) || y.includes(x)); };

const SITES: [RegExp, Section][] = [
  [/(^|\.)(albumoftheyear|rateyourmusic|pitchfork|genius|discogs|soundcloud|bandcamp|last|spotify|hotnewhiphop|hiphopdx|xxlmag|musicbrainz)\./, 'music'], [/^music\./, 'music'],
  [/(^|\.)(letterboxd)\./, 'movie'], [/(^|\.)(serializd|thetvdb)\./, 'tv'], [/(^|\.)(goodreads|storygraph|openlibrary|librarything|waterstones)\./, 'book'],
  [/(^|\.)(backloggd|steampowered|igdb|ign|eurogamer|kotaku|polygon|gamespot|howlongtobeat)\./, 'game'],
];
const SUBREDDITS: [RegExp, Section][] = [
  [/^(\w*heads|\w*music\w*|\w*hiphop\w*|rap|vinyl|mixtapes)$/i, 'music'], [/^(movies|truefilm|letterboxd|film)$/i, 'movie'], [/^(television|tvsuggestions)$/i, 'tv'], [/^(books|suggestmeabook|\w*lit)$/i, 'book'], [/^(games|gaming|\w*games|steam|ps5|nintendoswitch|xboxseriesx)$/i, 'game'],
];
/** What the page is about, going by the site, to put those results first. */
export function sectionOf(url?: string): Section | undefined {
  try {
    const u = new URL(url!); const h = u.hostname.replace(/^www\./, '');
    const sub = /(^|\.)reddit\.com$/.test(h) && u.pathname.match(/^\/r\/(\w+)/)?.[1];
    return sub ? SUBREDDITS.find(([re]) => re.test(sub))?.[1] : SITES.find(([re]) => re.test(h))?.[1];
  } catch { return undefined; }
}

/** Brackets holding nothing but words like these: [FRESH ALBUM], (Official Video) */
const NOISE = /\s*[([]\s*(?:(?:fresh|new|official|original|content|discussion|review|explicit|leak|throwback|video|audio|lyrics?|visuali[sz]er|music|stream|premiere|album|ep|mixtape|single|song|first|impressions|thread|hd|4k)\b[\s:/,&-]*)+[)\]]\s*/gi;
const PROD = [/\s*[([]\s*prod(?:uced)?\b\.?\s*(?:by\b)?\s*[:.]?\s*([^)\]]+)[)\]]/i, /[\s,|–—-]+prod(?:uced by\b|\. ?by\b| by\b|[.:])\s*(.+)$/i];
const FEAT = /\s*(?:[([]\s*(?:feat|ft|featuring)\b\.?\s*([^)\]]+)[)\]]|\s(?:feat\.|ft\.|featuring)\s+(.+?)(?=\s[–—-]\s|$))/i;

/** Tags like [FRESH] and [prod: Eminem] taken off, and what they said. */
function untag(raw: string): { s: string; producer: string; kind?: ManualType } {
  let s = raw.replace(/\s+/g, ' ').trim(); let producer = '';
  for (const re of PROD) { const m = s.match(re); if (m) { producer = m[1].trim(); s = s.replace(re, ' ').trim(); break; } }
  const tags = (s.match(NOISE) ?? []).join(' '); const plain = s.replace(NOISE, ' ').replace(/\s+/g, ' ').trim();
  const kind = /\balbum\b/i.test(tags) ? 'Album' : /\bep\b/i.test(tags) ? 'EP' : /\bmixtape\b/i.test(tags) ? 'Mixtape' : /\b(fresh|official|audio|video|single|song|lyrics?)\b/i.test(tags) || producer ? 'Song' : undefined;
  return { s: plain || s, producer, kind };
}

/** Tidies highlighted text: tags, quotes, line breaks, a "(1995)" on the end, and "Dune by Frank Herbert" or "Nas - Illmatic" into two halves. */
export function readQuery(raw: string): { text: string; title: string; by: string; year: number | null } {
  let s = untag(raw).s.replace(FEAT, ' ').replace(/[“”"«»*_]/g, ' ').replace(/(^|\s)['‘]|['’](\s|$)/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140);
  const y = s.match(/[\s,]*[([]?\b(1[89]\d\d|20\d\d)[)\]]\s*$/); const year = y ? Number(y[1]) : null;
  if (y) s = s.slice(0, y.index).trim();
  s = s.replace(/^[\s.,;:!?–—-]+|[\s,;:–—-]+$/g, '').replace(/(?<=\w{3})\.$/, '');
  // "the new album from Griselda" is about Griselda
  s = s.replace(/^(?:the |an? |his |her |their )?(?:new |latest |debut |upcoming |first |second )*(?:album|mixtape|ep|song|single|film|movie|book|novel|memoir|game|show|series),? (?:called|titled|from|by) (?=\S)/i, '');
  // "Griselda's new album" too, but not "Schindler's List"
  s = s.replace(/^(.{2,}?)['’]s? (?:new|latest|debut|upcoming|first|second|next|last) (?:album|mixtape|ep|song|single|film|movie|book|novel|memoir|game|show|series)$/i, '$1');
  const m = s.match(/^(.{2,}?)\s+by\s+(.{2,})$/i); if (m) return { text: `${m[1]} ${m[2]}`, title: m[1], by: m[2], year };
  const d = s.match(/^(.+?)\s+[–—-]\s+(.+)$/);
  return d ? { text: `${d[1]} ${d[2]}`, title: d[2], by: d[1], year } : { text: s, title: s, by: '', year };
}

/** A starting point for adding it by hand. */
export function guess(raw: string, url?: string): Manual {
  const { s, producer, kind } = untag(raw); const about = sectionOf(url); const q = readQuery(raw);
  const music = about === 'music' || (!about && !!kind); const dash = / [–—-] /.test(s);
  const type: ManualType = about && about !== 'music' ? ({ movie: 'Movie', tv: 'TV', game: 'Game', book: 'Book' } as const)[about] : kind ?? (music && dash ? 'Song' : 'Album');
  // Only music is written "who - what"
  const swap = dash && !isMusic(type); const title = swap && q.by ? `${q.by} - ${q.title}` : q.title;
  // A song's guests stay in its title, where the app reads them
  const f = type === 'Song' ? s.match(FEAT) : null; const guests = (f?.[1] ?? f?.[2] ?? '').trim();
  const by = swap ? '' : isMusic(type) ? q.by.split(/\s*(?:&|\s[x×]\s)\s*/i).filter(Boolean).join(', ') : q.by;
  return { type, title: guests ? `${title} (feat. ${guests})` : title, by, producer: isMusic(type) ? producer : '', year: q.year ? String(q.year) : '' };
}
