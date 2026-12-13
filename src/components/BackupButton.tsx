import { useEffect, useState } from 'react';
import { backupFolderName, backupNow, canSaveToFolder, chooseFolder, lastBackup } from '../lib/backup';
import { useStore } from '../lib/store';

function ago(iso: string | null) {
  if (!iso) return 'never';
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  return d <= 0 ? 'today' : d === 1 ? 'yesterday' : `${d} days ago`;
}

/** Back up everything (music and books) in one click. Sits at the bottom of the sidebar. */
export function BackupButton({ full = false }: { full?: boolean }) {
  const { data, say } = useStore();
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState(lastBackup());
  const [folder, setFolder] = useState<string | null>(null);
  useEffect(() => { backupFolderName().then(setFolder); }, []);
  const run = async () => {
    setBusy(true);
    try { const where = await backupNow(data); setLast(lastBackup()); setFolder(await backupFolderName()); say(`Backed up to ${where}`); }
    catch (e) { if ((e as Error).name !== 'AbortError') say(`Backup failed: ${(e as Error).message}`); }
    finally { setBusy(false); }
  };
  const stale = !last || Date.now() - new Date(last).getTime() > 7 * 86400000;
  return (
    <div className={full ? 'row' : 'backup-btn'}>
      <button className="btn" onClick={run} disabled={busy} title={folder ? `Saves into “${folder}”` : undefined}>{busy ? 'Backing up…' : 'Back up'}</button>
      <span className="small" style={{ color: stale ? 'var(--accent)' : 'var(--muted)' }}>Last: {ago(last)}</span>
      {full && canSaveToFolder() && <button className="btn" onClick={async () => { try { setFolder(await chooseFolder()); } catch { /* cancelled */ } }}>{folder ? `Folder: ${folder} · change` : 'Choose backup folder'}</button>}
    </div>
  );
}
