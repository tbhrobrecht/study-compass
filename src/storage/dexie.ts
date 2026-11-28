import Dexie, { type Table } from 'dexie';
import { type Subject, type Lecture, type Deck, type Item, type Attempt, type Session, type Bookmark, type Settings, type Library, type Draft, contentKey, ItemSchema, AttemptSchema, validateQuestion } from '../domain/model';
import { validateLibrary } from '../domain/backup';
import type { StudyStorage } from '../ports/storage';

export class StudyDatabase extends Dexie {
  subjects!: Table<Subject>; lectures!: Table<Lecture>; decks!: Table<Deck>;
  items!: Table<Item>; attempts!: Table<Attempt>; sessions!: Table<Session>;
  bookmarks!: Table<Bookmark>; settings!: Table<Settings>;
  constructor(name = 'studycompass') {
    super(name);
    this.version(1).stores({ subjects: 'id', lectures: 'id,subjectId', decks: 'id,subjectId,lectureId',
      items: 'id,deckId,kind', attempts: 'id,itemId,sessionId,at', sessions: 'id,mode,status', settings: 'id' });
    this.version(2).stores({ bookmarks: 'id,at', sessions: 'id,mode,status,updatedAt' }).upgrade(async tx => {
      await tx.table('sessions').toCollection().modify(s => { s.revision ??= 0; s.updatedAt ??= s.startedAt; });
    });
    this.on('versionchange', () => this.close());
  }
}

export class DexieStorage implements StudyStorage {
  constructor(readonly db = new StudyDatabase()) {}
  async load(): Promise<Library> {
    return this.db.transaction('r', this.db.tables, async () => ({
      subjects: await this.db.subjects.toArray(), lectures: await this.db.lectures.toArray(),
      decks: await this.db.decks.toArray(), items: await this.db.items.toArray(),
      attempts: await this.db.attempts.toArray(), sessions: await this.db.sessions.toArray(),
      bookmarks: await this.db.bookmarks.toArray(), settings: await this.db.settings.toArray(),
    }));
  }
  async saveSubject(subject: Subject) {
    if (!subject.name.trim()) throw new Error('A subject needs a name.');
    await this.db.subjects.put({ ...subject, name: subject.name.trim() });
  }
  async saveLecture(lecture: Lecture) {
    if (!lecture.name.trim()) throw new Error('A lecture needs a name.');
    await this.db.transaction('rw', [this.db.subjects, this.db.lectures, this.db.decks], async () => {
      if (!await this.db.subjects.get(lecture.subjectId)) throw new Error('Choose an existing subject.');
      const original = await this.db.lectures.get(lecture.id);
      if (original && original.subjectId !== lecture.subjectId && await this.db.decks.where('lectureId').equals(lecture.id).count()) throw new Error('Move decks out of this lecture before changing its subject.');
      await this.db.lectures.put({ ...lecture, name: lecture.name.trim() });
    });
  }
  async saveDeck(deck: Deck) {
    if (!deck.name.trim()) throw new Error('A deck needs a name.');
    await this.db.transaction('rw', [this.db.subjects, this.db.lectures, this.db.decks], async () => {
      if (!await this.db.subjects.get(deck.subjectId)) throw new Error('Choose an existing subject.');
      if (deck.lectureId && (await this.db.lectures.get(deck.lectureId))?.subjectId !== deck.subjectId) throw new Error('Choose a lecture in this subject.');
      await this.db.decks.put({ ...deck, name: deck.name.trim() });
    });
  }
  async importItems(deckId: string, rows: Draft[], makeId: () => string, now: string): Promise<number> {
    return this.db.transaction('rw', [this.db.decks, this.db.items], async () => {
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
      return additions.length;
    });
  }
  async commitSession(session: Session, expectedRevision: number | null, attempts: Attempt[] = []) {
    await this.db.transaction('rw', [this.db.sessions, this.db.attempts, this.db.items], async () => {
      const current = await this.db.sessions.get(session.id);
      if ((expectedRevision === null && current) || (expectedRevision !== null && current?.revision !== expectedRevision)) throw new Error('This session changed in another window. Reopen it to continue safely.');
      if (session.queue.some(id => !id)) throw new Error('Invalid session.');
      const present = await this.db.items.bulkGet(session.queue);
      if (present.some(i => !i)) throw new Error('Session study material is missing.');
      // Unique attempt IDs and the revision check prevent double awarding on retries.
      if (attempts.length) await this.db.attempts.bulkAdd(attempts);
      await this.db.sessions.put(session);
    });
  }
  async bookmark(id: string, enabled: boolean, at: string) {
    if (enabled) await this.db.bookmarks.put({ id, at });
    else await this.db.bookmarks.delete(id);
  }
  async preferences(settings: Settings) { await this.db.settings.put(settings); }
  async restore(incoming: Library) {
    validateLibrary(incoming);
    await this.db.transaction('rw', this.db.tables, async () => {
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
      }
    });
  }
}
