import { type Attempt, type Exercise, type Category, type Filter, type Item, type Library, type Session } from './model';
import { optionOrder, shuffled } from './assessment';
import { groupsIn } from './categories';
import { exercises, exerciseFor, type ExerciseId } from './exercises';
import { matchingAccuracy } from './matching';
import { learning } from './learning-config';
import { insertRetry, practiceOrder as orderPractice } from './adaptive-practice';
import type { Mastery } from './mastery';
import { scoredAttempts } from './vocabulary-practice';

type Review = Pick<Attempt, 'itemId' | 'at' | 'perfect' | 'score'>;

export function latestAttempts<T extends Review>(attempts: readonly T[]): Map<string, T> {
  const latest = new Map<string, T>();
  for (const a of attempts) if (!latest.has(a.itemId) || latest.get(a.itemId)!.at <= a.at) latest.set(a.itemId, a);
  return latest;
}
export function selectItems(library: Library, filter: Filter, kind?: Item['kind']): Item[] {
  const groups = filter.category ? new Set(groupsIn(library, filter.category).map(group => group.id)) : undefined;
  const decks = new Set(library.decks.filter(d => (!groups || groups.has(d.subjectId)) && (!filter.subjectId || d.subjectId === filter.subjectId) && (!filter.lectureId || d.lectureId === filter.lectureId) && (!filter.deckId || d.id === filter.deckId)).map(d => d.id));
  const latest = filter.target === 'incorrect' ? latestAttempts(scoredAttempts(library.attempts)) : new Map();
  const matchingLatest = new Map<string, { at: string; perfect: boolean }>();
  if (filter.target === 'incorrect') for (const event of library.learning_events) {
    if (event.kind !== 'recall' || event.matchingChoices === undefined
      || (event.correct && (event.ordinal > 1 || event.matchingChoices < 3))
      || (matchingLatest.get(event.itemId)?.at ?? '') > event.at) continue;
    matchingLatest.set(event.itemId, { at: event.at, perfect: event.correct });
  }
  const needsReview = (id: string) => {
    const attempt = latest.get(id);
    const match = matchingLatest.get(id);
    return (match && (!attempt || match.at > attempt.at) ? match : attempt)?.perfect === false;
  };
  const bookmarked = new Set(library.bookmarks.map(b => b.id));
  return library.items.filter(i => decks.has(i.deckId) && (!kind || i.kind === kind) &&
    (filter.target !== 'incorrect' || needsReview(i.id)) &&
    (filter.target !== 'bookmarked' || bookmarked.has(i.id)));
}
export function selectExerciseItems(library: Library, filter: Filter, category: Category | undefined, exercise: ExerciseId): Item[] {
  const definition = exercises[exercise];
  const scopedCategory = category ?? (definition.categories.length === 1 ? definition.categories[0] : undefined);
  if (scopedCategory && !definition.categories.includes(scopedCategory)) return [];
  const source = exercise === 'vocabulary-practice' && filter.target === 'incorrect'
    ? { ...library, attempts: library.attempts.filter(a => a.vocabulary), learning_events: [] } : library;
  return selectItems(source, { ...filter, category: scopedCategory }, definition.itemKind);
}

export function startSession(mode: Session['mode'], items: Item[], filter: Filter, policy: Session['policy'], id: string, now: string, count = items.length, minutes = 0, exercise?: Exercise, practiceOrder?: Session['practiceOrder']): Session {
  if (!items.length) throw new Error('No matching study material. Import a deck or change your filters.');
  const definition = exerciseFor({ mode, exercise });
  if (mode !== definition.mode || items.some(item => item.kind !== definition.itemKind)
    || (exercise && (!filter.category || !definition.categories.includes(filter.category)))) throw new Error('Study material does not match this exercise.');
  const queue = mode !== 'exam' && (practiceOrder || definition.interaction === 'vocabulary' || definition.interaction === 'browse') ? items
    : shuffled(items).slice(0, mode === 'exam' ? Math.max(1, Math.min(count, items.length)) : items.length);
  return { id, mode, ...(exercise && { exercise }), ...(mode !== 'exam' && practiceOrder && { practiceOrder }), status: 'active', queue: queue.map(i => i.id), index: 0, selected: [],
    optionOrder: queue[0].kind === 'mcq' ? optionOrder(queue[0]) : [], revealed: false, answered: false,
    policy, filter: { ...filter }, startedAt: now, questionStartedAt: now, updatedAt: now,
    deadline: mode === 'exam' && minutes > 0 ? new Date(Date.parse(now) + minutes * 60_000).toISOString() : null, revision: 0 };
}
export function nextQuestion(session: Session, items: readonly Item[], now: string, mastery?: ReadonlyMap<string, Mastery>, missed = false): Session {
  if (session.exercise?.type === 'vocabulary-practice' && !session.answered) throw new Error('Choose the correct translation to continue.');
  if (session.exercise?.type === 'typed-translation' && !session.answered) throw new Error('Complete the translation to continue.');
  let queue = session.practiceOrder === 'adaptive' ? insertRetry(session.queue, session.index, missed) : [...session.queue];
  let index = session.index + 1;
  let status = session.status;
  if (index >= queue.length) {
    if (session.mode === 'quick') {
      const unique = [...new Set(queue)];
      queue = session.practiceOrder && mastery ? orderPractice(unique.map(id => ({ id })), mastery, Date.parse(now), {
        unrestricted: session.practiceOrder === 'unrestricted', previous: queue[session.index],
      }).map(item => item.id) : shuffled(unique);
      if (session.practiceOrder === 'adaptive' && missed) {
        const previous = session.queue[session.index];
        queue = queue.filter(id => id !== previous);
        queue.splice(learning.practice.retryGap, 0, previous);
      }
      index = 0;
    }
    else { status = 'complete'; index = queue.length; }
  }
  const item = items.find(i => i.id === queue[index]);
  const next = { ...session, queue, index, status, selected: [], optionOrder: item?.kind === 'mcq' ? optionOrder(item) : [],
    answered: false, revealed: false, questionStartedAt: now, updatedAt: now, revision: session.revision + 1 };
  delete next.vocabularyOptions;
  delete next.vocabularyHints;
  delete next.choiceHints;
  delete next.typedHints;
  return next;
}
export function matchingReviews(sessions: readonly Session[]): Review[] {
  return sessions.flatMap(session => {
    if (!session.matching || session.status !== 'complete') return [];
    const { missed } = matchingAccuracy(session);
    return session.queue.map(itemId => ({
      itemId, at: session.updatedAt, perfect: !missed.has(itemId), score: Number(!missed.has(itemId)),
    }));
  });
}

export function reviewStatistics(items: readonly Item[], reviews: readonly Review[]) {
  const ids = new Set(items.map(i => i.id));
  const relevant = reviews.filter(review => ids.has(review.itemId));
  const latest = latestAttempts(relevant);
  return { total: items.length, reviewed: latest.size, attempts: relevant.length,
    accuracy: relevant.length ? relevant.filter(a => a.perfect).length / relevant.length : null,
    average: relevant.length ? relevant.reduce((sum, a) => sum + a.score, 0) / relevant.length : null,
    incorrect: [...latest.values()].filter(a => !a.perfect).length };
}

export function statistics(items: readonly Item[], attempts: readonly Attempt[]) {
  return reviewStatistics(items, scoredAttempts(attempts));
}
