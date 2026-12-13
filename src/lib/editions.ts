import { adapter } from './db';
import type { Index, Store } from './store';
import type { Release, Track } from './types';
import { norm, now } from './util';

/*
 * Deluxe and other editions. An edition can be linked to its original album (ext.edition_of) and shown one of two ways:
 *   folded   — no tile of its own; its extra songs appear on the original's page ("Deluxe edition (+3 songs)")
 *   separate — its own tile, as before
 * Default: folded when it adds 5 songs or fewer, or it's an instrumental version; separate for bigger expansions.
 */
const EDITION_WORDS = 'deluxe|expanded|edition|instrumentals?|bonus|anniversary|remaster(?:ed)?|reloaded|complete|extended|platinum|special|director.?s cut|repack';
const EDITION_RE = new RegExp(`\\b(${EDITION_WORDS})\\b`, 'i');
const FOLD_LIMIT = 5;

/** "Album (Deluxe Edition)" → "album"; "Album - Expanded" → "album" */
export function baseTitle(t: string) {
  return norm(t.replace(new RegExp(`\\s*[([][^)\\]]*(${EDITION_WORDS})[^)\\]]*[)\\]]`, 'gi'), '').replace(new RegExp(`\\s+[-–:]\\s+[^-–:]*(${EDITION_WORDS}).*$`, 'i'), ''));
}
export const isInstrumental = (r: Release) => /instrumental/i.test(r.title) || /instrumental/i.test(r.type);
export const looksLikeEdition = (r: Release) => r.type === 'Deluxe' || EDITION_RE.test(r.title);
export const editionOf = (r: Release) => (r.ext.edition_of as string | undefined) ?? null;
export const editionMode = (r: Release) => ((r.ext.edition_mode as string | undefined) === 'separate' ? 'separate' : 'folded');

/** False for an edition folded into its original: it doesn't get a tile in the Library or on artist pages. */
export function hasOwnTile(ix: Index, r: Release) {
  const o = editionOf(r);
  return !o || editionMode(r) === 'separate' || !ix.releases.has(o);
}

/** Editions linked to this album. */
export function editionsOf(ix: Index, releases: Release[], id: string) {
  return releases.filter((r) => editionOf(r) === id && ix.releases.has(r.id));
}

/** The likely original: same artist, same title once "(Deluxe…)" etc. is taken off, and not itself an edition. */
export function findOriginal(releases: Release[], r: Release): Release | undefined {
  const b = baseTitle(r.title); const a = norm(r.artist_credit ?? '');
  const c = releases.filter((x) => x.id !== r.id && !looksLikeEdition(x) && norm(x.artist_credit ?? '') === a && baseTitle(x.title) === b);
  return c.sort((x, y) => (x.date ?? `${x.year ?? 9999}`).localeCompare(y.date ?? `${y.year ?? 9999}`))[0];
}

/** Songs on the edition that aren't on the original (by title). */
export function extraSongs(edition: Track[], original: Track[]) {
  const have = new Set(original.map((t) => norm(t.title)));
  return edition.filter((t) => !have.has(norm(t.title)));
}

/** Links every unlinked edition in the library to its original and picks folded or separate. Returns how many. */
export async function linkEditions(get: () => Store) {
  const st = get();
  const todo = st.data.releases.filter((r) => looksLikeEdition(r) && !editionOf(r) && !r.ext.edition_checked)
    .map((r) => ({ r, o: findOriginal(st.data.releases, r) }));
  const pairs = todo.filter((x) => x.o) as { r: Release; o: Release }[];
  const tracks = pairs.length ? await adapter.tracksForReleases([...new Set(pairs.flatMap((p) => [p.r.id, p.o.id]))]) : [];
  const by = new Map<string, Track[]>(); for (const t of tracks) if (t.release_id) (by.get(t.release_id) ?? by.set(t.release_id, []).get(t.release_id)!).push(t);
  const rows: Release[] = todo.map(({ r, o }) => {
    if (!o) return { ...r, ext: { ...r.ext, edition_checked: now() }, updated_at: now() };
    const extra = extraSongs(by.get(r.id) ?? [], by.get(o.id) ?? []);
    const fold = isInstrumental(r) || extra.length <= FOLD_LIMIT;
    return { ...r, ext: { ...r.ext, edition_of: o.id, edition_mode: fold ? 'folded' : 'separate', edition_checked: now() }, updated_at: now() };
  });
  if (rows.length) await st.upsert('releases', rows);
  return { linked: pairs.length, folded: rows.filter((r) => r.ext.edition_mode === 'folded').length, unmatched: todo.length - pairs.length };
}
