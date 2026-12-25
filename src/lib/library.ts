import { hasOwnTile, isStanfield } from './editions';
import type { Index } from './store';
import { RELEASE_TYPES, type Release } from './types';

/** Not out yet: dated after today, or only known to be from a later year. */
export const isUpcoming = (r: Release, today: string) => (r.date ? r.date > today : !!r.year && r.year > Number(today.slice(0, 4)));

const SAME = ['Other', 'Live', 'Deluxe', 'Greatest Hits'];
/** "Album" → "Albums", for a page or menu item holding all of them. Types you've made up keep the name you gave them. */
export const typePlural = (t: string) => (SAME.includes(t) || !RELEASE_TYPES.includes(t) ? t : `${t}s`);
export const typePath = (t: string) => `/library/type/${encodeURIComponent(t)}`;

/** The release types under Library in the sidebar, each with the number its page opens on (released, one per tile). */
export function libraryTypes(ix: Index, releases: Release[], today: string): [type: string, count: number][] {
  const n = new Map<string, number>();
  for (const r of releases) if (r.type && hasOwnTile(ix, r)) n.set(r.type, (n.get(r.type) ?? 0) + (isUpcoming(r, today) ? 0 : 1));
  const own = [...n.keys()].filter((t) => !RELEASE_TYPES.includes(t)).sort((a, b) => Number(isStanfield({ type: a })) - Number(isStanfield({ type: b })) || a.localeCompare(b));
  return [...RELEASE_TYPES.filter((t) => t !== 'Other'), ...own, 'Other'].filter((t) => n.has(t)).map((t) => [t, n.get(t)!]);
}
