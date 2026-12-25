import { useMemo } from 'react';
import { NavLink } from 'react-router-dom';
import { libraryTypes, typePath, typePlural } from '../lib/library';
import { useStore } from '../lib/store';
import { usePref } from './controls';

/** Library in the sidebar, with a list you can show or hide of each release type as a page of its own. */
export default function LibraryNav() {
  const { data, ix } = useStore();
  const [open, setOpen] = usePref('nav.library', true);
  const types = useMemo(() => libraryTypes(ix, data.releases, new Date().toISOString().slice(0, 10)), [ix, data.releases]);
  return (
    <>
      <div className="nav-top">
        {/* Hidden: Library stays lit up while you're on one of its types */}
        <NavLink to="/library" end={open}>Library<span className="count">{data.releases.length.toLocaleString()}</span></NavLink>
        {types.length > 0 && <button type="button" className="nav-toggle" aria-expanded={open} aria-controls="library-types" aria-label={open ? 'Hide release types' : 'Show release types'} title={open ? 'Hide release types' : 'Show release types'} onClick={() => setOpen(!open)}>{open ? '▾' : '▸'}</button>}
      </div>
      {open && types.length > 0 && <div id="library-types" className="nav-sub">
        {types.map(([t, n]) => <NavLink key={t} to={typePath(t)}>{typePlural(t)}<span className="count">{n.toLocaleString()}</span></NavLink>)}
      </div>}
    </>
  );
}
