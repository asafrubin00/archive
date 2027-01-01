/** Bringing together a change made on this device and what the database holds by the time it can be sent. */
export type Row = { id: string } & Record<string, unknown>;
/** The same field was changed on this device and elsewhere. The database keeps the other version until you choose. */
export interface Clash { key: string; table: string; id: string; path: string[]; mine: unknown; theirs: unknown; at: number }

const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown): string => (plain(v) ? `{${Object.keys(v).filter((k) => v[k] !== undefined && v[k] !== null).sort().map((k) => `${k}:${text(v[k])}`).join(',')}}` : Array.isArray(v) ? `[${v.map(text).join(',')}]` : JSON.stringify(v ?? null));
// Dates come back from the database written differently ("+00:00" instead of "Z")
export const same = (a: unknown, b: unknown) => text(a) === text(b) || (typeof a === 'string' && typeof b === 'string' && /^\d{4}-\d\d-\d\dT/.test(a) && /^\d{4}-\d\d-\d\dT/.test(b) && Date.parse(a) === Date.parse(b));
/** Changes to these alone don't count as somebody editing the row. */
const MINOR = new Set(['updated_at', 'created_at', 'position']);

export function mergeRow(base: Row | null, mine: Row, theirs: Row | null): { row: Row; clashes: { path: string[]; mine: unknown; theirs: unknown }[] } {
  if (!theirs) return { row: mine, clashes: [] };
  const clashes: { path: string[]; mine: unknown; theirs: unknown }[] = [];
  const step = (b: Record<string, unknown>, m: Record<string, unknown>, t: Record<string, unknown>, path: string[]) => {
    const out: Record<string, unknown> = { ...t };
    for (const k of new Set([...Object.keys(b), ...Object.keys(m)])) {
      if (same(m[k], b[k]) || same(m[k], t[k])) continue;
      if (MINOR.has(k) || same(t[k], b[k])) { if (m[k] === undefined && path.length) delete out[k]; else out[k] = m[k] ?? null; continue; }
      if (!path.length && plain(m[k]) && plain(t[k])) { out[k] = step(plain(b[k]) ? b[k] : {}, m[k], t[k] as Record<string, unknown>, [k]); continue; }
      clashes.push({ path: [...path, k], mine: m[k] ?? null, theirs: t[k] ?? null });
    }
    return out;
  };
  return { row: step(base ?? {}, mine, theirs, []) as Row, clashes };
}
/** Was the row edited elsewhere since this device last had it? */
export const editedSince = (base: Row, theirs: Row) => Object.keys(base).some((k) => !MINOR.has(k) && !same(base[k], theirs[k]));
export const withField = (row: Row, path: string[], value: unknown): Row => (path.length === 1 ? { ...row, [path[0]]: value } : { ...row, [path[0]]: { ...(plain(row[path[0]]) ? row[path[0]] as object : {}), [path[1]]: value } });
