import { categoryOf } from './categories';
import { exerciseFor } from './exercises';
import type { Category, Library, Session } from './model';

function sessionDecks(library: Library, session: Session) {
  const itemIds = new Set(session.queue);
  const deckIds = new Set(library.items.filter(item => itemIds.has(item.id)).map(item => item.deckId));
  return library.decks.filter(deck => deckIds.has(deck.id));
}

export function sessionCategory(library: Library, session: Session): Category {
  if (session.filter.category) return session.filter.category;
  if (session.exercise) return 'languages';
  const deck = sessionDecks(library, session)[0];
  const group = library.subjects.find(subject => subject.id === deck?.subjectId);
  return group ? categoryOf(group) : 'subjects';
}

export function savedSessionDetails(library: Library, session: Session) {
  const decks = sessionDecks(library, session);
  const groups = library.subjects.filter(subject => decks.some(deck => deck.subjectId === subject.id));
  const category = sessionCategory(library, session);
  const mode = session.exercise?.type === 'vocabulary-practice' ? 'Vocabulary practice' : exerciseFor(session).label;
  const direction = session.exercise && exerciseFor(session).settings.includes('direction')
    ? (session.exercise.direction === 'reference-first' ? 'Reference → Target' : 'Target → Reference') : '';
  return {
    title: [groups.length === 1 ? groups[0].name : '', decks.length === 1 ? decks[0].name : decks.length ? `${decks.length} learning sets` : 'Saved material'].filter(Boolean).join(' / '),
    detail: [mode, direction, session.status === 'active' ? `${session.index + 1} of ${session.queue.length}` : 'Complete'].filter(Boolean).join(' · '),
    category,
  };
}

export function mostRecentFirst(a: Session, b: Session) {
  return Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || a.id.localeCompare(b.id);
}
