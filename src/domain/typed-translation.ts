import type { Card, Exercise, Session } from './model';
import { cardSides } from './exercises';

// Keep these explicit character sets in sync with study_translation_key.
const upper = 'ABCDEFGHIJKLMNOPQRSTUVWXYZÀÂÄÇÉÈÊËÎÏÔÖÙÛÜŸÁÍÓÚÑÃÕÅÆØŒ';
const lower = 'abcdefghijklmnopqrstuvwxyzàâäçéèêëîïôöùûüÿáíóúñãõåæøœ';
const spacing = /[\t-\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000\ufeff]+/g;

export function translationKey(text: string) {
  return text.normalize('NFC').replace(spacing, ' ').trim()
    .replace(/[’‘]/g, "'").replace(/[.!?。！？]+$/, '').trimEnd()
    .replace(new RegExp('[' + upper + ']', 'g'), letter => lower[upper.indexOf(letter)]);
}

export function translationCandidates(card: Card, exercise?: Exercise) {
  const metadataKey = exercise?.direction === 'reference-first' ? 'alternative terms' : 'alternative translations';
  const alternatives = Object.entries(card.metadata).flatMap(([key, value]) =>
    key.trim().toLowerCase().replace(/[\t \-_]+/g, ' ') === metadataKey ? value.split(/\r\n?|\n|\|/) : []);
  return [cardSides(card, exercise).answer, ...alternatives.map(value => value.trim()).filter(Boolean)];
}

function closeSpelling(answer: string, expected: string) {
  const fold = (text: string) => text.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const a = fold(answer);
  const b = fold(expected);
  if (!/^[a-z]+$/.test(a) || !/^[a-z]+$/.test(b)) return false;
  if (a === b) return true;
  // Give feedback for a single dropped, extra or swapped letter in a longer
  // word. Substitutions and edits to short words can readily change meaning.
  const length = Math.max(a.length, b.length);
  if (length < 5 || length > 64 || Math.abs(a.length - b.length) > 1 || a[0] !== b[0]) return false;
  if (a.length === b.length) {
    for (let i = 1; i < a.length - 1; i++) {
      if (a.slice(0, i) + a[i + 1] + a[i] + a.slice(i + 2) === b) return true;
    }
    return false;
  }
  const [long, short] = a.length > b.length ? [a, b] : [b, a];
  for (let i = 1; i < long.length; i++) {
    if (long.slice(0, i) + long.slice(i + 1) === short) return true;
  }
  return false;
}

export function gradeTranslation(answer: string, card: Card, exercise?: Exercise) {
  const candidates = translationCandidates(card, exercise);
  const key = translationKey(answer);
  const exact = key ? candidates.find(candidate => translationKey(candidate) === key) : undefined;
  const close = key && !exact ? candidates.find(candidate => closeSpelling(key, translationKey(candidate))) : undefined;
  return { score: exact ? 1 : close ? 0.5 : 0, perfect: !!exact, expected: exact ?? close ?? candidates[0] };
}

const segment = (text: string) =>
  typeof Intl.Segmenter === 'function'
    ? Array.from(new Intl.Segmenter().segment(text), part => part.segment)
    : Array.from(text);

export function translationHints(session: Session, card: Card, locale?: string) {
  const { answer } = cardSides(card, session.exercise);
  const parts = segment(answer.trim());
  const limit = Math.floor(parts.length / 2);
  if (!limit) return [];
  const unspaced = /^(zh|ja|th|lo|km|my)(-|$)/i.test(locale ?? '');
  const firstWord = unspaced ? -1 : parts.findIndex(part => /\s/.test(part));
  const first = firstWord > 0 && firstWord <= limit ? firstWord : 1;
  return [...new Set([first, limit])].map(length => parts.slice(0, length).join('').trimEnd());
}

export function translationDifference(answer: string, expected: string) {
  const from = segment(answer.normalize('NFC'));
  const to = segment(expected.normalize('NFC'));
  let start = 0;
  let end = 0;
  while (start < Math.min(from.length, to.length) && from[start] === to[start]) start++;
  while (end < Math.min(from.length, to.length) - start && from.at(-1 - end) === to.at(-1 - end)) end++;
  return [from, to].map(parts => [
    parts.slice(0, start).join(''),
    parts.slice(start, parts.length - end).join(''),
    parts.slice(parts.length - end).join(''),
  ]);
}
