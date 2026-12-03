import { validateMatching } from './matching';
import { gradeTranslation } from './typed-translation';
import { categoryOf } from './categories';
import { z } from 'zod';
import { AnswerId, AttemptSchema, BookmarkSchema, DeckSchema, ItemSchema, LectureSchema, SessionSchema, SettingsSchema, SubjectSchema, type Item, type Library, type Session, validateQuestion } from './model';
import { evaluateExercise, exerciseFor, normaliseTranslation } from './exercises';
import { LearningEventSchema } from './learning-events';
import { vocabularyCredit } from './vocabulary-practice';

const BackupSchema = z.object({
  format: z.literal('studycompass'), version: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(5), z.literal(6)]), exportedAt: z.string().datetime({ offset: true }),
  library: z.object({ subjects: z.array(SubjectSchema), lectures: z.array(LectureSchema), decks: z.array(DeckSchema),
    items: z.array(ItemSchema), attempts: z.array(AttemptSchema), sessions: z.array(SessionSchema),
    bookmarks: z.array(BookmarkSchema), settings: z.array(SettingsSchema), learning_events: z.array(LearningEventSchema).default([]) }),
});

export function validateLibrary(lib: Library): void {
  for (const rows of Object.values(lib) as { id: string }[][]) {
    if (new Set(rows.map(r => r.id)).size !== rows.length) throw new Error('Backup contains duplicate identifiers.');
  }
  const subjects = new Set(lib.subjects.map(s => s.id));
  const lectures = new Map(lib.lectures.map(l => [l.id, l]));
  const decks = new Map(lib.decks.map(d => [d.id, d]));
  const items = new Map(lib.items.map(i => [i.id, i]));
  const sessions = new Map(lib.sessions.map(s => [s.id, s]));
  for (const lecture of lib.lectures) if (!subjects.has(lecture.subjectId)) throw new Error('Lecture has a missing subject.');
  for (const deck of lib.decks) if (!subjects.has(deck.subjectId) || (deck.lectureId !== null && lectures.get(deck.lectureId)?.subjectId !== deck.subjectId)) throw new Error('Deck has an invalid subject or lecture.');
  for (const item of lib.items) {
    if (!decks.has(item.deckId)) throw new Error('Study material has a missing deck.');
    if (item.kind === 'mcq') { const error = validateQuestion(item); if (error) throw new Error(error); }
  }
  for (const b of lib.bookmarks) if (!items.has(b.id)) throw new Error('Bookmark has missing study material.');
  for (const event of lib.learning_events) if (!items.has(event.itemId)) throw new Error('Learning event has missing study material.');
  for (const s of lib.sessions) {
    if (s.queue.some(id => !items.has(id)) || s.index > s.queue.length || (s.status === 'active' && s.index >= s.queue.length)) throw new Error('Session contains invalid study material or position.');
    const exercise = exerciseFor(s);
    validatePracticeState(s, items.get(s.queue[s.index]));
    if (exercise.mode !== s.mode || s.queue.some(id => items.get(id)!.kind !== exercise.itemKind)
      || (s.exercise && (!s.filter.category || !exercise.categories.includes(s.filter.category)))) throw new Error('Session contains incompatible material.');
    validateVocabularyState(s, items);
    validateMatching(s, items);
    if (s.exercise && exercise.interaction !== 'vocabulary' && (s.selected.length || s.optionOrder.length || (exercise.interaction === 'typed' && s.revealed))) throw new Error('Invalid translation session state.');
    if (s.deadline && (s.mode !== 'exam' || Date.parse(s.deadline) <= Date.parse(s.startedAt))) throw new Error('Invalid exam deadline.');
    if (new Set(s.selected).size !== s.selected.length || new Set(s.optionOrder).size !== s.optionOrder.length) throw new Error('Session has duplicate answer identifiers.');
    const current = items.get(s.queue[s.index]);
    if (current?.kind === 'mcq' && (s.optionOrder.length !== current.options.length || s.optionOrder.some(id => !current.options.some(o => o.id === id)) || s.selected.some(id => !s.optionOrder.includes(id)))) throw new Error('Session answer mapping is invalid.');
    if (s.filter.subjectId && !subjects.has(s.filter.subjectId)) throw new Error('Session filter has a missing subject.');
    if (s.filter.lectureId && !lectures.has(s.filter.lectureId)) throw new Error('Session filter has a missing lecture.');
    if (s.filter.deckId && !decks.has(s.filter.deckId)) throw new Error('Session filter has a missing deck.');
  }
  for (const a of lib.attempts) {
    const item = items.get(a.itemId);
    const session = sessions.get(a.sessionId);
    if (!item || !session || !session.queue.includes(a.itemId)) throw new Error('Attempt has missing study material or session.');
    validateAttempt(a, session, item, a.vocabulary && items.get(a.vocabulary.optionId));
  }
}

export function validatePracticeState(session: Session, current?: Item) {
  if (session.practiceOrder && session.mode !== 'quick' && session.exercise?.type !== 'vocabulary-practice' && session.exercise?.type !== 'typed-translation') throw new Error('Invalid practice ordering.');
  if (session.typedHints && (session.exercise?.type !== 'typed-translation' || session.status !== 'active')) throw new Error('Invalid translation hints.');
  const hints = session.choiceHints;
  if (hints && (session.mode !== 'quick' || session.status !== 'active' || current?.kind !== 'mcq'
    || !hints.length || new Set(hints).size !== hints.length
    || hints.some(id => !session.optionOrder.includes(id) || current.correct.includes(id) || session.selected.includes(id)))) {
    throw new Error('Invalid question hints.');
  }
}

export function validateVocabularyState(session: Session, items: ReadonlyMap<string, Item>) {
  const options = session.vocabularyOptions;
  const hints = session.vocabularyHints;
  const practice = session.exercise?.type === 'vocabulary-practice';
  if (!practice && !options && !hints) return;
  if (!practice || session.mode !== 'cards' || session.filter.category !== 'languages' || session.policy !== 'all-or-nothing'
    || session.revealed || session.deadline || (session.practiceOrder !== 'adaptive' && new Set(session.queue).size !== session.queue.length)) throw new Error('Invalid vocabulary practice session.');
  if (session.status === 'complete') {
    if (options || hints || session.optionOrder.length || session.selected.length || session.answered || session.index !== session.queue.length) throw new Error('Invalid completed vocabulary practice.');
    return;
  }
  if (!options || options[0] !== session.queue[session.index] || new Set(options).size !== options.length
    || options.some(id => items.get(id)?.kind !== 'card') || session.optionOrder.length !== options.length
    || AnswerId.options.slice(0, options.length).some(id => !session.optionOrder.includes(id))
    || new Set(session.selected).size !== session.selected.length || session.selected.some(id => !session.optionOrder.includes(id))
    || session.selected.includes('a') !== session.answered || (session.answered && session.selected.at(-1) !== 'a')) throw new Error('Invalid vocabulary answer mapping.');
  if (hints && (options.length < 2 || (hints.example ? !hints.example.trim() : !hints.eliminated.length)
    || new Set(hints.eliminated).size !== hints.eliminated.length
    || hints.eliminated.some(id => id === 'a' || !session.optionOrder.includes(id) || session.selected.includes(id)))) throw new Error('Invalid vocabulary hints.');
}

export function validateAttempt(a: Library['attempts'][number], session: Session, item: Item, option?: Item) {
  if (a.itemId !== item.id || a.sessionId !== session.id || !session.queue.includes(a.itemId)) throw new Error('Attempt has missing study material or session.');
  if (new Set(a.selected).size !== a.selected.length || a.policy !== session.policy) throw new Error('Attempt has invalid answers or policy.');
  const interaction = exerciseFor(session).interaction;
  if (interaction === 'browse' || interaction === 'matching') throw new Error('This exercise cannot record a conventional attempt.');
  if (interaction === 'vocabulary') {
    if (item.kind !== 'card' || option?.kind !== 'card' || option.id !== a.vocabulary?.optionId || a.recall !== null
      || a.typedAnswer !== undefined || a.selected.length !== 1) throw new Error('Invalid vocabulary attempt.');
    const correct = option.id === item.id;
    const { hints, firstAttempt } = a.vocabulary;
    if (hints && (hints.used > hints.limit || (hints.limit === 4 && !hints.used))) throw new Error('Invalid vocabulary hint usage.');
    const expected = vocabularyCredit(correct, firstAttempt, hints);
    if ((a.selected[0] === 'a') !== correct || a.perfect !== expected.perfect
      || Math.abs(a.score - expected.score) > 1e-9) throw new Error('Vocabulary score does not match its answer.');
    return;
  }
  if (a.vocabulary) throw new Error('Unexpected vocabulary answer.');
  if (interaction === 'choice' && (item.kind !== 'mcq' || a.recall !== null || a.typedAnswer !== undefined || a.selected.some(id => !item.options.some(option => option.id === id)))) throw new Error('Invalid choice attempt.');
  if (interaction === 'recall' && (!a.recall || a.selected.length || a.typedAnswer !== undefined)) throw new Error('Invalid flashcard recall.');
  if (a.typedRound !== undefined) {
    if (interaction !== 'typed' || item.kind !== 'card' || a.recall !== null || a.selected.length
      || a.typedAnswer === undefined || (a.typedAnswer !== '' && !normaliseTranslation(a.typedAnswer))) {
      throw new Error('Invalid typed translation.');
    }
    // A session can advance independently on another device. The attempt's
    // original round remains immutable even if a synced queue has diverged.
    const expected = gradeTranslation(a.typedAnswer, item, session.exercise);
    if (a.perfect !== expected.perfect || a.score !== expected.score) throw new Error('Attempt score does not match its answers.');
    return;
  }
  if (interaction === 'typed' && (a.recall !== null || a.selected.length || !a.typedAnswer || !normaliseTranslation(a.typedAnswer))) throw new Error('Invalid typed translation.');
  const expected = evaluateExercise(session, item, a.selected, a.recall, a.typedAnswer);
  if (Math.abs(a.score - expected.score) > 1e-9 || a.perfect !== expected.perfect) throw new Error('Attempt score does not match its answers.');
}

export function checkGroupCategories(local: Library, source: Library) {
  const existing = new Map(local.subjects.map(group => [group.id, categoryOf(group)]));
  for (const group of source.subjects) {
    const category = existing.get(group.id);
    if (category && category !== categoryOf(group)) throw new Error('A language and subject share an ID. Keep both libraries in separate installations.');
  }
}

export function createBackup(library: Library, exportedAt: string): string {
  const version = library.sessions.some(s => s.matching) || library.learning_events.some(event => event.kind === 'recall' && event.matchingChoices !== undefined) ? 6
    : library.learning_events.length || library.sessions.some(s => s.practiceOrder || s.choiceHints || s.typedHints) || library.attempts.some(a => a.typedRound !== undefined) ? 5
    : library.sessions.some(s => s.vocabularyHints) || library.attempts.some(a => a.vocabulary?.hints) ? 4
    : library.sessions.some(s => s.exercise?.type === 'vocabulary-practice' || s.exercise?.type === 'flashcard-review') ? 3 : 2;
  const backup = BackupSchema.parse({ format: 'studycompass', version, exportedAt, library });
  validateLibrary(backup.library);
  return JSON.stringify(backup, null, 2);
}
export function parseBackup(text: string): Library {
  let value: unknown;
  try { value = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { throw new Error('This file is not valid JSON.'); }
  const parsed = BackupSchema.safeParse(value);
  if (!parsed.success) throw new Error('Unsupported or malformed StudyCompass backup. Expected backup version 1 through 6 with a complete library.');
  validateLibrary(parsed.data.library);
  return parsed.data.library;
}
