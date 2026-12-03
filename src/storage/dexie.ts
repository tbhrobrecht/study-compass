import { validateMatching } from '../domain/matching';
import Dexie, { type Table } from 'dexie';
import { categoryOf } from '../domain/categories';
import { type Subject, type Lecture, type Deck, type Item, type Attempt, type Session, type Bookmark, type Settings, type Library, type Draft, contentKey, AttemptSchema, ItemSchema, SessionSchema, SubjectSchema, validateQuestion } from '../domain/model';
import { checkGroupCategories, validateAttempt, validateLibrary, validatePracticeState, validateVocabularyState } from '../domain/backup';
import { LearningEventSchema, type LearningEvent } from '../domain/learning-events';
import { vocabularyHintUsage } from '../domain/vocabulary-practice';
import type { StudyStorage } from '../ports/storage';
import { equal, initialSyncState, keyOf, normaliseRecord, type Entity, type Operation, type SyncVersion, type SyncConflict, type SyncState, type SyncInbox, type SyncFlag } from '../domain/sync';

export class StudyDatabase extends Dexie {
  subjects!: Table<Subject>; lectures!: Table<Lecture>; decks!: Table<Deck>;
  items!: Table<Item>; attempts!: Table<Attempt>; sessions!: Table<Session>;
  learning_events!: Table<LearningEvent>;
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
    // Version 4 adds optional record fields. Missing fields have legacy
    // semantics, so opening databases never rewrites records or sync versions.
    this.version(4).stores({});
    // Index the optional distractor reference for cloud item deduplication.
    this.version(5).stores({ attempts: 'id,itemId,sessionId,at,vocabulary.optionId' });
    this.version(6).stores({}).upgrade(async tx => {
      const stateTable = tx.table<SyncState>('syncState');
      const state = await stateTable.get('sync');
      if (!state || state.pendingCursor === state.cursor) return;

      // Older builds could strip vocabulary hints before staging a download,
      // leaving scores that fail validation even after updating the app.
      // Replay only the unapplied download from the last committed cursor.
      await tx.table('syncInbox').clear();
      await stateTable.put({ ...state, pendingCursor: state.cursor, retries: 0, retryAt: 0 });
    });
    this.version(7).stores({ learning_events: 'id,itemId,[itemId+encounter+kind]' }).upgrade(async tx => {
      const stateTable = tx.table<SyncState>('syncState');
      const state = await stateTable.get('sync');
      if (!state) return;
      // The old feed could advance past learning events from an upgraded device.
      // Replay the expanded feed while keeping versions, conflicts and outbox receipts.
      await tx.table('syncInbox').clear();
      await stateTable.put({ ...state, cursor: '0', pendingCursor: '0', retries: 0, retryAt: 0 });
    });
    this.version(8).stores({}).upgrade(async tx => {
      const table = tx.table<SyncState>('syncState');
      const state = await table.get('sync');
      if (!state) return;
      // Previous clients skip matching rows. Replay the expanded feed with
      // existing versions and outbox operations intact.
      await tx.table('syncInbox').clear();
      await table.put({ ...state, cursor: '0', pendingCursor: '0', retries: 0, retryAt: 0 });
    });
    this.on('versionchange', () => this.close());
  }
}

export class DexieStorage implements StudyStorage {
  private listeners = new Set<(source: 'local' | 'sync') => void>();
  private active = true;
  constructor(readonly db = new StudyDatabase(), readonly tracked = false) {}
  subscribe = (listener: (source: 'local' | 'sync') => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  notify(source: 'local' | 'sync' = 'local') { for (const listener of this.listeners) listener(source); }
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
      learning_events: await this.db.learning_events.toArray(),
    }));
    this.assertActive(); return result;
  }
  async saveSubject(subject: Subject) {
    const value = SubjectSchema.parse({ ...subject, name: subject.name.trim() });
    await this.write(async () => {
      const original = await this.db.subjects.get(subject.id);
      if (original && categoryOf(original) !== categoryOf(value)) throw new Error('An existing language or subject cannot change category.');
      await this.db.subjects.put(value);
      await this.queue('subjects', [subject.id]);
    });
  }
  async saveLecture(lecture: Lecture) {
    if (!lecture.name.trim()) throw new Error('A topic needs a name.');
    await this.write(async () => {
      if (!await this.db.subjects.get(lecture.subjectId)) throw new Error('Choose an existing language or subject.');
      const original = await this.db.lectures.get(lecture.id);
      if (original && original.subjectId !== lecture.subjectId) {
        const previous = await this.db.subjects.get(original.subjectId);
        const next = await this.db.subjects.get(lecture.subjectId);
        if (previous && next && categoryOf(previous) !== categoryOf(next)) throw new Error('Move topics within the same category.');
        if (await this.db.decks.where('lectureId').equals(lecture.id).count()) throw new Error('Move learning sets out of this topic before changing its group.');
      }
      await this.db.lectures.put({ ...lecture, name: lecture.name.trim() });
      await this.queue('lectures', [lecture.id]);
    });
  }
  async saveDeck(deck: Deck) {
    if (!deck.name.trim()) throw new Error('A learning set needs a name.');
    await this.write(async () => {
      const group = await this.db.subjects.get(deck.subjectId);
      if (!group) throw new Error('Choose an existing language or subject.');
      const original = await this.db.decks.get(deck.id);
      const previous = original && await this.db.subjects.get(original.subjectId);
      if (previous && categoryOf(previous) !== categoryOf(group)) throw new Error('Move learning sets within the same category.');
      if (deck.lectureId && (await this.db.lectures.get(deck.lectureId))?.subjectId !== deck.subjectId) throw new Error('Choose a topic in this language or subject.');
      await this.db.decks.put({ ...deck, name: deck.name.trim() });
      await this.queue('decks', [deck.id]);
    });
  }
  async importItems(deckId: string, rows: Draft[], makeId: () => string, now: string): Promise<number> {
    return this.write(async () => {
      if (!await this.db.decks.get(deckId)) throw new Error('Choose an existing learning set.');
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
  async commitSession(session: Session, expectedRevision: number | null, attempts: Attempt[] = [], learningEvents: LearningEvent[] = []) {
    session = SessionSchema.parse(session);
    const validatedAttempts = attempts.map(attempt => AttemptSchema.parse(attempt));
    await this.write(async () => {
      const current = await this.db.sessions.get(session.id);
      if ((expectedRevision === null && current) || (expectedRevision !== null && current?.revision !== expectedRevision)) throw new Error('This session changed in another window. Reopen it to continue safely.');
      if (current && !equal(current.exercise, session.exercise)) throw new Error('A saved session cannot change exercise or direction.');
      if (session.queue.some(id => !id)) throw new Error('Invalid session.');
      const present = await this.db.items.bulkGet(session.queue);
      if (present.some(i => !i)) throw new Error('Session study material is missing.');
      const options = await this.db.items.bulkGet([...(session.vocabularyOptions ?? []), ...validatedAttempts.flatMap(a => a.vocabulary ? [a.vocabulary.optionId] : [])]);
      const byId = new Map([...present, ...options].filter(item => item !== undefined).map(item => [item.id, item]));
      validateVocabularyState(session, byId);
      validateMatching(session, byId);
      if (current?.matching && session.matching && (
        !equal(current.queue, session.queue) || !equal(current.filter, session.filter)
        || !equal(current.matching.definitions, session.matching.definitions)
        || !current.matching.moves.every((move, index) => equal(move, session.matching?.moves[index])))) {
        throw new Error('A saved Matching board and its recorded moves cannot change.');
      }
      validatePracticeState(session, byId.get(session.queue[session.index]));
      if (current?.choiceHints && current.questionStartedAt === session.questionStartedAt && current.index === session.index
        && !current.choiceHints.every((id, index) => session.choiceHints?.[index] === id)) {
        throw new Error('Hints already used on this question must be retained.');
      }
      if (current?.exercise?.type === 'vocabulary-practice' && current.index === session.index && current.vocabularyHints) {
        const { example, eliminated } = current.vocabularyHints;
        if ((example !== undefined && session.vocabularyHints?.example !== example)
          || !eliminated.every((id, index) => session.vocabularyHints?.eliminated[index] === id)) {
          throw new Error('Hints already used on this question must be retained.');
        }
      }
      for (const attempt of validatedAttempts) {
        const item = byId.get(attempt.itemId);
        if (!item) throw new Error('Attempt study material is missing.');
        validateAttempt(attempt, session, item, attempt.vocabulary && byId.get(attempt.vocabulary.optionId));
        if (attempt.vocabulary && (attempt.vocabulary.hints || current?.vocabularyHints)
          && current?.queue[current.index] === attempt.itemId && current.index === session.index) {
          const hints = vocabularyHintUsage(current);
          if (!equal(attempt.vocabulary.hints, hints) || attempt.vocabulary.firstAttempt !== !current.selected.length) {
            throw new Error('Vocabulary attempt does not match the saved question.');
          }
        }
      }
      // Unique attempt IDs and the revision check prevent double awarding on retries.
      if (validatedAttempts.length) await this.db.attempts.bulkAdd(validatedAttempts);
      await this.db.sessions.put(session);
      await this.queue('sessions', [session.id]);
      await this.queue('attempts', attempts.map(a => a.id));
      await this.appendLearning(learningEvents);
    });
  }
  async recordLearning(event: LearningEvent) {
    await this.write(() => this.appendLearning([event]));
  }
  private async appendLearning(events: LearningEvent[]) {
    const ids: string[] = [];
    for (const input of events) {
      const event = LearningEventSchema.parse(input);
      if (!await this.db.items.get(event.itemId)) throw new Error('Learning event refers to missing material.');
      const existing = await this.db.learning_events.get(event.id);
      if (existing) {
        if (!equal(existing, event)) throw new Error('Learning event ID conflicts with existing history.');
        continue;
      }
      if (event.kind === 'view' || event.kind === 'reveal') {
        const observed = await this.db.learning_events.where('[itemId+encounter+kind]').equals([event.itemId, event.encounter, event.kind]).first();
        if (observed) continue;
      }
      await this.db.learning_events.add(event);
      ids.push(event.id);
    }
    if (ids.length) await this.queue('learning_events', ids);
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
      checkGroupCategories(local, incoming);
      // Backups merge additively. Existing local records always win; incompatible
      // immutable item/attempt IDs are rejected before any writes.
      for (const item of incoming.items) {
        const existing = local.items.find(i => i.id === item.id);
        if (existing && (existing.deckId !== item.deckId || contentKey(existing) !== contentKey(item))) throw new Error('An item ID conflicts with local content. Restore into a separate installation.');
      }
      for (const attempt of incoming.attempts) {
        const existing = local.attempts.find(a => a.id === attempt.id);
        const canonical = (a: Attempt) => normaliseRecord('attempts', a);
        if (existing && !equal(canonical(existing), canonical(attempt))) throw new Error('An attempt ID conflicts with local history.');
      }
      for (const event of incoming.learning_events) {
        const existing = local.learning_events.find(row => row.id === event.id);
        if (existing && !equal(existing, event)) throw new Error('A learning event ID conflicts with local history.');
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
