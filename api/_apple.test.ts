import { gzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { matchLibrary, readAlbums, sortDate, type AppleAlbumIn } from './_apple';
import { apple } from './apple';
import { albumKey, describe as show } from './_appleLibrary';

const REL = (id: string, title: string, artist_credit: string, type = 'Album') => ({ id, title, artist_credit, type });
const rels = [REL('a', 'Night Shift', 'Test Rapper'), REL('d', 'Night Shift (Deluxe)', 'Test Rapper', 'Deluxe'), REL('o', 'Night Shift', 'Other Person'), REL('s', 'Night Shift', 'Test Rapper', 'Stanfield'), REL('c', 'Pair Up', 'Test Rapper & Other Person', 'Collaboration')];
const trks = [{ id: 't1', release_id: 'a', title: 'Clocking In' }, { id: 't2', release_id: 'a', title: 'Break Room (feat. Guest)' }];
const by = (al: AppleAlbumIn[], aliases = [] as { name: string; aliases: string[] }[]) => Object.fromEntries(matchLibrary(al, rels, trks, aliases).map((r) => [r.id, r]));

describe('lining up the library', () => {
  it('finds the right release, adds up its songs, and leaves Stanfield alone', () => {
    const r = by([{ t: 'Night Shift', a: 'Test Rapper', s: [['Clocking In', 5, 1, 100], ['Break Room', 2, 0, 200]] }]);
    expect(Object.keys(r)).toEqual(['a']); expect(r.a).toMatchObject({ plays: 7, songs: 2, loved: 1, last_played: '1970-01-01T00:03:20.000Z', tracks: { t1: [5, 1, 100], t2: [2, 0, 200] } });
  });
  it('keeps the deluxe and other people’s albums apart', () => {
    const r = by([{ t: 'Night Shift (Deluxe)', a: 'Test Rapper', s: [['X', 3, 0, 0]] }, { t: 'Night Shift', a: 'Other Person', s: [['Y', 4, 0, 0]] }]);
    expect([r.d?.plays, r.o?.plays, r.a]).toEqual([3, 4, undefined]);
  });
  it('counts a single towards the album with that song, and lists what isn’t here', () => {
    const r = by([{ t: 'Clocking In - Single', a: 'Test Rapper', s: [['Clocking In', 6, 0, 0]] }, { t: 'Unheard Of', a: 'Nobody', s: [['Z', 1, 0, 0]] }]);
    expect(r.a).toMatchObject({ plays: 6, tracks: { t1: [6, 0, 0] } }); expect(Object.values(r).find((x) => !x.release_id)).toMatchObject({ title: 'Unheard Of', plays: 1 });
  });
  it('knows an artist by another name', () => { expect(by([{ t: 'Night Shift', a: 'T.R.', s: [['Q', 1, 0, 0]] }], [{ name: 'Test Rapper', aliases: ['T.R.'] }]).a?.plays).toBe(1); });
  it('recognises an album by its songs when the names are spelled differently', () => {
    const songs = ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven']; const extra = [REL('v', 'Vulture I', 'K. West'), REL('hits', 'Other Hits', 'Someone')];
    const tr = [...songs.map((title, i) => ({ id: `v${i}`, release_id: 'v', title })), ...songs.slice(0, 3).map((title, i) => ({ id: `h${i}`, release_id: 'hits', title }))];
    const run = (n: string[]) => matchLibrary([{ t: 'VULTURE 1', a: 'Ye', s: n.map((x) => [x, 1, 0, 0]) }], [...rels, ...extra], tr)[0];
    expect(run(songs)).toMatchObject({ id: 'v', plays: 7 }); expect(run(['One', 'Two', 'Eight', 'Nine', 'Ten']).release_id).toBeNull();
  });
  it('counts a project of yours only when nothing released has the name', () => { expect(matchLibrary([{ t: 'Fantasy', a: 'Test Rapper', s: [['Q', 2, 0, 0]] }], [REL('f', 'Fantasy', 'Test Rapper', 'Stanfield')], [])[0].id).toBe('f'); });
  it('reads stylised spellings as the same album', () => {
    const more = [REL('1', 'RICH $LAVE', 'Young Test'), REL('2', 'Dreams & Fears', 'A$AP Test'), REL('3', 'Loyal 2 the Test', 'Young Test'), REL('4', 'TRIF3CTA', 'Young Test'), REL('5', 'Only Tests', 'Young Test'), REL('6', 'Big Vol. 2 Tests', 'Young Test')];
    const id = (t: string, a = 'Young Test') => matchLibrary([{ t, a, s: [['Q', 1, 0, 0]] }], more, [])[0].release_id;
    expect([id('Rich Slave'), id('Dreams and Fears', 'ASAP Test'), id('Loyal to the Test'), id('Trifecta'), id('Only Tests [EP] '), id('Trifecta 3'), id('Big Vol. to Tests')]).toEqual(['1', '2', '3', '4', '5', null, null]);
  });
  it('follows a link made by hand, whatever else it could have matched', () => {
    const more = [...rels, { ...REL('z', 'Something Else', 'Nobody Here'), linked: [{ a: 'Test Rapper', t: 'Night Shift' }] }];
    const r = matchLibrary([{ t: 'Night Shift', a: 'Test Rapper', s: [['Clocking In', 5, 0, 0]] }, { t: 'Night Shift (Deluxe)', a: 'Test Rapper', s: [['X', 3, 0, 0]] }], more, trks);
    expect(r.map((x) => [x.id, x.plays])).toEqual([['z', 5], ['d', 3]]);
  });
  it('reads your exact date and the single mark from "sort as", and ignores anything else there', () => {
    expect(['20151231', 'L - 20150705', '20051232', 'L - 20150230', 'Bompilation', '2015', 'Best of 20151231', '', null].map(sortDate)).toEqual([{ d: '2015-12-31', e: 1 }, { d: '2015-07-05', e: 1, l: 1 }, {}, { l: 1 }, {}, {}, {}, {}, {}]);
    const s = [['One', 0, 0, 0]]; const [mine, apples] = readAlbums([{ t: 'A', a: 'B', d: '2016-02-02', z: '20150101', s }, { t: 'A', a: 'B', d: '2005-02-02', z: '20051232', s }]);
    expect([mine.d, mine.e, show(mine, true).date, apples.d, apples.e]).toEqual(['2015-01-01', 1, '2015-01-01', '2005-02-02', undefined]);
  });
  it('refuses the wrong shape', () => { for (const x of [null, {}, [{ t: 1 }], [{ t: 'a', a: 'b' }]]) expect(() => readAlbums(x)).toThrow(); });
});

describe('sending it', () => {
  it('reads IV as 4, and takes the only album with that name when it has no songs listed yet', () => {
    const more = [REL('h3', 'Tall Hats III', 'Test Rapper'), REL('h4', 'Tall Hats IV', 'Test Rapper'), REL('n', 'Slow Language 2', 'YSL'), REL('w', 'Testing', 'YSL')];
    const tr = ['h3', 'h4'].flatMap((id) => ['One', 'Two', 'Three', 'Four'].map((title, i) => ({ id: `${id}${i}`, release_id: id, title })));
    const run = (t: string, a: string) => matchLibrary([{ t, a, s: ['One', 'Two', 'Three', 'Four', 'Five'].map((x) => [x, 1, 0, 0]) }], [...rels, ...more], tr)[0].release_id;
    expect([run('Tall Hats 4', 'Test Rapper'), run('Slow Language 2', 'Slow Life'), run('Testing', 'Someone')]).toEqual(['h4', 'n', null]);
  });
  const ENV = { SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_x' }, CODE = `Bearer arc_${'x'.repeat(43)}`;
  type Row = Record<string, unknown>; let saved: Row[]; let calls: string[]; let scope: string; let files: Record<string, Buffer>; let linked: unknown;
  const send = (al: unknown, q = '', auth = CODE) => apple('POST', new URLSearchParams(q), { gz: gzipSync(JSON.stringify(al)).toString('base64') }, auth, ENV);
  const lib = (n: number) => [{ t: 'Night Shift', a: 'Test Rapper', s: Array.from({ length: n }, (_, i) => [`Song ${i}`, 1, 0, 0]) }];
  beforeEach(() => {
    saved = []; calls = []; scope = 'apple'; files = {}; linked = null;
    vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
      const u = new URL(input), t = u.pathname.split('/').pop()!, method = init.method ?? 'GET';
      if (u.pathname.startsWith('/auth/')) return Response.json({ id: 'me' });
      if (u.pathname.startsWith('/storage/')) {
        expect(new Headers(init.headers).get('apikey')).toBe('sb_secret_x');
        if (u.pathname.includes('/list/')) return Response.json(JSON.parse(String(init.body)).offset ? [] : Object.keys(files).filter((f) => f.startsWith('me/covers/')).map((f) => ({ name: f.slice(10), id: f })));
        const f = u.pathname.split('/object/apple/')[1];
        if (method === 'POST') { files[f] = Buffer.from(init.body as unknown as Uint8Array); return Response.json({}); }
        return files[f] ? new Response(new Uint8Array(files[f])) : Response.json({}, { status: 400 });
      }
      if (t === 'releases' && u.searchParams.get('id')) return Response.json(rels.filter((r) => `eq.${r.id}` === u.searchParams.get('id')).map((r) => ({ ...r, linked })));
      if (t === 'quick_codes') return Response.json(u.searchParams.get('scope') === `eq.${scope}` ? [{ owner: 'me' }] : []);
      if (method !== 'GET') calls.push(`${method} ${t}`);
      if (method === 'POST') { for (const r of JSON.parse(String(init.body)) as Row[]) { expect(r.owner).toBe('me'); saved = [...saved.filter((x) => x.id !== r.id), r]; } return new Response(null, { status: 201 }); }
      expect(u.searchParams.get('owner')).toBe('eq.me');
      if (method === 'DELETE') { const at = u.searchParams.get('synced_at')!.slice(3); saved = saved.filter((r) => String(r.synced_at) >= at); return new Response(null, { status: 204 }); }
      return Response.json(Number(u.searchParams.get('offset')) ? [] : t === 'releases' ? rels : t === 'tracks' ? trks : t === 'apple_music' ? saved : []);
    });
  });
  afterEach(() => vi.unstubAllGlobals());
  it('saves, and drops albums that have gone, touching nothing else', async () => {
    saved = [{ id: 'gone', songs: 1, synced_at: '2020-01-01' }];
    expect(await send(lib(3))).toMatchObject({ status: 200, json: { saved: true, plays: 3, matched: 1 } });
    expect(saved.map((r) => r.id)).toEqual(['a']); expect(calls).toEqual(['POST apple_music', 'DELETE apple_music']);
  });
  it('changes nothing on a trial, or when too little comes through', async () => {
    expect(await send(lib(3), 'try=1')).toMatchObject({ status: 200, json: { saved: false } });
    saved = [{ id: 'a', songs: 10, synced_at: '2020-01-01' }]; expect((await send(lib(3))).status).toBe(409); expect((await send([])).status).toBe(409); expect(calls).toEqual([]);
  });
  it('needs a code made for this, and a readable library', async () => {
    expect((await apple('POST', new URLSearchParams(), { gz: 'nope' }, CODE, ENV)).status).toBe(400); scope = 'quick'; expect((await send(lib(1))).status).toBe(401); expect(calls).toEqual([]);
  });
  const JPG = Buffer.from([0xff, 0xd8, 1, 2]);
  const read = async (q: Record<string, string>, auth = 'Bearer signed-in') => { const r = await apple('GET', new URLSearchParams(q), null, auth, ENV); return { status: r.status, ...(r.json as { albums?: { title: string; cover: boolean }[]; image?: string }) }; };
  it('keeps the library and its covers, and gives an album back to you but not to a code', async () => {
    const al = [...lib(3), { t: 'Somewhere $lse', a: 'Test Rapper', s: [['Q', 1, 0, 0]] }];
    const r = await send(al); expect(r.json).toMatchObject({ details: true, want: [[0, albumKey(al[0])], [1, albumKey(al[1])]] });
    const covers = async (x: unknown) => (await apple('POST', new URLSearchParams(), { covers: x }, CODE, ENV)).json;
    expect(await covers([[albumKey(al[0]), JPG.toString('base64')], ['../../up', JPG.toString('base64')], [albumKey(al[1]), Buffer.from('<svg>').toString('base64')]])).toEqual({ saved: 1 });
    expect((await send(al)).json).toMatchObject({ want: [[1, albumKey(al[1])]] });
    expect((await read({ release: 'a' })).albums).toMatchObject([{ title: 'Night Shift', cover: true }]);
    expect((await read({ release: 'c' })).albums).toEqual([]); linked = [{ a: 'Test Rapper', t: 'Somewhere $lse' }]; expect((await read({ release: 'c' })).albums).toMatchObject([{ title: 'Somewhere $lse', cover: false }]);
    expect((await read({ q: 'rapper somewhere sl' })).albums).toHaveLength(1);
    expect((await read({ cover: albumKey(al[0]) })).image).toBe(`data:image/jpeg;base64,${JPG.toString('base64')}`); expect((await read({ cover: '../library' })).status).toBe(404);
    expect((await read({ release: 'a' }, CODE)).status).toBe(401);
  });
  it('lists everything in short, with playlists, song search and several albums at once', async () => {
    const albums = [...lib(2), { t: 'Clocking In - Single', a: 'Test Rapper', s: [['Clocking In', 6, 0, 0]] }, { t: 'Unheard Of', a: 'Nobody', d: '2020-05-01', s: [['Zed', 1, 0, 0, 1, 1, 5, 'Guest']] }];
    await send({ albums, playlists: [{ n: 'Mix', s: [[2, 0], [0, 1], [9, 9]] }, { n: 'Empty', s: [] }] });
    const get = async (q: Record<string, string>) => (await apple('GET', new URLSearchParams(q), null, 'Bearer signed-in', ENV)).json;
    expect(await get({ list: '1' })).toMatchObject({ albums: [{ k: albumKey(albums[0]), r: 'a', n: 2, p: 2 }, { o: 'a', p: 6 }, { t: 'Unheard Of', d: '2020-05-01' }], playlists: [{ n: 'Mix', c: 2 }] });
    expect(await get({ playlist: '0' })).toMatchObject({ n: 'Mix', s: [{ t: 'Zed', a: 'Guest' }, { t: 'Song 1', a: 'Test Rapper' }] });
    expect(await get({ songs: 'guest zed' })).toMatchObject({ songs: [{ t: 'Zed', al: 'Unheard Of', k: albumKey(albums[2]) }] });
    expect(await get({ keys: [albums[0], albums[2]].map(albumKey).join(',') })).toMatchObject({ albums: [{ title: 'Night Shift' }, { title: 'Unheard Of' }] });
    expect((await apple('GET', new URLSearchParams({ list: '1' }), null, CODE, ENV)).status).toBe(401);
    await send(albums); expect(await get({ list: '1' })).toMatchObject({ playlists: [{ n: 'Mix' }] }); // an older Mac script sends none: keep what's there
  });
  it('puts songs in order, drops doubles, and copes with files that have no numbers', () => {
    const [al, own] = readAlbums([{ t: 'Two Discs', a: 'Test', d: '2020-05-01', x: 1, s: [['B1', 0, 0, 0, 2, 1, 1000, ''], ['A2', 0, 0, 0, 1, 2, 2000, 'Guest'], ['A1', 0, 0, 0, 1, 1, 0, ''], ['A1', 3, 0, 0, 1, 1, 0, '']] }, { t: 'Mine', a: 'Test', d: '2004-01-01', s: [['One', 0, 0, 0], ['Two', 0, 0, 0]] }]);
    expect(show(al, false)).toMatchObject({ date: '2020-05-01', year: 2020, partial: true, tracks: [{ disc: 1, number: 1, title: 'A1', ms: null }, { number: 2, title: 'A2', artist: 'Guest', ms: 2000 }, { disc: 2, number: 1, title: 'B1' }] });
    expect(show(own, true)).toMatchObject({ date: null, year: 2004, partial: false, tracks: [{ number: 1, title: 'One' }, { number: 2, title: 'Two' }] });
  });
});
