import { appleSearchArtists, deezerArtist, ext as api, mbLinks } from './sources';
import { norm } from './util';
import type { Artist } from './types';

export interface Photo { url: string; from: string }

/** Pictures of an artist, best source first: Spotify, Apple Music, then Deezer. `links` are pages found along the way. */
export async function artistPhotos(a: Artist): Promise<{ photos: Photo[]; links: Artist['links'] }> {
  const links: Artist['links'] = {};
  const quiet = <T,>(p: Promise<T>) => p.catch(() => null);
  const spotify = async (): Promise<Photo | null> => {
    let url = a.links.spotify;
    if (!url && a.ext.mbid) { url = (await quiet(mbLinks('artist', a.ext.mbid)))?.spotify; if (url && /\/artist\//.test(url)) links.spotify = url; }
    if (!url) return null;
    const r = await quiet(api<{ image?: string }>('spotifyart', 'artist', { url }));
    return r?.image ? { url: r.image, from: 'Spotify' } : null;
  };
  const apple = async (): Promise<Photo | null> => {
    let id = (a.ext.apple_id as number | undefined) ?? Number(a.links.apple?.match(/\/(\d+)(?:[/?#]|$)/)?.[1] || 0);
    if (!id) { const m = (await quiet(appleSearchArtists(a.name)))?.find((x) => norm(x.name) === norm(a.name)); if (m) { id = m.id; links.apple = m.url; } }
    if (!id) return null;
    const r = await quiet(api<{ image?: string }>('appleart', 'artist', { id }));
    return r?.image ? { url: r.image, from: 'Apple Music' } : null;
  };
  const deezer = async (): Promise<Photo | null> => { const d = await quiet(deezerArtist(a.name)); return d?.picture_xl && !/\/artist\/\//.test(d.picture_xl) ? { url: d.picture_xl, from: 'Deezer' } : null; };
  const photos = (await Promise.all([spotify(), apple(), deezer()])).filter(Boolean) as Photo[];
  return { photos, links };
}
