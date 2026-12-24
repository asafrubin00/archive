import { describe, expect, it } from 'vitest';
import { byArtist, findGaps, guessType, homesOf, type LibraryItem } from './appleImport';
import type { Release } from './types';

const R = (id: string, title: string, x: Partial<Release> = {}): Release => ({ id, title, type: 'Album', artist_credit: 'Nova Reyes', source: 'manual', links: {}, ext: {}, ...x });
const A = (k: string, t: string, x: Partial<LibraryItem> = {}): LibraryItem => ({ k, t, a: 'Nova Reyes', n: 10, p: 1, ...x });

describe('importing from Apple Music', () => {
  it('knows what is here: by hand, by the last update, then by name, but never a removed release', () => {
    const rs = [R('1', 'Harbour Lights'), R('2', 'Odd Name', { ext: { apple_albums: [{ a: 'Nova Reyes', t: 'Tape' }] } }), R('3', 'Second Tide'), R('4', 'Harbour Lights', { artist_credit: 'Kit Marlow' }), R('5', 'Dream', { type: 'Stanfield' })];
    const h = homesOf([A('a', 'Harbour Lights - Single'), A('b', 'Tape', { r: '1' }), A('c', 'Sekond', { r: '3' }), A('d', 'Gone', { r: 'gone' }), A('e', 'Dream'), A('f', 'Second Tide II')], rs);
    expect(Object.fromEntries([...h].map(([k, r]) => [k, r.id]))).toEqual({ a: '1', b: '2', c: '3' });
  });
  it('offers only what is missing, and flags what it is not sure of', () => {
    const rs = [R('1', 'Full', { artwork_url: 'x', date: '2020-01-02' }), R('2', 'Bare', { year: 2019 }), R('3', 'Half', { artwork_url: 'x', date: '2020-01-02' }), R('4', 'Plain'), R('5', 'RICH $TEST')];
    const items = [A('e', 'Rich Stest', { r: '5' }), A('a', 'Full'), A('b', 'Bare', { d: '2021-02-03' }), A('c', 'Half', { x: 1 }), A('d', 'Plain (Deluxe)', { d: '2020-02-03' })];
    const g = findGaps(items, homesOf(items, rs), new Set(['2', '3']));
    expect(Object.fromEntries(g.map((f) => [f.release.id, [f.parts.join(), !!f.unsure]]))).toEqual({ 2: ['cover,tracks', false], 3: ['tracks', true], 4: ['cover,date', true], 5: ['cover', false] });
  });
  it('takes your own dates: fills in vague ones, and leaves a full date that differs up to you', () => {
    const on = { artwork_url: 'x' }; const mine = (k: string, d: string, x: Partial<LibraryItem> = {}) => A(k, k, { d, e: 1, ...x });
    const rs = [R('1', 'None', { ...on, year: 2015 }), R('2', 'Jan', { ...on, date: '2015-01-01' }), R('3', 'Off', { ...on, date: '2015-05-05' }), R('4', 'Year', { ...on, year: 2014 }), R('5', 'Same', { ...on, date: '2015-07-05' }), R('6', 'Apples', { ...on, date: '2015-05-05' }), R('7', 'Song', on)];
    const items = [mine('None', '2015-07-05'), mine('Jan', '2015-07-05'), mine('Off', '2015-07-05'), mine('Year', '2015-01-01'), mine('Same', '2015-07-05'), A('Apples', 'Apples', { d: '2015-07-05' }), mine('Song', '2015-07-05', { l: 1, n: 1 })];
    expect(findGaps(items, homesOf(items, rs), new Set()).map((f) => [f.release.id, f.parts.join(), !!f.differs, f.unsure])).toEqual([['1', 'date', false, undefined], ['2', 'date', false, undefined], ['3', 'date', true, undefined], ['4', 'date', false, 'Archive says 2014'], ['7', 'date', false, 'In your Apple Music it’s a single']]);
    expect(guessType(A('k', 'Song', { l: 1 }))).toBe('Single');
  });
  it('guesses the type, and finds an artist in joint credits only by whole name', () => {
    expect(['X - Single', 'X - EP', 'X (Deluxe)', 'X'].map((t) => guessType(A('k', t)))).toEqual(['Single', 'EP', 'Deluxe', 'Album']);
    const f = byArtist(['Future']); expect([f({ a: 'Future & Metro Boomin' }), f({ a: 'Future Hunger' }), f({ a: 'FUTURE' })]).toEqual([true, false, true]);
  });
});
