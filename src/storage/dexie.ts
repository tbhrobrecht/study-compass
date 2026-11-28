import Dexie, { type Table } from 'dexie';
import { type Subject, type Lecture, type Deck, type Item, type Attempt, type Session, type Bookmark, type Settings, type Library, type Draft, contentKey, ItemSchema, AttemptSchema, validateQuestion } from '../domain/model';
import { validateLibrary } from '../domain/backup';
import type { StudyStorage } from '../ports/storage';
import { initialSyncState, keyOf, normaliseRecord, type Entity, type Operation, type SyncVersion, type SyncConflict, type SyncState, type SyncInbox, type SyncFlag } from '../domain/sync';

export class StudyDatabase extends Dexie {
  subjects!: Table<Subject>; lectures!: Table<Lecture>; decks!: Table<Deck>;
  items!: Table<Item>; attempts!: Table<Attempt>; sessions!: Table<Session>;
  bookmarks!: Table<Bookmark>; settings!: Table<Settings>;
  syncOutbox!: Table<Operation, string>; syncVersions!: Table<SyncVersion, string>;
  syncConflicts!: Table<SyncConflict, string>; syncState!: Table<SyncState, string>;
  syncInbox!: Table<SyncInbox, string>; syncFlags!: Table<SyncFlag, string>;
  constructor(name = 'studycompass') {
    super(name);
    this.version(1).stores({ subjects: 'id', lectures: 'id,subjectId', decks: 'id,subjectId,lectureId',
      items: 'id,deckId,kind', attempts: 'id,itemId,sessionId,at', sessions: 'id,mode,status', settings: 'id' });
    this.version(2).stores({ bookmarks: 'id,at', sessions: 'id,mode,status,updatedAt' }).upgrade(async tx => {
      await tx.table('sessions').toCollection().modify(s => { s.revision ??= 0; s.updatedAt ??= s.startedAt; });
    });
    this.version(3).stores({ syncOutbox: 'key,entity,changedAt', syncVersions: 'key', syncConflicts: 'key,entity', syncState: 'id', syncInbox: 'key', syncFlags: 'id' });
    this.on('versionchange', () => this.close());
  }
}

export class DexieStorage implements StudyStorage {
  private listeners = new Set<() => void>();
  private active = true;
  constructor(readonly db = new StudyDatabase(), readonly tracked = false) {}
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  notify() { for (const listener of this.listeners) listener(); }
  revoke() { this.active = false; this.listeners.clear(); this.db.close(); }
  assertActive() { if (!this.active) throw new Error('This account is no longer active. Reopen the study screen.'); }
  private async write<T>(action: () => Promise<T>): Promise<T> {
    this.assertActive();
    const result = await this.db.transaction('rw', this.db.tables, action);
    this.assertActive(); this.notify(); return result;
  }
  async queue(entity: Entity, ids: string[]) {
    if (!this.tracked) return;
    for (const id of new Set(ids)) {
      const key = keyOf(entity, id);
      const value = await this.db.table(entity).get(id);
      const version = await this.db.syncVersions.get(key);
      const operation: Operation = { key, opId: crypto.randomUUID(), entity, id,
        baseVersion: version?.version ?? 0, data: value ? normaliseRecord(entity, value) : null, changedAt: new Date().toISOString() };
      await this.db.syncOutbox.put(operation);
      const conflict = await this.db.syncConflicts.get(key);
      if (conflict) await this.db.syncConflicts.put({ ...conflict, local: operation.data });
    }
    if (!await this.db.syncState.get('sync')) await this.db.syncState.put(initialSyncState());
  }
  async load(): Promise<Library> {
    this.assertActive();
    const result = await this.db.transaction('r', this.db.tables, async () => ({
      subjects: await this.db.subjects.toArray(), lectures: await this.db.lectures.toArray(),
      decks: await this.db.decks.toArray(), items: await this.db.items.toArray(),
      attempts: await this.db.attempts.toArray(), sessions: await this.db.sessions.toArray(),
      bookmarks: await this.db.bookmarks.toArray(), settings: await this.db.settings.toArray(),
    }));
    this.assertActive(); return result;
  }
  async saveSubject(subject: Subject) {
    if (!subject.name.trim()) throw new Error('A subject needs a name.');
    await this.write(async () => {
      await this.db.subjects.put({ ...subject, name: subject.name.trim() });
      await this.queue('subjects', [subject.id]);
    });
  }
  async saveLecture(lecture: Lecture) {
    if (!lecture.name.trim()) throw new Error('A lecture needs a name.');
    await this.write(async () => {
      if (!await this.db.subjects.get(lecture.subjectId)) throw new Error('Choose an existing subject.');
      const original = await this.db.lectures.get(lecture.id);
      if (original && original.subjectId !== lecture.subjectId && await this.db.decks.where('lectureId').equals(lecture.id).count()) throw new Error('Move decks out of this lecture before changing its subject.');
      await this.db.lectures.put({ ...lecture, name: lecture.name.trim() });
      await this.queue('lectures', [lecture.id]);
    });
  }
  async saveDeck(deck: Deck) {
    if (!deck.name.trim()) throw new Error('A deck needs a name.');
    await this.write(async () => {
      if (!await this.db.subjects.get(deck.subjectId)) throw new Error('Choose an existing subject.');
      if (deck.lectureId && (await this.db.lectures.get(deck.lectureId))?.subjectId !== deck.subjectId) throw new Error('Choose a lecture in this subject.');
      await this.db.decks.put({ ...deck, name: deck.name.trim() });
      await this.queue('decks', [deck.id]);
    });
  }
  async importItems(deckId: string, rows: Draft[], makeId: () => string, now: string): Promise<number> {
    return this.write(async () => {
      if (!await this.db.decks.get(deckId)) throw new Error('Choose an existing deck.');
      const existing = await this.db.items.where('deckId').equals(deckId).toArray();
      const seen = new Set(existing.map(contentKey));
      const additions: Item[] = [];
      for (const row of rows) {
        const key = contentKey(row);
        if (!seen.has(key)) {
          const item = ItemSchema.parse({ ...row, deckId, id: makeId(), createdAt: now });
          if (item.kind === 'mcq') { const error = validateQuestion(item); if (error) throw new Error(error); }
          additions.push(item); seen.add(key);
        }
      }
      await this.db.items.bulkAdd(additions);
      await this.queue('items', additions.map(i => i.id));
      return additions.length;
    });
  }
  async commitSession(session: Session, expectedRevision: number | null, attempts: Attempt[] = []) {
    await this.write(async () => {
      const current = await this.db.sessions.get(session.id);
      if ((expectedRevision === null && current) || (expectedRevision !== null && current?.revision !== expectedRevision)) throw new Error('This session changed in another window. Reopen it to continue safely.');
      if (session.queue.some(id => !id)) throw new Error('Invalid session.');
      const present = await this.db.items.bulkGet(session.queue);
      if (present.some(i => !i)) throw new Error('Session study material is missing.');
      // Unique attempt IDs and the revision check prevent double awarding on retries.
      if (attempts.length) await this.db.attempts.bulkAdd(attempts);
      await this.db.sessions.put(session);
      await this.queue('sessions', [session.id]);
      await this.queue('attempts', attempts.map(a => a.id));
    });
  }
  async bookmark(id: string, enabled: boolean, at: string) {
    await this.write(async () => {
      if (enabled) await this.db.bookmarks.put({ id, at });
      else await this.db.bookmarks.delete(id);
      await this.queue('bookmarks', [id]);
    });
  }
  async preferences(settings: Settings) { await this.write(async () => { await this.db.settings.put(settings); await this.queue('settings', [settings.id]); }); }
  async restore(incoming: Library) {
    validateLibrary(incoming);
    await this.write(async () => {
      const local = await this.load();
      // Backups merge additively. Existing local records always win; incompatible
      // immutable item/attempt IDs are rejected before any writes.
      for (const item of incoming.items) {
        const existing = local.items.find(i => i.id === item.id);
        if (existing && (existing.deckId !== item.deckId || contentKey(existing) !== contentKey(item))) throw new Error('An item ID conflicts with local content. Restore into a separate installation.');
      }
      for (const attempt of incoming.attempts) {
        const existing = local.attempts.find(a => a.id === attempt.id);
        const canonical = (a: Attempt) => JSON.stringify({ ...AttemptSchema.parse(a), selected: [...a.selected].sort() });
        if (existing && canonical(existing) !== canonical(attempt)) throw new Error('An attempt ID conflicts with local history.');
      }
      const merged = Object.fromEntries(Object.keys(local).map(key => {
        const k = key as keyof Library;
        const seen = new Set(local[k].map(r => r.id));
        return [k, [...local[k], ...incoming[k].filter(r => !seen.has(r.id))]];
      })) as unknown as Library;
      validateLibrary(merged);
      for (const key of Object.keys(local) as (keyof Library)[]) {
        const seen = new Set(local[key].map(r => r.id));
        await this.db.table(key).bulkAdd(incoming[key].filter(r => !seen.has(r.id)));
        await this.queue(key, incoming[key].filter(r => !seen.has(r.id)).map(r => r.id));
      }
    });
  }
}
