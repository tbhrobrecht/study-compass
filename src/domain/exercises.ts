import { evaluate } from './assessment';
import { type AnswerId, type Attempt, type Card, type Category, type Direction, type Exercise, type Item, type Session } from './model';

export type ExerciseId = 'quick' | 'cards' | 'exam' | Exercise['type'];

interface ExerciseDefinition {
  label: string;
  mode: Session['mode'];
  itemKind: Item['kind'];
  categories: readonly Category[];
  interaction: 'choice' | 'recall' | 'typed' | 'vocabulary' | 'browse' | 'matching';
  settings: readonly ('direction' | 'speech')[];
}

export const exercises: Record<ExerciseId, ExerciseDefinition> = {
  quick: { label: 'Quick Practice', mode: 'quick', itemKind: 'mcq', categories: ['languages', 'subjects'], interaction: 'choice', settings: [] },
  cards: { label: 'Flashcards', mode: 'cards', itemKind: 'card', categories: ['languages', 'subjects'], interaction: 'recall', settings: [] },
  exam: { label: 'Mock exam', mode: 'exam', itemKind: 'mcq', categories: ['languages', 'subjects'], interaction: 'choice', settings: [] },
  'translation-cards': { label: 'Flashcards', mode: 'cards', itemKind: 'card', categories: ['languages'], interaction: 'recall', settings: ['direction', 'speech'] },
  'typed-translation': { label: 'Typed translation', mode: 'cards', itemKind: 'card', categories: ['languages'], interaction: 'typed', settings: ['direction', 'speech'] },
  'vocabulary-practice': { label: 'Practice', mode: 'cards', itemKind: 'card', categories: ['languages'], interaction: 'vocabulary', settings: ['speech'] },
  matching: { label: 'Matching', mode: 'cards', itemKind: 'card', categories: ['languages', 'subjects'], interaction: 'matching', settings: [] },
  'flashcard-review': { label: 'Flashcards', mode: 'cards', itemKind: 'card', categories: ['languages'], interaction: 'browse', settings: ['direction', 'speech'] },
};

export function exerciseFor(session: Pick<Session, 'mode' | 'exercise'>) {
  return exercises[session.exercise?.type ?? session.mode];
}

export function exerciseSettings(id: ExerciseId, direction: Direction): Exercise | undefined {
  if (id === 'vocabulary-practice' || id === 'matching') return { type: id, direction: 'target-first' };
  if (id === 'translation-cards' || id === 'typed-translation' || id === 'flashcard-review') return { type: id, direction };
}

export function isFlashcardReview(session: Session) {
  const interaction = exerciseFor(session).interaction;
  return interaction === 'browse' || interaction === 'recall';
}

export function cardSides(card: Card, exercise?: Exercise) {
  const reversed = exercise?.direction === 'reference-first';
  return {
    prompt: reversed ? card.definition : card.term,
    answer: reversed ? card.term : card.definition,
    promptSide: reversed ? 'referenceLocale' : 'targetLocale',
    answerSide: reversed ? 'targetLocale' : 'referenceLocale',
  } as const;
}

// Exact spelling, including case and accents. The same NFC, line ending and
// outer whitespace rules are applied by the cloud validator.
export function normaliseTranslation(value: string) {
  return value.normalize('NFC').trim().replace(/\r\n?/g, '\n');
}

export function evaluateExercise(session: Session, item: Item, selected: AnswerId[], recall: Attempt['recall'], typedAnswer?: string) {
  if (item.kind === 'mcq') return evaluate(item, selected, session.policy);
  const perfect = exerciseFor(session).interaction === 'typed'
    ? !!typedAnswer && normaliseTranslation(typedAnswer) === normaliseTranslation(cardSides(item, session.exercise).answer)
    : recall !== null && recall !== 'again';
  return { selected: [], score: perfect ? 1 : 0, perfect };
}
