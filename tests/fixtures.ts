import type { Card, Library, Question } from '../src/domain/model';
import { emptyLibrary, defaultFilter } from '../src/domain/model';
import { startSession } from '../src/domain/study';
export const now = '2026-11-28T09:00:00.000Z';
export const question: Question = {
  id: 'q1', deckId: 'd1', kind: 'mcq', createdAt: now, metadata: {},
  question: 'Which are current assets?', options: [{ id: 'a', text: 'Cash' }, { id: 'b', text: 'Buildings' }, { id: 'c', text: 'Inventory' }, { id: 'd', text: 'Long-term debt' }], correct: ['a', 'c'], explanation: 'Cash and inventory.',
};
export const card: Card = { id: 'c1', deckId: 'd1', createdAt: now, metadata: {}, kind: 'card', term: 'Contribution margin', definition: 'Revenue minus variable costs.', formula: 'CM = R − VC' };
export function fixture(): Library {
  return { ...emptyLibrary(), subjects: [{ id: 's1', name: 'Accounting' }], lectures: [{ id: 'l1', subjectId: 's1', name: 'Week 1' }], decks: [{ id: 'd1', subjectId: 's1', lectureId: 'l1', name: 'Assets', createdAt: now }], items: [structuredClone(question), structuredClone(card)], sessions: [startSession('quick', [question], defaultFilter, 'penalised', 'session1', now)] };
}
