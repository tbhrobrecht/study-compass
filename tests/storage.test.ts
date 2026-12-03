import Dexie from 'dexie';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DexieStorage, StudyDatabase } from '../src/storage/dexie';
import { createBackup, parseBackup } from '../src/domain/backup';
import { emptyLibrary, type Attempt, type Library } from '../src/domain/model';
import { sessionLearningEvents, type LearningEvent } from '../src/domain/learning-events';
import { projectMastery } from '../src/domain/mastery';
import { parseCsv } from '../src/domain/csv';
import { fixture, now, question } from './fixtures';

let store: DexieStorage;
beforeEach(() => { store = new DexieStorage(new StudyDatabase(`test-${crypto.randomUUID()}`)); });
afterEach(async () => { await store.db.delete(); });
const attempt = (): Attempt => ({ id: 'a1', itemId: 'q1', sessionId: 'session1', at: now, selected: ['a'], score: .5, perfect: false, responseMs: 1250, policy: 'penalised', recall: null });

describe('transactional local storage', () => {
  it('persists a library and session across database reopen', async () => {
    await store.restore(fixture());
    const s = (await store.load()).sessions[0];
    await store.commitSession({ ...s, selected: ['a'], answered: true, revision: 1 }, 0, [attempt()]);
    const name = store.db.name;
    store.db.close();
    store = new DexieStorage(new StudyDatabase(name));
    const data = await store.load();
    expect(data.items).toHaveLength(2); expect(data.sessions[0]).toMatchObject({ selected: ['a'], answered: true, revision: 1 });
    expect(data.attempts[0]).toEqual(attempt());
  });
  it('commits learning events with session revisions and ignores a repeated reveal slot after reopen', async () => {
    await store.restore(fixture());
    const session = fixture().sessions[0];
    const event = sessionLearningEvents(null, session, () => crypto.randomUUID())[0];
    const bad = { ...event, id: crypto.randomUUID(), itemId: 'missing' };
    await expect(store.commitSession({ ...session, revision: 1 }, 0, [], [event, bad])).rejects.toThrow('missing material');
    expect((await store.load()).sessions[0].revision).toBe(0);
    expect((await store.load()).learning_events).toEqual([]);
    await store.commitSession({ ...session, revision: 1 }, 0, [], [event]);
    const reveal = { id: crypto.randomUUID(), itemId: question.id, encounter: event.encounter, at: now,
      kind: 'reveal', elapsedMs: 1000 } satisfies LearningEvent;
    await store.recordLearning(reveal);
    const name = store.db.name;
    store.db.close();
    store = new DexieStorage(new StudyDatabase(name));
    await store.recordLearning({ ...reveal, id: crypto.randomUUID() });
    const data = await store.load();
    expect(data.learning_events).toHaveLength(2);
    expect(projectMastery(data.learning_events).get(question.id)).toMatchObject({ exposures: 1, reveals: 1, score: 5 });
    const backup = createBackup(data, now);
    expect(JSON.parse(backup).version).toBe(5);
    expect(parseBackup(backup)).toEqual(data);
  });

  it('imports only new content and preserves IDs and existing history', async () => {
    await store.restore(fixture());
    const s = fixture().sessions[0];
    await store.commitSession({ ...s, revision: 1 }, 0, [attempt()]);
    const preview = parseCsv('term,definition,formula\nContribution margin,Revenue minus variable costs.,CM = R − VC\nNew,Definition,');
    expect(await store.importItems('d1', preview.rows, () => crypto.randomUUID(), now)).toBe(1);
    expect(await store.importItems('d1', preview.rows, () => crypto.randomUUID(), now)).toBe(0);
    const data = await store.load(); expect(data.items).toHaveLength(3); expect(data.items.some(i => i.id === 'c1')).toBe(true); expect(data.attempts).toHaveLength(1);
  });
  it('isolates duplicate detection per independent deck', async () => {
    await store.restore(fixture());
    await store.saveDeck({ ...fixture().decks[0], id: 'd2' });
    expect(await store.importItems('d2', [question], () => 'independent', now)).toBe(1);
  });
  it('rolls back an entire import if a generated ID conflicts', async () => {
    await store.restore(fixture());
    const rows = parseCsv('term,definition\nNew,new\nAnother,another').rows;
    await expect(store.importItems('d1', rows, () => 'c1', now)).rejects.toThrow();
    expect((await store.load()).items).toHaveLength(2);
  });
  it('rolls back session changes when duplicate attempts fail', async () => {
    await store.restore(fixture()); const s = fixture().sessions[0];
    await store.commitSession({ ...s, revision: 1 }, 0, [attempt()]);
    await expect(store.commitSession({ ...s, revision: 2 }, 1, [attempt()])).rejects.toThrow();
    expect((await store.load()).sessions[0].revision).toBe(1);
  });
  it('detects stale concurrent session writes without duplicating credit', async () => {
    await store.restore(fixture()); const s = fixture().sessions[0];
    const results = await Promise.allSettled([store.commitSession({ ...s, revision: 1 }, 0, [attempt()]), store.commitSession({ ...s, revision: 1 }, 0, [{ ...attempt(), id: 'a2' }])]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1); expect((await store.load()).attempts).toHaveLength(1);
  });
  it('validates hierarchy and moves decks without changing item identity', async () => {
    await store.restore(fixture());
    await expect(store.saveDeck({ ...fixture().decks[0], subjectId: 'missing' })).rejects.toThrow();
    await store.saveSubject({ id: 's2', name: 'Economics' });
    await expect(store.saveDeck({ ...fixture().decks[0], subjectId: 's2' })).rejects.toThrow();
    await store.saveDeck({ ...fixture().decks[0], subjectId: 's2', lectureId: null });
    expect((await store.load()).items[0].deckId).toBe('d1');
  });
});

describe('portable backup and restore', () => {
  it('round trips a complete library with history, preferences and bookmarks', async () => {
    const data = fixture(); data.attempts = [attempt()]; data.bookmarks = [{ id: 'q1', at: now }]; data.settings = [{ id: 'preferences', theme: 'dark' }];
    const restored = parseBackup(createBackup(data, now));
    expect(restored).toEqual(data);
    await store.restore(restored); await store.restore(restored);
    const loaded = await store.load();
    expect(loaded.items).toHaveLength(2); expect(loaded.attempts).toEqual([attempt()]); expect(loaded.bookmarks).toEqual(data.bookmarks); expect(loaded.settings).toEqual(data.settings);
  });
  it('merges missing records and preserves newer local names and preferences', async () => {
    const data = fixture(); await store.restore(data);
    await store.saveSubject({ id: 's1', name: 'Renamed locally' });
    await store.preferences({ id: 'preferences', theme: 'dark' });
    const incoming = { ...data, attempts: [attempt()], settings: [{ id: 'preferences', theme: 'light' }] } as Library;
    await store.restore(incoming);
    const local = await store.load(); expect(local.subjects[0].name).toBe('Renamed locally'); expect(local.settings[0].theme).toBe('dark'); expect(local.attempts).toHaveLength(1);
  });
  it('accepts its own exported history regardless of JSON property and selection order', async () => {
    const data = fixture(); data.attempts = [{ ...attempt(), selected: ['c', 'a'], score: 1, perfect: true }];
    await store.restore(data);
    const backup = parseBackup(createBackup(await store.load(), now));
    backup.attempts[0].selected = ['a', 'c'];
    await expect(store.restore(backup)).resolves.toBeUndefined();
    expect((await store.load()).attempts).toHaveLength(1);
  });
  it.each([
    (d: Library) => { d.items[0].deckId = 'missing'; },
    (d: Library) => { d.decks[0].lectureId = 'missing'; },
    (d: Library) => { d.items.push(d.items[0]); },
    (d: Library) => { d.sessions[0].queue = ['missing']; },
    (d: Library) => { d.sessions[0].index = 99; },
    (d: Library) => { d.sessions[0].optionOrder = ['a', 'b']; },
    (d: Library) => { d.attempts = [{ ...attempt(), score: 1 }]; },
    (d: Library) => { d.bookmarks = [{ id: 'missing', at: now }]; },
    (d: Library) => { d.attempts = [{ ...attempt(), sessionId: 'missing' }]; },
  ])('rejects invalid references and inconsistent scores without changing local storage', async mutate => {
    const data = fixture(); mutate(data);
    await expect(store.restore(data)).rejects.toThrow(); expect(await store.load()).toEqual(emptyLibrary());
  });
  it('rejects unknown versions, malformed JSON, missing fields and invalid timestamps', () => {
    const valid = createBackup(fixture(), now);
    expect(() => parseBackup(valid.replace('"version": 2', '"version": 99'))).toThrow();
    expect(() => parseBackup('{')).toThrow(); expect(() => parseBackup('{}')).toThrow();
    expect(() => parseBackup(valid.replace(now, 'yesterday'))).toThrow();
  });
  it('rejects conflicting item IDs atomically', async () => {
    await store.restore(fixture());
    const other = fixture(); other.items[0] = { ...question, question: 'Different question' };
    await expect(store.restore(other)).rejects.toThrow('conflicts');
    expect((await store.load()).items.find(i => i.id === 'q1')).toMatchObject({ question: question.question });
  });
});

describe('schema migration', () => {
  it('upgrades v1 without losing material or sessions', async () => {
    const name = store.db.name; store.db.close();
    const old = new Dexie(name);
    old.version(1).stores({ subjects: 'id', lectures: 'id,subjectId', decks: 'id,subjectId,lectureId', items: 'id,deckId,kind', attempts: 'id,itemId,sessionId,at', sessions: 'id,mode,status', settings: 'id' });
    await old.open(); await old.table('items').add(question);
    const sessionV1 = Object.fromEntries(Object.entries(fixture().sessions[0]).filter(([key]) => !['revision', 'updatedAt'].includes(key)));
    await old.table('sessions').add(sessionV1); old.close();
    store = new DexieStorage(new StudyDatabase(name));
    const data = await store.load(); expect(data.items).toEqual([question]); expect(data.bookmarks).toEqual([]); expect(data.sessions[0]).toMatchObject({ revision: 0, updatedAt: now });
  });
});
