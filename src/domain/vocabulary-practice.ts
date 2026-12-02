import { evaluate, shuffled } from './assessment';
import { AnswerId, type Attempt, type Card, type Item, type Library, type Question, type Session, vocabularyExampleLimit } from './model';
import { vocabularyDetails } from './vocabulary';

const comparable = (text: string) => text.normalize('NFKC').toLowerCase().replace(/[\p{P}\s]+/gu, ' ').trim();
const withoutAccents = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '');
const meanings = (definition: string) => definition.split(/[,;/|\n(（]/)
  .map(part => withoutAccents(comparable(part)).replace(/^(?:an?|the|to) /, '')).filter(Boolean);

const words = (text: string): string[] => text.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
// These scripts often omit word boundaries. Match within a run of characters.
const unspaced = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const containsPhrase = (text: string, phrase: string) => unspaced.test(phrase)
  ? text.replaceAll(' ', '').includes(phrase.replaceAll(' ', ''))
  : ` ${text} `.includes(` ${phrase} `);

export function vocabularyExample(question: Question) {
  const term = words(question.question.normalize('NFKC').toLowerCase()).join(' ');
  const answer = question.options.find(option => question.correct.includes(option.id));
  if (!term || !answer) return;
  const translations = meanings(answer.text);
  const answerWords = words(withoutAccents(answer.text.normalize('NFKC').toLowerCase()));
  const stems = answerWords.filter(word => word.length >= 3 || unspaced.test(word));
  const answerPhrases = translations.map(translation => words(translation).join(' '));
  if (!answerPhrases.length || answerPhrases.some(phrase => !phrase)) return;
  for (const detail of vocabularyDetails(question.metadata)) {
    if (detail.label !== 'Example sentence') continue;
    const example = detail.value.trim().replace(/\s+/gu, ' ');
    if (example.length > vocabularyExampleLimit) continue;
    const exampleWords = words(example.normalize('NFKC').toLowerCase());
    const sentence = exampleWords.join(' ');
    if (sentence.length <= term.length || !containsPhrase(sentence, term)) continue;
    const folded = exampleWords.map(withoutAccents);
    if (answerPhrases.some(phrase => containsPhrase(folded.join(' '), phrase))
      || folded.some(word => answerWords.includes(word) || stems.some(stem => word.includes(stem)))) continue;
    return example;
  }
}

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

export function nextDistractor(question: Question, session: Pick<Session, 'optionOrder' | 'selected'>, eliminated: readonly AnswerId[]) {
  return session.optionOrder.find(id => !question.correct.includes(id) && !session.selected.includes(id) && !eliminated.includes(id));
}

export function nextVocabularyHint(session: Session, question: Question): Session['vocabularyHints'] {
  if (session.exercise?.type !== 'vocabulary-practice' || session.status !== 'active'
    || session.answered || question.options.length < 2) return;
  const hints = session.vocabularyHints;
  if (!hints) {
    const example = vocabularyExample(question);
    if (example) return { example, eliminated: [] };
  }
  const eliminated = hints?.eliminated ?? [];
  const distractor = nextDistractor(question, session, eliminated);
  if (distractor) return { ...hints, eliminated: [...eliminated, distractor] };
}

export function vocabularyCredit(correct: boolean, firstAttempt: boolean, hints: NonNullable<Attempt['vocabulary']>['hints']) {
  // Records written before hints keep their historical score and exactness.
  if (!hints) return { score: Number(correct), perfect: correct };
  return { score: correct && firstAttempt ? (hints.limit - hints.used) / hints.limit : 0,
    perfect: correct && firstAttempt && hints.used === 0 };
}

export function vocabularyHintUsage(session: Session) {
  const context = Number(!!session.vocabularyHints?.example);
  return { used: (session.vocabularyHints?.eliminated.length ?? 0) + context,
    limit: (session.vocabularyOptions?.length ?? 1) - 1 + context };
}

export function answerVocabulary(session: Session, question: Question, selected: AnswerId, id: string, now: string) {
  if (session.exercise?.type !== 'vocabulary-practice' || session.status !== 'active' || session.answered
    || session.selected.includes(selected) || session.vocabularyHints?.eliminated.includes(selected)) return;
  const optionId = session.vocabularyOptions?.[AnswerId.options.indexOf(selected)];
  if (!optionId) return;
  const scorable = question.options.length > 1;
  const result = scorable ? evaluate(question, [selected], 'all-or-nothing') : undefined;
  const firstAttempt = !session.selected.length;
  const hints = vocabularyHintUsage(session);
  const next: Session = { ...session, selected: [...session.selected, selected], answered: optionId === question.id,
    updatedAt: now, revision: session.revision + 1 };
  const attempt: Attempt | undefined = result && { id, sessionId: session.id, itemId: question.id, at: now,
    responseMs: Math.max(0, Date.parse(now) - Date.parse(session.questionStartedAt)), selected: result.selected,
    ...vocabularyCredit(result.perfect, firstAttempt, hints), policy: session.policy, recall: null,
    vocabulary: { optionId, firstAttempt, hints } };
  return { next, attempt };
}

const roundKey = (attempt: Attempt) => JSON.stringify([attempt.sessionId, attempt.itemId]);
const byTime = (a: Attempt, b: Attempt) => Date.parse(a.at) - Date.parse(b.at) || a.id.localeCompare(b.id);

export function scoredAttempts(attempts: readonly Attempt[]): Attempt[] {
  const rounds = new Map<string, { earliest: Attempt; lowest: Attempt; assisted: boolean }>();
  for (const attempt of attempts) {
    if (!attempt.vocabulary?.firstAttempt) continue;
    const key = roundKey(attempt);
    const round = rounds.get(key);
    // A round continued offline on two devices still contributes at most one
    // first attempt. If either branch used a hint, keep the lower credit.
    const assisted = !!attempt.vocabulary.hints?.used;
    if (!round) {
      rounds.set(key, { earliest: attempt, lowest: attempt, assisted });
      continue;
    }
    if (byTime(attempt, round.earliest) < 0) round.earliest = attempt;
    if ((attempt.score - round.lowest.score || byTime(attempt, round.lowest)) < 0) round.lowest = attempt;
    round.assisted ||= assisted;
  }
  return attempts.filter(attempt => {
    if (!attempt.vocabulary) return true;
    const round = rounds.get(roundKey(attempt));
    return !!round && attempt === (round.assisted ? round.lowest : round.earliest);
  });
}

export function vocabularyResults(attempts: readonly Attempt[]) {
  const history = attempts.filter(attempt => attempt.vocabulary);
  const first = scoredAttempts(history);
  const correct = (attempt: Attempt) => attempt.vocabulary?.optionId === attempt.itemId;
  return { first, correct: first.filter(attempt => attempt.perfect).length,
    assisted: new Set(history.filter(attempt => correct(attempt) && attempt.vocabulary?.hints?.used).map(attempt => attempt.itemId)).size,
    credit: first.reduce((sum, attempt) => sum + attempt.score, 0),
    resolved: new Set(history.filter(correct).map(attempt => attempt.itemId)).size,
    wrong: history.filter(attempt => !correct(attempt)).length };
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
