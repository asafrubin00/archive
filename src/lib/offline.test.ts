import { describe, expect, it } from 'vitest';
import { smaller } from './covers';
import { unreachable } from './online';
import { mergeTracks, partOf, split } from './trackCopy';
import type { Track } from './types';

const t = (id: string, release_id: string, title = id): Track => ({ id, release_id, title, links: {}, ext: {} });
describe('offline copy', () => {
  it('asks cover hosts for a smaller picture, and leaves other addresses alone', () => {
    expect(smaller('https://is1-ssl.mzstatic.com/image/thumb/a/b.tif/1200x1200bb.jpg')).toBe('https://is1-ssl.mzstatic.com/image/thumb/a/b.tif/400x400bb.jpg');
    expect(smaller('https://cdn-images.dzcdn.net/images/cover/0016/1000x1000-000000-80-0-0.jpg')).toBe('https://cdn-images.dzcdn.net/images/cover/0016/400x400-000000-80-0-0.jpg');
    expect(smaller('https://coverartarchive.org/release/1/2-500.jpg')).toBe('https://coverartarchive.org/release/1/2-500.jpg');
  });
  it('keeps all songs of an album in one part', () => {
    const parts = split([t('1', 'a'), t('2', 'b'), t('3', 'a')]);
    expect(parts[partOf('a')].filter((x) => x.release_id === 'a').map((x) => x.id)).toEqual(['1', '3']);
    expect(parts.flat()).toHaveLength(3);
  });
  it('puts newer songs over older ones', () => expect(mergeTracks([t('1', 'a', 'old'), t('2', 'a')], [t('1', 'a', 'new'), t('3', 'a')]).map((x) => x.title)).toEqual(['new', '2', '3']));
  it('tells no connection from a refusal', () => { expect(unreachable(new Error('TypeError: Failed to fetch'))).toBe(true); expect(unreachable(new Error('permission denied'))).toBe(false); });
});
