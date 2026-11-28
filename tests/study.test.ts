import { expect, it } from 'vitest';
import { defaultFilter } from '../src/domain/model';
import { latestAttempts, nextQuestion, selectItems, startSession, statistics } from '../src/domain/study';
import { card, fixture, now, question } from './fixtures';

it('filters by hierarchy, latest mistakes and bookmarks', () => {
  const data = fixture();
  data.bookmarks = [{ id: card.id, at: now }];
  data.attempts = [{ id: 'a', itemId: question.id, sessionId: 'session1', at: now, responseMs: 100, selected: [], score: 0, perfect: false, policy: 'penalised', recall: null }];
  expect(selectItems(data, { ...defaultFilter, subjectId: 's1', lectureId: 'l1', target: 'incorrect' })).toEqual([question]);
  expect(selectItems(data, { ...defaultFilter, target: 'bookmarked' })).toEqual([card]);
  expect(selectItems(data, { ...defaultFilter, deckId: 'missing' })).toEqual([]);
  data.attempts.push({ ...data.attempts[0], id: 'b', at: '2026-11-29T09:00:00.000Z', selected: ['a', 'c'], score: 1, perfect: true });
  expect(selectItems(data, { ...defaultFilter, target: 'incorrect' })).toHaveLength(0);
  expect(latestAttempts([...data.attempts].reverse()).get(question.id)?.id).toBe('b');
});
it('ends finite sessions and cycles endless practice', () => {
  const quick = startSession('quick', [question], defaultFilter, 'penalised', 'q', now);
  expect(nextQuestion(quick, [question], now)).toMatchObject({ status: 'active', index: 0, answered: false, selected: [] });
  const cards = startSession('cards', [card], defaultFilter, 'penalised', 'c', now);
  expect(nextQuestion(cards, [card], now)).toMatchObject({ status: 'complete', index: 1 });
});
it('caps unique exam length and stores an absolute deadline', () => {
  const exam = startSession('exam', [question], defaultFilter, 'legacy', 'e', now, 10, 2);
  expect(exam.queue).toHaveLength(1); expect(exam.deadline).toBe('2026-11-28T09:02:00.000Z');
  expect(() => startSession('exam', [], defaultFilter, 'legacy', 'e', now)).toThrow();
});
it('distinguishes exact recall from average score and has useful empty statistics', () => {
  expect(statistics([], [])).toMatchObject({ total: 0, accuracy: null, average: null });
  const stats = statistics([question], [{ id: 'a', itemId: question.id, sessionId: 's', at: now, selected: ['a'], score: .5, perfect: false, responseMs: 20, policy: 'positive', recall: null }]);
  expect(stats).toEqual({ total: 1, reviewed: 1, attempts: 1, accuracy: 0, average: .5, incorrect: 1 });
});
