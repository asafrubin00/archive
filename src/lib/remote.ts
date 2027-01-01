import { mediaAdapter } from '../media/db';
import type { MediaTable } from '../media/types';
import { adapter, readRows } from './db';
import type { Remote } from './outbox';
import type { TableName } from './types';

const media = (t: string): t is MediaTable => t.startsWith('md_');
/** The database, for music and for movies, TV and games alike. */
export const remote: Remote = {
  read: readRows,
  save: (t, rows) => (media(t) ? mediaAdapter.upsert(t, rows as never[]) : adapter.upsert(t as TableName, rows as never[])),
  remove: (t, ids) => (media(t) ? mediaAdapter.remove(t, ids) : adapter.remove(t as TableName, ids)),
};
