import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { AuthPort } from '../ports/auth';
import type { Library } from '../domain/model';
import type { MergeChoices } from '../domain/merge';
import type { StudyRuntime } from '../platform/runtime';
import { syncPhaseLabel, type SyncCoordinator } from '../sync/coordinator';
import type { SyncLocal } from '../sync/local';

const noSubscription = () => () => {};
const noSync = () => null;

export function SyncAttention({ sync, openSettings }: { sync: SyncCoordinator; openSettings: () => void }) {
  const state = useSyncExternalStore(sync.subscribe, sync.getSnapshot);
  if (!state.needsAttention || state.phase === 'offline') return null;
  return <aside className="sync-attention"><span role="status">Sync needs attention</span><button className="text-button" onClick={openSettings}>Review in Settings</button></aside>;
}

export function AccountPanel({ auth, runtime, sync, onGuest }: { auth: AuthPort; runtime: StudyRuntime; sync: SyncCoordinator | null; onGuest: (source: { name: string; data: Library }) => void }) {
  const state = useSyncExternalStore(auth.subscribe, auth.getSnapshot);
  const syncState = useSyncExternalStore(sync?.subscribe ?? noSubscription, sync?.getSnapshot ?? noSync);
  const [email, setEmail] = useState(''); const [password, setPassword] = useState('');
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [message, setMessage] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const [deletion, setDeletion] = useState('');
  const [guest, setGuest] = useState<{ name: string; data: Library } | null>(null);
  const accountId = state.user?.id;
  useEffect(() => {
    let active = true;
    if (accountId) void runtime.guestSource().then(source => { if (active) setGuest(source && Object.values(source.data).some(rows => rows.length) ? source : null); }).catch(() => {});
    else setGuest(null);
    return () => { active = false; };
  }, [runtime, accountId]);
  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError(''); setMessage('');
    try { await action(); setPassword(''); } catch (e) { setError(e instanceof Error ? e.message : 'Please try again.'); }
    finally { setBusy(false); }
  };
  return <section className="panel account-panel" aria-label="Account settings"><h2>Your account</h2>
    {(error || state.error) && <p role="alert" className="error-box">{error || state.error}</p>}{message && <p role="status" className="notice">{message}</p>}
    {!state.user ? <><p className="muted">Sign in to keep your library and progress together across devices. Your guest library stays safe until you choose to merge it.</p>
      <form className="account-form" onSubmit={e => { e.preventDefault(); void run(async () => { if (mode === 'login') await auth.signIn(email, password); else { const result = await auth.signUp(email, password); setMessage(result.confirmationRequired ? 'Check your email to verify your account, then sign in.' : 'Account created.'); } }); }}>
        <label>Email<input type="email" required autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} /></label>
        <label>Password<input type="password" required minLength={mode === 'signup' ? 12 : 1} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={password} onChange={e => setPassword(e.target.value)} /></label>
        <button className="primary" disabled={busy || !state.ready}>{mode === 'login' ? 'Sign in' : 'Create account'}</button>
      </form><div className="button-row"><button disabled={busy} onClick={() => setMode(mode === 'login' ? 'signup' : 'login')}>{mode === 'login' ? 'Register instead' : 'Sign in instead'}</button><button disabled={busy || !email} onClick={() => void run(async () => { await auth.requestReset(email); setMessage('If an account exists, a password reset email has been sent. Open the link in this browser.'); })}>Reset password</button><button disabled={busy || !email} onClick={() => void run(async () => { await auth.resendVerification(email); setMessage('Verification email requested. Check your inbox.'); })}>Resend verification</button></div></> : <>
      <p className="account-identity"><strong>{state.user.email}</strong><span className="meta">{state.user.verified ? 'Email verified' : 'Email verification pending'}</span></p>
      {sync && <SyncDetails sync={sync} />}
      {guest && <div className="notice"><h3>Existing local library found</h3><p>{guest.data.items.length} items · {guest.data.attempts.length} attempts. Review a merge after your account has finished its first sync. The original copy is preserved privately with this account after merging.</p><button disabled={busy || !syncState?.lastSuccess} onClick={() => onGuest(guest)}>Review local library merge</button><p className="meta">You can keep the guest library separate by leaving it here.</p></div>}
      {state.recovery ? <form className="account-form" onSubmit={e => { e.preventDefault(); void run(async () => { await auth.updatePassword(password); setMessage('Password updated.'); }); }}>{state.recovery && <h3>Choose your new password</h3>}<label>New password<input required type="password" minLength={12} autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} /></label><button disabled={busy}>Update password</button></form> : <details className="settings-disclosure"><summary>Change password</summary><form className="account-form" onSubmit={e => { e.preventDefault(); void run(async () => { await auth.updatePassword(password); setMessage('Password updated.'); }); }}>{state.recovery && <h3>Choose your new password</h3>}<label>New password<input required type="password" minLength={12} autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} /></label><button disabled={busy}>Update password</button></form></details>}
      <button disabled={busy} onClick={() => void run(() => auth.signOut())}>Sign out on this device</button>
      <details className="account-deletion"><summary>Delete account</summary><p>This permanently deletes your cloud library and history, and removes this account’s cache on this browser. Download a full backup first. Other devices may retain private offline copies until signed out.</p><label>Current password<input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} /></label><label>Type DELETE to confirm<input value={deletion} onChange={e => setDeletion(e.target.value)} /></label><button disabled={busy || deletion !== 'DELETE' || !password} onClick={() => void run(() => runtime.deleteAccount(password))}className="danger-button">Permanently delete account</button></details>
    </>}
  </section>;
}

function SyncDetails({ sync }: { sync: SyncCoordinator }) {
  const state = useSyncExternalStore(sync.subscribe, sync.getSnapshot);
  const [error, setError] = useState('');
  return <details className="settings-disclosure sync-details" open={state.needsAttention || undefined}>
    <summary>Cloud synchronisation <span className="meta" aria-label="Account sync status">{syncPhaseLabel[state.phase]} · {state.pending} pending</span></summary>
    <div className="page-stack">
      <p className="meta">Last successful sync: {state.lastSuccess ? new Date(state.lastSuccess).toLocaleString() : 'Not yet'}</p>
      {state.phase === 'retrying' && state.retryAt > 0 && <p className="meta">Scheduled retry: {new Date(state.retryAt).toLocaleTimeString()}</p>}
      <button className="align-start" disabled={state.phase === 'syncing' || state.phase === 'offline'} onClick={() => void sync.sync(true)}>Sync now</button>
      {(state.error || error) && <p role="alert">{error || state.error}</p>}
      {state.conflicts.map(conflict => <div className="notice" key={conflict.key}>
        <h3>Conflicting {conflict.entity}: {conflict.id}</h3>
        <p>{conflict.reason}</p>
        <details>
          <summary>Compare versions</summary>
          <p>This device</p><pre className="conflict-data">{JSON.stringify(conflict.local, null, 2)}</pre>
          <p>Cloud</p><pre className="conflict-data">{JSON.stringify(conflict.remote.data, null, 2)}</pre>
        </details>
        <div className="button-row">
          {(['items', 'attempts', 'sessions', 'learning_events'].includes(conflict.entity) ? ['copy', 'cloud'] as const : ['local', 'cloud'] as const)
            .map(choice => <button key={choice} onClick={() => {
              void sync.local.resolve(conflict.key, choice, conflict.remote.version)
                .then(() => { setError(''); sync.request(0, true); }).catch(e => setError(e.message));
            }}>{choice === 'copy' ? 'Keep both versions' : choice === 'local' ? 'Keep this device’s version' : 'Use cloud version'}</button>)}
        </div>
      </div>)}
    </div>
  </details>;
}

export function MergeReview({ local, source, guestName, runtime, onClose }: { local: SyncLocal; source: Library; guestName?: string; runtime: StudyRuntime; onClose: () => void }) {
  const [preview, setPreview] = useState<Awaited<ReturnType<SyncLocal['preview']>> | null>(null);
  const [choices, setChoices] = useState<MergeChoices>({}); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [checking, setChecking] = useState(true);
  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    heading.current?.focus();
    return () => modal.close();
  }, []);
  useEffect(() => { let active = true; void local.preview(source, choices).then(result => { if (active) setPreview(result); }).catch(e => { if (active) { setPreview(null); setError(e.message); } }).finally(() => { if (active) setChecking(false); }); return () => { active = false; }; }, [local, source, choices]);
  const close = () => {
    dialog.current?.close();
    onClose();
  };
  return <dialog className="panel page-stack merge-dialog" ref={dialog} aria-labelledby="merge-title" onCancel={e => { e.preventDefault(); if (!busy) close(); }}><h2 id="merge-title" ref={heading} tabIndex={-1}>Review library merge</h2><p>{source.subjects.length} languages and subjects · {source.items.length} items · {source.attempts.length} attempts in the incoming library. Missing records will be added and identical records skipped.</p>
    {preview && <><p>{preview.duplicateItems} duplicate items recognised · {preview.conflicts.length} conflicts to review.</p>{preview.conflicts.map(conflict => <label key={conflict.key}>{conflict.entity}: {conflict.id}<details><summary>Compare records</summary><pre className="conflict-data">Account: {JSON.stringify(conflict.local, null, 2)}{'\n'}Incoming: {JSON.stringify(conflict.incoming, null, 2)}</pre></details><select value={choices[conflict.key] ?? ''} onChange={e => { setChecking(true); setError(''); setChoices({ ...choices, [conflict.key]: e.target.value as MergeChoices[string] }); }}><option value="">Choose a resolution</option>{conflict.immutable ? <option value="copy">Keep both with a new ID</option> : <><option value="account">Keep account version</option><option value="incoming">Use incoming version</option></>}</select></label>)}</>}
    {error && <p role="alert">{error}</p>}<div className="button-row"><button disabled={busy || checking || !preview || preview.conflicts.some(c => !choices[c.key])} className="primary" onClick={() => { if (!preview) return; setBusy(true); void (guestName ? runtime.mergeGuest({ name: guestName, data: source }, choices, preview.expected) : local.merge(source, choices, preview.expected)).then(close).catch(e => setError(e.message)).finally(() => setBusy(false)); }}>Confirm merge</button><button disabled={busy} onClick={close}>Cancel</button></div><p className="meta">The merge saves locally first. Keep the original backup until the pending count reaches zero and cloud sync succeeds.</p></dialog>;
}
