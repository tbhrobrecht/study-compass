import type { Category, Library, Subject } from './model';

export const categories = {
  languages: { label: 'Languages', group: 'language' },
  subjects: { label: 'Subjects', group: 'subject' },
} as const;

export function categoryOf(subject: Subject): Category {
  return subject.language ? 'languages' : 'subjects';
}

export function groupsIn(library: Library, category: Category) {
  return library.subjects.filter(group => categoryOf(group) === category);
}

export function groupForDeck(library: Library, deckId: string) {
  const deck = library.decks.find(d => d.id === deckId);
  return library.subjects.find(group => group.id === deck?.subjectId);
}

export function categoryForDeck(library: Library, deckId: string): Category {
  return groupForDeck(library, deckId)?.language ? 'languages' : 'subjects';
}

export function canonicalLocale(value: string) {
  try {
    const [locale] = Intl.getCanonicalLocales(value.trim());
    if (locale) return locale;
  } catch {
    // Intl also rejects structurally invalid tags.
  }
  throw new Error('Enter a language tag such as en, fr-FR or pt-BR.');
}
