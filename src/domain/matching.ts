import { shuffled } from './assessment';
import { practicePriority } from './adaptive-practice';
import { day } from './learning-config';
import type { LearningEvent } from './learning-events';
import type { Mastery } from './mastery';
import type { Card, Item, Session } from './model';
import { translationKey, translationCandidates } from './typed-translation';

export type MatchingRound = NonNullable<Session['matching']>;
export const matchingEncounter = (session: Session) => JSON.stringify(['matching', session.id, session.startedAt]);

export type MatchingTile = { side: 'term' | 'definition'; id: string };

function matchingKey(text: string) {
  const normalized = text.normalize('NFKC').trim().toLowerCase();
  return translationKey(normalized) || normalized;
}

function pair(card: Card) {
  return {
    card, term: matchingKey(card.term), definition: matchingKey(card.definition),
    terms: new Set(translationCandidates(card, { type: 'typed-translation', direction: 'reference-first' }).map(matchingKey)),
    definitions: new Set(translationCandidates(card, { type: 'typed-translation', direction: 'target-first' }).map(matchingKey)),
  };
}

function compatible(a: ReturnType<typeof pair>, b: ReturnType<typeof pair>) {
  return a.term !== b.term && a.definition !== b.definition
    && !a.terms.has(b.term) && !b.terms.has(a.term)
    && !a.definitions.has(b.definition) && !b.definitions.has(a.definition);
}

function matchingCards(items: readonly Item[]) {
  return items.filter((item): item is Card => item.kind === 'card').map(pair)
    .filter(card => card.term && card.definition);
}

function hasTwoSides(cards: ReturnType<typeof matchingCards>) {
  return new Set(cards.map(card => card.term)).size > 1 && new Set(cards.map(card => card.definition)).size > 1;
}

// A material set may give the same term several valid meanings. Keep the
// authored cross-links even when the particular card is outside this round.
function compatiblePairs(cards: ReturnType<typeof matchingCards>) {
  const links = new Map<string, Set<string>>();
  for (const card of cards) {
    const definitions = links.get(card.term) ?? new Set<string>();
    for (const definition of card.definitions) definitions.add(definition);
    links.set(card.term, definitions);
  }
  return (a: ReturnType<typeof pair>, b: ReturnType<typeof pair>) => compatible(a, b)
    && !links.get(a.term)?.has(b.definition) && !links.get(b.term)?.has(a.definition);
}

export function matchingAvailable(items: readonly Item[], context = items) {
  const cards = matchingCards(items);
  if (!hasTwoSides(cards)) return false;
  const canPair = compatiblePairs(context === items ? cards : matchingCards(context));
  const distinct = [...new Map(cards.map(card => [JSON.stringify([card.term, card.definition, [...card.terms], [...card.definitions]]), card])).values()];
  return distinct.some((card, index) => {
    for (let other = index + 1; other < distinct.length; other++) {
      if (canPair(card, distinct[other])) return true;
    }
    return false;
  });
}

export function matchingSize(width: number, height: number) {
  if (width < 380 || height < 620) return 4;
  if (width < 600 && height < 760) return 6;
  return 8;
}

export function selectMatchingCards(
  items: readonly Item[], states: ReadonlyMap<string, Mastery>, previous: readonly Session[],
  now: number, size: number, random = Math.random, context = items,
) {
  // A random emphasis changes the mix each round. The positive weight floor
  // keeps practiced cards eligible even in rounds emphasizing weak cards.
  const emphasis = 2 * random() - 0.75;
  const recent = new Map<string, number>();
  previous.filter(session => session.matching).slice(0, 4).forEach((session, index) => {
    session.queue.forEach(id => recent.set(id, (recent.get(id) ?? 0) + 1 / (index + 1)));
  });
  const candidates = matchingCards(items);
  if (!hasTwoSides(candidates)) return [];
  const canPair = compatiblePairs(context === items ? candidates : matchingCards(context));
  const ranked = candidates.map(entry => {
    const state = states.get(entry.card.id);
    const priority = practicePriority(state, now, false);
    const age = Math.min(1, Math.max(0, now - (state?.lastPracticed ?? now)) / (14 * day));
    const weight = (2 + 3 * age + 2 / (1 + (state?.exposures ?? 0)))
      * Math.exp(emphasis * priority / 12) / (1 + 3 * (recent.get(entry.card.id) ?? 0));
    return { entry, key: -Math.log(Math.max(Number.EPSILON, random())) / weight };
  }).sort((a, b) => a.key - b.key).map(value => value.entry);
  let best: typeof ranked = [];
  // Retry with another anchor when a synonym or a long tile blocks a larger board.
  for (const [index, anchor] of ranked.entries()) {
    const round = [anchor];
    let longTiles = longestSide(anchor.card) > 140 ? 1 : 0;
    for (const candidate of ranked) {
      if (round.length >= size) break;
      const isLong = longestSide(candidate.card) > 140;
      if (size > 4 && round.length >= 4 && longTiles + Number(isLong) > 2) continue;
      if (!round.every(card => canPair(card, candidate))) continue;
      round.push(candidate);
      longTiles += Number(isLong);
    }
    if (round.length > best.length) best = round;
    if (best.length === size) break;
    // Once a valid board exists, bound the search on large decks.
    if (best.length >= 2 && index >= 15) break;
  }
  const previousBoard = previous.find(session => session.matching)?.queue;
  if (previousBoard?.length === best.length && best.every(({ card }) => previousBoard.includes(card.id))) {
    for (const candidate of ranked) {
      if (previousBoard.includes(candidate.card.id)) continue;
      const replacement = best.findIndex((_, index) => {
        const updated = best.map((other, position) => position === index ? candidate : other);
        const longCount = updated.filter(({ card }) => longestSide(card) > 140).length;
        return (updated.length <= 4 || longCount <= 2)
          && best.every((other, otherIndex) => index === otherIndex || canPair(candidate, other));
      });
      if (replacement >= 0) { best[replacement] = candidate; break; }
    }
  }
  return best.map(entry => entry.card);
}

function longestSide(card: Card) {
  return Math.max(card.term.length, card.definition.length);
}

export function createMatchingRound(queue: readonly string[], cards: readonly Card[], states: ReadonlyMap<string, Mastery>, random = Math.random): MatchingRound {
  const score = cards.reduce((sum, card) => sum + (states.get(card.id)?.score ?? 0), 0) / cards.length;
  const density = cards.reduce((sum, card) => sum + longestSide(card), 0) / cards.length;
  return { definitions: shuffled(queue, random), moves: [], elapsedMs: 0,
    difficulty: Math.min(3, Math.floor(score / 25)), reading: density > 100 ? 'long' : 'short', interrupted: false };
}

export function matchedIds(round: MatchingRound) {
  return new Set(round.moves.filter(move => move.term === move.definition).map(move => move.term));
}

export function matchingAccuracy(session: Session) {
  const moves = session.matching?.moves ?? [];
  const missed = new Set(moves.filter(move => move.term !== move.definition).flatMap(move => [move.term, move.definition]));
  return {
    incorrect: moves.filter(move => move.term !== move.definition).length,
    first: moves.filter(move => move.term === move.definition && !missed.has(move.term)).length,
    missed,
  };
}

export function matchingComparable(a: Session, b: Session) {
  return a.id !== b.id && !!a.matching && !!b.matching && b.status === 'complete'
    && a.filter.deckId === b.filter.deckId && a.filter.target === b.filter.target && a.queue.length === b.queue.length
    && a.matching.difficulty === b.matching.difficulty && a.matching.reading === b.matching.reading;
}

export function matchingMove(session: Session, first: MatchingTile, second: MatchingTile, elapsedMs: number, at: string, id: () => string) {
  const round = session.matching;
  if (!round || session.status !== 'active' || first.side === second.side) return;
  const done = matchedIds(round);
  if ([first, second].some(tile => done.has(tile.id) || !session.queue.includes(tile.id))) return;
  const term = first.side === 'term' ? first.id : second.id;
  const definition = first.side === 'definition' ? first.id : second.id;
  if (round.moves.some(move => move.term === term && move.definition === definition)) return;
  const correct = term === definition;
  const priorMistakes = round.moves.filter(move => move.term !== move.definition);
  const retry = priorMistakes.some(move => move.term === term || move.definition === term);
  const remaining = session.queue.length - done.size;
  const ruledOut = priorMistakes.filter(move =>
    (move.term === term && !done.has(move.definition)) || (move.definition === term && !done.has(move.term)));
  const choices = Math.max(1, remaining - ruledOut.length);
  const complete = correct && remaining === 1;
  const moves = [...round.moves, { term, definition, first: first.side }];
  const itemId = first.id;
  const events: LearningEvent[] = [];
  const missAlreadyRecorded = priorMistakes.some(move => (move.first === 'term' ? move.term : move.definition) === itemId);
  if (correct || !missAlreadyRecorded) events.push({
    id: id(), itemId, at, encounter: matchingEncounter(session),
    kind: 'recall', correct, ordinal: correct && retry ? 2 : 1, hints: 0, choices: 0,
    selfRating: null, matchingChoices: correct ? choices : remaining,
    // Matching evidence is weighted by alternatives, with no speed adjustment.
    elapsedMs: 0,
  });
  const next: Session = { ...session, updatedAt: at, revision: session.revision + 1,
    status: complete ? 'complete' : 'active', index: complete ? session.queue.length : 0,
    matching: { ...round, moves, elapsedMs: Math.max(round.elapsedMs, elapsedMs) } };
  return { next, events, correct };
}

export function validateMatching(session: Session, items: ReadonlyMap<string, Item>) {
  const round = session.matching;
  if (!round && session.exercise?.type !== 'matching') return;
  const invalid = () => { throw new Error('Invalid matching round.'); };
  if (!round || session.exercise?.type !== 'matching' || session.mode !== 'cards'
    || !session.filter.deckId || !session.filter.category || session.deadline || session.answered || session.revealed
    || session.policy !== 'all-or-nothing' || session.selected.length || session.optionOrder.length) return invalid();
  const ids = new Set(session.queue);
  const cards = matchingCards(session.queue.flatMap(id => items.get(id) ?? []));
  if (ids.size !== session.queue.length || ids.size < 2 || ids.size > 8 || cards.length !== ids.size
    || cards.some((card, index) => card.card.deckId !== session.filter.deckId || cards.slice(index + 1).some(other => !compatible(card, other)))
    || round.definitions.length !== ids.size || new Set(round.definitions).size !== ids.size
    || round.definitions.some(id => !ids.has(id))) return invalid();
  const done = new Set<string>();
  const tried = new Set<string>();
  for (const { term, definition } of round.moves) {
    const key = JSON.stringify([term, definition]);
    if (!ids.has(term) || !ids.has(definition) || done.has(term) || done.has(definition) || tried.has(key)) return invalid();
    tried.add(key);
    if (term === definition) done.add(term);
  }
  if ((done.size === ids.size) !== (session.status === 'complete')
    || session.index !== (session.status === 'complete' ? ids.size : 0)) return invalid();
}

export function remapMatching(round: MatchingRound, resolveItem: (id: string) => string): MatchingRound {
  return { ...round, definitions: round.definitions.map(resolveItem),
    moves: round.moves.map(move => ({ ...move, term: resolveItem(move.term), definition: resolveItem(move.definition) })) };
}
