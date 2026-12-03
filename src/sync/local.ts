import { remapMatching } from '../domain/matching';
import { type Library, type Item, type Session, contentKey } from '../domain/model';
import { validateLibrary } from '../domain/backup';
import { canonical, equal, initialSyncState, keyOf, tables, type CloudRecord, type Operation, type RecordData, type SyncConflict, type UploadResult } from '../domain/sync';
import { mergeLibraries, type MergeChoices, type MergeResult } from '../domain/merge';
import { DexieStorage } from '../storage/dexie';

export class SyncLocal {
  constructor(readonly storage: DexieStorage) {}
  get db() { this.storage.assertActive(); return this.storage.db; }
  async status() {
    return { pending: await this.db.syncOutbox.count(), conflicts: await this.db.syncConflicts.toArray(), state: await this.db.syncState.get('sync') ?? initialSyncState() };
  }
  async lease(owner: string, now: number) {
    return this.db.transaction('rw', this.db.syncFlags, async () => {
      const value = await this.db.syncFlags.get('lease');
      const lease = value ? JSON.parse(value.value) as { owner: string; until: number } : null;
      if (lease && lease.owner !== owner && lease.until > now) return false;
      await this.db.syncFlags.put({ id: 'lease', value: JSON.stringify({ owner, until: now + 60_000 }) }); return true;
    });
  }
  async release(owner: string) {
    await this.db.transaction('rw', this.db.syncFlags, async () => {
      const value = await this.db.syncFlags.get('lease');
      if (value && JSON.parse(value.value).owner === owner) await this.db.syncFlags.delete('lease');
    });
  }
  async stage(records: CloudRecord[]) {
    await this.db.transaction('rw', [this.db.syncInbox, this.db.syncState], async () => {
      const state = await this.db.syncState.get('sync') ?? initialSyncState();
      let cursor = BigInt(state.pendingCursor);
      for (const record of records) {
        if (BigInt(record.seq) <= cursor) throw new Error('Cloud cursor did not advance.');
        await this.db.syncInbox.put({ ...record, key: keyOf(record.entity, record.id) });
        cursor = BigInt(record.seq);
      }
      await this.db.syncState.put({ ...state, pendingCursor: cursor.toString() });
    });
  }
  /** Rewrite unsent foreign references after server canonical-content deduplication. */
  private async aliasItem(oldId: string, record: CloudRecord) {
    if (!record.data || record.entity !== 'items' || oldId === record.id) return;
    const original = await this.db.items.get(oldId);
    if (!original) return;
    if (contentKey(original) !== contentKey(record.data as Item) || original.deckId !== (record.data as Item).deckId) throw new Error('Cloud duplicate has different material.');
    const version = await this.db.syncVersions.get(keyOf('items', oldId));
    if (version) throw new Error('Two already-synchronised item IDs have conflicting identities.');
    await this.db.items.put(record.data as Item);
    await this.db.items.delete(oldId);
    await this.db.syncOutbox.delete(keyOf('items', oldId));
    await this.remapItemReferences(oldId, record.id);
    const bookmark = await this.db.bookmarks.get(oldId);
    const bookmarkOperation = await this.db.syncOutbox.get(keyOf('bookmarks', oldId));
    if (bookmark) {
      await this.db.bookmarks.delete(oldId); await this.db.syncOutbox.delete(keyOf('bookmarks', oldId));
      await this.db.bookmarks.put({ ...bookmark, id: record.id }); await this.storage.queue('bookmarks', [record.id]);
    } else if (bookmarkOperation) {
      await this.db.syncOutbox.delete(keyOf('bookmarks', oldId));
      // A removal has no live bookmark row to discover. Preserve that intent
      // under the canonical ID too, including an explicit conflict if needed.
      await this.db.bookmarks.delete(record.id);
      await this.storage.queue('bookmarks', [record.id]);
    }
  }
  private async remapItemReferences(oldId: string, newId: string, collision = false) {
    const resolveItem = (id: string) => id === oldId ? newId : id;
    for (const session of await this.db.sessions.toArray()) if (session.queue.includes(oldId) || session.vocabularyOptions?.includes(oldId)) {
      if (collision && await this.db.syncVersions.get(keyOf('sessions', session.id))) throw new Error('Export a backup before resolving a material collision used in synced sessions.');
      const next = { ...session, queue: session.queue.map(resolveItem), revision: session.revision + 1 };
      if (session.vocabularyOptions) next.vocabularyOptions = session.vocabularyOptions.map(resolveItem);
      if (session.matching) next.matching = remapMatching(session.matching, resolveItem);
      await this.db.sessions.put(next);
      await this.storage.queue('sessions', [session.id]);
    }
    for (const event of await this.db.learning_events.where('itemId').equals(oldId).toArray()) {
      if (await this.db.syncVersions.get(keyOf('learning_events', event.id))) throw new Error('Synced learning history cannot be rewritten.');
      await this.db.learning_events.put({ ...event, itemId: newId });
      await this.storage.queue('learning_events', [event.id]);
    }
    for (const attempt of await this.db.attempts.where('itemId').equals(oldId).or('vocabulary.optionId').equals(oldId).toArray()) {
      if (await this.db.syncVersions.get(keyOf('attempts', attempt.id))) throw new Error('Synced history cannot be rewritten. Export a backup before resolving this collision.');
      const next = { ...attempt, itemId: resolveItem(attempt.itemId) };
      if (attempt.vocabulary) next.vocabulary = { ...attempt.vocabulary, optionId: resolveItem(attempt.vocabulary.optionId) };
      await this.db.attempts.put(next);
      await this.storage.queue('attempts', [attempt.id]);
    }
  }
  private async putRemote(record: CloudRecord) {
    if (record.data === null) await this.db.table(record.entity).delete(record.id);
    else {
      let data = record.data;
      if (record.entity === 'sessions') {
        const previous = await this.db.sessions.get(record.id);
        data = { ...data, revision: Math.max(previous?.revision ?? -1, (data as Session).revision) + 1 } as Session;
      }
      await this.db.table(record.entity).put(data);
    }
  }
  private async conflict(operation: Operation, remote: CloudRecord, reason = 'This record changed on another device.') {
    await this.db.syncConflicts.put({ key: operation.key, entity: operation.entity, id: operation.id, local: operation.data, remote, reason });
  }
  async applyInbox() {
    await this.db.transaction('rw', this.db.tables, async () => {
      const records = await this.db.syncInbox.toArray();
      records.sort((a, b) => tables.indexOf(a.entity) - tables.indexOf(b.entity));
      // Index once per transaction: reading and canonicalising the entire item
      // table for every downloaded item makes a bulk restore quadratic in I/O.
      const itemKey = (item: Item) => JSON.stringify([item.deckId, contentKey(item)]);
      const items = new Map((await this.db.items.toArray()).map(item => [item.id, item]));
      const identities = new Map<string, Set<string>>();
      const indexItem = (item: Item) => {
        const previous = items.get(item.id);
        if (previous) identities.get(itemKey(previous))?.delete(item.id);
        items.set(item.id, item);
        const key = itemKey(item); const ids = identities.get(key) ?? new Set<string>();
        ids.add(item.id); identities.set(key, ids);
      };
      for (const item of items.values()) indexItem(item);
      for (const remote of records) {
        if (remote.entity === 'items' && remote.data) {
          const candidateId = [...(identities.get(itemKey(remote.data as Item)) ?? [])].find(id => id !== remote.id);
          if (candidateId) {
            await this.aliasItem(candidateId, remote);
            identities.get(itemKey(items.get(candidateId)!))?.delete(candidateId);items.delete(candidateId);
            indexItem(remote.data as Item);
          }
        }
        const key = keyOf(remote.entity, remote.id);
        const pending = await this.db.syncOutbox.get(key);
        const previous = await this.db.syncVersions.get(key);
        if (previous && remote.version < previous.version) continue;
        // A push acknowledgement already installed this exact server version.
        // Pulling its echo must not rewrite the whole library or bump sessions'
        // local revision counters when no local write is pending.
        if (!pending && previous?.version === remote.version && equal(previous.data, remote.data)) continue;
        if (pending && !equal(pending.data, remote.data)) {
          if (pending.baseVersion !== remote.version) await this.conflict(pending, remote);
        } else {
          await this.putRemote(remote);
          if (remote.entity === 'items' && remote.data) indexItem(remote.data as Item);
          if (pending) await this.db.syncOutbox.delete(key);
          await this.db.syncConflicts.delete(key);
        }
        await this.db.syncVersions.put({ key, version: remote.version, data: remote.data });
      }
      validateLibrary(await this.storage.load());
      const state = await this.db.syncState.get('sync') ?? initialSyncState();
      await this.db.syncState.put({ ...state, cursor: state.pendingCursor });
      await this.db.syncInbox.clear();
    });
    this.storage.notify('sync');
  }
  async pending(): Promise<Operation[]> {
    const blocked = new Set((await this.db.syncConflicts.toArray()).map(c => c.key));
    const versions = new Map((await this.db.syncVersions.toArray()).map(v => [v.key, v.data]));
    const exists = (entity: string, id: string) => !!versions.get(`${entity}:${id}`);
    return (await this.db.syncOutbox.toArray()).filter(op => {
      if (blocked.has(op.key)) return false;
      const row = op.data;
      if (!row) return op.entity === 'bookmarks' && exists('items', op.id);
      if ('subjectId' in row && !exists('subjects', row.subjectId)) return false;
      if ('lectureId' in row && row.lectureId && !exists('lectures', row.lectureId)) return false;
      if ('deckId' in row && !exists('decks', row.deckId)) return false;
      if ('queue' in row && row.queue.some(id => !exists('items', id))) return false;
      if ('vocabularyOptions' in row && row.vocabularyOptions?.some(id => !exists('items', id))) return false;
      if (op.entity === 'bookmarks' && !exists('items', op.id)) return false;
      if (op.entity === 'learning_events' && 'itemId' in row && !exists('items', row.itemId)) return false;
      if ('sessionId' in row) {
        const session = versions.get(keyOf('sessions', row.sessionId)) as Session | undefined;
        if (!exists('items', row.itemId) || !session?.queue.includes(row.itemId) || session.policy !== row.policy) return false;
        if (row.vocabulary && !exists('items', row.vocabulary.optionId)) return false;
      }
      return true;
    });
  }
  async acknowledge(sent: Operation[], results: UploadResult[]) {
    if (results.length !== sent.length || sent.some(op => !results.some(r => r.opId === op.opId))) throw new Error('Cloud acknowledgement is incomplete. Changes remain queued.');
    await this.db.transaction('rw', this.db.tables, async () => {
      for (const result of results) {
        const original = sent.find(o => o.opId === result.opId)!;
        if (result.status === 'duplicate' && original.entity !== 'items') throw new Error('Cloud returned an unexpected duplicate identity.');
        if (result.record.entity !== original.entity || result.status !== 'duplicate' && result.record.id !== original.id) throw new Error('Cloud acknowledged an unexpected record.');
        if (['applied', 'unchanged'].includes(result.status) && !equal(original.data, result.record.data)) throw new Error('Cloud acknowledgement differs from the sent payload. Changes remain queued.');
        if (result.status === 'duplicate') await this.aliasItem(original.id, result.record);
        const key = keyOf(result.record.entity, result.record.id);
        const latest = await this.db.syncOutbox.get(original.key);
        if (result.status === 'conflict') {
          if (latest) await this.conflict(latest, result.record);
        } else {
          if (latest?.opId === original.opId || latest && equal(latest.data, result.record.data)) {
            await this.db.syncOutbox.delete(original.key);
          } else if (latest) await this.db.syncOutbox.put({ ...latest, baseVersion: result.record.version });
          // Never overwrite a later local edit with the earlier in-flight payload.
          // The matching operation was created in the same transaction as the
          // live row. Its acknowledgement has no new content to install, and
          // must not invalidate the local session revision while studying.
          if (!latest) await this.putRemote(result.record);
          await this.db.syncConflicts.delete(original.key);
        }
        await this.db.syncVersions.put({ key, version: result.record.version, data: result.record.data });
      }
      validateLibrary(await this.storage.load());
    });
    this.storage.notify('sync');
  }
  async resolve(key: string, choice: 'local' | 'cloud' | 'copy', expectedVersion?: number) {
    await this.db.transaction('rw', this.db.tables, async () => {
      const conflict = await this.db.syncConflicts.get(key);
      if (!conflict) throw new Error('This conflict has already changed. Refresh the account screen.');
      if (expectedVersion !== undefined && conflict.remote.version !== expectedVersion) throw new Error('The cloud version changed. Compare the updated conflict before choosing again.');
      if (choice === 'local' && ['items', 'attempts', 'learning_events'].includes(conflict.entity)) throw new Error('Immutable history cannot be overwritten. Export a backup and retain both versions through the merge flow.');
      if (choice === 'copy') {
        if (!conflict.local || !['items', 'attempts', 'sessions', 'learning_events'].includes(conflict.entity)) throw new Error('This record cannot be copied.');
        const id = crypto.randomUUID();
        await this.db.table(conflict.entity).put({ ...conflict.local, id });
        await this.storage.queue(conflict.entity, [id]);
        if (conflict.entity === 'items') {
          await this.remapItemReferences(conflict.id, id, true);
          const bookmark = await this.db.bookmarks.get(conflict.id);
          if (bookmark) { await this.db.bookmarks.delete(conflict.id); await this.db.bookmarks.put({ ...bookmark, id }); await this.storage.queue('bookmarks', [id]); }
        }
        if (conflict.entity === 'sessions') {
          for (const attempt of await this.db.attempts.where('sessionId').equals(conflict.id).toArray()) {
            if (await this.db.syncVersions.get(keyOf('attempts', attempt.id))) continue;
            await this.db.attempts.put({ ...attempt, sessionId: id }); await this.storage.queue('attempts', [attempt.id]);
          }
        }
        await this.putRemote(conflict.remote); await this.db.syncOutbox.delete(key);
      } else if (choice === 'cloud') {
        await this.putRemote(conflict.remote); await this.db.syncOutbox.delete(key);
      } else {
        const pending = await this.db.syncOutbox.get(key);
        if (!pending) throw new Error('Local change is no longer available.');
        await this.db.syncOutbox.put({ ...pending, opId: crypto.randomUUID(), baseVersion: conflict.remote.version });
      }
      validateLibrary(await this.storage.load());
      await this.db.syncConflicts.delete(key);
    });
    this.storage.notify();
  }
  async preview(source: Library, choices: MergeChoices = {}): Promise<MergeResult & { expected: string }> {
    const current = await this.storage.load();
    return { ...mergeLibraries(current, source, choices), expected: canonical(current) };
  }
  async merge(source: Library, choices: MergeChoices, expected: string) {
    await this.db.transaction('rw', this.db.tables, async () => {
      const current = await this.storage.load();
      if (canonical(current) !== expected) throw new Error('The account library changed. Review a fresh merge preview.');
      const merged = mergeLibraries(current, source, choices);
      if (merged.conflicts.some(c => c.immutable ? choices[c.key] !== 'copy' : !['account', 'incoming'].includes(choices[c.key]))) throw new Error('Choose how to handle every conflicting record.');
      for (const entity of tables) {
        const changed = (merged.library[entity] as RecordData[]).filter(row => !equal(row, current[entity].find(r => r.id === row.id)));
        await this.db.table(entity).bulkPut(changed);
        await this.storage.queue(entity, changed.map(r => r.id));
      }
    });
    this.storage.notify();
  }
  async markSuccess(now: string) {
    await this.db.transaction('rw', [this.db.syncState, this.db.syncOutbox, this.db.syncConflicts, this.db.syncFlags], async () => {
      const state = await this.db.syncState.get('sync') ?? initialSyncState();
      const complete = !await this.db.syncOutbox.count() && !await this.db.syncConflicts.count();
      await this.db.syncState.put({ ...state, lastSuccess: complete ? now : state.lastSuccess, retries: 0, retryAt: 0 });
      if (complete) for (const flag of await this.db.syncFlags.toArray()) if (flag.id.startsWith('migration:') && flag.value === 'pending') await this.db.syncFlags.put({ ...flag, value: now });
    });
  }
  async markFailure(now: number, random = Math.random) {
    const state = await this.db.syncState.get('sync') ?? initialSyncState();
    const retries = state.retries + 1;
    const delay = Math.min(60_000, 1000 * 2 ** Math.min(retries - 1, 6)) + Math.floor(random() * 1000);
    await this.db.syncState.put({ ...state, retries, retryAt: now + delay });
  }
}

export type { SyncConflict };
