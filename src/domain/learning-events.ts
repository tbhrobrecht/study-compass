import { z } from 'zod';
import type { Attempt, Session } from './model';

const record = {
  id: z.uuid(),
  itemId: z.string().min(1).max(200),
  encounter: z.string().min(1).max(2048),
  at: z.iso.datetime({ offset: true }),
};
const duration = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const LearningEventSchema = z.discriminatedUnion('kind', [
  z.object({ ...record, kind: z.literal('view'), flashcard: z.boolean() }),
  z.object({ ...record, kind: z.literal('reveal'), elapsedMs: duration }),
  z.object({ ...record, kind: z.literal('hint'), ordinal: z.number().int().min(1).max(4) }),
  z.object({
    ...record, kind: z.literal('recall'), elapsedMs: duration, correct: z.boolean(),
    ordinal: z.number().int().min(1).max(4),
    hints: z.number().int().min(0).max(4),
    choices: z.union([z.literal(0), z.literal(2), z.literal(3), z.literal(4)]),
    matchingChoices: z.number().int().min(1).max(8).optional(),
    selfRating: z.enum(['again', 'hard', 'good', 'easy']).nullable(),
  }),
]).refine(event => event.kind !== 'recall' || event.matchingChoices === undefined
  || (event.choices === 0 && event.hints === 0 && event.elapsedMs === 0
    && event.selfRating === null && event.ordinal <= 2), 'Invalid matching evidence.');
export type LearningEvent = z.infer<typeof LearningEventSchema>;
export const encounterFor = (session: Session) => JSON.stringify([session.id, session.index, session.questionStartedAt]);

export function recallEvent(session: Session, attempt: Attempt, choices: 0 | 2 | 3 | 4): LearningEvent {
  return {
    id: attempt.id, itemId: attempt.itemId, encounter: encounterFor(session), at: attempt.at,
    kind: 'recall', elapsedMs: attempt.responseMs, choices, selfRating: attempt.recall,
    correct: attempt.vocabulary ? attempt.vocabulary.optionId === attempt.itemId : attempt.perfect,
    ordinal: attempt.vocabulary ? session.selected.length + 1
      : attempt.typedRound !== undefined && session.queue.indexOf(attempt.itemId) < session.index ? 2 : 1,
    hints: attempt.vocabulary?.hints?.used ?? session.choiceHints?.length ?? session.typedHints ?? 0,
  };
}

export function sessionLearningEvents(previous: Session | null, next: Session, makeId: () => string): LearningEvent[] {
  if (next.status !== 'active' || next.mode === 'exam' || next.matching) return [];
  const encounter = encounterFor(next);
  const itemId = next.queue[next.index];
  const base = { itemId, encounter, at: next.updatedAt };
  const events: LearningEvent[] = [];
  if (!previous || encounterFor(previous) !== encounter) {
    events.push({ ...base, id: makeId(), kind: 'view', flashcard: next.mode === 'cards'
      && next.exercise?.type !== 'typed-translation' && next.exercise?.type !== 'vocabulary-practice' });
  }
  if (next.revealed && !previous?.revealed) {
    events.push({ ...base, id: makeId(), kind: 'reveal',
      elapsedMs: Math.max(0, Date.parse(next.updatedAt) - Date.parse(next.questionStartedAt)) });
  }
  const hintCount = (session: Session | null) => session?.choiceHints?.length ?? session?.typedHints ??
    ((session?.vocabularyHints?.eliminated.length ?? 0) + Number(!!session?.vocabularyHints?.example));
  const count = hintCount(next);
  if (previous && encounterFor(previous) === encounter && count > hintCount(previous)) {
    events.push({ ...base, id: makeId(), kind: 'hint', ordinal: count });
  }
  return events;
}
