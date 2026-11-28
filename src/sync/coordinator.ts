import type { SyncConflict } from '../domain/sync';
import { CloudError, type CloudPort } from '../ports/cloud';
import { SyncLocal } from './local';

export interface SyncSnapshot {
  phase: 'idle' | 'syncing' | 'offline' | 'retrying' | 'conflict' | 'auth-required' | 'error';
  pending: number; conflicts: SyncConflict[]; lastSuccess: string | null; error: string | null; retryAt: number;
}
export class SyncCoordinator {
  private snapshot: SyncSnapshot = { phase: 'idle', pending: 0, conflicts: [], lastSuccess: null, error: null, retryAt: 0 };
  private listeners = new Set<() => void>();
  private controller = new AbortController();
  private running: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private unsubscribe: (() => void) | undefined;
  private stopped = false;
  private online = true;
  private ownNotification = false;
  private owner = crypto.randomUUID();
  private uploadLimit = 50;
  constructor(readonly local: SyncLocal, private cloud: CloudPort, private clock = () => Date.now()) {}
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<SyncSnapshot>) {
    if (this.stopped) return;
    this.snapshot = { ...this.snapshot, ...patch }; for (const listener of this.listeners) listener();
  }
  async refreshStatus() {
    const status = await this.local.status();
    this.publish({ pending: status.pending, conflicts: status.conflicts, lastSuccess: status.state.lastSuccess, retryAt: status.state.retryAt });
  }
  start(online: boolean) {
    this.online = online;
    this.unsubscribe = this.local.storage.subscribe(() => {
      if (!this.ownNotification) this.request();
    });
    this.request(0);
  }
  setOnline(online: boolean) { this.online = online; if (online) this.request(0, true); else this.publish({ phase: 'offline' }); }
  request(delay = 1200, force = false) {
    if (this.stopped) return;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => { void this.sync(force); }, delay);
  }
  async sync(force = false): Promise<void> {
    if (this.stopped) return;
    if (this.running) return this.running;
    this.running = this.cycle(force).finally(() => { this.running = null; });
    return this.running;
  }
  private async download() {
    for (let page = 0; page < 1000; page++) {
      if (this.stopped) return;
      if (!await this.local.lease(this.owner, this.clock())) throw new CloudError('Another window is syncing. Retrying shortly.', 'network');
      const status = await this.local.status();
      const records = await this.cloud.pull(status.state.pendingCursor, 200, this.controller.signal);
      if (records.length) await this.local.stage(records);
      if (records.length < 200) {
        this.ownNotification = true;
        try { await this.local.applyInbox(); } finally { this.ownNotification = false; }
        return;
      }
    }
    throw new CloudError('Cloud library is too large for one sync cycle. Your local library is intact.', 'validation');
  }
  private async cycle(force: boolean) {
    try {
      await this.refreshStatus();
      if (!this.online) { this.publish({ phase: 'offline' }); return; }
      const status = await this.local.status();
      if (!force && status.state.retryAt > this.clock()) { this.publish({ phase: 'retrying' }); this.request(status.state.retryAt - this.clock()); return; }
      if (!await this.local.lease(this.owner, this.clock())) { this.publish({ phase: 'retrying', error: 'Another window is syncing. This window will check again shortly.' }); this.request(3000); return; }
      this.publish({ phase: 'syncing', error: null });
      await this.download();
      // Preserve relational order. Parent edits share a transaction; new material
      // is acknowledged/remapped before sessions and attempts reference it.
      const groups = [['subjects'], ['lectures'], ['decks'], ['items'], ['sessions'], ['attempts'], ['bookmarks'], ['settings']];
      for (const group of groups) {
        for (let batch = 0; batch < 1000; batch++) {
          if (this.stopped) return;
          const available = (await this.local.pending()).filter(op => group.includes(op.entity));
          let bytes = 0;
          const pending = available.slice(0, this.uploadLimit).filter(op => { const size = new TextEncoder().encode(JSON.stringify(op)).length; if (bytes + size > 6_000_000) return false; bytes += size; return true; });
          if (available.length && !pending.length) throw new CloudError('One record exceeds the cloud upload limit. Export a backup and split this session before syncing.', 'validation');
          if (!pending.length) break;
          if (!await this.local.lease(this.owner, this.clock())) throw new CloudError('Another window is syncing. Retrying shortly.', 'network');
          let results;
          try { results = await this.cloud.push(pending, this.controller.signal); }
          catch (error) {
            if (error instanceof CloudError && error.kind === 'timeout' && pending.length > 1) {
              this.uploadLimit = Math.max(1, Math.floor(pending.length / 2));
              continue; // Keep original operation IDs: a timed-out request may have committed.
            }
            throw error;
          }
          this.ownNotification = true;
          try { await this.local.acknowledge(pending, results); } finally { this.ownNotification = false; }
          await this.refreshStatus();
        }
      }
      await this.download();
      if (this.stopped) return;
      await this.local.markSuccess(new Date(this.clock()).toISOString());
      await this.refreshStatus();
      const blocked = this.snapshot.pending > 0 && !this.snapshot.conflicts.length && !(await this.local.pending()).length;
      this.publish({ phase: this.snapshot.conflicts.length ? 'conflict' : blocked ? 'error' : this.snapshot.pending ? 'retrying' : 'idle', error: blocked ? 'Pending changes are waiting for missing cloud dependencies. Your local library is intact. Keep a backup and review sync in Settings.' : null });
      // Incremental polling detects changes from another device even when this one
      // has made no writes. Requests are also triggered on focus and reconnect.
      this.request(this.snapshot.pending > 0 && !this.snapshot.conflicts.length ? 1200 : 30_000);
    } catch (error) {
      if (this.stopped) return;
      const message = error instanceof Error ? error.message : 'Sync could not finish. Local changes are retained.';
      if (error instanceof CloudError && error.kind === 'auth') this.publish({ phase: 'auth-required', error: message });
      else {
        await this.local.markFailure(this.clock());
        await this.refreshStatus();
        this.publish({ phase: error instanceof CloudError && error.kind === 'validation' ? 'error' : 'retrying', error: message });
        this.request(Math.max(1000, this.snapshot.retryAt - this.clock()));
      }
    } finally {
      if (!this.stopped) await this.local.release(this.owner);
    }
  }
  stop() {
    this.stopped = true; clearTimeout(this.timer); this.controller.abort(); this.unsubscribe?.(); this.listeners.clear();
    // Lease expiry allows recovery after a killed process; no local records are reset.
  }
}
