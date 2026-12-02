import { exerciseFor } from './exercises';
import type { Library, Session } from './model';

function sessionDecks(library: Library, session: Session) {
  const itemIds = new Set(session.queue);
  const deckIds = new Set(library.items.filter(item => itemIds.has(item.id)).map(item => item.deckId));
  return library.decks.filter(deck => deckIds.has(deck.id));
}

export function savedSessionDetails(library: Library, session: Session) {
  const decks = sessionDecks(library, session);
  const groups = library.subjects.filter(subject => decks.some(deck => deck.subjectId === subject.id));
  const mode = session.exercise?.type === 'vocabulary-practice' ? 'Vocabulary practice' : exerciseFor(session).label;
  const direction = session.exercise && exerciseFor(session).settings.includes('direction')
    ? (session.exercise.direction === 'reference-first' ? 'Reference → Target' : 'Target → Reference') : '';
  return {
    title: [groups.length === 1 ? groups[0].name : '', decks.length === 1 ? decks[0].name : decks.length ? `${decks.length} learning sets` : 'Saved material'].filter(Boolean).join(' / '),
    detail: [mode, direction].filter(Boolean).join(' · '),
  };
}

export function mostRecentFirst(a: Session, b: Session) {
  return Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.id.localeCompare(b.id);
}
