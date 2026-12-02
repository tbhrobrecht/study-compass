import { IonIcon } from '@ionic/react';
import { ellipsisHorizontalOutline, layersOutline } from 'ionicons/icons';
import type { Category, Library as LibraryData } from '../domain/model';
import type { ExerciseId } from '../domain/exercises';
import { useState } from 'react';
import { categoryOf } from '../domain/categories';

export function Library({ library, busy, onManage, onStudy }: {
  library: LibraryData; busy: boolean;
  onManage: (button: HTMLButtonElement, groupId: string) => void;
  onStudy: (id: ExerciseId, deckId: string) => void;
}) {
  const [type, setType] = useState<Category | ''>('');
  const groups = library.subjects.filter(group => !type || categoryOf(group) === type);
  const kindsByDeck = new Map<string, Set<LibraryData['items'][number]['kind']>>();
  for (const { deckId, kind } of library.items) {
    const kinds = kindsByDeck.get(deckId) ?? new Set();
    kinds.add(kind);
    kindsByDeck.set(deckId, kinds);
  }

  return <div className="library-collections">
    {!!library.subjects.length && <label className="library-filter">
      <span className="sr-only">Filter by set type</span>
      <select value={type} onChange={event => setType(event.target.value as Category | '')}>
        <option value="">All sets</option><option value="languages">Languages</option><option value="subjects">Subjects</option>
      </select>
    </label>}
    {!groups.length && <p className="muted">{type ? 'No sets of this type.' : 'Tap + to create a learning set or import a file.'}</p>}
    {groups.map(group => {
      const language = categoryOf(group) === 'languages';
      const decks = library.decks.filter(deck => deck.subjectId === group.id);
      return <section className="library-collection" key={group.id} aria-label={group.name}>
        <div className="library-collection-heading">
          <div><h2>{group.name}</h2><span className="meta">{language ? 'Language' : 'Subject'}</span></div>
          <button type="button" className="icon-button text-button" aria-label={`Manage ${group.name}`} aria-haspopup="dialog"
            onClick={event => onManage(event.currentTarget, group.id)}>
            <IonIcon icon={ellipsisHorizontalOutline} aria-hidden="true" />
          </button>
        </div>
        {decks.map(deck => {
          const kinds = kindsByDeck.get(deck.id);
          const hasCards = kinds?.has('card');
          const practice = language && hasCards ? 'vocabulary-practice' : 'quick';
          const flashcards = language ? 'flashcard-review' : 'cards';
          return <div className="library-set" key={deck.id}>
            <IonIcon className="library-set-icon" icon={layersOutline} aria-hidden="true" />
            <h3>{deck.name}</h3>
            <div className="library-set-actions">
              <button disabled={busy || (practice === 'quick' && !kinds?.has('mcq'))} aria-label={`Practice ${deck.name}`}
                onClick={() => onStudy(practice, deck.id)}>Practice</button>
              <button disabled={busy || !hasCards} aria-label={`Flashcards for ${deck.name}`}
                onClick={() => onStudy(flashcards, deck.id)}>Flashcards</button>
            </div>
          </div>;
        })}
        {!decks.length && <p className="meta library-no-sets">No learning sets yet.</p>}
      </section>;
    })}
  </div>;
}
