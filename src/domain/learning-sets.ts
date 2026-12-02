import type { Deck, Library } from './model';

/** Old topic links are read as set context. Keep the stored name and link for older clients and backups. */
export function legacySetContext(library: Library, deck: Deck) {
  const topic = deck.lectureId && library.lectures.find(entry => entry.id === deck.lectureId && entry.subjectId === deck.subjectId);
  return topic && topic.name !== deck.name ? topic.name : undefined;
}
