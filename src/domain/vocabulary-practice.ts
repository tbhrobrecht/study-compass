import { evaluate, shuffled } from './assessment';
import { AnswerId, type Attempt, type Card, type Item, type Library, type Question, type Session } from './model';

const comparable = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[\p{P}\s]+/gu, ' ').trim();
const meanings = (definition: string) => definition.split(/[,;/|\n(（]/)
  .map(part => comparable(part).normalize('NFD').replace(/\p{M}/gu, '').replace(/^(?:an?|the|to) /, '')).filter(Boolean);

export function vocabularyOptions(card: Card, pool: readonly Card[], random = Math.random): string[] {
  const term = comparable(card.term);
  const used = new Set([card, ...pool.filter(other => comparable(other.term) === term)].flatMap(other => meanings(other.definition)));
  const options = [card.id];
  for (const other of shuffled(pool, random)) {
    if (other.id === card.id || comparable(other.term) === term) continue;
    const alternatives = meanings(other.definition);
    if (!alternatives.length || alternatives.some(meaning => used.has(meaning))) continue;
    alternatives.forEach(meaning => used.add(meaning));
    options.push(other.id);
    if (options.length === 4) break;
  }
  return options;
}

export function prepareVocabularyQuestion(session: Session, library: Library, random = Math.random): Session {
  if (session.exercise?.type !== 'vocabulary-practice' || session.status !== 'active') return session;
  const card = library.items.find(item => item.id === session.queue[session.index]);
  if (card?.kind !== 'card') throw new Error('Session vocabulary is missing.');
  const deck = library.decks.find(deck => deck.id === card.deckId);
  const topic = session.filter.lectureId;
  const decks = new Set(topic && !session.filter.deckId && deck?.lectureId === topic
    ? library.decks.filter(candidate => candidate.lectureId === topic && candidate.subjectId === deck.subjectId).map(candidate => candidate.id)
    : [card.deckId]);
  const pool = library.items.filter((item): item is Card => item.kind === 'card' && decks.has(item.deckId));
  const options = vocabularyOptions(card, pool, random);
  return { ...session, vocabularyOptions: options, optionOrder: shuffled(AnswerId.options.slice(0, options.length), random) };
}

export function vocabularyQuestion(session: Session, items: readonly Item[]): Question | undefined {
  const card = items.find(item => item.id === session.queue[session.index]);
  const optionCards = session.vocabularyOptions?.map(id => items.find(item => item.id === id));
  if (card?.kind !== 'card' || !optionCards?.every((item): item is Card => item?.kind === 'card')) return;
  const { id, deckId, createdAt, metadata } = card;
  return { id, deckId, createdAt, metadata, kind: 'mcq', question: card.term, explanation: '', correct: ['a'],
    options: optionCards.map((option, index) => ({ id: AnswerId.options[index], text: option.definition })) };
}

export function answerVocabulary(session: Session, question: Question, selected: AnswerId, id: string, now: string) {
  if (session.exercise?.type !== 'vocabulary-practice' || session.status !== 'active' || session.answered || session.selected.includes(selected)) return;
  const optionId = session.vocabularyOptions?.[AnswerId.options.indexOf(selected)];
  if (!optionId) return;
  const scorable = question.options.length > 1;
  const result = scorable ? evaluate(question, [selected], 'all-or-nothing') : undefined;
  const next: Session = { ...session, selected: [...session.selected, selected], answered: optionId === question.id,
    updatedAt: now, revision: session.revision + 1 };
  const attempt: Attempt | undefined = result && { id, sessionId: session.id, itemId: question.id, at: now,
    responseMs: Math.max(0, Date.parse(now) - Date.parse(session.questionStartedAt)), selected: result.selected,
    score: result.score, perfect: result.perfect, policy: session.policy, recall: null,
    vocabulary: { optionId, firstAttempt: !session.selected.length } };
  return { next, attempt };
}

const roundKey = (attempt: Attempt) => JSON.stringify([attempt.sessionId, attempt.itemId]);
const byTime = (a: Attempt, b: Attempt) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id);

export function scoredAttempts(attempts: readonly Attempt[]): Attempt[] {
  const first = new Map<string, Attempt>();
  for (const attempt of attempts) {
    if (!attempt.vocabulary?.firstAttempt) continue;
    const key = roundKey(attempt);
    const previous = first.get(key);
    if (!previous || byTime(attempt, previous) < 0) first.set(key, attempt);
  }
  return attempts.filter(attempt => !attempt.vocabulary || first.get(roundKey(attempt)) === attempt);
}

export function vocabularyResults(attempts: readonly Attempt[]) {
  const history = attempts.filter(attempt => attempt.vocabulary);
  const first = scoredAttempts(history);
  return { first, correct: first.filter(attempt => attempt.perfect).length,
    resolved: new Set(history.filter(attempt => attempt.perfect).map(attempt => attempt.itemId)).size,
    wrong: history.filter(attempt => !attempt.perfect).length };
}

const intervals = [1, 3, 7, 14, 30, 60];
const dayMs = 86_400_000;

export function vocabularySchedule(attempts: readonly Attempt[]) {
  const schedule = new Map<string, { due: number; streak: number }>();
  for (const attempt of scoredAttempts(attempts).filter(attempt => attempt.vocabulary).sort(byTime)) {
    const at = Date.parse(attempt.at);
    const previous = schedule.get(attempt.itemId);
    if (!attempt.perfect) schedule.set(attempt.itemId, { due: at, streak: 0 });
    else if (!previous || at >= previous.due) {
      const streak = Math.min((previous?.streak ?? 0) + 1, intervals.length);
      schedule.set(attempt.itemId, { due: at + intervals[streak - 1] * dayMs, streak });
    }
  }
  return schedule;
}

export function vocabularyQueue(items: readonly Item[], attempts: readonly Attempt[], now: string) {
  const schedule = vocabularySchedule(attempts);
  const missed: Item[] = [], due: Item[] = [], fresh: Item[] = [], early: Item[] = [];
  for (const item of items) {
    const review = schedule.get(item.id);
    if (!review) fresh.push(item);
    else if (!review.streak) missed.push(item);
    else if (review.due <= Date.parse(now)) due.push(item);
    else early.push(item);
  }
  const queue = [...shuffled(missed), ...shuffled(due), ...shuffled(fresh)];
  return queue.length ? queue : shuffled(early);
}
