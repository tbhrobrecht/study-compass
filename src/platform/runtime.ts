import type { Library } from '../domain/model';
import type { MergeChoices } from '../domain/merge';
import type { AuthPort, AccountUser } from '../ports/auth';
import { DexieStorage, StudyDatabase } from '../storage/dexie';
import { SyncLocal } from '../sync/local';
import { SyncCoordinator } from '../sync/coordinator';
import type { CloudPort } from '../ports/cloud';
import { Profiles } from './profiles';

export interface RuntimeSnapshot { storage: DexieStorage | null; user: AccountUser | null; sync: SyncCoordinator | null; error: string | null; recovery: boolean }
export class StudyRuntime {
  private state: RuntimeSnapshot = { storage: null, user: null, sync: null, error: null, recovery: false };
  private listeners = new Set<() => void>();
  private scope = '';
  private generation = 0;
  private unsubscribe?: () => void;
  constructor(readonly profiles: Profiles, readonly auth: AuthPort | null, private cloud: (id: string) => CloudPort, private online = () => true) {}
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<RuntimeSnapshot>) { this.state = { ...this.state, ...patch }; for (const listener of this.listeners) listener(); }
  private fail(error: unknown) {
    ++this.generation; this.state.sync?.stop(); this.state.storage?.revoke(); this.scope = '';
    this.publish({ storage: null, sync: null, user: null, error: error instanceof Error ? error.message : 'Local profile storage could not open. Your data has not been reset.' });
  }
  async start() {
    try { if (this.auth) {
      this.unsubscribe = this.auth.subscribe(() => { try { this.select(); } catch (error) { this.fail(error); } });
      // Guest data remains accessible while the network validates a saved login.
      this.select(true);
      await this.auth.start().catch(() => { this.select(true); });
    } else this.select(true); } catch (error) { this.fail(error); }
  }
  private select(guest = false) {
    const auth = this.auth?.getSnapshot();
    if (!guest && !auth?.ready) return;
    const user = auth?.ready ? auth.user : null;
    const name = user ? this.profiles.account(user.id) : this.profiles.guest();
    if (name === this.scope) {
      if (this.state.recovery !== !!auth?.recovery || this.state.user?.email !== user?.email || this.state.user?.verified !== user?.verified) this.publish({ recovery: !!auth?.recovery, user });
      if (user && this.state.sync?.getSnapshot().phase === 'auth-required') this.state.sync.request(0, true);
      return;
    }
    ++this.generation;
    this.state.sync?.stop(); this.state.storage?.revoke();
    this.scope = name;
    const storage = new DexieStorage(new StudyDatabase(name), !!user);
    const sync = user ? new SyncCoordinator(new SyncLocal(storage), this.cloud(user.id)) : null;
    this.publish({ storage, user, sync, error: null, recovery: !!auth?.recovery });
    sync?.start(this.online());
  }
  connection(online: boolean) { this.state.sync?.setOnline(online); }
  focus() { this.state.sync?.request(0, true); }
  async guestSource(): Promise<{ name: string; data: Library } | null> {
    const id = this.state.user?.id;
    if (!id) return null;
    const generation = this.generation;
    let empty: { name: string; data: Library } | null = null;
    for (const name of this.profiles.sources(id)) {
      const storage = new DexieStorage(new StudyDatabase(name));
      try {
        const data = await storage.load();
        if (generation !== this.generation) throw new Error('Account changed. Open a fresh preview.');
        if (Object.values(data).some(rows => rows.length)) return { name, data };
        empty ??= { name, data };
      } finally { storage.revoke(); }
    }
    return empty;
  }
  async mergeGuest(source: { name: string; data: Library }, choices: MergeChoices, expected: string) {
    const { user, sync } = this.state;
    if (!user || !sync) throw new Error('Sign in before merging.');
    // Seal the original guest copy before associating any material with an account.
    // A failed merge leaves the original privately recoverable, never deleted.
    this.profiles.claim(source.name, user.id);
    await sync.local.merge(source.data, choices, expected);
    await sync.local.db.syncFlags.put({ id: `migration:${source.name}`, value: 'pending' });
    sync.request(0, true);
  }
  async deleteAccount(password: string) {
    const name = this.state.storage?.db.name;
    if (!this.auth || !this.state.user || !name) throw new Error('Sign in before deleting your account.');
    await this.auth.deleteAccount(password);
    // Explicit account deletion also removes this account's cache on this browser.
    await new StudyDatabase(name).delete();
  }
  dispose() { ++this.generation; this.unsubscribe?.(); this.state.sync?.stop(); this.state.storage?.revoke(); this.auth?.dispose(); this.listeners.clear(); }
}
