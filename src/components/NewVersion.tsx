import { useEffect, useState } from 'react';

/** Says when a newer Archive has gone live than the one this tab is running. Never refreshes by itself: you might be mid-sentence. */
export function NewVersion() {
  const [old, setOld] = useState(false);
  useEffect(() => {
    if (__BUILD__ === 'dev' || old) return;
    let last = 0;
    const check = () => {
      if (document.visibilityState !== 'visible' || Date.now() - last < 60_000) return; last = Date.now();
      void fetch('/version.json', { cache: 'no-store' }).then((r) => r.json()).then((v: { build?: string }) => { if (v.build && v.build !== __BUILD__) setOld(true); }).catch(() => undefined);
    };
    check(); const t = window.setInterval(check, 5 * 60_000);
    document.addEventListener('visibilitychange', check); window.addEventListener('focus', check);
    return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', check); window.removeEventListener('focus', check); };
  }, [old]);
  if (!old) return null;
  return <div className="new-version" role="status"><span>There’s a new version of Archive.</span><button type="button" className="btn sm" onClick={() => window.location.reload()}>Refresh</button></div>;
}
