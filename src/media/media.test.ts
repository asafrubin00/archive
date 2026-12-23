import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { parseCsv, parseLetterboxd, parseWorkbook, planImport, type Plan } from './importers';
import { duplicates, expandProgress, looksSame, nextEpisode, parseAt, titleKey, toggleEpisode, watchedTo } from './logic';
import { certain } from './sources';
import { blankItem, emptyMedia, type MediaData, type MediaItem } from './types';

const film = (title: string, year: number, more: Partial<MediaItem> = {}) => blankItem('movie', `movie-${titleKey(title).replace(/ /g, '-')}-${year}`, { title, year, ...more });
const show = (more: Partial<MediaItem> = {}) => blankItem('tv', 'tv-made-up', { title: 'Made Up', year: 2020, ext: { seasons: [{ n: 1, episodes: 3 }, { n: 2, episodes: 4 }] as never }, ...more });
const book = (rows: Record<string, unknown>[]) => { const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), 'Data'); return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer; };
const movies = (...rows: [string, number, number | null, string?][]) => parseWorkbook(book(rows.map(([Title, Year, Rating, Status]) => ({ Title, 'Release Date': null, Year, Director: 'Someone', Studio: null, Franchise: null, Rating, Status: Status ?? null }))), 'Movies');
const after = (d: MediaData, p: Plan): MediaData => ({ md_items: [...new Map([...d.md_items, ...p.save].map((i) => [i.id, i])).values()], md_log: [...d.md_log, ...p.log], md_lists: [...d.md_lists, ...p.lists], md_list_items: [...d.md_list_items, ...p.list_items] });
const boxd = (ratings: string, more: Record<string, string> = {}) => parseLetterboxd({ 'ratings.csv': `Date,Name,Year,Letterboxd URI,Rating\n${ratings}`, ...more });

describe('names', () => {
  it('spots typos and number styles', () => {
    expect(looksSame('Bohemian Rapsody', 'Bohemian Rhapsody')).toBe('spelling');
    expect(looksSame('The Hangover II', 'The Hangover Part II')).toBe('spelling');
    expect(looksSame('The Magnificent 7', 'The Magnificent Seven')).toBe('spelling');
  });
  it('spots a fuller name', () => expect(looksSame('Star Wars Episode IV: A New Hope', 'Star Wars')).toBe('longer'));
  it('keeps sequels and lookalikes apart', () => {
    expect(looksSame('Iron Man 2', 'Iron Man 3')).toBeNull();
    expect(looksSame('Moon', 'The Twilight Saga: New Moon')).toBeNull();
    expect(looksSame('Logan', 'Lucky Logan')).toBeNull();
  });
});

describe('reading files', () => {
  it('copes with commas, quotes and line breaks in a CSV', () => expect(parseCsv('a,b\r\n"x, ""y""","1\n2"\n')).toEqual([['a', 'b'], ['x, "y"', '1\n2']]));
  it('reads half stars, the watchlist, the diary and lists, and ignores deleted entries', () => {
    const p = boxd('2024-01-01,Film A,2001,https://boxd.it/a,3.5\n', {
      'watchlist.csv': 'Date,Name,Year,Letterboxd URI\n2024-01-01,Film B,2002,https://boxd.it/b\n',
      'diary.csv': 'Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date\n2024-02-02,Film A,2001,https://boxd.it/d,3.5,Yes,,2024-02-01\n',
      'deleted/diary.csv': 'Date,Name,Year,Letterboxd URI,Rating,Rewatch,Tags,Watched Date\n2024-02-02,Film C,2001,https://boxd.it/d,3.5,,,2024-02-01\n',
      'lists/mine.csv': 'Letterboxd list export v7\nDate,Name,Tags,URL,Description\n2024-01-01,Mine,,https://boxd.it/l,\n\nPosition,Name,Year,URL,Description\n1,Film B,2002,https://boxd.it/b,\n',
    });
    expect(p.items.map((x) => [x.item.title, x.item.rating, x.item.status])).toEqual([['Film A', 3.5, 'Watched'], ['Film B', null, 'Watchlist']]);
    expect(p.log).toMatchObject([{ title: 'Film A', date: '2024-02-01', again: true }]);
    expect(p.lists).toMatchObject([{ name: 'Mine', entries: [{ title: 'Film B', year: 2002 }] }]);
  });
});

describe('importing', () => {
  const site = () => boxd('2024-01-01,Bohemian Rhapsody,2018,https://boxd.it/a,4\n2024-01-01,Star Wars,1977,https://boxd.it/b,5\n2024-01-01,Only There,1999,https://boxd.it/c,2.5\n');
  const mine = () => movies(['Bohemian Rapsody', 2018, 3], ['Star Wars Episode IV: A New Hope', 1977, 5]);
  it('pairs up names that differ, keeps your rating and notes the other', () => {
    const p = planImport(emptyMedia(), [mine(), site()]);
    expect(p.save.map((i) => [i.title, i.rating])).toEqual([['Bohemian Rhapsody', 3], ['Star Wars Episode IV: A New Hope', 5], ['Only There', 2.5]]);
    expect(p.save[0].ext).toMatchObject({ was: 'Bohemian Rapsody', other_rating: { site: 'Letterboxd', rating: 4 } });
    expect(p.save[1].ext.also).toBe('Star Wars');
  });
  it('can keep the site’s ratings instead', () => {
    const p = planImport(emptyMedia(), [mine(), site()], true);
    expect(p.save[0]).toMatchObject({ rating: 4, ext: { other_rating: { site: 'Your tracker', rating: 3 } } });
  });
  it('does nothing the second time, whichever ratings won', () => {
    for (const sites of [false, true]) {
      const once = after(emptyMedia(), planImport(emptyMedia(), [mine(), site()], sites));
      expect(planImport(once, [mine(), site()], sites).save).toEqual([]);
    }
  });
  it('never replaces a rating already saved', () => {
    const have = { ...emptyMedia(), md_items: [film('Bohemian Rhapsody', 2018, { rating: 1, status: 'Watched' })] };
    for (const sites of [false, true]) expect(after(have, planImport(have, [mine(), site()], sites)).md_items.find((i) => i.year === 2018)!.rating).toBe(1);
  });
  it('keeps remakes with the same name apart', () => expect(planImport(emptyMedia(), [movies(['The Remake', 1980, 4], ['The Remake', 2017, 2])]).save).toHaveLength(2));
});

describe('episodes', () => {
  it('reads S02E06', () => expect(parseAt('S02E06')).toEqual({ s: 2, e: 6 }));
  it('ticks everything up to where the tracker says', () => expect(expandProgress(show({ ext: { ...show().ext, at: 'S02E01' } })).progress).toEqual({ 1: [1, 2, 3], 2: [1] }));
  it('leaves a position alone when it does not fit', () => expect(expandProgress(show({ ext: { ...show().ext, at: 'S01E09' } })).progress).toEqual({}));
  it('moves on to the next season', () => expect(nextEpisode(watchedTo(show(), 1, 3))).toEqual({ s: 2, e: 1 }));
  it('unticks an episode', () => expect(toggleEpisode(watchedTo(show(), 1, 3), 1, 2).progress).toEqual({ 1: [1, 3] }));
});

describe('looking titles up', () => {
  const hit = (title: string, year: number) => ({ title, year }) as never;
  it('takes a typo only when the year is right and nothing else fits', () => {
    expect(certain([hit('Bohemian Rhapsody', 2018)], 'Bohemian Rapsody', 2018)).toMatchObject({ title: 'Bohemian Rhapsody' });
    expect(certain([hit('Bohemian Rhapsody', 2015)], 'Bohemian Rapsody', 2018)).toBeNull();
    expect(certain([hit('Star Wars', 1977), hit('Star Wars Episode IV', 1977)], 'Star Wars Episode IV: A New Hope', 1977)).toBeNull();
  });
});

it('suggests duplicates until you say they are not', () => {
  const a = film('Long Name: Short', 2000), b = film('Long Name', 2000);
  expect(duplicates([a, b])).toHaveLength(1);
  expect(duplicates([{ ...a, ext: { not_same: [b.id] } }, b])).toHaveLength(0);
});
