import type { LearningEvent } from './learning-events';
import { learning } from './learning-config';
import type { Item } from './model';

export interface Mastery {
  score: number;
  familiarity: number;
  recall: number;
  exposures: number;
  flashcardExposures: number;
  reveals: number;
  correct: number;
  incorrect: number;
  firstAttempts: number;
  firstCorrect: number;
  firstAttemptAccuracy: number | null;
  hintCount: number;
  consecutiveCorrect: number;
  lastViewed: number | null;
  lastPracticed: number | null;
  lastSuccess: number | null;
  lastMistake: number | null;
  interval: number;
  due: number | null;
}

function fresh(): Mastery {
  return {
    score: 0, familiarity: 0, recall: 0, exposures: 0, flashcardExposures: 0, reveals: 0,
    correct: 0, incorrect: 0, firstAttempts: 0, firstCorrect: 0, firstAttemptAccuracy: null, hintCount: 0,
    consecutiveCorrect: 0, lastViewed: null, lastPracticed: null, lastSuccess: null, lastMistake: null,
    interval: 0, due: null,
  };
}

const eventOrder = { view: 0, reveal: 1, hint: 2, recall: 3 };
const compare = (a: LearningEvent, b: LearningEvent) =>
  Date.parse(a.at) - Date.parse(b.at) || eventOrder[a.kind] - eventOrder[b.kind] ||
  ('ordinal' in a ? a.ordinal : 0) - ('ordinal' in b ? b.ordinal : 0) ||
  (a.id < b.id ? -1 : Number(a.id > b.id));

// Independently written events from a forked saved question can describe the
// same action. Keep one slot, preferring the more conservative recall evidence.
function conservative(a: LearningEvent, b: LearningEvent) {
  if (a.kind === 'recall' && b.kind === 'recall') {
    return Number(a.correct) - Number(b.correct) || b.hints - a.hints ||
      (a.matchingChoices ?? a.choices) - (b.matchingChoices ?? b.choices) ||
      learning.selfRatingCredit[a.selfRating ?? 'easy'] - learning.selfRatingCredit[b.selfRating ?? 'easy'] || a.elapsedMs - b.elapsedMs || compare(a, b);
  }
  return compare(a, b);
}

export function projectMastery(events: readonly LearningEvent[]): ReadonlyMap<string, Mastery> {
  const unique = new Map<string, LearningEvent>();
  for (const event of events) {
    const key = JSON.stringify([event.itemId, event.encounter, event.kind, 'ordinal' in event ? event.ordinal : 0]);
    const old = unique.get(key);
    if (!old || conservative(event, old) < 0) unique.set(key, event);
  }
  const states = new Map<string, Mastery>();
  const clocks = new Map<string, { reveal: number; recall: number; miss: number; step: number }>();
  for (const event of [...unique.values()].sort(compare)) {
    const at = Date.parse(event.at);
    const state = states.get(event.itemId) ?? fresh();
    const clock = clocks.get(event.itemId) ?? { reveal: -Infinity, recall: -Infinity, miss: -Infinity, step: 0 };
    states.set(event.itemId, state);
    clocks.set(event.itemId, clock);

    if (event.kind === 'view') {
      state.exposures++;
      state.flashcardExposures += Number(event.flashcard);
      state.lastViewed = at;
    } else if (event.kind === 'reveal') {
      state.reveals++;
      state.lastViewed = at;
      if (event.elapsedMs >= learning.revealDwell && at - clock.reveal >= learning.passiveCooldown) {
        clock.reveal = at;
        state.familiarity = Math.min(learning.familiarityCap, state.familiarity + learning.familiarityStep);
        if (state.due === null) {
          state.interval = learning.passiveInterval;
          state.due = at + state.interval;
        }
      }
    } else if (event.kind === 'hint') {
      state.hintCount++;
    } else {
      state.lastPracticed = at;
      state.correct += Number(event.correct);
      state.incorrect += Number(!event.correct);
      if (event.ordinal === 1) {
        state.firstAttempts++;
        state.firstCorrect += Number(event.correct);
        state.firstAttemptAccuracy = state.firstCorrect / state.firstAttempts;
      }
      if (!event.correct) {
        state.consecutiveCorrect = 0;
        state.lastMistake = at;
        if (at - clock.miss >= learning.recallCooldown) {
          clock.miss = at;
          clock.step = 0;
          state.recall = Math.max(0, state.recall - learning.missPenalty);
          // A lapse also reduces confidence from earlier passive exposure.
          state.familiarity = Math.max(0, state.familiarity - learning.familiarityStep);
          state.interval = learning.lapseInterval;
          state.due = at + state.interval;
        }
      } else {
        const matching = event.matchingChoices;
        // The last two pairs offer too little independent recall evidence.
        if (matching !== undefined && matching <= 2) continue;
        state.consecutiveCorrect++;
        const eligible = at - clock.recall >= learning.recallCooldown && at - clock.miss >= learning.recallCooldown;
        const assisted = event.ordinal > 1 || event.hints > 0 || event.selfRating === 'hard';
        const rushed = matching === undefined && event.elapsedMs < learning.minimumRecallTime;
        const due = state.lastSuccess === null || state.due === null || at >= state.due;
        if (eligible && !rushed && (due || (matching === undefined && clock.step === 0))) {
          clock.recall = at;
          const weight = (event.ordinal > 1 ? learning.retryCredit : 1)
            * (event.hints ? learning.assistedCredit ** event.hints : 1)
            * (matching !== undefined ? (matching - 2) / matching
              : event.choices ? 1 - 1 / event.choices : learning.selfRatingCredit[event.selfRating ?? 'easy'])
            * (due ? 1 : learning.earlyCredit);
          const ceiling = assisted ? learning.masteryThresholds.familiar - 1 : 100;
          state.recall = Math.max(state.recall, Math.min(ceiling - state.familiarity, state.recall + learning.recallGain * weight));
          if (!assisted && due) {
            state.lastSuccess = at;
            state.interval = learning.intervals[Math.min(clock.step, learning.intervals.length - 1)];
            clock.step++;
            state.due = at + state.interval;
          } else if (state.due === null || state.due <= at) {
            state.interval = learning.lapseInterval;
            state.due = at + state.interval;
          }
        }
      }
    }
    state.recall = Math.min(100 - state.familiarity, state.recall);
    state.score = state.familiarity + state.recall;
  }
  return states;
}

export function retention(state: Mastery, now: number): number {
  return state.lastSuccess === null ? 0
    : learning.retentionAtDue ** (Math.max(0, now - state.lastSuccess) / (state.interval || learning.intervals[0]));
}

export const masteryLevels = ['Unseen', 'Weak', 'Learning', 'Familiar', 'Mastered'] as const;
export function masteryLevel(state?: Mastery): typeof masteryLevels[number] {
  if (!state?.exposures && !state?.reveals && !state?.firstAttempts) return 'Unseen';
  if (state.score >= learning.masteryThresholds.mastered) return 'Mastered';
  if (state.score >= learning.masteryThresholds.familiar) return 'Familiar';
  return state.score >= learning.masteryThresholds.learning ? 'Learning' : 'Weak';
}

export function masterySummary(items: readonly Item[], states: ReadonlyMap<string, Mastery>, now: number) {
  const counts = { Unseen: 0, Weak: 0, Learning: 0, Familiar: 0, Mastered: 0 };
  let score = 0;
  let due = 0;
  for (const item of items) {
    const state = states.get(item.id);
    counts[masteryLevel(state)]++;
    score += state?.score ?? 0;
    if (state?.due != null && state.due <= now) due++;
  }
  return { percent: items.length ? Math.round(score / items.length) : 0, due, counts };
}
