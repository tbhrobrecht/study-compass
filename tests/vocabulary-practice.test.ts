import { describe, expect, it } from 'vitest';
import { createBackup, parseBackup } from '../src/domain/backup';
import { exerciseSettings } from '../src/domain/exercises';
import { mergeLibraries } from '../src/domain/merge';
import { defaultFilter, emptyLibrary, type Attempt, type Card } from '../src/domain/model';
import { nextQuestion, selectExerciseItems, startSession, statistics } from '../src/domain/study';
import { answerVocabulary, prepareVocabularyQuestion, vocabularyOptions, vocabularyQuestion, vocabularyQueue, vocabularyResults, vocabularySchedule } from '../src/domain/vocabulary-practice';
import { DexieStorage, StudyDatabase } from '../src/storage/dexie';
import { card, now } from './fixtures';

const withText = (id: string, term: string, definition: string, deckId = 'french'): Card => ({ ...card, id, term, definition, deckId });
const bonjour = withText('bonjour', 'Bonjour', 'Hello; Good day');
const merci = withText('merci', 'Merci', 'Thank you');
const oui = withText('oui', 'Oui', 'Yes');
const non = withText('non', 'Non', 'No');
const library = () => ({ ...emptyLibrary(), items: [bonjour, merci, oui, non],
  subjects: [{ id: 'fr', name: 'French', language: { targetLocale: 'fr', referenceLocale: 'en' } }],
  lectures: [{ id: 'travel', subjectId: 'fr', name: 'Travel' }],
  decks: [{ id: 'french', subjectId: 'fr', lectureId: 'travel', name: 'Everyday French', createdAt: now }] });
const filter = { ...defaultFilter, category: 'languages' as const, deckId: 'french' };
const practice = () => startSession('cards', [bonjour], filter, 'all-or-nothing', 'practice', now, 1, 0, exerciseSettings('vocabulary-practice', 'reference-first'));

describe('vocabulary practice', () => {
  it('excludes duplicates, same-term alternatives and overlapping translations', () => {
    const pool = [bonjour, withText('alt', 'BONJOUR!', 'Greetings'), withText('hello', 'Salut', ' hello! '),
      withText('greetings', 'Bonsoir', 'Greetings (formal)'), withText('other', 'Bon matin', 'Morning / GOOD DAY'),
      merci, withText('thanks', 'Remercier', 'Thank you; To thank'), oui];
    const selected = vocabularyOptions(bonjour, pool, () => 0.999);
    expect(selected).toEqual(['bonjour', 'merci', 'oui']);
    expect(vocabularyOptions(bonjour, [bonjour])).toEqual(['bonjour']);
  });

  it('draws options from the active set or topic and shuffles stable answer IDs', () => {
    const data = library();
    data.decks.push({ ...data.decks[0], id: 'second' }, { ...data.decks[0], id: 'unrelated', lectureId: '' });
    data.items = [bonjour, withText('end', 'Fin', 'End', 'second'), withText('no', 'Non', 'No', 'unrelated'), merci];
    const base = practice();
    const first = prepareVocabularyQuestion(base, data, () => 0);
    const second = prepareVocabularyQuestion(base, data, () => 0.999);
    expect(first.vocabularyOptions).toEqual(['bonjour', 'merci']);
    expect(first.optionOrder).toEqual(['b', 'a']);
    expect(second.optionOrder).toEqual(['a', 'b']);
    const topic = prepareVocabularyQuestion({ ...base, filter: { ...filter, deckId: '', lectureId: 'travel' } }, data);
    expect(topic.vocabularyOptions).toEqual(expect.arrayContaining(['bonjour', 'merci', 'end']));
    expect(topic.vocabularyOptions).toHaveLength(3);
    expect(vocabularyQuestion(topic, data.items)?.question).toBe('Bonjour');
  });

  it('saves wrong guesses and option order, credits the first try and resolves after correction', async () => {
    const data = library();
    const storage = new DexieStorage(new StudyDatabase(crypto.randomUUID()), true);
    try {
      await storage.restore(data);
      const session = prepareVocabularyQuestion(practice(), data, () => 0.999);
      const question = vocabularyQuestion(session, data.items)!;
      expect(question.options).toHaveLength(4);
      await storage.commitSession(session, null);
      const wrong = answerVocabulary(session, question, 'b', 'wrong', now)!;
      await storage.commitSession(wrong.next, 0, [wrong.attempt!]);
      const saved = (await storage.load()).sessions[0];
      expect(saved).toMatchObject({ answered: false, selected: ['b'], optionOrder: session.optionOrder, vocabularyOptions: session.vocabularyOptions });
      expect(answerVocabulary(saved, question, 'b', 'duplicate', now)).toBeUndefined();
      expect(() => nextQuestion(saved, data.items, now)).toThrow(/correct translation/);
      const right = answerVocabulary(saved, question, 'a', 'right', now)!;
      await expect(storage.commitSession(right.next, 0, [right.attempt!])).rejects.toThrow(/another window/);
      await storage.commitSession(right.next, 1, [right.attempt!]);
      await storage.commitSession(nextQuestion(right.next, data.items, now), 2);
      const loaded = await storage.load();
      expect(loaded.sessions[0]).toMatchObject({ status: 'complete', optionOrder: [], selected: [] });
      expect(loaded.sessions[0].vocabularyOptions).toBeUndefined();
      expect(vocabularyResults(loaded.attempts)).toMatchObject({ correct: 0, resolved: 1, wrong: 1 });
      expect(statistics(data.items, loaded.attempts)).toMatchObject({ accuracy: 0, reviewed: 1, attempts: 1, incorrect: 1 });
      const backup = createBackup(loaded, now);
      expect(JSON.parse(backup).version).toBe(3);
      expect(parseBackup(backup)).toEqual(loaded);
      expect(() => parseBackup(backup.replace('"optionId": "merci"', '"optionId": "missing"'))).toThrow(/vocabulary attempt/);
      expect((await storage.db.syncOutbox.get('attempts:right'))?.data).toMatchObject({ vocabulary: { firstAttempt: false, optionId: 'bonjour' } });
    } finally { await storage.db.delete(); }
  });

  it('prioritises missed over due and new vocabulary, ignores retries and spaces first-try successes', () => {
    const t = (day: number) => new Date(Date.parse(now) + day * 86_400_000).toISOString();
    const attempt = (id: string, itemId: string, day: number, perfect: boolean, firstAttempt = true, sessionId = id): Attempt => ({
      id, sessionId, itemId, at: t(day), responseMs: 50, selected: [perfect ? 'a' : 'b'], perfect, score: Number(perfect), policy: 'all-or-nothing', recall: null,
      vocabulary: { optionId: perfect ? itemId : 'other', firstAttempt },
    });
    const history = [attempt('wrong', bonjour.id, 0, false), attempt('right', bonjour.id, 0, true, false, 'wrong'),
      attempt('first', merci.id, 0, true), attempt('early', merci.id, 0.5, true), attempt('due', merci.id, 1, true), attempt('future', non.id, 3, true)];
    expect(vocabularySchedule(history).get(merci.id)).toEqual({ streak: 2, due: Date.parse(t(4)) });
    expect(vocabularyQueue([oui, non, merci, bonjour], history, t(3)).map(i => i.id)).toEqual(['bonjour', 'oui']);
    expect(vocabularyQueue([oui, non, merci, bonjour], history, t(4))[0].id).toBe(bonjour.id);
    expect(vocabularyQueue([non], history, t(3))).toEqual([non]);
    expect(selectExerciseItems({ ...library(), attempts: history }, { ...filter, target: 'incorrect' }, 'languages', 'vocabulary-practice')).toEqual([bonjour]);
    expect(selectExerciseItems({ ...library(), attempts: history }, { ...filter, target: 'incorrect' }, 'languages', 'flashcard-review')).toEqual(library().items);
  });

  it('makes forced choices unscored and remaps saved distractor identities during a library merge', () => {
    const data = library();
    const solo = prepareVocabularyQuestion(practice(), { ...data, items: [bonjour] });
    expect(answerVocabulary(solo, vocabularyQuestion(solo, [bonjour])!, 'a', 'forced', now)).toMatchObject({ next: { answered: true }, attempt: undefined });
    const active = prepareVocabularyQuestion(practice(), data, () => 0.999);
    const wrong = answerVocabulary(active, vocabularyQuestion(active, data.items)!, 'b', 'guess', now)!;
    const merged = mergeLibraries({ ...data, items: [bonjour, { ...merci, id: 'canonical' }, oui, non] },
      { ...data, sessions: [wrong.next], attempts: [wrong.attempt!] });
    expect(merged.library.sessions[0].vocabularyOptions).toEqual(['bonjour', 'canonical', 'oui', 'non']);
    expect(merged.library.attempts[0].vocabulary?.optionId).toBe('canonical');
  });
});
