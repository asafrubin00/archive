import type { VercelRequest, VercelResponse } from '@vercel/node';
import { add, addManual, Invalid, NotFound, search, type Db } from './_quick.js';
import type { Env } from './ext.js';

/*
 * GET  /api/quick?q=…&u=…   what matches, across music, books, movies, TV and games
 * POST /api/quick {key}     add one of them
 * POST /api/quick {type,title,by,producer,year}   add something as typed
 * Who's asking is either your sign-in (the /quick window) or a code from the quick_codes table (the shortcut).
 * A code can only do these two things (or, made for api/apple.ts, only that). See supabase/007-quick.sql and 008.
 */
async function sha256(s: string) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join(''); }

export async function whoIs(auth: string | undefined, env: Env, scope: 'quick' | 'apple' = 'quick'): Promise<{ owner: string; url: string; headers: Record<string, string> } | null> {
  const url = env.SUPABASE_URL ?? env.VITE_SUPABASE_URL, anon = env.SUPABASE_ANON_KEY ?? env.VITE_SUPABASE_ANON_KEY, key = env.SUPABASE_SERVICE_ROLE_KEY;
  const token = auth?.match(/^Bearer\s+(\S+)$/i)?.[1]; if (!url || !anon || !token) return null;
  if (token.startsWith('arc_')) {
    if (!key || token.length < 40) return null;
    // New-style secret keys go in the apikey header only; old service_role keys are JWTs and go in both
    const headers: Record<string, string> = key.startsWith('eyJ') ? { apikey: key, Authorization: `Bearer ${key}` } : { apikey: key };
    const r = await fetch(`${url}/rest/v1/quick_codes?select=owner&scope=eq.${scope}&hash=eq.${await sha256(token)}`, { headers }); if (!r.ok) throw new Error(`Checking the code: ${r.status}`);
    const [row] = (await r.json()) as { owner: string }[]; return row ? { owner: row.owner, url, headers } : null;
  }
  const headers = { apikey: anon, Authorization: `Bearer ${token}` };
  const r = await fetch(`${url}/auth/v1/user`, { headers }); if (!r.ok) return null;
  return { owner: ((await r.json()) as { id: string }).id, url, headers };
}

/** Every read and write names the owner, because the server key used for codes isn't held back by the database's own rules. */
export function database(who: { owner: string; url: string; headers: Record<string, string> }): Db {
  const call = async (what: string, table: string, query: Record<string, string>, init: RequestInit = {}) => {
    const r = await fetch(`${who.url}/rest/v1/${table}?${new URLSearchParams(query)}`, { ...init, headers: { ...who.headers, 'Content-Type': 'application/json', Prefer: 'return=minimal', ...(init.headers as Record<string, string>) } });
    if (!r.ok) throw new Error(`${what} ${table}: ${r.status} ${(await r.text()).slice(0, 200)}`);
    return r;
  };
  const owner = `eq.${who.owner}`;
  return {
    find: async (table, query) => (await call('Reading', table, { ...query, owner })).json() as ReturnType<Db['find']>,
    insert: async (table, rows) => { await call('Saving', table, {}, { method: 'POST', body: JSON.stringify(rows.map((r) => ({ ...r, owner: who.owner }))) }); },
    update: async (table, id, patch) => { await call('Saving', table, { id: `eq.${id}`, owner }, { method: 'PATCH', body: JSON.stringify(patch) }); },
  };
}

export async function quick(method: string, query: URLSearchParams, body: unknown, auth: string | undefined, env: Env): Promise<{ status: number; json: unknown }> {
  try {
    const who = await whoIs(auth, env); if (!who) return { status: 401, json: { error: 'Sign in to your Archive first, or make a new code for the shortcut' } };
    const db = database(who);
    if (method === 'GET') return { status: 200, json: await search(query.get('q') ?? '', db, env, query.get('u') ?? undefined) };
    const sent = (body ?? {}) as { key?: unknown };
    if (method === 'POST') return { status: 200, json: 'title' in sent ? await addManual(sent, db) : await add(String(sent.key ?? ''), db, env) };
    return { status: 405, json: { error: 'Not allowed' } };
  } catch (e) {
    if (e instanceof Invalid) return { status: 400, json: { error: e.message } };
    if (e instanceof NotFound) return { status: 404, json: { error: e.message } };
    console.error('Quick add failed:', (e as Error).message);
    return { status: 502, json: { error: 'Something went wrong, so it may not have been added. Try again.' } };
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const out = await quick(req.method ?? 'GET', new URLSearchParams(req.url?.split('?')[1] ?? ''), req.body, req.headers.authorization, process.env);
  res.setHeader('Cache-Control', 'no-store');
  res.status(out.status).json(out.json);
}
