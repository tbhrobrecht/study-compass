import { describe, expect, it } from 'vitest';
import { insertRetry, practiceOrder, practicePriority } from '../src/domain/adaptive-practice';
import { day, learning } from '../src/domain/learning-config';
import { recallEvent, sessionLearningEvents, type LearningEvent } from '../src/domain/learning-events';
import { masteryLevel, masterySummary, projectMastery, retention } from '../src/domain/mastery';
import { emptyLibrary, defaultFilter } from '../src/domain/model';
import { nextQuestion, startSession } from '../src/domain/study';
import { answerVocabulary, prepareVocabularyQuestion, vocabularyQuestion } from '../src/domain/vocabulary-practice';
import { card, now, question } from './fixtures';

const time = Date.parse(now);
const at = (offset: number) => new Date(time + offset).toISOString();
const base = (offset: number, itemId = card.id) => {
  const id = crypto.randomUUID();
  return { id, itemId, at: at(offset), encounter: id };
};
const reveal = (offset: number, elapsedMs: number = learning.revealDwell): LearningEvent =>
  ({ ...base(offset), kind: 'reveal', elapsedMs });
const recall = (offset: number, patch: Partial<Extract<LearningEvent, { kind: 'recall' }>> = {}): LearningEvent =>
  ({ ...base(offset), kind: 'recall', ordinal: 1, elapsedMs: 2000, choices: 4, selfRating: null, hints: 0, correct: true, ...patch });
const stateOf = (events: LearningEvent[]) => projectMastery(events).get(card.id)!;

describe('mastery evidence', () => {
  it('records exposure and reveals, discounts rapid swipes, and caps long-term passive familiarity', () => {
    const view = { ...base(0), kind: 'view', flashcard: true } as const;
    const rushed = reveal(1, 25);
    const repeated = reveal(learning.revealDwell);
    const later = Array.from({ length: 30 }, (_, index) => reveal((index + 1) * day));
    expect(stateOf([view, view, rushed])).toMatchObject({ score: 0, exposures: 1, flashcardExposures: 1, reveals: 1, due: null });
    expect(stateOf([repeated, { ...repeated, id: crypto.randomUUID() }, reveal(1000)])).toMatchObject({ score: 5, reveals: 2 });
    const strong = stateOf([repeated, ...later]);
    expect(strong).toMatchObject({ score: learning.familiarityCap, recall: 0, reveals: 31 });
    expect(masteryLevel(strong)).toBe('Weak');
  });

  it('credits independent recall more than passive study and prevents guessing or rapid repetition from farming credit', () => {
    const successful = recall(2000);
    const fast = recall(0, { elapsedMs: learning.minimumRecallTime - 1 });
    const rapid = Array.from({ length: 40 }, (_, index) => recall(2001 + index));
    expect(stateOf([fast])).toMatchObject({ score: 0, due: null, firstCorrect: 1 });
    expect(stateOf([recall(0, { elapsedMs: learning.minimumRecallTime - 1, choices: 0, selfRating: 'easy' })])).toMatchObject({ score: 0, due: null });
    const first = stateOf([successful]);
    expect(first.score).toBeGreaterThan(learning.familiarityStep);
    expect(stateOf([successful, ...rapid])).toMatchObject({ score: first.score, due: first.due, correct: 41, consecutiveCorrect: 41 });
    expect(stateOf([recall(0, { choices: 2 })]).score).toBeLessThan(first.score);
  });

  it('reduces assisted and retry credit, records hint usage and resets streaks after mistakes', () => {
    const correct = recall(0);
    const hint = { ...base(1), kind: 'hint', ordinal: 1 } as const;
    expect(stateOf([hint, recall(2, { hints: 1 })]).score).toBeLessThan(stateOf([correct]).score);
    const miss = recall(day, { correct: false });
    const retry = recall(day + 1000, { ordinal: 2 });
    const failed = stateOf([correct, miss]);
    expect(failed.score).toBeLessThan(stateOf([correct]).score);
    expect(failed).toMatchObject({ incorrect: 1, consecutiveCorrect: 0, due: time + day + learning.lapseInterval });
    expect(stateOf([correct, hint, miss, retry])).toMatchObject({
      score: failed.score, hintCount: 1, firstAttempts: 2, firstCorrect: 1, correct: 2, incorrect: 1, consecutiveCorrect: 1,
    });
  });

  it('grows review intervals after spaced successes, estimates forgetting, and bounds mastery', () => {
    let elapsed = 1200;
    const evidence = learning.intervals.map(interval => {
      const result = recall(elapsed, { choices: 0 });
      elapsed += interval;
      return result;
    });
    const complete = stateOf(evidence);
    expect(complete).toMatchObject({ score: 100, interval: learning.intervals.at(-1), due: time + elapsed });
    expect(masteryLevel(complete)).toBe('Mastered');
    expect(retention(complete, complete.lastSuccess!)).toBe(1);
    expect(retention(complete, complete.due!)).toBeCloseTo(learning.retentionAtDue);
    expect(retention(complete, complete.due! + day)).toBeLessThan(learning.retentionAtDue);
    expect(masterySummary([card, question], projectMastery(evidence), complete.due!)).toEqual({
      percent: 50, due: 1, counts: { Unseen: 1, Weak: 0, Learning: 0, Familiar: 0, Mastered: 1 },
    });
  });

  it('converges on conservative first-attempt evidence after a saved question is answered on two devices', () => {
    const win = recall(0);
    const loss = recall(1, { encounter: win.encounter, correct: false });
    const hint = { ...base(0), kind: 'hint', ordinal: 1, encounter: win.encounter } as const;
    expect(stateOf([win, hint, loss])).toEqual(stateOf([loss, win, hint, win]));
    expect(stateOf([win, hint, loss])).toMatchObject({ firstAttempts: 1, correct: 0, incorrect: 1, score: 0, hintCount: 1 });
  });

  it('shares generated vocabulary recall with its exact flashcard ID and isolates standalone questions', () => {
    const other = { ...card, id: 'alternate', term: 'Other term', definition: 'Different definition' };
    const library = { ...emptyLibrary(), items: [card, other, question] };
    const filter = { ...defaultFilter, category: 'languages' as const };
    const flash = startSession('cards', [card], filter, 'all-or-nothing', 'flash', now, 1, 0,
      { type: 'flashcard-review', direction: 'target-first' });
    const seen = sessionLearningEvents(null, flash, () => crypto.randomUUID());
    const practice = prepareVocabularyQuestion(startSession('cards', [card], filter, 'all-or-nothing', 'practice', now, 1, 0,
      { type: 'vocabulary-practice', direction: 'target-first' }), library);
    const generated = vocabularyQuestion(practice, library.items)!;
    const attempt = answerVocabulary(practice, generated, 'a', crypto.randomUUID(), at(2000))!.attempt!;
    const states = projectMastery([...seen, recallEvent(practice, attempt, 2)]);
    expect(states.get(card.id)).toMatchObject({ flashcardExposures: 1, correct: 1 });
    expect(states.has(question.id)).toBe(false);
  });

  it('excludes exams from recorded events and adaptive queue metadata', () => {
    const exam = startSession('exam', [question], defaultFilter, 'legacy', 'exam', now, 1, 0, undefined, 'adaptive');
    expect(exam.practiceOrder).toBeUndefined();
    expect(sessionLearningEvents(null, exam, () => crypto.randomUUID())).toEqual([]);
  });
});

describe('adaptive scheduling', () => {
  it('favors exposed weak cards, offers unseen material, and respects unrestricted order', () => {
    const items = ['unseen', 'seen', 'missed', 'mastered', 'another'].map(id => ({ id }));
    const events: LearningEvent[] = [
      { ...base(0, 'seen'), kind: 'view', flashcard: true },
      recall(0, { itemId: 'missed', correct: false }),
      ...[0, 1, 4, 11, 25].map(days => recall(days * day, { itemId: 'mastered', choices: 0 })),
    ];
    const states = projectMastery(events);
    expect(practicePriority(states.get('missed'), time + 25 * day, true)).toBeGreaterThan(practicePriority(states.get('seen'), time + 25 * day, true));
    expect(practicePriority(states.get('mastered'), time + 100 * day, true)).toBeGreaterThan(practicePriority(states.get('mastered'), time + 25 * day, true));
    const ordered = practiceOrder(items, states, time + 25 * day, { fromCards: true, random: () => 0 });
    expect(ordered[0].id).toBe('missed');
    expect(new Set(ordered)).toEqual(new Set(items));
    expect(practiceOrder(items, states, time, { fromCards: true, unrestricted: true, random: () => 0.999 })).toEqual(items);
    expect(practiceOrder(items.slice(0, 1), new Map(), time, { fromCards: true })).toEqual(items.slice(0, 1));
  });

  it('offers an oldest-first slot across short starts and spaces a repeat by different intervening questions', () => {
    const items = ['a', 'b', 'c', 'd'].map(id => ({ id }));
    const states = projectMastery(Array.from({ length: learning.practice.variedSlot - 1 }, (_, index) =>
      recall(index, { itemId: 'a', correct: false })));
    expect(practiceOrder(items, states, time, { fromCards: true, random: () => 0 })[0].id).toBe('b');
    const ids = items.map(item => item.id);
    expect(insertRetry(ids, 0, true)).toEqual(['a', 'b', 'c', 'd', 'a']);
    expect(insertRetry([...ids, 'a'], 0, true)).toEqual([...ids, 'a']);
    expect(insertRetry(ids, 1, true)).toEqual(ids);
    const questions = ids.map(id => ({ ...question, id }));
    const final = { ...startSession('quick', questions, defaultFilter, 'legacy', 'quick', now, 4, 0, undefined, 'adaptive'), index: 3 };
    expect(nextQuestion(final, questions, at(5000), states, true).queue.at(-1)).toBe('d');
  });
});
