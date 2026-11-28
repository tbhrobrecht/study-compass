import { describe, expect, it } from 'vitest';
import { evaluate, normaliseAnswers, optionOrder, shuffled } from '../src/domain/assessment';
import { question } from './fixtures';
import type { Policy, Question } from '../src/domain/model';

describe('deterministic assessment policies', () => {
  it('normalises whitespace, case, order and repeated identifiers', () => {
    expect(normaliseAnswers(' C, a, A ')).toEqual(['a', 'c']);
    expect(evaluate(question, ['C', ' a', 'a'], 'penalised')).toMatchObject({ perfect: true, score: 1, selected: ['a', 'c'] });
  });
  it.each<Policy>(['all-or-nothing', 'positive', 'penalised', 'legacy'])('evaluates single answers and True/False with %s', policy => {
    const single = { ...question, correct: ['b'] } as Question;
    expect(evaluate(single, 'b', policy).score).toBe(1);
    expect(evaluate(single, 'a', policy).score).toBe(0);
    const tf: Question = { ...question, options: [{ id: 'a', text: 'True' }, { id: 'b', text: 'False' }], correct: ['a'] };
    expect(evaluate(tf, 'a', policy).perfect).toBe(true);
    expect(evaluate(tf, 'b', policy).score).toBe(0);
  });
  it('requires exact sets under all-or-nothing', () => {
    expect(evaluate(question, 'a', 'all-or-nothing').score).toBe(0);
    expect(evaluate(question, 'c,a', 'all-or-nothing').score).toBe(1);
    expect(evaluate(question, 'a,b,c', 'all-or-nothing').score).toBe(0);
  });
  it('awards positive partial credit independently from perfect recall', () => {
    expect(evaluate(question, 'a', 'positive').score).toBe(.5);
    expect(evaluate(question, 'a,b,c,d', 'positive')).toMatchObject({ score: 1, perfect: false });
  });
  it('penalises wrong selections with the documented denominator', () => {
    expect(evaluate(question, 'a', 'penalised').score).toBe(.5);
    expect(evaluate(question, 'a,b', 'penalised').score).toBe(0);
    expect(evaluate(question, 'a,b,c', 'penalised').score).toBe(.5);
    expect(evaluate(question, 'a,b,c,d', 'penalised').score).toBe(0);
  });
  it('matches the inspected Python legacy formula (fixed 25% penalty)', () => {
    expect(evaluate(question, 'a,b', 'legacy').score).toBe(.25);
    expect(evaluate(question, 'a,b,c', 'legacy').score).toBe(.75);
    expect(evaluate(question, 'a,b,c,d', 'legacy').score).toBe(.5);
  });
  it('rejects invalid questions and answer references', () => {
    expect(() => evaluate(question, 'e', 'penalised')).toThrow();
    expect(() => evaluate({ ...question, options: question.options.slice(0, 2) }, 'a', 'penalised')).toThrow();
    expect(() => evaluate({ ...question, correct: [] }, [], 'positive')).toThrow();
  });
  it('has bounded scores, duplicate invariance and order invariance for every answer subset', () => {
    for (const policy of ['all-or-nothing', 'positive', 'penalised', 'legacy'] as Policy[]) {
      for (let mask = 0; mask < 16; mask++) {
        const selected = question.options.filter((_, i) => mask & (1 << i)).map(o => o.id);
        const score = evaluate(question, selected, policy).score;
        expect(score).toBeGreaterThanOrEqual(0); expect(score).toBeLessThanOrEqual(1);
        expect(evaluate(question, [...selected].reverse(), policy).score).toBe(score);
        expect(evaluate(question, [...selected, ...selected], policy).score).toBe(score);
      }
    }
  });
});
describe('option randomisation', () => {
  it('shuffles a copy and preserves canonical correct answer IDs', () => {
    const order = optionOrder(question, () => 0);
    expect(order).toEqual(['b', 'c', 'd', 'a']);
    expect(question.options.map(o => o.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(evaluate(question, [order[1], order[3]], 'penalised').perfect).toBe(true);
    expect(shuffled([1, 2, 3], () => .999)).toEqual([1, 2, 3]);
  });
  it('keeps True/False fixed but shuffles arbitrary two-option questions', () => {
    const tf = { ...question, options: [{ id: 'a', text: ' TRUE ' }, { id: 'b', text: 'False' }], correct: ['a'] } as Question;
    expect(optionOrder(tf, () => 0)).toEqual(['a', 'b']);
    expect(optionOrder({ ...tf, options: [{ id: 'a', text: 'Yes' }, { id: 'b', text: 'No' }] }, () => 0)).toEqual(['b', 'a']);
  });
});
