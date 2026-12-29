/*
 * Second copy of the backup, outside Supabase: a private Google Cloud Storage bucket.
 * No key is stored anywhere. Vercel signs a short-lived token saying "this is the live archive project" and Google swaps it for
 * access that can add and read files in this one bucket, but not change or delete them. Google removes copies after 120 days.
 * Env: BACKUP_BUCKET (the bucket's name) and BACKUP_IDENTITY (//iam.googleapis.com/projects/…/providers/…). Neither is a secret.
 */
const GCS = 'https://storage.googleapis.com';

async function ok(r: Response, what: string) {
  if (!r.ok) throw new Error(`${what}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  return r;
}

/** Every file path in a Supabase Storage bucket. Its list call shows one folder at a time; folders come back without an id. */
export async function listSupabase(url: string, h: Record<string, string>, bucket: string, prefix = ''): Promise<string[]> {
  const out: string[] = [];
  for (let offset = 0; ; offset += 1000) {
    const r = await ok(await fetch(`${url}/storage/v1/object/list/${bucket}`, { method: 'POST', headers: { ...h, 'Content-Type': 'application/json' },
      body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } }) }), `Listing ${bucket}`);
    const page = (await r.json()) as { name: string; id: string | null }[];
    for (const e of page) {
      const path = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.id) out.push(path); else out.push(...await listSupabase(url, h, bucket, path));
    }
    if (page.length < 1000) return out;
  }
}

export async function copyOffsite(o: { url: string; h: Record<string, string>; gz: Uint8Array; oidc?: string; bucket: string; identity: string; now?: Date }) {
  if (!o.oidc) throw new Error('No Vercel identity token on this request');
  const swap = await ok(await fetch('https://sts.googleapis.com/v1/token', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ audience: o.identity, grantType: 'urn:ietf:params:oauth:grant-type:token-exchange', requestedTokenType: 'urn:ietf:params:oauth:token-type:access_token',
      scope: 'https://www.googleapis.com/auth/devstorage.read_write', subjectTokenType: 'urn:ietf:params:oauth:token-type:jwt', subjectToken: o.oidc }) }), 'Signing in to Google');
  const auth = { Authorization: `Bearer ${((await swap.json()) as { access_token: string }).access_token}` };
  // ifGenerationMatch=0: only ever create
  const add = async (name: string, body: Uint8Array, type: string) => ok(await fetch(`${GCS}/upload/storage/v1/b/${o.bucket}/o?uploadType=media&ifGenerationMatch=0&name=${encodeURIComponent(name)}`,
    { method: 'POST', headers: { ...auth, 'Content-Type': type }, body }), `Saving ${name}`);

  const name = `data/archive-${(o.now ?? new Date()).toISOString().slice(0, 19).replace(/:/g, '')}Z.json.gz`;
  await add(name, o.gz, 'application/gzip');

  // Pictures are never rewritten in place, so each one is copied once
  const copy = async (from: string) => {
    const have = new Set<string>();
    for (let page = ''; ;) {
      const r = await ok(await fetch(`${GCS}/storage/v1/b/${o.bucket}/o?prefix=${from}/&fields=items/name,nextPageToken${page && `&pageToken=${encodeURIComponent(page)}`}`, { headers: auth }), 'Reading the second copy');
      const j = (await r.json()) as { items?: { name: string }[]; nextPageToken?: string };
      j.items?.forEach((i) => have.add(i.name));
      if (!j.nextPageToken) break;
      page = j.nextPageToken;
    }
    const all = await listSupabase(o.url, o.h, from);
    const missing = all.filter((p) => !have.has(`${from}/${p}`));
    for (let i = 0; i < missing.length; i += 8) {
      await Promise.all(missing.slice(i, i + 8).map(async (p) => {
        const r = await ok(await fetch(`${o.url}/storage/v1/object/${from}/${p.split('/').map(encodeURIComponent).join('/')}`, { headers: o.h }), `Reading ${p}`);
        await add(`${from}/${p}`, new Uint8Array(await r.arrayBuffer()), r.headers.get('content-type') ?? 'application/octet-stream');
      }));
    }
    return { all: all.length, added: missing.length };
  };
  const images = await copy('images');
  const pictures = await copy('mc-pictures'); // Mission Control's boxes
  return { saved: name, images: images.all, newImages: images.added, pictures: pictures.all, newPictures: pictures.added };
}
