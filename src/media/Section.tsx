import { useEffect, useRef } from 'react';
import { Link, Route, Routes } from 'react-router-dom';
import Find from './pages/Find';
import ItemPage from './pages/ItemPage';
import Library from './pages/Library';
import { Browse, ByPage, Diary, MediaCharts, MediaListPage, MediaLists } from './pages/More';
import Settings from './pages/Settings';
import { dueRefresh, fillQueue } from './sources';
import { useMedia } from './store';
import { KINDS, type Kind } from './types';

/** Everything under /movies, /tv and /games. Loaded only when you go there, so Music doesn't get slower. */
export default function MediaSection({ kind }: { kind: Kind }) {
  const { loading, error, needsSetup, open, latest, saveFound, data } = useMedia(); const refreshed = useRef(false); useEffect(open, [open]);
  // Once a visit, quietly refresh details that have gone stale (next episodes, new seasons)
  useEffect(() => { if (loading || refreshed.current || !data.md_items.length || !navigator.onLine) return; refreshed.current = true; const due = dueRefresh(data.md_items); if (due.length) void fillQueue.start(due, { find: (id) => latest().md_items.find((x) => x.id === id), save: saveFound }); }, [loading, data.md_items, latest, saveFound]);
  if (loading) return <div className="muted">Loading…</div>; if (error) return <div className="empty">Couldn't load this: {error}</div>;
  const at = (p: string, el: JSX.Element) => <Route key={p} path={`${KINDS[kind].path}${p}`} element={el} />;
  return <>{needsSetup && <div className="panel" style={{ marginBottom: 20, borderColor: 'var(--accent)' }}>One-time setup: the database needs a small update. In Supabase, open the SQL Editor, paste in <code>supabase/006-media.sql</code> from the repo, click Run, then reload this page.</div>}
    <Routes>{[at('', <Library key={kind} kind={kind} />), at('/item/:id', <ItemPage />), at('/find', <Find key={kind} kind={kind} />), at('/browse/:field', <Browse kind={kind} />), at('/by/:field/:name', <ByPage kind={kind} />), at('/lists', <MediaLists kind={kind} />), at('/list/:id', <MediaListPage kind={kind} />), at('/diary', <Diary kind={kind} />), at('/charts', <MediaCharts kind={kind} />), at('/settings', <Settings kind={kind} />)]}
      <Route path="*" element={<div className="empty">That page doesn't exist. <Link to={KINDS[kind].path}>Go to {KINDS[kind].label}</Link></div>} /></Routes></>;
}
