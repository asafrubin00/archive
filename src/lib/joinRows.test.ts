import { describe, expect, it } from 'vitest';
import { editedSince, mergeRow, same, withField, type Row } from './joinRows';
import { combine, lay, settle, type Remote, type Waiting } from './outbox';

const base: Row = { id: 'a', rating: 3, review: 'old', ext: { x: 1, y: 1 }, updated_at: '2026-12-01T00:00:00Z' };
const w = (row: Row | null, b: Row | null = base): Waiting => ({ key: 'annotations a', table: 'annotations', id: 'a', row, base: b, at: 1 });
describe('changes made without a connection', () => {
  it('joins edits to different fields, also inside an object', () => {
    const r = mergeRow(base, { ...base, rating: 5, ext: { x: 2, y: 1 } }, { ...base, review: 'new elsewhere', ext: { x: 1, y: 9 } });
    expect(r.clashes).toEqual([]); expect(r.row).toMatchObject({ rating: 5, review: 'new elsewhere', ext: { x: 2, y: 9 } });
  });
  it('leaves the other version in place when the same field changed twice, and hands back both', () => {
    const r = mergeRow(base, { ...base, review: 'mine' }, { ...base, review: 'theirs' });
    expect(r.row.review).toBe('theirs'); expect(r.clashes).toEqual([{ path: ['review'], mine: 'mine', theirs: 'theirs' }]);
  });
  it('keeps a cleared field cleared, and a row deleted elsewhere but edited here', () => {
    expect(mergeRow(base, { ...base, review: null }, base).row.review).toBeNull(); expect(mergeRow(base, { ...base, rating: 1 }, null).row.rating).toBe(1);
  });
  it('joins a rating and a review first made on two devices', () => expect(mergeRow(null, { id: 'a', rating: 4, review: null }, { id: 'a', rating: null, review: 'hi' })).toEqual({ row: { id: 'a', rating: 4, review: 'hi' }, clashes: [] }));
  it('reads the database’s dates as the same moment', () => { expect(same('2026-12-01T00:00:00Z', '2026-12-01T00:00:00+00:00')).toBe(true); expect(editedSince(base, { ...base, updated_at: 'x', position: 4 })).toBe(false); });
  it('keeps the first starting point through several edits, and forgets something made and deleted offline', () => {
    expect(combine(w({ ...base, rating: 4 }), w({ ...base, rating: 5 }, { ...base, rating: 4 }))).toMatchObject({ base: { rating: 3 }, row: { rating: 5 } });
    expect(combine(w(base, null), w(null, base))).toBeNull();
  });
  it('lays waiting changes over older rows', () => expect(lay([base, { id: 'b' }], [w({ ...base, rating: 5 }), { ...w(null), id: 'b' }])).toEqual([{ ...base, rating: 5 }]));
  it('does not delete what was edited elsewhere in the meantime', async () => {
    const remote = (row: Row): Remote => ({ read: async () => [row], save: async () => undefined, remove: async () => undefined });
    expect(await settle(remote(base), 'annotations', [w(null)])).toMatchObject({ remove: ['a'], kept: 0 });
    expect(await settle(remote({ ...base, review: 'longer' }), 'annotations', [w(null)])).toMatchObject({ remove: [], kept: 1 });
  });
  it('puts one field into a row', () => expect(withField(base, ['ext', 'x'], 7)).toMatchObject({ rating: 3, ext: { x: 7, y: 1 } }));
});
