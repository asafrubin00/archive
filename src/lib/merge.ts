import type { Store } from './store';
import type { Annotation, EntityType, List, Release, Track } from './types';
import { annId, norm, now } from './util';

/*
 * Merging duplicates: albums into one album, songs into one song, lists into one list.
 * Everything attached to the ones being merged away (songs, credits, ratings, reviews, list entries, critic scores,
 * labels) moves to the one you keep; anything the kept one already has wins, and gaps are filled from the others.
 */
type Get = () => Store;

const joinText = (a?: string | null, b?: string | null) => (a && b && a.trim() !== b.trim() ? `${a.trim()}\n\n${b.trim()}` : a || b || null);

async function mergeAnnotation(get: Get, type: EntityType, from: string, into: string) {
  const st = get(); const a = st.ix.ann.get(annId(type, from)); if (!a) return;
  const b = st.ix.ann.get(annId(type, into));
  const merged: Annotation = b
    ? { ...b, rating: b.rating ?? a.rating, favorite: b.favorite || a.favorite, review: joinText(b.review, a.review), notes: joinText(b.notes, a.notes), updated_at: now() }
    : { ...a, id: annId(type, into), entity_id: into, updated_at: now() };
  await st.upsert('annotations', [merged]);
  await st.remove('annotations', [a.id]);
}

async function moveListItems(get: Get, type: EntityType, from: string, into: string) {
  const st = get();
  const mine = st.data.list_items.filter((x) => x.entity_type === type && x.entity_id === from);
  const dup = mine.filter((x) => st.data.list_items.some((y) => y.list_id === x.list_id && y.entity_type === type && y.entity_id === into));
  await st.upsert('list_items', mine.filter((x) => !dup.includes(x)).map((x) => ({ ...x, entity_id: into })));
  if (dup.length) await st.remove('list_items', dup.map((x) => x.id));
}

async function moveCredits(get: Get, field: 'release_id' | 'track_id', from: string, into: string) {
  const st = get();
  const all = st.data.credits;
  const have = new Set(all.filter((c) => c[field] === into).map((c) => `${c.artist_id}|${c.role}`));
  const mine = all.filter((c) => c[field] === from);
  const dup = mine.filter((c) => have.has(`${c.artist_id}|${c.role}`));
  await st.upsert('credits', mine.filter((c) => !dup.includes(c)).map((c) => ({ ...c, [field]: into })));
  if (dup.length) await st.remove('credits', dup.map((c) => c.id));
}

export async function mergeTracks(get: Get, from: Track[], into: Track) {
  for (const t of from) {
    if (t.id === into.id) continue;
    await moveCredits(get, 'track_id', t.id, into.id);
    await mergeAnnotation(get, 'track', t.id, into.id);
    await moveListItems(get, 'track', t.id, into.id);
    const cur = get().ix.tracks.get(into.id) ?? into;
    await get().upsert('tracks', [{ ...cur, duration_ms: cur.duration_ms ?? t.duration_ms, links: { ...t.links, ...cur.links }, ext: { ...t.ext, ...cur.ext }, updated_at: now() }]);
    await get().remove('tracks', [t.id]);
  }
}

export async function mergeReleases(get: Get, from: Release[], into: Release) {
  const others = from.filter((r) => r.id !== into.id);
  await get().loadReleaseTracks([into.id, ...others.map((r) => r.id)]);
  for (const r of others) {
    // Songs: the same title is merged into the kept album's song; new ones move across
    const st = get();
    const keep = (st.ix.tracksByRelease.get(into.id) ?? []) as Track[];
    for (const t of (st.ix.tracksByRelease.get(r.id) ?? []) as Track[]) {
      const match = keep.find((k) => norm(k.title) === norm(t.title));
      if (match) await mergeTracks(get, [t], match);
      else await get().upsert('tracks', [{ ...t, release_id: into.id, updated_at: now() }]);
    }
    await moveCredits(get, 'release_id', r.id, into.id);
    await mergeAnnotation(get, 'release', r.id, into.id);
    await moveListItems(get, 'release', r.id, into.id);
    const s2 = get();
    const scores = s2.data.critic_scores.filter((c) => c.release_id === r.id);
    const haveSrc = new Set(s2.data.critic_scores.filter((c) => c.release_id === into.id).map((c) => c.source));
    await s2.upsert('critic_scores', scores.filter((c) => !haveSrc.has(c.source)).map((c) => ({ ...c, release_id: into.id })));
    const dropScores = scores.filter((c) => haveSrc.has(c.source)).map((c) => c.id);
    if (dropScores.length) await s2.remove('critic_scores', dropScores);
    const labs = s2.data.release_labels.filter((x) => x.release_id === r.id);
    const haveLab = new Set(s2.data.release_labels.filter((x) => x.release_id === into.id).map((x) => x.label_id));
    await s2.upsert('release_labels', labs.filter((x) => !haveLab.has(x.label_id)).map((x) => ({ ...x, release_id: into.id })));
    const dropLabs = labs.filter((x) => haveLab.has(x.label_id)).map((x) => x.id);
    if (dropLabs.length) await s2.remove('release_labels', dropLabs);
    // Fill gaps on the kept album and remember the other title
    const cur = get().ix.releases.get(into.id) ?? into;
    const also = [...new Set([...((cur.ext.also_titles as string[] | undefined) ?? []), ...(norm(r.title) !== norm(cur.title) ? [r.title] : [])])];
    await get().upsert('releases', [{ ...cur, artwork_url: cur.artwork_url ?? r.artwork_url, date: cur.date ?? r.date, year: cur.year ?? r.year, label: cur.label ?? r.label,
      links: { ...r.links, ...cur.links }, ext: { ...r.ext, ...cur.ext, ...(also.length ? { also_titles: also } : {}) }, updated_at: now() }]);
    await get().remove('releases', [r.id]);
  }
}

export async function mergeLists(get: Get, from: List[], into: List) {
  for (const l of from) {
    if (l.id === into.id) continue;
    const st = get();
    const mine = st.data.list_items.filter((x) => x.list_id === l.id).sort((a, b) => a.position - b.position);
    const target = st.data.list_items.filter((x) => x.list_id === into.id);
    const has = new Set(target.map((x) => `${x.entity_type}|${x.entity_id ?? x.label}`));
    let pos = target.reduce((m, x) => Math.max(m, x.position), 0);
    const move = mine.filter((x) => !has.has(`${x.entity_type}|${x.entity_id ?? x.label}`));
    await st.upsert('list_items', move.map((x) => ({ ...x, list_id: into.id, position: ++pos })));
    const gone = mine.filter((x) => !move.includes(x)).map((x) => x.id);
    if (gone.length) await st.remove('list_items', gone);
    // Folders that held the old list now hold the kept one
    const refs = get().data.list_items.filter((x) => x.entity_type === 'list' && x.entity_id === l.id);
    await get().upsert('list_items', refs.map((x) => ({ ...x, entity_id: into.id })));
    await get().remove('lists', [l.id]);
  }
}
