import { describe, expect, it } from 'vitest';
import { applePicture, artistPicture } from '../../api/ext';
import { arrange, moveBeside } from '../components/Sections';
import { coversOf, editionShow, hasOwnTile, isDeluxe, isEditionTitle, isStanfield, setEditionShow, unlinkEdition } from './editions';
import { linkToken, parseRich, plainRich } from './richText';
import type { Index } from './store';
import type { Release } from './types';

const rel = (id: string, type: string, ext: Release['ext'] = {}, art: string | null = `${id}.jpg`): Release => ({ id, title: id, type, source: 'manual', links: {}, ext, artwork_url: art });
const index = (...rs: Release[]) => {
  const editionsByRelease = new Map<string, Release[]>();
  for (const r of rs) if (r.ext.edition_of) editionsByRelease.set(r.ext.edition_of as string, [...(editionsByRelease.get(r.ext.edition_of as string) ?? []), r]);
  return { releases: new Map(rs.map((r) => [r.id, r])), editionsByRelease } as unknown as Index;
};

describe('reviews with links', () => {
  it('leaves an ordinary review exactly as it was', () => { const s = 'Great [live] album (2010).\n\n9/10 @ home'; expect(parseRich(s)).toEqual([{ text: s }]); expect(plainRich(s)).toBe(s); });
  it('reads links to pages here and to the web', () => {
    expect(parseRich('With [Kid Cudi](/artist/a1), see https://example.com/x_(y).')).toEqual([{ text: 'With ' }, { text: 'Kid Cudi', href: '/artist/a1' }, { text: ', see ' }, { text: 'https://example.com/x_(y)', href: 'https://example.com/x_(y)' }, { text: '.' }]);
  });
  it('keeps awkward names intact', () => { const n = 'A [b] \\ c]'; expect(parseRich(linkToken(n, 'https://x.com/a (b)'))).toEqual([{ text: n, href: 'https://x.com/a%20%28b%29' }]); });
  it('never makes a link out of a script address', () => { expect(parseRich('[x](javascript:alert(1)) [y](//evil.com)').some((s) => s.href)).toBe(false); });
});

describe('deluxe editions', () => {
  const o = rel('o', 'EP'); const d = rel('d', 'Deluxe', { edition_of: 'o' });
  it('switches between the three ways and back', () => {
    const within = setEditionShow(d, o, 'within'); const cat = setEditionShow(within, o, 'deluxe'); const own = setEditionShow(cat, o, 'own');
    expect([within, cat, own].map(editionShow)).toEqual(['within', 'deluxe', 'own']);
    expect(own.type).toBe('EP'); expect(setEditionShow(own, o, 'deluxe').type).toBe('Deluxe');
    expect(hasOwnTile(index(o, within), within)).toBe(false); expect(hasOwnTile(index(o, own), own)).toBe(true);
    for (const x of [within, cat, own]) expect(isDeluxe(index(o, x), x)).toBe(true);
    expect(hasOwnTile(index(o, d), unlinkEdition(within))).toBe(true);
  });
  it('flicks between covers from either side, skipping repeats and instrumentals', () => {
    const inst = { ...rel('i', 'Instrumental', { edition_of: 'o' }) }; const same = rel('s', 'Deluxe', { edition_of: 'o' }, 'o.jpg');
    const ix = index(o, d, inst, same);
    expect(coversOf(ix, o).map((c) => c.id)).toEqual(['o', 'd']); expect(coversOf(ix, d).map((c) => c.id)).toEqual(['d', 'o']);
  });
  it('spots a deluxe by its title', () => {
    const o2 = 'Food & Liquor II: The Great American Rap Album, Part 1';
    expect(isEditionTitle('Food & Liquor II: The Great American Rap Album Pt. 1 (Deluxe Edition)', o2)).toBe(true);
    expect(isEditionTitle('Night Bus (Deluxe)', 'Night Bus')).toBe(true);
    for (const [t, x] of [['Food & Liquor (Deluxe)', o2], ['Night Bus', 'Night Bus'], ['Night Bus 2 (Deluxe)', 'Night Bus']]) expect(isEditionTitle(t, x)).toBe(false);
  });
  it('knows a Stanfield project', () => { expect(['Stanfield', 'Stanfield Version', 'Album'].map((type) => isStanfield({ type }))).toEqual([true, true, false]); });
});

describe('section order', () => {
  it('moves and copes with sections that come and go', () => {
    expect(moveBeside(['a', 'b', 'c'], 'c', 'a', false)).toEqual(['c', 'a', 'b']); expect(moveBeside(['a', 'b', 'c'], 'a', 'b', true)).toEqual(['b', 'a', 'c']);
    expect(arrange(['a', 'x', 'b'], ['b', 'gone', 'a'])).toEqual(['b', 'a', 'x']); expect(arrange(['a', 'b'], null)).toEqual(['a', 'b']);
  });
});

describe('artist pictures', () => {
  it('only takes a real artist picture from Apple Music', () => {
    expect(applePicture('<meta property="og:image" content="https://is1-ssl.mzstatic.com/image/thumb/abc/pic.png/1200x630cw.png">')).toBe('https://is1-ssl.mzstatic.com/image/thumb/abc/pic.png/1000x1000cc.jpg');
    expect(applePicture('<meta property="og:image" content="https://music.apple.com/assets/meta/apple-music.png">')).toBeNull();
  });
  it('refuses any other address', async () => {
    for (const url of ['https://evil.com/artist/0123456789abc', 'https://open.spotify.com.evil.com/artist/0123456789abc', 'https://open.spotify.com/track/0123456789abc']) expect((await artistPicture('spotifyart', new URLSearchParams({ url }))).status).toBe(400);
    expect((await artistPicture('appleart', new URLSearchParams({ id: '1/../x' }))).status).toBe(400);
  });
});
