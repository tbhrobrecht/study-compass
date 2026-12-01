import { describe, expect, it } from 'vitest';
import { createBackup, parseBackup } from '../src/domain/backup';
import { exerciseSettings } from '../src/domain/exercises';
import { mergeLibraries } from '../src/domain/merge';
import { defaultFilter, emptyLibrary, type Attempt, type Card } from '../src/domain/model';
import { nextQuestion, selectExerciseItems, startSession, statistics } from '../src/domain/study';
import { answerVocabulary, nextVocabularyHint, prepareVocabularyQuestion, vocabularyExample, vocabularyOptions, vocabularyQuestion, vocabularyQueue, vocabularyResults, vocabularySchedule } from '../src/domain/vocabulary-practice';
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
      expect(JSON.parse(backup).version).toBe(4);
      expect(parseBackup(backup)).toEqual(loaded);
      expect(() => parseBackup(backup.replace('"optionId": "merci"', '"optionId": "missing"'))).toThrow(/vocabulary attempt/);
      expect((await storage.db.syncOutbox.get('attempts:right'))?.data).toMatchObject({ vocabulary: { firstAttempt: false, optionId: 'bonjour' } });
      expect(right.attempt).toMatchObject({ perfect: false, score: 0 });
      expect(vocabularyResults([right.attempt!]).resolved).toBe(1);
    } finally { await storage.db.delete(); }
  });

  it('uses a target-language example only when it contains the prompt and omits the answer', () => {
    const data = library();
    const question = vocabularyQuestion(prepareVocabularyQuestion(practice(), data), data.items)!;
    const example = (value: string) => vocabularyExample({ ...question, metadata: { 'example_sentence': value, 'sentence translation': 'Hello there!' } });
    expect(example('Bonjour, comment allez-vous ?')).toBe('Bonjour, comment allez-vous ?');
    expect(example('Bonjour means “HÉLLO.”')).toBeUndefined();
    expect(example('Bonjour and good days!')).toBeUndefined();
    expect(example('Bonsoir, comment allez-vous ?')).toBeUndefined();
    expect(example('Bonjour !')).toBeUndefined();
    const hanzi = { ...question, question: '咖啡', options: [{ id: 'a' as const, text: 'coffee' }], metadata: { 'Example Sentence': '我每天喝咖啡。' } };
    expect(vocabularyExample(hanzi)).toBe('我每天喝咖啡。');
  });

  it.each([2, 3, 4])('eliminates up to every wrong choice with %i choices and awards proportional credit', count => {
    const data = library();
    data.items = data.items.slice(0, count);
    let session = prepareVocabularyQuestion(practice(), data, () => 0);
    const question = vocabularyQuestion(session, data.items)!;
    expect(answerVocabulary(session, question, 'a', 'independent', now)?.attempt).toMatchObject({ score: 1, perfect: true });
    for (let used = 1; used < count; used++) {
      const vocabularyHints = nextVocabularyHint(session, question)!;
      const eliminated = vocabularyHints.eliminated.at(-1)!;
      expect(vocabularyHints.eliminated).toHaveLength(used);
      expect(eliminated).not.toBe('a');
      session = { ...session, vocabularyHints };
      expect(answerVocabulary(session, question, eliminated, 'invalid', now)).toBeUndefined();
      expect(answerVocabulary(session, question, 'a', 'assisted', now)?.attempt).toMatchObject({
        perfect: false, score: (count - 1 - used) / (count - 1), vocabulary: { hints: { used, limit: count - 1 } },
      });
    }
    expect(nextVocabularyHint(session, question)).toBeUndefined();
  });

  it('keeps assistance sticky through persistence, backup and conflicting first attempts', async () => {
    const data = library();
    data.items[0] = { ...bonjour, metadata: { example: 'Bonjour, comment allez-vous ?' } };
    const session = prepareVocabularyQuestion(practice(), data, () => 0);
    const question = vocabularyQuestion(session, data.items)!;
    const independent = answerVocabulary(session, question, 'a', 'independent', now)!.attempt!;
    const storage = new DexieStorage(new StudyDatabase(crypto.randomUUID()), true);
    try {
      await storage.restore(data);
      await storage.commitSession(session, null);
      const withExample = { ...session, vocabularyHints: nextVocabularyHint(session, question), revision: 1 };
      expect(withExample.vocabularyHints).toEqual({ example: 'Bonjour, comment allez-vous ?', eliminated: [] });
      await storage.commitSession(withExample, 0);
      await expect(storage.commitSession({ ...session, revision: 1 }, 0)).rejects.toThrow(/another window/);
      await expect(storage.commitSession({ ...session, revision: 2 }, 1)).rejects.toThrow(/retained/);
      await storage.restore({ ...data, sessions: [session] });
      const restored = parseBackup(createBackup(await storage.load(), now)).sessions[0];
      expect(restored).toEqual(withExample);
      const vocabularyHints = nextVocabularyHint(restored, question)!;
      expect(vocabularyHints).toMatchObject({ example: 'Bonjour, comment allez-vous ?', eliminated: ['b'] });
      await storage.commitSession({ ...restored, vocabularyHints, revision: 2 }, 1);
      const saved = (await storage.load()).sessions[0];
      const right = answerVocabulary(saved, question, 'a', 'right', now)!;
      await expect(storage.commitSession(right.next, 2, [independent])).rejects.toThrow(/saved question/);
      await storage.commitSession(right.next, 2, [right.attempt!]);
      expect(nextVocabularyHint(right.next, question)).toBeUndefined();
      expect(nextQuestion(right.next, data.items, now).vocabularyHints).toBeUndefined();
      expect(right.attempt).toMatchObject({ score: 0.5, perfect: false, vocabulary: { hints: { used: 2, limit: 4 } } });
      const history = [independent, ...(await storage.load()).attempts];
      expect(vocabularyResults(history)).toMatchObject({ correct: 0, assisted: 1, resolved: 1, wrong: 0, credit: 0.5 });
      expect(statistics(data.items, history)).toMatchObject({ accuracy: 0, average: 0.5, attempts: 1, incorrect: 1 });
      expect(vocabularySchedule(history).get(bonjour.id)).toEqual({ due: Date.parse(now), streak: 0 });
      const competing = answerVocabulary(session, question, 'b', 'later-incorrect', '2026-01-03T00:00:00.000Z')!.attempt!;
      expect(vocabularyResults([independent, competing, right.attempt!]).credit).toBe(0);
      expect(vocabularyResults([right.attempt!, independent, competing]).credit).toBe(0);
      const fullyAssisted = { ...saved, vocabularyHints: { ...vocabularyHints, eliminated: ['b', 'c', 'd'] } } satisfies typeof saved;
      expect(answerVocabulary(fullyAssisted, question, 'a', 'full', now)?.attempt).toMatchObject({ score: 0 });
    } finally { await storage.db.delete(); }
  });

  it('accepts legacy results and rejects a hint that eliminates a correct or previously guessed option', () => {
    const data = library();
    const session = prepareVocabularyQuestion(practice(), data, () => 0);
    const question = vocabularyQuestion(session, data.items)!;
    const retry = answerVocabulary(session, question, 'b', 'wrong', now)!;
    const right = answerVocabulary(retry.next, question, 'a', 'right', now)!;
    const legacy = { ...right.attempt!, perfect: true, score: 1, vocabulary: { optionId: bonjour.id, firstAttempt: false } };
    const backup = createBackup({ ...data, sessions: [retry.next], attempts: [legacy] }, now);
    expect(JSON.parse(backup).version).toBe(3);
    expect(parseBackup(backup).attempts).toEqual([legacy]);
    expect(nextVocabularyHint(retry.next, question)?.eliminated).toEqual(['c']);
    for (const id of ['a', 'b'] as const) {
      expect(() => createBackup({ ...data, sessions: [{ ...retry.next, vocabularyHints: { eliminated: [id] } }] }, now)).toThrow(/invalid vocabulary hints/i);
    }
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
