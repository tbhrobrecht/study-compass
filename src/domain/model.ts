import { z } from 'zod';
import type { LearningEvent } from './learning-events';

export const Id = z.string().min(1).max(200);
const Text = z.string().min(1).max(100_000);
const Timestamp = z.string().datetime({ offset: true });
export const AnswerId = z.enum(['a', 'b', 'c', 'd']);
export type AnswerId = z.infer<typeof AnswerId>;
export const Policy = z.enum(['all-or-nothing', 'positive', 'penalised', 'legacy']);
export type Policy = z.infer<typeof Policy>;
export const policies: Record<Policy, { name: string; description: string }> = {
  'all-or-nothing': { name: 'All or nothing', description: '1 for an exact match; otherwise 0.' },
  positive: { name: 'Positive partial credit', description: 'Correct selections ÷ correct answers. Wrong selections do not reduce credit.' },
  penalised: { name: 'Penalised partial credit', description: 'max(0, (correct selections − incorrect selections) ÷ correct answers).' },
  legacy: { name: 'Legacy CLI', description: 'Multi-answer: max(0, correct selections ÷ correct answers − 0.25 × incorrect selections). Single-answer: exact match.' },
};
export const CategorySchema = z.enum(['languages', 'subjects']);
export type Category = z.infer<typeof CategorySchema>;
export const DirectionSchema = z.enum(['target-first', 'reference-first']);
export type Direction = z.infer<typeof DirectionSchema>;

// Language tags are validated and canonicalised by the authoring UI. Keep the
// persisted shape portable across browsers, backups and PostgreSQL.
const LocaleSchema = z.string().max(63).regex(/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/);
export const LanguageSchema = z.object({ targetLocale: LocaleSchema, referenceLocale: LocaleSchema });
export const ExerciseSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('translation-cards'), direction: DirectionSchema }),
  z.object({ type: z.literal('typed-translation'), direction: DirectionSchema }),
  z.object({ type: z.literal('vocabulary-practice'), direction: z.literal('target-first') }),
  z.object({ type: z.literal('matching'), direction: z.literal('target-first') }),
  z.object({ type: z.literal('flashcard-review'), direction: DirectionSchema }),
]);
export type Exercise = z.infer<typeof ExerciseSchema>;
export const typedAnswerLimit = 100_000;
export const vocabularyExampleLimit = 180;
export const SubjectSchema = z.object({ id: Id, name: Text, language: LanguageSchema.optional() });
export const LectureSchema = z.object({ id: Id, subjectId: Id, name: Text });
export const DeckSchema = z.object({ id: Id, subjectId: Id, lectureId: Id.nullable(), name: Text, createdAt: Timestamp });
const baseItem = { id: Id, deckId: Id, createdAt: Timestamp, metadata: z.record(z.string(), z.string()).default({}) };
export const ItemSchema = z.discriminatedUnion('kind', [
  z.object({ ...baseItem, kind: z.literal('card'), term: Text, definition: Text, formula: z.string().max(100_000) }),
  z.object({ ...baseItem, kind: z.literal('mcq'), question: Text,
    options: z.array(z.object({ id: AnswerId, text: Text })).min(2).max(4),
    correct: z.array(AnswerId).min(1).max(4), explanation: z.string().max(100_000) }),
]);
export type Subject = z.infer<typeof SubjectSchema>;
export type Lecture = z.infer<typeof LectureSchema>;
export type Deck = z.infer<typeof DeckSchema>;
export type Item = z.infer<typeof ItemSchema>;
export type Question = Extract<Item, { kind: 'mcq' }>;
export type Card = Extract<Item, { kind: 'card' }>;
export type Draft = Omit<Card, 'id' | 'deckId' | 'createdAt'> | Omit<Question, 'id' | 'deckId' | 'createdAt'>;
export const AttemptSchema = z.object({
  id: Id, sessionId: Id, itemId: Id, at: Timestamp, responseMs: z.number().finite().nonnegative(),
  selected: z.array(AnswerId).max(4), score: z.number().finite().min(0).max(1),
  typedRound: z.number().int().min(0).max(99_999).optional(),
  perfect: z.boolean(), policy: Policy, typedAnswer: z.string().max(typedAnswerLimit).optional(), recall: z.enum(['again', 'hard', 'good', 'easy']).nullable(),
  vocabulary: z.object({ optionId: Id, firstAttempt: z.boolean(),
    hints: z.object({ used: z.number().int().min(0).max(4), limit: z.number().int().min(1).max(4) }).optional(),
  }).optional(),
});
export type Attempt = z.infer<typeof AttemptSchema>;
export const FilterSchema = z.object({ subjectId: z.string(), lectureId: z.string(), deckId: z.string(), category: CategorySchema.optional(), target: z.enum(['all', 'incorrect', 'bookmarked']) });
export type Filter = z.infer<typeof FilterSchema>;
export const defaultFilter: Filter = { subjectId: '', lectureId: '', deckId: '', target: 'all' };
export const SessionSchema = z.object({
  id: Id, mode: z.enum(['quick', 'cards', 'exam']), exercise: ExerciseSchema.optional(), status: z.enum(['active', 'complete']),
  queue: z.array(Id).min(1).max(100_000), index: z.number().int().nonnegative(),
  selected: z.array(AnswerId).max(4), optionOrder: z.array(AnswerId).max(4),
  practiceOrder: z.enum(['adaptive', 'unrestricted']).optional(),
  typedHints: z.union([z.literal(1), z.literal(2)]).optional(),
  choiceHints: z.array(AnswerId).max(3).optional(),
  vocabularyOptions: z.array(Id).min(1).max(4).optional(),
  vocabularyHints: z.object({ example: z.string().min(1).max(vocabularyExampleLimit).optional(), eliminated: z.array(AnswerId).max(3) }).optional(),
  matching: z.object({
    definitions: z.array(Id).min(2).max(8),
    moves: z.array(z.object({ term: Id, definition: Id, first: z.enum(['term', 'definition']) })).max(64),
    elapsedMs: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
    difficulty: z.number().int().min(0).max(3),
    reading: z.enum(['short', 'long']),
    interrupted: z.boolean(),
  }).optional(),
  revealed: z.boolean(), answered: z.boolean(), policy: Policy, filter: FilterSchema,
  startedAt: Timestamp, questionStartedAt: Timestamp, updatedAt: Timestamp, deadline: Timestamp.nullable(),
  revision: z.number().int().nonnegative(),
});
export type Session = z.infer<typeof SessionSchema>;
export const BookmarkSchema = z.object({ id: Id, at: Timestamp });
export type Bookmark = z.infer<typeof BookmarkSchema>;
export const SettingsSchema = z.object({ id: z.literal('preferences'), theme: z.enum(['system', 'light', 'dark']), autoPronounce: z.boolean().optional() });
export type Settings = z.infer<typeof SettingsSchema>;
export interface Library {
  subjects: Subject[]; lectures: Lecture[]; decks: Deck[]; items: Item[];
  attempts: Attempt[]; sessions: Session[]; bookmarks: Bookmark[]; settings: Settings[]; learning_events: LearningEvent[];
}
export const emptyLibrary = (): Library => ({ subjects: [], lectures: [], decks: [], items: [], attempts: [], sessions: [], bookmarks: [], settings: [], learning_events: [] });

export function validateQuestion(q: Pick<Question, 'options' | 'correct'>): string | null {
  const ids = q.options.map(o => o.id);
  if (ids.length < 2 || ids.length > 4 || new Set(ids).size !== ids.length) return 'A question needs 2–4 unique options.';
  if (!ids.includes('a') || !ids.includes('b')) return 'Options A and B are required.';
  if (q.options.some(o => !o.text.trim())) return 'Options cannot be blank.';
  if (!q.correct.length || new Set(q.correct).size !== q.correct.length) return 'Correct answers must be nonempty and unique.';
  if (q.correct.some(a => !ids.includes(a))) return 'A correct answer references an empty or missing option.';
  return null;
}

// Full canonical content, rather than a short hash, makes duplicate checks collision-free.
// Progress, timestamps, explanation and legacy metadata are intentionally not identity.
export function contentKey(item: Item | Draft): string {
  const text = (s: string) => s.normalize('NFC').trim().replace(/\r\n?/g, '\n');
  return item.kind === 'card'
    ? JSON.stringify(['card', text(item.term), text(item.definition), text(item.formula)])
    : JSON.stringify(['mcq', text(item.question), [...item.options].sort((a, b) => a.id.localeCompare(b.id)).map(o => [o.id, text(o.text)]), [...item.correct].sort()]);
}
export const prompt = (item: Item) => item.kind === 'card' ? item.term : item.question;
