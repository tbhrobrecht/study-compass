import { type AnswerId, type Policy, type Question, validateQuestion } from './model';

export function normaliseAnswers(input: string | readonly string[]): AnswerId[] {
  const parts = typeof input === 'string' ? input.split(',') : input;
  const ids = parts.map(p => p.trim().toLowerCase()).filter(Boolean);
  if (ids.some(id => !['a', 'b', 'c', 'd'].includes(id))) throw new Error('Answer identifiers must be A, B, C or D.');
  return [...new Set(ids)].sort() as AnswerId[];
}

export function evaluate(question: Question, input: string | readonly string[], policy: Policy) {
  const error = validateQuestion(question);
  if (error) throw new Error(error);
  const selected = normaliseAnswers(input);
  if (selected.some(a => !question.options.some(o => o.id === a))) throw new Error('Selected answer is not an available option.');
  const right = selected.filter(a => question.correct.includes(a));
  const wrong = selected.filter(a => !question.correct.includes(a));
  const missed = question.correct.filter(a => !selected.includes(a));
  const perfect = !wrong.length && !missed.length;
  let score: number;
  switch (policy) {
    case 'all-or-nothing': score = perfect ? 1 : 0; break;
    case 'positive': score = right.length / question.correct.length; break;
    case 'penalised': score = Math.max(0, (right.length - wrong.length) / question.correct.length); break;
    case 'legacy': score = question.correct.length === 1 ? (perfect ? 1 : 0) : Math.max(0, right.length / question.correct.length - 0.25 * wrong.length); break;
    default: throw new Error('Unknown scoring policy.');
  }
  return { selected, score, perfect, right, wrong, missed };
}

export function shuffled<T>(values: readonly T[], random: () => number = Math.random): T[] {
  const result = [...values];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
export function isTrueFalse(q: Question): boolean {
  return q.options.length === 2 && q.options.some(o => o.id === 'a' && o.text.trim().toLowerCase() === 'true') && q.options.some(o => o.id === 'b' && o.text.trim().toLowerCase() === 'false');
}
export function optionOrder(q: Question, random: () => number = Math.random): AnswerId[] {
  return isTrueFalse(q) ? ['a', 'b'] : shuffled(q.options.map(o => o.id), random);
}
