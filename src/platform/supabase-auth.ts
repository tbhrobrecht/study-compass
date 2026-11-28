import { createClient, type AuthChangeEvent, type Session, type SupabaseClient } from '@supabase/supabase-js';
import type { AuthPort, AuthSnapshot, AuthTokenStore, AccessIdentity } from '../ports/auth';
import { CloudError } from '../ports/cloud';
import type { SupabaseConfig } from './supabase-config';

const storageKey = 'studycompass.auth';
const message = (error: unknown) => error instanceof Error ? error.message : 'Authentication could not complete. Please try again.';

export class SupabaseAuth implements AuthPort {
  private state: AuthSnapshot = { ready: false, user: null, recovery: false, error: null };
  private listeners = new Set<() => void>();
  private client!: SupabaseClient;
  private subscription: { unsubscribe(): void } | undefined;
  private generation = 0;
  private disposed = false;
  private session: Session | null = null;
  constructor(private config: SupabaseConfig, private tokens: AuthTokenStore, private fetcher: typeof fetch = (...args) => globalThis.fetch(...args), private online = () => typeof navigator === 'undefined' || navigator.onLine !== false) { this.create(); }
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private emit(patch: Partial<AuthSnapshot>) {
    if (this.disposed) return;
    this.state = { ...this.state, ...patch }; for (const listener of this.listeners) listener();
  }
  private create() {
    const generation = ++this.generation;
    this.client = createClient(this.config.url, this.config.publishableKey, {
      auth: { storageKey, persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce',
        storage: {
          getItem: key => generation === this.generation ? this.tokens.getItem(key) : null,
          setItem: (key, value) => { if (generation === this.generation) this.tokens.setItem(key, value); },
          removeItem: key => { if (generation === this.generation) this.tokens.removeItem(key); },
        } },
      global: { fetch: this.fetcher },
    });
    this.subscription = this.client.auth.onAuthStateChange((event, session) => {
      if (generation === this.generation) this.accept(event, session);
    }).data.subscription;
  }
  private accept(event: AuthChangeEvent, session: Session | null) {
    if (event === 'INITIAL_SESSION' && !session && this.restoreOffline()) return;
    this.session = session;
    this.emit({ ready: true, user: session ? { id: session.user.id, email: session.user.email ?? '', verified: !!session.user.email_confirmed_at } : null,
      recovery: event === 'PASSWORD_RECOVERY' || (this.state.recovery && !!session), error: null });
  }
  async start() {
    // Open the saved local scope immediately. A Wi-Fi connection can report
    // online while Auth is unreachable; expired refresh must not block study.
    const cached = this.restoreOffline();
    if (!this.online() && cached) return;
    const generation = this.generation;
    const { data, error } = await this.client.auth.getSession();
    if (generation !== this.generation) return;
    if (error) { this.emit({ ready: true, error: message(error) }); return; }
    this.accept('INITIAL_SESSION', data.session);
    if (data.session) {
      const token = data.session.access_token;
      try {
        const response = await this.fetcher(`${this.config.url}/auth/v1/user`, { headers: { apikey: this.config.publishableKey, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(10_000) });
        if (generation !== this.generation || this.session?.access_token !== token) return;
        if ([401, 403].includes(response.status)) {
          await this.signOut(); this.emit({ error: 'Your session is no longer valid. Sign in again. Local account data is retained privately.' });
        } else if (!response.ok) this.emit({ error: 'Account validation is temporarily unavailable. You can study offline; sync will retry.' });
      } catch { if (generation === this.generation && this.session?.access_token === token) this.emit({ error: 'Account validation is temporarily unavailable. You can study offline; sync will retry.' }); }
    }
  }
  private restoreOffline() {
    try {
      const raw = this.tokens.getItem(storageKey);
      if (!raw) return false;
      const session = JSON.parse(raw) as Session;
      if (!session.user?.id || !session.access_token || !session.refresh_token) return false;
      this.session = session;
      this.emit({ ready: true, user: { id: session.user.id, email: session.user.email ?? '', verified: !!session.user.email_confirmed_at }, error: this.online() ? 'Validating your saved account session…' : 'Offline account cache. Reconnect to validate your session and synchronise.' });
      return true;
    } catch { return false; }
  }
  async signUp(email: string, password: string) {
    const { data, error } = await this.client.auth.signUp({ email: email.trim(), password, options: { emailRedirectTo: this.config.redirectUrl } });
    if (error) throw new Error(message(error));
    return { confirmationRequired: !data.session };
  }
  async signIn(email: string, password: string) {
    const { error } = await this.client.auth.signInWithPassword({ email: email.trim(), password });
    if (error) throw new Error(message(error));
  }
  async signOut() {
    const oldClient = this.client;
    const token = this.session?.access_token;
    this.session = null;
    ++this.generation; this.subscription?.unsubscribe(); void oldClient.auth.stopAutoRefresh();
    this.emit({ ready: true, user: null, recovery: false, error: null });
    try { this.tokens.removeItem(storageKey); this.tokens.removeItem(`${storageKey}-code-verifier`); }
    catch { throw new Error('Signed out of the study view, but browser credential storage could not be cleared. Restore storage access and sign out again before closing this browser.'); }
    this.create();
    const logoutGeneration = this.generation;
    if (token) {
      try {
        const response = await this.fetcher(`${this.config.url}/auth/v1/logout?scope=local`, { method: 'POST', headers: { apikey: this.config.publishableKey, Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(5000) });
        if (!response.ok && response.status !== 401) throw new Error();
      } catch { if (this.generation === logoutGeneration && !this.state.user) this.emit({ error: 'Signed out on this device. Cloud session revocation could not be confirmed; local sign-out is complete.' }); }
    }
  }
  async requestReset(email: string) {
    const { error } = await this.client.auth.resetPasswordForEmail(email.trim(), { redirectTo: this.config.redirectUrl });
    if (error) throw new Error(message(error));
  }
  async resendVerification(email: string) {
    const { error } = await this.client.auth.resend({ type: 'signup', email: email.trim(), options: { emailRedirectTo: this.config.redirectUrl } });
    if (error) throw new Error(message(error));
  }
  async updatePassword(password: string, nonce?: string) {
    const accountId = this.state.user?.id;
    const identity = await this.accessIdentity();
    if (identity.userId !== accountId) throw new Error('The account changed. Open a fresh password form.');
    // Bind this mutation to the initiating account rather than asking a shared
    // SDK client for its possibly switched session again after an async wait.
    const response = await this.fetcher(`${this.config.url}/auth/v1/user`, { method: 'PUT', headers: { apikey: this.config.publishableKey, Authorization: `Bearer ${identity.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ password, ...(nonce ? { nonce } : {}) }), signal: AbortSignal.timeout(20_000) });
    if (!response.ok) throw new Error(response.status === 401 ? 'Sign in again before changing your password.' : 'Password update failed. Check the password requirements and your recent sign-in.');
    if (this.state.user?.id === accountId) this.emit({ recovery: false });
  }
  async accessIdentity(): Promise<AccessIdentity> {
    const generation = this.generation;
    const { data, error } = await this.client.auth.getSession();
    if (error || !data.session || generation !== this.generation || data.session.user.id !== this.state.user?.id) throw new CloudError('Sign in again to resume cloud synchronisation.', 'auth');
    if (data.session.expires_at && data.session.expires_at * 1000 <= Date.now()) throw new CloudError('Your cloud session has expired. Local study remains available; reconnect and sign in again.', 'auth');
    return { userId: data.session.user.id, token: data.session.access_token };
  }
  async deleteAccount(password: string) {
    const accountId = this.state.user?.id;
    const identity = await this.accessIdentity();
    if (identity.userId !== accountId) throw new Error('The account changed. Open a fresh account deletion form.');
    let response: Response;
    try {
      response = await this.fetcher(`${this.config.url}/functions/v1/delete-account`, { method: 'POST', headers: { apikey: this.config.publishableKey, Authorization: `Bearer ${identity.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ password }), signal: AbortSignal.timeout(20_000) });
    } catch { throw new Error('Account deletion could not be confirmed. Nothing local has been removed. Check your connection and retry.'); }
    if (!response.ok) throw new Error(response.status === 401 ? 'Check your password and sign in again before deleting the account.' : response.status === 404 ? 'The delete-account Edge Function was not found. Check its deployment.' : `Account deletion could not be confirmed (HTTP ${response.status}). Your local library is retained. Check your account status before retrying.`);
    if (this.state.user?.id === identity.userId) await this.signOut();
  }
  dispose() { this.disposed = true; ++this.generation; this.subscription?.unsubscribe(); void this.client.auth.stopAutoRefresh(); this.listeners.clear(); }
}
