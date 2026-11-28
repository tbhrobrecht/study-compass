import { useEffect, useState, useSyncExternalStore } from 'react';
import { App } from './App';
import { AccountPanel, MergeReview, SyncStatus } from './Account';
import type { StudyRuntime } from '../platform/runtime';
import type { Library } from '../domain/model';
import { browserDevice } from '../platform/browser';

export function StudyRoot({ runtime, configError }: { runtime: StudyRuntime; configError?: string }) {
  const state = useSyncExternalStore(runtime.subscribe, runtime.getSnapshot);
  const [merge, setMerge] = useState<{ source: Library; guestName?: string } | null>(null);
  useEffect(() => {
    const online = () => runtime.connection(navigator.onLine);
    const focus = () => runtime.focus();
    // Manual immediate logout must also revoke other tabs, independent of the
    // SDK's BroadcastChannel notifications (which normal sign-ins already use).
    const storage = (event: StorageEvent) => { if (event.key === 'studycompass.auth' && event.newValue === null && runtime.auth?.getSnapshot().user) void runtime.auth.signOut(); };
    window.addEventListener('online', online); window.addEventListener('offline', online); window.addEventListener('focus', focus);
    const visibility = () => { if (!document.hidden) focus(); };
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('storage', storage);
    return () => { window.removeEventListener('online', online); window.removeEventListener('offline', online); window.removeEventListener('focus', focus); document.removeEventListener('visibilitychange', visibility); window.removeEventListener('storage', storage); };
  }, [runtime]);
  useEffect(() => { setMerge(null); }, [state.storage]);
  if (!state.storage) return state.error ? <section className="shell" role="alert"><h1>Local storage needs attention</h1><p>{state.error}</p><p>Your study databases have not been reset. Restore browser storage access and reload.</p></section> : <p className="shell muted" role="status">Opening your local study space…</p>;
  return <><App key={state.storage.db.name} storage={state.storage} device={browserDevice}
    showAccount={state.recovery}
    status={state.sync && state.user ? <SyncStatus sync={state.sync} email={state.user.email} /> : undefined}
    account={runtime.auth ? <AccountPanel key={state.storage.db.name} auth={runtime.auth} runtime={runtime} sync={state.sync} onGuest={source => setMerge({ source: source.data, guestName: source.name })} /> : <section className="panel"><h2>Your account</h2><p>{configError ?? 'Cloud accounts are not configured for this installation. Your guest library works offline. See the Supabase setup guide to enable sync.'}</p></section>}
    restoreAccount={state.sync ? source => setMerge({ source }) : undefined} />
    {merge && state.sync && <MergeReview key={state.storage.db.name} local={state.sync.local} source={merge.source} guestName={merge.guestName} runtime={runtime} onClose={() => setMerge(null)} />}
  </>;
}
