import { describe, expect, it } from 'vitest';
import { gradeTranslation, translationHints } from '../src/domain/typed-translation';
import { defaultFilter, type Attempt, type Card } from '../src/domain/model';
import { nextQuestion, startSession } from '../src/domain/study';
import { projectMastery } from '../src/domain/mastery';
import { recallEvent, sessionLearningEvents } from '../src/domain/learning-events';
import { practiceOrder } from '../src/domain/adaptive-practice';
import { learning } from '../src/domain/learning-config';
import { validateAttempt } from '../src/domain/backup';
import { browserSpeech } from '../src/platform/speech';

const at = '2026-12-03T08:00:00.000Z';
const card: Card = { id: 'bonjour', deckId: 'fr', createdAt: at, kind: 'card', term: 'Bonjour', definition: 'Good morning',
  formula: '', metadata: { 'Alternative translations': 'Hello|Hi there\nGood day', 'Alternative terms': 'Salut' } };
const exercise = { type: 'typed-translation', direction: 'target-first' } as const;
const cards = [card, ...['two', 'three', 'four'].map(id => ({ ...card, id }))];
const session = startSession('cards', cards, { ...defaultFilter, category: 'languages' }, 'all-or-nothing', 'typed', at, 4, 0, exercise, 'adaptive');
const attempt: Attempt = { id: 'answer', sessionId: session.id, itemId: card.id, selected: [], at, responseMs: 2000, policy: session.policy,
  typedRound: 0, typedAnswer: 'Hello', recall: null, score: 1, perfect: true };

describe('typed translation', () => {
  it('accepts explicit alternatives and safe formatting in either direction', () => {
    for (const answer of ['Hello!', '  good　MORNING. ', 'Hi   there', 'Good day？']) {
      expect(gradeTranslation(answer, card, exercise)).toMatchObject({ score: 1, perfect: true });
    }
    const reverse = { ...exercise, direction: 'reference-first' as const };
    expect(gradeTranslation('Salut', card, reverse).perfect).toBe(true);
    expect(gradeTranslation('Salut', card, exercise).score).toBe(0);
    expect(gradeTranslation("J'aime", { ...card, definition: 'J’aime' }, exercise).perfect).toBe(true);
    expect(gradeTranslation('Cafe\u0301', { ...card, definition: 'Café' }, exercise).perfect).toBe(true);
  });

  it('reserves partial credit for bounded spelling feedback and preserves meaningful differences', () => {
    expect(gradeTranslation('Bounjour', { ...card, definition: card.term }, exercise).score).toBe(0.5);
    expect(gradeTranslation('cafe', { ...card, definition: 'café' }, exercise).score).toBe(0.5);
    for (const [answer, definition] of [['cat', 'car'], ['can', 'cannot'], ['not good morning', card.definition], ['明日', '今日'], ['100', '10']]) {
      expect(gradeTranslation(answer, { ...card, definition }, exercise).score).toBe(0);
    }
    validateAttempt({ ...attempt, typedAnswer: '', score: 0, perfect: false }, session, card);
    expect(() => validateAttempt({ ...attempt, typedRound: undefined }, session, card)).toThrow(/score/);
    expect(() => validateAttempt({ ...attempt, typedAnswer: 'can' }, session, card)).toThrow(/score/);
  });

  it('limits hints to part of the word or phrase and keeps CJK graphemes intact', () => {
    expect(translationHints(session, card, 'en')).toEqual(['Good', 'Good m']);
    expect(translationHints(session, { ...card, definition: '我喜欢学习' }, 'zh-CN')).toEqual(['我', '我喜']);
    expect(translationHints(session, { ...card, definition: '月' }, 'ja')).toEqual([]);
  });

  it('uses the existing mastery weights, cooldown and encounter deduplication', () => {
    const independent = recallEvent(session, attempt, 0);
    const hintedSession = { ...session, typedHints: 1 as const };
    const [hint] = sessionLearningEvents(session, hintedSession, () => 'hint');
    const assisted = recallEvent(hintedSession, attempt, 0);
    expect(hint).toMatchObject({ kind: 'hint', ordinal: 1 });
    expect(projectMastery([independent]).get(card.id)?.score).toBe(learning.recallGain);
    expect(projectMastery([recallEvent(session, attempt, 4)]).get(card.id)?.score).toBeLessThan(learning.recallGain);
    expect(projectMastery([independent, hint, { ...assisted, id: 'fork' }]).get(card.id))
      .toMatchObject({ score: learning.recallGain * learning.assistedCredit, firstAttempts: 1, hintCount: 1 });
    const partial = { ...attempt, perfect: false, score: 0.5, typedAnswer: 'Hlelo' };
    const missed = recallEvent(session, partial, 0);
    const next = nextQuestion({ ...session, answered: true, typedHints: 2 }, cards, at, undefined, true);
    expect(next.typedHints).toBeUndefined();
    expect(next.queue).toEqual([...cards.map(item => item.id), card.id]);
    const retry = recallEvent({ ...next, index: 4 }, { ...attempt, id: 'retry', typedRound: 4, at: '2026-12-03T08:01:00Z' }, 0);
    expect(retry).toMatchObject({ ordinal: 2, choices: 0 });
    const mastery = projectMastery([missed, retry]);
    expect(mastery.get(card.id)).toMatchObject({ score: 0, firstAttempts: 1, incorrect: 1 });
    expect(practiceOrder([...cards].reverse(), mastery, Date.parse(at), { random: () => 0 })[0]).toBe(card);
  });
});

it('cancels the owned utterance on replay or navigation and ignores late events', () => {
  class Utterance {
    onend: (() => void) | null = null;
    onerror: (() => void) | null = null;
  }
  const queue: Utterance[] = [];
  let cancels = 0;
  const host = { speechSynthesis: { getVoices: () => [], cancel: () => { cancels++; queue.length = 0; },
    speak: (utterance: Utterance) => queue.push(utterance) }, SpeechSynthesisUtterance: Utterance } as unknown as Window;
  const first = browserSpeech(host)!;
  const next = browserSpeech(host)!;
  const statuses: string[] = [];
  const notify = (status: string) => statuses.push(status);
  first.play('initial', 'en', notify);
  const oldCallback = queue[0].onerror!;
  next.play('next', 'en', notify, 0.65);
  oldCallback();
  first.stop();
  expect(queue).toHaveLength(1);
  next.stop();
  expect(queue).toHaveLength(0);
  expect(cancels).toBe(2);
  expect(statuses).toEqual(['playing', 'stopped', 'playing']);
});
