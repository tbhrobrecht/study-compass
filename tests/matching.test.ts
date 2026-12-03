import { describe, expect, it } from 'vitest';
import { createBackup, parseBackup } from '../src/domain/backup';
import { type Card, type Session, defaultFilter, emptyLibrary } from '../src/domain/model';
import { createMatchingRound, matchingAccuracy, matchingAvailable, matchingComparable, matchingEncounter,
  matchingMove, matchingSize, selectMatchingCards, validateMatching } from '../src/domain/matching';
import { MatchingClock, formatMatchingTime } from '../src/domain/matching-clock';
import { projectMastery, type Mastery } from '../src/domain/mastery';
import { day } from '../src/domain/learning-config';
import type { LearningEvent } from '../src/domain/learning-events';
import { DexieStorage, StudyDatabase } from '../src/storage/dexie';
import { parseCloudRecord } from '../src/domain/sync';
import { matchingReviews, reviewStatistics, startSession } from '../src/domain/study';

const at = '2026-12-03T08:00:00.000Z';
const card = (id: string, term = `Term ${id}`, definition = `Definition ${id}`, metadata = {}): Card =>
  ({ id, kind: 'card', deckId: 'deck', createdAt: at, term, definition, formula: '', metadata });
const cards = Array.from({ length: 8 }, (_, index) => card(String(index)));
const round = (count = 8): Session => {
  const session = startSession('cards', cards.slice(0, count), { ...defaultFilter, category: 'subjects', deckId: 'deck' },
    'all-or-nothing', 'round', at, count, 0, { type: 'matching', direction: 'target-first' });
  return { ...session, queue: cards.slice(0, count).map(item => item.id),
    matching: createMatchingRound(cards.slice(0, count).map(item => item.id), cards.slice(0, count), new Map(), () => 0) };
};
const move = (session: Session, term: string, definition: string, definitionFirst = false) => {
  const left = { side: 'term' as const, id: term };
  const right = { side: 'definition' as const, id: definition };
  return matchingMove(session, definitionFirst ? right : left, definitionFirst ? left : right,
    session.revision * 200 + 400, at, () => crypto.randomUUID());
};

function rng(seed: number) {
  return () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

describe('matching boards', () => {
  it('adapts the default size by viewport and eligible cards', () => {
    expect([matchingSize(320, 568), matchingSize(390, 700), matchingSize(390, 844), matchingSize(1024, 800)]).toEqual([4, 6, 8, 8]);
    expect(selectMatchingCards(cards.slice(0, 3), new Map(), [], Date.parse(at), 8)).toHaveLength(3);
    const long = cards.map(value => ({ ...value, definition: value.definition.repeat(20) }));
    expect(selectMatchingCards(long, new Map(), [], Date.parse(at), 8)).toHaveLength(4);
  });

  it('excludes normalized duplicate faces, authored alternative answers and cross-links', () => {
    const a = card('a', 'Cafe\u0301', 'A drink', { 'alternative translations': 'Beverage' });
    const b = card('b', 'Third', ' beverage! ');
    const c = card('c', 'CAFÉ ', 'Coffee shop');
    const d = card('d', 'Window', 'Window definition');
    expect(matchingAvailable([a, b])).toBe(false);
    expect(matchingAvailable([a, c])).toBe(false);
    expect(matchingAvailable([a, b, d])).toBe(true);
    expect(matchingAvailable([a, d], [a, d, card('cross', a.term, d.definition)])).toBe(false);
    const picked = selectMatchingCards([a, b, c, d], new Map(), [], Date.parse(at), 8, rng(2));
    expect(picked).toContain(d);
    expect(picked.length).toBeGreaterThanOrEqual(2);
  });

  it('varies an otherwise identical board when a compatible replacement exists', () => {
    const pool = [...cards, card('extra')];
    const previous = round();
    const picked = selectMatchingCards(pool, new Map(), [previous], Date.parse(at), 8, rng(76));
    expect(picked.map(item => item.id)).toContain('extra');
    expect(picked).toHaveLength(8);
  });

  it('varies combinations and includes weak, unseen, due and mastered cards without fixed quotas', () => {
    const pool = Array.from({ length: 24 }, (_, i) => card(String(i)));
    const unseen = projectMastery([{ id: crypto.randomUUID(), itemId: '12', encounter: 'view', at,
      kind: 'view', flashcard: false }]).get('12')!;
    const states = new Map<string, Mastery>();
    pool.slice(4).forEach((item, index) => states.set(item.id, { ...unseen,
      score: index < 6 ? 14 : index < 12 ? 48 : 95, exposures: index + 1,
      due: index % 2 ? Date.parse(at) - day : Date.parse(at) + day,
      lastSuccess: Date.parse(at) - day, lastPracticed: Date.parse(at) - day * (index + 1),
    }));
    const history = [round()];
    const random = rng(19);
    const samples = Array.from({ length: 130 }, () =>
      selectMatchingCards(pool, states, history, Date.parse(at), 8, random).map(item => Number(item.id)));
    expect(new Set(samples.flat()).size).toBe(24);
    expect(new Set(samples.map(sample => sample.filter(id => id >= 16).length)).size).toBeGreaterThan(3);
    expect(samples.reduce((sum, sample) => sum + sample.filter(id => id < 8).length, 0)).toBeLessThan(260);
  });
});

describe('matching evidence', () => {
  it('penalizes the initiating card once, discounts retries and gives no recall for the final two', () => {
    let saved = round();
    const events: LearningEvent[] = [];
    const play = (term: string, definition: string, reverse = false) => {
      const result = move(saved, term, definition, reverse)!;
      saved = result.next;
      events.push(...result.events);
    };
    play('0', '1', true);
    expect(move(saved, '0', '1')).toBeUndefined();
    play('2', '1', true);
    play('0', '0');
    play('1', '1');
    play('3', '3');
    play('2', '2');
    play('4', '4');
    play('5', '5');
    play('6', '6');
    play('7', '7');
    const mastery = projectMastery(events);
    expect(events.filter(event => event.kind === 'recall' && !event.correct).map(event => event.itemId)).toEqual(['1']);
    expect(mastery.get('3')!.score).toBeGreaterThan(mastery.get('0')!.score);
    expect(mastery.get('1')!.score).toBe(0);
    expect(mastery.get('6')!.score).toBe(0);
    expect(mastery.get('7')!.score).toBe(0);
    expect(matchingAccuracy(saved)).toMatchObject({ first: 5, incorrect: 2 });
    expect(saved.status).toBe('complete');
    expect(reviewStatistics(cards, matchingReviews([saved, round()]))).toMatchObject({
      reviewed: 8, attempts: 8, accuracy: 5 / 8, incorrect: 3,
    });
    expect(move(saved, '0', '0')).toBeUndefined();
    validateMatching(saved, new Map(cards.map(item => [item.id, item])));
  });

  it('keeps reversed wrong edges distinct and discounts choices already eliminated', () => {
    const first = move(round(4), '0', '1')!.next;
    const second = move(first, '1', '0')!.next;
    const result = move(second, '0', '0')!;
    expect(result.events).toMatchObject([{ matchingChoices: 2, ordinal: 2 }]);
    expect(projectMastery(result.events).get('0')?.score).toBe(0);
  });

  it('uses the same mastery projection and due schedule across rounds without time-based credit', () => {
    const clean = move(round(), '0', '0')!.events[0];
    const next = { ...clean, id: crypto.randomUUID(), encounter: 'new round', at: new Date(Date.parse(at) + 60 * 60_000).toISOString() };
    const mature = { ...next, id: crypto.randomUUID(), encounter: 'next day', at: new Date(Date.parse(at) + day).toISOString() };
    const baseline = projectMastery([clean]).get('0')!.score;
    expect(baseline).toBeGreaterThan(0);
    expect(projectMastery([clean, next]).get('0')?.score).toBe(baseline);
    expect(projectMastery([clean, next, mature]).get('0')!.score).toBeGreaterThan(baseline);
  });
});

describe('matching time and persistence', () => {
  it('excludes background time and only compares similar completed rounds', () => {
    const clock = new MatchingClock({ elapsedMs: 2000, interrupted: false });
    clock.resume(100);
    clock.pause(1600);
    expect(clock.read(99_000)).toEqual({ elapsedMs: 3500, interrupted: true });
    clock.resume(100_000);
    expect(formatMatchingTime(clock.read(100_950).elapsedMs)).toBe('0:04.4');
    const first = round(4);
    const next = { ...first, id: 'later', status: 'complete' as const };
    expect(matchingComparable(first, next)).toBe(true);
    expect(matchingComparable(first, { ...next, matching: { ...next.matching!, reading: 'long' } })).toBe(false);
    expect(matchingComparable(first, { ...next, queue: ['0', '1'] })).toBe(false);
  });

  it('restores persisted progress, rejects stale moves and preserves cloud record shape', async () => {
    const storage = new DexieStorage(new StudyDatabase(`matching-test-${crypto.randomUUID()}`));
    const data = { ...emptyLibrary(), subjects: [{ id: 'subject', name: 'Subject' }],
      decks: [{ id: 'deck', subjectId: 'subject', name: 'Cards', lectureId: null, createdAt: at }], items: cards };
    await storage.restore(data);
    const initial = round();
    await storage.commitSession(initial, null);
    const { next, events } = move(initial, '1', '0', true)!;
    await storage.commitSession(next, 0, [], events);
    await expect(storage.commitSession(next, 0, [], events)).rejects.toThrow('another window');
    const snapshot = await storage.load();
    expect(parseBackup(createBackup(snapshot, at))).toEqual(snapshot);
    expect(snapshot.learning_events[0].encounter).toBe(matchingEncounter(initial));
    expect(parseCloudRecord({ entity: 'sessions', id: next.id, data: next, seq: '4', version: 1 }).data)
      .toEqual({ ...next, revision: 0 });
    expect(parseCloudRecord({ entity: 'learning_events', id: events[0].id, data: events[0], seq: '5', version: 1 }).data)
      .toEqual(events[0]);
    expect(() => validateMatching({ ...next, matching: { ...next.matching!,
      moves: [...next.matching!.moves, ...next.matching!.moves] } }, new Map(cards.map(item => [item.id, item])))).toThrow();
    await storage.db.delete();
  });
});
