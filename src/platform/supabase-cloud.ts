import { z } from 'zod';
import type { AuthPort } from '../ports/auth';
import { CloudError, type CloudPort } from '../ports/cloud';
import { parseCloudRecord, type CloudRecord, type Operation, type UploadResult } from '../domain/sync';
import type { SupabaseConfig } from './supabase-config';

const ResultSchema = z.object({ opId: z.string().uuid(), status: z.enum(['applied', 'unchanged', 'duplicate', 'conflict']), record: z.unknown() });

export class SupabaseCloud implements CloudPort {
  constructor(private config: SupabaseConfig, private auth: AuthPort, private accountId: string, private fetcher: typeof fetch = (...args) => globalThis.fetch(...args)) {}
  private async rpc(name: string, body: unknown, signal: AbortSignal): Promise<unknown> {
    // Bound the entire request, including SDK session locks and response-body
    // reads. A fetch-only timeout leaves a stalled getSession waiting forever.
    const deadline = new AbortController();
    const timer = setTimeout(() => deadline.abort(), 20_000);
    const combined = AbortSignal.any([signal, deadline.signal]);
    let onAbort: (() => void) | undefined;
    try {
      return await Promise.race([
        this.performRpc(name, body, combined),
        new Promise<never>((_, reject) => {
          onAbort = () => reject(new CloudError('Cloud request timed out or was interrupted. Changes remain saved on this device.', 'timeout'));
          combined.addEventListener('abort', onAbort, { once: true });
          if (combined.aborted) onAbort();
        }),
      ]);
    } finally {
      clearTimeout(timer);
      if (onAbort) combined.removeEventListener('abort', onAbort);
    }
  }
  private async performRpc(name: string, body: unknown, signal: AbortSignal): Promise<unknown> {
    const identity = await this.auth.accessIdentity();
    // A late session-lock result must never start an already-expired request.
    signal.throwIfAborted();
    if (identity.userId !== this.accountId) throw new CloudError('The active account changed. Sign in again to resume sync.', 'auth');
    let response: Response;
    try {
      response = await this.fetcher(`${this.config.url}/rest/v1/rpc/${name}`, {
        method: 'POST', headers: { apikey: this.config.publishableKey, Authorization: `Bearer ${identity.token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal,
      });
    } catch { throw new CloudError('Cloud connection unavailable. Changes are saved on this device and will retry.', 'network'); }
    if (response.status === 401 || response.status === 403) throw new CloudError('Your cloud session needs a fresh sign-in. Local study remains available.', 'auth');
    if (response.status === 404) throw new CloudError('The Supabase sync migration is not installed. Apply the database setup first.', 'schema');
    if (!response.ok) {
      // Only expose a constrained error code. Server messages/details can
      // contain private payload values or database implementation details.
      let code = '';
      try { const error = await response.json(); if (typeof error?.code === 'string' && /^[A-Z0-9]{5,12}$/.test(error.code)) code = error.code; } catch { /* Non-JSON gateway response. */ }
      if (code === '57014' || [408, 504].includes(response.status)) throw new CloudError('Cloud database timed out. Pending changes are retained; uploads will retry in smaller batches.', 'timeout');
      throw new CloudError(response.status === 429 ? 'Cloud rate limit reached. Sync will retry with backoff.' : `Cloud rejected this sync transaction (HTTP ${response.status}${code ? `, ${code}` : ''}). No pending changes have been discarded.`, response.status >= 500 || response.status === 429 ? 'network' : 'validation');
    }
    try { return await response.json(); } catch { throw new CloudError('Invalid cloud response. Local changes remain queued.', 'validation'); }
  }
  async pull(after: string, limit: number, signal: AbortSignal): Promise<CloudRecord[]> {
    const result = await this.rpc('study_sync_pull', { p_after: after, p_limit: limit, p_learning: true, p_matching: true }, signal);
    if (!Array.isArray(result)) throw new CloudError('Invalid cloud download response.', 'validation');
    return result.map(parseCloudRecord);
  }
  async push(operations: Operation[], signal: AbortSignal): Promise<UploadResult[]> {
    const result = await this.rpc('study_sync_push', { p_operations: operations.map(op => ({ op_id: op.opId, entity: op.entity, id: op.id, base_version: op.baseVersion, data: op.data })) }, signal);
    if (!Array.isArray(result)) throw new CloudError('Invalid cloud upload response.', 'validation');
    return result.map(value => { const r = ResultSchema.parse(value); return { ...r, record: parseCloudRecord(r.record) }; });
  }
}
