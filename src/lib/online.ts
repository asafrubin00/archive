import { useSyncExternalStore } from 'react';

const on = () => navigator.onLine;
const listen = (f: () => void) => { window.addEventListener('online', f); window.addEventListener('offline', f); return () => { window.removeEventListener('online', f); window.removeEventListener('offline', f); }; };
export const useOnline = () => useSyncExternalStore(listen, on, () => true);

export const NO_CONNECTION = 'No connection';
/** Did this fail because the server couldn't be reached, rather than because it said no? */
export const unreachable = (e: unknown) => (typeof navigator !== 'undefined' && navigator.onLine === false) || /failed to fetch|load failed|networkerror|network request failed|no connection|retryable/i.test(String((e as Error)?.message ?? e));

/** Was this device signed in the last time it was online? The sign-in itself can't be renewed without a connection. */
export const signedInBefore = () => { try { return Object.keys(localStorage).some((k) => /^sb-.+-auth-token$/.test(k) && !!localStorage.getItem(k)); } catch { return false; } };

/** The worker that opens the app without a connection (src/sw.js). */
export function startOffline() {
  if (__BUILD__ === 'dev' || !('serviceWorker' in navigator)) return;
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => undefined); });
}
