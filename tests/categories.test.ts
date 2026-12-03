import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { createBackup, parseBackup } from '../src/domain/backup';
import { canonicalLocale, categoryForDeck, categoryOf } from '../src/domain/categories';
import { cardSides, evaluateExercise, exerciseFor } from '../src/domain/exercises';
import { legacySetContext } from '../src/domain/learning-sets';
import { defaultFilter, type Attempt, type Card } from '../src/domain/model';
import { nextQuestion, selectExerciseItems, selectItems, startSession, statistics } from '../src/domain/study';
import { normaliseRecord } from '../src/domain/sync';
import { DexieStorage, StudyDatabase } from '../src/storage/dexie';
import { card, fixture, now, question } from './fixtures';

const french = { id: 'fr', name: 'French', language: { targetLocale: 'fr-FR', referenceLocale: 'en' } };
const topic = { id: 'travelling', subjectId: french.id, name: 'Travel' };
const deck = { id: 'greetings', subjectId: french.id, lectureId: topic.id, name: 'Greetings', createdAt: now };
const vocabulary: Card = { ...card, id: 'hello', deckId: deck.id, term: 'Salut', definition: 'Hi', formula: '' };
const languageFilter = { ...defaultFilter, category: 'languages' as const };

function bilingualLibrary() {
  const library = fixture();
  library.subjects.push(french);
  library.lectures.push(topic);
  library.decks.push(deck);
  library.items.push(vocabulary, { ...question, id: 'language-question', deckId: deck.id });
  return library;
}

function typedSession() {
  return startSession('cards', [vocabulary], languageFilter, 'penalised', 'typed', now, 1, 0,
    { type: 'typed-translation', direction: 'reference-first' });
}
const typedAttempt: Attempt = { id: 'response', itemId: vocabulary.id, sessionId: 'typed', at: now,
  responseMs: 2, selected: [], score: 1, perfect: true, policy: 'penalised', recall: null, typedAnswer: 'Salut' };

describe('category boundaries and migration', () => {
  it('routes formats, scopes filters and progress, and leaves the legacy all-content filter intact', () => {
    const lib = bilingualLibrary();
    expect(selectExerciseItems(lib, defaultFilter, 'subjects', 'quick')).toEqual([question]);
    expect(selectExerciseItems(lib, defaultFilter, 'subjects', 'cards')).toEqual([card]);
    expect(selectExerciseItems(lib, defaultFilter, 'subjects', 'typed-translation')).toEqual([]);
    expect(selectExerciseItems(lib, defaultFilter, 'languages', 'quick').map(item => item.id)).toEqual(['language-question']);
    expect(selectExerciseItems(lib, { ...defaultFilter, lectureId: topic.id }, 'languages', 'typed-translation')).toEqual([vocabulary]);
    expect(selectExerciseItems(lib, { ...defaultFilter, deckId: 'd1' }, 'languages', 'translation-cards')).toEqual([]);
    lib.attempts.push(typedAttempt);
    expect(statistics(selectItems(lib, languageFilter), lib.attempts)).toMatchObject({ reviewed: 1, total: 2 });
    expect(selectItems(lib, defaultFilter)).toHaveLength(4);
  });

  it('reads old records as Subjects and upgrades v3 without rewriting records or creating outbox entries', async () => {
    const name = `categories-${crypto.randomUUID()}`;
    const old = new Dexie(name);
    old.version(3).stores({ subjects: 'id', lectures: 'id,subjectId', decks: 'id,subjectId,lectureId',
      items: 'id,deckId,kind', attempts: 'id,itemId,sessionId,at', sessions: 'id,mode,status,updatedAt',
      bookmarks: 'id,at', settings: 'id', syncOutbox: 'key,entity,changedAt', syncVersions: 'key',
      syncConflicts: 'key,entity', syncState: 'id', syncInbox: 'key', syncFlags: 'id' });
    const data = fixture();
    data.bookmarks.push({ id: 'q1', at: now });
    data.settings.push({ id: 'preferences', theme: 'dark' });
    data.items.sort((a, b) => a.id.localeCompare(b.id));
    data.attempts.push({ id: 'mcq-response', itemId: 'q1', sessionId: 'session1', at: now, responseMs: 2,
      selected: ['a', 'c'], score: 1, perfect: true, policy: 'penalised', recall: null });
    const legacy = Object.fromEntries(Object.entries(data).filter(([key]) => key !== 'learning_events'));
    for (const [key, rows] of Object.entries(legacy)) await old.table(key).bulkAdd(rows);
    old.close();
    const storage = new DexieStorage(new StudyDatabase(name), true);
    try {
      const loaded = await storage.load();
      expect(storage.db.verno).toBe(8);
      expect(loaded).toEqual(data);
      expect(categoryOf(loaded.subjects[0])).toBe('subjects');
      expect(await storage.db.syncOutbox.count()).toBe(0);
      expect(parseBackup(JSON.stringify({ format: 'studycompass', version: 1, exportedAt: now, library: legacy }))).toEqual(data);
    } finally { await storage.db.delete(); }
  });

  it('opens both existing set types together without changing persisted history or exercise state', async () => {
    const name = `unified-${crypto.randomUUID()}`;
    const current = new DexieStorage(new StudyDatabase(name));
    const data = bilingualLibrary();
    const saved = typedSession();
    data.sessions.push({ ...saved, filter: { ...saved.filter, lectureId: topic.id }, answered: true, revision: 1 });
    data.attempts.push(typedAttempt);
    data.bookmarks.push({ id: vocabulary.id, at: now });
    await current.restore(data);
    current.db.close();
    const upgraded = new DexieStorage(new StudyDatabase(name), true);
    try {
      const loaded = await upgraded.load();
      expect(categoryForDeck(loaded, 'd1')).toBe('subjects');
      expect(categoryForDeck(loaded, deck.id)).toBe('languages');
      expect(legacySetContext(loaded, loaded.decks.find(set => set.id === deck.id)!)).toBe(topic.name);
      expect(loaded.decks).toEqual(data.decks);
      expect(loaded.lectures).toEqual(data.lectures);
      expect(selectExerciseItems(loaded, defaultFilter, undefined, 'cards').map(item => item.id)).toEqual([card.id, vocabulary.id]);
      expect(selectExerciseItems(loaded, defaultFilter, undefined, 'typed-translation')).toEqual([vocabulary]);
      expect(loaded.sessions).toEqual(data.sessions);
      expect(loaded.attempts).toEqual(data.attempts);
      expect(loaded.bookmarks).toEqual(data.bookmarks);
      expect(parseBackup(createBackup(loaded, now))).toEqual(loaded);
      expect(await upgraded.db.syncOutbox.count()).toBe(0);
    } finally { await upgraded.db.delete(); }
  });

  it('applies a set’s bookmark and missed filters to language flashcards', () => {
    const library = bilingualLibrary();
    const anotherCard = { ...vocabulary, id: 'later', term: 'Au revoir', definition: 'Goodbye' };
    library.items.push(anotherCard);
    library.bookmarks.push({ id: vocabulary.id, at: now }, { id: card.id, at: now });
    library.attempts.push({ ...typedAttempt, itemId: anotherCard.id, score: 0, perfect: false, typedAnswer: 'Wrong' });
    const selected = { ...defaultFilter, deckId: deck.id };
    expect(selectExerciseItems(library, { ...selected, target: 'bookmarked' }, 'languages', 'flashcard-review')).toEqual([vocabulary]);
    expect(selectExerciseItems(library, { ...selected, target: 'incorrect' }, 'languages', 'flashcard-review')).toEqual([anotherCard]);
  });

  it('validates locale and hierarchy, and keeps IDs and outbox metadata when reorganising', async () => {
    const storage = new DexieStorage(new StudyDatabase(crypto.randomUUID()), true);
    try {
      expect(canonicalLocale('fr-fr')).toBe('fr-FR');
      expect(() => canonicalLocale('French!')).toThrow(/language tag/);
      await storage.restore(bilingualLibrary());
      await expect(storage.saveSubject({ ...french, language: { ...french.language, targetLocale: 'bad!' } })).rejects.toThrow();
      await expect(storage.saveSubject({ id: french.id, name: french.name })).rejects.toThrow(/change category/);
      await expect(storage.saveLecture({ ...topic, subjectId: 's1' })).rejects.toThrow(/same category/);
      await expect(storage.saveDeck({ ...deck, subjectId: 's1', lectureId: null })).rejects.toThrow(/same category/);
      await expect(storage.saveDeck({ ...deck, lectureId: 'l1' })).rejects.toThrow(/topic/);
      await storage.saveLecture({ id: 'new-topic', subjectId: french.id, name: ' Basics ' });
      await storage.saveDeck({ ...deck, lectureId: 'new-topic', name: ' Greetings (A1) ' });
      await storage.saveSubject({ ...french, name: ' French A1 ' });
      const loaded = await storage.load();
      expect(loaded.decks.find(d => d.id === deck.id)).toMatchObject({ lectureId: 'new-topic', name: 'Greetings (A1)' });
      expect(loaded.items.find(i => i.id === vocabulary.id)).toEqual(vocabulary);
      expect((await storage.db.syncOutbox.get('subjects:fr'))?.data).toEqual({ ...french, name: 'French A1' });
    } finally { await storage.db.delete(); }
  });
});

describe('shared exercises and typed history', () => {
  it('keeps the same cards in both directions and scores exact NFC translations', () => {
    const session = typedSession();
    expect(exerciseFor(session).interaction).toBe('typed');
    expect(cardSides(vocabulary, session.exercise)).toEqual({ prompt: 'Hi', answer: 'Salut', promptSide: 'referenceLocale', answerSide: 'targetLocale' });
    const forward = { ...session, exercise: { type: 'typed-translation', direction: 'target-first' } } as const;
    const accented = { ...vocabulary, definition: 'Café\nnoir' };
    expect(evaluateExercise(forward, accented, [], null, '  Cafe\u0301\r\nnoir  ').score).toBe(1);
    expect(evaluateExercise(forward, accented, [], null, 'Cafe noir').score).toBe(0);
    expect(evaluateExercise(session, vocabulary, [], null, 'salut').score).toBe(0);
    expect(evaluateExercise(fixture().sessions[0], question, ['a', 'b', 'c'], null).score).toBe(.5);
    expect(nextQuestion({ ...session, answered: true }, [vocabulary], now)).toMatchObject({ status: 'complete', exercise: session.exercise });
    expect(() => startSession('cards', [question], languageFilter, 'penalised', 'bad', now)).toThrow(/match/);
  });

  it('commits typed attempts and settings atomically, round trips v2, and rejects altered scores', async () => {
    const storage = new DexieStorage(new StudyDatabase(crypto.randomUUID()), true);
    try {
      await storage.restore(bilingualLibrary());
      const session = typedSession();
      await storage.commitSession(session, null);
      const answered = { ...session, answered: true, revision: 1 };
      await expect(storage.commitSession(answered, 0, [{ ...typedAttempt, score: 0 }])).rejects.toThrow(/score/);
      await storage.commitSession(answered, 0, [typedAttempt]);
      await expect(storage.commitSession(answered, 0, [typedAttempt])).rejects.toThrow(/another window/);
      await expect(storage.commitSession({ ...answered, exercise: { type: 'typed-translation', direction: 'target-first' } }, 1)).rejects.toThrow(/direction/);
      await storage.preferences({ id: 'preferences', theme: 'dark', autoPronounce: true });
      const backup = createBackup(await storage.load(), now);
      expect(JSON.parse(backup).version).toBe(2);
      expect(parseBackup(backup).attempts).toEqual([typedAttempt]);
      expect(parseBackup(backup).settings[0]).toMatchObject({ autoPronounce: true });
      expect(normaliseRecord('attempts', typedAttempt)).toEqual(typedAttempt);
      expect(() => parseBackup(backup.replace('"typedAnswer": "Salut"', '"typedAnswer": "Bonjour"'))).toThrow(/score/);
    } finally { await storage.db.delete(); }
  });
});
