import { day, learning } from './learning-config';
import { retention, type Mastery } from './mastery';
import { shuffled } from './assessment';

export function practicePriority(state: Mastery | undefined, now: number, fromCards: boolean) {
  const weights = learning.practice;
  if (!state?.exposures && !state?.firstAttempts && !state?.reveals && fromCards) return weights.unopened;
  if (!state) return weights.weakness;
  const age = Math.max(0, (now - (state.lastSuccess ?? state.lastPracticed ?? state.lastViewed ?? now)) / day);
  const mistake = state.lastMistake !== null && (state.lastSuccess === null || state.lastMistake >= state.lastSuccess);
  const overdue = state.due === null ? 0 : Math.min(1, Math.max(0, (now - state.due) / day + 1));
  return weights.weakness * (1 - state.score / 100) + weights.mistake * Number(mistake)
    + weights.overdue * overdue + weights.forgetting * (1 - retention(state, now))
    + (state.flashcardExposures ? weights.flashcard * (state.reveals ? 1 : weights.unrevealedFlashcardCredit) : weights.seen)
    + weights.age * Math.min(1, age / weights.ageDays);
}

/** Visit each item before starting another pass. A regular oldest-first slot
 * keeps well-known and unseen material eligible even during short sessions. */
export function practiceOrder<T extends { id: string }>(
  items: readonly T[], states: ReadonlyMap<string, Mastery>, now: number,
  { fromCards = false, unrestricted = false, previous, random = Math.random }: {
    fromCards?: boolean; unrestricted?: boolean; previous?: string; random?: () => number;
  } = {},
): T[] {
  const ordered = unrestricted ? shuffled(items, random) : rankedOrder(items, states, now, fromCards, random);
  if (ordered.length > 1 && ordered[0].id === previous) ordered.push(ordered.shift()!);
  return ordered;
}

function rankedOrder<T extends { id: string }>(
  items: readonly T[], states: ReadonlyMap<string, Mastery>, now: number, fromCards: boolean, random: () => number,
) {
  const weights = learning.practice;
  const priority = items.map(item => ({
    item, weight: practicePriority(states.get(item.id), now, fromCards) + random() * weights.jitter,
    recent: states.get(item.id)?.lastPracticed ?? -Infinity,
  })).sort((a, b) => b.weight - a.weight);
  const oldest = [...priority].sort((a, b) => a.recent - b.recent);
  const used = new Set<string>();
  let high = 0;
  let old = 0;
  const reviewed = items.reduce((sum, item) => sum + (states.get(item.id)?.firstAttempts ?? 0), 0);
  return items.map((_, index) => {
    while (high < priority.length && used.has(priority[high].item.id)) high++;
    while (old < oldest.length && used.has(oldest[old].item.id)) old++;
    const pick = (reviewed + index + 1) % weights.variedSlot === 0 ? oldest[old++] : priority[high++];
    used.add(pick.item.id);
    return pick.item;
  });
}

export function insertRetry(queue: readonly string[], index: number, missed: boolean) {
  const id = queue[index];
  const gap = learning.practice.retryGap;
  // Limit each item to one retry per pass, and preserve the original deck
  // membership. Short tails defer the lapse to the next pass or session.
  const tail = queue.slice(index + 1);
  const insertAt = index + gap + 1;
  if (!missed || queue.length >= 100_000 || tail.length < gap
    || new Set(tail.slice(0, gap)).size < gap || queue.indexOf(id) !== index || queue.lastIndexOf(id) !== index) return [...queue];
  return [...queue.slice(0, insertAt), id, ...queue.slice(insertAt)];
}
