import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fit, pattern, readQuery, sectionOf } from './_quick';
import { quick } from './quick';
import { alike, guess } from '../src/lib/quickText';

const OWNER = 'owner-1', CODE = `arc_${'x'.repeat(43)}`;
const ENV = { SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'anon', SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_x', TMDB_TOKEN: 'k' };
type Row = Record<string, unknown>;
let db: Record<string, Row[]>; let down: string[]; let ownerless: string[];

/** A small stand-in for the database and the sites, with made-up entries. */
const ARTIST = { id: 9, name: 'Test Rapper', link: 'https://www.deezer.com/artist/9', nb_fan: 5000 };
const ALBUM = { id: 100, title: 'Night Shift', artist: ARTIST, release_date: '2024-03-01', record_type: 'album', fans: 4000, link: 'https://www.deezer.com/album/100', cover_xl: 'https://a.test/x.jpg' };
const SONG = { id: 200, title: 'Clocking In', rank: 700000, artist: ARTIST, album: { id: 100, title: 'Night Shift' } };
const FILM = { id: 1, media_type: 'movie', title: 'Night Shift', release_date: '1982-07-30', vote_count: 900, poster_path: '/p.jpg' };
const BOOK = { key: '/works/OL5W', title: 'Night Shift', author_name: ['Stephen King'], author_key: ['OL1A'], first_publish_year: 1978, edition_count: 90, language: ['eng'], cover_i: 7 };
function site(u: URL): unknown {
  if (u.host === 'api.deezer.com') {
    const [a, b] = u.pathname.slice(1).split('/');
    if (a === 'search') return { data: { artist: [ARTIST], album: [ALBUM, { ...ALBUM, id: 101, title: 'Night Shift (Clean)' }], track: [SONG] }[b] };
    const hit = { artist: ARTIST, album: ALBUM, track: SONG }[a]; return hit && String(hit.id) === b ? hit : { error: { code: 800 } };
  }
  if (u.host === 'musicbrainz.org') return { 'release-groups': [{ id: '11111111-1111-1111-1111-111111111111', title: 'Night Shift', 'primary-type': 'Album', 'artist-credit': [{ name: 'Test Rapper' }] }] };
  if (u.host === 'api.themoviedb.org') return u.pathname.includes('search') ? { results: [FILM, { id: 2, media_type: 'person', name: 'Night Shift' }] } : { ...FILM, credits: { crew: [{ name: 'Ron Howard', job: 'Director' }] } };
  if (u.host === 'store.steampowered.com') return { items: [] };
  if (u.host === 'openlibrary.org') return { docs: [BOOK] };
  throw new Error(`Unexpected site ${u.host}`);
}
function matches(r: Row, col: string, cond: string): boolean {
  const v = col.startsWith('ext->>') ? (r.ext as Row | undefined)?.[col.slice(6)] : r[col];
  const [op, ...rest] = cond.split('.'); const arg = rest.join('.').replace(/^"|"$/g, '');
  if (op === 'eq') return String(v) === arg;
  if (op === 'ilike') return new RegExp(`^${arg.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i').test(String(v ?? ''));
  if (op === 'in') return arg.replace(/^\(|\)$/g, '').split(',').map((x) => x.replace(/"/g, '')).includes(String(v));
  if (op === 'cs') return JSON.stringify(v ?? []).includes(arg.replace(/[{}]/g, ''));
  throw new Error(`Unknown test ${op}`);
}
beforeEach(() => {
  down = []; ownerless = [];
  db = { quick_codes: [], artists: [], releases: [], tracks: [], credits: [], lists: [{ id: 'l1', owner: OWNER, name: 'Albums to check out' }], list_items: [{ id: 'i1', owner: OWNER, list_id: 'l1', position: 4 }], md_items: [], bk_books: [], bk_authors: [], bk_book_authors: [], bk_cache: [] };
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const u = new URL(input);
    if (u.host !== 'sb.test') return down.includes(u.host) ? new Response('no', { status: 500 }) : Response.json(site(u));
    if (u.pathname === '/auth/v1/user') return (init.headers as Record<string, string>).Authorization === 'Bearer signed-in' ? Response.json({ id: OWNER }) : new Response('', { status: 401 });
    const t = u.pathname.split('/').pop()!; const method = init.method ?? 'GET';
    if (method === 'POST') { for (const r of JSON.parse(String(init.body))) { if (r.owner !== OWNER) ownerless.push(t); db[t].push(r); } return new Response(null, { status: 201 }); }
    if (t !== 'quick_codes' && u.searchParams.get('owner') !== `eq.${OWNER}`) ownerless.push(t);
    const or = u.searchParams.get('or'); const parts = or ? or.slice(1, -1).match(/(?:[^,("{]|"[^"]*"|\([^)]*\)|\{[^}]*\})+/g)! : null;
    const test = (r: Row, c: string) => { const i = c.indexOf('.'); return matches(r, c.slice(0, i), c.slice(i + 1)); };
    let rows = db[t].filter((r) => [...u.searchParams].every(([k, v]) => ['select', 'or', 'order', 'limit'].includes(k) || matches(r, k, v)) && (!parts || parts.some((c) => test(r, c))));
    if (method === 'PATCH') { rows.forEach((r) => Object.assign(r, JSON.parse(String(init.body)))); return new Response(null, { status: 204 }); }
    if (u.searchParams.get('order') === 'position.desc') rows = [...rows].sort((a, b) => Number(b.position) - Number(a.position));
    return Response.json(rows);
  });
});
afterEach(() => { expect(ownerless).toEqual([]); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const find = async (q: string, u = '') => (await quick('GET', new URLSearchParams({ q, u }), null, 'Bearer signed-in', ENV)).json as { results: { key: string; label: string; have?: string }[]; failed: string[]; menu: string[] };
const put = async (key: unknown, auth = 'Bearer signed-in') => { const r = await quick('POST', new URLSearchParams(), { key }, auth, ENV); return { status: r.status, ...(r.json as { message?: string; already?: boolean; error?: string }) }; };

describe('reading what was highlighted', () => {
  it('drops quotes, years and "by"', () => {
    expect(readQuery('“Heat” (1995)')).toMatchObject({ text: 'Heat', year: 1995 });
    expect(readQuery('Dune by Frank Herbert.')).toMatchObject({ text: 'Dune Frank Herbert', title: 'Dune', by: 'Frank Herbert' });
    expect(readQuery('  Schindler’s\n List, ')).toMatchObject({ text: 'Schindler’s List', year: null });
    expect(readQuery('Mr. & Mrs. Smith').text).toBe('Mr. & Mrs. Smith');
  });
  it('drops the words around a name', () => { expect(readQuery('the new album from Griselda').text).toBe('Griselda'); expect(readQuery('Griselda’s new album').text).toBe('Griselda'); expect(readQuery("The Weeknd's latest single").text).toBe('The Weeknd'); expect(readQuery("Schindler's List").text).toBe("Schindler's List"); expect(readQuery('The Book Thief').text).toBe('The Book Thief'); });
  it('drops tags and splits "who - what"', () => {
    expect(readQuery('Kurupt & Hus KingPin - Caviar Kings [prod: Eminem]')).toMatchObject({ text: 'Kurupt & Hus KingPin Caviar Kings', title: 'Caviar Kings', by: 'Kurupt & Hus KingPin' });
    expect(readQuery('[FRESH] Nas - Illmatic (1994)')).toMatchObject({ text: 'Nas Illmatic', year: 1994 });
    expect(readQuery('[FRESH VIDEO] Test Rapper ft. Someone - Loud')).toMatchObject({ title: 'Loud', by: 'Test Rapper' });
    expect(readQuery('Spider-Man').text).toBe('Spider-Man'); expect(readQuery('Self Portrait [New Morning]').text).toBe('Self Portrait [New Morning]');
  });
  it('fills in the form', () => {
    const r = 'https://www.reddit.com/r/hiphopheads/'; const g = guess('Kurupt & Hus KingPin - Caviar Kings [prod: Eminem]', r);
    expect(g).toEqual({ type: 'Song', title: 'Caviar Kings', by: 'Kurupt, Hus KingPin', producer: 'Eminem', year: '' });
    expect(guess('Rapper - Loud (feat. Bob) (prod. by The Alchemist)', r)).toMatchObject({ title: 'Loud (feat. Bob)', by: 'Rapper', producer: 'The Alchemist' });
    expect(guess('[FRESH ALBUM] Boldy James - Token of Appreciation')).toMatchObject({ type: 'Album', title: 'Token of Appreciation', by: 'Boldy James' });
    expect(guess('Mission: Impossible - Fallout (2018)', 'https://letterboxd.com/x')).toEqual({ type: 'Movie', title: 'Mission: Impossible - Fallout', by: '', producer: '', year: '2018' });
    expect(guess('Dune by Frank Herbert', 'https://www.goodreads.com/x')).toMatchObject({ type: 'Book', title: 'Dune', by: 'Frank Herbert' });
  });
  it('tells a near miss from the thing itself', () => { expect(alike('Kingpins Theory', 'Caviar Kings')).toBe(false); expect(alike('Illmatic XX', 'illmatic')).toBe(true); expect(alike('', 'x')).toBe(false); });
  it('keeps titles that are a year', () => { expect(readQuery('1984').text).toBe('1984'); });
  it('knows what some sites are about', () => { expect(sectionOf('https://letterboxd.com/film/heat/')).toBe('movie'); expect(sectionOf('https://www.albumoftheyear.org/x')).toBe('music'); expect(sectionOf('https://www.ft.com')).toBeUndefined(); expect(sectionOf('nonsense')).toBeUndefined(); });
  it('makes patterns the database can take', () => { expect(pattern('Beyoncé')).toBe('beyonc*'); expect(pattern('a,b(c)"')).toBe('a*b*c*'); expect(pattern('君の名は')).toBeNull(); });
  it('prefers the right maker and year', () => {
    const h = { section: 'movie' as const, pop: 0.5 };
    expect(fit(readQuery('Heat (1995)'), { ...h, title: 'Heat', year: 1995 })).toBeGreaterThan(fit(readQuery('Heat (1995)'), { ...h, title: 'Heat', year: 2013 }));
    const d = { section: 'book' as const, pop: 0.5, title: 'Dune', year: null };
    expect(fit(readQuery('Dune by Frank Herbert'), { ...d, by: 'Frank Herbert' })).toBeGreaterThan(fit(readQuery('Dune by Frank Herbert'), { ...d, by: 'Someone Else' }));
  });
});

describe('quick add', () => {
  it('finds every kind, once each, and puts the page’s own kind first', async () => {
    const r = await find('Night Shift'); const keys = r.results.map((x) => x.key);
    expect(r.menu).toEqual([...r.results.map((x) => x.label), '✎ Search for something else']); expect(new Set(r.menu).size).toBe(r.menu.length);
    expect(keys).toEqual(expect.arrayContaining(['album:100', 'movie:1', 'book:OL5W'])); expect(keys.some((k) => k.startsWith('mb:'))).toBe(false);
    expect((await find('Night Shift', 'https://www.goodreads.com/book/1')).results[0].key).toBe('book:OL5W');
    expect((await find('Night Shift', 'https://letterboxd.com/film/x')).results[0].key).toBe('movie:1');
  });
  it('still answers when a site is down', async () => { down = ['api.deezer.com']; const r = await find('Night Shift'); expect(r.failed).toEqual(['Music']); expect(r.results.length).toBeGreaterThan(1); });

  it('adds an album with its artist and the check-out list, and only once', async () => {
    expect(await put('album:100')).toMatchObject({ status: 200, message: 'Added “Night Shift” by Test Rapper to your library and Albums to check out' });
    expect(db.releases[0]).toMatchObject({ title: 'Night Shift', type: 'Album', date: '2024-03-01', year: 2024, artist_credit: 'Test Rapper', links: { deezer: 'https://www.deezer.com/album/100' } });
    expect(db.credits[0]).toMatchObject({ artist_id: db.artists[0].id, release_id: db.releases[0].id, role: 'primary' });
    expect(db.list_items.at(-1)).toMatchObject({ list_id: 'l1', entity_id: db.releases[0].id, position: 5 });
    expect(await put('album:100')).toMatchObject({ already: true }); expect(await put('song:200')).toMatchObject({ already: true }); expect(db.releases).toHaveLength(1);
    expect((await find('Night Shift')).results.find((x) => x.key === 'album:100')?.have).toBe('in your library');
  });
  it('adds a song’s album, and says so', async () => { expect((await put('song:200')).message).toContain('the album with “Clocking In”'); });
  it('uses artists you already have, by name or alias', async () => {
    db.artists.push({ id: 'a1', owner: OWNER, name: 'T. Rapper', aliases: ['Test Rapper'], ext: {} });
    await put('album:100'); expect(db.artists).toHaveLength(1); expect(db.credits[0].artist_id).toBe('a1');
    expect(await put('artist:9')).toMatchObject({ already: true });
  });
  it('knows an album from your spreadsheet that has no links', async () => { db.releases.push({ id: 'r1', owner: OWNER, title: 'Night shift', artist_credit: 'Test Rapper & Friend', ext: {} }); expect(await put('album:100')).toMatchObject({ already: true }); });

  it('adds a film to the watchlist with its details', async () => {
    expect(await put('movie:1')).toMatchObject({ message: 'Added “Night Shift” (1982) to your Watchlist' });
    expect(db.md_items[0]).toMatchObject({ kind: 'movie', status: 'Watchlist', year: 1982, creator: 'Ron Howard', ext: { tmdb_id: 1 } }); expect((db.md_items[0].ext as Row).fetched_at).toBeTruthy();
  });
  it('never changes something you’ve seen, but gives a status to one without', async () => {
    db.md_items.push({ id: 'm1', owner: OWNER, kind: 'movie', title: 'Night Shift', year: 1982, status: 'Watched', ext: { tmdb_id: 1 } });
    expect(await put('movie:1')).toMatchObject({ already: true, message: "“Night Shift” (1982) is already in your Archive: Watched" }); expect(db.md_items[0].status).toBe('Watched');
    db.md_items[0].status = null; expect((await put('movie:1')).message).toContain('Now on your Watchlist'); expect(db.md_items[0].status).toBe('Watchlist'); expect(db.md_items).toHaveLength(1);
  });
  it('treats a remake as a different film', async () => { db.md_items.push({ id: 'm1', owner: OWNER, kind: 'movie', title: 'Night Shift', year: 2020, status: 'Watched', ext: { tmdb_id: 77 } }); expect((await put('movie:1')).already).toBeUndefined(); expect(db.md_items).toHaveLength(2); });

  it('adds a book with its author, in the shape the Books app uses', async () => {
    expect(await put('book:OL5W')).toMatchObject({ message: 'Added “Night Shift” by Stephen King to your books, unread' });
    expect(db.bk_books[0]).toMatchObject({ status: 'unread', pub_year: 1978, ol_work_id: '/works/OL5W', language: 'English' }); expect(db.bk_authors[0]).toMatchObject({ name: 'Stephen King', sort_name: 'King, Stephen' });
    expect(db.bk_book_authors[0]).toMatchObject({ book_id: db.bk_books[0].id, author_id: db.bk_authors[0].id }); expect(await put('book:OL5W')).toMatchObject({ already: true });
  });
  it('doesn’t mix up two books with one title', async () => {
    db.bk_books.push({ id: 'b1', owner: OWNER, title: 'Night Shift', status: 'finished' }); db.bk_authors.push({ id: 'p1', owner: OWNER, name: 'Someone Else' }); db.bk_book_authors.push({ id: 'x', owner: OWNER, book_id: 'b1', author_id: 'p1' });
    expect((await put('book:OL5W')).already).toBeUndefined(); expect(db.bk_books).toHaveLength(2);
  });
});

describe('adding it yourself', () => {
  const own = async (body: unknown, auth = 'Bearer signed-in') => { const r = await quick('POST', new URLSearchParams(), body, auth, ENV); return { status: r.status, ...(r.json as Row) } as Row; };
  const SONG_ = { type: 'Song', title: 'Caviar Kings', by: 'Kurupt, Hus KingPin', producer: 'Eminem', year: '' };
  it('adds a song with both artists and its producer, once, and can be undone', async () => {
    db.artists.push({ id: 'k', owner: OWNER, name: 'Kurupt', aliases: [], is_producer: false }, { id: 'e', owner: OWNER, name: 'Eminem', aliases: [], is_producer: false });
    const r = await own(SONG_); expect(r).toMatchObject({ status: 200, message: 'Added “Caviar Kings” by Kurupt & Hus KingPin to your library and Albums to check out' });
    expect(db.releases[0]).toMatchObject({ title: 'Caviar Kings', type: 'Single', artist_credit: 'Kurupt & Hus KingPin', source: 'manual' }); expect(db.tracks[0]).toMatchObject({ release_id: db.releases[0].id, title: 'Caviar Kings', number: 1 });
    const hus = db.artists.find((a) => a.name === 'Hus KingPin')!;
    expect(db.credits.map((c) => [c.artist_id, c.role, c.release_id ?? c.track_id])).toEqual([['k', 'primary', db.releases[0].id], [hus.id, 'primary', db.releases[0].id], ['e', 'producer', db.tracks[0].id]]);
    expect(db.artists.find((a) => a.id === 'e')!.is_producer).toBe(true); expect(r.undo).toMatchObject({ drop: { artists: [hus.id], tracks: [db.tracks[0].id] }, restore: [{ table: 'artists', id: 'e', patch: { is_producer: false } }] });
    expect(await own(SONG_)).toMatchObject({ already: true }); expect(db.releases).toHaveLength(1);
  });
  it('keeps one act with a comma whole, and a song apart from its album', async () => {
    db.artists.push({ id: 't', owner: OWNER, name: 'Tyler, The Creator', aliases: [] });
    await own({ type: 'Album', title: 'Igor', by: 'Tyler, The Creator', producer: 'Tyler, The Creator' }); expect(db.credits[0].artist_id).toBe('t');
    await own({ type: 'Song', title: 'Igor', by: 'Tyler, The Creator' }); expect(db.releases.map((x) => x.type)).toEqual(['Album', 'Single']);
  });
  it('adds every other kind', async () => {
    expect((await own({ type: 'Artist', title: 'New Name' })).message).toBe('Added New Name to your artists');
    expect((await own({ type: 'Book', title: 'A Zine', by: 'Ann Lee, Bo Ray', year: '2020' })).status).toBe(200); expect(db.bk_books[0]).toMatchObject({ title: 'A Zine', sort_title: 'Zine', pub_year: 2020, status: 'unread', source: 'manual' }); expect(db.bk_book_authors).toHaveLength(2); expect(db.bk_cache).toHaveLength(0);
    for (const [type, kind, status] of [['Movie', 'movie', 'Watchlist'], ['TV', 'tv', 'Watchlist'], ['Game', 'game', 'Wishlist']]) { expect((await own({ type, title: 'Home Video', by: 'Me' })).status).toBe(200); expect(db.md_items.at(-1)).toMatchObject({ kind, status, title: 'Home Video' }); expect(await own({ type, title: 'home video' })).toMatchObject({ already: true }); }
  });
  it('says what is missing, and needs a sign-in', async () => {
    for (const b of [{ title: 'x' }, { type: 'Person', title: 'x' }, { type: 'Movie', title: ' ' }, { type: 'Song', title: 'x' }, { type: 'Movie', title: 'x', year: '20x4' }, { type: 'Movie', title: { a: 1 } }]) expect((await own(b)).status).toBe(400);
    expect((await own(SONG_, '')).status).toBe(401); expect(db.releases).toHaveLength(0);
  });
});

describe('who can add', () => {
  const hash = async (s: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
  it('takes a sign-in or a known code, and nothing else', async () => {
    expect((await put('movie:1', '')).status).toBe(401); expect((await put('movie:1', 'Bearer someone')).status).toBe(401); expect((await put('movie:1', `Bearer ${CODE}`)).status).toBe(401); expect(db.md_items).toHaveLength(0);
    db.quick_codes.push({ id: 'c', owner: OWNER, scope: 'apple', hash: await hash(CODE) }); expect((await put('movie:1', `Bearer ${CODE}`)).status).toBe(401); // a code for something else
    db.quick_codes[0].scope = 'quick'; expect((await put('movie:1', `Bearer ${CODE}`)).status).toBe(200); expect(db.md_items[0].owner).toBe(OWNER);
  });
  it('refuses keys it didn’t hand out', async () => { for (const k of ['', 'movie:1/../2', 'album:1,2', 'book:../x', 'person:3', 'album:999', null, { a: 1 }]) expect((await put(k)).status).toBe(404); });
});
