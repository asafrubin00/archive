import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyOffsite } from './_offsite';

/** Tiny stand-ins for Supabase Storage and Google, holding made-up files. */
function world(images: string[], stored: string[], swapStatus = 200, pictures: string[] = []) {
  const files: Record<string, string[]> = { images, 'mc-pictures': pictures };
  const bucket = new Map(stored.map((n) => [n, 'old']));
  vi.stubGlobal('fetch', async (u: string, init: RequestInit = {}) => {
    const url = new URL(u);
    if (url.host === 'sts.googleapis.com') return new Response(JSON.stringify({ access_token: 'short-lived' }), { status: swapStatus });
    if (url.pathname.startsWith('/storage/v1/object/list/')) {
      const held = files[url.pathname.split('/').pop()!];
      const { prefix, offset } = JSON.parse(String(init.body));
      const at = prefix ? `${prefix}/` : '';
      const names = [...new Set(held.filter((i) => i.startsWith(at)).map((i) => i.slice(at.length).split('/')[0]))].slice(offset, offset + 1000);
      return Response.json(names.map((name) => ({ name, id: held.includes(at + name) ? 'x' : null })));
    }
    if (url.host === 'sb.test') return new Response(decodeURIComponent(url.pathname.split(/\/object\/(?:images|mc-pictures)\//)[1]), { headers: { 'content-type': 'image/jpeg' } });
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer short-lived');
    if (init.method === 'POST') {
      const name = url.searchParams.get('name')!;
      if (bucket.has(name)) return new Response('exists', { status: 412 });
      bucket.set(name, new TextDecoder().decode(init.body as Uint8Array));
      return Response.json({});
    }
    const names = [...bucket.keys()].filter((n) => n.startsWith(url.searchParams.get('prefix')!)); const from = Number(url.searchParams.get('pageToken') ?? 0);
    return Response.json({ items: names.slice(from, from + 2).map((name) => ({ name })), nextPageToken: names.length > from + 2 ? String(from + 2) : undefined });
  });
  return bucket;
}
const base = { url: 'https://sb.test', h: { apikey: 'k' }, gz: new TextEncoder().encode('data'), oidc: 'jwt', bucket: 'b', identity: '//iam', now: new Date('2026-12-23T03:30:05Z') };

describe('second backup copy', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('saves the data and copies only images it does not have yet', async () => {
    const images = ['u/covers/a.jpg', 'u/covers/b c.jpg', 'u/covers/c.jpg', 'u/covers/d.jpg', 'top.jpg'];
    const b = world(images, ['images/u/covers/a.jpg', 'images/u/covers/c.jpg', 'images/u/covers/d.jpg']);
    expect(await copyOffsite(base)).toEqual({ saved: 'data/archive-2026-12-23T033005Z.json.gz', images: 5, newImages: 2, pictures: 0, newPictures: 0 });
    expect(b.get('data/archive-2026-12-23T033005Z.json.gz')).toBe('data');
    expect(b.get('images/u/covers/b c.jpg')).toBe('u/covers/b c.jpg');
    expect(b.get('images/u/covers/a.jpg')).toBe('old');
    expect((await copyOffsite({ ...base, now: new Date('2026-12-24T03:30:05Z') })).newImages).toBe(0);
  });

  it("copies Mission Control's pictures once, apart from the images", async () => {
    const b = world(['u/1'], ['mc-pictures/u/1'], 200, ['u/1', 'u/2']);
    expect(await copyOffsite(base)).toMatchObject({ images: 1, newImages: 1, pictures: 2, newPictures: 1 });
    expect(b.get('mc-pictures/u/2')).toBe('u/2');
    expect(b.get('mc-pictures/u/1')).toBe('old');
    expect(b.get('images/u/1')).toBe('u/1');
  });

  it('copies more than one page of images', async () => {
    const b = world(Array.from({ length: 1203 }, (_, i) => `u/${i}.jpg`), []);
    expect((await copyOffsite(base)).newImages).toBe(1203);
    expect(b.size).toBe(1204);
  });

  it('says so when Google refuses or there is no identity', async () => {
    world([], [], 403);
    await expect(copyOffsite(base)).rejects.toThrow('Signing in to Google: 403');
    await expect(copyOffsite({ ...base, oidc: undefined })).rejects.toThrow('No Vercel identity');
  });
});
