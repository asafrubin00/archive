import { describe, expect, it } from 'vitest';
import { libraryTypes, typePath, typePlural } from './library';
import type { Index } from './store';
import type { Release } from './types';

const rel = (id: string, type: string, date: string | null, ext = {}) => ({ id, type, date, year: date ? Number(date.slice(0, 4)) : null, title: id, ext }) as unknown as Release;

describe('release types under Library', () => {
  it('counts what each page opens on, in the usual order', () => {
    const rows = [rel('a', 'Mixtape', '2020-01-01'), rel('b', 'Album', '2020-01-01'), rel('c', 'Album', '2030-01-01'), rel('d', 'Deluxe', '2021-01-01', { edition_of: 'b' }), rel('e', 'Bootleg', null), rel('f', 'Other', null)];
    const ix = { releases: new Map(rows.map((r) => [r.id, r])) } as unknown as Index;
    expect(libraryTypes(ix, rows, '2026-12-25')).toEqual([['Album', 1], ['Mixtape', 1], ['Bootleg', 1], ['Other', 1]]);
  });
  it('names them', () => {
    expect(['Album', 'EP', 'Greatest Hits', 'Live', 'Other', 'Guest Appearance', 'Deluxe', 'Stanfield Version'].map(typePlural)).toEqual(['Albums', 'EPs', 'Greatest Hits', 'Live', 'Other', 'Guest Appearances', 'Deluxe', 'Stanfield Version']);
    expect(typePath('Leak Compilation')).toBe('/library/type/Leak%20Compilation');
  });
});
