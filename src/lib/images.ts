import { supabase } from './db';

/*
 * Pictures you upload (album covers, list covers) live in file storage, not inside the database rows.
 * A picture stored inside a row is downloaded every time the Library opens; 69 of them were most of what made it slow.
 */

async function blobFromDataUrl(url: string): Promise<Blob> { return (await fetch(url)).blob(); }

/** Saves a picture to storage and returns its web address. Falls back to the picture itself if storage isn't reachable. */
export async function storeImage(dataUrl: string, folder: string): Promise<string> {
  if (!supabase || !dataUrl.startsWith('data:')) return dataUrl;
  try {
    const { data: u } = await supabase.auth.getUser();
    if (!u.user) return dataUrl;
    const blob = await blobFromDataUrl(dataUrl);
    const ext = blob.type === 'image/png' ? 'png' : blob.type === 'image/webp' ? 'webp' : 'jpg';
    const path = `${u.user.id}/${folder}/${crypto.randomUUID()}.${ext}`;
    const { error } = await supabase.storage.from('images').upload(path, blob, { contentType: blob.type || 'image/jpeg', cacheControl: '31536000' });
    if (error) return dataUrl;
    return supabase.storage.from('images').getPublicUrl(path).data.publicUrl;
  } catch { return dataUrl; }
}

/** One-off tidy-up: moves any pictures still stored inside rows out to storage. Runs quietly after the library loads. */
export async function moveInlineImages<R extends { id: string }>(rows: R[], field: keyof R & string, folder: string, save: (rows: R[]) => Promise<unknown>) {
  const todo = rows.filter((r) => typeof r[field] === 'string' && (r[field] as string).startsWith('data:'));
  for (let i = 0; i < todo.length; i += 5) {
    const moved: R[] = [];
    await Promise.all(todo.slice(i, i + 5).map(async (r) => {
      const url = await storeImage(r[field] as string, folder);
      if (!url.startsWith('data:')) moved.push({ ...r, [field]: url });
    }));
    if (moved.length) await save(moved);
  }
  return todo.length;
}
